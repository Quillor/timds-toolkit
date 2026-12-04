// The Shopify theme: Online Store 2.0 (JSON templates, section groups, theme
// settings). Every user-facing string goes through the `t` filter and every
// schema label through a `t:` key, both collected while the files are built.
import { brandUrl, clamp, createStore, json, localizeSchema, px, sortedJson } from './themes-util.mjs';

const colorSettings = [
  ['canvas', 'Canvas'], ['surface', 'Surface'], ['ink', 'Ink'], ['muted', 'Muted text'], ['line', 'Line'],
  ['accent', 'Accent'], ['accent-ink', 'Text on accent'], ['accent-soft', 'Soft accent'], ['accent-2', 'Second accent'],
  ['ink-ground', 'Dark section'], ['ink-ground-text', 'Text on dark section'],
];

const baseCss = `/* The theme's styling. Every color, font, size and radius comes from the
   custom properties set by the css-variables snippet, which reads the theme
   settings, so editing a setting restyles the whole theme. */
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0; background: var(--color-canvas); color: var(--color-ink);
  font-family: var(--font-body); font-size: var(--type-body); font-weight: var(--font-body-weight);
  line-height: var(--type-body-leading);
}
img, svg, video { display: block; max-width: 100%; height: auto; }
h1, h2, h3, h4 { margin: 0 0 0.5em; font-family: var(--font-display); font-weight: var(--font-display-weight); line-height: var(--type-display-leading); letter-spacing: var(--type-display-tracking); text-transform: var(--type-display-case); }
h1 { font-size: var(--type-display); }
h2 { font-size: var(--type-title); }
h3 { font-size: var(--type-lead); }
p { margin: 0 0 1em; }
a { color: var(--color-accent-2); text-decoration: underline; text-underline-offset: 0.15em; }
a:hover { text-decoration-thickness: 2px; }
:focus-visible { outline: 3px solid var(--color-accent); outline-offset: 3px; }
code { font-family: var(--font-mono); font-size: 0.9em; }
.skip-link { position: absolute; left: 0.5rem; top: -4rem; z-index: 100; padding: 0.75rem 1rem; background: var(--color-ink); color: var(--color-canvas); }
.skip-link:focus { top: 0.5rem; }
.visually-hidden { position: absolute !important; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.page-width { width: 100%; max-width: var(--page-width); margin-inline: auto; padding-inline: var(--space-4); }
.section { padding-block: var(--section-spacing); }
.eyebrow { color: var(--color-accent); font-size: var(--type-label); font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; }
.lead { font-size: var(--type-lead); color: var(--color-muted); }

.button, .shopify-challenge__button, button[type='submit'] {
  display: inline-block; padding: var(--space-3) var(--space-6); border: var(--line-width) solid var(--color-accent);
  border-radius: var(--radius-control); background: var(--color-accent); color: var(--color-accent-ink);
  font: inherit; font-weight: 700; line-height: 1.2; text-decoration: none; cursor: pointer;
  transition: background var(--motion-fast), color var(--motion-fast);
}
.button:hover, button[type='submit']:hover { background: var(--color-accent-soft); color: var(--color-ink); }
.button--secondary { background: var(--color-canvas); color: var(--color-accent); }
.button[disabled], button[disabled] { opacity: 0.5; cursor: not-allowed; }

label { display: block; margin-bottom: var(--space-1); font-size: var(--type-small); font-weight: 700; }
input, select, textarea {
  width: 100%; min-height: 3rem; padding: var(--space-2) var(--space-3); border: var(--line-width) solid var(--color-muted);
  border-radius: var(--radius-control); background: var(--color-surface); color: var(--color-ink); font: inherit;
}
input[type='checkbox'] { width: auto; min-height: 0; }
.field { margin-bottom: var(--space-4); }
.form-errors { margin-bottom: var(--space-4); padding: var(--space-3) var(--space-4); border: var(--line-width) solid var(--color-accent); border-radius: var(--radius-control); background: var(--color-accent-soft); }
.form-narrow { max-width: 28rem; }

.site-header { border-bottom: var(--line-width) solid var(--color-line); background: var(--color-canvas); }
.site-header__inner { display: flex; align-items: center; gap: var(--space-6); min-height: 4rem; }
.logo { display: inline-flex; align-items: center; color: var(--color-ink); font-family: var(--font-display); font-size: var(--type-lead); font-weight: var(--font-display-weight); text-decoration: none; }
.logo__image { width: auto; height: var(--logo-height); }
.site-nav { flex: 1; }
.site-nav ul { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-6); margin: 0; padding: 0; list-style: none; }
.site-nav a, .header-actions a { color: var(--color-muted); text-decoration: none; }
.site-nav a:hover, .site-nav a[aria-current='page'], .header-actions a:hover { color: var(--color-ink); text-decoration: underline; }
.header-actions { display: flex; gap: var(--space-4); align-items: center; }
.menu-toggle { display: none; }
@media (max-width: 749px) {
  .site-header__inner { flex-wrap: wrap; padding-block: var(--space-2); }
  .site-nav { order: 3; flex-basis: 100%; }
  .menu-toggle { display: block; margin-left: auto; }
  .menu-toggle summary { padding: var(--space-2) var(--space-3); border: var(--line-width) solid var(--color-line); border-radius: var(--radius-control); cursor: pointer; list-style: none; }
  .menu-toggle:not([open]) + .site-nav { display: none; }
  .no-js .site-nav { display: block; }
}

.site-footer { padding-block: var(--space-12); background: var(--color-ink-ground); color: var(--color-ink-ground-text); }
.site-footer a { color: inherit; }
.site-footer__grid { display: grid; gap: var(--space-8); grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); }
.site-footer ul { margin: 0; padding: 0; list-style: none; }
.site-footer__legal { margin-top: var(--space-8); padding-top: var(--space-4); border-top: var(--line-width) solid currentColor; font-size: var(--type-small); }

.hero { position: relative; display: grid; min-height: 28rem; align-items: center; overflow: hidden; background: var(--color-ink-ground); color: var(--color-ink-ground-text); }
.hero__image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.hero--overlay::before { content: ''; position: absolute; inset: 0; z-index: 1; background: var(--color-ink-ground); opacity: 0.55; }
.hero__content { position: relative; z-index: 2; max-width: 44rem; padding-block: var(--section-spacing); }
.hero--center .hero__content { margin-inline: auto; text-align: center; }
.hero .eyebrow { color: inherit; }
.rich-text { max-width: 44rem; }
.rich-text--center { margin-inline: auto; text-align: center; }
.image-with-text { display: grid; gap: var(--space-8); align-items: center; }
.image-with-text__media img { width: 100%; border-radius: var(--radius-media); object-fit: cover; }
@media (min-width: 750px) {
  .image-with-text { grid-template-columns: 1fr 1fr; }
  .image-with-text--second .image-with-text__media { order: 2; }
}

.grid { display: grid; gap: var(--space-6); grid-template-columns: repeat(2, minmax(0, 1fr)); list-style: none; margin: 0; padding: 0; }
@media (min-width: 750px) { .grid { grid-template-columns: repeat(var(--grid-columns, 4), minmax(0, 1fr)); } }
.card { height: 100%; border: var(--line-width) solid var(--color-line); border-radius: var(--radius-card); background: var(--color-surface); box-shadow: var(--shadow-card); overflow: hidden; }
.card__media { display: block; aspect-ratio: 1; background: var(--color-accent-soft); }
.card__media img { width: 100%; height: 100%; object-fit: cover; }
.card__body { padding: var(--space-4); }
.card__title { margin: 0 0 var(--space-1); font-size: var(--type-body); }
.card__title a { color: var(--color-ink); text-decoration: none; }
.card__title a:hover { text-decoration: underline; }
.price { display: flex; gap: var(--space-2); align-items: baseline; margin: 0; color: var(--color-muted); }
.price s { font-size: var(--type-small); }
.price--on-sale ins { color: var(--color-accent); text-decoration: none; font-weight: 700; }
.section-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-4); margin-bottom: var(--space-6); }

.product { display: grid; gap: var(--space-8); }
@media (min-width: 990px) { .product { grid-template-columns: 1.2fr 1fr; align-items: start; } }
.product__gallery { display: grid; gap: var(--space-4); }
.product__gallery img { width: 100%; border-radius: var(--radius-media); }
.product__form { display: grid; gap: var(--space-4); }
.product__options { margin: var(--space-4) 0; padding: 0; border: 0; }
.product__options ul { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-2) 0; padding: 0; list-style: none; }
.product__options a { display: inline-block; padding: var(--space-2); border: var(--line-width) solid var(--color-line); border-radius: var(--radius-control); }
.product__options [aria-current] { background: var(--color-ink); color: var(--color-canvas); }
.product__description { margin-top: var(--space-6); }

.cart__table { width: 100%; border-collapse: collapse; }
.cart__table th, .cart__table td { padding: var(--space-3) var(--space-2); border-bottom: var(--line-width) solid var(--color-line); text-align: left; vertical-align: middle; }
.cart__table img { width: 5rem; border-radius: var(--radius-media); }
.cart__table input { max-width: 5rem; }
.cart__footer { display: grid; gap: var(--space-4); justify-items: end; margin-top: var(--space-6); text-align: right; }

.pagination { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-2); margin-top: var(--space-8); }
.pagination a, .pagination .page, .pagination .current { padding: var(--space-2) var(--space-3); border: var(--line-width) solid var(--color-line); border-radius: var(--radius-control); text-decoration: none; }
.pagination .current { background: var(--color-accent); color: var(--color-accent-ink); }
.article { max-width: 44rem; margin-inline: auto; }
.article__meta { color: var(--color-muted); font-size: var(--type-small); }
.article__image { margin-block: var(--space-6); border-radius: var(--radius-media); }
.rte img { border-radius: var(--radius-media); }
.account-table { width: 100%; border-collapse: collapse; }
.account-table th, .account-table td { padding: var(--space-3) var(--space-2); border-bottom: var(--line-width) solid var(--color-line); text-align: left; }
.address { margin-bottom: var(--space-6); padding: var(--space-4); border: var(--line-width) solid var(--color-line); border-radius: var(--radius-card); background: var(--color-surface); }
.password-page { display: grid; min-height: 100vh; place-items: center; padding: var(--space-6); text-align: center; }
.password-page .form-narrow { margin-inline: auto; text-align: left; }
.gift-card { max-width: 32rem; margin: var(--space-12) auto; padding: var(--space-6); border: var(--line-width) solid var(--color-line); border-radius: var(--radius-card); background: var(--color-surface); text-align: center; }
.gift-card__code { font-family: var(--font-mono); font-size: var(--type-lead); }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; scroll-behavior: auto !important; transition-duration: 0.01ms !important; }
}
`;

