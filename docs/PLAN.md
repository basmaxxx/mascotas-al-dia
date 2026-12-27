# Plan de la demo

> Este documento cuenta la demo tal como se fue armando. Lo que cambió al preparar la versión de producción está al final, en "Producción", y vale por sobre lo anterior.

## Objetivo

Que un veterinario vea la demo 3 a 5 minutos en el mostrador y acepte una segunda reunión.
Se muestra en celular y notebook. Estilo clínico y prolijo. La protagonista es la recepcionista: el sistema no la reemplaza, le simplifica la carga.

## Recorrido que se muestra

1. La recepcionista carga un turno ficticio en menos de 30 segundos.
2. Toca "Enviar recordatorio": se abre WhatsApp (`https://wa.me/...`) con el mensaje escrito y la persona lo envía.
3. El veterinario lo recibe en su teléfono y contesta. La respuesta llega al WhatsApp de quien muestra la demo.
4. La recepcionista marca la respuesta con un toque y la agenda se actualiza.

## Pantallas

1. **Agenda:** turnos de un día (Hoy, Mañana, anterior/siguiente), con estado. Muestra cuántos turnos de mañana faltan avisar.
2. **Nuevo turno:** día y horarios libres arriba; después dueño, teléfono, mascota y motivo. Solo eso. Los horarios ocupados no se pueden elegir.
3. **Vacunas:** vencidas y por vencer (30 días), con "Avisar" y "Dar turno".
4. **Antiparasitarios:** ventas de pipetas y comprimidos, con su recordatorio (ver la sección propia).
5. **Perfil de la mascota:** se abre tocando su nombre en cualquier lista.

Más un panel de **Ajustes de la demo**: nombre de la veterinaria, teléfono de prueba y "Reiniciar demo".

## Reglas

- **Nunca afirmar que un mensaje se envió.** Al tocar el enlace se abre WhatsApp; después la app pregunta "¿Lo enviaste?" y recién con "Sí" pasa a `avisado`.
- El enlace a WhatsApp es un `<a href target="_blank" rel="noopener">` real, no `window.open`. Hay además un botón "Copiar mensaje".
- **Mascotas de ejemplo sin teléfono propio.** Sus mensajes van al "teléfono de prueba". Si no está cargado, se pide en ese momento. Así ningún ejemplo le escribe a un desconocido.
- **Reiniciar demo** borra todo, incluidos los teléfonos y el borrador del formulario, y vuelve a los ejemplos. Pide confirmación dentro de la página.
- Los datos quedan en `localStorage` del dispositivo, siempre con `try/catch`; si falla, la app funciona igual en memoria.
- Prohibido `alert`, `confirm`, `prompt`, `window.open` y descargas: la página también corre en un marco restringido.
- Todo texto ingresado se muestra como texto, nunca como HTML.
- Fechas siempre locales, `'AAAA-MM-DD'`; nunca `toISOString()` ni `new Date('AAAA-MM-DD')`.
- Los ejemplos se generan en relación con el día de hoy, para que la demo nunca se vea vieja ni vacía, tampoco un domingo.
- No dar consejos médicos ni inventar resultados. Una línea discreta aclara "Datos de ejemplo".

## Respuestas del cliente a un turno

| Respuesta | Efecto |
|---|---|
| `confirma` | Estado `confirmado` |
| `reprograma` | Elige otro día y hora; estado `reprogramado`; libera el horario anterior; se puede volver a avisar |
| `cancela` | Estado `cancelado`; libera el horario y sugiere a quién ofrecérselo |
| `pregunta` | Guarda una nota; no cambia el estado |
| `llega_tarde` | Guarda una nota; no cambia el estado |
| `no_contesta` | Guarda una nota; sigue `avisado` y permite volver a avisar |
| `numero_equivocado` | Marca el teléfono para corregir; el turno vuelve a `pendiente`; no se puede avisar hasta corregirlo |
| `fallecio` | La mascota queda inactiva; se cancelan sus turnos futuros y se frenan todos sus avisos. Tono sobrio; no sugiere ofrecer el horario en ese momento |

