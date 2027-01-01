import {expect, test} from 'vitest'

import {splitName} from '../../src/nameSplit.js'
import cases from './name_split_cases.json'

test.each(cases)('splits "$text"', ({text, first_name: firstName, surname}) => {
  expect(splitName(text)).toEqual({first_name: firstName, surname})
})
