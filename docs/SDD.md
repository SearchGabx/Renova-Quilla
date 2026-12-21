# SDD · Arquitectura y Diseño Técnico — Renova · Bloque Solidario

Resumen de arquitectura y diseño técnico para **Renova · Bloque Solidario**, alineado con los requerimientos de [PRD.md](./PRD.md). Los contratos detallados de endpoints, esquema SQL y variables de red se mantienen en [SPEC.md](./SPEC.md), [DB-SESSION.md](./DB-SESSION.md) y [STELLAR_INTEGRATION.md](./STELLAR_INTEGRATION.md).

## 1. Propósito y glosario mínimo

**Renova · Bloque Solidario** es una plataforma web donde organizaciones comunitarias acreditadas por Fundación Reciclando Sonrisas publican proyectos con hitos presupuestados, donantes financian escrows multi-hito en Stellar Testnet (de forma directa o a través de la Fundación) y cualquier visitante audita montos recaudados y liberados sin acceder a documentación privada ni datos personales (PII).

- **XDR (`unsigned_xdr`):** Formato binario serializado de una transacción Stellar lista para firma local en el navegador.
- **Stroop:** Unidad mínima indivisible en Stellar (`1 token = 10_000_000 stroops`, 7 decimales); todas las conversiones `COP ↔ stroops` usan aritmética entera `BigInt` con tasa fija configurable (`4.000 COP = 1 USDC Testnet`).
- **Varial Wallet:** Wallet de navegador (`@stellar/varial-sdk`) donde el usuario firma localmente transacciones XDR y retos de propiedad sin exponer su clave secreta Ed25519 (`S...`).
- **Trustless Work:** Servicio externo (`dev.api.trustlesswork.com`) que construye XDR sin firmar para escrows multi-hito sobre Soroban y expone lectura del estado/saldo del contrato.
- **SEP-10 / SEP-53:** Estándares Stellar para demostrar posesión de wallet mediante transacción `ManageData` no ejecutable (secuencia `0`) o firma de mensaje.
- **SAC (`C...`):** *Stellar Asset Contract*, dirección de contrato Soroban que representa un activo Stellar (como USDC Testnet) para llamadas de smart contracts.

## 2. Arquitectura general y topología no custodial

Renova opera como un monolito modular en **Next.js 16 (App Router)**. Las páginas de servidor (`app/(portal)`) y los Route Handlers REST (`app/api/v1`) llaman a los mismos servicios de dominio en `lib/server/`. **Toda firma criptográfica ocurre localmente en Varial Wallet dentro del navegador; el servidor nunca recibe ni persiste claves secretas (`S...`).**

```mermaid
flowchart LR
  subgraph Client["Navegador del usuario"]
    UI["Portal UI (Quilla Design)"]
    Varial["Varial Wallet (firma local XDR / SEP-53)"]
  end

  subgraph App["Servidor Next.js App Router"]
    Portal["Páginas SSR: app/(portal)"]
    API["REST API: app/api/v1 (endpoint)"]
    Domain["Servicios de dominio: lib/server/*"]
    Stellar["Integración Stellar: lib/server/stellar/*"]
  end

  PG[("PostgreSQL (001-008)")]
  RPC["Soroban Testnet RPC (renova_badge + escrows)"]
  Horizon["Stellar Horizon Testnet (pagos puente + cuentas)"]
  TW["Trustless Work API (dev.api.trustlesswork.com)"]

  UI --> Portal
  UI --> API
  UI -- "Solicita firma local" --> Varial
  Varial -- "Envío tx Soroban firmada" --> RPC
  Varial -- "Envío pago puente firmado" --> Horizon
  Portal --> Domain
  API --> Domain
  Domain --> PG
  Domain --> Stellar
  Stellar --> PG
  Stellar -- "simulateTransaction / getTransaction" --> RPC
  Stellar -- "accounts / transactions fallback" --> Horizon
  Stellar -- "Preparar XDR / consultar saldo escrow" --> TW
```

