// ARKHIM Credits & Subscription Gateway — Cloudflare Worker
// Keeps OPENROUTER_API_KEY strictly on the server (never inside ARKHIM.exe).
// Supports:
//  - Monthly Subscriptions: Arkhim Light ($5/mo intro 3mo -> $10/mo), Arkhim Sun ($10/mo), Arkhim Eclipse ($20/mo)
//  - Non-expiring Pay-As-You-Go Top-Ups: $5 / $10 / $20
//  - Smart 0-token routing savings + transparent 1.20x margin over raw upstream token cost
//  - Private owner-only download tracking (/v1/downloads/track & /v1/admin/downloads)

const MARKUP_MULTIPLIER = 1.2; // Lean 20% margin over raw upstream cost (beats raw frontier chat via 0-token Eco routing)

const TOPUP_PACKS_USD = {
  topup_5: { amountCents: 500, creditUsd: 5.0, label: "Arkhim Credits — $5 Top-Up" },
  topup_10: { amountCents: 1000, creditUsd: 10.0, label: "Arkhim Credits — $10 Top-Up" },
  topup_20: { amountCents: 2000, creditUsd: 20.0, label: "Arkhim Credits — $20 Top-Up" },
};

const SUBSCRIPTION_PLANS_USD = {
  arkhim_light: {
    amountCents: 500, // $5/mo founding -> net ~$4.55 after Stripe; $3.00 cap guarantees profit even at 100% usage
    monthlyCreditUsd: 3.0,
    label: "Arkhim Light — $5/mo (DeepSeek · Qwen3 Coder · Gemini Flash · GLM)",
    tier: "light",
  },
  arkhim_sun: {
    amountCents: 1000, // $10/mo -> net ~$9.41 after Stripe; $6.50 cap guarantees profit even at 100% usage
    monthlyCreditUsd: 6.5,
    label: "Arkhim Sun — $10/mo (+ Claude Sonnet · GPT-4.1 · Gemini Pro)",
    tier: "sun",
  },
  arkhim_eclipse: {
    amountCents: 2000, // $20/mo -> net ~$19.12 after Stripe; $14.00 cap guarantees profit even at 100% usage
    monthlyCreditUsd: 14.0,
    label: "Arkhim Eclipse — $20/mo (Full Frontier Priority + Swarm)",
    tier: "eclipse",
  },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-ARKHIM-Tier",
    },
  });
}

