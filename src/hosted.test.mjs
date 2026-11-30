import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import test from "node:test";
import { HOST_API_VERSION, SESSION_FILE, runHostedCommand, sessionChanges, sessionReference, hostedPath, createHostProvider } from "./hosted.mjs";
import { saveAccessToken } from "./auth.mjs";
import { initializeRepository } from "./core.mjs";
import { registerHostedSessionTools } from "./mcp.mjs";
import { binaryInstallationRecord } from "./binary-installation.mjs";

const file = (name, content, mode = "100644") => ({ path: name, encoding: "base64", content: Buffer.from(content).toString("base64"), mode });
const snapshot = (files, revision = "base", extra = {}) => ({ apiVersion: 1, session: { id: "session-1", systemId: "example/core", baseRevision: revision, status: "open" }, files, ...extra });
const response = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
function testRetryClock() {
  let time = 0;
  const delays = [];
  return { now: () => time, sleep: async (ms) => { delays.push(ms); time += ms; }, advance: (ms) => { time += ms; }, delays };
}

test("update and submit recover edge timeouts with the exact original payload and receipt", async () => {
  for (const operation of ["update", "submit"]) {
    const clock = testRetryClock();
    const requests = [];
    const original = { baseRevision: "before", changedFiles: [file("tokens/color.json", '{"brand":"warm"}')], deletedPaths: [], note: "Warm the brand" };
    const expected = JSON.stringify({ ...original, apiVersion: 1 });
    const receipt = snapshot([file("tokens/color.json", '{"brand":"warm"}')], "after", { submission: { id: "same-submission" } });
    const outcomes = [new Response("<html>edge timeout</html>", { status: 524 }), response({ error: "This session is busy; retry when its current operation finishes" }, 409), response({}, 502), response(receipt)];
    const provider = createHostProvider({ url: "https://host.example", token: "timds_test", retryClock: clock, fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      // A later filesystem/input change must not alter an in-flight request.
      original.changedFiles[0].content = Buffer.from("later edit").toString("base64");
      original.note = "Do not append this during recovery";
      assert.ok(options.signal instanceof AbortSignal);
      return outcomes.shift();
    } });
    assert.deepEqual(await provider[operation]("session-1", original), receipt);
    assert.equal(requests.length, 4);
    assert.ok(requests.every((request) => request.body === expected));
    assert.ok(requests.every((request) => request.url.endsWith(`/session-1/${operation}`)));
    assert.deepEqual(clock.delays, [2000, 4000, 8000]);
  }
});

test("host retry recognizes explicit busy codes but immediately returns semantic conflicts and other failures", async () => {
  const clock = testRetryClock();
  let calls = 0;
  const provider = createHostProvider({ url: "https://host.example", token: "timds_test", retryClock: clock, fetchImpl: async () => ++calls === 1 ? response({ code: "operation_busy", error: "Still running" }, 409) : response(snapshot([])) });
  await provider.update("session-1", {});
  assert.equal(calls, 2);
  for (const [status, payload] of [
    [409, { apiVersion: 1, conflicts: [], stale: true }],
    [409, { apiVersion: 1, conflicts: [{ path: "tokens/color.json", key: "brand", mine: "red", theirs: "blue" }] }],
    [409, { error: "Publication is in progress; start a new session for further edits" }],
    [409, { error: "Different lease conflict" }],
    [401, { error: "Unauthorized" }],
    [500, { error: "Unknown error" }],
  ]) {
    let attempts = 0;
    const host = createHostProvider({ url: "https://host.example", token: "timds_test", retryClock: testRetryClock(), fetchImpl: async () => { attempts++; return response(payload, status); } });
    if (Array.isArray(payload.conflicts)) assert.deepEqual(await host.update("session-1", {}), payload);
    else await assert.rejects(host.update("session-1", {}), (error) => error.status === status);
    assert.equal(attempts, 1);
  }
});

test('release source reads use the selected immutable label and scoped system endpoint', async () => {
  const calls = [];
  const payload = { apiVersion: 1, systemId: 'example/core', version: '2026.10.29-1', files: [] };
  const provider = createHostProvider({ url: 'https://host.example', token: 'timds_test', fetchImpl: async (url, options) => { calls.push({ url, ...options }); return response(payload); } });
  assert.deepEqual(await provider.releaseSource('example/core', '2026.10.29-1'), payload);
  assert.equal(calls[0].url, 'https://host.example/api/timds/design-systems/example%2Fcore/releases/2026.10.29-1/source');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers.Authorization, 'Bearer timds_test');
  assert.equal(calls[0].redirect, 'error');
  await provider.releaseSource('example/core');
  assert.match(calls[1].url, /\/releases\/latest\/source$/);
});

test("host recovery has an attempt and elapsed-time bound and never retries unrelated operations", async () => {
  for (const slow of [false, true]) {
    const clock = testRetryClock();
    let calls = 0;
    const host = createHostProvider({ url: "https://host.example", token: "timds_test", retryClock: clock, fetchImpl: async () => { calls++; if (slow) clock.advance(150_000); return response({}, 524); } });
    await assert.rejects(host.submit("session-1", {}), (error) => error.status === 524);
    assert.equal(calls, slow ? 2 : 6);
  }
  for (const operation of ["start", "join", "claim", "publish", "close", "draftCreate", "rollback", "pull"]) {
    let calls = 0;
    const host = createHostProvider({ url: "https://host.example", token: "timds_test", retryClock: testRetryClock(), fetchImpl: async () => { calls++; return response({}, 524); } });
    await assert.rejects(host[operation]("session-1", {}), (error) => error.status === 524);
    assert.equal(calls, 1, `${operation} is not an idempotent change-set recovery`);
  }
});
async function fixture(t, files = [file("note.txt", "base")]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-hosted-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let next = snapshot(files);
  const requests = [];
  const options = { root, token: "timds_test", portalUrl: "https://host.example", fetchImpl: async (url, request) => { requests.push({ url, ...request, body: request.body ? JSON.parse(request.body) : null }); return response(next); } };
  await runHostedCommand("start", { ...options, systemId: "example/core" });
  return { root, options, requests, set(value) { next = value; }, state: async () => JSON.parse(await fs.readFile(path.join(root, SESSION_FILE), "utf8")) };
}

