import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../bin/timds.mjs", import.meta.url));
const exec = promisify(execFile);
const sourceId = randomUUID();
const sessionId = randomUUID();
const submissionId = randomUUID();
const publicationId = randomUUID();
const operationId = randomUUID();
const systemId = "example/core";
const oldCommit = "a".repeat(40);
const newCommit = "b".repeat(40);
const laterCommit = "c".repeat(40);
const siteRoute = `/api/timds/sources/${sourceId}/site`;
const sourceRoute = `/api/timds/design-systems/${sourceId}`;
const publishRoute = `/api/timds/submissions/${submissionId}/publish`;
const sessionRoute = `/api/timds/sessions/${sessionId}`;
const publicationRoute = `/api/timds/publications/${publicationId}`;
const publicRoot = "https://example.test/design-system/";
const liveUrl = "https://live.example.test/";
const site = {
  id: randomUUID(), sourceId, operationId, url: "https://site.example.test/",
  sourceCommit: oldCommit, deployedCommit: oldCommit, status: "ready", stage: "ready",
  deployments: [{ sourceCommit: oldCommit, status: "ready", stage: "ready" }],
};
const failedDeployment = {
  sourceCommit: newCommit, status: "failed", stage: "build",
  error: "Site build failed.", buildOutput: "Astro: Cannot resolve src/components/Hero.astro",
};
const failedSite = { ...site, sourceCommit: newCommit, status: "failed", stage: "build", error: failedDeployment.error, deployments: [failedDeployment, ...site.deployments] };

async function fixture(t, route, { workspace = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "timds-hosted-site-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const entry = {
      url: request.url, method: request.method, authorization: request.headers.authorization,
      body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined,
    };
    requests.push(entry);
    const result = route(entry);
    if (result?.hang) return;
    if (!result) return response.writeHead(404).end(JSON.stringify({ error: "Route not found" }));
    const { status = 200, payload, headerOnly } = result;
    response.writeHead(status, { "Content-Type": "application/json", "X-TimDS-API-Version": "1" });
    response.end(JSON.stringify(headerOnly ? payload : { apiVersion: 1, ...payload }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const portal = `http://127.0.0.1:${server.address().port}`;
  const session = { id: sessionId, sourceId, systemId, status: "open", liveUrl };
  const provider = { kind: "hosted", url: portal };
  const state = path.join(root, ".timds", "session.json");
  if (workspace) {
    await mkdir(path.dirname(state));
    await writeFile(state, JSON.stringify({ apiVersion: 1, session, provider, files: [] }));
    await writeFile(path.join(root, "timds.json"), JSON.stringify({ systemId, provider }));
    await mkdir(path.join(root, "site"));
    await writeFile(path.join(root, "site", "timds.consumer.json"), JSON.stringify({ designSystem: { workspace: true, systemId } }));
  }
  const env = { ...process.env, TIMDS_ACCESS_TOKEN: "timds_smoke", TIMDS_PORTAL_URL: "" };
  const run = async (...args) => {
    const options = { cwd: root, env, timeout: 12_000 };
    try { return { ...await exec(process.execPath, [cli, ...args], options), code: 0 }; }
    catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  return { portal, root, state, session, run, requests, env };
}

test("hosted site CLI discovers the live preview and reads session diagnostics", async t => {
  const f = await fixture(t, ({ url }) => {
    if (url === sessionRoute + "/status") return { payload: { session: f.session } };
    if (url !== sessionRoute + "/diagnostics") return;
    return { headerOnly: true, payload: {
      state: "running", dev: { state: "ready", site: "failed", output: "Cannot find site module" },
      dependencyCache: { state: "hit" }, siteDependencyCache: { state: "miss" },
      wakeStartedAt: "2026-11-17T00:00:00Z", wakePhases: { siteDependencies: 357 },
    } };
  });
  const status = await f.run("status", "--root", path.join(f.root, "site"), "--json");
  assert.equal(status.code, 0, status.stderr);
  assert.equal(JSON.parse(status.stdout).sitePreviewUrl, liveUrl + "site/");
  const diagnostics = await f.run("diagnostics");
  assert.equal(diagnostics.code, 0, diagnostics.stderr);
  for (const content of [/Site preview: failed/, /Cannot find site module/, /Dependency cache: hit/, /Site dependency cache: miss/, /siteDependencies: 357 ms/]) {
    assert.match(diagnostics.stdout, content);
  }
  const json = await f.run("diagnostics", "--json");
  assert.equal(json.code, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).dev.site, "failed");
  await rm(path.join(f.root, "site"), { recursive: true });
  const noSite = await f.run("status", "--json");
  assert.equal(noSite.code, 0, noSite.stderr);
  assert.equal(JSON.parse(noSite.stdout).sitePreviewUrl, undefined);
});

test("site show reports failed build output and retry reuses the host operation", async t => {
  let authorized = false;
  const f = await fixture(t, request => {
    if (request.url === siteRoute) return { payload: { site: failedSite } };
    if (request.url === sourceRoute.replace(sourceId, encodeURIComponent(systemId))) return { payload: { source: { id: sourceId } } };
    if (request.url === siteRoute + "/retry") return authorized
      ? { status: 202, payload: { site: { ...failedSite, status: "deploying", error: null } } }
      : { status: 403, payload: { error: "An active host administrator is required." } };
  });
  await rm(f.state); // A hosted source checkout can resolve its manifest without a session.
  const summary = await f.run("site", "show");
  assert.equal(summary.code, 0, summary.stderr);
  assert.match(summary.stdout, new RegExp(`Requested commit: ${newCommit}`));
  assert.match(summary.stdout, new RegExp(`Deployed commit: ${oldCommit}`));
  assert.match(summary.stdout, /Recent deployments:/);
  assert.match(summary.stdout, /Cannot resolve src\/components\/Hero\.astro/);
  const wait = await f.run("site", "show", "--source-id", sourceId, "--wait", "--json");
  assert.equal(wait.code, 1);
  const result = JSON.parse(wait.stdout);
  assert.equal(result.siteDeployment.status, "failed");
  assert.equal(result.site.deployments[0].buildOutput, failedDeployment.buildOutput);
  const refused = await f.run("site", "retry", "--source-id", sourceId);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /active host administrator/);
  authorized = true;
  const retry = await f.run("site", "retry", "--source-id", sourceId, "--json");
  assert.equal(retry.code, 0, retry.stderr);
  assert.equal(JSON.parse(retry.stdout).site.status, "deploying");
  assert.deepEqual(f.requests.at(-1), {
    url: siteRoute + "/retry", method: "POST", authorization: "Bearer timds_smoke",
    body: { apiVersion: 1, operationId },
  });
});

test("site show waits for a pinned commit and times out while an older commit is ready", async t => {
  let reads = 0;
  let deploy = false;
  const f = await fixture(t, ({ url }) => {
    if (url !== siteRoute) return;
    reads++;
    return { payload: { site: deploy && reads >= 2 ? { ...site, sourceCommit: newCommit, deployedCommit: newCommit } : site } };
  }, { workspace: false });
  const args = ["site", "show", "--source-id", sourceId, "--portal-url", f.portal, "--wait", "--commit", newCommit, "--json"];
  const timeout = await f.run(...args, "--timeout-seconds", "1");
  assert.equal(timeout.code, 1);
  assert.equal(JSON.parse(timeout.stdout).siteDeployment.status, "timeout");
  deploy = true;
  reads = 0;
  const success = await f.run(...args, "--timeout-seconds", "9");
  assert.equal(success.code, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout).siteDeployment, { sourceCommit: newCommit, status: "ready" });
  assert.equal(reads, 2);
});

