(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  var STORAGE_KEY = (MMF.storage && MMF.storage.KEYS && MMF.storage.KEYS.scratchpad) || 'mmfformat_scratchpad_v1';
  var MAX_NOTES = 6;
  var MAX_NOTE_CHARS = 250000;
  var MAX_UNDO_STEPS = 40;
  var MAX_FIND_MATCHES = 20000;

  /* ---------------------------------------------------------------
   * Pure text operations (fully testable without DOM)
   * --------------------------------------------------------------- */
  var escapeRegExp = MMF.escapeRegExp || function (str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

  function expandExtended(str) {
    var s = String(str === undefined || str === null ? '' : str);
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '\\' && i + 1 < s.length) {
        var nx = s.charAt(i + 1);
        if (nx === 'n') { out += '\n'; i += 1; continue; }
        if (nx === 'r') { out += '\r'; i += 1; continue; }
        if (nx === 't') { out += '\t'; i += 1; continue; }
        if (nx === '\\') { out += '\\'; i += 1; continue; }
      }
      out += ch;
    }
    return out;
  }

  function buildFindRegex(query, opts) {
    var o = opts || {};
    var raw = String(query === undefined || query === null ? '' : query);
    if (!raw) return { re: null, error: null };
    var flags = o.caseSensitive ? 'g' : 'gi';
    var pattern;
    if (o.useRegex) {
      pattern = raw;
    } else if (o.extended) {
      pattern = escapeRegExp(expandExtended(raw));
    } else {
      pattern = escapeRegExp(raw);
    }
    if (o.wholeWord && !o.useRegex) {
      pattern = '\\b(?:' + pattern + ')\\b';
    }
    try {
      return { re: new RegExp(pattern, flags), error: null };
    } catch (e) {
      return { re: null, error: 'Regex inválida: ' + (e && e.message ? e.message : 'sintaxis') };
    }
  }

  function findAllMatches(text, query, opts) {
    var built = buildFindRegex(query, opts);
    if (built.error) return { matches: [], error: built.error };
    if (!built.re) return { matches: [], error: null };
    var s = String(text || '');
    var matches = [];
    var m;
    var re = built.re;
    re.lastIndex = 0;
    while ((m = re.exec(s)) !== null && matches.length < MAX_FIND_MATCHES) {
      var len = m[0].length;
      if (len === 0) {
        if (re.lastIndex >= s.length) break;
        re.lastIndex += 1;
        continue;
      }
      matches.push({ start: m.index, end: m.index + len });
    }
    return { matches: matches, error: null };
  }

  function replaceAll(text, findQuery, replaceStr, opts) {
    var o = opts || {};
    var built = buildFindRegex(findQuery, o);
    if (built.error) return { text: String(text || ''), count: 0, error: built.error };
    if (!built.re) return { text: String(text || ''), count: 0, error: null };
    var s = String(text || '');
    var repRaw = String(replaceStr === undefined || replaceStr === null ? '' : replaceStr);
    var rep = (o.extended || o.useRegex) ? expandExtended(repRaw) : repRaw;
    var count = 0;
    var re = built.re;
    re.lastIndex = 0;
    var out;
    if (o.useRegex) {
      out = s.replace(re, function () {
        count += 1;
        var args = arguments;
        var full = args[0];
        return rep.replace(/\$(\$|&|\d{1,2})/g, function (_, tok) {
          if (tok === '$') return '$';
          if (tok === '&') return full;
          var idx = parseInt(tok, 10);
          return idx >= 1 && idx < args.length - 2 && args[idx] !== undefined ? args[idx] : '';
        });
      });
    } else {
      out = s.replace(re, function () {
        count += 1;
        return rep;
      });
    }
    return { text: out, count: count, error: null };
  }

  function filterLines(text, query, opts, keepMatching) {
    var built = buildFindRegex(query, opts);
    if (built.error) return { text: String(text || ''), kept: 0, removed: 0, error: built.error };
    if (!built.re) return { text: String(text || ''), kept: 0, removed: 0, error: null };
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    var removed = 0;
    var re = new RegExp(built.re.source, built.re.flags.replace('g', ''));
    for (var i = 0; i < lines.length; i++) {
      var isMatch = re.test(lines[i]);
      if (keepMatching ? isMatch : !isMatch) {
        out.push(lines[i]);
      } else {
        removed += 1;
      }
    }
    return { text: out.join('\n'), kept: out.length, removed: removed, error: null };
  }

  function splitNormalizedLines(text) {
    return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  }

  function sortLines(text, mode) {
    var lines = splitNormalizedLines(text);
    if (mode === 'reverse') {
      lines.reverse();
      return lines.join('\n');
    }
    if (mode === 'numeric') {
      lines.sort(function (a, b) {
        var ma = /-?\d+(?:\.\d+)?/.exec(a);
        var mb = /-?\d+(?:\.\d+)?/.exec(b);
        var na = ma ? parseFloat(ma[0]) : Infinity;
        var nb = mb ? parseFloat(mb[0]) : Infinity;
        if (na !== nb) return na - nb;
        return a.localeCompare(b, 'es', { sensitivity: 'base' });
      });
      return lines.join('\n');
    }
    if (mode === 'length') {
      lines.sort(function (a, b) {
        if (a.length !== b.length) return a.length - b.length;
        return a.localeCompare(b, 'es', { sensitivity: 'base' });
      });
      return lines.join('\n');
    }
    lines.sort(function (a, b) {
      var cmp = a.localeCompare(b, 'es', { sensitivity: 'base' });
      return mode === 'desc' ? -cmp : cmp;
    });
    return lines.join('\n');
  }

  function dedupeLines(text, ignoreCase) {
    var lines = splitNormalizedLines(text);
    var seen = Object.create(null);
    var out = [];
    var removed = 0;
    for (var i = 0; i < lines.length; i++) {
      var k = ignoreCase ? lines[i].toLowerCase() : lines[i];
      if (Object.prototype.hasOwnProperty.call(seen, k)) {
        removed += 1;
      } else {
        seen[k] = true;
        out.push(lines[i]);
      }
    }
    return { text: out.join('\n'), removed: removed };
  }

  function countLineFrequencies(text, ignoreCase) {
    var lines = splitNormalizedLines(text);
    var map = Object.create(null);
    var order = [];
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i].trim();
      if (!raw) continue;
      var k = ignoreCase ? raw.toLowerCase() : raw;
      if (!Object.prototype.hasOwnProperty.call(map, k)) {
        map[k] = { label: raw, count: 0 };
        order.push(k);
      }
      map[k].count += 1;
    }
    order.sort(function (a, b) {
      if (map[b].count !== map[a].count) return map[b].count - map[a].count;
      return map[a].label.localeCompare(map[b].label, 'es', { sensitivity: 'base' });
    });
    var out = [];
    for (var j = 0; j < order.length; j++) {
      var item = map[order[j]];
      out.push(item.label + '  (' + item.count + '×)');
    }
    return out.join('\n');
  }

  function removeEmptyLines(text) {
    var lines = splitNormalizedLines(text);
    return lines.filter(function (l) { return l.trim() !== ''; }).join('\n');
  }

  function trimLines(text) {
    return splitNormalizedLines(text).map(function (l) { return l.trim(); }).join('\n');
  }

  function collapseSpaces(text) {
    return splitNormalizedLines(text).map(function (l) {
      return l.replace(/[ \t]+/g, ' ').trim();
    }).join('\n');
  }

  function numberLines(text) {
    var lines = splitNormalizedLines(text);
    var pad = String(lines.length).length;
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var num = String(i + 1);
      while (num.length < pad) num = '0' + num;
      out.push(num + ': ' + lines[i]);
    }
    return out.join('\n');
  }

  function wrapLinesAffix(text, prefix, suffix, skipEmpty) {
    var p = String(prefix === undefined || prefix === null ? '' : prefix);
    var s = String(suffix === undefined || suffix === null ? '' : suffix);
    return splitNormalizedLines(text).map(function (l) {
      if (skipEmpty && l.trim() === '') return l;
      return p + l + s;
    }).join('\n');
  }

  function detectTemplateSep(sampleLine) {
    var line = String(sampleLine || '');
    if (line.indexOf('\t') !== -1) return '\t';
    if (line.indexOf(';') !== -1) return ';';
    if (line.indexOf('|') !== -1) return '|';
    if (line.indexOf(',') !== -1) return ',';
    return 'space';
  }

  function parseCsvDelimitedRow(line, delim) {
    var out = [];
    var cur = '';
    var inQuotes = false;
    var i = 0;
    while (i < line.length) {
      var ch = line.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line.charAt(i + 1) === '"') {
            cur += '"';
            i += 2;
            continue;
          }
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"' && cur === '') {
          inQuotes = true;
        } else if (ch === delim) {
          out.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      i += 1;
    }
    out.push(cur.trim());
    return out;
  }

  function splitTemplateRow(line, sepMode) {
    var raw = String(line === undefined || line === null ? '' : line).replace(/\r$/, '');
    var mode = sepMode ? String(sepMode).trim() : 'auto';
    if (mode === '' || mode === 'auto') {
      mode = detectTemplateSep(raw);
    }
    if (mode === 'tab' || mode === '\\t') mode = '\t';
    if (/^fw:/i.test(mode)) {
      var widthsStr = mode.slice(3).split(',');
      var cols = [];
      var pos = 0;
      for (var w = 0; w < widthsStr.length; w++) {
        var len = parseInt(widthsStr[w].trim(), 10);
        if (!isNaN(len) && len > 0) {
          cols.push(raw.slice(pos, pos + len).trim());
          pos += len;
        }
      }
      return cols;
    }
    if (mode === 'space') {
      var trimmed = raw.trim();
      return trimmed ? trimmed.split(/\s+/) : [];
    }
    if (mode === ';' || mode === ',' || mode === '|') {
      return parseCsvDelimitedRow(raw, mode);
    }
    return raw.split(mode).map(function (c) { return c.trim(); });
  }

  function applyTemplateModifier(val, mod) {
    var s = val === undefined || val === null ? '' : String(val);
    if (!mod) return s;
    var m = String(mod).trim().toLowerCase();
    if (m === 'sql') return s.replace(/'/g, "''");
    if (m === 'upper') return s.toUpperCase();
    if (m === 'lower') return s.toLowerCase();
    if (m === 'trim') return s.trim();
    if (m === 'json') return JSON.stringify(s);
    return s;
  }

  function applyTemplateToText(text, template, opts) {
    var o = opts || {};
    var tpl = String(template === undefined || template === null ? '' : template);
    tpl = tpl.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    var skipEmpty = o.skipEmpty !== false;
    var hasHeader = !!o.hasHeader;
    var rawLines = String(text || '').replace(/\r\n?/g, '\n').split('\n');

    var activeLines = [];
    for (var r = 0; r < rawLines.length; r++) {
      if (skipEmpty && rawLines[r].trim() === '') continue;
      activeLines.push(rawLines[r]);
    }
    if (activeLines.length === 0) {
      return { output: '', count: 0, detectedSep: o.sep && o.sep !== 'auto' ? o.sep : 'auto', headers: [] };
    }

    var sepInput = o.sep ? String(o.sep).trim() : 'auto';
    var effectiveSep = (!sepInput || sepInput === 'auto') ? detectTemplateSep(activeLines[0]) : sepInput;
    if (effectiveSep === 'tab' || effectiveSep === '\\t') effectiveSep = '\t';

    var headers = [];
    var headerMap = {};
    var startIdx = 0;
    if (hasHeader) {
      var hCols = splitTemplateRow(activeLines[0], effectiveSep);
      for (var h = 0; h < hCols.length; h++) {
        var hName = String(hCols[h] || '').trim();
        headers.push(hName);
        if (hName) headerMap[hName.toLowerCase()] = h;
      }
      startIdx = 1;
    }

    var out = [];
    for (var idx = startIdx; idx < activeLines.length; idx++) {
      var line = activeLines[idx];
      var cols = splitTemplateRow(line, effectiveSep);
      var dataIdx = idx - startIdx;
      var rendered = tpl.replace(/\{\{([^}|]+)(?:\|([^}]+))?\}\}/g, function (_, keyRaw, modRaw) {
        var key = String(keyRaw || '').trim();
        var val = '';
        if (key === 'i') {
          val = String(dataIdx + 1);
        } else if (key === 'i0') {
          val = String(dataIdx);
        } else if (key === 'line') {
          val = line;
        } else if (/^\d+$/.test(key)) {
          var colIdx = parseInt(key, 10) - 1;
          val = (colIdx >= 0 && colIdx < cols.length) ? cols[colIdx] : '';
        } else if (hasHeader) {
          var mapped = headerMap[key.toLowerCase()];
          if (typeof mapped === 'number' && mapped < cols.length) val = cols[mapped];
        }
        return applyTemplateModifier(val, modRaw);
      });
      out.push(rendered);
    }

    return {
      output: out.join('\n'),
      count: out.length,
      detectedSep: effectiveSep === '\t' ? 'tab' : effectiveSep,
      headers: headers
    };
  }

  function joinLines(text, separator, quoteMode) {
    var lines = splitNormalizedLines(text)
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return l !== ''; });
    if (quoteMode === 'sql-in') {
      var quoted = lines.map(function (l) {
        return "'" + l.replace(/'/g, "''") + "'";
      });
      return quoted.join(', ');
    }
    var sep = expandExtended(separator === undefined || separator === null ? ', ' : separator);
    if (quoteMode === 'single') {
      lines = lines.map(function (l) { return "'" + l.replace(/'/g, "''") + "'"; });
    } else if (quoteMode === 'double') {
      lines = lines.map(function (l) { return JSON.stringify(l); });
    }
    return lines.join(sep);
  }

  function splitLines(text, delimiter) {
    var delim = expandExtended(delimiter === undefined || delimiter === null ? ',' : delimiter);
    if (!delim) return String(text || '');
    return String(text || '').split(delim).join('\n');
  }

  function toWords(str) {
    return String(str || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  function changeCase(text, mode) {
    var s = String(text || '');
    if (mode === 'upper') return s.toUpperCase();
    if (mode === 'lower') return s.toLowerCase();
    if (mode === 'title') {
      return s.replace(/\S+/g, function (w) {
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      });
    }
    if (mode === 'camel') {
      return splitNormalizedLines(s).map(function (line) {
        var words = toWords(line);
        return words.map(function (w, idx) {
          var low = w.toLowerCase();
          return idx === 0 ? low : low.charAt(0).toUpperCase() + low.slice(1);
        }).join('');
      }).join('\n');
    }
    if (mode === 'snake') {
      return splitNormalizedLines(s).map(function (line) {
        return toWords(line).map(function (w) { return w.toLowerCase(); }).join('_');
      }).join('\n');
    }
    return s;
  }

  function encodeBase64Utf8(text) {
    try {
      var s = String(text || '');
      if (typeof TextEncoder !== 'undefined') {
        var bytes = new TextEncoder().encode(s);
        var bin = '';
        for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return { ok: true, text: btoa(bin), error: null };
      }
      return { ok: true, text: btoa(unescape(encodeURIComponent(s))), error: null };
    } catch (e) {
      return { ok: false, text: '', error: 'No se pudo codificar en Base64' };
    }
  }

  function decodeBase64Utf8(text) {
    var clean = String(text || '').replace(/\s+/g, '');
    if (!clean) return { ok: true, text: '', error: null };
    if (MMF.decoders && MMF.decoders.decodeUtf8FromBase64) {
      var decoded = MMF.decoders.decodeUtf8FromBase64(clean);
      if (decoded !== null) return { ok: true, text: decoded, error: null };
      return { ok: false, text: '', error: 'Base64 inválido' };
    }
    try {
      var norm = clean.replace(/-/g, '+').replace(/_/g, '/');
      while (norm.length % 4 !== 0) norm += '=';
      return { ok: true, text: decodeURIComponent(escape(atob(norm))), error: null };
    } catch (e) {
      return { ok: false, text: '', error: 'Base64 inválido' };
    }
  }

  function encodeUrl(text) {
    return encodeURIComponent(String(text || ''));
  }

  function decodeUrl(text) {
    var s = String(text || '');
    if (MMF.transforms && MMF.transforms.decodeUrlText) {
      return MMF.transforms.decodeUrlText(s);
    }
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function encodeXmlEntities(text) {
    if (MMF.escapeXmlEntities) return MMF.escapeXmlEntities(String(text || ''), true);
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function decodeXmlEntities(text) {
    if (MMF.unescapeXmlEntities) return MMF.unescapeXmlEntities(String(text || ''));
    return String(text || '');
  }

  function unescapeText(text) {
    if (MMF.transforms && MMF.transforms.unescapeText) {
      return MMF.transforms.unescapeText(String(text || ''));
    }
    return expandExtended(text);
  }

  function fixSuspiciousChars(text) {
    if (MMF.transforms && MMF.transforms.fixSuspiciousChars) {
      return MMF.transforms.fixSuspiciousChars(String(text || ''));
    }
    return { text: String(text || ''), changed: false, totalFixed: 0 };
  }

  function formatStructured(text, indent) {
    var s = String(text || '');
    if (!s.trim() || !MMF.parseTrace || !MMF.formatter) return s;
    var ast = MMF.parseTrace(s);
    var out = MMF.formatter.formatTrace(ast, {
      indent: typeof indent === 'string' ? indent : '  ',
      expandEmbedded: true,
      expandBase64: false
    });
    return out || s;
  }

  function minifyStructured(text) {
    var s = String(text || '');
    if (!s.trim() || !MMF.parseTrace || !MMF.formatter) return s;
    var ast = MMF.parseTrace(s);
    var out = MMF.formatter.formatTrace(ast, {
      minify: true,
      expandEmbedded: false
    });
    return out || s;
  }

  /* ---------------------------------------------------------------
   * Language detection, formatting & 1:1 char-preserving highlighting
   * --------------------------------------------------------------- */
  var LANG_LABELS = {
    auto: 'Auto',
    plain: 'Texto plano',
    json: 'JSON',
    xml: 'XML',
    sql: 'SQL',
    csv: 'CSV',
    http: 'HTTP / Log',
    kv: 'Clave=Valor'
  };

  var LANG_EXTS = {
    plain: 'txt',
    json: 'json',
    xml: 'xml',
    sql: 'sql',
    csv: 'csv',
    http: 'log',
    kv: 'properties'
  };

  function getExtensionForLang(text, lang) {
    var eff = (!lang || lang === 'auto') ? detectLanguage(text) : lang;
    return Object.prototype.hasOwnProperty.call(LANG_EXTS, eff) ? LANG_EXTS[eff] : 'txt';
  }

  function isLikelyBase64(text) {
    var clean = String(text || '').replace(/\s+/g, '');
    if (clean.length < 8 || clean.length % 4 !== 0) return false;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return false;
    if (/^[A-Za-z]+$/.test(clean) && clean.length < 20) return false;
    var hasSignal = /[+/=]/.test(clean) || (/[a-z]/.test(clean) && /[A-Z]/.test(clean)) || (/[A-Za-z]/.test(clean) && /\d/.test(clean));
    if (!hasSignal) return false;
    var dec = decodeBase64Utf8(clean);
    if (!dec.ok || !dec.text) return false;
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFD]/.test(dec.text)) return false;
    return true;
  }

  function detectBase64BinHint(text) {
    if (!MMF.decoders || typeof MMF.decoders.detectBase64Binary !== 'function') return null;
    return MMF.decoders.detectBase64Binary(text);
  }

  function detectActionHints(text) {
    var s = String(text || '');
    var trimmed = s.trim();
    if (!trimmed) {
      return {
        isBase64: false,
        b64Binary: null,
        isUrlEncoded: false,
        isXmlEntities: false,
        isEscaped: false,
        structuredLang: null,
        multiLine: false
      };
    }
    var b64Bin = detectBase64BinHint(trimmed);
    if (b64Bin) {
      return {
        isBase64: false,
        b64Binary: b64Bin,
        isUrlEncoded: false,
        isXmlEntities: false,
        isEscaped: false,
        structuredLang: null,
        multiLine: false
      };
    }
    var det = detectLanguage(trimmed);
    var structuredLang = (det === 'json' || det === 'xml' || det === 'sql') ? det : null;
    var isUrlEnc = /%[0-9A-Fa-f]{2}/.test(trimmed) && decodeUrl(trimmed) !== trimmed;
    var isXmlEnt = /&(?:lt|gt|quot|apos|amp|#\d+|#x[0-9a-fA-F]+);/.test(trimmed);
    var isEsc = structuredLang !== 'json' && /(?:\\n|\\r|\\t|\\"|\\\\)/.test(trimmed);
    return {
      isBase64: structuredLang === null && isLikelyBase64(trimmed),
      b64Binary: null,
      isUrlEncoded: isUrlEnc,
      isXmlEntities: isXmlEnt,
      isEscaped: isEsc,
      structuredLang: structuredLang,
      multiLine: s.indexOf('\n') !== -1
    };
  }

  function detectLanguage(text) {
    var s = String(text || '');
    var trimmed = s.trim();
    if (!trimmed) return 'plain';

    var first = trimmed.charAt(0);
    if (first === '{' || first === '[') {
      try {
        JSON.parse(trimmed);
        return 'json';
      } catch (e) {
        if ((trimmed.charAt(trimmed.length - 1) === '}' || trimmed.charAt(trimmed.length - 1) === ']') && /"[^"]*"\s*:/.test(trimmed)) {
          return 'json';
        }
      }
    }

    if (first === '<' && /^(?:<\?xml\b|<!--|<![A-Z]|<[A-Za-z_][\w:.-]*(?:\s|>|\/))/.test(trimmed)) {
      return 'xml';
    }

    if (/^(?:(?:--[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*)(?:SELECT|INSERT|UPDATE|DELETE|MERGE|WITH|CREATE|ALTER|DROP|TRUNCATE|EXPLAIN|GRANT|REVOKE|DECLARE|BEGIN)\b/i.test(trimmed)) {
      if (/\b(?:FROM|INTO|SET|WHERE|TABLE|VIEW|INDEX|VALUES|AS|JOIN|SELECT)\b/i.test(trimmed) || trimmed.indexOf(';') !== -1) {
        return 'sql';
      }
    }

    if (/^(?:(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+\S+\s+HTTP\/|HTTP\/\d\.\d\s+\d{3})/.test(trimmed)) {
      return 'http';
    }

    var lines = splitNormalizedLines(trimmed);
    var sample = lines.slice(0, Math.min(lines.length, 10));
    var logHits = 0;
    var kvHits = 0;
    var nonEmpty = 0;
    for (var i = 0; i < sample.length; i++) {
      var ln = sample[i].trim();
      if (!ln) continue;
      nonEmpty += 1;
      if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(ln) || /\b(?:ERROR|WARN|WARNING|INFO|DEBUG|TRACE|FATAL)\b/.test(ln)) {
        logHits += 1;
      }
      if (/^[A-Za-z_][\w.-]{0,60}\s*[=:]\s*.*$/.test(ln)) {
        kvHits += 1;
      }
    }
    if (logHits >= 2) return 'http';

    if (nonEmpty >= 2 && MMF.decoders && MMF.decoders.tryParseCsv) {
      if (MMF.decoders.tryParseCsv(trimmed)) return 'csv';
    }

    if (nonEmpty >= 2 && kvHits / nonEmpty >= 0.6) return 'kv';

    return 'plain';
  }

  function formatByLanguage(text, lang, indent) {
    var s = String(text || '');
    var trimmed = s.trim();
    if (!trimmed) return s;
    var eff = (!lang || lang === 'auto') ? detectLanguage(s) : lang;
    var ind = typeof indent === 'string' ? indent : '  ';
    if (eff === 'plain') return s;
    if (eff === 'sql' && MMF.formatter && MMF.formatter.formatSql) {
      return MMF.formatter.formatSql(s, ind, false);
    }
    if (eff === 'json') {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, ind);
      } catch (e) {
        return formatStructured(s, ind);
      }
    }
    return formatStructured(s, ind);
  }

  function escapePreHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function pushTok(out, start, end, cls) {
    if (end > start) out.push({ start: start, end: end, cls: cls || '' });
  }

  function tokenizeJson(s) {
    var tokens = [];
    var re = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false)\b|\bnull\b|[{}\[\]:,]/g;
    var last = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) pushTok(tokens, last, m.index, '');
      var txt = m[0];
      var cls = 'tok-punct';
      if (txt.charAt(0) === '"') {
        var k = re.lastIndex;
        while (k < s.length && (s.charCodeAt(k) === 32 || s.charCodeAt(k) === 9 || s.charCodeAt(k) === 10 || s.charCodeAt(k) === 13)) k += 1;
        cls = s.charAt(k) === ':' ? 'tok-json-key' : 'tok-json-str';
      } else if (txt === 'true' || txt === 'false') {
        cls = 'tok-json-bool';
      } else if (txt === 'null') {
        cls = 'tok-json-null';
      } else if ((txt.charCodeAt(0) >= 48 && txt.charCodeAt(0) <= 57) || txt.charAt(0) === '-') {
        cls = 'tok-json-num';
      }
      pushTok(tokens, m.index, re.lastIndex, cls);
      last = re.lastIndex;
    }
    if (last < s.length) pushTok(tokens, last, s.length, '');
    return tokens;
  }

  function tokenizeXmlTag(tokens, s, base) {
    var sub = s.slice(base);
    var re = /^<\/?([A-Za-z_][\w:.-]*)/;
    var m = re.exec(sub);
    var pos = 0;
    if (m) {
      var openLen = sub.charAt(1) === '/' ? 2 : 1;
      pushTok(tokens, base, base + openLen, 'tok-punct');
      pushTok(tokens, base + openLen, base + openLen + m[1].length, 'tok-xml-tag');
      pos = m[0].length;
    }
    var attrRe = /([A-Za-z_][\w:.-]*)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'=<>`\/]+)|(\s*\/?>)/g;
    attrRe.lastIndex = pos;
    var am;
    var last = pos;
    while ((am = attrRe.exec(sub)) !== null) {
      if (am.index > last) pushTok(tokens, base + last, base + am.index, '');
      if (am[4]) {
        var closeStart = am.index;
        var wsEnd = closeStart;
        while (wsEnd < am.index + am[4].length && /\s/.test(sub.charAt(wsEnd))) wsEnd += 1;
        if (wsEnd > closeStart) pushTok(tokens, base + closeStart, base + wsEnd, '');
        pushTok(tokens, base + wsEnd, base + am.index + am[4].length, 'tok-punct');
      } else {
        var p = am.index;
        pushTok(tokens, base + p, base + p + am[1].length, 'tok-xml-attr');
        p += am[1].length;
        pushTok(tokens, base + p, base + p + am[2].length, 'tok-punct');
        p += am[2].length;
        pushTok(tokens, base + p, base + p + am[3].length, 'tok-xml-attr-val');
      }
      last = attrRe.lastIndex;
    }
    if (last < sub.length) pushTok(tokens, base + last, base + sub.length, '');
  }

  function tokenizeXml(s) {
    var tokens = [];
    var re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?[A-Za-z_][\w:.-]*(?:\s+(?:"[^"]*"|'[^']*'|[^<>'"])*?)?\/?>/g;
    var last = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) pushTok(tokens, last, m.index, 'tok-xml-text');
      var txt = m[0];
      if (txt.indexOf('<!--') === 0) {
        pushTok(tokens, m.index, re.lastIndex, 'tok-comment');
      } else if (txt.indexOf('<![CDATA[') === 0) {
        pushTok(tokens, m.index, re.lastIndex, 'tok-xml-cdata');
      } else if (txt.indexOf('<?') === 0) {
        pushTok(tokens, m.index, re.lastIndex, 'tok-xml-pi');
      } else {
        tokenizeXmlTag(tokens, s.slice(0, re.lastIndex), m.index);
      }
      last = re.lastIndex;
    }
    if (last < s.length) pushTok(tokens, last, s.length, 'tok-xml-text');
    return tokens;
  }

  function tokenizeSql(s) {
    var tokens = [];
    var upperKw = (MMF.formatter && MMF.formatter.SQL_UPPER_KW) || {};
    var funcKw = (MMF.formatter && MMF.formatter.SQL_FUNC_KW) || {};
    if (MMF.formatter && typeof MMF.formatter.tokenizeSql === 'function') {
      var lex = MMF.formatter.tokenizeSql(s);
      var pos = 0;
      for (var i = 0; i < lex.length; i++) {
        var tok = lex[i];
        var len = tok.text.length;
        var cls = '';
        if (tok.kind === 'line-comment' || tok.kind === 'block-comment') {
          cls = 'tok-sql-comment';
        } else if (tok.kind === 'str') {
          cls = 'tok-sql-str';
        } else if (tok.kind === 'ident') {
          cls = 'tok-sql-ident';
        } else if (tok.kind === 'param') {
          cls = 'tok-sql-param';
        } else if (tok.kind === 'num') {
          cls = 'tok-sql-num';
        } else if (tok.kind === 'word') {
          var up = tok.text.toUpperCase();
          if (upperKw[up]) cls = 'tok-sql-kw';
          else if (funcKw[up]) cls = 'tok-sql-fn';
        } else if (tok.kind === 'punct' || tok.kind === 'op') {
          cls = 'tok-punct';
        }
        pushTok(tokens, pos, pos + len, cls);
        pos += len;
      }
      return tokens;
    }
    var re = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|:[A-Za-z_]\w*|\?|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_$]*\b|[(),.;=<>!+\-*/%]/g;
    var last = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) pushTok(tokens, last, m.index, '');
      var txt = m[0];
      var c0 = txt.charAt(0);
      var fCls = '';
      if (txt.indexOf('--') === 0 || txt.indexOf('/*') === 0) {
        fCls = 'tok-sql-comment';
      } else if (c0 === "'") {
        fCls = 'tok-sql-str';
      } else if (c0 === '"') {
        fCls = 'tok-sql-ident';
      } else if (c0 === ':' || c0 === '?') {
        fCls = 'tok-sql-param';
      } else if (c0 >= '0' && c0 <= '9') {
        fCls = 'tok-sql-num';
      } else if ((c0 >= 'A' && c0 <= 'Z') || (c0 >= 'a' && c0 <= 'z') || c0 === '_') {
        var fUp = txt.toUpperCase();
        if (upperKw[fUp]) fCls = 'tok-sql-kw';
        else if (funcKw[fUp]) fCls = 'tok-sql-fn';
      } else {
        fCls = 'tok-punct';
      }
      pushTok(tokens, m.index, re.lastIndex, fCls);
      last = re.lastIndex;
    }
    if (last < s.length) pushTok(tokens, last, s.length, '');
    return tokens;
  }

  function detectCsvDelimSimple(s) {
    var firstNl = s.indexOf('\n');
    var firstLine = firstNl === -1 ? s : s.slice(0, firstNl);
    var cands = [';', '\t', '|', ','];
    var best = ',';
    var bestCnt = 0;
    for (var i = 0; i < cands.length; i++) {
      var cnt = firstLine.split(cands[i]).length - 1;
      if (cnt > bestCnt) { bestCnt = cnt; best = cands[i]; }
    }
    return best;
  }

  function tokenizeCsv(s) {
    var tokens = [];
    var delim = detectCsvDelimSimple(s);
    var pos = 0;
    var len = s.length;
    while (pos < len) {
      var nl = s.indexOf('\n', pos);
      var lineEnd = nl === -1 ? len : nl;
      var col = 0;
      var cellStart = pos;
      var inQuote = false;
      for (var i = pos; i < lineEnd; i++) {
        var ch = s.charAt(i);
        if (ch === '"') {
          if (inQuote && i + 1 < lineEnd && s.charAt(i + 1) === '"') {
            i += 1;
          } else {
            inQuote = !inQuote;
          }
        } else if (!inQuote && ch === delim) {
          pushTok(tokens, cellStart, i, 'tok-csv-c' + (col % 6));
          pushTok(tokens, i, i + 1, 'tok-csv-delim');
          col += 1;
          cellStart = i + 1;
        }
      }
      if (cellStart < lineEnd) pushTok(tokens, cellStart, lineEnd, 'tok-csv-c' + (col % 6));
      if (nl !== -1) pushTok(tokens, nl, nl + 1, '');
      pos = nl === -1 ? len : nl + 1;
    }
    return tokens;
  }

  function tokenizeHttpInline(tokens, s, base, end) {
    var sub = s.slice(base, end);
    var re = /\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|\b(?:ERROR|FATAL|SEVERE)\b|\b(?:WARN|WARNING)\b|\bINFO\b|\b(?:DEBUG|TRACE)\b|https?:\/\/[^\s"'<>]+/g;
    var last = 0;
    var m;
    while ((m = re.exec(sub)) !== null) {
      if (m.index > last) pushTok(tokens, base + last, base + m.index, '');
      var txt = m[0];
      var cls = 'tok-log-ts';
      if (txt === 'ERROR' || txt === 'FATAL' || txt === 'SEVERE') cls = 'tok-log-err';
      else if (txt === 'WARN' || txt === 'WARNING') cls = 'tok-log-warn';
      else if (txt === 'INFO') cls = 'tok-log-info';
      else if (txt === 'DEBUG' || txt === 'TRACE') cls = 'tok-comment';
      else if (txt.indexOf('http') === 0) cls = 'tok-url';
      pushTok(tokens, base + m.index, base + re.lastIndex, cls);
      last = re.lastIndex;
    }
    if (last < sub.length) pushTok(tokens, base + last, base + sub.length, '');
  }

  function tokenizeHttp(s) {
    var tokens = [];
    var pos = 0;
    var len = s.length;
    while (pos < len) {
      var nl = s.indexOf('\n', pos);
      var lineEnd = nl === -1 ? len : nl;
      var line = s.slice(pos, lineEnd);
      var hm;
      if (/^(?:(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+\S+\s+HTTP\/|HTTP\/\d\.\d\s+\d{3})/.test(line)) {
        pushTok(tokens, pos, lineEnd, 'tok-http-start');
      } else if (!/^\d{4}-/.test(line) && (hm = /^([A-Za-z0-9-]+)(:)(\s?.*)$/.exec(line))) {
        pushTok(tokens, pos, pos + hm[1].length, 'mmf-hdr-name');
        pushTok(tokens, pos + hm[1].length, pos + hm[1].length + 1, 'tok-punct');
        pushTok(tokens, pos + hm[1].length + 1, lineEnd, 'mmf-hdr-val');
      } else {
        tokenizeHttpInline(tokens, s, pos, lineEnd);
      }
      if (nl !== -1) pushTok(tokens, nl, nl + 1, '');
      pos = nl === -1 ? len : nl + 1;
    }
    return tokens;
  }

  function tokenizeKv(s) {
    var tokens = [];
    var pos = 0;
    var len = s.length;
    while (pos < len) {
      var nl = s.indexOf('\n', pos);
      var lineEnd = nl === -1 ? len : nl;
      var line = s.slice(pos, lineEnd);
      var trimmed = line.replace(/^\s+/, '');
      var m;
      if (trimmed.indexOf('#') === 0 || trimmed.indexOf('//') === 0) {
        pushTok(tokens, pos, lineEnd, 'tok-comment');
      } else if ((m = /^(\s*)([A-Za-z_][\w.-]*)(\s*[=:]\s*)(.*)$/.exec(line))) {
        var p = pos;
        if (m[1]) { pushTok(tokens, p, p + m[1].length, ''); p += m[1].length; }
        pushTok(tokens, p, p + m[2].length, 'tok-kv-key'); p += m[2].length;
        pushTok(tokens, p, p + m[3].length, 'tok-punct'); p += m[3].length;
        var val = m[4];
        var vTrim = val.trim();
        var vCls = 'tok-kv-val';
        if (/^-?\d+(?:\.\d+)?$/.test(vTrim)) vCls = 'tok-json-num';
        else if (vTrim === 'true' || vTrim === 'false') vCls = 'tok-json-bool';
        else if (vTrim === 'null') vCls = 'tok-json-null';
        pushTok(tokens, p, lineEnd, vCls);
      } else {
        pushTok(tokens, pos, lineEnd, '');
      }
      if (nl !== -1) pushTok(tokens, nl, nl + 1, '');
      pos = nl === -1 ? len : nl + 1;
    }
    return tokens;
  }

  function findMatchingBracket(text, cursorPos) {
    var s = String(text || '');
    var len = s.length;
    if (len === 0) return null;
    var OPEN = { '{': '}', '[': ']', '(': ')' };
    var CLOSE = { '}': '{', ']': '[', ')': '(' };
    var MAX_SCAN = 25000;
    var pos = -1;
    var ch = '';
    if (cursorPos >= 0 && cursorPos < len) {
      var c0 = s.charAt(cursorPos);
      if (OPEN[c0] || CLOSE[c0]) { pos = cursorPos; ch = c0; }
    }
    if (pos === -1 && cursorPos - 1 >= 0 && cursorPos - 1 < len) {
      var c1 = s.charAt(cursorPos - 1);
      if (OPEN[c1] || CLOSE[c1]) { pos = cursorPos - 1; ch = c1; }
    }
    if (pos === -1) return null;
    var depth = 0;
    var scanned = 0;
    if (OPEN[ch]) {
      var want = OPEN[ch];
      for (var i = pos; i < len && scanned < MAX_SCAN; i++, scanned++) {
        var cur = s.charAt(i);
        if (cur === ch) depth += 1;
        else if (cur === want) {
          depth -= 1;
          if (depth === 0) return { open: pos, close: i };
        }
      }
      return null;
    }
    var wantOpen = CLOSE[ch];
    for (var j = pos; j >= 0 && scanned < MAX_SCAN; j--, scanned++) {
      var curB = s.charAt(j);
      if (curB === ch) depth += 1;
      else if (curB === wantOpen) {
        depth -= 1;
        if (depth === 0) return { open: j, close: pos };
      }
    }
    return null;
  }

  function toggleLineComments(text, lang) {
    var s = String(text || '');
    var eff = (!lang || lang === 'auto') ? detectLanguage(s) : lang;
    var lines = s.split('\n');
    var nonEmpty = [];
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].trim().length > 0) nonEmpty.push(lines[i]);
    }
    if (nonEmpty.length === 0) return s;

    if (eff === 'xml') {
      var allXmlCommented = nonEmpty.every(function (ln) {
        var t = ln.trim();
        return t.indexOf('<!--') === 0 && t.slice(-3) === '-->';
      });
      return lines.map(function (ln) {
        if (!ln.trim()) return ln;
        if (allXmlCommented) {
          return ln.replace(/^(\s*)<!--\s?([\s\S]*?)\s?-->(\s*)$/, '$1$2$3');
        }
        var ind = /^(\s*)/.exec(ln)[1];
        return ind + '<!-- ' + ln.slice(ind.length) + ' -->';
      }).join('\n');
    }

    var prefix = eff === 'sql' ? '-- ' : (eff === 'json' || eff === 'http') ? '// ' : '# ';
    var prefixBare = prefix.trim();
    var allCommented = nonEmpty.every(function (ln) {
      var t = ln.trim();
      return t.indexOf(prefix) === 0 || t.indexOf(prefixBare) === 0;
    });
    if (allCommented) {
      return lines.map(function (ln) {
        if (!ln.trim()) return ln;
        var ind = /^(\s*)/.exec(ln)[1];
        var rest = ln.slice(ind.length);
        if (rest.indexOf(prefix) === 0) return ind + rest.slice(prefix.length);
        if (rest.indexOf(prefixBare) === 0) return ind + rest.slice(prefixBare.length);
        return ln;
      }).join('\n');
    }
    var minIndent = null;
    for (var k = 0; k < nonEmpty.length; k++) {
      var indLen = (/^(\s*)/.exec(nonEmpty[k])[1]).length;
      if (minIndent === null || indLen < minIndent) minIndent = indLen;
    }
    if (minIndent === null) minIndent = 0;
    return lines.map(function (ln) {
      if (!ln.trim()) return ln;
      return ln.slice(0, minIndent) + prefix + ln.slice(minIndent);
    }).join('\n');
  }

  function validateJsonSyntax(text) {
    var s = String(text || '');
    if (!s.trim()) return { ok: true };
    try {
      JSON.parse(s);
      return { ok: true };
    } catch (e) {
      var msg = e && e.message ? e.message : 'JSON inválido';
      var line = 1;
      var col = 1;
      var offset = 0;
      if (MMF.parseJson) {
        try {
          var pj = MMF.parseJson(s);
          if (pj && pj.warnings && pj.warnings.length > 0) {
            var w = pj.warnings[0];
            if (typeof w.start === 'number') offset = w.start;
            else if (typeof w.offset === 'number') offset = w.offset;
            if (typeof w.line === 'number') line = w.line;
            if (typeof w.col === 'number') col = w.col;
            if (w.message) msg = w.message;
          }
        } catch (err) { /* fallback */ }
      }
      var posMatch = /position\s+(\d+)/i.exec(msg);
      if (posMatch && offset === 0) {
        offset = parseInt(posMatch[1], 10) || 0;
        var lc = MMF.lineColFromOffset ? MMF.lineColFromOffset(s, offset) : { line: 1, col: 1 };
        line = lc.line;
        col = lc.col;
      } else {
        var lcMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
        if (lcMatch) {
          line = parseInt(lcMatch[1], 10) || 1;
          col = parseInt(lcMatch[2], 10) || 1;
        } else if (offset > 0 && MMF.lineColFromOffset) {
          var lc2 = MMF.lineColFromOffset(s, offset);
          line = lc2.line;
          col = lc2.col;
        }
      }
      return { ok: false, line: line, col: col, offset: offset, message: msg };
    }
  }

  function applyRangeMarksToTokens(s, tokens, matches, activeIdx, extraRanges) {
    var html = [];
    var allMarks = [];
    if (Array.isArray(matches)) {
      for (var mi = 0; mi < matches.length; mi++) {
        allMarks.push({
          start: matches[mi].start,
          end: matches[mi].end,
          tag: 'mark',
          cls: mi === activeIdx ? 'mmf-mark is-mark-active' : 'mmf-mark'
        });
      }
    }
    if (Array.isArray(extraRanges)) {
      for (var ei = 0; ei < extraRanges.length; ei++) {
        allMarks.push(extraRanges[ei]);
      }
    }
    var hasMatches = allMarks.length > 0;
    if (hasMatches) {
      allMarks.sort(function (a, b) { return a.start - b.start; });
    }
    var mIdx = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      var cls = t.cls;
      if (!hasMatches) {
        var chunk = escapePreHtml(s.slice(t.start, t.end));
        html.push(cls ? '<span class="' + cls + '">' + chunk + '</span>' : chunk);
        continue;
      }
      while (mIdx < allMarks.length && allMarks[mIdx].end <= t.start) mIdx += 1;
      var pos = t.start;
      var scan = mIdx;
      while (scan < allMarks.length && allMarks[scan].start < t.end) {
        var m = allMarks[scan];
        if (m.end <= pos) { scan += 1; continue; }
        if (m.start > pos) {
          var before = escapePreHtml(s.slice(pos, m.start));
          html.push(cls ? '<span class="' + cls + '">' + before + '</span>' : before);
        }
        var ovStart = Math.max(pos, m.start);
        var ovEnd = Math.min(t.end, m.end);
        var tag = m.tag || 'mark';
        html.push('<' + tag + ' class="' + m.cls + '">' + escapePreHtml(s.slice(ovStart, ovEnd)) + '</' + tag + '>');
        pos = ovEnd;
        if (m.end <= t.end) {
          scan += 1;
          mIdx = scan;
        } else {
          break;
        }
      }
      if (pos < t.end) {
        var rest = escapePreHtml(s.slice(pos, t.end));
        html.push(cls ? '<span class="' + cls + '">' + rest + '</span>' : rest);
      }
    }
    return html.join('');
  }

  function applyNoteEol(text, eol) {
    var normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    return eol === 'CRLF' ? normalized.replace(/\n/g, '\r\n') : normalized;
  }

  function detectEolMode(rawText) {
    return /\r\n/.test(String(rawText || '')) ? 'CRLF' : 'LF';
  }

  function decorateInvisiblesHtml(html, eolLabel) {
    var eolTag = '<span class="sp-ws-eol" data-eol="' + (eolLabel === 'CRLF' ? 'CRLF' : 'LF') + '"></span>';
    var out = [];
    var i = 0;
    var len = html.length;
    while (i < len) {
      var ch = html.charAt(i);
      if (ch === '<') {
        var gt = html.indexOf('>', i + 1);
        if (gt === -1) { out.push(html.slice(i)); break; }
        out.push(html.slice(i, gt + 1));
        i = gt + 1;
        continue;
      }
      if (ch === ' ' || ch === '\t') {
        var j = i + 1;
        var trail = true;
        while (j < len) {
          var cj = html.charAt(j);
          if (cj === '\n') break;
          if (cj === '<') {
            var g2 = html.indexOf('>', j + 1);
            if (g2 === -1) { trail = false; break; }
            j = g2 + 1;
            continue;
          }
          if (cj !== ' ' && cj !== '\t') { trail = false; break; }
          j += 1;
        }
        var cls = ch === '\t' ? 'sp-ws-tab' : 'sp-ws-sp';
        if (trail) cls += ' is-trail';
        out.push('<span class="' + cls + '">' + ch + '</span>');
        i += 1;
        continue;
      }
      if (ch === '\n') {
        out.push(eolTag + '\n');
        i += 1;
        continue;
      }
      var start = i;
      i += 1;
      while (i < len) {
        var c2 = html.charAt(i);
        if (c2 === '<' || c2 === ' ' || c2 === '\t' || c2 === '\n') break;
        i += 1;
      }
      out.push(html.slice(start, i));
    }
    return out.join('');
  }

  function highlightSyntax(text, lang, matches, activeIdx, extraRanges) {
    var s = String(text || '');
    if (!s) return '';
    var eff = (!lang || lang === 'auto') ? detectLanguage(s) : lang;
    var tokens;
    if (eff === 'json') tokens = tokenizeJson(s);
    else if (eff === 'xml') tokens = tokenizeXml(s);
    else if (eff === 'sql') tokens = tokenizeSql(s);
    else if (eff === 'csv') tokens = tokenizeCsv(s);
    else if (eff === 'http') tokens = tokenizeHttp(s);
    else if (eff === 'kv') tokens = tokenizeKv(s);
    else tokens = [{ start: 0, end: s.length, cls: '' }];
    return applyRangeMarksToTokens(s, tokens, matches, activeIdx, extraRanges);
  }

  /* ---------------------------------------------------------------
   * Isolated localStorage persistence
   * --------------------------------------------------------------- */
  function getSpPrefs() {
    return (MMF.storage && MMF.storage.loadPrefs) ? MMF.storage.loadPrefs() : {};
  }

  function createDefaultState() {
    var p = getSpPrefs();
    return {
      notes: [{ id: 'sp_1', title: 'Nota 1', content: '', lang: p.scratchpadDefaultLang || 'auto', eol: 'LF' }],
      activeId: 'sp_1',
      wrap: !!p.scratchpadDefaultWrap,
      showInvisibles: false
    };
  }

  function loadState() {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) return createDefaultState();
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.notes) || parsed.notes.length === 0) {
        return createDefaultState();
      }
      var clean = [];
      for (var i = 0; i < parsed.notes.length && clean.length < MAX_NOTES; i++) {
        var n = parsed.notes[i];
        if (!n || !n.id) continue;
        var nLang = n.lang && Object.prototype.hasOwnProperty.call(LANG_LABELS, n.lang) ? n.lang : 'auto';
        clean.push({
          id: String(n.id),
          title: String(n.title || ('Nota ' + (clean.length + 1))).slice(0, 32),
          content: typeof n.content === 'string' ? n.content.slice(0, MAX_NOTE_CHARS) : '',
          lang: nLang,
          eol: n.eol === 'CRLF' ? 'CRLF' : 'LF',
          truncated: !!n.truncated,
          originalLength: n.originalLength ? Number(n.originalLength) : 0
        });
      }
      if (clean.length === 0) return createDefaultState();
      var activeId = String(parsed.activeId || clean[0].id);
      if (!clean.some(function (x) { return x.id === activeId; })) activeId = clean[0].id;
      return { notes: clean, activeId: activeId, wrap: !!parsed.wrap, showInvisibles: !!parsed.showInvisibles };
    } catch (e) {
      return createDefaultState();
    }
  }

  var _quotaWarned = false;

  var _truncWarnedNotes = {};

  function saveState(state) {
    try {
      if (!global.localStorage) return true;
      var truncatedActive = false;
      var compact = state.notes.slice(0, MAX_NOTES).map(function (n) {
        var raw = String(n.content || '');
        var wasTrunc = !!n.truncated;
        var origLen = n.originalLength ? Number(n.originalLength) : 0;
        if (raw.length > MAX_NOTE_CHARS) {
          wasTrunc = true;
          origLen = raw.length;
          raw = raw.slice(0, MAX_NOTE_CHARS);
          if (n.id === state.activeId) truncatedActive = true;
        }
        return {
          id: n.id,
          title: n.title,
          content: raw,
          lang: n.lang && Object.prototype.hasOwnProperty.call(LANG_LABELS, n.lang) ? n.lang : 'auto',
          eol: n.eol === 'CRLF' ? 'CRLF' : 'LF',
          truncated: wasTrunc,
          originalLength: wasTrunc ? origLen : 0
        };
      });
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        notes: compact,
        activeId: state.activeId,
        wrap: !!state.wrap,
        showInvisibles: !!state.showInvisibles
      }));
      if (truncatedActive && state.activeId && !_truncWarnedNotes[state.activeId]) {
        _truncWarnedNotes[state.activeId] = true;
        toast('Nota recortada al guardar (>250 KB); el texto completo sigue activo en memoria.', { type: 'warn', duration: 4800 });
      } else if (!truncatedActive && state.activeId && _truncWarnedNotes[state.activeId]) {
        delete _truncWarnedNotes[state.activeId];
      }
      return true;
    } catch (e) {
      if (!_quotaWarned && _callbacks && typeof _callbacks.onToast === 'function') {
        _quotaWarned = true;
        _callbacks.onToast('Almacenamiento local lleno: limpia historial o notas grandes para guardar cambios');
      }
      return false;
    }
  }

  /* ---------------------------------------------------------------
   * UI Controller (completely isolated inside #modal-scratchpad)
   * --------------------------------------------------------------- */
  var _initialized = false;
  var _state = null;
  var _callbacks = {};
  var _undoStacks = {};
  var _redoStacks = {};
  var _lastStackVal = {};
  var _manualUndoTimer = null;
  var _findOpts = { caseSensitive: false, useRegex: false, extended: false, wholeWord: false };
  var _findScope = null;
  var _lastMatches = [];
  var _activeMatchIdx = -1;
  var _paramHandler = null;
  var _paramCopyHandler = null;
  var _paramTokensFn = null;
  var _paramOnChangeFn = null;
  var _lastTemplate = "UPDATE TABLA SET CAMPO = '{{2|sql}}' WHERE ID = '{{1|sql}}';";
  var _lastTemplateSep = 'auto';
  var _lastTemplateFw = '';
  var _lastTemplateHdr = false;
  var _lastAffixPre = "'";
  var _lastAffixSuf = "',";
  var _lastAffixSkipEmpty = true;
  var _lastJoinSep = ', ';
  var _lastJoinQuote = 'none';
  var _lastSplitDelim = ',';
  var _noteSeq = 2;
  var _saveTimer = null;
  var _lastGutterLines = -1;
  var _syncFindUi = null;
  var _runtime = null;
  var _hlRafId = 0;
  var _hlDebounceTimer = 0;
  var _copyFlashTimer = null;
  var _paramPreviewFn = null;
  var _paramPresets = null;
  var HIGHLIGHT_MAX_CHARS = 150000;

  function toast(msg, opts) {
    if (_callbacks.onToast) _callbacks.onToast(msg, opts);
  }

  function getActiveNote() {
    if (!_state) return null;
    return _state.notes.find(function (n) { return n.id === _state.activeId; }) || _state.notes[0];
  }

  function getUndoStack(id) {
    if (!_undoStacks[id]) _undoStacks[id] = [];
    return _undoStacks[id];
  }

  function getRedoStack(id) {
    if (!_redoStacks[id]) _redoStacks[id] = [];
    return _redoStacks[id];
  }

  function pushUndo(noteId, prevVal) {
    var stack = getUndoStack(noteId);
    if (stack.length > 0 && stack[stack.length - 1] === prevVal) return;
    stack.push(prevVal);
    if (stack.length > MAX_UNDO_STEPS) stack.shift();
    _redoStacks[noteId] = [];
  }

  var _flushBound = false;
  function flushPendingSave() {
    if (_saveTimer) {
      clearTimeout(_saveTimer);
      _saveTimer = null;
      if (_state) saveState(_state);
    }
  }

  function scheduleSave() {
    if (_saveTimer) clearTimeout(_saveTimer);
    _saveTimer = setTimeout(function () {
      _saveTimer = null;
      saveState(_state);
    }, 250);
  }

  function init(callbacks) {
    _callbacks = callbacks || {};
  }

  function ensureInit() {
    if (_initialized) return;
    var modal = document.getElementById('modal-scratchpad');
    if (!modal) return;
    _initialized = true;
    if (!_flushBound && global.addEventListener) {
      _flushBound = true;
      global.addEventListener('pagehide', flushPendingSave);
      global.addEventListener('beforeunload', flushPendingSave);
    }
    _state = loadState();
    for (var ns = 0; ns < _state.notes.length; ns++) {
      var mId = /^sp_(\d+)$/.exec(_state.notes[ns].id);
      if (mId) _noteSeq = Math.max(_noteSeq, parseInt(mId[1], 10) + 1);
    }

    var editorWrap = modal.querySelector('.sp-editor-wrap');
    var editor = document.getElementById('sp-editor');
    var editorStage = document.getElementById('sp-editor-stage');
    var activeLineEl = document.getElementById('sp-active-line');
    var highlightEl = document.getElementById('sp-highlight');
    var gutter = document.getElementById('sp-gutter');
    var langSelect = document.getElementById('sp-lang-select');
    var formatBtn = document.getElementById('btn-sp-format');
    var minifyBtn = document.getElementById('btn-sp-minify');
    var dedupeBtn = document.getElementById('btn-sp-dedupe');
    var downloadBtn = document.getElementById('btn-sp-download');
    var scopeBadgeEl = document.getElementById('sp-scope-badge');
    var statusLangEl = document.getElementById('sp-status-lang');
    var statusSuggestEl = document.getElementById('sp-status-suggest');
    var statusWsEl = document.getElementById('sp-status-ws');
    var statusEolEl = document.getElementById('sp-status-eol');
    var ctxMenu = document.getElementById('sp-context-menu');
    var tabsBar = modal.querySelector('.sp-tabs-bar');
    var tabsList = document.getElementById('sp-tabs-list');
    var addTabBtn = document.getElementById('btn-sp-tab-add');
    var fsBtn = document.getElementById('btn-sp-fullscreen');
    var modalCard = modal.querySelector('.mmf-modal-card');
    var findBar = document.getElementById('sp-find-bar');
    var findInp = document.getElementById('sp-find-input');
    var repRow = document.getElementById('sp-replace-row');
    var repToggleBtn = document.getElementById('btn-sp-toggle-replace');
    var repInp = document.getElementById('sp-replace-input');
    var findCount = document.getElementById('sp-find-count');
    var findErr = document.getElementById('sp-find-error');
    var paramBar = document.getElementById('sp-param-bar');
    var paramBody = document.getElementById('sp-param-body');
    var wrapBtn = document.getElementById('btn-sp-wrap');
    var undoBtn = document.getElementById('btn-sp-undo');
    var redoBtn = document.getElementById('btn-sp-redo');
    var fileInp = document.getElementById('sp-file-open');
    var isFullscreen = false;
    var userToggledFullscreen = false;

    function applyWideMode(wideOn) {
      if (!modalCard) return;
      isFullscreen = !!wideOn;
      modalCard.classList.toggle('is-fullscreen', isFullscreen);
      modal.classList.toggle('is-fullscreen-host', isFullscreen);
      if (fsBtn && MMF.icons) {
        fsBtn.innerHTML = isFullscreen ? MMF.icons.minimize : MMF.icons.maximize;
        fsBtn.classList.toggle('is-active', isFullscreen);
        fsBtn.title = isFullscreen ? 'Salir de pantalla completa (Alt+Enter)' : 'Pantalla completa (Alt+Enter)';
      }
      setTimeout(syncHighlightBox, 30);
    }

    var initSpPrefs = getSpPrefs();
    if (initSpPrefs && initSpPrefs.scratchpadDefaultWide) {
      applyWideMode(true);
    }

    if (langSelect && MMF.enhanceSelect) {
      MMF.enhanceSelect(langSelect, { wrapClass: 'sp-lang-select-wrap' });
    }
    if (formatBtn && MMF.icons && MMF.icons.format) formatBtn.innerHTML = MMF.icons.format + ' Formatear';
    if (repToggleBtn && MMF.icons && MMF.icons.chevron) repToggleBtn.innerHTML = MMF.icons.chevron;
    if (fsBtn && MMF.icons && MMF.icons.maximize) fsBtn.innerHTML = MMF.icons.maximize;
    var findToggleBtn = document.getElementById('btn-sp-find-toggle');
    var spPaletteBtn = document.getElementById('btn-sp-palette');
    if (spPaletteBtn) {
      spPaletteBtn.addEventListener('click', function () {
        if (_callbacks && typeof _callbacks.onOpenPalette === 'function') {
          _callbacks.onOpenPalette();
        } else {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
        }
      });
    }
    if (findToggleBtn && MMF.icons && MMF.icons.search) findToggleBtn.innerHTML = MMF.icons.search + ' Buscar';
    var copyBtn = document.getElementById('btn-sp-copy');
    if (copyBtn && MMF.icons && MMF.icons.copy) copyBtn.innerHTML = MMF.icons.copy + ' Copiar';
    var clearBtn = document.getElementById('btn-sp-clear');
    if (clearBtn && MMF.icons && MMF.icons.trash) clearBtn.innerHTML = MMF.icons.trash;
    if (undoBtn && MMF.icons && MMF.icons.undo) undoBtn.innerHTML = MMF.icons.undo;
    if (redoBtn && MMF.icons && MMF.icons.redo) redoBtn.innerHTML = MMF.icons.redo;
    if (wrapBtn && MMF.icons && MMF.icons.wrap) wrapBtn.innerHTML = MMF.icons.wrap + ' Wrap';
    var openFileBtn = document.getElementById('btn-sp-open-file');
    if (openFileBtn && MMF.icons && MMF.icons.folderOpen) openFileBtn.innerHTML = MMF.icons.folderOpen;
    if (downloadBtn && MMF.icons && MMF.icons.download) downloadBtn.innerHTML = MMF.icons.download;
    var findIconEl = document.getElementById('sp-find-icon');
    if (findIconEl && MMF.icons && MMF.icons.search) findIconEl.innerHTML = MMF.icons.search;
    var fpBtn = document.getElementById('btn-sp-find-prev');
    if (fpBtn && MMF.icons && MMF.icons.arrowUp) fpBtn.innerHTML = MMF.icons.arrowUp;
    var fnBtn = document.getElementById('btn-sp-find-next');
    if (fnBtn && MMF.icons && MMF.icons.arrowDown) fnBtn.innerHTML = MMF.icons.arrowDown;
    var fcBtn = document.getElementById('btn-sp-find-close');
    if (fcBtn && MMF.icons && MMF.icons.close) fcBtn.innerHTML = MMF.icons.close;

    function closeSpDropdowns() {
      var menus = modal.querySelectorAll('.dropdown-menu.is-open');
      for (var i = 0; i < menus.length; i++) menus[i].classList.remove('is-open');
      var trs = modal.querySelectorAll('.dropdown-wrap [aria-expanded="true"]');
      for (var j = 0; j < trs.length; j++) trs[j].setAttribute('aria-expanded', 'false');
    }

    function wireSpDropdown(btnId, menuId) {
      var b = document.getElementById(btnId);
      var m = document.getElementById(menuId);
      if (!b || !m) return;
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var wasOpen = m.classList.contains('is-open');
        closeSpDropdowns();
        if (!wasOpen) {
          m.classList.add('is-open');
          b.setAttribute('aria-expanded', 'true');
        }
      });
    }
    wireSpDropdown('btn-sp-sort', 'sp-sort-menu');
    wireSpDropdown('btn-sp-clean', 'sp-clean-menu');
    wireSpDropdown('btn-sp-list', 'sp-list-menu');
    wireSpDropdown('btn-sp-case', 'sp-case-menu');
    wireSpDropdown('btn-sp-codec', 'sp-codec-menu');
    wireSpDropdown('btn-sp-send', 'sp-send-menu');

    modal.addEventListener('click', function (e) {
      if (e.target === modal) {
        closeSpDropdowns();
        modal.classList.remove('is-open');
        return;
      }
      if (!e.target.closest('.dropdown-wrap')) closeSpDropdowns();
    });

    var _wrapGutterRaf = 0;
    var _wrapGutterW = -1;
    function scheduleWrappedGutter() {
      if (_wrapGutterRaf) return;
      var raf = global.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      _wrapGutterRaf = raf(function () {
        _wrapGutterRaf = 0;
        if (!_state || !_state.wrap || !editor || !gutter) return;
        _wrapGutterW = editor.clientWidth;
        if (MMF.renderWrappedGutter && MMF.renderWrappedGutter(gutter, editor)) {
          _lastGutterLines = -2;
        } else {
          _lastGutterLines = -1;
          renderPlainGutter();
        }
      });
    }

    function renderPlainGutter() {
      var lineCount = MMF.countLines ? MMF.countLines(editor.value) : editor.value.split('\n').length;
      if (lineCount === _lastGutterLines) return;
      _lastGutterLines = lineCount;
      var parts = new Array(lineCount);
      for (var i = 0; i < lineCount; i++) parts[i] = String(i + 1);
      gutter.textContent = parts.join('\n');
    }

    function updateGutter() {
      if (!editor || !gutter) return;
      if (_state && _state.wrap) {
        scheduleWrappedGutter();
        return;
      }
      var lineCount = MMF.countLines ? MMF.countLines(editor.value) : editor.value.split('\n').length;
      if (lineCount === _lastGutterLines) return;
      _lastGutterLines = lineCount;
      var parts = new Array(lineCount);
      for (var i = 0; i < lineCount; i++) parts[i] = String(i + 1);
      gutter.textContent = parts.join('\n');
    }

    function updateActiveLine(lineNum) {
      if (!editor || !activeLineEl) return;
      if (_state && _state.wrap) {
        activeLineEl.classList.remove('is-visible');
        return;
      }
      var ln = lineNum;
      if (!ln) {
        var lc0 = MMF.lineColFromOffset ? MMF.lineColFromOffset(editor.value, editor.selectionStart || 0) : { line: 1 };
        ln = lc0.line;
      }
      var lh = parseFloat(global.getComputedStyle ? global.getComputedStyle(editor).lineHeight : '18.75') || 18.75;
      var top = (ln - 1) * lh + 8 - editor.scrollTop;
      var maxH = editor.clientHeight || 0;
      if (maxH <= 0 || top + lh <= 0 || top >= maxH) {
        activeLineEl.classList.remove('is-visible');
        return;
      }
      activeLineEl.style.top = top + 'px';
      activeLineEl.style.height = lh + 'px';
      activeLineEl.classList.add('is-visible');
    }

    function closeCtxMenu() {
      if (ctxMenu) ctxMenu.classList.remove('is-open');
    }

    function updateSmartButtonsAndSuggest(val, start, end) {
      var hasText = !!val.trim();
      var selLen = Math.max(0, end - start);
      var selLines = selLen > 0 ? val.slice(start, end).split('\n').length : 0;
      var note = getActiveNote();
      var rawLang = (note && note.lang) ? note.lang : 'auto';
      var effLang = rawLang === 'auto' ? detectLanguage(val) : rawLang;

      if (scopeBadgeEl) {
        if (selLen > 0) {
          scopeBadgeEl.textContent = selLines > 1 ? ('Sel. ' + selLines + ' lín.') : ('Sel. ' + selLen + ' car.');
          scopeBadgeEl.hidden = false;
        } else {
          scopeBadgeEl.hidden = true;
        }
      }

      var canFormat = hasText && effLang !== 'plain';
      if (formatBtn) {
        formatBtn.disabled = !canFormat;
        formatBtn.title = canFormat
          ? 'Formatear según ' + (LANG_LABELS[effLang] || effLang) + ' (Alt+Shift+F)'
          : (hasText ? 'Sin formato estructurado para texto plano' : 'La nota está vacía');
      }
      if (minifyBtn) {
        minifyBtn.disabled = !canFormat;
        minifyBtn.title = canFormat ? 'Minificar JSON / XML / SQL' : 'Sin formato estructurado para minificar';
      }
      if (dedupeBtn) dedupeBtn.disabled = !hasText;
      if (downloadBtn) downloadBtn.disabled = !val;
      if (clearBtn) clearBtn.disabled = !val;
      if (copyBtn) {
        copyBtn.disabled = !val;
        if (!_copyFlashTimer && MMF.icons && MMF.icons.copy) {
          copyBtn.innerHTML = MMF.icons.copy + (selLen > 0 ? ' Copiar sel.' : ' Copiar');
        }
      }

      if (statusSuggestEl) {
        var headTrim = val.length > 20000 ? val.slice(0, 64).trim() : '';
        var isLongBinB64 = selLen < 4 && val.length > 20000 && /^(?:JVBERi0|iVBORw0KGgo|\/9j\/|R0lGOD|UklGR|UEsDB|data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,)/i.test(headTrim);
        var sample = selLen >= 4 ? val.slice(start, end) : ((val.length <= 20000 || isLongBinB64) ? val : '');
        var hints = sample ? detectActionHints(sample) : null;
        var sug = null;
        if (hints) {
          if (hints.b64Binary) {
            var bInfo = hints.b64Binary;
            var bSz = MMF.formatBytes ? MMF.formatBytes(bInfo.byteLength) : (bInfo.byteLength + ' B');
            sug = { op: 'b64-dl-bin', label: bInfo.binaryLabel + ' Base64 (' + bSz + ') · Descargar .' + bInfo.ext };
          } else if (hints.isBase64) sug = { op: 'b64-dec', label: 'Base64 · Decodificar' };
          else if (hints.isUrlEncoded) sug = { op: 'url-dec', label: 'URL · Decodificar' };
          else if (hints.isXmlEntities) sug = { op: 'xml-dec', label: 'XML · Decodificar' };
          else if (hints.isEscaped) sug = { op: 'unescape', label: 'Escapado · Desescapar' };
        }
        if (sug) {
          statusSuggestEl.setAttribute('data-sp-op', sug.op);
          statusSuggestEl.textContent = sug.label;
          statusSuggestEl.title = (selLen >= 4 ? 'Aplicar sobre selección: ' : 'Aplicar sobre la nota: ') + sug.label;
          statusSuggestEl.hidden = false;
        } else {
          statusSuggestEl.hidden = true;
          statusSuggestEl.removeAttribute('data-sp-op');
        }
      }
    }

    function updateStatus() {
      if (!editor) return;
      var val = editor.value;
      var start = editor.selectionStart || 0;
      var end = editor.selectionEnd || 0;
      var lc = MMF.lineColFromOffset ? MMF.lineColFromOffset(val, start) : { line: 1, col: 1 };
      var lines = MMF.countLines ? MMF.countLines(val) : val.split('\n').length;
      var words = val.trim() ? val.trim().split(/\s+/).length : 0;
      var selLen = Math.max(0, end - start);
      var selLines = selLen > 0 ? val.slice(start, end).split('\n').length : 0;
      var posEl = document.getElementById('sp-status-pos');
      var cntEl = document.getElementById('sp-status-counts');
      if (posEl) {
        var selInfo = '';
        if (selLen > 0) {
          selInfo = ' · Sel: ' + selLen + ' car.' + (selLines > 1 ? ' · ' + selLines + ' lín.' : '');
        }
        posEl.textContent = 'Lín ' + lc.line + ', Col ' + lc.col + selInfo;
      }
      if (cntEl) {
        cntEl.textContent = lines + ' lín. · ' + words + ' pal. · ' + val.length + ' car. · ' + (MMF.formatBytes ? MMF.formatBytes(val.length) : val.length + ' B');
      }
      var note = getActiveNote();
      if (statusWsEl) {
        var wsOn = !!(_state && _state.showInvisibles);
        statusWsEl.classList.toggle('is-active', wsOn);
        statusWsEl.setAttribute('aria-pressed', wsOn ? 'true' : 'false');
      }
      if (statusEolEl) {
        var eolMode = (note && note.eol === 'CRLF') ? 'CRLF' : 'LF';
        statusEolEl.textContent = eolMode;
        statusEolEl.classList.toggle('is-crlf', eolMode === 'CRLF');
        statusEolEl.title = 'Final de línea actual: ' + eolMode + ' (clic para cambiar a ' + (eolMode === 'CRLF' ? 'LF' : 'CRLF') + ')';
      }
      if (undoBtn) undoBtn.disabled = !note || getUndoStack(note.id).length === 0;
      if (redoBtn) redoBtn.disabled = !note || getRedoStack(note.id).length === 0;
      updateActiveLine(lc.line);
      updateSmartButtonsAndSuggest(val, start, end);
      updateJsonValidatorBadge(val, note);
      scheduleHighlightRender(false);
    }

    var _lastJsonErr = null;
    var _lastJsonValidKey = null;
    var statusValidEl = document.getElementById('sp-status-valid');
    if (statusValidEl) {
      statusValidEl.addEventListener('click', function () {
        if (!_lastJsonErr || !editor) return;
        var off = typeof _lastJsonErr.offset === 'number' && _lastJsonErr.offset >= 0 ? _lastJsonErr.offset : 0;
        if (off === 0 && _lastJsonErr.line > 1) {
          var lns = editor.value.split('\n');
          for (var li = 0; li < Math.min(_lastJsonErr.line - 1, lns.length); li++) off += lns[li].length + 1;
        }
        editor.focus();
        editor.setSelectionRange(off, off);
        var lh = parseFloat(global.getComputedStyle ? global.getComputedStyle(editor).lineHeight : '19') || 19;
        editor.scrollTop = Math.max(0, ((_lastJsonErr.line || 1) - 4) * lh);
        updateStatus();
      });
    }

    function updateJsonValidatorBadge(val, note) {
      if (!statusValidEl) return;
      var rawLang = (note && note.lang) ? note.lang : 'auto';
      var effLang = rawLang === 'auto' ? detectLanguage(val) : rawLang;
      if (effLang !== 'json' || !val.trim()) {
        statusValidEl.hidden = true;
        _lastJsonErr = null;
        _lastJsonValidKey = null;
        return;
      }
      var vKey = effLang + '|' + val.length + '|' + val;
      if (vKey === _lastJsonValidKey) return;
      _lastJsonValidKey = vKey;
      var res = validateJsonSyntax(val);
      statusValidEl.hidden = false;
      if (res.ok) {
        _lastJsonErr = null;
        statusValidEl.className = 'sp-status-valid is-ok';
        statusValidEl.textContent = '✓ JSON';
        statusValidEl.title = 'JSON válido';
      } else {
        _lastJsonErr = res;
        statusValidEl.className = 'sp-status-valid is-err';
        statusValidEl.textContent = '⚠ Error lín. ' + (res.line || 1);
        statusValidEl.title = (res.message || 'JSON inválido') + ' (clic para ir al error)';
      }
    }

    function jumpToLine(lineNum) {
      if (!editor) return;
      var val = editor.value || '';
      var totalLines = MMF.countLines ? MMF.countLines(val) : val.split('\n').length;
      var target = Math.max(1, Math.min(totalLines, parseInt(lineNum, 10) || 1));
      var off = 0;
      if (target > 1) {
        var cur = 1;
        for (var i = 0; i < val.length; i++) {
          if (val.charAt(i) === '\n') {
            cur += 1;
            if (cur === target) { off = i + 1; break; }
          }
        }
      }
      editor.focus();
      editor.setSelectionRange(off, off);
      var lh = parseFloat(global.getComputedStyle ? global.getComputedStyle(editor).lineHeight : '19') || 19;
      editor.scrollTop = Math.max(0, (target - 4) * lh);
      updateStatus();
    }

    function openGotoLineBar() {
      if (!editor) return;
      var totalLines = MMF.countLines ? MMF.countLines(editor.value) : editor.value.split('\n').length;
      var lc = MMF.lineColFromOffset ? MMF.lineColFromOffset(editor.value, editor.selectionStart || 0) : { line: 1 };
      openParamBar({
        title: 'Ir a línea',
        fields: [{ name: 'line', label: 'Línea (1–' + totalLines + ')', value: String(lc.line), placeholder: '1' }],
        previewFn: function (vals) {
          var n = parseInt(vals.line, 10);
          if (isNaN(n) || n < 1 || n > totalLines) return 'Introduce un número entre 1 y ' + totalLines;
          return 'Saltar a línea ' + n + ' de ' + totalLines;
        },
        onSubmit: function (vals) {
          jumpToLine(vals.line);
        }
      });
    }

    var statusPosEl = document.getElementById('sp-status-pos');
    if (statusPosEl) {
      statusPosEl.addEventListener('click', openGotoLineBar);
    }

    function syncHighlightBox() {
      if (!editor || !highlightEl) return;
      var vBar = Math.max(0, editor.offsetWidth - editor.clientWidth);
      var hBar = Math.max(0, editor.offsetHeight - editor.clientHeight);
      highlightEl.style.right = vBar + 'px';
      highlightEl.style.bottom = hBar + 'px';
      highlightEl.scrollTop = editor.scrollTop;
      highlightEl.scrollLeft = editor.scrollLeft;
    }

    var _lastHlCache = null;

    function renderHighlight() {
      if (!editor || !highlightEl || !editorStage) return;
      var note = getActiveNote();
      var rawLang = (note && note.lang) ? note.lang : 'auto';
      var val = editor.value || '';
      var effLang = rawLang === 'auto' ? detectLanguage(val) : rawLang;
      if (statusLangEl) {
        var effLabel = LANG_LABELS[effLang] || effLang;
        statusLangEl.textContent = rawLang === 'auto' ? (val.trim() ? 'Auto · ' + effLabel : 'Auto') : effLabel;
      }
      var hasMarks = !!(findBar && !findBar.hidden && _lastMatches.length > 0);
      var tooBig = val.length > HIGHLIGHT_MAX_CHARS;
      var extraRanges = [];
      if (!tooBig && editor) {
        var selS = editor.selectionStart || 0;
        var selE = editor.selectionEnd || 0;
        if (!hasMarks && selE > selS) {
          var selStr = val.slice(selS, selE);
          if (selStr.trim().length >= 2 && selStr.length <= 80 && selStr.indexOf('\n') === -1) {
            var occ = findAllMatches(val, selStr, { caseSensitive: true });
            if (occ.matches && occ.matches.length >= 2) {
              for (var oi = 0; oi < occ.matches.length && oi < 500; oi++) {
                var om = occ.matches[oi];
                if (om.start === selS && om.end === selE) continue;
                extraRanges.push({ start: om.start, end: om.end, tag: 'mark', cls: 'sp-sel-occ' });
              }
              if (scopeBadge) {
                scopeBadge.textContent = 'Sel. ' + selStr.length + ' car. · ' + occ.matches.length + '×';
                scopeBadge.hidden = false;
              }
            }
          }
        } else if (selS === selE) {
          var br = findMatchingBracket(val, selS);
          if (br) {
            extraRanges.push({ start: br.open, end: br.open + 1, tag: 'span', cls: 'sp-bracket-match' });
            extraRanges.push({ start: br.close, end: br.close + 1, tag: 'span', cls: 'sp-bracket-match' });
          }
        }
      }
      var showWs = !!(_state && _state.showInvisibles);
      var eolMode = (note && note.eol === 'CRLF') ? 'CRLF' : 'LF';
      var activeOverlay = !tooBig && (effLang !== 'plain' || hasMarks || extraRanges.length > 0 || showWs);
      editorStage.classList.toggle('has-highlight', activeOverlay);
      if (!activeOverlay) {
        if (_lastHlCache !== null) {
          highlightEl.innerHTML = '';
          _lastHlCache = null;
        }
        return;
      }
      var extraSig = extraRanges.length === 0
        ? ''
        : (extraRanges.length + ':' + extraRanges[0].start + ':' + extraRanges[0].end + ':' + extraRanges[extraRanges.length - 1].start);
      if (
        _lastHlCache &&
        _lastHlCache.val === val &&
        _lastHlCache.effLang === effLang &&
        _lastHlCache.hasMarks === hasMarks &&
        _lastHlCache.matchesRef === (hasMarks ? _lastMatches : null) &&
        _lastHlCache.activeIdx === (hasMarks ? _activeMatchIdx : -1) &&
        _lastHlCache.extraSig === extraSig &&
        _lastHlCache.showWs === showWs &&
        _lastHlCache.eolMode === eolMode
      ) {
        syncHighlightBox();
        return;
      }
      _lastHlCache = {
        val: val,
        effLang: effLang,
        hasMarks: hasMarks,
        matchesRef: hasMarks ? _lastMatches : null,
        activeIdx: hasMarks ? _activeMatchIdx : -1,
        extraSig: extraSig,
        showWs: showWs,
        eolMode: eolMode
      };
      var html = highlightSyntax(val, effLang, hasMarks ? _lastMatches : null, _activeMatchIdx, extraRanges);
      if (showWs) {
        html = decorateInvisiblesHtml(html, eolMode);
      }
      highlightEl.innerHTML = html + '\n';
      syncHighlightBox();
    }

    function scheduleHighlightRender(immediate) {
      if (_hlRafId) {
        if (global.cancelAnimationFrame) global.cancelAnimationFrame(_hlRafId);
        _hlRafId = 0;
      }
      if (_hlDebounceTimer) {
        clearTimeout(_hlDebounceTimer);
        _hlDebounceTimer = 0;
      }
      var len = editor ? editor.value.length : 0;
      if (!immediate && len > 25000) {
        var delay = len > 60000 ? 160 : 100;
        _hlDebounceTimer = setTimeout(function () {
          _hlDebounceTimer = 0;
          renderHighlight();
        }, delay);
        return;
      }
      if (!immediate && len > 4000 && global.requestAnimationFrame) {
        _hlRafId = global.requestAnimationFrame(function () {
          _hlRafId = 0;
          renderHighlight();
        });
        return;
      }
      renderHighlight();
    }

    function setReplaceVisible(open) {
      if (!repRow) return;
      repRow.hidden = !open;
      if (repToggleBtn) {
        repToggleBtn.classList.toggle('is-expanded', !!open);
        repToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
    }

    function closeFindBar(restoreFocus) {
      if (!findBar) return;
      findBar.hidden = true;
      if (findToggleBtn) findToggleBtn.classList.remove('is-active');
      setReplaceVisible(false);
      _lastMatches = [];
      _activeMatchIdx = -1;
      _findScope = null;
      syncFindOptButtons();
      scheduleHighlightRender(true);
      if (restoreFocus && editor) editor.focus();
    }

    function applyWrap() {
      if (!editor || !gutter || !wrapBtn) return;
      var on = !!_state.wrap;
      editor.setAttribute('wrap', on ? 'soft' : 'off');
      editor.classList.toggle('is-wrapped', on);
      if (highlightEl) highlightEl.classList.toggle('is-wrapped', on);
      wrapBtn.classList.toggle('is-active', on);
      if (on && editor.scrollLeft) editor.scrollLeft = 0;
      _lastGutterLines = -1;
      updateGutter();
      syncHighlightBox();
      updateActiveLine();
    }

    function renderTabs() {
      if (!tabsList) return;
      var canClose = _state.notes.length > 1;
      tabsList.innerHTML = _state.notes.map(function (n) {
        var act = n.id === _state.activeId;
        var hasData = !!(n.content && n.content.trim());
        var truncTip = n.truncated
          ? ' · truncada al guardar' + (n.originalLength ? ' (' + MMF.formatBytes(n.originalLength) + ' → 250 KB)' : '')
          : '';
        return (
          '<div class="trace-tab' + (act ? ' is-active' : '') + (hasData ? ' has-data' : '') + (n.truncated ? ' is-truncated' : '') + '" draggable="true" data-note-id="' + MMF.escapeHtml(n.id) + '" role="tab" aria-selected="' + (act ? 'true' : 'false') + '" title="' + MMF.escapeHtml(n.title + ' (doble clic renombrar · clic derecho opciones)' + truncTip) + '">' +
          (n.truncated ? '<span class="trace-tab-trunc" aria-label="Nota truncada al guardar" title="Nota truncada al guardar">✂</span>' : '') +
          '<span class="trace-tab-label">' + MMF.escapeHtml(n.title) + '</span>' +
          (canClose ? '<button type="button" class="trace-tab-close" title="Cerrar nota" aria-label="Cerrar nota"><svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>' : '') +
          '</div>'
        );
      }).join('');
      if (addTabBtn) addTabBtn.disabled = _state.notes.length >= MAX_NOTES;
      var cmpBtn = document.getElementById('btn-sp-compare-notes');
      if (cmpBtn) cmpBtn.hidden = _state.notes.length < 2;
    }

    function syncEditorFromActiveNote() {
      var note = getActiveNote();
      if (!note || !editor) return;
      editor.value = note.content || '';
      _lastStackVal[note.id] = editor.value;
      if (langSelect) {
        langSelect.value = note.lang && Object.prototype.hasOwnProperty.call(LANG_LABELS, note.lang) ? note.lang : 'auto';
        if (MMF.syncCustomSelect) MMF.syncCustomSelect(langSelect);
      }
      _lastGutterLines = -1;
      _findScope = null;
      updateGutter();
      updateStatus();
      applyWrap();
      if (findBar && !findBar.hidden) refreshFindMatches(false);
      else renderHighlight();
      if (_sidePanelCtrl && _sidePanelCtrl.refresh) _sidePanelCtrl.refresh(true);
    }

    var _sidePanelCtrl = null;
    var _sidePanelRefreshTimer = null;
    function scheduleSidePanelRefresh(notesChanged) {
      if (!_sidePanelCtrl || !_sidePanelCtrl.refresh) return;
      if (notesChanged) {
        if (_sidePanelRefreshTimer) { clearTimeout(_sidePanelRefreshTimer); _sidePanelRefreshTimer = null; }
        _sidePanelCtrl.refresh(true);
        return;
      }
      if (_sidePanelRefreshTimer) clearTimeout(_sidePanelRefreshTimer);
      _sidePanelRefreshTimer = setTimeout(function () {
        _sidePanelRefreshTimer = null;
        if (_sidePanelCtrl && _sidePanelCtrl.refresh) _sidePanelCtrl.refresh(false);
      }, 140);
    }

    function createNoteWithContent(title, content) {
      if (_state.notes.length >= MAX_NOTES) {
        toast('Límite de ' + MAX_NOTES + ' notas alcanzado; usa Aplicar o Copiar.');
        return;
      }
      var newId = 'sp_' + (_noteSeq++);
      var cleanTitle = String(title || 'Resultado').slice(0, 32);
      var newLang = (getSpPrefs().scratchpadDefaultLang) || 'auto';
      _state.notes.push({ id: newId, title: cleanTitle, content: String(content || ''), lang: newLang });
      _state.activeId = newId;
      renderTabs();
      syncEditorFromActiveNote();
      saveState(_state);
      toast('Resultado abierto en «' + cleanTitle + '»');
    }

    function commitContentChange(opts) {
      var o = opts || {};
      var note = getActiveNote();
      if (note && editor) {
        if (note.truncated && editor.value !== note.content) {
          note.truncated = false;
          note.originalLength = 0;
          o.tabs = true;
        }
        note.content = editor.value;
      }
      if (o.resetGutter) _lastGutterLines = -1;
      updateGutter();
      updateStatus();
      if (o.immediate) saveState(_state);
      else scheduleSave();
      if (o.tabs) renderTabs();
      if (findBar && !findBar.hidden) refreshFindMatches(false);
      else scheduleHighlightRender(!!o.immediate);
      scheduleSidePanelRefresh(!!o.tabs);
    }

    function applyTextUpdate(nextText, label, useSelection) {
      var note = getActiveNote();
      if (!note || !editor) return;
      var prevFull = editor.value;
      var selStart = editor.selectionStart || 0;
      var selEnd = editor.selectionEnd || 0;
      var finalVal = nextText;
      var hasSel = useSelection && selEnd > selStart;
      if (hasSel) {
        finalVal = prevFull.slice(0, selStart) + nextText + prevFull.slice(selEnd);
      }
      if (finalVal === prevFull) {
        if (label) toast(label + ' (sin cambios)');
        return;
      }
      pushUndo(note.id, prevFull);
      editor.value = finalVal;
      _lastStackVal[note.id] = finalVal;
      if (hasSel) {
        editor.setSelectionRange(selStart, selStart + nextText.length);
      }
      commitContentChange({ resetGutter: true, immediate: true, tabs: true });
      if (label) {
        toast(label, {
          actionLabel: 'Deshacer',
          duration: 4500,
          onAction: function () { stepHistory(false); }
        });
      }
    }

    function getTargetSlice(allowSelection) {
      var s = editor.selectionStart || 0;
      var e = editor.selectionEnd || 0;
      if (allowSelection && e > s) {
        return { text: editor.value.slice(s, e), isSelection: true };
      }
      return { text: editor.value, isSelection: false };
    }

    function stepHistory(isRedo) {
      var note = getActiveNote();
      if (!note || !editor) return;
      if (_manualUndoTimer) {
        clearTimeout(_manualUndoTimer);
        _manualUndoTimer = null;
      }
      var curVal = editor.value;
      var lastVal = _lastStackVal[note.id];
      if (!isRedo && typeof lastVal === 'string' && curVal !== lastVal) {
        getRedoStack(note.id).push(curVal);
        editor.value = lastVal;
        _lastStackVal[note.id] = lastVal;
        commitContentChange({ resetGutter: true, immediate: true, tabs: true });
        return;
      }
      var fromStack = isRedo ? getRedoStack(note.id) : getUndoStack(note.id);
      if (fromStack.length === 0) return;
      var toStack = isRedo ? getUndoStack(note.id) : getRedoStack(note.id);
      toStack.push(curVal);
      editor.value = fromStack.pop();
      _lastStackVal[note.id] = editor.value;
      commitContentChange({ resetGutter: true, immediate: true, tabs: true });
    }

    /* Inline parameter bar (zero window.prompt) with presets & live preview */
    function closeParamBar() {
      if (paramBar) {
        paramBar.hidden = true;
        paramBar.classList.remove('is-stacked', 'is-recipe-panel', 'is-recipe-mode', 'is-compare-mode');
      }
      if (_sidePanelRefreshTimer) {
        clearTimeout(_sidePanelRefreshTimer);
        _sidePanelRefreshTimer = null;
      }
      _sidePanelCtrl = null;
      var rcpBtn = document.getElementById('btn-sp-recipes');
      if (rcpBtn) rcpBtn.classList.remove('is-active');
      if (paramBody) {
        paramBody.oninput = null;
        paramBody.onchange = null;
        paramBody.onclick = null;
        paramBody.onkeydown = null;
        paramBody.ondragstart = null;
        paramBody.ondragover = null;
        paramBody.ondrop = null;
        paramBody.ondragend = null;
        paramBody.innerHTML = '';
      }
      _paramHandler = null;
      _paramCopyHandler = null;
      _paramPreviewFn = null;
      _paramPresets = null;
      _paramTokensFn = null;
      _paramOnChangeFn = null;
    }

    function readParamValues() {
      var vals = {};
      if (!paramBody) return vals;
      var inps = paramBody.querySelectorAll('.sp-param-inp');
      for (var i = 0; i < inps.length; i++) {
        var name = inps[i].getAttribute('data-pname');
        vals[name] = inps[i].type === 'checkbox' ? !!inps[i].checked : inps[i].value;
      }
      return vals;
    }

    function renderParamTokens() {
      if (!paramBody || typeof _paramTokensFn !== 'function') return;
      var tokWrap = paramBody.querySelector('.sp-param-tokens');
      if (!tokWrap) return;
      var tokens = _paramTokensFn(readParamValues()) || [];
      var tHtml = '';
      for (var i = 0; i < tokens.length; i++) {
        var tk = tokens[i];
        if (tk.sep) {
          tHtml += '<span class="sp-param-tok-sep">' + MMF.escapeHtml(tk.sep) + '</span>';
        } else if (tk.mod) {
          tHtml += '<button type="button" class="sp-param-token is-mod" data-mod="' + MMF.escapeHtml(tk.mod) + '"' + (tk.title ? ' title="' + MMF.escapeHtml(tk.title) + '"' : '') + '>' + MMF.escapeHtml(tk.label) + '</button>';
        } else {
          tHtml += '<button type="button" class="sp-param-token' + (tk.cls ? ' ' + MMF.escapeHtml(tk.cls) : '') + '" data-insert="' + MMF.escapeHtml(tk.insert) + '"' + (tk.title ? ' title="' + MMF.escapeHtml(tk.title) + '"' : '') + '>' + MMF.escapeHtml(tk.label) + '</button>';
        }
      }
      tokWrap.innerHTML = tHtml;
    }

    function updateParamPreview() {
      if (!paramBody) return;
      var vals = readParamValues();
      if (typeof _paramOnChangeFn === 'function') _paramOnChangeFn(vals, paramBody);
      if (typeof _paramPreviewFn === 'function') {
        var pvEl = paramBody.querySelector('.sp-param-preview');
        if (pvEl) {
          var raw = _paramPreviewFn(vals);
          if (raw && typeof raw === 'object') {
            var pvTxt = String(raw.text || '');
            pvEl.textContent = pvTxt;
            pvEl.title = raw.title || pvTxt;
            pvEl.classList.toggle('is-warn', !!raw.warn);
            var metaEl = paramBody.querySelector('.sp-param-pv-meta');
            if (metaEl) metaEl.textContent = raw.meta ? String(raw.meta) : '';
            var badgeEl = paramBody.querySelector('.sp-param-sep-badge');
            if (badgeEl) {
              badgeEl.textContent = raw.badge ? String(raw.badge) : '';
              badgeEl.hidden = !raw.badge;
            }
          } else {
            var pv = String(raw || '');
            pvEl.textContent = pv;
            pvEl.title = pv;
            pvEl.classList.remove('is-warn');
          }
        }
      }
      renderParamTokens();
    }

    function renderParamField(f) {
      if (f.type === 'checkbox') {
        return (
          '<label class="chk-pill sp-param-chk-pill">' +
          '<input type="checkbox" class="sp-param-inp" data-pname="' + MMF.escapeHtml(f.name) + '"' + (f.value ? ' checked' : '') + '>' +
          '<span>' + MMF.escapeHtml(f.label) + '</span>' +
          '</label>'
        );
      }
      if (f.type === 'select') {
        var optsHtml = '';
        var opts = f.options || [];
        for (var o = 0; o < opts.length; o++) {
          var opt = opts[o];
          var sel = String(opt.value) === String(f.value) ? ' selected' : '';
          optsHtml += '<option value="' + MMF.escapeHtml(opt.value) + '"' + sel + '>' + MMF.escapeHtml(opt.label) + '</option>';
        }
        return (
          '<label class="sp-param-field">' +
          '<span>' + MMF.escapeHtml(f.label) + '</span>' +
          '<select class="select select-sm sp-param-inp sp-param-select" data-pname="' + MMF.escapeHtml(f.name) + '">' + optsHtml + '</select>' +
          '</label>'
        );
      }
      return (
        '<label class="sp-param-field' + (f.wide ? ' is-wide' : '') + (f.cls ? ' ' + MMF.escapeHtml(f.cls) : '') + '"' + (f.hidden ? ' hidden' : '') + '>' +
        (f.label ? '<span>' + MMF.escapeHtml(f.label) + '</span>' : '') +
        '<input type="text" class="input input-sm sp-param-inp' + (f.wide ? ' is-wide' : '') + (f.mono ? ' is-mono' : '') + '" data-pname="' + MMF.escapeHtml(f.name) + '" value="' + MMF.escapeHtml(f.value || '') + '" placeholder="' + MMF.escapeHtml(f.placeholder || '') + '">' +
        '</label>'
      );
    }

    function openParamBar(config) {
      if (!paramBar || !paramBody) return;
      closeSpDropdowns();
      closeCtxMenu();
      var stacked = !!config.stacked;
      paramBar.classList.toggle('is-stacked', stacked);
      _paramPresets = Array.isArray(config.presets) ? config.presets : null;
      _paramPreviewFn = typeof config.previewFn === 'function' ? config.previewFn : null;
      _paramCopyHandler = typeof config.onCopy === 'function' ? config.onCopy : null;
      _paramTokensFn = typeof config.tokensFn === 'function' ? config.tokensFn : null;
      _paramOnChangeFn = typeof config.onChange === 'function' ? config.onChange : null;

      var actionsHtml =
        '<div class="sp-param-actions">' +
        (_paramCopyHandler ? '<button type="button" class="btn btn-xs js-sp-param-copy">Copiar</button>' : '') +
        '<button type="button" class="btn btn-xs btn-primary js-sp-param-ok">' + MMF.escapeHtml(config.okLabel || 'Aplicar') + '</button>' +
        '<button type="button" class="btn btn-xs js-sp-param-cancel">Cancelar</button>' +
        '</div>';

      var presetsHtml = '';
      if (_paramPresets && _paramPresets.length > 0) {
        presetsHtml += '<div class="sp-param-presets">';
        for (var p = 0; p < _paramPresets.length; p++) {
          presetsHtml += '<button type="button" class="sp-param-preset" data-preset-idx="' + p + '">' + MMF.escapeHtml(_paramPresets[p].label) + '</button>';
        }
        presetsHtml += '</div>';
      }

      var html = '';
      if (stacked) {
        var primaryHtml = '';
        var ctrlHtml = '';
        for (var i = 0; i < config.fields.length; i++) {
          if (config.fields[i].wide) primaryHtml += renderParamField(config.fields[i]);
          else ctrlHtml += renderParamField(config.fields[i]);
        }
        html +=
          '<div class="sp-param-row sp-param-top-row">' +
          '<span class="sp-param-title">' + MMF.escapeHtml(config.title) + '</span>' +
          primaryHtml +
          actionsHtml +
          '</div>' +
          '<div class="sp-param-row sp-param-ctrl-row">' +
          ctrlHtml +
          '<span class="sp-param-sep-badge" hidden></span>' +
          presetsHtml +
          '</div>';
        if (_paramTokensFn) {
          html += '<div class="sp-param-row sp-param-tokens-row"><div class="sp-param-tokens"></div></div>';
        }
        if (_paramPreviewFn) {
          html +=
            '<div class="sp-param-row sp-param-preview-row">' +
            '<pre class="sp-param-preview is-multiline"></pre>' +
            '<span class="sp-param-pv-meta"></span>' +
            '</div>';
        }
      } else {
        html = '<span class="sp-param-title">' + MMF.escapeHtml(config.title) + '</span>';
        for (var j = 0; j < config.fields.length; j++) {
          html += renderParamField(config.fields[j]);
        }
        html += presetsHtml;
        if (_paramPreviewFn) html += '<span class="sp-param-preview"></span>';
        html += actionsHtml;
      }

      paramBody.innerHTML = html;
      paramBar.hidden = false;
      _paramHandler = config.onApply;
      updateParamPreview();
      var firstInp = paramBody.querySelector('.sp-param-inp.is-wide') || paramBody.querySelector('.sp-param-inp');
      if (firstInp) { firstInp.focus(); if (firstInp.select) firstInp.select(); }
    }

    function submitParamBar() {
      if (!paramBody || typeof _paramHandler !== 'function') return;
      var vals = readParamValues();
      var fn = _paramHandler;
      closeParamBar();
      fn(vals);
    }

    if (paramBody) {
      paramBody.addEventListener('click', function (e) {
        var tokBtn = e.target.closest('.sp-param-token');
        if (tokBtn) {
          var targetInp = paramBody.querySelector('.sp-param-inp.is-wide') || paramBody.querySelector('.sp-param-inp[type="text"]');
          var mod = tokBtn.getAttribute('data-mod');
          if (mod && targetInp) {
            var tv = targetInp.value || '';
            var cur = typeof targetInp.selectionStart === 'number' ? targetInp.selectionStart : tv.length;
            var re = /\{\{([^}|]+)(?:\|([^}]+))?\}\}/g;
            var m;
            var found = [];
            while ((m = re.exec(tv)) !== null) {
              found.push({ start: m.index, end: m.index + m[0].length, key: m[1].trim(), mod: m[2] ? m[2].trim().toLowerCase() : '' });
            }
            if (found.length === 0) {
              toast('Inserta primero una columna (ej. {{1}})');
              targetInp.focus();
              return;
            }
            var chosen = null;
            for (var fi = 0; fi < found.length; fi++) {
              if (cur >= found[fi].start && cur <= found[fi].end) { chosen = found[fi]; break; }
            }
            if (!chosen) {
              for (var bi = found.length - 1; bi >= 0; bi--) {
                if (found[bi].end <= cur) { chosen = found[bi]; break; }
              }
            }
            if (!chosen) chosen = found[0];
            var nextMod = chosen.mod === mod ? '' : mod;
            var replacement = '{{' + chosen.key + (nextMod ? '|' + nextMod : '') + '}}';
            targetInp.value = tv.slice(0, chosen.start) + replacement + tv.slice(chosen.end);
            var nextPos = chosen.start + replacement.length;
            targetInp.focus();
            try { targetInp.setSelectionRange(nextPos, nextPos); } catch (err2) { /* ignore */ }
            updateParamPreview();
            return;
          }
          var ins = tokBtn.getAttribute('data-insert') || '';
          if (targetInp && ins) {
            var s = typeof targetInp.selectionStart === 'number' ? targetInp.selectionStart : targetInp.value.length;
            var en = typeof targetInp.selectionEnd === 'number' ? targetInp.selectionEnd : s;
            targetInp.value = targetInp.value.slice(0, s) + ins + targetInp.value.slice(en);
            targetInp.focus();
            try { targetInp.setSelectionRange(s + ins.length, s + ins.length); } catch (err) { /* ignore */ }
            updateParamPreview();
          }
          return;
        }
        var presetBtn = e.target.closest('.sp-param-preset');
        if (presetBtn && _paramPresets) {
          var pIdx = parseInt(presetBtn.getAttribute('data-preset-idx'), 10);
          var pr = _paramPresets[pIdx];
          if (pr && pr.vals) {
            var keys = Object.keys(pr.vals);
            for (var k = 0; k < keys.length; k++) {
              var inp = paramBody.querySelector('.sp-param-inp[data-pname="' + keys[k] + '"]');
              if (inp) inp.value = pr.vals[keys[k]];
            }
            updateParamPreview();
          }
          return;
        }
        if (e.target.closest('.js-sp-param-ok')) submitParamBar();
        else if (e.target.closest('.js-sp-param-copy') && typeof _paramCopyHandler === 'function') _paramCopyHandler(readParamValues());
        else if (e.target.closest('.js-sp-param-cancel')) closeParamBar();
      });
      paramBody.addEventListener('input', function (e) {
        if (e.target.classList && e.target.classList.contains('sp-param-inp')) updateParamPreview();
      });
      paramBody.addEventListener('change', function (e) {
        if (e.target.classList && e.target.classList.contains('sp-param-inp')) updateParamPreview();
      });
      paramBody.addEventListener('keydown', function (e) {
        if (paramBar && paramBar.classList.contains('is-recipe-panel')) {
          if (e.key === 'Escape' && (!e.target || !e.target.classList || !e.target.classList.contains('sp-rcp-save-inp'))) {
            e.preventDefault();
            e.stopPropagation();
            closeParamBar();
            editor.focus();
          }
          return;
        }
        if (e.key === 'Enter') { e.preventDefault(); submitParamBar(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeParamBar(); editor.focus(); }
      });
    }

    /* Find & Replace */
    function syncFindOptButtons() {
      var bc = document.getElementById('sp-find-case');
      var bw = document.getElementById('sp-find-word');
      var br = document.getElementById('sp-find-regex');
      var be = document.getElementById('sp-find-ext');
      var bs = document.getElementById('sp-find-sel');
      if (bc) { bc.classList.toggle('is-active', _findOpts.caseSensitive); bc.setAttribute('aria-pressed', String(!!_findOpts.caseSensitive)); }
      if (bw) { bw.classList.toggle('is-active', !!_findOpts.wholeWord); bw.setAttribute('aria-pressed', String(!!_findOpts.wholeWord)); }
      if (br) { br.classList.toggle('is-active', _findOpts.useRegex); br.setAttribute('aria-pressed', String(!!_findOpts.useRegex)); }
      if (be) { be.classList.toggle('is-active', _findOpts.extended); be.setAttribute('aria-pressed', String(!!_findOpts.extended)); }
      if (bs) { bs.classList.toggle('is-active', !!_findScope); bs.setAttribute('aria-pressed', String(!!_findScope)); }
    }

    function refreshFindMatches(jumpToFirst) {
      if (!findInp || !findCount || !findErr) return;
      var q = findInp.value;
      if (!q) {
        _lastMatches = [];
        _activeMatchIdx = -1;
        findCount.textContent = '';
        findErr.hidden = true;
        renderHighlight();
        return;
      }
      var res;
      if (_findScope && _findScope.end > _findScope.start && _findScope.end <= editor.value.length) {
        var subRes = findAllMatches(editor.value.slice(_findScope.start, _findScope.end), q, _findOpts);
        if (subRes.error) res = subRes;
        else {
          res = {
            error: null,
            matches: subRes.matches.map(function (m) {
              return { start: m.start + _findScope.start, end: m.end + _findScope.start };
            })
          };
        }
      } else {
        res = findAllMatches(editor.value, q, _findOpts);
      }
      if (res.error) {
        _lastMatches = [];
        _activeMatchIdx = -1;
        findCount.textContent = '0/0';
        findErr.textContent = res.error;
        findErr.hidden = false;
        renderHighlight();
        return;
      }
      findErr.hidden = true;
      _lastMatches = res.matches;
      if (_lastMatches.length === 0) {
        _activeMatchIdx = -1;
        findCount.textContent = '0/0';
        renderHighlight();
        return;
      }
      if (jumpToFirst || _activeMatchIdx < 0 || _activeMatchIdx >= _lastMatches.length) {
        _activeMatchIdx = 0;
      }
      findCount.textContent = (_activeMatchIdx + 1) + '/' + _lastMatches.length;
      if (jumpToFirst) scrollToActiveMatch();
      else renderHighlight();
    }

    function scrollToActiveMatch() {
      if (_activeMatchIdx < 0 || !_lastMatches[_activeMatchIdx]) {
        renderHighlight();
        return;
      }
      var m = _lastMatches[_activeMatchIdx];
      var lc = MMF.lineColFromOffset ? MMF.lineColFromOffset(editor.value, m.start) : { line: 1 };
      var lh = parseFloat(window.getComputedStyle ? window.getComputedStyle(editor).lineHeight : '19') || 19;
      editor.scrollTop = Math.max(0, (lc.line - 4) * lh);
      renderHighlight();
    }

    function navigateMatch(delta) {
      if (_lastMatches.length === 0) { refreshFindMatches(true); return; }
      _activeMatchIdx = (_activeMatchIdx + delta + _lastMatches.length) % _lastMatches.length;
      if (findCount) findCount.textContent = (_activeMatchIdx + 1) + '/' + _lastMatches.length;
      scrollToActiveMatch();
    }

    function openFindUi(isReplace) {
      if (!findBar || !findInp) return;
      var wasHidden = findBar.hidden;
      findBar.hidden = false;
      if (findToggleBtn) findToggleBtn.classList.add('is-active');
      if (wasHidden) setReplaceVisible(!!isReplace);
      else if (isReplace) setReplaceVisible(true);
      syncFindOptButtons();
      var selStart = editor.selectionStart || 0;
      var selEnd = editor.selectionEnd || 0;
      if (selEnd > selStart) {
        var sel = editor.value.slice(selStart, selEnd);
        if (sel.length <= 80 && sel.indexOf('\n') === -1) findInp.value = sel;
      }
      refreshFindMatches(false);
      if (isReplace && repInp) {
        repInp.focus();
        repInp.select();
      } else {
        findInp.focus();
        findInp.select();
      }
    }

    _syncFindUi = {
      open: openFindUi,
      close: closeFindBar,
      syncBox: syncHighlightBox
    };

    if (repToggleBtn) {
      repToggleBtn.addEventListener('click', function () {
        var nextOpen = repRow ? repRow.hidden : true;
        setReplaceVisible(nextOpen);
        if (nextOpen && repInp) { repInp.focus(); repInp.select(); }
        else if (findInp) findInp.focus();
      });
    }
    if (findToggleBtn) {
      findToggleBtn.addEventListener('click', function () {
        if (findBar.hidden) openFindUi(false);
        else closeFindBar(true);
      });
    }
    var findCloseBtn = document.getElementById('btn-sp-find-close');
    if (findCloseBtn) findCloseBtn.addEventListener('click', function () { closeFindBar(true); });
    if (findInp) {
      findInp.addEventListener('input', function () { refreshFindMatches(true); });
      findInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); navigateMatch(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFindBar(true); }
      });
    }
    if (repInp) {
      repInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) doReplaceAll();
          else doReplaceOne();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeFindBar(true);
        }
      });
    }

    function bindFindOpt(id, key) {
      var b = document.getElementById(id);
      if (!b) return;
      b.addEventListener('click', function () {
        _findOpts[key] = !_findOpts[key];
        syncFindOptButtons();
        refreshFindMatches(false);
      });
    }
    bindFindOpt('sp-find-case', 'caseSensitive');
    bindFindOpt('sp-find-word', 'wholeWord');
    bindFindOpt('sp-find-regex', 'useRegex');
    bindFindOpt('sp-find-ext', 'extended');
    var findSelBtn = document.getElementById('sp-find-sel');
    if (findSelBtn) {
      findSelBtn.addEventListener('click', function () {
        if (_findScope) {
          _findScope = null;
        } else {
          var s0 = editor.selectionStart || 0;
          var e0 = editor.selectionEnd || 0;
          if (e0 <= s0) {
            toast('Selecciona un bloque de texto primero');
            return;
          }
          _findScope = { start: s0, end: e0 };
        }
        syncFindOptButtons();
        refreshFindMatches(false);
      });
    }

    var pBtn = document.getElementById('btn-sp-find-prev');
    var nBtn = document.getElementById('btn-sp-find-next');
    if (pBtn) pBtn.addEventListener('click', function () { navigateMatch(-1); });
    if (nBtn) nBtn.addEventListener('click', function () { navigateMatch(1); });

    function doReplaceOne() {
      var q = findInp ? findInp.value : '';
      if (!q) return;
      if (_lastMatches.length === 0) refreshFindMatches(false);
      if (_lastMatches.length === 0) { toast('Sin coincidencias'); return; }
      if (_activeMatchIdx < 0) _activeMatchIdx = 0;
      var m = _lastMatches[_activeMatchIdx];
      var sub = editor.value.slice(m.start, m.end);
      var r = replaceAll(sub, q, repInp ? repInp.value : '', _findOpts);
      if (r.error) { toast(r.error); return; }
      if (_findScope) {
        _findScope.end += (r.text.length - sub.length);
      }
      var nextFull = editor.value.slice(0, m.start) + r.text + editor.value.slice(m.end);
      applyTextUpdate(nextFull, '1 reemplazo aplicado', false);
    }

    function doReplaceAll() {
      var q = findInp ? findInp.value : '';
      if (!q) return;
      if (_findScope && _findScope.end > _findScope.start && _findScope.end <= editor.value.length) {
        var origSub = editor.value.slice(_findScope.start, _findScope.end);
        var rs = replaceAll(origSub, q, repInp ? repInp.value : '', _findOpts);
        if (rs.error) { toast(rs.error); return; }
        if (rs.count === 0) { toast('Sin coincidencias en selección'); return; }
        var nextScoped = editor.value.slice(0, _findScope.start) + rs.text + editor.value.slice(_findScope.end);
        _findScope.end = _findScope.start + rs.text.length;
        applyTextUpdate(nextScoped, rs.count + (rs.count === 1 ? ' reemplazo en selección' : ' reemplazos en selección'), false);
        return;
      }
      var r = replaceAll(editor.value, q, repInp ? repInp.value : '', _findOpts);
      if (r.error) { toast(r.error); return; }
      if (r.count === 0) { toast('Sin coincidencias para reemplazar'); return; }
      applyTextUpdate(r.text, r.count + (r.count === 1 ? ' reemplazo' : ' reemplazos'), false);
    }

    function doFilterLines(keep) {
      var q = findInp ? findInp.value : '';
      if (!q) { toast('Escribe un patrón primero'); return; }
      if (_findScope && _findScope.end > _findScope.start && _findScope.end <= editor.value.length) {
        var fs = filterLines(editor.value.slice(_findScope.start, _findScope.end), q, _findOpts, keep);
        if (fs.error) { toast(fs.error); return; }
        var nextF = editor.value.slice(0, _findScope.start) + fs.text + editor.value.slice(_findScope.end);
        _findScope.end = _findScope.start + fs.text.length;
        applyTextUpdate(nextF, (keep ? 'Mantenidas ' + fs.kept : 'Eliminadas ' + fs.removed) + ' líneas (sel.)', false);
        return;
      }
      var r = filterLines(editor.value, q, _findOpts, keep);
      if (r.error) { toast(r.error); return; }
      applyTextUpdate(
        r.text,
        (keep ? 'Mantenidas ' + r.kept : 'Eliminadas ' + r.removed) + ' líneas',
        false
      );
    }

    var repOneBtn = document.getElementById('btn-sp-replace-one');
    var repAllBtn = document.getElementById('btn-sp-replace-all');
    var keepLnBtn = document.getElementById('btn-sp-keep-lines');
    var dropLnBtn = document.getElementById('btn-sp-drop-lines');
    if (repOneBtn) repOneBtn.addEventListener('click', doReplaceOne);
    if (repAllBtn) repAllBtn.addEventListener('click', doReplaceAll);
    if (keepLnBtn) keepLnBtn.addEventListener('click', function () { doFilterLines(true); });
    if (dropLnBtn) dropLnBtn.addEventListener('click', function () { doFilterLines(false); });

    /* Centralized op & action runners (reused by toolbar, context menu, status pill & Ctrl+K) */
    function downloadActiveNote() {
      if (!editor.value) { toast('La nota está vacía'); return; }
      var note = getActiveNote();
      var ext = getExtensionForLang(editor.value, note ? note.lang : 'auto');
      var base = note ? note.title.replace(/[^\w.-]+/g, '_') : 'nota';
      var fname = base + '.' + ext;
      var payload = applyNoteEol(editor.value, note ? note.eol : 'LF');
      if (MMF.downloadFile) MMF.downloadFile(fname, payload, 'text/plain;charset=utf-8');
      toast('Descargado ' + fname + ' (' + ((note && note.eol === 'CRLF') ? 'CRLF' : 'LF') + ')');
    }

    function getFirstNonEmptyLineSample(txt) {
      var arr = splitNormalizedLines(txt);
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].trim()) return arr[i].trim().slice(0, 32);
      }
      return 'ejemplo';
    }

    function runOp(op) {
      if (!editor) return;
      var t = getTargetSlice(true);
      var sample = getFirstNonEmptyLineSample(t.text);
      if (op === 'sort-asc') applyTextUpdate(sortLines(t.text, 'asc'), 'Ordenado A → Z', t.isSelection);
      else if (op === 'sort-desc') applyTextUpdate(sortLines(t.text, 'desc'), 'Ordenado Z → A', t.isSelection);
      else if (op === 'sort-num') applyTextUpdate(sortLines(t.text, 'numeric'), 'Ordenado numéricamente', t.isSelection);
      else if (op === 'sort-len') applyTextUpdate(sortLines(t.text, 'length'), 'Ordenado por longitud', t.isSelection);
      else if (op === 'reverse') applyTextUpdate(sortLines(t.text, 'reverse'), 'Orden invertido', t.isSelection);
      else if (op === 'dedupe') {
        var dr = dedupeLines(t.text, false);
        applyTextUpdate(dr.text, dr.removed + ' duplicado(s) eliminado(s)', t.isSelection);
      } else if (op === 'freq') {
        applyTextUpdate(countLineFrequencies(t.text, false), 'Frecuencias calculadas', t.isSelection);
      } else if (op === 'rm-empty') applyTextUpdate(removeEmptyLines(t.text), 'Líneas vacías eliminadas', t.isSelection);
      else if (op === 'trim') applyTextUpdate(trimLines(t.text), 'Espacios recortados', t.isSelection);
      else if (op === 'collapse') applyTextUpdate(collapseSpaces(t.text), 'Espacios colapsados', t.isSelection);
      else if (op === 'number') applyTextUpdate(numberLines(t.text), 'Líneas numeradas', t.isSelection);
      else if (op === 'sql-in') applyTextUpdate(joinLines(t.text, ', ', 'sql-in'), 'Convertido a lista SQL IN', t.isSelection);
      else if (op === 'recipe' && MMF.scratchpadRecipes && MMF.scratchpadRecipes.openPanel) {
        if (paramBar && !paramBar.hidden && paramBar.classList.contains('is-recipe-mode')) {
          closeParamBar();
          return;
        }
        closeSpDropdowns();
        closeCtxMenu();
        closeParamBar();
        if (paramBar) paramBar.classList.add('is-recipe-mode');
        var rcpToggleBtn = document.getElementById('btn-sp-recipes');
        if (rcpToggleBtn) rcpToggleBtn.classList.add('is-active');
        _sidePanelCtrl = MMF.scratchpadRecipes.openPanel({
          paramBar: paramBar,
          paramBody: paramBody,
          getTargetSlice: function () { return getTargetSlice(true); },
          openInNewNote: createNoteWithContent,
          applyResult: applyTextUpdate,
          copyText: function (txt, msg) {
            if (!txt) { toast('No hay salida para copiar'); return; }
            MMF.copyToClipboard(txt).then(function () { toast(msg || 'Copiado'); });
          },
          toast: toast,
          close: closeParamBar
        });
      }
      else if (op === 'compare-lists' && MMF.scratchpadRecipes && MMF.scratchpadRecipes.openListComparePanel) {
        if (paramBar && !paramBar.hidden && paramBar.classList.contains('is-compare-mode')) {
          closeParamBar();
          return;
        }
        closeSpDropdowns();
        closeCtxMenu();
        closeParamBar();
        if (paramBar) paramBar.classList.add('is-compare-mode');
        _sidePanelCtrl = MMF.scratchpadRecipes.openListComparePanel({
          paramBar: paramBar,
          paramBody: paramBody,
          getTargetSlice: function () { return getTargetSlice(true); },
          getNotes: function () { return _state.notes; },
          getActiveNoteId: function () { return _state.activeId; },
          openInNewNote: createNoteWithContent,
          applyResult: applyTextUpdate,
          copyText: function (txt, msg) {
            if (!txt) { toast('No hay salida para copiar'); return; }
            MMF.copyToClipboard(txt).then(function () { toast(msg || 'Copiado'); });
          },
          toast: toast,
          close: closeParamBar
        });
      }
      else if (op === 'template') {
        var SEP_LABELS = { 'tab': 'Tab', ';': ';', ',': ',', '|': '|', 'space': 'Esp.' };
        var resolveSepMode = function (v) {
          if (v.sep === 'fw') return 'fw:' + String(v.fw || '').trim();
          return v.sep || 'auto';
        };
        openParamBar({
          title: 'Plantilla',
          stacked: true,
          fields: [
            { name: 'tpl', label: '', value: _lastTemplate, wide: true, placeholder: "UPDATE TABLA SET COL = '{{2|sql}}' WHERE ID = '{{1}}';" },
            {
              name: 'sep',
              label: 'Sep.',
              type: 'select',
              value: _lastTemplateSep,
              options: [
                { value: 'auto', label: 'Auto' },
                { value: 'tab', label: 'Tab' },
                { value: ';', label: ';' },
                { value: ',', label: ',' },
                { value: '|', label: '|' },
                { value: 'space', label: 'Espacios' },
                { value: 'fw', label: 'Ancho fijo' }
              ]
            },
            { name: 'fw', label: 'Anchos', value: _lastTemplateFw, cls: 'sp-param-fw-wrap', mono: true, hidden: _lastTemplateSep !== 'fw', placeholder: '10,8,12' },
            { name: 'hdr', type: 'checkbox', label: 'Cabecera', value: _lastTemplateHdr }
          ],
          presets: [
            { label: 'SQL UPDATE', vals: { tpl: "UPDATE TABLA SET CAMPO = '{{2|sql}}' WHERE ID = '{{1|sql}}';" } },
            { label: 'SQL INSERT', vals: { tpl: "INSERT INTO TABLA (COL1, COL2) VALUES ('{{1|sql}}', '{{2|sql}}');" } },
            { label: 'JSON', vals: { tpl: '{"id": {{1|json}}, "valor": {{2|json}}}' } },
            { label: 'JCL / KV', vals: { tpl: '{{1}}={{2}}' } }
          ],
          onChange: function (v, body) {
            var fwWrap = body.querySelector('.sp-param-fw-wrap');
            if (fwWrap) fwWrap.hidden = v.sep !== 'fw';
          },
          tokensFn: function (v) {
            var curT = getTargetSlice(true);
            var sepMode = resolveSepMode(v);
            var rawLines = String(curT.text || '').replace(/\r\n?/g, '\n').split('\n');
            var firstNonEmpty = '';
            for (var r = 0; r < rawLines.length; r++) {
              if (rawLines[r].trim() !== '') { firstNonEmpty = rawLines[r]; break; }
            }
            var toks = [];
            if (firstNonEmpty) {
              var cols = splitTemplateRow(firstNonEmpty, sepMode);
              var maxShow = Math.min(cols.length, 12);
              for (var c = 0; c < maxShow; c++) {
                if (v.hdr && cols[c]) {
                  toks.push({ label: '{{' + cols[c] + '}}', insert: '{{' + cols[c] + '}}', title: 'Columna ' + (c + 1) });
                } else {
                  var sampleCol = cols[c] ? (cols[c].length > 14 ? cols[c].slice(0, 14) + '…' : cols[c]) : '';
                  toks.push({ label: '{{' + (c + 1) + '}}', insert: '{{' + (c + 1) + '}}', title: sampleCol ? ('Ej: ' + sampleCol) : ('Columna ' + (c + 1)) });
                }
              }
              if (cols.length > maxShow) {
                toks.push({ label: '+' + (cols.length - maxShow) + ' cols', insert: '{{' + (maxShow + 1) + '}}', cls: 'is-mod', title: 'Hay ' + cols.length + ' columnas en total' });
              }
            } else {
              toks.push({ label: '{{1}}', insert: '{{1}}' });
              toks.push({ label: '{{2}}', insert: '{{2}}' });
            }
            toks.push({ label: '{{i}}', insert: '{{i}}', cls: 'is-var', title: 'Número de fila (1, 2, 3…)' });
            toks.push({ label: '{{i0}}', insert: '{{i0}}', cls: 'is-var', title: 'Número de fila (0, 1, 2…)' });
            toks.push({ label: '{{line}}', insert: '{{line}}', cls: 'is-var', title: 'Línea original completa' });
            toks.push({ sep: 'Formato:' });
            toks.push({ label: "Escapar ' SQL", mod: 'sql', title: "Aplica |sql a la columna del cursor: O'CONNOR → O''CONNOR" });
            toks.push({ label: 'MAYÚS', mod: 'upper', title: 'Aplica |upper a la columna del cursor: hola → HOLA' });
            toks.push({ label: 'minús', mod: 'lower', title: 'Aplica |lower a la columna del cursor: HOLA → hola' });
            toks.push({ label: 'Trim', mod: 'trim', title: 'Aplica |trim a la columna del cursor: quita espacios extremos' });
            toks.push({ label: '"JSON"', mod: 'json', title: 'Aplica |json a la columna del cursor: hola → "hola"' });
            return toks;
          },
          previewFn: function (v) {
            var curT = getTargetSlice(true);
            var sepMode = resolveSepMode(v);
            if (v.sep === 'fw' && !String(v.fw || '').trim()) {
              return { text: 'Indica anchos separados por coma (ej. 10,8,12)', meta: '', badge: '', warn: true };
            }
            var res = applyTemplateToText(curT.text, v.tpl, { sep: sepMode, hasHeader: !!v.hdr, skipEmpty: true });
            var badge = v.sep === 'auto' && curT.text.trim()
              ? ('Detectado: ' + (SEP_LABELS[res.detectedSep] || res.detectedSep))
              : '';
            if (res.count === 0) {
              return { text: 'Sin filas para generar', meta: '0 líneas', badge: badge, warn: true };
            }
            var outLines = res.output.split('\n');
            var previewText = outLines.slice(0, 2).join('\n');
            if (outLines.length > 2) previewText += '\n…';
            var meta = res.count + (res.count === 1 ? ' línea' : ' líneas') + (curT.isSelection ? ' (sel.)' : '');
            var warn = false;
            var firstSampleLine = '';
            var rawArr = String(curT.text || '').replace(/\r\n?/g, '\n').split('\n');
            var seen = 0;
            for (var rr = 0; rr < rawArr.length; rr++) {
              if (rawArr[rr].trim() === '') continue;
              if (v.hdr && seen === 0) { seen += 1; continue; }
              firstSampleLine = rawArr[rr];
              break;
            }
            if (firstSampleLine) {
              var colCount = splitTemplateRow(firstSampleLine, sepMode).length;
              var maxRef = 0;
              var missingNames = [];
              var headerLookup = {};
              if (v.hdr && res.headers) {
                for (var hi = 0; hi < res.headers.length; hi++) {
                  var hn = String(res.headers[hi] || '').trim().toLowerCase();
                  if (hn) headerLookup[hn] = true;
                }
              }
              String(v.tpl || '').replace(/\{\{([^}|]+)(?:\|[^}]*)?\}\}/g, function (_, kRaw) {
                var k = String(kRaw || '').trim();
                if (/^\d+$/.test(k)) {
                  var num = parseInt(k, 10);
                  if (num > maxRef) maxRef = num;
                } else if (v.hdr && k && k !== 'i' && k !== 'i0' && k !== 'line') {
                  if (!headerLookup[k.toLowerCase()] && missingNames.indexOf(k) === -1) {
                    missingNames.push(k);
                  }
                }
                return '';
              });
              if (maxRef > colCount) {
                meta += ' · falta col. ' + maxRef + ' (hay ' + colCount + ')';
                warn = true;
              }
              if (missingNames.length > 0) {
                meta += ' · no existe: ' + missingNames.slice(0, 2).join(', ');
                warn = true;
              }
            }
            return { text: previewText, meta: meta, badge: badge, warn: warn };
          },
          okLabel: t.isSelection ? 'Aplicar (sel.)' : 'Aplicar',
          onCopy: function (vals) {
            var curT = getTargetSlice(true);
            _lastTemplate = vals.tpl || '';
            _lastTemplateSep = vals.sep || 'auto';
            _lastTemplateFw = vals.fw || '';
            _lastTemplateHdr = !!vals.hdr;
            var res = applyTemplateToText(curT.text, _lastTemplate, { sep: resolveSepMode(vals), hasHeader: _lastTemplateHdr, skipEmpty: true });
            if (!res.output) { toast('No hay salida para copiar'); return; }
            MMF.copyToClipboard(res.output).then(function () {
              toast('Plantilla copiada (' + res.count + ' líneas)');
            });
          },
          onApply: function (vals) {
            var curT = getTargetSlice(true);
            _lastTemplate = vals.tpl || '';
            _lastTemplateSep = vals.sep || 'auto';
            _lastTemplateFw = vals.fw || '';
            _lastTemplateHdr = !!vals.hdr;
            var res = applyTemplateToText(curT.text, _lastTemplate, { sep: resolveSepMode(vals), hasHeader: _lastTemplateHdr, skipEmpty: true });
            applyTextUpdate(res.output, 'Plantilla aplicada (' + res.count + ' líneas)', curT.isSelection);
          }
        });
      }
      else if (op === 'affix') {
        openParamBar({
          title: 'Prefijo / Sufijo',
          stacked: true,
          fields: [
            { name: 'prefix', label: 'Pre', value: _lastAffixPre, mono: true, placeholder: "ej. '" },
            { name: 'suffix', label: 'Suf', value: _lastAffixSuf, mono: true, placeholder: "ej. '," },
            { name: 'skipEmpty', type: 'checkbox', label: 'Saltar vacías', value: _lastAffixSkipEmpty }
          ],
          presets: [
            { label: "'…',", vals: { prefix: "'", suffix: "'," } },
            { label: '"…",', vals: { prefix: '"', suffix: '",' } },
            { label: '(…)', vals: { prefix: '(', suffix: ')' } },
            { label: '[…]', vals: { prefix: '[', suffix: ']' } },
            { label: '- …', vals: { prefix: '- ', suffix: '' } }
          ],
          previewFn: function (v) {
            var curT = getTargetSlice(true);
            var out = wrapLinesAffix(curT.text, v.prefix, v.suffix, !!v.skipEmpty);
            var allLines = out.split('\n');
            var affected = 0;
            var srcLines = splitNormalizedLines(curT.text);
            for (var li = 0; li < srcLines.length; li++) {
              if (!v.skipEmpty || srcLines[li].trim() !== '') affected += 1;
            }
            if (affected === 0) return { text: 'Sin líneas para modificar', meta: '0 líneas', warn: true };
            var pvText = allLines.slice(0, 2).join('\n') + (allLines.length > 2 ? '\n…' : '');
            return { text: pvText, meta: affected + (affected === 1 ? ' línea' : ' líneas') + (curT.isSelection ? ' (sel.)' : ''), warn: false };
          },
          okLabel: t.isSelection ? 'Aplicar (sel.)' : 'Aplicar',
          onCopy: function (vals) {
            var curT = getTargetSlice(true);
            _lastAffixPre = vals.prefix === undefined ? '' : vals.prefix;
            _lastAffixSuf = vals.suffix === undefined ? '' : vals.suffix;
            _lastAffixSkipEmpty = !!vals.skipEmpty;
            var out = wrapLinesAffix(curT.text, _lastAffixPre, _lastAffixSuf, _lastAffixSkipEmpty);
            if (!out) { toast('No hay salida para copiar'); return; }
            MMF.copyToClipboard(out).then(function () { toast('Resultado copiado'); });
          },
          onApply: function (vals) {
            var curT = getTargetSlice(true);
            _lastAffixPre = vals.prefix === undefined ? '' : vals.prefix;
            _lastAffixSuf = vals.suffix === undefined ? '' : vals.suffix;
            _lastAffixSkipEmpty = !!vals.skipEmpty;
            applyTextUpdate(wrapLinesAffix(curT.text, _lastAffixPre, _lastAffixSuf, _lastAffixSkipEmpty), 'Prefijo/sufijo aplicado', curT.isSelection);
          }
        });
      } else if (op === 'join') {
        openParamBar({
          title: 'Unir líneas',
          stacked: true,
          fields: [
            { name: 'sep', label: 'Sep.', value: _lastJoinSep, mono: true, placeholder: 'ej. , o ; o \\t' },
            {
              name: 'quote',
              label: 'Comillas',
              type: 'select',
              value: _lastJoinQuote,
              options: [
                { value: 'none', label: 'Ninguna' },
                { value: 'single', label: "'texto'" },
                { value: 'double', label: '"texto"' }
              ]
            }
          ],
          presets: [
            { label: ', ', vals: { sep: ', ' } },
            { label: ';', vals: { sep: ';' } },
            { label: ' | ', vals: { sep: ' | ' } },
            { label: '\\t', vals: { sep: '\\t' } },
            { label: 'SQL IN', vals: { sep: ', ', quote: 'single' } }
          ],
          previewFn: function (v) {
            var curT = getTargetSlice(true);
            var nonEmpty = splitNormalizedLines(curT.text).filter(function (l) { return l.trim() !== ''; }).length;
            if (nonEmpty === 0) return { text: 'Sin líneas para unir', meta: '0 líneas', warn: true };
            var out = joinLines(curT.text, v.sep, v.quote);
            var pv = out.length > 180 ? out.slice(0, 180) + '…' : out;
            return { text: pv, meta: nonEmpty + (nonEmpty === 1 ? ' línea → 1' : ' líneas → 1') + (curT.isSelection ? ' (sel.)' : ''), warn: false };
          },
          okLabel: t.isSelection ? 'Unir (sel.)' : 'Unir',
          onCopy: function (vals) {
            var curT = getTargetSlice(true);
            _lastJoinSep = vals.sep === undefined ? ', ' : vals.sep;
            _lastJoinQuote = vals.quote || 'none';
            var out = joinLines(curT.text, _lastJoinSep, _lastJoinQuote);
            if (!out) { toast('No hay salida para copiar'); return; }
            MMF.copyToClipboard(out).then(function () { toast('Líneas unidas copiadas'); });
          },
          onApply: function (vals) {
            var curT = getTargetSlice(true);
            _lastJoinSep = vals.sep === undefined ? ', ' : vals.sep;
            _lastJoinQuote = vals.quote || 'none';
            applyTextUpdate(joinLines(curT.text, _lastJoinSep, _lastJoinQuote), 'Líneas unidas', curT.isSelection);
          }
        });
      } else if (op === 'split') {
        openParamBar({
          title: 'Dividir en líneas',
          stacked: true,
          fields: [{ name: 'delim', label: 'Sep.', value: _lastSplitDelim, mono: true, placeholder: 'ej. , o ; o \\t' }],
          presets: [
            { label: ',', vals: { delim: ',' } },
            { label: ';', vals: { delim: ';' } },
            { label: '|', vals: { delim: '|' } },
            { label: '\\t', vals: { delim: '\\t' } },
            { label: 'espacio', vals: { delim: ' ' } }
          ],
          previewFn: function (v) {
            var curT = getTargetSlice(true);
            var d = expandExtended(v.delim === undefined ? ',' : v.delim);
            if (!d) return { text: 'Indica un separador', meta: '', warn: true };
            var srcCount = splitNormalizedLines(curT.text).length;
            if (!curT.text) return { text: 'Sin texto para dividir', meta: '0 líneas', warn: true };
            if (curT.text.indexOf(d) === -1) {
              return { text: 'El separador no aparece en el texto', meta: srcCount + (srcCount === 1 ? ' línea' : ' líneas'), warn: true };
            }
            var out = splitLines(curT.text, v.delim);
            var outLines = out.split('\n');
            var pv = outLines.slice(0, 2).join('\n') + (outLines.length > 2 ? '\n…' : '');
            return { text: pv, meta: srcCount + ' → ' + outLines.length + ' líneas' + (curT.isSelection ? ' (sel.)' : ''), warn: false };
          },
          okLabel: t.isSelection ? 'Dividir (sel.)' : 'Dividir',
          onCopy: function (vals) {
            var curT = getTargetSlice(true);
            _lastSplitDelim = vals.delim === undefined ? ',' : vals.delim;
            var out = splitLines(curT.text, _lastSplitDelim);
            if (!out) { toast('No hay salida para copiar'); return; }
            MMF.copyToClipboard(out).then(function () { toast('Resultado copiado'); });
          },
          onApply: function (vals) {
            var curT = getTargetSlice(true);
            _lastSplitDelim = vals.delim === undefined ? ',' : vals.delim;
            applyTextUpdate(splitLines(curT.text, _lastSplitDelim), 'Dividido en líneas', curT.isSelection);
          }
        });
      } else if (op === 'upper') applyTextUpdate(changeCase(t.text, 'upper'), 'MAYÚSCULAS', t.isSelection);
      else if (op === 'lower') applyTextUpdate(changeCase(t.text, 'lower'), 'minúsculas', t.isSelection);
      else if (op === 'title') applyTextUpdate(changeCase(t.text, 'title'), 'Título', t.isSelection);
      else if (op === 'camel') applyTextUpdate(changeCase(t.text, 'camel'), 'camelCase', t.isSelection);
      else if (op === 'snake') applyTextUpdate(changeCase(t.text, 'snake'), 'snake_case', t.isSelection);
      else if (op === 'b64-enc') {
        var be = encodeBase64Utf8(t.text);
        if (be.ok) applyTextUpdate(be.text, 'Codificado en Base64', t.isSelection);
        else toast(be.error);
      } else if (op === 'b64-dec') {
        var bd = decodeBase64Utf8(t.text);
        if (bd.ok) applyTextUpdate(bd.text, 'Base64 decodificado', t.isSelection);
        else toast(bd.error);
      } else if (op === 'b64-open-bin') {
        var ob = detectBase64BinHint(t.text);
        if (!ob) { toast('No se detectó PDF ni imagen Base64'); return; }
        var ro = MMF.decoders.openBase64Binary(ob.rawBase64, ob.mime);
        if (ro && ro.ok) toast(ob.binaryLabel + ' abierto en nueva pestaña');
        else if (ro && ro.blocked) toast('Ventana emergente bloqueada; usa Descargar');
        else toast('No se pudo abrir el binario Base64');
      } else if (op === 'b64-dl-bin') {
        var db = detectBase64BinHint(t.text);
        if (!db) { toast('No se detectó PDF, imagen ni ZIP Base64'); return; }
        var noteCur = getActiveNote();
        var rawN = (noteCur && noteCur.title ? noteCur.title : 'documento').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'documento';
        var fname = rawN.toLowerCase().slice(-(db.ext.length + 1)) === ('.' + db.ext) ? rawN : (rawN + '.' + db.ext);
        var dlOk = MMF.decoders.downloadBase64Binary(db.rawBase64, fname, db.mime);
        toast(dlOk ? ('Descargado ' + fname) : 'No se pudo descargar el binario Base64');
      } else if (op === 'url-enc') applyTextUpdate(encodeUrl(t.text), 'URL codificada', t.isSelection);
      else if (op === 'url-dec') applyTextUpdate(decodeUrl(t.text), 'URL decodificada', t.isSelection);
      else if (op === 'xml-enc') applyTextUpdate(encodeXmlEntities(t.text), 'Entidades XML codificadas', t.isSelection);
      else if (op === 'xml-dec') applyTextUpdate(decodeXmlEntities(t.text), 'Entidades XML decodificadas', t.isSelection);
      else if (op === 'unescape') applyTextUpdate(unescapeText(t.text), 'Texto desescapado', t.isSelection);
      else if (op === 'fix-chars') {
        var fx = fixSuspiciousChars(t.text);
        if (fx.changed) applyTextUpdate(fx.text, 'Caracteres corregidos (' + fx.totalFixed + ')', t.isSelection);
        else toast('No se detectaron caracteres incorrectos');
      } else if (op === 'format') {
        if (!t.text.trim()) { toast('La nota está vacía'); return; }
        var noteFmt = getActiveNote();
        var curLang = noteFmt ? (noteFmt.lang || 'auto') : 'auto';
        var effLang = curLang === 'auto' ? detectLanguage(t.text) : curLang;
        if (effLang === 'plain') { toast('Sin formato estructurado para texto plano'); return; }
        var ind = _callbacks.getIndent ? _callbacks.getIndent() : '  ';
        applyTextUpdate(formatByLanguage(t.text, curLang, ind), 'Formateado (' + (LANG_LABELS[effLang] || effLang) + ')', t.isSelection);
      } else if (op === 'minify') {
        if (!t.text.trim()) { toast('La nota está vacía'); return; }
        applyTextUpdate(minifyStructured(t.text), 'Minificado', t.isSelection);
      }
    }

    function runAction(act) {
      var note = getActiveNote();
      if (act === 'open-file' && fileInp) {
        fileInp.value = '';
        fileInp.click();
      } else if (act === 'download') {
        downloadActiveNote();
      } else if (act === 'pull-trace') {
        var tr = _callbacks.getActiveTrace ? _callbacks.getActiveTrace() : '';
        if (!tr) { toast('La traza activa está vacía'); return; }
        applyTextUpdate(tr, 'Traza activa cargada en el Editor', false);
      } else if (act === 'to-viewer') {
        if (!editor.value.trim()) { toast('La nota está vacía'); return; }
        modal.classList.remove('is-open');
        if (_callbacks.openInNewTab) _callbacks.openInNewTab(editor.value, note ? note.title : 'Editor');
      } else if (act === 'to-diff-a' || act === 'to-diff-b') {
        if (!editor.value.trim()) { toast('La nota está vacía'); return; }
        modal.classList.remove('is-open');
        if (_callbacks.sendToDiff) _callbacks.sendToDiff(act === 'to-diff-b' ? 'b' : 'a', editor.value, note ? note.title : 'Editor');
      } else if (act === 'compare-notes') {
        if (_state.notes.length < 2) { toast('Necesitas al menos 2 notas para comparar'); return; }
        var otherNote = null;
        for (var on = 0; on < _state.notes.length; on++) {
          if (_state.notes[on].id !== _state.activeId) { otherNote = _state.notes[on]; break; }
        }
        if (otherNote && _callbacks.comparePairInDiff) {
          modal.classList.remove('is-open');
          _callbacks.comparePairInDiff(note.content, note.title, otherNote.content, otherNote.title);
        }
      } else if (act === 'goto-line') {
        openGotoLineBar();
      } else if (act === 'toggle-comment') {
        toggleCommentsOnSelection();
      } else if (act === 'find') {
        openFindUi(false);
      } else if (act === 'replace') {
        openFindUi(true);
      } else if (act === 'toggle-wrap') {
        _state.wrap = !_state.wrap;
        applyWrap();
        saveState(_state);
      } else if (act === 'toggle-invisibles') {
        _state.showInvisibles = !_state.showInvisibles;
        saveState(_state);
        updateStatus();
        toast(_state.showInvisibles ? 'Caracteres invisibles visibles (¶ · →)' : 'Caracteres invisibles ocultos');
      } else if (act === 'toggle-eol') {
        var eNote = getActiveNote();
        if (eNote) {
          eNote.eol = eNote.eol === 'CRLF' ? 'LF' : 'CRLF';
          saveState(_state);
          updateStatus();
          toast('Final de línea cambiado a ' + eNote.eol + (eNote.eol === 'CRLF' ? ' (\\r\\n)' : ' (\\n)'));
        }
      } else if (act === 'clear') {
        if (editor.value) applyTextUpdate('', 'Nota vaciada', false);
      } else if (act === 'undo') {
        stepHistory(false);
      } else if (act === 'redo') {
        stepHistory(true);
      } else if (act === 'copy') {
        doCopy();
      } else if (act === 'paste') {
        if (navigator.clipboard && navigator.clipboard.readText) {
          navigator.clipboard.readText().then(function (clip) {
            if (clip === undefined || clip === null) return;
            var s = editor.selectionStart || 0;
            var e = editor.selectionEnd || 0;
            var cur = editor.value;
            var next = cur.slice(0, s) + clip + cur.slice(e);
            var n = getActiveNote();
            if (n) pushUndo(n.id, cur);
            editor.value = next;
            if (n) _lastStackVal[n.id] = next;
            editor.setSelectionRange(s + clip.length, s + clip.length);
            commitContentChange({ resetGutter: true, immediate: true, tabs: true });
          }).catch(function () {
            toast('Usa Ctrl+V para pegar desde el portapapeles');
          });
        } else {
          toast('Usa Ctrl+V para pegar desde el portapapeles');
        }
      }
    }

    function doCopy() {
      var t = getTargetSlice(true);
      if (!t.text) { toast('La nota está vacía'); return; }
      var note = getActiveNote();
      var copyPayload = applyNoteEol(t.text, note ? note.eol : 'LF');
      MMF.copyToClipboard(copyPayload).then(function () {
        toast(t.isSelection ? 'Selección copiada' : 'Nota copiada');
        if (copyBtn) {
          if (_copyFlashTimer) clearTimeout(_copyFlashTimer);
          copyBtn.classList.add('is-copied-ok');
          copyBtn.textContent = '✓ Copiado';
          _copyFlashTimer = setTimeout(function () {
            _copyFlashTimer = null;
            copyBtn.classList.remove('is-copied-ok');
            updateStatus();
          }, 1100);
        }
      });
    }

    _runtime = {
      runOp: runOp,
      runAction: runAction,
      closeParamBar: closeParamBar,
      openWithText: function (text, title) {
        var active = getActiveNote();
        if (active && (!active.content || !active.content.trim())) {
          active.content = String(text || '');
          if (title) active.title = String(title).slice(0, 32);
          renderTabs();
          syncEditorFromActiveNote();
          saveState(_state);
        } else {
          createNoteWithContent(title || 'Bloque', text || '');
        }
      },
      applyDefaultPrefs: function () {
        var p = getSpPrefs();
        _state.wrap = !!p.scratchpadDefaultWrap;
        applyWrap();
        saveState(_state);
        if (!userToggledFullscreen) {
          applyWideMode(!!p.scratchpadDefaultWide);
        }
      },
      reloadFromStorage: function () {
        _state = loadState();
        renderTabs();
        syncEditorFromActiveNote();
      }
    };

    var toolbarEl = modal.querySelector('.sp-toolbar');
    if (toolbarEl) {
      toolbarEl.addEventListener('click', function (e) {
        var opBtn = e.target.closest('[data-sp-op]');
        if (opBtn) {
          closeSpDropdowns();
          closeCtxMenu();
          runOp(opBtn.getAttribute('data-sp-op'));
          return;
        }
        var actBtn = e.target.closest('[data-sp-action]');
        if (!actBtn) return;
        closeSpDropdowns();
        closeCtxMenu();
        runAction(actBtn.getAttribute('data-sp-action'));
      });
    }

    if (statusSuggestEl) {
      statusSuggestEl.addEventListener('click', function () {
        var op = statusSuggestEl.getAttribute('data-sp-op');
        if (op) runOp(op);
      });
    }

    if (fileInp) {
      fileInp.addEventListener('change', function () {
        var f = fileInp.files && fileInp.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function (ev) {
          var rawTxt = String(ev.target.result || '');
          var curN = getActiveNote();
          if (curN) curN.eol = detectEolMode(rawTxt);
          applyTextUpdate(rawTxt, 'Archivo cargado: ' + f.name + ' (' + (curN ? curN.eol : 'LF') + ')', false);
        };
        reader.readAsText(f);
      });
    }

    if (editor) {
      editor.addEventListener('paste', function (e) {
        var clip = e.clipboardData || global.clipboardData;
        if (!clip) return;
        var pasted = clip.getData('text/plain');
        var curN = getActiveNote();
        if (curN && !editor.value.trim() && pasted) {
          curN.eol = detectEolMode(pasted);
        }
      });
    }

    if (statusWsEl) {
      statusWsEl.addEventListener('click', function () { runAction('toggle-invisibles'); });
    }
    if (statusEolEl) {
      statusEolEl.addEventListener('click', function () { runAction('toggle-eol'); });
    }

    /* Toolbar quick buttons */
    if (langSelect) {
      langSelect.addEventListener('change', function () {
        var note = getActiveNote();
        if (!note) return;
        var nextLang = langSelect.value;
        note.lang = Object.prototype.hasOwnProperty.call(LANG_LABELS, nextLang) ? nextLang : 'auto';
        saveState(_state);
        renderHighlight();
      });
    }
    if (formatBtn) {
      formatBtn.addEventListener('click', function () { runOp('format'); });
    }
    if (statusLangEl) {
      statusLangEl.addEventListener('click', function (e) {
        e.stopPropagation();
        var trigger = modal.querySelector('.sp-lang-select-wrap .mmf-cselect-btn');
        if (trigger) trigger.click();
      });
    }
    if (wrapBtn) {
      wrapBtn.addEventListener('click', function () { runAction('toggle-wrap'); });
    }
    if (undoBtn) undoBtn.addEventListener('click', function () { stepHistory(false); });
    if (redoBtn) redoBtn.addEventListener('click', function () { stepHistory(true); });
    if (copyBtn) copyBtn.addEventListener('click', doCopy);
    if (clearBtn) clearBtn.addEventListener('click', function () { runAction('clear'); });

    function toggleCommentsOnSelection() {
      var note = getActiveNote();
      if (!note || !editor) return;
      var v = editor.value;
      var ss = editor.selectionStart || 0;
      var se = editor.selectionEnd || 0;
      var ls = v.lastIndexOf('\n', ss - 1) + 1;
      var le = v.indexOf('\n', se > ss ? se - 1 : se);
      if (le === -1) le = v.length;
      var block = v.slice(ls, le);
      var effLang = (note.lang && note.lang !== 'auto') ? note.lang : detectLanguage(v);
      var nextBlock = toggleLineComments(block, effLang);
      if (nextBlock === block) return;
      pushUndo(note.id, v);
      editor.value = v.slice(0, ls) + nextBlock + v.slice(le);
      _lastStackVal[note.id] = editor.value;
      editor.setSelectionRange(ls, ls + nextBlock.length);
      commitContentChange({ resetGutter: true, immediate: true, tabs: true });
    }

    function openTabContextMenu(ev, tabId) {
      if (!ctxMenu) return;
      var note = _state.notes.find(function (x) { return x.id === tabId; });
      if (!note) return;
      closeSpDropdowns();
      var canClose = _state.notes.length > 1;
      var canDup = _state.notes.length < MAX_NOTES;
      var html =
        '<button type="button" class="ctx-menu-item" data-tab-act="rename">Renombrar</button>' +
        (canDup ? '<button type="button" class="ctx-menu-item" data-tab-act="dup">Duplicar nota</button>' : '');
      if (_state.notes.length >= 2) {
        html += '<div class="ctx-menu-sep"></div><div class="sp-ctx-title">Comparar con…</div>';
        for (var i = 0; i < _state.notes.length; i++) {
          var other = _state.notes[i];
          if (other.id === note.id) continue;
          html += '<button type="button" class="ctx-menu-item" data-tab-act="cmp" data-other-id="' + MMF.escapeHtml(other.id) + '">' + MMF.escapeHtml(other.title) + '</button>';
        }
      }
      html += '<div class="ctx-menu-sep"></div>';
      html += '<button type="button" class="ctx-menu-item" data-tab-act="clear">Vaciar nota</button>';
      if (canClose) {
        html += '<button type="button" class="ctx-menu-item" data-tab-act="close-others">Cerrar otras notas</button>';
        html += '<button type="button" class="ctx-menu-item" data-tab-act="close">Cerrar nota</button>';
      }
      ctxMenu.innerHTML = html;
      ctxMenu.onclick = function (ce) {
        var btn = ce.target.closest('[data-tab-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-tab-act');
        closeCtxMenu();
        if (act === 'rename') {
          var tEl = tabsList.querySelector('.trace-tab[data-note-id="' + tabId + '"]');
          if (tEl) tEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        } else if (act === 'dup' && _state.notes.length < MAX_NOTES) {
          var dupId = 'sp_' + (_noteSeq++);
          var dupNote = { id: dupId, title: (note.title + ' (copia)').slice(0, 32), content: note.content, lang: note.lang };
          var idx = _state.notes.indexOf(note);
          _state.notes.splice(idx + 1, 0, dupNote);
          _state.activeId = dupId;
          renderTabs();
          syncEditorFromActiveNote();
          saveState(_state);
          toast('Nota duplicada');
        } else if (act === 'cmp') {
          var oId = btn.getAttribute('data-other-id');
          var oNote = _state.notes.find(function (x) { return x.id === oId; });
          if (oNote && _callbacks.comparePairInDiff) {
            modal.classList.remove('is-open');
            _callbacks.comparePairInDiff(note.content, note.title, oNote.content, oNote.title);
          }
        } else if (act === 'clear') {
          if (note.content) {
            pushUndo(note.id, note.content);
            note.content = '';
            if (_state.activeId === note.id) syncEditorFromActiveNote();
            renderTabs();
            saveState(_state);
            toast('Nota vaciada');
          }
        } else if (act === 'close-others') {
          _state.notes = [note];
          _state.activeId = note.id;
          renderTabs();
          syncEditorFromActiveNote();
          saveState(_state);
          toast('Otras notas cerradas');
        } else if (act === 'close' && _state.notes.length > 1) {
          var cIdx = _state.notes.indexOf(note);
          if (cIdx !== -1) {
            _state.notes.splice(cIdx, 1);
            delete _undoStacks[note.id];
            delete _redoStacks[note.id];
            if (_state.activeId === note.id) {
              _state.activeId = _state.notes[Math.min(cIdx, _state.notes.length - 1)].id;
              syncEditorFromActiveNote();
            }
            renderTabs();
            saveState(_state);
          }
        }
      };
      if (MMF.positionContextMenu) {
        MMF.positionContextMenu(ctxMenu, ev.clientX, ev.clientY);
      } else {
        var scale = MMF.getUiScale ? MMF.getUiScale() : 1;
        ctxMenu.style.left = Math.round(ev.clientX / scale) + 'px';
        ctxMenu.style.top = Math.round(ev.clientY / scale) + 'px';
        ctxMenu.classList.add('is-open');
      }
    }

    /* Smart right-click context menu */
    if (editor && ctxMenu) {
      editor.addEventListener('contextmenu', function (e) {
        if (e.shiftKey) return;
        e.preventDefault();
        closeSpDropdowns();
        var t = getTargetSlice(true);
        var hints = detectActionHints(t.text);
        var note = getActiveNote();
        var html = '';
        var suggested = [];
        if (hints.b64Binary) {
          if (hints.b64Binary.decodedKind === 'pdf' || hints.b64Binary.decodedKind === 'image') {
            suggested.push({ op: 'b64-open-bin', label: 'Abrir ' + hints.b64Binary.binaryLabel });
          }
          suggested.push({ op: 'b64-dl-bin', label: 'Descargar .' + hints.b64Binary.ext });
        } else if (hints.isBase64) suggested.push({ op: 'b64-dec', label: 'Decodificar Base64' });
        if (hints.isUrlEncoded) suggested.push({ op: 'url-dec', label: 'Decodificar URL' });
        if (hints.isXmlEntities) suggested.push({ op: 'xml-dec', label: 'Decodificar entidades XML' });
        if (hints.isEscaped) suggested.push({ op: 'unescape', label: 'Desescapar \\n, \\t, \\"' });
        if (hints.structuredLang) {
          suggested.push({ op: 'format', label: 'Formatear ' + (LANG_LABELS[hints.structuredLang] || hints.structuredLang) });
          suggested.push({ op: 'minify', label: 'Minificar' });
        }
        if (suggested.length > 0) {
          html += '<div class="sp-ctx-title">Sugerido' + (t.isSelection ? ' (selección)' : '') + '</div>';
          for (var i = 0; i < suggested.length; i++) {
            html += '<button type="button" class="ctx-menu-item" data-sp-op="' + suggested[i].op + '">' + MMF.escapeHtml(suggested[i].label) + '</button>';
          }
          html += '<div class="ctx-menu-sep"></div>';
        }
        if (hints.multiLine) {
          html +=
            '<div class="sp-ctx-title">Líneas y herramientas</div>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="recipe"><span>Recetas por pasos…</span></button>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="compare-lists"><span>Comparar listas…</span></button>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="template"><span>Plantilla por columnas…</span></button>' +
            '<div class="ctx-menu-sep"></div>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="dedupe"><span>Eliminar duplicados</span></button>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="sort-asc"><span>Ordenar A → Z</span></button>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="sql-in"><span>Convertir a SQL IN</span></button>' +
            '<button type="button" class="ctx-menu-item" data-sp-op="trim"><span>Trim (inicio/fin)</span></button>' +
            '<div class="ctx-menu-sep"></div>';
        }
        if (t.isSelection) {
          html += '<button type="button" class="ctx-menu-item" data-sp-action="find"><span>Buscar selección</span><span class="ctx-menu-kbd">Ctrl+F</span></button>';
        }
        html += '<button type="button" class="ctx-menu-item" data-sp-action="copy"><span>' + (t.isSelection ? 'Copiar selección' : 'Copiar todo') + '</span><span class="ctx-menu-kbd">Ctrl+C</span></button>';
        html += '<button type="button" class="ctx-menu-item" data-sp-action="paste"><span>Pegar</span><span class="ctx-menu-kbd">Ctrl+V</span></button>';
        html += '<button type="button" class="ctx-menu-item" data-sp-action="toggle-comment"><span>Comentar / descomentar</span><span class="ctx-menu-kbd">Ctrl+/</span></button>';
        if (note && getUndoStack(note.id).length > 0) {
          html += '<button type="button" class="ctx-menu-item" data-sp-action="undo"><span>Deshacer</span><span class="ctx-menu-kbd">Ctrl+Z</span></button>';
        }
        if (editor.value && editor.value.trim()) {
          html += '<div class="ctx-menu-sep"></div>';
          html += '<button type="button" class="ctx-menu-item" data-sp-action="to-viewer"><span>Abrir en pestaña del Visor</span></button>';
        }
        ctxMenu.innerHTML = html;
        if (MMF.positionContextMenu) {
          MMF.positionContextMenu(ctxMenu, e.clientX, e.clientY);
        } else {
          var uiScaleCtx = MMF.getUiScale ? MMF.getUiScale() : 1;
          var x = Math.min(e.clientX / uiScaleCtx, (global.innerWidth / uiScaleCtx) - 220);
          var y = Math.min(e.clientY / uiScaleCtx, (global.innerHeight / uiScaleCtx) - 260);
          ctxMenu.style.left = Math.max(6, x) + 'px';
          ctxMenu.style.top = Math.max(6, y) + 'px';
          ctxMenu.classList.add('is-open');
        }
      });

      ctxMenu.addEventListener('click', function (e) {
        var opBtn = e.target.closest('[data-sp-op]');
        var actBtn = e.target.closest('[data-sp-action]');
        closeCtxMenu();
        if (opBtn) runOp(opBtn.getAttribute('data-sp-op'));
        else if (actBtn) runAction(actBtn.getAttribute('data-sp-action'));
      });
    }

    modal.addEventListener('click', function (e) {
      if (ctxMenu && !e.target.closest('#sp-context-menu')) closeCtxMenu();
    });
    if (fsBtn && modalCard) {
      fsBtn.addEventListener('click', function () {
        userToggledFullscreen = true;
        applyWideMode(!isFullscreen);
      });
    }

    /* Tabs (reuse exact .trace-tab* classes from main tab bar) */
    if (tabsList) {
      tabsList.addEventListener('click', function (e) {
        if (e.target.classList && e.target.classList.contains('trace-tab-rename')) return;
        var tabEl = e.target.closest('.trace-tab');
        if (!tabEl) return;
        var id = tabEl.getAttribute('data-note-id');
        if (e.target.closest('.trace-tab-close')) {
          e.stopPropagation();
          if (_state.notes.length <= 1) return;
          var idx = _state.notes.findIndex(function (x) { return x.id === id; });
          if (idx === -1) return;
          _state.notes.splice(idx, 1);
          delete _undoStacks[id];
          delete _redoStacks[id];
          if (_state.activeId === id) {
            _state.activeId = _state.notes[Math.min(idx, _state.notes.length - 1)].id;
            syncEditorFromActiveNote();
          }
          renderTabs();
          saveState(_state);
          return;
        }
        if (id && id !== _state.activeId) {
          _state.activeId = id;
          renderTabs();
          syncEditorFromActiveNote();
          saveState(_state);
          editor.focus();
        }
      });

      tabsList.addEventListener('dblclick', function (e) {
        var tabEl = e.target.closest('.trace-tab');
        if (!tabEl || e.target.closest('.trace-tab-close')) return;
        var id = tabEl.getAttribute('data-note-id');
        var note = _state.notes.find(function (x) { return x.id === id; });
        var labelSpan = tabEl.querySelector('.trace-tab-label');
        if (!note || !labelSpan) return;
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'trace-tab-rename';
        inp.value = note.title;
        inp.maxLength = 32;
        labelSpan.replaceWith(inp);
        inp.focus();
        inp.select();
        var done = false;
        function finish(save) {
          if (done) return;
          done = true;
          if (save && inp.value.trim()) note.title = inp.value.trim().slice(0, 32);
          renderTabs();
          saveState(_state);
        }
        inp.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
          else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
        });
        inp.addEventListener('blur', function () { finish(true); });
      });

      // Tab right-click context menu
      tabsList.addEventListener('contextmenu', function (e) {
        var tabEl = e.target.closest('.trace-tab');
        if (!tabEl) return;
        e.preventDefault();
        e.stopPropagation();
        openTabContextMenu(e, tabEl.getAttribute('data-note-id'));
      });

      // Tab drag & drop reordering (isolated from file drop overlay)
      var _dragNoteId = null;
      tabsList.addEventListener('dragstart', function (e) {
        var tabEl = e.target.closest('.trace-tab');
        if (!tabEl || e.target.closest('.trace-tab-close') || e.target.closest('.trace-tab-rename')) return;
        _dragNoteId = tabEl.getAttribute('data-note-id');
        tabEl.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/x-mmf-sp-tab', _dragNoteId); } catch (err) { /* ignore */ }
        }
      });
      tabsList.addEventListener('dragover', function (e) {
        if (!_dragNoteId) return;
        var tabEl = e.target.closest('.trace-tab');
        if (!tabEl) return;
        e.preventDefault();
        e.stopPropagation();
        var rect = tabEl.getBoundingClientRect();
        var before = (e.clientX - rect.left) < rect.width / 2;
        var all = tabsList.querySelectorAll('.trace-tab');
        for (var i = 0; i < all.length; i++) {
          all[i].classList.remove('is-drop-before', 'is-drop-after');
        }
        tabEl.classList.add(before ? 'is-drop-before' : 'is-drop-after');
      });
      tabsList.addEventListener('dragleave', function (e) {
        var tabEl = e.target.closest('.trace-tab');
        if (tabEl) tabEl.classList.remove('is-drop-before', 'is-drop-after');
      });
      tabsList.addEventListener('drop', function (e) {
        if (!_dragNoteId) return;
        var tabEl = e.target.closest('.trace-tab');
        e.preventDefault();
        e.stopPropagation();
        if (!tabEl) return;
        var targetId = tabEl.getAttribute('data-note-id');
        var before = tabEl.classList.contains('is-drop-before');
        var fromIdx = -1;
        var toIdx = -1;
        for (var i = 0; i < _state.notes.length; i++) {
          if (_state.notes[i].id === _dragNoteId) fromIdx = i;
          if (_state.notes[i].id === targetId) toIdx = i;
        }
        if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
          var moved = _state.notes.splice(fromIdx, 1)[0];
          if (fromIdx < toIdx) toIdx -= 1;
          var insertAt = before ? toIdx : toIdx + 1;
          _state.notes.splice(insertAt, 0, moved);
          saveState(_state);
          renderTabs();
        }
        _dragNoteId = null;
      });
      tabsList.addEventListener('dragend', function () {
        _dragNoteId = null;
        var all = tabsList.querySelectorAll('.trace-tab');
        for (var i = 0; i < all.length; i++) {
          all[i].classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
        }
      });
    }

    if (addTabBtn) {
      addTabBtn.addEventListener('click', function () {
        if (_state.notes.length >= MAX_NOTES) return;
        var newId = 'sp_' + (_noteSeq++);
        var title = 'Nota ' + (_state.notes.length + 1);
        while (_state.notes.some(function (n) { return n.title === title; })) {
          title = 'Nota ' + (_noteSeq++);
        }
        var newLang = (getSpPrefs().scratchpadDefaultLang) || 'auto';
        _state.notes.push({ id: newId, title: title, content: '', lang: newLang });
        _state.activeId = newId;
        renderTabs();
        syncEditorFromActiveNote();
        saveState(_state);
        editor.focus();
      });
    }

    if (tabsBar && addTabBtn) {
      tabsBar.addEventListener('dblclick', function (e) {
        if (e.target.closest('.trace-tab') || e.target.closest('#btn-sp-tab-add')) return;
        if (!addTabBtn.disabled) addTabBtn.click();
      });
    }

    /* Drag & drop text files into editor */
    if (editorWrap) {
      editorWrap.addEventListener('dragover', function (e) {
        if (!e.dataTransfer || !e.dataTransfer.types || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') === -1) return;
        e.preventDefault();
        e.stopPropagation();
        editorWrap.classList.add('is-dragover');
      });
      editorWrap.addEventListener('dragleave', function (e) {
        if (e.target === editorWrap || !editorWrap.contains(e.relatedTarget)) {
          editorWrap.classList.remove('is-dragover');
        }
      });
      editorWrap.addEventListener('drop', function (e) {
        editorWrap.classList.remove('is-dragover');
        if (!e.dataTransfer || !e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        var file = e.dataTransfer.files[0];
        var reader = new FileReader();
        reader.onload = function (ev) {
          applyTextUpdate(String(ev.target.result || ''), 'Archivo cargado: ' + file.name, false);
        };
        reader.readAsText(file);
      });
    }

    /* Modal-level Editor shortcuts */
    modal.addEventListener('keydown', function (e) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'Enter') {
        e.preventDefault();
        userToggledFullscreen = true;
        applyWideMode(!isFullscreen);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        downloadActiveNote();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault();
        openGotoLineBar();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '/' || e.code === 'Slash')) {
        e.preventDefault();
        toggleCommentsOnSelection();
      } else if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (formatBtn) formatBtn.click();
      } else if (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (findBar && findBar.hidden) openFindUi(false);
        else navigateMatch(e.shiftKey ? -1 : 1);
      }
    });

    /* Editor events & Notepad++ shortcuts */
    if (editor) {
      editor.addEventListener('input', function () {
        var note = getActiveNote();
        if (note) {
          if (_manualUndoTimer) clearTimeout(_manualUndoTimer);
          _manualUndoTimer = setTimeout(function () {
            _manualUndoTimer = null;
            var curNote = getActiveNote();
            if (!curNote || !editor) return;
            var prev = _lastStackVal[curNote.id];
            if (typeof prev === 'string' && editor.value !== prev) {
              pushUndo(curNote.id, prev);
              _lastStackVal[curNote.id] = editor.value;
            }
          }, 700);
        }
        commitContentChange({ immediate: false, tabs: false });
      });
      editor.addEventListener('scroll', function () {
        if (gutter) gutter.scrollTop = editor.scrollTop;
        syncHighlightBox();
        updateActiveLine();
      });
      global.addEventListener('resize', function () {
        syncHighlightBox();
        updateActiveLine();
      });
      if (global.ResizeObserver) {
        var _spResizeObs = new global.ResizeObserver(function () {
          syncHighlightBox();
          updateActiveLine();
          if (_state && _state.wrap && editor.clientWidth !== _wrapGutterW) updateGutter();
        });
        _spResizeObs.observe(editor);
      }
      editor.addEventListener('click', updateStatus);
      editor.addEventListener('keyup', updateStatus);
      editor.addEventListener('select', updateStatus);

      editor.addEventListener('keydown', function (e) {
        var note = getActiveNote();
        if (!note) return;

        // Undo / Redo (captures programmatic & manual edits)
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
          if (e.shiftKey) {
            if (getRedoStack(note.id).length > 0) { e.preventDefault(); stepHistory(true); }
          } else {
            var hasManualPending = typeof _lastStackVal[note.id] === 'string' && editor.value !== _lastStackVal[note.id];
            if (hasManualPending || getUndoStack(note.id).length > 0) {
              e.preventDefault();
              stepHistory(false);
            }
          }
          return;
        }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'y' || e.key === 'Y')) {
          if (getRedoStack(note.id).length > 0) { e.preventDefault(); stepHistory(true); }
          return;
        }

        // Ctrl+D: duplicate current line or selection
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'd' || e.key === 'D')) {
          e.preventDefault();
          var v = editor.value;
          var ss = editor.selectionStart || 0;
          var se = editor.selectionEnd || 0;
          pushUndo(note.id, v);
          if (se > ss) {
            var dup = v.slice(ss, se);
            editor.value = v.slice(0, se) + dup + v.slice(se);
            editor.setSelectionRange(se, se + dup.length);
          } else {
            var ls = v.lastIndexOf('\n', ss - 1) + 1;
            var le = v.indexOf('\n', ss);
            if (le === -1) le = v.length;
            var lineText = v.slice(ls, le);
            editor.value = v.slice(0, le) + '\n' + lineText + v.slice(le);
            editor.setSelectionRange(le + 1 + (ss - ls), le + 1 + (ss - ls));
          }
          commitContentChange({ resetGutter: true, immediate: true });
          return;
        }

        // Alt+ArrowUp / Alt+ArrowDown: move current line(s)
        if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          var val = editor.value;
          var aStart = editor.selectionStart || 0;
          var aEnd = editor.selectionEnd || 0;
          var blockStart = val.lastIndexOf('\n', aStart - 1) + 1;
          var blockEnd = val.indexOf('\n', aEnd);
          if (blockEnd === -1) blockEnd = val.length;
          var block = val.slice(blockStart, blockEnd);

          if (e.key === 'ArrowUp' && blockStart > 0) {
            var prevStart = val.lastIndexOf('\n', blockStart - 2) + 1;
            var prevLine = val.slice(prevStart, blockStart - 1);
            pushUndo(note.id, val);
            editor.value = val.slice(0, prevStart) + block + '\n' + prevLine + val.slice(blockEnd);
            var deltaUp = prevLine.length + 1;
            editor.setSelectionRange(aStart - deltaUp, aEnd - deltaUp);
          } else if (e.key === 'ArrowDown' && blockEnd < val.length) {
            var nextEnd = val.indexOf('\n', blockEnd + 1);
            if (nextEnd === -1) nextEnd = val.length;
            var nextLine = val.slice(blockEnd + 1, nextEnd);
            pushUndo(note.id, val);
            editor.value = val.slice(0, blockStart) + nextLine + '\n' + block + val.slice(nextEnd);
            var deltaDn = nextLine.length + 1;
            editor.setSelectionRange(aStart + deltaDn, aEnd + deltaDn);
          } else {
            return;
          }
          commitContentChange({ immediate: true });
          return;
        }

        // Tab / Shift+Tab
        if (e.key === 'Tab') {
          e.preventDefault();
          var indent = _callbacks.getIndent ? _callbacks.getIndent() : '  ';
          if (!indent) indent = '  ';
          var tv = editor.value;
          var ts = editor.selectionStart || 0;
          var te = editor.selectionEnd || 0;
          pushUndo(note.id, tv);
          if (ts === te && !e.shiftKey) {
            editor.value = tv.slice(0, ts) + indent + tv.slice(te);
            editor.setSelectionRange(ts + indent.length, ts + indent.length);
          } else {
            var lineStart = tv.lastIndexOf('\n', ts - 1) + 1;
            var lineEnd = tv.indexOf('\n', te);
            if (lineEnd === -1) lineEnd = tv.length;
            var linesArr = tv.slice(lineStart, lineEnd).split('\n');
            var replaced = linesArr.map(function (ln) {
              if (!e.shiftKey) return indent + ln;
              if (ln.indexOf(indent) === 0) return ln.slice(indent.length);
              return ln.replace(/^(?:\t| {1,4})/, '');
            }).join('\n');
            editor.value = tv.slice(0, lineStart) + replaced + tv.slice(lineEnd);
            editor.setSelectionRange(lineStart, lineStart + replaced.length);
          }
          commitContentChange({ immediate: true });
        }
      });
    }

    var closeBtn = modal.querySelector('.js-close-modal');
    if (closeBtn) closeBtn.addEventListener('click', function () { modal.classList.remove('is-open'); });

    renderTabs();
    syncEditorFromActiveNote();
  }

  var _restoredTruncNotified = false;
  function open() {
    ensureInit();
    var modal = document.getElementById('modal-scratchpad');
    if (!modal) return;
    modal.classList.add('is-open');
    if (!_restoredTruncNotified && _state) {
      var curN = getActiveNote();
      if (curN && curN.truncated) {
        _restoredTruncNotified = true;
        var oInfo = curN.originalLength ? ' (original: ' + MMF.formatBytes(curN.originalLength) + ')' : '';
        toast('Nota restaurada incompleta: se recortó a 250.000 caracteres al guardar' + oInfo + '.', { type: 'warn', duration: 5200 });
      }
    }
    var editor = document.getElementById('sp-editor');
    if (editor) {
      setTimeout(function () {
        if (_syncFindUi && _syncFindUi.syncBox) _syncFindUi.syncBox();
        editor.focus();
      }, 30);
    }
  }

  function isOpen() {
    var modal = document.getElementById('modal-scratchpad');
    return !!(modal && modal.classList.contains('is-open'));
  }

  function handleEscape() {
    var modal = document.getElementById('modal-scratchpad');
    if (!modal || !modal.classList.contains('is-open')) return false;
    var ctxMenuEl = document.getElementById('sp-context-menu');
    if (ctxMenuEl && ctxMenuEl.classList.contains('is-open')) {
      ctxMenuEl.classList.remove('is-open');
      return true;
    }
    var paramBar = document.getElementById('sp-param-bar');
    if (paramBar && !paramBar.hidden) {
      if (_runtime && _runtime.closeParamBar) _runtime.closeParamBar();
      else paramBar.hidden = true;
      var ed1 = document.getElementById('sp-editor');
      if (ed1) ed1.focus();
      return true;
    }
    var findBar = document.getElementById('sp-find-bar');
    if (findBar && !findBar.hidden) {
      if (_syncFindUi && _syncFindUi.close) _syncFindUi.close(true);
      else findBar.hidden = true;
      return true;
    }
    modal.classList.remove('is-open');
    return true;
  }

  function focusFind(isReplace) {
    ensureInit();
    if (_syncFindUi && _syncFindUi.open) {
      _syncFindUi.open(isReplace);
      return;
    }
    var btn = document.getElementById('btn-sp-find-toggle');
    var findBar = document.getElementById('sp-find-bar');
    var findInp = document.getElementById('sp-find-input');
    if (!findBar || !findInp) return;
    if (findBar.hidden && btn) btn.click();
    findInp.focus();
    findInp.select();
  }

  function getCommands() {
    var opCmds = [
      { op: 'format', title: 'Formatear según tipo de dato', shortcut: 'Alt+Shift+F', kw: 'formatear format json xml sql pretty' },
      { op: 'minify', title: 'Minificar JSON / XML / SQL', kw: 'minificar minify compacto' },
      { op: 'dedupe', title: 'Eliminar líneas duplicadas', kw: 'duplicados dedupe unicos sin dup' },
      { op: 'sort-asc', title: 'Ordenar líneas A → Z', kw: 'ordenar sort asc alfabetico' },
      { op: 'sort-desc', title: 'Ordenar líneas Z → A', kw: 'ordenar sort desc' },
      { op: 'sort-num', title: 'Ordenar líneas numéricamente', kw: 'ordenar numeros numeric' },
      { op: 'sort-len', title: 'Ordenar líneas por longitud', kw: 'ordenar longitud length' },
      { op: 'reverse', title: 'Invertir orden de líneas', kw: 'invertir reverse' },
      { op: 'freq', title: 'Contar frecuencias por línea', kw: 'frecuencias contar histograma' },
      { op: 'rm-empty', title: 'Quitar líneas vacías', kw: 'limpiar vacias empty' },
      { op: 'trim', title: 'Trim (recortar espacios inicio/fin)', kw: 'trim espacios limpiar' },
      { op: 'collapse', title: 'Colapsar espacios múltiples', kw: 'colapsar espacios' },
      { op: 'number', title: 'Numerar líneas', kw: 'numerar lineas index' },
      { op: 'affix', title: 'Prefijo / Sufijo por línea…', kw: 'prefijo sufijo wrap comillas' },
      { op: 'join', title: 'Unir líneas con separador…', kw: 'unir join coma' },
      { op: 'sql-in', title: 'Convertir a lista SQL IN', kw: 'sql in comillas lista' },
      { op: 'template', title: 'Generar desde plantilla ({{1}}, {{2}}…)', kw: 'plantilla template csv sql update insert jcl json columnas' },
      { op: 'recipe', title: 'Receta por pasos (filtrar, extraer, ordenar…)', kw: 'receta pipeline pasos script dsl filtrar extraer reemplazar ordenar plantilla unir' },
      { op: 'compare-lists', title: 'Comparar listas (faltantes, comunes, cruce A+B)', kw: 'comparar listas notas faltantes comunes diferencia interseccion union cruzar' },
      { op: 'split', title: 'Dividir en líneas por separador…', kw: 'dividir split' },
      { op: 'upper', title: 'Convertir a MAYÚSCULAS', kw: 'mayusculas upper case' },
      { op: 'lower', title: 'Convertir a minúsculas', kw: 'minusculas lower case' },
      { op: 'title', title: 'Convertir a Título', kw: 'titulo title case' },
      { op: 'camel', title: 'Convertir a camelCase', kw: 'camelcase camel' },
      { op: 'snake', title: 'Convertir a snake_case', kw: 'snakecase snake' },
      { op: 'b64-enc', title: 'Codificar Base64', kw: 'base64 b64 codificar encode' },
      { op: 'b64-dec', title: 'Decodificar Base64', kw: 'base64 b64 decodificar decode' },
      { op: 'b64-open-bin', title: 'Abrir PDF / imagen desde Base64', kw: 'base64 pdf imagen png jpg abrir visor' },
      { op: 'b64-dl-bin', title: 'Descargar archivo desde Base64 (PDF/imagen/ZIP)', kw: 'base64 pdf imagen zip descargar guardar archivo' },
      { op: 'url-enc', title: 'Codificar URL', kw: 'url encode codificar' },
      { op: 'url-dec', title: 'Decodificar URL', kw: 'url decode decodificar' },
      { op: 'xml-enc', title: 'Codificar entidades XML', kw: 'xml entidades encode' },
      { op: 'xml-dec', title: 'Decodificar entidades XML', kw: 'xml entidades decode' },
      { op: 'unescape', title: 'Desescapar \\n, \\t, \\"', kw: 'unescape desescapar' },
      { op: 'fix-chars', title: 'Corregir caracteres incorrectos', kw: 'mojibake caracteres reparar' }
    ];
    var actCmds = [
      { act: 'find', title: 'Buscar en el Editor', shortcut: 'Ctrl+F', kw: 'buscar find' },
      { act: 'replace', title: 'Buscar y reemplazar en el Editor', shortcut: 'Ctrl+H', kw: 'reemplazar replace' },
      { act: 'goto-line', title: 'Ir a línea…', shortcut: 'Ctrl+G', kw: 'ir linea saltar goto' },
      { act: 'toggle-comment', title: 'Comentar / descomentar', shortcut: 'Ctrl+/', kw: 'comentar descomentar comment' },
      { act: 'compare-notes', title: 'Comparar dos notas en Diff', kw: 'comparar diff notas' },
      { act: 'toggle-wrap', title: 'Alternar ajuste de línea (Wrap)', kw: 'wrap ajuste linea' },
      { act: 'toggle-invisibles', title: 'Mostrar / ocultar caracteres invisibles (¶)', kw: 'invisibles espacios tabs saltos linea whitespace pilcrow' },
      { act: 'toggle-eol', title: 'Cambiar final de línea (LF ↔ CRLF)', kw: 'eol lf crlf salto linea windows unix' },
      { act: 'download', title: 'Descargar archivo de la nota', shortcut: 'Ctrl+S', kw: 'descargar guardar download' },
      { act: 'pull-trace', title: 'Traer traza activa al Editor', kw: 'traer importar traza' },
      { act: 'to-viewer', title: 'Abrir nota en nueva pestaña del Visor', kw: 'enviar visor abrir' }
    ];
    var list = [];
    for (var i = 0; i < opCmds.length; i++) {
      (function (item) {
        list.push({
          category: 'Editor',
          title: item.title,
          shortcut: item.shortcut || '',
          keywords: item.kw,
          run: function () { ensureInit(); if (_runtime) _runtime.runOp(item.op); }
        });
      })(opCmds[i]);
    }
    for (var j = 0; j < actCmds.length; j++) {
      (function (a) {
        list.push({
          category: 'Editor',
          title: a.title,
          shortcut: a.shortcut || '',
          keywords: a.kw,
          run: function () { ensureInit(); if (_runtime) _runtime.runAction(a.act); }
        });
      })(actCmds[j]);
    }
    return list;
  }

  MMF.scratchpad = {
    init: init,
    open: open,
    openWithText: function (text, title) {
      open();
      if (_runtime && _runtime.openWithText) _runtime.openWithText(text, title);
    },
    isOpen: isOpen,
    handleEscape: handleEscape,
    focusFind: focusFind,
    getCommands: getCommands,
    applyDefaultPrefs: function () {
      if (_initialized && _runtime && _runtime.applyDefaultPrefs) _runtime.applyDefaultPrefs();
    },
    reloadFromStorage: function () {
      if (_initialized && _runtime && _runtime.reloadFromStorage) _runtime.reloadFromStorage();
      else _state = loadState();
    },
    ops: {
      expandExtended: expandExtended,
      buildFindRegex: buildFindRegex,
      findAllMatches: findAllMatches,
      replaceAll: replaceAll,
      filterLines: filterLines,
      sortLines: sortLines,
      dedupeLines: dedupeLines,
      countLineFrequencies: countLineFrequencies,
      removeEmptyLines: removeEmptyLines,
      trimLines: trimLines,
      collapseSpaces: collapseSpaces,
      numberLines: numberLines,
      wrapLinesAffix: wrapLinesAffix,
      splitTemplateRow: splitTemplateRow,
      applyTemplateToText: applyTemplateToText,
      joinLines: joinLines,
      splitLines: splitLines,
      changeCase: changeCase,
      encodeBase64Utf8: encodeBase64Utf8,
      decodeBase64Utf8: decodeBase64Utf8,
      encodeUrl: encodeUrl,
      decodeUrl: decodeUrl,
      encodeXmlEntities: encodeXmlEntities,
      decodeXmlEntities: decodeXmlEntities,
      unescapeText: unescapeText,
      fixSuspiciousChars: fixSuspiciousChars,
      formatStructured: formatStructured,
      minifyStructured: minifyStructured,
      detectLanguage: detectLanguage,
      getExtensionForLang: getExtensionForLang,
      detectActionHints: detectActionHints,
      formatByLanguage: formatByLanguage,
      highlightSyntax: highlightSyntax,
      decorateInvisiblesHtml: decorateInvisiblesHtml,
      applyNoteEol: applyNoteEol,
      detectEolMode: detectEolMode,
      findMatchingBracket: findMatchingBracket,
      toggleLineComments: toggleLineComments,
      validateJsonSyntax: validateJsonSyntax
    }
  };
})(window);
