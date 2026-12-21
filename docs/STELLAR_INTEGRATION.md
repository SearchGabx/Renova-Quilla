# Integración Stellar Testnet, Varial Wallet e Interfaz XDR

Documento de referencia del issue `#2` (`[02/16] Backend · Preparar Stellar Testnet, Varial y cuentas de firma`) y contrato base para los issues `#6`, `#9` y `#12`.

## 1. Principio no custodial

Renova **nunca** solicita, recibe, registra ni almacena claves privadas (`S...`), frases semilla ni secretos de wallet.

- Toda firma criptográfica se ejecuta en el navegador mediante **Varial Wallet** (o wallet compatible con Stellar Testnet).
- El backend rechaza con HTTP `400` cualquier payload o variable que contenga una semilla Ed25519 válida (`StrKey.isValidEd25519SecretSeed`).
- Las variables de entorno únicamente almacenan claves públicas (`G...`) e identificadores de contrato (`C...`).

## 2. Red, servicios y cuentas de prueba

El MVP opera exclusivamente sobre **Stellar Testnet** (`Test SDF Network ; September 2015`). Mainnet queda bloqueada por configuración (`STELLAR_NETWORK=TESTNET`).

| Variable | Valor por defecto / formato | Propósito |
| --- | --- | --- |
| `STELLAR_NETWORK` | `TESTNET` | Bloquea cualquier red distinta a Testnet. |
| `STELLAR_NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` | Passphrase oficial de Testnet para validar y firmar XDR. |
| `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org` | RPC de Soroban (`getHealth`, `simulateTransaction`, `getTransaction`). |
| `STELLAR_HORIZON_URL` | `https://horizon-testnet.stellar.org` | Verificación de cuentas, trustlines y pagos clásicos. |
| `STELLAR_EXPERT_URL` | `https://stellar.expert/explorer/testnet` | Enlace público de trazabilidad y QR por `tx_hash`. |
| `TRUSTLESS_WORK_API_URL` | `https://dev.api.trustlesswork.com` | API de escrows multi-hito en Testnet. |
| `TRUSTLESS_WORK_API_KEY` | Secreto local (no versionar) | Cabecera `x-api-key` para Trustless Work. |
| `FOUNDATION_ADDRESS` | `G...` | Cuenta puente de la Fundación para aportes `ViaFoundation`. |
| `APPROVER_ADDRESS` | `G...` | Cuenta que aprueba hitos en Trustless Work. |
| `RELEASE_SIGNER_ADDRESS` | `G...` | Cuenta que firma la liberación de fondos (configurable aparte, puede coincidir con `APPROVER_ADDRESS` en demo). |
| `DISPUTE_RESOLVER_ADDRESS` | `G...` | Árbitro independiente (debe ser distinta a `PLATFORM_ADDRESS`, `APPROVER_ADDRESS` y `RELEASE_SIGNER_ADDRESS`). |
| `PLATFORM_ADDRESS` | `G...` | Cuenta de plataforma (separada de `DISPUTE_RESOLVER_ADDRESS`). |

Verificación rápida de conectividad y cuentas:

```bash
npm run stellar:verify
```

## 3. Activo de prueba y equivalencia COP / token

