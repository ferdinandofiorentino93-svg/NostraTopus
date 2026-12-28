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

## Shared request governor

Supabase API traffic routed through this Worker is admitted by the same
SQLite-backed Durable Object used for egress measurements. The governor:

- Caps admitted HTTP requests at 24 concurrently across all browser sessions.
- Reserves a maximum of 8 concurrent slots for lower-priority image, Storage
  download, thumbnail-token, and pack-build work.
- Gives interactive write requests priority over ordinary reads, and
  ordinary reads priority over bulk/image work. Supabase Auth remains on the
  user's direct connection so IP-based Auth limits do not see a shared proxy IP.
- Keeps a bounded in-memory waiting queue of up to 120 requests. Requests wait
  for at most 2.2 seconds at the gateway; if capacity remains unavailable the
  gateway returns HTTP 503 with `Retry-After` and
  `X-NostraTopus-Queue: busy`. The client retries that specific response at
  most once because the request has not yet been forwarded to Supabase.
- Uses short renewable leases so abandoned Worker executions cannot occupy a
  slot indefinitely. Realtime WebSockets are deliberately excluded because
  they are long-lived connections rather than short HTTP operations.
- Routes image-cache misses through this same gateway. Cache hits remain at
  Cloudflare and do not consume an origin request slot.

This is an admission-control queue, not a durable job queue: an HTTP action is
still completed synchronously. The gateway health endpoint advertises the
governor capability; browser and image-cache clients only proxy traffic after
that capability is confirmed, so deploying the client before the gateway does
not add an unnecessary network hop. The browser also coalesces identical
in-flight PostgREST `GET`/`HEAD` reads within one page session, keyed by the
full URL and request headers (including Authorization); it does not cache
completed responses and never coalesces writes. When the governor itself is
unavailable the gateway fails open; when the gateway network is unavailable,
the client can fall back to the canonical Supabase origin. A deliberate
queue-busy response is never bypassed.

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
