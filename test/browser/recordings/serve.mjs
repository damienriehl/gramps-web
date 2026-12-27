// The site with a stand-in for the recordings service, all in memory. The
// people are invented, and nothing outside this computer is contacted.
//
//   npm run build && node test/browser/recordings/serve.mjs [port]
//
// Then open http://localhost:8790/sign-in?as=relative (or admin, visitor,
// aunt). `&to=/person/I1` goes to a page. Browsers lend the camera to
// localhost without HTTPS. For an Android phone or emulator:
//   adb reverse tcp:8790 tcp:8790     and open the same address there.
// While it runs:
//   curl localhost:8790/mock -d '{"off":true}'          the service is off
//   curl localhost:8790/mock -d '{"can_record":false}'  this phone is paused
//   curl localhost:8790/mock -d '{"down":true}'         it answers 502
//   curl localhost:8790/mock -d '{"held":true}'         an admin looks before Share counts
//   curl localhost:8790/mock -d '{"lose":2}'            the next two parts get lost
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../../../dist', import.meta.url))
const DAY = 86400000
const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}

// ---- The tree ----

const event = (type, date) => ({
  type,
  date,
  place: 'Larkmoor',
  place_name: 'Larkmoor',
  summary: type,
  citations: 0,
})
const life = (index, given, sex, born, died) => {
  const handle = `person-${index}`
  const events = [event('Birth', born), ...(died ? [event('Death', died)] : [])]
  return {
    handle,
    gramps_id: `I${index}`,
    gender: sex === 'F' ? 0 : 1,
    primary_name: {
      first_name: given,
      surname_list: [{surname: 'Finch', primary: true}],
    },
    media_list: [{ref: `face-${index}`, rect: []}],
    ...Object.fromEntries(
      'alternate_names event_ref_list family_list parent_family_list attribute_list address_list urls lds_ord_list person_ref_list citation_list note_list tag_list'
        .split(' ')
        .map(name => [name, []])
    ),
    private: false,
    change: 1700000000,
    backlinks: {},
    extended: {
      media: [
        {
          handle: `face-${index}`,
          gramps_id: `O${index}`,
          mime: 'image/svg+xml',
          checksum: `face-${index}`,
          desc: '',
          attribute_list: [],
        },
      ],
      events: [],
      families: [],
      parent_families: [],
      notes: [],
      citations: [],
      tags: [],
      backlinks: {},
      people: [],
    },
    profile: {
      handle,
      gramps_id: `I${index}`,
      sex,
      name_given: given,
      name_surname: 'Finch',
      name_display: `${given} Finch`,
      birth: events[0],
      death: events[1] ?? {},
      events,
      families: [],
      other_parent_families: [],
      primary_parent_family: {},
    },
  }
}
const people = [
  life(1, 'Orrin', 'M', '1901-02-03', '1975-04-05'),
  life(2, 'Edda', 'F', '1904-06-07', '1988-08-09'),
  life(3, 'Rowan', 'M', '1990-01-02'),
  life(4, 'Vera', 'F', '1961-03-04'),
  life(5, 'Tobin', 'M', '1962-05-06'),
]
const nameOf = handle =>
  people.find(one => one.handle === handle)?.profile.name_display

