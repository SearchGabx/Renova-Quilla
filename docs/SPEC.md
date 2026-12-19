# RENOVA · Bloque Solidario

Barranquilla · QuillaBlocks × Reciclando Sonrisas · 19 de diciembre de 2026

El donante elige un proyecto comunitario. Reciclando Sonrisas capacita a las organizaciones y revisa cada desembolso. El visitante puede comprobar cuánto llegó al proyecto y cuánto se liberó sin acceder a la documentación privada.

## Primera iteración

Next.js App Router sirve las vistas y los Route Handlers de /api/v1. PostgreSQL guarda cuentas, cursos, campañas, hitos, recibos, soportes y auditoría. Las páginas leen los mismos servicios de servidor que la API. El navegador envía mutaciones al mismo origen. JWT en cookie HttpOnly, contraseñas con bcrypt y rol verificado en servidor. Registro abierto a org y donor. El administrador se provisiona fuera del registro. El acceso es inmediato, sin enlace por correo.

La demo local permite ensayar los cambios de estado sin wallet ni fondos, con datos ficticios. La emisión local y el fondeo simulado quedan identificados como tales. Las firmas, contratos, conciliación de Testnet y certificados fiscales corresponden a los issues de integración. Se excluyen mainnet, cambio bancario real y KYC automatizado.

## Maquetado y propiedad

| Responsable | Área y composición inicial | Componentes de Quilla Design |
| --- | --- | --- |
| Gabriel · @SearchGabx | Portada con impacto agregado y proyectos. Directorios, detalle, acceso y panel del donante con monto, canal, historial y comprobante. | Text, Icon, Input, PasswordField, Button, FormError, Toast |
| Turriago · @turriago | Navegación por rol y vista de tareas. Organización con academia, perfil y proyectos. Fundación con entregas, hitos, tesorería y auditoría. | Navbar, Modal, Input, Select, Button, ThemeModal, Toast |
| Danel · @danelmott | PostgreSQL, sesiones, permisos, auditoría, validación privada y reportes. | Contratos de datos y errores para ambos paneles |
| Sebastián · @jugotoptea-a11y | Wallet, Soroban, Trustless Work, conciliación y reintentos. | Estados de firma y trazabilidad para los cuatro recorridos |

Usar el alias @quilla-design/ y el catálogo /docs en desarrollo. Mantener las clases de tipografía, superficie, color y espaciado del tema. Las acciones requieren etiqueta legible, foco por teclado, bloqueo mientras se envían y error recuperable. Comprobar anchos de 360 y 1280 px y los dos modos de color. En móvil, apilar paneles y permitir desplazamiento horizontal en menús largos.

## Secuencia de entrega

Cada fila corresponde a un issue del repositorio. El orden indica prioridad. Quienes tengan las dependencias resueltas pueden trabajar en paralelo. Cada entrega debe incluir prueba reproducible, revisión del contrato, lint y build.

