import {expect, it} from 'vitest'
import {firstName} from '../../src/firstName.js'
import {
  newsSentence,
  parseNewsAccounts,
  treeNews,
  visibleHistory,
} from '../../src/treeNews.js'

const translate = (text, ...args) =>
  args.reduce((result, arg) => result.replace('%s', arg), text)
const change = (name, type, handle = 'h') => ({
  obj_class: name,
  trans_type: type,
  obj_handle: handle,
})
const NOON = new Date(2026, 11, 24, 12).getTime() / 1000
const DAY = 86400
const transaction = (description, changes, user, more = {}) => ({
  applied: description.startsWith('ft-'),
  own: user?.id === 'me' || user?.name === 'my-name',
  timestamp: NOON,
  user,
  changes,
  ...more,
})
const ada = {id: 'u1', name: 'ada_77', full_name: 'Ada Finch'}
const service = {id: 's', name: 'companion-service', full_name: 'Service'}
const sentences = (news, person = '') =>
  news.map(item => newsSentence(item, person, translate, 'en'))

it('filters a media edit when either history snapshot has a hidden checksum', () => {
  const hidden = {handles: [], checksums: ['hidden']}
  const person = change('Person', 1, 'p1')
  const oldData = {checksum: 'hidden'}
  const newData = {checksum: 'public'}
  const row = transaction(
    'Edit',
    [
      person,
      {...change('Media', 1, 'alias1'), old_data: oldData, new_data: newData},
      {...change('Media', 1, 'alias2'), old_data: newData, new_data: oldData},
    ],
    ada
  )
  expect(visibleHistory([row], [], hidden)).toEqual([
    {...row, changes: [person]},
  ])
})

it('says who did what, without IDs, source text or answers', () => {
  const news = treeNews([
    transaction(
      'ft-apply-00000000 How do you know? I was there',
      [change('Citation', 0), change('Person', 1, 'p1')],
      service
    ),
    transaction('Add person', [change('Person', 0, 'p2')], ada),
    transaction('Add', [change('Media', 0), change('Person', 1, 'p3')], ada),
    transaction('Edit', [change('Event', 1)], {id: 'me', full_name: 'Me'}),
    transaction('Edit', [change('Family', 1)], {name: 'my-name'}),
    transaction('Edit', [change('Event', 1)], {
      id: 'u3',
      name: 'reed_f',
      full_name: 'reed_f',
    }),
  ])
  expect(sentences(news, 'Otto Birch')).toEqual([
    'A relative updated the page of Otto Birch.',
    'Ada Finch added Otto Birch to the tree.',
    'Ada Finch added a photo of Otto Birch.',
    'You updated an event.',
    'You updated a family.',
    'A relative updated an event.',
  ])
  expect(news.map(({handle}) => handle)).toEqual([
    'p1',
    'p2',
    'p3',
    undefined,
    undefined,
    undefined,
  ])
  expect(newsSentence(news[1], '', translate)).toBe(
    'Ada Finch added a person to the tree.'
  )
})

it('tells a day of research in one line, under a friendly name', () => {
  const people = Array.from({length: 1218}, (_, i) =>
    transaction('Add', [change('Person', 0, `p${i}`)], service)
  )
  const news = treeNews([
    transaction('Add', [change('Media', 0, 'm1')], ada),
    // the page of someone added the same day is no news of its own
    transaction('Edit', [change('Person', 1, 'p5')], service),
    ...people,
    transaction('Add', [change('Media', 0, 'm2')], ada),
    transaction('Add', [change('Media', 0, 'm3')], ada),
    transaction('Edit', [change('Note', 1)], service),
    transaction('Add', [change('Person', 0, 'q')], service, {
      timestamp: NOON - DAY,
    }),
  ])
  expect(sentences(news)).toEqual([
    'Ada Finch added 3 photos.',
    'Family research added 1,218 people.',
    'Family research added a person to the tree.',
  ])
  expect(news[1].handle).toBeUndefined()
})

it('says "more than" about a day that it has not read in full', () => {
  const news = treeNews(
    [
      transaction('Add', [change('Media', 0, 'm1')], ada),
      ...['a', 'b'].map(handle =>
        transaction('Add', [change('Person', 0, handle)], service, {
          timestamp: NOON - DAY,
        })
      ),
    ],
    {complete: false}
  )
  expect(sentences(news)).toEqual([
    'Ada Finch added a photo.',
    'Family research added more than 2 people.',
  ])
})

it('names the subject of a voice clip when there is one', () => {
  const news = treeNews(
    [
      transaction(
        'Add',
        [change('Media', 0, 'clip'), change('Person', 1, 'p1')],
        ada
      ),
    ],
    {mediaTypes: new Map([['clip', 'audio/ogg']])}
  )
  expect(news).toMatchObject([{kind: 'voice', count: 1, handle: 'p1'}])
  expect(sentences(news, 'Otto Birch')).toEqual([
    'Ada Finch added a voice clip of Otto Birch.',
  ])
  expect(sentences(news)).toEqual(['Ada Finch added a voice clip.'])
})

