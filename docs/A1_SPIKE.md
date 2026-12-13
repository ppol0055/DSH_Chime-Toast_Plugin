# A1 spike — taskbar flash from the Host half (route A1)

Preparation only. **Nothing here is wired into the plugin yet.** Route C (the page's own
`Notification` API, shipped in 0.2.0) stays the default because it needs nothing on the receiving
PC; A1 needs the Electron desktop shell *and* one unproven assumption checked first.

## What A1 would do

Call the same API the desktop shell already uses for its mandatory-update nag:

```js
const win = electron.BrowserWindow.getAllWindows()[0]
win.flashFrame(true)   // taskbar flash (Windows) / dock bounce (macOS)
```

Measured on this install (DSH desktop 0.2.2-rc.5, `E:\AI\DeepSeekHarness\resources\app.asar`):
`flashFrame` appears exactly **twice** in the whole shipped tree, both inside the mandatory-update
dialog (`parent.flashFrame(true)` plus `app.dock.bounce("informational")` on macOS and a
`silent: true` `Notification`). The capability exists and is already exercised; DSH just never
calls it for session events.

## Why the flash must come from the Host half

| Surface | Measured state |
| --- | --- |
| `DESKTOP_IPC` channel table | `fileSave`, `clipboardImageRead`, `shortcuts*`, `boot`, `enterWorkspace`, `onboarding*`, `bootFailed`, `browserAcquire/Release/OpenRequested`, `directoryPick`, `fileDrag*`, `deviceInfo`, `localeBootstrap/Changed`, `updatesChannel*`, `nativeThemeSet`, `windowFullscreen`, `windowsAppearance/Menu` — **no attention / flash channel** |
| Preload surface | `dshOnboarding`, `__DSH_DIRECTORY_PICKER__`, `__DSH_HOST_PATHS__`, `dshDesktopBoot` — nothing that asks the shell to flash |
| Consequence | a browser-only half cannot reach `BrowserWindow`; it needs either an IPC channel that does not exist (route B = patching `lib/main.js`, 21,786 lines, rejected) or code running inside the Electron main process = the plugin's Host half |

The Host half runs *inside* Electron's main process: `app.asar\package.json` has
`"main": "lib/main.js"` and `lib/main.js` imports `BrowserWindow`, `Tray`, `Notification`,
`ipcMain` from `electron`, and DSH composes the cordis plugin tree from there. So a plugin's Host
module executes in a context where `electron` is conceptually available.

## The one thing to prove before building

`@local/completion-chime` is **linked** (`pnpm` links the workspace folder), so Node resolves its
realpath under `C:\Users\...\Documents\deepseek-harness\default-workspace\completion-chime` —
*outside* `app.asar`. Inside the main process `require('electron')` normally works anywhere,
because Electron serves that specifier itself rather than reading it from disk. That has not been
measured for a linked plugin on this machine, so prove it with a probe build:

```js
// index.js (Host half) — probe, nothing else
let electron = null
try {
  electron = await import('electron')                      // ESM: main process serves 'electron'
} catch (e) {
  try {
    const { createRequire } = await import('node:module')
    electron = createRequire(import.meta.url)('electron')  // CJS interception fallback
  } catch (e2) {
    electron = null
  }
}
console.log('[completion-chime] electron=', !!electron,
  'BrowserWindow=', !!(electron && electron.BrowserWindow),
  'windows=', electron && electron.BrowserWindow ? electron.BrowserWindow.getAllWindows().length : -1)
```

Read the result: the desktop shell's main-process console is **not** captured under
`~/.dsh\logs` (measured: one stale `startup-2026-11-12*.log` there), so start the app executable
from `E:\AI\DeepSeekHarness\` in a terminal (check the exact file name with `Get-ChildItem`) and
watch its stdout, or add `--enable-logging`. `windows= >= 1` plus `BrowserWindow= true` = A1 is
buildable. `false` = A1 dies here and route A2 (spawn PowerShell, call
`user32.dll!FlashWindowEx`) is the only flash left.

Also measured, for completeness: `app.asar` does **not** carry the `electron` npm package at all
(header probes for `"install.js":{"size"` / `"path.txt":{"size"}` return nothing; the two
`"electron":{"files":{…}}` header entries are nested folders inside other packages). Resolution
therefore relies on Electron's own interception — one more reason to keep the call inside
`try`/`catch`.

## Rule: never declare `electron` as a dependency

`dependencies: { "electron": "…" }` makes pnpm download the real package on install (a 100 MB+
dist download plus its postinstall) on every PC that installs the tarball — for a call that is
served by the running runtime. Same trap for `peerDependencies` if the profile installs peers
automatically. Keep the manifest exactly as it is and rely on the guarded import; the plugin stays
installable on a plain (non-Electron) DSH server install, where the import simply throws and the
flash feature switches itself off.

## Config field for A1

```js
// Host `Config`, additive and off by default, mirroring the shape of `toast`
flash: z.object({
  enabled: z.boolean().default(false),   // non-volatile on purpose: an edit restarts the
  turnEnd: z.boolean().default(true),    // plugin, which is how the Host re-reads its config
  jobEnd: z.boolean().default(true),
  waiting: z.boolean().default(true),
}),
```

Volatile leaves matter for the *browser* projection; a Host reader gets fresh values after a
restart, and a non-volatile edit restarts the plugin (known DSH behaviour). The browser card adds
a `flash` group next to `toast` and shows why it is inert (`electron unavailable in this
deployment`) when the probe failed — read the probe outcome through the settings document or the
Host log, not through a guess.

## Signals the Host half can use (better than the browser's)

The Host sees `session/event` with the real turn-end reason — `completed` / `error` / `aborted` /
`max-tokens` — where the browser feed carries only `running`. So A1 can also flash *differently*
per outcome, something route C cannot do. Read the exact service ids from the Host session and job
services at build time (do not assume: confirm against the shipped README/`dsh-doc` first), and
reuse the existing chime events as the trigger points so both channels agree.

## Visibility caveats to restate when A1 ships

- Nothing is visible while the DSH window already has focus — the flash is an *unfocused* cue.
- Windows: "show taskbar animations" off → a single flash instead of a repeated blink.
- `ForegroundFlashCount` = 0 → keeps flashing until the window is brought forward; non-zero → stops
  after that many pulses. Per-machine registry value, not a plugin bug.
- The flash target is the Electron window (its taskbar button), not a browser tab. On a plain
  browser install there is no such object at all.
- Route A2 (PowerShell + `FlashWindowEx`) is the Windows-only fallback if the Host import fails; it
  needs the window handle and spawns a process per event.

## Suggested build order when Master orders A1

1. Probe build (the snippet above) → read the console → keep or abandon.
2. Add the `flash` group to `Config`, guarded wiring in `apply()`, flash calls at the three event
   sites, `flash*` rows in the card (read-only when the probe failed).
3. Test with the window unfocused, minimised, and behind another app; then with animations
   disabled.
4. Bump to 0.3.0, repack, and record the whole change set under rule 10 as usual.
