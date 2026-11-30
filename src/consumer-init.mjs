// `timds consumer init`: adopt TimDS in a product repository.
//
// A consumer repo is a product that pins a TimDS Design System: as a
// published version (`--system <id>`, the customer path: no repository
// access needed, `npm install` fetches the bundle from the public prefix) or
// as its `design-system` git submodule (the developer path, when the product
// already carries one). Init writes the `timds.consumer.json` skeleton (apps
// discovered one directory down, plus the repository root when its
// package.json has a dev, start, preview, or build script, with guessed
// install, serve, port, and design surface for a developer to confirm),
// In npm mode, selects the toolkit in the root package.json (and, for a published pin,
// `postinstall: timds consumer sync` so the bundle arrives with every
// install). Binary mode records the exact executable release, directly syncs
// published bundles, and leaves package files and product install hooks alone.
// Both install the consumer-managed files:
//
//   .agents/skills/timds-consume-design-system/   the designer-facing skill,
//                                                 product half rendered from
//                                                 the manifest
//   .github/workflows/timds-consumer-preview.yml  the PR preview workflow
//   .github/workflows/timds-designer-change.yml   the zero-setup designer
//                                                 change workflow (OpenAI
//                                                 makes a requested change on
//                                                 a design/ branch)
//   .github/timds/consumer-pipeline.mjs           credentialed CI client
//   .claude/launch.json                           one entry per crawl-mode app,
//                                                 merged beside existing ones
//   .mcp.json                                     the Design System read MCP
//                                                 server entry, merged beside
//                                                 existing servers
//
// Every managed file's sha256 (and every launch and MCP entry's) is recorded
// under `consumer` in root `.timds/installation.json`, so a rerun or a later
// `timds upgrade` (`upgradeConsumer`, same planning) refreshes files nobody
// edited and refuses customized ones unless forced. `renderConsumerSkill`,
// `consumerManagedFiles`, `consumerLaunchConfigurations`, and
// `consumerMcpServers` are exported for that reuse.
//
// Every file init, migrate, or upgrade writes has to reach the commit: a
// product whose .gitignore excludes the root package.json or lockfile would
// pass every local command and fail its CI install with no lock. So the plan
// is checked with `git check-ignore` and refused, before anything is written,
// when any planned path is ignored (`refuseIgnoredPaths`).
//
// A site inside its Design System's workspace (`designSystem.workspace`,
// written by `consumer scaffold emdash --workspace`) has no installation of
// its own: init, upgrade and binary adoption refuse it and point at the
// workspace root, and init refuses a Design System root itself. The skill
// renderer renders that form too: each SKILL.md keeps the pinned text and the
// workspace text side by side in `<!-- timds:pinned -->` /
// `<!-- timds:workspace -->` blocks, and the form's block is kept, so a
// pinned rendering is unchanged by the workspace text. Workspace paths are
// written from the repository root (`siteFolder`: `site`, or
// `design-system/site` in an embedded system). `consumer scaffold emdash
// --workspace` installs that rendering (`consumerSkillFiles`) beside the
// system's own skills; no init or upgrade here manages it.
//
// Boundary: init never edits product source, the Design System submodule, or
// an existing manifest (it is kept unless --force regenerates it); upgrade
// never touches the manifest, package.json, or product source at all
// (`upgrade --version` in upgrade.mjs moves the toolkit pin, then calls the
// new CLI's upgrade). The guesses are a starting point; the printed TODO list
// names what a developer confirms.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { CONSUMER_INSTALLATION_PATH, CONSUMER_MANIFEST_FILE, CONSUMER_SKILL_NAME, CONSUMER_SKILL_NAMES, CONSUMER_UPDATE_SKILL_NAME, consumerPinMode, findConsumerManifestRoot, gitIgnoredPaths, publishedBaseUrl, readWorkspaceSiteManifest, validateConsumerManifest, workspaceSiteRefusal } from "./consumer.mjs";
import { WORKSPACE_PIN_MODE, WORKSPACE_SITE_DIRECTORY, WORKSPACE_SITE_MOUNT } from "./workspace-site.mjs";
import { resolvePublishedBundle, syncConsumerBundle } from "./consumer-sync.mjs";
import { planConsumerToolkitLock, resolveConsumerToolkitLock, runConsumerNpm } from "./consumer-install.mjs";
import { acceptsToolkitReleaseRange, runtimeIdentity, toolkitReleaseRange } from "./runtime.mjs";
import { linkClaudeSkills } from "./agent-skills.mjs";
import { isBinaryRuntime } from "./executable.mjs";
import { assertBinaryInstallation, binaryInstallationRecord, readBinaryInstallation } from "./binary-installation.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The skill names are declared in consumer.mjs, next to the always-allowed
// paths derived from them, and re-exported here for the callers that render them.
export { CONSUMER_SKILL_NAME, CONSUMER_SKILL_NAMES, CONSUMER_UPDATE_SKILL_NAME };
export const CONSUMER_SKILL_PATH = `.agents/skills/${CONSUMER_SKILL_NAME}`;
export const CONSUMER_WORKFLOW_PATH = ".github/workflows/timds-consumer-preview.yml";
export const CONSUMER_DESIGNER_WORKFLOW_PATH = ".github/workflows/timds-designer-change.yml";
export const CONSUMER_LAUNCH_PATH = ".claude/launch.json";
export const CONSUMER_MCP_PATH = ".mcp.json";
export const CONSUMER_MCP_SERVER_NAME = "timds-design-system-read";
export const CONSUMER_DESIGN_CHANGE_LABEL = "timds-design-change";
export { CONSUMER_INSTALLATION_PATH };

const DEFAULT_DESIGN_SYSTEM_PATH = "design-system";
const DEFAULT_PORTAL_URL = "https://timds.com";
const DEFAULT_DISCOVER = Object.freeze({ from: ["/"], limit: 40 });
const SURFACE_CANDIDATES = ["src/styles", "src/components", "src/pages", "src/app", "public"];
const SKIPPED_DIRECTORIES = new Set(["node_modules"]);

const INIT_HELP = `Usage:
  timds consumer init [--root PATH] [--force] [--skip-install] [--portal-url URL] [--draft-preview]
  timds consumer init --system ID [--version VERSION] [--url URL] [--root PATH] [--force] [--skip-install] [--portal-url URL] [--draft-preview]

Writes timds.consumer.json (apps discovered from package.json files one
directory down, and the root package.json when it has a dev, start, preview,
or build script), selects @dtconcepts/timds in the root package.json, and
installs both consumer skills, the preview and designer-change workflows,
.claude/launch.json entries, and the Design System read MCP server in
.mcp.json (at the host selected by --portal-url, or TIMDS_PORTAL_URL when first installed). An existing
manifest is kept; --force regenerates it and replaces customized managed
files.

With --system, the product pins the published Design System ID at --version
(default: the current published version; "current" follows every release)
from --url (default: the public prefix for that system). No repository access
is needed: package.json gets postinstall "timds consumer sync", which fetches
the bundle into the gitignored design-system directory, and init runs it
once unless --skip-install. A missing or older toolkit lock is resolved to
the running release, keeping the bounded dependency range. --skip-install
refuses an older lock; rerun without it to refresh the lock first.
Without --system, the product must already carry
the Design System as the design-system git submodule.

The standalone timds-cli records its exact release in .timds/installation.json
and fetches published bundles directly, without changing package.json or
running a package manager. --skip-install skips that first bundle sync.
Existing npm consumers adopt explicitly with installation adopt --binary;
product install/build commands and existing npm hooks keep their semantics.

--draft-preview explicitly adds the product-owned browser module and, when a
root HTML entry exists, its draft-preview hook. Ordinary upgrade never edits
those product files; draft updates replace only the ignored bundle.

A Design System's own site uses consumer scaffold emdash --workspace instead.
Do not run consumer init inside a Design System or its workspace site: the
site has no pin or toolkit of its own. Run upgrade at the system's root.`;

const DEFAULT_POSTINSTALL = "timds consumer sync";

// ---------------------------------------------------------------------------
// Small helpers

const sha256 = (content) => createHash("sha256").update(content).digest("hex");

function run(command, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => resolve({ code: -1, stdout, stderr: error.message }));
    child.on("close", (code) => resolve({ code: Number(code ?? -1), stdout, stderr }));
  });
}

async function readText(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (caught) {
    if (caught?.code === "ENOENT") return null;
    throw caught;
  }
}

async function readJsonFile(filePath, label) {
  const text = await readText(filePath);
  if (text === null) return null;
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not a JSON object");
    return value;
  } catch (caught) {
    throw new Error(`${label} is not a valid JSON object (${caught.message}); fix or remove it, then rerun timds consumer init`);
  }
}

async function writeFile(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

const toJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

function slug(value) {
  return String(value || "product").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "product";
}

async function template(name) {
  return fs.readFile(path.join(packageRoot, "templates", name), "utf8");
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

// ---------------------------------------------------------------------------
// Repository facts

async function findGitRoot(start) {
  const resolved = path.resolve(start);
  if (!existsSync(resolved)) throw new Error(`${resolved} does not exist`);
  const result = await run("git", ["rev-parse", "--show-toplevel"], resolved);
  if (result.code !== 0 || !result.stdout.trim()) {
    throw new Error(`${resolved} is not inside a git repository. Run timds consumer init at the root of the product repository.`);
  }
  return fs.realpath(result.stdout.trim());
}

/** Refuse a workspace site at or above `start` (below its git top level) before any repository-level write. */
async function refuseWorkspaceSite(start, command, message = workspaceSiteRefusal) {
  const consumerRoot = await findConsumerManifestRoot(start);
  if (consumerRoot && await readWorkspaceSiteManifest(consumerRoot)) throw new Error(message(consumerRoot, command));
}

async function gitlinkCommit(repoRoot, designSystemPath) {
  const staged = await run("git", ["ls-files", "--stage", "--", designSystemPath], repoRoot);
  const match = staged.stdout.match(/^160000\s+([0-9a-f]{7,64})\s+\d\t(.+)$/m);
  return match && match[2] === designSystemPath ? match[1] : null;
}

/** The repository's default branch name: origin/HEAD, else main or master, else the current branch. */
export async function consumerDefaultBranch(repoRoot) {
  const symbolic = await run("git", ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], repoRoot);
  if (symbolic.code === 0 && symbolic.stdout.trim()) return symbolic.stdout.trim().replace(/^origin\//, "");
  for (const candidate of ["main", "master"]) {
    const result = await run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], repoRoot);
    if (result.code === 0) return candidate;
  }
  const current = await run("git", ["branch", "--show-current"], repoRoot);
  return current.stdout.trim() || "main";
}

// ---------------------------------------------------------------------------
// App discovery

