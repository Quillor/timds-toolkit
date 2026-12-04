// A brand kit's published artifact has tighter storage limits than its local CLI exports.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MAX_ARTIFACT_FILE_BYTES, MAX_ARTIFACT_TOTAL_BYTES } from './artifact-files.mjs';
import { initializeRepository, runCli, runWithOutputSink } from './core.mjs';

async function kit(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'timds-theme-budget-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await runWithOutputSink(() => {}, () => initializeRepository(root, { standalone: true, starter: 'brand-kit', name: 'Test kit' }));
  return root;
}

async function check(root, ...args) {
  return runWithOutputSink(() => {}, () => runCli(['check', '--root', root, ...args]));
}

test('over-limit theme ZIPs remain available from the CLI while the kit passes check', async t => {
  const root = await kit(t);
  // Two individually allowed, incompressible photo slots exceed a single archive's limit.
  for (const key of ['photo-1', 'photo-2']) {
    const bytes = randomBytes(MAX_ARTIFACT_FILE_BYTES / 2);
    const filename = key + '.jpg';
    const asset = {
      id: 'example-' + key, key, filename, path: 'src/assets/' + filename, contentType: 'image/jpeg',
      title: 'Example photo', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    await fs.mkdir(path.join(root, 'src/assets'), { recursive: true });
    await fs.writeFile(path.join(root, asset.path), bytes);
    await fs.writeFile(path.join(root, 'media', key + '.json'), JSON.stringify({ [key]: asset }));
  }
  const checked = await check(root);
  assert.ok(!checked.artifact.files.some(file => file.path.startsWith('downloads/')));
  assert.doesNotMatch(await fs.readFile(path.join(root, 'dist/index.html'), 'utf8'), /href="\/downloads\//);
  const out = path.join(root, 'local-themes');
  const themes = await runWithOutputSink(() => {}, () => runCli(['themes', '--out', out, '--root', root]));
  assert.equal(themes.length, 2);
  for (const theme of themes) assert.ok((await fs.stat(path.join(out, theme.filename))).size > MAX_ARTIFACT_FILE_BYTES);
});

test('check fits downloads to the final artifact including bundle copies, mirrors and custom files', async t => {
  const root = await kit(t);
  const dist = path.join(root, 'dist');
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'timds.json'), 'utf8'));
  manifest.bundle.include.push('dist/downloads/**');
  manifest.workspace.after = { build: [['node', 'scripts/minify.mjs']] };
  await fs.writeFile(path.join(root, 'scripts/minify.mjs'), `import { readFile, writeFile } from 'node:fs/promises';
const html = await readFile('dist/index.html', 'utf8');
await writeFile('dist/index.html', html.replace(/>\\s+</g, '><').replace('data-timds-theme-downloads', 'data-timds-theme-downloads=""') + '<!-- site build -->');`);
  await fs.writeFile(path.join(root, 'timds.json'), JSON.stringify(manifest));
  const original = await check(root);
  const previous = original.artifact.files.filter(file => file.path.startsWith('downloads/'));
  assert.equal(previous.length, 2);
  // Simulate a workspace build's other files. Only the final assembled artifact
  // (after bundle and machine extraction) crosses its limit.
  let padding = MAX_ARTIFACT_TOTAL_BYTES - original.artifact.totalBytes + 1;
  while (padding > 0) {
    const bytes = Math.min(padding, MAX_ARTIFACT_FILE_BYTES);
    const file = await fs.open(path.join(dist, `extra-${padding}.bin`), 'w');
    await file.truncate(bytes);
    await file.close();
    padding -= bytes;
  }
  const final = await check(root, '--skip-build');
  const remaining = final.artifact.files.filter(file => file.path.startsWith('downloads/'));
  assert.equal(remaining.length, 1);
  const omitted = previous.find(file => file.path !== remaining[0].path).path;
  assert.ok(final.artifact.totalBytes <= MAX_ARTIFACT_TOTAL_BYTES);
  assert.ok(final.bundle.document.files.some(file => file.path === 'dist/' + remaining[0].path));
  assert.ok(!final.bundle.document.files.some(file => file.path === 'dist/' + omitted));
  const html = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
  assert.ok(html.endsWith('<!-- site build -->'));
  assert.ok(html.includes(remaining[0].path));
  assert.ok(!html.includes(omitted));
  const again = await check(root, '--skip-build');
  assert.equal(again.artifact.totalBytes, final.artifact.totalBytes);
});
