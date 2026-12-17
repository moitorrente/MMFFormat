# MMFFormat

Visor, formateador, comparador y analizador de trazas mixtas de backend en una aplicación web 100% vanilla (**HTML + CSS + JS**), sin dependencias ni servidores externos y compatible con apertura directa vía `file://`.

## Formatos soportados

- **XML**: formateo indentado, atributos, CDATA, comentarios, namespaces y validación de cierre de etiquetas.
- **JSON**: objetos, arrays, tipos primitivos y detección automática de errores de sintaxis.
- **Bloques embebidos**: XML dentro de JSON y JSON/XML dentro de cadenas XML, texto plano, cadenas escapadas, `CDATA`, valores `URL-encoded`, atributos y payloads Base64 decodificables bajo demanda.
- **Listas `CLAVE=VALOR` (KV)**: pares delimitados en una o varias líneas (por ejemplo `OPERACION=ALTA,SERVICIO=PEDIDOS` o `OPERACION = ALTA\n,SERVICIO = PEDIDOS`), tanto en el nivel raíz como embebidos dentro de JSON o XML.
- **HTTP y Logs**: bloques de petición/respuesta HTTP, cabeceras, Query Strings, líneas de log estructuradas y JWT decodificables en el visor.

## Funcionalidades principales

### 1. Visor formateado
- **Resaltado sintáctico y números de línea** con guías visuales de bloque activo al pasar el ratón o seleccionar nodos.
- **Barra de herramientas compacta del visor**:
  - Plegado rápido (`Expandir todo`, `Colapsar todo` y selector por nivel `Niv. 1`–`Niv. 4`).
  - Botón dividido para copiar formateado o desplegar `Copiar minificado`, **`Copiar anonimizado`** (enmascara JWT, cabeceras `Authorization`/`Cookie`, claves/etiquetas sensibles, emails, IBAN y tarjetas) y exportación a `.txt`, `.json` o `.xml`.
  - Selector de sangría (`2 / 3 / 4 espacios`, `Tabs` o `Sin sangría`), ajuste de línea (`Wrap`) y tamaño de fuente (`A-` / `A+`).
  - **Pestañas múltiples** en la barra superior (`Traza 1`, `Traza 2`, `+` y renombrado por doble clic).
  - Filtro de bloques visibles (`Todo`, `XML`, `JSON`, `HTTP/Log`).
- **Breadcrumb bajo demanda y menú contextual** (clic derecho) para copiar valores, rutas (`XPath` / `JSONPath` / híbrida) o bloques completos formateados o minificados. El breadcrumb permanece oculto hasta seleccionar un nodo.
- **Marcadores de línea (`F2`)** para señalar líneas relevantes y saltar entre ellas.
- **Decodificación bajo demanda** mediante botón inline en nodos con cadenas Base64 o tokens JWT.

### 2. Panel de análisis
- **Campos**: tabla sincronizada bidireccionalmente con el visor que extrae todos los pares clave/etiqueta y valor (`JSON`, `XML`, `KV`, `HTTP`, `Query`, `Log`).
  - **Campos fijados ("Watch")**: botón chincheta en cada fila para fijar campos clave (p. ej. `orderId`, `status`, `errorCode`) arriba del todo en cualquier traza nueva, con filtro rápido de fijados.
  - Búsqueda con resaltado exacto `<mark>`, soporte **Regex** y consultas **XPath / JSONPath**.
  - Clic sobre una fila para revelar el nodo en el visor; clic sobre un nodo en el visor para marcar su fila; copia rápida con clic en valor o ruta.
  - Desglose desplegable de avisos de sintaxis desde la barra de estado.
- **Extractor**:
  - Agrupación automática y colapsable de **errores**, **timestamps / latencias**, **IDs / UUIDs**, **red / URLs** y **tokens / JWT** (con heurísticas ES/EN como `estado`, `duracionMs`, `pedidoId`, `reservaId`, `autorizacion`), barra resumen para plegar/desplegar grupos de un clic y copia directa de cada entidad.
  - Detección de colecciones tabulares JSON/XML (incluyendo normalización semántica de diccionarios XML `Clave/Valor` como `<string name="K">V</string>`, `<string name="K" value="V"/>` o `<entry><key>K</key><value>V</value></entry>`), botón **Aplanar** para expandir sub-objetos en columnas (`objeto.campo`), auditoría de claves duplicadas o vacías, contador de filas, copia rápida por columna o doble clic en celda, modal a pantalla completa y exportación a **JSON**, **KV (`CLAVE=VALOR`)** y **CSV**.

