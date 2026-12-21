# Server setup (staging only until reviewed)

## Requirements
- Node.js 20+
- PostgreSQL 14+
- HTTPS reverse proxy (Caddy or Nginx) in production

## Install
1. Copy `.env.example` to `.env` on the server only.
2. Set DATABASE_URL, APP_ORIGIN, SESSION_PEPPER, and TOTP_ENCRYPTION_KEY. Never commit `.env`.
3. Install dependencies with `npm ci` after generating and committing a lockfile in a controlled development environment.
4. Run `npm run db:migrate`.
5. Run `npm run owner:create` interactively to create the first Owner. Do not create users through a public signup endpoint.
6. Start with `npm start` behind HTTPS.

## Current implementation status
Implemented in this foundation:
- PostgreSQL connection through server-only environment configuration.
- Argon2id password verification and server-side Owner/Admin/Staff role values.
- Opaque random session cookies; only HMAC-SHA256 token hashes are stored in PostgreSQL.
- HttpOnly, Secure-in-production, SameSite=Strict cookies.
- CSRF token check on logout.
- Login rate limiting, parameterized SQL, security audit events.
- Owner-only API routes for user listing, audit events, Admin/Staff creation, role changes, account enable/disable, and password/PIN resets. Credential changes and account deactivation revoke existing sessions.
- AES-256-GCM decryption support for MFA TOTP secrets; the encryption key stays in server environment configuration.

Not yet production-complete:
- MFA enrollment/verification setup flow and encrypted TOTP provisioning tool.
- Owner-managed user interface for account creation, role changes, password/PIN reset, and session management (backend endpoints are present; UI is not yet built).
- Business data API and migration from the existing localStorage app.
- Automated backup/restore, provider-switch workflow, monitoring and alert delivery.
- Automated security tests, dependency lockfile, deployment pipeline, and independent security review.

Do not expose this API publicly or move real business data until the remaining items are implemented and tested. Do not use the existing static frontend's role selector as authentication. The frontend must be updated to call this API and all business endpoints must enforce role permissions server-side.

## Failed-PIN SMS security alert
- On a failed six-digit second-factor code, the API records the event, request IP, and browser/device User-Agent in the security audit log.
- If Twilio credentials and the verified Owner alert number are configured on the server, it sends an SMS to the Owner containing the attempted account name, IP address, User-Agent summary, and UTC timestamp.
- The API attempts an Owner SMS alert for every failed PIN attempt when SMS settings are configured. Repeated attempts can incur SMS charges; keep the server-side IP rate limit enabled and review provider billing.
- SMS is disabled by default until the Owner configures a provider account, sender number, and destination number.
- SMS delivery is a best-effort notification, not proof of identity. IP addresses can be shared, masked, or spoofed through proxies/VPNs; User-Agent is self-reported and can be falsified. Do not treat these fields as a verified person's identity or precise location.
- Configure trusted reverse-proxy IP handling carefully. Never trust arbitrary client-supplied X-Forwarded-For headers.
- SMS provider usage may incur fees. Do not enable until the Owner approves the provider and cost.


## Approximate IP location for failed second-factor attempts
- Optional offline lookup uses a locally hosted MaxMind GeoLite2 City database. Set GEOIP_DATABASE_PATH on the server after downloading the database under MaxMind's current free-account and license terms.
- The database file is not committed to Git and must be stored outside public/static folders. Keep it updated according to the provider's license and update guidance.
- Failed second-factor events record the estimated country/region/city, coordinates, accuracy radius, and provider in the Owner-only security audit metadata when available. The Owner-only API endpoint is GET /api/owner/security/failed-pin-locations; the current static frontend does not yet render this data as an interactive dashboard map.
- The Owner SMS alert includes the estimate, accuracy radius, and a Google Maps link to the approximate map center. Each failed PIN triggers a separate SMS send attempt when the provider is configured. It does not claim to identify a person or street address.
- If the database is missing, the IP is private/reserved, or no location is available, authentication still proceeds through the normal failure path and the location is shown as unavailable. Geolocation is best-effort and must never be used as proof of identity.
- IP geolocation may point to an ISP gateway, mobile-network region, VPN, or proxy rather than the user. Always display the accuracy radius and the estimate warning.
- This feature is optional and does not send IP addresses to a third-party geolocation API. The local database is not included in the repository.

## Owner Security Map page
- `security.html` is a standalone Owner security view. It reads only from the Owner-protected `GET /api/owner/security/failed-pin-locations` endpoint and renders approximate markers and accuracy-radius circles.
- The page does not authenticate users itself and does not contain API credentials. It requires a valid Owner session cookie already issued by the backend.
- Deploy the page and API behind the same HTTPS origin (for example, a reverse proxy serving the static page and forwarding `/api/*` to the Node service). The session cookie is HttpOnly and SameSite=Strict; a GitHub Pages page calling a separate API host will not reliably send that cookie. Do not weaken cookie policy just to make cross-site hosting work.
- The current GitHub Pages site is not connected to this backend. Do not expect the map to work until the backend is deployed and the page is served under the same origin. The map uses public OpenStreetMap tiles and Leaflet from a CDN; map-tile/CDN requests disclose the map viewport to those providers.


## VPN / proxy identification status
- Optional local IP2Proxy LITE integration is now wired through `IP2PROXY_DATABASE_PATH`. It can classify entries covered by the selected LITE package (public proxies, Tor exits, and web proxies where the chosen PX package contains the proxy-type field).
- Important: IP2Proxy LITE does NOT provide the commercial database's VPN classification or VPN provider name. Therefore the app explicitly reports VPN status as "not covered by LITE database" rather than falsely claiming that no VPN is used.
- For actual VPN brand/provider detection, the Owner must separately approve a paid IP2Proxy commercial database or another provider, including its price and privacy terms. No visitor IP is sent to a remote IP-intelligence API by this implementation.
- Download the IP2Proxy LITE BIN database from the official [IP2Location LITE database portal](https://www.ip2location.com/database/lite), select a PX package with proxy-type coverage (PX2–PX12), store it outside public/static folders, and set `IP2PROXY_DATABASE_PATH` privately on the server. The free LITE terms require visible attribution; display "IP2Location / IP2Proxy LITE" with a link in the app's About/credits or technical documentation.
- Proxy results are best-effort and can be incomplete or outdated. "Not detected" does not prove that a connection is not using a VPN or proxy.