test("hosted APIs and MCP refuse mismatched executable selections before requests or writes", async (t) => {
  const f = await fixture(t, [file("timds.json", JSON.stringify({ systemId: "example/core", provider: { kind: "hosted", url: "https://host.example" } }))]);
  await fs.writeFile(path.join(f.root, ".timds/installation.json"), JSON.stringify({ ...binaryInstallationRecord(), version: "0.1.0" }));
  const before = await fs.readFile(path.join(f.root, SESSION_FILE), "utf8");
  const requests = f.requests.length;
  for (const command of ["pull", "update", "submit", "status", "history", "close", "publish", "claim", "active-work", "draft-create", "draft-list", "draft-close", "rollback", "join"]) {
    await assert.rejects(runHostedCommand(command, { ...f.options, fixedRoot: true, name: "test", sessionId: "session-1", principalId: "principal" }), /Workspace selects TimDS 0\.1\.0/, command);
  }
  let closeDraft;
  registerHostedSessionTools({ registerTool(name, _definition, handler) { if (name === "timds_draft_close") closeDraft = handler; } }, { root: f.root });
  const result = await closeDraft({ name: "test" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Workspace selects TimDS 0\.1\.0/);
  assert.equal(f.requests.length, requests);
  assert.equal(await fs.readFile(path.join(f.root, SESSION_FILE), "utf8"), before);
  await runHostedCommand("whoami", f.options);
  await runHostedCommand("principals", f.options);
  assert.equal(f.requests.length, requests + 2, "identity lookups do not select a workspace runtime");
});

test("host session materializes plain files, uploads changed/deleted paths, reads history and closes", async (t) => {
  const f = await fixture(t, [file("keep.txt", "same"), file("delete.txt", "delete"), file("note.txt", "base")]);
  assert.equal(await fs.stat(path.join(f.root, ".git")).catch(() => null), null);
  await fs.writeFile(path.join(f.root, "note.txt"), "changed");
  await fs.rm(path.join(f.root, "delete.txt"));
  f.set(snapshot([file("keep.txt", "same"), file("note.txt", "changed")], "head", { submission: { id: "submission", previewUrl: "https://preview.example" } }));
  const submitted = await runHostedCommand("submit", { ...f.options, note: "Edit" });
  assert.equal(submitted.submission.id, "submission");
  const request = f.requests.at(-1);
  assert.match(request.url, /\/session-1\/submit$/);
  assert.deepEqual(request.body.deletedPaths, ["delete.txt"]);
  assert.deepEqual(request.body.changedFiles.map(({ path }) => path), ["note.txt"]);
  assert.equal(request.body.baseRevision, "base");
  assert.equal(request.body.apiVersion, HOST_API_VERSION);
  assert.equal(request.headers.Authorization, "Bearer timds_test");
  assert.equal(request.redirect, "error");
  assert.equal((await f.state()).session.baseRevision, "head");
  assert.ok(!(await fs.readFile(path.join(f.root, SESSION_FILE), "utf8")).includes("timds_test"));
  await runHostedCommand("status", f.options);
  await runHostedCommand("history", f.options);
  await runHostedCommand("close", f.options);
  assert.equal((await f.state()).session.status, "closed");
  await assert.rejects(runHostedCommand("submit", f.options), /closed/);
});

test("an open session keeps its recorded host when timds.json names an older origin", async (t) => {
  const manifest = JSON.stringify({ systemId: "example/core", provider: { kind: "hosted", url: "https://old-host.example.workers.dev" } });
  const f = await fixture(t, [file("timds.json", manifest), file("note.txt", "base")]);
  const saved = process.env.TIMDS_PORTAL_URL;
  delete process.env.TIMDS_PORTAL_URL;
  t.after(() => { if (saved !== undefined) process.env.TIMDS_PORTAL_URL = saved; });
  const { portalUrl, ...options } = f.options;
  await runHostedCommand("status", options);
  assert.match(f.requests.at(-1).url, /^https:\/\/host\.example\//);
  await assert.rejects(runHostedCommand("status", { ...options, portalUrl: "https://old-host.example.workers.dev" }), /different TimDS host/);
});

test('sessions retain parent lineage and refuse creating, changing or deleting it before upload', async t => {
  const record = JSON.stringify({ schemaVersion: 1, systemId: 'example/parent' });
  const f = await fixture(t, [file('.timds/parent.json', record), file('note.txt', 'base')]);
  const state = await f.state();
  assert.deepEqual((await sessionChanges(f.root, state)).changes.changedFiles, []);
  const calls = f.requests.length;
  await fs.writeFile(path.join(f.root, '.timds/parent.json'), `${record}\n`);
  await assert.rejects(sessionChanges(f.root, state), /protected lineage/);
  await assert.rejects(runHostedCommand('update', f.options), /protected lineage/);
  assert.equal(f.requests.length, calls);
  await fs.rm(path.join(f.root, '.timds/parent.json'));
  await assert.rejects(sessionChanges(f.root, state), /cannot create, edit or delete/);
  const plain = await fixture(t);
  await fs.writeFile(path.join(plain.root, '.timds/parent.json'), record);
  await assert.rejects(sessionChanges(plain.root, await plain.state()), /protected lineage/);
});

test('sessions protect parent lineage through portable case aliases', async t => {
  const record = JSON.stringify({ schemaVersion: 1, systemId: 'example/parent' });
  for (const alias of ['.timds/PARENT.JSON', '.TIMDS/parent.json', '.TIMDS/PARENT.JSON']) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'timds-hosted-lineage-alias-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(path.dirname(path.join(root, alias)), { recursive: true });
    await fs.writeFile(path.join(root, alias), record);
    const state = { files: [file(alias, record)], session: { baseRevision: 'base' } };
    assert.deepEqual((await sessionChanges(root, state)).changes.changedFiles, []);
    await assert.rejects(sessionChanges(root, { ...state, files: [] }), /protected lineage/, `create ${alias}`);
    await fs.writeFile(path.join(root, alias), `${record}\n`);
    await assert.rejects(sessionChanges(root, state), /protected lineage/, `edit ${alias}`);
    await fs.rm(path.join(root, alias));
    await assert.rejects(sessionChanges(root, state), /protected lineage/, `delete ${alias}`);
  }
});

test("pull preserves local edits, reports both-side conflicts, and never partially applies a conflict", async (t) => {
  const f = await fixture(t, [file("a.txt", "base"), file("b.txt", "base")]);
  await fs.writeFile(path.join(f.root, "a.txt"), "ours");
  f.set(snapshot([file("a.txt", "theirs"), file("b.txt", "remote")], "next"));
  const result = await runHostedCommand("pull", f.options);
  assert.deepEqual(result.conflicts, [{ path: "a.txt", base: "base", mine: "ours", theirs: "theirs" }]);
  assert.equal(await fs.readFile(path.join(f.root, "b.txt"), "utf8"), "base");
  assert.equal((await f.state()).session.baseRevision, "base");
  await fs.writeFile(path.join(f.root, "a.txt"), "theirs");
  assert.equal((await runHostedCommand("pull", f.options)).applied, true);
  assert.equal(await fs.readFile(path.join(f.root, "b.txt"), "utf8"), "remote");
});

test("update uses the host merge and permits submitting a fork with no further local changes", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.root, "note.txt"), "ours");
  f.set(snapshot([file("note.txt", "ours"), file("remote.txt", "new")], "merged"));
  await runHostedCommand("update", f.options);
  assert.equal(await fs.readFile(path.join(f.root, "remote.txt"), "utf8"), "new");
  assert.equal((await f.state()).session.baseRevision, "merged");
  await runHostedCommand("submit", f.options);
  assert.deepEqual(f.requests.at(-1).body.changedFiles, []);
});

