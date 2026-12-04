# Changelog

## Unreleased

- A brand kit now offers its website as two installable themes. The viewer
  build of a `brand-kit` system writes `downloads/<name>-shopify-theme.zip`
  (Online Store 2.0: JSON templates, section groups, theme settings) and
  `downloads/<name>-wordpress-theme.zip` (a block theme on `theme.json`
  version 3), both generated from the kit's own tokens, copy and media, and
  the new `{{themes}}` placeholder renders the "Download your website theme"
  block, which the kit's Use landing shows directly under its hero. The build
  lists the downloads that fit the artifact limits.
  `timds themes [--root PATH] [--out DIR]` writes both full archives for any
  system, and `@dtconcepts/timds/themes` exports the generators. The zips are
  byte-identical for identical input. See `docs/themes.md`.
- The composer page says what it is before asking for anything: a new
  heading and lede, a three-step strip, a "Brand assistant" header on the
  chat, and one worked example (labelled Example, in the chat and on the
  stage) that leaves when the visitor sends a message or picks another
  format. The Use landing and the composer carry a fixed "Generate your brand
  asset" bar that leads to the composer and steps aside while its input is on
  screen. Stock `use/index.html`, `use/compose.html`, `compose.js` and
  `viewer.css` changed; their previous versions are listed in
  `legacyStarterFileHashes` so starter sync still recognizes them.
- `timds agent note|answer|charter|pause|resume` writes print the event id
  they send (on standard error with `--json`) and take `--event-id UUID`.
  Retrying the same content with that id against the same agent returns its
  recorded event. `timds agent rename KEY --name NAME`
  renames an agent, `timds agent snapshot [--out DIR]` prints or saves the
  files the agent last kept for itself, and `timds agent status` shows the
  last wake, failures, snapshot and the agent's principal id when the host
  reports them. `timds agent settings` reads and, with `--soul-file`,
  `--soul-stdin`, `--model`, `--wake-min` or `--wake-max`, changes the
  host-wide agent settings for host administrators; it shows nothing else of
  the host's settings and stops when they changed in the meantime.
- Behaviour change for a design system with more than one agent: the
  per-agent `timds agent` commands (`status`, `snapshot`, `log`, `note`,
  `answer`, `charter`, `pause`, `resume`, `redact`) no longer default
  `--agent` to `main`. Without `--agent` they read the system's agents
  first: with exactly one they act on it, whatever its key; with several
  they stop before sending anything and list each agent's key and name; with
  none they say to create one. A system with one agent behaves as before,
  at the cost of one extra read when `--agent` is omitted; one whose only
  agent is not `main` now works without `--agent`.
- The hosted skill and the hosted documents now describe a TimDS host as it
  behaves: no session expires and a claim lapses after 24 hours, anyone the
  design system authorizes can join an open session, sign-in in a remote
  shell forwards the loopback port (device login is for the legacy portal
  only), only a session's owner or a publisher can close it, and publishing
  through the portal is marked as legacy. Help for `timds agent log`,
  `timds stream log` and `timds consumer scaffold emdash` now says what
  `--limit` and `--content-profile` do. Released entries since `0.1.491` have
  their version headings.
- The hosted skill no longer tells agents that publishing is for people. Its
  "Submit and publish" section describes `timds publish` and
  `timds rollback` as ordinary steps for whoever holds the publisher's right,
  a person or an agent: publish when taking the change live is part of the
  work and `timds check` passes, otherwise stop after `timds submit`. The
  "Never" list no longer names them. `design-ship`, the editing skill's
  Cloud reference, the scaffolded `AGENTS.md` and `README.md`, the README and
  `docs/timds-cloud.md` say the same. The hosted skill uses the reviewed
  submission ID through publication. To undo a broken release,
  `rollback --expected-current-version-id UUID` checks that the release
  is still live when the host changes the public pointer.
- Hosted `timds publish` prints the publication id and a check command as
  soon as the host accepts the publication, before it waits (on standard
  error with `--json`). `timds publish --yes --no-wait` returns at that point
  without polling. `timds publication show PUBLICATION_ID [--portal-url URL]
  [--json]` reads a publication's status, stage, version, error and public
  root without writing or retrying anything. The hosted skill tells an agent
  that should not wait to use the two, and not to rerun `timds publish` as a
  check.

## 0.1.512

- `timds agent list|create|delete` manages a hosted design system's agents
  (several per system), and `timds agent status|log|note|answer|charter|pause|resume|redact`
  reads and writes one agent's private log, chosen with `--agent KEY`
  (default `main`), for host administrators on a host with the system agent
  enabled.
- `timds stream senders|add|remove|log` manages the senders of a hosted design
  system's private event stream (mail and web posts from other tools) and
  reads it, for the same administrators.
- On a host where a system's agents can write to each other, `timds stream log`
  shows those messages (source `agent`, type `agent.<from>.<to>`) and
  `timds agent log` shows each as a `post` entry of the agent that wrote it.
  The writing agent chooses whether a message wakes the other agent or waits
  for its next wake. No command changed.

## 0.1.511

- Consumer setup now selects its host with `consumer init --portal-url HOST` or
  `TIMDS_PORTAL_URL` on first installation. The managed `.mcp.json` HTTP
  connector uses `/api/timds/mcp`. Run init with the explicit host to migrate
  a legacy `/api/timds/mcp/read` connector.
- Consumer previews now use `pull_request_target` for same-repository pull
  requests. Set `TIMDS_PREVIEWS_ENABLED=true`, match the `TIMDS_PORTAL_URL`
  repository variable to the installed HTTPS origin and restrict the
  `timds-pipeline` environment to the default branch. Move
  `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` (or the legacy
  `TIMDS_ACCESS_TOKEN`) into that environment. `TIMDS_CONSUMER_ID` selects
  a follower and `TIMDS_ACCESS_MODE=protected-api` selects direct Access
  authentication for installations that protect the API routes.
- Designer changes use `consumer check --designer --base REF`. A fresh runner
  verifies a proposed patch against the default branch's design surface before
  pushing. Preview builds run in Docker. Designer requests can continue from
  full comment feedback when host reads fail. Requests containing only note IDs require verified feedback.

- EmDash workspace template 11 preserves explicit contact-form consent, reuses
  existing Google and Meta browser tags, and lets the site own shared consent updates.
