#!/usr/bin/env python3
"""
Smart Water — plataforma ciudadana de reportes de incidencias de agua.

Servidor sin dependencias externas (solo la biblioteca estándar de Python 3.10+).
Usa la base de datos Smart-Water.db (tablas Administrador, Usuario, Reportes e Historial).

    python server.py

Variables de entorno:
    PORT         puerto (8000)
    AGUA_DB      ruta de la base de datos (por defecto: Smart-Water.db junto a server.py)
    AGUA_CENTRO  "lat,lng" del centro del mapa (19.4326,-99.1332)
    AGUA_CODIGO_ADMIN  si se define, se pide este código para crear el PRIMER administrador
                       (útil en un demo público para que nadie más lo tome)
"""
import base64
import csv
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import traceback
import unicodedata
from datetime import date, datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import urllib.request
from urllib.parse import parse_qs, unquote, urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
FOTOS = os.path.join(BASE, "data", "fotos")
# Base de datos: Smart-Water.db en la carpeta del proyecto (si no existe, se crea vacía al iniciar).
DB_PATH = os.environ.get("AGUA_DB") or os.path.join(BASE, "Smart-Water.db")

PORT = int(os.environ.get("PORT", "8000"))
_c = os.environ.get("AGUA_CENTRO", "19.4326,-99.1332").split(",")
CENTRO = [float(_c[0]), float(_c[1])]
CODIGO_ADMIN = os.environ.get("AGUA_CODIGO_ADMIN", "").strip()
DETRAS_DE_PROXY = os.environ.get("AGUA_DETRAS_DE_PROXY") == "1" or bool(os.environ.get("RENDER"))


def clave_google_maps():
    """Clave opcional de Google Maps JavaScript API: variable AGUA_GOOGLE_MAPS_KEY o archivo google_maps_key.txt.
    Sin clave, la página usa su propio mapa con buscador y muestra Google Maps incrustado para ver el punto."""
    k = os.environ.get("AGUA_GOOGLE_MAPS_KEY", "").strip()
    archivo = os.path.join(BASE, "google_maps_key.txt")
    if not k and os.path.isfile(archivo):
        with open(archivo, encoding="utf-8") as f:
            k = f.read().strip()
    return k if re.fullmatch(r"[A-Za-z0-9_\-]{20,60}", k) else ""


MAX_BODY = 5 * 1024 * 1024
MAX_FOTO = 3 * 1024 * 1024
SESION_HORAS = 12

# ----------------------------------------------------------------------------- catálogos
TIPOS = {
    "fuga_via": "Fuga en vía pública",
    "fuga_toma": "Fuga en toma domiciliaria",
    "sin_agua": "Interrupción del suministro",
    "baja_presion": "Baja presión",
    "calidad": "Agua turbia o con mal olor",
    "drenaje": "Drenaje desbordado",
    "otro": "Otra incidencia",
}
ESTADOS = ["recibido", "en_revision", "atendido", "cerrado"]
ESTADO_LABEL = {
    "recibido": "Recibido por la plataforma",
    "en_revision": "En revisión",
    "atendido": "Atendido",
    "cerrado": "Cerrado",
}
# Regla del reto: nunca afirmar que una autoridad recibió o atendió un reporte sin confirmación real;
# por eso cada cambio de estado guarda su fuente y su evidencia.
FUENTES = {
    "sistema": "Registro automático de la plataforma",
    "moderacion": "Revisión del equipo de moderación",
    "verificacion_sitio": "Verificación en sitio (con evidencia)",
    "acuse_autoridad": "Acuse de recibo de la autoridad",
    "respuesta_autoridad": "Respuesta oficial de la autoridad",
    "confirmacion_ciudadana": "Confirmación de la persona que reportó",
}
FUENTES_ATENDIDO = {"verificacion_sitio", "respuesta_autoridad", "confirmacion_ciudadana"}

ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # sin 0/O, 1/I/L para evitar confusiones


# ----------------------------------------------------------------------------- utilidades
class ApiError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.msg, self.status = msg, status


def ahora():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def norm(texto):
    t = unicodedata.normalize("NFD", texto or "")
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", t).strip().lower()


def limpiar(texto, maximo):
    return re.sub(r"\s+", " ", str(texto or "")).strip()[:maximo]


def limpiar_localidad(texto):
    t = limpiar(texto, 80)
    return " ".join(p[:1].upper() + p[1:] for p in t.split(" "))


def digito_control(cuerpo):
    return ALFABETO[sum((i + 1) * ALFABETO.index(c) for i, c in enumerate(cuerpo)) % len(ALFABETO)]


def nuevo_folio():
    cuerpo = "".join(secrets.choice(ALFABETO) for _ in range(5))
    return f"AGU-{cuerpo}{digito_control(cuerpo)}"


def normalizar_folio(texto):
    t = re.sub(r"[^A-Z0-9]", "", (texto or "").upper())
    if len(t) == 9 and t.startswith("AGU"):
        t = t[3:]
    if len(t) != 6 or any(c not in ALFABETO for c in t) or digito_control(t[:5]) != t[5]:
        return None
    return f"AGU-{t}"


# ----------------------------------------------------------------------------- Google Maps
# Formatos que entiende: enlaces largos (con !3d…!4d…, @lat,lng, ?q=lat,lng), coordenadas copiadas
# ("19.4326, -99.1332") y enlaces cortos de "Compartir" (maps.app.goo.gl), que se resuelven aquí.
PATRONES_COORDS = [
    r"!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)",                                   # punto exacto del lugar
    r"[?&](?:q|ll|query|destination|center|sll)=(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)",
    r"/(?:search|place|dir)/(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)",
    r"@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)",                                        # centro del mapa
    r"^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$",                           # coordenadas sueltas
]
HOSTS_CORTOS = {"maps.app.goo.gl", "goo.gl", "g.co"}