test("hosted submission requires release notes while editing updates remain available", async (t) => {
  const empty = "# Changelog\n\n## Unreleased\n\n## 2026.10.12-1\n\n- Initial version.\n";
  const f = await fixture(t, [file("CHANGELOG.md", empty), file("note.txt", "base")]);
  await fs.writeFile(path.join(f.root, "note.txt"), "new content");
  const before = f.requests.length;
  await assert.rejects(runHostedCommand("submit", { ...f.options, note: "Update content" }), /CHANGELOG.md has no note/);
  await assert.rejects(runHostedCommand("submit", { ...f.options, dryRun: true }), /CHANGELOG.md has no note/);
  assert.equal(f.requests.length, before, "invalid submissions never reach the host");
  f.set(snapshot([file("CHANGELOG.md", empty), file("note.txt", "new content")], "updated"));
  await runHostedCommand("update", f.options);
  await fs.writeFile(path.join(f.root, "CHANGELOG.md"), empty.replace("## Unreleased\n", "## Unreleased\n\n- Content: clarify the introduction.\n"));
  await runHostedCommand("submit", { ...f.options, note: "Update content" });
  assert.match(f.requests.at(-1).url, /\/submit$/);
  assert.deepEqual(f.requests.at(-1).body.changedFiles.map(({ path }) => path), ["CHANGELOG.md"]);
});

test("change sets honor nested gitignore and the tracked-file exception without git", async (t) => {
  const f = await fixture(t, [file(".gitignore", "*.log\nnode_modules/\n"), file("tracked.log", "tracked"), file("src/.gitignore", "private.txt\n"), file("src/keep.txt", "keep")]);
  await fs.writeFile(path.join(f.root, "ignored.log"), "ignored");
  await fs.writeFile(path.join(f.root, "tracked.log"), "edited");
  await fs.writeFile(path.join(f.root, "src/private.txt"), "ignored");
  await fs.writeFile(path.join(f.root, "src/new.txt"), "new");
  await fs.writeFile(path.join(f.root, ".env.server"), "private-value");
  const { changes } = await sessionChanges(f.root, await f.state());
  assert.deepEqual(changes.changedFiles.map(({ path }) => path), ["src/new.txt", "tracked.log"]);
});

