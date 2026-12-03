# TimDS Cloud

The hosted layer of TimDS: sign-in, hosted editing sessions, Studio review,
publication, hosted media storage, consumer registration, notes, previews and
drafts, and hosted MCP. The toolkit reaches a host only through its public API
(`@dtconcepts/timds/hosted` and the clients beside it); running a host is
documented in the host repository. Everything in the main
[README](../README.md) works without a host.

## Getting started with a hosted system

Use the host URL supplied by your Studio installation. An agent signs in
once, then starts an editing workspace with the current hosted CLI:

```sh
npx --yes @dtconcepts/timds@latest auth login --portal-url https://YOUR-HOST --oauth
npx --yes @dtconcepts/timds@latest start example/core --root ./core
cd core
npm ci
npx --yes @dtconcepts/timds@latest doctor --json
npx --yes @dtconcepts/timds@latest dev
# After editing:
npx --yes @dtconcepts/timds@latest check
npx --yes @dtconcepts/timds@latest submit --note "Describe the change" --json
```

If the workspace has no lockfile, use `npm install` instead of `npm ci`.
Below, `timds` is shorthand for that hosted invocation. In a local/Git npm
client use its selected `npm run timds --` command. For binary mode use the
verified `timds-cli` release selected in `.timds/installation.json`; adopting
an npm source snapshot requires the explicit
[binary migration](binary-installation.md), and binary version changes are
never implicit. Designers direct the agent rather than running these steps.
Login reuses an existing credential (refreshing OAuth when needed); use
`--force` to authorize again or switch accounts. The last successful login
remembers the host outside your repository, so `start` needs no repeated portal
flag. An older credential file with exactly one signed-in portal also works;
multiple portals without a saved selection require `--portal-url` or
`TIMDS_PORTAL_URL`. Explicit flags and workspace configuration take precedence.
Hosted `doctor` checks the contract without requiring Git; `doctor --json`
prints the same facts as one JSON object. If the local dev
port is busy, use `timds dev --port 4322`; this supplies `PORT` to the workspace's
dev command. Frameworks that do not read `PORT` need their own port configuration.
For a static review, use `timds preview --port 4401`.

### Give your agent the skills

Designers work through Studio and an AI agent (Claude Code, Codex, Cursor,
Gemini CLI) that runs this CLI for them. Install the skills that teach the
agent the workflow once, in the folder the agent works from:

```sh
npx --yes @dtconcepts/timds@latest skills install --portal-url https://YOUR-HOST --system-id example/core
```

This writes the designer skills (`timds-edit-design-system`, `design-start`,
`design-media`, `design-ship`, `design-handoff`) and, for the named system,
the hosted skill (`timds-<system>`, rendered from
`skills/timds-hosted-design-system/` with the host, system and Studio link
filled in) into `.agents/skills/`, `.claude/skills/` and `.cursor/skills/`.
Then tell the agent what to change. Without `--portal-url` and
`--system-id` only the system-independent skills are installed.
A designer who works on several systems runs the command once per system:
the designer skills are shared and each system gets its own `timds-<system>`
skill, and `timds systems` lists the ids to use. Each row shows **Concept**
or **Design system**. Customer concepts become design systems when the approved
kit is published. To publish a finished kit from a manual session, use
`timds publish --kit-approval-id <UUID>` with the latest published customer approval.
Older hosts show **Stage unavailable**. Use
`timds systems --json` to read the host's `stage` field (`concept` or
`design-system`) across the whole list in one request.
Installed skills are files and do not update themselves, while the CLI
always runs at `@latest`: the hosted skill has the agent rerun the install at
the start of each conversation, and every hosted command prints one line
after its output when the nearest `.timds/skills.json` (this folder, its
parents, then the home folder) was written by an older release.
`--global` installs under the home folder instead; `--system-name` and
`--studio-url` override the names the skill shows. A folder that is a link
to another of the three is written once.

Every written file's digest is recorded in `.timds/skills.json` (with
`--global`, in `skills.json` beside the TimDS credentials file). Rerun the
same command at `@latest` to refresh: unmodified files are replaced, systems
installed earlier are rendered again without their flags, files a release no
longer ships are removed, and a file someone edited is kept and reported
unless `--force`. The command refuses to run in a Design System repository
or a consumer repository, whose skills `init`, `consumer init` and
`upgrade` manage, and in a hosted session workspace, where the files would
be submitted with the system.

Repository skills managed by `upgrade` have separate policies and hashes.

## Hosted design sessions

A `provider` setting in `timds.json` selects the workflow. `{ "kind": "local" }`
keeps authoring on disk; `{ "kind": "git" }` keeps the existing branch and pull
request submission; `{ "kind": "hosted", "url": "https://YOUR-HOST" }` uses the
host API. Existing manifests without a provider keep their git submission
behavior. Hosted commands without a configured or saved host fail with the
sign-in command and `--portal-url` remedy; they never fall back to git.

Humans direct work and use `login`, `status` and `history`. Agents write with
the CLI commands below, which the hosted skill (`timds skills install`)
teaches them. `publish` and `rollback` belong to whoever holds the publisher's
right on the system, a person or an agent; the hosted skill tells an agent
to publish when taking the change live is part of its work. The MCP tools `timds_start`,
`timds_pull`, `timds_submit`, `timds_update`, `timds_sessions_close`,
`timds_claim`, `timds_active_work`, `timds_join`, `timds_whoami`,
`timds_systems`, `timds_principals`, and `timds_draft_create|list|close` expose the same
operations for hosts and MCP clients, beside `timds_status`,
`timds_history`, and `timds_publish`.

