/** Website themes generated from a brand kit's slot data. Pure and deterministic: no I/O, clock or network. */
export type ThemeFiles = Record<string, string | Uint8Array>;

export interface ThemeMediaEntry {
  /** The asset's file name; only its extension is used. */
  path: string;
  bytes: Uint8Array;
}

export interface ThemeInput {
  /** A tokens.json style map: `{group: {name: {value}}}` (plain string values also work). */
  tokens?: Record<string, Record<string, { value: string } | string>>;
  /** The kit's copy map; long values are newline-separated lists. */
  copy?: Record<string, string>;
  /** Media bytes by slot key: logo, logo-on-dark, mark, favicon, photo-1..photo-6. */
  media?: Record<string, ThemeMediaEntry>;
  /** An optional https URL of a web-font stylesheet. */
  fontStylesheet?: string;
}

export interface ThemeFont { family: string; weight?: string }

export interface ThemeBrand {
  slug: string;
  name: string;
  colors: Record<'canvas' | 'surface' | 'ink' | 'muted' | 'line' | 'accent' | 'accent-ink' | 'accent-soft' | 'accent-2' | 'ink-ground' | 'ink-ground-text', string>;
  fonts: { display: ThemeFont; body: ThemeFont; mono: ThemeFont; stylesheet: string };
  type: Record<'display' | 'title' | 'lead' | 'body' | 'small' | 'label' | 'displayTracking' | 'displayCase' | 'displayLeading' | 'bodyLeading', string>;
  radius: Record<'control' | 'card' | 'media', string>;
  space: Record<'1' | '2' | '3' | '4' | '6' | '8' | '12', string>;
  lineWidth: string;
  shadow: string;
  motion: string;
  copy: { name: string; tagline: string; url: string; headlines: string[]; ctas: string[]; topics: string[]; contact: string };
  media: Record<string, ThemeMediaEntry>;
}

export interface WebsiteTheme {
  platform: 'shopify' | 'wordpress';
  filename: string;
  bytes: Uint8Array;
  files: number;
}

export const colorRoles: readonly string[];
export const mediaKeys: readonly string[];
export function toHex(value: string): string | null;
export function crc32(bytes: Uint8Array): number;
export function themeBrand(input?: ThemeInput): ThemeBrand;
export function shopifyThemeFiles(brand: ThemeBrand): ThemeFiles;
export function wordpressThemeFiles(brand: ThemeBrand): ThemeFiles;
export function zipFiles(files: ThemeFiles): Uint8Array;
export function websiteThemes(input?: ThemeInput | ThemeBrand): WebsiteTheme[];
