# Mascota al día

Software de turnos y recordatorios para veterinarias. Hoy es una demo para mostrar en visitas comerciales.

## Reglas del proyecto

- **Autoría:** ningún commit, push ni pull request lleva a Claude como coautor ni como autor. No agregar `Co-Authored-By`, "Generated with Claude Code" ni texto parecido.
- **Costo cero hasta la primera venta:** no sumar servicios, plugins ni APIs pagas.
- **Sin dependencias ni paso de build:** HTML, CSS y JavaScript plano. Tiene que abrir con doble clic en `index.html`.
- **Datos personales:** nunca subir al repo nombres, teléfonos ni datos reales de clientes. Los datos de ejemplo no llevan teléfono.
- **Idioma:** interfaz, documentación y nombres del dominio en español rioplatense (vos).

## Comandos

- Pruebas: `node --test`
- Programa de envío automático: `node servidor/servidor.js` (o doble clic en `iniciar.cmd`)

La interfaz nunca afirma un envío que no ocurrió. Las credenciales van solo en `.env`, que carga la persona: nunca en el chat, el código ni el repo.

El alcance y el contrato entre archivos están en `docs/PLAN.md`.