Toda acción que cambia datos se puede deshacer (último cambio).

## Archivos y responsables

| Archivo | Responsable |
|---|---|
| `js/core.js`, `js/ejemplos.js`, `tests/core.test.js` | Subagente Lógica |
| `index.html`, `css/estilos.css`, `js/app.js` | Subagente Pantallas |

Scripts clásicos (no módulos, para que funcione con doble clic), en este orden: `core.js`, `ejemplos.js`, `app.js`.
`core.js` define `globalThis.Core` y `ejemplos.js` define `globalThis.Ejemplos`; ambos exportan también con `module.exports` cuando existe.

## Contrato

### Estado

```js
{
  version: 1,
  local: 'Tu veterinaria',
  telefonoPrueba: '',              // tal como se escribió
  borrador: null,                  // formulario de turno sin guardar, o null
  mascotas: [{ id, nombre, especie: 'perro'|'gato'|'otro', dueno, telefono, // '' si no tiene
               ejemplo: true|false, activa: true|false, telefonoMal: false }],
  turnos: [{ id, mascotaId, motivo, fecha, hora,       // 'AAAA-MM-DD', 'HH:MM'
             estado: 'pendiente'|'avisado'|'confirmado'|'reprogramado'|'cancelado',
             avisos: 0, notas: [{ tipo, texto }] }],
  preventivos: [{ id, mascotaId, tipo: 'vacuna'|'pipeta'|'desparasitacion',
                  producto, vence, avisos: 0 }]
}
```

### `Core` (funciones puras: devuelven un estado nuevo y nunca modifican el recibido)

Las que validan devuelven `{ ok: true, estado, ... }` o `{ ok: false, errores: { campo: 'mensaje' } }`.

```js
Core.HORARIOS                              // ['09:00', '09:30', ... '18:30']
Core.MOTIVOS                               // ['Consulta', 'Vacunación', 'Control', 'Peluquería', 'Cirugía', 'Pipeta y desparasitación']
Core.hoy(ahora = new Date())               // 'AAAA-MM-DD' local
Core.sumarDias(fecha, n)
Core.diasEntre(desde, hasta)               // entero, a prueba de cambios de hora
Core.fechaLarga(fecha)                     // 'sábado 26 de diciembre'
Core.normalizarTelefono(texto)             // { ok, numero } listo para wa.me, o { ok: false, error }
Core.telefonoDestino(estado, mascotaId)    // { ok, numero } | { ok: false, motivo: 'falta_prueba'|'telefono_mal'|'invalido'|'inactiva' }
Core.enlaceWhatsApp(numero, mensaje)       // https://wa.me/<numero>?text=<codificado>
Core.mensajeTurno(estado, turnoId)
Core.mensajePreventivo(estado, preventivoId)
Core.mensajeHueco(estado, mascotaId, fecha, hora)
Core.turnosDelDia(estado, fecha)           // ordenados por hora, incluye cancelados al final
Core.horariosLibres(estado, fecha, ahora = new Date(), exceptoTurnoId = null) // sin ocupados ni ya pasados
Core.sinAvisar(estado, fecha)              // pendientes o reprogramados sin aviso vigente, de mascotas activas
Core.crearTurno(estado, { dueno, telefono, mascota, motivo, fecha, hora, mascotaId }, ahora)  // → turnoId; reutiliza mascotaId o la misma mascota+teléfono
Core.marcarAvisado(estado, tipo, id)       // tipo: 'turno' | 'preventivo'
Core.registrarRespuesta(estado, turnoId, respuesta, datos, ahora) // datos: { fecha, hora } o { texto }
Core.candidatosHueco(estado, fecha, hora, ahora) // hasta 3 [{ mascotaId, razon }]: preventivos vencidos o próximos, sin turno futuro
Core.corregirTelefono(estado, mascotaId, telefono)
Core.preventivos(estado, tipos, ahora)     // [{ ...preventivo, mascota, dias, situacion: 'vencida'|'proxima'|'con_turno' }], hasta 30 días, más urgente primero
Core.cargar(texto)                         // JSON guardado → estado válido, o null si está roto o es de otra versión
```

