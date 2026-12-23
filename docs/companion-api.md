# Companion API integration

## First sign-in write-ins

In the form, the description always starts with the selected person's name.
For example, if Judith Rowan is the signed-in relative's mother, the form
confirms “Judith Rowan is my mother.”

The existing `POST /companion/api/me/identity/write-in` endpoint uses the
opposite point of view. `person` is the handle of the selected record.
`name` is the signed-in person's name. `relation` describes the signed-in
person **relative to the selected person**. The frontend converts the choice
before sending the request.

| Selected person is my… | API relation | Proposed change |
| --- | --- | --- |
| Mother or Father | `child` | Add the signed-in person as the selected person's child |
| Son or Daughter | `parent` | Add the signed-in person as the selected person's parent |
| Husband or Wife | `spouse` | Add the signed-in person as the selected person's spouse |
| Brother or Sister | `sibling` | Add the signed-in person to the selected person's parental family |
| Other relative | `other` | Send a relationship report for review |

For example, choosing Mother sends
`{"person":"fixture-judith","relation":"child","name":"Morgan Rowan"}`.
The backend constructs a birth suggestion with Judith as the parent and Morgan
as the proposed child. The semantics of existing requests and stored suggestions
are unchanged.

The server's optional `role` on a `parent` write-in specifies a parent slot for
the signed-in person. Choosing Son or Daughter tells us the selected person's
relationship, so the frontend omits `role` and the server chooses an available
slot. If the server requires shared-family confirmation, the frontend shows the
affected people and resubmits the confirmed draft with its `placement_token`.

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
