// Start web-dev-server without --open, then run node test/browser/photo-move.mjs.
import assert from 'node:assert/strict'

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const origin = process.env.PHOTO_MOVE_TEST_ORIGIN ?? 'http://127.0.0.1:8001'
const photo = {
  id: 2,
  people: [{link_id: 9, revision: 3, handle: 'P1', actions: ['move']}],
}
const recipient = {
  handle: 'P2',
  name: 'Zella Brindlefern',
  born: '1912-04-03',
  died: '1994-07-06',
  dead: true,
  also: [],
  parents: [],
  partners: [],
}

const tapHeight = locator =>
  locator.evaluate(
    control =>
      (control.querySelector('.touch') ?? control).getBoundingClientRect()
        .height
  )

const browser = await chromium.launch()
try {
  const page = await browser.newPage({viewport: {width: 360, height: 740}})
  const writes = []
  await page.route('**/fixture/photo-move', route =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Move a photo tag</title><link rel="stylesheet" href="/global.css">
<grampsjs-photo-actions></grampsjs-photo-actions>
<script>globalThis.process = {env: {NODE_ENV: "production"}}</script>
<script type="module">
  import '/src/components/GrampsjsPhotoActions.js'
  Object.assign(document.querySelector('grampsjs-photo-actions'), {
    appState: {
      auth: {getValidAccessToken: async () => 'synthetic-token'},
      permissions: {canViewPrivate: true, canManageUsers: true},
      i18n: {lang: 'en', strings: {}},
    },
    item: {id: 'photo-9', type: 'photo', photo: ${JSON.stringify(photo)}},
  })
</script>`,
    })
  )
  await page.route('**/companion/api/me/identity/people', route => {
    const {find} = route.request().postDataJSON()
    return route.fulfill({json: {people: find ? [recipient] : []}})
  })
  await page.route('**/companion/api/photos/2/people/P1/move', route => {
    writes.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        ...photo,
        people: [{link_id: 9, revision: 4, handle: 'P2', actions: []}],
      },
    })
  })
  await page.goto(`${origin}/fixture/photo-move`)
  const opener = page.getByRole('button', {name: 'Move to another person'})
  await opener.waitFor()
  assert((await tapHeight(opener)) >= 44)
  await opener.press('Enter')
  const dialog = page.getByRole('dialog', {name: 'Move to another person'})
  await dialog.getByRole('textbox', {name: 'Search for someone else'}).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({state: 'hidden'})
  assert(await opener.evaluate(button => button.matches(':focus')))
  await page.keyboard.press('Enter')
  const search = dialog.getByRole('textbox', {name: 'Search for someone else'})
  await search.waitFor()
  await page.keyboard.press('Tab')
  assert(await search.evaluate(input => input.matches(':focus')))
  await page.keyboard.type('Brindlefern')
  await page.keyboard.press('Enter')
  const person = dialog.getByRole('button', {name: /Zella Brindlefern/})
  await person.waitFor()
  assert((await tapHeight(person)) >= 44)
  assert((await tapHeight(dialog.getByRole('button', {name: 'Cancel'}))) >= 44)
  assert(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth))
  await page.keyboard.press('Tab')
  assert(await person.evaluate(button => button.matches(':focus')))
  await page.keyboard.press('Enter')
  const confirmation = page.getByRole('dialog', {
    name: 'Move this tag to Zella Brindlefern, 1912–1994?',
  })
  const confirm = confirmation.getByRole('button', {name: 'Move tag'})
  await confirm.waitFor()
  assert.equal(writes.length, 0)
  assert((await tapHeight(confirm)) >= 44)
  assert(
    await confirmation.evaluate(node => node.scrollWidth <= node.clientWidth)
  )
  await page.keyboard.press('Tab')
  assert(await confirm.evaluate(button => button.matches(':focus')))
  await page.keyboard.press('Enter')
  await confirmation.waitFor({state: 'hidden'})
  assert.deepEqual(writes, [{link_id: 9, revision: 3, person: 'P2'}])
} finally {
  await browser.close()
}