test('large existing snapshots materialize while uploaded changes remain capped at 10 MiB', async t => {
  const asset = Buffer.alloc(6 * 1024 * 1024, 'a');
  const f = await fixture(t, [file('brand-one.bin', asset), file('brand-two.bin', asset), file('note.txt', 'base')]);
  assert.equal((await fs.stat(path.join(f.root, 'brand-one.bin'))).size, asset.length);
  await fs.writeFile(path.join(f.root, 'note.txt'), 'small edit');
  assert.deepEqual((await sessionChanges(f.root, await f.state())).changes.changedFiles.map(f => f.path), ['note.txt']);
  await fs.writeFile(path.join(f.root, 'brand-one.bin'), Buffer.alloc(asset.length, 'b'));
  await fs.writeFile(path.join(f.root, 'brand-two.bin'), Buffer.alloc(asset.length, 'b'));
  const calls = f.requests.length;
  await assert.rejects(runHostedCommand('submit', f.options), /Change set exceeds 10 MiB/);
  assert.equal(f.requests.length, calls, 'oversized changes never reach the host');
});

test("relative symlinks and executable files round-trip while escape and cycles are refused", async (t) => {
  const f = await fixture(t, [file(".agents/skills/a.md", "skill"), file(".claude/skills", "../.agents/skills", "120000"), file("scripts/task.sh", "#!/bin/sh\n", "100755")]);
  assert.equal(await fs.readlink(path.join(f.root, ".claude/skills")), "../.agents/skills");
  assert.ok((await fs.stat(path.join(f.root, "scripts/task.sh"))).mode & 0o111);
  assert.deepEqual((await sessionChanges(f.root, await f.state())).changes.changedFiles, []);
  await fs.symlink("../../outside", path.join(f.root, "bad"));
  await assert.rejects(sessionChanges(f.root, await f.state()), /Unsafe session file path/);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-hosted-cycle-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(runHostedCommand("start", { ...f.options, root, systemId: "example/core", fetchImpl: async () => response(snapshot([file("a", "b", "120000"), file("b", "a", "120000")])) }), /Cyclic/);
  assert.deepEqual(await fs.readdir(root), [".timds"]);
  assert.equal(await fs.stat(path.join(root, "a")).catch(() => null), null);
});

test("hosted files reject traversal, credentials, malformed snapshots and linked metadata before mutation", async (t) => {
  for (const name of ["../outside", "/absolute", "a/../../bad", ".git/config", ".env.server", "a\\b", ".timds/Session.json", ".timds/Start.json", SESSION_FILE]) assert.throws(() => hostedPath(name));
  const f = await fixture(t);
  f.set(snapshot([file("safe.txt", "new"), file("../outside", "bad")], "next"));
  await assert.rejects(runHostedCommand("pull", f.options), /Unsafe/);
  assert.equal(await fs.stat(path.join(f.root, "safe.txt")).catch(() => null), null);
  f.set({ apiVersion: 2 });
  await assert.rejects(runHostedCommand("status", f.options), /Unsupported/);
});

test("hosted scaffold has Wrangler/noindex, no workflows, and check works without git installed", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-hosted-scaffold-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await initializeRepository(root, { standalone: true, provider: "hosted", portalUrl: "https://host.example" });
  assert.equal(await fs.stat(path.join(root, ".github")).catch(() => null), null);
  const manifest = JSON.parse(await fs.readFile(path.join(root, "timds.json"), "utf8"));
  assert.equal(manifest.provider.kind, "hosted");
  const wrangler = JSON.parse(await fs.readFile(path.join(root, "wrangler.jsonc"), "utf8"));
  assert.deepEqual(wrangler.assets, { directory: "./dist" });
  assert.deepEqual(wrangler.previews, {});
  assert.match(await fs.readFile(path.join(root, "dist/_headers"), "utf8"), /X-Robots-Tag: noindex/);
  const bin = path.join(root, "local-bin");
  await fs.mkdir(bin); await fs.symlink(process.execPath, path.join(bin, "node"));
  const cli = new URL("../bin/timds.mjs", import.meta.url).pathname;
  const doctor = await promisify(execFile)(process.execPath, [cli, "doctor", "--root", root], { env: { ...process.env, PATH: bin }, maxBuffer: 2_000_000 });
  assert.match(doctor.stdout, /Source history: hosted/);
  assert.match(doctor.stdout, /Contract: valid/);
  await promisify(execFile)(process.execPath, [cli, "check", "--root", root], { env: { ...process.env, PATH: bin }, maxBuffer: 2_000_000 });
});

test("MCP exposes hosted commands and principal-authorized publication", () => {
  const names = [];
  registerHostedSessionTools({ registerTool(name) { names.push(name); } });
  assert.deepEqual(names, ["timds_start", "timds_pull", "timds_submit", "timds_update", "timds_status", "timds_history", "timds_sessions_close", "timds_publish", "timds_claim", "timds_active_work", "timds_join", "timds_whoami", "timds_systems", "timds_principals", "timds_draft_create", "timds_draft_list", "timds_draft_close"]);
});

