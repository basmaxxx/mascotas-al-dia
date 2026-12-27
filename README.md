# Mascota al día

Turnos y recordatorios por WhatsApp para veterinarias. Tiene dos usos separados: la **demo**, con mascotas de ejemplo, y **producción**, que arranca vacía y pide usuario y contraseña.

## Usarla con envío por botón

Abrí `index.html` con doble clic. No hay que instalar nada.

Los recordatorios se abren en tu WhatsApp y los enviás vos. Las respuestas llegan a tu WhatsApp y se marcan a mano en la agenda.

## Usarla con envío automático

Hace falta [Node.js](https://nodejs.org) 24 o más nuevo. Hacé doble clic en `iniciar.cmd` y dejá esa ventana abierta: mientras está abierta, el programa manda solo los recordatorios que tocan.

Arranca en **modo simulado**: muestra todo el recorrido, pero no sale ningún mensaje. Para mandar mensajes de verdad hay que conectar una cuenta de Meta, con los pasos de [docs/META.md](docs/META.md).

Los datos de este modo quedan en la carpeta `datos/` de esta computadora. No se comparten con la versión de `index.html` ni se suben al repo.

## Usarla con una veterinaria de verdad

Los pasos están en [docs/INSTALACION.md](docs/INSTALACION.md): usuarios, servidor, copias de seguridad y qué comprobar antes de cobrar.

## Antes de cada visita

**Ajustes → Reiniciar demo.** Borra el nombre del local y los teléfonos cargados.

## Pruebas

```
node --test
```

El alcance está en [docs/PLAN.md](docs/PLAN.md). Lo que falta para salir a producción, en [docs/PRODUCCION.md](docs/PRODUCCION.md).

La tipografía Schibsted Grotesk se distribuye con licencia OFL: [css/tipografia-licencia.txt](css/tipografia-licencia.txt).
