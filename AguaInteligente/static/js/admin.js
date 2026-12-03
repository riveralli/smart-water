// Panel administrativo: filtros, estadísticas, listado y gestión de estados.
let TOKEN = sessionStorage.getItem("agua_token");
let NOMBRE = sessionStorage.getItem("agua_nombre");
let CAT = null, LISTA = [], mapa = null, capa = null;

// ---------------------------------------------------------------- sesión (tabla Administrador)
async function entrarCon(url, datos) {
  const err = $("#l-error");
  err.classList.add("oculto");
  try {
    const r = await api("POST", url, datos);
    TOKEN = r.token; NOMBRE = r.nombre;
    fijarPerfil("admin");
    sessionStorage.setItem("agua_token", TOKEN);
    sessionStorage.setItem("agua_nombre", NOMBRE);
    $("#form-login").reset();
    $("#form-primer-admin").reset();
    entrar();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove("oculto");
  }
}
$("#form-login").addEventListener("submit", (e) => {
  e.preventDefault();
  entrarCon("/api/admin/login", { usuario: $("#l-usuario").value, contrasena: $("#l-pass").value });
});
$("#form-primer-admin").addEventListener("submit", (e) => {
  e.preventDefault();
  entrarCon("/api/admin/registro", {
    nombre: $("#pa-nombre").value, usuario: $("#pa-usuario").value, contrasena: $("#pa-pass").value,
    localidad: $("#pa-localidad").value, correo: $("#pa-correo").value, codigo: $("#pa-codigo").value,
  });
});
$("#btn-salir").addEventListener("click", salir);
function salir() {
  sessionStorage.removeItem("agua_token");
  sessionStorage.removeItem("agua_nombre");
  TOKEN = null;
  $("#panel").classList.add("oculto");
  cerrarDetalle();
  mostrarLogin();
}
// Volver a elegir cómo iniciar: borra el perfil guardado y regresa a la pantalla de elección.
$$(".btn-volver-elegir").forEach((b) =>
  b.addEventListener("click", () => {
    localStorage.removeItem(PERFIL_KEY);
    sessionStorage.clear();
    location.href = "/";
  })
);
// Un dispositivo registrado como "usuario" no puede iniciar sesión de administrador.
async function mostrarLogin() {
  const perfil = perfilGuardado();
  $("#bloqueado").classList.toggle("oculto", perfil !== "usuario");
  $("#login").classList.toggle("oculto", perfil === "usuario");
  $("#l-fijo").classList.toggle("oculto", perfil !== "admin");
  $("#l-nuevo").classList.toggle("oculto", !!perfil);
  if (perfil === "usuario") return;
  try {
    const { hay_administradores, pide_codigo } = await api("GET", "/api/admin/estado");
    $("#pa-codigo-caja").classList.toggle("oculto", !pide_codigo);
    $("#pa-codigo").required = !!pide_codigo;
    $("#form-login").classList.toggle("oculto", !hay_administradores);
    $("#form-primer-admin").classList.toggle("oculto", hay_administradores);
  } catch (e) {
    $("#l-error").textContent = e.message;
    $("#l-error").classList.remove("oculto");
  }
}
async function apiAdmin(m, u, b) {
  try { return await api(m, u, b, TOKEN); }
  catch (e) { if (e.status === 401) salir(); throw e; }
}

async function entrar() {
  $("#login").classList.add("oculto");
  $("#panel").classList.remove("oculto");
  $("#quien").textContent = "Sesión: " + NOMBRE;
  CAT = await apiAdmin("GET", "/api/catalogos");
  $("#f-localidad").innerHTML = `<option value="">Todas</option>` + CAT.localidades.map((l) => `<option>${esc(l)}</option>`).join("");
  $("#f-tipo").innerHTML = `<option value="">Todos</option>` + CAT.tipos.map((t) => `<option value="${t.clave}">${esc(t.label)}</option>`).join("");
  $("#f-estado").innerHTML = `<option value="">Todos</option><option value="abiertos">Abiertos (recibido + revisión)</option>` +
    CAT.estados.map((e) => `<option value="${e.clave}">${esc(ESTADO_CORTO[e.clave])}</option>`).join("");
  GKEY = CAT.google_maps_key || "";
  if (!mapa) mapa = await nuevoMapa($("#g-mapa"), CAT.centro, 12);
  $("#g-leyenda").innerHTML = mapa ? leyendaEstados() : "";
  cargar();
}

// ---------------------------------------------------------------- filtros y datos
const params = () => new URLSearchParams([...new FormData($("#filtros"))].filter(([, v]) => v)).toString();
let tFiltro = null;
$("#filtros").addEventListener("input", () => { clearTimeout(tFiltro); tFiltro = setTimeout(cargar, 250); });
$("#btn-limpiar").addEventListener("click", () => { $("#filtros").reset(); cargar(); });

