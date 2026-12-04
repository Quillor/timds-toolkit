// The TimDS CLI and the workspace model every command shares.
//
// `runCli` is the flat dispatcher bin/timds.mjs calls, and `helpText()` is
// its public inventory: every usage line there has a branch below. The
// workspace commands (doctor, brand, dev, check, extract, publish, preview,
// diff, assets, submit, video, mcp, upgrade, defaults, designs init, starter
// sync, feed, sever) go through `loadWorkspace`, which finds the repository
// root (a hosted session root, else the git toplevel, else the nearest
// timds.json or design-system/timds.json), picks the standalone or embedded
// layout, validates the manifest and reads the catalogs; `checkWorkspace`
// is the pipeline `check` runs (workspace build, designs, changelog,
// workspace check, bundle, extraction, artifact validation, video). This
// module also owns `init` and the templates it renders, the managed-file
// boundary `upgrade` keeps (the skills named in skill-names.mjs, the
// installation record, the stock release automation and its recorded
// hashes), `submit`,
// and the `output()` sink the MCP servers redirect so stdout stays a
// protocol stream.
//
// Boundary: a command's client-facing behaviour lives here or in a module
// this one delegates to (consumer.mjs, hosted.mjs, video.mjs, starter.mjs,
// media.mjs, ...). Nothing here builds authored source, which the manifest's
// workspace commands do, and nothing client-specific enters it.

import { isBinaryRuntime, javascriptCommand, packageIdentity, runtimeEnvironment } from "./executable.mjs";
import { assertBinaryInstallation, binaryInstallationRecord, binaryWorkspaceCommand, isStockWorkspace, readBinaryInstallation, readInstallation, renderBinaryInstructions, requireBinaryRelease, stockWorkspaceCommands, withBinarySelection, withFileRollback } from "./binary-installation.mjs";
import { CONTRACT_LAYOUT_FILE, hasContractGroups, migrateContractGroups, syncContractViews } from "./contract-groups.mjs";
import { parentLineage, readParentRecord, validateOffshootRecords } from "./offshoot-contract.mjs";
import { loadOffshootSource, readOffshootSourceFile, severOffshoot, shootOffshoot } from "./offshoots.mjs";
import { describeFeed, feedOffshoot } from "./feed.mjs";
import { requireCleanPaths } from "./clean-tree.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { CLAUDE_SKILLS_LINK, linkClaudeSkills } from "./agent-skills.mjs";
import { SKILLS_HELP, installSkills, staleSkillsNotice } from "./skills-install.mjs";
import { standaloneReleaseAutomationFiles, dependencyAutomationFiles, starterTemplateFiles } from "./release-resources.mjs";
import { designerSkillNames, designSystemSkillNames } from "./skill-names.mjs";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import process from "node:process";
import {
  addMediaFile,
  backfillMediaMetadata,
  publishStagedMedia,
  pullMediaAsset,
  readMediaCatalog,
} from "./media.mjs";
import {
  loginWithHost,
  readCredentials,
  resolveAccessToken,
  savedPortalUrl,
  selectSavedPortal,
  removeAccessToken,
  saveAccessToken,
} from "./auth.mjs";
import lockfile from "proper-lockfile";
import { buildConcepts, readConcept, readConceptCatalog, readConceptsDocument } from "./concepts.mjs";
import { syncDefaults } from "./defaults.mjs";
import { checkRuntimeDependencies, upgradeConsumerToRelease, upgradeToRelease } from "./upgrade.mjs";
import { migrateVideoComponents } from "./video-migration.mjs";
import { acceptsToolkitReleaseRange, assertVideoContractRuntime, runtimeIdentity, toolkitReleaseRange } from "./runtime.mjs";
import { publishExtractedIndex } from "./artifact.mjs";
import { MAX_ARTIFACT_FILE_BYTES, collectArtifactFiles } from "./artifact-files.mjs";
import { isWorkspaceSitePath, workspaceSitePath, workspaceSiteSkillFolders } from "./workspace-site.mjs";
import { publicStampUrl, publishArtifactRef, publishRelease } from "./publish.mjs";
import { findHostedRoot, normalizeProvider, runHostedCommand, sessionReference, workspaceProvider } from "./hosted.mjs";
import { previewAddress, previewLines, recordLocalPreview, workspacePreview } from "./preview-links.mjs";
import { describePublication, describeSessionDiagnostics, describeSite, PUBLICATION_USAGE, SITE_USAGE, siteCommit, siteTimeoutMs, terminalText } from "./hosted-site.mjs";
import { AGENT_USAGE, runSystemAgentCli } from "./hosted-agent.mjs";
import { STREAM_USAGE, runSystemStreamCli } from "./hosted-stream.mjs";
import { buildBundle, describeBundle, normalizeBundleConfig } from "./bundle.mjs";
import { DESIGNS_SOURCE_DIRECTORY, buildDesigns, checkDesigns, declaredClasses, readDesignCatalog, renderDesigns } from "./designs.mjs";
import { CHANGELOG_FILE, CHANGELOG_OUTPUT_DIRECTORY, buildChangelog, readUnreleasedNotes, renderChangelog, versionDate } from "./changelog.mjs";
import { STARTER_KINDS, STARTER_LAYOUT_FILE, STARTER_RECORD_FILE, STARTER_SITE_FILE, describeStarterSteps, starterRemovalPaths, describeStarterSync, forceReplaceable, isStarterSystem, readStarterRecord, recordFreshStarter, requireStarterFloor, starterKind, starterPaths, starterPlumbingFiles, starterStatus, starterStatusPlan, syncStarter } from "./starter.mjs";
import { extractArtifact, normalizeMachineConfig } from "./extract.mjs";
import { fitWebsiteThemeDownloads, normalizeWorkspaceAfter, viewerAppBarEntries } from "./viewer.mjs";
import { readFormatCatalog } from "./formats.mjs";
import { postingTemplateWarnings, readPostingTemplate } from "./posting.mjs";
import { normalizeBrandGuidance } from "./brand.mjs";
import { describeBrandKit, readDerivedLayer, summarizeBrandKit } from "./derived.mjs";
import { normalizeBrandRoles } from "./tokens.mjs";
import { boardCatalogSummary } from "./video-boards.mjs";
import {
  VIDEO_HELP,
  runVideoLab,
  checkVideoWorkspace,
  exportVideoPublishing,
  initializeVideoComponents,
  initializeVideoWorkspace,
  normalizeVideoManifest,
  prepareVideoWorkspace,
  readVideoBoardCatalog,
  renderVideoWorkspace,
  runVideoStudio,
  voiceoverVideoWorkspace,
} from "./video.mjs";

const supportedSchemaVersions = new Set([1, 2]);
const shootUsage = 'timds shoot SYSTEM|./LOCAL-PATH --system-id NEW-ID [--root NEW-PATH] [--name NAME] [--mode full|structure] [--version LABEL] [--portal-url URL] [--source-id UUID] [--ref GIT-REF] [--install] [--json]';
const feedUsage = 'timds feed [--root PATH] [--version LABEL] [--portal-url URL] [--from LOCAL-PATH] [--source-id UUID] [--ref GIT-REF] [--source-file PATH [--baseline-file PATH]] [--json]';
const workspaceCommandNames = ["install", "dev", "build", "check"];
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const toolkitPackageName = "@dtconcepts/timds";
const standaloneReleaseAutomation = "merge-patch-v1";
const dependencyPrAutomation = "upgrade-pr-v1";
// Stock release files recognized when adoption has no recorded managed-file
// hash. Keep earlier template bytes, including binary variants, so an
// unmodified adopter is never mistaken for a customized one.
const legacyStandaloneAutomationHashes = new Map([
  [".github/workflows/timds-design-system.yml", [
    "44c91cf8fd9ae5c9712ff1bc69605d182470b54d76f14292af2c7a714eb8a95a",
    "203ba2218b7e9d9216166707d89707a8740c8e1835f0a1e3bd31e19768c34992",
    "3d27e370cc596307a73a71617f95e1314c24de0229716af4cb9d2384dee5ae32",
    "4a65fa9b0b70ec8becf911f5691cee492e08a7f376c5dd577925d44799ea7abc",
    "d09fe05a7d1d20cc4200ae1b6c9c7b8a4b001fce20d0a5c74241131ba023b667",
    "44c96e496c18ec0216484fd46d9b9eae07bc3180b924ba3e6fc9b093b04fedbf",
  ]],
  [".github/workflows/update-consumer-submodule.yml", [
    "a93c345503d5c344b2ab7b3aa37ee901e71d48608ca94df5b145235f21a5ef6f",
    "ab9300a0744098879f73ad89199cd234ec10a7d5a37b35811bef4b6ae2d9edb3",
  ]],
  ["scripts/release.mjs", [
    "ba1b6ec7e4022a7104d7d0c7e2497fb61a839c37394395ea3bdaa979def1260a",
    "a015e6f4d07ace2602f7e6f1f125f8759573d3136cffbacb6e2e153a5c841ccb",
    "f0f5c48dd5cb6339b64617faf2cfdc5d765cfb1acd181809698f7f80c74d65c7",
  ]],
  // release.sh and check-versions.mjs were copied by init before the
  // automation boundary recorded them; recognize their earlier stock bytes
  // so adoption replaces them without --force.
  ["scripts/release.sh", [
    "4c182b0c21e6b2cb86b3cd8f66a2dfdaddb138f1c80510f32bb4f1087fab636b",
    "c92d79316ecbc285fee641be7b256e8aa8f5af9239dce47d1d337c069290a13f",
  ]],
  ["scripts/check-versions.mjs", [
    "d391be478debe43f4b67bd636e1d1c9bbc8d9d8b2d6a06854d8617311f4b9d51",
    "4d9d48553e9822f50f5fda96681b90689ac34a6f12905a0d0211aaa3a52f04e4",
  ]],
  ["scripts/prepare-merge-release.mjs", [
    "f08e5db284295350a7c31fbb5de2f5eaa51d9f28045194b51b6f8f938b937a0a",
    "fa484710518ea5fd6422fd327c9061c49d9f4f7338b84d7012ac418be553017b",
  ]],
]);

const contentTypes = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

// Where human-readable progress goes. The CLI writes to stdout; a long-lived
// host whose stdout is a protocol stream (the stdio MCP server) routes it to
// stderr, and a caller that wants the lines itself (an MCP tool call) runs its
// work inside `runWithOutputSink`.
const outputContext = new AsyncLocalStorage();
let outputStream = process.stdout;

/** Route CLI progress and inherited child output to another stream, such as stderr. */
export function setOutputStream(stream) {
  outputStream = stream || process.stdout;
}

/** Run a task with its progress lines and workspace command output delivered to `sink(line)`. */
export function runWithOutputSink(sink, task) {
  return outputContext.run(sink, task);
}

function output(message = "") {
  const sink = outputContext.getStore();
  if (sink) {
    for (const line of String(message).split("\n")) sink(line);
    return;
  }
  outputStream.write(`${message}\n`);
}

/**
 * Run a command whose stdout is exactly one JSON document. Every progress
 * line the command and its child processes would print goes to stderr
 * instead, the `report` the task resolves is printed as JSON afterwards, and
 * a failure still prints `{ ok: false, error: { code, message } }` before the
 * error reaches the caller, so the process exits non-zero with a
 * machine-readable reason on stdout. `code` is the error's `failureCode` (set
 * where a refusal or a failed check is thrown, so a host job can branch on it)
 * or `fallbackCode`; `step` names the command a selection stopped at. Returns
 * the task's `result`, the same value the prose form of the command returns.
 */
async function runJsonCommand(task, { fallbackCode }) {
  let outcome;
  try {
    outcome = await runWithOutputSink((line) => process.stderr.write(`${line}\n`), task);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught);
    const code = typeof caught?.failureCode === "string" ? caught.failureCode : fallbackCode;
    output(JSON.stringify({ ok: false, error: { code, message, ...(typeof caught?.step === "string" ? { step: caught.step } : {}) } }, null, 2));
    throw caught;
  }
  output(JSON.stringify(outcome.report, null, 2));
  return outcome.result;
}

function commandError(command, code, stderr) {
  const detail = String(stderr || "").trim();
  return new Error(`${command.join(" ")} failed with exit code ${code}${detail ? `: ${detail}` : ""}`);
}

export function execute(command, options = {}) {
  if (!Array.isArray(command) || !command.length || command.some((part) => typeof part !== "string" || !part)) {
    throw new Error("Workspace commands must be non-empty string arrays");
  }
  const sink = options.capture ? null : outputContext.getStore();
  // Output that would be inherited is piped instead when stdout is not ours to
  // write: forwarded line by line to the active sink, or to the output stream.
  const redirect = !options.capture && (Boolean(sink) || outputStream !== process.stdout);
  return new Promise((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), {
      cwd: options.cwd,
      env: options.env || process.env,
      shell: false,
      stdio: options.capture || redirect ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdout = "";
    let stderr = "";
    if (options.capture) {
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk) => { stdout += chunk; });
      child.stderr?.on("data", (chunk) => { stderr += chunk; });
    } else if (redirect) {
      const forward = (stream, append) => {
        let buffered = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk) => {
          append(chunk);
          if (!sink) {
            outputStream.write(chunk);
            return;
          }
          buffered += chunk;
          const lines = buffered.split(/\r?\n/u);
          buffered = lines.pop() ?? "";
          for (const line of lines) sink(line);
        });
        stream.on("end", () => { if (sink && buffered) sink(buffered); });
      };
      // Keep only a bounded tail for the failure message.
      forward(child.stdout, (chunk) => { stdout = (stdout + chunk).slice(-20_000); });
      forward(child.stderr, (chunk) => { stderr = (stderr + chunk).slice(-20_000); });
    }
    const signals = ["SIGINT", "SIGTERM"];
    const handlers = signals.map(signal => { const handler = () => child.kill(signal); process.on(signal, handler); return handler; });
    const cleanup = () => signals.forEach((signal, index) => process.removeListener(signal, handlers[index]));
    child.on("error", error => {
      cleanup();
      reject(error.code === "ENOENT" ? Object.assign(new Error(`Required command ${JSON.stringify(command[0])} is unavailable. Install the tool declared by this workspace, or explicitly migrate stock commands with timds-cli installation adopt --binary --apply.`, { cause: error }), {code: error.code}) : error);
    });
    child.on("close", (code, signal) => {
      cleanup();
      if (signal) { reject(Object.assign(new Error(`${command[0]} stopped by ${signal}`), {signal})); return; }
      if (code !== 0 && !options.allowFailure) {
        reject(commandError(command, code, redirect ? stderr || stdout : stderr));
        return;
      }
      resolve({ code: Number(code || 0), stderr, stdout });
    });
  });
}

/** The command name to suggest in output: the executable's, or the npm CLI's. */
const cliName = () => (isBinaryRuntime() ? "timds-cli" : "timds");

async function git(args, repoRoot, options = {}) {
  return execute(["git", ...args], { capture: true, cwd: repoRoot, ...options });
}

export async function findRepositoryRoot(start = process.cwd()) {
  const resolved = path.resolve(start);
  let sessionRoot = resolved;
  while (true) {
    if (existsSync(path.join(sessionRoot, ".timds/session.json"))) return sessionRoot;
    const parent = path.dirname(sessionRoot);
    if (parent === sessionRoot) break;
    sessionRoot = parent;
  }
  const result = await execute(["git", "rev-parse", "--show-toplevel"], {
    allowFailure: true,
    capture: true,
    cwd: resolved,
  }).catch((error) => { if (error.code === "ENOENT") return { code: 1, stdout: "" }; throw error; });
  if (result.code === 0 && result.stdout.trim()) return path.resolve(result.stdout.trim());
  let current = resolved;
  while (true) {
    if (existsSync(path.join(current, "timds.json")) || existsSync(path.join(current, "design-system", "timds.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return resolved;
    current = parent;
  }
}

function resolveDesignSystemRoot(repoRoot) {
  if (existsSync(path.join(repoRoot, "timds.json"))) {
    return { designSystemRoot: repoRoot, layout: "standalone", scopePath: "." };
  }
  return {
    designSystemRoot: path.join(repoRoot, "design-system"),
    layout: "embedded",
    scopePath: "design-system",
  };
}

function safeArtifactPath(value, label = "artifact path") {
  const normalized = String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/{2,}/g, "/");
  if (
    !normalized
    || normalized.length > 1_000
    || normalized.includes("\0")
    || normalized.split("/").some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error(`${label} must stay inside design-system/dist`);
  }
  return normalized;
}

function objectValue(value, label) {
  if (!value || Array.isArray(value) || typeof value !== "object") throw new Error(`${label} must be a JSON object`);
  return value;
}

function normalizeWorkspaceCommand(value, label) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || !value.length || value.some((part) => typeof part !== "string" || !part.trim())) {
    throw new Error(`timds.json workspace.${label} must be a non-empty string array`);
  }
  return value.map((part) => part.trim());
}

function normalizeLive(value) {
  if (value === undefined || value === null) return null;
  const live = objectValue(value, "timds.json live");
  if (live.strategy !== "hmr") throw new Error('timds.json live.strategy must be "hmr"');
  if (!Array.isArray(live.restartOn) || live.restartOn.length > 100) {
    throw new Error("timds.json live.restartOn must be an array of at most 100 exact relative paths");
  }
  for (const relative of live.restartOn) {
    if (typeof relative !== "string" || !relative.length || relative.length > 500
      || /[\x00-\x1f\x7f\\:*?\[\]{}]/u.test(relative)
      || relative.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
      throw new Error("timds.json live.restartOn entries must be exact relative paths without globs, backslashes, or traversal");
    }
  }
  return { strategy: "hmr", restartOn: [...new Set(live.restartOn)] };
}

function normalizeConsumer(value) {
  if (value === undefined || value === null) return null;
  const consumer = objectValue(value, "timds.json consumer");
  const repository = String(consumer.repository || "").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("timds.json consumer.repository must be a GitHub OWNER/REPOSITORY name");
  }
  const branch = String(consumer.branch || "main").trim();
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(branch)
    || branch.includes("..")
    || branch.includes("//")
    || branch.endsWith("/")
  ) {
    throw new Error("timds.json consumer.branch must be a safe Git branch name");
  }
  const submodulePath = String(consumer.path || "design-system").trim().replace(/\\/g, "/");
  if (
    !submodulePath
    || submodulePath.startsWith("/")
    || submodulePath.endsWith("/")
    || submodulePath.split("/").some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error("timds.json consumer.path must be a relative repository path");
  }
  return { branch, path: submodulePath, repository };
}

export function validateManifest(input) {
  const manifest = objectValue(input, "timds.json");
  const schemaVersion = Number(manifest.schemaVersion ?? manifest.schema_version ?? 1);
  if (!Number.isInteger(schemaVersion) || !supportedSchemaVersions.has(schemaVersion)) {
    throw new Error(`timds.json schemaVersion ${String(manifest.schemaVersion ?? "")} is unsupported`);
  }
  const systemId = String(manifest.systemId || manifest.system_id || manifest.client || "").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{1,159}$/.test(systemId)) {
    throw new Error("timds.json systemId must use letters, numbers, dots, slashes, underscores, or hyphens");
  }
  const name = String(manifest.name || "").trim();
  if (!name) throw new Error("timds.json name is required");
  // The version is optional: a system without one is labelled by its host
  // after publication, and nothing it builds carries a version. A declared
  // version must still be a non-empty label.
  const version = manifest.version === undefined || manifest.version === null ? undefined : String(manifest.version).trim();
  if (version === "") throw new Error("timds.json version must be a non-empty label when declared; remove it to leave the system unversioned");
  const artifactEntry = safeArtifactPath(manifest.artifact?.entry || "index.html", "timds.json artifact.entry");
  const artifactPublishRef = String(manifest.artifact?.publishRef || "").trim();
  if (
    artifactPublishRef
    && (
      !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(artifactPublishRef)
      || artifactPublishRef.includes("..")
      || artifactPublishRef.includes("//")
      || artifactPublishRef.endsWith("/")
    )
  ) {
    throw new Error("timds.json artifact.publishRef must be a safe Git ref");
  }
  const workspace = objectValue(manifest.workspace || {}, "timds.json workspace");
  const media = objectValue(manifest.media || {}, "timds.json media");
  const mediaPortalUrl = String(media.portalUrl || "").trim();
  if (mediaPortalUrl) {
    let parsedPortalUrl;
    try {
      parsedPortalUrl = new URL(mediaPortalUrl);
    } catch {
      throw new Error("timds.json media.portalUrl must be an HTTP or HTTPS URL");
    }
    if (!["http:", "https:"].includes(parsedPortalUrl.protocol) || parsedPortalUrl.username || parsedPortalUrl.password) {
      throw new Error("timds.json media.portalUrl must be an HTTP or HTTPS URL without credentials");
    }
  }
  const commands = Object.fromEntries(
    workspaceCommandNames.map((commandName) => [commandName, normalizeWorkspaceCommand(workspace[commandName], commandName)]),
  );
  // The stock build runs these after itself (src/viewer.mjs reads them there);
  // validated here so doctor and check refuse a bad shape before any build.
  const after = normalizeWorkspaceAfter(workspace.after);
  if (after.build.length) commands.after = after;
  // Validated with the contract so an unusable selector fails `doctor`/`check`
  // immediately rather than part-way through a build.
  const machine = normalizeMachineConfig(manifest.machine);
  // Brand roles name which derived token plays which part; conventions fill
  // the rest, so most systems declare nothing here.
  const brandInput = manifest.brand === undefined || manifest.brand === null ? {} : objectValue(manifest.brand, "timds.json brand");
  const brand = { guidance: normalizeBrandGuidance(brandInput.guidance), roles: normalizeBrandRoles(brandInput.roles) };
  return {
    artifact: { entry: artifactEntry, publishRef: artifactPublishRef },
    brand,
    // The files a website loads from the system, as globs; null builds no bundle.
    bundle: normalizeBundleConfig(manifest.bundle),
    consumer: normalizeConsumer(manifest.consumer),
    provider: normalizeProvider(manifest.provider),
    description: String(manifest.description || "").trim(),
    live: normalizeLive(manifest.live),
    machine,
    name,
    media: { portalUrl: mediaPortalUrl },
    schemaVersion,
    systemId,
    version,
    video: normalizeVideoManifest(manifest.video),
    workspace: commands,
  };
}

async function readJsonObject(filePath, label, { required = true } = {}) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return objectValue(JSON.parse(raw), label);
  } catch (caught) {
    if (!required && caught?.code === "ENOENT") return {};
    if (caught instanceof SyntaxError) throw new Error(`${label} is invalid JSON: ${caught.message}`);
    if (caught?.code === "ENOENT") throw new Error(`${label} is required`);
    throw caught;
  }
}