- Name the page that changed wherever a preview address is printed, and name the local preview first. `check`, the stock dev server, `preview` and the hosted `start`, `join`, `pull`, `update`, `status` and `claim` print a `Preview:` line for each website design page, concept or guidance page the workspace changed, on the local preview while one is running for that workspace and answers; the session's hosted copy follows as `Hosted copy`, labelled as showing only what the last update sent, and replaces the bare `Live:` line. `submit` prints the frozen Preview at the changed pages. `--json` on those hosted commands adds `preview`. A session remembers the paths it has sent as `touched` in its local `.timds/session.json`. The hosted, start, ship and edit skills and the scaffolded agent guide now give the designer the local address of the changed page, and present `claim`, `active-work` and `update` as steps for a shared session: a session started alone goes from edit to check to submit.
- Show each system's concept or design-system stage in `timds systems` when the host supplies it.

## 0.1.510

- Add brand concepts as authored proposals under `src/concepts/`. Both starters seed a sample and the viewer, Markdown mirrors, `concepts.json` and MCP tools expose the directions independently of the system's tokens. Existing systems can adopt the section with `timds concepts init` or import an authored folder with `timds concepts add`. The concept tools are among the `@dtconcepts/timds/read-tools` definitions, so a host serving that export reads concepts too.

- Export `@dtconcepts/timds/read-tools` for Worker and other HTTP hosts.
  `designSystemReadTools({ z, resolveSystem, listSystems, hooks })` returns
  the consumer read tools and resources as definitions with handlers, from a
  module that imports no Node builtin and no MCP SDK. Pass the server's Zod
  instance, and `hooks.drafts: false` for a published-only reader.
  `resolveSystem` receives the derived documents each read needs as a second
  argument, so a host can fetch only those. `list_media` reports
  `truncated` when the host's catalog was itself cut short. The Node and
  stdio servers register the same definitions, and `timds mcp read` is
  unchanged.
- Seed both website designs with a contact form for name, email, optional
  phone and message. New EmDash workspace sites connect a marked form posting
  to `/contact` to the receipt-backed handler and show pending, success and
  retry messages. A Design System's static reference shows a marked contact
  form disabled under a preview note the form can word with
  `data-timds-contact-preview`, so a system that already marked its form sees
  its built design pages change after upgrading. Existing designs keep their
  contact page; add `data-timds-contact` to opt one in.

## 0.1.509

- Add the blog posting template. A Design System keeps the layout of its
  articles in `src/posting/blog.json`: the named blocks in page order, each
  block's element and fixed heading, and what each block is for. The designer
  owns the layout and a publishing engine owns the content: it asks its
  writer for content only and builds the HTML from the file, with no class.
  Every system's file has the same structure and
  the structure only grows (`schemaVersion` stays `1`; only `schemaVersion`,
  `template` and each block's `id` are required; unknown keys are ignored;
  nothing is renamed). `{{posting:preview}}` renders the blocks as a sample
  article body with the system's own styles and `{{posting:blocks}}` their
  spec table; both starters seed the stock five-block template and show it on
  Web → Components. The consumer bundle carries the file whenever the system
  keeps one, without a `bundle.include` pattern, so a publishing engine and a
  website read what a release published. `check` refuses a file a reader
  could not use and warns about a block no bundled stylesheet styles, a key it
  does not know, and a template nothing publishes (no bundle, or an `exclude`
  pattern that leaves it out).
  `@dtconcepts/timds/posting` exports the reader. An existing system has no
  template until it adds the file; its Components page is authored source and
  is not changed by an upgrade. See `docs/posting-template.md`.

## 0.1.508

- Lay out question-and-answer articles on EmDash sites (template 9). The
  article route shows the Short answer card in place of the summary line
  under the title; the summary stays the meta description and the line on
  cards. Article HTML policy version 2 accepts `aside`. The starter and
  brand-kit stylesheets style the body blocks an article names by id inside
  `.prose`: `#answer-box` (a bordered note, for a collection without
  `short_answer`), `#detailed-answer`, `#clock-to-watch` (a highlighted
  deadline note), `#cta` and `#disclaimer`, and both article designs show
  them. `system.css`, the designs and an installed site's files are authored
  source: no upgrade or starter sync writes them, so an existing system adds
  the styles and an existing site takes the route, policy and docs changes
  by hand.

## 0.1.507