`reprogramado` conserva `avisos` en 0 hasta volver a avisar; al avisar pasa a `avisado`.
Un turno `cancelado` o de una mascota inactiva no admite respuestas ni avisos.

### `Ejemplos`

```js
Ejemplos.crear(ahora = new Date())   // estado inicial completo: 12 mascotas de ejemplo, sin teléfono
```

Hoy y mañana con 5 o 6 turnos cada uno y estados variados; al menos 3 de mañana sin avisar; 5 vacunas y 5 pipetas/desparasitaciones entre vencidas y próximas.

### Teléfonos argentinos

El resultado para WhatsApp es `549` + código de área + número (10 dígitos). Tienen que dar `5491155551234`:
`11 5555-1234`, `15 5555 1234`, `5555-1234`, `011 15 5555-1234`, `+54 9 11 5555 1234`, `54 11 5555 1234`, `0054 9 11 5555-1234`.
Interior: `0351 15 555-1234` da `5493515551234`. Un número con `+` y otro país se respeta (8 a 15 dígitos).

## Diseño

Blanco dominante, petróleo profundo `#0a4a55` como color de soporte y coral `#e8503a` solo para lo urgente o la acción principal pendiente. Tipografía Schibsted Grotesk (Google Fonts) con alternativa del sistema. Siempre en claro, aunque el equipo esté en modo oscuro: el estilo clínico es parte de la presentación.
Celular: navegación inferior, una columna. Notebook: navegación lateral y formulario junto a la agenda.
Objetivos táctiles de 44 px, campos de 16 px, foco visible, nada menor a 13 px, sin desplazamiento horizontal a 360 px, `prefers-reduced-motion`. Sin emojis como íconos, sin sombras pesadas, sin degradados. El estado nunca se comunica solo con color.

Transiciones: las de transitions.dev, cerca de un 40 % más lentas. Los tiempos están juntos al principio de `css/estilos.css`. Lo que llega solo y no cambió no se anima.

## Cambios al contrato después de la auditoría

- `Core.LOCAL_INICIAL` es `'Tu veterinaria'`. Mientras el local siga así, la interfaz pide el nombre antes del primer envío.
- `numero_equivocado` marca todas las mascotas con ese mismo destino: todos los ejemplos, o las propias con igual número normalizado.
- `Core.corregirTelefono` rechaza el mismo número que estaba marcado como equivocado (`errores.telefono`). Al corregir una mascota propia solo cambia esa.
- `Core.marcarAvisado(estado, tipo, id, ahora)` rechaza un turno que ya pasó (`errores.turno`).
- `Core.yaPaso(fecha, hora, ahora)` queda pública.
- `Core.crearTurno` actualiza `dueno` con lo escrito al reutilizar una mascota propia.
- `fallecio` vacía `borrador` si era de esa mascota.
- `Ejemplos.renovar(estado, ahora)` vuelve a crear los ejemplos con fecha de hoy. Conserva lo cargado a mano; descarta los turnos de ejemplo que choquen con uno cargado. Vacía `local`, `telefonoPrueba` y `borrador`: si no, la visita siguiente podría escribirle al veterinario anterior o mostrar su nombre.
- Al abrir otro día se renueva solo. Si quedan mascotas cargadas a mano, se avisa y se ofrece reiniciar.

## Antiparasitarios

La recepcionista registra la venta en el perfil de la mascota. El producto dura 1, 2 o 3 meses. El recordatorio corresponde **3 días antes** de que se cumpla ese plazo, contado desde la fecha de venta.

### Datos

Los `preventivos` de tipo `pipeta` y `desparasitacion` suman tres campos: `venta` (fecha o `null`), `meses` (1, 2, 3 o `null`) y `vigente` (`true`/`false`). `vence` es `venta` + `meses`. Las vacunas llevan `venta: null, meses: null, vigente: true`. La versión sigue en 1: `Core.cargar` completa esos campos en lo ya guardado.

