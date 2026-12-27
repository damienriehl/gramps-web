// Records a story as a list of takes. A take ends when the camera, the
// microphone or the kind of recording changes, or when something interrupts it.
// Everything goes to the outbox, so recording and Stop need no network.
import {FragmentWalker} from './mp4.js'
import {holdStory, sharedOutbox} from './outbox.js'

export const READY = 'ready'
export const STARTING = 'starting'
export const RECORDING = 'recording'
export const INTERRUPTED = 'interrupted'
export const STOPPED = 'stopped'

const PART_MS = 4000
const MAX_PART_BYTES = 8 * 1024 * 1024
const HEARTBEAT = 1000
// How long the microphone may be silenced before it counts as a call
const MUTE_PATIENCE = 1500
const STOP_PATIENCE = 3000
// A browser can also leave a write without an answer.
const WRITE_PATIENCE = 5000
// An iPhone can say that it records and give nothing.
const DATA_PATIENCE = 10000

// Which format a browser that knows both records. Chrome holds back so much of
// an MP4 file that a tab killed after some seconds leaves nothing playable;
// WebM loses at most the last part.
const FIRST_FORMAT = 'webm'
// Every browser on an iPhone or iPad is Apple's too, whatever its name is.
const APPLE = 'Apple Computer, Inc.'

// Safari has long recorded MP4 only. Newer ones may also know WebM, which was
// never tried there, so they stay with MP4. Tests set `tellAStoryFormat` on
// the window to try the other format.
const firstFormat = () =>
  globalThis.tellAStoryFormat ??
  (globalThis.navigator?.vendor === APPLE ? 'mp4' : FIRST_FORMAT)

// VP8 comes before the plain name, which leaves the choice to the browser.
const TYPES = {
  video: [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ],
  audio: [
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ],
}

export function pickMime(kind, Recorder = globalThis.MediaRecorder) {
  const first = firstFormat()
  return (
    [...TYPES[kind]]
      .sort((a, b) => b.includes(first) - a.includes(first))
      .find(type => Recorder?.isTypeSupported?.(type)) ?? null
  )
}

// Whether this browser can record at all. A refused permission is another
// matter and shows only when recording starts.
export async function canRecord({
  scope = globalThis,
  outbox = sharedOutbox(),
} = {}) {
  if (
    scope.isSecureContext === false ||
    !scope.navigator?.mediaDevices?.getUserMedia ||
    !pickMime('audio', scope.MediaRecorder)
  )
    return false
  try {
    await outbox.ready()
    return true
  } catch {
    return false
  }
}

const refusals = {
  NotAllowedError: 'refused',
  SecurityError: 'refused',
  NotFoundError: 'missing',
  OverconstrainedError: 'missing',
}
const reasonOf = error => refusals[error?.name] ?? 'busy'

// Chrome lists the default microphone twice.
const isReal = ({deviceId}) =>
  !['', 'default', 'communications'].includes(deviceId)

export class StoryRecorder extends EventTarget {
  constructor({
    account,
    spark = null,
    mode = 'story',
    outbox = sharedOutbox(),
    media = globalThis.navigator?.mediaDevices,
    Recorder = globalThis.MediaRecorder,
    Stream = globalThis.MediaStream,
    wakeLock = globalThis.navigator?.wakeLock,
    locks = globalThis.navigator?.locks,
    partMs = PART_MS,
    maxPartBytes = MAX_PART_BYTES,
    now = () => Date.now(),
  }) {
    super()
    Object.assign(this, {
      account,
      spark,
      mode,
      partMs,
      maxPartBytes,
      _outbox: outbox,
      _media: media,
      _Recorder: Recorder,
      _Stream: Stream,
      _wakeLock: wakeLock,
      _locks: locks,
      _now: now,
    })
    this.state = READY
    this.key = null
    // What is being answered: {index, text}, or null. A story has no index, and
    // a question that nobody wrote down has no text.
    this.question = null
    // What else the row of a new story holds
    this.extra = {}
    // What the page shows
    this.stream = null
    this.facing = 'user'
    this.cameras = []
    this.microphones = []
    // Why there is no picture: refused, missing, busy or lost
    this.cameraProblem = null
    this.problem = null
    this.reason = null
    // The device is full, so parts wait in memory only
    this.full = false
    this._audio = null
    this._camera = null
    this._take = null
    this._takes = 0
    this._pastMs = 0
    this._writes = Promise.resolve()
    this._turn = Promise.resolve()
    this._onVisible = () => this._visibilityChanged()
    this._onHide = () => this._flush()
  }

