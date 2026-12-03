// The public host contract. Storage, publication and credentials belong to the host.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import ignore from "ignore";
import { cleanPortalUrl, resolveAccessToken, savedPortalUrl } from "./auth.mjs";
import { readUnreleasedNotes } from "./changelog.mjs";
import { assertBinaryInstallation } from "./binary-installation.mjs";
import { hostedCliCommand } from "./executable.mjs";
import { isLineagePath } from "./offshoot-contract.mjs";
import { findWorkspaceSite } from "./workspace-site.mjs";
import { isPublicationId, publicationCheckCommand, reportPublishedSite, runSiteCommand, siteFollowCommand, terminalText } from "./hosted-site.mjs";

export const HOST_API_VERSION = 1;
export const SESSION_FILE = ".timds/session.json";
const PENDING_START_FILE = ".timds/start.json";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;
const MAX_CHANGESET_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 4000;
const MAX_TOUCHED_PATHS = 400;
const HOST_RETRY_WINDOW_MS = 5 * 60 * 1000;
const HOST_RETRY_ATTEMPTS = 6;
const SESSION_BUSY_MESSAGE = "This session is busy; retry when its current operation finishes";
const retryClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
const NO_HOST = "No TimDS host configured. Run timds auth login --portal-url https://YOUR-HOST --oauth, or pass --portal-url URL to timds start.";
const JOIN_NEEDS_EMPTY = "Join requires an empty --root destination; this folder already has files. Pass --root ./NEW-FOLDER.";
const JOIN_OTHER_SESSION = "Choose an empty --root for a different session; this workspace already holds another one. Pass --root ./NEW-FOLDER.";
const RESERVED = new Set([".git", ".github", "node_modules", "dist", ".env", ".env.server"]);

export function hostedPath(value) {
  if (typeof value !== "string" || !value || value.includes("\\") || /[\x00-\x1f\x7f]/.test(value) || path.posix.isAbsolute(value) || /^[A-Za-z]:/.test(value)) throw new Error("Invalid session file path");
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || RESERVED.has(part.toLowerCase()) || (part.toLowerCase().startsWith(".env.") && part.toLowerCase() !== ".env.example")) || /^\.timds\/(?:session|auth|start)(?:[./]|$)/i.test(value) || /\.(?:pem|key|p12|pfx)$/i.test(value)) throw new Error(`Unsafe session file path: ${value}`);
  return value;
}

export function normalizeProvider(value) {
  if (value === undefined || value === null) return null;
  const provider = typeof value === "string" ? { kind: value } : value;
  if (!provider || !["local", "git", "hosted"].includes(provider.kind)) throw new Error("timds.json provider.kind must be local, git, or hosted");
  if (provider.kind === "hosted" && !provider.url) throw new Error(NO_HOST);
  return provider.kind === "hosted" ? { kind: "hosted", url: cleanPortalUrl(provider.url), apiVersion: HOST_API_VERSION } : { kind: provider.kind };
}

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

