// Easy family adding for a relative, against synthetic API and companion replies.
// Run `API_URL= npm run build`, then
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//     node test/browser/family-picture.mjs <screenshot folder>
// BROWSER defaults to chromium. The walk serves dist/ locally and blocks
// off-origin requests. Screenshots are family-picture-<scenario>-<size>.png,
// plus family-picture-just-added-phone-reduced-motion.png and viewport
// screenshots ending in -view.png for the focused forms and save receipt.
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve, sep} from 'node:path'

const [folder] = process.argv.slice(2)
assert(folder, 'Name a folder for the screenshots.')
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const engine = playwright[process.env.BROWSER ?? 'chromium']
assert(engine, 'Set BROWSER to chromium, firefox, or webkit.')
await mkdir(folder, {recursive: true})

const person = (id, key, given, surname, gender, born) => ({
  handle: `walk-person-${key}`,
  gramps_id: `I-${id}`,
  name_given: given,
  name_surname: surname,
  gender,
  ...(born && {birth: {date: String(born)}}),
})
const nora = person(1001, 'nora', 'Nora', 'Ruiz', 0, 1984)
const mateo = person(1002, 'mateo', 'Mateo', 'Reed', 1, 1983)
const iona = person(1003, 'iona', 'Iona', 'Hart', 0, 1961)
const tess = person(1004, 'tess', 'Tess', 'Ruiz', 0, 1958)
const felix = person(1005, 'felix', 'Felix', 'Ruiz', 1, 1956)
const iris = person(1006, 'iris', 'Iris', 'Reed', 0, 2012)
const lucas = person(1007, 'lucas', 'Lucas', 'Reed', 1, 2015)
const ash = person(1008, 'ash', 'Ash', 'Hart', 2, 1992)
const mary = person(1009, 'mary', 'Mary Ann', 'Van Dyke', 2)
const wren = person(1010, 'wren', 'Wren', 'Reed', 2, 2017)

const family = (id, key, mother, father, children) => ({
  handle: `walk-family-${key}`,
  gramps_id: `F-${id}`,
  father,
  mother,
  children,
})
const primary = family(1001, 'primary', iona, null, [nora])
const otherParents = {
  ...family(1002, 'other-parents', tess, felix, [nora]),
  child_ref_list: [{ref: nora.handle, frel: 'Adopted', mrel: 'Adopted'}],
}
const half = family(1003, 'half', iona, null, [ash])
const couple = family(1004, 'couple', nora, mateo, [iris, lucas])

const familyRecord = ({
  handle,
  gramps_id,
  mother,
  father,
  children,
  child_ref_list = children.map(child => ({ref: child.handle})),
}) => ({
  handle,
  gramps_id,
  father_handle: father?.handle ?? null,
  mother_handle: mother?.handle ?? null,
  child_ref_list,
  profile: {father, mother, children},
  extended: {father, mother, children},
})

function tree(added, extra = [], wideTree = false) {
  const older = [
    person(1011, 'mira', 'Mira', 'Hart', 0, 1938),
    person(1012, 'fern', 'Fern', 'Hart', 0, 1914),
    person(1013, 'ada', 'Ada', 'Hart', 0, 1892),
  ]
  const families = [
    primary,
    ...(wideTree
      ? older.map((parent, i) =>
          family(1010 + i, `older-${i}`, parent, null, [
            i ? older[i - 1] : iona,
          ])
        )
      : []),
    otherParents,
    half,
    {
      ...couple,
      children: [...couple.children, ...(added ? [mary] : []), ...extra],
    },
  ]
  const people = [
    nora,
    mateo,
    iona,
    tess,
    felix,
    iris,
    lucas,
    ash,
    ...(wideTree ? older : []),
    ...(added ? [mary] : []),
    ...extra,
  ].map(profile => {
    const {handle, gramps_id, gender, name_given, name_surname} = profile
    const own = families.filter(f =>
      [f.mother?.handle, f.father?.handle].includes(handle)
    )
    const parents = families.filter(f =>
      f.children.some(child => child.handle === handle)
    )
    return {
      handle,
      gramps_id,
      gender,
      primary_name: {
        first_name: name_given,
        surname_list: [{surname: name_surname}],
      },
      alternate_names: [],
      family_list: own.map(f => f.handle),
      parent_family_list: parents.map(f => f.handle),
      media_list: [],
      event_ref_list: [],
      profile: {
        ...profile,
        families: own,
        primary_parent_family: parents[0] ?? {},
        other_parent_families: parents.slice(1),
      },
      extended: {
        families: own.map(familyRecord),
        ...(parents.length && {
          primary_parent_family: familyRecord(parents[0]),
        }),
        parent_families: parents.map(familyRecord),
      },
      backlinks: {},
    }
  })
  return {people, families: families.map(familyRecord)}
}

const token = admin =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub: 'nora',
      tree: 'synthetic-tree',
      exp: 9999999999,
      permissions: ['ViewPrivate', ...(admin ? ['EditObject'] : [])],
    })
  ).toString('base64url')}.fixture`

const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const root = resolve('dist')
const index = await readFile(join(root, 'index.html'))
const server = createServer(async (request, response) => {
  const {pathname} = new URL(request.url, 'http://localhost')
  const file = extname(pathname) ? resolve(join(root, pathname)) : ''
  const content =
    file.startsWith(root + sep) && (await readFile(file).catch(() => null))
  response.setHeader(
    'Content-Type',
    content ? types[extname(file)] ?? 'application/octet-stream' : 'text/html'
  )
  response.end(content || index)
})
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
const origin = `http://127.0.0.1:${server.address().port}`

