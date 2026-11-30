import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkWorkspace,
  runCli,
  runWithOutputSink,
  createPlumbingPrompt,
  createPreviewServer,
  initializeDesigns,
  initializeRepository,
  loadWorkspace,
  submitWorkspace,
  syncStarterWorkspace,
  upgradeRepository,
  validateArtifact,
  validateManifest,
  isUpgradeWritePath,
  upgradeWriteBoundary,
  workspaceCommandEnvironment,
} from "./core.mjs";
import { VIDEO_HELP } from "./video.mjs";
import { byTag, classList, findAll, findOne, hasClass, parseHtml, textOf } from "./html.mjs";
import { describeStarterSync, forceReplaceable, starterManagedFragments, starterPlumbingFiles } from "./starter.mjs";
import { prepareMergeRelease } from "../templates/starter/scripts/prepare-merge-release.mjs";
import {
  addMediaFile,
  backfillMediaMetadata,
  localMediaResponse,
  publishStagedMedia,
  readMediaCatalog,
  resolveMediaSource,
  validateMediaCatalog,
} from "./media.mjs";

const VIDEO_METADATA = { codec: "h264", durationSeconds: 5.042, frameRate: 24, height: 1080, width: 1920 };

// Read from the manifest rather than hardcoding: these assertions describe the
// version the toolkit installs, which changes on every release.
const toolkitVersion = JSON.parse(
  await fs.readFile(new URL("../package.json", import.meta.url), "utf8"),
).version;

const templatesRoot = fileURLToPath(new URL("../templates/", import.meta.url));
// A scaffold in a temporary folder has no node_modules: the stub scripts find
// the renderer the way they do under timds check before the first install.
const viewerEnv = workspaceCommandEnvironment();
// The starter's sample website design: every route with its states, in the
// order designs.json lists them. The article and topic slugs are fixed sample
// routes a site scaffold seeds, so a preview pairs each with its design.
const STARTER_DESIGN_ROUTES = [
  ["/", ["default"]],
  ["/404", ["default"]],
  ["/about", ["default"]],
  ["/articles", ["default", "empty"]],
  ["/articles/example-article", ["default"]],
  ["/contact", ["default", "sent"]],
  ["/privacy", ["default"]],
  ["/terms", ["default"]],
  ["/topics/example-topic", ["default"]],
];


function gitInit(repoRoot) {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repoRoot });
  execFileSync("git", ["config", "user.email", "timds-test@example.com"], { cwd: repoRoot });
  execFileSync("git", ["config", "user.name", "TimDS Test"], { cwd: repoRoot });
}

function commitAll(repoRoot, message) {
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-q", "-m", message], { cwd: repoRoot, stdio: "ignore" });
}

/** Run a `--json` CLI command that must reject, and return the error receipt it printed. */
async function jsonFailure(argv, expected) {
  const lines = [];
  await assert.rejects(runWithOutputSink((line) => lines.push(line), () => runCli(argv)), expected);
  return JSON.parse(lines.join("\n"));
}

/**
 * Leave the committed tokens.json aggregate stale: a token group changes
 * without the aggregate being regenerated, as an editor may commit it. Any
 * default workspace load rewrites tokens.json, so a refusal that loaded the
 * workspace first would leave the tree dirty.
 */
async function staleAggregates(repoRoot) {
  const file = path.join(repoRoot, "tokens/space.json");
  const group = JSON.parse(await fs.readFile(file, "utf8"));
  group["1"].value = "0.3rem";
  await writeJson(file, group);
}

/**
 * Rewind a fresh standalone scaffold to a system recorded at the current
 * starter level under a release whose scaffold had only the Brand and Web
 * views: no Digital, Social, Print or Use views, no format catalog, composer
 * or canvas stylesheet, and a record whose baseline and files say so. This is
 * the shape every system has when a later release adds managed views.
 */
async function rewindStarter(repoRoot) {
  const added = ["digital", "social", "print", "use"];
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const site = JSON.parse(await read("src/site.json"));
  const earlier = { views: site.views.filter((view) => !added.includes(view.id)) };
  await writeJson(path.join(repoRoot, "src/site.json"), earlier);
  for (const relative of ["src/formats.json", "src/scripts/compose.js", "src/styles/canvas.css", ...added.map((view) => `src/pages/${view}`)]) {
    await fs.rm(path.join(repoRoot, relative), { force: true, recursive: true });
  }
  // The overview of that release linked only its own pages.
  await fs.writeFile(path.join(repoRoot, "src/pages/index.html"), '<span class="eyebrow">Overview</span>\n<h1 class="page-title">{{name}}</h1>\n<section class="block" id="map"><h2 class="h2">Every page</h2>{{sitemap}}</section>\n');
  await fs.writeFile(path.join(repoRoot, "src/layout.html"), (await read("src/layout.html")).replace(/\n\s*<link rel="stylesheet" href="\/styles\/canvas\.css">/, ""));
  const record = JSON.parse(await read(".timds/starter.json"));
  record.baseline = { site: earlier, formats: {} };
  record.files = Object.fromEntries(Object.entries(record.files).filter(([relative]) => !["src/scripts/compose.js", "src/styles/canvas.css"].includes(relative) && !added.some((view) => relative.startsWith(`src/pages/${view}/`))));
  delete record.plumbing;
  record.version = "0.1.0";
  await writeJson(path.join(repoRoot, ".timds/starter.json"), record);
}

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "timds-cli-"));
  t.after(() => fs.rm(directory, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 }));
  return fs.realpath(directory);
}

async function writeJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function createDesignSystemRepo(t, { broken = false } = {}) {
  const repoRoot = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "timds-test@example.com"], { cwd: repoRoot });
  execFileSync("git", ["config", "user.name", "TimDS Test"], { cwd: repoRoot });
  await fs.writeFile(path.join(repoRoot, "README.md"), "# Test\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initial"], { cwd: repoRoot, stdio: "ignore" });
  await writeJson(path.join(repoRoot, "design-system", "timds.json"), {
    artifact: { entry: "index.html" },
    name: "Test Design System",
    schemaVersion: 2,
    systemId: "test/core",
    version: "1.0.0",
    workspace: {},
  });
  await writeJson(path.join(repoRoot, "design-system", "tokens.json"), {});
  await fs.mkdir(path.join(repoRoot, "design-system", "dist", "assets"), { recursive: true });
  await fs.writeFile(
    path.join(repoRoot, "design-system", "dist", "index.html"),
    `<link rel="stylesheet" href="/assets/site.css"><main>${broken ? '<img src="/missing.png">' : "Ready"}</main>`,
    "utf8",
  );
  await fs.writeFile(path.join(repoRoot, "design-system", "dist", "assets", "site.css"), ":root{--brand:#123}body{color:var(--brand)}\n", "utf8");
  return repoRoot;
}

test("validates schema 2 manifests with argv workspace commands", () => {
  const manifest = validateManifest({
    artifact: { entry: "index.html" },
    name: "Acme Design System",
    schemaVersion: 2,
    systemId: "acme/core",
    version: "2.1.0",
    workspace: { build: ["npm", "run", "build"] },
  });
  assert.deepEqual(manifest.workspace.build, ["npm", "run", "build"]);
  assert.equal(manifest.artifact.entry, "index.html");
});

test("validates brand roles in the manifest and defaults them to empty", () => {
  const base = { artifact: { entry: "index.html" }, name: "Roles", schemaVersion: 2, systemId: "roles/core", version: "1.0.0", workspace: {} };
  assert.deepEqual(validateManifest(base).brand, { guidance: {}, roles: {} });
  assert.deepEqual(validateManifest({ ...base, brand: { roles: { "color.accent": "--gold-300" } } }).brand.roles, { "color.accent": "--gold-300" });
  assert.throws(() => validateManifest({ ...base, brand: { roles: { accent: "--gold-300" } } }), /brand\.roles accent must be color\.<name> or font\.<name>/);
  assert.throws(() => validateManifest({ ...base, brand: "roles" }), /timds\.json brand must be/);
  assert.deepEqual(validateManifest({ ...base, brand: { guidance: { voice: "brand/voice" } } }).brand.guidance, { voice: ["brand/voice"] });
  assert.throws(() => validateManifest({ ...base, brand: { guidance: { voice: ["brand/voice#a b"] } } }), /must be page or page#block/);
});

test("validates explicit native HMR without adding a workspace command", () => {
  const base = { name: "Live preview", systemId: "example/core", version: "1.0.0", workspace: { dev: ["npm", "run", "dev"] } };
  assert.equal(validateManifest(base).live, null);
  assert.equal(validateManifest({ ...base, live: null }).live, null);
  const live = { strategy: "hmr", restartOn: ["astro.config.mjs", "scripts/contract-tokens.mjs", "astro.config.mjs"] };
  const normalized = validateManifest({ ...base, live });
  assert.deepEqual(normalized.live, { strategy: "hmr", restartOn: ["astro.config.mjs", "scripts/contract-tokens.mjs"] });
  assert.deepEqual(normalized.workspace.dev, ["npm", "run", "dev"]);
  assert.equal(normalized.workspace.live, undefined);
  assert.equal(live.restartOn.length, 3, "normalization never mutates authored configuration");
  assert.deepEqual(validateManifest({ ...base, live: { strategy: "hmr", restartOn: [] } }).live.restartOn, []);
  for (const value of [true, [], "hmr", {}, { strategy: "restart", restartOn: [] }, { strategy: "hmr" }, { strategy: "hmr", restartOn: "config.mjs" }, { strategy: "hmr", restartOn: Array(101).fill("config.mjs") }]) {
    assert.throws(() => validateManifest({ ...base, live: value }), /timds\.json live/);
  }
  for (const relative of ["", null, 2, "/tmp/config", "../config", "src/../config", "./config", "src//config", "src/", "C:/config", "src\\config", "src/*.json", "config?.mjs", "[config].mjs", "{a,b}.mjs", "bad\0path", "bad\npath", "bad\u007fpath", "a".repeat(501)]) {
    assert.throws(() => validateManifest({ ...base, live: { strategy: "hmr", restartOn: [relative] } }), /exact relative paths/, String(relative));
  }
});

test("workspace checks retain live configuration and leave the source manifest byte exact", async (t) => {
  const root = await createDesignSystemRepo(t);
  const manifestPath = path.join(root, "design-system", "timds.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.live = { strategy: "hmr", restartOn: ["scripts/contract-tokens.mjs"] };
  await writeJson(manifestPath, manifest);
  const before = await fs.readFile(manifestPath, "utf8");
  assert.deepEqual((await loadWorkspace(root)).manifest.live, manifest.live);
  await checkWorkspace(root, { skipBuild: true });
  assert.equal(await fs.readFile(manifestPath, "utf8"), before);
});

test("release preparation preserves the raw live declaration while advancing only the manifest version", () => {
  const timdsJson = '{\n  "version": "1.0.0",\n  "live": { "strategy": "hmr", "restartOn": ["scripts/compiler.mjs"] }\n}\n';
  const result = prepareMergeRelease({
    timdsJson,
    previousVersion: "1.0.0",
    packageJson: '{"version":"1.0.0"}',
    packageLock: '{"version":"1.0.0","packages":{"":{"version":"1.0.0"}}}',
    changelog: "# Changelog\n\n## Unreleased\n\n- Enable native preview updates.\n\n## 1.0.0\n\n- Initial.\n",
    now: new Date("2026-10-13T00:00:00Z"),
  });
  assert.equal(result.files["timds.json"], timdsJson.replace('"1.0.0"', '"2026.10.13-1"'));
});

test("rejects shell-string workspace commands", () => {
  assert.throws(
    () => validateManifest({
      artifact: { entry: "index.html" },
      name: "Unsafe",
      schemaVersion: 2,
      systemId: "unsafe/core",
      version: "1.0.0",
      workspace: { build: "npm run build" },
    }),
    /non-empty string array/,
  );
});

test("rejects unsafe artifact publication refs", () => {
  assert.throws(
    () => validateManifest({
      artifact: { entry: "index.html", publishRef: "release/../main" },
      name: "Unsafe",
      schemaVersion: 2,
      systemId: "unsafe/core",
      version: "1.0.0",
      workspace: {},
    }),
    /safe Git ref/,
  );
});

test("validates a linked consumer repository contract", () => {
  const manifest = validateManifest({
    artifact: { entry: "index.html", publishRef: "timds-published" },
    consumer: {
      branch: "master",
      path: "design-system",
      repository: "Acme-Co/acme-site",
    },
    name: "WPL Design System",
    schemaVersion: 2,
    systemId: "wpl-design-system/core",
    version: "0.1.0",
    workspace: {},
  });
  assert.deepEqual(manifest.consumer, {
    branch: "master",
    path: "design-system",
    repository: "Acme-Co/acme-site",
  });
  assert.throws(
    () => validateManifest({
      artifact: { entry: "index.html" },
      consumer: { repository: "not-a-repository" },
      name: "Unsafe",
      schemaVersion: 2,
      systemId: "unsafe/core",
      version: "1.0.0",
      workspace: {},
    }),
    /OWNER\/REPOSITORY/,
  );
});

test("validates stable media catalog records and rejects signed URLs", () => {
  const asset = {
    bytes: 24,
    contentType: "image/png",
    filename: "portrait.png",
    id: "asset_12345678",
    key: "attorney-portrait",
    kind: "image",
    publicUrl: "https://assets.timds.com/clients/example/portrait.png",
    sha256: "a".repeat(64),
    tags: ["portrait"],
    title: "Attorney portrait",
  };
  assert.equal(validateMediaCatalog({ assets: [asset], schemaVersion: 2 }).assets[0].key, asset.key);
  const video = validateMediaCatalog({
    assets: [{ ...asset, contentType: "video/mp4", filename: "clip.mp4", kind: "video", ...VIDEO_METADATA }],
    schemaVersion: 2,
  }).assets[0];
  assert.deepEqual(
    { codec: video.codec, durationSeconds: video.durationSeconds, frameRate: video.frameRate, height: video.height, width: video.width },
    VIDEO_METADATA,
  );
  assert.throws(
    () => validateMediaCatalog({ assets: [{ ...asset, durationSeconds: 0 }], schemaVersion: 2 }),
    /durationSeconds is invalid/,
  );
  assert.throws(
    () => validateMediaCatalog({
      assets: [{ ...asset, publicUrl: `${asset.publicUrl}?X-Amz-Signature=temporary` }],
      schemaVersion: 2,
    }),
    /expiring storage signature/,
  );
});

test("init --json emits one parseable result and sends build progress to stderr", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-init-json-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  const cli = fileURLToPath(new URL("../bin/timds.mjs", import.meta.url));
  // The result includes the validated artifact's file buffers; the richer
  // derived layer exceeds execFileSync's default 1 MiB output limit.
  const stdout = execFileSync(process.execPath, [cli, "init", "--standalone", "--root", root, "--name", 'JSON "system"', "--system-id", "test/json-output", "--description", "Worker contract", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 });
  const result = JSON.parse(stdout);
  assert.equal(result.manifest.systemId, "test/json-output");
  assert.equal(result.manifest.name, 'JSON "system"');
  assert.ok(result.initializedArtifact);
});

test("stages media outside Git then publishes only its stable public record", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const filePath = path.join(repoRoot, "full-resolution.png");
  await fs.writeFile(filePath, Buffer.from("full-resolution-image"));
  const workspace = await checkWorkspace(repoRoot, { skipBuild: true });
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ method: options.method || "GET", url: String(url) });
    if (String(url).endsWith("/api/operator/design-system-assets/uploads")) {
      return Response.json({
        asset: { id: "asset_12345678", kind: "image", publicUrl: "https://assets.timds.test/test/full-resolution.png" },
        upload: {
          completeUrl: "https://timds.test/api/operator/design-system-assets/uploads/upload-1/complete",
          headers: { "x-amz-meta-sha256": "accepted" },
          method: "single",
          url: "https://r2.test/object",
        },
      });
    }
    if (String(url) === "https://r2.test/object") return new Response(null, { status: 200 });
    if (String(url).endsWith("/complete")) {
      return Response.json({ asset: { id: "asset_12345678", kind: "image", publicUrl: "https://assets.timds.test/test/full-resolution.png" } });
    }
    return Response.json({ error: "unexpected" }, { status: 500 });
  };
  const staged = await addMediaFile(workspace, filePath, {
    key: "full-resolution",
    title: "Full-resolution image",
  });
  assert.equal(staged.asset.key, "full-resolution");
  assert.equal(calls.length, 0);
  await fs.access(path.join(repoRoot, "design-system", "media-local", "full-resolution.png"));
  const localSource = await resolveMediaSource(path.join(repoRoot, "design-system"), "full-resolution", { development: true });
  assert.equal(localSource.src, "/__timds/media/full-resolution");
  const rangeResponse = await localMediaResponse(
    new Request("http://localhost/__timds/media/full-resolution", { headers: { Range: "bytes=0-3" } }),
    path.join(repoRoot, "design-system"),
  );
  assert.equal(rangeResponse.status, 206);
  assert.equal(await rangeResponse.text(), "full");
  const result = await publishStagedMedia(workspace, {
    fetchImpl: fakeFetch,
    portalUrl: "https://timds.test",
    token: "test-token",
  });
  assert.equal(result.published[0].asset.id, "asset_12345678");
  assert.deepEqual(calls.map((call) => call.method), ["POST", "PUT", "POST"]);
  const { catalog } = await readMediaCatalog(path.join(repoRoot, "design-system"), { required: true });
  assert.equal(catalog.assets[0].filename, "full-resolution.png");
  assert.equal(catalog.assets[0].key, "full-resolution");
  assert.equal(catalog.assets[0].publicUrl, "https://assets.timds.test/test/full-resolution.png");
  assert.match(catalog.assets[0].sha256, /^[a-f0-9]{64}$/);
  assert.match(await fs.readFile(path.join(repoRoot, "design-system", ".gitignore"), "utf8"), /media-local\/\*/);
  const publicSource = await resolveMediaSource(path.join(repoRoot, "design-system"), "full-resolution");
  assert.equal(publicSource.src, "https://assets.timds.test/test/full-resolution.png");
});

