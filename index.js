// @ts-check
// Host half of @local/completion-chime.
// All the audible work happens in the browser (client.js); the Host exists to own the
// settings schema, so the Plugins page renders a real form and the browser can read the
// live values through ctx.configForms.get('completion-chime').
// Settings forms expose only volatile fields, addressed by a fixed object path, and a
// volatile field may not sit under an enclosing volatile field (measured 2026-12-11:
// "volatile fields require a fixed object path without an enclosing volatile field").
// 0.2.0 marked only the group LEAVES volatile while the card wrote the whole group
// object, so writes to `turnEnd`/`jobEnd`/`waiting`/`toast` addressed a non-exposed
// field and were silently refused. Fix: the GROUP is the volatile field, its leaves
// are plain — one reference, re-read in full on change, matching the card's
// whole-group writes. Top-level leaves stay volatile for the same live-update reason.
import z from '@deepseek-ai/schemastery'

export const name = '@local/completion-chime'
export const inject = []

/** @template T @param {T} schema */
const live = (schema) => schema.volatile()

export const Config = z.object({
  enabled: live(z.boolean().default(true)),
  volume: live(z.number().min(0).max(1).step(0.05).default(0.5)),
  onlyWhenUnfocused: live(z.boolean().default(false)),
  turnEnd: live(z.object({
    enabled: z.boolean().default(true),
  })),
  jobEnd: live(z.object({
    enabled: z.boolean().default(true),
    onlyUnfinished: z.boolean().default(false),
  })),
  waiting: live(z.object({
    enabled: z.boolean().default(true),
  })),
  // Route C (added 0.2.0): an OS notification beside the chime. Off by default, so
  // installing 0.2.0 changes nothing until Master ticks it. The browser half needs a
  // granted notification permission for these to appear; the card reports the state.
  toast: live(z.object({
    enabled: z.boolean().default(false),
    turnEnd: z.boolean().default(true),
    jobEnd: z.boolean().default(true),
    waiting: z.boolean().default(true),
  })),
})

/**
 * Nothing to install on the Host side: the chime is synthesized in the browser.
 * @returns {void}
 */
export function apply() {}