test("site show reports a failure before the deployment starts and ignores an earlier commit's error", async t => {
  const failure = {
    ...site, sourceCommit: newCommit, status: "failed", stage: "load",
    error: "Site operation failed before the build started.",
  };
  let currentSite = failure;
  const f = await fixture(t, ({ url }) => url === siteRoute && { payload: { site: currentSite } });
  const args = ["site", "show", "--wait", "--commit", newCommit, "--timeout-seconds", "1", "--json"];

  const failed = await f.run(...args);
  assert.equal(failed.code, 1);
  assert.deepEqual(JSON.parse(failed.stdout).siteDeployment, {
    sourceCommit: newCommit, status: "failed", stage: "load", error: failure.error,
  });

  // The desired pointer can change before the host resets the old error.
  currentSite = { ...failedSite, sourceCommit: laterCommit };
  const waiting = await f.run("site", "show", "--wait", "--commit", laterCommit, "--timeout-seconds", "1", "--json");
  assert.equal(waiting.code, 1);
  assert.equal(JSON.parse(waiting.stdout).siteDeployment.status, "timeout");
});

test("site show detects a superseded commit without a deployment row", async t => {
  let reads = 0;
  const f = await fixture(t, ({ url }) => {
    if (url === siteRoute) return { payload: { site: ++reads === 1
      ? { ...site, sourceCommit: newCommit, status: "deploying" }
      : { ...site, sourceCommit: laterCommit, deployedCommit: laterCommit },
    } };
    if (url === sourceRoute) return { payload: {
      currentVersion: { sourceCommit: laterCommit },
      versions: [{ sourceCommit: newCommit }],
    } };
  });
  const args = ["site", "show", "--wait", "--timeout-seconds", "8", "--json"];
  const observed = await f.run(...args);
  assert.equal(observed.code, 1);
  assert.equal(JSON.parse(observed.stdout).siteDeployment.status, "superseded");
  assert.equal(JSON.parse(observed.stdout).siteDeployment.sourceCommit, newCommit);
  assert.equal(reads, 2);
  assert.equal(f.requests.some(request => request.url === sourceRoute), false);

  const pinned = await f.run(...args, "--commit", newCommit);
  assert.equal(pinned.code, 1);
  assert.equal(JSON.parse(pinned.stdout).siteDeployment.status, "superseded");
  assert.equal(f.requests.at(-1).url, sourceRoute);
});

