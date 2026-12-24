import {expect, it} from 'vitest'
import {newsSentence, treeNews} from '../../src/treeNews.js'

const translate = (text, ...args) =>
  args.reduce((result, arg) => result.replace('%s', arg), text)
const change = (name, type, handle = 'h') => ({
  obj_class: name,
  trans_type: type,
  obj_handle: handle,
})
const transaction = (description, changes, user, more = {}) => ({
  id: 1,
  description,
  timestamp: 5,
  connection: {user},
  changes,
  ...more,
})
const ada = {id: 'u1', name: 'ada_77', full_name: 'Ada Finch'}

it('says who did what, without IDs, source text or answers', () => {
  const news = treeNews(
    [
      transaction(
        'ft-apply-00000000 How do you know? I was there',
        [change('Citation', 0), change('Person', 1, 'p1')],
        {id: 's', name: 'companion-service', full_name: 'Service'}
      ),
      transaction('Add person', [change('Person', 0, 'p2')], ada),
      transaction('Add', [change('Media', 0), change('Person', 1, 'p3')], ada),
      transaction('Edit', [change('Place', 1)], {id: 'u2', name: 'internal'}),
      transaction('Edit', [change('Event', 1)], {id: 'me', full_name: 'Me'}),
      transaction('Edit', [change('Note', 1)], {name: 'my-name'}),
    ],
    {id: 'me', name: 'my-name'}
  )
  expect(news.map(item => newsSentence(item, 'Otto Birch', translate))).toEqual(
    [
      'A relative updated the page of Otto Birch.',
      'Ada Finch added Otto Birch to the tree.',
      'Ada Finch added a photo of Otto Birch.',
      'A relative updated a place.',
      'You updated an event.',
      'You updated a note.',
    ]
  )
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

it('says each thing once and leaves out what tells nothing', () => {
  const places = Array.from({length: 20}, (_, i) =>
    transaction('Edit', [change('Place', 1, `x${i}`)], ada, {timestamp: 90 - i})
  )
  const news = treeNews([
    ...places,
    transaction('Undo', [change('Person', 1)], ada, {undo: true}),
    transaction('Tag', [change('Tag', 0)], ada),
    transaction('Source', [change('Source', 1), change('Citation', 1)], ada),
    transaction('None', undefined, undefined),
  ])
  expect(news).toHaveLength(1)
  expect(news[0].timestamp).toBe(90)
})
