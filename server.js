const path = require("path");
const fs = require("fs");
const express = require("express");

const app = express();
const PORT = process.env.PORT || 3000;

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "";
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";
const PUBLIC_URL = process.env.URL || `http://localhost:${PORT}`;
const PRICE_AUD_CENTS = 5000;

const stripe = STRIPE_SECRET_KEY ? require("stripe")(STRIPE_SECRET_KEY) : null;

/* ───────── Tiny file-backed order store ─────────
   Records payment metadata keyed by Stripe session ID so webhook-confirmed
   payments survive tab closes and browser state loss. Logo SVG data stays
   in the buyer's browser — we never store their creative work server-side. */
const DATA_DIR = path.join(__dirname, "data");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");

function loadOrders() {
  try {
    if (fs.existsSync(ORDERS_FILE)) return JSON.parse(fs.readFileSync(ORDERS_FILE, "utf8"));
  } catch (e) {
    console.error("orders.json unreadable, starting fresh:", e.message);
  }
  return {};
}

let ORDERS = loadOrders();

function saveOrders() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = ORDERS_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(ORDERS, null, 2));
    fs.renameSync(tmp, ORDERS_FILE);
  } catch (e) {
    console.error("Failed to persist orders:", e.message);
  }
}

function upsertOrder(sessionId, patch) {
  ORDERS[sessionId] = { ...(ORDERS[sessionId] || {}), ...patch, updatedAt: Date.now() };
  saveOrders();
  return ORDERS[sessionId];
}

/* ───────── Stripe webhook MUST be mounted before express.json() ─────────
   Signature verification needs the exact raw bytes Stripe signed. */
app.post(
  "/api/stripe-webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    if (!stripe) return res.status(500).send("Stripe not configured");
    if (!STRIPE_WEBHOOK_SECRET) return res.status(500).send("STRIPE_WEBHOOK_SECRET not configured");

    const sig = req.headers["stripe-signature"];
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);
    } catch (e) {
      console.error("Webhook signature verification failed:", e.message);
      return res.status(400).send(`Webhook Error: ${e.message}`);
    }

    try {
      if (event.type === "checkout.session.completed") {
        const s = event.data.object;
        upsertOrder(s.id, {
          paid: s.payment_status === "paid",
          status: s.payment_status,
          email: s.customer_email || s.customer_details?.email || null,
          amountTotal: s.amount_total,
          currency: s.currency,
          customerId: s.customer || null,
          logoSlug: s.metadata?.logoSlug || null,
          approvedFormats: (s.metadata?.approvedFormats || "").split(",").filter(Boolean),
        });
      } else if (event.type === "invoice.finalized" || event.type === "invoice.paid") {
        const inv = event.data.object;
        const url = inv.hosted_invoice_url || inv.invoice_pdf || null;
        // Match by customer — one customer typically has one open session at a time
        Object.keys(ORDERS).forEach((sid) => {
          if (ORDERS[sid].customerId && ORDERS[sid].customerId === inv.customer) {
            upsertOrder(sid, { invoiceUrl: url });
          }
        });
      } else if (event.type === "checkout.session.expired") {
        const s = event.data.object;
        if (ORDERS[s.id]) upsertOrder(s.id, { status: "expired" });
      }
      console.log(`[webhook] ${event.type} handled`);
    } catch (e) {
      console.error("Webhook handler error:", e.message);
    }

    res.json({ received: true });
  }
);

/* ───────── JSON + static for everything else ───────── */
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    anthropic: Boolean(ANTHROPIC_API_KEY),
    stripe: Boolean(STRIPE_SECRET_KEY),
    webhook: Boolean(STRIPE_WEBHOOK_SECRET),
    publicUrl: PUBLIC_URL,
    orders: Object.keys(ORDERS).length,
  });
});

/* ───────── Claude proxy (SVG logo generation) ───────── */
app.post("/api/generate-logo", async (req, res) => {
  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY not configured on the server" });
  }
  const { prompt, maxTokens } = req.body || {};
  if (!prompt || typeof prompt !== "string") {
    return res.status(400).json({ error: "Missing 'prompt' string in request body" });
  }

  const models = [
    "claude-sonnet-4-6",
    "claude-haiku-4-5-20251001",
    "claude-opus-4-7",
  ];

  let lastErr = "";
  for (const model of models) {
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: Math.min(Number(maxTokens) || 2000, 4000),
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!r.ok) {
        const body = await r.text();
        lastErr = `${model}: HTTP ${r.status} ${body.slice(0, 200)}`;
        continue;
      }
      const data = await r.json();
      const text = (data.content || [])
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      return res.json({ text, model });
    } catch (e) {
      lastErr = `${model}: ${e.message}`;
    }
  }
  res.status(502).json({ error: `All Claude models failed. ${lastErr}` });
});

