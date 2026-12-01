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
  timds agent tools [--file PATH|--stdin] ${one}
  timds agent pause [--reason TEXT] ${one}
  timds agent resume ${one}
  timds agent redact SEQ [--yes] ${one}
  timds agent key list ${common}
  timds agent key set NAME [--system-only] --file PATH|--stdin ${common}
  timds agent key remove NAME [--system-only] [--yes] ${common}`;
const help = `Usage:
${AGENT_USAGE}

  A hosted design system can have several agents (at most 5), each with its
  own private log. Owners (host administrators today) create and delete them,
  leave them notes, answer their asks, set their charter and toolbox, and
  pause or resume them. --agent selects one by key (default main); a KEY is a
  lowercase letter followed by up to 31 lowercase letters, digits or hyphens,
  and a deleted agent's key cannot be reused. A new agent starts paused.
  charter and tools without --file or --stdin print the current text. --json
  prints the host's answer as-is.

  Agent keys are named secrets an agent's tools use. A key is set once for the
  organization, so every system in it can use it; --system-only sets or
  removes this system's own key, which wins over the organization's for this
  system. A NAME is a lowercase letter followed by up to 63 lowercase letters,
  digits or hyphens. key set reads the value from --file or --stdin, never
  from an argument, and trims one trailing newline. A value is 1 to 4096
  visible ASCII characters with inner spaces, no leading or trailing space.
  No command prints a key's value; key list shows names only, and marks an
  organization key that this system's own key of the same name overrides.
`;
const KiB = 1024;
// The contract's body limits, in UTF-8 bytes, for each kind an owner writes.
const limits = { note: [1, 16 * KiB], answer: [1, 16 * KiB], charter: [0, 32 * KiB], tools: [2, 32 * KiB], paused: [0, KiB] };
const sequence = /^[1-9]\d{0,15}$/;
const agentKey = /^[a-z][a-z0-9-]{0,31}$/;
const keyName = /^[a-z][a-z0-9-]{0,63}$/;
const keyMax = 4096;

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

async function confirm(question, refusal) {
  if (!process.stdin.isTTY) throw new Error(refusal);
  const { createInterface } = await import("node:readline/promises");
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try { return /^y(?:es)?$/i.test((await prompt.question(`${question} [y/N] `)).trim()); }
  finally { prompt.close(); }
}

// A key value is read raw and never quoted back: every refusal names only the
// source and the rule. One trailing newline is the editor's or echo's, not the key's.
async function readKeyValue({ file, stdin }) {
  let raw;
  if (file !== undefined) {
    const handle = await fs.open(path.resolve(file), "r").catch(error => { if (error.code === "ENOENT") throw new Error(`--file names a missing file: ${file}`); throw error; });
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new Error(`--file must be a regular file: ${file}`);
      if (info.size > keyMax + 2) throw new Error(`The key value is over the ${keyMax} characters the host accepts.`);
      raw = await handle.readFile();
    } finally { await handle.close(); }
  } else {
    if (process.stdin.isTTY) throw new Error("Pipe the key value into --stdin.");
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > keyMax + 2) throw new Error(`The key value is over the ${keyMax} characters the host accepts.`);
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks);
  }
  const value = raw.toString("utf8").replace(/\r?\n$/, "");
  if (!value) throw new Error("The key value is empty.");
  if (value.length > keyMax) throw new Error(`The key value is ${value.length} characters; the host accepts at most ${keyMax}.`);
  // The host sends the value as an HTTP header: visible ASCII and inner spaces only.
  if (!/^[!-~](?:[ -~]*[!-~])?$/.test(value)) throw new Error("A key value may hold only visible ASCII characters and inner spaces, with no leading or trailing space.");
  return value;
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
  lines.push(`Charter: ${status.charter ? `#${status.charter.seq} ${when(status.charter.at)}` : "not set"}`, `Tools: ${status.tools ? `#${status.tools.seq} ${when(status.tools.at)}` : "not set"}`);
  for (const ask of asks) lines.push("", `Ask #${ask.seq}  ${when(ask.at)}`, terminalText(ask.body ?? ""));
  return lines;
}