### Frontera de módulos

| Capa | Responsabilidad | Fuente de verdad |
| :--- | :--- | :--- |
| `app/(portal)/` | Vistas públicas sin PII, acceso (`/login`, `/register`), firma de aportes con Varial Wallet y paneles autenticados por rol (`org`, `donor`, `admin`). | [SPEC.md](./SPEC.md) |
| `app/api/v1/` | Route Handlers HTTP envueltos con `endpoint(roles, handler, simulated)` para validación de mismo origen contra CSRF, validación UUID de parámetros de ruta `*Id`, sesión JWT y errores JSON `{ message, code }`. | [api.js](../lib/server/api.js) |
| `lib/server/` | Pool PostgreSQL, sesión JWT, rate limiting, cifrado AES-256-GCM, tokens HMAC, filtro PII/XML, reportes HTML imprimibles (`extras.js`) y servicios de dominio. | [DB-SESSION.md](./DB-SESSION.md) |
| `lib/server/stellar/` | Conversión `COP ↔ stroops`, configuración Testnet, retos de wallet, conciliación de `stellar_intents`, cliente Soroban (`renova_badge`) y cliente/orquestación Trustless Work. | [STELLAR_INTEGRATION.md](./STELLAR_INTEGRATION.md) |
| `contracts/renova_badge/` | Contrato inteligente en Rust (`RenovaBadgeContract`) para emitir, revocar y consultar la Credencial RENOVA on-chain. | [lib.rs](../contracts/renova_badge/src/lib.rs) |
| `db/` | Ejecutor transaccional de migraciones con bloqueo consultivo (`pg_advisory_xact_lock`), semillas de demo, alta privada de `admin` por `stdin` y DDL versionado (`001`–`008`). | [setup.mjs](../db/setup.mjs) |
| `quilla-design/` | Frontera visual (tokens, tema claro/oscuro, primitivos UI y modales); no contiene lógica de negocio ni acceso a datos. | [README.md](../quilla-design/README.md) |

## 3. Modo dual (`RENOVA_DEMO=true` vs `RENOVA_DEMO=false`)

El sistema soporta dos modos sobre la misma lógica de negocio:

- **`RENOVA_DEMO=true` (simulación local):** Permite ensayar flujos sin wallet ni fondos reales; las filas simuladas quedan marcadas (`simulated=true`), sin hashes Testnet y con avisos explícitos en UI y comprobantes.
- **`RENOVA_DEMO=false` (Stellar Testnet):** Activa retos firmados obligatorios para wallet, `renova_badge` en Soroban RPC y escrows/pagos en Trustless Work y Horizon.
- **Invariante de paridad:** Las reglas de dominio locales (academia 3/3, validación de XML sin XXE, filtro PII, suma exacta de hitos, cálculo de liquidez y auditoría) deben ejecutarse de forma idéntica en ambos modos; el parámetro `simulated` de `endpoint(...)` no debe bloquear operaciones off-chain obligatorias como `invoice-xml`.

## 4. Flujos de dominio, roles on-chain y entidades

### Matriz de 5 cuentas públicas de firma (Testnet)

| Variable (`G...`) | Rol operativo | Restricción de separación |
| :--- | :--- | :--- |
| `FOUNDATION_ADDRESS` | Cuenta puente receptora de `ViaFoundation` y firmante de `forward` hacia el escrow. | Independiente de wallets de donantes/organizaciones. |
| `APPROVER_ADDRESS` | Aprueba hitos (`Submitted → Approved`) e inicia disputas de campaña. | Configurable aparte de `RELEASE_SIGNER_ADDRESS` (pueden coincidir en demo). |
| `RELEASE_SIGNER_ADDRESS` | Firma la liberación de fondos (`Approved → Released`). | Separada de `DISPUTE_RESOLVER_ADDRESS`. |
| `DISPUTE_RESOLVER_ADDRESS` | Árbitro exclusivo que resuelve disputas (`Disputed → Approved \| Rejected`) y reembolsos. | Obligatoriamente distinta de `PLATFORM_ADDRESS`, `APPROVER_ADDRESS` y `RELEASE_SIGNER_ADDRESS`. |
| `PLATFORM_ADDRESS` | Dirección de plataforma en escrows Trustless Work. | Obligatoriamente distinta de `DISPUTE_RESOLVER_ADDRESS`. |

