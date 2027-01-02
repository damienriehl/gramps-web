import {afterEach, describe, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsLightbox.js'
import '../../src/components/GrampsjsMainMenu.js'
import '../../src/components/GrampsjsMemberHome.js'
import '../../src/components/GrampsjsPerson.js'
import '../../src/components/GrampsjsSnackbar.js'
import '../../src/views/GrampsjsViewExport.js'
import '../../src/views/GrampsjsViewFamily.js'
import '../../src/views/GrampsjsViewHelp.js'
import '../../src/views/GrampsjsViewRecentBlogPosts.js'
import '../../src/views/GrampsjsViewSearch.js'
import {getSiteName, getTreeName} from '../../src/api.js'
import {appState, mount} from './companionFixtures.js'

const state = (overrides = {}) => ({
  ...appState,
  auth: {
    ...appState.auth,
    claims: {sub: 'me', permissions: ['EditOwnUser', 'ViewPrivate']},
  },
  frontendConfig: {},
  dbInfo: {},
  path: {page: 'home', pageId: '', pageId2: ''},
  apiGet: vi.fn(async () => ({data: []})),
  ...overrides,
})
const admin = {canEdit: true, canViewPrivate: true}

afterEach(() => {
  document.body.replaceChildren()
  document.head.querySelector('meta[name=application-name]')?.remove()
  window.history.replaceState(null, '', '/')
})

describe('the menu', () => {
  const hrefs = menu =>
    [...menu.renderRoot.querySelectorAll('a')].map(a => a.getAttribute('href'))

  it('is short for a Member', async () => {
    const appState = state()
    const menu = mount('grampsjs-main-menu', {appState})
    await menu.updateComplete
    expect(hrefs(menu)).toEqual([
      '/',
      '/tree',
      '/stories',
      '/search',
      '/map',
      '/medialist',
      '/my-suggestions',
      '/open-questions',
      '/bookmarks',
      '/help',
    ])
    expect(menu.renderRoot.querySelector('h2')).toBeNull()
    expect(appState.apiGet).not.toHaveBeenCalled()
  })

  it.each([{}, {canViewPrivate: true, canAdd: true}, {canViewPrivate: false}])(
    'hides activity for non-admin permissions %j',
    async permissions => {
      const menu = mount('grampsjs-main-menu', {appState: state({permissions})})
      await menu.updateComplete
      expect(hrefs(menu)).not.toContain('/activity')
    }
  )

  it('has the tools of an admin under More, the empty ones only once filled', async () => {
    let filled = false
    const appState = state({
      permissions: admin,
      apiGet: vi.fn(async url => ({
        data: filled && url.includes('Blog') ? [{handle: 'b'}] : [],
      })),
    })
    const menu = mount('grampsjs-main-menu', {appState})
    await menu.updateComplete
    expect(menu.renderRoot.querySelector('h2').textContent).toBe('More')
    expect(hrefs(menu)).toContain('/review')
    expect(hrefs(menu)).toContain('/activity')
    expect(hrefs(menu).slice(12)).toEqual([
      '/people',
      '/timeline',
      '/reports',
      '/export',
      '/recent',
      '/revisions',
    ])
    filled = true
    window.dispatchEvent(new CustomEvent('db:changed'))
    await vi.waitFor(() => expect(hrefs(menu)).toContain('/blog'))
    expect(hrefs(menu)).not.toContain('/tasks')
    expect(hrefs(menu)).not.toContain('/dna-matches')
  })
})

describe('the export page', () => {
  const page = async (permissions, server) => {
    const view = mount('grampsjs-view-export', {
      active: true,
      appState: state({permissions, dbInfo: {server}}),
    })
    await view.updateComplete
    return view.renderRoot
  }

  it('follows what the server allows', async () => {
    const member = {canViewPrivate: true}
    for (const [permissions, server, allowed] of [
      [member, {export: false}, false],
      [member, {}, false],
      [member, {export: true}, true],
      [admin, {export: true}, true],
    ]) {
      const root = await page(permissions, server)
      expect(Boolean(root.querySelector('md-filled-button'))).toBe(allowed)
      if (!allowed) {
        expect(root.textContent).toContain('Only an admin can export the tree.')
      }
    }
  })
})

describe('the home page of a Member', () => {
  const people = {
    h: {
      handle: 'h',
      gramps_id: 'I1',
      profile: {
        name_given: 'Ada',
        name_surname: 'Finch',
        primary_parent_family: {father: {}, mother: {handle: 'm'}},
      },
    },
    m: {
      handle: 'm',
      gramps_id: 'I2',
      profile: {
        name_given: 'Fern',
        name_surname: 'Oak',
        primary_parent_family: {father: {handle: 'g'}},
      },
    },
    g: {
      handle: 'g',
      gramps_id: 'I3',
      profile: {name_given: 'Otto', name_surname: 'Oak'},
    },
  }
  const apiGet = vi.fn(async url => {
    if (url.startsWith('/api/users/-/')) {
      return {data: {name: 'ada_77', full_name: 'Ada Finch'}}
    }
    if (url === '/api/news/?page=1&pagesize=100') {
      return {
        data: [
          {
            applied: true,
            timestamp: 1,
            user: {name: 'service'},
            changes: [{obj_class: 'Person', trans_type: 1, obj_handle: 'g'}],
          },
        ],
        total_count: '1',
      }
    }
    const handles = new URLSearchParams(url.split('?')[1]).get('handles')
    return {data: handles.split(',').map(handle => people[handle])}
  })
  const home = async linkedPerson => {
    const element = mount('grampsjs-member-home', {
      treeName: 'Family tree',
      appState: state({apiGet, linkedPerson}),
    })
    await vi.waitFor(() =>
      expect(element.renderRoot.querySelector('#news')).not.toBeNull()
    )
    await element.updateComplete
    return element.renderRoot
  }
  const links = root =>
    [...root.querySelectorAll('.card a, .place')].map(a =>
      a.getAttribute('href')
    )

  it('greets by name and leads to the own branch in one click', async () => {
    const root = await home({handle: 'h', gramps_id: 'I1'})
    await vi.waitFor(() =>
      expect(links(root)).toEqual([
        '/person/I1',
        '/person/I2',
        '/person/I3',
        '/search',
        '/map',
        '/medialist',
        '/person/I3',
      ])
    )
    expect(root.querySelector('h2').textContent).toBe('Family tree')
    expect(root.querySelector('.greeting').textContent.trim()).toBe(
      'Hello, Ada'
    )
    expect(
      root.querySelector('#news li').textContent.replace(/\s+/g, ' ')
    ).toContain('A relative updated the page of Otto Oak.')
    expect(root.textContent).not.toMatch(/ft-|private|ada_77|service|I\d/)
    expect(root.querySelector('#fit')).toBeNull()
  })

  it('asks someone who is not in the tree how they fit in', async () => {
    const root = await home(null)
    expect(root.querySelector('#fit a').getAttribute('href')).toBe('/identity')
    expect(root.querySelector('#my-page')).toBeNull()
    expect(root.textContent).not.toContain('main person')
  })

  it('waits with that until the link is known', async () => {
    const root = await home(undefined)
    expect(root.querySelector('#fit')).toBeNull()
  })

  it('has no blog panel without a post', async () => {
    const blog = mount('grampsjs-view-recent-blog-posts', {appState: state()})
    await blog.updateComplete
    await vi.waitFor(() => expect(blog.loading).toBe(false))
    await blog.updateComplete
    expect(blog.renderRoot.textContent.trim()).toBe('')
    expect(blog.hasAttribute('empty')).toBe(true)
  })
})

describe('the name of the tree', () => {
  it('comes from the settings and never from the database', () => {
    const dbInfo = {database: {name: 'family'}}
    expect(getTreeName({dbInfo})).toBe('Family tree')
    const meta = document.createElement('meta')
    meta.name = 'application-name'
    meta.content = 'Finch relatives'
    document.head.append(meta)
    expect(getSiteName()).toBe('Finch relatives')
    expect(getTreeName({dbInfo})).toBe('Finch relatives')
    expect(
      getTreeName({treeConfig: {'frontend.appTitle': 'The Finches'}})
    ).toBe('The Finches')
  })
})

describe('the technical leftovers on a person page', () => {
  const technical = {
    events: [{handle: 'e', gramps_id: 'E1', type: '_UPD'}],
    profiles: [{type: '_UPD'}],
    attributes: [{type: 'RIN', value: '7'}],
    notes: [],
  }
  const page = async permissions => {
    const person = mount('grampsjs-person', {
      appState: state({permissions, dbInfo: {}}),
      data: {
        handle: 'h',
        gramps_id: 'I1',
        profile: {},
        extended: {},
        backlinks: {},
      },
      technical,
    })
    await person.updateComplete
    return person.renderRoot.querySelector('.technical')
  }

  it('fold away for admins and are absent for relatives', async () => {
    expect((await page(admin)).open).toBe(false)
    expect(await page({canViewPrivate: true})).toBeNull()
  })
})

describe('the buttons of a person page', () => {
  const labels = async (permissions, death) => {
    const person = mount('grampsjs-person', {
      appState: state({permissions}),
      data: {
        handle: 'h',
        gramps_id: 'I1',
        profile: {birth: {date: '1950-08-04'}, death},
        extended: {},
        backlinks: {},
      },
    })
    await person.updateComplete
    expect(person.renderRoot.textContent).toContain('Born')
    return [...person.renderRoot.querySelectorAll('.round-button')].map(b =>
      b.textContent.trim()
    )
  }

  it('have words, and send no name of a living person to other sites', async () => {
    const member = {canViewPrivate: true}
    expect(await labels(member, {})).toEqual(['Tree', 'Map'])
    expect(await labels(admin, undefined)).toEqual(['Tree', 'Timeline', 'Map'])
    expect(await labels(member, {date: '1999'})).toEqual([
      'Tree',
      'Map',
      'Search the web',
    ])
  })
})

describe('an open picture', () => {
  it('closes on Back, and closing it takes its history entry away', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const lightbox = mount('grampsjs-lightbox', {})
    await lightbox.updateComplete
    const before = window.history.length
    lightbox.open = true
    await lightbox.updateComplete
    expect(window.history.length).toBe(before + 1)
    expect(window.history.state.lightbox).toBeTruthy()

    window.history.replaceState({}, '')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(lightbox.open).toBe(false)
    await lightbox.updateComplete
    expect(back).not.toHaveBeenCalled()

    lightbox.open = true
    await lightbox.updateComplete
    lightbox.open = false
    await lightbox.updateComplete
    expect(back).toHaveBeenCalledOnce()

    lightbox.open = true
    await lightbox.updateComplete
    lightbox.leave()
    await lightbox.updateComplete
    expect(back).toHaveBeenCalledOnce()
    back.mockRestore()
  })
})