test("uses bounded multipart handshakes for large-media upload plans", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const filePath = path.join(repoRoot, "b-roll.mp4");
  await fs.writeFile(filePath, Buffer.from("video-master"));
  const workspace = await checkWorkspace(repoRoot, { skipBuild: true });
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    const call = { body: options.body, method: options.method || "GET", url: String(url) };
    calls.push(call);
    if (call.url.endsWith("/api/operator/design-system-assets/uploads")) {
      return Response.json({
        asset: { id: "asset_87654321", kind: "video", publicUrl: "https://assets.timds.test/test/b-roll.mp4" },
        upload: {
          completeUrl: "/api/operator/design-system-assets/uploads/upload-2/complete",
          method: "multipart",
          partsUrl: "/api/operator/design-system-assets/uploads/upload-2/parts",
          partSize: 5 * 1024 ** 2,
        },
      });
    }
    if (call.url.endsWith("/parts")) return Response.json({ url: "https://r2.test/part-1" });
    if (call.url === "https://r2.test/part-1") {
      return new Response(null, { headers: { ETag: '"part-1"' }, status: 200 });
    }
    if (call.url.endsWith("/complete")) {
      const submitted = JSON.parse(options.body);
      assert.deepEqual(submitted.parts, [{ etag: '"part-1"', partNumber: 1 }]);
      return Response.json({ asset: { id: "asset_87654321", kind: "video", publicUrl: "https://assets.timds.test/test/b-roll.mp4" } });
    }
    return Response.json({ error: "unexpected" }, { status: 500 });
  };
  await addMediaFile(workspace, filePath, {
    key: "b-roll",
    probeMedia: async () => VIDEO_METADATA,
  });
  const result = await publishStagedMedia(workspace, {
    fetchImpl: fakeFetch,
    portalUrl: "https://timds.test",
    token: "test-token",
  });
  assert.equal(result.published[0].asset.id, "asset_87654321");
  assert.deepEqual(calls.map((call) => call.method), ["POST", "POST", "PUT", "POST"]);
  const uploadRequest = JSON.parse(calls[0].body);
  assert.equal(uploadRequest.durationSeconds, VIDEO_METADATA.durationSeconds);
  assert.equal(uploadRequest.width, VIDEO_METADATA.width);
  assert.equal(uploadRequest.height, VIDEO_METADATA.height);
  assert.equal(calls[1].url, "https://timds.test/api/operator/design-system-assets/uploads/upload-2/parts");
});

test("cancels the server upload lease when object transfer fails", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const filePath = path.join(repoRoot, "failed-video.mp4");
  await fs.writeFile(filePath, Buffer.from("video-master"));
  const workspace = await checkWorkspace(repoRoot, { skipBuild: true });
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    const call = { method: options.method || "GET", url: String(url) };
    calls.push(call);
    if (call.url.endsWith("/api/operator/design-system-assets/uploads") && call.method === "POST") {
      return Response.json({
        asset: { id: "asset_failed123", kind: "video", publicUrl: "https://assets.timds.test/test/failed-video.mp4" },
        upload: {
          cancelUrl: "/api/operator/design-system-assets/uploads/upload-failed",
          completeUrl: "/api/operator/design-system-assets/uploads/upload-failed/complete",
          id: "upload-failed",
          headers: { "x-amz-meta-sha256": "accepted" },
          method: "single",
          url: "https://r2.test/failed-object",
        },
      });
    }
    if (call.url === "https://r2.test/failed-object") {
      return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
    }
    if (call.url.endsWith("/upload-failed") && call.method === "DELETE") {
      return Response.json({ ok: true });
    }
    return Response.json({ error: "unexpected" }, { status: 500 });
  };
  await addMediaFile(workspace, filePath, { key: "failed-video", probeMedia: async () => VIDEO_METADATA });
  await assert.rejects(
    publishStagedMedia(workspace, {
      fetchImpl: fakeFetch,
      portalUrl: "https://timds.test",
      token: "test-token",
    }),
    /Object upload returned 403: <Error><Code>AccessDenied<\/Code><\/Error>/,
  );
  assert.deepEqual(calls.map((call) => call.method), ["POST", "PUT", "DELETE"]);
});

test("backfills timed metadata from stable public media without uploading it", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const designSystemRoot = path.join(repoRoot, "design-system");
  await writeJson(path.join(designSystemRoot, "media.json"), {
    schemaVersion: 2,
    assets: [{
      bytes: 42,
      contentType: "video/mp4",
      filename: "legacy.mp4",
      id: "asset_legacy123",
      key: "legacy-video",
      kind: "video",
      publicUrl: "https://assets.timds.test/legacy.mp4",
      sha256: "b".repeat(64),
      tags: ["b-roll"],
      title: "Legacy video",
    }],
  });
  const workspace = await loadWorkspace(repoRoot);
  const result = await backfillMediaMetadata(workspace, {
    probeMedia: async (source) => {
      assert.equal(source, "https://assets.timds.test/legacy.mp4");
      return VIDEO_METADATA;
    },
  });
  assert.equal(result.updated.length, 1);
  const { catalog } = await readMediaCatalog(designSystemRoot, { required: true });
  assert.equal(catalog.assets[0].durationSeconds, 5.042);
  assert.equal(catalog.assets[0].width, 1920);
  assert.equal(catalog.assets[0].height, 1080);
});

test("validates exact artifact files and local references", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  const result = await checkWorkspace(repoRoot, { skipBuild: true });
  assert.equal(result.artifact.entryPath, "index.html");
  // The machine-readable companions are written into, and validated as part of,
  // the published artifact.
  const paths = result.artifact.files.map((file) => file.path);
  assert.ok(paths.includes("index.html"));
  assert.ok(paths.includes("index.json"));
  assert.ok(paths.includes("tokens.json"));
  assert.ok(paths.includes("brand.json"));
  assert.ok(paths.includes("llms.txt"));
  assert.equal(result.artifact.fileCount, paths.length);
  assert.ok(result.machine.enabled);
  // The token layer is read from the stylesheet the page links, not from tokens.json at the root.
  assert.equal(result.machine.counts.tokens, 1);
  assert.equal(result.machine.counts.stylesheets, 1);
  assert.equal(result.machine.tokens.tokens[0].name, "--brand");
  assert.equal(result.machine.tokens.tokens[0].resolved, "#123");
  // --brand fills color.accent by convention; the other roles are reported, not fatal.
  assert.equal(result.machine.counts.roles, 1);
  assert.equal(result.machine.tokens.roles["color.accent"].token, "--brand");
  // Seven unfilled roles, then the empty voice group and the missing logo annotation.
  assert.equal(result.machine.warnings.length, 9);
  assert.match(result.machine.warnings[7], /guidance group voice is empty/);
  assert.match(result.machine.warnings[8], /no asset is annotated data-timds-role="logo"/);
});

test("check fails when a manifest guidance group references a block the artifact lacks", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  const manifestPath = path.join(repoRoot, "design-system", "timds.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.brand = { guidance: { voice: ["index#tone"] } };
  await writeJson(manifestPath, manifest);
  // The fixture page has no <h1>, so extract records no page at all: the reference dangles at the page level.
  await assert.rejects(checkWorkspace(repoRoot, { skipBuild: true }), /guidance group voice references index#tone, but the artifact has no page index/);
});

test("check fails when a manifest brand role names a token the stylesheets do not declare", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  const manifestPath = path.join(repoRoot, "design-system", "timds.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.brand = { roles: { "color.text": "--ink" } };
  await writeJson(manifestPath, manifest);
  await assert.rejects(checkWorkspace(repoRoot, { skipBuild: true }), /brand role color\.text is mapped to --ink, which no loaded stylesheet declares/);
  manifest.brand = { roles: { "color.text": "--brand" } };
  await writeJson(manifestPath, manifest);
  const result = await checkWorkspace(repoRoot, { skipBuild: true });
  assert.equal(result.machine.tokens.roles["color.text"].source, "manifest");
  assert.equal(result.machine.tokens.roles["color.accent"].source, "convention");
});

test("builds before running the workspace check on a clean artifact", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  const designSystemRoot = path.join(repoRoot, "design-system");
  const manifestPath = path.join(designSystemRoot, "timds.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.workspace = {
    build: ["node", "-e", "require('node:fs').appendFileSync('command-order.txt', 'build\\n')"],
    check: ["node", "-e", "const fs=require('node:fs'); if(fs.readFileSync('command-order.txt','utf8')!=='build\\n') process.exit(1); fs.appendFileSync('command-order.txt','check\\n')"],
  };
  await writeJson(manifestPath, manifest);

  await checkWorkspace(repoRoot);

  assert.equal(await fs.readFile(path.join(designSystemRoot, "command-order.txt"), "utf8"), "build\ncheck\n");
});

test("accepts trailing-slash links to static route indexes", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  const designSystemRoot = path.join(repoRoot, "design-system");
  await fs.mkdir(path.join(designSystemRoot, "dist", "design-system"), { recursive: true });
  await fs.writeFile(
    path.join(designSystemRoot, "dist", "design-system", "index.html"),
    '<a href="/design-system/">Design System</a>',
    "utf8",
  );
  const manifest = validateManifest(JSON.parse(await fs.readFile(path.join(designSystemRoot, "timds.json"), "utf8")));
  const result = await validateArtifact(designSystemRoot, manifest);
  assert.equal(result.fileCount, 3);
});

test("reports broken artifact references", async (t) => {
  const repoRoot = await createDesignSystemRepo(t, { broken: true });
  const manifest = validateManifest(JSON.parse(await fs.readFile(path.join(repoRoot, "design-system", "timds.json"), "utf8")));
  await assert.rejects(
    validateArtifact(path.join(repoRoot, "design-system"), manifest),
    /index\.html -> \/missing\.png/,
  );
});

test("initializes guarded tooling without overwriting the design-system manifest", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  const manifestPath = path.join(repoRoot, "design-system", "timds.json");
  const before = await fs.readFile(manifestPath, "utf8");
  const result = await initializeRepository(repoRoot);
  assert.equal(await fs.readFile(manifestPath, "utf8"), before);
  assert.equal(result.repoRoot, repoRoot);
  // Embedded skills sit at the repository root, one level above the Design System's entry file.
  const claudeEntry = await fs.readFile(path.join(repoRoot, "design-system", "CLAUDE.md"), "utf8");
  assert.match(claudeEntry, /^@AGENTS\.md$/m);
  assert.match(claudeEntry, /`\.\.\/\.agents\/skills\/`/);
  const packageJson = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
  assert.equal(packageJson.devDependencies["@dtconcepts/timds"], "0.1.x");
  assert.equal(packageJson.scripts.timds, "timds");
  await assert.rejects(fs.access(path.join(repoRoot, "design-system", ".timds", "cli")), /ENOENT/);
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(repoRoot, "design-system", ".timds", "installation.json"), "utf8")),
    { name: "@dtconcepts/timds", schemaVersion: 1, version: toolkitVersion },
  );
  await fs.access(path.join(repoRoot, "design-system", "media.json"));
  assert.match(await fs.readFile(path.join(repoRoot, "design-system", ".gitignore"), "utf8"), /\.timds\/cache/);
  assert.match(await fs.readFile(path.join(repoRoot, "design-system", ".gitignore"), "utf8"), /media-local\/\*/);
  await fs.access(path.join(repoRoot, "design-system", "media-local", "README.md"));
  await fs.access(path.join(repoRoot, ".agents", "skills", "timds-edit-design-system", "SKILL.md"));
  await fs.access(path.join(repoRoot, ".agents", "skills", "timds-create-video", "SKILL.md"));
  // The designer skills ship with every system, and Claude Code sees them through one relative link.
  for (const name of ["design-start", "design-media", "design-ship", "design-handoff"]) {
    await fs.access(path.join(repoRoot, ".agents", "skills", name, "SKILL.md"));
    await fs.access(path.join(repoRoot, ".agents", "skills", name, "agents", "openai.yaml"));
  }
  assert.equal(await fs.readlink(path.join(repoRoot, ".claude", "skills")), path.join("..", ".agents", "skills"));
  await fs.access(path.join(repoRoot, ".claude", "skills", "design-ship", "SKILL.md"));
  await fs.access(path.join(repoRoot, ".github", "workflows", "timds-design-system.yml"));
});

test("upgrades clean managed records and removes the legacy vendored CLI", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  await writeJson(path.join(repoRoot, "design-system", ".timds", "installation.json"), {
    name: "@dtconcepts/timds",
    schemaVersion: 1,
    version: "0.1.0",
  });
  const packagePath = path.join(repoRoot, "package.json");
  const packageJson = JSON.parse(await fs.readFile(packagePath, "utf8"));
  packageJson.devDependencies["@dtconcepts/timds"] = "^0.1.1";
  await writeJson(packagePath, packageJson);
  const stalePath = path.join(repoRoot, "design-system", ".timds", "cli", "src", "removed-in-new-release.mjs");
  await fs.mkdir(path.dirname(stalePath), { recursive: true });
  await fs.writeFile(stalePath, "export default true;\n", "utf8");
  execFileSync("git", ["add", "design-system/.timds", ".agents/skills", ".claude/skills", "package.json"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Install TimDS toolkit"], { cwd: repoRoot, stdio: "ignore" });

  const skillPath = path.join(repoRoot, ".agents", "skills", "timds-edit-design-system", "SKILL.md");
  const originalSkill = await fs.readFile(skillPath, "utf8");
  await fs.writeFile(skillPath, `${originalSkill}\nLocal modification\n`, "utf8");
  await assert.rejects(upgradeRepository(repoRoot), /locally modified TimDS tooling/);
  await fs.writeFile(skillPath, originalSkill, "utf8");

  const result = await upgradeRepository(repoRoot);
  assert.equal(result.previousVersion, "0.1.0");
  assert.equal(result.package.version, toolkitVersion);
  await assert.rejects(fs.access(stalePath), /ENOENT/);
  assert.equal(await fs.readFile(skillPath, "utf8"), originalSkill);
});

test("upgrade --json prints one document with the versions, managed files, starter, defaults, designs, and check, and an error object on failure", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  await writeJson(path.join(repoRoot, "design-system", ".timds", "installation.json"), { name: "@dtconcepts/timds", schemaVersion: 1, version: "0.1.0" });
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Install TimDS toolkit"], { cwd: repoRoot, stdio: "ignore" });

  const lines = [];
  await runWithOutputSink((line) => lines.push(line), () => runCli(["upgrade", "--root", repoRoot, "--json"]));
  const report = JSON.parse(lines.join("\n"));
  assert.equal(report.ok, true);
  assert.deepEqual([report.command, report.selection, report.requestedVersion], ["upgrade", false, null]);
  assert.deepEqual([report.repoRoot, report.designSystemRoot], [repoRoot, path.join(repoRoot, "design-system")]);
  assert.deepEqual(report.toolkit, { previous: "0.1.0", selected: toolkitVersion, runtime: "npm" });
  assert.deepEqual(report.managedFiles, {
    written: ["design-system/.timds/installation.json", ...["timds-edit-design-system", "timds-create-video", "design-start", "design-media", "design-ship", "design-handoff"].map((name) => `.agents/skills/${name}/`)],
    releaseAutomation: [],
  });
  assert.deepEqual(report.starter, { state: "not-starter" }, "a system scaffolded without the starter has nothing to sync");
  assert.deepEqual(report.defaults, { enabled: false, changed: [], preserved: [], applied: false });
  assert.deepEqual(report.designs, { setUp: false, designs: 0, pages: 0 });
  assert.deepEqual(report.contractMigration, { migrated: false, reason: "No authored token groups to migrate" });
  assert.equal(report.check, null, "a plain upgrade that synced no starter runs no check of its own");

  // A refused upgrade still answers with one JSON object (ok false and the message) and rejects, so the process exits non-zero.
  const skillPath = path.join(repoRoot, ".agents", "skills", "timds-edit-design-system", "SKILL.md");
  await fs.appendFile(skillPath, "\nLocal modification\n", "utf8");
  const failure = [];
  await assert.rejects(runWithOutputSink((line) => failure.push(line), () => runCli(["upgrade", "--root", repoRoot, "--json"])), /locally modified TimDS tooling/);
  const error = JSON.parse(failure.join("\n"));
  assert.equal(error.ok, false);
  assert.equal(error.error.code, "managed_file_conflict");
  assert.match(error.error.message, /Refusing to replace locally modified TimDS tooling/);
});

