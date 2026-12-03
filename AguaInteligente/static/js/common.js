// Utilidades compartidas entre la app ciudadana y el panel administrativo.
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Perfil del dispositivo
// La primera vez se elige "usuario" o "admin"; la elección queda guardada en este navegador
// y desde entonces solo se ofrece iniciar sesión con ese perfil.
// Para la demo: abrir la página con ?restablecer borra la elección.
const PERFIL_KEY = "agua_perfil";
if (new URLSearchParams(location.search).has("restablecer")) {
  localStorage.removeItem(PERFIL_KEY);
  sessionStorage.clear();
  history.replaceState(null, "", location.pathname);
}
const perfilGuardado = () => localStorage.getItem(PERFIL_KEY);
const fijarPerfil = (p) => localStorage.setItem(PERFIL_KEY, p);

// Si se abre el .html con doble clic (file://) no hay servidor detrás: avisamos cómo arrancarlo.
const ABIERTO_COMO_ARCHIVO = location.protocol === "file:";
if (ABIERTO_COMO_ARCHIVO) {
  document.addEventListener("DOMContentLoaded", () => {
    const pagina = location.pathname.endsWith("admin.html") ? "admin" : "";
    const aviso = document.createElement("div");
    aviso.className = "alerta warn";
    aviso.style.cssText = "max-width:760px;margin:1rem auto";
    aviso.innerHTML = `<strong>Esta página necesita el servidor.</strong> Abriste el archivo directamente, y así el navegador no puede guardar ni leer reportes.
      <ol style="margin:.5rem 0 0">
        <li>En la carpeta <strong>AguaInteligente</strong>, da doble clic en <strong>${pagina ? "iniciar-admin.bat" : "iniciar.bat"}</strong> y deja esa ventana abierta.</li>
        <li>Se abrirá solo. Si no, entra a <a href="http://localhost:8000/${pagina}">http://localhost:8000/${pagina}</a></li>
      </ol>`;
    document.querySelector("main")?.prepend(aviso);
  });
}