### Flujos clave e invariantes (trazabilidad con PRD)

1. **Acreditación (`org` → `admin`):** Cada organización tiene exactamente `3` registros en `module_progress` (`marketing`, `proyectos`, `contabilidad`: `pending → completed → approved`, con `rejected` de vuelta a `completed`). Terminar un curso genera un certificado con folio; el admin acepta o rechaza. Solo con `3/3` aceptados el admin prepara/concilia `grant_badge` en `renova_badge` (`organizations.credential_status`: `None | Active | Revoked`). Antes de desplegar cualquier proyecto (`campaigns`), el servidor consulta `has_active_badge` en Soroban RPC (*fail-closed*).
2. **Campañas e hitos (`campaigns` = proyectos):** Cada campaña tiene `1..20` `milestones` en COP enteros cuya suma equivale exactamente a `goal_cop`, y un `engagement_id` único igual al `id` de campaña. Las campañas en `escrow_status='pending'` permanecen ocultas en el directorio público hasta confirmar despliegue. Para explicar el *porqué* sin crear una tabla `propuestas` aparte, `campaigns` contempla extensión aditiva (`nullable` para compatibilidad con campañas previas): `problem_summary`, `beneficiary_profile`, `beneficiary_count` y `location_label`, filtrados contra PII y **nunca** escritos on-chain.
3. **Aportes en dos canales (`donation_receipts`):**
   - `DirectToOrg`: fondea el escrow → tras confirmar `stellar_tx_hash`, registra `EscrowFunded` y suma a `project_balances.raised`.
   - `ViaFoundation`: transfiere a `FOUNDATION_ADDRESS` → tras confirmar `stellar_tx_hash`, registra `ReceivedByFoundation` (**excluido de `raised`**). Solo cuando tesorería ejecuta `forward` y confirma un segundo hash distinto (`funding_tx_hash`), pasa a `EscrowFunded` y suma a `raised`. `tax_eligible` es columna `GENERATED ALWAYS AS (donation_channel = 'ViaFoundation') STORED`.
4. **Ciclo de vida de hitos y cancelación:**
   - Transiciones de `milestones.status`: `Pending → Submitted → Approved → Released`, o `Submitted → Rejected` (con `reason_code`). Desde `Rejected`, la organización corrige y reenvía evidencia o escala a `Disputed`. Solo `DISPUTE_RESOLVER_ADDRESS` resuelve `Disputed` fijando `dispute_resolution` (`Approved` → pasa a `Released` con `release_tx_hash`, o `Rejected`, nunca confundido con hashes `*_tx_hash`).
   - Liberar exige último `invoice_xml.validation_status = 'valid'` y liquidez `raised ≥ released + amount_cop` (local y on-chain).
   - Cancelar una campaña con saldo bloqueado ejecuta reembolso a nivel de campaña en stroops exactos (`DirectToOrg` al donante, `ViaFoundation` a `FOUNDATION_ADDRESS`) y deja trazabilidad explícita de los aportes aún en `ReceivedByFoundation`.
5. **Trazabilidad QR y documentos distintos:** El QR de `DirectToOrg` apunta a `stellar_tx_hash`; el de `ViaFoundation` espera `funding_tx_hash` y advierte que compartirlo expone wallet, monto y hora. La Credencial RENOVA (organización) y el Certificado de Donación (`ViaFoundation`, tras validación fiscal manual en `007`) son documentos independientes.

