// Boxes of an MP4 file, filled with nothing
export const file = (...pieces) => {
  const bytes = new Uint8Array(pieces.reduce((sum, p) => sum + p.length, 0))
  pieces.reduce((at, piece) => {
    bytes.set(piece, at)
    return at + piece.length
  }, 0)
  return bytes
}

export const box = (name, size = 24, {isLong = false} = {}) => {
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, isLong ? 1 : size)
  bytes.set(new TextEncoder().encode(name), 4)
  if (isLong) view.setBigUint64(8, BigInt(size))
  return bytes
}

export const fragment = (size = 400) => file(box('moof', 60), box('mdat', size))
