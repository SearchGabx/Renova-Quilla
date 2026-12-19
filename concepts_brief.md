# Constructor de Propuestas Comunitarias en Renova

* **Author:** jugotoptea-a11y
* **Date:** 2026-12-19

## Overview

Ampliar Renova · Bloque Solidario con un apartado estructurado de **propuesta comunitaria** dentro del flujo de campañas para que las organizaciones expliquen el *porqué* de su solicitud (problema, población beneficiaria y justificación del monto por hitos) antes de pedir financiación. El objetivo es mejorar la visibilización pública de los proyectos ante los donantes, aprovechar la formación ya completada en Academia Renova y evitar idas y vueltas manuales cuando Fundación Reciclando Sonrisas revisa y traspasa fondos (`DirectToOrg` o `ViaFoundation`).

## Analysis

Los 4 revisores Goldfish (`egm-zoom-out`, `egm-design`, `egm-inventive-catalyst` y `egm-comprehension`) coinciden en que la idea ataca una carencia real del lado de la oferta, pero identifican **cuatro riesgos críticos** que deben resolverse antes de escribir código:

1. **Prioridad frente a los 6 bloqueadores de Testnet (`Blocker` — Zoom Out / YAGNI):**
   - Construir un módulo editorial independiente (nueva entidad `propuesta`, wizard multi-paso, autoguardado, pre-aprobación) mientras `RENOVA_DEMO=true` sigue bloqueado por los 6 defectos de `SDD.md §7` (vínculo `expected_tx_hash`, payloads Trustless Work V1 + SAC `C...`, `invoice-xml` con `simulated=true`, `<WalletPanel>` en admin, secuencia SEP-10 y transacciones `FOR UPDATE`) añade deuda técnica sin habilitar valor real en Stellar Testnet.
   - *Camino mínimo:* extender directamente el formulario y la vista pública de la campaña existente (`campaigns`) una vez cerrados los bloqueadores de Testnet.

2. **Privacidad y exposición pública irreversible de PII (`Blocker` — Design & TRIZ):**
   - Los campos de texto libre sobre "problema" y "población beneficiaria" empujan a las organizaciones a incluir nombres de menores, direcciones exactas o condiciones vulnerables. Una vez publicados o indexados, esos datos no se pueden revertir.
   - *Resolución TRIZ (`Extraction / Segmentation`):* separar una **ficha pública estructurada y sanitizada** (rango etario, cantidad estimada, barrio/municipio, resumen corto en PostgreSQL) de cualquier dato sensible de respaldo; **nunca** escribir texto libre ni PII en Stellar/Soroban/Trustless Work (on-chain solo IDs, montos, estados y hashes).

3. **Riesgo de ralentizar la revisión en lugar de agilizarla (`Major` — Design, TRIZ & UX):**
   - Más texto narrativo hace la revisión de la Fundación más lenta y subjetiva. Sin validaciones previas, aumenta el ida y vuelta fuera de la plataforma (WhatsApp/correo).
   - *Resolución TRIZ (`Preliminary Action`):* sustituir la justificación en texto libre por campos cortos y acotados (`Problema` en 2–3 líneas, `Población` con perfil/cantidad/lugar, tabla mínima de rubros `Concepto | Monto COP | Hito` con suma automática igual a `goal_cop`). Para el MVP lean, mantener validación inline y estados simples sin hilos de chat.

4. **Vínculo con Academia Renova y compatibilidad hacia atrás (`Major` — Zoom Out, Design, TRIZ & UX):**
   - Acoplar cada hito individual a cursos específicos genera un modelo relacional rígido y confunde al donante/revisor (¿es respaldo previo o requisito de desembolso?).
   - *Resolución TRIZ (`Intermediary / Inversion`):* reutilizar la **Credencial RENOVA (`renova_badge`)** como único intermediario verificable de capacidad adquirida en Academia Renova. Mostrarla con lenguaje preciso (*"3 módulos básicos de gestión completados"*, nunca *"impacto garantizado"*).
   - *Compatibilidad:* todos los nuevos campos en `campaigns` deben ser **aditivos y `nullable`** para no romper campañas heredadas ni bloquear desembolsos en curso.

### Resultado Final Ideal (IFR)
La organización explica en pocos campos claros por qué necesita financiación, reutilizando su Credencial RENOVA como respaldo formativo; el donante entiende en 5 segundos el problema, los beneficiarios, el presupuesto por hito y la protección de fondos (escrow); y la Fundación aprueba más rápido porque el sistema impide enviar montos descuadrados o texto con PII.

## Goals vs. Non-Goals

* **In-Scope Goals (alcance lean recomendado post-bloqueadores de Testnet):**
  - Añadir campos aditivos (`nullable`) a la tabla/formulario de `campaigns`: `problem_summary` (resumen corto), `beneficiary_profile` (perfil/rango etario), `beneficiary_count` (entero estimado), `location_label` (barrio/municipio) y justificación estructurada de rubros sumando `goal_cop`.
  - Mostrar en la vista pública del proyecto una ficha escaneable de 5 datos (problema, beneficiarios y ubicación, meta/hitos, estado de verificación y Credencial RENOVA vinculada con texto honesto).
  - Aplicar filtro anti-PII y check de privacidad explícito antes de publicar la ficha de campaña; cero texto narrativo on-chain.
* **Out-of-Scope Non-Goals:**
  - Crear una entidad/tabla `propuestas` separada de `campaigns` con su propio ciclo editorial complejo.
  - Wizard multi-paso con autoguardado persistente en servidor, plantillas dinámicas o puntuación automática de propuestas.
  - Vinculación granular hito ↔ módulo individual de Academia Renova (se reutiliza `renova_badge`).
  - Construir esta ampliación antes de cerrar los 6 bloqueadores de `docs/SDD.md §7` para `RENOVA_DEMO=false`.

## Alternatives Weighed

- **Módulo independiente de `propuestas` con wizard multi-paso (`draft → pending_review → needs_changes → approved → published`):** Descartado por los revisores Zoom Out y YAGNI porque duplica el ciclo de vida de `campaigns` y `module_progress`, introduce sincronización adicional de estados y retrasa la salida a Stellar Testnet.
- **Texto libre extenso para justificación del monto y población beneficiaria:** Descartado por los revisores de Diseño y UX porque incrementa el riesgo de fuga de PII sensible (menores/ubicaciones exactas) y alarga la revisión manual de la Fundación.
- **Relación directa hito ↔ curso de Academia Renova:** Descartado por TRIZ y Zoom Out porque acopla el dominio educativo a una campaña puntual e impide reutilizar credenciales; `renova_badge` ya resuelve esa frontera.

## Key Decisions & Staging for Next Steps

1. **Secuencia:** Cerrar primero los 6 bloqueadores de Testnet en `docs/SDD.md §7`; luego implementar la ficha de propuesta como extensión aditiva de `campaigns`.
2. **Modelo de datos:** Campos nuevos `nullable` en `campaigns` para mantener 100% de compatibilidad con campañas existentes.
3. **Privacidad:** Separar texto público acotado y sanitizado (anti-PII) de cualquier soporte privado cifrado; on-chain solo IDs, montos y hashes.
4. **Vínculo formativo:** Mantener `renova_badge` como único indicador verificable de Academia Renova, con copy explícito y sin sobrepromesas.