### Entidades principales (PostgreSQL `001`–`008`)
- **Identidad y acceso:** `users` (`org | donor | admin`, `stellar_address UNIQUE`), `organizations` (`1:1` con `users`), `auth_rate_limits`, `wallet_challenges`, `schema_migrations`.
- **Operación y contabilidad:** `module_progress` (`3` por org), `campaigns`, `milestones`, `donation_receipts`, vista `project_balances` (`raised` solo `EscrowFunded`, `released` solo `Released`).
- **Privacidad, intents y trazabilidad:** `evidence_files`, `invoice_xml`, `stellar_intents`, `audit_log`.

## 5. Protocolo no custodial de firma, conciliación y modos de fallo

Estados de `stellar_intents`: `prepared | submitted | verifying | confirmed | failed | cancelled | expired`.

1. **Fase 1 — Preparación (transacción SQL corta + I/O externo sin lock):** El servidor valida reglas de negocio, rol y liquidez/credencial, obtiene `unsigned_xdr`, calcula y persiste `expected_tx_hash` en `stellar_intents` (`status='prepared'`) sin modificar las tablas de dominio.
2. **Firma local y envío:** El usuario firma en Varial Wallet y envía la transacción a Soroban RPC o Horizon.
3. **Fase 2 — Conciliación (ramas explícitas):**
   - **Rama `cancelled`:** Si el usuario cancela en Varial Wallet, el cliente envía `{ intent_id, status: "cancelled" }`; el servidor marca la intención `cancelled` sin consultar la cadena y sin aplicar cambios de dominio.
   - **Rama `confirmed`:** El cliente envía `{ intent_id, status: "confirmed", tx_hash }`. El diseño objetivo exige verificar `tx_hash === expected_tx_hash`, ejecutar la consulta a Soroban RPC (`getTransaction`) / Horizon (`/transactions/:hash`) **fuera de transacciones `FOR UPDATE`**, y luego aplicar en una transacción SQL corta e idempotente el resultado (`submitted` si aún no cierra ledger, `confirmed` + proyección local + `audit_log`, o `failed` persistido sin rollback).
   - **Operaciones multifase y recuperación:** Flujos con dos firmas (`approve → release`, `dispute → resolve_refund`) devuelven `next_phase` para encadenar la segunda intención. Si el navegador se cierra tras emitir una tx, las lecturas de estado (`escrow`, `donations`, `milestones`) pueden reconciliar de forma perezosa (*on-read*) intents pendientes usando `expected_tx_hash`.

### Modos de fallo frente a dependencias externas

| Dependencia | Fallo / Timeout | Política en escrituras y validación de credencial | Política en lecturas públicas |
| :--- | :--- | :--- | :--- |
| Soroban Testnet RPC | Caído / timeout (`8 s`) | **Fail-closed (`503`):** bloquea creación de campaña y emisión/revocación de credencial. | **Fail-open** sobre proyección local PostgreSQL (excepto verificación explícita on-chain). |
| Trustless Work API | Caído / `401`–`5xx` (`10 s`) | **Fail-closed (`503`):** bloquea despliegue, fondeo, liberación y cancelación con fondos. | Lectura de catálogo público sirve saldos locales de `project_balances`. |
| Stellar Horizon Testnet | Caído / cuenta sin fondos | **Fail-closed (`409` sin fondos / `503` red):** impide preparar XDR sin secuencia válida. | No bloquea vistas públicas. |

## 6. Controles de seguridad y privacidad

