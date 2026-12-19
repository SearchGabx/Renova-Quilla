# CONTEXT · Bitácora viva de Renova-Quilla

**Última actualización:** 2026-12-19  
**Rama actual:** `work/sebastian` (sincronizada con `origin/main` en `7f5d632`)

## Dónde quedamos

- **MVP (16/16 issues):** Todos los issues del plan inicial (`#1`–`#16`) fueron implementados y cerrados en `main` mediante los PRs `#17`–`#31`:
  - Base de datos, migraciones (`001`–`007`), sesión JWT, auditoría, soportes cifrados/XML y tesorería fiscal (`@danelmott`).
  - Integración Stellar Testnet, retos de wallet, contrato Soroban `renova_badge`, cliente Trustless Work y conciliación de aportes/hitos (`@jugotoptea-a11y`).
  - Portal público, autenticación, firma de aportes con Varial, historial y QR del donante (`@SearchGabx`).
  - Navegación por rol, academia, perfil, credenciales, creación de campañas, revisión de hitos y tesorería (`@turriago`).
- **Documentación y auditoría:** Se generaron los contratos EGM por directorio y se ejecutó una auditoría crítica de código que identificó brechas concretas para operar con `RENOVA_DEMO=false` en Stellar Testnet real.

## Bloqueos actuales

1. **Entorno local sin toolchain Soroban ni credenciales Testnet:** No están instalados `rustc`, `cargo` ni `stellar-cli` en esta máquina, y no existe `.env.local` con `RENOVA_BADGE_CONTRACT_ID`, `TRUSTLESS_WORK_API_KEY` ni cuentas públicas `G...` fondeadas.
2. **Blockers técnicos detectados antes de encender `RENOVA_DEMO=false`:**
   - **Conciliación por hash sin vínculo al XDR (`expected_tx_hash`):** `reconcileSigningIntent` no valida que el `tx_hash` confirmado coincida con el hash del `unsigned_xdr` preparado.
   - **Alineación con Trustless Work V1 real:** `trustline.address` envía el issuer `G...` en lugar del SAC `C...`; algunos nombres de campos y endpoints de cancelación multi-hito deben alinearse con el esquema vivo de `dev.api.trustlesswork.com`.
   - **Rutas `invoice-xml` bloqueadas en modo Testnet:** `POST/PATCH .../invoice-xml` todavía pasan `simulated = true` a `endpoint(...)` (responden `503` con `RENOVA_DEMO=false`).
   - **Panel admin incompleto para firma Testnet:** Falta `<WalletPanel>` en el panel de administración y botón de liberación independiente para hitos en estado `Approved`.
   - **Secuencia SEP-10 en reto de wallet:** `buildWalletChallenge` usa `new Account(pub, "0")`, lo que genera secuencia `"1"` en lugar de `"0"` (`"-1"`).
   - **Rollback de `status='failed'` y llamadas HTTP dentro de `FOR UPDATE`:** Al fallar una tx on-chain, `transaction()` revierte el `UPDATE` a `failed`; además, las llamadas externas a RPC/Trustless Work retienen locks de PostgreSQL.

## Próximo paso inmediato

1. Corregir los blockers de seguridad y conciliación en la capa Stellar/API (`expected_tx_hash`, secuencia SEP-10 `"-1"`, persistencia de `failed`, quitar `simulated = true` de `invoice-xml`, arreglar CSRF detrás de proxy TLS y filtrar `actor_id` en deduplicación).
2. Alinear los payloads de `lib/server/stellar/trustless-work.js` contra la documentación/API viva de `dev.api.trustlesswork.com` (incluyendo SAC `C...`).
3. Añadir `<WalletPanel>` y acción de liberación para hitos `Approved` en `app/(portal)/dashboard/admin.jsx` y manejo de `status: "submitted"` en `settleSigned`/`settleCredential`.
4. Compilar y desplegar `contracts/renova_badge` en Stellar Testnet, configurar `.env.local` y ejecutar una prueba end-to-end real sin mocks.
