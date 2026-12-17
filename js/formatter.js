(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  function rep(str, count) {
    var out = '';
    for (var i = 0; i < count; i++) out += str;
    return out;
  }

  function compareAlpha(a, b) {
    var sa = String(a || '');
    var sb = String(b || '');
    var la = sa.toLowerCase();
    var lb = sb.toLowerCase();
    if (la < lb) return -1;
    if (la > lb) return 1;
    if (sa < sb) return -1;
    if (sa > sb) return 1;
    return 0;
  }

  function sortJsonEntries(entries) {
    if (!entries || entries.length <= 1) return entries || [];
    return entries
      .map(function (item, idx) { return { item: item, idx: idx }; })
      .sort(function (a, b) {
        return compareAlpha(a.item.key, b.item.key) || a.idx - b.idx;
      })
      .map(function (w) { return w.item; });
  }

  function sortKvPairs(pairs) {
    return sortJsonEntries(pairs);
  }

  function sortXmlAttributes(attrs) {
    if (!attrs || attrs.length <= 1) return attrs || [];
    return attrs
      .map(function (item, idx) { return { item: item, idx: idx }; })
      .sort(function (a, b) {
        return compareAlpha(a.item.name, b.item.name) || a.idx - b.idx;
      })
      .map(function (w) { return w.item; });
  }

  function sortXmlChildren(children) {
    if (!children || children.length <= 1) return children || [];
    var hasElement = false;
    var hasMixedText = false;
    for (var i = 0; i < children.length; i++) {
      var ch = children[i];
      if (ch.type === 'xml-element') hasElement = true;
      else if ((ch.type === 'xml-text' || ch.type === 'xml-cdata') && (ch.text || '').trim().length > 0) {
        hasMixedText = true;
      }
    }
    if (!hasElement || hasMixedText) return children;

    var preamble = [];
    var elements = [];
    var others = [];
    for (var j = 0; j < children.length; j++) {
      var n = children[j];
      if (n.type === 'xml-decl' || n.type === 'xml-doctype' || n.type === 'xml-pi') preamble.push(n);
      else if (n.type === 'xml-element') elements.push({ item: n, idx: j });
      else others.push(n);
    }
    elements.sort(function (a, b) {
      return compareAlpha(a.item.tag, b.item.tag) || a.idx - b.idx;
    });
    return preamble
      .concat(elements.map(function (w) { return w.item; }))
      .concat(others);
  }

  function formatJsonNode(node, indentStr, depth, minify, expandEmbedded, expandBase64, sortKeys) {
    if (!node) return 'null';
    if (node.type === 'json-object') {
      if (!node.entries || node.entries.length === 0) return '{}';
      var entries = sortKeys ? sortJsonEntries(node.entries) : node.entries;
      if (minify) {
        var partsM = [];
        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          partsM.push(JSON.stringify(e.key) + ':' + formatJsonNode(e.valueNode, indentStr, depth + 1, true, expandEmbedded, expandBase64, sortKeys));
        }
        return '{' + partsM.join(',') + '}';
      }
      var pad = rep(indentStr, depth + 1);
      var closePad = rep(indentStr, depth);
      var lines = [];
      for (var j = 0; j < entries.length; j++) {
        var ent = entries[j];
        var vStr = formatJsonNode(ent.valueNode, indentStr, depth + 1, false, expandEmbedded, expandBase64, sortKeys);
        lines.push(pad + JSON.stringify(ent.key) + ': ' + vStr);
      }
      return '{\n' + lines.join(',\n') + '\n' + closePad + '}';
    }

    if (node.type === 'json-array') {
      if (!node.items || node.items.length === 0) return '[]';
      if (minify) {
        var itemsM = [];
        for (var k = 0; k < node.items.length; k++) {
          itemsM.push(formatJsonNode(node.items[k], indentStr, depth + 1, true, expandEmbedded, expandBase64, sortKeys));
        }
        return '[' + itemsM.join(',') + ']';
      }
      var padA = rep(indentStr, depth + 1);
      var closePadA = rep(indentStr, depth);
      var linesA = [];
      for (var m = 0; m < node.items.length; m++) {
        linesA.push(padA + formatJsonNode(node.items[m], indentStr, depth + 1, false, expandEmbedded, expandBase64, sortKeys));
      }
      return '[\n' + linesA.join(',\n') + '\n' + closePadA + ']';
    }

    if (node.type === 'json-string') {
      if (!minify && expandEmbedded && node.embedded) {
        var embText = formatEmbeddedBlock(node.embedded, indentStr, depth, false, expandEmbedded, expandBase64, sortKeys);
        if (embText !== null) return JSON.stringify(embText);
      }
      if (!minify && expandBase64 && node.base64Embedded) {
        var b64Text = formatEmbeddedBlock(node.base64Embedded, indentStr, depth, false, expandEmbedded, expandBase64, sortKeys);
        if (b64Text !== null) return JSON.stringify(b64Text);
      }
      return JSON.stringify(node.value);
    }

    if (node.type === 'json-number') return String(node.value);
    if (node.type === 'json-boolean') return node.value ? 'true' : 'false';
    if (node.type === 'json-null') return 'null';
    return node.raw !== undefined ? String(node.raw) : 'null';
  }

  function formatXmlNode(node, indentStr, depth, minify, expandEmbedded, expandBase64, sortKeys) {
    if (!node) return '';
    var pad = minify ? '' : rep(indentStr, depth);

    if (node.type === 'xml-decl') return pad + '<?' + node.text + '?>';
    if (node.type === 'xml-pi') return pad + '<?' + node.text + '?>';
    if (node.type === 'xml-comment') return pad + '<!-- ' + node.text.trim() + ' -->';
    if (node.type === 'xml-doctype') return pad + '<!' + node.text + '>';
    if (node.type === 'xml-orphan-close') return pad + '</' + node.tag + '>';

    if (node.type === 'xml-cdata') {
      if (!minify && expandEmbedded && node.embedded) {
        var embCd = formatEmbeddedBlock(node.embedded, indentStr, depth + 1, false, expandEmbedded, expandBase64, sortKeys);
        if (embCd !== null) {
          return pad + '<![CDATA[\n' + indentLines(embCd, rep(indentStr, depth + 1)) + '\n' + pad + ']]>';
        }
      }
      return pad + '<![CDATA[' + node.text + ']]>';
    }

    if (node.type === 'xml-text') {
      if (!minify && expandEmbedded && node.embedded) {
        var embTxt = formatEmbeddedBlock(node.embedded, indentStr, depth, false, expandEmbedded, expandBase64, sortKeys);
        if (embTxt !== null) {
          return indentLines(embTxt, pad);
        }
      }
      return pad + MMF.escapeXmlEntities(node.text.trim(), false);
    }

    if (node.type === 'xml-element') {
      var attrStr = '';
      var attrs = sortKeys ? sortXmlAttributes(node.attributes) : node.attributes;
      if (attrs && attrs.length > 0) {
        for (var i = 0; i < attrs.length; i++) {
          var a = attrs[i];
          var q = a.quote || '"';
          attrStr += ' ' + a.name + '=' + q + MMF.escapeXmlEntities(a.value, true) + q;
        }
      }
      var children = sortKeys ? sortXmlChildren(node.children) : node.children;
      if (node.selfClosing || !children || children.length === 0) {
        return pad + '<' + node.tag + attrStr + (node.selfClosing ? '/>' : '></' + node.tag + '>');
      }

      // Single short text/cdata child inline check
      if (children.length === 1) {
        var only = children[0];
        if (only.type === 'xml-text' && !only.embedded && !(expandBase64 && only.base64Embedded)) {
          var clean = only.text.trim();
          if (clean.indexOf('\n') === -1 && clean.length <= 120) {
            return pad + '<' + node.tag + attrStr + '>' + MMF.escapeXmlEntities(clean, false) + '</' + node.tag + '>';
          }
        }
      }

      if (minify) {
        var innerM = '';
        for (var c = 0; c < children.length; c++) {
          innerM += formatXmlNode(children[c], indentStr, 0, true, false, false, sortKeys);
        }
        return '<' + node.tag + attrStr + '>' + innerM + '</' + node.tag + '>';
      }

      var childLines = [];
      for (var c2 = 0; c2 < children.length; c2++) {
        var formattedChild = formatXmlNode(children[c2], indentStr, depth + 1, false, expandEmbedded, expandBase64, sortKeys);
        if (formattedChild !== '') childLines.push(formattedChild);
      }
      return pad + '<' + node.tag + attrStr + '>\n' + childLines.join('\n') + '\n' + pad + '</' + node.tag + '>';
    }

    return '';
  }

  function indentLines(text, prefix) {
    if (!prefix) return text;
    return text
      .split('\n')
      .map(function (l) {
        return prefix + l;
      })
      .join('\n');
  }

  function formatEmbeddedBlock(emb, indentStr, depth, minify, expandEmbedded, expandBase64, sortKeys) {
    if (!emb) return null;
    if (emb.format === 'json' && emb.ast) {
      return formatJsonNode(emb.ast, indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
    }
    if (emb.format === 'xml' && emb.rootNodes) {
      var rNodes = sortKeys ? sortXmlChildren(emb.rootNodes) : emb.rootNodes;
      var parts = [];
      for (var i = 0; i < rNodes.length; i++) {
        var s = formatXmlNode(rNodes[i], indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
        if (s) parts.push(s);
      }
      return parts.join(minify ? '' : '\n');
    }
    if (emb.format === 'query-string' && emb.pairs) {
      var lines = [];
      if (emb.baseUrl) lines.push(emb.baseUrl);
      for (var p = 0; p < emb.pairs.length; p++) {
        lines.push(emb.pairs[p].key + ' = ' + emb.pairs[p].value);
      }
      return lines.join('\n');
    }
    if (emb.format === 'kv-list' && emb.pairs) {
      return formatKvPairList(emb.pairs, emb.delimiter, indentStr, minify, expandEmbedded, expandBase64, sortKeys);
    }
    if (emb.format === 'csv' && emb.rows) {
      return formatCsvTable(emb, minify);
    }
    if (emb.format === 'sql') {
      return formatSqlText(emb.rawSql || emb.decodedText || '', indentStr, minify);
    }
    return emb.decodedText || null;
  }

  var SQL_UPPER_KW = {
    SELECT: 1, DISTINCT: 1, FROM: 1, WHERE: 1, AND: 1, OR: 1, ON: 1, AS: 1,
    INNER: 1, LEFT: 1, RIGHT: 1, FULL: 1, CROSS: 1, OUTER: 1, JOIN: 1,
    GROUP: 1, BY: 1, HAVING: 1, ORDER: 1, ASC: 1, DESC: 1, UNION: 1, ALL: 1,
    INSERT: 1, INTO: 1, VALUES: 1, UPDATE: 1, SET: 1, DELETE: 1, MERGE: 1, USING: 1,
    WHEN: 1, MATCHED: 1, THEN: 1, LIMIT: 1, OFFSET: 1, FETCH: 1, FIRST: 1, ROWS: 1, ONLY: 1,
    CASE: 1, END: 1, ELSE: 1, NOT: 1, IN: 1, IS: 1, NULL: 1, EXISTS: 1, BETWEEN: 1,
    LIKE: 1, ILIKE: 1, COUNT: 1, SUM: 1, AVG: 1, MIN: 1, MAX: 1, COALESCE: 1, TRUE: 1, FALSE: 1
  };

  function tokenizeSql(sql) {
    var tokens = [];
    var i = 0;
    var n = sql.length;
    while (i < n) {
      var c = sql.charAt(i);
      if (/\s/.test(c)) {
        var wsStart = i;
        while (i < n && /\s/.test(sql.charAt(i))) i++;
        tokens.push({ kind: 'ws', text: sql.slice(wsStart, i) });
        continue;
      }
      if (c === '-' && i + 1 < n && sql.charAt(i + 1) === '-') {
        var cStart = i;
        while (i < n && sql.charAt(i) !== '\n') i++;
        tokens.push({ kind: 'comment', text: sql.slice(cStart, i) });
        continue;
      }
      if (c === '/' && i + 1 < n && sql.charAt(i + 1) === '*') {
        var bcEnd = sql.indexOf('*/', i + 2);
        var nextBc = bcEnd === -1 ? n : bcEnd + 2;
        tokens.push({ kind: 'comment', text: sql.slice(i, nextBc) });
        i = nextBc;
        continue;
      }
      if (c === "'") {
        var sStart = i;
        i += 1;
        while (i < n) {
          if (sql.charAt(i) === "'") {
            if (i + 1 < n && sql.charAt(i + 1) === "'") {
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          i += 1;
        }
        tokens.push({ kind: 'str', text: sql.slice(sStart, i) });
        continue;
      }
      if (c === '"' || c === '`') {
        var q = c;
        var qStart = i;
        i += 1;
        while (i < n) {
          if (sql.charAt(i) === q) {
            i += 1;
            break;
          }
          i += 1;
        }
        tokens.push({ kind: 'ident', text: sql.slice(qStart, i) });
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        var wStart = i;
        i += 1;
        while (i < n && /[A-Za-z0-9_$]/.test(sql.charAt(i))) i++;
        tokens.push({ kind: 'word', text: sql.slice(wStart, i) });
        continue;
      }
      if (/[0-9]/.test(c)) {
        var nStart = i;
        i += 1;
        while (i < n && /[0-9.]/.test(sql.charAt(i))) i++;
        tokens.push({ kind: 'num', text: sql.slice(nStart, i) });
        continue;
      }
      tokens.push({ kind: 'punct', text: c });
      i += 1;
    }
    return tokens;
  }

  function formatSqlText(rawSql, indentStr, minify) {
    var sql = String(rawSql || '').trim();
    if (!sql) return '';
    var toks = tokenizeSql(sql).filter(function (t) {
      return t.kind !== 'ws';
    });
    if (toks.length === 0) return '';

    if (minify) {
      var minOut = '';
      var prevT = null;
      for (var m = 0; m < toks.length; m++) {
        var tk = toks[m];
        var tTxt = tk.kind === 'word' && SQL_UPPER_KW[tk.text.toUpperCase()] ? tk.text.toUpperCase() : tk.text;
        if (prevT) {
          var noSpace =
            prevT.text === '(' ||
            prevT.text === '.' ||
            tk.text === ')' ||
            tk.text === ',' ||
            tk.text === ';' ||
            tk.text === '.';
          if (!noSpace) minOut += ' ';
        }
        minOut += tTxt;
        prevT = { kind: tk.kind, text: tTxt };
      }
      return minOut;
    }

    var ind = typeof indentStr === 'string' && indentStr ? indentStr : '  ';
    var out = '';
    var parenDepth = 0;
    var prev = null;

    function prevWordUpper(idx) {
      for (var k = idx - 1; k >= 0; k--) {
        if (toks[k].kind === 'word') return toks[k].text.toUpperCase();
        break;
      }
      return '';
    }

    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      var up = tok.kind === 'word' ? tok.text.toUpperCase() : '';
      var txt = tok.kind === 'word' && SQL_UPPER_KW[up] ? up : tok.text;

      if (tok.text === '(') {
        if (prev && prev.kind === 'word' && !SQL_UPPER_KW[prev.text.toUpperCase()]) {
          // Function call like COUNT( -> no space before '('
        } else if (prev && prev.text !== '(' && prev.text !== '.') {
          out += ' ';
        }
        out += '(';
        parenDepth += 1;
        prev = tok;
        continue;
      }
      if (tok.text === ')') {
        if (parenDepth > 0) parenDepth -= 1;
        out += ')';
        prev = tok;
        continue;
      }

      var newlineLevel = -1;
      if (tok.kind === 'word' && parenDepth === 0 && i > 0) {
        var pw = prevWordUpper(i);
        var nextW = i + 1 < toks.length && toks[i + 1].kind === 'word' ? toks[i + 1].text.toUpperCase() : '';
        if (up === 'FROM' || up === 'WHERE' || up === 'HAVING' || up === 'VALUES' || up === 'SET' || up === 'LIMIT' || up === 'OFFSET' || up === 'USING') {
          newlineLevel = 0;
        } else if ((up === 'GROUP' || up === 'ORDER') && nextW === 'BY') {
          newlineLevel = 0;
        } else if (up === 'FETCH' && nextW === 'FIRST') {
          newlineLevel = 0;
        } else if (up === 'UNION') {
          newlineLevel = 0;
        } else if (up === 'INNER' || up === 'LEFT' || up === 'RIGHT' || up === 'FULL' || up === 'CROSS') {
          newlineLevel = 0;
        } else if (up === 'JOIN' && pw !== 'INNER' && pw !== 'LEFT' && pw !== 'RIGHT' && pw !== 'FULL' && pw !== 'CROSS' && pw !== 'OUTER') {
          newlineLevel = 0;
        } else if (up === 'AND' || up === 'OR' || up === 'ON') {
          newlineLevel = 1;
        }
      }

      if (newlineLevel >= 0) {
        out += '\n' + (newlineLevel > 0 ? ind : '');
      } else if (prev) {
        var glue =
          prev.text === '(' ||
          prev.text === '.' ||
          tok.text === ',' ||
          tok.text === ';' ||
          tok.text === '.';
        if (!glue) out += ' ';
      }
      out += txt;
      prev = { kind: tok.kind, text: txt };
    }

    return out;
  }

  function formatSqlParamLiteral(p) {
    if (!p) return 'NULL';
    var val = p.value !== undefined && p.value !== null ? String(p.value) : '';
    var t = String(p.sqlType || '').toUpperCase();
    if (t === 'NULL' || /^null$/i.test(val.trim())) return 'NULL';
    if (/^(?:INTEGER|INT|BIGINT|SMALLINT|TINYINT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL|NUMBER)$/.test(t) && /^-?\d+(?:\.\d+)?$/.test(val.trim())) {
      return val.trim();
    }
    if (/^(?:BOOLEAN|BOOL|BIT)$/.test(t) && /^(?:true|false|0|1)$/i.test(val.trim())) {
      var low = val.trim().toLowerCase();
      return low === 'true' ? 'TRUE' : low === 'false' ? 'FALSE' : low;
    }
    return "'" + val.replace(/'/g, "''") + "'";
  }

  function buildExecutableSql(sqlNode, options) {
    if (!sqlNode) return '';
    var opts = options || {};
    var indentStr = typeof opts.indent === 'string' ? opts.indent : '  ';
    var formatted = formatSqlText(sqlNode.rawSql || sqlNode.decodedText || '', indentStr, !!opts.minify);
    var params = sqlNode.params || [];
    if (params.length === 0) return formatted;

    var byIndex = {};
    for (var p = 0; p < params.length; p++) {
      if (params[p].index) byIndex[params[p].index] = params[p];
    }

    var toks = tokenizeSql(formatted);
    var qCursor = 0;
    var hasQMarks = false;
    for (var i = 0; i < toks.length; i++) {
      if (toks[i].kind === 'punct' && toks[i].text === '?') {
        hasQMarks = true;
        qCursor += 1;
        var param = byIndex[qCursor] || params[qCursor - 1];
        if (param) toks[i].text = formatSqlParamLiteral(param);
      }
    }

    if (!hasQMarks) {
      for (var j = 0; j < toks.length; j++) {
        if (toks[j].kind === 'word' && /^\$\d+$/.test(toks[j].text)) {
          var pIdx = parseInt(toks[j].text.slice(1), 10);
          var dParam = byIndex[pIdx] || params[pIdx - 1];
          if (dParam) toks[j].text = formatSqlParamLiteral(dParam);
        }
      }
    }

    return toks.map(function (tk) { return tk.text; }).join('');
  }

  function formatCsvTable(csvObj, minify) {
    if (!csvObj) return '';
    var delim = csvObj.delimiter || ',';
    var allRows = [];
    if (csvObj.headerRow) allRows.push(csvObj.headerRow);
    var dataRows = csvObj.rows || [];
    for (var i = 0; i < dataRows.length; i++) allRows.push(dataRows[i]);
    if (allRows.length === 0) return csvObj.rawText || '';

    var colCount = allRows[0].cells ? allRows[0].cells.length : 0;
    var formattedGrid = allRows.map(function (r) {
      return (r.cells || []).map(function (cell) {
        return MMF.csvEscape(cell.value, delim);
      });
    });

    if (minify) {
      return formattedGrid
        .map(function (rowArr) {
          return rowArr.join(delim);
        })
        .join('\n');
    }

    var widths = [];
    for (var c = 0; c < colCount; c++) widths.push(0);
    for (var r = 0; r < formattedGrid.length; r++) {
      for (var c2 = 0; c2 < formattedGrid[r].length; c2++) {
        var len = formattedGrid[r][c2].length;
        if (len > widths[c2]) widths[c2] = Math.min(40, len);
      }
    }

    var sepSuffix = delim === '\t' ? '  ' : delim + ' ';
    return formattedGrid
      .map(function (rowArr) {
        var line = '';
        for (var idx = 0; idx < rowArr.length; idx++) {
          var tok = rowArr[idx];
          if (idx === rowArr.length - 1) {
            line += tok;
          } else {
            var padLen = Math.max(0, widths[idx] - tok.length);
            line += tok + sepSuffix + rep(' ', padLen);
          }
        }
        return line;
      })
      .join('\n');
  }

  function formatKvPairList(pairs, delimiter, indentStr, minify, expandEmbedded, expandBase64, sortKeys) {
    var list = sortKeys ? sortKvPairs(pairs) : pairs;
    if (minify) {
      return list
        .map(function (p) {
          return p.key + '=' + (p.rawValue !== undefined ? p.rawValue : p.value);
        })
        .join(delimiter || ',');
    }
    return list
      .map(function (p) {
        if (expandEmbedded && p.embedded) {
          var sub = formatEmbeddedBlock(p.embedded, indentStr, 0, false, expandEmbedded, expandBase64, sortKeys);
          if (sub !== null) return p.key + ' =\n' + indentLines(sub, indentStr);
        }
        return p.key + ' = ' + p.value;
      })
      .join('\n');
  }

  function formatSegment(seg, indentStr, minify, expandEmbedded, expandBase64, sortKeys) {
    if (!seg) return '';
    if (seg.type === 'json-block') {
      return formatJsonNode(seg.ast, indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
    }
    if (seg.type === 'xml-block') {
      var rNodes = sortKeys ? sortXmlChildren(seg.rootNodes) : seg.rootNodes;
      var parts = [];
      for (var i = 0; i < rNodes.length; i++) {
        var s = formatXmlNode(rNodes[i], indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
        if (s) parts.push(s);
      }
      return parts.join(minify ? '' : '\n');
    }
    if (seg.type === 'http-block') {
      var hLines = [seg.startLine];
      for (var h = 0; h < seg.headers.length; h++) {
        hLines.push(seg.headers[h].name + ': ' + seg.headers[h].value);
      }
      return hLines.join('\n');
    }
    if (seg.type === 'log-line') {
      return seg.text;
    }
    if (seg.type === 'kv-block' && seg.pairs) {
      return formatKvPairList(seg.pairs, seg.delimiter, indentStr, minify, expandEmbedded, expandBase64, sortKeys);
    }
    if (seg.type === 'csv-block') {
      return formatCsvTable(seg, minify);
    }
    if (seg.type === 'sql-block') {
      var sqlOut = formatSqlText(seg.rawSql || '', indentStr, minify);
      if (!minify && seg.params && seg.params.length > 0) {
        sqlOut += '\n' + seg.params.map(function (p) {
          return '-- ?' + p.index + ' (' + p.sqlType + ') = ' + p.value;
        }).join('\n');
      }
      return sqlOut;
    }
    if (seg.type === 'stacktrace-block') {
      return seg.rawText || '';
    }
    return '';
  }

  function hasBlankLineBetween(rawText, endA, startB) {
    if (typeof rawText !== 'string' || endA === undefined || startB === undefined || startB <= endA) {
      return false;
    }
    return /\r?\n[ \t]*\r?\n/.test(rawText.slice(endA, startB));
  }

  MMF.formatter = {
    sortJsonEntries: sortJsonEntries,
    sortKvPairs: sortKvPairs,
    sortXmlAttributes: sortXmlAttributes,
    sortXmlChildren: sortXmlChildren,

    formatTrace: function (traceAst, options) {
      if (!traceAst || !traceAst.segments) return '';
      var opts = options || {};
      var indentStr = typeof opts.indent === 'string' ? opts.indent : '  ';
      var minify = !!opts.minify;
      var expandEmbedded = opts.expandEmbedded !== false;
      var expandBase64 = !!opts.expandBase64;
      var sortKeys = !!opts.sortKeys;
      var outStr = '';
      var prevSeg = null;
      for (var i = 0; i < traceAst.segments.length; i++) {
        var curSeg = traceAst.segments[i];
        var s = formatSegment(curSeg, indentStr, minify, expandEmbedded, expandBase64, sortKeys);
        if (!s) continue;
        if (!prevSeg) {
          outStr = s;
        } else {
          var sep = '\n\n';
          if (minify) {
            sep = '\n';
          } else if (
            (prevSeg.type === 'log-line' && curSeg.type === 'log-line') ||
            (prevSeg.type === 'kv-block' && curSeg.type === 'log-line') ||
            (prevSeg.type === 'log-line' && curSeg.type === 'kv-block')
          ) {
            sep = hasBlankLineBetween(traceAst.rawText, prevSeg.endOffset, curSeg.startOffset) ? '\n\n' : '\n';
          }
          outStr += sep + s;
        }
        prevSeg = curSeg;
      }
      return outStr;
    },

    formatNode: function (node, options) {
      if (!node) return '';
      var opts = options || {};
      var indentStr = typeof opts.indent === 'string' ? opts.indent : '  ';
      var minify = !!opts.minify;
      var expandEmbedded = opts.expandEmbedded !== false;
      var expandBase64 = !!opts.expandBase64;
      var sortKeys = !!opts.sortKeys;

      if (node.type === 'json-block' || node.type === 'xml-block' || node.type === 'http-block' || node.type === 'log-line' || node.type === 'kv-block' || node.type === 'csv-block' || node.type === 'sql-block' || node.type === 'stacktrace-block') {
        return formatSegment(node, indentStr, minify, expandEmbedded, expandBase64, sortKeys);
      }
      if (node.type === 'sql-param') {
        return '?' + node.index + ' (' + node.sqlType + ') = ' + node.value;
      }
      if (node.type === 'stack-section') {
        return [node.headerLine].concat((node.frames || []).map(function (f) { return f.raw; })).join('\n');
      }
      if (node.type === 'stack-frame') {
        return node.raw || node.text || '';
      }
      if (node.type === 'csv-row' && node.cells) {
        var rowDelim = node.delimiter || ',';
        return node.cells
          .map(function (c) { return MMF.csvEscape(c.value, rowDelim); })
          .join(rowDelim);
      }
      if (node.type === 'csv-cell') {
        return node.value !== undefined ? String(node.value) : '';
      }
      if (node.type === 'embedded-block') {
        return formatEmbeddedBlock(node, indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys) || '';
      }
      if (node.type === 'json-entry') {
        return JSON.stringify(node.key) + ': ' + formatJsonNode(node.valueNode, indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
      }
      if (node.type && node.type.indexOf('json-') === 0) {
        return formatJsonNode(node, indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
      }
      if (node.type && node.type.indexOf('xml-') === 0) {
        if (node.type === 'xml-attr') return node.name + '="' + MMF.escapeXmlEntities(node.value, true) + '"';
        return formatXmlNode(node, indentStr, 0, minify, expandEmbedded, expandBase64, sortKeys);
      }
      if (node.type === 'http-header') return node.name + ': ' + node.value;
      if (node.type === 'log-kv' || node.type === 'query-param' || node.type === 'kv-pair') return node.key + '=' + node.value;
      return '';
    },

    anonymizeText: function (text) {
      if (!text) return '';
      var out = String(text);
      // JWT tokens
      out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[JWT_OCULTO]');
      // Sensitive HTTP headers
      out = out.replace(/^((?:Proxy-)?Authorization|Cookie|Set-Cookie|X-Api-Key)\s*:\s*([^\r\n]+)$/gim, '$1: ***');
      // Sensitive JSON keys
      out = out.replace(
        /("(?:[^"]*(?:password|passwd|pwd|secret|token|access_token|refresh_token|api_?key|client_secret|authorization|cookie|pin|cvv|credit_?card|iban)[^"]*)"\s*:\s*)"(?:\\.|[^"\\])*"/gi,
        '$1"***"'
      );
      // Sensitive XML attributes & tags
      out = out.replace(/\b([A-Za-z0-9_:-]*(?:password|passwd|pwd|secret|token|api_?key|authorization)[A-Za-z0-9_:-]*)\s*=\s*"[^"]*"/gi, '$1="***"');
      out = out.replace(
        /<([A-Za-z0-9_:-]*(?:password|passwd|pwd|secret|token|api_?key)[A-Za-z0-9_:-]*)(\b[^>]*)>([^<]+)<\/\1>/gi,
        '<$1$2>***</$1>'
      );
      // Sensitive KV / Log pairs
      out = out.replace(
        /\b([A-Za-z0-9_.:-]*(?:password|passwd|pwd|secret|token|api_?key|authorization)[A-Za-z0-9_.:-]*)\s*=\s*(?!"\*\*\*"|\*\*\*)([^\s,;|\r\n<]+)/gi,
        '$1=***'
      );
      // Emails
      out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '***@***.***');
      // IBAN
      out = out.replace(/\b([A-Z]{2})\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}\b/g, '$1** **** ****');
      // 16-digit card numbers (preserve last 4 digits)
      out = out.replace(/\b(?:\d{4}[-\s]?){3}(\d{4})\b/g, '****-****-****-$1');
      return out;
    },

    formatEmbedded: formatEmbeddedBlock,
    formatSql: formatSqlText,
    buildExecutableSql: buildExecutableSql
  };

  MMF.transforms = {
    unescapeText: function (rawStr) {
      var s = String(rawStr || '');
      if (!s) return s;
      var trimmed = s.trim();
      if (trimmed.length >= 2 && trimmed.charAt(0) === '"' && trimmed.slice(-1) === '"') {
        try {
          var parsed = JSON.parse(trimmed);
          if (typeof parsed === 'string') return parsed;
        } catch (e) {
          s = trimmed.slice(1, -1);
        }
      }
      return s
        .replace(/\\r\\n/g, '\n')
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\'/g, "'")
        .replace(/\\\\/g, '\\');
    },

    decodeXmlEntities: function (rawStr) {
      return MMF.unescapeXmlEntities(String(rawStr || ''));
    },

    decodeUrlText: function (rawStr) {
      var s = String(rawStr || '');
      if (!s) return s;
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch (e) {
        return s.replace(/%[0-9A-Fa-f]{2}(?:%[0-9A-Fa-f]{2})*/g, function (m) {
          try {
            return decodeURIComponent(m);
          } catch (err2) {
            return m;
          }
        });
      }
    },

    decodeBase64Text: function (rawStr) {
      var compact = String(rawStr || '').replace(/\s+/g, '');
      if (!compact) return { ok: false, error: 'Entrada vacía' };
      if (compact.length % 4 === 1) return { ok: false, error: 'Base64 inválido' };
      if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) {
        return { ok: false, error: 'Caracteres no válidos para Base64' };
      }
      var decoded = MMF.decoders && MMF.decoders.decodeUtf8FromBase64 ? MMF.decoders.decodeUtf8FromBase64(compact) : null;
      if (decoded === null) return { ok: false, error: 'Error al decodificar Base64' };
      return { ok: true, text: decoded };
    },

    stripLogPrefixes: function (rawStr) {
      var s = String(rawStr || '');
      if (!s) return s;
      var linePrefixRe = /^(?:\d{4}[-/]\d{2}[-/]\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?\s+(?:\[[^\]]{1,48}\]\s+)?(?:\[?(?:TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\]?\s+)?|\[(?:TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\]\s+)(?:\[[^\]]{1,48}\]\s+)?(?:[A-Za-z0-9_.$]{2,64}\s*(?:-\s+|:\s+))?/;
      return s
        .split(/\r\n|\r|\n/)
        .map(function (line) {
          return line.replace(linePrefixRe, '');
        })
        .join('\n');
    }
  };
})(window);
