# Completion Chime

`@local/completion-chime` — a small browser-side plugin that sings when work finishes.

DSH ships no completion sound: the desktop shell only flashes the taskbar icon / bounces the
dock, and its one `Notification` is mandatory-update-only and `silent: true`. This plugin adds
the missing audio cue inside the Web GUI — and, since **0.2.0**, an optional OS notification
(toast) for the same three events.

## What it does

It plays a short synthesized tone in the browser tab when:

| Event | Tone | Signal it rides on |
| --- | --- | --- |
| A session's turn ends (the answer is done) | rising E5→A5 with a low undertone | `ctx.uiSession.sessionStatus` — `running: true → false` |
| An approval or a question is waiting for an answer | bright high ping | `ctx.uiSession.sessionStatus` — `pendingInteraction` appears |
| A background job settles | rising pair (completed) / falling pair (failed, killed) | `ctx.jobs.state` row transition to `completed` / `failed` / `killed` |

Everything comes from public shipped client services — no patching of DSH internals, no DOM
scraping, no polling loop.

## Settings

DSH does **not** auto-generate a form from a plugin's `Config` schema — the shipped configuration
pages are hand-written React that register into the Plugins page. This bundle ships such a card
itself: the browser half registers into the page's `plugins.bundle.config` slot under the package
name, so **Plugins → Completion Chime** shows a configuration block between the description and
the Enable / Restart / Uninstall row.

| Control | Writes | Effect |
| --- | --- | --- |
| Volume slider (0–100 %) + `reset volume to 50 %` | `volume` | Master gain; the value commits on release / blur, and a slider drag previews at that loudness via the test buttons |
| `test: turn end` / `job done` / `job failed` / `waiting` | — | Plays the pattern at the slider's current loudness, so loudness can be tuned by ear |
| `Chime enabled` | `enabled` | Master switch |
| `Only when this window is unfocused` | `onlyWhenUnfocused` | Stay silent while this window has keyboard focus |
| `Turn end` | `turnEnd` | Chime when a turn ends |
| `Background job settles` | `jobEnd` | Chime when a background job settles |
| `…only when the job did not finish cleanly` | `jobEnd.onlyUnfinished` | Jobs: chime only on `failed` / `killed` |
| `Approval or question waiting` | `waiting` | Chime when an approval/question waits |
| `Desktop notification (toast)` section | `toast` | See [Desktop notifications](#desktop-notifications-0-2-0) |
| `test: toast` | — | Fires one notification immediately (needs granted permission); reports why it could not |

The schema behind it (namespace `completion-chime`, Host `Config`) — settings forms expose only
`volatile()` fields at fixed object paths, and a volatile field may not sit inside an enclosing
volatile one. Group objects are therefore the volatile fields and their leaves are plain, so the
card's whole-group writes address an exposed field exactly and are re-read in full on change
without a restart. (0.2.0 marked the group *leaves* volatile instead, so whole-group writes
addressed a non-exposed field and were silently refused — the checkbox bug fixed in 0.2.1.)

| Field | Default | Effect |
| --- | --- | --- |
| `enabled` | `true` | Master switch |
| `volume` | `0.5` | 0–1 master gain |
| `onlyWhenUnfocused` | `false` | Stay silent while this window has keyboard focus |
| `turnEnd.enabled` | `true` | Chime when a turn ends |
| `jobEnd.enabled` | `true` | Chime when a background job settles |
| `jobEnd.onlyUnfinished` | `false` | Jobs: chime only on `failed` / `killed` |
| `waiting.enabled` | `true` | Chime when an approval/question waits |
| `toast.enabled` | `false` | Also raise an OS notification beside the chime |
| `toast.turnEnd` | `true` | Toast on turn end |
| `toast.jobEnd` | `true` | Toast when a background job settles |
| `toast.waiting` | `true` | Toast when an approval/question waits |

Nested objects are written whole (`{ enabled }`, `{ enabled, onlyUnfinished }`,
`{ enabled, turnEnd, jobEnd, waiting }`) because the
settings document replaces the field it is given. The Host folds a refused write into the shared
mirror instead of rejecting the promise, so a resolved `set()` proves nothing: since 0.2.1 the card
re-reads the snapshot after every write and reports `saved` only once the mirror carries the value,
otherwise `refused by Host: value stayed …` inline next to the controls. A read-only settings
document is reported too; the card renders nothing at all if the slot service or React is
unavailable, and can never take the chime down with it.

Editing a **non**-volatile field restarts the plugin; volatile ones update in place.

Verified on this machine (DSH 0.2.2-rc.5 desktop): a write from the card **persists** — it lands in
the profile patch layer as

```yaml
- id: completion-chime
  name: "@local/completion-chime"
  config:
    volume: 0.75
```

and is read back on every reload, so `.volatile()` costs nothing on durability. `~/.dsh/profiles/desktop/cordis.patch.yml`
is the file to read when auditing what the card actually wrote.

## How the sound is made

DSH contains no audio asset (verified across the shipped tree: 0 files with
`.mp3/.wav/.ogg/.m4a/.aac`), so the chime is synthesized at runtime with Web Audio —
short sine partials with an exponential envelope, no external file, no network.

Chromium blocks audio until the page receives a user gesture. If a chime is due before any
click or keypress, it is queued (up to 30 s) and played on the first gesture.

## Desktop notifications (0.2.0)

Opt-in, **off by default**: installing 0.2.0 changes nothing until `toast.enabled` is ticked.

| | |
| --- | --- |
| Mechanism | the page's own `Notification` API — `new Notification(title, { body, tag, silent: true })` |
| Dependencies | none. No `electron` import, no Host process, no OS-specific helper |
| Works in | the DSH desktop shell **and** a plain browser tab — the same code either way |
| Permission | card readout `notification permission: granted / default / denied / unsupported` |
| Asking | ticking the toast switch asks inside that click (Chromium requires a gesture); so does `test: toast`. A toast enabled from another window asks on the next `pointerdown` / `keydown` |
| Dedupe | `tag: 'completion-chime-<kind>'` — a burst replaces its own toast instead of stacking |
| Click | focuses the DSH window, then closes the toast |
| Text | ASCII English: the OS renders it directly, never through the translation relay |

Honest caveats:

- `silent: true` keeps *our* audio out of the notification, but on Windows the toast itself may
  still play the system sound. If the double cue is unwelcome, set the chime volume to `0 %` and
  keep the toast, or untick `Chime enabled`.
- Focus assist / Do not disturb can swallow toasts — that is the OS deciding, not this plugin.
- In a plain browser the notification belongs to the *browser*, so the browser needs the site
  allowed; `127.0.0.1` is a secure context, so the local GUI qualifies without HTTPS.
- Toast and chime share `onlyWhenUnfocused` and `enabled`, so one window that is focused stays
  quiet on both channels.

Why this shape: the alternative routes need something on the receiving PC — a Host half that pokes
Electron's `win.flashFrame(true)` (route A1, needs the desktop shell plus an unproven `electron`
import resolution) or a PowerShell shim calling `user32.dll!FlashWindowEx` (route A2, Windows only).
The notification route needs nothing beyond the browser already providing, which is why it ships
first and stays the default.

