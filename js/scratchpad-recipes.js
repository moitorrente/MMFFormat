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
    var hasTrailingNl = lines.length > 1 && lines[lines.length - 1] === '';
    if (hasTrailingNl) lines.pop();
    var n = Math.max(0, parseInt(step.count, 10) || 0);
    var mode = step.mode || 'skip';
    var sliced;
    if (mode === 'skip') sliced = lines.slice(n);
    else if (mode === 'head') sliced = lines.slice(0, n);
    else if (mode === 'tail') sliced = n === 0 ? [] : lines.slice(-n);
    else return { text: text, error: null };
    if (sliced.length === 0) return { text: '', error: null };
    return { text: sliced.join('\n') + (hasTrailingNl ? '\n' : ''), error: null };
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

      var ICON_EYE = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4z"/><circle cx="8" cy="8" r="1.9"/></svg>';
      var ICON_DUP = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>';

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
              '<button type="button" class="sp-rcp-badge js-rcp-inspect" title="Ver vista previa hasta este paso">' + (i + 1) + '. ' + esc(stepTypeLabel(st.type)) + '</button>' +
              '<div class="sp-rcp-fields">' + renderStepFieldsHtml(st) + '</div>' +
              '<button type="button" class="sp-rcp-stat js-rcp-inspect" title="Ver vista previa hasta este paso"></button>' +
              '<div class="sp-rcp-move">' +
                '<button type="button" class="btn btn-xs btn-icon js-rcp-inspect' + (isInsp ? ' is-active' : '') + '" title="' + (isInsp ? 'Volver a la vista previa final' : 'Ver vista previa hasta este paso') + '" aria-label="Previsualizar hasta este paso">' + ICON_EYE + '</button>' +
                '<button type="button" class="btn btn-xs btn-icon js-rcp-dup" title="Duplicar paso" aria-label="Duplicar paso">' + ICON_DUP + '</button>' +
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
            (ctx.openInNewNote ? '<button type="button" class="btn btn-xs js-rcp-new-note" title="Abrir resultado en una nota nueva sin modificar esta">En nota nueva</button>' : '') +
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
        if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); commitInlineSave(); }
        else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); _saveInlineOpen = false; render(); }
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
      if (ev.target.closest('.js-rcp-new-note')) {
        var resN = runPipeline(ctx.getTargetSlice().text, _activeSteps);
        if (resN.error) {
          ctx.toast(resN.error);
          return;
        }
        if (!resN.fullText) {
          ctx.toast('No hay salida para abrir en nota nueva');
          return;
        }
        var curTitle = 'Receta';
        var allR = allRecipes();
        for (var rr = 0; rr < allR.length; rr++) {
          if (allR[rr].id === _selectedRecipeId) { curTitle = allR[rr].name; break; }
        }
        ctx.openInNewNote(curTitle, resN.fullText);
        ctx.close();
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
    return {
      refresh: function () {
        if (!paramBar.hidden) updatePreviewOnly();
      }
    };
  }

  /* ---------------------------------------------------------------
   * List comparison & cross-lookup engine (A vs B, 100% pure & DOM-free)
   * --------------------------------------------------------------- */
  function splitRowCols(line, sep, ops) {
    var raw = String(line || '');
    if (ops && ops.splitTemplateRow) return ops.splitTemplateRow(raw, sep || 'auto');
    return raw.split(sep === 'tab' ? '\t' : (sep === 'auto' ? ';' : sep));
  }

  function resolveEffectiveSepChar(sep, sampleLine) {
    if (sep === 'tab') return '\t';
    if (sep === 'space') return ' ';
    if (sep && sep !== 'auto') return sep;
    var s = String(sampleLine || '');
    if (s.indexOf('\t') !== -1) return '\t';
    if (s.indexOf(';') !== -1) return ';';
    if (s.indexOf('|') !== -1) return '|';
    if (s.indexOf(',') !== -1) return ',';
    return ';';
  }

  function normalizeKeyCols(colsArr, singleCol) {
    if (Array.isArray(colsArr) && colsArr.length > 0) {
      var out = [];
      for (var i = 0; i < colsArr.length; i++) {
        var n = Math.max(0, parseInt(colsArr[i], 10) || 0);
        if (n > 0) out.push(n);
      }
      if (out.length > 0) return out;
    }
    var s = Math.max(0, parseInt(singleCol, 10) || 0);
    return s > 0 ? [s] : [];
  }

  function extractRowKey(line, colList, sep, trimOn, ignoreCase, ops) {
    var raw = String(line || '');
    var parts;
    if (colList && colList.length > 0) {
      var cols = splitRowCols(raw, sep, ops);
      parts = [];
      for (var i = 0; i < colList.length; i++) {
        var idx = colList[i] - 1;
        var v = cols[idx] !== undefined ? String(cols[idx]) : '';
        if (trimOn) v = v.trim();
        if (ignoreCase) v = v.toLowerCase();
        parts.push(v);
      }
      return parts.join('\u0001');
    }
    var key = raw;
    if (trimOn) key = key.trim();
    if (ignoreCase) key = key.toLowerCase();
    return key;
  }

  function compareLists(textA, textB, opts) {
    var o = opts || {};
    var ops = MMF.scratchpad && MMF.scratchpad.ops;
    var mode = o.mode || 'only-a';
    var colsA = normalizeKeyCols(o.colsA, o.colA);
    var colsB = normalizeKeyCols(o.colsB, o.colB);
    var colA = colsA.length > 0 ? colsA[0] : 0;
    var colB = colsB.length > 0 ? colsB[0] : 0;
    var returnColB = o.returnColB !== undefined ? String(o.returnColB) : 'rest';
    var sep = o.sep || 'auto';
    var trimOn = o.trim !== false;
    var ignoreCase = !!o.ignoreCase;
    var hasHeader = !!o.hasHeader;
    var dedupeOut = !!o.dedupe;
    var notFoundLabel = o.notFound !== undefined ? String(o.notFound) : '#N/A';

    var rawLinesA = String(textA || '').replace(/\r\n?/g, '\n').split('\n');
    var rawLinesB = String(textB || '').replace(/\r\n?/g, '\n').split('\n');
    var allA = [];
    var allB = [];
    var i;
    for (i = 0; i < rawLinesA.length; i++) {
      if (rawLinesA[i].trim() !== '') allA.push(rawLinesA[i]);
    }
    for (i = 0; i < rawLinesB.length; i++) {
      if (rawLinesB[i].trim() !== '') allB.push(rawLinesB[i]);
    }

    var headerA = hasHeader && allA.length > 0 ? allA[0] : '';
    var headerB = hasHeader && allB.length > 0 ? allB[0] : '';
    var rowsA = hasHeader ? allA.slice(1) : allA;
    var rowsB = hasHeader ? allB.slice(1) : allB;

    var mapB = Object.create(null);
    for (i = 0; i < rowsB.length; i++) {
      var kB = extractRowKey(rowsB[i], colsB, sep, trimOn, ignoreCase, ops);
      if (!Object.prototype.hasOwnProperty.call(mapB, kB)) {
        mapB[kB] = rowsB[i];
      }
    }

    var mapA = Object.create(null);
    for (i = 0; i < rowsA.length; i++) {
      var kA = extractRowKey(rowsA[i], colsA, sep, trimOn, ignoreCase, ops);
      if (!Object.prototype.hasOwnProperty.call(mapA, kA)) {
        mapA[kA] = rowsA[i];
      }
    }

    var onlyACount = 0;
    var commonCount = 0;
    var onlyBCount = 0;
    var unionSeen = Object.create(null);
    var unionCount = 0;
    for (i = 0; i < rowsA.length; i++) {
      var ka = extractRowKey(rowsA[i], colsA, sep, trimOn, ignoreCase, ops);
      if (Object.prototype.hasOwnProperty.call(mapB, ka)) commonCount += 1;
      else onlyACount += 1;
      if (!unionSeen[ka]) { unionSeen[ka] = true; unionCount += 1; }
    }
    for (i = 0; i < rowsB.length; i++) {
      var kb = extractRowKey(rowsB[i], colsB, sep, trimOn, ignoreCase, ops);
      if (!Object.prototype.hasOwnProperty.call(mapA, kb)) onlyBCount += 1;
      if (!unionSeen[kb]) { unionSeen[kb] = true; unionCount += 1; }
    }

    var out = [];
    var seen = Object.create(null);
    var joinSep = resolveEffectiveSepChar(sep, headerA || rowsA[0] || headerB || rowsB[0]);

    function pickBValue(rowBStr) {
      if (returnColB === 'status') return 'OK';
      var bCols = splitRowCols(rowBStr, sep, ops);
      var numCol = parseInt(returnColB, 10);
      if (!isNaN(numCol) && numCol > 0) {
        return bCols[numCol - 1] !== undefined ? String(bCols[numCol - 1]).trim() : '';
      }
      if (colsB.length > 0) {
        var restCols = [];
        for (var c = 0; c < bCols.length; c++) {
          if (colsB.indexOf(c + 1) === -1) restCols.push(String(bCols[c]).trim());
        }
        return restCols.length > 0 ? restCols.join(joinSep) : 'OK';
      }
      return 'OK';
    }

    if (mode === 'only-a') {
      if (headerA) out.push(headerA);
      for (i = 0; i < rowsA.length; i++) {
        var k1 = extractRowKey(rowsA[i], colsA, sep, trimOn, ignoreCase, ops);
        if (!Object.prototype.hasOwnProperty.call(mapB, k1)) {
          if (dedupeOut && seen[k1]) continue;
          seen[k1] = true;
          out.push(trimOn && colA === 0 ? rowsA[i].trim() : rowsA[i]);
        }
      }
    } else if (mode === 'only-b') {
      if (headerB) out.push(headerB);
      for (i = 0; i < rowsB.length; i++) {
        var k2 = extractRowKey(rowsB[i], colsB, sep, trimOn, ignoreCase, ops);
        if (!Object.prototype.hasOwnProperty.call(mapA, k2)) {
          if (dedupeOut && seen[k2]) continue;
          seen[k2] = true;
          out.push(trimOn && colB === 0 ? rowsB[i].trim() : rowsB[i]);
        }
      }
    } else if (mode === 'common') {
      if (headerA) out.push(headerA);
      for (i = 0; i < rowsA.length; i++) {
        var k3 = extractRowKey(rowsA[i], colsA, sep, trimOn, ignoreCase, ops);
        if (Object.prototype.hasOwnProperty.call(mapB, k3)) {
          if (dedupeOut && seen[k3]) continue;
          seen[k3] = true;
          out.push(trimOn && colA === 0 ? rowsA[i].trim() : rowsA[i]);
        }
      }
    } else if (mode === 'union') {
      if (headerA) out.push(headerA);
      for (i = 0; i < rowsA.length; i++) {
        var k4 = extractRowKey(rowsA[i], colsA, sep, trimOn, ignoreCase, ops);
        if (!seen[k4]) {
          seen[k4] = true;
          out.push(trimOn && colA === 0 ? rowsA[i].trim() : rowsA[i]);
        }
      }
      for (i = 0; i < rowsB.length; i++) {
        var k5 = extractRowKey(rowsB[i], colsB, sep, trimOn, ignoreCase, ops);
        if (!seen[k5]) {
          seen[k5] = true;
          out.push(trimOn && colB === 0 ? rowsB[i].trim() : rowsB[i]);
        }
      }
    } else if (mode === 'lookup') {
      if (headerA) {
        var hdrExtra = returnColB === 'status'
          ? 'ESTADO_B'
          : (headerB ? pickBValue(headerB) : 'VALOR_B');
        out.push((trimOn ? headerA.trim() : headerA) + joinSep + hdrExtra);
      }
      for (i = 0; i < rowsA.length; i++) {
        var rowA = trimOn ? rowsA[i].trim() : rowsA[i];
        var kL = extractRowKey(rowsA[i], colsA, sep, trimOn, ignoreCase, ops);
        if (dedupeOut && seen[kL]) continue;
        seen[kL] = true;
        if (Object.prototype.hasOwnProperty.call(mapB, kL)) {
          out.push(rowA + joinSep + pickBValue(mapB[kL]));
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
      unionCount: unionCount,
      outCount: out.length
    };
  }

  var _cmpState = {
    noteBId: '',
    manualB: '',
    swapped: false,
    mode: 'only-a',
    keyPairs: [{ a: 0, b: 0 }],
    returnColB: 'rest',
    sep: 'auto',
    ignoreCase: false,
    trim: true,
    hasHeader: false,
    dedupe: false,
    notFound: '#N/A'
  };

  function getCmpOpts() {
    var colsA = [];
    var colsB = [];
    for (var i = 0; i < _cmpState.keyPairs.length; i++) {
      var kp = _cmpState.keyPairs[i];
      if (kp.a > 0) colsA.push(kp.a);
      if (kp.b > 0) colsB.push(kp.b);
    }
    return {
      mode: _cmpState.mode,
      colsA: colsA,
      colsB: colsB,
      returnColB: _cmpState.returnColB,
      sep: _cmpState.sep,
      ignoreCase: _cmpState.ignoreCase,
      trim: _cmpState.trim,
      hasHeader: _cmpState.hasHeader,
      dedupe: _cmpState.dedupe,
      notFound: _cmpState.notFound
    };
  }

  function getSampleCols(text, sep) {
    var ops = MMF.scratchpad && MMF.scratchpad.ops;
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].trim() !== '') {
        return splitRowCols(lines[i], sep, ops);
      }
    }
    return [];
  }

  function buildColOptionsHtml(cols, selectedCol, zeroLabel) {
    var esc = MMF.escapeHtml;
    var html = '<option value="0"' + (selectedCol === 0 ? ' selected' : '') + '>' + esc(zeroLabel) + '</option>';
    var maxCols = Math.min(cols.length, 20);
    for (var i = 0; i < maxCols; i++) {
      var sample = String(cols[i] || '').trim();
      if (sample.length > 16) sample = sample.slice(0, 16) + '…';
      var lbl = 'Col ' + (i + 1) + (sample ? (' (' + sample + ')') : '');
      html += '<option value="' + (i + 1) + '"' + (selectedCol === i + 1 ? ' selected' : '') + '>' + esc(lbl) + '</option>';
    }
    return html;
  }

  function buildReturnColBOptionsHtml(cols, selectedVal) {
    var esc = MMF.escapeHtml;
    var html =
      '<option value="rest"' + (selectedVal === 'rest' ? ' selected' : '') + '>Resto de columnas de B</option>' +
      '<option value="status"' + (selectedVal === 'status' ? ' selected' : '') + '>Solo marcar OK / no encontrado</option>';
    var maxCols = Math.min(cols.length, 20);
    for (var i = 0; i < maxCols; i++) {
      var sample = String(cols[i] || '').trim();
      if (sample.length > 16) sample = sample.slice(0, 16) + '…';
      var val = String(i + 1);
      html += '<option value="' + val + '"' + (selectedVal === val ? ' selected' : '') + '>Col ' + (i + 1) + (sample ? (' (' + sample + ')') : '') + '</option>';
    }
    return html;
  }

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
        return { isManual: true, label: 'Texto pegado', text: _cmpState.manualB || '' };
      }
      for (var i = 0; i < others.length; i++) {
        if (others[i].id === _cmpState.noteBId) {
          return { isManual: false, note: others[i], label: others[i].title, text: others[i].content || '' };
        }
      }
      if (others.length > 0) {
        _cmpState.noteBId = others[0].id;
        return { isManual: false, note: others[0], label: others[0].title, text: others[0].content || '' };
      }
      _cmpState.noteBId = '__manual__';
      return { isManual: true, label: 'Texto pegado', text: _cmpState.manualB || '' };
    }

    function getInputs() {
      var target = ctx.getTargetSlice();
      var others = getOtherNotes();
      var srcB = resolveSourceB(others);
      var textA = _cmpState.swapped ? srcB.text : target.text;
      var textB = _cmpState.swapped ? target.text : srcB.text;
      return { target: target, others: others, srcB: srcB, textA: textA, textB: textB };
    }

    function updatePreview() {
      var inp = getInputs();
      var res = compareLists(inp.textA, inp.textB, getCmpOpts());

      var tabCounts = {
        'only-a': res.onlyACount,
        'common': res.commonCount,
        'only-b': res.onlyBCount,
        'lookup': res.countA,
        'union': res.unionCount
      };
      var tabs = paramBody.querySelectorAll('.js-cmp-mode-tab');
      for (var t = 0; t < tabs.length; t++) {
        var mKey = tabs[t].getAttribute('data-cmp-mode');
        tabs[t].classList.toggle('is-active', mKey === _cmpState.mode);
        var cntSpan = tabs[t].querySelector('.sp-cmp-tab-cnt');
        if (cntSpan && Object.prototype.hasOwnProperty.call(tabCounts, mKey)) {
          cntSpan.textContent = String(tabCounts[mKey]);
        }
      }

      var statsEl = paramBody.querySelector('.sp-cmp-stats');
      if (statsEl) {
        statsEl.textContent = 'A: ' + res.countA + ' filas · B: ' + res.countB + ' filas';
      }
      var metaEl = paramBody.querySelector('.sp-rcp-preview-meta');
      if (metaEl) {
        metaEl.textContent = res.outCount + (res.outCount === 1 ? ' línea' : ' líneas');
      }
      var codeEl = paramBody.querySelector('.sp-rcp-preview-code');
      if (codeEl) {
        var lines = res.text ? res.text.split('\n') : [];
        var head = lines.slice(0, 14).join('\n');
        if (lines.length > 14) head += '\n… (+' + (lines.length - 14) + ' líneas más)';
        codeEl.textContent = head || (inp.srcB.text ? '(sin coincidencias / resultado vacío)' : '(pega texto en Lista B o selecciona otra nota)');
      }
      return res;
    }

    function render() {
      var esc = MMF.escapeHtml;
      var inp = getInputs();
      var noteOpts = '';
      for (var ni = 0; ni < inp.others.length; ni++) {
        var n = inp.others[ni];
        noteOpts += '<option value="' + esc(n.id) + '"' + (!inp.srcB.isManual && inp.srcB.note && n.id === inp.srcB.note.id ? ' selected' : '') + '>' + esc(n.title) + '</option>';
      }
      noteOpts += '<option value="__manual__"' + (inp.srcB.isManual ? ' selected' : '') + '>Pegar Lista B aquí…</option>';

      var colsA = getSampleCols(inp.textA, _cmpState.sep);
      var colsB = getSampleCols(inp.textB, _cmpState.sep);
      for (var ki = 0; ki < _cmpState.keyPairs.length; ki++) {
        if (_cmpState.keyPairs[ki].a > colsA.length) _cmpState.keyPairs[ki].a = 0;
        if (_cmpState.keyPairs[ki].b > colsB.length) _cmpState.keyPairs[ki].b = 0;
      }

      var sep = _cmpState.sep;
      var isLookup = _cmpState.mode === 'lookup';

      var keyRowsHtml = '';
      for (var k = 0; k < _cmpState.keyPairs.length; k++) {
        var kp = _cmpState.keyPairs[k];
        var isFirst = k === 0;
        keyRowsHtml +=
          '<div class="sp-rcp-step" data-key-idx="' + k + '">' +
            '<span class="sp-rcp-badge">' + (isFirst ? 'Clave' : ('+ Clave ' + (k + 1))) + '</span>' +
            '<div class="sp-rcp-fields">' +
              '<span class="sp-rcp-sep">A:</span>' +
              '<select class="select select-sm sp-rcp-sel" data-cmp-key-side="a">' + buildColOptionsHtml(colsA, kp.a, isFirst ? 'Línea completa' : '— Ninguna —') + '</select>' +
              '<span class="sp-rcp-sep">B:</span>' +
              '<select class="select select-sm sp-rcp-sel" data-cmp-key-side="b">' + buildColOptionsHtml(colsB, kp.b, isFirst ? 'Línea completa' : '— Ninguna —') + '</select>' +
              (isFirst
                ? '<span class="sp-rcp-sep">Sep.</span>' +
                  '<select class="select select-sm sp-rcp-sel" data-cmp-field="sep">' +
                    '<option value="auto"' + (sep === 'auto' ? ' selected' : '') + '>Auto</option>' +
                    '<option value=";"' + (sep === ';' ? ' selected' : '') + '>;</option>' +
                    '<option value=","' + (sep === ',' ? ' selected' : '') + '>,</option>' +
                    '<option value="|"' + (sep === '|' ? ' selected' : '') + '>|</option>' +
                    '<option value="tab"' + (sep === 'tab' ? ' selected' : '') + '>Tab</option>' +
                    '<option value="space"' + (sep === 'space' ? ' selected' : '') + '>Espacios</option>' +
                  '</select>' +
                  (_cmpState.keyPairs.length < 3 ? '<button type="button" class="btn btn-xs js-cmp-add-key" title="Añadir otra columna para clave compuesta">+ Clave</button>' : '')
                : '<button type="button" class="btn btn-xs js-cmp-rm-key" title="Quitar esta columna clave">×</button>') +
            '</div>' +
          '</div>';
      }

      paramBody.innerHTML =
        '<div class="sp-param-row sp-rcp-head">' +
          '<span class="sp-param-title">Comparar listas</span>' +
          '<span class="sp-rcp-sep">' + (_cmpState.swapped ? 'B (actual) vs A:' : 'A (actual) vs B:') + '</span>' +
          '<select class="select select-sm sp-rcp-rec-sel" data-cmp-field="noteBId">' + noteOpts + '</select>' +
          '<button type="button" class="btn btn-xs js-cmp-swap' + (_cmpState.swapped ? ' is-active' : '') + '" title="Intercambiar Lista A y Lista B">A ↔ B</button>' +
          '<div class="sp-param-actions">' +
            '<button type="button" class="btn btn-xs js-cmp-copy">Copiar</button>' +
            (ctx.openInNewNote ? '<button type="button" class="btn btn-xs js-cmp-new-note" title="Abrir resultado en una nota nueva sin modificar esta">En nota nueva</button>' : '') +
            '<button type="button" class="btn btn-xs btn-primary js-cmp-apply">Aplicar</button>' +
            '<button type="button" class="btn btn-xs js-cmp-close">Cerrar</button>' +
          '</div>' +
        '</div>' +
        '<div class="sp-rcp-workspace">' +
          '<div class="sp-rcp-left">' +
            (inp.srcB.isManual
              ? '<div class="sp-cmp-manual-wrap">' +
                  '<textarea class="sp-cmp-manual-b" data-cmp-field="manualB" spellcheck="false" placeholder="Pega aquí la Lista B (una entrada por línea)…">' + esc(_cmpState.manualB || '') + '</textarea>' +
                '</div>'
              : '') +
            '<div class="sp-cmp-tabs" role="tablist">' +
              '<button type="button" class="sp-cmp-tab js-cmp-mode-tab" data-cmp-mode="only-a">Solo en A <span class="sp-cmp-tab-cnt">0</span></button>' +
              '<button type="button" class="sp-cmp-tab js-cmp-mode-tab" data-cmp-mode="common">Comunes <span class="sp-cmp-tab-cnt">0</span></button>' +
              '<button type="button" class="sp-cmp-tab js-cmp-mode-tab" data-cmp-mode="only-b">Solo en B <span class="sp-cmp-tab-cnt">0</span></button>' +
              '<button type="button" class="sp-cmp-tab js-cmp-mode-tab" data-cmp-mode="lookup">Cruzar A+B <span class="sp-cmp-tab-cnt">0</span></button>' +
              '<button type="button" class="sp-cmp-tab js-cmp-mode-tab" data-cmp-mode="union">Unión <span class="sp-cmp-tab-cnt">0</span></button>' +
            '</div>' +
            keyRowsHtml +
            (isLookup
              ? '<div class="sp-rcp-step">' +
                  '<span class="sp-rcp-badge">Traer de B</span>' +
                  '<div class="sp-rcp-fields">' +
                    '<select class="select select-sm sp-rcp-sel" data-cmp-field="returnColB">' + buildReturnColBOptionsHtml(colsB, _cmpState.returnColB) + '</select>' +
                    '<span class="sp-rcp-sep">Si falta:</span>' +
                    '<input type="text" class="input input-sm sp-rcp-inp is-xs" data-cmp-field="notFound" value="' + esc(_cmpState.notFound) + '" placeholder="#N/A">' +
                  '</div>' +
                '</div>'
              : '') +
            '<div class="sp-param-row sp-cmp-opts-row">' +
              '<label class="sp-rcp-chk"><input type="checkbox" data-cmp-field="hasHeader"' + (_cmpState.hasHeader ? ' checked' : '') + '>1.ª fila cabecera</label>' +
              '<label class="sp-rcp-chk"><input type="checkbox" data-cmp-field="trim"' + (_cmpState.trim ? ' checked' : '') + '>Trim</label>' +
              '<label class="sp-rcp-chk"><input type="checkbox" data-cmp-field="ignoreCase"' + (_cmpState.ignoreCase ? ' checked' : '') + '>Ignorar Aa</label>' +
              '<label class="sp-rcp-chk"><input type="checkbox" data-cmp-field="dedupe"' + (_cmpState.dedupe ? ' checked' : '') + '>Sin duplicados</label>' +
              '<span class="sp-cmp-stats"></span>' +
            '</div>' +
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
      _cmpState[f] = ev.target.value;
      if (f === 'manualB') {
        var colsB = getSampleCols(_cmpState.manualB, _cmpState.sep);
        var selBs = paramBody.querySelectorAll('[data-cmp-key-side="b"]');
        for (var sb = 0; sb < selBs.length; sb++) {
          var kpVal = _cmpState.keyPairs[sb] ? _cmpState.keyPairs[sb].b : 0;
          selBs[sb].innerHTML = buildColOptionsHtml(colsB, kpVal, sb === 0 ? 'Línea completa' : '— Ninguna —');
        }
        var selRet = paramBody.querySelector('[data-cmp-field="returnColB"]');
        if (selRet) selRet.innerHTML = buildReturnColBOptionsHtml(colsB, _cmpState.returnColB);
      }
      updatePreview();
    };

    paramBody.onchange = function (ev) {
      var keySide = ev.target && ev.target.getAttribute('data-cmp-key-side');
      if (keySide) {
        var rowEl = ev.target.closest('[data-key-idx]');
        var kIdx = rowEl ? parseInt(rowEl.getAttribute('data-key-idx'), 10) : -1;
        if (!isNaN(kIdx) && _cmpState.keyPairs[kIdx]) {
          _cmpState.keyPairs[kIdx][keySide] = Math.max(0, parseInt(ev.target.value, 10) || 0);
          updatePreview();
        }
        return;
      }
      var f = ev.target && ev.target.getAttribute('data-cmp-field');
      if (!f) return;
      if (ev.target.type === 'checkbox') {
        _cmpState[f] = !!ev.target.checked;
        updatePreview();
      } else {
        _cmpState[f] = ev.target.value;
        if (f === 'noteBId' || f === 'sep') render();
        else updatePreview();
      }
    };

    paramBody.onclick = function (ev) {
      if (ev.target.closest('.js-cmp-add-key')) {
        if (_cmpState.keyPairs.length < 3) {
          var nextIdx = _cmpState.keyPairs.length + 1;
          _cmpState.keyPairs.push({ a: nextIdx, b: nextIdx });
          render();
        }
        return;
      }
      if (ev.target.closest('.js-cmp-rm-key')) {
        var rmRow = ev.target.closest('[data-key-idx]');
        var rmIdx = rmRow ? parseInt(rmRow.getAttribute('data-key-idx'), 10) : -1;
        if (rmIdx > 0 && rmIdx < _cmpState.keyPairs.length) {
          _cmpState.keyPairs.splice(rmIdx, 1);
          render();
        }
        return;
      }
      var tabBtn = ev.target.closest('.js-cmp-mode-tab');
      if (tabBtn) {
        var nextMode = tabBtn.getAttribute('data-cmp-mode');
        if (nextMode && nextMode !== _cmpState.mode) {
          var needRerender = _cmpState.mode === 'lookup' || nextMode === 'lookup';
          _cmpState.mode = nextMode;
          if (needRerender) render();
          else updatePreview();
        }
        return;
      }
      if (ev.target.closest('.js-cmp-swap')) {
        _cmpState.swapped = !_cmpState.swapped;
        render();
        return;
      }
      if (ev.target.closest('.js-cmp-copy')) {
        var rc = updatePreview();
        ctx.copyText(rc.text, 'Resultado copiado (' + rc.outCount + ' lín.)');
        return;
      }
      if (ev.target.closest('.js-cmp-new-note')) {
        var rn = updatePreview();
        if (!rn.text) { ctx.toast('No hay resultados para abrir en nota nueva'); return; }
        var labels = { 'only-a': 'Solo en A', 'only-b': 'Solo en B', common: 'Comunes', union: 'Unión', lookup: 'Cruce A+B' };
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
    return {
      refresh: function (notesChanged) {
        if (paramBar.hidden) return;
        if (notesChanged) {
          var others = getOtherNotes();
          var selEl = paramBody.querySelector('[data-cmp-field="noteBId"]');
          if (selEl) {
            var esc = MMF.escapeHtml;
            var srcB = resolveSourceB(others);
            var optsHtml = '';
            for (var ni = 0; ni < others.length; ni++) {
              var n = others[ni];
              optsHtml += '<option value="' + esc(n.id) + '"' + (!srcB.isManual && srcB.note && n.id === srcB.note.id ? ' selected' : '') + '>' + esc(n.title) + '</option>';
            }
            optsHtml += '<option value="__manual__"' + (srcB.isManual ? ' selected' : '') + '>Pegar Lista B aquí…</option>';
            selEl.innerHTML = optsHtml;
          }
        }
        updatePreview();
      }
    };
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
