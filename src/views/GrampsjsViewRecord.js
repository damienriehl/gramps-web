import {css, html, nothing} from 'lit'
import {
  mdiCameraFlip,
  mdiMicrophone,
  mdiStop,
  mdiVideo,
  mdiVideoOff,
} from '@mdi/js'

import {
  isConfigLost,
  loadStories,
  LONG_PATIENCE,
  recordingsConfig,
  reportOutcome,
} from '../recordings/api.js'
import {setRecordingBusy} from '../recordings/busy.js'
import {
  clock,
  describeSpark,
  fullWords,
  person,
  personForService,
  readSpark,
  savedWords,
  spokenLength,
} from '../recordings/format.js'
import {
  cleanQuestion,
  isInterview,
  nameFor,
  isPaused,
  nextQuestion,
  PAUSED,
  SKIP_MS,
} from '../recordings/interview.js'
import {
  planStory,
  sharedOutbox,
  unfinishedStories,
  waitingStories,
} from '../recordings/outbox.js'
import {questionsAbout, spareQuestions} from '../recordings/questions.js'
import {
  canRecord,
  INTERRUPTED,
  READY,
  RECORDING,
  STARTING,
  STOPPED,
  StoryRecorder,
} from '../recordings/recorder.js'
import {recordingStyles} from '../recordings/styles.js'
import {
  openStory,
  sharedUploader,
  SLOW,
  WAITING,
} from '../recordings/uploader.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsImg.js'
import {storyProblem} from '../components/GrampsjsStoryCard.js'
import '../components/GrampsjsStoryDiscard.js'
import '../components/GrampsjsStoryFinish.js'
import '../components/GrampsjsStoryInterviewee.js'
import '../components/GrampsjsStoryStarters.js'
import '../components/GrampsjsInterviewQuestions.js'
import {GrampsjsView} from './GrampsjsView.js'

// How long one story may be, and when the page says that it ends soon
const TWO_HOURS = 2 * 3600 * 1000
// Stopping takes a moment, and the service counts it.
const STOPPING = 2000
// How long a page that was left holds a reload back for the last seconds
const LEAVING = 10000
const WARNING = 10 * 60 * 1000

// Why recording did not start, after "Nothing was recorded."
const problems = {
  missing: 'No microphone found. Connect one first.',
  busy: 'Close other apps that use the camera or microphone first.',
  elsewhere: 'Another tab is recording this story.',
  silent: 'The microphone or camera gave no sound or picture.',
}

const cameraProblems = {
  refused: 'The camera isn’t allowed, so this records your voice only.',
  missing: 'No camera found, so this records your voice only.',
  busy: 'The camera didn’t start, so this records your voice only.',
  lost: 'The camera stopped. Your voice is still recording.',
}

const interruptions = {
  call: 'Something else took the microphone, such as a phone call.',
  microphone: 'The microphone was disconnected.',
  asleep: 'This device went to sleep.',
  left: 'You opened another page.',
}

// How to allow the microphone, by the device in hand
export function permissionHelp(agent, touchPoints = 0) {
  if (/iPhone|iPad/.test(agent) || (/Mac/.test(agent) && touchPoints > 1)) {
    return 'On an iPhone: tap the button at the left of the address, choose Website Settings, and allow Camera and Microphone.'
  }
  if (/Android/.test(agent)) {
    return 'On Android: tap the icon at the left of the address, choose Permissions, and allow Camera and Microphone.'
  }
  return 'On a computer: click the icon beside the address and allow the camera and microphone for this site.'
}

