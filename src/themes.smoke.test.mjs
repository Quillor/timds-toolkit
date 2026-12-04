// Smoke test of the website themes' public surface: archives, file layout and
// the brand-kit build. It never reads a theme's internals beyond its output.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { initializeRepository, runCli, runWithOutputSink } from './core.mjs';
import { crc32, shopifyThemeFiles, themeBrand, websiteThemes, wordpressThemeFiles, zipFiles } from './themes.mjs';
import { buildViewer } from './viewer.mjs';

/** A small independent ZIP reader: local headers, CRC and inflate. */
function readZip(bytes) {
  const buffer = Buffer.from(bytes);
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'end of central directory');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(offset), 0x02014b50);
    const method = buffer.readUInt16LE(offset + 10), crc = buffer.readUInt32LE(offset + 16), size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28), extraLength = buffer.readUInt16LE(offset + 30), commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    assert.equal(buffer.readUInt32LE(local), 0x04034b50);
    const localName = buffer.readUInt16LE(local + 26), localExtra = buffer.readUInt16LE(local + 28);
    const start = local + 30 + localName + localExtra;
    const data = method === 8 ? inflateRawSync(buffer.subarray(start, start + buffer.readUInt32LE(local + 18))) : buffer.subarray(start, start + size);
    assert.equal(data.length, size, `${name} size`);
    assert.equal(crc32(data), crc, `${name} crc`);
    assert.equal(buffer.readUInt16LE(offset + 12), 0, 'fixed time');
    assert.equal(buffer.readUInt16LE(offset + 14), (1 << 5) | 1, 'fixed date 1980-01-01');
    files[name] = Buffer.from(data);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