const face = handle => {
  const shade = ['#7d8794', '#a3abb5', '#5f6873'][handle.length % 3]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="450" height="450"><rect width="450" height="450" fill="${shade}"/><path d="M75 450C75 300 150 285 225 285S375 300 375 450Z" fill="#3f4650"/><circle cx="225" cy="185" r="85" fill="#ece7df"/></svg>`
}

const tale = (index, type, description, text, year) => ({
  handle: `event-${index}`,
  gramps_id: `E${index}`,
  type,
  description,
  place: '',
  date: {
    _class: 'Date',
    calendar: 0,
    modifier: 0,
    quality: 0,
    dateval: [0, 0, year, false],
    sortval: year * 365,
    text: '',
    year,
  },
  extended: {notes: [{text: {string: text}}]},
  profile: {date: `${year}-05-06`, participants: {people: [], families: []}},
})
const events = [
  tale(
    1,
    'Story',
    'The long ferry home',
    'Vera crossed the strait in a storm and arrived with the mail dry.',
    1979
  ),
  tale(
    2,
    'Shipwreck',
    'The wreck of the Larkmoor Lass',
    'The ship ran onto the bar at night. Everybody reached the beach.\n\nThe bell hangs in the school.',
    1911
  ),
  tale(3, 'Birth', '', '', 1901),
  tale(
    4,
    'Story',
    'Edda and the bread oven',
    'Edda baked on Saturdays, and the whole street knew by the smell. Children came with a coin and left with a roll, and nobody ever left without one.',
    1938
  ),
]

// ---- The accounts ----

const accounts = {
  visitor: {role: 0, permissions: ['EditOwnUser'], name: 'Wynn'},
  relative: {role: 1, person: 'person-3', name: 'Rowan Finch'},
  // The others are linked by invitation. Most who come through the family
  // link are like `relative`: family, but who exactly is not confirmed yet.
  aunt: {role: 1, person: 'person-4', name: 'Vera Finch', known: true},
  unlinked: {role: 1, name: 'Wren'},
  admin: {
    role: 4,
    person: 'person-5',
    known: true,
    name: 'Tobin Finch',
    permissions: ['EditOwnUser', 'ViewPrivate', 'EditObject', 'AddObject'],
  },
}
export const tokenFor = sub =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub,
      tree: 'synthetic-tree',
      exp: 9999999999,
      permissions: accounts[sub].permissions ?? ['EditOwnUser', 'ViewPrivate'],
    })
  ).toString('base64url')}.fixture`
const accountOf = request => {
  const token = request.headers.authorization?.replace('Bearer ', '')
  if (!token) return null
  const {sub} = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'))
  return {sub, ...accounts[sub]}
}

function gramps(path, url, me) {
  const found = people.find(({gramps_id: id, handle}) =>
    [url.searchParams.get('gramps_id'), path.split('/')[3]].some(key =>
      [id, handle].includes(key)
    )
  )
  if (path === '/api/token/refresh/') return {access_token: tokenFor(me.sub)}
  if (path === '/api/metadata/')
    return {
      gramps_webapi: {version: '3.27.0'},
      database: {schema: '21.0.0', actual_schema: '21', name: 'Finches'},
      locale: {language: 'en'},
      search: {},
      object_counts: {people: 5, families: 0, events: 0, media: 0},
      default_person: 'person-1',
    }
  if (path === '/api/users/-/')
    return {
      name: me.sub,
      full_name: me.name,
      role: me.role,
      person_handle: me.person ?? null,
    }
  if (path === '/api/people/')
    return url.searchParams.has('gramps_id') ? [found].filter(Boolean) : people
  if (/^\/api\/people\/[^/]+$/.test(path)) return found ?? null
  if (path === '/api/events/') {
    const wanted = url.searchParams.get('handles')?.split(',')
    return wanted
      ? events.filter(({handle}) => wanted.includes(handle))
      : events
  }
  if (path === '/api/search/') {
    const wanted = url.searchParams.get('query').replace(/\*/g, '')
    return people
      .filter(({profile}) =>
        profile.name_display.toLowerCase().includes(wanted.toLowerCase())
      )
      .map(object => ({object_type: 'person', handle: object.handle, object}))
  }
  if (path.endsWith('/me'))
    return {role: me.role, verified_link: true, introduction: null}
  if (path.endsWith('/me/identity'))
    return me.role
      ? {required: false, verified_link: true, confirmed: true, claim: null}
      : {required: false, verified_link: false, guest_claim: null}
  if (path.endsWith('/items')) return {items: []}
  return path.endsWith('/config') || path.endsWith('/config/') ? {} : []
}

// ---- The recordings service, after its contract ----

const FROM = {
  share: ['undecided', 'private', 'sent', 'held', 'hidden'],
  private: ['undecided', 'shared'],
  send: ['undecided'],
  hold: ['undecided', 'sent', 'shared', 'hidden'],
  hide: ['shared'],
}
const TO = {
  share: 'shared',
  private: 'private',
  send: 'sent',
  hold: 'held',
  hide: 'hidden',
}

class Refused extends Error {
  constructor(status, error, message) {
    super(message)
    Object.assign(this, {status, error})
  }
}

// A quiet tone as a WAV file, for the story that is there from the start
function tone(seconds) {
  const rate = 8000
  const bytes = Buffer.alloc(44 + rate * seconds * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(rate * seconds * 2, 40)
  for (let at = 0; at < rate * seconds; at += 1)
    bytes.writeInt16LE(Math.sin((at / rate) * 1800) * 2500, 44 + at * 2)
  return bytes
}

export function createService({partMs = 4000} = {}) {
  const stories = new Map()
  const bucket = new Map()
  const outcomes = []
  const calls = []
  const settings = {off: false, down: false, can_record: true}
  let serial = 0
  const next = kind => {
    serial += 1
    return `${kind}${serial}`
  }

  const isMine = (me, story) => me.sub === story.recorder.user_id
  const isTeller = (me, story) =>
    Boolean(me.known) && me.person === story.storyteller?.person
  const own = (me, story) => isMine(me, story) || isTeller(me, story)
  const reads = (me, story) => {
    if (story.state === 'recording') return isMine(me, story)
    if (story.state === 'deleted') return me.role > 2
    return (
      me.role > 2 ||
      own(me, story) ||
      (me.role > 0 && story.visibility === 'shared')
    )
  }
  const rules = {
    share: (me, story) =>
      me.role > 2
        ? story.visibility !== 'private' || own(me, story)
        : me.role > 0 &&
          own(me, story) &&
          ['undecided', 'private'].includes(story.visibility),
    private: own,
    send: (me, story) => me.role === 0 && isMine(me, story),
    hold: me => me.role > 2,
    hide: (me, story) =>
      Boolean(me.person) &&
      [story.storyteller, ...story.subjects].some(
        one => one?.person === me.person
      ),
    delete: (me, story) => me.role > 2 || own(me, story),
    restore: me => me.role > 2,
    erase: me => me.role > 2,
    edit: (me, story) => me.role > 2 || own(me, story),
  }
  const possible = (story, action) => {
    if (FROM[action])
      return story.state === 'saved' && FROM[action].includes(story.visibility)
    if (['restore', 'erase'].includes(action)) return story.state === 'deleted'
    return story.state === 'saved'
  }
  const can = (me, story) =>
    Object.keys(rules).filter(
      action => possible(story, action) && rules[action](me, story)
    )
  const view = (me, story) => ({
    ...story,
    takes: story.takes.map(({parts, ...take}) => ({
      ...take,
      parts: parts.length,
    })),
    hides: me.role > 2 ? story.hides : undefined,
    recorder: {
      person: story.recorder.person,
      name: story.recorder.name,
      you: isMine(me, story),
    },
    duration_ms: story.takes.reduce((sum, {duration_ms: ms}) => sum + ms, 0),
    can: can(me, story),
  })
  const find = (me, id) => {
    const story = stories.get(id)
    if (!story || !reads(me, story))
      throw new Refused(404, 'not_found', 'We could not find that.')
    return story
  }
  const named = ({person, name}) => ({
    person: person ?? null,
    name: person ? nameOf(person) : name,
  })
  const newStory = (me, body) => {
    const story = {
      id: next('story-'),
      state: 'recording',
      visibility: 'undecided',
      mode: 'story',
      recorder: {user_id: me.sub, person: me.person ?? null, name: me.name},
      storyteller: null,
      subjects: [],
      spark: body.spark ?? null,
      takes: [],
      transcript: null,
      created_at: new Date().toISOString(),
    }
    stories.set(story.id, story)
    return story
  }
  const newTake = (story, {kind, mime, camera}) => {
    const take = {
      take: next('take-'),
      kind,
      mime,
      camera,
      question_index: null,
      question_text: null,
      left_out: false,
      duration_ms: null,
      processed: false,
      parts: [],
    }
    story.takes.push(take)
    return take
  }

  // One story that somebody else has shared already
  const first = newStory(
    {sub: 'aunt', ...accounts.aunt},
    {spark: {type: 'person', handle: 'person-1', title: 'Orrin Finch'}}
  )
  Object.assign(first, {
    state: 'saved',
    visibility: 'shared',
    storyteller: named({person: 'person-4'}),
    subjects: [{person: 'person-1'}, {person: 'person-3'}].map(named),
    created_at: new Date(Date.now() - 9 * DAY).toISOString(),
  })
  const song = newTake(first, {
    kind: 'audio',
    mime: 'audio/wav',
    camera: 'none',
  })
  song.duration_ms = 12000
  bucket.set('tone', {data: tone(12), size: 0})
  song.parts.push({seq: 0, key: 'tone', stored: true})

  function act(me, story, action) {
    if (!possible(story, action))
      throw new Refused(
        409,
        'conflict',
        'This story has changed. Open it again to see what you can do.'
      )
    if (!rules[action](me, story))
      throw new Refused(403, 'forbidden', 'You cannot do that with this story.')
    if (TO[action]) story.visibility = TO[action]
    if (action === 'share' && settings.held) story.visibility = 'held'
    if (action === 'hide')
      story.hides = [
        {
          at: new Date().toISOString(),
          hidden_as: 'subject',
          person: me.person,
          name: me.name,
          person_confirmed: Boolean(me.known),
        },
      ]
    if (action === 'delete') {
      story.state = 'deleted'
      story.purge_at = new Date(Date.now() + 30 * DAY).toISOString()
    }
    if (action === 'restore') {
      story.state = 'saved'
      story.purge_at = null
      if (story.visibility === 'shared') story.visibility = 'undecided'
    }
    if (action === 'erase') {
      story.state = 'erased'
      story.takes = []
    }
  }

  function answer(me, method, path, query, body, origin) {
    if (path === '/config') {
      if (settings.off) return {enabled: false}
      return {
        enabled: true,
        features: {},
        part_ms: partMs,
        max_part_bytes: 16 * 1024 * 1024,
        visitor: {max_ms: 600000, max_per_day: 3},
        first_notice: ![...stories.values()].some(
          story => isMine(me, story) && story.state === 'saved'
        ),
        starters_credit: false,
        can_record: settings.can_record,
      }
    }
    if (path === '/outcome') {
      outcomes.push(body)
      return {}
    }
    if (path === '/storytellers')
      return {
        people: [
          {person: me.person ?? null, name: me.name, relation: 'self'},
          ...['person-4', 'person-5']
            .filter(one => one !== me.person && me.role)
            .map(one => ({person: one, name: nameOf(one), relation: 'close'})),
        ],
      }
    if (path === '/usage')
      return {
        hours: 1.25,
        bytes: 734003200,
        monthly_cost_usd: 0,
        backup: {warning: null},
      }
    if (path === '/stories' && method === 'POST') {
      if (settings.full)
        throw new Refused(
          429,
          'daily_limit',
          'That is enough for one day. Please come back tomorrow.'
        )
      return {id: newStory(me, body).id}
    }
    if (path === '/stories') {
      const person = query.get('person')
      const list = [...stories.values()].filter(story => {
        if (story.state === 'erased' || !reads(me, story)) return false
        if (query.get('mine') && !isMine(me, story)) return false
        if (query.get('queue'))
          return (
            story.state === 'deleted' ||
            (story.state === 'saved' &&
              ['undecided', 'sent', 'held', 'hidden'].includes(
                story.visibility
              ))
          )
        if (story.state === 'deleted') return false
        return (
          !person ||
          story.storyteller?.person === person ||
          story.subjects.some(one => one.person === person)
        )
      })
      return {
        stories: list.reverse().map(story => view(me, story)),
        more: false,
      }
    }

    const [, , id, step, takeId, sub, seq, done] = path.split('/')
    const story = find(me, id)
    if (!step && method === 'GET') return view(me, story)
    if (!step) {
      if (body.storyteller) story.storyteller = named(body.storyteller)
      if (body.subjects) story.subjects = body.subjects.map(named)
      return view(me, story)
    }
    if (step === 'media') {
      const take = story.takes.find(one => one.take === query.get('take'))
      return {
        take: take.take,
        mime: take.mime,
        // The file that the home computer made of it
        processed: take.converted && `${origin}/bucket/${take.converted}`,
        parts: take.parts
          .filter(({stored}) => stored)
          .sort((a, b) => a.seq - b.seq)
          .map(({key}) => `${origin}/bucket/${key}`),
        missing: [],
      }
    }
    if (step === 'finish') {
      if (!story.takes.some(({parts}) => parts.some(({stored}) => stored)))
        throw new Refused(409, 'nothing_saved', 'Nothing has been saved yet.')
      if (story.state === 'recording') story.state = 'saved'
      return view(me, story)
    }
    if (step !== 'takes') {
      act(me, story, step)
      return reads(me, story)
        ? view(me, story)
        : {id, state: story.state, visibility: story.visibility, can: []}
    }
    if (!takeId) return {take: newTake(story, body).take}
    const take = story.takes.find(one => one.take === takeId)
    if (sub === 'end') {
      take.duration_ms = body.duration_ms
      take.expected_parts = body.parts
      return {ok: true, missing: []}
    }
    if (done) {
      const part = take.parts.find(one => one.seq === Number(seq))
      if (bucket.get(part.key)?.data?.length !== part.bytes)
        throw new Refused(409, 'not_uploaded', 'Send it again.')
      part.stored = true
      return {ok: true, saved: {parts: take.parts.length}}
    }
    if (take.parts.some(one => one.seq === body.seq && one.stored))
      return {done: true, url: null, headers: {}}
    const key = next('part-')
    take.parts = take.parts.filter(one => one.seq !== body.seq)
    take.parts.push({seq: body.seq, bytes: body.bytes, key, stored: false})
    bucket.set(key, {})
    return {
      url: `${origin}/bucket/${key}`,
      headers: {'Content-Type': take.mime.split(';')[0]},
    }
  }

  return {stories, bucket, outcomes, calls, settings, answer}
}

// ---- The server ----

const readBody = async request => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks)
}

