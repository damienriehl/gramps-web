import {afterEach, expect, it, vi} from 'vitest'

import '../../src/components/GrampsjsMap.js'
import {__APIHOST__} from '../../src/api.js'

vi.mock('maplibre-gl', () => ({
  getVersion: () => 'fixture',
  setWorkerUrl: vi.fn(),
  Map: class {
    constructor({transformRequest}) {
      this.transformRequest = transformRequest
    }

    on() {}
    addControl() {}
  },
  NavigationControl: class {},
  GeolocateControl: class {},
}))

afterEach(() => localStorage.clear())

it('sends a map bearer only for media tiles and images at the configured API origin', () => {
  localStorage.setItem('access_token', 'synthetic-token')
  const map = {
    shadowRoot: {getElementById: () => ({})},
  }
  customElements.get('grampsjs-map').prototype._createMap.call(map)
  const {transformRequest} = map._map
  const media = new URL('/api/media/fixture/tile/1/2/3?jwt=old', __APIHOST__)
    .href
  const external = 'https://map.example.invalid/api/media/fixture/tile/1/2/3'
  expect(transformRequest(media, 'Tile')).toEqual({
    url: media.split('?')[0],
    headers: {Authorization: 'Bearer synthetic-token'},
  })
  expect(transformRequest(external, 'Tile')).toEqual({url: external})
  expect(transformRequest(media, 'Style')).toEqual({url: media})
  const otherPath = new URL('/api/other/', __APIHOST__).href
  expect(transformRequest(otherPath, 'Image')).toEqual({url: otherPath})
})
