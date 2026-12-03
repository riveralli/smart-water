# 💧 Smart Water

Plataforma ciudadana para **documentar fugas, interrupciones y otras incidencias del suministro de agua** y darles seguimiento con un folio único, con un panel administrativo para moderar, filtrar y medir.

> **Principio de diseño:** nunca afirmamos que una autoridad recibió o atendió un reporte sin confirmación real. Cada cambio de estado guarda **cómo se confirmó**, **la evidencia** y **quién lo hizo**.

## Cómo correrlo (30 segundos)

Requisito: Python 3.10 o superior. **Sin dependencias, sin `pip install`.**

```powershell
python server.py
```

- Ciudadanía: http://localhost:8000
- Panel administrativo: http://localhost:8000/admin — la primera vez pide **crear el primer administrador**; después, los administradores dan de alta a otros desde el botón 👥 Administradores.
- Base de datos: **Smart-Water.db** en esta misma carpeta (tablas Administrador, Usuario, Reportes e Historial). Se actualiza sola al arrancar sin perder datos; si no existe, se crea vacía. Otra ruta: `$env:AGUA_DB = "D:\datos\Smart-Water.db"`.

Empieza **vacío**: cada usuario se registra y solo ve los reportes de su cuenta; el panel admin ve todos en la pestaña **Reportes recibidos**. En la pantalla de inicio de sesión siempre está el botón **← Volver a elegir cómo iniciar**.
Variables: `PORT`, `AGUA_DB`, `AGUA_CENTRO="lat,lng"`, `AGUA_CODIGO_ADMIN` (código para crear el primer administrador). Las contraseñas se guardan cifradas (PBKDF2).

**Perfiles:** la primera vez la página pregunta si entras como **Usuario** o **Administrador**. La elección se guarda en ese navegador y después solo deja iniciar sesión con ese perfil. Para borrar la elección (por ejemplo, antes de la demo): abre `http://localhost:8000/?restablecer`.

Para probar desde el celular en la misma red Wi‑Fi: abre `http://<IP-de-tu-PC>:8000`.

## Subirlo a GitHub y tener un demo con URL

GitHub guarda el código, pero **GitHub Pages no puede correr `server.py`** (solo sirve archivos estáticos). Para el demo se conecta el repositorio a un hosting gratuito que sí ejecuta Python; ya está listo para **Render** (`render.yaml`).

**1. Subir a GitHub** (crea antes un repositorio vacío en github.com, sin README):

```powershell
git init
git add .
git commit -m "Smart Water"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/smart-water.git
git push -u origin main
```

`.gitignore` deja fuera `Smart-Water.db`, las fotos y `google_maps_key.txt`: la base tiene correos y contraseñas (cifradas) de cuentas reales y no debe quedar pública. El demo arranca con una base vacía.

**2. Publicar el demo en Render**

1. Entra a https://render.com con tu cuenta de GitHub.
2. **New → Blueprint** y elige el repositorio. Render lee `render.yaml` y crea el servicio.
3. En el servicio, pestaña **Environment**, copia el valor de `AGUA_CODIGO_ADMIN` (se genera solo).
4. Abre la URL que te da Render (`https://smart-water-xxxx.onrender.com`), entra a `/admin` y crea el primer administrador con ese código.

Comparte esa URL. Notas del plan gratuito: el servicio se duerme tras 15 min sin visitas (la primera carga tarda ~1 min) y **la base de datos se reinicia cuando se vuelve a desplegar**; para la demo del hackatón basta. Para datos permanentes, agrega un disco en Render y apunta `AGUA_DB` a él.

## Cumplimiento del reto

| Función mínima | Cómo se resolvió |
|---|---|
| Reporte con tipo, descripción, localidad y fecha | Formulario de 3 pasos, tipos con iconos, autocompletado de localidades, validación en cliente **y** servidor |
| Fotografía y ubicación o referencia | Foto desde la cámara, **comprimida en el teléfono** (ahorra datos); pin en mapa, GPS o solo referencia escrita |
| Folio único para consultar | `AGU-XXXXXX` con **dígito verificador** (detecta errores de captura) y alfabeto sin caracteres confusos (0/O, 1/I/L) |
| Estados recibido, en revisión, atendido, cerrado | Línea de avance + historial completo con fuente de confirmación |
| Panel con filtros y estadísticas por localidad y tipo | Filtros por localidad, tipo, estado, rango de fechas y texto; KPIs, gráficas, mapa, listado y exportación CSV |