### 3. Comparador (Diff)
- Identificación directa de las pestañas o trazas seleccionadas (`Traza A · <nombre>`, `Traza B · <nombre>`) tanto en las tarjetas como en las cabeceras de tabla.
- **Vista `Líneas`** lado a lado con bloques iguales colapsables, celdas de relleno y resaltado fino a nivel de carácter dentro de líneas modificadas.
- **Vista `Por campos`** con comparación semántica clave-valor (incluidas variantes equivalentes de diccionarios XML).
- **Opciones de normalización y filtrado**: formateo previo, ordenación alfabética (`Ordenar A-Z`), ignorar fechas/timestamps, UUIDs, espacios extra, mayúsculas/minúsculas o lista personalizada de campos.
- **Herramientas adicionales**: `Auto-dividir` (para trazas con Request + Response), intercambio `A ↔ B`, `Solo diferencias`, búsqueda interna, navegación entre cambios (`F7` / `Shift+F7`), minimapa vertical, modo pantalla completa y copia de cambios.

### 4. Historial local y persistencia
- Guardado automático en `localStorage` al pegar o formatear trazas (máximo 40 entradas).
- Modal maestro-detalle con búsqueda instantánea y resaltado `<mark>` en vista previa, filtros (`Todo`, `★`, `XML`, `JSON`, `KV`), fijado de favoritos (`★`), nombre de pestaña sincronizado, renombrado inline y carga en pestaña nueva (o enfoque automático si ya está abierta) además de envío a `Traza A` / `Traza B` del comparador.
- Soporte para **tema oscuro y claro**, **10 esquemas de color de sintaxis** independientes seleccionables desde la barra de estado inferior (`Default`, `Estudio`, `Neón`, `Nocturno`, `Clásico`, `Pizarra`, `Ártico`, `Solar`, `Tierra` y `Alto contraste`), **paleta rápida de comandos (`Ctrl+K`)**, **guía de atajos (`?`)**, carga de archivos por **arrastrar y soltar** y paneles redimensionables y plegables.

## Atajos de teclado

| Atajo | Acción |
| --- | --- |
| `Ctrl+K` / `Cmd+K` | Abrir paleta rápida de comandos |
| `?` | Abrir guía de atajos de teclado |
| `Alt+T` | Crear nueva pestaña de traza |
| `Ctrl+Enter` / `Cmd+Enter` | Formatear y guardar en historial |
| `Ctrl+F` / `Cmd+F` | Enfocar buscador (`Campos` o `Comparador` si está abierto) |
| `Ctrl+F2` / `Cmd+F2` | Añadir o quitar marcador en la línea seleccionada |
| `F2` / `Shift+F2` | Saltar al marcador siguiente / anterior |
| `F7` / `Shift+F7` | Saltar al cambio siguiente / anterior en el comparador |
| `Escape` | Cerrar modales y menús abiertos |

## Uso y pruebas

- **Abrir la aplicación**: abre [`index.html`](index.html) directamente en cualquier navegador moderno (o sírvelo con cualquier servidor HTTP estático).
- **Versión portable (un solo archivo)**: abre [`dist/MMFFormat-portable.html`](dist/MMFFormat-portable.html) en cualquier navegador sin archivos ni carpetas adicionales (empaquetado con HTML/CSS/JS minificados y comprimidos con `Gzip` + `DecompressionStream` nativo). Para regenerarla tras cambios:
  ```powershell
  powershell -ExecutionPolicy Bypass -File build-portable.ps1
  ```
- **Ejecutar los tests unitarios**: abre [`tests/test-runner.html`](tests/test-runner.html) en el navegador.

## Estructura del proyecto

```text
MMFFormat/
├── index.html                    # Estructura principal, modales y carga de scripts
├── build-portable.ps1            # Empaquetador minificado en un único HTML portable
├── dist/
│   └── MMFFormat-portable.html   # Versión portable todo-en-uno (minificada y comprimida)
├── css/
│   ├── theme.css          # Variables de tema oscuro/claro y colores de tokens
│   ├── layout.css         # Layout de 3 paneles, topbar, cinta del visor y modales
│   └── viewer.css         # Visor de árbol, gutter, comparador, historial y tablas
├── js/
│   ├── namespace.js       # Utilidades comunes, iconos SVG, búsqueda binaria y <mark>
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
│   ├── commands.js        # Paleta rápida de comandos (Ctrl+K) y guía de atajos (?)
│   └── app.js             # Controlador principal, pestañas, historial, diff y atajos
└── tests/
    └── test-runner.html   # Suite de pruebas unitarias en navegador
```