| Orden | Responsable | Trabajo | Depende de |
| --- | --- | --- | --- |
| [01](https://github.com/SearchGabx/Renova-Quilla/issues/1) | @danelmott | Validar migración, datos de demo y contrato de sesión | Inicio |
| [02](https://github.com/SearchGabx/Renova-Quilla/issues/2) | @jugotoptea-a11y | Preparar Stellar Testnet, Varial y cuentas de firma | Inicio |
| [03](https://github.com/SearchGabx/Renova-Quilla/issues/3) | @SearchGabx | Afinar navegación pública, registro y acceso | Inicio |
| [04](https://github.com/SearchGabx/Renova-Quilla/issues/4) | @turriago | Consolidar navegación de organización y fundación | Inicio |
| [05](https://github.com/SearchGabx/Renova-Quilla/issues/5) | @danelmott | Cerrar la auditoría de cursos y permisos de revisión | 01 |
| [06](https://github.com/SearchGabx/Renova-Quilla/issues/6) | @jugotoptea-a11y | Implementar renova_badge y comprobar la credencial en Testnet | 01, 02 |
| [07](https://github.com/SearchGabx/Renova-Quilla/issues/7) | @turriago | Completar academia, perfil y revisión de credenciales | 04, 05, 06 |
| [08](https://github.com/SearchGabx/Renova-Quilla/issues/8) | @SearchGabx | Conectar directorios públicos y detalle de impacto | 03, 06 |
| [09](https://github.com/SearchGabx/Renova-Quilla/issues/9) | @jugotoptea-a11y | Desplegar escrows por hitos y consultar liquidez | 06 |
| [10](https://github.com/SearchGabx/Renova-Quilla/issues/10) | @danelmott | Proteger soportes y validar cotizaciones y facturas XML | 05 |
| [11](https://github.com/SearchGabx/Renova-Quilla/issues/11) | @turriago | Conectar creación de campaña y gestión de hitos | 07, 09, 10 |
| [12](https://github.com/SearchGabx/Renova-Quilla/issues/12) | @jugotoptea-a11y | Conciliar aportes, cuenta puente y liberaciones | 09, 10 |
| [13](https://github.com/SearchGabx/Renova-Quilla/issues/13) | @SearchGabx | Integrar firma de aportes en ambos canales | 08, 12 |
| [14](https://github.com/SearchGabx/Renova-Quilla/issues/14) | @danelmott | Cerrar tesorería, comprobantes y reportes privados | 10, 12 |
| [15](https://github.com/SearchGabx/Renova-Quilla/issues/15) | @SearchGabx | Completar historial, QR y seguimiento del donante | 13, 14 |
| [16](https://github.com/SearchGabx/Renova-Quilla/issues/16) | @turriago | Conectar revisión, tesorería y auditoría de la fundación | 11, 14 |

## Reglas de aceptación

1. La organización entrega marketing digital, formulación de proyectos y contabilidad. Cada módulo pasa de pending a completed y luego a approved por decisión de la fundación. Registrar actor interno, fecha, módulo y transición dentro de la misma transacción.
2. Emitir la credencial únicamente con tres aprobaciones. En Testnet, el administrador firma grant_badge o revoke_badge en renova_badge. Consultar has_active_badge antes de desplegar cada escrow. El fallo de la consulta bloquea la creación. La revocación bloquea proyectos nuevos y conserva historial.
3. Exigir COP enteros positivos y suma de hitos igual a la meta. El id de campaña identifica el engagementId. La organización es serviceProvider. El administrador aprueba y firma la liberación. Mantener configurables approver y releaseSigner aunque en la demo coincidan. Configurar disputeResolver y platformAddress por separado.
4. DirectToOrg fondea el escrow directamente. ViaFoundation pasa por la cuenta puente. Solo EscrowFunded suma al recaudo. El segundo hash confirma el traslado. Cada operación firmada requiere intención única, firma en Varial, verificación en Testnet y conciliación idempotente antes de aplicar efectos locales. Nunca persistir claves de firma.
5. Flujo del hito: Pending → Submitted → Approved → Released. También Submitted → Rejected con reason_code. Desde Rejected se admite corrección y nueva entrega o Disputed. Solo el árbitro resuelve a Approved o Rejected. Exigir raised ≥ released + amount_cop en cada liberación. Cancelación y reembolso operan sobre la campaña.
6. Guardar soportes cifrados en PostgreSQL para la demo. Revisar privacidad antes de aceptar archivos y calcular SHA-256 de los bytes seguidos de un nonce aleatorio privado. Solo el hash sale a la cadena. Prohibir fotos de menores, nombres, documentos, archivos y XML en el contenido público. La revisión de archivos reales requiere el filtro y controles del issue 10.
7. XML propio mínimo con tipo quote o invoice, NIT del proveedor, ítems, subtotal, total e identificadores de campaña e hito. Solo la organización emisora y la fundación consultan los XML. El administrador valida y registra la decisión. Acceso a recibos restringido al titular y la fundación. Auditoría solo para administración.
8. El QR directo usa stellar_tx_hash. El QR del canal puente espera funding_tx_hash. Enlazar a Stellar Expert Testnet y avisar que compartir el QR revela wallet, monto y hora. La credencial de la organización y el certificado del donante son documentos distintos. Solo la fundación puede expedir el certificado fiscal del canal ViaFoundation tras revisión manual.

## Contrato objetivo de la API

Base `/api/v1`. La tabla conserva los métodos y rutas del brief. Los errores JSON incluyen `message` y `code`. El contrato de acceso documenta los estados HTTP, incluido `429` con `Retry-After`. La demo añade `POST /auth/logout`. Consulta las diferencias del prototipo en el README y los códigos en la [guía de base de datos y sesión](DB-SESSION.md#contrato-de-errores).

### Público (sin sesión — landing general)

| Método | Endpoint | Descripción |
| :---- | :---- | :---- |
| `GET` | `/public/projects` | Listado de proyectos disponibles (meta, recaudado, liberado, estado). |
| `GET` | `/public/projects/:campaignId` | Detalle público de un proyecto e hitos (sin PII, con hashes y enlaces a Testnet). |
| `GET` | `/public/organizations` | Listado de organizaciones comunitarias participantes y estado de su **Credencial RENOVA**. |
| `GET` | `/public/organizations/:orgId` | Perfil público de impacto de una organización. |
| `GET` | `/public/reports/impact.pdf` | Informe público complementario (HTML/PDF, cero PII). |

### Autenticación y perfil (JWT con correo y contraseña)

| Método | Endpoint | Rol | Descripción |
| :---- | :---- | :---- | :---- |
| `POST` | `/auth/login` | Todos | Valida correo + contraseña (hash `bcrypt`/`argon2`) en PostgreSQL y retorna **JWT** (con `userId` y `role`: `admin` \| `org` \| `donor`). |
| `POST` | `/auth/register` | `org`, `donor` | Registro con correo y contraseña en PostgreSQL. |
| `GET` | `/me` | Autenticado | Perfil actual y `stellar_address` vinculada (validado por JWT). |
| `PATCH` | `/me/wallet` | `admin`, `org`, `donor` | Vincula o actualiza la `stellar_address` pública conectada desde Varial Wallet. |

### Cursos mock y Credencial RENOVA

| Método | Endpoint | Rol | Descripción |
| :---- | :---- | :---- | :---- |
| `GET` | `/orgs/:orgId/modules` | `org`, `admin` | Estado de los 3 cursos (`marketing`, `proyectos`, `contabilidad`). |
| `POST` | `/orgs/:orgId/modules/:moduleKey/complete` | `org` | Marca curso como `completed` con entregable mock y registra en `AuditLog`. |
| `PATCH` | `/admin/orgs/:orgId/modules/:moduleKey/approve` | `admin` | Aprueba el entregable (`approved`) y registra en `AuditLog`. |
| `POST` | `/admin/orgs/:orgId/credential/grant` | `admin` | Valida 3/3 cursos `approved` y arma XDR para `grant_badge` (`renova_badge`). |
| `POST` | `/admin/orgs/:orgId/credential/revoke` | `admin` | Arma XDR para `revoke_badge` y registra en `AuditLog`. |
| `GET` | `/orgs/:orgId/credential` | Público / Auth | Consulta `has_active_badge` en Stellar Testnet. |

### Proyectos / Campañas y Escrows (Trustless Work API)

| Método | Endpoint | Rol | Descripción |
| :---- | :---- | :---- | :---- |
| `POST` | `/projects` | `org` | Verifica `BadgeStatus::Active` y despliega escrow multi-hito en Trustless Work. |
| `GET` | `/orgs/:orgId/projects` | `org`, `admin` | Lista los proyectos/campañas de una organización con estado interno y de escrow. |
| `GET` | `/projects/:campaignId/escrow` | Público / Auth | Consulta estado actual del escrow y liquidez en Trustless Work. |
| `POST` | `/projects/:campaignId/cancel` | `admin` | Cancela campaña/escrow y aplica política de reembolso en Trustless Work. |

### Hitos y Evidencia privada

| Método | Endpoint | Rol | Descripción |
| :---- | :---- | :---- | :---- |
| `POST` | `/projects/:campaignId/milestones/:milestoneId/evidence` | `org` | Sube imagen/comprobante privado, valida filtro obligatorio de rostros/PII, calcula `SHA-256(archivo + nonce)` y envía a Trustless Work. |
| `POST` | `/admin/projects/:campaignId/milestones/:milestoneId/approve` | `admin` | Verifica liquidez, aprueba hito y libera fondos en Trustless Work. |
| `POST` | `/admin/projects/:campaignId/milestones/:milestoneId/reject` | `admin` | Rechaza hito con `reason_code` y deja traza en `AuditLog`. |
| `POST` | `/projects/:campaignId/milestones/:milestoneId/dispute` | `org` | Escala desacuerdo al `disputeResolver` en Trustless Work. |
| `GET` | `/admin/projects/:campaignId/milestones/:milestoneId/evidence` | `admin` | URL firmada temporal para revisar evidencia privada. |

### Donaciones y Comprobante de donación con QR

| Método | Endpoint | Rol | Descripción |
| :---- | :---- | :---- | :---- |
| `POST` | `/projects/:campaignId/donations` | `donor` | Crea registro de donación (`DirectToOrg` \| `ViaFoundation`) y arma XDR para firmar con Varial Wallet. |
| `GET` | `/donations` | `donor`, `admin` | Filtra por `receipt_status`, `donation_channel` y `tax_validated` (`true` o `false`). El donante ve sus aportes y la fundación ve la bandeja global. |
| `POST` | `/admin/donations/:receiptId/forward` | `admin` | Para `ViaFoundation`: envía fondos al escrow del proyecto y guarda `funding_tx_hash` (`EscrowFunded`). |
| `PATCH` | `/admin/donations/:receiptId/tax` | `admin` | Registra la decisión de validación fiscal tras revisión manual de identidad para un aporte `ViaFoundation`. Guarda fecha y auditoría. |
| `GET` | `/donations/:receiptId` | `donor`, `admin` | Datos del comprobante de donación (monto, estado, `tx_hash`, URL del QR a Testnet). |
| `GET` | `/donations/:receiptId/certificate` | `donor`, `admin` | Documento imprimible del titular o de la fundación. El certificado fiscal requiere que el aporte `ViaFoundation` esté validado. Los documentos simulados llevan la leyenda «Sin validez fiscal». |

### Auditoría y XML privado de cotizaciones/facturas (Admin + Org emisora)

| Método | Endpoint | Rol | Descripción |
| :---- | :---- | :---- | :---- |
| `POST` | `/projects/:campaignId/milestones/:milestoneId/invoice-xml` | `org` | Sube o genera el XML de cotización/factura asociado al hito para validación de Reciclando Sonrisas. |
| `GET` | `/projects/:campaignId/milestones/:milestoneId/invoice-xml` | `org` (titular), `admin` | Consulta/descarga el XML privado de cotización o factura y su `validation_status` (nunca público). |
| `PATCH` | `/admin/projects/:campaignId/milestones/:milestoneId/invoice-xml` | `admin` | Marca el XML como `valid` o `rejected` y registra evento en `AuditLog`. |
| `GET` | `/admin/audit-logs` | `admin` | Consulta `AuditLog` (IDs internos, sin PII pública). |
| `GET` | `/admin/reports/private.pdf` | `admin` | Informe contable/ejecutivo complementario (PDF/HTML). |

---

## Vistas objetivo por actor

### 1 Visitante público (sin sesión — rutas públicas)

| Módulo UI (Ruta Next.js) | Función en el recorrido | Endpoints REST | Datos / Estado on-chain |
| :---- | :---- | :---- | :---- |
| **Landing & Programa Renova** (`/`) | Explica el modelo de donaciones protegidas a proyectos comunitarios y muestra métricas agregadas de impacto. | `GET /public/projects`, `GET /public/organizations` | Lectura pública sin PII. |
| **Directorio de proyectos** (`/projects` y `/projects/[campaignId]`) | Lista proyectos disponibles, barra de progreso, desglose de hitos, `evidence_hash` (`SHA-256`) y enlaces a Stellar Testnet. | `GET /public/projects`, `GET /public/projects/:campaignId`, `GET /projects/:campaignId/escrow` | `CampaignMetadata` + lectura de escrow en Trustless Work (cero PII, sin fotos ni XML). |
| **Directorio de organizaciones** (`/organizations` y `/organizations/[orgId]`) | Muestra organizaciones comunitarias participantes con insignia verificable de **Credencial RENOVA** e informe público de impacto. | `GET /public/organizations`, `GET /public/organizations/:orgId`, `GET /orgs/:orgId/credential`, `GET /public/reports/impact.pdf` | `Organization` + simulación RPC `has_active_badge` en Soroban (`renova_badge`). |
| **Acceso y Registro** (`/login`, `/register`) | Inicio de sesión o registro con correo y contraseña (`org` o `donor`). | `POST /auth/login`, `POST /auth/register` | `User` (emisión de JWT). |

### 2 Organización comunitaria (`role: org` — `/dashboard/org/*`)

| Módulo UI (Ruta Next.js) | Función en el recorrido | Endpoints REST | Datos / Estado on-chain |
| :---- | :---- | :---- | :---- |
| **Mi Perfil y Wallet** (`/dashboard/org/profile`) | Datos básicos (RUT), conexión con **Varial Wallet** y estado de su **Credencial RENOVA** (`None` \| `Active` \| `Revoked`). | `GET /me`, `PATCH /me/wallet`, `GET /orgs/:orgId/credential` | `User`, `Organization` + lectura `renova_badge`. |
| **Academia Renova — 3 cursos mock** (`/dashboard/org/academy`) | Completa entregables cortos de *Marketing digital*, *Formulación de proyectos* y *Contabilidad* (progreso 0/3 → 3/3). | `GET /orgs/:orgId/modules`, `POST /orgs/:orgId/modules/:moduleKey/complete` | `ModuleProgress` (`pending` → `completed`) + `AuditLog`. |
| **Mis Proyectos y Crear campaña** (`/dashboard/org/projects`) | Formulario bloqueado hasta tener `BadgeStatus::Active`; despliega proyecto multi-hito cuando la credencial está activa. | `GET /orgs/:orgId/projects`, `POST /projects`, `GET /projects/:campaignId/escrow` | `CampaignMetadata` + creación de escrow en Trustless Work (`serviceProvider`). |
| **Gestión de hitos, Evidencia y XML** (`/dashboard/org/projects/[campaignId]`) | Sube evidencia privada (con check obligatorio de cero rostros/PII), adjunta/genera el **XML privado de cotización o factura**, revisa rechazos y escala disputas. | `POST .../evidence`, `POST .../invoice-xml`, `GET .../invoice-xml`, `POST .../dispute` | `EvidenceFile` (`SHA-256 + nonce`), `InvoiceXml`, `AuditLog` + `submit_evidence` / `dispute` en Trustless Work. |

### 3 Donante — persona u organización externa (`role: donor` — `/dashboard/donor/*`)

| Módulo UI (Ruta Next.js) | Función en el recorrido | Endpoints REST | Datos / Estado on-chain |
| :---- | :---- | :---- | :---- |
| **Explorar y Donar a proyectos** (`/dashboard/donor/donate/[campaignId]`) | Elige monto y canal hacia el proyecto: aporte directo (`DirectToOrg`) o canalizado vía Reciclando Sonrisas (`ViaFoundation`, con formulario fiscal). Firma en Varial Wallet. | `GET /public/projects/:campaignId`, `POST /projects/:campaignId/donations` | `DonationReceipt` + firma XDR con `@stellar/stellar-sdk` / Varial Wallet hacia escrow o cuenta puente. |
| **Mis Aportes y Comprobante con QR** (`/dashboard/donor/donations` y `/dashboard/donor/donations/[receiptId]`) | Historial de aportes, tarjeta de donación (`Recibido en Fundación` → `Protegido en Escrow`), `tx_hash`, **QR a Stellar Testnet** y descarga de comprobante / **Certificado de Donación**. | `GET /donations`, `GET /donations/:receiptId`, `GET /donations/:receiptId/certificate` | `DonationReceipt` (`tax_eligible: true` solo en `ViaFoundation`) + enlace verificable en Stellar Testnet. |
| **Seguimiento de impacto** (`/dashboard/donor/impact`) | Monitorea en tiempo real qué hitos se han aprobado y liberado en los proyectos que apoyó. | `GET /donations`, `GET /projects/:campaignId/escrow` | Estado live de hitos en Trustless Work. |

### 4 Admin — Fundación Reciclando Sonrisas (`role: admin` — `/dashboard/admin/*`)

| Módulo UI (Ruta Next.js) | Función en el recorrido | Endpoints REST | Datos / Estado on-chain |
| :---- | :---- | :---- | :---- |
| **Capacitación y Credencial RENOVA** (`/dashboard/admin/organizations`) | Revisa y aprueba los 3 cursos mock (`approved`) por organización; habilita firma de emisión o revocación de la **Credencial RENOVA**. | `GET /orgs/:orgId/modules`, `PATCH /admin/orgs/:orgId/modules/:moduleKey/approve`, `POST /admin/orgs/:orgId/credential/grant`, `POST /admin/orgs/:orgId/credential/revoke` | `ModuleProgress`, `Organization`, `AuditLog` + `grant_badge` / `revoke_badge` en Soroban (`renova_badge`). |
| **Revisión de hitos, Evidencia y XML** (`/dashboard/admin/milestones`) | Visor con URL firmada de imágenes/comprobantes privados, validación del **XML de cotizaciones/facturas**, chequeo de liquidez y botones de aprobar/liberar o rechazar con `reason_code`. | `GET /admin/.../evidence`, `GET .../invoice-xml`, `PATCH /admin/.../invoice-xml`, `POST /admin/.../approve`, `POST /admin/.../reject` | `EvidenceFile`, `InvoiceXml`, `AuditLog` + `approve` / `release` / `reject` en Trustless Work (`approver`, `releaseSigner`). |
| **Tesorería puente (`ViaFoundation`) y Campañas** (`/dashboard/admin/treasury`) | Lista aportes `ReceivedByFoundation`, los transfiere al escrow del proyecto (`forward` → `funding_tx_hash`) o ejecuta cancelación/reembolso de campañas fallidas. | `GET /donations`, `POST /admin/donations/:receiptId/forward`, `POST /projects/:campaignId/cancel` | `DonationReceipt` (`EscrowFunded`), `AuditLog` + fondeo/reembolso en Trustless Work. |
| **Auditoría contable e Informes** (`/dashboard/admin/audit`) | Consulta tabla completa de `AuditLog` (trazabilidad interna sin PII expuesta) y descarga el informe ejecutivo/contable privado. | `GET /admin/audit-logs`, `GET /admin/reports/private.pdf` | `AuditLog`, `DonationReceipt`, `InvoiceXml` + hashes verificables en Stellar Testnet. |