`timds auth login` (also `timds login`) selects `--portal-url` first, then the
nearest workspace's host (its open session's, else `timds.json` `provider.url`),
then `TIMDS_PORTAL_URL`, then the
saved selected login, and finally `https://timds.com`. Status and logout
select the same host. When several saved logins have no selected host, supply
`--portal-url` to avoid that default.
A host advertising
`/.well-known/oauth-authorization-server` uses authorization code with PKCE S256
and a temporary `127.0.0.1` callback. The CLI registers a public client when the
host permits it; otherwise supply its registered `--client-id`. It requests the
host's advertised `timds:read`, `timds:write` and `offline_access` scopes for
`<host-origin>/api/timds`; publication still requires a publisher grant.

Interactive login opens the browser and always prints the authorization URL.
Use `--no-browser` to open that URL yourself on the same machine; a remote shell
needs loopback port forwarding. A TimDS host serves OAuth only and has no
device login: `--device` is for the legacy portal only.
`--oauth` requires OAuth discovery; `--device` explicitly keeps the portal flow.
Automatic fallback uses device login only when discovery is unavailable with
HTTP 404, 405 or 501. Invalid metadata or a failed OAuth request never switches
flows. OAuth requires HTTPS except for local loopback development hosts.
Use `--timeout-seconds N` for the OAuth wait (default 600, maximum 3600), or
Ctrl-C to cancel.

Credentials remain outside the repository in the owner-only TimDS credentials
file, keyed by host origin. OAuth refresh tokens rotate when saved access tokens
near expiry. Concurrent CLI and MCP processes serialize refresh, login and logout
with a credentials-file lock, reload after locking, and atomically replace the
file. A crashed owner's lock expires; waiting for a live owner is bounded.
No token, code verifier or refresh token is printed. `auth logout`
removes the local credential; it does not revoke the host-side authorization.
`--token` and `TIMDS_ACCESS_TOKEN` retain the existing explicit-token paths.
Hosted commands reload the credential before each request. After an HTTP 401,
they retry the exact serialized request once only if the locked OAuth refresh
or another process supplies a different access token; explicit tokens are not
refreshed. Other authentication or permission failures remain errors.

```sh
# Human controls
timds login --portal-url https://YOUR-HOST
timds status
timds history

# Publisher's right (a person or an agent)
timds publish --submission SUBMISSION_ID --dry-run
timds publish --submission SUBMISSION_ID --yes  # add --no-wait to return on acceptance
timds publication show PUBLICATION_ID
timds rollback 2026.12.01-1 --dry-run
timds rollback 2026.12.01-1 --yes

# Agent operations
timds draft create spring-refresh --from main --system-id example/core
timds start example/core --draft spring-refresh --on 'tokens/color*' --root ./session
timds active-work
timds claim --on 'tokens/color*' --note 'Warm the brand palette'
timds pull
timds submit --note 'Warm the brand palette'
timds update --resolve 'tokens/color.json#brand.value=theirs' --note 'Keep the director’s color'
timds sessions close
timds whoami
timds systems
timds principals
timds join SESSION --principal-id PRINCIPAL
timds join SESSION --root ./member-session
timds join "https://YOUR-HOST/studio/#source=SOURCE&view=studio&session=SESSION&join=1"
timds draft list
timds draft close spring-refresh

# System agents (host administrators today)
timds agent list --system-id example/core
timds agent create tokens --name 'Token keeper' --system-id example/core
timds agent rename tokens --name 'Token steward' --system-id example/core
timds agent status --agent tokens --system-id example/core
timds agent snapshot --out ./token-snapshot --agent tokens --system-id example/core
timds agent log --agent tokens --system-id example/core
timds agent note 'Review the button tokens this week' --agent tokens --system-id example/core --event-id 3f1c2a9e-5b7d-4e8f-9a0b-1c2d3e4f5a6b
timds agent answer 12 --file answer.md --agent tokens --system-id example/core
timds agent charter --file charter.md --agent tokens --system-id example/core
timds agent resume --agent tokens --system-id example/core
timds agent pause --reason 'Holiday freeze' --agent tokens --system-id example/core
timds agent redact 9 --yes --agent tokens --system-id example/core
timds agent delete tokens --yes --system-id example/core
timds agent settings
timds agent settings --soul-file soul.md --wake-min 1800

# System event stream (host administrators today)
timds stream senders --system-id example/core
timds stream add deploys --system-id example/core
timds stream add inbox --mail --system-id example/core
timds stream log --after 40 --limit 20 --system-id example/core
timds stream remove deploys --system-id example/core
```

Commands for a system’s agents resolve the host and system the way
`active-work` does. A system can have several
agents, each with its own private log. `list` prints each agent's key, name
and creation time. `create KEY --name NAME` adds one, and a new agent starts
paused. The host checks the key, the name and every text an owner writes, and
its refusals (a malformed key, a key in use or used before, too many agents,
a text that is too long) are shown as it gives them. `delete KEY` erases that
agent's log and its key cannot be used
again; it asks for confirmation on a terminal and otherwise needs `--yes`.
`rename KEY --name NAME` changes an agent's name; its key never changes.
Commands for one agent accept `--agent KEY`. If you omit it, the CLI reads the
system's agent list and selects its only agent. An empty list prompts you to
create an agent. With several agents, the CLI lists their keys and names and
asks you to choose one.

`status` shows the agent's name and key, who paused it, running or scheduled
wakes, and open asks with their sequence numbers. Hosts that offer the
extended status also report the last wake's outcome, its failure reason and
step, the consecutive failure count, when a retry is due, the snapshot's file
names and sizes, and the agent's principal id.

`snapshot` prints each saved file's name, size and text. `--out DIR` writes
the original text into `DIR`, creating the directory when there are files to
export. It checks the names and destinations before replacing any existing
regular files. A name must identify a single file, and each name must be
distinct on the destination filesystem. Directories and symbolic links at
file destinations stop the export. Other files in the directory are retained.
Use a fresh directory for an exact copy of the snapshot. On systems with POSIX
permissions the command creates private files and directories for the export.

