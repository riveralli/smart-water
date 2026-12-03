const $ = id => document.getElementById(id);

function mostrarMensaje(id, texto) {
  $(id).textContent = texto;
}

async function enviar(ruta, datos, idMensaje) {
  try {
    const respuesta = await fetch(ruta, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(datos)
    });
    const resultado = await respuesta.json();
    mostrarMensaje(idMensaje, resultado.mensaje);
    return respuesta.ok;
  } catch {
    mostrarMensaje(idMensaje, "No hay conexión con el servidor.");
    return false;
  }
}

function iniciarSesion(e) {
  e.preventDefault();
  enviar("/api/acceso", {
    usuario: $("usuario").value,
    clave: $("password").value
  }, "msgAcceso");

  if (e) {
    console.log("Registro exitoso. Redirigiendo...");

    window.location.href = "/index.html";
 } 
}

async function registrarUsuario(e) {
  e.preventDefault();

  if ($("clave").value !== $("confirmar").value) {
    mostrarMensaje("msgRegistro", "Las contraseñas no coinciden.");
    return;
  }

  const guardado = await enviar("/api/registro", {
    nombre: $("nombre").value,
    usuario: $("usuarioNuevo").value,
    clave: $("clave").value,
    localidad: $("localidad").value,
    correo: $("correo").value
  }, "msgRegistro");

  if (guardado) $("formRegistro").reset();
}

$("formAcceso").addEventListener("submit", iniciarSesion);
$("formRegistro").addEventListener("submit", registrarUsuario);