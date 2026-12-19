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

The image changes only the frontend and inherits API v3.27.0 from the pinned upstream image.
