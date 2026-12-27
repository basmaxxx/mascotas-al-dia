# Instalar Mascota al día para una veterinaria

Para mostrar la demo no hace falta nada de esto: alcanza con [README.md](../README.md).

Esta guía es para el día en que haya un cliente. Hay dos formas:

- **A. En un servidor propio (recomendada).** Los recordatorios salen aunque la notebook esté apagada, y el celular y la notebook ven la misma agenda. Tiene un costo mensual.
- **B. En una computadora de la veterinaria.** No cuesta nada, pero solo sirve en esa computadora y los recordatorios salen únicamente mientras está prendida, con la ventana abierta.

La instalación en un servidor está escrita a partir de la documentación de cada programa. **Todavía no se probó en un servidor real**: hacelo primero con datos inventados.

## Lo que necesitan las dos

- **Node.js 24.** Conviene la última versión 24: desde la 24.15 la base de datos que trae Node dejó de ser experimental.
- **Una carpeta por veterinaria**, con su propio `.env` y sus datos. Nunca se comparten.
- **Usuarios**, uno por persona. Se crean desde la consola; la contraseña no se ve al escribirla:

```
node servidor/usuarios.js crear recepcion
node servidor/usuarios.js clave recepcion
node servidor/usuarios.js borrar recepcion
node servidor/usuarios.js listar
```

`clave` cambia la contraseña y cierra las sesiones abiertas de ese usuario. Sirve también si se pierde un celular.

## Las claves de `.env`

Copiá `.env.example` como `.env`. Lo carga la persona responsable: nunca va en el chat, en un mail ni en el repo.

| Clave | Para qué |
|---|---|
| `USO` | `demo` (con ejemplos) o `produccion` (vacía, con usuarios). Cada uno guarda en su propio archivo: no se mezclan |
| `MODO` | `simulado` no manda nada. `meta` manda de verdad |
| `DIRECCION` | Solo con servidor: `https://turnos.ejemplo.com`, sin barra final |
| `PUERTO_APP`, `PUERTO_WEBHOOK` | Con varias veterinarias en el mismo servidor, un par distinto para cada una |
| `ZONA_HORARIA` | Fuera de Windows, si no se pone, se usa la de Buenos Aires |
| `HORA_DESDE`, `HORA_HASTA` | Horario en el que se puede enviar |
| `TOPE_DIARIO` | Máximo de mensajes por día. Sin poner nada, 50 |
| `COPIA_CARPETA`, `COPIA_CLAVE` | Copia cifrada en otro lugar. Ver "Copias de seguridad" |
| `META_…` | Ver [META.md](META.md) |

## A. En un servidor

