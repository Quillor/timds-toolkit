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
  charter: { seq: 5, at: "2026-12-01T09:00:00.000Z", text: "Keep the system small." },
  openAsks: [{ seq: 3, at: timeline[2].at, body: timeline[2].body }], unheardNotes: [2],
  nextWake: { at: "2026-12-02T09:00:00.000Z", requestedAt: "2026-12-02T09:00:00.000Z", reason: "Weekly token review" },
  wake: null, held: false, cursor: 1, latestSeq: 4,
};
// The system's event stream: one mail text and one posted JSON value.
const streamed = [
  { seq: 1, at: "2026-12-01T10:30:01.000Z", source: "inbox", type: "inbox.received", id: randomUUID(), time: "2026-12-01T10:30:00.000Z", subject: "Palette question", truncated: false, data: "Can the accent be warmer?\nThanks." },
  { seq: 2, at: "2026-12-01T10:30:02.000Z", source: "deploys", type: "deploys.finished", id: "build-7", time: null, subject: null, truncated: true, data: { status: "ok", url: "https://example.com/builds/7" } },
];
const senderAddress = "https://studio.example.com/in?t=synthetic-sender-address";

// `refusal` is the sentence a host gives on every agent and stream route: its
// own when the feature is off, the router's when it is too old to have the
// routes. `command` is the CLI group the fixture runs.
async function fixture(t, { refusal, command = "agent" } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "timds-agent-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  let seq = timeline.length;
  const agents = [main];
  const used = new Set(["main"]);
  const senders = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const url = new URL(request.url, "http://localhost");
    const entry = { method: request.method, path: url.pathname, query: url.searchParams, version: request.headers["x-timds-api-version"],
      authorization: request.headers.authorization, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined };
    requests.push(entry);
    const send = (code, payload) => { response.writeHead(code, { "Content-Type": "application/json" }); response.end(JSON.stringify(payload)); };
    if (!refusal && entry.path.startsWith(`${base}/stream`)) {
      const route = `${request.method} ${entry.path.slice(base.length)}`;
      if (route === "GET /stream") {
        const page = streamed.filter(item => item.seq > Number(entry.query.get("after"))).slice(0, Number(entry.query.get("limit")) || 100);
        return send(200, { apiVersion: 1, sourceId, events: page, latestSeq: streamed.length, hasMore: page.at(-1)?.seq < streamed.length });
      }
      if (route === "GET /stream/senders") return send(200, { apiVersion: 1, sourceId, senders });
      if (route === "POST /stream/senders") {
        // The list carries a mail address, never an http sender's; only this answer has that.
        const address = entry.body.kind === "email" ? `${entry.body.key}.synthetic@mail.example.com` : null;
        const sender = { key: entry.body.key, kind: entry.body.kind, address, createdAt: "2026-12-01T11:00:00.000Z", createdBy: main.createdBy };
        senders.push(sender);
        return send(201, { apiVersion: 1, sourceId, sender: { ...sender, address: address ?? senderAddress } });
      }
      const sender = senders.find(item => route === `POST /stream/senders/${item.key}/deletion`);
      if (!sender) return send(404, { error: "Sender not found" });
      senders.splice(senders.indexOf(sender), 1);
      return send(200, { apiVersion: 1, sourceId, sender });
    }
    if (refusal || !entry.path.startsWith(`${base}/agents`)) return send(404, { error: refusal ?? "Route not found" });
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
    const child = spawn(process.execPath, [cli, command, ...args, "--system-id", systemId, "--portal-url", portal], {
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

  await run(["pause", "--reason", "Holiday freeze", "--agent", "main"]);
  assert.deepEqual([requests.at(-1).body.kind, requests.at(-1).body.body], ["paused", "Holiday freeze"]);
  const resumed = JSON.parse((await run(["resume", "--json"])).stdout);
  assert.equal(resumed.event.kind, "resumed");
  assert.equal("body" in requests.at(-1).body, false);

  const sent = requests.length;
  assert.match((await run(["note", "--stdin"], { code: 1 })).stderr, /The note is empty\./);
  assert.equal(requests.length, sent);
});

test("the agent CLI lists, creates and deletes a system's agents", async t => {
  const { requests, run } = await fixture(t);
  assert.match((await run(["list"])).stdout, /^main  Main  2026-12-01T08:00:00\.000Z$/m);

  assert.match((await run(["create", "tokens", "--name", " Token keeper "])).stdout, /^Created agent Token keeper \(tokens\)\. It starts paused/m);
  assert.deepEqual([requests.at(-1).method, requests.at(-1).path, requests.at(-1).body], ["POST", `${base}/agents`, { key: "tokens", name: "Token keeper", apiVersion: 1 }]);
  assert.deepEqual(JSON.parse((await run(["list", "--json"])).stdout).agents.map(agent => agent.key), ["main", "tokens"]);
  assert.match((await run(["create", "tokens", "--name", "Again"], { code: 1 })).stderr, /TimDS host returned 409: An agent with this key already exists/);

  const sent = requests.length;
  assert.match((await run(["delete", "tokens"], { code: 1 })).stderr, /erases its whole log, and the key tokens cannot be used again\. Pass --yes/);
  assert.equal(requests.length, sent);

  assert.match((await run(["delete", "tokens", "--yes"])).stdout, /^Deleted agent tokens; its log was erased\.$/m);
  assert.equal(requests.at(-1).path, `${base}/agents/tokens/deletion`);
  assert.equal((await run(["status", "--agent", "tokens"], { code: 1 })).stderr, 'TimDS: This design system has no agent "tokens"; run timds agent list to see its agents.\n');
  assert.equal(requests.length, sent + 2);
});

test("the agent CLI says when the host has system agents off or lacks them, in one request", async t => {
  const off = await fixture(t, { refusal: "System agents are not enabled on this host" });
  assert.equal((await off.run(["status"], { code: 1 })).stderr, "TimDS: The system agent is not enabled on this host.\n");
  assert.equal(off.requests.length, 1);

  const old = await fixture(t, { refusal: "Route not found" });
  assert.equal((await old.run(["note", "Hello"], { code: 1 })).stderr, "TimDS: This host does not offer system agents; it may need an update.\n");
  assert.equal(old.requests.length, 1);
});

test("the stream CLI manages senders, reads the system's event stream and says when the host has it off", async t => {
  const { requests, run } = await fixture(t, { command: "stream" });
  assert.equal((await run(["senders"])).stdout, "This design system has no senders. Add one with timds stream add KEY.\n");

  assert.equal((await run(["add", "deploys"])).stdout, `Added sender deploys (http).\nAddress: ${senderAddress}\nThis address is shown only once and is the credential: anyone who has it can send events to this stream.\n`);
  const added = requests.at(-1);
  assert.deepEqual([added.method, added.path, added.version, added.authorization, added.body], ["POST", `${base}/stream/senders`, "1", "Bearer synthetic-cli-token", { key: "deploys", kind: "http", apiVersion: 1 }]);
  assert.equal((await run(["add", "inbox", "--mail"])).stdout, "Added sender inbox (email).\nAddress: inbox.synthetic@mail.example.com\n");
  assert.deepEqual(requests.at(-1).body, { key: "inbox", kind: "email", apiVersion: 1 });
  // The web address was printed by add alone; the list has the mail address.
  assert.equal((await run(["senders"])).stdout, "deploys  http  2026-12-01T11:00:00.000Z\ninbox  email  inbox.synthetic@mail.example.com  2026-12-01T11:00:00.000Z\n");

  assert.equal((await run(["log"])).stdout, [
    "#1  2026-12-01T10:30:01.000Z  inbox.received",
    "subject: Palette question",
    "Can the accent be warmer?",
    "Thanks.",
    "",
    "#2  2026-12-01T10:30:02.000Z  deploys.finished  (truncated)",
    "{",
    '  "status": "ok",',
    '  "url": "https://example.com/builds/7"',
    "}",
    "",
  ].join("\n"));
  assert.match((await run(["log", "--limit", "1"])).stdout, /^Thanks\.\n\nThere are more events\. Continue with timds stream log --after 1\.\n$/m);
  assert.deepEqual(JSON.parse((await run(["log", "--after", "1", "--json"])).stdout), { apiVersion: 1, sourceId, events: [streamed[1]], latestSeq: 2, hasMore: false });
  assert.deepEqual(requests.filter(item => item.path === `${base}/stream`).map(item => [item.query.get("after"), item.query.get("limit")]), [["0", null], ["0", "1"], ["1", null]]);

  assert.equal((await run(["remove", "deploys"])).stdout, "Removed sender deploys. Its address is closed, and the events it delivered stay on the stream.\n");
  assert.deepEqual([requests.at(-1).method, requests.at(-1).path, requests.at(-1).body], ["POST", `${base}/stream/senders/deploys/deletion`, { apiVersion: 1 }]);
  assert.match((await run(["remove", "deploys"], { code: 1 })).stderr, /TimDS host returned 404: Sender not found/);

  const off = await fixture(t, { command: "stream", refusal: "System agents are not enabled on this host" });
  assert.equal((await off.run(["senders"], { code: 1 })).stderr, "TimDS: The system agent is not enabled on this host.\n");
  assert.equal(off.requests.length, 1);
  const old = await fixture(t, { command: "stream", refusal: "Route not found" });
  assert.equal((await old.run(["log"], { code: 1 })).stderr, "TimDS: This host does not offer the system event stream; it may need an update.\n");
  assert.equal(old.requests.length, 1);
});
