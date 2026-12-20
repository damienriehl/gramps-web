// Host-only synthetic UI checks. Serve the build locally on port 8001.
// Use U6_PLAYWRIGHT_MODULE to point to an existing Playwright installation.
import assert from 'node:assert/strict'

const viewports = {
  phone: {width: 390, height: 844},
  desktop: {width: 1440, height: 900},
}
const viewport = viewports[process.argv[2]]
assert(viewport, 'Choose phone or desktop.')

const origin = new URL(process.env.U6_BASE_URL ?? 'http://127.0.0.1:8001')
assert(
  ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname),
  'Use a local fixture server.'
)
const {chromium} = await import(
  process.env.U6_PLAYWRIGHT_MODULE ?? 'playwright'
)
const group = 'G'.repeat(43)
const verification = 'V'.repeat(43)
const unavailable = 'X'.repeat(43)
const password = 'Synthetic-only-password'
const applicant = 'Rowan Finch'
const anchor = {choice_id: 'opaque-choice', name: 'Aster Finch'}
const open = {id: 'claim-one', state: 'open', version: 1}
const pending = {
  ...open,
  kind: 'guest_claim',
  user_id: 'synthetic-account-id',
  name: applicant,
  note: '<b>Synthetic private note</b>',
  anchor,
  actions: ['confirm', 'reject'],
}

