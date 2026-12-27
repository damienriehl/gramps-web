import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {SessionExpiredError} from '../../src/api.js'
import {
  forgetRecordingsConfig,
  recordingsRequest,
} from '../../src/recordings/api.js'
import {
  answersOf,
  cleanQuestion,
  nameFor,
  nextQuestion,
  PAUSED,
  startersOf,
} from '../../src/recordings/interview.js'
import {sharedUploader, Uploader} from '../../src/recordings/uploader.js'
import {
  Outbox,
  planStory,
  sharedOutbox,
  unfinishedStories,
  waitingStories,
} from '../../src/recordings/outbox.js'
import {
  forgetCredit,
  harderQuestions,
  mixedQuestions,
  questionGroups,
  questionsAbout,
  spareQuestions,
} from '../../src/recordings/questions.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/components/GrampsjsRecordButton.js'
import '../../src/components/GrampsjsStoryCard.js'
import '../../src/views/GrampsjsViewRecord.js'
import {StoryRecorder} from '../../src/recordings/recorder.js'
import {fakeIndexedDb, FakeKeyRange} from './fakeIndexedDb.js'
import {restRecordings} from './recordingsRest.js'

const strings = JSON.parse(readFileSync('lang/en.json', 'utf8'))
const translate = (text, ...args) =>
  args.reduce((done, arg) => done.replace('%s', arg), text)
const people = {
  p1: ['Hale', 'Finch'],
  p2: ['Tilda', 'Finch'],
  p9: ['Wren', 'Finch'],
}

let account = 0
let features
let service
let recorders
let clock

const reply = (data, status = 200) =>
  new Response(JSON.stringify(data), {status})
const settle = async (turns = 25) => {
  for (let turn = 0; turn < turns; turn += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => {
      setTimeout(resolve)
    })
  }
}
const state = () => ({
  auth: {
    claims: {sub: `asker-${account}`},
    getValidAccessToken: async () =>
      `e30.${btoa(JSON.stringify({sub: `asker-${account}`}))}.x`,
  },
  i18n: {strings, lang: 'en'},
  permissions: {canEdit: false},
  linkedPerson: {handle: 'p9'},
  apiGet: vi.fn(async url => {
    const [, handle] = /people\/(\w+)/.exec(url) ?? []
    const [first, last] = people[handle] ?? []
    return {
      data: first
        ? {
            handle,
            gramps_id: `I-${handle}`,
            profile: {name_given: first, name_surname: last},
            primary_name: {first_name: first, surname_list: [{surname: last}]},
          }
        : null,
    }
  }),
})

// The parts of the service that a story passes through
function fakeService() {
  const stories = []
  const calls = []
  // 767df3c refuses every exclusion when interviews are off or the story is held.
  const service = {old: false}
  const answer = (path, method, body) => {
    calls.push({path, method, body})
    if (path === '/config') return reply({enabled: true, features})
    if (path === '/storytellers')
      return reply({
        people: [
          {person: 'p9', name: 'Wren Finch'},
          {person: 'p1', name: 'Hale Finch'},
          {person: 'p2', name: 'Tilda Finch'},
        ],
      })
    if (path === '/outcome') return reply({})
    const refused = message => reply({error: 'forbidden', message}, 403)
    if (path === '/stories' && method === 'POST') {
      if (body.mode === 'interview' && !features.interview)
        return refused('Interviews are not open yet.')
      stories.push({
        ...{id: `s${stories.length}`, ...body, state: 'recording'},
        ...{takes: [], visibility: 'undecided', can: ['share', 'edit']},
        recorder: {person: 'p9', name: 'Wren Finch', you: true},
        created_at: '2026-12-25T12:00:00Z',
      })
      return reply({id: stories.at(-1).id}, 201)
    }
    if (path.startsWith('/stories?')) return reply({stories: []})
    const [, , id, what, take, step] = path.split('?')[0].split('/')
    const story = stories.find(one => one.id === id)
    if (!story) return reply({}, 404)
    if (method === 'PATCH') {
      const onlyOut =
        Object.keys(body).length === 1 &&
        body.left_out &&
        Object.values(body.left_out).every(value => value === true)
      if (
        body.left_out &&
        (service.old || !onlyOut) &&
        (!features.interview || ['held', 'hidden'].includes(story.visibility))
      )
        return refused('Interviews are not open yet.')
      const {left_out: leftOut = {}, ...rest} = body
      Object.assign(story, rest)
      for (const one of story.takes)
        one.left_out = leftOut[one.question_index] ?? one.left_out
      return reply(story)
    }
    if (what === 'takes' && !take) {
      const row = {...body, take: `t${story.takes.length}`, left_out: false}
      story.takes.push({...row, parts: 0, duration_ms: null})
      return reply({take: row.take}, 201)
    }
    const row = story.takes.find(one => one.take === take)
    if (step === 'parts' && !path.endsWith('done')) {
      row.parts += 1
      return reply({url: 'https://bucket.example/x', headers: {}})
    }
    if (step === 'end') row.duration_ms = body.duration_ms
    if (what === 'finish') {
      story.state = 'saved'
      if (story.recorder.you) story.saved_by_itself = false
    }
    if (what === 'share') {
      if (
        !service.old &&
        !body.confirmed &&
        (service.ask ||
          story.saved_by_itself ||
          (!story.recorder.you && story.recorder_chose === false))
      )
        return reply(
          {
            error: 'may_have_skipped',
            message: story.recorder.you ? recorderWarning : warning,
          },
          409
        )
      story.visibility = 'shared'
    }
    return reply(story)
  }
  return Object.assign(service, {stories, calls, answer})
}

class Recorder {
  static isTypeSupported = type => /webm/.test(type)

  constructor(_stream, {mimeType}) {
    this.state = 'inactive'
    this.mimeType = mimeType
    recorders.push(this)
  }

  start() {
    this.state = 'recording'
  }

  stop() {
    this.state = 'inactive'
    queueMicrotask(() => {
      this.ondataavailable({data: new Blob(['x'])})
      this.onstop()
    })
  }

  requestData() {}
}

const stream = tracks => ({
  getAudioTracks: () => tracks.filter(({kind}) => kind === 'audio'),
  getVideoTracks: () => tracks.filter(({kind}) => kind === 'video'),
})

beforeEach(() => {
  account += 1
  features = {}
  recorders = []
  clock = 1e12
  service = fakeService()
  localStorage.clear()
  forgetCredit()
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  // The clock jumps here, and a real heartbeat would take that for sleep.
  vi.spyOn(StoryRecorder.prototype, '_beat').mockReturnValue()
  vi.stubGlobal('fetch', async (url, {method = 'GET', body} = {}) =>
    url.startsWith('https://bucket')
      ? new Response('')
      : service.answer(
          url.replace('/recordings/api', ''),
          method,
          typeof body === 'string' ? JSON.parse(body) : null
        )
  )
  vi.stubGlobal('indexedDB', fakeIndexedDb())
  vi.stubGlobal('IDBKeyRange', FakeKeyRange)
  vi.stubGlobal('MediaRecorder', Recorder)
  vi.stubGlobal('MediaStream', function Stream(tracks) {
    return stream(tracks)
  })
  vi.stubGlobal('isSecureContext', true)
  vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockImplementation(
    () => {}
  )
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue()
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Linux; Android 16)',
    maxTouchPoints: 5,
    mediaDevices: {
      getUserMedia: async ({audio, video}) => {
        const track = (kind, facingMode) => ({
          ...{kind, readyState: 'live', stop() {}},
          getSettings: () => ({facingMode}),
        })
        return stream([
          ...(audio ? [track('audio')] : []),
          ...(video ? [track('video', video.facingMode?.ideal)] : []),
        ])
      },
      enumerateDevices: async () => [
        {kind: 'videoinput', deviceId: 'front'},
        {kind: 'videoinput', deviceId: 'back'},
      ],
    },
  })
})