export async function startSite({port = 0, host = '127.0.0.1', partMs} = {}) {
  const service = createService({partMs})
  const {settings, bucket, calls} = service

  async function handle(request, response) {
    const url = new URL(request.url, `http://${request.headers.host}`)
    const {pathname} = url
    const send = (status, json) => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Total-Count': json?.length ?? 1,
      })
      response.end(JSON.stringify(json))
    }
    if (settings.dead && /^\/(recordings|bucket)\//.test(pathname))
      return send(503, {})
    if (pathname === '/mock') {
      Object.assign(settings, JSON.parse((await readBody(request)) || '{}'))
      return send(200, settings)
    }
    if (pathname === '/sign-in') {
      const token = tokenFor(url.searchParams.get('as') ?? 'relative')
      const session = JSON.stringify({
        id: token.slice(8, 60),
        accessToken: token,
        refreshToken: token,
      })
      response.setHeader('Content-Type', 'text/html')
      return response.end(
        `<script>localStorage.clear();localStorage.setItem('grampsjs_auth_session',${JSON.stringify(
          session
        )});location.replace(${JSON.stringify(
          url.searchParams.get('to') ?? '/'
        ).replace(/</g, '\\u003c')})</script>`
      )
    }
    if (pathname.startsWith('/bucket/')) {
      const row = bucket.get(pathname.slice(8))
      if (request.method === 'PUT' && row) {
        const data = await readBody(request)
        // A part that got lost although the bucket said yes
        if (settings.lose > 0) settings.lose -= 1
        else row.data = data
        return response.end()
      }
      if (row?.data) return response.end(row.data)
      return send(404, {})
    }
    if (pathname.startsWith('/recordings/api')) {
      const path = pathname.slice('/recordings/api'.length)
      const text = await readBody(request)
      calls.push(`${request.method} ${path}`)
      if (settings.down) return send(502, {})
      const me = accountOf(request)
      if (!me) return send(401, {error: 'unauthorized', message: 'Sign in.'})
      try {
        const body = text.length ? JSON.parse(text) : {}
        return send(
          200,
          service.answer(
            me,
            request.method,
            path,
            url.searchParams,
            body,
            url.origin
          )
        )
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        const {status, message} = error
        return send(status, {error: error.error, message})
      }
    }
    if (/^\/(companion\/)?api\//.test(pathname)) {
      if (/^\/api\/media\/[^/]+\/(thumbnail|cropped|file)/.test(pathname)) {
        response.setHeader('Content-Type', 'image/svg+xml')
        return response.end(face(pathname.split('/')[3]))
      }
      await readBody(request)
      if (pathname === '/api/oidc/config/') return send(200, {enabled: false})
      const me = accountOf(request)
      if (!me) return send(401, {})
      // like the real one, which knows no language without a name
      if (url.searchParams.get('locale') === '') return send(422, {})
      const found = gramps(pathname, url, me)
      return found ? send(200, found) : send(404, {})
    }
    const file = extname(pathname) ? resolve(join(root, pathname)) : ''
    const content =
      file.startsWith(root) && (await readFile(file).catch(() => null))
    response.setHeader(
      'Content-Type',
      content ? types[extname(file)] ?? 'application/octet-stream' : 'text/html'
    )
    return response.end(content || (await readFile(join(root, 'index.html'))))
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(error => {
      process.stderr.write(`${error.stack}\n`)
      response.writeHead(500)
      response.end('{}')
    })
  })
  await new Promise(_resolve => {
    server.listen(port, host, _resolve)
  })
  return {
    ...service,
    origin: `http://localhost:${server.address().port}`,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {origin} = await startSite({port: Number(process.argv[2] ?? 8790)})
  process.stdout.write(`${origin}/sign-in?as=relative\n`)
}