export async function loadWorkspace(repoRootInput = process.cwd(), { editing = false, allowVersionMismatch = false, allowNpm = false } = {}) {
  const repoRoot = await findRepositoryRoot(repoRootInput);
  const { designSystemRoot, layout, scopePath } = resolveDesignSystemRoot(repoRoot);
  await assertBinaryInstallation(designSystemRoot, { allowMismatch: allowVersionMismatch, allowNpm: allowNpm || allowVersionMismatch });
  const manifestPath = path.join(designSystemRoot, "timds.json");
  const manifest = validateManifest(await readJsonObject(manifestPath, "timds.json"));
  const contractGroups = editing ? await hasContractGroups(designSystemRoot) : await syncContractViews(designSystemRoot);
  await readJsonObject(path.join(designSystemRoot, "tokens.json"), "tokens.json");
  const { catalog: mediaCatalog, catalogPath: mediaCatalogPath } = await readMediaCatalog(designSystemRoot, { grouped: !editing });
  // Resolve ancestry once per workspace operation. Callers pass this snapshot
  // through extraction/readers; a later request loads it anew after feed/sever.
  /** @type {import('./offshoot-contract.mjs').ParentRecord | null} */
  const parentRecord = await readParentRecord(designSystemRoot);
  return { designSystemRoot, layout, manifest, manifestPath, mediaCatalog, mediaCatalogPath, repoRoot, scopePath, contractGroups: Boolean(contractGroups), parentRecord };
}

function externalReference(value) {
  return /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(value);
}

function referenceCandidates(reference, sourcePath, entryPath) {
  const withoutQuery = reference.split(/[?#]/, 1)[0];
  if (!withoutQuery) return [];
  let decoded;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    return [];
  }
  const unresolvedBase = decoded.startsWith("/")
    ? decoded.replace(/^\/+/, "")
    : path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), decoded));
  const base = unresolvedBase.replace(/\/+$/, "");
  if (!base || base === ".") return [entryPath];
  if (base.startsWith("../") || base === "..") return [];
  const candidates = [base];
  if (!path.posix.extname(base)) candidates.push(`${base}.html`, `${base}/index.html`);
  return candidates;
}

function artifactReferences(file) {
  const extension = path.posix.extname(file.path).toLowerCase();
  if (![".css", ".html"].includes(extension)) return [];
  const content = file.content.toString("utf8");
  const references = [];
  const patterns = extension === ".html"
    ? [/(?:href|src|action|poster)\s*=\s*["']([^"']+)["']/gi, /url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi]
    : [/url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi, /@import\s+["']([^"']+)["']/gi];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) references.push(match[1]);
  }
  return references;
}

export async function validateArtifact(designSystemRoot, manifest) {
  const artifactRoot = path.join(designSystemRoot, "dist");
  let rootInfo;
  try {
    rootInfo = await fs.lstat(artifactRoot);
  } catch (caught) {
    if (caught?.code === "ENOENT") throw new Error("design-system/dist is required; run the design-system build first");
    throw caught;
  }
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error("design-system/dist must be a real directory");
  const artifact = await collectArtifactFiles(artifactRoot);
  const paths = new Set(artifact.files.map((file) => file.path));
  if (!paths.has(manifest.artifact.entry)) {
    throw new Error(`design-system/dist is missing artifact entry ${manifest.artifact.entry}`);
  }
  // The changelog page is history: a release note may point at a page a
  // later release removed, and that is not a broken artifact, so its
  // references are not checked. Its own chrome is written by the renderer.
  const entryDirectory = path.posix.dirname(manifest.artifact.entry);
  const historyDirectory = `${entryDirectory === "." ? "" : `${entryDirectory}/`}${CHANGELOG_OUTPUT_DIRECTORY}/`;
  const broken = [];
  for (const file of artifact.files) {
    if (file.path.startsWith(historyDirectory)) continue;
    for (const reference of artifactReferences(file)) {
      if (!reference || externalReference(reference)) continue;
      const candidates = referenceCandidates(reference, file.path, manifest.artifact.entry);
      if (candidates.length && !candidates.some((candidate) => paths.has(candidate))) {
        broken.push(`${file.path} -> ${reference}`);
      }
    }
  }
  if (broken.length) {
    throw new Error(`design-system/dist contains broken local references:\n${broken.slice(0, 20).map((entry) => `- ${entry}`).join("\n")}`);
  }
  return {
    entryPath: manifest.artifact.entry,
    fileCount: artifact.files.length,
    files: artifact.files,
    totalBytes: artifact.totalBytes,
  };
}

/**
 * The environment a workspace command runs in: the caller's, plus where the
 * running toolkit's renderer is, so the stock build, check and dev stubs
 * work before the first install, when @dtconcepts/timds/viewer does not
 * resolve from the design system yet. An installed package always wins.
 */
export function workspaceCommandEnvironment(env = process.env) {
  return { ...env, TIMDS_VIEWER_MODULE: pathToFileURL(path.join(packageRoot, "src", "viewer.mjs")).href };
}

async function runWorkspaceCommand(workspace, commandName, options = {}) {
  const command = workspace.manifest.workspace[commandName];
  if (!command) return false;
  output(`Running ${commandName}: ${command.join(" ")}`);
  await execute(binaryWorkspaceCommand(command), { cwd: workspace.designSystemRoot, ...options, env: workspaceCommandEnvironment(options.env) });
  return true;
}

async function verifyCleanDist(workspace) {
  const distPath = workspace.layout === "standalone" ? "dist" : "design-system/dist";
  const tracked = await git(["diff", "--exit-code", "--", distPath], workspace.repoRoot, { allowFailure: true });
  const status = await git(["status", "--porcelain", "--untracked-files=all", "--", distPath], workspace.repoRoot);
  if (tracked.code !== 0 || status.stdout.trim()) {
    throw new Error(`${distPath} does not match the committed artifact; rebuild and commit it`);
  }
}

/**
 * Render the website designs into the artifact. TimDS owns this renderer, so
 * `check` builds the designs whatever the workspace build does; the starter
 * build calls the same function so `dev` shows them too.
 */
async function buildWorkspaceDesigns(workspace) {
  return buildDesigns(workspace.designSystemRoot, { manifest: workspace.manifest });
}

/**
 * Render CHANGELOG.md into the artifact the same way: TimDS owns the page, so
 * `check` writes it after the workspace build whatever that build does, and
 * the starter build calls the same function so `dev` shows it.
 */
async function buildWorkspaceChangelog(workspace) {
  const built = await buildChangelog(workspace.designSystemRoot, { manifest: workspace.manifest });
  for (const problem of built.problems) output(`Warning: ${CHANGELOG_FILE}: ${problem}`);
  return built;
}

/**
 * Copy the consumer bundle into the artifact, after the workspace build so a
 * built file (the starter's tokens.css) can be part of it. A symbolic link
 * the globs match is reported rather than followed.
 */
async function buildWorkspaceBundle(workspace) {
  const built = await buildBundle(workspace.designSystemRoot, { manifest: workspace.manifest });
  for (const relative of built.skipped) output(`Warning: bundle skips ${relative}: symbolic links are not bundled`);
  for (const relative of built.empty) output(`Warning: bundle skips ${relative}: empty files are not bundled`);
  return built;
}

/** Keep the bundle and its machine-readable companions in sync with the downloads that fit. */
async function buildDerivedOutputs(workspace, options) {
  let bundle;
  let machine;
  const refreshDerived = async () => {
    bundle = await buildWorkspaceBundle(workspace);
    machine = await extractWorkspace(workspace, options);
  };
  await refreshDerived();
  await fitWebsiteThemeDownloads(workspace.designSystemRoot, { refreshDerived });
  return { bundle, machine };
}

/** Harvest the built artifact into its machine-readable companions. */
export async function extractWorkspace(workspace, { write = true, changelog: renderedChangelog = undefined, concepts: renderedConcepts = undefined } = {}) {
  const parentRecord = workspace.parentRecord === undefined ? await readParentRecord(workspace.designSystemRoot) : workspace.parentRecord;
  // The board catalog is client source outside the built artifact; the index
  // carries its summary so consumers can show the shelf without the repo.
  const boards = await readVideoBoardCatalog(workspace);
  // A manifest may enable video before `video init` writes the contract; the
  // index then simply carries no video section, as it did before runtime
  // identity was published. `check` validates the contract in full.
  const contractSource = workspace.manifest.video ? await readJsonObject(path.join(workspace.designSystemRoot, workspace.manifest.video.contract), "video contract", { required: false }) : {};
  const contract = Object.keys(contractSource).length ? contractSource : null;
  if (contract) assertVideoContractRuntime(contract);
  // The designs are rendered again here rather than read back from dist, so
  // designs.json always matches the source whatever the build script wrote.
  const concepts = renderedConcepts ?? await readConceptsDocument(workspace.designSystemRoot, workspace.manifest);
  const designs = await renderDesigns({ designSystemRoot: workspace.designSystemRoot, manifest: workspace.manifest });
  // The changelog is rendered for the same reason unless the caller just
  // built it; changelog.json carries the released history for a product moving its pin.
  const changelog = renderedChangelog === undefined
    ? await renderChangelog({ designSystemRoot: workspace.designSystemRoot, manifest: workspace.manifest })
    : renderedChangelog;
  // The asset format catalog is client source like the board catalog; its
  // derived document lets a consumer ask for "the business card" by size.
  const formats = await readFormatCatalog(workspace.designSystemRoot);
  // The bundle was built into dist just before; the index carries its summary
  // and llms.txt points at it so a website finds what to load.
  const bundle = (await readDerivedLayer(workspace.designSystemRoot, workspace.manifest, {parentRecord})).bundle;
  const site = formats ? await readJsonObject(path.join(workspace.designSystemRoot, "src", "site.json"), "src/site.json", { required: false }) : {};
  const plannedPages = (Array.isArray(site.views) ? site.views : []).flatMap((view) =>
    (Array.isArray(view.pages) ? view.pages : []).filter((page) => page.planned === true)
      .map((page) => page.slug ? `${view.id}/${page.slug}` : view.id));
  // The blog posting template is client source too. An invalid file stops the
  // check here; a valid one is compared with the stylesheets the bundle gives
  // a website, since those are what style its blocks on a site.
  const posting = await readPostingTemplate(workspace.designSystemRoot);
  const postingWarnings = posting ? postingTemplateWarnings(posting, await postingPublication(workspace, bundle)) : [];
  const extracted = await extractArtifact({
    artifactRoot: path.join(workspace.designSystemRoot, "dist"),
    bundle,
    changelog,
    concepts: concepts.document,
    designs,
    formats,
    plannedPages,
    lineage: parentLineage(parentRecord),
    manifest: workspace.manifest,
    mediaCatalog: workspace.mediaCatalog,
    video: contract ? {runtime: contract.runtime ?? null, engine: {...runtimeIdentity}, ...(boards ? {boards: boardCatalogSummary(boards.catalog)} : {})} : null,
    write,
  });
  return postingWarnings.length ? { ...extracted, warnings: [...(extracted.warnings ?? []), ...postingWarnings] } : extracted;
}

/**
 * What a website gets of a system's posting template: the bundle's file
 * paths (null without a bundle) and the text of the stylesheets it holds,
 * falling back to the system's own src/styles/ sheets when it bundles none.
 */
async function postingPublication(workspace, bundle) {
  const root = workspace.designSystemRoot;
  const bundlePaths = Array.isArray(bundle?.files) ? bundle.files.map((file) => file.path) : null;
  let sheets = (bundlePaths ?? []).filter((file) => file.endsWith(".css"));
  if (!sheets.length) {
    const names = await fs.readdir(path.join(root, "src", "styles")).catch((caught) => { if (caught?.code === "ENOENT") return []; throw caught; });
    sheets = names.filter((name) => name.endsWith(".css")).sort().map((name) => `src/styles/${name}`);
  }
  const stylesheets = [];
  for (const sheet of sheets) {
    const text = await fs.readFile(path.join(root, ...sheet.split("/")), "utf8").catch((caught) => { if (caught?.code === "ENOENT") return null; throw caught; });
    if (text !== null) stylesheets.push(text);
  }
  return { stylesheets, bundlePaths };
}

/**
 * The starter part of `check`: a warning when the system is below the floor,
 * for what a sync would settle, a visible step waiting for a decision, each
 * conflict, and a view labelled like an entry the viewer adds to the app bar
 * itself. Nothing for a system that is not starter-based.
 */
async function checkStarterLevel(workspace) {
  const warnings = [];
  const siteText = await fs.readFile(path.join(workspace.designSystemRoot, ...STARTER_SITE_FILE.split("/")), "utf8").catch((caught) => { if (caught?.code === "ENOENT") return null; throw caught; });
  if (siteText === null) return { status: null, warnings };
  let site = null;
  try { site = JSON.parse(siteText); } catch { /* the workspace build reports an unreadable site model */ }
  // The viewer adds its Concepts tab only while src/concepts/ exists or the
  // system is a brand kit (src/viewer.mjs hasConcepts); without it no label clashes.
  const starterRecord = await fs.readFile(path.join(workspace.designSystemRoot, ".timds/starter.json"), "utf8").then(JSON.parse).catch(() => null);
  const showsConcepts = starterRecord?.starter === "brand-kit" || existsSync(path.join(workspace.designSystemRoot, "src", "concepts"));
  const appBar = viewerAppBarEntries.filter(({ href }) => href !== "/concepts/" || showsConcepts);
  for (const view of Array.isArray(site?.views) ? site.views : []) {
    const entry = appBar.find(({ label }) => typeof view?.label === "string" && view.label.trim().toLowerCase() === label.toLowerCase());
    if (view?.id === "concepts") throw new Error(`${STARTER_SITE_FILE} cannot declare the reserved concepts view`);
    if (entry) warnings.push(`${STARTER_SITE_FILE} labels the view ${view.id} "${view.label}", the same as the viewer's own ${entry.label} link to ${entry.href}, so the app bar shows two "${entry.label}" tabs; rename the view's label`);
  }
  // Below the floor the system still builds with what it has and stays
  // editable until it is regenerated, so check only warns.
  const { status, plan } = await starterStatusPlan({ designSystemRoot: workspace.designSystemRoot, version: runtimeIdentity.version, parent: workspace.parentRecord });
  if (status.belowFloor) {
    warnings.push(`This system predates starter levels (its .timds/starter.json records no starter level at or above ${status.floor}): upgrade, starter sync, starter migrate and feed refuse it. Regenerate it from the current starter`);
    return { status, warnings };
  }
  for (const conflict of status.conflicts) warnings.push(`Starter step ${conflict.step} cannot settle: ${conflict.path} is ${conflict.reason.replaceAll("_", " ")}; run timds starter status`);
  // What a sync would settle now, then the step that waits for a decision.
  const settles = plan.levels.steps.filter((step) => ["applied", "skipped"].includes(step.outcome)).map((step) => step.step);
  if (settles.length) warnings.push(`Starter level ${status.level} of ${status.current}: timds upgrade or timds starter sync settles ${settles.join(", ")}`);
  const waiting = plan.levels.stopped?.reason === "visible" ? describeStarterSteps().steps.find((step) => step.id === plan.levels.stopped.step) : null;
  if (waiting) warnings.push(`Starter step ${waiting.id} (level ${waiting.level}) changes what visitors see and waits for a decision: timds starter migrate --accept ${waiting.id}${waiting.declinable ? `, or --decline ${waiting.id}` : ""}`);
  return { status, warnings };
}

export async function checkWorkspace(repoRootInput, options = {}) {
  const workspace = await loadWorkspace(repoRootInput);
  const offshoot = await validateOffshootRecords(workspace.designSystemRoot, {parentRecord: workspace.parentRecord});
  const starter = await checkStarterLevel(workspace);
  if (!options.skipBuild) await runWorkspaceCommand(workspace, "build");
  // Designs are derived output like the machine layer: written on every
  // check, after the workspace build and before anything reads dist.
  await buildWorkspaceDesigns(workspace);
  const concepts = await buildConcepts(workspace.designSystemRoot, { manifest: workspace.manifest });
  const changelog = await buildWorkspaceChangelog(workspace);
  if (!options.skipBuild) await runWorkspaceCommand(workspace, "check");
  const designs = await checkDesigns({ designSystemRoot: workspace.designSystemRoot, manifest: workspace.manifest });
  // The consumer bundle is derived output too: copied after the build and
  // the workspace check, before the machine layer summarizes it.
  const { bundle, machine } = await buildDerivedOutputs(workspace, { changelog: changelog.rendered, concepts });
  machine.warnings = [...(machine.warnings || []), ...offshoot.warnings, ...starter.warnings];
  const artifact = await validateArtifact(workspace.designSystemRoot, workspace.manifest);
  const video = workspace.manifest.video ? await checkVideoWorkspace(workspace) : null;
  if (options.requireCleanDist) await verifyCleanDist(workspace);
  return { ...workspace, artifact, bundle, changelog, concepts, designs, machine, video, offshoot, starter: starter.status };
}

async function resolvePreviewFile(artifactRoot, entryPath, requestPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(requestPath.split("?", 1)[0]);
  } catch {
    return null;
  }
  const normalized = pathname.replace(/^\/+/, "");
  const base = normalized || entryPath;
  if (base.split("/").some((segment) => segment === "..")) return null;
  const candidates = [base];
  if (!path.posix.extname(base)) candidates.push(`${base}.html`, `${base}/index.html`);
  for (const candidate of candidates) {
    const absolutePath = path.join(artifactRoot, candidate);
    try {
      const info = await fs.stat(absolutePath);
      if (info.isFile() && info.size <= MAX_ARTIFACT_FILE_BYTES) return { absolutePath, relativePath: candidate };
    } catch {
      // Try the next static-route candidate.
    }
  }
  return null;
}

export function createPreviewServer({ artifactRoot, entryPath }) {
  return http.createServer(async (request, response) => {
    const resolved = await resolvePreviewFile(artifactRoot, entryPath, request.url || "/");
    if (!resolved) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": contentTypes[path.extname(resolved.relativePath).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    createReadStream(resolved.absolutePath).pipe(response);
  });
}

function slug(value) {
  return String(value || "update")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "update";
}

async function writeIfMissing(filePath, content, created) {
  try {
    await fs.access(filePath);
  } catch {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, "utf8");
    created.push(filePath);
  }
}

async function ensureGitignoreLine(filePath, line, created) {
  let existing = "";
  try {
    existing = await fs.readFile(filePath, "utf8");
  } catch (caught) {
    if (caught?.code !== "ENOENT") throw caught;
  }
  if (existing.split(/\r?\n/).some((entry) => entry.trim() === line)) return;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  await fs.writeFile(filePath, `${existing}${prefix}${line}\n`, "utf8");
  created.push(filePath);
}

async function copyDirectory(source, destination, { created = null, overwrite = false, filter = null } = {}) {
  if (path.resolve(source) === path.resolve(destination)) return;
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    if (filter && !filter(sourcePath)) continue;
    if (entry.isDirectory()) {
      await copyDirectory(sourcePath, destinationPath, { created, overwrite, filter });
      continue;
    }
    if (!entry.isFile()) continue;
    if (!overwrite && existsSync(destinationPath)) continue;
    await fs.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.copyFile(sourcePath, destinationPath);
    created?.push(destinationPath);
  }
}

