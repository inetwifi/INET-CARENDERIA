# Staff login frontend bridge

`staff-auth-client.js` connects the Staff Login modal to the Staff auth API routes in `backend/staff-auth-router.mjs`.

## Required before use
Set `window.INET_API_BASE_URL` to the HTTPS origin where the backend API is actually running, for example in a deployment-specific config script loaded before this file. Do not put database credentials or secrets in that config. No API host has been deployed by this change, so the modal will fail closed with a clear message until configured.

The existing Admin/Customer demo remains separate. The old unauthenticated Staff role option is removed; Staff appears only after successful password and PIN verification. The API session token is kept in page memory and is not persisted across reloads.

Important: this is a login UI bridge, not complete authorization of the existing business screens. Every Staff/Admin data read and write must be moved behind server routes and protected by server-side middleware before production. Do not rely on client-side role visibility for security.
