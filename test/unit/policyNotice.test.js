import {afterEach, expect, it} from 'vitest'
import '../../src/views/GrampsjsViewDashboard.js'

const reader = (sub, guest = false) => ({
  auth: sub ? {claims: {sub, tree: 'orchard'}} : null,
  i18n: {strings: {}, lang: 'en'},
  permissions: {canViewPrivate: !guest, canEdit: false},
  path: {page: 'home'},
})

async function notice(appState, date) {
  const element = document.createElement('grampsjs-policy-notice')
  Object.assign(element, {appState, policyDate: date})
  document.body.append(element)
  await element.updateComplete
  return element
}

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
})

it('offers a labelled notice with keyboard controls on Guest Home', async () => {
  const dashboard = document.createElement('grampsjs-view-dashboard')
  Object.assign(dashboard, {appState: reader('guest', true), active: true})
  document.body.append(dashboard)
  await dashboard.updateComplete
  const card = dashboard.renderRoot.querySelector('grampsjs-policy-notice')
  await card.updateComplete
  const root = card.renderRoot
  expect(root.querySelector('section').getAttribute('aria-label')).toBeTruthy()
  expect(root.querySelector('a').getAttribute('href')).toBe('/privacy')
  const button = root.querySelector('button')
  expect(button.tabIndex).toBe(0)
  button.focus()
  expect(root.activeElement).toBe(button)
  button.click()
  await card.updateComplete
  expect(root.querySelector('section')).toBeNull()
})

it('remembers dismissal across reload and sign-out by account and policy date', async () => {
  const card = await notice(reader('one'), '2026-12-26')
  card.renderRoot.querySelector('button').click()
  await card.updateComplete
  card.remove()
  const again = await notice(reader('one'), '2026-12-26')
  expect(again.renderRoot.querySelector('section')).toBeNull()
  again.appState = reader(null)
  await again.updateComplete
  expect(again.renderRoot.querySelector('section')).toBeNull()
  again.appState = reader('two')
  await again.updateComplete
  expect(again.renderRoot.querySelector('section')).toBeTruthy()
  again.appState = reader('one')
  await again.updateComplete
  expect(again.renderRoot.querySelector('section')).toBeNull()
  again.policyDate = '2027-01-01'
  await again.updateComplete
  expect(again.renderRoot.querySelector('section')).toBeTruthy()
})
