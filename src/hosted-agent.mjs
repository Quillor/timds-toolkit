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
  timds agent rename KEY --name NAME ${common}
  timds agent status ${one}
  timds agent snapshot [--out DIR] ${one}
  timds agent log [--after SEQ] [--limit N] ${one}
  timds agent note TEXT|--file PATH|--stdin [--event-id UUID] ${one}
  timds agent answer ASK_SEQ TEXT|--file PATH|--stdin [--event-id UUID] ${one}
  timds agent charter [(--file PATH|--stdin) [--event-id UUID]] ${one}
  timds agent pause [--reason TEXT] [--event-id UUID] ${one}
  timds agent resume [--event-id UUID] ${one}
  timds agent redact SEQ [--yes] ${one}
  timds agent settings [--soul-file PATH|--soul-stdin] [--model ID] [--wake-min SECONDS] [--wake-max SECONDS] [--root PATH] [--portal-url URL] [--json]`;
const help = `Usage:
${AGENT_USAGE}

  A hosted design system can have several agents, each with its own private
  log. Owners (host administrators today) create, rename and delete them,
  leave them notes, answer their asks, set their charter, and pause or resume
  them. --agent KEY selects the agent a command acts on. Without it a command
  acts on the system's only agent; when the system has several it stops
  before doing anything and lists their keys, and when it has none it says
  so. A new agent starts paused, rename changes only the name, and a deleted
  agent's key cannot be reused.
  charter without --file or --stdin prints the current text. snapshot prints
  the files the agent last saved for itself; --out DIR writes them into DIR
  instead. log prints the whole log after --after SEQ, oldest first: it reads
  every page, and --limit N sets the size of each page, not how many events
  are printed.

  note, answer, charter writes, pause and resume print the event id before
  sending it, along with the selected agent key when --agent was omitted.
  With --json these go to standard error. Use --event-id UUID to retry a
  write with the same id and content. Each agent keeps its own event ids.
  For unattended retries, pin --portal-url, --system-id and --agent so each
  attempt reaches the same log.

  settings shows the soul (the text each system agent starts from), model
  and wake bounds in seconds for the whole host. --model also selects the
  model for designer Requests, toolkit repairs and follower updates.
  Only a host administrator can read or change these settings. Pass
  --soul-file, --soul-stdin, --model, --wake-min or --wake-max to change
  the corresponding values. If another administrator saves a change in the
  meantime, the host refuses the write.

  The host checks keys, names, text sizes and settings and answers with its
  own message. --json prints the host's answer as-is; for settings, only its
  agent settings.
`;
// Digits Number() carries exactly; the host decides which numbers it accepts.
const integer = /^\d{1,15}$/;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
// A snapshot file is written into --out only under a plain file name.
const windowsSpecialName = /[<>:"|?*]|[. ]$|^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\.|$)/i;
const plainName = name => name && name !== "." && name !== ".." && !/[\\/\x00-\x1f]/.test(name) && (process.platform !== "win32" || !windowsSpecialName.test(name));

async function readBodyFile(file, flag = "--file") {
  const handle = await fs.open(path.resolve(file), "r").catch(error => { if (error.code === "ENOENT") throw new Error(`${flag} names a missing file: ${file}`); throw error; });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error(`${flag} must be a regular file: ${file}`);
    return await handle.readFile("utf8");
  } finally { await handle.close(); }
}

async function readBodyStdin(flag = "--stdin") {
  if (process.stdin.isTTY) throw new Error(`Pipe the text into ${flag}.`);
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
  // An older host's answer has none of these four; each is shown only when present.
  if (Object.hasOwn(status, "lastWake")) {
    const last = status.lastWake;
    const detail = last && [last.reason && terminalText(last.reason), last.step && `step ${terminalText(last.step)}`].filter(Boolean).join(", ");
    lines.push(last ? `Last wake: ended ${when(last.endedAt)}, ${last.outcome ? terminalText(last.outcome) : "no outcome"}${detail ? ` (${detail})` : ""}` : "Last wake: none");
  }
  if (status.failures && typeof status.failures === "object") lines.push(`Failures: ${Number(status.failures.count) || 0}${status.failures.retryAt ? `, retry due ${when(status.failures.retryAt)}` : ""}`);
  if (status.held) lines.push("Held: yes, repeated wake failures stopped retries until an owner writes again");
  if (Object.hasOwn(status, "snapshot")) {
    const snapshot = status.snapshot;
    const files = Array.isArray(snapshot?.files) ? snapshot.files.map(file => `${terminalText(file.name)} (${file.bytes} bytes)`).join(", ") : "";
    lines.push(snapshot ? `Snapshot: #${snapshot.seq} ${when(snapshot.at)}${snapshot.redactedAt ? `, redacted ${when(snapshot.redactedAt)}` : files ? `: ${files}` : ""}` : "Snapshot: none");
  }
  if (Object.hasOwn(status, "principalId")) lines.push(`Principal: ${status.principalId ? terminalText(status.principalId) : "none"}`);
  const asks = Array.isArray(status.openAsks) ? status.openAsks : [];
  lines.push(`Open asks: ${asks.length}`, `Unheard notes: ${Array.isArray(status.unheardNotes) ? status.unheardNotes.length : 0}`);
  lines.push(`Charter: ${status.charter ? `#${status.charter.seq} ${when(status.charter.at)}` : "not set"}`);
  for (const ask of asks) lines.push("", `Ask #${ask.seq}  ${when(ask.at)}`, terminalText(ask.body ?? ""));
  return lines;
}

