# Conectar WhatsApp: cuenta de prueba en Meta

Estos pasos los hacés vos, con tu cuenta. Las claves van solo en el archivo `.env` de esta carpeta: no las pegues en el chat, en un mail ni en el repo.

Los nombres de los botones pueden aparecer en español o cambiar un poco.

## 1. Crear la app

1. Entrá a [developers.facebook.com/apps](https://developers.facebook.com/apps) con tu cuenta de Facebook. La primera vez te pide registrarte como desarrollador y verificar un celular.
   - Si dice que primero agregues el número en el Centro de cuentas: abrí [accountscenter.facebook.com](https://accountscenter.facebook.com), tocá tu cuenta, después tu mail, **Agregar o editar información de contacto** y **Agregar número de celular**. Tiene que quedar confirmado con el código.
2. Tocá **Create App**. Poné un nombre, por ejemplo "Mascota al dia prueba", y tu mail.
3. Elegí **Connect with customers through WhatsApp** y tocá **Next**.
4. Elegí un portfolio comercial o creá uno nuevo.
5. Revisá, confirmá y tocá **Create app**.

## 2. Mandarte el primer mensaje desde Meta

1. Tocá **Start using the API**. Se abre **API Setup**.
2. Tocá **Create a WhatsApp Business account** y seguí los pasos. Meta crea solo un número de prueba.
3. Tocá **Generate access token**.
4. En **From**, dejá el número de prueba. En **To**, agregá tu celular.
5. Tocá **Send message**.

Si el mensaje te llega, la cuenta funciona. Si no llega, frená acá y revisemos.

Si en algún paso te pide una tarjeta, no la cargues todavía: la documentación que revisamos no dice que haga falta para la prueba.

## 3. Guardar los datos en `.env`

Copiá `.env.example`, llamalo `.env` y completá:

| En `.env` | Dónde está |
|---|---|
| `META_TOKEN` | El token que generaste recién |
| `META_PHONE_NUMBER_ID` | API Setup, junto al número de prueba |
| `META_WABA_ID` | API Setup, identificador de la cuenta de WhatsApp Business |

Dejá `MODO=simulado` por ahora.

El token de esta pantalla vence en pocas horas. Sirve para probar; para usarlo todos los días hay que crear uno más largo (paso 6).

## 4. Crear los mensajes

Abrí la carpeta del proyecto en el Explorador, escribí `powershell` en la barra de direcciones y apretá Enter. En esa ventana corré:

```
node servidor/plantillas.js crear
node servidor/plantillas.js estado
```

El primero manda los dos textos a revisión de Meta: el de los turnos y el de vacunas y antiparasitarios. Los dos terminan con "Respondé BAJA para no recibir más avisos.", que el programa atiende solo. La revisión puede tardar hasta 24 horas. El segundo dice si ya están aprobados. No está confirmado que la cuenta de prueba acepte plantillas propias: si las rechaza, lo vemos con el error que devuelva.

## 5. Probar el envío solo

1. En `.env`, cambiá a `MODO=meta`.
2. Si el programa estaba abierto, cerrá su ventana. Si no, sigue con el modo anterior.
3. Doble clic en `iniciar.cmd`. Se abre la app.
4. Poné el nombre de la veterinaria en Ajustes.
5. Cargá un turno para mañana con **el mismo celular que agregaste en Meta**. En producción, elegí además "Sí, acepta": sin permiso no se le manda nada.
6. A los 15 segundos sale solo.

Lo que ya habías simulado no sale solo: cargá un turno nuevo.

La notebook tiene que estar prendida y con la ventana del programa abierta. El envío respeta el horario de `HORA_DESDE` y `HORA_HASTA`.

## 6. Después de que funcione

- **Token de larga duración:** Business Settings → System users → Add → Assign Assets → Generate token, con los permisos `business_management`, `whatsapp_business_messaging` y `whatsapp_business_management`.
- **Recibir respuestas:** hace falta una dirección pública con HTTPS que apunte solo al puerto 8788. Con la instalación en un servidor ya la tenés ([INSTALACION.md](INSTALACION.md)). En `.env` van `META_APP_SECRET` (App settings → Basic) y `META_VERIFY_TOKEN` (una palabra larga que inventás). En Meta se carga esa dirección terminada en `/webhook` y la misma palabra. Sin esto los mensajes salen, pero en la app quedan en "Enviado": no se ven "Entregado", "Leído", las fallas posteriores ni las respuestas, que **tampoco llegan a tu WhatsApp personal**.
- **Clientes reales:** número propio, costo por mensaje entregado y permiso de cada cliente para recibir avisos. No uses el número de prueba con clientes.
