# University Technology Festival

Task 2 adds individual workshop entries, competition teams, division-ranked waiting lists, organizer oversight and persistent participant notices. Waiting entries consume zero allowance. Each confirmed entry counts toward the limit of three for every member, including after registration closes.

A React catalog and account portal served by Express with MongoDB persistence. The festival profile is **P01**. The seed configures **16–18 January 2027** and sets the festival clock to **8 January 2027 at 12:00 PKT**. Seven published records include workshops and competitions, with three Open, two Upcoming and two Closed.

## Task 3 submission

- [Live festival](https://aban-eight.vercel.app)
- [Sign in](https://aban-eight.vercel.app/sign-in)
- [API base](https://aban-eight.vercel.app/api)
- [API operations](API.md)

Task 3 adds the public program, venue allocations, conflict checks, invoicing, simulated payments, refunds, attendance, judging, versioned results and appeals. Dedicated test access includes the festival administrator, two organizers, a participant and three judges. See the separately submitted `README.credentials.md` for sign-in details.

## Run locally

Use Node.js 22 and a running MongoDB instance. Copy `.env.example` to `.env`. Set the connection URI and three dedicated account email/password pairs. Seed passwords require at least 12 characters. The seed uses the supplied account credentials when it creates each account.

```sh
npm ci
npm run seed
npm run dev
```

Open the URL printed by Vite. To run the production frontend locally, use `npm run build` and `npm start`, then visit `http://localhost:3000`.

For a blank program, run `npm run seed -- --accounts-only` on a new database. Sign in as the administrator to set the title, first date and initial clock in Admin Dashboard.

Set `SEED_PARTICIPANT_EMAIL` and `SEED_PARTICIPANT_PASSWORD` in the local `.env` to provision a dedicated participant. On an existing festival run `npm run seed -- --participant-only`. The local `README.credentials.md` holds private test access for submission and is excluded from Git.

Set the three pairs of judge seed variables from `.env.example` and run `npm run seed -- --assessment` to add the three judge accounts. On the seeded festival it also adds the Workshop `WS101` and Competition `CP201` to the first day's program when those events have no allocation.

`npm test` starts a temporary MongoDB instance and tests the API, including simultaneous publication attempts, account permissions, catalog ordering and clock transitions. The first test run may download a MongoDB binary.

## Deploy

1. Push the project to `main` in a private GitHub repository.
2. Provision a MongoDB database reachable by the web service. Set up a database user with read/write access to the application database.
3. Connect the repository as a Render Blueprint using `render.yaml`. Enter the MongoDB URI and six seed account values in Render. The service runs the seed on startup. The seed preserves an existing festival and existing account passwords.
4. Open the HTTPS service URL in a fresh browser. Confirm the landing page, check the three roles using the dedicated test accounts, and verify the current `main` SHA against the running deployment.
5. Privately submit the HTTPS site and API URLs, private repository URL, deployed commit ID and test access for the administrator, both organizers, participant and all three judges through the course submission channel.

The deployment expects one Express service behind the hosting proxy. Set `TRUST_PROXY=true` for Render and `NODE_ENV=production` for secure session cookies. Keep the MongoDB URI and passwords in the host's secret settings or the ignored local `.env`. The public catalog survives deployment restarts through MongoDB.

### Vercel

Deploy this repository with the Vite preset. In the Vercel project, set the server-side `FESTIVAL_MONGODB_URI` variable for Production to the Atlas connection string used when you ran `npm run seed`. The function prefers this variable when set and otherwise reads `MONGODB_URI`, which an Atlas integration can manage. Set `MONGODB_DB` to the database name you seeded. It defaults to `technology_festival`. Deploy `main` after saving the variables. The Vercel function serves the Express API at `/api` on the same domain as the React app, keeping session cookies on that origin. The Vercel build does not seed accounts.

## Routes

| View | Path |
| --- | --- |
| Home | `/` |
| Events | `/events` |
| Event Details | `/events/:code` |
| Sign In | `/sign-in` |
| Register | `/register` |
| Participant Dashboard | `/participant-dashboard` |
| My Profile | `/my-profile` |
| Organizer Dashboard | `/organizer-dashboard` |
| Manage Events | `/manage-events` |
| Admin Dashboard | `/admin-dashboard` |
| Users | `/users` |
| Registration | `/registration`, `/registration/:code` |
| My Teams | `/teams` |
| Notices | `/notices` |
| Organizer event entries | `/manage-events/:code/entries` |
| Festival Program | `/program` |
| Competition Results | `/results` |
| My Schedule and appeals | `/agenda` |
| Entry Statement | `/statements/:id` |
| Event allocation | `/manage-events/:code/allocation` |
| Event attendance | `/manage-events/:code/attendance` |
| Judging | `/judging` |
| Venues | `/venues` |
| Finance | `/finance` |
| Operations and audit trail | `/operations` |

Judges use My Profile to view their own identity. MongoDB stores the program, registrations and Task 3 operational records in one versioned document. Each write is checked again if a competing write wins, so capacity, eligibility, balances and promotion rules apply to the same revision. This model targets a single festival within MongoDB's document size limit.
