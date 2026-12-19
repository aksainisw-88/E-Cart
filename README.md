# E-Cart

## Shared tenant databases

Tenant-aware database routing is opt-in. For signup where each store connects its own Atlas database, set `DIRECT_TENANT_DATABASES=true` on the backend and configure `SUPER_ADMIN_MONGO_URI` plus a stable `CUSTOMER_DATABASE_ENCRYPTION_KEY`. Admins provide their Atlas host, database username/password, and database name during signup; the API tests the connection and stores the URI encrypted in the control-plane database. `TENANT_MONGO_URI` is not required in this mode. Keep all MongoDB credentials server-side; never put them in the browser app's environment.

With tenant signup enabled, a new admin verifies their email, creates an account, completes store setup, and connects a new empty database. The admin then submits a subscription request for Super Admin review, and business operations stay locked until an approved registration number and license key are verified. The customer frontend routes requests using the generated tenant ID stored in the signed-in session. Existing clients without tenant IDs continue using their current database configuration; migrate them only after a separate backup and verification.

## Client store links

Active shared-platform stores can be opened at `/customer/<store-slug>` and their admin console at `/admin/<store-slug>`. The central tenant registry resolves each slug to its tenant ID and database; the browser never chooses a database name or MongoDB URI. Admins can find the customer URL, copy/share it, and download a QR code from **Store management → Share store**. Sharing is disabled unless the tenant and its subscription are active. Legacy single-database deployments keep their existing routes and database configuration.

## E-Cart Infotech company website and lead workflow

The standalone company website lives in `company-website/`. Run it with `npm install` and `npm run dev` from that folder; build it with `npm run build`. Deploy this folder as its own Vercel project. Its rewrite proxies `/api/*` requests to the same API deployment used by the client and Super Admin apps. For a different API host, update `company-website/vercel.json`.

Website inquiries are stored in the central Super Admin MongoDB database and receive an `EC-LD-<year>-<id>` reference. Super Admins can search leads, update status and follow-up dates, add discussion notes, review the history, and invite an Interested lead to the existing shared-platform signup. Configure `DIRECT_TENANT_DATABASES=true`, `SUPER_ADMIN_MONGO_URI`, `CUSTOMER_DATABASE_ENCRYPTION_KEY`, `CLIENT_URL`, and SMTP delivery on the API before using signup invitations in production. `COMPANY_WEBSITE_URL` defaults to the production company-site origin and should be updated if that site uses a different domain; the API CORS allowlist uses this exact origin. Invitation tokens are random, expire after seven days, and only their hash is stored. The lead is marked Converted after account registration and store setup; subscription approval and license issuance remain on the existing Super Admin workflow.