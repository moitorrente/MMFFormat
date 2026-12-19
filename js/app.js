(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Main application controller:
   * - Initializes 3-pane resizable IDE layout
   * - Wires toolbar, drag&drop, paste auto-format, theme, indent, copy/export
   * - Manages History & Diff modals
   */
  MMF.app = (function () {
    var _initialized = false;
    var _prefs = null;
    var _currentTraceAst = null;
    var _currentAnalysis = null;
    var _viewFilter = 'all';
    var _toastTimer = null;
    var _diffCtrl = null;
    var _settingsCtrl = null;
    var _themeMedia = null;
    var _lastRawInput = '';
    var _lastInputGutterLines = -1;
    var _tabs = [];
    var _activeTabId = '';
    var _prevActiveTabId = '';
    var _tabSeq = 1;
    var _tabScrollState = {};
  var _tabFixedWidthSpecs = {};
    var _inputProcessTimer = null;
    var _dismissedCharSuggestionRaw = null;
    var _charSuggestionExpanded = false;
    var _selOccTimer = null;
    var _selOccText = '';
    var _draggingTabId = null;
    var _largeTraceState = {
      active: false,
      forcedFull: false,
      forcedRawRef: null,
      raw: '',
      lineStarts: null,
      startLine: 1,
      chunkCount: 300,
      totalLines: 0,
      bytes: 0,
      searchMatches: [],
      searchIdx: -1,
      searchTruncated: false
    };
    var _viewerFindState = {
      open: false,
      query: '',
      caseSensitive: false,
      useRegex: false,
      filterOnly: false
    };

    function setInputWithUndo(nextText, toastLabel, saveHist) {
      var inputEl = document.getElementById('trace-input');
      if (!inputEl) return;
      var prevText = inputEl.value;
      inputEl.value = nextText;
      MMF.renderer.resetState();
      updateInputStats();
      syncActiveTabContent(true);
      processInput(!!saveHist);
      if (prevText !== nextText) {
        showToast(toastLabel, {
          actionLabel: 'Deshacer',
          duration: 5000,
          onAction: function () {
            inputEl.value = prevText;
            MMF.renderer.resetState();
            updateInputStats();
            syncActiveTabContent(true);
            processInput(false);
            inputEl.focus();
          }
        });
      } else {
        showToast(toastLabel);
      }
    }

    function init() {
      if (_initialized) return;
      _initialized = true;
      _prefs = MMF.storage.loadPrefs();
      applyTheme(_prefs.theme);
      applySyntaxTheme(_prefs.syntaxTheme);
      applyAppearancePrefs();
      applyPanelLayout();
      applyViewerDisplayPrefs();
      bindSystemThemeListener();

      initTopbarIconsAndDropdowns();

      MMF.panels.init({
        onRevealNode: function (nodeId, revealOpts) {
          MMF.renderer.revealAndSelectNode(nodeId, revealOpts);
          if (_currentTraceAst && _currentTraceAst.nodeMap && _currentTraceAst.nodeMap[nodeId]) {
            syncInputToNode(_currentTraceAst.nodeMap[nodeId]);
          }
        },
        onToast: showToast,
        onSearchChange: syncViewerFindFromPanels,
        onTabChange: syncViewerFindAvailability,
        getIndent: function () {
          return typeof _prefs.indent === 'string' ? _prefs.indent : '  ';
        }
      });

      var indentSel = document.getElementById('indent-select');
      if (indentSel) {
        indentSel.value = indentToSelectValue(_prefs.indent);
        if (MMF.syncCustomSelect) MMF.syncCustomSelect(indentSel);
        indentSel.addEventListener('change', function () {
          _prefs.indent = selectValueToIndent(indentSel.value);
          MMF.storage.savePrefs(_prefs);
          if (MMF.syncCustomSelect) MMF.syncCustomSelect(indentSel);
          reRenderViewer();
          var labels = { '2': '2 espacios', '3': '3 espacios', '4': '4 espacios', tab: 'Tabs', '0': 'Sin sangría' };
          showToast('Sangría: ' + (labels[indentSel.value] || '2 espacios'));
        });
      }

      var inputEl = document.getElementById('trace-input');
      var gutterEl = document.getElementById('input-gutter');

      // Auto-format on input (adaptive debounce) & instant on paste
      function scheduleInputProcess() {
        if (_inputProcessTimer) clearTimeout(_inputProcessTimer);
        var delay = inputEl.value.length > 300000 ? 480 : 220;
        _inputProcessTimer = setTimeout(function () {
          _inputProcessTimer = null;
          processInput(false);
        }, delay);
      }

      inputEl.addEventListener('input', function () {
        updateInputStats();
        syncActiveTabContent(true);
        scheduleInputProcess();
      });

      inputEl.addEventListener('paste', function (e) {
        var clip = e.clipboardData ? e.clipboardData.getData('text') : '';
        var curTab = getActiveTab();
        var prev = inputEl.value;
        var hasPrev = !!(prev && prev.trim());
        var isFullReplace =
          hasPrev &&
          (inputEl.selectionStart || 0) === 0 &&
          (inputEl.selectionEnd || 0) === prev.length;

        if (clip && ((curTab && curTab.locked) || isFullReplace)) {
          e.preventDefault();
          applyIncomingTrace(clip, {
            label: 'Traza reemplazada',
            saveHist: true,
            collapseOnPaste: true
          });
          return;
        }

        setTimeout(function () {
          updateInputStats();
          syncActiveTabContent(true);
          processInput(true);
          maybeAutoCollapseOnPaste();
        }, 0);
      });

      inputEl.addEventListener('scroll', function () {
        if (gutterEl) gutterEl.scrollTop = inputEl.scrollTop;
      });

      ['keyup', 'click', 'select', 'focus'].forEach(function (evName) {
        inputEl.addEventListener(evName, updateInputCursorStatus);
      });

      inputEl.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        var indentUnit = _prefs.indent || '  ';
        var val = inputEl.value;
        var start = inputEl.selectionStart || 0;
        var end = inputEl.selectionEnd || 0;

        if (start === end && !e.shiftKey) {
          inputEl.value = val.slice(0, start) + indentUnit + val.slice(end);
          inputEl.selectionStart = inputEl.selectionEnd = start + indentUnit.length;
        } else {
          var lineStart = val.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
          var lineEndIdx = val.indexOf('\n', end);
          var blockEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
          var block = val.slice(lineStart, blockEnd);
          var lines = block.split('\n');
          var newLines = lines.map(function (ln) {
            if (!e.shiftKey) return indentUnit + ln;
            if (ln.indexOf(indentUnit) === 0) return ln.slice(indentUnit.length);
            if (ln.charAt(0) === '\t') return ln.slice(1);
            return ln.replace(/^ {1,4}/, '');
          });
          var replaced = newLines.join('\n');
          inputEl.value = val.slice(0, lineStart) + replaced + val.slice(blockEnd);
          inputEl.selectionStart = lineStart;
          inputEl.selectionEnd = lineStart + replaced.length;
        }
        updateInputStats();
        syncActiveTabContent(true);
        scheduleInputProcess();
      });

      document.getElementById('btn-clear').addEventListener('click', function () {
        var curTab = getActiveTab();
        var prev = inputEl.value;
        if (curTab && curTab.locked && prev.trim()) {
          showToast('Pestaña protegida: desprotégela desde clic derecho para limpiar');
          return;
        }
        resetTransientTabState();
        setViewFilter('all', false);
        if (prev.length > 0) {
          setInputWithUndo('', 'Entrada limpiada', false);
        } else {
          updateInputStats();
          processInput(false);
        }
        inputEl.focus();
      });

      var pasteInputBtn = document.getElementById('btn-input-paste');
      var emptyPasteBtn = document.getElementById('btn-empty-paste');
      if (emptyPasteBtn && pasteInputBtn) {
        emptyPasteBtn.addEventListener('click', function () {
          pasteInputBtn.click();
        });
      }
      if (pasteInputBtn) {
        pasteInputBtn.addEventListener('click', function () {
          if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
            showToast('Usa Ctrl+V en el cuadro de entrada');
            inputEl.focus();
            return;
          }
          navigator.clipboard.readText().then(
            function (clipText) {
              if (!clipText) {
                showToast('Portapapeles vacío');
                return;
              }
              applyIncomingTrace(clipText, {
                label: 'Pegado desde portapapeles',
                saveHist: true,
                collapseOnPaste: true
              });
            },
            function () {
              showToast('Permiso denegado: usa Ctrl+V');
              inputEl.focus();
            }
          );
        });
      }

      var openInputBtn = document.getElementById('btn-input-open');
      var emptyOpenBtn = document.getElementById('btn-empty-open');
      var filePickerEl = document.getElementById('input-file-picker');
      if (emptyOpenBtn && filePickerEl) {
        emptyOpenBtn.addEventListener('click', function () {
          filePickerEl.click();
        });
      }
      if (openInputBtn && filePickerEl) {
        openInputBtn.addEventListener('click', function () {
          filePickerEl.click();
        });
        filePickerEl.addEventListener('change', function () {
          var files = filePickerEl.files;
          if (!files || files.length === 0) return;
          var file = files[0];
          var reader = new FileReader();
          reader.onload = function (ev) {
            applyIncomingTrace(ev.target.result || '', {
              label: 'Archivo cargado: ' + file.name,
              suggestedTitle: file.name,
              saveHist: true,
              collapseOnPaste: true
            });
          };
          reader.readAsText(file);
          filePickerEl.value = '';
        });
      }

      var collapseInputBtn = document.getElementById('btn-input-collapse');
      if (collapseInputBtn) {
        collapseInputBtn.addEventListener('click', function () {
          _prefs.leftCollapsed = true;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
        });
      }

      var expandLeftBtn = document.getElementById('btn-expand-left');
      if (expandLeftBtn) {
        expandLeftBtn.addEventListener('click', function () {
          _prefs.leftCollapsed = false;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
          inputEl.focus();
        });
      }

      var collapseRightBtn = document.getElementById('btn-right-collapse');
      if (collapseRightBtn) {
        collapseRightBtn.addEventListener('click', function () {
          _prefs.rightCollapsed = true;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
        });
      }

      var expandRightBtn = document.getElementById('btn-expand-right');
      if (expandRightBtn) {
        expandRightBtn.addEventListener('click', function () {
          _prefs.rightCollapsed = false;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
        });
      }

      var inputWrapBtn = document.getElementById('btn-input-wrap');
      if (inputWrapBtn) {
        inputWrapBtn.addEventListener('click', function () {
          _prefs.inputWrap = !_prefs.inputWrap;
          MMF.storage.savePrefs(_prefs);
          applyViewerDisplayPrefs();
        });
      }

      var transformBtns = document.querySelectorAll('.js-input-transform');
      for (var tIdx = 0; tIdx < transformBtns.length; tIdx++) {
        transformBtns[tIdx].addEventListener('click', function () {
          closeAllDropdowns();
          var mode = this.getAttribute('data-transform');
          var raw = inputEl.value;
          if (!raw) {
            showToast('No hay texto en la entrada');
            return;
          }
          if (mode === 'unescape') {
            setInputWithUndo(MMF.transforms.unescapeText(raw), 'Texto desescapado', false);
          } else if (mode === 'xml-unescape') {
            setInputWithUndo(MMF.transforms.decodeXmlEntities(raw), 'Entidades XML decodificadas', false);
          } else if (mode === 'url-decode') {
            setInputWithUndo(MMF.transforms.decodeUrlText(raw), 'URL decodificada', false);
          } else if (mode === 'base64-decode') {
            var bRes = MMF.transforms.decodeBase64Text(raw);
            if (!bRes.ok) {
              showToast(bRes.error || 'Base64 inválido');
              return;
            }
            setInputWithUndo(bRes.text, 'Base64 decodificado', false);
          } else if (mode === 'strip-log') {
            setInputWithUndo(MMF.transforms.stripLogPrefixes(raw), 'Prefijos de log eliminados', false);
          } else if (mode === 'fix-chars') {
            runManualCharFix(raw);
          } else if (mode === 'fixed-width') {
            var curFw = _tabFixedWidthSpecs[_activeTabId] || '';
            var fwPromptVal = curFw === 'auto' ? '' : curFw;
            var spec = window.prompt('Anchos de columna separados por coma (ej. 8,14,8,7).\nDéjalo vacío para autodetección por espacios:', fwPromptVal);
            if (spec !== null) {
              var cleanSpec = spec.trim();
              _tabFixedWidthSpecs[_activeTabId] = cleanSpec || 'auto';
              processInput(false);
              showToast(cleanSpec ? 'Ancho fijo aplicado (' + cleanSpec + ')' : 'Ancho fijo detectado automáticamente');
            }
          } else if (mode === 'format-in-place') {
            var ast = _currentTraceAst || MMF.parseTrace(raw);
            var out = MMF.formatter.formatTrace(ast, {
              indent: _prefs.indent,
              expandEmbedded: true,
              expandBase64: false
            });
            if (out) setInputWithUndo(out, 'Entrada formateada', false);
          }
        });
      }

      // Statusbar bookmark controls
      document.getElementById('btn-bm-jump').addEventListener('click', function () { handleJumpBookmark(1); });
      document.getElementById('btn-bm-next').addEventListener('click', function () { handleJumpBookmark(1); });
      document.getElementById('btn-bm-prev').addEventListener('click', function () { handleJumpBookmark(-1); });
      document.getElementById('btn-bm-clear').addEventListener('click', function () {
        MMF.renderer.clearBookmarks();
        showToast('Marcadores eliminados');
      });

      document.getElementById('btn-expand-all').addEventListener('click', function () {
        MMF.renderer.expandAll();
      });
      document.getElementById('btn-collapse-all').addEventListener('click', function () {
        MMF.renderer.collapseAll();
      });
      document.getElementById('collapse-level-select').addEventListener('change', function () {
        var lvl = parseInt(this.value, 10);
        if (!isNaN(lvl)) {
          MMF.renderer.collapseToLevel(lvl);
        }
        this.value = '';
        if (MMF.syncCustomSelect) MMF.syncCustomSelect(this);
      });

      // Copy / Export actions
      function copyFormattedOutput() {
        closeAllDropdowns();
        if (_largeTraceState.active) {
          if (!_largeTraceState.raw) return;
          MMF.copyToClipboard(_largeTraceState.raw).then(function () {
            showToast('Traza copiada al portapapeles');
          });
          return;
        }
        if (!_currentTraceAst || _currentTraceAst.segments.length === 0) return;
        var txt = MMF.formatter.formatTrace(_currentTraceAst, {
          indent: _prefs.indent,
          expandEmbedded: true,
          expandBase64: false
        });
        MMF.copyToClipboard(txt).then(function () {
          showToast('Texto formateado copiado');
        });
      }

      document.getElementById('btn-copy-formatted').addEventListener('click', copyFormattedOutput);
      var copyFmtMenuBtn = document.getElementById('btn-copy-formatted-menu');
      if (copyFmtMenuBtn) {
        copyFmtMenuBtn.addEventListener('click', copyFormattedOutput);
      }

      document.getElementById('btn-copy-minified').addEventListener('click', function () {
        closeAllDropdowns();
        if (_largeTraceState.active) {
          showToast('Pulsa "Analizar completo" para minificar una traza grande');
          return;
        }
        if (!_currentTraceAst || _currentTraceAst.segments.length === 0) return;
        var txt = MMF.formatter.formatTrace(_currentTraceAst, {
          minify: true,
          expandEmbedded: false
        });
        MMF.copyToClipboard(txt).then(function () {
          showToast('Salida minificada copiada');
        });
      });

      var copyAnonBtn = document.getElementById('btn-copy-anonymized');
      if (copyAnonBtn) {
        copyAnonBtn.addEventListener('click', copyAnonymizedOutput);
      }

      var exportBtns = document.querySelectorAll('.js-export-ext');
      for (var exIdx = 0; exIdx < exportBtns.length; exIdx++) {
        exportBtns[exIdx].addEventListener('click', function () {
          closeAllDropdowns();
          var ext = this.getAttribute('data-ext');
          if (!ext) return;
          if (_largeTraceState.active) {
            if (!_largeTraceState.raw) return;
            MMF.downloadFile('traza_completa.' + ext, _largeTraceState.raw, 'text/plain;charset=utf-8');
            showToast('Descargado traza_completa.' + ext);
            return;
          }
          if (!_currentTraceAst || _currentTraceAst.segments.length === 0) return;
          var out = MMF.formatter.formatTrace(_currentTraceAst, {
            indent: _prefs.indent,
            expandEmbedded: true,
            expandBase64: false
          });
          var mime = ext === 'json' ? 'application/json;charset=utf-8' : ext === 'xml' ? 'application/xml;charset=utf-8' : ext === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
          MMF.downloadFile('traza_formateada.' + ext, out, mime);
          showToast('Descargado traza_formateada.' + ext);
        });
      }

      // Theme & Syntax color scheme toggles
      var syntaxSel = document.getElementById('syntax-theme-select');
      if (syntaxSel) {
        syntaxSel.addEventListener('change', function () {
          applySyntaxTheme(syntaxSel.value);
          MMF.storage.savePrefs(_prefs);
          var labels = {
            'default': 'Default',
            studio: 'Estudio',
            neon: 'Neón',
            nocturno: 'Nocturno',
            clasico: 'Clásico',
            pizarra: 'Pizarra',
            artico: 'Ártico',
            solar: 'Solar',
            tierra: 'Tierra',
            contraste: 'Alto contraste'
          };
          showToast('Sintaxis: ' + (labels[_prefs.syntaxTheme] || 'Default'));
        });
      }

      // Panel toggles
      document.getElementById('btn-toggle-left').addEventListener('click', function () {
        _prefs.leftCollapsed = !_prefs.leftCollapsed;
        MMF.storage.savePrefs(_prefs);
        applyPanelLayout();
      });
      document.getElementById('btn-toggle-right').addEventListener('click', function () {
        _prefs.rightCollapsed = !_prefs.rightCollapsed;
        MMF.storage.savePrefs(_prefs);
        applyPanelLayout();
      });

      // Status bar warnings click -> open warnings banner in Campos
      document.getElementById('status-warnings').addEventListener('click', function () {
        if (!_currentTraceAst || !_currentTraceAst.warnings || _currentTraceAst.warnings.length === 0) return;
        if (_prefs.rightCollapsed) {
          _prefs.rightCollapsed = false;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
        }
        MMF.panels.openWarnings();
      });

      // Viewer format filter pills
      var fmtFilterBar = document.getElementById('viewer-format-filter');
      if (fmtFilterBar) {
        fmtFilterBar.addEventListener('click', function (e) {
          var pill = e.target.closest('.fmt-pill');
          if (!pill) return;
          setViewFilter(pill.getAttribute('data-filter'), true);
        });
      }

      // Viewer display controls (Hide XML attrs, Word Wrap, Font size)
      var hideAttrsBtn = document.getElementById('btn-hide-xml-attrs');
      var wrapBtn = document.getElementById('btn-word-wrap');
      var fontDecBtn = document.getElementById('btn-font-dec');
      var fontIncBtn = document.getElementById('btn-font-inc');
      if (hideAttrsBtn) {
        hideAttrsBtn.addEventListener('click', function () {
          _prefs.hideXmlAttrs = !_prefs.hideXmlAttrs;
          MMF.storage.savePrefs(_prefs);
          applyViewerDisplayPrefs();
          showToast(_prefs.hideXmlAttrs ? 'Atributos XML ocultos en el visor' : 'Atributos XML visibles');
        });
      }
      if (wrapBtn) {
        wrapBtn.addEventListener('click', function () {
          _prefs.wordWrap = _prefs.wordWrap === false;
          MMF.storage.savePrefs(_prefs);
          applyViewerDisplayPrefs();
          showToast(_prefs.wordWrap ? 'Ajuste de línea activado' : 'Ajuste de línea desactivado (scroll horizontal)');
        });
      }
      if (fontDecBtn) {
        fontDecBtn.addEventListener('click', function () {
          var next = Math.max(10, (Number(_prefs.fontSize) || 13) - 1);
          _prefs.fontSize = next;
          MMF.storage.savePrefs(_prefs);
          applyViewerDisplayPrefs();
        });
      }
      if (fontIncBtn) {
        fontIncBtn.addEventListener('click', function () {
          var next = Math.min(20, (Number(_prefs.fontSize) || 13) + 1);
          _prefs.fontSize = next;
          MMF.storage.savePrefs(_prefs);
          applyViewerDisplayPrefs();
        });
      }

      // Context menu close on outside click / scroll
      initContextMenuEvents();

      // Modals, Tabs, Floating Find & Command Palette
      initViewerFindBar();
      initTraceTabs();
      initHistoryModal();
      initDiffModal();
      initSettingsModal();
      if (MMF.scratchpad && MMF.scratchpad.init) {
        MMF.scratchpad.init({
          getActiveTrace: function () {
            var el = document.getElementById('trace-input');
            return el ? el.value : '';
          },
          openInNewTab: function (text, title) {
            createTabWithContent(text, title || 'Editor', true);
          },
          sendToDiff: function (side, text, title) {
            if (_diffCtrl) _diffCtrl.loadSide(side, text, title || 'Editor');
          },
          getIndent: function () {
            return typeof _prefs.indent === 'string' ? _prefs.indent : '  ';
          },
          onToast: showToast
        });
        var spBtn = document.getElementById('btn-scratchpad');
        if (spBtn) spBtn.addEventListener('click', function () { MMF.scratchpad.open(); });
      }
      if (MMF.commands) {
        MMF.commands.init(buildCommandList);
      }
      var guideBtn = document.getElementById('btn-open-guide');
      if (guideBtn && MMF.commands) {
        guideBtn.addEventListener('click', function () { MMF.commands.openGuide(); });
      }
      var paletteBtn = document.getElementById('btn-open-palette');
      if (paletteBtn && MMF.commands) {
        paletteBtn.addEventListener('click', function () { MMF.commands.openPalette(); });
      }
      var shortcutsBtn = document.getElementById('btn-open-shortcuts');
      if (shortcutsBtn && MMF.commands) {
        shortcutsBtn.addEventListener('click', function () { MMF.commands.openShortcuts(); });
      }
      initDragAndDrop(inputEl);
      initSelectionOccurrenceHighlight();
      initSplitters();
      initKeyboardShortcuts();

      // Load active tab content
      var activeTab = getActiveTab();
      if (activeTab) {
        inputEl.value = activeTab.content || '';
        setViewFilter(activeTab.viewFilter || 'all', false);
      }
      updateInputStats();
      processInput(false);
    }

    function initTopbarIconsAndDropdowns() {
      var expBtn = document.getElementById('btn-expand-all');
      var colBtn = document.getElementById('btn-collapse-all');
      var copyBtn = document.getElementById('btn-copy-formatted');
      var diffBtn = document.getElementById('btn-diff');
      var spBtnTop = document.getElementById('btn-scratchpad');
      if (spBtnTop && MMF.icons && MMF.icons.notepad) spBtnTop.innerHTML = MMF.icons.notepad + ' Editor';
      var histBtn = document.getElementById('btn-history');
      var openInBtn = document.getElementById('btn-input-open');
      var clearInBtn = document.getElementById('btn-clear');
      var colInBtn = document.getElementById('btn-input-collapse');
      var expLeftBtn = document.getElementById('btn-expand-left');
      var colRightBtn = document.getElementById('btn-right-collapse');
      var expRightBtn = document.getElementById('btn-expand-right');

      var findBtn = document.getElementById('btn-viewer-find');
      if (findBtn) findBtn.innerHTML = MMF.icons.search;
      var findIcon = document.getElementById('viewer-find-icon');
      if (findIcon) findIcon.innerHTML = MMF.icons.search;
      if (expBtn) expBtn.innerHTML = MMF.icons.expand;
      if (colBtn) colBtn.innerHTML = MMF.icons.collapse;
      if (copyBtn) copyBtn.innerHTML = MMF.icons.copy + '<span>Copiar</span>';
      if (diffBtn) diffBtn.innerHTML = MMF.icons.diff + ' Comparar';
      if (histBtn) histBtn.innerHTML = MMF.icons.history + ' Historial';
      if (openInBtn) openInBtn.innerHTML = MMF.icons.folderOpen;
      if (clearInBtn) clearInBtn.innerHTML = MMF.icons.trash;
      if (colInBtn) colInBtn.innerHTML = MMF.icons.chevronLeft;
      if (expLeftBtn) expLeftBtn.innerHTML = MMF.icons.chevronRight + '<span>Entrada</span>';
      if (colRightBtn) colRightBtn.innerHTML = MMF.icons.chevronRight;
      if (expRightBtn) expRightBtn.innerHTML = MMF.icons.chevronLeft + '<span>Análisis</span>';
      var settingsBtn = document.getElementById('btn-settings');
      if (settingsBtn) settingsBtn.innerHTML = MMF.icons.settings;

      // Unified crisp SVG icons for search/navigation/clear buttons
      ['viewer-find-prev', 'btn-bm-prev', 'btn-diff-prev', 'btn-diff-search-prev'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.innerHTML = MMF.icons.arrowUp;
      });
      ['viewer-find-next', 'btn-bm-next', 'btn-diff-next', 'btn-diff-search-next'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.innerHTML = MMF.icons.arrowDown;
      });
      ['viewer-find-close', 'btn-bm-clear', 'btn-history-search-clear', 'btn-diff-search-clear', 'btn-guide-search-clear'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.innerHTML = MMF.icons.close;
      });

      wireDropdown('btn-export-menu', 'export-menu');
      wireDropdown('btn-input-transform', 'input-transform-menu');

      if (MMF.enhanceSelect) {
        MMF.enhanceSelect(document.getElementById('collapse-level-select'), {
          btnClass: 'btn',
          menuClass: 'dropdown-menu-right dropdown-menu-compact'
        });
        MMF.enhanceSelect(document.getElementById('indent-select'), {
          btnClass: 'viewer-indent-btn',
          menuClass: 'dropdown-menu-right dropdown-menu-compact'
        });
        MMF.enhanceSelect(document.getElementById('syntax-theme-select'), {
          btnClass: 'btn status-select-btn',
          menuClass: 'dropdown-menu-right dropdown-menu-compact',
          direction: 'up'
        });
        MMF.enhanceSelect(document.getElementById('diff-hist-a'), {
          btnClass: 'btn btn-xs diff-hist-btn',
          menuClass: 'dropdown-menu-right dropdown-menu-compact',
          wrapClass: 'diff-hist-wrap'
        });
        MMF.enhanceSelect(document.getElementById('diff-hist-b'), {
          btnClass: 'btn btn-xs diff-hist-btn',
          menuClass: 'dropdown-menu-right dropdown-menu-compact',
          wrapClass: 'diff-hist-wrap'
        });
      }

      document.addEventListener('click', function (e) {
        if (!e.target.closest('.dropdown-wrap')) {
          closeAllDropdowns();
        }
      });
    }

    function wireDropdown(triggerId, menuId) {
      var btn = document.getElementById(triggerId);
      var menu = document.getElementById(menuId);
      if (!btn || !menu) return;
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var wasOpen = menu.classList.contains('is-open');
        closeAllDropdowns();
        if (!wasOpen) {
          menu.classList.add('is-open');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    }

    function closeAllDropdowns() {
      var menus = document.querySelectorAll('.dropdown-menu.is-open');
      for (var i = 0; i < menus.length; i++) menus[i].classList.remove('is-open');
      var triggers = document.querySelectorAll('.dropdown-wrap [aria-expanded="true"]');
      for (var j = 0; j < triggers.length; j++) triggers[j].setAttribute('aria-expanded', 'false');
    }

    function processInput(saveToHistory) {
      var inputEl = document.getElementById('trace-input');
      var raw = inputEl.value;

      if (raw !== _lastRawInput) {
        _lastRawInput = raw;
        delete _tabFixedWidthSpecs[_activeTabId];
        MMF.renderer.clearBookmarks();
        if (_largeTraceState.forcedRawRef !== raw) {
          _largeTraceState.forcedFull = false;
          _largeTraceState.forcedRawRef = null;
        }
      }

      var ltOpts = getLargeTraceOptions();
      var ltCheck = ltOpts === null ? { isLarge: false } : (MMF.largeTrace ? MMF.largeTrace.isLarge(raw, ltOpts) : { isLarge: false });
      if (ltCheck.isLarge && !(_largeTraceState.forcedFull && _largeTraceState.forcedRawRef === raw)) {
        _largeTraceState.active = true;
        _largeTraceState.raw = raw;
        _largeTraceState.lineStarts = MMF.largeTrace.buildLineIndex(raw);
        _largeTraceState.startLine = 1;
        _largeTraceState.chunkCount = MMF.largeTrace.CHUNK_LINES;
        _largeTraceState.totalLines = ltCheck.lines;
        _largeTraceState.bytes = ltCheck.bytes;
        _largeTraceState.searchMatches = [];
        _largeTraceState.searchIdx = -1;
        _largeTraceState.searchTruncated = false;

        _currentTraceAst = null;
        _currentAnalysis = null;
        renderLargeTraceView();
        MMF.panels.renderLargeTraceNotice(ltCheck, forceFullLargeTrace);
        updateCharSuggestionBanner('');
        updateContextualControls();
        updateBreadcrumb(null);
        updateStatusBar();
        if (_viewerFindState.open) {
          updateViewerFindUi();
          if (_viewerFindState.query.trim()) runViewerFind(false);
        }
        return;
      }

      _largeTraceState.active = false;
      _largeTraceState.raw = '';
      _largeTraceState.lineStarts = null;
      _largeTraceState.searchMatches = [];
      _largeTraceState.searchIdx = -1;

      var parseOpts = _tabFixedWidthSpecs[_activeTabId] ? { fixedWidths: _tabFixedWidthSpecs[_activeTabId] } : undefined;
      _currentTraceAst = MMF.parseTrace(raw, parseOpts);
      _currentAnalysis = MMF.analyzer.analyze(_currentTraceAst);

      syncActiveFilterWithAnalysis();
      reRenderViewer();
      MMF.panels.updateData(_currentTraceAst, _currentAnalysis, _viewFilter);
      updateCharSuggestionBanner(raw);
      updateContextualControls();
      updateBreadcrumb(null);
      updateStatusBar();
      if (_viewerFindState.open) {
        updateViewerFindUi();
        if (_viewerFindState.query.trim()) {
          runViewerFind(false);
        }
      }

      if (saveToHistory && raw.trim() && _prefs.autoSaveHistory !== false) {
        var activeT = getActiveTab();
        MMF.storage.saveHistoryEntry(raw, _currentTraceAst.detectedFormat, activeT ? activeT.title : '');
      }
    }

    function renderLargeTraceView(highlightActive) {
      var viewer = document.getElementById('viewer-content');
      if (!viewer || !_largeTraceState.active) return;
      MMF.renderer.renderLargeTrace(viewer, _largeTraceState, {
        onLoadMore: function (delta) {
          _largeTraceState.chunkCount = Math.min(
            Math.max(1, _largeTraceState.totalLines - _largeTraceState.startLine + 1),
            _largeTraceState.chunkCount + (delta || 300)
          );
          renderLargeTraceView(false);
        },
        onLoadPrev: function () {
          _largeTraceState.startLine = Math.max(1, _largeTraceState.startLine - 300);
          renderLargeTraceView(false);
        },
        onGoToTop: function () {
          _largeTraceState.startLine = 1;
          _largeTraceState.chunkCount = MMF.largeTrace.CHUNK_LINES;
          renderLargeTraceView(false);
          viewer.scrollTop = 0;
        },
        onGotoLine: function (lineNum) {
          var target = Math.max(1, Math.min(_largeTraceState.totalLines, lineNum || 1));
          _largeTraceState.startLine = Math.max(1, target - 40);
          _largeTraceState.chunkCount = MMF.largeTrace.CHUNK_LINES;
          renderLargeTraceView(false);
          MMF.renderer.highlightLargeTraceSearch(
            viewer,
            _viewerFindState.open ? _viewerFindState.query : '',
            { caseSensitive: _viewerFindState.caseSensitive, useRegex: _viewerFindState.useRegex },
            target
          );
        },
        onForceFull: forceFullLargeTrace
      });

      if (_viewerFindState.open && _viewerFindState.query.trim()) {
        var activeLine =
          highlightActive && _largeTraceState.searchIdx >= 0 && _largeTraceState.searchMatches[_largeTraceState.searchIdx]
            ? _largeTraceState.searchMatches[_largeTraceState.searchIdx].lineNum
            : null;
        MMF.renderer.highlightLargeTraceSearch(
          viewer,
          _viewerFindState.query,
          { caseSensitive: _viewerFindState.caseSensitive, useRegex: _viewerFindState.useRegex },
          activeLine
        );
      }
    }

    function forceFullLargeTrace() {
      if (!_largeTraceState.active) return;
      _largeTraceState.forcedFull = true;
      _largeTraceState.forcedRawRef = _largeTraceState.raw;
      showToast('Analizando traza completa...');
      setTimeout(function () {
        processInput(false);
      }, 16);
    }

    function setViewFilter(vf, triggerRender) {
      _viewFilter = vf || 'all';
      var pills = document.querySelectorAll('#viewer-format-filter .fmt-pill');
      for (var i = 0; i < pills.length; i++) {
        pills[i].classList.toggle('is-active', pills[i].getAttribute('data-filter') === _viewFilter);
      }
      var actTab = getActiveTab();
      if (actTab) {
        actTab.viewFilter = _viewFilter;
        persistTabsDebounced();
      }
      if (triggerRender) {
        reRenderViewer();
        MMF.panels.setViewFilter(_viewFilter);
      }
    }

    function getFilterCountMap() {
      var counts = (_currentAnalysis && _currentAnalysis.formatCounts) || { xml: 0, json: 0, csv: 0, httpLog: 0 };
      return {
        xml: counts.xml || 0,
        json: counts.json || 0,
        csv: counts.csv || 0,
        'http-log': counts.httpLog || 0
      };
    }

    function syncActiveFilterWithAnalysis() {
      if (_viewFilter === 'all') return;
      var map = getFilterCountMap();
      if (!map[_viewFilter]) {
        setViewFilter('all', false);
      }
    }

    function updateContextualControls() {
      syncViewerFindAvailability();
      if (_largeTraceState.active) {
        var filterBarLt = document.getElementById('viewer-format-filter');
        if (filterBarLt) filterBarLt.hidden = true;
        var hideAttrsLt = document.getElementById('btn-hide-xml-attrs');
        if (hideAttrsLt) hideAttrsLt.hidden = true;
        var indentLt = document.getElementById('indent-select');
        if (indentLt) {
          indentLt.hidden = true;
          if (MMF.syncCustomSelect) MMF.syncCustomSelect(indentLt);
        }
        var foldLt = document.querySelector('.viewer-toolbar .topbar-segmented');
        if (foldLt) foldLt.hidden = true;
        var expLt = document.querySelectorAll('.js-export-ext');
        for (var eIdx = 0; eIdx < expLt.length; eIdx++) {
          expLt[eIdx].hidden = expLt[eIdx].getAttribute('data-ext') !== 'txt';
        }
        return;
      }

      var map = getFilterCountMap();
      var pills = document.querySelectorAll('#viewer-format-filter .fmt-pill');
      var activeCats = 0;
      for (var i = 0; i < pills.length; i++) {
        var f = pills[i].getAttribute('data-filter');
        if (f !== 'all') {
          var cnt = map[f] || 0;
          if (cnt > 0) activeCats += 1;
          pills[i].hidden = cnt === 0;
          var span = pills[i].querySelector('.fmt-pill-count');
          if (span) span.textContent = cnt > 0 ? String(cnt) : '';
        }
      }
      var filterBar = document.getElementById('viewer-format-filter');
      if (filterBar) filterBar.hidden = activeCats <= 1;

      var hasTrace = !!(_currentTraceAst && _currentTraceAst.segments && _currentTraceAst.segments.length > 0);
      var caps = (_currentAnalysis && _currentAnalysis.capabilities) || {
        hasXmlAttrs: false,
        hasCollapsible: false,
        hasIndentable: false
      };

      var hideAttrsBtn = document.getElementById('btn-hide-xml-attrs');
      if (hideAttrsBtn) hideAttrsBtn.hidden = !caps.hasXmlAttrs;

      var indentSel = document.getElementById('indent-select');
      if (indentSel) {
        indentSel.hidden = hasTrace && !caps.hasIndentable;
        if (MMF.syncCustomSelect) MMF.syncCustomSelect(indentSel);
      }

      var foldGroup = document.querySelector('.viewer-toolbar .topbar-segmented');
      if (foldGroup) foldGroup.hidden = !caps.hasCollapsible;

      var exportItems = document.querySelectorAll('.js-export-ext');
      for (var j = 0; j < exportItems.length; j++) {
        var ext = exportItems[j].getAttribute('data-ext');
        if (ext === 'json') exportItems[j].hidden = hasTrace && map.json === 0;
        else if (ext === 'xml') exportItems[j].hidden = hasTrace && map.xml === 0;
        else if (ext === 'csv') exportItems[j].hidden = hasTrace && map.csv === 0;
      }
    }

    function reRenderViewer() {
      clearSelectionOccurrences();
      if (_largeTraceState.active) {
        renderLargeTraceView(false);
        return;
      }
      var viewer = document.getElementById('viewer-content');
      MMF.renderer.render(viewer, _currentTraceAst, {
        indent: _prefs.indent,
        viewFilter: _viewFilter,
        csvDefaultView: _prefs.csvDefaultView || 'text',
        csvDefaultAlign: _prefs.csvDefaultAlign !== false,
        sqlShowValuesDefault: !!_prefs.sqlShowValuesDefault,
        onSelectNode: function (node, selectOpts) {
          MMF.panels.highlightNodeFromViewer(node, selectOpts);
          updateBreadcrumb(node);
          syncInputToNode(node);
        },
        onContextMenu: openViewerContextMenu,
        onBookmarksChange: updateBookmarkStatusPill,
        onResetFilter: function () {
          setViewFilter('all', true);
        },
        onToast: showToast
      });
    }

    function runManualCharFix(raw) {
      if (!MMF.transforms || !MMF.transforms.analyzeSuspiciousChars) return;
      var report = MMF.transforms.analyzeSuspiciousChars(raw);
      if (!report.hasIssues) {
        showToast('No se detectaron caracteres incorrectos');
        return;
      }
      if (report.fixableCount === 0) {
        _dismissedCharSuggestionRaw = null;
        _charSuggestionExpanded = true;
        updateCharSuggestionBanner(raw);
        showToast('Se detectó \\uFFFD: revisa el detalle para eliminar');
        return;
      }
      var res = MMF.transforms.fixSuspiciousChars(raw);
      if (res.changed) {
        setInputWithUndo(res.text, 'Caracteres corregidos (' + res.totalFixed + ')', false);
      } else {
        showToast('Sin cambios aplicables');
      }
    }

    function updateCharSuggestionBanner(raw) {
      var bar = document.getElementById('viewer-char-suggestion');
      if (!bar) return;
      if (!raw || _largeTraceState.active || _prefs.detectSuspiciousChars === false || !MMF.transforms || !MMF.transforms.analyzeSuspiciousChars) {
        bar.innerHTML = '';
        bar.hidden = true;
        return;
      }
      if (_dismissedCharSuggestionRaw === raw) {
        bar.hidden = true;
        return;
      }
      var report = MMF.transforms.analyzeSuspiciousChars(raw);
      if (!report.hasIssues) {
        _charSuggestionExpanded = false;
        bar.innerHTML = '';
        bar.hidden = true;
        return;
      }

      var summaryParts = report.items.slice(0, 3).map(function (it) {
        return it.label + ' (' + it.count + ')';
      });
      if (report.items.length > 3) summaryParts.push('+' + (report.items.length - 3) + ' más');

      var detailsHtml = _charSuggestionExpanded
        ? '<div class="char-sug-details">' +
          report.items
            .map(function (it) {
              var chkAttr = it.defaultChecked ? ' checked' : '';
              return (
                '<label class="char-sug-item">' +
                '<input type="checkbox" class="js-char-sug-chk" data-char-id="' + MMF.escapeHtml(it.id) + '"' + chkAttr + '>' +
                '<span><strong>' + MMF.escapeHtml(it.label) + '</strong> · ' + MMF.escapeHtml(it.actionLabel) + '</span>' +
                '<span class="char-sug-meta">' + it.count + ' · L' + it.firstLine + ':C' + it.firstCol + '</span>' +
                '</label>'
              );
            })
            .join('') +
          '</div>'
        : '';

      bar.innerHTML =
        '<div class="char-sug-main">' +
        '<span class="char-sug-badge">Caracteres (' + report.totalCount + ')</span>' +
        '<span class="char-sug-summary">Posibles caracteres incorrectos: ' + MMF.escapeHtml(summaryParts.join(', ')) + '</span>' +
        '<span class="char-sug-actions">' +
        '<button type="button" class="btn btn-xs js-char-sug-toggle">' + (_charSuggestionExpanded ? 'Ocultar' : 'Detalle') + '</button>' +
        '<button type="button" class="btn btn-xs btn-primary js-char-sug-apply">Corregir</button>' +
        '<button type="button" class="search-icon-btn js-char-sug-dismiss" title="Ocultar sugerencia" aria-label="Ocultar sugerencia">' + MMF.icons.close + '</button>' +
        '</span>' +
        '</div>' +
        detailsHtml;
      bar.hidden = false;

      var toggleBtn = bar.querySelector('.js-char-sug-toggle');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', function () {
          _charSuggestionExpanded = !_charSuggestionExpanded;
          updateCharSuggestionBanner(raw);
        });
      }

      var applyBtn = bar.querySelector('.js-char-sug-apply');
      if (applyBtn) {
        applyBtn.addEventListener('click', function () {
          var selectedIds = null;
          if (_charSuggestionExpanded) {
            selectedIds = [];
            var chks = bar.querySelectorAll('.js-char-sug-chk');
            for (var c = 0; c < chks.length; c++) {
              if (chks[c].checked) selectedIds.push(chks[c].getAttribute('data-char-id'));
            }
          } else if (report.fixableCount === 0) {
            selectedIds = report.items.map(function (x) { return x.id; });
          }
          var res = MMF.transforms.fixSuspiciousChars(raw, selectedIds);
          if (!res.changed) {
            showToast('Marca al menos una categoría para corregir');
            return;
          }
          setInputWithUndo(res.text, 'Caracteres corregidos (' + res.totalFixed + ')', false);
        });
      }

      var dismissBtn = bar.querySelector('.js-char-sug-dismiss');
      if (dismissBtn) {
        dismissBtn.addEventListener('click', function () {
          _dismissedCharSuggestionRaw = raw;
          bar.hidden = true;
        });
      }
    }

    function initContextMenuEvents() {
      document.addEventListener('click', function (e) {
        var menu = document.getElementById('viewer-context-menu');
        if (menu && menu.classList.contains('is-open') && !e.target.closest('#viewer-context-menu')) {
          menu.classList.remove('is-open');
        }
      });
      var viewer = document.getElementById('viewer-content');
      if (viewer) {
        viewer.addEventListener('scroll', function () {
          var menu = document.getElementById('viewer-context-menu');
          if (menu) menu.classList.remove('is-open');
        });
      }
    }

    function openViewerContextMenu(event, node, blockEl) {
      var menu = document.getElementById('viewer-context-menu');
      if (!menu || !node) return;
      var blockNode = MMF.renderer.getActiveBlockNode(node.id);
      var val = MMF.panels.extractNodeInspectValue ? MMF.panels.extractNodeInspectValue(node) : null;
      var pathStr = node.hybridPath || node.xpath || node.jsonPath || '/';

      menu.innerHTML =
        (blockNode
          ? '<button type="button" class="ctx-menu-item js-ctx-copy-blk">Copiar bloque formateado</button>' +
            '<button type="button" class="ctx-menu-item js-ctx-min-blk">Copiar bloque minificado</button>'
          : '') +
        (val !== null ? '<button type="button" class="ctx-menu-item js-ctx-copy-val">Copiar valor</button>' : '') +
        '<button type="button" class="ctx-menu-item js-ctx-copy-path">Copiar ruta</button>' +
        (blockEl
          ? '<div class="ctx-menu-sep"></div>' +
            '<button type="button" class="ctx-menu-item js-ctx-toggle-blk">' +
            (blockEl.classList.contains('is-collapsed') ? 'Expandir bloque' : 'Colapsar bloque') +
            '</button>'
          : '');

      var uiScaleCtx = MMF.getUiScale ? MMF.getUiScale() : 1;
      var x = Math.min(event.clientX / uiScaleCtx, (window.innerWidth / uiScaleCtx) - 210);
      var y = Math.min(event.clientY / uiScaleCtx, (window.innerHeight / uiScaleCtx) - 180);
      menu.style.left = Math.max(6, x) + 'px';
      menu.style.top = Math.max(6, y) + 'px';
      menu.classList.add('is-open');

      menu.onclick = function (ev) {
        var item = ev.target.closest('.ctx-menu-item');
        if (!item) return;
        menu.classList.remove('is-open');
        if (item.classList.contains('js-ctx-copy-blk') && blockNode) {
          var bOut = MMF.formatter.formatNode(blockNode, {
            indent: _prefs.indent,
            expandEmbedded: true,
            expandBase64: false
          });
          MMF.copyToClipboard(bOut).then(function () {
            showToast('Bloque copiado formateado');
          });
        } else if (item.classList.contains('js-ctx-min-blk') && blockNode) {
          var mOut = MMF.formatter.formatNode(blockNode, { minify: true, expandEmbedded: false });
          MMF.copyToClipboard(mOut).then(function () {
            showToast('Bloque minificado copiado');
          });
        } else if (item.classList.contains('js-ctx-copy-val') && val !== null) {
          MMF.copyToClipboard(String(val)).then(function () {
            showToast('Valor copiado');
          });
        } else if (item.classList.contains('js-ctx-copy-path')) {
          MMF.copyToClipboard(pathStr).then(function () {
            showToast('Ruta copiada');
          });
        } else if (item.classList.contains('js-ctx-toggle-blk') && blockEl) {
          blockEl.classList.toggle('is-collapsed');
        }
      };
    }

    function updateBreadcrumb(node) {
      var bar = document.getElementById('viewer-breadcrumb');
      if (!bar) return;
      if (!node || !_currentTraceAst) {
        bar.innerHTML = '';
        bar.hidden = true;
        return;
      }

      bar.hidden = false;

      var chain = MMF.renderer.getAncestorChain(node.id);
      var blockNode = MMF.renderer.getActiveBlockNode(node.id);
      var pathStr = node.hybridPath || node.xpath || node.jsonPath || '/';

      var crumbsHtml = chain
        .map(function (c, idx) {
          var sep = idx > 0 ? '<span class="crumb-sep">›</span>' : '';
          var cls = idx === chain.length - 1 ? 'crumb-btn is-current' : 'crumb-btn';
          return sep + '<button type="button" class="' + cls + '" data-node-id="' + c.id + '">' + MMF.escapeHtml(c.label) + '</button>';
        })
        .join('');

      bar.innerHTML =
        '<div class="crumb-trail">' + crumbsHtml + '</div>' +
        '<div class="crumb-actions">' +
        (blockNode
          ? '<button type="button" class="btn btn-xs js-crumb-copy-blk" title="Copiar bloque activo formateado">Copiar bloque</button>' +
            '<button type="button" class="btn btn-xs js-crumb-min-blk" title="Copiar bloque activo minificado">Minificar</button>'
          : '') +
        '<button type="button" class="btn btn-xs js-crumb-copy-path" title="Copiar ruta">Ruta</button>' +
        '</div>';

      bar.onclick = function (e) {
        var cBtn = e.target.closest('.crumb-btn');
        if (cBtn) {
          var id = cBtn.getAttribute('data-node-id');
          if (id) MMF.renderer.revealAndSelectNode(id, { keepTab: true });
          return;
        }
        if (e.target.closest('.js-crumb-copy-blk') && blockNode) {
          var txt = MMF.formatter.formatNode(blockNode, {
            indent: _prefs.indent,
            expandEmbedded: true,
            expandBase64: false
          });
          MMF.copyToClipboard(txt).then(function () {
            showToast('Bloque copiado formateado');
          });
          return;
        }
        if (e.target.closest('.js-crumb-min-blk') && blockNode) {
          var minTxt = MMF.formatter.formatNode(blockNode, { minify: true, expandEmbedded: false });
          MMF.copyToClipboard(minTxt).then(function () {
            showToast('Bloque minificado copiado');
          });
          return;
        }
        if (e.target.closest('.js-crumb-copy-path')) {
          MMF.copyToClipboard(pathStr).then(function () {
            showToast('Ruta copiada');
          });
        }
      };
    }

    function updateInputGutter(lineCount) {
      var gutter = document.getElementById('input-gutter');
      if (!gutter || (_prefs && _prefs.inputWrap)) return;
      var total = Math.max(1, Math.min(20000, lineCount || 1));
      if (total !== _lastInputGutterLines) {
        _lastInputGutterLines = total;
        var nums = new Array(total);
        for (var i = 0; i < total; i++) nums[i] = String(i + 1);
        gutter.textContent = nums.join('\n');
      }
      var inputEl = document.getElementById('trace-input');
      if (inputEl) gutter.scrollTop = inputEl.scrollTop;
    }

    function updateInputCursorStatus() {
      var inputEl = document.getElementById('trace-input');
      var el = document.getElementById('input-cursor');
      if (!inputEl || !el) return;
      var val = inputEl.value;
      var start = inputEl.selectionStart || 0;
      var end = inputEl.selectionEnd || 0;
      var lc = MMF.lineColFromOffset(val, start);
      var sel = end > start ? ' · ' + (end - start) + ' sel.' : '';
      el.textContent = 'Lín ' + lc.line + ', Col ' + lc.col + sel;
    }

    function syncInputToNode(node) {
      var inputEl = document.getElementById('trace-input');
      var gutter = document.getElementById('input-gutter');
      if (!inputEl || !_prefs || _prefs.leftCollapsed || !node) return;
      if (typeof node.startOffset !== 'number' || node.startOffset < 0 || node.startOffset > inputEl.value.length) return;
      var start = node.startOffset;
      var end = typeof node.endOffset === 'number' && node.endOffset >= start && node.endOffset <= inputEl.value.length
        ? node.endOffset
        : start;
      var line = node.line || MMF.lineColFromOffset(inputEl.value, start).line;
      var lineHeightPx = 17.5;
      var targetScroll = Math.max(0, (line - 1) * lineHeightPx - inputEl.clientHeight * 0.35);
      inputEl.scrollTop = targetScroll;
      if (gutter) gutter.scrollTop = inputEl.scrollTop;
      try {
        inputEl.setSelectionRange(start, end);
      } catch (e) {
        // ignore if unsupported
      }
      updateInputCursorStatus();
    }

    function maybeAutoCollapseOnPaste() {
      var inputEl = document.getElementById('trace-input');
      if (!_prefs || !_prefs.autoCollapseOnPaste || _prefs.leftCollapsed || !inputEl || !inputEl.value.trim()) return;
      _prefs.leftCollapsed = true;
      MMF.storage.savePrefs(_prefs);
      applyPanelLayout();
      showToast('Entrada plegada al pegar', {
        actionLabel: 'Abrir input',
        duration: 4500,
        onAction: function () {
          _prefs.leftCollapsed = false;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
        }
      });
    }

    function updateInputPanelControls() {
      var inputEl = document.getElementById('trace-input');
      if (!inputEl) return;
      var hasText = inputEl.value.length > 0;
      var hasTrimmed = !!(hasText && inputEl.value.trim());

      var trWrap = document.getElementById('input-transform-dropdown');
      var clearBtn = document.getElementById('btn-clear');
      var openBtn = document.getElementById('btn-input-open');
      var pasteBtn = document.getElementById('btn-input-paste');
      var emptyEl = document.getElementById('input-empty-state');
      if (trWrap) trWrap.hidden = !hasText;
      if (clearBtn) clearBtn.hidden = !hasText;
      if (openBtn) openBtn.hidden = !hasText;
      if (pasteBtn) pasteBtn.hidden = !hasText;
      if (emptyEl) emptyEl.hidden = hasText;

      var curTab = getActiveTab();
      var willOpenNewTab =
        hasTrimmed &&
        ((curTab && curTab.locked) || (_prefs && _prefs.pasteInNewTab && _tabs.length < 8));
      if (pasteBtn) {
        pasteBtn.innerHTML = willOpenNewTab ? '<span class="paste-plus">+</span> Pegar' : 'Pegar';
        pasteBtn.classList.toggle('is-new-tab', willOpenNewTab);
        pasteBtn.title = willOpenNewTab
          ? (curTab && curTab.locked
            ? 'Pestaña protegida: pega el portapapeles en una pestaña nueva'
            : 'Pegar del portapapeles en una pestaña nueva')
          : 'Pegar del portapapeles';
      }
    }

    function updateInputStats() {
      var inputEl = document.getElementById('trace-input');
      var el = document.getElementById('input-meta');
      if (!inputEl || !el) return;
      var text = inputEl.value;
      var lines = MMF.countLines(text);
      el.textContent = lines + ' líneas · ' + MMF.formatBytes(text.length);
      updateInputGutter(lines);
      updateInputCursorStatus();
      updateInputPanelControls();
    }

    function updateStatusBar() {
      var barFmt = document.getElementById('status-format');
      var barStats = document.getElementById('status-stats');
      var barWarns = document.getElementById('status-warnings');
      if (_largeTraceState.active) {
        barFmt.textContent = 'Formato: Traza grande (Modo ligero)';
        barStats.textContent = MMF.formatBytes(_largeTraceState.bytes) + ' · ' + _largeTraceState.totalLines + ' líneas · Modo ligero';
        barWarns.textContent = 'Modo ligero';
        barWarns.className = 'status-pill status-warn';
        return;
      }
      if (!_currentTraceAst) return;

      var s = _currentTraceAst.stats;
      var wCount = (_currentTraceAst.warnings || []).length;
      barFmt.textContent = 'Formato: ' + _currentTraceAst.detectedFormat;
      barStats.textContent =
        MMF.formatBytes(s.bytes) + ' · ' + s.lines + ' líneas · ' + s.nodeCount + ' nodos · ' + s.embeddedCount + ' embebidos · ' + s.base64Count + ' Base64';
      barWarns.textContent = wCount > 0 ? wCount + ' aviso(s)' : 'Sin errores';
      barWarns.className = 'status-pill ' + (wCount > 0 ? 'status-warn' : 'status-ok');
    }

    function getLargeTraceOptions() {
      var mode = (_prefs && _prefs.largeTraceThreshold) || '1mb';
      if (mode === 'off') return null;
      if (mode === '512kb') return { maxBytes: 512 * 1024, maxLines: 8000 };
      if (mode === '2mb') return { maxBytes: 2 * 1024 * 1024, maxLines: 30000 };
      return { maxBytes: 1024 * 1024, maxLines: 15000 };
    }

    function resolveEffectiveTheme(themePref) {
      if (themePref === 'light') return 'light';
      if (themePref === 'auto') {
        try {
          if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
            return 'light';
          }
        } catch (e) { /* ignore */ }
        return 'dark';
      }
      return 'dark';
    }

    function bindSystemThemeListener() {
      try {
        if (!window.matchMedia) return;
        _themeMedia = window.matchMedia('(prefers-color-scheme: light)');
        var onChange = function () {
          if (_prefs && _prefs.theme === 'auto') {
            applyTheme('auto');
          }
        };
        if (_themeMedia.addEventListener) _themeMedia.addEventListener('change', onChange);
        else if (_themeMedia.addListener) _themeMedia.addListener(onChange);
      } catch (e) { /* ignore */ }
    }

    function toggleThemeQuick() {
      var eff = resolveEffectiveTheme(_prefs.theme);
      _prefs.theme = eff === 'dark' ? 'light' : 'dark';
      MMF.storage.savePrefs(_prefs);
      applyTheme(_prefs.theme);
      if (_settingsCtrl) _settingsCtrl.syncUi();
    }

    function applyTheme(theme) {
      var eff = resolveEffectiveTheme(theme);
      document.documentElement.setAttribute('data-theme', eff);
    }

    function applyAppearancePrefs() {
      var root = document.documentElement;
      if (!_prefs) return;
      var accents = { blue: 1, indigo: 1, emerald: 1, amber: 1, cyan: 1, rose: 1 };
      var fonts = { system: 1, consolas: 1, fira: 1, classic: 1 };
      var lhs = { compact: 1, normal: 1, relaxed: 1 };
      var uiScale = Math.max(80, Math.min(130, parseInt(_prefs.uiScale, 10) || 100));
      _prefs.uiScale = uiScale;
      var scaleFactor = uiScale / 100;
      root.style.setProperty('--ui-scale', String(scaleFactor));
      root.setAttribute('data-ui-scale', String(scaleFactor));
      root.setAttribute('data-accent', accents[_prefs.accentColor] ? _prefs.accentColor : 'blue');
      root.setAttribute('data-code-font', fonts[_prefs.codeFont] ? _prefs.codeFont : 'system');
      root.setAttribute('data-line-height', lhs[_prefs.lineHeight] ? _prefs.lineHeight : 'normal');
      root.setAttribute('data-density', _prefs.uiDensity === 'compact' ? 'compact' : 'normal');
      root.setAttribute('data-motion', _prefs.reducedMotion ? 'reduced' : 'normal');

      var viewer = document.getElementById('viewer-content');
      if (viewer) {
        viewer.classList.toggle('hide-line-numbers', _prefs.showLineNumbers === false);
        viewer.classList.toggle('hide-scope-guides', _prefs.showScopeGuides === false);
        viewer.classList.toggle('no-active-line-hl', _prefs.highlightActiveLine === false);
      }

      var spBtn = document.getElementById('btn-scratchpad');
      if (spBtn) spBtn.hidden = !_prefs.showScratchpadButton;
    }

    function applySyntaxTheme(syntax) {
      var allowed = {
        'default': 1,
        studio: 1,
        neon: 1,
        nocturno: 1,
        clasico: 1,
        pizarra: 1,
        artico: 1,
        solar: 1,
        tierra: 1,
        contraste: 1
      };
      var val = allowed[syntax] ? syntax : 'default';
      if (_prefs) _prefs.syntaxTheme = val;
      document.documentElement.setAttribute('data-syntax', val);
      var sel = document.getElementById('syntax-theme-select');
      if (sel) {
        if (sel.value !== val) sel.value = val;
        if (MMF.syncCustomSelect) MMF.syncCustomSelect(sel);
      }
    }

    function applyViewerDisplayPrefs() {
      var size = Math.max(10, Math.min(20, Number(_prefs.fontSize) || 13));
      _prefs.fontSize = size;
      var wrapOn = _prefs.wordWrap !== false;
      _prefs.wordWrap = wrapOn;

      var viewer = document.getElementById('viewer-content');
      if (viewer) {
        viewer.style.setProperty('--viewer-font-size', size + 'px');
        viewer.classList.toggle('no-wrap', !wrapOn);
        viewer.classList.toggle('hide-xml-attrs', !!_prefs.hideXmlAttrs);
      }

      var hideAttrsBtn = document.getElementById('btn-hide-xml-attrs');
      if (hideAttrsBtn) {
        hideAttrsBtn.classList.toggle('is-active', !!_prefs.hideXmlAttrs);
        hideAttrsBtn.title = _prefs.hideXmlAttrs ? 'Mostrar atributos XML en el visor' : 'Ocultar atributos XML en el visor';
      }

      var wrapBtn = document.getElementById('btn-word-wrap');
      if (wrapBtn) {
        wrapBtn.innerHTML = MMF.icons.wrap + ' Wrap';
        wrapBtn.classList.toggle('is-active', wrapOn);
        wrapBtn.title = wrapOn ? 'Ajuste de línea activado (clic para desactivar)' : 'Ajuste de línea desactivado (clic para activar)';
      }

      var decBtn = document.getElementById('btn-font-dec');
      var incBtn = document.getElementById('btn-font-inc');
      if (decBtn) {
        decBtn.disabled = size <= 10;
        decBtn.title = 'Reducir tamaño de fuente (actual: ' + size + 'px)';
      }
      if (incBtn) {
        incBtn.disabled = size >= 20;
        incBtn.title = 'Aumentar tamaño de fuente (actual: ' + size + 'px)';
      }

      var editorWrap = document.getElementById('input-editor-wrap');
      var inputEl = document.getElementById('trace-input');
      var inputWrapBtn = document.getElementById('btn-input-wrap');
      var inWrap = !!_prefs.inputWrap;
      if (editorWrap) editorWrap.classList.toggle('is-wrap', inWrap);
      if (inputEl) inputEl.setAttribute('wrap', inWrap ? 'soft' : 'off');
      if (inputWrapBtn) {
        inputWrapBtn.innerHTML = MMF.icons.wrap + ' Wrap';
        inputWrapBtn.classList.toggle('is-active', inWrap);
        inputWrapBtn.title = inWrap ? 'Ajuste de línea activado en entrada' : 'Ajuste de línea desactivado en entrada (números visibles)';
      }
      if (!inWrap && inputEl) {
        updateInputGutter(MMF.countLines(inputEl.value));
      }
    }

    function applyPanelLayout() {
      var ws = document.getElementById('workspace');
      var leftPane = document.getElementById('pane-left');
      var rightPane = document.getElementById('pane-right');
      var splLeft = document.getElementById('splitter-left');
      var splRight = document.getElementById('splitter-right');
      if (!ws || !leftPane || !rightPane) return;

      leftPane.classList.toggle('is-pane-collapsed', !!_prefs.leftCollapsed);
      splLeft.classList.toggle('is-pane-collapsed', !!_prefs.leftCollapsed);
      rightPane.classList.toggle('is-pane-collapsed', !!_prefs.rightCollapsed);
      splRight.classList.toggle('is-pane-collapsed', !!_prefs.rightCollapsed);

      leftPane.style.width = _prefs.leftCollapsed ? '0px' : _prefs.leftWidth + 'px';
      rightPane.style.width = _prefs.rightCollapsed ? '0px' : _prefs.rightWidth + 'px';

      var leftBtn = document.getElementById('btn-toggle-left');
      var rightBtn = document.getElementById('btn-toggle-right');
      leftBtn.classList.toggle('is-active', !_prefs.leftCollapsed);
      rightBtn.classList.toggle('is-active', !_prefs.rightCollapsed);
      leftBtn.innerHTML = _prefs.leftCollapsed ? MMF.icons.panelLeftOff : MMF.icons.panelLeft;
      rightBtn.innerHTML = _prefs.rightCollapsed ? MMF.icons.panelRightOff : MMF.icons.panelRight;
      leftBtn.title = _prefs.leftCollapsed ? 'Mostrar panel de entrada (Ctrl+B)' : 'Ocultar panel de entrada (Ctrl+B)';
      rightBtn.title = _prefs.rightCollapsed ? 'Mostrar panel de análisis' : 'Ocultar panel de análisis';
      var expLeftReopen = document.getElementById('btn-expand-left');
      var expRightReopen = document.getElementById('btn-expand-right');
      if (expLeftReopen) expLeftReopen.hidden = !_prefs.leftCollapsed;
      if (expRightReopen) expRightReopen.hidden = !_prefs.rightCollapsed;
      syncViewerFindAvailability();
    }

    function initSplitters() {
      setupSplitter('splitter-left', function (dx, startW) {
        var next = Math.max(200, Math.min(680, startW + dx));
        _prefs.leftWidth = next;
        document.getElementById('pane-left').style.width = next + 'px';
      }, function () {
        return _prefs.leftWidth;
      });

      setupSplitter('splitter-right', function (dx, startW) {
        var next = Math.max(240, Math.min(720, startW - dx));
        _prefs.rightWidth = next;
        document.getElementById('pane-right').style.width = next + 'px';
      }, function () {
        return _prefs.rightWidth;
      });
    }

    function setupSplitter(splitterId, onDrag, getStartW) {
      var spl = document.getElementById(splitterId);
      if (!spl) return;
      spl.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var startX = e.clientX;
        var startW = getStartW();
        spl.classList.add('is-dragging');
        document.body.classList.add('is-resizing');

        function onMove(ev) {
          var scaleDrag = MMF.getUiScale ? MMF.getUiScale() : 1;
          onDrag((ev.clientX - startX) / scaleDrag, startW);
        }
        function onUp() {
          spl.classList.remove('is-dragging');
          document.body.classList.remove('is-resizing');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          MMF.storage.savePrefs(_prefs);
        }
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }

    function clearSelectionOccurrences() {
      try {
        if (window.CSS && window.CSS.highlights) {
          window.CSS.highlights.delete('mmf-sel-occ');
        }
      } catch (e) { /* ignore */ }
      var pill = document.getElementById('status-sel-occ');
      if (pill) {
        pill.hidden = true;
        pill.textContent = '';
      }
      _selOccText = '';
    }

    function updateSelectionOccurrences() {
      var viewerEl = document.getElementById('viewer-content');
      if (!viewerEl || !MMF.findTextRanges) {
        clearSelectionOccurrences();
        return;
      }
      if (document.querySelector('.mmf-modal.is-open')) {
        clearSelectionOccurrences();
        return;
      }
      var sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        clearSelectionOccurrences();
        return;
      }
      var anchor = sel.anchorNode;
      var focus = sel.focusNode;
      if (!anchor || !focus || !viewerEl.contains(anchor) || !viewerEl.contains(focus)) {
        clearSelectionOccurrences();
        return;
      }
      var selText = String(sel.toString() || '').trim();
      if (
        selText.length < 2 ||
        selText.length > 100 ||
        selText.indexOf('\n') !== -1 ||
        !/[A-Za-z0-9_\u00C0-\u024F]/.test(selText)
      ) {
        clearSelectionOccurrences();
        return;
      }

      var activeRange = null;
      try { activeRange = sel.getRangeAt(0); } catch (e) { activeRange = null; }
      var res = MMF.findTextRanges(viewerEl, selText, {
        excludeRange: activeRange,
        maxRanges: 300,
        caseSensitive: false
      });

      if (res.totalCount < 1) {
        clearSelectionOccurrences();
        return;
      }

      try {
        if (window.CSS && window.CSS.highlights && typeof window.Highlight === 'function') {
          if (res.ranges.length > 0) {
            var hl = new window.Highlight();
            for (var i = 0; i < res.ranges.length; i++) {
              hl.add(res.ranges[i]);
            }
            window.CSS.highlights.set('mmf-sel-occ', hl);
          } else {
            window.CSS.highlights.delete('mmf-sel-occ');
          }
        }
      } catch (e) { /* ignore unsupported highlight API */ }

      var pill = document.getElementById('status-sel-occ');
      if (pill) {
        pill.textContent = 'Sel: "' + MMF.truncate(selText, 20) + '" · ' + (res.capped ? '300+' : res.totalCount) + '×';
        pill.hidden = false;
      }
      _selOccText = selText;
    }

    function initSelectionOccurrenceHighlight() {
      document.addEventListener('selectionchange', function () {
        if (_selOccTimer) clearTimeout(_selOccTimer);
        _selOccTimer = setTimeout(updateSelectionOccurrences, 90);
      });
      var pill = document.getElementById('status-sel-occ');
      if (pill) {
        pill.addEventListener('click', function () {
          if (!_selOccText) return;
          if (isCamposSearchVisible()) {
            if (_viewerFindState.open) closeViewerFindBar(false);
            if (MMF.panels && MMF.panels.applyExternalSearch) {
              MMF.panels.applyExternalSearch({ query: _selOccText }, true);
            }
            if (MMF.panels && MMF.panels.focusSearch) {
              MMF.panels.focusSearch();
            }
            return;
          }
          _viewerFindState.query = _selOccText;
          openViewerFindBar();
        });
      }
    }

    function initDragAndDrop(inputEl) {
      var overlay = document.getElementById('drop-overlay');
      var dragCounter = 0;

      function isFileDrag(e) {
        if (_draggingTabId) return false;
        var dt = e.dataTransfer;
        if (!dt || !dt.types) return false;
        return Array.prototype.indexOf.call(dt.types, 'Files') !== -1;
      }

      document.addEventListener('dragenter', function (e) {
        if (!isFileDrag(e)) return;
        var dm = document.getElementById('modal-diff');
        if (dm && dm.classList.contains('is-open')) return;
        e.preventDefault();
        dragCounter += 1;
        if (overlay) overlay.classList.add('is-visible');
      });
      document.addEventListener('dragleave', function (e) {
        if (!isFileDrag(e)) return;
        var dm = document.getElementById('modal-diff');
        if (dm && dm.classList.contains('is-open')) return;
        e.preventDefault();
        dragCounter -= 1;
        if (dragCounter <= 0) {
          dragCounter = 0;
          if (overlay) overlay.classList.remove('is-visible');
        }
      });
      document.addEventListener('dragover', function (e) {
        if (!isFileDrag(e)) return;
        var dm = document.getElementById('modal-diff');
        if (dm && dm.classList.contains('is-open')) return;
        e.preventDefault();
      });
      document.addEventListener('drop', function (e) {
        if (!isFileDrag(e)) return;
        var dm = document.getElementById('modal-diff');
        if (dm && dm.classList.contains('is-open')) return;
        e.preventDefault();
        dragCounter = 0;
        if (overlay) overlay.classList.remove('is-visible');
        var files = e.dataTransfer && e.dataTransfer.files;
        if (!files || files.length === 0) return;
        var file = files[0];
        var reader = new FileReader();
        reader.onload = function (ev) {
          applyIncomingTrace(ev.target.result || '', {
            label: 'Archivo cargado: ' + file.name,
            suggestedTitle: file.name,
            saveHist: true,
            collapseOnPaste: true
          });
        };
        reader.readAsText(file);
      });
    }

    function formatRelativeTime(isoStr) {
      var ts = new Date(isoStr).getTime();
      if (isNaN(ts)) return '';
      var diffSec = Math.floor((Date.now() - ts) / 1000);
      if (diffSec < 60) return 'ahora';
      var diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return 'hace ' + diffMin + ' min';
      var diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) return 'hace ' + diffHr + ' h';
      var diffDay = Math.floor(diffHr / 24);
      if (diffDay === 1) return 'ayer';
      if (diffDay < 7) return 'hace ' + diffDay + ' d';
      return new Date(ts).toLocaleDateString();
    }

    function initHistoryModal() {
      var modal = document.getElementById('modal-history');
      var listEl = document.getElementById('history-list');
      var previewEl = document.getElementById('history-preview');
      var searchInp = document.getElementById('history-search-input');
      var searchIcon = document.getElementById('history-search-icon');
      var searchClearBtn = document.getElementById('btn-history-search-clear');
      var countBadge = document.getElementById('history-count-badge');
      var filterBtns = modal.querySelectorAll('#history-filter-pills .fmt-pill');
      if (searchIcon) searchIcon.innerHTML = MMF.icons.search;

      var _editingId = null;
      var _selectedId = null;
      var _visibleEntries = [];
      var _filter = 'all';
      var _search = '';

      function openHistory() {
        _editingId = null;
        renderHistoryModal();
        modal.classList.add('is-open');
        if (searchInp) {
          searchInp.focus();
          searchInp.select();
        }
      }

      function matchesFilter(entry) {
        if (_filter === 'pinned') return !!entry.pinned;
        if (_filter === 'xml') return /xml/i.test(entry.format || '');
        if (_filter === 'json') return /json/i.test(entry.format || '');
        if (_filter === 'kv') return /clave|kv/i.test(entry.format || '');
        return true;
      }

      function matchesSearch(entry) {
        var q = _search.trim().toLowerCase();
        if (!q) return true;
        return (
          (entry.title && entry.title.toLowerCase().indexOf(q) !== -1) ||
          (entry.format && entry.format.toLowerCase().indexOf(q) !== -1) ||
          (entry.preview && entry.preview.toLowerCase().indexOf(q) !== -1) ||
          (entry.content && entry.content.toLowerCase().indexOf(q) !== -1)
        );
      }

      function loadEntryIntoWorkspace(entry) {
        if (!entry) return;
        syncActiveTabContent(false);
        var existing = _tabs.find(function (t) { return t.content === entry.content; });
        if (existing) {
          switchTraceTab(existing.id);
          modal.classList.remove('is-open');
          showToast('Ya abierta en "' + existing.title + '"');
          return;
        }
        var cur = getActiveTab();
        var nextTitle = entry.title ? entry.title : 'Traza ' + (_tabs.length + 1);
        if (cur && !cur.content.trim() && !cur.locked) {
          cur.content = entry.content;
          if (entry.title) cur.title = entry.title;
          document.getElementById('trace-input').value = entry.content;
          resetTransientTabState();
          setViewFilter('all', false);
          updateInputStats();
          processInput(false);
          renderTabsBar();
          persistTabsNow();
        } else if (_tabs.length < 8) {
          var created = createTabWithContent(entry.content, entry.title, true);
          if (created) nextTitle = created.title;
        } else if (cur && cur.locked) {
          showToast('Pestaña protegida (máximo 8 pestañas abiertas)');
          return;
        } else {
          if (cur && entry.title) cur.title = entry.title;
          document.getElementById('trace-input').value = entry.content;
          resetTransientTabState();
          setViewFilter('all', false);
          updateInputStats();
          processInput(false);
          syncActiveTabContent(false);
          renderTabsBar();
        }
        modal.classList.remove('is-open');
        showToast('Cargada en "' + nextTitle + '"');
      }

      function selectHistoryEntryById(id, scrollIntoView) {
        var found = _visibleEntries.find(function (x) { return x.id === id; });
        if (!found) return;
        _selectedId = found.id;
        _editingId = null;

        var rows = listEl.querySelectorAll('.history-item');
        for (var i = 0; i < rows.length; i++) {
          var isSel = rows[i].getAttribute('data-id') === _selectedId;
          rows[i].classList.toggle('is-selected', isSel);
          if (isSel && scrollIntoView) {
            rows[i].scrollIntoView({ block: 'nearest' });
          }
        }
        renderHistoryPreview(found);
      }

      function renderHistoryModal() {
        var allEntries = MMF.storage.getHistory();
        var visible = allEntries.filter(function (it) {
          return matchesFilter(it) && matchesSearch(it);
        });
        _visibleEntries = visible;

        if (countBadge) {
          if (allEntries.length === 0) {
            countBadge.textContent = '';
            countBadge.style.display = 'none';
          } else {
            countBadge.textContent = visible.length === allEntries.length
              ? String(allEntries.length)
              : visible.length + '/' + allEntries.length;
            countBadge.style.display = 'inline-flex';
          }
        }

        if (allEntries.length === 0) {
          listEl.innerHTML = '<div class="panel-empty">Sin entradas guardadas</div>';
          previewEl.innerHTML = '<div class="panel-empty" style="padding:20px;">Sin vista previa</div>';
          return;
        }

        if (visible.length === 0) {
          listEl.innerHTML = '<div class="panel-empty">Sin resultados</div>';
          previewEl.innerHTML = '<div class="panel-empty" style="padding:20px;">Sin coincidencias</div>';
          return;
        }

        var selectedEntry = visible.find(function (x) { return x.id === _selectedId; }) || visible[0];
        _selectedId = selectedEntry.id;

        listEl.innerHTML = visible
          .map(function (it) {
            var selCls = it.id === _selectedId ? ' is-selected' : '';
            var pinCls = it.pinned ? ' is-pinned' : '';
            var rel = formatRelativeTime(it.timestamp);
            var lineCnt = it.lines || (it.content ? MMF.countLines(it.content) : 0);
            var itemLabel = it.title || it.format || 'Sin título';
            var shortFmt = /^Mixto\b/i.test(it.format || '') ? 'Mixto' : (it.format || 'Texto');
            var isOpenInTab = _tabs.some(function (t) { return t.content === it.content && t.content.trim(); });
            return (
              '<div class="history-item' + selCls + pinCls + '" data-id="' + it.id + '" title="Doble clic para abrir en el visor">' +
              '<div class="history-item-main">' +
              '<div class="history-item-title-row">' +
              '<span class="history-item-title">' + MMF.escapeHtml(itemLabel) + '</span>' +
              (isOpenInTab ? '<span class="history-open-pill">Abierta</span>' : '') +
              '</div>' +
              '<div class="history-item-top">' +
              '<span class="mmf-inline-badge badge-info history-fmt-badge" title="' + MMF.escapeHtml(it.format || '') + '">' + MMF.escapeHtml(shortFmt) + '</span>' +
              '<span class="history-item-meta">' + MMF.escapeHtml(rel) + ' · ' + lineCnt + ' lín. · ' + MMF.formatBytes(it.bytes) + '</span>' +
              '</div>' +
              '</div>' +
              '<button type="button" class="btn btn-xs btn-icon history-pin-btn' + pinCls + ' js-hist-pin" data-id="' + it.id + '" title="' + (it.pinned ? 'Desfijar' : 'Fijar') + '">' + (it.pinned ? MMF.icons.starFilled : MMF.icons.star) + '</button>' +
              '</div>'
            );
          })
          .join('');

        renderHistoryPreview(selectedEntry);
      }

      function renderHistoryPreview(entry) {
        if (!entry) {
          previewEl.innerHTML = '<div class="panel-empty" style="padding:20px;">Sin selección</div>';
          return;
        }
        var isEditing = _editingId === entry.id;
        var dt = new Date(entry.timestamp).toLocaleString();
        var lineCount = entry.lines || MMF.countLines(entry.content);
        var isOpenInTab = _tabs.some(function (t) { return t.content === entry.content && t.content.trim(); });
        var titleBlock = isEditing
          ? '<input type="text" class="input input-sm history-rename-input" data-id="' + entry.id + '" value="' + MMF.escapeHtml(entry.title || '') + '" placeholder="Nombre (Enter para guardar)">'
          : '<div class="history-preview-title" title="Doble clic para renombrar">' + MMF.escapeHtml(entry.title || entry.preview) + '</div>';

        var codeSnippet = entry.content.length > 25000 ? entry.content.slice(0, 25000) + '\n…' : entry.content;
        var q = _search.trim();
        var codeHtml = q
          ? MMF.highlightTextHtml(codeSnippet, q, { caseSensitive: false, useRegex: false })
          : MMF.escapeHtml(codeSnippet);

        previewEl.innerHTML =
          '<div class="history-preview-head">' +
          '<div class="history-preview-top">' +
          '<div class="history-preview-id">' +
          titleBlock +
          '<div class="history-preview-meta">' +
          '<span class="mmf-inline-badge badge-info">' + MMF.escapeHtml(entry.format) + '</span>' +
          '<span>' + dt + '</span>' +
          '<span>' + lineCount + ' lín. · ' + MMF.formatBytes(entry.bytes) + '</span>' +
          '</div>' +
          '</div>' +
          '<div class="history-preview-tools">' +
          '<button type="button" class="btn btn-xs btn-icon history-pin-btn' + (entry.pinned ? ' is-pinned' : '') + ' js-hist-pin" data-id="' + entry.id + '" title="' + (entry.pinned ? 'Desfijar favorita' : 'Fijar como favorita') + '">' + (entry.pinned ? MMF.icons.starFilled : MMF.icons.star) + '</button>' +
          '<button type="button" class="btn btn-xs btn-icon js-hist-rename" data-id="' + entry.id + '" title="Renombrar">' + MMF.icons.edit + '</button>' +
          '<button type="button" class="btn btn-xs btn-icon btn-danger js-del-hist" data-id="' + entry.id + '" title="Eliminar del historial">' + MMF.icons.trash + '</button>' +
          '</div>' +
          '</div>' +
          '<div class="history-preview-actions">' +
          '<button type="button" class="btn btn-xs btn-primary js-prev-load" data-id="' + entry.id + '">' + (isOpenInTab ? 'Ir a pestaña' : 'Abrir en pestaña') + '</button>' +
          '<button type="button" class="btn btn-xs js-prev-copy" data-id="' + entry.id + '">' + MMF.icons.copy + ' Copiar</button>' +
          '<div class="history-cmp-group">' +
          '<span class="history-cmp-label">Comparar:</span>' +
          '<button type="button" class="btn btn-xs js-hist-to-a" data-id="' + entry.id + '" title="Cargar como Traza A en el Comparador">Traza A</button>' +
          '<button type="button" class="btn btn-xs js-hist-to-b" data-id="' + entry.id + '" title="Cargar como Traza B en el Comparador">Traza B</button>' +
          '</div>' +
          '</div>' +
          '</div>' +
          '<pre class="history-preview-code">' + codeHtml + '</pre>' +
          '<div class="history-preview-foot">Doble clic en la lista o Enter para abrir · ↑↓ navegar</div>';

        if (isEditing) {
          var renameInp = previewEl.querySelector('.history-rename-input');
          if (renameInp) {
            renameInp.focus();
            renameInp.select();
            renameInp.addEventListener('keydown', function (e) {
              if (e.key === 'Enter') {
                e.preventDefault();
                MMF.storage.renameHistoryEntry(this.getAttribute('data-id'), this.value);
                _editingId = null;
                renderHistoryModal();
                showToast('Nombre actualizado');
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                _editingId = null;
                renderHistoryModal();
              }
            });
            renameInp.addEventListener('blur', function () {
              if (_editingId === this.getAttribute('data-id')) {
                MMF.storage.renameHistoryEntry(_editingId, this.value);
                _editingId = null;
                renderHistoryModal();
              }
            });
          }
        }
      }

      function handleHistoryContainerAction(e) {
        var entries = MMF.storage.getHistory();
        var toABtn = e.target.closest('.js-hist-to-a');
        if (toABtn) {
          e.stopPropagation();
          var fa = entries.find(function (x) { return x.id === toABtn.getAttribute('data-id'); });
          if (fa && _diffCtrl) {
            modal.classList.remove('is-open');
            _diffCtrl.loadSide('a', fa.content, fa.title || fa.format);
          }
          return true;
        }
        var toBBtn = e.target.closest('.js-hist-to-b');
        if (toBBtn) {
          e.stopPropagation();
          var fb = entries.find(function (x) { return x.id === toBBtn.getAttribute('data-id'); });
          if (fb && _diffCtrl) {
            modal.classList.remove('is-open');
            _diffCtrl.loadSide('b', fb.content, fb.title || fb.format);
          }
          return true;
        }
        var pinBtn = e.target.closest('.js-hist-pin');
        if (pinBtn) {
          e.stopPropagation();
          MMF.storage.togglePinHistoryEntry(pinBtn.getAttribute('data-id'));
          renderHistoryModal();
          return true;
        }
        var renBtn = e.target.closest('.js-hist-rename');
        if (renBtn) {
          e.stopPropagation();
          _editingId = renBtn.getAttribute('data-id');
          renderHistoryModal();
          return true;
        }
        var delBtn = e.target.closest('.js-del-hist');
        if (delBtn) {
          e.stopPropagation();
          var dId = delBtn.getAttribute('data-id');
          MMF.storage.deleteHistoryEntry(dId);
          if (_selectedId === dId) _selectedId = null;
          renderHistoryModal();
          return true;
        }
        var loadBtn = e.target.closest('.js-prev-load');
        if (loadBtn) {
          var fl = entries.find(function (x) { return x.id === loadBtn.getAttribute('data-id'); });
          loadEntryIntoWorkspace(fl);
          return true;
        }
        var copyBtn = e.target.closest('.js-prev-copy');
        if (copyBtn) {
          var fc = entries.find(function (x) { return x.id === copyBtn.getAttribute('data-id'); });
          if (fc) {
            MMF.copyToClipboard(fc.content).then(function () {
              showToast('Copiada');
            });
          }
          return true;
        }
        return false;
      }

      listEl.addEventListener('click', function (e) {
        if (handleHistoryContainerAction(e)) return;
        var item = e.target.closest('.history-item');
        if (item) {
          selectHistoryEntryById(item.getAttribute('data-id'), false);
        }
      });

      listEl.addEventListener('dblclick', function (e) {
        if (e.target.closest('button')) return;
        var item = e.target.closest('.history-item');
        if (!item) return;
        var id = item.getAttribute('data-id');
        var found = MMF.storage.getHistory().find(function (x) { return x.id === id; });
        loadEntryIntoWorkspace(found);
      });

      previewEl.addEventListener('click', function (e) {
        handleHistoryContainerAction(e);
      });

      previewEl.addEventListener('dblclick', function (e) {
        if (e.target.closest('.history-preview-title') && _selectedId) {
          _editingId = _selectedId;
          renderHistoryModal();
        }
      });

      modal.addEventListener('keydown', function (e) {
        if (!modal.classList.contains('is-open')) return;
        var ae = document.activeElement;
        if (ae && ae.classList && ae.classList.contains('history-rename-input')) return;
        if (_visibleEntries.length === 0) return;

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          var curIdx = _visibleEntries.findIndex(function (x) { return x.id === _selectedId; });
          if (curIdx === -1) curIdx = 0;
          var nextIdx = e.key === 'ArrowDown'
            ? (curIdx + 1) % _visibleEntries.length
            : (curIdx - 1 + _visibleEntries.length) % _visibleEntries.length;
          selectHistoryEntryById(_visibleEntries[nextIdx].id, true);
        } else if (e.key === 'Enter' && (!ae || ae.tagName !== 'BUTTON')) {
          var sel = _visibleEntries.find(function (x) { return x.id === _selectedId; });
          if (sel) {
            e.preventDefault();
            loadEntryIntoWorkspace(sel);
          }
        }
      });

      if (searchInp) {
        searchInp.addEventListener('input', MMF.debounce(function () {
          _search = searchInp.value;
          renderHistoryModal();
        }, 120));
      }
      if (searchClearBtn) {
        searchClearBtn.addEventListener('click', function () {
          if (searchInp) searchInp.value = '';
          _search = '';
          renderHistoryModal();
        });
      }
      for (var fIdx = 0; fIdx < filterBtns.length; fIdx++) {
        filterBtns[fIdx].addEventListener('click', function () {
          _filter = this.getAttribute('data-hfilter') || 'all';
          for (var j = 0; j < filterBtns.length; j++) {
            filterBtns[j].classList.toggle('is-active', filterBtns[j] === this);
          }
          renderHistoryModal();
        });
      }

      document.getElementById('btn-history').addEventListener('click', openHistory);
      document.getElementById('btn-save-history').addEventListener('click', function () {
        var raw = document.getElementById('trace-input').value;
        if (!raw.trim()) return;
        var activeT = getActiveTab();
        var saved = MMF.storage.saveHistoryEntry(raw, _currentTraceAst ? _currentTraceAst.detectedFormat : 'Mixto', activeT ? activeT.title : '');
        if (saved) _selectedId = saved.id;
        renderHistoryModal();
        showToast('Guardada');
      });
      document.getElementById('btn-clear-history').addEventListener('click', function () {
        var all = MMF.storage.getHistory();
        var hasPinned = all.some(function (it) { return !!it.pinned; });
        var hasUnpinned = all.some(function (it) { return !it.pinned; });
        if (hasPinned && hasUnpinned) {
          MMF.storage.clearHistory(true);
          showToast('No fijadas borradas');
        } else {
          MMF.storage.clearHistory(false);
          showToast('Historial vaciado');
        }
        _selectedId = null;
        renderHistoryModal();
      });
      modal.querySelector('.js-close-modal').addEventListener('click', function () {
        modal.classList.remove('is-open');
      });
      modal.addEventListener('click', function (e) {
        if (e.target === modal) modal.classList.remove('is-open');
      });
    }

    function initDiffModal() {
      var modal = document.getElementById('modal-diff');
      var modalCard = document.getElementById('diff-modal-card');
      var textA = document.getElementById('diff-input-a');
      var textB = document.getElementById('diff-input-b');
      var cardA = document.getElementById('diff-card-a');
      var cardB = document.getElementById('diff-card-b');
      var metaA = document.getElementById('diff-meta-a');
      var metaB = document.getElementById('diff-meta-b');
      var histSelA = document.getElementById('diff-hist-a');
      var histSelB = document.getElementById('diff-hist-b');
      var inputsWrap = document.getElementById('diff-inputs-wrap');
      var toggleInputsBtn = document.getElementById('btn-diff-toggle-inputs');
      var fullscreenBtn = document.getElementById('btn-diff-fullscreen');
      var optionsBtn = document.getElementById('btn-diff-options');
      var optionsBadge = document.getElementById('diff-options-badge');
      var chkOnlyChanges = document.getElementById('diff-opt-only-changes');
      var wrapBtn = document.getElementById('btn-diff-wrap');
      var chkSortKeys = document.getElementById('diff-opt-sort-keys');
      var chkSmartMatch = document.getElementById('diff-opt-smart-match');
      var chkFmt = document.getElementById('diff-opt-format');
      var chkTs = document.getElementById('diff-opt-ts');
      var chkUuid = document.getElementById('diff-opt-uuid');
      var chkWs = document.getElementById('diff-opt-ws');
      var chkCase = document.getElementById('diff-opt-case');
      var chkXmlAttrs = document.getElementById('diff-opt-xml-attrs');
      var chkXmlNs = document.getElementById('diff-opt-xml-ns');
      var ignoreFieldsInp = document.getElementById('diff-opt-ignore-fields');
      var ignoreRegexInp = document.getElementById('diff-opt-ignore-regex');
      var regexErrEl = document.getElementById('diff-regex-err');
      var blocksDropEl = document.getElementById('diff-blocks-dropdown');
      var blocksMenuEl = document.getElementById('diff-blocks-menu');
      var exportDropEl = document.getElementById('diff-export-dropdown');
      var expTextBtn = document.getElementById('btn-diff-exp-text');
      var expMdBtn = document.getElementById('btn-diff-exp-md');
      var expCsvBtn = document.getElementById('btn-diff-exp-csv');
      var expHtmlBtn = document.getElementById('btn-diff-exp-html');
      var outEl = document.getElementById('diff-output');
      var minimapEl = document.getElementById('diff-minimap');
      var statsEl = document.getElementById('diff-stats');
      var navCountEl = document.getElementById('diff-nav-count');
      var swapBtn = document.getElementById('btn-diff-swap');
      var clearABtn = document.getElementById('btn-diff-clear-a');
      var clearBBtn = document.getElementById('btn-diff-clear-b');
      var optFootEl = document.getElementById('diff-opt-foot');
      var resetRulesBtn = document.getElementById('btn-diff-reset-rules');
      var navGroupEl = document.getElementById('diff-nav-group');
      var diffSearchIcon = document.getElementById('diff-search-icon');
      var diffSearchInp = document.getElementById('diff-search-input');
      var diffSearchCountEl = document.getElementById('diff-search-count');
      var viewBtns = modal.querySelectorAll('.diff-view-btn');

      if (swapBtn) swapBtn.innerHTML = MMF.icons.swap + ' A ↔ B';
      if (clearABtn) clearABtn.innerHTML = MMF.icons.trash;
      if (clearBBtn) clearBBtn.innerHTML = MMF.icons.trash;
      if (diffSearchIcon) diffSearchIcon.innerHTML = MMF.icons.search;
      if (optionsBtn) {
        var optCaret = optionsBtn.querySelector('.dropdown-caret');
        optionsBtn.insertAdjacentHTML('afterbegin', MMF.icons.sliders + ' ');
        if (!optCaret) optionsBtn.innerHTML = MMF.icons.sliders + ' Reglas <span id="diff-options-badge" class="tab-badge"></span> <span class="dropdown-caret">▾</span>';
        optionsBadge = document.getElementById('diff-options-badge');
      }
      if (fullscreenBtn) fullscreenBtn.innerHTML = MMF.icons.maximize;
      wireDropdown('btn-diff-options', 'diff-options-menu');
      wireDropdown('btn-diff-export', 'diff-export-menu');
      wireDropdown('btn-diff-blocks', 'diff-blocks-menu');

      var _viewMode = (_prefs && _prefs.diffDefaultView) || 'lines';
      if (_viewMode !== 'lines' && _viewMode !== 'unified' && _viewMode !== 'fields') _viewMode = 'lines';
      var _typeFilter = null;
      var _diffWrap = true;
      var _cachedBlocks = [];
      var _expandedSkips = new Set();
      var _isFullscreen = false;
      var _changeRowIds = [];
      var _activeChangeIdx = -1;
      var _inputsHidden = false;
      var _lastLineDiff = null;
      var _lastFieldDiff = null;
      var _diffSearchMarks = [];
      var _diffSearchIdx = -1;
      var _labelA = 'Original';
      var _labelB = 'Nueva';

      function applyDiffDefaultsToControls() {
        var defView = (_prefs && _prefs.diffDefaultView) || 'lines';
        if (defView !== 'lines' && defView !== 'unified' && defView !== 'fields') defView = 'lines';
        _viewMode = defView;
        for (var vi = 0; vi < viewBtns.length; vi++) {
          viewBtns[vi].classList.toggle('is-active', viewBtns[vi].getAttribute('data-diff-view') === defView);
        }
        if (chkFmt) chkFmt.checked = true;
        if (chkSortKeys) chkSortKeys.checked = false;
        if (chkSmartMatch) chkSmartMatch.checked = _prefs.diffSmartMatch !== false;
        if (chkTs) chkTs.checked = !!_prefs.diffIgnoreTimestamps;
        if (chkUuid) chkUuid.checked = !!_prefs.diffIgnoreUuids;
        if (chkWs) chkWs.checked = false;
        if (chkCase) chkCase.checked = false;
        if (chkXmlAttrs) chkXmlAttrs.checked = !!_prefs.diffIgnoreXmlAttrs;
        if (chkXmlNs) chkXmlNs.checked = !!_prefs.diffIgnoreXmlNs;
        if (ignoreFieldsInp) ignoreFieldsInp.value = String(_prefs.diffIgnoreFields || '');
        if (ignoreRegexInp) ignoreRegexInp.value = String(_prefs.diffIgnoreRegex || '');
        if (regexErrEl) { regexErrEl.hidden = true; regexErrEl.textContent = ''; }
        syncPillStates();
        updateOptionsBadge();
      }
      applyDiffDefaultsToControls();

      function updateDiffHeaders() {
        var lA = document.getElementById('diff-label-a');
        var lB = document.getElementById('diff-label-b');
        if (lA) lA.textContent = 'Traza A · ' + (_labelA || 'Original');
        if (lB) lB.textContent = 'Traza B · ' + (_labelB || 'Nueva');
      }

      function syncPillStates() {
        var chks = [chkOnlyChanges, chkSortKeys, chkSmartMatch, chkFmt, chkTs, chkUuid, chkWs, chkCase, chkXmlAttrs, chkXmlNs];
        for (var i = 0; i < chks.length; i++) {
          var pill = chks[i] && chks[i].closest('.chk-pill');
          if (pill) pill.classList.toggle('is-checked', chks[i].checked);
        }
      }

      function updateOptionsBadge() {
        if (!optionsBadge) return;
        var count = 0;
        if (chkSortKeys && chkSortKeys.checked) count += 1;
        if (chkSmartMatch && !chkSmartMatch.checked) count += 1;
        if (chkTs && chkTs.checked) count += 1;
        if (chkUuid && chkUuid.checked) count += 1;
        if (chkWs && chkWs.checked) count += 1;
        if (chkCase && chkCase.checked) count += 1;
        if (chkXmlAttrs && chkXmlAttrs.checked) count += 1;
        if (chkXmlNs && chkXmlNs.checked) count += 1;
        if (chkFmt && !chkFmt.checked) count += 1;
        if (ignoreFieldsInp && ignoreFieldsInp.value.trim()) count += 1;
        if (ignoreRegexInp && ignoreRegexInp.value.trim()) count += 1;
        optionsBadge.textContent = count > 0 ? String(count) : '';
        optionsBadge.style.display = count > 0 ? 'inline-flex' : 'none';
        if (optFootEl) optFootEl.hidden = count === 0;
      }

      if (resetRulesBtn) {
        resetRulesBtn.addEventListener('click', function () {
          applyDiffDefaultsToControls();
          runDiff(false);
          showToast('Reglas restablecidas');
        });
      }

      if (wrapBtn) {
        wrapBtn.addEventListener('click', function () {
          _diffWrap = !_diffWrap;
          wrapBtn.classList.toggle('is-active', _diffWrap);
          outEl.classList.toggle('is-nowrap', !_diffWrap);
        });
      }

      function refreshDiffBlocksMenu() {
        if (!blocksDropEl || !blocksMenuEl) return;
        var cur = document.getElementById('trace-input').value;
        _cachedBlocks = cur && cur.trim() ? MMF.diff.extractComparableBlocks(cur) : [];
        if (_cachedBlocks.length < 2) {
          blocksDropEl.hidden = true;
          blocksMenuEl.innerHTML = '';
          return;
        }
        blocksDropEl.hidden = false;
        var html = '<div class="dropdown-group-title">Bloques en la traza activa</div>';
        if (_cachedBlocks.length >= 2) {
          var maxPairs = Math.min(3, _cachedBlocks.length - 1);
          html += '<div class="diff-block-pairs">';
          for (var p = 0; p < maxPairs; p++) {
            html +=
              '<button type="button" class="btn btn-xs js-diff-blk-pair" data-a="' + p + '" data-b="' + (p + 1) + '">' +
              MMF.escapeHtml(_cachedBlocks[p].shortLabel) + ' ↔ ' + MMF.escapeHtml(_cachedBlocks[p + 1].shortLabel) +
              '</button>';
          }
          html += '</div><div class="dropdown-sep"></div>';
        }
        for (var i = 0; i < _cachedBlocks.length; i++) {
          var b = _cachedBlocks[i];
          html +=
            '<div class="diff-block-row">' +
            '<div class="diff-block-info" title="' + MMF.escapeHtml(b.label) + '">' +
            '<span class="diff-block-name">' + MMF.escapeHtml(b.label) + '</span>' +
            '<span class="diff-block-meta">' + b.lines + ' lín.</span>' +
            '</div>' +
            '<div class="diff-block-btns">' +
            '<button type="button" class="btn btn-xs js-diff-blk-load" data-side="a" data-idx="' + i + '" title="Cargar en Traza A">A</button>' +
            '<button type="button" class="btn btn-xs js-diff-blk-load" data-side="b" data-idx="' + i + '" title="Cargar en Traza B">B</button>' +
            '</div>' +
            '</div>';
        }
        blocksMenuEl.innerHTML = html;
      }

      if (blocksMenuEl) {
        blocksMenuEl.addEventListener('click', function (e) {
          var pairBtn = e.target.closest('.js-diff-blk-pair');
          if (pairBtn) {
            var ia = parseInt(pairBtn.getAttribute('data-a'), 10);
            var ib = parseInt(pairBtn.getAttribute('data-b'), 10);
            var ba = _cachedBlocks[ia];
            var bb = _cachedBlocks[ib];
            if (ba && bb) {
              textA.value = ba.content;
              textB.value = bb.content;
              _labelA = ba.shortLabel;
              _labelB = bb.shortLabel;
              closeAllDropdowns();
              updateDiffHeaders();
              runDiff(false);
              showToast('Comparando ' + ba.shortLabel + ' ↔ ' + bb.shortLabel);
            }
            return;
          }
          var loadBtn = e.target.closest('.js-diff-blk-load');
          if (loadBtn) {
            var idx = parseInt(loadBtn.getAttribute('data-idx'), 10);
            var side = loadBtn.getAttribute('data-side');
            var blk = _cachedBlocks[idx];
            if (blk) {
              if (side === 'b') {
                textB.value = blk.content;
                _labelB = blk.shortLabel;
              } else {
                textA.value = blk.content;
                _labelA = blk.shortLabel;
              }
              closeAllDropdowns();
              updateDiffHeaders();
              runDiff(false);
              showToast('Cargado ' + blk.shortLabel + ' en Traza ' + (side === 'b' ? 'B' : 'A'));
            }
          }
        });
      }

      function updateInputMetas() {
        function fmtMeta(raw) {
          if (!raw || !raw.trim()) return '';
          var lines = MMF.countLines(raw);
          return '· ' + lines + ' lín. · ' + MMF.formatBytes(raw.length);
        }
        if (metaA) metaA.textContent = fmtMeta(textA.value);
        if (metaB) metaB.textContent = fmtMeta(textB.value);
      }

      function populateDiffHistorySelects() {
        var entries = MMF.storage.getHistory();
        var tabsOpts = _tabs
          .filter(function (t) { return t.content && t.content.trim(); })
          .map(function (t) {
            return '<option value="tab:' + MMF.escapeHtml(t.id) + '">' + MMF.escapeHtml(MMF.truncate(t.title, 34)) + '</option>';
          })
          .join('');
        var histOpts = entries
          .map(function (it) {
            var label = it.title ? it.title : '[' + it.format + '] ' + MMF.truncate(it.preview, 28);
            return '<option value="hist:' + MMF.escapeHtml(it.id) + '">' + MMF.escapeHtml(MMF.truncate(label, 36)) + '</option>';
          })
          .join('');

        var optsHtml = '<option value="">Cargar traza…</option>' +
          (tabsOpts ? '<optgroup label="Pestañas abiertas">' + tabsOpts + '</optgroup>' : '') +
          (histOpts ? '<optgroup label="Historial">' + histOpts + '</optgroup>' : '');
        if (histSelA) {
          histSelA.innerHTML = optsHtml;
          histSelA.value = '';
          if (MMF.syncCustomSelect) MMF.syncCustomSelect(histSelA);
        }
        if (histSelB) {
          histSelB.innerHTML = optsHtml;
          histSelB.value = '';
          if (MMF.syncCustomSelect) MMF.syncCustomSelect(histSelB);
        }
      }

      function getDiffOptions() {
        return {
          formatBeforeDiff: chkFmt ? chkFmt.checked : true,
          sortKeys: chkSortKeys && chkSortKeys.checked,
          smartMatchLists: chkSmartMatch ? chkSmartMatch.checked : true,
          ignoreTimestamps: chkTs && chkTs.checked,
          ignoreUuids: chkUuid && chkUuid.checked,
          ignoreWhitespace: chkWs && chkWs.checked,
          ignoreCase: chkCase && chkCase.checked,
          ignoreXmlAttrs: chkXmlAttrs && chkXmlAttrs.checked,
          ignoreXmlNs: chkXmlNs && chkXmlNs.checked,
          ignoreFields: ignoreFieldsInp ? ignoreFieldsInp.value : '',
          ignoreRegex: ignoreRegexInp ? ignoreRegexInp.value : '',
          indent: typeof _prefs.indent === 'string' ? _prefs.indent : '  '
        };
      }

      function getActiveFilterSummary() {
        var tags = [];
        if (chkSortKeys && chkSortKeys.checked) tags.push('Ordenar A-Z');
        if (chkSmartMatch && !chkSmartMatch.checked) tags.push('Sin emparejado por clave');
        if (chkTs && chkTs.checked) tags.push('Sin fechas');
        if (chkUuid && chkUuid.checked) tags.push('Sin UUIDs');
        if (chkWs && chkWs.checked) tags.push('Sin espacios');
        if (chkCase && chkCase.checked) tags.push('Sin mayús.');
        if (chkXmlAttrs && chkXmlAttrs.checked) tags.push('Sin @');
        if (chkXmlNs && chkXmlNs.checked) tags.push('Sin ns:');
        if (ignoreFieldsInp && ignoreFieldsInp.value.trim()) tags.push('Campos excluidos');
        if (ignoreRegexInp && ignoreRegexInp.value.trim()) tags.push('Regex activa');
        return tags.length > 0 ? tags.join(' · ') : '';
      }

      function updateRegexErrorBanner(errMsg) {
        if (!regexErrEl) return;
        if (errMsg) {
          regexErrEl.textContent = 'Regex inválida: ' + errMsg;
          regexErrEl.hidden = false;
        } else {
          regexErrEl.textContent = '';
          regexErrEl.hidden = true;
        }
      }

      function renderTruncBanner(trunc) {
        if (!trunc) return '';
        var over = [];
        if (trunc.leftTotal > trunc.limit) over.push('A: ' + trunc.leftTotal + ' lín.');
        if (trunc.rightTotal > trunc.limit) over.push('B: ' + trunc.rightTotal + ' lín.');
        return (
          '<div class="diff-trunc-banner">' +
          'Mostrando las primeras <strong>' + trunc.limit + '</strong> líneas por lado (' +
          MMF.escapeHtml(over.join(' · ')) +
          '). Usa <strong>Por campos</strong> o <strong>Bloques ▾</strong> para comparar el resto con precisión.' +
          '</div>'
        );
      }

      function renderFilteredEmptyBanner() {
        var labels = {
          equal: 'iguales',
          modified: 'modificadas',
          added: 'añadidas',
          removed: 'eliminadas'
        };
        return (
          '<div class="diff-identical-banner diff-filter-empty">' +
          '<div class="diff-identical-title">Sin filas ' + MMF.escapeHtml(labels[_typeFilter] || '') + '</div>' +
          '<button type="button" class="btn btn-xs js-diff-clear-filter" style="margin-top:8px;">Mostrar todo</button>' +
          '</div>'
        );
      }

      function collapseContextRows(rows) {
        if (_typeFilter) {
          return rows.filter(function (r) { return r.type === _typeFilter; });
        }
        var onlyChg = chkOnlyChanges.checked;
        var autoCollapse = !onlyChg && rows.length > 40;
        if (!onlyChg && !autoCollapse) return rows;

        var ctx = 3;
        var minSkip = onlyChg ? 1 : 12;
        var keep = new Array(rows.length);
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].type !== 'equal') {
            for (var k = Math.max(0, i - ctx); k <= Math.min(rows.length - 1, i + ctx); k++) {
              keep[k] = true;
            }
          }
        }
        var out = [];
        var skipStart = -1;
        var skipItems = [];

        function flushSkip() {
          if (skipItems.length === 0) return;
          var sKey = 'sk_' + skipStart + '_' + (skipStart + skipItems.length);
          if (_expandedSkips.has(sKey) || skipItems.length < minSkip) {
            for (var s = 0; s < skipItems.length; s++) out.push(skipItems[s]);
          } else {
            out.push({ type: 'skip', count: skipItems.length, key: sKey });
          }
          skipItems = [];
          skipStart = -1;
        }

        for (var j = 0; j < rows.length; j++) {
          if (keep[j]) {
            flushSkip();
            out.push(rows[j]);
          } else {
            if (skipStart === -1) skipStart = j;
            skipItems.push(rows[j]);
          }
        }
        flushSkip();
        return out;
      }

      function renderMinimap(rows) {
        if (!minimapEl) return;
        minimapEl.innerHTML = '';
        if (!rows || rows.length === 0) {
          minimapEl.style.display = 'none';
          return;
        }

        var total = rows.length;
        var chgCounter = 0;
        var ticks = [];
        for (var i = 0; i < total; i++) {
          var r = rows[i];
          if (r.type === 'equal' || r.type === 'skip') continue;
          var cid = 'diff_chg_' + chgCounter;
          chgCounter += 1;
          var topPct = (i / total) * 100;
          var hPct = Math.max(1.2, (1 / total) * 100);
          ticks.push(
            '<div class="diff-minimap-tick tick-' + r.type + '" data-row-id="' + cid + '" style="top:' + topPct.toFixed(2) + '%;height:' + hPct.toFixed(2) + '%;" title="Ir al cambio #' + chgCounter + '"></div>'
          );
        }
        minimapEl.style.display = ticks.length > 0 ? '' : 'none';
        minimapEl.innerHTML = ticks.join('');
      }

      function renderIdenticalBanner() {
        var sub = getActiveFilterSummary();
        return (
          '<div class="diff-identical-banner">' +
          '<div class="diff-identical-title">✓ Sin diferencias</div>' +
          (sub ? '<div class="diff-identical-sub">' + MMF.escapeHtml(sub) + '</div>' : '') +
          '</div>'
        );
      }

      function renderStatsButtons(s) {
        var eq = s ? (s.equal || 0) : 0;
        var mod = s ? (s.modified || 0) : 0;
        var add = s ? (s.added || 0) : 0;
        var rem = s ? (s.removed || 0) : 0;
        statsEl.classList.toggle('has-filter', !!_typeFilter);
        return (
          '<button type="button" class="diff-stat-pill diff-stat-eq' + (_typeFilter === 'equal' ? ' is-active' : '') + '" data-stat-filter="equal" title="Filtrar solo iguales">= ' + eq + '</button>' +
          '<button type="button" class="diff-stat-pill diff-stat-mod' + (_typeFilter === 'modified' ? ' is-active' : '') + '" data-stat-filter="modified" title="Filtrar solo modificadas">~ ' + mod + '</button>' +
          '<button type="button" class="diff-stat-pill diff-stat-add' + (_typeFilter === 'added' ? ' is-active' : '') + '" data-stat-filter="added" title="Filtrar solo añadidas">+' + add + '</button>' +
          '<button type="button" class="diff-stat-pill diff-stat-rem' + (_typeFilter === 'removed' ? ' is-active' : '') + '" data-stat-filter="removed" title="Filtrar solo eliminadas">-' + rem + '</button>'
        );
      }

      function renderCurrentResultView() {
        _changeRowIds = [];
        _activeChangeIdx = -1;
        if (_viewMode === 'fields') {
          if (_lastFieldDiff) renderFieldDiffView(_lastFieldDiff);
          return;
        }
        if (_lastLineDiff) {
          if (_viewMode === 'unified') renderUnifiedDiffView(_lastLineDiff);
          else renderLineDiffView(_lastLineDiff);
        }
      }

      function runDiff(keepExpandedSkips) {
        if (!keepExpandedSkips) {
          _expandedSkips.clear();
        }
        syncPillStates();
        updateOptionsBadge();
        updateInputMetas();

        var opts = getDiffOptions();
        _changeRowIds = [];
        _activeChangeIdx = -1;

        var hasAnyInput = !!(textA.value.trim() || textB.value.trim());
        if (!hasAnyInput) {
          _lastLineDiff = null;
          _lastFieldDiff = null;
          _typeFilter = null;
          updateRegexErrorBanner(null);
          statsEl.innerHTML = renderStatsButtons(null);
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          if (exportDropEl) exportDropEl.hidden = true;
          outEl.innerHTML = '<div class="panel-empty" style="padding:28px;text-align:center;">Pega dos trazas para comparar</div>';
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (_viewMode === 'fields') {
          var fRes = MMF.diff.computeFieldDiff(textA.value, textB.value, opts);
          _lastFieldDiff = fRes;
          updateRegexErrorBanner(fRes.regexError);
          renderFieldDiffView(fRes);
          return;
        }

        var res = MMF.diff.computeDiff(textA.value, textB.value, opts);
        _lastLineDiff = res;
        updateRegexErrorBanner(res.regexError);
        if (_viewMode === 'unified') {
          renderUnifiedDiffView(res);
        } else {
          renderLineDiffView(res);
        }
      }

      function updateStatsPills(s) {
        var totalChg = (s.modified || 0) + (s.added || 0) + (s.removed || 0);
        if (exportDropEl) exportDropEl.hidden = totalChg === 0;
        statsEl.innerHTML = renderStatsButtons(s);
      }

      if (statsEl) {
        statsEl.addEventListener('click', function (e) {
          var pill = e.target.closest('[data-stat-filter]');
          if (!pill) return;
          var kind = pill.getAttribute('data-stat-filter');
          _typeFilter = _typeFilter === kind ? null : kind;
          renderCurrentResultView();
        });
      }

      function renderLineDiffView(res) {
        updateStatsPills(res.stats);
        var visibleRows = collapseContextRows(res.rows);
        var totalChanges = res.stats.modified + res.stats.added + res.stats.removed;

        if (_typeFilter && visibleRows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + renderFilteredEmptyBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (chkOnlyChanges.checked && !_typeFilter && totalChanges === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + renderIdenticalBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        var changeIdxCounter = 0;
        var minimapSource = [];
        var bodyHtml = visibleRows
          .map(function (r) {
            if (r.type === 'skip') {
              minimapSource.push(r);
              return '<tr class="diff-skip-row" data-skip-key="' + r.key + '" title="Clic para expandir estas ' + r.count + ' líneas"><td colspan="5">··· ' + r.count + ' líneas iguales ocultas (clic para mostrar) ···</td></tr>';
            }
            var sym = r.type === 'added' ? '+' : r.type === 'removed' ? '-' : r.type === 'modified' ? '~' : '';
            var rowIdAttr = '';
            if (r.type !== 'equal') {
              var cid = 'diff_chg_' + changeIdxCounter;
              changeIdxCounter += 1;
              _changeRowIds.push(cid);
              rowIdAttr = ' id="' + cid + '"';
            }
            minimapSource.push(r);
            var lHtml = r.inlineLeft ? renderInlineTokens(r.inlineLeft, 'rem') : MMF.escapeHtml(r.leftText);
            var rHtml = r.inlineRight ? renderInlineTokens(r.inlineRight, 'add') : MMF.escapeHtml(r.rightText);
            return (
              '<tr' + rowIdAttr + ' class="diff-row diff-' + r.type + '">' +
              '<td class="diff-ln">' + (r.leftLine || '') + '</td>' +
              '<td class="diff-code diff-left" title="Doble clic para copiar línea">' + lHtml + '</td>' +
              '<td class="diff-sym">' + sym + '</td>' +
              '<td class="diff-ln">' + (r.rightLine || '') + '</td>' +
              '<td class="diff-code diff-right" title="Doble clic para copiar línea">' + rHtml + '</td>' +
              '</tr>'
            );
          })
          .join('');

        outEl.innerHTML =
          renderTruncBanner(res.truncated) +
          '<table class="diff-table">' +
          '<thead><tr><th style="width:38px;">A</th><th style="width:calc(50% - 49px);">Traza A · ' + MMF.escapeHtml(_labelA) + '</th><th style="width:22px;"></th><th style="width:38px;">B</th><th style="width:calc(50% - 49px);">Traza B · ' + MMF.escapeHtml(_labelB) + '</th></tr></thead>' +
          '<tbody>' + bodyHtml + '</tbody>' +
          '</table>';

        renderMinimap(minimapSource);
        _activeChangeIdx = _changeRowIds.length > 0 ? 0 : -1;
        updateChangeFocus(false);
        applyDiffSearch(false);
      }

      function renderUnifiedDiffView(res) {
        updateStatsPills(res.stats);
        var visibleRows = collapseContextRows(res.rows);
        var totalChanges = res.stats.modified + res.stats.added + res.stats.removed;

        if (_typeFilter && visibleRows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + renderFilteredEmptyBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (chkOnlyChanges.checked && !_typeFilter && totalChanges === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + renderIdenticalBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        var changeIdxCounter = 0;
        var minimapSource = [];
        var parts = [];
        for (var i = 0; i < visibleRows.length; i++) {
          var r = visibleRows[i];
          if (r.type === 'skip') {
            minimapSource.push(r);
            parts.push('<tr class="diff-skip-row" data-skip-key="' + r.key + '" title="Clic para expandir estas ' + r.count + ' líneas"><td colspan="4">··· ' + r.count + ' líneas iguales ocultas (clic para mostrar) ···</td></tr>');
            continue;
          }
          if (r.type === 'modified') {
            var cid = 'diff_chg_' + changeIdxCounter;
            changeIdxCounter += 1;
            _changeRowIds.push(cid);
            minimapSource.push(r);
            var lHtml = r.inlineLeft ? renderInlineTokens(r.inlineLeft, 'rem') : MMF.escapeHtml(r.leftText);
            var rHtml = r.inlineRight ? renderInlineTokens(r.inlineRight, 'add') : MMF.escapeHtml(r.rightText);
            parts.push(
              '<tr id="' + cid + '" class="diff-row diff-removed diff-unified-mod-rem">' +
              '<td class="diff-ln">' + (r.leftLine || '') + '</td>' +
              '<td class="diff-ln"></td>' +
              '<td class="diff-sym">-</td>' +
              '<td class="diff-code" title="Doble clic para copiar línea">' + lHtml + '</td>' +
              '</tr>' +
              '<tr class="diff-row diff-added diff-unified-mod-add">' +
              '<td class="diff-ln"></td>' +
              '<td class="diff-ln">' + (r.rightLine || '') + '</td>' +
              '<td class="diff-sym">+</td>' +
              '<td class="diff-code" title="Doble clic para copiar línea">' + rHtml + '</td>' +
              '</tr>'
            );
            continue;
          }
          var rowIdAttr = '';
          if (r.type !== 'equal') {
            var cid2 = 'diff_chg_' + changeIdxCounter;
            changeIdxCounter += 1;
            _changeRowIds.push(cid2);
            rowIdAttr = ' id="' + cid2 + '"';
          }
          minimapSource.push(r);
          var sym = r.type === 'added' ? '+' : r.type === 'removed' ? '-' : '';
          var codeText = r.type === 'added' ? r.rightText : r.leftText;
          var extraCls = r.type === 'added' ? ' diff-unified-mod-add' : r.type === 'removed' ? ' diff-unified-mod-rem' : '';
          parts.push(
            '<tr' + rowIdAttr + ' class="diff-row diff-' + r.type + extraCls + '">' +
            '<td class="diff-ln">' + (r.leftLine || '') + '</td>' +
            '<td class="diff-ln">' + (r.rightLine || '') + '</td>' +
            '<td class="diff-sym">' + sym + '</td>' +
            '<td class="diff-code" title="Doble clic para copiar línea">' + MMF.escapeHtml(codeText) + '</td>' +
            '</tr>'
          );
        }

        outEl.innerHTML =
          renderTruncBanner(res.truncated) +
          '<table class="diff-table diff-unified-table">' +
          '<thead><tr><th style="width:38px;">A</th><th style="width:38px;">B</th><th style="width:22px;">±</th><th>' +
          MMF.escapeHtml(_labelA) + ' → ' + MMF.escapeHtml(_labelB) + '</th></tr></thead>' +
          '<tbody>' + parts.join('') + '</tbody>' +
          '</table>';

        renderMinimap(minimapSource);
        _activeChangeIdx = _changeRowIds.length > 0 ? 0 : -1;
        updateChangeFocus(false);
        applyDiffSearch(false);
      }

      function renderFieldDiffView(fRes) {
        updateStatsPills(fRes.stats);
        var rows = fRes.rows;
        if (_typeFilter) {
          rows = rows.filter(function (r) { return r.type === _typeFilter; });
        } else if (chkOnlyChanges.checked) {
          rows = rows.filter(function (r) { return r.type !== 'equal'; });
        }

        if (fRes.rows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = '<div class="panel-empty" style="padding:24px;text-align:center;">Sin campos comparables</div>';
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (_typeFilter && rows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderFilteredEmptyBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (chkOnlyChanges.checked && !_typeFilter && rows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderIdenticalBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        var changeIdxCounter = 0;
        var bodyHtml = rows
          .map(function (r) {
            var sym = r.type === 'added' ? '+' : r.type === 'removed' ? '-' : r.type === 'modified' ? '~' : '=';
            var rowIdAttr = '';
            if (r.type !== 'equal') {
              var cid = 'diff_chg_' + changeIdxCounter;
              changeIdxCounter += 1;
              _changeRowIds.push(cid);
              rowIdAttr = ' id="' + cid + '"';
            }
            var lHtml = r.inlineLeft ? renderInlineTokens(r.inlineLeft, 'rem') : MMF.escapeHtml(r.leftValue);
            var rHtml = r.inlineRight ? renderInlineTokens(r.inlineRight, 'add') : MMF.escapeHtml(r.rightValue);
            var deltaHtml = r.delta
              ? ' <span class="diff-delta-badge is-' + r.delta.sign + '" title="Diferencia numérica">' + MMF.escapeHtml(r.delta.formatted) + '</span>'
              : '';
            var cleanIgnoreKey = String(r.key || '').replace(/^@/, '');
            return (
              '<tr' + rowIdAttr + ' class="diff-row diff-' + r.type + '">' +
              '<td class="diff-sym">' + sym + '</td>' +
              '<td class="diff-field-key-cell" title="' + MMF.escapeHtml(r.path) + '">' +
              '<div class="diff-field-key-head">' +
              '<span class="diff-field-key-name">' + MMF.escapeHtml(r.key) + '</span>' +
              '<button type="button" class="diff-ignore-field-btn" data-ignore-key="' + MMF.escapeHtml(cleanIgnoreKey) + '" title="Ignorar este campo">Ignorar</button>' +
              '</div>' +
              '<div class="diff-field-path">' + MMF.escapeHtml(r.path) + '</div>' +
              '</td>' +
              '<td class="diff-code diff-left diff-field-val" data-copy-val="' + MMF.escapeHtml(r.leftValue) + '" title="Clic para copiar valor A">' + lHtml + '</td>' +
              '<td class="diff-code diff-right diff-field-val" data-copy-val="' + MMF.escapeHtml(r.rightValue) + '" title="Clic para copiar valor B">' + rHtml + deltaHtml + '</td>' +
              '</tr>'
            );
          })
          .join('');

        outEl.innerHTML =
          '<table class="diff-table diff-field-table">' +
          '<thead><tr><th style="width:26px;"></th><th style="width:28%;">Campo / Ruta</th><th style="width:calc(36% - 13px);">Valor A · ' + MMF.escapeHtml(_labelA) + '</th><th style="width:calc(36% - 13px);">Valor B · ' + MMF.escapeHtml(_labelB) + '</th></tr></thead>' +
          '<tbody>' + bodyHtml + '</tbody>' +
          '</table>';

        renderMinimap(rows);
        _activeChangeIdx = _changeRowIds.length > 0 ? 0 : -1;
        updateChangeFocus(false);
        applyDiffSearch(false);
      }

      function applyDiffSearch(scrollToActive) {
        MMF.clearDomMarks(outEl);
        _diffSearchMarks = [];
        _diffSearchIdx = -1;

        var q = diffSearchInp ? diffSearchInp.value : '';
        if (!q || !q.trim()) {
          if (diffSearchCountEl) diffSearchCountEl.textContent = '';
          return;
        }

        var regex = MMF.buildHighlightRegex(q, { caseSensitive: false, useRegex: false });
        if (!regex) {
          if (diffSearchCountEl) diffSearchCountEl.textContent = '0/0';
          return;
        }

        var cells = outEl.querySelectorAll('.diff-code');
        for (var i = 0; i < cells.length; i++) {
          var foundMarks = MMF.applyDomMarks(cells[i], regex, 'mark');
          for (var k = 0; k < foundMarks.length; k++) {
            _diffSearchMarks.push(foundMarks[k]);
          }
        }

        if (_diffSearchMarks.length > 0) {
          _diffSearchIdx = 0;
          updateDiffSearchFocus(scrollToActive);
        } else if (diffSearchCountEl) {
          diffSearchCountEl.textContent = '0/0';
        }
      }

      function updateDiffSearchFocus(scrollFlag) {
        for (var i = 0; i < _diffSearchMarks.length; i++) {
          _diffSearchMarks[i].classList.remove('is-mark-active');
        }
        if (_diffSearchMarks.length === 0 || _diffSearchIdx < 0) {
          if (diffSearchCountEl) diffSearchCountEl.textContent = '';
          return;
        }
        if (diffSearchCountEl) {
          diffSearchCountEl.textContent = (_diffSearchIdx + 1) + '/' + _diffSearchMarks.length;
        }
        var activeMark = _diffSearchMarks[_diffSearchIdx];
        if (activeMark) {
          activeMark.classList.add('is-mark-active');
          if (scrollFlag) {
            activeMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
      }

      function navigateDiffSearch(delta) {
        if (_diffSearchMarks.length === 0) return;
        _diffSearchIdx = (_diffSearchIdx + delta + _diffSearchMarks.length) % _diffSearchMarks.length;
        updateDiffSearchFocus(true);
      }

      function updateChangeFocus(scrollFlag) {
        var prev = outEl.querySelectorAll('.is-diff-focused');
        for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-diff-focused');

        if (_changeRowIds.length === 0 || _activeChangeIdx < 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          return;
        }
        if (navGroupEl) navGroupEl.hidden = false;
        navCountEl.textContent = (_activeChangeIdx + 1) + '/' + _changeRowIds.length;
        var target = document.getElementById(_changeRowIds[_activeChangeIdx]);
        if (target) {
          target.classList.add('is-diff-focused');
          if (scrollFlag) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }

      function navigateChange(delta) {
        if (_changeRowIds.length === 0) return;
        _activeChangeIdx = (_activeChangeIdx + delta + _changeRowIds.length) % _changeRowIds.length;
        updateChangeFocus(true);
      }

      function renderInlineTokens(parts, kind) {
        return parts
          .map(function (p) {
            if (!p.changed) return MMF.escapeHtml(p.text);
            return '<span class="diff-tok-' + kind + '">' + MMF.escapeHtml(p.text) + '</span>';
          })
          .join('');
      }

      var debouncedDiff = MMF.debounce(function () { runDiff(false); }, 180);
      textA.addEventListener('input', debouncedDiff);
      textB.addEventListener('input', debouncedDiff);
      textA.addEventListener('paste', function () { setTimeout(function () { runDiff(false); }, 0); });
      textB.addEventListener('paste', function () { setTimeout(function () { runDiff(false); }, 0); });

      function bindCardDrop(cardEl, textareaEl, sideLabel) {
        if (!cardEl || !textareaEl) return;
        cardEl.addEventListener('dragenter', function (e) {
          e.preventDefault();
          e.stopPropagation();
          cardEl.classList.add('is-dragover');
        });
        cardEl.addEventListener('dragover', function (e) {
          e.preventDefault();
          e.stopPropagation();
        });
        cardEl.addEventListener('dragleave', function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (!cardEl.contains(e.relatedTarget)) {
            cardEl.classList.remove('is-dragover');
          }
        });
        cardEl.addEventListener('drop', function (e) {
          e.preventDefault();
          e.stopPropagation();
          cardEl.classList.remove('is-dragover');
          var files = e.dataTransfer && e.dataTransfer.files;
          if (!files || files.length === 0) return;
          var file = files[0];
          var reader = new FileReader();
          reader.onload = function (ev) {
            textareaEl.value = ev.target.result || '';
            runDiff(false);
            showToast('Cargado en Traza ' + sideLabel + ': ' + file.name);
          };
          reader.readAsText(file);
        });
      }
      bindCardDrop(cardA, textA, 'A');
      bindCardDrop(cardB, textB, 'B');

      function wireHistSelect(selEl, targetTextarea, sideLabel) {
        if (!selEl) return;
        selEl.addEventListener('change', function () {
          var val = this.value;
          this.value = '';
          if (MMF.syncCustomSelect) MMF.syncCustomSelect(this);
          if (!val) return;
          if (val.indexOf('tab:') === 0) {
            var tabId = val.slice(4);
            var tabFound = _tabs.find(function (t) { return t.id === tabId; });
            if (tabFound) {
              targetTextarea.value = tabFound.content;
              if (sideLabel === 'A') _labelA = tabFound.title || 'Original';
              else _labelB = tabFound.title || 'Nueva';
              updateDiffHeaders();
              runDiff(false);
              showToast('Cargada en Traza ' + sideLabel + ': ' + MMF.truncate(tabFound.title, 28));
            }
            return;
          }
          var hId = val.indexOf('hist:') === 0 ? val.slice(5) : val;
          var entries = MMF.storage.getHistory();
          var found = entries.find(function (x) { return x.id === hId; });
          if (found) {
            targetTextarea.value = found.content;
            if (sideLabel === 'A') _labelA = found.title || found.format || 'Original';
            else _labelB = found.title || found.format || 'Nueva';
            updateDiffHeaders();
            runDiff(false);
            showToast('Cargada en Traza ' + sideLabel + ': ' + MMF.truncate(found.title || found.format, 28));
          }
        });
      }
      wireHistSelect(histSelA, textA, 'A');
      wireHistSelect(histSelB, textB, 'B');

      for (var vIdx = 0; vIdx < viewBtns.length; vIdx++) {
        viewBtns[vIdx].addEventListener('click', function () {
          var nextView = this.getAttribute('data-diff-view');
          if (!nextView || nextView === _viewMode) return;
          _viewMode = nextView;
          for (var j = 0; j < viewBtns.length; j++) {
            viewBtns[j].classList.toggle('is-active', viewBtns[j] === this);
          }
          runDiff(false);
        });
      }

      if (fullscreenBtn && modalCard) {
        fullscreenBtn.addEventListener('click', function () {
          _isFullscreen = !_isFullscreen;
          modalCard.classList.toggle('is-fullscreen', _isFullscreen);
          modal.classList.toggle('is-fullscreen-host', _isFullscreen);
          fullscreenBtn.innerHTML = _isFullscreen ? MMF.icons.minimize : MMF.icons.maximize;
          fullscreenBtn.title = _isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa';
        });
      }

      outEl.addEventListener('click', function (e) {
        var clearFBtn = e.target.closest('.js-diff-clear-filter');
        if (clearFBtn) {
          _typeFilter = null;
          renderCurrentResultView();
          return;
        }
        var ignBtn = e.target.closest('.diff-ignore-field-btn');
        if (ignBtn) {
          e.stopPropagation();
          var key = ignBtn.getAttribute('data-ignore-key');
          if (key && ignoreFieldsInp) {
            var existing = ignoreFieldsInp.value.split(/[,;\s]+/).filter(Boolean);
            var low = key.toLowerCase();
            if (!existing.some(function (x) { return x.toLowerCase() === low; })) {
              existing.push(key);
              ignoreFieldsInp.value = existing.join(', ');
            }
            runDiff(false);
            showToast('Campo "' + key + '" ignorado');
          }
          return;
        }
        var skipRow = e.target.closest('.diff-skip-row');
        if (skipRow) {
          var sKey = skipRow.getAttribute('data-skip-key');
          if (sKey) {
            _expandedSkips.add(sKey);
            runDiff(true);
          }
          return;
        }
        var copyCell = e.target.closest('.diff-field-val');
        if (copyCell) {
          var val = copyCell.getAttribute('data-copy-val');
          if (val !== null && val !== '') {
            MMF.copyToClipboard(val).then(function () {
              showToast('Valor copiado');
            });
          }
        }
      });

      outEl.addEventListener('dblclick', function (e) {
        var cell = e.target.closest('.diff-code');
        if (!cell || cell.classList.contains('diff-field-val')) return;
        var txt = cell.textContent;
        if (txt !== '') {
          MMF.copyToClipboard(txt).then(function () {
            showToast('Línea copiada');
          });
        }
      });

      if (minimapEl) {
        minimapEl.addEventListener('click', function (e) {
          var tick = e.target.closest('.diff-minimap-tick');
          var targetId = tick ? tick.getAttribute('data-row-id') : null;
          if (!targetId && _changeRowIds.length > 0) {
            var rect = minimapEl.getBoundingClientRect();
            var ratio = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
            var approxIdx = Math.min(_changeRowIds.length - 1, Math.floor(ratio * _changeRowIds.length));
            targetId = _changeRowIds[approxIdx];
          }
          if (targetId) {
            var idx = _changeRowIds.indexOf(targetId);
            if (idx !== -1) {
              _activeChangeIdx = idx;
              updateChangeFocus(true);
            }
          }
        });
      }

      document.getElementById('btn-diff').addEventListener('click', function () {
        populateDiffHistorySelects();
        refreshDiffBlocksMenu();
        var cur = document.getElementById('trace-input').value;
        var actT = getActiveTab();
        if (!textA.value.trim() && !textB.value.trim() && cur.trim()) {
          var split = MMF.diff.autoSplitTrace(cur);
          if (split) {
            textA.value = split.left;
            textB.value = split.right;
            _labelA = 'Request';
            _labelB = 'Response';
          } else {
            textA.value = cur;
            _labelA = actT ? actT.title : 'Original';
            _labelB = 'Nueva';
          }
        }
        updateDiffHeaders();
        runDiff(false);
        modal.classList.add('is-open');
      });

      document.getElementById('btn-diff-autosplit').addEventListener('click', function () {
        var cur = document.getElementById('trace-input').value;
        var split = MMF.diff.autoSplitTrace(cur);
        if (split) {
          textA.value = split.left;
          textB.value = split.right;
          _labelA = 'Request';
          _labelB = 'Response';
          updateDiffHeaders();
          runDiff(false);
          showToast('Traza dividida en A y B automáticamente');
        } else {
          showToast('No se detectaron 2 bloques separados en la traza actual');
        }
      });

      swapBtn.addEventListener('click', function () {
        var tmp = textA.value;
        textA.value = textB.value;
        textB.value = tmp;
        var tmpL = _labelA;
        _labelA = _labelB;
        _labelB = tmpL;
        updateDiffHeaders();
        runDiff(false);
      });

      document.getElementById('btn-diff-clear-all').addEventListener('click', function () {
        textA.value = '';
        textB.value = '';
        _labelA = 'Original';
        _labelB = 'Nueva';
        updateDiffHeaders();
        runDiff(false);
      });
      document.getElementById('btn-diff-use-cur-a').addEventListener('click', function () {
        var actT = getActiveTab();
        textA.value = document.getElementById('trace-input').value;
        _labelA = actT ? actT.title : 'Original';
        updateDiffHeaders();
        runDiff(false);
      });
      document.getElementById('btn-diff-use-cur-b').addEventListener('click', function () {
        var actT = getActiveTab();
        textB.value = document.getElementById('trace-input').value;
        _labelB = actT ? actT.title : 'Nueva';
        updateDiffHeaders();
        runDiff(false);
      });
      document.getElementById('btn-diff-clear-a').addEventListener('click', function () {
        textA.value = '';
        _labelA = 'Original';
        updateDiffHeaders();
        runDiff(false);
      });
      document.getElementById('btn-diff-clear-b').addEventListener('click', function () {
        textB.value = '';
        _labelB = 'Nueva';
        updateDiffHeaders();
        runDiff(false);
      });

      toggleInputsBtn.addEventListener('click', function () {
        _inputsHidden = !_inputsHidden;
        inputsWrap.classList.toggle('is-hidden', _inputsHidden);
        toggleInputsBtn.textContent = _inputsHidden ? 'Editar entradas' : 'Ocultar entradas';
      });

      document.getElementById('btn-diff-prev').addEventListener('click', function () { navigateChange(-1); });
      document.getElementById('btn-diff-next').addEventListener('click', function () { navigateChange(1); });

      if (expTextBtn) {
        expTextBtn.addEventListener('click', function () {
          closeAllDropdowns();
          var txt = _viewMode === 'fields'
            ? MMF.diff.formatFieldChangesOnly(_lastFieldDiff)
            : MMF.diff.formatChangesOnly(_lastLineDiff);
          if (!txt) {
            showToast('No hay diferencias que copiar');
            return;
          }
          MMF.copyToClipboard(txt).then(function () {
            showToast('Cambios copiados en texto');
          });
        });
      }
      if (expMdBtn) {
        expMdBtn.addEventListener('click', function () {
          closeAllDropdowns();
          var curRes = _viewMode === 'fields' ? _lastFieldDiff : _lastLineDiff;
          var md = MMF.diff.formatMarkdown(curRes, _viewMode, { labelA: _labelA, labelB: _labelB });
          if (!md) {
            showToast('No hay diferencias que copiar');
            return;
          }
          MMF.copyToClipboard(md).then(function () {
            showToast('Tabla Markdown copiada');
          });
        });
      }
      if (expCsvBtn) {
        expCsvBtn.addEventListener('click', function () {
          closeAllDropdowns();
          var fRes = _viewMode === 'fields' && _lastFieldDiff
            ? _lastFieldDiff
            : MMF.diff.computeFieldDiff(textA.value, textB.value, getDiffOptions());
          var csv = MMF.diff.formatFieldsCsv(fRes);
          if (!csv) {
            showToast('No hay diferencias por campo para exportar');
            return;
          }
          MMF.downloadFile('diff_campos.csv', csv, 'text/csv;charset=utf-8');
          showToast('Descargado diff_campos.csv');
        });
      }
      if (expHtmlBtn) {
        expHtmlBtn.addEventListener('click', function () {
          closeAllDropdowns();
          var curRes = _viewMode === 'fields' ? _lastFieldDiff : _lastLineDiff;
          var html = MMF.diff.formatHtmlReport(curRes, _viewMode, { labelA: _labelA, labelB: _labelB });
          if (!html) {
            showToast('No hay diferencias para exportar');
            return;
          }
          MMF.downloadFile('informe_diff.html', html, 'text/html;charset=utf-8');
          showToast('Descargado informe_diff.html');
        });
      }

      if (diffSearchInp) {
        diffSearchInp.addEventListener('input', MMF.debounce(function () {
          applyDiffSearch(true);
        }, 120));
        diffSearchInp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            navigateDiffSearch(e.shiftKey ? -1 : 1);
          }
        });
      }
      var btnDiffSearchPrev = document.getElementById('btn-diff-search-prev');
      var btnDiffSearchNext = document.getElementById('btn-diff-search-next');
      var btnDiffSearchClear = document.getElementById('btn-diff-search-clear');
      if (btnDiffSearchPrev) btnDiffSearchPrev.addEventListener('click', function () { navigateDiffSearch(-1); });
      if (btnDiffSearchNext) btnDiffSearchNext.addEventListener('click', function () { navigateDiffSearch(1); });
      if (btnDiffSearchClear) {
        btnDiffSearchClear.addEventListener('click', function () {
          if (diffSearchInp) diffSearchInp.value = '';
          applyDiffSearch(false);
        });
      }

      [chkOnlyChanges, chkSortKeys, chkSmartMatch, chkFmt, chkTs, chkUuid, chkWs, chkCase, chkXmlAttrs, chkXmlNs].forEach(function (el) {
        if (el) el.addEventListener('change', function () { runDiff(false); });
      });
      if (ignoreFieldsInp) {
        ignoreFieldsInp.addEventListener('input', debouncedDiff);
      }
      if (ignoreRegexInp) {
        ignoreRegexInp.addEventListener('input', debouncedDiff);
      }

      modal.querySelector('.js-close-modal').addEventListener('click', function () {
        modal.classList.remove('is-open');
      });
      modal.addEventListener('click', function (e) {
        if (e.target === modal) modal.classList.remove('is-open');
      });

      _diffCtrl = {
        loadSide: function (side, content, label) {
          populateDiffHistorySelects();
          refreshDiffBlocksMenu();
          if (side === 'b') {
            textB.value = content || '';
            _labelB = label || 'Nueva';
          } else {
            textA.value = content || '';
            _labelA = label || 'Original';
          }
          updateDiffHeaders();
          runDiff(false);
          modal.classList.add('is-open');
          showToast(
            'Enviado al Comparador como Traza ' +
              (side === 'b' ? 'B' : 'A') +
              (label ? ' (' + MMF.truncate(label, 30) + ')' : '')
          );
        },
        loadPair: function (contentA, labelA, contentB, labelB) {
          populateDiffHistorySelects();
          refreshDiffBlocksMenu();
          textA.value = contentA || '';
          textB.value = contentB || '';
          _labelA = labelA || 'Original';
          _labelB = labelB || 'Nueva';
          updateDiffHeaders();
          runDiff(false);
          modal.classList.add('is-open');
          if (labelA && labelB) {
            showToast('Comparando ' + MMF.truncate(labelA, 20) + ' ↔ ' + MMF.truncate(labelB, 20));
          }
        },
        focusSearch: function () {
          if (diffSearchInp) {
            diffSearchInp.focus();
            diffSearchInp.select();
          }
        },
        applyDefaultPrefs: function () {
          applyDiffDefaultsToControls();
          if (modal.classList.contains('is-open')) runDiff(false);
        },
        navigateChange: navigateChange
      };
    }

    function initSettingsModal() {
      var modal = document.getElementById('modal-settings');
      var openBtn = document.getElementById('btn-settings');
      if (!modal) return;

      var navBtns = modal.querySelectorAll('.settings-nav-btn');
      var sections = modal.querySelectorAll('.settings-section');
      var previewCode = document.getElementById('settings-preview-code');
      var syntaxSel = document.getElementById('set-syntax');
      var codeFontSel = document.getElementById('set-code-font');
      var indentSel = document.getElementById('set-indent');
      var maxHistSel = document.getElementById('set-max-history');
      var ltSel = document.getElementById('set-large-threshold');
      var fontValEl = document.getElementById('set-font-val');
      var watchedListEl = document.getElementById('set-watched-list');

      // Enhance selects for unified dropdown appearance
      if (MMF.enhanceSelect) {
        [syntaxSel, codeFontSel, indentSel, maxHistSel, ltSel].forEach(function (sel) {
          if (sel) MMF.enhanceSelect(sel, { btnClass: 'btn btn-sm settings-select' });
        });
      }

      function saveAndRefreshAppearance() {
        MMF.storage.savePrefs(_prefs);
        applyTheme(_prefs.theme);
        applySyntaxTheme(_prefs.syntaxTheme);
        applyAppearancePrefs();
        applyViewerDisplayPrefs();
        syncUi();
      }

      function setSegActive(segId, value) {
        var seg = document.getElementById(segId);
        if (!seg) return;
        var btns = seg.querySelectorAll('.settings-seg-btn');
        for (var i = 0; i < btns.length; i++) {
          btns[i].classList.toggle('is-active', btns[i].getAttribute('data-val') === String(value));
        }
      }

      function bindSeg(segId, onPick) {
        var seg = document.getElementById(segId);
        if (!seg) return;
        seg.addEventListener('click', function (e) {
          var b = e.target.closest('.settings-seg-btn');
          if (!b) return;
          onPick(b.getAttribute('data-val'));
        });
      }

      function bindSwitch(id, prop, onAfter) {
        var el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', function () {
          _prefs[prop] = !!el.checked;
          MMF.storage.savePrefs(_prefs);
          if (typeof onAfter === 'function') onAfter();
          syncUi();
        });
      }

      function bindTextInput(id, prop, onAfter) {
        var el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', MMF.debounce(function () {
          _prefs[prop] = el.value;
          MMF.storage.savePrefs(_prefs);
          if (typeof onAfter === 'function') onAfter();
        }, 200));
      }

      function renderWatchedChips() {
        if (!watchedListEl) return;
        var list = MMF.storage.getWatchedFields ? MMF.storage.getWatchedFields() : [];
        if (!list.length) {
          watchedListEl.innerHTML = '<span class="settings-row-desc">No hay campos fijados actualmente.</span>';
          return;
        }
        watchedListEl.innerHTML = list.map(function (k) {
          return (
            '<span class="settings-watched-chip">' +
            '<span>' + MMF.escapeHtml(k) + '</span>' +
            '<button type="button" class="settings-watched-remove" data-wkey="' + MMF.escapeHtml(k) + '" title="Quitar">✕</button>' +
            '</span>'
          );
        }).join('');
      }

      function syncUi() {
        setSegActive('set-theme-seg', _prefs.theme || 'dark');
        setSegActive('set-lh-seg', _prefs.lineHeight || 'normal');
        setSegActive('set-density-seg', _prefs.uiDensity || 'normal');
        setSegActive('set-csv-view-seg', _prefs.csvDefaultView || 'text');
        setSegActive('set-diff-view-seg', _prefs.diffDefaultView || 'lines');

        var swatches = modal.querySelectorAll('#set-accent-swatches .settings-swatch');
        for (var si = 0; si < swatches.length; si++) {
          swatches[si].classList.toggle('is-active', swatches[si].getAttribute('data-accent-val') === (_prefs.accentColor || 'blue'));
        }

        if (syntaxSel) { syntaxSel.value = _prefs.syntaxTheme || 'default'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(syntaxSel); }
        if (codeFontSel) { codeFontSel.value = _prefs.codeFont || 'system'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(codeFontSel); }
        if (indentSel) { indentSel.value = indentToSelectValue(_prefs.indent); if (MMF.syncCustomSelect) MMF.syncCustomSelect(indentSel); }
        if (maxHistSel) { maxHistSel.value = String(_prefs.maxHistoryItems || 40); if (MMF.syncCustomSelect) MMF.syncCustomSelect(maxHistSel); }
        if (ltSel) { ltSel.value = _prefs.largeTraceThreshold || '1mb'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(ltSel); }

        var fSize = Math.max(10, Math.min(20, Number(_prefs.fontSize) || 13));
        if (fontValEl) fontValEl.textContent = fSize + ' px';

        var uiSc = Math.max(80, Math.min(130, parseInt(_prefs.uiScale, 10) || 100));
        var scValEl = document.getElementById('set-scale-val');
        var scDecEl = document.getElementById('set-scale-dec');
        var scIncEl = document.getElementById('set-scale-inc');
        if (scValEl) scValEl.textContent = uiSc + '%';
        if (scDecEl) scDecEl.disabled = uiSc <= 80;
        if (scIncEl) scIncEl.disabled = uiSc >= 130;

        var setChk = function (id, val) { var el = document.getElementById(id); if (el) el.checked = !!val; };
        setChk('set-show-ln', _prefs.showLineNumbers !== false);
        setChk('set-show-guides', _prefs.showScopeGuides !== false);
        setChk('set-hl-line', _prefs.highlightActiveLine !== false);
        setChk('set-reduced-motion', !!_prefs.reducedMotion);
        setChk('set-show-scratchpad', !!_prefs.showScratchpadButton);
        setChk('set-viewer-wrap', _prefs.wordWrap !== false);
        setChk('set-input-wrap', !!_prefs.inputWrap);
        setChk('set-auto-collapse', !!_prefs.autoCollapseOnPaste);
        setChk('set-paste-new-tab', !!_prefs.pasteInNewTab);
        setChk('set-detect-chars', _prefs.detectSuspiciousChars !== false);
        setChk('set-restore-tabs', _prefs.restoreTabsOnLoad !== false);
        setChk('set-hide-xml-attrs', !!_prefs.hideXmlAttrs);
        setChk('set-csv-align', _prefs.csvDefaultAlign !== false);
        setChk('set-sql-values', !!_prefs.sqlShowValuesDefault);
        setChk('set-diff-smart', _prefs.diffSmartMatch !== false);
        setChk('set-diff-ts', !!_prefs.diffIgnoreTimestamps);
        setChk('set-diff-uuid', !!_prefs.diffIgnoreUuids);
        setChk('set-diff-xml-attrs', !!_prefs.diffIgnoreXmlAttrs);
        setChk('set-diff-xml-ns', !!_prefs.diffIgnoreXmlNs);
        setChk('set-auto-history', _prefs.autoSaveHistory !== false);

        var setTxt = function (id, val) { var el = document.getElementById(id); if (el && document.activeElement !== el) el.value = String(val || ''); };
        setTxt('set-diff-fields', _prefs.diffIgnoreFields);
        setTxt('set-diff-regex', _prefs.diffIgnoreRegex);
        setTxt('set-anon-fields', _prefs.anonymizeCustomFields);

        if (previewCode) {
          previewCode.style.setProperty('--preview-font-size', fSize + 'px');
          previewCode.classList.toggle('hide-ln', _prefs.showLineNumbers === false);
          previewCode.classList.toggle('hide-guides', _prefs.showScopeGuides === false);
          previewCode.classList.toggle('no-hl', _prefs.highlightActiveLine === false);
        }

        renderWatchedChips();
      }

      // Navigation tabs
      for (var ni = 0; ni < navBtns.length; ni++) {
        navBtns[ni].addEventListener('click', function () {
          var target = this.getAttribute('data-set-tab');
          for (var j = 0; j < navBtns.length; j++) {
            navBtns[j].classList.toggle('is-active', navBtns[j] === this);
          }
          for (var k = 0; k < sections.length; k++) {
            sections[k].classList.toggle('is-active', sections[k].getAttribute('data-set-panel') === target);
          }
        });
      }

      // Appearance bindings
      bindSeg('set-theme-seg', function (val) { _prefs.theme = val; saveAndRefreshAppearance(); });
      bindSeg('set-lh-seg', function (val) { _prefs.lineHeight = val; saveAndRefreshAppearance(); });
      bindSeg('set-density-seg', function (val) { _prefs.uiDensity = val; saveAndRefreshAppearance(); });

      var swWrap = document.getElementById('set-accent-swatches');
      if (swWrap) {
        swWrap.addEventListener('click', function (e) {
          var sw = e.target.closest('.settings-swatch');
          if (!sw) return;
          _prefs.accentColor = sw.getAttribute('data-accent-val') || 'blue';
          saveAndRefreshAppearance();
        });
      }

      if (syntaxSel) {
        syntaxSel.addEventListener('change', function () {
          _prefs.syntaxTheme = syntaxSel.value;
          saveAndRefreshAppearance();
        });
      }
      if (codeFontSel) {
        codeFontSel.addEventListener('change', function () {
          _prefs.codeFont = codeFontSel.value;
          saveAndRefreshAppearance();
        });
      }
      var fDec = document.getElementById('set-font-dec');
      var fInc = document.getElementById('set-font-inc');
      if (fDec) fDec.addEventListener('click', function () { _prefs.fontSize = Math.max(10, (Number(_prefs.fontSize) || 13) - 1); saveAndRefreshAppearance(); });
      if (fInc) fInc.addEventListener('click', function () { _prefs.fontSize = Math.min(20, (Number(_prefs.fontSize) || 13) + 1); saveAndRefreshAppearance(); });

      var scDec = document.getElementById('set-scale-dec');
      var scInc = document.getElementById('set-scale-inc');
      var scVal = document.getElementById('set-scale-val');
      if (scDec) scDec.addEventListener('click', function () { _prefs.uiScale = Math.max(80, (parseInt(_prefs.uiScale, 10) || 100) - 5); saveAndRefreshAppearance(); });
      if (scInc) scInc.addEventListener('click', function () { _prefs.uiScale = Math.min(130, (parseInt(_prefs.uiScale, 10) || 100) + 5); saveAndRefreshAppearance(); });
      if (scVal) scVal.addEventListener('click', function () { _prefs.uiScale = 100; saveAndRefreshAppearance(); showToast('Tamaño de interfaz restablecido (100%)'); });

      bindSwitch('set-show-ln', 'showLineNumbers', applyAppearancePrefs);
      bindSwitch('set-show-guides', 'showScopeGuides', applyAppearancePrefs);
      bindSwitch('set-hl-line', 'highlightActiveLine', applyAppearancePrefs);
      bindSwitch('set-reduced-motion', 'reducedMotion', applyAppearancePrefs);
      bindSwitch('set-show-scratchpad', 'showScratchpadButton', applyAppearancePrefs);

      // Input & tabs bindings
      if (indentSel) {
        indentSel.addEventListener('change', function () {
          _prefs.indent = selectValueToIndent(indentSel.value);
          MMF.storage.savePrefs(_prefs);
          var mainIndent = document.getElementById('indent-select');
          if (mainIndent) {
            mainIndent.value = indentSel.value;
            if (MMF.syncCustomSelect) MMF.syncCustomSelect(mainIndent);
          }
          reRenderViewer();
          syncUi();
        });
      }
      bindSwitch('set-viewer-wrap', 'wordWrap', applyViewerDisplayPrefs);
      bindSwitch('set-input-wrap', 'inputWrap', applyViewerDisplayPrefs);
      bindSwitch('set-auto-collapse', 'autoCollapseOnPaste', updateInputPanelControls);
      bindSwitch('set-paste-new-tab', 'pasteInNewTab', updateInputPanelControls);
      bindSwitch('set-detect-chars', 'detectSuspiciousChars', function () {
        var inEl = document.getElementById('trace-input');
        updateCharSuggestionBanner(inEl ? inEl.value : '');
      });
      bindSwitch('set-restore-tabs', 'restoreTabsOnLoad');

      // Formats bindings
      bindSwitch('set-hide-xml-attrs', 'hideXmlAttrs', applyViewerDisplayPrefs);
      bindSeg('set-csv-view-seg', function (val) {
        _prefs.csvDefaultView = val === 'table' ? 'table' : 'text';
        MMF.storage.savePrefs(_prefs);
        MMF.renderer.resetState();
        reRenderViewer();
        syncUi();
      });
      bindSwitch('set-csv-align', 'csvDefaultAlign', function () {
        MMF.renderer.resetState();
        reRenderViewer();
      });
      bindSwitch('set-sql-values', 'sqlShowValuesDefault', function () {
        MMF.renderer.resetState();
        reRenderViewer();
      });

      // Comparator defaults bindings
      bindSeg('set-diff-view-seg', function (val) {
        _prefs.diffDefaultView = val;
        MMF.storage.savePrefs(_prefs);
        if (_diffCtrl && _diffCtrl.applyDefaultPrefs) _diffCtrl.applyDefaultPrefs();
        syncUi();
      });
      var syncDiffPref = function () { if (_diffCtrl && _diffCtrl.applyDefaultPrefs) _diffCtrl.applyDefaultPrefs(); };
      bindSwitch('set-diff-smart', 'diffSmartMatch', syncDiffPref);
      bindSwitch('set-diff-ts', 'diffIgnoreTimestamps', syncDiffPref);
      bindSwitch('set-diff-uuid', 'diffIgnoreUuids', syncDiffPref);
      bindSwitch('set-diff-xml-attrs', 'diffIgnoreXmlAttrs', syncDiffPref);
      bindSwitch('set-diff-xml-ns', 'diffIgnoreXmlNs', syncDiffPref);
      bindTextInput('set-diff-fields', 'diffIgnoreFields', syncDiffPref);
      bindTextInput('set-diff-regex', 'diffIgnoreRegex', syncDiffPref);

      // Performance & Privacy bindings
      bindSwitch('set-auto-history', 'autoSaveHistory');
      if (maxHistSel) {
        maxHistSel.addEventListener('change', function () {
          _prefs.maxHistoryItems = parseInt(maxHistSel.value, 10) || 40;
          MMF.storage.savePrefs(_prefs);
          syncUi();
        });
      }
      if (ltSel) {
        ltSel.addEventListener('change', function () {
          _prefs.largeTraceThreshold = ltSel.value || '1mb';
          MMF.storage.savePrefs(_prefs);
          processInput(false);
          syncUi();
        });
      }
      bindTextInput('set-anon-fields', 'anonymizeCustomFields');

      // Data & Backup bindings
      if (watchedListEl) {
        watchedListEl.addEventListener('click', function (e) {
          var rm = e.target.closest('.settings-watched-remove');
          if (!rm) return;
          var key = rm.getAttribute('data-wkey');
          if (key && MMF.storage.toggleWatchedField) {
            MMF.storage.toggleWatchedField(key);
            _prefs.watchedFields = MMF.storage.getWatchedFields();
            if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
            renderWatchedChips();
          }
        });
      }
      var clrWatchBtn = document.getElementById('btn-set-clear-watched');
      if (clrWatchBtn) {
        clrWatchBtn.addEventListener('click', function () {
          if (MMF.storage.clearWatchedFields) MMF.storage.clearWatchedFields();
          _prefs.watchedFields = [];
          if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
          renderWatchedChips();
          showToast('Campos fijados vaciados');
        });
      }

      var expCfgBtn = document.getElementById('btn-set-export');
      if (expCfgBtn) {
        expCfgBtn.addEventListener('click', function () {
          var json = MMF.storage.exportConfigBundle();
          MMF.downloadFile('mmfformat-config.json', json, 'application/json;charset=utf-8');
          showToast('Configuración exportada');
        });
      }
      var impCfgBtn = document.getElementById('btn-set-import');
      var impFile = document.getElementById('set-import-file');
      if (impCfgBtn && impFile) {
        impCfgBtn.addEventListener('click', function () { impFile.value = ''; impFile.click(); });
        impFile.addEventListener('change', function () {
          var f = impFile.files && impFile.files[0];
          if (!f) return;
          var reader = new FileReader();
          reader.onload = function (ev) {
            var res = MMF.storage.importConfigBundle(String(ev.target.result || ''));
            if (!res.ok) {
              showToast(res.error || 'No se pudo importar');
              return;
            }
            _prefs = res.prefs;
            applyTheme(_prefs.theme);
            applySyntaxTheme(_prefs.syntaxTheme);
            applyAppearancePrefs();
            applyViewerDisplayPrefs();
            applyPanelLayout();
            MMF.renderer.resetState();
            processInput(false);
            if (_diffCtrl && _diffCtrl.applyDefaultPrefs) _diffCtrl.applyDefaultPrefs();
            if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
            syncUi();
            showToast('Configuración importada');
          };
          reader.readAsText(f);
        });
      }

      function doResetAll() {
        _prefs = MMF.storage.resetPrefs();
        applyTheme(_prefs.theme);
        applySyntaxTheme(_prefs.syntaxTheme);
        applyAppearancePrefs();
        applyViewerDisplayPrefs();
        applyPanelLayout();
        var mainIndent = document.getElementById('indent-select');
        if (mainIndent) {
          mainIndent.value = indentToSelectValue(_prefs.indent);
          if (MMF.syncCustomSelect) MMF.syncCustomSelect(mainIndent);
        }
        MMF.renderer.resetState();
        processInput(false);
        if (_diffCtrl && _diffCtrl.applyDefaultPrefs) _diffCtrl.applyDefaultPrefs();
        if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
        syncUi();
        showToast('Preferencias restablecidas');
      }

      var resetTopBtn = document.getElementById('btn-settings-reset-top');
      var resetAllBtn = document.getElementById('btn-set-reset-all');
      if (resetTopBtn) resetTopBtn.addEventListener('click', doResetAll);
      if (resetAllBtn) resetAllBtn.addEventListener('click', doResetAll);

      var clrHistBtn = document.getElementById('btn-set-clear-history');
      if (clrHistBtn) {
        clrHistBtn.addEventListener('click', function () {
          MMF.storage.clearHistory(false);
          showToast('Historial vaciado');
        });
      }

      function openSettings(tabName) {
        _prefs.watchedFields = MMF.storage.getWatchedFields ? MMF.storage.getWatchedFields() : [];
        if (tabName) {
          for (var j = 0; j < navBtns.length; j++) {
            navBtns[j].classList.toggle('is-active', navBtns[j].getAttribute('data-set-tab') === tabName);
          }
          for (var k = 0; k < sections.length; k++) {
            sections[k].classList.toggle('is-active', sections[k].getAttribute('data-set-panel') === tabName);
          }
        }
        syncUi();
        modal.classList.add('is-open');
      }

      if (openBtn) {
        openBtn.addEventListener('click', function () { openSettings(); });
      }
      var closeBtn = modal.querySelector('.js-close-modal');
      if (closeBtn) closeBtn.addEventListener('click', function () { modal.classList.remove('is-open'); });
      modal.addEventListener('click', function (e) {
        if (e.target === modal) modal.classList.remove('is-open');
      });

      _settingsCtrl = {
        open: openSettings,
        syncUi: syncUi
      };
    }

    function updateBookmarkStatusPill(count) {
      var wrap = document.getElementById('status-bookmarks');
      var label = document.getElementById('btn-bm-jump');
      if (!wrap || !label) return;
      if (!count || count <= 0) {
        wrap.hidden = true;
      } else {
        wrap.hidden = false;
        label.textContent = '★ ' + count + (count === 1 ? ' marcador' : ' marcadores');
      }
    }

    function handleToggleBookmark() {
      var res = MMF.renderer.toggleBookmarkAtCurrent();
      if (!res.toggled) {
        showToast('Selecciona una línea primero');
      } else {
        showToast(res.added ? 'Marcador línea ' + res.lineNum : 'Marcador quitado (L' + res.lineNum + ')');
      }
    }

    function handleJumpBookmark(delta) {
      var res = MMF.renderer.jumpBookmark(delta);
      if (!res || res.total === 0) {
        showToast('Sin marcadores');
      } else {
        showToast('Marcador ' + res.index + '/' + res.total + ' (L' + res.lineNum + ')');
      }
    }

    function initViewerFindBar() {
      var bar = document.getElementById('viewer-find-bar');
      var inp = document.getElementById('viewer-find-input');
      var caseBtn = document.getElementById('viewer-find-case');
      var regexBtn = document.getElementById('viewer-find-regex');
      var filtBtn = document.getElementById('viewer-find-filter');
      var prevBtn = document.getElementById('viewer-find-prev');
      var nextBtn = document.getElementById('viewer-find-next');
      var closeBtn = document.getElementById('viewer-find-close');
      var openBtn = document.getElementById('btn-viewer-find');
      if (!bar || !inp) return;

      if (openBtn) {
        openBtn.addEventListener('click', function () {
          if (_viewerFindState.open) {
            inp.focus();
            inp.select();
          } else {
            triggerViewerOrCamposSearch();
          }
        });
      }

      inp.addEventListener(
        'input',
        MMF.debounce(function () {
          _viewerFindState.query = inp.value;
          runViewerFind(true);
        }, 120)
      );

      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          navigateViewerFind(e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeViewerFindBar(true);
        }
      });

      if (caseBtn) {
        caseBtn.addEventListener('click', function () {
          _viewerFindState.caseSensitive = !_viewerFindState.caseSensitive;
          updateViewerFindUi();
          runViewerFind(true);
        });
      }
      if (regexBtn) {
        regexBtn.addEventListener('click', function () {
          _viewerFindState.useRegex = !_viewerFindState.useRegex;
          updateViewerFindUi();
          runViewerFind(true);
        });
      }
      if (filtBtn) {
        filtBtn.addEventListener('click', function () {
          _viewerFindState.filterOnly = !_viewerFindState.filterOnly;
          updateViewerFindUi();
          runViewerFind(false);
        });
      }
      if (prevBtn) prevBtn.addEventListener('click', function () { navigateViewerFind(-1); });
      if (nextBtn) nextBtn.addEventListener('click', function () { navigateViewerFind(1); });
      if (closeBtn) closeBtn.addEventListener('click', function () { closeViewerFindBar(true); });
    }

    function isCamposSearchVisible() {
      return !!(
        _prefs &&
        !_prefs.rightCollapsed &&
        !_largeTraceState.active &&
        MMF.panels &&
        MMF.panels.getActiveTab &&
        MMF.panels.getActiveTab() === 'fields' &&
        document.getElementById('mmf-search-input')
      );
    }

    function syncViewerFindAvailability() {
      var camposVisible = isCamposSearchVisible();
      var hasTrace =
        _largeTraceState.active ||
        !!(_currentTraceAst && _currentTraceAst.segments && _currentTraceAst.segments.length > 0);
      var findBtn = document.getElementById('btn-viewer-find');
      if (findBtn) {
        findBtn.hidden = camposVisible || !hasTrace;
      }
      if (camposVisible && _viewerFindState.open) {
        closeViewerFindBar(false);
      } else if (!camposVisible && hasTrace && !_largeTraceState.active && !_viewerFindState.open && MMF.panels && MMF.panels.getSearchState) {
        var ps = MMF.panels.getSearchState();
        if (ps && ps.query && ps.query.trim()) {
          _viewerFindState.query = ps.query;
          _viewerFindState.caseSensitive = !!ps.caseSensitive;
          _viewerFindState.useRegex = !!ps.useRegex;
          _viewerFindState.filterOnly = !!ps.filterOnly;
          _viewerFindState.open = true;
          var cntText = ps.total > 0 ? (Math.max(0, ps.activeIdx) + 1) + '/' + ps.total : '0/0';
          updateViewerFindUi(cntText, ps.error || '');
        }
      }
    }

    function triggerViewerOrCamposSearch() {
      if (isCamposSearchVisible()) {
        if (_viewerFindState.open) closeViewerFindBar(false);
        if (MMF.panels && MMF.panels.focusSearch) MMF.panels.focusSearch();
        return;
      }
      openViewerFindBar();
    }

    function updateViewerFindUi(countText, errText) {
      var bar = document.getElementById('viewer-find-bar');
      var inp = document.getElementById('viewer-find-input');
      var countEl = document.getElementById('viewer-find-count');
      var errEl = document.getElementById('viewer-find-error');
      var caseBtn = document.getElementById('viewer-find-case');
      var regexBtn = document.getElementById('viewer-find-regex');
      var filtBtn = document.getElementById('viewer-find-filter');
      var openBtn = document.getElementById('btn-viewer-find');

      if (bar) bar.hidden = !_viewerFindState.open;
      if (openBtn) openBtn.classList.toggle('is-active', _viewerFindState.open);
      if (inp && inp.value !== _viewerFindState.query) inp.value = _viewerFindState.query;
      if (caseBtn) caseBtn.classList.toggle('is-active', _viewerFindState.caseSensitive);
      if (regexBtn) regexBtn.classList.toggle('is-active', _viewerFindState.useRegex);
      if (filtBtn) {
        filtBtn.hidden = _largeTraceState.active;
        filtBtn.classList.toggle('is-active', _viewerFindState.filterOnly);
      }
      if (countEl && countText !== undefined) countEl.textContent = countText;
      if (errEl && errText !== undefined) {
        errEl.textContent = errText || '';
        errEl.hidden = !errText;
      }
    }

    function openViewerFindBar() {
      if (isCamposSearchVisible()) {
        if (_viewerFindState.open) closeViewerFindBar(false);
        if (_viewerFindState.query && MMF.panels && MMF.panels.applyExternalSearch) {
          MMF.panels.applyExternalSearch({ query: _viewerFindState.query }, true);
        }
        if (MMF.panels && MMF.panels.focusSearch) {
          MMF.panels.focusSearch();
        }
        return;
      }
      var bar = document.getElementById('viewer-find-bar');
      var inp = document.getElementById('viewer-find-input');
      if (!bar || !inp) return;

      var sel = window.getSelection ? window.getSelection() : null;
      var selText = sel ? String(sel.toString() || '').trim() : '';
      var viewerEl = document.getElementById('viewer-content');
      if (
        selText &&
        selText.length <= 80 &&
        selText.indexOf('\n') === -1 &&
        viewerEl &&
        sel.anchorNode &&
        viewerEl.contains(sel.anchorNode)
      ) {
        _viewerFindState.query = selText;
      } else if (!_largeTraceState.active && !_viewerFindState.query && MMF.panels && MMF.panels.getSearchState) {
        var ps = MMF.panels.getSearchState();
        if (ps && ps.query) {
          _viewerFindState.query = ps.query;
          _viewerFindState.caseSensitive = ps.caseSensitive;
          _viewerFindState.useRegex = ps.useRegex;
          _viewerFindState.filterOnly = ps.filterOnly;
        }
      }

      _viewerFindState.open = true;
      updateViewerFindUi('', '');
      inp.focus();
      inp.select();
      if (_viewerFindState.query.trim()) {
        runViewerFind(true);
      }
    }

    function closeViewerFindBar(clearHighlights) {
      _viewerFindState.open = false;
      if (clearHighlights !== false) {
        _viewerFindState.query = '';
        _viewerFindState.filterOnly = false;
        if (_largeTraceState.active) {
          _largeTraceState.searchMatches = [];
          _largeTraceState.searchIdx = -1;
          var viewer = document.getElementById('viewer-content');
          MMF.renderer.highlightLargeTraceSearch(viewer, '', {}, null);
        } else if (MMF.panels && MMF.panels.applyExternalSearch) {
          MMF.panels.applyExternalSearch({ query: '', filterOnly: false }, false);
        }
        updateViewerFindUi('', '');
      } else {
        updateViewerFindUi();
      }
    }

    function ensureLargeTraceLineVisible(lineNum) {
      if (!_largeTraceState.active || !lineNum) return false;
      var endLine = _largeTraceState.startLine + _largeTraceState.chunkCount - 1;
      if (lineNum >= _largeTraceState.startLine && lineNum <= endLine) {
        return false;
      }
      _largeTraceState.startLine = Math.max(1, lineNum - 40);
      _largeTraceState.chunkCount = MMF.largeTrace.CHUNK_LINES;
      renderLargeTraceView(false);
      return true;
    }

    function runViewerFind(jumpFirst) {
      var q = _viewerFindState.query;
      if (_largeTraceState.active) {
        var resLt = MMF.largeTrace.searchLines(_largeTraceState.raw, _largeTraceState.lineStarts, q, {
          caseSensitive: _viewerFindState.caseSensitive,
          useRegex: _viewerFindState.useRegex,
          maxMatches: 500
        });
        _largeTraceState.searchMatches = resLt.matches || [];
        _largeTraceState.searchTruncated = !!resLt.truncated;
        _largeTraceState.searchIdx = _largeTraceState.searchMatches.length > 0 ? 0 : -1;

        var countLt = '';
        if (q.trim()) {
          countLt =
            _largeTraceState.searchMatches.length > 0
              ? '1/' + _largeTraceState.searchMatches.length + (_largeTraceState.searchTruncated ? '+' : '')
              : '0/0';
        }
        updateViewerFindUi(countLt, resLt.error || '');

        var activeLn =
          _largeTraceState.searchIdx >= 0 ? _largeTraceState.searchMatches[_largeTraceState.searchIdx].lineNum : null;
        if (jumpFirst && activeLn) {
          ensureLargeTraceLineVisible(activeLn);
        }
        MMF.renderer.highlightLargeTraceSearch(
          document.getElementById('viewer-content'),
          q,
          { caseSensitive: _viewerFindState.caseSensitive, useRegex: _viewerFindState.useRegex },
          activeLn
        );
        return;
      }

      if (MMF.panels && MMF.panels.applyExternalSearch) {
        var snap = MMF.panels.applyExternalSearch(
          {
            query: q,
            caseSensitive: _viewerFindState.caseSensitive,
            useRegex: _viewerFindState.useRegex,
            filterOnly: _viewerFindState.filterOnly
          },
          jumpFirst
        );
        var cText = q.trim() ? (snap.total > 0 ? (snap.activeIdx + 1) + '/' + snap.total : '0/0') : '';
        updateViewerFindUi(cText, snap.error || '');
      }
    }

    function navigateViewerFind(delta) {
      if (_largeTraceState.active) {
        var list = _largeTraceState.searchMatches || [];
        if (list.length === 0) return;
        _largeTraceState.searchIdx = (_largeTraceState.searchIdx + delta + list.length) % list.length;
        var activeLn = list[_largeTraceState.searchIdx].lineNum;
        updateViewerFindUi(
          (_largeTraceState.searchIdx + 1) + '/' + list.length + (_largeTraceState.searchTruncated ? '+' : ''),
          ''
        );
        ensureLargeTraceLineVisible(activeLn);
        MMF.renderer.highlightLargeTraceSearch(
          document.getElementById('viewer-content'),
          _viewerFindState.query,
          { caseSensitive: _viewerFindState.caseSensitive, useRegex: _viewerFindState.useRegex },
          activeLn
        );
        return;
      }

      if (MMF.panels && MMF.panels.navigateSearch) {
        var snap = MMF.panels.navigateSearch(delta);
        if (_viewerFindState.open) {
          updateViewerFindUi(snap.total > 0 ? (snap.activeIdx + 1) + '/' + snap.total : '0/0', snap.error || '');
        }
      }
    }

    function syncViewerFindFromPanels(snap) {
      if (!snap || _largeTraceState.active) return;
      _viewerFindState.query = snap.query || '';
      _viewerFindState.caseSensitive = !!snap.caseSensitive;
      _viewerFindState.useRegex = !!snap.useRegex;
      _viewerFindState.filterOnly = !!snap.filterOnly;
      if (_viewerFindState.open) {
        var cText = _viewerFindState.query.trim() ? (snap.total > 0 ? (snap.activeIdx + 1) + '/' + snap.total : '0/0') : '';
        updateViewerFindUi(cText, snap.error || '');
      }
    }

    function initKeyboardShortcuts() {
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
          e.preventDefault();
          if (MMF.commands) MMF.commands.togglePalette();
        } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 't' || e.key === 'T')) {
          e.preventDefault();
          addTraceTab();
        } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'n' || e.key === 'N')) {
          e.preventDefault();
          if (MMF.scratchpad && MMF.scratchpad.open) MMF.scratchpad.open();
        } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          var ae = document.activeElement;
          var inField = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable);
          if (inField) return;
          var scModal = document.getElementById('modal-shortcuts');
          var anyOtherOpen = document.querySelector('.mmf-modal.is-open:not(#modal-shortcuts)');
          if (anyOtherOpen) return;
          e.preventDefault();
          if (scModal && scModal.classList.contains('is-open')) {
            if (MMF.commands) MMF.commands.closeShortcuts();
          } else if (MMF.commands) {
            MMF.commands.openShortcuts();
          }
        } else if (e.key === 'F2' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          handleToggleBookmark();
        } else if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          handleJumpBookmark(e.shiftKey ? -1 : 1);
        } else if (e.key === 'F7' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          var diffModalF7 = document.getElementById('modal-diff');
          if (diffModalF7 && diffModalF7.classList.contains('is-open') && _diffCtrl) {
            e.preventDefault();
            _diffCtrl.navigateChange(e.shiftKey ? -1 : 1);
          }
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          if (document.querySelector('.mmf-modal.is-open')) return;
          e.preventDefault();
          processInput(true);
          showToast('Traza formateada');
        } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
          e.preventDefault();
          if (_settingsCtrl) _settingsCtrl.open();
        } else if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
          if (document.querySelector('.mmf-modal.is-open')) return;
          e.preventDefault();
          _prefs.leftCollapsed = !_prefs.leftCollapsed;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
          if (!_prefs.leftCollapsed) {
            var inElB = document.getElementById('trace-input');
            if (inElB) inElB.focus();
          }
        } else if ((e.ctrlKey || e.metaKey) && (e.key === 'h' || e.key === 'H')) {
          if (MMF.scratchpad && MMF.scratchpad.isOpen && MMF.scratchpad.isOpen()) {
            e.preventDefault();
            MMF.scratchpad.focusFind(true);
            return;
          }
        } else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
          e.preventDefault();
          if (MMF.scratchpad && MMF.scratchpad.isOpen && MMF.scratchpad.isOpen()) {
            MMF.scratchpad.focusFind(false);
            return;
          }
          var diffModalEl = document.getElementById('modal-diff');
          if (diffModalEl && diffModalEl.classList.contains('is-open') && _diffCtrl) {
            _diffCtrl.focusSearch();
            return;
          }
          var guideModalEl = document.getElementById('modal-guide');
          if (guideModalEl && guideModalEl.classList.contains('is-open')) {
            var gInp = document.getElementById('guide-search-input');
            if (gInp) {
              gInp.focus();
              gInp.select();
            }
            return;
          }
          triggerViewerOrCamposSearch();
        } else if (e.key === 'Escape') {
          if (document.activeElement && (document.activeElement.classList.contains('history-rename-input') || document.activeElement.classList.contains('trace-tab-rename'))) {
            return;
          }
          var paletteOpen = document.getElementById('modal-command-palette');
          if (paletteOpen && paletteOpen.classList.contains('is-open')) {
            if (MMF.commands) MMF.commands.closePalette();
            return;
          }
          if (MMF.scratchpad && MMF.scratchpad.handleEscape && MMF.scratchpad.handleEscape()) {
            return;
          }
          closeAllDropdowns();
          var ctxMenu = document.getElementById('viewer-context-menu');
          if (ctxMenu) ctxMenu.classList.remove('is-open');
          var modals = document.querySelectorAll('.mmf-modal.is-open');
          if (modals.length > 0) {
            for (var i = 0; i < modals.length; i++) modals[i].classList.remove('is-open');
          } else if (_viewerFindState.open) {
            closeViewerFindBar(true);
          }
        }
      });
    }

    function nextTabId() {
      _tabSeq += 1;
      return 'tab_' + Date.now() + '_' + _tabSeq;
    }

    function getActiveTab() {
      for (var i = 0; i < _tabs.length; i++) {
        if (_tabs[i].id === _activeTabId) return _tabs[i];
      }
      return _tabs[0] || null;
    }

    function persistTabsNow() {
      if (MMF.storage.saveTabs) {
        MMF.storage.saveTabs({ tabs: _tabs, activeId: _activeTabId });
      }
    }

    var persistTabsDebounced = MMF.debounce(persistTabsNow, 250);

    function syncActiveTabContent(debounced) {
      var tab = getActiveTab();
      var inputEl = document.getElementById('trace-input');
      if (!tab || !inputEl) return;
      tab.content = inputEl.value;
      tab.viewFilter = _viewFilter || 'all';
      if (debounced) persistTabsDebounced();
      else persistTabsNow();
    }

    function renderTabsBar() {
      var listEl = document.getElementById('trace-tabs-list');
      if (!listEl) return;
      var canClose = _tabs.length > 1;
      listEl.innerHTML = _tabs
        .map(function (t) {
          var isAct = t.id === _activeTabId;
          var hasData = !!(t.content && t.content.trim());
          var isLocked = !!t.locked;
          var tipSuffix = isLocked
            ? ' (protegida · doble clic renombrar · clic derecho opciones)'
            : ' (doble clic renombrar · clic derecho opciones)';
          return (
            '<div class="trace-tab' + (isAct ? ' is-active' : '') + (hasData ? ' has-data' : '') + (isLocked ? ' is-locked' : '') + '" draggable="true" data-tab-id="' + MMF.escapeHtml(t.id) + '" role="tab" aria-selected="' + (isAct ? 'true' : 'false') + '" title="' + MMF.escapeHtml(t.title + tipSuffix) + '">' +
            (isLocked ? '<span class="trace-tab-lock" aria-label="Pestaña protegida" title="Pestaña protegida">' + MMF.icons.lock + '</span>' : '') +
            '<span class="trace-tab-label">' + MMF.escapeHtml(t.title) + '</span>' +
            (canClose && !isLocked ? '<button type="button" class="trace-tab-close" title="Cerrar pestaña" aria-label="Cerrar pestaña"><svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>' : '') +
            '</div>'
          );
        })
        .join('');

      var addBtn = document.getElementById('btn-tab-add');
      if (addBtn) addBtn.disabled = _tabs.length >= 8;
      updateInputPanelControls();
    }

    function initTraceTabs() {
      var saved = (_prefs && _prefs.restoreTabsOnLoad === false)
        ? null
        : (MMF.storage.loadTabs ? MMF.storage.loadTabs() : null);
      if (saved && saved.tabs && saved.tabs.length > 0) {
        _tabs = saved.tabs;
        _activeTabId = saved.activeId;
        if (!getActiveTab()) _activeTabId = _tabs[0].id;
      } else {
        var firstId = nextTabId();
        _tabs = [{ id: firstId, title: 'Traza 1', content: '', viewFilter: 'all' }];
        _activeTabId = firstId;
        persistTabsNow();
      }

      var listEl = document.getElementById('trace-tabs-list');
      var addBtn = document.getElementById('btn-tab-add');

      if (listEl) {
        listEl.addEventListener('click', function (e) {
          if (e.target.classList && e.target.classList.contains('trace-tab-rename')) return;
          var tabEl = e.target.closest('.trace-tab');
          if (!tabEl) return;
          var id = tabEl.getAttribute('data-tab-id');
          if (e.target.closest('.trace-tab-close')) {
            e.stopPropagation();
            closeTraceTab(id);
            return;
          }
          switchTraceTab(id);
        });

        listEl.addEventListener('dblclick', function (e) {
          var tabEl = e.target.closest('.trace-tab');
          if (!tabEl || e.target.closest('.trace-tab-close')) return;
          var id = tabEl.getAttribute('data-tab-id');
          startTabRename(tabEl, id);
        });

        listEl.addEventListener('mousedown', function (e) {
          if (e.button === 1 && e.target.closest('.trace-tab')) {
            e.preventDefault();
          }
        });

        listEl.addEventListener('auxclick', function (e) {
          if (e.button !== 1) return;
          var tabEl = e.target.closest('.trace-tab');
          if (!tabEl) return;
          e.preventDefault();
          closeTraceTab(tabEl.getAttribute('data-tab-id'));
        });

        listEl.addEventListener('contextmenu', function (e) {
          var tabEl = e.target.closest('.trace-tab');
          if (!tabEl) return;
          e.preventDefault();
          closeAllDropdowns();
          openTabContextMenu(e, tabEl, tabEl.getAttribute('data-tab-id'));
        });

        function clearTabDropIndicators() {
          var els = listEl.querySelectorAll('.is-dragging, .is-drop-before, .is-drop-after');
          for (var i = 0; i < els.length; i++) {
            els[i].classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
          }
        }

        listEl.addEventListener('dragstart', function (e) {
          if (e.target.closest('.trace-tab-rename, .trace-tab-close')) {
            e.preventDefault();
            return;
          }
          var tabEl = e.target.closest('.trace-tab');
          if (!tabEl) return;
          _draggingTabId = tabEl.getAttribute('data-tab-id');
          if (!_draggingTabId) return;
          tabEl.classList.add('is-dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            try { e.dataTransfer.setData('application/x-mmf-tab', _draggingTabId); } catch (err) { /* ignore */ }
          }
        });

        listEl.addEventListener('dragover', function (e) {
          if (!_draggingTabId) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          var targetEl = e.target.closest('.trace-tab');
          var prev = listEl.querySelectorAll('.is-drop-before, .is-drop-after');
          for (var i = 0; i < prev.length; i++) {
            prev[i].classList.remove('is-drop-before', 'is-drop-after');
          }
          if (!targetEl) return;
          var targetId = targetEl.getAttribute('data-tab-id');
          if (!targetId || targetId === _draggingTabId) return;
          var rect = targetEl.getBoundingClientRect();
          var after = e.clientX > rect.left + rect.width / 2;
          targetEl.classList.add(after ? 'is-drop-after' : 'is-drop-before');
        });

        listEl.addEventListener('dragleave', function (e) {
          if (!_draggingTabId) return;
          if (!listEl.contains(e.relatedTarget)) {
            var prev = listEl.querySelectorAll('.is-drop-before, .is-drop-after');
            for (var i = 0; i < prev.length; i++) {
              prev[i].classList.remove('is-drop-before', 'is-drop-after');
            }
          }
        });

        listEl.addEventListener('drop', function (e) {
          if (!_draggingTabId) return;
          e.preventDefault();
          e.stopPropagation();
          var srcId = _draggingTabId;
          var targetEl = e.target.closest('.trace-tab');
          if (targetEl) {
            var targetId = targetEl.getAttribute('data-tab-id');
            if (targetId && targetId !== srcId) {
              var rect = targetEl.getBoundingClientRect();
              var after = e.clientX > rect.left + rect.width / 2;
              reorderTraceTabs(srcId, targetId, after);
            }
          }
          _draggingTabId = null;
          clearTabDropIndicators();
        });

        listEl.addEventListener('dragend', function () {
          _draggingTabId = null;
          clearTabDropIndicators();
        });
      }

      if (addBtn) addBtn.addEventListener('click', addTraceTab);
      renderTabsBar();
    }

    function openTabContextMenu(event, tabEl, tabId) {
      syncActiveTabContent(false);
      var menu = document.getElementById('viewer-context-menu');
      var tab = _tabs.find(function (t) { return t.id === tabId; });
      if (!menu || !tab) return;

      var canAdd = _tabs.length < 8;
      var canCloseOthers = _tabs.some(function (x) { return x.id !== tab.id && !x.locked; });
      var isLocked = !!tab.locked;
      var otherFilled = tab.content && tab.content.trim()
        ? _tabs.filter(function (x) { return x.id !== tab.id && x.content && x.content.trim(); })
        : [];
      var compareHtml = '';
      if (otherFilled.length === 1) {
        compareHtml =
          '<button type="button" class="ctx-menu-item js-tab-ctx-diff-pair" data-other-id="' +
          MMF.escapeHtml(otherFilled[0].id) + '">Comparar con «' +
          MMF.escapeHtml(MMF.truncate(otherFilled[0].title, 22)) + '»</button>';
      } else if (otherFilled.length > 1) {
        compareHtml = '<div class="ctx-menu-label">Comparar con…</div>' +
          otherFilled.slice(0, 5).map(function (ot) {
            return (
              '<button type="button" class="ctx-menu-item js-tab-ctx-diff-pair" data-other-id="' +
              MMF.escapeHtml(ot.id) + '">↔ ' +
              MMF.escapeHtml(MMF.truncate(ot.title, 26)) + '</button>'
            );
          }).join('');
      }
      menu.innerHTML =
        '<button type="button" class="ctx-menu-item js-tab-ctx-lock">' + (isLocked ? 'Desproteger pestaña' : 'Proteger pestaña') + '</button>' +
        '<button type="button" class="ctx-menu-item js-tab-ctx-rename">Renombrar</button>' +
        '<button type="button" class="ctx-menu-item js-tab-ctx-dup"' + (canAdd ? '' : ' disabled') + '>Duplicar</button>' +
        '<div class="ctx-menu-sep"></div>' +
        compareHtml +
        '<button type="button" class="ctx-menu-item js-tab-ctx-diff-a">Enviar a Traza A (Comparador)</button>' +
        '<button type="button" class="ctx-menu-item js-tab-ctx-diff-b">Enviar a Traza B (Comparador)</button>' +
        (_tabs.length > 1
          ? '<div class="ctx-menu-sep"></div>' +
            '<button type="button" class="ctx-menu-item js-tab-ctx-close"' + (isLocked ? ' disabled' : '') + '>Cerrar pestaña</button>' +
            (canCloseOthers ? '<button type="button" class="ctx-menu-item is-danger js-tab-ctx-close-others">Cerrar otras</button>' : '')
          : '');

      var uiScaleTab = MMF.getUiScale ? MMF.getUiScale() : 1;
      var x = Math.min(event.clientX / uiScaleTab, (window.innerWidth / uiScaleTab) - 220);
      var y = Math.min(event.clientY / uiScaleTab, (window.innerHeight / uiScaleTab) - 300);
      menu.style.left = Math.max(6, x) + 'px';
      menu.style.top = Math.max(6, y) + 'px';
      menu.classList.add('is-open');

      menu.onclick = function (ev) {
        var item = ev.target.closest('.ctx-menu-item');
        if (!item || item.disabled) return;
        menu.classList.remove('is-open');
        if (item.classList.contains('js-tab-ctx-lock')) {
          toggleLockTraceTab(tab.id);
        } else if (item.classList.contains('js-tab-ctx-rename')) {
          startTabRename(tabEl, tab.id);
        } else if (item.classList.contains('js-tab-ctx-dup')) {
          duplicateTraceTab(tab.id);
        } else if (item.classList.contains('js-tab-ctx-diff-pair')) {
          syncActiveTabContent(false);
          var otherId = item.getAttribute('data-other-id');
          var otherTab = _tabs.find(function (t) { return t.id === otherId; });
          if (otherTab && _diffCtrl) {
            _diffCtrl.loadPair(tab.content, tab.title, otherTab.content, otherTab.title);
          }
        } else if (item.classList.contains('js-tab-ctx-diff-a')) {
          sendTabToDiff(tab.id, 'a');
        } else if (item.classList.contains('js-tab-ctx-diff-b')) {
          sendTabToDiff(tab.id, 'b');
        } else if (item.classList.contains('js-tab-ctx-close')) {
          closeTraceTab(tab.id);
        } else if (item.classList.contains('js-tab-ctx-close-others')) {
          closeOtherTraceTabs(tab.id);
        }
      };
    }

    function toggleLockTraceTab(tabId) {
      var tab = _tabs.find(function (t) { return t.id === tabId; });
      if (!tab) return;
      tab.locked = !tab.locked;
      renderTabsBar();
      persistTabsNow();
      showToast(tab.locked ? 'Pestaña protegida: "' + tab.title + '"' : 'Pestaña desprotegida: "' + tab.title + '"');
    }

    function makeUniqueTabTitle(titleHint) {
      var raw = String(titleHint || '').trim();
      if (!raw) {
        var num = _tabs.length + 1;
        while (_tabs.some(function (t) { return t.title === 'Traza ' + num; })) num++;
        return 'Traza ' + num;
      }
      var base = raw.slice(0, 40);
      if (!_tabs.some(function (t) { return t.title === base; })) return base;
      var i = 2;
      while (i < 50) {
        var suffix = ' ' + i;
        var candidate = base.slice(0, 40 - suffix.length) + suffix;
        if (!_tabs.some(function (t) { return t.title === candidate; })) return candidate;
        i += 1;
      }
      return base;
    }

    function createTabWithContent(content, titleHint, activate) {
      if (_tabs.length >= 8) return null;
      var id = nextTabId();
      var title = makeUniqueTabTitle(titleHint);
      var newTab = {
        id: id,
        title: title,
        content: content || '',
        viewFilter: 'all',
        locked: false
      };
      _tabs.push(newTab);
      if (activate) {
        switchTraceTab(id);
      } else {
        renderTabsBar();
        persistTabsNow();
      }
      return newTab;
    }

    function collapseLeftSilently() {
      if (!_prefs || _prefs.leftCollapsed) return;
      _prefs.leftCollapsed = true;
      MMF.storage.savePrefs(_prefs);
      applyPanelLayout();
    }

    function applyIncomingTrace(nextText, opts) {
      var inputEl = document.getElementById('trace-input');
      if (!inputEl) return false;
      var options = opts || {};
      var text = typeof nextText === 'string' ? nextText : String(nextText || '');
      var curTab = getActiveTab();
      var prevText = inputEl.value;
      var hasPrev = !!(prevText && prevText.trim());
      var prevTitle = curTab ? curTab.title : 'Traza';
      var prevFormat = _currentTraceAst ? _currentTraceAst.detectedFormat : 'Texto';

      // Protected tab: always route new incoming trace into a new tab
      if (curTab && curTab.locked && hasPrev) {
        if (_tabs.length >= 8) {
          showToast('Pestaña protegida (máximo 8 pestañas abiertas)');
          return false;
        }
        var lockedNew = createTabWithContent(text, options.suggestedTitle, true);
        if (options.saveHist && text.trim() && !_largeTraceState.active) {
          MMF.storage.saveHistoryEntry(text, _currentTraceAst ? _currentTraceAst.detectedFormat : 'Texto', lockedNew.title);
        }
        if (_prefs.autoCollapseOnPaste && options.collapseOnPaste) collapseLeftSilently();
        showToast('Pestaña protegida · Abierta en "' + lockedNew.title + '"');
        return true;
      }

      // Preference "Pegar en pestaña nueva": keep existing tab intact
      if (_prefs.pasteInNewTab && hasPrev && text !== prevText && _tabs.length < 8) {
        var newTab = createTabWithContent(text, options.suggestedTitle, true);
        if (options.saveHist && text.trim() && !_largeTraceState.active) {
          MMF.storage.saveHistoryEntry(text, _currentTraceAst ? _currentTraceAst.detectedFormat : 'Texto', newTab.title);
        }
        if (_prefs.autoCollapseOnPaste && options.collapseOnPaste) collapseLeftSilently();
        showToast('Abierta en nueva pestaña "' + newTab.title + '"');
        return true;
      }

      // Overwriting an occupied tab: auto-backup to history + rescue toast with 2 actions
      if (hasPrev && text !== prevText) {
        if (!_largeTraceState.active) {
          MMF.storage.saveHistoryEntry(prevText, prevFormat, prevTitle);
        }
        inputEl.value = text;
        resetTransientTabState();
        setViewFilter('all', false);
        updateInputStats();
        syncActiveTabContent(true);
        processInput(!!options.saveHist);
        if (_prefs.autoCollapseOnPaste && options.collapseOnPaste) collapseLeftSilently();

        showToast(options.label || 'Traza reemplazada', {
          duration: 6500,
          actions: [
            {
              label: 'Abrir anterior en pestaña',
              onAction: function () {
                var rescued = createTabWithContent(prevText, (prevTitle + ' (ant.)').slice(0, 40), false);
                if (rescued) {
                  showToast('Anterior recuperada en "' + rescued.title + '"');
                } else {
                  showToast('Máximo 8 pestañas (anterior guardada en Historial)');
                }
              }
            },
            {
              label: 'Deshacer',
              secondary: true,
              onAction: function () {
                inputEl.value = prevText;
                resetTransientTabState();
                updateInputStats();
                syncActiveTabContent(true);
                processInput(false);
                inputEl.focus();
              }
            }
          ]
        });
        return true;
      }

      // Empty tab or identical content
      inputEl.value = text;
      resetTransientTabState();
      setViewFilter('all', false);
      updateInputStats();
      syncActiveTabContent(true);
      processInput(!!options.saveHist);
      if (_prefs.autoCollapseOnPaste && options.collapseOnPaste && text.trim()) {
        collapseLeftSilently();
        showToast('Entrada plegada al pegar', {
          actionLabel: 'Abrir input',
          duration: 4500,
          onAction: function () {
            _prefs.leftCollapsed = false;
            MMF.storage.savePrefs(_prefs);
            applyPanelLayout();
          }
        });
      } else if (options.label) {
        showToast(options.label);
      }
      return true;
    }

    function duplicateTraceTab(tabId) {
      if (_tabs.length >= 8) {
        showToast('Máximo 8 pestañas abiertas');
        return;
      }
      syncActiveTabContent(false);
      var src = _tabs.find(function (t) { return t.id === tabId; });
      if (!src) return;
      var baseTitle = (src.title || 'Traza').replace(/\s+\(copia(?:\s+\d+)?\)$/, '');
      var candidate = (baseTitle + ' (copia)').slice(0, 40);
      var n = 2;
      while (_tabs.some(function (t) { return t.title === candidate; })) {
        candidate = (baseTitle + ' (copia ' + n + ')').slice(0, 40);
        n += 1;
      }
      var id = nextTabId();
      _tabs.push({
        id: id,
        title: candidate,
        content: src.content || '',
        viewFilter: src.viewFilter || 'all'
      });
      switchTraceTab(id);
      showToast('Pestaña duplicada: "' + candidate + '"');
    }

    function sendTabToDiff(tabId, side) {
      syncActiveTabContent(false);
      var tab = _tabs.find(function (t) { return t.id === tabId; });
      if (!tab || !_diffCtrl) return;
      if (!tab.content || !tab.content.trim()) {
        showToast('La pestaña está vacía');
        return;
      }
      _diffCtrl.loadSide(side, tab.content, tab.title);
    }

    function saveActiveTabScroll() {
      if (!_activeTabId) return;
      var viewer = document.getElementById('viewer-content');
      var inputEl = document.getElementById('trace-input');
      _tabScrollState[_activeTabId] = {
        viewerTop: viewer ? viewer.scrollTop : 0,
        viewerLeft: viewer ? viewer.scrollLeft : 0,
        inputTop: inputEl ? inputEl.scrollTop : 0
      };
    }

    function resetTransientTabState() {
      if (_inputProcessTimer) {
        clearTimeout(_inputProcessTimer);
        _inputProcessTimer = null;
      }
      closeAllDropdowns();
      var ctxMenu = document.getElementById('viewer-context-menu');
      if (ctxMenu) ctxMenu.classList.remove('is-open');

      _viewerFindState = {
        open: false,
        query: '',
        caseSensitive: false,
        useRegex: false,
        filterOnly: false
      };
      updateViewerFindUi('', '');

      _largeTraceState.forcedFull = false;
      _largeTraceState.forcedRawRef = null;
      _largeTraceState.searchMatches = [];
      _largeTraceState.searchIdx = -1;
      _largeTraceState.searchTruncated = false;

      _charSuggestionExpanded = false;
      clearSelectionOccurrences();

      if (MMF.panels && MMF.panels.resetTransientState) {
        MMF.panels.resetTransientState();
      }
      MMF.renderer.resetState();
    }

    function activateTraceTab(targetTab) {
      if (!targetTab) return;
      _activeTabId = targetTab.id;

      var inputEl = document.getElementById('trace-input');
      if (inputEl) inputEl.value = targetTab.content || '';
      resetTransientTabState();
      setViewFilter(targetTab.viewFilter || 'all', false);
      updateInputStats();
      processInput(false);

      var savedScroll = _tabScrollState[targetTab.id] || { viewerTop: 0, viewerLeft: 0, inputTop: 0 };
      var viewer = document.getElementById('viewer-content');
      var gutter = document.getElementById('input-gutter');
      if (viewer) {
        viewer.scrollTop = savedScroll.viewerTop;
        viewer.scrollLeft = savedScroll.viewerLeft;
      }
      if (inputEl) inputEl.scrollTop = savedScroll.inputTop;
      if (gutter) gutter.scrollTop = savedScroll.inputTop;

      var fieldsWrap = document.querySelector('#pane-fields .fields-table-wrap');
      if (fieldsWrap) fieldsWrap.scrollTop = 0;
      var extPane = document.getElementById('pane-extractor');
      if (extPane) extPane.scrollTop = 0;
    }

    function closeOtherTraceTabs(keepTabId) {
      syncActiveTabContent(false);
      var keep = _tabs.find(function (t) { return t.id === keepTabId; });
      if (!keep || _tabs.length <= 1) return;
      var nextTabs = [];
      var closedCount = 0;
      var keptLockedCount = 0;
      for (var i = 0; i < _tabs.length; i++) {
        var t = _tabs[i];
        if (t.id === keepTabId || t.locked) {
          nextTabs.push(t);
          if (t.id !== keepTabId && t.locked) keptLockedCount += 1;
        } else {
          delete _tabScrollState[t.id];
        delete _tabFixedWidthSpecs[t.id];
          closedCount += 1;
        }
      }
      if (closedCount === 0) {
        showToast('No hay otras pestañas desprotegidas para cerrar');
        return;
      }
      var wasDifferent = keep.id !== _activeTabId;
      _tabs = nextTabs;
      if (wasDifferent) {
        activateTraceTab(keep);
      } else {
        _activeTabId = keep.id;
      }
      renderTabsBar();
      persistTabsNow();
      showToast(keptLockedCount > 0 ? 'Cerradas las pestañas no protegidas' : 'Otras pestañas cerradas');
    }

    function reorderTraceTabs(sourceId, targetId, insertAfter) {
      if (!sourceId || !targetId || sourceId === targetId) return;
      var fromIdx = _tabs.findIndex(function (t) { return t.id === sourceId; });
      var toIdx = _tabs.findIndex(function (t) { return t.id === targetId; });
      if (fromIdx === -1 || toIdx === -1) return;
      var moved = _tabs.splice(fromIdx, 1)[0];
      var adjTo = _tabs.findIndex(function (t) { return t.id === targetId; });
      var insertIdx = insertAfter ? adjTo + 1 : adjTo;
      _tabs.splice(insertIdx, 0, moved);
      persistTabsNow();
      renderTabsBar();
    }

    function startTabRename(tabEl, tabId) {
      var tab = _tabs.find(function (t) { return t.id === tabId; });
      var labelSpan = tabEl.querySelector('.trace-tab-label');
      if (!tab || !labelSpan) return;

      tabEl.removeAttribute('draggable');
      var inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'trace-tab-rename';
      inp.value = tab.title;
      inp.maxLength = 40;
      labelSpan.replaceWith(inp);
      inp.focus();
      inp.select();

      var done = false;
      function commit(save) {
        if (done) return;
        done = true;
        if (save) {
          var nextTitle = inp.value.trim();
          if (nextTitle) {
            tab.title = nextTitle;
            if (tab.content && tab.content.trim()) {
              var entries = MMF.storage.getHistory();
              var match = entries.find(function (x) { return x.content === tab.content; });
              if (match) MMF.storage.renameHistoryEntry(match.id, nextTitle);
            }
          }
          persistTabsNow();
        }
        renderTabsBar();
      }
      inp.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
      });
      inp.addEventListener('blur', function () { commit(true); });
    }

    function addTraceTab() {
      if (_tabs.length >= 8) {
        showToast('Máximo 8 pestañas abiertas');
        return;
      }
      syncActiveTabContent(false);
      var num = _tabs.length + 1;
      while (_tabs.some(function (t) { return t.title === 'Traza ' + num; })) num++;
      var id = nextTabId();
      _tabs.push({ id: id, title: 'Traza ' + num, content: '', viewFilter: 'all' });
      switchTraceTab(id);
      var inp = document.getElementById('trace-input');
      if (inp) inp.focus();
    }

    function switchTraceTab(tabId) {
      if (!tabId || tabId === _activeTabId) return;
      var target = _tabs.find(function (t) { return t.id === tabId; });
      if (!target) return;
      saveActiveTabScroll();
      syncActiveTabContent(false);
      _prevActiveTabId = _activeTabId;
      activateTraceTab(target);
      renderTabsBar();
      persistTabsNow();
    }

    function closeTraceTab(tabId) {
      if (_tabs.length <= 1) return;
      var idx = _tabs.findIndex(function (t) { return t.id === tabId; });
      if (idx === -1) return;
      if (_tabs[idx].locked) {
        showToast('Pestaña protegida: desprotégela con clic derecho para cerrar');
        return;
      }
      delete _tabScrollState[tabId];
    delete _tabFixedWidthSpecs[tabId];
      var wasActive = tabId === _activeTabId;
      _tabs.splice(idx, 1);
      if (wasActive) {
        var nextIdx = idx > 0 ? idx - 1 : 0;
        activateTraceTab(_tabs[nextIdx]);
      }
      renderTabsBar();
      persistTabsNow();
    }

    function compareOpenTabs() {
      syncActiveTabContent(false);
      var filled = _tabs.filter(function (t) { return t.content && t.content.trim(); });
      if (filled.length < 2 || !_diffCtrl) {
        showToast('Se necesitan al menos 2 pestañas con contenido');
        return;
      }
      var cur = getActiveTab();
      var tabB = cur && cur.content && cur.content.trim() ? cur : filled[filled.length - 1];
      var tabA = filled.find(function (t) { return t.id === _prevActiveTabId && t.id !== tabB.id; }) ||
        filled.find(function (t) { return t.id !== tabB.id; });
      _diffCtrl.loadPair(tabA.content, tabA.title, tabB.content, tabB.title);
    }

    function copyAnonymizedOutput() {
      closeAllDropdowns();
      if (_largeTraceState.active) {
        if (!_largeTraceState.raw) return;
        var maskedLt = MMF.formatter.anonymizeText ? MMF.formatter.anonymizeText(_largeTraceState.raw, _prefs.anonymizeCustomFields) : _largeTraceState.raw;
        MMF.copyToClipboard(maskedLt).then(function () {
          showToast('Salida anonimizada copiada');
        });
        return;
      }
      if (!_currentTraceAst || _currentTraceAst.segments.length === 0) {
        showToast('No hay traza que copiar');
        return;
      }
      var txt = MMF.formatter.formatTrace(_currentTraceAst, {
        indent: _prefs.indent,
        expandEmbedded: true,
        expandBase64: false
      });
      var masked = MMF.formatter.anonymizeText ? MMF.formatter.anonymizeText(txt, _prefs.anonymizeCustomFields) : txt;
      MMF.copyToClipboard(masked).then(function () {
        showToast('Salida anonimizada copiada');
      });
    }

    function applyUiScaleCmd(nextVal) {
      _prefs.uiScale = Math.max(80, Math.min(130, nextVal));
      MMF.storage.savePrefs(_prefs);
      applyAppearancePrefs();
      if (_settingsCtrl) _settingsCtrl.syncUi();
      showToast('Interfaz: ' + _prefs.uiScale + '%');
    }

    function buildCommandList() {
      var cmds = [
        { category: 'Pestañas', title: 'Nueva pestaña de traza', shortcut: 'Alt+T', keywords: 'tab nueva abrir', run: addTraceTab },
        { category: 'Pestañas', title: 'Proteger / desproteger pestaña activa', keywords: 'bloquear lock proteger fijar tab', run: function () { var t = getActiveTab(); if (t) toggleLockTraceTab(t.id); } },
        { category: 'Pestañas', title: 'Comparar pestañas abiertas (Diff)', keywords: 'diff comparar tabs', run: compareOpenTabs },
        { category: 'Visor', title: 'Buscar en el visor / Campos', shortcut: 'Ctrl+F', keywords: 'find search buscar visor flotante', run: triggerViewerOrCamposSearch },
        { category: 'Visor', title: 'Expandir todo', keywords: 'abrir nodos arbol', run: function () { MMF.renderer.expandAll(); } },
        { category: 'Visor', title: 'Colapsar todo', keywords: 'cerrar plegar arbol', run: function () { MMF.renderer.collapseAll(); } },
        { category: 'Visor', title: 'Colapsar hasta nivel 1', keywords: 'nivel 1', run: function () { MMF.renderer.collapseToLevel(1); } },
        { category: 'Visor', title: 'Colapsar hasta nivel 2', keywords: 'nivel 2', run: function () { MMF.renderer.collapseToLevel(2); } },
        { category: 'Visor', title: 'Ocultar / mostrar atributos XML (Sin @)', keywords: 'xml attrs atributos ocultar', run: function () { var b = document.getElementById('btn-hide-xml-attrs'); if (b) b.click(); } },
        { category: 'Visor', title: 'Alternar ajuste de línea (Wrap)', keywords: 'word wrap', run: function () { var b = document.getElementById('btn-word-wrap'); if (b) b.click(); } },
        { category: 'Visor', title: 'Filtrar: Todo / XML / JSON / HTTP', keywords: 'todo filtro', run: function () { setViewFilter('all', true); } },
        { category: 'Visor', title: 'Filtrar solo XML', keywords: 'xml', run: function () { setViewFilter('xml', true); } },
        { category: 'Visor', title: 'Filtrar solo JSON', keywords: 'json', run: function () { setViewFilter('json', true); } },
        { category: 'Copiar', title: 'Copiar salida formateada', keywords: 'clipboard portapapeles', run: function () { var b = document.getElementById('btn-copy-formatted'); if (b) b.click(); } },
        { category: 'Copiar', title: 'Copiar salida anonimizada (ocultar secretos)', keywords: 'mask password token jwt email iban', run: copyAnonymizedOutput },
        { category: 'Copiar', title: 'Copiar salida minificada', keywords: 'compacto min', run: function () { var b = document.getElementById('btn-copy-minified'); if (b) b.click(); } },
        { category: 'Entrada', title: 'Desescapar texto de entrada (\\n, \\t, \\")', keywords: 'unescape limpiar json java', run: function () { var b = document.querySelector('.js-input-transform[data-transform="unescape"]'); if (b) b.click(); } },
        { category: 'Entrada', title: 'Quitar prefijos de log en entrada', keywords: 'log prefijo limpiar input', run: function () { var b = document.querySelector('.js-input-transform[data-transform="strip-log"]'); if (b) b.click(); } },
        { category: 'Entrada', title: 'Corregir posibles caracteres incorrectos', keywords: 'caracteres comillas nbsp bom mojibake reparar limpiar', run: function () { var b = document.querySelector('.js-input-transform[data-transform="fix-chars"]'); if (b) b.click(); } },
        { category: 'Entrada', title: 'Interpretar entrada como ancho fijo (Fixed-Width)…', keywords: 'csv ancho fijo fixed width cobol mainframe columnas', run: function () { var b = document.querySelector('.js-input-transform[data-transform="fixed-width"]'); if (b) b.click(); } },
        { category: 'Entrada', title: 'Formatear texto dentro del input', keywords: 'formatear input sustituir', run: function () { var b = document.querySelector('.js-input-transform[data-transform="format-in-place"]'); if (b) b.click(); } },
        { category: 'Entrada', title: 'Alternar Wrap en el panel de entrada', keywords: 'wrap lineas input', run: function () { var b = document.getElementById('btn-input-wrap'); if (b) b.click(); } },
        { category: 'Análisis', title: 'Buscar en Campos', keywords: 'search filtrar', run: function () { if (_prefs.rightCollapsed) { _prefs.rightCollapsed = false; applyPanelLayout(); } MMF.panels.focusSearch(); } },
        { category: 'Análisis', title: 'Limpiar campos fijados (Watch)', keywords: 'chincheta pin favoritos watch', run: function () { if (MMF.storage && MMF.storage.clearWatchedFields) MMF.storage.clearWatchedFields(); if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields(); showToast('Campos fijados limpiados'); } },
        { category: 'Herramientas', title: 'Abrir Editor de texto técnico', shortcut: 'Alt+N', keywords: 'editor bloc notas scratchpad notepad ultraedit lineas regex sql in', run: function () { if (MMF.scratchpad && MMF.scratchpad.open) MMF.scratchpad.open(); } },
        { category: 'Herramientas', title: 'Abrir Comparador (Diff)', keywords: 'diff comparar', run: function () { var b = document.getElementById('btn-diff'); if (b) b.click(); } },
        { category: 'Herramientas', title: 'Abrir Historial local', keywords: 'history guardados', run: function () { var b = document.getElementById('btn-history'); if (b) b.click(); } },
        { category: 'Interfaz', title: 'Configuración general', shortcut: 'Ctrl+,', keywords: 'opciones ajustes preferencias settings apariencia acento fuente', run: function () { if (_settingsCtrl) _settingsCtrl.open(); } },
        { category: 'Interfaz', title: 'Cambiar tema Oscuro / Claro', keywords: 'theme dark light', run: toggleThemeQuick },
        { category: 'Interfaz', title: 'Aumentar tamaño de interfaz (+5%)', keywords: 'zoom escala ui grande aumentar', run: function () { applyUiScaleCmd((parseInt(_prefs.uiScale, 10) || 100) + 5); } },
        { category: 'Interfaz', title: 'Disminuir tamaño de interfaz (-5%)', keywords: 'zoom escala ui pequeño reducir', run: function () { applyUiScaleCmd((parseInt(_prefs.uiScale, 10) || 100) - 5); } },
        { category: 'Interfaz', title: 'Restablecer tamaño de interfaz (100%)', keywords: 'zoom escala ui reset normal 100', run: function () { applyUiScaleCmd(100); } },
        { category: 'Interfaz', title: 'Mostrar/ocultar panel de entrada', shortcut: 'Ctrl+B', keywords: 'panel izquierdo', run: function () { var b = document.getElementById('btn-toggle-left'); if (b) b.click(); } },
        { category: 'Interfaz', title: 'Mostrar/ocultar panel de análisis', keywords: 'panel derecho', run: function () { var b = document.getElementById('btn-toggle-right'); if (b) b.click(); } },
        { category: 'Ayuda', title: 'Guía de funcionalidades y cómo se usan', keywords: 'guia ayuda manual funcionalidades formatos uso', run: function () { if (MMF.commands) MMF.commands.openGuide(); } },
        { category: 'Ayuda', title: 'Ver guía de atajos de teclado', shortcut: '?', keywords: 'shortcuts teclas ayuda', run: function () { if (MMF.commands) MMF.commands.openShortcuts(); } }
      ];

      var indents = [
        { val: '2', label: 'Sangría: 2 espacios' },
        { val: '3', label: 'Sangría: 3 espacios' },
        { val: '4', label: 'Sangría: 4 espacios' },
        { val: 'tab', label: 'Sangría: Tabs' },
        { val: '0', label: 'Sangría: Sin sangría' }
      ];
      indents.forEach(function (item) {
        cmds.push({
          category: 'Sangría',
          title: item.label,
          keywords: 'indent espacios tab',
          run: function () {
            var sel = document.getElementById('indent-select');
            if (sel) {
              sel.value = item.val;
              if (MMF.syncCustomSelect) MMF.syncCustomSelect(sel);
              sel.dispatchEvent(new Event('change'));
            }
          }
        });
      });

      var syntaxes = [
        { val: 'default', label: 'Default' },
        { val: 'studio', label: 'Estudio' },
        { val: 'neon', label: 'Neón' },
        { val: 'nocturno', label: 'Nocturno' },
        { val: 'clasico', label: 'Clásico' },
        { val: 'pizarra', label: 'Pizarra' },
        { val: 'artico', label: 'Ártico' },
        { val: 'solar', label: 'Solar' },
        { val: 'tierra', label: 'Tierra' },
        { val: 'contraste', label: 'Alto contraste' }
      ];
      syntaxes.forEach(function (syn) {
        cmds.push({
          category: 'Sintaxis',
          title: 'Esquema de color: ' + syn.label,
          keywords: 'color tema esquema ' + syn.val,
          run: function () {
            applySyntaxTheme(syn.val);
            MMF.storage.savePrefs(_prefs);
            showToast('Sintaxis: ' + syn.label);
          }
        });
      });

      if (MMF.scratchpad && MMF.scratchpad.isOpen && MMF.scratchpad.isOpen() && MMF.scratchpad.getCommands) {
        cmds = MMF.scratchpad.getCommands().concat(cmds);
      }
      return cmds;
    }

    function indentToSelectValue(ind) {
      if (ind === '\t') return 'tab';
      if (ind === '') return '0';
      if (ind === '   ') return '3';
      if (ind === '    ') return '4';
      return '2';
    }

    function selectValueToIndent(val) {
      if (val === 'tab') return '\t';
      if (val === '0') return '';
      if (val === '3') return '   ';
      if (val === '4') return '    ';
      return '  ';
    }

    function showToast(msg, actionOpts) {
      var toast = document.getElementById('mmf-toast');
      if (!toast) return;
      toast.innerHTML = '';
      var span = document.createElement('span');
      span.textContent = msg;
      toast.appendChild(span);

      var duration = 2400;
      var actions = [];
      if (actionOpts && Array.isArray(actionOpts.actions) && actionOpts.actions.length > 0) {
        actions = actionOpts.actions;
        duration = actionOpts.duration || 6500;
      } else if (actionOpts && actionOpts.actionLabel && typeof actionOpts.onAction === 'function') {
        actions = [{ label: actionOpts.actionLabel, onAction: actionOpts.onAction }];
        duration = actionOpts.duration || 4500;
      }

      for (var i = 0; i < actions.length; i++) {
        (function (act) {
          if (!act || !act.label || typeof act.onAction !== 'function') return;
          var actBtn = document.createElement('button');
          actBtn.type = 'button';
          actBtn.className = 'toast-action-btn' + (act.secondary ? ' is-secondary' : '');
          actBtn.textContent = act.label;
          actBtn.addEventListener('click', function () {
            toast.classList.remove('is-visible');
            if (_toastTimer) clearTimeout(_toastTimer);
            act.onAction();
          });
          toast.appendChild(actBtn);
        })(actions[i]);
      }

      toast.classList.add('is-visible');
      if (_toastTimer) clearTimeout(_toastTimer);
      _toastTimer = setTimeout(function () {
        toast.classList.remove('is-visible');
      }, duration);
    }

    return { init: init };
  })();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      MMF.app.init();
    });
  } else {
    MMF.app.init();
  }
})(window);
