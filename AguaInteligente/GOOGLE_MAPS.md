# Mapa de Google dentro de la página

La página funciona **sin configurar nada**:
- Para marcar el punto hay un mapa interactivo (vista **Mapa** o **Satélite**) con buscador de direcciones.
- El punto elegido se muestra con **Google Maps incrustado** en la misma página, y también en el detalle del reporte y en el panel admin.

## Opcional: usar Google Maps también para marcar el punto (con buscador de Google)

Requiere una clave de **Maps JavaScript API** de Google Cloud. Google pide registrar una tarjeta,
pero da un crédito mensual gratuito que alcanza de sobra para un hackatón.

1. Entra a https://console.cloud.google.com/ y crea un proyecto.
2. En *APIs y servicios → Biblioteca*, habilita **Maps JavaScript API** y **Places API**.
3. En *APIs y servicios → Credenciales*, crea una **clave de API**.
4. Restringe la clave: *Restricciones de aplicaciones → Sitios web* y agrega `http://localhost:8000/*`
   (y la dirección donde lo publiques). En *Restricciones de API* deja solo Maps JavaScript API y Places API.
5. Crea el archivo `google_maps_key.txt` en esta carpeta (junto a `server.py`) y pega la clave en él.
6. Reinicia el servidor. En la ventana debe decir `Mapa: Google Maps (con clave)`.

Con la clave, el mapa para reportar, el buscador (con sugerencias mientras escribes) y el mapa de
estadísticas del panel pasan a ser de Google. Si la clave falla, la página avisa; borra el archivo para
volver al mapa sin clave.

> La clave de Maps JavaScript siempre es visible en el navegador (así funciona Google Maps); por eso es
> importante el paso 4 para que nadie más pueda usarla.
