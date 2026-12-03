// App de usuario: cuenta (tabla Usuario de Smart-Water.db), reportar y ver solo sus reportes.
let CAT = null;
let mapaReporte = null, punto = null;
let fotoDataURL = null;

// ---------------------------------------------------------------- sesión
const SES = "agua_sesion_usuario";
const sesion = () => JSON.parse(sessionStorage.getItem(SES) || "null");
const usuarioActual = () => sesion()?.nombre;
// Llamadas a la API con el token del usuario; si la sesión venció, vuelve al inicio de sesión.
async function apiU(metodo, url, cuerpo) {
  try {
    return await api(metodo, url, cuerpo, sesion()?.token);
  } catch (e) {
    if (e.status === 401) { sessionStorage.removeItem(SES); pantallaAcceso(); }
    throw e;
  }
}

// ---------------------------------------------------------------- acceso (perfil)
function pantallaAcceso() {
  const perfil = perfilGuardado();
  if (perfil === "admin") { location.replace("/admin"); return false; }   // dispositivo de administrador
  if (perfil === "usuario" && sesion()) {                                  // sesión activa
    $("#acceso").classList.add("oculto");
    $("#nav-usuario").classList.remove("oculto");
    $("#nombre-usuario").textContent = usuarioActual();
    return true;
  }
  $$(".vista").forEach((v) => v.classList.add("oculto"));
  $("#nav-usuario").classList.add("oculto");
  $("#acceso").classList.remove("oculto");
  // Sin perfil: elegir. Con perfil "usuario": solo se ofrece iniciar sesión como usuario.
  $("#acceso-elegir").classList.toggle("oculto", perfil === "usuario");
  $("#acceso-usuario").classList.toggle("oculto", perfil !== "usuario");
  $("#u-bloqueo").classList.toggle("oculto", perfil !== "usuario");
  return false;
}
$$(".perfil").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.perfil === "admin") { location.href = "/admin"; return; } // se fija al iniciar sesión allí
    $("#acceso-elegir").classList.add("oculto");
    $("#acceso-usuario").classList.remove("oculto");
    modoAcceso("login");
  })
);
// Volver a elegir cómo iniciar: borra el perfil guardado en este dispositivo.
$("#u-volver").addEventListener("click", () => {
  localStorage.removeItem(PERFIL_KEY);
  sessionStorage.removeItem(SES);
  $("#u-error").classList.add("oculto");
  pantallaAcceso();
});
function modoAcceso(modo) {
  $$("#acceso-usuario .pestana").forEach((p) => p.classList.toggle("activa", p.dataset.modo === modo));
  $("#form-login-usuario").classList.toggle("oculto", modo !== "login");
  $("#form-registro-usuario").classList.toggle("oculto", modo !== "registro");
  $("#u-error").classList.add("oculto");
  (modo === "login" ? $("#ul-usuario") : $("#ur-nombre")).focus();
}
$$("#acceso-usuario .pestana").forEach((p) => p.addEventListener("click", () => modoAcceso(p.dataset.modo)));
$$("[data-ir]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); modoAcceso(a.dataset.ir); }));

async function entrarConCuenta(url, datos, boton) {
  const err = $("#u-error");
  err.classList.add("oculto");
  boton.disabled = true;
  try {
    const r = await api("POST", url, datos);
    sessionStorage.setItem(SES, JSON.stringify(r));
    fijarPerfil("usuario");
    $("#form-login-usuario").reset();
    $("#form-registro-usuario").reset();
    if (pantallaAcceso()) {
      $("#localidad").value = r.localidad || "";
      location.hash = "reportar";
      enrutar();
    }
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove("oculto");
  } finally {
    boton.disabled = false;
  }
}
$("#form-login-usuario").addEventListener("submit", (e) => {
  e.preventDefault();
  entrarConCuenta("/api/usuarios/login", { usuario: $("#ul-usuario").value, contrasena: $("#ul-pass").value }, e.submitter || $("#form-login-usuario button"));
});
$("#form-registro-usuario").addEventListener("submit", (e) => {
  e.preventDefault();
  entrarConCuenta("/api/usuarios/registro", {
    nombre: $("#ur-nombre").value, usuario: $("#ur-usuario").value, contrasena: $("#ur-pass").value,
    localidad: $("#ur-localidad").value, correo: $("#ur-correo").value,
  }, e.submitter || $("#form-registro-usuario button"));
});
$("#btn-salir-usuario").addEventListener("click", (e) => {
  e.preventDefault();
  sessionStorage.removeItem(SES);
  location.hash = "";
  pantallaAcceso();
  modoAcceso("login");
});

// ---------------------------------------------------------------- navegación
function mostrar(vista) {
  $$(".vista").forEach((v) => v.classList.toggle("oculto", v.id !== "v-" + vista));
  $$(".nav a").forEach((a) => a.classList.toggle("activo", a.dataset.vista === vista));
  if (vista === "reportar") iniciarMapaReporte();
}
function enrutar() {
  if (perfilGuardado() !== "usuario" || !usuarioActual()) return;
  const [vista, arg] = (location.hash.slice(1) || "reportar").split("/");
  const v = ["reportar", "consultar"].includes(vista) ? vista : "reportar";
  mostrar(v);
  if (v === "consultar") {
    if (arg) {
      $("#folio-buscar").value = decodeURIComponent(arg);
      $("#mis-reportes").innerHTML = "";
      consultar(decodeURIComponent(arg));
    } else {
      $("#resultado").innerHTML = "";
      $("#error-consulta").classList.add("oculto");
      pintarMisReportes();
    }
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", enrutar);

// ---------------------------------------------------------------- reportar
function pintarTipos() {
  $("#tipos").innerHTML = CAT.tipos
    .map(
      (t) => `<label class="tipo"><input type="radio" name="tipo" value="${t.clave}">
        <span class="ico" aria-hidden="true">${ICONOS[t.clave] || "💧"}</span><span>${esc(t.label)}</span></label>`
    )
    .join("");
  $("#lista-localidades").innerHTML = CAT.localidades.map((l) => `<option value="${esc(l)}">`).join("");
}

let creandoMapa = false;
// Sin clave de Google solo se muestra Google Maps incrustado (el punto se elige con el buscador,
// el GPS o un enlace de Google Maps). Con clave, el mapa de Google además se puede tocar.
function mostrarVistaGoogle(lat, lng, zoom) {
  const marco = $("#vista-google-marco");
  const clave = `${lat},${lng},${zoom}`;
  if (marco.dataset.clave !== clave) { marco.innerHTML = googleEmbed(lat, lng, zoom); marco.dataset.clave = clave; }
  $("#vista-google").classList.remove("oculto");
}
async function iniciarMapaReporte() {
  if (mapaReporte || !CAT || creandoMapa) { mapaReporte && mapaReporte.refrescar(); return; }
  if (!(await cargarGoogleMaps())) {
    $("#mapa-reporte").classList.add("oculto");
    if (!punto) mostrarVistaGoogle(CAT.centro[0], CAT.centro[1], 13);
    return;
  }
  creandoMapa = true;
  $("#mapa-reporte").classList.remove("oculto");
  mapaReporte = await nuevoMapa($("#mapa-reporte"), CAT.centro, 13);
  creandoMapa = false;
  if (!mapaReporte) return;
  $("#vista-google").classList.add("oculto");
  mapaReporte.alClic((lat, lng) => fijarPunto(lat, lng));
  // Con Google: sugerencias de lugares mientras se escribe. Sin clave: buscador con botón.
  if (mapaReporte.buscador($("#buscar-lugar"), (lat, lng, nombre) => { fijarPunto(lat, lng, true); toast("Ubicación: " + nombre); })) {
    $("#btn-buscar-lugar").classList.add("oculto");
    $("#buscar-lugar").parentElement.style.gridTemplateColumns = "1fr";
  }
  if (punto) fijarPunto(punto.lat, punto.lng, true);
  mapaReporte.refrescar();
}

function fijarPunto(lat, lng, centrar = false) {
  punto = { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
  mapaReporte && mapaReporte.pin(punto.lat, punto.lng, { centrar, alArrastrar: (a, b) => fijarPunto(a, b) });
  $("#coords").textContent = mapaReporte
    ? `Punto marcado: ${punto.lat}, ${punto.lng} (puedes arrastrar el pin para ajustarlo)`
    : `Punto marcado: ${punto.lat}, ${punto.lng}`;
  $("#btn-quitar-punto").classList.remove("oculto");
  if (!mapaReporte) {
    clearTimeout(fijarPunto.t);
    fijarPunto.t = setTimeout(() => punto && mostrarVistaGoogle(punto.lat, punto.lng, 17), 300);
  }
}

function quitarPunto() {
  punto = null;
  mapaReporte && mapaReporte.quitarPin();
  $("#coords").textContent = TEXTO_SIN_PUNTO;
  $("#btn-quitar-punto").classList.add("oculto");
  if (!mapaReporte && CAT) mostrarVistaGoogle(CAT.centro[0], CAT.centro[1], 13);
}
const TEXTO_SIN_PUNTO = "Sin punto marcado. Busca la dirección o usa tu ubicación; si no, basta con la referencia.";

// Buscador de direcciones sin salir de la página (cuando no hay clave de Google).
async function buscarLugar() {
  const texto = $("#buscar-lugar").value.trim();
  const caja = $("#resultados-lugar");
  if (texto.length < 3) return toast("Escribe una dirección o lugar para buscar.");
  const b = $("#btn-buscar-lugar");
  b.disabled = true; b.textContent = "Buscando…";
  try {
    const conLocalidad = $("#localidad").value.trim() && !texto.toLowerCase().includes($("#localidad").value.trim().toLowerCase())
      ? `${texto}, ${$("#localidad").value.trim()}` : texto;
    let lista = await buscarDireccion(conLocalidad, CAT.centro);
    if (!lista.length && conLocalidad !== texto) lista = await buscarDireccion(texto, CAT.centro);
    caja.innerHTML = lista.length
      ? lista.map((r, i) => `<button type="button" data-i="${i}">📍 ${esc(r.nombre)}</button>`).join("")
      : `<div class="ayuda" style="padding:.6rem .75rem">No encontramos esa dirección. Prueba con calle, número y colonia, o pega un enlace de Google Maps.</div>`;
    caja.classList.remove("oculto");
    $$("button", caja).forEach((btn) => btn.addEventListener("click", () => {
      const r = lista[+btn.dataset.i];
      fijarPunto(r.lat, r.lng, true);
      caja.classList.add("oculto");
    }));
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false; b.textContent = "Buscar";
  }
}
$("#btn-buscar-lugar").addEventListener("click", buscarLugar);
$("#buscar-lugar").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault(); // no enviar el formulario
  if (!mapaReporte || mapaReporte.tipo !== "google") buscarLugar();
});

$("#btn-gps").addEventListener("click", () => {
  if (!navigator.geolocation) return toast("Tu navegador no permite obtener la ubicación.");
  const b = $("#btn-gps");
  b.disabled = true; b.textContent = "Buscando…";
  navigator.geolocation.getCurrentPosition(
    (pos) => { fijarPunto(pos.coords.latitude, pos.coords.longitude, true); b.disabled = false; b.textContent = "📍 Usar mi ubicación"; },
    () => { toast("No pudimos obtener tu ubicación. Busca la dirección o pega un enlace de Google Maps."); b.disabled = false; b.textContent = "📍 Usar mi ubicación"; },
    { enableHighAccuracy: true, timeout: 12000 }
  );
});
$("#btn-quitar-punto").addEventListener("click", quitarPunto);

// Ubicación desde Google Maps: se pega un enlace (largo o corto) o coordenadas y se marca el pin.
async function usarGoogleMaps() {
  const texto = $("#gmaps-texto").value.trim();
  const msg = $("#gmaps-msg");
  if (!texto) { msg.textContent = "Pega primero el enlace o las coordenadas."; return; }
  const b = $("#btn-gmaps");
  b.disabled = true; msg.textContent = "Buscando la ubicación…";
  try {
    const c = await apiU("GET", "/api/ubicacion-google?texto=" + encodeURIComponent(texto));
    fijarPunto(c.lat, c.lng, true);
    msg.innerHTML = `<span class="gmaps-ok">✓ Ubicación agregada: ${c.lat}, ${c.lng}</span> · revisa el punto en el mapa.`;
    $("#gmaps-texto").value = "";
  } catch (e) {
    msg.textContent = e.message;
  } finally {
    b.disabled = false;
  }
}
$("#btn-gmaps").addEventListener("click", usarGoogleMaps);
$("#gmaps-texto").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); usarGoogleMaps(); } });
$("#gmaps-texto").addEventListener("paste", () => setTimeout(usarGoogleMaps, 50));

