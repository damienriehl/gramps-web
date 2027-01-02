const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

// Width and height are those of the stored, EXIF-oriented photo. A crop
// must cover at least a tenth of each axis. Keep at least two pixels before
// rounding so the thumbnail crop cannot collapse to an empty box.
export function photoCropLimits(width, height) {
  const min = Math.max(2, Math.max(width, height) / 10)
  const max = Math.min(width, height)
  return Number.isFinite(min) && min > 0 && min <= max ? {min, max} : null
}

export function createPhotoCrop(width, height, rect) {
  const frame = {x: width / 2, y: height / 2, size: 0}
  if (!rect) return movePhotoCrop(frame, width, height, {size: Infinity})
  const [left, top, right, bottom] = rect
  const size = ((right - left) * width + (bottom - top) * height) / 200
  return movePhotoCrop(frame, width, height, {
    dx: ((left + right - 100) * width) / 200,
    dy: ((top + bottom - 100) * height) / 200,
    size,
  })
}

export function movePhotoCrop(
  frame,
  width,
  height,
  {dx = 0, dy = 0, size = frame.size}
) {
  const limits = photoCropLimits(width, height)
  if (!limits) return null
  size = clamp(size, limits.min, limits.max)
  const shift = (frame.size - size) / 2
  const x = clamp(frame.x + shift + dx, 0, width - size)
  const y = clamp(frame.y + shift + dy, 0, height - size)
  return x === frame.x && y === frame.y && size === frame.size
    ? frame
    : {x, y, size}
}

export function photoCropRect({x, y, size}, width, height) {
  return [x / width, y / height, (x + size) / width, (y + size) / height].map(
    edge => Math.round(edge * 100 + 1e-10)
  )
}

export function photoCropPixelEdges(rect, width, height) {
  return rect.map((edge, index) => {
    const value = (edge * (index % 2 ? height : width)) / 100
    const lower = Math.floor(value)
    // Pillow rounds crop boundaries to the nearest pixel, with ties to even.
    return value - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(value)
  })
}

export function canReusePhotoCrop(rect, width, height) {
  if (
    rect?.length !== 4 ||
    rect.some(edge => !Number.isInteger(edge) || edge < 0 || edge > 100)
  )
    return false
  const [left, top, right, bottom] = rect
  const across = right - left
  const down = bottom - top
  const [x1, y1, x2, y2] = photoCropPixelEdges(rect, width, height)
  return (
    across >= 10 &&
    down >= 10 &&
    Math.abs(across * width - down * height) <= width + height &&
    x2 > x1 &&
    y2 > y1
  )
}

export function photoCropAction(link) {
  // A nullable crop, even on a photo that has not been promoted, is the
  // companion's capability marker. Older responses omit the property.
  if (link?.state !== 'shown' || !Object.hasOwn(link, 'crop')) return null
  const action = link.main ? 'edit_crop' : 'make_main'
  if (!link.actions?.includes(action)) return null
  return link.main ? 'Change crop' : 'Use as main picture'
}

export function mainPhotoBody(link, crop, fromCrop) {
  return {
    person: link.handle,
    link_id: link.link_id ?? undefined,
    crop,
    from_crop: fromCrop,
  }
}

export function isPhotoCropConflict({status, code, crop}) {
  return (
    status === 409 &&
    code === 'crop_changed' &&
    (crop === null || Array.isArray(crop))
  )
}

export function mainPhotoMatches(photo, id, {person, link_id: linkId, crop}) {
  const expected = crop?.join() === '0,0,100,100' ? null : crop
  return (
    photo.id === id &&
    photo.people.some(
      link =>
        link.handle === person &&
        (linkId === undefined || link.link_id === linkId) &&
        link.state === 'shown' &&
        link.main === true &&
        (expected === null
          ? link.crop === null
          : Array.isArray(link.crop) &&
            link.crop.length === expected.length &&
            expected.every((edge, index) => link.crop[index] === edge))
    )
  )
}
