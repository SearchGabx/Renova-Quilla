# Drift Report — 2026-12-20

## docs/SPEC.md

- **Routes removed (L23, L25):** Still lists `/dashboard/org/academy` and `/dashboard/donor/donate/[campaignId]`. Both routes now only redirect (`app/(portal)/dashboard/[role]/[[...section]]/page.jsx:29-39`, `lib/navigation.js:2,35`). Academy lives inside `/dashboard/org/profile` and donation opens as a modal on `/projects/[campaignId]?aportar=1`.
- **Missing API endpoint (L151):** Only lists `GET /projects/:campaignId/escrow`. `POST /api/v1/projects/:campaignId/escrow` is exposed in `app/api/v1/projects/[campaignId]/escrow/route.js:4` and documented in `docs/STELLAR_INTEGRATION.md:161`.
- **Outdated `/docs` reference (L99):** States that `/docs` is enabled in development, and `next.config.ts:10-13` keeps `.dev.js` in `pageExtensions`, but all `app/docs/*` files were removed in the merge.
- **Public credential wallet disclosure mismatch (L122):** States `/orgs/:orgId/credential` may return the organization's linked Stellar address, whereas `lib/server/stellar/badge.js:638,653` returns only `wallet_linked: Boolean(org.org_stellar_address)`.
- **Testnet `invoice-xml` deadlock (L85, L156, L158, L204):** Requires `valid` XML for milestone approval/release while restricting `invoice-xml` writes to `RENOVA_DEMO=true` (`simulated = true` in both route handlers, returning `503` when `RENOVA_DEMO=false`).
- **Evidence download authorization & key reuse (L123, L155):** Specifies possession of the signed token alone for `GET /api/v1/admin/evidence/:token` (`endpoint([], downloadEvidence)`), contradicting `docs/PRD.md:36` and `docs/SDD.md:126,140`, and `lib/server/signed-url.js:7-19` reuses raw `PRIVATE_DATA_KEY` for both AES-256-GCM and HMAC-SHA256.
- **QR privacy notice contradiction (L63):** States sharing a QR reveals wallet, amount, and time (asserted by `test/issue-14.test.mjs:293`), whereas `lib/server/extras.js:384` and `app/(portal)/dashboard/receipt-dialog.jsx:196` output that QR codes *"no incluyen llaves públicas"*.
- **Missing `expected_tx_hash` binding invariant (L101):** Does not mandate matching `tx_hash` against the hash of `unsigned_xdr` prepared in `stellar_intents`; `reconcileSigningIntent` (`lib/server/stellar/reconcile.js:244-395`) does not enforce this globally.
- **Dispute resolution divergence (L86):** Documents `Disputed → Approved | Rejected`, but `lib/server/stellar/milestones-reconcile.js:750-818` sends funds on-chain for `Approved` while setting local status to `'Approved'` instead of `'Released'`, and sends `Rejected` funds to `FOUNDATION_ADDRESS` without updating `raised` or tracking refunds.
- **Multi-signer vs single-session UI (L46, L85-86):** Mandates distinct signing accounts (`APPROVER_ADDRESS`, `RELEASE_SIGNER_ADDRESS`, `DISPUTE_RESOLVER_ADDRESS`), yet `users` stores a single `stellar_address` and `settleSigned` (`app/(portal)/dashboard/campaigns.jsx:24-73`) auto-chains two-phase operations in one session.
- **UI handling of `status: "submitted"` (L101):** `settleSigned` only polls `submitted` for `escrow_deploy`; `milestone_approve`/`release`, `donation_forward`, `escrow_cancel`, and `credential` show success toasts prematurely.
- **Undocumented operational/security limits (L83, L121, L171, L206):** Does not document CSRF `origin` check failure behind TLS-terminating proxies (`lib/server/api.js:28-35`), global `"shared"` rate-limit bucket when `AUTH_TRUSTED_IP_HEADER` is unset (`lib/server/auth-rate-limit.js:36`), missing `actor_id` in Phase 1 intent deduplication, or EXIF metadata retention on uploaded images (`lib/server/milestones.js:96-127`).

## docs/STELLAR_INTEGRATION.md

