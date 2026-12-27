# Llevar Mascota al día a producción

## Cómo está

| Etapa | Estado |
|---|---|
| 1. Errores chicos | Hecho |
| 2. Separar demo y producción | Hecho |
| 3. Base de datos y copias | Hecho |
| 4. Uso diario | Hecho |
| 5. Meta | El programa está listo. Falta la cuenta, que Meta apruebe las plantillas y un token de larga duración |
| 6. Salida | Usuarios, límites y guía hechos ([INSTALACION.md](INSTALACION.md)). Falta contratar el servidor y dos semanas de prueba con una veterinaria |

**Todavía no se pueden cargar clientes reales.** Antes hace falta, en este orden:

1. Consultar con un abogado la ley de datos personales (ver "Antes de cargar datos reales").
2. Conectar Meta y probar un envío, una respuesta y una baja de verdad.
3. Instalar en el servidor y restaurar una copia en otra computadora.
4. Probar en los celulares que se van a usar.

Después de construirlo hubo una segunda auditoría, con tres auditores independientes (servidor, pantallas y reglas). Encontró 26 fallas, algunas repetidas entre sí, y están corregidas. Las más serias:

- "Dame de baja" o "*BAJA*" no contaban como baja.
- Restaurar una copia después de un corte de luz dañaba la base restaurada.
- "Borrar cliente" dejaba sus mensajes guardados.
- Sin conexión, un choque de horario descartaba también los demás cambios.
- Un turno a medio cargar podía quedar a nombre de la mascota de otro cliente.

Lo que no se probó: un envío real por WhatsApp, un servidor real, un celular físico ni un lector de pantalla.

Quedó para después: duraciones por motivo, varios profesionales, un solo mensaje por dueño, estadísticas e importar clientes desde otra agenda.

Tres decisiones cambiaron al construirlo:

- La pantalla sigue trabajando con una copia de la agenda, pero manda **solo lo que cambió**, y lo de hace más de 400 días se archiva. Así se evita el límite de tamaño sin reescribir las reglas para el servidor.
- La cookie de sesión es `SameSite=Lax` y no `Strict`, para poder abrir la agenda desde un enlace guardado. Los pedidos que cambian datos se protegen además controlando de qué página vienen.
- Funciona desde Node 24. Se recomienda 24.15 o más nuevo.

---

# La auditoría que dio origen a esto

Del 27/12/2026, sobre el commit `fdb585b`: cuatro auditores independientes (seguridad, datos, negocio e interfaz). Los puntos marcados con ✔ se reprodujeron otra vez por separado; el resto se reprodujo o se leyó en el código en una sola auditoría. **Todo lo de las tablas ya está corregido**; se conserva para saber por qué se hizo cada cosa.

**Veredicto de ese día:** sirve para mostrar. Todavía no para cargar clientes reales: puede mezclar, bloquear o borrar sus datos.

## Qué está bien y se conserva

- `js/core.js`: reglas puras, sin dependencias y con pruebas.
- El envío: guarda antes de llamar a Meta, no repite, distingue "no salió" de "no sabemos", y nunca le escribe solo a un ejemplo.
- La firma del webhook, el control de `Host` y `Origin`, y los textos siempre como texto (no se encontró inyección).
- Contraste, foco, tamaño táctil y movimiento reducido.

## Bloqueantes

| # | Qué pasa | Dónde | |
|---|---|---|---|
| 1 | Cada día vuelve a crear 12 mascotas y 13 turnos falsos, mezclados con los reales y ocupando horarios. Con doble clic en `index.html` borra además el nombre del local. | `ejemplos.js`, `envios.js` `renovarDia` | ✔ |
| 2 | Un solo registro inválido invalida toda la agenda. Con el programa queda una copia, pero arranca de cero; con doble clic se pisa sin copia. Cambiar los horarios en una actualización lo provocaría. | `core.js` `cargar`, `app.js` `iniciarEstado` | ✔ |
| 3 | No hay copias de seguridad, y "Reiniciar demo" borra todo con una confirmación. | `app.js` `reiniciar` | |
| 4 | Al pasar los 3 MB (unos 14.000 turnos, o un cliente que manda cientos de mensajes largos) no guarda nada más, y la pantalla dice que se va a guardar después. | `servidor.js` `LIMITE_CUERPO` | ✔ el tamaño |
| 5 | No se puede cargar una vacuna aplicada ni su próxima fecha. Sin ejemplos, la sección diría siempre "Está todo al día". | `core.js`, `app.js` | ✔ |
| 6 | Si un cliente contesta "BAJA", el próximo recordatorio sale igual. Tampoco se registra que haya aceptado recibirlos. | `envios.js` `elegibles` | ✔ |

## Errores para corregir

| Qué pasa | Dónde | |
|---|---|---|
| Con la pestaña abierta de un día para otro, un cambio que coincide con un envío se descarta. `red.dia` nunca se actualiza. | `app.js` `abrirDesdeElPrograma` | ✔ en el código |
| Si la computadora estuvo apagada, el recordatorio no sale y nadie se entera. | `core.js` `programados` | ✔ |
| Con más de 50 ventas atrasadas, el tope diario deja afuera a los turnos de mañana. | `envios.js` `sincronizar` | ✔ |
| "Número equivocado" tocado por error prohíbe ese número para siempre. "Falleció" y "Cancela" tampoco tienen vuelta después de Deshacer. | `core.js` `estaMarcado` | ✔ el número |
| Al marcar el número desde el perfil, el turno sigue "avisado": corregido el teléfono, no se vuelve a avisar. Contradice el plan. | `core.js` `marcarTelefonoMal` | ✔ |
| Cargar un turno con el teléfono nuevo de un cliente duplica la mascota. | `core.js` `resolverMascota` | ✔ |
| Seleccionar texto en un campo y soltar afuera cierra la hoja y pierde lo escrito. | `app.js`, clic en `#hoja` | ✔ |
| Más de 200 mensajes sin vincular borran los más viejos sin avisar. | `envios.js` `MAX_MENSAJES` | ✔ |
| El webhook lee hasta 3 MB por conexión antes de mirar la firma, sin tope de conexiones. Importa al exponerlo a internet. | `servidor.js` `recibirAvisos` | |
| Las ventas y vacunas vencidas no se pueden descartar y se acumulan. | `core.js` `antiparasitarios` | |

