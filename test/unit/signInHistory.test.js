import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'

let push
let replace
beforeEach(() => {
  window.history.replaceState(null, '', '/map')
  push = vi.spyOn(window.history, 'pushState')
  replace = vi.spyOn(window.history, 'replaceState')
})
afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

it('adds one step for the sign-in page, however often it is drawn', () => {
  const app = {_renderLogin: () => ''}
  const draw = () =>
    GrampsJs.prototype._renderPreReadyView.call(app, {
      view: 'login',
      navigateTo: 'login',
    })
  draw()
  draw()
  expect(push.mock.calls).toEqual([[{}, '', '/login']])
  expect(replace).not.toHaveBeenCalled()
  // Back while nobody is signed in: the page of before becomes the sign-in page.
  window.history.replaceState(null, '', '/person/I1')
  replace.mockClear()
  draw()
  expect(push).toHaveBeenCalledTimes(1)
  expect(replace.mock.calls).toEqual([[{}, '', '/login']])
})