/** A Studio invite link names both the session and the host that owns it. */
export function sessionReference(value) {
  if (!/^https?:\/\//i.test(String(value || ""))) return { sessionId: value };
  let url;
  try { url = new URL(value); } catch { throw new Error("That Studio link is not a valid URL"); }
  const sessionId = new URLSearchParams(url.hash.slice(1)).get("session") || url.searchParams.get("session");
  if (!sessionId) throw new Error("That Studio link names no session; copy the link from the session's Invite dialog.");
  return { sessionId, portalUrl: cleanPortalUrl(url.href) };
}

export async function findHostedRoot(start = process.cwd()) {
  let current = path.resolve(start);
  while (true) {
    if (await readJson(path.join(current, SESSION_FILE))) return current;
    if (await readJson(path.join(current, "timds.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(start);
    current = parent;
  }
}

export async function workspaceProvider(root) {
  const selected = await findHostedRoot(root);
  const manifest = await readJson(path.join(selected, "timds.json"));
  const state = await readJson(path.join(selected, SESSION_FILE));
  // An open session records the host it was started on. timds.json is source
  // content stamped when the system was created, so it can name an origin the
  // host has since moved away from.
  return normalizeProvider(state?.provider || manifest?.provider);
}

export function createHostProvider({ url, token, resolveToken, fetchImpl = fetch, retryClock: clock = retryClock }) {
  const origin = cleanPortalUrl(url);
  if (!token && !resolveToken) throw new Error("A TimDS token is required; run timds login or set TIMDS_ACCESS_TOKEN.");
  async function request(method, suffix, body, resource = 'sessions', { signal, versionInHeader = false } = {}) {
    // These two version-1 operations recover a completed request by its original
    // change set. Serialize once: a retry must never reread or append local edits.
    const recoverable = method === "POST" && resource === "sessions" && /\/(?:update|submit)$/.test(suffix);
    const deadline = clock.now() + HOST_RETRY_WINDOW_MS;
    let authRetried = false;
    const requestOptions = {
      method, redirect: "error",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-TimDS-API-Version": String(HOST_API_VERSION) },
      ...(body ? { body: JSON.stringify({ ...body, apiVersion: HOST_API_VERSION }) } : {}),
    };
    for (let attempt = 1; ; attempt++) {
      const accessToken = resolveToken ? await (signal ? resolveToken({ signal }) : resolveToken()) : token;
      signal?.throwIfAborted();
      if (!accessToken) throw new Error("A TimDS token is required; run timds login or set TIMDS_ACCESS_TOKEN.");
      const response = await fetchImpl(`${origin}/api/timds/${resource}${suffix}`, {
        ...requestOptions,
        headers: { ...requestOptions.headers, Authorization: `Bearer ${accessToken}` },
        ...(recoverable ? { signal: AbortSignal.timeout(Math.max(1, deadline - clock.now())) } : signal ? { signal } : {}),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401 && resolveToken && !authRetried) {
        authRetried = true;
        // Auth rejected this request. Reuse its exact serialized payload only
        // after the locked credential resolver supplies a different bearer.
        const refreshed = await resolveToken({ rejectedToken: accessToken, ...(signal ? { signal } : {}) });
        if (refreshed && refreshed !== accessToken) continue;
      }
      const siteSecrets = suffix.endsWith("/site/secrets");
      const conflict = !siteSecrets && response.status === 409 && Array.isArray(payload.conflicts);
      const busy = response.status === 409 && !conflict && (payload.code === "operation_busy" || payload.error === SESSION_BUSY_MESSAGE);
      if (recoverable && attempt < HOST_RETRY_ATTEMPTS && ([502, 524].includes(response.status) || busy)) {
        const delay = Math.min(2000 * 2 ** (attempt - 1), 30_000);
        if (clock.now() + delay < deadline) { await clock.sleep(delay); continue; }
      }
      if (!response.ok && !conflict) {
        const error = new Error(`TimDS host returned ${response.status}: ${String(siteSecrets ? "site secret request failed" : payload.error || "request failed")}`);
        error.status = response.status;
        if (!siteSecrets) error.details = payload;
        throw error;
      }
      // Session diagnostics v1 identifies its response only in the header.
      if (versionInHeader && payload.apiVersion === undefined && typeof payload.state === "string" && response.headers.get("X-TimDS-API-Version") === String(HOST_API_VERSION)) {
        return { ...payload, apiVersion: HOST_API_VERSION };
      }
      if (payload.apiVersion !== HOST_API_VERSION) throw new Error("Unsupported TimDS host API version; update the CLI and host together.");
      return payload;
    }
  }
  const siteSecretsPath = (id) => `/${encodeURIComponent(id)}/site/secrets`;
  const sitePath = (id) => `/${encodeURIComponent(id)}/site`;
  const siteContactPath = (id, operation) => `/${encodeURIComponent(id)}/site/contact/${operation}`;
  const sessionPath = (id) => `/${encodeURIComponent(id)}`;
  return {
    me: () => request("GET", "", undefined, 'me'),
    systems: () => request("GET", "", undefined, 'design-systems'),
    source: (id, options) => request("GET", sessionPath(id), undefined, "design-systems", options),
    site: (id, options) => request("GET", sitePath(id), undefined, "sources", options),
    retrySite: (id, input) => request("POST", `${sitePath(id)}/retry`, input, "sources"),
    siteSecrets: (id) => request("GET", siteSecretsPath(id), undefined, "sources"),
    changeSiteSecret: (id, input) => request("POST", siteSecretsPath(id), input, "sources"),
    siteWebhook: (id) => request("GET", siteContactPath(id, "webhook"), undefined, "sources"),
    changeSiteWebhook: (id, input) => request("POST", siteContactPath(id, "webhook"), input, "sources"),
    siteContactStatus: (id) => request("GET", siteContactPath(id, "status"), undefined, "sources"),
    redriveSiteContact: (id, job) => request("POST", siteContactPath(id, "redrive"), { job }, "sources"),
    consumers: (id) => request("GET", `/${encodeURIComponent(id)}/consumers`, undefined, 'sources'),
    registerConsumer: (id, input) => request("POST", `/${encodeURIComponent(id)}/consumers`, input, 'sources'),
    consumer: (id, consumerId) => request("GET", `/${encodeURIComponent(id)}/consumers/${encodeURIComponent(consumerId)}`, undefined, 'sources'),
    consumerUpdates: (id, consumerId) => request("GET", `/${encodeURIComponent(id)}/consumers/${encodeURIComponent(consumerId)}/updates`, undefined, 'sources'),
    consumerUpdate: (id, consumerId, label) => request("GET", `/${encodeURIComponent(id)}/consumers/${encodeURIComponent(consumerId)}/updates/${encodeURIComponent(label)}`, undefined, 'sources'),
    consumerInstall: (consumerId) => request("GET", `/app/install?consumerId=${encodeURIComponent(consumerId)}`, undefined, 'github'),
    releaseSource: (id, version = 'latest') => request("GET", `/${encodeURIComponent(id)}/releases/${encodeURIComponent(version)}/source`, undefined, 'design-systems'),
    principals: (id) => request("GET", `/${encodeURIComponent(id)}/principals`, undefined, 'design-systems'),
    rollback: (id, input) => request("POST", `/${encodeURIComponent(id)}/rollback`, input, 'design-systems'),
    activeWork: (id) => request("GET", `/${encodeURIComponent(id)}/active-work`, undefined, 'design-systems'),
    claim: (id, input) => request("POST", `${sessionPath(id)}/claims`, input),
    join: (id, input = {}) => request("POST", `${sessionPath(id)}/join`, input),
    draftCreate: (id, input) => request("POST", `/${encodeURIComponent(id)}/drafts`, input, 'design-systems'),
    draftList: (id) => request("GET", `/${encodeURIComponent(id)}/drafts`, undefined, 'design-systems'),
    draftClose: (id, ref) => request("POST", `/${encodeURIComponent(id)}/drafts/${encodeURIComponent(ref)}/close`, {}, 'design-systems'),
    draftSnapshot: (id, ref) => request("GET", `/${encodeURIComponent(id)}/drafts/${encodeURIComponent(ref)}/snapshot`, undefined, 'design-systems'),
    agents: (id) => request("GET", `/${encodeURIComponent(id)}/agents`, undefined, 'design-systems'),
    createAgent: (id, input) => request("POST", `/${encodeURIComponent(id)}/agents`, input, 'design-systems'),
    deleteAgent: (id, key) => request("POST", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}/deletion`, {}, 'design-systems'),
    agentStatus: (id, key) => request("GET", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}`, undefined, 'design-systems'),
    agentEvents: (id, key, { after = 0, limit } = {}) => request("GET", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}/events?after=${encodeURIComponent(after)}${limit === undefined ? "" : `&limit=${encodeURIComponent(limit)}`}`, undefined, 'design-systems'),
    appendAgentEvent: (id, key, input) => request("POST", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}/events`, input, 'design-systems'),
    redactAgentEvent: (id, key, seq) => request("POST", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}/events/${encodeURIComponent(seq)}/redaction`, {}, 'design-systems'),
    renameAgent: (id, key, input) => request("POST", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}/name`, input, 'design-systems'),
    agentSnapshot: (id, key) => request("GET", `/${encodeURIComponent(id)}/agents/${encodeURIComponent(key)}/snapshot`, undefined, 'design-systems'),
    agentSettings: () => agentSettingsRequest(request),
    updateAgentSettings: (changes) => agentSettingsRequest(request, changes ?? {}),
    streamEvents: (id, { after = 0, limit } = {}) => request("GET", `/${encodeURIComponent(id)}/stream?after=${encodeURIComponent(after)}${limit === undefined ? "" : `&limit=${encodeURIComponent(limit)}`}`, undefined, 'design-systems'),
    streamSenders: (id) => request("GET", `/${encodeURIComponent(id)}/stream/senders`, undefined, 'design-systems'),
    createStreamSender: (id, input) => request("POST", `/${encodeURIComponent(id)}/stream/senders`, input, 'design-systems'),
    deleteStreamSender: (id, key) => request("POST", `/${encodeURIComponent(id)}/stream/senders/${encodeURIComponent(key)}/deletion`, {}, 'design-systems'),
    start: (input) => request("POST", "", input),
    pull: (id) => request("GET", sessionPath(id)),
    submit: (id, input) => request("POST", `${sessionPath(id)}/submit`, input),
    update: (id, input) => request("POST", `${sessionPath(id)}/update`, input),
    status: (id) => request("GET", `${sessionPath(id)}/status`),
    diagnostics: (id) => request("GET", `${sessionPath(id)}/diagnostics`, undefined, "sessions", { versionInHeader: true }),
    history: (id) => request("GET", `${sessionPath(id)}/history`),
    close: (id) => request("POST", `${sessionPath(id)}/close`, {}),
    publish: (id, input) => request("POST", `${sessionPath(id)}/publish`, input, 'submissions'),
    publication: (id) => request("GET", sessionPath(id), undefined, 'publications'),
  };
}

function decodeFiles(files) {
  if (!Array.isArray(files) || files.length > MAX_FILES) throw new Error("TimDS host returned an invalid file snapshot");
  const decoded = new Map();
  const portablePaths = new Set();
  let total = 0;
  for (const file of files) {
    const name = hostedPath(file.path);
    const portablePath = name.normalize("NFC").toLowerCase();
    if (portablePaths.has(portablePath)) throw new Error(`Session paths collide on this filesystem: ${name}`);
    portablePaths.add(portablePath);
    if (decoded.has(name) || file.encoding !== "base64" || typeof file.content !== "string" || file.content.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) throw new Error(`Invalid session file: ${name}`);
    const bytes = Buffer.from(file.content, "base64");
    if (bytes.toString("base64") !== file.content) throw new Error(`Invalid session file encoding: ${name}`);
    bytes.mode = file.mode || "100644";
    if (!["100644", "100755", "120000"].includes(bytes.mode)) throw new Error(`Invalid session file mode: ${name}`);
    if (bytes.mode === "120000") safeLinkTarget(name, bytes.toString("utf8"));
    total += bytes.length;
    if (bytes.length > MAX_FILE_BYTES || total > MAX_SNAPSHOT_BYTES) throw new Error("Session snapshot exceeds the supported file size");
    decoded.set(name, bytes);
  }
  for (const name of decoded.keys()) {
    const parts = name.split("/");
    while (parts.length > 1) { parts.pop(); if (portablePaths.has(parts.join("/").normalize("NFC").toLowerCase())) throw new Error(`Conflicting session file path: ${name}`); }
  }
  validateLinks(decoded);
  return decoded;
}

function safeLinkTarget(name, target) {
  if (!target || target.includes("\0") || target.includes("\\") || path.posix.isAbsolute(target) || /^[A-Za-z]:/.test(target)) throw new Error(`Unsafe session symlink: ${name}`);
  const segments = target.split("/");
  if (segments.includes(".") || segments.includes("") || segments.findIndex((part) => part !== "..") < segments.lastIndexOf("..")) throw new Error(`Unsafe session symlink: ${name}`);
  if (name.toLowerCase() === ".timds") throw new Error("Session metadata directory cannot be a symlink");
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(name), target));
  hostedPath(resolved);
  return resolved;
}

