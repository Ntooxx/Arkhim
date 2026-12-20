# ARKHIM Credits Gateway (Cloudflare Workers + Stripe)

Server-side pay-as-you-go proxy for **ARKHIM v0.1.0 Public Beta**. Keeps your `OPENROUTER_API_KEY` 100% off user machines.

## Deploy in 3 Minutes (Free Tier: 100,000 req/day)

```bash
cd gateway
npx wrangler kv namespace create ARKHIM_USERS
# Paste the returned KV id into wrangler.toml
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler deploy
```

## Endpoints
- `GET /v1/balance` — returns remaining user balance (`Authorization: Bearer arkhim_...`)
- `POST /v1/chat/completions` — streams SSE from OpenRouter and bills `usage.cost × 1.25`
- `POST /v1/checkout` — creates Stripe Checkout session for €10 / €20 / €50 top-ups
- `POST /v1/webhooks/stripe` — verifies HMAC-SHA256 Stripe webhook and credits user balance
