import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { runHostedCommand } from "./hosted.mjs";
import { terminalText } from "./hosted-site.mjs";

const common = "[--system-id ID] [--root PATH] [--portal-url URL] [--json]";
const one = `[--agent KEY] ${common}`;
export const AGENT_USAGE = `  timds agent list ${common}
  timds agent create KEY --name NAME ${common}
  timds agent delete KEY [--yes] ${common}
  timds agent status ${one}
  timds agent log [--after SEQ] [--limit N] ${one}
  timds agent note TEXT|--file PATH|--stdin ${one}
  timds agent answer ASK_SEQ TEXT|--file PATH|--stdin ${one}
  timds agent charter [--file PATH|--stdin] ${one}
  timds agent pause [--reason TEXT] ${one}
  timds agent resume ${one}
  timds agent redact SEQ [--yes] ${one}`;
const help = `Usage:
${AGENT_USAGE}

  A hosted design system can have several agents, each with its own private
  log. Owners (host administrators today) create and delete them, leave them
  notes, answer their asks, set their charter, and pause or resume them.
  --agent selects one by key (default main). A new agent starts paused, and a
  deleted agent's key cannot be reused. charter without --file or --stdin
  prints the current text. log prints the whole log after --after SEQ, oldest
  first: it reads every page, and --limit N sets the size of each page, not
  how many events are printed. The host checks keys, names and text sizes and
  answers with its own message. --json prints the host's answer as-is.
`;
// Digits Number() carries exactly; the host decides which numbers it accepts.
const integer = /^\d{1,15}$/;

async function readBodyFile(file) {
  const handle = await fs.open(path.resolve(file), "r").catch(error => { if (error.code === "ENOENT") throw new Error(`--file names a missing file: ${file}`); throw error; });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error(`--file must be a regular file: ${file}`);
    return await handle.readFile("utf8");
  } finally { await handle.close(); }
}

