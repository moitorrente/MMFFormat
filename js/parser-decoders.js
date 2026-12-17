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

  function looksLikeJsonStart(trimmed) {
    if (!trimmed) return false;
    var first = trimmed.charAt(0);
    if (first !== '{' && first !== '[') return false;
    if (first === '[') {
      // Avoid log tags like [INFO], [ERROR], [2026-12-15], [http-nio-...]
      var after = trimmed.slice(1).trim();
      if (!after) return false;
      var c = after.charAt(0);
      if (c === ']' || c === '{' || c === '[' || c === '"' || c === "'" || c === '-' || (c >= '0' && c <= '9')) {
        return true;
      }
      if (/^(true|false|null)\b/.test(after)) return true;
      return false;
    }
    // For '{', avoid simple placeholders like {0} or {userId}
    var afterObj = trimmed.slice(1).trim();
    if (!afterObj) return false;
    if (afterObj.charAt(0) === '}') return true;
    return /^["']/.test(afterObj) || /^[A-Za-z_$.-]+\s*:/.test(afterObj);
  }

  function looksLikeXmlStart(trimmed) {
    if (!trimmed) return false;
    if (trimmed.charAt(0) !== '<') return false;
    if (/^<\?xml\b/i.test(trimmed)) return true;
    if (/^<!--/.test(trimmed) && trimmed.indexOf('-->') !== -1) return true;
    // Match <Tag ...>...</Tag> or <Tag .../> or <Tag><Child>
    var m = /^<([A-Za-z_:][A-Za-z0-9_.:-]*)([\s>\/])/.exec(trimmed);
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

  function detectBase64(str) {
    if (typeof str !== 'string') return null;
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

    // 2. Direct XML (especially inside JSON strings or CDATA)
    var xmlRes = tryParseXmlCandidate(trimmed);
    if (xmlRes) {
      return {
        kind: 'embedded',
        format: 'xml',
        encoding: (contextInfo && contextInfo.encoding) || 'plain',
        decodedText: trimmed,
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
      if (c === '"' || c === "'") {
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
      if (c === '"' || c === "'") quote = c;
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
      var canStart = prev === ' ' || prev === '\t' || prev === ',' || prev === ';' || prev === '|' || prev === '[' || prev === '(';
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
            if (c === '"' || c === "'") {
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

  MMF.decoders = {
    looksLikeJsonStart: looksLikeJsonStart,
    looksLikeXmlStart: looksLikeXmlStart,
    tryParseJsonCandidate: tryParseJsonCandidate,
    tryParseXmlCandidate: tryParseXmlCandidate,
    tryParseQueryString: tryParseQueryString,
    tryParseKeyValueList: tryParseKeyValueList,
    isKeyValueLine: isKeyValueLine,
    detectBase64: detectBase64,
    tryDecodeJwt: tryDecodeJwt,
    detectEmbeddedContent: detectEmbeddedContent,
    extractInlineKeyValues: extractInlineKeyValues
  };
})(window);