  get hasVideo() {
    return Boolean(this._camera)
  }

  get cameraId() {
    return this._camera?.getSettings?.().deviceId ?? null
  }

  // "Default" is a second name for one of the microphones.
  get microphoneId() {
    const {deviceId, groupId} = this._audio?.getSettings?.() ?? {}
    if (deviceId !== 'default') return deviceId ?? null
    const group = groupId ?? this._defaultMicrophone?.groupId
    const real = this.microphones.find(device => device.groupId === group)
    return real?.deviceId ?? deviceId
  }

  // A phone names the side its camera is on. A webcam has none.
  get canFlip() {
    return (
      this.cameras.length > 1 &&
      Boolean(this._camera?.getSettings?.().facingMode)
    )
  }

  get elapsedMs() {
    return this._pastMs + (this._take ? this._takeMs(this._take) : 0)
  }

  _takeMs(take) {
    return take.ms + this._span(take)
  }

  // Since the last part. A computer that slept did not record meanwhile.
  _span(take) {
    const span = Math.max(0, this._now() - take.cutAt)
    return span > this._stallAfter ? this.partMs : span
  }

  get _stallAfter() {
    return Math.max(DATA_PATIENCE, this.partMs * 2.5)
  }

  _change(fields) {
    Object.assign(this, fields)
    this.dispatchEvent(new CustomEvent('change'))
  }

  // How a step went, for the service's record of phones that fail
  _report(step, result) {
    this.dispatchEvent(new CustomEvent('outcome', {detail: {step, result}}))
  }

  // One change after the other, however fast somebody taps
  _next(step) {
    const turn = this._turn.then(step)
    this._turn = turn.catch(() => {})
    return turn
  }

  // Starts a new story, or goes on with `story` from the outbox.
  // Has to come right after a tap, or a phone does not ask for the camera.
  start({video = true, story = null, remoteId = null, key = null} = {}) {
    return this._next(async () => {
      if (![READY, INTERRUPTED].includes(this.state)) return
      const before = this.state
      this._change({state: STARTING, problem: null, cameraProblem: null})
      let step = 'permission'
      try {
        await this._openDevices(video)
        this._report(step, 'ok')
        step = 'start'
        if (!this.key) await this._openStory(story, remoteId, key)
        this._beginTake()
      } catch (error) {
        this._release()
        const problem = error.problem ?? 'busy'
        this._report(step, problem === 'refused' ? 'refused' : 'failed')
        this._change({state: before, problem})
        return
      }
      this._report('start', 'ok')
      this._watch()
      this._change({state: RECORDING, reason: null})
      this._listDevices()
    })
  }

  async _openStory(story, remoteId, wanted) {
    const key = story?.key ?? wanted ?? crypto.randomUUID()
    const release = await holdStory(key, this._locks)
    if (!release) throw Object.assign(new Error(), {problem: 'elsewhere'})
    this._releaseStory = release
    if (story) {
      const {recordedMs} = await this._outbox.summary(key)
      this._pastMs = recordedMs
      const takes = await this._outbox.takes(key)
      this._takes = takes.length
      this.mode = story.mode ?? 'story'
      this.question = takes[takes.length - 1]?.question ?? null
      // What is said now must not join an answer that was left out.
      const {index} = this.question ?? {}
      if (story.patch?.left_out?.[index])
        this.question = {index: index + 1, text: null}
    } else {
      await this._outbox.addStory({
        key,
        account: this.account,
        mode: this.mode,
        spark: this.spark,
        remoteId,
        ...this.extra,
      })
    }
    this.key = key
  }

  // ---- Camera and microphone ----

  _audioWish(deviceId) {
    return {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(deviceId ? {deviceId: {exact: deviceId}} : {}),
    }
  }

  _videoWish({deviceId, facing = this.facing} = {}) {
    return {
      width: {ideal: 1280},
      height: {ideal: 720},
      frameRate: {ideal: 30, max: 30},
      ...(deviceId
        ? {deviceId: {exact: deviceId}}
        : {facingMode: {ideal: facing}}),
    }
  }