## Known limits

- **The turn-end tone cannot tell success from error.** The browser status feed carries only
  `running`, not the `turn/end` reason (`completed` / `error` / `aborted` / `max-tokens`).
  A failed turn still chimes the same way; the failure is visible in the conversation.
- **Job chimes need the session to have been active in this window.** Job rows only stream for
  sessions someone watches, so the plugin watches a session after it runs here and releases it
  10 minutes after its last activity. A job that settled before this tab opened stays silent.
- **Every open tab plays its own chime.** Two windows on the same session, two chimes.
- The plugin changes nothing on the Host side except publishing the settings schema.

## Console hook

`window.__completionChime` exposes `kinds`, `config()`, `play(kind)`, `form()`,
`set(key, value)`, `notify(kind, detail)`, `permission()` and `askPermission()`, where `kind` is
one of `turnEnd`, `jobDone`, `jobFailed`, `waiting` — handy for
checking that audio works and for reading the settings document straight from DevTools:

```js
__completionChime.play('waiting')
__completionChime.config()                      // effective values this tab sees
__completionChime.set('volume', 0.3)            // same write the slider performs
__completionChime.permission()                  // 'granted' | 'default' | 'denied' | 'unsupported'
__completionChime.notify('turnEnd')             // true if a toast object was created
```

If the card is missing, `__completionChime.form()` is the place to look: a resolved form means the
settings half is fine and the problem is the slot registration.

## Files

| File | Role |
| --- | --- |
| `package.json` | Bundle metadata: `dsh.bundle.patch`, `dsh.client` (platform `web`, immediately, inject incl. `dsh-client-ui-slots` for the config card) |
| `cordis.patch.yml` | Profile entry row `completion-chime` → `@local/completion-chime` |
| `index.js` | Host: `Config` schema (group objects are the volatile fields, leaves plain) + empty `apply` |
| `client.js` | Browser module: the detectors, the synth, and the `plugins.bundle.config` card |
| `icon.svg` | Plugin card icon |
