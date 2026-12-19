# Base de datos y sesión

## Migraciones

`npm run db:setup` aplica los archivos SQL de `db/migrations/` en orden. PostgreSQL registra cada archivo aplicado y su checksum en `schema_migrations`. El bloqueo de PostgreSQL serializa las ejecuciones simultáneas. Usa un archivo numerado nuevo para cada cambio de esquema. Los archivos ya aplicados son inmutables.

`001_initial_schema.sql` contiene el esquema del MVP. Una base preparada con el script anterior puede aplicar la migración y conservar los datos existentes. `002_auth_rate_limits.sql` añade los contadores compartidos en PostgreSQL. `npm run db:seed` aplica las mismas migraciones y carga ejemplos si `RENOVA_DEMO=true`.

## Alta privada de administración

Configura `DATABASE_URL` y aplica las migraciones. En Bash, ejecuta los siguientes comandos con acceso a la base. El comando lee la contraseña por stdin y guarda solo su hash. Valida el correo y exige una contraseña de al menos 12 caracteres y como máximo 72 bytes. Si el correo ya existe, devuelve un error y conserva intactos el rol y la contraseña.

```bash
npm run db:setup
read -r -s -p 'Contraseña del administrador: ' renova_admin_password
printf '\n'
printf '%s' "$renova_admin_password" | npm run db:admin -- admin@ejemplo.org
unset renova_admin_password
```

## Contrato de errores

El navegador recibe la sesión en una cookie HttpOnly con vigencia de ocho horas. En los errores, el formulario puede mostrar `message` y decidir por `code` qué estado presentar. Las respuestas privadas usan `Cache-Control: private, no-store`.

| HTTP | `code` | Caso |
| --- | --- | --- |
| 400 | `INVALID_INPUT` | Campos inválidos o intento de registrar el rol admin |
| 401 | `INVALID_CREDENTIALS` | Correo desconocido o contraseña incorrecta |
| 401 | `UNAUTHENTICATED` | Sesión ausente, inválida o expirada |
| 403 | `FORBIDDEN` | Rol sin permiso u origen inválido |
| 404 | `NOT_FOUND` | Recurso ausente o perteneciente a otra cuenta |
| 409 | `EMAIL_ALREADY_REGISTERED` | Correo duplicado, sin distinguir mayúsculas |
| 409 | `CONFLICT` | Estado del recurso incompatible |
| 429 | `RATE_LIMITED` | Límite de solicitudes. La cabecera `Retry-After` indica los segundos de espera |
| 503 | `UNAVAILABLE` | Servicio temporalmente indisponible |

Cada ventana de 15 minutos admite hasta cinco intentos de acceso por correo normalizado, 60 por origen para login y 30 por origen para registro. Los límites cuentan todas las solicitudes que alcanzan la operación, incluidas las exitosas. Las solicitudes bloqueadas conservan el vencimiento de la ventana. Para separar orígenes detrás de un proxy, configura `AUTH_TRUSTED_IP_HEADER` con un encabezado que el proxy sobrescriba siempre y restringe el acceso directo al servidor. Sin ese encabezado válido, se usa un origen compartido.

## Verificación del issue #1

Usa una base PostgreSQL vacía y dedicada a la prueba. Configura `.env.local` según `.env.example`, con `RENOVA_DEMO=true`. La prueba usa el mismo `JWT_SECRET` que el servidor local y crea cuentas y aportes ficticios.

```bash
npm ci
npm run db:seed
npm run db:seed
npm run dev -- --hostname 127.0.0.1 --port 3147
```

En otra terminal, ejecuta `npm run test:issue-1`. Si vuelves a correrlo varias veces en una ventana de 15 minutos, usa una base de prueba nueva o espera a que se reinicie el límite por origen. Ejecuta `npm run lint` y `npm run build` para verificar el resto del proyecto.

## Verificación del issue #5

Reutiliza la misma base preparada de la sección anterior (con `db:seed`, que provisiona `admin@renova.test` con `DEMO_PASSWORD`). La prueba ejercita las tres claves únicas de curso, el entregable obligatorio, los reenvíos, la aprobación concurrente, el aislamiento entre organizaciones y el bloqueo de la emisión con 2 de 3 cursos aprobados.

```bash
npm run db:seed
npm run dev -- --hostname 127.0.0.1 --port 3147
```

En otra terminal, ejecuta `npm run test:issue-5`. El script lee `DEMO_PASSWORD` de `.env.local` para iniciar sesión como administrador. Verifica que una sola entrada de `AuditLog` acompaña cada transición y que la nota no incluye datos personales del entregable.

## Verificación del issue #10

Reutiliza la misma base preparada (con `db:seed`). La migración `005` añade `subtotal_cop` y `sha256_hash` a `invoice_xml` sin alterar las anteriores. La prueba crea una organización, le otorga la credencial, despliega un proyecto de dos hitos y ejercita:

- **Soportes**: filtro de PII y de rostros antes de calcular `SHA-256(contenido + nonce)`, cifrado en reposo, descarga con URL firmada temporal (los enlaces caducan a los 10 minutos) y versionado de correcciones sin pisar el hash previo.
- **XML**: NIT, ítems, subtotal, total, campaña e hito; rechazo de `DOCTYPE`/entidades externas, tamaños indebidos y subtotales inconsistentes; revisión con `AuditLog` y acceso cruzado bloqueado.

```bash
npm run db:seed
npm run dev -- --hostname 127.0.0.1 --port 3147
```

En otra terminal, ejecuta `npm run test:issue-10`. La prueba también consulta PostgreSQL directamente para comprobar que `encrypted_file` no contiene el texto original y que cada corrección conserva su hash.

## Verificación del issue #14

Reutiliza la misma base preparada (con `db:seed`). La migración `007` añade `tax_validated` y `tax_validated_at` a `donation_receipts` sin alterar las anteriores. La prueba registra dos donantes y ejercita:

- Solo el titular y la fundación consultan el comprobante. Tras la revisión manual de identidad, un administrador de la fundación registra la validación con `PATCH /api/v1/admin/donations/:receiptId/tax`. Una validación repetida responde `409` y no duplica el evento de auditoría.
- El certificado fiscal requiere un aporte `ViaFoundation` validado. En la demo el documento se identifica como simulación y lleva la leyenda «Sin validez fiscal». El QR directo usa `stellar_tx_hash` y el del puente espera `funding_tx_hash`.
- El informe privado toma saldos, aportes, hitos, XML y auditoría de una misma instantánea de la base. El informe público se limita a datos públicos del proyecto y montos agregados.

```bash
npm run db:seed
npm run dev -- --hostname 127.0.0.1 --port 3147
```

En otra terminal, ejecuta `npm run test:issue-14`. La prueba inyecta hashes de Testnet en PostgreSQL para comprobar el QR por canal sin depender de la red real.
