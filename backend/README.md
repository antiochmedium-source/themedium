# The Medium — backend

Booking, negotiation, and escrow-hold API. Every action that moves money — new
request, counter-offer, accept, reject, session start — goes through this
service, never through the browser directly.

## How the money actually moves

- **New request** → Stripe `PaymentIntent` with `capture_method: manual`,
  confirmed against the booker's saved card. This is an authorization hold —
  nothing is charged yet.
- **Counter-offer that changes the price** → the old hold is canceled (full
  release, no fee, since nothing was captured) and a new hold is placed for
  the new amount, on the same saved card.
- **Counter-offer that only changes the time, not the price** → no Stripe
  call at all, just a new row in the negotiation thread.
- **Accept** → booking is locked in. Still no capture — the hold just sits
  there until the session starts.
- **Reject / withdraw** → the hold is canceled, full release.
- **Session start time arrives** → the capture loop (`src/jobs/captureLoop.js`,
  running every 30s inside the server, backed up by the GitHub Action) calls
  `paymentIntents.capture`. This is the moment the charge actually happens
  and money starts moving toward your bank account.

## One-time setup

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in:
   - `DATABASE_URL` — a Postgres connection string (Supabase, Render, Neon, Railway all provide one)
   - `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` — from your Stripe dashboard
   - `HOST_PASSCODE` — whatever you'll type into "Host View" on the frontend
   - `CRON_SECRET` — any long random string
3. `npm run migrate` — applies `src/schema.sql` to your database
4. `npm start` — runs the API on `PORT` (default 3000)

## Deploying for free

- **Backend**: Render free web service. It'll spin down after 15 min idle —
  that's fine for browsing, but it means the in-process capture loop pauses
  too while asleep. That's exactly what the GitHub Action backup is for: it
  pings `/api/cron/capture-due` every 5 minutes, and an incoming request wakes
  a sleeping Render instance back up. Add two repo secrets for the workflow to
  use: `BACKEND_URL` (your Render URL) and `CRON_SECRET` (matching your `.env`).
- **Database**: Supabase or Neon free Postgres tier.
- **Note on precision**: the free-tier combination gets you within a few
  minutes of the exact start time, not to the second. If exact-second release
  matters more than the free tier's cost savings, upgrading just the backend
  to Render's $7/mo Starter plan (no spin-down) is the single highest-value
  paid upgrade — it lets the 30-second in-process loop run continuously.

## Stripe webhook

Point a webhook endpoint at `https://your-backend/webhooks/stripe` in the
Stripe dashboard, subscribed at minimum to `payment_intent.payment_failed`.
Copy the signing secret it gives you into `STRIPE_WEBHOOK_SECRET`.

## Frontend integration notes

The frontend needs to do two things this version of the HTML file doesn't
yet do, both using [Stripe.js](https://stripe.com/docs/js) client-side:

1. Call `POST /api/bookers/setup-intent` with `{ bookerToken, name }`, then
   use the returned `clientSecret` with `stripe.confirmCardSetup(...)` and
   Stripe Elements to collect a card. This only happens once per booker.
2. Send the resulting `payment_method` id to
   `POST /api/bookers/save-payment-method`, then proceed to
   `POST /api/bookings` as normal — the backend reuses that saved card for
   every hold and re-hold from then on, so nobody re-types their card during
   a negotiation.

All other calendar/negotiation logic (the grid, turn-taking, conflict
highlighting) can call this API's JSON routes directly and drop the
`window.storage` calls from the current prototype.

## API summary

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/bookers/setup-intent` | — | Start card collection for a booker |
| `POST /api/bookers/save-payment-method` | — | Attach the confirmed card to a booker |
| `GET /api/bookings` | optional host passcode | Calendar feed, redacts hidden requests |
| `POST /api/bookings` | `x-booker-token` | Submit a request, places the hold |
| `POST /api/bookings/:id/counter` | host passcode or booker token | Propose a new time/price |
| `POST /api/bookings/:id/accept` | host passcode or booker token | Lock in the current proposal |
| `POST /api/bookings/:id/reject` | host passcode or booker token | Decline / withdraw, full refund |
| `POST /api/cron/capture-due` | `x-cron-secret` | Capture any bookings whose start time has passed |
