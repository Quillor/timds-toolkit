// The shared CSS spelling of an authored token and its references.
export function tokenCssName(fullName) {
  return `--${fullName.replace(/[^a-z0-9-]/gi, "-").toLowerCase()}`;
}

export function tokenCssValue(value) {
  return value.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (_match, name) => `var(${tokenCssName(name)})`);
}

const MAX_RESOLUTION_DEPTH = 16;

/** Parse `var(--name, fallback)` starting at `start` (index of `var(`). */
function readVar(value, start) {
  let depth = 0;
  for (let index = start + 3; index < value.length; index += 1) {
    const char = value[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        const inner = value.slice(start + 4, index);
        const comma = inner.indexOf(",");
        const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
        const fallback = comma === -1 ? null : inner.slice(comma + 1).trim();
        return { end: index + 1, fallback, name };
      }
    }
  }
  return null;
}

/**
 * Substitute every `var()` in `value` using `lookup(name)`; a missing token
 * uses its fallback, and one with neither is left as written and reported.
 */
export function substituteVars(value, lookup, state = { depth: 0, references: new Set(), unresolved: new Set() }) {
  if (state.depth > MAX_RESOLUTION_DEPTH) return value;
  let output = "";
  let index = 0;
  while (index < value.length) {
    const start = value.indexOf("var(", index);
    if (start === -1) {
      output += value.slice(index);
      break;
    }
    output += value.slice(index, start);
    const parsed = readVar(value, start);
    if (!parsed || !parsed.name.startsWith("--")) {
      output += value.slice(start, start + 4);
      index = start + 4;
      continue;
    }
    state.references.add(parsed.name);
    const replacement = lookup(parsed.name);
    const nested = { ...state, depth: state.depth + 1 };
    if (replacement !== undefined) {
      output += substituteVars(replacement, lookup, nested);
    } else if (parsed.fallback !== null) {
      output += substituteVars(parsed.fallback, lookup, nested);
    } else {
      state.unresolved.add(parsed.name);
      output += value.slice(start, parsed.end);
    }
    index = parsed.end;
  }
  return output;
}