const childDraft = {
  kind: 'birth',
  person: nora.handle,
  family: couple.handle,
  field: 'children',
  value: {},
  new_person: {name: {first_name: 'Mary Ann', surname: 'Van Dyke'}},
  source: 'I know from a family story.',
  ask_namesakes: true,
}
const savedItem = applied => ({
  id: 'walk-item-child',
  revision: 1,
  origin: 'relative',
  kind: 'birth',
  person: {handle: nora.handle, name: 'Nora Ruiz'},
  family: couple.handle,
  field: 'children',
  proposed: 'Mary Ann Van Dyke',
  conflict: false,
  source: childDraft.source,
  confidence: 2,
  author: {username: 'nora', relation: 'mother'},
  created_at: '2026-12-16T18:00:00Z',
  state: applied ? 'applied' : 'pending',
  parked: null,
  agreements: {count: 1, needed: 2, names: [], mine: false},
  notes: [],
  mine: true,
  actions: applied ? ['undo'] : [],
})
const waitingDeath = {
  ...savedItem(true),
  id: 'walk-death',
  kind: 'death',
  field: 'died',
  proposed: 'February 1950',
  mine: false,
  awaiting_confirmation: true,
  open_disagreements: 0,
  actions: ['agree'],
}

function answerCompanion(path, request, scenario, state) {
  const method = request.method()
  const applied = scenario !== 'pending'
  if (method === 'GET') {
    const identity = {verified_link: true, required: false}
    if (path === '/me') {
      state.profileRead = true
      return {
        json: {
          ...identity,
          person_handle:
            scenario === 'kin-confirmation' ? mateo.handle : nora.handle,
          features: {
            picture: scenario !== 'switch-off',
            several: scenario === 'several-children',
            checks: scenario === 'gentle-checks',
            gaps: scenario === 'gap-question',
            speaking: scenario === 'dictation',
          },
        },
      }
    }
    if (path === '/me/identity') return {json: identity}
    if (scenario === 'kin-confirmation') {
      if (path === '/me/confirmations')
        return {json: {confirmed: true, person_confirmed: true}}
      if (path === '/items/walk-death')
        return {
          json: {
            item: waitingDeath,
            disagreements: [],
            discussion: {can_post: true},
          },
        }
      if (path === `/people/${nora.handle}/items`)
        return {json: {items: state.agreed ? [] : [waitingDeath]}}
    }
    if (scenario === 'gap-question' && path === `/people/${nora.handle}/gap`)
      return {
        json: {
          gap: state.skipped
            ? null
            : {
                person: nora.handle,
                fact: 'birth_year',
                label: 'What year was Nora born?',
              },
        },
      }
    if (path === `/people/${nora.handle}/items`)
      return {json: {items: state.pending ? [state.pending] : []}}
    if (path === `/people/${nora.handle}/claims`) return {json: {claims: []}}
  }
  if (
    scenario === 'kin-confirmation' &&
    method === 'POST' &&
    path === '/items/walk-death/agree'
  ) {
    assert.equal(request.postDataJSON().revision, waitingDeath.revision)
    state.agreed = true
    return {
      json: {
        item: {...waitingDeath, actions: [], awaiting_confirmation: false},
      },
    }
  }
  if (
    scenario === 'gap-question' &&
    method === 'POST' &&
    path === `/people/${nora.handle}/gap/skip`
  ) {
    assert.deepEqual(request.postDataJSON(), {
      person: nora.handle,
      fact: 'birth_year',
    })
    state.skipped = true
    return {status: 204}
  }
  if (method === 'POST' && path === '/items/outcome') {
    const preview = request.postDataJSON()
    if (scenario === 'gentle-checks' && preview.value === '1953') {
      assert.equal(preview.family, couple.handle)
      return {
        json: {
          outcome: 'applied',
          checks: [
            {
              code: 'birth_after_mothers_death',
              status: 'warning',
              message: 'The child’s birth is dated after the mother’s death.',
              fix: 'Check the child’s birth date and the mother’s death date.',
            },
          ],
        },
      }
    }
    return {
      json: applied ? {outcome: 'applied'} : {outcome: 'votes', needed: 1},
    }
  }
  if (
    scenario === 'several-children' &&
    method === 'POST' &&
    /^\/items\/[^/]+\/reverse$/.test(path)
  ) {
    const key = path.split('/')[2]
    const child = state.batchSaved.get(key)
    assert(child)
    state.batchSaved.delete(key)
    if (child === mary) state.added = false
    else state.extra = []
    return {
      json: {
        item: {...savedItem(true), id: key, state: 'reversed', actions: []},
      },
    }
  }
  if (method === 'POST' && ['/items/validate', '/items'].includes(path)) {
    if (scenario === 'several-children') {
      const body = request.postDataJSON()
      assert.equal(body.family, couple.handle)
      const first = body.new_person.name.first_name
      if (path === '/items/validate') {
        state.validations++
        return {
          json:
            first === 'Lucas'
              ? {
                  namesakes: [
                    {handle: lucas.handle, name: 'Lucas Reed', role: 'child'},
                  ],
                }
              : {},
        }
      }
      assert(['Mary Ann', 'Wren'].includes(first))
      const key = request.headers()['idempotency-key']
      assert(key && !state.keys.has(key))
      state.keys.add(key)
      state.saves++
      const child = first === 'Mary Ann' ? mary : wren
      state.batchSaved.set(key, child)
      if (first === 'Mary Ann') state.added = true
      else state.extra = [wren]
      return {
        status: 201,
        json: {
          item: {...savedItem(true), id: key},
          applied: true,
          created: child.handle,
        },
      }
    }
    if (scenario === 'admin-details') {
      const draft = request.postDataJSON()
      assert.equal(draft.kind, 'parent')
      assert.equal(draft.person, nora.handle)
      assert.equal(draft.family, primary.handle)
      assert.deepEqual(draft.new_person.name, {
        first_name: 'Aster',
        surname: 'Reed',
      })
      if (path === '/items/validate') {
        state.validations++
        return {json: {}}
      }
      state.saves++
      assert(request.headers()['idempotency-key'])
      return {
        status: 201,
        json: {
          item: {...savedItem(true), kind: 'parent', proposed: 'Aster Reed'},
          applied: true,
        },
      }
    }
    assert.deepEqual(
      request.postDataJSON(),
      scenario === 'gentle-checks'
        ? {...childDraft, value: {date: '1953'}}
        : childDraft,
      `${path}: child draft`
    )
    if (path === '/items/validate') {
      state.validations++
      return {json: {}}
    }
    assert.equal(state.validations, 1, 'Validate the child before saving')
    assert(
      request.headers()['idempotency-key'],
      'Child save needs an idempotency key'
    )
    state.saves++
    const item = savedItem(applied)
    if (applied) state.added = true
    else state.pending = item
    return {
      status: 201,
      json: {item, applied, ...(applied && {created: mary.handle})},
    }
  }
  return {status: 404, json: {error: 'synthetic_route_not_found'}}
}