async function api(metodo, url, cuerpo, token) {
  const opts = { method: metodo, headers: {} };
  if (cuerpo !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(cuerpo);
  }
  if (token) opts.headers.Authorization = "Bearer " + token;
  if (ABIERTO_COMO_ARCHIVO) {
    throw new Error("Abriste el archivo directamente. Inicia el servidor con iniciar-admin.bat (doble clic) y usa http://localhost:8000/admin");
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new Error("No hay conexión con el servidor. ¿Está abierta la ventana de iniciar.bat? Inténtalo de nuevo.");
  }
  const tipo = res.headers.get("Content-Type") || "";
  const data = tipo.includes("json") ? await res.json() : await res.blob();
  if (!res.ok) {
    const e = new Error((data && data.error) || "Ocurrió un error.");
    e.status = res.status;
    throw e;
  }
  return data;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function fmtFecha(iso) {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${+d} ${MESES[+m - 1]} ${y}`;
}
function fmtFechaHora(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function hace(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `hace ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} días`;
}
function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const ICONOS = { fuga_via: "💧", fuga_toma: "🚰", sin_agua: "🚱", baja_presion: "📉", calidad: "🧪", drenaje: "🕳️", otro: "❔" };
const COLOR_ESTADO = { recibido: "#475569", en_revision: "#b45309", atendido: "#15803d", cerrado: "#1e3a8a" };
const ESTADOS = ["recibido", "en_revision", "atendido", "cerrado"];
const ESTADO_CORTO = { recibido: "Recibido", en_revision: "En revisión", atendido: "Atendido", cerrado: "Cerrado" };

const badge = (estado, label) => `<span class="badge st-${esc(estado)}">${esc(label || ESTADO_CORTO[estado])}</span>`;

function toast(msg, ms = 2600) {
  const t = document.createElement("div");
  t.className = "toast";
  t.setAttribute("role", "status");
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// ---------- Gráficas ligeras sin librerías
function graficaBarras(el, items, { color = "var(--brand)", max } = {}) {
  const tope = max || Math.max(1, ...items.map((i) => i.n));
  el.innerHTML = items.length
    ? `<div class="barras">${items
        .map(
          (i) => `<div class="barra" title="${esc(i.label)}: ${i.n}">
            <span class="et">${esc(i.label)}</span>
            <span class="pista"><i style="width:${(i.n / tope) * 100}%;background:${i.color || color}"></i></span>
            <span class="n">${i.n}</span></div>`
        )
        .join("")}</div>`
    : `<p class="ayuda">Sin datos para estos filtros.</p>`;
}

function graficaLocalidades(el, items) {
  const tope = Math.max(1, ...items.map((i) => i.n));
  el.innerHTML = items.length
    ? `<div class="barras">${items
        .map(
          (i) => `<div class="barra" title="${esc(i.label)}: ${i.abiertos} abiertos, ${i.atendidos} atendidos/cerrados">
          <span class="et">${esc(i.label)}</span>
          <span class="pista">
            <i style="width:${(i.abiertos / tope) * 100}%;background:#f59e0b"></i>
            <i style="width:${(i.atendidos / tope) * 100}%;background:#0891b2"></i>
          </span>
          <span class="n">${i.n}</span></div>`
        )
        .join("")}</div>
        <div class="leyenda"><span><i style="background:#f59e0b"></i>Abiertos</span><span><i style="background:#0891b2"></i>Atendidos o cerrados</span></div>`
    : `<p class="ayuda">Sin datos para estos filtros.</p>`;
}

function graficaDias(el, dias) {
  const tope = Math.max(1, ...dias.map((d) => d.n));
  el.innerHTML = `<div class="columnas" role="img" aria-label="Reportes por día, últimos 30 días">${dias
    .map((d) => `<div style="height:${(d.n / tope) * 100}%" title="${fmtFecha(d.fecha)}: ${d.n} reporte(s)"></div>`)
    .join("")}</div><div class="ejes"><span>${fmtFecha(dias[0].fecha)}</span><span>Pico: ${tope}/día</span><span>Hoy</span></div>`;
}

function kpis(el, s) {
  const e = Object.fromEntries(s.por_estado.map((x) => [x.clave, x.n]));
  const abiertos = e.recibido + e.en_revision;
  const resueltos = e.atendido + e.cerrado;
  const pct = (n) => (s.total ? Math.round((n / s.total) * 100) : 0);
  const h = s.horas_promedio_atencion;
  const tiempo = h == null ? "—" : h < 48 ? `${Math.round(h)} h` : `${(h / 24).toFixed(1)} días`;
  el.innerHTML = `
    <div class="kpi"><div class="l">Reportes</div><div class="v">${s.total}</div><div class="s">con los filtros actuales</div></div>
    <div class="kpi"><div class="l">Abiertos</div><div class="v" style="color:#b45309">${abiertos}</div><div class="s">${e.recibido} sin revisar · ${e.en_revision} en revisión</div></div>
    <div class="kpi"><div class="l">Atendidos o cerrados</div><div class="v" style="color:#15803d">${resueltos}</div><div class="s">${pct(resueltos)}% del total</div></div>
    <div class="kpi"><div class="l">Tiempo promedio a "atendido"</div><div class="v">${tiempo}</div><div class="s">medido en ${s.atendidos_medidos} reportes</div></div>
    <div class="kpi"><div class="l">Con acuse de autoridad</div><div class="v">${pct(s.con_acuse_autoridad)}%</div><div class="s">${s.con_acuse_autoridad} con referencia oficial</div></div>`;
}


// =====================================================================================
// Mapas dentro de la página
//  - Con clave de Google Maps (archivo google_maps_key.txt o AGUA_GOOGLE_MAPS_KEY): mapa
//    interactivo de Google con buscador de lugares.
//  - Sin clave: mapa interactivo (calles / satélite) con buscador de direcciones, y la
//    vista de Google Maps incrustada para ver el punto elegido. Nada abre otra página.
// =====================================================================================
let GKEY = "";
let _promesaGoogle = null;
function cargarGoogleMaps() {
  if (!GKEY) return Promise.resolve(false);
  if (window.google?.maps?.Map) return Promise.resolve(true);
  return (_promesaGoogle ||= new Promise((ok) => {
    window.__googleListo = () => ok(true);
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GKEY)}&libraries=places&language=es&region=MX&callback=__googleListo&loading=async`;
    s.async = true;
    s.onerror = () => ok(false);
    document.head.appendChild(s);
    setTimeout(() => ok(!!window.google?.maps?.Map), 10000);
  }));
}
window.gm_authFailure = () => toast("La clave de Google Maps no es válida o no tiene permisos. Revisa google_maps_key.txt.", 6000);

// Vista de Google Maps incrustada (no necesita clave): muestra un punto dentro de la página.
const googleEmbed = (lat, lng, zoom = 17) =>
  `<iframe class="gembed" title="Ubicación en Google Maps" loading="lazy" referrerpolicy="no-referrer-when-downgrade"
     src="https://maps.google.com/maps?q=${lat},${lng}&z=${zoom}&hl=es&output=embed"></iframe>`;

// Crea un mapa con la misma interfaz sea Google o el alternativo.
async function nuevoMapa(el, centro, zoom = 13) {
  if (await cargarGoogleMaps()) return mapaGoogle(el, centro, zoom);
  return mapaLibre(el, centro, zoom);
}

