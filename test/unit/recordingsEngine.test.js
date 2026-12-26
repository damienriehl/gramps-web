import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {Auth, SessionExpiredError, storeAuthSession} from '../../src/api.js'
import {recordingsRequest, RecordingsError} from '../../src/recordings/api.js'
import {
  holdStory,
  Outbox,
  unfinishedStories,
  waitingStories,
} from '../../src/recordings/outbox.js'
import {
  canRecord,
  INTERRUPTED,
  pickMime,
  READY,
  RECORDING,
  STOPPED,
  StoryRecorder,
} from '../../src/recordings/recorder.js'
import {actionFor, Uploader} from '../../src/recordings/uploader.js'
import {fakeIndexedDb, FakeKeyRange} from './fakeIndexedDb.js'
import {box, file, fragment} from './mp4Boxes.js'

class Track {
  constructor(kind, settings = {}) {
    Object.assign(this, {kind, readyState: 'live', muted: false})
    this.getSettings = () => settings
  }

  stop() {
    this.readyState = 'ended'
  }
}

class Stream {
  constructor(tracks) {
    this.tracks = tracks
  }

  getAudioTracks() {
    return this.tracks.filter(({kind}) => kind === 'audio')
  }

  getVideoTracks() {
    return this.tracks.filter(({kind}) => kind === 'video')
  }
}

let recorders
class Recorder {
  static isTypeSupported(type) {
    return ['video/mp4', 'audio/mp4'].includes(type)
  }

  constructor(stream, options) {
    Object.assign(this, {
      stream,
      options,
      state: 'inactive',
      mimeType: options.mimeType,
    })
    recorders.push(this)
  }

  start() {
    this.state = 'recording'
  }

  give(text) {
    this.ondataavailable({data: new Blob(text ? [text] : [])})
  }

  requestData() {
    this.give('flushed')
  }

  stop() {
    this.state = 'inactive'
    queueMicrotask(() => {
      this.give(this.lastPart ?? 'last')
      this.onstop()
    })
  }
}

const named = name => Object.assign(new Error(name), {name})
const phone = {
  getUserMedia: vi.fn(),
  enumerateDevices: async () => [
    {kind: 'videoinput', deviceId: 'front', label: 'Front'},
    {kind: 'videoinput', deviceId: 'back', label: 'Back'},
    {kind: 'audioinput', deviceId: 'default', label: 'Default'},
    {kind: 'audioinput', deviceId: 'mic', label: 'Microphone'},
  ],
}

let outbox
let clock
let factory
const recorderFor = options =>
  new StoryRecorder({
    account: 'rosa',
    outbox,
    media: phone,
    Recorder,
    Stream,
    wakeLock: null,
    locks: null,
    partMs: 4000,
    now: () => clock,
    ...options,
  })
const later = ms => {
  clock += ms
}
const parts = key =>
  factory.stores.parts.rows.filter(({row}) => row.story === key)
const texts = key =>
  parts(key).map(({row}) => [
    row.take,
    row.seq,
    new TextDecoder().decode(new Uint8Array(row.data ?? [])),
  ])