test("MCP submission shares the hosted changelog gate", async (t) => {
  const f = await fixture(t, [file("CHANGELOG.md", "# Changelog\n\n## Unreleased\n")]);
  const previous = process.env.TIMDS_ACCESS_TOKEN;
  process.env.TIMDS_ACCESS_TOKEN = "timds_test";
  t.after(() => { if (previous === undefined) delete process.env.TIMDS_ACCESS_TOKEN; else process.env.TIMDS_ACCESS_TOKEN = previous; });
  let submit;
  registerHostedSessionTools({ registerTool(name, _definition, handler) { if (name === "timds_submit") submit = handler; } }, { root: f.root });
  const result = await submit({ note: "Improve the introduction" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /CHANGELOG.md has no note/);
});

test('hosted publish resolves the current submission, confirms, polls and closes local session metadata', async t => {
  const f = await fixture(t); const calls = []; let confirmed = false;
  const kitApprovalId = "55555555-5555-4555-8555-555555555555";
  const fetchImpl = async (url, request) => {
    const body = request.body && JSON.parse(request.body); calls.push({ url, body });
    if (url.endsWith('/status')) return response({ apiVersion: 1, submissions: [{ id: 'submitted', status: 'submitted' }] });
    if (url.endsWith('/publish')) assert.equal(body.kitApprovalId, kitApprovalId);
    if (body?.preflight) return response({ apiVersion: 1, preflight: { kitApprovalId, submissionId: 'submitted', sessionId: 'session-1', systemId: 'example/core', version: '1.0.1', previewUrl: 'https://preview.example' } });
    if (url.endsWith('/publish')) { assert(confirmed); return response({ apiVersion: 1, publication: { id: 'publication', status: 'queued' } }); }
    return response({ apiVersion: 1, publication: { id: 'publication', status: 'published', result: { publicRoot: 'https://public.example' } } });
  };
  const result = await runHostedCommand('publish', { ...f.options, kitApprovalId, fetchImpl, wait: async () => {}, confirm: async summary => { assert.equal(summary.version, '1.0.1'); confirmed = true; return true; } });
  assert.equal(result.status, 'published');
  assert.equal((await f.state()).session.status, 'closed');
  assert(calls.some(call => call.url.endsWith('/submissions/submitted/publish')));
  assert(calls.some(call => call.url.endsWith('/publications/publication')));
});

test('explicit submission dry run works without a local session and sends no publish mutation', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'timds-publish-dry-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  let calls = 0;
  const result = await runHostedCommand('publish', { root, submission: 'chosen', dryRun: true, portalUrl: 'https://host.example', token: 'test', fetchImpl: async (url, request) => {
    calls++; assert(url.endsWith('/submissions/chosen/publish')); assert.equal(JSON.parse(request.body).dryRun, true);
    return response({ apiVersion: 1, dryRun: true, buildChecked: true });
  } });
  assert.equal(calls, 1); assert(result.buildChecked); assert.deepEqual(await fs.readdir(root), []);
});

test('hosted publication refusal and background build failures surface as errors', async t => {
  const f = await fixture(t);
  const options = { ...f.options, submission: 'chosen', yes: true, wait: async () => {} };
  await assert.rejects(runHostedCommand('publish', { ...options, kitApprovalId: "55555555-5555-4555-8555-555555555555", fetchImpl: async (url, request) => {
    assert.equal(JSON.parse(request.body).preflight, true);
    return response({ apiVersion: 1, preflight: { submissionId: 'chosen' } });
  } }), /host did not confirm the kit approval/);
  await assert.rejects(runHostedCommand('publish', { ...options, fetchImpl: async () => response({ error: 'Publish grant required' }, 403) }), /Publish grant required/);
  await assert.rejects(runHostedCommand('publish', { ...options, fetchImpl: async (url, request) => {
    const body = request.body && JSON.parse(request.body);
    if (body?.preflight) return response({ apiVersion: 1 });
    return response({ apiVersion: 1, publication: { id: 'failure', status: 'failed', error: 'Build failed' } });
  } }), /Build failed/);
  await assert.rejects(runHostedCommand('publish', { ...options, fetchImpl: async (url, request) => {
    if (request.body && JSON.parse(request.body).preflight) return response({ apiVersion: 1 });
    return response({ apiVersion: 1, publication: { id: 'cleanup', status: 'closing', error: 'Preview removal failed' } });
  } }), /session cleanup failed/);
});

test("hosted commands without host configuration give an actionable login command", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-no-host-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(runHostedCommand("start", { root, systemId: "example/core", token: "timds_test", credentialsPath: path.join(root, "credentials.json") }), /auth login --portal-url.*--oauth/);
});

test("explicit conflict resolution keeps ours and binds the retry to the main revision shown", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.root, "note.txt"), "ours");
  f.set(snapshot([file("note.txt", "base")], "base", { conflicts: ["note.txt"], mainRevision: "main-2" }));
  assert.deepEqual((await runHostedCommand("update", f.options)).conflicts, ["note.txt"]);
  assert.equal(await fs.readFile(path.join(f.root, "note.txt"), "utf8"), "ours");
  assert.equal((await f.state()).session.baseRevision, "base");
  f.set(snapshot([file("note.txt", "ours")], "resolved"));
  await runHostedCommand("update", { ...f.options, resolve: ["note.txt"] });
  assert.deepEqual(f.requests.at(-1).body.resolvedPaths, ["note.txt"]);
  assert.equal(f.requests.at(-1).body.mainRevision, "main-2");
  assert.equal(await fs.readFile(path.join(f.root, "note.txt"), "utf8"), "ours");
  assert.equal((await f.state()).pendingConflicts, undefined);
  await runHostedCommand("submit", f.options);
  assert.equal(f.requests.at(-1).body.baseRevision, "resolved");
});

test("pull applies file/directory transitions without deleting untracked siblings", async (t) => {
  const f = await fixture(t, [file("one", "file"), file("two/child", "child")]);
  f.set(snapshot([file("one/child", "nested"), file("two", "file")], "next"));
  await runHostedCommand("pull", f.options);
  assert.equal(await fs.readFile(path.join(f.root, "one/child"), "utf8"), "nested");
  assert.equal(await fs.readFile(path.join(f.root, "two"), "utf8"), "file");
  await fs.writeFile(path.join(f.root, "one/untracked"), "keep");
  f.set(snapshot([file("one", "replacement"), file("two", "changed")], "newer"));
  await assert.rejects(runHostedCommand("pull", f.options), /overwrite a local path/);
  assert.equal(await fs.readFile(path.join(f.root, "one/child"), "utf8"), "nested");
  assert.equal(await fs.readFile(path.join(f.root, "one/untracked"), "utf8"), "keep");
  assert.equal(await fs.readFile(path.join(f.root, "two"), "utf8"), "file");
});

