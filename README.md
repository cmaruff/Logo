# Logo Creator Pro — Railway Setup Guide

## What's in this folder

```
.
├── server.js          ← Express server (API endpoints + static file serving)
├── package.json       ← Node dependencies (express + stripe)
├── .env.example       ← Copy to .env for local dev
└── public/
    ├── index.html         ← Main app (auth → design → approve → pay → download)
    └── ai-generator.html  ← Advanced AI studio (10 concepts + annotation refinement)
```

## Run locally

```bash
npm install
cp .env.example .env   # fill in ANTHROPIC_API_KEY and STRIPE_SECRET_KEY
npm start              # http://localhost:3000
```

`GET /api/health` returns a JSON status showing whether each API key is loaded.

---

## Deploy to Railway — step by step

### Step 1 — Upload to Railway

Option A — GitHub (recommended):
1. Create a new GitHub repository (github.com → New repository)
2. Upload all these files to it
3. In Railway dashboard → "New Project" → "Deploy from GitHub repo"
4. Select your repository → Railway deploys automatically

Option B — Railway CLI:
1. Install: npm install -g @railway/cli
2. Run: railway login
3. Run: railway init  (in this folder)
4. Run: railway up

### Step 2 — Add environment variables (safely)

In Railway dashboard → your project → **Variables** tab → Add these:

| Variable | Where to get it | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | console.anthropic.com/settings/keys | `sk-ant-...` |
| `STRIPE_SECRET_KEY` | dashboard.stripe.com/apikeys | `sk_test_...` for testing, `sk_live_...` for production |
| `STRIPE_WEBHOOK_SECRET` | filled in during Step 4 | `whsec_...` |
| `URL` | the Railway URL after first deploy | used for Stripe success/cancel redirects |

Railway encrypts these at rest and injects them at runtime — they never
appear in the bundled HTML/JS, so a visitor can't extract them from the
browser. Locally you put the same values in `.env` (which is gitignored).
The server reads them from `process.env` only; they are never logged
or returned to the client.

### Step 3 — Get your URL

After the first deploy, Railway gives you a URL like
`https://logo-creator-pro-production.up.railway.app`. Copy it into the
`URL` variable and redeploy.

### Step 4 — Hook up the Stripe webhook

In Stripe Dashboard → **Developers → Webhooks → Add endpoint**:

- **Endpoint URL**: `https://<your-railway-url>/api/stripe-webhook`
- **Events to send**: `checkout.session.completed`, `invoice.finalized`, `invoice.paid`
- Copy the **Signing secret** (`whsec_...`) → paste into `STRIPE_WEBHOOK_SECRET` in Railway → redeploy.

The webhook confirms payments reliably even if the buyer closes the tab,
and captures the hosted invoice URL the moment Stripe finalises it.

Without the webhook the site still works — the success page will verify
the session directly against Stripe's API instead — but the webhook makes
things faster and more reliable.

### Step 5 — Test

1. Open your Railway URL.
2. Enter an email.
3. Generate a logo (use the 10-concept studio for the full experience).
4. Approve a few formats → Pay $50 AUD → use Stripe test card `4242 4242 4242 4242` (any future date, any CVC).
5. Downloads unlock on the success page; the invoice appears under "View invoices" once the webhook fires.

`GET /api/health` returns `{anthropic, stripe, webhook}` booleans so you can
confirm every key is wired up.

---

## Going live

- Swap `STRIPE_SECRET_KEY` from `sk_test_...` to `sk_live_...`.
- Create a **new** webhook endpoint in live mode (test and live have
  separate signing secrets). Update `STRIPE_WEBHOOK_SECRET` accordingly.
- Add a custom domain in Railway → Settings → Domains, and update `URL`.

---

## Costs

- Railway: Free $5 credit/month — this app will likely run within that
- Anthropic: ~$0.003 per logo generation (10 logos costs about 3 cents)
- Stripe: ~1.75% + $0.30 per transaction (you keep ~$48.93 per $50 sale)