const themeJs = `/* Progressive enhancement only: every page works without this file. */
(function () {
  document.documentElement.classList.remove('no-js');

  // Each option is a real product URL. Only same-product changes need a partial render.
  document.addEventListener('click', async function (event) {
    const link = event.target.closest('a[data-option-value]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const section = link.closest('[data-product-section]');
    const selection = new URL(link.href);
    if (selection.origin !== location.origin || selection.pathname !== location.pathname) return;
    event.preventDefault();
    if (section.inert || link.hasAttribute('aria-current')) return;

    const pageUrl = new URL(location.href);
    pageUrl.searchParams.delete('variant');
    pageUrl.searchParams.set('option_values', selection.searchParams.get('option_values'));
    const requestUrl = new URL(pageUrl);
    requestUrl.searchParams.set('section_id', section.dataset.productSection);
    section.inert = true;
    section.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(requestUrl, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Product section unavailable');
      const rendered = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = rendered.getElementById(section.id);
      if (!next) throw new Error('Product section missing');
      next.querySelector('[name="quantity"]').value = section.querySelector('[name="quantity"]').value;
      section.replaceWith(next);
      history.replaceState(history.state, '', pageUrl);
      document.getElementById(link.id)?.focus({ preventScroll: true });
      window.Shopify?.PaymentButton?.init?.();
    } catch {
      section.inert = false;
      section.removeAttribute('aria-busy');
      location.assign(pageUrl);
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    var open = document.querySelector('details.menu-toggle[open]');
    if (open) {
      open.removeAttribute('open');
      var summary = open.querySelector('summary');
      if (summary) summary.focus();
    }
  });

  document.querySelectorAll('[data-address-delete]').forEach(function (button) {
    button.addEventListener('click', function () {
      if (!window.confirm(button.getAttribute('data-confirm'))) return;
      if (window.Shopify && window.Shopify.postLink) {
        window.Shopify.postLink(button.getAttribute('data-address-delete'), { parameters: { _method: 'delete' } });
      }
    });
  });
})();
`;