def coords_de_texto(texto):
    t = unquote(unquote(str(texto or "")))
    for pat in PATRONES_COORDS:
        m = re.search(pat, t)
        if m:
            lat, lng = float(m.group(1)), float(m.group(2))
            if -90 <= lat <= 90 and -180 <= lng <= 180:
                return {"lat": round(lat, 6), "lng": round(lng, 6)}
    return None


def es_host_google(host):
    host = (host or "").lower()
    return host in HOSTS_CORTOS or re.fullmatch(r"(?:[a-z0-9-]+\.)*google\.[a-z.]{2,6}", host) is not None


class _SoloGoogle(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not es_host_google(urlparse(newurl).hostname):
            raise ApiError("El enlace no lleva a Google Maps.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def resolver_enlace_maps(url):
    """Sigue un enlace corto de Google Maps (solo dominios de Google) y extrae las coordenadas."""
    p = urlparse(url)
    if p.scheme not in ("http", "https") or (p.hostname or "").lower() not in HOSTS_CORTOS:
        return None
    abridor = urllib.request.build_opener(_SoloGoogle)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "es"})
    try:
        with abridor.open(req, timeout=8) as res:
            final = res.geturl()
            c = coords_de_texto(final)
            if c:
                return c
            cuerpo = res.read(400_000).decode("utf-8", "ignore")
    except ApiError:
        raise
    except Exception:
        raise ApiError("No pudimos abrir ese enlace de Google Maps. Copia las coordenadas en su lugar.", 502)
    return coords_de_texto(cuerpo)


# Contraseñas: PBKDF2-SHA256 con sal (nunca se guardan en texto plano).
def hash_contrasena(clave):
    sal = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", clave.encode(), bytes.fromhex(sal), 200_000).hex()
    return f"pbkdf2${200_000}${sal}${h}"


def verificar_contrasena(clave, guardada):
    if not guardada:
        return False
    if guardada.startswith("pbkdf2$"):
        _, it, sal, h = guardada.split("$")
        calc = hashlib.pbkdf2_hmac("sha256", clave.encode(), bytes.fromhex(sal), int(it)).hex()
        return hmac.compare_digest(calc, h)
    return hmac.compare_digest(clave, guardada)  # contraseñas antiguas en texto plano (se actualizan al entrar)


# ----------------------------------------------------------------------------- base de datos
# Se conservan las tablas y columnas originales de Smart-Water.db y se agregan las que la app necesita.
TABLAS = {
    "Administrador": """CREATE TABLE "{n}" (
        "id_administrador" INTEGER PRIMARY KEY AUTOINCREMENT,
        "nombre"      TEXT NOT NULL,
        "usuario"     TEXT NOT NULL UNIQUE COLLATE NOCASE,
        "contraseña"  TEXT NOT NULL,
        "localidad"   TEXT NOT NULL,
        "correo"      TEXT NOT NULL,
        "creado"      TEXT NOT NULL DEFAULT ''
    )""",
    "Usuario": """CREATE TABLE "{n}" (
        "id_usuario"  INTEGER PRIMARY KEY AUTOINCREMENT,
        "nombre"      TEXT NOT NULL,
        "usuario"     TEXT NOT NULL UNIQUE COLLATE NOCASE,
        "contraseña"  TEXT NOT NULL,
        "localidad"   TEXT NOT NULL,
        "correo"      TEXT NOT NULL,
        "creado"      TEXT NOT NULL DEFAULT ''
    )""",
    "Reportes": """CREATE TABLE "{n}" (
        "id_folio"         INTEGER PRIMARY KEY AUTOINCREMENT,
        "folio"            TEXT NOT NULL UNIQUE,
        "tipo"             TEXT NOT NULL,
        "Estado"           TEXT NOT NULL DEFAULT 'recibido',
        "localidad"        TEXT NOT NULL,
        "fecha_inicio"     TEXT NOT NULL,
        "fecha_fin"        TEXT,
        "id_administrador" INTEGER REFERENCES "Administrador"("id_administrador"),
        "id_usuario"       INTEGER REFERENCES "Usuario"("id_usuario"),
        "descripcion"      TEXT NOT NULL DEFAULT '',
        "referencia"       TEXT,
        "lat"              REAL,
        "lng"              REAL,
        "foto"             TEXT,
        "localidad_norm"   TEXT NOT NULL DEFAULT '',
        "autoridad"        TEXT,
        "autoridad_ref"    TEXT,
        "autoridad_fecha"  TEXT,
        "creado"           TEXT NOT NULL DEFAULT '',
        "actualizado"      TEXT NOT NULL DEFAULT ''
    )""",
    "Historial": """CREATE TABLE "{n}" (
        "id_historial"     INTEGER PRIMARY KEY AUTOINCREMENT,
        "id_folio"         INTEGER NOT NULL REFERENCES "Reportes"("id_folio") ON DELETE CASCADE,
        "Estado"           TEXT NOT NULL,
        "nota"             TEXT,
        "fuente"           TEXT NOT NULL,
        "evidencia"        TEXT,
        "autor"            TEXT NOT NULL,
        "id_administrador" INTEGER REFERENCES "Administrador"("id_administrador"),
        "fecha"            TEXT NOT NULL
    )""",
}
INDICES = """
CREATE INDEX IF NOT EXISTS ix_rep_estado ON "Reportes"("Estado");
CREATE INDEX IF NOT EXISTS ix_rep_loc ON "Reportes"("localidad_norm");
CREATE INDEX IF NOT EXISTS ix_rep_usuario ON "Reportes"("id_usuario");
CREATE INDEX IF NOT EXISTS ix_hist_folio ON "Historial"("id_folio");
"""
# Valores para filas antiguas al agregar columnas obligatorias.
RELLENO = {
    "Reportes": {"folio": "'LEG-' || \"id_folio\"", "localidad_norm": "lower(\"localidad\")",
                 "creado": "\"fecha_inicio\"", "actualizado": "\"fecha_inicio\""},
}