- **Missing `expected_tx_hash` binding (§5, L108-113):** Guarantees uniqueness of `tx_hash` across intents but does not require binding `tx_hash` to `unsigned_xdr` in `reconcileSigningIntent`.
- **External HTTP calls inside `FOR UPDATE` transactions (L80-182):** Domain workflows hold DB locks during 8–10s RPC/Horizon/Trustless Work calls; in `lib/server/stellar/reconcile.js:348-366`, failed on-chain tx updates (`status='failed'` + `audit_log`) are rolled back when `check(false, ..., 409)` throws.
- **SEP-10 challenge sequence bug (L63):** Documents sequence `0`, but `lib/server/stellar/wallet.js:86` passes `new Account(stellarAddress, "0")`, which `TransactionBuilder` increments to sequence `1`.
- **Trustless Work SAC vs issuer address (L40):** Only specifies `TEST_ASSET_CODE=USDC` and issuer `G...`, while `lib/server/stellar/trustless-work.js:198-203` passes the issuer (`G...`) instead of a Soroban SAC (`C...`) address as `trustline.address`.
- **Testnet `invoice-xml` deadlock (L177):** Requires `valid` XML for approving/releasing milestones, conflicting with `simulated = true` in both `invoice-xml` route handlers.
- **Dispute resolution accounting (L182):** Same divergence as `docs/SPEC.md:86` regarding `'Approved'` vs `'Released'` and `FOUNDATION_ADDRESS` payouts.
- **Multi-signer enforcement gap (L28-29, L164, L178, L182):** `executeCancelCampaignEscrow` (`lib/server/stellar/escrow.js:1067,1114`) does not verify `user.stellar_address` against `approver` (phase 1) or `disputeResolver` (phase 2).
- **Non-atomic Soroban `init` (L119, L135-139):** Separate `deploy` and `init(admin)` CLI steps leave a front-running window on Testnet instead of using `__constructor`.

## README.md

- **Outdated implementation status (L34, L52):** States credentials, escrows, wallet linking, and transfers are simulated locally and reserves Stellar/Soroban/Trustless Work/Varial/KYC for future tasks, contradicting `docs/SPEC.md`, `docs/STELLAR_INTEGRATION.md`, `CHANGELOG.md`, and the implemented codebase (`contracts/renova_badge`, `lib/server/stellar/*`, `app/(portal)/donate.jsx`).
- **Seed state assumption (L39):** Implies `org@renova.test` is always seeded accredited, whereas `db/setup.mjs:21-31` seeds `credential_status = 'None'` and skips demo campaigns when `RENOVA_BADGE_CONTRACT_ID` or `TRUSTLESS_WORK_API_KEY` is set.

## docs/PRD.md

- **Ficha de propuesta en campañas (L28):** Describe campos estructurados (`problema`, `perfil beneficiario`, `cantidad estimada`, `barrio o municipio`) dentro del caso de uso #2, pero aún no están implementados en el esquema `campaigns` ni en la UI (planificados en `docs/ROADMAP.md` Fase 3).
- **Aviso de privacidad QR (L40):** Exige advertir que compartir el QR expone wallet, monto y hora, mientras `lib/server/extras.js:384` y `app/(portal)/dashboard/receipt-dialog.jsx:196` indican que los QR *"no incluyen llaves públicas"*.

## docs/SDD.md

- **Rango de migraciones desactualizado (L34, L63, L99):** Menciona migraciones `001`–`007`, pero el repositorio ya incluye `db/migrations/008_confirmed_escrow_balances.sql`.
- **Bloqueador #3 ya resuelto (L138):** Indica que `invoice-xml` pasa `simulated=true`, pero ambas rutas (`POST` y `PATCH`) ya fueron corregidas.
- **Bloqueador #4 parcialmente resuelto (L139):** Indica que `settleSigned` no sondea `status: "submitted"`, pero `lib/confirm-submission.js` ya resuelve el sondeo en `settleSigned` y `settleCredential`.

## docs/ROADMAP.md

- **Rango de migraciones desactualizado (L7):** Menciona `001`–`007` en lugar de `001`–`008`.
- **Ítems de Fase 2 ya completados (L24, L25, L29):** `simulated = true` ya fue retirado de `invoice-xml`; el sondeo de `status: "submitted"` ya está implementado en `lib/confirm-submission.js`; y la no-exposición de llaves públicas en `GET /orgs/:orgId/credential` y `GET /projects/:campaignId/escrow` ya está implementada y cubierta por pruebas (`npm test`).

---
### Actualización de drift tras nuevos fixes (2026-12-20)

- **`docs/SDD.md`:**
  - Bloqueador #4 (`admin.jsx`, `organization.jsx`, `projects.js`) ahora tiene resueltos los bugs del merge: campañas `Cancelled` visibles en Tesorería, enlaces deshabilitados para `escrow_status = 'pending'`, `cancelBlocked` corrigiendo `!trustless_contract_id`, `campaignActive` en `Review` y `editable` en `MilestoneSupport`.
  - Disputas (`lib/server/stellar/milestones-reconcile.js:750-775`): `resolution === "Approved"` ya marca `status = 'Released'` y persiste `release_tx_hash` (cubierto por `tests/stellar-issue-12.test.mjs`). Sigue pendiente definir la contabilidad de reembolso en `Rejected`.
- **`docs/PRD.md`:**
  - `Disputed → Released` cuando el árbitro resuelve `Approved` (con `dispute_resolution = 'Approved'`).
- **`docs/ROADMAP.md`:**
  - Marcar como completados los fixes de UI del merge (`admin.jsx`, `organization.jsx`, `projects.js`) y la transición `Disputed → Released` en `resolve-milestone-dispute`.