- **Pipeline de privacidad de evidencias:** Validación de `privacy_checked=true`, filtro anti-PII en texto o verificación de tipo/tamaño en imagen (`JPEG`/`PNG`/`WebP` ≤ 2 MB) → cifrado AES-256-GCM en PostgreSQL → cálculo `SHA-256(contenido + nonce privado)` → **solo el hash de 64 hex sale a la cadena**.
- **Autorización de evidencias y XML:** Los XML (`quote` / `invoice`) se validan sin entidades externas (anti-XXE) y solo los consulta la organización titular o `admin`. La descarga de evidencias descifradas (`/api/v1/admin/evidence/[token]`) debe exigir **sesión `admin` activa** además del token temporal HMAC-SHA256 (TTL 10 min), usando subclaves separadas en memoria para cifrado AES y firma HMAC.
- **Guardias de `endpoint(roles, handler, simulated)`:** Validación de mismo origen contra CSRF (resolviendo origen confiable detrás de proxy TLS), validación UUID automática para parámetros de ruta terminados en `Id`, verificación de JWT en cookie `HttpOnly`/`SameSite=Lax` contra PostgreSQL y rechazo de claves secretas Ed25519 (`S...`) con HTTP `400` vía `assertNoSecretMaterial`.
- **Reportes imprimibles HTML/PDF:** Público (`/api/v1/public/reports/impact.pdf`, cero PII) y privado contable (`/api/v1/admin/reports/private.pdf`, solo `admin`), servidos con `Cache-Control: private, no-store` y CSP restrictiva (`default-src 'none'; img-src data:; frame-ancestors 'none'`).

## 7. Brechas bloqueantes para habilitar Stellar Testnet (`RENOVA_DEMO=false`)

**Decisión operativa:** No habilitar `RENOVA_DEMO=false` en un entorno desplegado sobre Stellar Testnet hasta cerrar los siguientes 6 bloqueadores verificados en la auditoría del código del 2026-12-19 (rastreados en [CONTEXT.md](../CONTEXT.md) y [ROADMAP.md](./ROADMAP.md)):

| Bloqueador | Componente afectado | Defecto actual e impacto |
| :--- | :--- | :--- |
| **1. Vínculo `expected_tx_hash`** | `lib/server/stellar/reconcile.js`, `stellar_intents` | `reconcileSigningIntent` no compara `tx_hash` contra el hash del `unsigned_xdr` preparado, permitiendo conciliar hashes ajenos de Testnet. |
| **2. Contratos Trustless Work V1 + SAC** | `lib/server/stellar/trustless-work.js`, `escrow.js` | `trustline.address` envía issuer clásico `G...` en lugar de SAC `C...`; nombres de campos y endpoints de cancelación multi-hito deben alinearse contra `dev.api.trustlesswork.com` real. |
| **3. Rutas `invoice-xml` bloqueadas** | `app/api/v1/.../invoice-xml/route.js` | **Resuelto:** se retiró `simulated=true` en `POST` y `PATCH`. |
| **4. Panel `admin` y UI de firma** | `app/(portal)/dashboard/admin.jsx`, `campaigns.jsx`, `organization.jsx` | **Parcial:** resueltos `confirmSubmission` (`lib/confirm-submission.js`), campañas `Cancelled` en Tesorería, enlaces `pending`, `cancelBlocked` con `RENOVA_DEMO=true`, `campaignActive` en `Review` y `editable` en `MilestoneSupport`. Pendiente verificar `<WalletPanel>` / botón de liberación independiente para `Approved` y separación multi-firmante en UI. |
| **5. Secuencia SEP-10 y sesión en evidencias** | `lib/server/stellar/wallet.js`, `evidence/[token]/route.js` | `new Account(pub, "0")` genera secuencia `"1"` en vez de `"0"` (`"-1"`); `/admin/evidence/[token]` autoriza solo por token sin sesión `admin`. |
| **6. HTTP externo dentro de `FOR UPDATE` y rollback de `failed`** | `lib/server/db.js`, `lib/server/stellar/reconcile.js` | Llamadas RPC/Trustless Work sostienen locks `FOR UPDATE` (riesgo de agotamiento de pool) y lanzar error revierte `status='failed'` en `stellar_intents`. |