`log` prints the whole timeline oldest
first, one event per block: it follows every page, so `--limit N` sets the
size of each page it reads, never how many events it prints, and `--after
SEQ` starts past an event. `note`, `answer`, `charter`, `pause` and
`resume` append an owner entry with a fresh `eventId`, or the one
`--event-id UUID` gives; text comes from the argument, `--file` or `--stdin`.
Each write prints its `Event id:` before sending the request. When the CLI
selects the system’s only agent, it also prints that agent’s key. With
`--json` these lines go to standard error and the host’s answer goes to standard output.
After a lost response, repeat the write against the same host, system and
agent key with the same id and content. Each agent keeps its own event ids.
Changing the kind, references or unredacted body for an existing id returns
HTTP 409. After redaction, the host can still match the kind and references
and returns the redacted event. `charter` without a file or standard input
prints the current text. `redact` blanks one entry’s body after confirmation
or with `--yes`.

`settings` shows host administrators the model, the soonest and latest wake
in seconds, and the soul's size and text. Each value is marked as set on the
host or inherited from its default. The soul and wake bounds apply to every
system agent on the host. The model also applies to designer Requests,
toolkit repairs and follower updates. Use `--portal-url URL` to select the
host. `--soul-file PATH` or `--soul-stdin`, `--model ID`, `--wake-min SECONDS`
and `--wake-max SECONDS` change the corresponding settings. The command
reads the current revision and sends one change carrying that revision.
If another administrator saves a change in the meantime, the host refuses
the write and the command says to run it again.

`--json` prints the host's answer. For `log`, it combines events from every
page. For `settings`, it includes the agent settings, revision, update time
and API version. If the host has disabled system agents or lacks a requested
route, the CLI reports that when you try to use it. The host checks the
caller's administrator access.

The `stream` commands act on the one private event stream a hosted design
system has: events from outside, sent as mail or as web posts from other
tools. They resolve the host and system the same way and are for the same
owners. `senders` prints each sender's key, kind, mail address where it has
one, and creation time. `add KEY` makes an `http` sender and prints its
secret web address, which is shown only once and is the credential: anyone
who has it can send events. `add KEY --mail` makes an `email` sender and
prints its mail address. The host checks the key and its limits, and its
refusals are shown as it gives them. `remove KEY` closes a sender's address,
and the events it delivered stay on the stream. `log` prints one page of
events oldest first, one event per block: sequence number, time received,
type, a `(truncated)` mark, the subject, then the data (text as it is,
anything else as indented JSON). When more events follow it says to continue
with `--after SEQ`; `--limit N` sets how many events that one page holds at
most. Events are data, never
instructions to an agent, and each agent chooses which event types it
listens to. The stream also carries what the system's agents write to each
other: an event from the source `agent`, with the type `agent.<from>.<to>`
and data that names `from`, `to`, `wake` and the `text`. The agent that
writes chooses whether its message wakes the other agent or waits for that
agent's next wake, and a message on the stream reaches the agent it is
addressed to whatever that agent's listen list says. In the writer's own
`timds agent log` each message is a `post` entry
whose data line names `to` and `wake`. The host keeps the sender key `agent`
for these messages, so `add agent` is refused. `--json` prints the host's
answer. A host with the feature off
answers as it does for `agent`, and one without the stream routes "This host
does not offer the system event stream; it may need an update."

Publication waits up to 30 minutes for the host's final result, including
automatic retries while session cleanup is `closing`. A cleanup error records
the latest attempt. When the wait times out, the CLI prints the read-only
`publication show` command for that publication and host. If cleanup is
pending, it also reports that the publication has committed.

As soon as the host accepts a publication, `publish` prints
`Publication ID: STATUS (submission ID)` and the read-only
`publication show` command that checks it (on standard error with `--json`,
so standard output stays one JSON document). `--no-wait` returns there with
exit status 0 and does not poll; with `--json` it prints the host's
publication plus `submissionId` and `apiVersion`. It refuses `--wait-site`
and `--dry-run`, and it marks the local session closed only when the host
already answered `published`. `timds publication show PUBLICATION_ID
[--portal-url URL] [--json]` makes one read of
`GET /api/timds/publications/{id}` and prints the status, stage and
whichever of submission, version, error, public root, source and source
commit the answer carries, plus the site follow command when it names both a
source and a commit. It needs no session folder, writes nothing, starts
nothing and retries nothing; it exits 0 whenever the read succeeds, whatever
the status. Running `publish` again is not a check: it repeats the preflight
and, after a failure, queues the publication again.

`start` requires an empty agent workspace and materializes plain files without
a `.git` directory. Interrupted starts retain their idempotency key under
`.timds/start.json`; retry the same command, or use its key in a fresh empty
workspace after a partial download. Credentials remain in the private TimDS
credential file or `TIMDS_ACCESS_TOKEN`, never source or session metadata.
`TIMDS_PORTAL_URL` selects a host before a session exists. Inside a session the
host recorded in `.timds/session.json` wins over `timds.json` `provider.url`,
which is source content and can name an origin the host has since left; a
flag or `TIMDS_PORTAL_URL` naming another host is refused.
With that host configured, `timds mcp --root PATH` keeps an empty, missing, or
interrupted destination at the exact requested path, even within another
repository. Start or join the session there before using editing tools; its
ancestor's files and session are outside that MCP workspace.

Hosted `update` and `submit` recover HTTP 502/524 timeouts and explicit session
operation-busy responses by resending the identical serialized change set, up
to six attempts within five minutes. This allows the host to return a completed
operation's receipt without duplicating its changes. CLI and MCP share this
behavior. Key conflicts, stale revisions, publication conflicts, and other
commands are not transport retries; they retain their normal resolution flow.

A session started alone needs no claim and no update: `submit` sends the
work. Claims and updates are for a shared session (a joined one, a draft, or
one with a second member), where `active-work` shows who is editing what,
`claim` says which paths are whose, and `update` sends work in progress to
the other members and to the session's hosted copy.

