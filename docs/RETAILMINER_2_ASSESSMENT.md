# RetailMiner 2.0 — Codebase Assessment & Implementation Plan

_Audit date: 2026-12-15. Based on the code at commit `a100811`._

## 1. Current architecture assessment

| Layer | What exists today |
|---|---|
| Hosting | Vercel "services" config ([vercel.json](../vercel.json)): `backend` (Express, serverless) behind `/api/*`, `manager-dashboard` (Vite SPA) for everything else. |
| Backend | One 1,072-line file, [backend/server.js](../backend/server.js). It holds ~45 routes, the DB connection and the error handler. It uses Express 4, Mongoose 8, cors and dotenv. There are no other dependencies. |
| Database | MongoDB Atlas. 15 Mongoose models in [backend/models/schemas.js](../backend/models/schemas.js). On first connection, `seedDatabaseIfEmpty()` fills any empty collection with Indian supermarket demo data. |
| Auth | Home-made HS256 token in [backend/utils/auth.js](../backend/utils/auth.js), with scrypt password hashing. Only `/auth/me` and `/auth/profile` check the token. |
| Frontend | React 19, React Router 7, Tailwind 4, Recharts, lucide, SheetJS (`xlsx` 0.18.5) and ZXing for barcodes. There are 33 pages, one layout and a single service layer, [services/api.js](../manager-dashboard/src/services/api.js). |
| Data fetching | `useAsyncData(fetcher)`. `apiService` calls `/api`. **On any error it silently falls back to the in-memory mock dataset** in `src/mock/indianSupermarketData.js`. |

### Critical findings

1. **No authorization on data APIs.** Every product, transaction, customer, inventory and settings endpoint is public. Anyone who knows the URL can read or change the data. This must be fixed before multi-tenancy means anything.
2. **Mock fallback mixes demo data with real data.** `withApiFallback` returns mock records whenever the API fails, including on 401, 403 and 500. Registration and login also fall back to accounts kept in `localStorage`, which store **plaintext passwords**.
3. **Fabricated metrics.** The Overview page has hard-coded sales series (`SALES_SERIES_BY_RANGE`), sparkline data and comparison text such as "+11.2% vs yesterday". Forecasts (`DemandForecast`) are seeded, not computed. CLV values come from seed data.
4. **Global unique indexes** on `sku`, `barcode` and `Offer.code` would stop two businesses from using the same SKU.
5. **Weak ID generation.** IDs come from `countDocuments()+1` or from `Math.random()` over small ranges (`MOV-8822..9722`, `TXN-90419..90919`), so collisions are likely as data grows.
6. **Inventory writes are not atomic.** They use read-modify-save. Checkout deducts stock one item at a time without a transaction, so concurrent checkouts can lose updates.
7. The token secret falls back to a hard-coded value when `JWT_SECRET` is missing, and the signature comparison is not timing-safe.
8. `PUT /products/:id`, `PUT /offers/:id` and `PUT /settings` write `req.body` straight into the database (mass assignment).

## 2. Reusable functionality

- **Auth primitives:** scrypt hashing and token signing. These are kept; the token gains no tenant claims, because tenancy is resolved per request from membership.
- **Models:** Product, Category, Customer, Transaction, StockMovement, PurchaseOrder, Offer, RecommendationRule, Alert, DemandForecast, StoreSettings and all the smart-basket models. They are **extended in place** (`organizationId`, `branchId`, new optional fields), not duplicated.
- **UI:** `DashboardLayout` (collapsible, searchable, mobile drawer), `PageHeader`, `PaginationBar`, `LoadingState`, `EmptyState`, `StatusBadge`, `ConfirmDialog`, the stacked-table mobile CSS, `formatINR` and `formatDateTime`.
- **Bulk product upload** (`BulkProductUpload.jsx`): its SheetJS parsing approach is reused by the Data Import Centre's client-side parser.
- **Smart-basket flow** (sessions → weight logs → checkout → stock deduction): kept as is, now scoped to an organization and gated by the Smart Shopping module.

## 3. Missing functionality (by spec section)

| Area | Status |
|---|---|
| Organizations, branches, members, roles, modules, tenant isolation | Missing |
| Business onboarding | Missing (registration goes straight to the dashboard) |
| Data Import Centre (8 import types, mapping, validation, idempotency, history, error reports) | Missing. Only a product bulk upload exists. |
| Unified transaction sources, invoice grouping, returns | Missing. Only smart-basket checkouts exist. |
| Suppliers | Missing |
| Purchase orders | Partial. A single-product "reorder" that adds stock immediately, with no approval or receipt. |
| Inventory costing (weighted average), batches, expiry, transfers | Missing |
| Real forecasting, optimization, market basket, RFM/clustering, AI assistant | Simulated or seeded |
| Audit logs, rate limiting, input validation | Missing |