- Show a hosted system's release label on its stock pages when `timds.json`
  declares no version. The viewer builds each sentence holding `{{version}}`
  (the app bar's `v{{version}}` chip, the Use card's glyph, the Install
  page's "This copy is ..." and the Compose note) as an empty, hidden version
  slot, on the element itself when the sentence is all it holds and on a
  `<span>` otherwise, and adds one inline script to the pages that have
  slots. The script makes one same-origin `HEAD` of the page (a `GET` when
  `HEAD` is refused), accepts an `X-TimDS-Version` header only when it is a
  dated label (`YYYY.MM.DD-N`) or `MAJOR.MINOR.PATCH`, and fills every slot
  as text; with no valid label (`dev`, a static host, a failed request) the
  slots stay hidden, so no bare "v" or "This copy is ." shows. Nothing built
  carries a label or date, so an unversioned build is byte-identical from
  one build to the next, and a versioned system's pages are unchanged. The
  change is in the package renderer only: existing starter and brand-kit
  systems, including customized layouts and seed-only kit pages, get it on
  `upgrade` with no starter step and no change to any stock file.
  `{{version}}` in a tag, a comment, `<title>`, `<script>`, `<style>` or
  `<textarea>` still renders empty.

## 0.1.506

- Add hosted site deployment reads, commit-specific waits and administrator
  retries (#180). Hosted publish reports site deployment separately, and
  session status and diagnostics help find and troubleshoot the live site preview.

## 0.1.504

- Add fresh EmDash template 7: an explicit nine-field HTML content profile,
  validated exact-source rendering with Portable Text fallback, site-owned
  article regions with duplicate answer/guide suppression, guide/video metadata,
  structured data and a designed native 410 response. Permit sixteen sections
  with 144 field definitions. Tracking contract 2 adds per-site webhook
  configuration, attributed phone/email leads, durable acknowledged delivery
  and recovery commands. Leads survive incomplete webhook setup, and temporary
  credential gaps pause delivery until configuration recovers. These are
  fresh-site contracts; ordinary upgrades
  leave installed sites and their database schemas unchanged.

- Let EmDash contact forms post from any site page, including shared sidebars and dynamically inserted dialogs. Honor submitter overrides and rebase the contact action in mounted previews.

- Add opt-in workspace-site contact forms with durable Resend and Meta CAPI delivery, Meta Pixel, GA4 and Google Ads with configurable consent enforcement, and hosted site credential commands (#174).

## 0.1.503

- Align CLI help, installed skills, MCP guides, scaffold instructions and published Use pages with the current command and file-ownership contracts. Document automation output, workspace-site checks and section synchronization, correct starter and consumer boundaries, and make nested `-h` safe without a workspace. Record shipped fragment hashes so ordinary starter sync can deliver the guidance updates.

## 0.1.502

- Add article sections with nested prefixes in one Design System for the first hosted-site release. Keep collection schemas immutable, preserve authored preview references and localized topic metadata, reject conflicting static/native routes, and retain validated development routes across invalid saves. Single-segment addresses remain supported; multi-system routing is deferred.

## 0.1.501

- Let a fresh brand kit take an EmDash site at once. `init --starter brand-kit` now seeds a website design, `src/designs/website/`, with the ordinary starter's routes and states (home, about, contact and its sent state, privacy, terms, 404, the article list and its empty state, an article, a topic) written in the kit's own elements (`eyebrow`, `card`, `badge`, `element-rule`, `link`) with placeholder copy, in place of the empty `src/designs/.gitkeep`. The kit's `src/styles/system.css` gains the article classes the EmDash templates use (`article-list`, `article-card`, `article-meta`, `topic-list`, `prose` with every element a CMS body emits, `table-scroll`) and `site-footer__links`, in kit tokens only and with an ink named on every ground; page headings without a class (`.hero h1`, `.section h2`) now follow the display weight, tracking and case slots as `.headline` does. `timds consumer scaffold emdash --workspace` on a fresh kit therefore builds its pages and lists no article route under "No port yet". The design and the stylesheet are seed-only: no `starter sync`, `upgrade` or `feed` writes them into an existing kit, the starter record does not list them, and the starter level is unchanged. `.timds/stock.json` cannot name a design, so a structure shoot still omits `src/designs/`; an existing kit or a child adds the classes to its own stylesheet (or its parent's declared one) and authors or copies a design by hand.

- `timds designs init` no longer refuses when `src/designs/` exists but holds no design (empty, or only a placeholder such as the `.gitkeep` earlier brand kits hold); it writes the sample design without `--force`, keeps the files already there, and still refuses once a design is present.
- Keep a hosted session on the host it was started on. Inside a session folder the CLI now selects the host recorded in `.timds/session.json` before `timds.json` `provider.url`. That manifest field is source content stamped when the system was created, so a system created before its host moved origin named the old address in every session folder, and every command failed with "Session belongs to a different TimDS host" unless `TIMDS_PORTAL_URL` was set. `--portal-url` and `TIMDS_PORTAL_URL` still come first and are still refused when they name another host than the session's; outside a session `timds.json` selects as before.

## 0.1.499

- Put a system's own EmDash site inside its Design System's workspace, with no pin (#160). `timds consumer scaffold emdash --workspace [--root PATH] [--skip-install]`, run in a Design System workspace, writes a complete site for Cloudflare Workers into `site/` of the system (`design-system/site/` when embedded): the shared template set with `templates/emdash/site-workspace/` over it, a private `package.json` with the exact versions `templates/emdash/site.json` lists and a shipped `package-lock.json`, `astro.config.mjs`, `wrangler.jsonc`, the layout and pages, `.gitignore`, `.env.example`, `AGENTS.md`, `DESIGN_SYSTEM.md` and a workspace handover, then `npm ci` in `site/`. It runs no generator and asks nothing, so one release writes the same bytes for the same workspace. It refuses, before the first write, a folder outside a Design System workspace, a `site/` that is not empty, a system with no website design, a conflicting consumer skill folder, and the other modes' flags (`--existing`, `--design-system`, `--stylesheet`, `--portal-url`, `--layout`, `--site-url`, a `--platform` other than `cloudflare`); a failed write rolls back. The site is its own package and declares no toolkit. Its manifest, `site/timds.consumer.json`, has a third form, `designSystem: { "workspace": true, "systemId" }`, with no `path`, `version` or `url`: the system is the nearest folder above that holds `timds.json`. A consumer manifest is found at or above the starting folder, never below, so the workspace root stays a plain Design System. In the site `consumer check` needs no bundle record, `sync` does nothing, and `update`, `migrate`, `register`, `updates`, `init`, `upgrade` and `installation adopt --binary` refuse and say where to run instead; with `--base`, a change outside the site has status `system`. The site's integration builds every page of the system's website design that is not an article, topic or list route from the design file, renders the article routes inside the design's layout, and serves the system's `src/styles`, `src/scripts`, `src/assets` and the compiled `/tokens.css` from source, so a design or token edit reaches the site on the next request in development and on the next build; the scaffold lists each article route whose classes the system does not declare as having no port yet. `/tokens.css` compiles `{group.name}` references to `var(--group-name)` as the starter build does, a page's default state may be named `about.default.html`, and static files are copied under their names on disk. A form in the design that posts renders disabled, with a line saying it is not connected yet, until the site has a handler for its address (a module under `site/src/forms/` that exports `POST`, such as `src/forms/contact.ts` for `/contact`); a POST to a design page with no handler answers 405, so no submission is dropped. A handler counts only when the module really exports `POST` (read with the site's own parser, so a comment that mentions it does not) and is called by middleware before Astro picks a page, so a site page at the same address never takes the POST, and root-relative URL attributes are rebased under `/site` whether quoted or not. `consumer check` in a workspace site also checks the other way: a color or `font-family` literal equal to exactly one document-scope token is rewritten to `var(--token)` (`--no-fix` reports it instead), and a literal with no token, an ambiguous one, a site override of a system token, or a class no system stylesheet declares fails the check until the style is added to the system in the same change; `--json` carries `workspaceCheck`. The check indexes what the site loads, from source: the stylesheets the website design named in the site's `astro.config.mjs` links, the compiled tokens when it links `/tokens.css`, and the system stylesheets a site file imports, never `bundle.include`, an unlinked stylesheet or `dist/`, and never as a rewrite target a token from a stylesheet loaded under a `media` or `@import` condition; `--require-token` answers from the same set. It parses each tag's attributes whole before rewriting a `style`, treats `<textarea>` and `<title>` bodies as text and `{…}` expressions as JavaScript, and skips the git-ignore lookup outside a Git work tree. The stock `timds dev` serves the system at `/` and the site at `/site/` on one port, starting the site with `TIMDS_SITE_BASE` and `TIMDS_SITE_PORT`, seeding its sample content, and proxying EmDash's and Vite's root routes to it; the EmDash admin is at `/_emdash/admin/` on that port. A system that already builds pages under `/site` keeps them: the dev server does not start the site and says to run it on its own. `consumer preview` in a workspace site rebuilds the system with its declared build on every run, so a paired design carries the current styles. The system's `build`, `check`, `--require-clean-dist`, `extract`, `doctor` and `upgrade` give the same results with and without `site/` and never write into it, the bundle walk skips it, the MCP edit tools edit its source and protect its package, records, output, state and secrets, `submit` carries it and needs no Unreleased note for a change confined to it (an embedded system's `submit` stages the two root consumer skills only when the site's record lists them and the repository root is not itself a consumer), and `shoot` never copies it, nor the unedited consumer skills and `AGENTS.md` section its scaffold wrote (edited ones are kept and reported as `siteGuidance`). The stock merge workflow still cuts a system release for a site-only merge. `npm run worker` in `site/` bundles an uploadable Worker with no credentials; `wrangler.jsonc` names the `DB`, `MEDIA` and `SESSION` bindings with no resource name or id and no site URL (the origin is `EMDASH_SITE_URL` at run time), and `src/worker.ts`, shared with `--existing`, also runs scheduled work on `POST /_scheduled` with `Authorization: Bearer <SCHEDULED_TASKS_SECRET>`, answering 404 otherwise. `site/.timds/emdash.json` records `mode: "workspace"`, a sha256 per template file written, and the consumer skills and `AGENTS.md` section added beside the system's guidance, which stay outside the managed set: `upgrade` neither writes nor reports them. Both consumer skills render a workspace form. `package.json` gains `emdashTemplate` (`version` and a `history` of changes) beside `hostContract`, equal to the template set's version. No real deploy, provisioning or `emdash migrate` was run.

- Ship the pages every site needs in the starter's sample website design (#158). A fresh `init` now holds designs for About, Privacy, Terms and 404 beside Home and Contact, and the article designs a CMS-backed site renders entries into: the article list with its empty state, an article, and a topic, with a second journey, "Reading an article". The article and topic sit at the fixed sample routes `/articles/example-article` and `/topics/example-topic`, since a design is one file per route; a site that seeds an entry at each slug pairs the route with its design in a preview. An article's body is one `.prose` wrapper of plain elements (headings, paragraphs, links, lists, quotes, code, figures and tables), so rendered rich text needs no class per element; a table sits in a `.table-scroll` wrapper and stays a table. The new classes live in the site layout block of `src/styles/system.css` on the starter's own tokens, so `designs init` still appends the block to a system that kept them. Buttons in a hero now keep their spacing when they wrap at phone width. Existing systems are not changed: the sample is written by `init` and `designs init` only.

- Build, then withdraw, an existing-site mode for the EmDash scaffold (#158). `timds consumer scaffold emdash --existing` refuses and writes nothing in this release: a Design System's own site lives in its workspace (`--workspace`, #160), which installs the same template set. The rest of this entry describes what the mode's function does; no command reaches it. In an Astro site that already has `timds.consumer.json`, it installs the shared EmDash template set from `templates/emdash/site/` and `site-<platform>/` at the same paths (the article and topic routes, the serializer, the seed, `src/live.config.ts`, `docs/content-api.md` and `docs/emdash-handover.md`), with the layout import, the site origin and the site name filled in. It adds the dependencies `templates/emdash/site.json` lists that the site does not declare (a declared one is kept and reported beside the template's version) and `emdash.seed` to `package.json`, and the article routes, their `preview.designs` pairs for the designs the pinned system has, the `/_emdash/**` discovery exclusion and the seed route as `preview.ready` to the app's preview, and records `{ "template", "platform" }` in `.timds/emdash.json`, which `upgrade` and `consumer init` never touch. Every refusal comes before the first write: no manifest, an invalid one, no `package.json` or no `astro`, several apps and none at the root, a missing layout, every path that already exists, listed at once, since the mode never overwrites a file or edits an existing page, and a site page at a route a template page takes by Astro's file routing (`src/pages/articles.astro` beside `articles/index.astro`, `[id]` beside `[slug]`); an existing dynamic or catch-all page the article routes now outrank is named in the closing list. A failed write removes what the run created and restores `package.json` and the manifest. The `astro.config`, `wrangler.jsonc` and `.gitignore` changes are printed with their snippets, not made. `--existing` refuses `--design-system`, `--stylesheet` and `--portal-url`, and the fresh scaffold refuses `--layout`; the fresh scaffold is otherwise unchanged.
- Fill the brand kit landing's format cards from the kit's slots (#161). Each of the 24 cards on `templates/brand-kit/src/pages/use/index.html` now shows a small preview of its format built from the shared canvas pieces: the mark (logo when filled, else `copy.name`), a headline cycled across `copy.headlines.0`–`2` along each rail, and a `copy.ctas` button, on the Accent or Bold ground for social, ads, the email header and the deck, and on Minimal for the one-message email, print and the print event pieces; the leaderboard, mobile banner and signature banner show only the mark and `copy.ctas.0`. The cards keep their links, `?format=` values, titles and `{{canvas:ID}}` proportions, and the preview is `aria-hidden`. The stock `src/styles/viewer.css` gains the sizing rules (`.asset-card__thumb--canvas`, `.asset-card__preview`, `.asset-card__preview--banner`): the frame fits the format inside the thumb, type follows the frame, and headlines clamp at three lines. The ordinary starter's landing keeps its blank shapes. Kit pages are seed-only, so an existing kit gets the new cards only when its parent's landing is updated and republished.

## 0.1.498

- Keep the front view out of the app bar. When `src/site.json` `home` names a view, that view's own page is the front page the brand link already leads to, so the row no longer lists the view a second time. On every page of that view the brand link stands in for its tab: the build writes `aria-current="page"` on the layout's `<a class="appbar__brand">`, wherever the layout places it, and it reads in the accent (`.appbar__brand[aria-current]` in the stock `src/styles/viewer.css`). The view's other pages keep their side navigation and stay listed in the overview's, so a system that chooses its own front page should link them from it, as the stock landing links Compose and Install; in the stock starter and brand kit the Use tab leaves the row while Compose stays one click away through "Start making". A system without `home` renders as before.

## 0.1.497

- Keep every starter-based Design System on the current starter, not just the current toolkit (#154). This release is the starter floor: systems from before it are regenerated from the current starter, not carried forward. The viewer, build, check and dev logic live in the package as `@dtconcepts/timds/viewer` (`src/viewer.mjs`, functions that take the design-system root); `scripts/build.mjs`, `check.mjs` and `dev.mjs` are stubs that call it, resolving the installed package in npm mode, the executable's package in binary mode, and the running CLI's renderer (`TIMDS_VIEWER_MODULE`, set for workspace commands) on a fresh scaffold before the first install. No renderer is copied. `timds.json` `workspace.after.build` declares a system's extra build steps as argv arrays, run in order from the root after every stock build (`build`, `dev`, and the build `check` runs); a non-zero exit fails the build. `.timds/starter.json` records the starter `level` and the steps `declined`; this release is level 1, floor 1, with no steps, and `init` records level 1. Numbered steps above the floor are declared as data from a closed vocabulary (`remove-file`, `set-site-field`, `set-page-field`; requirements `stock-file`, `authored-page`, `page-field`) and applied by one interpreter (`src/starter-steps.mjs`); `upgrade` and `starter sync` never apply a visible step that has something to change, and `timds starter migrate [--accept ID...] [--decline ID...] [--json]` decides one. A starter-based system with no record, or a record without `level`, is below the floor: `upgrade` (including `--version`), `starter sync`, `starter migrate`, `feed` (child or parent) and `shoot` (parent) refuse it with `below_floor` before writing anything, while `check` and `doctor` warn. `timds starter status [--json]`, the `starter` section of `doctor --json` and the upgrade report carry the level, current level, floor, `belowFloor`, pending and declined steps and conflicts; `check` also warns when a view is labelled like the viewer's own Designs link. `feed` carries no code: it no longer writes plumbing or the child's starter record and no longer takes `--force`; a plumbing path the parent declares as stock is reported as `skipped` ("toolkit plumbing ... not fed") and never recorded as a stock hash. Every below-floor refusal runs a read-only preflight before the workspace is loaded, so it leaves the tree untouched even when committed aggregates are stale, and the paths starter steps may remove are part of the starter boundary (clean-tree guard, rollback, upgrade write boundary). `describeToolkitRelease().starterSteps` publishes `{ level, floor, steps }`, and `package.json` declares `"hostContract": 2`. Removed with the floor: the copied renderer (`scripts/viewer.mjs`, `scripts/brand-kit.mjs`), adopting a system without a record through `starter sync`, the stock catalog history under `templates/starter-history/`, every earlier entry in `legacyStarterFileHashes`, and the changelog link the sync added to an older layout's version chip. The upgrade report's `starter.adopted` is gone and its former `starter.current` file list is `starter.currentFiles`; `designs init` no longer rewrites scripts.

- Deprecate the `@dtconcepts/timds/merge` export (`src/merge.mjs`). It is server logic that TimDS hosts now carry themselves, nothing in the toolkit imports it, and it will be removed in a later release; it still works unchanged in this release. `@dtconcepts/timds/release-metadata` remains supported. `AGENTS.md` states the public toolkit boundary: the toolkit may call the host's public API (`src/hosted.mjs`) but carries no server logic, server data model beyond that API, or Studio and operations documentation.

## 0.1.495

- Serve the `timds-cli` executables from a public download host, `https://downloads.timds.com/timds-cli/v<version>/`, instead of this repository's GitHub Releases, so a binary system keeps installing them if the repository is private. The stock Design System, standalone, consumer and consumer-update workflows and the install guide download from there (`BINARY_DOWNLOAD_BASE` in `src/binary-installation.mjs`; a test fails on any other address). The release workflow uploads each release with `scripts/binary-host.mjs` after verifying it, never replaces a released file, reads every file back from the public URL, and publishes to npm only after that succeeds. `node scripts/binary-host.mjs mirror --all` copies earlier releases. A binary system takes the new address in its unmodified managed workflows on its next `upgrade --version`. Setup: `docs/binary-hosting.md`.

## 0.1.493

- Preserve Landing layout and promoted page actions in structure offshoots. Allow source-backed media catalog entries with an exact local path to omit a public URL, so captured inline marks reach native pages and the derived brand kit.

- Brand kit parents own their pages. The kit's pages are seed-only: `init --starter brand-kit` writes them once and no later `starter sync` or `upgrade` refreshes, records, guards or reports them, so a kit's starter record lists plumbing only. `.timds/parent.json` gains `files`, the SHA-256 of every file the parent's `.timds/stock.json` declared at the shot release, in both modes; `feed` refreshes each declared file while the child's copy is unmodified, creates a newly declared one and un-plans its catalog page, keeps a changed or removed copy as a graft (reported as shading only when the parent's bytes moved), and adopts the hashes from the baseline release for a child shot before them. `feed --source-file EXPORT [--baseline-file EXPORT] --json` reads a materialised source export and runs in a session workspace under `TIMDS_HOSTED_RUNNER=1`, printing one JSON report. A `--json` failure names its refusal in `error.code`: `dirty_worktree`, `check_failed`, `not_offshoot`, `parent_mismatch`, `baseline_required` or `feed_failed`. Shoot omits the hashes when the child's inherited toolkit pin predates this release, and feed refuses such a child until it is upgraded.

- Bring the brand-kit starter up to the current Use flow: fresh kits select `home: "use"` for Landing at `/`, a promoted Compose page at `/use/compose/` with all 24 formats across seven catalog groups, and corrected Install and example links. The kit preserves its overview at `/overview/`, its slot-based content and its empty Designs directory. Foundation and channel pages now lead with visual previews and fold technical tables and slot evidence into Spec drawers. Starter sync advances unchanged page layout and promotion fields, while preserving authored content and home routing. Fresh-scaffold, repeated-sync and browser rendering checks cover the kit.

## 0.1.492

- Fix twelve defects an audit of the instruction surfaces turned up in the code and templates. The stock dependency-upgrade workflow no longer rejects every upgrade PR on a starter-adopted system: its allowlist is read from the selected release (`isUpgradeWritePath` and `upgradeWriteBoundary` in core: the dependency selection, the managed boundary including the designer skills and the Claude skills link, the starter sync of either starter kind, the contract-group migration, and the rebuilt artifact) instead of a hand copy that predated the recurring sync. The stock consumer update workflow accepts dated Design System versions (`YYYY.MM.DD-N`, beside the legacy `MAJOR.MINOR.PATCH`) and moves a binary consumer's published pin with the exact verified `timds-cli` its installation record selects, instead of `npm ci`; the binary consumer install accepts every exact release the record may select, not only the `0.1.x` line. Hosted `active-work`, `principals`, `draft create|list|close` and `rollback` run before a workspace exists fall back to the saved login the way `whoami` and `systems` do. A consumer check always allows `.agents/skills/timds-update-design-system/`, derived from the consumer skill names beside `timds-consume-design-system`. A binary scaffold's `AGENTS.md` says `timds-cli upgrade --version EXACT_VERSION` (the placeholders are filled before the binary rendering), and its `media-local/README.md` is rendered for the executable too. The consume skill's "Designs to match" line reads the designs under the manifest's `designSystem.path`, relative to the app's folder, instead of a fixed `../design-system/`. `video lab --serve` passes `--python` and `--voice` to every render it starts. `timds video --help` prints the video help. The MCP editing guide lists the `.timds/stock.json` paths from the contract module (`STOCK_RECORD_PATH_KINDS`, `src/copy.json` included), and the refusal names the same list. The skill name lists have one source (`src/skill-names.mjs`), re-exported from core and `skills install`. A video contract's `brand.logo` and `brand.fontFiles[].path` accept `{ "mediaKey": "..." }` the way `brand.audio.bed` does: validation keeps the record, `video check` reports an unpublished key by field, and staging copies the published media under the brand root.

- Bring the scaffolded Design System docs, the EmDash site docs, the README, the contributor notes and the module headers up to the toolkit: the composer is the promoted page, `canvas.css` and `viewer.css` are plumbing starter sync replaces, `tokens/` and `media/` groups are the authored files, the merge-release and publish flows are standalone-only while an embedded system commits its `dist/`, the consumer pin is described with the published pin first, every viewer placeholder and derived file is listed, and the stock workflow headers say dated versions. `init` now renders `media-local/README.md` with the other docs, with a `__MEDIA_LOCAL__` placeholder for the staging path, so its example works in the embedded layout and in binary mode. This changelog is sectioned by release from 0.1.470 on.

## 0.1.491

- Make the starter scaffold the canonical structure for a Design System. Real client systems are now a source of ideas rather than a reference the starter mirrors: the golden-system drift script (`npm run golden-drift`) and the mirroring rules in `AGENTS.md` are gone, and the contributor guidance keeps only the rules that still apply when borrowing from any client system (structure, never content; no client names). Nothing changes in a scaffolded or adopted system.

- Lighten CI for pull requests. The validate job (tests, pack check, starter history) still runs on every pull request and master push, but the native executables and the shared upgrade proof run only when the change touches what they prove: binary scripts and modules or the lockfile for the executables; video, templates, skills, the starter and brand-kit modules, or the core module for the upgrade proof. A manual run does everything, and releases build and verify the executables in `release.yml` as before. A newer push to a pull request cancels that pull request's running checks.

- Show the brand before its code on the starter's pages. Each block on Components, Color, Typography, Spacing & shape, and the Digital, Social, and Print overviews now leads with its live preview and its rule in words, and folds the class names, token tables, markup, and catalog or stylesheet pointers into a closed `<details class="spec-drawer">` labelled "Spec" under it; the viewer stylesheet styles the drawer without script. Color gets a swatch grid, Typography a type-scale specimen, and Spacing a scale of bars, each a figure with its token table in the drawer. Repository paths leave the page prose; the overview no longer names the format catalog file. The derived layer is unchanged in substance: `extract` still harvests the drawer's tables, code, and notes, and now skips a `<summary>` label so it never appears as prose. The scaffolded `AGENTS.md` documents the drawer as part of a block.

## 0.1.490

- Make the front of every starter-based system a portal onto the system, with the composer one step behind it. The Use view's own page (`use`, "Start", declared `"layout": "landing"` in `src/site.json`, which the viewer renders without the side navigation and the previous/next links) is the landing: a hero on the ink with three finished pieces floating beside it at their catalog proportions and the counts of formats and views, rails of asset cards by type (social, digital, print) that open the composer on that format, the kit behind them (color, typography, spacing, components), how a piece is made in three steps, every other way in, and a closing call to action. Rows rise into view as they are scrolled to; on a desktop a rail is a plain grid that never scrolls on its own, a phone shows it sideways, and the app bar's call to action stays pinned while the views scroll. Nothing on it names a client, and its links to the client's own pages use the new `{{nearest:ID}}` placeholder (the page's address, or the view's first authored page, else the overview, while it is planned), so the page builds on a system, or a structure offshoot, that has not authored them yet. The composer moves to `use/compose` ("Make something with {{name}}", the promoted "Start making" in the app bar) and offers every format in `src/formats.json` as a preset, one tab per group, through the new `{{presets:GROUP}}` placeholder; `src/scripts/compose.js` opens on `?format=ID` when a card links there and states print sizes in inches. `{{count:formats|views|pages|designs}}` states a count a page would otherwise go stale on. Starter sync manages the new `src/pages/use/compose.html` beside the other Use pages, so an adopted system takes the portal and the composer on its next upgrade while those fragments are unmodified; a structure offshoot whose `.timds/stock.json` keeps the Use pages names all three, since the landing links the composer and Install by `{{page:ID}}`.

## 0.1.489

- Starter sync recognizes every stock version a release shipped of each managed file, not only the hash its record names. A system whose record moved past its files, such as one where a hosted repair reverted the page writes and kept the newer record, had its Use and Install pages still at an earlier release's stock bytes reported as its own page and never refreshed, so its Use page never gained the composer; the next upgrade now brings them to stock. Older stock viewers and viewer stylesheets are recognized the same way. `node scripts/check-starter-history.mjs` walks the release tags and fails when a shipped version is missing from the table, and CI runs it.

## 0.1.488

- Starter sync holds the stock pages (the Digital, Social and Print overviews and the Use pages) back while `scripts/viewer.mjs` or `scripts/build.mjs` is customized and kept, reporting each as `skipped` with a note naming the renderer, instead of writing a page the kept renderer cannot build and rolling the whole upgrade back on its own check. A hosted upgrade of such a system now lands its dependency, skill and record changes; `timds starter sync --force scripts/viewer.mjs` brings the pages in afterwards.

- Upgrade adopts contract groups (`tokens/`, `media/`, `.timds/contract-layout.json`) only when the migrated groups validate; a legacy `tokens.json` whose token value names a plain custom property, such as `var(--theme-body, var(--text))`, keeps the aggregate layout and the upgrade reports why under `contractMigration.reason` instead of failing its own check.

## 0.1.487

- Make a stock brand kit read like the ordinary starter: the foundation samples are the starter's own (serif display, sans body, a tinted canvas under white surfaces, the starter's card radius), the kit stylesheet no longer darkens the app bar and page navigation under a dark system preference while the content stays light, and consecutive slot placeholders render as one table with one header row instead of a header before every slot.

- Keep the starter viewer readable on a system whose values arrived out of order: the chrome's page title, h2 and lede are kept in order by the viewer stylesheet while an ordered scale passes through unchanged, and text set on the accent reads `color.accent-ink` when the system declares it. `check` now warns when the accent is nearly the text color, when it falls below 3:1 on the background, or when the fixed type scale puts a smaller step above a larger one; the tokens themselves are never rewritten.

## 0.1.486

- Preserve existing home routes during starter sync so customized installation guidance keeps working through upgrades. Keep the brand-name fallback visible when only the hidden logo variant is filled, including existing kits through shared canvas plumbing, and cover both regressions with upgrade and browser checks.

## 0.1.485

- Add the slot-driven `brand-kit` starter for reusable website-to-kit parents: nine channel views, 24 formats in four treatments, an empty Designs directory, and a public typed slot contract shared with the viewer. Copy and local media placeholders report stock fallbacks, show explicit evidence labels, and render safely on light or inverted palettes. Starter selection and sync retain each kind's catalogs and authored boundaries; structure offshoots keep the composer and explicitly declared copy data. The shared Use composer, authoring guidance, contract tests and rendering checks ship together.

## 0.1.484

- Preserve the parent's toolkit baseline when creating a structure offshoot, accept stock parents without a lockfile and additive source-export metadata, protect Git revision parsing, and keep no-op feed reports accurate. Reuse decoded source bytes and shared path/cleanliness rules, identify malformed published lineage by its URL, and type the full parent record separately from public lineage.

- Keep offshoot starter sync and upgrades available while catalogs or authored overview fragments have uncommitted edits, since those files are outside their write boundary. Protect case aliases of the parent record in hosted sessions and MCP editing.

- Harden offshoot review findings: accept custom-renderer parent catalogs, maintain layout plumbing links, disable automatic install lifecycle scripts unless explicitly requested, make local source selection unambiguous, use lowercase child IDs and batched Git exports, reuse ancestry per workspace operation, check feed cleanliness before prompts, and expose the complete CLI flags.

- Add local offshoot creation with `shoot`, parent catalog updates with `feed`, and confirmed detachment with `sever`. Validate parent and designer-declared stock records, preserve authored grafts with rollback on failed checks, and expose lineage in derived readers and publication provenance. Local creation uses the npm distribution; binary selection remains an explicit adoption after creation.

## 0.1.483

- Register consumer followers and validate approved pin updates, and align consumer receipt labels with the host contract (pull requests #118 and #119).

## 0.1.482

- Website designs gain journeys: the pages a visitor moves through in order, declared in `design.json` as `journeys: [{ id, title, summary?, steps: [{ title, summary?, screens: [{ page, state?, label?, note? }], branches? }] }]`. `readDesignCatalog` validates every reference (a `page` must be a route the design has, a `state` one of that route's states, ids unique, at least one step with one screen) and refuses a design route under `/journeys/`, which is reserved. Each journey is built as a storyboard at `/designs/<design>/journeys/<id>/`: one section per step with its screens as the live page states in lazy same-origin frames at phone width (390px scaled to 0.62), numbered through the journey, branch screens in a second row marked "or", a link over each frame to the full page, and a caption with the label (the page title plus the state name when none is declared), the note, and the route and state; the `/designs/` directory lists each design's journeys as cards above its route table. `designs.json` carries every journey with its screens resolved to routes, states, and urls in visitor order (`journeyCount` beside the other counts, and in `index.json`), `list_designs` returns them so a consumer agent ports screens in that order, and `describe_system` counts them. Journeys are the expected way to add multi-step pages: the designer skills, the editing skill, the hosted skill, the MCP edit guide, the scaffolded `AGENTS.md`, and the sample design (which now declares one) say so; `check` warns, without failing, when a design has several pages or a route with states that no journey shows; the handoff brief lists the journeys that changed; and the consumer update skill has the developer port a journey's screens in its order and express every state it shows.

## 0.1.481

- Add `--json` to `timds upgrade` and `timds doctor` so a host job can read their results without parsing prose. `upgrade --json` prints one object on stdout (progress goes to stderr): the previous and selected toolkit versions, whether a `--version` selection ran, the managed files written and release automation files updated, the starter sync (files written, current, and customized, the catalog views, pages, and formats merged, and which customized files `starter sync --force` may replace), the publishing defaults available, the designs setup state, and the check the upgrade ran; a selection returns the selected release's own `upgrade --json` document and the checks that ran. A customized starter file is kept and listed under `starter.customized` with the result still a success; a refused or failed upgrade exits non-zero and still prints `{ "ok": false, "error": { "code", "message" } }`, with a code a host job can branch on (`managed_file_conflict`, `dirty_worktree`, `unsupported_requirement`, `install_failed`, `dependency_check_failed`, `check_failed`, `upgrade_failed`) and the step a selection stopped at. `doctor --json` prints the report's facts: roots, system id, name and version, toolkit selected and running (binary or npm), starter record state, media assets, designs, video, consumer, branch, brand kit, and bundle. The prose output is unchanged without the flag.

- Make how to use a published system obvious. The starter's Use view gains an Install page, listed first so the view opens on it: a chooser by job, then four numbered steps with copyable snippets filled with the system's own published address and id in a browser. One address (`llms.txt` or `llms-full.txt`) for a one-off; the `timds-design-system-read` MCP entry for Claude Code, Codex, Cursor, Gemini CLI, VS Code, any stdio client, or a host's HTTP `/mcp`, on tabs; `consumer init` for a product; `skills install` for changing the system; and what each way does on a new release. A page in `src/site.json` may now carry `"promote"`, a label the viewer links as a call to action in the app bar of every page; the starter promotes Install as "Use this system". The overview opens with a "Use this system" band: the paste-one-address line and three ways in. The viewer now appends one script to every page (fills of `data-root`, `data-origin` and `data-system-id`, tabs from `data-tabs`, copy buttons on `pre[data-copy]`), and its stylesheet gains the call to action, the start band, step numbers, tabs and copy strips. The starter sync owns the new fragment the way it owns the Use page.

## 0.1.480

- Add `timds systems` (and the `timds_systems` MCP tool): list every hosted Design System the signed-in person can see, with its id and name, for the selected or saved host. Give the hosted skill a "Switching" section: another session of the same system goes in a new folder beside the current one, and another system means `timds systems`, then `skills install` for that system. The edit skill names the command too.

- Keep installed skills current: the hosted skill has the agent rerun `timds skills install` for its host and system at the start of each conversation, and every hosted CLI command prints one line after its output when the nearest `.timds/skills.json` (this folder, its parents, then the global record) was written by an older release than the one running.

## 0.1.479

- Require Developer ID signing and Apple notarization for macOS releases, covering the launcher and every bundled native executable and library. Verify Apple's accepted code hashes before publishing, then check a quarantined download on a separate Mac runner. Pull request builds retain local ad-hoc signing.

## 0.1.478

- Ship the standalone `timds-cli` executable with exact binary workspace pins: explicit binary workspace mode, binary selections enforced across the hosted and consumer APIs, clean binary workflows, and a read-only migration preflight (pull request #112).

## 0.1.477

- Add `timds skills install`: copy the designer skills (the editing procedure, `design-start`, `design-media`, `design-ship`, `design-handoff`, and, with `--portal-url` and `--system-id`, the hosted skill rendered for that system) into `.agents/skills/`, `.claude/skills/` and `.cursor/skills/` of the current folder or, with `--global`, of the home folder. Digests in `.timds/skills.json` let a rerun at `@latest` refresh unmodified files and rerender recorded systems while keeping edits unless `--force`.

- Steer the edit skill's hosted sessions to the TimDS CLI only: `timds start`, `join`, `pull`, `update`, `submit`, `claim`, `active-work`, `whoami`, `principals`, `draft create|list|close` and `sessions close`, run as `npm run timds --` in a Design System repository and as `@dtconcepts/timds@latest` elsewhere. The join, claim, intent, conflict, draft and credential rules are unchanged.

## 0.1.476

- Add a dry-run check of npm trusted publishing to the release workflow (pull request #108).

## 0.1.475

- Point the package metadata at the `sticktrk/timds-toolkit` repository (pull request #107).

## 0.1.474

- Add the `timds-hosted-design-system` skill template under `skills/`, with its `agents/openai.yaml`: how an agent with a shell contributes to a hosted Design System through the CLI at `@latest`, from sign-in and `whoami` through starting, joining or drafting a session, claiming files, the `dev`/`check`/`pull`/`update --resolve` loop, and `submit`, and what it must never do unless the designer asks. It no longer mentions MCP, and the `__MCP_URL__` placeholder is gone; the remaining placeholders are `__SKILL_NAME__`, `__SYSTEM_NAME__`, `__SYSTEM_ID__`, `__HOST_ORIGIN__` and `__STUDIO_URL__`. A host serves it filled in.

## 0.1.473

- Add `timds whoami` and `timds principals` (and the matching MCP tools) so a caller can report its own principal id and an owner can find who to invite. Let `timds join` take a Studio invite link: it uses the link's host, signs in there when needed and attaches in a new session folder. Print the workspace and next steps after `join`, name a new `--root` when the destination is not empty, and tell editing agents to join a named open session instead of starting another.

- Make hosted setup reuse saved authentication and remember the login host for new workspaces. Show workspace-fetch progress and next steps, support Git-free hosted doctor checks and `dev --port`, and explain busy preview ports.

## 0.1.472

- Use the Apache License 2.0 for the toolkit and complete hosted publication waits reliably (pull request #104).

## 0.1.471

- Let `timds auth login` discover an independent host's OAuth authorization, use a public PKCE loopback client, and refresh origin-bound credentials. Keep the portal device flow, add explicit flow and headless controls, and select the workspace host consistently for login, status and logout.

## 0.1.470

- Validate and retain the optional native live-preview HMR contract, with exact restart paths and unchanged full-restart defaults. Preserve the authored declaration through checks, upgrades, and release preparation.

## 0.1.469

- Keep hosted MCP bootstrap in its requested empty or interrupted workspace, including inside another repository. Bind session tools to that workspace and prevent pre-bootstrap editing from reaching ancestor files.

## 0.1.468

- Recover hosted update and submission edge timeouts with bounded retries of the exact original payload. Preserve ordinary conflict handling and avoid retrying unrelated operations.

## 0.1.467

- Make release validation's local Git fixtures use independent object transfers and bounded cleanup, avoiding runner-specific local clone and background-maintenance races while retaining the full test gate.

## 0.1.466

- Let consumers explicitly require CSS tokens with repeatable `consumer check --require-token=--NAME` flags. Check actual published or local draft bundle definitions and aliases, report missing tokens as normal check failures, and keep the tracked production pin untouched.
- Return compact local hosted MCP receipts after snapshot transfer, preserving revisions and exact conflicts without duplicating image bytes beyond the stdio transport limit. The version-1 host HTTP snapshot contract is unchanged.

## 0.1.465

- Resolve local draft consumer bundles relative to the source artifact entry, so systems published under a nested directory integrate correctly without moving the production pin.

## 0.1.464

- Add hosted multiplayer agent tools for advisory claims, active work, invited members, shared sessions, and named drafts. Preserve intent notes, rich key conflicts, and bounded stale-session rebase retries across the CLI and MCP.
- Split authored token and media contracts into mergeable group maps on initialization and upgrade. Validate references and retain generated aggregate views and the existing consumer bundle contract.
- Add local consumer draft integration and draft read MCP sources without moving the published production pin. Add optional query-string or hostname token previews, plus human rollback and updated workflow guidance.

- Export a host-independent three-way file-tree merge with key resolutions and conflict receipts. Add workspace-free publication stamps and release callbacks while preserving the schema-1 digest and anonymous public-root verification.

Validation: `npm test` and `npm run pack:check` are required before release.