$("#descripcion").addEventListener("input", (e) => ($("#cont").textContent = e.target.value.length));

// Compresión de la foto en el dispositivo (ahorra datos en zonas con mala señal).
$("#foto").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (!f.type.startsWith("image/")) { toast("Elige una imagen."); e.target.value = ""; return; }
  try {
    fotoDataURL = await comprimir(f, 1280, 0.72);
    $("#foto-prev img").src = fotoDataURL;
    $("#foto-prev").classList.remove("oculto");
  } catch {
    toast("No pudimos procesar esa imagen. Prueba con otra.");
    e.target.value = "";
  }
});
$("#btn-quitar-foto").addEventListener("click", () => {
  fotoDataURL = null; $("#foto").value = ""; $("#foto-prev").classList.add("oculto");
});

function comprimir(file, maxLado, calidad) {
  return new Promise((ok, mal) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, maxLado / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL("image/jpeg", calidad));
    };
    img.onerror = () => { URL.revokeObjectURL(url); mal(); };
    img.src = url;
  });
}

$("#form-reporte").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#error-reporte");
  err.classList.add("oculto");
  const datos = {
    tipo: $("input[name=tipo]:checked")?.value,
    descripcion: $("#descripcion").value.trim(),
    localidad: $("#localidad").value.trim(),
    referencia: $("#referencia").value.trim(),
    lat: punto?.lat ?? null,
    lng: punto?.lng ?? null,
    fecha_incidente: $("#fecha").value,
    foto: fotoDataURL,
    sitio_web: $("#sitio_web").value,
  };
  // Validación en el cliente con mensajes claros (el servidor vuelve a validar).
  const falta =
    !datos.tipo ? "Elige qué tipo de incidencia es." :
    datos.descripcion.length < 10 ? "Describe un poco más lo que ves (mínimo 10 caracteres)." :
    datos.localidad.length < 2 ? "Escribe la localidad o colonia." :
    !punto && !datos.referencia ? "Marca el punto en el mapa o escribe una referencia del sitio." :
    !datos.fecha_incidente ? "Indica la fecha en que empezó." : null;
  if (falta) {
    err.textContent = falta;
    err.classList.remove("oculto");
    err.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const b = $("#btn-enviar");
  b.disabled = true; b.textContent = "Enviando…";
  try {
    const r = await apiU("POST", "/api/reportes", datos);
    mostrarExito(r.folio);
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove("oculto");
  } finally {
    b.disabled = false; b.textContent = "Enviar reporte y obtener folio";
  }
});