async function getUserRecord(env, token) {
  if (!token || !token.startsWith("arkhim_")) return null;
  const raw = await env.ARKHIM_USERS.get(`tok:${token}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveUserRecord(env, token, record) {
  await env.ARKHIM_USERS.put(`tok:${token}`, JSON.stringify(record));
}

async function verifyStripeSignature(rawBody, sigHeader, secret) {
  if (!sigHeader || !secret) return false;
  const parts = Object.fromEntries(
    sigHeader.split(",").map((kv) => kv.split("=")),
  );
  if (!parts.t || !parts.v1) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${parts.t}.${rawBody}`),
  );
  const expected = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  if (expected.length !== parts.v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  }
  return diff === 0;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return json({ ok: true }, 204);
    const url = new URL(request.url);
    const auth = request.headers.get("Authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "").trim();

    // Private Download Tracker (called by website download button; NEVER exposed publicly)
    if (url.pathname === "/v1/downloads/track" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const platform = String(body.platform || "win-x64").slice(0, 32);
      const version = String(body.version || "0.1.0").slice(0, 32);
      const key = `dl:${version}:${platform}`;
      const cur = Number((await env.ARKHIM_USERS.get(key)) || 0);
      await env.ARKHIM_USERS.put(key, String(cur + 1));
      const total = Number((await env.ARKHIM_USERS.get("dl:total")) || 0);
      await env.ARKHIM_USERS.put("dl:total", String(total + 1));
      return json({ ok: true }, 200);
    }

    // Owner-Only Download Stats (requires Authorization: Bearer <ADMIN_SECRET>)
    if (url.pathname === "/v1/admin/downloads" && request.method === "GET") {
      if (!env.ADMIN_SECRET || token !== env.ADMIN_SECRET) {
        return json({ ok: false, error: "UNAUTHORIZED" }, 401);
      }
      const total = Number((await env.ARKHIM_USERS.get("dl:total")) || 0);
      const win010 = Number((await env.ARKHIM_USERS.get("dl:0.1.0:win-x64")) || 0);
      return json({ ok: true, total, breakdown: { "0.1.0:win-x64": win010 } });
    }

    // 0. Mint a new ARKHIM token (email optional, starts at $0.00 balance)
    if (url.pathname === "/v1/signup" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const bytes = new Uint8Array(20);
      crypto.getRandomValues(bytes);
      const newToken =
        "arkhim_" +
        Array.from(bytes)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      const record = {
        balanceUsd: 0,
        plan: "payg",
        email: typeof body.email === "string" ? body.email.trim().slice(0, 120) : "",
        createdAt: new Date().toISOString(),
      };
      await saveUserRecord(env, newToken, record);
      return json({ ok: true, token: newToken, balanceUsd: 0, tier: "payg" }, 201);
    }

    // 1. Check User Balance
    if (url.pathname === "/v1/balance" && request.method === "GET") {
      const user = await getUserRecord(env, token);
      if (!user) return json({ ok: false, error: "INVALID_ARKHIM_TOKEN" }, 401);
      return json({
        ok: true,
        balanceUsd: Number((user.balanceUsd || 0).toFixed(4)),
        tier: user.plan || "payg",
        data: [
          { id: "arkhim-auto" },
          { id: "arkhim-eco" },
          { id: "arkhim-balanced" },
          { id: "arkhim-high" },
        ],
      });
    }

    // 2. Create Stripe Checkout Session (Subscription Plan OR Pay-As-You-Go Top-Up)
    if (url.pathname === "/v1/checkout" && request.method === "POST") {
      const user = await getUserRecord(env, token);
      if (!user) return json({ ok: false, error: "INVALID_ARKHIM_TOKEN" }, 401);
      const body = await request.json().catch(() => ({}));
      const plan = SUBSCRIPTION_PLANS_USD[body.planId];
      const pack = TOPUP_PACKS_USD[body.packId] || TOPUP_PACKS_USD.topup_10;

      const form = plan
        ? new URLSearchParams({
            mode: "subscription",
            success_url: `${env.SITE_URL || "https://arkhim.dev"}/?plan=success`,
            cancel_url: `${env.SITE_URL || "https://arkhim.dev"}/?plan=canceled`,
            "line_items[0][price_data][currency]": "usd",
            "line_items[0][price_data][unit_amount]": String(plan.amountCents),
            "line_items[0][price_data][recurring][interval]": "month",
            "line_items[0][price_data][product_data][name]": plan.label,
            "line_items[0][quantity]": "1",
            "metadata[arkhim_token]": token,
            "metadata[credit_usd]": String(plan.monthlyCreditUsd),
            "metadata[plan_tier]": plan.tier,
          })
        : new URLSearchParams({
            mode: "payment",
            success_url: `${env.SITE_URL || "https://arkhim.dev"}/?topup=success`,
            cancel_url: `${env.SITE_URL || "https://arkhim.dev"}/?topup=canceled`,
            "line_items[0][price_data][currency]": "usd",
            "line_items[0][price_data][unit_amount]": String(pack.amountCents),
            "line_items[0][price_data][product_data][name]": pack.label,
            "line_items[0][quantity]": "1",
            "metadata[arkhim_token]": token,
            "metadata[credit_usd]": String(pack.creditUsd),
          });

      const stripeRes = await fetch(
        "https://api.stripe.com/v1/checkout/sessions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
        },
      );
      const session = await stripeRes.json();
      if (!stripeRes.ok) {
        return json({ ok: false, error: session?.error?.message || "STRIPE_ERROR" }, 502);
      }
      return json({ ok: true, checkoutUrl: session.url, sessionId: session.id });
    }

    // 3. Stripe Webhook — Credits user balance automatically after payment/renewal
    if (url.pathname === "/v1/webhooks/stripe" && request.method === "POST") {
      const rawBody = await request.text();
      const sig = request.headers.get("stripe-signature") || "";
      const valid = await verifyStripeSignature(
        rawBody,
        sig,
        env.STRIPE_WEBHOOK_SECRET,
      );
      if (!valid) return json({ ok: false, error: "INVALID_SIGNATURE" }, 400);
      const event = JSON.parse(rawBody);
      if (event.id) {
        const seenKey = `evt:${event.id}`;
        if (await env.ARKHIM_USERS.get(seenKey)) {
          return json({ ok: true, received: true, duplicate: true });
        }
        await env.ARKHIM_USERS.put(seenKey, "1", { expirationTtl: 60 * 60 * 24 * 7 });
      }
      if (
        event.type === "checkout.session.completed" ||
        event.type === "invoice.paid"
      ) {
        const meta = event.data?.object?.metadata || {};
        const userTok = meta.arkhim_token;
        const addUsd = Number(meta.credit_usd || 0);
        if (userTok && addUsd > 0) {
          const user = (await getUserRecord(env, userTok)) || { balanceUsd: 0 };
          user.balanceUsd = Number(((user.balanceUsd || 0) + addUsd).toFixed(4));
          if (meta.plan_tier) user.plan = meta.plan_tier;
          await saveUserRecord(env, userTok, user);
        }
      }
      return json({ ok: true, received: true });
    }

    // 4. Streaming Chat Completions Proxy (deducts upstream usage.cost * 1.20)
    if (url.pathname === "/v1/chat/completions" && request.method === "POST") {
      const user = await getUserRecord(env, token);
      if (!user) return json({ ok: false, error: "INVALID_ARKHIM_TOKEN" }, 401);
      if ((user.balanceUsd || 0) <= 0.001) {
        return json(
          {
            ok: false,
            error: "INSUFFICIENT_CREDITS",
            message: "Your Arkhim Credits balance is $0.00. Upgrade to Light ($5/mo), Sun ($10/mo), Eclipse ($20/mo), or switch to BYOK/Ollama.",
          },
          402,
        );
      }

      let payloadObj = null;
      try {
        payloadObj = JSON.parse(await request.text());
      } catch {
        return json({ ok: false, error: "INVALID_JSON" }, 400);
      }
      if (payloadObj.stream === true) {
        payloadObj.stream_options = {
          ...(payloadObj.stream_options || {}),
          include_usage: true,
        };
      }
      const payload = JSON.stringify(payloadObj);
      const upstream = await fetch(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
            "X-Title": "ARKHIM Credits Gateway",
          },
          body: payload,
        },
      );

      if (!upstream.ok || !upstream.body) {
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json" },
        });
      }

      const [clientStream, meterStream] = upstream.body.tee();
      ctx.waitUntil(
        (async () => {
          try {
            const text = await new Response(meterStream).text();
            const matches = [...text.matchAll(/"cost"\s*:\s*([0-9.]+)/g)];
            const rawCost = matches.length
              ? Number(matches[matches.length - 1][1])
              : 0;
            if (rawCost > 0) {
              const billed = rawCost * MARKUP_MULTIPLIER;
              const fresh = await getUserRecord(env, token);
              if (fresh) {
                fresh.balanceUsd = Math.max(
                  0,
                  Number(((fresh.balanceUsd || 0) - billed).toFixed(6)),
                );
                await saveUserRecord(env, token, fresh);
              }
            }
          } catch {}
        })(),
      );

      return new Response(clientStream, {
        status: upstream.status,
        headers: {
          "Content-Type": upstream.headers.get("Content-Type") || "text/event-stream",
          "Cache-Control": "no-cache",
        },
      });
    }

    return json({ ok: false, error: "NOT_FOUND" }, 404);
  },
};