Una venta nueva reemplaza a la anterior de la misma mascota y el mismo tipo: la vieja queda con `vigente: false` como historial, y deja de generar avisos.

### Contrato

```js
Core.DURACIONES                            // [1, 2, 3]
Core.DIAS_ANTES                            // 3
Core.sumarMeses(fecha, n)                  // 31/01 + 1 = 28/02 o 29/02
Core.registrarVenta(estado, { mascotaId, mascota, dueno, telefono, tipo, producto, meses, fecha }, ahora)
  // { ok, estado, mascotaId, preventivoId } | { ok: false, errores: { mascota, dueno, telefono, tipo, meses, fecha } }
  // Misma regla que crearTurno para mascota existente, de ejemplo o nueva. producto es opcional.
  // La fecha no puede ser futura ni de hace más de 3 meses.
Core.fechaAviso(preventivo)                // antiparasitario: vence - 3 días; vacuna: null
Core.antiparasitarios(estado, ahora)       // [{ ...preventivo, mascota, dias, aviso, situacion }], solo vigentes de mascotas activas
  // situacion: 'avisar' (llegó la fecha de aviso y no se avisó) | 'avisado' | 'programado' (todavía no llega)
  // orden: avisar, avisado, programado; adentro, lo más próximo primero
Core.programados(estado, ahora)            // cola para el envío automático: [{ tipo: 'turno'|'preventivo', id, mascotaId, fecha, listo }]
  // turnos pendientes o reprogramados: el día anterior; antiparasitarios: fechaAviso. Sin los ya avisados, pasados, inactivos o cancelados.
Core.perfil(estado, mascotaId, ahora)      // { mascota, turnos, vacunas, ventas } ; ventas con historial, la más nueva primero
```

`Core.mensajePreventivo` para una venta menciona la mascota, el producto y la fecha en que se cumple, y pregunta si le guardan otro. Sin consejo médico. Si ya se cumplió, lo dice en pasado.
Los candidatos para un hueco siguen usando solo preventivos vigentes.

Reglas sumadas después de la segunda auditoría:

- Una venta con fecha anterior a la vigente del mismo tipo entra directo al historial (`vigente: false`) y no la reemplaza. `registrarVenta` devuelve además `vigente`. `Core.ventaVigente(estado, mascotaId, tipo)` devuelve la vigente o `null`.
- Marcar un número como equivocado pone `avisos: 0` en los preventivos vigentes de las mascotas marcadas: nadie recibió esos avisos.
- Una mascota nueva con un número ya marcado como equivocado hereda `telefonoMal: true`.
- `Core.marcarTelefonoMal(estado, mascotaId)` y `Core.registrarFallecimiento(estado, mascotaId, ahora)` hacen lo mismo que las respuestas `numero_equivocado` y `fallecio`, sin necesitar un turno. Devuelven `{ ok, estado }`. El perfil ofrece las dos.

### Pantalla

- "Registrar venta" es la acción principal. Se elige una mascota ya cargada buscándola por nombre o dueño, o se carga una nueva. Después: tipo, duración (1, 2 o 3 meses), producto (opcional) y fecha (hoy por defecto).
- Antes de guardar se ve el resultado: "Se cumple el 26 de enero. Recordatorio: 23 de enero."
- Grupos: Para avisar, Avisados y Programados. El contador de la navegación cuenta los que hay que avisar.
- El perfil muestra dueño, teléfono, ventas con historial y próximo recordatorio, vacunas y turnos, con "Registrar venta" y "Dar turno".
- Nombre en la navegación: "Antiparasitarios" en notebook y "Pipetas" en celular. El hash sigue siendo `#pipetas`.
- **Honestidad:** mientras no haya un servicio conectado, la pantalla no dice que el mensaje "se manda solo" ni que "se envió". Muestra la fecha del recordatorio y, cuando llega, "Para avisar".

## Envío automático

Un programa en Node, sin dependencias, sirve la app en la notebook, revisa `Core.programados` y manda cada recordatorio por la API oficial de WhatsApp (Graph API v27.0). Sin ese programa, la app funciona como siempre, con envío por botón, y nunca dice que algo se manda solo.

