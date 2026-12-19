# Family site image

The `launch-change-flow` branch adds a review queue, a review item panel with a
family picture, person-page suggestions and overlays, My suggestions, invitation
redemption, and an identity claim and confirmation flow at first sign-in.

From a clean checkout of the revision to build, set `FAMILY_VERSION` to the
desired release version and run these commands from the repository root.

```sh
npm ci && npm run build
docker build -f Dockerfile.family --build-arg GIT_REVISION="$(git rev-parse HEAD)" --build-arg FAMILY_VERSION="$FAMILY_VERSION" .
```

The image overlays two patches from the API fork on API v3.27.0 in the pinned
upstream image. The email button label patch (`c05174c`) overlays `api/emails.py`,
the translation template, and 14 `.po` catalogs with freshly compiled `.mo` files.
The access-token lifetime patch (`9f0b13d`) overlays `app.py` and `config.py` so
operators can set `GRAMPSWEB_JWT_ACCESS_TOKEN_EXPIRES` in seconds (minimum 120).

BuildKit fetches the full commit SHA from `API_PATCH_REF` and verifies it against
`API_PATCH_REV` (default `9f0b13d`), which is recorded in the OCI label
`org.opencontainers.image.api-patch.revision`.
