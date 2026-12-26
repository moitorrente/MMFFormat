(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  var STORAGE_KEY = 'mmfformat_sp_recipes_v1';
  var MAX_SAVED_RECIPES = 20;
  var MAX_STEPS = 12;
  var _stepSeq = 1;

  function nextStepId() {
    _stepSeq += 1;
    return 'st_' + _stepSeq;
  }

  function countTextLines(str) {
    if (!str) return 0;
    return String(str).replace(/\r\n?/g, '\n').split('\n').length;
  }

  /* ---------------------------------------------------------------
   * Built-in starter recipes (simple & practical)
   * --------------------------------------------------------------- */
  var BUILTIN_RECIPES = [
    {
      id: 'builtin_clean_list',
      name: 'Lista limpia y ordenada',
      builtin: true,
      steps: [
        { type: 'clean', enabled: true, action: 'trim' },
        { type: 'clean', enabled: true, action: 'rm-empty' },
        { type: 'clean', enabled: true, action: 'dedupe' },
        { type: 'sort', enabled: true, mode: 'asc' }
      ]
    },
    {
      id: 'builtin_err_sql_in',
      name: 'IDs de errores → SQL IN',
      builtin: true,
      steps: [
        { type: 'filter', enabled: true, mode: 'keep', query: 'ERROR', useRegex: false, caseSensitive: false },
        { type: 'extract', enabled: true, mode: 'regex', pattern: 'ID=([A-Za-z0-9_-]+)', start: '', end: '', dropNoMatch: true },
        { type: 'clean', enabled: true, action: 'dedupe' },
        { type: 'sort', enabled: true, mode: 'asc' },
        { type: 'join', enabled: true, mode: 'sql-in', sep: ', ' }
      ]
    },
    {
      id: 'builtin_freq_summary',
      name: 'Resumen de frecuencias',
      builtin: true,
      steps: [
        { type: 'clean', enabled: true, action: 'trim' },
        { type: 'clean', enabled: true, action: 'rm-empty' },
        { type: 'freq', enabled: true }
      ]
    },
    {
      id: 'builtin_csv_col_sql_in',
      name: 'Columna CSV → SQL IN',
      builtin: true,
      steps: [
        { type: 'slice', enabled: true, mode: 'skip', count: 1 },
        { type: 'column', enabled: true, col: 1, sep: ';' },
        { type: 'clean', enabled: true, action: 'rm-empty' },
        { type: 'clean', enabled: true, action: 'dedupe' },
        { type: 'join', enabled: true, mode: 'sql-in', sep: ', ' }
      ]
    },
    {
      id: 'builtin_commas_to_lines',
      name: 'Lista por comas → líneas únicas',
      builtin: true,
      steps: [
        { type: 'split', enabled: true, sep: ',' },
        { type: 'clean', enabled: true, action: 'trim' },
        { type: 'clean', enabled: true, action: 'rm-empty' },
        { type: 'clean', enabled: true, action: 'dedupe' },
        { type: 'sort', enabled: true, mode: 'asc' }
      ]
    },
    {
      id: 'builtin_cols_update',
      name: 'Columnas → SQL UPDATE',
      builtin: true,
      steps: [
        { type: 'clean', enabled: true, action: 'rm-empty' },
        { type: 'template', enabled: true, tpl: "UPDATE TABLA SET CAMPO = '{{2|sql}}' WHERE ID = '{{1|sql}}';", sep: 'auto' }
      ]
    }
  ];

  function createDefaultStep(type) {
    var id = nextStepId();
    if (type === 'filter') {
      return { id: id, type: 'filter', enabled: true, mode: 'keep', query: '', useRegex: false, caseSensitive: false };
    }
    if (type === 'extract') {
      return { id: id, type: 'extract', enabled: true, mode: 'between', start: 'ID=', end: ',', pattern: 'ID=([A-Za-z0-9_-]+)', dropNoMatch: true };
    }
    if (type === 'column') {
      return { id: id, type: 'column', enabled: true, col: 1, sep: 'auto' };
    }
    if (type === 'split') {
      return { id: id, type: 'split', enabled: true, sep: ',' };
    }
    if (type === 'slice') {
      return { id: id, type: 'slice', enabled: true, mode: 'skip', count: 1 };
    }
    if (type === 'replace') {
      return { id: id, type: 'replace', enabled: true, find: '', rep: '', useRegex: false, caseSensitive: false };
    }
    if (type === 'affix') {
      return { id: id, type: 'affix', enabled: true, prefix: "'", suffix: "'," };
    }
    if (type === 'clean') {
      return { id: id, type: 'clean', enabled: true, action: 'dedupe' };
    }
    if (type === 'sort') {
      return { id: id, type: 'sort', enabled: true, mode: 'asc' };
    }
    if (type === 'freq') {
      return { id: id, type: 'freq', enabled: true };
    }
    if (type === 'template') {
      return { id: id, type: 'template', enabled: true, tpl: "'{{1|sql}}'", sep: 'auto' };
    }
    if (type === 'join') {
      return { id: id, type: 'join', enabled: true, mode: 'sep', sep: ', ' };
    }
    return { id: id, type: 'clean', enabled: true, action: 'trim' };
  }

  function cloneSteps(steps) {
    var out = [];
    var list = Array.isArray(steps) ? steps : [];
    for (var i = 0; i < list.length && out.length < MAX_STEPS; i++) {
      var s = list[i];
      if (!s || typeof s !== 'object' || !s.type) continue;
      var copy = {};
      for (var k in s) {
        if (Object.prototype.hasOwnProperty.call(s, k)) copy[k] = s[k];
      }
      copy.id = nextStepId();
      copy.enabled = s.enabled !== false;
      out.push(copy);
    }
    return out;
  }

  /* ---------------------------------------------------------------
   * Pure pipeline execution (100% safe, zero eval, DOM-free)
   * --------------------------------------------------------------- */
  function runExtractStep(text, step) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var dropNoMatch = step.dropNoMatch !== false;
    var out = [];
    if (step.mode === 'regex') {
      var pat = String(step.pattern || '');
      if (!pat) return { text: text, error: null };
      var re;
      try {
        re = new RegExp(pat, step.caseSensitive ? '' : 'i');
      } catch (e) {
        return { text: text, error: 'Regex inválida: ' + (e && e.message ? e.message : 'sintaxis') };
      }
      for (var i = 0; i < lines.length; i++) {
        var m = re.exec(lines[i]);
        if (m) {
          out.push(m.length > 1 && m[1] !== undefined ? m[1] : m[0]);
        } else if (!dropNoMatch) {
          out.push(lines[i]);
        }
      }
      return { text: out.join('\n'), error: null };
    }
    var startTok = String(step.start || '');
    var endTok = String(step.end || '');
    if (!startTok && !endTok) return { text: text, error: null };
    for (var j = 0; j < lines.length; j++) {
      var ln = lines[j];
      var sIdx = startTok ? ln.indexOf(startTok) : 0;
      if (sIdx === -1) {
        if (!dropNoMatch) out.push(ln);
        continue;
      }
      var from = sIdx + startTok.length;
      var eIdx = endTok ? ln.indexOf(endTok, from) : ln.length;
      if (endTok && eIdx === -1) {
        out.push(ln.slice(from));
      } else {
        out.push(ln.slice(from, eIdx));
      }
    }
    return { text: out.join('\n'), error: null };
  }

  function runColumnStep(text, step, ops) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var colIdx = Math.max(1, parseInt(step.col, 10) || 1) - 1;
    var sep = step.sep || 'auto';
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (!ln.trim()) continue;
      var cols = ops.splitTemplateRow ? ops.splitTemplateRow(ln, sep) : ln.split(sep === 'tab' ? '\t' : (sep === 'auto' ? ';' : sep));
      out.push(cols[colIdx] !== undefined ? String(cols[colIdx]).trim() : '');
    }
    return { text: out.join('\n'), error: null };
  }

  function runSliceStep(text, step) {
    if (!text) return { text: '', error: null };
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    var n = Math.max(0, parseInt(step.count, 10) || 0);
    var mode = step.mode || 'skip';
    if (mode === 'skip') return { text: lines.slice(n).join('\n'), error: null };
    if (mode === 'head') return { text: lines.slice(0, n).join('\n'), error: null };
    if (mode === 'tail') return { text: (n === 0 ? [] : lines.slice(-n)).join('\n'), error: null };
    return { text: text, error: null };
  }

  function runSingleStep(text, step) {
    var ops = MMF.scratchpad && MMF.scratchpad.ops;
    if (!ops || !step || !step.type) return { text: text, error: null };

    if (step.type === 'filter') {
      var q = String(step.query || '');
      if (!q) return { text: text, error: null };
      var fRes = ops.filterLines(text, q, {
        useRegex: !!step.useRegex,
        caseSensitive: !!step.caseSensitive
      }, step.mode !== 'drop');
      return { text: fRes.text, error: fRes.error || null };
    }

    if (step.type === 'extract') {
      return runExtractStep(text, step);
    }

    if (step.type === 'column') {
      return runColumnStep(text, step, ops);
    }

    if (step.type === 'split') {
      var sSep = String(step.sep || '');
      if (!sSep) return { text: text, error: null };
      var expSep = ops.expandExtended ? ops.expandExtended(sSep) : sSep;
      return { text: ops.splitLines(text, expSep), error: null };
    }

    if (step.type === 'slice') {
      return runSliceStep(text, step);
    }

    if (step.type === 'replace') {
      var findStr = String(step.find || '');
      if (!findStr) return { text: text, error: null };
      var rRes = ops.replaceAll(text, findStr, String(step.rep || ''), {
        useRegex: !!step.useRegex,
        caseSensitive: !!step.caseSensitive
      });
      return { text: rRes.text, error: rRes.error || null };
    }

    if (step.type === 'affix') {
      return { text: ops.wrapLinesAffix(text, String(step.prefix || ''), String(step.suffix || ''), true), error: null };
    }

    if (step.type === 'clean') {
      var act = step.action || 'trim';
      if (act === 'trim') return { text: ops.trimLines(text), error: null };
      if (act === 'rm-empty') return { text: ops.removeEmptyLines(text), error: null };
      if (act === 'dedupe') return { text: ops.dedupeLines(text, false).text, error: null };
      if (act === 'collapse') return { text: ops.collapseSpaces(text), error: null };
      if (act === 'upper') return { text: ops.changeCase(text, 'upper'), error: null };
      if (act === 'lower') return { text: ops.changeCase(text, 'lower'), error: null };
      return { text: text, error: null };
    }

    if (step.type === 'sort') {
      return { text: ops.sortLines(text, step.mode || 'asc'), error: null };
    }

    if (step.type === 'freq') {
      return { text: ops.countLineFrequencies(text), error: null };
    }

    if (step.type === 'template') {
      var tpl = String(step.tpl || '');
      if (!tpl) return { text: text, error: null };
      var tRes = ops.applyTemplateToText(text, tpl, {
        sep: step.sep || 'auto',
        skipEmpty: true
      });
      return { text: tRes && tRes.output !== undefined ? tRes.output : text, error: null };
    }

    if (step.type === 'join') {
      if (step.mode === 'sql-in') {
        return { text: ops.joinLines(text, ', ', 'sql-in'), error: null };
      }
      var sepVal = ops.expandExtended ? ops.expandExtended(step.sep !== undefined ? step.sep : ', ') : (step.sep !== undefined ? step.sep : ', ');
      return { text: ops.joinLines(text, sepVal, 'plain'), error: null };
    }

    return { text: text, error: null };
  }

  function runPipeline(inputText, steps, stopAtIndex) {
    var cur = String(inputText === undefined || inputText === null ? '' : inputText);
    var list = Array.isArray(steps) ? steps : [];
    var stepStats = [];
    var firstError = null;
    var stopText = null;
    var limitIdx = typeof stopAtIndex === 'number' && stopAtIndex >= 0 ? stopAtIndex : -1;

    for (var i = 0; i < list.length; i++) {
      var st = list[i];
      if (!st || !st.type) continue;
      var inLines = countTextLines(cur);
      if (st.enabled === false) {
        stepStats.push({ id: st.id || i, type: st.type, enabled: false, inLines: inLines, outLines: inLines, error: null });
      } else {
        var res = runSingleStep(cur, st);
        if (res.error) {
          if (!firstError) firstError = 'Paso ' + (i + 1) + ': ' + res.error;
          stepStats.push({ id: st.id || i, type: st.type, enabled: true, inLines: inLines, outLines: inLines, error: res.error });
        } else {
          cur = res.text;
          var outLines = countTextLines(cur);
          stepStats.push({ id: st.id || i, type: st.type, enabled: true, inLines: inLines, outLines: outLines, error: null });
        }
      }
      if (i === limitIdx) {
        stopText = cur;
      }
    }

    var finalOut = stopText !== null ? stopText : cur;
    return {
      text: finalOut,
      fullText: cur,
      inLines: countTextLines(inputText),
      outLines: countTextLines(finalOut),
      stepStats: stepStats,
      error: firstError
    };
  }

  /* ---------------------------------------------------------------
   * Saved recipes persistence (localStorage)
   * --------------------------------------------------------------- */
  function sanitizeRecipesList(parsed) {
    if (!Array.isArray(parsed)) return [];
    var clean = [];
    for (var i = 0; i < parsed.length && clean.length < MAX_SAVED_RECIPES; i++) {
      var r = parsed[i];
      if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
      if (typeof r.id !== 'string' || !r.id.trim()) continue;
      if (typeof r.name !== 'string' || !r.name.trim()) continue;
      if (!Array.isArray(r.steps)) continue;
      clean.push({
        id: r.id.trim().slice(0, 64),
        name: r.name.trim().slice(0, 50),
        builtin: false,
        steps: cloneSteps(r.steps)
      });
    }
    return clean;
  }

  function loadSavedRecipes() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      return sanitizeRecipesList(JSON.parse(raw));
    } catch (e) {
      return [];
    }
  }

  function saveUserRecipes(list) {
    try {
      if (!global.localStorage) return false;
      var compact = [];
      for (var i = 0; i < list.length && compact.length < MAX_SAVED_RECIPES; i++) {
        var r = list[i];
        if (!r || r.builtin) continue;
        compact.push({ id: r.id, name: r.name, steps: r.steps });
      }
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------------------------------------------------------
   * Interactive UI inside #sp-param-bar
   * --------------------------------------------------------------- */
  var _activeSteps = cloneSteps(BUILTIN_RECIPES[0].steps);
  var _selectedRecipeId = BUILTIN_RECIPES[0].id;
  var _inspectStepIdx = -1;
  var _previewExpanded = false;
  var _saveInlineOpen = false;
  var _dragStepIdx = -1;

  var STEP_META = [
    { type: 'filter', label: 'Filtrar' },
    { type: 'extract', label: 'Extraer' },
    { type: 'column', label: 'Columna' },
    { type: 'split', label: 'Dividir' },
    { type: 'slice', label: 'Recortar' },
    { type: 'replace', label: 'Reemplazar' },
    { type: 'affix', label: 'Prefijo/Sufijo' },
    { type: 'clean', label: 'Limpiar' },
    { type: 'sort', label: 'Ordenar' },
    { type: 'freq', label: 'Frecuencias' },
    { type: 'template', label: 'Plantilla' },
    { type: 'join', label: 'Unir' }
  ];

  function renderStepFieldsHtml(st) {
    var esc = MMF.escapeHtml;
    if (st.type === 'filter') {
      return (
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="mode">' +
          '<option value="keep"' + (st.mode !== 'drop' ? ' selected' : '') + '>Mantener</option>' +
          '<option value="drop"' + (st.mode === 'drop' ? ' selected' : '') + '>Quitar</option>' +
        '</select>' +
        '<input type="text" class="input input-sm sp-rcp-inp" data-rcp-field="query" value="' + esc(st.query || '') + '" placeholder="texto o regex…">' +
        '<label class="sp-rcp-chk" title="Expresión regular"><input type="checkbox" data-rcp-field="useRegex"' + (st.useRegex ? ' checked' : '') + '>.*</label>' +
        '<label class="sp-rcp-chk" title="Mayúsculas/minúsculas"><input type="checkbox" data-rcp-field="caseSensitive"' + (st.caseSensitive ? ' checked' : '') + '>Aa</label>'
      );
    }
    if (st.type === 'extract') {
      var isRe = st.mode === 'regex';
      return (
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="mode">' +
          '<option value="between"' + (!isRe ? ' selected' : '') + '>Entre</option>' +
          '<option value="regex"' + (isRe ? ' selected' : '') + '>Regex</option>' +
        '</select>' +
        (isRe
          ? '<input type="text" class="input input-sm sp-rcp-inp is-wide" data-rcp-field="pattern" value="' + esc(st.pattern || '') + '" placeholder="ID=([A-Za-z0-9_-]+)">'
          : '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="start" value="' + esc(st.start || '') + '" placeholder="inicio (ej. ID=)">' +
            '<span class="sp-rcp-sep">y</span>' +
            '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="end" value="' + esc(st.end || '') + '" placeholder="fin (ej. ,)">') +
        '<label class="sp-rcp-chk" title="Descartar líneas sin coincidencia"><input type="checkbox" data-rcp-field="dropNoMatch"' + (st.dropNoMatch !== false ? ' checked' : '') + '>Solo coincid.</label>'
      );
    }
    if (st.type === 'column') {
      var cs = st.sep || 'auto';
      return (
        '<span class="sp-rcp-sep">Col #</span>' +
        '<input type="number" min="1" max="99" class="input input-sm sp-rcp-inp is-xs" data-rcp-field="col" value="' + esc(String(st.col || 1)) + '">' +
        '<span class="sp-rcp-sep">sep.</span>' +
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="sep">' +
          '<option value="auto"' + (cs === 'auto' ? ' selected' : '') + '>Auto</option>' +
          '<option value=";"' + (cs === ';' ? ' selected' : '') + '>;</option>' +
          '<option value=","' + (cs === ',' ? ' selected' : '') + '>,</option>' +
          '<option value="|"' + (cs === '|' ? ' selected' : '') + '>|</option>' +
          '<option value="tab"' + (cs === 'tab' ? ' selected' : '') + '>Tab</option>' +
          '<option value="space"' + (cs === 'space' ? ' selected' : '') + '>Espacios</option>' +
        '</select>'
      );
    }
    if (st.type === 'split') {
      return (
        '<span class="sp-rcp-sep">por</span>' +
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="sep" value="' + esc(st.sep !== undefined ? st.sep : ',') + '" placeholder=", o ; o \\t">'
      );
    }
    if (st.type === 'slice') {
      var slm = st.mode || 'skip';
      return (
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="mode">' +
          '<option value="skip"' + (slm === 'skip' ? ' selected' : '') + '>Saltar primeras</option>' +
          '<option value="head"' + (slm === 'head' ? ' selected' : '') + '>Solo primeras</option>' +
          '<option value="tail"' + (slm === 'tail' ? ' selected' : '') + '>Solo últimas</option>' +
        '</select>' +
        '<input type="number" min="0" max="99999" class="input input-sm sp-rcp-inp is-xs" data-rcp-field="count" value="' + esc(String(st.count !== undefined ? st.count : 1)) + '">' +
        '<span class="sp-rcp-sep">lín.</span>'
      );
    }
    if (st.type === 'replace') {
      return (
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="find" value="' + esc(st.find || '') + '" placeholder="buscar…">' +
        '<span class="sp-rcp-sep">→</span>' +
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="rep" value="' + esc(st.rep || '') + '" placeholder="reemplazar…">' +
        '<label class="sp-rcp-chk" title="Expresión regular"><input type="checkbox" data-rcp-field="useRegex"' + (st.useRegex ? ' checked' : '') + '>.*</label>' +
        '<label class="sp-rcp-chk" title="Mayúsculas/minúsculas"><input type="checkbox" data-rcp-field="caseSensitive"' + (st.caseSensitive ? ' checked' : '') + '>Aa</label>'
      );
    }
    if (st.type === 'affix') {
      return (
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="prefix" value="' + esc(st.prefix || '') + '" placeholder="prefijo…">' +
        '<span class="sp-rcp-sep">+ texto +</span>' +
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="suffix" value="' + esc(st.suffix || '') + '" placeholder="sufijo…">'
      );
    }
    if (st.type === 'clean') {
      var act = st.action || 'trim';
      return (
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="action">' +
          '<option value="trim"' + (act === 'trim' ? ' selected' : '') + '>Trim (quitar espacios extremos)</option>' +
          '<option value="rm-empty"' + (act === 'rm-empty' ? ' selected' : '') + '>Quitar líneas vacías</option>' +
          '<option value="dedupe"' + (act === 'dedupe' ? ' selected' : '') + '>Quitar líneas duplicadas</option>' +
          '<option value="collapse"' + (act === 'collapse' ? ' selected' : '') + '>Colapsar espacios múltiples</option>' +
          '<option value="upper"' + (act === 'upper' ? ' selected' : '') + '>MAYÚSCULAS</option>' +
          '<option value="lower"' + (act === 'lower' ? ' selected' : '') + '>minúsculas</option>' +
        '</select>'
      );
    }
    if (st.type === 'sort') {
      var sm = st.mode || 'asc';
      return (
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="mode">' +
          '<option value="asc"' + (sm === 'asc' ? ' selected' : '') + '>A → Z</option>' +
          '<option value="desc"' + (sm === 'desc' ? ' selected' : '') + '>Z → A</option>' +
          '<option value="num"' + (sm === 'num' ? ' selected' : '') + '>Numérico (1, 2, 10)</option>' +
          '<option value="len"' + (sm === 'len' ? ' selected' : '') + '>Por longitud</option>' +
          '<option value="reverse"' + (sm === 'reverse' ? ' selected' : '') + '>Invertir orden</option>' +
        '</select>'
      );
    }
    if (st.type === 'freq') {
      return '<span class="sp-rcp-sep">Agrupa líneas repetidas con su recuento (desc.)</span>';
    }
    if (st.type === 'template') {
      return (
        '<input type="text" class="input input-sm sp-rcp-inp is-wide" data-rcp-field="tpl" value="' + esc(st.tpl || '') + '" placeholder="UPDATE TABLA SET C=\'{{2|sql}}\' WHERE ID=\'{{1}}\';">'
      );
    }
    if (st.type === 'join') {
      var jm = st.mode || 'sep';
      return (
        '<select class="select select-sm sp-rcp-sel" data-rcp-field="mode">' +
          '<option value="sep"' + (jm !== 'sql-in' ? ' selected' : '') + '>Separador</option>' +
          '<option value="sql-in"' + (jm === 'sql-in' ? ' selected' : '') + ">SQL IN ('a', 'b')</option>" +
        '</select>' +
        (jm !== 'sql-in'
          ? '<input type="text" class="input input-sm sp-rcp-inp is-xs" data-rcp-field="sep" value="' + esc(st.sep !== undefined ? st.sep : ', ') + '" placeholder=", ">'
          : '')
      );
    }
    return '';
  }

  function stepTypeLabel(type) {
    for (var i = 0; i < STEP_META.length; i++) {
      if (STEP_META[i].type === type) return STEP_META[i].label;
    }
    return type;
  }

  function openPanel(ctx) {
    var paramBar = ctx.paramBar;
    var paramBody = ctx.paramBody;
    if (!paramBar || !paramBody) return;

    _saveInlineOpen = false;
    paramBar.classList.add('is-stacked', 'is-recipe-panel');
    paramBar.hidden = false;

    function allRecipes() {
      return BUILTIN_RECIPES.concat(loadSavedRecipes());
    }

    function updatePreviewOnly() {
      var target = ctx.getTargetSlice();
      if (_inspectStepIdx >= _activeSteps.length) _inspectStepIdx = -1;
      var res = runPipeline(target.text, _activeSteps, _inspectStepIdx);
      var statEls = paramBody.querySelectorAll('.sp-rcp-stat');
      for (var i = 0; i < statEls.length && i < res.stepStats.length; i++) {
        var st = res.stepStats[i];
        statEls[i].textContent = st.error
          ? '⚠ ' + st.error
          : (st.enabled ? (st.inLines + '→' + st.outLines) : 'omitido');
        statEls[i].classList.toggle('is-error', !!st.error);
      }
      var previewEl = paramBody.querySelector('.sp-rcp-preview-code');
      var metaEl = paramBody.querySelector('.sp-rcp-preview-meta');
      var titleEl = paramBody.querySelector('.sp-rcp-preview-title');
      if (titleEl) {
        titleEl.innerHTML = _inspectStepIdx >= 0
          ? 'Vista previa · <strong>hasta paso ' + (_inspectStepIdx + 1) + '</strong> <button type="button" class="sp-rcp-link js-rcp-uninspect">Ver final</button>'
          : 'Vista previa';
      }
      if (metaEl) {
        metaEl.textContent = res.error
          ? ('⚠ ' + res.error)
          : (res.inLines + ' → ' + res.outLines + (res.outLines === 1 ? ' línea' : ' líneas'));
        metaEl.classList.toggle('is-error', !!res.error);
      }
      if (previewEl) {
        var maxLines = _previewExpanded ? 40 : 12;
        var lines = String(res.text || '').split('\n');
        var head = lines.slice(0, maxLines).join('\n');
        if (lines.length > maxLines) head += '\n… (+' + (lines.length - maxLines) + ' líneas más)';
        previewEl.textContent = head || '(resultado vacío)';
        previewEl.classList.toggle('is-expanded', _previewExpanded);
      }
      return res;
    }

    function commitInlineSave() {
      var nameInp = paramBody.querySelector('.sp-rcp-save-inp');
      var name = String(nameInp ? nameInp.value : '').trim().slice(0, 50);
      if (!name) {
        ctx.toast('Escribe un nombre para la receta.');
        if (nameInp) nameInp.focus();
        return;
      }
      var saved = loadSavedRecipes();
      var existingIdx = -1;
      for (var i = 0; i < saved.length; i++) {
        if (saved[i].name.toLowerCase() === name.toLowerCase()) {
          existingIdx = i;
          break;
        }
      }
      if (existingIdx !== -1) {
        saved[existingIdx].name = name;
        saved[existingIdx].steps = cloneSteps(_activeSteps);
        _selectedRecipeId = saved[existingIdx].id;
        ctx.toast('Receta «' + name + '» actualizada');
      } else {
        var newRec = { id: 'rcp_' + Date.now(), name: name, builtin: false, steps: cloneSteps(_activeSteps) };
        saved.unshift(newRec);
        _selectedRecipeId = newRec.id;
        ctx.toast('Receta «' + name + '» guardada');
      }
      saveUserRecipes(saved);
      _saveInlineOpen = false;
      render();
    }

    function render() {
      var esc = MMF.escapeHtml;
      var recipes = allRecipes();
      var curRec = null;
      var optsHtml = '<option value="">— Receta personalizada —</option>';
      for (var r = 0; r < recipes.length; r++) {
        var rec = recipes[r];
        if (rec.id === _selectedRecipeId) curRec = rec;
        optsHtml += '<option value="' + esc(rec.id) + '"' + (rec.id === _selectedRecipeId ? ' selected' : '') + '>' +
          esc((rec.builtin ? '★ ' : '') + rec.name) + '</option>';
      }
      var canDelete = !!(curRec && !curRec.builtin);
      var saveDefaultName = canDelete ? curRec.name : '';

      var saveInlineHtml = _saveInlineOpen
        ? '<span class="sp-rcp-save-inline">' +
            '<input type="text" class="input input-sm sp-rcp-save-inp" value="' + esc(saveDefaultName) + '" placeholder="Nombre de la receta…" maxlength="50">' +
            '<button type="button" class="btn btn-xs btn-primary js-rcp-save-ok">OK</button>' +
            '<button type="button" class="btn btn-xs js-rcp-save-cancel">✕</button>' +
          '</span>'
        : '<button type="button" class="btn btn-xs js-rcp-save" title="Guardar o actualizar esta receta">Guardar</button>';

      var stepsHtml = '';
      if (_activeSteps.length === 0) {
        stepsHtml = '<div class="sp-rcp-empty">Añade uno o varios pasos abajo para transformar el texto.</div>';
      } else {
        for (var i = 0; i < _activeSteps.length; i++) {
          var st = _activeSteps[i];
          var isInsp = i === _inspectStepIdx;
          stepsHtml +=
            '<div class="sp-rcp-step' + (st.enabled === false ? ' is-disabled' : '') + (isInsp ? ' is-inspected' : '') + '" data-step-idx="' + i + '" draggable="true">' +
              '<span class="sp-rcp-drag" title="Arrastrar para reordenar" aria-hidden="true">⋮⋮</span>' +
              '<input type="checkbox" class="sp-rcp-en" data-rcp-field="enabled"' + (st.enabled !== false ? ' checked' : '') + ' title="Activar o desactivar este paso">' +
              '<button type="button" class="sp-rcp-badge js-rcp-inspect" title="Clic para previsualizar salida hasta este paso">' + (i + 1) + '. ' + esc(stepTypeLabel(st.type)) + '</button>' +
              '<div class="sp-rcp-fields">' + renderStepFieldsHtml(st) + '</div>' +
              '<button type="button" class="sp-rcp-stat js-rcp-inspect" title="Clic para previsualizar salida hasta este paso"></button>' +
              '<div class="sp-rcp-move">' +
                '<button type="button" class="btn btn-xs js-rcp-dup" title="Duplicar paso">⧉</button>' +
                '<button type="button" class="btn btn-xs js-rcp-up" title="Subir paso"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
                '<button type="button" class="btn btn-xs js-rcp-dn" title="Bajar paso"' + (i === _activeSteps.length - 1 ? ' disabled' : '') + '>↓</button>' +
                '<button type="button" class="btn btn-xs js-rcp-rm" title="Quitar paso">×</button>' +
              '</div>' +
            '</div>';
        }
      }

      var quickTypes = ['filter', 'extract', 'column', 'clean', 'join'];
      var addChipsHtml = '<span class="sp-rcp-add-lbl">+ Paso:</span>';
      for (var q = 0; q < quickTypes.length; q++) {
        addChipsHtml += '<button type="button" class="sp-param-preset js-rcp-add" data-step-type="' + quickTypes[q] + '">+ ' + esc(stepTypeLabel(quickTypes[q])) + '</button>';
      }
      var moreOpts = '<option value="">+ Más pasos…</option>';
      for (var a = 0; a < STEP_META.length; a++) {
        if (quickTypes.indexOf(STEP_META[a].type) === -1) {
          moreOpts += '<option value="' + STEP_META[a].type + '">' + esc(STEP_META[a].label) + '</option>';
        }
      }
      addChipsHtml += '<select class="select select-sm sp-rcp-more-sel" aria-label="Añadir otro tipo de paso">' + moreOpts + '</select>';

      paramBody.innerHTML =
        '<div class="sp-param-row sp-rcp-head">' +
          '<span class="sp-param-title">Receta</span>' +
          '<select class="select select-sm sp-rcp-rec-sel" aria-label="Cargar receta">' + optsHtml + '</select>' +
          saveInlineHtml +
          (canDelete && !_saveInlineOpen ? '<button type="button" class="btn btn-xs js-rcp-del" title="Eliminar receta guardada">Borrar</button>' : '') +
          (_activeSteps.length > 0 ? '<button type="button" class="btn btn-xs js-rcp-clear" title="Quitar todos los pasos">Vaciar</button>' : '') +
          '<div class="sp-param-actions">' +
            '<button type="button" class="btn btn-xs js-rcp-copy">Copiar</button>' +
            '<button type="button" class="btn btn-xs btn-primary js-rcp-apply">Aplicar</button>' +
            '<button type="button" class="btn btn-xs js-rcp-close">Cerrar</button>' +
          '</div>' +
        '</div>' +
        '<div class="sp-rcp-workspace">' +
          '<div class="sp-rcp-left">' +
            '<div class="sp-rcp-steps">' + stepsHtml + '</div>' +
            '<div class="sp-param-row sp-rcp-add-row">' + addChipsHtml + '</div>' +
          '</div>' +
          '<div class="sp-rcp-preview">' +
            '<div class="sp-rcp-preview-bar">' +
              '<span class="sp-rcp-preview-title">Vista previa</span>' +
              '<span class="sp-rcp-preview-right">' +
                '<span class="sp-rcp-preview-meta"></span>' +
                '<button type="button" class="sp-rcp-link js-rcp-expand">' + (_previewExpanded ? 'Contraer' : 'Expandir') + '</button>' +
              '</span>' +
            '</div>' +
            '<pre class="sp-rcp-preview-code"></pre>' +
          '</div>' +
        '</div>';

      updatePreviewOnly();

      if (_saveInlineOpen) {
        var inp = paramBody.querySelector('.sp-rcp-save-inp');
        if (inp) { inp.focus(); inp.select(); }
      }
    }

    paramBody.onkeydown = function (ev) {
      if (ev.target && ev.target.classList && ev.target.classList.contains('sp-rcp-save-inp')) {
        if (ev.key === 'Enter') { ev.preventDefault(); commitInlineSave(); }
        else if (ev.key === 'Escape') { ev.preventDefault(); _saveInlineOpen = false; render(); }
      }
    };

    paramBody.oninput = function (ev) {
      var stepEl = ev.target.closest('.sp-rcp-step');
      if (!stepEl) return;
      var idx = parseInt(stepEl.getAttribute('data-step-idx'), 10);
      var field = ev.target.getAttribute('data-rcp-field');
      if (isNaN(idx) || !_activeSteps[idx] || !field) return;
      if (ev.target.type === 'checkbox') return;
      _activeSteps[idx][field] = ev.target.type === 'number' ? (parseInt(ev.target.value, 10) || 0) : ev.target.value;
      updatePreviewOnly();
    };

    paramBody.onchange = function (ev) {
      if (ev.target.classList.contains('sp-rcp-more-sel')) {
        var stepType = ev.target.value;
        ev.target.value = '';
        if (!stepType) return;
        if (_activeSteps.length >= MAX_STEPS) {
          ctx.toast('Máximo ' + MAX_STEPS + ' pasos por receta.');
          return;
        }
        _activeSteps.push(createDefaultStep(stepType));
        _inspectStepIdx = -1;
        render();
        return;
      }
      if (ev.target.classList.contains('sp-rcp-rec-sel')) {
        var selId = ev.target.value;
        _selectedRecipeId = selId;
        _inspectStepIdx = -1;
        _saveInlineOpen = false;
        var list = allRecipes();
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === selId) {
            _activeSteps = cloneSteps(list[i].steps);
            break;
          }
        }
        render();
        return;
      }
      var stepEl = ev.target.closest('.sp-rcp-step');
      if (!stepEl) return;
      var idx = parseInt(stepEl.getAttribute('data-step-idx'), 10);
      var field = ev.target.getAttribute('data-rcp-field');
      if (isNaN(idx) || !_activeSteps[idx] || !field) return;
      if (ev.target.type === 'checkbox') {
        _activeSteps[idx][field] = !!ev.target.checked;
        if (field === 'enabled') stepEl.classList.toggle('is-disabled', !ev.target.checked);
        updatePreviewOnly();
      } else if (ev.target.tagName === 'SELECT') {
        _activeSteps[idx][field] = ev.target.value;
        render();
      }
    };

    paramBody.ondragstart = function (ev) {
      var stepEl = ev.target.closest('.sp-rcp-step');
      if (!stepEl || ev.target.closest('input, select, button')) {
        ev.preventDefault();
        return;
      }
      _dragStepIdx = parseInt(stepEl.getAttribute('data-step-idx'), 10);
      stepEl.classList.add('is-dragging');
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        try { ev.dataTransfer.setData('text/plain', String(_dragStepIdx)); } catch (e) { /* ignore */ }
      }
    };

    paramBody.ondragover = function (ev) {
      if (_dragStepIdx < 0) return;
      var targetEl = ev.target.closest('.sp-rcp-step');
      if (!targetEl) return;
      ev.preventDefault();
      var prev = paramBody.querySelectorAll('.sp-rcp-step.is-drop-over');
      for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-drop-over');
      targetEl.classList.add('is-drop-over');
    };

    paramBody.ondrop = function (ev) {
      if (_dragStepIdx < 0) return;
      var targetEl = ev.target.closest('.sp-rcp-step');
      var from = _dragStepIdx;
      _dragStepIdx = -1;
      if (!targetEl) return;
      ev.preventDefault();
      var to = parseInt(targetEl.getAttribute('data-step-idx'), 10);
      if (!isNaN(to) && to !== from && from >= 0 && from < _activeSteps.length) {
        var moved = _activeSteps.splice(from, 1)[0];
        _activeSteps.splice(to, 0, moved);
        _inspectStepIdx = -1;
        render();
      }
    };

    paramBody.ondragend = function () {
      _dragStepIdx = -1;
      var els = paramBody.querySelectorAll('.sp-rcp-step.is-dragging, .sp-rcp-step.is-drop-over');
      for (var i = 0; i < els.length; i++) {
        els[i].classList.remove('is-dragging', 'is-drop-over');
      }
    };

    paramBody.onclick = function (ev) {
      var addBtn = ev.target.closest('.js-rcp-add');
      if (addBtn) {
        if (_activeSteps.length >= MAX_STEPS) {
          ctx.toast('Máximo ' + MAX_STEPS + ' pasos por receta.');
          return;
        }
        _activeSteps.push(createDefaultStep(addBtn.getAttribute('data-step-type')));
        _inspectStepIdx = -1;
        render();
        return;
      }
      if (ev.target.closest('.js-rcp-uninspect')) {
        _inspectStepIdx = -1;
        render();
        return;
      }
      if (ev.target.closest('.js-rcp-expand')) {
        _previewExpanded = !_previewExpanded;
        render();
        return;
      }
      if (ev.target.closest('.js-rcp-clear')) {
        _activeSteps = [];
        _selectedRecipeId = '';
        _inspectStepIdx = -1;
        render();
        return;
      }
      var stepEl = ev.target.closest('.sp-rcp-step');
      if (stepEl) {
        var idx = parseInt(stepEl.getAttribute('data-step-idx'), 10);
        if (ev.target.closest('.js-rcp-inspect')) {
          _inspectStepIdx = _inspectStepIdx === idx ? -1 : idx;
          render();
          return;
        }
        if (ev.target.closest('.js-rcp-dup')) {
          if (_activeSteps.length >= MAX_STEPS) {
            ctx.toast('Máximo ' + MAX_STEPS + ' pasos por receta.');
            return;
          }
          var dup = cloneSteps([_activeSteps[idx]])[0];
          _activeSteps.splice(idx + 1, 0, dup);
          render();
          return;
        }
        if (ev.target.closest('.js-rcp-rm')) {
          _activeSteps.splice(idx, 1);
          if (_inspectStepIdx >= _activeSteps.length) _inspectStepIdx = -1;
          render();
          return;
        }
        if (ev.target.closest('.js-rcp-up') && idx > 0) {
          var tmpU = _activeSteps[idx - 1];
          _activeSteps[idx - 1] = _activeSteps[idx];
          _activeSteps[idx] = tmpU;
          _inspectStepIdx = -1;
          render();
          return;
        }
        if (ev.target.closest('.js-rcp-dn') && idx < _activeSteps.length - 1) {
          var tmpD = _activeSteps[idx + 1];
          _activeSteps[idx + 1] = _activeSteps[idx];
          _activeSteps[idx] = tmpD;
          _inspectStepIdx = -1;
          render();
          return;
        }
      }
      if (ev.target.closest('.js-rcp-save')) {
        if (_activeSteps.length === 0) {
          ctx.toast('Añade al menos un paso antes de guardar.');
          return;
        }
        _saveInlineOpen = true;
        render();
        return;
      }
      if (ev.target.closest('.js-rcp-save-ok')) {
        commitInlineSave();
        return;
      }
      if (ev.target.closest('.js-rcp-save-cancel')) {
        _saveInlineOpen = false;
        render();
        return;
      }
      if (ev.target.closest('.js-rcp-del')) {
        var curList = loadSavedRecipes().filter(function (x) { return x.id !== _selectedRecipeId; });
        saveUserRecipes(curList);
        _selectedRecipeId = '';
        ctx.toast('Receta eliminada');
        render();
        return;
      }
      if (ev.target.closest('.js-rcp-copy')) {
        var resC = updatePreviewOnly();
        if (resC.error) {
          ctx.toast(resC.error);
          return;
        }
        ctx.copyText(resC.fullText, 'Resultado de la receta copiado (' + countTextLines(resC.fullText) + ' lín.)');
        return;
      }
      if (ev.target.closest('.js-rcp-apply')) {
        var target = ctx.getTargetSlice();
        var resA = runPipeline(target.text, _activeSteps);
        if (resA.error) {
          ctx.toast(resA.error);
          return;
        }
        ctx.applyResult(resA.fullText, 'Receta aplicada (' + resA.inLines + ' → ' + resA.outLines + ' lín.)', target.isSelection);
        ctx.close();
        return;
      }
      if (ev.target.closest('.js-rcp-close')) {
        ctx.close();
      }
    };

    render();
  }

  /* ---------------------------------------------------------------
   * VLOOKUP / List comparison engine (A vs B, 100% pure & DOM-free)
   * --------------------------------------------------------------- */
  function extractRowKey(line, colNum, sep, trimOn, ignoreCase, ops) {
    var raw = String(line || '');
    var key;
    if (colNum > 0) {
      var cols = ops && ops.splitTemplateRow
        ? ops.splitTemplateRow(raw, sep || 'auto')
        : raw.split(sep === 'tab' ? '\t' : (sep === 'auto' ? ';' : sep));
      key = cols[colNum - 1] !== undefined ? String(cols[colNum - 1]) : '';
    } else {
      key = raw;
    }
    if (trimOn) key = key.trim();
    if (ignoreCase) key = key.toLowerCase();
    return key;
  }

  function compareLists(textA, textB, opts) {
    var o = opts || {};
    var ops = MMF.scratchpad && MMF.scratchpad.ops;
    var mode = o.mode || 'only-a';
    var colA = Math.max(0, parseInt(o.colA, 10) || 0);
    var colB = Math.max(0, parseInt(o.colB, 10) || 0);
    var sep = o.sep || 'auto';
    var trimOn = o.trim !== false;
    var ignoreCase = !!o.ignoreCase;
    var notFoundLabel = o.notFound !== undefined ? String(o.notFound) : '#N/A';

    var rawLinesA = String(textA || '').replace(/\r\n?/g, '\n').split('\n');
    var rawLinesB = String(textB || '').replace(/\r\n?/g, '\n').split('\n');
    var rowsA = [];
    var rowsB = [];
    var i;
    for (i = 0; i < rawLinesA.length; i++) {
      if (rawLinesA[i].trim() !== '') rowsA.push(rawLinesA[i]);
    }
    for (i = 0; i < rawLinesB.length; i++) {
      if (rawLinesB[i].trim() !== '') rowsB.push(rawLinesB[i]);
    }

    var mapB = {};
    for (i = 0; i < rowsB.length; i++) {
      var kB = extractRowKey(rowsB[i], colB, sep, trimOn, ignoreCase, ops);
      if (!Object.prototype.hasOwnProperty.call(mapB, kB)) {
        mapB[kB] = rowsB[i];
      }
    }

    var mapA = {};
    for (i = 0; i < rowsA.length; i++) {
      var kA = extractRowKey(rowsA[i], colA, sep, trimOn, ignoreCase, ops);
      if (!Object.prototype.hasOwnProperty.call(mapA, kA)) {
        mapA[kA] = rowsA[i];
      }
    }

    var onlyACount = 0;
    var commonCount = 0;
    var onlyBCount = 0;
    for (i = 0; i < rowsA.length; i++) {
      var ka = extractRowKey(rowsA[i], colA, sep, trimOn, ignoreCase, ops);
      if (Object.prototype.hasOwnProperty.call(mapB, ka)) commonCount += 1;
      else onlyACount += 1;
    }
    for (i = 0; i < rowsB.length; i++) {
      var kb = extractRowKey(rowsB[i], colB, sep, trimOn, ignoreCase, ops);
      if (!Object.prototype.hasOwnProperty.call(mapA, kb)) onlyBCount += 1;
    }

    var out = [];
    var seen = {};
    var joinSep = sep === 'tab' ? '\t' : (sep === 'space' ? ' ' : (sep === 'auto' ? ';' : sep));

    if (mode === 'only-a') {
      for (i = 0; i < rowsA.length; i++) {
        var k1 = extractRowKey(rowsA[i], colA, sep, trimOn, ignoreCase, ops);
        if (!Object.prototype.hasOwnProperty.call(mapB, k1)) {
          out.push(trimOn && colA === 0 ? rowsA[i].trim() : rowsA[i]);
        }
      }
    } else if (mode === 'only-b') {
      for (i = 0; i < rowsB.length; i++) {
        var k2 = extractRowKey(rowsB[i], colB, sep, trimOn, ignoreCase, ops);
        if (!Object.prototype.hasOwnProperty.call(mapA, k2)) {
          out.push(trimOn && colB === 0 ? rowsB[i].trim() : rowsB[i]);
        }
      }
    } else if (mode === 'common') {
      for (i = 0; i < rowsA.length; i++) {
        var k3 = extractRowKey(rowsA[i], colA, sep, trimOn, ignoreCase, ops);
        if (Object.prototype.hasOwnProperty.call(mapB, k3) && !seen[k3]) {
          seen[k3] = true;
          out.push(trimOn && colA === 0 ? rowsA[i].trim() : rowsA[i]);
        }
      }
    } else if (mode === 'union') {
      for (i = 0; i < rowsA.length; i++) {
        var k4 = extractRowKey(rowsA[i], colA, sep, trimOn, ignoreCase, ops);
        if (!seen[k4]) {
          seen[k4] = true;
          out.push(trimOn && colA === 0 ? rowsA[i].trim() : rowsA[i]);
        }
      }
      for (i = 0; i < rowsB.length; i++) {
        var k5 = extractRowKey(rowsB[i], colB, sep, trimOn, ignoreCase, ops);
        if (!seen[k5]) {
          seen[k5] = true;
          out.push(trimOn && colB === 0 ? rowsB[i].trim() : rowsB[i]);
        }
      }
    } else if (mode === 'lookup') {
      for (i = 0; i < rowsA.length; i++) {
        var rowA = trimOn ? rowsA[i].trim() : rowsA[i];
        var kL = extractRowKey(rowsA[i], colA, sep, trimOn, ignoreCase, ops);
        if (Object.prototype.hasOwnProperty.call(mapB, kL)) {
          var matchedB = mapB[kL];
          var extra = '';
          if (colB > 0) {
            var bCols = ops && ops.splitTemplateRow
              ? ops.splitTemplateRow(matchedB, sep)
              : matchedB.split(joinSep);
            var restCols = [];
            for (var c = 0; c < bCols.length; c++) {
              if (c !== colB - 1) restCols.push(String(bCols[c]).trim());
            }
            extra = restCols.length > 0 ? restCols.join(joinSep) : 'OK';
          } else {
            extra = 'OK';
          }
          out.push(rowA + joinSep + extra);
        } else {
          out.push(rowA + joinSep + notFoundLabel);
        }
      }
    }

    return {
      text: out.join('\n'),
      countA: rowsA.length,
      countB: rowsB.length,
      onlyACount: onlyACount,
      onlyBCount: onlyBCount,
      commonCount: commonCount,
      outCount: out.length
    };
  }

  var _cmpState = {
    noteBId: '',
    manualB: '',
    mode: 'only-a',
    colA: 0,
    colB: 0,
    sep: 'auto',
    ignoreCase: false,
    trim: true
  };

  function openListComparePanel(ctx) {
    var paramBar = ctx.paramBar;
    var paramBody = ctx.paramBody;
    if (!paramBar || !paramBody) return;

    paramBar.classList.add('is-stacked', 'is-recipe-panel');
    paramBar.hidden = false;

    function getOtherNotes() {
      var all = ctx.getNotes ? ctx.getNotes() : [];
      var actId = ctx.getActiveNoteId ? ctx.getActiveNoteId() : '';
      return all.filter(function (n) { return n && n.id !== actId; });
    }

    function resolveSourceB(others) {
      if (_cmpState.noteBId === '__manual__') {
        return { isManual: true, text: _cmpState.manualB || '' };
      }
      for (var i = 0; i < others.length; i++) {
        if (others[i].id === _cmpState.noteBId) {
          return { isManual: false, note: others[i], text: others[i].content || '' };
        }
      }
      if (others.length > 0) {
        _cmpState.noteBId = others[0].id;
        return { isManual: false, note: others[0], text: others[0].content || '' };
      }
      _cmpState.noteBId = '__manual__';
      return { isManual: true, text: _cmpState.manualB || '' };
    }

    function updatePreview() {
      var target = ctx.getTargetSlice();
      var others = getOtherNotes();
      var srcB = resolveSourceB(others);
      var res = compareLists(target.text, srcB.text, _cmpState);

      var statsEl = paramBody.querySelector('.sp-cmp-stats');
      if (statsEl) {
        statsEl.textContent =
          'A: ' + res.countA + ' · B: ' + res.countB +
          ' · Solo A: ' + res.onlyACount +
          ' · Comunes: ' + res.commonCount +
          ' · Solo B: ' + res.onlyBCount;
      }
      var metaEl = paramBody.querySelector('.sp-rcp-preview-meta');
      if (metaEl) {
        metaEl.textContent = res.outCount + (res.outCount === 1 ? ' línea' : ' líneas');
      }
      var codeEl = paramBody.querySelector('.sp-rcp-preview-code');
      if (codeEl) {
        var lines = res.text ? res.text.split('\n') : [];
        var head = lines.slice(0, 12).join('\n');
        if (lines.length > 12) head += '\n… (+' + (lines.length - 12) + ' líneas más)';
        codeEl.textContent = head || (srcB.text ? '(sin resultados)' : '(pega texto en Lista B o selecciona otra nota)');
      }
      return res;
    }

    function render() {
      var esc = MMF.escapeHtml;
      var others = getOtherNotes();
      var srcB = resolveSourceB(others);
      var noteOpts = '';
      for (var ni = 0; ni < others.length; ni++) {
        var n = others[ni];
        noteOpts += '<option value="' + esc(n.id) + '"' + (!srcB.isManual && srcB.note && n.id === srcB.note.id ? ' selected' : '') + '>' + esc(n.title) + '</option>';
      }
      noteOpts += '<option value="__manual__"' + (srcB.isManual ? ' selected' : '') + '>Pegar Lista B aquí…</option>';

      var m = _cmpState.mode;
      var sep = _cmpState.sep;
      paramBody.innerHTML =
        '<div class="sp-param-row sp-rcp-head">' +
          '<span class="sp-param-title">Comparar listas</span>' +
          '<span class="sp-rcp-sep">vs B:</span>' +
          '<select class="select select-sm sp-rcp-rec-sel" data-cmp-field="noteBId">' + noteOpts + '</select>' +
          '<div class="sp-param-actions">' +
            '<button type="button" class="btn btn-xs js-cmp-copy">Copiar</button>' +
            (ctx.openInNewNote ? '<button type="button" class="btn btn-xs js-cmp-new-note" title="Abrir resultado en una nota nueva sin modificar esta">En nota nueva</button>' : '') +
            '<button type="button" class="btn btn-xs btn-primary js-cmp-apply">Aplicar</button>' +
            '<button type="button" class="btn btn-xs js-cmp-close">Cerrar</button>' +
          '</div>' +
        '</div>' +
        '<div class="sp-rcp-workspace">' +
          '<div class="sp-rcp-left">' +
            (srcB.isManual
              ? '<textarea class="sp-cmp-manual-b" data-cmp-field="manualB" spellcheck="false" placeholder="Pega aquí la Lista B (una entrada por línea)…">' + esc(_cmpState.manualB || '') + '</textarea>'
              : '') +
            '<div class="sp-rcp-step">' +
              '<span class="sp-rcp-badge">Operación</span>' +
              '<div class="sp-rcp-fields">' +
                '<select class="select select-sm sp-rcp-sel" data-cmp-field="mode">' +
                  '<option value="only-a"' + (m === 'only-a' ? ' selected' : '') + '>Solo en A (faltan en B · A − B)</option>' +
                  '<option value="only-b"' + (m === 'only-b' ? ' selected' : '') + '>Solo en B (faltan en A · B − A)</option>' +
                  '<option value="common"' + (m === 'common' ? ' selected' : '') + '>Comunes en ambas (A ∩ B)</option>' +
                  '<option value="union"' + (m === 'union' ? ' selected' : '') + '>Unión sin duplicados (A ∪ B)</option>' +
                  '<option value="lookup"' + (m === 'lookup' ? ' selected' : '') + '>Cruzar A + B (añade columnas o #N/A)</option>' +
                '</select>' +
              '</div>' +
            '</div>' +
            '<div class="sp-rcp-step">' +
              '<span class="sp-rcp-badge">Clave</span>' +
              '<div class="sp-rcp-fields">' +
                '<span class="sp-rcp-sep">Col A (0=lín.)</span>' +
                '<input type="number" min="0" max="99" class="input input-sm sp-rcp-inp is-xs" data-cmp-field="colA" value="' + esc(String(_cmpState.colA)) + '">' +
                '<span class="sp-rcp-sep">Col B</span>' +
                '<input type="number" min="0" max="99" class="input input-sm sp-rcp-inp is-xs" data-cmp-field="colB" value="' + esc(String(_cmpState.colB)) + '">' +
                '<span class="sp-rcp-sep">Sep.</span>' +
                '<select class="select select-sm sp-rcp-sel" data-cmp-field="sep">' +
                  '<option value="auto"' + (sep === 'auto' ? ' selected' : '') + '>Auto</option>' +
                  '<option value=";"' + (sep === ';' ? ' selected' : '') + '>;</option>' +
                  '<option value=","' + (sep === ',' ? ' selected' : '') + '>,</option>' +
                  '<option value="|"' + (sep === '|' ? ' selected' : '') + '>|</option>' +
                  '<option value="tab"' + (sep === 'tab' ? ' selected' : '') + '>Tab</option>' +
                  '<option value="space"' + (sep === 'space' ? ' selected' : '') + '>Espacios</option>' +
                '</select>' +
                '<label class="sp-rcp-chk"><input type="checkbox" data-cmp-field="trim"' + (_cmpState.trim ? ' checked' : '') + '>Trim</label>' +
                '<label class="sp-rcp-chk"><input type="checkbox" data-cmp-field="ignoreCase"' + (_cmpState.ignoreCase ? ' checked' : '') + '>Ignorar Aa</label>' +
              '</div>' +
            '</div>' +
            '<div class="sp-cmp-stats"></div>' +
          '</div>' +
          '<div class="sp-rcp-preview">' +
            '<div class="sp-rcp-preview-bar"><span class="sp-rcp-preview-title">Resultado</span><span class="sp-rcp-preview-meta"></span></div>' +
            '<pre class="sp-rcp-preview-code"></pre>' +
          '</div>' +
        '</div>';

      updatePreview();
    }

    paramBody.oninput = function (ev) {
      var f = ev.target && ev.target.getAttribute('data-cmp-field');
      if (!f || ev.target.type === 'checkbox') return;
      _cmpState[f] = ev.target.type === 'number' ? Math.max(0, parseInt(ev.target.value, 10) || 0) : ev.target.value;
      updatePreview();
    };

    paramBody.onchange = function (ev) {
      var f = ev.target && ev.target.getAttribute('data-cmp-field');
      if (!f) return;
      if (ev.target.type === 'checkbox') {
        _cmpState[f] = !!ev.target.checked;
        updatePreview();
      } else {
        _cmpState[f] = ev.target.type === 'number' ? Math.max(0, parseInt(ev.target.value, 10) || 0) : ev.target.value;
        if (f === 'noteBId') render();
        else updatePreview();
      }
    };

    paramBody.onclick = function (ev) {
      if (ev.target.closest('.js-cmp-copy')) {
        var rc = updatePreview();
        ctx.copyText(rc.text, 'Resultado copiado (' + rc.outCount + ' lín.)');
        return;
      }
      if (ev.target.closest('.js-cmp-new-note')) {
        var rn = updatePreview();
        if (!rn.text) { ctx.toast('No hay resultados para abrir en nota nueva'); return; }
        var labels = { 'only-a': 'Solo A', 'only-b': 'Solo B', common: 'Comunes', union: 'Unión', lookup: 'Cruce A+B' };
        ctx.openInNewNote(labels[_cmpState.mode] || 'Comparación', rn.text);
        ctx.close();
        return;
      }
      if (ev.target.closest('.js-cmp-apply')) {
        var target = ctx.getTargetSlice();
        var ra = updatePreview();
        ctx.applyResult(ra.text, 'Comparación aplicada (' + ra.outCount + ' lín.)', target.isSelection);
        ctx.close();
        return;
      }
      if (ev.target.closest('.js-cmp-close')) {
        ctx.close();
      }
    };

    render();
  }

  MMF.scratchpadRecipes = {
    STORAGE_KEY: STORAGE_KEY,
    BUILTIN_RECIPES: BUILTIN_RECIPES,
    createDefaultStep: createDefaultStep,
    runPipeline: runPipeline,
    compareLists: compareLists,
    sanitizeRecipesList: sanitizeRecipesList,
    loadSavedRecipes: loadSavedRecipes,
    saveUserRecipes: saveUserRecipes,
    openPanel: openPanel,
    openListComparePanel: openListComparePanel
  };
})(window);
