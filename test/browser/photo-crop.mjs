// Start web-dev-server without --open, then run this file with a screenshot directory.
// All responses and photo bytes belong to this synthetic fixture.
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {join} from 'node:path'

const [output] = process.argv.slice(2)
assert(output, 'Pass a screenshot directory')
await mkdir(output, {recursive: true})
const {chromium, webkit} = await import(
  process.env.PLAYWRIGHT_MODULE ?? 'playwright'
)
const origin = process.env.CROP_TEST_ORIGIN ?? 'http://127.0.0.1:8001'
const portrait = await readFile(
  new URL('photo-crop-portrait.jpg', import.meta.url)
)
const fixture = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Main picture crop</title>
<link rel="stylesheet" href="/global.css">
<h1>Rowan Vale</h1>
<section id="portrait"></section>
<grampsjs-add-photos person="P1" grampsId="I1" personName="Rowan Vale"></grampsjs-add-photos>
<grampsjs-gallery></grampsjs-gallery>
<script>globalThis.process = {env: {NODE_ENV: "production"}}</script>
<script type="module">
  import {render} from '/node_modules/lit/index.js'
  import '/src/components/GrampsjsPerson.js'
  import {applyScheme} from '/src/theme.js'
  applyScheme()
  const appState = {
    auth: {getValidAccessToken: async () => 'synthetic-token'},
    permissions: {canViewPrivate: true},
    i18n: {lang: 'en', strings: {}},
    apiGet: async url => {
      const handle = new URL(url, location.href).pathname.split('/').at(-1)
      return {data: {handle, gramps_id: handle, mime: 'image/jpeg'}}
    },
  }
  document.querySelector('grampsjs-add-photos').appState = appState
  const gallery = document.querySelector('grampsjs-gallery')
  Object.assign(gallery, {appState, linkedTo: 'people', linkedHandle: 'P1'})
  const person = document.createElement('grampsjs-person')
  Object.assign(person, {appState, companionEnabled: true})
  async function draw() {
    const data = await fetch('/fixture/person').then(response => response.json())
    person.data = data
    render(person.renderPicture(), document.querySelector('#portrait'))
    gallery.media = data.extended.media
    gallery.mediaRef = data.media_list
  }
  window.addEventListener('db:changed', draw)
  await draw()