### Archivos

| Archivo | Qué hace | Responsable |
|---|---|---|
| `servidor/servidor.js` | Arranca todo: app + API en `127.0.0.1:8787`, webhook en `127.0.0.1:8788` | Lógica |
| `servidor/envios.js` | Decide qué se manda, cuándo y qué hacer con cada resultado. Puro y probado | Lógica |
| `servidor/meta.js` | Llamadas a Meta, firma y lectura del webhook, errores en criollo | Lógica |
| `servidor/plantillas.js` | Textos de las plantillas. `node servidor/plantillas.js crear` / `estado` | Lógica |
| `tests/servidor.test.js` | Pruebas con un Meta simulado en un puerto local | Lógica |
| `iniciar.cmd` | Doble clic: arranca el programa y abre la app | Lógica |
| `js/app.js`, `css/estilos.css`, `index.html` | Conexión de la interfaz | Pantallas |

`.env` (ver `.env.example`) y `datos/` (estado y registro) están en `.gitignore`.

### Reglas de envío

- `MODO=simulado` por defecto. En `meta`, si falta un dato obligatorio, no envía y explica qué falta.
- **Nunca se envía solo a una mascota de ejemplo**, tampoco al teléfono de prueba.
- Solo lo que está `listo` en `Core.programados`, entre `HORA_DESDE` y `HORA_HASTA`, con el nombre del local cargado.
- Espera 15 segundos desde que aparece en la cola, para que "Deshacer" llegue a tiempo. Antes de enviar vuelve a leer el estado.
- **Nunca dos veces lo mismo.** Clave de envío: tipo + id + mascota + fecha y hora (turno) o vencimiento (venta). Se guarda `enviando` en disco antes de llamar a Meta. Si el programa se corta ahí, queda `dudoso` y no se reintenta solo.
- Reintenta con espera creciente, hasta 3 veces, solo si Meta respondió con un error temporal (1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004). Si se cortó la conexión sin respuesta queda `dudoso`. El resto queda `fallido` con el motivo.
- Un antiparasitario cumplido hace más de 7 días no se manda solo. Tope de 50 envíos por día.
- Si un número `549…` da el error 131030 (no está en la lista de prueba), prueba una sola vez con `54` + área + `15` + número. La documentación de Meta no aclara el formato argentino.
- Al aceptar Meta el mensaje, se aplica `Core.marcarAvisado`. "Aceptado" no es "entregado": eso lo dice el webhook. Los estados no retroceden.
- El token no se muestra, no se registra ni llega al navegador. El registro no guarda teléfonos ni textos de mensajes enviados.

### Plantillas (`es_AR`, `UTILITY`)

`recordatorio_turno`, con botones `Confirmo`, `Cambiar horario`, `Cancelar`:
> Hola, {{1}}. Te escribimos de {{2}}. Te recordamos el turno de {{3}}: {{4}} a las {{5}}. Motivo: {{6}}. ¿Nos confirmás?

`recordatorio_antiparasitario`, con botones `Coordinar`, `Ya lo resolví`:
> Hola, {{1}}. Te escribimos de {{2}}. Según nuestra agenda, la fecha para {{3}} de {{4}} es el {{5}}. Cualquier duda, respondé este mensaje.

El segundo texto evita ofrecer productos: Meta clasifica como marketing lo que invita a comprar. La categoría final la decide Meta.

### Respuestas (webhook)

- Solo `GET` y `POST /webhook`, en su propio puerto: es lo único que se expone a internet. La app y sus datos nunca.
- Verificación con `META_VERIFY_TOKEN`. Firma `X-Hub-Signature-256`: HMAC-SHA256 del cuerpo crudo con `META_APP_SECRET`, comparada en tiempo constante. Sin firma válida o sin secreto configurado se rechaza. Límite de 3 MB.
- Meta repite avisos: se descartan por id de mensaje.
- Se vincula por `context.id` con el envío. Un texto `1`, `2` o `3` sin contexto se vincula al último turno enviado a ese número.
- `Confirmo` → `confirma`. `Cancelar` → `cancela`. `Cambiar horario` y cualquier otro texto → nota `pregunta`, para que siga una persona. Si el turno cambió después del envío, solo deja nota. Las respuestas a una venta quedan en `respuesta` del envío.