Ejemplo con Linux, [Caddy](https://caddyserver.com) para el HTTPS y `systemd` para que arranque solo.

### 1. Archivos

```
/opt/mascota/programa/         el proyecto
/opt/mascota/clientes/perez/   .env y datos/ de una veterinaria
```

Creá un usuario sin permisos especiales, `mascota`, dueño solo de `clientes`. Que nadie más pueda leerla:

```
chown -R mascota:mascota /opt/mascota/clientes
chmod -R go-rwx /opt/mascota/clientes
```

En `.env`: `USO=produccion`, `DIRECCION=https://turnos.ejemplo.com` y `MODO=simulado` hasta probar todo.

### 2. Usuario de la veterinaria

```
sudo -u mascota node /opt/mascota/programa/servidor/usuarios.js crear recepcion --carpeta /opt/mascota/clientes/perez
```

### 3. Que arranque solo

`/etc/systemd/system/mascota-perez.service`:

```
[Unit]
Description=Mascota al dia: perez
After=network-online.target
Wants=network-online.target

[Service]
User=mascota
ExecStart=/usr/bin/node /opt/mascota/programa/servidor/servidor.js --carpeta /opt/mascota/clientes/perez
Restart=always
RestartSec=5
TimeoutStopSec=40
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/opt/mascota/clientes/perez

[Install]
WantedBy=multi-user.target
```

Si `COPIA_CARPETA` está en otro lado, agregala a `ReadWritePaths`.

```
systemctl daemon-reload
systemctl enable --now mascota-perez
systemctl status mascota-perez
```

### 4. HTTPS

`/etc/caddy/Caddyfile`:

```
turnos.ejemplo.com {
    handle /webhook {
        reverse_proxy 127.0.0.1:8788
    }
    handle {
        reverse_proxy 127.0.0.1:8787
    }
}
```

Caddy consigue y renueva el certificado, y le pasa al programa el dominio y la dirección de quien entra. Si usás otro servidor web, tiene que hacer lo mismo: conservar `Host` y **agregar** la dirección real al final de `X-Forwarded-For`. Sin eso, el límite de intentos de contraseña trata a todos como si fueran la misma persona.

En el firewall quedan abiertos solo 80, 443 y el acceso de administración. Los puertos 8787 y 8788 nunca se publican.

### 5. Que alguien se entere si se cae

`https://turnos.ejemplo.com/salud` responde 200 si está bien y 503 si no puede guardar. No muestra datos. Un servicio gratuito de monitoreo puede consultarla cada 5 minutos y avisarte por mail.

El programa anota sus fallas en `datos/programa.log`, sin teléfonos ni textos de mensajes.

## B. En una computadora con Windows

1. Instalá Node.js 24 y copiá el proyecto en una carpeta que **no** se sincronice con OneDrive ni Google Drive: pueden dañar la base mientras se usa.
2. Creá `.env` con `USO=produccion`, sin `DIRECCION`.
3. Creá el usuario: `node servidor/usuarios.js crear recepcion`.
4. Doble clic en `iniciar.cmd`.
5. Para que se abra al prender la computadora: tecla Windows + R, `shell:startup`, y pegá ahí un acceso directo a `iniciar.cmd`.
6. Configurá Windows para que no se suspenda mientras está enchufada.

Si algún recordatorio no salió porque estaba apagada, la app lo muestra en **Para resolver**.

## Copias de seguridad

El programa hace una por día en `datos/copias`: conserva las últimas 30 y la primera de cada mes durante un año. Eso cubre un error, pero **no** que se rompa el disco. Para eso:

- `COPIA_CARPETA`: una carpeta en otro disco o que se sincronice con otra computadora. Ahí deja una copia cifrada.
- `COPIA_CLAVE`: 16 caracteres o más. **Guardala también fuera de esta computadora:** sin ella esa copia no se puede abrir.

```
node servidor/copias.js crear
node servidor/copias.js listar
node servidor/copias.js probar <archivo>
node servidor/copias.js restaurar <archivo>
```

`probar` no toca nada. `restaurar` pide que el programa esté cerrado y deja lo que había al lado, con otro nombre. En un servidor, agregá `--carpeta <carpeta>` a todos y corrélos con el usuario `mascota`.

**Antes de cargar datos reales**, hacé una restauración completa en otra computadora. Una copia que nunca se restauró no es una copia. Repetilo cada tres meses.

## Actualizar

1. `node servidor/copias.js crear`
2. Cerrá el programa (`systemctl stop mascota-perez`).
3. Reemplazá los archivos del proyecto. `.env` y `datos/` no se tocan.
4. `node --test`. Si algo falla, volvé a la versión anterior.
5. Abrilo de nuevo. Si la base necesita un cambio, lo hace solo y antes guarda una copia.

Una base ya actualizada no se abre con una versión vieja del programa: para volver atrás hay que restaurar la copia del paso 1.

## Antes de cobrarle a alguien

- [ ] Meta conectado, con las plantillas aprobadas y un token de larga duración ([META.md](META.md)).
- [ ] Un recordatorio y una respuesta de verdad, de punta a punta, con tu propio celular.
- [ ] Una respuesta "BAJA" y comprobar que ya no se le manda nada.
- [ ] La copia externa restaurada en otra computadora.
- [ ] El monitoreo avisa cuando cerrás el programa a propósito.
- [ ] Probado en los celulares que usan en la veterinaria.
- [ ] Días y horarios, feriados y nombre cargados en Ajustes.
- [ ] Contrato y aviso de privacidad revisados por un abogado (ley 25.326).
- [ ] Dos semanas de prueba con la agenda anterior funcionando en paralelo.