test("symlink targets cannot hide parent traversal after another link", async (t) => {
  const f = await fixture(t);
  f.set(snapshot([file("a", "deep/b/../../outside", "120000"), file("deep/b", "../d", "120000"), file("d/file", "safe")], "next"));
  await assert.rejects(runHostedCommand("pull", f.options), /Unsafe session symlink/);
  assert.equal(await fs.stat(path.join(f.root, "a")).catch(() => null), null);
});

test("large valid base64 snapshots stay within limits without regex stack overflow", async (t) => {
  const content = "x".repeat(1024 * 1024);
  const f = await fixture(t, [file("large.txt", content)]);
  assert.equal((await fs.stat(path.join(f.root, "large.txt"))).size, content.length);
  assert.deepEqual((await sessionChanges(f.root, await f.state())).changes.changedFiles, []);
});

test("an interrupted start retries the same fork key without storing credentials", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-retry-start-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const requests = [];
  const options = { root, systemId: "example/core", token: "timds_secret", portalUrl: "https://host.example", fetchImpl: async (_url, request) => {
    requests.push(JSON.parse(request.body));
    if (requests.length === 1) throw new Error("response lost");
    return response(snapshot([file("note.txt", "base")]));
  } };
  await assert.rejects(runHostedCommand("start", options), /response lost/);
  const pending = await fs.readFile(path.join(root, ".timds/start.json"), "utf8");
  assert.ok(!pending.includes("timds_secret"));
  await assert.rejects(runHostedCommand("start", { ...options, systemId: "different/core" }), /another system/);
  await runHostedCommand("start", options);
  assert.equal(requests[0].idempotencyKey, requests[1].idempotencyKey);
  assert.equal(await fs.stat(path.join(root, ".timds/start.json")).catch(() => null), null);
  assert.equal(await fs.readFile(path.join(root, "note.txt"), "utf8"), "base");
});


test("snapshot refuses paths that collide on a case-insensitive filesystem before writing", async (t) => {
  const f = await fixture(t);
  f.set(snapshot([file("Name.txt", "one"), file("name.txt", "two")], "next"));
  await assert.rejects(runHostedCommand("pull", f.options), /collide/);
  assert.equal(await fs.stat(path.join(f.root, "Name.txt")).catch(() => null), null);
  f.set(snapshot([file("Folder", "file"), file("folder/child", "child")], "next"));
  await assert.rejects(runHostedCommand("pull", f.options), /Conflicting session file path/);
});

test('key conflicts survive 409 responses and resolutions preserve both path and key', async t => {
  const f = await fixture(t, [file('tokens/color.json', '{"brand":{"value":"blue"}}')]);
  await fs.writeFile(path.join(f.root, 'tokens/color.json'), '{"brand":{"value":"navy"}}');
  const conflict = { path: 'tokens/color.json', key: 'brand.value', base: 'blue', mine: 'navy', theirs: 'red' };
  const conflictOptions = { ...f.options, fetchImpl: async () => response({ apiVersion: 1, conflicts: [conflict], mainRevision: 'main-2' }, 409) };
  const result = await runHostedCommand('update', conflictOptions);
  assert.deepEqual(result.conflicts, [conflict]); assert.equal(result.applied, false);
  assert.match(await fs.readFile(path.join(f.root, 'tokens/color.json'), 'utf8'), /navy/);
  f.set(snapshot([file('tokens/color.json', '{"brand":{"value":"red"}}')], 'resolved'));
  await runHostedCommand('update', { ...f.options, resolve: ['tokens/color.json#brand.value=theirs'], note: 'Keep the director’s blue' });
  assert.deepEqual(f.requests.at(-1).body.resolvedPaths, ['tokens/color.json#brand.value=theirs']);
  assert.equal(f.requests.at(-1).body.mainRevision, 'main-2');
  assert.equal(f.requests.at(-1).body.lastUpdateHash, 'base');
});
test('claims, drafts and invite operations target the hosted system without a git credential', async t => {
  const f = await fixture(t);
  await runHostedCommand('claim', { ...f.options, patterns: ['tokens/color*'], note: 'Warm the palette' });
  assert.deepEqual(f.requests.at(-1).body.patterns, ['tokens/color*']);
  await runHostedCommand('active-work', f.options);
  assert.match(f.requests.at(-1).url, /design-systems\/example%2Fcore\/active-work$/);
  await runHostedCommand('draft-create', { ...f.options, name: 'spring-refresh', from: '1.2.3' });
  assert.equal(f.requests.at(-1).body.from, '1.2.3');
  await runHostedCommand('join', { ...f.options, sessionId: 'session-1', principalId: 'principal-2' });
  assert.equal(f.requests.at(-1).body.principalId, 'principal-2');
});
test('a stale shared fork uses the server rebase patch and retries exactly once against the new base', async t => {
  const f = await fixture(t, [file('a.txt', 'base'), file('b.txt', 'base')]);
  await fs.writeFile(path.join(f.root, 'a.txt'), 'mine');
  const calls = [];
  const options = { ...f.options, fetchImpl: async (_url, request) => {
    calls.push(JSON.parse(request.body));
    if (calls.length === 1) return response(snapshot([file('a.txt', 'base'), file('b.txt', 'theirs')], 'new-head', { stale: true, conflicts: [], mainRevision: 'new-head', rebasedChanges: { baseRevision: 'new-head', changedFiles: [file('a.txt', 'mine')], deletedPaths: [] } }), 409);
    return response(snapshot([file('a.txt', 'mine'), file('b.txt', 'theirs')], 'merged', { submission: { id: 'submission' } }));
  } };
  await runHostedCommand('submit', { ...options, note: 'Keep independent edits' });
  assert.equal(calls.length, 2); assert.equal(calls[1].baseRevision, 'new-head');
  assert.equal(calls[1].lastUpdateHash, 'new-head');
  assert.deepEqual(calls[1].changedFiles.map(file => file.path), ['a.txt']);
  assert.equal(await fs.readFile(path.join(f.root, 'b.txt'), 'utf8'), 'theirs');
});
test('grouped hosted change sets omit generated aggregate views', async t => {
  const f = await fixture(t, [file('.timds/contract-layout.json', '{"schemaVersion":1}'), file('tokens/color.json', '{}'), file('tokens.json', '{}'), file('media.json', '{}')]);
  await fs.writeFile(path.join(f.root, 'tokens/color.json'), '{"brand":{"value":"blue"}}');
  await fs.writeFile(path.join(f.root, 'tokens.json'), '{"color":{"brand":{"value":"blue"}}}');
  await fs.writeFile(path.join(f.root, 'media.json'), '{"schemaVersion":2,"assets":[]}');
  const result = await runHostedCommand('submit', { ...f.options, dryRun: true, note: 'Update brand' });
  assert.deepEqual(result.changedFiles.map(item => item.path), ['tokens/color.json']);
});


