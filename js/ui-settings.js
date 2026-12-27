(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  function init(deps) {
    var d = deps || {};
    var modal = document.getElementById('modal-settings');
    var openBtn = document.getElementById('btn-settings');
    if (!modal) {
      return {
        open: function () {},
        syncUi: function () {}
      };
    }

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
    var storageUsageEl = document.getElementById('set-storage-usage');
    var storageBreakdownEl = document.getElementById('set-storage-breakdown');
    var settingsSearchInp = document.getElementById('settings-search-input');
    var settingsSearchClear = document.getElementById('settings-search-clear');
    var settingsSearchEmpty = document.getElementById('settings-search-empty');
    var initialFoldSel = document.getElementById('set-initial-fold');
    var csvDelimSel = document.getElementById('set-csv-delim');
    var spLangSel = document.getElementById('set-sp-lang');
    var diffRegexInp = document.getElementById('set-diff-regex');
    var diffRegexErrEl = document.getElementById('set-diff-regex-err');
    var exportIncludeSessionChk = document.getElementById('set-export-include-session');
    var _armedButtons = [];

    function disarmAllButtons() {
      for (var i = 0; i < _armedButtons.length; i++) {
        _armedButtons[i].disarm();
      }
    }

    function armConfirmButton(btn, confirmLabel, onConfirm) {
      if (!btn) return;
      var origText = btn.textContent;
      var timer = null;
      var armed = false;
      function disarm() {
        if (timer) { clearTimeout(timer); timer = null; }
        armed = false;
        btn.classList.remove('is-armed');
        btn.textContent = origText;
      }
      _armedButtons.push({ btn: btn, disarm: disarm });
      btn.addEventListener('click', function () {
        if (!armed) {
          disarmAllButtons();
          armed = true;
          btn.textContent = confirmLabel || '¿Confirmar?';
          btn.classList.add('is-armed');
          timer = setTimeout(disarm, 3000);
          return;
        }
        disarm();
        if (typeof onConfirm === 'function') onConfirm();
      });
    }

    function getPrefs() {
      return typeof d.getPrefs === 'function' ? (d.getPrefs() || {}) : {};
    }

    function setPrefs(next) {
      if (typeof d.setPrefs === 'function') d.setPrefs(next);
    }

    function notifyToast(msg, opts) {
      if (typeof d.onToast === 'function') d.onToast(msg, opts);
    }

    function indentToSel(ind) {
      if (typeof d.indentToSelectValue === 'function') return d.indentToSelectValue(ind);
      if (ind === '\t') return 'tab';
      if (ind === '') return '0';
      if (ind === '   ') return '3';
      if (ind === '    ') return '4';
      return '2';
    }

    function selToIndent(val) {
      if (typeof d.selectValueToIndent === 'function') return d.selectValueToIndent(val);
      if (val === 'tab') return '\t';
      if (val === '0') return '';
      if (val === '3') return '   ';
      if (val === '4') return '    ';
      return '  ';
    }

    function updateStorageUsageMeter() {
      if (!storageUsageEl || !MMF.storage || !MMF.storage.getUsageBytes) return;
      var br = MMF.storage.getUsageBreakdown ? MMF.storage.getUsageBreakdown() : { total: MMF.storage.getUsageBytes(), history: 0, tabs: 0, scratchpad: 0, recipes: 0, prefs: 0 };
      var bytes = br.total || 0;
      var approxQuota = 5 * 1024 * 1024;
      var pct = Math.min(100, Math.round((bytes / approxQuota) * 100));
      var detail =
        'Historial: ' + MMF.formatBytes(br.history || 0) +
        ' · Pestañas: ' + MMF.formatBytes(br.tabs || 0) +
        ' · Editor: ' + MMF.formatBytes(br.scratchpad || 0) +
        ' · Recetas: ' + MMF.formatBytes(br.recipes || 0) +
        ' · Ajustes: ' + MMF.formatBytes(br.prefs || 0);
      storageUsageEl.textContent = 'Uso local: ' + MMF.formatBytes(bytes) + ' / ~5 MB (' + pct + '%)';
      storageUsageEl.title = detail;
      storageUsageEl.classList.toggle('is-warn', pct >= 80);
      if (storageBreakdownEl) {
        storageBreakdownEl.textContent = detail;
      }
    }

    function applySettingsSearchFilter() {
      if (!settingsSearchInp) return;
      var q = settingsSearchInp.value.trim().toLowerCase();
      if (settingsSearchClear) settingsSearchClear.hidden = !q;
      var bodyEl = modal.querySelector('.settings-content');
      if (!bodyEl) return;
      bodyEl.classList.toggle('is-searching', !!q);
      var totalMatches = 0;
      for (var si = 0; si < sections.length; si++) {
        var sec = sections[si];
        var rows = sec.querySelectorAll('.settings-row');
        var secMatchCount = 0;
        for (var ri = 0; ri < rows.length; ri++) {
          var row = rows[ri];
          if (!q) {
            row.style.display = '';
            secMatchCount += 1;
          } else {
            var txt = ((row.textContent || '') + ' ' + (row.getAttribute('data-keywords') || '')).toLowerCase();
            var hit = txt.indexOf(q) !== -1;
            row.style.display = hit ? '' : 'none';
            if (hit) secMatchCount += 1;
          }
        }
        totalMatches += secMatchCount;
        if (q) {
          sec.classList.toggle('is-search-match', secMatchCount > 0);
        } else {
          sec.classList.remove('is-search-match');
        }
      }
      if (settingsSearchEmpty) {
        if (q && totalMatches === 0) {
          settingsSearchEmpty.textContent = 'Sin ajustes que coincidan con «' + settingsSearchInp.value.trim() + '»';
          settingsSearchEmpty.hidden = false;
        } else {
          settingsSearchEmpty.hidden = true;
        }
      }
    }

    if (settingsSearchInp) {
      settingsSearchInp.addEventListener('input', applySettingsSearchFilter);
      settingsSearchInp.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && settingsSearchInp.value) {
          e.preventDefault();
          e.stopPropagation();
          settingsSearchInp.value = '';
          applySettingsSearchFilter();
        }
      });
    }
    if (settingsSearchClear && settingsSearchInp) {
      settingsSearchClear.addEventListener('click', function () {
        settingsSearchInp.value = '';
        applySettingsSearchFilter();
        settingsSearchInp.focus();
      });
    }
    modal.addEventListener('keydown', function (e) {
      if (!modal.classList.contains('is-open')) return;
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && settingsSearchInp) {
        var ae = document.activeElement;
        var inField = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable);
        if (!inField) {
          e.preventDefault();
          settingsSearchInp.focus();
          settingsSearchInp.select();
        }
      }
    });

    if (MMF.enhanceSelect) {
      [syntaxSel, codeFontSel, indentSel, maxHistSel, ltSel, initialFoldSel, csvDelimSel, spLangSel].forEach(function (sel) {
        if (sel) MMF.enhanceSelect(sel, { btnClass: 'btn btn-sm settings-select' });
      });
    }

    function saveAndRefreshAppearance() {
      var prefs = getPrefs();
      MMF.storage.savePrefs(prefs);
      if (typeof d.applyTheme === 'function') d.applyTheme(prefs.theme);
      if (typeof d.applySyntaxTheme === 'function') d.applySyntaxTheme(prefs.syntaxTheme);
      if (typeof d.applyAppearancePrefs === 'function') d.applyAppearancePrefs();
      if (typeof d.applyViewerDisplayPrefs === 'function') d.applyViewerDisplayPrefs();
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
        var prefs = getPrefs();
        prefs[prop] = !!el.checked;
        MMF.storage.savePrefs(prefs);
        if (typeof onAfter === 'function') onAfter();
        syncUi();
      });
    }

    function bindTextInput(id, prop, onAfter) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', MMF.debounce(function () {
        var prefs = getPrefs();
        prefs[prop] = el.value;
        MMF.storage.savePrefs(prefs);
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
      var prefs = getPrefs();
      setSegActive('set-theme-seg', prefs.theme || 'dark');
      setSegActive('set-lh-seg', prefs.lineHeight || 'normal');
      setSegActive('set-density-seg', prefs.uiDensity || 'normal');
      setSegActive('set-csv-view-seg', prefs.csvDefaultView || 'text');
      setSegActive('set-csv-header-seg', prefs.csvDefaultHeader || 'auto');
      setSegActive('set-dblclick-seg', prefs.dblClickCopyValue === false ? 'select' : 'copy');
      setSegActive('set-sp-wide-seg', prefs.scratchpadDefaultWide ? 'wide' : 'normal');
      setSegActive('set-diff-view-seg', prefs.diffDefaultView || 'lines');

      var swatches = modal.querySelectorAll('#set-accent-swatches .settings-swatch');
      for (var si = 0; si < swatches.length; si++) {
        swatches[si].classList.toggle('is-active', swatches[si].getAttribute('data-accent-val') === (prefs.accentColor || 'blue'));
      }

      if (syntaxSel) { syntaxSel.value = prefs.syntaxTheme || 'default'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(syntaxSel); }
      if (codeFontSel) { codeFontSel.value = prefs.codeFont || 'system'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(codeFontSel); }
      if (indentSel) { indentSel.value = indentToSel(prefs.indent); if (MMF.syncCustomSelect) MMF.syncCustomSelect(indentSel); }
      if (maxHistSel) { maxHistSel.value = String(prefs.maxHistoryItems || 40); if (MMF.syncCustomSelect) MMF.syncCustomSelect(maxHistSel); }
      if (ltSel) { ltSel.value = prefs.largeTraceThreshold || '1mb'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(ltSel); }
      if (initialFoldSel) { initialFoldSel.value = prefs.initialFoldDepth || 'all'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(initialFoldSel); }
      if (csvDelimSel) { csvDelimSel.value = prefs.csvDefaultDelimiter === '\t' ? '\\t' : (prefs.csvDefaultDelimiter || 'auto'); if (MMF.syncCustomSelect) MMF.syncCustomSelect(csvDelimSel); }
      if (spLangSel) { spLangSel.value = prefs.scratchpadDefaultLang || 'auto'; if (MMF.syncCustomSelect) MMF.syncCustomSelect(spLangSel); }

      var fSize = Math.max(10, Math.min(20, Number(prefs.fontSize) || 13));
      if (fontValEl) fontValEl.textContent = fSize + ' px';

      var uiSc = Math.max(80, Math.min(130, parseInt(prefs.uiScale, 10) || 100));
      var scValEl = document.getElementById('set-scale-val');
      var scDecEl = document.getElementById('set-scale-dec');
      var scIncEl = document.getElementById('set-scale-inc');
      if (scValEl) scValEl.textContent = uiSc + '%';
      if (scDecEl) scDecEl.disabled = uiSc <= 80;
      if (scIncEl) scIncEl.disabled = uiSc >= 130;

      var setChk = function (id, val) { var el = document.getElementById(id); if (el) el.checked = !!val; };
      setChk('set-show-ln', prefs.showLineNumbers !== false);
      setChk('set-show-guides', prefs.showScopeGuides !== false);
      setChk('set-hl-line', prefs.highlightActiveLine !== false);
      setChk('set-reduced-motion', !!prefs.reducedMotion);
      setChk('set-show-scratchpad', !!prefs.showScratchpadButton);
      setChk('set-viewer-wrap', prefs.wordWrap !== false);
      setChk('set-input-wrap', !!prefs.inputWrap);
      setChk('set-auto-collapse', !!prefs.autoCollapseOnPaste);
      setChk('set-paste-new-tab', !!prefs.pasteInNewTab);
      setChk('set-detect-chars', prefs.detectSuspiciousChars !== false);
      setChk('set-restore-tabs', prefs.restoreTabsOnLoad !== false);
      setChk('set-hide-xml-attrs', !!prefs.hideXmlAttrs);
      setChk('set-csv-align', prefs.csvDefaultAlign !== false);
      setChk('set-sql-values', !!prefs.sqlShowValuesDefault);
      setChk('set-hl-sel-occ', prefs.highlightSelectionOccurrences !== false);
      setChk('set-biz-alerts', prefs.bizAlertsEnabled !== false);
      setChk('set-sp-wrap', !!prefs.scratchpadDefaultWrap);
      setChk('set-diff-smart', prefs.diffSmartMatch !== false);
      setChk('set-diff-ts', !!prefs.diffIgnoreTimestamps);
      setChk('set-diff-uuid', !!prefs.diffIgnoreUuids);
      setChk('set-diff-xml-attrs', !!prefs.diffIgnoreXmlAttrs);
      setChk('set-diff-xml-ns', !!prefs.diffIgnoreXmlNs);
      setChk('set-auto-history', prefs.autoSaveHistory !== false);

      var setTxt = function (id, val) { var el = document.getElementById(id); if (el && document.activeElement !== el) el.value = String(val || ''); };
      setTxt('set-diff-fields', prefs.diffIgnoreFields);
      setTxt('set-diff-regex', prefs.diffIgnoreRegex);
      setTxt('set-biz-alert-rules', prefs.bizAlertCustomRules);
      setTxt('set-anon-fields', prefs.anonymizeCustomFields);

      if (diffRegexInp && diffRegexErrEl && document.activeElement !== diffRegexInp) {
        diffRegexInp.classList.remove('is-invalid');
        diffRegexErrEl.hidden = true;
        diffRegexErrEl.textContent = '';
      }

      if (MMF.storage.getDefaultPrefs) {
        var defs = MMF.storage.getDefaultPrefs();
        var modRows = modal.querySelectorAll('.settings-row[data-pref-key]');
        for (var mr = 0; mr < modRows.length; mr++) {
          var rowEl = modRows[mr];
          var pKey = rowEl.getAttribute('data-pref-key');
          if (!pKey || !Object.prototype.hasOwnProperty.call(defs, pKey)) continue;
          var isDiff = String(prefs[pKey]) !== String(defs[pKey]);
          rowEl.classList.toggle('is-modified', isDiff);
          var titleEl = rowEl.querySelector('.settings-row-title');
          if (titleEl && !titleEl.querySelector('.settings-row-reset')) {
            var rBtn = document.createElement('button');
            rBtn.type = 'button';
            rBtn.className = 'settings-row-reset js-reset-pref-row';
            rBtn.setAttribute('data-reset-key', pKey);
            rBtn.title = 'Restablecer este ajuste';
            rBtn.setAttribute('aria-label', 'Restablecer este ajuste');
            rBtn.textContent = '↺';
            titleEl.appendChild(rBtn);
          }
        }
      }

      if (previewCode) {
        previewCode.style.setProperty('--preview-font-size', fSize + 'px');
        previewCode.classList.toggle('hide-ln', prefs.showLineNumbers === false);
        previewCode.classList.toggle('hide-guides', prefs.showScopeGuides === false);
        previewCode.classList.toggle('no-hl', prefs.highlightActiveLine === false);
      }

      renderWatchedChips();
    }

    // Appearance bindings
    bindSeg('set-theme-seg', function (val) { getPrefs().theme = val; saveAndRefreshAppearance(); });
    bindSeg('set-lh-seg', function (val) { getPrefs().lineHeight = val; saveAndRefreshAppearance(); });
    bindSeg('set-density-seg', function (val) { getPrefs().uiDensity = val; saveAndRefreshAppearance(); });

    var swWrap = document.getElementById('set-accent-swatches');
    if (swWrap) {
      swWrap.addEventListener('click', function (e) {
        var sw = e.target.closest('.settings-swatch');
        if (!sw) return;
        getPrefs().accentColor = sw.getAttribute('data-accent-val') || 'blue';
        saveAndRefreshAppearance();
      });
    }

    if (syntaxSel) {
      syntaxSel.addEventListener('change', function () {
        getPrefs().syntaxTheme = syntaxSel.value;
        saveAndRefreshAppearance();
      });
    }
    if (codeFontSel) {
      codeFontSel.addEventListener('change', function () {
        getPrefs().codeFont = codeFontSel.value;
        saveAndRefreshAppearance();
      });
    }
    var fDec = document.getElementById('set-font-dec');
    var fInc = document.getElementById('set-font-inc');
    if (fDec) fDec.addEventListener('click', function () { var p = getPrefs(); p.fontSize = Math.max(10, (Number(p.fontSize) || 13) - 1); saveAndRefreshAppearance(); });
    if (fInc) fInc.addEventListener('click', function () { var p = getPrefs(); p.fontSize = Math.min(20, (Number(p.fontSize) || 13) + 1); saveAndRefreshAppearance(); });

    var scDec = document.getElementById('set-scale-dec');
    var scInc = document.getElementById('set-scale-inc');
    var scVal = document.getElementById('set-scale-val');
    if (scDec) scDec.addEventListener('click', function () { var p = getPrefs(); p.uiScale = Math.max(80, (parseInt(p.uiScale, 10) || 100) - 5); saveAndRefreshAppearance(); });
    if (scInc) scInc.addEventListener('click', function () { var p = getPrefs(); p.uiScale = Math.min(130, (parseInt(p.uiScale, 10) || 100) + 5); saveAndRefreshAppearance(); });
    if (scVal) scVal.addEventListener('click', function () { getPrefs().uiScale = 100; saveAndRefreshAppearance(); notifyToast('Tamaño de interfaz restablecido (100%)', { type: 'info' }); });

    bindSwitch('set-show-ln', 'showLineNumbers', d.applyAppearancePrefs);
    bindSwitch('set-show-guides', 'showScopeGuides', d.applyAppearancePrefs);
    bindSwitch('set-hl-line', 'highlightActiveLine', d.applyAppearancePrefs);
    bindSwitch('set-reduced-motion', 'reducedMotion', d.applyAppearancePrefs);
    bindSwitch('set-show-scratchpad', 'showScratchpadButton', d.applyAppearancePrefs);

    // Input & tabs bindings
    if (indentSel) {
      indentSel.addEventListener('change', function () {
        var prefs = getPrefs();
        prefs.indent = selToIndent(indentSel.value);
        MMF.storage.savePrefs(prefs);
        if (typeof d.syncIndentSelect === 'function') d.syncIndentSelect(indentSel.value);
        if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
        syncUi();
      });
    }
    bindSwitch('set-viewer-wrap', 'wordWrap', d.applyViewerDisplayPrefs);
    bindSwitch('set-input-wrap', 'inputWrap', d.applyViewerDisplayPrefs);
    bindSwitch('set-auto-collapse', 'autoCollapseOnPaste', d.updateInputPanelControls);
    bindSwitch('set-paste-new-tab', 'pasteInNewTab', d.updateInputPanelControls);
    bindSwitch('set-detect-chars', 'detectSuspiciousChars', d.onDetectCharsChanged);
    bindSwitch('set-restore-tabs', 'restoreTabsOnLoad');

    // Formats bindings
    bindSwitch('set-hide-xml-attrs', 'hideXmlAttrs', d.applyViewerDisplayPrefs);
    bindSeg('set-csv-view-seg', function (val) {
      var prefs = getPrefs();
      prefs.csvDefaultView = val === 'table' ? 'table' : 'text';
      MMF.storage.savePrefs(prefs);
      MMF.renderer.resetState();
      if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
      syncUi();
    });
    bindSwitch('set-csv-align', 'csvDefaultAlign', function () {
      MMF.renderer.resetState();
      if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
    });
    bindSwitch('set-sql-values', 'sqlShowValuesDefault', function () {
      MMF.renderer.resetState();
      if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
    });
    if (initialFoldSel) {
      initialFoldSel.addEventListener('change', function () {
        var prefs = getPrefs();
        prefs.initialFoldDepth = initialFoldSel.value || 'all';
        MMF.storage.savePrefs(prefs);
        if (typeof d.onInitialFoldChanged === 'function') d.onInitialFoldChanged();
        syncUi();
      });
    }
    bindSeg('set-csv-header-seg', function (val) {
      var prefs = getPrefs();
      prefs.csvDefaultHeader = (val === 'yes' || val === 'no') ? val : 'auto';
      MMF.storage.savePrefs(prefs);
      MMF.renderer.resetState();
      if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
      syncUi();
    });
    if (csvDelimSel) {
      csvDelimSel.addEventListener('change', function () {
        var prefs = getPrefs();
        prefs.csvDefaultDelimiter = csvDelimSel.value === '\\t' ? '\t' : (csvDelimSel.value || 'auto');
        MMF.storage.savePrefs(prefs);
        MMF.renderer.resetState();
        if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
        syncUi();
      });
    }
    bindSwitch('set-hl-sel-occ', 'highlightSelectionOccurrences', d.onSelOccPrefChanged);
    bindSeg('set-dblclick-seg', function (val) {
      var prefs = getPrefs();
      prefs.dblClickCopyValue = val !== 'select';
      MMF.storage.savePrefs(prefs);
      if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
      syncUi();
    });
    bindSwitch('set-biz-alerts', 'bizAlertsEnabled', d.onBizAlertsChanged);
    bindTextInput('set-biz-alert-rules', 'bizAlertCustomRules', function () {
      if (typeof d.onBizAlertsChanged === 'function') d.onBizAlertsChanged();
      syncUi();
    });
    if (spLangSel) {
      spLangSel.addEventListener('change', function () {
        var prefs = getPrefs();
        prefs.scratchpadDefaultLang = spLangSel.value || 'auto';
        MMF.storage.savePrefs(prefs);
        syncUi();
      });
    }
    bindSwitch('set-sp-wrap', 'scratchpadDefaultWrap', d.onScratchpadDefaultsChanged);
    bindSeg('set-sp-wide-seg', function (val) {
      var prefs = getPrefs();
      prefs.scratchpadDefaultWide = val === 'wide';
      MMF.storage.savePrefs(prefs);
      if (typeof d.onScratchpadDefaultsChanged === 'function') d.onScratchpadDefaultsChanged();
      syncUi();
    });

    // Comparator defaults bindings
    bindSeg('set-diff-view-seg', function (val) {
      var prefs = getPrefs();
      prefs.diffDefaultView = val;
      MMF.storage.savePrefs(prefs);
      if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
      syncUi();
    });
    bindSwitch('set-diff-smart', 'diffSmartMatch', d.onDiffDefaultsChanged);
    bindSwitch('set-diff-ts', 'diffIgnoreTimestamps', d.onDiffDefaultsChanged);
    bindSwitch('set-diff-uuid', 'diffIgnoreUuids', d.onDiffDefaultsChanged);
    bindSwitch('set-diff-xml-attrs', 'diffIgnoreXmlAttrs', d.onDiffDefaultsChanged);
    bindSwitch('set-diff-xml-ns', 'diffIgnoreXmlNs', d.onDiffDefaultsChanged);
    bindTextInput('set-diff-fields', 'diffIgnoreFields', function () {
      if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
      syncUi();
    });
    if (diffRegexInp) {
      diffRegexInp.addEventListener('input', MMF.debounce(function () {
        var val = diffRegexInp.value;
        if (val) {
          try {
            new RegExp(val, 'g');
          } catch (err) {
            diffRegexInp.classList.add('is-invalid');
            if (diffRegexErrEl) {
              diffRegexErrEl.textContent = 'Expresión regular inválida: ' + (err && err.message ? err.message : 'sintaxis incorrecta');
              diffRegexErrEl.hidden = false;
            }
            return;
          }
        }
        diffRegexInp.classList.remove('is-invalid');
        if (diffRegexErrEl) {
          diffRegexErrEl.hidden = true;
          diffRegexErrEl.textContent = '';
        }
        var prefs = getPrefs();
        prefs.diffIgnoreRegex = val;
        MMF.storage.savePrefs(prefs);
        if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
        syncUi();
      }, 200));
    }

    // Performance & Privacy bindings
    bindSwitch('set-auto-history', 'autoSaveHistory');
    if (maxHistSel) {
      maxHistSel.addEventListener('change', function () {
        var prefs = getPrefs();
        prefs.maxHistoryItems = parseInt(maxHistSel.value, 10) || 40;
        MMF.storage.savePrefs(prefs);
        if (MMF.storage.trimHistoryToLimit) {
          var trimRes = MMF.storage.trimHistoryToLimit(prefs.maxHistoryItems);
          if (trimRes && trimRes.trimmed) {
            if (typeof d.onHistoryCleared === 'function') d.onHistoryCleared();
            notifyToast('Historial recortado (' + trimRes.count + ' entradas antiguas eliminadas)', { type: 'info' });
          }
        }
        updateStorageUsageMeter();
        syncUi();
      });
    }
    if (ltSel) {
      ltSel.addEventListener('change', function () {
        var prefs = getPrefs();
        prefs.largeTraceThreshold = ltSel.value || '1mb';
        MMF.storage.savePrefs(prefs);
        if (typeof d.reprocessInput === 'function') d.reprocessInput();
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
          getPrefs().watchedFields = MMF.storage.getWatchedFields();
          if (typeof d.onWatchedChanged === 'function') d.onWatchedChanged();
          renderWatchedChips();
        }
      });
    }
    var clrWatchBtn = document.getElementById('btn-set-clear-watched');
    armConfirmButton(clrWatchBtn, '¿Vaciar fijados?', function () {
      if (MMF.storage.clearWatchedFields) MMF.storage.clearWatchedFields();
      getPrefs().watchedFields = [];
      if (typeof d.onWatchedChanged === 'function') d.onWatchedChanged();
      renderWatchedChips();
      updateStorageUsageMeter();
      notifyToast('Campos fijados vaciados');
    });

    var expCfgBtn = document.getElementById('btn-set-export');
    if (expCfgBtn) {
      expCfgBtn.addEventListener('click', function () {
        var includeSession = !!(exportIncludeSessionChk && exportIncludeSessionChk.checked);
        var json = MMF.storage.exportConfigBundle({ includeSession: includeSession });
        MMF.downloadFile(includeSession ? 'mmfformat-session.json' : 'mmfformat-config.json', json, 'application/json;charset=utf-8');
        notifyToast(includeSession ? 'Sesión exportada (.json)' : 'Configuración exportada');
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
            notifyToast(res.error || 'No se pudo importar', { type: 'err' });
            return;
          }
          setPrefs(res.prefs);
          if (typeof d.applyTheme === 'function') d.applyTheme(res.prefs.theme);
          if (typeof d.applySyntaxTheme === 'function') d.applySyntaxTheme(res.prefs.syntaxTheme);
          if (typeof d.applyAppearancePrefs === 'function') d.applyAppearancePrefs();
          if (typeof d.applyViewerDisplayPrefs === 'function') d.applyViewerDisplayPrefs();
          if (typeof d.applyPanelLayout === 'function') d.applyPanelLayout();
          if (typeof d.onBizAlertsChanged === 'function') d.onBizAlertsChanged();
          if (typeof d.onScratchpadDefaultsChanged === 'function') d.onScratchpadDefaultsChanged();
          MMF.renderer.resetState();
          if (typeof d.onSessionImported === 'function' && (res.restoredTabs || res.restoredScratchpad)) {
            d.onSessionImported(res);
          } else if (typeof d.reprocessInput === 'function') {
            d.reprocessInput();
          }
          if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
          if (typeof d.onWatchedChanged === 'function') d.onWatchedChanged();
          syncUi();
          updateStorageUsageMeter();
          if (res.restoredTabs || res.restoredScratchpad || res.restoredRecipes) {
            var parts = ['ajustes'];
            if (res.restoredTabs) parts.push('pestañas');
            if (res.restoredScratchpad) parts.push('notas');
            if (res.restoredRecipes) parts.push('recetas');
            notifyToast('Sesión importada (' + parts.join(', ') + ')');
          } else {
            notifyToast('Configuración importada');
          }
        };
        reader.readAsText(f);
      });
    }

    var SECTION_KEYS = {
      appearance: ['theme', 'accentColor', 'syntaxTheme', 'codeFont', 'fontSize', 'uiScale', 'lineHeight', 'uiDensity', 'showLineNumbers', 'showScopeGuides', 'highlightActiveLine', 'reducedMotion', 'showScratchpadButton'],
      workflow: ['indent', 'wordWrap', 'inputWrap', 'autoCollapseOnPaste', 'pasteInNewTab', 'detectSuspiciousChars', 'restoreTabsOnLoad', 'initialFoldDepth', 'highlightSelectionOccurrences', 'dblClickCopyValue', 'hideXmlAttrs', 'csvDefaultView', 'csvDefaultAlign', 'csvDefaultHeader', 'csvDefaultDelimiter', 'sqlShowValuesDefault', 'bizAlertsEnabled', 'bizAlertCustomRules', 'scratchpadDefaultLang', 'scratchpadDefaultWrap', 'scratchpadDefaultWide'],
      diff: ['diffDefaultView', 'diffSmartMatch', 'diffIgnoreTimestamps', 'diffIgnoreUuids', 'diffIgnoreXmlAttrs', 'diffIgnoreXmlNs', 'diffIgnoreFields', 'diffIgnoreRegex'],
      data: ['autoSaveHistory', 'maxHistoryItems', 'largeTraceThreshold', 'anonymizeCustomFields']
    };

    var resetSecBtns = modal.querySelectorAll('.js-reset-section');
    for (var rs = 0; rs < resetSecBtns.length; rs++) {
      (function (btn) {
        var grp = btn.getAttribute('data-reset-group');
        armConfirmButton(btn, '¿Confirmar?', function () {
          var keys = SECTION_KEYS[grp] || [];
          var defs = MMF.storage.getDefaultPrefs();
          var prefs = getPrefs();
          for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            prefs[k] = defs[k];
          }
          MMF.storage.savePrefs(prefs);
          if (grp === 'appearance') {
            if (typeof d.applyTheme === 'function') d.applyTheme(prefs.theme);
            if (typeof d.applySyntaxTheme === 'function') d.applySyntaxTheme(prefs.syntaxTheme);
            if (typeof d.applyAppearancePrefs === 'function') d.applyAppearancePrefs();
          } else if (grp === 'workflow') {
            if (typeof d.applyViewerDisplayPrefs === 'function') d.applyViewerDisplayPrefs();
            if (typeof d.syncIndentSelect === 'function') d.syncIndentSelect(indentToSel(prefs.indent));
            if (typeof d.onBizAlertsChanged === 'function') d.onBizAlertsChanged();
            if (typeof d.onSelOccPrefChanged === 'function') d.onSelOccPrefChanged();
            if (typeof d.onScratchpadDefaultsChanged === 'function') d.onScratchpadDefaultsChanged();
            MMF.renderer.resetState();
            if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
          } else if (grp === 'diff') {
            if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
          } else if (grp === 'data') {
            if (typeof d.reprocessInput === 'function') d.reprocessInput();
          }
          syncUi();
          updateStorageUsageMeter();
          notifyToast('Sección restablecida');
        });
      })(resetSecBtns[rs]);
    }

    function doResetAll() {
      var clean = MMF.storage.resetPrefs();
      setPrefs(clean);
      if (typeof d.applyTheme === 'function') d.applyTheme(clean.theme);
      if (typeof d.applySyntaxTheme === 'function') d.applySyntaxTheme(clean.syntaxTheme);
      if (typeof d.applyAppearancePrefs === 'function') d.applyAppearancePrefs();
      if (typeof d.applyViewerDisplayPrefs === 'function') d.applyViewerDisplayPrefs();
      if (typeof d.applyPanelLayout === 'function') d.applyPanelLayout();
      if (typeof d.syncIndentSelect === 'function') d.syncIndentSelect(indentToSel(clean.indent));
      if (typeof d.onBizAlertsChanged === 'function') d.onBizAlertsChanged();
      if (typeof d.onSelOccPrefChanged === 'function') d.onSelOccPrefChanged();
      if (typeof d.onScratchpadDefaultsChanged === 'function') d.onScratchpadDefaultsChanged();
      MMF.renderer.resetState();
      if (typeof d.reprocessInput === 'function') d.reprocessInput();
      if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
      if (typeof d.onWatchedChanged === 'function') d.onWatchedChanged();
      syncUi();
      updateStorageUsageMeter();
      notifyToast('Preferencias restablecidas');
    }

    var resetTopBtn = document.getElementById('btn-settings-reset-top');
    var resetAllBtn = document.getElementById('btn-set-reset-all');
    armConfirmButton(resetTopBtn, '¿Restablecer todo?', doResetAll);
    armConfirmButton(resetAllBtn, '¿Confirmar?', doResetAll);

    var clrHistBtn = document.getElementById('btn-set-clear-history');
    armConfirmButton(clrHistBtn, '¿Vaciar historial?', function () {
      MMF.storage.clearHistory(false);
      if (typeof d.onHistoryCleared === 'function') d.onHistoryCleared();
      updateStorageUsageMeter();
      notifyToast('Historial vaciado');
    });

    function activateSettingsTab(tabName) {
      var aliasMap = {
        appearance: 'appearance',
        input: 'workflow',
        formats: 'workflow',
        workflow: 'workflow',
        diff: 'diff',
        perf: 'data',
        data: 'data'
      };
      var tab = aliasMap[tabName] || 'appearance';
      var panelMap = {
        appearance: ['appearance'],
        workflow: ['input', 'formats'],
        diff: ['diff'],
        data: ['perf', 'data']
      };
      var activePanels = panelMap[tab] || ['appearance'];
      for (var j = 0; j < navBtns.length; j++) {
        navBtns[j].classList.toggle('is-active', navBtns[j].getAttribute('data-set-tab') === tab);
      }
      for (var k = 0; k < sections.length; k++) {
        var pName = sections[k].getAttribute('data-set-panel');
        sections[k].classList.toggle('is-active', activePanels.indexOf(pName) !== -1);
      }
    }

    for (var nb = 0; nb < navBtns.length; nb++) {
      navBtns[nb].addEventListener('click', function () {
        activateSettingsTab(this.getAttribute('data-set-tab'));
      });
    }

    function closeSettings() {
      disarmAllButtons();
      modal.classList.remove('is-open');
    }

    function openSettings(tabName) {
      disarmAllButtons();
      getPrefs().watchedFields = MMF.storage.getWatchedFields ? MMF.storage.getWatchedFields() : [];
      if (tabName) {
        activateSettingsTab(tabName);
      }
      syncUi();
      updateStorageUsageMeter();
      if (settingsSearchInp) {
        if (settingsSearchInp.value) {
          settingsSearchInp.value = '';
          applySettingsSearchFilter();
        }
        setTimeout(function () {
          if (modal.classList.contains('is-open')) settingsSearchInp.focus();
        }, 30);
      }
      modal.classList.add('is-open');
    }

    if (openBtn) {
      openBtn.addEventListener('click', function () { openSettings(); });
    }
    var closeBtn = modal.querySelector('.js-close-modal');
    if (closeBtn) closeBtn.addEventListener('click', closeSettings);
    modal.addEventListener('click', function (e) {
      var rpBtn = e.target.closest('.js-reset-pref-row');
      if (rpBtn) {
        e.stopPropagation();
        var rKey = rpBtn.getAttribute('data-reset-key');
        var defs = MMF.storage.getDefaultPrefs();
        if (!rKey || !Object.prototype.hasOwnProperty.call(defs, rKey)) return;
        var prefs = getPrefs();
        prefs[rKey] = defs[rKey];
        MMF.storage.savePrefs(prefs);
        if (typeof d.applyTheme === 'function') d.applyTheme(prefs.theme);
        if (typeof d.applySyntaxTheme === 'function') d.applySyntaxTheme(prefs.syntaxTheme);
        if (typeof d.applyAppearancePrefs === 'function') d.applyAppearancePrefs();
        if (typeof d.applyViewerDisplayPrefs === 'function') d.applyViewerDisplayPrefs();
        if (typeof d.syncIndentSelect === 'function') d.syncIndentSelect(indentToSel(prefs.indent));
        if (rKey === 'bizAlertsEnabled' || rKey === 'bizAlertCustomRules') {
          if (typeof d.onBizAlertsChanged === 'function') d.onBizAlertsChanged();
        } else if (rKey === 'highlightSelectionOccurrences') {
          if (typeof d.onSelOccPrefChanged === 'function') d.onSelOccPrefChanged();
        } else if (rKey.indexOf('scratchpadDefault') === 0) {
          if (typeof d.onScratchpadDefaultsChanged === 'function') d.onScratchpadDefaultsChanged();
        } else if (rKey.indexOf('diff') === 0) {
          if (typeof d.onDiffDefaultsChanged === 'function') d.onDiffDefaultsChanged();
        } else if (rKey === 'initialFoldDepth') {
          if (typeof d.onInitialFoldChanged === 'function') d.onInitialFoldChanged();
        } else if (rKey === 'largeTraceThreshold') {
          if (typeof d.reprocessInput === 'function') d.reprocessInput();
        } else if (rKey === 'csvDefaultView' || rKey === 'csvDefaultAlign' || rKey === 'csvDefaultHeader' || rKey === 'csvDefaultDelimiter' || rKey === 'sqlShowValuesDefault' || rKey === 'dblClickCopyValue') {
          MMF.renderer.resetState();
          if (typeof d.reRenderViewer === 'function') d.reRenderViewer();
        }
        syncUi();
        updateStorageUsageMeter();
        notifyToast('Ajuste restablecido');
        return;
      }
      if (e.target === modal) closeSettings();
    });

    return {
      open: openSettings,
      syncUi: syncUi
    };
  }

  MMF.uiSettings = { init: init };
})(window);
