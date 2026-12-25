// A disposable copy of the family site for webkit.mjs, filled with invented people.
// See webkit.md. Runs on the host and needs Docker, ffmpeg and python3 with Pillow.
//   node webkit-stack.mjs up   STATE_FOLDER
//   node webkit-stack.mjs down STATE_FOLDER
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import {join, resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {gzipSync} from 'node:zlib'

const [command, folder] = process.argv.slice(2)
assert(
  ['up', 'down'].includes(command) && folder,
  'Usage: up|down STATE_FOLDER'
)
const state = resolve(folder)
const release = resolve(process.env.RELEASE_DIR ?? '')
assert(process.env.RELEASE_DIR, 'RELEASE_DIR names the folder of compose.yaml.')
const project = process.env.PROJECT ?? 'safari'
const network = `${project}-proxy`
const ingress = `${project}-ingress`
// Explicit subnets, because a busy Docker host can run out of default ones.
const subnet = n => `${process.env.SUBNET_PREFIX ?? '10.231.77'}.${n * 16}/28`
const host = 'family.safari.test'
const origin = `https://${host}`
// A leading letter keeps a value from reading as a command option.
const secret = () => `s${randomBytes(18).toString('base64url')}`
const secretsPath = join(state, 'secrets.json')

mkdirSync(state, {recursive: true})
let secrets
try {
  secrets = JSON.parse(readFileSync(secretsPath, 'utf8'))
} catch {
  secrets = {
    owner: secret(),
    service: secret(),
    smtp: secret(),
    key: secret() + secret(),
  }
  writeFileSync(secretsPath, JSON.stringify(secrets), {mode: 0o600})
}

const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  COMPOSE_DISABLE_ENV_FILE: '1',
  COMPOSE_PROJECT: project,
  APP_IMAGE: process.env.SITE_IMAGE ?? 'family-gramps-web:26.12.0-family.20',
  COMPANION_IMAGE:
    process.env.COMPANION_IMAGE ?? 'family-companion:rc3.13-d2af0be',
  CACHE_IMAGE: 'valkey/valkey:8-alpine',
  COMPANION_INGRESS_NETWORK: ingress,
  GRAMPSWEB_SECRET_KEY: secrets.key,
  GRAMPSWEB_BASE_URL: origin,
  GRAMPSWEB_PROXY_FIX_X_FOR: '1',
  COMPANION_SERVICE_PASSWORD: secrets.service,
  COMPANION_JOIN_ENABLED: '1',
  COMPANION_JOIN_GATE_ID: 'synthetic-gate',
  GRAMPSWEB_EMAIL_HOST: 'mail.safari.test',
  GRAMPSWEB_EMAIL_HOST_USER: 'synthetic-sender',
  GRAMPSWEB_EMAIL_HOST_PASSWORD: secrets.smtp,
  GRAMPSWEB_EMAIL_USE_TLS: 'false',
  GRAMPSWEB_DEFAULT_FROM_EMAIL: 'family@safari.test',
}
for (const name of [
  'USERS',
  'INDEX',
  'THUMB_CACHE',
  'CACHE',
  'SECRET',
  'DATA',
  'MEDIA',
  'COMPANION',
])
  env[`${name}_VOLUME`] = `${project}-${name.toLowerCase()}`

const run = (file, args, options = {}) =>
  execFileSync(file, args, {
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  })
const composeArgs = [
  'compose',
  '--project-directory',
  release,
  '-p',
  project,
  '-f',
  join(release, 'compose.yaml'),
  '-f',
  join(state, 'override.json'),
]
const compose = (...args) => run('docker', [...composeArgs, ...args])