test("site show includes source discovery in the wait deadline", async t => {
  const lookup = `/api/timds/design-systems/${encodeURIComponent(systemId)}`;
  const f = await fixture(t, ({ url }) => url === lookup && { hang: true });
  await rm(f.state);
  const result = await f.run("site", "show", "--wait", "--timeout-seconds", "1", "--json");
  assert.equal(result.code, 1);
  assert.deepEqual(JSON.parse(result.stdout).siteDeployment, {
    sourceCommit: null, status: "timeout",
    error: "Timed out after 1 seconds waiting for the site deployment.",
  });
  assert.deepEqual(f.requests.map(request => request.url), [lookup]);
});

test("site show honors an explicit source and host from another host's session", async t => {
  const remote = await fixture(t, ({ url }) => url === siteRoute && { payload: { site } }, { workspace: false });
  const local = await fixture(t, () => undefined);
  const implicit = await local.run("site", "show", "--portal-url", remote.portal, "--json");
  assert.equal(implicit.code, 1);
  assert.match(implicit.stderr, /Session belongs to a different TimDS host/);
  assert.equal(remote.requests.length, 0);

  const explicit = await local.run("site", "show", "--source-id", sourceId, "--portal-url", remote.portal, "--json");
  assert.equal(explicit.code, 0, explicit.stderr);
  assert.deepEqual(JSON.parse(explicit.stdout).site, site);
  assert.deepEqual(remote.requests.map(request => request.url), [siteRoute]);
  assert.equal(local.requests.length, 0);
});

test("publication show can read by ID independently of the enclosing workspace", async t => {
  let returnedId = publicationId;
  const f = await fixture(t, request => {
    if (request.url === publicationRoute) return { payload: { publication: { id: returnedId, status: "queued" } } };
  });
  // Even a workspace selected for a different binary release can supply the host.
  await writeFile(path.join(f.root, ".timds", "installation.json"), JSON.stringify({
    schemaVersion: 2, name: "@dtconcepts/timds", mode: "binary", version: "0.0.1", executable: "timds-cli",
  }));
  const current = await f.run("publication", "show", publicationId);
  assert.equal(current.code, 0, current.stderr);
  assert.ok(current.stdout.includes(`Publication ${publicationId}: queued`), current.stdout);

  // An explicit host needs no workspace discovery or session metadata.
  await writeFile(f.state, "unfinished JSON");
  const args = ["publication", "show", publicationId, "--portal-url", f.portal, "--token", "publication_reader"];
  const shown = await f.run(...args, "--json");
  assert.equal(shown.code, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).id, publicationId);
  assert.equal(f.requests.at(-1).authorization, "Bearer publication_reader");
  returnedId = randomUUID();
  const mismatched = await f.run(...args);
  assert.notEqual(mismatched.code, 0);
  assert.equal(mismatched.stdout, "");
  assert.deepEqual(f.requests.map(request => [request.method, request.url]), Array(3).fill(["GET", publicationRoute]));
});