afterEach(async () => {
  await restRecordings(state().auth)
  window.history.replaceState({}, '', '/')
  forgetRecordingsConfig()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(tag, properties = {}) {
  const element = document.createElement(tag)
  Object.assign(element, {appState: state()}, properties)
  document.body.append(element)
  await settle()
  return element
}
const open = (search = '') => {
  window.history.replaceState({}, '', `/record${search}`)
  return mount('grampsjs-view-record', {active: true})
}
const find = (root, selector) => root.renderRoot.querySelector(selector)
const all = (root, selector) => [...root.renderRoot.querySelectorAll(selector)]
const press = async (root, selector) => {
  find(root, selector).click()
  await settle()
}
const words = element =>
  element.renderRoot.textContent.replace(/\s+/g, ' ').trim()
const speak = seconds => {
  clock += seconds * 1000
}

// Opens the interview page and answers "Who are you interviewing?"
async function setUp(search = '?way=interview') {
  const page = await open(search)
  const whom = find(page, 'grampsjs-story-interviewee')
  const faces = find(whom, 'grampsjs-story-people')
  const tilda = all(faces, '.faces button').find(({textContent}) =>
    /Tilda/.test(textContent)
  )
  tilda.click()
  await settle()
  return page
}
const pick = async (page, ...numbers) => {
  const picker = find(page, 'grampsjs-interview-questions')
  for (const number of numbers) {
    all(picker, '.questions button')[number].click()
    // eslint-disable-next-line no-await-in-loop
    await settle(3)
  }
}
const finishOf = async page => {
  await press(page, '.stop')
  await settle(60)
  const finish = find(page, 'grampsjs-story-finish')
  return {finish, answers: find(finish, 'grampsjs-interview-answers')}
}
const takesOf = story =>
  story.takes.map(take => [take.question_index, take.question_text])

describe('while both switches are off', () => {
  it('shows nothing of questions, also when the address asks', async () => {
    const page = await open('?way=interview&from=person:p1')
    expect(words(page)).not.toMatch(/idea|nterview/)
    expect(find(page, '.ways')).toBe(null)
    expect(find(page, 'h1').textContent).toBe('Tell a story')
    expect(all(page, 'grampsjs-story-starters')).toEqual([])
    await press(page, '.record')
    expect(words(page)).not.toMatch(/idea|question/i)
  })

  it('sends and stores what it always did', async () => {
    const page = await open('?from=person:p1')
    await press(page, '.record')
    const {key} = page._recorder
    const row = await sharedOutbox().story(key)
    expect(Object.keys(row).sort()).toEqual(
      [
        ...['account', 'action', 'createdAt', 'finished', 'key', 'mode'],
        ...['patch', 'remoteId', 'spark', 'synced'],
      ].sort()
    )
    expect(row.patch).toBe(null)
    const [take] = await sharedOutbox().takes(key)
    expect(Object.keys(take).sort()).toEqual(
      [
        ...['camera', 'durationMs', 'endSent', 'ended', 'kind', 'mime', 'n'],
        ...['parts', 'remoteId', 'story'],
      ].sort()
    )
    speak(4)
    await press(page, '.stop')
    await settle(60)
    const sent = service.calls.filter(({method}) => method === 'POST')
    expect(sent.find(({path}) => path === '/stories').body).toEqual({
      mode: 'story',
      spark: {type: 'person', handle: 'p1', title: 'Hale Finch'},
    })
    expect(sent.find(({path}) => /takes$/.test(path)).body).toEqual({
      ...{mime: 'video/webm;codecs=vp8,opus', kind: 'video', camera: 'front'},
      ...{question_index: null, question_text: null},
    })
    const finish = find(page, 'grampsjs-story-finish')
    expect(find(finish, 'h1').textContent.trim()).toBe('Your story')
    expect(find(finish, 'grampsjs-story-player')).toBeTruthy()
    expect(find(finish, '.starters')).toBe(null)
  })

  it('plays an interview of earlier like any story', async () => {
    const story = {
      ...{id: 's1', state: 'saved', visibility: 'shared', mode: 'interview'},
      ...{can: [], subjects: [], recorder: {name: 'Wren Finch'}},
      takes: [{take: 't1', duration_ms: 1, question_index: 0, parts: 1}],
    }
    const card = await mount('grampsjs-story-card', {story})
    expect(find(card, 'grampsjs-story-player')).toBeTruthy()
    expect(find(card, 'grampsjs-interview-answers')).toBe(null)
  })

  it('has one link to the recorder', async () => {
    const button = await mount('grampsjs-record-button', {ways: true})
    expect(all(button, 'a')).toHaveLength(1)
  })
})

describe('story starters', () => {
  beforeEach(() => {
    features = {starters: true}
  })
  const starters = page => find(page, 'grampsjs-story-starters')
  const shown = page =>
    all(starters(page), '.questions button').map(({textContent}) =>
      textContent.trim()
    )

  it('come in threes, fit the page, and need no interviews', async () => {
    const page = await open('?from=person:p1')
    expect(find(page, '.ways')).toBe(null)
    const first = shown(page)
    expect(first).toHaveLength(3)
    expect(first[0]).toBe('What do you remember about Hale Finch?')
    await press(starters(page), '#others')
    expect(shown(page).filter(text => first.includes(text))).toEqual([])
  })

  it('ask nobody about themselves', async () => {
    const page = await open('?from=person:p9')
    expect(shown(page).join(' ')).not.toContain('Finch')
  })

  it('stay on the screen and go out as the text of the take', async () => {
    const page = await open()
    const [text] = shown(page)
    starters(page).renderRoot.querySelector('.questions button').click()
    await settle()
    expect(find(page, '#starter .words').textContent).toBe(text)
    await press(page, '.record')
    expect(find(page, '#starter .words').textContent).toBe(text)
    expect(find(page, '.bar').textContent.trim()).toBe('Stop')
    speak(3)
    await press(starters(page), '#ideas')
    const at = shown(page).findIndex(one => one !== text)
    const other = shown(page)[at]
    all(starters(page), '.questions button')[at].click()
    await settle()
    expect(find(page, '#starter .words').textContent).toBe(other)
    speak(3)
    await press(page, '.stop')
    await settle(60)
    const [story] = service.stories
    expect(story.mode).toBe('story')
    expect(takesOf(story)).toEqual([
      [null, text],
      [null, other],
    ])
    const finish = find(page, 'grampsjs-story-finish')
    expect(find(finish, '.starters').textContent.trim()).toBe(
      `Question: ${text} ${other}`
    )
  })

  it('can be put away again', async () => {
    const page = await open()
    await press(starters(page), '.questions button')
    await press(page, '#no-starter')
    expect(find(page, '#starter')).toBe(null)
    await press(page, '.record')
    expect(page._recorder.question).toBe(null)
  })

  it('name StoryCorps once for each person on the device', async () => {
    const credit = page => find(starters(page), '.credit')
    expect(credit(await open()).getAttribute('href')).toContain('storycorps')
    document.body.replaceChildren()
    forgetCredit()
    expect(credit(await open())).toBe(null)
  })
})

describe('an interview', () => {
  beforeEach(() => {
    features = {interview: true}
  })

  it('stands beside telling a story, which stays the first', async () => {
    const page = await open()
    const pressed = () =>
      all(page, '.ways button').map(way => way.getAttribute('aria-pressed'))
    expect(pressed()).toEqual(['true', 'false'])
    expect(find(page, '.record')).toBeTruthy()
    expect(find(page, 'grampsjs-story-starters')).toBe(null)
    await press(page, '#way-interview')
    expect(pressed()).toEqual(['false', 'true'])
    expect(find(page, '.record')).toBe(null)
  })

  it('does not suggest the reader, and can be named later', async () => {
    const page = await open('?way=interview')
    const whom = find(page, 'grampsjs-story-interviewee')
    const faces = words(find(whom, 'grampsjs-story-people'))
    expect(faces).toContain('Tilda Finch')
    expect(faces).not.toContain('Wren Finch')
    await press(whom, '#later')
    await press(page, '.record')
    const {key} = page._recorder
    expect((await sharedOutbox().story(key)).patch).toBe(null)
    speak(5)
    await finishOf(page)
    // The reader asked, so the reader is not filled in as the one who told.
    expect(service.stories[0].storyteller).toBeFalsy()
  })

  it('finds somebody else before a language was chosen', async () => {
    const page = await open('?way=interview')
    const appState = {...state(), i18n: {strings, lang: ''}}
    page.appState = appState
    await settle()
    const whom = find(page, 'grampsjs-story-interviewee')
    const faces = find(whom, 'grampsjs-story-people')
    faces._find = 'Tilda'
    await faces._search('Tilda')
    const [asked] = appState.apiGet.mock.calls
      .flat()
      .filter(url => url.startsWith('/api/search/'))
    expect(new URLSearchParams(asked.split('?')[1]).get('locale')).toBe('en')
  })

  it('keeps harder questions apart until somebody opens them', async () => {
    const page = await setUp()
    const picker = find(page, 'grampsjs-interview-questions')
    expect(words(picker)).not.toContain(harderQuestions[0])
    await press(picker, '#harder')
    expect(words(picker)).toContain(harderQuestions[0])
    expect(spareQuestions.some(text => harderQuestions.includes(text))).toBe(
      false
    )
  })

  it('makes a take of each answer, with its number and words', async () => {
    const page = await setUp('?way=interview&from=person:p1')
    await pick(page, 1, 0)
    await press(page, '.record')
    const asked = () => find(page, '#question').textContent.trim()
    expect(asked()).toBe('When did Hale Finch make you laugh?')
    speak(20)
    await press(page, '#next')
    expect(asked()).toBe('What do you remember about Hale Finch?')
    speak(20)
    await press(page, '#flip')
    expect(asked()).toBe('What do you remember about Hale Finch?')
    speak(20)
    await press(page, '#own')
    find(page, '#own-words').value = '  What was\u200b your  dog’s name? 🐕‍🦺 '
    await press(page, '#ask-own')
    speak(20)
    await press(page, '#own')
    await press(page, '#ask-own')
    expect(asked()).toBe('Ask your own question now.')
    speak(20)
    const {finish, answers} = await finishOf(page)
    const [story] = service.stories
    expect(story.mode).toBe('interview')
    expect(story.storyteller).toEqual({person: 'p2', name: 'Tilda Finch'})
    const indexes = story.takes.map(take => take.question_index)
    expect([...new Set(indexes)]).toEqual([0, 1, 2, 3])
    // The flip needs a moment without a camera, which is a take, too.
    expect(indexes.filter(index => index === 1).length).toBeGreaterThan(1)
    expect(story.takes.at(-1).question_text).toBe(null)
    expect(story.takes.find(take => take.question_index === 2)).toMatchObject({
      question_text: 'What was your dog’s name?',
    })
    expect(find(finish, 'h1').textContent.trim()).toBe('Your interview')
    expect(words(answers)).toContain(
      'Asked by Wren Finch. Answered by Tilda Finch.'
    )
    expect(all(answers, '.answer')).toHaveLength(4)
    expect(all(finish, 'grampsjs-story-actions')).toHaveLength(1)
  })

  it('keeps Stop and the next question in a bar while it records', async () => {
    const page = await setUp()
    expect(find(page, '.bar')).toBe(null)
    await press(page, '.record')
    expect(all(page, '.stop').length).toBe(1)
    expect(find(page, '.bar .stop')).toBeTruthy()
    expect(find(page, '.bar #next')).toBeTruthy()
    const {style} = document.documentElement
    expect(style.scrollPaddingBlockEnd).toBe('12px')
    speak(5)
    await page._recorder.interrupt('call')
    await settle()
    expect(find(page, '.bar')).toBe(null)
    expect(style.scrollPaddingBlockEnd).toBe('')
    await press(page, '#go-on')
    page.remove()
    expect(style.scrollPaddingBlockEnd).toBe('')
  })

  it('keeps what was recorded when the person signs out', async () => {
    const page = await setUp()
    await press(page, '.record')
    speak(5)
    const {key} = page._recorder
    // The page asks what is saved, and hears it only after the sign-out.
    const outbox = sharedOutbox()
    const {summary} = outbox
    let tell
    outbox.summary = async asked => {
      await new Promise(resolve => {
        tell = resolve
      })
      return summary.call(outbox, asked)
    }
    const counted = page._count()
    page.appState = {auth: {claims: {}}}
    await settle()
    expect(page._recorder).toBe(null)
    delete outbox.summary
    tell()
    await expect(counted).resolves.toBe(undefined)
    expect(await outbox.summary(key)).toMatchObject({recordedMs: 5000})
    expect((await outbox.takes(key)).every(({ended}) => ended)).toBe(true)
    // It waits there for its owner.
    page.remove()
    const back = await setUp()
    expect(back._open.map(row => row.key)).toEqual([key])
  })

  it('stops its clock when the person signs out', async () => {
    const page = await setUp()
    await press(page, '.record')
    expect(page._timer).toBeTruthy()
    page.appState = {auth: {claims: {}}}
    await settle()
    expect(page._timer).toBe(null)
  })

  it('begins without a question when nothing is picked', async () => {
    const page = await setUp()
    await press(page, '.record')
    expect(page._recorder.question).toEqual({index: 0, text: null})
    expect(find(page, '#next-words').textContent).toContain(spareQuestions[0])
  })

  it('takes two quick taps for one', async () => {
    const page = await setUp()
    await press(page, '.record')
    speak(5)
    find(page, '#next').click()
    find(page, '#next').click()
    await settle()
    expect(page._recorder.question.index).toBe(1)
  })

  it.each([
    [14, true],
    [15, false],
  ])('skips an answer of %i seconds: left out is %s', async (length, isOut) => {
    const page = await setUp()
    await pick(page, 0, 1)
    await press(page, '.record')
    // In two takes, which count together
    speak(length - 5)
    await press(page, '#flip')
    speak(5)
    await press(page, '#skip')
    speak(20)
    const {answers} = await finishOf(page)
    const [story] = service.stories
    const first = story.takes.filter(take => take.question_index === 0)
    expect(first.every(take => take.left_out === isOut)).toBe(true)
    expect(story.takes.at(-1).left_out).toBe(false)
    expect(words(answers).includes('Skipped, so it’s left out')).toBe(isOut)
    expect(words(answers).includes('Put back')).toBe(isOut)
  })

  it('sends Skip before the next answer ends, even if the tab closes', async () => {
    const page = await setUp()
    await pick(page, 0, 1)
    await press(page, '.record')
    speak(4)
    await press(page, '#skip')
    const [story] = service.stories
    expect(story.state).toBe('recording')
    expect(story.takes[0].left_out).toBe(true)
    expect(
      service.calls
        .filter(call => call.method === 'PATCH')
        .map(call => call.body)
    ).toEqual([{left_out: {0: true}}])
    page.remove()
    expect(story.takes[0].left_out).toBe(true)
  })

  it.each([false, true])(
    'saves a full-phone Skip with three answers (Share: %s)',
    async share => {
      const db = await sharedOutbox().ready()
      const {transaction} = db
      const refuseWrite = () => {
        throw new DOMException('Full', 'QuotaExceededError')
      }
      vi.spyOn(db, 'transaction').mockImplementation((names, mode) => {
        const tx = transaction(names, mode)
        const {objectStore} = tx
        if (mode === 'readwrite')
          tx.objectStore = name => ({
            ...objectStore(name),
            put: refuseWrite,
            delete: refuseWrite,
          })
        return tx
      })
      const page = await setUp()
      await pick(page, 0, 1, 2)
      await press(page, '.record')
      const [story] = service.stories
      speak(4)
      await press(page, '#skip')
      expect(story.takes[0].left_out).toBe(true)

      const other = new StoryRecorder({account: state().auth.claims.sub})
      await other.start({video: false})
      speak(8)
      await other.stop()
      await press(page, '#next')
      speak(8)

      const path = `/stories/${story.id}`
      const exclusions = () =>
        service.calls.filter(
          call => call.method === 'PATCH' && call.body?.left_out
        )
      const {answer} = service
      const confirming = vi.fn()
      const release = Promise.withResolvers()
      const beforeShare = vi.fn()
      service.answer = async (url, method, body) => {
        if (
          share &&
          url === path &&
          body?.left_out &&
          exclusions().length === 2
        ) {
          story.takes[0].left_out = false
          confirming()
          await release.promise
        }
        if (url === `${path}/share`) beforeShare(story.takes[0].left_out)
        return answer(url, method, body)
      }
      try {
        const {finish} = await finishOf(page)
        expect(story.state).toBe('saved')
        expect(story.takes.map(take => take.parts)).toEqual([1, 1, 1])
        expect(service.stories[1].state).toBe('saved')
        expect(service.stories[1].takes.map(take => take.parts)).toEqual([1])
        expect(
          service.calls.filter(call => call.path.endsWith('/done'))
        ).toHaveLength(4)
        const finished = service.calls.findIndex(
          call => call.path === `${path}/finish`
        )
        expect(exclusions()).toHaveLength(share ? 2 : 3)
        expect(service.calls[finished - 1]).toBe(exclusions()[1])
        if (share) {
          await vi.waitFor(() => expect(confirming).toHaveBeenCalledOnce())
          const actions = find(finish, 'grampsjs-story-actions')
          await press(actions, '#share')
          expect(beforeShare).not.toHaveBeenCalled()
          release.resolve()
          await vi.waitFor(() => expect(story.visibility).toBe('shared'))
          expect(beforeShare).toHaveBeenCalledExactlyOnceWith(true)
          expect(exclusions()).toHaveLength(3)
        }
        expect(story.takes.map(take => take.left_out)).toEqual([
          true,
          false,
          false,
        ])
      } finally {
        release.resolve()
      }
    }
  )

  it('keeps Skip when reads and writes both fail until after Skip', async () => {
    const page = await setUp()
    await pick(page, 0, 1)
    await press(page, '.record')
    const db = await sharedOutbox().ready()
    const {transaction} = db
    let readsFail = true
    vi.spyOn(db, 'transaction').mockImplementation((names, mode) => {
      if (readsFail || mode === 'readwrite')
        throw new DOMException('Full', 'QuotaExceededError')
      return transaction(names, mode)
    })
    speak(4)
    await press(page, '#skip')
    readsFail = false
    page._uploader.wake()
    speak(8)
    await finishOf(page)
    const [story] = service.stories
    expect(story.state).toBe('saved')
    expect(story.takes.map(take => take.left_out)).toEqual([true, false])
    const excluded = service.calls.findIndex(call => call.body?.left_out?.[0])
    expect(excluded).toBeGreaterThan(-1)
    expect(excluded).toBeLessThan(
      service.calls.findIndex(call => call.path.endsWith('/finish'))
    )
  })

  it('stores an offline Skip before an immediate Stop and sends it first online', async () => {
    const page = await setUp()
    await pick(page, 0, 1, 2)
    await press(page, '.record')
    speak(20)
    await press(page, '#next')
    const {answer} = service
    service.answer = (...args) => {
      if (args[1] === 'PATCH') throw new TypeError('offline')
      return answer(...args)
    }
    speak(4)
    find(page, '#skip').click()
    find(page, '.stop').click()
    await settle(60)
    const [story] = service.stories
    expect(story.state).toBe('recording')
    expect(
      (await sharedOutbox().story(page._finishing.key)).patch.left_out
    ).toEqual({1: true})
    // The service saved it during the interruption. Only our late finish
    // clears the mark, after the stored exclusion has reached it.
    story.state = 'saved'
    story.saved_by_itself = true
    story.recorder_chose = false
    service.answer = answer
    page._uploader.wake()
    await settle(60)
    expect(story.takes[1].left_out).toBe(true)
    expect(story.saved_by_itself).toBe(false)
    const finish = find(page, 'grampsjs-story-finish')
    expect(finish._story.saved_by_itself).toBe(false)
    const actions = find(finish, 'grampsjs-story-actions')
    await press(actions, '#share')
    expect(words(actions)).not.toContain(recorderWarning)
    expect(
      service.calls.find(call => call.path.endsWith('/share')).body
    ).toEqual({})
    expect(story.state).toBe('saved')
    const calls = service.calls.map(call =>
      call.method === 'PATCH' ? 'patch' : call.path
    )
    expect(calls.indexOf('patch')).toBeLessThan(
      calls.indexOf('/stories/s0/finish')
    )
  })

  it('leaves an answer out and puts it back, before one Share', async () => {
    const page = await setUp()
    await press(page, '.record')
    speak(20)
    const {finish, answers} = await finishOf(page)
    const actions = () => find(finish, 'grampsjs-story-actions')
    expect(find(actions(), '#share')).toBeTruthy()
    await press(answers, '.leave')
    expect(service.stories[0].takes[0].left_out).toBe(true)
    expect(words(answers)).toContain('Every answer is left out.')
    expect(find(actions(), '#share')).toBe(null)
    await press(answers, '.leave')
    expect(service.stories[0].takes[0].left_out).toBe(false)
    expect(find(actions(), '#share')).toBeTruthy()
  })

  it('goes on after a reload with its question', async () => {
    let page = await setUp()
    await pick(page, 0, 1, 2)
    await press(page, '.record')
    speak(20)
    await press(page, '#next')
    speak(20)
    const {key, question} = page._recorder
    await page._recorder.interrupt('left')
    page._recorder._releaseStory?.()
    page.remove()
    page = await open()
    await press(page, '.go-on')
    expect(page._recorder.key).toBe(key)
    expect(page._recorder.question).toEqual(question)
    expect(find(page, '#question').textContent.trim()).toBe(question.text)
    expect(find(page, '#next-words').textContent).toContain(
      questionGroups[0].questions[2]
    )
    speak(20)
    const {finish} = await finishOf(page)
    expect(find(finish, 'grampsjs-interview-answers')).toBeTruthy()
    expect(service.stories[0].storyteller.person).toBe('p2')
  })

  it('never joins an answer that was left out', async () => {
    const outbox = sharedOutbox()
    const row = {key: 'cut', account: `asker-${account}`, mode: 'interview'}
    await outbox.addStory({...row, patch: {left_out: {0: true}}})
    await outbox.addTake({
      ...{story: 'cut', n: 0, kind: 'audio', camera: 'none'},
      ...{mime: 'audio/webm', ended: true, durationMs: 4000, parts: 1},
      question: {index: 0, text: 'What?'},
    })
    const part = {story: 'cut', take: 0, seq: 0, ms: 4000}
    await outbox.addPart({...part, data: new ArrayBuffer(3)})
    const page = await open()
    await press(page, '.go-on')
    expect(page._recorder.question).toEqual({index: 1, text: null})
    speak(20)
    await finishOf(page)
    expect(
      service.stories[0].takes.map(take => [take.question_index, take.left_out])
    ).toEqual([
      [0, true],
      [1, false],
    ])
  })

  it('continues a story that today’s version stored', async () => {
    const outbox = sharedOutbox()
    const row = {key: 'old', account: `asker-${account}`, mode: 'story'}
    await outbox.addStory(row)
    await outbox.addTake({
      ...{story: 'old', n: 0, kind: 'audio', camera: 'none'},
      ...{mime: 'audio/webm', ended: true, durationMs: 4000, parts: 1},
    })
    const part = {story: 'old', take: 0, seq: 0, ms: 4000}
    await outbox.addPart({...part, data: new ArrayBuffer(3)})
    const page = await open('?way=interview')
    await press(page, '.go-on')
    expect(find(page, '#next')).toBe(null)
    speak(5)
    await press(page, '.stop')
    await settle(60)
    expect(takesOf(service.stories[0])).toEqual([
      [null, null],
      [null, null],
    ])
  })
})

describe('when interviews are switched off while one is on its way', () => {
  beforeEach(() => {
    features = {interview: true}
  })

  it('keeps the recording, sends other stories, and finishes later', async () => {
    let page = await setUp()
    // Nobody answers at first, so the service never heard of the story.
    const {answer} = service
    service.answer = (path, method, body) => {
      if (path === '/stories' && method === 'POST')
        throw new TypeError('offline')
      return answer(path, method, body)
    }
    await press(page, '.record')
    speak(20)
    features = {}
    service.answer = answer
    page._uploader.wake()
    await press(page, '.stop')
    await settle(60)
    const finish = find(page, 'grampsjs-story-finish')
    expect(words(finish)).toContain(PAUSED)
    const {key} = page._finishing
    expect((await sharedOutbox().summary(key)).waiting).toBeGreaterThan(0)
    // Another story passes it.
    finish.dispatchEvent(new CustomEvent('story-finish:another'))
    await settle()
    page._choose('story')
    await settle()
    await press(page, '.record')
    speak(5)
    await press(page, '.stop')
    await settle(60)
    expect(service.stories.map(({mode, state: at}) => [mode, at])).toEqual([
      ['story', 'saved'],
    ])
    page.remove()
    features = {interview: true}
    forgetRecordingsConfig()
    page = await open()
    page._uploader.retryRefused()
    await settle(60)
    expect(service.stories.map(({mode, state: at}) => [mode, at])).toEqual([
      ['story', 'saved'],
      ['interview', 'saved'],
    ])
    expect(await sharedOutbox().story(key)).toBe(undefined)
  })

  it.each([true, false])(
    'sends parts when interviews are off, old service %s',
    async old => {
      service.old = old
      const page = await setUp()
      await pick(page, 0, 1)
      await press(page, '.record')
      speak(4)
      features = {}
      await press(page, '#skip')
      speak(20)
      await press(page, '.stop')
      await settle(60)
      const [story] = service.stories
      expect(story.takes.map(take => take.parts)).toEqual([1, 1])
      expect(story.state).toBe(old ? 'recording' : 'saved')
      expect(page._uploader.refused.size).toBe(0)
      if (old) {
        const {key} = page._finishing
        await page._uploader.choose({key}, {action: 'share'})
        const card = await mount('grampsjs-story-card', {story})
        await press(find(card, 'grampsjs-story-actions'), '#share')
        expect(story.visibility).toBe('undecided')
        features = {interview: true}
        page._uploader.wake()
        await settle(60)
        expect(story.visibility).toBe('shared')
      }
      expect(story.takes.map(take => take.left_out)).toEqual([true, false])
      expect(story.state).toBe('saved')
    }
  )

  it('waits when the service did not leave out what it should', async () => {
    const page = await setUp()
    const {_uploader: uploader} = page
    await sharedOutbox().addStory({
      ...{key: 'k', account: `asker-${account}`, remoteId: 's9'},
      ...{finished: true, synced: true, action: 'share'},
      patch: {left_out: {0: true}},
    })
    const asked = []
    uploader._request = async (path, {method = 'GET'} = {}) => {
      asked.push(`${method} ${path}`)
      return {takes: [{question_index: 0, left_out: false}], can: ['share']}
    }
    await uploader._sendChoices('k')
    expect(uploader.state).toBe('waiting')
    expect(asked).toEqual(['PATCH /stories/s9'])
  })
})

describe('hearing an interview', () => {
  beforeEach(() => {
    features = {interview: true}
  })
  const interview = (can, fields = {}) => ({
    ...{id: 's1', state: 'saved', visibility: 'shared', mode: 'interview'},
    ...{can, subjects: [], created_at: '2026-12-25T12:00:00Z'},
    recorder: {person: 'p9', name: 'Wren Finch'},
    storyteller: {person: 'p2', name: 'Tilda Finch'},
    takes: [
      ['t1', 0, 'First?', false],
      ['t2', 1, 'Second?', true],
      ['t3', 2, 'Third?', false],
      ['t4', 2, 'Third?', false],
    ].map(([take, index, text, out]) => ({
      ...{take, kind: 'audio', mime: 'audio/webm', duration_ms: 1000},
      ...{parts: 1, question_index: index, question_text: text, left_out: out},
    })),
    ...fields,
  })

  it('shows others neither the answer left out nor that there is one', async () => {
    const card = await mount('grampsjs-story-card', {story: interview([])})
    const answers = find(card, 'grampsjs-interview-answers')
    expect(all(answers, '.words').map(one => one.textContent)).toEqual([
      'First?',
      'Third?',
    ])
    expect(words(answers)).not.toMatch(/Second|eft out|Leave out/)
    const player = find(answers, 'grampsjs-story-player')
    expect(player.story.takes.map(({take}) => take)).toEqual(['t1', 't3', 't4'])
  })

  it('shows the question of the moment', async () => {
    const card = await mount('grampsjs-story-card', {story: interview([])})
    const answers = find(card, 'grampsjs-interview-answers')
    const now = () => find(answers, '#now').textContent.trim()
    expect(now()).toBe('First?')
    find(answers, 'grampsjs-story-player')._index = 2
    await settle()
    expect(now()).toBe('Third?')
  })

  it('lets the recorder hear one that is left out, by itself', async () => {
    const story = interview(['edit'])
    const card = await mount('grampsjs-story-card', {story})
    const answers = find(card, 'grampsjs-interview-answers')
    all(answers, '.answer')[1].click()
    await settle()
    const {takes} = find(answers, 'grampsjs-story-player').story
    expect(takes.map(({take}) => take)).toEqual(['t2'])
  })
})

const warning =
  'An answer that was skipped may still be in this interview. Please ask the person who recorded it before you share it.'
const recorderWarning =
  'A skipped answer may still be waiting on the device you recorded with. Open the site there first.'
const waiting = 'Your choice is saved on this device and is waiting to be sent.'

describe('sharing from a card', () => {
  let card
  let story
  const answersIn = () => find(card, 'grampsjs-interview-answers')
  const share = () => find(find(card, 'grampsjs-story-actions'), '#share')
  const posts = () => service.calls.filter(({path}) => path.endsWith('/share'))

  beforeEach(async () => {
    features = {interview: true}
    story = {
      ...{id: 's0', mode: 'interview', state: 'saved', subjects: []},
      ...{visibility: 'undecided', can: ['share', 'edit']},
      recorder: {person: 'p9', name: 'Wren Finch', you: true},
      created_at: '2026-12-25T12:00:00Z',
      takes: ['First?', 'Second?'].map((text, index) => ({
        ...{take: `t${index}`, kind: 'audio', mime: 'audio/webm', parts: 1},
        ...{duration_ms: 1000, question_index: index, question_text: text},
        left_out: false,
      })),
    }
    service.stories.push(story)
    card = await mount('grampsjs-story-card', {story: structuredClone(story)})
  })

  it('removes a missing story from the list when its edit gets a 404', async () => {
    const changed = vi.fn()
    card.addEventListener('story:changed', ({detail}) => changed(detail))
    service.stories.length = 0
    await press(answersIn(), '.leave')
    expect(changed).toHaveBeenCalledWith({id: story.id, story: null})
    expect(words(card)).not.toContain(waiting)
  })

  it('sends a plain PATCH through the API without writing to the device', async () => {
    const {auth} = state()
    const result = await recordingsRequest(auth, '/stories/s0', {
      method: 'PATCH',
      body: {left_out: {0: true}},
    })
    expect(result).toEqual(story)
    expect(result.takes[0].left_out).toBe(true)
    expect(await sharedOutbox().stories(auth.claims.sub)).toEqual([])
  })

  it.each([
    ['conflict', false],
    ['kept in', false],
    ['conflict', true],
    ['kept in', true],
  ])(
    'waits to Share on the finish page after %s (same turn: %s)',
    async (failure, together) => {
      const key = 'finished-on-this-phone'
      const finish = await mount('grampsjs-story-finish', {
        storyKey: key,
        storyId: story.id,
      })
      const uploader = sharedUploader(finish.appState.auth)
      const outbox = sharedOutbox()
      expect(await outbox.story(key)).toBeUndefined()
      const leave = find(find(finish, 'grampsjs-interview-answers'), '.leave')
      const shareButton = find(find(finish, 'grampsjs-story-actions'), '#share')
      const {answer} = service
      const attempts = vi.fn()
      const retry = Promise.withResolvers()
      vi.spyOn(uploader, '_wait').mockReturnValue(retry.promise)
      service.answer = (path, method, body) => {
        if (method !== 'PATCH') return answer(path, method, body)
        attempts(body)
        if (attempts.mock.calls.length > 1) return answer(path, method, body)
        return failure === 'conflict'
          ? reply({error: 'conflict'}, 409)
          : reply(story)
      }

      if (together) {
        shareButton.click()
        leave.click()
      } else {
        leave.click()
        await settle()
        shareButton.click()
      }
      try {
        await settle()
        expect(attempts).toHaveBeenCalledExactlyOnceWith({left_out: {0: true}})
        expect(posts()).toEqual([])
        const rowKey = `${uploader.account}:${story.id}`
        expect(await outbox.stories(uploader.account)).toEqual([
          expect.objectContaining({
            key: rowKey,
            action: 'share',
            patch: {left_out: {0: true}},
          }),
        ])
        expect(uploader._outRetries.has(rowKey)).toBe(true)
        expect(story.takes[0].left_out).toBe(false)
      } finally {
        retry.resolve()
        await settle()
      }
      expect(attempts).toHaveBeenCalledTimes(2)
      expect(story.takes[0].left_out).toBe(true)
      expect(posts()).toHaveLength(1)
      expect(finish._done).toBe('share')
      expect(uploader._outRetries.size).toBe(0)
    }
  )

  it.each([false, true])(
    'shares only after a new Leave out following a remote Put back (failed take write: %s)',
    async failedWrite => {
      const {auth} = card.appState
      const uploader = sharedUploader(auth)
      const outbox = sharedOutbox()
      const key = 'phone-interview'
      await outbox.addStory({key, account: auth.claims.sub, remoteId: story.id})
      await outbox.addTake({
        story: key,
        n: 0,
        question: {index: 0},
        remoteId: story.takes[0].take,
        ended: true,
        endSent: true,
      })
      const leave = {left_out: {0: true}}
      const back = {left_out: {0: false}}
      await uploader.choose({key}, {patch: leave})
      await uploader._running
      expect((await outbox.takes(key))[0].leftOut).toBe(true)
      await uploader.choose({key}, {action: 'share'})
      await uploader._running
      expect(posts()).toEqual([])
      if (failedWrite) {
        const db = await outbox.ready()
        db.locked = true
        try {
          await outbox.updateTake(key, 0, {durationMs: 1000})
          expect(outbox.isLoose(key)).toBe(true)
        } finally {
          db.locked = false
        }
      }

      const {answer} = service
      answer(`/stories/${story.id}`, 'PATCH', back)
      expect(story.takes[0].left_out).toBe(false)
      const sent = Promise.withResolvers()
      const confirm = Promise.withResolvers()
      let familyTakes
      service.answer = async (path, method, body) => {
        if (method === 'PATCH') {
          sent.resolve()
          await confirm.promise
        }
        if (path.endsWith('/share'))
          familyTakes = story.takes.filter(take => !take.left_out)
        return answer(path, method, body)
      }
      await uploader.choose({id: story.id}, {patch: leave})
      await outbox.updateStory(key, old => ({...old, finished: true}))
      try {
        await Promise.race([sent.promise, uploader._running])
        expect(posts()).toEqual([])
      } finally {
        confirm.resolve()
        await uploader._running
      }

      expect(
        service.calls
          .filter(
            call => call.method === 'PATCH' || call.path.endsWith('/share')
          )
          .map(call => call.body)
      ).toEqual([leave, back, leave, {}])
      expect(story.visibility).toBe('shared')
      expect(story.takes[0].left_out).toBe(true)
      expect(familyTakes.map(({take}) => take)).toEqual(['t1'])
    }
  )

  it('reports storage separately from the confirmed story', async () => {
    const stored = vi.fn()
    const changed = vi.fn()
    card.addEventListener('story:answer-stored', ({detail}) => stored(detail))
    card.addEventListener('story:changed', ({detail}) => changed(detail))
    const {answer} = service
    service.answer = (...args) => {
      if (args[1] === 'PATCH') throw new TypeError('offline')
      return answer(...args)
    }
    await press(answersIn(), '.leave')
    expect(stored).toHaveBeenCalledWith({id: story.id, stored: true})
    expect(changed).not.toHaveBeenCalled()
    service.answer = answer
    sharedUploader(state().auth).wake()
    await settle()
    expect(changed).toHaveBeenCalledWith({id: story.id, story})
    expect(words(card)).not.toContain(waiting)
  })

  it('sends a saved exclusion on the next outbox change after signing back in', async () => {
    const {auth} = card.appState
    const uploader = sharedUploader(auth)
    const {claims} = auth
    const {answer} = service
    const wait = vi.spyOn(uploader, '_wait')
    service.answer = (...args) => {
      if (args[1] !== 'PATCH') return answer(...args)
      auth.claims = {}
      throw new SessionExpiredError()
    }
    await press(answersIn(), '.leave')
    expect(uploader.state).toBe('idle')
    const row = await uploader.choiceFor(story.id)
    expect(row.patch.left_out).toEqual({0: true})
    const calls = service.calls.length
    service.answer = answer
    await sharedOutbox().updateStory(row.key, old => old)
    await uploader._running
    expect(service.calls).toHaveLength(calls)
    expect(wait).not.toHaveBeenCalled()

    auth.claims = claims
    expect(sharedUploader(auth)).toBe(uploader)
    await sharedOutbox().updateStory(row.key, old => old)
    await uploader._running
    expect(story.takes[0].left_out).toBe(true)
    expect(await uploader.choiceFor(story.id)).toBeUndefined()
  })

  it('waits for an answer that is being left out, and reports the pending edit', async () => {
    const {answer} = service
    let fail
    service.answer = (path, method, body) =>
      method === 'PATCH'
        ? new Promise(resolve => {
            fail = () => resolve(reply({}, 502))
          })
        : answer(path, method, body)
    await press(answersIn(), '.leave')
    expect(share().disabled).toBe(true)
    card._act({detail: {action: 'share'}})
    await settle()
    expect(posts()).toEqual([])
    fail()
    await settle()
    expect(words(card)).toContain(waiting)
    expect(find(answersIn(), '.out')).toBe(null)
    expect(posts()).toEqual([])
    expect(share().disabled).toBe(false)
  })

  it.each(['offline', 'waiting for Leave out'])(
    'reports a stored Share while %s and finishes later',
    async reason => {
      const {answer} = service
      const uploader = sharedUploader(state().auth)
      service.answer = (...args) => {
        if (reason === 'offline' || args[1] === 'PATCH')
          throw new TypeError('offline')
        return answer(...args)
      }
      if (reason !== 'offline') await press(answersIn(), '.leave')
      await press(find(card, 'grampsjs-story-actions'), '#share')
      expect(words(card)).toContain(waiting)
      expect(share().disabled).toBe(true)
      expect(posts()).toEqual([])
      expect((await uploader.choiceFor(story.id)).action).toBe('share')
      card.remove()
      card = await mount('grampsjs-story-card', {story: structuredClone(story)})
      expect(words(card)).toContain(waiting)
      expect(share().disabled).toBe(true)
      service.answer = answer
      uploader.wake()
      await settle(50)
      expect(posts()).toHaveLength(1)
      expect(card.story.visibility).toBe('shared')
      expect(words(card)).not.toContain(waiting)
      expect(share().disabled).toBe(false)
      if (reason !== 'offline') expect(story.takes[0].left_out).toBe(true)
    }
  )

  it('does not say that an answer is out while the service has it in', async () => {
    const {answer} = service
    service.answer = (path, method, body) =>
      method === 'PATCH' ? reply(story) : answer(path, method, body)
    await press(answersIn(), '.leave')
    expect(words(card)).toContain(waiting)
    expect(find(answersIn(), '.out')).toBe(null)
    share().click()
    await settle()
    expect(words(card)).toContain(waiting)
    expect(posts()).toEqual([])
  })

  it.each(['card', 'finish'])(
    'stores Leave out offline on the %s and sends it later',
    async place => {
      const page =
        place === 'card'
          ? card
          : await mount('grampsjs-story-finish', {storyId: story.id})
      const {answer} = service
      service.answer = (...args) => {
        if (args[1] === 'PATCH') throw new TypeError('offline')
        return answer(...args)
      }
      await press(find(page, 'grampsjs-interview-answers'), '.leave')
      expect(words(page)).toContain(waiting)
      const [row] = await sharedOutbox().stories(state().auth.claims.sub)
      expect(row.patch).toEqual({left_out: {0: true}})
      expect(story.takes[0].left_out).toBe(false)
      service.answer = answer
      sharedUploader(state().auth).wake()
      await settle(50)
      expect(story.takes[0].left_out).toBe(true)
      expect(words(page)).not.toContain(waiting)
      expect(words(find(page, 'grampsjs-interview-answers'))).toContain(
        'Put back'
      )
    }
  )

  it('says when the device cannot store the choice', async () => {
    const db = await sharedOutbox().ready()
    const stored = vi.fn()
    card.addEventListener('story:answer-stored', ({detail}) => stored(detail))
    db.locked = true
    await press(answersIn(), '.leave')
    expect(stored).toHaveBeenCalledWith({id: story.id, stored: false})
    db.locked = false
    expect(words(card)).toContain(
      'Your choice could not be saved. The answer was not changed.'
    )
    expect(service.calls.some(call => call.method === 'PATCH')).toBe(false)
    expect(await sharedOutbox().stories(state().auth.claims.sub)).toEqual([])
  })

  it.each(['held', 'hidden'])(
    'waits for the old service to allow Leave out on a %s story',
    async visibility => {
      service.old = true
      story.visibility = visibility
      await press(answersIn(), '.leave')
      expect(words(card)).toContain(waiting)
      expect(story.takes[0].left_out).toBe(false)
      const uploader = sharedUploader(state().auth)
      expect(uploader.refused.size).toBe(0)
      story.visibility = 'undecided'
      uploader.wake()
      await settle(50)
      expect(story.takes[0].left_out).toBe(true)
    }
  )

  it.each(['held', 'hidden'])(
    'keeps a refused Put back out on a %s story',
    async visibility => {
      story.visibility = visibility
      story.takes[0].left_out = true
      card.story = structuredClone(story)
      await settle()
      await press(answersIn(), '.leave')
      expect(words(card)).toContain('The answer stayed out.')
      expect(story.takes[0].left_out).toBe(true)
      expect(sharedUploader(state().auth).refused.size).toBe(0)
      await press(find(card, 'grampsjs-story-actions'), '#share')
      expect(posts()).toHaveLength(1)
    }
  )

  it('keeps only Put back when both choices were made offline', async () => {
    const uploader = sharedUploader(state().auth)
    const {answer} = service
    service.answer = (...args) => {
      if (args[1] === 'PATCH') throw new TypeError('offline')
      return answer(...args)
    }
    await uploader.choose(
      {id: story.id},
      {patch: {left_out: {0: true, 1: true}}}
    )
    await uploader._running
    await uploader.choose({id: story.id}, {patch: {left_out: {0: false}}})
    await uploader._running
    service.answer = answer
    uploader.wake()
    await uploader._running
    expect(story.takes.map(take => take.left_out)).toEqual([false, true])
    expect(
      service.calls
        .filter(call => call.method === 'PATCH')
        .map(call => call.body)
    ).toEqual([{left_out: {1: true}}, {left_out: {0: false}}])
  })

  it.each([{saved_by_itself: true}, {recorder_chose: false}])(
    'asks before Share on another person’s interview %o',
    async fields => {
      Object.assign(story, fields, {recorder: {...story.recorder, you: false}})
      card.story = structuredClone(story)
      await settle()
      expect(
        words(card).includes(
          'Saved by itself. The recording may have been interrupted.'
        )
      ).toBe(Boolean(fields.saved_by_itself))
      const actions = find(card, 'grampsjs-story-actions')
      await press(actions, '#share')
      expect(words(actions)).toBe(`${warning} Share anyway Not now`)
      expect(find(actions, '[role="alert"]')).toBe(
        actions.renderRoot.activeElement
      )
      expect(posts()).toEqual([])
      await press(actions, '#no')
      expect(actions.renderRoot.activeElement).toBe(share())
      expect(posts()).toEqual([])
      await press(actions, '#share')
      await press(actions, '#yes')
      expect(posts().map(call => call.body)).toEqual([{confirmed: true}])
    }
  )

  it.each([true, false])(
    'shares without a prompt for the recorder or the old service %s',
    async own => {
      service.old = !own
      story.recorder.you = own
      if (own) story.recorder_chose = false
      card.story = structuredClone(story)
      await settle()
      await press(find(card, 'grampsjs-story-actions'), '#share')
      expect(posts().map(call => call.body)).toEqual([{}])
      expect(story.visibility).toBe('shared')
    }
  )

  it('asks the recorder about a marked interview even after a choice', async () => {
    Object.assign(story, {saved_by_itself: true, recorder_chose: true})
    card.story = structuredClone(story)
    await settle()
    const actions = find(card, 'grampsjs-story-actions')
    await press(actions, '#share')
    expect(words(actions)).toBe(`${recorderWarning} Share anyway Not now`)
    expect(posts()).toEqual([])
    await press(actions, '#yes')
    expect(posts().map(call => call.body)).toEqual([{confirmed: true}])
    expect(story.saved_by_itself).toBe(true)
  })

  it('ends a stored Share at the 409 and restores the question after reload', async () => {
    story.recorder.you = false
    story.recorder_chose = false
    card.story = structuredClone(story)
    await settle()
    const {auth} = state()
    await sharedUploader(auth).choose({id: story.id}, {action: 'share'})
    await settle()
    expect(words(find(card, 'grampsjs-story-actions'))).toContain(warning)
    const [row] = await sharedOutbox().stories(auth.claims.sub)
    expect(row.action).toBeNull()
    expect(row.askShare).toBe(true)
    expect(row.patch).toBeNull()
    expect(await waitingStories(sharedOutbox(), auth.claims.sub)).toEqual([])
    expect(await unfinishedStories(sharedOutbox(), auth.claims.sub)).toEqual([])
    card.remove()
    const again = new Uploader(auth, {
      outbox: new Outbox(sharedOutbox()._factory),
    })
    again.wake()
    await again._running
    card = await mount('grampsjs-story-card', {story: structuredClone(story)})
    const actions = find(card, 'grampsjs-story-actions')
    expect(words(actions)).toContain(warning)
    expect(words(card)).not.toContain(waiting)
    expect(posts().map(call => call.body)).toEqual([{}])
    await press(actions, '#yes')
    expect(posts().map(call => call.body)).toEqual([{}, {confirmed: true}])
  })

  it.each([
    ['Not now', {}],
    ['Share is no longer possible', {can: ['edit']}],
    ['the recorder finished', {saved_by_itself: false}],
  ])('drops a stored question after %s', async (reason, fields) => {
    story.saved_by_itself = true
    const uploader = sharedUploader(state().auth)
    await uploader.choose({id: story.id}, {action: 'share'})
    await settle()
    const actions = find(card, 'grampsjs-story-actions')
    expect(words(actions)).toContain(recorderWarning)
    if (reason === 'Not now') await press(actions, '#no')
    card.remove()
    Object.assign(story, fields)
    card = await mount('grampsjs-story-card', {story: structuredClone(story)})
    expect(words(find(card, 'grampsjs-story-actions'))).not.toContain(
      recorderWarning
    )
    expect(words(card)).not.toContain(waiting)
    expect(await uploader.choiceFor(story.id)).toBeUndefined()
    expect(posts()).toHaveLength(1)
  })

  it('asks on the finish page after a Share lost the race with the service', async () => {
    service.ask = true
    story.recorder.you = false
    const finish = await mount('grampsjs-story-finish', {
      storyId: story.id,
      storyKey: 'finished-on-this-phone',
    })
    const actions = find(finish, 'grampsjs-story-actions')
    await press(actions, '#share')
    expect(words(actions)).toContain(warning)
    expect(finish._choice).toBe('')
    expect(
      await sharedUploader(finish.appState.auth).choiceFor(story.id)
    ).toMatchObject({
      key: `${finish.appState.auth.claims.sub}:${story.id}`,
      askShare: true,
    })
    expect(posts().map(call => call.body)).toEqual([{}])
    await press(actions, '#no')
    expect(posts()).toHaveLength(1)
    expect(actions.renderRoot.activeElement).toBe(find(actions, '#share'))
    expect(
      await sharedUploader(state().auth).choiceFor(story.id)
    ).toBeUndefined()
  })

  it('changes no answer while Share is on its way', async () => {
    const {answer} = service
    let go
    service.answer = (path, method, body) =>
      path.endsWith('/share')
        ? new Promise(resolve => {
            go = () => resolve(answer(path, method, body))
          })
        : answer(path, method, body)
    share().click()
    await settle()
    expect(find(answersIn(), '.leave').disabled).toBe(true)
    go()
    await settle()
    expect(story.visibility).toBe('shared')
    expect(find(answersIn(), '.leave').disabled).toBe(false)
  })
})

describe('the person who is interviewed', () => {
  beforeEach(() => {
    features = {interview: true}
  })
  const subjects = finish => {
    const credits = find(finish, 'grampsjs-story-credits')
    return find(credits, '.about')
  }
  const chosen = finish =>
    all(subjects(finish), '.faces [aria-pressed=true]').map(one =>
      one.textContent.trim()
    )
  const tap = async (finish, name) => {
    all(subjects(finish), '.faces button')
      .find(one => one.textContent.includes(name))
      .click()
    await settle()
  }

  it('is asked for beside a link to the privacy policy', async () => {
    const page = await open('?way=interview')
    const link = () => find(page, '#policy')
    expect(find(page, 'grampsjs-story-interviewee')).toBeTruthy()
    expect(link().getAttribute('href')).toBe('/privacy')
    expect(link().getAttribute('target')).toBe('_blank')
    await page._interview({handle: 'p2', name: 'Tilda Finch'})
    await settle()
    expect(all(page, '#policy').length).toBe(1)
    expect(link().getAttribute('target')).toBe('_blank')
    expect(words(page)).not.toMatch(/admins|Please tell/)
    await press(page, '.record')
    expect(link()).toBe(null)
  })

  it('is not the one who asked, also from an address', async () => {
    const page = await open('?way=interview')
    await press(find(page, 'grampsjs-story-interviewee'), '#later')
    await press(page, '.record')
    speak(5)
    await finishOf(page)
    page.remove()
    const [story] = service.stories
    const finish = await mount('grampsjs-story-finish', {storyId: story.id})
    await settle(60)
    expect(find(finish, 'grampsjs-story-credits')._teller).toBeFalsy()
    expect(story.storyteller).toBeFalsy()
    expect(words(finish)).not.toContain('Answered by')
  })

  it('stands under who it is about, beside the person of the page', async () => {
    const page = await setUp('?way=interview&from=person:p1')
    await press(page, '.record')
    speak(5)
    const {finish} = await finishOf(page)
    expect(chosen(finish).sort()).toEqual(['Hale Finch', 'Tilda Finch'])
    const [story] = service.stories
    expect(story.subjects.map(one => one.person).sort()).toEqual(['p1', 'p2'])
    expect(story.storyteller.person).toBe('p2')
    // Taken off, they stay off.
    await tap(finish, 'Tilda')
    await settle(60)
    expect(story.subjects.map(one => one.person)).toEqual(['p1'])
    expect(chosen(finish)).toEqual(['Hale Finch'])
    page.remove()
    const again = await mount('grampsjs-story-finish', {storyId: story.id})
    await settle(60)
    expect(chosen(again)).toEqual(['Hale Finch'])
    expect(story.subjects.map(one => one.person)).toEqual(['p1'])
  })

  it('stays off after a reload before anything was sent', async () => {
    let page = await setUp()
    const {answer} = service
    service.answer = () => {
      throw new TypeError('offline')
    }
    await press(page, '.record')
    speak(5)
    const {finish} = await finishOf(page)
    expect(chosen(finish)).toEqual(['Tilda Finch'])
    await tap(finish, 'Tilda')
    page.remove()
    page = await open()
    await press(page, '.finish')
    const next = find(page, 'grampsjs-story-finish')
    expect(chosen(next)).toEqual([])
    service.answer = answer
    page._uploader.wake()
    await settle(60)
    expect(service.stories[0].subjects).toEqual([])
    expect(service.stories[0].storyteller.person).toBe('p2')
  })

  it('can have a name that the tree does not know', async () => {
    const page = await open('?way=interview')
    await page._interview({handle: null, name: 'Olive Reed'})
    await press(page, '.record')
    speak(5)
    const {finish} = await finishOf(page)
    expect(chosen(finish)).toEqual([])
    const [story] = service.stories
    expect(story.storyteller).toEqual({person: null, name: 'Olive Reed'})
    // Named after all, the person joins, and leaves with another choice.
    const credits = find(finish, 'grampsjs-story-credits')
    const tell = async people => {
      find(credits, '.teller').dispatchEvent(
        new CustomEvent('story-people:changed', {detail: {people}})
      )
      await settle(60)
    }
    await tell([{handle: 'p2', name: 'Tilda Finch'}])
    expect(story.subjects.map(one => one.person)).toEqual(['p2'])
    await tell([{handle: null, name: 'Olive Reed'}])
    expect(story.subjects).toEqual([])
  })
})

describe('both ways on the Stories page', () => {
  it('keep the person', async () => {
    features = {interview: true}
    const button = await mount('grampsjs-record-button', {
      ways: true,
      from: 'person:p1',
    })
    expect(all(button, 'a').map(link => link.getAttribute('href'))).toEqual([
      '/record?from=person%3Ap1',
      '/record?way=interview&from=person%3Ap1',
    ])
  })
})

describe('the questions', () => {
  it('are short, and each is there once in its groups', () => {
    const texts = [
      ...questionGroups.flatMap(({questions}) => questions),
      ...harderQuestions,
    ]
    expect(new Set(texts).size).toBe(texts.length)
    expect(texts.length).toBeGreaterThanOrEqual(40)
    for (const text of [...texts, ...mixedQuestions]) {
      expect(text.length).toBeLessThan(75)
      expect(text.endsWith('?')).toBe(true)
    }
  })

  it('need no name', () => {
    for (const type of ['person', 'place', 'photo', 'document', 'story'])
      expect(questionsAbout(type, '', translate).join()).not.toContain('%s')
    expect(questionsAbout('event', 'Hale', translate)).toEqual([])
    expect(questionsAbout('constructor', 'Hale', translate)).toEqual([])
  })

  it('use only a name that the page shows', () => {
    const found = name => ({
      only: true,
      title: name,
      people: [{handle: 'p1', name}],
    })
    const spark = {type: 'person', handle: 'p1'}
    expect(nameFor(spark, null, 'p9')).toBe('')
    expect(nameFor(spark, found('Hale Finch'), 'p9')).toBe('Hale Finch')
    expect(nameFor(spark, found('Hale Finch'), 'p1')).toBe('')
    expect(nameFor(spark, found('… …'), 'p9')).toBe('')
    expect(nameFor({type: 'document'}, found('Deed'), 'p9')).toBe('')
  })

  it('hold nothing that the service refuses', () => {
    expect(cleanQuestion(' a\u00a0\n b\u202e ')).toBe('a b')
    expect(cleanQuestion('👨‍👩‍👧')).toBe(null)
    expect(cleanQuestion('x'.repeat(999))).toHaveLength(240)
  })

  it('come in the order of the taps, then others', () => {
    expect(nextQuestion(['b'], ['a', 'b'], [])).toBe('b')
    expect(nextQuestion(['b'], ['a', 'b'], ['b'])).toBe('a')
    expect(nextQuestion(['b'], ['a'], ['a', 'b'])).toBe(null)
  })
})

describe('small helpers', () => {
  it('group takes without counting empty ones', () => {
    const takes = [
      {take: 'a', question_index: 0, parts: 0},
      {take: 'b', question_index: 1, parts: 1, duration_ms: 5},
    ]
    expect(answersOf({takes}).map(({index}) => index)).toEqual([1])
    expect(startersOf({mode: 'interview', takes})).toEqual([])
  })

  it('plan a story of its own for each way', async () => {
    const outbox = sharedOutbox()
    const story = await planStory(outbox, 'a', null, null)
    const asked = await planStory(outbox, 'a', null, null, 'interview')
    expect(asked.key).not.toBe(story.key)
    expect((await planStory(outbox, 'a', null, null)).key).toBe(story.key)
  })
})

describe('a site update that wants to load the page again', () => {
  let reload
  let worker

  const update = async () => {
    worker.dispatchEvent(new Event('controllerchange'))
    await settle()
  }
  const record = async () => {
    const page = await open()
    await press(page, '.record')
    speak(5)
    return page
  }

  beforeEach(async () => {
    features = {starters: true, interview: true}
    reload = vi.fn()
    worker = Object.assign(new EventTarget(), {
      controller: {},
      getRegistration: async () => undefined,
    })
    navigator.serviceWorker = worker
    await import('../../src/components/GrampsjsUpdateAvailable.js')
    document.body.append(document.createElement('grampsjs-update-available'))
    await settle()
    const {location} = window
    vi.spyOn(window, 'location', 'get').mockImplementation(() => ({
      ...{pathname: location.pathname, search: location.search},
      ...{href: location.href, origin: location.origin, reload},
    }))
  })

  it('does so at once away from the record page', async () => {
    await update()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does so at once on the record page while nothing is recorded', async () => {
    await open()
    await update()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits for the recording and its page, and then does so once', async () => {
    const page = await record()
    await update()
    await update()
    const {finish} = await finishOf(page)
    expect(reload).not.toHaveBeenCalled()
    finish.dispatchEvent(new CustomEvent('story-finish:another'))
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    await update()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits while a recording is interrupted, until the person leaves', async () => {
    const page = await record()
    await page._recorder.interrupt('call')
    await update()
    expect(reload).not.toHaveBeenCalled()
    page.active = false
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stores the last seconds first when the person leaves', async () => {
    const page = await record()
    await update()
    const recorder = page._recorder
    let before
    reload.mockImplementation(() => {
      before = recorder.state
    })
    page.active = false
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(before).toBe('interrupted')
    const {recordedMs} = await sharedOutbox().summary(recorder.key)
    expect(recordedMs).toBe(5000)
  })

  const app = () => {
    const shown = []
    const element = document.createElement('grampsjs-snackbar')
    element.appState = state()
    document.body.append(element)
    const self = {
      _: translate,
      shadowRoot: {getElementById: () => element},
      _showMessage: GrampsJs.prototype._showMessage,
    }
    vi.spyOn(element, 'show').mockImplementation(({message}) =>
      shown.push(message)
    )
    const target = {applyUpdate: vi.fn()}
    const arrive = () =>
      GrampsJs.prototype._handleUpdateAvailable.call(self, {target})
    return {shown, arrive, self}
  }
  const news = 'A new version of the app is available.'
  const height = () =>
    document.documentElement.style.getPropertyValue('--recording-bar-height')

  it('says so at once while nothing is recorded', () => {
    const {shown, arrive} = app()
    arrive()
    expect(shown).toEqual([news])
  })

  it.each([
    ['is left', page => (page.active = false)],
    ['is removed', page => page.remove()],
    ['has nobody signed in', page => (page.appState = {auth: {claims: {}}})],
    [
      'recorded nothing because of an error',
      page => {
        page._recorder._pastMs = 0
        page._recorder._take.ms = 0
        page._recorder._change({state: 'ready', problem: 'silent'})
      },
    ],
    [
      'goes on to another story',
      async page => {
        const {finish} = await finishOf(page)
        finish.dispatchEvent(new CustomEvent('story-finish:another'))
      },
    ],
  ])('says so once, after the page %s', async (_, end) => {
    const {shown, arrive, self} = app()
    const page = await record()
    expect(height()).toBe('0px')
    arrive()
    await settle()
    expect(shown).toEqual([])
    // Anything else is said at once, above the bar.
    self._showMessage('No connection')
    expect(shown).toEqual(['No connection'])
    await end(page)
    await settle()
    expect(shown).toEqual(['No connection', news])
    expect(height()).toBe('')
  })

  it('waits also when it comes while a recording starts', async () => {
    const {shown, arrive} = app()
    const {mediaDevices} = navigator
    const {getUserMedia} = mediaDevices
    let allow
    mediaDevices.getUserMedia = async asked => {
      await new Promise(resolve => {
        allow = resolve
      })
      return getUserMedia(asked)
    }
    const page = await open()
    find(page, '.record').click()
    // The service was not even asked for a story.
    arrive()
    expect(shown).toEqual([])
    await settle()
    expect(page._recorder.state).toBe('starting')
    arrive()
    expect(shown).toEqual([])
    allow()
    await settle()
    expect(page._recorder.state).toBe('recording')
    expect(shown).toEqual([])
    speak(5)
    page.active = false
    await settle()
    expect(new Set(shown)).toEqual(new Set([news]))
  })

  it('leaves the bar free when it was there before Record, and stays', async () => {
    const {arrive, self} = app()
    const element = self.shadowRoot.getElementById()
    element.show.mockRestore()
    arrive()
    await settle()
    const label = () => find(element, '[data-open] .label')?.textContent
    expect(label()).toBe(news)
    const page = await record()
    // Its place is above the bar now, see the next test.
    expect(height()).toBe('0px')
    page.active = false
    await settle()
    expect(height()).toBe('')
    expect(label()).toBe(news)
  })

  it('hides no trouble of the recording', async () => {
    const {shown, arrive} = app()
    const page = await record()
    arrive()
    page._waiting = true
    page._sums = {recordedMs: 5000, savedMs: 1000, waiting: 1}
    await settle()
    expect(find(page, '#saved').textContent).toContain('No connection')
    await page._recorder.interrupt('asleep')
    await settle()
    expect(find(page, '#stopped').textContent).toContain('Recording stopped.')
    expect(height()).toBe('')
    expect(shown).toEqual([])
  })

  it('leaves room for the bar under every short message', () => {
    const {styles} = customElements.get('grampsjs-snackbar')
    const places = styles.at(-1).cssText.match(/inset: auto [^;]+;/g)
    expect(places).toHaveLength(2)
    for (const place of places)
      expect(place).toContain('var(--recording-bar-height, 0px)')
  })

  it.each([
    ['is removed', page => page.remove()],
    [
      'has nobody signed in',
      page => {
        page.appState = {auth: {claims: {}}}
      },
    ],
  ])('holds nothing back once the page %s', async (_, end) => {
    const page = await record()
    await update()
    expect(reload).not.toHaveBeenCalled()
    end(page)
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