LOCK = threading.Lock()


def db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _clave_col(nombre):
    return norm(nombre).replace("ñ", "n")


def migrar():
    """Crea o actualiza las tablas de Smart-Water.db sin perder datos (procedimiento oficial de SQLite)."""
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    os.makedirs(FOTOS, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, isolation_level=None)  # transacción manejada a mano
    conn.execute("PRAGMA foreign_keys = OFF")
    cambios = []
    try:
        conn.execute("BEGIN IMMEDIATE")
        for nombre, plantilla in TABLAS.items():
            fila = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (nombre,)).fetchone()
            nuevo_sql = plantilla.format(n=nombre)
            if not fila:
                conn.execute(nuevo_sql)
                cambios.append(f"creada {nombre}")
                continue
            # ¿Ya tiene el esquema esperado? (mismas columnas y sin referencias rotas)
            viejas = [r[1] for r in conn.execute(f'PRAGMA table_info("{nombre}")')]
            conn.execute(plantilla.format(n="__esquema_tmp"))
            esperadas = [r[1] for r in conn.execute('PRAGMA table_info("__esquema_tmp")')]
            conn.execute('DROP TABLE "__esquema_tmp"')
            if [_clave_col(c) for c in viejas] == [_clave_col(c) for c in esperadas] and 'REFERENCES ""' not in fila[0]:
                continue
            # Reconstruir: tabla nueva, copiar columnas en común, borrar la vieja, renombrar.
            conn.execute(plantilla.format(n=nombre + "__nueva"))
            mapa = {_clave_col(c): c for c in viejas}
            destino, origen = [], []
            for col in esperadas:
                k = _clave_col(col)
                relleno = RELLENO.get(nombre, {}).get(col)
                if k in mapa:
                    destino.append(f'"{col}"')
                    origen.append(f'COALESCE("{mapa[k]}", {relleno})' if relleno else f'"{mapa[k]}"')
                elif relleno:
                    destino.append(f'"{col}"'); origen.append(relleno)
            conn.execute(f'INSERT INTO "{nombre}__nueva" ({", ".join(destino)}) SELECT {", ".join(origen)} FROM "{nombre}"')
            conn.execute(f'DROP TABLE "{nombre}"')
            conn.execute(f'ALTER TABLE "{nombre}__nueva" RENAME TO "{nombre}"')
            cambios.append(f"actualizada {nombre}")
        problemas = conn.execute("PRAGMA foreign_key_check").fetchall()
        if problemas:
            raise RuntimeError(f"La migración dejó referencias inválidas: {problemas[:5]}")
        conn.execute("COMMIT")
        conn.executescript(INDICES)
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()
    return cambios


# ----------------------------------------------------------------------------- sesiones
SESIONES = {}  # token -> {"rol", "id", "nombre", "usuario", "localidad", "exp"}


def crear_sesion(rol, fila, id_col):
    tok = secrets.token_urlsafe(32)
    SESIONES[tok] = {"rol": rol, "id": fila[id_col], "nombre": fila["nombre"], "usuario": fila["usuario"],
                     "localidad": fila["localidad"], "exp": time.time() + SESION_HORAS * 3600}
    return {"token": tok, "nombre": fila["nombre"], "usuario": fila["usuario"], "localidad": fila["localidad"], "rol": rol}


_rate = {}


def limitar(clave, maximo, ventana_s):
    t = time.time()
    hits = [x for x in _rate.get(clave, []) if t - x < ventana_s]
    if len(hits) >= maximo:
        raise ApiError("Demasiados intentos. Espera unos minutos e inténtalo de nuevo.", 429)
    hits.append(t)
    _rate[clave] = hits


# ----------------------------------------------------------------------------- serialización
def reporte_dict(conn, r, admin=False):
    d = {
        "folio": r["folio"],
        "tipo": r["tipo"],
        "tipo_label": TIPOS.get(r["tipo"], r["tipo"]),
        "descripcion": r["descripcion"],
        "localidad": r["localidad"],
        "referencia": r["referencia"],
        "lat": r["lat"],
        "lng": r["lng"],
        "fecha_incidente": r["fecha_inicio"],
        "fecha_fin": r["fecha_fin"],
        "creado": r["creado"],
        "actualizado": r["actualizado"],
        "estado": r["Estado"],
        "estado_label": ESTADO_LABEL.get(r["Estado"], r["Estado"]),
        "foto_url": f"/fotos/{r['foto']}" if r["foto"] else None,
        "autoridad": (
            {"dependencia": r["autoridad"], "referencia": r["autoridad_ref"], "fecha": r["autoridad_fecha"]}
            if r["autoridad"] else None
        ),
    }
    if admin:
        u = conn.execute('SELECT nombre, usuario, correo FROM "Usuario" WHERE id_usuario=?', (r["id_usuario"],)).fetchone()
        a = conn.execute('SELECT nombre FROM "Administrador" WHERE id_administrador=?', (r["id_administrador"],)).fetchone()
        d["usuario"] = dict(u) if u else None
        d["administrador"] = a["nombre"] if a else None
    hist = conn.execute(
        'SELECT "Estado", nota, fuente, evidencia, autor, fecha FROM "Historial" WHERE id_folio=? ORDER BY id_historial',
        (r["id_folio"],)).fetchall()
    d["historial"] = [
        {
            "estado": h["Estado"],
            "estado_label": ESTADO_LABEL.get(h["Estado"], h["Estado"]),
            "nota": h["nota"],
            "fuente": h["fuente"],
            "fuente_label": FUENTES.get(h["fuente"], h["fuente"]),
            "evidencia": h["evidencia"],
            # El nombre de quien modera solo se ve en el panel.
            "autor": h["autor"] if admin or h["fuente"] in ("sistema", "confirmacion_ciudadana") else "Equipo de moderación",
            "fecha": h["fecha"],
        }
        for h in hist
    ]
    return d


