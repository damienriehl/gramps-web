import {execFileSync, spawnSync} from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import {join} from 'node:path'
import {afterEach, beforeEach, expect, it} from 'vitest'

let repo
const git = (...args) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
const check = () =>
  spawnSync('sh', ['scripts/check-api-overlay.sh', repo, 'base', 'pinned'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })

beforeEach(() => {
  repo = mkdtempSync('test/overlay-')
  git('init', '-q')
  mkdirSync(join(repo, 'gramps_webapi'))
  writeFileSync(join(repo, 'gramps_webapi', 'app.py'), 'before')
  git('add', 'gramps_webapi')
  git('tag', 'base', git('write-tree'))
  for (const file of readFileSync('api-overlay.txt', 'utf8')
    .trim()
    .split('\n')) {
    const path = join(repo, 'gramps_webapi', file)
    mkdirSync(join(path, '..'), {recursive: true})
    writeFileSync(path, 'after')
  }
  writeFileSync(join(repo, 'gramps_webapi', 'page.html'), 'a page')
  writeFileSync(join(repo, 'other.py'), 'outside')
  git('add', '.')
  git('tag', 'pinned', git('write-tree'))
})

afterEach(() => rmSync(repo, {recursive: true, force: true}))

it('uses the same list in the build and the checkout check', () => {
  expect(readFileSync('Dockerfile.family', 'utf8')).toContain(
    'COPY api-overlay.txt'
  )
  expect(check().status).toBe(0)
})

it.each(['extra.py', 'app.py'])('fails on a difference in %s', file => {
  writeFileSync(
    join(repo, 'gramps_webapi', file),
    file === 'app.py' ? 'before' : 'new'
  )
  git('add', 'gramps_webapi')
  git('tag', '-f', 'pinned', git('write-tree'))
  const result = check()
  expect(result.status).toBe(1)
  expect(result.stdout + result.stderr).toContain(file)
})

it('fails on a missing revision', () => {
  git('tag', '-d', 'pinned')
  expect(check().status).not.toBe(0)
})
