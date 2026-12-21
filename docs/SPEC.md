# Renova · Bloque Solidario

Especificación funcional y técnica del MVP de QuillaBlocks y la Fundación Reciclando Sonrisas en Barranquilla.

Renova conecta donantes con proyectos comunitarios. La fundación capacita a las organizaciones, revisa sus soportes y autoriza los desembolsos por hitos. Cualquier visitante puede consultar el avance, los montos fondeados y liberados y las referencias públicas de Testnet cuando existen. La fundación conserva la documentación privada y la trazabilidad de sus decisiones.

## Alcance y modos de operación

| Modo | Comportamiento |
| --- | --- |
| Demo local | Con `RENOVA_DEMO=true` y sin contratos configurados, los recorridos usan PostgreSQL y fondos ficticios. Se pueden simular credenciales, campañas, aportes, traslados y liberaciones. Los aportes simulados quedan marcados y carecen de transacción en Testnet. |
| Stellar Testnet | Los flujos de integración usan Varial Wallet para firmar, Soroban para comprobar la credencial y Trustless Work para operar escrows por hitos. Requieren cuentas de prueba, un contrato de credencial inicializado y configuración de Trustless Work. Los atajos de demo se desactivan con `RENOVA_DEMO=false`. |

El alcance termina en Testnet. Mainnet, el cambio bancario real, el KYC automatizado y la expedición fiscal oficial quedan fuera del MVP. La disponibilidad de cada flujo depende de la configuración de los servicios que utiliza. [Guía de integración Stellar](STELLAR_INTEGRATION.md)

## Actores y pantallas

| Actor | Rutas | Qué puede hacer |
| --- | --- | --- |
| Visitante | `/`, `/projects`, `/projects/[campaignId]` | Ver cifras agregadas, explorar por categoría, consultar presupuesto, saldo, hitos y referencias públicas. Puede iniciar el acceso desde una campaña activa. |
| Visitante | `/organizations`, `/organizations/[orgId]` | Ver organizaciones con credencial emitida, su estado y proyectos publicados. Un perfil revocado sigue visible. |
| Visitante | `/login`, `/register` | Entrar con correo y contraseña o crear una cuenta `org` o `donor`. El acceso conserva la campaña elegida para el donante. |
| Organización | `/dashboard/org/profile`, `/dashboard/org/academy` | Ver el estado del RUT y de la Credencial RENOVA, vincular la wallet y marcar cada curso como terminado para recibir su certificado. |
| Organización | `/dashboard/org/projects`, `/dashboard/org/projects/[campaignId]` | Crear una campaña con credencial activa y gestionar sus hitos, evidencias, XML y disputas. |
| Donante | `/projects/[campaignId]?aportar=1` | Abrir el modal de aporte, elegir monto y canal. En Testnet, vincular la wallet, firmar con Varial y confirmar (`/dashboard/donor/donate/[campaignId]` redirige aquí). |
| Donante | `/dashboard/donor/donations`, `/dashboard/donor/donations/[receiptId]`, `/dashboard/donor/impact` | Consultar el historial, imprimir el comprobante, copiar hashes, abrir el certificado cuando está validado y seguir los hitos de sus proyectos apoyados. |
| Fundación | `/dashboard/admin/organizations`, `/dashboard/admin/milestones` | Revisar cursos y credenciales, consultar evidencias, revisar XML y aprobar, liberar o rechazar hitos. |
| Fundación | `/dashboard/admin/treasury`, `/dashboard/admin/audit` | Filtrar aportes por canal y estado, efectuar traslados, consultar liquidez, cancelar campañas y abrir la auditoría y el informe privado. |

Las rutas `/dashboard/[role]` redirigen a la primera sección del rol correspondiente. El servidor exige una sesión y verifica el rol de la ruta y la titularidad de los recursos privados. El alta de administradores se hace por CLI. [Navegación por rol](../lib/navigation.js) · [Entrada del panel](<../app/(portal)/dashboard/[role]/[[...section]]/page.jsx>)

## Reglas del producto

### Academia y Credencial RENOVA

