import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {afterEach, expect, test, vi} from 'vitest'

afterEach(() => document.body.replaceChildren())

test('explains the reset minimum before typing and submits exactly eight characters', async () => {
  const template = readFileSync('templates/reset_password.html', 'utf8')
  const formMarkup = template.match(/<form[\s\S]*?<\/form>/)[0]
  const script = template.match(/<script>([\s\S]*?)<\/script>/)[1]
  document.body.innerHTML = formMarkup
  const fetch = vi.fn(async () => ({status: 400}))
  const translated = script.replace(
    /{{texts\.(\w+)\|tojson}}/g,
    '"Fixture status"'
  )
  runInNewContext(translated, {
    document,
    window: {location: {search: '?jwt=fixture'}},
    fetch,
    URLSearchParams,
  })
  const form = document.getElementById('form')
  const password = document.getElementById('password')
  const repeat = document.getElementById('password-repeat')
  expect(password.value).toBe('')
  expect(
    document
      .getElementById(password.getAttribute('aria-describedby'))
      ?.textContent.trim()
  ).toBe('Use at least 8 characters.')
  password.value = 'example'
  repeat.value = password.value
  form.dispatchEvent(new Event('submit', {cancelable: true}))
  expect(fetch).not.toHaveBeenCalled()
  password.value = 'examples'
  repeat.value = password.value
  form.dispatchEvent(new Event('submit', {cancelable: true}))
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(JSON.parse(fetch.mock.lastCall[1].body)).toEqual({
    new_password: 'examples',
  })
})