def construir_filtros(q):
    """Filtros compartidos por listado, estadísticas y exportación."""
    where, args = [], []
    v = lambda k: (q.get(k) or [""])[0].strip()
    if v("localidad"):
        where.append("r.localidad_norm = ?"); args.append(norm(v("localidad")))
    if v("tipo") in TIPOS:
        where.append("r.tipo = ?"); args.append(v("tipo"))
    if v("estado") in ESTADOS:
        where.append('r."Estado" = ?'); args.append(v("estado"))
    if v("estado") == "abiertos":
        where.append("r.\"Estado\" IN ('recibido','en_revision')")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v("desde")):
        where.append("r.fecha_inicio >= ?"); args.append(v("desde"))
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v("hasta")):
        where.append("r.fecha_inicio <= ?"); args.append(v("hasta"))
    if v("q"):
        where.append("(r.folio LIKE ? OR r.descripcion LIKE ? OR r.referencia LIKE ?)")
        like = f"%{v('q')}%"; args += [like, like, like]
    return (" WHERE " + " AND ".join(where)) if where else "", args


def y(w):
    return w + (" AND " if w else " WHERE ")


def estadisticas(conn, q):
    w, a = construir_filtros(q)
    total = conn.execute(f'SELECT COUNT(*) FROM "Reportes" r{w}', a).fetchone()[0]
    por_estado = {e: 0 for e in ESTADOS}
    for row in conn.execute(f'SELECT "Estado" e, COUNT(*) n FROM "Reportes" r{w} GROUP BY "Estado"', a):
        if row["e"] in por_estado:
            por_estado[row["e"]] = row["n"]
    por_tipo = [
        {"clave": row["tipo"], "label": TIPOS.get(row["tipo"], row["tipo"]), "n": row["n"]}
        for row in conn.execute(f'SELECT tipo, COUNT(*) n FROM "Reportes" r{w} GROUP BY tipo ORDER BY n DESC', a)
    ]
    por_localidad = [
        {"label": row["loc"], "n": row["n"], "abiertos": row["abiertos"], "atendidos": row["atendidos"]}
        for row in conn.execute(
            f"""SELECT MIN(localidad) loc, COUNT(*) n,
                       SUM("Estado" IN ('recibido','en_revision')) abiertos,
                       SUM("Estado" IN ('atendido','cerrado')) atendidos
                FROM "Reportes" r{w} GROUP BY localidad_norm ORDER BY n DESC""", a)
    ]
    hace30 = (date.today() - timedelta(days=29)).isoformat()
    dias = {(date.today() - timedelta(days=i)).isoformat(): 0 for i in range(29, -1, -1)}
    for row in conn.execute(f'SELECT fecha_inicio f, COUNT(*) n FROM "Reportes" r{y(w)}r.fecha_inicio >= ? GROUP BY f', a + [hace30]):
        if row["f"] in dias:
            dias[row["f"]] = row["n"]
    t = conn.execute(
        f"""SELECT AVG((julianday(h.primera) - julianday(r.creado)) * 24) horas, COUNT(*) n
            FROM "Reportes" r JOIN (SELECT id_folio, MIN(fecha) primera FROM "Historial"
                                    WHERE "Estado"='atendido' GROUP BY id_folio) h ON h.id_folio = r.id_folio{w}""", a
    ).fetchone()
    con_acuse = conn.execute(f'SELECT COUNT(*) FROM "Reportes" r{y(w)}r.autoridad IS NOT NULL', a).fetchone()[0]
    return {
        "total": total,
        "por_estado": [{"clave": e, "label": ESTADO_LABEL[e], "n": por_estado[e]} for e in ESTADOS],
        "por_tipo": por_tipo,
        "por_localidad": por_localidad,
        "por_dia": [{"fecha": k, "n": v} for k, v in dias.items()],
        "horas_promedio_atencion": round(t["horas"], 1) if t["horas"] is not None else None,
        "atendidos_medidos": t["n"],
        "con_acuse_autoridad": con_acuse,
    }


# ----------------------------------------------------------------------------- servidor HTTP
MIME = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".html": "text/html",
        ".webmanifest": "application/manifest+json", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg"}