beforeEach(() => {
  vi.stubGlobal('IDBKeyRange', FakeKeyRange)
  recorders = []
  clock = 1000
  factory = fakeIndexedDb()
  outbox = new Outbox(factory)
  phone.getUserMedia.mockReset()
  phone.getUserMedia.mockImplementation(async ({audio, video}) => {
    const facingMode = video?.facingMode?.ideal ?? 'user'
    return new Stream([
      ...(audio ? [new Track('audio', {deviceId: 'mic'})] : []),
      ...(video ? [new Track('video', {facingMode})] : []),
    ])
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the format', () => {
  const knows = (...names) => ({
    isTypeSupported: type => names.some(name => type.includes(name)),
  })
  const google = 'Google Inc.'
  const apple = 'Apple Computer, Inc.'
  const mp4 = [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'audio/mp4;codecs=mp4a.40.2',
  ]
  const webm = ['video/webm;codecs=vp8,opus', 'audio/webm;codecs=opus']
  const both = Recorder => [
    pickMime('video', Recorder),
    pickMime('audio', Recorder),
  ]

  it.each([
    ['Chrome', google, ['mp4', 'webm'], webm],
    ['Chromium without AAC', google, ['webm'], webm],
    ['Firefox', '', ['webm', 'ogg'], webm],
    ['Safari', apple, ['mp4'], mp4],
    // Also Chrome on an iPhone
    ['Safari that knows WebM', apple, ['mp4', 'webm'], mp4],
    ['a browser that knows neither', '', [], [null, null]],
  ])('fits %s', (_name, vendor, names, types) => {
    vi.stubGlobal('navigator', {vendor})
    expect(both(knows(...names))).toEqual(types)
  })

  it.each([google, apple])('can be switched for a test: %s', vendor => {
    vi.stubGlobal('navigator', {vendor})
    vi.stubGlobal('tellAStoryFormat', 'webm')
    expect(both(knows('mp4', 'webm'))).toEqual(webm)
    // One that knows no other still records.
    expect(both(knows('mp4'))).toEqual(mp4)
    vi.stubGlobal('tellAStoryFormat', 'mp4')
    expect(both(knows('mp4', 'webm'))).toEqual(mp4)
  })

  it.each([
    ['everything is there', {}, true],
    ['no MediaRecorder', {MediaRecorder: undefined}, false],
    [
      'no usable format',
      {MediaRecorder: {isTypeSupported: () => false}},
      false,
    ],
    ['no camera interface', {navigator: {}}, false],
    ['an insecure page', {isSecureContext: false}, false],
  ])('says whether it can record: %s', async (_name, scope, able) => {
    const whole = {
      isSecureContext: true,
      navigator: {mediaDevices: phone},
      MediaRecorder: Recorder,
    }
    expect(await canRecord({scope: {...whole, ...scope}, outbox})).toBe(able)
  })

  it('cannot record without storage on the device', async () => {
    const broken = new Outbox({
      open() {
        throw new Error('SecurityError')
      },
    })
    const scope = {navigator: {mediaDevices: phone}, MediaRecorder: Recorder}
    expect(await canRecord({scope, outbox: broken})).toBe(false)
  })
})

describe('recording', () => {
  it('writes parts in order and never waits for a network to stop', async () => {
    const recorder = recorderFor()
    await recorder.start()
    expect(recorder.state).toBe(RECORDING)
    later(4000)
    recorders[0].give('one')
    later(4000)
    recorders[0].give('two')
    later(1000)
    expect(recorder.elapsedMs).toBe(9000)
    const key = await recorder.stop()
    expect(recorder.state).toBe(STOPPED)
    expect(texts(key)).toEqual([
      [0, 0, 'one'],
      [0, 1, 'two'],
      [0, 2, 'last'],
    ])
    const [take] = await outbox.takes(key)
    expect(take).toMatchObject({
      mime: 'video/mp4',
      kind: 'video',
      camera: 'front',
      ended: true,
      parts: 3,
      durationMs: 9000,
    })
    expect((await outbox.story(key)).finished).toBe(true)
  })

  it('cuts a part that is larger than the service takes', async () => {
    const recorder = recorderFor({maxPartBytes: 4})
    await recorder.start()
    later(4000)
    recorders[0].give('123456789')
    const key = await recorder.stop()
    expect(texts(key).map(([, , text]) => text)).toEqual([
      '1234',
      '5678',
      '9',
      'last',
    ])
  })

  it('makes a take for each camera and keeps the voice in between', async () => {
    const recorder = recorderFor()
    await recorder.start()
    await vi.waitFor(() => expect(recorder.canFlip).toBe(true))
    expect(recorder.microphones.map(({deviceId}) => deviceId)).toEqual(['mic'])
    await recorder.flip()
    await recorder.restCamera()
    expect(recorder.hasVideo).toBe(false)
    await recorder.bringCameraBack()
    const key = await recorder.stop()
    const takes = await outbox.takes(key)
    expect(takes.map(({kind, camera}) => `${kind} ${camera}`)).toEqual([
      'video front',
      'audio none',
      'video back',
      'audio none',
      'video back',
    ])
  })

  it('goes back to the first camera if the other one does not open', async () => {
    const recorder = recorderFor()
    await recorder.start()
    phone.getUserMedia.mockRejectedValueOnce(named('NotReadableError'))
    await recorder.flip()
    expect(recorder.hasVideo).toBe(true)
    expect(recorder.facing).toBe('user')
    await recorder.stop()
  })

  it.each([
    ['NotAllowedError', 'refused'],
    ['NotFoundError', 'missing'],
    ['NotReadableError', 'busy'],
  ])('records the voice alone after %s', async (name, reason) => {
    phone.getUserMedia.mockRejectedValueOnce(named(name))
    const recorder = recorderFor()
    await recorder.start()
    expect(recorder.state).toBe(RECORDING)
    expect(recorder.cameraProblem).toBe(reason)
    const [take] = await outbox.takes(await recorder.stop())
    expect(take).toMatchObject({kind: 'audio', mime: 'audio/mp4'})
  })

  it('can be tried again after the microphone was refused', async () => {
    phone.getUserMedia
      .mockRejectedValueOnce(named('NotAllowedError'))
      .mockRejectedValueOnce(named('NotAllowedError'))
    const recorder = recorderFor()
    await recorder.start()
    expect(recorder.state).toBe(READY)
    expect(recorder.problem).toBe('refused')
    await recorder.start()
    expect(recorder.state).toBe(RECORDING)
    await recorder.stop()
  })

  it('waits after a call and goes on with the same story', async () => {
    const recorder = recorderFor()
    await recorder.start()
    later(5000)
    const [voice] = recorders[0].stream.getAudioTracks()
    voice.muted = true
    voice.onmute()
    await vi.waitFor(() => expect(recorder.state).toBe(INTERRUPTED), 3000)
    expect(recorder.reason).toBe('call')
    expect(voice.readyState).toBe('ended')
    later(60000)
    await recorder.start()
    expect(recorder.state).toBe(RECORDING)
    later(2000)
    const takes = await outbox.takes(await recorder.stop())
    expect(takes.map(take => take.durationMs)).toEqual([5000, 2000])
  })

  it('counts a closed laptop as an interruption, and not its hours', async () => {
    const recorder = recorderFor()
    await recorder.start()
    later(4000)
    recorders[0].give('before')
    later(3 * 60 * 60 * 1000)
    await vi.waitFor(() => expect(recorder.state).toBe(INTERRUPTED), 3000)
    expect(recorder.reason).toBe('asleep')
    expect(recorder.elapsedMs).toBe(8000)
  })

  it('goes on in a new take when the recorder gives up', async () => {
    const recorder = recorderFor()
    await recorder.start()
    later(6000)
    recorders[0].state = 'inactive'
    recorders[0].onerror()
    recorders[0].give('rest')
    recorders[0].onstop()
    await vi.waitFor(() => expect(recorders).toHaveLength(2))
    expect(recorder.state).toBe(RECORDING)
    const key = await recorder.stop()
    expect(texts(key)).toEqual([
      [0, 0, 'rest'],
      [1, 0, 'last'],
    ])
  })

  it('keeps recording on a full phone', async () => {
    const recorder = recorderFor()
    await recorder.start()
    factory.db.full = true
    later(4000)
    recorders[0].give('kept in memory')
    await vi.waitFor(() => expect(recorder.full).toBe(true))
    const key = await recorder.stop()
    expect((await outbox.nextPart(key, 0)).seq).toBe(0)
    expect((await outbox.summary(key)).waiting).toBe(2)
  })
})

describe('after a closed tab', () => {
  it('offers the story, closes its take, and continues it', async () => {
    const first = recorderFor()
    await first.start()
    later(4000)
    recorders[0].give(file(box('ftyp'), box('moov'), fragment()))
    later(4000)
    recorders[0].give(fragment())
    await vi.waitFor(() => expect(texts(first.key)).toHaveLength(2))
    // The tab is gone: nothing stops the recorder.
    const [found] = await unfinishedStories(outbox, 'rosa', null)
    expect(found).toMatchObject({key: first.key, recordedMs: 4000})
    expect(await unfinishedStories(outbox, 'leo', null)).toEqual([])
    const second = recorderFor()
    await second.start({story: found})
    expect(second.elapsedMs).toBe(4000)
    await second.stop()
    const takes = await outbox.takes(first.key)
    expect(takes.map(take => [take.n, take.ended, take.parts])).toEqual([
      [0, true, 2],
      [1, true, 1],
    ])
  })

  it('leaves a story alone that another tab records', async () => {
    const held = new Set()
    const locks = {
      async request(name, _options, run) {
        if (held.has(name)) return run(null)
        held.add(name)
        await run({name})
        return held.delete(name)
      },
    }
    const recorder = recorderFor({locks})
    await recorder.start()
    later(4000)
    recorders[0].give('one')
    expect(await holdStory(recorder.key, locks)).toBe(null)
    expect(await unfinishedStories(outbox, 'rosa', locks)).toEqual([])
    await recorder.stop()
    await vi.waitFor(() => expect(held.size).toBe(0))
  })
})

// ---- Sending ----

function fakeService() {
  const service = {
    calls: [],
    story: {state: 'recording', can: ['share', 'private', 'delete']},
    fail: null,
    bucket: [],
    ends: [],
    senders: new Set(),
  }
  service.request = async (auth, path, {method = 'GET', body} = {}) => {
    service.senders.add(auth.claims.sub)
    const call = `${method} ${path}`
    const failure = service.fail?.(call)
    if (failure) throw failure
    service.calls.push(call)
    if (call === 'POST /stories') return {id: 's1'}
    if (/takes$/.test(path)) return {take: `t-${body.camera}`}
    if (/parts$/.test(path)) return {url: `${path}:${body.seq}`, headers: {}}
    if (/end$/.test(path)) service.ends.push(body)
    if (/finish$/.test(path)) service.story.state = 'saved'
    if (method === 'PATCH') service.patch = body
    return {...service.story}
  }
  service.put = async ({url}, data) => {
    const failure = service.fail?.('PUT')
    if (failure) throw failure
    service.bucket.push([url, new TextDecoder().decode(data)])
  }
  return service
}

function uploaderFor(service, auth = {claims: {sub: 'rosa'}}) {
  const uploader = new Uploader(auth, {
    outbox,
    request: service.request,
    put: service.put,
    wait: () =>
      new Promise(resolve => {
        setTimeout(resolve, 1)
      }),
  })
  const heard = {saved: vi.fn(), chosen: vi.fn()}
  for (const name of Object.keys(heard)) {
    uploader.addEventListener(name, ({detail}) => heard[name](detail))
  }
  return {uploader, ...heard}
}

async function recordStory() {
  const recorder = recorderFor()
  await recorder.start()
  later(4000)
  recorders.at(-1).give('one')
  return recorder.stop()
}

describe('sending', () => {
  it('writes simultaneous choices to the recording row when it still exists', async () => {
    const key = 'recording'
    await outbox.addStory({
      key,
      account: 'rosa',
      remoteId: 's1',
      mode: 'interview',
    })
    const {uploader} = uploaderFor(fakeService())
    await Promise.all([
      uploader.choose({key: 'old-recording-key', id: 's1'}, {action: 'share'}),
      uploader.choose({id: 's1'}, {patch: {left_out: {0: true}}}),
    ])
    await uploader._running
    expect(await outbox.stories('rosa')).toEqual([
      expect.objectContaining({
        key,
        action: 'share',
        patch: {left_out: {0: true}},
      }),
    ])
  })

  it.each(['share', 'send'])(
    'waits to %s when a legacy sibling row is retrying an exclusion',
    async action => {
      const service = fakeService()
      service.story.can = [action]
      const choiceKey = 'rosa:s1'
      const key = 'legacy-key'
      const row = {
        account: 'rosa',
        remoteId: 's1',
        finished: true,
        synced: true,
      }
      await outbox.addStory({
        ...row,
        key: choiceKey,
        action: 'share',
        createdAt: 0,
      })
      await outbox.addStory({...row, key, patch: {left_out: {0: true}}})
      await outbox.addStory({
        ...row,
        key: 'other',
        remoteId: 's2',
        action: 'share',
      })
      await outbox.addStory({
        ...row,
        key: 'leo:s1',
        account: 'leo',
        patch: {left_out: {1: true}},
      })
      const {uploader} = uploaderFor(service)
      const retry = Promise.withResolvers()
      uploader._wait = vi.fn(() => retry.promise)
      let willConfirm = false
      service.fail = call =>
        call === 'PATCH /stories/s1' && !willConfirm
          ? new RecordingsError(409, {error: 'conflict'})
          : null
      service.story.takes = [{question_index: 0, left_out: true}]

      uploader.wake()
      await uploader._running
      expect(service.calls).not.toContain(`POST /stories/s1/${action}`)
      expect(service.calls).toContain(`POST /stories/s2/${action}`)
      expect(uploader._wait).toHaveBeenCalledOnce()
      expect(uploader._outRetries.has(key)).toBe(true)

      willConfirm = true
      retry.resolve()
      await vi.waitFor(() =>
        expect(service.calls).toContain(`POST /stories/s1/${action}`)
      )
      await uploader._running
      expect(service.calls.indexOf('PATCH /stories/s1')).toBeLessThan(
        service.calls.indexOf(`POST /stories/s1/${action}`)
      )
      expect(await outbox.story('leo:s1')).toMatchObject({
        patch: {left_out: {1: true}},
      })
    }
  )

  it('sends the parts in order, ends the take, and finishes', async () => {
    const service = fakeService()
    const {saved} = uploaderFor(service)
    const key = await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith({key, id: 's1'}))
    expect(service.bucket.map(([, text]) => text)).toEqual(['one', 'last'])
    expect(service.calls).toEqual([
      'POST /stories',
      'POST /stories/s1/takes',
      'POST /stories/s1/takes/t-front/parts',
      'POST /stories/s1/takes/t-front/parts/0/done',
      'POST /stories/s1/takes/t-front/parts',
      'POST /stories/s1/takes/t-front/parts/1/done',
      'POST /stories/s1/takes/t-front/end',
      'POST /stories/s1/finish',
    ])
    await vi.waitFor(() => expect(factory.stores.stories.rows).toEqual([]))
    expect(parts(key)).toEqual([])
  })

  it('sends the rest of a running recording after a session renewal', async () => {
    const recorder = recorderFor()
    await recorder.start()
    for (const text of ['one', 'two', 'three']) {
      later(4000)
      recorders[0].give(text)
    }
    await vi.waitFor(() => expect(texts(recorder.key)).toHaveLength(3))
    const service = fakeService()
    const {uploader} = uploaderFor(service)
    service.fail = call => {
      if (!call.endsWith('/parts/1/done')) return null
      service.fail = null
      return new SessionExpiredError()
    }
    uploader.wake()
    await uploader._running
    expect(service.calls.at(-1)).toBe(
      'POST /stories/s1/takes/t-front/parts/2/done'
    )
    expect((await outbox.summary(recorder.key)).waiting).toBe(0)
    expect(recorder.state).toBe(RECORDING)
    await recorder.stop()
    await uploader._running
  })

  it('gets everything through a broken network', async () => {
    const service = fakeService()
    let left = 12
    service.fail = () => {
      left -= 1
      return left > 0 && left % 2 ? new TypeError('Failed to fetch') : null
    }
    const {saved} = uploaderFor(service)
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect([...new Set(service.bucket.map(([, text]) => text))]).toEqual([
      'one',
      'last',
    ])
    expect(service.calls.filter(call => /end$/.test(call))).toHaveLength(1)
  })

  it('asks for a new address when the old one has run out', async () => {
    const service = fakeService()
    let refused = false
    service.fail = call => {
      if (call !== 'PUT' || refused) return null
      refused = true
      return Object.assign(new RecordingsError(403), {bucket: true})
    }
    const {saved} = uploaderFor(service)
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(service.bucket).toHaveLength(2)
  })

  it('keeps a refused story and goes on with the next one', async () => {
    const service = fakeService()
    let refused = false
    service.fail = call => {
      if (call !== 'POST /stories' || refused) return null
      refused = true
      return new RecordingsError(422)
    }
    const {uploader, saved} = uploaderFor(service)
    const first = await recordStory()
    await vi.waitFor(() => expect(uploader.refused.get(first)).toBe(422))
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
    expect(parts(first)).toHaveLength(2)
    uploader.retryRefused()
    await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(2))
  })

  it('keeps a choice that was made without a network', async () => {
    const service = fakeService()
    let offline = true
    service.fail = () => (offline ? new TypeError('offline') : null)
    const {uploader, chosen} = uploaderFor(service)
    const key = await recordStory()
    const storyteller = {handle: 'h1', name: 'Rosa Finch'}
    await uploader.choose({key}, {patch: {storyteller}, action: 'share'})
    offline = false
    uploader.wake()
    await vi.waitFor(() =>
      expect(chosen).toHaveBeenCalledWith({key, id: 's1', action: 'share'})
    )
    expect(service.patch).toEqual({storyteller})
    expect(service.calls.at(-1)).toBe('POST /stories/s1/share')
  })

  it('opens the database again when the browser has closed it', async () => {
    const key = await recordStory()
    const db = await outbox.ready()
    const transaction = vi.spyOn(db, 'transaction')
    transaction.mockImplementationOnce(() => {
      throw new DOMException('closing', 'InvalidStateError')
    })
    expect((await outbox.takes(key)).length).toBe(1)
    expect(transaction).toHaveBeenCalledTimes(2)
  })

  it('ends and saves a story that is as long as it may be', async () => {
    const service = fakeService()
    let arrived = 0
    service.fail = call => {
      if (!/parts$/.test(call)) return null
      arrived += 1
      return arrived > 1
        ? new RecordingsError(409, {error: 'too_long', message: 'Full.'})
        : null
    }
    const {uploader, saved} = uploaderFor(service)
    const refused = vi.fn()
    uploader.addEventListener('refused', ({detail}) => refused(detail.code))
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(refused).toHaveBeenCalledWith('too_long')
    expect(uploader.refused.size).toBe(0)
    expect(service.ends.at(-1).parts).toBe(1)
  })

  it('lets go of a dead line and sends again when it is back', async () => {
    const service = fakeService()
    const {uploader, saved} = uploaderFor(service)
    const real = uploader._put
    const hang = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          uploader._line.signal.addEventListener('abort', () =>
            reject(new DOMException('gone', 'AbortError'))
          )
        })
    )
    uploader._put = hang
    await recordStory()
    await vi.waitFor(() => expect(hang).toHaveBeenCalled())
    uploader._put = real
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  })

  it('sends a visitor’s story only to the admins', async () => {
    expect(actionFor('share', ['send', 'delete'])).toBe('send')
    expect(actionFor('share', ['share'])).toBe('share')
    expect(actionFor('private', ['send'])).toBe(null)
    const service = fakeService()
    service.story.can = ['send', 'delete']
    const {uploader, chosen} = uploaderFor(service)
    await uploader.choose({id: 's9'}, {action: 'share'})
    await vi.waitFor(() => expect(chosen).toHaveBeenCalled())
    expect(service.calls).toContain('POST /stories/s9/send')
    expect(service.calls).not.toContain('POST /stories/s9/share')
  })
})