test("doctor --json prints the facts the report shows", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const lines = [];
  const text = [];
  await runWithOutputSink((line) => text.push(line), () => runCli(["doctor", "--root", repoRoot]));
  assert.ok(text.includes("Contract: valid") && text.includes("Starter: not a starter system") && text.includes("Designs: not set up (timds designs init)"), text.join("\n"));
  await runWithOutputSink((line) => lines.push(line), () => runCli(["doctor", "--root", repoRoot, "--json"]));
  const report = JSON.parse(lines.join("\n"));
  assert.deepEqual(report, {
    ok: true,
    command: "doctor",
    repoRoot,
    designSystemRoot: path.join(repoRoot, "design-system"),
    layout: "embedded",
    system: { id: "test/core", name: "Test Design System", version: "1.0.0" },
    toolkit: { selected: toolkitVersion, running: toolkitVersion, runtime: "npm" },
    media: { assets: 0 },
    designs: { setUp: false, designs: 0, pages: 0 },
    concepts: { setUp: false, concepts: 0 },
    starter: { state: "not-starter" },
    video: { enabled: false },
    consumer: null,
    hosted: false,
    branch: "main",
    brand: { derived: null, stale: false },
    bundle: { configured: false },
    contract: "valid",
  });
});

test("refuses an upgrade outside the running toolkit release line", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const packagePath = path.join(repoRoot, "package.json");
  const packageJson = JSON.parse(await fs.readFile(packagePath, "utf8"));
  packageJson.devDependencies["@dtconcepts/timds"] = "0.2.x";
  await writeJson(packagePath, packageJson);
  await assert.rejects(upgradeRepository(repoRoot), /must select the 0\.1\.x @dtconcepts\/timds release line/);
});

test("plans a scoped branch and draft pull request without writing during submit dry-run", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initialize TimDS"], { cwd: repoRoot, stdio: "ignore" });
  await writeJson(path.join(repoRoot, "design-system", "tokens.json"), { color: { gold: "#a8863f" } });
  // A change ships with its release note; without one, submit stops before anything is planned.
  await assert.rejects(submitWorkspace(repoRoot, "Darken marketing gold", { dryRun: true, noBuild: true }), /CHANGELOG\.md has no note under ## Unreleased/);
  const changelogPath = path.join(repoRoot, "design-system", "CHANGELOG.md");
  await fs.writeFile(changelogPath, (await fs.readFile(changelogPath, "utf8")).replace("## Unreleased\n", "## Unreleased\n\n- Brand · Color: darken the marketing gold.\n"));
  const result = await submitWorkspace(repoRoot, "Darken marketing gold", { dryRun: true, noBuild: true });
  assert.equal(result.branch, "design-system/darken-marketing-gold");
  assert.deepEqual(result.commands[0], ["git", "switch", "-c", "design-system/darken-marketing-gold"]);
  assert.equal(result.commands.at(-1)[0], "gh");
  assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: repoRoot, encoding: "utf8" }).trim(), "main");
});

test("refuses submit when unrelated repository files are dirty", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  await fs.writeFile(path.join(repoRoot, "README.md"), "Unrelated\n", "utf8");
  await assert.rejects(
    submitWorkspace(repoRoot, "Update tokens", { dryRun: true, noBuild: true }),
    /README\.md/,
  );
});

test("refuses submit from a branch containing unrelated committed changes", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  execFileSync("git", ["add", "design-system", ".agents", ".github", ".gitignore", "package.json"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initialize TimDS"], { cwd: repoRoot, stdio: "ignore" });
  execFileSync("git", ["switch", "-c", "feature/unrelated"], { cwd: repoRoot, stdio: "ignore" });
  await fs.writeFile(path.join(repoRoot, "README.md"), "Unrelated committed work\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Unrelated work"], { cwd: repoRoot, stdio: "ignore" });
  await writeJson(path.join(repoRoot, "design-system", "tokens.json"), { color: { gold: "#a8863f" } });
  await assert.rejects(
    submitWorkspace(repoRoot, "Update tokens", { dryRun: true, noBuild: true }),
    /committed changes outside the TimDS scope[\s\S]*README\.md/,
  );
});

/**
 * An embedded system, committed, whose product root holds a consumer skill;
 * the skill is then edited and the system gains a release note, so the only
 * question left for submit is whether the skill is the system's to carry.
 * `site` writes a workspace site with that record before the commit.
 */
async function embeddedSubmitWithRootConsumerSkill(t, { site = null, rootConsumer = false } = {}) {
  const repoRoot = await createDesignSystemRepo(t);
  await initializeRepository(repoRoot);
  const skill = path.join(repoRoot, ".agents", "skills", "timds-consume-design-system", "SKILL.md");
  await fs.mkdir(path.dirname(skill), { recursive: true });
  await fs.writeFile(skill, "# Consume the Design System\n", "utf8");
  if (rootConsumer) await writeJson(path.join(repoRoot, "timds.consumer.json"), { schemaVersion: 1 });
  if (site) {
    await writeJson(path.join(repoRoot, "design-system", "site", "timds.consumer.json"), { schemaVersion: 1, designSystem: { workspace: true, systemId: "test/core" } });
    await writeJson(path.join(repoRoot, "design-system", "site", ".timds", "emdash.json"), site);
  }
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initialize TimDS"], { cwd: repoRoot, stdio: "ignore" });
  await fs.appendFile(skill, "\nA local note.\n", "utf8");
  const changelogPath = path.join(repoRoot, "design-system", "CHANGELOG.md");
  await fs.writeFile(changelogPath, (await fs.readFile(changelogPath, "utf8")).replace("## Unreleased\n", "## Unreleased\n\n- Guidance: a consumer skill note.\n"));
  return repoRoot;
}

const SITE_SKILL = ".agents/skills/timds-consume-design-system";
const siteRecord = (workspaceFiles) => ({ template: 1, platform: "cloudflare", mode: "workspace", files: {}, workspaceFiles, workspaceSections: {} });

test("submit in an embedded system without a workspace site keeps the product's consumer skills out", async (t) => {
  const repoRoot = await embeddedSubmitWithRootConsumerSkill(t);
  await assert.rejects(
    submitWorkspace(repoRoot, "Edit the consumer skill", { dryRun: true, noBuild: true }),
    /outside the TimDS scope[\s\S]*timds-consume-design-system\/SKILL\.md/,
  );
  // The system's own change is carried, and the staging command never names the product's skill.
  await fs.writeFile(path.join(repoRoot, SITE_SKILL, "SKILL.md"), "# Consume the Design System\n", "utf8");
  await writeJson(path.join(repoRoot, "design-system", "tokens.json"), { color: { gold: "#a8863f" } });
  const result = await submitWorkspace(repoRoot, "Darken the gold", { dryRun: true, noBuild: true });
  const add = result.commands.find((command) => command[1] === "add");
  assert.ok(!add.includes(SITE_SKILL), add.join(" "));
});

test("submit in an embedded system carries the consumer skills its workspace site's record owns", async (t) => {
  const repoRoot = await embeddedSubmitWithRootConsumerSkill(t, { site: siteRecord({ [`${SITE_SKILL}/SKILL.md`]: "0".repeat(64) }) });
  const result = await submitWorkspace(repoRoot, "Edit the consumer skill", { dryRun: true, noBuild: true });
  const add = result.commands.find((command) => command[1] === "add");
  assert.ok(add.includes(SITE_SKILL), add.join(" "));
  assert.ok(!add.includes(".agents/skills/timds-update-design-system"), "a skill the record does not list is not staged");
});

test("submit stages the deletion of an owned consumer skill folder and leaves out an owned one that was never there", async (t) => {
  const UPDATE_SKILL = ".agents/skills/timds-update-design-system";
  const repoRoot = await embeddedSubmitWithRootConsumerSkill(t, {
    site: siteRecord({ [`${SITE_SKILL}/SKILL.md`]: "0".repeat(64), [`${UPDATE_SKILL}/SKILL.md`]: "0".repeat(64) }),
  });
  await fs.rm(path.join(repoRoot, SITE_SKILL), { recursive: true, force: true });
  const planned = await submitWorkspace(repoRoot, "Remove the consumer skill", { dryRun: true, noBuild: true });
  const add = planned.commands.find((command) => command[1] === "add");
  assert.ok(add.includes(SITE_SKILL), `a deleted, tracked owned folder is staged: ${add.join(" ")}`);
  assert.ok(!add.includes(UPDATE_SKILL), "an owned folder that neither exists nor is tracked would make git add fail");

  const result = await submitWorkspace(repoRoot, "Remove the consumer skill", { noBuild: true, noPush: true });
  assert.equal(result.dryRun, false);
  const removed = execFileSync("git", ["show", "--name-status", "--format=", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  assert.match(removed, new RegExp(`^D\\t${SITE_SKILL}/SKILL\\.md$`, "m"), removed);
  assert.match(removed, /^M\tdesign-system\/CHANGELOG\.md$/m, removed);
  assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" }), "");
});

test("submit refuses the root consumer skills when the workspace site's record does not own them, or the root is a consumer", async (t) => {
  for (const [label, options] of [
    ["record without the skill", { site: siteRecord({ ".agents/skills/timds-update-design-system/SKILL.md": "0".repeat(64) }) }],
    ["record of another mode", { site: { ...siteRecord({ [`${SITE_SKILL}/SKILL.md`]: "0".repeat(64) }), mode: "existing" } }],
    ["root consumer", { site: siteRecord({ [`${SITE_SKILL}/SKILL.md`]: "0".repeat(64) }), rootConsumer: true }],
  ]) {
    const repoRoot = await embeddedSubmitWithRootConsumerSkill(t, options);
    await assert.rejects(
      submitWorkspace(repoRoot, "Edit the consumer skill", { dryRun: true, noBuild: true }),
      /outside the TimDS scope[\s\S]*timds-consume-design-system\/SKILL\.md/,
      label,
    );
  }
});

test("preview server resolves entry, assets, and static routes", async (t) => {
  const repoRoot = await createDesignSystemRepo(t);
  await fs.mkdir(path.join(repoRoot, "design-system", "dist", "brand"), { recursive: true });
  await fs.writeFile(path.join(repoRoot, "design-system", "dist", "brand", "index.html"), "Brand", "utf8");
  const server = createPreviewServer({
    artifactRoot: path.join(repoRoot, "design-system", "dist"),
    entryPath: "index.html",
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  const get = (pathname) => new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${address.port}${pathname}`, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ body, status: response.statusCode }));
    }).on("error", reject);
  });
  assert.equal((await get("/")).status, 200);
  assert.equal((await get("/assets/site.css")).status, 200);
  assert.deepEqual(await get("/brand"), { body: "Brand", status: 200 });
  assert.equal((await get("/missing")).status, 404);
});

test("loads and validates a standalone repository contract", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot, stdio: "ignore" });
  await writeJson(path.join(repoRoot, "timds.json"), {
    artifact: { entry: "index.html", publishRef: "timds-published" },
    name: "Standalone Design System",
    schemaVersion: 2,
    systemId: "standalone/core",
    version: "1.0.0",
    workspace: {},
  });
  await writeJson(path.join(repoRoot, "tokens.json"), {});
  await writeJson(path.join(repoRoot, "media.json"), { assets: [], schemaVersion: 1 });
  await fs.mkdir(path.join(repoRoot, "dist"), { recursive: true });
  await fs.writeFile(path.join(repoRoot, "dist", "index.html"), "<!doctype html><h1>Standalone</h1>", "utf8");

  const workspace = await loadWorkspace(repoRoot);
  assert.equal(workspace.layout, "standalone");
  assert.equal(workspace.designSystemRoot, repoRoot);
  const checked = await checkWorkspace(repoRoot, { skipBuild: true });
  assert.deepEqual(
    checked.artifact.files.map((file) => file.path).sort(),
    ["brand.json", "index.html", "index.json", "index.md", "llms-full.txt", "llms.txt", "robots.txt", "tokens.json"],
  );
  // robots.txt at the site root names the entry point for a crawler; a build's own is kept.
  assert.match(await fs.readFile(path.join(repoRoot, "dist", "robots.txt"), "utf8"), /^# AI agents and tools: this design system's entry point is \/llms\.txt\n[\s\S]*\nUser-agent: \*\nAllow: \/\n$/);
  await fs.writeFile(path.join(repoRoot, "dist", "robots.txt"), "User-agent: *\nDisallow: /private/\n", "utf8");
  await checkWorkspace(repoRoot, { skipBuild: true });
  assert.equal(await fs.readFile(path.join(repoRoot, "dist", "robots.txt"), "utf8"), "User-agent: *\nDisallow: /private/\n");
  assert.equal(checked.machine.counts.blocks, 1);
  assert.equal(checked.machine.counts.tokens, 0);
});

test("init creates a standalone root that does not exist yet", async (t) => {
  const parent = await temporaryDirectory(t);
  const repoRoot = path.join(parent, "fresh-design-system");

  const result = await initializeRepository(repoRoot, { standalone: true });

  assert.equal(result.repoRoot, repoRoot);
  assert.equal(result.designSystemRoot, repoRoot);
  const manifest = JSON.parse(await fs.readFile(path.join(repoRoot, "timds.json"), "utf8"));
  assert.equal(manifest.systemId, "fresh-design-system/core");
  await fs.access(path.join(repoRoot, "dist", "index.html"));
});

test("initializes the reusable standalone repository shape", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "timds-test@example.com"], { cwd: repoRoot });
  execFileSync("git", ["config", "user.name", "TimDS Test"], { cwd: repoRoot });

  const result = await initializeRepository(repoRoot, { standalone: true });
  assert.equal(result.designSystemRoot, repoRoot);
  assert.equal(result.initializedArtifact.entryPath, "index.html");
  const manifest = JSON.parse(await fs.readFile(path.join(repoRoot, "timds.json"), "utf8"));
  assert.equal(manifest.artifact.publishRef, "timds-published");
  assert.deepEqual(manifest.workspace.build, ["node", "scripts/build.mjs"]);
  assert.match(await fs.readFile(path.join(repoRoot, "README.md"), "utf8"), /npm run timds -- doctor/);
  // The agent entry points name real commands and paths, with no template placeholder left behind.
  const agentContract = await fs.readFile(path.join(repoRoot, "AGENTS.md"), "utf8");
  assert.match(agentContract, /This repository is the editable source/);
  assert.match(agentContract, /\.agents\/skills\/timds-edit-design-system\/SKILL\.md/);
  assert.match(agentContract, /npm run timds -- brand/);
  const claudeEntry = await fs.readFile(path.join(repoRoot, "CLAUDE.md"), "utf8");
  assert.match(claudeEntry, /^@AGENTS\.md$/m);
  assert.match(claudeEntry, /`\.agents\/skills\/`/);
  const mediaReadme = await fs.readFile(path.join(repoRoot, "media-local", "README.md"), "utf8");
  assert.match(mediaReadme, /npm run timds -- assets add media-local\/example\.mp4/);
  for (const document of [agentContract, claudeEntry, await fs.readFile(path.join(repoRoot, "README.md"), "utf8"), mediaReadme]) {
    assert.doesNotMatch(document, /__(?:TIMDS_CLI|CONTRACT_DESCRIPTION|DIST_PATH|MEDIA_LOCAL|SKILLS_PATH)__/);
  }
  const packageJson = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
  // A fresh system is the first release of the day it was scaffolded, in timds.json, package.json, and the changelog alike.
  assert.match(packageJson.version, /^\d{4}\.\d{2}\.\d{2}-1$/);
  assert.equal(packageJson.version, manifest.version);
  assert.match(await fs.readFile(path.join(repoRoot, "CHANGELOG.md"), "utf8"), new RegExp(`\\n## Unreleased\\n\\n## ${manifest.version.replaceAll(".", "\\.")}\\n\\n- Maintenance: Initialize`));
  assert.equal(packageJson.devDependencies["@dtconcepts/timds"], "0.1.x");
  assert.equal(packageJson.scripts["check:versions"], "node scripts/check-versions.mjs");
  assert.equal(packageJson.scripts.release, "node scripts/release.mjs");
  assert.equal(packageJson.scripts["test:release"], "node --test scripts/prepare-merge-release.test.mjs");
  assert.equal(packageJson.scripts.timds, "timds");
  await fs.access(path.join(repoRoot, "src", "site.json"));
  await fs.access(path.join(repoRoot, "src", "layout.html"));
  await fs.access(path.join(repoRoot, "src", "pages", "index.html"));
  await fs.access(path.join(repoRoot, "scripts", "build.mjs"));
  await assert.rejects(fs.access(path.join(repoRoot, "scripts", "viewer.mjs")), { code: "ENOENT" }, "the renderer is resolved from the package, not copied");
  assert.match(await fs.readFile(path.join(repoRoot, "scripts", "build.mjs"), "utf8"), /@dtconcepts\/timds\/viewer/);
  assert.deepEqual(Object.entries(JSON.parse(await fs.readFile(path.join(repoRoot, ".timds", "starter.json"), "utf8"))).filter(([key]) => ["level", "declined"].includes(key)), [["declined", []], ["level", 1]], "init records the current starter level");
  await fs.access(path.join(repoRoot, "scripts", "check-versions.mjs"));
  await fs.access(path.join(repoRoot, "scripts", "prepare-merge-release.mjs"));
  await fs.access(path.join(repoRoot, "scripts", "prepare-merge-release.test.mjs"));
  await fs.access(path.join(repoRoot, "scripts", "release.mjs"));
  await fs.access(path.join(repoRoot, "scripts", "release.sh"));
  await fs.access(path.join(repoRoot, ".github", "workflows", "update-consumer-submodule.yml"));
  await fs.access(path.join(repoRoot, "dist", "index.html"));
  assert.equal(
    JSON.parse(await fs.readFile(path.join(repoRoot, ".timds", "installation.json"), "utf8")).releaseAutomation,
    "merge-patch-v1",
  );
  const releaseWorkflow = await fs.readFile(path.join(repoRoot, ".github", "workflows", "timds-design-system.yml"), "utf8");
  assert.match(releaseWorkflow, /prepare-release:/);
  assert.match(releaseWorkflow, /npm run test:release/);
  assert.match(releaseWorkflow, /sha: \$\{\{ steps\.commit\.outputs\.sha \}\}/);
  assert.doesNotMatch(releaseWorkflow, /^  tag:/m);
  assert.match(await fs.readFile(path.join(repoRoot, ".gitignore"), "utf8"), /node_modules\//);
  assert.match(await fs.readFile(path.join(repoRoot, ".gitignore"), "utf8"), /dist\//);
  assert.match(
    await fs.readFile(path.join(repoRoot, ".agents", "skills", "timds-edit-design-system", "SKILL.md"), "utf8"),
    /standalone Design System/,
  );
  for (const name of ["design-start", "design-media", "design-ship", "design-handoff"]) {
    assert.match(await fs.readFile(path.join(repoRoot, ".agents", "skills", name, "SKILL.md"), "utf8"), new RegExp(`^name: ${name}$`, "m"));
  }
  assert.equal(await fs.readlink(path.join(repoRoot, ".claude", "skills")), path.join("..", ".agents", "skills"));
  assert.match(agentContract, /design-ship/);

  await fs.mkdir(path.join(repoRoot, "node_modules", "example"), { recursive: true });
  await fs.writeFile(path.join(repoRoot, "node_modules", "example", "ignored.js"), "ignored\n", "utf8");
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initialize TimDS"], { cwd: repoRoot, stdio: "ignore" });
  assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" }), "");
});

test("initializes opt-in consumer submodule automation", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot, stdio: "ignore" });
  await writeJson(path.join(repoRoot, "package.json"), {
    name: "existing-design-system-package",
    private: true,
    version: "0.0.0",
  });

  const initialized = await initializeRepository(repoRoot, {
    consumerBranch: "master",
    consumerPath: "design-system",
    consumerRepository: "Acme-Co/acme-site",
    standalone: true,
  });
  assert.equal(initialized.consumer.repository, "Acme-Co/acme-site");

  const manifest = JSON.parse(await fs.readFile(path.join(repoRoot, "timds.json"), "utf8"));
  assert.deepEqual(manifest.consumer, {
    branch: "master",
    path: "design-system",
    repository: "Acme-Co/acme-site",
  });
  const packageJson = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
  assert.equal(packageJson.version, manifest.version);
  const workflow = await fs.readFile(path.join(repoRoot, ".github", "workflows", "timds-design-system.yml"), "utf8");
  assert.match(workflow, /pin-consumer:/);
  assert.match(workflow, /update-consumer-submodule\.yml/);
  assert.match(workflow, /sha: \$\{\{ needs\.prepare-release\.outputs\.sha \}\}/);
  assert.doesNotMatch(workflow, /tag: \$\{\{/);
  const updater = await fs.readFile(path.join(repoRoot, ".github", "workflows", "update-consumer-submodule.yml"), "utf8");
  assert.match(updater, /TIMDS_CONSUMER_TOKEN/);
  assert.match(updater, /consumer update "\$DESIGN_SYSTEM_VERSION"/, "a published pin moves with the consumer's own toolkit");
  assert.match(updater, /git update-index --cacheinfo/, "a submodule consumer still gets its gitlink advanced");
  assert.match(updater, /INPUT_SHA/);
  assert.match(updater, /declared_version/);
  assert.doesNotMatch(updater, /Resolve release tag/);
});

test("migrates standalone release automation only with explicit replacement of customized files", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "timds-test@example.com"], { cwd: repoRoot });
  execFileSync("git", ["config", "user.name", "TimDS Test"], { cwd: repoRoot });
  await initializeRepository(repoRoot, { standalone: true });
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initialize TimDS"], { cwd: repoRoot, stdio: "ignore" });

  const workflowPath = path.join(repoRoot, ".github", "workflows", "timds-design-system.yml");
  await fs.writeFile(workflowPath, "name: Customized release\n", "utf8");
  await assert.rejects(
    upgradeRepository(repoRoot, { autoRelease: true }),
    /Refusing to replace customized release automation/,
  );
  assert.equal(await fs.readFile(workflowPath, "utf8"), "name: Customized release\n");

  const result = await upgradeRepository(repoRoot, { autoRelease: true, force: true });
  assert.ok(result.releaseAutomationChanges.includes(".github/workflows/timds-design-system.yml"));
  assert.match(await fs.readFile(workflowPath, "utf8"), /prepare-release:/);
  const installation = JSON.parse(await fs.readFile(path.join(repoRoot, ".timds", "installation.json"), "utf8"));
  assert.equal(installation.releaseAutomation, "merge-patch-v1");
  assert.deepEqual(Object.keys(installation.managedFiles), [
    ".github/workflows/timds-design-system.yml",
    ".github/workflows/update-consumer-submodule.yml",
    "scripts/release.mjs",
    "scripts/release.sh",
    "scripts/check-versions.mjs",
    "scripts/prepare-merge-release.mjs",
    "scripts/prepare-merge-release.test.mjs",
  ], "every file the migration writes is recorded, so the next upgrade recognizes it as stock");
  execFileSync("node", ["--test", "scripts/prepare-merge-release.test.mjs"], { cwd: repoRoot, stdio: "ignore" });
  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "--allow-empty", "-m", "Adopt release automation"], { cwd: repoRoot, stdio: "ignore" });
  // Adopted automation now follows every plain upgrade; unmodified stock files never trip the guard.
  assert.deepEqual((await upgradeRepository(repoRoot)).releaseAutomationChanges, []);
  await fs.writeFile(workflowPath, "name: Customized again\n", "utf8");
  await assert.rejects(upgradeRepository(repoRoot), /Refusing to replace customized release automation/);
  assert.equal(await fs.readFile(workflowPath, "utf8"), "name: Customized again\n");
});