async function renderBinarySkillDirectory(directory) {
  for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await renderBinarySkillDirectory(file);
    else if (entry.isFile() && entry.name.endsWith('.md')) await fs.writeFile(file, renderBinaryInstructions(await fs.readFile(file, 'utf8')));
  }
}
async function automationTemplate(name, binary = false) {
  if (!binary) return template(name);
  if (['timds-standalone.yml', 'timds-design-system.yml'].includes(name)) return template(name.replace('.yml', '-binary.yml'));
  if (name === 'starter/scripts/release.mjs') return (await template(name)).replace('execFileSync("node",', 'execFileSync(process.execPath,');
  if (name === 'starter/scripts/release.sh') return '#!/usr/bin/env bash\nset -euo pipefail\ncd "$(dirname "$0")/.."\nexec timds-cli run scripts/release.mjs "$@"\n';
  return template(name);
}
async function skillFileContents(root) {
  const files = {};
  async function walk(directory) {
    let entries;
    try { entries = await fs.readdir(directory, {withFileTypes: true}); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) files[path.relative(root, file).split(path.sep).join('/')] = await fs.readFile(file);
      else throw new Error(`Managed skills must contain regular files: ${file}`);
    }
  }
  for (const name of designSystemSkillNames) await walk(path.join(root, '.agents/skills', name));
  return files;
}
async function preflightBinarySkills(workspace, previous, force) {
  if (force) return;
  for (const [relative, bytes] of Object.entries(await skillFileContents(workspace.repoRoot))) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (previous.skillFiles?.[relative] === hash) continue;
    const source = relative.replace('.agents/', '');
    const candidates = [path.join(packageRoot, source), path.join(workspace.repoRoot, 'node_modules/@dtconcepts/timds', source)];
    let stock = false;
    for (const candidate of candidates) {
      try {
        const content = await fs.readFile(candidate);
        if (bytes.equals(content) || bytes.equals(Buffer.from(renderBinaryInstructions(content.toString())))) stock = true;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (!stock) throw new Error(`Refusing customized managed skill ${relative}; review it, then explicitly use --force to replace it.`);
  }
}
async function binaryRollbackPaths(workspace) {
  const record = await readStarterRecord(workspace.designSystemRoot);
  const syncPaths = workspace.parentRecord
    ? [...starterPlumbingFiles.map(([relative]) => relative), STARTER_LAYOUT_FILE, STARTER_RECORD_FILE, ...starterRemovalPaths()]
    : starterPaths(record?.starter);
  return [workspace.manifestPath, ...['.timds/contract-layout.json', 'tokens', 'media', 'tokens.json', 'media.json', 'dist'].map(file => path.join(workspace.designSystemRoot, file)), ...syncPaths.map(file => path.join(workspace.designSystemRoot, file)),
    path.join(workspace.designSystemRoot, '.timds/installation.json'), path.join(workspace.designSystemRoot, '.timds/cli'), path.join(workspace.repoRoot, '.claude/skills'),
    ...designSystemSkillNames.map(name => path.join(workspace.repoRoot, '.agents/skills', name)),
    ...standaloneReleaseAutomationFiles.map(([file]) => path.join(workspace.repoRoot, file)),
    path.join(workspace.repoRoot, '.github/workflows/timds-upgrade.yml'), path.join(workspace.repoRoot, 'package.json')];
}
async function requireCleanMigration(workspace) {
  const provider = await workspaceProvider(workspace.repoRoot);
  if (provider?.kind === 'hosted') return;
  const result = await git(['status', '--porcelain', '--untracked-files=all'], workspace.repoRoot, {allowFailure: true});
  if (result.code !== 0) throw new Error('Binary adoption and version selection need a Git checkout or a hosted workspace.');
  if (result.stdout.trim()) throw Object.assign(new Error('Binary adoption and version selection require a clean working tree; commit or restore changes first.'), { failureCode: 'dirty_worktree' });
}
async function runInstallationCommand(root, positional, options) {
  if (positional[0] !== 'adopt' || !options.binary) throw new Error('Usage: timds-cli installation adopt --binary [--apply] [--force] [--root PATH]');
  requireBinaryRelease(runtimeIdentity.version);
  const {findConsumerManifestRoot, readWorkspaceSiteManifest, workspaceSiteRefusal} = await import('./consumer.mjs');
  const consumerRoot = await findConsumerManifestRoot(root);
  // A workspace site uses its workspace's toolkit; adoption happens at the workspace root.
  if (consumerRoot && await readWorkspaceSiteManifest(consumerRoot)) throw new Error(workspaceSiteRefusal(consumerRoot, 'timds-cli installation adopt --binary'));
  if (consumerRoot && !existsSync(path.join(consumerRoot, 'timds.json'))) {
    const {adoptConsumerBinary} = await import('./consumer-init.mjs');
    return adoptConsumerBinary(consumerRoot, {apply: Boolean(options.apply && !options.dryRun), force: Boolean(options.force), output});
  }
  return withBinarySelection(async () => {
    const workspace = await loadWorkspace(root, {editing: true});
    const previous = await readInstallation(workspace.designSystemRoot) || {};
    if (previous.mode === 'binary') {
      await readBinaryInstallation(workspace.designSystemRoot);
      if (previous.version !== runtimeIdentity.version) throw new Error(`Workspace already selects ${previous.version}; use upgrade --version ${runtimeIdentity.version} to change releases.`);
      output('Binary execution is already adopted.');
      return {applied: false, changed: []};
    }
    await preflightBinarySkills(workspace, previous, options.force);
    if (previous.dependencyAutomation) throw new Error('Remove the opted-in npm dependency-PR workflow and its installation.dependencyAutomation record in a reviewed change before binary adoption; binary releases are selected explicitly.');
    const stock = await isStockWorkspace(workspace.designSystemRoot, workspace.manifest);
    const changed = ['.timds/installation.json', ...designSystemSkillNames.map(name => `.agents/skills/${name}/`),
      ...(stock ? ['timds.json (stock workspace commands)'] : []), ...(previous.releaseAutomation ? standaloneReleaseAutomationFiles.map(([file]) => file) : [])];
    for (const file of changed) output(`Binary adoption: ${file}`);
    if (!stock) output('Custom workspace commands and scripts are preserved; they retain their declared toolchain.');
    if (!options.apply || options.dryRun) { output('Review this plan; apply with timds-cli installation adopt --binary --apply.'); return {applied: false, changed, stock}; }
    await requireCleanMigration(workspace);
    // Preflight automation before any mutation; authored docs and npm pins remain untouched.
    const plans = previous.releaseAutomation ? await Promise.all(standaloneReleaseAutomationFiles.map(([relative, name]) => planReleaseAutomationFile(workspace.repoRoot, relative, name, {force: options.force, managedHash: previous.managedFiles?.[relative], legacyHashes: legacyStandaloneAutomationHashes.get(relative) || []}))) : [];
    return withFileRollback(await binaryRollbackPaths(workspace), async () => {
      if (stock) {
        const manifest = JSON.parse(await fs.readFile(workspace.manifestPath, 'utf8'));
        manifest.workspace = {...manifest.workspace, ...structuredClone(stockWorkspaceCommands)};
        await fs.writeFile(workspace.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      }
      for (const plan of plans.filter(file => file.needsUpdate)) { await fs.mkdir(path.dirname(plan.destination), {recursive: true}); await fs.writeFile(plan.destination, plan.desired); }
      await installManagedToolkit({designSystemRoot: workspace.designSystemRoot, repoRoot: workspace.repoRoot, replace: true, binary: true});
      await checkWorkspace(workspace.repoRoot);
      output(`Adopted binary TimDS ${runtimeIdentity.version}. Commit the reviewed migration.`);
      return {applied: true, changed, stock};
    });
  });
}
async function upgradeBinaryRepository(root, options) {
  const workspace = await loadWorkspace(root, {editing: true, allowVersionMismatch: true});
  const previous = await readBinaryInstallation(workspace.designSystemRoot);
  requireBinaryRelease(options.version || previous.version);
  if (options.ownRuntime) throw new Error('--own-runtime is an npm dependency migration; binary execution uses its packaged graph.');
  if (options.dependencyPrs) throw new Error('Binary release selection is explicit: install the reviewed executable, then upgrade --version EXACT_VERSION. --dependency-prs manages npm dependency PRs.');
  await preflightBinarySkills(workspace, previous, options.force);
  if (options.version) await requireCleanMigration(workspace);
  return withBinarySelection(async () => withFileRollback(await binaryRollbackPaths(workspace), async () => {
    const result = await upgradeRepository(root, {autoRelease: options.autoRelease, decideCustomized: terminalPlumbingPrompt(), force: options.force});
    const checked = await checkWorkspace(root).catch((caught) => { throw Object.assign(caught, { failureCode: caught?.failureCode ?? "check_failed" }); });
    const defaults = await syncDefaults(result);
    if (!options.json) {
      if (defaults.changed.length) output(`Publishing defaults: ${defaults.changed.length} change(s) available. Run timds-cli defaults to review, then timds-cli defaults --apply.`);
      output(`TimDS binary selection: ${previous.version} -> ${runtimeIdentity.version}. Review and commit the managed changes.`);
      for (const line of result.starter ? describeStarterSync(result.starter) : []) output(line);
    }
    return { ...result, check: summarizeCheck(checked), defaults };
  }));
}

/** The facts of a passed `check` a JSON report carries; null when no check ran. */
function summarizeCheck(check) {
  if (!check) return null;
  return {
    passed: true,
    artifact: { entryPath: check.artifact.entryPath, fileCount: check.artifact.fileCount, totalBytes: check.artifact.totalBytes },
    designs: check.designs?.enabled ? { designCount: check.designs.designCount, pageCount: check.designs.pageCount, stateCount: check.designs.stateCount, journeyCount: check.designs.journeyCount } : null,
    concepts: check.concepts?.document ? { count: check.concepts.document.count, approved: check.concepts.document.approved } : null,
    warnings: [...(check.concepts?.warnings ?? []), ...(check.designs?.warnings ?? []), ...(check.machine?.warnings ?? []), ...(check.video?.warnings ?? [])],
  };
}

/** The starter part of an upgrade report: the sync's results, or why no sync ran. */
function summarizeStarterSync(result) {
  if (!result.starter) return { state: "not-starter" };
  const sync = result.starter;
  const withStatus = (status) => sync.files.filter((file) => file.status === status).map((file) => file.path);
  return {
    state: sync.written.length ? "synced" : "current",
    // The starter status (level, current, floor, belowFloor, behind, pending,
    // declined, conflicts), the same as starter status --json.
    ...sync.status,
    plumbing: sync.plumbing,
    starter: sync.starter,
    version: result.package.version,
    written: sync.written,
    removed: sync.files.filter((file) => file.status === "removed").map((file) => file.path),
    currentFiles: withStatus("current"),
    customized: withStatus("customized"),
    replaceable: forceReplaceable(sync),
    files: sync.files,
    site: sync.site,
    formats: sync.formats,
    recordWritten: sync.recordWritten,
    check: summarizeCheck(sync.check),
  };
}

/**
 * The `upgrade --json` document for a Design System: what the plain upgrade
 * (or the binary selection) did, with the facts the prose form prints as
 * fields a host job can act on. `check` is the check the upgrade ran itself
 * (the starter sync's, or the binary selection's); a plain npm upgrade that
 * synced nothing runs none, and the caller's own `check` follows.
 */
async function upgradeReport(result, { defaults, designs = null, concepts = null, selection = false, requestedVersion = null }) {
  const relative = (file) => path.relative(result.repoRoot, file).split(path.sep).join("/");
  designs ??= await readDesignCatalog(result.designSystemRoot);
  concepts ??= await readConceptCatalog(result.designSystemRoot);
  return {
    ok: true,
    command: "upgrade",
    selection,
    requestedVersion,
    repoRoot: result.repoRoot,
    designSystemRoot: result.designSystemRoot,
    toolkit: { previous: result.previousVersion, selected: result.package.version, runtime: isBinaryRuntime() ? "binary" : "npm" },
    managedFiles: {
      written: [relative(result.installationPath), ...result.skillDestinations.map((destination) => `${relative(destination)}/`)],
      releaseAutomation: result.releaseAutomationChanges,
    },
    starter: summarizeStarterSync(result),
    defaults: { enabled: defaults.enabled, changed: defaults.changed, preserved: defaults.preserved, applied: defaults.applied },
    concepts: { setUp: concepts.exists, concepts: concepts.concepts.length },
    designs: { setUp: designs.exists, designs: designs.designs.length, pages: designs.designs.reduce((sum, design) => sum + design.pages.length, 0) },
    contractMigration: { migrated: Boolean(result.contractMigration?.migrated), ...(result.contractMigration?.reason ? { reason: result.contractMigration.reason } : {}) },
    check: result.check ?? summarizeCheck(result.starter?.check),
  };
}

async function template(name) {
  return fs.readFile(path.join(packageRoot, "templates", name), "utf8");
}

async function toolkitPackageIdentity(root = packageRoot) {
  const metadata = await readJsonObject(path.join(root, "package.json"), "TimDS package.json");
  const name = String(metadata.name || "").trim();
  const version = String(metadata.version || "").trim();
  if (name !== toolkitPackageName) throw new Error(`Unexpected TimDS package name ${name || "<missing>"}`);
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("TimDS package version is invalid");
  return { name, version };
}

// The designer-facing skills a Design System repository carries beside the
// editing and video procedures: each one takes a moment of the designer's
// day (starting, adding media, shipping, handing off to developers) and
// runs the tooling for it, so the designer never has to.
// The skill names live in skill-names.mjs so `skills install` shares them; they stay exported here for existing callers.
export { designerSkillNames, designSystemSkillNames };
/**
 * Every path `upgrade` may write, relative to the repository root with POSIX
 * separators: the dependency selection, the managed boundary (installation
 * record, skills, the Claude skills link, release and dependency automation),
 * the starter sync of either starter kind, the contract-group migration, and
 * the artifact `check` rebuilds. `designSystemPrefix` is "" for a standalone
 * system and "design-system/" for an embedded one. The dependency-upgrade
 * workflow reads this from the selected release so an upgrade PR fails only
 * on authored files, whatever that release's sync writes.
 */
export function upgradeWriteBoundary({ designSystemPrefix = "" } = {}) {
  const inSystem = (relative) => `${designSystemPrefix}${relative}`;
  const files = new Set([
    "package.json",
    "package-lock.json",
    CLAUDE_SKILLS_LINK,
    ...dependencyAutomationFiles.map(([relative]) => relative),
    ...standaloneReleaseAutomationFiles.map(([relative]) => relative),
    inSystem(".timds/installation.json"),
    inSystem(CONTRACT_LAYOUT_FILE),
    inSystem("tokens.json"),
    inSystem("media.json"),
    ...STARTER_KINDS.flatMap((kind) => starterPaths(kind)).map(inSystem),
  ]);
  const roots = [
    ...designSystemSkillNames.map((name) => `.agents/skills/${name}/`),
    inSystem("dist/"),
    inSystem("tokens/"),
    inSystem("media/"),
  ];
  return { files: [...files], roots };
}

/** Whether `file` (repository-relative, POSIX separators) is inside `upgradeWriteBoundary`. */
export function isUpgradeWritePath(file, options = {}) {
  const { files, roots } = upgradeWriteBoundary(options);
  return files.includes(file) || roots.some((root) => file.startsWith(root));
}

function managedToolkitPaths(repoRoot, designSystemRoot) {
  return {
    installationPath: path.join(designSystemRoot, ".timds", "installation.json"),
    legacyVendoredCliRoot: path.join(designSystemRoot, ".timds", "cli"),
    skillDestination: path.join(repoRoot, ".agents", "skills", "timds-edit-design-system"),
    videoSkillDestination: path.join(repoRoot, ".agents", "skills", "timds-create-video"),
    skillDestinations: designSystemSkillNames.map((name) => path.join(repoRoot, ".agents", "skills", name)),
  };
}

async function readInstalledToolkitVersion(designSystemRoot) {
  for (const candidate of [
    path.join(designSystemRoot, ".timds", "installation.json"),
    path.join(designSystemRoot, ".timds", "cli", "package.json"),
  ]) {
    try {
      const metadata = JSON.parse(await fs.readFile(candidate, "utf8"));
      const version = String(metadata.version || "").trim();
      if (version) return version;
    } catch (caught) {
      if (caught?.code !== "ENOENT" && !(caught instanceof SyntaxError)) throw caught;
    }
  }
  return "unknown";
}

async function readInstallationMetadata(designSystemRoot) {
  return readJsonObject(path.join(designSystemRoot, ".timds", "installation.json"), "TimDS installation", { required: false });
}

async function installManagedToolkit({ designSystemRoot, releaseAutomation, dependencyAutomation, repoRoot, replace = false, binary = isBinaryRuntime() }) {
  const installedIdentity = await toolkitPackageIdentity();
  const paths = managedToolkitPaths(repoRoot, designSystemRoot);
  const previousInstallation = await readInstallationMetadata(designSystemRoot);
  if (replace) await fs.rm(paths.legacyVendoredCliRoot, { force: true, recursive: true });
  for (const [index, name] of designSystemSkillNames.entries()) {
    const destination = paths.skillDestinations[index];
    if (replace) await fs.rm(destination, { force: true, recursive: true });
    await copyDirectory(path.join(packageRoot, "skills", name), destination, { overwrite: replace });
    if (binary) await renderBinarySkillDirectory(destination);
  }
  await linkClaudeSkills(repoRoot);
  await fs.mkdir(path.dirname(paths.installationPath), { recursive: true });
  const selectedReleaseAutomation = releaseAutomation ?? previousInstallation.releaseAutomation;
  const installation = binary ? binaryInstallationRecord() : { name: installedIdentity.name, schemaVersion: 1, version: installedIdentity.version };
  if (previousInstallation.runtimeDependencyOwnership) installation.runtimeDependencyOwnership = previousInstallation.runtimeDependencyOwnership;
  if (selectedReleaseAutomation) installation.releaseAutomation = selectedReleaseAutomation;
  const selectedDependencyAutomation = dependencyAutomation ?? previousInstallation.dependencyAutomation;
  if (selectedDependencyAutomation) installation.dependencyAutomation = selectedDependencyAutomation;
  const managedFiles = {};
  const trackedAutomation = [
    ...(selectedReleaseAutomation ? standaloneReleaseAutomationFiles : []),
    ...(selectedDependencyAutomation ? dependencyAutomationFiles : []),
  ];
  for (const [relative, templateName] of trackedAutomation) {
    managedFiles[relative] = createHash("sha256").update(await automationTemplate(templateName, binary)).digest("hex");
  }
  if (trackedAutomation.length) installation.managedFiles = managedFiles;
  if (binary) installation.skillFiles = Object.fromEntries(Object.entries(await skillFileContents(repoRoot)).map(([file, bytes]) => [file, createHash("sha256").update(bytes).digest("hex")]));
  await fs.writeFile(
    paths.installationPath,
    `${JSON.stringify(installation, null, 2)}\n`,
    "utf8",
  );
  return { ...paths, package: installedIdentity };
}

async function planReleaseAutomationFile(repoRoot, relativePath, templateName, { force = false, legacyHashes = [], managedHash, binary = isBinaryRuntime() } = {}) {
  const destination = path.join(repoRoot, relativePath);
  const desired = await automationTemplate(templateName, binary);
  let current = null;
  try {
    current = await fs.readFile(destination, "utf8");
  } catch (caught) {
    if (caught?.code !== "ENOENT") throw caught;
  }
  if (current === desired) return { destination, desired, needsUpdate: false, relativePath };
  const currentHash = current === null ? null : createHash("sha256").update(current).digest("hex");
  if (current !== null && !force && !legacyHashes.includes(currentHash) && currentHash !== managedHash) {
    throw new Error(`Refusing to replace customized release automation at ${relativePath}; review it or rerun upgrade with --force`);
  }
  return { destination, desired, needsUpdate: true, relativePath };
}

// The migration is planned before anything is written so that every refusal
// (a customized file without --force) happens while the repository is still
// untouched; `applyStandaloneReleaseAutomation` then writes the plan.
async function planStandaloneReleaseAutomation(repoRoot, { force = false, managedHashes = {} } = {}) {
  const files = [];
  for (const [relativePath, templateName] of standaloneReleaseAutomationFiles) {
    files.push(await planReleaseAutomationFile(repoRoot, relativePath, templateName, {
      force,
      legacyHashes: legacyStandaloneAutomationHashes.get(relativePath) ?? [],
      managedHash: managedHashes[relativePath],
    }));
  }

  const packagePath = path.join(repoRoot, "package.json");
  const packageJson = await readJsonObject(packagePath, "repository package.json");
  const expectedTestScript = isBinaryRuntime() ? "timds-cli run --test scripts/prepare-merge-release.test.mjs" : "node --test scripts/prepare-merge-release.test.mjs";
  const currentTestScript = packageJson.scripts?.["test:release"];
  if (currentTestScript && currentTestScript !== expectedTestScript && !(isBinaryRuntime() && currentTestScript === "node --test scripts/prepare-merge-release.test.mjs") && !force) {
    throw new Error(`package.json scripts.test:release is already ${JSON.stringify(currentTestScript)}; rerun with --auto-release --force to replace it`);
  }
  return { expectedTestScript, files, packageJson, packagePath, testScriptChanged: currentTestScript !== expectedTestScript };
}

async function applyStandaloneReleaseAutomation(plan) {
  const changed = [];
  for (const file of plan.files.filter(({ needsUpdate }) => needsUpdate)) {
    await fs.mkdir(path.dirname(file.destination), { recursive: true });
    await fs.writeFile(file.destination, file.desired, "utf8");
    changed.push(file.relativePath);
  }
  if (plan.testScriptChanged) {
    plan.packageJson.scripts = { ...(plan.packageJson.scripts || {}), "test:release": plan.expectedTestScript };
    await fs.writeFile(plan.packagePath, `${JSON.stringify(plan.packageJson, null, 2)}\n`, "utf8");
    changed.push("package.json");
  }
  return changed;
}

async function configurePackageManifest(repoRoot, identity, { force = false, initializeRelease = false, initialVersion = "0.0.0" } = {}) {
  const packagePath = path.join(repoRoot, "package.json");
  const packageJson = await readJsonObject(packagePath, "repository package.json", { required: false });
  if (!Object.keys(packageJson).length) {
    packageJson.name = slug(path.basename(repoRoot));
    packageJson.version = initializeRelease ? initialVersion : "0.0.0";
    packageJson.private = true;
  }
  if (initializeRelease) packageJson.version = initialVersion;
  if (isBinaryRuntime()) {
    if (!force && packageJson.scripts?.timds && packageJson.scripts.timds !== "timds-cli") throw new Error("package.json scripts.timds is customized; review it or use init --force to select timds-cli");
    packageJson.scripts = { ...(packageJson.scripts || {}), timds: "timds-cli" };
    if (initializeRelease) {
      packageJson.scripts["check:versions"] = "timds-cli run scripts/check-versions.mjs";
      packageJson.scripts.release = "timds-cli run scripts/release.mjs";
      packageJson.scripts["test:release"] = "timds-cli run --test scripts/prepare-merge-release.test.mjs";
    }
    await fs.writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
    const lockPath = path.join(repoRoot, "package-lock.json");
    if (!existsSync(lockPath) && !packageJson.dependencies && !packageJson.devDependencies) await fs.writeFile(lockPath, `${JSON.stringify({name: packageJson.name, version: packageJson.version, lockfileVersion: 3, requires: true, packages: {"": {name: packageJson.name, version: packageJson.version}}}, null, 2)}\n`);
    return packagePath;
  }
  const releaseRange = toolkitReleaseRange(identity);
  const currentDependency = packageJson.devDependencies?.[identity.name] ?? packageJson.dependencies?.[identity.name];
  const currentScript = packageJson.scripts?.timds;
  if (!force && currentDependency && currentDependency !== releaseRange) {
    throw new Error(`${identity.name} is already declared as ${currentDependency}; rerun init with --force to select ${releaseRange}`);
  }
  if (!force && currentScript && currentScript !== "timds") {
    throw new Error(`package.json scripts.timds is already ${JSON.stringify(currentScript)}; rerun init with --force to replace it`);
  }
  if (packageJson.dependencies?.[identity.name]) {
    delete packageJson.dependencies[identity.name];
    if (!Object.keys(packageJson.dependencies).length) delete packageJson.dependencies;
  }
  packageJson.scripts = { ...(packageJson.scripts || {}), timds: "timds" };
  if (initializeRelease) {
    packageJson.scripts["check:versions"] = "node scripts/check-versions.mjs";
    packageJson.scripts.release = "node scripts/release.mjs";
    packageJson.scripts["test:release"] = "node --test scripts/prepare-merge-release.test.mjs";
  }
  packageJson.devDependencies = { ...(packageJson.devDependencies || {}), [identity.name]: releaseRange };
  await fs.writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`, "utf8");
  return packagePath;
}

async function requirePinnedToolkitDependency(repoRoot, identity) {
  const packageJson = await readJsonObject(path.join(repoRoot, "package.json"), "repository package.json");
  const selectedVersion = packageJson.devDependencies?.[identity.name] ?? packageJson.dependencies?.[identity.name];
  const releaseRange = toolkitReleaseRange(identity);
  if (!acceptsToolkitReleaseRange(selectedVersion, identity)) {
    throw new Error(`package.json must select the ${releaseRange} ${identity.name} release line; keep devDependencies[${JSON.stringify(identity.name)}] at ${JSON.stringify(releaseRange)} and run npm update ${identity.name}`);
  }
  if (packageJson.scripts?.timds !== "timds") {
    throw new Error('package.json scripts.timds must be exactly "timds"');
  }
}

export async function initializeRepository(repoRootInput, {
  consumerBranch = "main",
  consumerPath = "design-system",
  consumerRepository = "",
  name = "",
  systemId = "",
  description,
  force = false,
  standalone = false,
  provider: providerInput,
  portalUrl,
  starter: starterInput,
} = {}) {
  const requestedStarter = starterKind(starterInput);
  const provider = normalizeProvider(providerInput === "hosted" ? { kind: "hosted", url: portalUrl } : providerInput);
  const hosted = provider?.kind === "hosted";
  if (hosted && !standalone) throw new Error("Hosted initialization requires --standalone");
  if (name && (typeof name !== "string" || !name.trim() || name.length > 200)) throw new Error("name must be at most 200 characters");
  if (systemId && !/^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._-]*)*$/.test(systemId)) throw new Error("systemId must be a clean URL-safe hierarchical identifier");
  if (systemId.length > 160) throw new Error("systemId must be at most 160 characters");
  if (description !== undefined && (typeof description !== "string" || description.length > 2000)) throw new Error("description must be at most 2000 characters");
  // A fresh --root may not exist yet; git cannot run inside a missing
  // directory, so create it before locating the repository.
  await fs.mkdir(path.resolve(repoRootInput || process.cwd()), { recursive: true });
  const repoRoot = await findRepositoryRoot(repoRootInput);
  const designSystemRoot = standalone ? repoRoot : path.join(repoRoot, "design-system");
  const manifestPath = path.join(designSystemRoot, "timds.json");
  const createsContract = !existsSync(manifestPath);
  const selectedStarter = createsContract ? requestedStarter : starterKind((await readStarterRecord(designSystemRoot))?.starter);
  if (!createsContract && starterInput !== undefined && requestedStarter !== selectedStarter) {
    throw new Error(`This repository uses the ${selectedStarter} starter; init --starter only selects a new scaffold and never replaces authored source`);
  }
  if (!createsContract) await assertBinaryInstallation(designSystemRoot);
  if (!createsContract && (name || systemId || description !== undefined)) {
    const existing = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    if ((name && existing.name !== name.trim()) || (systemId && existing.systemId !== systemId) || (description !== undefined && existing.description !== description)) {
      throw new Error("Explicit identity conflicts with the existing contract; initialization never changes its identity");
    }
  }
  const created = [];
  const identity = await toolkitPackageIdentity();
  if (consumerRepository && !standalone) {
    throw new Error("--consumer-repository is only supported with --standalone");
  }
  if (!consumerRepository && (consumerBranch !== "main" || consumerPath !== "design-system")) {
    throw new Error("--consumer-branch and --consumer-path require --consumer-repository");
  }
  // A fresh system is the first release of the day it is scaffolded; every
  // later release is dated the same way (2026.10.12-1, then -2 the same day).
  const initialVersion = `${versionDate()}-1`;
  const packagePath = await configurePackageManifest(repoRoot, identity, {
    force,
    initializeRelease: standalone && createsContract,
    initialVersion,
  });
  created.push(packagePath);
  await fs.mkdir(designSystemRoot, { recursive: true });
  const repoSlug = slug(path.basename(repoRoot));
  const consumer = consumerRepository
    ? normalizeConsumer({
      branch: consumerBranch,
      path: consumerPath,
      repository: consumerRepository,
    })
    : null;
  const consumerConfig = consumer
    ? `,\n  "consumer": ${JSON.stringify(consumer, null, 2).replaceAll("\n", "\n  ")}`
    : "";
  const manifest = JSON.parse((await template("timds.json"))
    .replaceAll("__SYSTEM_ID__", `${repoSlug}/core`)
    .replaceAll("__NAME__", "Starter")
    .replaceAll("__VERSION__", initialVersion)
    .replaceAll("__PUBLISH_REF__", standalone ? ',\n    "publishRef": "timds-published"' : "")
    .replaceAll("__CONSUMER__", consumerConfig));
  if (provider) manifest.provider = provider;
  if (isBinaryRuntime()) manifest.workspace = structuredClone(stockWorkspaceCommands);
  manifest.name = name.trim() || `${path.basename(repoRoot)} Design System`;
  manifest.systemId = systemId || `${repoSlug}/core`;
  if (description !== undefined) manifest.description = description;
  await writeIfMissing(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, created);
  await writeIfMissing(path.join(designSystemRoot, "tokens.json"), await template(selectedStarter === "starter" ? "tokens.json" : `${selectedStarter}/tokens.json`), created);
  await writeIfMissing(path.join(designSystemRoot, "media.json"), await template("media.json"), created);
  for (const line of (await template("design-system-gitignore")).split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean)) {
    await ensureGitignoreLine(path.join(designSystemRoot, ".gitignore"), line, created);
  }
  await ensureGitignoreLine(path.join(repoRoot, ".gitignore"), "node_modules/", created);
  if (standalone) await ensureGitignoreLine(path.join(designSystemRoot, ".gitignore"), "dist/", created);
  const cliCommand = isBinaryRuntime() ? "timds-cli" : "npm run timds --";
  const contractDescription = standalone
    ? "This repository is the editable source and static publication contract for TimDS."
    : "This root `design-system/` directory is the editable source and static publication contract for TimDS.";
  // The placeholders are filled first: the binary rendering rewrites the
  // filled npm commands (`timds-cli upgrade --version 0.1.x` becomes the exact
  // selection the executable accepts), so it must see them.
  const renderTemplate = (content) => {
    const filled = content
      .replaceAll("__TIMDS_CLI__", cliCommand)
      .replaceAll("__CONTRACT_DESCRIPTION__", contractDescription)
      .replaceAll("__DIST_PATH__", standalone ? "dist/" : "design-system/dist/")
      // The staging folder from the repository root, where `assets add`
      // resolves its FILE argument.
      .replaceAll("__MEDIA_LOCAL__", standalone ? "media-local/" : "design-system/media-local/")
      .replaceAll("__SKILLS_PATH__", standalone ? ".agents/skills/" : "../.agents/skills/");
    return isBinaryRuntime() ? renderBinaryInstructions(filled) : filled;
  };
  await writeIfMissing(path.join(designSystemRoot, "media-local", "README.md"), renderTemplate(await template("media-local-README.md")), created);
  await writeIfMissing(path.join(designSystemRoot, "AGENTS.md"), renderTemplate(await template("design-system-AGENTS.md")), created);
  // Claude Code reads CLAUDE.md, not AGENTS.md; the pointer imports the contract.
  await writeIfMissing(path.join(designSystemRoot, "CLAUDE.md"), renderTemplate(await template("design-system-CLAUDE.md")), created);
  await writeIfMissing(path.join(designSystemRoot, "README.md"), renderTemplate(await template("design-system-README.md")), created);
  await writeIfMissing(path.join(designSystemRoot, CHANGELOG_FILE), (await template("CHANGELOG.md")).replaceAll("__VERSION__", initialVersion), created);
  if (createsContract) {
    for (const [relative, resource] of await starterTemplateFiles(selectedStarter)) {
      const destination = path.join(designSystemRoot, relative);
      if (existsSync(destination)) continue;
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(path.join(packageRoot, resource), destination);
      created.push(destination);
    }
    // Shared source modules are mapped once, not duplicated in each template.
    for (const [relative, name] of starterPlumbingFiles) {
      await writeIfMissing(path.join(designSystemRoot, relative), await template(name), created);
    }
    // A fresh scaffold is adopted from the start: the record of what the
    // toolkit wrote lets every later `upgrade` refresh the starter's plumbing
    // and structure without guessing what the client has changed.
    created.push(await recordFreshStarter(designSystemRoot, identity.version, selectedStarter));
    if (isBinaryRuntime()) for (const name of ['starter/scripts/release.mjs', 'starter/scripts/release.sh']) {
      await fs.writeFile(path.join(designSystemRoot, name.replace('starter/', '')), await automationTemplate(name, true));
    }
  }
  if (!hosted) await writeIfMissing(
    path.join(repoRoot, ".github", "workflows", "timds-design-system.yml"),
    await automationTemplate(standalone ? "timds-standalone.yml" : "timds-design-system.yml", isBinaryRuntime()),
    created,
  );
  if (standalone && !hosted) {
    await writeIfMissing(
      path.join(repoRoot, ".github", "workflows", "update-consumer-submodule.yml"),
      await template("update-consumer-submodule.yml"),
      created,
    );
  }

  if (hosted) {
    const packageJson = JSON.parse(await fs.readFile(packagePath, "utf8"));
    if (!isBinaryRuntime()) packageJson.devDependencies.wrangler = "^4.135.0";
    packageJson.scripts["build:preview"] = isBinaryRuntime() ? "timds-cli check" : "npm run timds -- check";
    await fs.writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
    await writeIfMissing(path.join(repoRoot, "wrangler.jsonc"), `${JSON.stringify({ name: repoSlug, compatibility_date: "2026-10-12", assets: { directory: "./dist" }, previews: {} }, null, 2)}\n`, created);
    await writeIfMissing(path.join(repoRoot, "_headers"), "/*\n  X-Robots-Tag: noindex\n", created);
    await ensureGitignoreLine(path.join(repoRoot, ".gitignore"), ".timds/session.json", created);
  }
  const installed = await installManagedToolkit({
    designSystemRoot,
    releaseAutomation: standalone && !hosted && createsContract ? standaloneReleaseAutomation : undefined,
    repoRoot,
    replace: force,
  });
  if (createsContract) await migrateContractGroups(designSystemRoot);
  const initializedArtifact = createsContract ? (await checkWorkspace(repoRoot)).artifact : null;
  return { consumer, created, designSystemRoot, initializedArtifact, repoRoot, starter: selectedStarter, manifest: JSON.parse(await fs.readFile(manifestPath, "utf8")), layout: standalone ? "standalone" : "embedded", ...installed };
}

/**
 * The read-only starter floor preflight every command that refuses a system
 * below the floor runs first: it locates the design system without loading
 * the workspace (whose default load regenerates the tokens and media
 * aggregates) and throws `below_floor` before anything can be written.
 */
async function preflightStarterFloor(repoRootInput, options) {
  const { designSystemRoot } = resolveDesignSystemRoot(await findRepositoryRoot(repoRootInput));
  return requireStarterFloor(designSystemRoot, options);
}

export async function upgradeRepository(repoRootInput, { autoRelease = false, decideCustomized = null, dependencyPrs = false, force = false } = {}) {
  // A starter-based system from before starter levels is regenerated, never upgraded.
  await preflightStarterFloor(repoRootInput);
  const workspace = await loadWorkspace(repoRootInput);
  const identity = await toolkitPackageIdentity();
  if (!await readBinaryInstallation(workspace.designSystemRoot)) await requirePinnedToolkitDependency(workspace.repoRoot, identity);
  if (autoRelease && workspace.layout !== "standalone") {
    throw new Error("--auto-release is supported only by standalone TimDS repositories");
  }
  const paths = managedToolkitPaths(workspace.repoRoot, workspace.designSystemRoot);
  if (!force && (await workspaceProvider(workspace.repoRoot))?.kind !== "hosted") {
    const pathspecs = [paths.legacyVendoredCliRoot, paths.installationPath, ...paths.skillDestinations, path.join(workspace.designSystemRoot, ...STARTER_RECORD_FILE.split("/"))]
      .map((filePath) => path.relative(workspace.repoRoot, filePath).split(path.sep).join("/"));
    const status = await git(["status", "--porcelain", "--untracked-files=all", "--", ...pathspecs], workspace.repoRoot);
    if (status.stdout.trim()) {
      throw Object.assign(new Error(`Refusing to replace locally modified TimDS tooling:\n${status.stdout.trim()}\nCommit or restore it, or rerun with --force`), { failureCode: "managed_file_conflict" });
    }
  }
  const previousVersion = await readInstalledToolkitVersion(workspace.designSystemRoot);
  const previousInstallation = await readInstallationMetadata(workspace.designSystemRoot);
  const [[dependencyWorkflow, dependencyTemplate]] = dependencyAutomationFiles;
  const dependencyPlan = dependencyPrs || previousInstallation.dependencyAutomation
    ? await planReleaseAutomationFile(workspace.repoRoot, dependencyWorkflow, dependencyTemplate, {force, managedHash: previousInstallation.managedFiles?.[dependencyWorkflow]})
    : null;
  const releaseAutomationPlan = autoRelease || previousInstallation.releaseAutomation
    ? await planStandaloneReleaseAutomation(workspace.repoRoot, { force, managedHashes: previousInstallation.managedFiles || {} })
    : null;
  // A starter-based system is synced on every upgrade, the way the managed
  // boundary is (one below the floor was refused above). The sync runs first, after every plan that can refuse and before any write:
  // it rolls itself back when the check fails, so a failed sync aborts the
  // upgrade with the repository as it was, rather than leaving the managed
  // files replaced and the next plain `upgrade` refusing on them. `--force`
  // stays with the managed boundary; a customized starter file is replaced
  // only by an explicit `timds starter sync --force`.
  const starterRecord = await readStarterRecord(workspace.designSystemRoot);
  if (starterRecord) await requireCleanStarterFiles(workspace);
  const starter = starterRecord
    ? await syncStarter({ check: () => checkWorkspace(workspace.repoRoot), decideCustomized, designSystemRoot: workspace.designSystemRoot, record: starterRecord, version: identity.version })
    : null;
  const releaseAutomationChanges = releaseAutomationPlan ? await applyStandaloneReleaseAutomation(releaseAutomationPlan) : [];
  if (dependencyPlan?.needsUpdate) {
    await fs.mkdir(path.dirname(dependencyPlan.destination), {recursive: true});
    await fs.writeFile(dependencyPlan.destination, dependencyPlan.desired);
    releaseAutomationChanges.push(dependencyPlan.relativePath);
  }
  const installed = await installManagedToolkit({
    designSystemRoot: workspace.designSystemRoot,
    releaseAutomation: autoRelease ? standaloneReleaseAutomation : undefined,
    dependencyAutomation: dependencyPrs ? dependencyPrAutomation : undefined,
    repoRoot: workspace.repoRoot,
    replace: true,
  });
  const contractMigration = await migrateContractGroups(workspace.designSystemRoot);
  return { ...workspace, ...installed, previousVersion, releaseAutomationChanges, starter, contractMigration };
}

/**
 * Refuse uncommitted changes to any file the sync may write, so its diff
 * stays reviewable on its own. Offshoot catalogs and fragments are outside
 * this write boundary. A workspace that is not a git checkout has nothing
 * to compare.
 */
async function requireCleanStarterFiles(workspace) {
  const record = await readStarterRecord(workspace.designSystemRoot);
  if ((await workspaceProvider(workspace.repoRoot))?.kind === "hosted") return;
  const syncPaths = workspace.parentRecord
    ? [...starterPlumbingFiles.map(([relative]) => relative), STARTER_LAYOUT_FILE, STARTER_RECORD_FILE, ...starterRemovalPaths()]
    : starterPaths(record?.starter);
  await requireCleanPaths(workspace.designSystemRoot, syncPaths, {
    message: 'Starter sync refuses to run over uncommitted changes to the files it writes',
    remedy: "Commit or stash them first, so the sync's own diff stays reviewable",
  });
}

/**
 * The per-file question a terminal run of `starter sync` or `upgrade` asks
 * about a customized plumbing file in the recorded mode, so nobody has to
 * know file names up front: keep it (the default), replace it with stock, or
 * see the diff first. `ask(question)` resolves the typed answer and
 * `showDiff(file)` prints the diff; both are injected so the prompt is
 * testable without a terminal. Returns the `decideCustomized` callback.
 */
export function createPlumbingPrompt({ ask, showDiff }) {
  return async (file) => {
    const lines = (text) => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    output(`${file.path} differs from the stock version (${lines(file.current)} lines here, ${lines(file.desired)} stock). Replacing it drops the local change; keeping it may leave this system behind the scaffold.`);
    for (;;) {
      const answer = String(await ask(`  [k]eep / [r]eplace with stock / [d]iff? (k) `)).trim().toLowerCase();
      if (answer === "" || answer === "k" || answer === "keep") return "keep";
      if (answer === "r" || answer === "replace") return "replace";
      if (answer === "d" || answer === "diff") {
        await showDiff(file);
        continue;
      }
      output("  Answer k, r, or d.");
    }
  };
}

/** The interactive prompt when both ends are a terminal and no sink captures the output; null otherwise. */
function terminalPlumbingPrompt() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || outputContext.getStore()) return null;
  return createPlumbingPrompt({
    ask: async (question) => {
      const { createInterface } = await import("node:readline/promises");
      const readline = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await readline.question(question);
      } catch (caught) {
        if (caught?.code === "ABORT_ERR" || caught?.name === "AbortError") throw new Error("Starter sync stopped at the prompt; nothing was changed. Rerun it to be asked again, or pass --force with the files to replace.");
        throw caught;
      } finally {
        readline.close();
      }
    },
    showDiff: async (file) => {
      const result = await execute(["git", "diff", "--no-index", "--", file.templatePath, file.file], { allowFailure: true, capture: true });
      output(result.stdout.trim() || result.stderr.trim() || "(git diff produced no output)");
    },
  });
}

/**
 * `timds starter sync`: adopt an existing starter-based Design System into
 * the recurring sync, or run it by hand. `force` names the customized
 * plumbing files to replace, each one explicitly; `decideCustomized` asks
 * about the rest (see `createPlumbingPrompt`). See src/starter.mjs for the
 * layers it touches and the ones it never does.
 */
export async function syncStarterWorkspace(repoRootInput, { decideCustomized = null, force = [] } = {}) {
  const record = await preflightStarterFloor(repoRootInput);
  const workspace = await loadWorkspace(repoRootInput);
  const identity = await toolkitPackageIdentity();
  const plumbing = starterPlumbingFiles.map(([relative]) => relative);
  const unknown = force.filter((relative) => !plumbing.includes(relative));
  if (unknown.length) {
    throw new Error(`--force replaces only the starter's stock scripts and stylesheets, named one by one: ${plumbing.join(", ")}. Not ${unknown.join(", ")}; an overview fragment or any other file stays this system's own.`);
  }
  await requireCleanStarterFiles(workspace);
  return syncStarter({ check: () => checkWorkspace(workspace.repoRoot), decideCustomized, designSystemRoot: workspace.designSystemRoot, force, record: record ?? undefined, parent: workspace.parentRecord, version: identity.version });
}

/**
 * `timds starter migrate`: the starter sync plus decisions. `accept` names
 * visible steps to apply, `decline` declinable steps to settle without
 * applying (recorded in `declined`). Pending steps run in order and stop at a
 * conflict or at a visible step with something to change that was not
 * decided. Like `starter sync`, it runs in a hosted session's workspace,
 * where the host reviews the result.
 */
export async function migrateStarterWorkspace(repoRootInput, { accept = [], decline = [] } = {}) {
  const record = await preflightStarterFloor(repoRootInput);
  const workspace = await loadWorkspace(repoRootInput);
  const identity = await toolkitPackageIdentity();
  await requireCleanStarterFiles(workspace);
  return syncStarter({ accept, check: () => checkWorkspace(workspace.repoRoot), decline, designSystemRoot: workspace.designSystemRoot, record: record ?? undefined, parent: workspace.parentRecord, version: identity.version });
}

/** `timds starter status`: the recorded level, the floor, what is pending, declined and in conflict, without writing. */
export async function starterWorkspaceStatus(repoRootInput) {
  const workspace = await loadWorkspace(repoRootInput, { editing: true });
  if (!await isStarterSystem(workspace.designSystemRoot)) throw Object.assign(new Error(`${workspace.designSystemRoot} has no ${STARTER_SITE_FILE}, so it is not a starter-based Design System`), { failureCode: "not_starter" });
  return starterStatus({ designSystemRoot: workspace.designSystemRoot, version: (await toolkitPackageIdentity()).version, parent: workspace.parentRecord });
}

/** The prose lines for a starter status. */
export function describeStarterStatus(status) {
  const lines = [`Starter: ${status.starter}, level ${status.level} of ${status.current}${status.belowFloor ? `, below the floor (${status.floor}): it predates starter levels and must be regenerated from the current starter` : status.behind ? ` (${status.behind} behind); floor ${status.floor}` : ` (current); floor ${status.floor}`}; plumbing ${status.plumbing ?? "unrecorded"}.`];
  for (const step of status.pending) lines.push(`Pending: ${step.id} (level ${step.level}${step.visible ? ", visible" : ""}${step.declinable ? ", declinable" : ""})`);
  for (const id of status.declined) lines.push(`Declined: ${id}`);
  for (const conflict of status.conflicts) lines.push(`Conflict: ${conflict.step} at ${conflict.path}: ${conflict.reason}`);
  return lines;
}

/** The ids a `starter migrate` flag names: repeated flags, comma lists, and the words after a flag up to the next flag. */
function stepDecisions(argv) {
  const decisions = { accept: [], decline: [] };
  let current = null;
  for (const value of argv) {
    const flag = value.match(/^--(accept|decline)(?:=(.*))?$/);
    if (flag) {
      current = flag[1];
      if (flag[2] !== undefined) decisions[current].push(...flag[2].split(",").filter(Boolean));
      continue;
    }
    if (value.startsWith("-")) { current = null; continue; }
    if (current) decisions[current].push(...value.split(",").filter(Boolean));
  }
  return decisions;
}

/** Validate and install a proposal once. Preserve unrecognized manifest keys for newer readers. */
async function addConcept(repoRoot, source, id) {
  const { designSystemRoot } = await loadWorkspace(repoRoot, { editing: true });
  const { concept, files } = await readConcept(source, { id });
  const src = path.join(designSystemRoot, "src");
  const directory = path.join(src, "concepts");
  for (const parent of [src, directory]) {
    await fs.mkdir(parent).catch(error => { if (error.code !== "EEXIST") throw error; });
    if (!(await fs.lstat(parent)).isDirectory()) throw new Error(`${parent} must be a real directory`);
  }
  // Stage beside the catalog: readers see either the full concept or nothing.
  const staging = await fs.mkdtemp(path.join(src, ".concept-"));
  try {
    await fs.copyFile(path.join(source, "concept.json"), path.join(staging, "concept.json"));
    for (const [file, bytes] of files) {
      const target = path.join(staging, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bytes);
    }
    const staged = await readConcept(staging, { id: concept.id });
    const destination = path.join(directory, concept.id);
    // Concurrent additions must agree on the directory's one approved id.
    const release = await lockfile.lock(directory, { retries: 3 });
    try {
      const catalog = await readConceptCatalog(designSystemRoot);
      if (catalog.concepts.some(entry => entry.id === concept.id)) throw new Error(`${destination} already exists; choose a new permanent id`);
      if (staged.concept.status === "approved" && catalog.concepts.some(entry => entry.status === "approved")) throw new Error("The system already has an approved concept");
      await fs.rename(staging, destination);
      return destination;
    } finally {
      await release();
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

/**
 * `timds designs init`: give an existing Design System the website-designs
 * contract a fresh scaffold ships with. Writes the sample design under
 * src/designs/ (the stock build stub builds them) and reports the classes
 * the sample uses that this system's stylesheets do not declare. It only
 * appends the starter's layout block to a stylesheet that still uses the
 * starter's token names; otherwise stylesheets stay the designer's.
 */
export async function initializeDesigns(repoRootInput, { force = false } = {}) {
  const workspace = await loadWorkspace(repoRootInput);
  const designSystemRoot = workspace.designSystemRoot;
  const catalog = await readDesignCatalog(designSystemRoot);
  // A directory that holds no design (empty, or only a placeholder such as
  // .gitkeep, as brand kits made before the starter seeded a design hold) is not set up yet. The copy
  // below never replaces an existing file without --force.
  if (catalog.designs.length && !force) {
    throw new Error(`${DESIGNS_SOURCE_DIRECTORY}/ already holds a design (${catalog.designs.map((design) => design.id).join(", ")}) in ${designSystemRoot}; add designs there, or rerun with --force to rewrite the sample`);
  }
  const created = [];
  const source = path.join(packageRoot, "templates", "starter", "src", "designs");
  const destination = path.join(designSystemRoot, ...DESIGNS_SOURCE_DIRECTORY.split("/"));
  await copyDirectory(source, destination, { created, overwrite: force });
  // The sample uses the starter's classes; a system that renamed them learns
  // which to add or change before `check` says the same thing.
  const declared = new Set();
  const stylesDirectory = path.join(designSystemRoot, "src", "styles");
  let stylesheets = [];
  try {
    stylesheets = (await fs.readdir(stylesDirectory)).filter((name) => name.endsWith(".css")).sort();
  } catch (caught) {
    if (caught?.code !== "ENOENT") throw caught;
  }
  for (const name of stylesheets) {
    for (const className of declaredClasses(await fs.readFile(path.join(stylesDirectory, name), "utf8"))) declared.add(className);
  }
  const used = new Set();
  const { parseHtml, walk, classList } = await import("./html.mjs");
  const sampleFiles = [];
  const visit = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(entryPath);
      else if (entry.name.endsWith(".html")) sampleFiles.push(entryPath);
    }
  };
  await visit(destination);
  for (const file of sampleFiles) {
    for (const node of walk(parseHtml(await fs.readFile(file, "utf8")))) {
      if (node.type === "element") for (const className of classList(node)) used.add(className);
    }
  }
  let missingClasses = stylesheets.length ? [...used].filter((className) => !declared.has(className)).sort() : [];
  // A system that kept the starter's token names and has none of the layout
  // classes gets the starter's layout block appended to its system stylesheet,
  // delimited for review, so the sample passes `check` as scaffolded. A system
  // that renamed tokens or already has any of the classes is told instead.
  let stylesheet = "untouched";
  const systemStylesheet = path.join(stylesDirectory, "system.css");
  if (missingClasses.length && existsSync(systemStylesheet)) {
    const starterStylesheet = await template("starter/src/styles/system.css");
    const block = starterLayoutBlock(starterStylesheet);
    // The block composes with the starter's components (.button, .field); only
    // the classes it defines itself must be absent from the system.
    const composed = declaredClasses(starterStylesheet.slice(0, starterStylesheet.indexOf(block)));
    const blockClasses = [...declaredClasses(block)].filter((className) => !composed.has(className));
    const tokens = await readJsonObject(path.join(designSystemRoot, "tokens.json"), "tokens.json");
    const tokenNames = new Set();
    for (const [group, entries] of Object.entries(tokens)) {
      for (const name of Object.keys(entries && typeof entries === "object" ? entries : {})) {
        tokenNames.add(`--${group}-${name}`.replace(/[^a-z0-9-]/gi, "-").toLowerCase());
      }
    }
    const usedTokens = [...block.matchAll(/var\((--[a-z0-9-]+)/gi)].map((match) => match[1].toLowerCase());
    const applicable = blockClasses.length
      && !blockClasses.some((className) => declared.has(className))
      && usedTokens.every((name) => tokenNames.has(name));
    if (applicable) {
      const current = await fs.readFile(systemStylesheet, "utf8");
      await fs.writeFile(systemStylesheet, `${current}${current.endsWith("\n") ? "" : "\n"}\n${block}`, "utf8");
      stylesheet = "appended";
      for (const className of blockClasses) declared.add(className);
      missingClasses = [...used].filter((className) => !declared.has(className)).sort();
    }
  }
  return { created, designSystemRoot, destination, missingClasses, stylesheet };
}

/** The starter stylesheet's site-layout block, between its two marker comments. */
function starterLayoutBlock(css) {
  const start = css.indexOf("/* ---- site layout ---- */");
  const end = css.indexOf("/* ---- end site layout ---- */");
  if (start === -1 || end === -1) throw new Error("The starter stylesheet template has no site layout block");
  return `${css.slice(start, end)}/* ---- end site layout ---- */\n`;
}

/**
 * `timds upgrade` in a consumer (product) repository, or null when `root` is
 * not one. A product pins the Design System as its `design-system`
 * submodule, which `loadWorkspace` would misread as an embedded system, so
 * consumers are detected first and never reach the design-system upgrade.
 * A site inside its Design System's workspace (`site/timds.consumer.json`
 * with `designSystem.workspace`) is refused: it has no toolkit of its own,
 * and `timds upgrade` runs at the workspace root, which is not a consumer.
 */
async function upgradeConsumerRepository(root, options) {
  const { CONSUMER_MANIFEST_FILE, findConsumerManifestRoot, readWorkspaceSiteManifest, workspaceSiteRefusal } = await import("./consumer.mjs");
  const consumerRoot = await findConsumerManifestRoot(root);
  if (!consumerRoot) return null;
  if (await readWorkspaceSiteManifest(consumerRoot)) throw new Error(workspaceSiteRefusal(consumerRoot, "timds upgrade"));
  if (existsSync(path.join(consumerRoot, "timds.json"))) {
    throw new Error(`${consumerRoot} has both timds.json (a Design System) and ${CONSUMER_MANIFEST_FILE} (a product that consumes one); keep the one this repository is and remove the other before upgrading`);
  }
  const unsupported = [["ownRuntime", "--own-runtime"], ["autoRelease", "--auto-release"], ["dependencyPrs", "--dependency-prs"]]
    .filter(([name]) => options[name]).map(([, flag]) => flag);
  if (unsupported.length) {
    throw new Error(`${unsupported.join(", ")} ${unsupported.length === 1 ? "applies" : "apply"} only to Design System repositories; ${consumerRoot} is a consumer (${CONSUMER_MANIFEST_FILE}). Run timds upgrade${options.version ? ` --version ${options.version}` : ""} without ${unsupported.length === 1 ? "it" : "them"}.`);
  }
  const binary = await readBinaryInstallation(consumerRoot);
  if (binary) {
    requireBinaryRelease(options.version || binary.version);
    const {upgradeConsumer} = await import("./consumer-init.mjs");
    return withBinarySelection(() => upgradeConsumer(consumerRoot, {force: Boolean(options.force), output}));
  }
  if (isBinaryRuntime()) await assertBinaryInstallation(consumerRoot);
  if (options.version) {
    const result = await upgradeConsumerToRelease(consumerRoot, { version: options.version, force: options.force });
    output(`Prepared TimDS ${result.version} for consumer ${consumerRoot}; review the package, lockfile, and managed-file changes, then run npm run timds -- consumer check`);
    return result;
  }
  const { upgradeConsumer } = await import("./consumer-init.mjs");
  return upgradeConsumer(consumerRoot, { force: Boolean(options.force), output });
}

function parseArguments(argv) {
  const options = {};
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("-")) {
      positional.push(value);
      continue;
    }
    const argument = value.replace(/^--?/, "");
    const separator = argument.indexOf("=");
    const rawName = separator < 0 ? argument : argument.slice(0, separator);
    const inlineValue = separator < 0 ? undefined : argument.slice(separator + 1);
    const name = ({ h: "help", m: "message", p: "port" })[rawName] || rawName.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
    if (["json", "apply", "binary", "autoRelease", "dryRun", "force", "global", "help", "install", "list", "ownRuntime", "dependencyPrs", "noBuild", "noOpen", "noBrowser", "oauth", "device", "noPr", "noPush", "noWait", "plan", "prepare", "publish", "render", "requireCleanDist", "serve", "silent", "skipBuild", "skipPush", "standalone", "waitSite", "yes"].includes(name)) {
      options[name] = true;
      continue;
    }
    const next = inlineValue ?? argv[index + 1];
    if (next === undefined || String(next).startsWith("-")) throw new Error(`--${rawName} requires a value`);
    if (name === "resolve") options[name] = [...(options[name] || []), next];
    else options[name] = next;
    if (inlineValue === undefined) index += 1;
  }
  return { options, positional };
}

async function currentBranch(repoRoot) {
  const result = await git(["branch", "--show-current"], repoRoot);
  return result.stdout.trim();
}

async function defaultBranch(repoRoot) {
  const symbolic = await git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], repoRoot, { allowFailure: true });
  if (symbolic.code === 0 && symbolic.stdout.trim()) return symbolic.stdout.trim().replace(/^origin\//, "");
  for (const candidate of ["main", "master"]) {
    const result = await git(["show-ref", "--verify", `refs/heads/${candidate}`], repoRoot, { allowFailure: true });
    if (result.code === 0) return candidate;
  }
  return "main";
}

function statusPath(line) {
  const value = line.slice(3).trim();
  return value.includes(" -> ") ? value.split(" -> ").at(-1) : value;
}

/**
 * Whether `submit` may carry `filePath`. A standalone system is the whole
 * repository. An embedded one carries `design-system/`, its managed skills
 * and workflow, and `siteSkillFolders`: the consumer skills its workspace
 * site's scaffold installed at the repository root (workspaceSiteSkillFolders
 * in workspace-site.mjs, empty without a site that owns them, so a product's
 * own consumer skills stay out).
 */
function allowedSubmitPath(filePath, layout, siteSkillFolders = []) {
  if (layout === "standalone") return filePath !== ".git" && !filePath.startsWith(".git/");
  return filePath === "design-system"
    || filePath.startsWith("design-system/")
    || designSystemSkillNames.some((name) => filePath.startsWith(`.agents/skills/${name}/`))
    || siteSkillFolders.some((folder) => filePath.startsWith(`${folder}/`))
    || filePath === ".claude/skills"
    || filePath === ".github/workflows/timds-design-system.yml";
}

/**
 * Whether every change a submit would carry, in the working tree and (on a
 * branch) committed since `baseRef`, lies inside the workspace site. Both
 * sides of a rename count, so moving a file out of the system is a system
 * change. False when there is no change at all.
 */
async function changesOnlyWorkspaceSite(repoRoot, sitePath, porcelain, baseRef) {
  const paths = porcelain.split("\n").filter(Boolean).flatMap((line) => line.slice(3).trim().split(" -> "));
  if (baseRef) paths.push(...(await git(["diff", "--name-only", "--no-renames", `${baseRef}...HEAD`], repoRoot)).stdout.split("\n").filter(Boolean));
  return paths.length > 0 && paths.every((filePath) => isWorkspaceSitePath(filePath.replace(/^"|"$/g, ""), sitePath));
}

export async function submitWorkspace(repoRootInput, message, options = {}) {
  const provider = await workspaceProvider(repoRootInput);
  if (provider?.kind === "hosted") return runHostedCommand("submit", { root: repoRootInput, note: message, ...options });
  if (provider?.kind === "local") throw new Error("Local mode does not submit; select git mode for pull requests or hosted mode for sessions.");
  const workspace = await loadWorkspace(repoRootInput);
  const preflightStatus = await git(["status", "--porcelain", "--untracked-files=all"], workspace.repoRoot);
  const preflightChangedPaths = preflightStatus.stdout.split("\n").filter(Boolean).map(statusPath);
  const siteSkillFolders = workspaceSiteSkillFolders(workspace.repoRoot, workspace.designSystemRoot);
  const preflightOutside = preflightChangedPaths.filter((filePath) => !allowedSubmitPath(filePath, workspace.layout, siteSkillFolders));
  if (preflightOutside.length) {
    throw new Error(`Refusing to submit with changes outside the TimDS scope:\n${preflightOutside.map((filePath) => `- ${filePath}`).join("\n")}`);
  }
  const preflightBaseBranch = await defaultBranch(workspace.repoRoot);
  const preflightBranch = await currentBranch(workspace.repoRoot);
  let preflightBaseRef = null;
  if (preflightBranch && preflightBranch !== preflightBaseBranch) {
    const remoteBase = await git(["show-ref", "--verify", `refs/remotes/origin/${preflightBaseBranch}`], workspace.repoRoot, { allowFailure: true });
    const baseRef = remoteBase.code === 0 ? `origin/${preflightBaseBranch}` : preflightBaseBranch;
    preflightBaseRef = baseRef;
    const committed = await git(["diff", "--name-only", `${baseRef}...HEAD`], workspace.repoRoot);
    const outsideCommittedScope = committed.stdout
      .split("\n")
      .filter(Boolean)
      .filter((filePath) => !allowedSubmitPath(filePath, workspace.layout, siteSkillFolders));
    if (outsideCommittedScope.length) {
      throw new Error(`Refusing to submit a branch containing committed changes outside the TimDS scope:\n${outsideCommittedScope.map((filePath) => `- ${filePath}`).join("\n")}`);
    }
  }
  // Every submitted change to the system carries its release note; the merge
  // rolls the notes into the version, so a missing one would publish an empty
  // release. A change confined to the workspace site (site/, its own package)
  // changes nothing the system publishes, so it needs no system note.
  const sitePath = workspaceSitePath(workspace.repoRoot, workspace.designSystemRoot);
  const siteOnly = sitePath ? await changesOnlyWorkspaceSite(workspace.repoRoot, sitePath, preflightStatus.stdout, preflightBaseRef) : false;
  const unreleased = siteOnly ? null : await readUnreleasedNotes(workspace.designSystemRoot);
  if (unreleased !== null && !unreleased.length) {
    throw new Error(`${CHANGELOG_FILE} has no note under ## Unreleased. Add one line saying what changed and where, for the people who use the system (the design-ship skill writes it), then submit again.`);
  }
  const media = options.dryRun
    ? { published: [], staged: 0, unchanged: [] }
    : await publishStagedMedia(workspace, options);
  const checked = await checkWorkspace(repoRootInput, { skipBuild: options.noBuild });
  const status = await git(["status", "--porcelain", "--untracked-files=all"], checked.repoRoot);
  const changedPaths = status.stdout.split("\n").filter(Boolean).map(statusPath);
  const outside = changedPaths.filter((filePath) => !allowedSubmitPath(filePath, checked.layout, siteSkillFolders));
  if (outside.length) {
    throw new Error(`Refusing to submit with changes outside the TimDS scope:\n${outside.map((filePath) => `- ${filePath}`).join("\n")}`);
  }
  if (!changedPaths.length) throw new Error("There are no TimDS changes to submit");

  const baseBranch = await defaultBranch(checked.repoRoot);
  let branch = await currentBranch(checked.repoRoot);
  if (branch && branch !== baseBranch) {
    const remoteBase = await git(["show-ref", "--verify", `refs/remotes/origin/${baseBranch}`], checked.repoRoot, { allowFailure: true });
    const baseRef = remoteBase.code === 0 ? `origin/${baseBranch}` : baseBranch;
    const committed = await git(["diff", "--name-only", `${baseRef}...HEAD`], checked.repoRoot);
    const outsideCommittedScope = committed.stdout
      .split("\n")
      .filter(Boolean)
      .filter((filePath) => !allowedSubmitPath(filePath, checked.layout, siteSkillFolders));
    if (outsideCommittedScope.length) {
      throw new Error(`Refusing to submit a branch containing committed changes outside the TimDS scope:\n${outsideCommittedScope.map((filePath) => `- ${filePath}`).join("\n")}`);
    }
  }
  const plannedBranch = branch && branch !== baseBranch ? branch : `design-system/${slug(message)}`;
  const commands = [];
  if (!branch || branch === baseBranch) commands.push(["git", "switch", "-c", plannedBranch]);
  // An owned site skill folder is staged while it exists or Git still tracks
  // files under it (so a deleted folder's removals are staged); with neither,
  // its pathspec would match nothing and abort the whole `git add`.
  const stagedSiteSkills = [];
  for (const folder of checked.layout === "standalone" ? [] : siteSkillFolders) {
    if (existsSync(path.join(checked.repoRoot, folder))
      || (await git(["ls-files", "--", folder], checked.repoRoot)).stdout.trim()) stagedSiteSkills.push(folder);
  }
  commands.push(checked.layout === "standalone"
    ? ["git", "add", "--all"]
    : ["git", "add", "--", "design-system", ...designSystemSkillNames.map((name) => `.agents/skills/${name}`), ...stagedSiteSkills, ".claude/skills", ".github/workflows/timds-design-system.yml"]);
  commands.push(["git", "commit", "-m", message]);
  if (!options.noPush) commands.push(["git", "push", "--set-upstream", "origin", plannedBranch]);
  if (!options.noPr && !options.noPush) {
    commands.push([
      "gh", "pr", "create", "--draft", "--base", baseBranch, "--head", plannedBranch,
      "--title", message,
      "--body", `## TimDS design-system change\n\n${message}\n\n${checked.manifest.version ? `- Version: ${checked.manifest.version}\n` : ""}- Artifact files: ${checked.artifact.fileCount}\n- Artifact bytes: ${checked.artifact.totalBytes}\n- Local TimDS validation: passed`,
    ]);
  }
  if (options.dryRun) return { baseBranch, branch: plannedBranch, commands, dryRun: true, media };
  for (const command of commands) await execute(command, { cwd: checked.repoRoot });
  branch = plannedBranch;
  return { baseBranch, branch, commands, dryRun: false, media };
}

/**
 * The brand kit in plain language, with a fix for every gap: which token could
 * fill an empty role, which page holds the logo that is not yet annotated,
 * which page could be the voice. Written for the designer who maintains the
 * pages, not for a pipeline.
 */
export function brandReport(workspace, derived) {
  const lines = [];
  const { brand: kit, tokens, index } = derived;
  if (!kit) return ["Brand kit: not derived yet. Run `npm run timds -- check` to build the pages and derive it."];
  lines.push(`${kit.system.name} — brand kit derived for ${kit.system.version ?? "an unversioned build"}${derived.stale ? ` (timds.json is now ${workspace.manifest.version ?? "unversioned"}; run timds check)` : ""}`);
  lines.push("", "Roles");
  for (const [role, entry] of Object.entries(kit.roles)) lines.push(`  ${role.padEnd(18)} ${entry.value}  ← ${entry.token}${entry.source === "manifest" ? " (timds.json)" : ""}`);
  const baseTokens = (tokens?.tokens ?? []).filter((token) => token.base);
  for (const role of kit.missingRoles ?? []) {
    const kind = role.startsWith("font.") ? "font-family" : "color";
    const candidates = [...new Set(baseTokens.filter((token) => token.kind === kind).map((token) => token.name))].slice(0, 6);
    lines.push(`  ${role.padEnd(18)} unfilled — add to timds.json brand.roles, e.g. "${role}": "${candidates[0] ?? "--your-token"}"${candidates.length > 1 ? ` (also on :root: ${candidates.slice(1).join(", ")})` : ""}`);
  }
  lines.push("", "Logos");
  for (const logo of kit.logos) lines.push(`  ${logo.primary ? "★ " : "  "}${logo.name} — ${[logo.lockup, logo.variant, logo.on ? `on ${logo.on}` : null].filter(Boolean).join(", ") || "no qualifiers"} — ${logo.media.url} (${logo.page})`);
  if (!kit.logos.length) {
    const candidates = [];
    for (const page of index?.pages ?? []) for (const block of page.blocks) for (const asset of block.assets ?? []) {
      if (/logo|mark|wordmark|monogram/i.test(`${asset.name} ${asset.media.url}`)) candidates.push(`${page.id} (${asset.name})`);
    }
    lines.push('  none — add data-timds-role="logo" (and "logo primary" on the default variant) to the logo images on the page that presents them');
    if (candidates.length) lines.push(`  likely place: ${[...new Set(candidates)].slice(0, 4).join("; ")}`);
  }
  lines.push("", "Imagery");
  if (kit.imagery.length) for (const entry of kit.imagery) lines.push(`  ${entry.role}: ${entry.name}${entry.tags?.length ? ` [${entry.tags.join(", ")}]` : ""} — ${entry.media.url} (${entry.page})`);
  else lines.push('  none — optional; add data-timds-role="photo" (or illustration, graphic, icon, pattern) to imagery a consumer may reuse');
  lines.push("", "Guidance");
  for (const [group, entry] of Object.entries(kit.guidance)) lines.push(`  ${group.padEnd(12)} ${entry.blocks.length} block${entry.blocks.length === 1 ? "" : "s"} — ${entry.blocks.map((block) => block.id).join(", ")}${entry.source === "manifest" ? " (timds.json)" : ""}`);
  if (!kit.guidance.voice) {
    const voicePages = (index?.pages ?? []).filter((page) => /voice|tone/.test(page.id)).map((page) => page.id);
    lines.push(`  voice        empty — write the brand/voice page, or point timds.json brand.guidance.voice at ${voicePages.length ? voicePages.join(" or ") : "the page that describes how the brand speaks"}`);
  }
  if (!kit.guidance.compliance) lines.push("  compliance   none — optional; a page named compliance fills it, or timds.json brand.guidance.compliance");
  return lines;
}

function machineSummary({ counts }) {
  const parts = [
    `${counts.blocks} blocks`,
    `${counts.rules} rules`,
    `${counts.notes} notes`,
    `${counts.assets} assets (${counts.linkedAssets} joined to media)`,
    `${counts.tokens ?? 0} tokens from ${counts.stylesheets ?? 0} stylesheets`,
    `${counts.roles ?? 0} brand roles`,
    `${counts.logos ?? 0} logos`,
    `${counts.imagery ?? 0} imagery`,
    `${counts.guidance ?? 0} guidance groups`,
    ...(counts.formats ? [`${counts.formats} asset formats`] : []),
  ];
  const untyped = counts.untyped ? ` · ${counts.untyped} untyped prose records` : "";
  return `Machine artifacts: ${parts.join(", ")}${untyped}`;
}

function helpText() {
  return `TimDS design-system workflow — humans direct; agents edit

Usage:
  timds --help
  timds --version
  timds-cli installation adopt --binary [--apply] [--force] [--root PATH]
  timds-cli run [NODE_OPTIONS...] FILE [ARGS...]
  timds init [--root PATH] [--standalone] [--starter starter|brand-kit] [--name NAME] [--system-id ID] [--description TEXT] [--provider local|git] [--json] [--consumer-repository OWNER/REPO] [--consumer-branch BRANCH] [--consumer-path PATH] [--force]
  timds upgrade [--root PATH] [--auto-release] [--dependency-prs] [--force] [--json]
  timds upgrade --version VERSION [--own-runtime] [--force] [--root PATH] [--json]
  timds dependencies check [--root PATH]
  timds skills install [--root PATH | --global] [--portal-url URL --system-id ID [--system-name NAME] [--studio-url URL]] [--force]
  timds defaults [--root PATH] [--apply] [--dry-run]
  timds concepts init [--root PATH]
  timds concepts add PATH [--id ID] [--root PATH]
  timds designs init [--root PATH] [--force]
  timds starter sync [--root PATH] [--force PATH...]
  timds starter migrate [--accept ID...] [--decline ID...] [--root PATH] [--json]
  timds starter status [--root PATH] [--json]
  ${shootUsage}
  ${feedUsage}
  timds sever [--root PATH] [--yes] [--json]
  timds doctor [--root PATH] [--json]
  timds brand [--root PATH] [--json]
  timds themes [--root PATH] [--out DIR]
  timds dev [--root PATH] [--port PORT]
  timds check [--root PATH] [--skip-build] [--require-clean-dist]
  timds extract [--root PATH] [--skip-build]
  timds preview [--root PATH] [--port PORT] [--no-build]
  timds diff [--root PATH] [--base REF]
  timds assets list [--root PATH]
  timds assets add FILE [--root PATH] [--key LOGICAL_KEY] [--title TEXT] [--tags a,b] [--content-type TYPE] [--ffprobe-path PATH]
  timds assets backfill-metadata [--root PATH] [--force] [--ffprobe-path PATH]
  timds assets pull KEY [--root PATH] [--output PATH] [--force]
  timds video --help
  timds mcp [edit] [--root PATH]
  timds mcp read [--root PATH | --published URL]
  timds submit --message "Change summary" [--root PATH] [--dry-run] [--no-build] [--no-push] [--no-pr]
  timds artifact publish [--root PATH]
  timds consumer --help
  timds consumer check [--root PATH] [--app NAME] [--base REF] [--allow-pin-update LABEL] [--require-token=--NAME]... [--no-fix] [--json]
  timds consumer sync [--root PATH]
  timds consumer update [VERSION] [--root PATH]
  timds consumer migrate [--version VERSION] [--url URL] [--root PATH] [--force] [--skip-sync]
  timds consumer preview [--app NAME] [--root PATH] [--base REF] [--output DIR] [--no-install] [--ready-timeout SECONDS] [--publish] [--pull-request N] [--portal-url URL]
  timds consumer init [--root PATH] [--system ID [--version VERSION] [--url URL]] [--force] [--skip-install] [--portal-url URL] [--draft-preview]
  timds consumer scaffold emdash --root PATH --design-system GIT_URL [--platform cloudflare|node] [--stylesheet PATH]... [--site-url URL] [--portal-url URL] [--skip-install]
  timds consumer scaffold emdash --workspace [--root PATH] [--content-profile portable-text|html] [--skip-install]

Invocation and output:
  In npm repositories use npm run timds -- COMMAND; binary repositories use
  timds-cli COMMAND. Both run the same command surface. --root defaults to the
  current directory. -v and version alias --version. Quote glob lists, text,
  and conflict selectors. --help and -h require no workspace; consumer and
  video commands have their own help.
  For JSON through npm, use npm --silent run timds -- COMMAND --json so npm
  does not add script banners to stdout. Request --json only where listed.
  upgrade, doctor, feed, starter status and starter migrate keep progress on stderr and emit one JSON
  report on stdout, including failures. init keeps progress on stderr too.
  Other --json commands may report failures on stderr without a JSON object.
  Check the process exit status as well as the report. --require-token and
  --stylesheet may repeat; --force PATH... names every recorded starter file
  to replace. --accept/--decline accept multiple step ids and may repeat.
  preview defaults to port 4400; diff defaults to origin/<default-branch>.
  media aliases assets; assets stage aliases assets add. add stages locally;
  publication is explicit. run forwards Node options and script arguments.

Authoring and maintenance:
  check builds and validates the artifact; extract rebuilds its derived layer:
  index.json, tokens.json, brand.json, formats.json, designs.json, concepts.json, changelog.json,
  llms.txt, llms-full.txt and per-page Markdown. brand reports missing brand roles.
  themes writes the brand kit's Shopify and WordPress theme zips (default ./themes).
  bundle.include selects consumer files copied into the artifact with digests.
  concepts init adds a sample brand proposal; concepts add validates and imports one.
  designs init seeds portable HTML website designs under src/designs/; it does
  not port them into a product. submit creates a draft pull request for a Git
  provider and requires an Unreleased changelog note for system changes; a
  change confined to the workspace site needs no system note. artifact publish
  is the release-workflow step that stamps and pushes the configured artifact ref;
  it requires the default-branch head and does not build the artifact.

  upgrade refreshes the selected installation's managed boundary. --version
  selects one exact tested release; npm selection refreshes the lockfile and
  checks the workspace, while binary selection requires that exact executable.
  --own-runtime adopts npm React/Remotion declarations. --auto-release and
  --dependency-prs explicitly adopt stock automation. Upgrade also migrates
  aggregate token/media contracts into authored key maps and generated root
  compatibility views; existing group files are kept. Checks rebuild dist/.
  --force only reaches managed files, never authored source or customized
  recorded starter files.
  defaults previews shared video publishing defaults; --apply adopts them.

  starter sync also runs during upgrade. Toolkit-owned plumbing is restored to
  stock, including local edits; recorded plumbing refreshes only while its
  bytes match stock history. Customized recorded files require a terminal
  decision or --force with each path. Catalogs merge without removing authored
  choices, and customized overview fragments are kept. Brand-kit pages are
  seed-only. Sync refuses dirty target files and rolls back if check fails.
  starter migrate accepts or declines visible steps; status reports the level,
  floor and pending decisions. Missing or below-floor starter levels cause
  upgrade, sync, migrate, feed and shoot to refuse with below_floor; regenerate
  from the current starter. check and doctor only warn about the floor.

  consumer check --base REF checks changed files against the declared surface.
  --allow-pin-update LABEL permits only that published version to move while
  every other manifest value stays fixed. sync verifies the pinned bundle's
  digests; update moves the published pin and syncs. Binary consumers sync
  explicitly; npm consumers retain their postinstall hook. migrate replaces a
  clean submodule with a published pin. init installs both consumer skills,
  workflows, launch entries and MCP configuration; --draft-preview explicitly
  adds the product-owned browser module and an available root HTML hook.
  scaffold emdash runs EmDash's generator and reads styles, tokens and assets
  from the pinned submodule. Product source remains outside ordinary upgrades.

  scaffold emdash --workspace instead creates site/ inside the Design System,
  with no pin or generator and its own package/lockfile. It reads the system's
  source and selected website design. Run consumer check --root site --no-fix
  --json for inspection: without --no-fix, workspace checks rewrite color or
  font literals that match exactly one system token and report other gaps.
  Run check separately for the system. The stock dev server serves the site
  under /site; custom dev commands must provide their own integration.
  Select --content-profile html before first setup for the nine-field writer
  contract; the default portable-text profile keeps four base fields.
  Section routes follow site/sections.json and site/section-schema.json; after
  changing them, explicitly run npm run sections:sync inside site/. Build and
  consumer check validate the declaration and seed without synchronizing them.
  Upgrade at the Design System root, not inside site/; upgrade never refreshes
  site source, its root consumer skills, or its scaffolded AGENTS.md section.
  --existing is withdrawn and refuses without writing. --workspace cannot
  combine with --design-system, --stylesheet, --site-url, --portal-url or
  --layout; it targets Cloudflare Workers only.

TimDS Cloud:
  timds init --standalone --provider hosted --portal-url URL [--root PATH] [--starter starter|brand-kit] [--name NAME] [--system-id ID] [--description TEXT] [--force] [--json]
  timds login [--portal-url URL] [--token TOKEN] [--oauth|--device] [--force] [--no-browser]
  timds auth login [--portal-url URL] [--token TOKEN] [--oauth|--device] [--force] [--no-browser] [--client-id ID] [--scope SCOPES] [--timeout-seconds N]
  timds auth status [--portal-url URL]
  timds auth logout [--portal-url URL]
${SITE_USAGE}
  timds site secrets status --source-id UUID [--portal-url URL] [--json]
  timds site secrets set NAME --source-id UUID [--stdin] [--operation-id UUID --site-id UUID] [--portal-url URL] [--json]
  timds site secrets unset NAME --source-id UUID [--operation-id UUID --site-id UUID] [--portal-url URL] [--json]
  timds site webhook status|set|unset --source-id UUID [--help]
  timds site contact status|redrive --source-id UUID [--help]
  timds whoami [--portal-url URL] [--json]
  timds systems [--portal-url URL] [--json]
  timds principals [--system-id ID] [--portal-url URL] [--json]
  timds start SYSTEM [--root PATH] [--portal-url URL] [--on GLOB,...] [--draft NAME] [--note INTENT] [--json]
  timds join SESSION|STUDIO-LINK [--root PATH] [--portal-url URL] [--principal-id ID] [--no-browser] [--json]
  timds pull|status|history|diagnostics [--root PATH] [--portal-url URL] [--json]
  timds update [--root PATH] [--portal-url URL] [--resolve PATH[#KEY=mine|theirs]]... [--note INTENT] [--json]
  timds claim --on GLOB,... [--note INTENT] [--root PATH] [--portal-url URL] [--json]
  timds active-work [--system-id ID] [--root PATH] [--portal-url URL] [--json]
  timds sessions close [--root PATH] [--portal-url URL] [--json]
  timds draft create NAME [--from main|VERSION] [--system-id ID] [--root PATH] [--portal-url URL] [--json]
  timds draft list [--system-id ID] [--root PATH] [--portal-url URL] [--json]
  timds draft close NAME [--system-id ID] [--root PATH] [--portal-url URL] [--json]
  timds submit --note INTENT [--root PATH] [--portal-url URL] [--dry-run] [--json]
  timds publish [--submission ID] [--kit-approval-id UUID] [--dry-run] [--yes] [--wait-site [--timeout-seconds N] | --no-wait] [--root PATH] [--skip-build] [--skip-push] [--portal-url URL] [--json]
${PUBLICATION_USAGE}
  timds rollback VERSION [--system-id ID] [--expected-current-version-id UUID] [--root PATH] [--portal-url URL] [--dry-run] [--yes] [--json]
${AGENT_USAGE}
${STREAM_USAGE}
  timds extract --publish [--root PATH] [--skip-build] [--portal-url URL] [--source-commit SHA]
  timds assets add FILE --publish [--root PATH] [--key LOGICAL_KEY] [--title TEXT] [--tags a,b] [--content-type TYPE] [--ffprobe-path PATH] [--portal-url URL] [--source-id UUID]
  timds assets publish [--root PATH] [--portal-url URL] [--source-id UUID]
  timds mcp read --draft NAME --system-id ID --portal-url URL [--root PATH]
  timds consumer register [--portal-url URL] [--repository OWNER/REPO] [--base-branch REF] [--delivery auto|approve] [--notify] [--surface PATH]... [--root PATH] [--json]
  timds consumer updates [LABEL] [--portal-url URL] [--consumer-id UUID] [--root PATH] [--json]
  timds consumer update --draft NAME [--portal-url URL] [--root PATH]
  timds consumer notes [--root PATH] [--app NAME] [--pull-request N] [--all] [--json] [--portal-url URL]
  timds consumer notes resolve ID [ID...] [--commit SHA] [--dismiss] [--root PATH] [--portal-url URL]

  login aliases auth login. Authentication uses TIMDS_ACCESS_TOKEN or the saved
  external login; --portal-url explicitly selects a host. systems lists
  accessible systems; start and join materialize a session. update shares
  edits; submit freezes a preview for operator review. Resolve edited file conflicts with --resolve PATH; keyed
  conflicts use --resolve 'PATH#KEY=mine' or 'PATH#KEY=theirs', repeated per
  conflict. publish and rollback require --yes outside an interactive terminal;
  review their --dry-run first. --skip-build/--skip-push apply to Git publication.
  site show --wait follows a commit, polling every five seconds for up to 30
  minutes by default. Hosted publish reports the site separately; use
  --wait-site to wait for its deployment. Hosted publish prints the publication
  id once the host accepts it; --no-wait returns then instead of waiting, and
  publication show reads that publication's state without changing anything.
  status gives the live site preview
  address, and diagnostics reads the session's dev output and last wake.
  Hosted init writes a source workspace; it does not create a hosted system.
  extract --publish uploads the derived layer, provenance and referenced assets;
  consumer bundles also get an immutable v/<version>/ prefix.
  consumer update --draft replaces only the ignored bundle, never the pin.
  agent manages a hosted design system's agents (list, create, delete) and
  reads and writes one agent's private log, chosen with --agent KEY (default
  main): status, log, notes, answers, charter, pause, resume and redaction.
  The host allows it to its administrators today. agent --help describes
  each command.
  stream manages the senders of a hosted design system's private event
  stream (mail and web posts from other tools) and reads it: senders, add,
  remove and log. The same administrators use it. stream --help describes
  each command.

  skills install is for a folder outside Design System, consumer and session
  workspaces. It installs the editing procedure and four designer skills, plus
  a system-specific hosted skill when --portal-url and --system-id are supplied,
  under .agents/skills, .claude/skills and .cursor/skills. Local digests live in
  .timds/skills.json; --global uses the home skill directories and
  $XDG_CONFIG_HOME/timds/skills.json (default ~/.config/timds/skills.json).
  Reruns refresh unmodified files and keep edits unless --force. Repository
  skills belong to init/upgrade at that repository's selected toolkit release.`;
}

/**
 * `timds upgrade` in every repository kind. Resolves to `{ result, report }`:
 * `result` is what the command has always returned, `report` the document
 * `--json` prints. The prose summary is printed only without `--json`; with
 * it, progress goes to stderr and stdout carries the report alone.
 */
async function runUpgradeCommand(root, options) {
  const consumerResult = await upgradeConsumerRepository(root, options);
  if (consumerResult) {
    return { result: consumerResult, report: { ok: true, command: "upgrade", repository: "consumer", selection: Boolean(options.version), requestedVersion: options.version ?? null, ...consumerResult } };
  }
  const designSystemRoot = resolveDesignSystemRoot(await findRepositoryRoot(root)).designSystemRoot;
  // A starter-based system from before starter levels is refused before any
  // selection, workspace load, install or write: it is regenerated, never upgraded.
  await requireStarterFloor(designSystemRoot);
  if (await readBinaryInstallation(designSystemRoot)) {
    const result = await upgradeBinaryRepository(root, options);
    return { result, report: await upgradeReport(result, { defaults: result.defaults, selection: Boolean(options.version), requestedVersion: options.version ?? null }) };
  }
  if (isBinaryRuntime()) await assertBinaryInstallation(designSystemRoot);
  if (options.version) {
    const workspace = await loadWorkspace(root);
    const previousVersion = await readInstalledToolkitVersion(workspace.designSystemRoot);
    const result = await upgradeToRelease(workspace, {version: options.version, ownRuntime: options.ownRuntime, force: options.force, json: Boolean(options.json)});
    if (!options.json) output(`Prepared TimDS ${result.version}; review dependency, lockfile, and managed-file changes before merging`);
    // The selected release's own CLI did the synchronization; its report
    // (when that release prints one) carries the managed-file, starter,
    // defaults, and designs facts, and the checks listed here all passed.
    const report = {
      ok: true,
      command: "upgrade",
      selection: true,
      requestedVersion: options.version,
      repoRoot: workspace.repoRoot,
      designSystemRoot: workspace.designSystemRoot,
      toolkit: { previous: previousVersion, selected: result.version, runtime: "npm" },
      runtimeDependencyOwnership: result.runtimeDependencyOwnership,
      checks: result.checks,
      upgrade: result.upgrade,
    };
    return { result, report };
  }
  const result = await upgradeRepository(root, { autoRelease: options.autoRelease, decideCustomized: terminalPlumbingPrompt(), dependencyPrs: options.dependencyPrs, force: options.force });
  const defaults = await syncDefaults(result);
  const designs = await readDesignCatalog(result.designSystemRoot);
  const concepts = await readConceptCatalog(result.designSystemRoot);
  if (!options.json) {
    output(`TimDS tooling upgraded for ${result.repoRoot}`);
    output(`Toolkit: ${result.previousVersion} -> ${result.package.version}`);
    if (defaults.changed.length) output(`Publishing defaults: ${defaults.changed.length} change(s) available. Run timds defaults to review, then timds defaults --apply.`);
    output(`Agent skill: ${result.skillDestination}`);
    if (result.releaseAutomationChanges.length) {
      output(`Managed automation: ${result.releaseAutomationChanges.length} files updated`);
      if (result.releaseAutomationChanges.includes(".github/workflows/timds-design-system.yml")) {
        output("The release workflow now requires the TIMDS_ACCESS_TOKEN repository secret (an unbound operator token); without it a main push fails before any version advance or publication.");
      }
    }
    if (result.starter) {
      output(result.starter.written.length ? `Starter: ${result.starter.written.length} file${result.starter.written.length === 1 ? "" : "s"} synced with the ${result.package.version} scaffold.` : "Starter: current.");
      for (const line of describeStarterSync(result.starter)) output(line);
      const replaceable = forceReplaceable(result.starter);
      if (replaceable.length) output(`Customized starter files were left alone (${replaceable.join(", ")}); upgrade never replaces them unasked. Run timds starter sync in a terminal to be asked about each, or timds starter sync --force ${replaceable.join(" ")} to replace them with the stock versions.`);
      for (const line of describeStarterStatus(result.starter.status)) output(line);
    }
    output(`Brand concepts: ${concepts.exists ? concepts.concepts.length : "not set up (timds concepts init)"}`);
    if (!designs.exists) {
      output(`Website designs: not set up. Run timds designs init to add ${DESIGNS_SOURCE_DIRECTORY}/ and its sample; see the Website designs section of AGENTS.md.`);
    }
  }
  return { result, report: await upgradeReport(result, { defaults, designs, concepts }) };
}

/**
 * `timds doctor`: the same facts as `{ result: workspace, report }`, the
 * report being what `--json` prints and the prose lines its rendering.
 */
async function runDoctorCommand(root, options) {
  const workspace = await loadWorkspace(root, {allowVersionMismatch: true, editing: true});
  const hosted = (await workspaceProvider(root))?.kind === "hosted";
  const branch = hosted ? null : await currentBranch(workspace.repoRoot);
  const toolkitSelected = await readInstalledToolkitVersion(workspace.designSystemRoot);
  const conceptCatalog = await readConceptCatalog(workspace.designSystemRoot);
  const designCatalog = await readDesignCatalog(workspace.designSystemRoot);
  const designPages = designCatalog.designs.reduce((sum, design) => sum + design.pages.length, 0);
  const starterRecord = await readStarterRecord(workspace.designSystemRoot);
  const starterSystem = await isStarterSystem(workspace.designSystemRoot);
  const derived = await readDerivedLayer(workspace.designSystemRoot, workspace.manifest, {parentRecord: workspace.parentRecord});
  const brand = summarizeBrandKit(derived.brand);
  const report = {
    ok: true,
    command: "doctor",
    repoRoot: workspace.repoRoot,
    designSystemRoot: workspace.designSystemRoot,
    layout: workspace.layout,
    system: { id: workspace.manifest.systemId, name: workspace.manifest.name, version: workspace.manifest.version },
    toolkit: { selected: toolkitSelected, running: runtimeIdentity.version, runtime: isBinaryRuntime() ? "binary" : "npm" },
    media: { assets: workspace.mediaCatalog.assets.length },
    concepts: { setUp: conceptCatalog.exists, concepts: conceptCatalog.concepts.length },
    designs: { setUp: designCatalog.exists, designs: designCatalog.designs.length, pages: designPages },
    // Below the floor doctor only reports (with belowFloor true): the system
    // still builds and stays editable until it is regenerated.
    starter: starterSystem
      ? { state: starterRecord ? "synced" : "unrecorded", version: starterRecord?.version ?? null, ...await starterStatus({ designSystemRoot: workspace.designSystemRoot, version: runtimeIdentity.version, record: starterRecord, parent: workspace.parentRecord }) }
      : { state: "not-starter" },
    video: { enabled: Boolean(workspace.manifest.video) },
    consumer: workspace.manifest.consumer
      ? { repository: workspace.manifest.consumer.repository, branch: workspace.manifest.consumer.branch, path: workspace.manifest.consumer.path }
      : null,
    hosted,
    branch: hosted ? null : branch || null,
    brand: { derived: brand, stale: Boolean(derived.stale) },
    bundle: workspace.manifest.bundle
      ? { configured: true, includePatterns: workspace.manifest.bundle.include.length, built: Boolean(derived.bundle), fileCount: derived.bundle?.fileCount ?? null, bytes: derived.bundle?.bytes ?? null }
      : { configured: false },
    contract: "valid",
  };
  if (!options.json) {
    output(`Repository: ${workspace.repoRoot}`);
    output(`Design system: ${workspace.designSystemRoot}`);
    output(`System: ${workspace.manifest.name} (${workspace.manifest.systemId})`);
    output(`Version: ${workspace.manifest.version ?? "none (timds.json declares no version; a host labels publications)"}`);
    output(`Toolkit selected: ${toolkitSelected}`);
    output(`Toolkit running: ${runtimeIdentity.version} (${isBinaryRuntime() ? "binary" : "npm"})`);
    output(`Media assets: ${workspace.mediaCatalog.assets.length}`);
    output(`Concepts: ${conceptCatalog.exists ? conceptCatalog.concepts.length : "not set up (timds concepts init)"}`);
    output(`Designs: ${designCatalog.exists ? `${designCatalog.designs.length} design${designCatalog.designs.length === 1 ? "" : "s"}, ${designPages} pages` : "not set up (timds designs init)"}`);
    output(`Starter: ${!starterSystem ? "not a starter system" : report.starter.belowFloor ? `below the floor: it predates starter levels and must be regenerated from the current starter (upgrade, starter sync, starter migrate and feed refuse it)` : `synced with ${starterRecord.version}; plumbing ${starterRecord.plumbing === "toolkit" ? "is the toolkit's (every upgrade brings it to stock)" : "is recorded (a customized file is kept until starter sync --force names it)"}; level ${report.starter.level} of ${report.starter.current}${report.starter.behind ? ` (${report.starter.behind} behind: timds starter status)` : ""}`}`);
    output(`Video: ${workspace.manifest.video ? "enabled" : "disabled"}`);
    if (workspace.manifest.consumer) {
      output(`Consumer: ${workspace.manifest.consumer.repository}@${workspace.manifest.consumer.branch}:${workspace.manifest.consumer.path}`);
    }
    output(hosted ? "Source history: hosted (no Git checkout required)" : `Branch: ${branch || "detached"}`);
    output(describeBrandKit(brand) + (derived.stale ? " — stale, run timds check" : ""));
    output(workspace.manifest.bundle
      ? `${describeBundle(derived.bundle)}${derived.bundle ? "" : " — not built yet; run timds check"} (${workspace.manifest.bundle.include.length} include pattern${workspace.manifest.bundle.include.length === 1 ? "" : "s"})`
      : describeBundle(null));
    output("Contract: valid");
  }
  return { result: workspace, report };
}

export async function runCli(argv) {
  const [command = "help", ...rest] = argv;
  if (["--version", "-v", "version"].includes(command)) { output(runtimeIdentity.version); return runtimeIdentity; }
  if (command === "run") {
    if (rest.length === 1 && ["--help", "-h"].includes(rest[0])) {
      output("Usage: timds-cli run [NODE_OPTIONS...] FILE [ARGS...]\nRuns JavaScript with the selected runtime. Options after FILE belong to the script.");
      return;
    }
    if (!rest.length) throw new Error("Usage: timds-cli run FILE [ARGS...] (Node options are supported before FILE)");
    await assertBinaryInstallation(resolveDesignSystemRoot(await findRepositoryRoot()).designSystemRoot);
    const result = await execute(javascriptCommand(rest), { env: runtimeEnvironment(), cwd: process.cwd(), allowFailure: true });
    process.exitCode = result.code;
    return result;
  }
  if (command === 'login') return runCli(['auth', 'login', ...rest]);
  if (command === "publication") {
    if (["help", "--help", "-h"].includes(rest[0])) return output(`Usage:\n${PUBLICATION_USAGE}`);
    const { values, positionals } = parseArgs({ args: rest.slice(1), allowPositionals: true, options: {
      "portal-url": { type: "string" }, root: { type: "string" }, "credentials-path": { type: "string" }, token: { type: "string" },
      json: { type: "boolean" }, help: { type: "boolean", short: "h" },
    } });
    if (values.help) return output(`Usage:\n${PUBLICATION_USAGE}`);
    if (rest[0] !== "show" || positionals.length !== 1) throw new Error(`Usage:\n${PUBLICATION_USAGE}`);
    const result = await runHostedCommand("publication-show", {
      root: values.root, publicationId: positionals[0], portalUrl: values["portal-url"], credentialsPath: values["credentials-path"], token: values.token,
    });
    if (values.json) output(JSON.stringify(result, null, 2));
    else for (const line of describePublication(result)) output(line);
    return result;
  }
  if (command === "site") {
    if (["show", "retry"].includes(rest[0])) {
      const args = rest.slice(1);
      const { values } = parseArgs({ args, options: {
        "source-id": { type: "string" }, "portal-url": { type: "string" }, root: { type: "string" },
        "credentials-path": { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
        ...(rest[0] === "show" ? { wait: { type: "boolean" }, commit: { type: "string" }, "timeout-seconds": { type: "string" } } : {}),
      } });
      if (values.help) return output(`Usage:\n${SITE_USAGE}`);
      if ((values.commit !== undefined || values["timeout-seconds"] !== undefined) && !values.wait) {
        throw new Error("--commit and --timeout-seconds require --wait.");
      }
      if (values.commit !== undefined && !siteCommit.test(values.commit)) throw new Error("--commit requires a full Git commit SHA.");
      const result = await runHostedCommand(`site-${rest[0]}`, {
        root: values.root, sourceId: values["source-id"], portalUrl: values["portal-url"],
        credentialsPath: values["credentials-path"], waitSite: values.wait, siteCommit: values.commit,
        siteTimeoutMs: siteTimeoutMs(values["timeout-seconds"]),
      });
      if (values.json) output(JSON.stringify(result, null, 2));
      else for (const line of describeSite(result)) output(line);
      if (values.wait && result.siteDeployment.status !== "ready") throw new Error(terminalText(result.siteDeployment.error));
      return result;
    }
    const { runSiteSecrets } = await import("./site-secrets.mjs");
    return runSiteSecrets(rest[0] === "help" ? [] : rest, { output });
  }
  if (command === "agent") {
    // The system agent group owns its flags (see hosted-agent.mjs).
    return runSystemAgentCli(rest, { output });
  }
  if (command === "stream") {
    // The system event stream group owns its flags (see hosted-stream.mjs).
    return runSystemStreamCli(rest, { output });
  }
  if (command === "consumer") {
    // Consumer subcommands own their flags (see consumer.mjs).
    const { runConsumerCli } = await import("./consumer.mjs");
    return runConsumerCli(rest, { output });
  }
  const { options, positional } = parseArguments(rest);
  // `video --help` belongs to the video command, which prints its own help.
  if ((options.help && command !== "video") || ["help", "--help", "-h"].includes(command)) {
    output(helpText());
    return;
  }
  const root = options.root || process.cwd();
  if (command === "shoot") {
    if (positional.length !== 1 || !options.systemId) throw new Error(`Usage: ${shootUsage}`);
    if (isBinaryRuntime()) throw new Error('Local shoot currently requires the npm CLI. Create and commit the offshoot with npm run timds -- shoot, then explicitly select binary execution with timds-cli installation adopt --binary --apply.');
    const source = await loadOffshootSource(positional[0], options, {decoded: true});
    const result = await shootOffshoot({destination: options.root || path.resolve(options.systemId.split('/').at(-1)), source, mode: options.mode || 'full', systemId: options.systemId, name: options.name, check: async destination => {
      const workspace = await loadWorkspace(destination);
      if ((options.mode || 'full') === 'full' && !await isStockWorkspace(destination, workspace.manifest)) {
        if (options.install && workspace.manifest.workspace.install) await runWorkspaceCommand(workspace, 'install');
        else {
          const pkg = await readJsonObject(path.join(destination, 'package.json'), 'package.json');
          if (Object.keys({...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies}).length) {
            if (!existsSync(path.join(destination, 'package-lock.json'))) throw new Error("The parent's custom build toolchain requires an exact package-lock.json; commit it in the parent before shooting the offshoot, or use --install with a reviewed workspace.install command.");
            output(`Installing the full offshoot build toolchain from its exact lockfile${options.install ? '' : ' with lifecycle scripts disabled'}.`);
            await execute(['npm', 'ci', ...(options.install ? [] : ['--ignore-scripts'])], {cwd: destination, env: {...process.env, npm_config_audit: 'false', npm_config_fund: 'false'}});
          }
        }
      }
      return checkWorkspace(destination);
    }});
    if (options.json) output(JSON.stringify(result, null, 2));
    else {
      output(`Created ${result.parent.mode} offshoot at ${result.designSystemRoot} from ${result.parent.systemId}: ${result.parent.version}. Review and commit the source; creation does not publish it.`);
      // Site guidance of the parent's that was kept (edited, or with no record); --json carries it as siteGuidance.
      for (const note of result.siteGuidance?.notes || []) output(note);
    }
    return result;
  }
  if (command === "feed") {
    if (positional.length || options.force) throw new Error(`Usage: ${feedUsage}\nFeed carries no code: it never writes plumbing, so there is nothing to --force`);
    if (options.sourceFile && ['from', 'version', 'ref', 'sourceId', 'portalUrl'].some(name => options[name] !== undefined)) throw new Error(`Usage: ${feedUsage}\n--source-file reads a published source export and cannot be combined with --from, --version, --ref, --source-id or --portal-url`);
    if (options.baselineFile && !options.sourceFile) throw new Error(`Usage: ${feedUsage}\n--baseline-file requires --source-file`);
    const feed = async () => {
      // Feed refuses a child below the starter floor before anything else,
      // and loads the workspace read-only (no aggregate regeneration) until
      // feedOffshoot has also checked the parent's release; its own writes,
      // and the check that regenerates the aggregates, come only after that.
      await preflightStarterFloor(root, { what: 'This offshoot' });
      const workspace = await loadWorkspace(root, { editing: true });
      const parent = workspace.parentRecord;
      if (!parent) throw Object.assign(new Error('This system has no parent to feed'), {failureCode: 'not_offshoot'});
      // A record shot before stock hashes needs the release it names to adopt
      // them; one with `files`, even empty, never reads a baseline.
      const needsBaseline = !Object.hasOwn(parent, 'files');
      let source, baseline = null;
      if (options.sourceFile) {
        source = await readOffshootSourceFile(options.sourceFile);
        if (needsBaseline && options.baselineFile) baseline = await readOffshootSourceFile(options.baselineFile, '--baseline-file');
      } else {
        const sourceOptions = {...options, local: Boolean(options.from), sourceId: options.sourceId || parent.sourceId, portalUrl: options.portalUrl || workspace.manifest.provider?.url};
        source = await loadOffshootSource(options.from || parent.systemId, sourceOptions, {decoded: true});
        if (needsBaseline) {
          baseline = await loadOffshootSource(options.from || parent.systemId, {...sourceOptions, version: parent.version, ...(options.from ? {ref: parent.commit} : {})}, {decoded: true});
          if (baseline.parent?.commit !== parent.commit) throw new Error(`The parent's ${parent.version} release is now at ${baseline.parent?.commit}, not the commit .timds/parent.json records (${parent.commit}); feed cannot adopt stock hashes from a moved release`);
        }
      }
      return feedOffshoot({designSystemRoot: workspace.designSystemRoot, source, baseline, check: () => checkWorkspace(root).catch((caught) => { throw Object.assign(caught, {failureCode: caught?.failureCode ?? 'check_failed'}); }), hostedRunner: process.env.TIMDS_HOSTED_RUNNER === '1'});
    };
    // With --json, stdout is exactly one report (or { ok: false, error }) and the
    // check's progress goes to stderr, so a host records it without parsing prose.
    if (options.json) return runJsonCommand(async () => { const result = await feed(); return {result, report: result}; }, {fallbackCode: 'feed_failed'});
    const result = await feed();
    for (const line of describeFeed(result)) output(line);
    output(result.written.length ? 'Review and commit the feed.' : 'The parent feed is current.');
    return result;
  }
  if (command === "sever") {
    if (positional.length) throw new Error('Usage: timds sever [--root PATH] [--yes]');
    const workspace = await loadWorkspace(root);
    const parent = workspace.parentRecord;
    if (!parent) throw new Error('This system has no parent to sever');
    let confirmed = Boolean(options.yes);
    if (!confirmed && process.stdin.isTTY && process.stdout.isTTY && !outputContext.getStore()) {
      const {createInterface} = await import('node:readline/promises');
      const prompt = createInterface({input: process.stdin, output: process.stdout});
      try { confirmed = (await prompt.question(`Permanently sever the feed from ${parent.systemId}? Type sever to confirm: `)).trim() === 'sever'; }
      finally { prompt.close(); }
    }
    const result = await severOffshoot(workspace.designSystemRoot, {confirmed});
    if (options.json) output(JSON.stringify(result, null, 2));
    else output(`Severed ${parent.systemId}; this is now an independent system. Review and commit the removed parent record.${workspace.manifest.provider?.kind === 'hosted' ? ' The host catalog must also be severed before publication; that host operation is not available yet.' : ''}`);
    return result;
  }
  if (command === "installation") return runInstallationCommand(root, positional, options);
  if (command === "artifact" && positional[0] === "publish") return publishArtifactRef(await loadWorkspace(root));
  if (["start", "pull", "update", "status", "history", "diagnostics", "sessions", "join", "claim", "active-work", "whoami", "systems", "principals", "draft", "rollback"].includes(command)) {
    if (!["start", "join", "whoami", "systems", "principals"].includes(command)) {
      const candidate = resolveDesignSystemRoot(await findRepositoryRoot(root)).designSystemRoot;
      if (existsSync(path.join(candidate, "timds.json"))) await assertBinaryInstallation(candidate);
    }
    if (command === "sessions" && (positional[0] !== "close" || positional.length !== 1)) throw new Error("Usage: timds sessions close [--root PATH]");
    if (command === "diagnostics" && positional.length) throw new Error("Usage: timds diagnostics [--root PATH] [--portal-url URL] [--json]");
    const operation = command === "sessions" ? "close" : command === "draft" ? `draft-${positional[0]}` : command;
    if (command === "draft" && !["create", "list", "close"].includes(positional[0])) throw new Error("Usage: timds draft create NAME --from main|VERSION | draft list | draft close NAME");
    // A pasted Studio link is a whole invitation: sign in to its host if this
    // machine has not, and attach in a new folder rather than the current one.
    const invitation = command === "join" ? sessionReference(positional[0]) : {};
    const invitedHost = invitation.portalUrl && (options.portalUrl || invitation.portalUrl);
    if (invitedHost && !await resolveAccessToken(invitedHost, options)) await runCli(["auth", "login", "--portal-url", invitedHost, ...(options.credentialsPath ? ["--credentials-path", options.credentialsPath] : []), ...(options.noBrowser ? ["--no-browser"] : [])]);
    const joinRoot = invitedHost && !options.root && !options.principalId ? path.resolve(`session-${String(invitation.sessionId).slice(0, 8)}`) : root;
    if (!options.json && ["start", "join"].includes(operation)) output(`TimDS ${operation}: fetching workspace${invitedHost ? ` from ${invitedHost}` : ""}...`);
    const result = await runHostedCommand(operation, { ...options, root: command === "start" && !options.root ? path.resolve(String(positional[0] || "").split("/").at(-1) || ".") : command === "join" ? joinRoot : root, systemId: command === "start" ? positional[0] : options.systemId, version: command === "rollback" ? positional[0] : options.version, sessionId: command === "join" ? positional[0] : undefined, name: command === "draft" ? positional[1] : undefined, note: options.note || options.message });
    // The session this folder holds: say where its work is looked at, the
    // local preview first, instead of a bare address of the hosted copy.
    const sessionRoot = ["start", "join", "pull", "update", "status", "claim"].includes(operation) && !options.principalId && result.session?.id
      ? await findHostedRoot(command === "start" ? path.resolve(options.root || String(positional[0] || "").split("/").at(-1) || ".") : command === "join" ? joinRoot : root).catch(() => null) : null;
    const preview = sessionRoot && existsSync(path.join(sessionRoot, ".timds", "session.json"))
      ? await workspacePreview(sessionRoot, { liveUrl: result.session.liveUrl || null }).catch(() => null) : null;
    if (options.json) output(JSON.stringify(preview ? { ...result, preview } : result, null, 2));
    else if (result.conflicts?.length) output(`Conflicts: ${result.conflicts.map(value => typeof value === "string" ? value : `${value.path}${value.key ? `#${value.key}` : ""}`).join(", ")}. Local files were preserved; edit each file, then run timds update --resolve PATH (repeat per conflict).`);
    else if (operation === "whoami") output(`${result.portal}: signed in as ${result.principal.name || result.principal.id} (${result.principal.type}) ${result.principal.id}`);
    else if (operation === "systems") {
      const stages = { concept: "Concept", "design-system": "Design system" };
      for (const system of result.systems || []) {
        const stage = Object.hasOwn(stages, system.stage) ? stages[system.stage] : "Stage unavailable";
        output(`${system.systemId}  ${system.name}  [${stage}]`);
      }
      if (!result.systems?.length) output(`No design systems are shared with you on ${result.portal}. Ask the host administrator for access.`);
    }
    else if (operation === "principals") { for (const principal of result.principals || []) output(`${principal.id}  ${principal.type}  ${principal.name}`); if (!result.principals?.length) output("No principals can be invited into this design system."); }
    else if (operation === "diagnostics") { for (const line of describeSessionDiagnostics(result)) output(line); }
    else { output(`TimDS ${operation}: ${result.session?.status || "complete"}${result.session?.id ? ` (${result.session.id})` : ""}`); if (["history", "status", "active-work", "claim", "draft-list", "rollback"].includes(operation)) output(JSON.stringify(result, null, 2)); if (preview) { for (const line of previewLines(preview, { cli: cliName(), started: !["start", "join"].includes(operation) })) output(line); } else if (result.session?.liveUrl) output(`Live: ${result.session.liveUrl}`); }
    if (!options.json && result.sitePreviewUrl) output(`Site preview: ${result.sitePreviewUrl}`);
    if (!options.json && command === "start") {
      output(`Workspace: ${path.resolve(options.root || String(positional[0]).split("/").at(-1))}`);
      output(isBinaryRuntime() ? "Next: cd into the workspace, run timds-cli installation adopt --binary (then --apply), and timds-cli dev." : "Next: cd into the workspace, run npm ci (or npm install if there is no lockfile), then timds dev.");
      output('After editing: timds check, then timds submit --note "Describe the change".');
    }
    if (!options.json && command === "join" && !result.conflicts?.length) {
      if (options.principalId) output(`Invited ${options.principalId}. They attach with: timds join ${invitation.sessionId} --root ./NEW-FOLDER`);
      else {
        output(`Workspace: ${path.resolve(joinRoot)}`);
        output(isBinaryRuntime() ? "Next: inspect timds-cli doctor; adopt binary execution explicitly if this source still selects npm." : "Next: run npm ci (or npm install if there is no lockfile) in the workspace, then timds dev.");
        output('After editing: timds check, then timds update --note "Describe the change" to share it with the session.');
      }
    }
    // Installed skills are static files; say so once they are behind the CLI.
    if (!options.json) { const stale = await staleSkillsNotice({ root }); if (stale) output(stale); }
    return result;
  }
  if (command === "skills") {
    if (positional[0] !== "install" || positional.length !== 1) throw new Error(SKILLS_HELP);
    if (options.global && options.root) throw new Error(`--global installs under the home folder; drop --root\n${SKILLS_HELP}`);
    return installSkills({ root, global: Boolean(options.global), force: Boolean(options.force), portalUrl: options.portalUrl ?? null, systemId: options.systemId ?? null, systemName: options.systemName ?? null, studioUrl: options.studioUrl ?? null, output });
  }
  if (command === "video") {
    const [videoCommand = "help", videoArgument = "", videoExtra = ""] = positional;
    if (options.help || ["help", "--help", "-h"].includes(videoCommand)) {
      output(VIDEO_HELP);
      return;
    }
    const workspace = await loadWorkspace(root);
    if (videoCommand === "init") {
      const result = await initializeVideoWorkspace(workspace, { force: options.force });
      output(`TimDS video contract initialized: ${result.contract}`);
      output(`Video asset catalog: ${result.assets}`);
      output(`Agent skill: ${result.skillDestination}`);
      if (result.starterLogo) output(`Starter logo: ${result.starterLogo} (replace it with the client's logo before publication)`);
      return result;
    }
    if (videoCommand === "components") {
      if (videoArgument === "migrate" && !videoExtra) {
        const result = await migrateVideoComponents(await loadWorkspace(root), {apply: options.apply});
        output(JSON.stringify(result, null, 2));
        if (options.apply && result.status === "review") throw new Error("Component migration requires review; no files were changed");
        return result;
      }
      if (videoArgument !== "init" || videoExtra) throw new Error("Usage: timds video components init [--root PATH] [--force] | migrate [--apply]");
      const result = await initializeVideoComponents(workspace, { force: options.force });
      output(`TimDS default video components copied for client ownership: ${result.components}`);
      return result;
    }
    if (videoCommand === "doctor" || videoCommand === "check") {
      const result = await checkVideoWorkspace(workspace, { slug: videoArgument || undefined });
      output(`TimDS video check passed: ${result.productionCount} production${result.productionCount === 1 ? "" : "s"}.`);
      for (const warning of result.warnings) output(`Warning: ${warning}`);
      return result;
    }
    if (videoCommand === "lab") {
      if (options.serve) {
        const { serveVideoLab } = await import("./video-lab-server.mjs");
        return serveVideoLab(workspace, { port: options.port || undefined, python: options.python, voice: options.voice, log: output });
      }
      return runVideoLab(workspace, videoArgument || undefined, { list: Boolean(options.list), plan: Boolean(options.plan), prepare: Boolean(options.prepare), render: Boolean(options.render), silent: Boolean(options.silent), voice: options.voice, python: options.python, log: output });
    }
    if (!videoArgument) throw new Error(`video ${videoCommand} requires a production slug`);
    if (videoCommand === "publishing") {
      const result = await exportVideoPublishing(workspace, videoArgument, options);
      output(`Publishing copy: ${result.outputRoot}`);
      return result;
    }
    if (videoCommand === "prepare") {
      const result = await prepareVideoWorkspace(workspace, videoArgument);
      output(`Prepared TimDS video ${videoArgument}: ${result.projectPath}`);
      return result;
    }
    if (videoCommand === "voiceover") {
      const result = await voiceoverVideoWorkspace(workspace, videoArgument, options);
      output(`Voiceover ready: ${result.outputRoot}`);
      return result;
    }
    if (videoCommand === "studio") return runVideoStudio(workspace, videoArgument);
    if (videoCommand === "render") {
      const result = await renderVideoWorkspace(workspace, videoArgument, options);
      output(`Review package: ${result.outputRoot}`);
      return result;
    }
    throw new Error(`Unknown video command ${videoCommand}`);
  }
  if (command === "starter") {
    const [starterCommand = "sync", ...forced] = positional;
    if (starterCommand === "status") {
      if (forced.length) throw new Error("Usage: timds starter status [--root PATH] [--json]");
      const task = async () => { const status = await starterWorkspaceStatus(root); return { result: status, report: status }; };
      if (options.json) return runJsonCommand(task, { fallbackCode: "starter_status_failed" });
      const { result } = await task();
      for (const line of describeStarterStatus(result)) output(line);
      return result;
    }
    if (starterCommand === "migrate") {
      const decisions = stepDecisions(rest);
      const stray = forced.filter((value) => ![...decisions.accept, ...decisions.decline].includes(value));
      if (stray.length || options.force) throw new Error("Usage: timds starter migrate [--accept ID...] [--decline ID...] [--root PATH] [--json]");
      const task = async () => {
        const result = await migrateStarterWorkspace(root, decisions);
        return { result, report: { ok: true, command: "starter migrate", accepted: decisions.accept, declined: decisions.decline, levels: result.levels, written: result.written, check: summarizeCheck(result.check), starter: result.status } };
      };
      if (options.json) return runJsonCommand(task, { fallbackCode: "starter_migrate_failed" });
      const { result } = await task();
      output(`Starter migrated: level ${result.levels.previous} -> ${result.levels.level} of ${result.status.current}.`);
      for (const step of result.levels.steps) {
        output(`  ${step.outcome.padEnd(14)}  ${step.step}${step.kept?.length ? `  (kept ${step.kept.map((kept) => kept.field).join(", ")}: this system's own)` : ""}`);
      }
      if (result.levels.stopped?.reason === "visible") output(`Stopped at ${result.levels.stopped.step}: it changes what visitors see. Rerun with --accept ${result.levels.stopped.step}${describeStarterSteps().steps.find((step) => step.id === result.levels.stopped.step)?.declinable ? ` or --decline ${result.levels.stopped.step}` : ""}.`);
      for (const line of describeStarterStatus(result.status).slice(1)) output(line);
      output(result.written.length || result.recordWritten ? `Record: ${path.relative(result.designSystemRoot, result.record)}. Review the diff, then commit.` : "Nothing to change.");
      return result;
    }
    const usage = "Usage: timds starter sync [--root PATH] [--force PATH...] (--force names each customized stock script or stylesheet to replace) | timds starter migrate [--accept ID...] [--decline ID...] [--json] | timds starter status [--json]";
    if (starterCommand !== "sync" || (forced.length && !options.force) || (options.force && !forced.length)) throw new Error(usage);
    const result = await syncStarterWorkspace(root, { decideCustomized: forced.length ? null : terminalPlumbingPrompt(), force: forced });
    output(`${result.adopted ? "Starter adopted" : "Starter synced"}: ${result.designSystemRoot}`);
    for (const line of describeStarterSync(result)) output(line);
    const replaceable = forceReplaceable(result);
    if (replaceable.length) {
      const asked = result.files.some((file) => file.note === "kept at the prompt");
      output(asked
        ? `Kept as you chose: ${replaceable.join(", ")}. Rerun timds starter sync to be asked again, or timds starter sync --force ${replaceable.join(" ")} to replace them without asking.`
        : `Customized files were left alone (${replaceable.join(", ")}); run this in a terminal to be asked about each, or timds starter sync --force ${replaceable.join(" ")} to replace them with the stock versions.`);
    }
    output(result.written.length || result.recordWritten
      ? `Record: ${path.relative(result.designSystemRoot, result.record)}. Review the diff, then commit; every timds upgrade keeps this starter current from now on.`
      : "Nothing to change; this starter is current.");
    return result;
  }
  if (command === "concepts") {
    const [action, input] = positional;
    const init = action === "init" && positional.length === 1 && !options.id;
    if (!init && !(action === "add" && positional.length === 2)) throw new Error("Usage: timds concepts init | concepts add PATH [--id ID]");
    const source = init ? path.join(packageRoot, "templates/starter/src/concepts/sample") : path.resolve(input);
    const destination = await addConcept(root, source, options.id ?? path.basename(source));
    output(`Brand concept added: ${destination}`);
    return { destination };
  }
  if (command === "designs") {
    const [designsCommand = "init"] = positional;
    if (designsCommand !== "init") throw new Error("Usage: timds designs init [--root PATH] [--force]");
    const result = await initializeDesigns(root, { force: options.force });
    output(`Website designs initialized: ${result.destination}`);
    if (result.stylesheet === "appended") output("Appended the starter's site layout block to src/styles/system.css; review it with the diff.");
    if (result.missingClasses.length) {
      output(`The sample design uses classes this system's stylesheets do not declare: ${result.missingClasses.join(", ")}. Add them to src/styles/system.css or edit the sample before timds check.`);
    }
    output("Next: read the Website designs section of AGENTS.md, run timds check, and open /designs/ in the preview.");
    return result;
  }
  if (command === "mcp") {
    const [mcpCommand = "edit"] = positional;
    if (mcpCommand === "read") {
      const { runDesignSystemReadMcp } = await import("./mcp-read.mjs");
      return runDesignSystemReadMcp({ root, published: options.published || null, draft: options.draft, systemId: options.systemId, portalUrl: options.portalUrl });
    }
    if (mcpCommand !== "edit") throw new Error(`Unknown mcp command ${mcpCommand}`);
    const { runDesignSystemMcp } = await import("./mcp.mjs");
    return runDesignSystemMcp({ root });
  }
  if (command === "auth") {
    const [authCommand = "status"] = positional;
    const provider = !options.portalUrl && await workspaceProvider(root);
    const portalUrl = options.portalUrl || (provider?.kind === "hosted" && provider.url) || process.env.TIMDS_PORTAL_URL || await savedPortalUrl(options) || "https://timds.com";
    if (authCommand === "login") {
      if (options.token) {
        const result = await saveAccessToken(portalUrl, options.token, options);
        output(`TimDS access token saved for ${result.portal}.`);
        return result;
      }
      if (options.oauth && options.device) throw new Error("Choose --oauth or --device, not both");
      if (!options.force && await resolveAccessToken(portalUrl, options)) {
        const portal = new URL(portalUrl).origin;
        await selectSavedPortal(portal, options);
        output(`Already signed in to ${portal}. Use --force to sign in again.`);
        return { portal, signedIn: true, reused: true };
      }
      const controller = new AbortController();
      const cancel = () => controller.abort();
      process.once("SIGINT", cancel); process.once("SIGTERM", cancel);
      try {
        const result = await loginWithHost(portalUrl, {
          ...options, signal: controller.signal, flow: options.oauth ? "oauth" : options.device ? "device" : "auto",
          scopes: options.scope?.split(/\s+/).filter(Boolean),
          timeoutMs: options.timeoutSeconds === undefined ? undefined : Number(options.timeoutSeconds) * 1000,
          openBrowser: !options.noBrowser && !options.noOpen && Boolean(process.stdin.isTTY),
          onAuthorization(authorization) {
            output(`Open ${authorization.verificationUrl}`);
            if (authorization.userCode) output(`Enter code: ${authorization.userCode}`);
            output("Waiting for you to authorize this device...");
          },
        });
        output(`TimDS authorization saved for ${result.portal}.`);
        return result;
      } finally { process.removeListener("SIGINT", cancel); process.removeListener("SIGTERM", cancel); }
    }
    if (authCommand === "status") {
      const credentials = await readCredentials(options);
      const portal = new URL(portalUrl).origin;
      const signedIn = Boolean(credentials.portals[portal]?.accessToken || options.token || process.env.TIMDS_ACCESS_TOKEN);
      output(`${portal}: ${signedIn ? "signed in" : "not signed in"}`);
      return { portal, signedIn };
    }
    if (authCommand === "logout") {
      const result = await removeAccessToken(portalUrl, options);
      output(`${result.portal}: ${result.removed ? "signed out" : "no saved authorization"}`);
      return result;
    }
    throw new Error(`Unknown auth command ${authCommand}`);
  }
  if (command === "init") {
    const initialize = () => initializeRepository(root, {
      consumerBranch: options.consumerBranch,
      consumerPath: options.consumerPath,
      consumerRepository: options.consumerRepository,
      name: options.name,
      systemId: options.systemId,
      description: options.description,
      force: options.force,
      standalone: options.standalone,
      provider: options.provider,
      portalUrl: options.portalUrl,
      starter: options.starter,
    });
    const result = options.json
      ? await runWithOutputSink((line) => process.stderr.write(`${line}\n`), initialize)
      : await initialize();
    if (options.json) { output(JSON.stringify(result)); return result; }
    output(`TimDS tooling installed for ${result.repoRoot}`);
    output(`Design system: ${result.designSystemRoot}`);
    output(`Agent skill: ${result.skillDestination}`);
    output(`Toolkit: ${result.package.name}@${result.package.version}`);
    if (result.consumer) {
      output(`Consumer: ${result.consumer.repository}@${result.consumer.branch}:${result.consumer.path}`);
      output("Configure TIMDS_CONSUMER_TOKEN in the Design System repository before releasing.");
    }
    if (result.created.length) output(`Created ${result.created.length} contract files.`);
    if (result.initializedArtifact) {
      output(`Starter artifact: ${result.initializedArtifact.fileCount} files, ${result.initializedArtifact.totalBytes} bytes.`);
    }
    output(isBinaryRuntime() ? "Ready: timds-cli check, timds-cli dev. Commit the exact installation record with your source." : options.provider === "hosted" ? "Run npm install to create the lockfile; the portal owns source and publication." : "Run npm install to create the lockfile, then git add --all and commit the validated contract.");
    return result;
  }
  if (command === "defaults") {
    const workspace = await loadWorkspace(root);
    const apply = Boolean(options.apply && !options.dryRun);
    if (apply) {
      const branch = await currentBranch(workspace.repoRoot);
      if (!branch || ["main", "master", await defaultBranch(workspace.repoRoot)].includes(branch)) {
        throw new Error("Apply defaults on a feature branch, then review the diff in a pull request");
      }
    }
    const result = await syncDefaults(workspace, { apply });
    output(result.enabled ? `TimDS defaults: ${result.changed.length} change(s)${result.applied ? " applied" : " available"}.` : "No video defaults apply to this Design System.");
    for (const field of result.changed) output(`  ${field}`);
    for (const field of result.preserved) output(`Preserved local override: ${field}`);
    if (result.changed.length && !result.applied) output("Run timds defaults --apply on a feature branch, review the diff, then run timds check.");
    return result;
  }
  if (command === "upgrade") {
    if (options.json) return runJsonCommand(() => runUpgradeCommand(root, options), { fallbackCode: "upgrade_failed" });
    return (await runUpgradeCommand(root, options)).result;
  }
  if (command === "dependencies") {
    if (positional[0] !== "check") throw new Error("Usage: timds dependencies check [--root PATH]");
    const result = await checkRuntimeDependencies(await loadWorkspace(root));
    output(`TimDS ${result.toolkit}: one consistent React/Remotion dependency graph`);
    return result;
  }
  if (command === "doctor") {
    if (options.json) return runJsonCommand(() => runDoctorCommand(root, options), { fallbackCode: "doctor_failed" });
    return (await runDoctorCommand(root, options)).result;
  }
  if (command === "themes") {
    if (positional.length) throw new Error("Usage: timds themes [--root PATH] [--out DIR]");
    const workspace = await loadWorkspace(root);
    const { buildWebsiteThemes } = await import("./viewer.mjs");
    const themes = await buildWebsiteThemes(workspace.designSystemRoot);
    const directory = path.resolve(options.out || "themes");
    await fs.mkdir(directory, { recursive: true });
    for (const theme of themes) {
      const file = path.join(directory, theme.filename);
      await fs.writeFile(file, theme.bytes);
      output(`${file} (${theme.bytes.length} bytes, ${theme.files} files)`);
    }
    return themes;
  }
  if (command === "brand") {
    const workspace = await loadWorkspace(root);
    const derived = await readDerivedLayer(workspace.designSystemRoot, workspace.manifest, {parentRecord: workspace.parentRecord});
    if (options.json) {
      output(JSON.stringify({ brand: derived.brand, stale: derived.stale }, null, 2));
      return derived;
    }
    for (const line of brandReport(workspace, derived)) output(line);
    return derived;
  }
  if (command === "check") {
    const result = await checkWorkspace(root, {
      requireCleanDist: options.requireCleanDist,
      skipBuild: options.skipBuild,
    });
    output(`TimDS check passed: ${result.artifact.fileCount} files, ${result.artifact.totalBytes} bytes, entry ${result.artifact.entryPath}`);
    if (result.designs?.enabled) {
      output(`Website designs: ${result.designs.designCount} design${result.designs.designCount === 1 ? "" : "s"}, ${result.designs.pageCount} page${result.designs.pageCount === 1 ? "" : "s"}, ${result.designs.stateCount} state${result.designs.stateCount === 1 ? "" : "s"}, ${result.designs.journeyCount} journey${result.designs.journeyCount === 1 ? "" : "s"}`);
      for (const warning of result.designs.warnings ?? []) output(`Warning: ${warning}`);
    }
    if (result.concepts?.document) {
      output(`Brand concepts: ${result.concepts.document.count} (${result.concepts.document.approved ?? "none approved"})`);
      for (const warning of result.concepts.warnings) output(`Warning: ${warning}`);
    }
    if (result.bundle?.enabled) output(describeBundle(result.bundle.document));
    if (result.changelog?.written?.length) {
      const { releaseCount, entryCount, unreleasedCount } = result.changelog;
      output(`Changelog: ${releaseCount} release${releaseCount === 1 ? "" : "s"}, ${entryCount} note${entryCount === 1 ? "" : "s"}${unreleasedCount ? `, ${unreleasedCount} unreleased` : ""}`);
    }
    if (result.machine?.enabled) {
      output(machineSummary(result.machine));
      for (const warning of result.machine.warnings ?? []) output(`Warning: ${warning}`);
    }
    for (const warning of result.video?.warnings ?? []) output(`Warning: ${warning}`);
    if (result.video) output(`Video contract: ${result.video.productionCount} production${result.video.productionCount === 1 ? "" : "s"}`);
    // Name the pages this workspace changed on the preview that shows them.
    const preview = await workspacePreview(result.designSystemRoot, { manifest: result.manifest }).catch(() => null);
    if (preview && (preview.local || preview.routes.length)) for (const line of previewLines(preview, { cli: cliName() })) output(line);
    return result;
  }
  if (command === "publish") {
    if (options.timeoutSeconds !== undefined && !options.waitSite) throw new Error("--timeout-seconds requires --wait-site for publication.");
    if (options.waitSite && options.dryRun) throw new Error("--wait-site requires a publication; drop --dry-run.");
    if (options.noWait && options.waitSite) throw new Error("--no-wait returns before the site deploys; drop --wait-site or --no-wait.");
    if (options.noWait && options.dryRun) throw new Error("--no-wait requires a publication; drop --dry-run.");
    const hosted = options.submission || (await workspaceProvider(root))?.kind === 'hosted';
    if (options.kitApprovalId !== undefined && !hosted) throw new Error('--kit-approval-id requires a hosted publication.');
    if (hosted) {
      const result = await runHostedCommand('publish', { ...options, root, reportSite: true, siteTimeoutMs: siteTimeoutMs(options.timeoutSeconds),
        onAccepted: publication => {
          const line = terminalText(`Publication ${publication.id}: ${publication.status ?? "accepted"} (submission ${publication.submissionId})`) + `\nCheck: ${publication.checkCommand}\n`;
          if (options.json) process.stderr.write(line); else output(line.trimEnd());
        },
        onPublished: options.json ? undefined : publication => output(`Published: ${publication.result?.publicRoot || publication.id}`),
        onSummary: summary => {
          const line = `Submission ${summary.submissionId}: ${summary.systemId} ${summary.version}\nPreview: ${summary.previewUrl || 'not available'}\nChanges: ${typeof summary.diffSummary === 'string' ? summary.diffSummary : JSON.stringify(summary.diffSummary || [])}\n`;
          if (options.json) process.stderr.write(line); else output(line);
        },
        confirm: async () => {
          if (!process.stdin.isTTY) throw new Error('Publication needs confirmation; review with --dry-run and use --yes in noninteractive sessions.');
          const { createInterface } = await import('node:readline/promises');
          const prompt = createInterface({ input: process.stdin, output: process.stderr });
          try { return /^y(?:es)?$/i.test((await prompt.question('Publish this submission? [y/N] ')).trim()); }
          finally { prompt.close(); }
        },
      });
      if (options.json) output(JSON.stringify(result, null, 2));
      else if (options.dryRun) output(`Dry run passed for ${result.systemId} ${result.version}.`);
      else if (result.siteDeployment) { for (const line of describeSite(result, { history: false })) output(line); }
      if (options.waitSite && result.siteDeployment && result.siteDeployment.status !== "ready") {
        throw new Error(`Design System publication succeeded. ${terminalText(result.siteDeployment.error)}`);
      }
      return result;
    }
    if (options.waitSite) throw new Error("--wait-site applies to hosted publications.");
    if (options.noWait) throw new Error("--no-wait applies to hosted publications.");
    const workspace = options.skipBuild ? await loadWorkspace(root) : await checkWorkspace(root);
    // The ref push already stamped this exact build; promotion reuses that stamp.
    const stamp = options.skipPush ? undefined : await publishArtifactRef(workspace);
    const result = await publishRelease(workspace, { portalUrl: options.portalUrl, stamp, token: options.token });
    if (options.json) output(JSON.stringify(result, null, 2));
    else if (result.status === "awaiting-operator") {
      output(`Candidate ${result.candidate.version ?? "(unlabelled)"} (${result.candidate.contentDigest}) is awaiting operator publication; automatic updates is off.`);
      output(`Open ${result.operatorUrl} and publish the candidate in Design Systems.`);
    } else {
      output(`${result.unchanged ? "Already published" : "Published"} ${result.systemId}${result.version === undefined ? "" : ` ${result.version}`}: ${result.publicRoot}`);
      output(`Pinned release: ${result.versionedUrls.root}`);
      output(`Agent docs: ${result.versionedUrls.llmsTxt}`);
      output(`Consumer bundle (when supplied): ${result.versionedUrls.bundleJson}`);
      output(`Verified public stamp: ${publicStampUrl(result.publicRoot)}`);
    }
    return result;
  }
  if (command === "extract") {
    // A hosted session's host builds and publishes the derived layer itself.
    if (options.publish && (await workspaceProvider(root))?.kind === "hosted") {
      throw new Error("This is a hosted session: its TimDS host publishes the machine index. Submit the change and run `timds publish` instead of `extract --publish`.");
    }
    const workspace = await loadWorkspace(root);
    if (!options.skipBuild) await runWorkspaceCommand(workspace, "build");
    await buildWorkspaceDesigns(workspace);
    const concepts = await buildConcepts(workspace.designSystemRoot, { manifest: workspace.manifest });
    const changelog = await buildWorkspaceChangelog(workspace);
    const { machine: result } = await buildDerivedOutputs(workspace, { changelog: changelog.rendered, concepts });
    if (!result.enabled) {
      if (options.publish) throw new Error("Cannot publish the machine index: extraction is disabled by timds.json machine.enabled");
      output("Machine extraction is disabled by timds.json machine.enabled.");
      return result;
    }
    output(machineSummary(result));
    for (const warning of result.warnings ?? []) output(`Warning: ${warning}`);
    output(`Wrote ${result.written.length} machine-readable files into the artifact.`);
    if (options.publish) {
      const published = await publishExtractedIndex(workspace, {
        portalUrl: options.portalUrl,
        sourceCommit: options.sourceCommit,
        token: options.token,
      });
      output(`Published machine index: ${published.indexUrl} (${published.uploaded} uploaded, ${published.skipped} unchanged)`);
      if (published.tokensUrl) output(`Published design tokens: ${published.tokensUrl}`);
      if (published.brandUrl) output(`Published brand kit: ${published.brandUrl}`);
      if (published.formatsUrl) output(`Published asset formats: ${published.formatsUrl}`);
      if (published.llmsUrl) output(`Published agent docs: ${published.llmsUrl} (+${published.docCount} page mirrors${published.llmsFullUrl ? ", llms-full.txt" : ""})`);
      if (published.conceptsUrl) output(`Published brand concepts: ${published.conceptsUrl}`);
      if (published.designsUrl) output(`Published website designs: ${published.designsUrl}`);
      if (published.changelogUrl) output(`Published changelog: ${published.changelogUrl}`);
      if (published.bundleUrl) output(`Published consumer bundle: ${published.bundleUrl} (${published.bundleFiles} file${published.bundleFiles === 1 ? "" : "s"}; pinned copy at ${published.bundleVersionedUrl})`);
      return { ...result, published };
    }
    return result;
  }
  if (command === "preview") {
    const checked = await checkWorkspace(root, { skipBuild: options.noBuild });
    const port = Number(options.port || 4400);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Preview port must be between 1 and 65535");
    const server = createPreviewServer({
      artifactRoot: path.join(checked.designSystemRoot, "dist"),
      entryPath: checked.manifest.artifact.entry,
    });
    await new Promise((resolve, reject) => {
      server.once("error", error => reject(error.code === "EADDRINUSE" ? new Error(`Preview port ${port} is already in use. Run timds preview --port ${port < 65535 ? port + 1 : 4400}.`) : error));
      server.listen(port, "127.0.0.1", resolve);
    });
    output(`TimDS preview: http://127.0.0.1:${port}/`);
    await recordLocalPreview(checked.designSystemRoot, server);
    const preview = await workspacePreview(checked.designSystemRoot, { manifest: checked.manifest }).catch(() => null);
    if (preview?.routes.length) for (const line of previewLines({ ...preview, hosted: null }, { cli: cliName() })) output(line);
    return new Promise((resolve) => {
      const close = () => server.close(resolve);
      process.once("SIGINT", close);
      process.once("SIGTERM", close);
    });
  }
  if (command === "dev") {
    const workspace = await loadWorkspace(root);
    if (workspace.manifest.workspace.dev) {
      const port = options.port === undefined ? undefined : Number(options.port);
      if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("Dev port must be between 1 and 65535");
      await runWorkspaceCommand(workspace, "dev", port === undefined ? {} : { env: { ...process.env, PORT: String(port) } });
      return;
    }
    return runCli(["preview", "--root", workspace.repoRoot, "--no-build", ...(options.port ? ["--port", String(options.port)] : [])]);
  }
  if (command === "diff") {
    const workspace = await loadWorkspace(root);
    const base = options.base || `origin/${await defaultBranch(workspace.repoRoot)}`;
    const pathspec = workspace.layout === "standalone" ? "." : "design-system";
    const result = await git(["diff", "--stat", base, "--", pathspec], workspace.repoRoot, { allowFailure: true });
    const status = await git(["status", "--short", "--", pathspec], workspace.repoRoot);
    output(`TimDS diff against ${base}:`);
    output(result.stdout.trim() || "No committed design-system differences.");
    if (status.stdout.trim()) {
      output("\nWorking tree:");
      output(status.stdout.trim());
    }
    return { base, diff: result.stdout, status: status.stdout };
  }
  if (["assets", "media"].includes(command)) {
    const [mediaCommand = "list", mediaArgument = ""] = positional;
    const workspace = await loadWorkspace(root);
    if (mediaCommand === "list") {
      if (!workspace.mediaCatalog.assets.length) {
        output("No TimDS media assets are registered.");
      } else {
        for (const asset of workspace.mediaCatalog.assets) {
          output(`${asset.key}\t${asset.kind}\t${asset.bytes}\t${asset.publicUrl}\t${asset.title}`);
        }
      }
      return workspace.mediaCatalog;
    }
    if (["add", "stage"].includes(mediaCommand)) {
      if (!mediaArgument) throw new Error("assets add requires a file path");
      const result = await addMediaFile(workspace, mediaArgument, options);
      output(`Staged public media ${result.asset.key}: ${result.asset.title}`);
      output(`Local source: ${result.asset.path}`);
      return result;
    }
    if (mediaCommand === "publish") {
      const result = await publishStagedMedia(workspace, options);
      for (const published of result.published) {
        output(`${published.reused ? "Reused" : "Uploaded"} ${published.asset.key}: ${published.asset.publicUrl}`);
      }
      output(`Media publication complete: ${result.published.length} changed, ${result.unchanged.length} unchanged.`);
      return result;
    }
    if (mediaCommand === "backfill-metadata") {
      const result = await backfillMediaMetadata(workspace, options);
      for (const asset of result.updated) {
        output(`Measured ${asset.key}: ${asset.durationSeconds}s${asset.width && asset.height ? ` · ${asset.width}x${asset.height}` : ""}`);
      }
      output(`Media metadata backfill complete: ${result.updated.length} updated, ${result.unchanged.length} unchanged.`);
      return result;
    }
    if (mediaCommand === "pull") {
      if (!mediaArgument) throw new Error("assets pull requires an asset id");
      const result = await pullMediaAsset(workspace, mediaArgument, options);
      output(`Downloaded ${result.asset.id} to ${result.destination}`);
      return result;
    }
    throw new Error(`Unknown assets command ${mediaCommand}`);
  }
  if (command === "submit") {
    const message = String(options.message || positional.join(" ")).trim();
    if (!message && (await workspaceProvider(root))?.kind !== "hosted") throw new Error("submit requires --message \"Change summary\"");
    const result = await submitWorkspace(root, message, options);
    if (result.apiVersion === 1) {
      if (result.conflicts?.length || result.stale) { output(JSON.stringify(result, null, 2)); process.exitCode = 1; return result; }
      // The frozen Preview opens on the pages this session changed.
      const frozen = result.submission?.previewUrl;
      const work = frozen && !result.dryRun ? await workspacePreview(await findHostedRoot(root)).catch(() => null) : null;
      const changedPages = (work?.routes ?? []).map((entry) => previewAddress(frozen, entry.route)).filter(Boolean);
      const previews = changedPages.length ? changedPages : frozen ? [frozen] : [];
      if (options.json) output(JSON.stringify(changedPages.length ? { ...result, preview: { submission: changedPages } } : result, null, 2));
      else if (result.dryRun) output("Dry run: hosted change set prepared.");
      else {
        output(`Submitted ${result.submission?.id || result.session?.id}.${previews.length ? ` Preview: ${previews[0]}` : ""}`);
        for (const url of previews.slice(1)) output(`Preview: ${url}`);
        if (work?.more) output(`Preview: ${work.more} more changed page${work.more === 1 ? "" : "s"} under ${frozen}`);
      }
      return result;
    }
    if (result.dryRun) {
      output(`Dry run: would submit branch ${result.branch}`);
      for (const planned of result.commands) output(`  ${planned.join(" ")}`);
    } else {
      output(`Submitted ${result.branch} for review.`);
    }
    return result;
  }
  throw new Error(`Unknown command ${command}\n\n${helpText()}`);
}
