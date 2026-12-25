/*
The steps of a tour in the browser's history, so that Back on a phone goes from a
story to its stop, from a stop to the list of tours, and from the list to the map.
Going from stop to stop adds no step.
*/

import {tourTab} from './tours.js'

// A traversal that leads nowhere reports nothing.
const PATIENCE = 1000

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// The steps that lead to a place, the last one being the place itself
export function tourSteps(place) {
  if (!place) return []
  const {key, index, story = false} = place
  const steps = [{key: '', index: -1}]
  if (key) steps.push({key, index})
  if (key && story) steps.push({key, index, story: true})
  return steps
}

export class TourHistory {
  constructor(host, onPlace) {
    this.onPlace = onPlace
    this._wanted = undefined
    this._going = null
    host.addController(this)
  }

  hostConnected() {
    window.addEventListener('popstate', this._handlePopState)
  }

  hostDisconnected() {
    window.removeEventListener('popstate', this._handlePopState)
    clearTimeout(this._going)
    this._going = null
  }

  // The place of the current entry. One of an earlier sign-in is none of ours.
  get place() {
    const {tour, tourTab: tab} = window.history.state ?? {}
    return tour && tab === tourTab() ? tour : null
  }

  // Makes the entries fit the place that the reader sees.
  show(place) {
    this._wanted = place
    if (this._going) return
    const steps = tourSteps(place)
    const depth = tourSteps(this.place).length
    if (steps.length < depth) {
      this._going = setTimeout(() => this._arrive(), PATIENCE)
      window.history.go(steps.length - depth)
      return
    }
    if (depth && !same(this.place, steps[depth - 1])) {
      this._write('replaceState', steps[depth - 1])
    }
    steps.slice(depth).forEach(step => this._write('pushState', step))
  }

  _write(how, tour) {
    window.history[how]({...window.history.state, tour, tourTab: tourTab()}, '')
  }

  _arrive() {
    clearTimeout(this._going)
    this._going = null
    this.show(this._wanted)
  }

  _handlePopState = () => {
    if (this._going) this._arrive()
    else this.onPlace(this.place)
  }
}
