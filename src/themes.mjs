// Website themes generated from a brand kit's own slot data: one Shopify
// theme and one WordPress block theme, each a ZIP a brand owner can upload.
//
// Everything here is pure and deterministic: no network, no clock, no file
// access. A caller supplies the kit's tokens, copy and (optionally) media
// bytes; the same input always yields byte-identical archives. The viewer
// (`build`) and `timds themes` do the reading and writing.
import { deflateRawSync } from 'node:zlib';
import { brandKitCopySamples, brandKitFoundationTokens } from './brand-kit.mjs';
import { substituteVars, tokenCssName, tokenCssValue } from './token-values.mjs';
import { encoder, px } from './themes-util.mjs';
import { shopifyThemeFiles } from './themes-shopify.mjs';
import { wordpressThemeFiles } from './themes-wordpress.mjs';

export { shopifyThemeFiles, wordpressThemeFiles };

export const colorRoles = Object.freeze(['canvas', 'surface', 'ink', 'muted', 'line', 'accent', 'accent-ink', 'accent-soft', 'accent-2', 'ink-ground', 'ink-ground-text']);
export const mediaKeys = Object.freeze(['logo', 'logo-on-dark', 'mark', 'favicon', 'photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5', 'photo-6']);
const imageExtensions = new Set(['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'ico']);

const own = (object, key) => (object && Object.hasOwn(object, key) ? object[key] : undefined);

function tokenValues(groups) {
  const values = new Map();
  for (const [group, entries] of Object.entries(groups)) {
    for (const [name, entry] of Object.entries(entries)) {
      const value = typeof entry === 'string' ? entry : entry?.value;
      if (typeof value === 'string' && value.trim() && value.trim() !== 'initial') {
        values.set(tokenCssName(`${group}.${name}`), tokenCssValue(value.trim()));
      }
    }
  }
  return values;
}

const sampleValues = tokenValues(brandKitFoundationTokens);

// Themes don't ship the viewer's variables. Resolve each slot to a concrete
// value with the same CSS names and var() fallbacks that a viewer page uses.
function themeTokenReader(tokens) {
  const authored = tokenValues(tokens);
  const resolved = new Map();
  const resolving = new Set();

  function expand(value) {
    if (value === undefined) return undefined;
    const state = { depth: 0, references: new Set(), unresolved: new Set() };
    const result = substituteVars(value, lookup, state);
    return state.unresolved.size ? undefined : result;
  }

  function lookup(name) {
    if (resolved.has(name)) return resolved.get(name);
    if (resolving.has(name)) return undefined;
    resolving.add(name);
    const value = expand(authored.get(name)) ?? expand(sampleValues.get(name));
    resolving.delete(name);
    resolved.set(name, value);
    return value;
  }

  return (group, name) => lookup(tokenCssName(`${group}.${name}`));
}

/** `#rrggbb` from a hex, rgb() or hsl() color; null for anything else. */
export function toHex(value) {
  const text = String(value).trim();
  const byte = number => Math.round(Math.min(255, Math.max(0, number))).toString(16).padStart(2, '0');
  let match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
  if (match) {
    const digits = match[1].length <= 4 ? [...match[1]].map(digit => digit + digit).join('') : match[1];
    return `#${digits.slice(0, 6).toLowerCase()}`;
  }
  match = /^rgba?\(\s*([\d.]+)(%?)[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)/i.exec(text);
  if (match) return `#${[[match[1], match[2]], [match[3], match[4]], [match[5], match[6]]].map(([number, percent]) => byte(percent ? Number(number) * 2.55 : Number(number))).join('')}`;
  match = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/i.exec(text);
  if (match) {
    const hue = Number(match[1]) % 360, saturation = Number(match[2]) / 100, lightness = Number(match[3]) / 100;
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const channel = offset => {
      const k = (offset + hue / 30) % 12;
      return lightness - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return `#${[0, 8, 4].map(offset => byte(channel(offset) * 255)).join('')}`;
  }
  return null;
}

const sampleToken = themeTokenReader({});

const lines = text => String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);

const slugify = text => String(text).normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function mediaEntry(key, entry) {
  if (!entry || typeof entry !== 'object' || !(entry.bytes instanceof Uint8Array) || !entry.bytes.length) return null;
  const extension = /\.([a-z0-9]+)$/i.exec(String(entry.path ?? ''))?.[1]?.toLowerCase();
  if (!extension || !imageExtensions.has(extension)) return null;
  return { path: `${key}.${extension}`, bytes: entry.bytes };
}

/**
 * Normalize a kit's slot data into the one brand object both themes read.
 * Token references such as `{color.accent}` resolve; anything missing falls
 * back to the stock samples in `brand-kit.mjs`.
 */
export function themeBrand({ tokens = {}, copy = {}, media = {}, fontStylesheet } = {}) {
  const copyValue = key => (typeof own(copy, key) === 'string' && copy[key].trim() ? copy[key].trim() : brandKitCopySamples[key]);
  const name = lines(copyValue('name'))[0] || lines(brandKitCopySamples.name)[0];
  const slug = slugify(name) || 'brand';
  const token = themeTokenReader(tokens);
  const colors = Object.fromEntries(colorRoles.map(role => [role, toHex(token('color', role)) ?? toHex(sampleToken('color', role))]));
  const family = (key, weightKey) => ({ family: token('font', key), ...(weightKey ? { weight: String(Math.round(px(token('font', weightKey), 400))) } : {}) });
  const approved = typeof fontStylesheet === 'string' && /^https:\/\/[^\s"'<>]+$/.test(fontStylesheet.trim()) ? fontStylesheet.trim() : '';
  const resolvedMedia = {};
  for (const key of mediaKeys) {
    const entry = mediaEntry(key, own(media, key));
    if (entry) resolvedMedia[key] = entry;
  }
  if (!resolvedMedia.favicon && resolvedMedia.mark) resolvedMedia.favicon = { ...resolvedMedia.mark, path: `favicon${/\.[a-z0-9]+$/.exec(resolvedMedia.mark.path)[0]}` };
  return {
    slug,
    name,
    colors,
    fonts: { display: family('display', 'display-weight'), body: family('body', 'body-weight'), mono: family('mono'), stylesheet: approved },
    type: {
      display: token('type', 'display'), title: token('type', 'title'), lead: token('type', 'lead'),
      body: token('type', 'body'), small: token('type', 'small'), label: token('type', 'label'),
      displayTracking: token('type', 'display-tracking'), displayCase: token('type', 'display-case'),
      displayLeading: token('type', 'display-leading'), bodyLeading: token('type', 'body-leading'),
    },
    radius: { control: token('radius', 'control'), card: token('radius', 'card'), media: token('radius', 'media') },
    space: Object.fromEntries([1, 2, 3, 4, 6, 8, 12].map(step => [step, token('space', String(step))])),
    lineWidth: token('line', 'width'),
    shadow: token('shadow', 'card'),
    motion: token('motion', 'fast'),
    copy: {
      name,
      tagline: lines(copyValue('tagline'))[0] || brandKitCopySamples.tagline,
      url: lines(copyValue('url'))[0] || brandKitCopySamples.url,
      headlines: lines(copyValue('headlines')).length ? lines(copyValue('headlines')) : lines(brandKitCopySamples.headlines),
      ctas: lines(copyValue('ctas')).length ? lines(copyValue('ctas')) : lines(brandKitCopySamples.ctas),
      topics: lines(copyValue('topics')).length ? lines(copyValue('topics')) : lines(brandKitCopySamples.topics),
      contact: lines(copyValue('contact'))[0] || brandKitCopySamples.contact,
    },
    media: resolvedMedia,
  };
}

// ZIP --------------------------------------------------------------------

const crcTable = new Uint32Array(256).map((_value, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const dosDate = (1 << 5) | 1; // 1980-01-01
const dosTime = 0;

/** A ZIP of `{path: string | Uint8Array}`: sorted paths, fixed timestamps, deflate, so equal input gives equal bytes. */
export function zipFiles(files) {
  const entries = Object.keys(files).sort().map(name => {
    if (!name || name.startsWith('/') || name.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`Invalid archive path ${JSON.stringify(name)}`);
    const raw = typeof files[name] === 'string' ? encoder.encode(files[name]) : files[name];
    if (!(raw instanceof Uint8Array)) throw new Error(`Archive entry ${name} must be a string or Uint8Array`);
    return { name: encoder.encode(name), data: raw, deflated: deflateRawSync(raw, { level: 9 }), crc: crc32(raw) };
  });
  const parts = [];
  const central = [];
  let offset = 0;
  const push = chunk => { parts.push(chunk); offset += chunk.length; };
  for (const entry of entries) {
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(entry.deflated.length, 18);
    header.writeUInt32LE(entry.data.length, 22);
    header.writeUInt16LE(entry.name.length, 26);
    entry.offset = offset;
    push(header); push(entry.name); push(entry.deflated);
  }
  const centralStart = offset;
  for (const entry of entries) {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE((3 << 8) | 20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt16LE(dosTime, 12);
    header.writeUInt16LE(dosDate, 14);
    header.writeUInt32LE(entry.crc, 16);
    header.writeUInt32LE(entry.deflated.length, 20);
    header.writeUInt32LE(entry.data.length, 24);
    header.writeUInt16LE(entry.name.length, 28);
    header.writeUInt32LE(((0o100644 << 16) >>> 0), 38);
    header.writeUInt32LE(entry.offset, 42);
    central.push(header, entry.name);
  }
  for (const chunk of central) push(chunk);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(offset - centralStart, 12);
  end.writeUInt32LE(centralStart, 16);
  push(end);
  return new Uint8Array(Buffer.concat(parts));
}

/**
 * The two downloadable themes for a kit. The WordPress archive nests every
 * file in a folder named for the theme, the way WordPress expects an upload.
 */
export function websiteThemes(input) {
  const brand = input && input.slug && input.colors ? input : themeBrand(input);
  const shopify = shopifyThemeFiles(brand);
  const wordpress = wordpressThemeFiles(brand);
  return [
    { platform: 'shopify', filename: `${brand.slug}-shopify-theme.zip`, bytes: zipFiles(shopify), files: Object.keys(shopify).length },
    { platform: 'wordpress', filename: `${brand.slug}-wordpress-theme.zip`, bytes: zipFiles(Object.fromEntries(Object.entries(wordpress).map(([name, content]) => [`${brand.slug}/${name}`, content]))), files: Object.keys(wordpress).length },
  ];
}
