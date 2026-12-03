import hashlib
import hmac
import json
import os
import sqlite3
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

CARPETA = Path(__file__).resolve().parent.parent
BASE = CARPETA / "base de datos" / "Smart-Water.db"
PERMITIDOS = {".html", ".css", ".js", ".png", ".jpg", ".jpeg", ".svg", ".ico"}


def cifrar(clave, sal=None):
    sal = sal or os.urandom(16)
    resumen = hashlib.pbkdf2_hmac("sha256", clave.encode(), sal, 200_000)
    return sal.hex() + ":" + resumen.hex()


def verificar(clave, guardada):
    if not isinstance(clave, str) or not isinstance(guardada, str):
        return False
    try:
        sal_hex, separador, resumen_hex = guardada.partition(":")
        if not separador:
            return False
        sal = bytes.fromhex(sal_hex)
        resumen_guardado = bytes.fromhex(resumen_hex)
        if len(sal) != 16 or len(resumen_guardado) != 32:
            return False
        resumen = hashlib.pbkdf2_hmac("sha256", clave.encode("utf-8"), sal, 200_000)
    except (ValueError, UnicodeError):
        return False
    return hmac.compare_digest(resumen, resumen_guardado)


def conectar():
    # mode=rw: si la ruta está mal, marca error en vez de crear una base vacía
    return sqlite3.connect(BASE.as_uri() + "?mode=rw", uri=True)


def registrar(d):
    campos = ["nombre", "usuario", "clave", "localidad", "correo"]
    if not isinstance(d, dict) or any(
        not isinstance(d.get(c), str) or not d[c].strip() for c in campos
    ):
        return 400, "Completa todos los campos."
    if len(d["clave"]) < 8:
        return 400, "La contraseña debe tener al menos 8 caracteres."

    con = conectar()
    try:
        with con:
            con.execute("BEGIN IMMEDIATE")
            usuario = d["usuario"].strip()
            if con.execute("SELECT 1 FROM Usuario WHERE usuario = ?", (usuario,)).fetchone():
                return 409, "Ese usuario ya existe."
            con.execute(
                'INSERT INTO Usuario (nombre, usuario, "contraseña", localidad, correo) '
                "VALUES (?, ?, ?, ?, ?)",
                (d["nombre"].strip(), usuario, cifrar(d["clave"]),
                 d["localidad"].strip(), d["correo"].strip()),
            )
        return 201, "Registro guardado. Ya puedes iniciar sesión."
    finally:
        con.close()


def acceder(d):
    if not isinstance(d, dict):
        return 400, "Solicitud inválida."
    usuario = d.get("usuario", "")
    clave = d.get("clave", "")
    if not isinstance(usuario, str) or not isinstance(clave, str):
        return 400, "Solicitud inválida."
    con = conectar()
    try:
        fila = con.execute(
            'SELECT nombre, "contraseña", usuario FROM Usuario '
            'WHERE usuario = ? COLLATE NOCASE',
            (usuario.strip(),),
        ).fetchone()
    finally:
        con.close()
    if fila and verificar(clave, fila[1]):
        destino = "/index.html" if fila[2].strip().lower() == "ari" else "/usuarios.html"
        return 200, "Bienvenido, " + fila[0], destino
    return 401, "Usuario o contraseña incorrectos."


class Manejador(SimpleHTTPRequestHandler):
    def send_head(self):
        # Solo entrega archivos de la página, nunca la base de datos
        if Path(self.translate_path(self.path)).suffix.lower() not in PERMITIDOS:
            self.send_error(404)
            return None
        return super().send_head()

    def do_POST(self):
        rutas = {"/api/registro": registrar, "/api/acceso": acceder}
        if self.path not in rutas:
            return self.send_error(404)
        try:
            largo = int(self.headers.get("Content-Length", ""))
            if largo <= 0:
                raise ValueError("Longitud de solicitud inválida")
            if largo > 1_048_576:
                self.send_error(413, "Solicitud demasiado grande")
                return
            datos = json.loads(self.rfile.read(largo))
        except Exception as error:
            self.send_error(400, "Solicitud JSON inválida")
            return
        try:
            resultado = rutas[self.path](datos)
            estado, mensaje = resultado[:2]
        except Exception as error:
            print("Error:", error)
            estado, mensaje = 500, "Error en el servidor. Revisa la consola."
        respuesta = {"mensaje": mensaje}
        if self.path == "/api/acceso" and estado == 200:
            respuesta["redirect"] = resultado[2]
        cuerpo = json.dumps(respuesta).encode()
        self.send_response(estado)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)


if __name__ == "__main__":
    print("Abre http://localhost:8000/formInicio.html")
    ThreadingHTTPServer(("127.0.0.1", 8000), partial(Manejador, directory=str(CARPETA))).serve_forever()