test("initializes an embedded contract with a committed starter artifact", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "timds-test@example.com"], { cwd: repoRoot });
  execFileSync("git", ["config", "user.name", "TimDS Test"], { cwd: repoRoot });
  await fs.writeFile(path.join(repoRoot, "README.md"), "# Existing app\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Initial"], { cwd: repoRoot, stdio: "ignore" });

  const result = await initializeRepository(repoRoot);
  const designSystemRoot = path.join(repoRoot, "design-system");
  assert.equal(result.initializedArtifact.entryPath, "index.html");
  await fs.access(path.join(designSystemRoot, "dist", "index.html"));
  assert.match(await fs.readFile(path.join(repoRoot, ".gitignore"), "utf8"), /node_modules\//);
  assert.doesNotMatch(await fs.readFile(path.join(designSystemRoot, ".gitignore"), "utf8"), /^dist\/$/m);
  assert.throws(
    () => execFileSync("git", ["check-ignore", "design-system/dist/index.html"], { cwd: repoRoot, stdio: "ignore" }),
  );

  execFileSync("git", ["add", "--all"], { cwd: repoRoot });
  execFileSync("git", ["commit", "-m", "Add TimDS contract"], { cwd: repoRoot, stdio: "ignore" });
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" }), "");
  assert.match(
    execFileSync("git", ["show", "--name-only", "--format=", "HEAD"], { cwd: repoRoot, encoding: "utf8" }),
    /design-system\/dist\/index\.html/,
  );
});


test("the starter viewer resolves Use links with and without a home view and rejects invalid homes", async t => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true });
  const sitePath = path.join(repoRoot, "src/site.json");
  const site = JSON.parse(await fs.readFile(sitePath, "utf8"));
  const build = () => execFileSync(process.execPath, ["scripts/build.mjs"], { cwd: repoRoot, encoding: "utf8", env: viewerEnv, stdio: "pipe" });
  delete site.home;
  await writeJson(sitePath, site);
  build();
  assert.match(await fs.readFile(path.join(repoRoot, "dist/use/compose/index.html"), "utf8"), /<a href="\/">the overview<\/a>/);
  assert.match(await fs.readFile(path.join(repoRoot, "dist/use/index.html"), "utf8"), /<a class="pill" href="\/use\/compose\/">Start making<\/a>/, "the landing links the composer wherever the Use view is served");
  assert.match(await fs.readFile(path.join(repoRoot, "dist/use/install/index.html"), "utf8"), /<a href="\/use\/compose\/#mcp">Compose<\/a>/);
  await assert.rejects(fs.access(path.join(repoRoot, "dist/overview/index.html")), { code: "ENOENT" });
  // Without home the overview is the front page: every view keeps its tab and the brand link is not marked current.
  for (const built of ["dist/index.html", "dist/use/install/index.html"]) {
    const html = await fs.readFile(path.join(repoRoot, built), "utf8");
    assert.match(html, /<a class="appbar__view" href="\/use\/"[^>]*><b>Use<\/b>/, `${built} lists the Use view`);
    assert.match(html, /<a class="appbar__brand" href="\/">/, `${built} leaves the brand link unmarked`);
  }
  for (const home of ["missing", "brand", "use/install"]) {
    site.home = home;
    await writeJson(sitePath, site);
    assert.throws(build, error => /home must name a declared view/.test(error.stderr));
  }
  site.home = "use";
  site.views.find(view => view.id === "use").pages.find(page => page.slug === "").planned = true;
  await writeJson(sitePath, site);
  assert.throws(build, error => /home names use, which is planned/.test(error.stderr));
});

