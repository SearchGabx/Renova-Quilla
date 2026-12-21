# PRD · Renova · Bloque Solidario

Documento de requerimientos de producto, casos de uso y alcance para **Renova · Bloque Solidario** (QuillaBlocks × Fundación Reciclando Sonrisas, Barranquilla).  
Relacionado con: [SDD.md](./SDD.md) (arquitectura y diseño técnico), [ROADMAP.md](./ROADMAP.md) (fases) y [SPEC.md](./SPEC.md) (endpoints y secuencia de los 16 issues).

## 1. Problema y propósito

Las organizaciones comunitarias necesitan financiamiento transparente para proyectos locales, pero los donantes desconfían del uso final de los fondos y requieren trazabilidad sin exponer datos personales ni fotos de menores. Fundación Reciclando Sonrisas necesita capacitar y acreditar a las organizaciones, validar soportes privados y controlar cada desembolso por hitos.

**Objetivo:** Permitir que un donante elija un proyecto comunitario, fondee un escrow multi-hito (directo o vía la Fundación para fines fiscales) y que cualquier visitante verifique cuánto llegó al proyecto y cuánto se liberó sin acceder jamás a documentación privada ni PII.

## 2. Actores y roles

| Actor | Rol de sistema | Qué puede hacer |
| :--- | :--- | :--- |
| **Visitante público** | Sin sesión | Ver portada con métricas agregadas, directorios de proyectos y organizaciones acreditadas, detalle público con hashes `SHA-256` y enlaces a Stellar Expert Testnet, e informe público de impacto sin PII. |
| **Organización comunitaria** | `org` | Registrarse, vincular wallet Stellar Testnet con Varial Wallet, completar los 3 módulos de Academia Renova, crear proyectos/campañas multi-hito (solo con Credencial RENOVA activa), subir evidencias privadas y XML de cotizaciones/facturas, y escalar disputas ante rechazos. |
| **Donante** | `donor` | Registrarse, vincular wallet, aportar a proyectos vía `DirectToOrg` o `ViaFoundation` (con formulario fiscal), consultar historial, comprobante con QR a Testnet, certificado fiscal (cuando aplica) y seguimiento de hitos liberados. |
| **Fundación Reciclando Sonrisas** | `admin` | Provisionada fuera del registro público (`db:admin`). Aprueba módulos de academia, emite/revoca la Credencial RENOVA (`renova_badge`), revisa evidencia privada (bajo sesión autenticada) y XML, aprueba/libera o rechaza hitos, traslada aportes puente (`ViaFoundation`), cancela campañas con reembolso, valida elegibilidad fiscal y consulta auditoría e informes privados. |

## 3. Casos de uso principales

1. **Acreditación comunitaria (Academia → Credencial RENOVA):**
   - La organización marca como terminado cada módulo de Academia Renova (`marketing`, `proyectos`, `contabilidad`). Renova genera un certificado por curso; la fundación lo acepta o lo rechaza. Cada módulo pasa de `pending → completed → approved`, y un rechazo vuelve a `completed` al reenviar.
   - Solo con `3/3` aprobados el administrador firma `grant_badge` en el contrato `renova_badge` (Soroban Testnet). La revocación (`revoke_badge`) bloquea campañas nuevas y conserva historial.
2. **Despliegue de campaña multi-hito (con ficha de propuesta):**
   - Exige meta en COP enteros positivos y suma exacta de `1..20` hitos igual a la meta.
   - Incluye una ficha corta y estructurada *(pendiente de implementación en Fase 3, ver [ROADMAP.md](./ROADMAP.md))* que explica el *porqué* de la solicitud sin exponer datos personales: **problema** (resumen breve), **perfil beneficiario**, **cantidad estimada** y **barrio o municipio**.
   - Antes de crear el escrow en Trustless Work, el backend revalida `has_active_badge` en Soroban RPC; si falla el RPC o la credencial no está activa, se bloquea la creación (*fail-closed*).
   - Los roles on-chain se configuran con separación explícita: organización como `serviceProvider`/`receiver`, cuentas configurables para `APPROVER_ADDRESS` y `RELEASE_SIGNER_ADDRESS`, cuenta puente `FOUNDATION_ADDRESS`, `PLATFORM_ADDRESS` y árbitro independiente `DISPUTE_RESOLVER_ADDRESS`.
3. **Aportes en dos canales (`DirectToOrg` vs `ViaFoundation`):**
   - `DirectToOrg` fondea el escrow directamente (`EscrowFunded`) y suma de inmediato a `raised`.
   - `ViaFoundation` envía primero a la cuenta puente de la Fundación (`ReceivedByFoundation`, **excluido de `raised`**) y solo suma a `raised` cuando tesorería ejecuta `forward` y confirma el segundo hash (`funding_tx_hash`, distinto del hash de recepción).
4. **Ejecución por hitos, privacidad y arbitraje:**
   - Máquina de estados: `Pending → Submitted → Approved → Released`, o `Submitted → Rejected` (con `reason_code`), desde donde la organización corrige y reenvía o escala a `Disputed`.
   - Soportes (texto o imagen `JPEG`/`PNG`/`WebP` ≤ 2 MB) se filtran contra PII, se cifran en PostgreSQL y se hashean con `SHA-256(contenido + nonce privado)`. **Solo el hash sale a la cadena.** La descarga de evidencias descifradas está restringida a sesiones `admin` autenticadas.
   - Toda liberación exige XML validado (`valid`) y liquidez verificada (`raised ≥ released + amount_cop`), tanto en modo demo como en Testnet. Solo el árbitro (`DISPUTE_RESOLVER_ADDRESS`) resuelve disputas a `Approved` (que libera fondos y deja el hito en `Released`) o `Rejected`.
   - La cancelación con reembolso opera a nivel de campaña, dando trazabilidad tanto al saldo bloqueado en escrow como al saldo pendiente en cuenta puente.
5. **Trazabilidad pública y certificados:**
   - QR de `DirectToOrg` apunta a `stellar_tx_hash`; QR de `ViaFoundation` espera `funding_tx_hash` y advierte que compartir el QR expone wallet, monto y hora.
   - La Credencial RENOVA (organización) y el Certificado de Donación (donante `ViaFoundation` tras revisión fiscal manual) son documentos distintos.

## 4. Alcance

### Incluido en el MVP
- Aplicación web responsiva (`360 px` y `1280 px`, modo claro/oscuro con Quilla Design).
- Autenticación correo + contraseña (`bcryptjs`) en PostgreSQL con JWT en cookie `HttpOnly` y control de roles en servidor.
- Operación dual bajo las mismas reglas de negocio: modo demo local (`RENOVA_DEMO=true`, marcado explícitamente como simulación) y modo integrado sobre Stellar Testnet (`RENOVA_DEMO=false`) con Varial Wallet no custodial, contrato Soroban `renova_badge` y Trustless Work Testnet.
- Reportes imprimibles HTML/PDF (público sin PII y privado contable).

### Excluido explícitamente del MVP
- Operación en Stellar Mainnet.
- Conversión bancaria real / on-ramp y off-ramp fiat COP.
- Verificación KYC/AML automatizada con terceros.
- Custodia de claves secretas Ed25519 (`S...`) o frases semilla en servidor.