</script>
</html>`

const media = handle => ({handle, gramps_id: handle, mime: 'image/jpeg'})
const cropOK = rect =>
  rect.length === 4 &&
  rect.every(n => Number.isInteger(n) && n >= 0 && n <= 100) &&
  rect[2] - rect[0] >= 10 &&
  rect[3] - rect[1] >= 10 &&
  Math.abs((rect[2] - rect[0]) * 180 - (rect[3] - rect[1]) * 300) <= 480

async function walk(engine, name) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({
      viewport: {width: 360, height: 740},
      hasTouch: true,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    let main = 'prior'
    let uploaded = false
    let crop = null
    const writes = []
    const attempts = []
    const link = (handle, linkId) => ({
      handle: 'P1',
      link_id: linkId,
      name: 'Rowan Vale',
      state: 'shown',
      main: main === handle,
      crop: main === handle ? crop : null,
      actions: [main === handle ? 'edit_crop' : 'make_main'],
    })
    const photo = (id, handle, linkId) => ({
      id,
      handle,
      width: 180,
      height: 300,
      state: 'shown',
      actions: [],
      people: [link(handle, linkId)],
    })
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const path = url.pathname
      if (path.startsWith('/api/media/'))
        return route.fulfill({body: portrait, contentType: 'image/jpeg'})
      if (url.origin !== origin) return route.abort()
      if (path === '/test/browser/photo-crop-fixture.html')
        return route.fulfill({body: fixture, contentType: 'text/html'})
      if (path === '/fixture/person') {
        const handles = [
          main,
          ...['prior', 'existing', ...(uploaded ? ['upload'] : [])].filter(
            h => h !== main
          ),
        ]
        const mainAttributes = [
          {type: 'Main picture', value: '1', private: true},
        ]
        if (crop)
          mainAttributes.push({
            type: 'Companion main picture crop',
            private: true,
          })
        return route.fulfill({
          json: {
            handle: 'P1',
            media_list: handles.map((ref, i) =>
              i === 0
                ? {ref, rect: crop ?? [], attribute_list: mainAttributes}
                : {ref, rect: []}
            ),
            extended: {media: handles.map(media)},
          },
        })
      }
      if (path === '/companion/api/photos/options')
        return route.fulfill({
          json: {enabled: true, can_add: true, can_choose_main: true},
        })
      if (path === '/companion/api/photos' && request.method() === 'GET')
        return route.fulfill({json: {photos: []}})
      if (path === '/companion/api/photos' && request.method() === 'POST') {
        const bytes = request.postDataBuffer()
        // WebKit may omit the body for a file upload.
        if (bytes !== null || name !== 'webkit')
          assert.deepEqual(bytes, portrait)
        uploaded = true
        return route.fulfill({json: photo(7, 'upload', 17)})
      }
      if (path === '/companion/api/photos/media/upload')
        return route.fulfill({
          json: {photo: photo(7, 'upload', 17), actions: []},
        })
      if (path === '/companion/api/photos/media/existing')
        return route.fulfill({
          json: {photo: photo(8, 'existing', 18), actions: []},
        })
      if (path === '/companion/api/photos/media/prior')
        return route.fulfill({json: {photo: null, actions: []}})
      if (/^\/companion\/api\/photos\/[78]\/main$/.test(path)) {
        const {
          person,
          link_id: linkId,
          crop: rect,
          from_crop: fromCrop,
        } = request.postDataJSON()
        const key = request.headers()['idempotency-key']
        assert.equal(person, 'P1')
        assert(key)
        assert(rect === null || cropOK(rect), JSON.stringify(rect))
        assert(fromCrop === null || Array.isArray(fromCrop))
        const target = path.endsWith('/7/main') ? 'upload' : 'existing'
        assert.equal(linkId, target === 'upload' ? 17 : 18)
        const current = link(target, linkId).crop
        attempts.push({rect, fromCrop, key})
        if (JSON.stringify(current) !== JSON.stringify(fromCrop))
          return route.fulfill({
            status: 409,
            json: {code: 'crop_changed', crop: current},
          })
        main = target
        crop = rect
        writes.push({main, crop})
        return route.fulfill({
          json: photo(main === 'upload' ? 7 : 8, main, linkId),
        })
      }
      if (path.startsWith('/companion/api/'))
        throw new Error(
          `Unexpected companion request ${request.method()} ${path}`
        )
      return route.continue()
    })
    await page.goto(`${origin}/test/browser/photo-crop-fixture.html`)
    const sheet = page.locator('grampsjs-add-photos')
    const editor = page.getByRole('dialog', {name: 'Crop main picture'})
    const frame = editor.getByLabel('Crop frame')
    const button = label =>
      editor.getByRole('button', {name: label, exact: true})
    const screenshot = label =>
      page.screenshot({path: join(output, `photo-crop-${name}-${label}.png`)})
    const ready = () => editor.locator('#save:not([disabled])').waitFor()
    async function checkLayout() {
      const overflow = await editor.evaluate(
        dialog => dialog.scrollWidth - dialog.clientWidth
      )
      assert(overflow <= 1, `Dialog overflows horizontally by ${overflow}px`)
      for (const label of ['Save', 'Use whole photo', 'Cancel']) {
        const {width, height} = await button(label).evaluate(control => {
          const target = control.querySelector('.touch') ?? control
          const box = target.getBoundingClientRect()
          return {width: box.width, height: box.height}
        })
        assert(
          width >= 44 && height >= 44,
          `Small target: ${label} ${width}×${height}`
        )
      }
      const box = await editor.locator('#frame').boundingBox()
      assert(Math.abs(box.width - box.height) < 1, 'Crop frame is not square')
      const image = await frame
        .locator('img')
        .evaluate(img => [img.naturalWidth, img.naturalHeight])
      assert.deepEqual(image, [180, 300], 'EXIF portrait lost its orientation')
    }
    await sheet.getByRole('button', {name: 'Add a photo', exact: true}).click()
    await sheet.locator('#files').setInputFiles({
      name: 'rowan-vale.jpg',
      mimeType: 'image/jpeg',
      buffer: portrait,
    })
    await sheet.getByRole('button', {name: 'Use as main picture'}).click()
    await editor.waitFor()
    await ready()
    await checkLayout()
    await frame.press('+')
    await frame.press('ArrowDown')
    await frame.press('-')
    const zoom = editor.getByRole('slider', {name: 'Zoom'})
    await zoom.fill('180')
    assert.match(await editor.getByRole('status').innerText(), /56%/)
    const before = await editor.locator('#frame').boundingBox()
    const {x, y, width, height} = await frame.boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2 + 15, y + height / 2 + 15, {steps: 4})
    await page.mouse.up()
    const after = await editor.locator('#frame').boundingBox()
    assert(
      after.x > before.x && after.y > before.y,
      'Dragging did not move the crop'
    )
    await screenshot('phone')
    await button('Cancel').click()
    assert.deepEqual(writes, [])
    await sheet.getByRole('button', {name: 'Use as main picture'}).click()
    await editor.waitFor()
    await zoom.fill('175')
    await button('Save').click()
    await editor.waitFor({state: 'hidden'})
    assert.equal(writes.length, 1)
    assert.equal(writes[0].main, 'upload')
    await sheet.getByRole('button', {name: 'Done', exact: true}).click()
    const header = page.locator('#portrait')
    await header.locator('img[src*="/cropped/"]').waitFor()
    await header.getByRole('button', {name: 'Change crop'}).click()
    await editor.waitFor()
    assert.notEqual(await zoom.inputValue(), '100')

    const other = await context.newPage()
    other.on('pageerror', error => errors.push(String(error)))
    await other.goto(`${origin}/test/browser/photo-crop-fixture.html`)
    await other.getByRole('button', {name: 'Change crop'}).click()
    const otherEditor = other.getByRole('dialog', {name: 'Crop main picture'})
    const otherZoom = otherEditor.getByRole('slider', {name: 'Zoom'})
    const otherSave = otherEditor.getByRole('button', {
      name: 'Save',
      exact: true,
    })
    await otherZoom.fill('210')
    await zoom.fill('150')
    await button('Save').click()
    await editor.waitFor({state: 'hidden'})
    const draftFrame = await otherEditor.locator('#frame').getAttribute('style')
    await otherSave.click()
    const alert = otherEditor.getByRole('alert')
    await otherEditor.locator('[role="alert"]:focus').waitFor()
    assert.equal(
      await alert.innerText(),
      'Somebody changed this crop while you were working. Your new crop is still here. Save again to use yours.'
    )
    assert.equal(await otherZoom.inputValue(), '210')
    assert.equal(
      await otherEditor.locator('#frame').getAttribute('style'),
      draftFrame
    )
    assert.deepEqual(attempts[2].fromCrop, writes[0].crop)
    assert.deepEqual(crop, writes[1].crop)
    await otherSave.click()
    await otherEditor.waitFor({state: 'hidden'})
    assert.deepEqual(attempts[3].fromCrop, writes[1].crop)
    assert.deepEqual(attempts[3].rect, attempts[2].rect)
    assert.notEqual(attempts[3].key, attempts[2].key)
    assert.deepEqual(crop, attempts[3].rect)
    await other.close()
    await page.reload()
    await header.getByRole('button', {name: 'Change crop'}).click()

    await button('Use whole photo').click()
    await header.locator('img[src*="/cropped/"]').waitFor({state: 'detached'})
    assert.deepEqual(writes[3], {main: 'upload', crop: null})

    const gallery = page.locator('grampsjs-gallery')
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await gallery
      .locator('.tile button:has(grampsjs-img[handle="existing"])')
      .press('Enter')
    await gallery.getByRole('button', {name: 'Photo actions'}).click()
    await gallery.getByRole('button', {name: 'Use as main picture'}).click()
    await editor.waitFor()
    await ready()
    await page.setViewportSize({width: 740, height: 360})
    await editor.evaluate(dialog => {
      dialog.getRootNode().host.style.fontSize = '1rem'
    })
    await checkLayout()
    await screenshot('landscape-large-text')
    await page.setViewportSize({width: 360, height: 740})
    await checkLayout()
    await screenshot('phone-large-text')
    await button('Save').click()
    await editor.waitFor({state: 'hidden'})
    assert.equal(writes[4].main, 'existing')
    await header.locator('img[src*="/existing/cropped/"]').waitFor()
    const tile = gallery.locator('.tile grampsjs-img[handle="existing"] img')
    assert.doesNotMatch(await tile.getAttribute('src'), /cropped/)
    assert.deepEqual(errors, [])
    console.log(
      `${name}: upload, cancel, drag, zoom, crop conflict, clear, gallery, and layout passed`
    )
  } finally {
    await browser.close()
  }
}

for (const [name, engine] of [
  ['chromium', chromium],
  ['webkit', webkit],
])
  await walk(engine, name)
