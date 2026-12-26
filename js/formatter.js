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

    if (node.type === 'json-number') return node.raw !== undefined ? String(node.raw) : String(node.value);
    if (node.type === 'json-boolean') return node.value ? 'true' : 'false';
    if (node.type === 'json-null') return 'null';
    return node.raw !== undefined ? String(node.raw) : 'null';
  }

  function formatXmlNode(node, indentStr, depth, minify, expandEmbedded, expandBase64, sortKeys) {
    if (!node || depth > 200) return '';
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

      // xml:space="preserve": keep raw whitespace verbatim
      if (node.preserveSpace) {
        var presInner = '';
        for (var ps = 0; ps < children.length; ps++) {
          var pCh = children[ps];
          if (pCh.type === 'xml-text') presInner += MMF.escapeXmlEntities(pCh.text, false);
          else presInner += formatXmlNode(pCh, indentStr, 0, true, false, false, sortKeys);
        }
        return pad + '<' + node.tag + attrStr + '>' + presInner + '</' + node.tag + '>';
      }

      // Adjacent CDATA sections (e.g. split ']]>' escape) must stay contiguous without inserted whitespace
      if (children.length >= 2) {
        var onlyPlainCdata = true;
        var cdataConcat = '';
        for (var cd = 0; cd < children.length; cd++) {
          var cdc = children[cd];
          if (cdc.type !== 'xml-cdata' || cdc.embedded || (expandBase64 && cdc.base64Embedded)) {
            onlyPlainCdata = false;
            break;
          }
          cdataConcat += '<![CDATA[' + cdc.text + ']]>';
        }
        if (onlyPlainCdata) {
          return pad + '<' + node.tag + attrStr + '>' + cdataConcat + '</' + node.tag + '>';
        }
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
        var hasElInMin = false;
        var hasTxtInMin = false;
        for (var cm = 0; cm < children.length; cm++) {
          if (children[cm].type === 'xml-element') hasElInMin = true;
          else if (children[cm].type === 'xml-text' && (children[cm].text || '').trim()) hasTxtInMin = true;
        }
        var isMixedMin = hasElInMin && hasTxtInMin;
        var innerM = '';
        for (var c = 0; c < children.length; c++) {
          if (isMixedMin && children[c].type === 'xml-text') {
            var mTxt = String(children[c].text || '').replace(/\s+/g, ' ');
            if (c === 0) mTxt = mTxt.replace(/^\s+/, '');
            if (c === children.length - 1) mTxt = mTxt.replace(/\s+$/, '');
            innerM += MMF.escapeXmlEntities(mTxt, false);
          } else {
            innerM += formatXmlNode(children[c], indentStr, 0, true, false, false, sortKeys);
          }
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
    SELECT: 1, DISTINCT: 1, ALL: 1, TOP: 1, FROM: 1, WHERE: 1, AND: 1, OR: 1, NOT: 1,
    ON: 1, AS: 1, USING: 1, INNER: 1, LEFT: 1, RIGHT: 1, FULL: 1, CROSS: 1, OUTER: 1,
    NATURAL: 1, LATERAL: 1, APPLY: 1, JOIN: 1, STRAIGHT_JOIN: 1, GROUP: 1, BY: 1, HAVING: 1,
    ORDER: 1, ASC: 1, DESC: 1, NULLS: 1, FIRST: 1, LAST: 1, UNION: 1, INTERSECT: 1,
    EXCEPT: 1, MINUS: 1, WITH: 1, RECURSIVE: 1, INSERT: 1, IGNORE: 1, INTO: 1, VALUES: 1,
    UPDATE: 1, SET: 1, DELETE: 1, MERGE: 1, WHEN: 1, MATCHED: 1, THEN: 1, ELSE: 1,
    CASE: 1, END: 1, LIMIT: 1, OFFSET: 1, FETCH: 1, NEXT: 1, ROW: 1, ROWS: 1, ONLY: 1,
    PERCENT: 1, TIES: 1, IN: 1, IS: 1, NULL: 1, EXISTS: 1, BETWEEN: 1, LIKE: 1, ILIKE: 1,
    SIMILAR: 1, TO: 1, ESCAPE: 1, REGEXP: 1, RLIKE: 1, ANY: 1, SOME: 1, TRUE: 1, FALSE: 1,
    OVER: 1, PARTITION: 1, RANGE: 1, UNBOUNDED: 1, PRECEDING: 1, FOLLOWING: 1, CURRENT: 1,
    WINDOW: 1, QUALIFY: 1, FILTER: 1, WITHIN: 1, CONNECT: 1, START: 1, PRIOR: 1, NOCYCLE: 1,
    FOR: 1, SHARE: 1, NOWAIT: 1, SKIP: 1, LOCKED: 1, RETURNING: 1, CONFLICT: 1, DO: 1,
    NOTHING: 1, DUPLICATE: 1, KEY: 1, CREATE: 1, REPLACE: 1, TEMP: 1, TEMPORARY: 1,
    TABLE: 1, VIEW: 1, MATERIALIZED: 1, INDEX: 1, UNIQUE: 1, IF: 1, ALTER: 1, ADD: 1,
    COLUMN: 1, DROP: 1, CONSTRAINT: 1, PRIMARY: 1, FOREIGN: 1, REFERENCES: 1, DEFAULT: 1,
    CHECK: 1, CASCADE: 1, RESTRICT: 1, TRUNCATE: 1, EXPLAIN: 1, ANALYZE: 1, PLAN: 1,
    BEGIN: 1, COMMIT: 1, ROLLBACK: 1, SAVEPOINT: 1, SYSDATE: 1, SYSTIMESTAMP: 1,
    CURRENT_DATE: 1, CURRENT_TIME: 1, CURRENT_TIMESTAMP: 1, ROWNUM: 1, DUAL: 1,
    INTERVAL: 1, PIVOT: 1, UNPIVOT: 1
  };

  var SQL_FUNC_KW = {
    COUNT: 1, SUM: 1, AVG: 1, MIN: 1, MAX: 1, COALESCE: 1, NULLIF: 1, NVL: 1, NVL2: 1,
    DECODE: 1, ISNULL: 1, IFNULL: 1, IF: 1, CAST: 1, CONVERT: 1, TRY_CAST: 1,
    LOWER: 1, UPPER: 1, INITCAP: 1, TRIM: 1, LTRIM: 1, RTRIM: 1, LPAD: 1, RPAD: 1,
    LENGTH: 1, CHAR_LENGTH: 1, OCTET_LENGTH: 1, SUBSTR: 1, SUBSTRING: 1, INSTR: 1,
    POSITION: 1, REPLACE: 1, TRANSLATE: 1, CONCAT: 1, CONCAT_WS: 1, REVERSE: 1,
    LEFT: 1, RIGHT: 1, SPLIT_PART: 1, REGEXP_LIKE: 1, REGEXP_REPLACE: 1, REGEXP_SUBSTR: 1,
    REGEXP_INSTR: 1, TO_DATE: 1, TO_CHAR: 1, TO_NUMBER: 1, TO_TIMESTAMP: 1, TRUNC: 1,
    ROUND: 1, CEIL: 1, CEILING: 1, FLOOR: 1, ABS: 1, MOD: 1, POWER: 1, SQRT: 1,
    GREATEST: 1, LEAST: 1, EXTRACT: 1, DATE_TRUNC: 1, DATE_PART: 1, DATE_ADD: 1,
    DATE_SUB: 1, DATEDIFF: 1, ADD_MONTHS: 1, MONTHS_BETWEEN: 1, LAST_DAY: 1, NOW: 1,
    LISTAGG: 1, STRING_AGG: 1, GROUP_CONCAT: 1, ARRAY_AGG: 1, JSON_AGG: 1, JSONB_AGG: 1,
    JSON_VALUE: 1, JSON_QUERY: 1, JSON_EXTRACT: 1, ROW_NUMBER: 1, RANK: 1, DENSE_RANK: 1,
    NTILE: 1, LAG: 1, LEAD: 1, FIRST_VALUE: 1, LAST_VALUE: 1, NTH_VALUE: 1, CUME_DIST: 1,
    PERCENT_RANK: 1, STDDEV: 1, VARIANCE: 1, WM_CONCAT: 1, SYS_GUID: 1, UUID: 1, MD5: 1,
    SHA1: 1, SHA2: 1
  };

  var SQL_UNARY_BEFORE_KW = {
    SELECT: 1, DISTINCT: 1, ALL: 1, FROM: 1, WHERE: 1, AND: 1, OR: 1, NOT: 1, ON: 1,
    HAVING: 1, WHEN: 1, THEN: 1, ELSE: 1, SET: 1, VALUES: 1, IN: 1, BETWEEN: 1, LIKE: 1,
    ILIKE: 1, LIMIT: 1, OFFSET: 1, CASE: 1, RETURN: 1, RETURNING: 1, DEFAULT: 1, AS: 1
  };

  var SQL_SELECT_STOP_KW = {
    FROM: 1, WHERE: 1, GROUP: 1, HAVING: 1, ORDER: 1, LIMIT: 1, OFFSET: 1, FETCH: 1,
    UNION: 1, INTERSECT: 1, EXCEPT: 1, MINUS: 1, INTO: 1, FOR: 1, QUALIFY: 1, WINDOW: 1,
    CONNECT: 1, START: 1
  };

  var SQL_FROM_STOP_KW = {
    WHERE: 1, INNER: 1, LEFT: 1, RIGHT: 1, FULL: 1, CROSS: 1, OUTER: 1, NATURAL: 1,
    JOIN: 1, STRAIGHT_JOIN: 1, APPLY: 1, ON: 1, USING: 1, GROUP: 1, HAVING: 1, ORDER: 1,
    LIMIT: 1, OFFSET: 1, FETCH: 1, UNION: 1, INTERSECT: 1, EXCEPT: 1, MINUS: 1, FOR: 1,
    CONNECT: 1, START: 1, QUALIFY: 1, WINDOW: 1
  };

  var SQL_BY_STOP_KW = {
    HAVING: 1, ORDER: 1, LIMIT: 1, OFFSET: 1, FETCH: 1, UNION: 1, INTERSECT: 1, EXCEPT: 1,
    MINUS: 1, FOR: 1, QUALIFY: 1, WINDOW: 1, NULLS: 1, RETURNING: 1
  };

  var SQL_SET_STOP_KW = {
    WHERE: 1, FROM: 1, RETURNING: 1, OUTPUT: 1, ORDER: 1, LIMIT: 1, WHEN: 1
  };

  var SQL_MAIN_CLAUSE_STARTS = {
    SELECT: 1, WITH: 1, INSERT: 1, UPDATE: 1, DELETE: 1, MERGE: 1
  };

  function sqlWordText(tok) {
    if (!tok || tok.kind !== 'word') return tok ? tok.text : '';
    var up = tok.text.toUpperCase();
    return (SQL_UPPER_KW[up] || SQL_FUNC_KW[up]) ? up : tok.text;
  }

  function tokenizeSql(sql, state) {
    var tokens = [];
    var i = 0;
    var n = sql.length;
    if (state && state.inBlockComment) {
      var contEnd = sql.indexOf('*/', 0);
      if (contEnd === -1) {
        if (n > 0) tokens.push({ kind: 'block-comment', text: sql });
        return tokens;
      }
      tokens.push({ kind: 'block-comment', text: sql.slice(0, contEnd + 2) });
      i = contEnd + 2;
      state.inBlockComment = false;
    }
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
        while (i < n && sql.charAt(i) !== '\n' && sql.charAt(i) !== '\r') i++;
        tokens.push({ kind: 'line-comment', text: sql.slice(cStart, i) });
        continue;
      }
      if (c === '/' && i + 1 < n && sql.charAt(i + 1) === '*') {
        var bcEnd = sql.indexOf('*/', i + 2);
        if (bcEnd === -1) {
          if (state) state.inBlockComment = true;
          tokens.push({ kind: 'block-comment', text: sql.slice(i) });
          break;
        }
        var nextBc = bcEnd + 2;
        tokens.push({ kind: 'block-comment', text: sql.slice(i, nextBc) });
        i = nextBc;
        continue;
      }
      // National string prefix N'...' / n'...'
      if ((c === 'N' || c === 'n') && i + 1 < n && sql.charAt(i + 1) === "'") {
        var nsStart = i;
        i += 2;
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
        tokens.push({ kind: 'str', text: sql.slice(nsStart, i) });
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
            if (q === '"' && i + 1 < n && sql.charAt(i + 1) === '"') {
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          i += 1;
        }
        tokens.push({ kind: 'ident', text: sql.slice(qStart, i) });
        continue;
      }
      // Parameters: ?, $1, :name / :1 (not :: or :=), #{name} / ${name}
      if (c === '?') {
        // Check PostgreSQL jsonb ?& or ?|
        if (i + 1 < n && (sql.charAt(i + 1) === '&' || sql.charAt(i + 1) === '|')) {
          tokens.push({ kind: 'op', text: sql.slice(i, i + 2) });
          i += 2;
          continue;
        }
        tokens.push({ kind: 'param', text: '?' });
        i += 1;
        continue;
      }
      if (c === '$' && i + 1 < n && /[0-9]/.test(sql.charAt(i + 1))) {
        var dpStart = i;
        i += 1;
        while (i < n && /[0-9]/.test(sql.charAt(i))) i++;
        tokens.push({ kind: 'param', text: sql.slice(dpStart, i) });
        continue;
      }
      if ((c === '#' || c === '$') && i + 1 < n && sql.charAt(i + 1) === '{') {
        var mbEnd = sql.indexOf('}', i + 2);
        if (mbEnd !== -1) {
          tokens.push({ kind: 'param', text: sql.slice(i, mbEnd + 1) });
          i = mbEnd + 1;
          continue;
        }
      }
      if (c === ':') {
        var cNext = i + 1 < n ? sql.charAt(i + 1) : '';
        if (cNext === ':' || cNext === '=') {
          tokens.push({ kind: 'op', text: sql.slice(i, i + 2) });
          i += 2;
          continue;
        }
        if (/[A-Za-z_0-9]/.test(cNext)) {
          var npStart = i;
          i += 1;
          if (/[0-9]/.test(cNext)) {
            while (i < n && /[0-9]/.test(sql.charAt(i))) i++;
          } else {
            while (i < n && /[A-Za-z0-9_]/.test(sql.charAt(i))) i++;
          }
          tokens.push({ kind: 'param', text: sql.slice(npStart, i) });
          continue;
        }
      }
      // 3-char operators: ->>, #>>, (+)
      if (i + 2 < n) {
        var tri = sql.slice(i, i + 3);
        if (tri === '->>' || tri === '#>>' || tri === '(+)') {
          tokens.push({ kind: 'op', text: tri });
          i += 3;
          continue;
        }
      }
      // 2-char operators
      if (i + 1 < n) {
        var bi = sql.slice(i, i + 2);
        if (
          bi === '>=' || bi === '<=' || bi === '<>' || bi === '!=' || bi === '||' ||
          bi === '::' || bi === ':=' || bi === '=>' || bi === '->' || bi === '#>' ||
          bi === '@>' || bi === '<@' || bi === '?&' || bi === '?|' || bi === '~*' ||
          bi === '!~' || bi === '&&' || bi === '<<' || bi === '>>'
        ) {
          tokens.push({ kind: 'op', text: bi });
          i += 2;
          continue;
        }
      }
      // 1-char operators
      if (/[=<>+\-*/%|&^~!]/.test(c)) {
        tokens.push({ kind: 'op', text: c });
        i += 1;
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        var wStart = i;
        i += 1;
        while (i < n && /[A-Za-z0-9_$#]/.test(sql.charAt(i))) i++;
        tokens.push({ kind: 'word', text: sql.slice(wStart, i) });
        continue;
      }
      if (/[0-9]/.test(c)) {
        var nStart = i;
        i += 1;
        while (i < n && /[0-9.]/.test(sql.charAt(i))) i++;
        if (i < n && (sql.charAt(i) === 'e' || sql.charAt(i) === 'E')) {
          var expIdx = i + 1;
          if (expIdx < n && (sql.charAt(expIdx) === '+' || sql.charAt(expIdx) === '-')) expIdx += 1;
          if (expIdx < n && /[0-9]/.test(sql.charAt(expIdx))) {
            i = expIdx + 1;
            while (i < n && /[0-9]/.test(sql.charAt(i))) i++;
          }
        }
        tokens.push({ kind: 'num', text: sql.slice(nStart, i) });
        continue;
      }
      tokens.push({ kind: 'punct', text: c });
      i += 1;
    }
    return tokens;
  }

  function isSqlComment(tok) {
    return !!tok && (tok.kind === 'line-comment' || tok.kind === 'block-comment');
  }

  function sqlNextNonCommentIdx(toks, from) {
    var i = from;
    while (i < toks.length && isSqlComment(toks[i])) i++;
    return i < toks.length ? i : -1;
  }

  function sqlIsSubqueryOpen(toks, openIdx) {
    var idx = sqlNextNonCommentIdx(toks, openIdx + 1);
    while (idx !== -1 && toks[idx].text === '(') {
      idx = sqlNextNonCommentIdx(toks, idx + 1);
    }
    if (idx === -1 || toks[idx].kind !== 'word') return false;
    var up = toks[idx].text.toUpperCase();
    return up === 'SELECT' || up === 'WITH';
  }

  function sqlAnalyzeList(toks, startIdx, stopSet) {
    var depth = 0;
    var caseDepth = 0;
    var items = 1;
    var charLen = 0;
    var hasToken = false;
    for (var i = startIdx; i < toks.length; i++) {
      var tk = toks[i];
      if (isSqlComment(tk)) continue;
      if (tk.text === '(') {
        depth += 1;
        hasToken = true;
        charLen += 1;
        continue;
      }
      if (tk.text === ')') {
        if (depth === 0) break;
        depth -= 1;
        charLen += 1;
        continue;
      }
      if (depth === 0) {
        if (tk.text === ';') break;
        if (tk.kind === 'word') {
          var up = tk.text.toUpperCase();
          if (up === 'CASE') caseDepth += 1;
          else if (up === 'END' && caseDepth > 0) caseDepth -= 1;
          else if (caseDepth === 0 && stopSet && stopSet[up]) break;
        }
        if (tk.text === ',' && caseDepth === 0) {
          items += 1;
        }
      }
      hasToken = true;
      charLen += tk.text.length + 1;
    }
    return { items: hasToken ? items : 0, charLen: charLen };
  }

  function sqlAnalyzeParenContent(toks, openIdx) {
    var depth = 1;
    var items = 1;
    var charLen = 0;
    var hasToken = false;
    var tupleCount = 0;
    for (var i = openIdx + 1; i < toks.length; i++) {
      var tk = toks[i];
      if (isSqlComment(tk)) continue;
      if (tk.text === '(') {
        depth += 1;
        hasToken = true;
        charLen += 1;
        continue;
      }
      if (tk.text === ')') {
        depth -= 1;
        if (depth === 0) {
          return { items: hasToken ? items : 0, charLen: charLen, endIdx: i, tupleCount: tupleCount };
        }
        charLen += 1;
        continue;
      }
      if (depth === 1 && tk.text === ',') items += 1;
      hasToken = true;
      charLen += tk.text.length + 1;
    }
    return { items: hasToken ? items : 0, charLen: charLen, endIdx: toks.length - 1, tupleCount: tupleCount };
  }

  function sqlCountValuesTuples(toks, openIdx) {
    var tuples = 0;
    var i = openIdx;
    while (i !== -1 && i < toks.length && toks[i].text === '(') {
      tuples += 1;
      var info = sqlAnalyzeParenContent(toks, i);
      var after = sqlNextNonCommentIdx(toks, info.endIdx + 1);
      if (after !== -1 && toks[after].text === ',') {
        i = sqlNextNonCommentIdx(toks, after + 1);
      } else {
        break;
      }
    }
    return tuples;
  }

  function sqlAnalyzeCase(toks, caseIdx) {
    var depth = 0;
    var caseDepth = 1;
    var whenCount = 0;
    var charLen = 0;
    for (var i = caseIdx + 1; i < toks.length; i++) {
      var tk = toks[i];
      if (isSqlComment(tk)) continue;
      if (tk.text === '(') depth += 1;
      else if (tk.text === ')') {
        if (depth === 0) break;
        depth -= 1;
      } else if (depth === 0 && tk.kind === 'word') {
        var up = tk.text.toUpperCase();
        if (up === 'CASE') caseDepth += 1;
        else if (up === 'END') {
          caseDepth -= 1;
          if (caseDepth === 0) break;
        } else if (up === 'WHEN' && caseDepth === 1) {
          whenCount += 1;
        }
      }
      charLen += tk.text.length + 1;
    }
    return { whenCount: whenCount, charLen: charLen };
  }

  function sqlIsUnaryOp(tok, prevTok) {
    if (!tok || tok.kind !== 'op' || (tok.text !== '-' && tok.text !== '+')) return false;
    if (!prevTok) return true;
    if (prevTok.text === '(' || prevTok.text === ',' || prevTok.text === ';') return true;
    if (prevTok.kind === 'op' && prevTok.text !== '(+)') return true;
    if (prevTok.kind === 'word' && SQL_UNARY_BEFORE_KW[prevTok.text.toUpperCase()]) return true;
    return false;
  }

  function sqlShouldGlueBeforeOpenParen(prevTok, prevPrevTok, clause, afterInsertTable, afterWithName) {
    if (!prevTok) return false;
    if (prevTok.text === '(' || prevTok.text === '.' || prevTok.text === '::') return true;
    if (afterInsertTable || afterWithName) return false;
    if (prevTok.kind === 'word') {
      var pUp = prevTok.text.toUpperCase();
      if (SQL_FUNC_KW[pUp]) return true;
      if (SQL_UPPER_KW[pUp]) return false;
      // Non-keyword identifier immediately before '(' is a function call (unless INSERT INTO tbl / WITH cte)
      if (prevPrevTok && prevPrevTok.kind === 'word' && prevPrevTok.text.toUpperCase() === 'TABLE') return false;
      return true;
    }
    return false;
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
      var prevPrevT = null;
      var mClause = '';
      for (var m = 0; m < toks.length; m++) {
        var tk = toks[m];
        var tTxt = tk.kind === 'line-comment'
          ? '/* ' + tk.text.replace(/^--\s*/, '').replace(/\*\//g, '* /').trim() + ' */'
          : sqlWordText(tk);
        var tUp = tk.kind === 'word' ? tTxt : '';
        if (tUp === 'INSERT') mClause = 'INSERT';
        else if (tUp === 'WITH') mClause = 'WITH';
        else if (tUp === 'VALUES' || tUp === 'SELECT') mClause = tUp;
        var afterInsTbl = mClause === 'INSERT' && prevT && prevT.kind !== 'word' ? false :
          (mClause === 'INSERT' && prevT && prevT.kind === 'word' && !SQL_UPPER_KW[prevT.text.toUpperCase()]);
        var afterWith = mClause === 'WITH' && prevT && prevT.kind === 'word' && !SQL_UPPER_KW[prevT.text.toUpperCase()] &&
          !(prevPrevT && prevPrevT.text === '.');
        if (prevT) {
          var isPrevUnary = sqlIsUnaryOp(prevT, prevPrevT);
          var noSpace =
            isPrevUnary ||
            prevT.text === '(' ||
            prevT.text === '.' ||
            prevT.text === '::' ||
            tk.text === ')' ||
            tk.text === ',' ||
            tk.text === ';' ||
            tk.text === '.' ||
            tk.text === '::' ||
            tk.text === '(+)' ||
            (tk.text === '(' && sqlShouldGlueBeforeOpenParen(prevT, prevPrevT, mClause, afterInsTbl, afterWith)) ||
            (tk.text === '*' && (prevT.text === '(' || prevT.text === '.')) ||
            (prevT.text === '*' && (tk.text === ')' || tk.text === ',' || tk.text === ';'));
          if (!noSpace) minOut += ' ';
        }
        minOut += tTxt;
        prevPrevT = prevT;
        prevT = { kind: tk.kind, text: tTxt };
      }
      return minOut;
    }

    var ind = typeof indentStr === 'string' && indentStr ? indentStr : '  ';
    var out = '';
    var baseIndent = 0;
    var lineIndent = 0;
    var atLineStart = true;
    var pendingNewline = false;
    var pendingIndent = 0;
    var clause = '';
    var breakCommas = false;
    var inBetween = false;
    var afterInsertIntoTable = false;
    var afterWithCteName = false;
    var expectWithNextStmt = false;
    var inValuesMultiTuple = false;
    var sawFirstKeyword = false;
    var parenStack = [];
    var caseStack = [];
    var prev = null;
    var prevPrev = null;

    function emitNewline(level) {
      if (out.length > 0 && out.charAt(out.length - 1) !== '\n') {
        out += '\n';
      }
      lineIndent = Math.max(0, level);
      out += rep(ind, lineIndent);
      atLineStart = true;
      pendingNewline = false;
    }

    function ensureNewline(level) {
      if (!atLineStart) {
        emitNewline(level);
      } else if (out.length > 0 && out.charAt(out.length - 1) === '\n') {
        lineIndent = Math.max(0, level);
        out += rep(ind, lineIndent);
      }
      pendingNewline = false;
    }

    function inFuncParen() {
      for (var p = parenStack.length - 1; p >= 0; p--) {
        if (parenStack[p].kind === 'func') return true;
        if (parenStack[p].kind === 'subquery') return false;
      }
      return false;
    }

    function topParen() {
      return parenStack.length > 0 ? parenStack[parenStack.length - 1] : null;
    }

    function insideNonSubqueryParen() {
      var tp = topParen();
      return !!tp && tp.kind !== 'subquery';
    }

    function emitSpaceIfNeeded(tok, txt) {
      if (atLineStart || !prev) return;
      if (sqlIsUnaryOp(prev, prevPrev)) return;
      if (prev.text === '(' || prev.text === '.' || prev.text === '::') return;
      if (tok.text === ')' || tok.text === ',' || tok.text === ';' || tok.text === '.' || tok.text === '::' || tok.text === '(+)') return;
      if (tok.text === '*' && (prev.text === '(' || prev.text === '.')) return;
      if (prev.text === '*' && (tok.text === ')' || tok.text === ',' || tok.text === ';')) return;
      if (tok.text === '(' && sqlShouldGlueBeforeOpenParen(prev, prevPrev, clause, afterInsertIntoTable, afterWithCteName)) return;
      out += ' ';
    }

    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      var nextIdx = sqlNextNonCommentIdx(toks, i + 1);
      var nextTok = nextIdx !== -1 ? toks[nextIdx] : null;
      var nextUp = nextTok && nextTok.kind === 'word' ? nextTok.text.toUpperCase() : '';
      var up = tok.kind === 'word' ? tok.text.toUpperCase() : '';
      var isFuncCallWord = tok.kind === 'word' && nextTok && nextTok.text === '(' && (SQL_FUNC_KW[up] || !SQL_UPPER_KW[up]);
      var txt = sqlWordText(tok);

      // Flush deferred newline (e.g., after line comment or UNION ALL)
      if (pendingNewline && tok.kind !== 'line-comment') {
        if (tok.text === ';') {
          pendingNewline = false;
        } else {
          emitNewline(pendingIndent);
        }
      }

      // Line comment: never let it comment out following code
      if (tok.kind === 'line-comment') {
        if (!atLineStart && out.length > 0 && out.charAt(out.length - 1) !== '\n') {
          out += ' ';
        }
        out += tok.text;
        atLineStart = false;
        pendingNewline = true;
        pendingIndent = lineIndent;
        continue;
      }

      // Block comment (hints /*+ ... */ stay inline)
      if (tok.kind === 'block-comment') {
        var isHint = tok.text.slice(0, 3) === '/*+';
        if (!atLineStart) emitSpaceIfNeeded(tok, tok.text);
        out += tok.text;
        atLineStart = false;
        if (!sawFirstKeyword && !isHint && nextTok) {
          pendingNewline = true;
          pendingIndent = baseIndent;
        }
        continue;
      }

      // Semicolon: separate multiple statements
      if (tok.text === ';') {
        out += ';';
        atLineStart = false;
        clause = '';
        breakCommas = false;
        inBetween = false;
        afterInsertIntoTable = false;
        afterWithCteName = false;
        expectWithNextStmt = false;
        inValuesMultiTuple = false;
        baseIndent = 0;
        caseStack = [];
        parenStack = [];
        if (nextTok) {
          out += '\n\n';
          lineIndent = 0;
          atLineStart = true;
          sawFirstKeyword = false;
        }
        prevPrev = prev;
        prev = { kind: tok.kind, text: ';' };
        continue;
      }

      // Opening paren
      if (tok.text === '(') {
        var isSubq = sqlIsSubqueryOpen(toks, i);
        var isAfterValues = clause === 'VALUES' && !insideNonSubqueryParen() && prev && (prev.text === ',' || (prev.kind === 'word' && prev.text.toUpperCase() === 'VALUES'));
        var isInsertCols = afterInsertIntoTable && clause === 'INSERT';
        var isFnOpen = !isSubq && !isInsertCols && !afterWithCteName && prev && prev.kind === 'word' && (SQL_FUNC_KW[prev.text.toUpperCase()] || !SQL_UPPER_KW[prev.text.toUpperCase()]);

        if (!atLineStart) {
          var glueParen = !isInsertCols && !afterWithCteName && sqlShouldGlueBeforeOpenParen(prev, prevPrev, clause, afterInsertIntoTable, afterWithCteName);
          if (!glueParen && prev && prev.text !== '(' && prev.text !== '.' && prev.text !== '::') {
            out += ' ';
          }
        }
        out += '(';
        atLineStart = false;

        if (isSubq) {
          var subqOpenIndent = lineIndent;
          parenStack.push({
            kind: 'subquery',
            baseIndent: baseIndent,
            openIndent: subqOpenIndent,
            clause: clause,
            breakCommas: breakCommas,
            inBetween: inBetween,
            expectWithNextStmt: expectWithNextStmt
          });
          baseIndent = subqOpenIndent + 1;
          clause = '';
          breakCommas = false;
          inBetween = false;
          afterInsertIntoTable = false;
          afterWithCteName = false;
          expectWithNextStmt = false;
          emitNewline(baseIndent);
        } else if (isInsertCols) {
          var colInfo = sqlAnalyzeParenContent(toks, i);
          var multiCols = colInfo.items > 5 || colInfo.charLen > 70;
          parenStack.push({
            kind: 'insert-cols',
            multiline: multiCols,
            baseIndent: baseIndent
          });
          afterInsertIntoTable = false;
          if (multiCols) {
            emitNewline(baseIndent + 1);
          }
        } else if (isAfterValues) {
          var valInfo = sqlAnalyzeParenContent(toks, i);
          var multiVals = !inValuesMultiTuple && valInfo.items > 1 && valInfo.charLen > 70;
          parenStack.push({
            kind: 'values-tuple',
            multiline: multiVals,
            baseIndent: lineIndent
          });
          if (multiVals) {
            emitNewline(lineIndent + 1);
          }
        } else if (isFnOpen) {
          parenStack.push({ kind: 'func', multiline: false, baseIndent: lineIndent });
        } else {
          parenStack.push({ kind: 'group', multiline: false, baseIndent: lineIndent });
        }
        prevPrev = prev;
        prev = { kind: tok.kind, text: '(' };
        continue;
      }

      // Closing paren
      if (tok.text === ')') {
        var popped = parenStack.length > 0 ? parenStack.pop() : null;
        if (popped && popped.kind === 'subquery') {
          var closeIndent = popped.openIndent !== undefined ? popped.openIndent : popped.baseIndent;
          baseIndent = popped.baseIndent;
          clause = popped.clause;
          breakCommas = popped.breakCommas;
          inBetween = popped.inBetween;
          expectWithNextStmt = popped.expectWithNextStmt;
          ensureNewline(closeIndent);
          out += ')';
          atLineStart = false;
          if (clause === 'WITH' && nextTok && nextTok.text !== ',' && nextTok.kind === 'word' && SQL_MAIN_CLAUSE_STARTS[nextUp]) {
            expectWithNextStmt = true;
          }
        } else if (popped && popped.multiline) {
          ensureNewline(popped.baseIndent);
          out += ')';
          atLineStart = false;
        } else {
          out += ')';
          atLineStart = false;
        }
        prevPrev = prev;
        prev = { kind: tok.kind, text: ')' };
        continue;
      }

      // Comma
      if (tok.text === ',') {
        out += ',';
        atLineStart = false;
        var curP = topParen();
        if (curP && curP.kind === 'insert-cols' && curP.multiline) {
          emitNewline(curP.baseIndent + 1);
        } else if (curP && curP.kind === 'values-tuple' && curP.multiline) {
          emitNewline(curP.baseIndent + 1);
        } else if (curP && curP.kind !== 'subquery') {
          // Stay inline inside functions / normal groups / compact tuples
        } else if (clause === 'WITH') {
          emitNewline(baseIndent);
        } else if (clause === 'VALUES' && inValuesMultiTuple) {
          emitNewline(baseIndent + 1);
        } else if (breakCommas) {
          var commaInd = clause === 'MERGE_SET' ? baseIndent + 2 : baseIndent + 1;
          emitNewline(commaInd);
        }
        prevPrev = prev;
        prev = { kind: tok.kind, text: ',' };
        continue;
      }

      // Keyword / Clause rules (only when not inside a non-subquery paren, except CASE/WHEN/ELSE/END)
      var prevUp = prev && prev.kind === 'word' ? prev.text.toUpperCase() : '';
      var isNonSubqP = insideNonSubqueryParen();

      if (tok.kind === 'word' && up === 'CASE') {
        var caseInfo = sqlAnalyzeCase(toks, i);
        var caseMultiline = caseInfo.whenCount >= 2 || caseInfo.charLen > 40;
        if (!atLineStart) emitSpaceIfNeeded(tok, txt);
        caseStack.push({ multiline: caseMultiline, baseIndent: lineIndent });
        out += txt;
        atLineStart = false;
        sawFirstKeyword = true;
        prevPrev = prev;
        prev = { kind: tok.kind, text: txt };
        continue;
      }

      if (tok.kind === 'word' && caseStack.length > 0 && (up === 'WHEN' || up === 'ELSE' || up === 'END')) {
        var topCase = caseStack[caseStack.length - 1];
        if (up === 'END') {
          caseStack.pop();
          if (topCase.multiline) {
            ensureNewline(topCase.baseIndent);
          } else if (!atLineStart) {
            emitSpaceIfNeeded(tok, txt);
          }
        } else {
          if (topCase.multiline) {
            ensureNewline(topCase.baseIndent + 1);
          } else if (!atLineStart) {
            emitSpaceIfNeeded(tok, txt);
          }
        }
        out += txt;
        atLineStart = false;
        prevPrev = prev;
        prev = { kind: tok.kind, text: txt };
        continue;
      }

      if (tok.kind === 'word' && !isNonSubqP) {
        if (up === 'WITH' && prevUp !== 'START') {
          if (sawFirstKeyword && !atLineStart) ensureNewline(baseIndent);
          clause = 'WITH';
          breakCommas = false;
          inBetween = false;
          expectWithNextStmt = false;
        } else if (up === 'SELECT') {
          if (sawFirstKeyword && (expectWithNextStmt || (prevUp !== 'INSERT' && prevUp !== 'CREATE' && prevUp !== 'AS' && prevUp !== 'RETURN' && !atLineStart && prevUp !== 'UNION' && prevUp !== 'INTERSECT' && prevUp !== 'EXCEPT' && prevUp !== 'MINUS'))) {
            if (expectWithNextStmt || prevUp === 'INSERT' || prevUp === 'VALUES') {
              ensureNewline(baseIndent);
            } else if (!atLineStart && prev && prev.text !== '(') {
              ensureNewline(baseIndent);
            }
          }
          expectWithNextStmt = false;
          clause = 'SELECT';
          inBetween = false;
          inValuesMultiTuple = false;
          // Skip modifiers (/*+ hint */, DISTINCT, ALL, TOP N / TOP (N)) to inspect select list
          var listStart = i + 1;
          while (listStart < toks.length) {
            if (toks[listStart].kind === 'block-comment') {
              listStart += 1;
              continue;
            }
            if (toks[listStart].kind === 'word') {
              var mUp = toks[listStart].text.toUpperCase();
              if (mUp === 'DISTINCT' || mUp === 'ALL') {
                listStart += 1;
                continue;
              }
              if (mUp === 'TOP') {
                listStart += 1;
                if (listStart < toks.length && toks[listStart].text === '(') {
                  var topInfo = sqlAnalyzeParenContent(toks, listStart);
                  listStart = topInfo.endIdx + 1;
                } else if (listStart < toks.length) {
                  listStart += 1;
                }
                if (listStart < toks.length && toks[listStart].kind === 'word' && toks[listStart].text.toUpperCase() === 'PERCENT') {
                  listStart += 1;
                }
                continue;
              }
            }
            break;
          }
          var selInfo = sqlAnalyzeList(toks, listStart, SQL_SELECT_STOP_KW);
          breakCommas = selInfo.items >= 2 || selInfo.charLen > 60;
          if (!atLineStart && prev && prev.text !== '(') {
            emitSpaceIfNeeded(tok, txt);
          }
          out += txt;
          atLineStart = false;
          sawFirstKeyword = true;
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          // Defer newline after SELECT modifiers if multi-item
          if (breakCommas && listStart === i + 1) {
            pendingNewline = true;
            pendingIndent = baseIndent + 1;
          }
          continue;
        } else if ((up === 'DISTINCT' || up === 'ALL') && clause === 'SELECT' && prevUp === 'SELECT') {
          if (!atLineStart) emitSpaceIfNeeded(tok, txt);
          out += txt;
          atLineStart = false;
          // Check if next token starts select list
          if (breakCommas && nextUp !== 'TOP') {
            pendingNewline = true;
            pendingIndent = baseIndent + 1;
          }
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'TOP' && clause === 'SELECT') {
          if (!atLineStart) emitSpaceIfNeeded(tok, txt);
          out += txt;
          atLineStart = false;
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'FROM' && prevUp !== 'DELETE' && !inFuncParen()) {
          if (clause !== 'DELETE') {
            ensureNewline(baseIndent);
            clause = 'FROM';
            inBetween = false;
            var fromInfo = sqlAnalyzeList(toks, i + 1, SQL_FROM_STOP_KW);
            breakCommas = fromInfo.items >= 2;
            if (breakCommas) {
              out += txt;
              atLineStart = false;
              sawFirstKeyword = true;
              pendingNewline = true;
              pendingIndent = baseIndent + 1;
              prevPrev = prev;
              prev = { kind: tok.kind, text: txt };
              continue;
            }
          }
        } else if (up === 'INSERT') {
          if (expectWithNextStmt) ensureNewline(baseIndent);
          expectWithNextStmt = false;
          clause = 'INSERT';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'UPDATE') {
          if (expectWithNextStmt) {
            ensureNewline(baseIndent);
            clause = 'UPDATE';
          } else if (clause === 'MERGE') {
            ensureNewline(baseIndent + 1);
            clause = 'MERGE_UPDATE';
          } else if (prevUp === 'FOR') {
            // FOR UPDATE stays inline
          } else if (prevUp === 'DO') {
            // ON CONFLICT ... DO UPDATE stays inline
          } else {
            clause = 'UPDATE';
          }
          expectWithNextStmt = false;
          breakCommas = false;
          inBetween = false;
        } else if (up === 'DELETE') {
          if (expectWithNextStmt) {
            ensureNewline(baseIndent);
            clause = 'DELETE';
          } else if (clause === 'MERGE') {
            ensureNewline(baseIndent + 1);
          } else {
            clause = 'DELETE';
          }
          expectWithNextStmt = false;
          breakCommas = false;
          inBetween = false;
        } else if (up === 'MERGE') {
          if (expectWithNextStmt) ensureNewline(baseIndent);
          expectWithNextStmt = false;
          clause = 'MERGE';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'SET' && (clause === 'UPDATE' || clause === 'MERGE_UPDATE' || clause === 'MERGE' || prevUp === 'UPDATE')) {
          var isMergeSet = clause === 'MERGE_UPDATE' || clause === 'MERGE';
          if (isMergeSet) {
            ensureNewline(baseIndent + 1);
            clause = 'MERGE_SET';
          } else {
            ensureNewline(baseIndent);
            clause = 'SET';
          }
          inBetween = false;
          var setInfo = sqlAnalyzeList(toks, i + 1, SQL_SET_STOP_KW);
          var multiSet = setInfo.items >= 2 || setInfo.charLen > 50;
          breakCommas = multiSet;
          out += txt;
          atLineStart = false;
          sawFirstKeyword = true;
          if (multiSet) {
            pendingNewline = true;
            pendingIndent = isMergeSet ? baseIndent + 2 : baseIndent + 1;
          }
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'VALUES') {
          ensureNewline(baseIndent);
          clause = 'VALUES';
          breakCommas = false;
          inBetween = false;
          var tupleCount = nextTok && nextTok.text === '(' ? sqlCountValuesTuples(toks, nextIdx) : 0;
          inValuesMultiTuple = tupleCount >= 2;
          out += txt;
          atLineStart = false;
          sawFirstKeyword = true;
          if (inValuesMultiTuple) {
            pendingNewline = true;
            pendingIndent = baseIndent + 1;
          }
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'USING') {
          ensureNewline(baseIndent);
          clause = 'USING';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'WHEN' && caseStack.length === 0) {
          ensureNewline(baseIndent);
          inBetween = false;
        } else if (up === 'THEN' && caseStack.length === 0 && (nextUp === 'UPDATE' || nextUp === 'INSERT' || nextUp === 'DELETE')) {
          if (!atLineStart) emitSpaceIfNeeded(tok, txt);
          out += txt;
          atLineStart = false;
          pendingNewline = true;
          pendingIndent = baseIndent + 1;
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'INSERT' && clause === 'MERGE') {
          ensureNewline(baseIndent + 1);
        } else if ((up === 'INNER' || up === 'FULL' || up === 'CROSS' || up === 'NATURAL' || up === 'STRAIGHT_JOIN') && !isFuncCallWord) {
          ensureNewline(baseIndent);
          clause = 'JOIN';
          breakCommas = false;
          inBetween = false;
        } else if ((up === 'LEFT' || up === 'RIGHT') && !isFuncCallWord) {
          ensureNewline(baseIndent);
          clause = 'JOIN';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'OUTER' && prevUp !== 'LEFT' && prevUp !== 'RIGHT' && prevUp !== 'FULL' && nextUp === 'APPLY') {
          ensureNewline(baseIndent);
          clause = 'JOIN';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'JOIN' && prevUp !== 'INNER' && prevUp !== 'LEFT' && prevUp !== 'RIGHT' && prevUp !== 'FULL' && prevUp !== 'CROSS' && prevUp !== 'OUTER' && prevUp !== 'NATURAL') {
          ensureNewline(baseIndent);
          clause = 'JOIN';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'ON' && prevUp !== 'DUPLICATE') {
          ensureNewline(baseIndent + 1);
          clause = 'ON';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'WHERE') {
          ensureNewline(baseIndent);
          clause = 'WHERE';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'HAVING') {
          ensureNewline(baseIndent);
          clause = 'HAVING';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'BETWEEN') {
          inBetween = true;
        } else if (up === 'AND' || up === 'OR') {
          if (up === 'AND' && inBetween) {
            inBetween = false;
          } else if (caseStack.length === 0 && (clause === 'WHERE' || clause === 'ON' || clause === 'HAVING' || clause === 'MERGE')) {
            ensureNewline(baseIndent + 1);
          }
        } else if ((up === 'GROUP' || up === 'ORDER') && nextUp === 'BY') {
          ensureNewline(baseIndent);
          clause = up === 'GROUP' ? 'GROUP_BY' : 'ORDER_BY';
          inBetween = false;
          var byStart = nextIdx + 1;
          var byInfo = sqlAnalyzeList(toks, byStart, SQL_BY_STOP_KW);
          breakCommas = byInfo.items >= 3 || byInfo.charLen > 60;
        } else if (up === 'BY' && (clause === 'GROUP_BY' || clause === 'ORDER_BY')) {
          if (!atLineStart) emitSpaceIfNeeded(tok, txt);
          out += txt;
          atLineStart = false;
          if (breakCommas) {
            pendingNewline = true;
            pendingIndent = baseIndent + 1;
          }
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'UNION' || up === 'INTERSECT' || up === 'EXCEPT' || up === 'MINUS') {
          ensureNewline(baseIndent);
          clause = 'UNION';
          breakCommas = false;
          inBetween = false;
          out += txt;
          atLineStart = false;
          if (nextUp !== 'ALL' && nextUp !== 'DISTINCT') {
            pendingNewline = true;
            pendingIndent = baseIndent;
          }
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if ((up === 'ALL' || up === 'DISTINCT') && clause === 'UNION') {
          if (!atLineStart) emitSpaceIfNeeded(tok, txt);
          out += txt;
          atLineStart = false;
          pendingNewline = true;
          pendingIndent = baseIndent;
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        } else if (up === 'LIMIT' || up === 'OFFSET' || up === 'RETURNING' || up === 'QUALIFY' || up === 'WINDOW') {
          ensureNewline(baseIndent);
          clause = up;
          breakCommas = false;
          inBetween = false;
        } else if (up === 'FETCH' && (nextUp === 'FIRST' || nextUp === 'NEXT')) {
          ensureNewline(baseIndent);
          clause = 'FETCH';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'FOR' && (nextUp === 'UPDATE' || nextUp === 'SHARE' || nextUp === 'NO')) {
          ensureNewline(baseIndent);
          clause = 'FOR';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'CONNECT' && nextUp === 'BY') {
          ensureNewline(baseIndent);
          clause = 'CONNECT';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'START' && nextUp === 'WITH') {
          ensureNewline(baseIndent);
          clause = 'START';
          breakCommas = false;
          inBetween = false;
        } else if (up === 'AS' && clause === 'WITH') {
          afterWithCteName = false;
        } else if (up === 'INTO' && clause === 'INSERT') {
          afterInsertIntoTable = false;
        } else if (clause === 'INSERT' && prevUp === 'INTO' && !SQL_UPPER_KW[up]) {
          afterInsertIntoTable = true;
        } else if (clause === 'WITH' && (prevUp === 'WITH' || prevUp === 'RECURSIVE' || (prev && prev.text === ',')) && !SQL_UPPER_KW[up]) {
          afterWithCteName = true;
        } else if (clause === 'SELECT' && breakCommas && prevUp === 'TOP') {
          if (!atLineStart) emitSpaceIfNeeded(tok, txt);
          out += txt;
          atLineStart = false;
          if (nextUp !== 'PERCENT') {
            pendingNewline = true;
            pendingIndent = baseIndent + 1;
          }
          prevPrev = prev;
          prev = { kind: tok.kind, text: txt };
          continue;
        }
      }

      // If previous token was a word after INTO in INSERT (e.g. schema.table), keep table flag until '(' or keyword
      if (clause === 'INSERT' && tok.kind === 'word' && !SQL_UPPER_KW[up] && prev && prev.text === '.') {
        afterInsertIntoTable = true;
      }

      if (breakCommas && clause === 'SELECT' && prevUp === 'TOP' && tok.kind === 'num') {
        if (!atLineStart) emitSpaceIfNeeded(tok, txt);
        out += txt;
        atLineStart = false;
        if (nextUp !== 'PERCENT') {
          pendingNewline = true;
          pendingIndent = baseIndent + 1;
        }
        prevPrev = prev;
        prev = { kind: tok.kind, text: txt };
        continue;
      }

      if (!atLineStart) {
        emitSpaceIfNeeded(tok, txt);
      }
      out += txt;
      atLineStart = false;
      if (tok.kind === 'word') sawFirstKeyword = true;
      prevPrev = prev;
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
      if (toks[i].kind === 'param' && toks[i].text === '?') {
        hasQMarks = true;
        qCursor += 1;
        var param = byIndex[qCursor] || params[qCursor - 1];
        if (param) toks[i].text = formatSqlParamLiteral(param);
      }
    }

    if (!hasQMarks) {
      var hasDollar = false;
      for (var j = 0; j < toks.length; j++) {
        if (toks[j].kind === 'param' && /^\$\d+$/.test(toks[j].text)) {
          hasDollar = true;
          var pIdx = parseInt(toks[j].text.slice(1), 10);
          var dParam = byIndex[pIdx] || params[pIdx - 1];
          if (dParam) toks[j].text = formatSqlParamLiteral(dParam);
        }
      }
      if (!hasDollar) {
        for (var k = 0; k < toks.length; k++) {
          if (toks[k].kind === 'param' && /^:\d+$/.test(toks[k].text)) {
            var cIdx = parseInt(toks[k].text.slice(1), 10);
            var cParam = byIndex[cIdx] || params[cIdx - 1];
            if (cParam) toks[k].text = formatSqlParamLiteral(cParam);
          }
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

    var isFixed = delim === 'fixed';
    var colCount = (csvObj.headers && csvObj.headers.length) || (allRows[0].cells ? allRows[0].cells.length : 0);
    if (isFixed) {
      if (minify) {
        return csvToDelimited(csvObj, ';');
      }
      var fWidths = csvObj.fixedWidths || [];
      var autoWidths = new Array(colCount);
      for (var fc = 0; fc < colCount; fc++) autoWidths[fc] = fWidths[fc] || 0;
      for (var fr = 0; fr < allRows.length; fr++) {
        var rCells = allRows[fr].cells || [];
        for (var fc2 = 0; fc2 < rCells.length; fc2++) {
          var vLen = String(rCells[fc2].value || '').length;
          if (vLen > autoWidths[fc2]) autoWidths[fc2] = vLen;
        }
      }
      return allRows.map(function (r) {
        var rcs = r.cells || [];
        var line = '';
        for (var idx = 0; idx < colCount; idx++) {
          var val = rcs[idx] ? String(rcs[idx].value || '') : '';
          if (idx === colCount - 1) line += val;
          else line += val + rep(' ', Math.max(1, autoWidths[idx] - val.length));
        }
        return line;
      }).join('\n');
    }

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

  function csvGetAllRows(csvObj) {
    var out = [];
    if (!csvObj) return out;
    if (csvObj.headerRow) out.push(csvObj.headerRow);
    var rows = csvObj.rows || [];
    for (var i = 0; i < rows.length; i++) out.push(rows[i]);
    return out;
  }

  function csvToDelimited(csvObj, targetDelim) {
    if (!csvObj) return '';
    var d = targetDelim !== undefined ? targetDelim : ';';
    var allRows = csvGetAllRows(csvObj);
    if (allRows.length === 0) return '';
    return allRows
      .map(function (row) {
        return (row.cells || [])
          .map(function (c) { return MMF.csvEscape(c.value, d); })
          .join(d);
      })
      .join('\n');
  }

  function csvFormatSqlValue(val, delim) {
    var s = val === null || val === undefined ? '' : String(val).trim();
    if (!s || /^null$/i.test(s)) return 'NULL';
    if (/^(?:true|false)$/i.test(s)) return s.toUpperCase();
    var numStr = s;
    if (delim !== ',') {
      if (/^-?\d{1,3}(?:\.\d{3})*,\d+$/.test(s)) numStr = s.replace(/\./g, '').replace(',', '.');
      else if (/^-?\d+,\d+$/.test(s)) numStr = s.replace(',', '.');
    }
    if (/^-?\d+(?:\.\d+)?$/.test(numStr)) return numStr;
    return "'" + s.replace(/'/g, "''") + "'";
  }

  function csvToSqlInsert(csvObj, tableName) {
    if (!csvObj || !csvObj.rows || csvObj.rows.length === 0) return '';
    var tbl = String(tableName || 'tabla').trim() || 'tabla';
    var headers = csvObj.headers || [];
    var delim = csvObj.delimiter || ',';
    var colNames = headers.map(function (h, idx) {
      var clean = String(h || ('col_' + (idx + 1))).trim().replace(/[^A-Za-z0-9_]/g, '_');
      return clean || ('col_' + (idx + 1));
    });
    var valueLines = csvObj.rows.map(function (row) {
      var cells = row.cells || [];
      var vals = [];
      for (var c = 0; c < colNames.length; c++) {
        vals.push(csvFormatSqlValue(cells[c] ? cells[c].value : '', delim));
      }
      return '  (' + vals.join(', ') + ')';
    });
    return 'INSERT INTO ' + tbl + ' (' + colNames.join(', ') + ')\nVALUES\n' + valueLines.join(',\n') + ';';
  }

  function csvToMarkdown(csvObj) {
    if (!csvObj) return '';
    var headers = csvObj.headers || [];
    var rows = csvObj.rows || [];
    if (headers.length === 0 && rows.length === 0) return '';
    function escMd(v) {
      return String(v === null || v === undefined ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    }
    var colCount = headers.length;
    var hdrLine = '| ' + headers.map(escMd).join(' | ') + ' |';
    var sepLine = '| ' + headers.map(function () { return '---'; }).join(' | ') + ' |';
    var bodyLines = rows.map(function (row) {
      var cells = row.cells || [];
      var arr = [];
      for (var c = 0; c < colCount; c++) {
        arr.push(escMd(cells[c] ? cells[c].value : ''));
      }
      return '| ' + arr.join(' | ') + ' |';
    });
    return [hdrLine, sepLine].concat(bodyLines).join('\n');
  }

  function csvParseScalar(val, delim) {
    var s = val === null || val === undefined ? '' : String(val).trim();
    if (!s) return null;
    if (/^true$/i.test(s)) return true;
    if (/^false$/i.test(s)) return false;
    var numStr = s;
    if (delim !== ',') {
      if (/^-?\d{1,3}(?:\.\d{3})*,\d+$/.test(s)) numStr = s.replace(/\./g, '').replace(',', '.');
      else if (/^-?\d+,\d+$/.test(s)) numStr = s.replace(',', '.');
    }
    if (/^-?\d+(?:\.\d+)?$/.test(numStr) && !/^0\d+$/.test(numStr)) {
      var n = parseFloat(numStr);
      if (isFinite(n)) return n;
    }
    return s;
  }

  function csvToJson(csvObj, indentStr) {
    if (!csvObj) return '[]';
    var headers = csvObj.headers || [];
    var rows = csvObj.rows || [];
    var delim = csvObj.delimiter || ',';
    var arr = rows.map(function (row) {
      var obj = {};
      var cells = row.cells || [];
      for (var c = 0; c < headers.length; c++) {
        var key = headers[c] || ('col_' + (c + 1));
        obj[key] = csvParseScalar(cells[c] ? cells[c].value : '', delim);
      }
      return obj;
    });
    return JSON.stringify(arr, null, typeof indentStr === 'string' && indentStr ? indentStr : '  ');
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

  function formatSegment(seg, indentStr, minify, expandEmbedded, expandBase64, sortKeys, preserveCsvRaw) {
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
      return formatCsvTable(seg, minify || !!preserveCsvRaw);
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
    SQL_UPPER_KW: SQL_UPPER_KW,
    SQL_FUNC_KW: SQL_FUNC_KW,
    tokenizeSql: tokenizeSql,
    csvToDelimited: csvToDelimited,
    csvToSqlInsert: csvToSqlInsert,
    csvToMarkdown: csvToMarkdown,
    csvToJson: csvToJson,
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
      var preserveCsvRaw = !!opts.preserveCsvRaw;
      var outStr = '';
      var prevSeg = null;
      for (var i = 0; i < traceAst.segments.length; i++) {
        var curSeg = traceAst.segments[i];
        var s = formatSegment(curSeg, indentStr, minify, expandEmbedded, expandBase64, sortKeys, preserveCsvRaw);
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

    anonymizeText: function (text, extraFields) {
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
      // Custom sensitive fields configured by the user
      var customList = [];
      if (Array.isArray(extraFields)) {
        customList = extraFields;
      } else if (typeof extraFields === 'string' && extraFields.trim()) {
        customList = extraFields.split(/[,;\s]+/);
      }
      var cleanCustom = [];
      for (var cf = 0; cf < customList.length; cf++) {
        var name = String(customList[cf] || '').trim().replace(/^@/, '');
        if (name) cleanCustom.push(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      }
      if (cleanCustom.length > 0) {
        var alt = cleanCustom.join('|');
        var cJsonStr = new RegExp('("(?:[^"]*\\b)?(?:' + alt + ')(?:\\b[^"]*)?"\\s*:\\s*)"(?:\\\\.|[^"\\\\])*"', 'gi');
        var cJsonNum = new RegExp('("(?:[^"]*\\b)?(?:' + alt + ')(?:\\b[^"]*)?"\\s*:\\s*)(?:-?\\d+(?:\\.\\d+)?)(\\s*[,}\\]\\r\\n])', 'gi');
        var cXmlAttr = new RegExp('\\b([A-Za-z0-9_:-]*(?:' + alt + ')[A-Za-z0-9_:-]*)\\s*=\\s*"[^"]*"', 'gi');
        var cXmlTag = new RegExp('<([A-Za-z0-9_:-]*(?:' + alt + ')[A-Za-z0-9_:-]*)(\\b[^>]*)>([^<]+)<\\/\\1>', 'gi');
        var cKv = new RegExp('\\b([A-Za-z0-9_.:-]*(?:' + alt + ')[A-Za-z0-9_.:-]*)\\s*=\\s*(?!"\\*\\*\\*"|\\*\\*\\*)([^\\s,;|\\r\\n<]+)', 'gi');
        out = out.replace(cJsonStr, '$1"***"');
        out = out.replace(cJsonNum, '$1"***"$2');
        out = out.replace(cXmlAttr, '$1="***"');
        out = out.replace(cXmlTag, '<$1$2>***</$1>');
        out = out.replace(cKv, '$1=***');
      }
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

  (function attachCharFixer(transforms) {
    var WIN1252_EXTRA = {
      0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85,
      0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A,
      0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
      0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
      0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C,
      0x017E: 0x9E, 0x0178: 0x9F
    };

    function decodeMojibakeChunk(chunk) {
      if (!chunk) return chunk;
      var bytes = [];
      for (var i = 0; i < chunk.length; i++) {
        var cp = chunk.charCodeAt(i);
        if (cp <= 0xFF) {
          bytes.push(cp);
        } else if (WIN1252_EXTRA[cp] !== undefined) {
          bytes.push(WIN1252_EXTRA[cp]);
        } else {
          return chunk;
        }
      }
      var decoded = chunk;
      try {
        if (typeof TextDecoder === 'function') {
          decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
        } else {
          var pct = '';
          for (var b = 0; b < bytes.length; b++) {
            pct += '%' + (bytes[b] < 16 ? '0' : '') + bytes[b].toString(16);
          }
          decoded = decodeURIComponent(pct);
        }
      } catch (e) {
        return chunk;
      }
      return decoded && decoded.indexOf('\uFFFD') === -1 && decoded.length < chunk.length ? decoded : chunk;
    }

    var CHAR_RULES = [
      {
        id: 'mojibake',
        label: 'Codificación UTF-8/Latin-1 (mojibake)',
        actionLabel: 'Reparar acentos y símbolos',
        defaultChecked: true,
        regexSrc: '(?:\\u00C3[\\u0080-\\u00BF\\u0152-\\u0178\\u2018-\\u2022\\u20AC]|\\u00C2[\\u00A0-\\u00BF]|\\u00E2\\u20AC[\\u0080-\\u009F\\u00A2\\u00A6\\u2018-\\u2022\\u20AC\\u0152-\\u0178])+',
        countMatches: function (str) {
          var re = new RegExp(this.regexSrc, 'g');
          var count = 0;
          var firstIndex = -1;
          var m;
          while ((m = re.exec(str)) !== null) {
            if (decodeMojibakeChunk(m[0]) !== m[0]) {
              if (firstIndex === -1) firstIndex = m.index;
              count += 1;
            }
          }
          return { count: count, firstIndex: firstIndex };
        },
        fix: function (str) {
          var re = new RegExp(this.regexSrc, 'g');
          var count = 0;
          var out = str.replace(re, function (m) {
            var rep = decodeMojibakeChunk(m);
            if (rep !== m) {
              count += 1;
              return rep;
            }
            return m;
          });
          return { text: out, count: count };
        }
      },
      {
        id: 'invisible',
        label: 'Caracteres invisibles / BOM',
        actionLabel: 'Eliminar',
        defaultChecked: true,
        regexSrc: '[\\uFEFF\\u200B-\\u200D\\u2060\\u00AD]',
        replaceWith: ''
      },
      {
        id: 'control',
        label: 'Caracteres de control no imprimibles',
        actionLabel: 'Eliminar',
        defaultChecked: true,
        regexSrc: '[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
        replaceWith: ''
      },
      {
        id: 'nbsp',
        label: 'Espacios no estándar (NBSP / Unicode)',
        actionLabel: 'Convertir a espacio normal',
        defaultChecked: true,
        regexSrc: '[\\u00A0\\u2000-\\u200A\\u202F\\u205F\\u3000]',
        replaceWith: ' '
      },
      {
        id: 'smartQuotes',
        label: 'Comillas tipográficas (“ ” ‘ ’)',
        actionLabel: 'Convertir a " y \'',
        defaultChecked: true,
        regexSrc: '[\\u201C\\u201D\\u2018\\u2019]',
        replacer: function (ch) {
          return ch === '\u201C' || ch === '\u201D' ? '"' : "'";
        }
      },
      {
        id: 'smartDashes',
        label: 'Guiones tipográficos (– — −)',
        actionLabel: 'Convertir a -',
        defaultChecked: true,
        regexSrc: '[\\u2212\\u2013\\u2014]',
        replaceWith: '-'
      },
      {
        id: 'replacement',
        label: 'Carácter de reemplazo (\\uFFFD)',
        actionLabel: 'Eliminar (revisar origen)',
        defaultChecked: false,
        regexSrc: '\\uFFFD',
        replaceWith: ''
      }
    ];

    function genericCountRule(rule, str) {
      var re = new RegExp(rule.regexSrc, 'g');
      var count = 0;
      var firstIndex = -1;
      var m;
      while ((m = re.exec(str)) !== null) {
        if (firstIndex === -1) firstIndex = m.index;
        count += 1;
      }
      return { count: count, firstIndex: firstIndex };
    }

    function genericFixRule(rule, str) {
      var re = new RegExp(rule.regexSrc, 'g');
      var count = 0;
      var out = str.replace(re, function (m) {
        count += 1;
        return typeof rule.replacer === 'function' ? rule.replacer(m) : rule.replaceWith;
      });
      return { text: out, count: count };
    }

    transforms.analyzeSuspiciousChars = function (rawStr) {
      var s = typeof rawStr === 'string' ? rawStr : String(rawStr || '');
      if (!s) return { hasIssues: false, totalCount: 0, fixableCount: 0, items: [] };
      var items = [];
      var totalCount = 0;
      var fixableCount = 0;

      for (var i = 0; i < CHAR_RULES.length; i++) {
        var r = CHAR_RULES[i];
        var res = typeof r.countMatches === 'function' ? r.countMatches(s) : genericCountRule(r, s);
        if (res.count > 0) {
          var lc = res.firstIndex >= 0 ? MMF.lineColFromOffset(s, res.firstIndex) : { line: 1, col: 1 };
          items.push({
            id: r.id,
            label: r.label,
            actionLabel: r.actionLabel,
            count: res.count,
            defaultChecked: !!r.defaultChecked,
            firstLine: lc.line,
            firstCol: lc.col
          });
          totalCount += res.count;
          if (r.defaultChecked) fixableCount += res.count;
        }
      }

      return {
        hasIssues: items.length > 0,
        totalCount: totalCount,
        fixableCount: fixableCount,
        items: items
      };
    };

    transforms.fixSuspiciousChars = function (rawStr, enabledIds) {
      var s = typeof rawStr === 'string' ? rawStr : String(rawStr || '');
      if (!s) return { text: s, changed: false, totalFixed: 0, applied: [] };

      var enabledMap = {};
      if (Array.isArray(enabledIds)) {
        for (var e = 0; e < enabledIds.length; e++) enabledMap[enabledIds[e]] = true;
      } else {
        for (var d = 0; d < CHAR_RULES.length; d++) {
          if (CHAR_RULES[d].defaultChecked) enabledMap[CHAR_RULES[d].id] = true;
        }
      }

      var cur = s;
      var totalFixed = 0;
      var applied = [];
      for (var i = 0; i < CHAR_RULES.length; i++) {
        var r = CHAR_RULES[i];
        if (!enabledMap[r.id]) continue;
        var step = typeof r.fix === 'function' ? r.fix(cur) : genericFixRule(r, cur);
        if (step.count > 0) {
          cur = step.text;
          totalFixed += step.count;
          applied.push({ id: r.id, label: r.label, count: step.count });
        }
      }

      return {
        text: cur,
        changed: cur !== s,
        totalFixed: totalFixed,
        applied: applied
      };
    };
  })(MMF.transforms);
})(window);
