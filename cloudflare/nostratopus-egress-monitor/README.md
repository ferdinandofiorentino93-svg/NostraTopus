# NostraTopus Egress Gateway

This Worker is the optional Supabase API gateway and the owner of the shared
`EgressStore` Durable Object namespace.

## What is measured

- HTTP response body bytes read from Supabase by the gateway (REST/GraphQL,
  Storage API, Auth, and Edge Functions).
- Realtime message payload bytes sent from Supabase to the client through the
  WebSocket proxy.
- Storage object response body bytes read from Supabase by the existing image
  cache Worker, which binds to this Worker's Durable Object namespace.

The counter stores hourly aggregates for 90 days, grouped by service, cache
class, and HTTP status class. The dashboard reads a 1h, 24h, 7d, or 30d window;
the current admin panel displays the latest 24 hours.

## Cache classification

For Storage responses, the counter classifies Supabase's `cf-cache-status`:

- `HIT` → cached
- `MISS`, `DYNAMIC`, `BYPASS`, `EXPIRED`, `STALE`, `REVALIDATED` → uncached
- missing or unrecognized → unknown

Non-Storage API responses are classified as uncached. A response served entirely
from a browser/service-worker cache does not contact Supabase and therefore is
not counted as Supabase Egress.

## Deployment order

1. Deploy this Worker first. It creates the SQLite-backed `EgressStore` namespace.
2. Deploy `nostratopus-image-cache`, which binds to this namespace using
   `script_name = "nostratopus-egress-monitor"`.
3. Build GitHub Pages and Android with
   `VITE_SUPABASE_EGRESS_GATEWAY_URL` set to this Worker's public URL.

The GitHub Actions workflows encode this order.

## Admin access

The `/_nt/metrics` endpoint verifies the caller through the existing
`public.is_admin()` RPC before returning measurements. The Durable Object is
not exposed as a public route.

## Measurement limits

The counter records response-body bytes and Realtime message payload bytes. It
does not include HTTP headers, TLS framing, TCP/WebSocket framing overhead,
client-side browser-cache hits, or requests that bypass both Workers. It is an
operational transfer counter, not a byte-for-byte reproduction of Supabase's
billing meter; compare it with Supabase Usage and calibrate any difference.

Supabase Auth's IP-based rate limits may see the Cloudflare Worker subrequest IP
rather than the original end user. Supabase's supported `Sb-Forwarded-For`
mechanism requires a secret API key, so this public-key gateway intentionally
does not inject that privileged credential. Monitor Auth 429 responses during
rollout; if the app's sign-in volume grows, reassess Auth routing separately
rather than exposing a secret key in the client or using it for generic API
proxy requests.
