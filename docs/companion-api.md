# Companion API integration

## First sign-in introductions

When a relative cannot find themselves, the form reads back the named person's
relationship to the relative. For example, “Judith Rowan is my mother.”

The frontend sends that direction to `POST /companion/api/me/introductions`.
The body contains the named person's handle as `relative`, the chosen value as
`relation`, the applicant's `name`, and nullable `birth_year` and `note`.
Each account can have one open introduction. The server returns the introduction
with 201 when it creates one and 200 when it replaces the open one.

My suggestions reads the latest introduction from `GET /companion/api/me`.
The reviewer queue returns an introduction in the `introduction` field of a
Relatives item. The reviewer can pass `{"person":null}` to
`POST /companion/api/introductions/<id>/done`, or pass a selected person's
handle to verify the account's link and close the message. The same route
accepts legacy `report-…` IDs. Neither action edits family tree records.

The earlier write-in route remains part of the server API for older clients.

## Invitations and sign-in

The public invitation inspect and redeem routes use `error.type` to
distinguish the four HTTP 410 outcomes. Only `invitation_used`,
`invitation_expired`, and `invitation_declined` receive specific copy.
`invitation_unavailable` and unrecognized 410 codes receive generic copy.
The frontend displays no account or person details for any of these results.

Invitation inspect and redeem, password sign-in, and access-token refresh
retry HTTP 429 at most five times. Each retry waits for `Retry-After` or
1–2 seconds with jitter if the header is absent or invalid. Other failed
requests keep their existing handling.

Set `window.grampsjsConfig.appTitle` for a site-wide sign-in heading. The
frontend can also use the current tree's configured `frontend.appTitle`
when available. With neither configured title, the sign-in heading names the
family tree.
