import {describe, it, expect, vi} from 'vitest'

import {Auth} from '../../src/api.js'
import {
  fetchVector,
  parseVector,
  vectorBounds,
  vectorFormat,
} from '../../src/mapVector.js'

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Style id="red">
      <LineStyle><color>ff0000ff</color><width>3</width></LineStyle>
    </Style>
    <Placemark>
      <name>Parish</name>
      <styleUrl>#red</styleUrl>
      <Polygon><outerBoundaryIs><LinearRing>
        <coordinates>8,49 9,49 9,50 8,49</coordinates>
      </LinearRing></outerBoundaryIs></Polygon>
    </Placemark>
    <Placemark>
      <name>Church</name>
      <Point><coordinates>8.5,49.5</coordinates></Point>
    </Placemark>
  </Document>
</kml>`

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="49.5" lon="8.5"><name>Church</name></wpt>
  <trk><name>Walk</name><trkseg>
    <trkpt lat="49" lon="8"></trkpt>
    <trkpt lat="50" lon="9"></trkpt>
  </trkseg></trk>
</gpx>`

describe('vectorFormat', () => {
  it('recognises KML and GeoJSON mime types', () => {
    expect(
      vectorFormat({mime: 'application/vnd.google-earth.kml+xml'})
    ).to.equal('kml')
    expect(vectorFormat({mime: 'application/geo+json'})).to.equal('geojson')
  })

  it('falls back to the file extension', () => {
    expect(vectorFormat({mime: 'text/xml', path: 'a/Parish.KML'})).to.equal(
      'kml'
    )
    expect(
      vectorFormat({mime: 'application/json', path: 'b/parish.geojson'})
    ).to.equal('geojson')
  })

  it('recognises GPX by mime type or extension', () => {
    expect(vectorFormat({mime: 'application/gpx+xml'})).to.equal('gpx')
    expect(vectorFormat({mime: 'text/xml', path: 'a/walk.GPX'})).to.equal('gpx')
  })

  it('rejects other files, including plain JSON', () => {
    expect(vectorFormat({mime: 'application/json', path: 'x.json'})).to.equal(
      null
    )
    expect(vectorFormat({mime: 'image/png', path: 'map.png'})).to.equal(null)
    expect(vectorFormat({})).to.equal(null)
  })
})

describe('parseVector', () => {
  it('converts KML with its styles', () => {
    const fc = parseVector(KML, 'kml')
    expect(fc.type).to.equal('FeatureCollection')
    expect(fc.features.map(f => f.properties.name)).to.deep.equal([
      'Parish',
      'Church',
    ])
    expect(fc.features[0].geometry.type).to.equal('Polygon')
    expect(fc.features[0].properties.stroke).to.equal('#ff0000')
    expect(fc.features[1].geometry.coordinates).to.deep.equal([8.5, 49.5])
  })

  it('wraps a bare feature or geometry', () => {
    const geometry = {type: 'Point', coordinates: [1, 2]}
    const fromGeometry = parseVector(JSON.stringify(geometry), 'geojson')
    expect(fromGeometry.features[0].geometry).to.deep.equal(geometry)
    const feature = {type: 'Feature', geometry, properties: {name: 'A'}}
    const fromFeature = parseVector(JSON.stringify(feature), 'geojson')
    expect(fromFeature.features).to.deep.equal([feature])
  })

  it('converts GPX tracks and waypoints', () => {
    const fc = parseVector(GPX, 'gpx')
    const types = fc.features.map(f => f.geometry.type).sort()
    expect(types).to.deep.equal(['LineString', 'Point'])
    expect(vectorBounds([fc])).to.deep.equal([
      [8, 49],
      [9, 50],
    ])
  })

  it('returns null for unreadable files', () => {
    expect(parseVector('{not json', 'geojson')).to.equal(null)
    expect(parseVector('{"type": "Topology"}', 'geojson')).to.equal(null)
    expect(parseVector('<kml><Document>', 'kml')).to.equal(null)
    expect(parseVector('', 'gpx')).to.equal(null)
  })
})

describe('vectorBounds', () => {
  it('spans all features and geometry types', () => {
    const fc = parseVector(KML, 'kml')
    const other = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'GeometryCollection',
            geometries: [{type: 'Point', coordinates: [10, 48]}],
          },
          properties: {},
        },
      ],
    }
    expect(vectorBounds([fc, other])).to.deep.equal([
      [8, 48],
      [10, 50],
    ])
  })

  it('returns null without coordinates', () => {
    const empty = {type: 'FeatureCollection', features: []}
    expect(vectorBounds([empty])).to.equal(null)
    expect(vectorBounds([])).to.equal(null)
  })
})

it('discards downloaded vector media after the tab changes accounts', async () => {
  localStorage.setItem('access_token', 'previous-access')
  localStorage.setItem('refresh_token', 'previous-refresh')
  const auth = new Auth()
  auth.bindToTab?.()
  const fetch = vi.fn().mockResolvedValueOnce({
    ok: true,
    text: async () => {
      localStorage.setItem('refresh_token', 'next-refresh')
      auth.invalidate?.()
      return GPX
    },
  })
  vi.stubGlobal('fetch', fetch)
  try {
    expect(
      await fetchVector({handle: 'fixture', path: 'fixture.gpx'})
    ).toBeNull()
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  } finally {
    auth.unbindFromTab?.()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})

it.each([null, 'map', 'session', 'already aborted'])(
  'combines vector fetch signals without AbortSignal.any (%s)',
  async cancelledBy => {
    const auth = new Auth()
    auth.bindToTab()
    const map = new AbortController()
    if (cancelledBy === 'already aborted') map.abort()
    vi.stubGlobal('AbortSignal', {any: undefined})
    const fetch = vi.fn(async (_, {signal}) => {
      if (cancelledBy === 'map') map.abort()
      if (cancelledBy === 'session') auth.invalidate()
      signal.throwIfAborted()
      return {ok: true, text: async () => GPX}
    })
    vi.stubGlobal('fetch', fetch)
    try {
      const result = await fetchVector(
        {handle: 'synthetic-vector', path: 'synthetic.gpx'},
        {signal: map.signal}
      )
      if (cancelledBy) {
        expect(result).toBeNull()
      } else {
        expect(result).toMatchObject({
          handle: 'synthetic-vector',
          data: {type: 'FeatureCollection'},
        })
      }
    } finally {
      auth.unbindFromTab()
      vi.unstubAllGlobals()
    }
  }
)
