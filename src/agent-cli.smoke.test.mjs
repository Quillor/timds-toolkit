import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/timds.mjs", import.meta.url));
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const sourceId = randomUUID();
const systemId = "timds-example/core";
const base = `/api/timds/design-systems/${encodeURIComponent(systemId)}`;
const event = (seq, writer, kind, body, extra = {}) => ({
  id: randomUUID(), seq, at: `2026-12-01T10:00:${String(seq).padStart(2, "0")}.000Z`, writer, kind, body,
  principalId: null, principalName: writer === "owner" ? "Example Owner" : null, wakeId: null, refs: {}, data: null,
  redactedAt: null, redactedBy: null, ...extra,
});
const timeline = [
  event(1, "owner", "resumed", null),
  event(2, "owner", "note", "Tighten the button tokens."),
  event(3, "agent", "ask", "Should secondary buttons keep the outline?"),
  event(4, "host", "wake_ended", null, { data: { outcome: "ok", durationMs: 1200, dropped: [] } }),
];
const main = { id: randomUUID(), key: "main", name: "Main", createdAt: "2026-12-01T08:00:00.000Z", createdBy: randomUUID() };
const status = {
  sourceId, agent: { id: main.id, key: "main", name: "Main" }, paused: false, pausedBy: null, pausedReason: null,
  charter: { seq: 5, at: "2026-12-01T09:00:00.000Z", text: "Keep the system small." }, tools: null,
  openAsks: [{ seq: 3, at: timeline[2].at, body: timeline[2].body }], unheardNotes: [2],
  nextWake: { at: "2026-12-02T09:00:00.000Z", requestedAt: "2026-12-02T09:00:00.000Z", reason: "Weekly token review" },
  wake: null, held: false, cursor: 1, latestSeq: 4,
};