async function cargar() {
  const p = params();
  try {
    const [s, lista] = await Promise.all([apiAdmin("GET", "/api/estadisticas?" + p), apiAdmin("GET", "/api/admin/reportes?" + p)]);
    LISTA = lista;
    kpis($("#kpis"), s);
    graficaLocalidades($("#g-loc"), s.por_localidad);
    graficaBarras($("#g-tipo"), s.por_tipo);
    graficaDias($("#g-dias"), s.por_dia);
    pintarTabla();
    pintarMapa();
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- pestañas
$$(".pestana").forEach((b) =>
  b.addEventListener("click", () => {
    $$(".pestana").forEach((x) => x.classList.toggle("activa", x === b));
    $("#tab-recibidos").classList.toggle("oculto", b.dataset.tab !== "recibidos");
    $("#tab-estadisticas").classList.toggle("oculto", b.dataset.tab !== "estadisticas");
    if (b.dataset.tab === "estadisticas" && mapa) { mapa.refrescar(); setTimeout(pintarMapa, 80); }
  })
);
// Los reportes nuevos llegan solos: se actualiza cada 30 s mientras el panel está abierto.
setInterval(() => TOKEN && !$("#panel").classList.contains("oculto") && cargar(), 30000);

function pintarTabla() {
  const nuevos = LISTA.filter((r) => r.estado === "recibido").length;
  $("#n-nuevos").textContent = nuevos;
  $("#n-nuevos").classList.toggle("cero", !nuevos);
  $("#n-nuevos").title = `${nuevos} reporte(s) sin revisar`;
  $("#conteo").textContent = `· ${LISTA.length} resultado(s)${LISTA.length === 500 ? " (máx. 500, usa filtros)" : ""}`;
  $("#tabla").innerHTML = LISTA.length
    ? LISTA.map(
        (r) => `<tr data-folio="${esc(r.folio)}" tabindex="0" class="${r.estado === "recibido" ? "nuevo" : ""}">
          <td class="mono">${esc(r.folio)}</td>
          <td>${fmtFecha(r.creado)}<br><span class="ayuda">${hace(r.creado)}</span></td>
          <td>${ICONOS[r.tipo] || ""} ${esc(r.tipo_label)}</td>
          <td>${esc(r.localidad)}</td>
          <td>${badge(r.estado)}</td>
          <td>${esc(r.usuario?.usuario || "—")}</td>
          <td>${r.autoridad ? "✓" : "—"}</td></tr>`
      ).join("")
    : `<tr><td colspan="7" class="ayuda" style="text-align:center;padding:2rem">📭 Todavía no hay reportes${params() ? " con estos filtros" : ". Cuando alguien envíe uno, aparecerá aquí."}</td></tr>`;
  $$("#tabla tr[data-folio]").forEach((tr) => {
    tr.addEventListener("click", () => abrir(tr.dataset.folio));
    tr.addEventListener("keydown", (e) => e.key === "Enter" && abrir(tr.dataset.folio));
  });
}

function pintarMapa() {
  if (!mapa) return;
  const pts = LISTA.filter((r) => r.lat != null)
    .map((r) => ({ lat: r.lat, lng: r.lng, estado: r.estado, folio: r.folio, titulo: `${r.folio} · ${r.tipo_label}` }));
  mapa.puntos(pts, (p) => abrir(p.folio));
}

// ---------------------------------------------------------------- detalle y acciones
function cerrarDetalle() { $("#detalle").classList.add("oculto"); $("#velo").classList.add("oculto"); }
$("#velo").addEventListener("click", cerrarDetalle);
document.addEventListener("keydown", (e) => e.key === "Escape" && cerrarDetalle());

function abrir(folio) {
  const r = LISTA.find((x) => x.folio === folio);
  if (r) pintarDetalle(r);
}

function pintarDetalle(r) {
  const opcionesEstado = ESTADOS.filter((e) => e !== r.estado)
    .map((e) => `<option value="${e}">${ESTADO_CORTO[e]}</option>`).join("");
  const opcionesFuente = CAT.fuentes.map((f) => `<option value="${f.clave}">${esc(f.label)}</option>`).join("");
  const d = $("#detalle");
  d.innerHTML = `
    <button class="btn sec chico cerrar" id="d-cerrar">Cerrar ✕</button>
    <div class="ayuda">Folio</div>
    <h2 class="mono">${esc(r.folio)}</h2>
    <p>${badge(r.estado, r.estado_label)}</p>
    <h3>${ICONOS[r.tipo] || ""} ${esc(r.tipo_label)}</h3>
    <p>${esc(r.descripcion)}</p>
    <dl class="dl">
      <dt>Localidad</dt><dd>${esc(r.localidad)}</dd>
      <dt>Referencia</dt><dd>${esc(r.referencia || "—")}</dd>
      <dt>Ubicación</dt><dd>${r.lat != null ? `${r.lat}, ${r.lng}` : "—"}</dd>
      <dt>Fecha incidente</dt><dd>${fmtFecha(r.fecha_incidente)}</dd>
      <dt>Registrado</dt><dd>${fmtFechaHora(r.creado)}</dd>
      <dt>Reportó</dt><dd>${r.usuario ? `${esc(r.usuario.nombre)} (@${esc(r.usuario.usuario)}) · <a href="mailto:${esc(r.usuario.correo)}">${esc(r.usuario.correo)}</a>` : "—"}</dd>
      <dt>Atiende</dt><dd>${esc(r.administrador || "Sin asignar")}</dd>
      ${r.fecha_fin ? `<dt>Fecha de cierre</dt><dd>${fmtFecha(r.fecha_fin)}</dd>` : ""}
      <dt>Autoridad</dt><dd>${r.autoridad ? `✓ ${esc(r.autoridad.dependencia)} · ${esc(r.autoridad.referencia)} · ${fmtFecha(r.autoridad.fecha)}` : "<strong>Sin confirmación</strong>"}</dd>
    </dl>
    ${r.foto_url ? `<img class="foto-rep" src="${esc(r.foto_url)}" alt="Foto del reporte" style="margin-top:.75rem">` : ""}
    ${r.lat != null ? `<div style="margin-top:.75rem">${googleEmbed(r.lat, r.lng)}</div>` : ""}

    <fieldset>
      <legend>Cambiar estado</legend>
      <form id="f-estado-cambio">
        <label for="c-estado">Nuevo estado</label>
        <select id="c-estado">${opcionesEstado}</select>
        <label for="c-fuente">¿Cómo se confirmó?</label>
        <select id="c-fuente">${opcionesFuente}</select>
        <label for="c-evidencia">Evidencia / referencia <span class="opc" id="c-ev-opc">(opcional)</span></label>
        <input id="c-evidencia" maxlength="300" placeholder="Núm. de oficio, quién verificó, enlace a foto…">
        <label for="c-nota">Nota pública</label>
        <textarea id="c-nota" maxlength="1000" style="min-height:70px" placeholder="Explica el cambio. La ciudadanía verá esta nota."></textarea>
        <div id="c-regla" class="alerta warn oculto"></div>
        <div id="c-error" class="alerta error oculto" role="alert"></div>
        <button class="btn" style="margin-top:.75rem">Guardar cambio</button>
      </form>
    </fieldset>

    <fieldset>
      <legend>Registrar acuse de la autoridad</legend>
      <p class="ayuda" style="margin-top:0">Solo cuando exista una confirmación real (oficio sellado, folio del sistema oficial, correo institucional).</p>
      <form id="f-autoridad">
        <label for="a-dep">Dependencia</label>
        <input id="a-dep" maxlength="120" value="${esc(r.autoridad?.dependencia || "")}" placeholder="Ej. Organismo Operador de Agua">
        <div class="fila">
          <div><label for="a-ref">Referencia / núm. de oficio</label><input id="a-ref" maxlength="120" value="${esc(r.autoridad?.referencia || "")}"></div>
          <div><label for="a-fecha">Fecha del acuse</label><input type="date" id="a-fecha" max="${hoyISO()}" value="${esc(r.autoridad?.fecha || hoyISO())}"></div>
        </div>
        <div id="a-error" class="alerta error oculto" role="alert"></div>
        <button class="btn sec" style="margin-top:.75rem">Registrar acuse</button>
      </form>
    </fieldset>

    <h3 style="margin-top:1.25rem">Historial (trazabilidad)</h3>
    <ol class="timeline">${r.historial.slice().reverse().map((h) => `
      <li><div>${badge(h.estado)}</div><div style="margin-top:.25rem">${esc(h.nota || "")}</div>
      <span class="fuente">${esc(h.fuente_label)}</span>
      ${h.evidencia ? `<div class="ev">Evidencia: ${esc(h.evidencia)}</div>` : ""}
      <div class="meta">${fmtFechaHora(h.fecha)} · ${esc(h.autor)}</div></li>`).join("")}</ol>
`;
  d.classList.remove("oculto");
  $("#velo").classList.remove("oculto");
  d.scrollTop = 0;
  $("#d-cerrar").addEventListener("click", cerrarDetalle);

  // Regla visible: "atendido" exige confirmación real + evidencia.
  const regla = () => {
    const est = $("#c-estado").value, fu = $("#c-fuente").value;
    const exige = est === "atendido" || fu === "respuesta_autoridad" || fu === "acuse_autoridad";
    $("#c-ev-opc").textContent = exige ? "(obligatoria)" : "(opcional)";
    const box = $("#c-regla");
    if (est === "atendido" && !CAT.fuentes_atendido.includes(fu)) {
      box.textContent = "Para marcar como ATENDIDO necesitas una confirmación real: verificación en sitio, respuesta oficial de la autoridad o confirmación ciudadana.";
      box.classList.remove("oculto");
    } else box.classList.add("oculto");
  };
  $("#c-estado").addEventListener("change", regla);
  $("#c-fuente").addEventListener("change", regla);
  regla();

  $("#f-estado-cambio").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#c-error");
    err.classList.add("oculto");
    try {
      const nr = await apiAdmin("POST", `/api/admin/reportes/${r.folio}/estado`, {
        estado: $("#c-estado").value, fuente: $("#c-fuente").value,
        evidencia: $("#c-evidencia").value, nota: $("#c-nota").value,
      });
      toast("Estado actualizado");
      actualizar(nr);
    } catch (ex) { err.textContent = ex.message; err.classList.remove("oculto"); }
  });
  $("#f-autoridad").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#a-error");
    err.classList.add("oculto");
    try {
      const nr = await apiAdmin("POST", `/api/admin/reportes/${r.folio}/autoridad`, {
        dependencia: $("#a-dep").value, referencia: $("#a-ref").value, fecha: $("#a-fecha").value,
      });
      toast("Acuse registrado");
      actualizar(nr);
    } catch (ex) { err.textContent = ex.message; err.classList.remove("oculto"); }
  });
}