function packageManagerFor(appRoot) {
  const has = (file) => existsSync(path.join(appRoot, file));
  // package-lock wins over a stray bun lockfile: the stock workflow sets up Node.
  if (has("package-lock.json")) return { name: "npm", install: ["npm", "ci"], run: (script) => ["npm", "run", script], todo: has("bun.lockb") || has("bun.lock") ? "both package-lock.json and a bun lockfile exist; install uses npm ci" : null };
  if (has("bun.lockb") || has("bun.lock")) return { name: "bun", install: ["bun", "install", "--frozen-lockfile"], run: (script) => ["bun", "run", script], todo: "bun is not installed by the stock preview workflow; install it in the preview build image or switch install to npm" };
  if (has("pnpm-lock.yaml")) return { name: "pnpm", install: ["pnpm", "install", "--frozen-lockfile"], run: (script) => ["pnpm", "run", script], todo: "pnpm is not installed by the stock preview workflow; enable it in the preview build image or switch install to npm" };
  if (has("yarn.lock")) return { name: "yarn", install: ["yarn", "install", "--frozen-lockfile"], run: (script) => ["yarn", "run", script], todo: null };
  return { name: "npm", install: ["npm", "install"], run: (script) => ["npm", "run", script], todo: "no lockfile found; install uses npm install, commit a lockfile and switch to npm ci" };
}

function guessPort(packageJson, script) {
  const explicit = String(script || "").match(/(?:--port[ =]|-p\s+)(\d{2,5})\b/);
  if (explicit) return { port: Number(explicit[1]), guessed: false };
  const dependencies = { ...(packageJson.dependencies || {}), ...(packageJson.devDependencies || {}) };
  const text = String(script || "");
  if (dependencies.astro || /\bastro\b/.test(text)) return { port: 4321, guessed: true, framework: "astro" };
  if (dependencies.next || /\bnext\b/.test(text)) return { port: 3000, guessed: true, framework: "next" };
  if (dependencies.vite || /\bvite\b/.test(text)) return { port: 5173, guessed: true, framework: "vite" };
  return { port: 3000, guessed: true, framework: null };
}

// The scripts that make a package an app: a serve script (dev, start,
// preview) or a build. A root package.json without any of them is the one
// init itself writes for the toolkit, not an app.
const SERVE_SCRIPTS = ["dev", "start", "preview"];
const APP_SCRIPTS = [...SERVE_SCRIPTS, "build"];
const APP_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function discoveredApp(appRoot, cwd, packageJson) {
  const manager = packageManagerFor(appRoot);
  const scripts = packageJson.scripts || {};
  const serveScript = SERVE_SCRIPTS.find((script) => scripts[script]);
  const { port, framework } = guessPort(packageJson, serveScript ? scripts[serveScript] : "");
  const surface = SURFACE_CANDIDATES.filter((candidate) => existsSync(path.join(appRoot, candidate))).map((candidate) => `${candidate}/**`);
  const app = {
    cwd,
    install: manager.install,
    preview: {
      serve: manager.run(serveScript || "dev"),
      port,
      ready: "/",
      routes: ["/"],
      discover: structuredClone(DEFAULT_DISCOVER),
      viewports: ["desktop", "phone"],
      schemes: ["light", "dark"],
    },
    designSurface: surface.length ? surface : ["src/styles/**"],
    protected: [],
  };
  const items = [
    `install is ${manager.install.join(" ")}${manager.todo ? ` (${manager.todo})` : ""}`,
    serveScript
      ? `preview.serve is ${manager.run(serveScript).join(" ")} (from the "${serveScript}" script); it must serve the app on a fixed port without opening a browser`
      : "no dev, start, or preview script found; set preview.serve, or switch to static mode with preview.build and preview.output",
    `preview.port is ${port}${framework ? ` (the ${framework} default)` : " (a guess)"}; match what the serve command listens on`,
    "preview.routes lists only \"/\" and preview.discover follows links from it (up to 40 pages); add routes that must always be reviewed, and preview.discover.exclude for pages designers should not see",
    surface.length
      ? `designSurface is ${surface.join(", ")}; trim it to what designers may change`
      : "designSurface is a placeholder (src/styles/**); set the folders designers may change",
    "protected is empty; add server code, data, scripts, and anything inside the design surface that designers must not touch",
  ];
  if (cwd === ".") {
    items.push("this app is the repository root, so its design surface globs are relative to the root; keep them narrow (never the whole repository) so other apps and developer files stay out of designer changes");
  }
  return { app, items };
}

/** An app name for the root package: its package name without a scope, sanitized, else the folder name. */
export function rootAppName(packageName, folderName) {
  const sanitize = (value) => String(value || "")
    .replace(/^@[^/]*\//, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 100)
    .replace(/[^A-Za-z0-9]+$/, "");
  for (const candidate of [sanitize(packageName), sanitize(folderName)]) {
    if (APP_NAME.test(candidate)) return candidate;
  }
  return "app";
}

async function discoverApps(repoRoot, designSystemPath) {
  const entries = await fs.readdir(repoRoot, { withFileTypes: true });
  const nested = {};
  const todos = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name)) continue;
    if (entry.name === designSystemPath) continue;
    const appRoot = path.join(repoRoot, entry.name);
    const packageJson = await readJsonFile(path.join(appRoot, "package.json"), `${entry.name}/package.json`);
    if (!packageJson) continue;
    const { app, items } = discoveredApp(appRoot, entry.name, packageJson);
    nested[entry.name] = app;
    todos.push({ app: entry.name, items });
  }
  // The repository root is an app too when its package.json can serve or
  // build one; it goes first.
  const rootPackage = await readJsonFile(path.join(repoRoot, "package.json"), "package.json");
  if (!rootPackage || !APP_SCRIPTS.some((script) => rootPackage.scripts?.[script])) return { apps: nested, todos };
  let name = rootAppName(rootPackage.name, path.basename(repoRoot));
  if (Object.hasOwn(nested, name)) name = rootAppName(`${name}-root`, "");
  const { app, items } = discoveredApp(repoRoot, ".", rootPackage);
  return { apps: { [name]: app, ...nested }, todos: [{ app: name, items }, ...todos] };
}

async function designSystemId(repoRoot, designSystemPath) {
  const contract = await readJsonFile(path.join(repoRoot, designSystemPath, "timds.json"), `${designSystemPath}/timds.json`).catch(() => null);
  const id = String(contract?.systemId || "").trim();
  if (id) return { systemId: id, guessed: false };
  return { systemId: `${slug(path.basename(repoRoot))}/core`, guessed: true };
}

async function buildConsumerManifest(repoRoot, designSystemPath, published = null) {
  const { apps, todos } = await discoverApps(repoRoot, designSystemPath);
  if (!Object.keys(apps).length) {
    throw new Error(`No apps found: timds consumer init looks for a package.json one directory below ${repoRoot} (skipping ${designSystemPath}, node_modules, and dot-folders) and for a root package.json with a dev, start, preview, or build script. Write ${CONSUMER_MANIFEST_FILE} by hand from the contract in the TimDS README, then rerun timds consumer init.`);
  }
  const { systemId, guessed } = published ? { systemId: published.systemId, guessed: false } : await designSystemId(repoRoot, designSystemPath);
  const rendered = (await template("timds-consumer.json"))
    .replaceAll("__DESIGN_SYSTEM_PATH__", () => designSystemPath)
    .replaceAll("__SYSTEM_ID__", () => systemId)
    .replace("__APPS__", () => JSON.stringify(apps));
  const manifest = JSON.parse(rendered);
  // A published pin is a manifest field: the version, and the prefix when it is not the default.
  if (published) manifest.designSystem = { ...manifest.designSystem, version: published.version, ...(published.url ? { url: published.url } : {}) };
  validateConsumerManifest(manifest);
  const general = guessed
    ? [`designSystem.systemId is a guess (${systemId}); copy systemId from ${designSystemPath}/timds.json once the submodule is checked out`]
    : [];
  return { manifest, todos, general };
}

// ---------------------------------------------------------------------------
// Rendering

function code(value) {
  return `\`${value}\``;
}

function list(values) {
  return values.map(code).join(", ");
}

/** Where an app's folder finds the built designs: the manifest's Design System path, relative to that folder. */
function designsPathFrom(app, designSystemPath) {
  return `${path.posix.join(path.posix.relative(app.cwd, "."), designSystemPath, "dist", "designs")}/`;
}

function appSection(name, app, invocation = "npm run timds --", designSystemPath = "design-system") {
  const cwd = app.cwd === "." ? "repository root" : `${code(`${app.cwd}/`)}`;
  const preview = app.preview;
  const lines = [`### ${code(name)}`, ""];
  lines.push(`- Folder: ${cwd}. Paths below are relative to it; run its commands there.`);
  if (app.install) lines.push(`- Install: ${code(app.install.join(" "))}.`);
  if (preview.serve) {
    lines.push(`- Run locally: the ${code(name)} entry in ${code(CONSUMER_LAUNCH_PATH)} (${code(preview.serve.join(" "))}), then open http://localhost:${preview.port}${preview.ready || "/"}.`);
  } else {
    lines.push(`- Run locally: build with ${code(preview.build.join(" "))} (output in ${code(`${preview.output}/`)}), or from repository root run ${code(`${invocation} consumer preview --app ${name}`)} and open ${code(`.timds/preview/${name}/index.html`)}.`);
  }
  if (preview.routes?.length) lines.push(`- Review routes: ${list(preview.routes)}.`);
  const designs = Object.entries(preview.designs || {});
  if (designs.length) lines.push(`- Designs to match: ${designs.map(([route, reference]) => `${code(route)} matches ${code(reference)}`).join(", ")}. The preview shows each design beside its route; read it with ${code("read_design")} or under ${code(designsPathFrom(app, designSystemPath))} after the pin is built.`);
  lines.push(`- Review at: ${list(preview.viewports)} widths; ${list(preview.schemes)} schemes.`);
  lines.push(`- Design surface (may change): ${list(app.designSurface)}.`);
  lines.push(app.protected.length
    ? `- Protected (never change, even inside the surface): ${list(app.protected)}.`
    : "- Protected: nothing beyond the rule that everything outside the design surface is off limits.");
  return lines.join("\n");
}

/**
 * An app of a site inside its Design System's workspace: its folder from the
 * repository root, the one dev server that serves the system and the site
 * (viewer.mjs `dev`, mounting the site under /site), and the designs it is
 * built from, which live in the system rather than in a pin.
 */
