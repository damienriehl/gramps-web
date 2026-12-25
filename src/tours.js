/*
Tours are ordered lines of places on the map. The companion serves their words
and leaves out every stop that the reader may not see.
*/

import {companionRequest} from './companionApi.js'
import {makeHandle} from './util.js'

const PLACE_KEY = 'grampsjs_map_tour'
const TAB_KEY = 'grampsjs_map_tour_tab'

// How sure it is that the family was there, in the words of a reader
export const HOW_SURE = {
  documented: ['Documented', 'A record or a relative names this place.'],
  tree: ['From the family tree', 'We have found no other record yet.'],
  likely: ['Likely', 'It fits, but nothing proves it.'],
  estimated: ['Estimated', 'The exact spot is not known.'],
}

// A tour is an extra, so a companion that does not answer is no error: null.
export async function fetchTours(auth) {
  try {
    const {tours} = await companionRequest(auth, '/tours')
    return Array.isArray(tours) ? tours : []
  } catch {
    return null
  }
}

const coordinate = (profile, key) => parseFloat(profile?.[key])

// Adds the coordinates to each stop. A stop without them has no spot on the map.
export function placeTours(tours, places) {
  const byHandle = new Map(places.map(({handle, profile}) => [handle, profile]))
  return tours
    .map(tour => ({
      ...tour,
      stops: tour.stops
        .map(stop => ({
          ...stop,
          lat: coordinate(byHandle.get(stop.place), 'lat'),
          long: coordinate(byHandle.get(stop.place), 'long'),
        }))
        .filter(
          ({lat, long}) =>
            Number.isFinite(lat) && Number.isFinite(long) && (lat || long)
        ),
    }))
    .filter(({stops}) => stops.length)
}

// Stops at one spot share a mark on the map.
export function groupStops(stops) {
  const groups = new Map()
  stops.forEach((stop, index) => {
    const spot = `${stop.lat.toFixed(4)},${stop.long.toFixed(4)}`
    if (!groups.has(spot)) groups.set(spot, {...stop, indices: []})
    groups.get(spot).indices.push(index)
  })
  return [...groups.values()]
}

const distance = (a, b) =>
  Math.hypot(
    a.lat - b.lat,
    (a.long - b.long) * Math.cos((a.lat * Math.PI) / 180)
  )

// What the map shows for a stop: the way to the nearer one of its neighbors.
// Before the first stop, it shows the whole tour.
export function tourBounds(stops, index) {
  const stop = stops[index]
  const neighbors = [stops[index - 1], stops[index + 1]]
    .filter(Boolean)
    .sort((a, b) => distance(stop, a) - distance(stop, b))
  const shown = stop ? [stop, ...neighbors.slice(0, 1)] : stops
  const lats = shown.map(({lat}) => lat)
  const longs = shown.map(({long}) => long)
  return [
    [Math.min(...longs), Math.min(...lats)],
    [Math.max(...longs), Math.max(...lats)],
  ]
}

// Where the reader is, kept in this tab: {key, index}, or null outside tours.
// The key is empty on the list of tours, and the index is -1 before the start.
export function getTourPlace() {
  try {
    const {key, index} = JSON.parse(sessionStorage.getItem(PLACE_KEY)) ?? {}
    return typeof key === 'string' && Number.isInteger(index)
      ? {key, index}
      : null
  } catch {
    return null
  }
}

export function saveTourPlace(place) {
  if (place) {
    const {key, index} = place
    sessionStorage.setItem(PLACE_KEY, JSON.stringify({key, index}))
  } else sessionStorage.removeItem(PLACE_KEY)
}

// Marks the history entries of one sign-in in this tab.
export function tourTab() {
  let tab = sessionStorage.getItem(TAB_KEY)
  if (!tab) {
    tab = makeHandle()
    sessionStorage.setItem(TAB_KEY, tab)
  }
  return tab
}

// Somebody signed out, so the next relative in this tab starts afresh.
export function forgetTours() {
  sessionStorage.removeItem(PLACE_KEY)
  sessionStorage.removeItem(TAB_KEY)
}
