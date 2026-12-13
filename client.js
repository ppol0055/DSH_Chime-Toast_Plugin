// Browser half of @local/completion-chime.
// Plain script (no bundler): registers itself with the DSH client module loader, exactly
// like a built client module does.
//
// Signals (all shipped, public client services — no monkey-patching):
//   ctx.uiSession.sessionStatus  running / pendingInteraction per session
//                              running true -> false  : the turn ended (work finished)
//                              pendingInteraction set : an approval or question waits
//   ctx.jobs.state + watchRows  job rows of the sessions this window has been active in
//                              non-terminal -> completed/failed/killed : a job settled
//   ctx.configForms.get(NS)     live settings values (volatile fields, re-read on change)
//
// Sound is synthesized with Web Audio: DSH ships no audio asset, so a generated tone is
// the only asset-free option. Chromium only lets audio start after a user gesture, so the
// first chime that arrives before any click is queued and played on the next click.
//
// Since 0.2.0 the same events can also raise an OS notification through the page's own
// Notification API (opt-in, off by default). No Electron import, no extra dependency: the
// notification path works inside the desktop shell and in a plain browser tab alike.
window.__ModuleLoader__.load({ id: '@local/completion-chime', factory: function (require) {
  'use strict'

  /** Settings namespace == the profile entry id from cordis.patch.yml, not the package name. */
  var NS = 'completion-chime'

  /** Keep a session's job roster subscribed this long after its last activity. */
  var WATCH_TTL_MS = 600000
  var SWEEP_INTERVAL_MS = 30000

  /** The bundle's package name: the key of its plugins.bundle.config slot entry. */
  var PKG = '@local/completion-chime'

  /** The Host schema's default volume; the card's reset control writes it back. */
  var DEFAULT_VOLUME = 0.5

  /** React comes from the browser module table (same as every shipped client module). */
  var React = null
  try { React = require('react') } catch (e) { React = null }

  // Theme-neutral styling only: inherit colour, no fixed background, no absolute placement.
  var BOX = { display: 'grid', gap: 8, padding: '12px 14px', border: '1px solid rgba(128, 128, 128, 0.28)', borderRadius: 10, lineHeight: 1.45 }
  var ROW = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }
  var LABEL = { minWidth: 220 }
  var MUTED = { opacity: 0.62, fontSize: 12 }
  var BTN = { padding: '2px 10px', borderRadius: 6, border: '1px solid rgba(128, 128, 128, 0.4)', background: 'transparent', color: 'inherit', cursor: 'pointer' }

  // ---------------------------------------------------------------- audio

  var actx = null
  var pending = null
  var pendingAt = 0
  var armed = false

  function audio() {
    if (actx) return actx
    var Ctor = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)
    if (!Ctor) return null
    try { actx = new Ctor() } catch (e) { actx = null }
    return actx
  }

  function onGesture() {
    var ac = audio()
    if (ac && ac.state === 'suspended' && typeof ac.resume === 'function') {
      ac.resume().catch(function () {})
    }
    if (!ac || ac.state === 'suspended') return
    disarm()
    if (pending !== null && Date.now() - pendingAt < 30000) {
      var kind = pending
      pending = null
      play(kind, readVolume())
    }
  }

  function arm() {
    if (armed) return
    armed = true
    window.addEventListener('pointerdown', onGesture, true)
    window.addEventListener('keydown', onGesture, true)
  }

  function disarm() {
    if (!armed) return
    armed = false
    window.removeEventListener('pointerdown', onGesture, true)
    window.removeEventListener('keydown', onGesture, true)
  }

  /** [frequency Hz, start offset s, duration s] */
  var PATTERNS = {
    // work finished: rising, warm, with a low whale-ish undertone
    turnEnd: [[659.25, 0, 0.16], [880.0, 0.13, 0.24], [110.0, 0, 0.42]],
    // background job completed: bright rising pair
    jobDone: [[783.99, 0, 0.13], [1174.66, 0.11, 0.20]],
    // job failed or killed: falling pair
    jobFailed: [[440.0, 0, 0.16], [349.23, 0.14, 0.26]],
    // approval or question waiting: short high ping, twice
    waiting: [[1174.66, 0, 0.09], [1760.0, 0.11, 0.14]],
  }

  function tone(ac, freq, at, dur, peak) {
    var osc = ac.createOscillator()
    var gain = ac.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, at)
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    osc.connect(gain)
    gain.connect(ac.destination)
    osc.start(at)
    osc.stop(at + dur + 0.03)
    osc.onended = function () {
      try { gain.disconnect() } catch (e) {}
      try { osc.disconnect() } catch (e) {}
    }
  }

  /**
   * Play one pattern, or queue it until the page gets its first user gesture.
   * @param {string} kind key of PATTERNS
   * @param {number} volume 0..1
   */
  function play(kind, volume) {
    if (!(volume > 0)) return
    var notes = PATTERNS[kind] || PATTERNS.turnEnd
    var ac = audio()
    if (!ac) return
    if (ac.state === 'suspended' || typeof ac.currentTime !== 'number') {
      pending = kind
      pendingAt = Date.now()
      arm()
      if (typeof ac.resume === 'function') ac.resume().catch(function () {})
      return
    }
    if (pending !== null && ac.state !== 'suspended') { pending = null; disarm() }
    // 0.35 -> 0.525 on Master's order (2026-12-05): 1.5x louder. Still safe — the loudest
    // pattern (turnEnd) overlaps two partials, so the worst-case sum is 1.7 * peak * volume,
    // i.e. 0.45 at the default volume 0.5 and 0.9 at volume 1, both under hard clipping.
    var peak = 0.525 * Math.min(Math.max(volume, 0), 1)
    var now = ac.currentTime + 0.02
    for (var i = 0; i < notes.length; i++) {
      tone(ac, notes[i][0], now + notes[i][1], notes[i][2], notes[i][0] < 200 ? peak * 0.7 : peak)
    }
  }

  // ---------------------------------------------------------------- toast
  // Route C (0.2.0): an OS notification beside the chime, through the page's own
  // Notification API. Zero dependencies, no Electron import, works both inside the
  // desktop shell and in a plain browser tab — that is why this route shipped first.
  // Text stays ASCII English on purpose: the OS renders it directly, it never passes
  // through the relay, and a plain script file must not depend on a charset guess.

  var TOAST_TITLES = {
    turnEnd: 'DeepSeek Harness - turn finished',
    jobDone: 'DeepSeek Harness - job completed',
    jobFailed: 'DeepSeek Harness - job stopped',
    waiting: 'DeepSeek Harness - waiting for you',
  }
  var TOAST_BODIES = {
    turnEnd: 'A turn ended in this DSH window.',
    jobDone: 'A background job finished.',
    jobFailed: 'A background job failed or was killed.',
    waiting: 'An approval or a question needs an answer.',
  }
  /** Field map of the nested `toast` settings group: schema key -> flattened key. */
  var TOAST_FIELDS = { enabled: 'toastEnabled', turnEnd: 'toastTurnEnd', jobEnd: 'toastJobEnd', waiting: 'toastWaiting' }

  function toastSupported() {
    return typeof window !== 'undefined' && typeof window.Notification === 'function'
  }

  /** 'granted' | 'denied' | 'default' | 'unsupported' — the card shows this verbatim. */
  function toastPermission() {
    if (!toastSupported()) return 'unsupported'
    try { return String(window.Notification.permission || 'default') } catch (e) { return 'default' }
  }

  /** Ask once. Both prompt sites are real user gestures, which Chromium insists on. */
  function requestToastPermission() {
    if (toastPermission() !== 'default') return
    try {
      var p = window.Notification.requestPermission(function () {})
      if (p && typeof p.then === 'function') p.then(function () {}, function () {})
    } catch (e) {}
  }

  var permArmed = false

  function disarmPermissionPrompt() {
    if (!permArmed) return
    permArmed = false
    window.removeEventListener('pointerdown', onPermGesture, true)
    window.removeEventListener('keydown', onPermGesture, true)
  }

  function onPermGesture() {
    disarmPermissionPrompt()
    if (toastPermission() === 'default') requestToastPermission()
  }

  /** Fallback prompt: a toast written from another window still gets its permission on the next click. */
  function armPermissionPrompt() {
    if (permArmed || !toastSupported() || toastPermission() !== 'default') return
    permArmed = true
    window.addEventListener('pointerdown', onPermGesture, true)
    window.addEventListener('keydown', onPermGesture, true)
  }

  /**
   * Post one notification. Flags are applied by the caller, so the card's test
   * button can fire one while the feature is still unticked.
   * @returns {boolean} whether a notification object was created
   */
  function post(kind, detail) {
    if (!toastSupported()) return false
    var perm = toastPermission()
    if (perm !== 'granted') {
      if (perm === 'default') armPermissionPrompt()
      return false
    }
    try {
      var n = new window.Notification(TOAST_TITLES[kind] || 'DeepSeek Harness', {
        body: String(detail || TOAST_BODIES[kind] || ''),
        // One toast per kind: a burst of repeats replaces itself instead of stacking.
        tag: 'completion-chime-' + kind,
        // The Web Audio chime owns the sound. On Windows the OS may still play its
        // own toast sound — `silent` is advisory there; the card lets Master drop
        // the chime to 0% and keep the toast if the double is unwelcome.
        silent: true,
      })
      n.onclick = function () {
        try { window.focus() } catch (e) {}
        try { n.close() } catch (e) {}
      }
      n.onerror = function () {}
      return true
    } catch (e) { return false }
  }

  /**
   * Post the notification an event deserves, honouring the toast flags.
   * @param {any} c flattened config from gate()
   * @param {string} kind key of PATTERNS
   */
  function notify(c, kind, detail) {
    if (!c || !c.toastEnabled) return
    var allow = kind === 'turnEnd' ? c.toastTurnEnd
      : (kind === 'jobDone' || kind === 'jobFailed') ? c.toastJobEnd
      : c.toastWaiting
    if (!allow) return
    post(kind, detail)
  }

  // ---------------------------------------------------------------- config

  var DEFAULTS = {
    enabled: true,
    volume: 0.5,
    onlyWhenUnfocused: false,
    turnEnd: true,
    jobEnd: true,
    jobOnlyUnfinished: false,
    waiting: true,
    toastEnabled: false,
    toastTurnEnd: true,
    toastJobEnd: true,
    toastWaiting: true,
  }

  function flatten(v) {
    var out = {}
    for (var key in DEFAULTS) out[key] = DEFAULTS[key]
    if (!v || typeof v !== 'object') return out
    if (typeof v.enabled === 'boolean') out.enabled = v.enabled
    if (typeof v.volume === 'number' && isFinite(v.volume)) out.volume = Math.min(Math.max(v.volume, 0), 1)
    if (typeof v.onlyWhenUnfocused === 'boolean') out.onlyWhenUnfocused = v.onlyWhenUnfocused
    var turnEnd = v.turnEnd
    if (turnEnd && typeof turnEnd.enabled === 'boolean') out.turnEnd = turnEnd.enabled
    var jobEnd = v.jobEnd
    if (jobEnd && typeof jobEnd.enabled === 'boolean') out.jobEnd = jobEnd.enabled
    if (jobEnd && typeof jobEnd.onlyUnfinished === 'boolean') out.jobOnlyUnfinished = jobEnd.onlyUnfinished
    var waiting = v.waiting
    if (waiting && typeof waiting.enabled === 'boolean') out.waiting = waiting.enabled
    var toast = v.toast
    if (toast && typeof toast === 'object') {
      if (typeof toast.enabled === 'boolean') out.toastEnabled = toast.enabled
      if (typeof toast.turnEnd === 'boolean') out.toastTurnEnd = toast.turnEnd
      if (typeof toast.jobEnd === 'boolean') out.toastJobEnd = toast.jobEnd
      if (typeof toast.waiting === 'boolean') out.toastWaiting = toast.waiting
    }
    return out
  }

  function readConfig(ctx) {
    try {
      var form = ctx.configForms && typeof ctx.configForms.get === 'function' ? ctx.configForms.get(NS) : null
      if (!form || typeof form.getSnapshot !== 'function') return flatten(null)
      var snap = form.getSnapshot()
      return flatten(snap && snap.value)
    } catch (e) { return flatten(null) }
  }

  function readVolume() {
    return cachedConfig ? cachedConfig.volume : DEFAULTS.volume
  }

  var cachedConfig = null

  /** Effective settings for one chime attempt, or null when it must stay silent. */
  function gate(ctx) {
    var c = readConfig(ctx)
    cachedConfig = c
    if (!c.enabled) return null
    if (c.onlyWhenUnfocused && typeof document !== 'undefined' && document.hasFocus && document.hasFocus()) return null
    return c
  }

  // ---------------------------------------------------------------- helpers

  function readStatus(ctx) {
    /** @type {Map<string, {running: boolean|undefined, pending: any}>} */
    var out = new Map()
    var store = ctx.uiSession && ctx.uiSession.sessionStatus
    if (!store || typeof store.getSnapshot !== 'function') return out
    var snap
    try { snap = store.getSnapshot() } catch (e) { return out }
    if (!snap || typeof snap.forEach !== 'function') return out
    snap.forEach(function (value, id) {
      out.set(String(id), {
        running: value && value.running === true,
        pending: value && value.pendingInteraction ? value.pendingInteraction : null,
      })
    })
    return out
  }

  function readJobs(ctx) {
    /** @type {Map<string, {sid: string, status: string}>} */
    var out = new Map()
    var store = ctx.jobs && ctx.jobs.state
    if (!store || typeof store.getSnapshot !== 'function') return out
    var snap
    try { snap = store.getSnapshot() } catch (e) { return out }
    var rows = (snap && snap.rows) || {}
    Object.keys(rows).forEach(function (sid) {
      var list = rows[sid]
      if (!list || typeof list.length !== 'number') return
      for (var i = 0; i < list.length; i++) {
        var row = list[i]
        if (!row) continue
        var id = row.jobId || row.id
        if (!id) continue
        out.set(String(id), { sid: String(sid), status: String(row.status || '') })
      }
    })
    return out
  }

  function isTerminal(status) {
    return status === 'completed' || status === 'failed' || status === 'killed'
  }

  // ---------------------------------------------------------------- configuration card

  var h = React ? React.createElement : null

  function SummaryLine(props) {
    return h('span', { style: MUTED }, 'Completion chime — volume ' + Math.round(props.volume * 100) + '%')
  }

  /** The settings block on this bundle's Plugins page (slot plugins.bundle.config). */
  function ConfigCard(props) {
    var ctx = props.ctx
    var form = null
    try { form = ctx.configForms && typeof ctx.configForms.get === 'function' ? ctx.configForms.get(NS) : null } catch (e) { form = null }

    var force = React.useReducer(function (n) { return n + 1 }, 0)
    var note = React.useState('')

    React.useEffect(function () {
      if (!form || typeof form.subscribe !== 'function') return undefined
      try {
        var dispose = form.subscribe(function () { force[1]() })
        return typeof dispose === 'function' ? dispose : undefined
      } catch (e) { return undefined }
    }, [form])

    var snap = null
    try { snap = form && typeof form.getSnapshot === 'function' ? form.getSnapshot() : null } catch (e) { snap = null }
    var c = flatten(snap && snap.value)
    var writable = !!form && typeof form.set === 'function' && (!snap || snap.writable !== false)

    var vol = React.useState(c.volume)
    var shownVol = vol[0] === null ? c.volume : vol[0]

    /**
     * One settings write; the mirror subscription repaints every window on acceptance.
     * The Host folds a refused write into the shared mirror instead of rejecting the
     * promise, so a resolved set() proves nothing: re-read the snapshot and only claim
     * 'saved' once the mirror actually carries the value that was written.
     */
    function write(key, value) {
      if (!writable) { note[1]('read-only settings document'); return }
      var p
      try { p = form.set(key, value) } catch (e) { note[1]('refused: ' + ((e && e.message) || String(e))); return }
      note[1]('')
      if (p && typeof p.then === 'function') {
        p.then(function () { confirmWrite(key, value, 0) }, function (e) { note[1]('refused: ' + ((e && e.message) || String(e))) })
      } else {
        confirmWrite(key, value, 0)
      }
    }

    /** Compare a written expectation against the live mirror (deep for objects). */
    function mirrorMatches(node, value) {
      if (node === undefined || node === null) return value === undefined || node === value
      if (typeof value !== 'object' || value === null) return node === value
      for (var k in value) { if (!mirrorMatches(node[k], value[k])) return false }
      return true
    }

    function confirmWrite(key, value, attempt) {
      var s = null
      try { s = form.getSnapshot() } catch (e) { s = null }
      var v = s && s.value ? s.value[key] : undefined
      if (mirrorMatches(v, value)) { note[1]('saved'); return }
      if (attempt >= 3) { note[1]('refused by Host: value stayed ' + JSON.stringify(v === undefined ? null : v)); return }
      window.setTimeout(function () { confirmWrite(key, value, attempt + 1) }, 250 * (attempt + 1))
    }

    function commitVolume() {
      if (vol[0] === null) return
      var v = vol[0]
      vol[1](null)
      if (Math.abs(v - c.volume) > 1e-9) write('volume', v)
    }

    function resetVolume() {
      // Only the volume gets a reset: unsetting the master switch too would
      // silence the plugin on the same click, and a surprise is worse than an
      // extra checkbox to untick.
      if (!writable) return
      vol[1](null)
      if (Math.abs(DEFAULT_VOLUME - c.volume) > 1e-9) write('volume', DEFAULT_VOLUME)
    }

    /**
     * One checkbox. A settings write replaces the whole field, so a nested group must
     * be rewritten whole: `group` carries the schema key and the map from schema field
     * to flattened key, and every other field of the group is copied from current state.
     */
    function check(label, value, onToggle, group, field) {
      return h('label', { style: ROW },
        h('input', { type: 'checkbox', checked: !!value, disabled: !writable, onChange: function (e) {
          if (group) {
            var next = {}
            for (var name in group.fields) next[name] = !!c[group.fields[name]]
            next[field] = e.target.checked
            // The tick itself is the user gesture Chromium requires for the prompt.
            if (group.key === 'toast' && field === 'enabled' && e.target.checked) requestToastPermission()
            write(group.key, next)
          } else {
            write(label.key, e.target.checked)
          }
        } }),
        h('span', null, label.text))
    }

    function testButton(kind, text) {
      return h('button', { type: 'button', style: BTN, onClick: function () { play(kind, shownVol > 0 ? shownVol : 1) } }, text)
    }

    return h('section', { style: BOX },
      h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
        h('span', { style: { minWidth: 110 } }, 'Volume'),
        h('input', {
          type: 'range', min: 0, max: 1, step: 0.05, value: String(shownVol), disabled: !writable,
          style: { flex: '1 1 160px', accentColor: 'inherit' },
          onChange: function (e) { vol[1](Number(e.target.value)) },
          onPointerUp: commitVolume, onKeyUp: commitVolume, onBlur: commitVolume,
        }),
        h('span', { style: { minWidth: 44, textAlign: 'right' } }, Math.round(shownVol * 100) + '%')),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        testButton('turnEnd', 'test: turn end'),
        testButton('jobDone', 'test: job done'),
        testButton('jobFailed', 'test: job failed'),
        testButton('waiting', 'test: waiting')),
      check({ key: 'enabled', text: 'Chime enabled' }, c.enabled, null, null, null),
      check({ key: 'onlyWhenUnfocused', text: 'Only when this window is unfocused' }, c.onlyWhenUnfocused, null, null, null),
      check({ text: 'Turn end' }, c.turnEnd, null, { key: 'turnEnd', fields: { enabled: 'turnEnd' } }, 'enabled'),
      check({ text: 'Background job settles' }, c.jobEnd, null, { key: 'jobEnd', fields: { enabled: 'jobEnd', onlyUnfinished: 'jobOnlyUnfinished' } }, 'enabled'),
      check({ text: '…only when the job did not finish cleanly' }, c.jobOnlyUnfinished, null, { key: 'jobEnd', fields: { enabled: 'jobEnd', onlyUnfinished: 'jobOnlyUnfinished' } }, 'onlyUnfinished'),
      check({ text: 'Approval or question waiting' }, c.waiting, null, { key: 'waiting', fields: { enabled: 'waiting' } }, 'enabled'),
      h('div', { style: { borderTop: '1px solid rgba(128, 128, 128, 0.22)', paddingTop: 8, fontWeight: 600 } }, 'Desktop notification (toast)'),
      check({ text: 'Also raise a system notification' }, c.toastEnabled, null, { key: 'toast', fields: TOAST_FIELDS }, 'enabled'),
      check({ text: '…turn end' }, c.toastTurnEnd, null, { key: 'toast', fields: TOAST_FIELDS }, 'turnEnd'),
      check({ text: '…background job settles' }, c.toastJobEnd, null, { key: 'toast', fields: TOAST_FIELDS }, 'jobEnd'),
      check({ text: '…approval or question waiting' }, c.toastWaiting, null, { key: 'toast', fields: TOAST_FIELDS }, 'waiting'),
      h('div', { style: ROW },
        h('button', { type: 'button', style: BTN, onClick: function () {
          if (post('waiting', 'Test notification from Completion Chime.')) { note[1]('toast posted'); return }
          var perm = toastPermission()
          if (perm === 'default') { requestToastPermission(); note[1]('permission requested — press again after granting') }
          else if (perm === 'denied') note[1]('permission denied — allow notifications for this site in browser settings')
          else if (perm === 'unsupported') note[1]('this browser has no Notification API')
          else note[1]('permission is ' + perm + ' but the shell refused to show it')
        } }, 'test: toast'),
        h('span', { style: MUTED }, 'notification permission: ' + toastPermission())),
      h('div', { style: ROW },
        writable ? h('button', { type: 'button', style: BTN, onClick: resetVolume }, 'reset volume to ' + Math.round(DEFAULT_VOLUME * 100) + '%') : null,
        h('span', { style: MUTED }, writable ? note[0] : 'This deployment stores settings read-only.')))
  }

  // ---------------------------------------------------------------- module

  var inject = ['configForms', 'uiSession', 'uiSession.sessionStatus', 'jobs', 'remote', 'slots']

  /**
   * @param {any} ctx - client root context
   */
  function apply(ctx) {
    cachedConfig = readConfig(ctx)

    // Manual hook for the browser console and for Master: __completionChime.play('waiting')
    try {
      window.__completionChime = {
        ns: NS,
        kinds: Object.keys(PATTERNS),
        config: function () { return readConfig(ctx) },
        play: function (kind) { play(String(kind || 'turnEnd'), readConfig(ctx).volume) },
        form: function () { return ctx.configForms.get(NS) },
        set: function (key, value) { return ctx.configForms.get(NS).set(key, value) },
        // Toast helpers: __completionChime.notify('turnEnd'), .permission(), .askPermission()
        notify: function (kind, detail) { return post(String(kind || 'waiting'), detail) },
        permission: function () { return toastPermission() },
        askPermission: requestToastPermission,
      }
    } catch (e) {}

    // --- configuration card on this bundle's Plugins page ------------------
    // Slot `plugins.bundle.config`, keyed by the package name: the page renders
    // it between the description and the rows. The page declares the slot as a
    // child of its `main` registration, so `ctx.slots.inject` waits for it and
    // the card lives exactly as long as this browser half does. Everything is
    // guarded: if the slot service or React is missing, the chime still runs and
    // only the card is absent.
    if (h && ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
      try {
        ctx.effect(function () {
          var dispose
          try {
            dispose = ctx.slots.inject('plugins.bundle.config', function () {
              return ctx.slots.register({ name: 'plugins.bundle.config', key: PKG }, function (props) {
                if (props && props.view === 'summary') return h(SummaryLine, { volume: readConfig(ctx).volume })
                return h(ConfigCard, { ctx: ctx })
              })
            })
          } catch (e) {
            console.warn('[completion-chime] configuration card disabled:', (e && e.message) || String(e))
          }
          return typeof dispose === 'function' ? dispose : undefined
        }, NS + ': config card')
      } catch (e) {
        console.warn('[completion-chime] configuration card disabled:', (e && e.message) || String(e))
      }
    }

    // --- sessions: turn end + waiting-for-you
    var statusStore = ctx.uiSession && ctx.uiSession.sessionStatus
    if (!statusStore || typeof statusStore.subscribe !== 'function') {
      // eslint-disable-next-line no-console
      console.warn('[completion-chime] uiSession.sessionStatus unavailable; session chimes disabled')
    } else {
      var prevStatus = readStatus(ctx)
      ctx.effect(function () {
        var dispose = statusStore.subscribe(function () {
          var next = readStatus(ctx)
          var c = null
          var activeSid = null
          next.forEach(function (value, id) {
            var before = prevStatus.get(id)
            if (!before) return
            if (before.running && !value.running) {
              c = c || gate(ctx)
              if (c && c.turnEnd) { play('turnEnd', c.volume); notify(c, 'turnEnd') }
              activeSid = id
            }
            if (!before.pending && value.pending) {
              c = c || gate(ctx)
              if (c && c.waiting) { play('waiting', c.volume); notify(c, 'waiting') }
            }
          })
          prevStatus = next
          if (activeSid) watchJobs(ctx, activeSid)
        })
        // Sessions already running when this window opened are worth tracking for jobs.
        prevStatus.forEach(function (value, id) { if (value.running) watchJobs(ctx, id) })
        return function () {
          dispose()
          unwatchAll(ctx)
          disarm()
          disarmPermissionPrompt()
          pending = null
        }
      }, NS + ': session status')
    }

    // --- jobs: settled transitions of the sessions this window has been active in
    var jobStore = ctx.jobs && ctx.jobs.state
    if (jobStore && typeof jobStore.subscribe === 'function') {
      prevJobs = readJobs(ctx)
      ctx.effect(function () {
        var dispose = jobStore.subscribe(function () {
          var c = null
          var next = readJobs(ctx)
          next.forEach(function (row, id) {
            var before = prevJobs.get(id)
            if (!before) return // first sighting: never chime, even if already terminal
            if (isTerminal(before.status) || !isTerminal(row.status)) return
            touch(ctx, row.sid)
            c = c || gate(ctx)
            if (!c || !c.jobEnd) return
            if (row.status === 'completed') {
              if (!c.jobOnlyUnfinished) { play('jobDone', c.volume); notify(c, 'jobDone') }
            } else {
              play('jobFailed', c.volume)
              notify(c, 'jobFailed', 'Status: ' + row.status)
            }
          })
          prevJobs = next
        })
        return dispose
      }, NS + ': job roster')
    }
  }

  // --- job roster watching (rows only stream for sessions someone watches)

  var prevJobs = new Map()
  /** @type {Map<string, {release: () => void, until: number}>} */
  var watched = new Map()
  var sweepTimer = null

  function watchJobs(ctx, sid) {
    if (!sid) return
    var existing = watched.get(sid)
    if (existing) { existing.until = Date.now() + WATCH_TTL_MS; return }
    var release = null
    try {
      if (ctx.jobs && typeof ctx.jobs.watchRows === 'function') release = ctx.jobs.watchRows(sid)
    } catch (e) { release = null }
    watched.set(sid, {
      release: typeof release === 'function' ? release : function () {},
      until: Date.now() + WATCH_TTL_MS,
    })
    if (sweepTimer === null && typeof setInterval === 'function') {
      sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS)
    }
  }

  function touch(ctx, sid) {
    var entry = watched.get(sid)
    if (entry) entry.until = Date.now() + WATCH_TTL_MS
    else watchJobs(ctx, sid)
  }

  function sweep() {
    var now = Date.now()
    watched.forEach(function (entry, sid) {
      if (entry.until > now) return
      watched.delete(sid)
      try { entry.release() } catch (e) {}
    })
    if (watched.size === 0 && sweepTimer !== null) {
      clearInterval(sweepTimer)
      sweepTimer = null
    }
  }

  function unwatchAll(ctx) {
    watched.forEach(function (entry) {
      try { entry.release() } catch (e) {}
    })
    watched.clear()
    prevJobs = new Map()
    if (sweepTimer !== null) {
      clearInterval(sweepTimer)
      sweepTimer = null
    }
  }

  return { inject: inject, apply: apply }
} })
