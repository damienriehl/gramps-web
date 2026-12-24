# Family site image

The `launch-change-flow` branch adds a review queue, a review item panel with a
family picture, person-page suggestions and overlays, My suggestions, invitation
redemption, and an identity claim and confirmation flow at first sign-in.

From a clean checkout of the revision to build, run these commands from the
repository root. The image version defaults to `26.12.0-family.20` and can be
overridden with the `FAMILY_VERSION` build argument.

```sh
npm ci && npm run build
docker build -f Dockerfile.family --build-arg GIT_REVISION="$(git rev-parse HEAD)" .
```

`family.8` carries the rc3 rehearsal frontend fixes (display names, admin member picker, relationship report detail, partner/parent labels, and a de-duplicated family picture) on the same API patch set.

`family.9` also carries the 401 refresh-and-retry frontend fix.

`family.10` also carries session-bound requests, account-change reload, map auth origin check and keyed instant additions.

`family.11` also keeps same-account tabs, drops `AbortSignal.any`, and labels unapplicable items.

`family.12` also carries the email sign-in and invitation guidance.

`family.13` also carries parent suggestions and disagreement comments; it needs companion rc3.7.

`family.14` also carries clearer suggestion and disagreement forms.

`family.15` also carries the step-by-step first sign-in and named parent suggestions; it needs companion rc3.8.

`family.16` also carries the corrected first visit; it needs companion rc3.9.

`family.17` also carries introductions for relatives who are not in the tree; it needs companion rc3.10.

`family.18` also carries lighter person pages and an eight-character password minimum; it needs companion rc3.11.

`family.19` also carries family-link sign-up and Guest access limits; it needs companion rc3.12.

`family.20` also carries name buttons on person pages and per-user local data; it needs companion rc3.13.

The next image also carries branch cards for newcomers and suggestions for reviewers; it needs a
companion with store schema 16.

The image overlays ten patches from the API fork on API v3.27.0 in the pinned
upstream image. The email button label patch (`c05174c`) overlays `api/emails.py`,
the translation template, and 14 `.po` catalogs with freshly compiled `.mo` files.
The access-token lifetime patch (`9f0b13d`) overlays `app.py` and `config.py` so
operators can set `GRAMPSWEB_JWT_ACCESS_TOKEN_EXPIRES` in seconds (minimum 120).
The access-revocation patch (`7e90174`) overlays `api/auth.py`,
`api/resources/token.py`, `app.py`, and `auth/__init__.py`.
The write-guards patch (`f9ab908`) adds `guard_references` on transactions and
`expected_id` on username-addressed user writes. It overlays
`api/resources/transactions.py`, `api/resources/user.py`, `api/tasks.py`, and
`auth/__init__.py`.
`3792b51`: review fixes (snapshot token issuance, unversioned tokens refused,
atomic token versions, expected account state, final-reference guard).
e71c62d: rc3 review fixes (reference-guard completeness, artifact and task-result
audiences bound to the requester, queued-job authorization rechecks; no schema change).
`9bcd1ae`: rc3.1 review fixes (uniform anonymous reset response, active-account
refresh, default-person preservation).
`a0c1355`: rc3.2 review fixes (guarded account writes keep the 409 mismatch
contract and the patch documents the reset contract).
`aee185e`: sign in and reset with an email address or username, including shared
mailboxes. Reset links are bound to the address.
`4ef1ab8`: media responses to a Guest carry `private, no-store`. Other roles get
`private, max-age=86400` at most, by the role in the verified token.
A private event or picture now reads exactly like a missing one.

`1dc360b`: the API refuses a Guest every route that its Guest list does not name,
and shows them a record only if a visible person leads to it. The app offers a
Guest people, families, events, charts and a search for people. It hides the
lists, map, timeline, places, sources, blog, exports, reports and history, shows
place and source names as text, and lets a Guest change only their password.

`62d2553`: names the site, limits exports, and suggests names. Two settings:

- `GRAMPSWEB_SITE_NAME` (default `Family tree`) is the name in e-mails, page
  titles, link previews and the installed app. Anybody with the address can see
  it. The app title in the administration settings, if set, takes its place
  inside the app.
- `GRAMPSWEB_MEMBERS_CAN_EXPORT` (default `false`): only editors and above may
  export the whole tree or download all media files. `true` gives this back to
  Members and Contributors. Guests never can.

`GET /api/search/suggestions/?query=` returns up to five visible names close to a
search that found nobody.

The app leaves import logs, record numbers and change stamps out of pages for
everyone below editor (`src/technicalRecords.js`, `src/noteLines.js`). It changes
no data: editors find them under "Technical details" and in edit mode.

"New in the tree" on Home groups what one person did of one kind on one day.
**Settings > Administration > Customization > Research accounts** (tree setting
`frontend.newsAccounts`, default `companion-service`) lists the accounts of
programs and researchers as `username = name`, separated by commas; without a
name, the news says "Family research".

The default colors are grays with one blue accent (`src/theme.js`). Colors saved
under **Customization > Theme colors** take their place; **Reset** there brings
the defaults back.

BuildKit fetches the full commit SHA from `API_PATCH_REF` and verifies it against
`API_PATCH_REV` (default `62d2553`), which is recorded in the OCI label
`org.opencontainers.image.api-patch.revision`.

## Map filters

The map opens on the signed-in relative's own ancestors, descendants, and their
spouses. Other choices are the line of their father or mother, everyone, and the
family of a chosen person. A user without a link to a person starts with everyone.

A place counts as approximate if it has a note of the type `Estimated location`,
a note that starts with these words, or a tag of that name. Gramps places have no
attributes.
