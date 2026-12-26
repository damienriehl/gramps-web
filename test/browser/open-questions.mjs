// Serve the preview with web-dev-server first. Use the local Playwright install.
import assert from 'node:assert/strict'

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch()
const preview = 'http://127.0.0.1:8001/test/browser/open-questions.html'
try {
  const page = await browser.newPage({
    viewport: {width: 360, height: 800},
    reducedMotion: 'reduce',
  })
  await page.route('**/*', route =>
    route.request().url().startsWith('http://127.0.0.1:8001/')
      ? route.continue()
      : route.abort()
  )
  await page.goto(preview + '?dark')
  await page.getByRole('button', {name: 'The orchard house'}).click()
  const field = page.getByLabel('What do you know?')
  await field.fill('I have the lease.')
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    360
  )
  const sides = page.locator('.comparison > div')
  assert.ok(
    (await sides.nth(1).boundingBox()).y > (await sides.first().boundingBox()).y
  )
  await page.goBack()
  await field.waitFor({state: 'hidden'})
  await page.goForward()
  await field.waitFor()
  assert.equal(await field.inputValue(), 'I have the lease.')
  await page.getByRole('button', {name: 'Send answer'}).click()
  await page.getByText('Answer sent. An admin will read it.').waitFor()
  await page.setViewportSize({width: 900, height: 800})
  await page.goto(preview + '?admin#orchard')
  await page.getByText('All answers').waitFor()
  assert.equal(
    (await sides.nth(1).boundingBox()).y,
    (await sides.first().boundingBox()).y
  )
  const close = page.getByRole('button', {name: 'Close question'})
  await close.click()
  await page.getByLabel('Outcome').fill('1911')
  await page.getByLabel('Source').fill('Lease')
  await close.click()
  await page.getByRole('button', {name: 'Reopen question'}).click()
  await page.getByText('Question reopened.').waitFor()
} finally {
  await browser.close()
}
