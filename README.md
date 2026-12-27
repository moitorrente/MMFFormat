# MMFFormat

Visor, formateador, comparador y analizador de trazas mixtas de backend en una aplicación web 100% vanilla (**HTML + CSS + JS**), sin dependencias ni servidores externos y compatible con apertura directa vía `file://`.

## Formatos soportados

- **XML (incluyendo Copybook y variables anidadas)**: formateo indentado tolerante a cierres incompletos, atributos, CDATA, comentarios, namespaces, etiquetas Copybook (`type="FIELD"`), bloques clave/valor anidados y botón contextual **Sin @** para ocultar atributos.
- **JSON y NDJSON / JSON Lines**: objetos, arrays, tipos primitivos, validación automática de sintaxis y agrupación de líneas JSON consecutivas como flujo **NDJSON** con resumen de eventos y tabla unificada.
- **CSV / TSV / PSV y Ancho fijo (Rainbow CSV)**: autodetección por `,`, `;`, tabulador, `|` o columnas de **ancho fijo** (con opción manual `Anchos de columna`), comillas RFC-4180, tolerancia a filas descuadradas, auditoría de calidad/estadísticas numéricas, vista inline **Texto | Tabla**, filtros/ordenación y exportación (`Excel / Tab`, `;`, `,`, `|`, `SQL INSERT`, `Markdown`, `JSON`).
- **SQL + Parámetros**: formateo avanzado (CTEs, subconsultas, `CASE`, `UNION`, `UPDATE`/`INSERT`/`DELETE`/`MERGE`, comentarios `--` y `/* ... */`), reconstrucción de `?` y `:nombre` con parámetros de Hibernate (5 y 6), MyBatis (`Parameters:`) o `params=[...]`, tooltips de parámetros y toggle **Ver valores / Ver ?**.
- **Stack Traces**: formato para Java, .NET, Node.js y Python destacando la causa raíz (`Caused by:`), enlaces de archivo/línea y filtro **Solo app** para atenuar frames de framework.
- **Bloques embebidos**: XML dentro de JSON y JSON/XML/CSV dentro de cadenas XML, texto plano, cadenas escapadas, `CDATA`, valores `URL-encoded`, atributos y payloads Base64 decodificables bajo demanda.
- **Listas `CLAVE=VALOR` (KV)**: pares delimitados en una o varias líneas (`OPERACION=ALTA,SERVICIO=PEDIDOS` o multilínea), tanto en el nivel raíz como embebidos.
- **HTTP y Logs**: bloques de petición/respuesta HTTP, cabeceras, Query Strings, líneas de log estructuradas y JWT decodificables en el visor.

## Funcionalidades principales

### 1. Panel de entrada
- **Editor con numeración sincronizada**: números de línea (`#input-gutter`), alternancia independiente de **Wrap**, indicador de `Lín, Col` / selección, soporte de `Tab` / `Shift+Tab`, detección de caracteres sospechosos y sincronización automática al pulsar nodos o avisos desde el visor.
- **Carga y limpieza previa (`Transformar ▾`)**: botones **Pegar** (con rescate de sobrescritura y opción **Pegar en pestaña nueva**), abrir archivo y arrastrar/soltar, además de transformaciones rápidas (**Desescapar**, **Decodificar XML**, **URL**, **Base64**, **Quitar prefijos de log**, **Ancho fijo**, **Formatear en el input** y **Auto-plegar al pegar** con opción **Deshacer**).
- **Pestañas protegidas**: clic derecho inteligente (proteger/bloquear contra sobrescritura, renombrar, duplicar, **Comparar con…** otra pestaña, cerrar otras) y limpieza automática de filtros/búsquedas transitorias al cambiar de pestaña.