test("the starter viewer renders its site model, and its build guards pages, placeholders, and color literals", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true, name: "Client & Co" });
  const run = (script) => execFileSync("node", [`scripts/${script}.mjs`], { cwd: repoRoot, encoding: "utf8", env: viewerEnv, stdio: ["ignore", "pipe", "pipe"] });
  const fails = (script, pattern) => assert.throws(() => run(script), (error) => pattern.test(String(error.stderr)));
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const site = JSON.parse(await read("src/site.json"));
  const declared = site.views.flatMap((view) => view.pages.map((page) => ({ ...page, id: page.slug ? `${view.id}/${page.slug}` : view.id })));

  // Every authored page is built into the shared shell; a planned page is declared but never built.
  // The view site.json names as home is the front page, and the overview moves beside it.
  assert.equal(site.home, "use");
  for (const page of declared) {
    const built = path.join(repoRoot, "dist", page.id === site.home ? "" : page.id, "index.html");
    if (page.planned) await assert.rejects(fs.access(built), page.id);
    else assert.match(await fs.readFile(built, "utf8"), /<main id="content"/, page.id);
  }
  // The front page is the portal: a landing page without the side navigation, whose cards open the composer on their format.
  const front = await read("dist/index.html");
  assert.match(front, /<main id="content" class="content">\s*<div class="landing">/, "a landing page is wrapped so the chrome widens its column");
  assert.match(front, /<nav class="sidenav" aria-label="Pages">\s*<\/nav>/, "a landing page has no side navigation");
  assert.doesNotMatch(front, /class="pagenav"/, "a landing page has no previous/next links");
  assert.match(front, /<h1 class="portal-hero__title lines"><span class="line"><span>Every asset,<\/span><\/span> <span class="line"><span>already <em>on brand\.<\/em><\/span><\/span><\/h1>/);
  assert.match(front, /<div class="stat"><b>48<\/b><span>ready-sized formats<\/span><\/div>\s*<div class="stat"><b>6<\/b><span>views, one brand<\/span><\/div>/, "{{count:formats}} and {{count:views}} come from the catalogs");
  assert.match(front, /<a class="asset-card" href="\/use\/compose\/\?format=business-card" data-reveal><span class="asset-card__thumb" style="--cw:3\.5;--ch:2;--safe:0\.125;/, "a rail card opens the composer on its format and draws its proportion from the catalog");
  assert.doesNotMatch(front, /<b>Use<\/b>/, "the front view is reached by the brand link, not listed in the row");
  // Every page of the front view leaves it out of the row and marks the brand link, which stands in for its tab.
  for (const built of ["dist/index.html", "dist/use/compose/index.html", "dist/use/install/index.html"]) {
    const html = await read(built);
    assert.doesNotMatch(html, /<b>Use<\/b>/, `${built} does not list the front view in the row`);
    assert.match(html, /<a aria-current="page" class="appbar__brand" href="\/">/, `${built} marks the brand link current`);
  }
  assert.match(await read("dist/use/install/index.html"), /<nav class="sidenav" aria-label="Pages">[\s\S]*href="\/use\/compose\/"/, "the front view's other pages keep its side navigation");
  assert.match(await read("dist/brand/color/index.html"), /<a class="appbar__brand" href="\/">/, "a page outside the front view leaves the brand link unmarked");
  assert.match(front, /<a class="appbar__cta" href="\/use\/compose\/">Start making<\/a>/, "the promoted page is the composer");
  assert.match(front, /<a class="pill" href="\/use\/compose\/">Start making<\/a>\s*<a class="pill pill--glass" href="\/brand\/typography\/">Explore the brand<\/a>/, "{{nearest:brand/foundation}} falls back to the view's first authored page while foundation is planned");
  await assert.rejects(fs.access(path.join(repoRoot, "dist/use/index.html")));
  // The composer offers every format in the catalog, one tab per group, and deep-links from the front page.
  const compose = await read("dist/use/compose/index.html");
  assert.match(compose, /<h1 class="page-title">Make something with Client &amp; Co<\/h1>/);
  assert.match(compose, /<script src="\/scripts\/compose\.js" defer><\/script>/, "the composer script is loaded from the copied scripts directory");
  await fs.access(path.join(repoRoot, "dist/scripts/compose.js"));
  assert.match(await read("dist/scripts/compose.js"), /new URLSearchParams\(location\.search\)\.get\("format"\)/);
  assert.equal((compose.match(/<label class="preset">/g) || []).length, 48, "every catalog format is a preset");
  assert.equal((compose.match(/<input type="radio" name="preset" [^>]* checked>/g) || []).length, 1, "the first preset is checked");
  assert.match(compose, /<div class="tabs__panel" data-tab="Print">\s*<label class="preset">\s*<input type="radio" name="preset" value="letterhead" data-name="Letterhead · US Letter" data-unit="in" data-prompt="What is it for, and who will hold it\?">\s*<span class="preset__thumb" style="--cw:8\.5;--ch:11;--safe:0\.5;[^"]*"><span class="preset__shape preset__shape--paper"><\/span><\/span>\s*<b>Letterhead · US Letter<\/b><small>8\.5 × 11 in<\/small>/, "a print preset is drawn as paper in inches");
  assert.match(compose, /style="--cw:1080;--ch:1350;--safe:64;/, "preset cards draw their format from the catalog");
  assert.match(compose, /<nav class="sidenav" aria-label="Pages">\s*<a href="\/">Start<\/a>\s*<a href="\/use\/compose\/" aria-current="page">Compose<\/a>\s*<a href="\/use\/install\/">Install<\/a>/, "the Use view lists the front page first");
  assert.match(await read("dist/use/install/index.html"), /<a href="\/use\/compose\/#mcp">Compose<\/a>/, "{{page:use/compose}} resolves to wherever the page is served");
  const overview = await read("dist/overview/index.html");
  assert.match(overview, /<h1 class="page-title">Client &amp; Co<\/h1>/);
  // The version chip opens the changelog TimDS renders outside the views; the starter build writes it so dev shows it.
  assert.match(overview, /<a class="appbar__version" href="\/changelog\/" title="Changelog">v\d{4}\.\d{2}\.\d{2}-1<\/a>/);
  const changelogPage = await read("dist/changelog/index.html");
  assert.match(changelogPage, /<title>Changelog · Client &amp; Co<\/title>/);
  assert.match(changelogPage, /<link rel="stylesheet" href="\/tokens\.css">/);
  assert.match(changelogPage, /<span class="td-changelog-area is-maintenance">Maintenance<\/span> Initialize the TimDS contract and starter viewer\./);
  assert.match(changelogPage, /<span class="td-changelog-current">Current<\/span>/);
  assert.match(overview, /<span class="tag">Planned<\/span>/);
  assert.doesNotMatch(overview, /\{\{/);
  // An agent sent to the site instead of llms.txt is pointed at it from every page: the head for a reader of the
  // HTML, one visible line outside <main> for a reader of the extracted text, which drops the head.
  assert.match(overview, /<!-- AI agents: this design system's entry point is \/llms\.txt [^>]*-->\n    <link rel="llms-txt" type="text\/plain" href="\/llms\.txt">\n    <link rel="alternate" type="text\/markdown" href="index\.md" title="This page as Markdown">\n  <\/head>/);
  assert.match(overview, /<\/footer>\n    <p class="agents">AI agents: start at <a href="\/llms\.txt">\/llms\.txt<\/a>\. This page as Markdown: <a href="index\.md">index\.md<\/a>\.<\/p>\n  <\/body>/);
  assert.match(changelogPage, /<link rel="llms-txt" type="text\/plain" href="\/llms\.txt">\n  <\/head>/);
  assert.match(changelogPage, /<p class="td-changelog-agents">AI agents: start at <a href="\/llms\.txt">\/llms\.txt<\/a>\.<\/p>\n  <\/body>/);
  // The sample website design is listed by the viewer and built by TimDS as whole pages, states beside them.
  assert.match(overview, /<a class="appbar__view" href="\/designs\/"><b>Designs<\/b>/);
  assert.match(overview, /<a href="\/designs\/website\/">Marketing site<\/a><\/td><td>Designs<\/td>[\s\S]*?<td>9 pages<\/td>/);
  assert.match(await read("dist/designs/index.html"), /<a href="\/designs\/website\/contact\/sent\.html">sent<\/a>/);
  const contact = await read("dist/designs/website/contact/index.html");
  assert.match(contact, /<a class="site-header__brand" href="\/designs\/website\/">Client &amp; Co<\/a>/, "site routes point at the design's place in the artifact");
  assert.doesNotMatch(contact, /viewer\.css/, "a design loads the system, not the documentation chrome");
  const color = await read("dist/brand/color/index.html");
  assert.match(color, /<a href="\/brand\/color\/" aria-current="page">Color<\/a>/);
  assert.match(color, /<td><code>color\.accent<\/code><\/td><td><code>--color-accent<\/code><\/td>/, "token tables come from tokens.json");
  assert.match(color, /class="pagenav"[\s\S]*← Typography[\s\S]*Spacing &amp; shape →/, "previous and next follow the site model");
  // Format tables and previews come from src/formats.json; a format's planned page is named, never linked.
  const digital = await read("dist/digital/index.html");
  assert.match(digital, /<td><strong>Medium rectangle<\/strong><\/td><td><span style="white-space:nowrap">300 × 250 px<\/span><\/td><td>12 px<\/td><td>PNG or JPG<\/td><td>150 KB<\/td><td>Google Display Ads <span class="tag">Planned<\/span><\/td>/);
  assert.match(digital, /<div class="canvas-frame canvas-frame--actual" style="--cw:728;--ch:90;--safe:8;--bleed:0;--ui-t:0;--ui-b:0;--ui-l:0;--ui-r:0;--clear-l:0;--clear-r:0">/);
  assert.match(await read("dist/print/index.html"), /<td><strong>Letterhead · US Letter<\/strong><\/td><td><span style="white-space:nowrap">8\.5″ × 11″<\/span><\/td><td>0\.125″<\/td><td>0\.5″<\/td>/);
  assert.match(await read("dist/social/index.html"), /style="--cw:1080;--ch:1920;--safe:64;--bleed:0;--ui-t:250;--ui-b:340;/, "platform bands reach the preview");

  // The derived layer carries only authored guidance, so the brand kit still reports what the client has not supplied.
  const { designs, machine } = await checkWorkspace(repoRoot);
  assert.deepEqual(machine.pages.map((page) => page.id), ["brand/color", "brand/typography", "digital", "index", "overview", "print", "social", "use/compose", "use/install", "web/components", "web/spacing"], "design and changelog pages are not guidance; the front page is the index and the overview sits beside it");
  assert.deepEqual(machine.index.changelog, { url: "/changelog.json", page: "/changelog/", releases: 1, latest: machine.index.system.version });
  assert.equal(JSON.parse(await read("dist/changelog.json")).releases[0].entries[0].area, "Maintenance");
  assert.equal(machine.counts.untyped, 0);
  assert.deepEqual(machine.warnings.map((warning) => warning.split(":")[0]), ["guidance group voice is empty", 'no asset is annotated data-timds-role="logo"; the brand kit has no logo']);
  assert.equal(machine.formats.count, 48);
  assert.ok(machine.formats.groups.flatMap((group) => group.formats).every((format) => format.planned === true && !format.pageUrl));
  assert.deepEqual(designs, { enabled: true, designCount: 1, pageCount: 9, stateCount: 11, journeyCount: 2, warnings: [] }, "the sample journeys cover the sample's pages with states, so a fresh scaffold has no journey warning");
  assert.deepEqual(machine.index.designs, { url: "/designs.json", count: 1, pages: 9, states: 11, journeys: 2 });
  assert.match(await read("dist/designs/index.html"), /<a class="td-directory-journey" href="\/designs\/website\/journeys\/get-in-touch\/">/);
  assert.match(await read("dist/designs/index.html"), /<link rel="llms-txt" type="text\/plain" href="\/llms\.txt">[\s\S]*<p class="td-directory-agents">AI agents: start at <a href="\/llms\.txt">\/llms\.txt<\/a>\.<\/p>\n  <\/body>/, "the designs directory points at the entry point");
  assert.doesNotMatch(await read("dist/designs/website/contact/index.html"), /llms-txt|class="agents"/, "a design is the page as authored");
  assert.doesNotMatch(await read("dist/brand/color/index.md"), /AI agents/, "the visible line sits outside <main>, so the Markdown mirror has no trace of it");
  assert.match(await read("dist/robots.txt"), /entry point is \/llms\.txt/);
  assert.match(await read("dist/designs/website/journeys/get-in-touch/index.html"), /<iframe src="\/designs\/website\/contact\/sent\.html" title="Message sent"/);
  const designsDocument = JSON.parse(await read("dist/designs.json"));
  assert.deepEqual(designsDocument.designs[0].pages.map((page) => [page.route, page.states.map((state) => state.name)]), STARTER_DESIGN_ROUTES);
  assert.deepEqual(designsDocument.designs[0].pages.slice(0, 1).map((page) => [page.route, page.title]), [["/", "Home"]]);

  // JavaScript survives the complete build/check/extraction path without running on the build host.
  // The route is one the starter does not ship, so the stock pages stay as they are.
  await fs.writeFile(path.join(repoRoot, "src/designs/website/pages/pricing.html"), '<section class="hero"><h1>Pricing</h1><button onclick="this.textContent=\'Done\'">Try</button><script src="/assets/interactions.js"></script></section>\n');
  await fs.mkdir(path.join(repoRoot, "src/assets"), { recursive: true });
  await fs.writeFile(path.join(repoRoot, "src/assets/interactions.js"), 'document.body.dataset.ready = "true";');
  assert.equal((await checkWorkspace(repoRoot)).designs.pageCount, STARTER_DESIGN_ROUTES.length + 1);
  assert.match(await read("dist/designs/website/pricing/index.html"), /<script src="\/assets\/interactions\.js"><\/script>/);
  assert.equal(await read("dist/assets/interactions.js"), 'document.body.dataset.ready = "true";');

  // A design may use only what the system defines; check names the file and what it reached for.
  await fs.writeFile(path.join(repoRoot, "src/designs/website/pages/pricing.html"), '<section class="hero fancy"><h1>Pricing</h1><p style="color:red">x</p><script>1</script></section>\n');
  await assert.rejects(checkWorkspace(repoRoot), (error) => /src\/designs\/website\/pages\/pricing\.html: uses classes the linked stylesheets do not declare \(fancy\)/.test(error.message)
    && /pricing\.html: 1 element has a style attribute/.test(error.message));
  await fs.rm(path.join(repoRoot, "src/designs/website/pages/pricing.html"));
  // A state without its default page, and a view that would collide with the designs output, both stop the build.
  await fs.writeFile(path.join(repoRoot, "src/designs/website/pages/orders.empty.html"), "<h1>No orders</h1>\n");
  // The stock build renders the designs itself; a captured run carries its error output.
  await assert.rejects(runWithOutputSink(() => {}, () => checkWorkspace(repoRoot)), /route \/orders of design website has states .* but no default page; author pages\/orders\.html first/);
  await fs.rm(path.join(repoRoot, "src/designs/website/pages/orders.empty.html"));
  site.views.push({ id: "designs", label: "Designs", pages: [{ slug: "", title: "Designs", planned: true }] });
  await writeJson(path.join(repoRoot, "src/site.json"), site);
  fails("build", /may not declare a view named designs while src\/designs\/ exists/);
  site.views.pop();
  await writeJson(path.join(repoRoot, "src/site.json"), site);

  // Authoring a planned page without clearing its flag, and the reverse, both stop the build.
  await fs.writeFile(path.join(repoRoot, "src/pages/brand/voice.html"), '<span class="eyebrow">Brand</span>\n<h1 class="page-title">Voice</h1>\n<section class="block" id="rules"><h2 class="h2">Rules</h2><p>Lead with the answer.</p></section>\n');
  fails("build", /remove "planned": true from brand\/voice/);
  const voice = site.views[0].pages.find((page) => page.slug === "voice");
  delete voice.planned;
  await writeJson(path.join(repoRoot, "src/site.json"), site);
  assert.match(run("build"), /12 pages/);
  assert.match(await read("dist/brand/voice/index.html"), /Lead with the answer/);
  await fs.rm(path.join(repoRoot, "src/pages/brand/voice.html"));
  fails("build", /src\/pages\/brand\/voice\.html is missing/);
  voice.planned = true;
  await writeJson(path.join(repoRoot, "src/site.json"), site);

  await fs.writeFile(path.join(repoRoot, "src/pages/orphan.html"), "<h1>Orphan</h1>\n");
  fails("check", /src\/pages\/orphan\.html is not declared in src\/site\.json/);
  await fs.rm(path.join(repoRoot, "src/pages/orphan.html"));

  const colorSource = await read("src/pages/brand/color.html");
  await fs.writeFile(path.join(repoRoot, "src/pages/brand/color.html"), colorSource.replace("{{tokens:color}}", "{{tokens:colour}}"));
  fails("check", /tokens\.json has no colour group/);
  await fs.writeFile(path.join(repoRoot, "src/pages/brand/color.html"), colorSource.replace("{{tokens:color}}", "{{palette}}"));
  fails("check", /unknown placeholder \{\{palette\}\}/);
  await fs.writeFile(path.join(repoRoot, "src/pages/brand/color.html"), colorSource);

  // A format names a declared page, ids are unique across groups, and a page previews only a declared format.
  const formats = JSON.parse(await read("src/formats.json"));
  formats.print.formats.letterhead.page = "print/stationery";
  await writeJson(path.join(repoRoot, "src/formats.json"), formats);
  fails("check", /format print\.letterhead names the page "print\/stationery", which src\/site\.json does not declare/);
  formats.print.formats.letterhead.page = "print/letterheads";
  formats.social.formats.letterhead = { ...formats.print.formats.letterhead };
  await writeJson(path.join(repoRoot, "src/formats.json"), formats);
  fails("check", /declares the format letterhead twice/);
  delete formats.social.formats.letterhead;
  await writeJson(path.join(repoRoot, "src/formats.json"), formats);
  const digitalSource = await read("src/pages/digital/index.html");
  await fs.writeFile(path.join(repoRoot, "src/pages/digital/index.html"), digitalSource.replace("{{canvas:gdn-728x90}}", "{{canvas:gdn-728x91}}"));
  fails("check", /uses \{\{canvas:gdn-728x91\}\}, but src\/formats\.json declares no format gdn-728x91/);
  await fs.writeFile(path.join(repoRoot, "src/pages/digital/index.html"), digitalSource.replace("{{formats:digital}}", "{{formats:screen}}"));
  fails("check", /src\/formats\.json has no screen group/);
  await fs.writeFile(path.join(repoRoot, "src/pages/digital/index.html"), digitalSource);

  await fs.appendFile(path.join(repoRoot, "src/styles/system.css"), "\n#facade { color: var(--color-ink); }\n.button--danger { background: #b00020; }\n");
  fails("check", /Color literals belong in tokens\.json.*\(src\/styles\/system\.css:\d+\)/);
});


test("the starter's sample website design ships the default pages and the article designs", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true, name: "Client & Co" });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const { designs, machine } = await checkWorkspace(repoRoot);
  const stateCount = STARTER_DESIGN_ROUTES.reduce((count, [, states]) => count + states.length, 0);
  assert.deepEqual([STARTER_DESIGN_ROUTES.length, stateCount], [9, 11]);
  assert.deepEqual(designs, { enabled: true, designCount: 1, pageCount: 9, stateCount: 11, journeyCount: 2, warnings: [] });
  // A fresh scaffold keeps its two expected brand warnings; the new pages add none.
  assert.deepEqual(machine.warnings.map((warning) => warning.split(":")[0]), ["guidance group voice is empty", 'no asset is annotated data-timds-role="logo"; the brand kit has no logo']);

  // Every route and state is built under the design's place in the artifact.
  for (const [route, states] of STARTER_DESIGN_ROUTES) {
    const directory = path.join("dist/designs/website", route === "/" ? "" : route);
    for (const state of states) {
      assert.match(await read(path.join(directory, state === "default" ? "index.html" : `${state}.html`)), /class="site-header/, `${route} ${state}`);
    }
  }

  const document = JSON.parse(await read("dist/designs.json"));
  assert.deepEqual([document.pageCount, document.stateCount, document.journeyCount], [9, 11, 2]);
  const [website] = document.designs;
  assert.deepEqual([website.id, website.title], ["website", "Marketing site"]);
  assert.deepEqual(website.pages.map((page) => [page.route, page.states.map((state) => state.name)]), STARTER_DESIGN_ROUTES);

  // Two journeys: getting in touch, and reading an article from the list (its empty state a branch) to the topic.
  assert.deepEqual(website.journeys.map((journey) => [journey.id, journey.title]), [["get-in-touch", "Getting in touch"], ["read-an-article", "Reading an article"]]);
  const reading = website.journeys[1];
  const screens = reading.steps.flatMap((step) => step.screens.map((screen) => [screen.route, screen.state]));
  const branches = reading.steps.flatMap((step) => step.branches.map((screen) => [screen.route, screen.state]));
  assert.deepEqual(screens, [["/articles", "default"], ["/articles/example-article", "default"], ["/topics/example-topic", "default"]]);
  assert.deepEqual(branches, [["/articles", "empty"]]);
  assert.equal(reading.url, "/designs/website/journeys/read-an-article/");
  const storyboard = await read("dist/designs/website/journeys/read-an-article/index.html");
  for (const url of ["/designs/website/articles/", "/designs/website/articles/empty.html", "/designs/website/articles/example-article/", "/designs/website/topics/example-topic/"]) {
    assert.ok(storyboard.includes(`<iframe src="${url}"`), `the storyboard shows ${url}`);
  }
  assert.match(await read("dist/designs/index.html"), /<a class="td-directory-journey" href="\/designs\/website\/journeys\/read-an-article\/">/);

  // Every page carries the header navigation (Home, Articles, About, Contact) and a footer linking Privacy and Terms.
  for (const [route] of STARTER_DESIGN_ROUTES) {
    const page = parseHtml(await read(path.join("dist/designs/website", route === "/" ? "" : route, "index.html")));
    const nav = findOne(page, (node) => hasClass(node, "site-nav"));
    assert.ok(nav, `${route} has the site navigation`);
    assert.deepEqual(byTag(nav, "a").map((link) => [textOf(link).trim(), link.attrs.href]), [
      ["Home", "/designs/website/"],
      ["Articles", "/designs/website/articles/"],
      ["About", "/designs/website/about/"],
      ["Contact", "/designs/website/contact/"],
    ], `${route} navigation`);
    const footer = findOne(page, (node) => hasClass(node, "site-footer"));
    assert.ok(footer, `${route} has the site footer`);
    const footerLinks = byTag(footer, "a").map((link) => link.attrs.href);
    for (const href of ["/designs/website/privacy/", "/designs/website/terms/"]) assert.ok(footerLinks.includes(href), `${route} footer links ${href}`);
  }

  // The article body is one prose wrapper of plain semantic elements, so a site styles rendered rich text with one class.
  const article = parseHtml(await read("dist/designs/website/articles/example-article/index.html"));
  const proses = findAll(article, (node) => hasClass(node, "prose"));
  assert.equal(proses.length, 1, "one prose wrapper");
  const [prose] = proses;
  for (const tag of ["h2", "h3", "p", "strong", "em", "code", "ul", "ol", "li", "blockquote", "pre", "figure", "figcaption", "table"]) {
    assert.ok(byTag(prose, tag).length, `the prose holds a ${tag}`);
  }
  assert.ok(byTag(prose, "a").some((link) => link.attrs.href), "the prose holds a link");
  const insidePre = new Set(byTag(prose, "pre").flatMap((pre) => byTag(pre, "code")));
  assert.ok(byTag(prose, "code").some((code) => !insidePre.has(code)), "the prose holds inline code outside the pre");
  assert.ok(byTag(prose, "figure").some((figure) => byTag(figure, "figcaption").length), "a figure carries its caption");
  // Its elements are styled by the prose wrapper, not by classes of their own.
  const classed = [...byTag(prose, "h2"), ...byTag(prose, "p"), ...byTag(prose, "blockquote"), ...byTag(prose, "table")].filter((node) => classList(node).length);
  assert.deepEqual(classed, [], "the prose elements are plain");
  // A table keeps its semantics and scrolls inside the one classed wrapper a body holds.
  const scrollers = findAll(prose, (node) => hasClass(node, "table-scroll"));
  assert.equal(scrollers.length, 1, "one table wrapper");
  assert.equal(byTag(scrollers[0], "table").length, 1, "the table sits inside its scroll wrapper");
});

test("designs init adopts website designs in a system scaffolded without them", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  // Simulate the earlier scaffold: no designs, and no layout block.
  await fs.rm(path.join(repoRoot, "src/designs"), { recursive: true });
  const stylesheet = await read("src/styles/system.css");
  const stripped = stylesheet.replace(/\/\* ---- site layout ---- \*\/[\s\S]*?\/\* ---- end site layout ---- \*\/\n/, "");
  assert.notEqual(stripped, stylesheet);
  await fs.writeFile(path.join(repoRoot, "src/styles/system.css"), stripped);
  await fs.appendFile(path.join(repoRoot, "scripts/build.mjs"), "// client change\n");

  const result = await initializeDesigns(repoRoot);
  for (const relative of ["contact.sent.html", "about.html", "privacy.html", "terms.html", "404.html", "articles/example-article.html", "topics/example-topic.html"]) {
    await fs.access(path.join(repoRoot, "src/designs/website/pages", relative));
  }
  assert.equal(result.stylesheet, "appended", "the stock token names let the layout block be restored");
  assert.deepEqual(result.missingClasses, [], "the appended block declares every class the default pages and the article designs use");
  const appended = (await read("src/styles/system.css")).split("/* ---- site layout ---- */")[1] ?? "";
  assert.match(appended, /\.site-footer\b/);
  assert.match(appended, /\.prose\b/, "the article's prose wrapper is part of the layout block");
  assert.match(await read("scripts/build.mjs"), /client change/, "designs init never touches a script");
  const checked = await checkWorkspace(repoRoot);
  assert.deepEqual([checked.designs.pageCount, checked.designs.stateCount, checked.designs.journeyCount, checked.designs.warnings], [9, 11, 2, []]);
  await assert.rejects(initializeDesigns(repoRoot), /src\/designs\/ already holds a design \(website\)/);

  // A system that renamed its tokens is told which classes the sample needs rather than given a block that would not resolve.
  await fs.rm(path.join(repoRoot, "src/designs"), { recursive: true });
  await fs.writeFile(path.join(repoRoot, "src/styles/system.css"), stripped);
  const tokens = JSON.parse(await read("tokens.json"));
  tokens.spacing = tokens.space;
  delete tokens.space;
  await fs.rename(path.join(repoRoot, "tokens/space.json"), path.join(repoRoot, "tokens/spacing.json"));
  // A designs directory that holds no design, only placeholder files (an older brand-kit system holds .gitkeep), is not set up yet:
  // init proceeds without --force and leaves the files already there alone.
  await fs.mkdir(path.join(repoRoot, "src/designs"));
  await fs.writeFile(path.join(repoRoot, "src/designs/.gitkeep"), "");
  await fs.writeFile(path.join(repoRoot, "src/designs/NOTES.md"), "authored\n");
  const renamed = await initializeDesigns(repoRoot);
  await fs.access(path.join(repoRoot, "src/designs/website/pages/index.html"));
  await fs.access(path.join(repoRoot, "src/designs/.gitkeep"));
  assert.equal(await read("src/designs/NOTES.md"), "authored\n");
  assert.equal(renamed.stylesheet, "untouched");
  // The list is the layout block's own classes the sample uses: the original pieces and the article's prose among them.
  const starterStylesheet = await fs.readFile(path.join(templatesRoot, "starter/src/styles/system.css"), "utf8");
  const block = starterStylesheet.slice(starterStylesheet.indexOf("/* ---- site layout ---- */"), starterStylesheet.indexOf("/* ---- end site layout ---- */"));
  const blockClasses = new Set([...block.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((match) => match[1]));
  for (const className of ["form", "hero", "notice", "prose", "section", "site-footer", "site-header", "site-header__brand", "site-nav", "wrap"]) {
    assert.ok(renamed.missingClasses.includes(className), `${className} is named as missing`);
  }
  assert.deepEqual(renamed.missingClasses.filter((className) => !blockClasses.has(className)), [], "only classes the stock block declares are named");
  assert.deepEqual(renamed.missingClasses, [...renamed.missingClasses].sort());
  assert.equal(await read("src/styles/system.css"), stripped);

  // --force rewrites the sample and nothing else.
  const forced = await initializeDesigns(repoRoot, { force: true });
  assert.equal(forced.destination, renamed.destination);
  assert.match(await read("scripts/build.mjs"), /client change/);
});

test("standalone init accepts explicit immutable identity and JSON-safe text", async (t) => {
  const parent = await temporaryDirectory(t);
  const root = path.join(parent, "ephemeral-workspace");
  const options = { standalone: true, name: 'Client "Brand"', systemId: "client/immutable-123", description: "First line\nSecond line" };
  const result = await initializeRepository(root, options);
  assert.equal(result.manifest.name, options.name);
  assert.equal(result.manifest.systemId, options.systemId);
  assert.equal(result.manifest.description, options.description);
  assert.equal(result.layout, "standalone");
  assert.match(result.package.version, /^0\.1\./);
  await initializeRepository(root, options);
  await assert.rejects(initializeRepository(root, { ...options, systemId: "other/id" }), /conflicts/);
  await assert.rejects(initializeRepository(path.join(parent, "bad"), { systemId: "../bad" }), /hierarchical/);
});


test("standalone publication treats a GitHub bootstrap commit as an initial contract", async (t) => {
  const root = await temporaryDirectory(t);
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  await fs.writeFile(path.join(root, "README.md"), "Bootstrap\n");
  execFileSync("git", ["add", "README.md"], { cwd: root });
  execFileSync("git", ["commit", "-m", "Bootstrap"], { cwd: root, stdio: "ignore" });
  const bootstrap = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root }).toString().trim();
  await initializeRepository(root, { standalone: true });
  const workflow = await fs.readFile(path.join(root, ".github/workflows/timds-design-system.yml"), "utf8");
  const condition = workflow.split("\n").find((line) => line.includes('if [[ "$EVENT_NAME"'));
  const script = `${condition}\n echo bump;\nelse\n echo initial;\nfi`;
  const evaluate = (before) => execFileSync("bash", ["-c", script], { cwd: root, env: { ...process.env, EVENT_NAME: "push", BEFORE_SHA: before } }).toString().trim();
  assert.equal(evaluate(bootstrap), "initial");
  execFileSync("git", ["add", "timds.json"], { cwd: root });
  execFileSync("git", ["commit", "-m", "Initial contract"], { cwd: root, stdio: "ignore" });
  assert.equal(evaluate(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root }).toString().trim()), "bump");
});


