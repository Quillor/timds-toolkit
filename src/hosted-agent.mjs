import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { runHostedCommand } from "./hosted.mjs";
import { terminalText } from "./hosted-site.mjs";

const common = "[--system-id ID] [--root PATH] [--portal-url URL] [--json]";
export const AGENT_USAGE = `  timds agent status ${common}
  timds agent log [--after SEQ] [--limit N] ${common}
  timds agent note TEXT|--file PATH|--stdin ${common}
  timds agent answer ASK_SEQ TEXT|--file PATH|--stdin ${common}
  timds agent charter [--file PATH|--stdin] ${common}
  timds agent tools [--file PATH|--stdin] ${common}
  timds agent pause [--reason TEXT] ${common}
  timds agent resume ${common}
  timds agent redact SEQ [--yes] ${common}`;
const help = `Usage:
${AGENT_USAGE}

  The system agent keeps a private log per hosted design system. Owners (host
  administrators today) leave it notes, answer its asks, set its charter and
  toolbox, and pause or resume it. charter and tools without --file or --stdin
  print the current text. --json prints the host's answer as-is.
`;
const KiB = 1024;
// The contract's body limits, in UTF-8 bytes, for each kind an owner writes.
const limits = { note: [1, 16 * KiB], answer: [1, 16 * KiB], charter: [0, 32 * KiB], tools: [2, 32 * KiB], paused: [0, KiB] };
const sequence = /^[1-9]\d{0,15}$/;

async function readBodyFile(file, max) {
  const handle = await fs.open(path.resolve(file), "r").catch(error => { if (error.code === "ENOENT") throw new Error(`--file names a missing file: ${file}`); throw error; });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error(`--file must be a regular file: ${file}`);
    if (info.size > max) throw new Error(`--file is larger than the ${max / KiB} KiB the host accepts for this entry: ${file}`);
    return await handle.readFile("utf8");
  } finally { await handle.close(); }
}

async function readBodyStdin(max) {
  if (process.stdin.isTTY) throw new Error("Pipe the text into --stdin.");
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > max) throw new Error(`The text on stdin is larger than the ${max / KiB} KiB the host accepts for this entry.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function checkBody(kind, body) {
  const [min, max] = limits[kind];
  const size = Buffer.byteLength(body, "utf8");
  if (size < min) throw new Error(kind === "tools" ? "The toolbox must be a JSON object." : `The ${kind} is empty.`);
  if (size > max) throw new Error(`The ${kind === "paused" ? "reason" : kind} is ${size} bytes; the host accepts at most ${max / KiB} KiB.`);
  if (kind === "tools") {
    let value;
    try { value = JSON.parse(body); } catch (error) { throw new Error(`The toolbox is not valid JSON: ${error.message}`); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The toolbox must be a JSON object.");
  }
  return body;
}

async function confirmRedaction(seq) {
  if (!process.stdin.isTTY) throw new Error("Redaction needs confirmation; pass --yes in noninteractive sessions.");
  const { createInterface } = await import("node:readline/promises");
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try { return /^y(?:es)?$/i.test((await prompt.question(`Blank the body of agent event #${seq}? This cannot be undone. [y/N] `)).trim()); }
  finally { prompt.close(); }
}

const when = value => value ? terminalText(value) : "—";

function describeEvent(event) {
  const writer = event.principalName ? `${event.writer} (${terminalText(event.principalName)})` : event.writer;
  const lines = [`#${event.seq}  ${when(event.at)}  ${terminalText(writer)}  ${terminalText(event.kind)}`];
  const refs = Object.entries(event.refs || {}).map(([key, value]) => `${key}=${value}`);
  if (refs.length) lines.push(terminalText(`refs: ${refs.join(" ")}`));
  if (event.data) lines.push(terminalText(`data: ${JSON.stringify(event.data)}`));
  if (event.redactedAt) lines.push(`[redacted ${when(event.redactedAt)}]`);
  else if (event.body !== null && event.body !== undefined) lines.push(terminalText(event.body));
  return lines;
}