describe('another account on the same device', () => {
  // Signs somebody else in, or nobody, once `call` has gone out
  const changeAt = (service, auth, call, sub) => {
    let isChanged = false
    service.fail = now => {
      if (!isChanged && call.test(now)) {
        isChanged = true
        auth.claims = sub ? {sub} : {}
      }
      return null
    }
  }

  it.each([
    ['somebody else signs in', 'leo'],
    ['the owner signs out', null],
  ])('stops when %s during a send', async (_name, next) => {
    const service = fakeService()
    const auth = {claims: {sub: 'rosa'}}
    changeAt(service, auth, /^PUT$/, next)
    const {uploader, saved} = uploaderFor(service, auth)
    const key = await recordStory()
    await vi.waitFor(() => expect(uploader._running).toBe(null))
    // The part on its way had its own address. Nothing was asked for after it.
    const asked = service.calls.length
    expect(service.calls.at(-1)).toMatch(/parts$/)
    expect((await outbox.summary(key)).waiting).toBe(2)
    expect((await outbox.story(key)).account).toBe('rosa')

    // The next person's own queue does not touch it either.
    const other = uploaderFor(service, {claims: {sub: 'leo'}})
    other.uploader.wake()
    await vi.waitFor(() => expect(other.uploader._running).toBe(null))
    expect(service.calls).toHaveLength(asked)
    expect(await unfinishedStories(outbox, 'leo', null)).toEqual([])
    expect([...service.senders]).toEqual(['rosa'])
    await expect(uploader.choose({key}, {action: 'share'})).rejects.toThrow(
      'sign in'
    )

    // Its owner is back.
    auth.claims = {sub: 'rosa'}
    uploader.wake()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect([...new Set(service.bucket.map(([, text]) => text))]).toEqual([
      'one',
      'last',
    ])
    expect([...service.senders]).toEqual(['rosa'])
  })

  it('keeps two people’s choices for one story apart', async () => {
    const service = fakeService()
    service.fail = () => new TypeError('offline')
    const rosa = uploaderFor(service)
    const leo = uploaderFor(service, {claims: {sub: 'leo'}})
    await rosa.uploader.choose({id: 's9'}, {action: 'delete'})
    await leo.uploader.choose({id: 's9'}, {action: 'private'})
    const [[first], [second]] = await Promise.all(
      ['rosa', 'leo'].map(sub => outbox.stories(sub))
    )
    expect([first.action, second.action]).toEqual(['delete', 'private'])
  })

  const tokenFor = sub =>
    `e30.${btoa(JSON.stringify({sub, exp: 4e9, tree: 't'}))}.x`
  const signIn = sub => storeAuthSession({access_token: tokenFor(sub)})

  it('puts no other person’s token on a request', async () => {
    const send = vi.fn(async () => Response.json({ok: true}))
    vi.stubGlobal('fetch', send)
    signIn('rosa')
    const auth = new Auth()
    const ask = () => recordingsRequest(auth, '/stories', {account: 'rosa'})
    await ask()
    expect(send.mock.calls[0][1].headers.Authorization).toBe(
      `Bearer ${tokenFor('rosa')}`
    )
    // In another tab: this one still holds the old session.
    signIn('leo')
    await expect(ask()).rejects.toThrow('sign in')
    // In this tab: the same object now stands for somebody else.
    auth.unpinTree()
    expect(auth.claims.sub).toBe('leo')
    await expect(ask()).rejects.toThrow('sign in')
    localStorage.clear()
    auth.unpinTree()
    await expect(ask()).rejects.toThrow('sign in')
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('leaving answers out', () => {
  const key = 'interview'
  const leftOut = {0: true}
  const add = async (n = 0, opened = true, index = 0) => {
    await outbox.addTake({
      story: key,
      n,
      question: {index},
      camera: n,
      remoteId: opened ? `t-${n}` : null,
      ended: true,
      endSent: opened,
    })
  }
  const prepare = async (extra = {}) => {
    await outbox.addStory({
      key,
      account: 'rosa',
      remoteId: 's1',
      mode: 'interview',
      patch: {left_out: leftOut},
      ...extra,
    })
    await add()
    const service = fakeService()
    const {request} = service
    const takes = [{take: 't-0', question_index: 0, left_out: false}]
    const patches = []
    service.request = async (auth, path, options = {}) => {
      const answer = await request(auth, path, options)
      if (path.endsWith('/takes')) {
        takes.push({take: answer.take, question_index: 0, left_out: false})
      }
      if (options.method === 'PATCH') {
        patches.push(options.body)
        for (const take of takes)
          take.left_out =
            options.body.left_out?.[take.question_index] ?? take.left_out
      }
      return {...answer, takes}
    }
    const {uploader} = uploaderFor(service)
    // Keep the retry clock under the test's control.
    uploader._wait = vi.fn(() => new Promise(() => {}))
    return {uploader, service, takes, patches}
  }
  it.each(['member_paused', 'member_break'])(
    'confirms exclusions before finish during %s',
    async code => {
      const {uploader, service, patches} = await prepare({
        finished: true,
        action: 'share',
      })
      uploader._auth.readingBlock = {code}
      service.fail = call =>
        call.startsWith('PATCH')
          ? new RecordingsError(403, {error: code})
          : null
      await uploader._sendStory(key)
      expect(service.calls).toEqual([])
      expect((await outbox.story(key)).synced).toBeFalsy()
      service.fail = null
      // A restricted account gets no story content back.
      const full = uploader._request
      uploader._request = async (path, options) => {
        const answer = await full(path, options)
        return options?.method === 'PATCH'
          ? {id: 's1', state: 'recording'}
          : answer
      }
      await uploader._sendStory(key)
      expect(patches).toEqual([{left_out: leftOut}])
      expect(service.calls).toEqual([
        'PATCH /stories/s1',
        'POST /stories/s1/finish',
      ])
    }
  )

  const part = n =>
    outbox.addPart({
      story: key,
      take: n,
      seq: 0,
      data: new Uint8Array([1]),
      ms: 1,
    })

  it('confirms each opened take only once, including one opened later', async () => {
    const {uploader, patches, service} = await prepare()
    uploader.wake()
    await uploader._running
    expect(patches).toEqual([{left_out: leftOut}])
    expect((await outbox.takes(key))[0].leftOut).toBe(true)
    uploader.wake()
    await uploader._running
    expect(patches).toHaveLength(1)
    await add(1, false)
    await part(1)
    await outbox.updateStory(key, old => ({...old, finished: true}))
    await uploader._running
    expect(patches).toEqual([{left_out: leftOut}, {left_out: leftOut}])
    const {calls} = service
    expect(calls.lastIndexOf('PATCH /stories/s1')).toBeGreaterThan(
      calls.indexOf('POST /stories/s1/takes')
    )
    expect(calls.at(-1)).toBe('POST /stories/s1/finish')
  })

  it('asks again after storing Put back and Leave out over a memory confirmation', async () => {
    const {uploader, patches, takes} = await prepare({leftOutRevision: 1})
    factory.db.locked = true
    try {
      expect(await uploader._sendOut(await outbox.story(key))).toBe(true)
      expect((await outbox.takes(key))[0].leftOut).toBeUndefined()
      expect(await uploader._sendOut(await outbox.story(key))).toBe(true)
      expect(patches).toEqual([{left_out: leftOut}])
    } finally {
      factory.db.locked = false
    }

    await uploader.choose({key}, {patch: {left_out: {0: false}}})
    expect((await outbox.story(key)).leftOutRevision).toBeGreaterThan(1)
    await uploader.choose({key}, {patch: {left_out: leftOut}})
    await uploader._running
    expect(patches).toEqual([{left_out: leftOut}, {left_out: leftOut}])
    expect(takes[0].left_out).toBe(true)
    expect((await outbox.takes(key))[0].leftOut).toBe(true)
  })

  it('renews the confirmation only for the question tapped again', async () => {
    const both = {left_out: {0: true, 1: true}}
    const {uploader, patches, takes} = await prepare({patch: both})
    await add(1, true, 1)
    takes.push({take: 't-1', question_index: 1, left_out: false})
    uploader.wake()
    await uploader._running
    expect((await outbox.takes(key)).map(take => take.leftOut)).toEqual([
      true,
      true,
    ])

    await uploader.choose({key}, {patch: {left_out: leftOut}})
    await uploader._running
    expect(patches).toEqual([both, {left_out: leftOut}])
    expect((await outbox.takes(key)).map(take => take.leftOut)).toEqual([
      true,
      true,
    ])
  })

  it('sends Leave out again after a late reply to the earlier request', async () => {
    const {uploader, patches, service, takes} = await prepare({
      finished: true,
      action: 'share',
    })
    const send = uploader._request
    let release
    uploader._request = async (path, options) => {
      const answer = await send(path, options)
      if (options?.method !== 'PATCH' || patches.length !== 1) return answer
      const earlier = structuredClone(answer)
      await new Promise(resolve => {
        release = resolve
      })
      return earlier
    }
    uploader.wake()
    await vi.waitFor(() => expect(release).toBeDefined())
    // Another device put the answer back after the service sent its reply.
    takes[0].left_out = false
    await uploader.choose({key}, {patch: {left_out: leftOut}})
    release()
    await uploader._running

    expect(patches).toEqual([{left_out: leftOut}, {left_out: leftOut}])
    expect(takes[0].left_out).toBe(true)
    expect(service.calls.lastIndexOf('PATCH /stories/s1')).toBeLessThan(
      service.calls.indexOf('POST /stories/s1/finish')
    )
    expect(service.calls.at(-1)).toBe('POST /stories/s1/share')
  })

  it.each(['recording', 'already sent'])(
    'refuses a missing %s story once, without a retry',
    async place => {
      const service = fakeService()
      const {uploader} =
        place === 'recording'
          ? await prepare({finished: true})
          : uploaderFor(service)
      const refused = vi.fn()
      uploader.addEventListener('refused', ({detail}) => refused(detail))
      uploader._wait = vi.fn()
      uploader._request = vi.fn(async () => {
        throw new RecordingsError(404)
      })
      const oldKey = 'finished-recording'
      if (place === 'recording') uploader.wake()
      else
        await uploader.choose(
          {key: oldKey, id: 's1'},
          {patch: {left_out: leftOut}}
        )
      await uploader._running
      const [row] = await outbox.stories('rosa')
      expect(row.remoteId).toBe('s1')
      expect(row.synced).toBe(place === 'already sent')
      if (row.synced) expect(row.key).toBe('rosa:s1')
      expect(uploader.refused.get(row.key)).toBe(404)
      expect(refused).toHaveBeenCalledWith(
        expect.objectContaining({key: row.key, id: 's1', status: 404})
      )
      uploader.wake()
      await uploader._running
      expect(uploader._request).toHaveBeenCalledOnce()
      expect(uploader._wait).not.toHaveBeenCalled()
      await expect(
        uploader.choose({key: oldKey, id: 's1'}, {action: 'share'})
      ).rejects.toMatchObject({status: 404})
    }
  )

  it('retries Leave out after a session renewal and confirms it before finish', async () => {
    const {uploader, service, patches, takes} = await prepare({finished: true})
    let retry
    uploader._wait.mockImplementation(
      () =>
        new Promise(resolve => {
          retry = resolve
        })
    )
    service.fail = call => {
      if (!call.startsWith('PATCH')) return null
      service.fail = null
      return new SessionExpiredError()
    }
    uploader.wake()
    await vi.waitFor(() => expect(uploader._wait).toHaveBeenCalledOnce())
    expect(service.calls).not.toContain('POST /stories/s1/finish')
    expect(takes[0].left_out).toBe(false)
    retry()
    await uploader._running
    expect(takes[0].left_out).toBe(true)
    expect(patches).toEqual([{left_out: leftOut}])
    expect(service.calls.slice(0, 2)).toEqual([
      'PATCH /stories/s1',
      'POST /stories/s1/finish',
    ])
  })

  it.each(['signed out', 'other account'])(
    'stops exclusion retries when %s and goes on for the owner',
    async why => {
      const {uploader, service, patches} = await prepare({finished: true})
      service.fail = call => {
        if (!call.startsWith('PATCH')) return null
        uploader._auth.claims = why === 'signed out' ? {} : {sub: 'leo'}
        return new TypeError('interrupted')
      }
      uploader.wake()
      await uploader._running
      expect(uploader._wait).not.toHaveBeenCalled()
      expect(uploader.state).toBe('idle')
      expect(uploader.refused.size).toBe(0)
      expect((await outbox.story(key)).patch.left_out).toEqual(leftOut)
      await outbox.updateStory(key, old => old)
      await uploader._running
      expect(uploader._running).toBeNull()
      expect(uploader._wait).not.toHaveBeenCalled()
      expect([...service.senders]).toEqual(['rosa'])
      service.fail = null
      uploader._auth.claims = {sub: 'rosa'}
      uploader.wake()
      await uploader._running
      expect(patches).toEqual([{left_out: leftOut}])
      expect(service.calls).toContain('POST /stories/s1/finish')
    }
  )

  it.each([{}, {sub: 'leo'}])(
    'forgets a pending retry when the owner is away at expiry (%o)',
    async claims => {
      const {uploader, service, patches} = await prepare({finished: true})
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
      uploader._wait.mockImplementation(
        ms => new Promise(resolve => setTimeout(resolve, ms))
      )
      service.fail = () => new RecordingsError(409, {error: 'conflict'})
      uploader.wake()
      await uploader._running
      expect(uploader.state).toBe('waiting')
      uploader._auth.claims = claims
      await vi.advanceTimersByTimeAsync(1250)
      expect(vi.getTimerCount()).toBe(0)
      expect(uploader._wait).toHaveBeenCalledOnce()
      expect(uploader.state).toBe('idle')
      expect([...service.senders]).toEqual(['rosa'])
      service.fail = null
      uploader._auth.claims = {sub: 'rosa'}
      await outbox.updateStory(key, old => old)
      await uploader._running
      expect(patches).toEqual([{left_out: leftOut}])
      expect(service.calls).toContain('POST /stories/s1/finish')
    }
  )

  it('keeps another choice when dismissing a stored question', async () => {
    const {uploader} = uploaderFor(fakeService())
    await outbox.addStory({
      key,
      account: 'rosa',
      remoteId: 's1',
      synced: true,
      finished: true,
      askShare: true,
      patch: {left_out: leftOut},
    })
    await uploader.dismissShare('s1')
    expect(await outbox.story(key)).toMatchObject({
      askShare: false,
      patch: {left_out: leftOut},
    })
  })

  it('retries a conflict after the usual wait without another tap', async () => {
    const {uploader, service, patches} = await prepare({finished: true})
    let retry
    uploader._wait = vi.fn(
      () =>
        new Promise(resolve => {
          retry = resolve
        })
    )
    service.fail = call =>
      call.startsWith('PATCH')
        ? new RecordingsError(409, {error: 'conflict'})
        : null
    uploader.wake()
    await vi.waitFor(() => expect(uploader.state).toBe('waiting'))
    expect(service.calls).not.toContain('POST /stories/s1/finish')
    await uploader._running
    expect(uploader.state).toBe('waiting')
    expect(uploader._wait).toHaveBeenCalledOnce()
    const [delay] = uploader._wait.mock.calls[0]
    expect(delay).toBeGreaterThanOrEqual(750)
    expect(delay).toBeLessThanOrEqual(1250)
    service.fail = null
    retry()
    await vi.waitFor(() =>
      expect(service.calls).toContain('POST /stories/s1/finish')
    )
    expect(patches).toEqual([{left_out: leftOut}])
  })

  it('honors Put back while the exclusion is on its way', async () => {
    const {uploader, service, patches, takes} = await prepare({
      finished: true,
      action: 'share',
    })
    const send = uploader._request
    let release
    uploader._request = async (path, options) => {
      const answer = await send(path, options)
      if (options?.body?.left_out?.[0])
        await new Promise(resolve => {
          release = resolve
        })
      return answer
    }
    uploader.wake()
    await vi.waitFor(() => expect(release).toBeDefined())
    await uploader.choose({key}, {patch: {left_out: {0: false}}})
    release()
    await uploader._running
    expect(patches).toEqual([{left_out: leftOut}, {left_out: {0: false}}])
    expect(takes[0].left_out).toBe(false)
    expect(service.calls.at(-1)).toBe('POST /stories/s1/share')
  })

  it('finishes with an empty skipped take and no exclusion request for it', async () => {
    const {uploader, patches, service} = await prepare({finished: true})
    await outbox.updateTake(key, 0, {remoteId: null, endSent: false})
    await uploader._running
    expect(patches).toEqual([])
    expect(service.calls).toContain('POST /stories/s1/finish')
  })

  it.each(['takes', 'parts'])(
    'sends exclusions before reporting a refused %s request',
    async step => {
      const {uploader, service, patches} = await prepare()
      await add(1, false)
      service.fail = call =>
        call.endsWith(step) ? new RecordingsError(403) : null
      const reported = vi.fn(() => patches.length)
      uploader.addEventListener('refused', reported)
      await part(1)
      await uploader._running
      expect(reported).toHaveBeenCalledOnce()
      expect(reported).toHaveReturnedWith(step === 'takes' ? 1 : 2)
      expect(uploader.refused.get(key)).toBe(403)
    }
  )

  it.each([
    'conflict',
    'offline',
    'old service',
    'server error',
    'still in',
    'missing',
  ])('holds only finish and Share for %s', async fault => {
    const {uploader, service, takes} = await prepare({
      finished: true,
      action: 'share',
    })
    const {request} = service
    const failed = vi.fn()
    uploader._request = async (path, options) => {
      if (options?.method !== 'PATCH')
        return request(uploader._auth, path, options)
      failed()
      if (fault === 'conflict')
        throw new RecordingsError(409, {error: 'conflict'})
      if (fault === 'offline') throw new TypeError('offline')
      if (fault === 'old service') throw new RecordingsError(403)
      if (fault === 'server error') throw new RecordingsError(503)
      return {takes: fault === 'missing' ? [] : takes}
    }
    await add(1, false)
    await part(1)
    await outbox.addStory({
      account: 'rosa',
      key: 'other',
      remoteId: 's2',
      finished: true,
    })
    await outbox.addTake({story: 'other', n: 0, ended: true, endSent: true})
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce())
    // A blocked older uploader would wait here instead of sending the next story.
    await vi.waitFor(() =>
      expect(service.calls).toContain('POST /stories/s2/finish')
    )
    await uploader._running
    expect(failed).toHaveBeenCalledOnce()
    expect(uploader._wait).toHaveBeenCalledOnce()
    expect(uploader.refused.size).toBe(0)
    expect(service.calls).toContain('POST /stories/s2/finish')
    expect(service.calls).not.toContain('POST /stories/s1/finish')
    expect(service.calls).not.toContain('POST /stories/s1/share')
    expect(service.bucket).toHaveLength(1)
    uploader._request = (path, options) =>
      request(uploader._auth, path, options)
    uploader.wake()
    await uploader._running
    expect(service.calls).toContain('POST /stories/s1/finish')
    expect(service.calls.at(-1)).toBe('POST /stories/s1/share')
  })

  it.each([false, true])(
    'splits a December 25 patch, with rejected name %s',
    async rejected => {
      const storyteller = {person: 'p1'}
      const {uploader, service, patches, takes} = await prepare({
        finished: true,
        patch: {left_out: {0: true, 1: false}, storyteller},
      })
      const send = uploader._request
      uploader._request = (path, options) => {
        if (rejected && options?.body?.storyteller)
          throw new RecordingsError(403)
        return send(path, options)
      }
      uploader.wake()
      await uploader._running
      expect(takes[0].left_out).toBe(true)
      expect(patches).toEqual([
        {left_out: leftOut},
        {left_out: {1: false}},
        ...(rejected ? [] : [{storyteller}]),
      ])
      expect(service.calls.indexOf('PATCH /stories/s1')).toBeLessThan(
        service.calls.indexOf('POST /stories/s1/finish')
      )
      expect(uploader.refused.has(key)).toBe(rejected)
    }
  )
})

describe('what the service answers', () => {
  it('ends every take with all its parts before it shares', async () => {
    const service = fakeService()
    let isOffline = true
    service.fail = () => (isOffline ? new TypeError('offline') : null)
    const {uploader, chosen} = uploaderFor(service)
    const recorder = recorderFor()
    await recorder.start()
    later(4000)
    recorders.at(-1).give('one')
    // A second take, as after a call
    await recorder.interrupt('left')
    await vi.waitFor(() => expect(recorder.state).toBe(INTERRUPTED))
    await recorder.start({video: false})
    later(4000)
    recorders.at(-1).give('two')
    const key = await recorder.stop()
    const takes = await outbox.takes(key)
    expect(takes).toHaveLength(2)
    await uploader.choose({key}, {action: 'share'})
    expect(service.calls).toEqual([])

    isOffline = false
    uploader.wake()
    await vi.waitFor(() => expect(chosen).toHaveBeenCalled())
    const posts = service.calls.filter(call => call.startsWith('POST'))
    const where = end => posts.findIndex(call => end.test(call))
    const lastEnd = posts.findLastIndex(call => /end$/.test(call))
    expect(service.ends.map(({parts: count}) => count)).toEqual(
      takes.map(({parts: count}) => count)
    )
    expect(lastEnd).toBeLessThan(where(/finish$/))
    expect(where(/finish$/)).toBeLessThan(where(/share$/))
    expect(where(/share$/)).toBe(posts.length - 1)
  })

  it('tells what became of a shared story, not what was asked', async () => {
    const service = fakeService()
    service.story.visibility = 'held'
    const {uploader, chosen} = uploaderFor(service)
    const key = await recordStory()
    await uploader.choose({key}, {action: 'share'})
    await vi.waitFor(() =>
      expect(chosen).toHaveBeenCalledWith({key, id: 's1', action: 'held'})
    )
  })

  const losing = times => {
    const service = fakeService()
    let left = times
    service.fail = call => {
      if (!/done$/.test(call) || !left) return null
      left -= 1
      return new RecordingsError(409, {
        error: 'not_uploaded',
        message: 'Again.',
      })
    }
    return service
  }

  it('announces and sends a part again that did not arrive', async () => {
    const service = losing(2)
    const {uploader, saved} = uploaderFor(service)
    const refused = vi.fn()
    uploader.addEventListener('refused', refused)
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(service.bucket.map(([, text]) => text)).toEqual([
      'one',
      'one',
      'one',
      'last',
    ])
    expect(service.calls.filter(call => /parts$/.test(call))).toHaveLength(4)
    expect(refused).not.toHaveBeenCalled()
  })

  it('goes on trying after a pause when a part keeps getting lost', async () => {
    const service = losing(9)
    const {uploader, saved} = uploaderFor(service)
    const refused = vi.fn()
    uploader.addEventListener('refused', refused)
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(refused).not.toHaveBeenCalled()
  })

  it.each([
    ['refused', 409, 'closed'],
    ['refused', 409, 'too_late'],
    ['refused', 409, 'storage_full'],
    ['state', 429, 'daily_limit'],
    ['state', 502, 'upstream_unavailable'],
  ])('passes on the words by %s: %s %s', async (name, status, error) => {
    const service = fakeService()
    service.fail = call =>
      /takes$/.test(call)
        ? new RecordingsError(status, {error, message: 'In plain words.'})
        : null
    const {uploader} = uploaderFor(service)
    const words = vi.fn()
    uploader.addEventListener(name, ({detail}) => words(detail.words))
    const key = await recordStory()
    await vi.waitFor(() =>
      expect(words).toHaveBeenCalledWith('In plain words.')
    )
    expect((await outbox.summary(key)).waiting).toBe(2)
    // Nothing goes on in the next test.
    uploader._auth.claims = {}
    uploader.wake()
  })
})

describe('a browser that refuses every write', () => {
  it('still stops, lets go of the camera, and sends what it has', async () => {
    const recorder = recorderFor()
    await recorder.start()
    later(4000)
    recorders.at(-1).give('one')
    await vi.waitFor(() =>
      expect(parts(recorder.key)[0]?.row.data).toBeTruthy()
    )
    factory.db.locked = true
    later(4000)
    recorders.at(-1).give('two')
    const {tracks} = recorder.stream
    const key = await recorder.stop()
    expect(recorder.state).toBe(STOPPED)
    expect(recorder.full).toBe(true)
    expect(tracks.map(({readyState}) => readyState)).toEqual(['ended', 'ended'])
    expect(recorder.stream).toBe(null)
    expect((await outbox.story(key)).finished).toBe(true)
    expect((await outbox.takes(key))[0]).toMatchObject({ended: true, parts: 3})
    expect(await outbox.summary(key)).toMatchObject({parts: 3, waiting: 3})

    const service = fakeService()
    const {saved, uploader} = uploaderFor(service)
    uploader.wake()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(service.bucket.map(([, text]) => text)).toEqual([
      'one',
      'two',
      'last',
    ])
    expect(service.ends).toEqual([{duration_ms: 8000, parts: 3}])
    await vi.waitFor(async () =>
      expect(await outbox.stories('rosa')).toEqual([])
    )
  })

  it('stops when a write never gets an answer', async () => {
    const recorder = recorderFor()
    await recorder.start()
    later(4000)
    recorders.at(-1).give('one')
    outbox.updateStory = () => new Promise(() => {})
    const {tracks} = recorder.stream
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const stopped = recorder.stop()
    const step = async left => {
      await vi.advanceTimersByTimeAsync(1000)
      await new Promise(setImmediate)
      if (left) await step(left - 1)
    }
    await step(20)
    await stopped
    expect(recorder.state).toBe(STOPPED)
    expect(tracks[0].readyState).toBe('ended')
  })

  it('releases the camera and stops after a Skip write hangs', async () => {
    const recorder = recorderFor()
    await recorder.start()
    const {tracks} = recorder.stream
    later(4000)
    recorders.at(-1).give('one')
    const writeStarted = Promise.withResolvers()
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    vi.spyOn(outbox, 'takes').mockImplementation(() => {
      writeStarted.resolve()
      return new Promise(() => {})
    })
    recorder.ask({index: 1, text: 'Next?'}, () => outbox.takes(recorder.key))
    const stopped = vi.fn()
    recorder.stop().then(stopped)
    await writeStarted.promise
    await vi.advanceTimersByTimeAsync(4999)
    expect(stopped).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(tracks.map(track => track.kind)).toContain('video')
    expect(tracks.every(track => track.readyState === 'ended')).toBe(true)
    await vi.waitFor(() => expect(stopped).toHaveBeenCalledWith(recorder.key))
    expect(recorder.state).toBe(STOPPED)
  })
})

// Chrome cannot open its store on a phone that is really full.
describe('a store that cannot be opened', () => {
  const close = () => {
    factory.db.closed = true
  }
  const recordPart = async (recorder, text) => {
    later(4000)
    recorders.at(-1).give(text)
    await recorder._writes
  }
  const times = {
    'before Stop': async recorder => {
      await recordPart(recorder, 'one')
      close()
      await recordPart(recorder, 'two')
      return recorder.stop()
    },
    'during Stop': async recorder => {
      await recordPart(recorder, 'one')
      await recordPart(recorder, 'two')
      const stopped = recorder.stop()
      close()
      return stopped
    },
    'after Stop': async recorder => {
      await recordPart(recorder, 'one')
      await recordPart(recorder, 'two')
      const key = await recorder.stop()
      close()
      return key
    },
  }

  it.each(Object.entries(times))('loses nothing: %s', async (_name, record) => {
    const service = fakeService()
    let isOffline = true
    service.fail = () => (isOffline ? new TypeError('offline') : null)
    const {uploader, chosen} = uploaderFor(service)
    const recorder = recorderFor()
    await recorder.start()
    const key = await record(recorder)
    expect(recorder.state).toBe(STOPPED)
    const patch = {storyteller: {person: 'p1'}}
    await uploader.choose({key, id: ''}, {patch})
    await uploader.choose({key, id: ''}, {action: 'share'})
    isOffline = false
    uploader.wake()
    await vi.waitFor(() => expect(uploader.state).toBe('stuck'))
    expect(service.calls).not.toContain('POST /stories/s1/finish')

    factory.db.closed = false
    await vi.waitFor(() => expect(chosen).toHaveBeenCalled())
    expect(service.bucket.map(([, text]) => text)).toEqual([
      'one',
      'two',
      'last',
    ])
    expect(service.ends).toEqual([{duration_ms: 8000, parts: 3}])
    expect(service.patch).toEqual(patch)
    expect(service.calls).toContain('POST /stories/s1/share')
    expect(service.calls.filter(call => call === 'POST /stories')).toHaveLength(
      1
    )
    await vi.waitFor(() => expect(factory.stores.stories.rows).toEqual([]))
    expect(parts(key)).toEqual([])
    expect(outbox.isLoose()).toBe(false)
  })

  it('keeps what it holds of a story that it cannot look up', async () => {
    const recorder = recorderFor()
    await recorder.start()
    await recordPart(recorder, 'one')
    const other = new Outbox(factory)
    await other.ready()
    close()
    await expect(other.story(recorder.key)).rejects.toThrow()
    await other.addPart({
      story: recorder.key,
      take: 0,
      seq: 1,
      data: new TextEncoder().encode('two').buffer,
      ms: 4000,
    })
    const change = vi.fn(old => old && {...old, finished: true})
    await expect(other.updateStory(recorder.key, change)).rejects.toThrow()
    await expect(
      other.updateTake(recorder.key, 0, {ended: true})
    ).rejects.toThrow()
    factory.db.closed = false
    expect(await other.summary(recorder.key)).toMatchObject({parts: 2})
    await recorder.stop()
  })

  it('waits with a choice until it can look the story up', async () => {
    const service = fakeService()
    service.fail = () => new TypeError('offline')
    const key = await recordStory()
    // Another page of the site
    outbox = new Outbox(factory)
    const {uploader} = uploaderFor(service)
    close()
    const chosen = uploader.choose({key, id: ''}, {action: 'share'})
    await vi.waitFor(() => expect(uploader.state).toBe('stuck'))
    factory.db.closed = false
    await chosen
    expect(await outbox.story(key)).toMatchObject({
      key,
      finished: true,
      synced: false,
      action: 'share',
    })
    uploader._auth.claims = {}
    uploader.wake()
  })

  it('makes no row for a story that is nowhere', async () => {
    const {uploader} = uploaderFor(fakeService())
    await expect(
      uploader.choose({key: 'gone', id: ''}, {action: 'share'})
    ).rejects.toMatchObject({status: 404})
    expect(await outbox.stories('rosa')).toEqual([])
  })

  it.each(['story', 'stories', 'updateStory'])(
    'brings back nothing that another tab has sent: %s',
    async read => {
      const recorder = recorderFor()
      await recorder.start()
      await recordPart(recorder, 'one')
      close()
      await recordPart(recorder, 'two')
      const key = await recorder.stop()
      expect(outbox.isLoose(key)).toBe(true)
      factory.db.closed = false
      await new Outbox(factory).updateStory(key, () => null)
      const change = vi.fn(old => old ?? null)
      const found = {
        story: () => outbox.story(key),
        stories: async () => (await outbox.stories('rosa'))[0],
        updateStory: async () => {
          await outbox.updateStory(key, change)
          return change.mock.calls[0][0]
        },
      }
      expect(await found[read]()).toBe(undefined)
      expect(outbox.isLoose()).toBe(false)
      expect(await outbox.takes(key)).toEqual([])
      expect(factory.stores.stories.rows).toEqual([])
    }
  )
})

describe('a device without room', () => {
  const leave = () => {
    const event = new Event('beforeunload', {cancelable: true})
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('asks before the page closes until nothing waits in memory', async () => {
    const service = fakeService()
    let isOffline = true
    service.fail = () => (isOffline ? new TypeError('offline') : null)
    const {uploader, saved} = uploaderFor(service)
    const recorder = recorderFor()
    await recorder.start()
    later(4000)
    recorders.at(-1).give('one')
    await vi.waitFor(() => expect(parts(recorder.key)).toHaveLength(1))
    expect(outbox.isLoose()).toBe(false)
    expect(leave()).toBe(false)
    factory.db.full = true
    later(4000)
    recorders.at(-1).give('two')
    await vi.waitFor(() => expect(recorder.full).toBe(true))
    const key = await recorder.stop()
    expect(outbox.isLoose(key)).toBe(true)
    expect(outbox.isLoose('another')).toBe(false)
    expect(leave()).toBe(true)
    isOffline = false
    uploader.wake()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(service.bucket.map(([, text]) => text)).toEqual([
      'one',
      'two',
      'last',
    ])
    await vi.waitFor(() => expect(leave()).toBe(false))
  })
})

describe('what is said to be saved of an MP4', () => {
  // Sends some of the parts, and tells what the outbox then counts
  const record = async (...given) => {
    const recorder = recorderFor()
    await recorder.start()
    for (const bytes of given) {
      later(4000)
      recorders.at(-1).give(bytes)
    }
    await vi.waitFor(() =>
      expect(parts(recorder.key)).toHaveLength(given.length)
    )
    return recorder
  }
  const send = async (key, count) => {
    for (let left = count; left; left -= 1)
      await outbox.markSent(await outbox.nextPart(key, 0))
  }
  const start = () => [box('ftyp'), box('moov')]

  it('counts a fragment only once all of it is there', async () => {
    const long = fragment(5000)
    const [head, tail] = [long.slice(0, 3000), long.slice(3000)]
    const {key} = await record(file(...start(), head), file(tail, head), tail)
    await send(key, 1)
    // The phone said "saved" here, and nothing would have played.
    expect(await outbox.summary(key)).toMatchObject({savedMs: 0, waiting: 2})
    await send(key, 1)
    expect((await outbox.summary(key)).savedMs).toBe(4000)
    await send(key, 1)
    expect((await outbox.summary(key)).savedMs).toBe(8000)
    expect((await outbox.summary(key)).recordedMs).toBe(12000)
  })

  it('counts everything once the recording has come to its end', async () => {
    const recorder = await record(file(...start(), fragment()))
    const {key} = recorder
    recorders.at(-1).lastPart = fragment()
    await recorder.stop()
    await send(key, 1)
    expect((await outbox.summary(key)).savedMs).toBe(0)
    await send(key, 1)
    const sums = await outbox.summary(key)
    expect(sums.savedMs).toBe(sums.recordedMs)
  })

  it('claims no seconds when it cannot read the boxes', async () => {
    const {key} = await record('no boxes at all', 'more of it')
    await send(key, 2)
    expect(await outbox.summary(key)).toMatchObject({
      savedMs: 0,
      isUnsure: true,
      waiting: 0,
    })
  })

  it('tells after a lost tab only of what plays', async () => {
    const [head] = [fragment(5000).slice(0, 3000)]
    const {key} = await record(file(...start(), fragment()), fragment(), head)
    const [found] = await unfinishedStories(outbox, 'rosa', null)
    expect(found).toMatchObject({key, recordedMs: 4000, parts: 3})
    expect((await outbox.takes(key))[0]).toMatchObject({
      cut: true,
      durationMs: 4000,
      parts: 3,
    })
  })
})

// Its tab was closed after everything had gone out.
describe('the length of a take that nobody ended', () => {
  const whole = async service => {
    const {uploader} = uploaderFor(service)
    const recorder = recorderFor()
    await recorder.start({video: false})
    later(4000)
    recorders.at(-1).give(file(box('ftyp'), box('moov'), fragment()))
    later(4000)
    recorders.at(-1).give(fragment())
    await vi.waitFor(() =>
      expect(parts(recorder.key).map(({row}) => row.sent)).toEqual([true, true])
    )
    await vi.waitFor(() => expect(uploader._running).toBe(null))
    return {uploader, key: recorder.key}
  }

  it('reaches the service', async () => {
    const service = fakeService()
    const {uploader, key} = await whole(service)
    const update = vi.spyOn(outbox, 'updateTake')
    await unfinishedStories(outbox, 'rosa', null)
    await vi.waitFor(async () =>
      expect((await outbox.takes(key))[0].endSent).toBe(true)
    )
    await vi.waitFor(() => expect(uploader._running).toBe(null))
    expect(service.ends).toEqual([{duration_ms: 4000, parts: 2}])
    // Never a row that says "ended" and not how long
    const [first] = update.mock.calls.filter(([, , {ended}]) => ended)
    expect(first[2]).toMatchObject({parts: 2, durationMs: 4000})
  })

  it('is counted when the row does not tell it', async () => {
    const service = fakeService()
    const {key} = await whole(service)
    await outbox.updateTake(key, 0, {ended: true, cut: true})
    await vi.waitFor(() =>
      expect(service.ends).toEqual([{duration_ms: 4000, parts: 2}])
    )
  })
})

describe('a store that does not open for a while', () => {
  it('is not taken for a lost connection', async () => {
    const service = fakeService()
    const {uploader, saved} = uploaderFor(service)
    const states = []
    uploader.addEventListener('state', ({detail}) => states.push(detail.state))
    const real = outbox._runOnce
    let isBroken = true
    outbox._runOnce = function runOnce(...step) {
      return isBroken
        ? Promise.reject(named('UnknownError'))
        : real.apply(this, step)
    }
    uploader.wake()
    await vi.waitFor(() => expect(states).toContain('stuck'))
    isBroken = false
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(states).not.toContain('waiting')
  })
})

describe('two tabs with the same story', () => {
  const closed = () =>
    new RecordingsError(409, {error: 'closed', message: 'It is finished.'})

  // Another tab ends the story while this one sends its first part.
  const other = (service, isStored) => {
    const {request} = service
    let asked = 0
    service.request = async (auth, path, options) => {
      if (/0\/done$/.test(path)) throw closed()
      if (/parts$/.test(path) && options.body.seq === 0) {
        asked += 1
        if (asked > 1) {
          if (isStored) return {done: true, url: null, headers: {}}
          throw closed()
        }
      }
      return request(auth, path, options)
    }
    return () => asked
  }

  it('counts a part as sent when the service has it already', async () => {
    const service = fakeService()
    const asked = other(service, true)
    const {uploader, saved} = uploaderFor(service)
    await recordStory()
    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
    expect(asked()).toBe(2)
    expect(uploader.refused.size).toBe(0)
    expect(service.bucket.map(([, text]) => text)).toEqual(['one', 'last'])
  })

  it('keeps a part that the service does not have', async () => {
    const service = fakeService()
    other(service, false)
    const {uploader} = uploaderFor(service)
    const key = await recordStory()
    await vi.waitFor(() => expect(uploader.refused.get(key)).toBe(409))
    expect(parts(key).map(({row}) => row.sent)).toEqual([false, false])
    expect(parts(key)[0].row.data).toBeTruthy()
  })

  it('says nothing when the other tab has finished everything', async () => {
    const service = fakeService()
    const {uploader} = uploaderFor(service)
    const refused = vi.fn()
    uploader.addEventListener('refused', refused)
    const {request} = service
    service.request = async (auth, path, options) => {
      if (!/share$/.test(path)) return request(auth, path, options)
      await outbox.updateStory(key, () => null)
      throw closed()
    }
    const key = await recordStory()
    await uploader.choose({key}, {action: 'share'})
    await vi.waitFor(async () =>
      expect(await outbox.stories('rosa')).toEqual([])
    )
    await vi.waitFor(() => expect(uploader._running).toBe(null))
    expect(refused).not.toHaveBeenCalled()
  })
})

describe('a story that is thrown away before it is sent', () => {
  const offline = service => {
    service.fail = () => new TypeError('Failed to fetch')
  }
  const gone = key =>
    vi.waitFor(() => {
      expect(factory.stores.stories.rows).toEqual([])
      expect(factory.stores.takes.rows).toEqual([])
      expect(parts(key)).toEqual([])
    })

  it('leaves nothing here, and nothing at the service', async () => {
    const service = fakeService()
    offline(service)
    const {uploader} = uploaderFor(service)
    const key = await recordStory()
    expect(await waitingStories(outbox, 'rosa')).toMatchObject([{key}])
    await uploader.discard(key)
    await gone(key)
    service.fail = null
    uploader.wake()
    await vi.waitFor(() => expect(uploader._running).toBe(null))
    expect(service.calls).toEqual([])
  })

  it('is deleted directly at the service when a part had gone out', async () => {
    const service = fakeService()
    let isDown = false
    service.fail = call =>
      isDown || (call === 'PUT' && service.bucket.length)
        ? new TypeError('Failed to fetch')
        : null
    const {uploader, saved, chosen} = uploaderFor(service)
    const key = await recordStory()
    await vi.waitFor(() =>
      expect(parts(key).some(({row}) => row.sent)).toBe(true)
    )
    isDown = true
    await uploader.discard(key)
    // Its voice is off the device at once, whatever the network does.
    expect(parts(key)).toEqual([])
    expect(await waitingStories(outbox, 'rosa')).toEqual([])
    service.calls.length = 0
    isDown = false
    await gone(key)
    expect(service.calls).toEqual(['POST /stories/s1/delete'])
    expect(saved).not.toHaveBeenCalled()
    expect(chosen).not.toHaveBeenCalled()
  })

  it.each([[404, 'not_found']])(
    'is done when the service has none of it: %s',
    async (status, error) => {
      const service = fakeService()
      service.fail = call =>
        /delete$/.test(call) ? new RecordingsError(status, {error}) : null
      const {uploader} = uploaderFor(service)
      await outbox.addStory({key: 'k', account: 'rosa', remoteId: 's1'})
      await uploader.discard('k')
      await gone('k')
      expect(uploader.refused.size).toBe(0)
    }
  )

  it('leaves a refused discard pending without saving it', async () => {
    const service = fakeService()
    const {uploader} = uploaderFor(service)
    uploader._auth.readingBlock = {code: 'member_paused'}
    await outbox.addStory({key: 'k', account: 'rosa', remoteId: 's1'})
    await uploader.discard('k')
    await vi.waitFor(() => expect(uploader._running).toBeNull())
    expect(service.calls).toEqual([])
    expect((await outbox.story('k')).discarded).toBe(true)
    uploader._auth.readingBlock = null
    service.fail = () => new RecordingsError(403, {error: 'member_break'})
    await uploader._sendStory('k').catch(() => {})
    expect((await outbox.story('k')).discarded).toBe(true)
    expect(service.story.state).toBe('recording')
  })

  it('does not come back with a part that was on its way', async () => {
    const service = fakeService()
    const {put} = service
    let arrive
    service.put = async (...asked) => {
      await new Promise(resolve => {
        arrive = resolve
      })
      return put(...asked)
    }
    const {uploader} = uploaderFor(service)
    const key = await recordStory()
    await vi.waitFor(() => expect(arrive).toBeTruthy())
    await uploader.discard(key)
    arrive()
    await gone(key)
    expect(service.calls).toContain('POST /stories/s1/delete')
    expect(service.bucket).toHaveLength(1)
  })
})
