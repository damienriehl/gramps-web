// Group-link sign-up against synthetic API responses. Run `npm run build`, then
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//     node test/browser/grouplink.mjs <screenshot folder> [chromium|webkit]
// It serves dist/ on a local port and contacts nothing else.
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'

const [folder, engine = 'chromium'] = process.argv.slice(2)
assert(folder, 'Name a folder for the screenshots.')
await mkdir(folder, {recursive: true})
const {[engine]: browserType} = await import(
  process.env.PLAYWRIGHT_MODULE ?? 'playwright'
)

// A person writes a first and a last name.
async function fillName(form, name) {
  const words = name.split(' ')
  await form.getByLabel('Your last name').fill(words.pop())
  await form.getByLabel('Your first name').fill(words.join(' '))
}

const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}
const root = resolve('dist')
const served = []
const server = createServer(async (request, response) => {
  served.push(request.url)
  const {pathname} = new URL(request.url, 'http://localhost')
  const file = extname(pathname) ? resolve(join(root, pathname)) : ''
  const content =
    file.startsWith(root) && (await readFile(file).catch(() => null))
  response.setHeader(
    'Content-Type',
    content ? types[extname(file)] ?? 'application/octet-stream' : 'text/html'
  )
  response.end(content || (await readFile(join(root, 'index.html'))))
})
await new Promise(_resolve => {
  server.listen(0, '127.0.0.1', _resolve)
})
const origin = `http://127.0.0.1:${server.address().port}`

const group = 'G'.repeat(43)
const guestGroup = 'H'.repeat(43)
const refused = 'X'.repeat(43)
const verify = {
  member: 'M'.repeat(43),
  pending: 'P'.repeat(43),
  guest: 'V'.repeat(43),
}
const tokens = [group, guestGroup, refused, ...Object.values(verify)]
const password = 'Synthetic-only-password'
const applicant = 'Rowan Finch'
const person = {
  handle: 'synthetic-person',
  gramps_id: 'I0001',
  primary_name: {first_name: 'Rowan', surname_list: [{surname: 'Finch'}]},
}
const claim = {
  id: 'claim-one',
  state: 'open',
  version: 1,
  kind: 'guest_claim',
  account_waiting: true,
  user_id: 'synthetic-account-id',
  name: applicant,
  note: 'My grandparents were Aster and Wren Finch.',
  anchor: null,
  verified_email: 'rowan@example.test',
  actions: ['confirm', 'reject'],
}
const jwt = permissions =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub: 'synthetic-account',
      tree: 'synthetic-tree',
      exp: 9999999999,
      permissions,
    })
  ).toString('base64url')}.fixture`
const memberPermissions = ['EditOwnUser', 'ViewPrivate']

async function visitor(browser, options, {blockStorage, permissions} = {}) {
  const context = await browser.newContext({
    baseURL: origin,
    serviceWorkers: 'block',
    ...options,
  })
  if (blockStorage) {
    await context.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('blocked', 'SecurityError')
        },
      })
    })
  }
  if (permissions) {
    await context.addInitScript(token => {
      localStorage.setItem(
        'grampsjs_auth_session',
        JSON.stringify({
          id: 'synthetic',
          accessToken: token,
          refreshToken: token,
        })
      )
    }, jwt(permissions))
  }
  const page = await context.newPage()
  const problems = []
  const calls = []
  let queue = [claim]
  page.on('pageerror', error => problems.push(error.message))
  page.on('request', request => {
    const referrer = request.headers().referer ?? ''
    if (tokens.some(token => (request.url() + referrer).includes(token)))
      problems.push('A token appeared in a request URL.')
  })
  await page.route('**/*', route => {
    const request = route.request()
    const {pathname, origin: target} = new URL(request.url())
    const reply = (json, status = 200) => route.fulfill({json, status})
    if (target !== origin) return route.abort()
    if (!/^\/(companion\/)?api\//.test(pathname)) return route.continue()
    const path = pathname.replace('/companion/api', '')
    const body = request.method() === 'POST' ? request.postDataJSON() : null
    calls.push({path, body})
    const mode = Object.keys(verify).find(key => verify[key] === body?.token)
    switch (path) {
      case '/join/inspect':
        return body.token === refused
          ? reply({error: 'join_unavailable'}, 410)
          : reply({available: true, approval_required: body.token === group})
      case '/join/verify/inspect':
        return mode ? reply({available: true}) : reply({}, 410)
      case '/join/request':
        return reply({status: 'check_email'}, 202)
      case '/join/verify/redeem':
        return reply({username: 'join-synthetic', status: mode})
      case '/api/token/':
        return reply({
          access_token: jwt(memberPermissions),
          refresh_token: jwt(memberPermissions),
        })
      case '/api/metadata/':
        return reply({
          gramps_webapi: {version: '3.27.0'},
          database: {schema: '21.0.0', actual_schema: '21'},
          locale: {language: 'en'},
          search: {},
        })
      case '/api/users/-/':
        return reply({name: 'join-synthetic', person_handle: null})
      case '/me':
        return reply({role: 3, verified_link: true, introduction: null})
      case '/me/identity':
        return reply(
          permissions?.includes('ViewPrivate') === false
            ? {required: false, verified_link: false, guest_claim: null}
            : {required: false, verified_link: true, claim: null}
        )
      case '/me/identity/anchors':
        return reply({anchors: []})
      case '/me/identity/guest-claim':
        return reply({id: claim.id, version: 1, state: 'open'}, 201)
      case '/queue':
        return reply({
          items: queue,
          counts: {
            relatives: queue.length,
            candidates: 0,
            parked: 0,
            finished: 0,
          },
        })
      case '/guest-claims/claim-one/confirm':
        if (!body.override_invitation)
          return reply({error: 'person_invited'}, 409)
        queue = []
        return reply({id: claim.id, version: 2, state: 'confirmed'})
      default:
        if (/^\/api\/(search|people)\//.test(path))
          return reply([
            {handle: person.handle, object_type: 'person', object: person},
          ])
        return reply(path.endsWith('/config') ? {} : [])
    }
  })
  return {context, page, calls, problems, form: page.locator('grampsjs-join')}
}

async function checkFit(page, target) {
  const small = await target.evaluate(host => {
    const found = []
    const walk = node => {
      if (
        node.matches?.(
          'input:not([type=hidden], [aria-hidden=true]), textarea, select, md-filled-button, md-outlined-button, md-text-button'
        )
      ) {
        const {width, height} = node.getBoundingClientRect()
        if (width && (width < 44 || height < 44))
          found.push(`${node.localName}#${node.id} ${width}×${height}`)
        return
      }
      ;[...(node.shadowRoot?.children ?? []), ...node.children].forEach(walk)
    }
    walk(host)
    return found
  })
  assert.deepEqual(small, [], 'Targets below 44 px')
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    ),
    'The page scrolls sideways.'
  )
}