test("upgrade preserves pre-home routes and customized Install links", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  gitInit(repoRoot);
  await initializeRepository(repoRoot, { standalone: true, name: "Client & Co" });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const site = JSON.parse(await read("src/site.json"));
  const record = JSON.parse(await read(".timds/starter.json"));
  // Before 0.1.485 the overview occupied /, Use occupied /use/, and the
  // Install fragment linked directly to that route. Preserve a client's
  // addition while upgrading the recorded catalog to the current title.
  delete site.home;
  site.views.find(view => view.id === "use").pages.find(page => page.slug === "").title = "Using the system";
  record.baseline.site = structuredClone(site);
  record.version = "0.1.484";
  const oldInstall = (await read("src/pages/use/install.html")).replaceAll("{{page:use/compose}}", "/use/");
  for (const anchor of ["mcp", "products", "change"]) assert.ok(oldInstall.includes(`/use/#${anchor}`));
  record.files["src/pages/use/install.html"] = createHash("sha256").update(oldInstall).digest("hex");
  const authoredInstall = `${oldInstall}\n<!-- This client's installation guidance. -->\n`;
  const authoredOverview = await read("src/pages/index.html");
  await writeJson(path.join(repoRoot, "src/site.json"), site);
  await writeJson(path.join(repoRoot, ".timds/starter.json"), record);
  await fs.writeFile(path.join(repoRoot, "src/pages/use/install.html"), authoredInstall);
  commitAll(repoRoot, "Customize the pre-home Install page");
  const before = await checkWorkspace(repoRoot);

  const upgraded = await upgradeRepository(repoRoot);
  assert.ok(upgraded.starter.check, "the changed catalog runs the full artifact check during upgrade");
  assert.ok(upgraded.starter.site.advanced.includes("use.title"));
  assert.equal(upgraded.starter.files.find(file => file.path === "src/pages/use/install.html").status, "customized");
  assert.equal(JSON.parse(await read("src/site.json")).home, undefined);
  assert.equal(await read("src/pages/use/install.html"), authoredInstall);
  assert.equal(await read("src/pages/index.html"), authoredOverview);
  assert.deepEqual(upgraded.starter.check.machine.pages.map(page => page.id), before.machine.pages.map(page => page.id), "guidance routes remain stable without duplicate aliases");
  assert.match(await read("dist/use/install/index.html"), /href="\/use\/#mcp"/, "the customized Install page keeps its own links");
  await fs.access(path.join(repoRoot, "dist/use/index.html"));
  await assert.rejects(fs.access(path.join(repoRoot, "dist/overview/index.html")), { code: "ENOENT" });

  commitAll(repoRoot, "Upgrade without moving the front page");
  const repeated = await upgradeRepository(repoRoot);
  assert.deepEqual(repeated.starter.written, []);
  assert.equal(repeated.starter.recordWritten, false);
  assert.equal(await read("src/pages/use/install.html"), authoredInstall);
});

test("starter sync and upgrade bring a system to a later scaffold, refuse dirty starter files, and roll back a failed sync", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  gitInit(repoRoot);
  await initializeRepository(repoRoot, { standalone: true, name: "Client & Co" });
  await rewindStarter(repoRoot);
  commitAll(repoRoot, "A system from a release with only Brand and Web");
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const before = await checkWorkspace(repoRoot);
  assert.deepEqual(before.machine.pages.map((page) => page.id), ["brand/color", "brand/typography", "index", "web/components", "web/spacing"]);

  // The sync rewrites the catalogs and layout whole, so it refuses to run over uncommitted changes to the files it writes.
  await fs.appendFile(path.join(repoRoot, "src/layout.html"), "\n");
  await assert.rejects(syncStarterWorkspace(repoRoot), /Starter sync refuses to run over uncommitted changes to the files it writes:\n\s*M src\/layout\.html\nCommit or stash them first/);
  execFileSync("git", ["checkout", "--", "src/layout.html"], { cwd: repoRoot, stdio: "ignore" });

  const result = await syncStarterWorkspace(repoRoot);
  assert.deepEqual(result.files.filter((file) => file.status !== "current").map((file) => [file.path, file.status]), [
    ["src/scripts/compose.js", "created"],
    ["src/styles/canvas.css", "created"],
    ["src/site.json", "updated"],
    ["src/formats.json", "created"],
    ["src/pages/digital/index.html", "created"],
    ["src/pages/print/index.html", "created"],
    ["src/pages/social/index.html", "created"],
    ["src/pages/use/index.html", "created"],
    ["src/pages/use/compose.html", "created"],
    ["src/pages/use/install.html", "created"],
    ["src/layout.html", "updated"],
  ]);
  assert.deepEqual([result.site.addedViews, result.site.kept], [["digital", "social", "print", "use"], []]);
  assert.deepEqual([result.formats.addedGroups, result.formats.addedFormats.length, result.formats.kept, result.formats.skipped], [["print", "digital", "social"], 48, [], []]);
  // Structure and plumbing advance to stock while the original front page stays.
  const stockSite = JSON.parse(await fs.readFile(path.join(templatesRoot, "starter/src/site.json"), "utf8"));
  delete stockSite.home;
  assert.deepEqual(JSON.parse(await read("src/site.json")), stockSite);
  for (const relative of ["src/formats.json", "src/layout.html", "scripts/build.mjs", "scripts/check.mjs", "src/styles/canvas.css", "src/pages/print/index.html", "src/pages/use/index.html"]) {
    assert.equal(await read(relative), await fs.readFile(path.join(templatesRoot, "starter", relative), "utf8"), relative);
  }
  assert.deepEqual(result.check.machine.warnings.map((warning) => warning.split(":")[0]), ["guidance group voice is empty", 'no asset is annotated data-timds-role="logo"; the brand kit has no logo']);
  const record = JSON.parse(await read(".timds/starter.json"));
  assert.deepEqual([record.version, record.level, record.declined], [toolkitVersion, 1, []]);
  assert.deepEqual(Object.keys(record.files).sort(), [...starterPlumbingFiles, ...starterManagedFragments].map(([relative]) => relative).sort());
  assert.deepEqual(record.baseline.site, JSON.parse(await fs.readFile(path.join(templatesRoot, "starter/src/site.json"), "utf8")));

  // A second sync has nothing to do and runs no check.
  commitAll(repoRoot, "Sync the starter");
  const again = await syncStarterWorkspace(repoRoot);
  assert.deepEqual([again.written, again.check], [[], null]);
  assert.ok(again.files.every((file) => file.status === "current"), JSON.stringify(again.files));

  // Every upgrade syncs the starter, under the same clean-tree rule.
  await fs.appendFile(path.join(repoRoot, "src/site.json"), "\n");
  await assert.rejects(upgradeRepository(repoRoot), /Starter sync refuses to run over uncommitted changes to the files it writes:\n\s*M src\/site\.json/);
  const dirtyReceipt = await jsonFailure(["upgrade", "--root", repoRoot, "--json"], /uncommitted changes/);
  assert.deepEqual([dirtyReceipt.ok, dirtyReceipt.error.code], [false, "dirty_worktree"]);
  execFileSync("git", ["checkout", "--", "src/site.json"], { cwd: repoRoot, stdio: "ignore" });
  const upgraded = await upgradeRepository(repoRoot);
  assert.deepEqual(upgraded.starter.written, []);

  // upgrade --force stays with the managed boundary: a customized starter file is reported and kept, never replaced by upgrade.
  await fs.appendFile(path.join(repoRoot, "scripts/dev.mjs"), "\n// client change\n");
  commitAll(repoRoot, "Customize dev.mjs");
  const forcedUpgrade = await upgradeRepository(repoRoot, { force: true });
  assert.deepEqual(forcedUpgrade.starter.files.find((file) => file.path === "scripts/dev.mjs"), { path: "scripts/dev.mjs", status: "customized" });
  assert.deepEqual(forceReplaceable(forcedUpgrade.starter), ["scripts/dev.mjs"]);
  assert.match(await read("scripts/dev.mjs"), /client change/);

  // upgrade --json reports the sync the same way, with the starter status.
  const jsonLines = [];
  await runWithOutputSink((line) => jsonLines.push(line), () => runCli(["upgrade", "--root", repoRoot, "--json"]));
  const jsonReport = JSON.parse(jsonLines.join("\n"));
  assert.equal(jsonReport.ok, true);
  assert.deepEqual([jsonReport.starter.state, jsonReport.starter.plumbing, jsonReport.starter.version], ["current", "recorded", toolkitVersion]);
  assert.deepEqual([jsonReport.starter.written, jsonReport.starter.customized, jsonReport.starter.replaceable], [[], ["scripts/dev.mjs"], ["scripts/dev.mjs"]]);
  assert.equal(jsonReport.starter.currentFiles.length, forcedUpgrade.starter.files.length - 1);
  assert.deepEqual([jsonReport.starter.level, jsonReport.starter.current, jsonReport.starter.floor, jsonReport.starter.belowFloor, jsonReport.starter.behind, jsonReport.starter.pending], [1, 1, 1, false, 0, []]);
  assert.deepEqual(jsonReport.starter.site, { addedPages: [], addedViews: [], advanced: [], kept: [] });
  assert.deepEqual([jsonReport.starter.check, jsonReport.check], [null, null]);
  assert.deepEqual(jsonReport.designs, { setUp: true, designs: 1, pages: 9 });

  // A sync that fails its check runs before the managed files are touched, so the upgrade aborts with the repository as it was and a plain rerun is not refused.
  const manifest = JSON.parse(await read("timds.json"));
  await writeJson(path.join(repoRoot, "timds.json"), { ...manifest, workspace: { ...manifest.workspace, after: { build: [["node", "-e", "console.error('client change broke the build'); process.exit(1)"]] } } });
  await fs.rm(path.join(repoRoot, "src/styles/canvas.css"));
  await fs.rm(path.join(repoRoot, ".agents/skills/timds-edit-design-system"), { recursive: true });
  commitAll(repoRoot, "Break the build and drop the managed skill");
  for (const attempt of [1, 2]) {
    if (attempt === 2) {
      const receipt = await jsonFailure(["upgrade", "--root", repoRoot, "--json"], /Starter sync was rolled back/);
      assert.deepEqual([receipt.ok, receipt.error.code], [false, "check_failed"]);
      assert.match(receipt.error.message, /client change broke the build/);
    }
    await assert.rejects(upgradeRepository(repoRoot), /Starter sync was rolled back because the workspace check failed afterwards/, `attempt ${attempt}`);
    await assert.rejects(fs.access(path.join(repoRoot, ".agents/skills/timds-edit-design-system")), /ENOENT/, "the managed skill was not reinstalled by the aborted upgrade");
    await assert.rejects(fs.access(path.join(repoRoot, "src/styles/canvas.css")), /ENOENT/);
    assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" }).trim(), "", "nothing is left behind");
  }
});

