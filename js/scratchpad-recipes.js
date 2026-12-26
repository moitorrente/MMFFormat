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
   * Built-in starter recipes
   * --------------------------------------------------------------- */
  var BUILTIN_RECIPES = [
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
    if (type === 'replace') {
      return { id: id, type: 'replace', enabled: true, find: '', rep: '', useRegex: false, caseSensitive: false };
    }
    if (type === 'clean') {
      return { id: id, type: 'clean', enabled: true, action: 'dedupe' };
    }
    if (type === 'sort') {
      return { id: id, type: 'sort', enabled: true, mode: 'asc' };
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
    // mode === 'between'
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

    if (step.type === 'replace') {
      var findStr = String(step.find || '');
      if (!findStr) return { text: text, error: null };
      var rRes = ops.replaceAll(text, findStr, String(step.rep || ''), {
        useRegex: !!step.useRegex,
        caseSensitive: !!step.caseSensitive
      });
      return { text: rRes.text, error: rRes.error || null };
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

  function runPipeline(inputText, steps) {
    var cur = String(inputText === undefined || inputText === null ? '' : inputText);
    var list = Array.isArray(steps) ? steps : [];
    var stepStats = [];
    var firstError = null;

    for (var i = 0; i < list.length; i++) {
      var st = list[i];
      if (!st || !st.type) continue;
      var inLines = countTextLines(cur);
      if (st.enabled === false) {
        stepStats.push({ id: st.id || i, type: st.type, enabled: false, inLines: inLines, outLines: inLines, error: null });
        continue;
      }
      var res = runSingleStep(cur, st);
      if (res.error) {
        if (!firstError) firstError = 'Paso ' + (i + 1) + ': ' + res.error;
        stepStats.push({ id: st.id || i, type: st.type, enabled: true, inLines: inLines, outLines: inLines, error: res.error });
        continue;
      }
      cur = res.text;
      var outLines = countTextLines(cur);
      stepStats.push({ id: st.id || i, type: st.type, enabled: true, inLines: inLines, outLines: outLines, error: null });
    }

    return {
      text: cur,
      inLines: countTextLines(inputText),
      outLines: countTextLines(cur),
      stepStats: stepStats,
      error: firstError
    };
  }

  /* ---------------------------------------------------------------
   * Saved recipes persistence (localStorage)
   * --------------------------------------------------------------- */
  function loadSavedRecipes() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      var clean = [];
      for (var i = 0; i < parsed.length && clean.length < MAX_SAVED_RECIPES; i++) {
        var r = parsed[i];
        if (!r || typeof r !== 'object' || !r.id || !r.name || !Array.isArray(r.steps)) continue;
        clean.push({
          id: String(r.id),
          name: String(r.name).slice(0, 50),
          builtin: false,
          steps: cloneSteps(r.steps)
        });
      }
      return clean;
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
  var _activeSteps = cloneSteps(BUILTIN_RECIPES[1].steps);
  var _selectedRecipeId = BUILTIN_RECIPES[1].id;

  var STEP_META = [
    { type: 'filter', label: 'Filtrar' },
    { type: 'extract', label: 'Extraer' },
    { type: 'replace', label: 'Reemplazar' },
    { type: 'clean', label: 'Limpiar' },
    { type: 'sort', label: 'Ordenar' },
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
    if (st.type === 'replace') {
      return (
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="find" value="' + esc(st.find || '') + '" placeholder="buscar…">' +
        '<span class="sp-rcp-sep">→</span>' +
        '<input type="text" class="input input-sm sp-rcp-inp is-sm" data-rcp-field="rep" value="' + esc(st.rep || '') + '" placeholder="reemplazar…">' +
        '<label class="sp-rcp-chk" title="Expresión regular"><input type="checkbox" data-rcp-field="useRegex"' + (st.useRegex ? ' checked' : '') + '>.*</label>' +
        '<label class="sp-rcp-chk" title="Mayúsculas/minúsculas"><input type="checkbox" data-rcp-field="caseSensitive"' + (st.caseSensitive ? ' checked' : '') + '>Aa</label>'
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

    paramBar.classList.add('is-stacked');
    paramBar.hidden = false;

    function allRecipes() {
      return BUILTIN_RECIPES.concat(loadSavedRecipes());
    }

    function updatePreviewOnly() {
      var target = ctx.getTargetSlice();
      var res = runPipeline(target.text, _activeSteps);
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
      if (metaEl) {
        metaEl.textContent = res.error
          ? ('⚠ ' + res.error)
          : (res.inLines + ' → ' + res.outLines + (res.outLines === 1 ? ' línea' : ' líneas'));
        metaEl.classList.toggle('is-error', !!res.error);
      }
      if (previewEl) {
        var lines = String(res.text || '').split('\n');
        var head = lines.slice(0, 4).join('\n');
        if (lines.length > 4) head += '\n… (+' + (lines.length - 4) + ' líneas más)';
        previewEl.textContent = head || '(resultado vacío)';
      }
      return res;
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

      var stepsHtml = '';
      if (_activeSteps.length === 0) {
        stepsHtml = '<div class="sp-rcp-empty">Añade uno o varios pasos abajo para transformar el texto.</div>';
      } else {
        for (var i = 0; i < _activeSteps.length; i++) {
          var st = _activeSteps[i];
          stepsHtml +=
            '<div class="sp-rcp-step' + (st.enabled === false ? ' is-disabled' : '') + '" data-step-idx="' + i + '">' +
              '<input type="checkbox" class="sp-rcp-en" data-rcp-field="enabled"' + (st.enabled !== false ? ' checked' : '') + ' title="Activar o desactivar este paso">' +
              '<span class="sp-rcp-badge">' + (i + 1) + '. ' + esc(stepTypeLabel(st.type)) + '</span>' +
              '<div class="sp-rcp-fields">' + renderStepFieldsHtml(st) + '</div>' +
              '<span class="sp-rcp-stat"></span>' +
              '<div class="sp-rcp-move">' +
                '<button type="button" class="btn btn-xs js-rcp-up" title="Subir paso"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
                '<button type="button" class="btn btn-xs js-rcp-dn" title="Bajar paso"' + (i === _activeSteps.length - 1 ? ' disabled' : '') + '>↓</button>' +
                '<button type="button" class="btn btn-xs js-rcp-rm" title="Quitar paso">×</button>' +
              '</div>' +
            '</div>';
        }
      }

      var addChipsHtml = '<span class="sp-rcp-add-lbl">+ Paso:</span>';
      for (var a = 0; a < STEP_META.length; a++) {
        addChipsHtml += '<button type="button" class="sp-param-preset js-rcp-add" data-step-type="' + STEP_META[a].type + '">+ ' + esc(STEP_META[a].label) + '</button>';
      }

      paramBody.innerHTML =
        '<div class="sp-param-row sp-rcp-head">' +
          '<span class="sp-param-title">Receta</span>' +
          '<select class="select select-sm sp-rcp-rec-sel" aria-label="Cargar receta">' + optsHtml + '</select>' +
          '<button type="button" class="btn btn-xs js-rcp-save" title="Guardar esta receta en el navegador">Guardar</button>' +
          (canDelete ? '<button type="button" class="btn btn-xs js-rcp-del" title="Eliminar receta guardada">Borrar</button>' : '') +
          '<div class="sp-param-actions">' +
            '<button type="button" class="btn btn-xs js-rcp-copy">Copiar</button>' +
            '<button type="button" class="btn btn-xs btn-primary js-rcp-apply">Aplicar</button>' +
            '<button type="button" class="btn btn-xs js-rcp-close">Cerrar</button>' +
          '</div>' +
        '</div>' +
        '<div class="sp-rcp-steps">' + stepsHtml + '</div>' +
        '<div class="sp-param-row sp-rcp-add-row">' + addChipsHtml + '</div>' +
        '<div class="sp-rcp-preview">' +
          '<div class="sp-rcp-preview-bar"><span>Vista previa</span><span class="sp-rcp-preview-meta"></span></div>' +
          '<pre class="sp-rcp-preview-code"></pre>' +
        '</div>';

      updatePreviewOnly();
    }

    paramBody.oninput = function (ev) {
      var stepEl = ev.target.closest('.sp-rcp-step');
      if (!stepEl) return;
      var idx = parseInt(stepEl.getAttribute('data-step-idx'), 10);
      var field = ev.target.getAttribute('data-rcp-field');
      if (isNaN(idx) || !_activeSteps[idx] || !field) return;
      if (ev.target.type === 'checkbox') return;
      _activeSteps[idx][field] = ev.target.value;
      updatePreviewOnly();
    };

    paramBody.onchange = function (ev) {
      if (ev.target.classList.contains('sp-rcp-rec-sel')) {
        var selId = ev.target.value;
        _selectedRecipeId = selId;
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

    paramBody.onclick = function (ev) {
      var addBtn = ev.target.closest('.js-rcp-add');
      if (addBtn) {
        if (_activeSteps.length >= MAX_STEPS) {
          ctx.toast('Máximo ' + MAX_STEPS + ' pasos por receta.');
          return;
        }
        _activeSteps.push(createDefaultStep(addBtn.getAttribute('data-step-type')));
        render();
        return;
      }
      var stepEl = ev.target.closest('.sp-rcp-step');
      if (stepEl) {
        var idx = parseInt(stepEl.getAttribute('data-step-idx'), 10);
        if (ev.target.closest('.js-rcp-rm')) {
          _activeSteps.splice(idx, 1);
          render();
          return;
        }
        if (ev.target.closest('.js-rcp-up') && idx > 0) {
          var tmpU = _activeSteps[idx - 1];
          _activeSteps[idx - 1] = _activeSteps[idx];
          _activeSteps[idx] = tmpU;
          render();
          return;
        }
        if (ev.target.closest('.js-rcp-dn') && idx < _activeSteps.length - 1) {
          var tmpD = _activeSteps[idx + 1];
          _activeSteps[idx + 1] = _activeSteps[idx];
          _activeSteps[idx] = tmpD;
          render();
          return;
        }
      }
      if (ev.target.closest('.js-rcp-save')) {
        if (_activeSteps.length === 0) {
          ctx.toast('Añade al menos un paso antes de guardar.');
          return;
        }
        var name = global.prompt ? global.prompt('Nombre para la receta:', '') : '';
        name = String(name || '').trim().slice(0, 50);
        if (!name) return;
        var saved = loadSavedRecipes();
        var newRec = { id: 'rcp_' + Date.now(), name: name, builtin: false, steps: cloneSteps(_activeSteps) };
        saved.unshift(newRec);
        saveUserRecipes(saved);
        _selectedRecipeId = newRec.id;
        ctx.toast('Receta «' + name + '» guardada');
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
        ctx.copyText(resC.text, 'Resultado de la receta copiado (' + resC.outLines + ' lín.)');
        return;
      }
      if (ev.target.closest('.js-rcp-apply')) {
        var target = ctx.getTargetSlice();
        var resA = runPipeline(target.text, _activeSteps);
        if (resA.error) {
          ctx.toast(resA.error);
          return;
        }
        ctx.applyResult(resA.text, 'Receta aplicada (' + resA.inLines + ' → ' + resA.outLines + ' lín.)', target.isSelection);
        ctx.close();
        return;
      }
      if (ev.target.closest('.js-rcp-close')) {
        ctx.close();
      }
    };

    render();
  }

  MMF.scratchpadRecipes = {
    BUILTIN_RECIPES: BUILTIN_RECIPES,
    createDefaultStep: createDefaultStep,
    runPipeline: runPipeline,
    loadSavedRecipes: loadSavedRecipes,
    saveUserRecipes: saveUserRecipes,
    openPanel: openPanel
  };
})(window);
