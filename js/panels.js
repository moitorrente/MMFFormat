(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Right-hand Analysis Panel controller with 2 focused tabs:
   * - Campos: compact search/filter + live warnings + 2-col interactive key/value table (badge left inline + click value to copy)
   * - Extractor: automatic entity extraction + sortable/exportable tabular datasets
   */
  MMF.panels = (function () {
    var _traceAst = null;
    var _analysis = null;
    var _selectedNode = null;
    var _activeTab = 'fields';
    var _viewFilter = 'all';
    var _watchOnly = false;
    var FIELDS_RENDER_STEP = 250;
    var TABLE_RENDER_STEP = 200;
    var _hideXmlAttrs = false;
    var _sourceFilter = 'all';
    var _onlyAlerts = false;
    var _bizErrIdx = 0;
    var _lastBizErrCount = 0;
    var _fieldsRenderLimit = FIELDS_RENDER_STEP;
    var _lastFieldsKey = '';
    var _lastVisibleFields = [];
    var _kbdFieldIdx = -1;
    var _warningsExpanded = false;
    var _previewedBinIds = {};
    var _previewBlobUrls = {};

    function revokeBinPreviewUrl(nodeId) {
      var u = _previewBlobUrls[nodeId];
      if (u && typeof URL !== 'undefined' && URL.revokeObjectURL) {
        try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ }
      }
      delete _previewBlobUrls[nodeId];
    }

    function clearAllBinPreviews() {
      var keys = Object.keys(_previewBlobUrls);
      for (var i = 0; i < keys.length; i++) revokeBinPreviewUrl(keys[i]);
      _previewedBinIds = {};
    }

    function collectBinaryNodes(ast) {
      var out = [];
      if (!ast || !ast.nodeMap) return out;
      var ids = Object.keys(ast.nodeMap);
      for (var i = 0; i < ids.length; i++) {
        var n = ast.nodeMap[ids[i]];
        if (n && n.base64Candidate && n.base64Candidate.isBinary) {
          out.push(n);
        }
      }
      return out;
    }

    function buildBinFilename(node, info) {
      var rawName = (node && (node.name || node.key)) || 'documento';
      var base = String(rawName).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'documento';
      var ext = (info && info.ext) ? String(info.ext).toLowerCase() : 'bin';
      var suffix = '.' + ext;
      if (base.toLowerCase().slice(-suffix.length) !== suffix) base += suffix;
      return base;
    }

    function normWatchKey(key) {
      return String(key || '').trim().toLowerCase();
    }

    function getWatchedSet() {
      var list = MMF.storage && MMF.storage.getWatchedFields ? MMF.storage.getWatchedFields() : [];
      var set = {};
      for (var i = 0; i < list.length; i++) set[list[i]] = true;
      return set;
    }
    var _callbacks = {
      onRevealNode: null,
      onToast: null,
      onSearchChange: null,
      onTabChange: null,
      getIndent: function () {
        return '  ';
      }
    };

    var _searchState = {
      query: '',
      mode: 'text',
      caseSensitive: false,
      useRegex: false,
      filterOnly: false,
      result: null,
      activeIdx: -1
    };

    var _tableState = {
      datasetIdx: 0,
      sortCol: null,
      sortAsc: true,
      filterText: '',
      flatten: false
    };
    var _collapsedGroups = {};
    var _tableModalBound = false;

    function init(callbacks) {
      if (callbacks) {
        if (typeof callbacks.onRevealNode === 'function') _callbacks.onRevealNode = callbacks.onRevealNode;
        if (typeof callbacks.onToast === 'function') _callbacks.onToast = callbacks.onToast;
        if (typeof callbacks.onSearchChange === 'function') _callbacks.onSearchChange = callbacks.onSearchChange;
        if (typeof callbacks.onTabChange === 'function') _callbacks.onTabChange = callbacks.onTabChange;
        if (typeof callbacks.getIndent === 'function') _callbacks.getIndent = callbacks.getIndent;
        if (typeof callbacks.onExpandViewer === 'function') _callbacks.onExpandViewer = callbacks.onExpandViewer;
      }

      var tabButtons = document.querySelectorAll('.analysis-tab-btn');
      for (var i = 0; i < tabButtons.length; i++) {
        tabButtons[i].addEventListener('click', function () {
          setActiveTab(this.getAttribute('data-tab'));
        });
      }
    }

    function setActiveTab(tabName) {
      _activeTab = tabName;
      var btns = document.querySelectorAll('.analysis-tab-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('is-active', btns[i].getAttribute('data-tab') === tabName);
      }
      var panes = document.querySelectorAll('.analysis-tab-pane');
      for (var j = 0; j < panes.length; j++) {
        panes[j].classList.toggle('is-active', panes[j].getAttribute('data-pane') === tabName);
      }
      if (typeof _callbacks.onTabChange === 'function') {
        _callbacks.onTabChange(_activeTab);
      }
    }

    function setViewFilter(viewFilter) {
      _viewFilter = viewFilter || 'all';
      renderFieldsList();
    }

    function updateData(traceAst, analysis, viewFilter) {
      clearAllBinPreviews();
      _traceAst = traceAst;
      _analysis = analysis;
      if (viewFilter !== undefined) {
        _viewFilter = viewFilter || 'all';
        _sourceFilter = 'all';
      }
      _onlyAlerts = false;
      _bizErrIdx = 0;
      _lastBizErrCount = 0;
      _fieldsRenderLimit = FIELDS_RENDER_STEP;
      _lastFieldsKey = '';
      _selectedNode = null;
      _warningsExpanded = !!(traceAst && traceAst.warnings && traceAst.warnings.length > 0 && traceAst.warnings.length <= 5);
      _tableState = { datasetIdx: 0, sortCol: null, sortAsc: true, filterText: '', flatten: false, hiddenCols: {}, renderLimit: TABLE_RENDER_STEP };

      renderFieldsPane();
      renderExtractorPane();

      if (_searchState.query.trim()) {
        runSearch(false);
      }
    }

    function resetTransientState() {
      _searchState = {
        query: '',
        mode: 'text',
        caseSensitive: false,
        useRegex: false,
        filterOnly: false,
        result: null,
        activeIdx: -1
      };
      _watchOnly = false;
      _sourceFilter = 'all';
      _onlyAlerts = false;
      _bizErrIdx = 0;
      _lastBizErrCount = 0;
      _collapsedGroups = {};
      _selectedNode = null;
      _fieldsRenderLimit = FIELDS_RENDER_STEP;
      _lastFieldsKey = '';
      _tableState = { datasetIdx: 0, sortCol: null, sortAsc: true, filterText: '', flatten: false, hiddenCols: {}, renderLimit: TABLE_RENDER_STEP };

      var tableModal = document.getElementById('modal-table');
      if (tableModal) tableModal.classList.remove('is-open');
    }

    // 1. CAMPOS
    function renderFieldsPane() {
      var pane = document.getElementById('pane-fields');
      if (!pane) return;

      if (!_analysis || !_traceAst || _traceAst.segments.length === 0) {
        pane.innerHTML = '<div class="panel-empty">Sin campos</div>';
        updateTabBadge('fields', '');
        return;
      }

      var fields = _analysis.fields || [];
      updateTabBadge('fields', fields.length > 0 ? String(fields.length) : '');

      pane.innerHTML =
        '<div class="fields-pane-layout">' +
        renderSearchControlsHtml() +
        '<div id="mmf-warnings-slot"></div>' +
        '<div id="mmf-fields-table-wrap" class="fields-table-wrap"></div>' +
        '</div>';

      bindSearchEvents();
      renderWarningsBanner();
      renderFieldsList();
    }

    function renderSearchControlsHtml() {
      function scopeOpt(mode, label) {
        var sel = _searchState.mode === mode ? ' selected' : '';
        return '<option value="' + mode + '"' + sel + '>' + label + '</option>';
      }
      return (
        '<div class="fields-search-sticky">' +
        '<div class="search-box">' +
        '<span class="search-box-icon" aria-hidden="true">' + MMF.icons.search + '</span>' +
        '<input type="text" id="mmf-search-input" class="search-box-input" placeholder="Buscar..." value="' + MMF.escapeHtml(_searchState.query) + '">' +
        '<span id="mmf-search-count" class="search-inline-count"></span>' +
        '<select id="mmf-search-scope" class="search-scope-select" aria-label="Ámbito de búsqueda" title="Ámbito de búsqueda">' +
        scopeOpt('text', 'Todo') +
        scopeOpt('key', 'Claves') +
        scopeOpt('value', 'Valores') +
        scopeOpt('path', 'Ruta') +
        '</select>' +
        '<button type="button" id="mmf-search-case" class="search-icon-btn' + (_searchState.caseSensitive ? ' is-active' : '') + '" title="Distinguir mayúsculas/minúsculas">Aa</button>' +
        '<button type="button" id="mmf-search-regex" class="search-icon-btn' + (_searchState.useRegex ? ' is-active' : '') + '" title="Buscar con expresión regular (Regex)">.*</button>' +
        '<button type="button" id="mmf-search-filter" class="search-icon-btn search-filter-btn' + (_searchState.filterOnly ? ' is-active' : '') + '" title="Oculta en el visor las líneas que no coinciden con la búsqueda" hidden>Solo</button>' +
        '<button type="button" id="mmf-search-prev" class="search-icon-btn" title="Coincidencia anterior" aria-label="Coincidencia anterior" hidden>' + MMF.icons.arrowUp + '</button>' +
        '<button type="button" id="mmf-search-next" class="search-icon-btn" title="Siguiente coincidencia" aria-label="Siguiente coincidencia" hidden>' + MMF.icons.arrowDown + '</button>' +
        '<button type="button" id="mmf-search-clear" class="search-icon-btn" title="Limpiar búsqueda" aria-label="Limpiar búsqueda" hidden>' + MMF.icons.close + '</button>' +
        '</div>' +
        '<div id="mmf-search-error" class="search-error"></div>' +
        '<div id="mmf-fields-filter-row" class="fields-filter-row" hidden>' +
        '<div id="mmf-fields-extra-bar" class="fields-extra-bar" hidden></div>' +
        '<div class="search-sub-actions" hidden>' +
        '<button type="button" id="mmf-hide-attrs" class="src-filter-pill' + (_hideXmlAttrs ? ' is-active' : '') + '" title="Ocultar atributos XML (@attr)" hidden>Sin @</button>' +
        '<button type="button" id="mmf-watch-only" class="src-filter-pill watch-filter-btn' + (_watchOnly ? ' is-active' : '') + '" title="Mostrar solo campos fijados con chincheta" hidden>' + MMF.icons.pinFilled + ' <span>0</span></button>' +
        '<button type="button" id="mmf-copy-visible-fields" class="only-matches-btn" title="Copiar todos los campos visibles como CLAVE=VALOR" hidden>Copiar</button>' +
        '<button type="button" id="mmf-clear-all-filters" class="only-matches-btn" title="Limpiar todos los filtros activos" hidden>× Limpiar</button>' +
        '</div>' +
        '</div>' +
        '</div>'
      );
    }

    function bindSearchEvents() {
      var inp = document.getElementById('mmf-search-input');
      var scopeSelect = document.getElementById('mmf-search-scope');
      var caseBtn = document.getElementById('mmf-search-case');
      var regexBtn = document.getElementById('mmf-search-regex');
      var hideAttrsBtn = document.getElementById('mmf-hide-attrs');
      var filtBtn = document.getElementById('mmf-search-filter');
      var watchBtn = document.getElementById('mmf-watch-only');
      var copyVisBtn = document.getElementById('mmf-copy-visible-fields');
      var clearAllFiltersBtn = document.getElementById('mmf-clear-all-filters');
      var clearBtn = document.getElementById('mmf-search-clear');
      var prevBtn = document.getElementById('mmf-search-prev');
      var nextBtn = document.getElementById('mmf-search-next');
      if (!inp) return;

      function setKbdFocusRow(nextIdx) {
        var wrapEl = document.getElementById('mmf-fields-table-wrap');
        if (!wrapEl) return;
        var rows = wrapEl.querySelectorAll('tr.field-row');
        for (var r = 0; r < rows.length; r++) rows[r].classList.remove('is-kbd-focus');
        if (nextIdx < 0 || rows.length === 0) {
          _kbdFieldIdx = -1;
          return;
        }
        _kbdFieldIdx = Math.min(nextIdx, rows.length - 1);
        var activeRow = rows[_kbdFieldIdx];
        if (activeRow) {
          activeRow.classList.add('is-kbd-focus');
          activeRow.scrollIntoView({ block: 'nearest' });
        }
      }

      inp.addEventListener(
        'input',
        MMF.debounce(function () {
          _searchState.query = inp.value;
          _kbdFieldIdx = -1;
          runSearch(false);
        }, 120)
      );
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setKbdFocusRow(_kbdFieldIdx + 1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (_kbdFieldIdx > 0) setKbdFocusRow(_kbdFieldIdx - 1);
          else setKbdFocusRow(-1);
          return;
        }
        if (e.key === 'Escape') {
          if (_kbdFieldIdx >= 0) {
            e.preventDefault();
            e.stopPropagation();
            setKbdFocusRow(-1);
            return;
          }
          if (inp.value) {
            e.preventDefault();
            e.stopPropagation();
            inp.value = '';
            _searchState.query = '';
            _searchState.filterOnly = false;
            if (filtBtn) filtBtn.classList.remove('is-active');
            runSearch(false);
            return;
          }
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (_kbdFieldIdx >= 0) {
            var wrapEl = document.getElementById('mmf-fields-table-wrap');
            var activeRow = wrapEl ? wrapEl.querySelector('tr.field-row.is-kbd-focus') : null;
            if (activeRow) {
              if (e.ctrlKey || e.metaKey) {
                var valEl = activeRow.querySelector('.field-val-text');
                var keyEl = activeRow.querySelector('.field-key-name');
                var valTxt = valEl ? valEl.textContent : '';
                if (valTxt !== '') {
                  MMF.copyToClipboard(valTxt).then(function () {
                    if (_callbacks.onToast) _callbacks.onToast('Valor de "' + (keyEl ? keyEl.textContent : 'campo') + '" copiado');
                  });
                }
              } else {
                var nId = activeRow.getAttribute('data-node-id');
                if (nId && _callbacks.onRevealNode) {
                  _callbacks.onRevealNode(nId, { keepTab: true, fromPanel: true });
                }
              }
              return;
            }
          }
          if (e.shiftKey) navigateMatch(-1);
          else navigateMatch(1);
        }
      });

      if (scopeSelect) {
        scopeSelect.addEventListener('change', function () {
          _searchState.mode = scopeSelect.value || 'text';
          runSearch(false);
        });
      }

      caseBtn.addEventListener('click', function () {
        _searchState.caseSensitive = !_searchState.caseSensitive;
        caseBtn.classList.toggle('is-active', _searchState.caseSensitive);
        runSearch(false);
      });

      regexBtn.addEventListener('click', function () {
        _searchState.useRegex = !_searchState.useRegex;
        regexBtn.classList.toggle('is-active', _searchState.useRegex);
        runSearch(false);
      });

      if (hideAttrsBtn) {
        hideAttrsBtn.addEventListener('click', function () {
          _hideXmlAttrs = !_hideXmlAttrs;
          hideAttrsBtn.classList.toggle('is-active', _hideXmlAttrs);
          renderFieldsList();
        });
      }

      filtBtn.addEventListener('click', function () {
        _searchState.filterOnly = !_searchState.filterOnly;
        filtBtn.classList.toggle('is-active', _searchState.filterOnly);
        applySearchToViewer();
        notifyExternalSearchChange();
      });

      if (watchBtn) {
        watchBtn.addEventListener('click', function () {
          _watchOnly = !_watchOnly;
          watchBtn.classList.toggle('is-active', _watchOnly);
          renderFieldsList();
        });
      }

      if (copyVisBtn) {
        copyVisBtn.addEventListener('click', function () {
          if (!_lastVisibleFields || _lastVisibleFields.length === 0) return;
          var lines = _lastVisibleFields.map(function (f) {
            return f.key + '=' + f.displayValue;
          });
          MMF.copyToClipboard(lines.join('\n')).then(function () {
            if (_callbacks.onToast) {
              _callbacks.onToast(_lastVisibleFields.length + (_lastVisibleFields.length === 1 ? ' campo copiado' : ' campos copiados'));
            }
          });
        });
      }

      if (clearAllFiltersBtn) {
        clearAllFiltersBtn.addEventListener('click', function () {
          _searchState.query = '';
          _searchState.filterOnly = false;
          _watchOnly = false;
          _onlyAlerts = false;
          _sourceFilter = 'all';
          _hideXmlAttrs = false;
          if (inp) inp.value = '';
          runSearch(false);
        });
      }

      clearBtn.addEventListener('click', function () {
        inp.value = '';
        _searchState.query = '';
        _searchState.filterOnly = false;
        filtBtn.classList.remove('is-active');
        runSearch(false);
      });

      prevBtn.addEventListener('click', function () {
        navigateMatch(-1);
      });
      nextBtn.addEventListener('click', function () {
        navigateMatch(1);
      });
    }

    function notifyExternalSearchChange() {
      if (typeof _callbacks.onSearchChange === 'function') {
        _callbacks.onSearchChange(getSearchStateSnapshot());
      }
    }

    function getSearchStateSnapshot() {
      var res = _searchState.result;
      var list = (res && res.matchList) || [];
      return {
        query: _searchState.query,
        caseSensitive: _searchState.caseSensitive,
        useRegex: _searchState.useRegex,
        filterOnly: _searchState.filterOnly,
        total: list.length,
        activeIdx: _searchState.activeIdx,
        error: (res && res.error) || ''
      };
    }

    function renderLargeTraceNotice(info, onForceFull) {
      clearAllBinPreviews();
      _traceAst = null;
      _analysis = null;
      _selectedNode = null;
      updateTabBadge('fields', '');
      updateTabBadge('extractor', '');

      var sizeStr = MMF.formatBytes((info && info.bytes) || 0);
      var linesStr = info && info.lines ? info.lines : 0;
      var noticeHtml =
        '<div class="large-trace-panel-notice">' +
        '<div class="large-trace-panel-notice-title">Modo ligero activo (' + MMF.escapeHtml(sizeStr) + ' · ' + linesStr + ' líneas)</div>' +
        '<div class="large-trace-panel-notice-desc">El análisis completo de campos y entidades se pausa en trazas grandes para evitar bloqueos. Usa <strong>Ctrl+F</strong> para buscar en todo el texto o pulsa el botón para analizarla igualmente.</div>' +
        '<button type="button" class="btn btn-sm btn-primary js-panel-force-full">Analizar completo</button>' +
        '</div>';

      ['pane-fields', 'pane-extractor'].forEach(function (paneId) {
        var el = document.getElementById(paneId);
        if (!el) return;
        el.innerHTML = noticeHtml;
        var btn = el.querySelector('.js-panel-force-full');
        if (btn && typeof onForceFull === 'function') {
          btn.addEventListener('click', onForceFull);
        }
      });
    }

    function renderWarningsBanner() {
      var slot = document.getElementById('mmf-warnings-slot');
      if (!slot || !_traceAst) return;
      var warnings = _traceAst.warnings || [];
      if (warnings.length === 0) {
        slot.innerHTML = '';
        return;
      }

      var itemsHtml = _warningsExpanded
        ? '<div class="warnings-banner-list">' +
          warnings
            .map(function (w) {
              var badgeCls = w.severity === 'error' ? 'badge-err' : 'badge-warn';
              return (
                '<button type="button" class="warning-item-btn js-jump-node" data-node-id="' + (w.nodeId || '') + '">' +
                '<span class="mmf-inline-badge ' + badgeCls + '">L' + w.line + ':C' + w.col + '</span>' +
                '<span class="warning-item-msg">' + MMF.escapeHtml(w.message) + '</span>' +
                '</button>'
              );
            })
            .join('') +
          '</div>'
        : '';

      slot.innerHTML =
        '<div class="warnings-banner">' +
        '<button type="button" id="btn-toggle-warnings" class="warnings-banner-head">' +
        '<span class="mmf-inline-badge badge-warn">' + warnings.length + ' aviso' + (warnings.length === 1 ? '' : 's') + ' de sintaxis</span>' +
        '<span class="warnings-banner-toggle">' + (_warningsExpanded ? 'Ocultar ▲' : 'Mostrar ▼') + '</span>' +
        '</button>' +
        itemsHtml +
        '</div>';

      document.getElementById('btn-toggle-warnings').addEventListener('click', function () {
        _warningsExpanded = !_warningsExpanded;
        renderWarningsBanner();
      });
      bindJumpButtons(slot);
    }

    function matchesViewFilter(field) {
      if (_viewFilter === 'all') return true;
      if (_viewFilter === 'xml') return field.source.indexOf('XML') === 0;
      if (_viewFilter === 'json') return field.source.indexOf('JSON') === 0;
      if (_viewFilter === 'csv') return field.source.indexOf('CSV') === 0;
      if (_viewFilter === 'http-log') {
        return (
          field.source === 'HTTP' ||
          field.source === 'Log' ||
          field.source === 'Query' ||
          field.source === 'Stack' ||
          field.source.indexOf('SQL') === 0 ||
          field.source.indexOf('KV') === 0
        );
      }
      return true;
    }

    function matchesFieldAttrFilter(field) {
      if (_hideXmlAttrs && field.key && field.key.charAt(0) === '@' && field.source && field.source.indexOf('XML') === 0) {
        return false;
      }
      return true;
    }

    function getFilteredFields(baseFields, watchedSet) {
      var q = (_searchState.query || '').trim();
      var filtered;

      if (!q) {
        filtered = baseFields.slice();
      } else {
        var res = _searchState.result;
        var matchIds = res && res.matchNodeIds ? res.matchNodeIds : new Set();
        var cs = _searchState.caseSensitive;
        var mode = _searchState.mode;
        var needle = cs ? q : q.toLowerCase();
        var regex = null;
        if (_searchState.useRegex) {
          try {
            regex = new RegExp(q, cs ? '' : 'i');
          } catch (e) {
            regex = null;
          }
        }

        function txtMatch(s) {
          if (s === null || s === undefined) return false;
          var str = String(s);
          if (regex) return regex.test(str);
          return (cs ? str : str.toLowerCase()).indexOf(needle) !== -1;
        }

        filtered = baseFields.filter(function (f) {
          if (f.linkedNodeIds) {
            for (var i = 0; i < f.linkedNodeIds.length; i++) {
              if (matchIds.has(f.linkedNodeIds[i])) return true;
            }
          }
          if (mode === 'path') {
            if (q.charAt(0) === '$' || q.charAt(0) === '/') return false;
            return txtMatch(f.path);
          }
          if (mode === 'key') return txtMatch(f.key);
          if (mode === 'value') return txtMatch(f.displayValue);
          return txtMatch(f.key) || txtMatch(f.displayValue) || txtMatch(f.context);
        });
      }

      if (_watchOnly) {
        filtered = filtered.filter(function (f) {
          return !!watchedSet[normWatchKey(f.key)];
        });
      }

      var pinned = [];
      var rest = [];
      for (var k = 0; k < filtered.length; k++) {
        if (watchedSet[normWatchKey(filtered[k].key)]) pinned.push(filtered[k]);
        else rest.push(filtered[k]);
      }
      return pinned.concat(rest);
    }

    function renderFieldsList() {
      var wrap = document.getElementById('mmf-fields-table-wrap');
      var countEl = document.getElementById('mmf-search-count');
      var errEl = document.getElementById('mmf-search-error');
      if (!wrap) return;

      var res = _searchState.result;
      if (errEl) errEl.textContent = (res && res.error) || '';

      var viewFields = ((_analysis && _analysis.fields) || []).filter(matchesViewFilter);
      var hasXmlAttrFields = false;
      for (var vIdx = 0; vIdx < viewFields.length; vIdx++) {
        var vfItem = viewFields[vIdx];
        if (vfItem.key && vfItem.key.charAt(0) === '@' && vfItem.source && vfItem.source.indexOf('XML') === 0) {
          hasXmlAttrFields = true;
          break;
        }
      }
      var fieldOriginBucket = MMF.fieldOriginBucket;
      var isBusinessErrorField = MMF.isBusinessErrorField;

      var baseFieldsBeforeSrc = (_hideXmlAttrs && hasXmlAttrFields) ? viewFields.filter(matchesFieldAttrFilter) : viewFields;
      var srcCounts = Object.create(null);
      var srcOrder = [];
      var bizErrFields = [];
      for (var sf = 0; sf < baseFieldsBeforeSrc.length; sf++) {
        var bItem = baseFieldsBeforeSrc[sf];
        var bucket = fieldOriginBucket(bItem.source);
        if (!srcCounts[bucket]) { srcCounts[bucket] = 0; srcOrder.push(bucket); }
        srcCounts[bucket] += 1;
        if (isBusinessErrorField(bItem)) bizErrFields.push(bItem);
      }
      if (_sourceFilter !== 'all' && !srcCounts[_sourceFilter]) _sourceFilter = 'all';
      if (bizErrFields.length !== _lastBizErrCount) {
        _lastBizErrCount = bizErrFields.length;
        _bizErrIdx = 0;
      }
      if (bizErrFields.length === 0) {
        _onlyAlerts = false;
        _bizErrIdx = 0;
      } else if (_bizErrIdx >= bizErrFields.length) {
        _bizErrIdx = 0;
      }

      var extraBarEl = document.getElementById('mmf-fields-extra-bar');
      if (extraBarEl) {
        var extraParts = [];
        if (srcOrder.length > 1) {
          var pillsHtml = '<button type="button" class="src-filter-pill' + (_sourceFilter === 'all' ? ' is-active' : '') + '" data-src-filter="all">Todo</button>';
          for (var so = 0; so < srcOrder.length; so++) {
            var sName = srcOrder[so];
            pillsHtml += '<button type="button" class="src-filter-pill' + (_sourceFilter === sName ? ' is-active' : '') + '" data-src-filter="' + sName + '">' + sName + ' ' + srcCounts[sName] + '</button>';
          }
          extraParts.push('<div class="fields-src-filter-bar" role="group" aria-label="Filtrar por origen">' + pillsHtml + '</div>');
        }
        if (bizErrFields.length > 0) {
          var curErr = bizErrFields[_bizErrIdx];
          var errLabel = bizErrFields.length === 1
            ? '⚠ 1 alerta (' + MMF.escapeHtml(curErr.key) + ')'
            : '⚠ ' + (_bizErrIdx + 1) + '/' + bizErrFields.length + ' alertas (' + MMF.escapeHtml(curErr.key) + ')';
          extraParts.push(
            '<div class="fields-biz-err-group">' +
            '<button type="button" class="fields-biz-err-pill js-jump-biz-err" title="' + MMF.escapeHtml(curErr.key + ' = ' + curErr.displayValue + ' (clic para ir / siguiente)') + '">' +
            errLabel +
            '</button>' +
            '<button type="button" class="src-filter-pill js-only-alerts' + (_onlyAlerts ? ' is-active' : '') + '" title="Mostrar solo campos con alerta de negocio">Solo alertas</button>' +
            '</div>'
          );
        }
        extraBarEl.hidden = extraParts.length === 0;
        extraBarEl.innerHTML = extraParts.join('');
        extraBarEl.onclick = function (ev) {
          var sfBtn = ev.target.closest('[data-src-filter]');
          if (sfBtn) {
            _sourceFilter = sfBtn.getAttribute('data-src-filter') || 'all';
            renderFieldsList();
            return;
          }
          var onlyAlertsBtn = ev.target.closest('.js-only-alerts');
          if (onlyAlertsBtn) {
            _onlyAlerts = !_onlyAlerts;
            renderFieldsList();
            return;
          }
          var errBtn = ev.target.closest('.js-jump-biz-err');
          if (errBtn && bizErrFields.length > 0) {
            var targetErr = bizErrFields[_bizErrIdx];
            if (targetErr && targetErr.nodeId && _callbacks.onRevealNode) {
              _callbacks.onRevealNode(targetErr.nodeId, { keepTab: true, fromPanel: true });
            }
            if (bizErrFields.length > 1) {
              _bizErrIdx = (_bizErrIdx + 1) % bizErrFields.length;
              var nextErr = bizErrFields[_bizErrIdx];
              errBtn.textContent = '⚠ ' + (_bizErrIdx + 1) + '/' + bizErrFields.length + ' alertas (' + nextErr.key + ')';
              errBtn.title = nextErr.key + ' = ' + nextErr.displayValue + ' (clic para ir / siguiente)';
            }
          }
        };
      }

      var baseFields = _sourceFilter === 'all'
        ? baseFieldsBeforeSrc
        : baseFieldsBeforeSrc.filter(function (f) { return fieldOriginBucket(f.source) === _sourceFilter; });
      if (_onlyAlerts) {
        baseFields = baseFields.filter(function (f) { return isBusinessErrorField(f); });
      }
      var watchedSet = getWatchedSet();
      var visibleFields = getFilteredFields(baseFields, watchedSet);
      var watchedInBase = 0;
      for (var wIdx = 0; wIdx < baseFields.length; wIdx++) {
        if (watchedSet[normWatchKey(baseFields[wIdx].key)]) watchedInBase++;
      }

      var qTrim = _searchState.query.trim();
      _lastVisibleFields = visibleFields;
      _kbdFieldIdx = -1;
      var hideAttrsBtn = document.getElementById('mmf-hide-attrs');
      var searchFilterBtn = document.getElementById('mmf-search-filter');
      var watchOnlyBtn = document.getElementById('mmf-watch-only');
      var copyVisBtn = document.getElementById('mmf-copy-visible-fields');
      var clearAllFiltersBtn = document.getElementById('mmf-clear-all-filters');
      var clearSearchBtn = document.getElementById('mmf-search-clear');
      var prevSearchBtn = document.getElementById('mmf-search-prev');
      var nextSearchBtn = document.getElementById('mmf-search-next');
      var filterRowEl = document.getElementById('mmf-fields-filter-row');
      var subActionsEl = filterRowEl ? filterRowEl.querySelector('.search-sub-actions') : null;

      if (clearSearchBtn) clearSearchBtn.hidden = !qTrim;
      if (prevSearchBtn) prevSearchBtn.hidden = !qTrim;
      if (nextSearchBtn) nextSearchBtn.hidden = !qTrim;

      if (hideAttrsBtn) {
        var showHideAttrs = hasXmlAttrFields && (_sourceFilter === 'all' || _sourceFilter === 'XML');
        hideAttrsBtn.hidden = !showHideAttrs;
        hideAttrsBtn.classList.toggle('is-active', _hideXmlAttrs);
      }
      if (searchFilterBtn) {
        searchFilterBtn.hidden = !qTrim && !_searchState.filterOnly;
        searchFilterBtn.classList.toggle('is-active', _searchState.filterOnly);
      }
      if (watchOnlyBtn) {
        watchOnlyBtn.innerHTML = MMF.icons.pinFilled + ' <span>' + watchedInBase + '</span>';
        watchOnlyBtn.hidden = watchedInBase === 0 && !_watchOnly;
        watchOnlyBtn.classList.toggle('is-active', _watchOnly);
      }
      var hasActiveFilter = !!(qTrim || _watchOnly || _onlyAlerts || _sourceFilter !== 'all');
      var activeFilterCount =
        (qTrim ? 1 : 0) +
        (_watchOnly ? 1 : 0) +
        (_onlyAlerts ? 1 : 0) +
        (_sourceFilter !== 'all' ? 1 : 0) +
        (_hideXmlAttrs ? 1 : 0) +
        (_searchState.filterOnly ? 1 : 0);
      if (copyVisBtn) {
        copyVisBtn.hidden = !(hasActiveFilter && visibleFields.length > 0);
        copyVisBtn.textContent = 'Copiar (' + visibleFields.length + ')';
      }
      if (clearAllFiltersBtn) {
        clearAllFiltersBtn.hidden = activeFilterCount < 2;
      }
      if (subActionsEl || filterRowEl) {
        var showSubActions =
          (hideAttrsBtn && !hideAttrsBtn.hidden) ||
          (watchOnlyBtn && !watchOnlyBtn.hidden) ||
          (copyVisBtn && !copyVisBtn.hidden) ||
          (clearAllFiltersBtn && !clearAllFiltersBtn.hidden);
        if (subActionsEl) subActionsEl.hidden = !showSubActions;
        var hasExtraBar = !!(extraBarEl && !extraBarEl.hidden);
        if (filterRowEl) filterRowEl.hidden = !(showSubActions || hasExtraBar);
      }

      var matches = (res && res.matchList) || [];

      if (countEl) {
        if (!qTrim) {
          countEl.textContent = baseFields.length + ' campos';
        } else {
          countEl.textContent =
            matches.length > 0 ? (_searchState.activeIdx + 1) + '/' + matches.length : '0/0';
        }
      }

      if (visibleFields.length === 0) {
        wrap.innerHTML =
          '<div class="panel-empty">' +
          (baseFields.length === 0
            ? 'Sin campos'
            : _watchOnly
              ? 'Sin campos fijados'
              : 'Sin resultados') +
          '</div>';
        return;
      }

      var q = (_searchState.query || '').trim();
      var mode = _searchState.mode;
      var hlOpts = {
        caseSensitive: _searchState.caseSensitive,
        useRegex: _searchState.useRegex && mode !== 'path'
      };
      var keyQuery = '';
      if (q && (mode === 'text' || mode === 'key')) {
        keyQuery = _searchState.query;
      } else if (q && mode === 'path') {
        if (q.charAt(0) === '$' || q.charAt(0) === '/') {
          var pm = /([A-Za-z0-9_:-]+)\s*$/.exec(q);
          keyQuery = pm ? pm[1] : '';
        } else {
          keyQuery = q;
        }
      }
      var valQuery = q && (mode === 'text' || mode === 'value') ? _searchState.query : '';

      var lastPinnedIdx = -1;
      for (var p = 0; p < visibleFields.length; p++) {
        if (watchedSet[normWatchKey(visibleFields[p].key)]) lastPinnedIdx = p;
        else break;
      }
      var showDividerAfterLastPinned = lastPinnedIdx >= 0 && lastPinnedIdx < visibleFields.length - 1;

      var keyCounts = Object.create(null);
      for (var kc = 0; kc < visibleFields.length; kc++) {
        var normK = normWatchKey(visibleFields[kc].key);
        keyCounts[normK] = (keyCounts[normK] || 0) + 1;
      }

      var fieldsKey = [_viewFilter, _sourceFilter, _onlyAlerts ? 1 : 0, _hideXmlAttrs ? 1 : 0, _watchOnly ? 1 : 0, qTrim, _searchState.mode, _searchState.caseSensitive ? 1 : 0, _searchState.useRegex ? 1 : 0, _searchState.filterOnly ? 1 : 0].join('\u0001');
      if (fieldsKey !== _lastFieldsKey) {
        _lastFieldsKey = fieldsKey;
        _fieldsRenderLimit = FIELDS_RENDER_STEP;
      }

      var fieldsToRender = visibleFields.length > _fieldsRenderLimit
        ? visibleFields.slice(0, _fieldsRenderLimit)
        : visibleFields;
      var remainingFields = visibleFields.length - fieldsToRender.length;
      var prevScrollTop = wrap.scrollTop || 0;

      function extractImmediateParent(pathStr) {
        var p = String(pathStr || '').trim();
        if (!p) return '';
        var parts = p.split(/[/.>]/).map(function (s) { return s.trim(); }).filter(function (s) {
          return s && s !== '$' && s !== 'ROOT';
        });
        if (parts.length < 2) return '';
        return parts[parts.length - 2];
      }

      var showSrcDot = srcOrder.length > 1 && _sourceFilter === 'all';
      var rowsHtml = fieldsToRender
        .map(function (f, idx) {
          var srcCls = sourceBadgeClass(f.source);
          var shortSrc = shortSourceLabel(f.source);
          var valCls = valueTypeClass(f.valueType);
          var b64Badge = f.isBase64 ? ' <span class="mmf-inline-badge badge-fmt-base64">B64</span>' : '';
          var dupCnt = keyCounts[normWatchKey(f.key)] || 0;
          var titleCtx = (f.context ? f.context + ' · ' : '') + f.path + (dupCnt > 1 ? ' (×' + dupCnt + ')' : '') + ' [' + shortSrc + ']';
          var keyHtml = keyQuery ? MMF.highlightTextHtml(f.key, keyQuery, hlOpts) : MMF.escapeHtml(f.key);
          var valHtml = valQuery ? MMF.highlightTextHtml(f.displayValue, valQuery, hlOpts) : MMF.escapeHtml(f.displayValue);
          var isWatched = !!watchedSet[normWatchKey(f.key)];
          var isBizErr = isBusinessErrorField(f);
          var parentCtx = dupCnt > 1 ? extractImmediateParent(f.path) : '';
          var parentInline = parentCtx ? '<span class="field-parent-inline">' + MMF.escapeHtml(parentCtx) + ' › </span>' : '';
          var srcDotHtml = showSrcDot ? '<span class="field-src-dot ' + srcCls + '" title="' + MMF.escapeHtml(shortSrc) + '"></span>' : '';
          var rowCls = 'field-row' + (isWatched ? ' is-watched' : '') + (isBizErr ? ' is-biz-err' : '') + (showDividerAfterLastPinned && idx === lastPinnedIdx ? ' is-last-watched' : '');

          return (
            '<tr class="' + rowCls + '" data-field-id="' + f.id + '" data-node-id="' + f.nodeId + '">' +
            '<td class="field-key-cell" title="' + MMF.escapeHtml(titleCtx) + '">' +
            '<div class="field-key-inline">' +
            '<button type="button" class="field-watch-btn js-watch-field" title="' + (isWatched ? 'Desfijar campo' : 'Fijar campo arriba en todas las trazas') + '" aria-label="Fijar campo">' + (isWatched ? MMF.icons.pinFilled : MMF.icons.pin) + '</button>' +
            srcDotHtml +
            '<span class="field-key-name mono">' + parentInline + keyHtml + '</span>' +
            '</div>' +
            '</td>' +
            '<td class="field-val-cell" title="Clic para copiar valor">' +
            '<div class="field-val-inner">' +
            '<span class="field-val-text mono ' + valCls + '">' + valHtml + '</span>' +
            b64Badge +
            '<span class="field-copy-cue" aria-hidden="true">' + MMF.icons.copy + '</span>' +
            '</div>' +
            '</td>' +
            '</tr>'
          );
        })
        .join('');

      var loadMoreFieldsHtml = '';
      if (remainingFields > 0) {
        var nextChunk = Math.min(FIELDS_RENDER_STEP, remainingFields);
        loadMoreFieldsHtml =
          '<div class="mmf-load-more-bar">' +
          '<button type="button" class="mmf-load-more-btn js-fields-load-more">Mostrar ' + nextChunk + ' más (quedan ' + remainingFields + ')</button>' +
          (remainingFields > FIELDS_RENDER_STEP
            ? '<button type="button" class="mmf-load-more-link js-fields-load-all">Mostrar todos</button>'
            : '') +
          '</div>';
      }

      wrap.innerHTML =
        '<table class="fields-table">' +
        '<colgroup><col class="field-col-key"><col class="field-col-val"></colgroup>' +
        '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
        loadMoreFieldsHtml;
      if (prevScrollTop > 0) wrap.scrollTop = prevScrollTop;

      var fieldById = {};
      for (var i = 0; i < visibleFields.length; i++) fieldById[visibleFields[i].id] = visibleFields[i];

      function copyFieldValue(fld, valCell) {
        if (!fld) return;
        MMF.copyToClipboard(fld.displayValue).then(function () {
          if (valCell) {
            valCell.classList.add('is-copied');
            var cue = valCell.querySelector('.field-copy-cue');
            if (cue) {
              cue.outerHTML = '<span class="field-copied-pill">✓ Copiado</span>';
            }
            setTimeout(function () {
              if (!valCell.isConnected) return;
              valCell.classList.remove('is-copied');
              var pill = valCell.querySelector('.field-copied-pill');
              if (pill) {
                pill.outerHTML = '<span class="field-copy-cue" aria-hidden="true">' + MMF.icons.copy + '</span>';
              }
            }, 1100);
          }
          if (_callbacks.onToast) _callbacks.onToast('Valor de "' + fld.key + '" copiado');
        });
      }

      wrap.onclick = function (e) {
        if (e.target.closest('.js-fields-load-more')) {
          _fieldsRenderLimit += FIELDS_RENDER_STEP;
          renderFieldsList();
          return;
        }
        if (e.target.closest('.js-fields-load-all')) {
          _fieldsRenderLimit = Infinity;
          renderFieldsList();
          return;
        }
        var watchBtnEl = e.target.closest('.js-watch-field');
        if (watchBtnEl) {
          e.stopPropagation();
          var wRow = watchBtnEl.closest('.field-row');
          var wFld = wRow ? fieldById[wRow.getAttribute('data-field-id')] : null;
          if (wFld && MMF.storage && MMF.storage.toggleWatchedField) {
            var toggleRes = MMF.storage.toggleWatchedField(wFld.key);
            renderFieldsList();
            if (_callbacks.onToast) {
              _callbacks.onToast(toggleRes.watched ? 'Campo "' + wFld.key + '" fijado' : 'Campo "' + wFld.key + '" desfijado');
            }
          }
          return;
        }

        var row = e.target.closest('.field-row');
        if (!row) return;
        var rFieldId = row.getAttribute('data-field-id');
        var rNodeId = row.getAttribute('data-node-id');
        var fld = fieldById[rFieldId];

        markActiveFieldRow(rFieldId, null);
        if (rNodeId && _callbacks.onRevealNode) {
          _callbacks.onRevealNode(rNodeId, { keepTab: true, fromPanel: true });
        }

        // Direct click on value cell copies immediately
        var valCell = e.target.closest('.field-val-cell');
        if (valCell && fld) {
          copyFieldValue(fld, valCell);
        }
      };

      wrap.ondblclick = function (e) {
        var row = e.target.closest('.field-row');
        if (!row) return;
        var fld = fieldById[row.getAttribute('data-field-id')];
        copyFieldValue(fld, row.querySelector('.field-val-cell'));
      };

      if (_selectedNode) {
        syncFieldHighlightOnly(_selectedNode);
      }
    }

    function runSearch(jumpFirst, fromExternal) {
      if (!_traceAst) return;
      var res = MMF.analyzer.search(_traceAst, _searchState.query, {
        mode: _searchState.mode,
        caseSensitive: _searchState.caseSensitive,
        useRegex: _searchState.useRegex
      });
      _searchState.result = res;
      _searchState.activeIdx = res.matchList.length > 0 ? 0 : -1;
      renderFieldsList();
      applySearchToViewer();
      if (jumpFirst && _searchState.activeIdx === 0 && _callbacks.onRevealNode) {
        _callbacks.onRevealNode(res.matchList[0].nodeId, { keepTab: true, fromPanel: true });
      }
      if (!fromExternal) notifyExternalSearchChange();
    }

    function navigateMatch(delta, fromExternal) {
      var list = (_searchState.result && _searchState.result.matchList) || [];
      if (list.length === 0) return;
      _searchState.activeIdx = (_searchState.activeIdx + delta + list.length) % list.length;
      var countEl = document.getElementById('mmf-search-count');
      if (countEl) {
        countEl.textContent = (_searchState.activeIdx + 1) + '/' + list.length;
      }
      applySearchToViewer();
      if (_callbacks.onRevealNode) {
        _callbacks.onRevealNode(list[_searchState.activeIdx].nodeId, { keepTab: true, fromPanel: true });
      }
      if (!fromExternal) notifyExternalSearchChange();
    }

    function applyExternalSearch(opts, jumpFirst) {
      if (opts) {
        if (opts.query !== undefined) _searchState.query = String(opts.query);
        if (opts.caseSensitive !== undefined) _searchState.caseSensitive = !!opts.caseSensitive;
        if (opts.useRegex !== undefined) _searchState.useRegex = !!opts.useRegex;
        if (opts.filterOnly !== undefined) _searchState.filterOnly = !!opts.filterOnly;
      }
      var inp = document.getElementById('mmf-search-input');
      var caseBtn = document.getElementById('mmf-search-case');
      var regexBtn = document.getElementById('mmf-search-regex');
      var filtBtn = document.getElementById('mmf-search-filter');
      if (inp) inp.value = _searchState.query;
      if (caseBtn) caseBtn.classList.toggle('is-active', _searchState.caseSensitive);
      if (regexBtn) regexBtn.classList.toggle('is-active', _searchState.useRegex);
      if (filtBtn) filtBtn.classList.toggle('is-active', _searchState.filterOnly);

      if (_traceAst) {
        runSearch(!!jumpFirst, true);
      }
      return getSearchStateSnapshot();
    }

    function navigateSearch(delta) {
      navigateMatch(delta, true);
      return getSearchStateSnapshot();
    }

    function applySearchToViewer() {
      var res = _searchState.result;
      var list = (res && res.matchList) || [];
      var activeId = _searchState.activeIdx >= 0 && list[_searchState.activeIdx] ? list[_searchState.activeIdx].nodeId : null;
      MMF.renderer.applySearchHighlight(res, activeId, _searchState.filterOnly, {
        query: _searchState.query,
        mode: _searchState.mode,
        caseSensitive: _searchState.caseSensitive,
        useRegex: _searchState.useRegex
      });
    }

    function highlightNodeFromViewer(node, opts) {
      _selectedNode = node;
      var options = opts || {};
      if (!options.keepTab && options.fromViewer) {
        setActiveTab('fields');
      }
      if (!options.fromPanel && node) {
        syncFieldHighlightOnly(node);
      }
    }

    function syncFieldHighlightOnly(node) {
      if (!node || !_analysis || !_traceAst) return;
      var directFieldId = _analysis.fieldByNodeId && _analysis.fieldByNodeId[node.id];
      if (directFieldId) {
        markActiveFieldRow(directFieldId, null, true);
        return;
      }

      var groupIds = new Set();
      var fields = _analysis.fields || [];
      for (var i = 0; i < fields.length; i++) {
        var cur = _traceAst.nodeMap[fields[i].nodeId];
        while (cur) {
          if (cur.id === node.id) {
            groupIds.add(fields[i].id);
            break;
          }
          cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
        }
      }
      markActiveFieldRow(null, groupIds, true);
    }

    function markActiveFieldRow(activeFieldId, groupFieldIds, scrollIntoViewFlag) {
      var wrap = document.getElementById('mmf-fields-table-wrap');
      if (!wrap) return;
      var prev = wrap.querySelectorAll('.is-row-active, .is-group-active');
      for (var i = 0; i < prev.length; i++) {
        prev[i].classList.remove('is-row-active', 'is-group-active');
      }

      var firstTarget = null;
      if (activeFieldId) {
        var row = wrap.querySelector('.field-row[data-field-id="' + activeFieldId + '"]');
        if (!row && _fieldsRenderLimit !== Infinity && _analysis && _analysis.fields) {
          var targetPos = -1;
          for (var af = 0; af < _analysis.fields.length; af++) {
            if (_analysis.fields[af].id === activeFieldId) { targetPos = af; break; }
          }
          if (targetPos >= _fieldsRenderLimit) {
            _fieldsRenderLimit = targetPos + FIELDS_RENDER_STEP;
            renderFieldsList();
            row = wrap.querySelector('.field-row[data-field-id="' + activeFieldId + '"]');
          }
        }
        if (row) {
          row.classList.add('is-row-active');
          firstTarget = row;
        }
      } else if (groupFieldIds && groupFieldIds.size > 0) {
        var allRows = wrap.querySelectorAll('.field-row');
        for (var r = 0; r < allRows.length; r++) {
          var fId = allRows[r].getAttribute('data-field-id');
          if (groupFieldIds.has(fId)) {
            allRows[r].classList.add('is-group-active');
            if (!firstTarget) firstTarget = allRows[r];
          }
        }
      }

      if (scrollIntoViewFlag && firstTarget) {
        firstTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    // 2. EXTRACTOR Y TABLAS
    function renderExtractorPane() {
      var pane = document.getElementById('pane-extractor');
      if (!pane) return;
      if (!_analysis || !_traceAst || _traceAst.segments.length === 0) {
        pane.innerHTML = '<div class="panel-empty">Sin datos extraídos</div>';
        updateTabBadge('extractor', '');
        closeTableModal();
        return;
      }

      var ext = _analysis.extracted;
      var binNodes = collectBinaryNodes(_traceAst);
      var totalExt =
        ext.errors.length + ext.timestamps.length + ext.ids.length + ext.network.length + ext.tokens.length + binNodes.length;
      updateTabBadge('extractor', _analysis.datasets.length > 0 ? String(_analysis.datasets.length) + 'T' : totalExt > 0 ? String(totalExt) : '');

      var groupsSpec = [
        { key: 'errors', title: 'Errores y alertas', shortTitle: 'Errores', items: ext.errors, badgeCls: 'badge-err' },
        { key: 'timestamps', title: 'Timestamps y latencias', shortTitle: 'Tiempos', items: ext.timestamps, badgeCls: 'badge-info' },
        { key: 'ids', title: 'IDs y Correlación', shortTitle: 'IDs', items: ext.ids, badgeCls: 'badge-neutral' },
        { key: 'network', title: 'Red (URLs / IPs / Emails)', shortTitle: 'Red', items: ext.network, badgeCls: 'badge-fmt-query-string' },
        { key: 'tokens', title: 'Tokens / JWT', shortTitle: 'JWT', items: ext.tokens, badgeCls: 'badge-jwt' }
      ];
      var isSinglePureTable =
        _traceAst.segments.length === 1 &&
        _traceAst.segments[0].type === 'csv-block' &&
        _analysis.datasets.length === 1;
      var activeGroups = groupsSpec.filter(function (g) { return g.items && g.items.length > 0; });
      var jumpPills = [];
      if (binNodes.length > 0) {
        jumpPills.push({ key: 'binaries', title: 'Adjuntos / Binarios', shortTitle: 'Adjuntos', count: binNodes.length, badgeCls: 'badge-fmt-base64' });
      }
      for (var agi = 0; agi < activeGroups.length; agi++) {
        jumpPills.push({ key: activeGroups[agi].key, title: activeGroups[agi].title, shortTitle: activeGroups[agi].shortTitle, count: activeGroups[agi].items.length, badgeCls: activeGroups[agi].badgeCls });
      }
      if (!isSinglePureTable && _analysis.datasets.length > 0) {
        jumpPills.push({ key: 'tables', title: 'Vista Tabular', shortTitle: 'Tablas', count: _analysis.datasets.length, badgeCls: 'badge-fmt-csv' });
      }

      var summaryHtml = '';
      if (jumpPills.length >= 2 || totalExt >= 3) {
        var allCollapsed = activeGroups.length > 0 && activeGroups.every(function (g) { return !!_collapsedGroups[g.key]; });
        summaryHtml =
          '<div class="ext-summary-bar">' +
          '<div class="ext-summary-pills">' +
          jumpPills
            .map(function (g) {
              return '<button type="button" class="mmf-inline-badge ext-summary-pill js-ext-pill-jump ' + g.badgeCls + '" data-group="' + g.key + '" title="Ir a ' + MMF.escapeHtml(g.title) + '">' + g.shortTitle + ' ' + g.count + '</button>';
            })
            .join('') +
          '</div>' +
          '<button type="button" id="mmf-ext-toggle-all" class="btn btn-xs ext-summary-toggle">' +
          (allCollapsed ? 'Desplegar' : 'Plegar grupos') +
          '</button>' +
          '</div>';
      }

      var html = summaryHtml;
      if (binNodes.length > 0) {
        html += renderBinaryAttachmentsGroup(binNodes);
      }
      for (var gi = 0; gi < groupsSpec.length; gi++) {
        var gs = groupsSpec[gi];
        html += renderExtractedGroup(gs.key, gs.title, gs.items, gs.badgeCls);
      }
      if (isSinglePureTable) {
        var ds0 = _analysis.datasets[0];
        var dsRows = ds0.rows ? ds0.rows.length : 0;
        var dsCols = ds0.headers ? ds0.headers.length : 0;
        html +=
          '<div class="panel-empty" style="text-align:left;padding:12px;">' +
          '<div style="font-weight:600;color:var(--text-main);margin-bottom:4px;">Tabla ya visible en el visor</div>' +
          '<div style="font-size:11.5px;color:var(--text-muted);margin-bottom:8px;">' +
          MMF.escapeHtml(ds0.label || 'CSV/TSV') + ' · ' + dsRows + ' filas × ' + dsCols + ' cols. Se omite la vista previa duplicada para ahorrar espacio.' +
          '</div>' +
          '<button type="button" id="mmf-expand-center" class="btn btn-xs js-expand-center">Expandir visor central</button>' +
          '</div>';
      } else {
        html += renderDatasetsSection(_analysis.datasets, false);
      }

      if (!html) {
        html = '<div class="panel-empty">No se detectaron entidades ni tablas en esta traza.</div>';
      }

      pane.innerHTML = html;
      bindJumpButtons(pane);
      bindExtractorEvents(pane);
      bindTableEvents(pane);
      var expCenterBtn = pane.querySelector('#mmf-expand-center');
      if (expCenterBtn) {
        expCenterBtn.addEventListener('click', function () {
          if (_callbacks && typeof _callbacks.onExpandViewer === 'function') {
            _callbacks.onExpandViewer();
          } else {
            openTableModal();
          }
        });
      }

      var modal = document.getElementById('modal-table');
      if (modal && modal.classList.contains('is-open')) {
        renderTableModal();
      }
    }

    function renderExtractedGroup(groupKey, title, items, badgeCls) {
      if (!items || items.length === 0) return '';
      var isCol = !!_collapsedGroups[groupKey];
      return (
        '<div class="panel-section ext-group' + (isCol ? ' is-collapsed' : '') + '" data-group="' + groupKey + '">' +
        '<div class="ext-group-head-row">' +
        '<button type="button" class="ext-group-head js-ext-toggle" data-group="' + groupKey + '" aria-expanded="' + (!isCol ? 'true' : 'false') + '">' +
        '<span class="ext-group-chevron" aria-hidden="true">' + MMF.icons.chevron + '</span>' +
        '<span class="ext-group-title">' + title + '</span>' +
        '<span class="ext-group-count">' + items.length + '</span>' +
        '</button>' +
        '<button type="button" class="ext-group-copy js-ext-copy-group" data-group="' + groupKey + '" title="Copiar todos los valores de ' + MMF.escapeHtml(title) + '" aria-label="Copiar grupo">' + MMF.icons.copy + '</button>' +
        '</div>' +
        '<div class="item-list">' +
        items
          .map(function (it) {
            return (
              '<div class="ext-item-row">' +
              '<button type="button" class="list-item-btn js-jump-node" data-node-id="' + (it.nodeId || '') + '">' +
              '<div class="list-item-top"><span class="mmf-inline-badge ' + badgeCls + '">' + MMF.escapeHtml(it.label) + '</span></div>' +
              '<div class="list-item-sub mono">' + MMF.escapeHtml(it.value) + '</div>' +
              '</button>' +
              '<button type="button" class="ext-item-copy js-copy-ext" data-copy-val="' + MMF.escapeHtml(it.value) + '" title="Copiar valor" aria-label="Copiar valor">' + MMF.icons.copy + '</button>' +
              '</div>'
            );
          })
          .join('') +
        '</div></div>'
      );
    }

    function renderBinaryAttachmentsGroup(binNodes) {
      var isCol = !!_collapsedGroups.binaries;
      var itemsHtml = binNodes.map(function (node) {
        var info = node.base64Candidate;
        var label = (node.name || node.key || 'documento');
        var sizeStr = MMF.formatBytes ? MMF.formatBytes(info.byteLength || 0) : ((info.byteLength || 0) + ' B');
        var canPreview = info.decodedKind === 'pdf' || info.decodedKind === 'image';
        var isPrev = canPreview && !!_previewedBinIds[node.id];
        var previewHtml = '';
        if (isPrev) {
          if (info.decodedKind === 'image') {
            previewHtml =
              '<div class="ext-bin-preview">' +
              '<img class="ext-bin-img" src="data:' + MMF.escapeHtml(info.mime) + ';base64,' + MMF.escapeHtml(info.rawBase64 || info.raw) + '" alt="Vista previa ' + MMF.escapeHtml(label) + '">' +
              '</div>';
          } else if (info.decodedKind === 'pdf') {
            var bUrl = _previewBlobUrls[node.id];
            if (!bUrl && MMF.decoders && MMF.decoders.base64ToBlob && typeof URL !== 'undefined' && URL.createObjectURL) {
              var blob = MMF.decoders.base64ToBlob(info.rawBase64 || info.raw, info.mime);
              if (blob) {
                bUrl = URL.createObjectURL(blob);
                _previewBlobUrls[node.id] = bUrl;
              }
            }
            previewHtml = bUrl
              ? '<div class="ext-bin-preview"><iframe class="ext-bin-pdf" src="' + MMF.escapeHtml(bUrl) + '" title="Vista previa PDF"></iframe></div>'
              : '<div class="ext-bin-preview ext-bin-err">No se pudo generar la vista previa; usa Abrir o Descargar.</div>';
          }
        }
        return (
          '<div class="ext-bin-card" data-node-id="' + MMF.escapeHtml(node.id) + '">' +
          '<div class="ext-bin-head">' +
          '<button type="button" class="ext-bin-title js-jump-node" data-node-id="' + MMF.escapeHtml(node.id) + '" title="Ir al nodo en el visor">' +
          '<span class="mmf-inline-badge badge-fmt-base64">' + MMF.escapeHtml(info.binaryLabel || 'BIN') + '</span> ' +
          '<span class="ext-bin-name">' + MMF.escapeHtml(label) + '</span>' +
          '<span class="ext-bin-size">' + MMF.escapeHtml(sizeStr) + '</span>' +
          '</button>' +
          '<div class="ext-bin-actions">' +
          (canPreview ? '<button type="button" class="mmf-mini-btn js-ext-bin-preview" data-node-id="' + MMF.escapeHtml(node.id) + '">' + (isPrev ? 'Ocultar' : 'Preview') + '</button>' : '') +
          (canPreview ? '<button type="button" class="mmf-mini-btn js-ext-bin-open" data-node-id="' + MMF.escapeHtml(node.id) + '" title="Abrir en nueva pestaña">Abrir</button>' : '') +
          '<button type="button" class="mmf-mini-btn js-ext-bin-dl" data-node-id="' + MMF.escapeHtml(node.id) + '" title="Descargar .' + MMF.escapeHtml(info.ext || 'bin') + '">.' + MMF.escapeHtml(info.ext || 'bin') + '</button>' +
          '</div>' +
          '</div>' +
          previewHtml +
          '</div>'
        );
      }).join('');
      return (
        '<div class="panel-section ext-group' + (isCol ? ' is-collapsed' : '') + '" data-group="binaries">' +
        '<button type="button" class="ext-group-head js-ext-toggle" data-group="binaries" aria-expanded="' + (!isCol ? 'true' : 'false') + '">' +
        '<span class="ext-group-chevron" aria-hidden="true">' + MMF.icons.chevron + '</span>' +
        '<span class="ext-group-title">Adjuntos / Binarios</span>' +
        '<span class="ext-group-count">' + binNodes.length + '</span>' +
        '</button>' +
        '<div class="item-list ext-bin-list">' + itemsHtml + '</div></div>'
      );
    }

    function bindExtractorEvents(pane) {
      var pillJumps = pane.querySelectorAll('.js-ext-pill-jump');
      for (var pj = 0; pj < pillJumps.length; pj++) {
        pillJumps[pj].addEventListener('click', function () {
          var grp = this.getAttribute('data-group');
          if (!grp) return;
          if (_collapsedGroups[grp]) {
            _collapsedGroups[grp] = false;
            var gWrap = pane.querySelector('.ext-group[data-group="' + grp + '"]');
            if (gWrap) {
              gWrap.classList.remove('is-collapsed');
              var gHead = gWrap.querySelector('.js-ext-toggle');
              if (gHead) gHead.setAttribute('aria-expanded', 'true');
            }
          }
          var targetGrp = grp === 'tables'
            ? pane.querySelector('.panel-section-table')
            : pane.querySelector('.ext-group[data-group="' + grp + '"]');
          if (targetGrp && targetGrp.scrollIntoView) {
            targetGrp.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      }

      var copyGroupBtns = pane.querySelectorAll('.js-ext-copy-group');
      for (var cg = 0; cg < copyGroupBtns.length; cg++) {
        copyGroupBtns[cg].addEventListener('click', function (e) {
          e.stopPropagation();
          var grp = this.getAttribute('data-group');
          var list = _analysis && _analysis.extracted && _analysis.extracted[grp];
          if (!list || list.length === 0) return;
          var vals = list.map(function (it) { return it.value; }).join('\n');
          MMF.copyToClipboard(vals).then(function () {
            if (_callbacks.onToast) _callbacks.onToast(list.length + ' elemento(s) copiado(s)');
          });
        });
      }

      var prevBtns = pane.querySelectorAll('.js-ext-bin-preview');
      for (var bp = 0; bp < prevBtns.length; bp++) {
        prevBtns[bp].addEventListener('click', function () {
          var id = this.getAttribute('data-node-id');
          if (_previewedBinIds[id]) {
            delete _previewedBinIds[id];
            revokeBinPreviewUrl(id);
          } else {
            _previewedBinIds[id] = true;
          }
          renderExtractorPane();
        });
      }

      var openBtns = pane.querySelectorAll('.js-ext-bin-open');
      for (var bo = 0; bo < openBtns.length; bo++) {
        openBtns[bo].addEventListener('click', function () {
          var id = this.getAttribute('data-node-id');
          var n = _traceAst && _traceAst.nodeMap[id];
          if (n && n.base64Candidate && MMF.decoders && MMF.decoders.openBase64Binary) {
            var res = MMF.decoders.openBase64Binary(n.base64Candidate.rawBase64 || n.base64Candidate.raw, n.base64Candidate.mime);
            if (_callbacks.onToast) {
              if (res && res.ok) _callbacks.onToast((n.base64Candidate.binaryLabel || 'Archivo') + ' abierto en nueva pestaña');
              else if (res && res.blocked) _callbacks.onToast('Ventana emergente bloqueada; usa Descargar');
              else _callbacks.onToast('No se pudo abrir el binario Base64');
            }
          }
        });
      }

      var dlBtns = pane.querySelectorAll('.js-ext-bin-dl');
      for (var bd = 0; bd < dlBtns.length; bd++) {
        dlBtns[bd].addEventListener('click', function () {
          var id = this.getAttribute('data-node-id');
          var n = _traceAst && _traceAst.nodeMap[id];
          if (n && n.base64Candidate && MMF.decoders && MMF.decoders.downloadBase64Binary) {
            var fn = buildBinFilename(n, n.base64Candidate);
            var ok = MMF.decoders.downloadBase64Binary(n.base64Candidate.rawBase64 || n.base64Candidate.raw, fn, n.base64Candidate.mime);
            if (_callbacks.onToast) _callbacks.onToast(ok ? ('Descargado ' + fn) : 'No se pudo descargar el archivo');
          }
        });
      }

      var toggleAllBtn = pane.querySelector('#mmf-ext-toggle-all');
      if (toggleAllBtn) {
        toggleAllBtn.addEventListener('click', function () {
          var heads = pane.querySelectorAll('.js-ext-toggle');
          var anyOpen = false;
          for (var i = 0; i < heads.length; i++) {
            var k = heads[i].getAttribute('data-group');
            if (!_collapsedGroups[k]) {
              anyOpen = true;
              break;
            }
          }
          for (var j = 0; j < heads.length; j++) {
            _collapsedGroups[heads[j].getAttribute('data-group')] = anyOpen;
          }
          renderExtractorPane();
        });
      }

      var groupBtns = pane.querySelectorAll('.js-ext-toggle');
      for (var g = 0; g < groupBtns.length; g++) {
        groupBtns[g].addEventListener('click', function () {
          var grp = this.getAttribute('data-group');
          _collapsedGroups[grp] = !_collapsedGroups[grp];
          var wrap = this.closest('.ext-group');
          if (wrap) {
            wrap.classList.toggle('is-collapsed', !!_collapsedGroups[grp]);
            this.setAttribute('aria-expanded', !_collapsedGroups[grp] ? 'true' : 'false');
          }
          var tBtn = pane.querySelector('#mmf-ext-toggle-all');
          if (tBtn) {
            var allHeads = pane.querySelectorAll('.js-ext-toggle');
            var allCol = allHeads.length > 0;
            for (var c = 0; c < allHeads.length; c++) {
              if (!_collapsedGroups[allHeads[c].getAttribute('data-group')]) {
                allCol = false;
                break;
              }
            }
            tBtn.textContent = allCol ? 'Desplegar' : 'Plegar grupos';
          }
        });
      }

      var copyBtns = pane.querySelectorAll('.js-copy-ext');
      for (var k = 0; k < copyBtns.length; k++) {
        copyBtns[k].addEventListener('click', function (e) {
          e.stopPropagation();
          var btn = this;
          var val = btn.getAttribute('data-copy-val') || '';
          MMF.copyToClipboard(val).then(function () {
            if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(btn);
            if (_callbacks.onToast) _callbacks.onToast('Valor copiado');
          });
        });
      }
    }

    function getActiveTableShape(ds) {
      var useFlat = !!(_tableState.flatten && ds && ds.hasNestedObjects && ds.flatColumns && ds.flatRows);
      return {
        useFlat: useFlat,
        columns: ds ? (useFlat ? ds.flatColumns : ds.columns) : [],
        rows: ds ? (useFlat ? ds.flatRows : ds.rows) : []
      };
    }

    function getHiddenColsMap() {
      if (!_tableState.hiddenCols) _tableState.hiddenCols = {};
      var key = String(_tableState.datasetIdx || 0);
      if (!_tableState.hiddenCols[key]) _tableState.hiddenCols[key] = {};
      return _tableState.hiddenCols[key];
    }

    function getPinnedColName() {
      if (!_tableState.pinnedCols) _tableState.pinnedCols = {};
      return _tableState.pinnedCols[String(_tableState.datasetIdx || 0)] || '';
    }

    function setPinnedColName(name) {
      if (!_tableState.pinnedCols) _tableState.pinnedCols = {};
      var key = String(_tableState.datasetIdx || 0);
      if (!name) delete _tableState.pinnedCols[key];
      else _tableState.pinnedCols[key] = name;
    }

    function getVisibleTableCols(ds) {
      var cols = getActiveTableShape(ds).columns;
      var hidden = getHiddenColsMap();
      var vis = cols.filter(function (c) { return !hidden[c]; });
      if (vis.length === 0) vis = cols.slice();
      var pinned = getPinnedColName();
      var pIdx = pinned ? vis.indexOf(pinned) : -1;
      if (pIdx > 0) {
        vis.splice(pIdx, 1);
        vis.unshift(pinned);
      }
      return vis;
    }

    function getHiddenColsCount(ds) {
      var cols = getActiveTableShape(ds).columns;
      var hidden = getHiddenColsMap();
      var cnt = 0;
      for (var i = 0; i < cols.length; i++) {
        if (hidden[cols[i]]) cnt += 1;
      }
      return cnt;
    }

    function getFilteredSortedEntries(ds) {
      if (!ds) return [];
      var shape = getActiveTableShape(ds);
      var cols = shape.columns;
      var entries = shape.rows.map(function (r, idx) {
        return {
          row: r,
          meta: (ds.rowMeta && ds.rowMeta[idx]) || { nodeId: '', isDuplicate: false, duplicateCount: 1, isEmpty: false }
        };
      });
      var filterExpr = MMF.tableUtils.parseFilterExpr(_tableState.filterText, cols);
      if (filterExpr) {
        entries = entries.filter(function (item) {
          var r = item.row;
          var vals = new Array(cols.length);
          for (var ci = 0; ci < cols.length; ci++) {
            var v = r[cols[ci]];
            vals[ci] = v === null || v === undefined ? '' : String(v);
          }
          return MMF.tableUtils.matchesRow(filterExpr, vals);
        });
      }
      if (_tableState.sortCol && cols.indexOf(_tableState.sortCol) !== -1) {
        var sc = _tableState.sortCol;
        var dir = _tableState.sortAsc ? 1 : -1;
        entries.sort(function (ea, eb) {
          var va = ea.row[sc];
          var vb = eb.row[sc];
          if (va === vb) return 0;
          if (va === null || va === undefined || va === '') return 1;
          if (vb === null || vb === undefined || vb === '') return -1;
          if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
          var sa = String(va);
          var sb = String(vb);
          if (/^-?\d+(?:\.\d+)?$/.test(sa) && /^-?\d+(?:\.\d+)?$/.test(sb)) {
            return (Number(sa) - Number(sb)) * dir;
          }
          return sa.localeCompare(sb) * dir;
        });
      }
      return entries;
    }

    function formatTableCountLabel(visibleCount, totalCount) {
      if (_tableState.filterText.trim()) {
        return visibleCount + ' / ' + totalCount + (totalCount === 1 ? ' fila' : ' filas');
      }
      return totalCount + (totalCount === 1 ? ' fila' : ' filas');
    }

    function renderDatasetsSection(datasets, isModal) {
      if (!datasets || datasets.length === 0) return '';
      if (_tableState.datasetIdx >= datasets.length) _tableState.datasetIdx = 0;
      var ds = datasets[_tableState.datasetIdx];
      var totalRows = ds.rows ? ds.rows.length : 0;
      var visibleEntries = getFilteredSortedEntries(ds);

      var selector =
        '<select ' + (isModal ? '' : 'id="mmf-ds-select" ') + 'class="select select-sm js-ds-select">' +
        datasets
          .map(function (d, idx) {
            return '<option value="' + idx + '"' + (idx === _tableState.datasetIdx ? ' selected' : '') + '>' + MMF.escapeHtml(d.title) + '</option>';
          })
          .join('') +
        '</select>';

      var auditHtml = '';
      if (ds.duplicateKeysCount > 0 || ds.emptyValuesCount > 0) {
        auditHtml = '<div class="table-audit-bar">';
        if (ds.duplicateKeysCount > 0) {
          auditHtml += '<span class="mmf-inline-badge badge-warn">' + ds.duplicateKeysCount + (ds.duplicateKeysCount === 1 ? ' clave duplicada' : ' claves duplicadas') + '</span>';
        }
        if (ds.emptyValuesCount > 0) {
          auditHtml += '<span class="mmf-inline-badge badge-neutral">' + ds.emptyValuesCount + (ds.emptyValuesCount === 1 ? ' valor vacío' : ' valores vacíos') + '</span>';
        }
        auditHtml += '</div>';
      }

      var flatBtn = ds.hasNestedObjects
        ? '<button type="button" ' + (isModal ? '' : 'id="mmf-flat-ds" ') + 'class="btn btn-sm js-flat-ds' + (_tableState.flatten ? ' is-active' : '') + '" title="Expandir sub-objetos en columnas (p. ej. objeto.campo)">Aplanar</button>'
        : '';
      var kvBtn = ds.isKeyValue
        ? '<button type="button" ' + (isModal ? '' : 'id="mmf-copy-ds-kv" ') + 'class="btn btn-sm js-copy-ds-kv" title="Copiar como pares CLAVE=VALOR">KV</button>'
        : '';
      var expandBtn = isModal
        ? ''
        : '<button type="button" id="mmf-expand-ds" class="btn btn-sm btn-icon" title="Ampliar tabla a pantalla completa" aria-label="Ampliar tabla">' + MMF.icons.maximize + '</button>';

      return (
        '<div class="panel-section panel-section-table">' +
        (isModal ? '' : '<div class="panel-section-title">Vista Tabular (' + datasets.length + (datasets.length === 1 ? ' tabla)' : ' tablas)') + '</div>') +
        '<div class="table-toolbar">' +
        selector +
        flatBtn +
        kvBtn +
        '<button type="button" ' + (isModal ? '' : 'id="mmf-copy-ds-json" ') + 'class="btn btn-sm js-copy-ds-json" title="Copiar tabla como JSON">JSON</button>' +
        '<button type="button" ' + (isModal ? '' : 'id="mmf-export-csv" ') + 'class="btn btn-sm js-export-csv" title="Descargar tabla como CSV">' + MMF.icons.download + ' CSV</button>' +
        expandBtn +
        '</div>' +
        auditHtml +
        '<div class="table-filter-row">' +
        '<div class="search-box table-filter-box">' +
        '<span class="search-box-icon" aria-hidden="true">' + MMF.icons.search + '</span>' +
        '<input type="text" ' + (isModal ? '' : 'id="mmf-table-filter" ') + 'class="search-box-input js-table-filter" placeholder="Filtrar (col:val, >10, !=OK)..." value="' + MMF.escapeHtml(_tableState.filterText) + '">' +
        '<button type="button" class="search-icon-btn js-table-filter-clear" title="Limpiar filtro" aria-label="Limpiar filtro">' + MMF.icons.close + '</button>' +
        '</div>' +
        (getActiveTableShape(ds).columns.length > 1
          ? '<button type="button" class="btn btn-xs js-table-cols-btn js-ds-cols-btn' + (getHiddenColsCount(ds) > 0 || getPinnedColName() ? ' is-active' : '') + '" title="Mostrar, ocultar o fijar columnas">' +
            (getHiddenColsCount(ds) > 0 ? 'Columnas (' + getVisibleTableCols(ds).length + '/' + getActiveTableShape(ds).columns.length + ')' : 'Columnas') + ' ▾</button>'
          : '') +
        '<span class="table-row-count js-table-count">' + formatTableCountLabel(visibleEntries.length, totalRows) + '</span>' +
        '</div>' +
        '<div class="data-table-wrap">' + renderDatasetTableHtml(ds, visibleEntries) + '</div>' +
        '</div>'
      );
    }

    function renderDatasetTableHtml(ds, precomputedEntries) {
      if (!ds) return '';
      var cols = getVisibleTableCols(ds);
      var entries = precomputedEntries || getFilteredSortedEntries(ds);
      var tLimit = _tableState.renderLimit || TABLE_RENDER_STEP;
      var entriesToRender = entries.length > tLimit ? entries.slice(0, tLimit) : entries;
      var remainingRows = entries.length - entriesToRender.length;

      var pinnedCol = getPinnedColName();
      var ths = cols
        .map(function (col) {
          var arrow = _tableState.sortCol === col ? (_tableState.sortAsc ? ' ▲' : ' ▼') : '';
          var pinCls = pinnedCol === col ? ' is-col-pinned' : '';
          var pinMark = pinnedCol === col ? '<span class="th-pin-dot" title="Columna fijada">📌</span>' : '';
          return (
            '<th class="js-sort-col' + pinCls + '" data-col="' + MMF.escapeHtml(col) + '" title="Clic para ordenar · Clic derecho opciones de columna">' +
            '<span class="th-inner">' +
            pinMark +
            '<span class="th-label">' + MMF.escapeHtml(col) + arrow + '</span>' +
            '<button type="button" class="th-copy-col js-copy-col" data-col="' + MMF.escapeHtml(col) + '" title="Copiar columna ' + MMF.escapeHtml(col) + '" aria-label="Copiar columna">' + MMF.icons.copy + '</button>' +
            '</span>' +
            '<span class="mmf-col-resizer" title="Arrastra para redimensionar · Doble clic para auto-ajustar"></span>' +
            '</th>'
          );
        })
        .join('');

      var trs = entriesToRender
        .map(function (item, entryIdx) {
          var r = item.row;
          var meta = item.meta;
          var rowAttrs = ' class="js-table-row" data-row-idx="' + entryIdx + '"' +
            (meta.nodeId ? ' data-node-id="' + MMF.escapeHtml(meta.nodeId) + '" title="Clic para ir al nodo · Clic derecho copiar fila"' : ' title="Doble clic en celda o clic derecho copiar fila"');
          var tds = cols
            .map(function (col) {
              var val = r[col];
              var pinCls = pinnedCol === col ? ' is-col-pinned' : '';
              if (val === null || val === undefined) return '<td class="td-null' + pinCls + '" data-col-name="' + MMF.escapeHtml(col) + '" data-cell-val="">null</td>';
              var sVal = String(val);
              if (col === 'Valor' && sVal === '') return '<td class="td-null' + pinCls + '" data-col-name="' + MMF.escapeHtml(col) + '" data-cell-val="">(vacío)</td>';
              var isLong = sVal.length > 60 || sVal.indexOf('\n') !== -1;
              var expBtn = isLong ? '<button type="button" class="mmf-cell-expand-btn js-cell-expand" title="Ver contenido completo" aria-label="Ver contenido completo">⤢</button>' : '';
              var longCls = isLong ? ' is-long-cell' : '';
              if (col === 'Clave' && meta.isDuplicate) {
                return '<td class="' + (pinCls + longCls).trim() + '" data-col-name="' + MMF.escapeHtml(col) + '" data-cell-val="' + MMF.escapeHtml(sVal) + '">' + MMF.escapeHtml(sVal) + ' <span class="mmf-inline-badge badge-warn" title="Clave duplicada">×' + meta.duplicateCount + '</span>' + expBtn + '</td>';
              }
              return '<td class="' + (pinCls + longCls).trim() + '" data-col-name="' + MMF.escapeHtml(col) + '" data-cell-val="' + MMF.escapeHtml(sVal) + '">' + MMF.escapeHtml(sVal) + expBtn + '</td>';
            })
            .join('');
          return '<tr' + rowAttrs + '>' + tds + '</tr>';
        })
        .join('');

      var loadMoreHtml = '';
      if (remainingRows > 0) {
        var nextRows = Math.min(TABLE_RENDER_STEP, remainingRows);
        loadMoreHtml =
          '<div class="mmf-load-more-bar">' +
          '<button type="button" class="mmf-load-more-btn js-ds-load-more">Mostrar ' + nextRows + ' más (quedan ' + remainingRows + ')</button>' +
          (remainingRows > TABLE_RENDER_STEP
            ? '<button type="button" class="mmf-load-more-link js-ds-load-all">Mostrar todas</button>'
            : '') +
          '</div>';
      }

      return '<table class="data-table"><thead><tr>' + ths + '</tr></thead><tbody>' + trs + '</tbody></table>' + loadMoreHtml;
    }

    function refreshDatasetSection() {
      var pane = document.getElementById('pane-extractor');
      if (pane && _analysis && _analysis.datasets && _analysis.datasets.length > 0) {
        var oldSec = pane.querySelector('.panel-section-table');
        if (oldSec) {
          var prevTop = pane.scrollTop;
          var tmp = document.createElement('div');
          tmp.innerHTML = renderDatasetsSection(_analysis.datasets, false);
          var nextSec = tmp.firstElementChild;
          if (nextSec) {
            oldSec.parentNode.replaceChild(nextSec, oldSec);
            bindTableEvents(nextSec);
            pane.scrollTop = prevTop;
          }
        }
      }
      var modal = document.getElementById('modal-table');
      if (modal && modal.classList.contains('is-open')) {
        renderTableModal();
      }
    }

    function refreshDatasetTable(container) {
      var ds = _analysis && _analysis.datasets && _analysis.datasets[_tableState.datasetIdx];
      if (!container || !ds) return;
      var visibleEntries = getFilteredSortedEntries(ds);
      var wrap = container.querySelector('.data-table-wrap');
      if (wrap) {
        wrap.innerHTML = renderDatasetTableHtml(ds, visibleEntries);
      }
      var countEl = container.querySelector('.js-table-count');
      if (countEl) {
        countEl.textContent = formatTableCountLabel(visibleEntries.length, ds.rows ? ds.rows.length : 0);
      }
    }

    function openTableModal() {
      var modal = document.getElementById('modal-table');
      if (!modal || !_analysis || !_analysis.datasets || _analysis.datasets.length === 0) return;
      if (!_tableModalBound) {
        _tableModalBound = true;
        var closeBtn = modal.querySelector('.js-close-modal');
        if (closeBtn) closeBtn.addEventListener('click', closeTableModal);
        modal.addEventListener('click', function (e) {
          if (e.target === modal) closeTableModal();
        });
      }
      renderTableModal();
      modal.classList.add('is-open');
    }

    function closeTableModal() {
      var modal = document.getElementById('modal-table');
      if (modal) modal.classList.remove('is-open');
    }

    function renderTableModal() {
      var body = document.getElementById('modal-table-body');
      var titleEl = document.getElementById('modal-table-title');
      if (!body || !_analysis || !_analysis.datasets || _analysis.datasets.length === 0) return;
      var ds = _analysis.datasets[_tableState.datasetIdx] || _analysis.datasets[0];
      if (titleEl && ds) {
        titleEl.textContent = 'Vista Tabular · ' + ds.title;
      }
      body.innerHTML = renderDatasetsSection(_analysis.datasets, true);
      bindTableEvents(body);
    }

    function bindTableEvents(container) {
      var dsSel = container.querySelector('.js-ds-select');
      if (dsSel) {
        if (MMF.enhanceSelect) {
          MMF.enhanceSelect(dsSel, {
            btnClass: 'btn btn-sm ds-select-btn',
            menuClass: 'dropdown-menu-compact',
            wrapClass: 'ds-select-wrap'
          });
        }
        dsSel.addEventListener('change', function () {
          _tableState.datasetIdx = parseInt(this.value, 10) || 0;
          _tableState.sortCol = null;
          _tableState.filterText = '';
          _tableState.renderLimit = TABLE_RENDER_STEP;
          refreshDatasetSection();
        });
      }
      var flatBtn = container.querySelector('.js-flat-ds');
      if (flatBtn) {
        flatBtn.addEventListener('click', function () {
          _tableState.flatten = !_tableState.flatten;
          _tableState.sortCol = null;
          refreshDatasetSection();
        });
      }
      var csvBtn = container.querySelector('.js-export-csv');
      if (csvBtn) {
        csvBtn.addEventListener('click', function () {
          var ds = _analysis.datasets[_tableState.datasetIdx];
          if (!ds) return;
          var csv = MMF.analyzer.datasetToCsv(ds, _tableState.flatten);
          MMF.downloadFile('tabla_traza.csv', csv, 'text/csv;charset=utf-8');
          if (_callbacks.onToast) _callbacks.onToast('CSV exportado');
        });
      }
      var jsonBtn = container.querySelector('.js-copy-ds-json');
      if (jsonBtn) {
        jsonBtn.addEventListener('click', function () {
          var ds = _analysis.datasets[_tableState.datasetIdx];
          if (!ds || !MMF.analyzer.datasetToJson) return;
          MMF.copyToClipboard(MMF.analyzer.datasetToJson(ds, _tableState.flatten)).then(function () {
            if (_callbacks.onToast) _callbacks.onToast('Tabla copiada como JSON');
          });
        });
      }
      var kvBtn = container.querySelector('.js-copy-ds-kv');
      if (kvBtn) {
        kvBtn.addEventListener('click', function () {
          var ds = _analysis.datasets[_tableState.datasetIdx];
          if (!ds || !MMF.analyzer.datasetToKv) return;
          MMF.copyToClipboard(MMF.analyzer.datasetToKv(ds, _tableState.flatten)).then(function () {
            if (_callbacks.onToast) _callbacks.onToast('Tabla copiada como CLAVE=VALOR');
          });
        });
      }
      var expandBtn = container.querySelector('#mmf-expand-ds, .js-ds-expand');
      if (expandBtn) {
        expandBtn.addEventListener('click', openTableModal);
      }
      function syncTableFilterValue(val) {
        _tableState.filterText = val;
        _tableState.renderLimit = TABLE_RENDER_STEP;
        refreshDatasetTable(container);
        var pane = document.getElementById('pane-extractor');
        var modal = document.getElementById('modal-table');
        if (pane && container !== pane) {
          var paneInp = pane.querySelector('.js-table-filter');
          if (paneInp) paneInp.value = val;
          refreshDatasetTable(pane);
        } else if (modal && modal.classList.contains('is-open')) {
          var modalBody = document.getElementById('modal-table-body');
          if (modalBody && container !== modalBody) {
            var modalInp = modalBody.querySelector('.js-table-filter');
            if (modalInp) modalInp.value = val;
            refreshDatasetTable(modalBody);
          }
        }
      }

      var filterInp = container.querySelector('.js-table-filter');
      if (filterInp) {
        filterInp.addEventListener('input', function () {
          syncTableFilterValue(this.value);
        });
      }
      var filterClearBtn = container.querySelector('.js-table-filter-clear');
      if (filterClearBtn) {
        filterClearBtn.addEventListener('click', function () {
          if (filterInp) filterInp.value = '';
          syncTableFilterValue('');
          if (filterInp) filterInp.focus();
        });
      }
      var colsPopBtn = container.querySelector('.js-ds-cols-btn');
      if (colsPopBtn) {
        colsPopBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          var ds = _analysis && _analysis.datasets && _analysis.datasets[_tableState.datasetIdx];
          if (!ds || !MMF.tableUtils || !MMF.tableUtils.openColumnsPopover) return;
          var allCols = getActiveTableShape(ds).columns;
          MMF.tableUtils.openColumnsPopover(colsPopBtn, {
            headers: allCols,
            getHiddenMap: function () {
              var hm = getHiddenColsMap();
              var byIdx = {};
              for (var i = 0; i < allCols.length; i++) {
                if (hm[allCols[i]]) byIdx[i] = true;
              }
              return byIdx;
            },
            getPinnedColIdx: function () {
              var pName = getPinnedColName();
              return pName ? allCols.indexOf(pName) : -1;
            },
            onToggleCol: function (colIdx, visible) {
              var cName = allCols[colIdx];
              if (!cName) return;
              var hm = getHiddenColsMap();
              if (visible) delete hm[cName];
              else {
                hm[cName] = true;
                if (getPinnedColName() === cName) setPinnedColName('');
              }
              refreshDatasetSection();
            },
            onShowAll: function () {
              if (_tableState.hiddenCols) delete _tableState.hiddenCols[String(_tableState.datasetIdx || 0)];
              refreshDatasetSection();
            },
            onTogglePin: function (colIdx) {
              var cName = allCols[colIdx];
              if (!cName) return;
              if (getPinnedColName() === cName) setPinnedColName('');
              else {
                delete getHiddenColsMap()[cName];
                setPinnedColName(cName);
              }
              refreshDatasetSection();
            }
          });
        });
      }
      var tableWrap = container.querySelector('.data-table-wrap');
      if (tableWrap) {
        if (MMF.tableUtils && MMF.tableUtils.attachColumnResize) {
          MMF.tableUtils.attachColumnResize(tableWrap);
        }
        tableWrap.addEventListener('contextmenu', function (e) {
          var ds = _analysis && _analysis.datasets && _analysis.datasets[_tableState.datasetIdx];
          if (!ds || !MMF.tableUtils || !MMF.tableUtils.showContextMenu) return;

          var th = e.target.closest('th.js-sort-col');
          if (th) {
            e.preventDefault();
            var colName = th.getAttribute('data-col');
            var visCols = getVisibleTableCols(ds);
            var hiddenCnt = getHiddenColsCount(ds);
            var isPinned = getPinnedColName() === colName;
            var thItems = [
              { label: isPinned ? 'Desfijar columna "' + colName + '"' : 'Fijar columna "' + colName + '" a la izquierda', run: function () {
                setPinnedColName(isPinned ? '' : colName);
                refreshDatasetSection();
                if (_callbacks.onToast) _callbacks.onToast(isPinned ? 'Columna desfijada' : 'Columna "' + colName + '" fijada');
              } },
              { label: 'Copiar columna "' + colName + '"', run: function () {
                var entries = getFilteredSortedEntries(ds);
                var vals = entries.map(function (item) {
                  var v = item.row[colName];
                  return v === null || v === undefined ? '' : String(v);
                });
                MMF.copyWithFeedback(vals.join('\n'), 'Columna "' + colName + '" copiada (' + vals.length + ')', _callbacks.onToast);
              } },
              { label: 'Ocultar columna "' + colName + '"', disabled: visCols.length <= 1, run: function () {
                getHiddenColsMap()[colName] = true;
                if (_tableState.sortCol === colName) _tableState.sortCol = null;
                if (getPinnedColName() === colName) setPinnedColName('');
                refreshDatasetSection();
                if (_callbacks.onToast) _callbacks.onToast('Columna "' + colName + '" ocultada');
              } }
            ];
            if (hiddenCnt > 0) {
              thItems.push({ sep: true });
              thItems.push({ label: 'Mostrar todas las columnas (' + hiddenCnt + ' ocultas)', run: function () {
                if (_tableState.hiddenCols) delete _tableState.hiddenCols[String(_tableState.datasetIdx || 0)];
                refreshDatasetSection();
                if (_callbacks.onToast) _callbacks.onToast('Todas las columnas visibles');
              } });
            }
            MMF.tableUtils.showContextMenu(e, thItems);
            return;
          }

          var tr = e.target.closest('tbody tr.js-table-row');
          if (tr) {
            e.preventDefault();
            var entryIdx = parseInt(tr.getAttribute('data-row-idx'), 10);
            var entriesAll = getFilteredSortedEntries(ds);
            var entry = entriesAll[entryIdx];
            if (!entry) return;
            var allCols = getActiveTableShape(ds).columns;
            var rowVals = allCols.map(function (c) {
              var v = entry.row[c];
              return v === null || v === undefined ? '' : String(v);
            });
            var td = e.target.closest('td');
            var tdText = td
              ? (td.hasAttribute('data-cell-val') ? td.getAttribute('data-cell-val') : (td.textContent || ''))
              : '';
            var rowItems = [];
            if (tdText && !td.classList.contains('td-null')) {
              rowItems.push({ label: 'Copiar celda', run: function () {
                MMF.copyWithFeedback(tdText, 'Celda copiada', _callbacks.onToast);
              } });
              rowItems.push({ sep: true });
            }
            rowItems.push({ label: 'Copiar fila como JSON', run: function () {
              MMF.copyWithFeedback(MMF.tableUtils.rowToJson(allCols, rowVals), 'Fila copiada como JSON', _callbacks.onToast);
            } });
            rowItems.push({ label: 'Copiar fila como SQL INSERT', run: function () {
              MMF.copyWithFeedback(MMF.tableUtils.rowToSqlInsert(allCols, rowVals, 'tabla'), 'Fila copiada como SQL INSERT', _callbacks.onToast);
            } });
            rowItems.push({ label: 'Copiar fila como KV', run: function () {
              MMF.copyWithFeedback(MMF.tableUtils.rowToKv(allCols, rowVals), 'Fila copiada como KV', _callbacks.onToast);
            } });
            MMF.tableUtils.showContextMenu(e, rowItems);
          }
        });
        tableWrap.addEventListener('click', function (e) {
          var cellExpBtn = e.target.closest('.js-cell-expand');
          if (cellExpBtn) {
            e.stopPropagation();
            var cTd = cellExpBtn.closest('td');
            if (cTd && MMF.tableUtils && MMF.tableUtils.openCellPopover) {
              MMF.tableUtils.openCellPopover(cTd, cTd.getAttribute('data-col-name') || '', cTd.getAttribute('data-cell-val') || '', _callbacks.onToast);
            }
            return;
          }
          if (e.target.closest('.mmf-col-resizer') || (Date.now() - (tableWrap._mmfJustResizedAt || 0) < 180)) {
            return;
          }
          if (e.target.closest('.js-ds-load-more')) {
            _tableState.renderLimit = (_tableState.renderLimit || TABLE_RENDER_STEP) + TABLE_RENDER_STEP;
            refreshDatasetTable(container);
            return;
          }
          if (e.target.closest('.js-ds-load-all')) {
            _tableState.renderLimit = Infinity;
            refreshDatasetTable(container);
            return;
          }
          var copyColBtn = e.target.closest('.js-copy-col');
          if (copyColBtn) {
            e.stopPropagation();
            var colName = copyColBtn.getAttribute('data-col');
            var ds = _analysis && _analysis.datasets && _analysis.datasets[_tableState.datasetIdx];
            if (!ds || !colName) return;
            var entries = getFilteredSortedEntries(ds);
            var vals = entries.map(function (item) {
              var v = item.row[colName];
              return v === null || v === undefined ? '' : String(v);
            });
            MMF.copyToClipboard(vals.join('\n')).then(function () {
              if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(copyColBtn);
              if (_callbacks.onToast) _callbacks.onToast('Columna "' + colName + '" copiada (' + vals.length + ')');
            });
            return;
          }

          var sortTh = e.target.closest('.js-sort-col');
          if (sortTh) {
            var col = sortTh.getAttribute('data-col');
            if (_tableState.sortCol === col) _tableState.sortAsc = !_tableState.sortAsc;
            else {
              _tableState.sortCol = col;
              _tableState.sortAsc = true;
            }
            refreshDatasetTable(container);
            return;
          }
          var rowEl = e.target.closest('.js-table-row');
          if (rowEl && _callbacks.onRevealNode) {
            var nId = rowEl.getAttribute('data-node-id');
            if (nId) {
              _callbacks.onRevealNode(nId, { keepTab: true, fromPanel: true });
            }
          }
        });

        tableWrap.addEventListener('dblclick', function (e) {
          var td = e.target.closest('td');
          if (!td) return;
          var txt = td.hasAttribute('data-cell-val') ? td.getAttribute('data-cell-val') : (td.textContent || '');
          if (txt === '') return;
          MMF.copyToClipboard(txt).then(function () {
            if (_callbacks.onToast) _callbacks.onToast('Celda copiada');
          });
        });
      }
    }

    // Helpers
    function sourceBadgeClass(src) {
      if (src.indexOf('XML') === 0) return 'src-xml';
      if (src.indexOf('JSON') === 0) return 'src-json';
      if (src.indexOf('CSV') === 0) return 'src-csv';
      if (src.indexOf('SQL') === 0) return 'src-sql';
      if (src === 'Stack') return 'src-stack';
      if (src === 'HTTP') return 'src-http';
      if (src === 'Query') return 'src-qs';
      if (src.indexOf('KV') === 0) return 'src-kv';
      return 'src-log';
    }

    function shortSourceLabel(src) {
      if (src === 'XML (emb.)') return 'XML*';
      if (src === 'JSON (emb.)') return 'JSON*';
      if (src === 'KV (emb.)') return 'KV*';
      if (src === 'CSV (emb.)') return 'CSV*';
      if (src === 'SQL (emb.)') return 'SQL*';
      if (src === 'Query') return 'QS';
      return src;
    }

    function valueTypeClass(vt) {
      if (vt === 'number') return 'tok-json-num';
      if (vt === 'boolean') return 'tok-json-bool';
      if (vt === 'null') return 'tok-json-null';
      return 'tok-json-str';
    }

    function extractNodeInspectValue(n) {
      if (!n) return null;
      if (n.type === 'json-number') return n.raw !== undefined ? String(n.raw) : String(n.value);
      if (n.type === 'json-string' || n.type === 'json-boolean') return n.value;
      if (n.type === 'json-null') return 'null';
      if (n.type === 'json-entry') return extractNodeInspectValue(n.valueNode);
      if (n.type === 'xml-text' || n.type === 'xml-cdata' || n.type === 'xml-comment') return n.text;
      if (n.type === 'xml-element') {
        if (n.children && n.children.length === 1 && (n.children[0].type === 'xml-text' || n.children[0].type === 'xml-cdata')) {
          return n.children[0].text;
        }
        return null;
      }
      if (n.type === 'xml-attr' || n.type === 'http-header' || n.type === 'log-kv' || n.type === 'query-param' || n.type === 'kv-pair' || n.type === 'csv-cell') return n.value;
      if (n.type === 'csv-row') return MMF.formatter.formatNode(n, { minify: true });
      if (n.type === 'sql-param') return n.value;
      if (n.type === 'sql-block') return MMF.formatter.buildExecutableSql ? MMF.formatter.buildExecutableSql(n) : n.rawSql;
      if (n.type === 'stack-frame') return n.text || n.raw;
      if (n.type === 'stack-section') return n.headerLine;
      if (n.type === 'stacktrace-block') return n.rawText;
      if (n.type === 'embedded-block') return n.decodedText;
      if (n.type === 'log-line') return n.text;
      return null;
    }

    function bindJumpButtons(container) {
      var btns = container.querySelectorAll('.js-jump-node');
      for (var i = 0; i < btns.length; i++) {
        btns[i].addEventListener('click', function () {
          var id = this.getAttribute('data-node-id');
          if (id && _callbacks.onRevealNode) {
            _callbacks.onRevealNode(id, { keepTab: true });
          }
        });
      }
    }

    function updateTabBadge(tabName, text) {
      var btn = document.querySelector('.analysis-tab-btn[data-tab="' + tabName + '"] .tab-badge');
      if (!btn) return;
      btn.textContent = text;
      btn.style.display = text ? 'inline-flex' : 'none';
    }

    return {
      init: init,
      setActiveTab: setActiveTab,
      getActiveTab: function () {
        return _activeTab;
      },
      setViewFilter: setViewFilter,
      updateData: updateData,
      resetTransientState: resetTransientState,
      refreshFields: renderFieldsList,
      renderLargeTraceNotice: renderLargeTraceNotice,
      applyExternalSearch: applyExternalSearch,
      navigateSearch: navigateSearch,
      getSearchState: getSearchStateSnapshot,
      highlightNodeFromViewer: highlightNodeFromViewer,
      extractNodeInspectValue: extractNodeInspectValue,
      openWarnings: function () {
        setActiveTab('fields');
        _warningsExpanded = true;
        renderWarningsBanner();
      },
      focusSearch: function () {
        setActiveTab('fields');
        var inp = document.getElementById('mmf-search-input');
        if (inp) {
          inp.focus();
          inp.select();
        }
      }
    };
  })();
})(window);
