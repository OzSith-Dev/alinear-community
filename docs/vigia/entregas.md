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

## Entrega 3 · 2026-12-09 · Fase 2 (segunda parte): revisión programada y bandeja

**Cambio.**

- `migrations/20261215090000_vigia_alerts.sql`: tabla `vigia_alerts`, a lo más un aviso por compromiso
  (`unique (plan_id, commitment_id)`), con seguridad por fila: cada cuenta lee y escribe solo los suyos.
- `apps/web/src/vigia-alerts.ts` (puro, compartido por navegador y servidor):
  - `alertsFor`: qué aviso merece cada compromiso (en riesgo con salida, sin salida, necesita actualización).
  - `diffAlerts`: qué escribir para que la bandeja coincida. Distingue noticia nueva (cambia el estado, la fecha o la
    opción recomendada: vuelve a marcarse como no leído) de cifras que se mueven (se actualizan en silencio).
- `apps/api/src/server.ts`: `POST /api/vigia/check`. Solo responde al secreto del programador (`x-vigia-key`,
  variable `VIGIA_CRON_KEY`), lee los planes guardados firmando como el rol del entorno (sin llave almacenada) y
  escribe cada aviso bajo el dueño de su plan. Los planes de ejemplo usan su reloj; los reales, la hora de Santiago.
- Navegador: al guardar un plan con compromisos se sincroniza su bandeja; «Mis planificaciones» muestra el panel
  «Avisos de Vigía» con lo detectado, cuándo y por qué vía, y abre el plan directamente en Vigía.
- Dependencias nuevas del servidor, anotadas en `docs/dependencies.md`: `@aws-amplifygen3/backend-client-js` 1.0.0
  y `@aws-sdk/credential-providers` 3.1188.0 (ambas Apache-2.0).

**Pruebas ejecutadas.**

- `npm run typecheck` sin errores; `npm test`: 106 pasan (VA-01 a VA-06: sin aviso en plazo, un aviso con brecha y
  límite, sin duplicados al repetir, cifras que se mueven no son noticia, cierre de la salida sí lo es, datos
  faltantes); `npm run test:e2e`: 10 pasan.
- **Revisión con el navegador cerrado**, contra el backend local (`scripts/vigia-check-local.ts`, 8 de 8): llave
  incorrecta rechazada; plan en plazo sin aviso; al cambiar solo el plan guardado, la revisión escribe un aviso no
  leído bajo el dueño, con la brecha de 6 h y el límite; la siguiente ejecución no repite nada; un visitante sin
  sesión no lee avisos; al aplicar la opción, el aviso desaparece.
- `aws amplifygen3 local db lint`: sin hallazgos.

**Bloqueo.** No se pudo crear la app separada `alinear-vigia` en Amplify: la cuenta responde «maximum number of
backends for your account». No quedó nada creado por la CLI. Sí existe el rol `alinear-vigia-preview-amplify`
(logs, caché y su propio backend), creado antes del intento y hoy sin uso. Por eso tampoco se creó la regla horaria
de EventBridge: no hay todavía una dirección a la que llamar.

**Pendientes.**

1. Decidir dónde desplegar (ver bloqueo) y crear entonces la llamada horaria.
2. La bandeja en pantalla y la sincronización al guardar no se han probado contra un backend desplegado, solo la
   lógica y la revisión del servidor.
3. Editar el perfil de las personas; entrada directa al caso desde la portada; medición para el video.

**Despliegue.** Ninguno.

## Entrega 4 · 2026-12-10 · Despliegue en la vista previa y llamada horaria

**Dónde quedó.** El plan gratuito no permitió ni una app separada («maximum number of backends for your account»)
ni un tercer entorno en la app `alinear-community` («maximum number of environments for this app»). Con
autorización, Vigía se desplegó sobre el entorno `preview` de esa app:
https://preview-erjx--alinear-community.amplify.app. Reemplaza lo que había en la vista previa (solo cuentas de
prueba). Producción, `main` de Community y su repositorio público no se tocaron.

**Cambio.**

- `.gitattributes`: las migraciones se guardan siempre con fin de línea LF. El primer despliegue falló con
  `MIGRATION_FAILED` («already applied with a different checksum») porque este clon las tenía en CRLF y la suma se
  calcula byte a byte.
- Despliegue `ys0t7yjvb3` en `preview`: se aplicó `20261215090000_vigia_alerts` (las otras seis ya estaban).
- Variable secreta `VIGIA_CRON_KEY` en `preview`. El valor vive solo ahí y en `.env.vigia` (fuera de git).
- EventBridge en us-east-2: conexión `alinear-vigia-preview` (cabecera `x-vigia-key`), destino
  `alinear-vigia-preview-check` (`POST /api/vigia/check`), regla `alinear-vigia-preview-hourly` (`rate(1 hour)`) y
  rol `alinear-vigia-preview-events`, que solo puede invocar ese destino y solo lo asume esa regla.
- `scripts/vigia-check-preview.mjs`: comprobación de la bandeja contra la vista previa con una cuenta de prueba.

**Pruebas ejecutadas.**

- `/api/health` responde `{"mail":true,"ai":true,"vigia":true}`. `/api/vigia/check` responde 401 sin llave y con
  llave incorrecta, y 200 con la correcta, leyendo los planes guardados con el rol del entorno.
- Bandeja en la vista previa (`scripts/vigia-check-preview.mjs`, cuenta de prueba): la tarjeta pasa a «todavía
  estás a tiempo»; al guardar, «Mis planificaciones» muestra el aviso con la brecha de 6 h, la salida y «detectado
  al cambiar el plan»; la revisión programada no lo duplica; al aprobar la salida, el aviso desaparece.
- Regla de EventBridge: puesta un momento en `rate(1 minute)`, registró 2 invocaciones y 0 fallidas en CloudWatch;
  quedó de vuelta en `rate(1 hour)`, habilitada.
- `aws amplifygen3 db lint --env preview`: sin hallazgos.

**No probado.** Un aviso creado por la revisión programada (no por un cambio en pantalla) contra el backend
desplegado: ese camino solo está probado contra el backend local (Entrega 3).

**Pendientes.**

1. El rol `alinear-vigia-preview-amplify` (del intento de app separada) sigue sin uso; borrarlo requiere autorización.
2. Mientras Vigía ocupe `preview`, Community no tiene dónde ensayar cambios antes de producción. Si se despliega
   Community ahí de nuevo, la tabla `vigia_alerts` queda (las migraciones no se deshacen) y la regla horaria
   empezará a recibir 404: hay que deshabilitarla antes.
3. Editar el perfil de las personas; entrada directa al caso desde la portada; medición para el video.

**Despliegue.** Sí: entorno `preview` de la app `alinear-community`, despliegue `ys0t7yjvb3`. Producción, no.