describe('the search', () => {
  const search = async apiGet => {
    window.history.replaceState(null, '', '/search')
    const view = mount('grampsjs-view-search', {
      active: true,
      appState: state({apiGet, path: {page: 'search'}}),
    })
    await view.updateComplete
    return view
  }

  it('offers close names when nothing matches, and searches for one', async () => {
    const apiGet = vi.fn(async url =>
      url.startsWith('/api/search/suggestions/')
        ? {data: [{name: 'Ada Finch'}]}
        : url.includes('Ada')
        ? {
            data: [{object_type: 'person', object: {gramps_id: 'I1'}}],
            total_count: '1',
          }
        : {data: [], total_count: '0'}
    )
    const view = await search(apiGet)
    view._query = 'Adda Fnch'
    view._executeSearch()
    const button = () =>
      view.renderRoot.querySelector(
        '.suggestions *[class], .suggestions md-filled-tonal-button'
      )
    await vi.waitFor(() => expect(button()?.textContent).toBe('Ada Finch'))
    expect(view.renderRoot.textContent).toContain('No matches for "Adda Fnch".')
    expect(view.renderRoot.textContent).toContain('Did you mean:')
    button().click()
    await vi.waitFor(() => expect(view._totalCount).toBe(1))
    expect(view.renderRoot.querySelector('.suggestions')).toBeNull()
  })

  it('leaves technical leftovers out for relatives', async () => {
    const view = await search(async () => ({
      data: [
        {object_type: 'event', object: {type: '_UPD'}},
        {object_type: 'person', object: {gramps_id: 'I1'}},
      ],
      total_count: '2',
    }))
    view._query = 'Ada'
    view._executeSearch()
    await vi.waitFor(() => expect(view._totalCount).toBe(1))
    expect(view._data.map(hit => hit.object_type)).toEqual(['person'])
  })

  it('finds the search again after Back or a reload', async () => {
    const apiGet = vi.fn(async () => ({data: [], total_count: '0'}))
    const view = await search(apiGet)
    view._objectTypes = {...view._objectTypes, person: true}
    view._query = 'Ada'
    view._executeSearch(2)
    const {state: entry} = window.history
    expect(window.location.search).toBe('')
    view.remove()
    window.history.replaceState(entry, '', '/search')
    const again = await search(apiGet).then(async other => {
      window.history.replaceState(entry, '', '/search')
      other.active = false
      await other.updateComplete
      other.active = true
      await other.updateComplete
      return other
    })
    expect(again._query).toBe('Ada')
    expect(again._page).toBe(2)
    expect(again._objectTypes.person).toBe(true)
  })
})