async function readBodyStdin() {
  if (process.stdin.isTTY) throw new Error("Pipe the text into --stdin.");
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function confirm(question, refusal) {
  if (!process.stdin.isTTY) throw new Error(refusal);
  const { createInterface } = await import("node:readline/promises");
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try { return /^y(?:es)?$/i.test((await prompt.question(`${question} [y/N] `)).trim()); }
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
  const agent = status.agent ? [`Agent ${terminalText(status.agent.name)} (${terminalText(status.agent.key)})`] : [];
  const pausedBy = { default: "not started yet", owner: "by an owner", agent: "by the agent" }[status.pausedBy] || terminalText(status.pausedBy);
  const lines = [...agent, status.paused ? `State: paused ${pausedBy}${status.pausedReason ? `: ${terminalText(status.pausedReason)}` : ""}` : "State: running"];
  lines.push(status.nextWake ? `Next wake: ${when(status.nextWake.at)}${status.nextWake.reason ? ` (${terminalText(status.nextWake.reason)})` : ""}` : "Next wake: none set");
  lines.push(status.wake ? `Wake: running since ${when(status.wake.startedAt)} (${terminalText(status.wake.id)})` : "Wake: none running");
  if (status.held) lines.push("Held: yes, repeated wake failures stopped retries until an owner writes again");
  const asks = Array.isArray(status.openAsks) ? status.openAsks : [];
  lines.push(`Open asks: ${asks.length}`, `Unheard notes: ${Array.isArray(status.unheardNotes) ? status.unheardNotes.length : 0}`);
  lines.push(`Charter: ${status.charter ? `#${status.charter.seq} ${when(status.charter.at)}` : "not set"}`);
  for (const ask of asks) lines.push("", `Ask #${ask.seq}  ${when(ask.at)}`, terminalText(ask.body ?? ""));
  return lines;
}

export async function runSystemAgentCli(args, { output }) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    "system-id": { type: "string" }, "portal-url": { type: "string" }, root: { type: "string" }, "credentials-path": { type: "string" },
    json: { type: "boolean" }, file: { type: "string" }, stdin: { type: "boolean" }, after: { type: "string" }, limit: { type: "string" },
    reason: { type: "string" }, yes: { type: "boolean" }, agent: { type: "string" }, name: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  const [action, ...rest] = positionals;
  if (values.help || !action || action === "help") return output(help);
  const actions = ["list", "create", "delete", "status", "log", "note", "answer", "charter", "pause", "resume", "redact"];
  const bodied = ["note", "answer", "charter"].includes(action);
  const fromFile = values.file !== undefined;
  const text = action === "answer" ? rest.slice(1) : action === "note" ? rest : [];
  const registry = ["list", "create", "delete"].includes(action);
  const positionalCount = { list: 0, create: 1, delete: 1, status: 0, log: 0, note: rest.length, answer: rest.length, charter: 0, pause: 0, resume: 0, redact: 1 }[action];
  // A key fills one URL path segment, so it is never empty or a dot segment;
  // its shape is the host's to check.
  const key = registry ? rest[0] : values.agent ?? "main";
  if (!actions.includes(action) || rest.length !== positionalCount
    || (action !== "list" && ["", ".", ".."].includes(key))
    || (action === "answer" && !integer.test(rest[0] ?? ""))
    || (action === "redact" && !integer.test(rest[0] ?? ""))
    || (!bodied && (fromFile || values.stdin)) || (fromFile && values.stdin)
    || (["note", "answer"].includes(action) && Number(text.length > 0) + Number(fromFile) + Number(Boolean(values.stdin)) !== 1)
    || (action !== "log" && (values.after !== undefined || values.limit !== undefined))
    || (values.after !== undefined && !integer.test(values.after))
    || (values.limit !== undefined && !integer.test(values.limit))
    || (registry && values.agent !== undefined)
    || ((action === "create") !== (values.name !== undefined))
    || (action !== "pause" && values.reason !== undefined) || (!["redact", "delete"].includes(action) && values.yes)) throw new Error(help);
  const name = values.name?.trim();

  const run = (command, agent) => runHostedCommand(command, {
    root: values.root, systemId: values["system-id"], portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], agent: { key, ...agent },
  });
  const print = result => { output(JSON.stringify(result, null, 2)); return result; };

  if (action === "list") {
    const result = await run("agent-list");
    if (values.json) return print(result);
    for (const agent of result.agents || []) output(`${terminalText(agent.key)}  ${terminalText(agent.name)}  ${when(agent.createdAt)}`);
    if (!result.agents?.length) output("This design system has no agents. Create one with timds agent create KEY --name NAME.");
    return result;
  }
  if (action === "create") {
    const result = await run("agent-create", { name });
    if (values.json) return print(result);
    output(`Created agent ${terminalText(result.agent?.name ?? name)} (${terminalText(result.agent?.key ?? key)}). It starts paused; run timds agent resume --agent ${key} to start it.`);
    return result;
  }
  if (action === "delete") {
    const warning = `Deleting agent ${key} erases its whole log, and the key ${key} cannot be used again.`;
    if (!values.yes && !await confirm(`${warning} Delete it?`, `${warning} Pass --yes to confirm in noninteractive sessions.`)) throw new Error("Deletion cancelled; pass --yes to confirm.");
    const result = await run("agent-delete");
    if (values.json) return print(result);
    output(`Deleted agent ${terminalText(result.agent?.key ?? key)}; its log was erased.`);
    return result;
  }

  if (action === "status" || (action === "charter" && !fromFile && !values.stdin)) {
    const status = await run("agent-status");
    if (values.json) return print(status);
    if (action === "status") for (const line of describeStatus(status)) output(line);
    else if (!status.charter) output("No charter is set.");
    else if (typeof status.charter.text !== "string") output("The charter was redacted.");
    else output(terminalText(status.charter.text));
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
    if (!values.yes && !await confirm(`Blank the body of agent event #${seq}? This cannot be undone.`, "Redaction needs confirmation; pass --yes in noninteractive sessions.")) throw new Error("Redaction cancelled; pass --yes to confirm.");
    const result = await run("agent-redact", { seq });
    if (values.json) return print(result);
    output(`Redacted agent event #${result.event?.seq ?? seq}.`);
    return result;
  }
  const kind = action === "pause" ? "paused" : action === "resume" ? "resumed" : action;
  const body = fromFile ? await readBodyFile(values.file) : values.stdin ? await readBodyStdin() : bodied ? text.join(" ") : values.reason;
  if (["note", "answer"].includes(kind) && !body) throw new Error(`The ${kind} is empty.`);
  const event = { eventId: randomUUID(), kind, ...(body === undefined ? {} : { body }), ...(action === "answer" ? { refs: { askSeq: Number(rest[0]) } } : {}) };
  const result = await run("agent-append", { event });
  if (values.json) return print(result);
  const posted = { note: "Note", answer: "Answer", charter: "Charter", paused: "Pause", resumed: "Resume" }[kind];
  output(`${posted} recorded as agent event #${result.event?.seq ?? "?"}.`);
  return result;
}