/* ───────── Stripe Checkout ───────── */
app.post("/api/create-checkout", async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: "STRIPE_SECRET_KEY not configured on the server" });
  }
  const { userEmail, approvedCount, approvedFormats, logoSlug } = req.body || {};
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: userEmail || undefined,
      line_items: [
        {
          price_data: {
            currency: "aud",
            product_data: {
              name: "Logo Creator Pro — complete format pack",
              description: `${approvedCount || 0} approved formats · ${logoSlug || "logo"}`,
            },
            unit_amount: PRICE_AUD_CENTS,
          },
          quantity: 1,
        },
      ],
      invoice_creation: { enabled: true },
      metadata: {
        logoSlug: String(logoSlug || "logo").slice(0, 80),
        approvedCount: String(approvedCount || 0),
        approvedFormats: (approvedFormats || []).join(",").slice(0, 480),
      },
      success_url: `${PUBLIC_URL}/?success=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${PUBLIC_URL}/?cancelled=true`,
    });

    // Pre-register the order so a fast webhook can find a slot.
    upsertOrder(session.id, {
      paid: false,
      status: "pending",
      email: userEmail || null,
      logoSlug: logoSlug || null,
      approvedFormats: Array.isArray(approvedFormats) ? approvedFormats : [],
      createdAt: Date.now(),
    });

    res.json({ url: session.url, id: session.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ───────── Verify / retrieve order status
   1. Check local store (webhook-populated, fast, works even if Stripe is slow)
   2. Fall back to Stripe API and cache the result
   Frontend polls this on the success redirect. */
async function resolveOrder(sessionId) {
  const cached = ORDERS[sessionId] || {};
  if (cached.paid && cached.invoiceUrl) return cached;

  if (!stripe) return cached;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["invoice"] });
    const invoiceUrl =
      session.invoice && typeof session.invoice === "object"
        ? session.invoice.hosted_invoice_url || null
        : null;
    return upsertOrder(sessionId, {
      paid: session.payment_status === "paid",
      status: session.payment_status,
      email: session.customer_email || session.customer_details?.email || cached.email || null,
      amountTotal: session.amount_total,
      currency: session.currency,
      customerId: session.customer || cached.customerId || null,
      invoiceUrl: invoiceUrl || cached.invoiceUrl || null,
      logoSlug: session.metadata?.logoSlug || cached.logoSlug || null,
      approvedFormats:
        cached.approvedFormats?.length
          ? cached.approvedFormats
          : (session.metadata?.approvedFormats || "").split(",").filter(Boolean),
    });
  } catch (e) {
    return cached;
  }
}

app.post("/api/verify-payment", async (req, res) => {
  const { sessionId } = req.body || {};
  if (!sessionId) return res.status(400).json({ error: "Missing sessionId" });
  const order = await resolveOrder(sessionId);
  if (!order.status) return res.status(404).json({ error: "Unknown session" });
  res.json({
    paid: Boolean(order.paid),
    status: order.status,
    email: order.email || null,
    invoiceUrl: order.invoiceUrl || null,
    amountTotal: order.amountTotal || null,
    currency: order.currency || null,
    logoSlug: order.logoSlug || null,
    approvedFormats: order.approvedFormats || [],
  });
});

app.get("/api/order/:sessionId", async (req, res) => {
  const order = await resolveOrder(req.params.sessionId);
  if (!order.status) return res.status(404).json({ error: "Unknown session" });
  res.json(order);
});

/* ───────── Stripe customer portal ───────── */
app.post("/api/customer-portal", async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: "STRIPE_SECRET_KEY not configured on the server" });
  }
  const { userEmail } = req.body || {};
  if (!userEmail) return res.status(400).json({ error: "Missing userEmail" });
  try {
    const customers = await stripe.customers.list({ email: userEmail, limit: 1 });
    if (!customers.data.length) {
      return res.status(404).json({
        error: "No Stripe customer found for that email. Complete a purchase first.",
      });
    }
    const portal = await stripe.billingPortal.sessions.create({
      customer: customers.data[0].id,
      return_url: PUBLIC_URL,
    });
    res.json({ url: portal.url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Logo Creator Pro listening on ${PORT}`);
  console.log(`  ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY ? "set" : "MISSING"}`);
  console.log(`  STRIPE_SECRET_KEY: ${STRIPE_SECRET_KEY ? "set" : "MISSING"}`);
  console.log(`  STRIPE_WEBHOOK_SECRET: ${STRIPE_WEBHOOK_SECRET ? "set" : "MISSING"}`);
  console.log(`  URL: ${PUBLIC_URL}`);
  console.log(`  Loaded ${Object.keys(ORDERS).length} cached orders`);
});