it('gives relatives answers instead of software manuals', async () => {
  const view = mount('grampsjs-view-help', {active: true, appState: state()})
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain('Find someone')
  expect(view.renderRoot.textContent.replace(/\s+/g, ' ')).toContain(
    'Place locations: GeoNames and Kartverket (CC BY 4.0). Maps: OpenFreeMap, OpenMapTiles, OpenStreetMap.'
  )
  expect(view.renderRoot.innerHTML).not.toContain('grampsweb.org')
  const manuals = mount('grampsjs-view-help', {
    active: true,
    appState: state({permissions: admin}),
  })
  await manuals.updateComplete
  expect(manuals.renderRoot.querySelector('[href]')).not.toBeNull()
})

it('lets taps through a closed message', () => {
  const css = customElements
    .get('grampsjs-snackbar')
    .styles.map(style => style.cssText)
    .join('\n')
  const closed = css.match(/\.surface \{[^}]*\}/)[0]
  expect(closed).toContain('pointer-events: none')
  expect(closed).not.toMatch(/^\s*display:/m)
  const open = css.match(
    /\.surface:popover-open,\s*\.surface\[data-open\] \{[^}]*\}/
  )[0]
  expect(open).toContain('pointer-events: auto')
  expect(open).toContain('display: flex')
})