- **Activo por defecto:** `USDC` en Stellar Testnet (`TEST_ASSET_CODE=USDC`, emisor oficial Circle Testnet `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`).
- **Dirección del activo:** la documentación de Trustless Work sobre [trustlines](https://docs.trustlesswork.com/trustless-work/introduction/stellar-and-soroban-the-backbone-of-trustless-work/trustlines) indica usar el emisor `G...`. El cliente envía el emisor. Queda pendiente verificar el payload contra la API de Testnet antes de cambiarlo a un SAC.
- **Precisión:** `7` decimales (`1 token = 10_000_000 stroops`), estándar nativo de Stellar.
- **Tasa fija de demo:** `COP_PER_TEST_TOKEN=4000` (`4.000 COP = 1.0000000 USDC`).
- **Aritmética exacta:** Todas las conversiones en `lib/server/stellar/asset.js` usan `BigInt` en stroops, sin punto flotante IEEE-754.
- **Modos de redondeo:**
  - `HALF_UP` (por defecto): redondeo al stroop más cercano, empates hacia arriba (`remainder * 2n >= denominator`).
  - `CEIL`: redondeo hacia arriba (útil para garantizar cobertura mínima en fondeos).
  - `FLOOR`: redondeo hacia abajo (útil para reportes conservadores en COP).

| Monto COP | Tasa COP/token | Modo | Stroops | Token (7 decimales) |
| --- | --- | --- | --- | --- |
| `1,000,000` | `4000` | `HALF_UP` | `2500000000` | `250.0000000` |
| `10,000` | `4000` | `HALF_UP` | `25000000` | `2.5000000` |
| `1` | `3000` | `HALF_UP` | `3333` | `0.0003333` |
| `2` | `3000` | `HALF_UP` | `6667` | `0.0006667` |
| `1` | `3000` | `CEIL` | `3334` | `0.0003334` |

## 4. Verificación de posesión de wallet (`/api/v1/me/wallet`)

Cada vinculación de wallet exige demostrar posesión criptográfica de la dirección pública `G...` mediante un reto de un solo uso persistido en `wallet_challenges`:

1. **Solicitar reto:** `POST /api/v1/me/wallet` (o `PATCH /api/v1/me/wallet` con `{ "action": "challenge", "stellar_address": "G..." }`).
   - El backend emite un `nonce` aleatorio de 32 bytes, fija caducidad (`WALLET_CHALLENGE_TTL_SECONDS`, por defecto `300s`) y devuelve tanto:
     - `challenge_xdr`: transacción `ManageData` con secuencia `0` (estilo SEP-10, no ejecutable en cadena) firmable con `signTransaction` en Varial Wallet. *(Bug actual: `lib/server/stellar/wallet.js:86` pasa `new Account(stellarAddress, "0")`, lo que `TransactionBuilder` incrementa a secuencia `1`; corregir a `"-1"`.)*
     - `challenge_message`: mensaje canónico SEP-53 firmable con `signMessage`.
2. **Confirmar firma:** `PATCH /api/v1/me/wallet`
   - Con XDR firmado: `{ "challenge_id": "...", "stellar_address": "G...", "network_passphrase": "Test SDF Network ; September 2015", "signed_xdr": "..." }`
   - O con firma SEP-53: `{ "challenge_id": "...", "stellar_address": "G...", "network_passphrase": "Test SDF Network ; September 2015", "signature": "<base64 o hex de 64 bytes>" }`
   - Validaciones obligatorias:
     - `challenge_id` pertenece al usuario autenticado (`404` si es ajeno o inexistente).
     - Estado `pending` (`409` si ya fue usado o cancelado → bloquea replay).
     - Vigencia `now < expires_at` (`409` si caducó).
     - Red exacta `Test SDF Network ; September 2015` (`400` si viene otra red).
     - Firma Ed25519 válida del `stellar_address` del reto (`403` si es una firma ajena).
     - `signature_hash` único (`409` si se intenta reutilizar la misma firma).
3. **Cancelar firma:** `PATCH /api/v1/me/wallet` con `{ "challenge_id": "...", "status": "cancelled", "reason": "user_rejected" }`.
   - Marca el reto como `cancelled`, conserva intacto `users.stellar_address`, registra el evento en `audit_log` y rechaza cualquier intento posterior de confirmar ese mismo reto (`409`).

> En modo local (`RENOVA_DEMO=true`), `PATCH /api/v1/me/wallet` conserva compatibilidad con `{ "stellar_address": "G..." }` sin reto para ensayos locales. Con `RENOVA_DEMO=false`, el reto firmado es obligatorio.

## 5. Interfaz XDR y reconciliación por hash (`stellar_intents`)

Todas las operaciones on-chain de los issues `#6` (`renova_badge`), `#9` (escrows) y `#12` (donaciones, forward y liberaciones) comparten el contrato de `lib/server/stellar/reconcile.js`:

```mermaid
sequenceDiagram
  participant UI as Navegador + Varial Wallet
  participant API as Backend Renova
  participant DB as PostgreSQL (stellar_intents)
  participant RPC as Stellar Testnet (Soroban RPC / Horizon)

  UI->>API: 1. Solicita operación (ej. grant_badge / donate / release)
  API->>DB: Inserta intent (status=prepared, unsigned_xdr, expires_at)
  API-->>UI: { intent_id, unsigned_xdr, network_passphrase, signer_address }
  UI->>UI: Usuario firma o cancela en Varial Wallet
  alt Usuario cancela
    UI->>API: { intent_id, status: "cancelled" }
    API->>DB: status=cancelled + audit_log (sin efectos locales)
  else Usuario firma y envía a Testnet
    UI->>RPC: Envía XDR firmado y obtiene tx_hash
    UI->>API: { intent_id, status: "confirmed", tx_hash }
    API->>RPC: getTransaction(tx_hash) / Horizon fallback
    RPC-->>API: SUCCESS + ledger
    API->>DB: status=confirmed, tx_hash UNIQUE + efectos locales + audit_log
    API-->>UI: { intent_id, status: "confirmed", tx_hash, explorer_url }
  end
```

### Garantías de idempotencia y seguridad

- **Unicidad por hash:** `stellar_intents.tx_hash` es `UNIQUE`; un mismo hash no puede conciliar dos intenciones distintas (`409`).
- **Vinculación `expected_tx_hash` (pendiente crítico):** `reconcileSigningIntent` (`lib/server/stellar/reconcile.js:244-395`) debe persistir y validar `expected_tx_hash` (hash de `unsigned_xdr`) contra el `tx_hash` recibido para evitar que un hash ajeno confirmado en Testnet concilie la intención.
- **Transacciones cortas sin HTTP (pendiente crítico):** Las llamadas a Soroban RPC, Horizon y Trustless Work no deben ejecutarse dentro de transacciones `FOR UPDATE` (`lib/server/db.js`). Además, en `reconcile.js:348-366`, `status='failed'` y el `audit_log` se pierden por `ROLLBACK` cuando se lanza `409`; deben confirmarse antes de responder `409`.
- **Reintentos seguros:** Reenviar el mismo `(intent_id, tx_hash)` ya confirmado devuelve `{ status: "confirmed", idempotent: true }` sin duplicar efectos locales.
- **Cancelación limpia:** Si el usuario cancela en Varial Wallet, el estado pasa a `cancelled` sin mutar saldos, credenciales ni hitos.
- **Sin efectos prematuros:** Ninguna proyección local (credencial activa, escrow desplegado, aporte en `EscrowFunded`, hito `Released`) se aplica antes de confirmar `SUCCESS` en Stellar Testnet.

## 6. Credencial RENOVA en Soroban (`#6` · `contracts/renova_badge`)

El contrato Soroban en `contracts/renova_badge/src/lib.rs` expone:

- `init(admin: Address)`: inicializa una sola vez la cuenta administradora de la Fundación (`admin.require_auth()`).
- `grant_badge(org: Address)`: emite la credencial `Active` con firma del administrador (rechaza duplicados activos).
- `revoke_badge(org: Address)`: cambia el estado a `Revoked` conservando historial en cadena.
- `has_active_badge(org: Address) -> bool`: consulta de solo lectura utilizada en `GET /api/v1/orgs/:orgId/credential` y antes de cada `POST /api/v1/projects`.

### Compilación y despliegue en Stellar Testnet

```bash
cd contracts/renova_badge
cargo test
stellar contract build
stellar contract deploy \
  --wasm target/wasm32v1-none/release/renova_badge.wasm \
  --source <ADMIN_ALIAS> \
  --network testnet
# Guardar el C... devuelto en RENOVA_BADGE_CONTRACT_ID (.env.local)
stellar contract invoke \
  --id <RENOVA_BADGE_CONTRACT_ID> \
  --source <ADMIN_ALIAS> \
  --network testnet \
  -- init --admin <ADMIN_PUBLIC_KEY_G...>
```

Verificación rápida de lectura RPC (`has_active_badge`):

```bash
npm run stellar:badge -- <ORG_PUBLIC_KEY_G...>
```

### Flujo API (`POST /admin/orgs/:orgId/credential/grant|revoke`)

1. **Preparar XDR** (`{ "action": "prepare" }` o llamada estándar con `RENOVA_BADGE_CONTRACT_ID` configurado): valida 3/3 cursos `approved` (en `grant`), wallet vinculada de administrador y organización, deduplica intenciones `prepared` vigentes y devuelve `unsigned_xdr` + `intent_id` sin mutar `organizations.credential_status`.
2. **Conciliar** (`{ "intent_id": "...", "status": "confirmed", "tx_hash": "..." }` o `"status": "cancelled"`): verifica el hash en Testnet, revalida `has_active_badge` en Soroban RPC (falla cerrado con `503` si el RPC está caído) y actualiza la proyección local (`credential_status`, `credential_tx_hash`, `credential_contract_id`) de forma idempotente.

## 7. Escrows multi-hito, liquidez y cancelación (`#9` · Trustless Work)

- **`POST /api/v1/projects`**:
  - Exige COP enteros positivos, suma exacta de hitos igual a `goal_cop`, roles separados (`disputeResolver` distinto de `platformAddress`, `approver` y `releaseSigner`) y `engagementId` único igual al `id` de campaña.
  - Revalida `has_active_badge` en Soroban RPC antes de llamar a Trustless Work (`503` si el RPC falla, `403` si la credencial fue revocada).
  - Previene despliegues duplicados ante respuestas tardías mediante `idempotency_key` y deduplicación de `stellar_intents` pendientes.
  - La campaña queda en `escrow_status='pending'` (oculta en el directorio público) hasta conciliar el `tx_hash` de despliegue y verificar `engagementId` en Trustless Work.
- **`GET /api/v1/projects/:campaignId/escrow`**: devuelve proyección local, saldo puente pendiente (`ReceivedByFoundation`, fuera de `raised`), saldo en vivo de Trustless Work y estado de conciliación (`in_sync`).
- **`POST /api/v1/projects/:campaignId/escrow`**: permite que la organización prepare, firme y confirme el escrow de una campaña propia activa que aún carece de contrato. Conserva la campaña, sus hitos y los recibos existentes.
- **`POST /api/v1/projects/:campaignId/cancel`**:
  - Si no hay saldo bloqueado en escrow (`locked = 0`), cancela la campaña dejando traza de cualquier saldo pendiente en cuenta puente (`pending_foundation_refund`).
  - Si hay saldo bloqueado (`locked > 0`), calcula el plan exacto de reembolso en stroops (`DirectToOrg` → wallet del donante; `ViaFoundation` → `FOUNDATION_ADDRESS`) y orquesta las dos firmas no custodiales en Trustless Work: `dispute` (`approver`) y `resolve_refund` (`disputeResolver`).

## 8. Aportes, cuenta puente y liberaciones (`#12`)

- **`POST /api/v1/projects/:campaignId/donations`**:
  - Ambos canales de Testnet exigen un escrow confirmado antes de preparar la firma.
  - **`DirectToOrg`**: prepara `fund-escrow` en Trustless Work; tras confirmar `stellar_tx_hash` en Testnet registra `EscrowFunded` y suma a `raised`.
  - **`ViaFoundation`**: cifra identidad fiscal del donante (nunca en texto plano en `stellar_intents`), construye pago Stellar Testnet hacia `FOUNDATION_ADDRESS` y tras confirmar `stellar_tx_hash` registra `ReceivedByFoundation` (**excluido de `raised`** hasta confirmar `forward`).
- **`POST /api/v1/admin/donations/:receiptId/forward`**:
  - Exige autoridad de `FOUNDATION_ADDRESS`, prepara `fund-escrow` desde la cuenta puente, exige `funding_tx_hash` distinto de `stellar_tx_hash`, concilia de forma idempotente y bloquea cualquier intento de doble forward (`409`).
- **`POST /api/v1/projects/:campaignId/milestones/:milestoneId/evidence`**:
  - Reutiliza el filtro de privacidad, cifrado y cálculo `SHA-256(contenido + nonce)` del issue `#10` y envía **exclusivamente el hash SHA-256** a `change-milestone-status` en Trustless Work.
- **`POST /api/v1/admin/projects/:campaignId/milestones/:milestoneId/approve`**:
  - Exige XML validado (`valid`), liquidez local (`raised >= released + amount_cop`) y saldo en vivo en escrow antes de cada paso.
  - Aplica separación de autoridad: `Submitted → Approved` firmado por `APPROVER_ADDRESS` y `Approved → Released` firmado por `RELEASE_SIGNER_ADDRESS`, con reintento idempotente sin doble liberación.
- **`POST /api/v1/admin/projects/:campaignId/milestones/:milestoneId/reject`**: transiciona `Submitted → Rejected` con `reason_code` validado y registro en `audit_log`.
- **`POST /api/v1/projects/:campaignId/milestones/:milestoneId/dispute`**:
  - Escalado (`org`): `Rejected → Disputed` mediante `dispute-milestone`.
  - Resolución (`admin` con wallet `DISPUTE_RESOLVER_ADDRESS`): la decisión `Approved` se proyecta como `Released` al confirmar el pago. La decisión `Rejected` conserva el estado `Rejected`. Sigue pendiente registrar el reembolso a la fundación y reflejarlo en el saldo.

## 9. Pruebas reproducibles

```bash
npm test
npm run lint
npm run build
```
