# CHANGELOG

Historial corto de hitos completados en **Renova · Bloque Solidario**.

## 2026-12-19 — Cierre del MVP (Issues `#1`–`#16`)

### Base, Diseño y Arquitectura
- **PR #17** — Estructura inicial del MVP con Next.js App Router, PostgreSQL, vistas por rol, Quilla Design (`@quilla-design/`) y especificación de los 16 issues (`docs/SPEC.md`).
- **PR #18 (`#1`)** — Migraciones versionadas (`db/setup.mjs`, `001`–`002`), semillas de demo, alta privada de admin (`db/create-admin.mjs`) y contrato de sesión JWT + rate limiting (`docs/DB-SESSION.md`).

### Integración Stellar Testnet, Soroban y Trustless Work
- **PR #20 (`#2`)** — Configuración exclusiva de Stellar Testnet, conversión exacta `COP ↔ stroops` en `BigInt`, retos firmados de wallet (`wallet_challenges`), tabla `stellar_intents`, conciliación idempotente y script `npm run stellar:verify` (`docs/STELLAR_INTEGRATION.md`).
- **PR #23 (`#6`, `#9`)** — Contrato Soroban `#![no_std]` `contracts/renova_badge` (`init`, `grant_badge`, `revoke_badge`, `has_active_badge`, `badge_status`), cliente RPC Soroban, cliente Trustless Work multi-hito, migración `004`, script `npm run stellar:badge` y pruebas reproducibles (`stellar-issue-06`, `stellar-issue-09`).
- **PR #27 (`#12`)** — Conciliación de aportes `DirectToOrg` y `ViaFoundation`, traslado desde cuenta puente con bloqueo de doble forward, envío exclusivo de `sha256_hash` en evidencia, flujo `Submitted → Approved → Released` con liquidez y autoridad separada, resolución por árbitro, migración `006` y pruebas (`stellar-issue-12`).

### Backend de Dominio, Privacidad y Tesorería
- **PR #22 (`#5`)** — Auditoría completa de módulos de academia y permisos de revisión (`test:issue-5`).
- **PR #24 (`#10`)** — Soportes privados cifrados (texto e imágenes JPEG/PNG/WebP), filtro PII, URLs firmadas temporales HMAC (`/api/v1/admin/evidence/[token]`), validación/generación XML sin XXE, migración `005` y pruebas (`test:issue-10`).
- **PR #30 (`#14`)** — Validación fiscal de donaciones `ViaFoundation` (`/api/v1/admin/donations/[receiptId]/tax`), certificados diferenciados, reportes ejecutivos privados y migración `007`.

### Frontend y Recorridos por Actor
- **PR #19 (`#3`)** — Navegación pública, registro (`org`/`donor`) y acceso con redirección preservada.
- **PR #21 (`#4`)** — Consolidación de navegación autenticada de organización y fundación con Quilla Design.
- **PR #25 (`#8`)** — Directorios públicos de proyectos/organizaciones y detalle de impacto sin PII.
- **PR #26 (`#7`)** — Academia, perfil, vinculación de wallet con Varial y revisión de credenciales.
- **PR #28 (`#11`, `#16`)** — Creación de campañas con hitos, gestión de soportes/XML/disputas, visor de revisión, tesorería y auditoría de la fundación.
- **PR #29 (`#13`)** — Flujo de firma de aportes en ambos canales con Varial Wallet (`app/(portal)/donate.jsx`, `app/(portal)/wallet.js`).
- **PR #31 (`#15`)** — Historial del donante, comprobante con QR a Stellar Expert Testnet y seguimiento de impacto.