  async _openDevices(video) {
    if (video && !pickMime('video', this._Recorder)) {
      this.cameraProblem = 'missing'
    } else if (video) {
      try {
        // Both at once, so that the person answers one question
        this._adopt(
          await this._media.getUserMedia({
            audio: this._audioWish(this._wantedMicrophone),
            video: this._videoWish({deviceId: this._wantedCamera}),
          })
        )
        return
      } catch (error) {
        this.cameraProblem = reasonOf(error)
      }
    }
    try {
      this._adopt(
        await this._media.getUserMedia({
          audio: this._audioWish(this._wantedMicrophone),
        })
      )
    } catch (error) {
      if (this._wantedMicrophone && reasonOf(error) === 'missing') {
        // The chosen microphone was unplugged.
        this._wantedMicrophone = null
        await this._openDevices(video)
        return
      }
      throw Object.assign(new Error(error?.message), {
        problem: reasonOf(error),
      })
    }
  }

  _adopt(stream) {
    const [audio] = stream.getAudioTracks()
    const [camera] = stream.getVideoTracks()
    if (audio) this._setAudio(audio)
    if (camera) this._setCamera(camera)
  }

  _setAudio(track) {
    const old = this._audio
    this._audio = track
    old?.stop()
    track.onended = () => {
      if (this._audio === track) this.interrupt('microphone')
    }
    track.onmute = () => {
      setTimeout(() => {
        if (this._audio === track && track.muted) this.interrupt('call')
      }, MUTE_PATIENCE)
    }
  }

  _setCamera(track) {
    const old = this._camera
    this._camera = track
    if (old !== track) old?.stop()
    if (!track) return
    this.cameraProblem = null
    // The picture is gone but the voice is not, so the story goes on.
    const lost = () => {
      if (this._camera !== track || this.state !== RECORDING) return
      this._next(async () => {
        if (this._camera !== track) return
        await this._switch(() => this._setCamera(null))
        this._change({cameraProblem: 'lost'})
      })
    }
    track.onended = lost
    track.onmute = () => {
      setTimeout(() => {
        // A phone also stops the picture while another app is in front.
        if (track.muted && globalThis.document?.visibilityState !== 'hidden')
          lost()
      }, MUTE_PATIENCE)
    }
  }

  // Names of cameras and microphones are known only after the person agreed.
  async _listDevices() {
    try {
      const all = await this._media.enumerateDevices()
      const devices = all.filter(isReal)
      const of = kind => devices.filter(device => device.kind === kind)
      this._defaultMicrophone = all.find(
        ({kind, deviceId}) => kind === 'audioinput' && deviceId === 'default'
      )
      this._change({
        cameras: of('videoinput'),
        microphones: of('audioinput'),
      })
    } catch {
      // The page then offers no choice.
    }
  }

  _release() {
    for (const track of [this._audio, this._camera]) {
      if (track) {
        track.onended = null
        track.onmute = null
        track.stop()
      }
    }
    this._audio = null
    this._camera = null
    this.stream = null
  }

  // ---- Takes ----

  _beginTake() {
    const tracks = [this._audio, this._camera].filter(Boolean)
    this.stream = new this._Stream(tracks)
    const kind = this._camera ? 'video' : 'audio'
    const wanted = pickMime(kind, this._Recorder)
    const recorder = new this._Recorder(this.stream, {
      ...(wanted ? {mimeType: wanted} : {}),
      audioBitsPerSecond: 96000,
      ...(this._camera ? {videoBitsPerSecond: 1500000} : {}),
    })
    const take = {
      n: this._takes,
      recorder,
      seq: 0,
      ms: 0,
      cutAt: this._now(),
      mime: wanted,
      walker: /mp4/.test(recorder.mimeType || wanted)
        ? new FragmentWalker()
        : null,
    }
    this._takes += 1
    this._take = take
    recorder.ondataavailable = ({data}) => this._addData(take, data)
    recorder.onerror = () => this._recorderFailed(take)
    recorder.onstop = () => {
      take.stopped = true
      if (!take.stopping) this._recorderFailed(take)
    }
    recorder.start(this.partMs)
    const row = {
      story: this.key,
      n: take.n,
      mime: recorder.mimeType || wanted,
      kind,
      camera: this._cameraSide(),
      ...(this.question ? {question: this.question} : {}),
    }
    this._write(() => this._outbox.addTake(row))
  }

  _cameraSide() {
    if (!this._camera) return 'none'
    const side = this._camera.getSettings?.().facingMode ?? this.facing
    return side === 'environment' ? 'back' : 'front'
  }