function describeSnapshot(snapshot) {
  const files = Object.entries(snapshot.files);
  if (snapshot.seq === null || snapshot.seq === undefined) return ["This agent has no snapshot."];
  if (snapshot.redactedAt) return [`Snapshot #${snapshot.seq}  ${when(snapshot.at)}  [redacted ${when(snapshot.redactedAt)}]`];
  const lines = [`Snapshot #${snapshot.seq}  ${when(snapshot.at)}  ${files.length} ${files.length === 1 ? "file" : "files"}`];
  for (const [name, text] of files) lines.push("", `== ${terminalText(name)} (${Buffer.byteLength(text)} bytes) ==`, terminalText(text));
  return lines;
}

async function writeSnapshot(snapshot, directory) {
  const files = Object.entries(snapshot.files);
  if (snapshot.seq == null || snapshot.redactedAt || !files.length) return [];
  const unsafe = files.find(([name]) => !plainName(name));
  if (unsafe) throw new Error(`The snapshot names a file that is not a plain file name: ${terminalText(JSON.stringify(unsafe[0]))}. Nothing was written.`);
  const root = path.resolve(directory);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(root)).isDirectory()) throw new Error(`Snapshot output must be a directory: ${terminalText(root)}`);
  // A private staging directory on the destination filesystem also serializes exports into it.
  const stage = path.join(root, ".timds-agent-snapshot.tmp");
  try {
    await fs.mkdir(stage, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`Snapshot staging directory already exists: ${terminalText(stage)}. Another export may be running. If a previous export was interrupted, check its originals before removing the directory, or choose a different --out.`);
  }
  const incoming = path.join(stage, "files");
  const originals = path.join(stage, "originals");
  const planned = [];
  const changed = [];
  let keepBackups = false;
  try {
    await fs.mkdir(incoming);
    await fs.mkdir(originals);
    for (const [name, text] of files) {
      const target = path.join(root, name);
      const existing = await fs.lstat(target).catch(error => { if (error.code === "ENOENT") return null; throw error; });
      if (existing && !existing.isFile()) throw new Error(`Snapshot destination must be a regular file: ${terminalText(target)}`);
      const staged = path.join(incoming, name);
      try {
        await fs.writeFile(staged, text, { mode: 0o600, flag: "wx" });
      } catch (error) {
        if (error.code === "EEXIST") throw new Error(`Snapshot file names collide on this filesystem: ${terminalText(name)}`);
        throw error;
      }
      planned.push({ target, staged, backup: existing ? path.join(originals, name) : null, bytes: Buffer.byteLength(text) });
    }
    for (const file of planned) {
      if (file.backup) {
        await fs.rename(file.target, file.backup);
        changed.push(file);
        if (!(await fs.lstat(file.backup)).isFile()) throw new Error(`Snapshot destination changed: ${terminalText(file.target)}`);
      }
      await fs.rename(file.staged, file.target);
      if (!file.backup) changed.push(file);
    }
    return planned;
  } catch (error) {
    try {
      for (const file of changed.reverse()) {
        if (file.backup) await fs.rename(file.backup, file.target);
        else await fs.unlink(file.target);
      }
    } catch (restoreError) {
      keepBackups = true;
      throw new Error(`Snapshot export failed (${error.message}). Restoration failed (${restoreError.message}). Remaining originals are in ${terminalText(originals)}.`, { cause: error });
    }
    throw error;
  } finally {
    if (!keepBackups) await fs.rm(stage, { recursive: true, force: true });
  }
}