async function fixture(t, { enabled = true, keyRoutes = true } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "timds-agent-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  let seq = timeline.length;
  const agents = [main];
  const used = new Set(["main"]);
  const keys = [{ name: "search-api", scope: "organization", updatedAt: "2026-12-01T07:00:00.000Z" }];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const url = new URL(request.url, "http://localhost");
    const entry = { method: request.method, path: url.pathname, query: url.searchParams, version: request.headers["x-timds-api-version"],
      authorization: request.headers.authorization, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined };
    requests.push(entry);
    const send = (code, payload) => { response.writeHead(code, { "Content-Type": "application/json" }); response.end(JSON.stringify(payload)); };
    if (request.method === "GET" && entry.path === base) return send(200, { apiVersion: 1, source: { id: sourceId, systemId } });
    if (enabled && keyRoutes && entry.path.startsWith(`${base}/agent-keys`)) {
      if (request.method === "GET" && entry.path === `${base}/agent-keys`) return send(200, { apiVersion: 1, sourceId, keys });
      const [, name, deletion] = entry.path.slice(base.length).match(/^\/agent-keys\/([a-z][a-z0-9-]*)(\/deletion)?$/) || [];
      if (request.method === "PUT" && name && !deletion) {
        const key = { name, scope: entry.body.scope, updatedAt: "2026-12-01T11:30:00.000Z" };
        const index = keys.findIndex(item => item.name === name && item.scope === key.scope);
        keys.splice(index < 0 ? keys.length : index, 1, key);
        return send(200, { apiVersion: 1, sourceId, key });
      }
      if (request.method === "POST" && deletion) {
        const index = keys.findIndex(item => item.name === name && item.scope === entry.body.scope);
        if (index < 0) return send(404, { error: "Agent key not found" });
        keys.splice(index, 1);
        return send(200, { apiVersion: 1, sourceId, deleted: true });
      }
      return send(404, { error: "Route not found" });
    }
    if (!enabled || !entry.path.startsWith(`${base}/agents`)) return send(404, { error: "Route not found" });
    if (entry.path === `${base}/agents`) {
      if (request.method === "GET") return send(200, { apiVersion: 1, sourceId, agents });
      if (used.has(entry.body.key)) return send(409, { error: "An agent with this key already exists" });
      const agent = { id: randomUUID(), key: entry.body.key, name: entry.body.name, createdAt: "2026-12-01T11:00:00.000Z", createdBy: main.createdBy };
      agents.push(agent); used.add(agent.key);
      return send(201, { apiVersion: 1, sourceId, agent });
    }
    const [, key, rest = ""] = entry.path.slice(base.length).match(/^\/agents\/([^/]+)(.*)$/) || [];
    const agent = agents.find(item => item.key === key);
    if (!agent) return send(404, { error: "Agent not found" });
    if (request.method === "POST" && rest === "/deletion") {
      agents.splice(agents.indexOf(agent), 1);
      return send(200, { apiVersion: 1, sourceId, agent: { ...agent, deletedAt: "2026-12-01T12:00:00.000Z" } });
    }
    if (request.method === "GET" && rest === "") return send(200, { apiVersion: 1, ...status });
    if (request.method === "GET" && rest === "/events") {
      const after = Number(entry.query.get("after"));
      const page = timeline.filter(item => item.seq > after).slice(0, Number(entry.query.get("limit")) || 100);
      return send(200, { apiVersion: 1, sourceId, events: page, latestSeq: timeline.length, hasMore: page.at(-1)?.seq < timeline.length });
    }
    if (request.method === "POST" && rest === "/events") {
      const { kind, body, refs = {} } = entry.body;
      return send(201, { apiVersion: 1, sourceId, event: event(++seq, "owner", kind, body ?? null, { refs }) });
    }
    send(404, { error: "Route not found" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const portal = `http://127.0.0.1:${server.address().port}`;
  const run = async (args, { input = "", code: expected = 0 } = {}) => {
    const child = spawn(process.execPath, [cli, "agent", ...args, "--system-id", systemId, "--portal-url", portal], {
      cwd: directory, env: { ...process.env, TIMDS_ACCESS_TOKEN: "synthetic-cli-token" }, signal: AbortSignal.timeout(10_000),
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", chunk => stdout.push(chunk));
    child.stderr.on("data", chunk => stderr.push(chunk));
    child.stdin.end(input);
    const [code] = await once(child, "close");
    const result = { stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") };
    assert.equal(code, expected, result.stderr);
    return result;
  };
  return { directory, requests, run };
}

test("the agent CLI reads and writes a system agent log over HTTP", async t => {
  const { directory, requests, run } = await fixture(t);

  const plain = (await run(["status"])).stdout;
  assert.match(plain, /^Agent Main \(main\)\nState: running$/m);
  assert.match(plain, /^Next wake: 2026-12-02T09:00:00\.000Z \(Weekly token review\)$/m);
  assert.match(plain, /^Open asks: 1$/m);
  assert.match(plain, /^Unheard notes: 1$/m);
  assert.match(plain, /^Ask #3 .*\nShould secondary buttons keep the outline\?$/m);
  assert.deepEqual(JSON.parse((await run(["status", "--json"])).stdout), { apiVersion: 1, ...status });

  const log = (await run(["log", "--limit", "2"])).stdout;
  assert.deepEqual(requests.filter(item => item.path === `${base}/agents/main/events`).map(item => [item.query.get("after"), item.query.get("limit")]), [["0", "2"], ["2", "2"]]);
  assert.match(log, /^#2  2026-12-01T10:00:02\.000Z  owner \(Example Owner\)  note\nTighten the button tokens\.$/m);
  assert.match(log, /^#4 .* host  wake_ended\ndata: \{"outcome":"ok"/m);
  assert.ok(log.indexOf("#1 ") < log.indexOf("#4 "));

  assert.match((await run(["note", "Use the example.com palette next."])).stdout, /^Note recorded as agent event #5\.$/m);
  const note = requests.at(-1);
  assert.equal(note.method, "POST");
  assert.equal(note.path, `${base}/agents/main/events`);
  assert.equal(note.version, "1");
  assert.equal(note.authorization, "Bearer synthetic-cli-token");
  assert.equal(note.body.kind, "note");
  assert.equal(note.body.body, "Use the example.com palette next.");
  assert.equal(note.body.apiVersion, 1);
  assert.match(note.body.eventId, uuid);

  await run(["answer", "3", "--stdin"], { input: "Keep the outline." });
  assert.deepEqual(requests.at(-1).body, { eventId: requests.at(-1).body.eventId, kind: "answer", body: "Keep the outline.", refs: { askSeq: 3 }, apiVersion: 1 });
  assert.notEqual(requests.at(-1).body.eventId, note.body.eventId);

  const charter = path.join(directory, "charter.md");
  await writeFile(charter, "Look after the tokens.\nAsk before renaming.\n");
  await run(["charter", "--file", charter]);
  assert.deepEqual([requests.at(-1).body.kind, requests.at(-1).body.body], ["charter", "Look after the tokens.\nAsk before renaming.\n"]);
  assert.equal((await run(["charter"])).stdout, "Keep the system small.\n");
  assert.equal((await run(["tools"])).stdout, "No toolbox is set.\n");
  status.tools = { seq: 6, at: "2026-12-01T09:30:00.000Z", text: null };
  assert.equal((await run(["tools"])).stdout, "The toolbox was redacted.\n");

  await run(["pause", "--reason", "Holiday freeze", "--agent", "main"]);
  assert.deepEqual([requests.at(-1).body.kind, requests.at(-1).body.body], ["paused", "Holiday freeze"]);
  const resumed = JSON.parse((await run(["resume", "--json"])).stdout);
  assert.equal(resumed.event.kind, "resumed");
  assert.equal("body" in requests.at(-1).body, false);

  const posts = requests.filter(item => item.method === "POST").length;
  assert.match((await run(["note", "x".repeat(16 * 1024 + 1)], { code: 1 })).stderr, /The note is 16385 bytes; the host accepts at most 16 KiB\./);
  assert.match((await run(["tools", "--stdin"], { input: "[]", code: 1 })).stderr, /The toolbox must be a JSON object\./);
  assert.equal(requests.filter(item => item.method === "POST").length, posts);
});

test("the agent CLI lists, creates and deletes a system's agents", async t => {
  const { requests, run } = await fixture(t);
  assert.match((await run(["list"])).stdout, /^main  Main  2026-12-01T08:00:00\.000Z$/m);

  assert.match((await run(["create", "tokens", "--name", " Token keeper "])).stdout, /^Created agent Token keeper \(tokens\)\. It starts paused/m);
  assert.deepEqual([requests.at(-1).method, requests.at(-1).path, requests.at(-1).body], ["POST", `${base}/agents`, { key: "tokens", name: "Token keeper", apiVersion: 1 }]);
  assert.deepEqual(JSON.parse((await run(["list", "--json"])).stdout).agents.map(agent => agent.key), ["main", "tokens"]);
  assert.match((await run(["create", "tokens", "--name", "Again"], { code: 1 })).stderr, /TimDS host returned 409: An agent with this key already exists/);

  const sent = requests.length;
  assert.match((await run(["create", "Tokens_2", "--name", "Bad"], { code: 1 })).stderr, /An agent key is a lowercase letter/);
  assert.match((await run(["create", "brand", "--name", "  "], { code: 1 })).stderr, /An agent name is 1 to 80 characters\./);
  assert.match((await run(["delete", "tokens"], { code: 1 })).stderr, /erases its whole log, and the key tokens cannot be used again\. Pass --yes/);
  assert.equal(requests.length, sent);

  assert.match((await run(["delete", "tokens", "--yes"])).stdout, /^Deleted agent tokens; its log was erased\.$/m);
  assert.equal(requests.at(-1).path, `${base}/agents/tokens/deletion`);
  assert.equal((await run(["status", "--agent", "tokens"], { code: 1 })).stderr, 'TimDS: This design system has no agent "tokens"; run timds agent list to see its agents.\n');
});

test("the agent CLI says when the host has the system agent off", async t => {
  const { run } = await fixture(t, { enabled: false });
  assert.equal((await run(["status"], { code: 1 })).stderr, "TimDS: The system agent is not enabled on this host.\n");
});

test("the agent CLI lists, sets and removes agent keys without showing a value", async t => {
  const { directory, requests, run } = await fixture(t);
  const secret = "synthetic-key-value-7f3a";
  const outputs = [];
  const runKey = async (args, options) => { const result = await run(["key", ...args], options); outputs.push(result.stdout, result.stderr); return result; };

  assert.equal((await runKey(["list"])).stdout, "search-api  organization  2026-12-01T07:00:00.000Z\n");
  assert.deepEqual(JSON.parse((await runKey(["list", "--json"])).stdout).keys.map(key => key.name), ["search-api"]);
  assert.deepEqual([requests.at(-1).method, requests.at(-1).path], ["GET", `${base}/agent-keys`]);

  const file = path.join(directory, "key.txt");
  await writeFile(file, `${secret}\n`);
  assert.match((await runKey(["set", "search-api", "--file", file])).stdout, /^Saved the organization key search-api; every system in the organization can use it\.$/m);
  const set = requests.at(-1);
  assert.deepEqual([set.method, set.path, set.version, set.authorization], ["PUT", `${base}/agent-keys/search-api`, "1", "Bearer synthetic-cli-token"]);
  assert.deepEqual(set.body, { scope: "organization", value: secret, apiVersion: 1 });
  await runKey(["set", "image-api", "--stdin", "--system-only"], { input: `${secret}\r\n` });
  assert.deepEqual([requests.at(-1).path, requests.at(-1).body], [`${base}/agent-keys/image-api`, { scope: "system", value: secret, apiVersion: 1 }]);

  assert.equal((await runKey(["list"])).stdout, "search-api  organization  2026-12-01T11:30:00.000Z\nimage-api  system  2026-12-01T11:30:00.000Z\n");
  await runKey(["set", "search-api", "--system-only", "--file", file]);
  assert.equal((await runKey(["list"])).stdout, [
    "search-api  organization  2026-12-01T11:30:00.000Z  (overridden for this system)",
    "image-api  system  2026-12-01T11:30:00.000Z",
    "search-api  system  2026-12-01T11:30:00.000Z",
    "",
  ].join("\n"));
  const listed = JSON.parse((await runKey(["list", "--json"])).stdout);
  assert.deepEqual(listed.keys.map(key => [key.name, key.scope]), [["search-api", "organization"], ["image-api", "system"], ["search-api", "system"]]);
  assert.equal(JSON.stringify(listed).includes("overridden"), false);

  const sent = requests.length;
  assert.match((await runKey(["set", "Search_API", "--file", file], { code: 1 })).stderr, /A key name is a lowercase letter followed by up to 63/);
  assert.match((await runKey(["set", "search-api"], { code: 1 })).stderr, /timds agent key set NAME/);
  assert.match((await runKey(["set", "search-api", secret], { code: 1 })).stderr, /timds agent key set NAME/);
  assert.match((await runKey(["set", "search-api", "--stdin"], { input: "\n", code: 1 })).stderr, /The key value is empty\./);
  assert.match((await runKey(["set", "search-api", "--stdin"], { input: "x".repeat(4097), code: 1 })).stderr, /The key value is 4097 characters; the host accepts at most 4096\./);
  const allowed = /A key value may hold only visible ASCII characters and inner spaces, with no leading or trailing space\./;
  assert.match((await runKey(["set", "search-api", "--stdin"], { input: `${secret}\n\n`, code: 1 })).stderr, allowed);
  assert.match((await runKey(["set", "search-api", "--stdin"], { input: `${secret}\u00e9`, code: 1 })).stderr, allowed);
  assert.match((await runKey(["set", "search-api", "--stdin"], { input: ` ${secret}`, code: 1 })).stderr, allowed);
  assert.match((await runKey(["remove", "image-api", "--system-only"], { code: 1 })).stderr, /Removing this system's key image-api cannot be undone.*Pass --yes/);
  assert.equal(requests.length, sent);

  assert.match((await runKey(["remove", "image-api", "--system-only", "--yes"])).stdout, /^Removed this system's key image-api\.$/m);
  assert.deepEqual([requests.at(-1).method, requests.at(-1).path, requests.at(-1).body], ["POST", `${base}/agent-keys/image-api/deletion`, { scope: "system", apiVersion: 1 }]);
  assert.match((await runKey(["remove", "image-api", "--yes"], { code: 1 })).stderr, /TimDS host returned 404: Agent key not found/);
  for (const text of outputs) assert.equal(text.includes(secret), false);
});

test("the agent key commands say when the host has the system agent off", async t => {
  const { run } = await fixture(t, { enabled: false });
  assert.equal((await run(["key", "list"], { code: 1 })).stderr, "TimDS: The system agent is not enabled on this host.\n");
});

test("the agent key commands say when a host with agents has no key routes yet", async t => {
  const { run } = await fixture(t, { keyRoutes: false });
  assert.equal((await run(["key", "list"], { code: 1 })).stderr, "TimDS: This host does not offer agent keys yet; it may need an update.\n");
});
