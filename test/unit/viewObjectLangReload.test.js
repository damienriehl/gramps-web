import {describe, it, expect, afterEach, vi} from 'vitest'

import {GrampsjsViewObject} from '../../src/views/GrampsjsViewObject.js'
import '../../src/views/GrampsjsViewCitation.js'
import '../../src/views/GrampsjsViewEvent.js'
import '../../src/views/GrampsjsViewFamily.js'
import '../../src/views/GrampsjsViewMedia.js'
import '../../src/views/GrampsjsViewNote.js'
import '../../src/views/GrampsjsViewPerson.js'
import '../../src/views/GrampsjsViewPlace.js'
import '../../src/views/GrampsjsViewRepository.js'
import '../../src/views/GrampsjsViewSource.js'

class TestViewObject extends GrampsjsViewObject {
  getUrl() {
    return `/api/people/?gramps_id=${this.grampsId}&locale=${
      this.appState.i18n.lang || 'en'
    }`
  }
}

if (!window.customElements.get('test-view-object-lang')) {
  window.customElements.define('test-view-object-lang', TestViewObject)
}

// Each apiGet call returns a promise that the test resolves by hand, so the
// order in which the responses arrive can be controlled.
function makeAppState(lang = '') {
  const pending = []
  return {
    i18n: {strings: {}, lang},
    permissions: {},
    dbInfo: {},
    settings: {},
    apiGet: vi.fn(
      url =>
        new Promise(resolve => {
          pending.push({url, resolve})
        })
    ),
    pending,
  }
}

function makeView(appState) {
  const view = document.createElement('test-view-object-lang')
  view.appState = appState
  view.grampsId = 'I0001'
  view.active = true
  document.body.appendChild(view)
  return view
}

