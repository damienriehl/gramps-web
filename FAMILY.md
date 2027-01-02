# Family site image

The `launch-change-flow` branch adds a review queue, a review item panel with a
family picture, person-page suggestions and overlays, My suggestions, invitation
redemption, and an identity claim and confirmation flow at first sign-in.

From a clean checkout of the revision to build, run these commands from the
repository root. The image version defaults to `26.12.0-family.51` and can be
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

`family.21` also carries the member menu and Home, family filters and stories on the map, starting
points for newcomers, photo reports, simpler suggestion forms, the family link card and the gray
theme; it needs companion rc3.14.

`family.22` also carries “Which one is you?” with cards and one search field, the welcome and
“That's not me” on a relative's own page, and one-tap answers for admins; it needs companion rc3.15.

`family.24` also carries sign-up without a wait while the family link has an open window, the answer page
and “Who joined” for admins; it needs companion rc3.15.1 and also works with rc3.15.

`family.32` also carries tours and voices on the map, contact details for admins on a person page,
an account for each relative who shares an email address, and
the question whether a relative knows somebody who waits; it needs companion rc3.16.

`family.33` also leaves sounds out of Photos until somebody filters for them.

`family.34` also shows living relatives' birth dates with month and year; it needs the companion of
the birth date release. `api-overlay.txt` lists the API files that the image takes. Before each build, run
`sh scripts/check-api-overlay.sh API_CHECKOUT v3.27.0 PINNED_REVISION`. It fails if a changed file is
missing from the list.

`family.35` also carries the activity page and the reading limits for members, both off until an operator
turns them on, the Review queue with one card for each decision, and the question about people with the
same name; it needs the companion of the same release.

`family.36` also asks one short route for both lists on Home, and takes the API in which relatives read the day that they typed. It needs the companion that writes version 2 of its list of readers: with an older one, everybody below Editor sees months.

`family.37` also shows the words of a story to accounts for which the recordings service opened transcripts, plays a story with a new player, and calls sound files voice clips in Home's news. It needs the recordings service that knows transcripts; with an older one, nothing of them shows.

`family.38` changes no page. Its API sends account mail only to a server whose certificate it can check, tries a reset mail twice more after a short trouble, and counts the ones that were lost.

`family.39` changes no page. Its API opens no birth day through a merge of doubles or a brother or sister without proof. It needs the companion that writes version 3 of its list of readers: with an older one, everybody below Editor sees months.

`family.40` also lets an admin take one text or one name out of the words of a story, and a search no longer puts its words into the web address. It needs the recordings service that knows removals.

`family.41` also says honestly whether a save was stored. Its API lets a hidden record disappear at once, and refuses tree imports and restores unless `GRAMPSWEB_ALLOW_TREE_IMPORT` is true.

`family.42` also lets relatives add photos, for the accounts that the companion lists, and take pictures down. It needs companion rc3.22; with an older one, nothing of it shows.

`family.43` also keeps the Stories page still while its settings arrive, asks again when recordings are not ready yet, and explains the text of recordings in the privacy policy. Its policy fits a recordings service whose transcripts are open to everyone.

`family.44` also opens People and the map in the reader's own family, with one button for the whole tree, and asks for each page's data once. It needs the API at 74557c9 and no new companion.

`family.45` also carries easier adding: partners, children and parents from the family picture on a person page. It needs companion rc3.23 and its switch `COMPANION_EDIT_PICTURE`; without them the pages stay as before.

`family.46` also has a page with open questions that relatives can answer. It needs companion rc3.24.

`family.47` also opens the map at once at the right place and asks for the photo options once. Name lists are counted without loading every person.

`family.48` also refuses a save from a page that was opened before somebody else changed the same record. The typed text stays. Typed answers on the questions page survive a reload and a renewed sign-in.

`family.49` also lets a close relative crop the main picture and lets an Editor move a tag to another person. It needs companion rc3.27.

`family.50` reads Home's news in up to two pages of 100 rows, then up to four pages of 200 rows. Home still decides whether it has enough news after each 100 rows. The API at ae3940d caps and prices changes in batches of 100 transactions. It works with the companion required by `family.49`.

`family.51` adds the privacy text about photos and its notice, for the day photos open to everyone. Set that day's date in `src/recordings/privacyPolicy.js` first. It uses the API of family.50 and companion rc3.27.

The image overlays the patches from the API fork on API v3.27.0 in the pinned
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

`44340cf`: asks a Guest who reads very much to take a short break
(`GRAMPSWEB_GUEST_LIMIT_PAGES`, `GRAMPSWEB_GUEST_LIMIT_IMAGES`), and tells reviewers how often.

`31e5c71`: the tree's history, single revisions and undo previews are for editors and above,
because they keep values that somebody removed on purpose. `GET /api/news/` gives Members the
author, the kind of change and the record's handle, and no old or new value.

`139eecf`: the site's blue in e-mails and on the password page.

`aff22d7`: running a report needs the export permission, because a report can hold the whole
tree. The list of reports stays open. `GRAMPSWEB_MEMBERS_CAN_EXPORT` takes true/yes/on/1 or
false/no/off/0, and any other value stops the start.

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
`API_PATCH_REV`, which is recorded in the OCI label
`org.opencontainers.image.api-patch.revision`.

## Map filters

The map opens on the signed-in relative's own ancestors, descendants, and their
spouses. Other choices are the line of their father or mother, everyone, and the
family of a chosen person. A user without a link to a person starts with everyone.

A place counts as approximate if it has a note of the type `Estimated location`,
a note that starts with these words, or a tag of that name. Gramps places have no
attributes.

## Stories on the map

An event of the type `Story` or `Shipwreck` is a story. Its description is the title, its notes
tell what happened, and the people who refer to it take part in it. The **Stories** button on the
map shows every one of them as a blue star, and the other pins fade. A reader who never chose whose
places to see gets everyone's stories, and the choice above the map says so. Turning Stories off
brings the earlier view back. A branch that the reader chose stays, and then the map shows the
stories of those people. Stories close together share a star with their number. A click zooms in, or
opens the stories of one spot. Without the button, the whole world shows only stories with the tag
`Map highlight`. The others show from zoom level 7 (`STORY_ZOOM` in `src/stories.js`) or with a
family filter. The button appears only if the tree has a story with a place, and the list beside it
names the places with stories too.

A story can carry the voice that tells it: attach a **private** sound file to the event, with the
attributes `Speaker` (a name) and `Seconds` (the length). The story then shows one button to play it.
Mono AAC in an `.m4a` file plays everywhere. Only the first private sound file of an event counts, and
nothing loads before the click.

## Tours on the map

Beside **Stories**, **Tours** lists ordered walks through the family's places. A tour draws a numbered
line, and the panel shows one stop at a time with Back and Next, the arrow keys, or a swipe. Each stop
says in plain words how sure it is, and opens its story. The button appears only to Members and higher
roles, and only if the companion serves tours that they can read. The words come from the companion's
private `tours` file (see its `docs/companion.md`), so none are here. The place in a tour stays with
the browser tab until sign-out. The browser's Back goes from a story to its stop, from there to the list, and
then to the map. At least two fifths of a phone's screen show the text.

## Zooming into a scan

A zoomed picture loads once more at up to 4,000 pixels, or 6,000 on a large screen. Each one counts
as one picture towards a Guest's limit.