function validateLinks(files) {
  for (const [name, bytes] of files) {
    if (bytes.mode !== "120000") continue;
    let target = safeLinkTarget(name, bytes.toString("utf8"));
    const visited = new Set([name]);
    while (true) {
      const parts = target.split("/");
      let linked = false;
      for (let index = 1; index <= parts.length; index++) {
        const candidate = parts.slice(0, index).join("/");
        const entry = files.get(candidate);
        if (entry?.mode !== "120000") continue;
        if (visited.has(candidate)) throw new Error(`Cyclic session symlink: ${name}`);
        visited.add(candidate);
        target = path.posix.join(safeLinkTarget(candidate, entry.toString("utf8")), ...parts.slice(index));
        hostedPath(target);
        linked = true;
        break;
      }
      if (!linked) break;
    }
  }
}

function encodeFiles(files) { return [...files].sort(([a], [b]) => a.localeCompare(b)).map(([name, bytes]) => ({ path: name, encoding: "base64", content: bytes.toString("base64"), mode: bytes.mode || "100644" })); }
function same(a, b) { return a === undefined ? b === undefined : b !== undefined && a.equals(b) && (a.mode || "100644") === (b.mode || "100644"); }

async function safeDestination(root, name, allowFinalLink = false, removing = new Set()) {
  hostedPath(name);
  let current = root;
  for (const segment of ["", ...name.split("/")]) {
    current = segment ? path.join(current, segment) : current;
    if (removing.has(path.relative(root, current).split(path.sep).join("/"))) break;
    try { const info = await fs.lstat(current); if (info.isSymbolicLink() && !(allowFinalLink && current === path.join(root, name))) throw new Error(`Session paths cannot traverse symbolic links: ${name}`); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return path.join(root, name);
}

async function ignoredMatcher(root) {
  const rules = [];
  async function walk(directory, prefix = "") {
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch (error) { if (error.code === "ENOENT") return; throw error; }
    const file = entries.find((entry) => entry.name === ".gitignore" && entry.isFile());
    if (file) rules.push({ prefix, matcher: ignore().add(await fs.readFile(path.join(directory, file.name), "utf8")) });
    for (const entry of entries) if (entry.isDirectory() && ![".git", "node_modules", "dist", ".timds", "media-local", "video-local"].includes(entry.name)) await walk(path.join(directory, entry.name), `${prefix}${entry.name}/`);
  }
  await walk(root);
  return (name) => {
    let ignored = false;
    for (const rule of rules) {
      if (!name.startsWith(rule.prefix) || name === rule.prefix) continue;
      const result = rule.matcher.test(name.slice(rule.prefix.length));
      if (result.ignored) ignored = true;
      if (result.unignored) ignored = false;
    }
    return ignored;
  };
}

export async function sessionIgnoredMatcher(root) {
  const state = await readJson(path.join(root, SESSION_FILE));
  const manifest = await readJson(path.join(root, "timds.json"));
  if (!state && normalizeProvider(manifest?.provider)?.kind !== "hosted") return () => false;
  const tracked = new Set((state?.files || []).map((file) => file.path));
  const ignored = await ignoredMatcher(root);
  return (name) => !tracked.has(name) && ignored(name);
}

async function localFiles(root, base) {
  const files = new Map();
  const ignored = await ignoredMatcher(root);
  async function walk(directory, prefix = "") {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`;
      if (name === SESSION_FILE || RESERVED.has(entry.name.toLowerCase()) || /\.(?:pem|key|p12|pfx)$/i.test(entry.name) || entry.name.toLowerCase().startsWith(".env.") && entry.name.toLowerCase() !== ".env.example") continue;
      if (entry.isSymbolicLink()) {
        if (ignored(name) && !base.has(name)) continue;
        await safeDestination(root, name, true);
        const bytes = Buffer.from(await fs.readlink(path.join(directory, entry.name)));
        safeLinkTarget(name, bytes.toString("utf8"));
        bytes.mode = "120000";
        files.set(name, bytes);
        continue;
      }
      if (entry.isDirectory()) {
        if (ignored(`${name}/`) && ![...base.keys()].some((key) => key.startsWith(`${name}/`))) continue;
        await walk(path.join(directory, entry.name), `${name}/`);
      } else if (entry.isFile()) {
        if (ignored(name) && !base.has(name)) continue; // Same tracked-file exception as consumer gitIgnoredPaths.
        const destination = await safeDestination(root, name);
        const info = await fs.stat(destination);
        if (info.size > MAX_FILE_BYTES) throw new Error(`Session file exceeds 10 MiB: ${name}`);
        const bytes = await fs.readFile(destination);
        bytes.mode = info.mode & 0o111 ? "100755" : "100644";
        files.set(name, bytes);
      }
    }
  }
  await walk(root);
  validateLinks(files);
  if (files.size > MAX_FILES || [...files.values()].reduce((total, bytes) => total + bytes.length, 0) > MAX_SNAPSHOT_BYTES) throw new Error("Session snapshot exceeds 4000 files or 50 MiB");
  return files;
}

export async function sessionChanges(root, state, note) {
  const base = decodeFiles(state.files);
  const files = await localFiles(root, base);
  const grouped = files.has(".timds/contract-layout.json");
  const changed = new Map([...files].filter(([name, bytes]) => !(grouped && ["tokens.json", "media.json"].includes(name)) && !same(base.get(name), bytes)));
  // A session may receive the immutable ancestry in its source snapshot, but
  // only shoot/feed/sever or host provisioning may change that record.
  // Case aliases reach the same record on case-insensitive filesystems.
  const lineagePaths = new Set([...base.keys(), ...files.keys()].filter(isLineagePath));
  if ([...lineagePaths].some(name => !same(base.get(name), files.get(name)))) throw new Error('.timds/parent.json is protected lineage; sessions cannot create, edit or delete it');
  if ([...changed.values()].reduce((total, bytes) => total + bytes.length, 0) > MAX_CHANGESET_BYTES) throw new Error("Change set exceeds 10 MiB; upload media to the asset store");
  return { files, changes: { baseRevision: state.session.baseRevision, lastUpdateHash: state.session.lastUpdateHash ?? state.session.baseRevision, changedFiles: encodeFiles(changed), deletedPaths: [...base.keys()].filter((name) => !files.has(name)).sort(), ...(note ? { note } : {}) } };
}

async function writeState(root, state) {
  // Metadata never carries a token. Refuse a linked metadata directory before writing.
  await safeDestination(root, ".timds/session-check");
  await fs.mkdir(path.join(root, ".timds"), { recursive: true });
  const destination = path.join(root, SESSION_FILE);
  try { if ((await fs.lstat(destination)).isSymbolicLink()) throw new Error("Session metadata cannot be a symbolic link"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  // The paths this workspace has sent stay with the session across every
  // rewrite of its state: a host answer replaces the files, never that list.
  const previous = state.touched === undefined ? await readJson(destination).catch(() => null) : null;
  const touched = state.touched ?? (previous?.session?.id === state.session?.id ? previous.touched : undefined);
  await fs.writeFile(destination, `${JSON.stringify(Array.isArray(touched) && touched.length ? { ...state, touched } : state, null, 2)}\n`, { mode: 0o600 });
}

function changedPaths(changes) { return [...changes.changedFiles.map((file) => file.path), ...changes.deletedPaths]; }

/**
 * The paths this workspace has worked on in its session: everything it sent
 * with update or submit, plus its unsent edits. Preview links name the pages
 * these paths show (preview-links.mjs). Local metadata only; never sent.
 */
export async function sessionWorkPaths(root) {
  const state = await readJson(path.join(root, SESSION_FILE));
  if (!state?.session || !Array.isArray(state.files)) return [];
  const touched = Array.isArray(state.touched) ? state.touched : [];
  // An edit the session would refuse (protected lineage, an oversized change
  // set) is update's to report; what was already sent still counts.
  const unsent = await sessionChanges(root, state).then(({ changes }) => changedPaths(changes), () => []);
  return [...new Set([...touched, ...unsent])];
}

function validateSession(session) {
  if (!session || typeof session.id !== "string" || !session.id || typeof session.baseRevision !== "string" || !session.baseRevision) throw new Error("TimDS host returned an invalid session");
  return session;
}

async function applySnapshot(root, snapshot, previous, provider, replace = false) {
  const session = validateSession(snapshot.session);
  const remote = decodeFiles(snapshot.files);
  const base = previous ? decodeFiles(previous.files) : new Map();
  const local = previous ? await localFiles(root, base) : new Map();
  const conflicts = new Map((snapshot.conflicts || []).map(value => [typeof value === "string" ? value : `${value.path}#${value.key || ""}`, value]));
  const writes = [];
  for (const name of new Set([...base.keys(), ...remote.keys(), ...local.keys()])) {
    const before = base.get(name), ours = local.get(name), theirs = remote.get(name);
    if (!replace && !same(ours, before) && !same(theirs, before) && !same(ours, theirs)) { conflicts.set(name, { path: name, base: before?.toString("utf8") ?? null, mine: ours?.toString("utf8") ?? null, theirs: theirs?.toString("utf8") ?? null }); continue; }
    if ((replace || same(ours, before)) && !same(ours, theirs)) writes.push([name, theirs]);
  }
  if (conflicts.size) return { ...snapshot, conflicts: [...conflicts.values()], applied: false };
  // Validate the complete transition before changing any file. Never remove an
  // untracked file to make room for a directory/file shape change.
  const removing = new Set(writes.filter(([, bytes]) => bytes === undefined).map(([name]) => name));
  const emptyDirectories = [];
  async function removableDirectory(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await removableDirectory(absolute);
      else if (!removing.has(path.relative(root, absolute).split(path.sep).join("/"))) throw new Error(`Snapshot would overwrite a local path: ${path.relative(root, absolute)}`);
    }
    emptyDirectories.push(directory);
  }
  for (const [name, bytes] of writes) {
    await safeDestination(root, name, base.get(name)?.mode === "120000" || local.get(name)?.mode === "120000", removing);
    if (bytes !== undefined) {
      const info = await fs.lstat(path.join(root, name)).catch((error) => { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; });
      if (info?.isDirectory()) await removableDirectory(path.join(root, name));
    }
  }
  await safeDestination(root, ".timds/session-check");
  for (const name of removing) await fs.rm(path.join(root, name), { force: true });
  for (const directory of emptyDirectories) await fs.rmdir(directory);
  for (const [name, bytes] of writes.filter(([, bytes]) => bytes !== undefined)) {
    const destination = path.join(root, name);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    if (local.get(name)?.mode === "120000") await fs.rm(destination, { force: true });
    if (bytes.mode === "120000") { await fs.rm(destination, { force: true }); await fs.symlink(bytes.toString("utf8"), destination); }
    else { await fs.writeFile(destination, bytes); await fs.chmod(destination, bytes.mode === "100755" ? 0o755 : 0o644); }
  }
  await writeState(root, { apiVersion: HOST_API_VERSION, provider, session, files: snapshot.files });
  return { ...snapshot, conflicts: [], applied: true };
}

const SYSTEM_AGENT_COMMANDS = ["agent-list", "agent-create", "agent-delete", "agent-rename", "agent-status", "agent-snapshot", "agent-events", "agent-append", "agent-redact", "stream-senders", "stream-add", "stream-remove", "stream-events"];
// The host-wide settings that govern every system agent. The host's settings
// answer also holds other settings and a secret's state; only these leave it.
const AGENT_SETTINGS = ["agentSoul", "agentModel", "agentWakeMinSeconds", "agentWakeMaxSeconds"];
const AGENT_SETTINGS_COMMANDS = ["agent-settings", "agent-settings-update"];

function agentSettingsView(answer) {
  if (!Number.isSafeInteger(answer.revision) || answer.revision < 0) throw new Error("The host returned no settings revision.");
  const settings = {};
  for (const name of AGENT_SETTINGS) {
    if (!Object.hasOwn(answer.settings ?? {}, name)) continue;
    const { value, default: fallback, effective } = answer.settings[name] ?? {};
    if ([value, fallback, effective].some(field => field !== null && typeof field !== "string")) throw new Error(`The host returned an invalid ${name} setting.`);
    settings[name] = { value, default: fallback, effective };
  }
  if (!Object.keys(settings).length) throw new Error("This host does not offer agent settings; it may need an update.");
  return { apiVersion: answer.apiVersion, revision: answer.revision, updatedAt: typeof answer.updatedAt === "string" ? answer.updatedAt : null, settings };
}

/** Read or change the agent settings. A change names only the fields it sets
 * and carries the revision just read, so a change made in the meantime is
 * refused rather than overwritten; the caller runs it again. */
async function agentSettingsRequest(request, changes) {
  const entries = changes === undefined ? null : Object.entries(changes);
  if (entries && (!entries.length || entries.some(([name, value]) => !AGENT_SETTINGS.includes(name) || (value !== null && typeof value !== "string")))) {
    throw new Error("Provide agent settings as named text values or null.");
  }
  try {
    const current = agentSettingsView(await request("GET", "/host-settings", undefined, "admin"));
    if (!entries) return current;
    for (const [name] of entries) {
      if (!Object.hasOwn(current.settings, name)) throw new Error(`This host does not offer the ${name} setting; it may need an update.`);
    }
    const body = { expectedRevision: current.revision, settings: Object.fromEntries(entries) };
    return agentSettingsView(await request("PATCH", "/host-settings", body, "admin"));
  } catch (error) {
    if (error.status === 409) throw Object.assign(new Error("The agent settings changed in the meantime; nothing was saved. Run the command again."), { status: 409 });
    if (error.status === 404 && error.details?.error === "Route not found") throw Object.assign(new Error("This host does not offer agent settings; it may need an update."), { status: 404 });
    throw error;
  }
}

function soleAgent({ agents }) {
  if (!Array.isArray(agents)) throw new Error("The host returned no agent list.");
  if (!agents.length) throw new Error("This design system has no agents. Create one with timds agent create KEY --name NAME.");
  if (agents.some(agent => typeof agent?.key !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(agent.key))) throw new Error("The host returned an invalid agent key.");
  if (agents.length === 1) return agents[0].key;
  throw new Error([`This design system has ${agents.length} agents. Pass --agent KEY to choose one:`,
    ...agents.map(agent => `  ${terminalText(agent.key)}  ${terminalText(agent.name)}`)].join("\n"));
}

/** The system agent routes. A system has several agents, each found by its
 * key, and one event stream with its senders. An agent's log is read whole,
 * following hasMore with an advancing cursor; the stream is read a page at a
 * time. The host's own sentence says what a 404 means. */
async function systemAgentRequest(command, host, system, { key, name, kind, after = 0, limit, event, seq, onAgentSelected } = {}) {
  try {
    if (command === "stream-senders") return await host.streamSenders(system);
    if (command === "stream-add") return await host.createStreamSender(system, { key, kind });
    if (command === "stream-remove") return await host.deleteStreamSender(system, key);
    if (command === "stream-events") {
      const page = await host.streamEvents(system, { after, limit });
      if (!Array.isArray(page.events)) throw new Error("The host returned no stream event list.");
      return page;
    }
    if (command === "agent-list") return await host.agents(system);
    if (key !== undefined && (typeof key !== "string" || ["", ".", ".."].includes(key))) throw new Error("Invalid agent key.");
    if (["agent-create", "agent-delete", "agent-rename"].includes(command) && !key) throw new Error("Name the agent to manage.");
    if (command === "agent-create") return await host.createAgent(system, { key, name });
    if (command === "agent-delete") return await host.deleteAgent(system, key);
    if (command === "agent-rename") return await host.renameAgent(system, key, { name });
    // Discovery and the operation use the same resolved host and design system.
    if (key === undefined) key = soleAgent(await host.agents(system));
    await onAgentSelected?.(key);
    if (command === "agent-status") return await host.agentStatus(system, key);
    if (command === "agent-snapshot") {
      const snapshot = await host.agentSnapshot(system, key);
      if (!snapshot.files || typeof snapshot.files !== "object" || Array.isArray(snapshot.files) || Object.values(snapshot.files).some(text => typeof text !== "string")) throw new Error("The host returned no snapshot files.");
      return snapshot;
    }
    if (command === "agent-append") return await host.appendAgentEvent(system, key, event);
    if (command === "agent-redact") return await host.redactAgentEvent(system, key, seq);
    let page = await host.agentEvents(system, key, { after, limit });
    const events = [];
    while (true) {
      if (!Array.isArray(page.events)) throw new Error("The host returned no agent event list.");
      events.push(...page.events);
      if (!page.hasMore) return { ...page, events };
      const next = page.events.at(-1)?.seq;
      if (!Number.isSafeInteger(next) || next <= after) throw new Error("The host returned an agent event cursor that does not advance.");
      after = next;
      page = await host.agentEvents(system, key, { after, limit });
    }
  } catch (error) {
    if (error.status !== 404) throw error;
    // Any other 404 (an unknown system, sender, ask or entry) is shown as the host gave it.
    const missing = error.details?.error;
    const message = missing === "Agent not found" ? `This design system has no agent "${key}"; run timds agent list to see its agents.`
      : missing === "System agents are not enabled on this host" ? "The system agent is not enabled on this host."
      : missing === "Route not found" ? `This host does not offer ${command.startsWith("stream-") ? "the system event stream" : command === "agent-rename" ? "agent renaming" : command === "agent-snapshot" && key !== undefined ? "agent snapshots" : "system agents"}; it may need an update.` : null;
    if (!message) throw error;
    const mapped = new Error(message);
    mapped.status = 404;
    throw mapped;
  }
}

function authenticatedHost(url, { token, credentialsPath, fetchImpl }) {
  return createHostProvider({
    url,
    fetchImpl,
    resolveToken: options => resolveAccessToken(url, { token, credentialsPath, fetchImpl, ...options }),
  });
}

/** The same implementation is called by the CLI and the editing MCP server. */
export async function runHostedCommand(command, { root = process.cwd(), fixedRoot = false, systemId, sourceId, note, on, patterns, draft, name, from = "main", version, expectedCurrentVersionId, sessionId, principalId, portalUrl, token, fetchImpl, credentialsPath, dryRun = false, resolve = [], idempotencyKey, submission, kitApprovalId, yes = false, noWait = false, publicationId, confirm, onSummary, onAccepted, onPublished, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), pollIntervalMs = 2000, timeoutMs = 30 * 60_000, staleRetries = 1, reportSite = false, waitSite = false, siteTimeoutMs, siteCommit, agent = {} } = {}) {
  if (command === "publication-show") {
    if (!isPublicationId(publicationId)) throw new Error("publication show requires a valid publication ID");
    const url = portalUrl || process.env.TIMDS_PORTAL_URL || (await workspaceProvider(root))?.url || await savedPortalUrl({ credentialsPath });
    if (!url) throw new Error(NO_HOST);
    const portal = cleanPortalUrl(url);
    const host = authenticatedHost(portal, { token, credentialsPath, fetchImpl });
    const answer = await host.publication(publicationId);
    const publication = answer.publication || answer;
    if (publication.id !== publicationId) throw new Error("TimDS host returned a different publication ID than requested");
    const commit = publication.sourceCommit ?? publication.result?.sourceCommit;
    const source = publication.sourceId ?? publication.result?.sourceId;
    return { ...publication, apiVersion: HOST_API_VERSION, siteFollowCommand: siteFollowCommand(hostedCliCommand(), source, portal, commit) ?? undefined };
  }
  if (command === "join") {
    // A link's origin selects the host only when nothing explicit does.
    const reference = sessionReference(sessionId);
    sessionId = reference.sessionId; portalUrl ||= reference.portalUrl;
  }
  // Materialization destinations are literal, even inside another repository.
  // Inviting a principal still acts on the current enclosing session.
  const destination = fixedRoot || command === "start" || command === "join" && !principalId;
  const selected = destination ? path.resolve(root) : await findHostedRoot(root);
  const manifest = await readJson(path.join(selected, "timds.json"));
  // Empty start/join destinations and identity lookups have no selected
  // workspace. Every operation on an existing workspace shares the CLI guard.
  if (manifest && !["whoami", "systems", "principals", ...AGENT_SETTINGS_COMMANDS].includes(command)) await assertBinaryInstallation(selected);
  const state = await readJson(path.join(selected, SESSION_FILE));
  const configured = destination
    ? normalizeProvider(state?.provider || manifest?.provider)
    : await workspaceProvider(selected);
  const pending = command === "start" ? await readJson(path.join(selected, PENDING_START_FILE)) : null;
  // whoami and systems read an identity and its catalog, not a workspace: they answer for any signed-in host.
  // The agent settings are the host's own, so they need no design system either.
  const identityOnly = ["whoami", "systems", ...AGENT_SETTINGS_COMMANDS].includes(command);
  // A command that acts on a design system named by --system-id (or by the
  // enclosing hosted workspace) is run from anywhere, the way the hosted
  // skill does before a workspace exists, so it falls back to the saved
  // login the way start, join, whoami and systems do.
  const systemScoped = ["active-work", "principals", "draft-create", "draft-list", "draft-close", "rollback", ...SYSTEM_AGENT_COMMANDS].includes(command);
  const siteCommand = command === "site-show" || command === "site-retry";
  const explicitSite = siteCommand && sourceId !== undefined;
  const explicitTarget = explicitSite || command === "publish" && Boolean(submission);
  if (siteCommand && !explicitSite && !state && configured?.kind !== "hosted") {
    throw new Error("Provide --source-id UUID or run inside a hosted workspace.");
  }
  const url = portalUrl || process.env.TIMDS_PORTAL_URL || configured?.url || pending?.provider?.url || (destination || identityOnly || systemScoped || explicitTarget ? await savedPortalUrl({ credentialsPath }) : null);
  if (!url || !identityOnly && !explicitTarget && configured && configured.kind !== "hosted") throw new Error(NO_HOST);
  const provider = normalizeProvider({ kind: "hosted", url });
  if (!identityOnly && !explicitSite && state && state.provider.url !== provider.url) throw new Error("Session belongs to a different TimDS host");
  const host = authenticatedHost(provider.url, { token, credentialsPath, fetchImpl });
  const selectedSystem = systemId || state?.session?.systemId || state?.session?.sourceId || manifest?.systemId;
  if (siteCommand) {
    return runSiteCommand(command, host, {
      sourceId: sourceId ?? (state?.session?.sourceId || undefined), systemId: selectedSystem,
      waitSite, commit: siteCommit, timeoutMs: siteTimeoutMs,
    });
  }
  if (command === "rollback") {
    if (!selectedSystem || !version) throw new Error("rollback requires VERSION and a design system (--system-id)");
    const summary = await host.rollback(selectedSystem, { version, dryRun: true, expectedCurrentVersionId });
    if (expectedCurrentVersionId !== undefined && summary.currentVersionId !== expectedCurrentVersionId) {
      throw new Error("The host did not confirm the expected current release. Check which release is live before rolling back.");
    }
    onSummary?.(summary);
    if (dryRun) return summary;
    if (!yes && !(confirm && await confirm(summary))) throw new Error("Rollback cancelled; review --dry-run and pass --yes to confirm");
    return host.rollback(selectedSystem, { version, expectedCurrentVersionId: summary.currentVersionId });
  }
  // The identity a session owner needs before inviting this caller.
  if (command === "whoami") return { ...await host.me(), portal: provider.url };
  // Every design system this principal can see, so an agent can move between them.
  if (command === "systems") return { ...await host.systems(), portal: provider.url };
  if (command === "agent-settings") return host.agentSettings();
  if (command === "agent-settings-update") return host.updateAgentSettings(agent?.settings);
  if (SYSTEM_AGENT_COMMANDS.includes(command)) {
    if (!selectedSystem) throw new Error("Provide --system-id or run inside a hosted design system");
    return systemAgentRequest(command, host, selectedSystem, agent);
  }
  if (["active-work", "principals", "draft-create", "draft-list", "draft-close"].includes(command)) {
    if (!selectedSystem) throw new Error("Provide --system-id or run inside a hosted design system");
    if (command === "active-work") return host.activeWork(selectedSystem);
    if (command === "principals") return host.principals(selectedSystem);
    if (command === "draft-list") return host.draftList(selectedSystem);
    if (command === "draft-close") return host.draftClose(selectedSystem, sessionId || name);
    if (!name) throw new Error("draft create requires a name");
    return host.draftCreate(selectedSystem, { name, from, idempotencyKey });
  }
  if (command === "join") {
    if (!principalId && state && state.session.id !== sessionId) throw new Error(JOIN_OTHER_SESSION);
    if (!principalId && !state && (await fs.readdir(selected).catch(() => [])).length) throw new Error(JOIN_NEEDS_EMPTY);
    if (!sessionId) throw new Error("join requires a session identifier");
    const result = await host.join(sessionId, principalId ? { principalId } : {});
    if (principalId) return result;
    if (state && state.session.id !== sessionId) throw new Error(JOIN_OTHER_SESSION);
    if (!state && (await fs.readdir(selected).catch(() => [])).length) throw new Error(JOIN_NEEDS_EMPTY);
    const snapshot = result.files ? result : await host.pull(sessionId);
    return applySnapshot(selected, snapshot, state, provider);
  }
  if (command === 'publish') {
    let selectedSubmission = submission;
    if (!selectedSubmission) {
      if (!state?.session?.id) throw new Error('No TimDS session here; provide --submission ID or run timds start first.');
      const status = await host.status(state.session.id);
      selectedSubmission = status.submissions?.find(item => ['submitted', 'publishing', 'published'].includes(item.status))?.id;
      if (!selectedSubmission) throw new Error('This session has no submission to publish; run timds submit first.');
    }
    const kit = kitApprovalId === undefined ? {} : { kitApprovalId };
    const checked = await host.publish(selectedSubmission, { preflight: !dryRun, dryRun, ...kit });
    const summary = checked.preflight || checked;
    if (kitApprovalId !== undefined && summary.kitApprovalId !== kitApprovalId) throw new Error("The host did not confirm the kit approval for this submission.");
    onSummary?.(summary);
    if (dryRun) return { ...summary, apiVersion: HOST_API_VERSION };
    if (!yes && !(confirm && await confirm(summary))) throw new Error('Publication cancelled; use --yes after reviewing the submission to publish without a prompt.');
    const response = await host.publish(selectedSubmission, { dryRun: false, ...kit });
    let publication = response.publication || response;
    const publicationId = publication.id;
    const checkCommand = publicationCheckCommand(hostedCliCommand(), publicationId, provider.url);
    // The id comes out before any waiting, so a caller cut off later still has it.
    onAccepted?.({ ...publication, submissionId: publication.submissionId ?? selectedSubmission, checkCommand });
    if (noWait) {
      if (publication.status === 'published' && state && summary.sessionId === state.session.id) await writeState(selected, { ...state, session: { ...state.session, status: 'closed' } });
      return { ...publication, submissionId: publication.submissionId ?? selectedSubmission, apiVersion: HOST_API_VERSION };
    }
    const deadline = Date.now() + timeoutMs;
    let pollsRemaining = Math.max(1, Math.ceil(timeoutMs / Math.max(1, pollIntervalMs)));
    while (!['published', 'failed', 'superseded'].includes(publication.status)) {
      if (Date.now() >= deadline || pollsRemaining-- <= 0) {
        const pending = publication.status === 'closing'
          ? `is committed; session cleanup ${publication.error ? `failed on its latest attempt: ${publication.error}; cleanup is still pending` : 'is still pending'}`
          : 'is still running';
        throw new Error(`Publication ${publicationId} ${pending}.\nCheck: ${checkCommand}`);
      }
      await wait(pollIntervalMs);
      const polled = await host.publication(publicationId);
      publication = polled.publication || polled;
      if (publication.id !== publicationId) throw new Error('TimDS host returned a different publication ID');
    }
    if (publication.status !== 'published') throw new Error(publication.error || 'TimDS publication failed; update the session or retry the submission.');
    if (state && summary.sessionId === state.session.id) await writeState(selected, { ...state, session: { ...state.session, status: 'closed' } });
    const result = { ...publication, apiVersion: HOST_API_VERSION };
    onPublished?.(result);
    if (!reportSite && !waitSite) return result;
    const report = await reportPublishedSite(host, publication, { waitSite, timeoutMs: siteTimeoutMs });
    const follow = report.siteDeployment && siteFollowCommand(hostedCliCommand(), publication.sourceId ?? publication.result?.sourceId, provider.url, report.siteDeployment.sourceCommit);
    return { ...result, ...report, ...(follow ? { siteFollowCommand: follow } : {}) };
  }
  if (command === "start") {
    if (!systemId) throw new Error("start requires a design-system identifier");
    const entries = await fs.readdir(selected).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
    const pendingOnly = pending && entries.length === 1 && entries[0] === ".timds" && (await fs.readdir(path.join(selected, ".timds"))).join() === "start.json";
    if (entries.length && !pendingOnly) throw new Error("Start requires an empty destination; choose --root PATH (use --idempotency-key to recover an interrupted start there)");
    if (pending && ((pending.draft || null) !== (draft || null) || pending.systemId !== systemId || pending.provider?.url !== provider.url || idempotencyKey && idempotencyKey !== pending.idempotencyKey)) throw new Error("An interrupted start here belongs to another system, host, or idempotency key");
    const key = pending?.idempotencyKey || idempotencyKey || randomUUID();
    if (typeof key !== "string" || !key.trim() || key.length > 200) throw new Error("idempotency-key must contain 1–200 characters");
    await safeDestination(selected, ".timds/start-check");
    if (pending && (await fs.lstat(path.join(selected, PENDING_START_FILE))).isSymbolicLink()) throw new Error("Pending session metadata cannot be a symbolic link");
    await fs.mkdir(path.join(selected, ".timds"), { recursive: true });
    await fs.writeFile(path.join(selected, PENDING_START_FILE), `${JSON.stringify({ apiVersion: HOST_API_VERSION, systemId, draft: draft || null, provider, idempotencyKey: key }, null, 2)}\n`, { mode: 0o600 });
    const snapshot = await host.start({ systemId, idempotencyKey: key, ...(draft ? { draft } : {}), ...(on ? { on: Array.isArray(on) ? on : on.split(",").map(value => value.trim()).filter(Boolean) } : {}), ...(note ? { note } : {}) });
    decodeFiles(snapshot.files); validateSession(snapshot.session);
    const result = await applySnapshot(selected, snapshot, null, provider);
    await fs.rm(path.join(selected, PENDING_START_FILE));
    return result;
  }
  if (!state || state.apiVersion !== HOST_API_VERSION) throw new Error("No compatible TimDS session here; run timds start first.");
  if (command === "claim") return host.claim(state.session.id, { patterns: patterns || (Array.isArray(on) ? on : String(on || "").split(",").filter(Boolean)), note });
  if (command === "history" || command === "diagnostics") return host[command](state.session.id);
  if (command === "status") {
    const result = await host.status(state.session.id);
    if (!result.session?.liveUrl || !findWorkspaceSite(selected)) return result;
    return { ...result, sitePreviewUrl: new URL("/site/", result.session.liveUrl).href };
  }
  if (command === "close") {
    const result = await host.close(state.session.id);
    await writeState(selected, { ...state, session: { ...state.session, status: "closed" } });
    return result;
  }
  if (state.session.status === "closed") throw new Error("This TimDS session is closed; start a new session.");
  if (command === "pull") return applySnapshot(selected, await host.pull(state.session.id), state, provider);
  const { files, changes } = await sessionChanges(selected, state, note);
  if (!dryRun) {
    // Remember what this workspace sends before the base moves past it.
    const touched = [...new Set([...(Array.isArray(state.touched) ? state.touched : []), ...changedPaths(changes)])].slice(-MAX_TOUCHED_PATHS);
    if (touched.length !== (state.touched?.length ?? 0)) { state.touched = touched; await writeState(selected, state); }
  }
  async function retryRebased(result) {
    if (!result.stale || !result.rebasedChanges || staleRetries <= 0) return null;
    const remote = decodeFiles(result.files), desired = new Map(remote);
    for (const [name, bytes] of decodeFiles(result.rebasedChanges.changedFiles || [])) desired.set(name, bytes);
    for (const name of result.rebasedChanges.deletedPaths || []) desired.delete(hostedPath(name));
    validateLinks(desired);
    await applySnapshot(selected, { ...result, conflicts: [], files: encodeFiles(desired) }, state, provider, true);
    await writeState(selected, { apiVersion: HOST_API_VERSION, provider, session: validateSession(result.session), files: result.files });
    return runHostedCommand(command, { root: selected, note, portalUrl: provider.url, token, fetchImpl, credentialsPath, dryRun, resolve: [], staleRetries: staleRetries - 1 });
  }
  if (command === "submit") {
    const unreleased = await readUnreleasedNotes(selected);
    if (unreleased !== null && !unreleased.length) {
      throw new Error("CHANGELOG.md has no note under ## Unreleased. Add one line saying what changed and where, then submit again.");
    }
    if (dryRun) return { apiVersion: HOST_API_VERSION, dryRun: true, ...changes };
    const result = await host.submit(state.session.id, changes);
    const retried = await retryRebased(result); if (retried) return retried;
    if (result.conflicts?.length || result.stale) {
      await writeState(selected, { ...state, pendingConflicts: { paths: result.conflicts || [], mainRevision: result.mainRevision, session: result.session, files: result.files } });
      return { ...result, applied: false };
    }
    validateSession(result.session);
    if (result.files) decodeFiles(result.files);
    await writeState(selected, { apiVersion: HOST_API_VERSION, provider, session: result.session, files: result.files || encodeFiles(files) });
    return result;
  }
  if (command === "update") {
    const resolvedPaths = typeof resolve === "string" ? [resolve] : resolve;
    if (resolvedPaths.length) {
      if (!state.pendingConflicts?.mainRevision) throw new Error("Run timds update to identify conflicts before resolving paths.");
      for (const resolution of resolvedPaths) {
        const match = /^(.*)#(.+)=(mine|theirs)$/.exec(resolution);
        const name = hostedPath(match ? match[1] : resolution);
        if (!state.pendingConflicts.paths.some(conflict => typeof conflict === "string" ? conflict === name : conflict.path === name && (!match || conflict.key === match[2]))) throw new Error(`No pending conflict for ${resolution}`);
      }
      changes.resolvedPaths = resolvedPaths;
      changes.mainRevision = state.pendingConflicts.mainRevision;
    }
    const result = await host.update(state.session.id, changes);
    const retried = await retryRebased(result); if (retried) return retried;
    if (result.conflicts?.length || result.stale) {
      for (const conflict of result.conflicts || []) hostedPath(typeof conflict === "string" ? conflict : conflict.path);
      await writeState(selected, { ...state, pendingConflicts: { paths: result.conflicts || [], mainRevision: result.mainRevision, session: result.session, files: result.files } });
      return { ...result, applied: false };
    }
    return applySnapshot(selected, result, state, provider, true);
  }
  throw new Error(`Unknown hosted command: ${command}`);
}

/** Public snapshot materializer reused by the read-only draft consumer. */
export async function materializeHostedSnapshot(root, snapshot, provider) {
  return applySnapshot(root, snapshot, null, provider);
}