function actualizar(nr) {
  const i = LISTA.findIndex((x) => x.folio === nr.folio);
  if (i >= 0) LISTA[i] = nr;
  pintarDetalle(nr);
  cargar();
}

// ---------------------------------------------------------------- exportar
$("#btn-csv").addEventListener("click", async () => {
  try {
    const blob = await apiAdmin("GET", "/api/admin/export.csv?" + params());
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `reportes_agua_${hoyISO()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (e) { toast(e.message); }
});

// ---------------------------------------------------------------- administradores
$("#btn-admins").addEventListener("click", pintarAdmins);
async function pintarAdmins() {
  let lista = [];
  try { lista = await apiAdmin("GET", "/api/admin/administradores"); } catch (e) { return toast(e.message); }
  const d = $("#detalle");
  d.innerHTML = `
    <button class="btn sec chico cerrar" id="d-cerrar">Cerrar ✕</button>
    <h2>👥 Administradores</h2>
    <p class="ayuda">Cuentas de la tabla <strong>Administrador</strong> de Smart-Water.db.</p>
    <table><thead><tr><th>Nombre</th><th>Usuario</th><th>Localidad</th><th>Correo</th></tr></thead>
    <tbody>${lista.map((a) => `<tr style="cursor:default"><td>${esc(a.nombre)}</td><td class="mono">${esc(a.usuario)}</td><td>${esc(a.localidad)}</td><td>${esc(a.correo)}</td></tr>`).join("")}</tbody></table>
    <fieldset>
      <legend>Agregar administrador</legend>
      <form id="f-nuevo-admin">
        <label for="na-nombre">Nombre completo</label><input id="na-nombre" maxlength="80" required>
        <div class="fila">
          <div><label for="na-usuario">Usuario</label><input id="na-usuario" maxlength="30" pattern="[A-Za-z0-9._\\-]{3,30}" required></div>
          <div><label for="na-pass">Contraseña</label><input id="na-pass" type="password" minlength="6" autocomplete="new-password" required></div>
        </div>
        <div class="fila">
          <div><label for="na-localidad">Localidad</label><input id="na-localidad" maxlength="80" required></div>
          <div><label for="na-correo">Correo</label><input id="na-correo" type="email" maxlength="120" required></div>
        </div>
        <div id="na-error" class="alerta error oculto" role="alert"></div>
        <button class="btn" style="margin-top:.75rem">Agregar</button>
      </form>
    </fieldset>`;
  d.classList.remove("oculto");
  $("#velo").classList.remove("oculto");
  $("#d-cerrar").addEventListener("click", cerrarDetalle);
  $("#f-nuevo-admin").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiAdmin("POST", "/api/admin/registro", {
        nombre: $("#na-nombre").value, usuario: $("#na-usuario").value, contrasena: $("#na-pass").value,
        localidad: $("#na-localidad").value, correo: $("#na-correo").value,
      });
      toast("Administrador agregado");
      pintarAdmins();
    } catch (ex) { $("#na-error").textContent = ex.message; $("#na-error").classList.remove("oculto"); }
  });
}

if (perfilGuardado() === "usuario") { TOKEN = null; mostrarLogin(); }
else if (TOKEN) entrar();
else mostrarLogin();
