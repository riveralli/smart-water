const $ = id => document.getElementById(id);

function mostrarMensaje(id, texto) {
  $(id).textContent = texto;
}

function contrasenasCoinciden() {
  return $("clave").value === $("confirmar").value;
}

function iniciarSesion(e) {
  e.preventDefault();
  // Aquí se conecta con tu servidor
  mostrarMensaje("msgAcceso", "Formulario de demostración: aún no está conectado a un servidor.");
}

function registrarUsuario(e) {
  e.preventDefault();

  if (!contrasenasCoinciden()) {
    mostrarMensaje("msgRegistro", "Las contraseñas no coinciden.");
    return;
  }

  // Aquí se envían los datos a tu servidor
  mostrarMensaje("msgRegistro", "Datos válidos. Falta conectar un servidor para guardarlos.");
}

$("formAcceso").addEventListener("submit", iniciarSesion);
$("formRegistro").addEventListener("submit", registrarUsuario);