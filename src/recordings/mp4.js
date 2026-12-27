// Follows the boxes of an MP4 recording while its parts come in. A player can
// use a fragment (moof and mdat) only when all of it is there, and a browser
// cuts the parts wherever the time is up.
const HEADER = 8
const LONG_HEADER = 16
const isName = bytes => bytes.every(byte => byte >= 0x20 && byte < 0x7f)

export class FragmentWalker {
  constructor() {
    // Set for good once the boxes make no sense
    this.isLost = false
    this._header = []
    this._left = 0
    this._box = ''
    this._hasIndex = false
    this._hasMoof = false
  }

  // Whether a fragment became complete within these bytes. Null when the boxes
  // cannot be read.
  add(buffer) {
    if (!(buffer instanceof ArrayBuffer)) this.isLost = true
    if (this.isLost) return null
    const bytes = new Uint8Array(buffer)
    let isWhole = false
    let at = 0
    while (at < bytes.length) {
      if (this._left) {
        const step = Math.min(this._left, bytes.length - at)
        this._left -= step
        at += step
        if (!this._left) isWhole = this._closeBox() || isWhole
      } else {
        this._header.push(bytes[at])
        at += 1
        if (!this._readHeader()) {
          this.isLost = true
          return null
        }
        // A box can be nothing but its header.
        if (this._box && !this._left) isWhole = this._closeBox() || isWhole
      }
    }
    return isWhole
  }

  // Answers false when this is no box.
  _readHeader() {
    const header = this._header
    if (header.length < HEADER) return true
    const view = new DataView(Uint8Array.from(header).buffer)
    let size = view.getUint32(0)
    if (header.length === HEADER) {
      const name = String.fromCharCode(...header.slice(4))
      const isFirst = !this._begun
      if (!isName(header.slice(4)) || (isFirst && name !== 'ftyp')) return false
      this._begun = true
      if (size === 1) return true
      // 0 stands for "until the end of the file", which nobody knows yet.
      if (size < HEADER) return false
      this._box = name
      this._left = size - HEADER
    } else {
      if (header.length < LONG_HEADER) return true
      size = Number(view.getBigUint64(8))
      if (size < LONG_HEADER || !Number.isSafeInteger(size)) return false
      this._box = String.fromCharCode(...header.slice(4, HEADER))
      this._left = size - LONG_HEADER
    }
    this._header = []
    return true
  }

  _closeBox() {
    const name = this._box
    this._box = ''
    if (name === 'moov') this._hasIndex = true
    if (name === 'moof') this._hasMoof = true
    if (name !== 'mdat') return false
    const isWhole = this._hasIndex && this._hasMoof
    this._hasMoof = false
    return isWhole
  }
}

// What of a take would play if nothing more came. `parts` are its first parts,
// in order. A fragment that ended in a part counts only up to where that part
// began: when its last pictures were taken, nobody can tell. Null means that
// the boxes could not be read.
export function playableMs(parts) {
  const sum = rows => rows.reduce((all, {ms}) => all + ms, 0)
  if (parts.every(({whole}) => whole === undefined)) return sum(parts)
  if (parts.some(({whole}) => whole === null)) return null
  return sum(
    parts.slice(
      0,
      Math.max(
        0,
        parts.findLastIndex(p => p.whole)
      )
    )
  )
}