test("a starter-based system below the floor is refused before any write, and check, doctor and status only report it", async (t) => {
  for (const shape of ["no level", "no record"]) {
    const repoRoot = await temporaryDirectory(t);
    gitInit(repoRoot);
    await initializeRepository(repoRoot, { standalone: true });
    const recordPath = path.join(repoRoot, ".timds/starter.json");
    if (shape === "no record") await fs.rm(recordPath);
    else {
      const record = JSON.parse(await fs.readFile(recordPath, "utf8"));
      delete record.level;
      delete record.declined;
      await writeJson(recordPath, record);
    }
    await staleAggregates(repoRoot);
    commitAll(repoRoot, `A system with ${shape} and a stale tokens.json aggregate`);
    const clean = (label) => assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" }).trim(), "", `${shape}: ${label} wrote nothing`);
    const belowFloor = (error) => error.failureCode === "below_floor" && /predates starter levels/.test(error.message) && /Regenerate it from the current starter/.test(error.message);
    await assert.rejects(upgradeRepository(repoRoot), belowFloor);
    clean("upgradeRepository");
    await assert.rejects(syncStarterWorkspace(repoRoot), belowFloor);
    clean("starter sync");
    await assert.rejects(runWithOutputSink(() => {}, () => runCli(["starter", "migrate", "--root", repoRoot])), belowFloor);
    clean("starter migrate");
    await assert.rejects(runWithOutputSink(() => {}, () => runCli(["upgrade", "--root", repoRoot])), belowFloor);
    clean("upgrade");
    for (const argv of [["upgrade", "--json"], ["upgrade", "--version", "0.1.999", "--json"], ["starter", "migrate", "--json"]]) {
      const receipt = await jsonFailure([...argv, "--root", repoRoot], /predates starter levels/);
      assert.deepEqual([receipt.ok, receipt.error.code], [false, "below_floor"], argv.join(" "));
      clean(argv.join(" "));
    }
    assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" }).trim(), "", `${shape}: nothing was written`);
    // It still builds and stays editable until it is regenerated: check and doctor warn.
    const checked = await runWithOutputSink(() => {}, () => checkWorkspace(repoRoot));
    assert.ok(checked.machine.warnings.some((warning) => /predates starter levels/.test(warning)), checked.machine.warnings.join("\n"));
    const doctorLines = [];
    await runWithOutputSink((line) => doctorLines.push(line), () => runCli(["doctor", "--root", repoRoot, "--json"]));
    const doctor = JSON.parse(doctorLines.join("\n"));
    assert.deepEqual([doctor.ok, doctor.starter.belowFloor, doctor.starter.level, doctor.starter.floor], [true, true, 0, 1]);
    const statusLines = [];
    await runWithOutputSink((line) => statusLines.push(line), () => runCli(["starter", "status", "--root", repoRoot, "--json"]));
    assert.deepEqual(JSON.parse(statusLines.join("\n")), { starter: "starter", plumbing: shape === "no record" ? null : "toolkit", level: 0, current: 1, floor: 1, belowFloor: true, behind: 1, pending: [], declined: [], conflicts: [] });
  }
});

test("starter sync adds a view a newer scaffold declares to a system adopted under an earlier release", async (t) => {
  // A fresh scaffold is adopted at the current release. Rewind its record and
  // site model to the release before the Use view existed: the baseline site
  // lacks the view, the record never saw the fragment, and the system has
  // neither. This is the shape every adopted system has when a release adds a
  // managed view, so the sync's recorded mode must add it end to end.
  const repoRoot = await temporaryDirectory(t);
  gitInit(repoRoot);
  await initializeRepository(repoRoot, { standalone: true, name: "Client & Co" });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const dropUse = (site) => {
    const { home, ...rest } = site;
    return { ...rest, views: site.views.filter((view) => view.id !== "use") };
  };
  const record = JSON.parse(await read(".timds/starter.json"));
  assert.ok(record.files["src/pages/use/index.html"] && record.files["src/pages/use/compose.html"] && record.files["src/pages/use/install.html"], "a fresh scaffold records the Use fragments");
  delete record.files["src/pages/use/index.html"];
  delete record.files["src/pages/use/compose.html"];
  delete record.files["src/pages/use/install.html"];
  record.baseline.site = dropUse(record.baseline.site);
  record.version = "0.1.0";
  await writeJson(path.join(repoRoot, ".timds/starter.json"), record);
  await writeJson(path.join(repoRoot, "src/site.json"), dropUse(JSON.parse(await read("src/site.json"))));
  await fs.rm(path.join(repoRoot, "src/pages/use"), { recursive: true });
  commitAll(repoRoot, "Adopted before the Use view");

  const result = await syncStarterWorkspace(repoRoot);
  assert.deepEqual(result.site, { addedPages: [], addedViews: ["use"], advanced: [], kept: [] }, "a new view is reported as the view; its pages come with it");
  assert.deepEqual(result.files.filter((file) => file.status !== "current").map((file) => [file.path, file.status]), [
    ["src/site.json", "updated"],
    ["src/pages/use/index.html", "created"],
    ["src/pages/use/compose.html", "created"],
    ["src/pages/use/install.html", "created"],
  ]);
  for (const relative of ["src/pages/use/index.html", "src/pages/use/compose.html", "src/pages/use/install.html"]) {
    assert.equal(await read(relative), await fs.readFile(path.join(templatesRoot, "starter", relative), "utf8"), `${relative} is written byte for byte`);
  }
  const stockSite = JSON.parse(await fs.readFile(path.join(templatesRoot, "starter/src/site.json"), "utf8"));
  delete stockSite.home;
  assert.deepEqual(JSON.parse(await read("src/site.json")), stockSite, "the view is appended while the original overview remains the front page");
  assert.ok(["use", "use/install"].every((id) => result.check.machine.pages.map((page) => page.id).includes(id)), "the check that follows builds both pages at their existing routes");
  const after = JSON.parse(await read(".timds/starter.json"));
  assert.equal(after.version, toolkitVersion);
  assert.ok(after.files["src/pages/use/index.html"], "the record now carries the fragment so later syncs can refresh it while unmodified");
  assert.ok(after.baseline.site.views.some((view) => view.id === "use"));

  // A second sync has nothing to do; a fragment the system then edits is its own page and stays.
  commitAll(repoRoot, "Sync the Use view");
  const again = await syncStarterWorkspace(repoRoot);
  assert.deepEqual([again.written, again.check], [[], null]);
  await fs.appendFile(path.join(repoRoot, "src/pages/use/index.html"), "\n<p class=\"note\">Our own addition.</p>\n");
  commitAll(repoRoot, "Extend the Use page");
  const customized = await syncStarterWorkspace(repoRoot);
  assert.deepEqual(customized.files.find((file) => file.path === "src/pages/use/index.html").status, "customized");
  assert.match(await read("src/pages/use/index.html"), /Our own addition/);
});

test("starter sync reports customized files, rolls back when they break the check, and replaces them only with --force", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  // A fresh scaffold is recorded as adopted, so its first sync is a no-op.
  const fresh = await syncStarterWorkspace(repoRoot);
  assert.deepEqual([fresh.written, fresh.recordWritten, fresh.plumbing], [[], false, "toolkit"]);
  // A fresh scaffold's plumbing is the toolkit's outright: a local change is brought back to stock, reported, and nothing halts or needs --force.
  assert.equal(JSON.parse(await read(".timds/starter.json")).plumbing, "toolkit");
  await fs.appendFile(path.join(repoRoot, "scripts/dev.mjs"), "\n// client change\n");
  const owned = await syncStarterWorkspace(repoRoot);
  assert.deepEqual(owned.files.find((file) => file.path === "scripts/dev.mjs"), { note: "the toolkit's in this system; a local change was replaced", path: "scripts/dev.mjs", status: "updated" });
  assert.deepEqual([owned.written, forceReplaceable(owned)], [["scripts/dev.mjs"], []]);
  assert.equal(await read("scripts/dev.mjs"), await fs.readFile(path.join(templatesRoot, "starter/scripts/dev.mjs"), "utf8"));
  assert.equal(JSON.parse(await read(".timds/starter.json")).plumbing, "toolkit", "the mode survives a sync");
  await writeJson(path.join(repoRoot, ".timds/starter.json"), { ...JSON.parse(await read(".timds/starter.json")), plumbing: "mine" });
  await assert.rejects(syncStarterWorkspace(repoRoot), /plumbing "mine"; it must be "toolkit" or "recorded"/);
  // A system without the record predates starter levels; the sync refuses it rather than adopting it.
  await fs.rm(path.join(repoRoot, ".timds/starter.json"));
  await assert.rejects(syncStarterWorkspace(repoRoot), (error) => error.failureCode === "below_floor");
  await initializeRepository(repoRoot, { standalone: true }).catch(() => {});

  // In the recorded mode a customized stub is reported and kept; the prompt and --force decide it.
  const owner = await temporaryDirectory(t);
  await initializeRepository(owner, { standalone: true });
  const readOwner = (relative) => fs.readFile(path.join(owner, relative), "utf8");
  const record = JSON.parse(await readOwner(".timds/starter.json"));
  delete record.plumbing;
  await writeJson(path.join(owner, ".timds/starter.json"), record);
  await fs.appendFile(path.join(owner, "scripts/dev.mjs"), "\n// client change\n");
  const kept = await syncStarterWorkspace(owner);
  assert.deepEqual(kept.files.find((file) => file.path === "scripts/dev.mjs"), { path: "scripts/dev.mjs", status: "customized" });
  assert.match(await readOwner("scripts/dev.mjs"), /client change/, "a customized script is reported and kept");
  assert.equal(JSON.parse(await readOwner(".timds/starter.json")).files["scripts/dev.mjs"], record.files["scripts/dev.mjs"], "a customized file keeps the hash the toolkit last wrote");

  // --force names each customized plumbing file it replaces and nothing else; an overview fragment this system wrote itself is its own page and survives.
  const ownOverview = '<span class="eyebrow">Print</span>\n<h1 class="page-title">Our print</h1>\n<section class="block" id="rules"><h2 class="h2">Rules</h2><p>Paper first.</p></section>\n';
  await fs.writeFile(path.join(owner, "src/pages/print/index.html"), ownOverview);
  await assert.rejects(syncStarterWorkspace(owner, { force: ["src/pages/print/index.html"] }), /--force replaces only the starter's stock scripts and stylesheets, named one by one: scripts\/build\.mjs, .*\. Not src\/pages\/print\/index\.html;/);
  await assert.rejects(syncStarterWorkspace(owner, { force: ["scripts/viewer.mjs"] }), /Not scripts\/viewer\.mjs;/);
  // In a terminal the sync asks about each customized file instead; the answers decide, and a diff can be shown first.
  const asked = [];
  const diffed = [];
  const prompt = createPlumbingPrompt({
    ask: async (question) => { asked.push(question); return asked.length === 1 ? "d" : asked.length === 2 ? "nonsense" : "k"; },
    showDiff: async (file) => { diffed.push([file.path, file.templatePath.endsWith("templates/starter/scripts/dev.mjs")]); },
  });
  const answered = await syncStarterWorkspace(owner, { decideCustomized: prompt });
  assert.deepEqual([asked.length, diffed], [3, [["scripts/dev.mjs", true]]], "the diff was shown once and an unknown answer was asked again");
  assert.deepEqual(answered.files.find((file) => file.path === "scripts/dev.mjs"), { note: "kept at the prompt", path: "scripts/dev.mjs", status: "customized" });
  const forced = await syncStarterWorkspace(owner, { force: ["scripts/dev.mjs"] });
  assert.deepEqual(forced.files.find((file) => file.path === "scripts/dev.mjs"), { note: "replaced with --force", path: "scripts/dev.mjs", status: "updated" });
  assert.deepEqual(forceReplaceable(forced), []);
  assert.equal(await readOwner("scripts/dev.mjs"), await fs.readFile(path.join(templatesRoot, "starter/scripts/dev.mjs"), "utf8"));
  assert.deepEqual(forced.files.find((file) => file.path === "src/pages/print/index.html"), { note: "this system's own page; never replaced, --force included", path: "src/pages/print/index.html", status: "customized" });
  assert.equal(await readOwner("src/pages/print/index.html"), ownOverview);
  assert.match(await readOwner("dist/print/index.html"), /Paper first/);
  assert.equal(forced.check.machine.warnings.length, 2);
});

test("starter sync merges around a view the client already declared", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true });
  await rewindStarter(repoRoot);
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const site = JSON.parse(await read("src/site.json"));
  const ownPrint = { id: "print", label: "Printed matter", blurb: "Paper", pages: [
    { slug: "letterheads", title: "Letterhead", summary: "Ours." },
    { slug: "swag", title: "Swag", planned: true },
  ] };
  site.views.push(ownPrint);
  await writeJson(path.join(repoRoot, "src/site.json"), site);
  await fs.mkdir(path.join(repoRoot, "src/pages/print"), { recursive: true });
  await fs.writeFile(path.join(repoRoot, "src/pages/print/letterheads.html"), '<span class="eyebrow">Print</span>\n<h1 class="page-title">Letterhead</h1>\n<section class="block" id="rules"><h2 class="h2">Rules</h2><p>Lead with the answer.</p></section>\n');
  await checkWorkspace(repoRoot);

  const result = await syncStarterWorkspace(repoRoot);
  const merged = JSON.parse(await read("src/site.json"));
  assert.deepEqual(merged.views.map((view) => view.id), ["brand", "web", "print", "digital", "social", "use"], "the client's view keeps its place; new views follow");
  const print = merged.views[2];
  assert.deepEqual([print.label, print.blurb], ["Printed matter", "Paper"]);
  assert.deepEqual(print.pages.map((page) => [page.slug, page.planned === true]), [
    ["", false],
    ["letterheads", false],
    ["business-cards", true], ["brochures", true], ["booklets", true], ["worksheets", true], ["calendars", true], ["notepads", true], ["conference-banners", true], ["posters", true],
    ["swag", true],
  ], "stock pages are added as planned after their predecessors; the client's own page stays");
  assert.deepEqual(print.pages[1], { slug: "letterheads", title: "Letterhead", summary: "Ours." }, "a page the client declared keeps every field");
  assert.deepEqual(result.site.addedViews, ["digital", "social", "use"]);
  assert.deepEqual(result.site.addedPages.filter((id) => id.startsWith("print")), ["print", "print/business-cards", "print/brochures", "print/booklets", "print/worksheets", "print/calendars", "print/notepads", "print/conference-banners", "print/posters"]);
  assert.deepEqual(result.site.kept.map((kept) => [kept.path, kept.current]), [["print.label", "Printed matter"], ["print.blurb", "Paper"], ["print/letterheads.title", "Letterhead"], ["print/letterheads.group", undefined], ["print/letterheads.summary", "Ours."]]);
  assert.ok(describeStarterSync(result).includes('Kept print/letterheads.group undeclared; the scaffold now says "Stationery".'), describeStarterSync(result).join("\n"));
  // The next sync knows the view and has nothing new to say about it.
  const quiet = await syncStarterWorkspace(repoRoot);
  assert.deepEqual([quiet.written, quiet.site.kept, quiet.formats.kept], [[], [], []]);
  assert.equal(result.files.find((file) => file.path === "src/pages/print/index.html").status, "created", "the overview fragment is written because the sync added its page");
  assert.deepEqual(result.formats.skipped, []);
  assert.equal(result.check.machine.warnings.length, 2, "the two scaffold warnings");
  assert.match(await read("dist/print/index.html"), /Letterhead · US Letter/);
  assert.match(await read("dist/print/letterheads/index.html"), /Lead with the answer/);

  // A planned overview the client declared has nothing to lose: it receives the stock fragment and becomes authored under the client's title.
  await rewindStarter(repoRoot);
  const declaredOverview = JSON.parse(await read("src/site.json"));
  declaredOverview.views.push({ id: "social", label: "Social", pages: [{ slug: "", title: "Social", planned: true }] });
  await writeJson(path.join(repoRoot, "src/site.json"), declaredOverview);
  const plannedOverview = await syncStarterWorkspace(repoRoot);
  assert.deepEqual(plannedOverview.files.find((file) => file.path === "src/pages/social/index.html"), { path: "src/pages/social/index.html", status: "created" });
  const social = JSON.parse(await read("src/site.json")).views.find((view) => view.id === "social");
  assert.deepEqual([social.label, social.pages[0]], ["Social", { slug: "", title: "Social" }]);
  assert.ok(plannedOverview.site.advanced.includes("social.planned"));
  assert.deepEqual(plannedOverview.site.kept.map((kept) => kept.path), ["social.label", "social.blurb", "social.title", "social.group", "social.summary"]);
  assert.match(await read("dist/social/index.html"), /<h1 class="page-title">/);
  assert.equal(plannedOverview.check.machine.warnings.length, 2);
});