function answer(url, request, scenario, state) {
  const {pathname, searchParams} = url
  if (
    scenario === 'dictation' &&
    pathname.startsWith('/recordings/api/dictations')
  ) {
    const method = request.method()
    assert(request.headers().authorization?.startsWith('Bearer '))
    if (method === 'POST') {
      assert.equal(pathname, '/recordings/api/dictations')
      assert.equal(request.headers()['content-type'], 'audio/webm;codecs=opus')
      assert.equal(request.postDataBuffer().toString(), 'synthetic clip')
      state.recorded = true
      return {status: 201, json: {id: 'walk-dictation'}}
    }
    assert.equal(pathname, '/recordings/api/dictations/walk-dictation')
    if (method === 'DELETE') {
      state.deletedClip = true
      return {status: 204}
    }
    assert.equal(method, 'GET')
    return {
      json: {state: 'done', text: 'My son Lucas Daniel, born May 3, 2012.'},
    }
  }
  if (pathname.startsWith('/companion/api/'))
    return answerCompanion(
      pathname.slice('/companion/api'.length),
      request,
      scenario,
      state
    )

  const {people, families} = tree(state.added, state.extra, scenario === 'tree')
  if (pathname === '/api/token/refresh/')
    return {json: {access_token: token(scenario === 'admin-details')}}
  if (pathname === '/api/metadata/') {
    return {
      json: {
        gramps_webapi: {version: '3.27.0'},
        database: {
          schema: '21.0.0',
          actual_schema: '21',
          name: 'The Reed family',
        },
        locale: {language: 'en'},
        search: {},
        object_counts: {people: people.length, families: families.length},
        default_person: null,
      },
    }
  }
  if (pathname === '/api/users/-/') {
    return {
      json: {
        name: 'nora',
        full_name: 'Nora Ruiz',
        role: 3,
        person_handle:
          scenario === 'kin-confirmation' ? mateo.handle : nora.handle,
      },
    }
  }
  if (pathname === '/api/trees/-/config') return {json: {}}
  if (pathname === `/api/people/${nora.handle}/timeline`) return {json: []}
  if (pathname === '/api/people/' || pathname === '/api/families/') {
    const records = pathname === '/api/people/' ? people : families
    const id = searchParams.get('gramps_id')
    const handles = searchParams.get('handles')?.split(',')
    return {
      json: records.filter(
        record =>
          (!id || record.gramps_id === id) &&
          (!handles || handles.includes(record.handle))
      ),
    }
  }
  if (pathname.startsWith('/api/people/')) {
    const found = people.find(p => p.handle === pathname.split('/')[3])
    return found ? {json: found} : {status: 404, json: {}}
  }
  return {json: []}
}

const WAIT = 20000
const JOBS = Math.max(1, Number(process.env.JOBS) || 4)
const phone = {width: 390, height: 844}
const wide = {width: 1280, height: 900}
const scenarios = [
  'picture',
  'child-form',
  'sibling-form',
  'just-added',
  'pending',
  'death-check',
  'switch-off',
  'admin-details',
  'several-children',
  'gentle-checks',
  'gap-question',
  'kin-confirmation',
  'dictation',
  'tree',
]
const selectedScenarios = process.env.SCENARIO
  ? scenarios.filter(scenario => scenario === process.env.SCENARIO)
  : scenarios
assert(selectedScenarios.length, 'Choose a known SCENARIO.')

