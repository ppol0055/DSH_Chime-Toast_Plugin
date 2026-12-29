[English](./README.md) | [한국어](./README.ko.md)

# DSH Completion Chime & Toast Plugin

Browser-side chime + optional OS toast for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) desktop/web GUI.

- Plays a short synthesized chime (Web Audio, no assets shipped by DSH) when:
  - a session's turn ends,
  - a background job settles,
  - an approval or a question is waiting.
- Optionally raises an OS notification for the same events.
- Settings card renders on the **Plugins page → Completion Chime** (volume, per-event toggles, toast permission probe).

## Install

Install from this repository through DSH's plugin manager (GitHub spec):

```
github:ppol0055/DSH_Chime-Toast_Plugin
```

After install, refresh the GUI page (a newly enabled client module is only hot-reloaded while `pnpm run dev:web` runs, which a packaged install does not).

## Notes

- `package.json` → `dsh.client.inject` declares browser **module ids**; `client.js` module-level `inject` declares the **service names** the module may read from `ctx`. Dotted service access (e.g. `ctx.uiSession.sessionStatus`) must also be declared with its literal dotted name in the module-level `inject` list, following the core `@deepseek-ai/dsh-client-ui-conversation` precedent — omitting it triggers the sync banner `cannot get property "uiSession.sessionStatus" without inject`.
- Chromium blocks audio until the first user gesture: the first queued chime is deferred to the next `pointerdown`/`keydown`.
- Config persists via `ctx.configForms.get('completion-chime').set(...)` into the profile's `cordis.patch.yml`.

See `docs/DETAIL.md` for full behavior and `docs/A1_SPIKE.md` for the client-API spike notes.

## License

MIT