test("a later scaffold advances starter fields the client never changed and keeps the ones they did", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  await initializeRepository(repoRoot, { standalone: true });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  // Stand in for a system synced against an earlier scaffold: move the record's baseline and the client's files back together.
  const record = JSON.parse(await read(".timds/starter.json"));
  const site = JSON.parse(await read("src/site.json"));
  const formats = JSON.parse(await read("src/formats.json"));
  const web = (model) => model.views.find((view) => view.id === "web");
  web(record.baseline.site).label = "Web";
  web(site).label = "Web";
  web(record.baseline.site).blurb = "Interface system";
  web(site).blurb = "Our interfaces";
  web(record.baseline.site).pages = web(record.baseline.site).pages.filter((page) => page.slug !== "email-templates");
  web(site).pages = web(site).pages.filter((page) => page.slug !== "email-templates");
  record.baseline.formats.print.formats.letterhead.stock = "Older stock note.";
  formats.print.formats.letterhead.stock = "Older stock note.";
  record.baseline.formats.print.formats.letterhead.safe = 0.75;
  formats.print.formats.letterhead.safe = 1;
  const olderCheck = "// an older stock check script\n";
  await fs.writeFile(path.join(repoRoot, "scripts/check.mjs"), olderCheck);
  record.files["scripts/check.mjs"] = createHash("sha256").update(olderCheck).digest("hex");
  await writeJson(path.join(repoRoot, ".timds/starter.json"), record);
  await writeJson(path.join(repoRoot, "src/site.json"), site);
  await writeJson(path.join(repoRoot, "src/formats.json"), formats);

  const result = await syncStarterWorkspace(repoRoot);
  assert.deepEqual(result.site, { addedPages: ["web/email-templates"], addedViews: [], advanced: ["web.label"], kept: [{ current: "Our interfaces", path: "web.blurb", stock: "Web & email system" }] });
  assert.deepEqual([result.formats.advanced, result.formats.kept], [["print.letterhead.stock"], [{ current: 1, path: "print.letterhead.safe", stock: 0.5 }]]);
  assert.equal(result.files.find((file) => file.path === "scripts/check.mjs").status, "updated", "a file at the hash the toolkit last wrote is stock, whatever release wrote it");
  assert.equal(await read("scripts/check.mjs"), await fs.readFile(path.join(templatesRoot, "starter/scripts/check.mjs"), "utf8"));
  const synced = JSON.parse(await read("src/site.json"));
  assert.deepEqual([web(synced).label, web(synced).blurb, web(synced).pages.map((page) => page.slug)], ["Web DS", "Our interfaces", ["spacing", "photography", "components", "layout", "email", "email-templates"]]);
  assert.equal(result.check.machine.warnings.length, 2);

  // In the recorded mode a customized file keeps the hash the toolkit last wrote for it, so reverting to that version is recognized as stock again instead of needing --force.
  const olderHash = createHash("sha256").update(olderCheck).digest("hex");
  const synchronizedRecord = JSON.parse(await read(".timds/starter.json"));
  synchronizedRecord.plumbing = "recorded";
  synchronizedRecord.files["scripts/check.mjs"] = olderHash;
  await writeJson(path.join(repoRoot, ".timds/starter.json"), synchronizedRecord);
  await fs.writeFile(path.join(repoRoot, "scripts/check.mjs"), `${olderCheck}// client change\n`);
  const customized = await syncStarterWorkspace(repoRoot);
  assert.equal(customized.files.find((file) => file.path === "scripts/check.mjs").status, "customized");
  assert.equal(JSON.parse(await read(".timds/starter.json")).files["scripts/check.mjs"], olderHash);
  await fs.writeFile(path.join(repoRoot, "scripts/check.mjs"), olderCheck);
  const reverted = await syncStarterWorkspace(repoRoot);
  assert.equal(reverted.files.find((file) => file.path === "scripts/check.mjs").status, "updated");
  assert.equal(await read("scripts/check.mjs"), await fs.readFile(path.join(templatesRoot, "starter/scripts/check.mjs"), "utf8"));
});


test("login reuses saved credentials without opening an authorization flow", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-cli-login-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const credentialsPath = path.join(root, "credentials.json");
  const { saveAccessToken } = await import("./auth.mjs");
  await saveAccessToken("https://saved.test", "timds_saved", { credentialsPath });
  await saveAccessToken("https://other.test", "timds_other", { credentialsPath });
  const lines = [];
  const result = await runWithOutputSink(line => lines.push(line), () => runCli(["auth", "login", "--root", root, "--credentials-path", credentialsPath, "--portal-url", "https://saved.test", "--oauth"]));
  assert.equal(result.reused, true);
  assert.equal(result.portal, "https://saved.test");
  const { savedPortalUrl } = await import("./auth.mjs");
  assert.equal(await savedPortalUrl({ credentialsPath }), "https://saved.test");
  assert.match(lines.join("\n"), /Already signed in/);
  assert.doesNotMatch(lines.join("\n"), /timds_saved/);
});

test("dev --port passes PORT to the workspace command and rejects invalid ports", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-cli-dev-port-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await initializeRepository(root, { standalone: true, provider: "hosted", portalUrl: "https://host.test" });
  const manifestPath = path.join(root, "timds.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.workspace.dev = [process.execPath, "-e", "require('fs').writeFileSync('received-port.txt', process.env.PORT)"];
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  await runCli(["dev", "--root", root, "--port", "4327"]);
  assert.equal(await fs.readFile(path.join(root, "received-port.txt"), "utf8"), "4327");
  await assert.rejects(runCli(["dev", "--root", root, "--port", "70000"]), /Dev port must/);
});


test("preview and starter dev explain an occupied port without a stack trace", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-cli-busy-port-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await initializeRepository(root, { standalone: true, provider: "hosted", portalUrl: "https://host.test" });
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  await assert.rejects(runCli(["preview", "--root", root, "--no-build", "--port", String(port)]), /already in use.*timds preview --port/);
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  await assert.rejects(promisify(execFile)(process.execPath, ["scripts/dev.mjs"], { cwd: root, env: { ...viewerEnv, PORT: String(port) } }), error => {
    assert.match(error.stderr, /already in use.*timds dev --port/);
    assert.doesNotMatch(error.stderr, /Unhandled|at Server/);
    return true;
  });
});

test("whoami prints the principal and join prints the workspace and next steps", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-cli-join-"));
  const originalFetch = globalThis.fetch;
  t.after(async () => { globalThis.fetch = originalFetch; await fs.rm(root, { recursive: true, force: true }); });
  const principal = { id: "11111111-1111-4111-8111-111111111111", type: "user", name: "Example Person", admin: false };
  const session = { id: "session-1", systemId: "example/core", baseRevision: "base", status: "open" };
  const systems = [{ id: "11111111-1111-4111-8111-111111111111", systemId: "example/core", name: "Example Core" }];
  globalThis.fetch = async url => new Response(JSON.stringify(String(url).endsWith("/me") ? { apiVersion: 1, principal } : String(url).endsWith("/design-systems") ? { apiVersion: 1, systems } : { apiVersion: 1, session, files: [{ path: "note.txt", encoding: "base64", content: Buffer.from("shared").toString("base64"), mode: "100644" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  const host = ["--portal-url", "https://host.example", "--token", "timds_test"];
  const lines = [];
  await runWithOutputSink(line => lines.push(line), () => runCli(["whoami", "--root", root, ...host]));
  assert.deepEqual(lines, [`https://host.example: signed in as Example Person (user) ${principal.id}`]);
  lines.length = 0;
  await runWithOutputSink(line => lines.push(line), () => runCli(["systems", "--root", root, ...host]));
  assert.deepEqual(lines, ["example/core  Example Core  [Stage unavailable]"]);
  lines.length = 0;
  const member = path.join(root, "member");
  await runWithOutputSink(line => lines.push(line), () => runCli(["join", "session-1", "--root", member, ...host]));
  assert.equal(await fs.readFile(path.join(member, "note.txt"), "utf8"), "shared");
  assert.match(lines.join("\n"), new RegExp(`Workspace: ${member.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(lines.join("\n"), /npm ci[\s\S]*timds dev[\s\S]*timds update --note/);
  lines.length = 0;
  await runWithOutputSink(line => lines.push(line), () => runCli(["join", "session-1", "--root", member, "--principal-id", principal.id, ...host]));
  assert.match(lines.join("\n"), new RegExp(`Invited ${principal.id}\\. They attach with: timds join session-1 --root`));
  assert.doesNotMatch(lines.join("\n"), /Workspace:/);
});

test("the edit skill steers hosted sessions to the CLI, never MCP", async () => {
  const skill = await fs.readFile(fileURLToPath(new URL("../skills/timds-edit-design-system/SKILL.md", import.meta.url)), "utf8");
  assert.match(skill, /## If you use TimDS Cloud[\s\S]*references\/timds-cloud\.md/);
  const reference = await fs.readFile(fileURLToPath(new URL("../skills/timds-edit-design-system/references/timds-cloud.md", import.meta.url)), "utf8");
  const hosted = reference.slice(reference.indexOf("## Hosted sessions"), reference.indexOf("## Publish media to the host"));
  assert.doesNotMatch(hosted, /\bMCP\b|timds_[a-z]/);
  assert.match(hosted, /npx --yes @dtconcepts\/timds@latest <command>/);
  assert.match(hosted, /`npm run timds -- <command>`/);
  for (const command of ["timds start", "timds join", "timds pull", "timds update", "timds submit", "timds claim", "timds active-work", "timds whoami", "timds systems", "timds principals", "timds draft create", "timds draft list", "timds draft close", "timds sessions close"]) {
    assert.ok(hosted.includes(command), command);
  }
  assert.match(hosted, /Join before you start/);
  assert.match(hosted, /--note INTENT/);
  assert.match(hosted, /--resolve 'PATH#KEY=mine\|theirs'/);
  assert.match(hosted, /Never put access tokens in source or session metadata/);
});

test("joining from a Studio link attaches in a new session folder without another sign-in", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-cli-join-link-"));
  const originalFetch = globalThis.fetch, originalDirectory = process.cwd();
  t.after(async () => { globalThis.fetch = originalFetch; process.chdir(originalDirectory); await fs.rm(root, { recursive: true, force: true }); });
  // The current folder already has files, as a terminal usually does.
  await fs.writeFile(path.join(root, "mine.txt"), "keep");
  const credentialsPath = path.join(root, "credentials.json");
  const { saveAccessToken } = await import("./auth.mjs");
  await saveAccessToken("https://host.example", "timds_saved", { credentialsPath });
  const sessionId = "22222222-2222-4222-8222-222222222222", requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), authorization: options.headers.Authorization });
    return new Response(JSON.stringify({ apiVersion: 1, session: { id: sessionId, systemId: "example/core", baseRevision: "base", status: "open" }, files: [{ path: "note.txt", encoding: "base64", content: Buffer.from("shared").toString("base64"), mode: "100644" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  process.chdir(root);
  const workspace = path.join(process.cwd(), "session-22222222");
  const lines = [];
  await runWithOutputSink(line => lines.push(line), () => runCli(["join", `https://host.example/studio/#source=11111111-1111-4111-8111-111111111111&view=studio&session=${sessionId}&join=1`, "--credentials-path", credentialsPath]));
  assert.deepEqual(requests, [{ url: `https://host.example/api/timds/sessions/${sessionId}/join`, authorization: "Bearer timds_saved" }]);
  assert.equal(await fs.readFile(path.join(workspace, "note.txt"), "utf8"), "shared");
  assert.equal(await fs.readFile(path.join(root, "mine.txt"), "utf8"), "keep");
  assert.equal(lines[0], "TimDS join: fetching workspace from https://host.example...");
  assert.ok(lines.includes(`Workspace: ${workspace}`));
  assert.doesNotMatch(lines.join("\n"), /authoriz|Already signed in/i);
});

test("video --help prints the video help, not the main help", async () => {
  const video = [];
  await runWithOutputSink((line) => video.push(line), () => runCli(["video", "--help"]));
  assert.equal(video.join("\n"), VIDEO_HELP);
  const main = [];
  await runWithOutputSink((line) => main.push(line), () => runCli(["--help"]));
  assert.match(main.join("\n"), /timds video --help/u);
  assert.notEqual(main.join("\n"), VIDEO_HELP);
  const alias = [];
  await runWithOutputSink((line) => alias.push(line), () => runCli(["video", "help"]));
  assert.equal(alias.join("\n"), VIDEO_HELP);
});

test("init under the binary runtime renders the scaffolded docs and the media README for the executable", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  gitInit(repoRoot);
  const packageRoot = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
  const binaryEnvironment = { TIMDS_BINARY_EXECUTABLE: path.join(packageRoot, "bin", "timds.mjs"), TIMDS_RUNTIME_ROOT: packageRoot, TIMDS_RUNTIME_PACKAGE: packageRoot };
  const previous = Object.fromEntries(Object.keys(binaryEnvironment).map((key) => [key, process.env[key]]));
  Object.assign(process.env, binaryEnvironment);
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  await initializeRepository(repoRoot, { standalone: true, name: "Binary Scaffold" });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  const agents = await read("AGENTS.md");
  // The upgrade command the executable accepts is an exact release, not the npm line.
  assert.match(agents, /timds-cli upgrade --version EXACT_VERSION/u);
  assert.doesNotMatch(agents, /upgrade --version 0\.1\.x/u);
  assert.doesNotMatch(agents, /npm run timds --|__TIMDS_CLI__/u);
  for (const file of ["CLAUDE.md", "README.md"]) {
    const text = await read(file);
    assert.doesNotMatch(text, /npm run timds --|__TIMDS_CLI__|upgrade --version 0\.1\.x/u, file);
  }
  const media = await read("media-local/README.md");
  assert.match(media, /timds-cli assets add media-local\/example\.mp4 --key example-video/u);
  assert.match(media, /timds-cli assets pull KEY --force/u);
  assert.doesNotMatch(media, /npm run timds/u);
  assert.equal(JSON.parse(await read(".timds/installation.json")).mode, "binary");
});

test("init under npm keeps the bounded upgrade line in the scaffolded docs and the media README", async (t) => {
  const repoRoot = await temporaryDirectory(t);
  gitInit(repoRoot);
  await initializeRepository(repoRoot, { standalone: true });
  const read = (relative) => fs.readFile(path.join(repoRoot, relative), "utf8");
  assert.match(await read("AGENTS.md"), /npm run timds -- upgrade --version 0\.1\.x/u);
  assert.match(await read("media-local/README.md"), /npm run timds -- assets add media-local\/example\.mp4/u);
  assert.doesNotMatch(await read("media-local/README.md"), /timds-cli/u);
});

test("the upgrade write boundary covers the managed boundary, both starters' sync, the contract groups, and the artifact", async () => {
  const { designSystemSkillNames } = await import("./core.mjs");
  const { starterPaths } = await import("./starter.mjs");
  for (const prefix of ["", "design-system/"]) {
    const options = { designSystemPrefix: prefix };
    for (const kind of ["starter", "brand-kit"]) for (const relative of starterPaths(kind)) assert.ok(isUpgradeWritePath(`${prefix}${relative}`, options), `${prefix}${relative}`);
    for (const name of designSystemSkillNames) assert.ok(isUpgradeWritePath(`.agents/skills/${name}/SKILL.md`, options), name);
    for (const file of ["package.json", "package-lock.json", ".claude/skills", ".github/workflows/timds-upgrade.yml", ".github/workflows/update-consumer-submodule.yml", "scripts/release.sh", `${prefix}.timds/installation.json`, `${prefix}.timds/starter.json`, `${prefix}.timds/contract-layout.json`, `${prefix}tokens.json`, `${prefix}tokens/color.json`, `${prefix}media/logos.json`, `${prefix}dist/index.json`]) {
      assert.ok(isUpgradeWritePath(file, options), file);
    }
    for (const file of [`${prefix}src/index.html`, `${prefix}src/styles/system.css`, `${prefix}src/pages/brand/index.html`, `${prefix}src/pages/ads/index.html`, `${prefix}src/pages/social/posts.html`, `${prefix}src/copy.json`, `${prefix}timds.json`, `${prefix}.timds/parent.json`, `${prefix}.timds/stock.json`, `${prefix}CHANGELOG.md`, `${prefix}.gitignore`, ".agents/skills/custom/SKILL.md", "web/package.json"]) {
      assert.ok(!isUpgradeWritePath(file, options), file);
    }
  }
  // An embedded layout keeps its repository-level files at the root.
  const embedded = upgradeWriteBoundary({ designSystemPrefix: "design-system/" });
  assert.ok(embedded.files.includes("package.json") && embedded.files.includes("design-system/.timds/installation.json"));
  assert.ok(!embedded.files.includes(".timds/installation.json"));
});

test("timds upgrade refuses a workspace site and points at the workspace root, which is not a consumer", async (t) => {
  const { findConsumerManifestRoot } = await import("./consumer.mjs");
  const repoRoot = await temporaryDirectory(t);
  gitInit(repoRoot);
  await writeJson(path.join(repoRoot, "timds.json"), { schemaVersion: 2, systemId: "acme/core", name: "Acme" });
  await fs.mkdir(path.join(repoRoot, "site", "src"), { recursive: true });
  await writeJson(path.join(repoRoot, "site", "timds.consumer.json"), {
    schemaVersion: 1,
    designSystem: { workspace: true, systemId: "acme/core" },
    apps: { site: { cwd: ".", preview: { build: ["npm", "run", "build"], output: "dist" }, designSurface: ["src/styles/**"] } },
  });
  commitAll(repoRoot, "Workspace with a site");
  const site = path.join(repoRoot, "site");
  for (const root of [site, path.join(site, "src")]) {
    await assert.rejects(runCli(["upgrade", "--root", root]), (error) => {
      assert.match(error.message, /is a site inside a Design System workspace \(designSystem\.workspace in site\/timds\.consumer\.json\)/);
      assert.match(error.message, new RegExp(`Run timds upgrade at the workspace root \\(${repoRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\) instead`));
      assert.match(error.message, /site\/\.timds\/emdash\.json/);
      return true;
    });
  }
  // The workspace root is not a consumer, so its upgrade is the Design System's.
  assert.equal(await findConsumerManifestRoot(repoRoot), null);
});