async function captureFocusedView(page, target, path) {
  await target.waitFor()
  const {top, bottom, barBottom, viewportBottom} = await target.evaluate(
    node => {
      const bar = document
        .querySelector('gramps-js')
        .shadowRoot.querySelector('grampsjs-app-bar')
      const rect = node.getBoundingClientRect()
      return {
        top: rect.top,
        bottom: rect.bottom,
        barBottom: bar.getBoundingClientRect().bottom,
        viewportBottom: window.innerHeight,
      }
    }
  )
  assert(
    top >= barBottom,
    `Focused target starts at ${top}, app bar ends at ${barBottom}`
  )
  assert(
    bottom <= viewportBottom,
    'The whole focused target fits in the viewport'
  )
  await page.screenshot({path})
}

async function captureWalkState(page, path) {
  if (page.viewportSize().width === phone.width) await checkPhone(page)
  await page.screenshot({path})
}

async function showScenario(page, scenario, viewPath) {
  if (scenario === 'tree') {
    const chart = page.locator('grampsjs-tree-chart')
    const strip = page.locator('#family-slots')
    const button = strip.getByRole('button', {name: 'Add Nora’s father'})
    const label = await button.innerText()
    assert.equal(label.trim(), 'Add Nora’s father')
    const inspectButton = async control => {
      await control.scrollIntoViewIfNeeded()
      const metrics = await control.evaluate(el => {
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const range = document.createRange()
        range.selectNodeContents(el)
        const lines = [...range.getClientRects()]
        return {
          fits:
            box.left >= 0 &&
            box.right <= window.innerWidth &&
            box.top >= 0 &&
            box.bottom <= window.innerHeight,
          width: box.width,
          height: box.height,
          textFits:
            lines.length > 0 &&
            lines.every(
              rect =>
                rect.left >= box.left &&
                rect.right <= box.right &&
                rect.top >= box.top &&
                rect.bottom <= box.bottom
            ),
          hit:
            el
              .getRootNode()
              .elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2
              ) === el,
          fontSize: parseFloat(style.fontSize),
          borderStyle: style.borderTopStyle,
          tabIndex: el.tabIndex,
        }
      })
      assert(
        metrics.fits &&
          metrics.hit &&
          metrics.textFits &&
          metrics.width >= 44 &&
          metrics.height >= 44,
        `Family box must have a visible label and a 44 px hit area: ${JSON.stringify(
          metrics
        )}`
      )
      assert.equal(metrics.borderStyle, 'dashed')
      assert.equal(metrics.tabIndex, 0)
      if (viewPath.includes('phone-big')) assert(metrics.fontSize >= 30)
    }
    const content = chart.locator('#chart-content')
    const scale = () => content.evaluate(element => element.getCTM().a)
    const waitForScaleBelow = maximum =>
      page.waitForFunction(
        ({element, maximum}) => element.getCTM()?.a < maximum,
        {element: chartContent, maximum}
      )
    const chartContent = await content.elementHandle()
    await inspectButton(button)
    await page.getByRole('button', {name: 'Fit to window'}).click()
    if (page.viewportSize().width === phone.width)
      await waitForScaleBelow(0.595)
    await inspectButton(button)
    const fitted = await scale()
    await page.keyboard.press('-')
    await waitForScaleBelow(fitted * 0.9)
    for (const control of await strip.getByRole('button').all())
      await inspectButton(control)

    await button.press('Enter')
    const dialog = page.getByRole('dialog', {name: 'Add Nora’s father'})
    await dialog.waitFor()
    const form = page.locator('#tree-slot-dialog grampsjs-slot-form')
    await form.getByRole('heading', {name: 'New: Nora’s father'}).waitFor()
    await captureFocusedView(
      page,
      form.locator('#slot-heading:focus'),
      viewPath
    )
    await form.getByRole('button', {name: 'Cancel', exact: true}).click()
    await button.and(strip.locator('button:focus')).waitFor()
    await button.click()
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state: 'hidden'})
    return
  }
  const picture = page.locator('grampsjs-family-picture')
  if (scenario === 'switch-off') {
    await page.waitForFunction(
      () =>
        document.querySelector('gramps-js')?.appState?.companionFeatures
          ?.picture === false
    )
    const legacy = page.locator('grampsjs-relationships')
    for (const [relative, name] of [
      [mateo, 'Mateo Reed'],
      [iris, 'Iris Reed'],
    ]) {
      await legacy
        .locator(`md-list-item[href="/person/${relative.gramps_id}"]`)
        .filter({hasText: name})
        .waitFor()
    }
    await page
      .locator('grampsjs-companion-suggest')
      .getByText('Suggest a change', {
        exact: true,
      })
      .waitFor()
    assert.equal(
      await picture.count(),
      0,
      'The switch-off view shows legacy relationships'
    )
    return
  }

  const childSlot = picture.getByText('+ Add their child', {exact: true})
  const siblingSlot = picture.getByText('+ Add a brother or sister', {
    exact: true,
  })
  const form = picture.locator('grampsjs-slot-form')
  const receipt = picture.locator('grampsjs-just-added')
  const coupleGroup = picture.getByRole('group', {name: 'Nora and Mateo'})
  const siblings = picture.getByRole('region', {name: 'Brothers and sisters'})
  await siblings.getByText('Ash Hart', {exact: true}).waitFor()
  if (scenario === 'kin-confirmation') {
    const death = page.locator('grampsjs-companion-overlays[data-fact="death"]')
    await death
      .getByText('Can you confirm that Nora Ruiz has died?', {exact: true})
      .waitFor()
    const agree = death.getByRole('button', {
      name: 'Yes, that’s right',
      exact: true,
    })
    await agree.waitFor()
    assert.equal(
      await death.getByRole('button', {name: 'Agree', exact: true}).count(),
      0
    )
    await death
      .getByRole('button', {name: 'That’s not right', exact: true})
      .click()
    await death.getByRole('textbox', {name: 'What looks wrong?'}).waitFor()
    await captureWalkState(page, viewPath)
    await death.getByRole('button', {name: 'Cancel', exact: true}).click()
    await agree.click()
    await agree.waitFor({state: 'detached'})
    return
  }

  if (scenario === 'admin-details') {
    const familyDetails = coupleGroup.getByRole('link', {
      name: 'More details for Nora and Mateo',
    })
    assert.equal(
      await familyDetails.getAttribute('href'),
      `/family/${couple.gramps_id}/edit`
    )
    await picture.getByRole('button', {name: 'Add Nora’s father'}).click()
    await form.locator('[name="fullName"] input').fill('Aster Reed')
    await form.getByRole('button', {name: 'Family story', exact: true}).click()
    await form
      .getByRole('button', {name: 'Save to the tree', exact: true})
      .click()
    await receipt.getByRole('button', {name: 'Undo', exact: true}).waitFor()
    const more = picture.getByRole('button', {name: 'More details about Nora'})
    await more.waitFor()
    await captureWalkState(page, viewPath)
    await more.click()
    await page.locator('grampsjs-relationships[edit]').waitFor()
    await page.goto(`/family/${couple.gramps_id}/edit`)
    const editor = page.locator('grampsjs-family[edit]')
    await editor.waitFor()
    const editorButtons = await editor
      .locator('.parent-actions.picture-editor md-icon-button')
      .all()
    const labels = await Promise.all(
      editorButtons.map(button => button.getAttribute('aria-label'))
    )
    assert.equal(labels.length, 6)
    assert.equal(new Set(labels).size, labels.length)
    await page.goto(`/person/${nora.gramps_id}`)
    await picture
      .getByRole('button', {name: 'More details about Nora'})
      .waitFor()
    return
  }
  assert.equal(
    await picture.getByText('More details', {exact: true}).count(),
    0
  )
  if (scenario === 'several-children') {
    await coupleGroup
      .getByRole('button', {
        name: 'Add several children of Nora and Mateo',
      })
      .click()
    const several = picture.locator('grampsjs-several-children')
    await several.getByRole('button', {name: 'Add a row', exact: true}).click()
    await several.getByRole('button', {name: 'Add a row', exact: true}).click()
    const rows = several.locator('grampsjs-slot-form')
    for (const [index, name, year] of [
      [0, 'Mary Ann Van Dyke', '2016'],
      [1, 'Lucas Reed', '2015'],
      [2, 'Wren Reed', '2017'],
    ]) {
      await rows.nth(index).locator('[name="fullName"] input').fill(name)
      await rows.nth(index).locator('[name="date"] input').fill(year)
    }
    await several
      .getByRole('button', {name: 'Family story', exact: true})
      .click()
    await several
      .getByRole('button', {name: 'Save children', exact: true})
      .click()
    await rows
      .nth(0)
      .getByText('Mary Ann Van Dyke was added.', {exact: true})
      .waitFor()
    await rows.nth(2).getByText('Wren Reed was added.', {exact: true}).waitFor()
    const question = rows.nth(1).getByRole('status', {name: 'Child 2'})
    await question
      .getByText('Is this the same person?', {exact: true})
      .waitFor()
    await question.and(page.locator(':focus')).waitFor()
    if (page.viewportSize().width === phone.width) await checkPhone(page)
    await captureFocusedView(page, question, viewPath)
    await rows
      .nth(1)
      .getByRole('button', {name: 'Leave this child out'})
      .click()
    await several.getByRole('button', {name: 'Done', exact: true}).click()
    for (const child of [mary, wren]) {
      const card = coupleGroup.locator(
        `a.card[href="/person/${child.gramps_id}"]`
      )
      await card.getByText('Just added', {exact: true}).waitFor()
      const receipt = picture.locator('grampsjs-just-added').filter({
        hasText: `${child.name_given} is now Nora and Mateo’s child.`,
      })
      await receipt.getByRole('button', {name: 'Undo', exact: true}).waitFor()
    }
    assert.equal(
      await coupleGroup.getByRole('link', {name: 'Lucas Reed'}).count(),
      1
    )
    for (const child of [mary, wren]) {
      const receipt = picture.locator('grampsjs-just-added').filter({
        hasText: `${child.name_given} is now Nora and Mateo’s child.`,
      })
      await receipt.getByRole('button', {name: 'Undo', exact: true}).click()
      const dialog = picture.getByRole('dialog')
      await dialog.getByRole('button', {name: 'Undo', exact: true}).click()
      await coupleGroup
        .locator(`a.card[href="/person/${child.gramps_id}"]`)
        .waitFor({
          state: 'detached',
        })
    }
    return
  }
  assert.equal(
    await picture.getByText('Add several children', {exact: true}).count(),
    0
  )

  if (scenario === 'picture') {
    const parents = picture.getByRole('region', {name: 'Parents'})
    const primaryGroup = parents.getByRole('group', {
      name: 'Parents',
      exact: true,
    })
    const adoptiveGroup = parents.getByRole('group', {name: 'Adoptive parents'})
    await primaryGroup.getByText('Iona Hart', {exact: true}).waitFor()
    await primaryGroup
      .getByRole('button', {name: 'Add Nora’s father'})
      .waitFor()
    await adoptiveGroup
      .getByRole('heading', {name: 'Adoptive parents'})
      .waitFor()
    for (const name of ['Tess Ruiz', 'Felix Ruiz'])
      await adoptiveGroup.getByText(name, {exact: true}).waitFor()
    assert.deepEqual(
      await parents
        .getByRole('group')
        .evaluateAll(groups =>
          groups.map(group => group.getAttribute('aria-label'))
        ),
      ['Parents', 'Adoptive parents']
    )
    await siblings
      .locator(`a[href="/person/${ash.gramps_id}"]`)
      .getByText('Same mother', {exact: true})
      .waitFor()
    for (const name of ['Mateo Reed', 'Iris Reed', 'Lucas Reed'])
      await coupleGroup.getByText(name, {exact: true}).waitFor()
    await childSlot.waitFor()
    await siblingSlot.waitFor()
    await picture
      .getByRole('button', {name: 'Add a partner for Nora'})
      .waitFor()
    return
  }
  if (scenario === 'sibling-form') {
    await siblingSlot.click()
    await captureFocusedView(
      page,
      form.locator('#slot-heading:focus'),
      viewPath
    )
    await form
      .locator('md-outlined-text-field[name="fullName"] input')
      .fill('Clara Ruiz')
    await form
      .getByText('First name: Clara · Last name: Ruiz', {exact: true})
      .waitFor()
    await form
      .getByText('Same mother and father as Nora?', {exact: true})
      .waitFor()
    for (const name of [
      'Yes',
      'Only the same mother',
      'Only the same father',
      'I’m not sure',
    ])
      await form.getByRole('button', {name, exact: true}).waitFor()
    return
  }
  if (scenario === 'death-check') {
    await picture
      .getByRole('button', {name: 'Fix something', exact: true})
      .click()
    await picture
      .getByRole('button', {name: 'Report a death', exact: true})
      .click()
    await form.getByRole('heading', {name: 'Has Nora Ruiz died?'}).waitFor()
    await form.getByRole('button', {name: 'Yes', exact: true}).waitFor()
    await form.getByRole('button', {name: 'Cancel', exact: true}).waitFor()
    assert.equal(
      await form.locator('form').count(),
      0,
      'A death starts at the named check'
    )
    return
  }

  await childSlot.click()
  if (scenario === 'child-form')
    await captureFocusedView(
      page,
      form.locator('#slot-heading:focus'),
      viewPath
    )
  await form
    .getByRole('heading', {name: 'New child of Nora and Mateo'})
    .waitFor()
  if (scenario === 'dictation') {
    const microphone = form.locator('grampsjs-dictation')
    await microphone
      .getByText(
        "When you speak instead of typing, Damien's home computer turns your words into text. The sound is never stored and is gone within a minute.",
        {exact: true}
      )
      .waitFor()
    await microphone
      .getByRole('button', {name: 'Speak instead of typing', exact: true})
      .click()
    await microphone
      .getByRole('button', {name: 'Stop listening', exact: true})
      .click()
    await microphone
      .getByText('Check the words before saving.', {exact: true})
      .waitFor()
    assert.equal(
      await form.locator('[name="fullName"] input').inputValue(),
      'Lucas Daniel'
    )
    assert.equal(
      await form.locator('[name="date"] input').inputValue(),
      'May 3, 2012'
    )
    await form.locator('[name="fullName"] input').fill('Lucas Finch')
    await form
      .getByText('First name: Lucas · Last name: Finch', {exact: true})
      .waitFor()
    await microphone.scrollIntoViewIfNeeded()
    await captureWalkState(page, viewPath)
    assert.equal(
      await page.evaluate(() =>
        [...Object.values(localStorage), ...Object.values(sessionStorage)].some(
          value => /Lucas Daniel|synthetic clip|walk-dictation/.test(value)
        )
      ),
      false
    )
    return
  }
  assert.equal(await form.locator('grampsjs-dictation').count(), 0)
  await form
    .locator('md-outlined-text-field[name="fullName"] input')
    .fill('Mary Ann Van Dyke')
  await form
    .getByText('First name: Mary Ann · Last name: Van Dyke', {exact: true})
    .waitFor()
  // The form's "Family story" chip represents "I know from a family story."
  await form
    .getByRole('button', {name: 'Family story', pressed: false, exact: true})
    .click()
  await form
    .getByRole('button', {name: 'Family story', pressed: true, exact: true})
    .waitFor()
  if (scenario === 'gentle-checks') {
    await form.locator('[name="date"] input').fill('1953')
    const checks = form.locator('#gentle-checks')
    await checks
      .getByText('The child’s birth is dated after the mother’s death.', {
        exact: false,
      })
      .waitFor()
    await checks
      .getByText('Check the child’s birth date and the mother’s death date.', {
        exact: false,
      })
      .waitFor()
    await checks.scrollIntoViewIfNeeded()
    await captureWalkState(page, viewPath)
    await form
      .getByRole('button', {name: 'Save as written', exact: true})
      .click()
    await receipt.getByRole('button', {name: 'Undo', exact: true}).waitFor()
    return
  }
  assert.equal(await form.locator('#gentle-checks').count(), 0)
  const submit = form.getByRole('button', {
    name: scenario === 'pending' ? 'Send suggestion' : 'Save to the tree',
    exact: true,
  })
  await submit.waitFor()
  if (scenario === 'child-form') return

  await submit.click()
  if (scenario === 'gap-question') {
    const gap = receipt.getByRole('region', {name: 'What year was Nora born?'})
    await gap.waitFor()
    await gap.scrollIntoViewIfNeeded()
    await captureWalkState(page, viewPath)
    await gap.getByRole('button', {name: 'Skip', exact: true}).click()
    await gap.waitFor({state: 'detached'})
    return
  }
  const status = receipt.locator('#saved-status')
  if (scenario === 'pending') {
    const pending = coupleGroup.locator('.pending')
    await pending.getByText('Mary Ann Van Dyke', {exact: true}).waitFor()
    await pending
      .getByText('Waiting for one more relative', {exact: true})
      .waitFor()
    await status
      .getByText('Waiting for one more relative', {exact: true})
      .waitFor()
    assert.equal(
      await picture.locator('.just-added').count(),
      0,
      'A waiting child has no Just added badge'
    )
    return
  }
  const card = coupleGroup.locator('.card.highlight')
  await card.getByText('Just added', {exact: true}).waitFor()
  await status
    .getByText('Mary Ann is now Nora and Mateo’s child.', {exact: true})
    .waitFor()
  await captureFocusedView(
    page,
    receipt.locator('#saved-status:focus'),
    viewPath
  )
  await receipt.getByRole('button', {name: 'Undo', exact: true}).waitFor()
  await receipt
    .getByRole('button', {name: 'Add another', exact: true})
    .waitFor()
  const link = receipt.getByRole('link', {
    name: 'Open Mary Ann’s page',
    exact: true,
  })
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), `/person/${mary.gramps_id}`)
}

