import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/timds.mjs", import.meta.url));

test("consumer init and upgrade keep the installed host selection when the shell host changes", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timds-consumer-origin-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const env = { ...process.env, TIMDS_PORTAL_URL: "" };
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { cwd: root, env, stdio: "pipe" });
  const read = file => fs.readFile(path.join(root, file), "utf8");
  const connector = ".mcp.json";
  const helper = ".github/timds/consumer-pipeline.mjs";

  execFileSync("git", ["init", "-q", "-b", "main", root]);
  await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ name: "product", scripts: { dev: "vite" } }));
  run("consumer", "init", "--system", "example/core", "--version", "1.0.0", "--skip-install");
  const localHelper = await read(helper);
  env.TIMDS_PORTAL_URL = "https://unrelated.example.test";
  run("upgrade");
  run("consumer", "init", "--skip-install");
  await assert.rejects(read(connector), { code: "ENOENT" });
  assert.equal(await read(helper), localHelper);

  const selected = "https://selected.example.test";
  run("consumer", "init", "--skip-install", "--portal-url", selected);
  const selectedHelper = await read(helper);
  assert.notEqual(selectedHelper, localHelper);
  run("upgrade");
  assert.equal(await read(helper), selectedHelper);
  const server = JSON.parse(await read(connector)).mcpServers["timds-design-system-read"];
  assert.equal(server.url, selected + "/api/timds/mcp");
  assert.equal(JSON.parse(await read(".timds/installation.json")).consumer.pipelineOrigin, selected);
});