function mapaGoogle(el, c, z) {
  const g = google.maps;
  const m = new g.Map(el, { center: { lat: c[0], lng: c[1] }, zoom: z, mapTypeControl: true, streetViewControl: false,
    fullscreenControl: true, gestureHandling: "cooperative", clickableIcons: false });
  let pin = null, capa = [];
  return {
    tipo: "google",
    alClic(cb) { m.addListener("click", (e) => cb(e.latLng.lat(), e.latLng.lng())); },
    pin(lat, lng, { centrar = false, alArrastrar } = {}) {
      if (!pin) {
        pin = new g.Marker({ map: m, draggable: !!alArrastrar });
        if (alArrastrar) pin.addListener("dragend", (e) => alArrastrar(e.latLng.lat(), e.latLng.lng()));
      }
      pin.setPosition({ lat, lng });
      if (centrar) { m.setCenter({ lat, lng }); m.setZoom(17); }
    },
    quitarPin() { if (pin) { pin.setMap(null); pin = null; } },
    puntos(lista, alClic) {
      capa.forEach((x) => x.setMap(null));
      capa = lista.map((p) => {
        const mk = new g.Marker({ map: m, position: { lat: p.lat, lng: p.lng }, title: p.titulo || "",
          icon: { path: g.SymbolPath.CIRCLE, scale: 7, fillColor: COLOR_ESTADO[p.estado], fillOpacity: 0.9, strokeColor: "#fff", strokeWeight: 2 } });
        if (alClic) mk.addListener("click", () => alClic(p));
        return mk;
      });
      if (lista.length) {
        const b = new g.LatLngBounds();
        lista.forEach((p) => b.extend({ lat: p.lat, lng: p.lng }));
        m.fitBounds(b, 30);
        if (lista.length === 1) m.setZoom(15);
      }
    },
    refrescar() {},
    // Buscador de Google Places sobre un <input>; devuelve true si lo activó.
    buscador(input, cb) {
      const ac = new g.places.Autocomplete(input, { fields: ["geometry", "name", "formatted_address"] });
      ac.bindTo("bounds", m);
      ac.addListener("place_changed", () => {
        const p = ac.getPlace();
        if (p.geometry) cb(p.geometry.location.lat(), p.geometry.location.lng(), p.formatted_address || p.name);
      });
      return true;
    },
  };
}

function mapaLibre(el, c, z) {
  if (typeof window.L === "undefined") {
    el.innerHTML = `<p class="ayuda" style="padding:1rem">El mapa no está disponible sin conexión. Puedes escribir la referencia del sitio.</p>`;
    el.style.height = "auto";
    return null;
  }
  const m = L.map(el, { scrollWheelZoom: false }).setView(c, z);
  // CARTO Voyager: los servidores de teselas de OpenStreetMap bloquean (403) a sitios como este.
  const calles = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
    maxZoom: 20, subdomains: "abcd",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(m);
  const satelite = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, attribution: "Imágenes &copy; Esri",
  });
  L.control.layers({ "Mapa": calles, "Satélite": satelite }, null, { position: "topright" }).addTo(m);
  let pin = null, capa = null;
  return {
    tipo: "libre",
    alClic(cb) { m.on("click", (e) => cb(e.latlng.lat, e.latlng.lng)); },
    pin(lat, lng, { centrar = false, alArrastrar } = {}) {
      if (!pin) {
        pin = L.marker([lat, lng], { draggable: !!alArrastrar }).addTo(m);
        if (alArrastrar) pin.on("dragend", () => { const p = pin.getLatLng(); alArrastrar(p.lat, p.lng); });
      } else pin.setLatLng([lat, lng]);
      if (centrar) m.setView([lat, lng], 17);
    },
    quitarPin() { if (pin) { pin.remove(); pin = null; } },
    puntos(lista, alClic) {
      capa && capa.remove();
      capa = L.layerGroup(lista.map((p) => {
        const mk = L.circleMarker([p.lat, p.lng], { radius: 7, weight: 2, color: "#fff", fillColor: COLOR_ESTADO[p.estado], fillOpacity: 0.9 });
        if (p.titulo) mk.bindTooltip(p.titulo);
        if (alClic) mk.on("click", () => alClic(p));
        return mk;
      })).addTo(m);
      if (lista.length) m.fitBounds(lista.map((p) => [p.lat, p.lng]), { padding: [20, 20], maxZoom: 15 });
    },
    refrescar() { setTimeout(() => m.invalidateSize(), 50); },
    buscador() { return false; },
  };
}

// Buscador de direcciones sin clave (OpenStreetMap Nominatim), con preferencia por la zona del centro.
async function buscarDireccion(texto, centro) {
  const [la, lo] = centro;
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=es&q=${encodeURIComponent(texto)}` +
    `&viewbox=${lo - 0.6},${la + 0.6},${lo + 0.6},${la - 0.6}`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("El buscador de direcciones no respondió. Intenta de nuevo o marca el punto en el mapa.");
  return (await res.json()).map((r) => ({ lat: +r.lat, lng: +r.lon, nombre: r.display_name }));
}

function leyendaEstados() {
  return `<div class="leyenda">${ESTADOS.map((e) => `<span><i style="background:${COLOR_ESTADO[e]}"></i>${ESTADO_CORTO[e]}</span>`).join("")}</div>`;
}
