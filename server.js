const path = require("path");
const express = require("express");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "";
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";
const PUBLIC_URL = process.env.URL || `http://localhost:${PORT}`;
const PRICE_AUD_CENTS = 5000;

const stripe = STRIPE_SECRET_KEY ? require("stripe")(STRIPE_SECRET_KEY) : null;

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    anthropic: Boolean(ANTHROPIC_API_KEY),
    stripe: Boolean(STRIPE_SECRET_KEY),
    publicUrl: PUBLIC_URL,
  });
});

app.post("/api/generate-logo", async (req, res) => {
  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY not configured on the server" });
  }
  const { prompt, maxTokens } = req.body || {};
  if (!prompt || typeof prompt !== "string") {
    return res.status(400).json({ error: "Missing 'prompt' string in request body" });
  }

  const models = [
    "claude-sonnet-4-5-20250929",
    "claude-sonnet-4-20250514",
    "claude-haiku-4-5-20251001",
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
    res.json({ url: session.url, id: session.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/verify-payment", async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: "STRIPE_SECRET_KEY not configured on the server" });
  }
  const { sessionId } = req.body || {};
  if (!sessionId) return res.status(400).json({ error: "Missing sessionId" });
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["invoice"],
    });
    const paid = session.payment_status === "paid";
    const invoiceUrl =
      session.invoice && typeof session.invoice === "object"
        ? session.invoice.hosted_invoice_url || null
        : null;
    res.json({
      paid,
      status: session.payment_status,
      email: session.customer_email || session.customer_details?.email || null,
      invoiceUrl,
      amountTotal: session.amount_total,
      currency: session.currency,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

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
  console.log(`  URL: ${PUBLIC_URL}`);
});