## 4. Folder structure changes

```
backend/
  server.js                  # app bootstrap + legacy routes (now tenant-scoped)
  models/
    schemas.js               # existing models, extended with organizationId/branchId
    tenancy.js               # Organization, Branch, OrganizationMember, AuditLog, Migration
    imports.js               # DataSource, ImportJob, ImportRow, ColumnMapping, Supplier
  middleware/
    auth.js                  # requireAuth, requireOrg, requirePermission, requireModule
    rateLimit.js
  routes/
    organizations.js         # onboarding, org/branch/member/module management
    imports.js               # Data Import Centre API
  services/
    ids.js                   # collision-free ID generation
    migration.js             # idempotent legacy → tenant migration
    audit.js
    imports/
      definitions.js         # 8 import types: fields, synonyms, templates
      mapping.js             # header normalisation + mapping suggestions
      parsers.js             # Indian dates, INR money, decimal quantities, units
      validate.js            # row validation per import type
      commit.js              # idempotent writes per import type
  scripts/migrate.js         # `npm run migrate [-- --dry-run]`
  tests/                     # integration tests (mongodb-memory-server)
manager-dashboard/src/
  hooks/useAuth.jsx          # + organizations, active org/branch, switching
  services/api.js            # + auth/tenant headers, no silent mock fallback
  pages/onboarding/OnboardingPage.jsx
  pages/organization/OrganizationSettingsPage.jsx
  pages/data-import/*        # Centre, New Import wizard, History, Job details, Data Sources
  utils/importFile.js        # browser-side CSV/XLSX parsing, encoding detection, hashing
```

## 5. Database model changes

**New collections:** `organizations`, `branches`, `organization_members`, `audit_logs`, `migrations`, `data_sources`, `import_jobs`, `import_rows` (staged rows; rejected rows are the error report), `column_mappings`, `suppliers`.
Phase 4 and later add `inventory_batches`, `forecast_runs`, `forecast_metrics`, `reorder_recommendations` and `product_associations`.

**Changes to existing collections (all additive):**
- Every business collection gets `organizationId` (indexed) and, where relevant, `branchId`.
- Product: `barcode` and `expectedWeightGrams` become optional (they only matter for smart baskets). New fields: `unit`, `costPrice`, `avgCost`, `supplierId`, `source`. Uniqueness becomes `{organizationId, sku}`, plus `{organizationId, barcode}` (partial).
- Transaction: new fields `source` (`csv_import | excel_import | manual_billing | external_pos | smart_basket | api_integration`), `type` (`sale | return`), `externalInvoiceId`, `transactionDate` (Date), `saleStatus`, `netAmount`, `grossAmount`, line `unit/costPrice/discount/tax/lineTotal`, `importJobId` and `inventoryImpact` (`none | applied`). Unique index `{organizationId, branchId, source, externalInvoiceId}` makes re-imports idempotent.
- Customer, Category, Offer: uniqueness moves to the organization (`{organizationId, code}`, …).
- StockMovement: `source`, `importJobId`, `affectsStock`.

## 6. API endpoints (Phases 1–2)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create a user account (no organization yet) and accept pending invitations |
| GET | `/api/auth/me` | User, memberships, organizations |
| GET/POST | `/api/organizations` | List mine / create (onboarding steps 1–2) |
| GET/PUT | `/api/organizations/current` | Profile, modules, onboarding state |
| GET/POST/PUT | `/api/organizations/current/branches[/:id]` | Branch management |
| GET/POST/PUT/DELETE | `/api/organizations/current/members[/:id]` | Members, roles, permissions, invitations |
| GET | `/api/organizations/current/audit-logs` | Audit trail |
| GET | `/api/imports/types` | Import type definitions (fields, required, synonyms, sample rows) |
| POST | `/api/imports/suggest-mapping` | Suggested mapping, plus a matching saved template |
| GET/POST/DELETE | `/api/imports/mappings` | Saved mapping templates |
| GET/POST/PUT | `/api/data-sources` | Data sources |
| GET/POST | `/api/import-jobs` | History (paginated) / create job |
| GET | `/api/import-jobs/:id` | Job detail + summary |
| POST | `/api/import-jobs/:id/rows` | Upload a chunk (≤1,000 rows); validated and staged on the server |
| POST | `/api/import-jobs/:id/validate` | Finish staging: cross-row checks, duplicates, preview |
| GET | `/api/import-jobs/:id/rows` | Preview and rejected rows (paginated) |
| POST | `/api/import-jobs/:id/process` | Commit the next batch (resumable, idempotent) |
| POST | `/api/import-jobs/:id/cancel` | Cancel |
| GET | `/api/import-jobs/:id/error-report` | CSV of rejected rows (formula-injection safe) |

