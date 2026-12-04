# TimDS Toolkit

`@dtconcepts/timds` is an open-source toolkit for repository-owned Design
Systems: a versioned CLI, the repository contract, templates and a starter
scaffold, a machine-readable derived layer, MCP servers, AI agent skills, and a
contract-driven video engine. Video is part of this package; there is no
companion runtime package for clients to install or copy.

Everything in this README up to [TimDS Cloud](#timds-cloud) works with a local
or Git checkout and no host. TimDS Cloud, the optional hosted service (hosted
editing sessions, Studio review, publication, media storage and hosted MCP),
is described in one section at the end and in
[docs/timds-cloud.md](docs/timds-cloud.md).

Npm client repositories select the bounded `0.1.x` package line in
`devDependencies`. The lockfile records the exact resolved release. The CLI runs
from `node_modules`; client Git repositories do not carry a copied `.timds/cli`
tree. TimDS also installs the managed skills under `.agents/skills/` (the
editing and video procedures and the four designer skills) and
`.timds/installation.json` for fleet/version inspection.

## Standalone executable

The `timds-cli` release download includes its JavaScript runtime and production
dependencies. Stock Design Systems build, check, preview, serve MCP and render
video without separately installing Node, npm, npx or Bun. Native macOS arm64
and Linux x64 releases are gated by clean-machine smoke tests. Custom product
builds keep their declared tools; browser and media operations retain their
listed platform prerequisites.

Follow the [download and installation guide](docs/binary-installation.md) for
checksums, PATH setup, an exact workspace pin, explicit npm adoption, upgrades
and rollback. [Packaging details](docs/binary-packaging.md) cover runtime pins,
cache integrity, platform requirements and signing. Existing npm installations
and package imports keep their current contract.

## Add TimDS to a repository

Bootstrap with `@latest`, or resolve and use one exact release. Once the
repository exists, use its selected toolkit command and commit the exact
lockfile; npm scaffolds retain the bounded `0.1.x` dependency requirement.

Create a preferred standalone Design System repository:

```bash
npx --yes @dtconcepts/timds@latest init --standalone --root /path/to/client-design-system
cd /path/to/client-design-system
git init -b main   # only when the destination is not already a Git repository
npm install
npm run timds -- doctor
npm run timds -- check
git add --all
git commit -m "Initialize TimDS design system"
```

To link a standalone Design System to a product repository that consumes it,
declare the consumer during initialization:

```bash
npx --yes @dtconcepts/timds@latest init --standalone \
  --root /path/to/client-design-system \
  --consumer-repository OWNER/CLIENT-SITE \
  --consumer-branch main \
  --consumer-path design-system
```

Add the Design System to that consumer with a same-host relative URL (for
example `../client-design-system.git`), then configure the Design System
repository secret `TIMDS_CONSUMER_TOKEN` with contents and pull-request access
to the consumer. Every accepted change on `main` becomes a dated release
(`YYYY.MM.DD-N`, the UTC day and the release number that day): TimDS
synchronizes the version, publishes that exact commit, then opens or refreshes
a pull request in the consumer that moves its pin to the release. A consumer
with a published pin (`designSystem.version` in `timds.consumer.json`, the
form `consumer init` writes) is moved through its own toolkit, which fetches
and verifies the published bundle; a consumer that still carries the system
as a git submodule has its gitlink advanced to the exact commit. Neither
depends on a release tag.

Create an embedded root `design-system/` contract in an existing client app:

```bash
npx --yes @dtconcepts/timds@latest init --root /path/to/client-application
cd /path/to/client-application
npm install
npm run timds -- doctor
npm run timds -- check
```

New contracts include authored viewer pages and styles, build/check/dev stubs
that call the package renderer, starter tokens, and a validated initial artifact. They also include
the agent entry points: `AGENTS.md` (the working contract: a start sequence,
a map of the scaffold, how pages reach the machine-readable layer, a first
design pass, and the protected tooling), a `CLAUDE.md` that imports it for
Claude Code, and the managed skills under `.agents/skills/` (linked from
`.claude/skills` so Claude Code lists them as slash commands): the editing
and video procedures, and four designer skills, `design-start`,
`design-media`, `design-ship`, and `design-handoff`, that run the toolkit
for the designer at each moment of the work. An agent can
start designing from `AGENTS.md` alone. The initializer also
adds the appropriate dependency and artifact ignore rules, so after
`npm install` creates the exact lockfile, `git add --all` is safe. Commit
`package.json`, the lockfile, `.agents/skills/`, the Design System contract,
and the TimDS workflow. Do not commit `node_modules`.

The ordinary starter is organized as views (Brand, Web DS, Digital DS, Social
DS, Print DS, Use) declared in `src/site.json`, each a list of authored or
`planned` pages rendered into one shared shell. It opens on the Use view's
own page, a portal landing (`"layout": "landing"`, rendered without the side
navigation): a hero, rails of asset cards from the format catalog that open
the composer on that format, the kit, three steps, and every other way in.
`use/compose` is the composer, promoted as "Start making" in the app bar of
every page, with every entry of `src/formats.json` as a preset; `use/install`
explains each way to consume the published system. The scaffold also carries
a `CHANGELOG.md`: notes go under `## Unreleased`, a release rolls them under
its dated version, the built system renders the history at `/changelog/`
(linked from the version chip in the app bar) and publishes it as
`changelog.json`, and `submit` refuses a change without an Unreleased note.

`init --starter brand-kit` scaffolds the second starter instead: a
slot-driven brand kit for a website-to-kit parent, with nine channel views
(Brand, Web, Social, Ads, Email, Print, Events, Decks, Use), an authored
Voice page, copy slots in `src/copy.json`, media slots, template formats
rendered in Minimal, Accent, Bold and Photo treatments, and a seeded website
design with general pages, article and topic references, and journeys.
Its slot contract is exported as `@dtconcepts/timds/brand-kit`;
`.timds/starter.json` records the kind. Starter sync keeps its plumbing and
catalogs current; kit pages are seed-only and become authored source after
init, so no upgrade refreshes them. See [the brand kit](docs/brand-kit.md);
it can also generate [Shopify and WordPress themes](docs/themes.md) from its slots.

## Designer workflow

The designer directs the agent; the agent runs these commands. For npm
installations, configure repository access and Node.js 20.10 or newer:

```bash
git clone git@github.com:ORG/CLIENT-design-system.git
cd CLIENT-design-system
npm ci
npm run timds -- doctor
npm run timds -- dev
```

`dev` starts the framework authoring server declared in `timds.json`; the
stock starter's server also serves a [workspace site](docs/emdash.md#one-dev-server)
under `/site/` on the same port. Use
`npm run timds -- preview` to inspect the exact static artifact that TimDS will
serve. Make ordinary changes in authored source, tokens, docs, components, and
small optimized assets. Never hand-edit generated `dist/`.

Before review:

```bash
npm run timds -- check
npm run timds -- preview
npm run timds -- diff
```

When explicitly asked to submit:

```bash
npm run timds -- submit --message "Describe the design-system change"
```

This validates the artifact, creates or uses a `design-system/<change>` branch,
pushes it, and opens a draft pull request against the default branch. It does
not merge or publish without separate authorization, and it refuses a change
whose `CHANGELOG.md` has no note under `## Unreleased`, unless every change is
inside the system's [workspace site](docs/emdash.md#two-builds-in-one-repository)
(`site/`), which it carries with the system.

## Agent skills

Every Design System repository carries the managed skills under
`.agents/skills/` (linked from `.claude/skills` so Claude Code lists them as
slash commands): `timds-edit-design-system` and `timds-create-video`, the
editing and video procedures, and four designer skills, `design-start`,
`design-media`, `design-ship`, and `design-handoff`, that run the toolkit for
the designer at each moment of the work. `init` writes them and `upgrade`
refreshes them; see [Upgrade a client repository](#upgrade-a-client-repository).
A consumer repository carries `timds-consume-design-system` and
`timds-update-design-system`, written by `consumer init` and refreshed by
`upgrade` there.

To give an agent the designer skills in a folder that is not a Design System
or consumer repository:

```sh
npx --yes @dtconcepts/timds@latest skills install
```

This writes the system-independent skills into `.agents/skills/`,
`.claude/skills/` and `.cursor/skills/` and records every written file's digest
in `.timds/skills.json`. `--global` writes those skill directories under the
home folder and records digests in `$XDG_CONFIG_HOME/timds/skills.json`
(default `~/.config/timds/skills.json`). Rerun the same command at `@latest` to refresh:
unmodified files are replaced, files a release no longer ships are removed,
and a file someone edited is kept and reported unless `--force`. The command
refuses to run in a Design System repository, a consumer repository or a
hosted session workspace. Repository skills belong to `init`, `consumer init`
and `upgrade`. The per-system hosted
skill is part of [TimDS Cloud](#timds-cloud).

An agent starts with the workspace's `AGENTS.md` and installed skill, then
checks the selected CLI's help before using a command. Use `npm run timds --`
in a local/Git npm repository and `timds-cli` in a binary repository; do not substitute
an independently installed CLI for the repository's selected release.
`--root PATH` selects the workspace explicitly. `--help` lists implemented
commands and flags; `consumer --help` and `video --help` cover those families.
There is no separate man page.

For automation, use `doctor --json` to inspect a Design System and
`consumer check --no-fix --json` to inspect a product. In a workspace site,
ordinary `consumer check` can rewrite eligible literal styles to tokens;
`--no-fix` reports them without rewriting. `starter status --json` reports
the starter floor and pending decisions; `upgrade --json` and `feed --json`
return structured reports with failure codes. Only request `--json` where
the command's help lists it, and check the process exit status as well as the
report. When capturing JSON through npm, use
`npm --silent run timds -- COMMAND --json` to suppress npm's lifecycle banner.
Read the installed skill for the authorized edit surface and delivery
steps; a proposed command in a design document is not an available capability.

## Machine-readable artifacts

A design system is read by agents and downstream pipelines as well as by people.
`check` and `extract` derive that view from the built artifact, so no design
system has to maintain a parallel hand-written JSON file:

```bash
npm run timds -- extract
```

Beside the published pages this writes `index.json` (the structured tree, with
assets joined to their media records), `tokens.json` (the design tokens),
`brand.json` (the brand kit), `formats.json` (the asset format catalog, when
the system keeps one), `designs.json` (the website designs, their pages and
journeys), `changelog.json` (the release history, beside the rendered
`/changelog/` page), `bundle.json` (the consumer bundle's digests, when the
manifest declares `bundle.include`), `llms.txt` (the brand essentials and
the page index), `llms-full.txt` (every page in one file), an `index.md`
Markdown mirror of every page, and, when the entry page is at the artifact
root, a `robots.txt` that names `llms.txt` (a `robots.txt` the build wrote
is kept).
Every record carries a stable id such as `social/shorts#safe-zones/bottom-band`,
so an agent can cite a rule and a reviewer can resolve the citation.

`tokens.json` is read from the stylesheets the built pages actually load —
linked files, their `@import`s, and inline `<style>` blocks — never from
authored source. Every CSS custom property is recorded with the selector and
conditional at-rules it sits under, its `var()` chain resolved (own scope
first, then `:root`), and a coarse kind such as `color`, `font-family`, or
`length`. A theme scope like `[data-theme=dark]` or `.theme-admin` appears as
its own records, so a consumer can ask for the base brand or a specific
theme. Because the values come from the same CSS the pages render with, the
tokens cannot drift from the system; there is no file to keep in sync.

`tokens.json` also fills a small set of **brand roles** so a consumer can ask
for "the accent color" or "the display font" without knowing a system's token
names: `color.background`, `color.panel`, `color.accent`, `color.text`,
`color.muted`, `font.display`, `font.body`, and `font.ui`. Each role is filled
by convention from the `:root` scope — `--color-accent`, `--accent`, or
`--primary` for the accent, `--font-display` or `--font-serif` for the display
face, and so on — and `check` reports any role nothing fills. A system whose
names differ maps the role in `timds.json`; the mapping names the token, never
the value, so the value still comes from the CSS:

```json
"brand": {
  "roles": {
    "color.accent": "--gold-300",
    "font.ui": "--font-sans"
  }
}
```

`check` fails when a mapped token is not declared on `:root` or is not the
role's kind. Additional `color.*` and `font.*` roles may be mapped the same way.

`brand.json` is the **brand kit**: the role colors and fonts above plus every
logo and image the pages present as brand material. Pages already show each
logo variant and hero photograph; a `data-timds-role` annotation on that
markup — on the image, its figure, or any wrapper — is what puts the same
asset in the kit, so the kit is generated from the page a designer already
maintains:

```html
<div data-timds-role="logo primary" data-timds-lockup="horizontal" data-timds-on="light">
  <img src="/design-system/logo-colour.svg" alt="Colour logo">
</div>
<img src="/design-system/logo-white.svg" alt="White logo"
     data-timds-role="logo" data-timds-variant="white" data-timds-on="dark">
<figure data-timds-role="photo" data-timds-tags="hero, family">…</figure>
```

`logo` fills `logos`; any other role — `photo`, `illustration`, `graphic`,
`icon`, `pattern` — fills `imagery` under that role. `variant`, `lockup`, `on`
(the background the variant is for), and `tags` are free lowercase qualifiers,
and the `primary` flag sorts a variant first. An asset shown on several pages
appears once with every citation, and each carries the file `format` its URL
implies (`svg`, `png`, …). `check` warns when no logo is annotated.

A font is only usable outside the browser when the face can be obtained, so
each `font.*` role in the kit also names its `family` and where to get it:
`files`, the `@font-face` sources the loaded stylesheets declare for the
family (published with the logos, by weight and style); `stylesheets`, the
external stylesheets the pages link that serve it (a font service); and for
Google Fonts a `specimen` page to download it by hand. `check` warns about a
font role with none of these unless it is a conventional system stack.
Generic stacks and web-safe families use the device's fonts and may render
with a platform fallback; named platform-specific faces still need a source.

The kit's **guidance groups** are the pages a consumer reads before producing
anything. By convention `voice` is the `brand/voice` page and `compliance` is
every page named `compliance`, each block carried with its Markdown so the kit
answers "how does this brand speak" on its own. `timds.json` overrides a group
or adds one with `page` or `page#block` references, which `check` verifies
against the extracted index:

```json
"brand": {
  "guidance": {
    "voice": ["brand/voice#clear", "social/voice"],
    "shorts": ["social/shorts#authoring"]
  }
}
```

### Asset formats and the public link

A system that keeps an asset format catalog at `src/formats.json` (the
starter does: print sheets in inches, screen canvases in pixels, each tied to
the page that shows it) gets `formats.json` beside `brand.json`, so a consumer
can ask for "the business card" and receive its size, bleed, safe margin, and
stock, not a page to scrape. `check` validates the catalog and warns about a
format whose page is not built unless `src/site.json` explicitly marks it
planned. Planned entries carry `planned: true` without a page link, so the
catalog still gives their production sizes. `@dtconcepts/timds/formats`
exports the reader and the validator.

`llms.txt` is the one URL a person pastes into any AI tool. It opens with how
to use the file, then the brand essentials — every role color as hex, every
font with its family and the files or service that provide it, every logo by
variant with its URL, and every asset format with its size — and only then the
page directory. `llms-full.txt` beside it is every page's Markdown in one
file, for a tool that reads a single URL. Both are rewritten to absolute URLs
on publish, so nothing in them depends on a viewer origin.

People send agents to the site as often as to `llms.txt`, so every page the
starter viewer renders points at it from both places an agent reads: the head
holds a comment naming the entry point, a `<link rel="llms-txt">` to it, and a
`<link rel="alternate" type="text/markdown">` to that page's own mirror; the
body ends with one visible line saying the same, outside `<main>` so the
mirrors stay free of it. The changelog page and the designs directory carry the
same pointers; an authored design is published as written. `robots.txt` at the
site root repeats it for a crawler that reads that file first.


### The blog posting template

A system that publishes articles keeps its blog template at
`src/posting/blog.json` (the starters do): the named blocks of an article in
page order, each block's element and fixed heading, and what each block is
for. The designer owns that layout and a publishing engine owns the content:
it asks its writer for content only and builds the HTML from the file, with
no class. The system's stylesheet styles each block
by its id (`.prose #answer-box`), `{{posting:preview}}` and
`{{posting:blocks}}` show the template on a page with those styles (the
starters' Web → Components page does), and the consumer bundle carries the
file without a `bundle.include` pattern naming it, so a publishing engine and
a website read the bytes a release published. `check` refuses a file a reader
could not use and warns about a block no bundled stylesheet styles, a key it
does not know, and a template in a system with no bundle. Every system's file
has the same structure and the structure only grows; see
[`docs/posting-template.md`](docs/posting-template.md).
`@dtconcepts/timds/posting` exports the reader.

### The consumer bundle

A website needs a handful of what a Design System holds: its stylesheets, a
behaviour script, the logos and small assets. `timds.json` names them with
globs relative to the Design System root:

```json
"bundle": {
  "include": ["src/styles/ds/**", "public/ds-marketing.js", "public/design-system/**"],
  "exclude": ["public/design-system/brand/**"]
}
```

`check` copies the matches into `<entry>/bundle/` under their source paths
and writes `bundle.json` beside `brand.json`: every file with its size and
digest, and where it sits. Paths mirror the source tree on purpose, so a
developer who symlinks a website's bundle location to a Design System
checkout serves the same paths live. A pattern under `dist/` is allowed, for
a built file such as the starter's `tokens.css`; `node_modules/`, local
media, and the bundle's own output are never bundled, a symbolic link or an
empty file is skipped with a warning, and a pattern that matches nothing fails `check`.
`extract --publish` uploads the bundle under the current prefix and again
under an immutable `v/<version>/` prefix; `bundle.json` names that copy as
`versioned`, and a website pins it, so a release can never change what a
pinned site loads. Publishing checks the existing versioned manifest before
uploading: changed bundle files or an existing design-route summary require
a new Design System version, and a stale local bundle must be rebuilt.
`current` pins read the provenance stamp, then fetch that version's immutable
bundle rather than the mutable current copy. `@dtconcepts/timds/bundle` exports the builder and the
validator.

`version` in `timds.json` is optional. A system that leaves it out is
unversioned: its host names each publication after the fact, and nothing it
builds carries a version. Its documents (`bundle.json`, `index.json`,
`brand.json` and the rest) have a `system` of `{ id, name }` with no `version`
field, the stock pages build each sentence holding `{{version}}` (the app
bar's chip, the Use card, the Install note) as a hidden slot that the page
fills from its own response's `X-TimDS-Version` header, so a hosted system
shows the dated label its host assigned and a host or preview that sends no
valid label shows nothing there, and `extract --publish`
uploads the bundle at its current prefix only, with no `v/<version>/` copy
and `versioned: null` in the published `bundle.json`; the immutability guard
applies only to a versioned system. `check` and `extract --publish` still
refuse an artifact stamped with a different version than `timds.json`
declares, including a version on one side only. A merge release
(`scripts/prepare-merge-release.mjs`) bumps nothing for an unversioned system
and leaves the notes under `## Unreleased`, so the built changelog lists only
the releases the file already names. Standalone validation accepts this shape;
the package and lockfile keep their own version rather than tracking a missing
system version. To restore dated releases, an operator explicitly declares the
first version, synchronizes the package and lockfile, and adds its changelog
section before merging. A declared `version` otherwise behaves as it always has.

### Brand concepts

Store proposals under `src/concepts/<id>/` and review them in the system's Concepts view. The toolkit checks local mockups, publishes each direction and its pieces, and exposes the proposals through `concepts.json` and the read MCP server. Both starters include one editable sample. See [Brand concepts](docs/concepts.md) for the manifest, CLI and page placeholders.

### Website designs

A Design System is designer-owned down to the pages. Under
`src/designs/<design>/` a designer authors a whole website, or any set of
screens, in HTML with JavaScript on the system's own stylesheets: `design.json` names
it, an optional `layout.html` is the shell, and `pages/` holds one file per
route and state (`index.html` is `/`, `contact.html` is `/contact`,
`contact.sent.html` is `/contact` after the form is sent). A backend engineer
ports the design to whatever runs production; the design is the reference the
port must match, never the production site itself.

Pages a visitor moves through in order (a funnel, a checkout, a form with its
states, an onboarding) are declared as journeys in `design.json` when they are
added, so the order is data every consumer can read rather than something a
reader infers from alphabetical route lists:

```json
"journeys": [
  {
    "id": "checkout",
    "title": "Buying a plan",
    "summary": "From the pricing page to the paid confirmation.",
    "steps": [
      { "title": "Choose", "screens": [{ "page": "/pricing" }] },
      {
        "title": "Pay",
        "summary": "The form, then the wait for the payment provider.",
        "screens": [
          { "page": "/checkout", "label": "Checkout" },
          { "page": "/checkout", "state": "pending", "note": "While the payment is checked." },
          { "page": "/checkout", "state": "sent", "label": "Paid" }
        ],
        "branches": [{ "page": "/checkout", "state": "error", "label": "Payment not confirmed" }]
      }
    ]
  }
]
```

A journey is `{ id, title, summary?, steps }`; a step is `{ title, summary?,
screens, branches? }`; a screen is `{ page, state?, label?, note? }`, where
`page` is a route the design has and `state` one of that route's states (the
default when omitted). `label` defaults to the page title plus the state name.
Branches are the screens a visitor meets instead of the step's own (an error,
a stalled read). `check` validates every reference and refuses a route under
`/journeys/`, which is reserved; it warns, without failing, when a design has
several pages or a route with states and no journey shows them.

Each journey is rendered as a storyboard at `/designs/<design>/journeys/<id>/`:
one section per step with its screens as the live page states in lazy
same-origin frames at phone width (390px, scaled to about 0.62), numbered
through the journey, branch screens in a second row marked "or", each frame a
link to the full page with a caption of the label, the note, and the route and
state. The `/designs/` directory lists each design's journeys as cards above
its route table.

The `/designs/` directory and the storyboards have toolkit-owned, responsive
chrome. Its scoped stylesheet uses the system's colors and fonts with neutral
fallbacks, and is loaded only on those pages; authored page designs keep
their own layout. Rebuilding with the updated toolkit refreshes them.

`check` builds the designs to `/designs/` and refuses anything the system does
not define: `<style>`, `style` attributes, a
class no linked stylesheet declares, a relative reference. A design that
passes carries the system's stylesheets, markup, and JavaScript interactions.
Inline scripts, linked scripts (including modules), and event handlers are allowed.
Place shared scripts in `src/assets/` so the workspace copies them into `dist/`,
and link them by site-absolute path. TimDS does not execute scripts during checks
or bundle their imports; publish self-contained scripts or build their dependencies
into the artifact. Preview scripts run under the host's sandbox and content policy.
`designs.json` beside `index.json` carries every page state's HTML and the
files it loads, and every journey with its screens resolved to routes, states,
and urls in visitor order; `list_designs` and `read_design` serve it to
consumers, who port a journey's screens in that order, and
`extract --publish` uploads it with the stylesheets, scripts, and media it references.
`@dtconcepts/timds/designs` exports the renderer (`buildDesigns`), the check
(`checkDesigns`), and the catalog reader. A system scaffolded before designs
existed adopts them with `timds designs init`.

### The starter stays current through upgrade

A starter-based system is upgradeable the way a CMS is: the scaffold's
plumbing and structure are TimDS's to refresh, the client's content is not,
and the line between them is recorded in `.timds/starter.json` rather than
guessed. `init` writes the record for a fresh scaffold and every `upgrade`
re-syncs it.

```bash
npm run timds -- starter sync            # sync by hand; in a terminal it asks about each customized stock file
npm run timds -- starter sync --force scripts/build.mjs    # non-interactive: replace the named customized stock script or stylesheet (never a fragment)
npm run timds -- starter status                            # starter level, floor, pending steps, declines, conflicts
npm run timds -- starter migrate --accept ID               # decide a step that changes what visitors see (or --decline ID)
```

Inside the boundary the sync touches four kinds of things. The stock
`scripts/build.mjs`, `check.mjs` and `dev.mjs` (stubs that call the renderer
in the package, `@dtconcepts/timds/viewer`), `src/scripts/compose.js`,
`src/styles/canvas.css`, and
`src/styles/viewer.css` are plumbing (`starterPlumbingFiles` in
`src/starter.mjs`), and the record's `plumbing` mode says who a local change
to them belongs to. A system scaffolded by `init` is `"toolkit"`: every
upgrade brings those files to stock, replacing a local change and saying so, without halting and
without naming files. In `"recorded"` mode a file is replaced while it still matches a hash the toolkit
wrote, and a customized one is kept unless the person running the sync in a
terminal chooses to replace it when asked (keep, replace, or diff first,
file by file). Edit the field to switch. `src/site.json` and `src/formats.json`
are merged three ways against the recorded stock baseline: views, pages, and
formats the system lacks are appended (pages as `planned`, so a new primitive
is there to author), fields still equal to the baseline advance to the new
scaffold, and anything the client changed is kept, and reported when the
scaffold's own value moved rather than on every sync; nothing is removed,
reordered, or retitled, and a format whose page the system does not declare
is skipped. The Digital, Social, and Print overview fragments and the Use
pages (the landing, the composer, and Install) are written
when the sync adds or authors their page and refreshed while unmodified; one
that differs is the system's own page and is never replaced. `src/layout.html`
only gains a missing stock stylesheet link. Everything else, other fragments,
`tokens.json`, `system.css`, `timds.json`, stays the client's. In the
recorded mode, customized scripts and stylesheets are asked about in a
terminal and otherwise reported and replaced only by `starter sync --force`
naming each file; `upgrade --force` never reaches them. The sync
refuses to run over uncommitted changes to the files it writes, so its diff
is always reviewable on its own. It ends with `check` and rolls back every
file it wrote when that check fails, so a system is never left between two
structures, and `upgrade` runs it before touching its own managed files so a
failed sync aborts the upgrade cleanly. The
report is a per-file status table (`created`, `updated`, `current`,
`customized`, `skipped`, `removed`) and the catalog changes it merged.

The fourth kind is the starter level. Defaults a system never chose change
through numbered steps declared as data: `.timds/starter.json` records the
`level` reached and the steps `declined`, `upgrade` settles every step that is
not visible or has nothing to change, and a step that changes what visitors
see waits for `starter migrate --accept` or `--decline`. This release is
level 1 with floor 1 and no steps. A starter-based system from before starter
levels (a record without `level`, or none) is below the floor: `upgrade`,
`starter sync`, `starter migrate` and `feed` refuse it with `below_floor`;
`shoot` also refuses a parent below the floor. `check` and `doctor` warn.
Regenerate such a system from the current starter rather than carrying it
forward or inventing a starter record.

The renderer is never copied: the stub scripts call the package, and a system
that needs an extra build step declares it as a command in `timds.json`:

```json
"workspace": {
  "build": ["node", "scripts/build.mjs"],
  "after": { "build": [["node", "scripts/build-runtime.mjs"]] }
}
```

The commands run in order from the design-system root after every stock build
(`build`, `dev`, and the build `check` runs), and a non-zero exit fails it.
See [upgrading in depth](docs/upgrade.md#starter-levels) for the rules and
the status `starter status --json` reports.

### The derived layer is the contract consumers read

Together `index.json`, `tokens.json`, `brand.json`, `llms.txt`,
`llms-full.txt`, and, when the system keeps them, `formats.json`,
`designs.json`, `changelog.json`, and `bundle.json` are the
**derived layer**: generated on every `check`, published on every
`extract --publish`, and the only thing a consumer — an MCP server, a render
host, a pipeline, another agent — needs. Nothing in it is authored by hand,
every document is stamped with the system version (an unversioned system's
documents omit the field), and each file declares its
`schemaVersion`; additions are compatible, and a breaking change bumps the
version. `@dtconcepts/timds/derived` reads the layer the same way from a
checkout or from the published prefix, and ships type declarations for every
document:

```js
import { readDerivedLayer, fetchDerivedLayer } from "@dtconcepts/timds/derived";

const local = await readDerivedLayer("/path/to/client-design-system", manifest);
const published = await fetchDerivedLayer("https://assets.timds.com/.../artifact");
published.brand.roles["color.accent"].value;   // "#d4b876"
published.brand.logos[0].media.url;            // CDN URL of the primary logo
published.brand.guidance.compliance.blocks;    // blocks with Markdown
```

The published prefix carries `.timds-artifact.json`, which names the version,
source commit, and location of each derived file, so a remote reader needs
only the base URL. An unversioned system's stamp has no `version` field:

```json
{
  "schemaVersion": 1,
  "sourceCommit": "<40-hex commit>",
  "systemId": "acme/core",
  "lineage": null,
  "entry": "index.html",
  "files": {
    "index": "index.json", "tokens": "tokens.json", "brand": "brand.json",
    "llms": "llms.txt", "llmsFull": "llms-full.txt", "formats": "formats.json",
    "designs": "designs.json", "changelog": "changelog.json", "bundle": "bundle.json"
  }
}
```

(`timds publish` writes the same stamp shape with `contentDigest` and no
`entry`/`files`.) The reader then reports `system.version` as null. `timds doctor` reports the kit's readiness in one line and
`timds brand` prints it in full, with the fix for every gap; `--json` returns
the kit itself. `timds doctor --json` prints the whole report as one JSON
object: the repository and design system roots, the system id, name and
version, the toolkit selected and running (binary or npm), the starter record
(synced version, plumbing mode and starter status, including `belowFloor`, or
not a starter system), the
media asset count, designs, video, consumer, branch, brand kit, and bundle.

Extraction keys on HTML semantics — `main`, `section`, `h1`/`h2`, `table`,
`figure`, `pre` — and needs no configuration. Content the vocabulary does not
recognize is captured as untyped prose and counted rather than dropped; a rising
untyped count is the signal that a page family deserves real markup. A system
whose markup needs a hint declares one in `timds.json`:

```json
"machine": {
  "root": "main.content",
  "block": "section.block",
  "note": ".note",
  "code": "pre.codeblock",
  "ignore": [".sidenav"]
}
```

Selectors are limited to `tag`, `.class`, or `tag.class`. Set `"machine": false`
to opt out entirely.

### Token and media groups

New systems author `tokens/<group>.json` and `media/<group>.json`.
`timds upgrade` migrates legacy aggregates without changing token values or
media records and refuses conflicting existing group files. The groups are
adopted only when they validate as the contract the aggregates never checked:
a legacy token value that names a plain custom property, such as
`var(--theme-body, var(--text))`, keeps the aggregate layout and the upgrade
reports why under `contractMigration.reason`. The layout record is
`.timds/contract-layout.json`; old systems remain readable until upgraded.
A token group file is a key map such as `{"600":{"value":"#2457d6"}}` in
`tokens/color.brand.json`. Media maps use full logical asset keys as keys.
`check` validates group structure, duplicate keys, token references, cycles,
CSS name collisions, and media references. `{color.brand.600}` is a token
reference; a token’s optional `media` field names a catalog key.

`tokens.json` and `media.json` become generated compatibility views for existing
builds and consumers. Never edit those views. The published derived layer and
bundle schema remain unchanged.

## Large public images, video, audio, and B-roll

Full-resolution files stay out of Git and `dist/`. Put them in the ignored
`media-local/` workspace and register each file with a stable logical key:

```bash
cp /path/to/interview.mp4 media-local/
npm run timds -- assets add media-local/interview.mp4 \
  --key founder-interview \
  --title "Founder interview" \
  --tags interview,b-roll
```

The local viewer resolves `founder-interview` to that local file. Timed
media is inspected with `ffprobe` during `assets add`, so video and audio
records also carry their measured duration, and video records carry
dimensions, frame rate, and codec when available. Publication writes only the
stable key, checksum, metadata, and public URL to the catalog. Set `FFPROBE_PATH` only when
`ffprobe` is installed outside the normal command path. The raw file and
`.timds/local-media.json` remain ignored. Uploading staged media to public
storage (`assets publish`, which Git `submit` also runs), restoring it
(`assets pull`) and `assets backfill-metadata` work on media published to a
TimDS host; see [TimDS Cloud](#timds-cloud).

Never commit access tokens, storage credentials, object keys, expiring signed URLs,
`.timds/local-media.json`, or anything except the README under `media-local/`.

## Remote editing through MCP

`npm run timds -- mcp` serves the Design System editing tools over stdio to any
MCP-capable agent, bound to the current checkout. The server is named
`timds-design-system` and provides:

- `get_editing_guide` (also resource `timds://guide`): the editing rules for an
  agent using the editing tools against a checkout or hosted draft.
- `describe_workspace`: system, layout, authored directories, protected paths,
  workspace commands, and the brand kit report.
- `list_files`, `read_file`, `write_file`, `delete_file`: guarded access to the
  authored surface. Writes are atomic and take an optional change `note`.
- `run_check`: `timds check` as structured findings (`passed`, `warnings`, or
  `failed`, with errors, warnings, artifact counts, and brand kit gaps).
- `read_derived`: the derived `brand`, `tokens`, or `index` document.
- `list_media`: the `media.json` catalog, optionally filtered by tag.

The guard is enforced, not requested. The tools refuse `.git/`, `.timds/`,
`.agents/`, `.github/`, `package.json`, `package-lock.json`, `node_modules/`,
`dist/`, `timds.json`, `media.json`, `.gitignore`, `media-local/`,
`video-local/`, the release automation scripts (`scripts/release.mjs`,
`scripts/release.sh`, `scripts/check-versions.mjs`,
`scripts/prepare-merge-release.mjs`, `scripts/prepare-merge-release.test.mjs`),
symbolic links, and anything outside the authored surface. The one editable
exception under `.timds/` is `.timds/stock.json`, validated against the
[offshoot stock contract](docs/offshoots.md). In grouped systems, root
`tokens.json` is also protected; author `tokens/*.json` and `media/*.json`
instead. Build, dev, and check scripts are accessible, but starter sync
restores them in `toolkit` plumbing mode; add custom build steps through an
operator-reviewed `workspace.after.build` command. A workspace site (`site/` with a workspace-form
`timds.consumer.json`) is editable with the system, except its
`package.json`, `package-lock.json`, `timds.consumer.json`, `.timds/`, build
output and local state (`dist/`, `.astro/`, `.wrangler/`, `.emdash/`) and
secrets (`.env*` but `.env.example`, `.dev.vars*`); `run_check` checks the
system only. In
the embedded layout the authored surface is `design-system/**` only. stdout
carries only the protocol; build output and progress go to stderr or into the
`run_check` result.

A host that serves drafts remotely imports the same tools from
`@dtconcepts/timds/mcp`. `registerDesignSystemTools(server, { resolveWorkspace,
hooks })` registers them on an `McpServer`. With `hooks.remote` set, every
tool takes a `draftId` that is passed to `resolveWorkspace`, and
`hooks.afterWrite(workspace, { paths, note })` runs after each write or delete.
`isProtectedPath` and `authoredSurfaceRoot` expose the same guard.

## Reading a system through MCP

`npm run timds -- mcp read` serves the consumer read tools over stdio against
the current checkout's derived layer (`dist/`, after `check`), and
`timds mcp read --published <base URL>` serves the layer a system publishes at
its stable CDN prefix. The server is named `timds-design-system-read`, is
read-only apart from `report_gap`, and never sees authored source:

- `get_consumer_guide` (also resource `timds://consumer-guide`): how to use a
  system to produce on-brand work.
- `list_design_systems`, `describe_system`: what is in scope, the source and
  served, published and pinned versions, lineage, the page directory, counts,
  recent release notes, video board kinds, and the consumer bundle with its
  immutable copy to pin. A local or fixed-URL reader serves its configured
  source; `version` only asserts that version. A hosted reader can select an
  earlier release when its resolver supports it.
- `resolve_role`: a brand role (`color.accent`, `font.display`, ...) to the
  token that fills it and its value; an unfilled role is a reported gap, never
  a guessed value.
- `get_tokens`: resolved custom properties by name, kind, scope, or base only.
- `get_brand`: roles (each font role with its family and the files or
  service that provide it), logos, imagery, and guidance groups.
- `list_formats`: the asset format catalog, every print sheet and screen
  canvas with its size, bleed, and safe margin.
- `list_pages`, `read_page`: the page directory and one page or block as
  Markdown or structured blocks.
- `list_designs`, `read_design`: website designs and journeys, and a selected
  route and state as authored HTML with its stylesheet, script and media references.
- `list_concepts`, `read_concept`: brand proposals with their status, and one
  proposal with its pieces or an HTML mockup's source; they request
  `concepts.json` only for themselves and `describe_system`.
- `search_guidance`: the blocks that answer a question, guidance groups first,
  every result cited by page and block.
- `list_media`: the published media catalog by tag or kind.
- `report_gap`: files one gap into the client's request intake when the host
  provides one; locally it reports that none exists.

Resources `timds://brand.json`, `timds://tokens.json`, `timds://index.json`,
`timds://llms.txt`, `timds://formats.json`, `timds://bundle.json`, and
`timds://guidance/{group}` serve the same documents.

A Node host that serves consumers imports the tools from
`@dtconcepts/timds/mcp/read`. `registerDesignSystemReadTools(server, {
resolveSystem, listSystems, hooks })` registers them on an `McpServer`.
`resolveSystem({ systemId, version, draft })` returns `{ layer, media, published,
pinned }`; with `hooks.remote` every tool takes an optional `systemId` and
`version` or `draft` (mutually exclusive), and resources live under `timds://systems/{system}/...` with the
system id percent-encoded. `hooks.fileGap({ system, gap })` receives each
reported gap.

A host on another runtime, such as Cloudflare Workers, imports
`@dtconcepts/timds/read-tools` instead. That module reaches no Node builtin
and no MCP SDK. `designSystemReadTools({ z, resolveSystem, listSystems, hooks
})` takes the host's own Zod instance and returns `{ tools, resources }`:
each tool carries its name, title, description, annotations, an `inputSchema`
shape and a `handler(args)` that returns the structured result, and each
resource its name, a `uri` (a string, or `{ template, list }` for a
template), its metadata and a `handler`. The host registers them on its own
server and shapes results and errors for its transport; a thrown error may
carry a numeric `statusCode` (400 or 404). `resolveSystem` receives a second
argument naming the derived documents the read needs (`"media"` included), so
a host can fetch only those; an omitted list means the whole layer.
`hooks.drafts: false` removes the `draft` argument for a published-only
reader, and a `context` the resolver returns is passed to `hooks.fileGap` as
its second argument.

## Consumer repositories

A product that uses a Design System (a website, an app) pins it and
declares, once, in `timds.consumer.json` at its root, how to preview each app
and which paths a designer pull request may touch. TimDS never builds the
product itself; it runs the commands the manifest declares. A system's own
EmDash site inside its workspace is the exception with no pin
(`designSystem: { "workspace": true, "systemId": ... }`); see
[EmDash sites](#emdash-sites).

The pin takes one of two forms. A **published pin** names a version:

```json
"designSystem": { "path": "design-system", "systemId": "acme/core", "version": "1.4.0" }
```

No Design System bytes enter the repository. `timds consumer sync`, which
`timds consumer init --system acme/core` wires into `postinstall`, fetches
that version's bundle (the stylesheets, scripts, and small assets the system
declares in its `bundle.include`) from the public prefix into the gitignored
`design-system/` directory under the same paths the files have in the Design
System tree, verifying every digest, and records what it fetched in
`design-system/.timds-bundle.json`. A clone and `npm ci` is all an npm consumer
or its agent needs; a binary-only consumer runs `timds-cli consumer sync`
explicitly. Neither needs access to the Design System repository.
Published-mode `consumer init` and `consumer migrate` resolve a missing or
older toolkit lock to the running release while keeping the `0.1.x` requirement.
Init installs that resolution with `npm ci` before postinstall runs. With
`--skip-install`, init refuses an older lock before writing files; rerun
without the flag to refresh it. `consumer check` reports locks older than the
release that introduced published pins, with a command to repair them.
Because the root package and lockfile are what fetches the bundle, `consumer
init`, `consumer migrate`, and `timds upgrade` refuse, before writing
anything, when a `.gitignore` pattern would keep a file they write out of git
(naming the pattern and its line), and `consumer check` fails on a root
package, lockfile, manifest, installation record, or managed file that git
ignores, on a published pin whose package or lockfile is missing, and warns
on ones not committed yet.
`timds consumer update [VERSION]` moves the pin to a version, or to the
current published release, and syncs; a pin of `"current"` follows every
release at the next install instead. A pin is an opaque label: sync fetches
`v/<label>/bundle.json` from the prefix, and accepts a manifest that carries
no version (an unversioned system whose host filed it under that label) as
long as every file matches its sha256; a manifest naming a different version
is refused. For an unversioned system `"current"` first checks that the current
index declares a bundle, then reads the `bundle.json` the stamp locates and
records the stamp's `sourceCommit` (and
`contentDigest` when present) in `.timds-bundle.json`; `consumer update` and
`consumer init --system` without a label refuse, since such a publication
carries no label to pin. Sync refuses a publication that retired its bundle,
even when the CDN retains the previous bundle's files. `url` overrides the public prefix
(default `https://design-systems.timds.com/<systemId>/artifact`). A system
published by a TimDS host needs `url` set to its public root, without a
trailing slash; without it sync assumes the default's different host layout
and fails. A developer
working on both repositories symlinks `design-system/` to a Design System
checkout; `sync` leaves a symbolic link alone, and the checkout serves the
same paths live. `consumer check` validates that checkout and its design
pairings, with a warning that the local working copy replaces the published
pin. A named bundle carries its release's design-route summary, so pairing
checks need no current-release metadata or provenance stamp. Older bundles
without that summary remain installable and report that pairings could not
be checked; republish the selected release with the current toolkit to add it.

A **submodule pin** is the `design-system` git submodule at an exact commit,
the form the first consumers adopted; `consumer check` verifies it is pinned
and checked out, and CI checks it out with a deploy key. `timds consumer
migrate` moves a product from the submodule to a published pin in one
reviewable change: it reads the version the checked-out submodule declares
(or takes `--version`), downloads and verifies that version's bundle, plans
the installation without writing, then removes the submodule (deinit,
gitlink, `.git/modules`, the `.gitmodules` section, the checkout), pins the
version, applies init's plan so `postinstall`, `.gitignore`, and the managed
skills follow, installs the verified bundle, and warns about
any tracked symlink into the directory the bundle leaves dangling. It edits
no product-owned file: a deploy script or hook that still mentions the
submodule is listed at the end for a developer. The working tree must be
clean, including modified, staged, or untracked work in the submodule.
`--force` replaces customized managed files while preserving the manifest's
app settings. A failed migration write restores the original checkout,
submodule registration, index, and files, so the migration can be retried.

```json
{
  "schemaVersion": 1,
  "designSystem": { "path": "design-system", "systemId": "acme/core", "version": "1.4.0" },
  "apps": {
    "web": {
      "cwd": "web",
      "install": ["npm", "ci"],
      "preview": { "serve": ["npm", "run", "dev"], "port": 4321, "routes": ["/", "/contact"] },
      "designSurface": ["src/styles/**", "src/components/**", "public/**"],
      "protected": ["src/server/**"]
    }
  }
}
```

`preview` takes either `build` + `output` (the build output is the preview;
add `routes` to crawl it) or `serve` + `port` + `routes` (start the app and
crawl it). `ready` defaults to `/`, `viewports` to `["desktop", "phone"]`
(`tablet` is also allowed), and `schemes` to `["light", "dark"]`.
`designSurface` and `protected` are globs (`**`, `*`, `?`) relative to the
app's `cwd`; `protected` always wins.

In crawl mode, `preview.designs` pairs a route with a page of a website
design in the pinned Design System, as `"<design>:<route>"`:

```json
"preview": { "serve": ["npm", "run", "dev"], "port": 4321, "routes": ["/", "/contact"], "designs": { "/": "website:/", "/contact": "website:/contact" } }
```

Every paired route must be in `routes`; `consumer check` verifies each pairing
against the published bundle's design-route summary, or a checkout's
`src/designs/`. Side-by-side design captures require a checkout (a submodule
or a linked local system). The preview builds that checkout's artifact with
its declared commands when needed, renders its designs, and captures the
reference at the same widths and schemes into `designs/`. A published bundle
alone supplies pairing validation but no reference captures. `preview.json`
records the pairing on each route as `design` and the outcome under `designs`;
an unavailable reference is reported there and never fails the product preview.

In crawl mode, `preview.discover` adds routes beyond `routes`: starting from
`from` (default `["/"]`), it follows same-origin `<a href>` links breadth-first
and reads `/sitemap.xml` when the app serves one (sitemap entries are used by
path), skipping query strings, non-page files, and `exclude` URL path globs
such as `"/admin/**"`, until `limit` routes (default 40, at most 200) are found.
Declared `routes` always come first and always stay.

- `timds consumer check [--app NAME] [--base REF] [--require-token=--NAME]...` validates the manifest and
  the pin: for a published pin, that the synced bundle is present and at the
  pinned version; for a submodule, that it is pinned and checked out (warning
  when the checkout drifts from the pin). It also checks that every app's
  `cwd` exists. Repeat `--require-token=--focus-ring` for each CSS custom
  property the product needs. The check reads the actual synced bundle,
  including a local draft override, or the checkout's tracked and unignored
  CSS. Missing definitions, empty values, and unresolved aliases in the same
  selector or document scope fail the check. This checks token availability;
  verify product stylesheet imports, browser cascade, and contrast in the
  actual product preview. In a workspace site the check also runs the other
  way: a color or `font-family` literal equal to exactly one system token is
  rewritten to it (`--no-fix` reports it instead), and a literal with no
  token, an ambiguous one, a site override of a system token, or a class no
  system stylesheet declares fails the check until the style is added to the
  system in the same change (`workspaceCheck` in `--json`; see
  [the two-way check](docs/emdash.md#the-check-runs-both-ways)). With `--base`, it
  fails when the branch or working tree changes anything outside a declared
  design surface or inside a protected path, or moves the Design System pin
  (the gitlink, or `designSystem` in the manifest),
  listing those paths. The surface is read from the manifest at the merge
  base, so a branch cannot widen its own scope; a branch whose base has no
  manifest is an adoption and may add the submodule. When automatic previews
  are enabled, the stock workflow runs this on each eligible pull request
  and reports a scope failure in the preview comment without failing the job,
  since developer pull requests leave the
  surface by design. The same diff names the apps worth previewing
  (`previewApps` in `--json`, `preview-apps` as a GitHub Actions step output):
  an app whose design surface changed, or every app when the Design System pin
  or `timds.consumer.json` changed. The stock workflow builds a preview only
  for those apps, so a pull request that cannot change how an app looks skips
  the preview job.
- A developer carrying a release into the product runs
  `timds consumer check --base origin/main --allow-pin-update LABEL` with the
  exact target label. This explicit opt-in accepts that published version
  change while keeping every other manifest value fixed, including app
  commands, routes, scope, protected paths, system identity and bundle path.
  Adding an explicit default is also a manifest change; JSON key order and
  formatting may differ. It still checks the base manifest's design surface and
  protected paths; a branch cannot expand its own permissions. It requires an existing published
  pin and `--base`, and rejects `current` and `latest`. The ordinary check
  without the flag continues to reject all pin moves. Submodule migration
  remains an explicit separate operation.
- `timds consumer preview --app NAME [--base REF] [--publish]` builds or serves
  the app and writes a review folder to `.timds/preview/<app>/`: `preview.json`,
  a script-free gallery `index.html`, `captures/` (full-page PNGs per route,
  viewport, and scheme), `pages/` (rendered HTML), and, in crawl mode,
  `maps/<route>/<viewport>-<scheme>.json`: every visible element's full-page
  rectangle, CSS selector, own text, and source location when the dev server
  stamps one (Astro dev, `data-source-file`, lovable-tagger, react-dev-inspector,
  React's `_debugSource`), relative to the repository. With `--base`, the
  merge base of REF and HEAD is first built and served in a temporary git
  worktree (with its own manifest, install, and commands, on the same port,
  before the head starts) and every route is compared: each route records
  `change` (`changed`, `unchanged`, `added`, `removed`) and `affectedBy`, the
  changed files its element maps point at. Changed and declared routes get
  `base/captures/` and `diffs/` overlays (the head faded, changed pixels in
  magenta); unchanged discovered routes are listed without captures. When
  the base cannot be built or has no manifest, the preview still covers the
  head and `compare.reason` says why. When the folder would exceed the
  portal's upload limits, the least useful images are left out and listed
  under `dropped`.
- `timds consumer init [--skip-install] [--portal-url URL]` writes a manifest
  skeleton and installs both managed consumer skills, the preview and
  designer-change workflows, `.claude/launch.json` entries, and the
  `timds-design-system-read` HTTP MCP server in `.mcp.json`. On first install, select the host with `--portal-url HOST` or `TIMDS_PORTAL_URL`.
  With neither configured, init completes the local setup and prints the command
  to add the connector. Later runs preserve the selected origin. Authorize the client through its browser sign-in. Merged entries beside your own
  are tracked one by one; customized ones are kept unless `--force`. Apps are
  discovered from a `package.json` one folder down, and from the root
  `package.json` when it has a `dev`, `start`, `preview`, or `build` script
  (that app gets `"cwd": "."`, comes first, and is named after the package).

- `timds consumer scaffold emdash --root PATH --design-system GIT_URL` creates
  a new EmDash CMS site repository that consumes a Design System (see
  **EmDash sites** below), then adopts it the way `consumer init` does.
  `--existing` is withdrawn: it refuses and writes nothing. With `--workspace
  [--root PATH]`, run in a Design System workspace, it writes a complete site with no
  pin into the system's `site/`.

The designer-change workflow (`.github/workflows/timds-designer-change.yml`)
lets a designer start a change with no setup. An issue labeled
`timds-design-change` (the portal opens one from a plain-language request), a
comment carrying `<!-- timds-designer-request -->` on a `design/` pull request
or on such an issue (the portal posts review notes this way, with a fenced
`json` block of notes), or a manual dispatch runs Codex through the OpenAI API
with the consumer skill on a `design/<issue>-<title>` branch. Codex edits in a
read-only GitHub job with the pinned toolkit and Design System prepared before editing. A fresh read-only runner applies the proposed patch in a build container and runs `consumer check --designer --base REF`,
which restricts edits to the requested app’s design surface and rejects
developer-managed paths. A fresh runner applies the patch to a Git index,
checks its paths and file modes using the workflow revision’s scope rules,
and pushes the commit to a draft pull request that closes the issue. When
`TIMDS_PREVIEWS_ENABLED=true`, the workflow then calls the preview workflow,
which checks for the publishing token, because pushes made with the job token
start no other workflows. Without previews, the draft describes the routes
to review and states that visual checks were not performed. Designer changes
and note handling still run independently of the preview flag. Nothing is
merged. Only owners, members, collaborators, and the bots listed in the
`TIMDS_DESIGNER_BOTS` repository variable (the portal's GitHub App bot login)
can trigger it, and fork branches are skipped. It needs the
`OPENAI_API_KEY` repository or inherited organization secret, the
`timds-design-change` label, and permission for Actions to create pull
requests. A credentialed gate reads notes before the model runs. A request carrying only selected note IDs waits for their feedback. Ordinary requests and comments containing the full feedback can continue with manual note resolution. A separate
runner resolves the addressed IDs after a successful push. It uses the official
v1 release of `openai/codex-action`, pinned by commit, with `workspace-write` and `drop-sudo`.

To upgrade a consumer, run `npm run timds -- upgrade` at the product root:
it refreshes both consumer skills, the preview, designer-change and designer-run
workflows, their helpers in `.github/timds/`, and the tracked launch and MCP entries from the installed toolkit, replacing only what nobody
edited since TimDS wrote it (customized files are refused, customized entries
kept, until `--force`), and records the new version in
`.timds/installation.json`. Upgrading an unmodified preview workflow adopts
the opt-in behavior above; customized workflows and skills still require
review or explicit replacement with `--force`. Repository variables and
secrets stay in GitHub settings and are never written by TimDS.
`upgrade --version 0.1.<patch>` (or `0.1.x`) first
selects that release under the bounded requirement, runs `npm ci`, and lets
the new CLI do the refresh. It never touches `timds.consumer.json` or product
source, and `--own-runtime`, `--auto-release`, and `--dependency-prs` are for
Design System repositories only.

Hosts and other tools read the manifest with `loadConsumer` from
`@dtconcepts/timds/consumer`.

### EmDash sites

[EmDash](https://github.com/emdash-cms/emdash) is an Astro-based CMS: page
content lives in its database and the theme is Astro source in the site
repository. That makes an EmDash site an ordinary consumer, and one command
creates it already wired to a Design System:

```bash
npx --yes @dtconcepts/timds@latest consumer scaffold emdash \
  --root /path/to/client-site \
  --design-system git@github.com:ORG/CLIENT-design-system.git \
  --site-url https://www.client.example
```

`--existing`, which added EmDash's articles to an Astro site in its own
repository, is withdrawn: the command refuses the flag and writes nothing.

A system's own website lives in the system's workspace, with no pin:

```bash
npm run timds -- consumer scaffold emdash --workspace
```

For a new site receiving machine-authored HTML, add `--content-profile html`
before first setup. This declares the nine-field article contract, including
HTML, short answer, optional state, video and related-guide metadata. The
default `portable-text` profile keeps the four base fields. Both use site-owned
article regions; profile selection never migrates an installed database.

Run at the root of a Design System workspace, it writes a complete EmDash
site for Cloudflare Workers into `site/` (`design-system/site/` when
embedded): its own package with exact versions and a lockfile, the Astro and
Worker configuration, and pages built from the system's website design, with
its stylesheets and tokens read from source, so a change to the system is a
change to the site at its next build. It asks nothing and runs no generator.
`npm run timds -- consumer check --root site` checks the site both ways and
rewrites a literal that equals one system token; `npm run timds -- dev`
serves the system at `/` and the site at `/site/` on one port; `npm run
worker` in `site/` bundles an uploadable Worker with no credentials. The
system's `build`, `check` and `upgrade` give the same results with and
without the site.

What each mode writes, the hosting platforms, the deploy workflow, and the
workspace mode's dev server, check and upload output are described in
[docs/emdash.md](docs/emdash.md).

## Offshoots follow a parent release

`timds shoot example/core --system-id example/child --root ../child
--mode structure` creates a local offshoot from the parent's published source.
Full mode keeps authored layers; structure keeps verified toolkit plumbing,
catalogs, placeholder tokens and any exact files the parent's designer listed
in `.timds/stock.json`. Both write `.timds/parent.json` and pass the workspace
check before creation completes. Neither carries the parent's workspace site
(`site/`): an offshoot starts without one.

`timds feed` merges the next parent release against that record: unchanged
catalog fields advance, missing entries are added as planned pages, and local
grafts stay. The files the parent declares as stock follow it by the hash
`.timds/parent.json` recorded when they were last written: an unmodified copy
is refreshed, one the child changed or removed is a graft and is kept. Every
other authored file is never replaced; failed checks roll back the feed.
`--source-file EXPORT --json` feeds from a materialised source export instead
of a checkout (see [TimDS Cloud](#timds-cloud)). Ordinary upgrades
keep plumbing current and leave the parent's structure alone, while
maintaining the layout's stock stylesheet links.
`timds sever` confirms before removing the parent baseline. See
[offshoots](docs/offshoots.md) for local Git parents, stock declarations,
lineage readers and the hosted catalog boundary.

## Contract-driven video

A client can opt its Design System into the TimDS video runtime:

```bash
npm run timds -- video init
npm run timds -- video doctor
```

The opt-in creates `video/contract.json`, `video/assets.json`, and
`video/productions/`, and declares their paths in `timds.json`. The template
contract names a logo file, so a fresh scaffold also writes a neutral starter
logo at that path when nothing is there yet; replace it with the client's logo
before publication. A logo already at that path is never overwritten. The client
Design System owns every brand, content, compliance, media-selection, and
publishing decision in those records. `@dtconcepts/timds` owns the shared
schemas, validation, voiceover orchestration, natural-speed footage runtime,
Remotion compositions, programmatic producer/compiler, render commands,
packaging, provenance, and managed `timds-create-video` skill. A client that
serves an automated Video Lab can add a `producer` block to its video contract;
that block owns role labels, structure, CTA templates, and asset-key
vocabulary. Its optional `producer.authoring` block selects published TimDS
page/block ids for the shared and format-specific writing brief. Consumers ask
`createVideoAuthoringContract()` for the exact prompt, JSON Schema, constraints,
and Design System provenance, compile with `@dtconcepts/timds/video/producer`,
and render with `@dtconcepts/timds/video/remotion`. This keeps client writing
direction in the client system while TimDS owns the generic model boundary.
Remote clients import `VideoAuthoringContractSchema`,
`VideoFootageCatalogSchema`, and `VideoCompiledProductionSchema` from
`@dtconcepts/timds/video/transport`. The producer validates its emitted responses
with those same schemas. They preserve additive fields, normalize legacy
single-prefix footage catalogs, and read authoring versions 1 and 2 and saved
compilations that predate runtime identity. Compose application metadata with
`.and()` or application policies with `.refine()`; do not recreate TimDS's
response shapes. The transport uses the `zod/v3` compatibility API, so Zod 3
hosts can include the shared validators in their own schemas.
Hosts using a different Zod version can use the corresponding
`safeParseVideoAuthoringContract`, `safeParseVideoFootageCatalog`, and
`safeParseVideoCompiledProduction` functions; their declared result types do
not depend on Zod's type hierarchy. Reading another
supported producer release does not select a rendering runtime: compilation
and finalization must still use the same client-pinned runtime.
The compiler rejects over-limit summaries and engagement questions; it never
truncates model copy into a fragment to make it fit.

The engine, the producer, and `timds video check` share one set of production
rules from `@dtconcepts/timds/video/footage`: consecutive footage picks must
come from different footage families (offset, mirrored, and vertical
derivatives are one family; intro and outro cards break the sequence), a chain
must cover its scene at natural speed with the last clip holding at least two
seconds, a still (`kind: "image"`) is held under the same push-in as a clip, and
a scene headline must be a complete thought — a dangling article, conjunction,
or possessive fails the check. A client snapshot imports that module rather
than copying it, so a toolkit fix reaches the client's frames without a reset.

Fresh systems use shared TimDS components directly. Select `standard` or
`compact` with `video/boards.json` `layoutPreset`; a kind may select its own
`layoutPreset`. Compiler validation and rendering consume the same executable
geometry and fit limits. Cards, steps, and flow in vertical layouts and over
footage allow at most three items; larger horizontal full-frame boards retain
their catalog budgets. Drafting schemas use the safe intersection before footage
is selected. Brand tokens, fonts, logos, copy, assets, compliance, and publishing
policy stay in the Design System. Prefer configuration and typed partial visual
overrides for deliberate exceptions.

The Remotion export includes a complete default component set. A client Design
System can fork those exact installed defaults into one complete, editable
source module:

```bash
npm run timds -- video components init
```

The command writes `video/remotion.tsx` and declares it as `video.components`
in `timds.json`. It is a one-time snapshot: normal TimDS upgrades never modify
the file, so the client begins source-equivalent to the selected defaults and
then evolves independently. Running the command again is refused; `--force`
is an explicit destructive reset to the currently installed defaults.

A Design System may instead hand-author a partial
`VideoProjectComponentOverrides` object at the declared path. TimDS passes the
module to the same `createVideoProjectRoot()`, `createSingleVideoProjectRoot()`,
or `registerVideoProject()` APIs available to integrated renderers. `Video`,
`Scene`, `Graphic`, `Intro`, `Outro`, `Cover`,
`HorizontalCover`, and `VerticalCover` are independently replaceable; omitted
components continue to use TimDS defaults, and format-specific covers take
precedence over the shared `Cover` override. This keeps rendering mechanics in
TimDS while allowing a reviewed client Design System to own its visual
compositions.

Graphic scenes, chapters and static files, the board catalog, brand colors and fonts, brand files every render host can reach, and the video lab are described in [docs/video.md](docs/video.md).

## Upgrade a client repository

An operator selects an approved release. In an npm repository,
`upgrade --version` resolves it once, keeps the manifest on `0.1.x`, updates
the lockfile, runs `npm ci`, and synchronizes managed files with that selected
CLI. Use an exact release in place of `0.1.x` when one has been approved:

```bash
npm run timds -- upgrade --version 0.1.x --root . --json
npm run timds -- defaults
npm run timds -- defaults --apply
npm run timds -- doctor
npm run timds -- check
```

`upgrade` removes the legacy `.timds/cli` tree when present, synchronizes
the managed skills (the editing and video procedures and the four designer
skills), and re-syncs the starter of a starter-based system (see "The
starter stays current through upgrade"); one below the starter floor is
refused before anything is written. It refuses locally modified managed files
unless `--force` is explicitly supplied (that flag never extends to starter
files). In `toolkit` plumbing mode, sync restores stock plumbing automatically;
in `recorded` mode, explicit replacement names files with
`starter sync --force <path>`. Upgrade preserves `timds.json`, authored source
outside the recorded starter boundary, framework configuration and authored
documentation. The explicit contract-layout migration splits eligible legacy
token and media aggregates into groups without changing their values;
existing group files remain authored. Validation rebuilds the generated
artifact. Binary repositories use `timds-cli upgrade --version EXACT_VERSION`;
see [binary installation](docs/binary-installation.md).

`upgrade --json` and its error codes, one dependency selection, runtime ownership, component consolidation, consumer and runtime compatibility, dependency PR automation, shared publishing defaults and `--auto-release` are described in [docs/upgrade.md](docs/upgrade.md).

## Toolkit development and release

```bash
npm test
npm run pack:check
```

To release the latest `master` from GitHub, open
[Actions → Publish TimDS package and executables](https://github.com/sticktrk/timds-toolkit/actions/workflows/release.yml),
click **Run workflow**, leave the branch set to **master**, and click **Run workflow**
again. No version input is needed: the workflow checks out the latest `master`,
runs the checks above, bumps the patch version in `package.json` and the lockfile,
pushes the release commit and matching tag, creates a GitHub Release with generated
notes, and publishes to npm. After npm publishes successfully, `binary.yml`
builds and verifies the native macOS arm64 and Linux x64 executables, including
signing and notarizing the macOS build. The release workflow uploads the
executables to the public download host and attaches them with their
`SHA256SUMS` to the GitHub Release. The `dry_run`
input only exchanges the workflow's OIDC token with npm and prints the
answer, with no release and no publish. Release runs are serialized. If
`master` changes during validation, the push fails without publishing a stale
release; start a new run against the updated branch.

The workflow uses the built-in GitHub token to create the release and the existing
npm trusted publisher for `release.yml` to publish. The binary build requires
the six Apple signing secrets (`TIMDS_MACOS_CERTIFICATE_BASE64`,
`TIMDS_MACOS_CERTIFICATE_PASSWORD`, `TIMDS_CODESIGN_IDENTITY`,
`TIMDS_NOTARY_APPLE_ID`, `TIMDS_NOTARY_TEAM_ID`, `TIMDS_NOTARY_PASSWORD`; see
[signing](docs/binary-packaging.md)). The upload to the public download host requires the
`TIMDS_DOWNLOAD_ENDPOINT`, `TIMDS_DOWNLOAD_ACCESS_KEY_ID` and `TIMDS_DOWNLOAD_SECRET_ACCESS_KEY`
secrets ([download host](docs/binary-hosting.md)). If publishing or a binary job
fails after the release was created, use **Re-run failed jobs** to continue the
same release. On a manual release, **Run workflow** or **Re-run all jobs**
creates another patch release.

You can also cut a release locally from a clean, synced `master`:

```bash
npm run release              # bump the current patch version
npm run release -- 0.2.0     # release an explicit version
npm run release -- --dry-run # run every check, change nothing
```

The script runs the checks above, bumps `package.json`, tags, pushes, and opens
the GitHub Release. Publishing to npm is left to
`.github/workflows/release.yml`, which authenticates through the trusted
publisher. Never run `npm publish` by hand: it beats CI to the registry and
leaves that run failing on a version conflict.

Release tags must match `package.json` as `v<version>`. The npm package is public.
Original toolkit code is licensed under the Apache License 2.0; see
[LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party dependencies retain their
respective licenses. Previously published versions retain the license
distributed with that version; `0.1.471` was published with MIT metadata.

Automation that provisions a system can pass immutable identity explicitly:

```sh
npm run timds -- init --standalone --root ./new-system --name "Client Design System" --system-id "client/unique-id" --description "Shared standards" --json
```

`--json` returns the initialization result with the manifest, layout, exact toolkit package version, created paths, and validation artifact. Existing contracts retain their identity; conflicting explicit inputs are rejected.

The read-only
[`@dtconcepts/timds/release-metadata` package export](docs/release-metadata.md)
gives hosts and build tools preparing toolkit upgrades deterministic resource
metadata and exact managed-file bytes from the installed npm package. Starter
seed templates, rendered hosted skills, and upgrade-managed files have
separate policies and hashes. The `@dtconcepts/timds/merge` export is
deprecated and will be removed in a later release; see the public toolkit
boundary in [AGENTS.md](AGENTS.md).

## TimDS Cloud

TimDS Cloud is the optional hosted layer on top of the toolkit. The toolkit
calls the host's public API (`@dtconcepts/timds/hosted`, session API version
1) and nothing else; it ships no server. Everything above keeps working
without it. The full command reference is
[docs/timds-cloud.md](docs/timds-cloud.md).

**Sign in.** `timds auth login` (also `timds login`) selects `--portal-url`
first, then the nearest session's recorded host (or the workspace's hosted
`provider.url` outside a session), then
`TIMDS_PORTAL_URL`, the saved selected login, or `https://timds.com`. It uses OAuth with PKCE on a host
that advertises it and the portal's device login otherwise (`--oauth`,
`--device`, `--no-browser`); a TimDS host serves OAuth only, and `--device`
is for the legacy portal only. Credentials stay outside the repository in the
owner-only TimDS credentials file; `TIMDS_ACCESS_TOKEN` is the
non-interactive alternative. `timds auth status` and `timds auth logout`
select the same host.

**Hosted sessions.** A `provider` of `{ "kind": "hosted", "url": "..." }` in
`timds.json` selects the host API instead of Git. Humans direct the work and
use `login`, `status` and `history`, or Studio; agents write with
`start`, `join`, `pull`, `update`, `submit`, `claim`, `active-work`,
`whoami`, `systems`, `principals`, `draft create|list|close` and
`sessions close`. `publish` and `rollback` are for whoever holds the
publisher's right on the system, a person or an agent:

```sh
npx --yes @dtconcepts/timds@latest auth login --portal-url https://YOUR-HOST
npx --yes @dtconcepts/timds@latest start example/core --root ./core
cd core
npm ci
npx --yes @dtconcepts/timds@latest dev
# After editing:
npx --yes @dtconcepts/timds@latest check
npx --yes @dtconcepts/timds@latest submit --note "Describe the change" --json
```

**System agents.** A hosted design system can have several agents, each with
a private log. `timds agent list|create|delete|rename` manages them, and
`timds agent status|snapshot|log|note|answer|charter|pause|resume|redact` reads
one agent's log and writes the owner's entries, the same as Studio's Agent
tab. `--agent KEY` names the agent; without it a command acts on the system's
only agent and stops, listing the keys, when the system has several.
For a retry, pass the same `--agent KEY`, `--event-id UUID` and content
to the same system and host. The agent records the event once. Host
administrators can use `timds agent settings` to read or change the soul,
model and wake bounds for every system agent. The model also applies to
designer Requests, toolkit repairs and follower updates.

**System event stream.** A hosted design system also has one private stream
of events from outside: mail and web posts from other tools.
`timds stream senders|add|remove` manages who can send, and
`timds stream log` reads what arrived. `add` prints a sender's web address
once, and that address is the credential. The same administrators use these
commands. Agents on one system can also write to each other: the agent that
writes chooses whether its message wakes the other agent or waits for that
agent's next wake. These messages show in `timds stream log` too, from the
source `agent` with the type `agent.<from>.<to>`.

Hosted session agents follow the per-system hosted skill and use `@latest`.
If a workspace enforces a binary selection, use that exact verified executable;
never rewrite the installation record to bypass it. Use `npm install` instead
of `npm ci` when the fetched source has no lockfile.

`timds skills install --portal-url https://YOUR-HOST --system-id example/core`
adds the per-system hosted skill (`timds-<system>`, rendered from
`skills/timds-hosted-design-system/`) beside the designer skills. `timds init
--standalone --provider hosted --portal-url https://YOUR-HOST` scaffolds local
source configured for a host; it does not create or register a system there.
Hosted creation through `systems create` is not an implemented command.
The `live` block in `timds.json` opts a system into native
hot module replacement in hosted live previews.

**Publish.** In a hosted workspace, `timds publish` publishes the latest
submission (or `--submission`) after rechecking current main and the
publisher grant, and requires confirmation (`--yes`; `--dry-run` reports
conflicts and checks without publishing); `timds rollback VERSION` also
requires a publisher and confirmation. Hosted `publish` prints the
publication id once the host accepts it; `--no-wait` returns then instead
of waiting, and `timds publication show PUBLICATION_ID` reads that
publication's state later without changing anything. A TimDS host publishes submissions
only: a session's submitted change, from Studio or with `timds publish`
against the host. In a Git checkout, `timds publish` builds and checks,
pushes `artifact.publishRef`, and asks the legacy portal to promote that
exact build with an operator token; that path applies to the legacy portal
only, and a TimDS host has no such route. `extract --publish` uploads
the derived layer and consumer bundle through the legacy portal's artifact
upload route, so it is for the legacy portal only as well: a TimDS host does
not serve that route and publishes the derived layer itself.

**Hosted sites.** `timds status` gives the live site preview address and
`timds diagnostics` reads its dev output when the preview fails. Use
`timds site show --wait` to follow a requested commit, or
`timds publish --wait-site` to track the published commit inline.
The submission Preview excludes the site. See the hosted site command
reference for deployment history and administrator retries.
[Hosted site commands](docs/timds-cloud.md#hosted-site-previews-and-deployments)

**Media.** `timds assets publish` uploads staged `media-local/` files to the
host's public storage (Git `submit` does this first); `assets pull KEY`
restores one and `assets backfill-metadata` measures older catalog entries
from their public URLs. Uploads go to the open hosted
session's host, else `--portal-url`, `TIMDS_PORTAL_URL`, `timds.json`
`media.portalUrl`, or the saved login; the retired `https://timds.com` portal
that older scaffolds recorded there is skipped. `extract --publish` selects
its portal the same way outside a session, is for the legacy portal only,
and refuses in a hosted session, whose host publishes the derived layer.

**Consumers.** `timds consumer register` and `timds consumer updates` enrol a
product for hosted pin updates and read their receipts; `timds consumer
notes` reads and resolves designer notes left on a preview;
`timds consumer preview --publish` and the stock preview workflow (off until
`TIMDS_PREVIEWS_ENABLED` is `true`) upload previews to the portal;
`timds consumer init --draft-preview` and `timds consumer update --draft
NAME` preview an unpublished draft. Published pins fetch from
`https://design-systems.timds.com/<systemId>/artifact` unless `url` overrides
it; a system published by a TimDS host needs `url` set to its public root,
since without it sync assumes a different host layout and fails.

**Hosted MCP.** `timds mcp` started in an empty workspace with
`TIMDS_PORTAL_URL` set serves the hosted editing tools, and `timds mcp read
--draft NAME --system-id ID --portal-url URL` serves a draft's derived layer.
`consumer init` registers the host's `timds-design-system-read` HTTP MCP
server in `.mcp.json` when a host has been selected. Its client authorizes at that host. For an
existing portal connector, run `consumer init --portal-url HOST` and authorize
your own client again. An ordinary toolkit upgrade keeps the legacy endpoint
until the owner selects the replacement host.

Running and administering a host is documented in the host repository, not
here; see [docs/hosted-operations-moved.md](docs/hosted-operations-moved.md).