test("publish follows its release ID and preserves a successful publication on site failure", async t => {
  let currentSite = site;
  let stall = false;
  let siteUnavailable = false;
  let accepted = "published";
  let acceptedId = publicationId;
  const published = { id: publicationId, sourceId, submissionId, status: "published", stage: "close", error: null, result: {
    publicRoot, version: "2026.11.17-1", publication: { version_id: publicationId },
  } };
  const f = await fixture(t, ({ url, body, method }) => {
    if (url === publishRoute && (body.preflight || body.dryRun)) return { payload: {
      preflight: { submissionId, sessionId, systemId, version: "2026.11.17-1" },
    } };
    if (url === publishRoute) return { status: 202, payload: {
      publication: accepted === "published" ? published : { id: acceptedId, sourceId, submissionId, status: accepted, stage: "queued", error: null, result: null },
    } };
    if (url === sessionRoute + "/status") return { payload: { session: f.session, submissions: [{ id: submissionId, status: "submitted" }] } };
    if (url === publicationRoute && method === "GET") return { payload: { publication: { ...published, status: "failed", stage: "build", error: "Build failed: missing token color.brand", result: null } } };
    if (url === siteRoute) {
      if (stall) return { hang: true };
      if (siteUnavailable) return { status: 503, payload: { error: "Temporary site read failure" } };
      return { payload: { site: currentSite } };
    }
    if (url === sourceRoute) return { payload: {
      currentVersion: { id: randomUUID(), sourceCommit: oldCommit },
      versions: [{ id: publicationId, sourceCommit: newCommit }],
    } };
  });
  const dryRun = await f.run("publish", "--submission", submissionId, "--dry-run", "--json");
  assert.equal(dryRun.code, 0, dryRun.stderr);
  assert.equal(f.requests.length, 1);
  const pending = await f.run("publish", "--submission", submissionId, "--yes");
  assert.equal(pending.code, 0, pending.stderr);
  assert.match(pending.stdout, /Published: https:\/\/example\.test/);
  // The id is printed as soon as the host accepts, before the published line.
  const acceptedLine = pending.stdout.indexOf(`Publication ${publicationId}: published (submission ${submissionId})`);
  assert.ok(acceptedLine >= 0 && acceptedLine < pending.stdout.indexOf("Published:"), pending.stdout);
  const npx = "npx --yes @dtconcepts/timds@latest";
  const checkArgs = `publication show ${publicationId} --portal-url '${f.portal}'`;
  assert.ok(pending.stdout.includes(`Check: ${npx} ${checkArgs}`), pending.stdout);
  assert.match(pending.stdout, new RegExp(`Site deployment ${newCommit}: pending`));
  assert.ok(pending.stdout.includes(`Follow: ${npx} site show --source-id ${sourceId} --portal-url '${f.portal}' --wait --commit ${newCommit}`), pending.stdout);
  currentSite = failedSite;
  const failed = await f.run("publish", "--submission", submissionId, "--yes", "--wait-site", "--json");
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /Design System publication succeeded/);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.status, "published");
  assert.equal(report.result.publicRoot, publicRoot);
  assert.equal(report.siteDeployment.status, "failed");
  assert.equal(report.site.deployments[0].buildOutput, failedDeployment.buildOutput);
  assert.equal(JSON.parse(await readFile(f.state, "utf8")).session.status, "closed");
  currentSite = null;
  const noSite = await f.run("publish", "--submission", submissionId, "--yes", "--wait-site", "--json");
  assert.equal(noSite.code, 0, noSite.stderr);
  assert.equal(JSON.parse(noSite.stdout).site, null);
  assert.equal(f.requests.at(-1).url, siteRoute);

  siteUnavailable = true;
  const unavailable = await f.run("publish", "--submission", submissionId, "--yes", "--json");
  assert.equal(unavailable.code, 0, unavailable.stderr);
  const unavailableReport = JSON.parse(unavailable.stdout);
  assert.equal(unavailableReport.siteDeployment.status, "unknown");
  assert.equal(unavailableReport.siteDeployment.sourceCommit, newCommit);
  assert.match(unavailableReport.siteFollowCommand, new RegExp(`--wait --commit ${newCommit}$`));

  // --no-wait returns after the accept, leaves a queued session open, and
  // publication show reads the state later without writing anything.
  assert.match((await f.run("publish", "--submission", submissionId, "--yes", "--no-wait", "--wait-site")).stderr, /--no-wait returns before the site deploys/);
  assert.match((await f.run("publish", "--submission", submissionId, "--no-wait", "--dry-run")).stderr, /--no-wait requires a publication/);
  await writeFile(f.state, JSON.stringify({ apiVersion: 1, session: f.session, provider: { kind: "hosted", url: f.portal }, files: [] }));
  accepted = "queued";
  const before = f.requests.length;
  const started = await f.run("publish", "--yes", "--no-wait");
  assert.equal(started.code, 0, started.stderr);
  assert.ok(started.stdout.trim().endsWith(`Publication ${publicationId}: queued (submission ${submissionId})\nCheck: ${npx} ${checkArgs}`), started.stdout);
  assert.equal(JSON.parse(await readFile(f.state, "utf8")).session.status, "open");
  assert.ok(f.requests.slice(before).every(request => request.url !== publicationRoute && request.url !== siteRoute), "no polling");
  const startedJson = await f.run("publish", "--yes", "--no-wait", "--json");
  assert.equal(startedJson.code, 0, startedJson.stderr);
  assert.ok(startedJson.stderr.includes(`Check: ${npx} ${checkArgs}`), startedJson.stderr);
  assert.deepEqual(JSON.parse(startedJson.stdout), { id: publicationId, sourceId, submissionId, status: "queued", stage: "queued", error: null, result: null, apiVersion: 1 });
  const read = before => f.requests.slice(before).map(request => `${request.method} ${request.url}`);
  const shown = await f.run("publication", "show", publicationId, "--portal-url", f.portal);
  assert.equal(shown.code, 0, shown.stderr);
  assert.equal(shown.stdout.trim(), [`Publication ${publicationId}: failed (build)`, `Submission: ${submissionId}`,
    "Error: Build failed: missing token color.brand", `Source: ${sourceId}`].join("\n"));
  const reads = f.requests.length;
  const shownJson = await f.run("publication", "show", publicationId, "--json");
  assert.equal(shownJson.code, 0, shownJson.stderr);
  assert.equal(JSON.parse(shownJson.stdout).error, "Build failed: missing token color.brand");
  assert.deepEqual(read(reads), [`GET ${publicationRoute}`]);
  assert.notEqual((await f.run("publication", "show", randomUUID(), "--portal-url", f.portal)).code, 0);

  // An npm client can copy the printed command and run its pinned CLI.
  await writeFile(path.join(f.root, "package.json"), JSON.stringify({ scripts: { timds: "timds" } }));
  await mkdir(path.join(f.root, "node_modules", ".bin"), { recursive: true });
  await symlink(cli, path.join(f.root, "node_modules", ".bin", "timds"));
  const npmOptions = { cwd: f.root, env: f.env };
  const viaScript = await exec("npm", ["run", "--silent", "timds", "--", "publish", "--yes", "--no-wait"], npmOptions);
  const check = viaScript.stdout.split("\n").find(line => line.startsWith("Check: "))?.slice("Check: ".length);
  assert.equal(check, `npm run timds -- ${checkArgs}`);
  const checked = await exec("sh", ["-c", check], npmOptions);
  assert.ok(checked.stdout.includes(`Publication ${publicationId}: failed (build)`), checked.stdout);

  acceptedId = "two words";
  const malformed = await f.run("publish", "--yes", "--no-wait");
  assert.notEqual(malformed.code, 0);
  assert.doesNotMatch(malformed.stdout, /Check:/);

  accepted = "published";
  stall = true;
  const timeout = await f.run("publish", "--submission", submissionId, "--yes", "--wait-site", "--timeout-seconds", "1", "--json");
  assert.equal(timeout.code, 1);
  const timeoutReport = JSON.parse(timeout.stdout);
  assert.equal(timeoutReport.siteDeployment.status, "timeout");
  assert.equal(timeoutReport.siteFollowCommand, undefined);
});

