# Encore — Event Ticket Booking

A full-stack event discovery and ticket booking application built for the Incubyte Event Ticket Booking kata. The React single-page app uses a REST API built with Express and TypeScript, with SQLite for persistent data.

## Features

- Register and sign in with password hashing and expiring bearer tokens.
- Browse upcoming events and filter by name, venue, category, dates, and ticket price.
- Book multiple tickets with capacity validation and a price snapshot on each booking.
- View booking history and cancel eligible bookings before an event starts.
- Admin-only event creation, editing, deletion, and seat additions.
- Persistent SQLite storage with foreign keys, unique event codes, and transactional booking/cancellation.
- Responsive layouts for desktop and mobile.

## Requirements

- Node.js 24 or newer
- npm 11 or newer

## Local setup

From the repository root:

```powershell
npm install
Copy-Item backend\.env.example backend\.env
```

Edit `backend/.env` and replace `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` with private values. The JWT secret must be at least 32 characters and the seeded admin password at least 12 characters. Do not commit `.env`.

Create the initial admin account once:

```powershell
npm run seed:admin --workspace backend
```

Start the backend and frontend together:

```powershell
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The Vite development server proxies `/api` requests to the API at `http://localhost:3000`. To run either service separately, use `npm run dev --workspace backend` or `npm run dev --workspace frontend`.

The SQLite database is created automatically at `backend/data/events.sqlite`. Set `DB_FILE` in `backend/.env` to use another path. The database and environment files are ignored by Git.

## Build and deployment

GitHub Actions runs the backend tests, frontend lint, and production builds for pushes and pull requests targeting `master`. On pushes to `master`, it deploys the frontend to GitHub Pages.

GitHub Pages hosts static files only; it cannot run the Express API or keep the SQLite database. This frontend-only preview displays the app UI, but sign-in, event loading, and bookings require the backend and will not work until it is deployed. To enable them, deploy the backend to a host with persistent storage and configure its CORS policy for `https://vellanki-santhosh.github.io`. Then, in the GitHub repository, open **Settings → Secrets and variables → Actions → Variables**, add `VITE_API_URL` with the public API base URL ending in `/api` (for example, `https://your-api-host.example/api`). The value is embedded in the public frontend build and must not contain credentials.

When Actions finishes deploying, the frontend is available at [https://vellanki-santhosh.github.io/encore/](https://vellanki-santhosh.github.io/encore/). Local development continues to use the Vite `/api` proxy to `http://localhost:3000`.

## API overview

All event and booking endpoints require `Authorization: Bearer <token>`. Public registrations always receive the attendee role; use the seed script to provision an administrator.

| Method | Endpoint | Access |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Public |
| `POST` | `/api/auth/login` | Public |
| `GET` | `/api/events` | Authenticated |
| `GET` | `/api/events/search?name=&venue=&category=&from=&to=&minPrice=&maxPrice=` | Authenticated |
| `POST` | `/api/events` | Admin |
| `PUT` | `/api/events/:id` | Admin |
| `DELETE` | `/api/events/:id` | Admin |
| `POST` | `/api/events/:id/book` with `{ "tickets": 2 }` | Authenticated |
| `POST` | `/api/events/:id/add-seats` with `{ "seats": 20 }` | Admin |
| `GET` | `/api/bookings/me` | Authenticated |
| `POST` | `/api/bookings/:id/cancel` | Booking owner |

Event fields are `eventCode`, `name`, `venue`, `category`, `startsAt` (ISO 8601 date-time), `price`, and `seatsAvailable`. Search date parameters accept ISO dates; the end date is inclusive. Events with booking history cannot be deleted so that booking records remain auditable.

## Validation

Run the backend behavior tests, frontend lint, and both production builds:

```powershell
npm test
npm run lint
npm run build
```

The API tests cover role assignment, access controls, invalid login credentials, duplicate event codes, empty search parameters and text/date/price filtering, booking count and capacity, no-past-event booking, booking price snapshots, booking history (`GET /api/bookings/me`), cancellation ownership and timing, seat restoration, adding seats, and event deletion constraints.

### Latest test report

- **Backend API suite (`vitest run`)**: 1 test file passed, **13 / 13 tests passed** (`src/app.test.ts`)
- **Frontend linter (`oxlint`)**: 0 warnings, 0 errors (4 files, 116 rules)
- **Production builds (`tsc -p tsconfig.json` & `tsc -b && vite build`)**: passed cleanly

## Screenshots

Screenshots below were captured from the running local application with preview data. Avoid including real credentials or personal data in any replacement screenshots.

### Event discovery

![Event discovery page](docs/screenshots/event-discovery.png)

### My bookings

![My bookings page](docs/screenshots/my-bookings.png)

### Admin management

![Admin management page](docs/screenshots/admin-management.png)

## My AI Usage

GitHub Copilot in VS Code (Copilot SDK) and Antigravity (Gemini) were used during this assessment to translate the rubric into implementation tasks, draft the API and React application, propose and expand edge-case test cases, audit the codebase for subtle UI/query bugs, and verify build and test output. Every change was verified locally with `npm test`, `npm run lint`, and `npm run build`; AI-generated code should still be reviewed and understood before submission.

AI assistance helped move quickly from the assessment requirements to a working, tested application and prompted coverage of important edge cases such as duplicate event codes, capacity changes, cancellation ownership, and dates. Before submitting, I will personally review the code, verify the final behavior, and ensure I can explain the design and test choices in an interview.

The assessment requires AI chat exports in a root `prompts/` directory. `prompts/antigravity-session.jsonl` and `prompts/copilot-vscode-session.jsonl` contain the full JSONL session event exports. Local filesystem paths, personal contact details, credential values, and internal reasoning metadata have been redacted for privacy. The original conversation records are preserved; these files are not summaries or reconstructed transcripts.

## Submission checklist

- [ ] Review and understand the implementation and tests.
- [ ] Add final screenshots under `docs/screenshots/`.
- [ ] Confirm the redacted AI session exports in `prompts/` are suitable to share.
- [ ] Confirm no `.env`, credentials, or personal data are staged.
- [ ] Create and publish a new public repository or produce a verified Git bundle.
