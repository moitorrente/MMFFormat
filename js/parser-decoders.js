(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  function decodeUtf8FromBase64(b64) {
    try {
      var normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
      var pad = normalized.length % 4;
      if (pad === 2) normalized += '==';
      else if (pad === 3) normalized += '=';
      else if (pad === 1) return null;

      var binary = global.atob(normalized);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      var out = '';
      for (var j = 0; j < bytes.length; j++) {
        out += String.fromCharCode(bytes[j]);
      }
      return out;
    } catch (e) {
      return null;
    }
  }

  function isReadableUtf8Text(str) {
    if (!str || str.length === 0) return false;
    var printable = 0;
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code === 0 || code === 0xfffd) return false;
      if (
        code === 9 ||
        code === 10 ||
        code === 13 ||
        (code >= 32 && code <= 126) ||
        (code >= 160 && code <= 0x10ffff)
      ) {
        printable += 1;
      }
    }
    return printable / str.length >= 0.85;
  }

  function stripLeadingJsonComments(str) {
    var s = str.trim();
    while (s) {
      if (s.slice(0, 2) === '//') {
        var nl = s.indexOf('\n');
        s = nl === -1 ? '' : s.slice(nl + 1).trim();
      } else if (s.slice(0, 2) === '/*') {
        var end = s.indexOf('*/', 2);
        s = end === -1 ? '' : s.slice(end + 2).trim();
      } else {
        break;
      }
    }
    return s;
  }

  function looksLikeJsonStart(trimmed) {
    if (!trimmed) return false;
    var first = trimmed.charAt(0);
    if (first !== '{' && first !== '[') return false;
    if (first === '[') {
      // Avoid log tags like [INFO], [ERROR], [2026-12-15], [31/Feb/2026:25:61:00 +9999], [http-nio-...]
      var after = stripLeadingJsonComments(trimmed.slice(1));
      if (!after) return false;
      if (/^\d{1,4}[\/\-:]\w/.test(after)) return false;
      var c = after.charAt(0);
      if (c === ']' || c === '{' || c === '[' || c === '"' || c === "'" || c === '-' || (c >= '0' && c <= '9')) {
        return true;
      }
      if (/^(true|false|null)\b/.test(after)) return true;
      return false;
    }
    // For '{', avoid simple placeholders like {0} or {userId}
    var afterObj = stripLeadingJsonComments(trimmed.slice(1));
    if (!afterObj) return false;
    if (afterObj.charAt(0) === '}') return true;
    return /^["']/.test(afterObj) || /^[A-Za-z_$.-]+\s*:/.test(afterObj);
  }

  function looksLikeXmlStart(trimmed) {
    if (!trimmed) return false;
    if (trimmed.charAt(0) !== '<') return false;
    if (/^<\?xml\b/i.test(trimmed)) return true;
    if (/^<!DOCTYPE\b/i.test(trimmed) && trimmed.indexOf('>') !== -1) return true;
    if (/^<!--/.test(trimmed) && trimmed.indexOf('-->') !== -1) return true;
    // Match <Tag ...>...</Tag> or <Tag .../> or <Tag><Child> (including Unicode XML 1.0 tag names)
    var m = /^<([A-Za-z_:\u00C0-\u02FF\u0370-\u1FFF\u2C00-\uD7FF][A-Za-z0-9_.:-\u00B7-\u02FF\u0370-\u1FFF\u2C00-\uD7FF]*)([\s>\/])/.exec(trimmed);
    if (!m) return false;
    var tag = m[1];
    // Require either closing tag, self-closing '/>', attributes with '=', or child '<'
    if (trimmed.indexOf('</' + tag) !== -1) return true;
    if (/^<[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s+[^>]*?)?\/>/.test(trimmed)) return true;
    if (/^<[A-Za-z_:][A-Za-z0-9_.:-]*\s+[A-Za-z_:][A-Za-z0-9_.:-]*\s*=/.test(trimmed)) return true;
    // Also allow truncated XML if it has at least two tags
    var gt = trimmed.indexOf('>');
    if (gt !== -1 && trimmed.indexOf('<', gt + 1) !== -1) return true;
    return false;
  }

  function tryParseJsonCandidate(str) {
    var trimmed = str.trim();
    if (!looksLikeJsonStart(trimmed)) return null;
    var res = MMF.parseJson(trimmed, 0, trimmed, false);
    if (!res || !res.ast) return null;
    if (res.ast.type !== 'json-object' && res.ast.type !== 'json-array') return null;
    // Reject if it had severe unparsed junk or failed to consume most of a single-line non-JSON string
    var consumedRatio = res.endOffset / Math.max(1, trimmed.length);
    if (consumedRatio < 0.7 && !res.ast.repaired) return null;
    return res;
  }

  function tryParseXmlCandidate(str) {
    var trimmed = str.trim();
    if (!looksLikeXmlStart(trimmed)) return null;
    var res = MMF.parseXml(trimmed, 0, trimmed);
    if (!res || !res.rootNodes || res.rootNodes.length === 0) return null;
    var hasElement = false;
    for (var i = 0; i < res.rootNodes.length; i++) {
      if (res.rootNodes[i].type === 'xml-element') {
        hasElement = true;
        break;
      }
    }
    if (!hasElement) return null;
    return res;
  }

  function tryParseQueryString(str) {
    var trimmed = (str || '').trim();
    if (!trimmed || trimmed.length < 3 || /\s/.test(trimmed)) return null;

    var qsPart = trimmed;
    var baseUrl = null;
    var qIdx = trimmed.indexOf('?');
    if (/^https?:\/\//i.test(trimmed)) {
      if (qIdx === -1) return null;
      baseUrl = trimmed.slice(0, qIdx);
      qsPart = trimmed.slice(qIdx + 1);
    } else if (trimmed.charAt(0) === '?') {
      qsPart = trimmed.slice(1);
    }

    if (!qsPart || qsPart.indexOf('=') === -1) return null;
    var parts = qsPart.split('&');
    if (!baseUrl && parts.length < 2) return null;

    var pairs = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      var eq = p.indexOf('=');
      if (eq <= 0) return null;
      var rawKey = p.slice(0, eq);
      var rawVal = p.slice(eq + 1);
      if (!/^[A-Za-z0-9_.%~+-]+$/.test(rawKey)) return null;
      var decodedKey = safeDecodeUriComp(rawKey.replace(/\+/g, ' '));
      var decodedVal = safeDecodeUriComp(rawVal.replace(/\+/g, ' '));
      pairs.push({
        id: MMF.uid('qsp'),
        type: 'query-param',
        key: decodedKey,
        rawKey: rawKey,
        value: decodedVal,
        rawValue: rawVal
      });
    }
    if (pairs.length === 0) return null;
    return {
      baseUrl: baseUrl,
      pairs: pairs
    };
  }

  function safeDecodeUriComp(s) {
    try {
      return decodeURIComponent(s);
    } catch (e) {
      return s;
    }
  }

  var BASE64_BIN_MAGIC = [
    { prefix: 'JVBERi0', decodedKind: 'pdf', mime: 'application/pdf', ext: 'pdf', label: 'PDF' },
    { prefix: 'iVBORw0KGgo', decodedKind: 'image', mime: 'image/png', ext: 'png', label: 'PNG' },
    { prefix: '/9j/', decodedKind: 'image', mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
    { prefix: 'R0lGOD', decodedKind: 'image', mime: 'image/gif', ext: 'gif', label: 'GIF' },
    { prefix: 'UklGR', decodedKind: 'image', mime: 'image/webp', ext: 'webp', label: 'WEBP' },
    { prefix: 'UEsDB', decodedKind: 'zip', mime: 'application/zip', ext: 'zip', label: 'ZIP' }
  ];

  function detectBase64Binary(str) {
    if (typeof str !== 'string') return null;
    var trimmed = str.trim();
    if (trimmed.length < 24) return null;
    var dataUriMime = '';
    var body = trimmed;
    var mUri = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(trimmed);
    if (mUri) {
      dataUriMime = mUri[1].toLowerCase();
      body = trimmed.slice(mUri[0].length);
    }
    var rawClean = body.replace(/\s+/g, '');
    if (rawClean.length < 24 || rawClean.length > 15000000) return null;
    if (rawClean.length % 4 === 1) return null;
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(rawClean)) return null;

    var meta = null;
    for (var i = 0; i < BASE64_BIN_MAGIC.length; i++) {
      var entry = BASE64_BIN_MAGIC[i];
      if (rawClean.indexOf(entry.prefix) === 0) {
        meta = entry;
        break;
      }
    }
    if (!meta && dataUriMime === 'application/pdf') {
      meta = BASE64_BIN_MAGIC[0];
    }
    if (!meta) return null;

    var padLen = rawClean.slice(-2) === '==' ? 2 : rawClean.slice(-1) === '=' ? 1 : 0;
    var estimatedBytes = Math.max(0, Math.floor((rawClean.length * 3) / 4) - padLen);

    return {
      format: 'base64',
      isBinary: true,
      decodedKind: meta.decodedKind,
      binaryLabel: meta.label,
      mime: meta.mime,
      ext: meta.ext,
      byteLength: estimatedBytes,
      rawBase64: rawClean,
      raw: rawClean,
      decodedText: ''
    };
  }

  function base64ToBytes(rawBase64) {
    if (typeof rawBase64 !== 'string' || !rawBase64) return null;
    try {
      var clean = rawBase64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      var mod = clean.length % 4;
      if (mod === 2) clean += '==';
      else if (mod === 3) clean += '=';
      else if (mod === 1) return null;
      var binStr = atob(clean);
      var bytes = new Uint8Array(binStr.length);
      for (var i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return bytes;
    } catch (e) {
      return null;
    }
  }

  function base64ToBlob(rawBase64, mime) {
    var bytes = base64ToBytes(rawBase64);
    if (!bytes || typeof Blob === 'undefined') return null;
    return new Blob([bytes], { type: mime || 'application/octet-stream' });
  }

  function openBase64Binary(rawBase64, mime) {
    var blob = base64ToBlob(rawBase64, mime);
    if (!blob || typeof URL === 'undefined' || !URL.createObjectURL) {
      return { ok: false, blocked: false };
    }
    var url = URL.createObjectURL(blob);
    var win = null;
    try {
      win = global.open(url, '_blank', 'noopener');
    } catch (e) {
      win = null;
    }
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (err) { /* ignore */ }
    }, 60000);
    return { ok: !!win, blocked: !win };
  }

  function downloadBase64Binary(rawBase64, filename, mime) {
    var blob = base64ToBlob(rawBase64, mime);
    if (!blob || typeof URL === 'undefined' || !URL.createObjectURL || typeof document === 'undefined') {
      return false;
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'documento.bin';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) document.body.removeChild(a);
      try { URL.revokeObjectURL(url); } catch (err) { /* ignore */ }
    }, 1000);
    return true;
  }

  function detectBase64(str) {
    if (typeof str !== 'string') return null;
    var binRes = detectBase64Binary(str);
    if (binRes) return binRes;
    var trimmed = str.trim();
    if (trimmed.length < 16 || trimmed.length > 200000) return null;
    if (/\s/.test(trimmed)) return null;
    // JWT looks like aaa.bbb.ccc -> handled by tryDecodeJwt, not as raw Base64
    if (trimmed.indexOf('.') !== -1) return null;
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) return null;
    if (trimmed.length % 4 === 1) return null;

    // Anti-false-positive filters:
    // 1. Pure hex (e.g. SHA256, MD5, raw tokens)
    if (/^[0-9a-fA-F]+$/.test(trimmed)) return null;
    // 2. Pure letters with single case (normal words/identifiers) without padding
    if (/^[a-z]+$/.test(trimmed) || /^[A-Z]+$/.test(trimmed)) return null;
    // 3. Require either '=' padding or mixture of character classes (upper+lower/digit/symbol)
    var hasPad = trimmed.slice(-1) === '=';
    var hasUpper = /[A-Z]/.test(trimmed);
    var hasLower = /[a-z]/.test(trimmed);
    var hasDigit = /[0-9]/.test(trimmed);
    var hasSym = /[+/_-]/.test(trimmed);
    var classCount = (hasUpper ? 1 : 0) + (hasLower ? 1 : 0) + (hasDigit ? 1 : 0) + (hasSym ? 1 : 0);
    if (!hasPad && classCount < 2) return null;

    var decoded = decodeUtf8FromBase64(trimmed);
    if (!decoded || !isReadableUtf8Text(decoded)) return null;

    var trimmedDec = decoded.trim();
    var kind = 'text';
    var parsed = null;

    var jsonRes = tryParseJsonCandidate(trimmedDec);
    if (jsonRes) {
      kind = 'json';
      parsed = jsonRes;
    } else {
      var xmlRes = tryParseXmlCandidate(trimmedDec);
      if (xmlRes) {
        kind = 'xml';
        parsed = xmlRes;
      } else if (trimmedDec.indexOf('\n') !== -1 || trimmedDec.indexOf('\r') !== -1) {
        var csvRes = tryParseCsv(trimmedDec, { minRows: 2, strictEmbedded: true });
        if (csvRes) {
          kind = 'csv';
          parsed = csvRes;
        }
      }
    }

    return {
      format: 'base64',
      decodedKind: kind,
      decodedText: decoded,
      parsed: parsed,
      raw: trimmed
    };
  }

  function tryDecodeJwt(str) {
    if (typeof str !== 'string') return null;
    var trimmed = str.trim();
    if (trimmed.length < 24 || trimmed.charCodeAt(0) !== 101 || trimmed.charCodeAt(1) !== 121 || trimmed.indexOf('.') === -1) {
      return null;
    }
    var parts = trimmed.split('.');
    if (parts.length !== 3) return null;
    if (parts[0].length < 8 || parts[1].length < 8) return null;
    for (var i = 0; i < 3; i++) {
      if (!/^[A-Za-z0-9_-]+$/.test(parts[i])) return null;
    }
    var headerStr = decodeUtf8FromBase64(parts[0]);
    var payloadStr = decodeUtf8FromBase64(parts[1]);
    if (!headerStr || !payloadStr) return null;
    try {
      var header = JSON.parse(headerStr);
      var payload = JSON.parse(payloadStr);
      if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return null;
      return {
        header: header,
        payload: payload,
        signature: parts[2]
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * Detects embedded structured formats inside a string value.
   * Returns either an auto-expandable `embedded` descriptor or a `base64Candidate`.
   */
  function detectEmbeddedContent(rawStr, contextInfo) {
    if (typeof rawStr !== 'string') return null;
    var trimmed = rawStr.trim();
    if (trimmed.length < 2) return null;

    // 1. Direct JSON (from XML text, CDATA, XML attr, or JSON string)
    var jsonRes = tryParseJsonCandidate(trimmed);
    if (jsonRes) {
      return {
        kind: 'embedded',
        format: 'json',
        encoding: (contextInfo && contextInfo.encoding) || 'plain',
        decodedText: trimmed,
        ast: jsonRes.ast,
        warnings: jsonRes.warnings
      };
    }

    // 2. Direct XML (especially inside JSON strings, CDATA, or backslash-escaped log KV strings)
    var xmlCandidateStr = trimmed;
    var xmlEncoding = (contextInfo && contextInfo.encoding) || 'plain';
    if (/^<[A-Za-z_?:!]/.test(trimmed) && /=\\"/.test(trimmed)) {
      var unescXml = trimmed
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t');
      if (unescXml !== trimmed) {
        xmlCandidateStr = unescXml;
        xmlEncoding = 'escaped';
      }
    }
    var xmlRes = tryParseXmlCandidate(xmlCandidateStr);
    if (xmlRes) {
      return {
        kind: 'embedded',
        format: 'xml',
        encoding: xmlEncoding,
        decodedText: xmlCandidateStr,
        rootNodes: xmlRes.rootNodes,
        warnings: xmlRes.warnings
      };
    }

    // 3. XML-escaped JSON or XML (when raw text wasn't unescaped yet)
    if (trimmed.indexOf('&') !== -1) {
      var unescaped = MMF.unescapeXmlEntities(trimmed);
      if (unescaped !== trimmed) {
        var jsonEsc = tryParseJsonCandidate(unescaped);
        if (jsonEsc) {
          return {
            kind: 'embedded',
            format: 'json',
            encoding: 'xml-escaped',
            decodedText: unescaped,
            ast: jsonEsc.ast,
            warnings: jsonEsc.warnings
          };
        }
        var xmlEsc = tryParseXmlCandidate(unescaped);
        if (xmlEsc) {
          return {
            kind: 'embedded',
            format: 'xml',
            encoding: 'xml-escaped',
            decodedText: unescaped,
            rootNodes: xmlEsc.rootNodes,
            warnings: xmlEsc.warnings
          };
        }
      }
    }

    // 4. URL-encoded JSON / XML (e.g., %7B%22a%22%3A1%7D or %3Cxml%3E...)
    if (/%[0-9A-Fa-f]{2}/.test(trimmed)) {
      var urlDecoded = safeDecodeUriComp(trimmed.replace(/\+/g, ' '));
      if (urlDecoded !== trimmed) {
        var jsonUrl = tryParseJsonCandidate(urlDecoded);
        if (jsonUrl) {
          return {
            kind: 'embedded',
            format: 'json',
            encoding: 'url-encoded',
            decodedText: urlDecoded,
            ast: jsonUrl.ast,
            warnings: jsonUrl.warnings
          };
        }
        var xmlUrl = tryParseXmlCandidate(urlDecoded);
        if (xmlUrl) {
          return {
            kind: 'embedded',
            format: 'xml',
            encoding: 'url-encoded',
            decodedText: urlDecoded,
            rootNodes: xmlUrl.rootNodes,
            warnings: xmlUrl.warnings
          };
        }
      }
    }

    // 5. Query string / URL with query parameters
    var qs = tryParseQueryString(trimmed);
    if (qs) {
      return {
        kind: 'embedded',
        format: 'query-string',
        encoding: 'url-encoded',
        decodedText: trimmed,
        baseUrl: qs.baseUrl,
        pairs: qs.pairs,
        warnings: []
      };
    }

    // 5b. Delimited Key=Value list (e.g., OPERACION=ALTA,SERVICIO=PEDIDOS or ; / | separated)
    var kvList = tryParseKeyValueList(trimmed);
    if (kvList) {
      return {
        kind: 'embedded',
        format: 'kv-list',
        encoding: 'delimited',
        delimiter: kvList.delimiter,
        decodedText: trimmed,
        pairs: kvList.pairs,
        warnings: []
      };
    }

    // 5c. Delimited CSV / TSV / PSV table inside strings or CDATA (2+ lines or structured 1-line)
    var srcType = contextInfo && contextInfo.sourceType;
    if (trimmed.indexOf('\n') !== -1 || trimmed.indexOf('\r') !== -1 || (/[;\t|]/.test(trimmed) && srcType !== 'http-header')) {
      var csvEmb = tryParseCsv(trimmed, { minRows: 1, strictEmbedded: true, sourceType: srcType });
      if (csvEmb) {
        return {
          kind: 'embedded',
          format: 'csv',
          encoding: (contextInfo && contextInfo.encoding) || 'delimited',
          delimiter: csvEmb.delimiter,
          hasHeader: csvEmb.hasHeader,
          headers: csvEmb.headers,
          headerRow: csvEmb.headerRow,
          rows: csvEmb.rows,
          decodedText: trimmed,
          warnings: []
        };
      }
    }

    // 5d. Embedded SQL query inside JSON string / XML text / CDATA
    var sqlEmb = tryParseSql(trimmed, { strictEmbedded: true });
    if (sqlEmb) {
      return {
        kind: 'embedded',
        format: 'sql',
        encoding: (contextInfo && contextInfo.encoding) || 'plain',
        operation: sqlEmb.operation,
        tables: sqlEmb.tables,
        placeholderCount: sqlEmb.placeholderCount,
        params: [],
        decodedText: sqlEmb.rawSql,
        warnings: []
      };
    }

    // 6. Base64 candidate (kept as candidate for on-demand or auto-toggle decode)
    var b64 = detectBase64(trimmed);
    if (b64) {
      return {
        kind: 'base64',
        info: b64
      };
    }

    return null;
  }

  function splitTopLevel(str, delim) {
    var parts = [];
    var quote = null;
    var braceDepth = 0;
    var bracketDepth = 0;
    var start = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charAt(i);
      if (quote) {
        if (c === '\\') {
          i += 1;
          continue;
        }
        if (c === quote) quote = null;
        continue;
      }
      if ((c === '"' || c === "'") && MMF.isOpeningQuote(str, i)) {
        quote = c;
      } else if (c === '{') {
        braceDepth += 1;
      } else if (c === '}') {
        if (braceDepth > 0) braceDepth -= 1;
      } else if (c === '[') {
        bracketDepth += 1;
      } else if (c === ']') {
        if (bracketDepth > 0) bracketDepth -= 1;
      } else if (c === delim && braceDepth === 0 && bracketDepth === 0) {
        parts.push(str.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(str.slice(start));
    return parts;
  }

  function hasBalancedWrapperDelims(inner) {
    var quote = null;
    var bDepth = 0;
    var pDepth = 0;
    for (var i = 0; i < inner.length; i++) {
      var c = inner.charAt(i);
      if (quote) {
        if (c === '\\') {
          i += 1;
          continue;
        }
        if (c === quote) quote = null;
        continue;
      }
      if ((c === '"' || c === "'") && MMF.isOpeningQuote(inner, i)) quote = c;
      else if (c === '[') bDepth += 1;
      else if (c === ']') {
        if (bDepth === 0) return false;
        bDepth -= 1;
      } else if (c === '(') pDepth += 1;
      else if (c === ')') {
        if (pDepth === 0) return false;
        pDepth -= 1;
      }
    }
    return quote === null && bDepth === 0 && pDepth === 0;
  }

  function parseSingleKvPart(partStr) {
    var p = String(partStr || '').trim();
    if (!p) return null;
    var eq = p.indexOf('=');
    if (eq <= 0) return null;
    var rawKey = p.slice(0, eq).trim();
    var rawVal = p.slice(eq + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(rawKey) || rawVal.charAt(0) === '=') {
      return null;
    }
    var valFirst = rawVal.charAt(0);
    if (/[\r\n]/.test(rawVal) && valFirst !== '"' && valFirst !== "'" && valFirst !== '{' && valFirst !== '[') {
      return null;
    }
    var val = rawVal;
    if (
      rawVal.length >= 2 &&
      ((valFirst === '"' && rawVal.slice(-1) === '"') ||
        (valFirst === "'" && rawVal.slice(-1) === "'"))
    ) {
      val = rawVal.slice(1, -1);
    }
    return {
      id: MMF.uid('kvp'),
      type: 'kv-pair',
      key: rawKey,
      value: val,
      rawValue: rawVal
    };
  }

  function isKeyValueLine(line) {
    var trimmed = String(line || '').trim();
    if (!trimmed) return false;
    var firstCh = trimmed.charAt(0);
    if (firstCh === '<' || firstCh === '{' || /^https?:\/\//i.test(trimmed)) return false;
    if (looksLikeJsonStart(trimmed)) return false;
    if (tryParseKeyValueList(trimmed)) return true;

    var cleaned = trimmed.replace(/^[,;|]\s*/, '').replace(/\s*[,;|]$/, '').trim();
    if (!cleaned) return false;
    var single = parseSingleKvPart(cleaned);
    if (!single) return false;
    var valCh = single.rawValue.charAt(0);
    if (valCh !== '"' && valCh !== "'" && /\s+[A-Za-z_][A-Za-z0-9_.:-]*=(?!=)/.test(single.rawValue)) {
      return false;
    }
    return true;
  }

  /**
   * Parses delimited KEY=VALUE lists such as `OPERACION=ALTA,SERVICIO=PEDIDOS`
   * or multiline `OPERACION = ALTA\n,SERVICIO = PEDIDOS`
   * (supports `,`, `;`, `|` and newline delimiters plus nested JSON/quoted values).
   */
  function tryParseKeyValueList(str) {
    if (typeof str !== 'string') return null;
    var trimmed = str.trim();
    if (!trimmed || trimmed.length < 5) return null;
    if (/^https?:\/\//i.test(trimmed)) return null;
    var firstCh = trimmed.charAt(0);
    if (firstCh === '<' || firstCh === '{') return null;
    if (looksLikeJsonStart(trimmed)) return null;

    var candidateStr = trimmed;
    var lastCh = trimmed.charAt(trimmed.length - 1);
    if ((firstCh === '[' && lastCh === ']') || (firstCh === '(' && lastCh === ')')) {
      var unwrapped = trimmed.slice(1, -1).trim();
      if (!unwrapped || !hasBalancedWrapperDelims(unwrapped)) return null;
      candidateStr = unwrapped;
    }

    var delims = [',', ';', '|'];
    var bestDelim = null;
    var bestPairs = null;

    // Pass 1: Explicit top-level delimiter (',', ';', '|'), including across newlines
    for (var d = 0; d < delims.length; d++) {
      var delim = delims[d];
      if (candidateStr.indexOf(delim) === -1) continue;
      var parts = splitTopLevel(candidateStr, delim);
      if (parts.length > 0 && candidateStr.charAt(0) === delim && parts[0].trim() === '') {
        parts.shift();
      }
      if (parts.length > 0 && parts[parts.length - 1].trim() === '') {
        parts.pop();
      }
      if (parts.length < 2) continue;

      var pairs = [];
      var valid = true;
      for (var i = 0; i < parts.length; i++) {
        var parsed = parseSingleKvPart(parts[i]);
        if (!parsed) {
          valid = false;
          break;
        }
        pairs.push(parsed);
      }

      if (valid && pairs.length >= 2 && (!bestPairs || pairs.length > bestPairs.length)) {
        bestDelim = delim;
        bestPairs = pairs;
      }
    }

    if (bestPairs) {
      return {
        delimiter: bestDelim,
        pairs: bestPairs
      };
    }

    // Pass 2: Multiline newline-separated KEY=VALUE lines (with optional leading/trailing delimiter)
    if (candidateStr.indexOf('\n') !== -1 || candidateStr.indexOf('\r') !== -1) {
      var rawLines = candidateStr.split(/\r?\n/);
      var nonEmpty = [];
      for (var li = 0; li < rawLines.length; li++) {
        var lTrim = rawLines[li].trim();
        if (lTrim) nonEmpty.push(lTrim);
      }
      if (nonEmpty.length >= 2) {
        var linePairs = [];
        var lineValid = true;
        var seenDelim = null;
        var mixedDelim = false;
        for (var j = 0; j < nonEmpty.length; j++) {
          var line = nonEmpty[j];
          var lFirst = line.charAt(0);
          if (
            lFirst === '<' ||
            lFirst === '{' ||
            /^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|HTTP\/\d)\b/i.test(line)
          ) {
            lineValid = false;
            break;
          }
          var leadM = /^([,;|])\s*/.exec(line);
          var trailM = /\s*([,;|])$/.exec(line);
          var lineDelim = (leadM && leadM[1]) || (trailM && trailM[1]) || null;
          if (lineDelim) {
            if (!seenDelim) seenDelim = lineDelim;
            else if (seenDelim !== lineDelim) mixedDelim = true;
          }
          var cleanedLine = line.replace(/^[,;|]\s*/, '').replace(/\s*([,;|])$/, '').trim();
          var subList = tryParseKeyValueList(cleanedLine);
          if (subList) {
            for (var s = 0; s < subList.pairs.length; s++) {
              linePairs.push(subList.pairs[s]);
            }
          } else {
            var one = parseSingleKvPart(cleanedLine);
            if (!one) {
              lineValid = false;
              break;
            }
            var v0 = one.rawValue.charAt(0);
            if (v0 !== '"' && v0 !== "'" && /\s+[A-Za-z_][A-Za-z0-9_.:-]*=(?!=)/.test(one.rawValue)) {
              lineValid = false;
              break;
            }
            linePairs.push(one);
          }
        }
        if (lineValid && linePairs.length >= 2) {
          return {
            delimiter: (!mixedDelim && seenDelim) || '\n',
            pairs: linePairs
          };
        }
      }
    }

    return null;
  }

  /**
   * Parses inline key=value pairs from a single log line, supporting whitespace
   * and delimited pairs (e.g. `OPERACION=ALTA,SERVICIO=PEDIDOS`).
   */
  function extractInlineKeyValues(line) {
    if (!line || line.indexOf('=') === -1) return [];
    var tokens = [];
    var len = line.length;
    var i = 0;
    var keyRe = /[A-Za-z_][A-Za-z0-9_.:-]*=/y;
    var httpRe = /https?:\/\//iy;
    var nextPairRe = /[A-Za-z_][A-Za-z0-9_.:-]*=(?!=)/y;

    while (i < len) {
      var prev = i === 0 ? ' ' : line.charAt(i - 1);
      var canStart = prev === ' ' || prev === '\t' || prev === ',' || prev === ';' || prev === '|' || prev === '[' || prev === '(' || prev === '{';
      if (!canStart) {
        i += 1;
        continue;
      }

      keyRe.lastIndex = i;
      var km = keyRe.exec(line);
      if (!km) {
        i += 1;
        continue;
      }

      var key = km[0].slice(0, -1);
      var valStart = i + km[0].length;
      if (valStart < len && line.charAt(valStart) === '=') {
        i = valStart + 1;
        continue;
      }

      var valEnd = valStart;
      var stoppedAtNextPairDelim = false;
      var firstValCh = valStart < len ? line.charAt(valStart) : '';

      if (firstValCh === '"' || firstValCh === "'") {
        valEnd = valStart + 1;
        while (valEnd < len) {
          var qc = line.charAt(valEnd);
          if (qc === '\\') {
            valEnd += 2;
            continue;
          }
          if (qc === firstValCh) {
            valEnd += 1;
            break;
          }
          valEnd += 1;
        }
      } else {
        httpRe.lastIndex = valStart;
        if (httpRe.test(line)) {
          valEnd = valStart;
          while (valEnd < len && line.charAt(valEnd) !== ' ' && line.charAt(valEnd) !== '\t') {
            var hc = line.charAt(valEnd);
            if (hc === ',' || hc === ';' || hc === '|') {
              var hPeek = valEnd + 1;
              while (hPeek < len && (line.charAt(hPeek) === ' ' || line.charAt(hPeek) === '\t')) {
                hPeek += 1;
              }
              if (hPeek >= len) break;
              nextPairRe.lastIndex = hPeek;
              if (nextPairRe.test(line)) {
                stoppedAtNextPairDelim = true;
                break;
              }
            }
            valEnd += 1;
          }
        } else {
          var depth = 0;
          var inQuote = null;
          valEnd = valStart;
          while (valEnd < len) {
            var c = line.charAt(valEnd);
            if (inQuote) {
              if (c === '\\') {
                valEnd += 2;
                continue;
              }
              if (c === inQuote) inQuote = null;
              valEnd += 1;
              continue;
            }
            if ((c === '"' || c === "'") && MMF.isOpeningQuote(line, valEnd)) {
              inQuote = c;
              valEnd += 1;
              continue;
            }
            if (c === '{' || c === '[') {
              depth += 1;
              valEnd += 1;
              continue;
            }
            if (c === '}' || c === ']') {
              if (depth > 0) {
                depth -= 1;
                valEnd += 1;
                continue;
              }
              if (c === ']') break;
              valEnd += 1;
              continue;
            }
            if (depth === 0) {
              if (c === ' ' || c === '\t' || c === ')') break;
              if (c === ',' || c === ';' || c === '|') {
                var peekIdx = valEnd + 1;
                while (peekIdx < len && (line.charAt(peekIdx) === ' ' || line.charAt(peekIdx) === '\t')) {
                  peekIdx += 1;
                }
                if (peekIdx >= len) {
                  break;
                }
                nextPairRe.lastIndex = peekIdx;
                if (nextPairRe.test(line)) {
                  stoppedAtNextPairDelim = true;
                  break;
                }
              }
            }
            valEnd += 1;
          }
        }
      }

      if (valEnd === valStart && !stoppedAtNextPairDelim) {
        i = valStart;
        continue;
      }

      var rawVal = line.slice(valStart, valEnd);
      // Trim unmatched trailing '}' coming from an outer Java map wrapper like {K1=V1, K2=V2}
      if (rawVal.indexOf('}') !== -1) {
        var bOpen = 0;
        var bClose = 0;
        for (var bi = 0; bi < rawVal.length; bi++) {
          var bc = rawVal.charAt(bi);
          if (bc === '{') bOpen += 1;
          else if (bc === '}') bClose += 1;
        }
        while (bClose > bOpen && rawVal.slice(-1) === '}') {
          rawVal = rawVal.slice(0, -1);
          valEnd -= 1;
          bClose -= 1;
        }
      }
      if (/^&(quot|apos);/i.test(rawVal)) {
        i = valEnd + (stoppedAtNextPairDelim ? 1 : 0);
        continue;
      }
      var val = rawVal;
      if (
        rawVal.length >= 2 &&
        ((rawVal.charAt(0) === '"' && rawVal.slice(-1) === '"') ||
          (rawVal.charAt(0) === "'" && rawVal.slice(-1) === "'"))
      ) {
        val = rawVal.slice(1, -1);
      }

      tokens.push({
        key: key,
        rawValue: rawVal,
        value: val,
        start: i,
        end: valEnd
      });
      i = valEnd + (stoppedAtNextPairDelim ? 1 : 0);
    }

    return tokens;
  }

  /**
   * Parses RFC-4180 CSV/TSV/PSV text with a single delimiter character.
   * Returns array of records (each an array of `{ value, rawValue }`) or null if quotes are unclosed.
   */
  function parseCsvRecords(text, delimiter) {
    if (typeof text !== 'string' || !text) return null;
    var records = [];
    var row = [];
    var val = '';
    var raw = '';
    var inQuotes = false;
    var atFieldStart = true;
    var len = text.length;

    for (var i = 0; i < len; i++) {
      var ch = text.charAt(i);
      if (inQuotes) {
        raw += ch;
        if (ch === '"') {
          if (i + 1 < len && text.charAt(i + 1) === '"') {
            val += '"';
            raw += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          val += ch;
        }
        continue;
      }

      if (atFieldStart && ch === '"') {
        inQuotes = true;
        atFieldStart = false;
        raw += ch;
      } else if (ch === delimiter) {
        row.push({ value: val, rawValue: raw });
        val = '';
        raw = '';
        atFieldStart = true;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && i + 1 < len && text.charAt(i + 1) === '\n') {
          i += 1;
        }
        row.push({ value: val, rawValue: raw });
        if (!(row.length === 1 && row[0].rawValue.trim() === '')) {
          records.push(row);
        }
        row = [];
        val = '';
        raw = '';
        atFieldStart = true;
      } else {
        if (atFieldStart && (ch === ' ' || ch === '\t') && delimiter !== '\t') {
          raw += ch;
          val += ch;
        } else {
          atFieldStart = false;
          val += ch;
          raw += ch;
        }
      }
    }

    if (inQuotes) return null;

    if (raw.length > 0 || row.length > 0) {
      row.push({ value: val, rawValue: raw });
      if (!(row.length === 1 && row[0].rawValue.trim() === '')) {
        records.push(row);
      }
    }
    return records;
  }

  function isScalarCsvValue(v) {
    var s = String(v || '').trim();
    if (!s) return true;
    if (/^-?\d+(?:[.,]\d+)?$/.test(s)) return true;
    if (/^(true|false|si|sí|no|null|n\/a)$/i.test(s)) return true;
    if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}|$)/.test(s)) return true;
    if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s)) return true;
    if (/^https?:\/\//i.test(s)) return true;
    if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(s)) return true;
    return false;
  }

  function detectCsvHeaderRow(records) {
    if (!records || records.length < 2) return false;
    var row0 = records[0];
    var seen = {};
    var identScore = 0;

    for (var c = 0; c < row0.length; c++) {
      var h = String(row0[c].value || '').trim();
      if (!h || h.length > 60 || /[\r\n]/.test(h)) return false;
      if (isScalarCsvValue(h)) return false;
      if (/[.?!](?:\s|$)/.test(h)) return false;
      var low = h.toLowerCase();
      if (seen[low]) return false;
      seen[low] = true;
      if (/^[A-Za-z_áéíóúÁÉÍÓÚñÑ@][A-Za-z0-9_:#/-]{0,35}(?:\s+[A-Za-z0-9_:#/-]{1,20})?$/.test(h)) {
        identScore += 1;
      }
    }

    var bodyHasTypedValues = false;
    var checkRows = Math.min(records.length, 6);
    for (var r = 1; r < checkRows; r++) {
      for (var c2 = 0; c2 < records[r].length; c2++) {
        if (isScalarCsvValue(records[r][c2].value)) {
          bodyHasTypedValues = true;
          break;
        }
      }
      if (bodyHasTypedValues) break;
    }

    if (bodyHasTypedValues) return true;
    return identScore === row0.length;
  }

  function parseFixedWidthSpec(spec) {
    if (Array.isArray(spec)) {
      var arr = [];
      for (var i = 0; i < spec.length; i++) {
        var n = parseInt(spec[i], 10);
        if (!isNaN(n) && n >= 1 && n <= 500) arr.push(n);
      }
      return arr.length >= 2 ? arr : null;
    }
    if (typeof spec !== 'string') return null;
    var parts = spec.split(/[\s,;]+/);
    var out = [];
    for (var j = 0; j < parts.length; j++) {
      if (!parts[j]) continue;
      var num = parseInt(parts[j], 10);
      if (isNaN(num) || num < 1 || num > 500) return null;
      out.push(num);
    }
    return out.length >= 2 ? out : null;
  }

  function detectFixedWidthColumns(lines, strict) {
    if (!lines || lines.length < (strict ? 3 : 2)) return null;
    var maxLen = 0;
    var proseHits = 0;
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (ln.length > maxLen) maxLen = ln.length;
      if (strict) {
        var tr = ln.trim();
        if (i === 0 && /^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|HTTP\/\d)/i.test(tr)) return null;
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}.*\b(?:INFO|WARN|ERROR|DEBUG|TRACE|FATAL)\b/i.test(tr)) return null;
        if (looksLikeXmlStart(tr) || looksLikeJsonStart(tr)) return null;
        if (/\.\s+[A-ZÁÉÍÓÚÑ]/.test(tr)) proseHits += 1;
      }
    }
    if (maxLen < 6 || (strict && proseHits > 0)) return null;

    var minMatch = strict ? 1.0 : (lines.length >= 4 ? 0.9 : 1.0);
    var isSpaceCol = new Array(maxLen);
    for (var col = 0; col < maxLen; col++) {
      var spCount = 0;
      for (var r = 0; r < lines.length; r++) {
        var ch = col < lines[r].length ? lines[r].charAt(col) : ' ';
        if (ch === ' ') spCount += 1;
      }
      isSpaceCol[col] = (spCount / lines.length) >= minMatch;
    }

    // Find gutter runs of spaces (require >= 2 consecutive spaces in strict mode)
    var minRun = strict ? 2 : 1;
    var gutters = [];
    var c = 0;
    while (c < maxLen) {
      if (!isSpaceCol[c]) { c += 1; continue; }
      var start = c;
      while (c < maxLen && isSpaceCol[c]) c += 1;
      var runLen = c - start;
      if (start > 0 && c < maxLen && runLen >= minRun) {
        gutters.push({ start: start, end: c });
      }
    }
    if (gutters.length < (strict ? 2 : 1)) return null;

    var widths = [];
    var prev = 0;
    for (var g = 0; g < gutters.length; g++) {
      var cut = gutters[g].end;
      if (cut > prev) widths.push(cut - prev);
      prev = cut;
    }
    if (maxLen > prev) widths.push(maxLen - prev);
    if (widths.length < (strict ? 3 : 2)) return null;
    if (strict) {
      // Avoid matching aligned single-column text or indented code
      var nonEmptyCols = 0;
      for (var k = 0; k < widths.length; k++) {
        if (widths[k] >= 1) nonEmptyCols += 1;
      }
      if (nonEmptyCols < 3) return null;
      // Reject lines that are pure KV lists or SQL/stack traces
      var kvLines = 0;
      for (var m = 0; m < lines.length; m++) {
        if (/[A-Za-z_][A-Za-z0-9_]*\s*=\s*\S/.test(lines[m])) kvLines += 1;
      }
      if (kvLines === lines.length) return null;
      if (/^\s*(?:SELECT|INSERT|UPDATE|DELETE|MERGE|WITH|CALL|EXEC|EXECUTE)\b/i.test(lines[0])) return null;
    }
    return widths;
  }

  function parseCsvNumber(raw, delim) {
    var s = String(raw || '').trim();
    if (!s) return null;
    // Allow European decimal comma when delimiter isn't comma (e.g. 14,95 or 1.234,56)
    var norm = s;
    if (delim !== ',') {
      if (/^-?\d{1,3}(?:\.\d{3})*,\d+$/.test(s)) {
        norm = s.replace(/\./g, '').replace(',', '.');
      } else if (/^-?\d+,\d+$/.test(s)) {
        norm = s.replace(',', '.');
      }
    }
    if (!/^-?\d+(?:\.\d+)?$/.test(norm)) return null;
    var val = parseFloat(norm);
    return isFinite(val) ? val : null;
  }

  function roundCsvStat(n) {
    if (!isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function analyzeCsvQuality(csvObj) {
    if (!csvObj || !csvObj.rows) {
      return { raggedRows: [], trimIssues: { count: 0, sampleRows: [] }, emptyRows: 0, duplicateKeys: null, totalWarnings: 0, colStats: [] };
    }
    var rows = csvObj.rows;
    var headers = csvObj.headers || [];
    var delim = csvObj.delimiter || ',';
    var colCount = headers.length;
    var raggedRows = [];
    var trimCount = 0;
    var trimSampleRows = [];
    var trimSeen = {};
    var emptyRows = 0;

    for (var c0 = 0; c0 < rows.length; c0++) {
      if (rows[c0].cells && rows[c0].cells.length > colCount) {
        colCount = rows[c0].cells.length;
      }
    }

    var colBuckets = new Array(colCount);
    for (var b = 0; b < colCount; b++) {
      colBuckets[b] = {
        index: b,
        name: headers[b] || ('Col ' + (b + 1)),
        total: rows.length,
        nonEmpty: 0,
        empty: 0,
        uniqueSet: Object.create(null),
        uniqueCount: 0,
        numCount: 0,
        dateCount: 0,
        boolCount: 0,
        sum: 0,
        min: Infinity,
        max: -Infinity,
        dupCounts: Object.create(null)
      };
    }

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (row.colMismatch) {
        raggedRows.push({
          rowIndex: row.rowIndex,
          rowId: row.id,
          expected: row.colMismatch.expected,
          actual: row.colMismatch.actual
        });
      }
      var cells = row.cells || [];
      var allEmpty = true;
      for (var c = 0; c < colCount; c++) {
        var cell = cells[c];
        var val = cell ? String(cell.value || '') : '';
        if (val.trim()) allEmpty = false;
        if (cell && cell.hasTrimDiff) {
          trimCount += 1;
          if (!trimSeen[row.rowIndex] && trimSampleRows.length < 5) {
            trimSeen[row.rowIndex] = true;
            trimSampleRows.push(row.rowIndex);
          }
        }
        var bk = colBuckets[c];
        var tv = val.trim();
        if (!tv) {
          bk.empty += 1;
          continue;
        }
        bk.nonEmpty += 1;
        if (!bk.uniqueSet[tv]) {
          bk.uniqueSet[tv] = 1;
          bk.uniqueCount += 1;
        }
        if (c === 0) {
          bk.dupCounts[tv] = (bk.dupCounts[tv] || 0) + 1;
        }
        var num = parseCsvNumber(tv, delim);
        if (num !== null) {
          bk.numCount += 1;
          bk.sum += num;
          if (num < bk.min) bk.min = num;
          if (num > bk.max) bk.max = num;
        } else if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}|$)/.test(tv)) {
          bk.dateCount += 1;
        } else if (/^(?:true|false|si|sí|no)$/i.test(tv)) {
          bk.boolCount += 1;
        }
      }
      if (allEmpty) emptyRows += 1;
    }

    var duplicateKeys = null;
    if (colCount > 0 && rows.length >= 2) {
      var kBk = colBuckets[0];
      if (kBk.nonEmpty >= 2) {
        var uniqRatio = kBk.uniqueCount / kBk.nonEmpty;
        if (uniqRatio >= 0.5 && uniqRatio < 1.0) {
          var dupSamples = [];
          var dupTotal = 0;
          for (var kv in kBk.dupCounts) {
            if (kBk.dupCounts[kv] > 1) {
              dupTotal += kBk.dupCounts[kv] - 1;
              if (dupSamples.length < 5) dupSamples.push(kv + ' (×' + kBk.dupCounts[kv] + ')');
            }
          }
          if (dupTotal > 0) {
            duplicateKeys = { colName: kBk.name, count: dupTotal, samples: dupSamples };
          }
        }
      }
    }

    var colStats = colBuckets.map(function (bk) {
      var type = 'string';
      var isNumeric = bk.nonEmpty > 0 && bk.numCount >= 1 && bk.numCount / bk.nonEmpty >= 0.8;
      if (isNumeric) type = 'number';
      else if (bk.nonEmpty > 0 && bk.dateCount / bk.nonEmpty >= 0.8) type = 'date';
      else if (bk.nonEmpty > 0 && bk.boolCount / bk.nonEmpty >= 0.8) type = 'boolean';
      var stat = {
        index: bk.index,
        name: bk.name,
        type: type,
        total: bk.total,
        nonEmpty: bk.nonEmpty,
        empty: bk.empty,
        unique: bk.uniqueCount
      };
      if (isNumeric && bk.numCount > 0) {
        stat.sum = roundCsvStat(bk.sum);
        stat.avg = roundCsvStat(bk.sum / bk.numCount);
        stat.min = roundCsvStat(bk.min);
        stat.max = roundCsvStat(bk.max);
      }
      return stat;
    });

    var totalWarnings =
      raggedRows.length +
      (trimCount > 0 ? 1 : 0) +
      (emptyRows > 0 ? 1 : 0) +
      (duplicateKeys ? 1 : 0);

    return {
      raggedRows: raggedRows,
      trimIssues: { count: trimCount, sampleRows: trimSampleRows },
      emptyRows: emptyRows,
      duplicateKeys: duplicateKeys,
      totalWarnings: totalWarnings,
      colStats: colStats
    };
  }

  function buildCsvObject(recs, delim, hasHeader, extra) {
    var colCount = extra && extra.colCount ? extra.colCount : (recs[0] ? recs[0].length : 0);
    var expectedCols = extra && extra.expectedCols ? extra.expectedCols : colCount;
    var headers = [];
    var headerRow = null;

    if (hasHeader && recs.length > 0) {
      var hCells = [];
      for (var hc = 0; hc < colCount; hc++) {
        var hRaw = recs[0][hc] ? recs[0][hc].rawValue : '';
        var hVal = recs[0][hc] ? String(recs[0][hc].value || '').trim() : ('Col ' + (hc + 1));
        if (!hVal) hVal = 'Col ' + (hc + 1);
        headers.push(hVal);
        hCells.push({
          id: MMF.uid('csvc'),
          type: 'csv-cell',
          isHeader: true,
          rowIndex: 0,
          colIndex: hc,
          header: hVal,
          value: hVal,
          rawValue: hRaw
        });
      }
      headerRow = {
        id: MMF.uid('csvr'),
        type: 'csv-row',
        isHeader: true,
        rowIndex: 0,
        delimiter: delim,
        cells: hCells
      };
    } else {
      for (var gc = 0; gc < colCount; gc++) {
        headers.push('Col ' + (gc + 1));
      }
    }

    var startDataIdx = hasHeader ? 1 : 0;
    var rows = [];
    for (var dr = startDataIdx; dr < recs.length; dr++) {
      var rowRec = recs[dr];
      var origLen = rowRec.length;
      var rowIdxNum = rows.length + 1;
      var rowCells = [];
      for (var dc = 0; dc < colCount; dc++) {
        var recCell = dc < origLen ? rowRec[dc] : { value: '', rawValue: '' };
        var rawV = String(recCell.value || '');
        var cellVal = rawV.trim();
        var rawStr = String(recCell.rawValue || '');
        var isQuoted = rawStr.length >= 2 && rawStr.charAt(0) === '"' && rawStr.charAt(rawStr.length - 1) === '"';
        var hasTrimDiff = delim !== 'fixed' && !isQuoted && rawStr !== cellVal && rawStr.trim() === cellVal && (rawStr.length > cellVal.length);
        rowCells.push({
          id: MMF.uid('csvc'),
          type: 'csv-cell',
          isHeader: false,
          rowIndex: rowIdxNum,
          colIndex: dc,
          header: headers[dc],
          value: cellVal,
          rawValue: rawStr,
          hasTrimDiff: hasTrimDiff
        });
      }
      var rowObj = {
        id: MMF.uid('csvr'),
        type: 'csv-row',
        isHeader: false,
        rowIndex: rowIdxNum,
        delimiter: delim,
        cells: rowCells
      };
      if (origLen !== expectedCols) {
        rowObj.colMismatch = { expected: expectedCols, actual: origLen };
      }
      rows.push(rowObj);
    }

    var result = {
      delimiter: delim,
      hasHeader: !!hasHeader,
      headers: headers,
      headerRow: headerRow,
      rows: rows,
      colCount: colCount,
      rawText: (extra && extra.rawText) || '',
      fixedWidths: (extra && extra.fixedWidths) || null
    };
    result.audit = analyzeCsvQuality(result);
    return result;
  }

  function tryParseFixedWidth(text, options) {
    if (typeof text !== 'string') return null;
    var opts = options || {};
    var strict = opts.strict !== false && !opts.widths;
    var cleaned = text.replace(/^\uFEFF/, '');
    var rawLines = cleaned.split(/\r?\n/);
    var lines = [];
    for (var i = 0; i < rawLines.length; i++) {
      if (rawLines[i].length > 0 && rawLines[i].trim().length > 0) {
        lines.push(rawLines[i]);
      }
    }
    if (lines.length === 0) return null;

    var widths = opts.widths ? parseFixedWidthSpec(opts.widths) : null;
    if (!widths) {
      widths = detectFixedWidthColumns(lines, strict);
    }
    if (!widths || widths.length < 2) return null;

    var totalSpecW = 0;
    for (var w = 0; w < widths.length; w++) totalSpecW += widths[w];
    var maxLineLen = 0;
    for (var l = 0; l < lines.length; l++) {
      if (lines[l].length > maxLineLen) maxLineLen = lines[l].length;
    }
    var effectiveWidths = widths.slice();
    if (opts.widths && maxLineLen > totalSpecW) {
      effectiveWidths.push(maxLineLen - totalSpecW);
    }

    var recs = [];
    for (var r = 0; r < lines.length; r++) {
      var line = lines[r];
      var pos = 0;
      var recRow = [];
      for (var c = 0; c < effectiveWidths.length; c++) {
        var cw = effectiveWidths[c];
        var slice = line.slice(pos, pos + cw);
        pos += cw;
        recRow.push({ value: slice, rawValue: slice });
      }
      recs.push(recRow);
    }

    var hasHeader = typeof opts.forceHeader === 'boolean'
      ? opts.forceHeader
      : (recs.length >= 2 ? detectCsvHeaderRow(recs) : false);

    return buildCsvObject(recs, 'fixed', hasHeader, {
      colCount: effectiveWidths.length,
      expectedCols: effectiveWidths.length,
      rawText: cleaned,
      fixedWidths: effectiveWidths
    });
  }

  /**
   * Attempts strict detection and parsing of CSV/TSV/PSV (and optional Fixed-Width) data.
   */
  function tryParseCsv(text, options) {
    if (typeof text !== 'string') return null;
    var opts = options || {};
    if (opts.delimiter === 'fixed') {
      return tryParseFixedWidth(text, {
        widths: opts.fixedWidths,
        forceHeader: opts.forceHeader,
        strict: false
      });
    }
    var forceParse = !!opts.forceParse;
    var minRows = forceParse ? 1 : (opts.minRows || 1);
    var strictEmbedded = !!opts.strictEmbedded;
    var trimmed = text.replace(/^\uFEFF/, '').trim();
    if (!trimmed) return null;
    var isSingleLine = trimmed.indexOf('\n') === -1 && trimmed.indexOf('\r') === -1;
    if (isSingleLine && minRows > 1 && !forceParse) return null;

    if (!forceParse) {
      if (looksLikeXmlStart(trimmed) || looksLikeJsonStart(trimmed)) return null;
      var firstLineTrimmed = trimmed.split(/\r?\n/, 1)[0].trim();
      if (/^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+\S+(?:\s+HTTP\/\d(?:\.\d)?)?$/i.test(firstLineTrimmed)) {
        return null;
      }
      if (/^HTTP\/\d(?:\.\d)?\s+\d{3}/i.test(firstLineTrimmed)) {
        return null;
      }
      if (isSingleLine) {
        if (strictEmbedded && opts.sourceType === 'http-header') return null;
        if (/^(?:[A-Za-z0-9-]+:\s+\S|Mozilla\/|\[?(?:INFO|WARN(?:ING)?|ERROR|DEBUG|TRACE|FATAL)\]?[:\s])/i.test(trimmed)) {
          return null;
        }
        if (/[{}]|=>/.test(trimmed)) return null;
      }
    }

    var candidates = opts.delimiter ? [opts.delimiter] : [';', '\t', '|', ','];
    var best = null;
    var kvCellRe = /^[A-Za-z_][A-Za-z0-9_.:-]*\s*=\s*\S/;

    for (var dIdx = 0; dIdx < candidates.length; dIdx++) {
      var delim = candidates[dIdx];
      if (!forceParse && trimmed.indexOf(delim) === -1) continue;

      var records = parseCsvRecords(trimmed, delim);
      if (!records || records.length < minRows) continue;

      var expectedCols = records[0].length;
      if (forceParse && records.length >= 2) {
        var freq = {};
        var bestLen = expectedCols;
        var bestFreq = 0;
        for (var fi = 0; fi < records.length; fi++) {
          var fl = records[fi].length;
          freq[fl] = (freq[fl] || 0) + 1;
          if (freq[fl] > bestFreq) { bestFreq = freq[fl]; bestLen = fl; }
        }
        expectedCols = bestLen;
      }
      var maxCols = expectedCols;
      var matchCount = 0;
      var allAtLeastTwo = true;
      var hasBadRow = false;
      var kvCells = 0;
      var totalSampleCells = 0;
      var cellLenSum = 0;
      var proseHits = 0;
      var scalarHits = 0;
      var parenHits = 0;

      for (var r = 0; r < records.length; r++) {
        var rLen = records[r].length;
        if (rLen > maxCols) maxCols = rLen;
        if (rLen === expectedCols) matchCount += 1;
        if (rLen < 2) allAtLeastTwo = false;

        if (!forceParse) {
          var firstCell = String(records[r][0].value || '').trim();
          if (r === 0 && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}.*\b(INFO|WARN|ERROR|DEBUG|TRACE|FATAL)\b/.test(firstCell)) {
            hasBadRow = true;
            break;
          }
          if (looksLikeXmlStart(firstCell) || looksLikeJsonStart(firstCell)) {
            hasBadRow = true;
            break;
          }
          if (r < 6) {
            for (var c = 0; c < rLen; c++) {
              var cv = String(records[r][c].value || '').trim();
              cellLenSum += cv.length;
              if (/[.?!]\s+\S/.test(cv) || (delim === ',' && /[.?!]$/.test(cv))) proseHits += 1;
              if (/[()]/.test(cv)) parenHits += 1;
              if (cv) {
                totalSampleCells += 1;
                if (kvCellRe.test(cv)) kvCells += 1;
                if (isScalarCsvValue(cv)) scalarHits += 1;
              }
            }
          }
        }
      }

      if (!forceParse) {
        if (expectedCols < 2 || expectedCols > 200 || hasBadRow) continue;
        var consistent = (matchCount === records.length);
        var raggedOk = records.length >= 3 && allAtLeastTwo && (matchCount / records.length >= 0.8);
        if (!consistent && !raggedOk) continue;
        if (totalSampleCells > 0 && kvCells / totalSampleCells >= 0.5) continue;

        if (records.length === 1) {
          if (proseHits > 0) continue;
          if (expectedCols > 0 && cellLenSum / expectedCols > 40) continue;
          if (parenHits > 0) continue;
          if (delim === ',') {
            if (strictEmbedded || expectedCols < 4 || scalarHits < 2) continue;
          } else {
            if (expectedCols < 3) continue;
            if (strictEmbedded && scalarHits < 1) continue;
          }
        }
      }

      var hasHeader = typeof opts.forceHeader === 'boolean'
        ? opts.forceHeader
        : (records.length >= 2 ? detectCsvHeaderRow(records) : false);

      if (!forceParse && delim === ',' && records.length >= 2) {
        if (proseHits > 0 && (!hasHeader || records.length <= 3)) continue;
        var sampleCellCount = Math.min(records.length, 6) * expectedCols;
        if (!hasHeader && sampleCellCount > 0 && cellLenSum / sampleCellCount > 45) continue;
      }

      var score = expectedCols * matchCount + (hasHeader ? 25 : 0) + (delim !== ',' ? 5 : 0);
      if (!best || score > best.score) {
        best = {
          delimiter: delim,
          records: records,
          expectedCols: expectedCols,
          maxCols: maxCols,
          hasHeader: hasHeader,
          score: score
        };
      }
    }

    if (!best) return null;

    return buildCsvObject(best.records, best.delimiter, best.hasHeader, {
      colCount: best.maxCols,
      expectedCols: best.expectedCols,
      rawText: trimmed
    });
  }

  function stripSqlCommentsAndStrings(sql) {
    var out = '';
    var i = 0;
    var n = sql.length;
    while (i < n) {
      var c = sql.charAt(i);
      if (c === '-' && i + 1 < n && sql.charAt(i + 1) === '-') {
        while (i < n && sql.charAt(i) !== '\n') i++;
        out += ' ';
        continue;
      }
      if (c === '/' && i + 1 < n && sql.charAt(i + 1) === '*') {
        var endC = sql.indexOf('*/', i + 2);
        i = endC === -1 ? n : endC + 2;
        out += ' ';
        continue;
      }
      if (c === "'") {
        out += "''";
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
        continue;
      }
      if (c === '"') {
        out += sql.charAt(i);
        i += 1;
        while (i < n) {
          out += sql.charAt(i);
          if (sql.charAt(i) === '"') {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      out += c;
      i += 1;
    }
    return out;
  }

  function stripLeadingSqlComments(sql) {
    var i = 0;
    var n = sql.length;
    while (i < n) {
      while (i < n && /\s/.test(sql.charAt(i))) i++;
      if (sql.charAt(i) === '-' && i + 1 < n && sql.charAt(i + 1) === '-') {
        while (i < n && sql.charAt(i) !== '\n') i++;
        continue;
      }
      if (sql.charAt(i) === '/' && i + 1 < n && sql.charAt(i + 1) === '*') {
        var endC = sql.indexOf('*/', i + 2);
        i = endC === -1 ? n : endC + 2;
        continue;
      }
      break;
    }
    return sql.slice(i);
  }

  function tryParseSql(text, options) {
    if (typeof text !== 'string') return null;
    var trimmed = text.trim();
    if (!trimmed || trimmed.length < 12) return null;
    if (looksLikeXmlStart(trimmed) || looksLikeJsonStart(trimmed)) return null;
    var body = stripLeadingSqlComments(trimmed);
    if (!body) return null;

    var headM = /^(SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|CALL|EXEC|EXECUTE)\b/i.exec(body);
    if (!headM) return null;
    var op = headM[1].toUpperCase();

    var codeOnly = stripSqlCommentsAndStrings(trimmed);
    var hasSqlStructure = false;

    if (op === 'SELECT') {
      if (!/\bSELECT\b[\s\S]+\bFROM\b/i.test(codeOnly)) return null;
      var hasClauseOrOp =
        /\b(?:WHERE|INNER\s+JOIN|LEFT\s+JOIN|RIGHT\s+JOIN|FULL\s+JOIN|CROSS\s+JOIN|JOIN|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|FETCH\s+FIRST|UNION|DISTINCT)\b/i.test(codeOnly) ||
        /SELECT\s+(?:\*|COUNT\s*\(|SUM\s*\(|AVG\s*\(|MIN\s*\(|MAX\s*\(|[\w."`]+\s*,)/i.test(codeOnly) ||
        /[=<>!?]/.test(codeOnly);
      var proseFrom = /\bFROM\s+(?:the|a|an|your|our|this|that|my|el|la|los|las|un|una)\b/i.test(codeOnly);
      if (proseFrom && !hasClauseOrOp) return null;
      hasSqlStructure = hasClauseOrOp || /\bFROM\s+[A-Za-z_"`\[][A-Za-z0-9_."`\[\]]*(?:\s+(?:AS\s+)?[A-Za-z_][A-Za-z0-9_]*)?\s*;?\s*$/i.test(codeOnly);
    } else if (op === 'WITH') {
      hasSqlStructure = /\bWITH\b[\s\S]+\bAS\s*\([\s\S]+\bSELECT\b/i.test(codeOnly);
    } else if (op === 'INSERT') {
      hasSqlStructure = /\bINSERT\s+(?:IGNORE\s+|OR\s+\w+\s+)?INTO\s+[A-Za-z_"`\[][\w."`\[\]]*[\s\S]*\b(?:VALUES|SELECT)\b/i.test(codeOnly);
    } else if (op === 'UPDATE') {
      hasSqlStructure = /\bUPDATE\s+[A-Za-z_"`\[][\w."`\[\]]*[\s\S]+\bSET\s+[A-Za-z_"`\[][\w."`\[\]]*\s*=/i.test(codeOnly);
    } else if (op === 'DELETE') {
      hasSqlStructure = /\bDELETE\s+(?:FROM\s+|\w+\s+FROM\s+)[A-Za-z_"`\[][\w."`\[\]]*/i.test(codeOnly);
    } else if (op === 'MERGE') {
      hasSqlStructure = /\bMERGE\s+INTO\s+[A-Za-z_"`\[][\w."`\[\]]*[\s\S]+\bUSING\b/i.test(codeOnly);
    } else if (op === 'CALL' || op === 'EXEC' || op === 'EXECUTE') {
      hasSqlStructure = /^(?:CALL|EXEC|EXECUTE)\s+[A-Za-z_"`\[][A-Za-z0-9_.$"`\[\]]*\s*(?:\([\s\S]*\)|[A-Za-z0-9_:@'])/i.test(codeOnly);
    }

    if (!hasSqlStructure) return null;

    // Extract referenced table names (best-effort)
    var tableSet = {};
    var tables = [];
    var tblRe = /\b(?:FROM|JOIN|INTO|UPDATE)\s+([A-Za-z_"`\[][A-Za-z0-9_.$"`\[\]]*)/gi;
    var tm;
    var skipTbl = /^(SELECT|VALUES|SET|WHERE|ON|AS|LATERAL|UNNEST|DUAL|ONLY)$/i;
    while ((tm = tblRe.exec(codeOnly)) !== null) {
      var tbl = tm[1].replace(/["`\[\]]/g, '');
      if (!skipTbl.test(tbl) && !tableSet[tbl]) {
        tableSet[tbl] = true;
        tables.push(tbl);
      }
    }

    var qMarks = codeOnly.match(/\?/g);
    var dollarParams = codeOnly.match(/\$\d+\b/g);
    var namedParams = codeOnly.match(/(?:^|[^:])(:[A-Za-z_][A-Za-z0-9_]*|:\d+)\b/g);
    var placeholderCount = qMarks ? qMarks.length : dollarParams ? dollarParams.length : namedParams ? namedParams.length : 0;

    return {
      operation: op,
      tables: tables,
      placeholderCount: placeholderCount,
      rawSql: trimmed
    };
  }

  function parseSqlParamLines(lines) {
    var params = [];
    if (!lines || lines.length === 0) return params;

    for (var i = 0; i < lines.length; i++) {
      var line = String(lines[i] || '').trim();
      if (!line) continue;

      // 1. Hibernate / JDBC: binding parameter [1] as [VARCHAR] - [ANA]
      var hibM = /binding parameter\s+\[(\d+)\]\s+as\s+\[([^\]]+)\]\s*-\s*\[([\s\S]*)\]$/i.exec(line);
      if (hibM) {
        var hibRaw = hibM[3];
        var hibIsNull = /^null$/i.test(hibRaw.trim());
        params.push({
          id: MMF.uid('sqlp'),
          type: 'sql-param',
          index: parseInt(hibM[1], 10),
          sqlType: hibM[2].trim(),
          value: hibIsNull ? 'null' : hibRaw,
          rawValue: hibRaw
        });
        continue;
      }

      // 1b. Hibernate 6: binding parameter (1:VARCHAR) <- [ES]
      var hib6M = /binding parameter\s+\((\d+):([^)]+)\)\s*<-\s*\[([\s\S]*)\]$/i.exec(line);
      if (hib6M) {
        var hib6Raw = hib6M[3];
        var hib6IsNull = /^null$/i.test(hib6Raw.trim());
        params.push({
          id: MMF.uid('sqlp'),
          type: 'sql-param',
          index: parseInt(hib6M[1], 10),
          sqlType: hib6M[2].trim(),
          value: hib6IsNull ? 'null' : hib6Raw,
          rawValue: hib6Raw
        });
        continue;
      }

      // 2. MyBatis: ==> Parameters: 123(Integer), ANA(String), true(Boolean), null
      var mbM = /^(?:==>)?\s*Parameters\s*:\s*(.+)$/i.exec(line);
      if (mbM && mbM[1].trim().charAt(0) !== '[') {
        var mbParts = splitSqlParamCsv(mbM[1]);
        for (var m = 0; m < mbParts.length; m++) {
          var part = mbParts[m].trim();
          if (!part) continue;
          var typedM = /^([\s\S]*?)\(([A-Za-z_][A-Za-z0-9_]*)\)$/.exec(part);
          if (typedM) {
            params.push({
              id: MMF.uid('sqlp'),
              type: 'sql-param',
              index: params.length + 1,
              sqlType: typedM[2],
              value: typedM[1],
              rawValue: part
            });
          } else {
            params.push({
              id: MMF.uid('sqlp'),
              type: 'sql-param',
              index: params.length + 1,
              sqlType: /^null$/i.test(part) ? 'NULL' : /^-?\d+(?:\.\d+)?$/.test(part) ? 'NUMBER' : 'VARCHAR',
              value: part,
              rawValue: part
            });
          }
        }
        continue;
      }

      // 3. Generic: params=[123, 'ANA', true] or parameters: [123, 'ANA']
      var genM = /^(?:params|parameters)\s*[:=]\s*\[([\s\S]*)\]$/i.exec(line);
      if (genM) {
        var genParts = splitSqlParamCsv(genM[1]);
        for (var g = 0; g < genParts.length; g++) {
          var gp = genParts[g].trim();
          if (!gp) continue;
          var unq = gp;
          var gType = 'VARCHAR';
          if (/^null$/i.test(gp)) gType = 'NULL';
          else if (/^(?:true|false)$/i.test(gp)) gType = 'BOOLEAN';
          else if (/^-?\d+(?:\.\d+)?$/.test(gp)) gType = 'NUMBER';
          else if ((gp.charAt(0) === "'" && gp.slice(-1) === "'") || (gp.charAt(0) === '"' && gp.slice(-1) === '"')) {
            unq = gp.slice(1, -1);
          }
          params.push({
            id: MMF.uid('sqlp'),
            type: 'sql-param',
            index: params.length + 1,
            sqlType: gType,
            value: unq,
            rawValue: gp
          });
        }
      }
    }
    return params;
  }

  function splitSqlParamCsv(str) {
    var out = [];
    var quote = null;
    var paren = 0;
    var start = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charAt(i);
      if (quote) {
        if (c === '\\') {
          i += 1;
          continue;
        }
        if (c === quote) quote = null;
        continue;
      }
      if (c === "'" || c === '"') quote = c;
      else if (c === '(') paren += 1;
      else if (c === ')') { if (paren > 0) paren -= 1; }
      else if (c === ',' && paren === 0) {
        out.push(str.slice(start, i));
        start = i + 1;
      }
    }
    out.push(str.slice(start));
    return out;
  }

  var STACK_FW_RE = /\b(?:java\.|javax\.|jakarta\.|sun\.|jdk\.|com\.sun\.|org\.springframework\.|org\.hibernate\.|org\.apache\.|org\.jboss\.|io\.netty\.|reactor\.core\.|org\.junit\.|System\.|Microsoft\.|node:internal|internal\/|node_modules[\\/]|site-packages[\\/]|\/usr\/lib\/python)/;

  function isFrameworkFrame(line) {
    return STACK_FW_RE.test(String(line || ''));
  }

  function isStackFrameLine(line) {
    var s = String(line || '');
    if (!s.trim()) return false;
    // Java / .NET / Node indented frame: "    at pkg.Class.method(File.java:42)" or "   at Namespace.Class.Method() in C:\...\File.cs:line 10"
    if (/^\s+at\s+\S+(?:\s|\(|$)/.test(s) && (/[\w.$<>]+\([^)]*\)/.test(s) || /:\d+/.test(s) || /\bin\s+\S+.*:\s*line\s+\d+/i.test(s))) {
      return true;
    }
    // Python frame: '  File "/app/main.py", line 42, in handle'
    if (/^\s*File\s+"[^"]+",\s+line\s+\d+/.test(s)) {
      return true;
    }
    // Java continuation: "    ... 42 more" or "    ... 18 common frames omitted"
    if (/^\s+\.\.\.\s+\d+\s+(?:more|common frames omitted)\s*$/.test(s)) {
      return true;
    }
    return false;
  }

  function parseStackHeaderLine(line) {
    var t = String(line || '').trim();
    if (!t) return null;
    if (/^Traceback\s+\(most recent call last\):$/i.test(t)) {
      return { runtime: 'Python', isCause: false, exceptionType: 'Traceback', message: '', raw: t };
    }
    var causedM = /^(?:Caused by|Suppressed):\s*(.+)$/i.exec(t);
    var isCause = !!causedM;
    var rest = causedM ? causedM[1].trim() : t;
    var excM = /^([A-Za-z_][A-Za-z0-9_.$-]*(?:Exception|Error|Throwable|Fault|Failure))(?::\s*(.*))?$/.exec(rest);
    if (!excM) return null;
    var eType = excM[1];
    var eMsg = excM[2] ? excM[2].trim() : '';
    var rt = eType.indexOf('System.') === 0 ? '.NET' : eType.indexOf('.') !== -1 ? 'Java' : 'Node/JS';
    return {
      runtime: rt,
      isCause: isCause,
      exceptionType: eType,
      message: eMsg,
      raw: t
    };
  }

  function tryParseStackTrace(text) {
    if (typeof text !== 'string' || !text.trim()) return null;
    var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length < 2) return null;

    var headInfo = parseStackHeaderLine(lines[0]);
    if (!headInfo) return null;

    var isPython = headInfo.runtime === 'Python';
    var sections = [];
    var curSection = {
      id: MMF.uid('stks'),
      type: 'stack-section',
      isCause: false,
      headerLine: lines[0].trim(),
      exceptionType: headInfo.exceptionType,
      message: headInfo.message,
      frames: []
    };
    sections.push(curSection);

    var totalFrames = 0;
    var appFrames = 0;
    var fwFrames = 0;
    var detectedRuntime = headInfo.runtime;

    for (var i = 1; i < lines.length; i++) {
      var rawLine = lines[i];
      var trimmed = rawLine.trim();
      if (!trimmed) break;

      if (isStackFrameLine(rawLine)) {
        if (/:\s*line\s+\d+/i.test(rawLine) && /\bin\s+/.test(rawLine)) detectedRuntime = '.NET';
        else if (/\.java:\d+\)/.test(rawLine)) detectedRuntime = 'Java';
        else if (/File\s+"[^"]+",\s+line\s+\d+/.test(rawLine)) detectedRuntime = 'Python';
        else if (/\.(?:js|ts|mjs|cjs):\d+:\d+\)/.test(rawLine)) detectedRuntime = 'Node/JS';

        var isFw = isFrameworkFrame(rawLine);
        var isMore = /^\s+\.\.\.\s+\d+/.test(rawLine);
        var locM = /(\S+\.(?:java|cs|js|ts|py|kt|go):\d+(?::\d+)?)/i.exec(trimmed);
        totalFrames += 1;
        if (!isMore) {
          if (isFw) fwFrames += 1;
          else appFrames += 1;
        }
        curSection.frames.push({
          id: MMF.uid('stkf'),
          type: 'stack-frame',
          raw: rawLine,
          text: trimmed,
          isFramework: isFw || isMore,
          isMore: isMore,
          location: locM ? locM[1] : ''
        });
        continue;
      }

      // Indented source code line inside Python traceback (follows File "..." line)
      if (isPython && /^\s{4,}\S/.test(rawLine) && curSection.frames.length > 0) {
        curSection.frames[curSection.frames.length - 1].codeLine = trimmed;
        continue;
      }

      var nextHead = parseStackHeaderLine(rawLine);
      if (nextHead) {
        if (isPython && !nextHead.isCause && curSection.frames.length > 0) {
          // Final Python exception line closes the traceback cleanly
          curSection.exceptionType = nextHead.exceptionType;
          curSection.message = nextHead.message;
          curSection.headerLine = trimmed;
          break;
        }
        curSection = {
          id: MMF.uid('stks'),
          type: 'stack-section',
          isCause: nextHead.isCause,
          headerLine: trimmed,
          exceptionType: nextHead.exceptionType,
          message: nextHead.message,
          frames: []
        };
        sections.push(curSection);
        continue;
      }

      break;
    }

    if (totalFrames === 0) return null;

    var rootSec = sections[sections.length - 1];
    var rootCause = rootSec.exceptionType + (rootSec.message ? ': ' + rootSec.message : '');

    return {
      runtime: detectedRuntime,
      exceptionType: curSection.exceptionType && isPython ? curSection.exceptionType : headInfo.exceptionType,
      message: curSection.message && isPython ? curSection.message : headInfo.message,
      rootCause: rootCause,
      sections: sections,
      totalFrames: totalFrames,
      appFrameCount: appFrames,
      frameworkFrameCount: fwFrames,
      rawText: text.trim()
    };
  }

  MMF.decoders = {
    looksLikeJsonStart: looksLikeJsonStart,
    looksLikeXmlStart: looksLikeXmlStart,
    tryParseJsonCandidate: tryParseJsonCandidate,
    tryParseXmlCandidate: tryParseXmlCandidate,
    tryParseQueryString: tryParseQueryString,
    tryParseKeyValueList: tryParseKeyValueList,
    isKeyValueLine: isKeyValueLine,
    parseCsvRecords: parseCsvRecords,
    tryParseCsv: tryParseCsv,
    tryParseFixedWidth: tryParseFixedWidth,
    parseFixedWidthSpec: parseFixedWidthSpec,
    detectFixedWidthColumns: detectFixedWidthColumns,
    analyzeCsvQuality: analyzeCsvQuality,
    tryParseSql: tryParseSql,
    parseSqlParamLines: parseSqlParamLines,
    isStackFrameLine: isStackFrameLine,
    isFrameworkFrame: isFrameworkFrame,
    tryParseStackTrace: tryParseStackTrace,
    decodeUtf8FromBase64: decodeUtf8FromBase64,
    detectBase64Binary: detectBase64Binary,
    base64ToBytes: base64ToBytes,
    base64ToBlob: base64ToBlob,
    openBase64Binary: openBase64Binary,
    downloadBase64Binary: downloadBase64Binary,
    detectBase64: detectBase64,
    tryDecodeJwt: tryDecodeJwt,
    detectEmbeddedContent: detectEmbeddedContent,
    extractInlineKeyValues: extractInlineKeyValues
  };
})(window);
