# OZMap Analytics (FTTH)

Aplicación web client-side de visualización y análisis geoespacial inspirada en **OZMap**, diseñada para cargar, filtrar, cruzar y reportar archivos exportados de redes FTTH (**Regiones**, **Condominios** y **Prospectos**).

## Características principales

- **Carga 100% en navegador (sin backend):** Modal con Drag & Drop (y Drag & Drop global sobre el mapa) con detección automática de archivo para:
  - **Regiones (`.csv` / `.xlsx`):** Soporte para BOM (`\ufeff"Nombre"`), polígonos `lat,lng;lat,lng...`, colores `#RRGGBBAA` y detección dinámica del campo `Tipo`.
  - **Condominios (`.xlsx` / `.csv`):** Diferenciación dinámica por `Tipo` destacando **Centros Comerciales** con halo y marcador especial.
  - **Prospectos (`.xlsx` / `.csv`):** Clasificación automática (insensible a mayúsculas y acentos, personalizable en vivo) en **PYMES**, **EP** y **Estándar / Otros**.
- **Alto rendimiento (10.000+ puntos):**
  - Renderizado acelerado por hardware con **WebGL (MapLibre GL JS)** y clustering opcional.
  - Parseo y cruce geoespacial (*Point-in-Polygon* + índice espacial `Flatbush`) ejecutados en un **Web Worker** con barra de progreso en tiempo real.
  - Manejo de errores y panel de diagnóstico para coordenadas vacías, `(0,0)` o polígonos mal formados.
- **Interacción y selección múltiple:**
  - Control de capas por tipo de región (con modo *solo*), categorías de prospectos y tipos de condominio.
  - Selección individual, múltiple (`Shift+clic`, `Ctrl+clic`, checkboxes o botón de modo multiselección en el mapa) y "Seleccionar todas visibles".
  - Tooltips al pasar el cursor por zonas y popups detallados al hacer clic en puntos.
- **Panel de métricas, portapapeles y Excel:**
  - Copiado rápido (con notificación toast) de nombres de zonas, totales y desgloses por zona de Prospectos (Totales, PYMES, EP) y Condominios (Totales y subtotales por tipo).
  - **Copiar Reporte Completo** listo para pegar en Excel / Google Sheets (TSV) o en formato legible para WhatsApp.
  - **Exportar a Excel (`.xlsx`)** con 3 hojas: `Reporte`, `Prospectos por zona` y `Condominios por zona`.

## Ejecución local

```powershell
cd app
npm.cmd install
npm.cmd run dev
```

Para generar el build de producción:

```powershell
npm.cmd run build
npm.cmd run preview
```
