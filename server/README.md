# E-Mart API Server

Backend service for the E-Mart storefront and admin console.

## Setup

```powershell
Copy-Item .env.example .env
npm run dev
```

For Razorpay checkout, add the Test or Live credentials from the Razorpay dashboard to `.env`:

```text
RAZORPAY_KEY_ID=your-razorpay-key-id
RAZORPAY_KEY_SECRET=your-razorpay-key-secret
```

The secret stays on the server. The client opens Razorpay Checkout with the public key, and the server verifies the returned signature before marking an order as paid. The admin Payments page shows the Razorpay order and payment IDs.

## Signup email verification

Customer signup requires a six-digit email verification code. Configure SMTP in the server `.env` to deliver codes:

```text
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-username
SMTP_PASS=your-smtp-password
SMTP_FROM=E-Mart <accounts@example.com>
```

Use your provider's SMTP host, port, TLS mode, and credentials. In development only, when SMTP is unset, the code is returned to the signup screen for local testing. Production signup fails closed until SMTP is configured. Codes expire after 10 minutes and are limited to five verification attempts.

Forgot-password requests use the same SMTP settings. Reset links expire after one hour and can only be used once. When SMTP is unset in development, the reset screen displays a local-only link for testing.

Admin inventory resets use a six-digit OTP. With SMTP configured, the code is sent to the signed-in admin email. Without SMTP, the authenticated admin can use the one-time fallback code displayed in Admin Settings. Codes are stored as hashes, expire after 10 minutes, and allow at most five attempts. The fallback is visible only to the authenticated admin requesting it. The separate full-store reset continues to require email delivery. Configure `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` on Render service `e-mart-api` to deliver reset codes by email. `SMTP_FROM` may be omitted when the provider sender is the same as `SMTP_USER`.

## Promotions and POS integrations

Active offer codes can be claimed from the customer Offers page and applied during checkout. The server validates the code, dates, minimum order, and discount again when the order is created.

Admin users can configure PhonePe, Paytm, Fingpay, and Pine Labs credentials from Admin > Settings > Payment integrations. Credentials are masked in API responses. Actual terminal charging requires the provider's approved merchant account, device/API access, and provider-specific SDK or API contract.

## Business segments

The shared Super Admin database stores business segments in `businesssegments`. The API seeds the initial segment catalog on startup and exposes enabled segments at `GET /api/business-segments` for registration. Super Admins can add segments or enable/disable them from the Business segments panel. Each segment has a code and a storefront base profile; new custom segments use the general retail profile until segment-specific modules and product fields are configured.

## Super-admin subscriptions

## Legacy separate customer database deployments

The per-customer API and database instructions in this section apply when both `TENANT_MONGO_URI` and `DIRECT_TENANT_DATABASES` are disabled. For shared-tenant signup, see the shared-platform instructions below.

Deploy one API instance and one customer-panel build per customer. Do not put a MongoDB URI in the browser or customer-facing settings. Set the database URIs only in the server's private environment:

- `MONGO_URI`: initial/fallback URI for this customer's private database, for example `mongodb+srv://.../e_mart_customer_002`. It is only configured on the API server.
- `SUPER_ADMIN_MONGO_URI`: the shared platform control-plane database (the `Super_admin` database), identical for all customer API deployments.
- `CUSTOMER_DATABASE_ENCRYPTION_KEY`: a stable random secret of at least 32 characters for this API deployment. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Keep it stable in the API's secret environment; it encrypts saved customer database connections and must not be shared across deployments.
- `CLIENT_URL`: this customer's deployed storefront/admin-panel origin.
- `CUSTOMER_PANEL_URL`: this customer's deployed Vercel origin. It defaults to `https://e-cart-client-gamma.vercel.app` for this deployment; override it on Render for any other customer deployment.
- `SUPER_ADMIN_PANEL_URL`: the super-admin panel origin.

Set the customer's `VITE_API_URL` at client build time to that customer's API URL (without a trailing slash). All customer-panel API requests use this value. Leave it empty only when the frontend host proxies `/api` and `/uploads` to the customer's API.

In legacy mode, after subscription activation the customer admin can enter a MongoDB Atlas SRV URI in Admin > Settings > Customer database. The URI is tested before use and stored encrypted in the shared control-plane database with AES-256-GCM; it is never returned to the browser. The URI's host must be an Atlas `*.mongodb.net` host and the target database must be empty. Switching databases changes the database for the entire API deployment, not just one admin; it copies no store data and creates only the signed-in admin account in the target database. Store branding and catalog data are read from the currently connected database. The previous database is left unchanged. This setting requires `CUSTOMER_DATABASE_ENCRYPTION_KEY` on the API deployment.

Submitting the exact URI of the database already active on the API is treated as a no-op success. Other non-empty databases are rejected to protect existing data; create/use a new empty database for a database switch.

Admins without an active license can select an active monthly or yearly plan, or request a 15-day free trial from Admin > Settings. Trial requests require Super Admin approval, incur no charge, and can be issued once per admin email. The trial starts when approved; once it expires, the customer can request a monthly or yearly plan instead of receiving another trial. Plans are managed in the Super Admin panel with a billing duration in days (30 for monthly and 365 for yearly) and stored in the shared control-plane database. Requests retain the selected plan, billing duration, and listed-price snapshot; approval lets the Super Admin confirm or edit the amount and payment received. The API creates the subscription for the selected number of days and returns the registration number and license key once for secure delivery to the customer. Existing monthly and yearly plans, requests, and subscriptions are converted to 30 and 365 days on startup. This is a manual request-and-approval flow; it does not collect online payments.