- El registro de una organización crea su perfil y tres módulos `pending`. Las claves son `marketing` (Marketing digital), `proyectos` (Formulación de proyectos) y `contabilidad` (Contabilidad).
- El titular marca un curso como terminado. Renova genera un certificado con folio único, el módulo pasa a `completed` y el certificado queda en revisión. La fundación acepta y lo lleva a `approved`, o rechaza y lo deja en `rejected`. Un rechazo permite terminar el curso otra vez y emitir un folio nuevo. Cada transición válida se registra en auditoría dentro de la misma transacción.
- La credencial pasa de `None` o `Revoked` a `Active` con los tres certificados aceptados. La emisión sigue siendo una acción aparte. Revocarla bloquea campañas nuevas y conserva el historial.
- En Testnet, la fundación firma la emisión o revocación en `renova_badge`. La API consulta `has_active_badge` y reconcilia el estado local. Antes de crear un escrow se exige una credencial local activa y se vuelve a verificar en Soroban. Una credencial inactiva o una consulta fallida detiene la creación.

[Servicios de organizaciones](../lib/server/projects.js) · [Integración de credenciales](../lib/server/stellar/badge.js) · [Contrato Soroban](../contracts/renova_badge/src/lib.rs)

### Campañas, escrows y saldos

- La organización envía `title`, `category`, `public_summary`, `goal_cop`, entre 1 y 20 `milestones` con `title` y `amount_cop`, y opcionalmente `description`. Los montos de entrada son COP enteros positivos, de hasta 2.000.000.000 por campo. La suma de los hitos debe coincidir con la meta.
- El diseño objetivo exige separar las cuentas firmantes (`APPROVER_ADDRESS`, `RELEASE_SIGNER_ADDRESS`, `DISPUTE_RESOLVER_ADDRESS`). *Pendiente actual:* `users` almacena un único `stellar_address` y `settleSigned` (`app/(portal)/dashboard/campaigns.jsx`) encadena `next_phase` en una sola sesión; además, `executeCancelCampaignEscrow` debe verificar `user.stellar_address` contra cada rol.
- El despliegue de Testnet deja el escrow `pending` hasta conciliar el hash y verificar el escrow correspondiente. El directorio y el detalle público ocultan las campañas pendientes. El listado también omite las canceladas, que siguen consultables por su URL de detalle.
- `raised` suma los recibos `EscrowFunded`. `released` suma el presupuesto de los hitos `Released`. El saldo local es `raised - released`. El endpoint de escrow devuelve aparte los aportes pendientes en fundación y, cuando hay integración, informa el saldo de Trustless Work y la diferencia con PostgreSQL.
- La fundación puede cancelar una campaña activa. La demo admite campañas sin aportes. En Testnet, si queda saldo bloqueado, el flujo prepara una disputa de campaña y una resolución de reembolso. El plan asigna aportes directos a la wallet del donante y aportes canalizados a la cuenta puente. Los aportes que siguen en el puente se registran como pendientes de devolución.

[Esquema y vista de saldos](../db/migrations/001_initial_schema.sql) · [Despliegue, liquidez y cancelación](../lib/server/stellar/escrow.js)

### Donaciones, tesorería y certificados

| Canal | Estado al confirmar el aporte | Cuándo suma al recaudo | Referencia del QR |
| --- | --- | --- | --- |
| `DirectToOrg` | `EscrowFunded` | Al confirmar el fondeo directo del escrow | `stellar_tx_hash` |
| `ViaFoundation` | `ReceivedByFoundation` | Al confirmar el traslado de tesorería y pasar a `EscrowFunded` | `funding_tx_hash`, cuando se confirma el traslado |

- Cada aporte exige una campaña activa y un monto que quepa en la meta restante. Para ese límite se consideran todos los recibos de la campaña, incluidos los pendientes en la fundación. En Testnet se exige vincular una wallet antes de preparar el aporte.
- El canal puente requiere `donor_legal_name` y `donor_id_doc`, que se guardan cifrados. En Testnet la recepción y el traslado tienen hashes distintos. El traslado se concilia una sola vez.
- Solo el titular y la fundación consultan el recibo y el documento imprimible. La fundación registra la validación fiscal manual de `ViaFoundation` por API. Se guarda el resultado, la fecha y el evento de auditoría.
- La vista del recibo muestra el estado del aporte, los hashes copiables y el QR cuando corresponde. Permite imprimir el comprobante y muestra el estado de validación del certificado fiscal. El documento de la API muestra un comprobante o, cuando el aporte es elegible y está validado, un certificado de donación. Los documentos simulados llevan la leyenda «Sin validez fiscal». El QR dirige a Stellar Expert Testnet y se advierte que compartirlo revela wallet, monto y hora.
- El panel de impacto consulta al abrirse los proyectos apoyados y sus hitos. Separa los aportes propios fondeados en escrow de los pendientes en la cuenta puente. El informe privado toma saldos, hitos, estado de XML, aportes y auditoría de una sola instantánea de PostgreSQL. Incluye hasta 40 eventos recientes y totales de conciliación. El informe público muestra cifras por proyecto.