test("rollback only replaces the live release the publisher reviewed", async t => {
  const targetLabel = "2026.11.16-1";
  const targetId = randomUUID();
  const newerId = randomUUID();
  let currentVersionId = publicationId;
  let publishDuringRollback = false;
  const f = await fixture(t, ({ url, method, body }) => {
    if (url !== `/api/timds/design-systems/${encodeURIComponent(systemId)}/rollback` || method !== "POST") return;
    assert.equal(body.version, targetLabel);
    if (body.expectedCurrentVersionId !== undefined && body.expectedCurrentVersionId !== currentVersionId) {
      return { status: 409, payload: { error: "The current publication changed" } };
    }
    if (body.dryRun) {
      const payload = { dryRun: true, versionId: targetId, currentVersionId };
      if (publishDuringRollback) currentVersionId = newerId;
      return { payload };
    }
    currentVersionId = targetId;
    return { payload: { action: "rollback" } };
  });
  const args = ["rollback", targetLabel, "--expected-current-version-id", publicationId, "--yes"];
  publishDuringRollback = true;
  const raced = await f.run(...args);
  assert.equal(raced.code, 1, raced.stdout);
  assert.match(raced.stderr, /current publication changed/);
  assert.equal(currentVersionId, newerId);
  assert.deepEqual(f.requests.map(r => r.body.expectedCurrentVersionId), [publicationId, publicationId]);

  const stale = await f.run(...args);
  assert.equal(stale.code, 1);
  assert.equal(f.requests.length, 3);
  assert.equal(f.requests.at(-1).body.dryRun, true);
  publishDuringRollback = false;
  currentVersionId = publicationId;
  const applied = await f.run(...args);
  assert.equal(applied.code, 0, applied.stderr);
  assert.equal(currentVersionId, targetId);
});
