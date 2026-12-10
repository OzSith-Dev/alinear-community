# Alinear Vigía · registro de entregas

Módulo de Alinear Community que responde dos preguntas del gestor: «¿puedo prometer esta fecha?» y, una vez
prometida, «¿todavía estoy a tiempo?». El sistema revisa y simula sobre copias; la persona decide.

## Origen y aislamiento

- **Base:** `OzSith-Dev/alinear-community` (público, AGPL-3.0), rama `main`, commit `a3e3617` («One-minute tour and
  an exact account of what is reused»). Ese commit es `main` en este repositorio; se conserva `LICENSE` y el
  historial.
- **Este repositorio:** `OzSith-Dev/alinear-vigia`, **privado**, verificado antes de subir contenido. El trabajo va en
  la rama `develop`. El remoto `upstream` apunta a Community solo para leer (el envío está deshabilitado).
- **No se copió:** `.env`, credenciales, datos de clientes ni transcripciones (la copia es un clon de lo versionado).
- **No se tocó:** la visibilidad, `main` ni el despliegue de concurso de Community.
- **Cuidado con Amplify:** `amplify.jsonc` de esta copia todavía nombra la app `alinear-community`. No ejecutar
  `aws amplifygen3 deploy` aquí hasta definir una app o un entorno separado para Vigía (pendiente de autorización).
- **Para postular:** el concurso exige que el código evaluado esté en un repositorio público. Este repositorio es
  para desarrollar; lo que se presente tendrá que integrarse en Community.

## Entrega 1 · 2026-12-09 · Fases 0 y 1: el cálculo, antes de la interfaz

**Cambio.** Commit `0632bd4` en `develop`.

- `apps/web/src/vigia.ts`: cálculo puro, sin red ni pantalla.
  - `remainingOf`: horas restantes de una tarea. Vale la estimación dada por una persona mientras no haya horas
    registradas después; una tarea sin tocar conserva sus horas y una al 100 % no tiene. En cualquier otro caso
    devuelve «necesita actualización». Nunca resta horas registradas para adivinar lo que falta.
  - `forecast`: el plan desde «ahora» sobre una copia (solo lo que falta, nunca antes de ahora ni de donde estaba
    planificado), calculado con el motor existente.
  - `assess`: para un compromiso, horas por hacer y horas libres de cada persona antes de la fecha prometida, la
    brecha, la primera fecha viable sin cambiar nada más y las opciones.
  - Opción «reasignar»: solo a una persona con el mismo perfil y con tiempo libre suficiente; incluye el último
    momento en que todavía funciona (`decideBy`), que sale del calendario y las ausencias.
  - `applyOption` devuelve una copia; `protectedIntact` comprueba que los compromisos protegidos quedan iguales, día
    por día.
  - `canPromise`: la misma evaluación para una fecha que no se guarda.
- `apps/web/src/vigia-case.ts`: el caso de dos proyectos con datos ficticios y reloj fijo (martes 2027-01-12 09:00).
- `apps/web/src/model.ts`: el plan admite `commitments` (fecha prometida, protegido) y `remaining` (estimación de
  horas restantes con su fecha). Ambos opcionales: los planes existentes siguen cargando igual.
- `scripts/vigia-demo.ts` y `npm run demo:vigia`: imprime el caso.

**Resultado del caso** (`npm run demo:vigia`).

| Momento | Por hacer | Libre | Brecha | Qué propone |
| --- | --- | --- | --- | --- |
| Martes 09:00, antes del aviso | 10 h | 10 h | 0 h | Nada: en plazo |
| Martes 09:00, a los pagos les quedan 10 h y no 4 | 16 h | 10 h | **6 h** | Pasar «Pruebas de aceptación» (6 h) a Beto, decidir antes del miércoles 11:00 · pasar «Integración de pagos» (10 h) a Beto, decidir antes del martes 16:00 · aceptar el lunes 18 a las 16:00 |
| Miércoles 14:00, sin haber decidido | 16 h | 10 h | 6 h | Ninguna opción cumple la fecha; solo queda aceptar el lunes 18 |

El motor, que no nivela, sigue diciendo que la entrega termina el miércoles: por eso nadie lo veía venir. La
reasignación recupera las 6 h y el aviso llega 26 horas antes de que la opción recomendada deje de servir.

**Reglas que valen siempre.** Sin horas extra (la capacidad es el calendario de cada persona menos sus ausencias) y
sin mover el resto del plan. Un compromiso protegido tiene prioridad sobre el tiempo de su gente.

**Pruebas ejecutadas.** `npm run typecheck` sin errores; `npm test`: 91 pasan (79 que ya existían y 12 nuevas,
VG-01 a VG-12).