### Where the work is looked at

A preview address that opens the system's front page leaves a person hunting
for the page that changed, and a session's hosted copy shows only what the
last `update` or `submit` sent, never an unsent edit. The commands therefore
say where the work is:

- `start`, `join`, `pull`, `update`, `status` and `claim` print a `Preview:`
  line for each page this workspace changed, on the local preview, when
  `timds dev` (or `timds preview`) is running for the workspace and answers.
  The hosted copy follows as `Hosted copy, for someone on another machine`.
  With no local preview running they print `Local preview: not running` and
  how to start it (`start` and `join` leave that to their next-step lines),
  then the `Hosted copy` address of each changed page.
  `--json` carries the same as `preview`: `routes`, `more`, `local`,
  `hosted` (each `{ url, urls }` or null) and `preferred` (`"local"`,
  `"hosted"` or null).
- `check` prints the same `Preview:` lines once something specific changed or
  a local preview is running, in a hosted workspace or a Git checkout. The
  stock dev server and `preview` print them when they start.
- `submit` prints the frozen submission's `Preview:` address for each
  changed page, in place of the address of its front page; `--json` lists
  them as `preview.submission`.

A changed page is a website design's page or state (`/designs/<design>/…`;
the design's own page for its layout or `design.json`), a concept, or a
viewer page under `src/pages/`; up to five are listed and the rest counted.
In a session the changed paths are everything the workspace has sent plus
its unsent edits, kept as `touched` in the local `.timds/session.json` and
never sent to the host. In a Git checkout they are the working tree plus the
branch's commits since the default branch. With nothing specific changed the
addresses are the front page. A local preview is recognized by a record its
server writes under the user's temporary directory, trusted only while that
process is alive and its address answers with the record's token, so another
workspace's server on the same port is never named.

Claims are advisory: overlapping work is visible, never blocked. A claim
lapses 24 hours after it is written, whatever the state of its session.
`status` and `active-work` expose members, claims, submissions and live URLs. Any identity
the Design System authorizes may join an open session itself with `join`,
attaching to the same fork; no invitation is needed. An owner or publisher
can also add another principal with `join --principal-id`. `whoami` prints
the signed-in principal's id, name and type for the selected host, `systems` lists every
Design System that principal can see there with its id, so an agent can move
between systems, and `principals` lists the people and agents who can be
invited into the Design System's sessions.
`join` materializes the session into an empty `--root`, selects the host the
same way `start` does, and prints the workspace and next steps; it refuses a
folder that already has files or another session and names `--root
./NEW-FOLDER` as the fix. `join` also accepts a session's join link in place
of the session id (the host's MCP tool `get_session_link` returns one; Studio
has no join or invite control, and the link grants no access by itself):
the link's origin selects the host unless `--portal-url`
does, the CLI signs in to that host first when this machine has no credential
for it, and without `--root` the session lands in a new `./session-<first 8
characters of the id>` folder instead of the current one. A member sends work
to the shared session with `update` and freezes it for review with `submit`. Agent principals must supply the human
intent as `note` on every update and submission; history retains it and the
acting principal. No session expires: only an explicit close or a publication
ends one. A draft is a named session, and a session started with `--draft`
targets that draft; publishing its head uses the normal main
publication path.

Each change set carries `baseRevision` and `lastUpdateHash`. A stale shared
fork response preserves the agent’s changes and returns current files,
`stale:true`, and key conflicts. When the host returns `rebasedChanges`, the
client adopts the current baseline, reapplies that patch and retries once.
Further changes require another explicit call. Conflicts have
`{path,key?,base,mine,theirs}`. `update --resolve PATH` retains the local file;
`--resolve PATH#KEY=mine|theirs` resolves only that key. The host verifies
`mainRevision` so a resolution cannot silently overwrite newer work.

Hosted `submit` freezes a submission and preview; it does not open a pull
request. `publish` selects the latest submission unless `--submission` is
provided, rechecks current main and the publisher grant, and requires
confirmation (`--yes` for automation). `--dry-run` reports conflicts and
checks without publishing. `rollback VERSION` also requires a publisher
and confirmation. To undo a particular release, pass
`--expected-current-version-id UUID` using `result.publication.version_id`
from its publication receipt. The host checks that the release is still live
when it moves the public pointer. A newer release stops the rollback.
Humans can do all of this in Studio. Successful publication
closes the session. Set `TIMDS_PORTAL_URL` to start `timds mcp` in an empty
agent workspace; the tools share this CLI implementation.

### Native live preview updates

Hosted live previews restart the dev server on source changes by default.
A system whose dev server already watches and recompiles its authored inputs
can explicitly opt into native hot module replacement in `timds.json`:

```json
{
  "live": {
    "strategy": "hmr",
    "restartOn": ["astro.config.mjs", "scripts/contract-tokens.mjs"]
  }
}
```

`live` is a top-level preview contract, separate from the argv commands in
`workspace`. Missing or null `live` keeps the default full restart behavior.
The only supported strategy is `hmr`. `restartOn` is a required array of up to
100 exact paths relative to the Design System root; duplicates are removed.
Each path must be 1–500 characters with forward slashes, without absolute
paths, traversal, empty segments, control characters, colons, or glob syntax.
An empty array is allowed. Hosts still restart on manifest, dependency, and
framework configuration changes; declarations add paths such as custom
compiler scripts to that mandatory set. Paths are data, never shell commands.

The system must provide working watchers for token groups and other generated
inputs before opting in. For example, a compiler that runs only during Astro
configuration will not respond to later token edits; it needs a dev watcher
that regenerates the imported stylesheet. Hosts may support this optional
contract independently; the CLI's local `dev` command keeps running the
declared `workspace.dev` command. Checks and upgrades preserve the authored
manifest, and release preparation changes only its version.

## Hosted media upload

