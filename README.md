# agent-console

`acon` is a local web console for the agent tool family. Plugins add panels to a shared console with one inbox, a command palette across tools and a confirmation dialog for destructive actions. See the [plugin table](#plugin-producers) for registration instructions.

`acon ui` runs locally (H0). `acon serve` runs an authenticated resident node (H1). `acon build --static` (H2) builds a credential-free shell for independently authenticated H1 nodes.

<!-- facts:package -->
- Package `@staix/agent-console` 0.4.6, command `acon`. Install: `bun add -g @staix/agent-console`.
- Requires Bun >=1.5.0 (`engines.bun`).
- Library exports: `@staix/agent-console` (`src/contract.ts`), `@staix/agent-console/contract` (`src/contract.ts`), `@staix/agent-console/conformance` (`src/conformance.ts`), `@staix/agent-console/visual-cases` (`src/visual-cases.ts`).
- Plugin contract api: 1.
<!-- /facts:package -->

## Plugin producers

The table lists each plugin's registration method, contract API and agent-console pin. These details are checked manually in each repository and recorded in `scripts/readme-facts.ts`. A fixture plugin in `test/fixtures/` shows the contract.

Two rows share the tool ID `vmem`. The `vault-mem` plugin provides the vault panels. `vault-mem-ui` wraps that plugin and adds a graph panel.

<!-- facts:producers -->
| Tool | Repository | Registers with | Contract api | Pins agent-console |
| --- | --- | --- | --- | --- |
| `ahub` | [agent-hub](https://github.com/STAIxBWLB/agent-hub) | `ahub setup` | 1 | 0.4.4 |
| `amem` | [agent-mem](https://github.com/STAIxBWLB/agent-mem) | `amem setup console --apply` (npm) | 1 | 0.1.3 |
| `vmem` | [vault-mem](https://github.com/STAIxBWLB/vault-mem) | `vmem setup <target> --apply` (npm, targets outside Suite) | 1 | commit 84bcac0 (after 0.2.0, before 0.3.0) |
| `vmem` | [vault-mem-ui](https://github.com/STAIxBWLB/vault-mem-ui) | `asuite sync --tools vmem-ui --hosts console --apply` | 1 | commit 8babe31 (after 0.2.0, before 0.3.0) |
| `ares` | [agent-research](https://github.com/STAIxBWLB/agent-research) | `ares setup console --apply` (npm) | 1 | commit 27e4f89 (0.1.2) |
| `atex` | [agent-tex](https://github.com/STAIxBWLB/agent-tex) | `atex setup console --apply` | 1 | 0.4.0 |
| `asrv` | [agent-server](https://github.com/STAIxBWLB/agent-server) | Manual manifest at `$AGENTHUB_HOME/console/plugins/asrv.json` | 1 | 0.4.1 |
| `arev` | [agent-review](https://github.com/STAIxBWLB/agent-review) | `arev setup console --apply` (npm) | 1 | 0.2.0 |
| `adec` | [agent-decide](https://github.com/STAIxBWLB/agent-decide) | `adec setup console --apply` (npm) | 1 | 0.2.0 |
| `askill` | [agent-skills](https://github.com/STAIxBWLB/agent-skills) | `askill setup console --apply` | 1 | 0.2.0 |
| `achan` | [agent-channels](https://github.com/STAIxBWLB/agent-channels) | Manual manifest at `$AGENTHUB_HOME/console/plugins/achan.json` | 1 | Not documented |
| `ajob` | [agent-jobs](https://github.com/STAIxBWLB/agent-jobs) | `asuite sync --tools ajob --apply` (ajob releases after 0.4.0 that declare a panel) | 1 | Not documented |
<!-- /facts:producers -->

## Install

Choose one installation method. Both use [Bun](https://bun.sh) 1.5.0 or later.

### Standalone install

For a new shell, keep the directory printed by `bun pm bin -g` on `PATH`.

```sh
bun add -g @staix/agent-console
acon help
```

### Install with asuite

With [Agent Suite](https://github.com/STAIxBWLB/agent-suite#install) on macOS or Linux, preview the selection, then install and check which executable your shell finds.

```sh
asuite install acon --dry-run
asuite install acon
command -v acon
acon help
```

Keep `$HOME/.local/bin` on `PATH`. If another copy takes precedence, check its location before updating. Use `asuite update acon` for the Suite-managed copy.

## Use

Installation leaves the console stopped. Run `acon ui` for the local browser interface or configure `acon serve` separately for a resident server.

From a development checkout, run `bun install` and use `bun bin/acon.js` in place of `acon`. To start the installed CLI or inspect its plugins, use the relevant command below.

```sh
acon ui                       # opens the browser with a one-time link
acon ui --no-open --json
acon tui                      # operate the local Fleet from a terminal
acon plugins                  # registered plugins and their hash check
acon principal list           # safe metadata for server principals
acon principal off <id>       # disable a principal
```

All commands, as `acon help` prints them:

<!-- facts:commands -->
```text
  ui          Open a local console with a one-time link
  tui         Open Fleet in the terminal
  serve       Run an authenticated resident console
  build       Build a static multi-node shell
  token       Create a bearer token file
  setup       Prepare or install a LaunchAgent
  plugins     List registered plugins
  tracker     List and manage cross-repository development work
  principal   List or enable and disable principals
  install     Install or list pets and asset packages
  version     Show the console version
  help        Show command help
```
<!-- /facts:commands -->

The server listens on 127.0.0.1 only and exits 5 minutes after the last request. The link works once and expires after 60 seconds.

Keys: `Cmd/Ctrl K` palette, `j`/`k` move, `Space` peek, `Enter` open, `1` primary answer, `2` second answer, `h` snooze for an hour, `?` all keys.

### Fleet

Open **Fleet** in the web sidebar or run `acon tui`. Both use the Hub plugin's registry, including projects outside the Agent Family. Check `acon plugins` for a verified `ahub` registration. The terminal uses the local registry under the same `AGENTHUB_HOME` as `acon ui`. To work on a server, run the command there. A static web shell combines its configured nodes and identifies each source.

Fleet puts the attention count first. The list shows the source when several sources contribute projects and adds project IDs to distinguish duplicate names. Detail groups the reasons for attention and spells out task states. A static node that times out before returning its tools appears as unavailable with the reason.

Search for a project or peer with `/`, move with the arrows or `j` and `k`, open details with Enter and return with Escape. Choose a web filter or cycle with `f` in the terminal. The visible inventory refreshes every 10 seconds. Use Refresh or terminal `r` to update it now. The attention filter includes unavailable projects, deliveries needing review, tasks in review and requested changes. A stale source retains its last rows with controls disabled. Running, busy, peer and queue totals exclude stale rows. Peer counts include offline peers reported by running projects.

Select a peer in the detail view. Send a message (`m`), pause new deliveries (`p`) or resume (`u`). Resume can release a conductor hold. For a listed offline peer, the Hub can queue messages for later delivery. Both pause and resume are available because offline status hides any pause. Use Propose task (`t`) to propose an implementation task to the project without assigning an owner. The preview identifies the source, project, running instance and recipient. In the terminal, enter the requested text and press Enter to confirm. The Hub may ask for confirmation again. If the preview changes, review the new details before confirming or cancel the action. If the outcome is unknown, check the project before trying again. No action is retried automatically.

The terminal keeps the selected row visible as you resize it. Below 62 columns the list uses one compact line per project. Detail wraps long IDs when there is room, then shortens or hides them to keep the selected peer visible. Use `acon tui --json` for full IDs. Set `NO_COLOR=1` to keep emphasis and selection without colors.

Use `?` for terminal help and `q` to quit. Type drafts and confirmations directly. The terminal discards bracketed pastes. Run `acon tui --read-only` to monitor without controls. Piped input or output and `acon tui --json` produce one read-only snapshot and exit. An unavailable source yields diagnostics and a nonzero exit. Repositories without a Hub registration can still be tracked in Dev Tracker.

Run `node scripts/ui-check.mjs --fleet-only` with Playwright installed to exercise the browser workflow with the synthetic Hub fixture. The report includes measured text contrast for light, dark and both Maru palettes. Add `--force-overflow` to check that the probe catches horizontal overflow and broken words.

### Dev Tracker

Use Dev Tracker to keep a development backlog across repositories, including issues with no running agent or hub task. Acon stores membership and the three board statuses (Todo, In Progress, Done) on one node. The separate Space > Tracker view shows live cards reported by tools.

**Start with a local board.** Use the same `AGENTHUB_HOME` for the CLI and console. The CLI works before you register the panel. This example works offline with no GitHub credentials.

```sh
acon tracker add https://github.com/example/project/issues/42 --title "Document keyboard shortcuts"
acon tracker move https://github.com/example/project/issues/42 "In Progress"
acon tracker list --repo example/project --status "In Progress" --query keyboard
acon tracker list --json
```

Use a canonical github.com issue or pull request URL (`/issues/42` or `/pull/42`). Adding an existing reference again leaves it unchanged. Omit `--title` to read the title and source metadata with the authenticated `gh` CLI. New open items start in Todo and closed or merged items in Done. With a manual title, the initial status is Todo and GitHub state is unknown until the first refresh. `--json` is available on every tracker command.

**Bring an existing GitHub user project over once.** Supply the user and project number as `OWNER/NUMBER`. The CLI needs read access to the project and its repositories. Check `gh auth status` first. Preview, inspect the counts, then apply.

```sh
acon tracker import example/1 --json
acon tracker import example/1 --apply
acon tracker refresh --json
acon tracker refresh --apply
```

Import reads all pages and skips archived items. Active issues and PRs must have a Status of Todo, In Progress or Done. The importer checks counts, cursors, identities and metadata before committing. A missing item, draft, inaccessible reference, unknown status or incomplete labels or assignees (up to 100 each) stops the import. Multi-page reads cannot guarantee a consistent point in time while the project changes. Reimport only adds missing items, preserving local edits and the original separation between GitHub state and project status.

**Keep the board current.** Refresh reads tracked references directly, independent of Projects. Use `acon tracker refresh URL` to limit it to one item. After the first observation, a change to closed or merged moves the item to Done, and reopening moves it to Todo. A stable GitHub state leaves your status alone. Preview shows the affected references. Each `--apply` reads the source again and commits the batch together. A concurrent local edit to a selected item aborts refresh. When GitHub no longer resolves a tracked reference (deleted, moved or inaccessible), refresh names it and changes nothing. Drop it with `acon tracker remove URL --apply`; without `--apply` remove only previews. These commands never change GitHub. No background sync runs.

**Enable the browser panel on a trusted node.** Anyone with console access to that node can see the board, including private titles, labels and assignees. Keep sensitive work in a separate family home. Use the full installed package with its bundled plugins.

```sh
acon tracker setup
acon tracker setup --apply
acon plugins
acon ui
```

Open Dev Tracker in the rail (`#/local/tracker`). Switch between Board and Table, combine repository, status and keyword filters, and select a range to see more items. Search covers the entire board, including labels, assignees and issue numbers. Add item accepts a URL and title locally. Move changes only the board status. Both actions use the console confirmation dialog and refresh the preview if the record changed. A read-only node refuses edits. The panel never invokes `gh`.

Data lives in `$AGENTHUB_HOME/console/tracker/board.sqlite` (directory 0700, file 0600). The default home is `~/.agenthub`. Setup registers `console/plugins/tracker.json` in that home. After an upgrade, rerun setup to check the installed module and update its hash. To switch package paths or disable the panel, move the existing registration outside the plugins directory and restart the console. The database remains available to the CLI.

### Pet and Mini

The pet is an optional character in the top bar that shows what the inbox needs from you. acon ships no character art. It reads Codex v2 pet packages (`pet.json` plus an 8x11 `spritesheet.webp` or `.png` of 192x208 cells, the format the Codex `hatch-pet` skill makes) from these folders, in this order; the first package with an id wins:

1. `$AGENTHUB_HOME/console/pets/<id>/`
2. `$CODEX_HOME/pets/<id>/`
3. `~/.codex/pets/<id>/`

A package is skipped, and listed under System > Errors, when its id is not `[a-z0-9][a-z0-9-]{0,31}`, `spriteVersionNumber` is not 2, the sheet name has a path in it, the sheet is a link, larger than 8 MB or not a WebP or PNG.

The pose follows the inbox only, never a timer:

| Pose (sheet row) | When |
| --- | --- |
| waiting (6) | a decision is waiting |
| failed (5) | an alert is visible, or a tool's inbox could not refresh |
| review (8) | a review or candidate is waiting |
| idle (0) | nothing; a still frame |

Clicking the pet opens the oldest item that needs you. System > Appearance picks the pet or turns it off, per browser. Palette chooses Default or Maru independently of Theme. The console saves the choice as `acon.palette`. An embedding host can set and save it with `?palette=maru` or `?palette=default` on the document URL before the hash. Other values leave the saved choice in effect. The console removes the palette parameter after reading it, so later System changes survive reload.

Mini (`#/local/mini`) is the compact view: the pet, the count and the five oldest items that need you. An item's primary answer runs in place when it is one step (not destructive and no reason); anything else uses Open, which shows the item in the console. The pop-out button (top bar, or Pop out in Mini) opens Mini in an always-on-top Picture-in-Picture window in Chromium browsers, and in a small popup window elsewhere. The console keeps polling while the Picture-in-Picture window is open, even when its tab is hidden.

### Space

Space is an optional area in the rail, shown when a ready plugin declares `capabilities.space: true`. It is never the landing view. The shell polls `snapshot({panel: "space", after})` at the tool's panel interval and combines public scenes under `tool:id` keys.

The area uses `#/local/space`; if a plugin already owns the tool id `space`, the area's link uses `#/local/~space` so that plugin's existing URLs keep working.

The Space header provides a summary strip, view tabs and a group filter. Routes accept `#/local/space?view=team|flow|board|tracker|room&group=<id>`; Team is the default, while a saved view choice in `acon.space.section` wins when the route omits `view`. The header scrolls with the text views. Room and Flow Canvas keep it above the viewport-filling scene. Actor detail uses `&actor=<namespaced-key>`. Summary state counts filter actors (`state=working|waiting|blocked|away|idle`), and the project count resets both filters.

Team puts blocked, waiting and approval-holding actors first under Needs attention, then shows each group with agent and active counts and shortcuts to that group's Board and Flow. Working, waiting and blocked actors appear as tiles with their avatar, roles, state, current task, inbox and approval counts. Idle and away actors collapse into one expandable line per group. Team is the visible text alternative for the scene. Room also retains a non-focusable screen-reader actor/zone/link summary.

Flow opens a canvas with one lane per project across the connected producers and a lane for activity resources. Fit (AUTO) frames the diagram, and zoom switches between Overview, Compact, Standard and Detail at 50%, 80% and 120%. Overview groups connections by lane pair and kind, with individual connections appearing from Compact. The project selector isolates a lane and the state buttons dim nonmatching agents in place. On phones these controls sit under Filters. The Activity panel shows retained events, and selecting an event highlights its connection. Choose List for the original text view. The choice survives a reload and can also be set with the Space route parameter `flow=canvas` or `flow=list`.

Flow List shows one compact actor panel per project with directed message counts over 15 minutes and labeled overlap, conflict and cohort connections. Recent activity sits beside the panels at 1024 px and wider and below them on narrow screens. History starts when the page opens: the shell retains up to 200 observed public link and resource activity events for 30 minutes without requesting or storing message bodies. New activity highlights once; reduced motion disables the animation.

Board shows each group's work as columns from the producer's zone kinds and titles, with the reported card titles, tones and owner avatars/names. Cards open their existing producer links; owner buttons open agent detail. Column headings preserve the producer-reported total and show the supplied/filtered card count when it differs. Done shows the last five cards in supplied order, with earlier cards behind a disclosure. Groups without active cards start collapsed and show the Done total in the summary. Each row scrolls within its own keyboard-focusable region on narrow screens, keeping the page width fixed. Project and state filters apply to Board, including ungrouped work.

Tracker (`view=tracker`) puts every project's cards on one board, in Todo, In progress, In review and Done columns by zone kind (`queue`, `work`, `review`, `done`) across all groups and tools. Cards in zones without a kind go to an Other column, shown only when it has cards. Each card shows its project chip, title, tone, owner and reference chips; the card opens its panel link and the owner opens agent detail, as on Board. A column heading shows its shown card count and, when it differs, the producer total for that kind in the filtered groups. Cards keep supplied order within a tool, tools in rail order. Done shows its last 10 cards, with earlier ones behind a disclosure. The keyword field matches title, project, owner and reference text and is kept in the route as `q=`; project and state filters also apply. At 1024 px and wider the columns sit side by side and each scrolls in its own keyboard-focusable region; below, they stack and Done starts collapsed.

Selecting an actor in Team, Flow, Board or Room opens its detail using the namespaced actor route. At 1024 px and wider, detail is a side sheet; below 1024 px, it is a full page. Escape or Back returns to the prior view and restores its scroll position and focus. Detail includes the actor's current task and producer link, marks, and current overlap/conflict/cohort partners. Its Interactions section shows messages sent and received per peer over the retained history and the actor's last 10 observed events. Open in the actor's tool follows its existing link. Unknown actor routes show a short notice with a next step.

Room fills the main width and the remaining viewport below the shell and Space headers. Its scene scroller is the only scroll region, and Scene style controls stay inside Room. The Flat, Room and, when WebGL2 is available, 3D sub-toggle persists separately as `acon.space.roomView`. Flat uses the compact scene layout. Room uses CSS 3D floor and wall planes with upright avatar/name-tag controls and work items, without downloading Three.js. Hover or keyboard focus opens a compact, non-interactive popover with the full name, roles, state, task and badges. Long descriptions scroll with the wheel or Up/Down, PageUp/PageDown and Home/End while focus stays on the avatar. Escape dismisses the popover, and click or Enter opens agent detail. Room frames reachable billboards without overlap. Rotate left/right changes yaw by 90 degrees; zoom has three steps. Focus the scene and use Left/Right or +/- for the same controls. Reduced motion removes camera transitions. The Text view control opens Team as the visible alternative on phones and desktops; a non-focusable screen-reader summary remains in Room.

3D is opt-in and loads the vendored renderer only when selected. The default camera frames the scene's content, turning its long axis down the screen on a portrait canvas; pack models are fitted by width with a height cap so desks, boards and shelves read as furniture. Room frames every billboard inside its scroll box. Drag empty canvas space to orbit, or use the same camera controls. Actor and work-item buttons remain in the same keyboard order and follow their projected screen positions; focus or hover reveals their labels. Team remains the visible text alternative, with the screen-reader summary retained inside Room. Missing WebGL2, renderer startup failure or context loss returns to Room with a notice. Canvas draws happen on changed public facts, asset completion and camera input, with a sprite burst bounded to 0.8 seconds; settled scenes schedule no frame or animation timer. Reduced motion draws the final pose immediately.

The exported `SpaceScene` contract contains:

- Optional `groups: {id, title}[]` describe public groups. Actors, zones and cards may each carry an optional `group` id; the shell namespaces group ids by tool. If a scene omits groups, its content is assigned to one group named after that tool. The shell keeps the existing 200-group bound per tool, preserving distinct group ids across tools instead of cutting the combined list into ungrouped content. In a scene with declared groups, items without a group remain visible under every project filter; zones needed by matching cards remain visible even across group boundaries. These fields are additive API 1 metadata and may be ignored by older consoles.
- `actors`: `id`, `name`, `state` (`idle`, `working`, `waiting`, `blocked`, `away`), optional `pet`, `card`, `marks`, `group`, public `roles` (up to 4 role names, 32 characters each) and ISO `since`, plus a panel `link`.
- `marks`: `kind` (`approval`, `inbox`, `paused`, `mode`, `activity`) and public `text`. For `activity`, text must be exactly one of `files`, `shell`, `network`, `hub`, `memory`, `agents`, `model`, or `unknown`. Team shows it on the actor row.
- `zones`: `id`, `title`, optional `kind` (`queue`, `work`, `review`, `done`) and a non-negative `count`.
- `cards`: `id`, public `title`, `zone`, optional `owner` and `tone`, optional `refs`, plus a panel `link`. `refs` holds up to 4 `{kind: "issue" | "pr", repo: "owner/name", number}` entries. The server copies only these fields and drops invalid ones (counted as `dropped.refs`); `repo` must match `^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$` and `number` must be a positive safe integer. Tracker and Board render each as a text chip `name #N` linking to `https://github.com/<repo>/issues/<N>` or `/pull/<N>`. Older consoles drop the field.
- Optional `links`: `kind` (`message`, `overlap`, `conflict`, `cohort`), actor ids `from` and `to`, and optional public `label` and ISO `at`.
- Panel links use `{panel, params?}`. Routing parameters must contain public identifiers, never bodies, private paths or task details.

Strings are limited to 200 characters. The server copies only allowed fields and reports dropped records, with limits of 96 actors, 200 cards and 128 links per producer. Flow Canvas combines those bounded scenes across producers. The other Space views also apply those limits to the combined scene. Conformance rejects extra fields, oversized strings and excess records with named problems. Agent states use text and redundant visual cues, and Flow Overview uses state-shaped marks. Clicking a card navigates to its panel; clicking an actor opens its detail, whose Open in button navigates to the actor panel; Space performs no action. Room retains the same actors, zone counts and relationship labels as non-focusable screen-reader text; its Text view control opens Team for a visible text alternative, with the visual scene confined to its own scroll box.

Office packs live at `$AGENTHUB_HOME/console/assets/<id>/`. A `pack.json` is at most 16 KB and has this form:

```json
{"id":"office","name":"My office","version":1,"tile":[64,32],"images":{"floor":"floor.webp","wall":"wall.webp","desk":"desk.webp","shelf":"shelf.webp","board":"board.webp"}}
```

Pack ids and logical image names match `[a-z0-9][a-z0-9-]{0,31}`. Each image is a leaf `.webp` or `.png` filename, a regular file with matching image magic, at most 4 MB; package, manifest and image symlinks are refused. Bad packs are skipped and reported in System without blocking other packs. Images are served at `GET /assets/<pack>/<logical-name>` with a live session and revalidated, bounded bytes. An optional `models` object maps the same logical furniture names to leaf `.glb` filenames, for example `"models": {"desk":"desk.glb","shelf":"shelf.glb","board":"board.glb"}`. Each model is a regular, non-symlink file capped at 4 MB, with a GLB 2 `glTF` header, valid chunk lengths and embedded buffers/images only; resource URLs are refused. The authenticated `GET /models/<pack>/<logical-name>` revalidates the bytes on every response. 3D loads models when present and uses boxes when absent or unavailable; Room uses images or CSS furniture. Validators are exported from `src/assets.ts` for the separate installer. No artwork is bundled: tests use generated colour pixels. With no pack the scene uses CSS tiles and furniture. Actors use their named pet, a stable assignment from installed pets, or a CSS token. Team, Flow, Board and Room refresh avatar assignments when the installed pet ids change, even when public scene facts do not.

Cards and controls share the existing radius and spacing tokens. Working uses the accent color, waiting warn, blocked err, idle neutral, and away a dimmed dashed treatment; text/glyphs still identify each state. Working actors carry a subtle activity dot, with animation disabled under reduced motion.

Motion follows reported facts: working actors use pet row 7, waiting row 6, blocked row 5; idle and away stay still. Card moves transition for at most 0.8 s and new message links fade over 10 s. The first snapshot, a gap over 3 s or more than six changed records settles without transition or replay. Unchanged snapshots write nothing to the scene DOM. Reduced motion removes animation, and stale tool data is labelled and drawn still. Flat and Room have no JavaScript scene frame loop; optional 3D draws only on demand. Providers must supply public titles and identifiers; Space never reads message bodies or invents task attribution.

### Install packages

acon ships no art. Pets and office packs are installed separately:

```sh
acon install --list                 # what the index offers
acon install gyul                   # a package from the index; every file's sha256 is checked
acon install https://host/x/pet.json  # any https host (pet.json or pack.json); not hash-verified
acon install ./my-pet               # a local folder (written as a path; a bare name always means the index) with a pet.json or pack.json; not hash-verified
acon install gyul --force           # replace an installed package with the same id
```

Pets go to `$AGENTHUB_HOME/console/pets/<id>/` and packs to `$AGENTHUB_HOME/console/assets/<id>/` (folders 0700, files 0600). To remove a package, delete its folder. The console scans these folders at start, so run `acon ui` again to see a new package.

The index is `https://assets.entelecheia.ai/console/index.json`; `ACON_ASSETS_INDEX` overrides it. Its form:

```json
{ "version": 1,
  "packages": [
    { "kind": "pet", "id": "gyul", "name": "Gyul", "description": "...", "manifest": "../pets/gyul/pet.json",
      "size": 210494, "files": { "pet.json": "<sha256>", "spritesheet.webp": "<sha256>" } },
    { "kind": "pack", "id": "office", "name": "Office", "manifest": "packs/office/pack.json",
      "size": 3967552, "files": { "pack.json": "<sha256>", "floor.webp": "<sha256>", "desk.glb": "<sha256>" } }
  ] }
```

`manifest` resolves against the index URL and every file is a plain name in the manifest's folder. A pack may list `models` (logical name to `.glb` file) next to `images`.

Rules:

- Only `https:`; `http:` only on loopback hosts. Redirects are followed only to `https:`.
- Each file has a 30 s timeout and a cap enforced while streaming: manifest 16 KB, pet sheet 8 MB, pack image 4 MB, model 4 MB (glTF binary magic), 32 MB per package.
- Files are written to a staging folder under `$AGENTHUB_HOME/console/.install/`, checked with the same validation the console runs at start, then moved into place with one rename. A failure leaves nothing behind. An installed id is refused before any download unless `--force` is given, and `--force` replaces the old folder only after the new one is complete.
- Nothing is executed.

## Run as a server

`acon serve` (H1) is the resident form of the console for a node behind a reverse tunnel or on an internal server. `acon ui` is unchanged.

```sh
acon serve [--host 127.0.0.1] [--port 8787] [--origin https://console.example.com]... [--read-only] [--audit-view] [--json]
```

- No ticket link, no idle exit and no browser opening. The process stays up until it is stopped. `--port` defaults to `ACON_PORT`, or 8787 when that is unset.
- `--origin` (repeatable, or comma-separated in `ACON_ORIGINS`) lists the exact browser origins. They are `https:`, or `http:` only on loopback or a WARP device address in `100.64.0.0/10`. POST needs one of them as `Origin`. `Host` must be one of their hosts or the bind address, which local health checks use.
- `GET /healthz` answers 204 with no body and no authentication. Every other route, the shell files included, needs authentication.
- Authentication is required unless `--host` is a loopback address. Starting on another address without it is refused. There are two modes:
  - Cloudflare Access: set `ACON_ACCESS_TEAM` (the team domain, `<team>.cloudflareaccess.com`) and `ACON_ACCESS_AUD` (the Access application's AUD tag). Each request's `Cf-Access-Jwt-Assertion` must verify as RS256 against `https://<team>/cdn-cgi/access/certs`. The keys are cached and refetched on an unknown `kid`. The checks are `aud` contains the AUD, `iss` is `https://<team>`, `exp`/`nbf` hold with 60 s skew, and `sub` (or `email`) is present.
  - Bearer token: set `ACON_TOKEN_FILE` to a file with mode 0600 holding one random token of at least 32 characters. `acon token new [--file PATH] [--force]` writes one (32 random bytes, base64url) to `$AGENTHUB_HOME/console/token` by default. It creates the file exclusively with mode 0600, refuses an existing file unless `--force` is given, and prints only the path, never the token. Requests send `Authorization: Bearer <token>`. The comparison is constant-time. A file readable by group or others is refused.
  - Browser sign-in (bearer mode only): a browser opening `/` unauthenticated is redirected to `/login`, a script-free form that takes the token and sets an `HttpOnly; SameSite=Strict` session cookie for 12 hours that stands for the token. The POST needs a configured `Origin`. Access and loopback nodes have no `/login`.
- The verified identity (the Access `sub`, or `bearer`) takes the place of the ticket session. Confirm tokens for destructive actions are bound to it, so a preview confirmed by another identity is refused. The page skips the ticket step because `/session` answers `{ok: true, mode: "serve"}`.
- CSP, headers, plugins, the confirm path and the 32 KB body limit are the same as under `acon ui`.
- Console POST requests allow JSON bodies up to 32 KiB. Plugin actions (`/p/<tool>/action`) allow up to 4 MiB in both `acon ui` and `acon serve`. The console allows 10 seconds to read the body.
- Read-only node: `--read-only` or `ACON_READ_ONLY=1` refuses console `/p/<tool>/action` requests with 403 and `{ok: false, error: "read-only node"}`, before any confirm-token lookup, without calling the plugin or issuing a token. It also refuses writable principal tools. Authentication rules do not change. Declared `readOnly` principal tools continue to execute `principalAction`; snapshots, search and assets remain available. `/tools` reports `readOnly: true`, and the shell shows a "Read-only" chip and disables verb, answer and confirm buttons.

### Local Mac and other Macs over WARP

The console runs on your own Mac. Your other Macs reach it over the Cloudflare WARP device mesh when the WARP profile sends WARP device addresses (`100.96.0.0/12`) through WARP. Find this Mac's address with `ifconfig | grep 'inet 100\.'`.

Run two agents: one on loopback for this Mac, with no token, and one with a token for the other Macs.

```sh
acon token new
acon setup launchd --label acon.local --port 8790 --apply
ACON_TOKEN_FILE=~/.agenthub/console/token \
  acon setup launchd --label acon.warp --host 0.0.0.0 --port 8791 --origin http://100.96.0.68:8791 --apply
```

On this Mac open `http://127.0.0.1:8790`. On another Mac with WARP connected, open `http://100.96.0.68:8791` and paste the token (`pbcopy < ~/.agenthub/console/token` on this Mac). WARP encrypts that traffic. `0.0.0.0` also listens on the LAN, where every request still needs the token, but sign in only through the WARP address, because the LAN carries plain http.

### Run as a server principal

Use server principals for scoped machine access to the MCP endpoint. They are separate from browser/person sessions and use the same running server on its configured port; person-facing routes and metadata keep their existing identity and port behavior. A principal is recorded as `principal:<id>` in action metadata; audit records use the registered principal id.

Register principals in `$AGENTHUB_HOME/console/principals.json` (default `~/.agenthub/console/principals.json`), a version 1 JSON registry owned by the server user with mode 0600. Each record declares a CLI-safe `id` (starts with a lowercase letter, then lowercase letters, digits or dashes, at most 200 characters), `enabled`, `tools` allowlist and optional `ratePerMinute` (default 60). Keep each principal's bearer token in its own regular, mode 0600 file with at least 32 characters; never reuse a personal token. `acon principal list [--json]` prints only id, enabled state, tools and rate limit. It omits token paths and credential identity. Use `acon principal off <id>` and `acon principal on <id>` to change enabled state; the server rereads the registry on every principal request, so disabling takes effect without restart.

The principal endpoint uses the node's configured Access or bearer mode. Bearer mode uses a separate token file per principal. Cloudflare Access identity mappings use the verified JWT `common_name` claim for service-token client ids and `email` for people. The node does not authenticate cookies itself: a browser owner whose verified Access JWT email maps to a principal can open `GET /principal/health` as a top-level navigation without an `Origin`; the verified assertion comes from the Access edge. Cookies do not authenticate principal requests. MCP browser POSTs are refused when they include an `Origin`; principal requests do not use CORS or a cookie-backed principal session. Unauthenticated loopback mode serves no principal routes (404), even if a registry exists. Requests must send `Accept: application/json, text/event-stream`; request bodies use `application/json`. The MCP endpoint supports the `2025-11-25` initialize era and the `2026-07-28` stateless revision. `GET /principal/mcp` returns 405 (there is no SSE stream), and authenticated `GET /principal/health` returns 204.

- Initialize-era clients can use `initialize`, `notifications/initialized`, `ping`, `tools/list` and `tools/call` as before. Each POST is independent. Initialization does not establish a session on the HTTP endpoint.
- For stateless calls, put `io.modelcontextprotocol/protocolVersion: "2026-07-28"` and `io.modelcontextprotocol/clientCapabilities: {}` in `params._meta` on every request. `server/discover`, the stateless `MCP-Protocol-Version` header, or either namespaced metadata key selects stateless handling for that POST. The metadata is the source of the requested stateless revision. Use `server/discover` for discovery and `tools/list` or `tools/call` directly. Stateless requests do not use `initialize` or `ping`.
- Missing or malformed stateless metadata returns JSON-RPC `-32602`. An unsupported stateless revision returns `-32022` with `data.requested` and `data.supported`. Discovery and version errors list only `2026-07-28`. Stateless results include `resultType: "complete"` and server identity in `_meta`. Discovery and listing have `ttlMs: 0` and `cacheScope: "private"`.
- Stateless calls validate arguments against the declared input schema using the supported `@staix/mcp-stdio` keywords. An object declaration with only `type: "object"` is open. A schema mismatch returns a tool result with `isError: true` and does not invoke the plugin. Malformed call parameters return JSON-RPC `-32602`.

The registry is an object with version 1 and a principals array. Each record uses exactly one credential mapping: bearerTokenFile, or access with exactly one of email and serviceTokenId. Token paths must be absolute. Access values are identities from verified JWTs, never raw client-id headers. Example (placeholder paths and identities):

```json
{
  "version": 1,
  "principals": [
    { "id": "assistant", "enabled": true, "tools": ["ahub.status"], "ratePerMinute": 60, "bearerTokenFile": "/private/console/assistant-token" },
    { "id": "service", "enabled": false, "tools": ["ahub.status"], "access": { "serviceTokenId": "client-id.access" } },
    { "id": "user-principal", "enabled": false, "tools": [], "access": { "email": "user@example.com" } }
  ]
}
```

Create the registry with mode 0600 before starting principal clients. An invalid, unsafe or missing registry fails closed globally. A missing or unsafe bearer-token file invalidates and skips only its record, with the cause logged; other safe records can still authenticate. An unidentified principal caller receives a uniform 403 without configuration details, while the server logs a controlled cause. The principal registry narrows plugin declarations and never grants a tool the plugin refuses. Removing a record or token also revokes the next request. In-flight requests are allowed to finish; off prevents subsequent calls.

The local `acon ui` Audit area reads `console/logs/principal.jsonl` through the local session. Filter by principal, operation, outcome or UTC date, page newest-first in batches of 50, and export matching records as JSON Lines. The reader applies the audit writer's owned-directory and mode 0600, single-link, no-symlink file checks; a missing or unsafe file shows the audit-unavailable error. Reads are capped at 8 MiB and exports at 1,000 matching rows; archive older records or narrow filters if a limit is reached. The current writer records time, principal, tool, plugin, outcome and latency only. Operation displays and filters the recorded tool, and target displays the plugin. Panel and reason columns appear only when records contain those fields. Exported records are private audit data.

On an authenticated `acon serve` node, enable Audit with `--audit-view` or `ACON_AUDIT_VIEW=1`. Audit is off by default and remains available on read-only nodes when enabled. A verified Cloudflare Access user or a browser signed in at the node's `/login` can filter and page records. Direct bearer headers, Access service tokens and principal routes have no Audit access. Only an eligible session sees `audit: true` in `/tools`.

In the H2 shell, Audit opens the first eligible node and shows tabs for other eligible nodes. For a bearer node, sign in at the node first and use a shell origin where the browser can send its SameSite session cookie. H2 omits the JSONL download button. The authenticated `/audit` route exports only on an explicit `export: true` request.

The effective tool set is the intersection of the registry allowlist and each plugin's principal declarations. Read-only mode hides writable tools and rejects their calls, while declared readOnly principal tools remain callable. Limits are 60 requests per minute by default, 2 concurrent requests, 64 KiB input and 256 KiB output. Principal JSON rejects own `__proto__` keys at every depth before any plugin call. Principal actions use the console action deadline (30 s by default). A timeout reports an unknown outcome and is audited as `timeout`; check the tool status before retrying. If a tool result exceeds the output cap after execution, its result is discarded and the tool execution status must be checked before retrying; an oversized tool catalog instead requires smaller declarations or descriptions. Timed-out work keeps its concurrency slot until it resolves or rejects, so disabling and re-enabling a principal cannot pile new calls onto hung work. Each authenticated MCP POST, including refused requests, writes an audit record to `console/logs/principal.jsonl` and contains only time, principal, tool, plugin, outcome and latencyMs; keep this file private.

Protocol and identity references: [MCP 2025-11-25 transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and [Cloudflare Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/).

### LaunchAgent (macOS)

```sh
acon setup launchd [--label acon.serve] [--apply] [--host H] [--port P] [--origin https://host]... [--read-only] [--audit-view]
```

Prints a LaunchAgent plist that runs the absolute `bun` (the PATH entry, such as Homebrew's `bin/bun` link, when it is the running binary, so an upgrade does not remove it) and this checkout's `bin/acon.js serve` with the given flags, with `RunAtLoad`, `KeepAlive` and logs in `$AGENTHUB_HOME/console/logs/<label>.{out,err}.log`. It applies the same refusals as `acon serve` first. Auth is copied as environment names that point to files or settings (`ACON_TOKEN_FILE` as an absolute path, `ACON_ACCESS_TEAM`, `ACON_ACCESS_AUD`, `ACON_ORIGINS`, `ACON_PORT`, `ACON_READ_ONLY`), never a token value. Both `--audit-view` and `ACON_AUDIT_VIEW=1` write the `--audit-view` program argument. The environment value is omitted from the plist. Without `--apply` nothing is written. `--apply` writes `~/Library/LaunchAgents/<label>.plist`, runs `launchctl bootout`, waits up to 10 s until the old agent is gone, then runs `bootstrap` in `gui/<uid>`, and suggests `launchctl print` as a separate inspection command. A tunnel agent is not part of this.

### Versioned install

From a checkout, `bun scripts/install-release.ts [--home DIR] [--json]` copies the committed package files (not uncommitted changes), installs the pinned production dependency from Bun's local cache, and stages the release into `$AGENTHUB_HOME/console/releases/<version>-<commit>/`, then points `console/current` at it by atomic rename and keeps `console/previous`. Run `bun install --frozen-lockfile` in the checkout first to populate the cache. An existing release is reused, never changed. Start the resident console from `console/current/bin/acon.js`: an install leaves a running process on the release it started from, and a restart switches it. Roll back by pointing `current` at `previous` and restarting.

### Static multi-node shell (H2)

Build into a new output directory (an existing destination is refused):

```sh
acon build --static --nodes desk=https://desk.example.com,dgx=https://dgx.example.com --out dist
```

Each URL must be an exact HTTPS origin, without credentials, paths, queries or fragments. HTTP is allowed only for loopback development. Configure each H1 node with both its public origin and the shell origin, for example `acon serve --origin https://desk.example.com --origin https://console.example.com`, and its own bearer token file or Cloudflare Access application. The node origin also registers its public Host value; the shell origin permits CORS. Keep authentication enabled off loopback.

Build one static shell only over equally trusted nodes (such as your own nodes). Each node's panel modules execute with the shell's authority; a compromised node or plugin can use every node's credentials in that tab while it is open. Use separate builds for nodes with different trust.

The output contains fixed shell/vendor files, public `config.json`, `_headers`, `vercel.json`, an assets-only `wrangler.jsonc`, `.assetsignore` and `.vercelignore` (each host skips the other's configuration). It contains no plugin data or credentials. Upload the complete directory to a preview with the supplied header configuration. The first `vercel deploy` of a new project can become a production deployment on a public alias even with `--target preview`: link the project first (`vercel link`), then check that `vercel inspect` shows `target preview` before sharing a URL. On Workers, `wrangler versions upload` needs an existing Worker, so the first `wrangler deploy` is a production deployment on workers.dev and needs the same authorization as any production shell. Main-document CSP permits connections, scripts and images only from self and the configured node origins; plugin styles are fetched with node auth into constructed stylesheets, and attachments use a local sandboxed viewer. The sandboxed visual/attachment documents have separate header policies.

### Web Push

`acon serve` can send a generic person-needed notification to an opted-in browser device. It is off until that device's user selects Enable notifications in System and grants browser permission. Use a secure origin; on iPhone or iPad, first add the site to the Home Screen and open it as a web app. The same-origin manifest and service worker do not add another CSP origin. Local `acon ui` and static H2 shells do not subscribe or send.

A producer may set `push: true` on an inbox item in the decision, review, candidate or alert group. The server checks inboxes while at least one device is subscribed. Notifications contain only `acon: 1 item needs you`, the generic Inbox link and a hash of tool and item ID as the tag; producer title, body, path and other fields are not sent. Where a platform keeps older notifications for the same item, as iOS does, the service worker closes them. Selecting a notification opens its item in Inbox, which matches the hash against the items it loaded, and ends a snooze on it; if the item is gone, Inbox says so. The browser keeps the hash of the last selected notification for up to 10 minutes, so the item still opens after a sign-in page. Producers without `push` retain their existing behavior, and older consoles ignore the optional field.

The node keeps at most 10 subscriptions, removing the oldest when another is added. 404 and 410 remove expired subscriptions; 429 and 5xx use per-endpoint exponential backoff; 429 and 503 also honor Retry-After up to one hour. Only HTTPS endpoints at `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com` are accepted; redirects are refused. The VAPID key and subscriptions are private files under `console/push/` with mode 0600 in an owned mode 0700 directory. Keep the original VAPID key across restarts; if it is lost, remove the old subscriptions and re-subscribe each device. Disable notifications in System to remove the current device. See [the phone receipt template](docs/push-phone-receipt.md) for the separate person-run check.

In System, each node has its own bearer-token form and Access sign-in/reconnect controls. Bearer tokens stay in that tab's `sessionStorage`; Access uses that node's cookies with credentialed requests. Access CORS/cookie policy must also permit the shell origin. Authenticated nodes issue short-lived GET-only resource grants for panel modules and attachments because native module/image requests cannot carry bearer headers. These runtime grants are node-specific, contain no bearer token and never authorize actions. Keep node access logs private, since runtime resource URLs contain these grants. The "Open attachment" link also includes a GET-only grant and can leave it in browser history for its remaining lifetime (at most 1 hour); keep that history private too. For conditional and fresh snapshots the Access CORS policy must also allow the `X-Acon-Known` and `X-Acon-Fresh` request headers. If a node refuses either in preflight, the shell retries without both and stops sending them to that node for the rest of the page; fresh requests may then receive cached snapshots.

Tools are namespaced `node:tool`; panel `host.node` identifies the owner and `host.tool` keeps its original tool id. All actions, confirmations and read-only restrictions stay on that owner. System distinguishes online, offline, unauthorized and `refused (origin)` nodes. A bounded opaque health probe distinguishes an unreachable node from a reachable node blocked by CORS; persistent failures refresh at most once per tool-list interval, without repeated prompts. Use System to reconnect after fixing a URL, token or `--origin`.

A one-node Vercel preview read back the built CSP, frame and nosniff headers on every policy path, and `wrangler dev` applied the same `_headers`; a hosted Workers version is unverified. No production deployment or Access application configuration is performed by the build command.

### Docker

When the repository variable `IMAGE_PUBLISH_ENABLED` is `true`, a tagged release (after npm publish) pushes `ghcr.io/staixbwlb/agent-console:<version>`, plus `latest` for stable versions, for `linux/amd64` and `linux/arm64`, with OCI `source`, `revision` and `version` labels. The release job reads the manifest back for both architectures, checks the revision label and runs `--version` on amd64.

The `Dockerfile` builds a pinned `oven/bun` image that runs `acon serve --host 0.0.0.0` as the non-root `bun` user. `AGENTHUB_HOME=/data` is a volume holding plugins, pets and asset packs, and a `HEALTHCHECK` probes `/healthz`. The image holds no credentials:

```sh
docker build -t acon .
docker run -d --name acon -p 127.0.0.1:8787:8787 -v acon-data:/data \
  -e ACON_ORIGINS=https://console.example.com \
  -e ACON_ACCESS_TEAM=<team>.cloudflareaccess.com -e ACON_ACCESS_AUD=<aud-tag> acon
```

For bearer mode, mount the token file read-only instead (for example `-v /path/token:/run/acon-token:ro -e ACON_TOKEN_FILE=/run/acon-token`). The file must be owned by the container user with mode 0600. Install packages into the volume with `docker exec acon bun bin/acon.js install <name>`, then restart the container.

The app files are world-readable whatever the build checkout's umask, so `--user <uid>:<gid>` works too. Use it with a host directory owned by that uid as `/data` (`-v /srv/acon:/data`), and no chown is needed. To change the port, set `ACON_PORT` rather than passing `--port`: serve and the `HEALTHCHECK` both read it.

### Cloudflare Tunnel and Access (outline)

1. Run the container with its port published on loopback only, as above.
2. Create a Cloudflare Tunnel on the same host whose public hostname points at `http://127.0.0.1:8787`.
3. Create an Access self-hosted application for that hostname with a policy for the people who may use it. Copy its AUD tag.
4. Start the container with `ACON_ORIGINS=https://<public hostname>`, `ACON_ACCESS_TEAM=<team>.cloudflareaccess.com` and `ACON_ACCESS_AUD=<aud-tag>`.

Keep the hostname, team and AUD in your deployment's private configuration, not in this repository.

## Writing a plugin

A tool registers by writing `$AGENTHUB_HOME/console/plugins/<tool>.json` (default home `~/.agenthub`; directory mode 0700):

```json
{ "api": 1, "tool": "vmem", "module": "/abs/path/to/src/ui/plugin.ts", "sha256": "<sha256 of that file>" }
```

The module's default export is a `ConsolePlugin` (`@staix/agent-console/contract`): a manifest with panels and capabilities, and `open()` returning a provider with `assets.js` (an ES module), optional `assets.css`, `snapshot()` and `action()`. The console refuses a module whose hash changed until the tool's setup runs again. The hash covers the entry file only; files it imports are not hashed, but the import scan refuses an import outside the plugin's package.

The package includes the read-only Usage governor panel at `plugins/govern/plugin.ts`. For a manual setup, use the installed package's absolute path to that file as `module`, compute its SHA-256, and save the registration as `$AGENTHUB_HOME/console/plugins/govern.json`:

```json
{ "api": 1, "tool": "govern", "module": "/abs/path/to/agent-console/plugins/govern/plugin.ts", "sha256": "<sha256 of plugin.ts>" }
```

The console process needs `asuite` on its PATH. Usage reads `asuite govern status --json` and `asuite govern report --format json` independently. If either command fails, the panel explains why and still shows the other result. It exposes no actions or commands.

Account pace and Credits each show up to 200 public rows and report how many they omit. Warnings cover every public reading, including those in omitted rows. A warning appears when projected exhaustion precedes reset by more than a day or credits expire within 14 days with more than half the monthly cap unused. Weekly totals cover the past seven days. Tokens include uncached input, cache reads, cache writes and output. The context column shows the share of calls above 200,000 context tokens, calculated from the report's buckets. Stored calls from unavailable sources remain in totals and trigger a notice. Missing readings, including placement decisions absent from the report, appear as unknown.

Versions and upgrades (#26):
- API range: `"apiMin"` and `"apiMax"` (in the registration file and in the manifest) declare the console apis a plugin works with; `"api"` alone means that one api. This console speaks api 1. A plugin whose range does not overlap is listed as invalid with the ranges named.
- Versioned registrations: a tool may write `plugins/<tool>@<version>.json` (semantic version) beside `plugins/<tool>.json`. Per tool the newest one that verifies and loads is used; if it fails to load, the next one is tried; the others are listed as `superseded`.
- No restart needed for a new path: the console re-scans the directory at most every 5 s while a page is open. A module at a path not loaded before (a versioned install such as `releases/<version>/`) serves pages opened after it; an open page keeps the load it started with (System says when a newer one is registered), and every load stays in memory until the console restarts. A module from a package the console already imported from (changed in place, or a file first loaded as a dependency) is not hot-loaded, because the runtime keeps one module per path: the current load keeps serving and System says to restart. If a registration turns stale or disappears, the current load keeps serving and System records the problem once.

Workspace (#203): a tool that works on one directory gets it as `ctx.workspace`. Its installer, or you by hand, names the directory in `$AGENTHUB_HOME/console/workspaces/<tool>.json`; the console never writes this file:

```json
{ "api": 1, "workspace": "/abs/path/to/workspace" }
```

- The file and its directory get the checks of a registration: a regular file of at most 64 KiB, owned by you, not writable by others, with these two keys only (directory mode 0700). `workspace` must be an absolute path of an existing directory; the plugin gets the resolved path.
- Without a file `ctx.workspace` is absent. With an invalid file it is absent too, and the console's log and `acon plugins` name the problem and what to correct (`workspaceProblem` with `--json`); the plugin still opens and should show its own hint. `ctx.features` has `"workspace"` in every console that can pass one, which tells "not set" from "console too old".
- The console reads the file when it opens the plugin, so restart it after a change. A new version of the plugin that is loaded without a restart opens with the file as it is then.
- Keep the path on the server: a plugin must not put it in a manifest, snapshot, link or error message. As a second barrier the console replaces it in the plugin errors it shows in System.
- Pass `workspace` to `registerConsoleConformance` to check a plugin with one set.

Area icons: `manifest.icon` can select a known shell glyph, including `agents`, `memory`, `vault`, `space`, `queues`, `audit`, `decisions`, `research` and `reviews`. A recognized name overrides the tool default. Unknown or omitted names use the tool default if available, otherwise the generic box.

The server shares an in-process snapshot cache between viewers (#105). Its key includes the provider, namespace, tool and canonical snapshot input. Identical concurrent requests normally share one provider call. The default TTL is `min(pollMs / 2, 2000)` ms (`pollMs` defaults to 5000). A plugin can set `panels[].maxAgeMs`, `capabilities.inboxMaxAgeMs`, `capabilities.spaceMaxAgeMs` or `capabilities.queuesMaxAgeMs` to a finite value from 0 to 60000 ms; 0 disables reuse while preserving concurrent-call coalescing. An explicitly declared panel owns its TTL even when its id is `space`; capability TTLs apply only to undeclared reserved panels with the corresponding capability enabled. The fields are additive API 1 options, and conformance checks their bounds.

During one extra TTL of grace, a cached reply can be served immediately while one background refresh runs. A failed refresh retains the last good value during the grace window. Cache diagnostics use `X-Acon-Cache: hit|miss|stale`, `X-Acon-Cache-Age-Ms` and `X-Acon-Sampled-At` (ISO time) response headers, also exposed to configured CORS origins. The cache does not overwrite producer fields: ordinary panel bodies retain producer-owned `stale` and `sampledAt`; principal ports retain their existing public-value projection, and successful Space replies retain their existing allowlisted scene projection (which omits producer top-level `stale` and `sampledAt`). A producer `ok: false` snapshot stays a status-200 reply and is never retained as a cache entry. Every console action and each principal action not declared `readOnly` invalidate that tool's entries before returning, and a provider reload drops the old provider's entries. Principal snapshots have a separate namespace and include the authenticated principal in their canonical input. The current MCP `tools/call` route uses the principal action port; those calls remain actions rather than cached panel reads. A principal tool declared `readOnly` preserves the cache, matching its availability on a read-only node.

The cache holds at most 256 entries and 4 MiB, evicts least recently used entries, and writes nothing to disk. Open the collapsed Snapshot cache section in System to see entry and byte totals and a table of hit, miss and stale counts by tool, panel and namespace. Its p50/p95 provider durations use a rolling window of the last 128 calls; cache hits do not add provider timing samples. Older nodes without these diagnostics remain usable.

Conditional snapshots (#105): each successful snapshot carries an `X-Acon-Version` content hash. A shell can send its last hash in the `X-Acon-Known` request header. Conditional control stays outside the snapshot body and cache key, so producer input remains unchanged, including any producer-owned `known` field. A matching successful value returns `{changed: false}` with the version header. Plugin `after` cursors and producer `changed: false` replies take precedence, including their cursor fields. Version and freshness metadata stay in headers, so producer body fields are unchanged by this protocol. Configured-origin preflight allows `X-Acon-Known`; the H2 transport forwards that request header and exposes the same version/cache/sample-time response headers to the shell; nodes without those headers keep their existing full-reply behavior.

Panel and Space polling use `max(pollMs, 3 * last request duration)`, capped at 60 seconds, with `pollMs` clamped to 2-60 seconds. Per-tool inbox polling uses the same adaptive interval with an `INBOX_MS` (5-second) floor, so it never polls faster than the previous inbox cadence; an omitted tool `pollMs` also uses that fallback. The interval recovers when requests become faster. Hidden tabs start no panel or Space polls, and becoming visible triggers one immediate refresh; existing Mini/Picture-in-Picture inbox behavior is preserved. Inbox sources render as each tool finishes instead of waiting for the slowest source. Each inbox round also rechecks time-dependent snoozes through signature-checked renderers, even when no provider data changes. Room motion uses the client observation time, so repeated cached sample times cannot create false source gaps. Routine SWR reuse remains healthy and does not idle pets or show a refresh-failure warning; only unsuccessful replies mark the source failed.

Run `bun scripts/perf-snapshots.ts` to load registered plugins and print cold and warm provider timings for each declared panel, inbox and Space. It reads the standard `AGENTHUB_HOME`, calls snapshots directly to expose provider cost rather than a cache hit, and closes providers afterward. Treat the output as private operational data; do not commit personal plugin timings or results.

- Inbox: declare `capabilities.inbox` and answer `snapshot({panel: "inbox"})` with `{items: InboxItem[]}`. Verbs run through `action({action: verb.id, id})`. Keep each item's `at` the same across snapshots: snooze and oldest-first order key on it, and conformance checks it. Items with `push: true` come first in their group. Each group shows its first 20 items and a button for the rest.
- Reasons: a verb with `reason: "optional"` or `"required"` makes the console ask for a reason inline and send it as `reason` in the action input; a required reason cannot be sent empty.
- Features (#27): `open(ctx)` receives `ctx.features` from this console: `"inbox.form"`, `"inbox.result"`, `"action.meta"`, `"principal"`, `"queues.v1"` and `"workspace"`. The `"principal"` feature advertises separate principal ports, public JSON projection and `meta.actor`. Send forms and result items only when the matching feature is present; an older console has no `features` and reports both as malformed.
- Choice questions: a verb may carry `form: {questions}` (1-4 questions, 2-8 options each, optional `multiple` and `other: {label?, maxLength?}`; bounds in `VerbForm` and `verbFormProblems` from the conformance module). The peek shows the questions, then a review step when there are several, and sends `action({action: verb.id, id, answers})` with `answers: {[questionId]: {selected: string[], other?: string}}`. The console stores no answer: the tool accepts or refuses it, and on `{ok: false, error}` the console shows the error, refreshes and keeps the person's draft. Keys: `1` focuses the form (or submits from its button), `2` runs the second verb, `h` snoozes; inside the form arrows move, Space toggles and Enter goes on.
- Results: items in the `result` group are finished work to read, shown after reviews and counted apart ("2 results to read"); they do not count for the tab badge or the pet. With `seen: {action}`, the console sends `action({action, id, seenAt})` once per page session when the item's body end has been in view for 1 s in a visible, focused window (the peek), and `explicit: true` from the group's "Mark all read". A row in the list never counts as seen.
- Who acted: with `"action.meta"`, `action(input, meta)` gets `meta: {identity, node, via: "console", actor?: {kind: "person" | "principal", id}}` built from the verified session (`"local"` under `acon ui`; `"access:<subject>"`, `"bearer"` or `"loopback"` under `acon serve`). Console actions get `actor: {kind: "person", id: identity}`; principal actions get identity `"principal:<id>"` and `actor: {kind: "principal", id}` built by the principal dispatcher. The page cannot set it; input keys named `meta` or `actor` stay page data.
- Commands: `manifest.commands` (`{id, title, hint?, action, input?}[]`) appear in the palette under the tool and run `action({...input, action})`, so a destructive command gets the same confirm dialog. `input` may not set `action`, `confirmed`, `fingerprint` or `confirmToken`, and with `capabilities.actions` declared the action must be listed there.
- **Revisions** let the shell skip unchanged snapshots. Set `capabilities.revision: true` and implement `revision(scopes: string[])`. The shell uses the visible panel ID as its scope. Return a string for every requested scope, using `"0"` for unknown or unreadable scopes. Change the opaque token whenever that panel's snapshot can change. Tokens are compared only for equality and have a 200-character limit. The console-session route `POST /p/<tool>/revision` accepts up to 20 unique, nonempty scope strings of at most 200 characters each. It is unavailable through principal ports.

  The visible panel checks its revision at the adaptive polling interval. It fetches on change or revision failure and forces a fresh full snapshot on the first visible poll at or after 60 seconds. Initial display and successful actions also refresh. Providers without this capability retain ordinary polling.

  The poll token is separate from the snapshot cache key. In the current implementation, even with `maxAgeMs: 0`, a second identical request can receive the first request's result if the source changes while it is running. The shell sends `X-Acon-Fresh: 1` for revision-enabled polls to bypass stored and pending reads. The header stays out of plugin input.

- **Direct reads** through `host.snapshot(extra)` return to the caller even after a view change. Capture the full target and revision for each request. Include the selectors the provider needs in `extra`, where they participate in the cache key. Discard late replies after the selection changes or the panel hides.

  The [read-only panel](https://github.com/STAIxBWLB/agent-console/blob/main/test/fixtures/evidence-panel.js) and [provider](https://github.com/STAIxBWLB/agent-console/blob/main/test/fixtures/evidence-plugin.ts) distinguish projects, tasks and environments at the same commit. The panel reads only on `show()` and does not live-update. It passes `revision` as a selector in the snapshot input. The example uses its own `unknown` (no observation), `lost` (work started but the result is unrecoverable) and `withheld` (the source declines to disclose the value) states. Keep these distinct from a successful observation of zero.
- Non-navigation reads: declare `capabilities.reads: ["lineage"]` for additional console snapshot ids, and call `host.snapshot({panel: "lineage", ...})` from the plugin panel. Ids follow `PANEL_ID`, must be unique, cannot collide with panels or reserved `inbox`, `search` and `space`, and never become tabs or navigation targets. Principal snapshots do not accept these ids. Older consoles ignore the declaration and reject the read; a plugin must handle that response. As with other console snapshots, the endpoint is available to authenticated console sessions; the declaration is an allowlist, not isolation between trusted panel modules.
- Panel workers: feature-detect `typeof host.worker === "function"` and use a main-thread fallback on older consoles or if it rejects. A panel module may export `worker(scope)` alongside its default panel export; keep module top-level code free of DOM access. `await host.worker()` creates a same-origin module worker through the console's `/panel-worker.js` shim, then imports the exact pinned panel module URL. Local and serve imports use the session; static imports use the node's existing GET-only resource grant. The module URL is sent to the shim by message, not placed in the worker script URL. The shim accepts one load and only panel-module paths. The worker policy allows scripts from self, plus only configured node origins for static builds; no `worker-src`, `blob:` or `connect-src` is added. No host API or other credential is supplied inside the worker. The returned worker belongs to the panel: call `terminate()` when finished; page closure ends any remaining workers. Startup, import, missing export and 10-second ready-timeout failures terminate the worker, reject with a cause and next step, and appear under System for that tool; later worker errors are recorded without suppressing the event or terminating the worker, leaving that decision to the panel. Reload the page if its pinned plugin version is unavailable. There is no per-panel worker cap.
- Panels: `onSnapshot` fires on each `show()` and then only when the snapshot data changed, so a panel need not diff unchanged polls.
- Search: declare `capabilities.search` and answer `snapshot({panel: "search", q, limit})` with `{hits, total}`.
- Destructive actions answer `{ok: false, needsConfirm: true, preview, fingerprint, changes?, warnings?, verb?, confirmText?}`. The console shows its dialog and calls again with `confirmed: true` and the fingerprint; recompute it and refuse on drift.
- Reversible actions may return `undo: {action, ...}`; the console offers it for 10 seconds.
- Panels run under a strict CSP: no inline scripts or `style=` attributes, nothing from other origins. Style with the `--acon-*` tokens.
- Space: declare `capabilities.space` and answer `{scene: SpaceScene}`. `registerConsoleConformance()` checks the public fields and bounds. The demo plugin includes a three-actor, four-zone fixture; production feeds are supplied by their plugins.

### Annotation queues

Queues appears in the rail when a ready tool offers annotation queues. Choose a queue, inspect the item evidence and save a label to advance. Within the view, use `1`–`8` for the focused question, Enter to submit, `j`/`k` to move and `s` to skip for this session. When the tool offers undo, use its toast button or press `u` within 10 seconds. A refused label keeps your answers. Read-only nodes still show the queue and its evidence.

Declare `capabilities.queues: true` and check `ctx.features?.includes("queues.v1")` before using the queue contract. The authenticated console snapshot route calls `snapshot({panel: "queues", after, queueId?, cursor?})`. This opts the plugin into a console-only read without adding a navigation panel or a `capabilities.reads` entry. A manifest enabling the capability must keep `queues` out of both lists. Existing plugins that use that id without enabling the capability keep their current behavior. Principal snapshots cannot read an opted-in queue.

Return a `QueueSnapshot` with `queues: [{id, title, remaining, total?, hint?}]` and optional `active: {queueId, items, nextCursor?}`. Send the catalog on every successful reply. To request the next page, pair the producer's opaque `nextCursor` with the same `queueId`. Each `QueueItem` includes `id`, ISO timestamp `at`, `title`, a `VerbForm` and `submitAction`. Optional `summary`, `provenance` and `sections` carry text. `reviewDoc` uses the existing `ReviewDoc` format. If the manifest lists `capabilities.actions`, include each `submitAction` there. The console rejects invalid replies before caching, with limits of 20 queues, 100 items per page and 256 KiB of UTF-8 JSON per snapshot. `queueItemProblems`, `queueSnapshotProblems` and `registerConsoleConformance` are available from the conformance module.

Submit with `action({action: item.submitAction, queueId, id: item.id, answers}, meta)` through the existing action route. That route supplies verified `meta.identity`, invalidates cached pages and handles confirmation previews and tokens. Read-only nodes serve queue snapshots and refuse actions before invoking the provider. The owning plugin stores labels and queue progress.

### Producer-owned execution provenance

A bare `{changed: false}` reply (with only an optional `cursor` key) means a conditional no-change response. The shell suppresses background delivery and replays the cached full snapshot after `show()`, or requests `after: 0` when no full snapshot is cached. Any additional key makes the reply a full snapshot, including legacy plugin data that happens to contain `changed: false`.

Lineage and attempt comparison belong to the provider that owns the source records. Use `host.navigate(tool, panel, params)` with explicit owner/project selectors, and render bounded metadata through the existing detail/table/notice kit. Keep origin node, tool, project, exact reference revision/hash and source snapshot hash visible. A comparison has a selection set and source hash, not an invented single-record hash. Keep failed/unknown attempts, retry ancestry and unmeasured costs explicit; descriptive rows do not create a new winner or pooled result.

`ExecutionReferenceV1` is `{v: 1, tool, projectKey, kind, id, revision?, sha256?}`. It is an opaque address, never a URL, asset path, script or authority token. Keep bytes/identity exact, select only a registered owner scope, and never resolve a reference by title, shared path or matching hash. Same-node tool navigation retains its owning node in the static shell; an explicitly qualified `node:tool` names that exact owner. An unavailable or unverified foreign owner must remain unavailable, not fall back to the local same-named tool. Only already authorized diagnostic operators may receive detailed missing/withheld reasons; ordinary callers see the same unavailable result.

Readback receipts used for the synthetic fixtures:

| Source | Shape and ceiling |
| --- | --- |
| [agent-hub H1/T2/T3 contract at b98faa0](https://github.com/STAIxBWLB/agent-hub/blob/b98faa060e579b7b4a7d0097fbbd2be61c4ca963/docs/design/execution-reference.md) ([#1336](https://github.com/STAIxBWLB/agent-hub/pull/1336), [#1341](https://github.com/STAIxBWLB/agent-hub/pull/1341), [#1358](https://github.com/STAIxBWLB/agent-hub/pull/1358)) | Source-owned refs, separate states/strengths, declared-external links, unavailable/changed cursor semantics; pages at most 100 nodes, 200 edges and 256 KiB. A declared task-to-attempt link does not fill the missing dispatch causality observation. |
| [agent-research A1 pages/comparison at e525698](https://github.com/STAIxBWLB/agent-research/blob/e525698dd65f6cbec2a506c784a54318b135b2ad/src/provenance.ts) ([#95](https://github.com/STAIxBWLB/agent-research/pull/95), [#106](https://github.com/STAIxBWLB/agent-research/pull/106)) and [panel readback at defdc11](https://github.com/STAIxBWLB/agent-research/pull/108) | Native attempt ids, current/historical/changed/unavailable states, source-content/ledger-bound cursors, 100/200/256 KiB pages, at most eight selected comparison rows, recorded metrics/digests/costs and no new result authority. |

`test/fixtures/lineage-plugin.ts` and `lineage-panel.js` reimplement synthetic ahub/ares/legacy providers locally; they neither import producer packages nor run producer readers, executors or artifact reads. The ahub fixture renders an H1-shaped page inside its declared Tasks panel; the ares fixture uses declared Lineage/Compare panels. These prove payload shape and console boundaries, not live producer reachability. The hub provider can expose its dedicated `snapshot(panel: "lineage")` read by declaring it in `capabilities.reads`; that producer declaration is a separate follow-up. This fixture does not prove live producer reachability.

Poll only the selected view with its previous numeric `after` cursor. `changed: false` updates the cursor without notifying/rerendering a panel, fetching details or fanning out to other providers; old plugins with full replies still use identical-payload suppression. Fetch subsequent graph pages and source details only on explicit selection, and discard old-generation replies. Reads must not invoke actions. Keep controls at their owner; historical selections are non-actionable, read-only refuses before provider invocation, and a stale confirmation requires an explicit current-record refresh and a new preview/fingerprint exchange.

Focused checks (no real family home or live producer records):

```sh
bun test test/lineage.test.ts test/lineage-shell.test.ts
node scripts/ui-check-lineage.mjs /path/to/lineage-report
```

The browser probe discovers an existing Playwright install (`PLAYWRIGHT_MODULE` can select it); it installs nothing. `PLAYWRIGHT_EXECUTABLE_PATH` can select an existing Chromium/Chrome. It launches isolated H2 nodes and a fresh browser profile, records a JSON report and screenshots, then closes only its fixtures. Run it as the repo's single browser job under the resource policy.

Bounded UI checklist:

- At 375 and 1440 px in both themes, use Tab/Enter for task -> attempt -> comparison -> source evidence. Inspect the images for readable owner/project/hash, partial outcomes, retry/no-new-winner notices and no document overflow; DOM assertions alone are not visual proof.
- Verify exact node b selection with the same ares id, and disabled unavailable/unsupported owner refs; do not infer foreign-node authority from the address. Verify historical, unsupported and normal legacy fallback views.
- Let the next conditional poll finish: focus/render counts and detail counts must stay unchanged. A delayed previous selection cannot replace the current record or cursor. A 505-node synthetic source stays on bounded pages with explicit continuation, and comparison stays within eight records.
- In read-only mode, action refusal must precede a provider call. A stale source/fingerprint cannot write; refreshing the current source and requesting a new preview is a separate explicit path.
- Report source/fixture, hosted CI and actual browser/image inspection separately. Safari/VoiceOver and live producer integration remain unverified unless separately exercised; this probe does not establish them.

### Panel kit

Each panel receives `host.ui`, typed as `ConsoleUi` from `@staix/agent-console/contract`. The kit returns DOM nodes and renders strings as text, including strings containing HTML. Use it through the host; panels do not import shell files. The contract compiles without the DOM lib: its panel types (`PanelElement`, `PanelButton`, `PanelForm`, `PanelNode`) are the DOM's `HTMLElement`, `HTMLButtonElement`, `HTMLFormElement` and `Node` when the consumer has the DOM lib, and the structural `ConsoleElement` and `ConsoleNode` otherwise.

| Method | Result |
|---|---|
| `h(tag, props?, ...kids)` | An element with text or node children; `text` sets text and function-valued `on*` props attach event listeners. |
| `rows(items, render)` | A list of rendered rows, or `null` when the array is empty. |
| `row({title, sub?, onOpen?, chip?, verbs?})` | A row with an open control, optional subtitle, state chip and action nodes. |
| `empty(title, hint?)` | An empty state with an optional hint. |
| `chip(text, tone?)` | A compact state label. |
| `button(label, onClick, {tone?, disabled?}?)` | A `button.btn` with `type="button"`; `tone` is `"primary"` or `"danger"` and adds that modifier. |
| `notice(text, tone?)` | A status notice. Tone `err` uses `role="alert"` (announced at once); other tones use `role="status"`. |
| `form(fields, submit, onSubmit)` | A labeled form; fields are `{name, label, required?, value?}`, submit is `{label, primary?}`, and the callback receives string values by field name. |
| `detail(options)` | The shared detail template: kind/title/state header, whose move, actions, summary, provenance, collapsible sections and mono footer. |
| `table({columns, rows, caption?, sortable?})` | A table with text cells. A column is a `TableColumn`: `{key, label, align?: "start" \| "end", format?: "text" \| "number" \| "percent"}`. Header buttons sort stably (ascending, then descending) and set `aria-sort`; `sortable: false` turns this off. |
| `bars({items, max?, caption})` | Horizontal SVG bars; items are `{label, value, target?}` and `target` draws a marker. `max` defaults to the largest value or target. |
| `spark({values, caption})` | A small SVG line with a low/high/last summary. |
| `img({asset, alt})` | An image of this plugin's asset (PNG, JPEG or WebP). |
| `frame({asset, title})` | A same-origin frame of this plugin's asset, for PDF or text. |
| `link({asset} \| {panel, params?}, text)` | A link to this plugin's asset (opens in a new tab) or to one of its panels. |
| `review({doc, threads, onComment, onPlacement?})` | A review of a `text`, `prose`, `diff` or `pages` document. For `pages`, drag a rectangle on a page, or Tab to a page button and press Enter for a whole-page comment. Select a range (pointer, or a gutter with Shift+Up/Down, then Enter), write a comment and the kit calls `onComment({anchor, body})`; send it to your tool with `host.action()` and throw (or reject) when the result is not `ok`, so the kit keeps the draft and says the comment was not sent. Existing threads show as gutter marks or, when they cannot be placed, in a strip above the view. |
| `visual(payload)` | A `mermaid` diagram in a sandboxed frame, `comparison` cards, a `table` (through `table`) or a `beforeAfter` pair (text, or an asset through `img`). See "Visuals". |

Table and charts are built by the shell from attributes and CSS classes, so they need no CSP change. Each chart has the caption as its accessible name and a text equivalent: bars show each value (and target) as text, and spark carries a visually hidden list of values. Inputs are bounded: 500 rows and 12 columns per table, 50 bar items and the last 365 spark points. Larger input is cut and a `ui-notice` states how much is shown. `tableColumnProblems(columns)` from `@staix/agent-console/conformance` checks a column list.

`h` accepts these tags: `div`, `span`, `p`, `strong`, `em`, `small`, `code`, `pre`, `section`, `article`, `header`, `footer`, `h1`, `h2`, `h3`, `h4`, `ul`, `ol`, `li`, `dl`, `dt`, `dd`, `button`, `input`, `textarea`, `select`, `option`, `form`, `label`, `fieldset`, `legend`, `details`, `summary`, `time`, `hr`, `br`.

Its attributes are `class`, `text`, `id`, `title`, `role`, `tabindex`, `type`, `name`, `value`, `placeholder`, `required`, `disabled`, `readonly`, `checked`, `multiple`, `autocomplete`, `maxlength`, `min`, `max`, `step`, `for`, `open`, `datetime`, plus `aria-*` and `data-*`. Event props such as `onclick` accept functions only. Unsupported tags or attributes throw `TypeError`; URL attributes, `style` and string event handlers are unsupported.

`Tone` is `"ok" | "warn" | "err" | "neutral"`. `detail` accepts `kind` and `title`, optional `state: {text, tone?}`, `whoseMove: "you" | "agent"`, `actions`, `summary`, `provenance: {label, value, at?}[]`, `sections: {title, body, open?}[]` and `footer: string[]`. Sections start collapsed unless `open` is true; section strings are text, while node bodies can contain other kit elements.

```js
export default (host) => {
  const { ui } = host;
  host.onSnapshot((snapshot) => {
    const rows = ui.rows(snapshot.notes ?? [], (note) => ui.row({
      title: note.title,
      sub: note.status,
      onOpen: () => host.navigate(host.tool, "notes", { id: note.id }),
      verbs: [ui.button("Delete...", () => host.action({ action: "delete", id: note.id }), { tone: "danger" })],
    }));
    host.mount.replaceChildren(rows ?? ui.empty("No notes", "New notes will appear here."));
  });
  return { show() {}, hide() {}, destroy() { host.mount.replaceChildren(); } };
};
```

With focus on kit rows inside a panel, `j` and `k` move between rows and `Enter` opens the focused row. Form input keeps its normal typing behavior. Run actions through `host.action()` so destructive actions keep the shell's confirmation flow.

### Plugin assets

A provider may implement `asset({id})` and answer `{bytes: Uint8Array, mime, name}`, or `null` for an unknown id. The console serves it at `GET /p/<tool>/asset?id=<id>` with the same Host, Origin and session checks as other plugin routes (and the `acon serve` authentication), plus `X-Content-Type-Options: nosniff`, a `Content-Disposition` filename and a framing policy of same origin only. A cross-site fetch gets 403, an unknown id 404.

- Types: `application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain` and `text/csv` are served inline; `image/svg+xml` is served only as an attachment. Any other type gets 415. Declared `image/webp` must have RIFF/WEBP magic bytes regardless of the filename; a mismatch gets 502 as an invalid plugin answer.
- Size: 32 MB per asset by default (`ServerOptions.assetMaxBytes`); larger answers get 413.
- Panels reference assets only through `ui.img`, `ui.frame` and `ui.link`, which build the URL from the panel's own tool and an id. URLs, other tools and other link targets throw `TypeError`; `h` still has no `a`, `img` or `iframe`.

A plugin without `asset` behaves as before. Pass `assets: [ids]` to `registerConsoleConformance` to check that those ids answer a served type.

### Review anchors

`ui.review` builds and places `ReviewAnchor` values from `@staix/agent-console/contract`; acon never stores an anchor or writes a file. The owning tool stores anchors unchanged and stays the authority.

- Documents: `{kind: "text" | "prose", path, text, contentHash, projection?}`, `{kind: "diff", path, unified, contentHash}` or `{kind: "pages", path, pages: [{asset, width, height, label?}], contentHash?}`. Prose splits paragraphs on blank lines and shows Markdown as its source. All text renders as text. Up to 512 KB or 20,000 lines; more is cut with a notice.
- Pages: each page is one of this plugin's image assets (PNG, JPEG or WebP) under the existing asset route and limits, loaded lazily; no new CSP source. A new anchor has one `{kind: "page", page, rect?}` selector: `page` is 1-based and `rect` is `[x0, y0, x1, y1]` normalized to the page (0 to 1, x0 < x1, y0 < y1); without `rect` the comment is on the whole page. Pointer drag selects a region; page buttons move with Up/Down/Home/End, and Enter comments on the whole page. Threads show as region outlines and a count on their page; a thread whose page is gone, or on another path, goes to the strip. At most 100 pages render, with a notice; `onPlacement` reports `via: "page"`. A thread whose `contentHash` differs from the document's (made on another render) is unplaced, since the same page number may show other content. On touch screens a drag pans the page, so touch gives whole-page comments; region selection needs a mouse or pen. In-browser PDF rendering, text inside page images and mapping a region to source lines are out of scope.
- `contentHash` is the lowercase hex sha256 of the text the anchor was made against: the projected text when `projection` is set, else the raw file bytes.
- A new anchor has `lineRange` and `textQuote` (`exact` up to 2000 characters, `prefix`/`suffix` up to 64); a diff selection adds `diffHunk` and `side`. The kit displays but does not create `structural` and `region`; `page` is created only for `pages` documents.
- Placement: with the same `contentHash`, by `lineRange`; otherwise by a single `textQuote` match, with `prefix`/`suffix` breaking ties; otherwise unplaced. An ambiguous quote, a different projection, another path or an unknown selector kind is unplaced, never guessed. `onPlacement` reports `{threadId, placed, via: "hash" | "quote" | null}` per thread.
- Keyboard: Tab to the gutter, Up/Down/Home/End to move, Shift+Up/Down to extend, Enter to comment, Escape to clear.
- Bounds: 1 to 4 selectors per anchor, body up to 4000 characters, 200 threads per view. `reviewProblems(threads)`, `reviewThreadProblems`, `reviewAnchorProblems` and `reviewDocProblems(doc)` from `@staix/agent-console/conformance` check them. `registerConsoleConformance(plugin, {reviewDocs: [{panel, params?, pick}]})` checks each picked document and that every page asset is a served image.
- Shared cases: `test/fixtures/review/cases.json` ships with the package so other tools (agent-hub) can run the same valid and invalid anchors, threads and hash cases; `expandReviewCase` and `reviewCaseValue` expand its compact `<N x c>` and `repeat` forms.

### Visuals

`ui.visual(payload)` takes a `VisualPayload` from `@staix/agent-console/contract`:

- `{kind: "mermaid", source, title?}`: the diagram renders only inside an `<iframe sandbox="allow-scripts">` served at `/visual/frame`. The frame has an opaque origin (no cookies, no storage, no access to the console) and its own CSP, `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`, which has no `connect-src`, so it cannot fetch anything. The console sends `{source, theme}` by `postMessage` and accepts only `{ok, height}` back from its own frame; the height is clamped to 80-2000 px. Mermaid runs with `securityLevel: "strict"`; the result is shown as an `<img>` of the SVG (a data URL), and the frame's own styles come from `/visual/frame.css`. `'unsafe-inline'` is there only for Mermaid's own measuring during render. The frame loads when the visual scrolls into view and is reused per panel. An empty or invalid source, a source over 20 KB, or a render over 5 s shows the source as text with a notice.
- `{kind: "comparison", title?, options}`: 2 to 6 options, each `{title, summary?, pros?, cons?, recommended?}` with at most 10 pros and 10 cons. The recommended option is marked by text and a double border, not color alone.
- `{kind: "table", caption?, columns, rows}`: the same as `ui.table`.
- `{kind: "beforeAfter", caption?, before, after}`: each side is `{text}` or `{asset, alt}` (a plugin asset, see "Plugin assets"); sides stack below 768 px.

The only CSP addition for visuals is the console's `frame-src 'self'`, shared with plugin assets. Mermaid follows the [vendored browser assets policy](#vendored-browser-assets): `@mermaid-js/tiny` 12.2.0 (2,811,424 bytes, MIT) ships in `shell/vendor/mermaid/`; `bun scripts/vendor-mermaid.ts` regenerates it and `bun scripts/vendor-mermaid.ts --check` verifies it. Shell icons follow the same policy: `@tabler/icons` 3.50.0 (MIT) outline path data ships in `shell/vendor/icons/`; `bun scripts/vendor-icons.ts` regenerates it from a fixed name list and `--check` verifies it.

Shared conformance data is exported as `VISUAL_CASES` (and type `VisualCase`) from `@staix/agent-console/visual-cases`. The list, payloads and verdicts are recursively frozen and have no runtime imports or DOM globals. Each entry is `{id, payload, expected: {valid: true} | {valid: false, field}}`; field paths use the same notation as `tableColumnProblems`, such as `columns[0].key`. Consumers run each payload through their validator and compare the verdict and failing field. An invalid contract case may still render: acon cuts oversized lists, falls back to source text for Mermaid, and throws for invalid asset ids or an unknown kind. Asset ids allow up to 512 UTF-16 code units. Its renderer tests exercise every shared case. The Mermaid bound counts UTF-16 code units (`source.length`), not encoded bytes; captions have no acon length bound (long-caption cases are valid). Extra consumer text or total-size ceilings remain consumer policy.

### Public styling contract

The Maru palette supplies paper, ink and seal colors through the existing `--acon-*` color tokens in both light and dark modes. Panels read active values from `host.theme.tokens`. Palette changes notify `host.onTheme` listeners even when the mode stays the same.

Panels may use these classes. Modifiers apply only with their base class:

- Lists and rows: `rows`, `row`, `row-main`, `row-text`, `row-title`, `row-sub`, `row-verbs`, `ui-rows`, `ui-row-open`.
- Controls and status: `btn` with `primary` or `danger` (what `ui.button` renders); `chip` with `ok`, `warn`, `err` or `accent`; `notice`; `ui-notice` with `ok`, `warn` or `err`.
- Containers and text: `empty`, `card`, `mono`, `ui-form`, `ui-field`.
- Details: `ui-detail`, `ui-detail-head`, `ui-detail-kind`, `ui-detail-move`, `ui-detail-actions`, `ui-detail-summary`, `ui-provenance`, `ui-detail-section`, `ui-detail-body`, `ui-detail-footer`.
- Tables and charts: `ui-table-block`, `ui-table-wrap`, `ui-table`, `ui-sort`, `ui-chart`, `ui-bars`, `ui-bar`, `ui-bar-label`, `ui-bar-value`, `ui-bar-track`, `ui-bar-fill`, `ui-bar-target`, `ui-spark`, `ui-spark-summary`, `ui-spark-line`, `ui-sr` (visually hidden).
- Assets and links: `ui-img`, `ui-frame`, `ui-link`.
- Review: `ui-review`, `ui-review-doc`, `ui-review-text`/`prose`/`diff`, `ui-review-unit`, `ui-review-gutter`, `ui-review-src`, `ui-review-add`, `ui-review-del`, `ui-review-hunk`, `ui-review-meta`, `ui-review-selected`, `ui-review-has-thread`, `ui-review-mark`, `ui-review-strip`, `ui-review-unplaced`, `ui-review-quote`, `ui-review-thread`, `ui-review-thread-body`, `ui-review-status`, `ui-review-box`, `ui-review-target`, `ui-review-input`, and for pages `ui-review-pages`, `ui-review-page`, `ui-review-page-head`, `ui-review-page-btn`, `ui-review-page-canvas`, `ui-review-page-img`, `ui-review-page-overlay`, `ui-review-page-mark`, `ui-review-page-selection`.
- Visuals: `ui-visual`, `ui-visual-mermaid`, `ui-visual-frame`, `ui-visual-source`, `ui-visual-comparison`, `ui-visual-options`, `ui-visual-option` with `recommended`, `ui-visual-recommended`, `ui-visual-points` with `pros` or `cons`, `ui-visual-before-after`, `ui-visual-pair`, `ui-visual-side`, `ui-visual-text`.

The public CSS tokens are:

- Surfaces and text: `--acon-bg`, `--acon-surface`, `--acon-surface-2`, `--acon-line`, `--acon-line-2`, `--acon-line-control`, `--acon-text`, `--acon-text-2`.
- Accent and status: `--acon-accent`, `--acon-accent-soft`, `--acon-accent-text`, `--acon-on-accent`, `--acon-ok`, `--acon-ok-soft`, `--acon-warn`, `--acon-warn-soft`, `--acon-err`, `--acon-err-soft`, `--acon-focus`.
- Spacing: `--acon-space-1`, `--acon-space-2`, `--acon-space-3`, `--acon-space-4`, `--acon-space-5`, `--acon-space-6`.
- Shape and motion: `--acon-radius-1`, `--acon-radius-2`, `--acon-radius-3`, `--acon-shadow`, `--acon-ease`, `--acon-ease-out`, `--acon-duration-fast` (160 ms), `--acon-duration-normal` (300 ms), `--acon-duration-slow` (800 ms), `--acon-scrim`.
- Fonts: `--acon-font-ui`, `--acon-font-mono`.
- Type sizes: `--acon-text-2xs` (11), `--acon-text-xs` (12), `--acon-text-sm` (13), `--acon-text-md` (14), `--acon-text-base` (15), `--acon-text-lg` (16), `--acon-text-xl` (17), `--acon-text-2xl` (22). Values are rem, with the listed pixel equivalents at the default 16 px browser font size; spacing stays in px.

Radius rule: chips and `kbd` use `--acon-radius-1`; controls and rows use `--acon-radius-2`; sheets, dialogs and cards use `--acon-radius-3`. Counts are pills; circles and the 2 px stale-status dot are shape cues. `--acon-line-control` provides at least 3:1 contrast against the control surfaces in both themes; `--acon-line` and `--acon-line-2` retain their divider values. `--acon-scrim` adapts the modal backdrop to the theme. `--acon-ease` retains its existing combined duration/curve; new motion can use a duration token plus `--acon-ease-out`. Private `--shell-z-*` layer tokens are not part of this public contract.

Use the tokens in a plugin's own CSS for light and dark themes. `host.theme.tokens` exposes the color tokens; other tokens are available as CSS custom properties. Shell selectors outside the documented public classes are private and may change.

Check a plugin with the conformance suite:

```ts
import { registerConsoleConformance } from "@staix/agent-console/conformance";
registerConsoleConformance(plugin, { destructive: [{ action: "delete", id: "x" }] });
```

## Vendored browser assets

The published package pins `@staix/cli-output` 0.1.6 as its sole runtime dependency for the CLI. Other `src/` imports remain builtins (`node:`, `bun:`, `bun`) and relative files. Third-party browser assets may ship in `shell/vendor/` under these conditions:

- The source package is an exact `devDependencies` pin in `package.json`, never a runtime dependency.
- `scripts/vendor-<name>.ts` deterministically copies only the files the shell uses.
- A `manifest.json` records the package name, version and license, plus each shipped file's source path, byte count and SHA-256. `test/vendor-<name>.test.ts` pins those hashes and checks deterministic regeneration.
- The upstream license text ships in a `NOTICE` beside the files. Allowed licenses are MIT, ISC, BSD-2-Clause, BSD-3-Clause and Apache-2.0, plus OFL-1.1 for fonts only.
- Assets are served from the console origin only. Vendored code must not use a CDN, runtime network access, telemetry or `eval`. Loading from another origin remains forbidden for CSP, credential-free static builds and private-network use.
- Each asset over 100 KB loads lazily on first use. State any change to the total size of `shell/vendor/` in `CHANGELOG.md`.
- Code running in the shell document has the shell's authority, including tab credentials. Review each version bump like first-party code. A library that parses untrusted input runs in a sandboxed frame, as Mermaid does.

New libraries go in `shell/vendor/<name>/`. Three.js keeps its existing root layout. `bun scripts/check-boundary.ts` checks every vendor manifest's exact devDependency pin, allowed license and adjacent NOTICE; the vendor scripts, hash tests and review enforce the other conditions.

## Develop

```sh
bun install --frozen-lockfile
bun run check   # typecheck, boundary, README facts, doc stamps, tests, pack dry-run
```

README blocks between `<!-- facts:<name> -->` and `<!-- /facts:<name> -->` are generated: `bun scripts/readme-facts.ts` fails when one differs from `package.json`, `src/contract.ts`, `src/cli.ts` or the producer table in the script, and `--write` rewrites them. Edit the prose around them by hand. `docs/verified.json` records, per document, the commit its prose was last read against and the source paths it describes; `bun run --no-install check-docs` warns about a document whose paths changed after its stamp, and `--require-fresh` turns that into an error.

Before UI PRs, run `node scripts/ui-check.mjs`. It finds an existing Playwright install at run time, starts isolated fixture servers and writes screenshots plus `ui-check/report.json`. It checks 375/768/1024/1440 px, both themes and 100%/200% text, including Space with two tools, an explicit synthetic pet/pack and a no-pack fallback. Touch contexts at 768 and 1024 px (`pointer: coarse`) in both themes check that every button, rail link, tab, option and input is at least 44 px tall. Mini (`#/local/mini`) is captured in every cell, at the 320x440 pop-out size (light and dark, 100% and 200% text, rendered in the page, not a Picture-in-Picture window) and once with no pack and the pet off; it checks the pet sprite, Tab order with visible focus over item and footer buttons, and that a pet-less Mini requests nothing under `/pets/`. It checks namespace keys, roster parity, navigation and unchanged-poll DOM writes. It exits non-zero on browser errors, text clipping (including the search label), overlap or horizontal overflow. It also checks that nothing covers the selected tab label and that edge fades are off when no tab is hidden. It also checks that the skip link is completely offscreen until focused, reachable by keyboard and moves focus to main when activated. Playwright is a development tool supplied by the person running the check, not a package dependency or CI gate.

The full probe also runs a two-node static-shell matrix at 375/1440 px in both themes and text sizes, checking node ownership, auth, offline and origin-refused states. `--static-only` runs that focused matrix. `--visual-only` runs an isolated `acon serve` Mermaid probe in light/dark themes, checking initially hidden frames with natural scheduling and suspended frame callbacks, malformed-source fallback, the source cap, and a theme change while the panel is hidden, which must redraw in the new theme at full height once the panel is shown.

Use `PLAYWRIGHT_MODULE` for an absolute Playwright or playwright-core module path, `PLAYWRIGHT_EXECUTABLE_PATH` for an existing Chromium executable, and `BUN_BIN` for Bun when it is not on PATH. `--output <dir>` changes the artifact directory; `--baseline <report.json>` compares 100% text metrics against an earlier run (1 px tolerance). `--force-overflow` is a negative control and must exit non-zero; `--visual-only` has no overflow control and refuses it. An isolated server that does not answer `/healthz` within 10 s stops the probe with its stderr tail. Use the workspace's remote runner when local browser workloads are deferred.

`--dev-tracker-only` exercises Dev Tracker with 1,024 synthetic items, both layouts, filtering and pagination, and keyboard add, cancel, move and reload. Use `--force-overflow` with it to verify that the layout check catches a broken page.

`--space-tracker-only` runs the Tracker matrix (375/768/1024/1440 px, light/dark, 100%/200% text): columns, Done disclosure by width, github.com-only ref chips, no horizontal page scroll or clipped card text, keyboard reach with visible focus, and `q=` across reload and Back. The full run and `--space-views-only` include it.

`--space-views-only` runs the Room/3D camera checks at 375 and 1440 px in both themes and 100%/200% text. It verifies lazy vendor requests, preserved focus order, projected overlay centres within 8 px after rotation, model loading, context-loss and absent-WebGL2 fallbacks, and zero additional canvas renders across a settled 10-second window. Depth-ordered scene buttons can occlude each other in projected views; their geometry and equivalent keyboard/roster access are checked separately from the shell's normal strict overlap checks. The full run includes both view and motion checks. For a separate published-art compatibility run, use `--space-views-only --art-root <directory>` with explicit `assets/` and `pets/` subdirectories; the probe never scans a real agent home.

Three.js 0.187.0 follows the [vendored browser assets policy](#vendored-browser-assets). To update it, change the version in `package.json` and `scripts/vendor-three.ts`, install it, then run `bun scripts/vendor-three.ts`. The script walks the module/GLTFLoader import graph and rewrites imports to relative paths using the installed TypeScript parser. Update the literal hashes in `test/vendor-three.test.ts` after reviewing the upstream change. The package dry-run reports the vendor size.

`--space-motion-only` runs the focused Space motion regression context. It changes public fixture facts through intercepted snapshot responses, checks actual CSS transitions and message consumption, and holds responses until the real snapshot gap exceeds 3 seconds. The normal full run includes this check as well as the viewport matrix.

Record a real macOS Safari/VoiceOver pass in the PR for inbox, peek, palette and confirm: focused element, announced role/name/state, keyboard result and any finding. DOM checks do not substitute for VoiceOver announcements; the owner decides whether a VoiceOver finding blocks merge.

## Release

A `v*` tag equal to `v` plus the `package.json` version publishes through `.github/workflows/release.yml`. The tag needs a dated `## [VERSION] - YYYY-MM-DD` section in `CHANGELOG.md`. Linux and macOS stage a tarball and its SHA-256 manifest, run `bun run check`, and smoke-test the staged package in a clean prefix. The publish job uploads that same Linux tarball with npm OIDC trusted publishing and provenance, and no npm token is used. It runs only when the repository variable `NPM_PUBLISH_ENABLED` is `true`, and only after a reviewer approves the `npm-production` environment. The trusted publisher is configured on npm for repository `STAIxBWLB/agent-console`, workflow `release.yml` and environment `npm-production`. A GitHub release with the CHANGELOG section and the tarball follows, and, when the `SITE_DISPATCH_TOKEN` secret is set, a `product-release` dispatch to STAIxBWLB/agent-hub-site (a failed dispatch does not fail the release). Never move a release tag or reuse a published version.

Create release tags only with `scripts/release-tag.ts`, never by hand. On a release branch, `bun scripts/release-tag.ts bump <version>` sets `package.json`, adds a dated CHANGELOG section under Unreleased and refreshes the README facts; merge that through a PR. Then, on a clean checkout of `origin/main`, `bun scripts/release-tag.ts tag --push` refuses an existing tag, a version mismatch or a missing dated entry, and only then creates and pushes `v<version>`. The release workflow's first job (`gate`) runs `bun scripts/release-gate.ts` on the tag commit before anything publishes: the tag must equal the version, the commit must be on `main` with a dated CHANGELOG entry, and the commit's push `Check` run must finish green within 20 minutes, else the release fails. The GitHub release step retries API calls on 5xx and 429 with a short backoff. Pull requests and `main` pushes report one aggregate check, `ci-ok`, which fails unless every applicable gating job succeeds. Pull requests also run the pinned closing-reference check. `ci-ok` is the only check to require on `main`.

Before tagging, run `bun scripts/readme-facts.ts --write` after the version bump, then `bun run --no-install check-docs`. For each stale document, reread it against the source on `origin/main`, fix it, and set its `verifiedAgainst` in `docs/verified.json` to that `origin/main` commit (never a branch commit, which a squash merge drops). The release workflow runs `bun run --no-install check-docs --require-fresh` on the tagged commit and refuses to publish while any document is stale.

License: MIT

## AGENTS.md background

- The #133 migration permits only the exactly pinned CLI output package as a runtime dependency; other `src/` imports remain constrained by the boundary check.
