# Festival API

The deployed API base is `https://aban-eight.vercel.app/api`. The React app uses JSON and the same-origin session cookie. State-changing requests require the header `X-Festival-Request: 1`. Task 3 writes also require a client-generated `operationId` in the JSON body. Reuse that ID and the identical payload when retrying the same request. An ID used for a different operation is rejected. Errors include an `error` message. Times are festival-local Pakistan time with minute precision. Monetary values are whole PKR. Result scores and criterion averages are returned as integer hundredths.

## Public and authentication

| Method and path | Parameters or payload |
| --- | --- |
| GET `/health`, `/home` | Database health or festival summary |
| GET `/events` | Optional `search`, `format`, `state`, `sort`, `page` |
| GET `/events/:code` | Event details, remaining places, cancellation record and public session |
| GET `/program` | Optional `day` and `venue`, applied jointly to scheduled sessions |
| GET `/results`, `/results/:code` | Published competitions or one event's ranking. Optional `version` selects an immutable publication. |
| GET `/session` | Current account, if signed in |
| POST `/register` | `name`, `email`, `password`, `university`, `division` |
| POST `/sign-in`, `/sign-out` | `email` and `password` for sign-in |

## Participant

| Method and path | Parameters or payload |
| --- | --- |
| PATCH `/profile` | `name`, `university` |
| GET `/participant`, `/participant/registration` | Dashboard or entries, teams, invitations, notices and counts |
| POST `/participant/teams` | `code`, `name` |
| POST `/participant/teams/:id/invitations` | `email` |
| PATCH `/participant/invitations/:id` | `decision` of `Accepted`, `Declined`, or `Revoked` |
| POST `/participant/teams/:id/leadership` | `memberId` |
| POST `/participant/teams/:id/leave` | Leave an unlocked roster |
| POST `/participant/events/:code/entries` | Optional `teamId` for a competition |
| POST `/entries/:id/withdraw` | Entrant, captain or owner. Owner supplies `reason`. |
| PATCH `/participant/notices/:id` | Mark one notice read |
| GET `/participant/schedule` | Confirmed sessions, waiting and unscheduled entries, past entries and personal results |
| GET `/statements/:id` | Statement by entry ID, available to roster members and administrators |
| POST `/statements/:id/payments` | `reference`, full outstanding `amount`, `operationId` |
| POST `/results/:code/appeals` | `criterion`, `grounds`, `operationId` |

## Organizer

| Method and path | Parameters or payload |
| --- | --- |
| GET `/organizer`, `/organizer/events/:code/entries` | Owned events or entry and queue details |
| POST `/organizer/events`, PATCH `/organizer/events/:code` | Event code on create, title, description, format, capacity, fee, opening, closing |
| POST `/organizer/events/:code/publish`, `/unpublish` | Change publication through event policy |
| GET `/organizer/events/:code/allocation` | Current allocation and version, venues and judge options |
| PUT `/organizer/events/:code/allocation` | `venueCode`, `day`, `start`, `end`, `judgeIds`, current `version` (0 for first allocation), `operationId` |
| GET, POST `/organizer/events/:code/attendance` | View the roster or open attendance with `operationId` |
| PUT `/organizer/events/:code/attendance` | `decisions` with `entryId`, `memberId`, `decision` of Present or Absent, `finalize` boolean, `operationId` |
| POST `/organizer/events/:code/results` | Publish complete results with `operationId` |

## Judge

| Method and path | Parameters or payload |
| --- | --- |
| GET `/judge/competitions` | Assigned sessions and eligible teams with the judge's own drafts and submissions |
| PUT `/judge/competitions/:code/teams/:id` | `scores` keyed by Design, Execution and Impact, `submit` boolean, `operationId` |

## Administrator

| Method and path | Parameters or payload |
| --- | --- |
| GET `/admin`, GET/POST `/admin/users` | Dashboard, filtered user list or account creation |
| PATCH `/admin/festival`, POST `/admin/clock` | Configure title, first date and initial clock, or advance the clock |
| GET/POST `/admin/venues`, PUT `/admin/venues/:code` | List venues, or write `name`, `seats`, `operationId` and `code` for creation |
| GET `/admin/finance` | Optional joint `organizer` and `code` filters and `search` by entry ID or payment reference |
| POST `/admin/statements/:id/decisions` | `reference`, `decision` of Verified or Rejected, rejection `reason`, `operationId` |
| POST `/admin/statements/:id/refunds` | `transactionId`, installment `amount`, `operationId` |
| POST `/admin/events/:code/cancel` | Optional `reason`, `operationId` |
| GET `/admin/operations` | Cancellable events, appeals, and audit trail filtered by `code` and `action` |
| POST `/admin/appeals/:id/rulings` | Current ranking `version`, `decision` of Accepted or Rejected, `reason`, `certifiedScore` for acceptance, `operationId` |