function mostrarExito(folio) {
  $("#form-reporte").classList.add("oculto");
  $("#exito").classList.remove("oculto");
  $("#folio-nuevo").textContent = folio;
  const enlace = `${location.origin}/#consultar/${folio}`;
  $("#btn-whatsapp").href = "https://wa.me/?text=" + encodeURIComponent(`Reporté una incidencia de agua. Folio ${folio}. Seguimiento: ${enlace}`);
  $("#btn-ver-folio").href = `#consultar/${folio}`;
  window.scrollTo(0, 0);
}
$("#btn-copiar").addEventListener("click", async () => {
  const f = $("#folio-nuevo").textContent;
  try { await navigator.clipboard.writeText(f); toast("Folio copiado"); } catch { toast(f); }
});
$("#btn-otro").addEventListener("click", () => {
  $("#form-reporte").reset();
  $("#localidad").value = sesion()?.localidad || "";
  $("#fecha").value = hoyISO();
  $("#cont").textContent = "0";
  quitarPunto();
  $("#btn-quitar-foto").click();
  $("#exito").classList.add("oculto");
  $("#form-reporte").classList.remove("oculto");
  mapaReporte && mapaReporte.refrescar();
});

// ---------------------------------------------------------------- consultar
// Cada cuenta empieza con su lista vacía: el servidor solo devuelve los reportes del usuario.
async function pintarMisReportes() {
  const caja = $("#mis-reportes");
  caja.innerHTML = `<div class="card"><p class="ayuda">Cargando tus reportes…</p></div>`;
  let ok;
  try { ok = await apiU("GET", "/api/mis-reportes"); }
  catch (e) { caja.innerHTML = `<div class="alerta error">${esc(e.message)}</div>`; return; }
  if (!ok.length) {
    caja.innerHTML = `<div class="card" style="text-align:center;padding:2rem 1rem">
      <div style="font-size:2.2rem">📭</div>
      <h3>Aún no has enviado reportes</h3>
      <p class="ayuda">Cuando envíes uno, aparecerá aquí con su folio y su estado.</p>
      <a class="btn" href="#reportar">Hacer un reporte</a></div>`;
    return;
  }
  caja.innerHTML = `<div class="card"><div class="barras" style="gap:.6rem;margin:0">${ok
    .map(
      (r) => `<a href="#consultar/${esc(r.folio)}" class="dup-item" style="text-decoration:none;color:inherit;border-color:var(--line)">
        <div><span class="mono">${esc(r.folio)}</span> · ${ICONOS[r.tipo] || ""} ${esc(r.tipo_label)}<br>
        <small>${esc(r.localidad)} · enviado ${hace(r.creado)}</small></div>
        ${badge(r.estado)}</a>`
    )
    .join("") || `<p class="ayuda">No pudimos cargar tus reportes.</p>`}</div></div>`;
}