Stage a file with `assets add` as the [README](../README.md#large-public-images-video-audio-and-b-roll) describes. Sign in
to the system's TimDS host once, then upload changed staged files. In a
hosted session the upload goes to the session's host; elsewhere to
`--portal-url`, `TIMDS_PORTAL_URL`, `timds.json` `media.portalUrl` (skipping
the retired `https://timds.com` older scaffolds recorded), or the saved login:

```bash
npm run timds -- auth login
npm run timds -- assets publish
```

Git-provider `submit` also publishes staged media before it builds and opens
the pull request. Hosted `submit` sends the session change set and freezes a
submission; publish staged assets explicitly before submitting it. Only the
stable key, checksum, metadata, and public CDN URL enter the media catalog
(`media/*.json` with a generated `media.json` view on grouped systems).
Timed media is inspected with `ffprobe` during `assets add`, so
video and audio records also carry their measured duration; video records carry
dimensions, frame rate, and codec when available. The raw file and
`.timds/local-media.json` remain ignored.
Staging records the current catalog checksum locally. Publishing (including
`submit`) checks every staged entry before uploading and refuses replacements
if the catalog has changed since staging. Older staging entries without a
baseline may still publish new keys or match unchanged records, but cannot
replace existing records until deliberately restaged. To keep the published
asset, remove its stale entry from `.timds/local-media.json` or restore it with
`assets pull KEY --force`. Run `assets add FILE --key KEY` again only after
reviewing the intended replacement; do not restage an original over an
optimized derivative just to clear a conflict. Successful publication advances
the local baseline, so reverting `media.json` does not replay the old upload.
If storage returns an asset ID already registered under another logical key,
publication refuses that catalog write and preserves both keys. Use the
existing key instead of implicitly renaming it.

If an object transfer fails, the CLI reports the bounded storage response and
cancels the server upload lease before returning the error, so correcting the
problem and rerunning `assets publish` does not wait for a stale lock to expire.
`TIMDS_ACCESS_TOKEN` can be used for non-interactive CI or agent sessions.

Catalogs created before timed metadata was supported can be repaired in place
from their stable public URLs without re-uploading the objects:

```bash
npm run timds -- assets backfill-metadata
```

Both commands require `ffprobe` from FFmpeg on the workstation. Set
`FFPROBE_PATH` only when it is installed outside the normal command path.

To restore a published asset into a fresh local workspace:

```bash
npm run timds -- assets pull founder-interview
```

## Publish the portal release

This section applies to the legacy portal only. A TimDS host has no
`POST /api/timds/publish` route, no **Automatic updates** setting and no
`awaiting-operator` result: it publishes submissions. A session's submitted
change is published from Studio, or with `timds publish` against the host as
[Hosted design sessions](#hosted-design-sessions) describes. The rest of this
section is for systems still released through the portal.

After the source commit reaches the connected repository's source branch, an
operator can release its exact build:

```bash
npm run timds -- auth login
npm run timds -- publish
```

`publish` builds and checks, pushes `artifact.publishRef`, then calls
`POST /api/timds/publish` with the local version, source commit and content digest.
The ref push is refused unless the checkout commit is the remote default-branch
head, since the portal only promotes that commit and the push replaces the live ref.
The artifact ref must differ from the remote default branch; publication refuses
to push if that branch name cannot be resolved.
It needs an unbound operator CLI token; set `TIMDS_ACCESS_TOKEN` in CI. Client-bound
designer/website tokens and consumer read credentials cannot promote releases.
The command never changes the source version or enables automatic updates.

With **Automatic updates** on for the system, the response names its public root
and pinned release URLs. The command verifies the current root's
`.timds-artifact.json` before succeeding. With the setting off it succeeds with
an `awaiting-operator` candidate, prints the portal action and leaves the root
unchanged. Publishing an already live identical stamp is a successful no-op.
`--json` prints the result for automation; returned bundle URLs require the system
to supply a consumer bundle.

The local stamp lives at `.timds/cache/.timds-artifact.json`, outside `dist/`,
and is written only after the ref push succeeds. Its SHA-256 covers the normalized
publication snapshot (artifact file paths, byte counts and hashes, source assets,
documents, components, public manifest, media and authored tokens); build times
and repository IDs do not participate. Source contract files must be committed;
their bytes are hashed from the commit's blobs, so checkout line-ending or LFS
filters cannot change the digest, and every file in `dist/` is pushed even when a
Git ignore rule matches it.
A system whose `timds.json` declares no `version` publishes a stamp without
one (`{ schemaVersion, systemId, sourceCommit, contentDigest, lineage }`) and
sends no version: the host labels the release, and `publish` accepts whatever
label it reports while still matching the system, commit, digest and lineage.
The snapshot hashes such a manifest's version as `working`, as before.
Its stock pages show that label without a rebuild: the viewer builds the
sentences holding `{{version}}` as hidden slots, and each page reads the
`X-TimDS-Version` header of its own response once (a same-origin `HEAD`,
then `GET` if `HEAD` is refused) and fills them with a valid label.
Stale local stamps, mismatched remote candidates and unavailable public bytes
fail the command. After a successful ref push, retry promotion without changing
the build using `npm run timds -- publish --skip-build --skip-push`.

Managed standalone release workflows finish CDN extraction, push the exact
artifact, and then run that promotion command as their final publication step.
They require an operator `TIMDS_ACCESS_TOKEN`; a missing secret fails the run
before the version advances, and `upgrade` says so when it refreshes the workflow.
`extract --publish` remains the separate CDN upload operation. Adopt older stock
automation with `upgrade --auto-release`; ordinary upgrades refresh already
adopted stock files and refuse customized workflows unless replacement is forced.

## Consumers on a host

### Hosted follower updates

A product with a fixed published release pin can register with a TimDS host:

```sh
npm run timds -- consumer register --portal-url https://host.example.com
npm run timds -- consumer updates --portal-url https://host.example.com
npm run timds -- consumer updates 2026.10.27-2 --portal-url https://host.example.com --json
```

Registration requires `timds.consumer.json` at the Git repository root; a
manifest found only in a subdirectory is refused before contacting the host.
A site inside its Design System's workspace (`designSystem.workspace`) is
refused by `register` and `updates`: it follows its system in the same
change, so there is nothing for a host to follow.
It reads that manifest, resolves its system ID in the
signed-in host's catalogue, discovers the GitHub repository from `origin`, and
posts one source-scoped follower. It prints the signed GitHub App installation
link; complete that installation to activate updates. The existing TimDS
OAuth login supplies the credential, only to the selected host. GitHub App
keys and installation tokens stay on the host. The optional `--portal-url`
selects the host before `TIMDS_PORTAL_URL`, then the saved selected login.
When no saved host is unambiguous, provide `--portal-url`; the CLI does not
guess between accounts.

The default policy runs a hosted agent and opens a pull request for developer
review. `--delivery approve` asks a publisher in Studio to approve the
prepared change before delivery. `--notify` instead sends the repository
release notification for an existing Actions workflow. `--repository
OWNER/REPO` and `--base-branch REF` select those values explicitly. Hosted
runs require the product's pinned CLI to support
`consumer check --allow-pin-update LABEL`; update older product lockfiles
through their reviewed dependency workflow before enabling the hosted agent.

The registry's upper bound is the safe directory prefix of each app's design
surface, plus the pin manifest. The runtime also enforces the immutable base
manifest's complete globs and protected paths. A root glob such as `*.css`
has no safe prefix; provide explicit `--surface PATH` values instead of
silently widening it to the repository root. Registration never edits the
product manifest, dependency lock or workflow. The registration allows at most
100 distinct prefixes, including `timds.consumer.json`; the CLI checks this
bound before posting.

A stable registration UUID and its original request live under
`git rev-parse --git-common-dir` in `timds-consumers/`, outside the tracked
product. The first request is saved before transport; a lost response or
another invocation reuses it. The record contains no token or installation
secret. A later local pin move does not create another follower. Manage an
existing follower's state in Studio. A rerun must use the same update mode:
repeat `--notify` for a notification follower and omit it for a hosted one.
Changing mode in either direction, explicit delivery policy or a supplied
surface refuses rather than registering a duplicate.

`consumer updates` reads retained run receipts; add a label for the newest
attempt at that label, or `--consumer-id UUID` from another checkout. Receipt
labels follow the host contract: at most 100 characters, starting with a letter
or digit and continuing with letters, digits, `.`, `_`, `+` or `-`. Its JSON
is the same source-scoped receipt Studio and authenticated MCP read, including
rollback status, safe failure or skip reason, and the pull request URL. The
host never merges or deploys the product.

### Designer notes and CI previews

- `timds consumer notes [--app NAME] [--pull-request N] [--all] [--json]`
  follows the host’s continuation cursors and lists the notes a designer left on the pull request's preview on the host,
  grouped by page, with the element, its source `file:line` when the dev build
  stamps one, and the designer's words. `timds consumer notes resolve ID...
  [--commit SHA] [--dismiss]` marks them addressed (or dismissed) after the fix
  is pushed. On a host these commands use a service-token identity granted upload access for the follower.

Automatic consumer previews are **off by default**. To enable
`.github/workflows/timds-consumer-preview.yml`, set the repository variable
`TIMDS_PREVIEWS_ENABLED` to `true`. Run `consumer init --portal-url HOST` to install the intended HTTPS origin in the managed pipeline helper. Set the repository variable `TIMDS_PORTAL_URL` to that origin and create a GitHub Actions environment named `timds-pipeline`. Restrict its deployment branches to the repository’s default branch. Store `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` as secrets of that environment and remove any repository or inherited copies accessible to PR workflows. The CLI and the installed workflows exchange the service-token pair at the host’s `GET /service-auth`. They use the returned Access assertion for preview uploads and note requests on that same host. If your existing Access application protects the preview and notes API routes directly, set `TIMDS_ACCESS_MODE=protected-api` in the CLI environment or as a repository variable to send the pair directly to those routes. A failed exchange stops that authenticated request.

If the pipeline is authorized for two followers of the same repository, set the `TIMDS_CONSUMER_ID` repository variable to the intended follower UUID. A legacy provider may still use its own `TIMDS_ACCESS_TOKEN` in that environment. For a private submodule pin, also configure
`DESIGN_SYSTEM_DEPLOY_KEY` (a read-only deploy key) or
`TIMDS_CONSUMER_SUBMODULE_TOKEN` (with `contents:read`) so CI can check out
that submodule. Published pins do not need a submodule credential.
Same-repository PRs run the default-branch workflow. The gate computes the app list and design surface from the Git diff. Product installs, checks and rendering run inside disposable Docker containers with the checkout and a dedicated output directory. The submodule checkout uses the default branch’s `.gitmodules` and Design System path. Merge a reviewed change to that configuration before using it with a private checkout credential. A fresh runner checks out only the managed pipeline helper from the workflow revision, verifies the artifact’s repository, app, branch, commit and PR number, then uploads it. Designer changes receive verified notes as data. A request that supplies selected note IDs requires verified feedback for every selected ID. If feedback is unavailable, the workflow reports how to retry. Requests with ordinary instructions or complete embedded feedback can continue with manual resolution. The authorized caller holds one Actions concurrency group per branch from selection of its current head through editing, push and note resolution. Up to 100 requests can wait per branch, in the order they enter the queue. [GitHub Actions concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idconcurrency). The editor receives the pinned toolkit and Design System before Codex starts. A fresh read-only runner applies the proposed patch in a disposable product container and runs the consumer check. The write job verifies the same patch against the default branch’s design surface before pushing. A fresh runner resolves the verified addressed IDs after a successful push. The helper requires only Node.js in both npm and binary consumers.
An unset or false variable
skips all preview jobs without allocating a runner. With the variable enabled
but no publishing token, only a short token-presence job runs; checkout,
installation, validation, rendering, artifact upload, and comments are skipped.
There is no artifact-only preview fallback. Product build, test, and smoke
workflows remain independent, and `consumer check` and local
`consumer preview --app NAME` still work without enabling CI previews.
When previews are disabled, review locally and include the review URL,
screenshots, and routes in the draft pull request.

### Consumer drafts

A published consumer can opt in with `timds consumer init --draft-preview`.
It writes `.timds/draft-preview.mjs`; a root HTML entry gains the module after
its pinned stylesheet, while framework applications import the module from
the browser entry. `?timds_draft=spring-refresh` appends the draft’s public
`tokens.css`; without the query the pinned stylesheet is unchanged. For a
preview hostname, call `installDraftPreview` from
`@dtconcepts/timds/consumer-draft-preview` with `hostnameDrafts:{hostname:name}`.

`timds consumer update --draft spring-refresh --portal-url https://YOUR-HOST`
fetches an authenticated snapshot, checks an isolated local build and installs
its digest-verified bundle into the ignored consumer directory. It leaves the
tracked production version pin untouched. `consumer check` identifies the
local draft override; `consumer sync` restores the exact published pin. A
workspace site has no pin to override and refuses `--draft`; check out the
draft's branch of the workspace instead. A hosted session of a system with a
workspace site carries the site's source and never its dependencies, build
output, local state or secrets.

`timds mcp read --draft spring-refresh --system-id example/core --portal-url
https://YOUR-HOST` serves the checked draft’s derived layer; every read refreshes
its snapshot and rebuilds only when its revision changed. Hosts registering
read tools receive optional `draft` alongside `systemId` and `version` in their
resolver. Report missing guidance through `report_gap`.

Local hosted editing MCP commands return snapshot file paths and counts, session
revisions, and exact conflicts. They do not echo binary snapshot contents through
stdio. `filesMaterialized` identifies a successfully applied snapshot; use the
editing `read_file` tool for authored local files. A conflict leaves local files
unchanged and can be resolved with `timds_update`. The version-1 host HTTP
snapshot API continues to transfer full file contents.

## Hosted site previews and deployments

In a session with a workspace site, `timds status` prints the live
`/site/` preview address and includes `sitePreviewUrl` in JSON. Review site
changes on the local dev server's `/site/` first; that hosted address shows
them after `timds update`. The submission Preview
excludes the site. If the live site returns 503, run `timds diagnostics`
from the workspace to read its site state, dev output, dependency cache
outcome and last wake timings. Add `--json` for the host's diagnostic report.

`timds site show` reads the site URL, requested and deployed commits,
stage, error and recent deployments, including output for a failed build.
The command finds the source from a hosted workspace. From elsewhere, pass
`--source-id UUID`; `timds systems --json` lists source UUIDs under `id`.
Host selection uses `--portal-url`, `TIMDS_PORTAL_URL`, the workspace's
host, then the selected saved login. Pass both `--source-id` and
`--portal-url` to address a site on a different host from the open session.

```sh
timds site show --source-id UUID --json
timds site show --wait
timds site show --source-id UUID --wait --commit SHA --timeout-seconds 600
timds publish --submission SUBMISSION_ID --yes --wait-site
timds site retry --source-id UUID
```

`--wait` follows the requested commit it first sees, or the full commit SHA
you supply. It polls every five seconds for up to 30 minutes by default
and exits nonzero on failure, supersession, or timeout. The timeout includes
looking up the workspace's source ID. The JSON report adds `siteDeployment`
with the outcome for that commit.

After a hosted publication, `timds publish` reports the deployment separately.
When it can resolve the published commit, it prints a follow command pinned
to that commit.
Use `--wait-site` to wait inline; a nonzero site wait result still includes
the successful Design System publication. The wait has the same default and
supports `--timeout-seconds`. A host administrator can request
`timds site retry` to resume the recorded operation. Check its actual
outcome with `timds site show --wait`.

## Workspace site credentials

A host administrator can inspect or change integration bindings on a published
EmDash workspace site. The command selects `--portal-url`,
`TIMDS_PORTAL_URL` or the saved selected login.

```sh
timds site secrets status --source-id UUID
timds site secrets set RESEND_API_KEY --source-id UUID
timds site secrets unset META_CAPI_ACCESS_TOKEN --source-id UUID
```

The set command prompts without echo. Use `--stdin` to pipe a value from
secret storage. The host applies the change asynchronously. Check status for
each binding. After an uncertain response, retry the same command with the
printed `--operation-id` and `--site-id`. The toolkit supports `RESEND_API_KEY`,
`META_CAPI_ACCESS_TOKEN` and `TURNSTILE_SECRET_KEY`. Configure public tag IDs
and consent in the [workspace site](emdash.md#contact-forms-and-tracking).

## Hosted sources and offshoots

For a new hosted source scaffold use `timds init --standalone --provider hosted
--portal-url https://YOUR-HOST`. This writes local source; it does not provision
a remote Design System, register it or publish it. It emits `wrangler.jsonc`
with top-level `assets.directory: "./dist"`, an empty `previews` block,
Wrangler `^4.135.0` as an npm development dependency (omitted in binary mode),
and a root `_headers` file copied into `dist/`
with `X-Robots-Tag: noindex`. It emits no GitHub workflows. Local and git
scaffolds keep their existing automation. A hosted source is published by
its host from a submission; `publish --skip-build --skip-push` is the legacy
portal's promotion step and no part of a host's publication.

The host's runner feeds an offshoot's session workspace with `timds feed --source-file` (and, for a child
shot before stock hashes, `--baseline-file`) and `--json`. Hosted change sets omit the generated `tokens.json` and `media.json` views, so
independent group changes do not create aggregate-file conflicts.

## Session API version 1

The public provider interface is exported from `@dtconcepts/timds/hosted`:
`createHostProvider` supplies sessions (`start`, `pull`, `submit`, `update`,
`status`, `history`, `diagnostics`, `close`, `claim`, `join`), identity/system discovery,
drafts, publication, rollback, hosted sites, release-source reads and consumer registration
and receipts. API
version 1 uses the following relative endpoints with a TimDS Bearer token
and `X-TimDS-API-Version: 1`:

| Method | Path | Request |
| --- | --- | --- |
| POST | `/api/timds/sessions` | `{apiVersion:1, systemId}` |
| GET | `/api/timds/sessions/:id` | Snapshot of the session fork |
| POST | `/api/timds/sessions/:id/submit` | Change set |
| POST | `/api/timds/sessions/:id/update` | Change set, optional `resolvedPaths` and `mainRevision` |
| GET | `/api/timds/sessions/:id/status` | Session and latest submission |
| GET | `/api/timds/sessions/:id/history` | Commits and publication events |
| GET | `/api/timds/sessions/:id/diagnostics` | Runtime diagnostics with API version in the response header |
| POST | `/api/timds/sessions/:id/join` | `{principalId?}`; invite or attach |
| POST | `/api/timds/sessions/:id/claims` | `{patterns,note?}` |
| GET | `/api/timds/design-systems/:id/active-work` | Members, claims, submissions and live URLs |
| GET | `/api/timds/design-systems/:id/principals` | People and agents who can be invited |
| GET | `/api/timds/me` | The signed-in principal `{id,type,name,admin}` |
| GET | `/api/timds/design-systems` | Systems visible to the signed-in principal |
| GET | `/api/timds/design-systems/:id` | Source and published release history |
| GET | `/api/timds/design-systems/:id/releases/:label/source` | Immutable source export for `shoot` / `feed` |
| GET/POST | `/api/timds/design-systems/:id/drafts` | List, or create `{name,from,idempotencyKey?}` |
| GET | `/api/timds/design-systems/:id/drafts/:name/snapshot` | Authenticated draft source |
| POST | `/api/timds/design-systems/:id/drafts/:name/close` | Close draft and live resources |
| POST | `/api/timds/design-systems/:id/rollback` | `{version,dryRun?,expectedCurrentVersionId?}` |
| GET/POST | `/api/timds/design-systems/:id/agents` | List the system's agents, or create `{key,name}` |
| POST | `/api/timds/design-systems/:id/agents/:key/deletion` | `{apiVersion:1}`; delete the agent and erase its log |
| POST | `/api/timds/design-systems/:id/agents/:key/name` | Rename the agent with `{name}` |
| GET | `/api/timds/design-systems/:id/agents/:key` | Agent status, including the last wake and snapshot metadata when available |
| GET | `/api/timds/design-systems/:id/agents/:key/snapshot` | Latest snapshot sequence, timestamps and file contents |
| GET | `/api/timds/design-systems/:id/agents/:key/events?after=&limit=` | Agent log page `{events,latestSeq,hasMore}`, ascending |
| POST | `/api/timds/design-systems/:id/agents/:key/events` | `{eventId,kind,body?,refs?}` for an owner kind |
| POST | `/api/timds/design-systems/:id/agents/:key/events/:seq/redaction` | `{apiVersion:1}`; blank one entry's body |
| GET/PATCH | `/api/timds/admin/host-settings` | Read the agent settings or update them with `{expectedRevision,settings}` |
| GET | `/api/timds/design-systems/:id/stream?after=&limit=` | Event stream page `{events,latestSeq,hasMore}`, ascending |
| GET/POST | `/api/timds/design-systems/:id/stream/senders` | List the stream's senders, or create `{key,kind}` with kind `http` or `email` |
| POST | `/api/timds/design-systems/:id/stream/senders/:key/deletion` | `{apiVersion:1}`; remove the sender and close its address |
| POST | `/api/timds/sessions/:id/close` | `{apiVersion:1}` |
| POST | `/api/timds/submissions/:id/publish` | `{apiVersion:1, preflight?, dryRun?}` |
| GET | `/api/timds/publications/:id` | Publication progress and result |
| GET | `/api/timds/sources/:sourceId/site` | Site state and deployment history |
| POST | `/api/timds/sources/:sourceId/site/retry` | `{operationId}` for the recorded site operation |

A change set is `{apiVersion:1, baseRevision, lastUpdateHash, changedFiles, deletedPaths,
note?}`. Files are `{path, encoding:"base64", content, mode?}`; modes are
`100644`, `100755`, or `120000` (a bounded relative symlink). Responses carry
`apiVersion:1`; snapshots carry `session:{id,systemId,baseRevision,status,
expiresAt?}` and `files`; a TimDS host always answers `expiresAt: null`,
since its sessions never expire. Update/submit conflicts carry
`conflicts:[{path,key?,base,mine,theirs}]` and
`mainRevision`; successful updates return the merged fork snapshot. Submit
returns the updated session and a submission with its `previewUrl`, and can
omit `files` when the submitted local snapshot is unchanged by the host.
Snapshots are capped at 4,000 files and 50 MiB of raw content, with at most
10 MiB per file. A submitted change set remains capped at 10 MiB total. Nested
`.gitignore` rules exclude new ignored files while already tracked snapshot
files remain eligible, matching consumer checks. Traversal, credential files,
`.git`, unsafe symlinks, and session metadata are excluded. Host storage and
publication remain host responsibilities; no reference host is shipped.

A manual designer continuation on an existing pull request reads outstanding notes a host publisher already sent to that repository, app and pull request. Apply reads the selected notes. Resolution records the commit the run pushed and verified on the pull request.

Direct previews for same-repository PRs use `pull_request_target` and require a repository event policy that permits it. GitHub has announced enforcement of its default block for affected public repositories on 2026-12-02. The trusted designer workflow can also call the preview workflow directly. See [GitHub’s event policy](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).
