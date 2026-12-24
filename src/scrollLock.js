/*
Keeps the page still behind an open picture or dialog. On a phone, the page
would otherwise scroll below the finger that moves the picture.
*/

const open = new Set()

const isOpen = layer => layer.isConnected && layer.open !== false

function update() {
  open.forEach(layer => {
    if (!isOpen(layer)) open.delete(layer)
  })
  const {style, clientWidth} = document.documentElement
  const locked = open.size > 0
  if (locked === (style.overflow === 'hidden')) return
  // the page keeps its width when its scroll bar goes away
  const gap = locked ? window.innerWidth - clientWidth : 0
  style.overflow = locked ? 'hidden' : ''
  style.paddingInlineEnd = gap > 0 ? `${gap}px` : ''
}

// `layer` holds the page while it is in the document and its `open` is true.
export function holdPage(layer) {
  open.add(layer)
  update()
}

export function releasePage(layer) {
  open.delete(layer)
  update()
}

// Every Material dialog opens a native one.
export function watchDialogs() {
  const {showModal} = HTMLDialogElement.prototype
  HTMLDialogElement.prototype.showModal = function lockAndShow() {
    showModal.call(this)
    this.addEventListener('close', () => releasePage(this), {once: true})
    holdPage(this)
  }
  // A dialog that leaves with its page sends no event.
  for (const type of ['click', 'popstate']) {
    window.addEventListener(type, () => {
      if (open.size) setTimeout(update)
    })
  }
}
