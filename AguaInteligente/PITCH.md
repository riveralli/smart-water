# Guion de pitch (3 minutos) + demo

## 1. Problema (30 s)
"Una fuga puede tirar miles de litros al día, y mientras tanto hay colonias sin agua. Hoy, cuando alguien reporta, el reporte se pierde: nadie sabe si llegó, quién lo tiene o si de verdad se arregló. Y muchas apps dicen 'enviado a la autoridad' cuando en realidad nadie lo confirmó."

## 2. Solución (20 s)
"**Smart Water**: reportas en menos de un minuto, sin dar tus datos, y recibes un folio para seguir tu caso. Cada avance dice **cómo se sabe**: nunca afirmamos que una autoridad lo recibió o atendió sin evidencia."

## 3. Demo en vivo (1 min 40 s) — ensayarla 3 veces
1. **Celular → Reportar**: elegir "Fuga en vía pública", describir, tocar *Usar mi ubicación*, tomar foto.
2. Enviar → **folio AGU‑XXXXXX**, compartir por WhatsApp.
3. **Panel admin** (`/admin`, cuenta de administrador): el reporte aparece en **Reportes recibidos** con el contador de nuevos.
4. Abrir el reporte nuevo → intentar marcar **Atendido** con "Revisión de moderador" → **el sistema lo bloquea** ("se necesita confirmación real"). *Este es el momento clave: muestra que la regla está en el servidor.*
5. Registrar **acuse de autoridad** (dependencia + núm. de oficio) → marcar **Atendido** con verificación en sitio + evidencia.
6. Volver al celular → consultar folio → ver la línea de tiempo con fuentes → tocar **"Sí, ya quedó"** → se cierra con confirmación ciudadana.
7. En el panel, pestaña **Estadísticas**: KPIs por localidad y tipo, mapa y tiempo promedio de atención.

## 4. Impacto y viabilidad (30 s)
- Cero costo de infraestructura: corre en cualquier servidor con Python, sin dependencias.
- Datos exportables (CSV) para que el organismo operador priorice por zona y tipo.
- Cada persona solo ve sus reportes; el organismo ve todo en un panel separado.
- Cuentas con contraseña cifrada: cada persona solo ve sus reportes.

## 5. Cierre (10 s)
"No construimos otra app que promete; construimos una que **demuestra**. Cada gota reportada, con evidencia."

---

### Preguntas probables del jurado
- **¿Y si alguien inventa reportes?** Moderación + límite por IP + campo anti‑bots + los duplicados se agrupan; nada llega como "atendido" sin evidencia.
- **¿Por qué no se manda directo a la autoridad?** Porque no podemos garantizar que la reciba; registramos el acuse real cuando existe. Integrarse con su sistema es el siguiente paso.
- **¿Privacidad?** No pedimos nombre ni teléfono; recomendamos fotos sin rostros ni placas; la página pública no muestra datos personales.
- **¿Escala?** SQLite aguanta miles de reportes; migrar a PostgreSQL es cambiar la capa `db()`.