async function checkPhone(page) {
  const {scrollWidth, innerWidth} = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  const problems = []
  if (scrollWidth > innerWidth)
    problems.push(
      `Document scrolls horizontally (${scrollWidth}px > ${innerWidth}px)`
    )

  const picture = page.locator('grampsjs-family-picture')
  const slots = picture.locator('.slot:visible')
  for (const slot of await slots.all()) {
    const label = await slot.locator('button').getAttribute('aria-label')
    if (!label?.trim()) {
      problems.push(
        `Slot "${(await slot.innerText()).trim()}" has no accessible label`
      )
    } else if (
      !(await slot.evaluate(el => Boolean(el.closest('[inert]')))) &&
      !(await slot.getByRole('button', {name: label, exact: true}).count())
    ) {
      problems.push(`Slot "${label}" has no matching accessible button name`)
    }
  }

  // Material controls include their internal button/link and touch area.
  // Measure them once at the host, alongside any native controls.
  const material =
    'md-filled-button, md-outlined-button, md-text-button, md-icon-button, md-filled-tonal-button, md-elevated-button, md-filter-chip'
  const controls = page
    .locator(
      'grampsjs-family-picture, grampsjs-companion-overlays[data-fact="death"]'
    )
    .locator(
      `button, a[href], [role="button"], [role="link"], .slot, ${material}`
    )
  problems.push(
    ...(await controls.and(page.locator(':visible')).evaluateAll(
      (elements, material) =>
        elements
          .filter(el => !el.getRootNode().host?.matches(material))
          .flatMap(el => {
            const {width, height} = el.getBoundingClientRect()
            if (width >= 44 && height >= 44) return []
            const label =
              el.getAttribute('aria-label') ||
              el.textContent.trim() ||
              el.getAttribute('title') ||
              el.getAttribute('href') ||
              el.id
            return [
              `<${el.localName}> "${label}" measures ${width.toFixed(
                2
              )}×${height.toFixed(2)} CSS px (minimum 44×44)`,
            ]
          }),
      material
    ))
  )

  const recordText =
    /\b(?:New\s*:|[IF]-[\w-]+|[IF]\d{4,}\b|walk-(?:person|family|item)-[\w-]+)/i
  const leaked = page.getByText(recordText).and(page.locator(':visible'))
  for (const element of await leaked.all()) {
    const text = (await element.innerText()).trim()
    if (recordText.test(text))
      problems.push(
        `<${await element.evaluate(el => el.localName)}> exposes "${text}"`
      )
  }
  assert.equal(problems.length, 0, problems.join('\n'))
}

