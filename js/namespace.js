(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  MMF.VERSION = '1.0.0';
  MMF.MAX_EMBED_DEPTH = 6;

  var _uidCounter = 0;

  MMF.resetUid = function () {
    _uidCounter = 0;
  };

  MMF.uid = function (prefix) {
    _uidCounter += 1;
    return (prefix || 'n') + '_' + _uidCounter;
  };

  MMF.escapeHtml = function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  MMF.escapeRegExp = function (str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

  MMF.unescapeXmlEntities = function (str) {
    if (typeof str !== 'string' || str.indexOf('&') === -1) return str;
    return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|quot|apos|lt|gt|amp);/g, function (m, ent) {
      switch (ent) {
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        default:
          if (ent.charAt(0) === '#') {
            var code =
              ent.charAt(1) === 'x' || ent.charAt(1) === 'X'
                ? parseInt(ent.slice(2), 16)
                : parseInt(ent.slice(1), 10);
            if (!isNaN(code) && code >= 0 && code <= 0x10ffff) {
              try {
                return String.fromCodePoint(code);
              } catch (e) {
                return m;
              }
            }
          }
          return m;
      }
    });
  };

  MMF.escapeXmlEntities = function (str, forAttribute) {
    if (str === null || str === undefined) return '';
    var out = String(str)
      .replace(/&(?!(?:#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_\u00C0-\u02FF][A-Za-z0-9_.:-\u00B7-\u02FF]*);)/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    if (forAttribute) {
      out = out
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
        .replace(/\r/g, '&#13;')
        .replace(/\n/g, '&#10;')
        .replace(/\t/g, '&#9;');
    }
    return out;
  };

  MMF.debounce = function (fn, delay) {
    var timer = null;
    return function () {
      var ctx = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(ctx, args);
      }, delay);
    };
  };

  var _utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  MMF.utf8ByteLength = function (str) {
    if (!str) return 0;
    var s = typeof str === 'string' ? str : String(str);
    if (_utf8Encoder) return _utf8Encoder.encode(s).length;
    var bytes = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    }
    return bytes;
  };

  MMF.formatBytes = function (bytes) {
    if (bytes === 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  };

  MMF.positionContextMenu = function (menu, clientX, clientY) {
    if (!menu) return;
    var scale = MMF.getUiScale ? MMF.getUiScale() : 1;
    var vw = (global.innerWidth || 1024) / scale;
    var vh = (global.innerHeight || 768) / scale;
    var rawX = clientX / scale;
    var rawY = clientY / scale;

    menu.style.visibility = 'hidden';
    menu.classList.add('is-open');
    var mw = menu.offsetWidth || 210;
    var mh = menu.offsetHeight || 200;

    var x = rawX + mw + 8 > vw ? Math.max(6, vw - mw - 8) : Math.max(6, rawX);
    var y = rawY + mh + 8 > vh ? Math.max(6, rawY - mh) : Math.max(6, rawY);
    if (y + mh + 8 > vh) y = Math.max(6, vh - mh - 8);

    menu.style.left = Math.round(x) + 'px';
    menu.style.top = Math.round(y) + 'px';
    menu.style.visibility = '';
  };

  MMF.isOpeningQuote = function (str, idx) {
    if (!str || idx < 0 || idx >= str.length) return false;
    var ch = str.charAt(idx);
    if (ch !== '"' && ch !== "'") return false;
    if (idx === 0) return true;
    var prev = str.charAt(idx - 1);
    if (ch === "'") {
      // Apostrophes inside or at the end of words (e.g. O'CONNOR, D'ANGELO) are literal
      if (/[A-Za-z0-9_\u00C0-\u024F]/.test(prev)) return false;
    }
    return /[\s=,;|{[(<>:]/.test(prev);
  };

  MMF.fieldOriginBucket = function (src) {
    var s = String(src || '');
    if (s.indexOf('XML') === 0) return 'XML';
    if (s.indexOf('JSON') === 0) return 'JSON';
    if (s.indexOf('SQL') === 0) return 'SQL';
    if (s.indexOf('CSV') === 0) return 'CSV';
    if (s.indexOf('KV') === 0) return 'KV';
    if (s === 'HTTP' || s === 'Query') return 'HTTP';
    return 'Log';
  };

  var _bizAlertConfig = {
    enabled: true,
    rawRules: '',
    parsedRules: []
  };

  MMF.parseBizAlertRules = function (rawStr) {
    var rules = [];
    var s = String(rawStr || '');
    if (!s.trim()) return rules;
    var parts = s.split(',');
    for (var i = 0; i < parts.length; i++) {
      var tok = parts[i].trim();
      if (!tok) continue;
      var eq = tok.indexOf('=');
      if (eq > 0) {
        var rk = tok.slice(0, eq).replace(/^@/, '').trim().toUpperCase();
        var rv = tok.slice(eq + 1).trim().toUpperCase();
        if (rk && rv) rules.push({ key: rk, value: rv });
      } else {
        var kOnly = tok.replace(/^@/, '').trim().toUpperCase();
        if (kOnly) rules.push({ key: kOnly, value: null });
      }
    }
    return rules;
  };

  MMF.setBusinessAlertConfig = function (opts) {
    if (!opts) return;
    _bizAlertConfig.enabled = opts.enabled !== false;
    var raw = typeof opts.customRules === 'string' ? opts.customRules : '';
    if (raw !== _bizAlertConfig.rawRules) {
      _bizAlertConfig.rawRules = raw;
      _bizAlertConfig.parsedRules = MMF.parseBizAlertRules(raw);
    }
  };

  MMF.isBusinessAlertsEnabled = function () {
    return !!_bizAlertConfig.enabled;
  };

  MMF.textHasBizError = function (rawText) {
    if (!_bizAlertConfig.enabled) return false;
    var txt = String(rawText || '');
    if (!txt) return false;
    return /<(?:COD_ERROR|ERROR_CODE)>\s*(?!(?:0+|OK|NULL)\s*<\/)[^<\s][^<]*<\/|\b(?:COD_ERROR|ERROR_CODE)\s*=\s*(?!(?:0+|OK|NULL)(?=$|[\s,;|\}&)\]]))[A-Za-z0-9_-]+|<(?:ESTADO|STATUS)>\s*(?:ERROR|ERR|VOID|KO|FAIL|FAILED|NOK)\s*<\/|\b(?:ESTADO|STATUS)\s*=\s*(?:ERROR|ERR|VOID|KO|FAIL|FAILED|NOK)(?=$|[\s,;|\}&)\]])/i.test(txt);
  };

  MMF.isBusinessErrorField = function (f) {
    if (!_bizAlertConfig.enabled) return false;
    if (!f || !f.key) return false;
    var k = String(f.key).replace(/^@/, '').trim().toUpperCase();
    var v = String(f.displayValue !== undefined ? f.displayValue : (f.value !== undefined ? f.value : '')).trim();
    if (!v) return false;
    var vUp = v.toUpperCase();
    if ((k === 'COD_ERROR' || k === 'ERROR_CODE' || k === 'CODERROR' || k === 'RETURNCODE' || k === 'RC') &&
        vUp !== '0' && vUp !== '00' && vUp !== '000' && vUp !== 'OK' && vUp !== 'NULL') {
      return true;
    }
    if ((k === 'ESTADO' || k === 'STATUS' || k === 'RESULT' || k === 'RESULTADO' || k === 'STATUSTEXT') &&
        /^(ERROR|ERR|VOID|KO|FAIL|FAILED|NOK|REJECTED|DENIED|FAULT|TIMEOUT)$/.test(vUp)) {
      return true;
    }
    if ((k === 'TXT_ERROR' || k === 'ERROR_MSG' || k === 'ERRORMESSAGE' || k === 'MENSAJE_ERROR' || k === 'DESC_ERROR' || k === 'FAULTSTRING') &&
        vUp !== 'OK' && vUp !== 'NULL' && vUp !== 'NONE' && vUp !== 'SIN ERROR') {
      return true;
    }
    var custom = _bizAlertConfig.parsedRules;
    for (var ri = 0; ri < custom.length; ri++) {
      var rule = custom[ri];
      if (rule.key !== k) continue;
      if (rule.value !== null) {
        if (vUp === rule.value) return true;
      } else {
        if (vUp !== '0' && vUp !== '00' && vUp !== '000' && vUp !== 'OK' && vUp !== 'SUCCESS' && vUp !== 'TRUE' && vUp !== 'NULL') {
          return true;
        }
      }
    }
    return false;
  };

  MMF.tableUtils = {
    parseFilterExpr: function (rawQuery, headers) {
      var q = String(rawQuery || '').trim();
      if (!q) return null;
      if (headers && headers.length > 0) {
        var opM = /^([^:<>=!]+?)\s*(>=|<=|!=|>|<|=|:)\s*([\s\S]*)$/.exec(q);
        if (opM) {
          var colPart = opM[1].trim().toLowerCase();
          var opSym = opM[2];
          var valRaw = opM[3].trim();
          var valPart = valRaw.toLowerCase();
          if (colPart) {
            var exactIdx = -1;
            var partialIdx = -1;
            for (var i = 0; i < headers.length; i++) {
              var hLow = String(headers[i] || '').toLowerCase();
              if (hLow === colPart) { exactIdx = i; break; }
              if (partialIdx === -1 && hLow.indexOf(colPart) !== -1) partialIdx = i;
            }
            var matchedIdx = exactIdx !== -1 ? exactIdx : partialIdx;
            if (matchedIdx !== -1) {
              var op = 'contains';
              if (opSym === ':') {
                if (valPart === 'vacio' || valPart === 'vacío' || valPart === 'empty') op = 'empty';
                else if (valPart === '!vacio' || valPart === '!vacío' || valPart === '!empty') op = 'not-empty';
                else op = 'contains';
              } else if (opSym === '=') op = 'eq';
              else if (opSym === '!=') op = 'neq';
              else if (opSym === '>') op = 'gt';
              else if (opSym === '>=') op = 'gte';
              else if (opSym === '<') op = 'lt';
              else if (opSym === '<=') op = 'lte';
              var numVal = parseFloat(valRaw.replace(',', '.'));
              return {
                colIdx: matchedIdx,
                colName: headers[matchedIdx],
                op: op,
                needle: valPart,
                numNeedle: isNaN(numVal) ? null : numVal
              };
            }
          }
        }
      }
      return { colIdx: -1, colName: '', op: 'contains', needle: q.toLowerCase(), numNeedle: null };
    },

    matchesRow: function (parsed, values) {
      if (!parsed) return true;
      var op = parsed.op || 'contains';
      if (parsed.colIdx >= 0) {
        var raw = values && values[parsed.colIdx] !== undefined && values[parsed.colIdx] !== null
          ? String(values[parsed.colIdx])
          : '';
        var trimmed = raw.trim();
        var low = trimmed.toLowerCase();
        if (op === 'empty') return trimmed === '';
        if (op === 'not-empty') return trimmed !== '';
        if (op === 'eq') return low === parsed.needle;
        if (op === 'neq') return low !== parsed.needle;
        if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
          if (parsed.numNeedle === null || trimmed === '') return false;
          var n = parseFloat(trimmed.replace(',', '.'));
          if (isNaN(n)) return false;
          if (op === 'gt') return n > parsed.numNeedle;
          if (op === 'gte') return n >= parsed.numNeedle;
          if (op === 'lt') return n < parsed.numNeedle;
          return n <= parsed.numNeedle;
        }
        return !parsed.needle || low.indexOf(parsed.needle) !== -1;
      }
      if (!parsed.needle) return true;
      for (var i = 0; i < values.length; i++) {
        var v = values[i];
        if (v !== null && v !== undefined && String(v).toLowerCase().indexOf(parsed.needle) !== -1) {
          return true;
        }
      }
      return false;
    },

    rowToJson: function (headers, values) {
      var obj = {};
      for (var i = 0; i < headers.length; i++) {
        var v = values && values[i] !== undefined && values[i] !== null ? String(values[i]) : '';
        obj[headers[i] || ('col_' + (i + 1))] = v;
      }
      return JSON.stringify(obj, null, 2);
    },

    rowToKv: function (headers, values) {
      var parts = [];
      for (var i = 0; i < headers.length; i++) {
        var v = values && values[i] !== undefined && values[i] !== null ? String(values[i]) : '';
        parts.push((headers[i] || ('col_' + (i + 1))) + '=' + v);
      }
      return parts.join('\n');
    },

    rowToSqlInsert: function (headers, values, tableName) {
      var tbl = tableName || 'tabla';
      var cols = [];
      var vals = [];
      for (var i = 0; i < headers.length; i++) {
        cols.push(headers[i] || ('col_' + (i + 1)));
        var raw = values && values[i] !== undefined && values[i] !== null ? String(values[i]) : '';
        var low = raw.trim().toLowerCase();
        if (raw === '' || low === 'null') {
          vals.push('NULL');
        } else if (/^-?\d+(?:\.\d+)?$/.test(raw.trim())) {
          vals.push(raw.trim());
        } else {
          vals.push("'" + raw.replace(/'/g, "''") + "'");
        }
      }
      return 'INSERT INTO ' + tbl + ' (' + cols.join(', ') + ') VALUES (' + vals.join(', ') + ');';
    },

    _popoverDismissBound: false,

    closeAllPopovers: function (exceptId) {
      if (typeof document === 'undefined') return;
      var ids = ['mmf-csv-ctx-menu', 'mmf-table-cols-pop', 'mmf-table-cell-pop'];
      for (var i = 0; i < ids.length; i++) {
        if (ids[i] === exceptId) continue;
        var el = document.getElementById(ids[i]);
        if (el) el.classList.remove('is-open');
      }
    },

    _ensurePopoverDismiss: function () {
      if (MMF.tableUtils._popoverDismissBound || typeof document === 'undefined') return;
      MMF.tableUtils._popoverDismissBound = true;
      document.addEventListener('click', function (ce) {
        if (!ce.target.closest('#mmf-csv-ctx-menu')) {
          var m = document.getElementById('mmf-csv-ctx-menu');
          if (m) m.classList.remove('is-open');
        }
        if (!ce.target.closest('#mmf-table-cols-pop') && !ce.target.closest('.js-table-cols-btn')) {
          var cp = document.getElementById('mmf-table-cols-pop');
          if (cp) cp.classList.remove('is-open');
        }
        if (!ce.target.closest('#mmf-table-cell-pop') && !ce.target.closest('.js-cell-expand')) {
          var cl = document.getElementById('mmf-table-cell-pop');
          if (cl) cl.classList.remove('is-open');
        }
      });
      document.addEventListener('keydown', function (ke) {
        if (ke.key === 'Escape') {
          MMF.tableUtils.closeAllPopovers('');
        }
      });
    },

    showContextMenu: function (ev, items) {
      if (typeof document === 'undefined' || !document.body) return;
      MMF.tableUtils._ensurePopoverDismiss();
      MMF.tableUtils.closeAllPopovers('mmf-csv-ctx-menu');
      var menu = document.getElementById('mmf-csv-ctx-menu');
      if (!menu) {
        menu = document.createElement('div');
        menu.id = 'mmf-csv-ctx-menu';
        menu.className = 'mmf-context-menu';
        menu.setAttribute('role', 'menu');
        menu.style.position = 'fixed';
        menu.style.zIndex = '1100';
        document.body.appendChild(menu);
      }
      menu.innerHTML = items.map(function (it, idx) {
        if (it.sep) return '<div class="dropdown-sep"></div>';
        return '<button type="button" class="ctx-menu-item" data-csv-ctx-idx="' + idx + '"' + (it.disabled ? ' disabled' : '') + '>' + MMF.escapeHtml(it.label) + '</button>';
      }).join('');
      menu.onclick = function (ce) {
        var btn = ce.target.closest('.ctx-menu-item');
        if (!btn || btn.disabled) return;
        var idx = parseInt(btn.getAttribute('data-csv-ctx-idx'), 10);
        menu.classList.remove('is-open');
        if (items[idx] && typeof items[idx].run === 'function') items[idx].run();
      };
      var scale = MMF.getUiScale ? MMF.getUiScale() : 1;
      var x = Math.min(ev.clientX / scale, (window.innerWidth / scale) - 210);
      var y = Math.min(ev.clientY / scale, (window.innerHeight / scale) - (items.length * 30 + 20));
      menu.style.left = Math.max(6, Math.round(x)) + 'px';
      menu.style.top = Math.max(6, Math.round(y)) + 'px';
      menu.classList.add('is-open');
    },

    openColumnsPopover: function (anchorEl, opts) {
      if (typeof document === 'undefined' || !document.body || !anchorEl || !opts) return;
      MMF.tableUtils._ensurePopoverDismiss();
      MMF.tableUtils.closeAllPopovers('mmf-table-cols-pop');
      var pop = document.getElementById('mmf-table-cols-pop');
      if (!pop) {
        pop = document.createElement('div');
        pop.id = 'mmf-table-cols-pop';
        pop.className = 'mmf-table-popover mmf-cols-popover';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', 'Columnas visibles');
        document.body.appendChild(pop);
      }
      if (pop.classList.contains('is-open') && pop._anchorEl === anchorEl) {
        pop.classList.remove('is-open');
        pop._anchorEl = null;
        return;
      }
      pop._anchorEl = anchorEl;
      var headers = opts.headers || [];
      var filterQ = '';

      function renderPop() {
        var hiddenMap = typeof opts.getHiddenMap === 'function' ? (opts.getHiddenMap() || {}) : (opts.hiddenMap || {});
        var pinnedIdx = typeof opts.getPinnedColIdx === 'function' ? opts.getPinnedColIdx() : (typeof opts.pinnedColIdx === 'number' ? opts.pinnedColIdx : -1);
        var visibleCount = 0;
        for (var v = 0; v < headers.length; v++) {
          if (!hiddenMap[v]) visibleCount += 1;
        }
        var hiddenCount = headers.length - visibleCount;
        var qLow = filterQ.trim().toLowerCase();
        var itemsHtml = '';
        for (var i = 0; i < headers.length; i++) {
          var hName = String(headers[i] || ('Col ' + (i + 1)));
          if (qLow && hName.toLowerCase().indexOf(qLow) === -1) continue;
          var isVis = !hiddenMap[i];
          var isPinned = pinnedIdx === i;
          var disableUncheck = isVis && visibleCount <= 1;
          itemsHtml +=
            '<div class="mmf-cols-pop-row">' +
            '<label class="mmf-cols-pop-chk">' +
            '<input type="checkbox" class="js-col-pop-toggle" data-col-idx="' + i + '"' + (isVis ? ' checked' : '') + (disableUncheck ? ' disabled' : '') + '>' +
            '<span class="mmf-cols-pop-name" title="' + MMF.escapeHtml(hName) + '">' + MMF.escapeHtml(hName) + '</span>' +
            '</label>' +
            '<button type="button" class="mmf-cols-pop-pin js-col-pop-pin' + (isPinned ? ' is-active' : '') + '" data-col-idx="' + i + '" title="' + (isPinned ? 'Desfijar columna' : 'Fijar columna a la izquierda') + '" aria-label="Fijar columna">' +
            (MMF.icons && MMF.icons.pin ? (isPinned ? MMF.icons.pinFilled : MMF.icons.pin) : '📌') +
            '</button>' +
            '</div>';
        }
        var searchHtml = headers.length >= 6
          ? '<input type="text" class="input input-sm mmf-cols-pop-search js-col-pop-search" placeholder="Filtrar columnas..." value="' + MMF.escapeHtml(filterQ) + '">'
          : '';
        pop.innerHTML =
          '<div class="mmf-cols-pop-head">' +
          '<span>Columnas (' + visibleCount + '/' + headers.length + ')</span>' +
          (hiddenCount > 0 ? '<button type="button" class="mmf-cols-pop-all js-col-pop-all">Mostrar todas</button>' : '') +
          '</div>' +
          searchHtml +
          '<div class="mmf-cols-pop-list">' + (itemsHtml || '<div class="mmf-cols-pop-empty">Sin coincidencias</div>') + '</div>';

        var sInp = pop.querySelector('.js-col-pop-search');
        if (sInp) {
          sInp.oninput = function () {
            filterQ = sInp.value;
            var pos = sInp.selectionStart;
            renderPop();
            var nextInp = pop.querySelector('.js-col-pop-search');
            if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
          };
        }
      }

      renderPop();

      pop.onclick = function (ce) {
        ce.stopPropagation();
        var allBtn = ce.target.closest('.js-col-pop-all');
        if (allBtn) {
          if (typeof opts.onShowAll === 'function') opts.onShowAll();
          renderPop();
          return;
        }
        var pinBtn = ce.target.closest('.js-col-pop-pin');
        if (pinBtn) {
          var pIdx = parseInt(pinBtn.getAttribute('data-col-idx'), 10);
          if (typeof opts.onTogglePin === 'function') opts.onTogglePin(pIdx);
          renderPop();
          return;
        }
      };
      pop.onchange = function (ce) {
        var chk = ce.target.closest('.js-col-pop-toggle');
        if (!chk) return;
        var cIdx = parseInt(chk.getAttribute('data-col-idx'), 10);
        if (typeof opts.onToggleCol === 'function') opts.onToggleCol(cIdx, chk.checked);
        renderPop();
      };

      var rect = anchorEl.getBoundingClientRect();
      var scale = MMF.getUiScale ? MMF.getUiScale() : 1;
      var left = Math.min(rect.left / scale, (window.innerWidth / scale) - 245);
      var top = (rect.bottom / scale) + 4;
      if (top + 260 > window.innerHeight / scale) {
        top = Math.max(8, (rect.top / scale) - 250);
      }
      pop.style.left = Math.max(6, Math.round(left)) + 'px';
      pop.style.top = Math.round(top) + 'px';
      pop.classList.add('is-open');
    },

    openCellPopover: function (anchorEl, colName, fullValue, onToast) {
      if (typeof document === 'undefined' || !document.body || !anchorEl) return;
      MMF.tableUtils._ensurePopoverDismiss();
      MMF.tableUtils.closeAllPopovers('mmf-table-cell-pop');
      var pop = document.getElementById('mmf-table-cell-pop');
      if (!pop) {
        pop = document.createElement('div');
        pop.id = 'mmf-table-cell-pop';
        pop.className = 'mmf-table-popover mmf-cell-popover';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', 'Contenido completo de celda');
        document.body.appendChild(pop);
      }
      var valStr = String(fullValue === null || fullValue === undefined ? '' : fullValue);
      pop.innerHTML =
        '<div class="mmf-cell-pop-head">' +
        '<span class="mmf-cell-pop-title">' + MMF.escapeHtml(colName || 'Celda') + ' · ' + valStr.length + ' car.</span>' +
        '<div class="mmf-cell-pop-actions">' +
        '<button type="button" class="btn btn-xs js-cell-pop-copy">Copiar</button>' +
        '<button type="button" class="btn btn-xs js-cell-pop-close" aria-label="Cerrar">✕</button>' +
        '</div>' +
        '</div>' +
        '<pre class="mmf-cell-pop-body mono">' + MMF.escapeHtml(valStr) + '</pre>';
      pop.onclick = function (ce) {
        ce.stopPropagation();
        if (ce.target.closest('.js-cell-pop-close')) {
          pop.classList.remove('is-open');
          return;
        }
        if (ce.target.closest('.js-cell-pop-copy')) {
          MMF.copyToClipboard(valStr).then(function () {
            if (typeof onToast === 'function') onToast('Celda copiada');
          });
        }
      };
      var rect = anchorEl.getBoundingClientRect();
      var scale = MMF.getUiScale ? MMF.getUiScale() : 1;
      var left = Math.min(rect.left / scale, (window.innerWidth / scale) - 380);
      var top = (rect.bottom / scale) + 4;
      if (top + 240 > window.innerHeight / scale) {
        top = Math.max(8, (rect.top / scale) - 220);
      }
      pop.style.left = Math.max(6, Math.round(left)) + 'px';
      pop.style.top = Math.round(top) + 'px';
      pop.classList.add('is-open');
    },

    attachColumnResize: function (rootEl) {
      if (!rootEl || rootEl._mmfColResizeBound) return;
      rootEl._mmfColResizeBound = true;
      rootEl.addEventListener('mousedown', function (e) {
        var handle = e.target.closest('.mmf-col-resizer');
        if (!handle) return;
        var th = handle.closest('th');
        if (!th) return;
        e.preventDefault();
        e.stopPropagation();
        var startX = e.clientX;
        var scale = MMF.getUiScale ? MMF.getUiScale() : 1;
        var startW = th.getBoundingClientRect().width / scale;
        document.body.classList.add('is-col-resizing');
        function onMove(me) {
          var dx = (me.clientX - startX) / scale;
          var nextW = Math.max(48, Math.min(720, Math.round(startW + dx)));
          th.style.width = nextW + 'px';
          th.style.minWidth = nextW + 'px';
          th.style.maxWidth = nextW + 'px';
        }
        function onUp() {
          document.body.classList.remove('is-col-resizing');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          rootEl._mmfJustResizedAt = Date.now();
        }
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
      rootEl.addEventListener('dblclick', function (e) {
        var handle = e.target.closest('.mmf-col-resizer');
        if (!handle) return;
        var th = handle.closest('th');
        if (!th) return;
        e.preventDefault();
        e.stopPropagation();
        th.style.width = '';
        th.style.minWidth = '';
        th.style.maxWidth = '';
      });
    }
  };

  function splitTopLevelMap(inner) {
    var out = [];
    var start = 0;
    var brace = 0;
    var bracket = 0;
    var inQuote = '';
    for (var i = 0; i < inner.length; i++) {
      var ch = inner.charAt(i);
      if (inQuote) {
        if (ch === inQuote && inner.charAt(i - 1) !== '\\') inQuote = '';
      } else if ((ch === '"' || ch === "'") && MMF.isOpeningQuote(inner, i)) {
        inQuote = ch;
      } else if (ch === '{') {
        brace += 1;
      } else if (ch === '}') {
        if (brace > 0) brace -= 1;
      } else if (ch === '[') {
        bracket += 1;
      } else if (ch === ']') {
        if (bracket > 0) bracket -= 1;
      } else if (ch === ',' && brace === 0 && bracket === 0) {
        out.push(inner.slice(start, i).trim());
        start = i + 1;
      }
    }
    var last = inner.slice(start).trim();
    if (last) out.push(last);
    return out;
  }

  MMF.parseNestedKvMap = function (rawVal) {
    if (typeof rawVal !== 'string') return null;
    var s = rawVal.trim();
    if (s.length < 10 || s.charAt(0) !== '{' || s.charAt(s.length - 1) !== '}') return null;
    if (s.indexOf('=') === -1) return null;
    var inner = s.slice(1, -1).trim();
    if (!inner) return null;
    var hasNestedBrace = inner.indexOf('{') !== -1;
    var rawEntries = splitTopLevelMap(inner);
    if (rawEntries.length < 1) return null;
    if (!hasNestedBrace && rawEntries.length < 2) return null;

    var entries = [];
    var isPlSql = false;
    var parsedAny = false;
    for (var i = 0; i < rawEntries.length; i++) {
      var ent = rawEntries[i];
      if (ent === '...' || ent === '…') {
        entries.push({ ellipsis: true });
        continue;
      }
      var eq = ent.indexOf('=');
      if (eq <= 0) return null;
      parsedAny = true;
      var k = ent.slice(0, eq).trim();
      var v = ent.slice(eq + 1).trim();
      if (v.charAt(0) === '{' && v.charAt(v.length - 1) === '}') {
        var vInner = v.slice(1, -1).trim();
        if (vInner === '...' || vInner === '…') {
          entries.push({ key: k, value: '{…}', isEllipsisVal: true, isPlSqlParam: false });
          continue;
        }
        var subEntries = splitTopLevelMap(vInner);
        var subMap = {};
        var allKv = subEntries.length > 0;
        for (var j = 0; j < subEntries.length; j++) {
          var se = subEntries[j];
          var seq = se.indexOf('=');
          if (seq <= 0) { allKv = false; break; }
          subMap[se.slice(0, seq).trim().toUpperCase()] = se.slice(seq + 1).trim();
        }
        if (allKv && ('VALUE' in subMap) && ('SQLTYPE' in subMap || 'ISNULL' in subMap)) {
          isPlSql = true;
          var isNullFlag = String(subMap.ISNULL || '').toLowerCase() === 'true' || subMap.VALUE === 'NULL';
          entries.push({
            key: k,
            value: isNullFlag ? 'NULL' : subMap.VALUE,
            isNull: isNullFlag,
            sqlType: subMap.SQLTYPE || '',
            isPlSqlParam: true
          });
          continue;
        }
      }
      entries.push({ key: k, value: v, isPlSqlParam: false });
    }
    if (!parsedAny) return null;
    return { isPlSql: isPlSql, entries: entries };
  };

  MMF.extractNestedKvMapsFromText = function (rawLine) {
    var out = [];
    if (typeof rawLine !== 'string' || rawLine.indexOf('=') === -1 || rawLine.indexOf('{') === -1) return out;
    var re = /([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*\{/g;
    var m;
    while ((m = re.exec(rawLine)) !== null) {
      var braceStart = re.lastIndex - 1;
      var bDepth = 0;
      var inQ = '';
      var endIdx = -1;
      for (var i = braceStart; i < rawLine.length; i++) {
        var ch = rawLine.charAt(i);
        if (inQ) {
          if (ch === inQ && rawLine.charAt(i - 1) !== '\\') inQ = '';
        } else if ((ch === '"' || ch === "'") && MMF.isOpeningQuote(rawLine, i)) {
          inQ = ch;
        } else if (ch === '{') {
          bDepth += 1;
        } else if (ch === '}') {
          bDepth -= 1;
          if (bDepth === 0) { endIdx = i; break; }
        }
      }
      if (endIdx !== -1) {
        var mapVal = rawLine.slice(braceStart, endIdx + 1);
        var parsed = MMF.parseNestedKvMap(mapVal);
        if (parsed) {
          out.push({ key: m[1], raw: mapVal, parsed: parsed });
          re.lastIndex = endIdx + 1;
        }
      }
    }
    return out;
  };

  var _lcCacheText = null;
  var _lcCacheStarts = null;

  MMF.lineColFromOffset = function (fullText, offset) {
    if (!fullText || offset <= 0) return { line: 1, col: 1 };
    var len = fullText.length;
    var limit = offset > len ? len : offset;
    if (fullText !== _lcCacheText) {
      var starts = [0];
      var idx = 0;
      while ((idx = fullText.indexOf('\n', idx)) !== -1) {
        idx += 1;
        starts.push(idx);
      }
      _lcCacheText = fullText;
      _lcCacheStarts = starts;
    }
    var arr = _lcCacheStarts;
    var lo = 0;
    var hi = arr.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >>> 1;
      if (arr[mid] <= limit) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    var lineIdx = hi < 0 ? 0 : hi;
    return { line: lineIdx + 1, col: limit - arr[lineIdx] + 1 };
  };

  MMF.copyToClipboard = function (text) {
    var str = text === undefined || text === null ? '' : String(text);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(str).then(
        function () {
          return true;
        },
        function () {
          return !!fallbackCopy(str);
        }
      );
    }
    return Promise.resolve(!!fallbackCopy(str));
  };

  MMF.flashCopyFeedback = function (el, durationMs) {
    if (!el || !el.classList) return;
    var ms = durationMs || 900;
    if (el._mmfCopyTimer) {
      clearTimeout(el._mmfCopyTimer);
      el._mmfCopyTimer = null;
    }
    el.classList.remove('is-copied');
    if (typeof el.offsetWidth === 'number') {
      void el.offsetWidth;
    }
    el.classList.add('is-copied');
    el._mmfCopyTimer = setTimeout(function () {
      el._mmfCopyTimer = null;
      if (el.classList) el.classList.remove('is-copied');
    }, ms);
  };

  MMF.copyWithFeedback = function (text, okMsg, toastFn) {
    return MMF.copyToClipboard(text).then(function (ok) {
      if (typeof toastFn === 'function') {
        toastFn(ok ? okMsg : 'No se pudo copiar al portapapeles');
      }
      return ok;
    });
  };

  MMF.bindModalFocusTrap = function (modalEl) {
    if (!modalEl || modalEl.getAttribute('data-mmf-trap') === '1') return;
    modalEl.setAttribute('data-mmf-trap', '1');
    var lastFocused = null;
    var FOCUSABLE_SEL = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    function getVisibleFocusable() {
      var list = modalEl.querySelectorAll(FOCUSABLE_SEL);
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        if (el.offsetParent !== null && !el.hidden) out.push(el);
      }
      return out;
    }

    var mo = typeof MutationObserver === 'function' ? new MutationObserver(function () {
      var isOpen = modalEl.classList.contains('is-open');
      if (isOpen) {
        if (!lastFocused && document.activeElement && !modalEl.contains(document.activeElement)) {
          lastFocused = document.activeElement;
        }
      } else if (lastFocused) {
        var target = lastFocused;
        lastFocused = null;
        if (typeof target.focus === 'function' && document.body.contains(target)) {
          setTimeout(function () {
            try { target.focus(); } catch (e) { /* ignore */ }
          }, 0);
        }
      }
    }) : null;
    if (mo) {
      mo.observe(modalEl, { attributes: true, attributeFilter: ['class'] });
    }

    modalEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab' || !modalEl.classList.contains('is-open')) return;
      var items = getVisibleFocusable();
      if (items.length === 0) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !modalEl.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !modalEl.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    });
  };

  function fallbackCopy(str) {
    try {
      var ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  MMF.downloadFile = function (filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  };

  /**
   * Renders line numbers in a gutter for a soft-wrapped textarea: each logical
   * line number gets the height of its wrapped visual block so the numbers stay
   * aligned with the text. Falls back to plain numbering for huge inputs.
   */
  var WRAP_GUTTER_MAX_LINES = 5000;
  var WRAP_GUTTER_MAX_CHARS = 400000;
  MMF.renderWrappedGutter = function (gutter, textarea) {
    if (!gutter || !textarea || typeof document === 'undefined') return false;
    var value = String(textarea.value || '').replace(/\r\n?/g, '\n');
    var lines = value.split('\n');
    if (lines.length > WRAP_GUTTER_MAX_LINES || value.length > WRAP_GUTTER_MAX_CHARS || !global.getComputedStyle) {
      return false;
    }
    var cs = global.getComputedStyle(textarea);
    var padL = parseFloat(cs.paddingLeft) || 0;
    var padR = parseFloat(cs.paddingRight) || 0;
    var contentW = (textarea.clientWidth || 0) - padL - padR;
    if (contentW <= 0) return false;
    var lineH = parseFloat(cs.lineHeight) || ((parseFloat(cs.fontSize) || 13) * 1.4);

    var mirror = textarea._mmfWrapMirror;
    if (!mirror || !mirror.parentNode) {
      mirror = document.createElement('div');
      mirror.setAttribute('aria-hidden', 'true');
      mirror.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;pointer-events:none;' +
        'box-sizing:content-box;padding:0;border:0;margin:0;overflow:hidden;height:auto;';
      document.body.appendChild(mirror);
      textarea._mmfWrapMirror = mirror;
    }
    var ms = mirror.style;
    ms.width = contentW + 'px';
    ms.fontFamily = cs.fontFamily;
    ms.fontSize = cs.fontSize;
    ms.fontWeight = cs.fontWeight;
    ms.fontStyle = cs.fontStyle;
    ms.lineHeight = cs.lineHeight;
    ms.letterSpacing = cs.letterSpacing;
    ms.wordSpacing = cs.wordSpacing;
    ms.tabSize = cs.tabSize;
    ms.MozTabSize = cs.tabSize;
    ms.whiteSpace = 'pre-wrap';
    ms.overflowWrap = cs.overflowWrap || 'break-word';
    ms.wordBreak = cs.wordBreak || 'normal';

    var frag = document.createDocumentFragment();
    for (var i = 0; i < lines.length; i++) {
      var d = document.createElement('div');
      d.textContent = lines[i] || '\u200b';
      frag.appendChild(d);
    }
    mirror.textContent = '';
    mirror.appendChild(frag);

    var html = new Array(lines.length);
    var kids = mirror.children;
    for (var j = 0; j < kids.length; j++) {
      var h = kids[j].getBoundingClientRect().height || lineH;
      if (h < lineH) h = lineH;
      html[j] = '<div style="height:' + h.toFixed(2) + 'px">' + (j + 1) + '</div>';
    }
    mirror.textContent = '';
    gutter.innerHTML = html.join('');
    gutter.scrollTop = textarea.scrollTop;
    return true;
  };

  MMF.countLines = function (str) {
    if (!str) return 0;
    var s = String(str);
    var count = 1;
    var len = s.length;
    for (var i = 0; i < len; i++) {
      var code = s.charCodeAt(i);
      if (code === 10) {
        count += 1;
      } else if (code === 13) {
        count += 1;
        if (i + 1 < len && s.charCodeAt(i + 1) === 10) i += 1;
      }
    }
    return count;
  };

  MMF.csvEscape = function (value, delimiter) {
    if (value === null || value === undefined) return '';
    var delim = delimiter || ',';
    var s = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (s.indexOf('"') !== -1 || s.indexOf(delim) !== -1 || s.indexOf('\n') !== -1 || s.indexOf('\r') !== -1) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  };

  MMF.truncate = function (str, maxLen) {
    var s = String(str || '');
    var limit = maxLen || 60;
    if (s.length <= limit) return s;
    return s.slice(0, limit - 1) + '…';
  };

  MMF.buildHighlightRegex = function (query, options) {
    if (query === null || query === undefined) return null;
    var q = String(query);
    if (!q.trim()) return null;
    var opts = options || {};
    var pattern = opts.useRegex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi');
    } catch (e) {
      return null;
    }
  };

  MMF.highlightTextHtml = function (text, query, options) {
    var str = text === null || text === undefined ? '' : String(text);
    var regex = MMF.buildHighlightRegex(query, options);
    if (!regex) return MMF.escapeHtml(str);

    regex.lastIndex = 0;
    var out = '';
    var lastIdx = 0;
    var count = 0;
    var m;
    while ((m = regex.exec(str)) !== null && count < 200) {
      if (m[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      if (m.index > lastIdx) {
        out += MMF.escapeHtml(str.slice(lastIdx, m.index));
      }
      out += '<mark class="mmf-mark">' + MMF.escapeHtml(m[0]) + '</mark>';
      lastIdx = m.index + m[0].length;
      count += 1;
    }
    if (lastIdx < str.length) {
      out += MMF.escapeHtml(str.slice(lastIdx));
    }
    return count === 0 ? MMF.escapeHtml(str) : out;
  };

  MMF.clearDomMarks = function (container, selector) {
    if (!container) return;
    var sel = selector || 'mark.mmf-mark';
    var marks = container.querySelectorAll(sel);
    if (!marks || marks.length === 0) return;
    var parents = new Set();
    for (var i = 0; i < marks.length; i++) {
      var mark = marks[i];
      var parent = mark.parentNode;
      if (!parent) continue;
      parents.add(parent);
      parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    }
    parents.forEach(function (p) {
      if (typeof p.normalize === 'function') p.normalize();
    });
  };

  MMF.applyDomMarks = function (rootEl, regex, skipSelector) {
    var created = [];
    if (!rootEl || !regex) return created;
    var skip = skipSelector || '.mmf-ln, button, .mmf-summary, .mmf-inline-badge, .mmf-embed-header, mark';
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null, false);
    var textNodes = [];
    var node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue) continue;
      var parent = node.parentElement;
      if (!parent) continue;
      if (skip && parent.closest(skip)) continue;
      textNodes.push(node);
    }

    for (var i = 0; i < textNodes.length; i++) {
      var tNode = textNodes[i];
      var str = tNode.nodeValue;
      regex.lastIndex = 0;
      var frag = null;
      var lastIdx = 0;
      var count = 0;
      var m;
      while ((m = regex.exec(str)) !== null && count < 200) {
        if (m[0].length === 0) {
          regex.lastIndex += 1;
          continue;
        }
        if (!frag) frag = document.createDocumentFragment();
        if (m.index > lastIdx) {
          frag.appendChild(document.createTextNode(str.slice(lastIdx, m.index)));
        }
        var mark = document.createElement('mark');
        mark.className = 'mmf-mark';
        mark.textContent = m[0];
        frag.appendChild(mark);
        created.push(mark);
        lastIdx = m.index + m[0].length;
        count += 1;
      }
      if (frag) {
        if (lastIdx < str.length) {
          frag.appendChild(document.createTextNode(str.slice(lastIdx)));
        }
        if (tNode.parentNode) {
          tNode.parentNode.replaceChild(frag, tNode);
        }
      }
    }
    return created;
  };

  MMF.findTextRanges = function (container, query, opts) {
    var result = { ranges: [], totalCount: 0, capped: false };
    if (!container || typeof query !== 'string' || !query) return result;
    var o = opts || {};
    var skip = o.skipSelector !== undefined
      ? o.skipSelector
      : '.mmf-ln, button, .mmf-summary, .mmf-inline-badge, .mmf-embed-header, .mmf-csv-hdr-actions, .mmf-csv-audit-panel';
    var maxRanges = typeof o.maxRanges === 'number' && o.maxRanges > 0 ? o.maxRanges : 300;
    var caseSensitive = !!o.caseSensitive;
    var excl = o.excludeRange || null;
    var needle = caseSensitive ? query : query.toLowerCase();
    var nLen = needle.length;
    var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
    var tNode;

    while ((tNode = walker.nextNode())) {
      var str = tNode.nodeValue;
      if (!str || str.length < nLen) continue;
      var parent = tNode.parentElement;
      if (!parent) continue;
      if (skip && parent.closest(skip)) continue;

      var hay = caseSensitive ? str : str.toLowerCase();
      var idx = 0;
      while ((idx = hay.indexOf(needle, idx)) !== -1) {
        result.totalCount += 1;
        var isExcluded = excl &&
          excl.startContainer === tNode &&
          excl.endContainer === tNode &&
          excl.startOffset === idx &&
          excl.endOffset === idx + nLen;
        if (!isExcluded) {
          if (result.ranges.length < maxRanges) {
            try {
              var rg = document.createRange();
              rg.setStart(tNode, idx);
              rg.setEnd(tNode, idx + nLen);
              result.ranges.push(rg);
            } catch (e) { /* ignore invalid range */ }
          } else {
            result.capped = true;
          }
        }
        if (result.totalCount > maxRanges) {
          result.capped = true;
        }
        idx += nLen;
      }
    }
    return result;
  };

  MMF.largeTrace = (function () {
    var DEFAULT_MAX_BYTES = 1024 * 1024;
    var DEFAULT_MAX_LINES = 6000;
    var CHUNK_LINES = 300;

    function isLarge(text, opts) {
      var str = typeof text === 'string' ? text : '';
      var bytes = MMF.utf8ByteLength(str);
      var lines = str.length ? MMF.countLines(str) : 0;
      var maxBytes = opts && opts.maxBytes ? opts.maxBytes : DEFAULT_MAX_BYTES;
      var maxLines = opts && opts.maxLines ? opts.maxLines : DEFAULT_MAX_LINES;
      var bySize = bytes > maxBytes;
      var byLines = lines > maxLines;
      return {
        isLarge: bySize || byLines,
        bytes: bytes,
        lines: lines,
        reason: bySize ? 'size' : byLines ? 'lines' : ''
      };
    }

    function buildLineIndex(text) {
      if (!text) return [];
      var starts = [0];
      var pos = 0;
      while ((pos = text.indexOf('\n', pos)) !== -1) {
        pos += 1;
        starts.push(pos);
      }
      return starts;
    }

    function extractLine(text, starts, idx) {
      var startOff = starts[idx];
      var endOff = idx + 1 < starts.length ? starts[idx + 1] - 1 : text.length;
      if (endOff > startOff && text.charCodeAt(endOff - 1) === 13) {
        endOff -= 1;
      }
      return text.slice(startOff, endOff);
    }

    function getLineSlice(text, lineStarts, startLine1Based, count) {
      var str = typeof text === 'string' ? text : '';
      var starts = Array.isArray(lineStarts) && lineStarts.length > 0 ? lineStarts : buildLineIndex(str);
      var totalLines = starts.length;
      if (totalLines === 0) {
        return { startLine: 1, endLine: 0, totalLines: 0, lines: [], hasPrev: false, hasMore: false };
      }
      var start = Math.max(1, Math.min(totalLines, parseInt(startLine1Based, 10) || 1));
      var cnt = Math.max(1, parseInt(count, 10) || CHUNK_LINES);
      var end = Math.min(totalLines, start + cnt - 1);
      var lines = [];
      for (var i = start - 1; i < end; i++) {
        lines.push({
          lineNum: i + 1,
          text: extractLine(str, starts, i)
        });
      }
      return {
        startLine: start,
        endLine: end,
        totalLines: totalLines,
        lines: lines,
        hasPrev: start > 1,
        hasMore: end < totalLines
      };
    }

    function searchLines(text, lineStarts, query, opts) {
      var q = String(query || '');
      if (!q.trim() || !text) {
        return { matches: [], truncated: false, error: null };
      }
      var str = String(text);
      var starts = Array.isArray(lineStarts) && lineStarts.length > 0 ? lineStarts : buildLineIndex(str);
      var options = opts || {};
      var caseSensitive = !!options.caseSensitive;
      var useRegex = !!options.useRegex;
      var maxMatches = options.maxMatches > 0 ? options.maxMatches : 500;

      var regex = null;
      var needle = '';
      if (useRegex) {
        try {
          regex = new RegExp(q, caseSensitive ? '' : 'i');
        } catch (e) {
          return { matches: [], truncated: false, error: 'Regex inválida: ' + e.message };
        }
      } else {
        needle = caseSensitive ? q : q.toLowerCase();
      }

      var matches = [];
      var truncated = false;
      for (var i = 0; i < starts.length; i++) {
        var line = extractLine(str, starts, i);
        var col = -1;
        var len = 0;
        if (regex) {
          var m = regex.exec(line);
          if (m) {
            col = m.index + 1;
            len = m[0].length || 1;
          }
        } else {
          var hay = caseSensitive ? line : line.toLowerCase();
          var hit = hay.indexOf(needle);
          if (hit !== -1) {
            col = hit + 1;
            len = q.length;
          }
        }
        if (col !== -1) {
          if (matches.length >= maxMatches) {
            truncated = true;
            break;
          }
          matches.push({ lineNum: i + 1, col: col, length: len });
        }
      }

      return { matches: matches, truncated: truncated, error: null };
    }

    return {
      DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES,
      DEFAULT_MAX_LINES: DEFAULT_MAX_LINES,
      CHUNK_LINES: CHUNK_LINES,
      isLarge: isLarge,
      buildLineIndex: buildLineIndex,
      getLineSlice: getLineSlice,
      searchLines: searchLines
    };
  })();

  MMF.icons = {
    chevron: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M6 4l5 4-5 4V4z"/></svg>',
    copy: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="8" height="9" rx="1.5"/><path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2H11"/></svg>',
    diff: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3v10M2 5h4M2 11h4M12 3v10M10 8h4"/></svg>',
    history: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/></svg>',
    download: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7.5M5 7.5L8 10.5l3-3M2.5 12.5h11"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>',
    expand: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4-3 4 3M4 10l4 3 4-3"/></svg>',
    collapse: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3l4 3 4-3M4 13l4-3 4 3"/></svg>',
    search: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>',
    panelLeft: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="16" height="14" rx="2"/><rect x="2" y="3" width="6" height="14" rx="1" fill="currentColor" stroke="none"/></svg>',
    panelLeftOff: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="16" height="14" rx="2"/><line x1="7.5" y1="3.5" x2="7.5" y2="16.5"/></svg>',
    panelRight: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="16" height="14" rx="2"/><rect x="12" y="3" width="6" height="14" rx="1" fill="currentColor" stroke="none"/></svg>',
    panelRightOff: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="16" height="14" rx="2"/><line x1="12.5" y1="3.5" x2="12.5" y2="16.5"/></svg>',
    swap: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5h10M10.5 3l2.5 2.5-2.5 2.5M13 10.5H3M5.5 8L3 10.5 5.5 13"/></svg>',
    edit: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11.3 2.7l2 2L5.5 12.5H3.5v-2l7.8-7.8z"/></svg>',
    wrap: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M2.5 8h8.5a2 2 0 1 1 0 4H8.5M10 10.5L8.2 12l1.8 1.5M2.5 12h3.5"/></svg>',
    maximize: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>',
    minimize: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5V6H2.5M10 2.5V6h3.5M13.5 10H10v3.5M2.5 10H6v3.5"/></svg>',
    sliders: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M2.5 8h11M2.5 12h11"/><circle cx="5.5" cy="4" r="1.4" fill="var(--bg-panel)"/><circle cx="10.5" cy="8" r="1.4" fill="var(--bg-panel)"/><circle cx="6.5" cy="12" r="1.4" fill="var(--bg-panel)"/></svg>',
    star: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.4 4.4 13.3l.7-4.1-3-2.9 4.1-.6L8 2z"/></svg>',
    starFilled: '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1"><path d="M8 2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.4 4.4 13.3l.7-4.1-3-2.9 4.1-.6L8 2z"/></svg>',
    pin: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5l4 4-1 1-.8-.8-2.5 2.5.8 1.6-1.4 1.4-2-2L2.4 13.6l3.4-4.2-2-2L5.2 6l1.6.8 2.5-2.5-.8-.8 1-1z"/></svg>',
    pinFilled: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5l4 4-1 1-.8-.8-2.5 2.5.8 1.6-1.4 1.4-2-2L2.4 13.6l3.4-4.2-2-2L5.2 6l1.6.8 2.5-2.5-.8-.8 1-1z"/></svg>',
    folderOpen: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2 4.5A1.2 1.2 0 0 1 3.2 3.3h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.9v5.4a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.3V4.5z"/></svg>',
    chevronLeft: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 3.5L6 8l4.5 4.5"/></svg>',
    chevronRight: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 3.5L10 8l-4.5 4.5"/></svg>',
    lock: '<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.2" y="7" width="9.6" height="6.8" rx="1.5"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/></svg>',
    close: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    arrowUp: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"/></svg>',
    arrowDown: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>',
    notepad: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="2.2" width="10" height="11.6" rx="1.5"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3.2"/></svg>',
    undo: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M6.2 4.2L2.8 7.5l3.4 3.3"/><path d="M3 7.5h6.6a3.4 3.4 0 0 1 0 6.8H8.2"/></svg>',
    redo: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 4.2l3.4 3.3-3.4 3.3"/><path d="M13 7.5H6.4a3.4 3.4 0 0 0 0 6.8h1.4"/></svg>',
    format: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"><path d="M2.5 3.5h11M4.5 6.5h9M4.5 9.5h7M2.5 12.5h11"/></svg>',
    settings: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M13.1 9.6a1.1 1.1 0 0 0 .2 1.2l.1.1a1.3 1.3 0 1 1-1.9 1.9l-.1-.1a1.1 1.1 0 0 0-1.2-.2 1.1 1.1 0 0 0-.7 1v.2a1.3 1.3 0 1 1-2.6 0v-.1a1.1 1.1 0 0 0-.7-1 1.1 1.1 0 0 0-1.2.2l-.1.1a1.3 1.3 0 1 1-1.9-1.9l.1-.1a1.1 1.1 0 0 0 .2-1.2 1.1 1.1 0 0 0-1-.7h-.2a1.3 1.3 0 1 1 0-2.6h.1a1.1 1.1 0 0 0 1-.7 1.1 1.1 0 0 0-.2-1.2l-.1-.1a1.3 1.3 0 1 1 1.9-1.9l.1.1a1.1 1.1 0 0 0 1.2.2h.1a1.1 1.1 0 0 0 .6-1v-.2a1.3 1.3 0 1 1 2.6 0v.1a1.1 1.1 0 0 0 .7 1 1.1 1.1 0 0 0 1.2-.2l.1-.1a1.3 1.3 0 1 1 1.9 1.9l-.1.1a1.1 1.1 0 0 0-.2 1.2v.1a1.1 1.1 0 0 0 1 .6h.2a1.3 1.3 0 1 1 0 2.6h-.1a1.1 1.1 0 0 0-1 .7z"/></svg>'
  };

  /* Unified Custom Select Dropdown Widget */
  var _cselectGlobalsBound = false;

  MMF.clearFloatingMenuPos = function (menuEl) {
    if (!menuEl) return;
    menuEl.classList.remove('is-open');
    menuEl.classList.remove('dropdown-menu-up');
    menuEl.style.position = '';
    menuEl.style.top = '';
    menuEl.style.left = '';
    menuEl.style.right = '';
    menuEl.style.bottom = '';
    menuEl.style.zIndex = '';
  };

  MMF.getUiScale = function () {
    var v = parseFloat(document.documentElement.getAttribute('data-ui-scale'));
    return isFinite(v) && v > 0 ? v : 1;
  };

  MMF.positionFloatingMenu = function (triggerEl, menuEl, opts) {
    if (!triggerEl || !menuEl) return;
    var o = opts || {};
    var scale = MMF.getUiScale();
    menuEl.style.position = 'fixed';
    menuEl.style.right = 'auto';
    menuEl.style.bottom = 'auto';
    menuEl.style.zIndex = '1000';
    menuEl.style.top = '0px';
    menuEl.style.left = '0px';
    menuEl.classList.add('is-open');

    var rect = triggerEl.getBoundingClientRect();
    var rTop = rect.top / scale;
    var rBottom = rect.bottom / scale;
    var rLeft = rect.left / scale;
    var rRight = rect.right / scale;
    var menuW = menuEl.offsetWidth || 180;
    var menuH = menuEl.offsetHeight || 200;
    var vw = window.innerWidth / scale;
    var vh = window.innerHeight / scale;
    var margin = 8;

    var spaceBelow = vh - rBottom - margin;
    var spaceAbove = rTop - margin;
    var openUp = !!o.preferUp || (!o.preferDown && spaceBelow < menuH + 5 && spaceAbove > spaceBelow);

    var top = openUp ? (rTop - menuH - 5) : (rBottom + 5);
    top = Math.max(margin, Math.min(vh - menuH - margin, top));

    var alignRight = o.alignRight !== false;
    var left = alignRight ? (rRight - menuW) : rLeft;
    left = Math.max(margin, Math.min(vw - menuW - margin, left));

    menuEl.style.top = Math.round(top) + 'px';
    menuEl.style.left = Math.round(left) + 'px';
    menuEl.classList.toggle('dropdown-menu-up', openUp);
  };

  function closeOpenDropdownMenus() {
    var open = document.querySelectorAll('.dropdown-menu.is-open');
    for (var i = 0; i < open.length; i++) {
      MMF.clearFloatingMenuPos(open[i]);
      var wrap = open[i].closest('.dropdown-wrap');
      if (wrap) {
        var btn = wrap.querySelector('[aria-expanded="true"]');
        if (btn) btn.setAttribute('aria-expanded', 'false');
      }
    }
  }

  function bindCselectGlobals() {
    if (_cselectGlobalsBound) return;
    _cselectGlobalsBound = true;
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.mmf-cselect-wrap')) {
        var open = document.querySelectorAll('.mmf-cselect-menu.is-open');
        for (var i = 0; i < open.length; i++) {
          MMF.clearFloatingMenuPos(open[i]);
          var wrap = open[i].closest('.mmf-cselect-wrap');
          if (wrap) {
            var btn = wrap.querySelector('.mmf-cselect-btn');
            if (btn) btn.setAttribute('aria-expanded', 'false');
          }
        }
      }
    });
    document.addEventListener('scroll', function (e) {
      var target = e.target;
      var open = document.querySelectorAll('.mmf-cselect-menu.is-open, .mmf-csv-menu-wrap .dropdown-menu.is-open');
      for (var i = 0; i < open.length; i++) {
        if (target && (target === open[i] || (open[i].contains && open[i].contains(target)))) {
          continue;
        }
        MMF.clearFloatingMenuPos(open[i]);
        var wrap = open[i].closest('.dropdown-wrap');
        if (wrap) {
          var btn = wrap.querySelector('[aria-expanded="true"]');
          if (btn) btn.setAttribute('aria-expanded', 'false');
        }
      }
    }, { capture: true, passive: true });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var open = document.querySelector('.mmf-cselect-menu.is-open');
        if (open) {
          var wrap = open.closest('.mmf-cselect-wrap');
          var btn = wrap ? wrap.querySelector('.mmf-cselect-btn') : null;
          MMF.clearFloatingMenuPos(open);
          if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            btn.focus();
          }
        }
      }
    });
  }

  MMF.syncCustomSelect = function (selectEl) {
    if (!selectEl || !selectEl._mmfCselect) return;
    var ref = selectEl._mmfCselect;
    var wrap = ref.wrap;
    var btn = ref.btn;
    var labelEl = ref.labelEl;
    var menu = ref.menu;

    wrap.hidden = !!selectEl.hidden;
    btn.disabled = !!selectEl.disabled;
    btn.title = selectEl.title || '';

    var selOpt = selectEl.selectedIndex >= 0 ? selectEl.options[selectEl.selectedIndex] : null;
    labelEl.textContent = selOpt ? selOpt.textContent : '';

    var frag = document.createDocumentFragment();
    var children = selectEl.children;
    var groupCount = 0;

    function buildOptionBtn(opt) {
      var isSel = opt.value === selectEl.value && !opt.disabled && (selectEl.selectedIndex >= 0 ? selectEl.options[selectEl.selectedIndex] === opt : false);
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'dropdown-item mmf-cselect-item' + (isSel ? ' is-selected' : '');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', isSel ? 'true' : 'false');
      item.disabled = !!opt.disabled;
      if (opt.title) item.title = opt.title;
      item.innerHTML =
        '<span class="mmf-cselect-item-text">' + MMF.escapeHtml(opt.textContent || '') + '</span>' +
        (isSel ? '<span class="mmf-cselect-check" aria-hidden="true">✓</span>' : '');
      item.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (opt.disabled) return;
        selectEl.value = opt.value;
        MMF.syncCustomSelect(selectEl);
        MMF.clearFloatingMenuPos(menu);
        btn.setAttribute('aria-expanded', 'false');
        var evt;
        try {
          evt = new Event('change', { bubbles: true });
        } catch (err) {
          evt = document.createEvent('Event');
          evt.initEvent('change', true, false);
        }
        selectEl.dispatchEvent(evt);
      });
      return item;
    }

    for (var i = 0; i < children.length; i++) {
      var ch = children[i];
      if (ch.tagName === 'OPTGROUP') {
        if (groupCount > 0) {
          var sep = document.createElement('div');
          sep.className = 'dropdown-sep';
          frag.appendChild(sep);
        }
        var title = document.createElement('div');
        title.className = 'dropdown-group-title';
        title.textContent = ch.label || '';
        frag.appendChild(title);
        var opts = ch.children;
        for (var j = 0; j < opts.length; j++) {
          if (opts[j].tagName === 'OPTION') frag.appendChild(buildOptionBtn(opts[j]));
        }
        groupCount += 1;
      } else if (ch.tagName === 'OPTION') {
        frag.appendChild(buildOptionBtn(ch));
      }
    }

    menu.innerHTML = '';
    menu.appendChild(frag);
  };

  MMF.enhanceSelect = function (selectEl, options) {
    if (!selectEl) return null;
    if (selectEl._mmfCselect) {
      MMF.syncCustomSelect(selectEl);
      return selectEl._mmfCselect.wrap;
    }
    bindCselectGlobals();
    var opts = options || {};

    selectEl.classList.add('mmf-native-select-hidden');
    selectEl.setAttribute('tabindex', '-1');
    selectEl.setAttribute('aria-hidden', 'true');

    var wrap = document.createElement('div');
    wrap.className = 'dropdown-wrap mmf-cselect-wrap' + (opts.wrapClass ? ' ' + opts.wrapClass : '');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mmf-cselect-btn' + (opts.btnClass ? ' ' + opts.btnClass : ' btn');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (selectEl.getAttribute('aria-label')) {
      btn.setAttribute('aria-label', selectEl.getAttribute('aria-label'));
    }

    var labelEl = document.createElement('span');
    labelEl.className = 'mmf-cselect-label';
    var caret = document.createElement('span');
    caret.className = 'dropdown-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = '▾';
    btn.appendChild(labelEl);
    btn.appendChild(caret);

    var menu = document.createElement('div');
    menu.className = 'dropdown-menu mmf-cselect-menu' + (opts.menuClass ? ' ' + opts.menuClass : '');
    menu.setAttribute('role', 'listbox');

    wrap.appendChild(btn);
    wrap.appendChild(menu);
    if (selectEl.parentNode) {
      selectEl.parentNode.insertBefore(wrap, selectEl.nextSibling);
    }

    selectEl._mmfCselect = { wrap: wrap, btn: btn, labelEl: labelEl, menu: menu, direction: opts.direction || 'auto' };

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var wasOpen = menu.classList.contains('is-open');
      closeOpenDropdownMenus();
      if (!wasOpen) {
        MMF.syncCustomSelect(selectEl);
        MMF.positionFloatingMenu(btn, menu, {
          alignRight: menu.classList.contains('dropdown-menu-right'),
          preferUp: opts.direction === 'up',
          preferDown: opts.direction === 'down'
        });
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    btn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!menu.classList.contains('is-open')) btn.click();
        var items = menu.querySelectorAll('.mmf-cselect-item:not(:disabled)');
        if (items.length > 0) {
          var idx = e.key === 'ArrowDown' ? 0 : items.length - 1;
          items[idx].focus();
        }
      }
    });

    menu.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var items = Array.prototype.slice.call(menu.querySelectorAll('.mmf-cselect-item:not(:disabled)'));
        if (items.length === 0) return;
        var curIdx = items.indexOf(document.activeElement);
        var nextIdx = e.key === 'ArrowDown'
          ? (curIdx + 1) % items.length
          : (curIdx - 1 + items.length) % items.length;
        items[nextIdx].focus();
      }
    });

    MMF.syncCustomSelect(selectEl);
    return wrap;
  };

  /**
   * Adds directional fade cues (and a full-text hover tooltip) on search inputs
   * whenever the query overflows the visible input width.
   */
  MMF.syncInputOverflowCue = function (inp) {
    if (!inp || !inp.classList) return;
    var hasOverflow = inp.scrollWidth > inp.clientWidth + 1;
    var left = hasOverflow && inp.scrollLeft > 1;
    var right = hasOverflow && (inp.scrollLeft + inp.clientWidth < inp.scrollWidth - 1);
    inp.classList.toggle('has-overflow-left', left);
    inp.classList.toggle('has-overflow-right', right);
    if (hasOverflow) {
      inp.setAttribute('data-mmf-ov-title', '1');
      inp.title = inp.value;
    } else if (inp.getAttribute('data-mmf-ov-title') === '1') {
      inp.removeAttribute('data-mmf-ov-title');
      inp.removeAttribute('title');
    }
  };

  if (typeof document !== 'undefined' && document.addEventListener) {
    var _onOvEvt = function (e) {
      var t = e && e.target;
      if (!t || !t.matches || !t.matches('.search-box-input, .viewer-find-input')) return;
      MMF.syncInputOverflowCue(t);
    };
    ['input', 'keyup', 'scroll', 'focus', 'blur'].forEach(function (evName) {
      document.addEventListener(evName, _onOvEvt, true);
    });
  }
})(window);
