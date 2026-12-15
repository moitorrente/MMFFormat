# MMFFormat

Visor, formateador, comparador y analizador de trazas mixtas de backend en una aplicación web 100% vanilla (**HTML + CSS + JS**), sin dependencias ni servidores externos y compatible con apertura directa vía `file://`.

## Formatos soportados

- **XML**: formateo indentado, atributos, CDATA, comentarios, namespaces y validación de cierre de etiquetas.
- **JSON**: objetos, arrays, tipos primitivos y detección automática de errores de sintaxis.
- **Bloques embebidos**: XML dentro de JSON y JSON/XML dentro de cadenas XML, texto plano, cadenas escapadas, `CDATA`, valores `URL-encoded`, atributos y payloads Base64 decodificables bajo demanda.
- **Listas `CLAVE=VALOR` (KV)**: pares delimitados en una o varias líneas (por ejemplo `OPERACION=MMFF,SERVICIO=GVPROALT` o `OPERACION = MMFF\n,SERVICIO = GVPROALT`), tanto en el nivel raíz como embebidos dentro de JSON o XML.
- **HTTP y Logs**: bloques de petición/respuesta HTTP, cabeceras, Query Strings, líneas de log estructuradas y JWT decodificables en el visor.

## Funcionalidades principales

### 1. Visor formateado
- **Resaltado sintáctico y números de línea** con guías visuales de bloque activo al pasar el ratón o seleccionar nodos.
- **Cinta de herramientas integrada en el visor**:
  - Plegado rápido (`Expandir todo`, `Colapsar todo` y selector por nivel `Niv. 1`–`Niv. 4`).
  - Copia directa formateada, copia minificada y exportación a `.txt`, `.json` o `.xml`.
  - Ajuste de línea (`Wrap`) y control de tamaño de fuente (`A-` / `A+`).
  - Filtro de bloques visibles (`Todo`, `XML`, `JSON`, `HTTP/Log`).
- **Breadcrumb interactivo y menú contextual** (clic derecho) para copiar valores, rutas (`XPath` / `JSONPath` / híbrida) o bloques completos formateados o minificados.
- **Marcadores de línea (`F2`)** para señalar líneas relevantes y saltar entre ellas.
- **Decodificación bajo demanda** mediante botón inline en nodos con cadenas Base64 o tokens JWT.

### 2. Panel de análisis
- **Campos**: tabla sincronizada bidireccionalmente con el visor que extrae todos los pares clave/etiqueta y valor (`JSON`, `XML`, `KV`, `HTTP`, `Query`, `Log`).
  - Búsqueda con resaltado exacto `<mark>`, soporte **Regex** y consultas **XPath / JSONPath**.
  - Clic sobre una fila para revelar el nodo en el visor; clic sobre un nodo en el visor para marcar su fila; copia rápida con clic en valor o ruta.
  - Desglose desplegable de avisos de sintaxis desde la barra de estado.
- **Extractor**: agrupación automática de **errores**, **timestamps**, **IDs / UUIDs**, **red / URLs** y **tokens / JWT**, además de detección de colecciones tabulares JSON/XML exportables a **CSV**.

### 3. Comparador (Diff)
- **Vista `Líneas`** lado a lado con bloques iguales colapsables, celdas de relleno y resaltado fino a nivel de carácter dentro de líneas modificadas.
- **Vista `Por campos`** con comparación semántica clave-valor.
- **Opciones de normalización y filtrado**: formateo previo, ordenación alfabética (`Ordenar A-Z`), ignorar fechas/timestamps, UUIDs, espacios extra, mayúsculas/minúsculas o lista personalizada de campos.
- **Herramientas adicionales**: `Auto-dividir` (para trazas con Request + Response), intercambio `A ↔ B`, `Solo diferencias`, búsqueda interna, navegación entre cambios (`F7` / `Shift+F7`), minimapa vertical, modo pantalla completa y copia de cambios.

### 4. Historial local y persistencia
- Guardado automático en `localStorage` al pegar o formatear trazas (máximo 40 entradas).
- Modal maestro-detalle con búsqueda instantánea y resaltado `<mark>` en vista previa, filtros (`Todo`, `★`, `XML`, `JSON`, `KV`), fijado de favoritos (`★`), renombrado inline y envío directo al visor o a `Traza A` / `Traza B` del comparador.
- Soporte para **tema oscuro y claro**, carga de archivos por **arrastrar y soltar** y paneles redimensionables y plegables.

## Atajos de teclado

| Atajo | Acción |
| --- | --- |
| `Ctrl+Enter` / `Cmd+Enter` | Formatear y guardar en historial |
| `Ctrl+F` / `Cmd+F` | Enfocar buscador (`Campos` o `Comparador` si está abierto) |
| `Ctrl+F2` / `Cmd+F2` | Añadir o quitar marcador en la línea seleccionada |
| `F2` / `Shift+F2` | Saltar al marcador siguiente / anterior |
| `F7` / `Shift+F7` | Saltar al cambio siguiente / anterior en el comparador |
| `Escape` | Cerrar modales y menús abiertos |

## Uso y pruebas

- **Abrir la aplicación**: abre [`index.html`](index.html) directamente en cualquier navegador moderno (o sírvelo con cualquier servidor HTTP estático).
- **Ejecutar los tests unitarios**: abre [`tests/test-runner.html`](tests/test-runner.html) en el navegador.

## Estructura del proyecto

```text
MMFFormat/
├── index.html             # Estructura principal, modales y carga de scripts
├── css/
│   ├── theme.css          # Variables de tema oscuro/claro y colores de tokens
│   ├── layout.css         # Layout de 3 paneles, topbar, cinta del visor y modales
│   └── viewer.css         # Visor de árbol, gutter, comparador, historial y tablas
├── js/
│   ├── namespace.js       # Utilidades comunes, iconos SVG, búsqueda binaria y <mark>
│   ├── samples.js         # Traza de ejemplo bajo demanda
│   ├── parser-xml.js      # Parser XML tolerante a fallos
│   ├── parser-json.js     # Parser JSON con rango exacto de tokens
│   ├── parser-decoders.js # Detección de Base64, JWT, Query Strings y KV delimitado
│   ├── parser-trace.js    # Orquestador de segmentos mixtos y bloques embebidos
│   ├── formatter.js       # Formateo, minificación y ordenación AST
│   ├── analyzer.js        # Extracción de campos, entidades, datasets CSV y búsqueda
│   ├── diff.js            # Diff de líneas, carácter y diff semántico por campos
│   ├── storage.js         # Preferencias e historial en localStorage
│   ├── renderer.js        # Renderizado DOM del visor, colapsado y marcadores
│   ├── panels.js          # Pestañas Campos y Extractor
│   └── app.js             # Controlador principal, historial, comparador y atajos
└── tests/
    └── test-runner.html   # Suite de pruebas unitarias en navegador
```