export function shopifyThemeFiles(brand) {
  const locale = createStore();
  const schemaLocale = createStore();
  const files = {};
  const T = (key, text, args = '') => { locale.set(key, text); return `{{ '${key}' | t${args} }}`; };
  const has = key => Boolean(brand.media[key]);
  const asset = key => `{{ '${brand.media[key].path}' | asset_url }}`;
  const name = brand.name;
  const docs = brandUrl(brand.copy.url, 'https://help.shopify.com/manual/online-store/themes');

  const section = (file, liquid, schema) => {
    files[`sections/${file}.liquid`] = `${liquid.trim()}\n\n{% schema %}\n${json(localizeSchema(schema, `sections.${file}`, schemaLocale)).trimEnd()}\n{% endschema %}\n`;
  };
  const template = (file, sections, layout) => { files[`templates/${file}.json`] = json({ ...(layout ? { layout } : {}), sections, order: Object.keys(sections) }); };

  // Theme settings -----------------------------------------------------
  const range = (id, label, min, max, step, value, unit = 'px') => ({ type: 'range', id, label, min, max, step, ...(unit ? { unit } : {}), default: clamp(Math.round(value / step) * step, min, max) });
  const text = (id, label, value, info) => ({ type: 'text', id, label, ...(value ? { default: value } : {}), ...(info ? { info } : {}) });
  const sizes = [
    ['type_display', 'Display size', 'display', 24, 96], ['type_title', 'Title size', 'title', 18, 64], ['type_lead', 'Lead size', 'lead', 14, 36],
    ['type_body', 'Body size', 'body', 12, 24], ['type_small', 'Small size', 'small', 10, 20], ['type_label', 'Label size', 'label', 8, 18],
  ];
  const settingsSchema = [
    { name: 'theme_info', theme_name: name, theme_version: '1.0.0', theme_author: name, theme_documentation_url: docs, theme_support_url: docs },
    { key: 'colors', name: 'Colors', settings: colorSettings.map(([role, label]) => ({ type: 'color', id: `color_${role.replaceAll('-', '_')}`, label, default: brand.colors[role] })) },
    { key: 'typography', name: 'Typography', settings: [
      text('font_display', 'Heading font family', brand.fonts.display.family, 'A CSS font stack. Use a family your font stylesheet or visitors’ devices provide.'),
      text('font_body', 'Body font family', brand.fonts.body.family),
      text('font_mono', 'Code font family', brand.fonts.mono.family),
      range('font_display_weight', 'Heading weight', 100, 900, 100, Number(brand.fonts.display.weight), ''),
      range('font_body_weight', 'Body weight', 100, 900, 100, Number(brand.fonts.body.weight), ''),
      ...sizes.map(([id, label, key, min, max]) => range(id, label, min, max, 1, px(brand.type[key], 16))),
      text('font_stylesheet', 'Web font stylesheet URL', brand.fonts.stylesheet, 'Optional. An https link to a stylesheet that loads your brand fonts.'),
    ] },
    { key: 'layout', name: 'Layout', settings: [
      range('page_width', 'Page width', 1000, 1600, 20, 1200),
      range('section_spacing', 'Section spacing', 16, 128, 4, px(brand.space[12], 48)),
      range('radius_control', 'Button and field radius', 0, 40, 1, px(brand.radius.control, 8)),
      range('radius_card', 'Card radius', 0, 40, 1, px(brand.radius.card, 14)),
      range('radius_media', 'Image radius', 0, 40, 1, px(brand.radius.media, 14)),
      range('line_width', 'Border width', 0, 4, 1, px(brand.lineWidth, 1)),
      text('shadow_card', 'Card shadow', brand.shadow, 'A CSS box-shadow, or none.'),
      { type: 'image_picker', id: 'logo', label: 'Logo' },
      range('logo_height', 'Logo height', 16, 96, 2, 36),
      { type: 'image_picker', id: 'favicon', label: 'Favicon' },
    ] },
  ];
  const localizedGroups = settingsSchema.map(group => group.key ? localizeSchema({ name: group.name, settings: group.settings }, `settings_schema.${group.key}`, schemaLocale) : group);
  files['config/settings_schema.json'] = json(localizedGroups);
  const current = {};
  for (const group of settingsSchema.slice(1)) for (const setting of group.settings) if (setting.default !== undefined) current[setting.id] = setting.default;
  files['config/settings_data.json'] = json({ current });

  // Layout -------------------------------------------------------------
  const head = `    <meta charset="utf-8">
    <meta http-equiv="X-UA-Compatible" content="IE=edge">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="{{ settings.color_accent }}">
    <link rel="canonical" href="{{ canonical_url }}">
    {%- if settings.favicon != blank -%}
      <link rel="icon" href="{{ settings.favicon | image_url: width: 32, height: 32 }}">
    ${has('favicon') ? `{%- else -%}\n      <link rel="icon" href="${asset('favicon')}">\n    ` : ''}{%- endif -%}
    {%- render 'meta-tags' -%}
    {%- render 'css-variables' -%}
    {%- if settings.font_stylesheet != blank -%}
      <link rel="stylesheet" href="{{ settings.font_stylesheet }}">
    {%- endif -%}
    {{ 'base.css' | asset_url | stylesheet_tag }}
    <script src="{{ 'theme.js' | asset_url }}" defer="defer"></script>
    {{ content_for_header }}`;
  files['layout/theme.liquid'] = `<!doctype html>
<html class="no-js" lang="{{ request.locale.iso_code }}">
  <head>
${head}
  </head>
  <body class="template-{{ request.page_type | handleize }}">
    <a class="skip-link" href="#MainContent">${T('general.skip_to_content', 'Skip to content')}</a>
    {% sections 'header-group' %}
    <main id="MainContent" tabindex="-1">
      {{ content_for_layout }}
    </main>
    {% sections 'footer-group' %}
  </body>
</html>
`;
  files['layout/password.liquid'] = `<!doctype html>
<html class="no-js" lang="{{ request.locale.iso_code }}">
  <head>
${head}
  </head>
  <body class="template-password">
    <a class="skip-link" href="#MainContent">${T('general.skip_to_content', 'Skip to content')}</a>
    <main id="MainContent" tabindex="-1">
      {{ content_for_layout }}
    </main>
  </body>
</html>
`;

  // Snippets -----------------------------------------------------------
  files['snippets/css-variables.liquid'] = `{%- comment -%}
  Sets the custom properties assets/base.css reads, from the theme settings.
{%- endcomment -%}
{%- style -%}
  :root {
${colorSettings.map(([role]) => `    --color-${role}: {{ settings.color_${role.replaceAll('-', '_')} }};`).join('\n')}
    --font-display: {{ settings.font_display }};
    --font-body: {{ settings.font_body }};
    --font-mono: {{ settings.font_mono }};
    --font-display-weight: {{ settings.font_display_weight }};
    --font-body-weight: {{ settings.font_body_weight }};
${sizes.map(([id, , key]) => `    --type-${key}: {{ settings.${id} }}px;`).join('\n')}
    --type-display-tracking: ${brand.type.displayTracking};
    --type-display-case: ${brand.type.displayCase};
    --type-display-leading: ${brand.type.displayLeading};
    --type-body-leading: ${brand.type.bodyLeading};
    --radius-control: {{ settings.radius_control }}px;
    --radius-card: {{ settings.radius_card }}px;
    --radius-media: {{ settings.radius_media }}px;
    --line-width: {{ settings.line_width }}px;
    --shadow-card: {{ settings.shadow_card }};
    --motion-fast: ${brand.motion};
${[1, 2, 3, 4, 6, 8, 12].map(step => `    --space-${step}: ${brand.space[step]};`).join('\n')}
    --page-width: {{ settings.page_width }}px;
    --section-spacing: {{ settings.section_spacing }}px;
    --logo-height: {{ settings.logo_height }}px;
  }
{%- endstyle -%}
`;
  locale.set('general.page', 'Page {{ page }}');
  files['snippets/meta-tags.liquid'] = `{%- liquid
  assign og_title = page_title | default: shop.name
  assign og_description = page_description | default: shop.description
  assign og_url = canonical_url
  assign og_type = 'website'
  if request.page_type == 'product'
    assign og_type = 'product'
  elsif request.page_type == 'article'
    assign og_type = 'article'
  endif
-%}
<title>{{ page_title }}{% if current_tags %} &ndash; tagged "{{ current_tags | join: ', ' }}"{% endif %}{% if current_page != 1 %} &ndash; {{ 'general.page' | t: page: current_page }}{% endif %}{% unless page_title contains shop.name %} &ndash; {{ shop.name }}{% endunless %}</title>
{%- if page_description %}
  <meta name="description" content="{{ page_description | escape }}">
{%- endif %}
<meta property="og:site_name" content="{{ shop.name | escape }}">
<meta property="og:url" content="{{ og_url }}">
<meta property="og:title" content="{{ og_title | escape }}">
<meta property="og:type" content="{{ og_type }}">
<meta property="og:description" content="{{ og_description | escape }}">
{%- if request.page_type == 'product' and product.featured_image -%}
  <meta property="og:image" content="https:{{ product.featured_image | image_url: width: 1200 }}">
{%- elsif page_image -%}
  <meta property="og:image" content="https:{{ page_image | image_url: width: 1200 }}">
{%- endif -%}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{{ og_title | escape }}">
<meta name="twitter:description" content="{{ og_description | escape }}">
`;
  files['snippets/price.liquid'] = `{%- comment -%}
  Renders a product's price. Accepts: product (object).
{%- endcomment -%}
{%- liquid
  assign target = product.selected_or_first_available_variant
  assign on_sale = false
  if target.compare_at_price > target.price
    assign on_sale = true
  endif
-%}
<p class="price{% if on_sale %} price--on-sale{% endif %}">
  {%- if target == nil -%}
    ${T('products.unavailable', 'Unavailable')}
  {%- elsif on_sale -%}
    <ins><span class="visually-hidden">${T('products.sale_price', 'Sale price')}</span> {{ target.price | money }}</ins>
    <s><span class="visually-hidden">${T('products.regular_price', 'Regular price')}</span> {{ target.compare_at_price | money }}</s>
  {%- else -%}
    <span class="visually-hidden">${T('products.regular_price', 'Regular price')}</span> {{ target.price | money }}
  {%- endif -%}
  {%- if target and target.available == false %} <span>${T('products.sold_out', 'Sold out')}</span>{% endif -%}
</p>
`;
  files['snippets/variant-picker.liquid'] = `{%- comment -%}
  Shopify resolves the selected option value IDs on the product URL, including
  combinations outside the first 250 variants and combinations with no variant.
{%- endcomment -%}
{%- capture selected_ids -%}
  {%- for option in product.options_with_values -%}
    {%- assign selected_value = option.values | where: 'selected' | first -%}
    {{- selected_value.id -}}{%- unless forloop.last -%},{%- endunless -%}
  {%- endfor -%}
{%- endcapture -%}
{%- assign selected_ids = selected_ids | split: ',' -%}
{%- for option in product.options_with_values -%}
  <fieldset class="product__options">
    <legend>{{ option.name | escape }}</legend>
    <ul>
      {%- for option_value in option.values -%}
        {%- capture next_selection -%}
          {%- for id in selected_ids -%}
            {%- if forloop.index == option.position -%}{{ option_value.id }}{%- else -%}{{ id }}{%- endif -%}
            {%- unless forloop.last -%},{%- endunless -%}
          {%- endfor -%}
        {%- endcapture -%}
        {%- assign product_path = option_value.product_url | default: request.path | split: '?' | first -%}
        <li><a id="Option-{{ section_id }}-{{ option_value.id }}" data-option-value href="{{ product_path | escape }}?option_values={{ next_selection }}"{% if option_value.selected %} aria-current="true"{% endif %}>
          {{- option_value.name | escape -}}
          {%- unless option_value.available %} (${T('products.sold_out', 'Sold out')}){% endunless -%}
        </a></li>
      {%- endfor -%}
    </ul>
  </fieldset>
{%- endfor -%}
`;
  files['snippets/product-card.liquid'] = `{%- comment -%}
  A product in a grid. Accepts: card_product (object), eager (boolean, optional).
{%- endcomment -%}
<article class="card">
  <a class="card__media" href="{{ card_product.url }}" tabindex="-1" aria-hidden="true">
    {%- if card_product.featured_image -%}
      {%- if eager -%}
        {{ card_product.featured_image | image_url: width: 600 | image_tag: sizes: '(min-width: 750px) 25vw, 50vw', widths: '300, 450, 600', alt: card_product.title }}
      {%- else -%}
        {{ card_product.featured_image | image_url: width: 600 | image_tag: loading: 'lazy', sizes: '(min-width: 750px) 25vw, 50vw', widths: '300, 450, 600', alt: card_product.title }}
      {%- endif -%}
    {%- endif -%}
  </a>
  <div class="card__body">
    <h3 class="card__title"><a href="{{ card_product.url }}">{{ card_product.title | escape }}</a></h3>
    {%- render 'price', product: card_product -%}
  </div>
</article>
`;
  const logoBranches = ["{%- if settings.logo != blank -%}\n  {{ settings.logo | image_url: height: 200 | image_tag: class: 'logo__image', alt: shop.name }}"];
  if (has('logo-on-dark')) logoBranches.push(`{%- elsif dark -%}\n  <img class="logo__image" src="${asset('logo-on-dark')}" alt="{{ shop.name | escape }}" width="160" height="40">`);
  logoBranches.push(has('logo')
    ? `{%- else -%}\n  <img class="logo__image" src="${asset('logo')}" alt="{{ shop.name | escape }}" width="160" height="40">`
    : '{%- else -%}\n  <span>{{ shop.name }}</span>');
  files['snippets/logo.liquid'] = `{%- comment -%}
  The brand logo, or the shop name when there is none. Accepts: dark (boolean, optional).
{%- endcomment -%}
${logoBranches.join('\n')}
{%- endif -%}
`;

  // Header and footer --------------------------------------------------
  section('header', `<header class="site-header">
  <div class="page-width site-header__inner">
    <a class="logo" href="{{ routes.root_url }}">{%- render 'logo' -%}</a>
    {%- if section.settings.menu != blank -%}
      <details class="menu-toggle">
        <summary>${T('general.menu', 'Menu')}</summary>
      </details>
      <nav class="site-nav" aria-label="${T('general.main_navigation', 'Main navigation')}">
        <ul>
          {%- for link in section.settings.menu.links -%}
            <li><a href="{{ link.url }}"{% if link.current %} aria-current="page"{% endif %}>{{ link.title | escape }}</a></li>
          {%- endfor -%}
        </ul>
      </nav>
    {%- endif -%}
    <div class="header-actions">
      {%- if section.settings.show_search -%}
        <a href="{{ routes.search_url }}">${T('general.search', 'Search')}</a>
      {%- endif -%}
      {%- if shop.customer_accounts_enabled -%}
        {%- if customer -%}
          <a href="{{ routes.account_url }}">${T('general.account', 'Account')}</a>
        {%- else -%}
          <a href="{{ routes.account_login_url }}">${T('general.log_in', 'Log in')}</a>
        {%- endif -%}
      {%- endif -%}
      <a href="{{ routes.cart_url }}">${T('general.cart', 'Cart')} ({{ cart.item_count }})</a>
    </div>
  </div>
</header>`, { name: 'Header', settings: [
    { type: 'link_list', id: 'menu', label: 'Menu', default: 'main-menu' },
    { type: 'checkbox', id: 'show_search', label: 'Show search link', default: true },
  ] });
  section('footer', `<footer class="site-footer">
  <div class="page-width">
    <div class="site-footer__grid">
      <div>
        <p class="logo">{%- render 'logo', dark: true -%}</p>
        {%- if section.settings.text != blank -%}<p>{{ section.settings.text | escape }}</p>{%- endif -%}
      </div>
      {%- if section.settings.menu != blank -%}
        <nav aria-label="${T('general.footer_navigation', 'Footer navigation')}">
          <ul>
            {%- for link in section.settings.menu.links -%}
              <li><a href="{{ link.url }}">{{ link.title | escape }}</a></li>
            {%- endfor -%}
          </ul>
        </nav>
      {%- endif -%}
    </div>
    <p class="site-footer__legal">&copy; {{ 'now' | date: '%Y' }} {{ shop.name | escape }} {{ powered_by_link }}</p>
  </div>
</footer>`, { name: 'Footer', settings: [
    { type: 'text', id: 'text', label: 'Text', default: brand.copy.tagline },
    { type: 'link_list', id: 'menu', label: 'Menu', default: 'footer' },
  ] });
  files['sections/header-group.json'] = json({ type: 'header', name: 'Header group', sections: { header: { type: 'header', settings: {} } }, order: ['header'] });
  files['sections/footer-group.json'] = json({ type: 'footer', name: 'Footer group', sections: { footer: { type: 'footer', settings: {} } }, order: ['footer'] });

  // Homepage sections --------------------------------------------------
  const photoImage = (key, cls, eager, extra = '') => has(key)
    ? `<img class="${cls}" src="${asset(key)}" alt="" width="1600" height="900"${eager ? '' : ' loading="lazy"'}${extra}>` : '';
  section('hero', `{%- liquid
  assign heading_alt = section.settings.heading | escape
-%}
<section class="hero hero--{{ section.settings.alignment }}{% if section.settings.overlay %} hero--overlay{% endif %}">
  {%- if section.settings.image != blank -%}
    {{ section.settings.image | image_url: width: 2000 | image_tag: class: 'hero__image', sizes: '100vw', widths: '750, 1100, 1500, 2000', loading: 'eager', alt: heading_alt }}
  {%- else -%}
    ${photoImage('photo-1', 'hero__image', true) || '{%- comment -%}No image: the dark brand ground shows.{%- endcomment -%}'}
  {%- endif -%}
  <div class="page-width">
    <div class="hero__content">
      {%- if section.settings.eyebrow != blank -%}<p class="eyebrow">{{ section.settings.eyebrow | escape }}</p>{%- endif -%}
      {%- if section.settings.heading != blank -%}<h1>{{ section.settings.heading | escape }}</h1>{%- endif -%}
      {%- if section.settings.subheading != blank -%}<p class="lead">{{ section.settings.subheading | escape }}</p>{%- endif -%}
      {%- if section.settings.button_label != blank -%}
        <a class="button" href="{{ section.settings.button_link | default: routes.all_products_collection_url }}">{{ section.settings.button_label | escape }}</a>
      {%- endif -%}
    </div>
  </div>
</section>`, { name: 'Hero', settings: [
    { type: 'image_picker', id: 'image', label: 'Image' },
    { type: 'text', id: 'eyebrow', label: 'Eyebrow', default: brand.copy.topics[0] },
    { type: 'text', id: 'heading', label: 'Heading', default: brand.copy.headlines[0] },
    { type: 'text', id: 'subheading', label: 'Subheading', default: brand.copy.tagline },
    { type: 'text', id: 'button_label', label: 'Button label', default: brand.copy.ctas[0] },
    { type: 'url', id: 'button_link', label: 'Button link' },
    { type: 'select', id: 'alignment', label: 'Alignment', options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }], default: 'left' },
    { type: 'checkbox', id: 'overlay', label: 'Darken the image behind the text', default: true },
  ], presets: [{ name: 'Hero' }] });
  section('rich-text', `<section class="section">
  <div class="page-width">
    <div class="rich-text rich-text--{{ section.settings.alignment }}">
      {%- if section.settings.heading != blank -%}<h2>{{ section.settings.heading | escape }}</h2>{%- endif -%}
      {%- if section.settings.text != blank -%}<div class="rte lead">{{ section.settings.text }}</div>{%- endif -%}
      {%- if section.settings.button_label != blank -%}
        <a class="button" href="{{ section.settings.button_link | default: routes.root_url }}">{{ section.settings.button_label | escape }}</a>
      {%- endif -%}
    </div>
  </div>
</section>`, { name: 'Rich text', settings: [
    { type: 'text', id: 'heading', label: 'Heading', default: brand.copy.headlines[1] || brand.copy.headlines[0] },
    { type: 'richtext', id: 'text', label: 'Text', default: `<p>${brand.copy.tagline.replace(/[<>&]/g, '')}</p>` },
    { type: 'text', id: 'button_label', label: 'Button label' },
    { type: 'url', id: 'button_link', label: 'Button link' },
    { type: 'select', id: 'alignment', label: 'Alignment', options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }], default: 'left' },
  ], presets: [{ name: 'Rich text' }] });
  section('image-with-text', `<section class="section">
  <div class="page-width">
    <div class="image-with-text image-with-text--{{ section.settings.layout }}">
      <div class="image-with-text__media">
        {%- if section.settings.image != blank -%}
          {{ section.settings.image | image_url: width: 1200 | image_tag: loading: 'lazy', sizes: '(min-width: 750px) 50vw, 100vw', widths: '600, 900, 1200', alt: section.settings.heading }}
        ${has('photo-2') ? `{%- else -%}\n          ${photoImage('photo-2', '', false)}\n        ` : ''}{%- endif -%}
      </div>
      <div>
        {%- if section.settings.heading != blank -%}<h2>{{ section.settings.heading | escape }}</h2>{%- endif -%}
        {%- if section.settings.text != blank -%}<div class="rte">{{ section.settings.text }}</div>{%- endif -%}
        {%- if section.settings.button_label != blank -%}
          <a class="button" href="{{ section.settings.button_link | default: routes.root_url }}">{{ section.settings.button_label | escape }}</a>
        {%- endif -%}
      </div>
    </div>
  </div>
</section>`, { name: 'Image with text', settings: [
    { type: 'image_picker', id: 'image', label: 'Image' },
    { type: 'text', id: 'heading', label: 'Heading', default: brand.copy.headlines[2] || brand.copy.headlines[0] },
    { type: 'richtext', id: 'text', label: 'Text', default: `<p>${brand.copy.tagline.replace(/[<>&]/g, '')}</p>` },
    { type: 'text', id: 'button_label', label: 'Button label', default: brand.copy.ctas[1] || brand.copy.ctas[0] },
    { type: 'url', id: 'button_link', label: 'Button link' },
    { type: 'select', id: 'layout', label: 'Image position', options: [{ value: 'first', label: 'Image first' }, { value: 'second', label: 'Image second' }], default: 'first' },
  ], presets: [{ name: 'Image with text' }] });
  section('featured-collection', `<section class="section" style="--grid-columns: {{ section.settings.columns }};">
  <div class="page-width">
    <div class="section-heading">
      {%- if section.settings.heading != blank -%}<h2>{{ section.settings.heading | escape }}</h2>{%- endif -%}
      {%- if section.settings.collection != blank -%}
        <a href="{{ section.settings.collection.url }}">${T('sections.featured_collection.view_all', 'View all')}</a>
      {%- endif -%}
    </div>
    {%- if section.settings.collection != blank and section.settings.collection.products_count > 0 -%}
      <ul class="grid">
        {%- for product in section.settings.collection.products limit: section.settings.products_to_show -%}
          <li>{%- render 'product-card', card_product: product -%}</li>
        {%- endfor -%}
      </ul>
    {%- else -%}
      <p>${T('sections.featured_collection.empty', 'Choose a collection with products to show here.')}</p>
    {%- endif -%}
  </div>
</section>`, { name: 'Featured collection', settings: [
    { type: 'text', id: 'heading', label: 'Heading', default: 'Featured products' },
    { type: 'collection', id: 'collection', label: 'Collection' },
    range('products_to_show', 'Products to show', 2, 12, 1, 4, ''),
    range('columns', 'Columns on desktop', 2, 5, 1, 4, ''),
  ], presets: [{ name: 'Featured collection' }] });

  // Page sections ------------------------------------------------------
  const paginateGrid = (list, item) => `{%- paginate ${list} by 12 -%}
      <ul class="grid">
        {%- for ${item} in ${list} -%}
          <li>{%- render 'product-card', card_product: ${item} -%}</li>
        {%- endfor -%}
      </ul>
      {%- if paginate.pages > 1 -%}<nav class="pagination" aria-label="${T('general.pagination', 'Pagination')}">{{ paginate | default_pagination }}</nav>{%- endif -%}
    {%- endpaginate -%}`;
  section('main-product', `{%- liquid
  assign current_variant = product.selected_or_first_available_variant
  assign gallery_images = product.media | where: 'media_type', 'image'
  assign featured_image = current_variant.featured_image | default: gallery_images.first.preview_image
-%}
<section class="section" id="Product-{{ section.id }}" data-product-section="{{ section.id }}">
  <div class="page-width product">
    <div class="product__gallery">
      {%- if featured_image -%}
        {%- assign alt_text = featured_image.alt | default: product.title -%}
        {{ featured_image | image_url: width: 1200 | image_tag: sizes: '(min-width: 990px) 55vw, 100vw', widths: '600, 900, 1200', loading: 'eager', alt: alt_text }}
      {%- endif -%}
      {%- for media in gallery_images -%}
        {%- unless media.preview_image.src == featured_image.src -%}
          {%- assign alt_text = media.alt | default: product.title -%}
          {{ media.preview_image | image_url: width: 1200 | image_tag: sizes: '(min-width: 990px) 55vw, 100vw', widths: '600, 900, 1200', loading: 'lazy', alt: alt_text }}
        {%- endunless -%}
      {%- endfor -%}
    </div>
    <div>
      {%- if section.settings.show_vendor and product.vendor != blank -%}<p class="eyebrow">{{ product.vendor | escape }}</p>{%- endif -%}
      <h1>{{ product.title | escape }}</h1>
      {%- render 'price', product: product -%}
      {%- unless product.has_only_default_variant -%}
        {%- render 'variant-picker', product: product, section_id: section.id -%}
      {%- endunless -%}
      {%- form 'product', product, class: 'product__form' -%}
        <input type="hidden" name="id" value="{{ current_variant.id }}"{% unless current_variant.available %} disabled{% endunless %}>
        <div class="field">
          <label for="Quantity-{{ section.id }}">${T('products.quantity', 'Quantity')}</label>
          <input id="Quantity-{{ section.id }}" type="number" name="quantity" value="1" min="1" inputmode="numeric">
        </div>
        <button type="submit" name="add"{% unless current_variant.available %} disabled{% endunless %}>
          {%- if current_variant == nil -%}${T('products.unavailable', 'Unavailable')}{%- elsif current_variant.available -%}${T('products.add_to_cart', 'Add to cart')}{%- else -%}${T('products.sold_out', 'Sold out')}{%- endif -%}
        </button>
        {%- if section.settings.show_dynamic_checkout and current_variant.available -%}{{ form | payment_button }}{%- endif -%}
      {%- endform -%}
      <div class="product__description rte">{{ product.description }}</div>
    </div>
  </div>
</section>`, { name: 'Product page', settings: [
    { type: 'checkbox', id: 'show_vendor', label: 'Show vendor', default: false },
    { type: 'checkbox', id: 'show_dynamic_checkout', label: 'Show dynamic checkout buttons', default: true },
  ] });
  section('main-collection', `<section class="section" style="--grid-columns: {{ section.settings.columns }};">
  <div class="page-width">
    <h1>{{ collection.title | escape }}</h1>
    {%- if collection.description != blank -%}<div class="rte">{{ collection.description }}</div>{%- endif -%}
    {%- if collection.products_count > 0 -%}
    ${paginateGrid('collection.products', 'product')}
    {%- else -%}
      <p>${T('collections.empty', 'No products found.')}</p>
    {%- endif -%}
  </div>
</section>`, { name: 'Collection page', settings: [range('columns', 'Columns on desktop', 2, 5, 1, 4, '')] });
  section('main-list-collections', `<section class="section" style="--grid-columns: 3;">
  <div class="page-width">
    <h1>${T('collections.title', 'Collections')}</h1>
    {%- paginate collections by 12 -%}
      <ul class="grid">
        {%- for collection in collections -%}
          <li>
            <article class="card">
              {%- if collection.featured_image -%}
                <a class="card__media" href="{{ collection.url }}" tabindex="-1" aria-hidden="true">{{ collection.featured_image | image_url: width: 600 | image_tag: loading: 'lazy', sizes: '(min-width: 750px) 33vw, 50vw', widths: '300, 450, 600', alt: collection.title }}</a>
              {%- endif -%}
              <div class="card__body"><h2 class="card__title"><a href="{{ collection.url }}">{{ collection.title | escape }}</a></h2></div>
            </article>
          </li>
        {%- endfor -%}
      </ul>
      {%- if paginate.pages > 1 -%}<nav class="pagination" aria-label="${T('general.pagination', 'Pagination')}">{{ paginate | default_pagination }}</nav>{%- endif -%}
    {%- endpaginate -%}
  </div>
</section>`, { name: 'Collections list', settings: [] });
  section('main-cart', `<section class="section">
  <div class="page-width">
    <h1>${T('cart.title', 'Your cart')}</h1>
    {%- if cart.item_count == 0 -%}
      <p>${T('cart.empty', 'Your cart is empty.')}</p>
      <a class="button" href="{{ routes.all_products_collection_url }}">${T('cart.continue', 'Continue shopping')}</a>
    {%- else -%}
      {%- form 'cart', cart, id: 'CartForm' -%}
        <table class="cart__table">
          <thead>
            <tr>
              <th scope="col"><span class="visually-hidden">${T('cart.image', 'Image')}</span></th>
              <th scope="col">${T('cart.product', 'Product')}</th>
              <th scope="col">${T('cart.price', 'Price')}</th>
              <th scope="col">${T('cart.quantity', 'Quantity')}</th>
              <th scope="col">${T('cart.total', 'Total')}</th>
              <th scope="col"><span class="visually-hidden">${T('cart.remove', 'Remove')}</span></th>
            </tr>
          </thead>
          <tbody>
            {%- for item in cart.items -%}
              <tr>
                <td>{%- if item.image -%}{{ item.image | image_url: width: 160 | image_tag: loading: 'lazy', widths: '80, 160', alt: item.product.title }}{%- endif -%}</td>
                <td>
                  <a href="{{ item.url }}">{{ item.product.title | escape }}</a>
                  {%- unless item.product.has_only_default_variant -%}<div>{{ item.variant.title | escape }}</div>{%- endunless -%}
                </td>
                <td>{{ item.final_price | money }}</td>
                <td><label class="visually-hidden" for="Quantity-{{ item.index }}">${T('cart.quantity', 'Quantity')}</label><input id="Quantity-{{ item.index }}" type="number" name="updates[]" value="{{ item.quantity }}" min="0" inputmode="numeric"></td>
                <td>{{ item.final_line_price | money }}</td>
                <td><a href="{{ item.url_to_remove }}">${T('cart.remove', 'Remove')}</a></td>
              </tr>
            {%- endfor -%}
          </tbody>
        </table>
        <div class="cart__footer">
          <div class="field">
            <label for="CartNote">${T('cart.note', 'Order note')}</label>
            <textarea id="CartNote" name="note">{{ cart.note }}</textarea>
          </div>
          <p>${T('cart.subtotal', 'Subtotal')}: <strong>{{ cart.total_price | money }}</strong></p>
          <p>${T('cart.taxes_shipping', 'Taxes and shipping are calculated at checkout.')}</p>
          <button type="submit" name="update" class="button--secondary">${T('cart.update', 'Update cart')}</button>
          <button type="submit" name="checkout">${T('cart.checkout', 'Check out')}</button>
        </div>
      {%- endform -%}
    {%- endif -%}
  </div>
</section>`, { name: 'Cart page', settings: [] });
  section('main-page', `<section class="section">
  <div class="page-width">
    <div class="rich-text">
      <h1>{{ page.title | escape }}</h1>
      <div class="rte">{{ page.content }}</div>
    </div>
  </div>
</section>`, { name: 'Page', settings: [] });
  section('main-blog', `<section class="section" style="--grid-columns: 3;">
  <div class="page-width">
    <h1>{{ blog.title | escape }}</h1>
    {%- paginate blog.articles by 6 -%}
      <ul class="grid">
        {%- for article in blog.articles -%}
          <li>
            <article class="card">
              {%- if article.image -%}
                <a class="card__media" href="{{ article.url }}" tabindex="-1" aria-hidden="true">{{ article.image | image_url: width: 600 | image_tag: loading: 'lazy', sizes: '(min-width: 750px) 33vw, 50vw', widths: '300, 450, 600', alt: article.title }}</a>
              {%- endif -%}
              <div class="card__body">
                <h2 class="card__title"><a href="{{ article.url }}">{{ article.title | escape }}</a></h2>
                <p class="article__meta">{{ article.published_at | time_tag: format: 'date' }}</p>
                {%- if article.excerpt != blank -%}<p>{{ article.excerpt | strip_html | truncate: 140 }}</p>{%- endif -%}
              </div>
            </article>
          </li>
        {%- endfor -%}
      </ul>
      {%- if paginate.pages > 1 -%}<nav class="pagination" aria-label="${T('general.pagination', 'Pagination')}">{{ paginate | default_pagination }}</nav>{%- endif -%}
    {%- endpaginate -%}
  </div>
</section>`, { name: 'Blog page', settings: [] });
  section('main-article', `<article class="section">
  <div class="page-width article">
    <h1>{{ article.title | escape }}</h1>
    <p class="article__meta">{{ article.published_at | time_tag: format: 'date' }}{% if article.author != blank %} &middot; {{ article.author | escape }}{% endif %}</p>
    {%- if article.image -%}
      {{ article.image | image_url: width: 1200 | image_tag: class: 'article__image', sizes: '(min-width: 750px) 44rem, 100vw', widths: '600, 900, 1200', loading: 'eager', alt: article.title }}
    {%- endif -%}
    <div class="rte">{{ article.content }}</div>
    <p><a href="{{ blog.url }}">${T('blog.back', 'Back to {{ title }}', ': title: blog.title')}</a></p>
  </div>
</article>`, { name: 'Article page', settings: [] });
  section('main-search', `<section class="section" style="--grid-columns: 4;">
  <div class="page-width">
    <h1>${T('search.title', 'Search')}</h1>
    <form class="form-narrow" action="{{ routes.search_url }}" method="get" role="search">
      <div class="field">
        <label for="SearchInput">${T('search.label', 'Search our store')}</label>
        <input id="SearchInput" type="search" name="q" value="{{ search.terms | escape }}" autocomplete="off">
      </div>
      <button type="submit">${T('search.submit', 'Search')}</button>
    </form>
    {%- if search.performed -%}
      {%- paginate search.results by 12 -%}
        <p>${T('search.results_count', { one: '{{ count }} result for “{{ terms }}”', other: '{{ count }} results for “{{ terms }}”' }, ': count: search.results_count, terms: search.terms')}</p>
        <ul class="grid">
          {%- for item in search.results -%}
            <li>
              {%- if item.object_type == 'product' -%}
                {%- render 'product-card', card_product: item -%}
              {%- else -%}
                <article class="card"><div class="card__body"><h2 class="card__title"><a href="{{ item.url }}">{{ item.title | escape }}</a></h2></div></article>
              {%- endif -%}
            </li>
          {%- endfor -%}
        </ul>
        {%- if paginate.pages > 1 -%}<nav class="pagination" aria-label="${T('general.pagination', 'Pagination')}">{{ paginate | default_pagination }}</nav>{%- endif -%}
      {%- endpaginate -%}
    {%- endif -%}
  </div>
</section>`, { name: 'Search page', settings: [] });
  section('main-404', `<section class="section">
  <div class="page-width rich-text rich-text--center">
    <h1>${T('not_found.title', 'Page not found')}</h1>
    <p class="lead">${T('not_found.body', 'The page you were looking for does not exist.')}</p>
    <a class="button" href="{{ routes.root_url }}">${T('not_found.home', 'Back to the home page')}</a>
  </div>
</section>`, { name: 'Not found page', settings: [] });
  section('main-password', `<div class="password-page">
  <div>
    <p class="logo">{%- render 'logo' -%}</p>
    <h1>${T('password.title', 'Opening soon')}</h1>
    {%- if shop.password_message != blank -%}<div class="rte">{{ shop.password_message }}</div>{%- endif -%}
    {%- form 'storefront_password', class: 'form-narrow' -%}
      {{ form.errors | default_errors }}
      <div class="field">
        <label for="Password">${T('password.label', 'Password')}</label>
        <input id="Password" type="password" name="password" autocomplete="current-password">
      </div>
      <button type="submit">${T('password.submit', 'Enter')}</button>
    {%- endform -%}
    <p><a href="{{ routes.root_url }}admin">${T('password.owner', 'Store owner? Log in here')}</a></p>
  </div>
</div>`, { name: 'Password page', settings: [] });

  // Customer sections --------------------------------------------------
  const field = (id, label, type, extra = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" name="${extra.name}" ${extra.attrs || ''}></div>`;
  const customer = (file, title, body, extra = '') => section(file, `<section class="section">
  <div class="page-width">
    <h1>${title}</h1>
    ${body}
  </div>
</section>${extra}`, { name: file.replace('main-', '').replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase()) + ' page', settings: [] });
  customer('main-login', T('customer.login.title', 'Log in'), `{%- form 'customer_login', novalidate: 'novalidate', class: 'form-narrow' -%}
      {{ form.errors | default_errors }}
      ${field('CustomerEmail', T('customer.email', 'Email'), 'email', { name: 'customer[email]', attrs: 'autocomplete="email" required' })}
      {%- if form.password_needed -%}
        ${field('CustomerPassword', T('customer.password', 'Password'), 'password', { name: 'customer[password]', attrs: 'autocomplete="current-password" required' })}
        <p><a href="#recover">${T('customer.login.forgot', 'Forgot your password?')}</a></p>
      {%- endif -%}
      <button type="submit">${T('customer.login.submit', 'Log in')}</button>
      <p><a href="{{ routes.account_register_url }}">${T('customer.login.create', 'Create account')}</a></p>
    {%- endform -%}
    <div id="recover">
      <h2>${T('customer.recover.title', 'Reset your password')}</h2>
      {%- form 'recover_customer_password', class: 'form-narrow' -%}
        {{ form.errors | default_errors }}
        {%- if form.posted_successfully? -%}<p>${T('customer.recover.success', 'We sent you an email with a link to update your password.')}</p>{%- endif -%}
        ${field('RecoverEmail', T('customer.email', 'Email'), 'email', { name: 'email', attrs: 'autocomplete="email" required' })}
        <button type="submit">${T('customer.recover.submit', 'Send reset email')}</button>
      {%- endform -%}
    </div>`);
  customer('main-register', T('customer.register.title', 'Create account'), `{%- form 'create_customer', novalidate: 'novalidate', class: 'form-narrow' -%}
      {{ form.errors | default_errors }}
      ${field('RegisterFirstName', T('customer.first_name', 'First name'), 'text', { name: 'customer[first_name]', attrs: 'autocomplete="given-name"' })}
      ${field('RegisterLastName', T('customer.last_name', 'Last name'), 'text', { name: 'customer[last_name]', attrs: 'autocomplete="family-name"' })}
      ${field('RegisterEmail', T('customer.email', 'Email'), 'email', { name: 'customer[email]', attrs: 'autocomplete="email" required' })}
      ${field('RegisterPassword', T('customer.password', 'Password'), 'password', { name: 'customer[password]', attrs: 'autocomplete="new-password" required' })}
      <button type="submit">${T('customer.register.submit', 'Create')}</button>
      <p><a href="{{ routes.account_login_url }}">${T('customer.register.login', 'Already have an account? Log in')}</a></p>
    {%- endform -%}`);
  customer('main-account', T('customer.account.title', 'Account'), `<p><a href="{{ routes.account_logout_url }}">${T('customer.account.logout', 'Log out')}</a> &middot; <a href="{{ routes.account_addresses_url }}">${T('customer.account.addresses', 'View addresses')} ({{ customer.addresses_count }})</a></p>
    <h2>${T('customer.account.orders', 'Order history')}</h2>
    {%- paginate customer.orders by 20 -%}
      {%- if customer.orders.size > 0 -%}
        <table class="account-table">
          <thead>
            <tr>
              <th scope="col">${T('customer.order.order', 'Order')}</th>
              <th scope="col">${T('customer.order.date', 'Date')}</th>
              <th scope="col">${T('customer.order.payment', 'Payment status')}</th>
              <th scope="col">${T('customer.order.fulfillment', 'Fulfillment status')}</th>
              <th scope="col">${T('customer.order.total', 'Total')}</th>
            </tr>
          </thead>
          <tbody>
            {%- for order in customer.orders -%}
              <tr>
                <td><a href="{{ order.customer_url }}">{{ order.name | escape }}</a></td>
                <td>{{ order.created_at | time_tag: format: 'date' }}</td>
                <td>{{ order.financial_status_label | escape }}</td>
                <td>{{ order.fulfillment_status_label | escape }}</td>
                <td>{{ order.total_price | money }}</td>
              </tr>
            {%- endfor -%}
          </tbody>
        </table>
      {%- else -%}
        <p>${T('customer.account.no_orders', 'You haven’t placed any orders yet.')}</p>
      {%- endif -%}
      {%- if paginate.pages > 1 -%}<nav class="pagination" aria-label="${T('general.pagination', 'Pagination')}">{{ paginate | default_pagination }}</nav>{%- endif -%}
    {%- endpaginate -%}`);
  customer('main-order', `${T('customer.order.title', 'Order')} {{ order.name | escape }}`, `<p><a href="{{ routes.account_url }}">${T('customer.order.back', 'Back to account')}</a></p>
    <table class="account-table">
      <thead>
        <tr>
          <th scope="col">${T('customer.order.product', 'Product')}</th>
          <th scope="col">${T('customer.order.quantity', 'Quantity')}</th>
          <th scope="col">${T('customer.order.total', 'Total')}</th>
        </tr>
      </thead>
      <tbody>
        {%- for line_item in order.line_items -%}
          <tr>
            <td>{{ line_item.title | escape }}</td>
            <td>{{ line_item.quantity }}</td>
            <td>{{ line_item.final_line_price | money }}</td>
          </tr>
        {%- endfor -%}
      </tbody>
      <tfoot>
        <tr><th scope="row" colspan="2">${T('customer.order.subtotal', 'Subtotal')}</th><td>{{ order.line_items_subtotal_price | money }}</td></tr>
        <tr><th scope="row" colspan="2">${T('customer.order.total', 'Total')}</th><td>{{ order.total_price | money }}</td></tr>
      </tfoot>
    </table>
    {%- if order.shipping_address -%}
      <h2>${T('customer.order.shipping_address', 'Shipping address')}</h2>
      {{ order.shipping_address | format_address }}
    {%- endif -%}`);
  const addressFields = prefix => ['first_name', 'last_name', 'company', 'address1', 'address2', 'city', 'province', 'zip', 'phone']
    .map(key => field(`${prefix}-${key}`, T(`customer.addresses.${key}`, { first_name: 'First name', last_name: 'Last name', company: 'Company', address1: 'Address', address2: 'Apartment, suite, etc.', city: 'City', province: 'Province or state', zip: 'Postal or ZIP code', phone: 'Phone' }[key]), key === 'phone' ? 'tel' : 'text', { name: `address[${key}]`, attrs: `value="{{ form.${key} | escape }}"` }))
    .join('\n        ')
    + `\n        <div class="field"><label for="${prefix}-country">${T('customer.addresses.country', 'Country')}</label><select id="${prefix}-country" name="address[country]" autocomplete="country">{{ all_country_option_tags }}</select></div>`;
  customer('main-addresses', T('customer.addresses.title', 'Your addresses'), `<p><a href="{{ routes.account_url }}">${T('customer.order.back', 'Back to account')}</a></p>
    <h2>${T('customer.addresses.add', 'Add a new address')}</h2>
    {%- form 'customer_address', customer.new_address, class: 'form-narrow' -%}
      {{ form.errors | default_errors }}
        ${addressFields('new')}
      <button type="submit">${T('customer.addresses.save', 'Save address')}</button>
    {%- endform -%}
    {%- for address in customer.addresses -%}
      <div class="address">
        {{ address | format_address }}
        {%- if address == customer.default_address -%}<p><strong>${T('customer.addresses.default', 'Default address')}</strong></p>{%- endif -%}
        <button type="button" data-address-delete="{{ address.url }}" data-confirm="${T('customer.addresses.confirm_delete', 'Delete this address?')}">${T('customer.addresses.delete', 'Delete')}</button>
      </div>
    {%- endfor -%}`, `
<script src="{{ 'shopify_common.js' | shopify_asset_url }}" defer="defer"></script>`);
  customer('main-activate-account', T('customer.activate.title', 'Activate account'), `{%- form 'activate_customer_password', class: 'form-narrow' -%}
      {{ form.errors | default_errors }}
      ${field('ActivatePassword', T('customer.password', 'Password'), 'password', { name: 'customer[password]', attrs: 'autocomplete="new-password" required' })}
      ${field('ActivateConfirm', T('customer.password_confirmation', 'Confirm password'), 'password', { name: 'customer[password_confirmation]', attrs: 'autocomplete="new-password" required' })}
      <button type="submit" name="action" value="activate">${T('customer.activate.submit', 'Activate account')}</button>
      <button type="submit" name="decline" value="1" formnovalidate class="button--secondary">${T('customer.activate.decline', 'Decline invitation')}</button>
    {%- endform -%}`);
  customer('main-reset-password', T('customer.reset.title', 'Reset password'), `{%- form 'reset_customer_password', class: 'form-narrow' -%}
      {{ form.errors | default_errors }}
      ${field('ResetPassword', T('customer.password', 'Password'), 'password', { name: 'customer[password]', attrs: 'autocomplete="new-password" required' })}
      ${field('ResetConfirm', T('customer.password_confirmation', 'Confirm password'), 'password', { name: 'customer[password_confirmation]', attrs: 'autocomplete="new-password" required' })}
      <button type="submit">${T('customer.reset.submit', 'Reset password')}</button>
    {%- endform -%}`);

  // Gift card (a standalone template) ----------------------------------
  files['templates/gift_card.liquid'] = `{%- layout none -%}
<!doctype html>
<html lang="{{ request.locale.iso_code }}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${T('gift_card.title', 'Gift card')} &ndash; {{ shop.name }}</title>
    {%- render 'css-variables' -%}
    {{ 'base.css' | asset_url | stylesheet_tag }}
    {{ content_for_header }}
  </head>
  <body>
    <main class="gift-card">
      <h1>${T('gift_card.heading', 'Your gift card')}</h1>
      <p>${T('gift_card.balance', 'Balance')}: <strong>{{ gift_card.balance | money }}</strong></p>
      <p class="gift-card__code">{{ gift_card.code | format_code }}</p>
      <p><a class="button" href="{{ shop.url }}">${T('gift_card.shop', 'Start shopping')}</a></p>
    </main>
  </body>
</html>
`;

  // JSON templates -----------------------------------------------------
  const tagline = brand.copy.tagline;
  template('index', {
    hero: { type: 'hero', settings: { eyebrow: brand.copy.topics[0], heading: brand.copy.headlines[0], subheading: tagline, button_label: brand.copy.ctas[0], button_link: '/collections/all', overlay: true } },
    rich_text: { type: 'rich-text', settings: { heading: brand.copy.headlines[1] || brand.copy.headlines[0], text: `<p>${tagline.replace(/[<>&]/g, '')}</p>`, alignment: 'center' } },
    featured_collection: { type: 'featured-collection', settings: { heading: 'Featured products' } },
    image_with_text: { type: 'image-with-text', settings: { heading: brand.copy.headlines[2] || brand.copy.headlines[0], text: `<p>${tagline.replace(/[<>&]/g, '')}</p>`, button_label: brand.copy.ctas[1] || brand.copy.ctas[0] } },
  });
  for (const [file, type, layout] of [
    ['product', 'main-product'], ['collection', 'main-collection'], ['list-collections', 'main-list-collections'], ['cart', 'main-cart'],
    ['page', 'main-page'], ['blog', 'main-blog'], ['article', 'main-article'], ['search', 'main-search'], ['404', 'main-404'], ['password', 'main-password', 'password'],
    ['customers/login', 'main-login'], ['customers/register', 'main-register'], ['customers/account', 'main-account'], ['customers/order', 'main-order'],
    ['customers/addresses', 'main-addresses'], ['customers/activate_account', 'main-activate-account'], ['customers/reset_password', 'main-reset-password'],
  ]) template(file, { main: { type } }, layout);

  // Assets and locales -------------------------------------------------
  files['assets/base.css'] = baseCss;
  files['assets/theme.js'] = themeJs;
  for (const entry of Object.values(brand.media)) files[`assets/${entry.path}`] = entry.bytes;
  files['locales/en.default.json'] = sortedJson(locale.root);
  files['locales/en.default.schema.json'] = sortedJson(schemaLocale.root);
  return files;
}
