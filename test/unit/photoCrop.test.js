import {afterEach, expect, test, vi} from 'vitest'
import '../../src/components/GrampsjsPhotoCrop.js'
import {
  createPhotoCrop,
  movePhotoCrop,
  photoCropRect,
  photoCropLimits,
  photoCropAction,
} from '../../src/photoCrop.js'
import {mount} from './companionFixtures.js'

afterEach(() => document.body.replaceChildren())

test('centers a square in the oriented bounds of a portrait and a landscape', () => {
  expect(photoCropRect(createPhotoCrop(300, 500), 300, 500)).toEqual([
    0, 20, 100, 80,
  ])
  expect(photoCropRect(createPhotoCrop(500, 300), 500, 300)).toEqual([
    20, 0, 80, 100,
  ])
})

test('fits a stored rounded rectangle to a square around its center', () => {
  expect(createPhotoCrop(333, 200, [19, 18, 58, 82])).toEqual({
    x: expect.closeTo(63.74),
    y: expect.closeTo(35.53),
    size: expect.closeTo(128.94),
  })
})

test('clamps a moved square at all four edges', () => {
  const initial = createPhotoCrop(500, 300)
  const left = movePhotoCrop(initial, 500, 300, {dx: -999, dy: -999, size: 100})
  const right = movePhotoCrop(left, 500, 300, {dx: 999, dy: 999})
  expect(photoCropRect(left, 500, 300)).toEqual([0, 0, 20, 33])
  expect(photoCropRect(right, 500, 300)).toEqual([80, 67, 100, 100])
})

test('limits zoom so each rounded span stays at least ten percent', () => {
  const width = 733
  const height = 277
  const initial = createPhotoCrop(width, height)
  expect(movePhotoCrop(initial, width, height, {size: 1000})).toEqual(initial)
  const minimum = movePhotoCrop(initial, width, height, {
    dx: 19,
    dy: -13,
    size: 1,
  })
  const [left, top, right, bottom] = photoCropRect(minimum, width, height)
  expect(right - left).toBe(10)
  expect(bottom - top).toBeGreaterThanOrEqual(10)
  expect(
    Math.abs((right - left) * width - (bottom - top) * height)
  ).toBeLessThanOrEqual(width + height)
  expect(photoCropLimits(1100, 100)).toBeNull()
})

test('requires crop support on the photo and a matching permission', () => {
  expect(photoCropAction({state: 'shown', actions: ['make_main']})).toBeNull()
  expect(
    photoCropAction({state: 'suggested', crop: null, actions: []})
  ).toBeNull()
  expect(
    photoCropAction({state: 'shown', crop: null, actions: ['make_main']})
  ).toBe('Use as main picture')
  expect(
    photoCropAction({
      state: 'shown',
      main: true,
      crop: null,
      actions: ['edit_crop'],
    })
  ).toBe('Change crop')
})

test('keyboard movement and zoom update the crop and announce its size', async () => {
  const editor = mount('grampsjs-photo-crop')
  const save = vi.fn()
  editor.open({src: '/portrait', width: 300, height: 500}, save)
  await editor.updateComplete
  const root = editor.renderRoot
  const image = root.querySelector('#crop-area')
  image.querySelector('img').dispatchEvent(new Event('load'))
  for (const key of ['+', 'ArrowRight', 'ArrowDown']) {
    image.dispatchEvent(new KeyboardEvent('keydown', {key, cancelable: true}))
  }
  await editor.updateComplete
  expect(root.querySelector('[role=status]').textContent).toContain('91%')
  root.querySelector('#save').click()
  expect(save).toHaveBeenCalledWith([6, 24, 97, 78], {
    fromCrop: null,
    freshKey: false,
  })
})

test('cancel, whole photo and save are distinct with a stored crop', async () => {
  const editor = mount('grampsjs-photo-crop')
  const photo = {
    src: '/portrait',
    width: 300,
    height: 500,
    crop: [10, 10, 90, 58],
  }
  const root = editor.renderRoot
  const save = vi.fn()
  editor.open(photo, save)
  await editor.updateComplete
  root.querySelector('#cancel').click()
  expect(save).not.toHaveBeenCalled()
  editor.open(photo, save)
  await editor.updateComplete
  root.querySelector('#whole').click()
  expect(save).toHaveBeenLastCalledWith(null, {
    fromCrop: photo.crop,
    freshKey: false,
  })
  await editor.updateComplete
  editor.open(photo, save)
  await editor.updateComplete
  root.querySelector('#crop-area img').dispatchEvent(new Event('load'))
  await editor.updateComplete
  root.querySelector('#save').click()
  expect(save).toHaveBeenLastCalledWith(photo.crop, {
    fromCrop: photo.crop,
    freshKey: false,
  })
})

test('the frame shows the submitted rectangle and the preview uses the thumbnail pixel edges', async () => {
  const editor = mount('grampsjs-photo-crop')
  const crop = [10, 41, 90, 52]
  const save = vi.fn()
  editor.open({src: '/portrait', width: 41, height: 300, crop}, save)
  await editor.updateComplete
  const root = editor.renderRoot
  root.querySelector('#crop-area img').dispatchEvent(new Event('load'))
  await editor.updateComplete
  const frame = root.querySelector('#frame').style
  expect([frame.left, frame.top, frame.width, frame.height]).toEqual([
    '10%',
    '41%',
    '80%',
    '11%',
  ])
  const preview = root.querySelector('.preview img').style
  expect(parseFloat(preview.width)).toBeCloseTo((41 / 33) * 100)
  expect(parseFloat(preview.left)).toBeCloseTo((-4 / 33) * 100)
  expect(parseFloat(preview.top)).toBeCloseTo((-123 / 33) * 100)
  root.querySelector('#save').click()
  expect(save).toHaveBeenCalledWith(crop, {fromCrop: crop, freshKey: false})
})

test('can save a square when the prior native portrait has a non-square crop', async () => {
  const editor = mount('grampsjs-photo-crop')
  const save = vi.fn()
  editor.open(
    {
      src: '/portrait',
      width: 300,
      height: 500,
      crop: [15, 15, 85, 85],
    },
    save
  )
  await editor.updateComplete
  const root = editor.renderRoot
  root.querySelector('#crop-area img').dispatchEvent(new Event('load'))
  await editor.updateComplete
  root.querySelector('#save').click()
  expect(save).toHaveBeenCalledWith([3, 22, 97, 78], {
    fromCrop: [15, 15, 85, 85],
    freshKey: false,
  })
})

test('maximum zoom cannot submit an empty pixel crop on a small photo', async () => {
  const editor = mount('grampsjs-photo-crop')
  const save = vi.fn()
  editor.open({src: '/tiny', width: 4, height: 4}, save)
  await editor.updateComplete
  const root = editor.renderRoot
  root.querySelector('#crop-area img').dispatchEvent(new Event('load'))
  editor._setZoom(1000)
  await editor.updateComplete
  root.querySelector('#save').click()
  const [left, top, right, bottom] = save.mock.calls[0][0]
  expect(Math.round((right * 4) / 100)).toBeGreaterThan(
    Math.round((left * 4) / 100)
  )
  expect(Math.round((bottom * 4) / 100)).toBeGreaterThan(
    Math.round((top * 4) / 100)
  )
})
