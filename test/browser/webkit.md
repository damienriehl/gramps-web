# Testing in WebKit, the engine of Safari

`webkit.mjs` walks the site as a relative on an iPhone would: personal and
family links, password, photos, tree, map, search, suggestions, sign-out,
password reset, a new version, and going offline. It runs in WebKit, and in
Chromium for comparison. All people, places and pictures are invented.

WebKit comes from the official Playwright Docker image, so nothing is installed
on the host. The host needs ffmpeg for the invented recording. Use the image that matches the Playwright version.

```sh
export RELEASE_DIR=/path/to/release        # holds compose.yaml
export SITE_IMAGE=... COMPANION_IMAGE=...  # the images under test
work=$(mktemp -d) && mkdir "$work/out"
(cd "$work" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.66.1)

node test/browser/webkit-stack.mjs up "$work/state"
for engine in webkit chromium; do
  docker run --rm --init --ipc=host -m 3g --network safari-proxy \
    --add-host family.safari.test:127.0.0.1 \
    -e IDLE_MINUTES=6 -e SITE_BUILD -e OLD_BUILD \
    -v "$PWD/test/browser:/t:ro" -v "$work/node_modules:/node_modules:ro" \
    -v "$work/state:/state:ro" -v "$work/out:/out" -v "$PWD:/repo:ro" \
    mcr.microsoft.com/playwright:v1.66.1-noble \
    node /t/webkit.mjs /state /out $engine
done
node test/browser/webkit-stack.mjs down "$work/state"
```

- Look at every screenshot in `out/webkit` and `out/chromium`. A fault in both is
  general. A fault in WebKit alone is Safari's.
- A last argument picks parts, such as `invite,photos`. The parts are `invite`,
  `counts`, `photos`, `tree`, `map`, `tours`, `search`, `suggest`, `account`, `join`, `refresh`,
  `worker`, `build`, `dialogs`, `sweep` and `reset`. `reset` ends every session of
  the owner, so do not run it beside another part.
- `SITE_BUILD=/repo/dist` serves a local build in place of the image's.
  `OLD_BUILD` names an older build for `worker` to update from.
- One stack holds 20 invitations. `invite` and `suggest` use one each.
- `PROJECT` and `SUBNET_PREFIX` keep two stacks apart. With another `PROJECT`,
  change the network name above as well.
- Run `counts` with a fresh stack. It uses a spare invitation, checks that the
  admin sends no reports and intercepts the relative's reports before they reach
  the server. Check the visit, stories, written story and person requests across
  reloads. Each request should use the same address with no referrer or retry key.
- The map draws in software here and is slow. That says nothing about a phone.

This is the engine, not an iPhone. It cannot show the notch, Safari's toolbar, the
keyboard, zoom on focus, Keychain, an installed web app, Facebook's browser,
private browsing, low memory or older iOS versions. `webkit.mjs` checks the known
causes of some of these, such as inputs under 16 px. Test the rest on a phone.