### API local

Rechaza pedidos cuyo `Host` no sea `127.0.0.1` o `localhost`, o con un `Origin` ajeno. Nunca sirve `.env`, `datos/`, `servidor/` ni `.git`.

```
GET /api/estado → { rev, estado, envio }
PUT /api/estado   { rev, estado } → 200 { rev } | 409 { rev, estado, envio } | 400
envio = { modo: 'simulado'|'meta', problema: null|'texto', respuestas: true|false,
          envios: { '<tipo>:<id>': { estado, cuando, error, respuesta } } }
estado del envío: 'espera'|'enviando'|'aceptado'|'entregado'|'leido'|'fallido'|'dudoso'
```

`envios` muestra solo el último envío que corresponde al turno o venta tal como está hoy. El programa valida el estado con `Core.cargar`. Al cambiar el día renueva los ejemplos con `Ejemplos.renovar`, pero **conserva el nombre del local**: acá no es una visita suelta. Si el estado nuevo no tiene ninguna mascota cargada a mano (Reiniciar), vacía también el registro de envíos.

### Reglas sumadas después de la auditoría

- Un envío en `espera` nunca tapa a uno anterior que salió o pudo haber salido: con la misma clave no se vuelve a encolar.
- El registro se vacía solo al Reiniciar (sin mascotas propias **y** con el nombre inicial del local), no al deshacer la única carga.
- Un número marcado como equivocado no vuelve a usarse para ninguna mascota: al corregir o dar un turno con ese número se rechaza con un error claro.
- **Lo que se simuló no sale solo después.** Al pasar a `MODO=meta`, lo ya simulado queda con estado `simulado` y solo se manda por botón.
- Las respuestas llevan la hora de Meta. Sin contexto, se vinculan solo con envíos anteriores al mensaje; `1`, `2` y `3` valen solo si lo último enviado a ese número fue un turno. Una respuesta más vieja que la última aplicada deja nota, no cambia el turno.
- Ningún mensaje de un cliente se pierde. Las respuestas a una venta se acumulan en `respuesta`, y lo que no se pudo vincular va a `envio.mensajes`: `[{ id, cuando, de, texto }]`. `POST /api/mensajes/visto { id }` lo saca de la lista.
- Los problemas de cuenta que llegan por webhook también frenan la cola.

### Interfaz con el programa conectado

- Se detecta solo en `http://127.0.0.1` o `localhost`. En cualquier otro lado no se consulta nada.
- El estado vive en el programa, no en `localStorage`. Consulta cambios cada 3 segundos, sin pisar lo que se está escribiendo ni cerrar una hoja en uso. Ante un 409, toma el estado nuevo y avisa que se actualizó.
- Un indicador discreto dice "Envío automático activado", "Simulación: no sale ningún mensaje" o el problema.
- Cada fila dice lo que pasó de verdad: "Se manda en unos segundos", "Enviado 10:02", "Entregado", "Leído", "No se pudo enviar: motivo" o "No sabemos si salió. Revisalo antes de volver a avisar". En simulación: "Simulado 10:02".
- El envío por botón sigue disponible como respaldo.
- Si el programa se corta, se avisa y no se pierden los cambios hechos en pantalla.

## Auditoría

Dos auditores que no escribieron el código, solo lectura: uno de lógica, privacidad y cumplimiento del plan; otro de experiencia, accesibilidad y celular. Cada hallazgo lleva archivo, línea, cómo reproducirlo y gravedad. Se corrigen los importantes y se vuelve a verificar.

## Producción

Lo decidido y lo que falta está en [PRODUCCION.md](PRODUCCION.md); cómo se instala, en [INSTALACION.md](INSTALACION.md).

### Demo y producción

