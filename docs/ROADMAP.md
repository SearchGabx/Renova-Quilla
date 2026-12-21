# ROADMAP · Renova · Bloque Solidario

Hoja de ruta por fases desde el MVP local hasta la operación verificada en Stellar Testnet y evolución post-MVP.  
Alineada con [PRD.md](./PRD.md), [SDD.md](./SDD.md) y [CONTEXT.md](../CONTEXT.md).

## Fase 1 — MVP Funcional y 16 Issues Base (Completada)
- [x] Esquema PostgreSQL versionado (`001`–`008`), semillas de demo, sesión JWT + rate limiting y alta privada de administradores (`#1`, `#5`, `#14`).
- [x] Sistema de diseño Quilla Design (`@quilla-design/`), vistas públicas, registro/acceso y paneles por rol (`#3`, `#4`, `#7`, `#8`, `#11`, `#13`, `#15`, `#16`).
- [x] Soportes cifrados (texto/imagen), URLs temporales HMAC y validación/generación de XML sin XXE (`#10`).
- [x] Integración Stellar Testnet, retos de wallet, contrato Soroban `renova_badge`, cliente Trustless Work multi-hito y conciliación de aportes/hitos con pruebas reproducibles (`#2`, `#6`, `#9`, `#12`).

## Fase 2 — Salida a Stellar Testnet (`RENOVA_DEMO=false`) (Prioridad actual)
Cierre de los bloqueadores identificados en [SDD.md §7](./SDD.md#7-brechas-bloqueantes-para-habilitar-stellar-testnet-renova_demofalse) manteniendo alcance MVP (sin sobre-ingeniería):

- [ ] **Integridad de conciliación y transacciones cortas:**
  - Persistir `expected_tx_hash` en `stellar_intents` y rechazar hashes ajenos en `reconcileSigningIntent`.
  - Sacar llamadas HTTP (Soroban RPC, Horizon, Trustless Work) fuera de transacciones PostgreSQL `FOR UPDATE` y persistir `status='failed'` sin rollback.
  - Filtrar deduplicación de intents por `actor_id = user.id` y añadir reconciliación perezosa *on-read* para intents huérfanos.
- [ ] **Alineación real con Trustless Work V1 y Soroban:**
  - Configurar `TEST_ASSET_SAC_ID` (`C...`) para `trustline.address` y alinear nombres/tipos de payload y cancelación multi-hito contra `dev.api.trustlesswork.com`.
  - [x] Corregir transición `Disputed → Released` + `release_tx_hash` al resolver disputas como `Approved` (`milestones-reconcile.js`).
  - [ ] Extraer `contractId` desplegado desde `getTransaction` en servidor y definir contabilidad de reembolso cuando una disputa se resuelve `Rejected`.
  - Corregir secuencia SEP-10 en `buildWalletChallenge` (`"-1"` → secuencia `"0"`).
- [ ] **Paridad de negocio y desbloqueo de UI en Testnet:**
  - [x] Retirar `simulated = true` de `POST/PATCH .../invoice-xml`.
  - [x] Manejo/sondeo acotado de `status: "submitted"` en `settleSigned` y `settleCredential` (`lib/confirm-submission.js`).
  - [x] Corregir bugs de UI en `admin.jsx`, `organization.jsx` y `projects.js` (campañas canceladas en Tesorería, links 404 a `pending`, `cancelBlocked` con `RENOVA_DEMO=true`, `campaignActive` en `Review` y `editable` en `MilestoneSupport`).
  - [ ] Verificar `<WalletPanel>` en `admin`, botón de liberación independiente para hitos `Approved` y soporte multi-firmante en UI.
- [ ] **Seguridad directa del MVP:**
  - [x] Evitar exposición de wallets en endpoints públicos (`GET /orgs/:orgId/credential`, `GET /projects/:campaignId/escrow`).
  - [ ] Exigir sesión `admin` activa en `GET /api/v1/admin/evidence/[token]` y derivar en memoria subclaves separadas para AES-GCM y HMAC.
  - [ ] Arreglar validación de `Origin` detrás de proxies TLS (`APP_ORIGIN` / `x-forwarded-proto` confiable) y corregir el bucket `"shared"` en `auth-rate-limit.js`.
  - [ ] Eliminar metadatos EXIF de imágenes subidas y alinear el aviso de privacidad QR en `extras.js` / `receipt-dialog.jsx`.

## Fase 3 — Despliegue y Evidencia en Vivo en Stellar Testnet
- [ ] Compilar y desplegar `contracts/renova_badge` en Stellar Testnet (idealmente migrando `init` a `__constructor` atómico) y registrar `RENOVA_BADGE_CONTRACT_ID`.
- [ ] Configurar `.env.local` con `TRUSTLESS_WORK_API_KEY` y las 5 cuentas públicas fondeadas con trustline USDC Testnet (`npm run stellar:verify` y `npm run stellar:badge`).
- [ ] Ejecutar prueba end-to-end real sin mocks (acreditación → escrow → donación directa y puente + `forward` → evidencia por hash → aprobación y liberación → disputa y cancelación) y documentar los hashes verificables en Stellar Expert Testnet.
- [ ] **Ficha de propuesta en campañas (alcance lean):** Agregar campos aditivos `nullable` en `campaigns` (`problem_summary`, `beneficiary_profile`, `beneficiary_count`, `location_label`) con filtro anti-PII y resumen escaneable para donantes en la vista pública del proyecto.

## Fase 4 — Post-MVP (Explícitamente diferido / fuera de alcance MVP)
- [ ] Migración de evidencias binarias de PostgreSQL a Object Storage (S3/R2) y cuotas avanzadas por organización.
- [ ] Envelope Encryption (DEK por registro + KEK versionada + rotación automatizada de claves) y revocación de JWT en servidor (`token_version`).
- [ ] Workers/daemons dedicados de reconciliación y purga, caché distribuida de `project_balances` y observabilidad estructurada.
- [ ] Evaluación de producción sobre Stellar Mainnet (auditoría externa de contratos, KYC/AML formal, cumplimiento fiscal DIAN y pasarela COP).