describe('object view: data requests around the language change', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('sends one request on the first appState assignment', async () => {
    const appState = makeAppState('')
    const view = makeView(appState)
    await view.updateComplete

    expect(appState.apiGet).toHaveBeenCalledTimes(1)
    expect(appState.apiGet).toHaveBeenCalledWith(
      '/api/people/?gramps_id=I0001&locale=en'
    )
  })

  it('requests the data again when the language changes', async () => {
    const appState = makeAppState('')
    const view = makeView(appState)
    await view.updateComplete

    view.appState = {...appState, i18n: {strings: {}, lang: 'de'}}
    await view.updateComplete

    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    expect(appState.apiGet).toHaveBeenLastCalledWith(
      '/api/people/?gramps_id=I0001&locale=de'
    )
  })

  it('does not request the data again when only the strings change', async () => {
    const appState = makeAppState('de')
    const view = makeView(appState)
    await view.updateComplete

    view.appState = {
      ...appState,
      i18n: {strings: {Birth: 'Geburt'}, lang: 'de'},
    }
    await view.updateComplete

    expect(appState.apiGet).toHaveBeenCalledTimes(1)
  })

  it('shares the opening request with the English fallback and photo status updates', async () => {
    const appState = makeAppState('')
    const view = makeView({...appState, photoStatus: 'pending'})
    await view.updateComplete

    view.appState = {
      ...appState,
      i18n: {strings: {}, lang: 'en'},
      photoStatus: 'unsupported',
    }
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(1)
  })

  it.each([
    'citation',
    'event',
    'family',
    'media',
    'note',
    'person',
    'place',
    'repository',
    'source',
  ])(
    'uses one request to open the %s record while English loads',
    async type => {
      const appState = makeAppState('')
      const view = document.createElement(`grampsjs-view-${type}`)
      Object.assign(view, {appState, grampsId: 'R1', active: true})
      document.body.append(view)
      await view.updateComplete
      view.appState = {...appState, i18n: {strings: {}, lang: 'en'}}
      await view.updateComplete
      expect(appState.apiGet).toHaveBeenCalledTimes(1)
    }
  )

  it('loads a stale record once when returning while changing languages', async () => {
    const appState = makeAppState('en')
    const view = makeView(appState)
    await view.updateComplete
    view.active = false
    await view.updateComplete
    window.dispatchEvent(new Event('db:changed'))
    expect(appState.apiGet).toHaveBeenCalledTimes(1)

    view.appState = {...appState, i18n: {strings: {}, lang: 'de'}}
    view.active = true
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
  })

  it('reloads an open record after a database change', async () => {
    const appState = makeAppState('en')
    const view = makeView(appState)
    await view.updateComplete
    window.dispatchEvent(new Event('db:changed'))
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
  })

  it('rechecks the record when a photo on it changes visibility', async () => {
    const appState = makeAppState('en')
    const view = makeView(appState)
    await view.updateComplete
    appState.pending[0].resolve({
      data: [{gramps_id: 'I0001', extended: {media: [{handle: 'photo'}]}}],
    })
    await Promise.resolve()
    await view.updateComplete
    view.appState = {...appState, hiddenPhotos: {handles: [], checksums: []}}
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(1)
    view.appState = {
      ...appState,
      hiddenPhotos: {handles: ['photo'], checksums: []},
    }
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)

    appState.pending[1].resolve({error: 'Network error'})
    await Promise.resolve()
    await view.updateComplete
    expect(view._data.gramps_id).toBe('I0001')
    expect(view.loading).toBe(false)
  })

  it('handles an empty response without leaving the view with undefined data', async () => {
    const appState = makeAppState('en')
    const view = makeView(appState)
    await view.updateComplete
    appState.pending[0].resolve({data: []})
    await view.updateComplete
    await view.updateComplete
    expect(view._data).toEqual({})
    expect(view.loading).toBe(false)
    expect(view.shadowRoot.querySelector('[role="status"]')).not.toBeNull()
  })

  it('ignores a response of an earlier request that arrives late', async () => {
    const appState = makeAppState('')
    const view = makeView(appState)
    await view.updateComplete

    view.appState = {...appState, i18n: {strings: {}, lang: 'de'}}
    await view.updateComplete
    expect(appState.pending).toHaveLength(2)

    const [first, second] = appState.pending
    second.resolve({data: [{gramps_id: 'I0001', lang: 'de'}]})
    await view.updateComplete
    first.resolve({data: [{gramps_id: 'I0001', lang: 'en'}]})
    await view.updateComplete
    await new Promise(resolve => {
      setTimeout(resolve, 0)
    })

    expect(view._data).toEqual({gramps_id: 'I0001', lang: 'de'})
    expect(view.loading).toBe(false)
  })

  it('applies the response of the latest request when it arrives last', async () => {
    const appState = makeAppState('')
    const view = makeView(appState)
    await view.updateComplete

    view.appState = {...appState, i18n: {strings: {}, lang: 'de'}}
    await view.updateComplete

    const [first, second] = appState.pending
    first.resolve({data: [{gramps_id: 'I0001', lang: 'en'}]})
    await view.updateComplete
    second.resolve({data: [{gramps_id: 'I0001', lang: 'de'}]})
    await view.updateComplete
    await new Promise(resolve => {
      setTimeout(resolve, 0)
    })

    expect(view._data).toEqual({gramps_id: 'I0001', lang: 'de'})
    expect(view.loading).toBe(false)
  })

  it('requests the data again on activation after a language change while inactive', async () => {
    const appState = makeAppState('en')
    const view = makeView(appState)
    await view.updateComplete
    appState.pending[0].resolve({data: [{gramps_id: 'I0001', lang: 'en'}]})
    await new Promise(resolve => {
      setTimeout(resolve, 0)
    })

    view.active = false
    await view.updateComplete
    view.appState = {...appState, i18n: {strings: {}, lang: 'de'}}
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(1)

    view.active = true
    await view.updateComplete

    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    expect(appState.apiGet).toHaveBeenLastCalledWith(
      '/api/people/?gramps_id=I0001&locale=de'
    )
    // the data in the old language stays visible until the new one arrives
    expect(view._data).toEqual({gramps_id: 'I0001', lang: 'en'})
  })

  it('revalidates the record when reopened in the same language', async () => {
    const appState = makeAppState('en')
    const view = makeView(appState)
    await view.updateComplete
    appState.pending[0].resolve({data: [{gramps_id: 'I0001', lang: 'en'}]})
    await new Promise(resolve => {
      setTimeout(resolve, 0)
    })

    view.active = false
    await view.updateComplete
    view.active = true
    await view.updateComplete

    expect(appState.apiGet).toHaveBeenCalledTimes(2)
  })
})