All existing endpoints keep their paths and response shapes. They now require a token and are scoped to the caller's organization.

## 7. Implementation dependencies

- **No new runtime dependencies in Phases 1–2.** XLSX/CSV parsing runs **in the browser** with the existing `xlsx` package. Rows are sent to the API in JSON chunks. This keeps every request well under Vercel's 4.5 MB body limit and short execution time. It also keeps the vulnerable SheetJS 0.18.5 parser (CVE-2023-30533, CVE-2024-22363) away from the server. Upgrading SheetJS to 0.20.x from the SheetJS CDN is recommended separately.
- **Background jobs:** a client-driven, resumable batch protocol. Job state lives in MongoDB, and each `/process` call commits one bounded batch. If the browser closes, the job can be resumed from the history page. If unattended processing is wanted later (very large files, scheduled syncs), add Vercel Cron or a queue such as QStash or Inngest that calls the same `/process` endpoint. This needs no redesign.
- **Dev only:** `mongodb-memory-server` for integration tests, so tests never touch Atlas.
- **Phase 5:** forecasting models beyond moving average, exponential smoothing and Holt-Winters (SARIMA, Prophet, XGBoost) need a Python service. That will be proposed before it is introduced.
- **Phase 6:** the AI assistant needs an LLM API key (server-side env var) and a fixed set of organization-scoped analytics tools.

## 8. Migration risks

| Risk | Mitigation |
|---|---|
| Existing records have no `organizationId` and would disappear from tenant-scoped queries | An idempotent startup migration creates one **"migrated" organization** with a main branch, makes every existing manager a member (the earliest is owner) and `$set`s `organizationId`/`branchId` only where they are missing. Nothing is deleted. A `migrations` document records completion. `npm run migrate -- --dry-run` reports counts first. |
| Legacy data is mostly seeded demo data | The migrated organization is flagged `containsSampleData: true`, and the UI shows that. New organizations are never seeded. Demo seeding now only happens into a separate `isDemo` organization when `SEED_DEMO_DATA=true`. |
| Global unique indexes (`sku_1`, `barcode_1`, `code_1`) block per-tenant SKUs | The migration drops only those named legacy indexes and builds compound per-organization indexes. The data is untouched. |
| Smart basket devices calling the API without a user token | Device endpoints also accept an organization **device key** (`X-Device-Key`, stored hashed). The dashboard keeps using user tokens. |
| Frontend no longer falls back to mock data | Set `VITE_DEMO_MODE=true` for an offline demo build. Otherwise errors are shown as errors. |
| Missing `JWT_SECRET` in production | The server refuses to issue or verify tokens in production without it. **Check that it is set in Vercel.** |

## 9. Phase plan

| Phase | Scope | Validation gate |
|---|---|---|
| **1 — Foundation** *(this change)* | Tenancy models, auth + tenant middleware on every route, permissions, modules, migration, registration → onboarding (4 steps), organization/branch/member management, workspace & branch switcher, no silent mock fallback, no fabricated Overview metrics | Integration tests: cross-tenant reads/writes are refused, migration is idempotent, smart-basket flow still works; the frontend builds; manual run in the browser |
| **2 — Data Import** *(this change)* | Data Import Centre, 8 import types, templates, drag and drop, encoding detection, smart mapping + saved templates, validation, preview, chunked resumable processing, idempotent invoices, history, error reports, data sources | Tests: Indian dates and INR parsing, invoice grouping, re-import produces 0 duplicates, historical sales do not touch stock, error report is formula-safe |
| 3 — Real analytics | Overview redesign (filters, KPIs, comparisons), Sales and Trend analytics over unified transactions | Aggregation tests against fixtures |
| 4 — Inventory | Weighted average costing, batches and expiry, suppliers, PO lifecycle (draft → approve → partial receipt), transfers, valuation | Exactly-once receipt and checkout tests using MongoDB transactions |
| 5 — Predictive | Baselines (MA, SES, Holt-Winters) with rolling-origin validation, MAE/RMSE/WAPE/bias, forecast runs, optimization formulas, PO drafts | Backtests on fixtures; insufficient-data states |
| 6 — Advanced | FP-Growth market basket, RFM + k-means, CLV consolidation, AI assistant with whitelisted tools | Tool-scope tests |
| 7 — Production | Load, isolation, responsive and deployment checks | — |