it.each([true, false])(
  'counts several voice clips with complete history set to %s',
  complete => {
    const news = treeNews(
      [
        transaction(
          'Add',
          [change('Media', 0, 'clip1'), change('Person', 1, 'p1')],
          service
        ),
        transaction(
          'Add',
          [change('Media', 0, 'clip2'), change('Person', 1, 'p2')],
          service
        ),
      ],
      {
        complete,
        mediaTypes: new Map([
          ['clip1', 'audio/mpeg'],
          ['clip2', 'audio/wav'],
        ]),
      }
    )
    expect(news).toMatchObject([{kind: 'voice', count: 2, partial: !complete}])
    expect(news[0].handle).toBeUndefined()
    expect(sentences(news)).toEqual([
      complete
        ? 'Family research added 2 voice clips.'
        : 'Family research added more than 2 voice clips.',
    ])
  }
)

it('groups photos and clips from separate transactions by their own people', () => {
  const news = treeNews(
    [
      transaction(
        'Add',
        [change('Media', 0, 'clip'), change('Person', 1, 'p1')],
        ada
      ),
      transaction(
        'Add',
        [change('Media', 0, 'photo'), change('Person', 1, 'p2')],
        ada
      ),
      transaction(
        'Add',
        [change('Media', 0, 'unknown'), change('Person', 1, 'p3')],
        ada
      ),
    ],
    {
      mediaTypes: new Map([
        ['clip', 'audio/ogg'],
        ['photo', 'image/jpeg'],
      ]),
    }
  )
  expect(news).toMatchObject([
    {kind: 'voice', count: 1, handle: 'p1'},
    {kind: 'photo', count: 2},
  ])
  expect(news[1].handle).toBeUndefined()
})

it('reports both media kinds from a mixed transaction and keeps person additions first', () => {
  const news = treeNews(
    [
      transaction(
        'Add',
        [change('Media', 0, 'otherClip'), change('Person', 0, 'p2')],
        ada
      ),
      transaction(
        'Add',
        [
          change('Media', 0, 'photo1'),
          change('Media', 0, 'photo2'),
          change('Media', 0, 'clip'),
          change('Person', 1, 'p1'),
        ],
        ada
      ),
      transaction(
        'Add',
        [change('Media', 0, 'photo3'), change('Person', 1, 'p3')],
        ada
      ),
    ],
    {
      mediaTypes: new Map([
        ['clip', 'audio/ogg'],
        ['otherClip', 'audio/mpeg'],
      ]),
    }
  )
  expect(news).toMatchObject([
    {kind: 'person', count: 1, handle: 'p2'},
    {kind: 'photo', count: 3},
    {kind: 'voice', count: 1, handle: 'p1'},
  ])
  expect(news[1].handle).toBeUndefined()
})

it('takes a big change without a user for research', () => {
  const people = Array.from({length: 30}, (_, i) =>
    change('Person', 0, `p${i}`)
  )
  expect(sentences(treeNews([transaction('Import', people, null)]))).toEqual([
    'Family research added 30 people.',
  ])
})

it('does not count people who are gone again', () => {
  const news = treeNews([
    transaction('Delete', [change('Person', 2, 'a')], ada),
    ...['a', 'b'].map(handle =>
      transaction('Add', [change('Person', 0, handle)], ada)
    ),
  ])
  expect(sentences(news)).toEqual([
    'Ada Finch removed a person from the tree.',
    'Ada Finch added a person to the tree.',
  ])
  expect(news[1].handle).toBe('b')
})

it('takes the accounts and their names from the setting', () => {
  const accounts = parseNewsAccounts('Harvest = The Finch project, importer')
  const by = name =>
    sentences(
      treeNews(
        [transaction('Add', [change('Person', 0)], {name, full_name: name})],
        {accounts}
      )
    )[0]
  expect(by('harvest')).toBe('The Finch project added a person to the tree.')
  expect(by('importer')).toBe('Family research added a person to the tree.')
  expect([...parseNewsAccounts('  ').keys()]).toEqual(['companion-service'])
})

it('tells of places, notes and sources only without other news', () => {
  const quiet = [
    ...Array.from({length: 20}, (_, i) =>
      transaction('Edit', [change('Place', 1, `x${i}`)], ada)
    ),
    transaction('Undo', [change('Person', 1)], ada, {undo: true}),
    transaction('Tag', [change('Tag', 0)], ada),
    transaction('Source', [change('Citation', 1), change('Note', 0)], ada),
    transaction('Note', [change('Note', 1)], {name: 'internal'}),
    transaction('None', undefined, undefined),
  ]
  expect(sentences(treeNews(quiet))).toEqual([
    'Ada Finch updated 20 places.',
    'Ada Finch updated a note.',
    'A relative updated a note.',
  ])
  expect(
    sentences(
      treeNews([...quiet, transaction('Add', [change('Person', 0)], ada)])
    )
  ).toEqual(['Ada Finch added a person to the tree.'])
})

it('greets by first name', () => {
  for (const [full, first] of [
    ['Ada Marie Finch', 'Ada'],
    [' Finch, Ada Marie ', 'Ada'],
    ['Dr. Ada Finch', 'Ada'],
    ['Ada Finch, Jr.', 'Ada'],
    ['Ada', 'Ada'],
    ['Dr.', 'Dr.'],
    ['', ''],
  ]) {
    expect(firstName(full)).toBe(first)
  }
})