function describeSettings(view, { soulText = true } = {}) {
  const shown = (name, unit = "") => {
    const setting = view.settings[name];
    if (!setting) return "not offered by this host";
    if (setting.effective === null) return "not set";
    return `${terminalText(setting.effective)}${unit} (${setting.value === null ? "host default" : "set here"})`;
  };
  const lines = [`Host-wide agent settings, for every agent of every design system (revision ${view.revision})`,
    `Model: ${shown("agentModel")}`, `Soonest wake: ${shown("agentWakeMinSeconds", " seconds")}`, `Latest wake: ${shown("agentWakeMaxSeconds", " seconds")}`];
  const soul = view.settings.agentSoul;
  if (!soul) lines.push("Soul: not offered by this host");
  else if (soul.effective === null) lines.push("Soul: not set");
  else {
    lines.push(`Soul: ${Buffer.byteLength(soul.effective)} bytes (${soul.value === null ? "host default" : "set here"})`);
    if (soulText) lines.push("", terminalText(soul.effective));
  }
  return lines;
}

export async function runSystemAgentCli(args, { output }) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    "system-id": { type: "string" }, "portal-url": { type: "string" }, root: { type: "string" }, "credentials-path": { type: "string" },
    json: { type: "boolean" }, file: { type: "string" }, stdin: { type: "boolean" }, after: { type: "string" }, limit: { type: "string" },
    reason: { type: "string" }, yes: { type: "boolean" }, agent: { type: "string" }, name: { type: "string" }, help: { type: "boolean", short: "h" },
    "event-id": { type: "string" }, out: { type: "string" }, "soul-file": { type: "string" }, "soul-stdin": { type: "boolean" },
    model: { type: "string" }, "wake-min": { type: "string" }, "wake-max": { type: "string" },
  } });
  const [action, ...rest] = positionals;
  if (values.help || !action || action === "help") return output(help);
  const actions = ["list", "create", "delete", "rename", "status", "snapshot", "log", "note", "answer", "charter", "pause", "resume", "redact", "settings"];
  const settingFlags = ["soul-file", "soul-stdin", "model", "wake-min", "wake-max"].filter(flag => values[flag] !== undefined);
  const bodied = ["note", "answer", "charter"].includes(action);
  const fromFile = values.file !== undefined;
  const writing = ["note", "answer", "pause", "resume"].includes(action) || (action === "charter" && (fromFile || values.stdin));
  const text = action === "answer" ? rest.slice(1) : action === "note" ? rest : [];
  const registry = ["list", "create", "delete", "rename"].includes(action);
  const positionalCount = { list: 0, create: 1, delete: 1, rename: 1, status: 0, snapshot: 0, log: 0, note: rest.length, answer: rest.length, charter: 0, pause: 0, resume: 0, redact: 1, settings: 0 }[action];
  // A key fills one URL path segment, so it is never empty or a dot segment;
  // its shape is the host's to check.
  const key = registry ? rest[0] : values.agent;
  if (!actions.includes(action) || rest.length !== positionalCount
    || (!["list", "settings"].includes(action) && key !== undefined && ["", ".", ".."].includes(key))
    || (action === "answer" && !integer.test(rest[0] ?? ""))
    || (action === "redact" && !integer.test(rest[0] ?? ""))
    || (!bodied && (fromFile || values.stdin)) || (fromFile && values.stdin)
    || (["note", "answer"].includes(action) && Number(text.length > 0) + Number(fromFile) + Number(Boolean(values.stdin)) !== 1)
    || (action !== "log" && (values.after !== undefined || values.limit !== undefined))
    || (values.after !== undefined && !integer.test(values.after))
    || (values.limit !== undefined && !integer.test(values.limit))
    || ((registry || action === "settings") && values.agent !== undefined)
    || (["create", "rename"].includes(action) !== (values.name !== undefined))
    || (values["event-id"] !== undefined && (!writing || !uuid.test(values["event-id"])))
    || (action !== "snapshot" && values.out !== undefined) || values.out === ""
    || (action !== "settings" && settingFlags.length) || (action === "settings" && values["system-id"] !== undefined)
    || (values["soul-file"] !== undefined && values["soul-stdin"])
    || [values["wake-min"], values["wake-max"]].some(value => value !== undefined && !integer.test(value))
    || (action !== "pause" && values.reason !== undefined) || (!["redact", "delete"].includes(action) && values.yes)) throw new Error(help);
  const name = values.name?.trim();

  const run = (command, agent) => runHostedCommand(command, {
    root: values.root, systemId: values["system-id"], portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], agent: { key, ...agent },
  });
  const print = result => { output(JSON.stringify(result, null, 2)); return result; };
  // A write's own input is read and checked before any request.
  const kind = action === "pause" ? "paused" : action === "resume" ? "resumed" : action;
  const body = !writing ? undefined : fromFile ? await readBodyFile(values.file) : values.stdin ? await readBodyStdin() : bodied ? text.join(" ") : values.reason;
  if (["note", "answer"].includes(kind) && !body) throw new Error(`The ${kind} is empty.`);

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
  if (action === "rename") {
    const result = await run("agent-rename", { name });
    if (values.json) return print(result);
    output(`Renamed agent ${terminalText(result.agent?.key ?? key)} to ${terminalText(result.agent?.name ?? name)}.`);
    return result;
  }
  if (action === "settings") {
    const settings = {
      ...(values["soul-file"] !== undefined ? { agentSoul: await readBodyFile(values["soul-file"], "--soul-file") } : values["soul-stdin"] ? { agentSoul: await readBodyStdin("--soul-stdin") } : {}),
      ...(values.model !== undefined ? { agentModel: values.model.trim() } : {}),
      ...(values["wake-min"] !== undefined ? { agentWakeMinSeconds: values["wake-min"] } : {}),
      ...(values["wake-max"] !== undefined ? { agentWakeMaxSeconds: values["wake-max"] } : {}),
    };
    if (Object.hasOwn(settings, "agentSoul") && !settings.agentSoul.trim()) throw new Error("The soul is empty.");
    if (Object.hasOwn(settings, "agentModel") && !settings.agentModel) throw new Error("--model is empty.");
    const changing = Object.keys(settings).length > 0;
    const view = await runHostedCommand(changing ? "agent-settings-update" : "agent-settings", {
      root: values.root, portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], agent: { settings },
    });
    if (values.json) return print(view);
    if (changing) output(`Saved ${Object.keys(settings).length === 1 ? "1 agent setting" : `${Object.keys(settings).length} agent settings`}.`);
    for (const line of describeSettings(view, { soulText: !changing })) output(line);
    return view;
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
  if (action === "snapshot") {
    const snapshot = await run("agent-snapshot");
    const written = values.out === undefined ? null : await writeSnapshot(snapshot, values.out);
    if (values.json) return print(snapshot);
    if (!written?.length) { for (const line of describeSnapshot(snapshot)) output(line); return snapshot; }
    for (const file of written) output(`Wrote ${terminalText(file.target)} (${file.bytes} bytes)`);
    return snapshot;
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
    const result = await run("agent-redact", { seq, onAgentSelected: async selectedKey => {
      if (!values.yes && !await confirm(`Blank the body of event #${seq} for agent ${terminalText(selectedKey)}? This cannot be undone.`, "Redaction needs confirmation; pass --yes in noninteractive sessions.")) throw new Error("Redaction cancelled; pass --yes to confirm.");
    } });
    if (values.json) return print(result);
    output(`Redacted agent event #${result.event?.seq ?? seq}.`);
    return result;
  }
  const eventId = values["event-id"] ?? randomUUID();
  // Shown before it is sent, so a caller whose request ends without an answer can send it again.
  const event = { eventId, kind, ...(body === undefined ? {} : { body }), ...(action === "answer" ? { refs: { askSeq: Number(rest[0]) } } : {}) };
  const result = await run("agent-append", { event, onAgentSelected: selectedKey => {
    const receipt = key === undefined ? `Agent: ${terminalText(selectedKey)}\nEvent id: ${eventId}` : `Event id: ${eventId}`;
    if (values.json) process.stderr.write(`${receipt}\n`); else output(receipt);
  } });
  if (values.json) return print(result);
  const posted = { note: "Note", answer: "Answer", charter: "Charter", paused: "Pause", resumed: "Resume" }[kind];
  output(`${posted} recorded as agent event #${result.event?.seq ?? "?"}.`);
  return result;
}