class Handler(SimpleHTTPRequestHandler):
    server_version = "SmartWater/2.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC, **kwargs)

    def guess_type(self, path):
        return MIME.get(os.path.splitext(path)[1].lower()) or super().guess_type(path)

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[{datetime.now():%H:%M:%S}] {self.address_string()} {fmt % args}\n")

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        if self.path.endswith((".html", ".js", ".css")) or self.path in ("/", "/admin"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        self.enrutar("GET")

    def do_POST(self):
        self.enrutar("POST")

    # --- helpers
    def enviar_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def leer_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ApiError("La solicitud es demasiado grande (máx. 5 MB).", 413)
        try:
            d = json.loads(self.rfile.read(n) or b"{}")
        except json.JSONDecodeError:
            raise ApiError("JSON inválido.")
        if not isinstance(d, dict):
            raise ApiError("JSON inválido.")
        return d

    def ip(self):
        # Detrás del proxy de un hosting (Render, Railway…) la IP real viene en X-Forwarded-For.
        # Solo se confía en ese encabezado si se activa con AGUA_DETRAS_DE_PROXY=1.
        if DETRAS_DE_PROXY:
            reenviada = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
            if reenviada:
                return reenviada
        return self.client_address[0]

    def sesion(self):
        auth = self.headers.get("Authorization", "")
        s = SESIONES.get(auth[7:] if auth.startswith("Bearer ") else "")
        return s if s and s["exp"] > time.time() else None

    def requiere(self, rol):
        s = self.sesion()
        if not s or s["rol"] != rol:
            raise ApiError("Tu sesión terminó. Inicia sesión de nuevo.", 401)
        return s

    def enrutar(self, metodo):
        url = urlparse(self.path)
        ruta = url.path
        if ruta.startswith("/api/"):
            try:
                self.api(metodo, ruta, parse_qs(url.query))
            except ApiError as e:
                self.enviar_json({"error": e.msg}, e.status)
            except Exception:
                traceback.print_exc()
                self.enviar_json({"error": "Error interno del servidor."}, 500)
            return
        if metodo != "GET":
            return self.send_error(405)
        if ruta.startswith("/fotos/"):
            return self.servir_foto(ruta[7:])
        if ruta in ("/admin", "/admin/"):
            self.path = "/admin.html"
        return super().do_GET()

    def servir_foto(self, nombre):
        if not re.fullmatch(r"[a-z0-9]{16,40}\.(jpg|png)", nombre):
            return self.send_error(404)
        p = os.path.join(FOTOS, nombre)
        if not os.path.isfile(p):
            return self.send_error(404)
        with open(p, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg" if nombre.endswith(".jpg") else "image/png")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=86400")
        self.end_headers()
        self.wfile.write(data)

    # --- API
    def api(self, metodo, ruta, q):
        m = re.fullmatch(r"/api/reportes/([A-Za-z0-9\-]+)(/verificacion)?", ruta)
        ma = re.fullmatch(r"/api/admin/reportes/([A-Za-z0-9\-]+)/(estado|autoridad)", ruta)
        G, P = metodo == "GET", metodo == "POST"

        if G and ruta == "/api/catalogos":
            locs = []
            s = self.sesion()
            if s and s["rol"] == "admin":  # la lista de localidades reportadas solo la ve el panel
                with db() as conn:
                    locs = [r[0] for r in conn.execute(
                        'SELECT MIN(localidad) FROM "Reportes" GROUP BY localidad_norm ORDER BY 1')]
            return self.enviar_json({
                "tipos": [{"clave": k, "label": v} for k, v in TIPOS.items()],
                "estados": [{"clave": k, "label": ESTADO_LABEL[k]} for k in ESTADOS],
                "fuentes": [{"clave": k, "label": v} for k, v in FUENTES.items() if k != "sistema"],
                "fuentes_atendido": sorted(FUENTES_ATENDIDO),
                "localidades": locs,
                "centro": CENTRO,
                "google_maps_key": clave_google_maps(),
            })

        # ---------- ubicación desde Google Maps (enlace o coordenadas)
        if G and ruta == "/api/ubicacion-google":
            s = self.sesion()
            if not s:
                raise ApiError("Inicia sesión para usar esta función.", 401)
            limitar(("maps", s["id"], s["rol"]), 30, 600)
            texto = (q.get("texto") or [""])[0].strip()[:2000]
            if not texto:
                raise ApiError("Pega un enlace o coordenadas de Google Maps.")
            c = coords_de_texto(texto)
            if not c:
                url = re.search(r"https?://\S+", texto)
                c = resolver_enlace_maps(url.group(0)) if url else None
            if not c:
                raise ApiError("No encontramos coordenadas en ese enlace. En Google Maps mantén presionado el lugar "
                               "y copia las coordenadas (ej. 19.4326, -99.1332), o usa Compartir → Copiar enlace.", 422)
            return self.enviar_json(c)

        # ---------- cuentas de usuario (tabla Usuario)
        if P and ruta == "/api/usuarios/registro":
            return self.registrar("Usuario", "id_usuario", "usuario", self.leer_json())
        if P and ruta == "/api/usuarios/login":
            return self.login("Usuario", "id_usuario", "usuario", self.leer_json())
        if G and ruta == "/api/mis-reportes":
            s = self.requiere("usuario")
            with db() as conn:
                rows = conn.execute('SELECT * FROM "Reportes" WHERE id_usuario=? ORDER BY creado DESC', (s["id"],)).fetchall()
                return self.enviar_json([reporte_dict(conn, r) for r in rows])

        # ---------- reportes
        if P and ruta == "/api/reportes":
            return self.crear_reporte(self.requiere("usuario"), self.leer_json())

        if m:
            folio = normalizar_folio(m.group(1))
            if not folio:
                raise ApiError("El folio no es válido. Revisa que esté escrito como AGU-XXXXXX.")
            s = self.sesion()
            if not s:
                raise ApiError("Inicia sesión para consultar reportes.", 401)
            with db() as conn:
                r = conn.execute('SELECT * FROM "Reportes" WHERE folio=?', (folio,)).fetchone()
            # Cada usuario solo puede ver sus propios reportes; el administrador ve todos.
            if not r or (s["rol"] == "usuario" and r["id_usuario"] != s["id"]):
                raise ApiError("No encontramos ese folio entre tus reportes.", 404)
            if G and not m.group(2):
                with db() as conn:
                    return self.enviar_json(reporte_dict(conn, r, admin=s["rol"] == "admin"))
            if P and m.group(2) == "/verificacion" and s["rol"] == "usuario":
                return self.verificar(r, s, self.leer_json())

        # ---------- administración (tabla Administrador)
        if G and ruta == "/api/admin/estado":
            with db() as conn:
                n = conn.execute('SELECT COUNT(*) FROM "Administrador"').fetchone()[0]
            return self.enviar_json({"hay_administradores": n > 0, "pide_codigo": bool(CODIGO_ADMIN)})
        if P and ruta == "/api/admin/login":
            return self.login("Administrador", "id_administrador", "admin", self.leer_json())
        if P and ruta == "/api/admin/registro":
            with db() as conn:
                hay = conn.execute('SELECT COUNT(*) FROM "Administrador"').fetchone()[0] > 0
            d = self.leer_json()
            if hay:  # el primer administrador se registra libremente; los demás los da de alta un administrador
                self.requiere("admin")
            elif CODIGO_ADMIN and not hmac.compare_digest(str(d.get("codigo") or "").strip(), CODIGO_ADMIN):
                limitar(("codigo_admin", self.ip()), 10, 3600)
                raise ApiError("El código de instalación no es correcto.", 403)
            return self.registrar("Administrador", "id_administrador", "admin", d, iniciar=not hay)
        if G and ruta == "/api/admin/administradores":
            self.requiere("admin")
            with db() as conn:
                rows = conn.execute('SELECT nombre, usuario, localidad, correo, creado FROM "Administrador" ORDER BY nombre').fetchall()
            return self.enviar_json([dict(r) for r in rows])

        if G and ruta == "/api/estadisticas":
            self.requiere("admin")
            with db() as conn:
                return self.enviar_json(estadisticas(conn, q))
        if G and ruta == "/api/mapa":
            self.requiere("admin")
            w, a = construir_filtros(q)
            with db() as conn:
                rows = conn.execute(f'SELECT folio, tipo, "Estado" e, lat, lng, localidad FROM "Reportes" r{y(w)}r.lat IS NOT NULL', a).fetchall()
            return self.enviar_json([{"folio": r["folio"], "tipo_label": TIPOS.get(r["tipo"], r["tipo"]), "estado": r["e"],
                                      "lat": r["lat"], "lng": r["lng"], "localidad": r["localidad"]} for r in rows])
        if G and ruta == "/api/admin/reportes":
            self.requiere("admin")
            w, a = construir_filtros(q)
            with db() as conn:
                rows = conn.execute(f'SELECT * FROM "Reportes" r{w} ORDER BY r.creado DESC LIMIT 500', a).fetchall()
                return self.enviar_json([reporte_dict(conn, r, admin=True) for r in rows])
        if G and ruta == "/api/admin/export.csv":
            self.requiere("admin")
            return self.exportar(q)
        if P and ma:
            s = self.requiere("admin")
            folio = normalizar_folio(ma.group(1))
            if not folio:
                raise ApiError("Folio inválido.")
            datos = self.leer_json()
            if ma.group(2) == "estado":
                return self.cambiar_estado(folio, datos, s)
            return self.registrar_autoridad(folio, datos, s)

        raise ApiError("Ruta no encontrada.", 404)

    # --- cuentas
    def registrar(self, tabla, id_col, rol, d, iniciar=True):
        limitar(("registro", self.ip()), 20, 3600)
        nombre = limpiar(d.get("nombre"), 80)
        usuario = limpiar(d.get("usuario"), 30)
        clave = str(d.get("contrasena") or "")
        localidad = limpiar_localidad(d.get("localidad"))
        correo = limpiar(d.get("correo"), 120).lower()
        if len(nombre) < 2:
            raise ApiError("Escribe tu nombre.")
        if not re.fullmatch(r"[A-Za-z0-9._\-]{3,30}", usuario):
            raise ApiError("El usuario debe tener de 3 a 30 caracteres: letras, números, punto, guion o guion bajo.")
        if len(clave) < 6:
            raise ApiError("La contraseña debe tener al menos 6 caracteres.")
        if len(localidad) < 2:
            raise ApiError("Escribe tu localidad o colonia.")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", correo):
            raise ApiError("Escribe un correo válido.")
        with LOCK, db() as conn:
            if conn.execute(f'SELECT 1 FROM "{tabla}" WHERE usuario = ? COLLATE NOCASE', (usuario,)).fetchone():
                raise ApiError("Ese nombre de usuario ya está ocupado. Elige otro.", 409)
            cur = conn.execute(
                f'INSERT INTO "{tabla}" (nombre, usuario, "contraseña", localidad, correo, creado) VALUES (?,?,?,?,?,?)',
                (nombre, usuario, hash_contrasena(clave), localidad, correo, ahora()))
            fila = conn.execute(f'SELECT * FROM "{tabla}" WHERE {id_col}=?', (cur.lastrowid,)).fetchone()
        if iniciar:
            return self.enviar_json(crear_sesion(rol, fila, id_col), 201)
        return self.enviar_json({"ok": True, "usuario": usuario}, 201)

    def login(self, tabla, id_col, rol, d):
        limitar(("login", rol, self.ip()), 15, 600)
        usuario = limpiar(d.get("usuario"), 30)
        clave = str(d.get("contrasena") or "")
        with LOCK, db() as conn:
            fila = conn.execute(f'SELECT * FROM "{tabla}" WHERE usuario = ? COLLATE NOCASE', (usuario,)).fetchone()
            if not fila or not verificar_contrasena(clave, fila["contraseña"]):
                time.sleep(0.5)
                raise ApiError("Usuario o contraseña incorrectos.", 401)
            if not fila["contraseña"].startswith("pbkdf2$"):  # cifrar contraseñas antiguas en texto plano
                conn.execute(f'UPDATE "{tabla}" SET "contraseña"=? WHERE {id_col}=?', (hash_contrasena(clave), fila[id_col]))
        self.enviar_json(crear_sesion(rol, fila, id_col))

    # --- reportes
    def crear_reporte(self, s, d):
        if d.get("sitio_web"):  # honeypot anti-bots
            raise ApiError("No se pudo registrar el reporte.")
        limitar(("reporte", s["id"]), 15, 3600)
        tipo = d.get("tipo")
        if tipo not in TIPOS:
            raise ApiError("Elige el tipo de incidencia.")
        descripcion = str(d.get("descripcion", "")).strip()
        if not 10 <= len(descripcion) <= 1000:
            raise ApiError("La descripción debe tener entre 10 y 1000 caracteres.")
        localidad = limpiar_localidad(d.get("localidad"))
        if len(localidad) < 2:
            raise ApiError("Indica la localidad o colonia.")
        referencia = limpiar(d.get("referencia"), 240) or None
        lat, lng = d.get("lat"), d.get("lng")
        try:
            lat = float(lat) if lat not in (None, "") else None
            lng = float(lng) if lng not in (None, "") else None
        except (TypeError, ValueError):
            raise ApiError("Ubicación inválida.")
        if (lat is None) != (lng is None) or (lat is not None and not (-90 <= lat <= 90 and -180 <= lng <= 180)):
            raise ApiError("Ubicación inválida.")
        if lat is None and not referencia:
            raise ApiError("Marca el punto en el mapa o escribe una referencia del sitio.")
        try:
            fecha = date.fromisoformat(str(d.get("fecha_incidente", "")))
        except ValueError:
            raise ApiError("Indica la fecha de la incidencia.")
        if fecha > date.today() + timedelta(days=1) or fecha < date.today() - timedelta(days=365):
            raise ApiError("La fecha debe estar dentro del último año y no puede ser futura.")
        foto = self.guardar_foto(d.get("foto"))
        t = ahora()
        with LOCK, db() as conn:
            for _ in range(10):
                folio = nuevo_folio()
                if not conn.execute('SELECT 1 FROM "Reportes" WHERE folio=?', (folio,)).fetchone():
                    break
            cur = conn.execute(
                """INSERT INTO "Reportes" (folio, tipo, "Estado", localidad, fecha_inicio, fecha_fin, id_administrador,
                   id_usuario, descripcion, referencia, lat, lng, foto, localidad_norm, creado, actualizado)
                   VALUES (?,?,?,?,?,NULL,NULL,?,?,?,?,?,?,?,?,?)""",
                (folio, tipo, "recibido", localidad, fecha.isoformat(), s["id"], descripcion, referencia, lat, lng,
                 foto, norm(localidad), t, t))
            conn.execute(
                'INSERT INTO "Historial" (id_folio, "Estado", nota, fuente, autor, fecha) VALUES (?,?,?,?,?,?)',
                (cur.lastrowid, "recibido",
                 "Reporte registrado en la plataforma. Esto NO significa que una autoridad lo haya recibido.",
                 "sistema", "Plataforma", t))
        self.enviar_json({"folio": folio}, 201)

    def guardar_foto(self, data_url):
        if not data_url:
            return None
        m = re.fullmatch(r"data:image/(jpeg|png);base64,([A-Za-z0-9+/=\s]+)", str(data_url))
        if not m:
            raise ApiError("La foto debe ser JPG o PNG.")
        try:
            raw = base64.b64decode(m.group(2))
        except Exception:
            raise ApiError("No se pudo leer la foto.")
        if len(raw) > MAX_FOTO:
            raise ApiError("La foto es demasiado grande (máx. 3 MB).")
        if raw[:3] == b"\xff\xd8\xff":
            ext = "jpg"
        elif raw[:8] == b"\x89PNG\r\n\x1a\n":
            ext = "png"
        else:
            raise ApiError("El archivo no parece una imagen válida.")
        nombre = f"{secrets.token_hex(12)}.{ext}"
        with open(os.path.join(FOTOS, nombre), "wb") as f:
            f.write(raw)
        return nombre

    def verificar(self, r, s, d):
        """La persona que reportó confirma si de verdad se resolvió."""
        resuelto = d.get("resuelto")
        if not isinstance(resuelto, bool):
            raise ApiError("Indica si el problema se resolvió.")
        if r["Estado"] != "atendido":
            raise ApiError("Solo puedes confirmar reportes marcados como atendidos.", 409)
        comentario = str(d.get("comentario", "") or "").strip()[:500]
        if resuelto:
            nuevo, nota, fin = "cerrado", "La persona que reportó confirma que el problema se resolvió.", date.today().isoformat()
        else:
            nuevo, nota, fin = "en_revision", "La persona que reportó indica que el problema NO se resolvió. Se reabre.", None
        if comentario:
            nota += f" Comentario: {comentario}"
        t = ahora()
        with LOCK, db() as conn:
            conn.execute('UPDATE "Reportes" SET "Estado"=?, fecha_fin=?, actualizado=? WHERE id_folio=?', (nuevo, fin, t, r["id_folio"]))
            conn.execute('INSERT INTO "Historial" (id_folio, "Estado", nota, fuente, autor, fecha) VALUES (?,?,?,?,?,?)',
                         (r["id_folio"], nuevo, nota, "confirmacion_ciudadana", s["nombre"], t))
            r = conn.execute('SELECT * FROM "Reportes" WHERE id_folio=?', (r["id_folio"],)).fetchone()
            self.enviar_json(reporte_dict(conn, r))

    def cambiar_estado(self, folio, d, s):
        estado = d.get("estado")
        if estado not in ESTADOS:
            raise ApiError("Estado inválido.")
        nota = str(d.get("nota", "") or "").strip()[:1000]
        fuente = d.get("fuente") or "moderacion"
        evidencia = str(d.get("evidencia", "") or "").strip()[:300] or None
        if fuente not in FUENTES or fuente == "sistema":
            raise ApiError("Fuente de confirmación inválida.")
        if len(nota) < 5:
            raise ApiError("Agrega una nota que explique el cambio.")
        if estado == "atendido":
            if fuente not in FUENTES_ATENDIDO:
                raise ApiError("Para marcar como ATENDIDO se necesita una confirmación real: verificación en sitio, "
                               "respuesta oficial de la autoridad o confirmación ciudadana.")
            if not evidencia:
                raise ApiError("Para marcar como ATENDIDO registra la evidencia (número de oficio, foto, nombre de quien verificó…).")
        if fuente in ("respuesta_autoridad", "acuse_autoridad") and not evidencia:
            raise ApiError("Una confirmación de autoridad requiere referencia (número de oficio o folio oficial).")
        t = ahora()
        with LOCK, db() as conn:
            r = conn.execute('SELECT * FROM "Reportes" WHERE folio=?', (folio,)).fetchone()
            if not r:
                raise ApiError("No encontramos ese folio.", 404)
            if r["Estado"] == estado:
                raise ApiError("El reporte ya está en ese estado.", 409)
            fin = date.today().isoformat() if estado == "cerrado" else None
            conn.execute('UPDATE "Reportes" SET "Estado"=?, fecha_fin=?, id_administrador=?, actualizado=? WHERE id_folio=?',
                         (estado, fin, s["id"], t, r["id_folio"]))
            conn.execute(
                'INSERT INTO "Historial" (id_folio, "Estado", nota, fuente, evidencia, autor, id_administrador, fecha) VALUES (?,?,?,?,?,?,?,?)',
                (r["id_folio"], estado, nota, fuente, evidencia, s["nombre"], s["id"], t))
            r = conn.execute('SELECT * FROM "Reportes" WHERE id_folio=?', (r["id_folio"],)).fetchone()
            self.enviar_json(reporte_dict(conn, r, admin=True))

    def registrar_autoridad(self, folio, d, s):
        dep = limpiar(d.get("dependencia"), 120)
        ref = limpiar(d.get("referencia"), 120)
        if not dep or not ref:
            raise ApiError("Registra la dependencia y la referencia del acuse (número de oficio o folio oficial).")
        try:
            f = date.fromisoformat(str(d.get("fecha", "")))
        except ValueError:
            raise ApiError("Indica la fecha del acuse.")
        if f > date.today() + timedelta(days=1):
            raise ApiError("La fecha del acuse no puede ser futura.")
        t = ahora()
        with LOCK, db() as conn:
            r = conn.execute('SELECT * FROM "Reportes" WHERE folio=?', (folio,)).fetchone()
            if not r:
                raise ApiError("No encontramos ese folio.", 404)
            conn.execute('UPDATE "Reportes" SET autoridad=?, autoridad_ref=?, autoridad_fecha=?, id_administrador=?, actualizado=? WHERE id_folio=?',
                         (dep, ref, f.isoformat(), s["id"], t, r["id_folio"]))
            conn.execute(
                'INSERT INTO "Historial" (id_folio, "Estado", nota, fuente, evidencia, autor, id_administrador, fecha) VALUES (?,?,?,?,?,?,?,?)',
                (r["id_folio"], r["Estado"], f"Recepción confirmada por {dep} el {f.isoformat()}.", "acuse_autoridad", ref,
                 s["nombre"], s["id"], t))
            r = conn.execute('SELECT * FROM "Reportes" WHERE id_folio=?', (r["id_folio"],)).fetchone()
            self.enviar_json(reporte_dict(conn, r, admin=True))

    def exportar(self, q):
        w, a = construir_filtros(q)
        buf = io.StringIO()
        wr = csv.writer(buf)
        wr.writerow(["folio", "tipo", "estado", "localidad", "referencia", "lat", "lng", "fecha_inicio", "fecha_fin",
                     "creado", "actualizado", "usuario", "administrador", "autoridad", "autoridad_ref", "autoridad_fecha", "descripcion"])
        with db() as conn:
            for r in conn.execute(
                    f"""SELECT r.*, u.usuario AS u_usuario, ad.nombre AS a_nombre FROM "Reportes" r
                        LEFT JOIN "Usuario" u ON u.id_usuario = r.id_usuario
                        LEFT JOIN "Administrador" ad ON ad.id_administrador = r.id_administrador{w}
                        ORDER BY r.creado DESC""", a):
                wr.writerow([r["folio"], TIPOS.get(r["tipo"], r["tipo"]), ESTADO_LABEL.get(r["Estado"], r["Estado"]),
                             r["localidad"], r["referencia"] or "", r["lat"] or "", r["lng"] or "", r["fecha_inicio"],
                             r["fecha_fin"] or "", r["creado"], r["actualizado"], r["u_usuario"] or "", r["a_nombre"] or "",
                             r["autoridad"] or "", r["autoridad_ref"] or "", r["autoridad_fecha"] or "", r["descripcion"]])
        body = ("﻿" + buf.getvalue()).encode("utf-8")  # BOM para que Excel lea acentos
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", f'attachment; filename="reportes_agua_{date.today()}.csv"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    cambios = migrar()
    print(f"\n  Base de datos: {DB_PATH}")
    for c in cambios:
        print(f"    - tabla {c}")
    print("  Mapa: " + ("Google Maps (con clave)" if clave_google_maps() else
                        "mapa propio + Google Maps incrustado (sin clave; ver google_maps_key.txt)"))
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"\n  Smart Water listo:\n    Inicio:      http://localhost:{PORT}/\n"
          f"    Panel admin: http://localhost:{PORT}/admin\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")


if __name__ == "__main__":
    main()
