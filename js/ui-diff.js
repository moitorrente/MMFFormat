(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

      function init(deps) {
      var d = deps || {};
      function getPrefs() {
        return typeof d.getPrefs === 'function' ? (d.getPrefs() || {}) : {};
      }
      function getTabs() {
        return typeof d.getTabs === 'function' ? (d.getTabs() || []) : [];
      }
      function getActiveTraceText() {
        return typeof d.getActiveTrace === 'function' ? String(d.getActiveTrace() || '') : '';
      }
      function notifyToast(msg, opts) {
        if (typeof d.onToast === 'function') d.onToast(msg, opts);
      }
      var modal = document.getElementById('modal-diff');
      if (!modal) {
        return {
          open: function () {},
          loadSide: function () {},
          loadPair: function () {},
          applyDefaultPrefs: function () {},
          navigateChange: function () {},
          focusSearch: function () {}
        };
      }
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
      var DIFF_PRESETS = {
        'log-noise': {
          label: 'Ruido de log',
          fmt: true, sortKeys: false, smartMatch: true,
          ts: true, uuid: true, ws: true, icase: false, xmlAttrs: false, xmlNs: false,
          fields: 'timestamp, traceId, requestId, correlationId', regex: ''
        },
        'json-eq': {
          label: 'JSON equivalente',
          fmt: true, sortKeys: true, smartMatch: true,
          ts: false, uuid: false, ws: false, icase: false, xmlAttrs: false, xmlNs: false,
          fields: '', regex: ''
        },
        'xml-values': {
          label: 'Solo valores XML',
          fmt: true, sortKeys: false, smartMatch: true,
          ts: false, uuid: false, ws: false, icase: false, xmlAttrs: true, xmlNs: true,
          fields: '', regex: ''
        },
        'text-flex': {
          label: 'Texto flexible',
          fmt: false, sortKeys: false, smartMatch: true,
          ts: false, uuid: false, ws: true, icase: true, xmlAttrs: false, xmlNs: false,
          fields: '', regex: ''
        },
        'exact': {
          label: 'Exacto',
          fmt: true, sortKeys: false, smartMatch: true,
          ts: false, uuid: false, ws: false, icase: false, xmlAttrs: false, xmlNs: false,
          fields: '', regex: ''
        }
      };

      function syncActivePresetButtons() {
        if (!diffOptMenuEl) return;
        var btns = diffOptMenuEl.querySelectorAll('.js-diff-preset');
        var curFields = ignoreFieldsInp ? ignoreFieldsInp.value.trim().toLowerCase() : '';
        var curRegex = ignoreRegexInp ? ignoreRegexInp.value.trim() : '';
        for (var i = 0; i < btns.length; i++) {
          var key = btns[i].getAttribute('data-preset');
          var p = DIFF_PRESETS[key];
          var match = false;
          if (p) {
            match =
              (!chkFmt || chkFmt.checked === p.fmt) &&
              (!chkSortKeys || chkSortKeys.checked === p.sortKeys) &&
              (!chkSmartMatch || chkSmartMatch.checked === p.smartMatch) &&
              (!chkTs || chkTs.checked === p.ts) &&
              (!chkUuid || chkUuid.checked === p.uuid) &&
              (!chkWs || chkWs.checked === p.ws) &&
              (!chkCase || chkCase.checked === p.icase) &&
              (!chkXmlAttrs || chkXmlAttrs.checked === p.xmlAttrs) &&
              (!chkXmlNs || chkXmlNs.checked === p.xmlNs) &&
              curFields === p.fields.toLowerCase() &&
              curRegex === p.regex;
          }
          btns[i].classList.toggle('is-active', match);
        }
      }

      var diffOptMenuEl = document.getElementById('diff-options-menu');
      if (diffOptMenuEl) {
        diffOptMenuEl.addEventListener('click', function (e) {
          var pBtn = e.target.closest('.js-diff-preset');
          if (!pBtn) return;
          var preset = pBtn.getAttribute('data-preset');
          var cfg = DIFF_PRESETS[preset];
          if (!cfg) return;
          if (chkFmt) chkFmt.checked = cfg.fmt;
          if (chkSortKeys) chkSortKeys.checked = cfg.sortKeys;
          if (chkSmartMatch) chkSmartMatch.checked = cfg.smartMatch;
          if (chkTs) chkTs.checked = cfg.ts;
          if (chkUuid) chkUuid.checked = cfg.uuid;
          if (chkWs) chkWs.checked = cfg.ws;
          if (chkCase) chkCase.checked = cfg.icase;
          if (chkXmlAttrs) chkXmlAttrs.checked = cfg.xmlAttrs;
          if (chkXmlNs) chkXmlNs.checked = cfg.xmlNs;
          if (ignoreFieldsInp) ignoreFieldsInp.value = cfg.fields;
          if (ignoreRegexInp) ignoreRegexInp.value = cfg.regex;
          if (regexErrEl) { regexErrEl.hidden = true; regexErrEl.textContent = ''; }
          syncPillStates();
          updateOptionsBadge();
          notifyToast('Preset aplicado: ' + cfg.label);
          runDiff(false);
        });
      }
      if (fullscreenBtn) fullscreenBtn.innerHTML = MMF.icons.maximize;
      d.wireDropdown('btn-diff-options', 'diff-options-menu');
      d.wireDropdown('btn-diff-export', 'diff-export-menu');
      d.wireDropdown('btn-diff-blocks', 'diff-blocks-menu');

      var _viewMode = (getPrefs() && getPrefs().diffDefaultView) || 'lines';
      if (_viewMode !== 'lines' && _viewMode !== 'unified' && _viewMode !== 'fields') _viewMode = 'lines';
      var _typeFilter = null;
      var _originFilter = 'all';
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
        var defView = (getPrefs() && getPrefs().diffDefaultView) || 'lines';
        if (defView !== 'lines' && defView !== 'unified' && defView !== 'fields') defView = 'lines';
        _viewMode = defView;
        for (var vi = 0; vi < viewBtns.length; vi++) {
          viewBtns[vi].classList.toggle('is-active', viewBtns[vi].getAttribute('data-diff-view') === defView);
        }
        if (chkFmt) chkFmt.checked = true;
        if (chkSortKeys) chkSortKeys.checked = false;
        if (chkSmartMatch) chkSmartMatch.checked = getPrefs().diffSmartMatch !== false;
        if (chkTs) chkTs.checked = !!getPrefs().diffIgnoreTimestamps;
        if (chkUuid) chkUuid.checked = !!getPrefs().diffIgnoreUuids;
        if (chkWs) chkWs.checked = false;
        if (chkCase) chkCase.checked = false;
        if (chkXmlAttrs) chkXmlAttrs.checked = !!getPrefs().diffIgnoreXmlAttrs;
        if (chkXmlNs) chkXmlNs.checked = !!getPrefs().diffIgnoreXmlNs;
        if (ignoreFieldsInp) ignoreFieldsInp.value = String(getPrefs().diffIgnoreFields || '');
        if (ignoreRegexInp) ignoreRegexInp.value = String(getPrefs().diffIgnoreRegex || '');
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
        var sumEl = document.getElementById('diff-inputs-summary');
        if (sumEl) sumEl.textContent = '· ' + (_labelA || 'Original') + ' ↔ ' + (_labelB || 'Nueva');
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
        syncActivePresetButtons();
      }

      if (resetRulesBtn) {
        resetRulesBtn.addEventListener('click', function () {
          applyDiffDefaultsToControls();
          runDiff(false);
          notifyToast('Reglas restablecidas');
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
        var cur = getActiveTraceText();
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
              d.closeAllDropdowns();
              updateDiffHeaders();
              runDiff(false);
              notifyToast('Comparando ' + ba.shortLabel + ' ↔ ' + bb.shortLabel);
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
              d.closeAllDropdowns();
              updateDiffHeaders();
              runDiff(false);
              notifyToast('Cargado ' + blk.shortLabel + ' en Traza ' + (side === 'b' ? 'B' : 'A'));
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
        var tabsOpts = getTabs()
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
          indent: typeof getPrefs().indent === 'string' ? getPrefs().indent : '  '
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
          _originFilter = 'all';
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

      function getIgnoredFieldsList() {
        if (!ignoreFieldsInp || !ignoreFieldsInp.value) return [];
        var raw = ignoreFieldsInp.value.split(/[,;\s]+/).filter(Boolean);
        var seen = {};
        var out = [];
        for (var i = 0; i < raw.length; i++) {
          var k = raw[i];
          var low = k.toLowerCase();
          if (!seen[low]) {
            seen[low] = true;
            out.push(k);
          }
        }
        return out;
      }

      function renderIgnoredChipsHtml() {
        var list = getIgnoredFieldsList();
        if (list.length === 0) return '';
        var chips = list.map(function (k) {
          var esc = MMF.escapeHtml(k);
          return (
            '<span class="diff-ignored-chip">' +
            '<span>' + esc + '</span>' +
            '<button type="button" class="diff-ignored-remove" data-unignore-key="' + esc + '" title="Dejar de ignorar ' + esc + '" aria-label="Dejar de ignorar ' + esc + '">×</button>' +
            '</span>'
          );
        }).join('');
        var clearBtn = list.length >= 2
          ? '<button type="button" class="diff-ignored-clear" title="Restaurar todos los campos ignorados">Restaurar todos</button>'
          : '';
        return (
          '<div class="diff-ignored-bar" role="region" aria-label="Campos ignorados">' +
          '<span class="diff-ignored-label">Ignorados:</span>' +
          chips +
          clearBtn +
          '</div>'
        );
      }

      function renderLineDiffView(res) {
        updateStatsPills(res.stats);
        var visibleRows = collapseContextRows(res.rows);
        var totalChanges = res.stats.modified + res.stats.added + res.stats.removed;
        var ignoredBarHtml = renderIgnoredChipsHtml();

        if (_typeFilter && visibleRows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + ignoredBarHtml + renderFilteredEmptyBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (chkOnlyChanges.checked && !_typeFilter && totalChanges === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + ignoredBarHtml + renderIdenticalBanner();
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
          ignoredBarHtml +
          '<table class="diff-table">' +
          '<thead><tr><th class="diff-th-a" style="width:40px;">A</th><th class="diff-th-a" style="width:calc(50% - 52px);">Traza A · ' + MMF.escapeHtml(_labelA) + '</th><th style="width:24px;"></th><th class="diff-th-b" style="width:40px;">B</th><th class="diff-th-b" style="width:calc(50% - 52px);">Traza B · ' + MMF.escapeHtml(_labelB) + '</th></tr></thead>' +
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
        var ignoredBarHtml = renderIgnoredChipsHtml();

        if (_typeFilter && visibleRows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + ignoredBarHtml + renderFilteredEmptyBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (chkOnlyChanges.checked && !_typeFilter && totalChanges === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = renderTruncBanner(res.truncated) + ignoredBarHtml + renderIdenticalBanner();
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
          ignoredBarHtml +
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
        var baseRows = fRes.rows;
        if (_typeFilter) {
          baseRows = baseRows.filter(function (r) { return r.type === _typeFilter; });
        } else if (chkOnlyChanges.checked) {
          baseRows = baseRows.filter(function (r) { return r.type !== 'equal'; });
        }

        var originCounts = {};
        var originOrder = [];
        if (MMF.fieldOriginBucket) {
          for (var oi = 0; oi < baseRows.length; oi++) {
            var ob = MMF.fieldOriginBucket(baseRows[oi].source);
            if (!originCounts[ob]) { originCounts[ob] = 0; originOrder.push(ob); }
            originCounts[ob] += 1;
          }
        }
        if (_originFilter !== 'all' && !originCounts[_originFilter]) _originFilter = 'all';
        var rows = _originFilter === 'all'
          ? baseRows
          : baseRows.filter(function (r) { return MMF.fieldOriginBucket && MMF.fieldOriginBucket(r.source) === _originFilter; });

        var originBarHtml = '';
        if (originOrder.length > 1) {
          var oPills = '<button type="button" class="src-filter-pill' + (_originFilter === 'all' ? ' is-active' : '') + '" data-diff-origin="all">Todo</button>';
          for (var oo = 0; oo < originOrder.length; oo++) {
            var oName = originOrder[oo];
            oPills += '<button type="button" class="src-filter-pill' + (_originFilter === oName ? ' is-active' : '') + '" data-diff-origin="' + oName + '">' + oName + ' ' + originCounts[oName] + '</button>';
          }
          originBarHtml = '<div class="fields-src-filter-bar diff-origin-filter-bar" role="group" aria-label="Filtrar campos por origen">' + oPills + '</div>';
        }

        var ignoredBarHtml = renderIgnoredChipsHtml();

        if (fRes.rows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = ignoredBarHtml + '<div class="panel-empty" style="padding:24px;text-align:center;">Sin campos comparables</div>';
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (_typeFilter && baseRows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = ignoredBarHtml + renderFilteredEmptyBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        if (chkOnlyChanges.checked && !_typeFilter && baseRows.length === 0) {
          navCountEl.textContent = '0/0';
          if (navGroupEl) navGroupEl.hidden = true;
          outEl.innerHTML = ignoredBarHtml + renderIdenticalBanner();
          renderMinimap([]);
          applyDiffSearch(false);
          return;
        }

        var changeIdxCounter = 0;
        _changeRowIds = [];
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
          ignoredBarHtml +
          originBarHtml +
          '<table class="diff-table diff-field-table">' +
          '<thead><tr><th style="width:28px;"></th><th style="width:28%;">Campo / Ruta</th><th class="diff-th-a" style="width:calc(36% - 14px);">Valor A · ' + MMF.escapeHtml(_labelA) + '</th><th class="diff-th-b" style="width:calc(36% - 14px);">Valor B · ' + MMF.escapeHtml(_labelB) + '</th></tr></thead>' +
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

      var _diffInputTimer = null;
      function scheduleDiffRun() {
        if (_diffInputTimer) clearTimeout(_diffInputTimer);
        _diffInputTimer = setTimeout(function () {
          _diffInputTimer = null;
          runDiff(false);
        }, 180);
      }
      textA.addEventListener('input', scheduleDiffRun);
      textB.addEventListener('input', scheduleDiffRun);
      var onDiffPaste = function () {
        setTimeout(function () {
          if (_diffInputTimer) {
            clearTimeout(_diffInputTimer);
            _diffInputTimer = null;
          }
          runDiff(false);
        }, 0);
      };
      textA.addEventListener('paste', onDiffPaste);
      textB.addEventListener('paste', onDiffPaste);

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
            notifyToast('Cargado en Traza ' + sideLabel + ': ' + file.name);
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
            var tabFound = getTabs().find(function (t) { return t.id === tabId; });
            if (tabFound) {
              targetTextarea.value = tabFound.content;
              if (sideLabel === 'A') _labelA = tabFound.title || 'Original';
              else _labelB = tabFound.title || 'Nueva';
              updateDiffHeaders();
              runDiff(false);
              notifyToast('Cargada en Traza ' + sideLabel + ': ' + MMF.truncate(tabFound.title, 28));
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
            notifyToast('Cargada en Traza ' + sideLabel + ': ' + MMF.truncate(found.title || found.format, 28));
          }
        });
      }
      wireHistSelect(histSelA, textA, 'A');
      wireHistSelect(histSelB, textB, 'B');

      for (var vIdx = 0; vIdx < viewBtns.length; vIdx++) {
        viewBtns[vIdx].addEventListener('click', function () {
          var nextView = this.getAttribute('data-diff-view');
          if (!nextView || nextView === _viewMode) return;
          var prevView = _viewMode;
          _viewMode = nextView;
          _originFilter = 'all';
          for (var j = 0; j < viewBtns.length; j++) {
            viewBtns[j].classList.toggle('is-active', viewBtns[j] === this);
          }
          if (prevView !== 'fields' && nextView !== 'fields' && _lastLineDiff) {
            renderCurrentResultView();
          } else {
            runDiff(false);
          }
        });
      }

      if (fullscreenBtn && modalCard) {
        var toggleDiffFullscreen = function () {
          _isFullscreen = !_isFullscreen;
          modalCard.classList.toggle('is-fullscreen', _isFullscreen);
          modal.classList.toggle('is-fullscreen-host', _isFullscreen);
          fullscreenBtn.innerHTML = _isFullscreen ? MMF.icons.minimize : MMF.icons.maximize;
          fullscreenBtn.classList.toggle('is-active', _isFullscreen);
          fullscreenBtn.title = _isFullscreen ? 'Salir de pantalla completa (Alt+Enter)' : 'Pantalla completa (Alt+Enter)';
        };
        fullscreenBtn.title = 'Pantalla completa (Alt+Enter)';
        fullscreenBtn.addEventListener('click', toggleDiffFullscreen);
        modal.addEventListener('keydown', function (e) {
          if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'Enter') {
            e.preventDefault();
            toggleDiffFullscreen();
          }
        });
      }

      outEl.addEventListener('click', function (e) {
        var originBtn = e.target.closest('[data-diff-origin]');
        if (originBtn) {
          _originFilter = originBtn.getAttribute('data-diff-origin') || 'all';
          if (_lastFieldDiff) renderFieldDiffView(_lastFieldDiff);
          return;
        }
        var clearFBtn = e.target.closest('.js-diff-clear-filter');
        if (clearFBtn) {
          _typeFilter = null;
          renderCurrentResultView();
          return;
        }
        var unignBtn = e.target.closest('.diff-ignored-remove');
        if (unignBtn) {
          e.stopPropagation();
          var uKey = unignBtn.getAttribute('data-unignore-key');
          if (uKey && ignoreFieldsInp) {
            var uLow = uKey.toLowerCase();
            var remaining = getIgnoredFieldsList().filter(function (x) { return x.toLowerCase() !== uLow; });
            ignoreFieldsInp.value = remaining.join(', ');
            runDiff(false);
            notifyToast('Campo "' + uKey + '" restaurado');
          }
          return;
        }
        var clearIgnBtn = e.target.closest('.diff-ignored-clear');
        if (clearIgnBtn) {
          e.stopPropagation();
          if (ignoreFieldsInp) {
            ignoreFieldsInp.value = '';
            runDiff(false);
            notifyToast('Campos ignorados vaciados');
          }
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
            notifyToast('Campo "' + key + '" ignorado');
          }
          return;
        }
        var skipRow = e.target.closest('.diff-skip-row');
        if (skipRow) {
          var sKey = skipRow.getAttribute('data-skip-key');
          if (sKey) {
            _expandedSkips.add(sKey);
            if (_lastLineDiff) renderCurrentResultView();
            else runDiff(true);
          }
          return;
        }
        var copyCell = e.target.closest('.diff-field-val');
        if (copyCell) {
          var val = copyCell.getAttribute('data-copy-val');
          if (val !== null && val !== '') {
            MMF.copyToClipboard(val).then(function () {
              notifyToast('Valor copiado');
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
            notifyToast('Línea copiada');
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
        var cur = getActiveTraceText();
        var actT = (typeof d.getActiveTab === "function" ? d.getActiveTab() : null);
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
        var cur = getActiveTraceText();
        var split = MMF.diff.autoSplitTrace(cur);
        if (split) {
          textA.value = split.left;
          textB.value = split.right;
          _labelA = 'Request';
          _labelB = 'Response';
          updateDiffHeaders();
          runDiff(false);
          notifyToast('Traza dividida en A y B automáticamente');
        } else {
          notifyToast('No se detectaron 2 bloques separados en la traza actual');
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
        var actT = (typeof d.getActiveTab === "function" ? d.getActiveTab() : null);
        textA.value = getActiveTraceText();
        _labelA = actT ? actT.title : 'Original';
        updateDiffHeaders();
        runDiff(false);
      });
      document.getElementById('btn-diff-use-cur-b').addEventListener('click', function () {
        var actT = (typeof d.getActiveTab === "function" ? d.getActiveTab() : null);
        textB.value = getActiveTraceText();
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

      function syncInputsToggleBtn() {
        if (!toggleInputsBtn) return;
        toggleInputsBtn.setAttribute('aria-expanded', _inputsHidden ? 'false' : 'true');
        toggleInputsBtn.title = _inputsHidden ? 'Desplegar cajas de entrada A y B' : 'Plegar cajas de entrada A y B';
      }

      if (toggleInputsBtn) {
        syncInputsToggleBtn();
        toggleInputsBtn.addEventListener('click', function () {
          _inputsHidden = !_inputsHidden;
          inputsWrap.classList.toggle('is-hidden', _inputsHidden);
          syncInputsToggleBtn();
        });
      }

      document.getElementById('btn-diff-prev').addEventListener('click', function () { navigateChange(-1); });
      document.getElementById('btn-diff-next').addEventListener('click', function () { navigateChange(1); });

      function getFilteredFieldDiffForExport(fRes) {
        if (!fRes || !_originFilter || _originFilter === 'all' || !MMF.fieldOriginBucket) return fRes;
        var filteredRows = (fRes.rows || []).filter(function (r) {
          return MMF.fieldOriginBucket(r.source) === _originFilter;
        });
        var stats = { equal: 0, modified: 0, added: 0, removed: 0 };
        for (var i = 0; i < filteredRows.length; i++) {
          var t = filteredRows[i].type;
          if (stats[t] !== undefined) stats[t] += 1;
        }
        return Object.assign({}, fRes, { rows: filteredRows, stats: stats });
      }

      if (expTextBtn) {
        expTextBtn.addEventListener('click', function () {
          d.closeAllDropdowns();
          var txt = _viewMode === 'fields'
            ? MMF.diff.formatFieldChangesOnly(getFilteredFieldDiffForExport(_lastFieldDiff))
            : MMF.diff.formatChangesOnly(_lastLineDiff);
          if (!txt) {
            notifyToast('No hay diferencias que copiar');
            return;
          }
          MMF.copyToClipboard(txt).then(function () {
            notifyToast('Cambios copiados en texto');
          });
        });
      }
      if (expMdBtn) {
        expMdBtn.addEventListener('click', function () {
          d.closeAllDropdowns();
          var curRes = _viewMode === 'fields' ? getFilteredFieldDiffForExport(_lastFieldDiff) : _lastLineDiff;
          var md = MMF.diff.formatMarkdown(curRes, _viewMode, { labelA: _labelA, labelB: _labelB });
          if (!md) {
            notifyToast('No hay diferencias que copiar');
            return;
          }
          MMF.copyToClipboard(md).then(function () {
            notifyToast('Tabla Markdown copiada');
          });
        });
      }
      if (expCsvBtn) {
        expCsvBtn.addEventListener('click', function () {
          d.closeAllDropdowns();
          var fRes = _viewMode === 'fields' && _lastFieldDiff
            ? getFilteredFieldDiffForExport(_lastFieldDiff)
            : MMF.diff.computeFieldDiff(textA.value, textB.value, getDiffOptions());
          var csv = MMF.diff.formatFieldsCsv(fRes);
          if (!csv) {
            notifyToast('No hay diferencias por campo para exportar');
            return;
          }
          MMF.downloadFile('diff_campos.csv', csv, 'text/csv;charset=utf-8');
          notifyToast('Descargado diff_campos.csv');
        });
      }
      if (expHtmlBtn) {
        expHtmlBtn.addEventListener('click', function () {
          d.closeAllDropdowns();
          var curRes = _viewMode === 'fields' ? getFilteredFieldDiffForExport(_lastFieldDiff) : _lastLineDiff;
          var html = MMF.diff.formatHtmlReport(curRes, _viewMode, { labelA: _labelA, labelB: _labelB });
          if (!html) {
            notifyToast('No hay diferencias para exportar');
            return;
          }
          MMF.downloadFile('informe_diff.html', html, 'text/html;charset=utf-8');
          notifyToast('Descargado informe_diff.html');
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
        ignoreFieldsInp.addEventListener('input', scheduleDiffRun);
      }
      if (ignoreRegexInp) {
        ignoreRegexInp.addEventListener('input', scheduleDiffRun);
      }

      modal.querySelector('.js-close-modal').addEventListener('click', function () {
        modal.classList.remove('is-open');
      });
      modal.addEventListener('click', function (e) {
        if (e.target === modal) modal.classList.remove('is-open');
      });

      return {
        open: function () {
          var btn = document.getElementById('btn-diff');
          if (btn) btn.click();
        },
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
          notifyToast(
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
          if (contentA && contentB && inputsWrap && toggleInputsBtn) {
            _inputsHidden = true;
            inputsWrap.classList.add('is-hidden');
            syncInputsToggleBtn();
          }
          updateDiffHeaders();
          runDiff(false);
          modal.classList.add('is-open');
          if (labelA && labelB) {
            notifyToast('Comparando ' + MMF.truncate(labelA, 20) + ' ↔ ' + MMF.truncate(labelB, 20));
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

  MMF.uiDiff = { init: init };
})(window);