function writeOverride() {
  run(
    'openssl',
    'req -x509 -newkey rsa:2048 -nodes -days 9 -keyout mail.key -out mail.crt -subj /CN=mail.safari.test -addext subjectAltName=DNS:mail.safari.test'.split(
      ' '
    ),
    {cwd: state}
  )
  writeFileSync(join(state, 'smtp-auth'), `synthetic-sender:${secrets.smtp}\n`)
  chmodSync(state, 0o755)
  for (const name of ['mail.key', 'mail.crt', 'smtp-auth'])
    chmodSync(join(state, name), 0o644)
  const mount = name => `${state}/${name}:/${name}:ro`
  writeFileSync(
    join(state, 'override.json'),
    JSON.stringify({
      services: {
        'join-mail': {
          environment: {SSL_CERT_FILE: '/mail.crt'},
          volumes: [mount('mail.crt')],
        },
        // Password reset mail leaves from Celery, which must accept the same certificate.
        grampsweb_celery: {
          environment: {SSL_CERT_FILE: '/mail.crt'},
          volumes: [mount('mail.crt')],
        },
        companion: {networks: ['app', 'companion-ingress', 'family-proxy']},
        mail: {
          image: 'axllent/mailpit:latest',
          command: [
            '--smtp',
            '0.0.0.0:587',
            '--smtp-tls-cert',
            '/mail.crt',
            '--smtp-tls-key',
            '/mail.key',
            '--smtp-require-starttls',
            '--smtp-auth-file',
            '/smtp-auth',
            '--smtp-disable-rdns',
          ],
          volumes: ['mail.crt', 'mail.key', 'smtp-auth'].map(mount),
          networks: {
            'join-mail-egress': {aliases: ['mail.safari.test']},
            egress: {aliases: ['mail.safari.test']},
            'family-proxy': {},
          },
        },
      },
      networks: {
        'family-proxy': {external: true, name: network},
        'companion-ingress': {external: true, name: ingress},
        app: {ipam: {config: [{subnet: subnet(2)}]}},
        egress: {ipam: {config: [{subnet: subnet(3)}]}},
        'join-mail-egress': {ipam: {config: [{subnet: subnet(4)}]}},
      },
    })
  )
}

// ---- An invented tree: five generations, 200 places, eight pictures and a scan ----
const firstNames =
  'Aster Rowan Wren Linden Briar Hazel Sorrel Juniper Alder Clover Fern Laurel Ash Maple Sage Willow'.split(
    ' '
  )
const surnames = 'Finch Heron Plover Sandpiper'.split(' ')
export const person = number => `P${String(number).padStart(4, '0')}`

const stories = [
  ['S1', 'The kite field at Larkmoor', 1923, 3],
  ['S2', 'The bell that rang by itself', 1931, 14],
  ['S3', 'A cart full of apples', 1938, 25],
  ['S4', 'The night of the lanterns', 1946, 3],
]
// The import drops the underscore of a handle. Two stops share a place, and one names a record that is not in the tree.
const tours = {
  tours: [
    {
      key: 'kites',
      title: 'The kite road',
      summary:
        'Five stops across the plain, from the first kite to the last lantern.',
      note: 'The mill is private land. Please look from the road.',
      stops: [
        ...stories.map(([id, title, year], n) => ({
          event: id,
          name: ['Larkmoor', 'Saltgate', 'Appleby Cross', 'Larkmoor again'][n],
          years: String(year),
          line: `${title}. Here the family stopped, and here the story begins.`,
          sure: ['documented', 'likely', 'tree', 'documented'][n],
          ...(n === 0 ? {basis: 'A letter of 1923 names the field.'} : {}),
        })),
        {
          event: 'gone',
          name: 'Nowhere',
          line: 'Nobody can read this stop.',
          sure: 'likely',
        },
        {
          place: 'L0036',
          name: 'The old mill',
          line: 'Nobody knows where it stood, <b>only</b> that it had two wheels.',
          sure: 'estimated',
        },
      ],
    },
    {
      key: 'well',
      title: 'One stop at the well',
      summary: 'A very short tour.',
      stops: [
        {event: 'S2', name: 'The well', line: 'It is dry now.', sure: 'tree'},
      ],
    },
  ],
}