function describeStatus(status) {
  const pausedBy = { default: "not started yet", owner: "by an owner", agent: "by the agent" }[status.pausedBy] || terminalText(status.pausedBy);
  const lines = [status.paused ? `Agent: paused ${pausedBy}${status.pausedReason ? `: ${terminalText(status.pausedReason)}` : ""}` : "Agent: running"];
  lines.push(status.nextWake ? `Next wake: ${when(status.nextWake.at)}${status.nextWake.reason ? ` (${terminalText(status.nextWake.reason)})` : ""}` : "Next wake: none set");
  lines.push(status.wake ? `Wake: running since ${when(status.wake.startedAt)} (${terminalText(status.wake.id)})` : "Wake: none running");
  if (status.held) lines.push("Held: yes, repeated wake failures stopped retries until an owner writes again");
  const asks = Array.isArray(status.openAsks) ? status.openAsks : [];
  lines.push(`Open asks: ${asks.length}`, `Unheard notes: ${Array.isArray(status.unheardNotes) ? status.unheardNotes.length : 0}`);
  lines.push(`Charter: ${status.charter ? `#${status.charter.seq} ${when(status.charter.at)}` : "not set"}`, `Tools: ${status.tools ? `#${status.tools.seq} ${when(status.tools.at)}` : "not set"}`);
  for (const ask of asks) lines.push("", `Ask #${ask.seq}  ${when(ask.at)}`, terminalText(ask.body ?? ""));
  return lines;
}

export async function runSystemAgentCli(args, { output }) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    "system-id": { type: "string" }, "portal-url": { type: "string" }, root: { type: "string" }, "credentials-path": { type: "string" },
    json: { type: "boolean" }, file: { type: "string" }, stdin: { type: "boolean" }, after: { type: "string" }, limit: { type: "string" },
    reason: { type: "string" }, yes: { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  const [action, ...rest] = positionals;
  if (values.help || !action || action === "help") return output(help);
  const actions = ["status", "log", "note", "answer", "charter", "tools", "pause", "resume", "redact"];
  const bodied = ["note", "answer", "charter", "tools"].includes(action);
  const fromFile = values.file !== undefined;
  const text = action === "answer" ? rest.slice(1) : action === "note" ? rest : [];
  const positionalCount = { status: 0, log: 0, note: rest.length, answer: rest.length, charter: 0, tools: 0, pause: 0, resume: 0, redact: 1 }[action];
  if (!actions.includes(action) || rest.length !== positionalCount
    || (action === "answer" && !sequence.test(rest[0] ?? ""))
    || (action === "redact" && !sequence.test(rest[0] ?? ""))
    || (!bodied && (fromFile || values.stdin)) || (fromFile && values.stdin)
    || (["note", "answer"].includes(action) && Number(text.length > 0) + Number(fromFile) + Number(Boolean(values.stdin)) !== 1)
    || (action !== "log" && (values.after !== undefined || values.limit !== undefined))
    || (values.after !== undefined && !/^\d{1,16}$/.test(values.after))
    || (values.limit !== undefined && !(/^\d{1,3}$/.test(values.limit) && Number(values.limit) >= 1 && Number(values.limit) <= 500))
    || (action !== "pause" && values.reason !== undefined) || (action !== "redact" && values.yes)) throw new Error(help);

  const run = (command, agent) => runHostedCommand(command, {
    root: values.root, systemId: values["system-id"], portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], agent,
  });
  const print = result => { output(JSON.stringify(result, null, 2)); return result; };

  if (action === "status" || (["charter", "tools"].includes(action) && !fromFile && !values.stdin)) {
    const status = await run("agent-status");
    if (values.json) return print(status);
    if (action === "status") for (const line of describeStatus(status)) output(line);
    else if (!status[action]) output(action === "charter" ? "No charter is set." : "No toolbox is set.");
    else if (typeof status[action].text !== "string") output(action === "charter" ? "The charter was redacted." : "The toolbox was redacted.");
    else output(terminalText(status[action].text));
    return status;
  }
  if (action === "log") {
    const result = await run("agent-events", { after: values.after === undefined ? 0 : Number(values.after), limit: values.limit === undefined ? undefined : Number(values.limit) });
    if (values.json) return print(result);
    result.events.forEach((event, index) => { if (index) output(""); for (const line of describeEvent(event)) output(line); });
    if (!result.events.length) output("No agent events.");
    return result;
  }
  if (action === "redact") {
    const seq = Number(rest[0]);
    if (!values.yes && !await confirmRedaction(seq)) throw new Error("Redaction cancelled; pass --yes to confirm.");
    const result = await run("agent-redact", { seq });
    if (values.json) return print(result);
    output(`Redacted agent event #${result.event?.seq ?? seq}.`);
    return result;
  }
  const kind = action === "pause" ? "paused" : action === "resume" ? "resumed" : action;
  let body;
  if (bodied) {
    const max = limits[kind][1];
    body = checkBody(kind, fromFile ? await readBodyFile(values.file, max) : values.stdin ? await readBodyStdin(max) : text.join(" "));
  } else if (values.reason !== undefined) body = checkBody(kind, values.reason);
  const event = { eventId: randomUUID(), kind, ...(body === undefined ? {} : { body }), ...(action === "answer" ? { refs: { askSeq: Number(rest[0]) } } : {}) };
  const result = await run("agent-append", { event });
  if (values.json) return print(result);
  const posted = { note: "Note", answer: "Answer", charter: "Charter", tools: "Toolbox", paused: "Pause", resumed: "Resume" }[kind];
  output(`${posted} recorded as agent event #${result.event?.seq ?? "?"}.`);
  return result;
}
