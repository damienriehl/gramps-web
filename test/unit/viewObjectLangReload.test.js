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

  renderElement() {
    return this._data.name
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

  it('retries a failed record read when English strings arrive', async () => {
    const appState = makeAppState()
    const view = makeView(appState)
    await view.updateComplete
    appState.pending[0].resolve({error: 'Temporary server error'})
    await vi.waitFor(() => expect(view.error).toBe(true))

    view.appState = {...appState, i18n: {strings: {}, lang: 'en'}}
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    expect(appState.pending[1].url).toBe(appState.pending[0].url)
    appState.pending[1].resolve({data: [{gramps_id: 'I0001'}]})
    await vi.waitFor(() => expect(view.error).toBe(false))
    expect(view._data.gramps_id).toBe('I0001')
  })

  it('discards a private reply after demotion and opens the page as a Guest', async () => {
    const appState = {
      ...makeAppState(),
      auth: {session: {}},
      permissions: {canViewPrivate: true},
    }
    const view = makeView(appState)
    await view.updateComplete

    view.appState = {...appState, permissions: {canViewPrivate: false}}
    const [before] = appState.pending
    await view.updateComplete
    before.resolve({data: [{gramps_id: 'I0001', private: true}]})
    await Promise.resolve()
    expect(view._data).toEqual({})

    view.appState = {...view.appState, i18n: {strings: {}, lang: 'en'}}
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    const after = appState.pending[1]
    expect(after.url).toBe(before.url)
    after.resolve({error: 'Not Found'})
    await vi.waitFor(() =>
      expect(view.renderRoot.textContent).toContain(
        "This page isn't available."
      )
    )
  })

  it('does not reuse a pending read after the session changes', async () => {
    const appState = {...makeAppState('en'), auth: {session: {}}}
    const view = makeView(appState)
    await view.updateComplete
    view.active = false
    await view.updateComplete

    appState.auth.session = {}
    appState.pending[0].resolve({data: [{gramps_id: 'I0001', private: true}]})
    await Promise.resolve()
    expect(view._data).toEqual({})

    view.active = true
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    expect(appState.pending[1].url).toBe(appState.pending[0].url)
  })

  it('reads again after a demotion while the record is loading', async () => {
    const auth = {
      session: {},
      claims: {permissions: ['ViewPrivate']},
      isSessionCurrent: () => true,
    }
    const appState = {...makeAppState('en'), auth}
    const view = makeView(appState)
    await view.updateComplete

    auth.claims = {permissions: []}
    appState.pending[0].resolve({
      data: [{name: 'Private record', private: true}],
    })
    await Promise.resolve()
    await view.updateComplete

    expect(view.renderRoot.textContent).not.toContain('Private record')
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    expect(appState.pending[1].url).toBe(appState.pending[0].url)

    appState.pending[1].resolve({data: [{name: 'Public record'}]})
    await vi.waitFor(() =>
      expect(view.renderRoot.textContent).toContain('Public record')
    )
    expect(view.loading).toBe(false)
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
  })

  it('waits until the view reopens after a demotion while loading', async () => {
    const appState = {
      ...makeAppState('en'),
      auth: {session: {}, isSessionCurrent: () => true},
      permissions: {canViewPrivate: true},
    }
    const view = makeView(appState)
    await view.updateComplete
    view.active = false
    view.appState = {...appState, permissions: {canViewPrivate: false}}
    await view.updateComplete

    appState.pending[0].resolve({
      data: [{name: 'Private record', private: true}],
    })
    await Promise.resolve()
    expect(appState.apiGet).toHaveBeenCalledTimes(1)
    expect(view.loading).toBe(false)

    view.active = true
    await view.updateComplete
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
    expect(view.renderRoot.textContent).not.toContain('Private record')
  })

  it('stops loading without reading again when the session expires', async () => {
    const auth = {
      session: {},
      claims: {permissions: ['ViewPrivate']},
      isSessionCurrent: vi.fn(() => true),
    }
    const appState = {...makeAppState('en'), auth}
    const view = makeView(appState)
    await view.updateComplete

    auth.claims = {permissions: []}
    auth.isSessionCurrent.mockReturnValue(false)
    appState.pending[0].resolve({
      data: [{name: 'Private record', private: true}],
    })
    await Promise.resolve()
    await view.updateComplete

    expect(view.renderRoot.textContent).not.toContain('Private record')
    expect(appState.apiGet).toHaveBeenCalledTimes(1)
    expect(view.loading).toBe(false)
  })

  it('keeps the pending read when a token refresh preserves its rights', async () => {
    const auth = {
      session: {},
      claims: {permissions: ['ViewPrivate', 'EditObject'], exp: 100},
      isSessionCurrent: () => true,
    }
    const appState = {...makeAppState('en'), auth}
    const view = makeView(appState)
    await view.updateComplete

    auth.claims = {permissions: ['EditObject', 'ViewPrivate'], exp: 200}
    appState.pending[0].resolve({data: [{name: 'Current record'}]})
    await vi.waitFor(() =>
      expect(view.renderRoot.textContent).toContain('Current record')
    )
    expect(view.loading).toBe(false)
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

  it('ignores a late reply when a newer request used the changed rights', async () => {
    const auth = {
      session: {},
      claims: {permissions: ['ViewPrivate']},
      isSessionCurrent: () => true,
    }
    const appState = {...makeAppState(''), auth}
    const view = makeView(appState)
    await view.updateComplete

    auth.claims = {permissions: []}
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
    expect(appState.apiGet).toHaveBeenCalledTimes(2)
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

  it('keeps the loaded record when reopened in the same language', async () => {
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

    expect(appState.apiGet).toHaveBeenCalledTimes(1)
  })
})