export async function runSystemAgentCli(args, { output }) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    "system-id": { type: "string" }, "portal-url": { type: "string" }, root: { type: "string" }, "credentials-path": { type: "string" },
    json: { type: "boolean" }, file: { type: "string" }, stdin: { type: "boolean" }, after: { type: "string" }, limit: { type: "string" },
    reason: { type: "string" }, yes: { type: "boolean" }, agent: { type: "string" }, name: { type: "string" }, "system-only": { type: "boolean" },
    help: { type: "boolean", short: "h" },
  } });
  const [action, ...rest] = positionals;
  if (values.help || !action || action === "help") return output(help);
  if (action === "key") return runAgentKeyCli(values, rest, output);
  const actions = ["list", "create", "delete", "status", "log", "note", "answer", "charter", "tools", "pause", "resume", "redact"];
  const bodied = ["note", "answer", "charter", "tools"].includes(action);
  const fromFile = values.file !== undefined;
  const text = action === "answer" ? rest.slice(1) : action === "note" ? rest : [];
  const registry = ["list", "create", "delete"].includes(action);
  const positionalCount = { list: 0, create: 1, delete: 1, status: 0, log: 0, note: rest.length, answer: rest.length, charter: 0, tools: 0, pause: 0, resume: 0, redact: 1 }[action];
  if (!actions.includes(action) || rest.length !== positionalCount
    || (action === "answer" && !sequence.test(rest[0] ?? ""))
    || (action === "redact" && !sequence.test(rest[0] ?? ""))
    || (!bodied && (fromFile || values.stdin)) || (fromFile && values.stdin)
    || (["note", "answer"].includes(action) && Number(text.length > 0) + Number(fromFile) + Number(Boolean(values.stdin)) !== 1)
    || (action !== "log" && (values.after !== undefined || values.limit !== undefined))
    || (values.after !== undefined && !/^\d{1,16}$/.test(values.after))
    || (values.limit !== undefined && !(/^\d{1,3}$/.test(values.limit) && Number(values.limit) >= 1 && Number(values.limit) <= 500))
    || (registry && values.agent !== undefined)
    || ((action === "create") !== (values.name !== undefined))
    || (action !== "pause" && values.reason !== undefined) || (!["redact", "delete"].includes(action) && values.yes)
    || values["system-only"]) throw new Error(help);
  const key = registry ? rest[0] : values.agent ?? "main";
  if (action !== "list" && !agentKey.test(key)) {
    throw new Error("An agent key is a lowercase letter followed by up to 31 lowercase letters, digits or hyphens.");
  }
  const name = values.name?.trim();
  if (action === "create" && !(name.length >= 1 && name.length <= 80)) throw new Error("An agent name is 1 to 80 characters.");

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
    if (!values.yes && !await confirm(`Blank the body of agent event #${seq}? This cannot be undone.`, "Redaction needs confirmation; pass --yes in noninteractive sessions.")) throw new Error("Redaction cancelled; pass --yes to confirm.");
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

async function runAgentKeyCli(values, [sub, ...rest], output) {
  const fromFile = values.file !== undefined;
  if (!["list", "set", "remove"].includes(sub) || rest.length !== (sub === "list" ? 0 : 1)
    || values.agent !== undefined || values.name !== undefined || values.reason !== undefined || values.after !== undefined || values.limit !== undefined
    || (sub === "set" ? Number(fromFile) + Number(Boolean(values.stdin)) !== 1 : fromFile || values.stdin)
    || (sub === "list" && values["system-only"]) || (sub !== "remove" && values.yes)) throw new Error(help);
  const name = rest[0];
  if (sub !== "list" && !keyName.test(name)) throw new Error("A key name is a lowercase letter followed by up to 63 lowercase letters, digits or hyphens.");
  const scope = values["system-only"] ? "system" : "organization";
  const run = (command, input) => runHostedCommand(command, {
    root: values.root, systemId: values["system-id"], portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], agent: { keyName: name, scope, ...input },
  });
  const print = result => { output(JSON.stringify(result, null, 2)); return result; };
  const which = scope === "system" ? `this system's key ${name}` : `the organization key ${name}`;

  if (sub === "list") {
    const result = await run("agent-key-list");
    if (values.json) return print(result);
    // A system key wins over the organization key of the same name here.
    const own = new Set((result.keys || []).filter(key => key.scope === "system").map(key => key.name));
    for (const key of result.keys || []) {
      const overridden = key.scope === "organization" && own.has(key.name) ? "  (overridden for this system)" : "";
      output(`${terminalText(key.name)}  ${terminalText(key.scope)}  ${when(key.updatedAt)}${overridden}`);
    }
    if (!result.keys?.length) output("No agent keys are set for this design system or its organization. Set one with timds agent key set NAME --file PATH.");
    return result;
  }
  if (sub === "set") {
    const value = await readKeyValue({ file: values.file, stdin: values.stdin });
    const result = await run("agent-key-set", { value });
    if (values.json) return print(result);
    output(scope === "system" ? `Saved this system's key ${name}; it wins over an organization key of the same name here.` : `Saved the organization key ${name}; every system in the organization can use it.`);
    return result;
  }
  const warning = `Removing ${which} cannot be undone; ${scope === "system" ? "this system's agents fall back to the organization's key, if any" : "systems without their own key lose it"}.`;
  if (!values.yes && !await confirm(`${warning} Remove it?`, `${warning} Pass --yes to confirm in noninteractive sessions.`)) throw new Error("Removal cancelled; pass --yes to confirm.");
  const result = await run("agent-key-remove");
  if (values.json) return print(result);
  output(`Removed ${which}.`);
  return result;
}