const browser = await chromium.launch()
try {
  const context = await browser.newContext({viewport, serviceWorkers: 'block'})
  try {
    const page = await context.newPage()
    const requests = []
    let passwordAttempts = 0
    let showAnchors = true
    let reviewItems = [pending]
    let mutationOutcome
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      assert(
        ![group, verification, unavailable].some(token =>
          request.url().includes(token)
        ),
        'A token appeared in a request URL.'
      )
      const apiPath = url.pathname.replace('/companion/api', '')
      if (
        url.pathname.startsWith('/companion/api') ||
        url.pathname === '/api/token/'
      ) {
        const body =
          request.method() === 'POST' ? request.postDataJSON() : undefined
        requests.push({path: apiPath, body})
        const reply = (json, status = 200) =>
          route.fulfill({
            json,
            status,
            headers: {'access-control-allow-origin': origin.origin},
          })
        switch (apiPath) {
          case '/join/inspect':
          case '/join/verify/inspect':
            return body.token === unavailable
              ? reply({}, 410)
              : reply({available: true})
          case '/join/request':
            return reply({status: 'check_email'}, 202)
          case '/join/verify/redeem':
            passwordAttempts += 1
            return passwordAttempts === 1
              ? reply({}, 422)
              : reply({username: 'join-synthetic'})
          case '/api/token/':
            return reply({}, 401)
          case '/me/identity/anchors':
            return reply({anchors: showAnchors ? [anchor] : []})
          case '/me/identity/guest-claim':
            return reply(open, 201)
          case '/guest-claims/claim-one/withdraw':
            return reply({...open, version: 2, state: 'withdrawn'})
          case '/me':
            return reply({role: 3})
          case '/queue':
            return reply({
              items: reviewItems,
              counts: {relatives: reviewItems.length},
            })
          case '/guest-claims/claim-one/confirm':
          case '/guest-claims/claim-one/reject':
            mutationOutcome = apiPath.endsWith('/confirm')
              ? 'confirmed'
              : 'rejected'
            reviewItems = []
            return reply({...open, version: 2, state: mutationOutcome})
          default:
            throw new Error(`Unexpected fixture endpoint ${apiPath}`)
        }
      }
      if (url.origin !== origin.origin) return route.abort()
      return route.continue()
    })

    const join = page.locator('grampsjs-join')
    async function visit(path, token) {
      await page.goto(new URL(path + (token ? `#${token}` : ''), origin).href)
      await join.waitFor()
      await page.waitForURL(
        url => url.pathname === path && !url.hash && !url.search
      )
    }
    async function checkFit(target) {
      assert(
        await target.evaluate(
          element => element.scrollWidth <= element.clientWidth
        )
      )
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
    }

    await visit('/join')
    await join
      .getByRole('heading', {name: 'Access is by invitation.'})
      .waitFor()
    assert.equal(await join.locator('form').count(), 0)
    await visit('/join', unavailable)
    await join
      .getByRole('heading', {name: 'Access is by invitation.'})
      .waitFor()

    await visit('/join', group)
    const heading = join.getByRole('heading', {name: 'Join the family tree'})
    await heading.waitFor()
    await heading.evaluate(element => element.focus())
    await page.keyboard.press('Tab')
    const displayName = join.getByLabel('Display name')
    assert(
      await displayName.evaluate(
        element => element.getRootNode().activeElement === element
      )
    )
    assert((await displayName.boundingBox()).height >= 44)
    await displayName.fill(applicant)
    const email = join.getByLabel('Email', {exact: true})
    await email.fill('rowan@example.test')
    await join
      .getByLabel('Who are you in the tree?')
      .fill('Synthetic introduction')
    await checkFit(join.locator('main'))
    await email.press('Enter')
    const checkEmail = join.getByRole('heading', {name: 'Check your email.'})
    await checkEmail.waitFor()
    assert(
      await checkEmail.evaluate(
        element => element.getRootNode().activeElement === element
      )
    )
    assert.equal(await join.getByText('rowan@example.test').count(), 0)
    assert.equal(
      requests.filter(entry => entry.path === '/join/request').length,
      1
    )

    await visit('/join/verify', unavailable)
    await join.getByRole('heading', {name: /This link can't be used/}).waitFor()
    await visit('/join/verify', verification)
    await join.getByRole('heading', {name: 'Set your password'}).waitFor()
    assert.equal(passwordAttempts, 0)
    await join.getByLabel('Password', {exact: true}).fill(password)
    const confirmation = join.getByLabel('Confirm password', {exact: true})
    await confirmation.fill('different')
    await confirmation.press('Enter')
    await join.getByText("Passwords don't match.").waitFor()
    assert.equal(passwordAttempts, 0)
    await confirmation.fill(password)
    await confirmation.press('Enter')
    await join.getByText('Choose a different password.').waitFor()
    await confirmation.press('Enter')
    await join.getByRole('heading', {name: 'Your account is ready.'}).waitFor()
    await join.getByText('join-synthetic', {exact: true}).waitFor()
    assert.equal(passwordAttempts, 2)
    assert.deepEqual(
      requests
        .filter(entry => entry.path === '/api/token/')
        .map(entry => entry.body),
      [{username: 'join-synthetic', password}]
    )

    // Isolate the signed views from Gramps metadata, permissions and fixtures.
    async function mount(tag, permissions, identity) {
      await page.evaluate(
        async ({tag, permissions, identity}) => {
          await customElements.whenDefined(tag)
          document
            .querySelectorAll('[data-fixture]')
            .forEach(node => node.remove())
          const view = document.createElement(tag)
          view.dataset.fixture = ''
          view.active = true
          view.appState = {
            auth: {getValidAccessToken: async () => 'synthetic-session'},
            permissions,
            identity,
            i18n: {lang: 'en', strings: {}},
          }
          document.querySelector('gramps-js').style.display = 'none'
          document.body.append(view)
        },
        {tag, permissions, identity}
      )
      return page.locator('[data-fixture]')
    }

    for (const withAnchors of [true, false]) {
      showAnchors = withAnchors
      const guest = await mount(
        'grampsjs-view-identity',
        {canViewPrivate: false},
        {verified_link: false, guest_claim: {...open, state: 'draft'}}
      )
      await guest.getByLabel('Your name').fill(applicant)
      if (withAnchors) {
        await guest
          .getByLabel('Choose a deceased ancestor')
          .selectOption(anchor.choice_id)
      } else {
        await guest.getByText('Write how you fit in instead.').waitFor()
        await guest
          .getByLabel('Tell reviewers how you fit in', {exact: true})
          .fill('Synthetic write-in')
      }
      assert.equal(
        await guest.locator('grampsjs-form-select-object').count(),
        0
      )
      assert.equal(
        await guest.getByLabel('Include my sign-up answer').isChecked(),
        false
      )
      await checkFit(guest.locator('.onboarding'))
      await guest.getByRole('button', {name: 'Submit for review'}).click()
      await guest.getByText('Waiting for review').waitFor()
      await guest.getByRole('button', {name: 'Withdraw'}).click()
      await guest.getByText('Request withdrawn').waitFor()
    }

    for (const action of ['confirm', 'reject']) {
      reviewItems = [pending]
      const review = await mount('grampsjs-view-review', {
        canEdit: true,
        canViewPrivate: true,
      })
      await review.getByRole('button', {name: /Rowan Finch/}).click()
      await review.getByText('Ancestor only').waitFor()
      await review.getByText(pending.note, {exact: true}).waitFor()
      assert.equal(
        await review.getByText('Synthetic private note', {exact: true}).count(),
        0
      )
      await checkFit(review.locator('.selection'))
      const confirm = review.getByRole('button', {
        name: 'Confirm and grant Member access',
      })
      assert(await confirm.isDisabled())
      if (action === 'confirm') {
        await review.locator('grampsjs-form-select-object').evaluate(picker => {
          picker.dispatchEvent(
            new CustomEvent('select-object:changed', {
              detail: {
                objects: [
                  {object: {handle: 'actual-person', _name: 'Rowan Finch'}},
                ],
              },
            })
          )
        })
        await confirm.click()
      } else {
        await review.getByRole('button', {name: 'Reject'}).click()
      }
      await review.getByText('No changes in this view.').waitFor()
      assert.equal(
        mutationOutcome,
        action === 'confirm' ? 'confirmed' : 'rejected'
      )
    }

    const member = await mount('grampsjs-view-review', {
      canEdit: false,
      canViewPrivate: true,
    })
    await member
      .getByText('You do not have access to the review queue.')
      .waitFor()
    assert.equal(await member.getByText(pending.note).count(), 0)
    console.log(
      `U6 synthetic UI passed at ${viewport.width}×${viewport.height}`
    )
  } finally {
    await context.close()
  }
} finally {
  await browser.close()
}