| Regla | Cómo se garantiza |
|---|---|
| No afirmar que una autoridad recibió/atendió sin confirmación | "Recibido" = **recibido por la plataforma** (texto explícito). La autoridad solo aparece si se registra un **acuse con dependencia, número de oficio y fecha**. Para marcar **Atendido** el servidor **exige** fuente real (verificación en sitio, respuesta oficial o confirmación ciudadana) **y** evidencia. |
| Sin sensores físicos | 100 % software |

## Lo que nos diferencia

1. **Trazabilidad honesta**: cada cambio dice *cómo se sabe* (fuente + evidencia + responsable). La regla está en el servidor, no solo en la interfaz.
2. **Verificación ciudadana**: cuando algo se marca como atendido, quien reportó confirma "sí, ya quedó" (→ cerrado) o "no, sigue" (→ se reabre).
3. **Bandeja de reportes recibidos**: el panel separa los reportes recibidos (con contador de nuevos y actualización automática) de las estadísticas.
4. **Cuentas reales y privacidad**: cada usuario se registra y solo ve sus reportes; el administrador ve todos.
5. **Privacidad entre usuarios**: nadie ve reportes ajenos; estadísticas y mapa están solo en el panel admin.
6. **Funciona en cualquier lado**: sin dependencias, mobile‑first, instalable como app (PWA), si el mapa no carga se reporta con referencia escrita.
7. **Exportación CSV** compatible con Excel para entregar a la autoridad.

## Arquitectura

```
server.py            API REST + archivos estáticos (http.server + SQLite, biblioteca estándar)
Smart-Water.db             Base de datos (tablas Administrador, Usuario, Reportes, Historial)
data/fotos/          Fotos (validadas por firma de archivo JPG/PNG, máx. 3 MB)
static/index.html    App ciudadana: Reportar · Consultar folio · Transparencia
static/admin.html    Panel administrativo
static/js/           common.js (API, gráficas, mapas) · app.js · admin.js
```

### API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/catalogos` | Tipos, estados, fuentes, localidades |
| POST | `/api/reportes` | Crear reporte → `{folio}` |
| GET | `/api/reportes/{folio}` | Consulta pública con historial |
| POST | `/api/reportes/{folio}/apoyo` | "Me afecta también" |
| POST | `/api/reportes/{folio}/verificacion` | Confirmación ciudadana `{resuelto: bool}` |
| GET | `/api/cercanos?lat&lng&tipo` | Posibles duplicados (300 m, 10 días) |
| GET | `/api/estadisticas?filtros` | KPIs y agregados |
| GET | `/api/mapa?filtros` | Puntos para el mapa |
| POST | `/api/admin/login` | `{nombre, password}` → token |
| GET | `/api/admin/reportes?filtros` | Listado completo |
| POST | `/api/admin/reportes/{folio}/estado` | `{estado, fuente, evidencia, nota}` |
| POST | `/api/admin/reportes/{folio}/autoridad` | `{dependencia, referencia, fecha}` |
| GET | `/api/admin/export.csv?filtros` | Exportar CSV |

Filtros: `localidad`, `tipo`, `estado` (o `abiertos`), `desde`, `hasta`, `q`.

### Seguridad básica incluida
Validación de todo en servidor · consultas SQL parametrizadas · escape de HTML en el cliente · límite de solicitudes por IP · campo trampa anti‑bots · validación de firma de imagen · contraseña comparada en tiempo constante · sesiones con caducidad.

## Siguientes pasos (roadmap)
- Notificaciones por WhatsApp/SMS al cambiar de estado (opt‑in).
- Reporte por chatbot de WhatsApp para quien no usa apps.
- Envío formal a la autoridad con acuse digital automático (integración con su sistema).
- Mapa de calor y alertas de zonas con reincidencia.
- Roles (moderador, autoridad, observador) y bitácora de auditoría.