// The page behind every Record button. It keeps its recording while the person
// looks at another page of the site and comes back.
export class GrampsjsViewRecord extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      recordingStyles,
      css`
        :host {
          line-height: 1.45;
          font-size: 1.0625rem;
        }

        h1 {
          margin: 0 0 6px;
          line-height: 1.2;
        }

        .about {
          display: flex;
          align-items: center;
          gap: 12px;
          margin: 0 0 20px;
        }

        .about grampsjs-img {
          flex: none;
          width: 48px;
        }

        .desk {
          display: grid;
          gap: 24px;
          max-width: 40rem;
        }

        .desk > * {
          min-width: 0;
        }

        /* One frame for the button, the picture and the voice, so that nothing
           jumps when recording starts */
        .stage {
          position: relative;
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          place-items: center;
          min-height: 300px;
          overflow: hidden;
          border-radius: 24px;
          background: var(--recording-panel);
        }

        .stage video {
          display: block;
          width: 100%;
          max-height: 46vh;
          object-fit: contain;
          background: #1c1c1c;
        }

        .stage video.mirror {
          transform: scaleX(-1);
        }

        .record {
          display: grid;
          place-content: center;
          justify-items: center;
          gap: 8px;
          width: 11.5rem;
          max-width: calc(100% - 56px);
          aspect-ratio: 1;
          box-sizing: border-box;
          margin: 28px;
          padding: 0 24px;
          line-height: 1.15;
          border: 0;
          border-radius: 50%;
          outline: 3px solid var(--recording-red);
          outline-offset: 7px;
          background: var(--recording-red);
          color: #fff;
          font-size: 1.75rem;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .record:hover {
          background: #a91f1f;
        }

        /* It says "Getting ready…" then, which has to stay readable. */
        .record:disabled {
          opacity: 1;
          background: #a91f1f;
        }

        .record:focus-visible {
          outline: 4px solid var(--md-sys-color-primary);
          outline-offset: 8px;
        }

        .record .dot {
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: #fff;
        }

        .voice {
          display: grid;
          place-items: center;
          width: 9rem;
          height: 9rem;
          border-radius: 50%;
          background: var(--md-sys-color-surface);
          box-shadow: 0 0 0 calc(var(--level, 0) * 48px)
            color-mix(in srgb, var(--recording-red) 22%, transparent);
          color: var(--recording-red);
          transition: box-shadow 90ms linear;
        }

        @media (prefers-reduced-motion: reduce) {
          .voice {
            box-shadow: 0 0 0 10px
              color-mix(in srgb, var(--recording-red) 22%, transparent);
            transition: none;
          }
        }

        .side {
          display: grid;
          gap: 18px;
          align-content: start;
        }

        .side p {
          margin: 0;
        }

        .time {
          display: flex;
          align-items: center;
          gap: 14px;
          font-size: 2.5rem;
          font-weight: var(--grampsjs-font-weight-heading);
          font-variant-numeric: tabular-nums;
          line-height: 1.1;
        }

        .time .dot {
          flex: none;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: var(--recording-red);
        }

        .time.paused .dot {
          background: var(--md-sys-color-outline);
        }

        #policy {
          display: inline-flex;
          align-items: center;
          justify-self: start;
          min-height: 44px;
          color: var(--md-sys-color-on-surface-variant);
          font-size: 0.9375rem;
          text-decoration: underline;
        }

        .stop {
          width: 100%;
          min-height: 76px;
          border: 0;
          border-radius: 38px;
          background: var(--recording-red);
          color: #fff;
          font-size: 1.5rem;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        /* Stays at the lower edge of the window, whatever is above it */
        .bar {
          position: sticky;
          inset-block-end: 0;
          z-index: 2;
          margin: 24px -20px -25px;
          padding: 12px 20px calc(12px + env(safe-area-inset-bottom, 0px));
          border-block-start: 1px solid var(--recording-line);
          background: var(--md-sys-color-surface);
        }

        .bar > div {
          display: flex;
          gap: 10px;
          max-width: 40rem;
        }

        .bar button {
          flex: 1 1 auto;
          width: auto;
          min-height: 64px;
          padding: 8px 10px;
          border-radius: 32px;
          font-size: min(1.25rem, 10vw);
          line-height: 1.15;
        }

        /* No break inside a word that has room for itself */
        .record,
        .ways button,
        .bar button {
          overflow-wrap: break-word;
        }

        .bar .stop {
          flex-shrink: 0;
        }

        .stop:hover {
          background: #a91f1f;
        }

        fieldset {
          min-inline-size: 0;
          margin: 0;
          padding: 0;
          border: 0;
        }

        legend {
          margin-block-end: 8px;
          padding: 0;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .side a:not(.button) {
          text-decoration: underline;
        }

        .waiting {
          display: grid;
          gap: 12px;
          max-width: 46rem;
          margin-block-end: 24px;
        }

        .waiting p {
          margin: 0;
        }

        .mine {
          max-width: 46rem;
          margin-block-start: 40px;
        }

        summary {
          width: fit-content;
          min-height: 44px;
          line-height: 44px;
          font-weight: var(--grampsjs-font-weight-medium);
          cursor: pointer;
        }

        ul {
          display: grid;
          gap: 16px;
          margin: 12px 0 0;
          padding: 0;
          list-style: none;
        }

        /* The heading takes the place of the two ways once a story runs. */
        .top {
          display: grid;
          align-items: center;
          max-width: 40rem;
          margin-block-end: 20px;
        }

        .top > * {
          grid-area: 1 / 1;
        }

        .top h1 {
          margin: 0;
        }

        .ways {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
          gap: 8px;
        }

        .ways.gone {
          visibility: hidden;
        }

        .ways button {
          min-height: 60px;
          padding-inline: 12px;
        }

        .question {
          display: grid;
          gap: 10px;
          max-width: 76rem;
          margin-block-end: 20px;
          scroll-margin-top: 80px;
        }

        .question p {
          margin: 0;
        }

        .question .words {
          font-size: 1.5rem;
          font-weight: var(--grampsjs-font-weight-heading);
          line-height: 1.25;
        }

        /* Room for three lines, so that the next question moves nothing */
        .interview .words {
          min-height: 3.75em;
        }

        .interview .next-words {
          min-height: 2.9em;
        }

        .own {
          display: grid;
          gap: 12px;
        }

        .own label {
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .own input {
          box-sizing: border-box;
          width: 100%;
          min-height: 52px;
          padding: 8px 14px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 12px;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 1.125rem;
        }

        .setup {
          display: grid;
          gap: 24px;
          max-width: 46rem;
          margin-block: 32px;
        }

        .whom {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 20px;
          margin: 0 0 16px;
          font-size: 1.25rem;
        }

        .record.again {
          display: inline-flex;
          width: auto;
          max-width: 100%;
          aspect-ratio: auto;
          min-height: 60px;
          margin: 4px;
          padding: 10px 28px;
          border-radius: 30px;
          outline-offset: 2px;
          font-size: 1.25rem;
          justify-self: start;
        }

        .record.again .dot {
          width: 18px;
          height: 18px;
        }

        @media (max-width: 899px) {
          .asks .stage {
            min-height: 200px;
          }

          .asks .stage video {
            max-height: 28vh;
          }
        }

        @media (min-width: 769px) {
          .bar {
            margin-inline: -40px;
            padding-inline: 40px;
          }
        }

        @media (min-width: 900px) {
          .desk {
            grid-template-columns: minmax(0, 1.7fr) minmax(18rem, 1fr);
            gap: 40px;
            max-width: 76rem;
          }

          .stage {
            min-height: min(60vh, 520px);
          }

          .stage video {
            max-height: 66vh;
          }

          .record {
            width: 14rem;
            font-size: 2.125rem;
          }

          .side {
            align-content: center;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      _config: {state: true},
      _able: {state: true},
      _voiceOnly: {state: true},
      _spark: {state: true},
      _suggested: {state: true},
      _open: {state: true},
      _discarded: {state: true},
      _mine: {state: true},
      _sums: {state: true},
      _waiting: {state: true},
      _slow: {state: true},
      _told: {state: true},
      _finishing: {state: true},
      _asking: {state: true},
      _refusal: {state: true},
      _way: {state: true},
      _teller: {state: true},
      _picks: {state: true},
      _starter: {state: true},
      _writing: {state: true},
      _moving: {state: true},
      _tick: {state: true},
    }
  }

  constructor() {
    super()
    this._config = undefined
    this._able = undefined
    this._voiceOnly = false
    this._spark = null
    this._suggested = null
    this._open = []
    // What to say about a story that was just thrown away
    this._discarded = ''
    this._mine = []
    this._sums = {recordedMs: 0, savedMs: 0, waiting: 0}
    this._waiting = false
    this._slow = false
    this._finishing = null
    this._asking = false
    // The service's own words when it takes no more
    this._refusal = ''
    // The story that Record starts next, see planStory
    this._planned = null
    this._tick = 0
    this._way = 'story'
    this._clearQuestions()
    this._recorder = null
    this._warn = event => {
      if (this._recorder?.state !== RECORDING) return
      event.preventDefault()
      event.returnValue = ''
    }
    this._configChanged = ({detail: {auth, config}}) => {
      if (
        !this.active ||
        auth !== this.appState.auth ||
        auth.claims?.sub !== this._account ||
        this._config === undefined
      )
        return
      if (config && !this._config) this._arrive({recovered: config})
      else if (config || !this._recorder?.key) this._config = config
      this.requestUpdate()
    }
  }

  // The page also has to hear that it is no longer the one on the screen.
  shouldUpdate(changed) {
    return this.active || changed.has('active')
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('beforeunload', this._warn)
    window.addEventListener('recordings:config', this._configChanged)
  }

  disconnectedCallback() {
    window.removeEventListener('beforeunload', this._warn)
    window.removeEventListener('recordings:config', this._configChanged)
    this._leave()
    clearInterval(this._timer)
    this._closeMeter()
    super.disconnectedCallback()
    this._keepClear()
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    const account = this.appState?.auth?.claims?.sub
    if (this._account && account !== this._account) this._forget()
    else if (!changed.has('active')) return
    if (this.active) this._arrive()
    else this._leave()
  }

  // The last seconds are stored first, but nothing waits for them for ever.
  async _leave() {
    const recorder = this._recorder
    if (!recorder) return
    const isOpen = [STARTING, RECORDING].includes(recorder.state)
    const stored = recorder.interrupt('left').catch(() => {})
    if (isOpen) {
      this._leaving = true
      const patience = new Promise(resolve => {
        setTimeout(resolve, LEAVING)
      })
      await Promise.race([stored, patience])
      this._leaving = false
    }
    this._hold()
  }

  // Says whether a reload would take something from the person: a recording,
  // the page after it, or parts that only this page's memory has.
  _hold() {
    const active = this.isConnected && this.active
    const state = this._recorder?.state ?? READY
    const capturing =
      active && (this._opening || [STARTING, RECORDING].includes(state))
    setRecordingBusy(
      this,
      (active &&
        (this._opening || state !== READY || Boolean(this._finishing?.key))) ||
        Boolean(this._leaving) ||
        (this._heard && sharedOutbox().isLoose()),
      capturing || Boolean(this._leaving)
    )
  }

  // Nothing asked, picked or named yet
  _clearQuestions() {
    // Undefined until the reader says whom they interview, null for "later"
    this._teller = undefined
    this._picks = []
    this._starter = null
    this._writing = false
    this._moving = false
    this._asked = []
    this._skipped = {}
  }

  // Somebody else signed in. What the last person recorded waits for them.
  _forget() {
    this._leave()
    clearInterval(this._timer)
    this._timer = null
    this._account = null
    this._planned = null
    this._recorder = null
    this._uploader = null
    this._config = undefined
    this._finishing = null
    this._refusal = ''
    this._open = []
    this._mine = []
    this._heard = false
    this._clearQuestions()
  }

  async _arrive({again = false, recovered} = {}) {
    const {auth} = this.appState
    const account = auth?.claims?.sub
    if (!account) return
    this._account = account
    const {search} = window.location
    // A paused story waits here for the person to come back.
    if (this._recorder?.key && this._recorder.state !== STOPPED) return
    this._spark = readSpark(search)
    this._planned = null
    this._suggested = null
    this._finishing = null
    this._clearQuestions()
    const id = new URLSearchParams(search).get('story')
    this._way =
      new URLSearchParams(search).get('way') === 'interview'
        ? 'interview'
        : 'story'
    this._visit = (this._visit ?? 0) + 1
    const visit = this._visit
    if (again || !this._config || this._config.retry === true) {
      this._config = undefined
      const config =
        recovered ??
        (await recordingsConfig(auth, {
          patience: LONG_PATIENCE + 1000,
          again,
        }))
      // An answer that comes after the person left changes nothing.
      const isHere = this.active && this._visit === visit
      if (!isHere || this._account !== account) return
      this._config = config
    }
    if (!this._config) return
    if (id) this._finishing = {id}
    if (this._able === undefined) {
      this._able = await canRecord()
      if (!this._able) reportOutcome(auth, 'start', 'unsupported')
    }
    this._uploader = sharedUploader(auth)
    this._listen()
    this._uploader.wake()
    this._renew()
    this._describe()
    this._refresh()
  }

  async _askAgain() {
    if (this._config) {
      const {auth} = this.appState
      const config = await recordingsConfig(auth, {
        again: true,
        patience: LONG_PATIENCE,
      })
      this._configChanged({detail: {auth, config}})
    } else await this._arrive({again: true})
    await this.updateComplete
    this.renderRoot.querySelector('#ask-again')?.focus()
  }

  // The service can pause one kind of phone and leave the rest running.
  get _paused() {
    return this._config.can_record === false
  }

  _has(feature) {
    return this._config?.features?.[feature] === true
  }

  // Whether the page shows an interview. What is recorded decides, once
  // something is.
  get _asks() {
    return this._has('interview') && this._mode === 'interview'
  }

  get _mode() {
    const {key, mode} = this._recorder ?? {}
    if (key) return mode
    return this._has('interview') ? this._way : 'story'
  }

  get _longest() {
    return this._config.max_ms || TWO_HOURS
  }

  _listen() {
    if (this._heard) return
    this._heard = true
    this._waiting = this._uploader.state === WAITING
    this._told = this._uploader.words
    const uploader = this._uploader
    uploader.addEventListener('state', ({detail}) => {
      if (uploader !== this._uploader) return
      this._waiting = detail.state === WAITING
      this._slow = detail.state === SLOW
      this._told = detail.words
    })
    uploader.addEventListener('refused', ({detail}) => {
      if (uploader !== this._uploader) return
      const {key, state} = this._recorder ?? {}
      // Also for an earlier story, which nobody else would mention
      if (detail.code !== 'too_long') this._sayRefusal(detail)
      else if (detail.key === key && state === RECORDING)
        this._stop({full: true})
    })
    sharedOutbox().addEventListener('change', ({detail}) => {
      this._hold()
      if (detail.key === this._recorder?.key) this._count()
      if (this._open.some(({key}) => key === detail.key)) this._countOpen()
    })
  }

  async _sayRefusal(detail) {
    this._refusal = storyProblem(detail, this._.bind(this))
    const row = await sharedOutbox()
      .story(detail.key)
      .catch(() => null)
    if (isPaused(detail, isInterview(row))) this._refusal = this._(PAUSED)
  }

  async _count() {
    const {key} = this._recorder
    const sums = await sharedOutbox()
      .summary(key)
      .catch(() => null)
    if (sums && key === this._recorder?.key) this._sums = sums
  }

  // What is said to be saved follows what arrives.
  async _countOpen() {
    const rows = await Promise.all(
      this._open.map(async row => {
        const outbox = sharedOutbox()
        const now = await outbox.story(row.key).catch(() => row)
        // Sent, or thrown away in another tab
        if (!now || now.synced || now.discarded) return null
        return {
          ...row,
          ...(await outbox.summary(row.key).catch(() => ({}))),
        }
      })
    )
    this._open = rows.filter(
      row => row && this._open.some(({key}) => key === row.key)
    )
  }

  async _describe() {
    const spark = this._spark
    if (!spark) return
    const found = await describeSpark(this.appState, spark).catch(() => null)
    if (this._spark !== spark || !found) return
    this._suggested = found
    spark.title = found.title
  }

  async _refresh() {
    const account = this._account
    const waiting = waitingStories(sharedOutbox(), account)
    const partway = this._able
      ? unfinishedStories(sharedOutbox(), account)
      : Promise.resolve([])
    const [open, sending] = await Promise.all(
      [partway, waiting].map(rows => rows.catch(() => []))
    )
    if (this._account !== account) return
    this._open = [...open, ...sending]
    const mine = await loadStories(this.appState.auth, {mine: 1}).catch(
      () => []
    )
    if (this._account !== account) return
    this._mine = mine.filter(({state}) => state === 'saved')
  }

  // A recorder for the next story
  _renew() {
    const {part_ms: partMs, max_part_bytes: maxPartBytes} = this._config
    const recorder = new StoryRecorder({
      account: this.appState.auth.claims.sub,
      spark: this._spark,
      ...(partMs ? {partMs} : {}),
      ...(maxPartBytes ? {maxPartBytes} : {}),
    })
    recorder.addEventListener('change', () => this._recorderChanged(recorder))
    recorder.addEventListener('outcome', ({detail: {step, result}}) =>
      reportOutcome(this.appState.auth, step, result)
    )
    this._recorder = recorder
    this._sums = {recordedMs: 0, savedMs: 0, waiting: 0}
  }

  _recorderChanged(recorder) {
    if (recorder !== this._recorder) return
    const running = recorder.state === RECORDING
    if (running && !this._timer) {
      this._timer = setInterval(() => {
        this._tick += 1
        if (recorder.elapsedMs >= this._longest - STOPPING)
          this._stop({full: true})
      }, 500)
    } else if (!running) {
      clearInterval(this._timer)
      this._timer = null
    }
    this.requestUpdate()
  }

  updated(changed) {
    super.updated(changed)
    this._hold()
    const {stream, state} = this._recorder ?? {}
    const picture = this.renderRoot.querySelector('.stage video')
    if (picture && picture.srcObject !== stream) {
      picture.srcObject = stream
      picture.play().catch(() => {})
    }
    if (this.renderRoot.querySelector('.voice') && state === RECORDING) {
      this._openMeter(stream)
    } else this._closeMeter()
    // A late upload update on a detached page must not clear the next bar.
    if (this.isConnected) this._keepClear()
    // The button that had the focus is gone, so the next one gets it.
    if (state === this._lastState) return
    const before = this._lastState
    this._lastState = state
    if (state === RECORDING) {
      const question = this.renderRoot.querySelector('.question')
      const preventScroll = this._hasBar
      this.renderRoot.querySelector('.stop')?.focus({preventScroll})
      question?.scrollIntoView?.({block: 'start'})
    }
    if (state === INTERRUPTED && before === RECORDING) {
      this.renderRoot.querySelector('#go-on')?.focus()
    }
  }

  // The browser scrolls what has the focus to a place above the bar.
  _keepClear() {
    const isOpen = this.isConnected && this.active
    const bar = isOpen && this.renderRoot.querySelector('.bar')
    const {style} = document.documentElement
    style.scrollPaddingBlockEnd = bar ? `${bar.offsetHeight + 12}px` : ''
    // Short messages of the app appear above it, too.
    if (bar)
      style.setProperty('--recording-bar-height', `${bar.offsetHeight}px`)
    else style.removeProperty('--recording-bar-height')
  }

  // ---- How loud the voice is, for a recording without a picture ----

  _openMeter(stream) {
    if (this._metered === stream) return
    this._closeMeter()
    this._metered = stream
    try {
      const context = new AudioContext()
      this._context = context
      const analyser = context.createAnalyser()
      analyser.fftSize = 512
      context.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      const measure = () => {
        analyser.getFloatTimeDomainData(samples)
        const power = samples.reduce((sum, value) => sum + value * value, 0)
        const level = Math.min(1, Math.sqrt(power / samples.length) * 5)
        this.renderRoot
          .querySelector('.voice')
          ?.style.setProperty('--level', level.toFixed(2))
        this._frame = requestAnimationFrame(measure)
      }
      measure()
    } catch {
      // The recording does not depend on it.
    }
  }

  _closeMeter() {
    cancelAnimationFrame(this._frame)
    this._context?.close().catch(() => {})
    this._context = null
    this._metered = null
  }

  // ---- What the page shows ----

  _renderConfigRetry() {
    return isConfigLost(this.appState.auth)
      ? html`<button type="button" id="ask-again" @click=${this._askAgain}>
          ${this._('Try again')}
        </button>`
      : nothing
  }

  renderContent() {
    if (this._config === null) {
      return html`<h1>${this._('Tell a story')}</h1>
        <p>${this._("Recording isn't available right now.")}</p>
        ${this._renderConfigRetry()}`
    }
    if (!this._config || !this._recorder) {
      return html`<p role="status">${this._('Loading…')}</p>`
    }
    if (this._finishing) {
      return html`<grampsjs-story-finish
        .teller=${this._finishing.teller ?? null}
        .about=${this._finishing.about ?? null}
        .skipped=${this._finishing.skipped ?? {}}
        ?interview=${this._finishing.interview ?? false}
        .appState=${this.appState}
        storyKey=${this._finishing.key ?? ''}
        storyId=${this._finishing.id ?? ''}
        .spark=${this._finishing.spark ?? null}
        .longest=${this._finishing.longest ?? 0}
        .full=${this._finishing.full ?? false}
        @story-finish:done=${() => this._refresh()}
        @story-finish:another=${this._another}
      ></grampsjs-story-finish>`
    }
    const {state} = this._recorder
    const started = [RECORDING, INTERRUPTED].includes(state)
    const ready = this._able && !this._paused
    if (this._asks && (ready || started))
      return html`${this._renderInterview(started)}
      ${started ? nothing : this._renderConfigRetry()}`
    return html`
      ${this._renderTop(started, ready)}
      ${ready || started ? this._renderAbout() : this._renderUnable()}
      ${started ? '' : this._renderUnfinished()}
      ${ready || started ? this._renderStarter(started) : nothing}
      ${ready || started
        ? html`<div class="desk">
            <div class="stage">${this._renderStage()}</div>
            <div class="side">
              ${started ? this._renderRunning() : this._renderReady()}
            </div>
          </div>`
        : ''}
      <p class="hidden-words" role="status">${this._sayState()}</p>
      ${started ? this._renderBar() : this._renderMine()}
      ${started ? nothing : this._renderConfigRetry()}
    `
  }

  // Both ways are in view. Without interviews, the heading stands alone.
  _renderTop(started, ready) {
    const title = this._asks ? 'Interview someone' : 'Tell a story'
    if (!this._has('interview') || !(ready || started))
      return html`<h1>${this._(title)}</h1>`
    const choice = (way, words) => html`<button
      type="button"
      id="way-${way}"
      aria-pressed=${this._way === way}
      ?disabled=${started || this._isStarting}
      @click=${() => this._choose(way)}
    >
      ${this._(words)}
    </button>`
    return html`<div class="top">
      <h1 class=${started ? '' : 'hidden-words'}>${this._(title)}</h1>
      <div
        class="ways ${started ? 'gone' : ''}"
        role="group"
        aria-label=${this._('What would you like to do?')}
      >
        ${choice('story', 'Tell a story')}
        ${choice('interview', 'Interview someone')}
      </div>
    </div>`
  }

  // Each way has a story of its own at the service.
  _choose(way) {
    if (this._way === way) return
    this._way = way
    this._planned = null
    this._refusal = ''
  }

  get _answering() {
    return this._asks
      ? this._teller?.handle
      : this.appState.linkedPerson?.handle
  }

  get _aboutName() {
    return nameFor(this._spark, this._suggested, this._answering)
  }

  // Questions about the item, if this reader sees it. Nobody is asked what
  // they remember about themselves.
  get _about() {
    const {type, handle} = this._spark ?? {}
    const isSelf = type === 'person' && handle === this._answering
    if (!this._suggested || isSelf) return []
    return questionsAbout(type, this._aboutName, this._.bind(this))
  }

  // The starter that somebody chose stays above the picture.
  _renderStarter(started) {
    if (!this._has('starters') || this._mode !== 'story') return nothing
    const words = started ? this._recorder.question?.text : this._starter
    if (!words) return nothing
    return html`<div class="question" id="starter">
      <p class="words" tabindex="-1">${words}</p>
      ${started
        ? nothing
        : html`<div>
            <button
              type="button"
              class="plain"
              id="no-starter"
              @click=${() => {
                this._starter = null
              }}
            >
              ${this._('Start without a question')}
            </button>
          </div>`}
    </div>`
  }

  _renderStarters(running) {
    if (!this._has('starters') || this._mode !== 'story') return nothing
    return html`<grampsjs-story-starters
      .appState=${this.appState}
      .about=${this._about}
      ?compact=${running}
      @starter:chosen=${({detail}) => this._takeStarter(detail.text)}
    ></grampsjs-story-starters>`
  }

  async _takeStarter(starter) {
    this._starter = starter
    if (this._recorder.state === RECORDING) {
      await this._ask({index: null, text: cleanQuestion(starter)})
    }
    await this.updateComplete
    const words = this.renderRoot.querySelector('#starter .words')
    words?.focus({preventScroll: true})
    words?.scrollIntoView?.({block: 'nearest'})
  }

  // ---- An interview ----

  _renderInterview(started) {
    const isSet = started || this._teller !== undefined
    return html`
      ${started
        ? html`<h1 class="hidden-words">${this._('Interview someone')}</h1>`
        : html`${this._renderTop(started, true)} ${this._renderAbout()}
          ${this._renderUnfinished()}`}
      ${started ? this._renderAsking() : nothing}
      ${!isSet
        ? html`<div class="setup">
            <grampsjs-story-interviewee
              .appState=${this.appState}
              from=${this._spark?.type === 'person' ? this._spark.handle : ''}
              @story-interviewee:chosen=${({detail}) =>
                this._interview(detail.person)}
            ></grampsjs-story-interviewee>
            ${this._renderPolicy()}
          </div>`
        : html`${started ? nothing : this._renderWhom()}
            <div class="desk ${started ? 'asks' : ''}">
              <div class="stage">${this._renderStage()}</div>
              <div class="side">
                ${started ? this._renderRunning() : this._renderReady()}
              </div>
            </div>`}
      ${isSet && !started ? this._renderPicking() : nothing}
      <p class="hidden-words" role="status">${this._sayState()}</p>
      ${started ? this._renderBar() : this._renderMine()}
    `
  }

  async _interview(somebody) {
    this._teller = somebody
    await this.updateComplete
    this.renderRoot.querySelector('.whom span')?.focus()
  }

  _renderWhom() {
    const name = this._teller?.name
    return html`<p class="whom">
      <span tabindex="-1"
        >${name
          ? this._('Interview with %s', name)
          : this._('You can name them later.')}</span
      >
      <button
        type="button"
        class="plain"
        id="change-whom"
        ?disabled=${this._isStarting}
        @click=${() => {
          this._teller = undefined
        }}
      >
        ${this._(name ? 'Change' : 'Name them now')}
      </button>
    </p>`
  }

  // Who can hear a recording is said there, and not on this page.
  _renderPolicy() {
    return html`<a id="policy" href="/privacy" target="_blank" rel="noopener"
      >${this._('Privacy policy')}<span class="hidden-words">
        ${this._('(opens in a new tab)')}</span
      ></a
    >`
  }

  _renderPicking() {
    return html`<div class="setup">
      <grampsjs-interview-questions
        .appState=${this.appState}
        .about=${this._about}
        .name=${this._aboutName}
        .picks=${this._picks}
        @questions:chosen=${({detail}) => {
          this._picks = detail.picks
        }}
      ></grampsjs-interview-questions>
      ${this._picks.length
        ? html`<button
            type="button"
            class="record again"
            ?disabled=${this._isStarting}
            @click=${() => this._start()}
          >
            <span class="dot" aria-hidden="true"></span>
            ${this._(this._isStarting ? 'Getting ready…' : 'Record')}
          </button>`
        : nothing}
    </div>`
  }

  get _next() {
    const spare = [...this._about, ...spareQuestions.map(text => this._(text))]
    return nextQuestion(this._picks, spare, this._asked)
  }

  // The question in large letters, and what comes after it
  _renderAsking() {
    const {question, state} = this._recorder
    const next = this._next
    const isPaused = state === INTERRUPTED
    return html`<section
      class="question interview"
      aria-label=${this._('Question')}
    >
      <p class="words" id="question" role="status">
        ${question?.text ??
        (question?.index
          ? this._('Ask your own question now.')
          : this._('Say hello, and ask what you like.'))}
      </p>
      ${isPaused
        ? nothing
        : html`<p class="quiet next-words" id="next-words">
              ${next
                ? this._('Next: %s', next)
                : this._('That was the last question. You can ask your own.')}
            </p>
            <div>
              <button
                type="button"
                id="skip"
                ?disabled=${!next}
                @click=${() => this._goOn(next, {skip: true})}
              >
                ${this._('Skip')}
              </button>
            </div>`}
    </section>`
  }

  _renderOwn() {
    if (!this._writing) {
      return html`<div>
        <button
          type="button"
          id="own"
          @click=${() => {
            this._writing = true
          }}
        >
          ${this._('Ask my own')}
        </button>
      </div>`
    }
    return html`<form class="own" @submit=${this._askOwn}>
      <label for="own-words"
        >${this._('Write your question, or just say it')}</label
      >
      <input id="own-words" type="text" maxlength="200" autocomplete="off" />
      <div class="row">
        <button type="submit" id="ask-own">${this._('Ask it now')}</button>
        <button
          type="button"
          @click=${() => {
            this._writing = false
          }}
        >
          ${this._('Go back')}
        </button>
      </div>
    </form>`
  }

  _askOwn(event) {
    event.preventDefault()
    const {value} = this.renderRoot.querySelector('#own-words')
    this._writing = false
    this._goOn(cleanQuestion(value))
  }

  // The little that was said to a question before it was skipped stays out of
  // the interview, until somebody puts it back after Stop.
  async _goOn(text, {skip = false} = {}) {
    const recorder = this._recorder
    const before = recorder.question
    const index = (before?.index ?? -1) + 1
    const after =
      skip && before ? () => this._skipAnswer(recorder, before) : null
    if (!(await this._ask({index, text}, after))) return
    if (text) this._asked = [...this._asked, text]
  }

  async _skipAnswer(recorder, before) {
    const outbox = sharedOutbox()
    const said = (await outbox.takes(recorder.key, {fallback: true}))
      .filter(take => take.question?.index === before.index)
      .reduce((sum, {durationMs}) => sum + durationMs, 0)
    if (said >= SKIP_MS) return
    this._skipped = {...this._skipped, [before.index]: true}
    await outbox
      .updateStory(
        recorder.key,
        old =>
          old && {
            ...old,
            patch: {
              ...old.patch,
              left_out: {
                ...old.patch?.left_out,
                [before.index]: true,
              },
            },
          }
      )
      .catch(() => {})
  }

  // Two quick taps are one.
  async _ask(question, after) {
    if (this._moving) return false
    this._moving = true
    try {
      await this._recorder.ask(question, after)
    } finally {
      this._moving = false
    }
    return this._recorder.question === question
  }

  // Before the first question: whom, which questions, and the first of them
  _prepare(story) {
    const recorder = this._recorder
    if (story) {
      const {interview, patch} = story
      this._teller = interview?.teller ?? null
      this._picks = interview?.picks ?? []
      this._skipped = {...patch?.left_out}
      return
    }
    recorder.mode = this._asks ? 'interview' : 'story'
    recorder.question = null
    recorder.extra = {}
    if (this._asks) {
      const [text = null] = this._picks
      const teller = this._teller ?? null
      this._asked = text ? [text] : []
      recorder.question = {index: 0, text}
      recorder.extra = {
        interview: {teller, picks: this._picks},
        ...(teller ? {patch: {storyteller: personForService(teller)}} : {}),
      }
    } else if (this._has('starters') && this._starter) {
      recorder.question = {index: null, text: cleanQuestion(this._starter)}
    }
  }

  // What was asked before a reload is not asked again.
  async _recall(key) {
    const takes = await sharedOutbox()
      .takes(key)
      .catch(() => [])
    this._asked = takes.map(({question}) => question?.text).filter(Boolean)
  }

  _renderAbout() {
    const {title, people} = this._suggested ?? {}
    if (!title) return nothing
    const picture =
      this._spark.type === 'photo'
        ? {handle: this._spark.handle}
        : people?.[0]?.picture
    return html`<p class="about">
      ${picture
        ? html`<grampsjs-img
            handle=${picture.handle}
            .rect=${picture.rect ?? []}
            size="48"
            ?circle=${this._spark.type === 'person'}
            square
            mime=""
          ></grampsjs-img>`
        : nothing}
      <span>${this._('About %s', title)}</span>
    </p>`
  }

  _renderUnable() {
    if (this._able) {
      return html`<p class="note waiting" id="paused">
        ${this._(
          'Recording is paused on this kind of phone for now. Your saved stories are safe.'
        )}
      </p>`
    }
    return html`<p class="note waiting" id="unable">
      <strong>${this._("Recording doesn't work in this browser yet.")}</strong>
      ${this._('Try Safari on an iPhone, or Chrome on Android.')}
    </p>`
  }

  _unfinishedWords(row) {
    const _ = this._.bind(this)
    const {finished, recordedMs, spark} = row
    if (isInterview(row)) {
      if (finished) return _('Your last interview is waiting on this device.')
      return recordedMs
        ? _('Your last interview stopped partway.')
        : _('Your last interview stopped right at its start.')
    }
    if (finished)
      return spark?.title
        ? _('Your story about %s is waiting on this device.', spark.title)
        : _('Your last story is waiting on this device.')
    if (!recordedMs) return _('Your last story stopped right at its start.')
    return spark?.title
      ? _('Your story about %s stopped partway.', spark.title)
      : _('Your last story stopped partway.')
  }

  // One that is over shows only while something keeps it here.
  _renderUnfinished() {
    const _ = this._.bind(this)
    const rows = this._open.filter(
      ({key, finished}) =>
        !finished || this._waiting || this._uploader.refused.has(key)
    )
    return html`${this._discarded
      ? html`<p class="note" role="status" tabindex="-1" id="discarded">
          ${_(this._discarded)}
        </p>`
      : nothing}
    ${rows.map(
      row => html`<div class="note waiting unfinished">
        <p>
          <strong>${this._unfinishedWords(row)}</strong>
          ${savedWords(row, _)}
        </p>
        <div class="row">
          ${this._paused || row.finished
            ? nothing
            : html`<button
                type="button"
                class="go-on"
                @click=${() => this._start({story: row})}
              >
                ${_(
                  isInterview(row)
                    ? 'Continue the interview'
                    : 'Continue your story'
                )}
              </button>`}
          <button
            type="button"
            class="finish"
            @click=${() => this._finishLater(row)}
          >
            ${_('Finish it')}
          </button>
        </div>
        <grampsjs-story-discard
          .appState=${this.appState}
          storyKey=${row.key}
          @story-discard:done=${({detail}) => this._drop(row, detail)}
        ></grampsjs-story-discard>
      </div>`
    )}`
  }

  async _drop({key: gone}, {partly}) {
    this._refusal = ''
    this._open = this._open.filter(({key}) => key !== gone)
    this._discarded = partly
      ? 'Deleted from this device. For 30 days, a family admin can restore the part that was sent.'
      : 'Deleted from this device.'
    await this.updateComplete
    this.renderRoot.querySelector('#discarded')?.focus()
  }

  _renderStage() {
    const recorder = this._recorder
    if (recorder.state === RECORDING) {
      if (!recorder.hasVideo) {
        return html`<div class="voice" aria-hidden="true">
          <grampsjs-icon
            path=${mdiMicrophone}
            color="currentColor"
            width="64"
            height="64"
          ></grampsjs-icon>
        </div>`
      }
      const side = recorder.stream.getVideoTracks()[0]?.getSettings?.()
      return html`<video
        class=${side?.facingMode === 'environment' ? '' : 'mirror'}
        autoplay
        .muted=${true}
        playsinline
        webkit-playsinline
        aria-label=${this._('What the camera sees')}
      ></video>`
    }
    if (recorder.state === INTERRUPTED) {
      return html`<strong>${this._('Paused')}</strong>`
    }
    return html`<button
      type="button"
      class="record"
      ?disabled=${this._isStarting}
      @click=${() => this._start()}
    >
      <span class="dot" aria-hidden="true"></span>
      ${this._(this._isStarting ? 'Getting ready…' : 'Record')}
    </button>`
  }

  _renderReady() {
    const recorder = this._recorder
    return html`
      ${this._renderFull()}
      ${this._refusal
        ? html`<p class="note" role="alert" id="refusal">
            ${this._refusal} ${this._uploader.refused.size ? this._keeps() : ''}
          </p>`
        : this._renderProblem(recorder.problem)}
      ${recorder.state === STARTING
        ? html`<p role="status">
            ${this._(
              'Your browser may ask to use the camera and microphone. Choose Allow.'
            )}
          </p>`
        : nothing}
      ${this._renderKind()} ${this._renderPolicy()}
      ${this._renderStarters(false)}
    `
  }

  _renderProblem(problem) {
    if (!problem) return nothing
    const _ = this._.bind(this)
    return html`<div class="note" role="alert" id="problem">
        <strong
          >${this._recorder.state === INTERRUPTED
            ? _("Recording didn't start again.")
            : _("Recording didn't start. Nothing was recorded.")}</strong
        >
        ${problem === 'refused'
          ? html`<br />${_('The microphone isn’t allowed on this site yet.')}
              ${_(
                permissionHelp(navigator.userAgent, navigator.maxTouchPoints)
              )}`
          : _(problems[problem] ?? problems.busy)}
      </div>
      <div>
        <button type="button" id="try-again" @click=${() => this._start()}>
          ${_('Try again')}
        </button>
      </div>`
  }

  _renderKind() {
    const choice = (voice, icon, words) => html`<button
      type="button"
      aria-pressed=${this._voiceOnly === voice}
      @click=${() => {
        this._voiceOnly = voice
      }}
    >
      <grampsjs-icon
        path=${icon}
        color="currentColor"
        aria-hidden="true"
      ></grampsjs-icon>
      ${this._(words)}
    </button>`
    return html`<div class="row" role="group" aria-label=${this._('Record')}>
      ${choice(false, mdiVideo, 'Video')}
      ${choice(true, mdiMicrophone, 'Audio only')}
    </div>`
  }

  _renderRunning() {
    const recorder = this._recorder
    const paused = recorder.state === INTERRUPTED
    const _ = this._.bind(this)
    const {savedMs, recordedMs} = this._sums
    return html`
      <div class="time ${paused ? 'paused' : ''}" role="timer">
        <span class="dot" aria-hidden="true"></span>
        ${clock(recorder.elapsedMs)}
      </div>
      ${paused
        ? this._renderPaused()
        : html`<p id="saved">
              ${savedMs >= 1000
                ? _('Saved so far: %s', spokenLength(savedMs, _))
                : ''}
              ${savedMs < 1000 && recordedMs && !this._waiting
                ? _('Saving…')
                : nothing}
              ${this._waiting && recordedMs > savedMs
                ? html`<br />${this._told || !this._keeps()
                      ? `${this._told || _('No connection.')} ${this._keeps()}`
                      : _(
                          "No connection. The rest is on this device, and it's sent when you're online and signed in here."
                        )}`
                : nothing}
              ${this._slow && recordedMs > savedMs && this._keeps()
                ? html`<br />${_('The rest is on this device, still sending.')}`
                : nothing}
            </p>
            ${this._renderLimits()} ${this._renderControls()}`}
    `
  }

  _renderLimits() {
    // A visitor's story is short, and so is its warning.
    const minutes = this._longest > 2 * WARNING ? 10 : 1
    const ends = this._longest - this._recorder.elapsedMs <= minutes * 60 * 1000
    return html`${this._renderFull()}
    ${ends
      ? html`<p class="note" role="alert" id="ends-soon">
          ${this._(
            minutes === 10
              ? '10 minutes left in this recording.'
              : '1 minute left in this recording.'
          )}
        </p>`
      : nothing}
    ${this._refusal
      ? html`<p class="note" role="alert" id="refusal">
          ${this._refusal} ${this._keeps()}
        </p>`
      : nothing}`
  }

  // Also for an earlier story that is still on its way
  _renderFull() {
    if (!this._recorder.full && !sharedOutbox().isLoose()) return nothing
    return html`<p class="note" role="alert" id="full-device">
      ${this._(fullWords())}
    </p>`
  }

  // Not while only this page holds it
  _keeps() {
    return sharedOutbox().isLoose() || this._recorder.full
      ? ''
      : this._('This device keeps what isn’t saved yet.')
  }

  _renderPaused() {
    const {reason, problem} = this._recorder
    return html`${problem
        ? this._renderProblem(problem)
        : html`<div class="note" role="alert" id="stopped">
            <strong
              >${this._('Recording stopped.')}
              ${savedWords(this._sums, this._.bind(this))}</strong
            >
            ${this._(interruptions[reason] ?? '')}
          </div>`}
      ${this._renderFull()}
      <button
        type="button"
        class="main"
        id="go-on"
        @click=${() => this._start()}
      >
        ${this._(this._asks ? 'Continue the interview' : 'Continue your story')}
      </button>
      <button type="button" id="finish" @click=${() => this._stop()}>
        ${this._('Finish it')}
      </button>`
  }

  _renderControls() {
    const recorder = this._recorder
    const {cameraProblem, hasVideo, canFlip} = recorder
    const tool = (id, icon, words, act) => html`<button
      type="button"
      id=${id}
      @click=${act}
    >
      <grampsjs-icon
        path=${icon}
        color="currentColor"
        aria-hidden="true"
      ></grampsjs-icon>
      ${this._(words)}
    </button>`
    return html`
      ${cameraProblem && !hasVideo
        ? html`<p class="note" role="status" id="camera-problem">
            ${this._(cameraProblems[cameraProblem])}
          </p>`
        : nothing}
      ${this._hasBar ? nothing : this._renderStop()}
      <div class="row">
        ${hasVideo && canFlip
          ? tool('flip', mdiCameraFlip, 'Flip camera', () => recorder.flip())
          : nothing}
        ${hasVideo
          ? tool('rest', mdiVideoOff, 'Rest the camera', () =>
              recorder.restCamera()
            )
          : tool('camera', mdiVideo, 'Turn the camera on', () =>
              recorder.bringCameraBack()
            )}
      </div>
      ${this._asks ? this._renderOwn() : this._renderStarters(true)}
      ${hasVideo && !canFlip
        ? this._renderDevices(
            'Camera',
            recorder.cameras,
            recorder.cameraId,
            device => recorder.useCamera(device)
          )
        : nothing}
      ${window.matchMedia('(pointer: coarse)').matches
        ? nothing
        : this._renderDevices(
            'Microphone',
            recorder.microphones,
            recorder.microphoneId,
            device => recorder.useMicrophone(device)
          )}
    `
  }

  _renderStop() {
    return html`<button type="button" class="stop" @click=${() => this._stop()}>
      <grampsjs-icon
        path=${mdiStop}
        color="#fff"
        width="34"
        height="34"
        aria-hidden="true"
      ></grampsjs-icon>
      ${this._('Stop')}
    </button>`
  }

  // A question above the picture would push Stop out of a small window.
  get _hasBar() {
    return (
      this._recorder?.state === RECORDING &&
      (this._asks || this._has('starters'))
    )
  }

  _renderBar() {
    if (!this._hasBar) return nothing
    const next = this._asks && this._next
    return html`<div class="bar">
      <div>
        ${this._asks
          ? html`<button
              type="button"
              class="main"
              id="next"
              aria-describedby="next-words"
              ?disabled=${!next}
              @click=${() => this._goOn(next)}
            >
              ${this._('Next question')}
            </button>`
          : nothing}
        ${this._renderStop()}
      </div>
    </div>`
  }

  // A laptop with a second camera or microphone shows them all.
  _renderDevices(title, devices, current, use) {
    if (devices.length < 2) return nothing
    return html`<fieldset class="devices">
      <legend>${this._(title)}</legend>
      <div class="row">
        ${devices.map(
          ({deviceId, label}, index) => html`<button
            type="button"
            aria-pressed=${deviceId === current}
            @click=${() => use(deviceId)}
          >
            ${label.replace(/\s*\([\da-f]{4}:[\da-f]{4}\)$/i, '') ||
            `${this._(title)} ${index + 1}`}
          </button>`
        )}
      </div>
    </fieldset>`
  }

  _renderMine() {
    const isAdmin = Boolean(this.appState.permissions?.canEdit)
    if (!this._mine.length && !isAdmin) return nothing
    return html`<div class="mine">
      ${isAdmin
        ? html`<p>
            <a class="button" href="/new-stories"
              >${this._('New stories from the family')}</a
            >
          </p>`
        : nothing}
      ${this._mine.length
        ? html`<details
            ?open=${this._paused || !this._able}
            @story:changed=${this._mineChanged}
          >
            <summary>
              ${this._('Your recordings (%s)', this._mine.length)}
            </summary>
            <ul>
              ${this._mine.map(
                story => html`<li>
                  <grampsjs-story-card
                    .appState=${this.appState}
                    .story=${story}
                  ></grampsjs-story-card>
                </li>`
              )}
            </ul>
          </details>`
        : nothing}
    </div>`
  }

  _mineChanged({detail: {id, story}}) {
    this._mine = this._mine.flatMap(old => {
      if (old.id !== id) return [old]
      return story?.state === 'saved' ? [story] : []
    })
  }

  // Between the tap and the first second that is recorded
  get _isStarting() {
    return this._asking || this._recorder.state === STARTING
  }

  // Said aloud when it changes, and not with every second of the timer
  _sayState() {
    const {state, hasVideo} = this._recorder
    if (this._isStarting) return this._('Getting ready…')
    if (state !== RECORDING) return ''
    return this._(hasVideo ? 'Recording video' : 'Recording audio')
  }

  // ---- What the person does ----

  async _start(options) {
    this._opening = true
    this._hold()
    try {
      await this._begin(options)
    } finally {
      this._opening = false
      this._hold()
    }
  }

  async _begin({story} = {}) {
    const recorder = this._recorder
    if (story) {
      this._spark = story.spark
      this._suggested = null
      this._describe()
    }
    this._refusal = ''
    this._discarded = ''
    if (!recorder.key) {
      recorder.spark = this._spark
      if (!story && !(await this._askForStory())) return
    }
    if (!recorder.key) {
      this._prepare(story)
      if (story && isInterview(story)) await this._recall(story.key)
    }
    const {key, remoteId, spark} = this._planned ?? {}
    if (!recorder.key && !story) recorder.spark = spark
    await recorder.start({video: !this._voiceOnly, story, remoteId, key})
    // Another tab was faster with it.
    if (recorder.problem === 'elsewhere') this._planned = null
    if (recorder.state === RECORDING) {
      this._planned = null
      this._open = this._open.filter(({key}) => key !== recorder.key)
      this._count()
    }
  }

  // An id that was not used, because the camera was refused, serves the next
  // try.
  async _askForStory() {
    if (this._asking) return false
    this._asking = true
    const outbox = sharedOutbox()
    try {
      this._planned ??= await planStory(
        outbox,
        this._account,
        this._spark,
        undefined,
        this._asks ? 'interview' : 'story'
      )
      const plan = this._planned
      if (!plan.remoteId) {
        const remoteId = await openStory(this.appState.auth, plan)
        this._planned = {...plan, remoteId}
        if (remoteId)
          await outbox.updateStory(plan.key, old => old && {...old, remoteId})
      }
      return true
    } catch (error) {
      // The service wants no story now, so there is none to come back to.
      const {key} = this._planned ?? {}
      this._planned = null
      if (key) await outbox.updateStory(key, () => null)
      this._refusal = error.words
      return false
    } finally {
      this._asking = false
    }
  }

  async _stop({full = false} = {}) {
    const recorder = this._recorder
    const key = await recorder.stop()
    const longest = full ? this._longest : 0
    const {spark, full: noRoom} = recorder
    this._finishing = {
      ...{key, spark, longest, full: noRoom},
      interview: isInterview(recorder),
      teller: isInterview(recorder) ? this._teller : null,
      skipped: this._skipped,
    }
  }

  // What somebody already said about the names after Stop is not asked again.
  _namedBefore({interview, patch}) {
    return {
      interview: true,
      teller: patch?.storyteller
        ? person(patch.storyteller)
        : interview?.teller,
      about: patch?.subjects?.map(person).filter(Boolean) ?? null,
    }
  }

  async _finishLater(row) {
    this._open = this._open.filter(({key}) => key !== row.key)
    await sharedOutbox().updateStory(
      row.key,
      old => old && {...old, finished: true}
    )
    this._finishing = {
      ...{key: row.key, spark: row.spark},
      ...(isInterview(row) ? this._namedBefore(row) : {}),
      // Before Stop, only Skip leaves something out.
      skipped: row.patch?.left_out,
    }
  }

  _another() {
    this._refusal = ''
    this._clearQuestions()
    this._finishing = null
    this._renew()
    this._refresh()
    if (new URLSearchParams(window.location.search).has('story')) {
      window.history.replaceState({}, '', '/record')
    }
  }
}

customElements.define('grampsjs-view-record', GrampsjsViewRecord)