test("start in an empty directory reuses the saved host and explicit overrides", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-start-login-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const credentialsPath = path.join(directory, "credentials.json");
  await saveAccessToken("https://saved.test", "timds_saved", { credentialsPath });
  await saveAccessToken("https://override.test", "timds_override", { credentialsPath });
  await saveAccessToken("https://saved.test", "timds_saved", { credentialsPath });
  for (const [name, portalUrl, expected] of [["saved", undefined, "https://saved.test"], ["explicit", "https://override.test", "https://override.test"]]) {
    const root = path.join(directory, name);
    let called = false;
    await runHostedCommand("start", { root, credentialsPath, systemId: "example/core", portalUrl,
      fetchImpl: async (url, options) => {
        called = true;
        assert.equal(url, `${expected}/api/timds/sessions`);
        assert.equal(options.headers.Authorization, expected === "https://saved.test" ? "Bearer timds_saved" : "Bearer timds_override");
        return response(snapshot([file("safe.txt", "hello")]));
      }
    });
    assert.ok(called);
    assert.equal(await fs.readFile(path.join(root, "safe.txt"), "utf8"), "hello");
  }
});

test("whoami reads the signed-in principal from the saved host and principals lists who can be invited", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-whoami-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const credentialsPath = path.join(directory, "credentials.json");
  await saveAccessToken("https://saved.test", "timds_saved", { credentialsPath });
  const principal = { id: "11111111-1111-4111-8111-111111111111", type: "user", name: "Example Person", admin: false };
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, method: options.method, authorization: options.headers.Authorization });
    return response(url.endsWith("/me") ? { apiVersion: 1, principal } : { apiVersion: 1, sourceId: "source", principals: [{ id: principal.id, name: principal.name, type: "user", active: true }] });
  };
  // No workspace and no portal flag: the single saved login selects the host.
  assert.deepEqual(await runHostedCommand("whoami", { root: path.join(directory, "nowhere"), credentialsPath, fetchImpl }), { apiVersion: 1, principal, portal: "https://saved.test" });
  assert.deepEqual(requests.at(-1), { url: "https://saved.test/api/timds/me", method: "GET", authorization: "Bearer timds_saved" });
  const listed = await runHostedCommand("principals", { root: directory, credentialsPath, portalUrl: "https://saved.test", systemId: "example/core", fetchImpl });
  assert.equal(listed.principals[0].id, principal.id);
  assert.equal(requests.at(-1).url, "https://saved.test/api/timds/design-systems/example%2Fcore/principals");
  await assert.rejects(runHostedCommand("principals", { root: directory, credentialsPath, portalUrl: "https://saved.test", fetchImpl }), /Provide --system-id/);
});

