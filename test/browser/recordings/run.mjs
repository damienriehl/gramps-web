// Records, loses the network, comes back, shares, hides, deletes and restores
// stories in a real browser, against serve.mjs. After `npm run build`:
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//     node test/browser/recordings/run.mjs <screenshot folder> [chromium|firefox|webkit] [phone|wide]
//
// Playwright's WebKit for Linux has neither a camera nor MediaRecorder. There,
// FAKE_TAKE=<a fragmented MP4 file> stands in for both, and everything else is
// WebKit's own: the page, IndexedDB, the uploads and the player.
/* eslint-disable no-await-in-loop, no-console */
import assert from 'node:assert/strict'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'

import {startSite, tokenFor} from './serve.mjs'

const [folder, engine = 'chromium', size = 'phone'] = process.argv.slice(2)
assert(folder, 'Name a folder for the screenshots.')
await mkdir(folder, {recursive: true})
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const viewport =
  size === 'phone' ? {width: 390, height: 844} : {width: 1440, height: 900}
const fakeTake =
  process.env.FAKE_TAKE &&
  (await readFile(process.env.FAKE_TAKE)).toString('base64')

const site = await startSite({partMs: 1000})
const browser = await playwright[engine].launch(
  {
    chromium: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
    firefox: {
      firefoxUserPrefs: {
        'media.navigator.streams.fake': true,
        'media.navigator.permission.disabled': true,
      },
    },
  }[engine] ?? {}
)

// A camera, a microphone and a recorder for a browser without them. The
// recorder hands out the pieces of a real MP4 file.
function standIn(base64) {
  const bytes = Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const cuts = []
  for (let at = 0; at < bytes.length; at += view.getUint32(at)) {
    const name = String.fromCharCode(...bytes.slice(at + 4, at + 8))
    if (name === 'moof') cuts.push(at)
  }
  cuts[0] = 0
  cuts.push(bytes.length)
  window.MediaRecorder = class {
    static isTypeSupported(type) {
      return /mp4/.test(type)
    }

    constructor(stream, {mimeType}) {
      Object.assign(this, {stream, mimeType, state: 'inactive', next: 0})
    }

    give() {
      if (this.next > cuts.length - 2) return
      const data = bytes.slice(cuts[this.next], cuts[this.next + 1])
      this.next += 1
      this.ondataavailable({data: new Blob([data], {type: this.mimeType})})
    }

    start(ms) {
      this.state = 'recording'
      this.timer = setInterval(() => this.give(), ms)
    }

    requestData() {}

    stop() {
      clearInterval(this.timer)
      this.state = 'inactive'
      setTimeout(() => {
        this.give()
        this.onstop?.()
      })
    }
  }
  MediaDevices.prototype.getUserMedia = async ({video}) => {
    const stream = new MediaStream()
    const sound = new AudioContext().createMediaStreamDestination()
    stream.addTrack(sound.stream.getAudioTracks()[0])
    if (video) {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const pen = canvas.getContext('2d')
      setInterval(() => {
        pen.fillStyle = `hsl(0 0% ${(Date.now() / 40) % 60}%)`
        pen.fillRect(0, 0, 640, 360)
      }, 100)
      stream.addTrack(canvas.captureStream(15).getVideoTracks()[0])
    }
    return stream
  }
}

async function visit(sub, {init, arg} = {}) {
  const context = await browser.newContext({
    baseURL: site.origin,
    viewport,
    serviceWorkers: 'block',
  })
  context.setDefaultTimeout(12000)
  await context.route(
    url => url.origin !== site.origin,
    route => route.fulfill({json: {version: 8, sources: {}, layers: []}})
  )
  if (sub) {
    const token = tokenFor(sub)
    await context.addInitScript(value => {
      localStorage.setItem(
        'grampsjs_auth_session',
        JSON.stringify({id: 'one', accessToken: value, refreshToken: value})
      )
    }, token)
  }
  if (fakeTake) await context.addInitScript(standIn, fakeTake)
  if (init) await context.addInitScript(init, arg)
  const page = await context.newPage()
  page.problems = []
  page.on('pageerror', error => page.problems.push(error.message))
  return {context, page}
}

// Playwright's WebKit cannot read its own Blobs while it plays offline, and its
// network process crashes and forgets IndexedDB when a server hangs up. There,
// the server answers 503 to everything instead.
async function cutLine(context, isCut) {
  if (engine === 'webkit') site.settings.dead = isCut
  else await context.setOffline(isCut)
}

let shots = 0
async function shoot(page, name) {
  await page.waitForTimeout(400)
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  )
  assert(extra <= 0, `${name} scrolls sideways by ${extra}px`)
  shots += 1
  await page.screenshot({
    path: join(folder, `${engine}-${size}-${name}.png`),
    fullPage: true,
  })
}