$("#form-consulta").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = $("#folio-buscar").value.trim();
  if (f) location.hash = `consultar/${encodeURIComponent(f.toUpperCase())}`;
});

async function consultar(folio) {
  const err = $("#error-consulta");
  err.classList.add("oculto");
  $("#resultado").innerHTML = `<div class="card"><p class="ayuda">Buscando…</p></div>`;
  try {
    const r = await apiU("GET", `/api/reportes/${encodeURIComponent(folio)}`);
    pintarReporte(r);
  } catch (e) {
    $("#resultado").innerHTML = "";
    err.textContent = e.message;
    err.classList.remove("oculto");
  }
}

function pintarReporte(r) {
  const idx = ESTADOS.indexOf(r.estado);
  const pasos = ESTADOS.map((e, i) => `<li class="${i <= idx ? "hecho" : ""} ${i === idx ? "actual" : ""}">${ESTADO_CORTO[e]}</li>`).join("");
  const autoridad = r.autoridad
    ? `<div class="autoridad si"><span class="i">🏛️</span><div><strong>Recepción confirmada por la autoridad</strong><br>
        ${esc(r.autoridad.dependencia)} · referencia <strong>${esc(r.autoridad.referencia)}</strong> · ${fmtFecha(r.autoridad.fecha)}</div></div>`
    : `<div class="autoridad no"><span class="i">⏳</span><div><strong>Sin confirmación de autoridad todavía.</strong><br>
        Este reporte está registrado en la plataforma, pero aún no tenemos un acuse oficial de que una autoridad lo haya recibido.</div></div>`;
  const verif = r.estado === "atendido"
    ? `<div class="card"><h3>¿Ya se resolvió?</h3>
        <p class="ayuda" style="margin-top:0">Este reporte fue marcado como atendido. Tu confirmación ayuda a saber si de verdad se resolvió.</p>
        <textarea id="verif-com" placeholder="Comentario opcional" style="min-height:60px"></textarea>
        <div class="acciones"><button class="btn verde" data-verif="1">Sí, ya quedó</button>
        <button class="btn rojo" data-verif="0">No, sigue el problema</button></div></div>`
    : "";
  $("#resultado").innerHTML = `
    <div class="card">
      <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap;justify-content:space-between">
        <div><div class="ayuda" style="margin:0">Folio</div><div class="mono" style="font-size:1.4rem">${esc(r.folio)}</div></div>
        ${badge(r.estado, r.estado_label)}
      </div>
      <ol class="pasos-estado" aria-label="Avance del reporte">${pasos}</ol>
      ${autoridad}
    </div>
    <div class="det-grid" style="margin-top:1rem">
      <div class="card" style="margin:0">
        <h3>${ICONOS[r.tipo] || ""} ${esc(r.tipo_label)}</h3>
        <p style="margin-top:0">${esc(r.descripcion)}</p>
        <dl class="dl">
          <dt>Localidad</dt><dd>${esc(r.localidad)}</dd>
          ${r.referencia ? `<dt>Referencia</dt><dd>${esc(r.referencia)}</dd>` : ""}
          <dt>Fecha</dt><dd>${fmtFecha(r.fecha_incidente)}</dd>
          <dt>Registrado</dt><dd>${fmtFechaHora(r.creado)}</dd>
          ${r.fecha_fin ? `<dt>Cerrado</dt><dd>${fmtFecha(r.fecha_fin)}</dd>` : ""}
        </dl>
        ${r.foto_url ? `<img class="foto-rep" src="${esc(r.foto_url)}" alt="Foto del reporte" style="margin-top:1rem">` : ""}
        ${r.lat != null ? `<div style="margin-top:1rem">${googleEmbed(r.lat, r.lng)}</div>` : ""}
      </div>
      <div class="card" style="margin:0">
        <h3>Historial</h3>
        <p class="ayuda" style="margin-top:0">Cada cambio indica cómo se confirmó.</p>
        <ol class="timeline">${r.historial
          .slice()
          .reverse()
          .map(
            (h) => `<li><div>${badge(h.estado, ESTADO_CORTO[h.estado])}</div>
              <div style="margin-top:.25rem">${esc(h.nota || "")}</div>
              <span class="fuente">${esc(h.fuente_label)}</span>
              ${h.evidencia ? `<div class="ev">Evidencia: ${esc(h.evidencia)}</div>` : ""}
              <div class="meta">${fmtFechaHora(h.fecha)} · ${esc(h.autor)}</div></li>`
          )
          .join("")}</ol>
      </div>
    </div>
    ${verif}
    <div class="acciones"><a class="btn sec" href="#consultar">← Mis reportes</a><button class="btn sec" onclick="window.print()">Imprimir comprobante</button>
      <button class="btn sec" id="btn-copiar-enlace">Copiar enlace de seguimiento</button></div>`;

  $("#btn-copiar-enlace").addEventListener("click", async () => {
    const u = `${location.origin}/#consultar/${r.folio}`;
    try { await navigator.clipboard.writeText(u); toast("Enlace copiado"); } catch { toast(u); }
  });
  $$("[data-verif]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        const nr = await apiU("POST", `/api/reportes/${r.folio}/verificacion`, {
          resuelto: b.dataset.verif === "1",
          comentario: $("#verif-com").value,
        });
        toast("¡Gracias por confirmar!");
        pintarReporte(nr);
      } catch (ex) { toast(ex.message); }
    })
  );
}

// ---------------------------------------------------------------- inicio
(async function () {
  if (perfilGuardado() === "admin") return location.replace("/admin");
  pantallaAcceso();
  $("#fecha").value = hoyISO();
  $("#fecha").max = hoyISO();
  try {
    CAT = await api("GET", "/api/catalogos");
    GKEY = CAT.google_maps_key || "";
    pintarTipos();
    if (sesion()) $("#localidad").value = sesion().localidad || "";
  } catch (e) {
    $("#error-reporte").textContent = e.message;
    $("#error-reporte").classList.remove("oculto");
  }
  enrutar();
})();