**Velocidad:** con 20.000 turnos, armar la respuesta que la pantalla pide cada 3 segundos tarda entre 0,35 y 3 s, y mientras tanto el programa no atiende otra cosa. ✔ 0,67 s

## Lo que falta para el primer cliente

1. Clientes y mascotas: alta, edición, baja y búsqueda por nombre, dueño o teléfono. Un teléfono por dueño, con varias mascotas.
2. Vacunas: registrar la aplicada con su próxima fecha.
3. Días, horarios, corte del mediodía y feriados configurables.
4. Sobreturno y urgencia sin turno.
5. Marcar "vino" o "faltó".
6. Lista de pendientes: lo que no salió, lo dudoso y las cancelaciones que llegaron por WhatsApp.
7. Permiso y baja por cliente; exportar y borrar los datos de una persona.

Pueden esperar: duraciones por motivo, varios profesionales, un solo mensaje por dueño y estadísticas. Conviene preguntarle al primer cliente si trabaja con más de una agenda.

## Cómo implementarlo

### Dónde corre

| | En la computadora de la veterinaria | En un servidor propio |
|---|---|---|
| Recordatorios con la computadora apagada | No salen | Salen |
| Celular y notebook con la misma agenda | No | Sí |
| Respuestas de WhatsApp | Hace falta un túnel por local | Dirección fija con HTTPS |
| Copias y actualizaciones | Local por local | En un solo lugar |
| Sin internet | Se puede usar | No se puede usar |
| Costo | Cero | Mensual, bajo |
| Responsabilidad sobre los datos | Más del lado de la veterinaria | Más de quien da el servicio |

**Recomendación: un servidor propio, contratado recién con la primera venta.** Un producto que promete recordatorios no puede depender de que una notebook quede abierta. Hasta entonces se desarrolla y se prueba en esta computadora, sin costo.

Un servidor gratuito no alcanza para esto: Oracle, por ejemplo, avisa que puede frenar las máquinas gratuitas con poco uso.

### Cómo se arma

- **Node sin dependencias**, igual que hoy, detrás de HTTPS.
- **SQLite con `node:sqlite`**, que viene con Node, en lugar de reescribir un JSON entero. Pide Node 24.15 o más nuevo: ahí pasó de experimental a "candidato a versión final". Esta computadora tiene 24.13.
- **Un archivo de base por veterinaria.** Aísla a los clientes y hace simple copiar, exportar o borrar uno.
- **Cambios de a uno** (`crear turno`, `confirmar`, `registrar vacuna`) en lugar de mandar el estado completo. Elimina el límite de 3 MB, la fusión entre pestañas y buena parte de la lentitud.
- **`core.js` sigue siendo la única fuente de reglas** y se ejecuta también en el servidor.
- **Usuarios** con contraseña y sesión en cookie `HttpOnly`, `Secure` y `SameSite=Strict`; límite de intentos.
- **Migraciones numeradas**, con copia previa. Si algo no se puede leer, el programa frena y lo dice: nunca arranca vacío.
- **Copias** diarias y cifradas fuera del servidor, con una restauración probada antes de cargar datos reales.
- **La demo queda aparte:** los ejemplos y "Reiniciar" existen solo en ella.

### Etapas

Cada una termina con sus pruebas y algo que se puede usar.

1. **Errores chicos.** Los de la tabla que no dependen de cómo se guarda: pestaña de un día para otro, hoja que se cierra, tope de envíos, número equivocado, turno que queda avisado.
2. **Separar demo y producción.** Producción arranca vacía, sin ejemplos ni reinicio.
3. **Base de datos.** SQLite, cambios de a uno, migraciones, copias y restauración.
4. **Uso diario.** La lista "Lo que falta para el primer cliente".
5. **Meta.** Cuenta, plantillas aprobadas, token de larga duración, permiso y baja.
6. **Salida.** Servidor, HTTPS, usuarios, límites del webhook, alertas y dos semanas de prueba con una veterinaria antes de cobrar.

Las etapas 1 a 4 no tienen costo y no dependen de Meta.

## Antes de cargar datos reales

- **WhatsApp exige permiso previo** del cliente para los mensajes que inicia la veterinaria y obliga a respetar las bajas: [guía de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in).
- **Ley 25.326 de datos personales:** revisar con un abogado la inscripción de la base ante la AAIP, el aviso de privacidad, el contrato entre la veterinaria y quien da el servicio, y el uso de proveedores del exterior. [Obligaciones según la AAIP](https://www.argentina.gob.ar/node/53779). Esto no es asesoramiento legal.
- **Tipografía:** incluirla en el proyecto en lugar de pedirla a Google en cada apertura.

## Fuentes técnicas

- [SQLite en Node 24](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)
- [Recursos gratuitos de Oracle](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)