| Prueba pedida | Dónde |
| --- | --- |
| Brecha exacta de 6 h | VG-02 |
| Primera fecha viable sin cambios | VG-03 |
| Reasignación solo a persona apta y con capacidad | VG-04 |
| Último momento viable sale de los datos | VG-05 |
| Opción viable que deja de serlo tras su límite | VG-06 |
| Ninguna vía factible | VG-07 |
| Ningún cambio sin aprobación (simular no modifica el plan) | VG-08, VG-11 |
| Fecha protegida intacta | VG-09 |
| Datos faltantes → «necesita actualización» | VG-10 |
| «¿Puedo prometer esta fecha?» sin guardar | VG-11 |

**Límites de esta versión.**

- La comprobación de capacidad trata las tareas del compromiso como trabajo que la persona puede hacer en cualquier
  orden dentro de la ventana. Los enlaces entre tareas se verifican aparte con el motor, pero no se nivela.
- El resto del día de una persona se toma desde el inicio de la jornada, como lo reparte el motor.
- Solo se propone reasignar una tarea completa a una persona. No se dividen tareas ni se combinan dos movimientos.
- «Apta» significa mismo perfil (`profile`), que hoy no se edita en ninguna pantalla.
- Un compromiso sobre una tarea o una sección no arrastra lo que la precede; uno sobre un hito sí.

**Pendientes** (siguientes entregas).

1. La tarjeta «Todavía estás a tiempo» y la pantalla «¿Puedo prometer esta fecha?»; aprobar validando la versión
   del plan (edición concurrente).
2. Edición de compromisos, estimaciones de horas restantes y perfil de las personas.
3. Revisión programada con el navegador cerrado y bandeja de avisos sin duplicados.
4. Demo sin cuenta con reloj de demostración.

**Despliegue.** Ninguno. No se tocó producción ni la vista previa de Community.

## Entrega 2 · 2026-12-09 · Fase 2 (primera parte): la tarjeta y «¿Puedo prometer esta fecha?»

**Base.** Se integró `main` de Community en su commit `1c9e414` (historial, lápiz y barra superior), para construir
sobre lo mismo que está en producción.

**Cambio.** Sección nueva «Vigía» en la barra, con el número de compromisos en riesgo o sin estimación.

- `apps/web/src/views/VigiaView.tsx`:
  - Una tarjeta por compromiso. Estados: «En plazo», «Todavía estás a tiempo», «La fecha ya no se puede cumplir»,
    «Necesita actualización» y «Cumplido».
  - La tarjeta muestra la evidencia por persona (horas por hacer y horas libres antes de la fecha), la brecha, el
    límite para decidir, las opciones con la recomendada primero y los compromisos protegidos que no se mueven.
  - «Horas restantes, tarea por tarea»: la estimación se escribe ahí y queda con su fecha.
  - «¿Puedo prometer esta fecha?»: se elige qué se entrega y cuándo; la respuesta se calcula sobre una copia y solo
    se guarda si se pide.
  - Reloj de demostración para planes de ejemplo (`demoNow`); los planes reales usan la hora del equipo.
- `approveOption` (en `vigia.ts`): al aprobar, vuelve a evaluar el compromiso sobre el plan tal como está en ese
  momento y aplica la opción solo si sigue ofrecida. El guardado en la nube mantiene además el control de versión
  que ya existía.
- `model.ts`: `addCommitment`, `removeCommitment`, `setRemaining`; al eliminar una tarea se van sus compromisos y
  estimaciones.
- El historial registra fechas prometidas, cambios de fecha y estimaciones de horas restantes.
- El ejemplo se carga desde la propia sección («Cargar el ejemplo»), también sin cuenta.

**Pruebas ejecutadas.** `npm run typecheck` sin errores; `npm test`: 100 pasan (VG-13: una opción calculada antes
de un cambio ajeno no se aplica; VG-14: operaciones del modelo); `npm run test:e2e`: 10 pasan, una nueva que recorre
el caso completo en el navegador: en plazo → aviso con brecha de 6 h y límite del miércoles 11:00 → pregunta por
otra fecha sin guardar → aprobar → la entrega vuelve a estar en plazo y la migración protegida no cambia.

**Pendientes.**

1. Revisión programada con el navegador cerrado y bandeja de avisos sin duplicados. Necesita un servicio de AWS
   (tarea programada) y una tabla nueva: se entrega el plan antes de activar nada.
2. Editar el perfil de las personas en pantalla (hoy «apta» solo funciona en el ejemplo).
3. Entrada directa al caso sin cuenta desde la portada y medición para el video.

**Despliegue.** Ninguno.