it('tells relatives what a search result is, and editors its ID', async () => {
  const data = [{object_type: 'family', object: {gramps_id: 'F1', profile: {}}}]
  for (const [permissions, text] of [
    [{canViewPrivate: true}, 'Family'],
    [admin, 'F1'],
  ]) {
    const list = mount('grampsjs-search-result-list', {
      data,
      appState: state({permissions}),
    })
    await list.updateComplete
    expect(
      list.renderRoot.querySelector('[slot=supporting-text]').textContent.trim()
    ).toBe(text)
  }
})

it('names a family by its people in the app bar, for relatives', async () => {
  const data = {
    gramps_id: 'F1',
    backlinks: {},
    extended: {},
    profile: {
      father: {name_given: 'Otto', name_surname: 'Finch'},
      mother: {name_given: 'Euphemia', name_surname: 'Birch'},
    },
  }
  for (const [permissions, title, companionFeatures] of [
    [{canViewPrivate: true}, 'Otto Finch & Euphemia Birch'],
    [admin, ''],
    [admin, 'Otto Finch & Euphemia Birch', {picture: true}],
  ]) {
    const titles = []
    const view = document.createElement('grampsjs-view-family')
    view.addEventListener('page-title:changed', e => titles.push(e.detail))
    Object.assign(view, {
      active: true,
      grampsId: 'F1',
      appState: state({
        permissions,
        companionFeatures,
        apiGet: async () => ({data: [data]}),
      }),
    })
    document.body.append(view)
    await vi.waitFor(() =>
      expect(titles.at(-1)).toEqual({page: 'family', pageId: 'F1', title})
    )
  }
})