const has = (page, text) => page.getByText(text).first().waitFor()
const ms = async page =>
  page
    .locator('.time')
    .textContent()
    .then(text => {
      const [minutes, seconds] = text.trim().split(':').map(Number)
      return (minutes * 60 + seconds) * 1000
    })
const recordFor = async (page, seconds) => {
  await page.locator('.stop').waitFor()
  const from = await ms(page)
  while ((await ms(page)) < from + seconds * 1000)
    await page.waitForTimeout(200)
}
const newest = () => [...site.stories.values()].at(-1)
const stored = story =>
  story.takes.flatMap(({parts}) => parts).filter(part => part.stored).length
const until = async (what, test, limit = 15000) => {
  const end = Date.now() + limit
  while (!(await test())) {
    assert(Date.now() < end, `Waited in vain for ${what}`)
    await new Promise(resolve => {
      setTimeout(resolve, 100)
    })
  }
}
const start = async (page, path = '/record?from=person:person-1') => {
  await page.goto(path)
  await page.locator('.record').click()
  await page.locator('.stop').waitFor()
}
const stop = async page => {
  await page.locator('.stop').click()
  await page.locator('grampsjs-story-finish').waitFor()
}
// The card of one story, wherever it stands in the list
const cardOf = async (list, id) => {
  let at = -1
  await until(`the card of ${id}`, async () => {
    const ids = await list.evaluateAll(cards =>
      cards.map(({story}) => story?.id)
    )
    at = ids.indexOf(id)
    return at >= 0
  })
  return list.nth(at)
}
const act = (page, name) =>
  page.getByRole('button', {name, exact: true}).first().click()