  _write(step) {
    this._writes = this._writes.then(step).catch(() => {
      this.full = true
    })
  }

  _addData(take, blob) {
    if (!blob?.size) return
    const ms = this._span(take)
    take.cutAt = this._now()
    take.ms += ms
    if (!this._gotData) this._report('part', 'ok')
    this._gotData = true
    // The service takes parts up to a size. Joined in order, the pieces of a
    // larger one are the same file.
    const pieces = Math.ceil(blob.size / this.maxPartBytes)
    for (let piece = 0; piece < pieces; piece += 1) {
      const from = piece * this.maxPartBytes
      const slice =
        pieces === 1 ? blob : blob.slice(from, from + this.maxPartBytes)
      const {seq} = take
      take.seq += 1
      this._write(async () => {
        const data = await slice.arrayBuffer().catch(() => slice)
        const kept = await this._outbox.addPart({
          story: this.key,
          take: take.n,
          seq,
          // The bytes are safer in the store than a reference to them, but a
          // reference is better than nothing.
          data,
          ms: ms / pieces,
          ...(take.walker ? {whole: take.walker.add(data)} : {}),
        })
        if (!kept) this.full = true
      })
    }
  }

  // Stop has to come to an end, whatever the browser does with the writes.
  async _patiently(write) {
    let timer
    const tooLong = new Promise(resolve => {
      timer = setTimeout(() => {
        this.full = true
        resolve()
      }, WRITE_PATIENCE)
    })
    await Promise.race([
      write.catch(() => {
        this.full = true
      }),
      tooLong,
    ])
    clearTimeout(timer)
  }