`USO` en `.env` elige entre `demo` (por defecto) y `produccion`. Cada una tiene su base: `datos/demo.db` y `datos/veterinaria.db`. Una base de una no se abre con la otra.

| | Demo | Producción |
|---|---|---|
| Datos iniciales | Mascotas de ejemplo, renovadas cada día | Vacía |
| Reiniciar y teléfono de prueba | Sí | No existen |
| Usuario y contraseña | No | Sí |
| Permiso del cliente | No se pide | Obligatorio para que un aviso salga solo |
| Copias de seguridad | No | Una por día |

### Archivos sumados

| Archivo | Qué hace |
|---|---|
| `servidor/base.js` | SQLite: tablas, migraciones numeradas, archivado. Si algo no se puede leer, frena |
| `servidor/copias.js` | Copia diaria, copia externa cifrada, probar y restaurar |
| `servidor/acceso.js`, `servidor/usuarios.js` | Contraseñas, sesiones, límite de intentos; alta desde la consola |
| `entrar.html`, `js/entrar.js` | Pantalla para entrar |
| `tests/reglas.test.js`, `tests/produccion.test.js` | Pruebas de todo lo anterior |
| `tests/pantallas.test.js`, `tests/apoyo/pantalla.js` | Ejecutan `js/app.js` sin navegador contra un programa en memoria: varias pantallas a la vez, cortes y choques |

### Datos nuevos en el estado

La versión sigue en 1 y los campos son opcionales, para poder leer lo ya guardado.

```js
permisos: [{ id: '5491155551234', estado: 'acepta'|'baja', cuando: 'AAAA-MM-DD', origen: 'mostrador'|'whatsapp' }],
horario: { paso: 30, dias: [[['09:00','13:00'],['16:00','20:00']], … 7 desde el domingo], feriados: ['AAAA-MM-DD'] },
// en un turno: sobreturno: true · asistio: true | false
```

Sin `horario`, se atiende todos los días de 9 a 19. Un sobreturno no ocupa el horario de nadie.

### Reglas

- Una baja frena todo lo que sale solo y también el botón, hasta que alguien anote que volvió a aceptar. Vale para el teléfono, no para la mascota.
- Las vacunas también se avisan solas, una semana antes de la fecha.
- Si existe la misma mascota con otro teléfono, no se duplica: se pregunta si es la misma.
- Borrar un cliente borra sus mascotas, turnos, ventas, vacunas, envíos y mensajes. No se puede deshacer. En las copias siguen hasta que se renuevan.
- Si dos pantallas chocan, se descarta solo lo que choca y se dice qué fue.
- Una venta o vacuna descartada a mano no vuelve a valer aunque se borre la siguiente.
- Restaurar una copia conserva los usuarios de hoy y cierra todas las sesiones.
- Producción no empieza de cero si falta la base y hay copias.
- Lo de hace más de 400 días se archiva: no viaja con la agenda y se ve desde el perfil.

### API

Reemplaza a la de "API local". Con `USO=produccion`, todo salvo entrar y `/salud` responde 401 sin sesión.

```
GET  /api/estado            → { rev, estado, envio, programa } ; admite If-None-Match (304)
POST /api/cambios           { rev, cambios, olvidar? } → 200 { rev } | 409 { …lo actual } | 400 { error }
POST /api/visto             { id }   // saca un mensaje o una novedad de la lista
GET  /api/historial?mascota=m1 → { turnos, preventivos }   // lo archivado
POST /api/entrar            { usuario, clave }
POST /api/salir
POST /api/clave             { actual, nueva }
GET  /salud                 → 200 | 503

programa  = { uso, usuario, copia: { problema, afuera } | null }
novedades = [{ id, tipo, cuando, item: 'turno:t14' | null, de }]
tipo: 'cancelo'|'cambiar'|'pregunta'|'respondio'|'baja'|'no_salio'|'dudoso'|'perdido'
```

`cambios` es lo que devuelve `Core.diferencias(anterior, nuevo)`: solo lo que cambió. El programa lo aplica con `Core.aplicarCambios` y vuelve a validar.