function workspaceAppSection(name, app, site, invocation = "npm run timds --") {
  const folder = app.cwd === "." ? site : path.posix.join(site, app.cwd);
  const systemFolder = path.posix.dirname(site);
  const systemPrefix = systemFolder === "." ? "" : `${systemFolder}/`;
  const preview = app.preview;
  const lines = [`### ${code(name)}`, ""];
  lines.push(`- Folder: ${code(`${folder}/`)}. Paths below are relative to it; run its npm commands there.`);
  if (app.install) lines.push(`- Install: ${code(app.install.join(" "))}.`);
  if (preview.serve) {
    lines.push(`- Run locally: after the install, ${code(`${invocation} dev`)} at the repository root serves the system at http://127.0.0.1:4321/ (another port with ${code("--port PORT")}) and this site under ${code(WORKSPACE_SITE_MOUNT)}, http://127.0.0.1:4321${WORKSPACE_SITE_MOUNT}/, by starting the site's own server (${code(preview.serve.join(" "))}) behind it. For the site alone, run that command in ${code(`${folder}/`)} and open http://localhost:${preview.port}${preview.ready || "/"}.`);
  } else {
    lines.push(`- Run locally: build with ${code(preview.build.join(" "))} in ${code(`${folder}/`)} (output in ${code(`${preview.output}/`)}).`);
  }
  if (preview.routes?.length) lines.push(`- Review routes: ${list(preview.routes)}${preview.serve ? `, under ${code(WORKSPACE_SITE_MOUNT)} on the workspace's dev server` : ""}.`);
  const designs = Object.entries(preview.designs || {});
  if (designs.length) lines.push(`- Designs to match: ${designs.map(([route, reference]) => `${code(route)} matches ${code(reference)}`).join(", ")}. A design is ${code("<design>:<route>")}, a page under ${code(`${systemPrefix}src/designs/<design>/pages/`)}: the site serves each design page that is not an article, topic, or list route from that file, and an article route's design is a sample of it.`);
  lines.push(`- Review at: ${list(preview.viewports)} widths; ${list(preview.schemes)} schemes.`);
  lines.push(`- Design surface (may change): ${list(app.designSurface)}.`);
  lines.push(app.protected.length
    ? `- Protected (never change, even inside the surface): ${list(app.protected)}.`
    : "- Protected: nothing beyond the rule that everything outside the design surface is off limits.");
  return lines.join("\n");
}

// A skill's text for one manifest form: `<!-- timds:pinned -->` and
// `<!-- timds:workspace -->` open a block (each on its own line), the other
// may follow as the alternative, and `<!-- timds:end -->` closes it. The
// block for the manifest's form is kept and the marker lines are dropped, so
// a pinned rendering is the pinned text byte for byte.
const SKILL_BLOCK = /^<!-- timds:(pinned|workspace) -->\n([\s\S]*?)(?:^<!-- timds:(pinned|workspace) -->\n([\s\S]*?))?^<!-- timds:end -->\n/gm;

function selectSkillBlocks(text, form) {
  const selected = text.replace(SKILL_BLOCK, (_match, first, firstBody, second, secondBody) => (first === form ? firstBody : second === form ? secondBody : ""));
  if (/<!-- timds:(?:pinned|workspace|end) -->/.test(selected)) throw new Error("A consumer skill has an unbalanced <!-- timds:pinned|workspace|end --> block");
  return selected;
}

/**
 * The placeholders of the workspace form, from the site's folder relative to
 * the repository root: `site` in a standalone system, `design-system/site`
 * in an embedded one (the site is always `site/` of the Design System root).
 */
function workspacePlaceholders(siteFolder = WORKSPACE_SITE_DIRECTORY) {
  if (typeof siteFolder !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/.test(siteFolder)) {
    throw new Error("A workspace site's siteFolder must be a relative POSIX path inside the repository, such as site or design-system/site");
  }
  const systemFolder = path.posix.dirname(siteFolder);
  const standalone = systemFolder === ".";
  return {
    __SITE__: siteFolder,
    __SYSTEM_PREFIX__: standalone ? "" : `${systemFolder}/`,
    __SYSTEM_AT__: standalone ? "at the repository root" : `in ${code(`${systemFolder}/`)}`,
    __SYSTEM_GUIDANCE__: standalone
      ? "the repository's root `AGENTS.md` and `CLAUDE.md` (the Design System's own guidance)"
      : `the repository's root \`AGENTS.md\` and \`CLAUDE.md\`, the Design System's own \`${systemFolder}/AGENTS.md\``,
  };
}

/** The skill paragraphs that differ by pin mode: how the system arrives and what must never be touched. */
function pinSections(designSystem, binary = false, { targetLabel, delivery } = {}) {
  const dsPath = designSystem.path;
  if (consumerPinMode(designSystem) === WORKSPACE_PIN_MODE) {
    // The rest of the workspace text is in the skills' workspace blocks.
    return {
      __PIN_SETUP__: "Run `npm ci` in `__SITE__/`: the site is its own package, so its\n   packages never go in the root `package.json`. The Design System needs\n   nothing fetched or checked out.",
    };
  }
  if (consumerPinMode(designSystem) === "published") {
    const pin = designSystem.version === "current" ? "the current published version" : `version ${designSystem.version}`;
    return {
      __PIN_SETUP__: binary
        ? `Run \`timds-cli consumer sync\` to fetch the pinned Design System bundle (${pin}) into \`${dsPath}/\`. Product install and build commands remain the ones declared below.`
        : `Run \`npm ci\` at repository root; its \`postinstall\` fetches the pinned\n   Design System bundle (${pin}) into \`${dsPath}/\`. If that directory is\n   empty, run \`npm run timds -- consumer sync\`.`,
      __PIN_UPDATE__: targetLabel
        ? `The product pins a published version (${pin}) in \`timds.consumer.json\`.\nMove it to the supplied immutable release \`${targetLabel}\`:\n\n\`\`\`bash\nnpm run timds -- consumer update ${targetLabel}\n\`\`\`\n\nThis changes only \`designSystem.version\` and fetches that release's bundle\ninto \`${dsPath}/\` (ignored by git). ${delivery === "hosted" ? "Leave the checked change in the working tree for the host." : "Commit the manifest change with the port."}\nNever edit files under \`${dsPath}/\`; sync recreates them from the pin.`
        : `The product pins a published version (${pin}) in \`timds.consumer.json\`.\nMove it to the release the designers handed off, or to the current one:\n\n\`\`\`bash\nnpm run timds -- consumer update            # the current published release\nnpm run timds -- consumer update 2026.10.12-1   # a named release\n\`\`\`\n\nIt rewrites \`designSystem.version\` and fetches that version's bundle into\n\`${dsPath}/\` (ignored by git). Commit the manifest change. Never edit files\nunder \`${dsPath}/\`; \`npm ci\` recreates them from the pin.`,
      __PIN_RULES__: `- \`${dsPath}/\` holds the published bundle of \`__SYSTEM_ID__\` at the version\n  \`timds.consumer.json\` pins, fetched by \`npm install\` and ignored by git.\n  Never edit, commit, or add files under it, and never change\n  \`designSystem.version\`. Moving the pin is a separate developer decision\n  (\`timds consumer update\`).\n- Never copy Design System stylesheets, fonts, or images into the product.\n  Reference what the app already loads from \`${dsPath}/\`.`,
      __DERIVED_LAYER__: `- The published system is one URL away: the \`describe_system\` tool names\n  it, and \`${dsPath}/.timds-bundle.json\` records the version and files that\n  were fetched. Read \`llms.txt\` at the published prefix for the brand\n  essentials (colors, fonts and where to get them, logos, asset formats),\n  \`brand.json\` and \`tokens.json\` beside it for the details. These are\n  published output: read them, never edit them.`,
    };
  }
  return {
    __PIN_SETUP__: `Run \`git submodule update --init ${dsPath}\` so the checkout\n   matches the pin, then \`npm ci\` at repository root.`,
    __PIN_UPDATE__: `The product pins the Design System as the git submodule at \`${dsPath}/\`.\nMove it to the released commit the designers handed off:\n\n\`\`\`bash\ngit -C ${dsPath} fetch origin\ngit -C ${dsPath} checkout <release commit>\ngit add ${dsPath}\n\`\`\`\n\nThen \`npm --prefix ${dsPath} ci\` and \`npm --prefix ${dsPath} run timds -- check\`\nso the derived layer under \`${dsPath}/dist/\` matches the pin. Commit only\nthe gitlink; never commit inside the submodule.`,
    __PIN_RULES__: `- \`${dsPath}/\` is a git submodule at the exact commit this\n  product was reviewed against. Never \`git pull\`, switch, or commit inside it,\n  and never stage a new pin. Moving the pin is a separate developer decision.\n- Never copy Design System source, stylesheets, fonts, or images into the\n  product. Reference what the app already imports from the submodule.`,
    __DERIVED_LAYER__: `- After \`npm --prefix ${dsPath} ci\` and\n  \`npm --prefix ${dsPath} run timds -- check\`, the derived layer\n  sits beside the built entry page under \`${dsPath}/dist/\`\n  (usually \`dist/design-system/\`): \`brand.json\` (brand roles, each font\n  role with its family and the files or service that provide it, logos,\n  imagery), \`tokens.json\` (resolved CSS custom properties by scope),\n  \`formats.json\` (the asset format catalog, when the system keeps one),\n  \`llms.txt\` (the brand essentials and the page directory), \`llms-full.txt\`,\n  and a Markdown mirror of every guidance page. These are build output: read\n  them, never edit or commit them.`,
  };
}

/** The skills' front-matter descriptions, which name what the skill works on. */
function descriptionSections(workspace) {
  return workspace
    ? {
      __CONSUMER_SUBJECT__: "the EmDash site in `__SITE__/` of its own TimDS Design System's repository (no pin: a style the site needs is added to the system in the same change)",
      __UPDATE_DESCRIPTION__: "Keep the EmDash site in `__SITE__/` in step with its own TimDS Design System as a developer: port the article routes that have no port to the system yet (author the missing classes in the system, or move the route's markup onto classes it has) and bring the site's TimDS templates forward. Use when a developer asks to port an article route, to style the articles in the system's design, or to update the site's templates.",
    }
    : {
      __CONSUMER_SUBJECT__: "a product that consumes a TimDS Design System pinned at __DESIGN_SYSTEM_PATH__/ (a published bundle fetched by npm install, or a git submodule)",
      __UPDATE_DESCRIPTION__: "Bring a new release of the TimDS Design System pinned at __DESIGN_SYSTEM_PATH__/ into this product as a developer: move the version pin, read what changed in the system, port changed or new website designs and their states onto the product's stack, and verify the review routes. Use when a developer asks to update, bump, or adopt a Design System release, or to port a design the designers finished.",
    };
}

/** The host receives a checked working tree; a local developer owns Git delivery. The verify step follows the pin mode. */
function updateSections(designSystem, { targetLabel, delivery } = {}) {
  const hosted = delivery === "hosted";
  const published = consumerPinMode(designSystem) === "published";
  if (consumerPinMode(designSystem) === WORKSPACE_PIN_MODE) {
    // No release to adopt and never hosted (a hosted update needs a published target).
    return {
      __UPDATE_DELIVERY__: "## Open the pull request\n\nShip the ports, the system's additions, and any template changes in one pull\nrequest, the way this repository ships every change: the `design-ship` skill\nwrites the note under `## Unreleased` in `__SYSTEM_PREFIX__CHANGELOG.md` and\nopens the draft pull request with `npm run timds -- submit`. Describe what\nwas ported route by route, every token and class added to the system, what\nwas left out and why, and the review routes. Never merge, deploy, or publish\nwithout separate authorization.",
      __UPDATE_RESULT__: "Lead with the routes ported and how (classes added to the system, or markup\nmoved onto classes it has) and the template version the site is at. Include\nthe pull-request link, the routes and widths you checked, every token and\nclass added to the system, and any route still without a port.",
      __PIN_VERIFY__: "3. Run, from the repository root:\n\n```bash\nnpm run timds -- consumer check --root __SITE__ --base origin/__DEFAULT_BRANCH__\nnpm run timds -- check\n```\n\n   The first checks the site against the system both ways (**Run the\n   two-way check** in the `timds-consume-design-system` skill says what each\n   finding asks for) and fails on a changed path in `__SITE__/` outside the\n   design surface; the second checks the system, with what the port added\n   to it. Resolve every finding by adding to the system, never by changing\n   what it has, until both pass.",
    };
  }
  return {
    __UPDATE_WORKSPACE__: hosted
      ? "Use only the prepared consumer checkout and the exact supplied release. The host owns branches, commits and pull requests; keep your changes in the working tree."
      : "Work only in the repository the user supplied, on a branch named for the release, such as `design-system/update-2026.10.12-1`.",
    __UPDATE_DELIVERY__: hosted
      ? "## Return the prepared change\n\nLeave the checked pin and port in the working tree and return the structured\nreport requested by the host. Never commit, push, open a pull request, merge,\ndeploy or publish. The host collects the bounded change set and opens or\nrefreshes one pull request after its current-authority and approval checks."
      : "## Open the pull request\n\nCommit the pin and the port together, push, and open a pull request against\n`__DEFAULT_BRANCH__` titled for the release (`Adopt Design System 2026.10.12-1`).\nDescribe what was ported route by route, what was left out and why, and\nthe review routes. Never merge, deploy, or publish without separate\nauthorization; production publication is a decision this skill does not\nmake.",
    __UPDATE_RESULT__: hosted
      ? "Report the exact supplied version, the routes ported or left with their reasons, the checks completed, and gaps in the system. Return the structured report at the path the host supplied; the host adds the pull-request link after delivery."
      : "Lead with the version moved to and the routes ported, journey by journey where the routes belong to one. Include the pull-request link, the routes and widths you checked, any design state not yet expressed, and every gap reported to the Design System.",
    __PIN_VERIFY__: published
      ? `3. Run from repository root:\n\n\`\`\`bash\nnpm run timds -- consumer check --base origin/__DEFAULT_BRANCH__ --allow-pin-update ${targetLabel || "<target-label>"}\n\`\`\`\n\n   ${targetLabel ? `Use only the supplied immutable release \`${targetLabel}\`.` : "Replace `<target-label>` with the exact published version the pin moved to."}\n   The opt-in permits only that published version change (never \`current\`\n   or \`latest\`). All other manifest metadata, including the system\n   identity, paths, app commands and scope, must remain unchanged. The base\n   manifest still controls the design surface and protected paths. If the\n   pinned CLI does not recognize the flag, upgrade it through the product's\n   normal reviewed dependency path before using hosted updates. Never weaken\n   or bypass this check.`
      : `3. Keep the submodule's explicit gitlink review and run from repository root:\n\n\`\`\`bash\nnpm run timds -- consumer check --base origin/__DEFAULT_BRANCH__\n\`\`\`\n\n   That check still reports the deliberate gitlink pin move; inspect the\n   exact commit selected and report that diagnostic in the pull request.\n   Resolve every other check failure, including protected paths and\n   design-surface violations. Do not describe that run as green. The\n   published-pin opt-in (\`--allow-pin-update\`) does not apply to submodules,\n   and hosted followers require a published pin: \`npm run timds -- consumer\n   migrate\` replaces the submodule with one at the version the checkout\n   declared, in one reviewable change.`,
  };
}

/**
 * The managed SKILL.md for a consumer manifest. Generic guidance is static;
 * the pin sections follow the manifest's mode (published bundle or git
 * submodule), and `__APPS__` becomes one section per app.
 * `options.defaultBranch` names the pull-request base (default `main`).
 * `options.targetLabel` fixes the published update to one immutable release;
 * `options.delivery: "hosted"` leaves Git delivery to the host and requires it.
 * `options.siteFolder` (workspace form only; default `site`) is the site's
 * folder from the repository root, which every workspace path starts from.
 */
export async function renderConsumerSkill(manifest, options = {}) {
  return renderConsumerSkillFile(CONSUMER_SKILL_NAME, manifest, options);
}

/** Render any consumer skill's SKILL.md for `manifest`: the pin sections, the system, the branch, and the apps. */
export async function renderConsumerSkillFile(skillName, manifest, options = {}) {
  const validated = validateConsumerManifest(manifest);
  if (options.targetLabel !== undefined && (typeof options.targetLabel !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(options.targetLabel) || ["current", "latest"].includes(options.targetLabel) || consumerPinMode(validated.designSystem) !== "published")) throw new Error("A consumer update skill targetLabel must name one immutable published release");
  if (options.delivery !== undefined && !["local", "hosted"].includes(options.delivery)) throw new Error("Consumer skill delivery must be local or hosted");
  if (options.delivery === "hosted" && !options.targetLabel) throw new Error("A hosted consumer update skill requires targetLabel");
  const workspace = consumerPinMode(validated.designSystem) === WORKSPACE_PIN_MODE;
  // Validated even when unused, so a caller's typo fails for every form.
  const workspaceText = workspace || options.siteFolder !== undefined ? workspacePlaceholders(options.siteFolder) : null;
  const source = await fs.readFile(path.join(packageRoot, "skills", skillName, "SKILL.md"), "utf8");
  const binary = options.mode === "binary";
  const invocation = binary ? "timds-cli" : "npm run timds --";
  const designSystemPath = validated.designSystem.path;
  const apps = Object.entries(validated.apps)
    .map(([name, app]) => (workspace ? workspaceAppSection(name, app, workspaceText.__SITE__, invocation) : appSection(name, app, invocation, designSystemPath)))
    .join("\n\n");
  let text = selectSkillBlocks(source, workspace ? "workspace" : "pinned");
  for (const [placeholder, replacement] of Object.entries({ ...descriptionSections(workspace), ...pinSections(validated.designSystem, binary, options), ...updateSections(validated.designSystem, options) })) text = text.replace(placeholder, () => replacement);
  if (binary) {
    text = text.replaceAll("npm run timds --", "timds-cli")
      .replaceAll("fetched by npm install", "fetched by timds-cli consumer sync")
      .replaceAll("fetched by `npm install`", "fetched by `timds-cli consumer sync`")
      .replaceAll("`npm ci` recreates them from the pin", "`timds-cli consumer sync` recreates them from the pin");
    // The submodule has its own installation contract; adopting the product
    // does not migrate that separately pinned repository.
    if (consumerPinMode(validated.designSystem) === "submodule") {
      const dsPath = validated.designSystem.path;
      text = text.replace("matches the pin, then `npm ci` at repository root.", "matches the pin. Use the product install commands declared below.")
        .replace(`Then \`npm --prefix ${dsPath} ci\` and \`npm --prefix ${dsPath} run timds -- check\``, `Build the pin using its own installation record: \`timds-cli check --root ${dsPath}\` with its exact binary release, or \`npm --prefix ${dsPath} ci\` and \`npm --prefix ${dsPath} run timds -- check\` for an npm installation,`)
        .replace(`- After \`npm --prefix ${dsPath} ci\` and\n  \`npm --prefix ${dsPath} run timds -- check\`, the derived layer`, "- After building the pinned system with its own selected toolkit, the derived layer");
    }
    text = text.replace("## Start\n", workspace
      ? "## Start\n\nThis repository selects an exact TimDS executable release in\n`__SYSTEM_PREFIX__.timds/installation.json`. Use `timds-cli` for its TimDS\ncommands; the site keeps its own npm toolchain.\n"
      : "## Start\n\nThis product selects an exact TimDS executable release in `.timds/installation.json`.\nUse `timds-cli` for its TimDS commands; keep the product's declared toolchain.\nA submodule Design System keeps its own installation mode and version.\n");
  }
  if (workspaceText) for (const [placeholder, value] of Object.entries(workspaceText)) text = text.replaceAll(placeholder, () => value);
  return text
    .replaceAll("__SYSTEM_ID__", () => validated.designSystem.systemId)
    .replaceAll("__DESIGN_SYSTEM_PATH__", () => designSystemPath)
    .replaceAll("__DEFAULT_BRANCH__", () => options.defaultBranch || "main")
    .replace("__APPS__", () => apps);
}

/** `.claude/launch.json` configurations for every crawl-mode app with a serve command. */
export async function consumerLaunchConfigurations(manifest) {
  const validated = validateConsumerManifest(manifest);
  const source = await template("consumer-launch.json");
  return Object.entries(validated.apps)
    .filter(([, app]) => app.preview.serve)
    .map(([name, app]) => JSON.parse(source
      .replace("__LAUNCH_NAME__", () => name.replace(/["\\]/g, ""))
      .replace("__RUNTIME_EXECUTABLE__", () => app.preview.serve[0].replace(/["\\]/g, ""))
      .replace("__RUNTIME_ARGS__", () => JSON.stringify(app.preview.serve.slice(1)))
      .replace("__CWD__", () => app.cwd.replace(/["\\]/g, ""))
      .replace("__PORT__", () => String(app.preview.port))));
}

// The update skill's agent interface for a workspace site, which has no
// release to adopt; the pinned forms keep the shipped file as it is.
const WORKSPACE_SKILL_INTERFACE = Object.freeze({
  [CONSUMER_UPDATE_SKILL_NAME]: Object.freeze({
    display_name: "Keep the site in step with its Design System",
    short_description: "Port the article routes and bring the templates forward",
    default_prompt: "Use $timds-update-design-system to port this site's article routes to the Design System and bring its templates forward.",
  }),
});

/**
 * The two consumer skills for this manifest, as `[{ path, content }]` under
 * `.agents/skills/<name>/`: each SKILL.md rendered for the manifest, and the
 * skill's other files as shipped (the update skill's `agents/openai.yaml`
 * names its workspace job in the workspace form).
 */
export async function consumerSkillFiles(manifest, options = {}) {
  const workspace = consumerPinMode(validateConsumerManifest(manifest).designSystem) === WORKSPACE_PIN_MODE;
  const files = [];
  for (const skillName of CONSUMER_SKILL_NAMES) {
    const skillPath = `.agents/skills/${skillName}`;
    files.push({ path: `${skillPath}/SKILL.md`, content: await renderConsumerSkillFile(skillName, manifest, options) });
    const skillRoot = path.join(packageRoot, "skills", skillName);
    const walk = async (directory) => {
      for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) await walk(absolute);
        else if (entry.isFile() && absolute !== path.join(skillRoot, "SKILL.md")) {
          const relative = path.relative(skillRoot, absolute).split(path.sep).join("/");
          let content = await fs.readFile(absolute, "utf8");
          const fields = workspace && relative === "agents/openai.yaml" ? WORKSPACE_SKILL_INTERFACE[skillName] : null;
          if (fields) {
            for (const [field, value] of Object.entries(fields)) {
              const pattern = new RegExp(`^(\\s*${field}: ).*$`, "m");
              if (!pattern.test(content)) throw new Error(`${skillPath}/${relative} has no ${field} to render for a workspace site`);
              content = content.replace(pattern, (_match, prefix) => `${prefix}${JSON.stringify(value)}`);
            }
          }
          files.push({ path: `${skillPath}/${relative}`, content });
        }
      }
    };
    await walk(skillRoot);
  }
  return files;
}

/**
 * Every whole file TimDS manages in a consumer repo for this manifest, as
 * `[{ path, content }]` with repo-relative POSIX paths. `.claude/launch.json`
 * is merged, not owned, so it is not listed (see consumerLaunchConfigurations).
 */
export async function consumerManagedFiles(manifest, options = {}) {
  const files = await consumerSkillFiles(manifest, options);
  files.push({ path: CONSUMER_WORKFLOW_PATH, content: await consumerWorkflow("timds-consumer-preview.yml", options) });
  files.push({ path: CONSUMER_DESIGNER_WORKFLOW_PATH, content: await consumerWorkflow("timds-designer-change.yml", options) });
  files.push({ path: ".github/workflows/timds-designer-run.yml", content: await consumerWorkflow("timds-designer-run.yml", options) });
  const pipeline = await fs.readFile(path.join(packageRoot, "src/consumer-pipeline.mjs"), "utf8");
  const origin = options.portalUrl ? new URL(options.portalUrl).origin : null;
  files.push({ path: ".github/timds/consumer-pipeline.mjs", content: `${pipeline}\nawait runConsumerPipeline(process.argv[2], process.env, ${JSON.stringify(origin)});\n` });
  files.push({ path: ".github/timds/product-build.sh", content: await template("consumer-product-build.sh") });
  const paths = await fs.readFile(path.join(packageRoot, "src/consumer-paths.mjs"), "utf8");
  files.push({ path: ".github/timds/consumer-paths.mjs", content: `${paths}\nawait checkWorkflowPaths(process.argv[2], process.env);\n` });
  return files;
}

/** Binary consumers retain product commands while installing only the pinned CLI for TimDS. */
export async function consumerWorkflow(name, { mode = "npm" } = {}) {
  const source = await template(name);
  if (mode !== "binary") return source;
  const install = await template("consumer-binary-install.yml");
  const designerInstall = `      - name: Prepare the offline editor runtime cache
        run: echo "TIMDS_BINARY_CACHE=$(mktemp -d /tmp/timds-designer-runtime.XXXXXX)" >> "$GITHUB_ENV"
${install}      - name: Verify the editor runtime is ready
        run: timds-cli --version
`;
  return source
    .replace(/      - name: Prepare the pinned toolkit for the designer\n[\s\S]*?(?=      - name: Write the instructions)/, () => designerInstall)
    .replaceAll("npm run timds --", "timds-cli")
    .replaceAll("a published pin is fetched by npm ci", "a published pin is fetched by consumer sync")
    .replaceAll("npm ci fetches the pinned version.", "consumer sync fetches the pinned version.")
    .replaceAll(`$(node -p "require('./timds.consumer.json').designSystem?.path || 'design-system'")`, `$(jq -r '.designSystem.path // "design-system"' timds.consumer.json)`)
    .replaceAll(`$(node -e "process.stdout.write(JSON.stringify(Object.keys(require('./timds.consumer.json').apps)))")`, "$(jq -c '.apps | keys' timds.consumer.json)")
    .replaceAll("          cache: npm\n", "")
    .replace(/      - name: Install the product\n(        shell: [^\n]+\n)        run: npm ci\n/g, (_step, shell) => install.replaceAll("        shell: bash\n", shell))
    .replaceAll("      - run: npm ci\n", install);
}

/**
 * `.mcp.json` servers TimDS manages, keyed by name: the Design System read
 * tools over HTTP at the host. An interactive client authorizes its own OAuth session.
 */
export function consumerMcpServers({ portalUrl } = {}) {
  if (!portalUrl) return {};
  let base;
  try {
    base = new URL(String(portalUrl));
  } catch {
    throw new Error(`--portal-url ${portalUrl} is not a valid URL`);
  }
  if (!["http:", "https:"].includes(base.protocol)) throw new Error("--portal-url must use HTTP or HTTPS");
  return {
    [CONSUMER_MCP_SERVER_NAME]: {
      type: "http",
      url: new URL("/api/timds/mcp", `${base.origin}/`).toString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Planning (all refusals happen before anything is written)

// Every managed file is "unchanged" (already the desired bytes), "created",
// "refreshed" (the on-disk sha256 matches the recorded one, or `force`), or
// "refused" (customized since TimDS wrote it). Callers refuse on any conflict.
async function planManagedFiles(repoRoot, files, recorded, force) {
  const writes = [];
  const conflicts = [];
  const statuses = [];
  for (const file of files) {
    const current = await readText(path.join(repoRoot, file.path));
    if (current === file.content) {
      statuses.push({ path: file.path, status: "unchanged" });
      continue;
    }
    if (current !== null && !force && sha256(current) !== recorded[file.path]) {
      conflicts.push(file.path);
      statuses.push({ path: file.path, status: "refused" });
      continue;
    }
    writes.push(file);
    statuses.push({ path: file.path, status: current === null ? "created" : "refreshed" });
  }
  return { writes, conflicts, statuses };
}

function refuseCustomizedFiles(conflicts, rerun) {
  if (!conflicts.length) return;
  throw new Error(`Refusing to replace customized TimDS consumer files:\n${conflicts.map((file) => `- ${file}`).join("\n")}\nReview them, or rerun ${rerun} with --force to replace them`);
}

async function planPackageJson(repoRoot, force, { published = false, command = "timds consumer init" } = {}) {
  const packagePath = path.join(repoRoot, "package.json");
  const existing = await readJsonFile(packagePath, "package.json");
  const packageJson = existing ? structuredClone(existing) : { name: slug(path.basename(repoRoot)), private: true };
  const identity = runtimeIdentity;
  const releaseRange = toolkitReleaseRange(identity);
  const current = packageJson.devDependencies?.[identity.name] ?? packageJson.dependencies?.[identity.name];
  if (current && !acceptsToolkitReleaseRange(current, identity) && !force) {
    throw new Error(`package.json already declares ${identity.name} as ${current}; rerun ${command} with --force to select ${releaseRange}`);
  }
  if (packageJson.scripts?.timds && packageJson.scripts.timds !== "timds" && !force) {
    throw new Error(`package.json scripts.timds is already ${JSON.stringify(packageJson.scripts.timds)}; rerun ${command} with --force to replace it`);
  }
  if (packageJson.dependencies?.[identity.name]) {
    delete packageJson.dependencies[identity.name];
    if (!Object.keys(packageJson.dependencies).length) delete packageJson.dependencies;
  }
  const selected = current && acceptsToolkitReleaseRange(current, identity) ? current : releaseRange;
  packageJson.scripts = { ...(packageJson.scripts || {}), timds: "timds" };
  if (published) {
    // The bundle arrives with every install. An existing postinstall keeps
    // running after the sync rather than being replaced.
    const postinstall = String(packageJson.scripts.postinstall || "").trim();
    if (!postinstall) packageJson.scripts.postinstall = DEFAULT_POSTINSTALL;
    else if (!postinstall.includes(DEFAULT_POSTINSTALL)) packageJson.scripts.postinstall = `${DEFAULT_POSTINSTALL} && ${postinstall}`;
  }
  packageJson.devDependencies = { ...(packageJson.devDependencies || {}), [identity.name]: selected };
  const content = toJson(packageJson);
  return { packagePath, content, changed: !existing || toJson(existing) !== content, created: !existing };
}

async function planLaunch(repoRoot, desired, recorded, force) {
  const launchPath = path.join(repoRoot, CONSUMER_LAUNCH_PATH);
  const existing = await readJsonFile(launchPath, CONSUMER_LAUNCH_PATH);
  const launch = existing ? structuredClone(existing) : { version: "0.0.1", configurations: [] };
  if (!Array.isArray(launch.configurations)) {
    throw new Error(`${CONSUMER_LAUNCH_PATH} has no configurations array; fix it, then rerun timds consumer init`);
  }
  const kept = [];
  const managed = {};
  const statuses = [];
  for (const entry of desired) {
    managed[entry.name] = sha256(JSON.stringify(entry));
    const index = launch.configurations.findIndex((configuration) => configuration?.name === entry.name);
    if (index === -1) {
      launch.configurations.push(entry);
      statuses.push({ name: entry.name, status: "created" });
      continue;
    }
    const current = launch.configurations[index];
    if (sameJson(current, entry)) {
      statuses.push({ name: entry.name, status: "unchanged" });
      continue;
    }
    if (force || sha256(JSON.stringify(current)) === recorded[entry.name]) {
      launch.configurations[index] = entry;
      statuses.push({ name: entry.name, status: "refreshed" });
      continue;
    }
    kept.push(entry.name);
    statuses.push({ name: entry.name, status: "refused" });
    managed[entry.name] = recorded[entry.name] ?? null;
    if (managed[entry.name] === null) delete managed[entry.name];
  }
  const content = toJson(launch);
  const changed = !existing || toJson(existing) !== content;
  return { launchPath, content, changed, kept, managed, statuses };
}

async function planMcp(repoRoot, desired, recorded, force, preserveLegacyConnector) {
  const mcpPath = path.join(repoRoot, CONSUMER_MCP_PATH);
  const existing = await readJsonFile(mcpPath, CONSUMER_MCP_PATH);
  const config = existing ? structuredClone(existing) : { mcpServers: {} };
  if (config.mcpServers === undefined) config.mcpServers = {};
  if (!config.mcpServers || typeof config.mcpServers !== "object" || Array.isArray(config.mcpServers)) {
    throw new Error(`${CONSUMER_MCP_PATH} has an mcpServers value that is not an object; fix it, then rerun timds consumer init`);
  }
  const installed = config.mcpServers[CONSUMER_MCP_SERVER_NAME];
  const keepLegacy = preserveLegacyConnector && typeof installed?.url === "string" && URL.canParse(installed.url)
    && new URL(installed.url).pathname === "/api/timds/mcp/read";
  if (!Object.keys(desired).length) {
    const statuses = keepLegacy ? [{ name: CONSUMER_MCP_SERVER_NAME, status: "kept-legacy" }] : [];
    return { mcpPath, changed: false, kept: [], managed: recorded, statuses };
  }
  const kept = [];
  const managed = {};
  const statuses = [];
  for (const [name, entry] of Object.entries(desired)) {
    managed[name] = sha256(JSON.stringify(entry));
    if (!Object.hasOwn(config.mcpServers, name)) {
      config.mcpServers[name] = entry;
      statuses.push({ name, status: "created" });
      continue;
    }
    const current = config.mcpServers[name];
    // The former provider's origin cannot identify this installation's new
    // host. Only consumer init with the owner-selected host can move it.
    if (name === CONSUMER_MCP_SERVER_NAME && keepLegacy) {
      if (recorded[name]) managed[name] = recorded[name];
      else delete managed[name];
      statuses.push({ name, status: "kept-legacy" });
      continue;
    }
    if (sameJson(current, entry)) {
      statuses.push({ name, status: "unchanged" });
      continue;
    }
    if (force || sha256(JSON.stringify(current)) === recorded[name]) {
      config.mcpServers[name] = entry;
      statuses.push({ name, status: "refreshed" });
      continue;
    }
    kept.push(name);
    statuses.push({ name, status: "refused" });
    managed[name] = recorded[name] ?? null;
    if (managed[name] === null) delete managed[name];
  }
  const content = toJson(config);
  const changed = !existing || toJson(existing) !== content;
  return { mcpPath, content, changed, kept, managed, statuses };
}

async function planGitignoreLines(repoRoot, lines) {
  const gitignorePath = path.join(repoRoot, ".gitignore");
  const existing = (await readText(gitignorePath)) ?? "";
  const present = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = lines.filter((line) => !present.has(line));
  if (!missing.length) return null;
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  return { path: ".gitignore", content: `${existing}${prefix}${missing.join("\n")}\n` };
}

/**
 * Plan every consumer-managed file and entry for `manifest` against the
 * record of the previous installation. Shared by init and upgrade so both
 * apply the same rules; nothing is written here.
 */
async function planConsumerManagedState(repoRoot, manifest, previous, { defaultBranch, force, portalUrl, preserveLegacyConnector = true, mode = "npm" }) {
  const servers = consumerMcpServers({ portalUrl });
  const mcpPlan = await planMcp(repoRoot, servers, previous.mcpServers || {}, force, preserveLegacyConnector);
  const legacy = mcpPlan.statuses.some(entry => entry.status === "kept-legacy");
  const pipelineOrigin = portalUrl && (!legacy || previous.pipelineOrigin) ? new URL(portalUrl).origin : null;
  const files = await consumerManagedFiles(manifest, { defaultBranch, mode, portalUrl: pipelineOrigin });
  const filePlan = await planManagedFiles(repoRoot, files, previous.managedFiles || {}, force);
  const launchPlan = await planLaunch(repoRoot, await consumerLaunchConfigurations(manifest), previous.launchConfigurations || {}, force);
  return { files, filePlan, launchPlan, mcpPlan, pipelineOrigin };
}

function consumerInstallationRecord(files, launchPlan, mcpPlan, pipelineOrigin) {
  return {
    name: runtimeIdentity.name,
    schemaVersion: 1,
    version: runtimeIdentity.version,
    managedFiles: Object.fromEntries(files.map((file) => [file.path, sha256(file.content)])),
    launchConfigurations: launchPlan.managed,
    mcpServers: mcpPlan.managed,
    pipelineOrigin,
  };
}

/**
 * Refuse when git would leave any of `paths` out of the next commit. Each
 * ignored path is named with the pattern and its source line, so the fix is
 * one edit away; a tracked file matching a pattern is not ignored and passes.
 */
async function refuseIgnoredPaths(repoRoot, paths, command) {
  const ignored = await gitIgnoredPaths(repoRoot, paths);
  if (!ignored.length) return;
  throw new Error(`${command} would write files git ignores, so they would never be committed and a clone could not install TimDS:\n${ignored.map((entry) => `  ${entry.path}  (${entry.source}:${entry.line} ${entry.pattern})`).join("\n")}\nEdit the ignore file so these paths are no longer excluded (a negation such as !/${ignored[0].path} works unless a parent directory is ignored), then rerun ${command}.`);
}

/**
 * Plan init's installation against a supplied manifest without regenerating
 * it or requiring its pin to be in the index yet. Migration uses this before
 * removing the submodule; force applies only to the installation's files.
 */
export async function planConsumerInstallation(repoRoot, manifest, { force = false, portalUrl = null, preserveLegacyConnector = !portalUrl, command = "timds consumer init", mode = null } = {}) {
  await assertBinaryInstallation(repoRoot, { allowNpm: true });
  const validated = validateConsumerManifest(manifest);
  const installationPath = path.join(repoRoot, CONSUMER_INSTALLATION_PATH);
  let installation = (await readJsonFile(installationPath, CONSUMER_INSTALLATION_PATH)) ?? {};
  mode ??= installation.mode === "binary" || isBinaryRuntime() ? "binary" : "npm";
  if (mode === "binary" && installation.consumer && installation.mode !== "binary") {
    throw new Error("This consumer uses an npm installation. Adopt explicitly with timds-cli installation adopt --binary --apply before running binary init.");
  }
  const previous = installation.consumer && typeof installation.consumer === "object" ? installation.consumer : {};
  const defaultBranch = await consumerDefaultBranch(repoRoot);
  const { files, filePlan, launchPlan, mcpPlan, pipelineOrigin } = await planConsumerManagedState(repoRoot, validated, previous, {
    defaultBranch, force, mode, portalUrl: portalUrl ?? await installedPortalUrl(repoRoot), preserveLegacyConnector,
  });
  refuseCustomizedFiles(filePlan.conflicts, command);
  const published = consumerPinMode(validated.designSystem) === "published";
  const packagePlan = mode === "binary" ? { changed: false, created: false } : await planPackageJson(repoRoot, force, { published, command });
  const toolkitLockPlan = published && mode !== "binary" ? await planConsumerToolkitLock(repoRoot) : null;
  const gitignorePlan = await planGitignoreLines(repoRoot, ["node_modules/", ".timds/preview/", ...(published ? [`${validated.designSystem.path}/`] : [])]);
  if (mode === "binary") installation = binaryInstallationRecord(installation);
  installation.consumer = consumerInstallationRecord(files, launchPlan, mcpPlan, pipelineOrigin);
  const writes = [
    ...filePlan.writes,
    ...(packagePlan.changed ? [{ path: "package.json", content: packagePlan.content }] : []),
    ...(launchPlan.changed ? [{ path: CONSUMER_LAUNCH_PATH, content: launchPlan.content }] : []),
    ...(mcpPlan.changed ? [{ path: CONSUMER_MCP_PATH, content: mcpPlan.content }] : []),
    ...(gitignorePlan ? [gitignorePlan] : []),
    { path: CONSUMER_INSTALLATION_PATH, content: toJson(installation) },
  ];
  // The manifest, package, and lock are checked even when unchanged: a kept
  // one that git ignores is as absent from a clone as a new one.
  await refuseIgnoredPaths(repoRoot, [CONSUMER_MANIFEST_FILE, ...(mode === "binary" ? [] : ["package.json"]), ...(toolkitLockPlan ? [toolkitLockPlan.path] : []), ...writes.map((file) => file.path)], command);
  return { writes, mode, defaultBranch, launchPlan, mcpPlan, packagePlan, toolkitLockPlan, installation: installation.consumer };
}

/** Finish dependency preflight before writing a manifest or removing a submodule. */
export async function prepareConsumerInstallation(repoRoot, plan, { skipInstall = false, runNpm = runConsumerNpm, output = () => {} } = {}) {
  if (skipInstall && plan.toolkitLockPlan?.version && plan.toolkitLockPlan.refresh) {
    throw new Error(`${plan.toolkitLockPlan.path} locks ${runtimeIdentity.name}@${plan.toolkitLockPlan.version}, older than the running toolkit ${runtimeIdentity.version}. It must be refreshed before adding the postinstall sync. Rerun timds consumer init without --skip-install using ${runtimeIdentity.name}@${runtimeIdentity.version} (keep any --system, --version, and --url options).`);
  }
  if (!skipInstall && plan.toolkitLockPlan?.refresh) {
    plan.writes.push(await resolveConsumerToolkitLock(repoRoot, plan.packagePlan.content, { lockFile: plan.toolkitLockPlan.path, runNpm, output }));
  }
}

/** Apply the already validated installation plan; never writes the manifest. */
export async function applyConsumerInstallation(repoRoot, plan) {
  for (const file of plan.writes) await writeFile(path.join(repoRoot, file.path), file.content);
  return plan.writes.map((file) => file.path);
}

// ---------------------------------------------------------------------------
// Init

/**
 * The published pin init resolves from `--system`: the version named, or the
 * current published version read from the prefix; `url` only when it is not
 * the default for the system, so the manifest stays minimal.
 */
async function resolvePublishedPin({ system, version, url, fetchImpl }) {
  const systemId = String(system).trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{1,159}$/.test(systemId)) throw new Error(`--system ${system} must be a Design System id such as client/core`);
  const base = url ? String(url).replace(/\/+$/, "") : publishedBaseUrl({ systemId });
  let pinned = version ? String(version).trim() : null;
  if (!pinned) {
    try {
      pinned = (await resolvePublishedBundle({ url: base, version: "current", fetchImpl })).version;
    } catch (error) {
      throw new Error(`Could not read the current published version of ${systemId} at ${base}: ${error.message}\nPass --version to pin one explicitly.`);
    }
    // An unversioned publication names no label; the host that published it does.
    if (!pinned) throw new Error(`The current publication of ${systemId} at ${base} carries no version label. Pass --version with the label its host published it under, or --version current to follow every release.`);
  }
  return { systemId, version: pinned, url: url ? base : null };
}

/**
 * Initialize a consumer repository. Returns what was written; refuses (before
 * writing anything) without a design-system gitlink or a `--system` to pin,
 * on a conflicting toolkit declaration, when git ignores a file it would
 * write, or on customized managed files unless `force`.
 */
export async function initializeConsumer(rootInput = process.cwd(), { force = false, skipInstall = false, portalUrl: selectedHost = null, system = null, version = null, url = null, draftPreview = false, mode = null, fetchImpl = fetch, runNpm = runConsumerNpm, output = () => {} } = {}) {
  const repoRoot = await findGitRoot(rootInput);
  const portalUrl = selectedHost ?? await installedPortalUrl(repoRoot);
  await refuseWorkspaceSite(rootInput, "timds consumer init", (siteRoot) => `${siteRoot} is a site inside a Design System workspace (designSystem.workspace in its ${CONSUMER_MANIFEST_FILE}); it needs no consumer init: it uses the workspace's toolkit and has no pin to install. Check it with timds consumer check --root ${siteRoot}, and keep the toolkit current with timds upgrade at the workspace root.`);
  if (existsSync(path.join(repoRoot, "timds.json"))) {
    throw new Error(`${repoRoot} is a Design System workspace (it holds timds.json); consumer init adopts a product repository that pins a Design System. To give this system its own site, run timds consumer scaffold emdash --workspace here.`);
  }
  const manifestPath = path.join(repoRoot, CONSUMER_MANIFEST_FILE);
  const existingRaw = await readJsonFile(manifestPath, CONSUMER_MANIFEST_FILE);
  const keepManifest = Boolean(existingRaw) && !force;
  const existing = keepManifest ? validateConsumerManifest(existingRaw) : null;
  const designSystemPath = existing ? existing.designSystem.path : DEFAULT_DESIGN_SYSTEM_PATH;

  // Published mode: asked for with --system, or already declared by the kept manifest.
  const published = system
    ? await resolvePublishedPin({ system, version, url, fetchImpl })
    : existing && consumerPinMode(existing.designSystem) === "published" ? { systemId: existing.designSystem.systemId, version: existing.designSystem.version, url: existing.designSystem.url ?? null } : null;
  if (!published && !(await gitlinkCommit(repoRoot, designSystemPath))) {
    throw new Error(`${repoRoot} has no ${designSystemPath} submodule. A TimDS consumer pins its Design System either as a published version:\n  timds consumer init --system <system id>\nor as a git submodule:\n  git submodule add <design-system repository URL> ${designSystemPath}\nthen commit the pin and rerun timds consumer init.`);
  }
  if (published && (await gitlinkCommit(repoRoot, designSystemPath))) {
    throw new Error(`${repoRoot} still carries ${designSystemPath} as a git submodule. Remove it before pinning a published version:\n  git rm -r --cached ${designSystemPath} && rm -rf ${designSystemPath} .git/modules/${designSystemPath}\nand drop its entry from .gitmodules.`);
  }

  let manifest = existingRaw;
  let todos = [];
  let general = [];
  if (!keepManifest) ({ manifest, todos, general } = await buildConsumerManifest(repoRoot, designSystemPath, published));

  let previewPlan = null;
  if (draftPreview) {
    if (!published) throw new Error("--draft-preview requires a published consumer");
    const modulePath = ".timds/draft-preview.mjs";
    const runtime = await fs.readFile(path.join(packageRoot, "src/consumer-draft-preview.mjs"), "utf8");
    const previewOrigin = new URL(portalUrl || DEFAULT_PORTAL_URL).origin;
    const moduleContent = `${runtime}\ninstallDraftPreview(${JSON.stringify({ source: published.systemId, portalUrl: previewOrigin })});\n`;
    const indexPath = path.join(repoRoot, "index.html");
    const html = await fs.readFile(indexPath, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (html !== null && !html.includes('data-timds-draft-preview') && !html.includes('</head>')) throw new Error("index.html has no </head> for the optional draft preview module");
    previewPlan = { modulePath, moduleContent, html: html !== null && !html.includes('data-timds-draft-preview') ? html.replace('</head>', `<script type="module" data-timds-draft-preview src="/${modulePath}"></script>\n</head>`) : null };
    const old = await fs.readFile(path.join(repoRoot, modulePath), 'utf8').catch(() => null);
    if (old && old !== moduleContent && !force) throw new Error(`${modulePath} already exists; use --force to replace this preview module`);
    await refuseIgnoredPaths(repoRoot, [modulePath, ...(previewPlan.html ? ['index.html'] : [])], 'timds consumer init');
  }
  const plan = await planConsumerInstallation(repoRoot, manifest, { force, portalUrl, preserveLegacyConnector: !selectedHost, mode });
  const { defaultBranch, launchPlan, mcpPlan, packagePlan } = plan;
  const binary = plan.mode === "binary";
  const invocation = binary ? "timds-cli" : "npm run timds --";
  await prepareConsumerInstallation(repoRoot, plan, { skipInstall, runNpm, output });

  const written = [];
  if (previewPlan) {
    await writeFile(path.join(repoRoot, previewPlan.modulePath), previewPlan.moduleContent);
    written.push(previewPlan.modulePath);
    if (previewPlan.html) { await writeFile(path.join(repoRoot, "index.html"), previewPlan.html); written.push("index.html"); }
    else output(`Import ${previewPlan.modulePath} from the browser entry to enable ?timds_draft=NAME overrides after pinned styles.`);
  }
  if (!keepManifest) {
    await writeFile(manifestPath, toJson(manifest));
    written.push(CONSUMER_MANIFEST_FILE);
  }
  written.push(...await applyConsumerInstallation(repoRoot, plan));
  // After every write succeeded: the link is not a managed file, so a
  // migration's rollback need not know about it.
  const skillsLink = await linkClaudeSkills(repoRoot);
  if (skillsLink) written.push(path.relative(repoRoot, skillsLink).split(path.sep).join("/"));

  output(keepManifest
    ? `Kept the existing ${CONSUMER_MANIFEST_FILE}; rerun with --force to regenerate it from the app folders.`
    : `Wrote ${CONSUMER_MANIFEST_FILE} for ${Object.keys(manifest.apps).join(", ")}.`);
  for (const file of written) output(`  ${file}`);
  for (const name of launchPlan.kept) {
    output(`Kept the customized "${name}" entry in ${CONSUMER_LAUNCH_PATH}; rerun with --force to replace it.`);
  }
  for (const name of mcpPlan.kept) {
    output(`Kept the customized "${name}" server in ${CONSUMER_MCP_PATH}; rerun with --force to replace it.`);
  }

  if (!skipInstall && (packagePlan.changed || plan.toolkitLockPlan?.refresh)) {
    // npm install may prefer the older node_modules resolution under the
    // bounded range. Published consumers must install the lock we selected.
    const installCommand = plan.toolkitLockPlan ? "ci" : "install";
    output(`Running npm ${installCommand} to install @dtconcepts/timds from the lockfile...`);
    try {
      await runNpm("npm", [installCommand], { cwd: repoRoot, maxBuffer: 20_000_000 });
    } catch (error) {
      throw new Error(`npm ${installCommand} failed in ${repoRoot}:\n${(error.stderr || error.stdout || error.message).trim().split("\n").slice(-20).join("\n")}\nFix the error and run npm ${installCommand}; the TimDS files are already in place.`, { cause: error });
    }
  }
  // Confirm the bundle even when no install was needed on a rerun.
  let synced = null;
  if (published && !skipInstall) synced = await syncConsumerBundle(repoRoot, { fetchImpl, output });

  const checklist = [
    ...general,
    ...todos.flatMap(({ app, items }) => items.map((item) => `${app}: ${item}`)),
    ...(published
      ? [
        `${designSystemPath}/ is the published bundle of ${published.systemId} at ${published.version === "current" ? "the current release" : `version ${published.version}`}, fetched by ${binary ? "timds-cli consumer sync" : "npm install (postinstall)"} and ignored by git; never commit it. Move the pin with ${invocation} consumer update [VERSION]`,
        ...(skipInstall ? [`Run ${binary ? "timds-cli consumer sync" : "npm install (or npm run timds -- consumer sync)"} to fetch the bundle into ${designSystemPath}/`] : []),
      ]
      : []),
    "Automatic previews are off by default; to enable them, set TIMDS_PREVIEWS_ENABLED to true. For host Access authentication, rerun consumer init --portal-url HOST and set the TIMDS_PORTAL_URL repository variable to that exact HTTPS origin. Store the service-token pair or legacy TIMDS_ACCESS_TOKEN in the default-branch timds-pipeline environment",
    ...(published
      ? []
      : ["For previews or designer changes: add DESIGN_SYSTEM_DEPLOY_KEY (read-only deploy key on the Design System repository) or TIMDS_CONSUMER_SUBMODULE_TOKEN (contents:read on it) so CI can check out the private submodule"]),
    "For designer changes: add the OPENAI_API_KEY repository or organization secret so the designer-change workflow can run Codex through the OpenAI API",
    `For designer changes: create the ${CONSUMER_DESIGN_CHANGE_LABEL} label, set the TIMDS_DESIGNER_BOTS repository variable to the TimDS portal's GitHub App bot login (comma-separated if more than one), and allow GitHub Actions to create pull requests (Settings > Actions > General)`,
    mcpPlan.statuses.some(entry => entry.status === "kept-legacy") ? `To move the legacy connector and configure host authentication, rerun ${invocation} consumer init --portal-url HOST.` : portalUrl ? `Authorize the ${CONSUMER_MCP_SERVER_NAME} connector in your MCP client at its configured origin.` : `To install the optional ${CONSUMER_MCP_SERVER_NAME} connector, rerun ${invocation} consumer init --portal-url HOST with your TimDS host origin.`,
    `After editing ${CONSUMER_MANIFEST_FILE}, rerun timds consumer init so the skill's product section and the launch entries match it`,
    `Commit ${CONSUMER_MANIFEST_FILE}, ${binary ? "the exact executable pin" : "package.json, the lockfile"}, and the managed files; then run ${invocation} consumer check`,
  ];
  output("");
  output("For the developer to confirm:");
  for (const item of checklist) output(`- ${item}`);

  return {
    repoRoot,
    manifestPath,
    manifest,
    keptManifest: keepManifest,
    defaultBranch,
    written,
    todos: checklist,
    keptLaunchConfigurations: launchPlan.kept,
    keptMcpServers: mcpPlan.kept,
    installation: plan.installation,
    published,
    synced,
  };
}

// ---------------------------------------------------------------------------
// Upgrade

/** Preserve the installed origin on reruns. A new connector needs a configured host. */
async function installedPortalUrl(repoRoot) {
  const installation = await readJsonFile(path.join(repoRoot, CONSUMER_INSTALLATION_PATH), CONSUMER_INSTALLATION_PATH);
  const previous = installation?.consumer;
  if (!previous) return process.env.TIMDS_PORTAL_URL || null;
  // A recorded null is a local-only installation. Changing the shell's host
  // must not enable a connector or redirect a future pipeline upload.
  if (Object.hasOwn(previous, "pipelineOrigin")) return previous.pipelineOrigin;
  const config = await readJsonFile(path.join(repoRoot, CONSUMER_MCP_PATH), CONSUMER_MCP_PATH);
  const connector = config?.mcpServers?.[CONSUMER_MCP_SERVER_NAME];
  // A previously recorded, unmodified connector can supply its owner's selection.
  // A customized connector has no authority to redirect the workflow credential.
  if (!connector || sha256(JSON.stringify(connector)) !== previous.mcpServers?.[CONSUMER_MCP_SERVER_NAME] || !URL.canParse(connector.url)) return null;
  const parsed = new URL(connector.url);
  return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : null;
}

/**
 * `timds upgrade` in a consumer repository: refresh every consumer-managed
 * file and entry with this toolkit's templates, by the rules init applies
 * (identical: unchanged; recorded hash matches: refreshed; customized: refused
 * unless `force`, launch and MCP entries kept), then rewrite
 * `installation.consumer`. A file a previous release managed and this one no
 * longer ships is removed when unmodified. Never regenerates
 * `timds.consumer.json`, never edits package.json or product source, and never
 * runs an install (`upgrade --version` in upgrade.mjs does that, then calls
 * the newly installed CLI, which lands here).
 */
export async function upgradeConsumer(rootInput = process.cwd(), { force = false, output = () => {} } = {}) {
  await refuseWorkspaceSite(rootInput, "timds upgrade");
  const repoRoot = await findGitRoot(rootInput);
  await assertBinaryInstallation(repoRoot);
  const manifest = await readJsonFile(path.join(repoRoot, CONSUMER_MANIFEST_FILE), CONSUMER_MANIFEST_FILE);
  if (!manifest) throw new Error(`No ${CONSUMER_MANIFEST_FILE} at ${repoRoot}. Run timds consumer init to adopt TimDS in this product repository.`);
  validateConsumerManifest(manifest);
  const installationPath = path.join(repoRoot, CONSUMER_INSTALLATION_PATH);
  let installation = (await readJsonFile(installationPath, CONSUMER_INSTALLATION_PATH)) ?? {};
  const mode = installation.mode === "binary" ? "binary" : "npm";
  const previous = installation.consumer;
  if (!previous || typeof previous !== "object" || Array.isArray(previous)) {
    throw new Error(`${repoRoot} has no TimDS consumer installation record (consumer in ${CONSUMER_INSTALLATION_PATH}). Run timds consumer init first; upgrade only refreshes the files init installed.`);
  }
  const defaultBranch = await consumerDefaultBranch(repoRoot);
  const portalUrl = await installedPortalUrl(repoRoot);
  const { files, filePlan, launchPlan, mcpPlan, pipelineOrigin } = await planConsumerManagedState(repoRoot, manifest, previous, { defaultBranch, force, portalUrl, mode });
  refuseCustomizedFiles(filePlan.conflicts, "timds upgrade");
  await refuseIgnoredPaths(repoRoot, [
    ...filePlan.writes.map((file) => file.path),
    ...(launchPlan.changed ? [CONSUMER_LAUNCH_PATH] : []),
    ...(mcpPlan.changed ? [CONSUMER_MCP_PATH] : []),
    CONSUMER_INSTALLATION_PATH,
  ], "timds upgrade");

  const shipped = new Set(files.map((file) => file.path));
  const retired = [];
  for (const [relative, recordedHash] of Object.entries(previous.managedFiles || {})) {
    // Only paths inside the consumer-managed boundary are ever removed.
    const managedPath = CONSUMER_SKILL_NAMES.some((name) => relative.startsWith(`.agents/skills/${name}/`)) || relative.startsWith(".github/workflows/timds-");
    if (shipped.has(relative) || !managedPath || relative.split("/").includes("..")) continue;
    const current = await readText(path.join(repoRoot, relative));
    if (current === null) continue;
    retired.push({ path: relative, status: force || sha256(current) === recordedHash ? "removed" : "kept" });
  }

  for (const file of filePlan.writes) await writeFile(path.join(repoRoot, file.path), file.content);
  await linkClaudeSkills(repoRoot);
  for (const file of retired.filter((entry) => entry.status === "removed")) await fs.rm(path.join(repoRoot, file.path), { force: true });
  if (launchPlan.changed) await writeFile(launchPlan.launchPath, launchPlan.content);
  if (mcpPlan.changed) await writeFile(mcpPlan.mcpPath, mcpPlan.content);
  if (mode === "binary") installation = binaryInstallationRecord(installation);
  installation.consumer = consumerInstallationRecord(files, launchPlan, mcpPlan, pipelineOrigin);
  await writeFile(installationPath, toJson(installation));

  const previousVersion = typeof previous.version === "string" ? previous.version : "unknown";
  output(`TimDS consumer files upgraded for ${repoRoot}`);
  output(`Toolkit: ${previousVersion} -> ${runtimeIdentity.version}`);
  for (const { path: relative, status } of filePlan.statuses) output(`  ${status.padEnd(9)} ${relative}`);
  for (const { path: relative, status } of retired) {
    output(status === "removed"
      ? `  removed   ${relative} (no longer shipped by TimDS)`
      : `  kept      ${relative} (no longer shipped by TimDS, customized; delete it when it is no longer needed)`);
  }
  for (const { name, status } of launchPlan.statuses) {
    output(`  ${status.padEnd(9)} ${CONSUMER_LAUNCH_PATH} entry "${name}"${status === "refused" ? " (customized; rerun timds upgrade --force to replace it)" : ""}`);
  }
  for (const { name, status } of mcpPlan.statuses) {
    output(`  ${status.padEnd(9)} ${CONSUMER_MCP_PATH} server "${name}"${status === "kept-legacy" ? " (run timds consumer init --portal-url HOST to move this connector)" : status === "refused" ? " (customized; rerun timds upgrade --force to replace it)" : ""}`);
  }
  output(`Review the diff, then commit the managed files and ${CONSUMER_INSTALLATION_PATH}.`);

  return {
    repoRoot,
    previousVersion,
    version: runtimeIdentity.version,
    files: [...filePlan.statuses, ...retired],
    launchConfigurations: launchPlan.statuses,
    mcpServers: mcpPlan.statuses,
    installation: installation.consumer,
  };
}

/** Explicitly adopt the binary managed boundary; product source, package hooks and pins stay authored. */
export async function adoptConsumerBinary(rootInput = process.cwd(), { apply = false, force = false, output = () => {} } = {}) {
  await refuseWorkspaceSite(rootInput, "timds-cli installation adopt --binary");
  const repoRoot = await findGitRoot(rootInput);
  const manifest = await readJsonFile(path.join(repoRoot, CONSUMER_MANIFEST_FILE), CONSUMER_MANIFEST_FILE);
  if (!manifest) throw new Error(`No ${CONSUMER_MANIFEST_FILE} at ${repoRoot}. Run timds-cli consumer init first.`);
  validateConsumerManifest(manifest);
  const installation = (await readJsonFile(path.join(repoRoot, CONSUMER_INSTALLATION_PATH), CONSUMER_INSTALLATION_PATH)) ?? {};
  if (!installation.consumer) throw new Error("This product has no consumer installation record; run consumer init before adopting its managed files.");
  const selected = await readBinaryInstallation(repoRoot);
  if (selected && selected.version !== runtimeIdentity.version) throw new Error(`Workspace already selects ${selected.version}; use timds-cli upgrade --version ${runtimeIdentity.version} to change releases.`);
  const { files, filePlan, launchPlan, mcpPlan, pipelineOrigin } = await planConsumerManagedState(repoRoot, manifest, installation.consumer, {
    defaultBranch: await consumerDefaultBranch(repoRoot), force, portalUrl: await installedPortalUrl(repoRoot), mode: "binary",
  });
  refuseCustomizedFiles(filePlan.conflicts, "timds-cli installation adopt --binary --apply");
  const next = binaryInstallationRecord(installation);
  next.consumer = consumerInstallationRecord(files, launchPlan, mcpPlan, pipelineOrigin);
  const writes = [
    ...filePlan.writes,
    ...(launchPlan.changed ? [{ path: CONSUMER_LAUNCH_PATH, content: launchPlan.content }] : []),
    ...(mcpPlan.changed ? [{ path: CONSUMER_MCP_PATH, content: mcpPlan.content }] : []),
    ...(toJson(next) !== toJson(installation) ? [{ path: CONSUMER_INSTALLATION_PATH, content: toJson(next) }] : []),
  ];
  await refuseIgnoredPaths(repoRoot, writes.map(file => file.path), "timds-cli installation adopt --binary");
  for (const file of writes) output(`  ${apply ? "write" : "would write"} ${file.path}`);
  if (apply) {
    // Restore the whole managed plan if a write fails; no package-manager or
    // product script runs during adoption.
    const previous = await Promise.all(writes.map(file => readText(path.join(repoRoot, file.path))));
    try {
      for (const file of writes) await writeFile(path.join(repoRoot, file.path), file.content);
    } catch (error) {
      for (let index = writes.length - 1; index >= 0; index -= 1) {
        const file = path.join(repoRoot, writes[index].path);
        if (previous[index] === null) await fs.rm(file, { force: true });
        else await writeFile(file, previous[index]);
      }
      throw error;
    }
  }
  output(`Consumer toolkit release: ${runtimeIdentity.version}; product commands and npm hooks keep their declared toolchain.`);
  if (!apply) output("Review these paths, then run timds-cli installation adopt --binary --apply.");
  return { repoRoot, changed: writes.length > 0, applied: apply, files: writes.map(file => file.path), installation: next };
}

function parseInitArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("-")) throw new Error(`Unexpected argument ${value}\n${INIT_HELP}`);
    const [rawName, inlineValue] = value.replace(/^--?/, "").split("=", 2);
    const name = rawName.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
    if (["force", "help", "skipInstall", "draftPreview"].includes(name)) {
      options[name] = true;
      continue;
    }
    if (!["root", "portalUrl", "system", "version", "url"].includes(name)) throw new Error(`Unknown option --${rawName}\n${INIT_HELP}`);
    const next = inlineValue ?? argv[index + 1];
    if (next === undefined || String(next).startsWith("-")) throw new Error(`--${rawName} requires a value`);
    options[name] = next;
    if (inlineValue === undefined) index += 1;
  }
  if ((options.version || options.url) && !options.system) throw new Error(`--version and --url apply with --system\n${INIT_HELP}`);
  return options;
}

/** `timds consumer init [--root PATH] [--system ID] [--version VERSION] [--url URL] [--force] [--skip-install] [--portal-url URL] [--draft-preview]` */
export async function runConsumerInit(args = [], { output = (message = "") => process.stdout.write(`${message}\n`) } = {}) {
  const options = parseInitArguments(args);
  if (options.help) {
    output(INIT_HELP);
    return null;
  }
  return initializeConsumer(options.root || process.cwd(), {
    force: Boolean(options.force),
    skipInstall: Boolean(options.skipInstall),
    draftPreview: options.draftPreview,
    ...(options.portalUrl ? { portalUrl: options.portalUrl } : {}),
    ...(options.system ? { system: options.system } : {}),
    ...(options.version ? { version: options.version } : {}),
    ...(options.url ? { url: options.url } : {}),
    output,
  });
}