const filledTokens = {
  color: { accent: { value: '#c2410c' }, 'accent-2': { value: '{color.accent}' }, ink: { value: 'rgb(20, 24, 31)' }, canvas: { value: '#fffaf5' } },
  font: { display: { value: '"Fraunces", Georgia, serif' }, 'display-weight': { value: '600' } },
  radius: { control: { value: '2px' } },
};
const filledCopy = {
  name: 'Harbor & Pine',
  tagline: 'Small-batch goods for slow mornings.',
  url: 'https://harborpine.example',
  headlines: 'Made slowly, shipped kindly.\nGood things take a minute.\nFrom our shelf to your table.',
  ctas: 'Shop the shelf\nRead our story',
  topics: 'Pantry\nHome',
};
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const filledInput = {
  tokens: filledTokens,
  copy: filledCopy,
  media: { logo: { path: 'logo.svg', bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>') }, 'photo-1': { path: 'x.png', bytes: png }, mark: { path: 'mark.png', bytes: png } },
  fontStylesheet: 'https://fonts.example.test/css?family=Fraunces',
};

const text = value => (typeof value === 'string' ? value : Buffer.from(value).toString('utf8'));
const all = files => Object.entries(files).filter(([, content]) => typeof content === 'string');

function inspect(input, label) {
  const brand = themeBrand(input);
  const [shopify, wordpress] = websiteThemes(input);
  assert.equal(shopify.filename, `${brand.slug}-shopify-theme.zip`);
  assert.equal(wordpress.filename, `${brand.slug}-wordpress-theme.zip`);
  const again = websiteThemes(input);
  assert.deepEqual(Buffer.from(again[0].bytes), Buffer.from(shopify.bytes), `${label}: shopify archive is reproducible`);
  assert.deepEqual(Buffer.from(again[1].bytes), Buffer.from(wordpress.bytes), `${label}: wordpress archive is reproducible`);

  const shopifyZip = readZip(shopify.bytes);
  const wpZip = readZip(wordpress.bytes);
  assert.equal(Object.keys(shopifyZip).length, shopify.files);
  assert.equal(Object.keys(wpZip).length, wordpress.files);
  assert.deepEqual(Object.keys(shopifyZip), Object.keys(shopifyZip).sort());
  assert.ok(Object.keys(wpZip).every(name => name.startsWith(`${brand.slug}/`)), 'wordpress files sit in the theme folder');
  const wp = Object.fromEntries(Object.entries(wpZip).map(([name, data]) => [name.slice(brand.slug.length + 1), data]));

  // Both themes carry the brand.
  for (const [files, platform] of [[shopifyZip, 'shopify'], [wp, 'wordpress']]) {
    const body = Object.entries(files).filter(([name]) => !/\.(png|svg|jpg)$/.test(name)).map(([, data]) => text(data)).join('\n').toLowerCase();
    assert.ok(body.includes(brand.colors.accent), `${label}: ${platform} has the accent`);
    assert.ok(body.includes(brand.fonts.display.family.toLowerCase().replaceAll('"', '\\"')) || body.includes(brand.fonts.display.family.toLowerCase()), `${label}: ${platform} has the display font`);
    assert.ok(body.includes(brand.copy.headlines[0].toLowerCase().replaceAll("'", "\\'")) || body.includes(brand.copy.headlines[0].toLowerCase()), `${label}: ${platform} has the first headline`);
    assert.ok(body.includes(brand.name.toLowerCase().replaceAll("'", "\\'")) || body.includes(brand.name.toLowerCase()), `${label}: ${platform} has the name`);
  }

  // Shopify: JSON parses, one schema per section, section types exist, current Liquid only.
  for (const [name, data] of Object.entries(shopifyZip)) {
    if (name.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(text(data)), name);
    if (name.endsWith('.liquid') || name.endsWith('.js') || name.endsWith('.css')) {
      assert.ok(!/img_url/.test(text(data)), `${name} avoids img_url`);
      assert.ok(!/\{%-?\s*include\b/.test(text(data)), `${name} avoids include`);
    }
    if (name.startsWith('sections/') && name.endsWith('.liquid')) {
      const blocks = text(data).match(/\{%-?\s*schema\s*-?%\}/g) || [];
      assert.equal(blocks.length, 1, `${name} has one schema`);
      assert.doesNotThrow(() => JSON.parse(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/.exec(text(data))[1]), `${name} schema parses`);
    }
  }
  const sectionTypes = new Set(Object.keys(shopifyZip).filter(name => /^sections\/[^/]+\.liquid$/.test(name)).map(name => name.slice(9, -7)));
  for (const [name, data] of Object.entries(shopifyZip)) {
    if (!/^(templates\/.*|sections\/.*-group)\.json$/.test(name)) continue;
    for (const section of Object.values(JSON.parse(text(data)).sections)) assert.ok(sectionTypes.has(section.type), `${name} uses section ${section.type}`);
  }
  const locale = JSON.parse(text(shopifyZip['locales/en.default.json']));
  const lookup = key => key.split('.').reduce((node, part) => node?.[part], locale);
  for (const [name, data] of Object.entries(shopifyZip)) {
    if (!name.endsWith('.liquid')) continue;
    for (const [, key] of text(data).matchAll(/\{\{\s*'([a-z0-9_.]+)'\s*\|\s*t\b/g)) assert.ok(lookup(key) !== undefined, `${name}: locale key ${key}`);
  }
  for (const required of [
    'layout/theme.liquid', 'layout/password.liquid', 'config/settings_schema.json', 'config/settings_data.json', 'sections/header-group.json', 'sections/footer-group.json',
    'sections/header.liquid', 'sections/footer.liquid', 'sections/hero.liquid', 'sections/rich-text.liquid', 'sections/image-with-text.liquid', 'sections/featured-collection.liquid',
    'templates/index.json', 'templates/product.json', 'templates/collection.json', 'templates/list-collections.json', 'templates/cart.json', 'templates/page.json', 'templates/blog.json',
    'templates/article.json', 'templates/search.json', 'templates/404.json', 'templates/password.json', 'templates/gift_card.liquid',
    ...['login', 'register', 'account', 'order', 'addresses', 'activate_account', 'reset_password'].map(name => `templates/customers/${name}.json`),
    'snippets/css-variables.liquid', 'snippets/meta-tags.liquid', 'snippets/product-card.liquid', 'snippets/price.liquid',
    'assets/base.css', 'assets/theme.js', 'locales/en.default.json', 'locales/en.default.schema.json',
  ]) assert.ok(shopifyZip[required], `${label}: shopify ${required}`);
  const theme = text(shopifyZip['layout/theme.liquid']);
  for (const needle of ['{{ content_for_header }}', '{{ content_for_layout }}', "{% sections 'header-group' %}", "{% sections 'footer-group' %}", 'skip-link', 'lang="']) assert.ok(theme.includes(needle), `theme.liquid has ${needle}`);
  const settings = JSON.parse(text(shopifyZip['config/settings_schema.json']));
  assert.equal(settings[0].name, 'theme_info');
  for (const key of ['theme_name', 'theme_version', 'theme_author', 'theme_documentation_url', 'theme_support_url']) assert.ok(settings[0][key], key);
  const fontUrl = settings.flatMap(group => group.settings ?? []).find(setting => setting.id === 'font_stylesheet');
  assert.equal(fontUrl.default, input.fontStylesheet);
  assert.equal(JSON.parse(text(shopifyZip['templates/password.json'])).layout, 'password');
  const product = text(shopifyZip['sections/main-product.liquid']);
  const picker = text(shopifyZip['snippets/variant-picker.liquid']);
  assert.match(product, /render 'variant-picker'/);
  assert.match(picker, /product\.options_with_values/);
  assert.match(picker, /href="[^"]*\?option_values=/);
  assert.doesNotMatch(product + picker, /product\.variants\b/);
  assert.ok(Object.keys(JSON.parse(text(shopifyZip['config/settings_data.json'])).current).length > 10);
  const home = JSON.parse(text(shopifyZip['templates/index.json']));
  assert.equal(home.sections.hero.settings.heading, brand.copy.headlines[0]);
  assert.equal(home.sections.hero.settings.button_label, brand.copy.ctas[0]);

  // WordPress.
  for (const [name, data] of Object.entries(wp)) if (name.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(text(data)), name);
  for (const required of [
    'style.css', 'readme.txt', 'functions.php', 'theme.json', 'parts/header.html', 'parts/footer.html', 'patterns/hero.php', 'patterns/call-to-action.php', 'patterns/features.php',
    ...['index', 'front-page', 'home', 'single', 'page', 'archive', 'search', '404'].map(name => `templates/${name}.html`),
  ]) assert.ok(wp[required], `${label}: wordpress ${required}`);
  const themeJson = JSON.parse(text(wp['theme.json']));
  assert.equal(themeJson.version, 3);
  assert.ok(themeJson.$schema);
  assert.ok(themeJson.settings.color.palette.some(entry => entry.slug === 'accent' && entry.color === brand.colors.accent));
  assert.equal(themeJson.settings.spacing.defaultSpacingSizes, false);
  assert.equal(themeJson.settings.typography.defaultFontSizes, false);
  assert.equal(themeJson.settings.spacing.spacingSizes.find(entry => entry.slug === '40').size, brand.space[3]);
  assert.equal(themeJson.settings.typography.fontSizes.find(entry => entry.slug === 'small').size, brand.type.small);
  assert.equal(themeJson.styles.elements.heading.color?.text, undefined);
  assert.match(text(wp['patterns/call-to-action.php']), /"backgroundColor":"ink-ground","textColor":"ink-ground-text"/);
  const style = text(wp['style.css']);
  for (const field of ['Theme Name', 'Author', 'Description', 'Version', 'Requires at least: 6.6', 'Tested up to: 6.8', 'Requires PHP: 7.4', 'License: GPL-2.0-or-later', 'License URI', `Text Domain: ${brand.slug}`, 'Tags']) assert.ok(style.includes(field), `style.css ${field}`);
  for (const name of ['index', 'front-page', 'home', 'single', 'page', 'archive', 'search', '404']) {
    const html = text(wp[`templates/${name}.html`]);
    assert.ok(html.includes('"slug":"header"') && html.includes('"slug":"footer"'), `${name} uses both parts`);
    const opened = (html.match(/<!-- wp:[a-z/-]+(?: \{[^\n]*?\})? -->/g) || []).map(comment => /wp:([a-z/-]+)/.exec(comment)[1]);
    const closed = (html.match(/<!-- \/wp:[a-z/-]+ -->/g) || []).map(comment => /wp:([a-z/-]+)/.exec(comment)[1]);
    const stack = [];
    for (const match of html.matchAll(/<!-- (\/?)wp:([a-z/-]+)(?: (?:\{.*?\}))?( ?\/)? -->/g)) {
      if (match[3]) continue;
      if (match[1]) assert.equal(stack.pop(), match[2], `${name} balances ${match[2]}`);
      else stack.push(match[2]);
    }
    assert.deepEqual(stack, [], `${name} closes every block`);
    assert.ok(opened.length >= closed.length);
  }
  for (const pattern of ['hero', 'call-to-action', 'features']) {
    const php = text(wp[`patterns/${pattern}.php`]);
    assert.ok(php.startsWith('<?php\n/**\n * Title:'), `${pattern} header`);
    assert.ok(php.includes(` * Slug: ${brand.slug}/${pattern}`));
    assert.ok(!/>[^<>]*[A-Za-z]{3,}[^<>]*<\//.test(php.replace(/<\?php[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '')), `${pattern} has no bare strings`);
  }
  assert.ok(text(wp['functions.php']).includes("defined( 'ABSPATH' ) || exit;"));
  return { brand, shopifyZip, wp };
}

test('stock samples build both themes', () => {
  const { brand } = inspect({}, 'stock');
  assert.equal(brand.slug, 'your-brand');
});

test('a filled brand builds themes that carry its colors, fonts, words and media', () => {
  const { brand, shopifyZip, wp } = inspect(filledInput, 'filled');
  assert.equal(brand.slug, 'harbor-pine');
  assert.equal(brand.colors.ink, '#14181f');
  assert.equal(brand.colors['accent-2'], '#c2410c');
  assert.equal(brand.fonts.stylesheet, filledInput.fontStylesheet);
  assert.ok(shopifyZip['assets/logo.svg'] && shopifyZip['assets/photo-1.png'] && shopifyZip['assets/favicon.png']);
  assert.ok(wp['assets/logo.svg'] && wp['assets/photo-1.png']);
  assert.ok(text(wp['functions.php']).includes('fonts.example.test'));
  assert.ok(text(shopifyZip['config/settings_data.json']).includes('fonts.example.test'));
  assert.ok(!all(shopifyThemeFiles(themeBrand({ copy: filledCopy }))).some(([, content]) => content.includes('fonts.example.test')));
  assert.ok(Object.keys(wordpressThemeFiles(themeBrand({}))).length > 15);
  assert.throws(() => zipFiles({ '../escape': 'x' }), /Invalid archive path/);
});

test('a brand-kit build writes both zips and {{themes}} links them', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'timds-themes-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await runWithOutputSink(() => {}, () => initializeRepository(directory, { standalone: true, starter: 'brand-kit', name: 'Brand Kit' }));
  await fs.writeFile(path.join(directory, 'src/copy.json'), `${JSON.stringify({ name: 'Harbor & Pine', headlines: 'Made slowly, shipped kindly.' })}\n`);
  await fs.mkdir(path.join(directory, 'tokens/palette'));
  await fs.writeFile(path.join(directory, 'tokens/palette/brand.json'), JSON.stringify({
    'action.main': { value: '#a42617' },
    muted: { value: '#765432' },
    pending: { value: 'initial' },
  }));
  const colorGroup = path.join(directory, 'tokens/color.json');
  const colors = JSON.parse(await fs.readFile(colorGroup, 'utf8'));
  colors.accent.value = '{palette.brand.action.main}';
  colors.muted.value = 'var(--palette-brand-pending, var(--palette-brand-muted))';
  colors.canvas.value = '{palette.brand.pending}';
  await fs.writeFile(colorGroup, JSON.stringify(colors));
  const color = path.join(directory, 'src/pages/brand/color.html');
  await fs.writeFile(color, `${await fs.readFile(color, 'utf8')}\n{{themes}}\n`);
  const quiet = console.log;
  console.log = () => {};
  try { await buildViewer(directory); } finally { console.log = quiet; }
  const html = await fs.readFile(path.join(directory, 'dist/brand/color/index.html'), 'utf8');
  assert.match(html, /Download your website theme/);
  assert.match(html, /<a class="button" href="\/downloads\/harbor-pine-shopify-theme\.zip" download>Download for Shopify<\/a> <span class="tag">\d+ KB<\/span>/);
  assert.match(html, /<a class="button" href="\/downloads\/harbor-pine-wordpress-theme\.zip" download>Download for WordPress<\/a>/);
  const out = path.join(directory, 'exported');
  await runWithOutputSink(() => {}, () => runCli(['themes', '--root', directory, '--out', out]));
  for (const platform of ['shopify', 'wordpress']) {
    const filename = `harbor-pine-${platform}-theme.zip`;
    const built = await fs.readFile(path.join(directory, 'dist/downloads', filename));
    assert.deepEqual(await fs.readFile(path.join(out, filename)), built);
    const files = readZip(built);
    if (platform === 'shopify') {
      const { current } = JSON.parse(text(files['config/settings_data.json']));
      assert.deepEqual([current.color_accent, current.color_muted, current.color_canvas], ['#a42617', '#765432', '#f5f7fa']);
    } else {
      const { palette } = JSON.parse(text(files['harbor-pine/theme.json'])).settings.color;
      assert.deepEqual(['accent', 'muted', 'canvas'].map(role => palette.find(entry => entry.slug === role).color), ['#a42617', '#765432', '#f5f7fa']);
    }
  }
  // A system that is not a brand kit renders nothing and writes no downloads.
  const plain = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'timds-themes-plain-')));
  t.after(() => fs.rm(plain, { recursive: true, force: true }));
  await runWithOutputSink(() => {}, () => initializeRepository(plain, { standalone: true, name: 'Plain' }));
  const page = path.join(plain, 'src/pages/brand/color.html');
  await fs.writeFile(page, `${await fs.readFile(page, 'utf8')}\n<p id="x">{{themes}}</p>\n`);
  console.log = () => {};
  try { await buildViewer(plain); } finally { console.log = quiet; }
  assert.match(await fs.readFile(path.join(plain, 'dist/brand/color/index.html'), 'utf8'), /<p id="x"><\/p>/);
  await assert.rejects(fs.access(path.join(plain, 'dist/downloads')), { code: 'ENOENT' });
});
