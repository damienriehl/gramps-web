import {css, html, LitElement} from 'lit'
import {mdiPause, mdiPlay} from '@mdi/js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {countPage} from '../pageCounts.js'
import {clock} from '../recordings/format.js'
import {reportOutcome} from '../recordings/api.js'
import {
  findMoment,
  NotReadyError,
  openTake,
  playableTakes,
  startOf,
  takeId,
} from '../recordings/playback.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'

const IDLE = 'idle'
const LOADING = 'loading'
const LOADED = 'loaded'
const PLAYING = 'playing'
const FAILED = 'failed'
// The numbers of MediaError for a file that this browser cannot decode
const UNPLAYABLE = [3, 4]
// How long a player may take before its first moment
const PLAY_PATIENCE = 15000

// Only one story plays at a time.
let playing = null

// Plays the takes of a story one after the other, as one recording.
class GrampsjsStoryPlayer extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
        }

        video {
          display: block;
          width: 100%;
          max-height: min(56vh, 560px);
          margin-block-end: 12px;
          border-radius: 12px;
          background: #1c1c1c;
        }

        video[hidden] {
          display: none;
        }

        .controls {
          display: grid;
          grid-template-columns: auto minmax(0, 1fr);
          align-items: center;
          gap: 4px 14px;
        }

        .play {
          width: 64px;
          min-height: 64px;
          padding: 0;
          border-color: var(--md-sys-color-primary);
          border-radius: 50%;
          background: var(--md-sys-color-primary);
        }

        .play:hover {
          background: color-mix(
            in srgb,
            var(--md-sys-color-primary) 88%,
            black
          );
        }

        input {
          width: 100%;
          height: 44px;
          margin: 0;
          accent-color: var(--md-sys-color-primary);
        }

        .time {
          font-variant-numeric: tabular-nums;
        }

        p {
          margin: 8px 0 0;
        }

        p:empty {
          display: none;
        }
      `,
    ]
  }

  static get properties() {
    return {
      story: {attribute: false},
      // gets the first take before anybody taps, so that a phone starts at once
      eager: {type: Boolean},
      transcripts: {type: Boolean},
      _state: {state: true},
      _progress: {state: true},
      _prompt: {state: true},
      _position: {state: true},
      _index: {state: true},
      // the file is not for this device
      _notReady: {state: true},
      _noPicture: {state: true},
    }
  }

  constructor() {
    super()
    this.story = null
    this.eager = false
    this._reset()
  }

  _reset() {
    this._abort?.abort()
    this._abort = new AbortController()
    this._sources?.forEach(source =>
      Promise.resolve(source).then(
        ({release}) => release(),
        () => {}
      )
    )
    this._sources = new Map()
    this._resetPlayback()
  }

  _resetPlayback() {
    this._turn = (this._turn ?? 0) + 1
    this._measuring = null
    this._pendingSeek = null
    this._prompt = false
    this._playlist = this.transcripts && this._takes.map(takeId).join(' ')
    this._wanted = false
    this._index = 0
    this._position = 0
    this._progress = 0
    this._state = IDLE
    this._shown = null
    this._notReady = false
    this._noPicture = false
    clearTimeout(this._startTimer)
  }

  disconnectedCallback() {
    this._pause()
    super.disconnectedCallback()
    this._reset()
    if (playing === this) playing = null
  }

  // A take that was cut off at its start has nothing to play.
  get _takes() {
    return playableTakes(this.story)
  }

  get _media() {
    return this.renderRoot.querySelector('video')
  }

  get _id() {
    return takeId(this._takes[this._index] ?? {})
  }

  get _time() {
    return (this._position - startOf(this._takes, this._index)) / 1000
  }

  get _length() {
    return startOf(this._takes, this._takes.length) || this.story?.duration_ms
  }

  willUpdate(changed) {
    const before = changed.get('story')
    if (changed.has('story') && before && before.id !== this.story?.id) {
      this._pause()
      this._reset()
    } else if (this.transcripts && changed.has('story')) {
      this._checkPlaylist()
    }
  }

  // Change the selection in the tap itself, keeping prepared sources by take.
  setPlaylist(takes) {
    this.story = {...this.story, takes}
    this._checkPlaylist()
  }

  _checkPlaylist() {
    if (this._playlist === this._takes.map(takeId).join(' ')) return
    this._pause()
    this._resetPlayback()
  }

  updated(changed) {
    if (
      this.transcripts &&
      (changed.has('_position') ||
        changed.has('_state') ||
        changed.has('_index'))
    ) {
      const take = this._takes[this._index]
      if (take)
        fireEvent(this, 'story-player:position', {
          take: takeId(take),
          ms: this._position - startOf(this._takes, this._index),
          playing: this._state === PLAYING,
        })
    }
    if (changed.has('_index'))
      fireEvent(this, 'story-player:take', {index: this._index})
    if (
      this.eager &&
      (changed.has('story') || changed.has('eager')) &&
      this._takes.length &&
      this._state === IDLE
    ) {
      this._show(0)
    }
  }

  render() {
    const running = this._state === PLAYING
    const busy = this._state === LOADING
    const length = this._length ?? 0
    const picture = this._takes[this._index]?.kind === 'video'
    return html`
      <!-- Inline, or an iPhone opens its own full-screen player -->
      <video
        playsinline
        webkit-playsinline
        preload="auto"
        ?hidden=${!picture ||
        this._noPicture ||
        [IDLE, FAILED].includes(this._state)}
        aria-label=${this._('The recording')}
        @loadedmetadata=${this._look}
        @resize=${this._look}
        @playing=${() => {
          if (this._media.paused) return
          if (this._shown !== this._index) {
            this._silencing = true
            this._media.pause()
            return
          }
          this._takeTurn()
          clearTimeout(this._startTimer)
          this._state = PLAYING
          this._report('ok')
        }}
        @waiting=${() => {
          if (this._shown === this._index && !this._media.paused)
            this._state = LOADING
        }}
        @pause=${this._paused}
        @timeupdate=${this._moved}
        @ended=${this._ended}
        @error=${this._failed}
      ></video>
      <div class="controls">
        <button
          type="button"
          class="play"
          aria-label=${this._(running || busy ? 'Pause' : 'Play')}
          aria-busy=${busy}
          @click=${this._toggle}
        >
          <grampsjs-icon
            path=${running || busy ? mdiPause : mdiPlay}
            color="var(--md-sys-color-on-primary)"
            width="34"
            height="34"
            aria-hidden="true"
          ></grampsjs-icon>
        </button>
        <div>
          <input
            type="range"
            min="0"
            max=${length}
            step="1000"
            .value=${String(this._position)}
            aria-label=${this._('Position in the recording')}
            aria-valuetext=${this._(
              '%s of %s',
              clock(this._position),
              clock(length)
            )}
            @input=${this._seek}
          />
          <span class="time">${clock(this._position)} / ${clock(length)}</span>
        </div>
      </div>
      <p role="status">${this._statusText()}</p>
    `
  }

  _statusText() {
    if (this._state === LOADING && this._progress < 1) {
      return this._progress
        ? this._('Getting the recording… %s%', Math.round(this._progress * 100))
        : this._('Getting the recording…')
    }
    if (
      this._state === LOADED &&
      this._wanted &&
      (!this.transcripts || this._prompt)
    ) {
      return this._("It's ready. Tap Play.")
    }
    if (this._state === FAILED) {
      return this._(
        this._notReady
          ? "This story isn't ready for this device yet. Please try again in a few minutes."
          : "This recording doesn't play yet. Please try again in a few minutes."
      )
    }
    return ''
  }

  // A black picture helps nobody. The voice goes on without it.
  _look() {
    this._noPicture = !this._media.videoWidth
  }

  _fail(notReady) {
    clearTimeout(this._startTimer)
    this._notReady = notReady
    this._state = FAILED
    this._report('failed')
  }

  get _isUnplayable() {
    return UNPLAYABLE.includes(this._media?.error?.code)
  }

  _source(id) {
    if (!this._sources.has(id)) {
      const source = openTake(this.appState.auth, this.story.id, id, {
        signal: this._abort.signal,
        media: this._media,
        onProgress: share => {
          if (this._id === id) this._progress = share
        },
      })
      this._sources.set(id, source)
      source.then(
        ready => {
          if (this.transcripts && this._sources.get(id) === source)
            this._sources.set(id, ready)
        },
        () => {
          if (this._sources.get(id) === source) this._sources.delete(id)
        }
      )
    }
    return Promise.resolve(this._sources.get(id))
  }

  _ownsTurn(turn = this._turn) {
    return this._turn === turn && this._wanted && playing === this
  }

  // Only the newest target can set the source or the time after an await.
  async _show(index) {
    const turn = ++this._turn
    const {signal} = this._abort
    const current = () => !signal.aborted && this._turn === turn
    this._index = index
    this._progress = 0
    if (this._state !== PLAYING) this._state = LOADING
    try {
      const {url} = await this._source(this._id)
      if (!current()) return
      const media = this._media
      if (this._shown !== index) {
        this._attach(index, url)
        await this._measured(media, current)
      } else if (this._measuring) await this._measuring
      // A pause can cancel the start while the attached take still needs its time.
      const attached = this._pendingSeek === turn && this._shown === this._index
      if (!current() && !attached) return
      if (media.currentTime !== this._time) media.currentTime = this._time
      this._pendingSeek = null
      this._progress = 1
      if (!current()) return
      if (this._state === LOADING) this._state = LOADED
      if (this._ownsTurn(turn)) await this._start()
    } catch (error) {
      if (current())
        this._fail(error instanceof NotReadyError || this._isUnplayable)
    } finally {
      if (this._pendingSeek === turn) this._pendingSeek = null
    }
  }

  _attach(index, url) {
    this._measuring = null
    this._pendingSeek = this._turn
    this._shown = index
    // Loading a new source drops queued media events from the old one.
    this._silencing = false
    this._media.src = url
  }

  // A recording straight from a browser does not say how long it is, and then
  // it cannot jump. Going past the end makes the player find out.
  async _measured(media, current) {
    const heard = (name, patience) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, patience)
        const end = action => () => {
          clearTimeout(timer)
          action()
        }
        media.addEventListener(name, end(resolve), {once: true})
        media.addEventListener('error', end(reject), {once: true})
      })
    if (media.readyState < 1) await heard('loadedmetadata', 15000)
    if (current() && media.duration === Infinity) {
      // The probe belongs to the attached file, even if a new tap or a
      // pause supersedes the turn that started it.
      const known = heard('durationchange', 3000)
      this._measuring = known
      try {
        media.currentTime = 1e10
        await known
      } finally {
        if (this._measuring === known) {
          this._measuring = null
          media.currentTime = this._index === this._shown ? this._time : 0
        }
      }
    }
  }

  // Plays from the start of a take, and goes on from there
  playTake(id) {
    return this.playFrom(id, 0, true)
  }

  prepare(id, takes = this._takes) {
    // On opening the words, get the first source and the later playable
    // files. Leave joining the parts of other takes until they are needed.
    takes.forEach((take, index) => {
      const wanted =
        id === undefined ? index === 0 || take.processed : takeId(take) === id
      if (wanted) this._source(takeId(take)).catch(() => {})
    })
  }

  // A timestamp can start a recording or move playback that is already running.
  async playFrom(id, ms, count = !this._ownsTurn() || this._prompt) {
    const index = this._takes.findIndex(take => takeId(take) === id)
    if (index < 0) return
    if (this._shown !== index) this._pause()
    else if (!this._measuring) this._media.currentTime = ms / 1000
    this._index = index
    this._position = startOf(this._takes, index) + ms
    await this._play(count)
  }

  _toggle() {
    if (this._state === PLAYING || (this._state === LOADING && this._wanted)) {
      this._pause()
    } else this._play()
  }

  _takeTurn() {
    if (playing !== this) playing?._pause()
    playing = this
    this._wanted = true
    this._prompt = false
  }

  async _play(count = true) {
    if (count && this.isConnected && this._takes.length) {
      countPage(this.appState, 'recording', this.story.id)
    }
    this._takeTurn()
    const ready = this.transcripts && this._sources.get(this._id)
    // A prepared source can be attached and started in the same tap.
    if (this._shown !== this._index && ready?.url && this._state !== FAILED) {
      this._attach(this._index, ready.url)
    }
    // Right after the tap when it is there already: a phone insists on that.
    if (
      !this._measuring &&
      this._shown === this._index &&
      this._state !== FAILED
    ) {
      if (this._pendingSeek !== null) {
        this._pendingSeek = null
        this._media.currentTime = this._time
      }
      this._turn += 1
      if (this._state !== PLAYING) this._state = LOADED
      this._progress = 1
      await this._start()
      return
    }
    if (this._state === FAILED) {
      this._shown = null
      this._sources.delete(this._id)
    }
    await this._show(this._index)
  }

  async _start() {
    const turn = this._turn
    if (!this._ownsTurn(turn)) return
    const media = this._media
    clearTimeout(this._startTimer)
    // Some phones neither play nor say why.
    this._startTimer = setTimeout(() => {
      if (!this._ownsTurn(turn) || media.readyState > 1) return
      this._wanted = false
      media.pause()
      this._shown = null
      this._sources.delete(this._id)
      this._fail(true)
    }, PLAY_PATIENCE)
    try {
      await media.play()
      if (!this._ownsTurn(turn)) return
      if (this._index + 1 < this._takes.length) {
        this._source(takeId(this._takes[this._index + 1])).catch(() => {})
      }
    } catch (error) {
      // The tap was too long ago for this phone, so it takes another one.
      if (!this._ownsTurn(turn)) return
      if (error?.name === 'AbortError') clearTimeout(this._startTimer)
      if (error?.name === 'NotAllowedError') {
        clearTimeout(this._startTimer)
        this._prompt = true
        this._state = LOADED
      }
    }
  }

  _pause() {
    this._turn += 1
    this._wanted = false
    this._prompt = false
    clearTimeout(this._startTimer)
    this._media?.pause()
    if ([PLAYING, LOADING].includes(this._state)) {
      this._state = this._shown === this._index ? LOADED : IDLE
    }
  }

  _paused() {
    if (this._silencing) {
      this._silencing = false
      return
    }
    // A media pause can also come from switching sources. Only update the controls.
    if (this._state === PLAYING && !this._media.ended) {
      this._state = LOADED
      this._prompt = true
    }
  }

  _moved() {
    if (this._measuring || this._shown !== this._index) return
    if (this._pendingSeek !== null || this._progress < 1) return
    this._position =
      startOf(this._takes, this._index) + this._media.currentTime * 1000
  }

  async _ended() {
    if (this._measuring || !this._ownsTurn() || this._index !== this._shown)
      return
    if (this._index + 1 >= this._takes.length) {
      this._wanted = false
      this._position = 0
      this._index = 0
      this._state = IDLE
      if (this._takes.length === 1) {
        this._media.currentTime = 0
        this._state = LOADED
      }
      return
    }
    this._position = startOf(this._takes, this._index + 1)
    await this._show(this._index + 1)
  }

  async _seek(event) {
    const {index, ms} = findMoment(this._takes, Number(event.target.value))
    this._position = startOf(this._takes, index) + ms
    if (this._shown === index && this._index === index) {
      if (!this._measuring) this._media.currentTime = ms / 1000
      return
    }
    if (this._shown === null && !this._wanted && this._state !== LOADING) {
      this._index = index
      return
    }
    await this._show(index)
  }

  // The address of a processed file runs out after ten minutes.
  _failed() {
    if (this._shown === null || this._index !== this._shown) return
    const again = this._retriedAt !== this._index
    this._retriedAt = this._index
    this._shown = null
    this._sources.delete(this._id)
    if (again && this._wanted) this._play()
    else this._fail(this._isUnplayable)
  }

  // Once for each story and result
  _report(result) {
    const said = `${this.story?.id} ${result}`
    if (this._said === said) return
    this._said = said
    reportOutcome(this.appState.auth, 'playback', result)
  }
}

customElements.define('grampsjs-story-player', GrampsjsStoryPlayer)
