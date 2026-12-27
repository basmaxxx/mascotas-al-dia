/* Mascota al día: pantalla para entrar. Solo se usa en producción. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  function fallar(texto, campo) {
    $('entrar-error').textContent = texto;
    $('entrar-error').hidden = !texto;
    for (const id of ['usuario', 'clave']) $(id).removeAttribute('aria-invalid');
    if (!campo) return;
    campo.setAttribute('aria-invalid', 'true');
    campo.focus();
  }

  $('form-entrar').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const [usuario, clave] = [$('usuario'), $('clave')];
    if (!usuario.value.trim()) return fallar('Escribí tu usuario.', usuario);
    if (!clave.value) return fallar('Escribí tu contraseña.', clave);
    $('entrar').disabled = true;
    try {
      const respuesta = await fetch('/api/entrar', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ usuario: usuario.value, clave: clave.value })
      });
      if (respuesta.ok) return location.replace('/');
      const { error } = await respuesta.json();
      if (respuesta.status === 401) clave.value = '';
      fallar(error, respuesta.status === 401 ? clave : null);
    } catch (error) {
      fallar('No hay conexión con el programa. Probá de nuevo.');
    }
    $('entrar').disabled = false;
  });
})();
