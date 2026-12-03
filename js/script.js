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


 function iniciarSesion(event) {
    event.preventDefault(); // Evita que la página se recargue

    const user = document.getElementById("usuario").value;
    const pass = document.getElementById("password").value;

    if (user === "admin" && pass === "1234") {
        window.location.href = "index.html";
    } else if (user === "cliente" && pass === "abcd") {
        window.location.href = "cliente.html";
    } else {
        alert("Datos incorrectos");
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