// Shared helpers for the website theme generators. Pure and deterministic.

export const encoder = new TextEncoder();

/** The number in a CSS length such as `16px` or `1.5rem`; the fallback when it is anything else. */
export function px(value, fallback) {
  const match = /^\s*(-?\d*\.?\d+)\s*(px|rem|em)?\s*$/i.exec(String(value ?? ''));
  if (!match) return fallback;
  const number = Number(match[1]);
  return match[2] && match[2].toLowerCase() !== 'px' ? Math.round(number * 16 * 100) / 100 : number;
}

export const clamp = (number, min, max) => Math.min(max, Math.max(min, number));

/** One-line JSON for string contexts and two-space JSON for files. */
export const json = value => `${JSON.stringify(value, null, 2)}\n`;

/** A PHP single-quoted string literal body. */
export const phpString = value => String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'");

export const htmlText = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const htmlAttribute = value => htmlText(value).replaceAll('"', '&quot;');

/** The first family of a CSS font stack, without quotes. */
export function primaryFamily(stack) {
  const first = String(stack).split(',')[0].trim().replace(/^["']|["']$/g, '');
  return first || 'sans-serif';
}

/** A URL for the brand's website, or a generic documentation address when the kit has none. */
export function brandUrl(value, fallback) {
  const text = String(value || '').trim();
  if (/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(text)) return text;
  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(text)) return `https://${text}`;
  return fallback;
}

/** A path-keyed store of translation strings: set('a.b.c', 'text') builds {a:{b:{c:'text'}}}. */
export function createStore() {
  const root = {};
  return {
    root,
    set(key, text) {
      const parts = key.split('.');
      let node = root;
      for (const part of parts.slice(0, -1)) {
        if (typeof node[part] !== 'object') node[part] = {};
        node = node[part];
      }
      node[parts.at(-1)] = text;
    },
  };
}

const sortKeys = value => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
  return value;
};
export const sortedJson = value => json(sortKeys(value));

const textKeys = new Set(['name', 'label', 'info', 'content', 'description', 'category']);

/**
 * Replace every human-readable string in a section or settings schema with a
 * `t:` key and record the English text in `store`. Ids, types, defaults and
 * option values stay as they are.
 */
export function localizeSchema(node, path, store) {
  if (Array.isArray(node)) {
    const counters = {};
    return node.map((item, index) => {
      let segment;
      if (item && typeof item === 'object' && typeof item.id === 'string') segment = item.id;
      else if (item && typeof item === 'object' && typeof item.type === 'string' && path.endsWith('blocks')) segment = item.type;
      else if (item && typeof item === 'object' && typeof item.type === 'string' && /settings$/.test(path)) {
        counters[item.type] = (counters[item.type] || 0) + 1;
        segment = `${item.type}__${counters[item.type]}`;
      } else if (path.endsWith('options')) segment = `options__${index + 1}`;
      else segment = String(index);
      if (path.endsWith('options')) return localizeSchema(item, `${path.slice(0, -'options'.length)}options__${index + 1}`, store);
      if (path.endsWith('presets')) return localizeSchema(item, path, store);
      return localizeSchema(item, `${path}.${segment}`, store);
    });
  }
  if (!node || typeof node !== 'object') return node;
  const result = {};
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === 'string' && textKeys.has(key)) {
      const dotted = `${path}.${key}`;
      store.set(dotted, value);
      result[key] = `t:${dotted}`;
    } else if (['settings', 'blocks', 'presets', 'options'].includes(key) && Array.isArray(value)) {
      result[key] = localizeSchema(value, `${path}.${key}`, store);
    } else if (key === 'default' || key === 'settings' || key === 'sections' || key === 'order') result[key] = value;
    else result[key] = value;
  }
  return result;
}