  // `release` runs as soon as the recorder has given its last part.
  async _endTake(release) {
    const take = this._take
    if (!take) {
      release?.()
      return
    }
    take.stopping = true
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        // Its last part never came.
        take.isCut = true
        resolve()
      }, STOP_PATIENCE)
      const done = () => {
        clearTimeout(timer)
        resolve()
      }
      take.recorder.onstop = done
      try {
        // After an error, the last part still comes before the stop event.
        if (take.stopped) done()
        else if (take.recorder.state !== 'inactive') take.recorder.stop()
      } catch {
        done()
      }
    })
    this._take = null
    this._pastMs += take.ms
    release?.()
    this._write(() =>
      this._outbox.updateTake(this.key, take.n, {
        ended: true,
        cut: Boolean(take.isCut),
        parts: take.seq,
        durationMs: take.ms,
      })
    )
    await this._patiently(this._writes)
  }

  // A phone that is turned on its side can end the recorder. The next take
  // starts at once with the new shape of the picture.
  _recorderFailed(take) {
    if (this._take !== take || take.stopping) return
    take.stopping = true
    this._next(async () => {
      if (this._take !== take) return
      const quick = this._takeMs(take) < 1000
      await this._endTake()
      if (this.state !== RECORDING) return
      if (quick || this._audio?.readyState !== 'live') {
        await this._pauseFor('stalled')
      } else await this._switch(() => {})
    })
  }

  async _switch(change) {
    await this._endTake()
    change()
    try {
      if (this.state === RECORDING) this._beginTake()
      this._change({})
    } catch {
      await this._pauseFor('stalled')
    }
  }

  // ---- What the person can do while recording ----

  // Ends the answer to one question and begins the answer to the next
  ask(question, after) {
    return this._next(async () => {
      if (this.state !== RECORDING) return
      await this._switch(() => {
        this.question = question
      })
      // Stop may already be queued. Write a Skip before Stop can finish.
      if (after) await this._patiently(after())
    })
  }

  flip() {
    const facing = this.facing === 'user' ? 'environment' : 'user'
    return this._changeCamera({facing})
  }

  useCamera(deviceId) {
    this._wantedCamera = deviceId
    return this._changeCamera({deviceId})
  }

  bringCameraBack() {
    return this._changeCamera({deviceId: this._wantedCamera})
  }

  restCamera() {
    return this._next(async () => {
      if (this.state !== RECORDING || !this._camera) return
      await this._switch(() => this._setCamera(null))
    })
  }

  // The voice goes on in a take of its own while the camera changes: a phone
  // lends only one camera at a time and needs a moment for it.
  _changeCamera(wish) {
    return this._next(async () => {
      if (this.state !== RECORDING) return
      const before = this._camera && {facing: this.facing}
      if (this._camera) await this._switch(() => this._setCamera(null))
      let camera = null
      try {
        camera = await this._askCamera(wish)
        if (wish.facing) this.facing = wish.facing
      } catch (error) {
        camera = before && (await this._askCamera(before).catch(() => null))
        if (!camera) this.cameraProblem = reasonOf(error)
      }
      if (this.state !== RECORDING) camera?.stop()
      else if (camera) await this._switch(() => this._setCamera(camera))
      else this._change({})
    })
  }

  async _askCamera(wish) {
    const stream = await this._media.getUserMedia({
      video: this._videoWish(wish),
    })
    return stream.getVideoTracks()[0]
  }

  useMicrophone(deviceId) {
    this._wantedMicrophone = deviceId
    return this._next(async () => {
      if (this.state !== RECORDING) return
      try {
        const stream = await this._media.getUserMedia({
          audio: this._audioWish(deviceId),
        })
        const [track] = stream.getAudioTracks()
        await this._switch(() => this._setAudio(track))
      } catch {
        this._wantedMicrophone = null
        this._change({})
      }
    })
  }

  // ---- Interruptions ----

  _watch() {
    if (this._timer) return
    this._beatAt = this._now()
    this._timer = setInterval(() => this._beat(), HEARTBEAT)
    globalThis.document?.addEventListener('visibilitychange', this._onVisible)
    globalThis.addEventListener?.('pagehide', this._onHide)
    this._keepAwake()
  }

  _unwatch() {
    clearInterval(this._timer)
    this._timer = null
    globalThis.document?.removeEventListener(
      'visibilitychange',
      this._onVisible
    )
    globalThis.removeEventListener?.('pagehide', this._onHide)
    this._awake?.release?.().catch(() => {})
    this._awake = null
  }

  _beat() {
    const now = this._now()
    const hidden = globalThis.document?.visibilityState === 'hidden'
    // A tab behind others gets fewer turns, so a gap means less there.
    const slept = now - this._beatAt > (hidden ? 90000 : 15000)
    this._beatAt = now
    if (this.state !== RECORDING || !this._take) return
    if (slept) this.interrupt('asleep')
    else if (now - this._take.cutAt > this._stallAfter)
      this.interrupt('stalled')
  }

  _visibilityChanged() {
    if (globalThis.document.visibilityState === 'hidden') {
      this._flush()
      return
    }
    this._keepAwake()
    if (this.state !== RECORDING) return
    if (this._audio?.readyState === 'ended') this.interrupt('call')
    else if (this._audio?.muted) this._audio.onmute?.()
    if (this._camera?.muted) this._camera.onmute?.()
  }

  // The page may never come back, so what is there gets written now.
  _flush() {
    try {
      if (this._take?.recorder.state === 'recording')
        this._take.recorder.requestData()
    } catch {
      // It ended by itself, and its last part is on its way.
    }
  }

  async _keepAwake() {
    try {
      const lock = await this._wakeLock?.request('screen')
      if (this._timer) this._awake = lock
      else lock?.release?.()
    } catch {
      // The screen may go dark. The recording then counts as interrupted.
    }
  }

  // A call, a locked screen, a closed laptop, an unplugged microphone.
  // Keeps what there is and waits for the person.
  interrupt(reason) {
    return this._next(async () => {
      if (this.state === RECORDING) await this._pauseFor(reason)
    })
  }

  async _pauseFor(reason) {
    await this._endTake()
    this._release()
    this._unwatch()
    if (reason === 'stalled') this._report('part', 'failed')
    // Nothing came at all, so there is nothing to go on with.
    if (!this._pastMs) this._change({state: READY, problem: 'silent'})
    else {
      this._report('interruption', reason === 'stalled' ? 'failed' : 'ok')
      this._change({state: INTERRUPTED, reason})
    }
  }

  // Never waits for the network. Answers the key of the story.
  stop() {
    return this._next(async () => {
      if (![RECORDING, INTERRUPTED].includes(this.state)) return this.key
      // The camera and the microphone go off first.
      await this._endTake(() => {
        this._release()
        this._unwatch()
      })
      await this._patiently(
        this._outbox.updateStory(
          this.key,
          old => old && {...old, finished: true}
        )
      )
      this._releaseStory?.()
      this._report('finish', this._pastMs ? 'ok' : 'failed')
      this._change({state: STOPPED})
      return this.key
    })
  }
}