async function run(browser, scenario, label, viewport, reduced = false) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport,
    deviceScaleFactor: 2,
    locale: 'en-US',
    serviceWorkers: 'block',
    ...(reduced && {reducedMotion: 'reduce'}),
  })
  context.setDefaultTimeout(WAIT)
  const state = {
    validations: 0,
    saves: 0,
    keys: new Set(),
    batchSaved: new Map(),
  }
  const problems = []
  try {
    await context.addInitScript(
      ({bearer, big, dictation}) => {
        localStorage.setItem(
          'grampsjs_auth_session',
          JSON.stringify({id: 'one', accessToken: bearer, refreshToken: bearer})
        )
        if (big) {
          const enlarge = () => {
            document.documentElement.style.fontSize = '200%'
          }
          if (document.documentElement) enlarge()
          else
            document.addEventListener('DOMContentLoaded', enlarge, {once: true})
        }
        if (dictation) {
          Object.defineProperty(navigator, 'mediaDevices', {
            value: {
              getUserMedia: async () => ({getTracks: () => [{stop() {}}]}),
            },
          })
          window.MediaRecorder = class extends EventTarget {
            static isTypeSupported(type) {
              return type === 'audio/webm;codecs=opus'
            }
            constructor(_stream, {mimeType}) {
              super()
              this.mimeType = mimeType
            }
            start() {
              this.state = 'recording'
            }
            stop() {
              this.state = 'inactive'
              this.dispatchEvent(
                new BlobEvent('dataavailable', {
                  data: new Blob(['synthetic clip'], {type: this.mimeType}),
                })
              )
              this.dispatchEvent(new Event('stop'))
            }
          }
        }
      },
      {
        bearer: token(scenario === 'admin-details'),
        big: label === 'phone-big',
        dictation: scenario === 'dictation',
      }
    )
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      if (
        !/^\/(?:api|companion\/api|recordings\/api\/dictations(?:\/|$))/.test(
          url.pathname
        )
      )
        return route.continue()
      try {
        const {json, status = 200} = answer(url, request, scenario, state)
        await route.fulfill({
          status,
          json,
          headers: {'X-Total-Count': String(json?.length ?? 1)},
        })
      } catch (error) {
        problems.push(`${request.method()} ${url.pathname}: ${error.message}`)
        await route.fulfill({
          status: 500,
          json: {error: 'synthetic_reply_failed'},
        })
      }
    })
    const page = await context.newPage()
    page.on('pageerror', error => problems.push(error.message))
    await page.goto(
      scenario === 'tree'
        ? `/tree/ancestor/${nora.gramps_id}`
        : `/person/${nora.gramps_id}`
    )
    const screenshotBase = `family-picture-${scenario}-${label}`
    await showScenario(
      page,
      scenario,
      join(folder, `${screenshotBase}-view.png`)
    )
    await page.evaluate(() =>
      document.fonts.ready.then(
        () =>
          new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      )
    )
    const screenshot = `${screenshotBase}.png`
    await page.screenshot({path: join(folder, screenshot), fullPage: true})
    assert(state.profileRead, 'The companion supplied the picture switch')
    const saves =
      scenario === 'several-children'
        ? 2
        : Number(
            [
              'just-added',
              'pending',
              'admin-details',
              'gentle-checks',
              'gap-question',
            ].includes(scenario)
          )
    assert.equal(
      state.validations,
      scenario === 'several-children' ? 3 : saves,
      'Unexpected number of child validations'
    )
    assert.equal(state.saves, saves, 'Unexpected number of child saves')
    if (scenario === 'several-children') assert.equal(state.batchSaved.size, 0)
    if (scenario === 'gap-question') assert.equal(state.skipped, true)
    if (scenario === 'kin-confirmation') assert.equal(state.agreed, true)
    if (scenario === 'dictation') {
      assert.equal(state.recorded, true)
      assert.equal(state.deletedClip, true)
    }
    if (reduced) {
      const {prefersReduce, animations} = await page.evaluate(() => ({
        prefersReduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
        animations: document
          .getAnimations()
          .filter(
            animation =>
              animation.playState === 'running' && 'animationName' in animation
          )
          .map(
            animation =>
              `${animation.animationName} on <${animation.effect?.target?.localName}>`
          ),
      }))
      assert(prefersReduce, 'The page sees prefers-reduced-motion: reduce')
      assert.deepEqual(
        animations,
        [],
        `Running CSS animations: ${animations.join(', ')}`
      )
    }
    if (viewport.width === phone.width) await checkPhone(page)
    assert.deepEqual(problems, [], 'Page or synthetic reply errors')
    return screenshot
  } catch (error) {
    throw new Error(
      `${scenario}/${label}: ${error.message}${
        problems.length ? `\n${problems.join('\n')}` : ''
      }`,
      {cause: error}
    )
  } finally {
    await context.close()
  }
}

let browser
try {
  browser = await engine.launch()
  const jobs = [
    ...[
      ['phone', phone],
      ['phone-big', phone],
      ['wide', wide],
    ].flatMap(([label, viewport]) =>
      selectedScenarios.map(
        scenario => () => run(browser, scenario, label, viewport)
      )
    ),
    ...(selectedScenarios.includes('just-added')
      ? [() => run(browser, 'just-added', 'phone-reduced-motion', phone, true)]
      : []),
  ]
  const results = new Array(jobs.length)
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++
      results[i] = await jobs[i]().then(
        value => ({status: 'fulfilled', value}),
        reason => ({status: 'rejected', reason})
      )
    }
  }
  await Promise.all(Array.from({length: JOBS}, worker))
  results
    .filter(r => r.status === 'fulfilled')
    .forEach(r => console.log(r.value))
  const failed = results.filter(r => r.status === 'rejected')
  failed.forEach(r => console.error(r.reason?.stack ?? r.reason))
  assert.equal(
    failed.length,
    0,
    `${failed.length} family picture checks failed`
  )
} finally {
  await browser?.close()
  server.close()
}
console.log('family-picture: all checks passed')