When `DIRECT_TENANT_DATABASES=true`, `/admin/register` uses a staged workflow without requiring `TENANT_MONGO_URI`: verify email and create the owner account, complete store details, connect the store's own MongoDB Atlas database, then choose a plan and submit a subscription request from Admin > Settings. The database step asks for the Atlas server host, username, password, and database name. Database names must use letters, numbers, underscores, or hyphens; spaces are not supported by this signup flow. The API tests the connection, initializes that database, and stores its URI encrypted in the control-plane database. Super Admin reviews the request and issues the registration number and license key. The tenant remains restricted to onboarding and subscription endpoints until license activation. Production signup requires SMTP, `SUPER_ADMIN_MONGO_URI`, and a stable `CUSTOMER_DATABASE_ENCRYPTION_KEY`; `MONGO_URI` is not required in direct-tenant mode.

When both `TENANT_MONGO_URI` and `DIRECT_TENANT_DATABASES` are disabled, `/admin/register` retains the legacy single-store workflow: it collects store details and verifies an already-issued license before accepting a new empty MongoDB Atlas database URI. The URI is validated and stored encrypted and is never returned to the browser. This legacy signup is allowed only on an API with neither an admin nor existing store settings. Customer accounts continue to use `/customer/register`.

Admin, manager, and staff sign-ins also require a matching credential record in the shared Super Admin database, scoped to the customer API deployment. Only bcrypt password hashes are stored there; plaintext passwords are never saved. New admin/staff accounts and admin password resets keep both databases synchronized. On API startup, existing staff password hashes are registered if the control plane does not already have a record, so existing accounts can continue to sign in after deployment. Customer sign-in remains local to the customer database.

For Atlas connection failures, verify that Atlas Network Access allows the Render API's outbound IP addresses and that the Atlas database user has read/write permissions on the selected database. The staged signup form accepts the raw password and encodes it for the MongoDB URI; in legacy URI fields, URL-encode special characters before embedding the password. Do not share database credentials when requesting support.

For shared-platform signup where each admin provides a database, set `DIRECT_TENANT_DATABASES=true`, configure `SUPER_ADMIN_MONGO_URI` to the control-plane database, and provide a stable `CUSTOMER_DATABASE_ENCRYPTION_KEY`. `TENANT_MONGO_URI` is not needed. If `DIRECT_TENANT_DATABASES` is unset, the API infers direct mode only when `MONGO_URI` and `TENANT_MONGO_URI` are also unset and both control-plane and encryption-key settings are present. The admin verifies their email, completes store details, and enters an Atlas host, database username/password, and new empty database name. Database names in this flow must contain only letters, numbers, underscores, or hyphens; spaces are not supported. The API tests the connection, initializes the new store database, and stores its connection URI encrypted in the control-plane database. Super Admin then reviews the subscription request; the database becomes available for business operations after license activation. Existing store databases are not moved or overwritten by this signup flow.

For legacy single-store deployments with `DIRECT_TENANT_DATABASES` disabled, signup remains one store per API. Create/deploy the customer's API with its own empty initial `MONGO_URI`, unique `CUSTOMER_DATABASE_ENCRYPTION_KEY`, and the shared `SUPER_ADMIN_MONGO_URI`; issue the subscription for the exact owner email, then enter the registration number/key and new empty database URI during signup.

```powershell
npm run create-admin -- store-admin@example.com StrongPassword "Store Admin"
```

The `create-admin` command remains available for accounts provisioned directly by an operator; create a subscription for that exact email and activate it in Settings. Each API instance uses its own active customer database, while license records and super-admin accounts remain in the shared control-plane database. Production API startup fails if required database configuration or the encryption key is missing. MongoDB creates each customer database/collections on first write.

## Super-admin subscriptions

The Super Admin panel uses the API but stores platform accounts, plans, requests, subscriptions, and customer database configurations in the dedicated MongoDB database configured by `SUPER_ADMIN_MONGO_URI`. Set `SUPER_ADMIN_PANEL_URL` to the panel's exact origin so the API allows credentialed requests. On startup, the API creates the required control-plane collections and indexes if needed. Create the platform account from the server directory:

Super Admin client details can be edited from a client's profile: contact name, business name, phone, plan label, billing duration in days, subscription amount, paid amount, and validity dates. Financial and plan changes are validated and recorded as a subscription-history adjustment. The license email remains immutable because each customer admin account is stored in its separate customer database. Email synchronization, business-segment editing, and store slug/URL editing require the future per-client API mapping and are not changed by this editor.

```powershell
npm run create-super-admin -- platform@example.com StrongPassword "Platform Admin"
```

In the deployed panel build, set `VITE_API_URL` to this API's URL. The super-admin creates a client using the email address of that client's admin account. The API stores only a hash of the issued license key. The customer admin enters the registration number and key under Admin > Settings. Admin API operations require a matching admin email, active subscription, and current validity date; subscription status and license activation remain accessible so the account can be renewed or activated.

The API starts at `http://localhost:5000` by default.

## Current endpoints

- `GET /` - API welcome response
- `GET /api/health` - service health check
- `GET /api/products` - products resource placeholder
- `GET /api/users` - users resource placeholder
- `GET /api/customers` - customers resource placeholder
- `GET /api/orders` - orders resource placeholder
- `GET /api/store` - store resource placeholder

The resource routes are intentionally lightweight scaffolds. Models, authentication, and CRUD handlers can be added without changing the server entry point.

## Roles

Public registration creates `customer` accounts. Admin/store-head accounts are created from the server terminal:

```powershell
npm run create-admin -- admin@example.com StrongPassword "Store Head"
```

Customers can use the storefront, while admin API resources and the `/admin` console require an authenticated admin/staff account and an active subscription. The platform panel requires a `super_admin` account.
