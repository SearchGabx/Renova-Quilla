# EGM Drift Report — 2026-12-19

Scope: `docs/PRD.md`, `docs/SDD.md`, and `docs/ROADMAP.md` audited against the current codebase on `work/sebastian` (`7f5d632`).

## docs/PRD.md

- **Private evidence download requires authenticated `admin` session (`docs/PRD.md` §2, §3.4):** `app/api/v1/admin/evidence/[token]/route.js` currently uses `endpoint([], downloadEvidence)` (unauthenticated bearer token without `admin` session check).
- **Business-rule parity in `RENOVA_DEMO=false` (`docs/PRD.md` §3.4, §4):** `app/api/v1/projects/[campaignId]/milestones/[milestoneId]/invoice-xml/route.js` (`POST`) and `app/api/v1/admin/projects/[campaignId]/milestones/[milestoneId]/invoice-xml/route.js` (`PATCH`) still pass `simulated = true` to `endpoint(...)`, blocking XML upload and validation with HTTP `503` when `RENOVA_DEMO=false`.
- **Admin wallet linking and separate release execution in Testnet (`docs/PRD.md` §2, §3.4):** `app/(portal)/dashboard/admin.jsx` does not mount `<WalletPanel>` and only renders `<MilestoneDecision>` for `Submitted` milestones (no UI control to trigger release for `Approved` milestones).
- **Campaign-level cancellation with refund on Trustless Work multi-release (`docs/PRD.md` §3.4):** `lib/server/stellar/trustless-work.js` calls `/escrow/multi-release/dispute-escrow` and `/escrow/multi-release/resolve-dispute` (endpoints belonging to `single-release` in Trustless Work V1) and sends classic issuer `G...` instead of Soroban SAC `C...` in `trustline.address`.

## docs/SDD.md

- **Target `stellar_intents` state `verifying` and `expected_tx_hash` column (`docs/SDD.md` §5):** `db/migrations/003_stellar_wallet_and_intents.sql` defines `status IN ('prepared','submitted','confirmed','cancelled','failed','expired')` (no `'verifying'` state and no `expected_tx_hash` column yet); `lib/server/stellar/reconcile.js` does not yet bind `tx_hash` to `expected_tx_hash` or persist `status='failed'` outside a rolled-back transaction (acknowledged in §7 Blocker #1 and #6).
- **Lazy *on-read* reconciliation for orphaned intents (`docs/SDD.md` §5):** Not yet implemented in `lib/server/stellar/escrow.js`, `donations-reconcile.js`, or `milestones-reconcile.js`.
- **Domain-separated subkeys for AES-GCM vs HMAC (`docs/SDD.md` §6):** `lib/server/private.js` and `lib/server/signed-url.js` currently consume the raw `PRIVATE_DATA_KEY` directly without deriving separate subkeys.
- **Proxy-TLS-aware CSRF origin validation (`docs/SDD.md` §6):** `lib/server/api.js` currently compares `Origin` against `new URL(request.url).protocol` without reading `APP_ORIGIN` or a trusted `x-forwarded-proto` header.
- **Note:** The 6 active Testnet blockers explicitly cataloged in `docs/SDD.md` §7 accurately match the current codebase state.

## docs/ROADMAP.md

No drift detected.
