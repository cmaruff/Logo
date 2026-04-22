# Logo Creator Pro — Railway Setup Guide

## What's in this folder

```
logo-creator-railway/
  server.js          ← Express server (handles API + serves HTML files)
  package.json       ← Node dependencies (express + stripe)
  public/
    index.html       ← Main app (all screens, Stripe payment flow)
    ai-generator.html← AI logo creator (10 concepts + annotation tool)
  README.md          ← This file
```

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

### Step 2 — Add environment variables

In Railway dashboard → your project → Variables tab → Add these:

  ANTHROPIC_API_KEY   = sk-ant-...     (from console.anthropic.com)
  STRIPE_SECRET_KEY   = sk_test_...    (test key from stripe.com dashboard)
  URL                 = https://your-app.railway.app  (your Railway URL, add after first deploy)

### Step 3 — Get your URL

After deploying, Railway gives you a URL like:
  https://logo-creator-pro-production.up.railway.app

Copy it, add it as the URL environment variable, then redeploy.

### Step 4 — Test

Open your Railway URL → go to AI Logo Creator → type "Rays Bakery" → Generate 10 concepts.
It should work straight away.

For Stripe test payments use card: 4242 4242 4242 4242 (any future date, any CVC)

---

## Going live

When ready for real payments:
- Change STRIPE_SECRET_KEY from sk_test_... to sk_live_...
- Add a custom domain in Railway → Settings → Domains

---

## Costs

- Railway: Free $5 credit/month — this app will likely run within that
- Anthropic: ~$0.003 per logo generation (10 logos costs about 3 cents)
- Stripe: ~1.75% + $0.30 per transaction (you keep ~$48.93 per $50 sale)