const steps = {
  async 'the page of a person'() {
    const {context, page} = await visit('relative')
    await page.goto('/person/I1')
    await has(page, 'Told by Vera Finch')
    await shoot(page, 'person')
    await page.locator('grampsjs-story-player button').first().click()
    await until('the voice', () =>
      page
        .locator('grampsjs-story-player')
        .first()
        .evaluate(player => {
          const media = player.shadowRoot.querySelector('audio, video')
          return media?.currentTime > 0.5
        })
    )
    assert.deepEqual(page.problems, [])
    await context.close()
  },

  async 'a story that this device cannot play yet'() {
    const {context, page} = await visit('relative', {
      init: () => {
        const real = HTMLMediaElement.prototype.canPlayType
        HTMLMediaElement.prototype.canPlayType = function canPlayType(type) {
          return !window.newer && /wav/.test(type) ? '' : real.call(this, type)
        }
      },
    })
    const parts = []
    context.on('request', request => {
      if (request.url().includes('/bucket/')) parts.push(request.url())
    })
    const player = page.locator('grampsjs-story-player').first()
    const words = "This story isn't ready for this device yet."
    await page.goto('/person/I1')
    await player.locator('.play').click()
    await has(page, words)
    assert.deepEqual(parts, [], 'nothing is downloaded in vain')
    await shoot(page, 'not-ready')

    // Now the browser says yes, and the file is broken.
    await page.evaluate(() => {
      window.newer = true
    })
    const tone = site.bucket.get('tone')
    const {data} = tone
    tone.data = Buffer.alloc(9000, 7)
    await player.locator('.play').click()
    await page.waitForTimeout(500)
    await has(page, words)
    tone.data = data
    await player.locator('.play').click()
    await until('the voice', () =>
      player.evaluate(
        host => host.shadowRoot.querySelector('video').currentTime > 0.5
      )
    )
    assert.equal(await page.getByText(words).count(), 0)
    await context.close()
  },

  async 'record, lose the network, close the tab, go on, share'() {
    const {context, page} = await visit('relative')
    await page.goto('/record?from=person:person-1')
    await has(page, 'About Orrin Finch')
    await page.locator('#first-time').waitFor()
    await shoot(page, 'ready')
    const [policy] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#first-time a').click(),
    ])
    await has(policy, 'Privacy on our family site')
    await policy.close()

    // By keyboard alone
    await page.locator('.record').focus()
    await page.keyboard.press('Enter')
    await page.locator('.stop').waitFor()
    await recordFor(page, 6)
    await until('the first part', () => stored(newest()) > 0)
    await has(page, /Saved so far: \d+ seconds?/)
    await shoot(page, 'recording')

    await cutLine(context, true)
    const before = stored(newest())
    await recordFor(page, 7)
    await has(
      page,
      /[Tt]he rest is on this device, (still sending|and it's sent when)/
    )
    assert(stored(newest()) <= before + 1)
    await shoot(page, 'recording-offline')
    await cutLine(context, false)
    await until('the rest', () => stored(newest()) > before + 1, 40000)

    // The tab goes away without a word.
    await cutLine(context, true)
    await recordFor(page, 6)
    await page.close({runBeforeUnload: false})
    await cutLine(context, false)
    const again = await context.newPage()
    await again.goto('/record')
    await has(again, 'Your story about Orrin Finch stopped partway.')
    await shoot(again, 'stopped-partway')
    await again.locator('.go-on').click()
    await again.locator('.stop').waitFor()
    assert((await ms(again)) >= 10000, 'goes on from where it was')
    await recordFor(again, 6)
    await stop(again)
    await again
      .locator('grampsjs-story-actions')
      .getByRole('button', {name: 'Share'})
      .waitFor()
    const story = newest()
    assert.equal(story.state, 'saved')
    assert.equal(story.visibility, 'undecided', 'nothing is shared by itself')
    assert.equal(story.takes.length, 2)
    for (const take of story.takes) {
      assert.equal(stored({takes: [take]}), take.expected_parts)
      assert.deepEqual(
        take.parts.map(({seq}) => seq).sort((a, b) => a - b),
        take.parts.map((_part, index) => index)
      )
    }
    await until('the names', () => story.storyteller?.person === 'person-3')
    assert.equal(story.subjects[0].person, 'person-1')
    await shoot(again, 'finish')
    for (const [index, take] of story.takes.entries()) {
      const bytes = take.parts.map(({key}) => site.bucket.get(key).data)
      const kind = take.mime.includes('mp4') ? 'mp4' : 'webm'
      await writeFile(
        join(folder, `${engine}-${size}-take-${index}.${kind}`),
        Buffer.concat(bytes)
      )
    }

    // Listen, over the seam between the two takes
    const player = again.locator('grampsjs-story-player')
    await player.locator('button').first().click()
    await until('the picture', () =>
      player.evaluate(host => {
        const media = host.shadowRoot.querySelector('audio, video')
        return media?.currentTime > 0.5 && !media.paused
      })
    )
    const seam = story.takes[0].duration_ms
    const range = player.locator('input[type=range]')
    await range.evaluate((slider, value) => {
      slider.value = value
      slider.dispatchEvent(new Event('input', {bubbles: true}))
      slider.dispatchEvent(new Event('change', {bubbles: true}))
    }, (seam - 1500) / (await range.evaluate(slider => (Number(slider.max) > 1000 ? 1 : 1000))))
    await until('the second take', () =>
      range.evaluate(
        (slider, value) =>
          Number(slider.value) * (Number(slider.max) > 1000 ? 1 : 1000) > value,
        seam + 800
      )
    )

    await act(again, 'Share')
    await has(again, 'Your family can hear this story now.')
    assert.equal(story.visibility, 'shared')
    await shoot(again, 'shared')
    assert.deepEqual([...page.problems], [])
    await context.close()

    const aunt = await visit('aunt')
    await aunt.page.goto('/person/I1')
    await has(aunt.page, 'Told by Rowan Finch')
    await aunt.context.close()
  },

  async 'somebody else signs in on the same device'() {
    const {context, page} = await visit()
    const asked = []
    context.on('request', request => {
      const {authorization = ''} = request.headers()
      const {pathname, search} = new URL(request.url())
      if (/^\/(recordings|bucket)\//.test(pathname))
        asked.push({path: pathname, search, authorization})
    })
    const token = sub => `Bearer ${tokenFor(sub)}`
    await page.goto('/sign-in?as=relative&to=/record?from=person:person-1')
    await page.locator('.record').click()
    await recordFor(page, 6)
    const story = newest()
    await until('the first part', () => stored(story) > 0)
    site.settings.dead = true
    await recordFor(page, 6)

    // In another tab, while the first one still sends
    const other = await context.newPage()
    await other.goto('/sign-in?as=aunt&to=/privacy')
    await has(other, 'Privacy on our family site')
    const before = stored(story)
    asked.length = 0
    site.settings.dead = false
    await other.goto('/record')
    await other.locator('.record').waitFor()
    await other.waitForTimeout(4000)
    assert.equal(stored(story), before, 'nothing more goes out')
    assert.deepEqual(
      asked.filter(({authorization}) => authorization === token('relative')),
      []
    )
    assert.deepEqual(
      asked.filter(({path}) => /takes|parts|bucket/.test(path)),
      []
    )
    assert.equal(await other.getByText('stopped partway').count(), 0)
    await shoot(other, 'other-account')

    await page.close({runBeforeUnload: false})
    await other.goto('/sign-in?as=relative&to=/record')
    await has(other, 'Your story about Orrin Finch stopped partway.')
    await until(
      'the rest',
      () =>
        stored(story) > before && stored(story) === story.takes[0].parts.length
    )
    for (const {path, search, authorization} of asked) {
      assert(!search.includes(tokenFor('relative')))
      if (path.startsWith('/bucket/')) assert.equal(authorization, '')
      else if (/takes|parts/.test(path))
        assert.equal(authorization, token('relative'))
    }
    assert(asked.some(({path}) => path.startsWith('/bucket/')))
    await context.close()
  },

  async 'share while there is no network'() {
    const {context, page} = await visit('relative')
    await start(page)
    await recordFor(page, 6)
    await until('the first part', () => stored(newest()) > 0)
    await cutLine(context, true)
    await stop(page)
    await has(
      page,
      "No connection. Your story is on this device, and it's sent when you're online and signed in here."
    )
    await shoot(page, 'finish-offline')
    await page.close()
    await cutLine(context, false)
    // Any page of the site sends the rest.
    const next = await context.newPage()
    await next.goto('/person/I2')
    await until('the end', () => newest().state === 'saved', 40000)
    await context.close()
  },

  // A disk so full that the browser cannot open its database
  async 'the store does not open around Stop'() {
    const {context, page} = await visit('relative', {
      init: () => {
        const {open} = IDBFactory.prototype
        const {transaction} = IDBDatabase.prototype
        IDBFactory.prototype.open = function openStore(...asked) {
          if (!window.noStore) return open.apply(this, asked)
          const request = {error: new DOMException('Full disk', 'UnknownError')}
          setTimeout(() => request.onerror?.())
          return request
        }
        IDBDatabase.prototype.transaction = function begin(...asked) {
          if (!window.noStore) return transaction.apply(this, asked)
          throw new DOMException('Closed', 'InvalidStateError')
        }
      },
    })
    const setStore = isGone =>
      page.evaluate(value => {
        window.noStore = value
      }, isGone)
    await start(page)
    const story = newest()
    await recordFor(page, 4)
    await setStore(true)
    await recordFor(page, 5)
    const length = await ms(page)
    await stop(page)
    await page.locator('#full-device').waitFor()
    assert.equal(await page.getByText('No connection').count(), 0)
    await shoot(page, 'store-closed')
    await page.waitForTimeout(3000)
    await setStore(false)
    await until('the end', () => story.state === 'saved', 40000)
    await act(page, 'Share')
    await until('Share', () => story.visibility === 'shared')
    const [take] = story.takes
    assert.equal(stored(story), take.expected_parts)
    assert(take.duration_ms >= length, `${take.duration_ms} of ${length} ms`)
    assert.equal(await page.locator('#full-device').count(), 0)
    assert.deepEqual(page.problems, [])
    await context.close()
  },

  // A phone that plays no WebM gets the file that the home computer makes.
  async 'play a story once it is converted'() {
    const {context, page} = await visit('relative', {
      init: () => {
        const real = HTMLMediaElement.prototype.canPlayType
        HTMLMediaElement.prototype.canPlayType = function canPlayType(type) {
          return /webm/.test(type) ? '' : real.call(this, type)
        }
      },
    })
    const [take] = site.stories.get('story-1').takes
    const {mime} = take
    take.mime = 'video/webm;codecs=vp8,opus'
    await page.goto('/person/I1')
    // Stories from the steps before stand above it.
    const card = await cardOf(page.locator('grampsjs-story-card'), 'story-1')
    const player = card.locator('grampsjs-story-player')
    const words = "This story isn't ready for this device yet."
    await player.locator('.play').click()
    await has(page, words)
    await player.locator('.play').click()
    await page.waitForTimeout(500)
    await has(card, words)
    take.converted = 'tone'
    // The same page, without a reload
    await player.locator('.play').click()
    await until('the voice', () =>
      player.evaluate(
        ({shadowRoot}) => shadowRoot.querySelector('video').currentTime > 0.5
      )
    )
    assert.equal(await card.getByText(words).count(), 0)
    Object.assign(take, {mime, converted: null})
    assert.deepEqual(page.problems, [])
    await context.close()
  },

  async 'throw a story away before all of it is sent'() {
    const {context, page} = await visit('relative', {
      // Slow enough to see what the button says meanwhile
      init: () => {
        const real = MediaDevices.prototype.getUserMedia
        MediaDevices.prototype.getUserMedia = async function slow(...asked) {
          await new Promise(resolve => {
            setTimeout(resolve, 1500)
          })
          return real.apply(this, asked)
        }
      },
    })
    await page.goto('/record?from=person:person-1')
    await page.locator('.record').click()
    await page.locator('.record', {hasText: 'Getting ready…'}).waitFor()
    await shoot(page, 'getting-ready')
    await recordFor(page, 6)
    await until('the first part', () => stored(newest()) > 0)
    const story = newest()
    await cutLine(context, true)
    await recordFor(page, 3)
    await stop(page)
    await act(page, 'Delete from this device')
    await has(
      page,
      'Delete this recording? For 30 days, a family admin can restore the part that was sent. Nobody can restore the rest.'
    )
    await shoot(page, 'delete-unsent')
    await page.locator('grampsjs-story-discard #yes').click()
    await has(page, 'It’s no longer on this device.')
    await shoot(page, 'deleted-unsent')
    await cutLine(context, false)
    await until('the deletion', () => story.state === 'deleted', 40000)
    await page.goto('/record')
    await page.locator('.record').waitFor()
    await page.waitForTimeout(1000)
    assert.equal(await page.locator('.unfinished').count(), 0)
    assert.deepEqual(page.problems, [])
    await context.close()
  },

  async 'keep private and delete, restore and erase'() {
    const {context, page} = await visit('relative')
    await start(page)
    await recordFor(page, 5)
    await stop(page)
    await act(page, 'Other choices')
    await shoot(page, 'other-choices')
    await act(page, 'Keep private during my lifetime')
    await has(page, 'After the storyteller’s death, admins wait six months')
    await shoot(page, 'keep-private')
    await act(page, 'Keep private')
    await until('private', () => newest().visibility === 'private')
    const story = newest()
    const aunt = await visit('aunt')
    await aunt.page.goto('/person/I1')
    await has(aunt.page, 'Recorded stories')
    await aunt.page.waitForTimeout(500)
    assert.equal(
      await aunt.page.locator(`grampsjs-story-card`).count(),
      [...site.stories.values()].filter(
        ({visibility, state}) => visibility === 'shared' && state === 'saved'
      ).length
    )
    await aunt.context.close()

    await page.goto('/record')
    await page.locator('summary').click()
    await shoot(page, 'mine')
    const card = page.locator('grampsjs-story-card').first()
    await card.getByRole('button', {name: 'Delete', exact: true}).click()
    await shoot(page, 'delete')
    await card.getByRole('button', {name: 'Delete the story'}).click()
    await until('the deletion', () => story.state === 'deleted')
    await context.close()

    const admin = await visit('admin')
    await admin.page.goto('/new-stories')
    await has(admin.page, 'days left to restore it')
    await shoot(admin.page, 'new-stories')
    const gone = admin.page.locator('section:has(#deleted) grampsjs-story-card')
    const isGone = () =>
      gone.evaluateAll(
        (cards, id) => cards.some(card => card.story?.id === id),
        story.id
      )
    await (await cardOf(gone, story.id))
      .getByRole('button', {name: 'Restore', exact: true})
      .click()
    await until('the return', () => story.state === 'saved')
    assert.equal(story.visibility, 'private', 'a promise of privacy stands')
    await until('its new place', async () => !(await isGone()))
    const back = await cardOf(
      admin.page.locator('grampsjs-story-card'),
      story.id
    )
    await back.getByRole('button', {name: 'Delete', exact: true}).click()
    await back.getByRole('button', {name: 'Delete the story'}).click()
    await until('its return to the deleted ones', isGone)
    const erase = {name: 'Erase for good', exact: true}
    const last = await cardOf(gone, story.id)
    await last.getByRole('button', erase).click()
    await last.getByRole('button', erase).click()
    await until('the erasure', () => story.state === 'erased')
    await admin.context.close()
  },

  async 'hide a story about me'() {
    const {context, page} = await visit('relative')
    await page.goto('/person/I1')
    const first = site.stories.get('story-1')
    const card = page.locator('grampsjs-story-card', {
      hasText: 'Told by Vera Finch',
    })
    await card.getByRole('button', {name: 'Hide this story about me'}).click()
    await shoot(page, 'hide')
    await card.getByRole('button', {name: 'Hide the story'}).click()
    await until('it to go', async () => (await card.count()) === 0)
    assert.equal(first.visibility, 'hidden')
    await context.close()
    const admin = await visit('admin')
    await admin.page.goto('/new-stories')
    await has(admin.page, 'Hidden by Rowan Finch')
    await has(admin.page, 'Not confirmed yet')
    await shoot(admin.page, 'hidden')
    await admin.context.close()
  },

  async 'the page of all stories'() {
    const first = site.stories.get('story-1')
    Object.assign(first, {state: 'saved', visibility: 'shared'})
    const {context, page} = await visit('relative')
    await start(page)
    await recordFor(page, 4)
    await until('the first part', () => stored(newest()) > 0)
    const story = newest()
    await page.close({runBeforeUnload: false})
    const again = await context.newPage()
    const below = title => again.locator('section', {hasText: title})
    await again.goto('/')
    await again.locator('.tell > a').click()
    await again.waitForURL('**/stories')
    await has(again, "Your story about Orrin Finch isn't finished yet.")
    await has(again, 'Told by Vera Finch')
    await has(again, 'The wreck of the Larkmoor Lass')
    await until('one heading each', async () => {
      const titles = await again
        .locator('grampsjs-view-stories :is(h1, h2)')
        .allTextContents()
      return (
        titles.join() ===
        'Stories,Your stories,Told by the family,Written stories'
      )
    })
    assert.equal(await again.getByText('Waiting for you').count(), 0)
    await shoot(again, 'stories')
    await below('Told by the family').locator('.play').click()
    await until('the voice', () =>
      below('Told by the family')
        .locator('grampsjs-story-player')
        .first()
        .evaluate(
          player => player.shadowRoot.querySelector('video').currentTime > 0.5
        )
    )
    const person = again.getByRole('link', {name: 'Orrin Finch'})
    await person.focus()
    await again.keyboard.press('Enter')
    await again.waitForURL('**/person/I1')
    await again.goBack()
    await has(again, 'Continue your story')
    await again.getByText('Continue your story').click()
    await again.waitForURL('**/record')
    await again.locator('.finish').click()
    await until('the whole story', () => story.state === 'saved')
    await again.goto('/stories')
    await has(again, 'Not shared yet')
    assert.equal(
      await again.getByText("isn't finished yet").count(),
      0,
      'one story, one place'
    )
    await shoot(again, 'stories-unshared')
    await again.setViewportSize({width: 360, height: 740})
    await shoot(again, 'stories-360')
    await again.goto('/')
    await again.locator('grampsjs-record-button a').waitFor()
    const tops = await again
      .locator('.tell')
      .evaluate(({children}) =>
        [...children].map(one => Math.round(one.getBoundingClientRect().top))
      )
    assert.equal(tops[0], tops[1], 'side by side')
    await shoot(again, 'home-360')

    // What nobody has shared does not look shared to an admin.
    const admin = await visit('admin')
    await admin.page.goto('/stories')
    await has(admin.page, 'Told by Vera Finch')
    const waiting = [...site.stories.values()].filter(
      ({state, visibility}) =>
        state === 'saved' &&
        ['undecided', 'sent', 'held', 'hidden'].includes(visibility)
    ).length
    assert(waiting > 0)
    await has(admin.page, `Waiting for you: ${waiting}`)
    const shown = await admin.page
      .locator('grampsjs-story-card')
      .evaluateAll(cards => cards.map(card => card.story.visibility))
    assert(shown.length > 0 && shown.every(one => one === 'shared'))
    await shoot(admin.page, 'stories-admin')
    await admin.page.getByText('Waiting for you').click()
    await admin.page.waitForURL('**/new-stories')
    await admin.context.close()

    site.settings.off = true
    await again.goto('/stories')
    await has(again, 'Written stories')
    assert.deepEqual(
      await again.locator('grampsjs-view-stories h2').allTextContents(),
      ['Written stories']
    )
    await shoot(again, 'stories-off')
    await again.getByText('See them on the map').click()
    await again.waitForURL('**/map?stories')
    await until('the map with its stories', () =>
      again.locator('grampsjs-view-map').evaluate(map => map._stories)
    )
    await context.close()

    const guest = await visit('visitor')
    await guest.page.goto('/stories')
    await guest.page.waitForLoadState('networkidle')
    assert.equal(await guest.page.locator('#nav-stories').count(), 0)
    assert.equal(await guest.page.getByText('Written stories').count(), 0)
    await guest.context.close()
    story.state = 'erased'
  },

  async 'a story of mine that somebody else recorded'() {
    const {context, page} = await visit('relative')
    const first = site.stories.get('story-1')
    const {storyteller} = first
    Object.assign(first, {
      visibility: 'shared',
      storyteller: {person: 'person-3', name: 'Rowan Finch'},
    })
    await page.goto('/person/I1')
    const card = page.locator('grampsjs-story-card', {hasText: 'Recorded by'})
    await card.getByText('Is this your story?').first().waitFor()
    const buttons = card.locator('grampsjs-story-actions button')
    assert.deepEqual(
      (await buttons.allTextContents()).map(text => text.trim()),
      ['Hide this story about me']
    )
    await shoot(page, 'told-by-me')
    first.storyteller = storyteller
    await context.close()
  },

  async 'no more stories today'() {
    const {context, page} = await visit('relative', {
      init: () => {
        const {mediaDevices} = navigator
        const real = mediaDevices.getUserMedia.bind(mediaDevices)
        MediaDevices.prototype.getUserMedia = wish => {
          window.asked = true
          return real(wish)
        }
      },
    })
    site.settings.full = true
    await page.goto('/record')
    await page.locator('.record').click()
    await has(page, 'That is enough for one day. Please come back tomorrow.')
    assert.equal(await page.evaluate(() => window.asked), undefined)
    await shoot(page, 'refused-by-service')
    site.settings.full = false
    await page.locator('.record').click()
    await page.locator('.stop').waitFor()
    await context.close()
  },

  async 'parts get lost, and an admin looks first'() {
    const {context, page} = await visit('relative')
    await start(page)
    site.settings.lose = 2
    await recordFor(page, 6)
    await stop(page)
    const share = page.getByRole('button', {name: 'Share', exact: true})
    await share.waitFor()
    const [take] = newest().takes
    assert.equal(site.settings.lose, 0)
    assert.equal(stored({takes: [take]}), take.expected_parts)
    site.settings.held = true
    await share.click()
    await has(
      page,
      'A family admin will look at this before the family hears it.'
    )
    assert.equal(newest().visibility, 'held')
    await shoot(page, 'held')
    await context.close()
  },

  async 'a visitor sends a story'() {
    const {context, page} = await visit('visitor')
    await start(page, '/record')
    await recordFor(page, 5)
    await stop(page)
    await page.getByRole('button', {name: 'Send to the family'}).waitFor()
    assert.equal(
      await page.getByRole('button', {name: 'Share', exact: true}).count(),
      0
    )
    await shoot(page, 'visitor')
    await act(page, 'Send to the family')
    await until('it', () => newest().visibility === 'sent')
    await has(page, 'A family admin listens first and then shares it.')
    await context.close()
  },

  async 'no camera, no permission, no recorder, no sound'() {
    const refuse = kinds => {
      const {mediaDevices} = navigator
      const real = mediaDevices.getUserMedia.bind(mediaDevices)
      MediaDevices.prototype.getUserMedia = async wish => {
        if (kinds.some(kind => wish[kind]) && !window.allowed)
          throw new DOMException('no', 'NotAllowedError')
        return real(wish)
      }
    }
    const voice = await visit('relative', {init: refuse, arg: ['video']})
    await start(voice.page)
    await has(
      voice.page,
      'The camera isn’t allowed, so this records your voice only.'
    )
    await recordFor(voice.page, 5)
    await shoot(voice.page, 'voice-only')
    await stop(voice.page)
    await until('the voice', () => newest().state === 'saved')
    assert.equal(newest().takes[0].kind, 'audio')
    await voice.context.close()

    const refused = await visit('relative', {init: refuse, arg: ['audio']})
    await refused.page.goto('/record')
    await refused.page.locator('.record').click()
    await has(refused.page, "Recording didn't start. Nothing was recorded.")
    await has(refused.page, 'The microphone isn’t allowed on this site yet.')
    await shoot(refused.page, 'refused')
    await refused.page.evaluate(() => {
      window.allowed = true
    })
    await refused.page.locator('#try-again').click()
    await refused.page.locator('.stop').waitFor()
    await refused.context.close()

    const unable = await visit('relative', {
      init: () => {
        delete window.MediaRecorder
        window.MediaRecorder = undefined
      },
    })
    await unable.page.goto('/record')
    await has(unable.page, "Recording doesn't work in this browser yet.")
    await has(unable.page, 'Try Safari on an iPhone, or Chrome on Android.')
    assert.equal(await unable.page.locator('.record').count(), 0)
    await shoot(unable.page, 'unable')
    await unable.context.close()

    const silent = await visit('relative', {
      init: () => {
        window.MediaRecorder.prototype.start = function start() {}
        Object.defineProperty(window.MediaRecorder.prototype, 'state', {
          get: () => 'recording',
          set() {},
        })
        window.MediaRecorder.prototype.stop = function stop() {
          setTimeout(() => this.onstop?.())
        }
      },
    })
    await silent.page.goto('/record')
    await silent.page.locator('.record').click()
    await silent.page.locator('.stop').waitFor()
    await silent.page
      .getByText("Recording didn't start. Nothing was recorded.")
      .waitFor({timeout: 20000})
    await silent.context.close()
    const said = site.outcomes.map(({step, result}) => `${step} ${result}`)
    for (const outcome of [
      'permission ok',
      'permission refused',
      'start ok',
      'start unsupported',
      'part ok',
      'part failed',
      'finish ok',
      // from the other steps
      ...(process.env.ONLY ? [] : ['playback ok']),
    ])
      assert(said.includes(outcome), `reports ${outcome}`)
  },

  async 'a call takes the microphone'() {
    const {context, page} = await visit('relative', {
      init: () => {
        const {mediaDevices} = navigator
        const real = mediaDevices.getUserMedia.bind(mediaDevices)
        MediaDevices.prototype.getUserMedia = async wish => {
          const stream = await real(wish)
          ;[window.voice] = stream.getAudioTracks()
          return stream
        }
      },
    })
    await start(page)
    await recordFor(page, 6)
    await page.evaluate(() => {
      window.voice.dispatchEvent(new Event('ended'))
    })
    await has(page, /Recording stopped\./)
    await until('the count', async () =>
      /The first \d+ seconds are saved\./.test(
        await page.locator('#stopped').textContent()
      )
    )
    await shoot(page, 'interrupted')
    await page.locator('#go-on').click()
    await recordFor(page, 5)
    await stop(page)
    await until('both takes', () => newest().state === 'saved')
    assert.equal(newest().takes.length, 2)
    await context.close()
  },

  async 'the service is off, down or pauses this phone'() {
    const {context, page} = await visit('relative')
    for (const change of [{off: true}, {down: true}]) {
      Object.assign(site.settings, {off: false, down: false}, change)
      await page.goto('/person/I1')
      await has(page, 'Orrin Finch')
      await page.waitForLoadState('networkidle')
      assert.equal(await page.getByText('Recorded stories').count(), 0)
      assert.equal(await page.locator('grampsjs-stories').isVisible(), false)
      await page.goto('/')
      await page.waitForLoadState('networkidle')
      const button = page.locator('grampsjs-record-button')
      assert.equal(await button.count(), 1)
      assert.equal(await button.isVisible(), false)
      await page.goto('/record')
      await has(page, "Recording isn't available right now.")
    }
    Object.assign(site.settings, {off: false, down: false, can_record: false})
    await page.goto('/record')
    await has(page, 'Recording is paused on this kind of phone for now.')
    await shoot(page, 'paused')
    site.settings.can_record = true
    await page.goto('/')
    await page.locator('grampsjs-record-button a').waitFor()
    await shoot(page, 'home')
    await page.locator('grampsjs-record-button a').click()
    await page.waitForURL('**/record')
    assert.deepEqual(page.problems, [])
    await context.close()
  },

  async 'the privacy policy without an account'() {
    const {context, page} = await visit(null)
    site.calls.length = 0
    await page.goto('/privacy')
    const article = page.locator('article')
    assert.equal(
      await article.locator('h1').textContent(),
      'Privacy on our family site'
    )
    assert((await article.locator('h2').count()) > 5)
    assert((await article.locator('li').count()) > 10)
    assert.deepEqual(site.calls, [])
    await shoot(page, 'privacy')
    await context.close()
    const inside = await visit('relative')
    await inside.page.goto('/privacy')
    await has(inside.page, 'Privacy on our family site')
    await shoot(inside.page, 'privacy-inside')
    await inside.context.close()
  },

  async 'text at twice the size'() {
    const {context, page} = await visit('admin')
    const large = () =>
      page.addStyleTag({content: 'html{font-size:200% !important}'})
    for (const path of [
      '/record?from=person:person-1',
      '/new-stories',
      '/privacy',
      '/person/I1',
      '/stories',
      '/',
    ]) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      await large()
      await shoot(
        page,
        `large${path.split('?')[0].replace(/\//g, '-').replace(/-$/, '-home')}`
      )
    }
    await start(page)
    await large()
    await recordFor(page, 5)
    await shoot(page, 'large-recording')
    await stop(page)
    await page.getByRole('button', {name: 'Share', exact: true}).waitFor()
    await shoot(page, 'large-finish')
    await context.close()
  },
}

const only = process.env.ONLY
let failed = 0
for (const [name, step] of Object.entries(steps)) {
  if (!only || name.includes(only)) {
    const began = Date.now()
    Object.assign(site.settings, {
      off: false,
      down: false,
      dead: false,
      can_record: true,
      held: false,
      lose: 0,
    })
    try {
      await step()
      console.log(`ok   ${name} (${Math.round((Date.now() - began) / 1000)} s)`)
    } catch (error) {
      failed += 1
      console.log(`FAIL ${name}\n${error.stack}`)
      for (const context of browser.contexts()) {
        for (const page of context.pages())
          await page
            .screenshot({path: join(folder, `${engine}-${size}-FAIL.png`)})
            .catch(() => {})
        await context.close()
      }
    }
  }
}
console.log(
  `${engine} ${browser.version()} ${size}: ${failed} failed, ${shots} screenshots`
)
await browser.close()
site.close()
process.exitCode = failed ? 1 : 0