### 2. Visor formateado
- **Resaltado sintáctico y números de línea** con guías visuales de bloque activo al pasar el ratón o seleccionar nodos.
- **Controles contextuales**: la barra superior muestra únicamente las acciones aplicables a la traza cargada (`XML`/`JSON`/`CSV`/`HTTP/Log`, `Sin @`, plegado por nivel, sangría y extensiones de exportación).
- **Buscador rápido inteligente (`Ctrl+F`)**: enfoca el buscador de **Campos** cuando está visible y abre la barra flotante sobre el visor cuando el panel derecho está oculto, en **Extractor** o en **Modo ligero**, evitando barras duplicadas.
- **Protección para trazas grandes (`Modo ligero`)**: al superar `1 MB` o `6.000 líneas` (configurable: `4.000` / `6.000` / `12.000`), carga bloques paginados (`+300` / `+1500` líneas, `Ir a línea`) sin congelar el navegador, con búsqueda `Ctrl+F` sobre toda la traza, recorte visual de líneas >4.000 caracteres y botón **Analizar completo** bajo demanda. Las trazas densas (>8.000 nodos) por debajo del umbral se auto-pliegan al nivel 2 para mayor fluidez.
- **Exportación y utilidades**: copiar formateado/minificado/**anonimizado** (enmascara JWT, cabeceras sensibles, emails, IBAN y tarjetas), exportación a `.txt`/`.json`/`.xml`/`.csv`, **pestañas múltiples** (`Alt+T`), **marcadores (`F2`)**, **breadcrumb** contextual, clic derecho y **Guía interactiva de funcionalidades (`Guía`)**.

### 3. Panel de análisis
- **Campos**: tabla sincronizada bidireccionalmente con el visor (`JSON`, `XML`, `CSV`, `SQL`, `Stack`, `KV`, `HTTP`, `Query`, `Log`).
  - **Campos fijados ("Watch")**: botón chincheta para fijar campos clave arriba del todo en cualquier traza o pestaña.
  - Búsqueda por **Todo / Claves / Valores / Ruta** (`XPath` / `JSONPath`) y **Regex**, **filtro por origen** (`XML · JSON · KV · SQL · Log`), **alertas de negocio automáticas** (ciclado `1/N` + **Solo alertas** y reglas personalizadas) y clic directo en el valor para copiar.
  - En mapas **PL/SQL** (`INPUT={0={...}}`), botón **Copiar params** para copiar los literales SQL separados por comas.
  - Filtro contextual **Sin @** y desglose desplegable de avisos de sintaxis desde la barra de estado.
- **Extractor**:
  - Agrupación colapsable de **errores / stack traces**, **timestamps / latencias**, **IDs / UUIDs**, **red / URLs** y **tokens / JWT**, con copia directa por entidad.
  - **Vista tabular**: detección automática de colecciones JSON, NDJSON, CSV y XML repetitivo (incluidas variantes de variables anidadas y diccionarios Clave/Valor), con **Aplanar**, ordenación y filtro de filas, copia de columna/celda, pantalla completa y exportación a **JSON**, **CSV** y **KV**.

### 4. Comparador (Diff), Historial y Personalización
- **Comparador (`Diff`)**:
  - Vistas **Lado a lado**, **Unificado** y **Por campos** (con normalización semántica XML KV, emparejado inteligente de listas por clave natural como `id`/`sku`/`code` y **delta numérico**).
  - **Contexto colapsable** (`… N líneas iguales`), motor optimizado hasta `5.000` líneas por lado (LCS + **Myers diff**) con aviso de truncado, toggle **Wrap** y **píldoras de estadísticas clicables** como filtro (`=`, `~`, `+`, `-`).
  - **Reglas ▾**: **5 presets rápidos** (*Ruido de log*, *JSON equivalente*, *Solo valores XML*, *Texto flexible*, *Exacto*), ordenar claves A-Z, ignorar fechas/UUIDs/espacios/mayúsculas, **atributos XML (`@`)**, **namespaces XML (`ns:`)**, **campos** (en `Líneas` y `Por campos`, con botón **Ignorar** al hover) y **patrón Regex personalizado**.
  - **Entradas rápidas y Exportar ▾**: acordeón **Entradas** plegable, `Auto-dividir`, selector **Bloques ▾** en trazas mixtas, `A ↔ B`, menú **Comparar con…** desde pestañas, navegación `F7` / `Shift+F7`, minimapa, pantalla completa (`Alt+Enter`) y exportación a **texto**, tabla **Markdown**, **CSV** e **informe HTML** autocontenido.
- **Historial local**: guardado automático en `localStorage` (máximo 40 entradas), filtros por formato/fijadas (`★`), vista previa con `<mark>`, renombrado inline y apertura con **doble clic** en pestaña nueva.
- **Apariencia, Configuración y Editor técnico**:
  - **Configuración (`⚙` / `Ctrl+,`)**: **4 pestañas** (`Apariencia e Interfaz` con vista previa en vivo, tema Auto/Oscuro/Claro, **6 paletas de acento**, **10 esquemas de sintaxis**, fuente, tamaño y **escala de interfaz `80%–130%`**, `Flujo y Formatos` con plegado inicial, CSV cabecera/delimitador, alertas de negocio, doble clic y defaults del Editor, `Comparador` con validación Regex en vivo, y `Privacidad y Datos` con umbral de Modo ligero, medidor con desglose y backup/restauración de configuración o sesión completa `.json`). Confirmación en 2 pasos, buscador con `Esc`/`/`, restablecer por sección y punto indicador `.is-modified`.
  - **Editor técnico (`Alt+N` / `Ctrl+K`, botón superior oculto por defecto y activable en Configuración → Apariencia)**: multipestaña (máx. 6, arrastrar/soltar archivos, pantalla completa con `Alt+Enter`), barra compacta en cápsulas y botones *ghost* con ejemplos monoespaciados en los menús, formateo y resaltado en vivo (`JSON`, `XML`, `SQL`, `CSV`, `HTTP / Log`, `KV`), buscador flotante con reemplazo desplegable, **Recetas por pasos** (12 pasos encadenables con inspección intermedia, guardado en backup y *En nota nueva*), **Comparar listas** entre notas o texto pegado con **claves compuestas** de hasta 3 columnas, paneles laterales acoplados en pantalla completa, presets con vista previa en vivo, pastilla de sugerencia rápida, descarga con extensión automática (`Ctrl+S`), **38 acciones buscables en `Ctrl+K`** y puente directo con el Visor y el Comparador.
- **Productividad rápida en el visor**: botón **Modo foco** (solo visor), limpieza rápida de filtros activos, resaltado de ocurrencias al seleccionar con contador clicable (`Sel: … · N×`) y navegación con `F3` / `Shift+F3`, **doble clic o `Alt+Clic` en valores** para copiar limpios sin interferir al arrastrar para seleccionar, reordenado de pestañas por arrastre, transferencia automática del buscador al ocultar el panel derecho, paleta de comandos (`Ctrl+K`), guía de funcionalidades (`Guía`) y atajos (`?`).

## Atajos de teclado

| Atajo | Acción |
| --- | --- |
| `Ctrl+K` / `Cmd+K` | Abrir paleta rápida de comandos (incluye 36 acciones del Editor cuando está abierto) |
| `Ctrl+,` / `Cmd+,` | Abrir Configuración general |
| `Alt+N` | Abrir Editor de texto técnico |
| `?` | Abrir guía de atajos de teclado |
| `Alt+T` | Crear nueva pestaña de traza |
| `Alt+D` | Abrir el Comparador (Diff) |
| `Ctrl+Enter` / `Cmd+Enter` | Formatear y guardar en historial (en Reemplazar del Editor: reemplazar todo) |
| `Ctrl+F` / `Cmd+F` | Buscador rápido (`Campos`, barra flotante del visor, `Editor` o `Comparador`) |
| `Ctrl+H` / `Cmd+H` | Buscar y reemplazar en el `Editor` |
| `F3` / `Shift+F3` | Siguiente / anterior coincidencia en el `Visor` (selección) o `Editor` |
| `Alt+Shift+F` | Formatear según tipo de dato en el `Editor` |
| `Ctrl+S` / `Cmd+S` | Descargar nota con extensión automática en el `Editor` |
| `Ctrl+D` / `Alt+↑↓` | Duplicar / mover líneas en el `Editor` |
| `Ctrl+F2` / `F2` / `Shift+F2` | Añadir marcador / saltar al siguiente o anterior |
| `F7` / `Shift+F7` | Saltar al cambio siguiente / anterior en el comparador |
| `Alt+Enter` | Alternar pantalla completa en el `Editor` o `Comparador` |
| `Escape` | Cerrar paleta, menú contextual, buscador flotante o modal |

## Uso y pruebas

- **Abrir la aplicación**: abre [`index.html`](index.html) directamente en cualquier navegador moderno (o sírvelo con cualquier servidor HTTP estático).
- **Versión portable (un solo archivo)**: abre [`dist/MMFFormat-portable.html`](dist/MMFFormat-portable.html) en cualquier navegador sin archivos ni carpetas adicionales (empaquetado con HTML/CSS/JS minificados y comprimidos con `Gzip` + `DecompressionStream` nativo). Para regenerarla tras cambios:
  ```powershell
  powershell -ExecutionPolicy Bypass -File build-portable.ps1
  ```
- **Ejecutar los tests unitarios**: abre [`tests/test-runner.html`](tests/test-runner.html) en el navegador (144 pruebas), o ejecútalos por CLI sin dependencias externas:
  ```powershell
  node tests/run-tests.js            # Rápido (< 0,5 s, lógica pura)
  node tests/run-tests.js --browser  # Completo (144/144 con DOM real)
  ```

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
│   └── viewer.css         # Visor, gutter, comparador, historial, tablas y configuración
│   └── scratchpad.css     # Estilos del Editor técnico, Recetas y Comparar listas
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
│   ├── commands.js        # Paleta rápida (Ctrl+K), guía de uso y atajos (?)
│   ├── scratchpad.js      # Editor técnico aislado (notas, resaltado, buscar/reemplazar)
│   ├── scratchpad-recipes.js # Recetas por pasos y Comparar listas (claves compuestas)
│   ├── ui-history.js      # Modal de Historial local (búsqueda, fijado, renombrado y vista previa)
│   ├── ui-diff.js         # Modal Comparador (Lado a lado, Unificado, Por campos, reglas y exportación)
│   ├── ui-settings.js     # Modal Configuración general (apariencia, flujo, formatos, diff y backup)
│   └── app.js             # Controlador principal, pestañas, workspace y atajos
└── tests/
    ├── test-runner.html   # Suite de pruebas unitarias en navegador
    └── run-tests.js       # Ejecutor CLI sin dependencias (modo rápido VM y --browser)
```
