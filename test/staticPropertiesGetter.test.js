import {readdirSync, readFileSync} from 'fs'
import {join} from 'path'
import {describe, expect, it} from 'vitest'

// Rollup compiles `static properties = {}` to an assignment, which throws in the
// browser when the class extends GrampsjsAppStateMixin's getter-only `properties`.
const files = dir =>
  readdirSync(dir, {withFileTypes: true}).flatMap(entry =>
    entry.isDirectory()
      ? files(join(dir, entry.name))
      : entry.name.endsWith('.js')
      ? [join(dir, entry.name)]
      : []
  )

describe('Lit property declarations', () => {
  it('use static getters, never static class fields', () => {
    const offenders = files('src').filter(file =>
      /^\s*static (properties|styles)\s*=/m.test(readFileSync(file, 'utf8'))
    )
    expect(offenders).toEqual([])
  })
})
