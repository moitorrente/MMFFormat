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
    return emb.decodedText || null;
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

      if (node.type === 'json-block' || node.type === 'xml-block' || node.type === 'http-block' || node.type === 'log-line' || node.type === 'kv-block') {
        return formatSegment(node, indentStr, minify, expandEmbedded, expandBase64, sortKeys);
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

    formatEmbedded: formatEmbeddedBlock
  };
})(window);
