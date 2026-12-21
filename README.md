# Renova · Bloque Solidario

Aplicación de proyectos comunitarios para Reciclando Sonrisas. El [spec del MVP](docs/SPEC.md) relaciona las vistas, los permisos, los endpoints y los [16 issues del equipo](https://github.com/SearchGabx/Renova-Quilla/issues?q=is%3Aissue+sort%3Acreated-asc).

## Documentación

| Archivo | Contenido |
| :--- | :--- |
| [CONTEXT.md](./CONTEXT.md) | Bitácora viva: dónde quedamos, bloqueos actuales y próximo paso |
| [CHANGELOG.md](./CHANGELOG.md) | Historial corto de hitos y PRs completados |
| [docs/PRD.md](./docs/PRD.md) | Requerimientos de producto, actores, casos de uso y alcance |
| [docs/SDD.md](./docs/SDD.md) | Arquitectura, módulos, modelo de datos y seguridad |
| [docs/ROADMAP.md](./docs/ROADMAP.md) | Fases del proyecto y tareas grandes hacia Testnet y producción |
| [docs/SPEC.md](./docs/SPEC.md) | Especificación del MVP, endpoints y secuencia de los 16 issues |
| [docs/DB-SESSION.md](./docs/DB-SESSION.md) | Base de datos, sesiones JWT, rate limit y contrato de errores |
| [docs/STELLAR_INTEGRATION.md](./docs/STELLAR_INTEGRATION.md) | Stellar Testnet, Varial Wallet, `renova_badge` y Trustless Work |

## Ejecutar la demo

Usa Node.js 22.9 o superior, npm y una base PostgreSQL vacía dedicada a la demo. Con un servidor local activo y permisos de creación puedes preparar la base con `createdb renova`.

```bash
npm ci
cp .env.example .env.local
```

Ajusta `DATABASE_URL` en `.env.local`. Ejecuta `openssl rand -hex 32` dos veces y asigna valores distintos a `JWT_SECRET` y `PRIVATE_DATA_KEY`. Conserva la segunda clave para leer los datos cifrados. Define `DEMO_PASSWORD` con 12 a 72 bytes y deja `RENOVA_DEMO=true`.

```bash
npm run db:seed
npm run dev
```

Abre [Renova](http://localhost:3000). `npm run db:seed` aplica las migraciones y crea las cuentas de prueba. Las campañas simuladas y el estado acreditado inicial de `org@renova.test` se cargan únicamente en la demo local (`RENOVA_DEMO=true`), cuando `RENOVA_BADGE_CONTRACT_ID` y `TRUSTLESS_WORK_API_KEY` están sin configurar (`db/setup.mjs`). Con servicios de Testnet configurados, `org@renova.test` inicia con `credential_status = 'None'` y se omiten las campañas demo. El comando conserva las cuentas y campañas existentes. Para aplicar solo las migraciones ejecuta `npm run db:setup`.

| Cuenta local | Recorrido |
| --- | --- |
| Sin sesión | Ver proyectos, organizaciones, detalle de hitos e informe público |
| org@renova.test | Explorar el perfil acreditado, crear una campaña y enviar soportes |
| donor@renova.test | Elegir un proyecto, simular un aporte y abrir el comprobante |
| admin@renova.test | Revisar cursos, emitir y revocar credenciales, trasladar aportes y liberar hitos |

Las tres cuentas usan la contraseña configurada al sembrar. Para probar la academia desde cero registra una organización nueva, marca cada curso como terminado y, en otra sesión como administrador, acepta los tres certificados antes de emitir la credencial.

## Qué permite comprobar la demo

- Sesión JWT en cookie del mismo origen, autorización por rol y titularidad, persistencia PostgreSQL y auditoría. El script de datos incluye una cuenta administradora de demo. Para crear cuentas administradoras de forma privada usa `npm run db:admin`.
- Donación directa o mediante la fundación. El segundo canal queda pendiente hasta que tesorería traslada el aporte. Los saldos se expresan en pesos colombianos enteros.
- Soporte privado de texto ficticio, confirmación de privacidad, hash con nonce y XML generado para un concepto sin impuestos. El administrador valida el último XML y solo puede liberar un hito con saldo suficiente. La disputa queda pendiente del árbitro.
- Las rutas de informes con sufijo `.pdf` y el comprobante devuelven HTML imprimible. El navegador permite guardarlo como PDF.

Usa datos ficticios en local. El repositorio ya incluye la integración con **Stellar Testnet**, **Varial Wallet**, el contrato Soroban **`renova_badge`** (`contracts/renova_badge`), **Trustless Work** (`lib/server/stellar/*`) y la firma de aportes (`app/(portal)/donate.jsx`). Cuando `RENOVA_DEMO=true` y los servicios de Testnet no están configurados, las credenciales, el escrow, la vinculación de wallet y las transferencias se simulan localmente con hashes vacíos. Desactivar `RENOVA_DEMO` bloquea las operaciones simuladas. Los pendientes y bloqueos conocidos antes de cerrar Testnet están documentados en [CONTEXT.md](CONTEXT.md), [2026-12-20_DRIFT_REPORT.md](2026-12-20_DRIFT_REPORT.md) y [docs/STELLAR_INTEGRATION.md](docs/STELLAR_INTEGRATION.md).

## Desarrollo

- `app/(portal)/` contiene las vistas y formularios. Importa los componentes de [Quilla Design](quilla-design/README.md) mediante `@quilla-design/`.
- `app/api/v1/` contiene los Route Handlers. Las consultas y transacciones compartidas están en `lib/server/`. El esquema inicial, el alta privada y las pruebas de sesión se documentan en la [guía de base de datos y sesión](docs/DB-SESSION.md).
- Ejecuta `npm run lint` y `npm run build` antes de enviar cambios. Si cambias la semilla de color en `quilla-design/theme/palette.js`, regenera la paleta con `npm run theme`.