function buildTree() {
  const tree = join(state, 'tree')
  const media = join(tree, 'media')
  mkdirSync(media, {recursive: true})
  run('python3', [
    '-c',
    `
import sys, random
from PIL import Image, ImageDraw
out = sys.argv[1]
random.seed(7)
for n in range(8):
    w, h = ((1600, 1200), (1200, 1800))[n % 2]
    im = Image.new('RGB', (w, h), (90 + n * 18, 140, 220 - n * 20))
    d = ImageDraw.Draw(im)
    d.ellipse((w * .3, h * .2, w * .7, h * .6), fill=(240, 215, 190))
    d.rectangle((w * .2, h * .62, w * .8, h), fill=(60, 70, 110))
    d.text((40, 40), 'Synthetic picture %d' % (n + 1), fill='white', font_size=90)
    im.save('%s/photo-%d.jpg' % (out, n + 1), quality=88)
im = Image.new('L', (7000, 5200), 228)
d = ImageDraw.Draw(im)
for y in range(300, 5200, 70):
    d.line((100, y, 6900, y), fill=90, width=3)
    for x in range(120, 6800, 420):
        d.text((x, y + 10), random.choice(['Finch', 'Heron', 'farmer', 'head', '1880', 'wife']) + ' %d' % random.randint(1, 99), fill=30, font_size=48)
for x in range(100, 7000, 420):
    d.line((x, 200, x, 5150), fill=60, width=5)
im.save(out + '/census.jpg', quality=85)
`,
    media,
  ])
  // A rising tone stands for a voice.
  run('ffmpeg', [
    ...'-v error -f lavfi -i aevalsrc=0.2*sin(2*PI*(220+20*t)*t):d=21 -ac 1 -c:a aac'.split(
      ' '
    ),
    ...['-b:a', '64k', '-movflags', '+faststart', join(media, 'voice.m4a')],
  ])
  const files = [
    ...Array.from({length: 8}, (_, n) => `photo-${n + 1}.jpg`),
    'census.jpg',
  ]
  const change = 'change="1767225600"'
  const events = []
  const people = []
  const families = []
  const child = {} // person -> family of the parents
  const parent = {} // person -> own family
  const add = (type, year, place, note = '') => {
    const id = `E${String(events.length + 1).padStart(4, '0')}`
    events.push(
      `<event handle="_${id}" ${change} id="${id}"><type>${type}</type><dateval val="${year}"/><place hlink="_L${String(
        place
      ).padStart(4, '0')}"/><description>${note}</description></event>`
    )
    return id
  }
  // Person 1 is the youngest generation's first child; ancestors use the
  // Ahnentafel numbers 2n and 2n+1. Numbers from 32 are siblings.
  const generation = number => Math.floor(Math.log2(number))
  const siblings = []
  let next = 32
  for (let n = 1; n < 16; n += 1) {
    parent[2 * n] = [...(parent[2 * n] ?? []), n]
    parent[2 * n + 1] = [...(parent[2 * n + 1] ?? []), n]
    const kids = [n]
    for (let extra = 0; extra < 3; extra += 1) {
      kids.push(next)
      siblings[next] = n
      next += 1
    }
    kids.forEach(kid => {
      child[kid] = n
    })
    families.push(
      `<family handle="_F${n}" ${change} id="F${n}"><rel type="Married"/><father hlink="_${person(
        2 * n
      )}"/><mother hlink="_${person(2 * n + 1)}"/><eventref hlink="_${add(
        'Marriage',
        `${1988 - 28 * generation(n)}-06-14`,
        (n * 13) % 200
      )}" role="Family"/>${kids
        .map(kid => `<childref hlink="_${person(kid)}"/>`)
        .join('')}</family>`
    )
  }
  let place = 0
  for (let n = 1; n < next; n += 1) {
    const level = generation(siblings[n] ?? n)
    const born = 1990 - 28 * level + (n >= 32 ? (n % 3) + 1 : 0)
    const refs = []
    const event = (...args) => {
      place = (place + 1) % 200
      refs.push(
        `<eventref hlink="_${add(
          args[0],
          args[1],
          place,
          args[2]
        )}" role="Primary"/>`
      )
    }
    event('Birth', `${born}-0${(n % 9) + 1}-1${n % 9}`)
    event('Baptism', `${born}`)
    event('Residence', `${born + 25}`, 'A farm with a long invented name')
    event('Census', `${born + 30}-06-01`)
    if (level >= 2)
      event('Death', `${Math.min(born + 78, 2015)}-11-0${(n % 9) + 1}`)
    const pictures =
      n === 1 || n === 8 ? files.map((_, k) => k) : n % 3 === 0 ? [n % 8] : []
    let line = siblings[n] ?? n
    while (line > 7) line = Math.floor(line / 2)
    const [male, surname] = [
      n >= 32 ? n % 2 === 0 : n % 2 === 0,
      surnames[line % 4],
    ]
    people.push(
      `<person handle="_${person(n)}" ${change} id="${person(n)}"><gender>${
        male ? 'M' : 'F'
      }</gender><name type="Birth Name"><first>${firstNames[(n * 5) % 16]} ${
        firstNames[(n * 3 + 7) % 16]
      }</first><surname>${surname}</surname></name>${refs.join('')}${pictures
        .map(k => `<objref hlink="_O${k}"/>`)
        .join('')}${child[n] ? `<childof hlink="_F${child[n]}"/>` : ''}${(
        parent[n] ?? []
      )
        .map(f => `<parentin hlink="_F${f}"/>`)
        .join('')}</person>`
    )
  }
  // Four stories, one of them with a recording, for the stops of a tour
  stories.forEach(([id, title, year, where], n) => {
    const at = `L${String(where).padStart(4, '0')}`
    events.push(
      `<event handle="_${id}" ${change} id="${id}"><type>Story</type><dateval val="${year}"/><place hlink="_${at}"/><description>${title}</description><noteref hlink="_N${n}"/>${
        n === 0 ? '<objref hlink="_Ovoice"/>' : ''
      }</event>`
    )
  })
  const notes = stories.map(
    ([, title], n) =>
      `<note handle="_N${n}" ${change} id="N${n}" type="General"><text>${title}. They flew it for a week, until the wind tore two of them, and the neighbors laughed about it for years. Nobody kept the kites, but everybody kept the story.</text></note>`
  )
  const places = Array.from({length: 200}, (_, n) => {
    const id = `L${String(n).padStart(4, '0')}`
    const lat = (36 + ((n * 7) % 13) + (n % 10) / 10).toFixed(4)
    const long = (-122 + ((n * 11) % 48) + (n % 7) / 10).toFixed(4)
    return `<placeobj handle="_${id}" ${change} id="${id}" type="City"><pname value="Example Town ${n}"/><coord long="${long}" lat="${lat}"/></placeobj>`
  })
  const objects = files.map(
    (file, k) =>
      `<object handle="_O${k}" ${change} id="O${k}"><file src="${file}" mime="image/jpeg" checksum="${createHash(
        'md5'
      )
        .update(readFileSync(join(media, file)))
        .digest('hex')}" description="${
        file === 'census.jpg'
          ? 'Synthetic census sheet, a large scan with a long title that needs shortening'
          : `Synthetic picture ${k + 1}`
      }"/><dateval val="19${40 + k}"/></object>`
  )
  objects.push(
    `<object handle="_Ovoice" ${change} id="Ovoice" priv="1"><file src="voice.m4a" mime="audio/mp4" checksum="${createHash(
      'md5'
    )
      .update(readFileSync(join(media, 'voice.m4a')))
      .digest(
        'hex'
      )}" description="Wren Finch tells it"/><attribute type="Speaker" value="Wren Finch"/><attribute type="Seconds" value="21"/></object>`
  )
  const section = (name, rows) => `<${name}>${rows.join('\n')}</${name}>`
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE database PUBLIC "-//Gramps//DTD Gramps XML 1.7.2//EN" "http://gramps-project.org/xml/1.7.2/grampsxml.dtd">
<database xmlns="http://gramps-project.org/xml/1.7.2/"><header><created date="2026-01-01" version="6.0.0"/><researcher></researcher></header>
${section('events', events)}
<people home="_${person(1)}">${people.join('\n')}</people>
${section('families', families)}
${section('places', places)}
${section('objects', objects)}
${section('notes', notes)}
</database>
`
  writeFileSync(join(tree, 'tree.gramps'), gzipSync(xml))
  chmodSync(tree, 0o755)
  return tree
}

async function healthy(service) {
  const id = compose('ps', '-aq', service).trim()
  for (let n = 0; n < 110; n += 1) {
    if (
      run('docker', [
        'inspect',
        '-f',
        '{{.State.Health.Status}}',
        id,
      ]).trim() === 'healthy'
    )
      return
    await sleep(2000)
  }
  throw new Error(
    `${service} is not healthy: ${compose('logs', '--tail', '30', service)}`
  )
}
const operator = (...args) =>
  compose(
    'exec',
    '-T',
    'companion',
    'python',
    '-m',
    'companion.cli',
    ...args
  ).trim()
const privateFile = (path, value) =>
  run(
    'docker',
    [
      ...composeArgs,
      'exec',
      '-T',
      'companion',
      'sh',
      '-c',
      `umask 077; cat > ${path}`,
    ],
    {input: value}
  )

async function up() {
  writeOverride()
  for (const [n, name] of [network, ingress].entries())
    run('docker', [
      ...['network', 'create', '--internal', '--subnet', subnet(n), name],
    ])
  const tree = buildTree()
  const quiet = ['--no-build', '--pull', 'never']
  compose('up', '-d', ...quiet, 'grampsweb_redis', 'mail')
  const cli = 'python3 -m gramps_webapi --config /app/config/config.cfg user'
  compose(
    ...['run', '--rm', '--no-deps', '-T', '-v', `${tree}:/in:ro`],
    ...[
      '-e',
      `OWNER_PW=${secrets.owner}`,
      '-e',
      `SERVICE_PW=${secrets.service}`,
    ],
    ...['-e', 'GRAMPSWEB_TREE=boot', 'grampsweb', 'sh', '-c'],
    `set -e; cp /in/media/* /app/media/
gramps --config=database.path:/root/.gramps/grampsdb -y -C family -i /in/tree.gramps >&2
export GRAMPSWEB_TREE=family
${cli} add owner "$OWNER_PW" --role 4 --email owner@safari.test >&2
${cli} add companion-service "$SERVICE_PW" --role 4 --email service@safari.test >&2
python3 -m gramps_webapi --config /app/config/config.cfg search index-full >&2`
  )
  compose('up', '-d', ...quiet, 'grampsweb_celery', 'join-mail')
  await healthy('companion')
  await healthy('join-mail')
  for (const username of ['companion-service', 'owner']) {
    const preview = spawnSync(
      'docker',
      [
        ...composeArgs,
        ...'exec -T companion python -m companion.cli account adopt'.split(' '),
        username,
      ],
      {env, encoding: 'utf8'}
    )
    const [id] = preview.stdout.trim().split(' ')
    assert.match(id, /^[0-9a-f-]{36}$/, preview.stderr)
    operator('account', 'adopt', username, '--confirm-id', id)
  }
  compose('exec', '-T', 'companion', 'install', '-d', '-m', '0700', '/tmp/p')
  privateFile(
    '/tmp/p/gate',
    JSON.stringify({
      gate_id: 'synthetic-gate',
      ktd14: 'passed',
      ktd16: 'passed',
    })
  )
  operator(
    ...['grouplink', 'enable', '--issuer', 'owner'],
    ...['--gate-file', '/tmp/p/gate', '--output', '/tmp/p/link']
  )
  operator('guest-browsing', 'on', '--gate-file', '/tmp/p/gate')
  privateFile('/tmp/p/tours', JSON.stringify(tours))
  console.log(operator('tours', 'import', '--file', '/tmp/p/tours'))
  // One invitation for each run of the walk, so that it can be repeated.
  const invited = Array.from({length: 21}, (_, n) => ({
    email: `relative${n}@safari.test`,
    id: person(n === 0 ? 1 : 32 + n),
  }))
  const names = Object.fromEntries(
    [...buildNames()].map(([id, name]) => [id, name])
  )
  privateFile(
    '/tmp/p/roster.csv',
    `full_name,email,gramps_id\n${invited
      .map(({email, id}) => `${names[id]},${email},${id}`)
      .join('\n')}\n`
  )
  operator(
    ...['invite', 'import', '--roster', '/tmp/p/roster.csv', '--tier', '1'],
    ...['--output-dir', '/tmp/p/drafts', '--inviter', 'owner'],
    ...['--site', origin]
  )
  const drafts = compose(
    ...['exec', '-T', 'companion', 'sh', '-c', 'cat /tmp/p/drafts/invite-*.txt']
  )
  writeFileSync(join(state, 'drafts.txt'), drafts, {mode: 0o600})
  const invitations = [...drafts.matchAll(/https:\/\/\S+\/invite#[\w-]+/g)].map(
    ([link]) => link
  )
  // Age the last link, to show the page of an expired one.
  compose(
    ...['exec', '-T', 'companion', 'python', '-c'],
    `import hashlib, sqlite3
digest = hashlib.sha256(b'${invitations.at(-1).split('#')[1]}').hexdigest()
db = sqlite3.connect('/var/lib/companion/trust.sqlite3')
with db: assert db.execute("UPDATE invitation_tokens SET expires_at='2020-01-01' WHERE token_hash=?", (digest,)).rowcount == 1`
  )
  writeFileSync(
    join(state, 'state.json'),
    JSON.stringify({
      host,
      origin,
      owner: secrets.owner,
      groupLink: compose(
        'exec',
        '-T',
        'companion',
        'cat',
        '/tmp/p/link'
      ).trim(),
      invitations,
      web: `${project}-grampsweb-1`,
      companion: `${project}-companion-1`,
      mail: `${project}-mail-1`,
    }),
    {mode: 0o600}
  )
  console.log(`Ready: ${invitations.length} invitations. Network ${network}.`)
}
function* buildNames() {
  const xml = String(
    run('python3', [
      '-c',
      'import gzip,sys;print(gzip.open(sys.argv[1]).read().decode())',
      join(state, 'tree', 'tree.gramps'),
    ])
  )
  for (const [, id, first, last] of xml.matchAll(
    /id="(P\d+)"><gender>.<\/gender><name[^>]*><first>([^<]+)<\/first><surname>([^<]+)/g
  ))
    yield [id, `${first} ${last}`]
}

if (command === 'up') await up()
else {
  compose('down', '--volumes', '--timeout', '5')
  for (const name of [network, ingress])
    spawnSync('docker', ['network', 'rm', name], {env})
  rmSync(state, {recursive: true, force: true})
}
