(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Interactive HTML Tree Renderer for unified mixed traces.
   * Features:
   * - Line number gutter (.mmf-ln) across the entire formatted view
   * - Visual scope guides & hover/active block highlighting
   * - Quick block actions (Copiar, Min, Ruta)
   * - Inline embedded frames (JSON/XML/QueryString) with Raw/Formateado toggle
   * - On-demand or auto Base64 decoding
   */
  MMF.renderer = (function () {
    var _container = null;
    var _traceAst = null;
    var _options = {
      indent: '  ',
      viewFilter: 'all',
      csvDefaultView: 'text',
      csvDefaultAlign: true,
      csvDefaultHeader: 'auto',
      csvDefaultDelimiter: 'auto',
      dblClickCopyValue: true,
      sqlShowValuesDefault: false,
      onSelectNode: null,
      onContextMenu: null,
      onResetFilter: null,
      onBookmarksChange: null,
      onLoadSample: null,
      onToast: null
    };
    var _rawEmbeddedIds = new Set();
    var _decodedB64NodeIds = new Set();
    var _compactCsvIds = new Set();
    var _csvTableIds = new Set();
    var CSV_TABLE_RENDER_STEP = 200;
    var _csvTableSort = {};
    var _csvTableFilter = {};
    var _csvTableLimits = {};
    var _csvOverrides = {};
    var _csvResolvedCache = {};
    var _csvAuditOpenIds = new Set();
    var _csvActiveCol = {};
    var _csvHiddenCols = {};
    var _csvPinnedCol = {};
    var _stackOnlyAppIds = new Set();
    var _resolvedSqlIds = new Set();
    var _bookmarkedKeys = new Set();
    var _selectedNodeId = null;
    var _lastSearch = null;
    var _lastSearchMeta = null;
    var _activeMatchNodeId = null;
    var _filterOnly = false;
    var _hoverBlockEl = null;

    function isCsvTable(id) {
      return (_options.csvDefaultView === 'table') !== _csvTableIds.has(id);
    }

    function isCsvCompact(id) {
      return (_options.csvDefaultAlign === false) !== _compactCsvIds.has(id);
    }

    function isSqlResolved(id) {
      return (!!_options.sqlShowValuesDefault) !== _resolvedSqlIds.has(id);
    }

    function render(container, traceAst, options) {
      _container = container;
      _traceAst = traceAst;
      _hoverBlockEl = null;

      if (options) {
        if (options.indent !== undefined) _options.indent = options.indent;
        if (options.viewFilter !== undefined) _options.viewFilter = options.viewFilter || 'all';
        if (options.csvDefaultView !== undefined) _options.csvDefaultView = options.csvDefaultView === 'table' ? 'table' : 'text';
        if (options.csvDefaultAlign !== undefined) _options.csvDefaultAlign = options.csvDefaultAlign !== false;
        if (options.csvDefaultHeader !== undefined) _options.csvDefaultHeader = options.csvDefaultHeader || 'auto';
        if (options.csvDefaultDelimiter !== undefined) _options.csvDefaultDelimiter = options.csvDefaultDelimiter || 'auto';
        if (options.dblClickCopyValue !== undefined) _options.dblClickCopyValue = options.dblClickCopyValue !== false;
        if (options.sqlShowValuesDefault !== undefined) _options.sqlShowValuesDefault = !!options.sqlShowValuesDefault;
        if (typeof options.onSelectNode === 'function') _options.onSelectNode = options.onSelectNode;
        if (typeof options.onContextMenu === 'function') _options.onContextMenu = options.onContextMenu;
        if (typeof options.onResetFilter === 'function') _options.onResetFilter = options.onResetFilter;
        if (typeof options.onBookmarksChange === 'function') _options.onBookmarksChange = options.onBookmarksChange;
        if (typeof options.onLoadSample === 'function') _options.onLoadSample = options.onLoadSample;
        if (typeof options.onToast === 'function') _options.onToast = options.onToast;
      }

      if (!container) return;
      if (!_lastSearch || !_filterOnly) {
        container.classList.remove('mmf-filter-active');
      }
      if (!traceAst || !traceAst.segments || traceAst.segments.length === 0) {
        _bookmarkedKeys.clear();
        _selectedNodeId = null;
        container.classList.remove('mmf-filter-active');
        container.innerHTML =
          '<div class="viewer-empty-hero">' +
          '<div class="viewer-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6l-5 6 5 6M16 6l5 6-5 6M14 5l-4 14"/></svg></div>' +
          '<div class="viewer-empty-hero-title">Listo para analizar trazas</div>' +
          '<div class="viewer-empty-hero-actions">' +
          '<button type="button" class="btn btn-sm btn-primary js-hero-paste">Pegar (Ctrl+V)</button>' +
          '<button type="button" class="btn btn-sm js-hero-open">Abrir archivo</button>' +
          '<button type="button" class="btn btn-sm js-hero-editor">Abrir Editor (Alt+N)</button>' +
          '</div>' +
          '<div class="viewer-empty-hero-caption">O prueba un ejemplo interactivo:</div>' +
          '<div class="viewer-empty-hero-formats">' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="xml" title="Cargar ejemplo XML con JSON embebido">XML</button>' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="json" title="Cargar ejemplo JSON">JSON</button>' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="ndjson" title="Cargar ejemplo NDJSON / JSON Lines">NDJSON</button>' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="csv" title="Cargar ejemplo CSV tabular">CSV/TSV</button>' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="sql" title="Cargar ejemplo SQL con parámetros">SQL</button>' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="http" title="Cargar ejemplo HTTP / Log">HTTP/Log</button>' +
          '<button type="button" class="hero-fmt-pill js-hero-sample" data-sample="base64" title="Cargar ejemplo con payload Base64">Base64</button>' +
          '</div>' +
          '</div>';
        var hp = container.querySelector('.js-hero-paste');
        if (hp) hp.addEventListener('click', function () { var b = document.getElementById('btn-empty-paste'); if (b) b.click(); });
        var ho = container.querySelector('.js-hero-open');
        if (ho) ho.addEventListener('click', function () { var b = document.getElementById('btn-empty-open'); if (b) b.click(); });
        var he = container.querySelector('.js-hero-editor');
        if (he) he.addEventListener('click', function () { if (MMF.scratchpad && MMF.scratchpad.open) MMF.scratchpad.open(); });
        var sampleBtns = container.querySelectorAll('.js-hero-sample');
        for (var si = 0; si < sampleBtns.length; si++) {
          sampleBtns[si].addEventListener('click', function () {
            var kind = this.getAttribute('data-sample');
            if (typeof _options.onLoadSample === 'function') _options.onLoadSample(kind);
          });
        }
        bindEvents();
        notifyBookmarksChange();
        return;
      }

      var html = renderFilteredSegments(traceAst, _options.viewFilter);
      if (html.length === 0) {
        var filterLabel = _options.viewFilter === 'xml' ? 'XML' : _options.viewFilter === 'json' ? 'JSON' : _options.viewFilter === 'csv' ? 'CSV' : 'HTTP/Log';
        container.innerHTML =
          '<div class="viewer-empty">' +
          '<div class="viewer-empty-title">Sin bloques ' + filterLabel + '</div>' +
          '<button type="button" class="btn btn-sm btn-primary js-reset-view-filter" style="margin-top:10px;">Ver todo</button>' +
          '</div>';
        bindEvents();
        notifyBookmarksChange();
        return;
      }

      container.innerHTML = html.join('');
      assignLineNumbers(true);
      bindEvents();
      notifyBookmarksChange();

      if (_selectedNodeId) {
        markSelected(_selectedNodeId);
      }
      if (_lastSearch) {
        applySearchHighlight(_lastSearch, _activeMatchNodeId, _filterOnly, _lastSearchMeta);
      } else {
        container.classList.remove('mmf-filter-active');
      }
    }

    function renderFilteredSegments(traceAst, viewFilter) {
      var html = [];
      var vf = viewFilter || 'all';
      if (vf === 'all') {
        for (var i = 0; i < traceAst.segments.length; i++) {
          html.push(renderSegment(traceAst.segments[i], 0));
        }
        return html;
      }

      if (vf === 'http-log') {
        for (var h = 0; h < traceAst.segments.length; h++) {
          var segH = traceAst.segments[h];
          if (segH.type === 'http-block' || segH.type === 'log-line' || segH.type === 'kv-block' || segH.type === 'sql-block' || segH.type === 'stacktrace-block') {
            html.push(renderSegment(segH, 0));
          }
        }
        return html;
      }

      // 'xml', 'json' or 'csv': render matching top-level segments AND extract matching embedded blocks
      for (var s = 0; s < traceAst.segments.length; s++) {
        var seg = traceAst.segments[s];
        if (vf === 'xml' && seg.type === 'xml-block') {
          html.push(renderSegment(seg, 0));
        } else if (vf === 'json' && seg.type === 'json-block') {
          html.push(renderSegment(seg, 0));
        } else if (vf === 'csv' && seg.type === 'csv-block') {
          html.push(renderSegment(seg, 0));
        }
      }

      var allNodes = traceAst.allNodes || [];
      for (var nIdx = 0; nIdx < allNodes.length; nIdx++) {
        var node = allNodes[nIdx];
        if (node.type !== 'embedded-block') continue;
        if (node.format !== vf) continue;
        if (node.isBase64Decoded && !_decodedB64NodeIds.has(node.parentId)) {
          continue;
        }
        // Skip embedded XML if it's already inside a top-level XML block (unless nested inside JSON)
        if (vf === 'xml') {
          var parentNode = node.parentId ? traceAst.nodeMap[node.parentId] : null;
          if (parentNode && parentNode.type && parentNode.type.indexOf('xml-') === 0) {
            continue;
          }
        }
        html.push(renderExtractedEmbeddedBlock(node));
      }

      return html;
    }

    function renderExtractedEmbeddedBlock(emb) {
      var origin = emb.hybridPath ? emb.hybridPath.replace(/\s*->\s*\[[^\]]+\]\s*$/, '') : 'Embebido';
      var bodyHtml = '';
      if (emb.format === 'json' && emb.ast) {
        bodyHtml = renderJsonNode(emb.ast, 0, null, false);
      } else if (emb.format === 'xml' && emb.rootNodes) {
        bodyHtml = emb.rootNodes
          .map(function (n) {
            return renderXmlNode(n, 0);
          })
          .join('');
      } else if (emb.format === 'csv' && emb.rows) {
        bodyHtml = renderCsvRows(emb, 0, isCsvCompact(emb.id));
      }
      if (!bodyHtml) return '';

      return (
        '<div class="mmf-extracted-block mmf-node" data-node-id="' + emb.id + '">' +
        '<div class="mmf-extracted-header">' +
        '<span class="mmf-embed-badge badge-fmt-' + emb.format + '">' + emb.format.toUpperCase() + ' embebido · ' + MMF.escapeHtml(emb.encoding) + '</span>' +
        '<span class="mmf-extracted-src" title="' + MMF.escapeHtml(origin) + '">desde ' + MMF.escapeHtml(origin) + '</span>' +
        '<span class="mmf-embed-actions">' +
        '<button type="button" class="mmf-mini-btn js-copy-emb" data-emb-id="' + emb.id + '" title="Copiar bloque formateado">Copiar</button>' +
        '<button type="button" class="mmf-mini-btn js-min-block" data-block-id="' + emb.id + '" title="Copiar bloque minificado">Min</button>' +
        '</span>' +
        '</div>' +
        '<div class="mmf-embed-body">' + bodyHtml + '</div>' +
        '</div>'
      );
    }

    function indentCh(depth) {
      var ind = _options.indent;
      var mult = ind === '\t' ? 4 : typeof ind === 'string' ? ind.length : 2;
      return depth * mult;
    }

    function indentStyle(depth) {
      return 'padding-left:' + indentCh(depth) + 'ch';
    }

    function makeLine(extraClass, dataAttrs, depth, innerHtml) {
      var pad = indentCh(depth);
      var hasTogglePad =
        innerHtml.indexOf('<button type="button" class="mmf-toggle"') === 0 ||
        innerHtml.indexOf('<span class="mmf-toggle-spacer">') === 0;
      var codeCls = hasTogglePad ? 'mmf-code has-toggle-pad' : 'mmf-code';
      return (
        '<div class="mmf-line' + (extraClass ? ' ' + extraClass : '') + '"' + (dataAttrs ? ' ' + dataAttrs : '') + '>' +
        '<span class="mmf-ln" aria-hidden="true"></span>' +
        '<span class="' + codeCls + '" style="--indent-ch:' + pad + 'ch">' +
        innerHtml +
        '</span>' +
        '</div>'
      );
    }

    function assignLineNumbers(syncBookmarks) {
      if (!_container) return;
      var lns = _container.querySelectorAll('.mmf-ln');
      var checkBm = !!(syncBookmarks && _bookmarkedKeys.size > 0);
      var validKeys = checkBm ? new Set() : null;
      for (var i = 0; i < lns.length; i++) {
        var ln = lns[i];
        var num = i + 1;
        ln.textContent = String(num);
        ln.setAttribute('title', 'Clic para marcar/desmarcar línea (Ctrl+F2)');
        var lineEl = ln.parentElement;
        if (lineEl) {
          lineEl.setAttribute('data-line-num', String(num));
          var nId = lineEl.getAttribute('data-node-id');
          var bmKey = '';
          if (nId) {
            bmKey = 'n:' + nId;
          } else if (lineEl.classList.contains('mmf-close-line')) {
            var parentNodeEl = lineEl.closest('.mmf-node[data-node-id]');
            bmKey = parentNodeEl ? 'c:' + parentNodeEl.getAttribute('data-node-id') : 'l:' + num;
          } else {
            bmKey = 'l:' + num;
          }
          lineEl.setAttribute('data-bm-key', bmKey);
          if (checkBm) {
            validKeys.add(bmKey);
            if (_bookmarkedKeys.has(bmKey)) lineEl.classList.add('is-bookmarked');
          }
        }
      }
      if (checkBm) {
        var stale = [];
        _bookmarkedKeys.forEach(function (bk) {
          if (!validKeys.has(bk)) stale.push(bk);
        });
        for (var d = 0; d < stale.length; d++) _bookmarkedKeys.delete(stale[d]);
      }
    }

    function notifyBookmarksChange() {
      if (typeof _options.onBookmarksChange === 'function') {
        _options.onBookmarksChange(_bookmarkedKeys.size);
      }
    }

    function toggleBookmarkOnLine(lineEl) {
      if (!lineEl) return { toggled: false };
      var key = lineEl.getAttribute('data-bm-key');
      var lineNum = parseInt(lineEl.getAttribute('data-line-num') || '0', 10);
      if (!key) return { toggled: false };
      var added;
      if (_bookmarkedKeys.has(key)) {
        _bookmarkedKeys.delete(key);
        lineEl.classList.remove('is-bookmarked');
        added = false;
      } else {
        _bookmarkedKeys.add(key);
        lineEl.classList.add('is-bookmarked');
        added = true;
      }
      notifyBookmarksChange();
      return { toggled: true, added: added, lineNum: lineNum };
    }

    function renderSegment(seg, depth) {
      if (!seg) return '';
      if (seg.type === 'json-block') {
        return (
          '<div class="mmf-segment mmf-seg-json" data-node-id="' + seg.id + '">' +
          (seg.ast ? renderJsonNode(seg.ast, depth, null, false) : '') +
          '</div>'
        );
      }
      if (seg.type === 'xml-block') {
        var inner = seg.rootNodes
          .map(function (n) {
            return renderXmlNode(n, depth);
          })
          .join('');
        return '<div class="mmf-segment mmf-seg-xml" data-node-id="' + seg.id + '">' + inner + '</div>';
      }
      if (seg.type === 'http-block') {
        return renderHttpSegment(seg, depth);
      }
      if (seg.type === 'kv-block') {
        return renderKvBlockSegment(seg, depth);
      }
      if (seg.type === 'csv-block') {
        return renderCsvBlockSegment(seg, depth);
      }
      if (seg.type === 'sql-block') {
        return renderSqlBlockSegment(seg, depth);
      }
      if (seg.type === 'stacktrace-block') {
        return renderStackTraceSegment(seg, depth);
      }
      if (seg.type === 'base64-binary-block' && seg.base64Candidate) {
        var rawB64Seg = seg.rawText || seg.base64Candidate.rawBase64 || '';
        var dispB64Seg = rawB64Seg.length > 240
          ? (rawB64Seg.slice(0, 96) + '… (+' + (rawB64Seg.length - 96) + ' car.)')
          : rawB64Seg;
        return (
          '<div class="mmf-segment mmf-node" data-node-id="' + seg.id + '">' +
          renderBase64Widget(seg, depth) +
          makeLine(
            'mmf-selectable',
            'data-node-id="' + seg.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-json-str-muted" title="Base64 truncado visualmente; usa Descargar para el archivo completo">' + MMF.escapeHtml(dispB64Seg) + '</span>'
          ) +
          '</div>'
        );
      }
      if (seg.type === 'log-line') {
        return renderLogLine(seg, depth);
      }
      return '';
    }

    function renderKvBlockSegment(seg, depth) {
      var pairs = seg.pairs || [];
      var hasPairs = pairs.length > 0;
      var cls = 'mmf-segment mmf-seg-kv mmf-node' + (hasPairs ? ' is-collapsible' : '');
      var toggleHtml = hasPairs
        ? '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque Clave=Valor">' + MMF.icons.chevron + '</button>'
        : '<span class="mmf-toggle-spacer"></span>';
      var delimLabel = !seg.delimiter
        ? 'delimitado'
        : seg.delimiter === '\n'
          ? 'líneas'
          : 'sep. "' + MMF.escapeHtml(seg.delimiter) + '"';

      var headerLine = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        toggleHtml +
        '<span class="mmf-inline-badge badge-fmt-kv-list">Clave=Valor</span>' +
        ' <span class="tok-punct">· ' + pairs.length + ' campos (' + delimLabel + ')</span>' +
        (hasPairs ? '<span class="mmf-summary"> (' + pairs.length + ' pares colapsados)</span>' : '')
      );

      var bodyHtml = hasPairs ? renderKvPairs(pairs, depth + 1) : '';
      return (
        '<div class="' + cls + '" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        headerLine +
        (hasPairs ? '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' + bodyHtml + '</div>' : '') +
        '</div>'
      );
    }

    function csvDelimLabel(delim) {
      if (delim === 'fixed') return 'Ancho fijo';
      if (delim === '\t') return 'Tab';
      if (delim === ';') return 'sep. ";"';
      if (delim === '|') return 'sep. "|"';
      return 'sep. ","';
    }

    function csvBadgeLabel(csvObj) {
      if (csvObj.delimiter === 'fixed') return 'Ancho fijo';
      if (csvObj.delimiter === '\t') return 'TSV';
      return 'CSV';
    }

    function resolveCsvObject(csvObj) {
      if (!csvObj) return csvObj;
      var ov = _csvOverrides[csvObj.id];
      var defDelim = _options.csvDefaultDelimiter && _options.csvDefaultDelimiter !== 'auto' ? _options.csvDefaultDelimiter : '';
      var defHeader = _options.csvDefaultHeader === 'yes' ? true : (_options.csvDefaultHeader === 'no' ? false : undefined);
      var effDelim = (ov && ov.delimiter && ov.delimiter !== 'auto') ? ov.delimiter : (!ov ? defDelim : '');
      var effHasHeader = (ov && typeof ov.hasHeader === 'boolean') ? ov.hasHeader : (!ov ? defHeader : undefined);
      var effFw = ov && ov.fixedWidths ? ov.fixedWidths : '';
      var srcText = csvObj.rawText || csvObj.decodedText || '';
      if ((ov || effDelim || typeof effHasHeader === 'boolean') && srcText && MMF.decoders && MMF.decoders.tryParseCsv) {
        var cacheKey = (effDelim || 'auto') + '|' + String(effHasHeader) + '|' + effFw;
        var cached = _csvResolvedCache[csvObj.id];
        if (cached && cached.key === cacheKey && cached.obj) {
          return cached.obj;
        }
        var parseOpts = { forceParse: true };
        if (effDelim) parseOpts.delimiter = effDelim;
        if (typeof effHasHeader === 'boolean') parseOpts.forceHeader = effHasHeader;
        if (effFw) parseOpts.fixedWidths = effFw;
        var reparsed = MMF.decoders.tryParseCsv(srcText, parseOpts);
        if (reparsed) {
          reparsed.id = csvObj.id;
          reparsed.type = csvObj.type;
          reparsed.parentId = csvObj.parentId;
          reparsed.hybridPath = csvObj.hybridPath;
          reparsed.rawText = srcText;
          reparsed.audit = MMF.decoders.analyzeCsvQuality ? MMF.decoders.analyzeCsvQuality(reparsed) : null;
          _csvResolvedCache[csvObj.id] = { key: cacheKey, obj: reparsed };
          return reparsed;
        }
      }
      if (!csvObj.audit && MMF.decoders && MMF.decoders.analyzeCsvQuality) {
        csvObj.audit = MMF.decoders.analyzeCsvQuality(csvObj);
      }
      return csvObj;
    }

    function formatCsvColStatTooltip(stat, colIdx) {
      if (!stat) return 'Columna ' + (colIdx + 1);
      var parts = ['Col ' + (colIdx + 1) + ': ' + stat.name, stat.type, stat.unique + ' únicos'];
      if (stat.empty > 0) parts.push(stat.empty + ' vacíos');
      if (stat.type === 'number' && stat.sum !== undefined) {
        parts.push('Σ ' + stat.sum, 'Ø ' + stat.avg, '[' + stat.min + ' .. ' + stat.max + ']');
      }
      return parts.join(' · ');
    }

    function renderCsvControlsHtml(csvObj, isEmbedded) {
      var id = csvObj.id;
      var isTable = isCsvTable(id);
      var isCompact = isCsvCompact(id);
      var ov = _csvOverrides[id] || {};
      var selDelim = ov.delimiter || (csvObj.delimiter === 'fixed' ? 'fixed' : 'auto');
      var audit = csvObj.audit || { totalWarnings: 0 };
      var warnCnt = audit.totalWarnings || 0;
      var isAuditOpen = _csvAuditOpenIds.has(id);
      var fwVal = ov.fixedWidths || (csvObj.fixedWidths ? csvObj.fixedWidths.join(',') : '');

      var delimOpts = [
        ['auto', 'Auto'],
        [',', ','],
        [';', ';'],
        ['|', '|'],
        ['\t', 'Tab'],
        ['fixed', 'Ancho fijo']
      ];
      var curDelimLabel = 'Auto';
      var delimItemsHtml = delimOpts.map(function (pair) {
        var active = selDelim === pair[0];
        if (active) curDelimLabel = pair[1];
        return (
          '<button type="button" class="dropdown-item mmf-cselect-item js-csv-delim-opt' + (active ? ' is-selected' : '') + '" data-csv-id="' + id + '" data-delim="' + MMF.escapeHtml(pair[0]) + '" role="option" aria-selected="' + (active ? 'true' : 'false') + '">' +
          '<span class="mmf-cselect-item-text">' + pair[1] + '</span>' +
          (active ? '<span class="mmf-cselect-check" aria-hidden="true">✓</span>' : '') +
          '</button>'
        );
      }).join('');

      var delimSelect =
        '<span class="dropdown-wrap mmf-csv-menu-wrap">' +
        '<button type="button" class="mmf-mini-btn mmf-csv-menu-btn js-csv-delim-toggle" data-csv-id="' + id + '" aria-haspopup="menu" aria-expanded="false" title="Delimitador, cabecera y formato">Ajustes' + (selDelim !== 'auto' ? ' · ' + MMF.escapeHtml(curDelimLabel) : '') + ' <span class="dropdown-caret">▾</span></button>' +
        '<div class="dropdown-menu dropdown-menu-right dropdown-menu-compact mmf-cselect-menu mmf-csv-delim-menu" role="menu">' +
        '<div class="dropdown-group-title">Delimitador</div>' +
        delimItemsHtml +
        '<div class="dropdown-sep"></div>' +
        '<button type="button" class="dropdown-item mmf-cselect-item js-csv-toggle-header' + (csvObj.hasHeader ? ' is-selected' : '') + '" data-csv-id="' + id + '" role="menuitemcheckbox" aria-checked="' + (csvObj.hasHeader ? 'true' : 'false') + '">' +
        '<span class="mmf-cselect-item-text">1.ª fila es cabecera</span>' +
        (csvObj.hasHeader ? '<span class="mmf-cselect-check" aria-hidden="true">✓</span>' : '') +
        '</button>' +
        (!isTable
          ? '<button type="button" class="dropdown-item mmf-cselect-item js-toggle-csv-align' + (!isCompact ? ' is-selected' : '') + '" data-csv-id="' + id + '" role="menuitemcheckbox" aria-checked="' + (!isCompact ? 'true' : 'false') + '">' +
            '<span class="mmf-cselect-item-text">Alinear columnas</span>' +
            (!isCompact ? '<span class="mmf-cselect-check" aria-hidden="true">✓</span>' : '') +
            '</button>'
          : '') +
        '</div>' +
        '</span>';

      var fwInput = selDelim === 'fixed' || csvObj.delimiter === 'fixed'
        ? '<input type="text" class="mmf-mini-input js-csv-fixed-widths" data-csv-id="' + id + '" value="' + MMF.escapeHtml(fwVal) + '" placeholder="8,12,20" title="Anchos de columna separados por coma (Enter para aplicar)">'
        : '';

      var exportMenu =
        '<span class="dropdown-wrap mmf-csv-menu-wrap mmf-csv-export-wrap">' +
        '<button type="button" class="mmf-mini-btn mmf-csv-menu-btn js-csv-export-toggle" data-csv-id="' + id + '" aria-haspopup="true" aria-expanded="false" title="Copiar o convertir tabla">Copiar <span class="dropdown-caret">▾</span></button>' +
        '<div class="dropdown-menu dropdown-menu-right dropdown-menu-compact mmf-csv-export-menu" role="menu">' +
        '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="formatted" role="menuitem"><span class="dropdown-item-title">Copiar formateado</span></button>' +
        '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="excel" role="menuitem"><span class="dropdown-item-title">Copiar para Excel (Tab)</span></button>' +
        (csvObj.delimiter !== ';' ? '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="semi" role="menuitem"><span class="dropdown-item-title">Convertir a ;</span></button>' : '') +
        (csvObj.delimiter !== ',' ? '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="comma" role="menuitem"><span class="dropdown-item-title">Convertir a ,</span></button>' : '') +
        '<div class="dropdown-sep"></div>' +
        '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="sql" role="menuitem"><span class="dropdown-item-title">Copiar SQL INSERT</span></button>' +
        '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="md" role="menuitem"><span class="dropdown-item-title">Copiar tabla Markdown</span></button>' +
        '<button type="button" class="dropdown-item js-csv-export" data-csv-id="' + id + '" data-fmt="json" role="menuitem"><span class="dropdown-item-title">Copiar JSON</span></button>' +
        '</div>' +
        '</span>';

      return (
        '<span class="mmf-csv-hdr-actions">' +
        '<span class="mmf-csv-view-switch" role="group" aria-label="Vista CSV">' +
        '<button type="button" class="mmf-csv-view-btn js-csv-view-mode' + (!isTable ? ' is-active' : '') + '" data-csv-id="' + id + '" data-mode="text">Texto</button>' +
        '<button type="button" class="mmf-csv-view-btn js-csv-view-mode' + (isTable ? ' is-active' : '') + '" data-csv-id="' + id + '" data-mode="table">Tabla</button>' +
        '</span>' +
        (!isEmbedded || warnCnt > 0
          ? '<button type="button" class="mmf-mini-btn js-csv-toggle-audit' + (warnCnt > 0 ? ' is-warn' : '') + (isAuditOpen ? ' is-active' : '') + '" data-csv-id="' + id + '" title="Ver auditoría de calidad y estadísticas por columna">' +
            (warnCnt > 0 ? '⚠ ' + warnCnt + (warnCnt === 1 ? ' aviso' : ' avisos') : 'Stats') +
            '</button>'
          : '') +
        exportMenu +
        delimSelect +
        fwInput +
        '</span>'
      );
    }

    function renderCsvAuditPanel(csvObj) {
      if (!_csvAuditOpenIds.has(csvObj.id)) return '';
      var audit = csvObj.audit;
      if (!audit) return '';
      var issuesHtml = [];
      if (audit.raggedRows && audit.raggedRows.length > 0) {
        var rBtns = audit.raggedRows.slice(0, 6).map(function (rr) {
          return '<button type="button" class="mmf-mini-btn is-warn js-csv-jump-row" data-csv-id="' + csvObj.id + '" data-row-id="' + rr.rowId + '">Fila ' + rr.rowIndex + ' (' + rr.actual + '/' + rr.expected + ' cols)</button>';
        }).join(' ');
        issuesHtml.push('<div class="mmf-csv-issue"><strong>Filas descuadradas (' + audit.raggedRows.length + '):</strong> ' + rBtns + '</div>');
      }
      if (audit.trimIssues && audit.trimIssues.count > 0) {
        issuesHtml.push('<div class="mmf-csv-issue"><strong>Espacios sobrantes:</strong> ' + audit.trimIssues.count + ' celda' + (audit.trimIssues.count === 1 ? '' : 's') + ' (ej. filas ' + audit.trimIssues.sampleRows.join(', ') + ')</div>');
      }
      if (audit.emptyRows > 0) {
        issuesHtml.push('<div class="mmf-csv-issue"><strong>Filas vacías:</strong> ' + audit.emptyRows + '</div>');
      }
      if (audit.duplicateKeys && audit.duplicateKeys.count > 0) {
        issuesHtml.push('<div class="mmf-csv-issue"><strong>Duplicados en "' + MMF.escapeHtml(audit.duplicateKeys.colName) + '":</strong> ' + MMF.escapeHtml(audit.duplicateKeys.samples.join(', ')) + '</div>');
      }

      function humanTypeLabel(t) {
        if (t === 'number') return 'Número';
        if (t === 'date') return 'Fecha';
        if (t === 'boolean') return 'Booleano';
        if (t === 'mixed') return 'Mixto';
        if (t === 'empty') return 'Vacío';
        return 'Texto';
      }

      var hasNumericCol = (audit.colStats || []).some(function (st) {
        return st.type === 'number' && st.sum !== undefined;
      });
      var statRows = (audit.colStats || []).map(function (st, idx) {
        var minMaxCell = hasNumericCol
          ? (st.type === 'number' && st.min !== undefined ? '<td class="is-num">' + MMF.escapeHtml(String(st.min)) + ' / ' + MMF.escapeHtml(String(st.max)) + '</td>' : '<td class="td-null">—</td>')
          : '';
        var sumAvgCell = hasNumericCol
          ? (st.type === 'number' && st.sum !== undefined ? '<td class="is-num">' + MMF.escapeHtml(String(st.sum)) + ' / ' + MMF.escapeHtml(String(st.avg)) + '</td>' : '<td class="td-null">—</td>')
          : '';
        return (
          '<tr title="' + MMF.escapeHtml(formatCsvColStatTooltip(st, idx)) + '">' +
          '<td><span class="mmf-csv-stat-dot tok-csv-c' + (idx % 6) + '">●</span> <strong>' + MMF.escapeHtml(st.name) + '</strong></td>' +
          '<td>' + humanTypeLabel(st.type) + '</td>' +
          '<td class="is-num">' + st.unique + '</td>' +
          '<td class="is-num">' + (st.empty > 0 ? '<span class="mmf-csv-stat-warn">' + st.empty + '</span>' : '0') + '</td>' +
          minMaxCell +
          sumAvgCell +
          '</tr>'
        );
      }).join('');

      var statsTable = statRows
        ? '<div class="mmf-csv-stats-table-wrap"><table class="mmf-csv-stats-table">' +
          '<thead><tr><th>Columna</th><th>Tipo</th><th class="is-num">Únicos</th><th class="is-num">Vacíos</th>' +
          (hasNumericCol ? '<th class="is-num">Mín / Máx</th><th class="is-num">Suma / Media</th>' : '') +
          '</tr></thead><tbody>' + statRows + '</tbody></table></div>'
        : '';

      return (
        '<div class="mmf-csv-audit-panel" data-csv-id="' + csvObj.id + '">' +
        (issuesHtml.length > 0 ? '<div class="mmf-csv-audit-issues">' + issuesHtml.join('') + '</div>' : '<div class="mmf-csv-audit-ok">Sin incidencias de integridad detectadas</div>') +
        statsTable +
        '</div>'
      );
    }

    function getFilteredSortedCsvRows(csvObj) {
      var id = csvObj.id;
      var headers = csvObj.headers || [];
      var rows = csvObj.rows || [];
      var filterVal = _csvTableFilter[id] || '';
      var sortState = _csvTableSort[id] || null;
      var colFilter = parseCsvFilterExpr(filterVal, headers);

      var matching = [];
      for (var ri = 0; ri < rows.length; ri++) {
        var row = rows[ri];
        var rCells = row.cells || [];
        var hit = true;
        if (colFilter) {
          var rowVals = new Array(headers.length);
          for (var ci = 0; ci < headers.length; ci++) {
            var ac = rCells[ci];
            rowVals[ci] = ac ? String(ac.value || '') : '';
          }
          hit = MMF.tableUtils.matchesRow(colFilter, rowVals);
        }
        if (hit) matching.push(row);
      }

      if (sortState && typeof sortState.colIdx === 'number') {
        var sCol = sortState.colIdx;
        var dir = sortState.asc ? 1 : -1;
        matching.sort(function (a, b) {
          var av = a.cells && a.cells[sCol] ? String(a.cells[sCol].value || '') : '';
          var bv = b.cells && b.cells[sCol] ? String(b.cells[sCol].value || '') : '';
          var an = parseFloat(av.replace(',', '.'));
          var bn = parseFloat(bv.replace(',', '.'));
          if (!isNaN(an) && !isNaN(bn) && /^-?\d+(?:[.,]\d+)?$/.test(av.trim()) && /^-?\d+(?:[.,]\d+)?$/.test(bv.trim())) {
            return (an - bn) * dir;
          }
          return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * dir;
        });
      }

      return { matchingRows: matching, totalRows: rows.length };
    }

    function buildCsvTableBodyHtml(csvObj, visibleColIdxs, matchingRows) {
      var id = csvObj.id;
      var headers = csvObj.headers || [];
      var activeCol = _csvActiveCol[id];
      var pinnedCol = typeof _csvPinnedCol[id] === 'number' ? _csvPinnedCol[id] : -1;
      var limit = _csvTableLimits[id] || CSV_TABLE_RENDER_STEP;
      var rowsSlice = matchingRows.length > limit ? matchingRows.slice(0, limit) : matchingRows;
      var trs = rowsSlice.map(function (row) {
        var rCells = row.cells || [];
        var tds = visibleColIdxs.map(function (idx) {
          var cell = rCells[idx];
          var val = cell ? String(cell.value || '') : '';
          var cls = ['mmf-csv-grid-cell', 'js-csv-grid-cell'];
          if (activeCol === idx) cls.push('is-col-active');
          if (pinnedCol === idx) cls.push('is-col-pinned');
          if (cell && cell.hasTrimDiff) cls.push('has-trim-warn');
          var isNullText = val === 'Null' || val === 'NULL' || val === 'null';
          var isNumVal = val !== '' && !isNullText && /^-?\d+(?:[.,]\d+)?$/.test(val.trim());
          if (isNumVal) cls.push('is-num');
          var isLong = val.length > 60 || val.indexOf('\n') !== -1;
          if (isLong) cls.push('is-long-cell');
          var cellTitle = (cell && cell.hasTrimDiff ? 'Espacios sobrantes · ' : '') + 'Doble clic: copiar · Clic derecho: fila / filtrar';
          var cellInner = val === ''
            ? '<span class="td-null">vacío</span>'
            : (isNullText ? '<span class="td-null">' + MMF.escapeHtml(val) + '</span>' : MMF.escapeHtml(val));
          var expandBtn = isLong
            ? '<button type="button" class="mmf-cell-expand-btn js-cell-expand" title="Ver contenido completo" aria-label="Ver contenido completo">⤢</button>'
            : '';
          var cellNodeAttr = cell && cell.id ? ' data-node-id="' + cell.id + '"' : '';
          return (
            '<td class="' + cls.join(' ') + '"' + cellNodeAttr + ' data-csv-id="' + id + '" data-col-idx="' + idx + '" data-col-name="' + MMF.escapeHtml(headers[idx]) + '" data-copy-val="' + MMF.escapeHtml(val) + '" title="' + MMF.escapeHtml(cellTitle) + '">' +
            cellInner +
            expandBtn +
            '</td>'
          );
        }).join('');
        var ragCls = row.colMismatch ? ' is-ragged-row' : '';
        var ragTip = row.colMismatch ? ' title="Descuadrada: ' + row.colMismatch.actual + ' cols (esperadas ' + row.colMismatch.expected + ')"' : '';
        return (
          '<tr class="js-csv-data-row' + ragCls + '" data-node-id="' + row.id + '" data-row-id="' + row.id + '" data-row-idx="' + (row.rowIndex - 1) + '"' + ragTip + '>' +
          '<td class="mmf-csv-grid-rn">' + row.rowIndex + (row.colMismatch ? '!' : '') + '</td>' +
          tds +
          '</tr>'
        );
      }).join('');
      var emptyRowHtml =
        '<tr class="js-csv-empty-row"' + (matchingRows.length === 0 && (csvObj.rows || []).length > 0 ? '' : ' hidden') + '>' +
        '<td colspan="' + (visibleColIdxs.length + 1) + '" style="text-align:center;padding:16px;color:var(--text-muted);font-family:var(--font-ui);">' +
        'Sin filas que coincidan · <button type="button" class="btn btn-xs js-csv-tbl-clear" data-csv-id="' + id + '">Limpiar filtro</button>' +
        '</td></tr>';
      return trs + emptyRowHtml;
    }

    function buildCsvLoadMoreHtml(id, matchingCount) {
      var limit = _csvTableLimits[id] || CSV_TABLE_RENDER_STEP;
      var remaining = matchingCount - limit;
      if (remaining <= 0) return '';
      var nextChunk = Math.min(CSV_TABLE_RENDER_STEP, remaining);
      return (
        '<div class="mmf-load-more-bar js-csv-load-more-bar">' +
        '<button type="button" class="mmf-load-more-btn js-csv-load-more" data-csv-id="' + id + '">Mostrar ' + nextChunk + ' más (quedan ' + remaining + ')</button>' +
        (remaining > CSV_TABLE_RENDER_STEP
          ? '<button type="button" class="mmf-load-more-link js-csv-load-all" data-csv-id="' + id + '">Mostrar todas</button>'
          : '') +
        '</div>'
      );
    }

    function getVisibleCsvColIdxs(csvObj) {
      var headers = csvObj.headers || [];
      var hiddenMap = _csvHiddenCols[csvObj.id] || {};
      var visibleColIdxs = [];
      for (var hc = 0; hc < headers.length; hc++) {
        if (!hiddenMap[hc]) visibleColIdxs.push(hc);
      }
      if (visibleColIdxs.length === 0 && headers.length > 0) visibleColIdxs = [0];
      var pinned = typeof _csvPinnedCol[csvObj.id] === 'number' ? _csvPinnedCol[csvObj.id] : -1;
      var pPos = visibleColIdxs.indexOf(pinned);
      if (pPos > 0) {
        visibleColIdxs.splice(pPos, 1);
        visibleColIdxs.unshift(pinned);
      }
      return visibleColIdxs;
    }

    function renderCsvInlineTable(csvObj) {
      var id = csvObj.id;
      var headers = csvObj.headers || [];
      var audit = csvObj.audit || { colStats: [] };
      var filterVal = _csvTableFilter[id] || '';
      var sortState = _csvTableSort[id] || null;
      var activeCol = _csvActiveCol[id];
      var pinnedCol = typeof _csvPinnedCol[id] === 'number' ? _csvPinnedCol[id] : -1;
      var visibleColIdxs = getVisibleCsvColIdxs(csvObj);
      var hiddenColCount = Math.max(0, headers.length - visibleColIdxs.length);
      var fsRes = getFilteredSortedCsvRows(csvObj);
      var visibleCount = fsRes.matchingRows.length;

      var ths = visibleColIdxs.map(function (idx) {
        var h = headers[idx];
        var arrow = sortState && sortState.colIdx === idx ? (sortState.asc ? ' ▲' : ' ▼') : '';
        var stat = audit.colStats && audit.colStats[idx];
        var activeCls = activeCol === idx ? ' is-col-active' : '';
        var pinCls = pinnedCol === idx ? ' is-col-pinned' : '';
        var pinMark = pinnedCol === idx ? '<span class="th-pin-dot" title="Columna fijada">📌</span>' : '';
        return (
          '<th class="js-csv-tbl-sort tok-csv-c' + (idx % 6) + activeCls + pinCls + '" data-csv-id="' + id + '" data-col-idx="' + idx + '" data-col-name="' + MMF.escapeHtml(h) + '" title="' + MMF.escapeHtml(formatCsvColStatTooltip(stat, idx) + ' · Clic derecho: opciones') + '">' +
          '<span class="th-inner">' +
          pinMark +
          '<span class="th-label">' + MMF.escapeHtml(h) + arrow + '</span>' +
          '<button type="button" class="th-copy-col js-csv-copy-col" data-csv-id="' + id + '" data-col-idx="' + idx + '" title="Copiar columna">' + MMF.icons.copy + '</button>' +
          '</span>' +
          '<span class="mmf-col-resizer" title="Arrastra para redimensionar · Doble clic para auto-ajustar"></span>' +
          '</th>'
        );
      }).join('');

      var tbodyInner = buildCsvTableBodyHtml(csvObj, visibleColIdxs, fsRes.matchingRows);
      var colsBtnLabel = hiddenColCount > 0 ? 'Columnas (' + visibleColIdxs.length + '/' + headers.length + ')' : 'Columnas';
      var colsBtn = headers.length > 1
        ? '<button type="button" class="btn btn-xs js-table-cols-btn js-csv-cols-btn' + (hiddenColCount > 0 || pinnedCol >= 0 ? ' is-active' : '') + '" data-csv-id="' + id + '" title="Mostrar, ocultar o fijar columnas">' + colsBtnLabel + ' ▾</button>'
        : '';

      return (
        '<div class="mmf-csv-table-wrap" data-csv-id="' + id + '">' +
        '<div class="mmf-csv-table-bar">' +
        '<div class="search-box mmf-csv-tbl-search">' +
        '<span class="search-box-icon" aria-hidden="true">' + MMF.icons.search + '</span>' +
        '<input type="text" class="search-box-input js-csv-tbl-filter" data-csv-id="' + id + '" placeholder="Filtrar (col:val, >10, !=OK)..." value="' + MMF.escapeHtml(filterVal) + '">' +
        '<button type="button" class="search-icon-btn js-csv-tbl-clear" data-csv-id="' + id + '" title="Limpiar filtro" aria-label="Limpiar filtro"' + (filterVal ? '' : ' hidden') + '>' + MMF.icons.close + '</button>' +
        '</div>' +
        colsBtn +
        '<span class="mmf-csv-tbl-count" data-total-rows="' + fsRes.totalRows + '"' + (filterVal.trim() ? '' : ' hidden') + '>' + visibleCount + ' / ' + fsRes.totalRows + ' filas</span>' +
        '</div>' +
        '<div class="mmf-csv-grid-scroll">' +
        '<table class="mmf-csv-grid">' +
        '<thead><tr><th class="mmf-csv-grid-rn">#</th>' + ths + '</tr></thead>' +
        '<tbody>' + tbodyInner + '</tbody>' +
        '</table>' +
        buildCsvLoadMoreHtml(id, visibleCount) +
        '</div>' +
        '</div>'
      );
    }

    function parseCsvFilterExpr(rawQuery, headers) {
      return MMF.tableUtils.parseFilterExpr(rawQuery, headers);
    }

    function findCsvNodeById(csvId) {
      if (!csvId || !_traceAst || !_traceAst.nodeMap) return null;
      return _traceAst.nodeMap[csvId] || null;
    }

    function getCsvRowObj(csvId, rowId) {
      var node = findCsvNodeById(csvId);
      if (!node) return null;
      var csv = resolveCsvObject(node);
      var headers = csv.headers || [];
      var rows = csv.rows || [];
      var found = null;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === String(rowId)) { found = rows[i]; break; }
      }
      if (!found) return null;
      return { headers: headers, row: found };
    }

    function extractRowCellValues(headers, row) {
      var cells = row.cells || [];
      var vals = [];
      for (var i = 0; i < headers.length; i++) {
        vals.push(cells[i] ? String(cells[i].value || '') : '');
      }
      return vals;
    }

    function rowToJsonString(headers, row) {
      return MMF.tableUtils.rowToJson(headers, extractRowCellValues(headers, row));
    }

    function rowToKvString(headers, row) {
      return MMF.tableUtils.rowToKv(headers, extractRowCellValues(headers, row));
    }

    function rowToSqlInsert(headers, row) {
      return MMF.tableUtils.rowToSqlInsert(headers, extractRowCellValues(headers, row), 'tabla');
    }

    function openCsvCtxMenu(ev, items) {
      MMF.tableUtils.showContextMenu(ev, items);
    }

    function renderCsvBlockSegment(rawSeg, depth) {
      var seg = resolveCsvObject(rawSeg);
      var rows = seg.rows || [];
      var hasBody = rows.length > 0 || !!seg.headerRow;
      var cls = 'mmf-segment mmf-seg-csv mmf-node' + (hasBody ? ' is-collapsible' : '');
      var toggleHtml = hasBody
        ? '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque CSV">' + MMF.icons.chevron + '</button>'
        : '<span class="mmf-toggle-spacer"></span>';
      var isCompact = isCsvCompact(seg.id);
      var isTable = isCsvTable(seg.id);
      var colCount = (seg.headers && seg.headers.length) || 0;

      var headerLine = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        toggleHtml +
        '<span class="mmf-inline-badge badge-fmt-csv">' + csvBadgeLabel(seg) + '</span>' +
        ' <span class="tok-punct">· ' + rows.length + '×' + colCount + (seg.delimiter === 'fixed' ? '' : ' · ' + csvDelimLabel(seg.delimiter)) + '</span>' +
        renderCsvControlsHtml(seg, false) +
        (hasBody ? '<span class="mmf-summary"> (' + rows.length + ' filas colapsadas)</span>' : '')
      );

      var auditHtml = hasBody ? renderCsvAuditPanel(seg) : '';
      var bodyHtml = !hasBody
        ? ''
        : (isTable ? renderCsvInlineTable(seg) : renderCsvRows(seg, depth + 1, isCompact));
      return (
        '<div class="' + cls + '" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        headerLine +
        (hasBody ? '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' + auditHtml + bodyHtml + '</div>' : '') +
        '</div>'
      );
    }

    function renderCsvRows(rawCsvObj, depth, isCompact) {
      var csvObj = resolveCsvObject(rawCsvObj);
      var delim = csvObj.delimiter || ',';
      var isFixed = delim === 'fixed';
      var allRows = [];
      if (csvObj.headerRow) allRows.push(csvObj.headerRow);
      var dataRows = csvObj.rows || [];
      for (var r = 0; r < dataRows.length; r++) allRows.push(dataRows[r]);
      if (allRows.length === 0) return '';

      var audit = csvObj.audit || { colStats: [] };
      var activeCol = _csvActiveCol[csvObj.id];
      var colCount = (csvObj.headers && csvObj.headers.length) || (allRows[0].cells ? allRows[0].cells.length : 0);
      var widths = [];
      var dispGrid = new Array(allRows.length);
      for (var c = 0; c < colCount; c++) widths.push(0);
      for (var r2 = 0; r2 < allRows.length; r2++) {
        var cells2 = allRows[r2].cells || [];
        var dispRow = new Array(cells2.length);
        for (var c2 = 0; c2 < cells2.length; c2++) {
          var tokStr = isFixed ? String(cells2[c2].value || '') : MMF.csvEscape(cells2[c2].value, delim);
          dispRow[c2] = tokStr;
          if (!isCompact && tokStr.length > widths[c2]) {
            widths[c2] = Math.min(40, tokStr.length);
          }
        }
        dispGrid[r2] = dispRow;
      }

      var delimVisual = isFixed ? '│' : (delim === '\t' ? ' ⇥ ' : delim);
      return allRows
        .map(function (row, rIdx) {
          var cells = row.cells || [];
          var rowTokens = dispGrid[rIdx];
          var cellsHtml = cells
            .map(function (cell, idx) {
              var disp = rowTokens[idx];
              var colorCls = 'tok-csv-c' + (idx % 6);
              var stat = audit.colStats && audit.colStats[idx];
              var titleTxt = cell.isHeader
                ? formatCsvColStatTooltip(stat, idx)
                : (cell.header + ': ' + cell.value + (cell.hasTrimDiff ? ' [espacios sobrantes]' : ''));
              var extraCls = '';
              if (activeCol === idx) extraCls += ' is-col-active';
              if (cell.hasTrimDiff) extraCls += ' has-trim-warn';
              var span =
                '<span class="mmf-csv-cell mmf-selectable ' + colorCls + extraCls + '" data-node-id="' + cell.id + '" data-csv-id="' + csvObj.id + '" data-col-idx="' + idx + '" title="' + MMF.escapeHtml(titleTxt) + '">' +
                MMF.escapeHtml(disp) +
                '</span>';
              if (idx < cells.length - 1) {
                if (!isCompact) {
                  var padCount = Math.max(0, widths[idx] - disp.length) + (isFixed ? 1 : 0);
                  if (isFixed) {
                    span += '<span class="tok-csv-pad">' + new Array(padCount + 1).join(' ') + '</span>';
                    span += '<span class="tok-csv-delim">' + delimVisual + '</span>';
                  } else {
                    span += '<span class="tok-csv-delim">' + MMF.escapeHtml(delimVisual) + '</span>';
                    span += '<span class="tok-csv-pad">' + new Array(Math.max(0, widths[idx] - disp.length) + 2).join(' ') + '</span>';
                  }
                } else {
                  span += '<span class="tok-csv-delim">' + MMF.escapeHtml(delimVisual) + '</span>';
                }
              }
              return span;
            })
            .join('');

          var ragTag = row.colMismatch
            ? ' <span class="mmf-csv-ragged-tag" title="Columnas detectadas: ' + row.colMismatch.actual + ' (esperadas ' + row.colMismatch.expected + ')">⚠ ' + row.colMismatch.actual + '/' + row.colMismatch.expected + '</span>'
            : '';

          var enhancements = '';
          if (!row.isHeader) {
            for (var ce = 0; ce < cells.length; ce++) {
              if (cells[ce].embedded || cells[ce].base64Candidate) {
                enhancements += renderValueEnhancements(cells[ce], cells[ce].value, depth + 1);
              }
            }
          }

          return (
            '<div class="mmf-node" data-node-id="' + row.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable' + (row.isHeader ? ' mmf-csv-header-line' : '') + (row.colMismatch ? ' is-ragged-row' : ''),
              'data-node-id="' + row.id + '" data-depth="' + depth + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' + cellsHtml + ragTag
            ) +
            enhancements +
            '</div>'
          );
        })
        .join('');
    }

    function renderHttpSegment(seg, depth) {
      var hasHeaders = seg.headers && seg.headers.length > 0;
      var cls = 'mmf-segment mmf-seg-http mmf-node' + (hasHeaders ? ' is-collapsible' : '');
      var toggleHtml = hasHeaders
        ? '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque HTTP">' + MMF.icons.chevron + '</button>'
        : '<span class="mmf-toggle-spacer"></span>';

      var statusBadge = '';
      var mHttp = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(seg.startLine || '');
      if (mHttp) {
        var code = parseInt(mHttp[1], 10);
        var bCls = code >= 500 ? 'badge-err' : code >= 400 ? 'badge-warn' : 'badge-ok';
        statusBadge = ' <span class="mmf-inline-badge ' + bCls + '">' + code + '</span>';
      }

      var headerRows = (seg.headers || [])
        .map(function (h) {
          var embHtml = renderValueEnhancements(h, h.value, depth + 1);
          var line = makeLine(
            'mmf-selectable',
            'data-node-id="' + h.id + '" data-depth="' + (depth + 1) + '"',
            depth + 1,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="mmf-hdr-name">' + MMF.escapeHtml(h.name) + '</span>' +
            '<span class="tok-punct">: </span>' +
            '<span class="mmf-hdr-val">' + MMF.escapeHtml(h.value) + '</span>'
          );
          return line + embHtml;
        })
        .join('');

      var startLineHtml = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        toggleHtml +
        '<span class="tok-http-start">' + MMF.escapeHtml(seg.startLine) + '</span>' +
        statusBadge +
        (hasHeaders ? '<span class="mmf-summary"> (' + seg.headers.length + ' cabeceras)</span>' : '')
      );

      return (
        '<div class="' + cls + '" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        startLineHtml +
        (hasHeaders ? '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' + headerRows + '</div>' : '') +
        '</div>'
      );
    }

    function extractNestedKvMapsFromLine(rawLine, segId, depth) {
      if (!MMF.extractNestedKvMapsFromText) return '';
      var found = MMF.extractNestedKvMapsFromText(rawLine);
      var htmlOut = '';
      for (var i = 0; i < found.length; i++) {
        var rendered = renderParsedNestedKvMap({ id: segId + '_m' + i }, found[i].parsed, depth + 1);
        if (rendered) {
          htmlOut +=
            '<div class="mmf-kv-embed" data-node-id="' + segId + '_m' + i + '">' +
            '<div class="mmf-kv-ref-row"><span class="mmf-kv-ref">' + MMF.escapeHtml(found[i].key) + ' →</span></div>' +
            rendered +
            '</div>';
        }
      }
      return htmlOut;
    }

    function renderLogLine(seg, depth) {
      var highlighted = highlightLogLineText(seg);
      var kvEnhancements = '';
      var renderedMapFromKv = false;
      if (seg.kvPairs) {
        for (var i = 0; i < seg.kvPairs.length; i++) {
          var kv = seg.kvPairs[i];
          if (kv.embedded || kv.base64Candidate) {
            kvEnhancements +=
              '<div class="mmf-kv-embed" data-node-id="' + kv.id + '">' +
              '<div class="mmf-kv-ref-row"><span class="mmf-kv-ref">' + MMF.escapeHtml(kv.key) + ' →</span></div>' +
              renderValueEnhancements(kv, kv.value, depth + 1) +
              '</div>';
          } else {
            var nmHtml = tryRenderNestedKvMap(kv, kv.value, depth + 1);
            if (nmHtml) {
              renderedMapFromKv = true;
              kvEnhancements +=
                '<div class="mmf-kv-embed" data-node-id="' + kv.id + '">' +
                '<div class="mmf-kv-ref-row"><span class="mmf-kv-ref">' + MMF.escapeHtml(kv.key) + ' →</span></div>' +
                nmHtml +
                '</div>';
            }
          }
        }
      }
      if (!renderedMapFromKv && seg.text) {
        kvEnhancements += extractNestedKvMapsFromLine(seg.text, seg.id, depth);
      }
      return (
        '<div class="mmf-segment mmf-seg-log" data-node-id="' + seg.id + '">' +
        makeLine(
          'mmf-selectable',
          'data-node-id="' + seg.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' + highlighted
        ) +
        kvEnhancements +
        '</div>'
      );
    }

    function highlightSqlLineHtml(line, state) {
      var kwMap = (MMF.formatter && MMF.formatter.SQL_UPPER_KW) || {};
      var fnMap = (MMF.formatter && MMF.formatter.SQL_FUNC_KW) || {};
      var s = String(line || '');
      var st = state || { inBlockComment: false, qCursor: 0, paramsByIndex: {}, paramsList: [] };
      var out = [];
      var i = 0;
      var n = s.length;

      function paramTitle(p) {
        if (!p) return '';
        return ' title="' + MMF.escapeHtml('?' + p.index + ' [' + p.sqlType + '] = ' + p.value) + '"';
      }

      if (MMF.formatter && typeof MMF.formatter.tokenizeSql === 'function') {
        var lexTokens = MMF.formatter.tokenizeSql(s, st);
        for (var ti = 0; ti < lexTokens.length; ti++) {
          var tok = lexTokens[ti];
          var txt = tok.text;
          var esc = MMF.escapeHtml(txt);
          if (tok.kind === 'line-comment' || tok.kind === 'block-comment') {
            out.push('<span class="tok-sql-comment">' + esc + '</span>');
          } else if (tok.kind === 'str') {
            out.push('<span class="tok-sql-str">' + esc + '</span>');
          } else if (tok.kind === 'ident') {
            out.push('<span class="tok-sql-ident">' + esc + '</span>');
          } else if (tok.kind === 'num') {
            out.push('<span class="tok-sql-num">' + esc + '</span>');
          } else if (tok.kind === 'param') {
            var pInfo = null;
            if (txt === '?') {
              st.qCursor += 1;
              pInfo = st.paramsByIndex[st.qCursor] || st.paramsList[st.qCursor - 1];
            } else if (txt.charAt(0) === '$' && txt.length > 1 && /[0-9]/.test(txt.charAt(1))) {
              var dIdx = parseInt(txt.slice(1), 10);
              pInfo = st.paramsByIndex[dIdx] || st.paramsList[dIdx - 1];
            } else if (txt.charAt(0) === ':' && txt.length > 1 && /[0-9]/.test(txt.charAt(1))) {
              var nIdx = parseInt(txt.slice(1), 10);
              pInfo = st.paramsByIndex[nIdx] || st.paramsList[nIdx - 1];
            }
            out.push('<span class="tok-sql-param"' + paramTitle(pInfo) + '>' + esc + '</span>');
          } else if (tok.kind === 'word') {
            var upW = txt.toUpperCase();
            var nextIdx = ti + 1;
            while (nextIdx < lexTokens.length && lexTokens[nextIdx].kind === 'ws') nextIdx += 1;
            var followedByParen = nextIdx < lexTokens.length && lexTokens[nextIdx].text === '(';
            if (fnMap[upW] && followedByParen) {
              out.push('<span class="tok-sql-fn">' + esc + '</span>');
            } else if (kwMap[upW]) {
              out.push('<span class="tok-sql-kw">' + esc + '</span>');
            } else if (fnMap[upW]) {
              out.push('<span class="tok-sql-fn">' + esc + '</span>');
            } else {
              out.push(esc);
            }
          } else if (tok.kind === 'op' || (tok.kind === 'punct' && /[(),;*=<>.+\-/%|&^~!]/.test(txt))) {
            out.push('<span class="tok-punct">' + esc + '</span>');
          } else {
            out.push(esc);
          }
        }
        return out.join('');
      }

      return MMF.escapeHtml(s);
    }

    function renderSqlLines(sqlObj, depth) {
      var rawSql = sqlObj.rawSql || sqlObj.decodedText || '';
      var params = sqlObj.params || [];
      var showResolved = params.length > 0 && isSqlResolved(sqlObj.id);
      var formatted = showResolved && MMF.formatter.buildExecutableSql
        ? MMF.formatter.buildExecutableSql(sqlObj, { indent: _options.indent })
        : (MMF.formatter.formatSql ? MMF.formatter.formatSql(rawSql, _options.indent, false) : rawSql);
      var paramsByIndex = {};
      for (var pi = 0; pi < params.length; pi++) {
        if (params[pi].index) paramsByIndex[params[pi].index] = params[pi];
      }
      var hlState = {
        inBlockComment: false,
        qCursor: 0,
        paramsByIndex: paramsByIndex,
        paramsList: params
      };
      var lines = formatted.split('\n');
      var html = lines
        .map(function (ln) {
          return makeLine('', '', depth, '<span class="mmf-toggle-spacer"></span>' + highlightSqlLineHtml(ln, hlState));
        })
        .join('');

      if (params.length > 0) {
        html += '<div class="mmf-sql-params-sep">' + params
          .map(function (p) {
            return makeLine(
              'mmf-selectable',
              'data-node-id="' + p.id + '" data-depth="' + depth + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              '<span class="tok-sql-param">?' + p.index + '</span>' +
              ' <span class="tok-punct">[' + MMF.escapeHtml(p.sqlType) + '] = </span>' +
              '<span class="' + (p.sqlType === 'NULL' ? 'tok-json-null' : 'tok-sql-str') + '">' + MMF.escapeHtml(p.value) + '</span>'
            );
          })
          .join('') + '</div>';
      }
      return html;
    }

    function renderSqlBlockSegment(seg, depth) {
      var tables = seg.tables || [];
      var params = seg.params || [];
      var isResolved = params.length > 0 && isSqlResolved(seg.id);
      var tblSummary = tables.length > 0 ? ' · ' + MMF.escapeHtml(tables.slice(0, 3).join(', ')) : '';
      var parSummary = params.length > 0 ? ' · ' + params.length + (params.length === 1 ? ' param' : ' params') : '';
      var headerLine = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        '<button type="button" class="mmf-toggle" title="Colapsar/Expandir consulta SQL">' + MMF.icons.chevron + '</button>' +
        '<span class="mmf-inline-badge badge-fmt-sql">SQL · ' + MMF.escapeHtml(seg.operation || 'QUERY') + '</span>' +
        '<span class="tok-punct">' + tblSummary + parSummary + '</span>' +
        '<span class="mmf-csv-hdr-actions">' +
        (params.length > 0
          ? '<button type="button" class="mmf-mini-btn js-toggle-sql-params' + (isResolved ? ' is-active' : '') + '" data-sql-id="' + seg.id + '" title="Alternar entre placeholders y valores enlazados">' + (isResolved ? 'Ver ?' : 'Ver valores') + '</button>' +
            '<button type="button" class="mmf-mini-btn js-copy-sql-exec" data-sql-id="' + seg.id + '" title="Copiar SQL con parámetros sustituidos">SQL ejecutable</button>'
          : '') +
        '<button type="button" class="mmf-mini-btn js-copy-block" data-block-id="' + seg.id + '" title="Copiar SQL formateado">Copiar</button>' +
        '<button type="button" class="mmf-mini-btn js-min-block" data-block-id="' + seg.id + '" title="Copiar SQL minificado en una línea">Min</button>' +
        '</span>' +
        '<span class="mmf-summary"> (SQL colapsado)</span>'
      );

      return (
        '<div class="mmf-segment mmf-seg-sql mmf-node is-collapsible" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        headerLine +
        '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
        renderSqlLines(seg, depth + 1) +
        '</div>' +
        '</div>'
      );
    }

    function formatStackFrameHtml(frame) {
      var txt = frame.text || '';
      if (frame.location) {
        var idx = txt.indexOf(frame.location);
        if (idx !== -1) {
          return (
            MMF.escapeHtml(txt.slice(0, idx)) +
            '<span class="mmf-stack-loc">' + MMF.escapeHtml(frame.location) + '</span>' +
            MMF.escapeHtml(txt.slice(idx + frame.location.length))
          );
        }
      }
      return MMF.escapeHtml(txt);
    }

    function renderStackTraceSegment(seg, depth) {
      var onlyApp = _stackOnlyAppIds.has(seg.id);
      var hasFw = (seg.frameworkFrameCount || 0) > 0;
      var cls = 'mmf-segment mmf-seg-stack mmf-node is-collapsible' + (onlyApp ? ' mmf-stack-only-app' : '');

      var headerLine = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        '<button type="button" class="mmf-toggle" title="Colapsar/Expandir Stack Trace">' + MMF.icons.chevron + '</button>' +
        '<span class="mmf-inline-badge badge-fmt-stack">Stack · ' + MMF.escapeHtml(seg.runtime || 'Error') + '</span>' +
        ' <span class="mmf-stack-exc">' + MMF.escapeHtml(MMF.truncate(seg.rootCause || seg.exceptionType || '', 64)) + '</span>' +
        '<span class="mmf-csv-hdr-actions">' +
        (hasFw
          ? '<button type="button" class="mmf-mini-btn js-toggle-stack-fw" data-stack-id="' + seg.id + '" title="Ocultar o mostrar frames de librerías/framework">' +
            (onlyApp ? 'Todos (' + seg.totalFrames + ')' : 'Solo app (' + seg.appFrameCount + ')') +
            '</button>'
          : '') +
        '<button type="button" class="mmf-mini-btn js-copy-block" data-block-id="' + seg.id + '" title="Copiar Stack Trace">Copiar</button>' +
        '</span>' +
        '<span class="mmf-summary"> (' + (seg.totalFrames || 0) + ' frames)</span>'
      );

      var secHtml = (seg.sections || [])
        .map(function (sec) {
          var headCls = sec.isCause ? 'mmf-stack-cause' : 'mmf-stack-exc';
          var headLine = makeLine(
            'mmf-selectable',
            'data-node-id="' + sec.id + '" data-depth="' + (depth + 1) + '"',
            depth + 1,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="' + headCls + '">' + MMF.escapeHtml(sec.headerLine) + '</span>'
          );
          var framesHtml = (sec.frames || [])
            .map(function (fr) {
              var fwLineCls = fr.isFramework ? ' mmf-line-fw' : '';
              var fwSpanCls = fr.isFramework ? 'mmf-stack-frame-fw' : 'mmf-stack-frame-app';
              return makeLine(
                'mmf-selectable' + fwLineCls,
                'data-node-id="' + fr.id + '" data-depth="' + (depth + 2) + '"',
                depth + 2,
                '<span class="mmf-toggle-spacer"></span>' +
                '<span class="' + fwSpanCls + '">' + formatStackFrameHtml(fr) + '</span>'
              );
            })
            .join('');
          return '<div class="mmf-node" data-node-id="' + sec.id + '">' + headLine + framesHtml + '</div>';
        })
        .join('');

      return (
        '<div class="' + cls + '" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        headerLine +
        '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' + secHtml + '</div>' +
        '</div>'
      );
    }

    function highlightLogLineText(seg) {
      var text = seg.text || '';
      var spans = [];
      if (seg.timestamp) {
        var tsIdx = text.indexOf(seg.timestamp);
        if (tsIdx !== -1) spans.push({ start: tsIdx, end: tsIdx + seg.timestamp.length, cls: 'tok-log-ts' });
      }
      if (seg.level) {
        var lvIdx = text.indexOf(seg.level);
        if (lvIdx !== -1) {
          var lvCls = /ERR|FATAL/i.test(seg.level)
            ? 'tok-log-err'
            : /WARN/i.test(seg.level)
              ? 'tok-log-warn'
              : 'tok-log-info';
          spans.push({ start: lvIdx, end: lvIdx + seg.level.length, cls: lvCls });
        }
      }
      if (seg.kvPairs) {
        for (var i = 0; i < seg.kvPairs.length; i++) {
          var kv = seg.kvPairs[i];
          var relStart = kv.startOffset - seg.startOffset;
          var relEnd = kv.endOffset - seg.startOffset;
          if (relStart >= 0 && relEnd <= text.length) {
            spans.push({ start: relStart, end: relEnd, cls: 'tok-log-kv', kv: kv });
          }
        }
      }
      spans.sort(function (a, b) {
        return a.start - b.start;
      });

      var out = [];
      var cursor = 0;
      for (var s = 0; s < spans.length; s++) {
        var sp = spans[s];
        if (sp.start < cursor) continue;
        if (sp.start > cursor) {
          out.push('<span class="tok-log-text">' + MMF.escapeHtml(text.slice(cursor, sp.start)) + '</span>');
        }
        if (sp.kv) {
          out.push(
            '<span class="mmf-selectable tok-kv-wrap" data-node-id="' + sp.kv.id + '">' +
            '<span class="tok-kv-key">' + MMF.escapeHtml(sp.kv.key) + '</span>' +
            '<span class="tok-punct">=</span>' +
            '<span class="tok-kv-val">' + MMF.escapeHtml(sp.kv.rawValue) + '</span>' +
            '</span>'
          );
        } else {
          out.push('<span class="' + sp.cls + '">' + MMF.escapeHtml(text.slice(sp.start, sp.end)) + '</span>');
        }
        cursor = sp.end;
      }
      if (cursor < text.length) {
        out.push('<span class="tok-log-text">' + MMF.escapeHtml(text.slice(cursor)) + '</span>');
      }
      return out.join('');
    }

    function renderXmlNode(node, depth) {
      if (!node || depth > 200) return '';
      var repairedBadge = node.repaired ? '<span class="mmf-inline-badge badge-warn" title="Reparado automáticamente">reparado</span>' : '';

      if (node.type === 'xml-decl' || node.type === 'xml-pi') {
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-xml-pi">&lt;?' + MMF.escapeHtml(node.text) + '?&gt;</span>' +
          repairedBadge
        );
      }
      if (node.type === 'xml-comment') {
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-comment">&lt;!-- ' + MMF.escapeHtml(node.text.trim()) + ' --&gt;</span>' +
          repairedBadge
        );
      }
      if (node.type === 'xml-doctype') {
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-xml-pi">&lt;!' + MMF.escapeHtml(node.text) + '&gt;</span>'
        );
      }
      if (node.type === 'xml-orphan-close') {
        return makeLine(
          'mmf-selectable is-node-error',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-err">&lt;/' + MMF.escapeHtml(node.tag) + '&gt;</span>' +
          ' <span class="mmf-inline-badge badge-err">cierre huérfano</span>'
        );
      }

      if (node.type === 'xml-cdata') {
        if (node.embedded) {
          return (
            '<div class="mmf-node mmf-selectable" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine('', '', depth, '<span class="mmf-toggle-spacer"></span><span class="tok-xml-cdata">&lt;![CDATA[</span>' + repairedBadge) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth + 1) + '">' +
            renderEmbeddedBox(node.embedded, node, depth + 1) +
            '</div>' +
            makeLine('', '', depth, '<span class="mmf-toggle-spacer"></span><span class="tok-xml-cdata">]]&gt;</span>') +
            '</div>'
          );
        }
        return (
          makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-xml-cdata">&lt;![CDATA[' + MMF.escapeHtml(node.text) + ']]&gt;</span>' +
            repairedBadge
          ) + renderValueEnhancements(node, node.text, depth)
        );
      }

      if (node.type === 'xml-text') {
        if (node.embedded) {
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' +
            renderEmbeddedBox(node.embedded, node, depth) +
            '</div>' +
            '</div>'
          );
        }
        if (node.base64Candidate) {
          var xmlB64Raw = node.text.trim();
          var xmlB64Disp = (node.base64Candidate.isBinary && xmlB64Raw.length > 240)
            ? (xmlB64Raw.slice(0, 96) + '… (+' + (xmlB64Raw.length - 96) + ' car.)')
            : xmlB64Raw;
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + node.id + '" data-depth="' + depth + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              '<span class="tok-xml-text"' + (xmlB64Disp !== xmlB64Raw ? ' title="Base64 truncado visualmente; usa Descargar o copiar nodo para el valor completo"' : '') + '>' + MMF.escapeHtml(xmlB64Disp) + '</span>'
            ) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' +
            renderBase64Widget(node, depth) +
            '</div>' +
            '</div>'
          );
        }
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-xml-text">' + MMF.escapeHtml(node.text.trim()) + '</span>'
        );
      }

      if (node.type === 'xml-element') {
        var attrsHtml = renderXmlAttributes(node.attributes);
        var attrEmbedsHtml = renderXmlAttrEmbeddedBoxes(node.attributes, depth + 1);
        var children = node.children || [];

        if (node.selfClosing || (children.length === 0 && !attrEmbedsHtml)) {
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-punct">&lt;</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span>' +
            attrsHtml +
            '<span class="tok-punct">' + (node.selfClosing ? '/&gt;' : '&gt;&lt;/' + MMF.escapeHtml(node.tag) + '&gt;') + '</span>' +
            repairedBadge
          );
        }

        // Single plain short text child without embedded/base64 -> inline leaf element
        if (
          children.length === 1 &&
          children[0].type === 'xml-text' &&
          !children[0].embedded &&
          !children[0].base64Candidate &&
          !attrEmbedsHtml &&
          children[0].text.trim().length <= 120 &&
          children[0].text.indexOf('\n') === -1
        ) {
          var tNode = children[0];
          var valCls = 'tok-xml-text' + (attrsHtml ? ' tok-xml-leaf-val' : '') + ' mmf-selectable';
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-punct">&lt;</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span>' +
            attrsHtml +
            '<span class="tok-punct">&gt;</span>' +
            '<span class="' + valCls + '" data-node-id="' + tNode.id + '">' + MMF.escapeHtml(tNode.text.trim()) + '</span>' +
            '<span class="tok-punct">&lt;/</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span><span class="tok-punct">&gt;</span>' +
            repairedBadge
          );
        }

        // Collapsible multi-line XML element
        var childHtml = children
          .map(function (ch) {
            return renderXmlNode(ch, depth + 1);
          })
          .join('');
        var elCount = children.filter(function (c) {
          return c.type === 'xml-element';
        }).length;
        var summaryTxt = elCount > 0 ? '… ' + elCount + ' hijos …' : '…';

        var openLine = makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '"',
          depth,
          '<button type="button" class="mmf-toggle" title="Colapsar/Expandir">' + MMF.icons.chevron + '</button>' +
          '<span class="tok-punct">&lt;</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span>' +
          attrsHtml +
          '<span class="tok-punct">&gt;</span>' +
          repairedBadge +
          '<span class="mmf-summary">' + summaryTxt + '&lt;/' + MMF.escapeHtml(node.tag) + '&gt;</span>'
        );

        var closeLine = makeLine(
          'mmf-close-line',
          '',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-punct">&lt;/</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span><span class="tok-punct">&gt;</span>'
        );

        return (
          '<div class="mmf-node is-collapsible" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
          openLine +
          '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
          attrEmbedsHtml +
          childHtml +
          closeLine +
          '</div>' +
          '</div>'
        );
      }

      return '';
    }

    function renderXmlAttributes(attrs) {
      if (!attrs || attrs.length === 0) return '';
      var tip = attrs
        .map(function (a) {
          var q = a.quote || '"';
          return a.name + '=' + q + a.value + q;
        })
        .join(' ');
      var inner = attrs
        .map(function (a) {
          var q = a.quote || '"';
          var jwtBadge = MMF.decoders.tryDecodeJwt(a.value) ? ' <span class="mmf-inline-badge badge-jwt">JWT</span>' : '';
          return (
            ' <span class="mmf-attr mmf-selectable" data-node-id="' + a.id + '">' +
            '<span class="tok-xml-attr">' + MMF.escapeHtml(a.name) + '</span>' +
            '<span class="tok-punct">=</span>' +
            '<span class="tok-xml-attr-val">' + MMF.escapeHtml(q + a.value + q) + '</span>' +
            jwtBadge +
            '</span>'
          );
        })
        .join('');
      return (
        '<span class="mmf-xml-attrs-wrap" title="' + MMF.escapeHtml(tip) + '">' +
        '<span class="mmf-xml-attrs-list">' + inner + '</span>' +
        '<span class="mmf-xml-attrs-dot" aria-hidden="true"></span>' +
        '</span>'
      );
    }

    function renderXmlAttrEmbeddedBoxes(attrs, depth) {
      if (!attrs || attrs.length === 0) return '';
      var out = [];
      for (var i = 0; i < attrs.length; i++) {
        var a = attrs[i];
        if (a.embedded) {
          out.push(
            '<div class="mmf-attr-embed-wrap" style="' + indentStyle(depth) + '">' +
            '<span class="mmf-kv-ref">@' + MMF.escapeHtml(a.name) + ' →</span>' +
            renderEmbeddedBox(a.embedded, a, depth) +
            '</div>'
          );
        } else if (a.base64Candidate) {
          out.push(
            '<div class="mmf-attr-embed-wrap" style="' + indentStyle(depth) + '">' +
            '<span class="mmf-kv-ref">@' + MMF.escapeHtml(a.name) + ' →</span>' +
            renderBase64Widget(a, depth) +
            '</div>'
          );
        }
      }
      return out.join('');
    }

    function renderJsonNode(node, depth, keyHtmlPrefix, hasComma) {
      if (!node) return '';
      var commaHtml = hasComma ? '<span class="tok-punct">,</span>' : '';
      var repairedBadge = node.repaired ? ' <span class="mmf-inline-badge badge-warn" title="Reparado automáticamente">reparado</span>' : '';

      if (node.type === 'json-object') {
        var rawEntries = node.entries || [];
        if (rawEntries.length === 0) {
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            (keyHtmlPrefix || '') +
            '<span class="tok-punct">{}</span>' + commaHtml + repairedBadge
          );
        }
        var entries = rawEntries;
        var childrenHtml = entries
          .map(function (ent, idx) {
            var isLast = idx === entries.length - 1;
            var prefix =
              '<span class="mmf-selectable tok-json-key-wrap" data-node-id="' + ent.id + '">' +
              '<span class="tok-json-key">"' + MMF.escapeHtml(ent.key) + '"</span>' +
              '<span class="tok-punct">: </span>' +
              '</span>';
            return renderJsonNode(ent.valueNode, depth + 1, prefix, !isLast);
          })
          .join('');

        var eventHints = [];
        for (var eh = 0; eh < entries.length && eventHints.length < 3; eh++) {
          var eKey = entries[eh].key;
          var eValNode = entries[eh].valueNode;
          if (/^(?:level|severity|estado|status|service|servicio|message|msg|event|error)$/i.test(eKey) && eValNode && eValNode.value !== undefined && eValNode.value !== null) {
            eventHints.push(MMF.escapeHtml(MMF.truncate(String(eValNode.value), 26)));
          }
        }
        var hintSuffix = eventHints.length > 0 ? ' · ' + eventHints.join(' · ') : '';

        var openObjLine = makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '"',
          depth,
          '<button type="button" class="mmf-toggle" title="Colapsar/Expandir objeto">' + MMF.icons.chevron + '</button>' +
          (keyHtmlPrefix || '') +
          '<span class="tok-punct">{</span>' +
          repairedBadge +
          '<span class="mmf-summary"> ' + entries.length + (entries.length === 1 ? ' clave' : ' claves') + hintSuffix + ' <span class="tok-punct">}</span>' + commaHtml + '</span>'
        );
        var closeObjLine = makeLine(
          'mmf-close-line',
          '',
          depth,
          '<span class="mmf-toggle-spacer"></span><span class="tok-punct">}</span>' + commaHtml
        );

        return (
          '<div class="mmf-node is-collapsible" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
          openObjLine +
          '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
          childrenHtml +
          closeObjLine +
          '</div>' +
          '</div>'
        );
      }

      if (node.type === 'json-array') {
        var items = node.items || [];
        if (items.length === 0) {
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            (keyHtmlPrefix || '') +
            '<span class="tok-punct">[]</span>' + commaHtml + repairedBadge
          );
        }
        var itemsHtml = items
          .map(function (it, idx) {
            return renderJsonNode(it, depth + 1, null, idx < items.length - 1);
          })
          .join('');

        var openArrLine = makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '"',
          depth,
          '<button type="button" class="mmf-toggle" title="Colapsar/Expandir array">' + MMF.icons.chevron + '</button>' +
          (keyHtmlPrefix || '') +
          '<span class="tok-punct">[</span>' +
          repairedBadge +
          '<span class="mmf-summary"> ' + items.length + (items.length === 1 ? ' elemento' : ' elementos') + ' <span class="tok-punct">]</span>' + commaHtml + '</span>'
        );
        var closeArrLine = makeLine(
          'mmf-close-line',
          '',
          depth,
          '<span class="mmf-toggle-spacer"></span><span class="tok-punct">]</span>' + commaHtml
        );

        return (
          '<div class="mmf-node is-collapsible" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
          openArrLine +
          '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
          itemsHtml +
          closeArrLine +
          '</div>' +
          '</div>'
        );
      }

      // Primitive JSON values
      var valHtml = '';
      if (node.type === 'json-string') {
        var jwtInfo = MMF.decoders.tryDecodeJwt(node.value);
        var jwtTag = jwtInfo ? ' <span class="mmf-inline-badge badge-jwt">JWT</span>' : '';
        valHtml = '<span class="tok-json-str">"' + MMF.escapeHtml(node.value) + '"</span>' + jwtTag;

        if (node.embedded) {
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + node.id + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              (keyHtmlPrefix || '') +
              '<span class="tok-json-str-muted">"' + MMF.escapeHtml(MMF.truncate(node.value, 48)) + '"</span>' +
              commaHtml + repairedBadge
            ) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth + 1) + '">' +
            renderEmbeddedBox(node.embedded, node, depth + 1) +
            '</div>' +
            '</div>'
          );
        }

        if (node.base64Candidate) {
          var jsonB64Val = (node.base64Candidate.isBinary && node.value.length > 240)
            ? ('<span class="tok-json-str-muted">"' + MMF.escapeHtml(node.value.slice(0, 96)) + '… (+' + (node.value.length - 96) + ' car.)"</span>')
            : valHtml;
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + node.id + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              (keyHtmlPrefix || '') +
              jsonB64Val + commaHtml + repairedBadge
            ) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth + 1) + '">' +
            renderBase64Widget(node, depth + 1) +
            '</div>' +
            '</div>'
          );
        }
      } else if (node.type === 'json-number') {
        valHtml = '<span class="tok-json-num">' + MMF.escapeHtml(node.raw !== undefined ? String(node.raw) : String(node.value)) + '</span>';
      } else if (node.type === 'json-boolean') {
        valHtml = '<span class="tok-json-bool">' + (node.value ? 'true' : 'false') + '</span>';
      } else if (node.type === 'json-null') {
        valHtml = '<span class="tok-json-null">null</span>';
      }

      return makeLine(
        'mmf-selectable',
        'data-node-id="' + node.id + '" data-depth="' + depth + '"',
        depth,
        '<span class="mmf-toggle-spacer"></span>' +
        (keyHtmlPrefix || '') +
        valHtml + commaHtml + repairedBadge
      );
    }

    function renderValueEnhancements(hostNode, rawValue, depth) {
      var out = '';
      if (hostNode.embedded) {
        out += '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' + renderEmbeddedBox(hostNode.embedded, hostNode, depth) + '</div>';
      } else if (hostNode.base64Candidate) {
        out += '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' + renderBase64Widget(hostNode, depth) + '</div>';
      }
      return out;
    }

    function renderEmbeddedBox(emb, hostNode, depth) {
      var isRaw = _rawEmbeddedIds.has(emb.id);
      var encMap = {
        'xml-escaped': 'escapado',
        'cdata': 'CDATA',
        'json-string': 'string JSON',
        'url-encoded': 'URL-encoded',
        'xml-attr': 'atributo',
        'base64': 'Base64',
        'delimited': !emb.delimiter || emb.delimiter === '\n' ? 'líneas' : csvDelimLabel(emb.delimiter),
        'plain': 'plano'
      };
      var fmtLabel =
        emb.format === 'json'
          ? 'JSON embebido'
          : emb.format === 'xml'
            ? 'XML embebido'
            : emb.format === 'query-string'
              ? 'Query String'
              : emb.format === 'kv-list'
                ? 'Clave=Valor'
                : emb.format === 'csv'
                  ? (emb.delimiter === '\t' ? 'TSV embebido' : 'CSV embebido')
                  : emb.format === 'sql'
                    ? 'SQL embebido · ' + (emb.operation || 'QUERY')
                    : 'Contenido embebido';
      var encLabel = encMap[emb.encoding] || emb.encoding;

      var bodyHtml = '';
      if (isRaw) {
        var rawText = hostNode.rawText !== undefined ? hostNode.rawText : hostNode.value !== undefined ? hostNode.value : emb.decodedText;
        bodyHtml = '<pre class="mmf-embed-raw">' + MMF.escapeHtml(rawText) + '</pre>';
      } else if (emb.format === 'json' && emb.ast) {
        bodyHtml = renderJsonNode(emb.ast, 0, null, false);
      } else if (emb.format === 'xml' && emb.rootNodes) {
        bodyHtml = emb.rootNodes
          .map(function (n) {
            return renderXmlNode(n, 0);
          })
          .join('');
      } else if (emb.format === 'query-string' && emb.pairs) {
        bodyHtml = renderQueryStringPairs(emb);
      } else if (emb.format === 'kv-list' && emb.pairs) {
        bodyHtml = renderKvPairs(emb.pairs, 0);
      } else if (emb.format === 'csv' && emb.rows) {
        var resolvedEmbCsv = resolveCsvObject(emb);
        bodyHtml = renderCsvAuditPanel(resolvedEmbCsv) + (isCsvTable(emb.id)
          ? renderCsvInlineTable(resolvedEmbCsv)
          : renderCsvRows(resolvedEmbCsv, 0, isCsvCompact(emb.id)));
      } else if (emb.format === 'sql') {
        bodyHtml = renderSqlLines(emb, 0);
      } else {
        bodyHtml = '<pre class="mmf-embed-raw">' + MMF.escapeHtml(emb.decodedText) + '</pre>';
      }

      var embActions = emb.format === 'csv' && !isRaw
        ? renderCsvControlsHtml(resolveCsvObject(emb), true) +
          '<button type="button" class="mmf-mini-btn js-toggle-raw" data-emb-id="' + emb.id + '">Raw</button>'
        : '<button type="button" class="mmf-mini-btn js-toggle-raw" data-emb-id="' + emb.id + '">' + (isRaw ? 'Formateado' : 'Raw') + '</button>' +
          '<button type="button" class="mmf-mini-btn js-copy-emb" data-emb-id="' + emb.id + '" title="Copiar bloque formateado">Copiar</button>' +
          '<button type="button" class="mmf-mini-btn js-min-block" data-block-id="' + emb.id + '" title="Copiar bloque minificado">Min</button>';

      return (
        '<div class="mmf-embed-box mmf-node is-collapsible" data-node-id="' + emb.id + '" data-embed-format="' + emb.format + '" data-depth="' + depth + '">' +
        '<div class="mmf-embed-header">' +
        '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque embebido">' + MMF.icons.chevron + '</button>' +
        '<span class="mmf-embed-badge badge-fmt-' + emb.format + '">' + fmtLabel + ' · ' + encLabel + '</span>' +
        '<span class="mmf-summary"> (bloque colapsado)</span>' +
        '<span class="mmf-embed-actions">' + embActions + '</span>' +
        '</div>' +
        '<div class="mmf-children mmf-embed-body" style="--scope-ch:0ch">' +
        bodyHtml +
        '</div>' +
        '</div>'
      );
    }

    function renderParsedNestedKvMap(hostNode, parsed, depth) {
      if (!parsed || !parsed.entries || depth > 3) return '';
      var entries = parsed.entries;
      var rows = [];
      for (var i = 0; i < entries.length; i++) {
        var ent = entries[i];
        if (ent.ellipsis) {
          rows.push(makeLine('', '', depth, '<span class="tok-comment">…</span>'));
        } else if (ent.isEllipsisVal) {
          rows.push(makeLine('', '', depth, '<span class="tok-kv-key">[' + MMF.escapeHtml(ent.key) + ']</span> <span class="tok-punct">=</span> <span class="tok-comment">{…}</span>'));
        } else if (ent.isPlSqlParam) {
          var valDisp = ent.isNull
            ? '<span class="tok-json-null">NULL</span>'
            : '<span class="tok-json-str">' + MMF.escapeHtml(ent.value) + '</span>';
          var typeDisp = ent.sqlType ? ' <span class="tok-comment">(SQLTYPE=' + MMF.escapeHtml(ent.sqlType) + ')</span>' : '';
          rows.push(makeLine('', '', depth, '<span class="tok-kv-key">[' + MMF.escapeHtml(ent.key) + ']</span> <span class="tok-punct">=</span> ' + valDisp + typeDisp));
        } else {
          rows.push(makeLine('', '', depth, '<span class="tok-kv-key">' + MMF.escapeHtml(ent.key) + '</span> <span class="tok-punct">=</span> <span class="tok-kv-val">' + MMF.escapeHtml(ent.value) + '</span>'));
        }
      }
      var boxId = (hostNode && hostNode.id ? hostNode.id : 'map') + '_nm';
      var badge = parsed.isPlSql ? 'Parámetros PL/SQL · ' + entries.length : 'Mapa anidado · ' + entries.length;
      var copyParamsText = '';
      if (parsed.isPlSql) {
        var sqlVals = [];
        for (var pi = 0; pi < entries.length; pi++) {
          var pe = entries[pi];
          if (!pe.isPlSqlParam) continue;
          if (pe.isNull) {
            sqlVals.push('NULL');
          } else if (pe.sqlType === '2' && /^-?\d+(?:\.\d+)?$/.test(String(pe.value || '').trim())) {
            sqlVals.push(String(pe.value).trim());
          } else {
            sqlVals.push("'" + String(pe.value || '').replace(/'/g, "''") + "'");
          }
        }
        copyParamsText = sqlVals.join(', ');
      }
      var actionBtn = copyParamsText
        ? '<span class="mmf-embed-actions"><button type="button" class="mmf-mini-btn js-copy-plsql-params" data-copy-params="' + MMF.escapeHtml(copyParamsText) + '" title="Copiar valores SQL separados por coma para pegar en un cliente SQL">Copiar params</button></span>'
        : '';
      return (
        '<div class="mmf-embed-box mmf-node is-collapsible" data-node-id="' + boxId + '" data-embed-format="kv-list" data-depth="' + depth + '">' +
        '<div class="mmf-embed-header">' +
        '<button type="button" class="mmf-toggle" title="Colapsar/Expandir mapa anidado">' + MMF.icons.chevron + '</button>' +
        '<span class="mmf-embed-badge badge-fmt-kv-list">' + badge + '</span>' +
        '<span class="mmf-summary"> (colapsado)</span>' +
        actionBtn +
        '</div>' +
        '<div class="mmf-children mmf-embed-body" style="--scope-ch:0ch">' + rows.join('') + '</div>' +
        '</div>'
      );
    }

    function tryRenderNestedKvMap(hostNode, rawVal, depth) {
      if (!MMF.parseNestedKvMap || depth > 3) return '';
      var parsed = MMF.parseNestedKvMap(rawVal);
      if (!parsed) return '';
      return renderParsedNestedKvMap(hostNode, parsed, depth);
    }

    function renderKvPairs(rawPairs, depth) {
      var pairs = rawPairs || [];
      return pairs
        .map(function (p) {
          var subHtml = renderValueEnhancements(p, p.value, depth + 1);
          if (!subHtml) {
            subHtml = tryRenderNestedKvMap(p, p.value, depth + 1);
          }
          var hasEmbSub = !!subHtml;
          var valCls = 'tok-kv-val' + (hasEmbSub ? ' is-has-embedded' : '');
          var valTitle = hasEmbSub ? ' title="Valor completo disponible en el bloque formateado debajo"' : '';
          return (
            '<div class="mmf-node" data-node-id="' + p.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + p.id + '" data-depth="' + depth + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              '<span class="tok-kv-key">' + MMF.escapeHtml(p.key) + '</span>' +
              '<span class="tok-punct"> = </span>' +
              '<span class="' + valCls + '"' + valTitle + '>' + MMF.escapeHtml(p.value) + '</span>'
            ) +
            subHtml +
            '</div>'
          );
        })
        .join('');
    }

    function renderQueryStringPairs(emb) {
      var rows = [];
      if (emb.baseUrl) {
        rows.push(makeLine('', '', 0, '<span class="tok-url">' + MMF.escapeHtml(emb.baseUrl) + '</span>'));
      }
      rows.push(renderKvPairs(emb.pairs, 0));
      return rows.join('');
    }

    function buildBase64Filename(hostNode, info) {
      var rawName = (hostNode && (hostNode.name || hostNode.key)) || 'documento';
      var base = String(rawName).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'documento';
      var ext = (info && info.ext) ? String(info.ext).toLowerCase() : 'bin';
      var suffix = '.' + ext;
      if (base.toLowerCase().slice(-suffix.length) !== suffix) base += suffix;
      return base;
    }

    function renderBase64Widget(hostNode, depth) {
      var info = hostNode.base64Candidate;
      var isDecoded = _decodedB64NodeIds.has(hostNode.id);

      if (info && info.isBinary) {
        var sizeLabel = MMF.formatBytes ? MMF.formatBytes(info.byteLength || 0) : ((info.byteLength || 0) + ' B');
        var actionsHtml = '';
        var previewHtml = '';
        if (info.decodedKind === 'pdf') {
          actionsHtml += '<button type="button" class="mmf-mini-btn js-open-b64-bin" data-host-id="' + hostNode.id + '">Abrir PDF</button>';
        } else if (info.decodedKind === 'image') {
          actionsHtml += '<button type="button" class="mmf-mini-btn js-toggle-b64" data-host-id="' + hostNode.id + '">' + (isDecoded ? 'Ocultar imagen' : 'Ver imagen') + '</button>';
          if (isDecoded) {
            previewHtml =
              '<div class="mmf-embed-body mmf-b64-img-body">' +
              '<img class="mmf-b64-img-preview" src="data:' + MMF.escapeHtml(info.mime) + ';base64,' + MMF.escapeHtml(info.rawBase64 || info.raw) + '" alt="Vista previa ' + MMF.escapeHtml(info.binaryLabel || 'imagen') + '">' +
              '</div>';
          }
        }
        actionsHtml += '<button type="button" class="mmf-mini-btn js-dl-b64-bin" data-host-id="' + hostNode.id + '">Descargar .' + MMF.escapeHtml(info.ext || 'bin') + '</button>';

        return (
          '<div class="mmf-b64-box mmf-b64-bin-box" data-embed-format="base64" data-b64-kind="' + MMF.escapeHtml(info.decodedKind) + '" data-b64-host="' + hostNode.id + '">' +
          '<div class="mmf-embed-header">' +
          '<span class="mmf-embed-badge badge-fmt-base64">Base64 · ' + MMF.escapeHtml(info.binaryLabel || 'Binario') + ' · ' + MMF.escapeHtml(sizeLabel) + '</span>' +
          '<span class="mmf-embed-actions">' + actionsHtml + '</span>' +
          '</div>' +
          previewHtml +
          '</div>'
        );
      }

      var kindLabel = info.decodedKind === 'json' ? 'JSON' : info.decodedKind === 'xml' ? 'XML' : info.decodedKind === 'csv' ? 'CSV' : 'Texto';

      var contentHtml = '';
      if (isDecoded) {
        if (hostNode.base64Embedded) {
          var sub = hostNode.base64Embedded;
          if (sub.format === 'json' && sub.ast) {
            contentHtml = renderJsonNode(sub.ast, 0, null, false);
          } else if (sub.format === 'xml' && sub.rootNodes) {
            contentHtml = sub.rootNodes
              .map(function (n) {
                return renderXmlNode(n, 0);
              })
              .join('');
          } else if (sub.format === 'csv' && sub.rows) {
            contentHtml = renderCsvRows(sub, 0, isCsvCompact(sub.id));
          }
        } else {
          contentHtml = '<pre class="mmf-embed-raw">' + MMF.escapeHtml(info.decodedText) + '</pre>';
        }
      }

      return (
        '<div class="mmf-b64-box" data-embed-format="base64" data-b64-host="' + hostNode.id + '">' +
        '<div class="mmf-embed-header">' +
        '<span class="mmf-embed-badge badge-fmt-base64">Base64 → ' + kindLabel + ' (' + info.raw.length + ' chars)</span>' +
        '<span class="mmf-embed-actions">' +
        '<button type="button" class="mmf-mini-btn js-toggle-b64" data-host-id="' + hostNode.id + '">' +
        (isDecoded ? 'Ver Base64' : 'Decodificar') +
        '</button>' +
        (isDecoded
          ? '<button type="button" class="mmf-mini-btn js-copy-b64" data-host-id="' + hostNode.id + '">Copiar decodificado</button>'
          : '') +
        '</span>' +
        '</div>' +
        (isDecoded ? '<div class="mmf-embed-body">' + contentHtml + '</div>' : '') +
        '</div>'
      );
    }

    function bindEvents() {
      if (!_container) return;

      function clearCsvColHover() {
        var prev = _container.querySelectorAll('.is-col-hover');
        for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-col-hover');
      }

      function closeCsvMenus() {
        var openMenus = _container.querySelectorAll('.mmf-csv-menu-wrap .dropdown-menu.is-open');
        for (var i = 0; i < openMenus.length; i++) {
          if (MMF.clearFloatingMenuPos) MMF.clearFloatingMenuPos(openMenus[i]);
          else {
            openMenus[i].classList.remove('is-open');
            openMenus[i].classList.remove('dropdown-menu-up');
          }
          var t = openMenus[i].parentElement && openMenus[i].parentElement.querySelector('[aria-expanded="true"]');
          if (t) t.setAttribute('aria-expanded', 'false');
        }
      }

      function openCsvMenu(triggerBtn, menuEl) {
        if (!menuEl) return;
        if (MMF.positionFloatingMenu) {
          MMF.positionFloatingMenu(triggerBtn, menuEl, { alignRight: true });
        } else {
          menuEl.classList.add('is-open');
        }
        triggerBtn.setAttribute('aria-expanded', 'true');
      }

      _container.onmouseover = function (e) {
        var block = e.target.closest('.mmf-node.is-collapsible');
        if (block !== _hoverBlockEl) {
          if (_hoverBlockEl) _hoverBlockEl.classList.remove('is-block-hover');
          _hoverBlockEl = block || null;
          if (_hoverBlockEl) _hoverBlockEl.classList.add('is-block-hover');
        }
        var csvCell = e.target.closest('[data-csv-id][data-col-idx]');
        clearCsvColHover();
        if (csvCell) {
          var cid = csvCell.getAttribute('data-csv-id');
          var cidx = csvCell.getAttribute('data-col-idx');
          var matches = _container.querySelectorAll('[data-csv-id="' + cid + '"][data-col-idx="' + cidx + '"]');
          for (var m = 0; m < matches.length; m++) matches[m].classList.add('is-col-hover');
        }
      };

      _container.onmouseleave = function () {
        if (_hoverBlockEl) {
          _hoverBlockEl.classList.remove('is-block-hover');
          _hoverBlockEl = null;
        }
        clearCsvColHover();
      };

      _container.onchange = null;

      function applyLiveCsvTableFilter(tid, queryVal) {
        var wrap = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + tid + '"]');
        if (!wrap) return;
        var csvNode = findCsvNodeById(tid);
        if (!csvNode) return;
        var csvObj = resolveCsvObject(csvNode);
        _csvTableFilter[tid] = queryVal;
        _csvTableLimits[tid] = CSV_TABLE_RENDER_STEP;
        var fsRes = getFilteredSortedCsvRows(csvObj);
        var visibleColIdxs = getVisibleCsvColIdxs(csvObj);
        var tbody = wrap.querySelector('table.mmf-csv-grid tbody');
        if (tbody) {
          tbody.innerHTML = buildCsvTableBodyHtml(csvObj, visibleColIdxs, fsRes.matchingRows);
        }
        var scrollBox = wrap.querySelector('.mmf-csv-grid-scroll');
        if (scrollBox) {
          var oldBar = scrollBox.querySelector('.js-csv-load-more-bar');
          if (oldBar) oldBar.parentNode.removeChild(oldBar);
          var lmHtml = buildCsvLoadMoreHtml(tid, fsRes.matchingRows.length);
          if (lmHtml) scrollBox.insertAdjacentHTML('beforeend', lmHtml);
        }
        var clearBtn = wrap.querySelector('.js-csv-tbl-clear');
        if (clearBtn) clearBtn.hidden = !queryVal;
        var countEl = wrap.querySelector('.mmf-csv-tbl-count');
        if (countEl) {
          countEl.hidden = !String(queryVal || '').trim();
          countEl.textContent = fsRes.matchingRows.length + ' / ' + fsRes.totalRows + ' filas';
        }
      }

      _container.oninput = function (e) {
        var tblFilt = e.target.closest('.js-csv-tbl-filter');
        if (tblFilt) {
          var tid = tblFilt.getAttribute('data-csv-id');
          _csvTableFilter[tid] = tblFilt.value;
          applyLiveCsvTableFilter(tid, tblFilt.value);
        }
      };

      _container.onkeydown = function (e) {
        var tblFiltKey = e.target.closest('.js-csv-tbl-filter');
        if (tblFiltKey && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          var kid = tblFiltKey.getAttribute('data-csv-id');
          _csvTableFilter[kid] = '';
          tblFiltKey.value = '';
          applyLiveCsvTableFilter(kid, '');
          return;
        }
        var fwInp = e.target.closest('.js-csv-fixed-widths');
        if (fwInp && e.key === 'Enter') {
          e.preventDefault();
          var fid = fwInp.getAttribute('data-csv-id');
          _csvOverrides[fid] = _csvOverrides[fid] || {};
          _csvOverrides[fid].delimiter = 'fixed';
          _csvOverrides[fid].fixedWidths = fwInp.value.trim();
          delete _csvResolvedCache[fid];
          preserveScrollRerender();
        }
      };

      function extractTokenCopyValue(tokEl) {
        if (!tokEl) return '';
        var explicit = tokEl.getAttribute('data-copy-val');
        if (explicit !== null) return explicit;
        if (tokEl.classList.contains('tok-json-str')) {
          var host = tokEl.closest('[data-node-id]');
          var nid = host ? host.getAttribute('data-node-id') : '';
          var nodeObj = nid && _traceAst && _traceAst.nodeMap ? _traceAst.nodeMap[nid] : null;
          if (nodeObj) {
            var valNode = nodeObj.type === 'json-entry' ? nodeObj.valueNode : nodeObj;
            if (valNode && valNode.type === 'json-string' && typeof valNode.value === 'string') {
              return valNode.value;
            }
          }
          var rawJson = tokEl.textContent || '';
          if (rawJson.length >= 2 && rawJson.charAt(0) === '"' && rawJson.charAt(rawJson.length - 1) === '"') {
            return rawJson.slice(1, -1);
          }
          return rawJson;
        }
        if (tokEl.classList.contains('tok-xml-attr-val')) {
          var rawAttr = (tokEl.textContent || '').trim();
          if (rawAttr.length >= 2) {
            var q0 = rawAttr.charAt(0);
            if ((q0 === '"' || q0 === "'") && rawAttr.charAt(rawAttr.length - 1) === q0) {
              return rawAttr.slice(1, -1);
            }
          }
          return rawAttr;
        }
        return (tokEl.textContent || '').trim();
      }

      function hasActiveTextSelection() {
        var winSel = global.getSelection ? global.getSelection() : null;
        return !!(winSel && !winSel.isCollapsed && String(winSel.toString() || '').length > 0);
      }

      function clearNativeSelection() {
        try {
          var s = global.getSelection ? global.getSelection() : null;
          if (s && s.removeAllRanges) s.removeAllRanges();
        } catch (err) { /* ignore */ }
      }

      function copyTokenOrCellWithFlash(targetEl, copyVal, toastMsg) {
        if (!copyVal) return;
        clearNativeSelection();
        MMF.copyToClipboard(copyVal).then(function () {
          if (targetEl.classList.contains('js-csv-grid-cell')) {
            if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(targetEl, 700);
            else {
              targetEl.classList.add('is-copied');
              setTimeout(function () { targetEl.classList.remove('is-copied'); }, 700);
            }
          } else {
            targetEl.classList.remove('is-val-copied');
            if (typeof targetEl.offsetWidth === 'number') void targetEl.offsetWidth;
            targetEl.classList.add('is-val-copied');
            setTimeout(function () { targetEl.classList.remove('is-val-copied'); }, 650);
          }
          if (_options.onToast) _options.onToast(toastMsg);
        });
      }

      if (MMF.tableUtils && MMF.tableUtils.attachColumnResize) {
        MMF.tableUtils.attachColumnResize(_container);
      }

      _container.ondblclick = function (e) {
        if (_options.dblClickCopyValue === false) return;
        var td = e.target.closest('.js-csv-grid-cell');
        if (td) {
          var val = td.getAttribute('data-copy-val') || '';
          if (val) copyTokenOrCellWithFlash(td, val, 'Celda copiada');
          return;
        }
        if (e.target.closest('button, .mmf-toggle, .mmf-ln, .mmf-embed-header, .mmf-summary, input')) return;
        var tokEl = e.target.closest('.tok-json-str, .tok-json-num, .tok-json-bool, .tok-json-null, .tok-xml-text, .tok-xml-attr-val, .tok-kv-val, .mmf-csv-cell');
        if (!tokEl) return;
        var copyVal = extractTokenCopyValue(tokEl);
        if (!copyVal) return;
        copyTokenOrCellWithFlash(tokEl, copyVal, 'Valor copiado: "' + MMF.truncate(copyVal, 36) + '"');
      };

      _container.oncontextmenu = function (e) {
        // Dedicated context menu for CSV/TSV inline table headers & cells
        var thEl = e.target.closest('.mmf-csv-grid thead th.js-csv-tbl-sort');
        if (thEl) {
          e.preventDefault();
          var thCsvId = thEl.getAttribute('data-csv-id');
          var thColIdx = parseInt(thEl.getAttribute('data-col-idx'), 10);
          var thColName = thEl.getAttribute('data-col-name') || ('Col ' + (thColIdx + 1));
          var thNode = findCsvNodeById(thCsvId);
          var thCsv = thNode ? resolveCsvObject(thNode) : null;
          var totalCols = thCsv && thCsv.headers ? thCsv.headers.length : 1;
          var hMap = _csvHiddenCols[thCsvId] || {};
          var hCount = Object.keys(hMap).filter(function (k) { return !!hMap[k]; }).length;
          var canHide = (totalCols - hCount) > 1;
          var isPinned = _csvPinnedCol[thCsvId] === thColIdx;
          var items = [
            { label: 'Ordenar "' + thColName + '" A → Z', run: function () { _csvTableSort[thCsvId] = { colIdx: thColIdx, asc: true }; rerenderCsvTableInPlace(thCsvId); } },
            { label: 'Ordenar "' + thColName + '" Z → A', run: function () { _csvTableSort[thCsvId] = { colIdx: thColIdx, asc: false }; rerenderCsvTableInPlace(thCsvId); } },
            { label: isPinned ? 'Desfijar columna "' + thColName + '"' : 'Fijar columna "' + thColName + '" a la izquierda', run: function () {
              if (isPinned) delete _csvPinnedCol[thCsvId];
              else _csvPinnedCol[thCsvId] = thColIdx;
              rerenderCsvTableInPlace(thCsvId);
              if (_options.onToast) _options.onToast(isPinned ? 'Columna desfijada' : 'Columna "' + thColName + '" fijada');
            } },
            { label: 'Copiar columna', run: function () {
              var cb = thEl.querySelector('.js-csv-copy-col');
              if (cb) cb.click();
            } },
            { sep: true },
            { label: 'Ocultar columna "' + thColName + '"', disabled: !canHide, run: function () {
              _csvHiddenCols[thCsvId] = _csvHiddenCols[thCsvId] || {};
              _csvHiddenCols[thCsvId][thColIdx] = true;
              if (_csvPinnedCol[thCsvId] === thColIdx) delete _csvPinnedCol[thCsvId];
              rerenderCsvTableInPlace(thCsvId);
              if (_options.onToast) _options.onToast('Columna "' + thColName + '" ocultada');
            } }
          ];
          if (hCount > 0) {
            items.push({ label: 'Mostrar todas las columnas (' + totalCols + ')', run: function () {
              delete _csvHiddenCols[thCsvId];
              rerenderCsvTableInPlace(thCsvId);
              if (_options.onToast) _options.onToast('Todas las columnas visibles');
            } });
          }
          openCsvCtxMenu(e, items);
          return;
        }

        var tdEl = e.target.closest('td.js-csv-grid-cell');
        if (tdEl) {
          e.preventDefault();
          var tdCsvId = tdEl.getAttribute('data-csv-id');
          var tdColName = tdEl.getAttribute('data-col-name') || '';
          var tdVal = tdEl.getAttribute('data-copy-val') || '';
          var tdTr = tdEl.closest('tr.js-csv-data-row');
          var tdRowId = tdTr ? tdTr.getAttribute('data-row-id') : '';
          var rowItems = [];
          if (tdColName) {
            var filterExpr = tdColName + ':' + tdVal;
            rowItems.push({ label: 'Filtrar por ' + MMF.truncate(filterExpr, 36), run: function () {
              _csvTableFilter[tdCsvId] = filterExpr;
              var wrapEl = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + tdCsvId + '"]');
              var inpEl = wrapEl ? wrapEl.querySelector('.js-csv-tbl-filter') : null;
              if (inpEl) inpEl.value = filterExpr;
              applyLiveCsvTableFilter(tdCsvId, filterExpr);
              if (_options.onToast) _options.onToast('Filtrando por ' + tdColName + ':' + MMF.truncate(tdVal, 24));
            } });
          }
          rowItems.push({ label: 'Copiar valor', run: function () {
            MMF.copyWithFeedback(tdVal, 'Valor copiado', _options.onToast);
          } });
          rowItems.push({ sep: true });
          rowItems.push({ label: 'Copiar fila como JSON', run: function () {
            var info = getCsvRowObj(tdCsvId, tdRowId);
            if (info) MMF.copyWithFeedback(rowToJsonString(info.headers, info.row), 'Fila copiada como JSON', _options.onToast);
          } });
          rowItems.push({ label: 'Copiar fila como Clave=Valor', run: function () {
            var info = getCsvRowObj(tdCsvId, tdRowId);
            if (info) MMF.copyWithFeedback(rowToKvString(info.headers, info.row), 'Fila copiada como Clave=Valor', _options.onToast);
          } });
          rowItems.push({ label: 'Copiar fila como SQL INSERT', run: function () {
            var info = getCsvRowObj(tdCsvId, tdRowId);
            if (info) MMF.copyWithFeedback(rowToSqlInsert(info.headers, info.row), 'Fila copiada como SQL INSERT', _options.onToast);
          } });
          openCsvCtxMenu(e, rowItems);
          return;
        }

        if (e.shiftKey) return;
        if (!_options.onContextMenu) return;
        var selEl = e.target.closest('.mmf-selectable') || e.target.closest('[data-node-id]');
        if (!selEl) return;
        var nId = selEl.getAttribute('data-node-id');
        var node = nId && _traceAst ? _traceAst.nodeMap[nId] : null;
        if (!node) return;
        e.preventDefault();
        selectNode(nId, { fromViewer: true });
        var blockEl = selEl.closest('.mmf-node.is-collapsible');
        _options.onContextMenu(e, node, blockEl);
      };

      _container.onclick = function (e) {
        var csvMoreBtn = e.target.closest('.js-csv-load-more');
        if (csvMoreBtn) {
          e.stopPropagation();
          var cmId = csvMoreBtn.getAttribute('data-csv-id');
          _csvTableLimits[cmId] = (_csvTableLimits[cmId] || CSV_TABLE_RENDER_STEP) + CSV_TABLE_RENDER_STEP;
          var cmWrap = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + cmId + '"]');
          var cmNode = findCsvNodeById(cmId);
          if (cmWrap && cmNode) {
            var cmObj = resolveCsvObject(cmNode);
            var cmFs = getFilteredSortedCsvRows(cmObj);
            var cmCols = getVisibleCsvColIdxs(cmObj);
            var cmBody = cmWrap.querySelector('table.mmf-csv-grid tbody');
            if (cmBody) cmBody.innerHTML = buildCsvTableBodyHtml(cmObj, cmCols, cmFs.matchingRows);
            var cmScroll = cmWrap.querySelector('.mmf-csv-grid-scroll');
            if (cmScroll) {
              var oldB = cmScroll.querySelector('.js-csv-load-more-bar');
              if (oldB) oldB.parentNode.removeChild(oldB);
              var nh = buildCsvLoadMoreHtml(cmId, cmFs.matchingRows.length);
              if (nh) cmScroll.insertAdjacentHTML('beforeend', nh);
            }
          }
          return;
        }
        var csvAllBtn = e.target.closest('.js-csv-load-all');
        if (csvAllBtn) {
          e.stopPropagation();
          var caId = csvAllBtn.getAttribute('data-csv-id');
          _csvTableLimits[caId] = Infinity;
          var caWrap = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + caId + '"]');
          var caNode = findCsvNodeById(caId);
          if (caWrap && caNode) {
            var caObj = resolveCsvObject(caNode);
            var caFs = getFilteredSortedCsvRows(caObj);
            var caCols = getVisibleCsvColIdxs(caObj);
            var caBody = caWrap.querySelector('table.mmf-csv-grid tbody');
            if (caBody) caBody.innerHTML = buildCsvTableBodyHtml(caObj, caCols, caFs.matchingRows);
            var caBar = caWrap.querySelector('.js-csv-load-more-bar');
            if (caBar) caBar.parentNode.removeChild(caBar);
          }
          return;
        }
        var copyParamsBtn = e.target.closest('.js-copy-plsql-params');
        if (copyParamsBtn) {
          e.stopPropagation();
          var pTxt = copyParamsBtn.getAttribute('data-copy-params') || '';
          if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(copyParamsBtn);
          MMF.copyWithFeedback(pTxt, 'Parámetros SQL copiados', _options.onToast);
          return;
        }
        var showColsBtn = e.target.closest('.js-csv-show-cols');
        if (showColsBtn) {
          e.stopPropagation();
          var scId = showColsBtn.getAttribute('data-csv-id');
          delete _csvHiddenCols[scId];
          preserveScrollRerender();
          if (_options.onToast) _options.onToast('Todas las columnas visibles');
          return;
        }
        var lnEl = e.target.closest('.mmf-ln');
        if (lnEl) {
          e.stopPropagation();
          var bmLine = lnEl.closest('.mmf-line');
          var resBm = toggleBookmarkOnLine(bmLine);
          if (resBm.toggled && _options.onToast) {
            _options.onToast(resBm.added ? 'Marcador añadido en línea ' + resBm.lineNum : 'Marcador eliminado de línea ' + resBm.lineNum);
          }
          return;
        }

        var resetBtn = e.target.closest('.js-reset-view-filter');
        if (resetBtn) {
          e.stopPropagation();
          if (_options.onResetFilter) _options.onResetFilter();
          return;
        }

        var toggleBtn = e.target.closest('.mmf-toggle');
        if (toggleBtn) {
          e.stopPropagation();
          var nodeEl = toggleBtn.closest('.mmf-node.is-collapsible');
          if (nodeEl) nodeEl.classList.toggle('is-collapsed');
          return;
        }

        if (!e.target.closest('.mmf-csv-menu-wrap')) {
          closeCsvMenus();
        }

        var csvDelimToggle = e.target.closest('.js-csv-delim-toggle');
        if (csvDelimToggle) {
          e.stopPropagation();
          var dMenu = csvDelimToggle.parentElement && csvDelimToggle.parentElement.querySelector('.mmf-csv-delim-menu');
          var wasDOpen = dMenu && dMenu.classList.contains('is-open');
          closeCsvMenus();
          if (dMenu && !wasDOpen) {
            openCsvMenu(csvDelimToggle, dMenu);
          }
          return;
        }

        var csvDelimOpt = e.target.closest('.js-csv-delim-opt');
        if (csvDelimOpt) {
          e.stopPropagation();
          closeCsvMenus();
          var dId = csvDelimOpt.getAttribute('data-csv-id');
          var newDelim = csvDelimOpt.getAttribute('data-delim');
          _csvOverrides[dId] = _csvOverrides[dId] || {};
          _csvOverrides[dId].delimiter = newDelim;
          delete _csvResolvedCache[dId];
          preserveScrollRerender();
          return;
        }

        var csvViewBtn = e.target.closest('.js-csv-view-mode');
        if (csvViewBtn) {
          e.stopPropagation();
          var cvId = csvViewBtn.getAttribute('data-csv-id');
          var mode = csvViewBtn.getAttribute('data-mode');
          var wantTable = mode === 'table';
          if (wantTable === (_options.csvDefaultView === 'table')) _csvTableIds.delete(cvId);
          else _csvTableIds.add(cvId);
          preserveScrollRerender();
          return;
        }

        var csvHdrBtn = e.target.closest('.js-csv-toggle-header');
        if (csvHdrBtn) {
          e.stopPropagation();
          var chCsvId = csvHdrBtn.getAttribute('data-csv-id');
          var chNode = _traceAst && _traceAst.nodeMap[chCsvId];
          var curCsv = resolveCsvObject(chNode);
          _csvOverrides[chCsvId] = _csvOverrides[chCsvId] || {};
          _csvOverrides[chCsvId].hasHeader = curCsv ? !curCsv.hasHeader : true;
          delete _csvResolvedCache[chCsvId];
          preserveScrollRerender();
          return;
        }

        var csvAudBtn = e.target.closest('.js-csv-toggle-audit');
        if (csvAudBtn) {
          e.stopPropagation();
          var caId = csvAudBtn.getAttribute('data-csv-id');
          if (_csvAuditOpenIds.has(caId)) _csvAuditOpenIds.delete(caId);
          else _csvAuditOpenIds.add(caId);
          preserveScrollRerender();
          return;
        }

        var csvJumpBtn = e.target.closest('.js-csv-jump-row');
        if (csvJumpBtn) {
          e.stopPropagation();
          var jrId = csvJumpBtn.getAttribute('data-row-id');
          var jrEl = _container.querySelector('[data-row-id="' + jrId + '"], [data-node-id="' + jrId + '"]');
          if (jrEl) {
            jrEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            jrEl.classList.remove('is-flash');
            void jrEl.offsetWidth;
            jrEl.classList.add('is-flash');
          }
          return;
        }

        var csvExpToggle = e.target.closest('.js-csv-export-toggle');
        if (csvExpToggle) {
          e.stopPropagation();
          var menu = csvExpToggle.parentElement && csvExpToggle.parentElement.querySelector('.mmf-csv-export-menu');
          var wasOpen = menu && menu.classList.contains('is-open');
          closeCsvMenus();
          if (menu && !wasOpen) {
            openCsvMenu(csvExpToggle, menu);
          }
          return;
        }

        var csvExpBtn = e.target.closest('.js-csv-export');
        if (csvExpBtn) {
          e.stopPropagation();
          closeCsvMenus();
          var expId = csvExpBtn.getAttribute('data-csv-id');
          var fmt = csvExpBtn.getAttribute('data-fmt');
          var expNode = resolveCsvObject(_traceAst && _traceAst.nodeMap[expId]);
          if (expNode) {
            var expOut = '';
            var expMsg = 'Copiado';
            if (fmt === 'formatted') {
              expOut = MMF.formatter.formatNode(expNode, { indent: _options.indent, expandEmbedded: true });
              expMsg = 'CSV formateado copiado';
            } else if (fmt === 'excel') {
              expOut = MMF.formatter.csvToDelimited(expNode, '\t');
              expMsg = 'Copiado para Excel (Tab)';
            } else if (fmt === 'semi') {
              expOut = MMF.formatter.csvToDelimited(expNode, ';');
              expMsg = 'Convertido a ";" y copiado';
            } else if (fmt === 'comma') {
              expOut = MMF.formatter.csvToDelimited(expNode, ',');
              expMsg = 'Convertido a "," y copiado';
            } else if (fmt === 'sql') {
              expOut = MMF.formatter.csvToSqlInsert(expNode, 'tabla');
              expMsg = 'SQL INSERT copiado';
            } else if (fmt === 'md') {
              expOut = MMF.formatter.csvToMarkdown(expNode);
              expMsg = 'Tabla Markdown copiada';
            } else if (fmt === 'json') {
              expOut = MMF.formatter.csvToJson(expNode, _options.indent);
              expMsg = 'JSON copiado';
            }
            MMF.copyToClipboard(expOut).then(function () {
              if (_options.onToast) _options.onToast(expMsg);
            });
          }
          return;
        }

        var csvCopyColBtn = e.target.closest('.js-csv-copy-col');
        if (csvCopyColBtn) {
          e.stopPropagation();
          var ccId = csvCopyColBtn.getAttribute('data-csv-id');
          var ccIdx = parseInt(csvCopyColBtn.getAttribute('data-col-idx'), 10);
          var ccNode = resolveCsvObject(_traceAst && _traceAst.nodeMap[ccId]);
          if (ccNode && ccNode.rows) {
            var vals = ccNode.rows.map(function (r) {
              return r.cells && r.cells[ccIdx] ? String(r.cells[ccIdx].value || '') : '';
            });
            MMF.copyToClipboard(vals.join('\n')).then(function () {
              if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(csvCopyColBtn);
              if (_options.onToast) _options.onToast('Columna "' + (ccNode.headers[ccIdx] || ccIdx + 1) + '" copiada');
            });
          }
          return;
        }

        var cellExpBtn = e.target.closest('.js-cell-expand');
        if (cellExpBtn) {
          e.stopPropagation();
          var cTd = cellExpBtn.closest('td');
          if (cTd && MMF.tableUtils && MMF.tableUtils.openCellPopover) {
            MMF.tableUtils.openCellPopover(cTd, cTd.getAttribute('data-col-name') || '', cTd.getAttribute('data-copy-val') || '', _options.onToast);
          }
          return;
        }

        var csvColsBtn = e.target.closest('.js-csv-cols-btn');
        if (csvColsBtn) {
          e.stopPropagation();
          var colsCsvId = csvColsBtn.getAttribute('data-csv-id');
          var colsNode = findCsvNodeById(colsCsvId);
          var colsCsv = colsNode ? resolveCsvObject(colsNode) : null;
          if (colsCsv && MMF.tableUtils && MMF.tableUtils.openColumnsPopover) {
            MMF.tableUtils.openColumnsPopover(csvColsBtn, {
              headers: colsCsv.headers || [],
              getHiddenMap: function () { return _csvHiddenCols[colsCsvId] || {}; },
              getPinnedColIdx: function () { return typeof _csvPinnedCol[colsCsvId] === 'number' ? _csvPinnedCol[colsCsvId] : -1; },
              onToggleCol: function (colIdx, visible) {
                _csvHiddenCols[colsCsvId] = _csvHiddenCols[colsCsvId] || {};
                if (visible) delete _csvHiddenCols[colsCsvId][colIdx];
                else {
                  _csvHiddenCols[colsCsvId][colIdx] = true;
                  if (_csvPinnedCol[colsCsvId] === colIdx) delete _csvPinnedCol[colsCsvId];
                }
                rerenderCsvTableInPlace(colsCsvId);
              },
              onShowAll: function () {
                delete _csvHiddenCols[colsCsvId];
                rerenderCsvTableInPlace(colsCsvId);
              },
              onTogglePin: function (colIdx) {
                if (_csvPinnedCol[colsCsvId] === colIdx) delete _csvPinnedCol[colsCsvId];
                else {
                  if (_csvHiddenCols[colsCsvId]) delete _csvHiddenCols[colsCsvId][colIdx];
                  _csvPinnedCol[colsCsvId] = colIdx;
                }
                rerenderCsvTableInPlace(colsCsvId);
              }
            });
          }
          return;
        }

        var csvSortTh = e.target.closest('.js-csv-tbl-sort');
        if (csvSortTh) {
          if (e.target.closest('.mmf-col-resizer') || (Date.now() - (_container._mmfJustResizedAt || 0) < 180)) {
            return;
          }
          e.stopPropagation();
          var stId = csvSortTh.getAttribute('data-csv-id');
          var stCol = parseInt(csvSortTh.getAttribute('data-col-idx'), 10);
          var prevS = _csvTableSort[stId];
          _csvTableSort[stId] = prevS && prevS.colIdx === stCol
            ? { colIdx: stCol, asc: !prevS.asc }
            : { colIdx: stCol, asc: true };
          rerenderCsvTableInPlace(stId);
          return;
        }

        var csvClearBtn = e.target.closest('.js-csv-tbl-clear');
        if (csvClearBtn) {
          e.stopPropagation();
          var clId = csvClearBtn.getAttribute('data-csv-id');
          _csvTableFilter[clId] = '';
          var clWrap = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + clId + '"]');
          var clInp = clWrap ? clWrap.querySelector('.js-csv-tbl-filter') : null;
          if (clInp) {
            clInp.value = '';
            applyLiveCsvTableFilter(clId, '');
            clInp.focus();
          } else {
            preserveScrollRerender();
          }
          return;
        }

        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.target.closest('button, .mmf-toggle, .mmf-ln, .mmf-embed-header, .mmf-summary, input')) {
          var altTok = e.target.closest('.js-csv-grid-cell, .tok-json-str, .tok-json-num, .tok-json-bool, .tok-json-null, .tok-xml-text, .tok-xml-attr-val, .tok-kv-val, .mmf-csv-cell');
          if (altTok) {
            var altVal = altTok.classList.contains('js-csv-grid-cell')
              ? (altTok.getAttribute('data-copy-val') || '')
              : extractTokenCopyValue(altTok);
            if (altVal) {
              e.preventDefault();
              e.stopPropagation();
              copyTokenOrCellWithFlash(
                altTok,
                altVal,
                altTok.classList.contains('js-csv-grid-cell')
                  ? 'Celda copiada'
                  : 'Valor copiado: "' + MMF.truncate(altVal, 36) + '"'
              );
              return;
            }
          }
        }

        var csvGridCell = e.target.closest('.js-csv-grid-cell');
        if (csvGridCell) {
          if (hasActiveTextSelection()) return;
          var gcId = csvGridCell.getAttribute('data-csv-id');
          var gcIdx = parseInt(csvGridCell.getAttribute('data-col-idx'), 10);
          _csvActiveCol[gcId] = gcIdx;
          var prevAct = _container.querySelectorAll('.is-col-active');
          for (var pa = 0; pa < prevAct.length; pa++) prevAct[pa].classList.remove('is-col-active');
          var curAct = _container.querySelectorAll('[data-csv-id="' + gcId + '"][data-col-idx="' + gcIdx + '"]');
          for (var ca = 0; ca < curAct.length; ca++) curAct[ca].classList.add('is-col-active');
          return;
        }

        var csvAlignBtn = e.target.closest('.js-toggle-csv-align');
        if (csvAlignBtn) {
          e.stopPropagation();
          var csvId = csvAlignBtn.getAttribute('data-csv-id');
          if (_compactCsvIds.has(csvId)) _compactCsvIds.delete(csvId);
          else _compactCsvIds.add(csvId);
          preserveScrollRerender();
          return;
        }

        var sqlToggleBtn = e.target.closest('.js-toggle-sql-params');
        if (sqlToggleBtn) {
          e.stopPropagation();
          var sqlToggleId = sqlToggleBtn.getAttribute('data-sql-id');
          if (_resolvedSqlIds.has(sqlToggleId)) _resolvedSqlIds.delete(sqlToggleId);
          else _resolvedSqlIds.add(sqlToggleId);
          preserveScrollRerender();
          return;
        }

        var sqlExecBtn = e.target.closest('.js-copy-sql-exec');
        if (sqlExecBtn) {
          e.stopPropagation();
          var sqlId = sqlExecBtn.getAttribute('data-sql-id');
          var sqlNode = _traceAst && _traceAst.nodeMap[sqlId];
          if (sqlNode && MMF.formatter.buildExecutableSql) {
            var execTxt = MMF.formatter.buildExecutableSql(sqlNode, { indent: _options.indent });
            MMF.copyToClipboard(execTxt).then(function () {
              if (_options.onToast) _options.onToast('SQL ejecutable copiado');
            });
          }
          return;
        }

        var stkFwBtn = e.target.closest('.js-toggle-stack-fw');
        if (stkFwBtn) {
          e.stopPropagation();
          var stkId = stkFwBtn.getAttribute('data-stack-id');
          if (_stackOnlyAppIds.has(stkId)) _stackOnlyAppIds.delete(stkId);
          else _stackOnlyAppIds.add(stkId);
          preserveScrollRerender();
          return;
        }

        var copyBlockBtn = e.target.closest('.js-copy-block');
        if (copyBlockBtn) {
          e.stopPropagation();
          var bId = copyBlockBtn.getAttribute('data-block-id');
          var bNode = _traceAst && _traceAst.nodeMap[bId];
          if (bNode) {
            var targetBNode = bNode.type === 'csv-block' ? resolveCsvObject(bNode) : bNode;
            var bOut = MMF.formatter.formatNode(targetBNode, {
              indent: _options.indent,
              expandEmbedded: true,
              expandBase64: false
            });
            MMF.copyToClipboard(bOut).then(function () {
              if (_options.onToast) _options.onToast('Bloque copiado formateado');
            });
          }
          return;
        }

        var minBlockBtn = e.target.closest('.js-min-block');
        if (minBlockBtn) {
          e.stopPropagation();
          var mId = minBlockBtn.getAttribute('data-block-id');
          var mNode = _traceAst && _traceAst.nodeMap[mId];
          if (mNode) {
            var mOut = MMF.formatter.formatNode(mNode, { minify: true, expandEmbedded: false });
            MMF.copyToClipboard(mOut).then(function () {
              if (_options.onToast) _options.onToast('Bloque minificado copiado');
            });
          }
          return;
        }

        var pathBtn = e.target.closest('.js-copy-path');
        if (pathBtn) {
          e.stopPropagation();
          var pId = pathBtn.getAttribute('data-block-id');
          var pNode = _traceAst && _traceAst.nodeMap[pId];
          if (pNode) {
            var pStr = pNode.hybridPath || pNode.xpath || pNode.jsonPath || '/';
            MMF.copyToClipboard(pStr).then(function () {
              if (_options.onToast) _options.onToast('Ruta copiada: ' + MMF.truncate(pStr, 40));
            });
          }
          return;
        }

        var rawBtn = e.target.closest('.js-toggle-raw');
        if (rawBtn) {
          e.stopPropagation();
          var embId = rawBtn.getAttribute('data-emb-id');
          if (_rawEmbeddedIds.has(embId)) _rawEmbeddedIds.delete(embId);
          else _rawEmbeddedIds.add(embId);
          preserveScrollRerender();
          return;
        }

        var copyEmbBtn = e.target.closest('.js-copy-emb');
        if (copyEmbBtn) {
          e.stopPropagation();
          var cEmbId = copyEmbBtn.getAttribute('data-emb-id');
          var embNode = _traceAst && _traceAst.nodeMap[cEmbId];
          if (embNode) {
            var txt = MMF.formatter.formatNode(embNode, { indent: _options.indent, expandEmbedded: true });
            MMF.copyToClipboard(txt).then(function () {
              if (_options.onToast) _options.onToast('Bloque embebido copiado');
            });
          }
          return;
        }

        var openB64BinBtn = e.target.closest('.js-open-b64-bin');
        if (openB64BinBtn) {
          e.stopPropagation();
          var obId = openB64BinBtn.getAttribute('data-host-id');
          var obNode = _traceAst && _traceAst.nodeMap[obId];
          if (obNode && obNode.base64Candidate && obNode.base64Candidate.isBinary && MMF.decoders.openBase64Binary) {
            var resOpen = MMF.decoders.openBase64Binary(obNode.base64Candidate.rawBase64 || obNode.base64Candidate.raw, obNode.base64Candidate.mime);
            if (_options.onToast) {
              if (resOpen && resOpen.ok) _options.onToast((obNode.base64Candidate.binaryLabel || 'Archivo') + ' abierto en nueva pestaña');
              else if (resOpen && resOpen.blocked) _options.onToast('Ventana emergente bloqueada; usa Descargar');
              else _options.onToast('No se pudo decodificar el binario Base64');
            }
          }
          return;
        }

        var dlB64BinBtn = e.target.closest('.js-dl-b64-bin');
        if (dlB64BinBtn) {
          e.stopPropagation();
          var dbId = dlB64BinBtn.getAttribute('data-host-id');
          var dbNode = _traceAst && _traceAst.nodeMap[dbId];
          if (dbNode && dbNode.base64Candidate && dbNode.base64Candidate.isBinary && MMF.decoders.downloadBase64Binary) {
            var fn = buildBase64Filename(dbNode, dbNode.base64Candidate);
            var okDl = MMF.decoders.downloadBase64Binary(dbNode.base64Candidate.rawBase64 || dbNode.base64Candidate.raw, fn, dbNode.base64Candidate.mime);
            if (_options.onToast) {
              _options.onToast(okDl ? ('Descargado ' + fn) : 'No se pudo descargar el archivo');
            }
          }
          return;
        }

        var b64Btn = e.target.closest('.js-toggle-b64');
        if (b64Btn) {
          e.stopPropagation();
          var hId = b64Btn.getAttribute('data-host-id');
          if (_decodedB64NodeIds.has(hId)) _decodedB64NodeIds.delete(hId);
          else _decodedB64NodeIds.add(hId);
          if (!rerenderBinaryB64InPlace(hId)) preserveScrollRerender();
          return;
        }

        var copyB64Btn = e.target.closest('.js-copy-b64');
        if (copyB64Btn) {
          e.stopPropagation();
          var chId = copyB64Btn.getAttribute('data-host-id');
          var hostN = _traceAst && _traceAst.nodeMap[chId];
          if (hostN && hostN.base64Candidate) {
            var outTxt = hostN.base64Embedded
              ? MMF.formatter.formatNode(hostN.base64Embedded, { indent: _options.indent, expandEmbedded: true })
              : hostN.base64Candidate.decodedText;
            MMF.copyToClipboard(outTxt).then(function () {
              if (_options.onToast) _options.onToast('Contenido Base64 decodificado copiado');
            });
          }
          return;
        }

        var selEl = e.target.closest('.mmf-selectable');
        if (selEl) {
          if (hasActiveTextSelection()) return;
          var csvCid = selEl.getAttribute('data-csv-id');
          var csvColIdx = selEl.getAttribute('data-col-idx');
          if (csvCid && csvColIdx !== null) {
            _csvActiveCol[csvCid] = parseInt(csvColIdx, 10);
            var prevAC = _container.querySelectorAll('.is-col-active');
            for (var x = 0; x < prevAC.length; x++) prevAC[x].classList.remove('is-col-active');
            var nextAC = _container.querySelectorAll('[data-csv-id="' + csvCid + '"][data-col-idx="' + csvColIdx + '"]');
            for (var y = 0; y < nextAC.length; y++) nextAC[y].classList.add('is-col-active');
          }
          var nId = selEl.getAttribute('data-node-id');
          if (nId) selectNode(nId, { fromViewer: true });
        }
      };
    }

    function rerenderCsvTableInPlace(csvId) {
      if (!_container || !csvId) { preserveScrollRerender(); return; }
      var wrap = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + csvId + '"]');
      var node = findCsvNodeById(csvId);
      if (!wrap || !node) { preserveScrollRerender(); return; }
      var oldScroll = wrap.querySelector('.mmf-csv-grid-scroll');
      var prevLeft = oldScroll ? oldScroll.scrollLeft : 0;
      var prevTop = oldScroll ? oldScroll.scrollTop : 0;
      wrap.outerHTML = renderCsvInlineTable(resolveCsvObject(node));
      var nextWrap = _container.querySelector('.mmf-csv-table-wrap[data-csv-id="' + csvId + '"]');
      var nextScroll = nextWrap ? nextWrap.querySelector('.mmf-csv-grid-scroll') : null;
      if (nextScroll) {
        nextScroll.scrollLeft = prevLeft;
        nextScroll.scrollTop = prevTop;
      }
    }

    function rerenderBinaryB64InPlace(hostId) {
      if (!_container || !hostId) return false;
      var hostNode = _traceAst && _traceAst.nodeMap ? _traceAst.nodeMap[hostId] : null;
      if (!hostNode || !hostNode.base64Candidate || !hostNode.base64Candidate.isBinary) return false;
      var box = _container.querySelector('.mmf-b64-box[data-b64-host="' + hostId + '"]');
      if (!box) return false;
      box.outerHTML = renderBase64Widget(hostNode, 0);
      return true;
    }

    function preserveScrollRerender() {
      if (!_container) return;
      var scrollTop = _container.scrollTop;
      var collapsedIds = new Set();
      var collapsedEls = _container.querySelectorAll('.mmf-node.is-collapsed[data-node-id]');
      for (var i = 0; i < collapsedEls.length; i++) {
        collapsedIds.add(collapsedEls[i].getAttribute('data-node-id'));
      }
      render(_container, _traceAst, _options);
      if (collapsedIds.size > 0) {
        var nodes = _container.querySelectorAll('.mmf-node.is-collapsible[data-node-id]');
        for (var j = 0; j < nodes.length; j++) {
          if (collapsedIds.has(nodes[j].getAttribute('data-node-id'))) {
            nodes[j].classList.add('is-collapsed');
          }
        }
      }
      _container.scrollTop = scrollTop;
    }

    function selectNode(nodeId, selectOpts) {
      _selectedNodeId = nodeId;
      markSelected(nodeId);
      if (_options.onSelectNode && _traceAst && _traceAst.nodeMap[nodeId]) {
        _options.onSelectNode(_traceAst.nodeMap[nodeId], selectOpts || {});
      }
    }

    function markSelected(nodeId) {
      if (!_container) return;
      var prevSel = _container.querySelectorAll('.is-selected');
      for (var i = 0; i < prevSel.length; i++) prevSel[i].classList.remove('is-selected');
      var prevBlk = _container.querySelectorAll('.is-block-active');
      for (var j = 0; j < prevBlk.length; j++) prevBlk[j].classList.remove('is-block-active');

      var target = _container.querySelector('[data-node-id="' + nodeId + '"]');
      if (target) {
        var line = target;
        if (target.classList.contains('mmf-node') || target.classList.contains('mmf-segment')) {
          line = target.querySelector(':scope > .mmf-line') || target.querySelector('.mmf-line') || target;
        }
        line.classList.add('is-selected');

        var activeBlock = target.classList.contains('is-collapsible')
          ? target
          : target.closest('.mmf-node.is-collapsible');
        if (activeBlock) {
          activeBlock.classList.add('is-block-active');
        }
      }
    }

    function expandAll() {
      if (!_container) return;
      var els = _container.querySelectorAll('.mmf-node.is-collapsed');
      for (var i = 0; i < els.length; i++) els[i].classList.remove('is-collapsed');
    }

    function collapseAll() {
      if (!_container) return;
      var els = _container.querySelectorAll('.mmf-node.is-collapsible');
      for (var i = 0; i < els.length; i++) els[i].classList.add('is-collapsed');
    }

    function collapseToLevel(level) {
      if (!_container) return;
      var els = _container.querySelectorAll('.mmf-node.is-collapsible');
      for (var i = 0; i < els.length; i++) {
        var d = parseInt(els[i].getAttribute('data-depth') || '0', 10);
        if (d >= level) els[i].classList.add('is-collapsed');
        else els[i].classList.remove('is-collapsed');
      }
    }

    function revealAndSelectNode(nodeId, selectOpts) {
      if (!_container || !_traceAst || !nodeId) return;
      var node = _traceAst.nodeMap[nodeId];
      if (node) {
        var cur = node;
        var needRerender = false;
        while (cur) {
          if (cur.base64Candidate && !_decodedB64NodeIds.has(cur.id)) {
            _decodedB64NodeIds.add(cur.id);
            needRerender = true;
          }
          cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
        }
        if (needRerender) preserveScrollRerender();
      }

      var target = _container.querySelector('[data-node-id="' + nodeId + '"]');
      if (!target) return;

      var parent = target.parentElement;
      while (parent && parent !== _container) {
        if (parent.classList && parent.classList.contains('is-collapsed')) {
          parent.classList.remove('is-collapsed');
        }
        parent = parent.parentElement;
      }

      selectNode(nodeId, selectOpts);
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('is-flash');
      void target.offsetWidth;
      target.classList.add('is-flash');
      setTimeout(function () {
        target.classList.remove('is-flash');
      }, 1400);
    }

    function extractPathHighlightToken(q) {
      var trimmed = String(q || '').trim();
      if (!trimmed) return '';
      if (trimmed.charAt(0) === '$' || trimmed.charAt(0) === '/') {
        var m = /([A-Za-z0-9_:-]+)\s*$/.exec(trimmed);
        return m ? m[1] : '';
      }
      return trimmed;
    }

    function applySearchHighlight(searchResult, activeMatchNodeId, filterOnly, searchMeta) {
      _lastSearch = searchResult;
      _activeMatchNodeId = activeMatchNodeId || null;
      _filterOnly = !!filterOnly;
      _lastSearchMeta = searchMeta || null;
      if (!_container) return;

      MMF.clearDomMarks(_container);

      var prevClasses = ['is-search-match', 'is-search-active', 'is-search-ancestor'];
      for (var c = 0; c < prevClasses.length; c++) {
        var list = _container.querySelectorAll('.' + prevClasses[c]);
        for (var i = 0; i < list.length; i++) list[i].classList.remove(prevClasses[c]);
      }

      if (!searchResult || searchResult.matchNodeIds.size === 0) {
        _container.classList.remove('mmf-filter-active');
        return;
      }

      if (_filterOnly) _container.classList.add('mmf-filter-active');
      else _container.classList.remove('mmf-filter-active');

      var markTargets = new Set();

      function processMatchedEl(el) {
        el.classList.add('is-search-match');

        if (el.classList.contains('mmf-node') || el.classList.contains('mmf-segment')) {
          var directLine = el.querySelector(':scope > .mmf-line');
          if (directLine) {
            var codeEl = directLine.querySelector(':scope > .mmf-code');
            markTargets.add(codeEl || directLine);
          }
        } else if (el.classList.contains('mmf-line')) {
          var lineCode = el.querySelector(':scope > .mmf-code');
          markTargets.add(lineCode || el);
        } else {
          markTargets.add(el);
          if (el.tagName === 'TD' && el.parentElement && el.parentElement.tagName === 'TR') {
            el.parentElement.classList.add('is-search-match');
          }
        }

        var p = el.parentElement;
        while (p && p !== _container) {
          if (
            p.classList &&
            (p.classList.contains('mmf-node') ||
              p.classList.contains('mmf-segment') ||
              p.classList.contains('mmf-line') ||
              p.classList.contains('mmf-b64-box'))
          ) {
            var alreadyAnc = p.classList.contains('is-search-ancestor');
            if (!alreadyAnc) p.classList.add('is-search-ancestor');
            if (_filterOnly && p.classList.contains('is-collapsed')) {
              p.classList.remove('is-collapsed');
            } else if (alreadyAnc) {
              break;
            }
          }
          p = p.parentElement;
        }
      }

      if (searchResult.matchNodeIds.size > 10) {
        var allNodeEls = _container.querySelectorAll('[data-node-id]');
        for (var aIdx = 0; aIdx < allNodeEls.length; aIdx++) {
          if (searchResult.matchNodeIds.has(allNodeEls[aIdx].getAttribute('data-node-id'))) {
            processMatchedEl(allNodeEls[aIdx]);
          }
        }
      } else {
        searchResult.matchNodeIds.forEach(function (id) {
          var els = _container.querySelectorAll('[data-node-id="' + id + '"]');
          for (var eIdx = 0; eIdx < els.length; eIdx++) {
            processMatchedEl(els[eIdx]);
          }
        });
      }

      if (_activeMatchNodeId) {
        var actEl =
          _container.querySelector('.mmf-line[data-node-id="' + _activeMatchNodeId + '"]') ||
          _container.querySelector('span[data-node-id="' + _activeMatchNodeId + '"]') ||
          _container.querySelector('[data-node-id="' + _activeMatchNodeId + '"]');
        if (actEl) {
          actEl.classList.add('is-search-active');
          if (actEl.tagName === 'TD' && actEl.parentElement && actEl.parentElement.tagName === 'TR') {
            actEl.parentElement.classList.add('is-search-active');
          }
        }
      }

      if (_lastSearchMeta && _lastSearchMeta.query) {
        var mode = _lastSearchMeta.mode || 'text';
        var markQuery = mode === 'path' ? extractPathHighlightToken(_lastSearchMeta.query) : _lastSearchMeta.query;
        var markRegex = MMF.buildHighlightRegex(markQuery, {
          caseSensitive: !!_lastSearchMeta.caseSensitive,
          useRegex: !!_lastSearchMeta.useRegex && mode !== 'path'
        });

        if (markRegex) {
          markTargets.forEach(function (targetEl) {
            if (mode === 'key' || mode === 'path') {
              var keySpans = targetEl.matches('.tok-json-key, .tok-xml-tag, .tok-xml-attr, .mmf-hdr-name, .tok-kv-key')
                ? [targetEl]
                : targetEl.querySelectorAll('.tok-json-key, .tok-xml-tag, .tok-xml-attr, .mmf-hdr-name, .tok-kv-key');
              if (keySpans.length > 0) {
                for (var ks = 0; ks < keySpans.length; ks++) {
                  MMF.applyDomMarks(keySpans[ks], markRegex);
                }
              } else {
                MMF.applyDomMarks(targetEl, markRegex);
              }
            } else if (mode === 'value') {
              var valSpans = targetEl.matches('.tok-json-str, .tok-json-num, .tok-json-bool, .tok-json-null, .tok-xml-text, .tok-xml-attr-val, .tok-xml-cdata, .mmf-hdr-val, .tok-kv-val, .tok-log-text')
                ? [targetEl]
                : targetEl.querySelectorAll('.tok-json-str, .tok-json-num, .tok-json-bool, .tok-json-null, .tok-xml-text, .tok-xml-attr-val, .tok-xml-cdata, .mmf-hdr-val, .tok-kv-val, .tok-log-text');
              if (valSpans.length > 0) {
                for (var vs = 0; vs < valSpans.length; vs++) {
                  MMF.applyDomMarks(valSpans[vs], markRegex);
                }
              } else {
                MMF.applyDomMarks(targetEl, markRegex);
              }
            } else {
              MMF.applyDomMarks(targetEl, markRegex);
            }
          });
        }
      }
    }

    function getAncestorChain(nodeId) {
      if (!_traceAst || !nodeId) return [];
      var chain = [];
      var cur = _traceAst.nodeMap[nodeId];
      while (cur) {
        var label = '';
        if (cur.type === 'xml-element') label = '<' + cur.tag + '>';
        else if (cur.type === 'xml-attr') label = '@' + cur.name;
        else if (cur.type === 'json-entry') label = cur.key;
        else if (cur.type === 'embedded-block') label = (cur.format === 'kv-list' ? 'KV' : cur.format.toUpperCase()) + ' emb.';
        else if (cur.type === 'http-block') label = 'HTTP';
        else if (cur.type === 'kv-block') label = 'Clave=Valor';
        else if (cur.type === 'csv-block') label = csvBadgeLabel(cur);
        else if (cur.type === 'csv-row') label = cur.isHeader ? 'Cabecera' : 'Fila ' + cur.rowIndex;
        else if (cur.type === 'csv-cell') {
          var parentCsv = cur.parentId && _traceAst.nodeMap[cur.parentId] ? _traceAst.nodeMap[_traceAst.nodeMap[cur.parentId].parentId] : null;
          var totC = parentCsv && parentCsv.headers ? parentCsv.headers.length : 0;
          label = cur.header + (totC ? ' (' + (cur.colIndex + 1) + '/' + totC + ')' : '');
        }
        else if (cur.type === 'sql-block') label = 'SQL · ' + (cur.operation || 'QUERY');
        else if (cur.type === 'sql-param') label = '?' + cur.index + ' (' + cur.sqlType + ')';
        else if (cur.type === 'stacktrace-block') label = 'Stack · ' + (cur.runtime || 'Error');
        else if (cur.type === 'stack-section') label = cur.exceptionType || 'Excepción';
        else if (cur.type === 'stack-frame') label = cur.location || 'Frame';
        else if (cur.type === 'http-header') label = cur.name;
        else if (cur.type === 'log-line') label = 'Log L' + cur.line;
        else if (cur.type === 'log-kv' || cur.type === 'query-param' || cur.type === 'kv-pair') label = cur.key;
        else if (cur.type === 'xml-block') label = 'XML';
        else if (cur.type === 'json-block') label = 'JSON';
        else if (cur.type === 'json-object' || cur.type === 'json-array') {
          var parent = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
          if (!parent || parent.type !== 'json-entry') {
            label = cur.type === 'json-object' ? '{}' : '[]';
          }
        }

        if (label) {
          chain.unshift({ id: cur.id, label: label, node: cur });
        }
        cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
      }
      return chain;
    }

    function getActiveBlockNode(nodeId) {
      if (!_traceAst || !nodeId) return null;
      var cur = _traceAst.nodeMap[nodeId];
      while (cur) {
        if (
          cur.type === 'embedded-block' ||
          cur.type === 'xml-element' ||
          cur.type === 'json-object' ||
          cur.type === 'json-array' ||
          cur.type === 'http-block' ||
          cur.type === 'kv-block' ||
          cur.type === 'csv-block' ||
          cur.type === 'sql-block' ||
          cur.type === 'stacktrace-block' ||
          cur.type === 'xml-block' ||
          cur.type === 'json-block'
        ) {
          // Prefer non-leaf XML element or JSON container if walking up from leaf
          if (cur.type === 'xml-element' && cur.id === nodeId && (!cur.children || cur.children.length === 0)) {
            cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
            continue;
          }
          return cur;
        }
        cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
      }
      return _traceAst.nodeMap[nodeId] || null;
    }

    function toggleBookmarkAtCurrent() {
      if (!_container) return { toggled: false };
      var selLine = _container.querySelector('.mmf-line.is-selected');
      if (!selLine) {
        var selSpan = _container.querySelector('.is-selected');
        if (selSpan) selLine = selSpan.closest('.mmf-line');
      }
      if (!selLine) return { toggled: false };
      return toggleBookmarkOnLine(selLine);
    }

    function jumpBookmark(delta) {
      if (!_container) return { total: 0 };
      var marked = Array.prototype.slice.call(_container.querySelectorAll('.mmf-line.is-bookmarked'));
      if (marked.length === 0) return { total: 0 };

      var curLine = _container.querySelector('.mmf-line.is-selected');
      if (!curLine) {
        var selSpan = _container.querySelector('.is-selected');
        if (selSpan) curLine = selSpan.closest('.mmf-line');
      }
      var curNum = curLine ? parseInt(curLine.getAttribute('data-line-num') || '0', 10) : 0;

      var targetIdx = -1;
      if (delta >= 0) {
        for (var i = 0; i < marked.length; i++) {
          var n = parseInt(marked[i].getAttribute('data-line-num') || '0', 10);
          if (n > curNum) {
            targetIdx = i;
            break;
          }
        }
        if (targetIdx === -1) targetIdx = 0;
      } else {
        for (var j = marked.length - 1; j >= 0; j--) {
          var n2 = parseInt(marked[j].getAttribute('data-line-num') || '0', 10);
          if (n2 < curNum) {
            targetIdx = j;
            break;
          }
        }
        if (targetIdx === -1) targetIdx = marked.length - 1;
      }

      var targetLine = marked[targetIdx];
      var parent = targetLine.parentElement;
      while (parent && parent !== _container) {
        if (parent.classList && parent.classList.contains('is-collapsed')) {
          parent.classList.remove('is-collapsed');
        }
        parent = parent.parentElement;
      }

      var nId = targetLine.getAttribute('data-node-id');
      if (nId && _traceAst && _traceAst.nodeMap[nId]) {
        selectNode(nId, { fromViewer: true });
      } else {
        var prevSel = _container.querySelectorAll('.is-selected');
        for (var s = 0; s < prevSel.length; s++) prevSel[s].classList.remove('is-selected');
        targetLine.classList.add('is-selected');
      }

      targetLine.scrollIntoView({ behavior: 'smooth', block: 'center' });
      targetLine.classList.remove('is-flash');
      void targetLine.offsetWidth;
      targetLine.classList.add('is-flash');
      setTimeout(function () {
        targetLine.classList.remove('is-flash');
      }, 1400);

      return {
        index: targetIdx + 1,
        total: marked.length,
        lineNum: parseInt(targetLine.getAttribute('data-line-num') || '0', 10)
      };
    }

    function clearBookmarks() {
      _bookmarkedKeys.clear();
      if (_container) {
        var els = _container.querySelectorAll('.mmf-line.is-bookmarked');
        for (var i = 0; i < els.length; i++) els[i].classList.remove('is-bookmarked');
      }
      notifyBookmarksChange();
    }

    function getBookmarkCount() {
      return _bookmarkedKeys.size;
    }

    function resetState() {
      _rawEmbeddedIds.clear();
      _decodedB64NodeIds.clear();
      _compactCsvIds.clear();
      _csvTableIds.clear();
      _csvTableSort = {};
      _csvTableFilter = {};
      _csvTableLimits = {};
      _csvOverrides = {};
      _csvResolvedCache = {};
      _csvAuditOpenIds.clear();
      _csvActiveCol = {};
      _csvHiddenCols = {};
      _csvPinnedCol = {};
      _stackOnlyAppIds.clear();
      _resolvedSqlIds.clear();
      _bookmarkedKeys.clear();
      _selectedNodeId = null;
      _lastSearch = null;
      _lastSearchMeta = null;
      _activeMatchNodeId = null;
      _filterOnly = false;
      _hoverBlockEl = null;
      if (_container) {
        _container.classList.remove('mmf-filter-active');
        MMF.clearDomMarks(_container);
      }
      notifyBookmarksChange();
    }

    function renderLargeTrace(container, state, callbacks) {
      _container = container;
      _traceAst = null;
      _hoverBlockEl = null;
      if (!container || !state || !MMF.largeTrace) return;
      container.classList.remove('mmf-filter-active');

      var cb = callbacks || {};
      var slice = MMF.largeTrace.getLineSlice(state.raw, state.lineStarts, state.startLine, state.chunkCount);
      var infoMeta =
        MMF.formatBytes(state.bytes || 0) +
        ' · ' +
        slice.totalLines +
        ' líneas · Mostrando ' +
        slice.startLine +
        '–' +
        slice.endLine;

      var MAX_LT_LINE_CHARS = 4000;
      var linesHtml = new Array(slice.lines.length);
      for (var i = 0; i < slice.lines.length; i++) {
        var ln = slice.lines[i];
        var ltTxt = ln.text || '';
        var codeHtml;
        if (ltTxt.length > MAX_LT_LINE_CHARS) {
          var omitted = ltTxt.length - MAX_LT_LINE_CHARS;
          codeHtml =
            MMF.escapeHtml(ltTxt.slice(0, MAX_LT_LINE_CHARS)) +
            ' <button type="button" class="mmf-mini-btn js-lt-copy-line" data-lt-line="' + ln.lineNum + '" title="Línea muy larga truncada visualmente · Clic para copiar línea completa">… (+' + MMF.formatBytes(omitted) + ' · Copiar)</button>';
        } else {
          codeHtml = MMF.escapeHtml(ltTxt);
        }
        linesHtml[i] =
          '<div class="mmf-line mmf-lt-line" data-line-num="' + ln.lineNum + '">' +
          '<span class="mmf-ln">' + ln.lineNum + '</span>' +
          '<span class="mmf-code">' + codeHtml + '</span>' +
          '</div>';
      }

      var prevBtns = slice.hasPrev
        ? '<button type="button" class="btn btn-xs js-lt-top" title="Volver a la línea 1">Inicio</button>' +
          '<button type="button" class="btn btn-xs js-lt-prev" title="Cargar bloque anterior">-300</button>'
        : '';
      var moreBtn = slice.hasMore
        ? '<button type="button" class="btn btn-xs js-lt-more" title="Cargar 300 líneas más">Cargar +300</button>'
        : '';

      var footerHtml = slice.hasMore
        ? '<div class="large-trace-footer">' +
          '<button type="button" class="btn btn-sm js-lt-more">Cargar +300 líneas</button>' +
          '<button type="button" class="btn btn-sm js-lt-more-big">Cargar +1500 líneas</button>' +
          (slice.hasPrev ? '<button type="button" class="btn btn-sm js-lt-top">Ir al inicio</button>' : '') +
          '</div>'
        : '';

      container.innerHTML =
        '<div class="large-trace-banner">' +
        '<div class="large-trace-info">' +
        '<span class="large-trace-title">Traza grande · Modo ligero activo</span>' +
        '<span class="large-trace-meta">' + MMF.escapeHtml(infoMeta) + '</span>' +
        '</div>' +
        '<div class="large-trace-actions">' +
        prevBtns +
        moreBtn +
        '<span class="large-trace-goto-wrap">' +
        '<input type="number" class="input large-trace-goto js-lt-goto-input" min="1" max="' + slice.totalLines + '" placeholder="Línea..." aria-label="Ir a línea">' +
        '<button type="button" class="btn btn-xs js-lt-goto-btn">Ir</button>' +
        '</span>' +
        '<button type="button" class="btn btn-xs btn-primary js-lt-force-full" title="Parsear y colorear toda la traza (puede tardar en trazas muy grandes)">Analizar completo</button>' +
        '</div>' +
        '</div>' +
        '<div class="mmf-lt-lines">' + linesHtml.join('') + '</div>' +
        footerHtml;

      var topBtns = container.querySelectorAll('.js-lt-top');
      for (var t = 0; t < topBtns.length; t++) {
        topBtns[t].addEventListener('click', function () {
          if (typeof cb.onGoToTop === 'function') cb.onGoToTop();
        });
      }
      var prevEls = container.querySelectorAll('.js-lt-prev');
      for (var p = 0; p < prevEls.length; p++) {
        prevEls[p].addEventListener('click', function () {
          if (typeof cb.onLoadPrev === 'function') cb.onLoadPrev();
        });
      }
      var moreEls = container.querySelectorAll('.js-lt-more');
      for (var m = 0; m < moreEls.length; m++) {
        moreEls[m].addEventListener('click', function () {
          if (typeof cb.onLoadMore === 'function') cb.onLoadMore(300);
        });
      }
      var ltCopyBtns = container.querySelectorAll('.js-lt-copy-line');
      for (var lci = 0; lci < ltCopyBtns.length; lci++) {
        ltCopyBtns[lci].addEventListener('click', function () {
          var lnNum = parseInt(this.getAttribute('data-lt-line'), 10);
          var one = MMF.largeTrace.getLineSlice(state.raw, state.lineStarts, lnNum, 1);
          var fullLn = one && one.lines && one.lines[0] ? one.lines[0].text : '';
          if (fullLn) {
            MMF.copyToClipboard(fullLn).then(function () {
              if (_options.onToast) _options.onToast('Línea ' + lnNum + ' copiada completa');
            });
          }
        });
      }

      var bigEls = container.querySelectorAll('.js-lt-more-big');
      for (var b = 0; b < bigEls.length; b++) {
        bigEls[b].addEventListener('click', function () {
          if (typeof cb.onLoadMore === 'function') cb.onLoadMore(1500);
        });
      }
      var gotoInp = container.querySelector('.js-lt-goto-input');
      var gotoBtn = container.querySelector('.js-lt-goto-btn');
      function triggerGoto() {
        if (!gotoInp || typeof cb.onGotoLine !== 'function') return;
        var num = parseInt(gotoInp.value, 10);
        if (!isNaN(num) && num >= 1) cb.onGotoLine(num);
      }
      if (gotoBtn) gotoBtn.addEventListener('click', triggerGoto);
      if (gotoInp) {
        gotoInp.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            triggerGoto();
          }
        });
      }
      var fullBtn = container.querySelector('.js-lt-force-full');
      if (fullBtn) {
        fullBtn.addEventListener('click', function () {
          if (typeof cb.onForceFull === 'function') cb.onForceFull();
        });
      }
      notifyBookmarksChange();
    }

    function highlightLargeTraceSearch(container, query, opts, activeLineNum) {
      if (!container) return;
      MMF.clearDomMarks(container);
      var prev = container.querySelectorAll('.mmf-lt-line.is-search-match, .mmf-lt-line.is-search-active');
      for (var i = 0; i < prev.length; i++) {
        prev[i].classList.remove('is-search-match', 'is-search-active');
      }

      var q = String(query || '').trim();
      var regex = q ? MMF.buildHighlightRegex(q, opts || {}) : null;
      var lines = container.querySelectorAll('.mmf-lt-line');
      var activeEl = null;

      for (var j = 0; j < lines.length; j++) {
        var lineEl = lines[j];
        var num = parseInt(lineEl.getAttribute('data-line-num') || '0', 10);
        var codeEl = lineEl.querySelector('.mmf-code');
        if (regex && codeEl) {
          regex.lastIndex = 0;
          if (regex.test(codeEl.textContent || '')) {
            lineEl.classList.add('is-search-match');
            regex.lastIndex = 0;
            MMF.applyDomMarks(codeEl, regex);
          }
        }
        if (activeLineNum && num === activeLineNum) {
          lineEl.classList.add('is-search-active');
          activeEl = lineEl;
        }
      }

      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    return {
      render: render,
      renderLargeTrace: renderLargeTrace,
      highlightLargeTraceSearch: highlightLargeTraceSearch,
      expandAll: expandAll,
      collapseAll: collapseAll,
      collapseToLevel: collapseToLevel,
      revealAndSelectNode: revealAndSelectNode,
      selectNode: selectNode,
      applySearchHighlight: applySearchHighlight,
      toggleBookmarkAtCurrent: toggleBookmarkAtCurrent,
      jumpBookmark: jumpBookmark,
      clearBookmarks: clearBookmarks,
      getBookmarkCount: getBookmarkCount,
      getAncestorChain: getAncestorChain,
      getActiveBlockNode: getActiveBlockNode,
      resetState: resetState
    };
  })();
})(window);