[Servicios de donaciones](../lib/server/donations.js) · [Conciliación de aportes](../lib/server/stellar/donations-reconcile.js) · [Documentos e informes](../lib/server/extras.js)

### Hitos, soportes y disputas

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Submitted: Entregar soporte
    Submitted --> Approved: Aprobar
    Approved --> Released: Liberar
    Submitted --> Rejected: Rechazar
    Rejected --> Submitted: Corregir y reenviar
    Rejected --> Disputed: Escalar
    Disputed --> Approved: Resolución del árbitro
    Disputed --> Rejected: Resolución del árbitro
```

- El titular envía texto o una imagen JPEG, PNG o WebP en base64 y declara `privacy_checked: true`. El servidor valida tamaño y formato y hace un filtro básico de datos personales en texto. La revisión de rostros y datos visibles en imágenes depende de la declaración de quien entrega. La evidencia se versiona, se cifra y se calcula `SHA-256(contenido + nonce)`. En Testnet se envía la huella a Trustless Work.
- La cotización o factura usa un XML propio con tipo `quote` o `invoice`, NIT, ítems, subtotal, total, campaña e hito. El servidor comprueba la suma, los identificadores y el presupuesto, rechaza declaraciones de entidades y guarda el XML cifrado. El titular y la fundación pueden consultar la última versión. La fundación puede marcarla `valid` o `rejected` cuando está `pending`.
- Para aprobar y liberar se exige que el último XML esté `valid` y que `raised ≥ released + amount_cop`. Testnet también comprueba liquidez en el escrow y usa una firma para aprobar y otra para liberar. La demo aplica ambos cambios en una transacción.
- La fundación rechaza un hito `Submitted` con `reason_code` y actualiza el estado local. La organización puede corregirlo o escalarlo. En la demo la disputa queda en `Disputed`. La resolución en Testnet exige un administrador con la wallet del árbitro configurado y se concilia como `Approved` o `Rejected`.

[Servicios de hitos](../lib/server/milestones.js) · [Validación de soportes](../lib/server/support.js) · [Conciliación de hitos](../lib/server/stellar/milestones-reconcile.js)

## Arquitectura

| Área | Implementación |
| --- | --- |
| Aplicación | Next.js 16.5.3 con App Router, React 19.3.1, JavaScript/JSX y TypeScript. `next.config.ts` habilita Cache Components y prefetch parcial. |
| Portal | `app/(portal)/` contiene las vistas públicas y por rol. Los componentes de servidor consultan servicios compartidos. Los formularios del navegador envían mutaciones al mismo origen. |
| API y dominio | `app/api/v1/` define los Route Handlers. `lib/server/` concentra autenticación, reglas de negocio, transacciones, validación Zod y auditoría. |
| Datos | PostgreSQL con `pg`. `db/migrations/` versiona el esquema. `db/setup.mjs` aplica el esquema y puede cargar la demo. |
| Integraciones | `lib/server/stellar/` conecta el SDK de Stellar, Horizon, Soroban RPC y Trustless Work. En el navegador, Varial firma las transacciones preparadas. `contracts/renova_badge/` contiene el contrato de credencial en Rust. |
| Diseño | `quilla-design/` reúne el tema, los componentes, modales, animaciones, gestos y accesibilidad de interacción. El portal importa por `@quilla-design/` y usa Tailwind CSS 4 y los estilos del tema. *(Nota: las rutas `app/docs/*` fueron eliminadas en el merge; actualizar o quitar `.dev.js` de `next.config.ts`.)* |

Una operación firmada prepara una intención con `intent_id`, `unsigned_xdr`, `network_passphrase`, `signer_address` y vencimiento. El navegador firma y envía la transacción. Luego devuelve a la misma operación el `intent_id`, `status: "confirmed"` y `tx_hash`, o registra `status: "cancelled"` si se cancela la firma. La confirmación consulta Testnet y aplica los cambios locales al conciliar. Si la transacción sigue pendiente, la API puede devolver `submitted`. Repetir una confirmación ya conciliada con el mismo hash es idempotente. Algunas operaciones devuelven `next_phase` para la siguiente firma.

Los montos on-chain usan un activo de prueba configurable, por defecto USDC Testnet con 7 decimales y una tasa fija de 4.000 COP por token. Las conversiones usan `BigInt` en stroops. Renova opera sin custodiar claves privadas de wallet.

[Configuración de Next.js](../next.config.ts) · [Quilla Design](../quilla-design/README.md) · [Contrato XDR e integración](STELLAR_INTEGRATION.md)

## Persistencia, acceso y privacidad

| Entidades | Qué guardan |
| --- | --- |
| `users`, `organizations`, `module_progress` | Cuenta, rol, wallet pública única, perfil, credencial, avance único por módulo y folio del certificado. |
| `campaigns`, `milestones`, `project_balances` | Plan, estados, identificadores de escrow, hashes de transacción y saldos calculados. |
| `evidence_files`, `invoice_xml` | Versiones cifradas de soportes, huellas y estado de revisión. |
| `donation_receipts` | Titular, campaña, canal, importe, estado, hashes, identidad fiscal cifrada y validación. |
| `wallet_challenges`, `stellar_intents` | Retos de vinculación de un solo uso e intenciones para firma y conciliación. |
| `audit_log`, `auth_rate_limits`, `schema_migrations` | Eventos internos, contadores de acceso y registro de migraciones por checksum. |

Las migraciones `001` a `009` cubren esquema inicial, límites de autenticación, wallet e intenciones, credencial e historial de escrows, integridad de soportes, conciliación de hitos, validación fiscal, saldos de escrow confirmados y certificados de curso. El instalador serializa las ejecuciones simultáneas con un bloqueo PostgreSQL.

- La cookie `renova` contiene un JWT de ocho horas. Usa `HttpOnly`, `SameSite=Lax` y `Secure` en producción. El servidor contrasta el usuario y rol del token con PostgreSQL. Las contraseñas se guardan con bcrypt.
- El acceso admite cinco intentos por correo y 60 por origen cada 15 minutos. El registro admite 30 por origen en esa ventana. `AUTH_TRUSTED_IP_HEADER` permite distinguir orígenes detrás de un proxy que controle dicho encabezado.
- Los catálogos públicos seleccionan campos publicados y excluyen recibos, identidades, archivos y XML. `GET /api/v1/orgs/:orgId/credential` devuelve únicamente `wallet_linked` (booleano) sin exponer la dirección Stellar pública (`lib/server/stellar/badge.js`).
- Una solicitud administrativa autorizada emite un enlace de evidencia firmado por diez minutos. *Requerimiento objetivo / corrección pendiente:* `GET /api/v1/admin/evidence/:token` debe exigir sesión `admin` además del token vigente (`endpoint(["admin"], downloadEvidence)`), y `lib/server/signed-url.js` debe derivar subclaves distintas (HKDF/HMAC) en lugar de reutilizar `PRIVATE_DATA_KEY`. La auditoría se consulta con rol `admin`.

[Migraciones](../db/migrations/) · [Guía de base de datos y sesión](DB-SESSION.md)

## Contrato de la API

Todas las rutas de la tabla tienen prefijo `/api/v1`. Los identificadores con sufijo `Id` son UUID. Las mutaciones usan JSON cuando envían un cuerpo. Las respuestas JSON y los informes imprimibles usan `Cache-Control: private, no-store`.

| Método | Ruta | Acceso | Resultado o datos de entrada |
| --- | --- | --- | --- |
| GET | `/public/projects` | Público | Campañas publicadas y saldos. |
| GET | `/public/projects/:campaignId` | Público | Campaña, hitos, huellas de soporte y referencias de transacción. |
| GET | `/public/organizations` | Público | Organizaciones con credencial emitida y conteo de proyectos. |
| GET | `/public/organizations/:orgId` | Público | Perfil y estado local de la credencial. |
| GET | `/public/reports/impact.pdf` | Público | Informe HTML imprimible por campaña. |
| POST | `/auth/register` | Público | `email`, `password`, `role` y `name` para organización. Crea sesión. |
| POST | `/auth/login` | Público | `email` y `password`. Devuelve identificador y rol con cookie de sesión. |
| POST | `/auth/logout` | Público | Borra la cookie. |
| GET | `/me` | Sesión | Perfil, rol, wallet y datos de organización cuando aplica. |
| POST, PATCH | `/me/wallet` | Sesión | Crear reto, confirmar firma XDR o SEP-53, o cancelar. `PATCH` admite vinculación directa en demo. |
| GET | `/orgs/:orgId/modules` | Titular o admin | Estado, folio y fechas de los tres certificados. |
| POST | `/orgs/:orgId/modules/:moduleKey/complete` | Titular | Marca el curso terminado y genera el certificado. |
| PATCH | `/admin/orgs/:orgId/modules/:moduleKey/approve` | Admin | Acepta un certificado en revisión. |
| PATCH | `/admin/orgs/:orgId/modules/:moduleKey/reject` | Admin | Rechaza un certificado en revisión. Admite `reason` opcional. |
| GET | `/orgs/:orgId/credential` | Público | Estado local y verificación Soroban cuando está configurada. |
| POST | `/admin/orgs/:orgId/credential/grant` | Admin | Emite la credencial o prepara y concilia la firma. |
| POST | `/admin/orgs/:orgId/credential/revoke` | Admin | Revoca la credencial o prepara y concilia la firma. |
| POST | `/projects` | Organización | Valida el plan y crea o despliega el escrow. Admite `idempotency_key`. |
| GET | `/orgs/:orgId/projects` | Titular o admin | Campañas y saldos de la organización. |
| GET | `/projects/:campaignId/escrow` | Público | Estado, hitos, liquidez, saldo puente y conciliación cuando aplica. |
| POST | `/projects/:campaignId/escrow` | Organización | Prepara, firma y confirma el despliegue del escrow para una campaña propia activa sin contrato. |
| POST | `/projects/:campaignId/cancel` | Admin | Cancela o prepara el flujo de reembolso por fases. |
| POST | `/projects/:campaignId/milestones/:milestoneId/evidence` | Titular | Recibe `privacy_checked` y `text` o `file` con `mime_type` y `data`. |
| GET | `/admin/projects/:campaignId/milestones/:milestoneId/evidence` | Admin | Metadatos de la última evidencia y URL de descarga firmada. |
| GET | `/admin/evidence/:token` | Token firmado vigente | Evidencia descifrada en JSON como texto o imagen base64. |
| POST | `/projects/:campaignId/milestones/:milestoneId/invoice-xml` | Titular, demo habilitada | Genera con `mode: "generate"` o recibe `xml` con `mode: "upload"`. |
| GET | `/projects/:campaignId/milestones/:milestoneId/invoice-xml` | Titular o admin | Último XML privado y su estado de revisión. |
| PATCH | `/admin/projects/:campaignId/milestones/:milestoneId/invoice-xml` | Admin, demo habilitada | Revisa la última versión mediante `id` y `validation_status`. |
| POST | `/admin/projects/:campaignId/milestones/:milestoneId/approve` | Admin | Aprueba o libera por fases según el estado del hito. |
| POST | `/admin/projects/:campaignId/milestones/:milestoneId/reject` | Admin | Rechaza con `reason_code`. |
| POST | `/projects/:campaignId/milestones/:milestoneId/dispute` | Titular o admin árbitro | El titular escala. El árbitro usa `action: "resolve"` y `resolution`. |
| POST | `/projects/:campaignId/donations` | Donante | Recibe `amount_cop`, `donation_channel` e identidad para el canal puente. |
| GET | `/donations` | Donante o admin | Recibos propios o globales. Filtros `receipt_status`, `donation_channel` y `tax_validated`. |
| POST | `/admin/donations/:receiptId/forward` | Admin | Traslada un aporte del puente a su escrow. En Testnet firma la cuenta puente. |
| PATCH | `/admin/donations/:receiptId/tax` | Admin | Registra la validación manual de un aporte elegible con identidad. |
| GET | `/donations/:receiptId` | Titular o admin | Recibo, referencias de transacción, QR e identidad fiscal cuando aplica. |
| GET | `/donations/:receiptId/certificate` | Titular o admin | Comprobante o certificado HTML imprimible. |
| GET | `/admin/audit-logs` | Admin | Eventos con actor, entidad, acción, fecha y metadatos. |
| GET | `/admin/reports/private.pdf` | Admin | Informe HTML imprimible de ejecución y conciliación. |

Los errores JSON incluyen `message` y `code`. El contrato usa `400` para entradas inválidas, `401` para falta de sesión o credenciales incorrectas, `403` para rol u origen denegado, `404` para recursos ausentes o fuera de titularidad, `409` para conflictos y `503` para servicios indisponibles. `429` devuelve `Retry-After`. El código normal de éxito JSON es `200`. Los informes con sufijo `.pdf` se guardan como PDF desde la opción Imprimir del navegador.

[Manejador común](../lib/server/api.js) · [Códigos de acceso](DB-SESSION.md#contrato-de-errores)

## Operación y pruebas

Para levantar la demo se necesita Node.js 22.9 o superior, npm y una base PostgreSQL dedicada. Configura `DATABASE_URL`, `JWT_SECRET` (al menos 32 caracteres), `PRIVATE_DATA_KEY` (64 caracteres hexadecimales) y `DEMO_PASSWORD` en `.env.local`. Usa valores distintos para la sesión y los datos privados. Conserva la clave de datos para volver a leer la evidencia, los XML y la identidad cifrados.

```bash
npm ci
cp .env.example .env.local
# Configura .env.local y deja RENOVA_DEMO=true para la demo ficticia.
npm run db:seed
npm run dev
```

`db:seed` aplica las migraciones y carga tres campañas de ejemplo en la demo local sin integración con Stellar. Las cuentas `org@renova.test`, `donor@renova.test` y `admin@renova.test` usan la contraseña de la demo. `db:setup` aplica solo migraciones. `db:admin` da de alta un administrador leyendo la contraseña por entrada estándar. La app abre en `http://localhost:3000`.

| Verificación | Cobertura y requisitos |
| --- | --- |
| `npm test` | Pruebas del SDK, wallet, credencial, escrows y conciliación con dobles de PostgreSQL y servicios externos. |
| `npm run test:issue-1` y `npm run test:issue-5` | Sesión, límites, aislamiento y academia. Requieren PostgreSQL y servidor local con datos ficticios. |
| `npm run test:issue-10` y `npm run test:issue-14` | Evidencia, XML, titularidad, QR, comprobantes e informes. Requieren la misma infraestructura local. |
| `npm run stellar:verify` y `npm run stellar:badge -- <ORG_PUBLIC_KEY>` | Comprueban configuración, conectividad y lectura de credencial con cuentas y servicios de Testnet. |
| `cargo test --manifest-path contracts/renova_badge/Cargo.toml` | Pruebas del contrato Soroban. Requiere Rust y las dependencias del contrato. |
| `npm run lint`, `npm run build` y `npm start` | Validación estática, compilación y arranque de la compilación. |

Para revisar la interfaz, el criterio original usa pantallas de 360 y 1280 px, tema claro y oscuro, foco por teclado, etiquetas legibles y estados de carga y error. `npm run theme` regenera la paleta cuando se modifica su semilla de color.

[Variables de ejemplo](../.env.example) · [Guía de demo](../README.md#ejecutar-la-demo) · [Pruebas HTTP](DB-SESSION.md#verificación-del-issue-1) · [Despliegue en Testnet](STELLAR_INTEGRATION.md#6-credencial-renova-en-soroban-6--contractsrenova_badge)

## Límites de la implementación actual

- **Deadlock de `invoice-xml` en Testnet:** `POST /projects/:campaignId/milestones/:milestoneId/invoice-xml` y `PATCH /admin/projects/:campaignId/milestones/:milestoneId/invoice-xml` siguen pasando `simulated = true` (`503` cuando `RENOVA_DEMO=false`), lo que bloquea aprobar/liberar hitos en Testnet. **Corrección requerida:** quitar `simulated = true` de ambas rutas.
- **Aviso de privacidad QR contradictorio:** `docs/SPEC.md` (y `test/issue-14.test.mjs:293`) exigen advertir que *«Compartir el QR expone la wallet, el monto y la hora»*, pero `lib/server/extras.js:384` y `app/(portal)/dashboard/receipt-dialog.jsx:196` dicen que no incluyen llaves públicas.
- **Manejo incompleto de `status: "submitted"`:** `settleSigned` solo hace polling para `escrow_deploy`; en `milestone_approve`/`release`, `donation_forward`, `escrow_cancel` y `credential`, la UI muestra éxito prematuro si la tx aún no confirma.
- **Límites operativos/de seguridad pendientes:** verificación CSRF detrás de proxy TLS (`lib/server/api.js:28-35`), bucket global `"shared"` en rate-limit sin `AUTH_TRUSTED_IP_HEADER` (`lib/server/auth-rate-limit.js:36`), deduplicación de intents Fase 1 sin `actor_id`, y retención de metadatos EXIF/GPS en imágenes subidas (`lib/server/milestones.js:96-127`).
- El panel de tesorería muestra la identidad del canal puente, mientras que la validación fiscal está disponible por API. La resolución de disputas del árbitro también se expone por API. El rechazo de un hito registra una decisión local.
- El perfil de organización muestra el estado de RUT. El repositorio no incluye un flujo de verificación de RUT ni detección automática de rostros en las imágenes.
- El impacto del donante se calcula al cargar la vista desde los saldos locales. La lectura de liquidez en vivo está en el endpoint de escrow.

## Plan de entrega original

Los responsables y dependencias corresponden al plan del equipo. La tabla conserva los enlaces para consultar el historial de cada entrega.

| Issue | Responsable | Entrega | Depende de |
| --- | --- | --- | --- |
| [01](https://github.com/SearchGabx/Renova-Quilla/issues/1) | @danelmott | Migraciones, demo y sesión | Inicio |
| [02](https://github.com/SearchGabx/Renova-Quilla/issues/2) | @jugotoptea-a11y | Testnet, Varial y roles de firma | Inicio |
| [03](https://github.com/SearchGabx/Renova-Quilla/issues/3) | @SearchGabx | Navegación pública, registro y acceso | Inicio |
| [04](https://github.com/SearchGabx/Renova-Quilla/issues/4) | @turriago | Navegación de organización y fundación | Inicio |
| [05](https://github.com/SearchGabx/Renova-Quilla/issues/5) | @danelmott | Auditoría de cursos y permisos | 01 |
| [06](https://github.com/SearchGabx/Renova-Quilla/issues/6) | @jugotoptea-a11y | Contrato de credencial Soroban | 01, 02 |
| [07](https://github.com/SearchGabx/Renova-Quilla/issues/7) | @turriago | Academia, perfil y revisión de credenciales | 04, 05, 06 |
| [08](https://github.com/SearchGabx/Renova-Quilla/issues/8) | @SearchGabx | Directorios públicos y trazabilidad | 03, 06 |
| [09](https://github.com/SearchGabx/Renova-Quilla/issues/9) | @jugotoptea-a11y | Escrows por hitos y liquidez | 06 |
| [10](https://github.com/SearchGabx/Renova-Quilla/issues/10) | @danelmott | Privacidad de soportes y XML | 05 |
| [11](https://github.com/SearchGabx/Renova-Quilla/issues/11) | @turriago | Creación de campañas y gestión de hitos | 07, 09, 10 |
| [12](https://github.com/SearchGabx/Renova-Quilla/issues/12) | @jugotoptea-a11y | Conciliación de aportes, traslados y liberaciones | 09, 10 |
| [13](https://github.com/SearchGabx/Renova-Quilla/issues/13) | @SearchGabx | Firma de aportes en ambos canales | 08, 12 |
| [14](https://github.com/SearchGabx/Renova-Quilla/issues/14) | @danelmott | Tesorería, comprobantes e informes privados | 10, 12 |
| [15](https://github.com/SearchGabx/Renova-Quilla/issues/15) | @SearchGabx | Historial del donante, QR e impacto | 13, 14 |
| [16](https://github.com/SearchGabx/Renova-Quilla/issues/16) | @turriago | Revisión, tesorería y auditoría en el panel | 11, 14 |