const browser = await browserType.launch()
try {
  const sizes = {
    phone: {viewport: {width: 390, height: 844}, hasTouch: true},
    desktop: {viewport: {width: 1440, height: 900}},
    narrow: {viewport: {width: 320, height: 640}, hasTouch: true},
  }
  for (const [size, options] of Object.entries(sizes)) {
    for (const colorScheme of ['light', 'dark']) {
      const settings = {...options, colorScheme}
      const shoot = async (page, name, target) => {
        await checkFit(page, target)
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({
          path: join(folder, `${engine}-${size}-${colorScheme}-${name}.png`),
          fullPage: true,
        })
      }
      const heading = (form, name) =>
        form.getByRole('heading', {name}).waitFor()

      const first = await visitor(browser, settings)
      const {page, form, calls} = first
      await page.goto(`/join#${refused}`)
      await heading(form, 'Access is by invitation.')
      await form.getByText('ask a family admin for a new one').waitFor()
      await shoot(page, '1-bad-link', form)
      await page.goto(`/join/verify#${refused}`)
      await heading(form, "This link can't be used.")
      await shoot(page, '1-bad-verification', form)

      // Facebook adds its own query parameter to outgoing links.
      await page.goto(`/join?fbclid=synthetic#${group}`)
      await heading(form, 'Join the family tree')
      assert.equal(page.url(), `${origin}/join`)
      await form.getByText('Otherwise a family admin will confirm').waitFor()
      await shoot(page, '2-form', form)
      await page.reload()
      await heading(form, 'Join the family tree')
      const request = form.getByRole('button', {name: 'Email me a link'})
      await form.getByLabel('Email', {exact: true}).fill('not-an-address')
      await request.click()
      await form.getByText('Enter a valid email address.').waitFor()
      await shoot(page, '3-form-errors', form)
      await fillName(form, applicant)
      const email = form.getByLabel('Email', {exact: true})
      await email.fill('rowan@example.test')
      await form
        .getByLabel('How do you fit into the family?')
        .fill('My grandparents were Aster and Wren Finch.')
      await email.press('Enter')
      await heading(form, 'Check your email.')
      await form.getByText('rowan@example.test').waitFor()
      await shoot(page, '4-check-email', form)
      await page.reload()
      await heading(form, 'Check your email.')
      await form
        .getByRole('button', {name: 'Use a different email address'})
        .click()
      await heading(form, 'Join the family tree')
      assert.equal(calls.filter(({path}) => path === '/join/request').length, 1)
      await page.goto(`/join#${guestGroup}`)
      await form.getByLabel('Who are you in the tree?').waitFor()
      await form.getByText('You can look around right away.').waitFor()
      await shoot(page, '2-form-no-approval', form)
      assert.deepEqual(first.problems, [])
      await first.context.close()

      // The email opens in a browser that never saw the sign-up page.
      for (const outcome of ['pending', 'member']) {
        const other = await visitor(browser, settings)
        await other.page.goto(`/join/verify#${verify[outcome]}`)
        await heading(other.form, 'Set your password')
        assert.equal(other.page.url(), `${origin}/join/verify`)
        await other.page.reload()
        await heading(other.form, 'Set your password')
        const chosen = other.form.getByLabel('Password', {exact: true})
        const again = other.form.getByLabel('Confirm Password')
        if (outcome === 'pending') {
          await shoot(other.page, '5-password', other.form)
          await chosen.fill('short')
          await again.fill('short')
          await again.press('Enter')
          await other.form.getByRole('alert').first().waitFor()
          await shoot(other.page, '5-password-error', other.form)
        }
        await chosen.fill(password)
        await again.fill(password)
        await again.press('Enter')
        const signIns = () =>
          other.calls.filter(({path}) => path === '/api/token/').length
        if (outcome === 'pending') {
          await heading(other.form, 'Your email is confirmed.')
          await shoot(other.page, '6-pending', other.form)
          assert.equal(signIns(), 0)
          await other.page.reload()
          await heading(other.form, "This link can't be used.")
        } else {
          await other.page.waitForURL(`${origin}/`)
          await other.page
            .locator('grampsjs-view-home, grampsjs-view-dashboard')
            .first()
            .waitFor()
          await other.page.waitForLoadState('networkidle')
          assert.equal(signIns(), 1)
          await other.page.screenshot({
            path: join(folder, `${engine}-${size}-${colorScheme}-7-member.png`),
          })
          await other.page.goto(`/join#${group}`)
          await heading(other.form, "You're already signed in.")
          await shoot(other.page, '7-member-reopens-link', other.form)
        }
        assert.deepEqual(other.problems, [])
        await other.context.close()
      }

      const reviewer = await visitor(browser, settings, {
        permissions: [...memberPermissions, 'EditObject'],
      })
      await reviewer.page.goto('/review')
      const review = reviewer.page.locator('grampsjs-view-review')
      const row = review.getByRole('button', {name: /Rowan Finch/})
      await row.waitFor()
      await shoot(reviewer.page, '8-reviewer-queue', review)
      await row.click()
      const card = review.locator('grampsjs-companion-guest-claim')
      await card.getByText('cannot sign in until you confirm them').waitFor()
      const confirm = card.getByRole('button', {
        name: 'Confirm and grant Member access',
      })
      await card.getByText('Verified email').waitFor()
      await card.getByText(claim.verified_email).waitFor()
      assert(await confirm.isDisabled())
      await shoot(reviewer.page, '8-reviewer-card', review)
      await card.getByRole('button', {name: 'Search people'}).click()
      await reviewer.page.keyboard.type('Rowan')
      await card.getByText('Finch', {exact: false}).last().waitFor()
      await reviewer.page.waitForTimeout(600)
      await reviewer.page.screenshot({
        path: join(
          folder,
          `${engine}-${size}-${colorScheme}-8-reviewer-picker.png`
        ),
      })
      await card
        .locator('grampsjs-search-result-list md-list-item, md-list-item')
        .first()
        .click()
      await card
        .getByRole('button', {name: 'Cancel'})
        .waitFor({state: 'hidden'})
      await shoot(reviewer.page, '8-reviewer-chosen', review)
      await confirm.click()
      await card
        .getByText('Check that this is really them before you confirm.')
        .waitFor()
      await shoot(reviewer.page, '8-reviewer-invited', review)
      await card.getByRole('button', {name: 'Confirm anyway'}).click()
      await review.getByText('No changes in this view.').waitFor()
      const decision = reviewer.calls.findLast(({path}) =>
        path.endsWith('/confirm')
      )
      assert.deepEqual(decision.body, {
        version: 1,
        user_id: claim.user_id,
        person: person.handle,
        override_invitation: true,
      })
      assert.deepEqual(reviewer.problems, [])
      await reviewer.context.close()

      const guest = await visitor(browser, settings, {
        permissions: ['EditOwnUser'],
      })
      await guest.page.goto('/identity')
      const identity = guest.page.locator('grampsjs-guest-identity')
      await fillName(identity, applicant)
      await identity
        .getByLabel('Tell reviewers how you fit in')
        .fill('My grandparents were Aster and Wren Finch.')
      await shoot(guest.page, '9-guest-identity', identity)
      await identity.getByRole('button', {name: 'Submit for review'}).click()
      await identity
        .getByText('Thanks! A family admin will confirm you soon.')
        .waitFor()
      assert.deepEqual(guest.problems, [])
      await guest.context.close()
      console.log(`Passed: ${engine} ${size} ${colorScheme}`)
    }
  }

  const blocked = await visitor(browser, sizes.phone, {blockStorage: true})
  await blocked.page.goto(`/join/verify#${verify.member}`)
  await blocked.form.getByLabel('Password', {exact: true}).fill(password)
  await blocked.form.getByLabel('Confirm Password').fill(password)
  await blocked.form.getByRole('button', {name: 'Create my account'}).click()
  await blocked.form
    .getByText("This browser can't keep you signed in.")
    .waitFor()
  await blocked.page.screenshot({
    path: join(folder, `${engine}-phone-light-9-storage-blocked.png`),
  })
  assert.deepEqual(blocked.problems, [])
  await blocked.context.close()
  console.log(`Passed: ${engine} with storage blocked`)
  assert(!served.some(url => tokens.some(token => url.includes(token))))
} finally {
  await browser.close()
  server.close()
}
