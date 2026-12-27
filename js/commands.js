(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Command Palette (Ctrl+K) and Keyboard Shortcuts Guide (?)
   */
  var GUIDE_CAT_LABELS = {
    formatos: 'Formatos',
    entrada: 'Entrada',
    visor: 'Visor',
    analisis: 'Análisis',
    herramientas: 'Herramientas',
    atajos: 'Atajos'
  };

  var GUIDE_ITEMS = [
    {
      category: 'formatos',
      title: 'XML, Copybook y Variables',
      desc: 'Parser XML tolerante para trazas mal cerradas, comentarios, CDATA, etiquetas Copybook con atributos (type="FIELD") y listas de variables anidadas.',
      steps: [
        'Pega XML puro o mezclado con logs y cabeceras HTTP.',
        'Pulsa <strong>Sin @</strong> en el visor o en <strong>Campos</strong> para ocultar atributos y quedarte solo con etiquetas y valores.',
        'Los bloques XML repetitivos o listas de variables clave/valor generan automáticamente una tabla en el <strong>Extractor</strong>.'
      ],
      keywords: 'xml copybook variables atributos cdata etiquetas'
    },
    {
      category: 'formatos',
      title: 'JSON, Embebidos, Base64 y JWT',
      desc: 'Formatea objetos y arrays JSON e identifica cadenas escapadas, XML dentro de JSON, Query Strings y payloads Base64 o tokens JWT.',
      steps: [
        'Los bloques embebidos se muestran en cajas diferenciadas con botón <strong>Raw</strong> / <strong>Formateado</strong> y <strong>Copiar</strong>.',
        'En cadenas Base64 válidas aparece el botón <strong>Decodificar Base64</strong> en la misma línea. Si contiene un <strong>PDF, imagen (PNG/JPEG/GIF/WEBP) o ZIP</strong>, muestra tamaño estimado y botones de <strong>Abrir PDF</strong> / <strong>Ver imagen</strong> y <strong>Descargar</strong> sin consumir memoria hasta que los pulses.',
        'Si la traza combina XML, JSON y texto, usa las píldoras superiores (<code>Todo</code>, <code>XML</code>, <code>JSON</code>) para aislar cada tipo.'
      ],
      keywords: 'json embebido base64 pdf imagen png jpg zip descargar jwt query string'
    },
    {
      category: 'formatos',
      title: 'NDJSON / JSON Lines',
      desc: 'Detecta líneas JSON consecutivas como flujo NDJSON de microservicios o eventos estructurados.',
      steps: [
        'Al colapsar cada evento, la cabecera resume automáticamente <code>level</code>, <code>service</code> o <code>message</code>.',
        'Abre <strong>Extractor → Vista tabular</strong> para ver todos los eventos en una única tabla.',
        'Activa <strong>Aplanar</strong> en la tabla para convertir propiedades anidadas en columnas.'
      ],
      keywords: 'ndjson jsonl logs eventos tabla aplanar'
    },
    {
      category: 'formatos',
      title: 'CSV, TSV, PSV y Ancho fijo (Rainbow CSV)',
      desc: 'Colorea columnas, fija cabecera, audita calidad (filas descuadradas, espacios, duplicados), calcula estadísticas y soporta ficheros planos de ancho fijo.',
      steps: [
        'Alterna <strong>Texto | Tabla</strong> en la cabecera del bloque para ordenar, filtrar y copiar celdas con doble clic.',
        'Cambia delimitador (<code>,</code>, <code>;</code>, <code>|</code>, <code>Tab</code>, <strong>Ancho fijo</strong>) o activa/desactiva <strong>Cabecera</strong> al vuelo.',
        'Pulsa <strong>Copiar ▾</strong> para sacar <strong>Excel (Tab)</strong>, <strong>SQL INSERT</strong>, <strong>Markdown</strong>, <strong>JSON</strong> o convertir <code>,</code> ↔ <code>;</code>.'
      ],
      keywords: 'csv tsv psv rainbow alinear compacto tabla ancho fijo fixed width excel sql markdown json auditoria stats'
    },
    {
      category: 'formatos',
      title: 'SQL + Reconstrucción de parámetros',
      desc: 'Resalta sentencias SQL y enlaza automáticamente parámetros de Hibernate (<code>binding parameter</code>), MyBatis (<code>Parameters:</code>) o <code>params=[...]</code>.',
      steps: [
        'Pega la query con placeholders <code>?</code> seguida de las líneas de binding del log.',
        'Pulsa <strong>SQL ejecutable</strong> en la cabecera del bloque para copiar la consulta con los valores ya sustituidos.'
      ],
      keywords: 'sql hibernate mybatis parametros binding query'
    },
    {
      category: 'formatos',
      title: 'Stack Traces (Java, .NET, Node, Python)',
      desc: 'Formatea trazas de error multi-causa resaltando la excepción raíz (<code>Caused by:</code>) y el archivo/línea de cada frame.',
      steps: [
        'Pulsa <strong>Solo app</strong> en la cabecera del bloque para atenuar u ocultar frames internos de frameworks/JVM.',
        'Las excepciones y causas raíz aparecen también en <strong>Extractor → Errores</strong> con salto directo.'
      ],
      keywords: 'stack trace java dotnet node python error caused by'
    },
    {
      category: 'formatos',
      title: 'HTTP, CLAVE=VALOR y Logs',
      desc: 'Identifica peticiones/respuestas HTTP con cabeceras y body, líneas <code>CLAVE=VALOR</code> (en una o varias líneas) y logs con timestamp/nivel.',
      steps: [
        'Las cabeceras HTTP y pares <code>CLAVE=VALOR</code> se indexan en <strong>Campos</strong> para buscar y copiar valores.',
        'Si hay prefijos repetidos de log, puedes limpiarlos desde <strong>Transformar ▾ → Quitar prefijos de log</strong>.'
      ],
      keywords: 'http clave valor kv log cabeceras headers'
    },
    {
      category: 'entrada',
      title: 'Panel de entrada inteligente',
      desc: 'Editor con números de línea sincronizados, conteo de líneas/bytes, posición de cursor y carga rápida de trazas.',
      steps: [
        'Usa <strong>Pegar</strong>, el botón de carpeta o arrastra y suelta cualquier archivo encima de la ventana.',
        'Usa <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> para indentar líneas o <strong>Wrap</strong> en el pie del panel para alternar ajuste.',
        'Al hacer clic en un nodo del visor o aviso, el editor sitúa el cursor en la línea exacta.'
      ],
      keywords: 'input entrada pegar archivo drag drop gutter cursor'
    },
    {
      category: 'entrada',
      title: 'Transformar texto y preferencias',
      desc: 'Decodifica, limpia o formatea el texto antes de analizarlo y configura cómo se comporta el pegado.',
      steps: [
        'Abre <strong>Transformar ▾</strong> (visible cuando hay texto): <strong>Decodificar</strong> (<code>\\n</code>, XML, URL, Base64) o <strong>Limpiar y formatear</strong> (prefijos de log, caracteres incorrectos, formatear en el input).',
        'Cuando se detectan <code>BOM</code>, espacios raros (<code>NBSP</code>), comillas tipográficas o mojibake UTF-8/Latin-1, aparece un aviso arriba del visor con <strong>Detalle</strong> y botón <strong>Corregir</strong>.',
        'Configura <strong>Auto-plegar al pegar</strong>, <strong>Pegar en pestaña nueva</strong> o la detección de caracteres sospechosos desde <strong>Configuración (<kbd>⚙</kbd> / <kbd>Ctrl+,</kbd>) → Entrada y pestañas</strong>.'
      ],
      keywords: 'transformar ajustar desescapar unescape base64 url xml prefijos caracteres bom nbsp mojibake deshacer pestana nueva preferencias'
    },
    {
      category: 'visor',
      title: 'Buscador rápido (Ctrl+F)',
      desc: 'Usa un único buscador inteligente: si la pestaña Campos está visible enfoca su buscador; si está oculta, estás en Extractor o en Modo ligero, abre la barra flotante sobre el visor.',
      steps: [
        'Pulsa <kbd>Ctrl+F</kbd>: nunca duplica barras de búsqueda en pantalla y al ocultar el panel derecho transfiere automáticamente el término activo a la barra flotante.',
        'Combina <strong>Aa</strong> (mayúsculas), <strong>.*</strong> (Regex) y <strong>Solo</strong> (oculta líneas sin coincidencia).',
        'Al seleccionar texto en el visor se resaltan todas sus ocurrencias y la barra inferior muestra un contador clicable (<code>Sel: … · N×</code>).'
      ],
      keywords: 'buscar search ctrl+f flotante regex solo coincidencias'
    },
    {
      category: 'visor',
      title: 'Trazas enormes (Modo ligero automático)',
      desc: 'Protege la fluidez del navegador al pegar archivos de más de 1 MB o más de 6.000 líneas (configurable: 4.000 / 6.000 / 12.000).',
      steps: [
        'Al superar el umbral, el visor muestra los primeros bloques al instante con paginación (<strong>Cargar +300</strong> / <strong>+1500</strong>) e <strong>Ir a línea</strong>.',
        'El buscador flotante <kbd>Ctrl+F</kbd> busca en <strong>toda</strong> la traza completa y salta automáticamente a la línea coincidente.',
        'Para trazas densas (&gt;8.000 nodos) por debajo del umbral, se auto-pliega al nivel 2 para mantener fluidez. Si necesitas nodos completos, pulsa <strong>Expandir todo</strong> o <strong>Analizar completo</strong>.'
      ],
      keywords: 'grande mb lineas rendimiento modo ligero paginacion nodos'
    },
    {
      category: 'visor',
      title: 'Pestañas, plegado y marcadores',
      desc: 'Trabaja con hasta 8 trazas simultáneas, navega por niveles y marca líneas clave.',
      steps: [
        'Crea pestañas con <strong>+</strong> o <kbd>Alt+T</kbd>; <strong>arrástralas</strong> para reordenarlas, haz <strong>doble clic</strong> para renombrar, <strong>clic central</strong> para cerrar y <strong>clic derecho</strong> para abrir su menú (Proteger pestaña, Renombrar, Duplicar, Comparar con…, Cerrar otras).',
        'Usa los botones de plegado, <strong>Modo foco</strong> (solo visor), selector de <strong>Nivel</strong>, sangría (<code>2/3/4 sp</code>, <code>Tab</code>, <code>0 sp</code>) y <strong>Wrap</strong> / <strong>A-</strong> <strong>A+</strong>.',
        'Marca una línea con <kbd>Ctrl+F2</kbd> (o clic en el número de línea) y salta entre marcadores con <kbd>F2</kbd> / <kbd>Shift+F2</kbd>.'
      ],
      keywords: 'tabs pestanas marcadores bookmark f2 plegado sangria wrap'
    },
    {
      category: 'visor',
      title: 'Copiar, exportar y anonimizar',
      desc: 'Copia el bloque activo, la salida completa o comparte trazas limpiando datos sensibles.',
      steps: [
        'Haz <strong>doble clic o <kbd>Alt+Clic</kbd> sobre cualquier valor</strong> escalar (JSON, XML, atributos, KV, CSV) para copiar su valor limpio sin comillas ni escapes.',
        'En el menú desplegable junto a <strong>Copiar</strong> puedes exportar a <code>.txt</code>, <code>.json</code>, <code>.xml</code>, <code>.csv</code> o usar <strong>Copiar anonimizado</strong> (admite campos extra desde Configuración).',
        'Ajusta tema (<strong>Auto / Oscuro / Claro</strong>), acento, tipografía y escala de interfaz en <strong>Configuración (<kbd>⚙</kbd> / <kbd>Ctrl+,</kbd>)</strong>; los <strong>10 esquemas de color</strong> también se cambian abajo en la barra de estado.'
      ],
      keywords: 'copiar exportar anonimizar tema esquema color breadcrumb'
    },
    {
      category: 'analisis',
      title: 'Pestaña Campos y chincheta (Watch)',
      desc: 'Lista interactiva de todas las parejas clave/valor detectadas con salto bidireccional al visor.',
      steps: [
        'Filtra por ámbito (<strong>Todo</strong>, <strong>Claves</strong>, <strong>Valores</strong>, <strong>Ruta</strong> como <code>$.pedido.id</code> o <code>//codigo</code>) y por <strong>origen</strong> (<code>XML · JSON · KV · SQL · Log</code>) cuando la traza mezcla formatos.',
        'Cuando se detectan <strong>alertas de negocio</strong> (<code>COD_ERROR</code>, <code>ESTADO</code> o <code>TXT_ERROR</code>), pulsa la pill de alertas para ciclar por todas ellas o activa <strong>Solo alertas</strong>.',
        'En mapas <strong>PL/SQL</strong> (<code>INPUT={0={...}}</code>), pulsa <strong>Copiar params</strong> para obtener los literales SQL listos para pegar.',
        'Haz clic sobre la celda del valor para copiarlo y pulsa la <strong>chincheta</strong> para fijar un campo arriba en cualquier pestaña.'
      ],
      keywords: 'campos tabla buscar ruta xpath jsonpath origen xml json kv sql log alertas error negocio solo alertas pl/sql copiar params chincheta watch copiar'
    },
    {
      category: 'analisis',
      title: 'Extractor y Vista Tabular',
      desc: 'Agrupa automáticamente errores, stack traces, tiempos/latencias, IDs/UUIDs, URLs/IPs/emails y tokens JWT.',
      steps: [
        'Haz clic en cualquier entidad detectada para saltar al nodo exacto en el visor o copiar su valor.',
        'En <strong>Vista tabular</strong>, elige dataset, filtra filas, haz clic en encabezados para ordenar o pulsa el icono de copiar columna.',
        'Usa <strong>Aplanar</strong> para objetos anidados, amplía a <strong>pantalla completa</strong> y exporta en <strong>JSON</strong>, <strong>CSV</strong> o <strong>KV</strong>.'
      ],
      keywords: 'extractor errores tiempos ids red jwt tabla csv aplanar'
    },
    {
      category: 'herramientas',
      title: 'Comparador (Diff) e Historial',
      desc: 'Compara dos trazas o bloques de la misma traza con vistas lado a lado, unificada o por campos y guarda trazas localmente.',
      steps: [
        'En <strong>Comparar</strong> (<kbd>Alt+D</kbd>), alterna entre <strong>Lado a lado</strong>, <strong>Unificado</strong> y <strong>Por campos</strong> (con emparejado inteligente por ID y delta numérico), activa <strong>Wrap</strong> o pulsa las píldoras (<code>=</code>, <code>~</code>, <code>+</code>, <code>-</code>) para filtrar.',
        'Usa <strong>Auto-dividir</strong>, <strong>Bloques ▾</strong>, <strong>Entradas</strong> (acordeón desplegable) o clic derecho en una pestaña → <strong>Comparar con…</strong>. En <strong>Reglas ▾</strong> tienes <strong>5 presets rápidos</strong> (<em>Ruido de log</em>, <em>JSON equivalente</em>, <em>Solo valores XML</em>, <em>Texto flexible</em>, <em>Exacto</em>) además de reglas manuales y Regex.',
        'Exporta con <strong>Exportar ▾</strong> (texto, <strong>Markdown</strong>, <strong>CSV</strong> o informe <strong>HTML</strong>), navega cambios con <kbd>F7</kbd> / <kbd>Shift+F7</kbd> o el minimapa, y alterna pantalla completa con <kbd>Alt+Enter</kbd>.',
        'En <strong>Historial</strong>, busca, filtra por formato/fijadas/error, etiqueta entornos (<code>PRO/PRE/DEV</code>), renombra entradas y ábrelas con doble clic en una pestaña.'
      ],
      keywords: 'comparador diff unificado markdown html csv regex bloques historial f7 autodividir normalizar delta presets alt+enter alt+d'
    },
    {
      category: 'herramientas',
      title: 'Editor de texto técnico (Alt+N)',
      desc: 'Editor multipestaña aislado con formateo, resaltado sintáctico en vivo, buscador flotante con reemplazo desplegable y operaciones rápidas estilo IDE.',
      steps: [
        'Ábrelo siempre con <kbd>Alt+N</kbd> o <kbd>Ctrl+K</kbd>. El botón de la barra superior está oculto por defecto y se activa en <strong>Configuración → Apariencia</strong>.',
        'Cápsulas y barra compacta: elige tipo (<code>Auto</code>, <code>JSON</code>, <code>XML</code>, <code>SQL</code>, <code>CSV</code>, <code>HTTP/Log</code>, <code>KV</code>), pulsa <strong>Formatear</strong> (<kbd>Alt+Shift+F</kbd>) o <strong>Minificar</strong>, y usa menús con pistas visuales (<strong>Sin dup.</strong>, <strong>Ordenar</strong>, <strong>Limpiar</strong>, <strong>Lista</strong>, <strong>Aa</strong>, <strong>Códecs</strong>).',
        'Si seleccionas texto, aparece la insignia <code>Sel.</code> y todas las acciones actúan solo sobre la selección. En <em>Prefijo/Sufijo</em>, <em>Unir</em>, <em>Dividir</em> y <em>Plantilla por columnas</em> (<code>{{1}}</code>, <code>{{2}}</code>, presets SQL/JSON) hay presets y <strong>vista previa en vivo</strong>.',
        '<strong>Recetas por pasos</strong> (botón <strong>Recetas</strong>) encadena filtros, extracciones, columnas CSV, divisiones, recortes, prefijos/sufijos, limpieza, ordenación, frecuencias, plantillas y uniones con inspección intermedia, guardado en backup y <strong>En nota nueva</strong>. <strong>Comparar listas</strong> cruza dos notas (o texto pegado) con <strong>claves compuestas</strong> de hasta 3 columnas.',
        'En pantalla completa (<kbd>Alt+Enter</kbd>), las acciones apiladas (Recetas, Comparar listas, Plantilla, etc.) se acoplan como panel lateral derecho. Usa <kbd>Ctrl+K</kbd>, <kbd>Ctrl+F</kbd>/<kbd>Ctrl+H</kbd>/<kbd>F3</kbd>, <kbd>Ctrl+S</kbd> y <strong>Enviar ▾</strong>.'
      ],
      keywords: 'editor bloc notas scratchpad notepad formatear resaltar buscar reemplazar base64 url xml sql in duplicados ordenar presets plantilla template jcl recetas pipeline comparar listas clave compuesta alt+n alt+enter ctrl+h ctrl+s alt+shift+f f3'
    },
    {
      category: 'herramientas',
      title: 'Configuración general (⚙ / Ctrl+,)',
      desc: 'Centraliza apariencia, comportamiento de entrada, formatos, comparador, privacidad y copia de seguridad JSON.',
      steps: [
        'En <strong>Apariencia</strong> personaliza tema (<code>Auto / Oscuro / Claro</code>), 6 paletas de acento, 10 esquemas de sintaxis, tipografía, tamaño de fuente, <strong>escala de interfaz (80%–130%)</strong>, densidad, guías, animaciones y visibilidad del botón <strong>Editor</strong>.',
        'En <strong>Formatos</strong>, <strong>Comparador</strong> y <strong>Rendimiento y privacidad</strong> ajusta vistas iniciales, reglas por defecto de Diff, umbral de Modo ligero, límite de historial y campos extra para <strong>Anonimizar</strong>.',
        'En <strong>Datos y copia</strong> gestiona los campos fijados (Watch), exporta/importa toda tu configuración en <code>.json</code> o restablece valores.'
      ],
      keywords: 'configuracion settings opciones ajustes preferencias apariencia tema acento fuente escala zoom interfaz anonimizar exportar importar json ctrl+,'
    },
    {
      category: 'atajos',
      title: 'Paleta de comandos y Atajos',
      desc: 'Controla toda la aplicación sin soltar el teclado mediante la paleta rápida o accesos directos.',
      steps: [
        '<kbd>Ctrl+K</kbd>: Paleta de comandos (con 36 acciones del Editor si está abierto) · <kbd>Ctrl+,</kbd>: Configuración (⚙) · <kbd>Alt+N</kbd>: Editor técnico · <kbd>Ctrl+F</kbd>: Buscador rápido · <kbd>Ctrl+B</kbd>: Entrada · <kbd>?</kbd>: Atajos.',
        '<kbd>Ctrl+Enter</kbd>: Formatear y guardar en historial · <kbd>Alt+T</kbd>: Nueva pestaña · <kbd>F3</kbd> / <kbd>Shift+F3</kbd>: Siguiente / anterior coincidencia en el visor · <kbd>Esc</kbd>: Cerrar paleta, menú, buscador o modal.',
        '<kbd>Ctrl+F2</kbd> / <kbd>F2</kbd> / <kbd>Shift+F2</kbd>: Marcadores · <kbd>Alt+D</kbd>: Comparador · <kbd>F7</kbd> / <kbd>Shift+F7</kbd>: Cambios en el Comparador.',
        'En Editor y Comparador: <kbd>Alt+Enter</kbd> pantalla completa. Dentro del Editor: <kbd>Ctrl+H</kbd> reemplazar · <kbd>F3</kbd>/<kbd>Shift+F3</kbd> coincidencia · <kbd>Alt+Shift+F</kbd> formatear · <kbd>Ctrl+S</kbd> descargar · <kbd>Ctrl+D</kbd> duplicar · <kbd>Alt+↑↓</kbd> mover líneas.'
      ],
      keywords: 'atajos teclado shortcuts paleta configuracion ajustes editor bloc notas scratchpad ctrl+k ctrl+, alt+n ctrl+f ctrl+h f2 f3 f7 alt+t ctrl+s alt+shift+f csv visor coincidencias'
    }
  ];

  MMF.commands = (function () {
    var _getCommands = null;
    var _filtered = [];
    var _activeIdx = 0;
    var _guideCategory = 'all';
    var _guideQuery = '';

    function normalizeStr(s) {
      return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    }

    function init(getCommandsFn) {
      _getCommands = typeof getCommandsFn === 'function' ? getCommandsFn : function () { return []; };

      var modal = document.getElementById('modal-command-palette');
      var inp = document.getElementById('cmd-palette-input');
      var listEl = document.getElementById('cmd-palette-list');
      var scModal = document.getElementById('modal-shortcuts');
      var guideModal = document.getElementById('modal-guide');
      if (!modal || !inp || !listEl) return;

      inp.addEventListener('input', function () {
        renderList(inp.value);
      });

      inp.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (_filtered.length > 0) {
            _activeIdx = (_activeIdx + 1) % _filtered.length;
            updateActiveItem();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (_filtered.length > 0) {
            _activeIdx = (_activeIdx - 1 + _filtered.length) % _filtered.length;
            updateActiveItem();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (_filtered.length > 0) {
            executeIndex(_activeIdx);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closePalette();
        }
      });

      listEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.cmd-palette-item');
        if (!btn) return;
        var idx = parseInt(btn.getAttribute('data-cmd-idx'), 10);
        if (!isNaN(idx)) executeIndex(idx);
      });

      modal.addEventListener('click', function (e) {
        if (e.target === modal) closePalette();
      });

      if (scModal) {
        var closeBtn = scModal.querySelector('.js-close-modal');
        if (closeBtn) {
          closeBtn.addEventListener('click', closeShortcuts);
        }
        var toGuideBtn = document.getElementById('btn-shortcuts-to-guide');
        if (toGuideBtn) {
          toGuideBtn.addEventListener('click', function () {
            openGuide();
          });
        }
        scModal.addEventListener('click', function (e) {
          if (e.target === scModal) closeShortcuts();
        });
      }

      if (guideModal) {
        var gIcon = document.getElementById('guide-search-icon');
        if (gIcon && MMF.icons && MMF.icons.search) gIcon.innerHTML = MMF.icons.search;

        var gClose = guideModal.querySelector('.js-close-modal');
        if (gClose) gClose.addEventListener('click', closeGuide);

        guideModal.addEventListener('click', function (e) {
          if (e.target === guideModal) closeGuide();
        });

        var gInp = document.getElementById('guide-search-input');
        var gClear = document.getElementById('btn-guide-search-clear');
        if (gInp) {
          gInp.addEventListener('input', function () {
            _guideQuery = gInp.value;
            renderGuide();
          });
        }
        if (gClear) {
          gClear.addEventListener('click', function () {
            _guideQuery = '';
            if (gInp) {
              gInp.value = '';
              gInp.focus();
            }
            renderGuide();
          });
        }

        var gPills = document.getElementById('guide-category-pills');
        if (gPills) {
          gPills.addEventListener('click', function (e) {
            var pill = e.target.closest('.fmt-pill');
            if (!pill) return;
            _guideCategory = pill.getAttribute('data-gcat') || 'all';
            var allPills = gPills.querySelectorAll('.fmt-pill');
            for (var i = 0; i < allPills.length; i++) {
              allPills[i].classList.toggle('is-active', allPills[i] === pill);
            }
            renderGuide();
          });
        }
      }
    }

    function renderGuide() {
      var grid = document.getElementById('guide-content');
      var countEl = document.getElementById('guide-count');
      if (!grid) return;

      var q = normalizeStr(_guideQuery).trim();
      var tokens = q ? q.split(/\s+/) : [];

      var items = GUIDE_ITEMS.filter(function (item) {
        if (_guideCategory !== 'all' && item.category !== _guideCategory) return false;
        if (tokens.length === 0) return true;
        var hay = normalizeStr(
          (GUIDE_CAT_LABELS[item.category] || '') +
            ' ' +
            item.title +
            ' ' +
            item.desc +
            ' ' +
            item.steps.join(' ') +
            ' ' +
            (item.keywords || '')
        );
        for (var i = 0; i < tokens.length; i++) {
          if (hay.indexOf(tokens[i]) === -1) return false;
        }
        return true;
      });

      if (countEl) {
        countEl.textContent = items.length + '/' + GUIDE_ITEMS.length;
      }

      if (items.length === 0) {
        grid.innerHTML = '<div class="guide-empty">No hay funcionalidades que coincidan con ese filtro.</div>';
        return;
      }

      grid.innerHTML = items
        .map(function (item) {
          var stepsHtml = item.steps
            .map(function (st) {
              return '<li>' + st + '</li>';
            })
            .join('');
          return (
            '<article class="guide-card">' +
            '<div class="guide-card-head">' +
            '<div class="guide-card-title">' + MMF.escapeHtml(item.title) + '</div>' +
            '<span class="guide-cat-badge">' + MMF.escapeHtml(GUIDE_CAT_LABELS[item.category] || item.category) + '</span>' +
            '</div>' +
            '<div class="guide-card-desc">' + item.desc + '</div>' +
            '<ul class="guide-steps">' + stepsHtml + '</ul>' +
            '</article>'
          );
        })
        .join('');
    }

    function openGuide(initialCategory) {
      closePalette();
      closeShortcuts();
      var modal = document.getElementById('modal-guide');
      if (!modal) return;
      if (initialCategory) {
        _guideCategory = initialCategory;
        var gPills = document.getElementById('guide-category-pills');
        if (gPills) {
          var allPills = gPills.querySelectorAll('.fmt-pill');
          for (var i = 0; i < allPills.length; i++) {
            allPills[i].classList.toggle('is-active', allPills[i].getAttribute('data-gcat') === _guideCategory);
          }
        }
      }
      renderGuide();
      modal.classList.add('is-open');
    }

    function closeGuide() {
      var modal = document.getElementById('modal-guide');
      if (modal) modal.classList.remove('is-open');
    }

    var RECENT_CMD_KEY = 'mmfformat_cmd_recent_v1';

    function loadRecentCmds() {
      try {
        var raw = global.localStorage ? global.localStorage.getItem(RECENT_CMD_KEY) : null;
        var arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    }

    function saveRecentCmd(title) {
      if (!title) return;
      try {
        var arr = loadRecentCmds().filter(function (t) { return t !== title; });
        arr.unshift(title);
        if (arr.length > 4) arr = arr.slice(0, 4);
        if (global.localStorage) global.localStorage.setItem(RECENT_CMD_KEY, JSON.stringify(arr));
      } catch (e) { /* ignore */ }
    }

    function getCatIcon(cat) {
      var c = String(cat || '').toLowerCase();
      if (c.indexOf('editor') !== -1) return '✎';
      if (c.indexOf('pest') !== -1) return '▤';
      if (c.indexOf('copi') !== -1) return '⧉';
      if (c.indexOf('entra') !== -1) return '⇥';
      if (c.indexOf('análi') !== -1 || c.indexOf('anali') !== -1) return '⌕';
      if (c.indexOf('visor') !== -1 || c.indexOf('sintax') !== -1) return '◉';
      if (c.indexOf('inter') !== -1) return '◐';
      return '▸';
    }

    function renderList(query) {
      var listEl = document.getElementById('cmd-palette-list');
      if (!listEl || !_getCommands) return;
      var all = _getCommands() || [];
      var q = normalizeStr(query).trim();
      var tokens = q ? q.split(/\s+/) : [];

      var recentItems = [];
      if (tokens.length === 0) {
        var recTitles = loadRecentCmds();
        for (var r = 0; r < recTitles.length; r++) {
          for (var a = 0; a < all.length; a++) {
            if (all[a].title === recTitles[r]) {
              recentItems.push(all[a]);
              break;
            }
          }
        }
      }

      var restItems = all.filter(function (cmd) {
        if (tokens.length === 0) return true;
        var hay = normalizeStr((cmd.category || '') + ' ' + (cmd.title || '') + ' ' + (cmd.keywords || ''));
        for (var i = 0; i < tokens.length; i++) {
          if (hay.indexOf(tokens[i]) === -1) return false;
        }
        return true;
      });

      _filtered = recentItems.concat(restItems);

      _activeIdx = 0;
      if (_filtered.length === 0) {
        listEl.innerHTML = '<div class="cmd-palette-empty">Sin comandos coincidentes</div>';
        return;
      }

      function renderCmdBtn(cmd, idx) {
        var actCls = idx === _activeIdx ? ' is-active' : '';
        var scHtml = cmd.shortcut ? '<kbd class="cmd-kbd">' + MMF.escapeHtml(cmd.shortcut) + '</kbd>' : '';
        return (
          '<button type="button" class="cmd-palette-item' + actCls + '" data-cmd-idx="' + idx + '" role="option">' +
          '<span class="cmd-cat-icon" aria-hidden="true">' + getCatIcon(cmd.category) + '</span>' +
          '<span class="cmd-item-cat">' + MMF.escapeHtml(cmd.category || '') + '</span>' +
          '<span class="cmd-item-title">' + MMF.escapeHtml(cmd.title) + '</span>' +
          scHtml +
          '</button>'
        );
      }

      var htmlParts = [];
      if (recentItems.length > 0) {
        htmlParts.push('<div class="cmd-palette-group-title">Recientes</div>');
        for (var ri = 0; ri < recentItems.length; ri++) {
          htmlParts.push(renderCmdBtn(recentItems[ri], ri));
        }
        htmlParts.push('<div class="cmd-palette-group-title">Todos los comandos</div>');
      }
      for (var bi = 0; bi < restItems.length; bi++) {
        htmlParts.push(renderCmdBtn(restItems[bi], recentItems.length + bi));
      }
      listEl.innerHTML = htmlParts.join('');
    }

    function updateActiveItem() {
      var listEl = document.getElementById('cmd-palette-list');
      if (!listEl) return;
      var items = listEl.querySelectorAll('.cmd-palette-item');
      for (var i = 0; i < items.length; i++) {
        var on = i === _activeIdx;
        items[i].classList.toggle('is-active', on);
        if (on) items[i].scrollIntoView({ block: 'nearest' });
      }
    }

    function executeIndex(idx) {
      var cmd = _filtered[idx];
      if (!cmd) return;
      saveRecentCmd(cmd.title);
      closePalette();
      if (typeof cmd.run === 'function') cmd.run();
    }

    function openPalette() {
      closeShortcuts();
      closeGuide();
      var modal = document.getElementById('modal-command-palette');
      var inp = document.getElementById('cmd-palette-input');
      if (!modal || !inp) return;
      inp.value = '';
      renderList('');
      modal.classList.add('is-open');
      inp.focus();
    }

    function closePalette() {
      var modal = document.getElementById('modal-command-palette');
      if (modal) modal.classList.remove('is-open');
    }

    function togglePalette() {
      var modal = document.getElementById('modal-command-palette');
      if (!modal) return;
      if (modal.classList.contains('is-open')) closePalette();
      else openPalette();
    }

    function openShortcuts() {
      closePalette();
      closeGuide();
      var scModal = document.getElementById('modal-shortcuts');
      if (scModal) scModal.classList.add('is-open');
    }

    function closeShortcuts() {
      var scModal = document.getElementById('modal-shortcuts');
      if (scModal) scModal.classList.remove('is-open');
    }

    return {
      init: init,
      openPalette: openPalette,
      closePalette: closePalette,
      togglePalette: togglePalette,
      openShortcuts: openShortcuts,
      closeShortcuts: closeShortcuts,
      openGuide: openGuide,
      closeGuide: closeGuide
    };
  })();
})(window);