test("systems lists the design systems the signed-in principal can see on the saved host", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-systems-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const credentialsPath = path.join(directory, "credentials.json");
  const systems = [
    { id: "11111111-1111-4111-8111-111111111111", systemId: "example/core", name: "Core", stage: "design-system" },
    { id: "22222222-2222-4222-8222-222222222222", systemId: "example/marketing", name: "Marketing", stage: "concept" },
  ];
  const requests = [];
  const server = createServer((request, reply) => {
    requests.push([request.method, request.url, request.headers.authorization]);
    reply.writeHead(200, { "Content-Type": "application/json" });
    reply.end(JSON.stringify({ apiVersion: 1, systems }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const portal = `http://127.0.0.1:${server.address().port}`;
  await saveAccessToken(portal, "timds_saved", { credentialsPath });
  // No workspace and no portal flag: the saved login selects the host, as for whoami.
  const env = { ...process.env };
  delete env.TIMDS_ACCESS_TOKEN;
  delete env.TIMDS_PORTAL_URL;
  const cli = new URL("../bin/timds.mjs", import.meta.url);
  const run = async (...flags) => (await promisify(execFile)(process.execPath,
    [fileURLToPath(cli), "systems", "--root", directory, "--credentials-path", credentialsPath, ...flags], {env})).stdout.trim();
  assert.deepEqual((await run()).split("\n"), ["example/core  Core  [Design system]", "example/marketing  Marketing  [Concept]"]);
  assert.deepEqual(JSON.parse(await run("--json")), { apiVersion: 1, systems, portal });
  delete systems[0].stage;
  assert.equal((await run()).split("\n")[0], "example/core  Core  [Stage unavailable]");
  assert.deepEqual(requests, Array(3).fill(["GET", "/api/timds/design-systems", "Bearer timds_saved"]));
});

test("join attaches an empty folder to an existing session and names a new folder when it cannot", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-join-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const requests = [];
  const options = { token: "timds_test", portalUrl: "https://host.example", fetchImpl: async (url, request) => { requests.push({ url, method: request.method }); return response(snapshot([file("note.txt", "shared")])); } };
  const root = path.join(directory, "member");
  const joined = await runHostedCommand("join", { ...options, root, sessionId: "session-1" });
  assert.equal(joined.applied, true);
  assert.deepEqual(requests, [{ url: "https://host.example/api/timds/sessions/session-1/join", method: "POST" }]);
  assert.equal(await fs.readFile(path.join(root, "note.txt"), "utf8"), "shared");
  assert.equal(JSON.parse(await fs.readFile(path.join(root, SESSION_FILE), "utf8")).session.id, "session-1");
  // A workspace that already holds files or another session is never overwritten.
  await assert.rejects(runHostedCommand("join", { ...options, root, sessionId: "session-2" }), /already holds another one\. Pass --root \.\/NEW-FOLDER/);
  const occupied = path.join(directory, "occupied");
  await fs.mkdir(occupied); await fs.writeFile(path.join(occupied, "mine.txt"), "keep");
  await assert.rejects(runHostedCommand("join", { ...options, root: occupied, sessionId: "session-1" }), /already has files\. Pass --root \.\/NEW-FOLDER/);
  assert.equal(requests.length, 1);
  assert.equal(await fs.readFile(path.join(occupied, "mine.txt"), "utf8"), "keep");
});

test("join accepts a Studio invite link, which names the session and its host", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-join-link-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const link = "https://host.example/studio/#source=11111111-1111-4111-8111-111111111111&view=studio&session=22222222-2222-4222-8222-222222222222&join=1";
  assert.deepEqual(sessionReference(link), { sessionId: "22222222-2222-4222-8222-222222222222", portalUrl: "https://host.example" });
  assert.deepEqual(sessionReference("session-1"), { sessionId: "session-1" });
  assert.throws(() => sessionReference("https://host.example/studio/#view=sessions"), /names no session/);
  assert.throws(() => sessionReference("https://user:secret@host.example/studio/#session=x"), /without embedded credentials/);
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return response(snapshot([file("note.txt", "shared")])); };
  await runHostedCommand("join", { root: path.join(directory, "linked"), token: "timds_test", sessionId: link, fetchImpl });
  // An explicit host still wins over the link's origin.
  await runHostedCommand("join", { root: path.join(directory, "explicit"), token: "timds_test", sessionId: link, portalUrl: "https://override.example", fetchImpl });
  assert.deepEqual(urls, ["https://host.example/api/timds/sessions/22222222-2222-4222-8222-222222222222/join", "https://override.example/api/timds/sessions/22222222-2222-4222-8222-222222222222/join"]);
  assert.equal(await fs.readFile(path.join(directory, "linked", "note.txt"), "utf8"), "shared");
});

test("system-scoped commands run before a workspace exists reuse the saved login, as the hosted skill expects", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-system-scoped-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const credentialsPath = path.join(directory, "credentials.json");
  await saveAccessToken("https://saved.test", "timds_saved", { credentialsPath });
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, method: options.method, authorization: options.headers.Authorization, body: options.body ? JSON.parse(options.body) : null });
    return response({ apiVersion: 1, items: [] });
  };
  // No workspace, no portal flag, no TIMDS_PORTAL_URL: the saved login selects the host, as for whoami and systems.
  const root = path.join(directory, "nowhere");
  await runHostedCommand("active-work", { root, credentialsPath, systemId: "example/core", fetchImpl });
  assert.deepEqual(requests.at(-1), { url: "https://saved.test/api/timds/design-systems/example%2Fcore/active-work", method: "GET", authorization: "Bearer timds_saved", body: null });
  await runHostedCommand("draft-list", { root, credentialsPath, systemId: "example/core", fetchImpl });
  assert.equal(requests.at(-1).url, "https://saved.test/api/timds/design-systems/example%2Fcore/drafts");
  await runHostedCommand("draft-create", { root, credentialsPath, systemId: "example/core", name: "spring-refresh", fetchImpl });
  assert.equal(requests.at(-1).method, "POST");
  assert.equal(requests.at(-1).body.name, "spring-refresh");
  await runHostedCommand("draft-close", { root, credentialsPath, systemId: "example/core", name: "spring-refresh", fetchImpl });
  assert.match(requests.at(-1).url, /drafts\/spring-refresh\/close$/);
  // The system is still required, and a signed-out machine still gets the login advice.
  await assert.rejects(runHostedCommand("active-work", { root, credentialsPath, fetchImpl }), /Provide --system-id/);
  await assert.rejects(runHostedCommand("active-work", { root, credentialsPath: path.join(directory, "none.json"), systemId: "example/core", fetchImpl }), /No TimDS host configured/);
});
