import { parseArgs } from "node:util";
import { runHostedCommand } from "./hosted.mjs";
import { terminalText } from "./hosted-site.mjs";

const common = "[--system-id ID] [--root PATH] [--portal-url URL] [--json]";
export const STREAM_USAGE = `  timds stream senders ${common}
  timds stream add KEY [--mail] ${common}
  timds stream remove KEY ${common}
  timds stream log [--after SEQ] [--limit N] ${common}`;
const help = `Usage:
${STREAM_USAGE}

  A hosted design system has one private stream of events from outside: mail
  and web posts from other tools. Owners (host administrators today) add and
  remove its senders and read it. add gives a sender a secret web address to
  post to, or a mail address with --mail. A web address is shown only once and
  is the credential: anyone who has it can send events. remove closes a
  sender's address, and the events it delivered stay on the stream. log prints
  one page of events, oldest first: --limit N sets how many events the page
  holds at most, and --after SEQ continues past an event. It also shows what
  the system's agents wrote to each other, as events whose type begins with
  agent. The host checks keys and limits and answers with its own message.
  --json prints the host's answer as-is.
`;
// Digits Number() carries exactly; the host decides which numbers it accepts.
const integer = /^\d{1,15}$/;

const shown = value => value ? terminalText(value) : "—";

function describeEvent(event) {
  const lines = [`#${event.seq}  ${shown(event.at)}  ${terminalText(event.type)}${event.truncated ? "  (truncated)" : ""}`];
  if (event.subject) lines.push(terminalText(`subject: ${event.subject}`));
  if (event.data !== null && event.data !== undefined) lines.push(terminalText(typeof event.data === "string" ? event.data : JSON.stringify(event.data, null, 2)));
  return lines;
}

export async function runSystemStreamCli(args, { output }) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    "system-id": { type: "string" }, "portal-url": { type: "string" }, root: { type: "string" }, "credentials-path": { type: "string" },
    json: { type: "boolean" }, mail: { type: "boolean" }, after: { type: "string" }, limit: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  const [action, ...rest] = positionals;
  if (values.help || !action || action === "help") return output(help);
  const keyed = ["add", "remove"].includes(action);
  // A key fills one URL path segment, so it is never empty or a dot segment;
  // its shape is the host's to check.
  const key = rest[0];
  if (!["senders", "add", "remove", "log"].includes(action) || rest.length !== Number(keyed)
    || (keyed && ["", ".", ".."].includes(key))
    || (action !== "add" && values.mail)
    || (action !== "log" && (values.after !== undefined || values.limit !== undefined))
    || (values.after !== undefined && !integer.test(values.after))
    || (values.limit !== undefined && !integer.test(values.limit))) throw new Error(help);

  // The stream is part of the host's system agents and shares their request path.
  const run = (command, input) => runHostedCommand(command, {
    root: values.root, systemId: values["system-id"], portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], agent: input,
  });
  const print = result => { output(JSON.stringify(result, null, 2)); return result; };

  if (action === "senders") {
    const result = await run("stream-senders");
    if (values.json) return print(result);
    for (const sender of result.senders || []) output(`${terminalText(sender.key)}  ${terminalText(sender.kind)}  ${sender.address ? `${terminalText(sender.address)}  ` : ""}${shown(sender.createdAt)}`);
    if (!result.senders?.length) output("This design system has no senders. Add one with timds stream add KEY.");
    return result;
  }
  if (action === "add") {
    const kind = values.mail ? "email" : "http";
    const result = await run("stream-add", { key, kind });
    if (values.json) return print(result);
    output(`Added sender ${terminalText(result.sender?.key ?? key)} (${kind}).`);
    output(`Address: ${shown(result.sender?.address)}`);
    if (kind === "http") output("This address is shown only once and is the credential: anyone who has it can send events to this stream.");
    return result;
  }
  if (action === "remove") {
    const result = await run("stream-remove", { key });
    if (values.json) return print(result);
    output(`Removed sender ${terminalText(result.sender?.key ?? key)}. Its address is closed, and the events it delivered stay on the stream.`);
    return result;
  }
  const result = await run("stream-events", { after: values.after === undefined ? 0 : Number(values.after), limit: values.limit === undefined ? undefined : Number(values.limit) });
  if (values.json) return print(result);
  result.events.forEach((event, index) => { if (index) output(""); for (const line of describeEvent(event)) output(line); });
  if (!result.events.length) output(values.after === undefined ? "No stream events." : `No stream events after #${Number(values.after)}.`);
  if (result.hasMore && result.events.length) { output(""); output(`There are more events. Continue with timds stream log --after ${result.events.at(-1).seq}.`); }
  return result;
}
