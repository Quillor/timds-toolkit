// The WordPress theme: a block theme (full site editing). Colors, fonts, sizes
// and spacing live in theme.json; templates are block markup; patterns carry
// the brand's words through translatable, escaped strings.
import { brandUrl, htmlText, json, phpString, primaryFamily, px } from './themes-util.mjs';

const spacingSlugs = { 1: '20', 2: '30', 3: '40', 4: '50', 6: '60', 8: '70', 12: '80' };
const colorNames = {
  canvas: 'Canvas', surface: 'Surface', ink: 'Ink', muted: 'Muted', line: 'Line', accent: 'Accent', 'accent-ink': 'Accent ink',
  'accent-soft': 'Accent soft', 'accent-2': 'Second accent', 'ink-ground': 'Dark ground', 'ink-ground-text': 'Dark ground text',
};

const headerLine = value => String(value).replace(/[\r\n*]+/g, ' ').trim();

export function wordpressThemeFiles(brand) {
  const slug = brand.slug;
  const prefix = (/^[a-z]/.test(slug) ? slug : `theme_${slug}`).replaceAll('-', '_');
  const name = headerLine(brand.name);
  const site = brandUrl(brand.copy.url, '');
  const files = {};
  const has = key => Boolean(brand.media[key]);
  const themeUri = key => `<?php echo esc_url( get_theme_file_uri( 'assets/${brand.media[key].path}' ) ); ?>`;
  const t = text => `<?php echo esc_html__( '${phpString(text)}', '${slug}' ); ?>`;
  const { headlines, ctas, topics, tagline } = { ...brand.copy };
  const headline = index => headlines[index] ?? headlines[0];
  const cta = index => ctas[index] ?? ctas[0];

  // theme.json ---------------------------------------------------------
  const typeSizes = [['label', 'Label'], ['small', 'Small'], ['body', 'Body'], ['lead', 'Lead'], ['title', 'Title'], ['display', 'Display']];
  const theme = {
    $schema: 'https://schemas.wp.org/wp/6.8/theme.json',
    version: 3,
    settings: {
      appearanceTools: true,
      useRootPaddingAwareAlignments: true,
      layout: { contentSize: '720px', wideSize: '1200px' },
      color: { palette: Object.entries(brand.colors).map(([role, color]) => ({ slug: role, color, name: colorNames[role] })) },
      typography: {
        defaultFontSizes: false,
        fontFamilies: [
          { slug: 'display', name: 'Display', fontFamily: brand.fonts.display.family },
          { slug: 'body', name: 'Body', fontFamily: brand.fonts.body.family },
          { slug: 'mono', name: 'Mono', fontFamily: brand.fonts.mono.family },
        ],
        fontSizes: typeSizes.map(([key, label]) => ({ slug: key, name: label, size: brand.type[key] })),
      },
      spacing: {
        defaultSpacingSizes: false,
        units: ['px', 'em', 'rem', '%', 'vw'],
        spacingSizes: Object.entries(spacingSlugs).map(([step, spacingSlug]) => ({ slug: spacingSlug, name: `Space ${step}`, size: brand.space[step] })),
      },
      ...(brand.shadow && brand.shadow !== 'none' ? { shadow: { presets: [{ slug: 'card', name: 'Card', shadow: brand.shadow }] } } : {}),
      custom: { radius: { control: brand.radius.control, card: brand.radius.card, media: brand.radius.media }, lineWidth: brand.lineWidth, motion: brand.motion },
    },
    styles: {
      color: { background: 'var(--wp--preset--color--canvas)', text: 'var(--wp--preset--color--ink)' },
      typography: { fontFamily: 'var(--wp--preset--font-family--body)', fontSize: 'var(--wp--preset--font-size--body)', fontWeight: brand.fonts.body.weight, lineHeight: brand.type.bodyLeading },
      spacing: { blockGap: 'var(--wp--preset--spacing--40)', padding: { left: 'var(--wp--preset--spacing--40)', right: 'var(--wp--preset--spacing--40)' } },
      elements: {
        link: { color: { text: 'var(--wp--preset--color--accent-2)' }, typography: { textDecoration: 'underline' }, ':hover': { typography: { textDecoration: 'none' } }, ':focus': { outline: { color: 'var(--wp--preset--color--accent)', offset: '3px', style: 'solid', width: '3px' } } },
        heading: {
          typography: {
            fontFamily: 'var(--wp--preset--font-family--display)', fontWeight: brand.fonts.display.weight, lineHeight: brand.type.displayLeading,
            ...(px(brand.type.displayTracking, 0) !== 0 ? { letterSpacing: brand.type.displayTracking } : {}),
            ...(brand.type.displayCase !== 'none' ? { textTransform: brand.type.displayCase } : {}),
          },
        },
        h1: { typography: { fontSize: 'var(--wp--preset--font-size--display)' } },
        h2: { typography: { fontSize: 'var(--wp--preset--font-size--title)' } },
        h3: { typography: { fontSize: 'var(--wp--preset--font-size--lead)' } },
        button: {
          color: { background: 'var(--wp--preset--color--accent)', text: 'var(--wp--preset--color--accent-ink)' },
          border: { radius: 'var(--wp--custom--radius--control)', width: 'var(--wp--custom--line-width)', style: 'solid', color: 'var(--wp--preset--color--accent)' },
          typography: { fontWeight: '700', textDecoration: 'none' },
          spacing: { padding: { top: 'var(--wp--preset--spacing--30)', bottom: 'var(--wp--preset--spacing--30)', left: 'var(--wp--preset--spacing--50)', right: 'var(--wp--preset--spacing--50)' } },
          ':hover': { color: { background: 'var(--wp--preset--color--accent-soft)', text: 'var(--wp--preset--color--ink)' } },
          ':focus': { outline: { color: 'var(--wp--preset--color--accent)', offset: '3px', style: 'solid', width: '3px' } },
        },
      },
      blocks: {
        'core/button': { border: { radius: 'var(--wp--custom--radius--control)' } },
        'core/image': { border: { radius: 'var(--wp--custom--radius--media)' } },
        'core/site-title': { typography: { fontFamily: 'var(--wp--preset--font-family--display)', fontWeight: brand.fonts.display.weight } },
        'core/post-title': { elements: { link: { typography: { textDecoration: 'none' } } } },
      },
      css: `.wp-block-group.alignfull.has-background{padding-block:var(--wp--preset--spacing--70)}.has-ink-ground-background-color a{color:inherit}.wp-block-button.is-style-outline .wp-block-button__link{background:transparent;color:var(--wp--preset--color--accent)}main.wp-block-group{padding-block:var(--wp--preset--spacing--60)}@media (prefers-reduced-motion:reduce){*{animation-duration:.01ms!important;transition-duration:.01ms!important}}`,
    },
    templateParts: [{ name: 'header', title: 'Header', area: 'header' }, { name: 'footer', title: 'Footer', area: 'footer' }],
  };
  files['theme.json'] = json(theme);

  // style.css, readme.txt, functions.php ---------------------------------
  const tags = 'full-site-editing, block-patterns, custom-colors, editor-style, wide-blocks, translation-ready';
  const description = `A block theme for ${name}, generated from the brand kit's colors, type, logo and words.`;
  files['style.css'] = `/*
Theme Name: ${name}
${site ? `Theme URI: ${site}\n` : ''}Author: ${name}
${site ? `Author URI: ${site}\n` : ''}Description: ${description}
Version: 1.0.0
Requires at least: 6.6
Tested up to: 6.8
Requires PHP: 7.4
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html
Text Domain: ${slug}
Tags: ${tags}
*/

/* The theme's colors, fonts, sizes and spacing live in theme.json; edit them in the Site Editor under Styles. */
`;
  files['readme.txt'] = `=== ${name} ===
Requires at least: 6.6
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html
Tags: ${tags}

${description}

== Description ==

A full site editing theme built from one brand kit: its color palette, font families, type scale, spacing, logo and sample words. Everything is editable in the Site Editor.

* Templates for the front page, blog, single posts, pages, archives, search and 404.
* Header and footer template parts.
* Block patterns: hero, call to action and features, pre-filled with the brand's headlines and tagline.

== Installation ==

1. In WordPress, go to Appearance, Themes, Add New Theme, Upload Theme.
2. Choose the zip file, install it and activate it.
3. Open Appearance, Editor to replace the sample content with your own.

== Frequently Asked Questions ==

= Where are the brand fonts? =

The theme names the brand's font families but does not bundle font files. Add a web font stylesheet in functions.php or install a font plugin, and confirm the license for each family.

= Can I use the photos and logo? =

Only if you hold the rights. Review every image under assets/ before publishing.

== Changelog ==

= 1.0.0 =
* First release.

== Copyright ==

This theme is licensed under the GNU General Public License v2 or later. The brand name, logo and images belong to ${name} and are not covered by that license.
`;
  const fontFunction = brand.fonts.stylesheet ? `
/**
 * Loads the brand's web font stylesheet on the site and in the editor.
 */
function ${prefix}_enqueue_fonts() {
	wp_enqueue_style( '${slug}-fonts', esc_url_raw( '${phpString(brand.fonts.stylesheet)}' ), array(), null );
}
add_action( 'enqueue_block_assets', '${prefix}_enqueue_fonts' );
` : '';
  files['functions.php'] = `<?php
/**
 * Theme setup for ${name}.
 *
 * @package ${slug}
 */

defined( 'ABSPATH' ) || exit;

/**
 * Adds the editor and block style support the theme relies on.
 */
function ${prefix}_setup() {
	add_theme_support( 'editor-styles' );
	add_theme_support( 'wp-block-styles' );
	add_theme_support( 'responsive-embeds' );
}
add_action( 'after_setup_theme', '${prefix}_setup' );
${fontFunction}
/**
 * Registers the pattern category the theme's patterns appear under.
 */
function ${prefix}_register_pattern_category() {
	register_block_pattern_category(
		'${slug}',
		array( 'label' => __( '${phpString(name)}', '${slug}' ) )
	);
}
add_action( 'init', '${prefix}_register_pattern_category' );
`;

  // Template parts -------------------------------------------------------
  files['parts/header.html'] = `<!-- wp:group {"layout":{"type":"constrained"}} -->
<div class="wp-block-group"><!-- wp:group {"layout":{"type":"flex","flexWrap":"wrap","justifyContent":"space-between"}} -->
<div class="wp-block-group"><!-- wp:pattern {"slug":"${slug}/header-brand"} /-->

<!-- wp:navigation {"overlayMenu":"mobile","layout":{"type":"flex","justifyContent":"right"}} /--></div>
<!-- /wp:group --></div>
<!-- /wp:group -->
`;
  files['parts/footer.html'] = `<!-- wp:group {"backgroundColor":"ink-ground","textColor":"ink-ground-text","layout":{"type":"constrained"}} -->
<div class="wp-block-group has-ink-ground-text-color has-ink-ground-background-color has-text-color has-background"><!-- wp:site-title {"level":0} /-->

<!-- wp:paragraph -->
<p>${htmlText(tagline)}</p>
<!-- /wp:paragraph -->

<!-- wp:paragraph {"fontSize":"small"} -->
<p class="has-small-font-size">${htmlText(brand.copy.contact)}</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->
`;

  // Templates ------------------------------------------------------------
  const partHeader = '<!-- wp:template-part {"slug":"header","tagName":"header"} /-->';
  const partFooter = '<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->';
  const page = body => `${partHeader}\n\n<!-- wp:group {"tagName":"main","layout":{"type":"constrained"}} -->\n<main class="wp-block-group">${body}</main>\n<!-- /wp:group -->\n\n${partFooter}\n`;
  const loop = `<!-- wp:query {"queryId":0,"query":{"perPage":10,"pages":0,"offset":0,"postType":"post","order":"desc","orderBy":"date","author":"","search":"","exclude":[],"sticky":"","inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->

<!-- wp:post-date /-->

<!-- wp:post-excerpt /-->
<!-- /wp:post-template -->

<!-- wp:query-pagination -->
<!-- wp:query-pagination-previous /-->

<!-- wp:query-pagination-numbers /-->

<!-- wp:query-pagination-next /-->
<!-- /wp:query-pagination -->

<!-- wp:query-no-results -->
<!-- wp:paragraph -->
<p>Nothing to show yet.</p>
<!-- /wp:paragraph -->
<!-- /wp:query-no-results --></div>
<!-- /wp:query -->`;
  files['templates/index.html'] = page(`\n<!-- wp:heading {"level":1} -->\n<h1 class="wp-block-heading">Latest</h1>\n<!-- /wp:heading -->\n\n${loop}\n`);
  files['templates/home.html'] = page(`\n<!-- wp:heading {"level":1} -->\n<h1 class="wp-block-heading">Blog</h1>\n<!-- /wp:heading -->\n\n${loop}\n`);
  files['templates/front-page.html'] = `${partHeader}\n\n<!-- wp:group {"tagName":"main","layout":{"type":"default"}} -->\n<main class="wp-block-group"><!-- wp:pattern {"slug":"${slug}/hero"} /-->\n\n<!-- wp:pattern {"slug":"${slug}/features"} /-->\n\n<!-- wp:pattern {"slug":"${slug}/call-to-action"} /--></main>\n<!-- /wp:group -->\n\n${partFooter}\n`;
  files['templates/single.html'] = page(`\n<!-- wp:post-title {"level":1} /-->\n\n<!-- wp:post-date /-->\n\n<!-- wp:post-featured-image /-->\n\n<!-- wp:post-content {"layout":{"type":"constrained"}} /-->\n\n<!-- wp:post-terms {"term":"category"} /-->\n\n<!-- wp:comments -->\n<div class="wp-block-comments"><!-- wp:comments-title /-->\n\n<!-- wp:comment-template -->\n<!-- wp:comment-author-name /-->\n\n<!-- wp:comment-content /-->\n<!-- /wp:comment-template -->\n\n<!-- wp:comments-pagination -->\n<!-- wp:comments-pagination-previous /-->\n\n<!-- wp:comments-pagination-next /-->\n<!-- /wp:comments-pagination -->\n\n<!-- wp:post-comments-form /--></div>\n<!-- /wp:comments -->\n`);
  files['templates/page.html'] = page(`\n<!-- wp:post-title {"level":1} /-->\n\n<!-- wp:post-content {"layout":{"type":"constrained"}} /-->\n`);
  files['templates/archive.html'] = page(`\n<!-- wp:query-title {"type":"archive","level":1} /-->\n\n<!-- wp:term-description /-->\n\n${loop}\n`);
  files['templates/search.html'] = page(`\n<!-- wp:query-title {"type":"search","level":1} /-->\n\n<!-- wp:search {"label":"Search","buttonText":"Search"} /-->\n\n${loop}\n`);
  files['templates/404.html'] = page(`\n<!-- wp:heading {"level":1} -->\n<h1 class="wp-block-heading">Page not found</h1>\n<!-- /wp:heading -->\n\n<!-- wp:paragraph -->\n<p>The page you were looking for does not exist. Try a search.</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:search {"label":"Search","buttonText":"Search"} /-->\n`);

  // Patterns -------------------------------------------------------------
  const patternHeader = (title, description, keywords, extra = '') => `<?php
/**
 * Title: ${title}
 * Slug: ${slug}/${extra || title.toLowerCase().replaceAll(' ', '-')}
 * Description: ${description}
 * Categories: ${slug}
 * Keywords: ${keywords}
 * Viewport Width: 1280
 */
?>
`;
  const button = (text, style = '') => `<!-- wp:button${style ? ` {"className":"is-style-outline"}` : ''} -->
<div class="wp-block-button${style ? ' is-style-outline' : ''}"><a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( home_url( '/' ) ); ?>">${t(text)}</a></div>
<!-- /wp:button -->`;
  files['patterns/hero.php'] = `${patternHeader('Hero', 'A headline, the brand tagline and a button.', 'hero, banner, headline')}<!-- wp:group {"align":"full","backgroundColor":"accent-soft","layout":{"type":"constrained"}} -->
<div class="wp-block-group alignfull has-accent-soft-background-color has-background"><!-- wp:paragraph {"textColor":"accent","fontSize":"label"} -->
<p class="has-accent-color has-text-color has-label-font-size">${t(topics[0])}</p>
<!-- /wp:paragraph -->

<!-- wp:heading {"level":1,"fontSize":"display"} -->
<h1 class="wp-block-heading has-display-font-size">${t(headline(0))}</h1>
<!-- /wp:heading -->

<!-- wp:paragraph {"fontSize":"lead"} -->
<p class="has-lead-font-size">${t(tagline)}</p>
<!-- /wp:paragraph -->

<!-- wp:buttons -->
<div class="wp-block-buttons">${button(cta(0))}</div>
<!-- /wp:buttons -->${has('photo-1') ? `

<!-- wp:image {"sizeSlug":"large","linkDestination":"none"} -->
<figure class="wp-block-image size-large"><img src="${themeUri('photo-1')}" alt=""/></figure>
<!-- /wp:image -->` : ''}</div>
<!-- /wp:group -->
`;
  const featureColumns = [0, 1, 2].map(index => `<!-- wp:column -->
<div class="wp-block-column"><!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading">${t(headline(index))}</h3>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p>${index === 0 ? t(tagline) : t('Describe this in one or two sentences.')}</p>
<!-- /wp:paragraph --></div>
<!-- /wp:column -->`).join('\n\n');
  files['patterns/features.php'] = `${patternHeader('Features', 'Three short points in columns.', 'features, columns, benefits')}<!-- wp:group {"align":"wide","layout":{"type":"constrained"}} -->
<div class="wp-block-group alignwide"><!-- wp:columns {"align":"wide"} -->
<div class="wp-block-columns alignwide">${featureColumns}</div>
<!-- /wp:columns --></div>
<!-- /wp:group -->
`;
  files['patterns/call-to-action.php'] = `${patternHeader('Call to action', 'A dark band with one headline and a button.', 'call to action, cta, banner')}<!-- wp:group {"align":"full","backgroundColor":"ink-ground","textColor":"ink-ground-text","layout":{"type":"constrained"}} -->
<div class="wp-block-group alignfull has-ink-ground-text-color has-ink-ground-background-color has-text-color has-background"><!-- wp:heading {"textAlign":"center"} -->
<h2 class="wp-block-heading has-text-align-center">${t(headline(1))}</h2>
<!-- /wp:heading -->

<!-- wp:paragraph {"align":"center"} -->
<p class="has-text-align-center">${t(tagline)}</p>
<!-- /wp:paragraph -->

<!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} -->
<div class="wp-block-buttons">${button(cta(1))}</div>
<!-- /wp:buttons -->${has('photo-2') ? `

<!-- wp:image {"align":"center","sizeSlug":"large","linkDestination":"none"} -->
<figure class="wp-block-image aligncenter size-large"><img src="${themeUri('photo-2')}" alt=""/></figure>
<!-- /wp:image -->` : ''}</div>
<!-- /wp:group -->
`;
  const logo = has('logo')
    ? `<!-- wp:image {"width":"auto","height":"36px","sizeSlug":"full","linkDestination":"none"} -->
<figure class="wp-block-image size-full is-resized"><img src="${themeUri('logo')}" alt="<?php echo esc_attr( get_bloginfo( 'name' ) ); ?>" style="width:auto;height:36px"/></figure>
<!-- /wp:image -->`
    : '<!-- wp:site-title {"level":0} /-->';
  files['patterns/header-brand.php'] = `<?php
/**
 * Title: Header brand
 * Slug: ${slug}/header-brand
 * Description: The logo, or the site title when there is no logo.
 * Inserter: no
 */
?>
${logo}
`;

  for (const entry of Object.values(brand.media)) files[`assets/${entry.path}`] = entry.bytes;
  return files;
}
