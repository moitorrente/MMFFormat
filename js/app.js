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
    var _tabAnalysisCache = {};
    var _rightPanelDirty = false;
    var _rightPanelPendingLargeNotice = null;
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
      if (MMF.setBusinessAlertConfig) {
        MMF.setBusinessAlertConfig({
          enabled: _prefs.bizAlertsEnabled !== false,
          customRules: _prefs.bizAlertCustomRules || ''
        });
      }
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
        },
        onExpandViewer: function () {
          var prevLeft = !!_prefs.leftCollapsed;
          var prevRight = !!_prefs.rightCollapsed;
          _prefs.leftCollapsed = true;
          _prefs.rightCollapsed = true;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
          showToast('Visor central expandido', {
            actionLabel: 'Restaurar paneles',
            duration: 5000,
            onAction: function () {
              _prefs.leftCollapsed = prevLeft;
              _prefs.rightCollapsed = prevRight;
              MMF.storage.savePrefs(_prefs);
              applyPanelLayout();
            }
          });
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

      if (window.ResizeObserver && inputEl) {
        new window.ResizeObserver(function () {
          if (_prefs && _prefs.inputWrap && inputEl.clientWidth !== _inputWrapGutterW) {
            updateInputGutter(MMF.countLines(inputEl.value));
          }
        }).observe(inputEl);
      }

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
          if (_inputProcessTimer) {
            clearTimeout(_inputProcessTimer);
            _inputProcessTimer = null;
          }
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
        delete _tabAnalysisCache[_activeTabId];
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
          _userForcedLeftMedium = false;
          _prefs.leftCollapsed = true;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
        });
      }

      var expandLeftBtn = document.getElementById('btn-expand-left');
      if (expandLeftBtn) {
        expandLeftBtn.addEventListener('click', function () {
          _userForcedLeftMedium = true;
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
            var fwBar = document.getElementById('input-fw-bar');
            var fwInp = document.getElementById('input-fw-spec');
            var curFw = _tabFixedWidthSpecs[_activeTabId] || '';
            if (fwBar && fwInp) {
              fwBar.hidden = false;
              fwInp.value = curFw === 'auto' ? '' : curFw;
              fwInp.focus();
              fwInp.select();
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

      // Inline fixed-width bar (replaces window.prompt)
      var fwBarEl = document.getElementById('input-fw-bar');
      var fwInpEl = document.getElementById('input-fw-spec');
      var fwApplyBtn = document.getElementById('btn-input-fw-apply');
      var fwAutoBtn = document.getElementById('btn-input-fw-auto');
      var fwCloseBtn = document.getElementById('btn-input-fw-close');
      function applyFwSpec(specStr) {
        var cleanSpec = String(specStr || '').trim();
        _tabFixedWidthSpecs[_activeTabId] = cleanSpec || 'auto';
        delete _tabAnalysisCache[_activeTabId];
        if (fwBarEl) fwBarEl.hidden = true;
        processInput(false);
        showToast(cleanSpec ? 'Ancho fijo aplicado (' + cleanSpec + ')' : 'Ancho fijo detectado automáticamente');
      }
      if (fwApplyBtn && fwInpEl) {
        fwApplyBtn.addEventListener('click', function () { applyFwSpec(fwInpEl.value); });
      }
      if (fwAutoBtn) {
        fwAutoBtn.addEventListener('click', function () { applyFwSpec(''); });
      }
      if (fwCloseBtn && fwBarEl) {
        fwCloseBtn.addEventListener('click', function () { fwBarEl.hidden = true; });
      }
      if (fwInpEl) {
        fwInpEl.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); applyFwSpec(fwInpEl.value); }
          else if (e.key === 'Escape' && fwBarEl) { e.preventDefault(); fwBarEl.hidden = true; }
        });
      }
      if (fwBarEl) {
        fwBarEl.addEventListener('click', function (e) {
          var presetBtn = e.target.closest('.js-fw-preset');
          if (presetBtn && fwInpEl) {
            fwInpEl.value = presetBtn.getAttribute('data-spec') || '';
            applyFwSpec(fwInpEl.value);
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
        var btn = document.getElementById('btn-copy-formatted');
        if (_largeTraceState.active) {
          if (!_largeTraceState.raw) return;
          MMF.copyToClipboard(_largeTraceState.raw).then(function () {
            if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(btn);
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
        if (MMF.flashCopyFeedback) MMF.flashCopyFeedback(btn);
        MMF.copyWithFeedback(txt, 'Texto formateado copiado', showToast);
      }

      document.getElementById('btn-copy-formatted').addEventListener('click', copyFormattedOutput);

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
        MMF.copyWithFeedback(txt, 'Salida minificada copiada', showToast);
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
        var wasHidden = _effectiveLeftCollapsed;
        _prefs.leftCollapsed = !wasHidden;
        _userForcedLeftMedium = wasHidden;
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

      // Viewer display controls (Hide XML attrs, Word Wrap, Font size, Vista popover)
      wireDropdown('btn-viewer-view', 'viewer-view-menu');
      var viewChkLn = document.getElementById('view-chk-ln');
      var viewChkGuides = document.getElementById('view-chk-guides');
      var viewOpenSettingsBtn = document.getElementById('btn-view-open-settings');
      var viewIndentSeg = document.getElementById('viewer-indent-seg');
      if (viewIndentSeg) {
        viewIndentSeg.addEventListener('click', function (e) {
          var b = e.target.closest('.viewer-seg-btn');
          if (!b) return;
          var val = b.getAttribute('data-indent');
          var sel = document.getElementById('indent-select');
          if (sel) {
            sel.value = val;
            sel.dispatchEvent(new Event('change'));
          }
          var segBtns = viewIndentSeg.querySelectorAll('.viewer-seg-btn');
          for (var i = 0; i < segBtns.length; i++) {
            segBtns[i].classList.toggle('is-active', segBtns[i] === b);
          }
        });
      }
      if (viewChkLn) {
        viewChkLn.addEventListener('change', function () {
          _prefs.showLineNumbers = !!viewChkLn.checked;
          MMF.storage.savePrefs(_prefs);
          applyAppearancePrefs();
        });
      }
      if (viewChkGuides) {
        viewChkGuides.addEventListener('change', function () {
          _prefs.showScopeGuides = !!viewChkGuides.checked;
          MMF.storage.savePrefs(_prefs);
          applyAppearancePrefs();
        });
      }
      if (viewOpenSettingsBtn) {
        viewOpenSettingsBtn.addEventListener('click', function () {
          closeAllDropdowns();
          if (_settingsCtrl && _settingsCtrl.open) _settingsCtrl.open('appearance');
        });
      }
      var hideAttrsBtn = document.getElementById('btn-hide-xml-attrs');
      var wrapBtn = document.getElementById('btn-word-wrap');
      var fontDecBtn = document.getElementById('btn-font-dec');
      var fontIncBtn = document.getElementById('btn-font-inc');
      if (hideAttrsBtn) {
        hideAttrsBtn.addEventListener('click', function () {
          _prefs.hideXmlAttrs = !_prefs.hideXmlAttrs;
          MMF.storage.savePrefs(_prefs);
          applyViewerDisplayPrefs();
          showToast(_prefs.hideXmlAttrs ? 'Atributos XML ocultos' : 'Atributos XML visibles');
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

      var clearFilterBtn = document.getElementById('btn-viewer-clear-filter');
      if (clearFilterBtn) {
        clearFilterBtn.addEventListener('click', function () {
          setViewFilter('all', true);
        });
      }

      var _focusPrevPanels = null;
      var focusBtn = document.getElementById('btn-focus-mode');
      if (focusBtn) {
        focusBtn.addEventListener('click', function () {
          var isFocused = !!(_prefs.leftCollapsed && _prefs.rightCollapsed);
          if (isFocused) {
            _prefs.leftCollapsed = _focusPrevPanels ? !!_focusPrevPanels.left : false;
            _prefs.rightCollapsed = _focusPrevPanels ? !!_focusPrevPanels.right : false;
            _focusPrevPanels = null;
          } else {
            _focusPrevPanels = { left: !!_prefs.leftCollapsed, right: !!_prefs.rightCollapsed };
            _prefs.leftCollapsed = true;
            _prefs.rightCollapsed = true;
          }
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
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
          comparePairInDiff: function (textA, titleA, textB, titleB) {
            if (_diffCtrl && _diffCtrl.loadPair) _diffCtrl.loadPair(textA, titleA, textB, titleB);
          },
          getIndent: function () {
            return typeof _prefs.indent === 'string' ? _prefs.indent : '  ';
          },
          onToast: showToast
        });
        var spBtn = document.getElementById('btn-scratchpad');
        if (spBtn) spBtn.addEventListener('click', function () { MMF.scratchpad.open(); });
        var spStatusBtn = document.getElementById('btn-status-editor');
        if (spStatusBtn) spStatusBtn.addEventListener('click', function () { MMF.scratchpad.open(); });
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
      if ((!activeTab || !activeTab.content || !activeTab.content.trim()) && !_prefs.leftCollapsed && inputEl) {
        try { inputEl.focus(); } catch (e) { /* ignore */ }
      }
      if (activeTab && activeTab.truncated) {
        var origInfo = activeTab.originalLength ? ' (original: ' + MMF.formatBytes(activeTab.originalLength) + ')' : '';
        showToast('Pestaña restaurada incompleta: se recortó a 120.000 caracteres al guardar' + origInfo + '.', { type: 'warn', duration: 5200 });
      }

      // Flush any pending debounced tab save before leaving/reloading the page
      var flushBeforeLeave = function () {
        if (_tabsDirty) {
          syncActiveTabContent(false);
        }
      };
      window.addEventListener('pagehide', flushBeforeLeave);
      window.addEventListener('beforeunload', flushBeforeLeave);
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
        var ctxMenu = document.getElementById('viewer-context-menu');
        if (ctxMenu && ctxMenu.classList.contains('is-open') && !e.target.closest('#viewer-context-menu')) {
          ctxMenu.classList.remove('is-open');
        }
      });

      // Bind focus trap on all modals for keyboard accessibility
      if (MMF.bindModalFocusTrap) {
        var modalIds = [
          'modal-settings',
          'modal-diff',
          'modal-history',
          'modal-scratchpad',
          'modal-command-palette',
          'modal-shortcuts',
          'modal-guide',
          'modal-table'
        ];
        for (var mi = 0; mi < modalIds.length; mi++) {
          var mEl = document.getElementById(modalIds[mi]);
          if (mEl) MMF.bindModalFocusTrap(mEl);
        }
      }
    }

    function clampDropdownToBounds(menu) {
      if (!menu) return;
      menu.style.left = '';
      menu.style.right = '';
      var clipEl = menu.closest('.pane') || menu.closest('.mmf-modal-card');
      var vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      var clipLeft = 8;
      var clipRight = vw - 8;
      if (clipEl) {
        var cr = clipEl.getBoundingClientRect();
        clipLeft = Math.max(clipLeft, cr.left + 6);
        clipRight = Math.min(clipRight, cr.right - 6);
      }
      var mr = menu.getBoundingClientRect();
      var isRightAligned = menu.classList.contains('dropdown-menu-right');
      if (mr.left < clipLeft) {
        var shiftRight = Math.ceil(clipLeft - mr.left);
        if (isRightAligned) {
          menu.style.right = (-shiftRight) + 'px';
        } else {
          menu.style.left = shiftRight + 'px';
        }
        mr = menu.getBoundingClientRect();
      }
      if (mr.right > clipRight) {
        var shiftLeft = Math.ceil(mr.right - clipRight);
        if (isRightAligned) {
          var curRight = parseFloat(menu.style.right) || 0;
          menu.style.right = (curRight + shiftLeft) + 'px';
        } else {
          var curLeft = parseFloat(menu.style.left) || 0;
          menu.style.left = (curLeft - shiftLeft) + 'px';
        }
      }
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
          clampDropdownToBounds(menu);
        }
      });
    }

    function closeAllDropdowns() {
      var menus = document.querySelectorAll('.dropdown-menu.is-open');
      for (var i = 0; i < menus.length; i++) {
        menus[i].classList.remove('is-open');
        menus[i].style.left = '';
        menus[i].style.right = '';
      }
      var triggers = document.querySelectorAll('.dropdown-wrap [aria-expanded="true"]');
      for (var j = 0; j < triggers.length; j++) triggers[j].setAttribute('aria-expanded', 'false');
    }

    function processInput(saveToHistory) {
      var inputEl = document.getElementById('trace-input');
      var raw = inputEl.value;

      var rawChanged = raw !== _lastRawInput;
      if (rawChanged) {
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
        var ltTab = getActiveTab();
        if (ltTab) {
          ltTab.errorState = '';
          ltTab.errorCount = 0;
        }
        renderLargeTraceView();
        if (_prefs.rightCollapsed) {
          _rightPanelDirty = true;
          _rightPanelPendingLargeNotice = ltCheck;
        } else {
          _rightPanelDirty = false;
          _rightPanelPendingLargeNotice = null;
          MMF.panels.renderLargeTraceNotice(ltCheck, forceFullLargeTrace);
        }
        updateCharSuggestionBanner('');
        updateContextualControls();
        updateBreadcrumb(null);
        updateStatusBar();
        renderTabsBar();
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

      var fwSpec = _tabFixedWidthSpecs[_activeTabId];
      var fwSpecKey = fwSpec ? JSON.stringify(fwSpec) : '';
      var cacheHit = _tabAnalysisCache[_activeTabId];
      if (cacheHit && cacheHit.raw === raw && cacheHit.fixedSpecKey === fwSpecKey) {
        _currentTraceAst = cacheHit.ast;
        _currentAnalysis = cacheHit.analysis;
      } else {
        var parseOpts = fwSpec ? { fixedWidths: fwSpec } : undefined;
        _currentTraceAst = MMF.parseTrace(raw, parseOpts);
        _currentAnalysis = MMF.analyzer.analyze(_currentTraceAst);
        if (_activeTabId) {
          _tabAnalysisCache[_activeTabId] = {
            raw: raw,
            fixedSpecKey: fwSpecKey,
            ast: _currentTraceAst,
            analysis: _currentAnalysis
          };
        }
      }

      updateActiveTabErrorState();

      syncActiveFilterWithAnalysis();
      reRenderViewer();
      var nodeCount = (_currentTraceAst && _currentTraceAst.stats && _currentTraceAst.stats.nodeCount) || 0;
      if (rawChanged && (_prefs.initialFoldDepth === '2' || _prefs.initialFoldDepth === '3') && MMF.renderer.collapseToLevel) {
        MMF.renderer.collapseToLevel(parseInt(_prefs.initialFoldDepth, 10));
      } else if (rawChanged && nodeCount > 8000 && MMF.renderer.collapseToLevel) {
        MMF.renderer.collapseToLevel(2);
        showToast('Traza densa (' + nodeCount + ' nodos): auto-plegada al nivel 2 para mayor fluidez.', {
          actionLabel: 'Expandir todo',
          duration: 5000,
          onAction: function () { MMF.renderer.expandAll(); }
        });
      }
      _rightPanelPendingLargeNotice = null;
      if (_prefs.rightCollapsed) {
        _rightPanelDirty = true;
      } else {
        _rightPanelDirty = false;
        MMF.panels.updateData(_currentTraceAst, _currentAnalysis, _viewFilter);
      }
      renderTabsBar();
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
        MMF.storage.saveHistoryEntry(raw, _currentTraceAst.detectedFormat, activeT ? activeT.title : '', {
          hasBizError: !!(activeT && activeT.errorState === 'biz')
        });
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
        if (_prefs.rightCollapsed) {
          _rightPanelDirty = true;
        } else {
          _rightPanelDirty = false;
          MMF.panels.setViewFilter(_viewFilter);
        }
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
        var clearFmtLt = document.getElementById('btn-viewer-clear-filter');
        if (clearFmtLt) clearFmtLt.hidden = true;
        var exportDropLt = document.getElementById('export-dropdown');
        if (exportDropLt) exportDropLt.hidden = false;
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
      var clearFmtBtn = document.getElementById('btn-viewer-clear-filter');
      if (clearFmtBtn) clearFmtBtn.hidden = !(_viewFilter && _viewFilter !== 'all' && activeCats > 1);

      var hasTrace = !!(_currentTraceAst && _currentTraceAst.segments && _currentTraceAst.segments.length > 0);
      var exportDrop = document.getElementById('export-dropdown');
      if (exportDrop) exportDrop.hidden = !hasTrace;
      var findBtnCtx = document.getElementById('btn-viewer-find');
      if (findBtnCtx) findBtnCtx.hidden = !hasTrace;
      var caps = (_currentAnalysis && _currentAnalysis.capabilities) || {
        hasXmlAttrs: false,
        hasCollapsible: false,
        hasIndentable: false
      };

      var hideAttrsBtn = document.getElementById('btn-hide-xml-attrs');
      if (hideAttrsBtn) hideAttrsBtn.hidden = !caps.hasXmlAttrs;

      var indentSel = document.getElementById('indent-select');
      if (indentSel) {
        indentSel.hidden = true;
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

    function updateActiveTabErrorState() {
      var curTabForErr = getActiveTab();
      if (!curTabForErr) return;
      var synErrCount = (_currentTraceAst && _currentTraceAst.warnings) ? _currentTraceAst.warnings.length : 0;
      var bizErrCount = 0;
      var fList = (_currentAnalysis && _currentAnalysis.fields) || [];
      if (MMF.isBusinessErrorField) {
        for (var be = 0; be < fList.length; be++) {
          if (MMF.isBusinessErrorField(fList[be])) bizErrCount += 1;
        }
      }
      if (synErrCount > 0) {
        curTabForErr.errorState = 'syntax';
        curTabForErr.errorCount = synErrCount;
      } else if (bizErrCount > 0) {
        curTabForErr.errorState = 'biz';
        curTabForErr.errorCount = bizErrCount;
      } else {
        curTabForErr.errorState = '';
        curTabForErr.errorCount = 0;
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
        csvDefaultHeader: _prefs.csvDefaultHeader || 'auto',
        csvDefaultDelimiter: _prefs.csvDefaultDelimiter || 'auto',
        dblClickCopyValue: _prefs.dblClickCopyValue !== false,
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
        onLoadSample: loadQuickSample,
        onToast: showToast
      });
    }

    function loadQuickSample(kind) {
      var samples = {
        xml: {
          title: 'Ejemplo XML',
          content: '<Pedido id="PED-2026-042" canal="WEB"><Cliente codigo="CLI-881"><Nombre>Ana López</Nombre><Email>ana.lopez@ejemplo.es</Email></Cliente><Payload>{"total":74.95,"moneda":"EUR","items":[{"sku":"A10","uds":2},{"sku":"B22","uds":1}]}</Payload><Estado>OK</Estado></Pedido>'
        },
        json: {
          title: 'Ejemplo JSON',
          content: '{"traceId":"9f4c1a2e-7b31-4d8a-9c12-4e8b21a90f11","service":"checkout-api","status":"OK","latencyMs":142,"order":{"id":"ORD-9041","currency":"EUR","total":128.5,"items":[{"sku":"SKU-01","name":"Teclado mecánico","qty":1,"price":89.5},{"sku":"SKU-02","name":"Ratón inalámbrico","qty":1,"price":39.0}]}}'
        },
        ndjson: {
          title: 'Ejemplo NDJSON',
          content: '{"ts":"2026-05-12T10:15:01.120Z","level":"INFO","event":"auth.login","userId":"u-104","ms":38}\n{"ts":"2026-05-12T10:15:01.410Z","level":"INFO","event":"cart.checkout","orderId":"ORD-9041","total":128.5}\n{"ts":"2026-05-12T10:15:02.005Z","level":"WARN","event":"payment.retry","orderId":"ORD-9041","attempt":2,"ms":595}'
        },
        csv: {
          title: 'Ejemplo CSV',
          content: 'id;cliente;importe;estado;fecha\nPED-101;Comercial Norte;245.50;PAGADO;2026-05-10\nPED-102;Distribuciones Sur;89.00;PENDIENTE;2026-05-11\nPED-103;Talleres Centro;412.75;PAGADO;2026-05-12\nPED-104;Logística Este;156.20;ERROR;2026-05-12'
        },
        sql: {
          title: 'Ejemplo SQL',
          content: 'SELECT p.id, p.estado, c.nombre, p.importe FROM pedidos p INNER JOIN clientes c ON c.id = p.cliente_id WHERE p.estado = ? AND p.importe >= ? ORDER BY p.fecha_alta DESC\nParameters: PAGADO(String), 100.00(BigDecimal)'
        },
        http: {
          title: 'Ejemplo HTTP/Log',
          content: '2026-05-12 10:15:02.310 [INFO] [http-nio-8080] POST /api/v2/orders?dryRun=false&channel=web HTTP/1.1\nContent-Type: application/json\nX-Trace-Id: 9f4c1a2e-7b31-4d8a-9c12-4e8b21a90f11\n\n{"orderId":"ORD-9041","status":"CREATED","amount":128.50}'
        },
        base64: {
          title: 'Ejemplo Base64',
          content: '{"event":"webhook.received","signature":"sha256=ab91f0","payloadBase64":"eyJvcGVyYWNpb24iOiJBTFRBIiwic2VydmljaW8iOiJQRURJRE9TIiwiaW1wb3J0ZSI6MTI4LjUwLCJlc3RhZG8iOiJPSyJ9"}'
        }
      };
      var item = samples[kind];
      if (!item) return;
      applyIncomingTrace(item.content, {
        label: item.title + ' cargado',
        suggestedTitle: item.title,
        saveHist: false,
        collapseOnPaste: false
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
      var nodeKey = node.key || node.tag || node.name || '';
      var watchedList = MMF.storage && MMF.storage.getWatchedFields ? MMF.storage.getWatchedFields() : [];
      var isWatched = !!(nodeKey && watchedList.some(function (k) { return String(k).toLowerCase() === String(nodeKey).toLowerCase(); }));

      var selText = '';
      try {
        var winSel = window.getSelection ? window.getSelection() : null;
        var viewerEl = document.getElementById('viewer-content');
        if (winSel && !winSel.isCollapsed && viewerEl && winSel.anchorNode && viewerEl.contains(winSel.anchorNode)) {
          selText = String(winSel.toString() || '').trim();
        }
      } catch (e) { /* ignore */ }

      var parts = [];
      if (selText) {
        parts.push('<div class="ctx-menu-label">Selección</div>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-copy-sel"><span>Copiar selección</span><span class="ctx-menu-kbd">Ctrl+C</span></button>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-find-sel"><span>Buscar selección</span><span class="ctx-menu-kbd">Ctrl+F</span></button>');
        parts.push('<div class="ctx-menu-sep"></div>');
      }

      parts.push('<div class="ctx-menu-label">Nodo</div>');
      if (val !== null) {
        parts.push('<button type="button" class="ctx-menu-item js-ctx-copy-val"><span>Copiar valor</span><span class="ctx-menu-kbd">Alt+Clic</span></button>');
        if (nodeKey) {
          parts.push('<button type="button" class="ctx-menu-item js-ctx-copy-kv"><span>Copiar clave=valor</span></button>');
        }
      }
      parts.push('<button type="button" class="ctx-menu-item js-ctx-copy-path"><span>Copiar ruta</span></button>');
      if (nodeKey && MMF.storage && MMF.storage.toggleWatchedField) {
        parts.push('<button type="button" class="ctx-menu-item js-ctx-watch"><span>' + (isWatched ? 'Quitar de fijados (Watch)' : 'Fijar campo (Watch)') + '</span></button>');
      }
      parts.push('<button type="button" class="ctx-menu-item js-ctx-bookmark"><span>Marcar / desmarcar línea</span><span class="ctx-menu-kbd">Ctrl+F2</span></button>');

      if (blockNode) {
        parts.push('<div class="ctx-menu-sep"></div>');
        parts.push('<div class="ctx-menu-label">Bloque</div>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-copy-blk"><span>Copiar bloque formateado</span></button>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-min-blk"><span>Copiar bloque minificado</span></button>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-blk-tab"><span>Abrir bloque en pestaña nueva</span></button>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-blk-editor"><span>Enviar bloque al Editor</span></button>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-blk-diff-a"><span>Enviar a Comparador (Traza A)</span></button>');
        parts.push('<button type="button" class="ctx-menu-item js-ctx-blk-diff-b"><span>Enviar a Comparador (Traza B)</span></button>');
      }
      if (blockEl) {
        parts.push('<div class="ctx-menu-sep"></div>');
        parts.push(
          '<button type="button" class="ctx-menu-item js-ctx-toggle-blk"><span>' +
          (blockEl.classList.contains('is-collapsed') ? 'Expandir bloque' : 'Colapsar bloque') +
          '</span></button>'
        );
      }

      menu.innerHTML = parts.join('');
      MMF.positionContextMenu(menu, event.clientX, event.clientY);

      function formatActiveBlock() {
        return MMF.formatter.formatNode(blockNode, {
          indent: _prefs.indent,
          expandEmbedded: true,
          expandBase64: false
        });
      }

      menu.onclick = function (ev) {
        var item = ev.target.closest('.ctx-menu-item');
        if (!item) return;
        menu.classList.remove('is-open');
        if (item.classList.contains('js-ctx-copy-sel') && selText) {
          MMF.copyToClipboard(selText).then(function () { showToast('Selección copiada'); });
        } else if (item.classList.contains('js-ctx-find-sel') && selText) {
          if (MMF.panels && MMF.panels.isCamposVisible && MMF.panels.isCamposVisible() && !_prefs.rightCollapsed) {
            MMF.panels.focusSearch(selText);
          } else {
            openViewerFind(selText);
          }
        } else if (item.classList.contains('js-ctx-copy-blk') && blockNode) {
          MMF.copyToClipboard(formatActiveBlock()).then(function () {
            showToast('Bloque copiado formateado');
          });
        } else if (item.classList.contains('js-ctx-min-blk') && blockNode) {
          var mOut = MMF.formatter.formatNode(blockNode, { minify: true, expandEmbedded: false });
          MMF.copyToClipboard(mOut).then(function () {
            showToast('Bloque minificado copiado');
          });
        } else if (item.classList.contains('js-ctx-blk-tab') && blockNode) {
          var tabTitle = nodeKey ? String(nodeKey).slice(0, 28) : 'Bloque';
          createTabWithContent(formatActiveBlock(), tabTitle, true);
        } else if (item.classList.contains('js-ctx-blk-editor') && blockNode) {
          if (MMF.scratchpad && MMF.scratchpad.openWithText) {
            MMF.scratchpad.openWithText(formatActiveBlock(), nodeKey || 'Bloque');
          }
        } else if ((item.classList.contains('js-ctx-blk-diff-a') || item.classList.contains('js-ctx-blk-diff-b')) && blockNode && _diffCtrl) {
          var side = item.classList.contains('js-ctx-blk-diff-b') ? 'b' : 'a';
          _diffCtrl.loadSide(side, formatActiveBlock(), nodeKey || 'Bloque');
        } else if (item.classList.contains('js-ctx-copy-val') && val !== null) {
          MMF.copyToClipboard(String(val)).then(function () {
            showToast('Valor copiado');
          });
        } else if (item.classList.contains('js-ctx-copy-kv') && val !== null && nodeKey) {
          MMF.copyToClipboard(nodeKey + '=' + String(val)).then(function () {
            showToast('Clave=valor copiado');
          });
        } else if (item.classList.contains('js-ctx-copy-path')) {
          MMF.copyToClipboard(pathStr).then(function () {
            showToast('Ruta copiada');
          });
        } else if (item.classList.contains('js-ctx-watch') && nodeKey && MMF.storage && MMF.storage.toggleWatchedField) {
          var nowWatched = MMF.storage.toggleWatchedField(nodeKey);
          _prefs.watchedFields = MMF.storage.getWatchedFields();
          if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
          showToast(nowWatched ? ('Campo fijado: ' + nodeKey) : ('Campo quitado de fijados: ' + nodeKey));
        } else if (item.classList.contains('js-ctx-bookmark')) {
          MMF.renderer.toggleBookmarkAtCurrent();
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

    var _inputWrapGutterRaf = 0;
    var _inputWrapGutterW = -1;
    function updateInputGutter(lineCount) {
      var gutter = document.getElementById('input-gutter');
      if (!gutter) return;
      var inputEl = document.getElementById('trace-input');
      if (_prefs && _prefs.inputWrap && inputEl && inputEl.getAttribute('wrap') !== 'off' && MMF.renderWrappedGutter) {
        if (_inputWrapGutterRaf) return;
        var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
        _inputWrapGutterRaf = raf(function () {
          _inputWrapGutterRaf = 0;
          if (!_prefs || !_prefs.inputWrap) return;
          _inputWrapGutterW = inputEl.clientWidth;
          if (MMF.renderWrappedGutter(gutter, inputEl)) {
            _lastInputGutterLines = -2;
          } else {
            _lastInputGutterLines = -1;
            renderPlainInputGutter(gutter, inputEl, MMF.countLines(inputEl.value));
          }
        });
        return;
      }
      renderPlainInputGutter(gutter, inputEl, lineCount);
    }

    function renderPlainInputGutter(gutter, inputEl, lineCount) {
      var total = Math.max(1, Math.min(20000, lineCount || 1));
      if (total !== _lastInputGutterLines) {
        _lastInputGutterLines = total;
        var nums = new Array(total);
        for (var i = 0; i < total; i++) nums[i] = String(i + 1);
        gutter.textContent = nums.join('\n');
      }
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
      // Avoid Chromium O(n^2) textarea soft-wrap freeze on huge inputs (>400 KB),
      // and restore the user's wrap preference once the input drops back below the limit.
      var effectiveWrap = !!(_prefs && _prefs.inputWrap) && text.length <= 400000;
      var wantWrapAttr = effectiveWrap ? 'soft' : 'off';
      if (inputEl.getAttribute('wrap') !== wantWrapAttr) {
        inputEl.setAttribute('wrap', wantWrapAttr);
        var editorWrapEl = document.getElementById('input-editor-wrap');
        if (editorWrapEl) editorWrapEl.classList.toggle('is-wrap', effectiveWrap);
        _lastInputGutterLines = -1;
      }
      var lines = MMF.countLines(text);
      var byteLen = MMF.utf8ByteLength ? MMF.utf8ByteLength(text) : text.length;
      el.textContent = lines + ' líneas · ' + MMF.formatBytes(byteLen);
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
      var segs = _currentTraceAst.segments || [];
      var isSingleCsv = segs.length === 1 && segs[0].type === 'csv-block';
      var parts = [
        MMF.formatBytes(s.bytes),
        s.lines + (s.lines === 1 ? ' línea' : ' líneas')
      ];
      if (isSingleCsv) {
        var cRows = segs[0].rows ? segs[0].rows.length : 0;
        var cCols = segs[0].headers ? segs[0].headers.length : 0;
        parts.push(cRows + (cRows === 1 ? ' fila' : ' filas') + ' × ' + cCols + (cCols === 1 ? ' col' : ' cols'));
      } else if (s.nodeCount > 0) {
        parts.push(s.nodeCount + (s.nodeCount === 1 ? ' nodo' : ' nodos'));
      }
      if (s.embeddedCount > 0) {
        parts.push(s.embeddedCount + (s.embeddedCount === 1 ? ' embebido' : ' embebidos'));
      }
      if (s.base64Count > 0) {
        parts.push(s.base64Count + ' Base64');
      }
      barFmt.textContent = 'Formato: ' + _currentTraceAst.detectedFormat;
      barStats.textContent = parts.join(' · ');
      barWarns.textContent = wCount > 0 ? wCount + ' aviso(s)' : 'Sin errores';
      barWarns.className = 'status-pill ' + (wCount > 0 ? 'status-warn' : 'status-ok');
    }

    function getLargeTraceOptions() {
      var mode = (_prefs && _prefs.largeTraceThreshold) || '1mb';
      if (mode === 'off') return null;
      if (mode === '512kb') return { maxBytes: 512 * 1024, maxLines: 4000 };
      if (mode === '2mb') return { maxBytes: 2 * 1024 * 1024, maxLines: 12000 };
      return { maxBytes: 1024 * 1024, maxLines: 6000 };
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
        hideAttrsBtn.title = _prefs.hideXmlAttrs ? 'Mostrar atributos XML en visor y campos' : 'Ocultar atributos XML en visor y campos';
      }
      if (MMF.panels && MMF.panels.setHideXmlAttrs) {
        MMF.panels.setHideXmlAttrs(!!_prefs.hideXmlAttrs);
      }

      var wrapBtn = document.getElementById('btn-word-wrap');
      if (wrapBtn) {
        wrapBtn.innerHTML = MMF.icons.wrap + ' Wrap';
        wrapBtn.classList.toggle('is-active', wrapOn);
        wrapBtn.title = wrapOn ? 'Ajuste de línea activado (clic para desactivar)' : 'Ajuste de línea desactivado (clic para activar)';
      }

      var decBtn = document.getElementById('btn-font-dec');
      var incBtn = document.getElementById('btn-font-inc');
      var viewFontValEl = document.getElementById('viewer-view-font-val');
      if (viewFontValEl) viewFontValEl.textContent = size + 'px';
      var viewChkLnSync = document.getElementById('view-chk-ln');
      var viewChkGuidesSync = document.getElementById('view-chk-guides');
      if (viewChkLnSync) viewChkLnSync.checked = _prefs.showLineNumbers !== false;
      if (viewChkGuidesSync) viewChkGuidesSync.checked = _prefs.showScopeGuides !== false;
      var indentSegEl = document.getElementById('viewer-indent-seg');
      if (indentSegEl) {
        var curIndentVal = _prefs.indent === '\t' ? 'tab' : String((typeof _prefs.indent === 'string' ? _prefs.indent : '  ').length);
        var iBtns = indentSegEl.querySelectorAll('.viewer-seg-btn');
        for (var ib = 0; ib < iBtns.length; ib++) {
          iBtns[ib].classList.toggle('is-active', iBtns[ib].getAttribute('data-indent') === curIndentVal);
        }
      }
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
        inputWrapBtn.title = inWrap ? 'Ajuste de línea activado en entrada' : 'Ajuste de línea desactivado en entrada';
      }
      if (inputEl) {
        if (inWrap !== _lastInputWrapState) {
          _lastInputWrapState = inWrap;
          _lastInputGutterLines = -1;
        }
        updateInputGutter(MMF.countLines(inputEl.value));
      }
    }
    var _lastInputWrapState = null;

    var _effectiveLeftCollapsed = false;
    var _userForcedLeftMedium = false;

    function applyPanelLayout() {
      var ws = document.getElementById('workspace');
      var leftPane = document.getElementById('pane-left');
      var rightPane = document.getElementById('pane-right');
      var splLeft = document.getElementById('splitter-left');
      var splRight = document.getElementById('splitter-right');
      if (!ws || !leftPane || !rightPane) return;

      var wsWidth = ws.clientWidth || window.innerWidth || 0;
      if (wsWidth > 1040) {
        _userForcedLeftMedium = false;
      }

      // Between 721px and 1040px, auto-hide Entrada first so Visor + Análisis stay side-by-side
      var autoHideLeft =
        wsWidth > 720 &&
        wsWidth <= 1040 &&
        !_prefs.leftCollapsed &&
        !_prefs.rightCollapsed &&
        !_userForcedLeftMedium;
      var effLeftCollapsed = !!_prefs.leftCollapsed || autoHideLeft;
      _effectiveLeftCollapsed = effLeftCollapsed;

      leftPane.classList.toggle('is-pane-collapsed', effLeftCollapsed);
      splLeft.classList.toggle('is-pane-collapsed', effLeftCollapsed);
      rightPane.classList.toggle('is-pane-collapsed', !!_prefs.rightCollapsed);
      splRight.classList.toggle('is-pane-collapsed', !!_prefs.rightCollapsed);

      var effLeft = effLeftCollapsed ? 0 : (parseInt(_prefs.leftWidth, 10) || 340);
      var effRight = _prefs.rightCollapsed ? 0 : (parseInt(_prefs.rightWidth, 10) || 380);
      if (wsWidth > 720) {
        var minCenter = Math.min(360, Math.floor(wsWidth * 0.45));
        var maxSideBudget = Math.max(200, wsWidth - minCenter - 12);
        if (effLeft + effRight > maxSideBudget) {
          if (effLeft > 0 && effRight > 0) {
            var ratio = maxSideBudget / (effLeft + effRight);
            effLeft = Math.max(180, Math.floor(effLeft * ratio));
            effRight = Math.max(220, maxSideBudget - effLeft);
          } else if (effRight > 0) {
            effRight = Math.max(220, maxSideBudget);
          } else if (effLeft > 0) {
            effLeft = Math.max(180, maxSideBudget);
          }
        }
      }

      leftPane.style.width = effLeftCollapsed ? '0px' : effLeft + 'px';
      rightPane.style.width = _prefs.rightCollapsed ? '0px' : effRight + 'px';

      var leftBtn = document.getElementById('btn-toggle-left');
      var rightBtn = document.getElementById('btn-toggle-right');
      leftBtn.classList.toggle('is-active', !effLeftCollapsed);
      leftBtn.setAttribute('aria-pressed', String(!effLeftCollapsed));
      rightBtn.classList.toggle('is-active', !_prefs.rightCollapsed);
      rightBtn.setAttribute('aria-pressed', String(!_prefs.rightCollapsed));
      leftBtn.innerHTML = effLeftCollapsed ? MMF.icons.panelLeftOff : MMF.icons.panelLeft;
      rightBtn.innerHTML = _prefs.rightCollapsed ? MMF.icons.panelRightOff : MMF.icons.panelRight;
      leftBtn.title = effLeftCollapsed ? 'Mostrar panel de entrada (Ctrl+B)' : 'Ocultar panel de entrada (Ctrl+B)';
      rightBtn.title = _prefs.rightCollapsed ? 'Mostrar panel de análisis' : 'Ocultar panel de análisis';
      var expLeftReopen = document.getElementById('btn-expand-left');
      var expRightReopen = document.getElementById('btn-expand-right');
      if (expLeftReopen) expLeftReopen.hidden = !effLeftCollapsed;
      if (expRightReopen) expRightReopen.hidden = !_prefs.rightCollapsed;
      var focusModeBtn = document.getElementById('btn-focus-mode');
      if (focusModeBtn) {
        var inFocus = !!(effLeftCollapsed && _prefs.rightCollapsed);
        focusModeBtn.classList.toggle('is-active', inFocus);
        focusModeBtn.setAttribute('aria-pressed', inFocus ? 'true' : 'false');
        focusModeBtn.title = inFocus ? 'Salir de Modo foco (Alt+Z)' : 'Modo foco: expandir solo el visor (Alt+Z)';
        var wsEl = document.getElementById('workspace');
        if (wsEl) wsEl.classList.toggle('is-focus-mode', inFocus);
      }
      if (!_prefs.rightCollapsed && _rightPanelDirty) {
        _rightPanelDirty = false;
        if (_largeTraceState.active && _rightPanelPendingLargeNotice) {
          var pendingLt = _rightPanelPendingLargeNotice;
          _rightPanelPendingLargeNotice = null;
          MMF.panels.renderLargeTraceNotice(pendingLt, forceFullLargeTrace);
        } else {
          _rightPanelPendingLargeNotice = null;
          MMF.panels.updateData(_currentTraceAst, _currentAnalysis, _viewFilter);
        }
      }
      syncViewerFindAvailability();
    }

    function setCompactPane(pane) {
      var ws = document.getElementById('workspace');
      var nav = document.getElementById('compact-pane-switcher');
      if (!ws || !nav) return;
      var target = pane === 'left' || pane === 'right' ? pane : 'center';
      ws.setAttribute('data-compact-pane', target);
      var btns = nav.querySelectorAll('.compact-pane-btn');
      for (var i = 0; i < btns.length; i++) {
        var active = btns[i].getAttribute('data-compact-pane') === target;
        btns[i].classList.toggle('is-active', active);
        btns[i].setAttribute('aria-selected', active ? 'true' : 'false');
      }
      if (target === 'right' && _rightPanelDirty) {
        _rightPanelDirty = false;
        if (_largeTraceState.active && _rightPanelPendingLargeNotice) {
          var pendingLt = _rightPanelPendingLargeNotice;
          _rightPanelPendingLargeNotice = null;
          MMF.panels.renderLargeTraceNotice(pendingLt, forceFullLargeTrace);
        } else {
          _rightPanelPendingLargeNotice = null;
          MMF.panels.updateData(_currentTraceAst, _currentAnalysis, _viewFilter);
        }
      }
      if (target === 'left') {
        var inp = document.getElementById('trace-input');
        if (inp) inp.focus();
      }
    }

    function initSplitters() {
      var compactNav = document.getElementById('compact-pane-switcher');
      if (compactNav) {
        compactNav.addEventListener('click', function (e) {
          var btn = e.target.closest('.compact-pane-btn');
          if (!btn) return;
          setCompactPane(btn.getAttribute('data-compact-pane'));
        });
      }
      var _resizeLayoutTimer = null;
      window.addEventListener('resize', function () {
        clearTimeout(_resizeLayoutTimer);
        _resizeLayoutTimer = setTimeout(applyPanelLayout, 60);
      });

      setupSplitter('splitter-left', function (dx, startW) {
        var wsEl = document.getElementById('workspace');
        var wsW = wsEl ? wsEl.clientWidth : window.innerWidth;
        var rightEl = document.getElementById('pane-right');
        var curRight = _prefs.rightCollapsed ? 0 : (rightEl ? rightEl.offsetWidth : 0);
        var maxLeft = Math.min(680, Math.max(200, wsW - curRight - 340));
        var next = Math.max(200, Math.min(maxLeft, startW + dx));
        _prefs.leftWidth = next;
        document.getElementById('pane-left').style.width = next + 'px';
      }, function () {
        var el = document.getElementById('pane-left');
        return (el && el.offsetWidth) || _prefs.leftWidth;
      }, function () {
        _prefs.leftWidth = 340;
        applyPanelLayout();
        MMF.storage.savePrefs(_prefs);
        showToast('Ancho de entrada restablecido (340px)', { type: 'info' });
      });

      setupSplitter('splitter-right', function (dx, startW) {
        var wsEl = document.getElementById('workspace');
        var wsW = wsEl ? wsEl.clientWidth : window.innerWidth;
        var leftEl = document.getElementById('pane-left');
        var curLeft = _prefs.leftCollapsed ? 0 : (leftEl ? leftEl.offsetWidth : 0);
        var maxRight = Math.min(720, Math.max(240, wsW - curLeft - 340));
        var next = Math.max(240, Math.min(maxRight, startW - dx));
        _prefs.rightWidth = next;
        document.getElementById('pane-right').style.width = next + 'px';
      }, function () {
        var el = document.getElementById('pane-right');
        return (el && el.offsetWidth) || _prefs.rightWidth;
      }, function () {
        _prefs.rightWidth = 380;
        applyPanelLayout();
        MMF.storage.savePrefs(_prefs);
        showToast('Ancho de análisis restablecido (380px)', { type: 'info' });
      });
    }

    function setupSplitter(splitterId, onDrag, getStartW, onReset) {
      var spl = document.getElementById(splitterId);
      if (!spl) return;
      var lastTap = 0;
      if (typeof onReset === 'function') {
        spl.addEventListener('dblclick', function (e) {
          e.preventDefault();
          e.stopPropagation();
          onReset();
        });
      }
      spl.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var now = Date.now();
        if (typeof onReset === 'function' && (e.detail === 2 || now - lastTap < 350)) {
          lastTap = 0;
          onReset();
          return;
        }
        var startX = e.clientX;
        var startW = getStartW();
        var moved = false;
        spl.classList.add('is-dragging');
        document.body.classList.add('is-resizing');

        function onMove(ev) {
          if (Math.abs(ev.clientX - startX) > 2) moved = true;
          var scaleDrag = MMF.getUiScale ? MMF.getUiScale() : 1;
          onDrag((ev.clientX - startX) / scaleDrag, startW);
        }
        function onUp() {
          spl.classList.remove('is-dragging');
          document.body.classList.remove('is-resizing');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          if (!moved) {
            lastTap = Date.now();
          } else {
            lastTap = 0;
            MMF.storage.savePrefs(_prefs);
          }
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
      _selOccRanges = [];
      _selOccIdx = -1;
    }

    var _selOccRanges = [];
    var _selOccIdx = -1;

    function sameDomRange(a, b) {
      if (!a || !b) return false;
      return (
        a.startContainer === b.startContainer &&
        a.startOffset === b.startOffset &&
        a.endContainer === b.endContainer &&
        a.endOffset === b.endOffset
      );
    }

    function applySelectionOccHighlight(ranges, activeIdx) {
      try {
        if (window.CSS && window.CSS.highlights && typeof window.Highlight === 'function') {
          var hl = new window.Highlight();
          var added = 0;
          for (var i = 0; i < ranges.length; i++) {
            if (i === activeIdx) continue;
            hl.add(ranges[i]);
            added++;
          }
          if (added > 0) {
            window.CSS.highlights.set('mmf-sel-occ', hl);
          } else {
            window.CSS.highlights.delete('mmf-sel-occ');
          }
        }
      } catch (e) { /* ignore unsupported highlight API */ }
    }

    function navigateSelectionOccurrence(delta) {
      if (!_selOccRanges || _selOccRanges.length === 0) return false;
      _selOccIdx = (_selOccIdx + delta + _selOccRanges.length) % _selOccRanges.length;
      var rng = _selOccRanges[_selOccIdx];
      try {
        var sel = window.getSelection ? window.getSelection() : null;
        if (sel && rng) {
          sel.removeAllRanges();
          sel.addRange(rng);
          applySelectionOccHighlight(_selOccRanges, _selOccIdx);
          var el = rng.startContainer && rng.startContainer.nodeType === 1
            ? rng.startContainer
            : (rng.startContainer ? rng.startContainer.parentElement : null);
          if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          var pill = document.getElementById('status-sel-occ');
          if (pill && _selOccText) {
            pill.textContent = 'Sel: "' + MMF.truncate(_selOccText, 18) + '" · ' + (_selOccIdx + 1) + '/' + _selOccRanges.length;
            pill.hidden = false;
          }
          return true;
        }
      } catch (e) { /* ignore */ }
      return false;
    }

    function updateSelectionOccurrences() {
      if (_prefs && _prefs.highlightSelectionOccurrences === false) {
        clearSelectionOccurrences();
        return;
      }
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
      if (
        activeRange &&
        _selOccIdx >= 0 &&
        _selOccIdx < _selOccRanges.length &&
        selText === _selOccText &&
        sameDomRange(activeRange, _selOccRanges[_selOccIdx])
      ) {
        return;
      }
      var res = MMF.findTextRanges(viewerEl, selText, {
        excludeRange: activeRange,
        maxRanges: 300,
        caseSensitive: false
      });

      if (res.totalCount < 1) {
        clearSelectionOccurrences();
        return;
      }

      var allRanges = [];
      var activeIdx = -1;
      if (activeRange) {
        var inserted = false;
        for (var j = 0; j < res.ranges.length; j++) {
          var cmp = 1;
          try { cmp = activeRange.compareBoundaryPoints(window.Range.START_TO_START, res.ranges[j]); } catch (e) { cmp = 1; }
          if (!inserted && cmp <= 0) {
            activeIdx = allRanges.length;
            allRanges.push(activeRange.cloneRange());
            inserted = true;
          }
          allRanges.push(res.ranges[j]);
        }
        if (!inserted) {
          activeIdx = allRanges.length;
          allRanges.push(activeRange.cloneRange());
        }
      } else {
        allRanges = res.ranges.slice();
      }

      applySelectionOccHighlight(allRanges, activeIdx);

      var pill = document.getElementById('status-sel-occ');
      if (pill) {
        pill.textContent = 'Sel: "' + MMF.truncate(selText, 20) + '" · ' + (res.capped ? '300+' : res.totalCount) + '×';
        pill.hidden = false;
      }
      _selOccText = selText;
      _selOccRanges = allRanges;
      _selOccIdx = activeIdx >= 0 ? activeIdx : 0;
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
      var dropBox = overlay ? overlay.querySelector('.drop-box') : null;
      var dragCounter = 0;

      function isFileDrag(e) {
        if (_draggingTabId) return false;
        var dt = e.dataTransfer;
        if (!dt || !dt.types) return false;
        return Array.prototype.indexOf.call(dt.types, 'Files') !== -1;
      }

      function updateDropHint(e) {
        if (!dropBox) return;
        var dt = e.dataTransfer;
        var itemCount = (dt && dt.items && dt.items.length) ? dt.items.length : 1;
        if (itemCount === 2 && _diffCtrl && _diffCtrl.loadPair) {
          dropBox.innerHTML = 'Suelta los 2 archivos para comparar (Diff)<div class="drop-box-sub">Se abrirán directamente en Traza A y Traza B</div>';
          return;
        }
        var curTab = getActiveTab();
        var hasContent = !!(inputEl && inputEl.value && inputEl.value.trim());
        var willOpenNew = hasContent && ((curTab && curTab.locked) || (_prefs && _prefs.pasteInNewTab && _tabs.length < 8));
        if (itemCount > 2) {
          dropBox.innerHTML = 'Suelta ' + itemCount + ' archivos para abrir en pestañas<div class="drop-box-sub">Hasta el límite de 8 pestañas abiertas</div>';
        } else if (willOpenNew) {
          dropBox.innerHTML = 'Suelta el archivo aquí<div class="drop-box-sub">Se abrirá en una pestaña nueva</div>';
        } else {
          dropBox.innerHTML = 'Suelta el archivo aquí<div class="drop-box-sub">Arrastra 2 archivos a la vez para abrir el Comparador (Diff)</div>';
        }
      }

      function readFileText(file, cb) {
        var reader = new FileReader();
        reader.onload = function (ev) { cb(ev.target.result || ''); };
        reader.readAsText(file);
      }

      document.addEventListener('dragenter', function (e) {
        if (!isFileDrag(e)) return;
        var dm = document.getElementById('modal-diff');
        if (dm && dm.classList.contains('is-open')) return;
        e.preventDefault();
        dragCounter += 1;
        updateDropHint(e);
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

        if (files.length === 2 && _diffCtrl && _diffCtrl.loadPair) {
          var fA = files[0];
          var fB = files[1];
          readFileText(fA, function (txtA) {
            readFileText(fB, function (txtB) {
              _diffCtrl.loadPair(txtA, fA.name, txtB, fB.name);
              showToast('Comparando ' + fA.name + ' vs ' + fB.name);
            });
          });
          return;
        }

        if (files.length > 2) {
          var list = Array.prototype.slice.call(files);
          var loadedCount = 0;
          var loadNext = function (idx) {
            if (idx >= list.length) {
              showToast(loadedCount + ' archivos cargados en pestañas');
              return;
            }
            var f = list[idx];
            readFileText(f, function (txt) {
              if (idx === 0) {
                applyIncomingTrace(txt, {
                  label: 'Archivo cargado: ' + f.name,
                  suggestedTitle: f.name,
                  saveHist: true,
                  collapseOnPaste: true
                });
                loadedCount += 1;
              } else if (_tabs.length < 8) {
                createTabWithContent(txt, f.name, false);
                loadedCount += 1;
              }
              loadNext(idx + 1);
            });
          };
          loadNext(0);
          return;
        }

        var file = files[0];
        readFileText(file, function (txt) {
          applyIncomingTrace(txt, {
            label: 'Archivo cargado: ' + file.name,
            suggestedTitle: file.name,
            saveHist: true,
            collapseOnPaste: true
          });
        });
      });
    }

    var _historyCtrl = null;

    function initHistoryModal() {
      if (!MMF.uiHistory || !MMF.uiHistory.init) return;
      _historyCtrl = MMF.uiHistory.init({
        getTabs: function () { return _tabs; },
        getActiveTrace: function () {
          var el = document.getElementById('trace-input');
          var activeT = getActiveTab();
          return {
            content: el ? el.value : '',
            format: _currentTraceAst ? _currentTraceAst.detectedFormat : 'Mixto',
            title: activeT ? activeT.title : ''
          };
        },
        openInTab: function (content, title) {
          syncActiveTabContent(false);
          var existing = _tabs.find(function (t) { return t.content === content; });
          if (existing) {
            switchTraceTab(existing.id);
            showToast('Ya abierta en "' + existing.title + '"');
            return true;
          }
          var cur = getActiveTab();
          var nextTitle = title ? title : 'Traza ' + (_tabs.length + 1);
          if (cur && !cur.content.trim() && !cur.locked) {
            cur.content = content;
            if (title) cur.title = title;
            document.getElementById('trace-input').value = content;
            delete _tabAnalysisCache[_activeTabId];
            resetTransientTabState();
            setViewFilter('all', false);
            updateInputStats();
            processInput(false);
            renderTabsBar();
            persistTabsNow();
          } else if (_tabs.length < 8) {
            var created = createTabWithContent(content, title, true);
            if (created) nextTitle = created.title;
          } else if (cur && cur.locked) {
            showToast('Pestaña protegida (máximo 8 pestañas abiertas)');
            return false;
          } else {
            if (cur && title) cur.title = title;
            document.getElementById('trace-input').value = content;
            delete _tabAnalysisCache[_activeTabId];
            resetTransientTabState();
            setViewFilter('all', false);
            updateInputStats();
            processInput(false);
            syncActiveTabContent(false);
            renderTabsBar();
          }
          showToast('Cargada en "' + nextTitle + '"');
          return true;
        },
        sendToDiff: function (side, content, title) {
          if (_diffCtrl) _diffCtrl.loadSide(side, content, title);
        },
        getMaxHistory: function () {
          return _prefs.maxHistoryItems;
        },
        onToast: showToast
      });
    }

    function initDiffModal() {
      if (!MMF.uiDiff || !MMF.uiDiff.init) return;
      _diffCtrl = MMF.uiDiff.init({
        getPrefs: function () { return _prefs; },
        getTabs: function () { return _tabs; },
        getActiveTab: getActiveTab,
        getActiveTrace: function () {
          var el = document.getElementById('trace-input');
          return el ? el.value : '';
        },
        wireDropdown: wireDropdown,
        closeAllDropdowns: closeAllDropdowns,
        onToast: showToast
      });
    }

    function initSettingsModal() {
      if (!MMF.uiSettings || !MMF.uiSettings.init) return;
      _settingsCtrl = MMF.uiSettings.init({
        getPrefs: function () { return _prefs; },
        setPrefs: function (next) { _prefs = next; },
        applyTheme: applyTheme,
        applySyntaxTheme: applySyntaxTheme,
        applyAppearancePrefs: applyAppearancePrefs,
        applyViewerDisplayPrefs: applyViewerDisplayPrefs,
        applyPanelLayout: applyPanelLayout,
        reRenderViewer: reRenderViewer,
        reprocessInput: function () { processInput(false); },
        updateInputPanelControls: updateInputPanelControls,
        onDetectCharsChanged: function () {
          var inEl = document.getElementById('trace-input');
          updateCharSuggestionBanner(inEl ? inEl.value : '');
        },
        indentToSelectValue: indentToSelectValue,
        selectValueToIndent: selectValueToIndent,
        syncIndentSelect: function (val) {
          var mainIndent = document.getElementById('indent-select');
          if (mainIndent) {
            mainIndent.value = val;
            if (MMF.syncCustomSelect) MMF.syncCustomSelect(mainIndent);
          }
        },
        onDiffDefaultsChanged: function () {
          if (_diffCtrl && _diffCtrl.applyDefaultPrefs) _diffCtrl.applyDefaultPrefs();
        },
        onHistoryCleared: function () {
          if (_historyCtrl && _historyCtrl.refresh) _historyCtrl.refresh();
        },
        onWatchedChanged: function () {
          if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
        },
        onInitialFoldChanged: function () {
          if (_largeTraceState.active || !_currentTraceAst) return;
          if (_prefs.initialFoldDepth === '2' || _prefs.initialFoldDepth === '3') {
            MMF.renderer.collapseToLevel(parseInt(_prefs.initialFoldDepth, 10));
          } else {
            MMF.renderer.expandAll();
          }
        },
        onSelOccPrefChanged: function () {
          if (_prefs.highlightSelectionOccurrences === false) {
            clearSelectionOccurrences();
          }
        },
        onBizAlertsChanged: function () {
          if (MMF.setBusinessAlertConfig) {
            MMF.setBusinessAlertConfig({
              enabled: _prefs.bizAlertsEnabled !== false,
              customRules: _prefs.bizAlertCustomRules || ''
            });
          }
          updateActiveTabErrorState();
          renderTabsBar();
          if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
        },
        onScratchpadDefaultsChanged: function () {
          if (MMF.scratchpad && MMF.scratchpad.applyDefaultPrefs) {
            MMF.scratchpad.applyDefaultPrefs();
          }
        },
        onSessionImported: function (res) {
          if (res && res.restoredTabs && MMF.storage.loadTabs) {
            var loaded = MMF.storage.loadTabs();
            if (loaded && loaded.tabs && loaded.tabs.length > 0) {
              _tabs = loaded.tabs;
              _activeTabId = loaded.activeId;
              _tabAnalysisCache = {};
              var act = getActiveTab();
              if (!act) {
                _activeTabId = _tabs[0].id;
                act = _tabs[0];
              }
              activateTraceTab(act);
              renderTabsBar();
            }
          } else {
            processInput(false);
          }
          if (res && res.restoredScratchpad && MMF.scratchpad && MMF.scratchpad.reloadFromStorage) {
            MMF.scratchpad.reloadFromStorage();
          }
        },
        onToast: showToast
      });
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
      if (caseBtn) {
        caseBtn.classList.toggle('is-active', _viewerFindState.caseSensitive);
        caseBtn.setAttribute('aria-pressed', String(!!_viewerFindState.caseSensitive));
      }
      if (regexBtn) {
        regexBtn.classList.toggle('is-active', _viewerFindState.useRegex);
        regexBtn.setAttribute('aria-pressed', String(!!_viewerFindState.useRegex));
      }
      if (filtBtn) {
        filtBtn.hidden = _largeTraceState.active;
        filtBtn.classList.toggle('is-active', _viewerFindState.filterOnly);
        filtBtn.setAttribute('aria-pressed', String(!!_viewerFindState.filterOnly));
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
        } else if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 't' || e.key === 'T')) {
          if (document.querySelector('.mmf-modal.is-open')) return;
          e.preventDefault();
          reopenLastClosedTab();
        } else if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 't' || e.key === 'T')) {
          e.preventDefault();
          addTraceTab();
        } else if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'w' || e.key === 'W')) {
          if (document.querySelector('.mmf-modal.is-open')) return;
          if (_tabs.length > 1) {
            e.preventDefault();
            closeTraceTab(_activeTabId);
          }
        } else if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'z' || e.key === 'Z')) {
          if (document.querySelector('.mmf-modal.is-open')) return;
          e.preventDefault();
          var focusBtnZ = document.getElementById('btn-focus-mode');
          if (focusBtnZ) focusBtnZ.click();
        } else if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key >= '1' && e.key <= '8') {
          if (document.querySelector('.mmf-modal.is-open')) return;
          var tabIdx = parseInt(e.key, 10) - 1;
          if (_tabs[tabIdx]) {
            e.preventDefault();
            switchTraceTab(_tabs[tabIdx].id);
          }
        } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'n' || e.key === 'N')) {
          e.preventDefault();
          if (MMF.scratchpad && MMF.scratchpad.open) MMF.scratchpad.open();
        } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'd' || e.key === 'D')) {
          e.preventDefault();
          var diffBtn = document.getElementById('btn-diff');
          if (diffBtn) diffBtn.click();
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
        } else if (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          var aeF3 = document.activeElement;
          var inFieldF3 = aeF3 && (aeF3.tagName === 'INPUT' || aeF3.tagName === 'TEXTAREA' || aeF3.tagName === 'SELECT' || aeF3.isContentEditable);
          if (!document.querySelector('.mmf-modal.is-open') && !inFieldF3 && _selOccRanges.length >= 2) {
            e.preventDefault();
            navigateSelectionOccurrence(e.shiftKey ? -1 : 1);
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
          var wasHiddenB = _effectiveLeftCollapsed;
          _prefs.leftCollapsed = !wasHiddenB;
          _userForcedLeftMedium = wasHiddenB;
          MMF.storage.savePrefs(_prefs);
          applyPanelLayout();
          if (!_effectiveLeftCollapsed) {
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
          var histModalEl = document.getElementById('modal-history');
          if (histModalEl && histModalEl.classList.contains('is-open')) {
            var hInp = document.getElementById('history-search-input');
            if (hInp) {
              hInp.focus();
              hInp.select();
            }
            return;
          }
          var setModalEl = document.getElementById('modal-settings');
          if (setModalEl && setModalEl.classList.contains('is-open')) {
            var sInp = document.getElementById('settings-search-input');
            if (sInp) {
              sInp.focus();
              sInp.select();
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

    var _tabSaveWarned = {};
    var _tabsQuotaWarned = false;
    var _tabsDirty = false;

    function persistTabsNow() {
      _tabsDirty = false;
      if (MMF.storage.saveTabs) {
        var res = MMF.storage.saveTabs({ tabs: _tabs, activeId: _activeTabId });
        if (res && res.quotaExceeded && !_tabsQuotaWarned) {
          _tabsQuotaWarned = true;
          showToast('Espacio local lleno: algunas pestañas no se conservarán al recargar.', { type: 'warn', duration: 4800 });
        } else if (res && res.truncated && _activeTabId) {
          if (!_tabSaveWarned[_activeTabId]) {
            _tabSaveWarned[_activeTabId] = true;
            showToast('Pestaña truncada al guardar (>120 KB); el contenido completo sigue activo en memoria.', { type: 'warn', duration: 4800 });
          }
        } else if (res && !res.truncated && _activeTabId && _tabSaveWarned[_activeTabId]) {
          delete _tabSaveWarned[_activeTabId];
        }
      }
    }

    var persistTabsDebounced = MMF.debounce(persistTabsNow, 250);

    function syncActiveTabContent(debounced) {
      var tab = getActiveTab();
      var inputEl = document.getElementById('trace-input');
      if (!tab || !inputEl) return;
      var nextVal = inputEl.value;
      if (tab.truncated && nextVal !== tab.content) {
        tab.truncated = false;
        tab.originalLength = 0;
        renderTabsBar();
      }
      tab.content = nextVal;
      tab.viewFilter = _viewFilter || 'all';
      if (debounced) {
        _tabsDirty = true;
        persistTabsDebounced();
      } else {
        persistTabsNow();
      }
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
          var errCls = t.errorState === 'syntax' ? ' has-error' : (t.errorState === 'biz' ? ' has-alert' : '');
          var errTip = '';
          if (t.errorState === 'syntax' && t.errorCount > 0) {
            errTip = ' · ' + t.errorCount + (t.errorCount === 1 ? ' aviso de sintaxis' : ' avisos de sintaxis');
          } else if (t.errorState === 'biz' && t.errorCount > 0) {
            errTip = ' · ' + t.errorCount + (t.errorCount === 1 ? ' alerta de negocio' : ' alertas de negocio');
          }
          var truncTip = t.truncated
            ? ' · truncada al guardar' + (t.originalLength ? ' (' + MMF.formatBytes(t.originalLength) + ' → 120 KB)' : '')
            : '';
          var tipSuffix = (isLocked
            ? ' (protegida · doble clic renombrar · clic derecho opciones)'
            : ' (doble clic renombrar · clic derecho opciones)') + errTip + truncTip;
          return (
            '<div class="trace-tab' + (isAct ? ' is-active' : '') + (hasData ? ' has-data' : '') + (isLocked ? ' is-locked' : '') + (t.truncated ? ' is-truncated' : '') + errCls + '" draggable="true" data-tab-id="' + MMF.escapeHtml(t.id) + '" role="tab" tabindex="' + (isAct ? '0' : '-1') + '" aria-selected="' + (isAct ? 'true' : 'false') + '" title="' + MMF.escapeHtml(t.title + tipSuffix) + '">' +
            (isLocked ? '<span class="trace-tab-lock" aria-label="Pestaña protegida" title="Pestaña protegida">' + MMF.icons.lock + '</span>' : '') +
            (t.truncated ? '<span class="trace-tab-trunc" aria-label="Contenido truncado al guardar" title="Contenido truncado al guardar">✂</span>' : '') +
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

        listEl.addEventListener('keydown', function (e) {
          if (e.target.classList && e.target.classList.contains('trace-tab-rename')) return;
          var tabEl = e.target.closest('.trace-tab');
          if (!tabEl) return;
          var allTabs = Array.prototype.slice.call(listEl.querySelectorAll('.trace-tab'));
          var curIdx = allTabs.indexOf(tabEl);
          if (curIdx === -1) return;
          var nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % allTabs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + allTabs.length) % allTabs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = allTabs.length - 1;
          if (nextIdx !== -1) {
            e.preventDefault();
            var targetId = allTabs[nextIdx].getAttribute('data-tab-id');
            switchTraceTab(targetId);
            var newEl = listEl.querySelector('.trace-tab[data-tab-id="' + targetId + '"]');
            if (newEl) newEl.focus();
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            switchTraceTab(tabEl.getAttribute('data-tab-id'));
          } else if (e.key === 'Delete' && _tabs.length > 1) {
            e.preventDefault();
            closeTraceTab(tabEl.getAttribute('data-tab-id'));
          }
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

      MMF.positionContextMenu(menu, event.clientX, event.clientY);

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
      if (window.innerWidth <= 720 && text.trim()) {
        setCompactPane('center');
      }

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
        delete _tabAnalysisCache[_activeTabId];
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
                delete _tabAnalysisCache[_activeTabId];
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
        delete _tabAnalysisCache[t.id];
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

    var _closedTabsStack = [];

    function reopenLastClosedTab() {
      if (_closedTabsStack.length === 0) {
        showToast('No hay pestañas cerradas para reabrir', { type: 'info' });
        return;
      }
      if (_tabs.length >= 8) {
        showToast('Máximo 8 pestañas abiertas', { type: 'warn' });
        return;
      }
      syncActiveTabContent(false);
      var entry = _closedTabsStack.pop();
      var restored = Object.assign({}, entry.tab, { id: nextTabId() });
      var insertAt = Math.min(Math.max(0, entry.index), _tabs.length);
      _tabs.splice(insertAt, 0, restored);
      activateTraceTab(restored);
      renderTabsBar();
      persistTabsNow();
      showToast('Pestaña "' + restored.title + '" restaurada');
    }

    function closeTraceTab(tabId) {
      if (_tabs.length <= 1) return;
      var idx = _tabs.findIndex(function (t) { return t.id === tabId; });
      if (idx === -1) return;
      if (_tabs[idx].locked) {
        showToast('Pestaña protegida: desprotégela con clic derecho para cerrar');
        return;
      }
      var wasActive = tabId === _activeTabId;
      if (wasActive) syncActiveTabContent(false);
      var closedTab = Object.assign({}, _tabs[idx]);
      var hadContent = !!(closedTab.content && closedTab.content.trim());
      if (hadContent) {
        _closedTabsStack.push({ tab: closedTab, index: idx });
        if (_closedTabsStack.length > 8) _closedTabsStack.shift();
      }
      delete _tabScrollState[tabId];
      delete _tabFixedWidthSpecs[tabId];
      delete _tabAnalysisCache[tabId];
      delete _tabSaveWarned[tabId];
      _tabs.splice(idx, 1);
      if (wasActive) {
        var nextIdx = idx > 0 ? idx - 1 : 0;
        activateTraceTab(_tabs[nextIdx]);
      }
      renderTabsBar();
      persistTabsNow();
      if (hadContent) {
        showToast('Pestaña "' + closedTab.title + '" cerrada', {
          actionLabel: 'Deshacer',
          onAction: reopenLastClosedTab,
          duration: 6000,
          type: 'info'
        });
      }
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
        { category: 'Visor', title: 'Alternar alertas de negocio', keywords: 'alertas error cod_error estado', run: function () {
          _prefs.bizAlertsEnabled = _prefs.bizAlertsEnabled === false;
          MMF.storage.savePrefs(_prefs);
          if (MMF.setBusinessAlertConfig) MMF.setBusinessAlertConfig({ enabled: _prefs.bizAlertsEnabled, customRules: _prefs.bizAlertCustomRules || '' });
          updateActiveTabErrorState();
          renderTabsBar();
          if (MMF.panels && MMF.panels.refreshFields) MMF.panels.refreshFields();
          if (_settingsCtrl) _settingsCtrl.syncUi();
          showToast(_prefs.bizAlertsEnabled ? 'Alertas de negocio activadas' : 'Alertas de negocio desactivadas');
        } },
        { category: 'Visor', title: 'Alternar doble clic en valores (Copiar / Seleccionar)', keywords: 'doble clic copiar seleccionar dblclick', run: function () {
          _prefs.dblClickCopyValue = _prefs.dblClickCopyValue === false;
          MMF.storage.savePrefs(_prefs);
          reRenderViewer();
          if (_settingsCtrl) _settingsCtrl.syncUi();
          showToast(_prefs.dblClickCopyValue ? 'Doble clic: copiar valor limpio' : 'Doble clic: selección nativa');
        } },
        { category: 'Visor', title: 'Cambiar nivel de plegado inicial (Todo / 2 / 3)', keywords: 'plegado inicial nivel colapsar depth', run: function () {
          var order = ['all', '2', '3'];
          var cur = order.indexOf(_prefs.initialFoldDepth || 'all');
          var next = order[(cur + 1) % order.length];
          _prefs.initialFoldDepth = next;
          MMF.storage.savePrefs(_prefs);
          if (next === 'all') MMF.renderer.expandAll();
          else MMF.renderer.collapseToLevel(parseInt(next, 10));
          if (_settingsCtrl) _settingsCtrl.syncUi();
          showToast('Plegado inicial: ' + (next === 'all' ? 'Todo expandido' : 'Nivel ' + next));
        } },
        { category: 'Visor', title: 'Alternar ajuste de línea (Wrap)', keywords: 'word wrap', run: function () { var b = document.getElementById('btn-word-wrap'); if (b) b.click(); } },
        { category: 'Visor', title: 'Filtrar: Todo / XML / JSON / CSV / HTTP', keywords: 'todo filtro csv tsv', run: function () { setViewFilter('all', true); } },
        { category: 'Visor', title: 'Filtrar solo XML', keywords: 'xml', run: function () { setViewFilter('xml', true); } },
        { category: 'Visor', title: 'Filtrar solo JSON', keywords: 'json', run: function () { setViewFilter('json', true); } },
        { category: 'Visor', title: 'Filtrar solo CSV', keywords: 'csv tsv tabla', run: function () { setViewFilter('csv', true); } },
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
        { category: 'Herramientas', title: 'Editor → Recetas por pasos', keywords: 'editor receta pipeline pasos filtrar extraer ordenar plantilla', run: function () {
          if (MMF.scratchpad && MMF.scratchpad.open) {
            MMF.scratchpad.open();
            var b = document.getElementById('btn-sp-recipes');
            if (b && !b.classList.contains('is-active')) b.click();
          }
        } },
        { category: 'Herramientas', title: 'Editor → Comparar listas (A vs B)', keywords: 'editor comparar listas faltantes comunes cruce clave compuesta', run: function () {
          if (MMF.scratchpad && MMF.scratchpad.open) {
            MMF.scratchpad.open();
            var b = document.querySelector('[data-sp-op="compare-lists"]');
            if (b) b.click();
          }
        } },
        { category: 'Herramientas', title: 'Abrir Comparador (Diff)', shortcut: 'Alt+D', keywords: 'diff comparar', run: function () { var b = document.getElementById('btn-diff'); if (b) b.click(); } },
        { category: 'Herramientas', title: 'Abrir Historial local', keywords: 'history guardados', run: function () { var b = document.getElementById('btn-history'); if (b) b.click(); } },
        { category: 'Interfaz', title: 'Alternar Modo foco (Solo visor)', shortcut: 'Alt+Z', keywords: 'foco solo visor ocultar paneles expandir centro', run: function () { var b = document.getElementById('btn-focus-mode'); if (b) b.click(); } },
        { category: 'Pestañas', title: 'Reabrir última pestaña cerrada', shortcut: 'Alt+Shift+T', keywords: 'reabrir deshacer cerrar pestana tab undo', run: reopenLastClosedTab },
        { category: 'Análisis', title: 'Limpiar todos los filtros (Visor y Campos)', keywords: 'limpiar reset filtros quitar busqueda', run: function () {
          setViewFilter('all', false);
          var cBtn = document.getElementById('mmf-clear-all-filters');
          if (cBtn) cBtn.click();
          showToast('Filtros limpiados');
        } },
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
      var tType = (actionOpts && actionOpts.type) || (/no se pudo|error|lleno|inválid/i.test(String(msg || '')) ? 'err' : /aviso|advert/i.test(String(msg || '')) ? 'warn' : 'ok');
      toast.classList.remove('is-ok', 'is-warn', 'is-err', 'is-info');
      toast.classList.add('is-' + tType);
      toast.innerHTML = '';
      var iconWrap = document.createElement('span');
      iconWrap.className = 'mmf-toast-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.innerHTML = tType === 'err'
        ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M8 5v3.5M8 11h.01"/></svg>'
        : tType === 'warn'
          ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2l6 10.6H2L8 2.2zM8 6.5v3M8 11.2h.01"/></svg>'
          : tType === 'info'
            ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M8 7.5v3.5M8 5.2h.01"/></svg>'
            : '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4l3 3 6.6-6.8"/></svg>';
      toast.appendChild(iconWrap);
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
