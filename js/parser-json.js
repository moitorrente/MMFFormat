(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Tolerant recursive-descent JSON parser.
   * Supports trailing commas, single-quoted strings, unquoted keys, comments,
   * missing delimiters, and truncated EOF without infinite loops.
   * Also supports stopAtEnd=true for scanning JSON embedded inside mixed traces.
   */
  MMF.parseJson = function (text, baseOffset, fullText, stopAtEnd) {
    var src = String(text || '');
    var base = baseOffset || 0;
    var refText = typeof fullText === 'string' ? fullText : src;
    var len = src.length;
    var pos = 0;
    var warnings = [];
    var hasErrors = false;
    var numStrictRe = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?![0-9.eE+\-A-Za-z_$])/y;
    var numLooseRe = /-?[0-9.eE+-]+/y;

    function addWarning(severity, code, message, localOffset, nodeId) {
      if (severity === 'error' || severity === 'warning') hasErrors = true;
      var absOffset = base + Math.max(0, Math.min(localOffset, len));
      var lc = MMF.lineColFromOffset(refText, absOffset);
      warnings.push({
        severity: severity || 'warning',
        code: code,
        message: message,
        offset: absOffset,
        line: lc.line,
        col: lc.col,
        nodeId: nodeId || null
      });
    }

    function skipWsAndComments() {
      while (pos < len) {
        var ch = src.charAt(pos);
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
          pos += 1;
          continue;
        }
        // Single-line comment //
        if (ch === '/' && src.charAt(pos + 1) === '/') {
          var cStart = pos;
          pos += 2;
          while (pos < len && src.charAt(pos) !== '\n') pos += 1;
          addWarning('warning', 'JSON_COMMENT', 'Comentario "//" no estándar eliminado en JSON.', cStart, null);
          continue;
        }
        // Block comment /* ... */
        if (ch === '/' && src.charAt(pos + 1) === '*') {
          var bcStart = pos;
          var bcEnd = src.indexOf('*/', pos + 2);
          pos = bcEnd === -1 ? len : bcEnd + 2;
          addWarning('warning', 'JSON_COMMENT', 'Comentario "/* */" no estándar eliminado en JSON.', bcStart, null);
          continue;
        }
        break;
      }
    }

    function skipBalancedJsonSubtree() {
      var ch = src.charAt(pos);
      if (ch === '[' || ch === '{') {
        var bDepth = 0;
        var inStr = '';
        while (pos < len) {
          var c = src.charAt(pos);
          if (inStr) {
            if (c === '\\') { pos += 2; continue; }
            if (c === inStr) inStr = '';
            pos += 1;
            continue;
          }
          if (c === '"' || c === "'") {
            inStr = c;
          } else if (c === '[' || c === '{') {
            bDepth += 1;
          } else if (c === ']' || c === '}') {
            bDepth -= 1;
            pos += 1;
            if (bDepth <= 0) break;
            continue;
          }
          pos += 1;
        }
      } else {
        while (pos < len && !/[\s,\]\}]/.test(src.charAt(pos))) pos += 1;
      }
    }

    function parseValue(depth) {
      skipWsAndComments();
      if (pos >= len) return null;
      if (depth > 128) {
        var dId = MMF.uid('jerr');
        var dStart = pos;
        addWarning('error', 'JSON_MAX_DEPTH', 'Profundidad máxima de JSON alcanzada (subárbol omitido).', dStart, dId);
        skipBalancedJsonSubtree();
        var lcD = MMF.lineColFromOffset(refText, base + dStart);
        return {
          id: dId,
          type: 'json-null',
          value: null,
          raw: 'null',
          startOffset: base + dStart,
          endOffset: base + pos,
          line: lcD.line,
          col: lcD.col,
          repaired: true
        };
      }

      var ch = src.charAt(pos);
      if (ch === '{') return parseObject(depth + 1);
      if (ch === '[') return parseArray(depth + 1);
      if (ch === '"' || ch === "'") return parseString();
      if (ch === '<') {
        var rawXmlNode = tryParseRawXmlValue();
        if (rawXmlNode) return rawXmlNode;
      }
      if (ch === '-' && src.slice(pos + 1, pos + 9) === 'Infinity' && !isIdentChar(src.charAt(pos + 9))) {
        var nInfNode = parseLiteral('json-null', null, '-Infinity', 9);
        nInfNode.repaired = true;
        addWarning('warning', 'JSON_NONSTANDARD_LITERAL', 'Valor "-Infinity" no estándar en JSON normalizado a null.', nInfNode.startOffset - base, nInfNode.id);
        return nInfNode;
      }
      if (ch === '-' || ch === '+' || (ch >= '0' && ch <= '9') || (ch === '.' && src.charAt(pos + 1) >= '0' && src.charAt(pos + 1) <= '9')) return parseNumber();
      if (src.slice(pos, pos + 3) === 'NaN' && !isIdentChar(src.charAt(pos + 3))) {
        var nanNode = parseLiteral('json-null', null, 'NaN', 3);
        nanNode.repaired = true;
        addWarning('warning', 'JSON_NONSTANDARD_LITERAL', 'Valor "NaN" no estándar en JSON normalizado a null.', nanNode.startOffset - base, nanNode.id);
        return nanNode;
      }
      if (src.slice(pos, pos + 8) === 'Infinity' && !isIdentChar(src.charAt(pos + 8))) {
        var infNode = parseLiteral('json-null', null, 'Infinity', 8);
        infNode.repaired = true;
        addWarning('warning', 'JSON_NONSTANDARD_LITERAL', 'Valor "Infinity" no estándar en JSON normalizado a null.', infNode.startOffset - base, infNode.id);
        return infNode;
      }
      if (src.slice(pos, pos + 4) === 'true' && !isIdentChar(src.charAt(pos + 4))) {
        return parseLiteral('json-boolean', true, 'true', 4);
      }
      if (src.slice(pos, pos + 5) === 'false' && !isIdentChar(src.charAt(pos + 5))) {
        return parseLiteral('json-boolean', false, 'false', 5);
      }
      if (src.slice(pos, pos + 4) === 'null' && !isIdentChar(src.charAt(pos + 4))) {
        return parseLiteral('json-null', null, 'null', 4);
      }
      if (src.slice(pos, pos + 9) === 'undefined' && !isIdentChar(src.charAt(pos + 9))) {
        var uNode = parseLiteral('json-null', null, 'undefined', 9);
        uNode.repaired = true;
        addWarning('warning', 'JSON_UNDEFINED', 'Valor "undefined" normalizado a null.', uNode.startOffset - base, uNode.id);
        return uNode;
      }
      return null;
    }

    function parseLiteral(type, val, raw, length) {
      var id = MMF.uid('jlit');
      var start = pos;
      pos += length;
      var lc = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: type,
        value: val,
        raw: raw,
        startOffset: base + start,
        endOffset: base + pos,
        line: lc.line,
        col: lc.col,
        repaired: false
      };
    }

    function parseString() {
      var id = MMF.uid('jstr');
      var start = pos;
      var quote = src.charAt(pos);
      var repaired = false;
      pos += 1;
      var out = '';
      var chunkStart = pos;
      var closed = false;

      if (quote === "'") {
        repaired = true;
        addWarning('warning', 'JSON_SINGLE_QUOTE', 'Comilla simple en string JSON reparada a comilla doble.', start, id);
      }

      while (pos < len) {
        var ch = src.charAt(pos);
        if (ch === quote) {
          if (pos > chunkStart) out += src.slice(chunkStart, pos);
          pos += 1;
          closed = true;
          break;
        }
        if (ch === '\\') {
          if (pos > chunkStart) out += src.slice(chunkStart, pos);
          pos += 1;
          if (pos >= len) {
            chunkStart = pos;
            repaired = true;
            break;
          }
          var esc = src.charAt(pos);
          pos += 1;
          switch (esc) {
            case '"': out += '"'; break;
            case "'": out += "'"; break;
            case '\\': out += '\\'; break;
            case '/': out += '/'; break;
            case 'b': out += '\b'; break;
            case 'f': out += '\f'; break;
            case 'n': out += '\n'; break;
            case 'r': out += '\r'; break;
            case 't': out += '\t'; break;
            case 'u':
              var hex = src.slice(pos, pos + 4);
              if (/^[0-9a-fA-F]{4}$/.test(hex)) {
                out += String.fromCharCode(parseInt(hex, 16));
                pos += 4;
              } else {
                out += '\\u';
                repaired = true;
                addWarning('warning', 'JSON_INVALID_UNICODE', 'Escape Unicode "\\u' + hex + '" inválido en cadena JSON.', pos - 2, id);
              }
              break;
            default:
              out += esc;
              break;
          }
          chunkStart = pos;
          continue;
        }
        pos += 1;
      }

      if (!closed) {
        if (pos > chunkStart) out += src.slice(chunkStart, pos);
        repaired = true;
        addWarning('warning', 'JSON_UNCLOSED_STRING', 'Cadena JSON truncada sin comilla de cierre.', start, id);
      }

      var lc = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: 'json-string',
        value: out,
        raw: src.slice(start, pos),
        startOffset: base + start,
        endOffset: base + pos,
        line: lc.line,
        col: lc.col,
        repaired: repaired
      };
    }

    function parseNumber() {
      var id = MMF.uid('jnum');
      var start = pos;
      numStrictRe.lastIndex = pos;
      var m = numStrictRe.exec(src);
      var afterStrict = m ? src.charAt(pos + m[0].length) : '';
      if (m && !/[0-9.eE+-]/.test(afterStrict)) {
        pos += m[0].length;
        var raw = m[0];
        var lc = MMF.lineColFromOffset(refText, base + start);
        return {
          id: id,
          type: 'json-number',
          value: Number(raw),
          raw: raw,
          startOffset: base + start,
          endOffset: base + pos,
          line: lc.line,
          col: lc.col,
          repaired: false
        };
      }
      // Malformed number (e.g. just '-' or '012')
      numLooseRe.lastIndex = pos;
      var mLoose = numLooseRe.exec(src);
      var rawLoose = mLoose ? mLoose[0] : src.charAt(pos);
      pos += Math.max(1, rawLoose.length);
      var parsed = parseFloat(rawLoose);
      addWarning('warning', 'JSON_MALFORMED_NUMBER', 'Número JSON malformado "' + rawLoose + '".', start, id);
      var lcLoose = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: 'json-number',
        value: isNaN(parsed) ? 0 : parsed,
        raw: rawLoose,
        startOffset: base + start,
        endOffset: base + pos,
        line: lcLoose.line,
        col: lcLoose.col,
        repaired: true
      };
    }

    function parseUnquotedKey() {
      var id = MMF.uid('jkey');
      var start = pos;
      while (pos < len && /[A-Za-z0-9_$.-]/.test(src.charAt(pos))) {
        pos += 1;
      }
      var name = src.slice(start, pos);
      addWarning('warning', 'JSON_UNQUOTED_KEY', 'Clave JSON sin comillas "' + name + '".', start, id);
      var lc = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: 'json-string',
        value: name,
        raw: name,
        startOffset: base + start,
        endOffset: base + pos,
        line: lc.line,
        col: lc.col,
        repaired: true
      };
    }

    function tryParseRawXmlValue() {
      var start = pos;
      if (src.charAt(start) !== '<') return null;
      var nextCh = src.charAt(start + 1);
      if (!/[A-Za-z_?:!]/.test(nextCh)) return null;

      var cursor = start;
      var xmlDepth = 0;
      var seenRoot = false;

      while (cursor < len) {
        var lt = src.indexOf('<', cursor);
        if (lt === -1) break;

        if (src.slice(lt, lt + 4) === '<!--') {
          var endC = src.indexOf('-->', lt + 4);
          if (endC === -1) { cursor = len; break; }
          cursor = endC + 3;
          continue;
        }
        if (src.slice(lt, lt + 9) === '<![CDATA[') {
          var endCd = src.indexOf(']]>', lt + 9);
          if (endCd === -1) { cursor = len; break; }
          cursor = endCd + 3;
          continue;
        }
        if (src.slice(lt, lt + 2) === '<?') {
          var endPi = src.indexOf('?>', lt + 2);
          if (endPi === -1) { cursor = len; break; }
          cursor = endPi + 2;
          continue;
        }
        if (src.slice(lt, lt + 2) === '<!') {
          var endDecl = src.indexOf('>', lt + 2);
          if (endDecl === -1) { cursor = len; break; }
          cursor = endDecl + 1;
          continue;
        }
        if (src.slice(lt, lt + 2) === '</') {
          var endClose = src.indexOf('>', lt + 2);
          if (endClose === -1) { cursor = len; break; }
          xmlDepth -= 1;
          cursor = endClose + 1;
          if (seenRoot && xmlDepth <= 0) break;
          continue;
        }
        if (!/[A-Za-z_:]/.test(src.charAt(lt + 1))) {
          cursor = lt + 1;
          continue;
        }

        // Opening or self-closing element tag; respect quoted attribute values
        var k = lt + 1;
        var quoteCh = '';
        var lastNonWs = '';
        var foundGt = false;
        while (k < len) {
          var c = src.charAt(k);
          if (quoteCh) {
            if (c === quoteCh) quoteCh = '';
          } else if (c === '"' || c === "'") {
            quoteCh = c;
            lastNonWs = c;
          } else if (c === '>') {
            foundGt = true;
            break;
          } else if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') {
            lastNonWs = c;
          }
          k += 1;
        }
        if (!foundGt) {
          cursor = len;
          break;
        }

        seenRoot = true;
        cursor = k + 1;
        if (lastNonWs === '/') {
          if (xmlDepth === 0) break;
        } else {
          xmlDepth += 1;
        }
      }

      if (!seenRoot || xmlDepth !== 0) {
        return null;
      }

      pos = cursor;
      var rawXml = src.slice(start, pos);
      var id = MMF.uid('jstr');
      addWarning('warning', 'JSON_UNQUOTED_XML', 'XML sin comillas usado como valor JSON; tratado como bloque embebido.', start, id);
      var lc = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: 'json-string',
        value: rawXml,
        raw: rawXml,
        startOffset: base + start,
        endOffset: base + pos,
        line: lc.line,
        col: lc.col,
        repaired: true
      };
    }

    function parseObject(depth) {
      var id = MMF.uid('jobj');
      var start = pos;
      pos += 1; // skip '{'
      var entries = [];
      var repaired = false;

      while (pos < len) {
        var iterStart = pos;
        skipWsAndComments();
        if (pos >= len) {
          repaired = true;
          addWarning('warning', 'JSON_TRUNCATED_OBJECT', 'Objeto JSON truncado sin llave de cierre "}".', start, id);
          break;
        }
        if (src.charAt(pos) === '}') {
          pos += 1;
          break;
        }
        if (src.charAt(pos) === ',') {
          repaired = true;
          addWarning('warning', 'JSON_EXTRA_COMMA', 'Coma extra en objeto JSON.', pos, id);
          pos += 1;
          continue;
        }

        // Key
        var keyNode;
        var kCh = src.charAt(pos);
        if (kCh === '"' || kCh === "'") {
          keyNode = parseString();
        } else if (/[A-Za-z_$.]/.test(kCh)) {
          keyNode = parseUnquotedKey();
          repaired = true;
        } else {
          // Unexpected token inside object; advance to avoid infinite loop
          repaired = true;
          addWarning('error', 'JSON_UNEXPECTED_TOKEN', 'Token inesperado "' + src.charAt(pos) + '" en objeto JSON.', pos, id);
          pos += 1;
          continue;
        }

        skipWsAndComments();
        if (pos < len && src.charAt(pos) === ':') {
          pos += 1;
        } else {
          repaired = true;
          addWarning('warning', 'JSON_MISSING_COLON', 'Falta ":" tras la clave "' + keyNode.value + '".', pos, keyNode.id);
        }

        skipWsAndComments();
        var valNode = parseValue(depth);
        if (!valNode) {
          repaired = true;
          addWarning('warning', 'JSON_MISSING_VALUE', 'Valor faltante o truncado para la clave "' + keyNode.value + '".', pos, keyNode.id);
          var lcMiss = MMF.lineColFromOffset(refText, base + pos);
          valNode = {
            id: MMF.uid('jnull'),
            type: 'json-null',
            value: null,
            raw: 'null',
            startOffset: base + pos,
            endOffset: base + pos,
            line: lcMiss.line,
            col: lcMiss.col,
            repaired: true
          };
        }

        entries.push({
          id: MMF.uid('jent'),
          type: 'json-entry',
          key: keyNode.value,
          keyNode: keyNode,
          valueNode: valNode,
          startOffset: keyNode.startOffset,
          endOffset: valNode.endOffset,
          line: keyNode.line,
          col: keyNode.col
        });

        skipWsAndComments();
        if (pos >= len) {
          repaired = true;
          addWarning('warning', 'JSON_TRUNCATED_OBJECT', 'Objeto JSON truncado sin llave de cierre "}".', start, id);
          break;
        }
        var nextCh = src.charAt(pos);
        if (nextCh === ',') {
          var commaPos = pos;
          pos += 1;
          skipWsAndComments();
          if (pos < len && src.charAt(pos) === '}') {
            repaired = true;
            addWarning('warning', 'JSON_TRAILING_COMMA', 'Coma final (trailing comma) eliminada en objeto JSON.', commaPos, id);
            pos += 1;
            break;
          }
        } else if (nextCh === '}') {
          pos += 1;
          break;
        } else {
          // Missing comma between entries
          repaired = true;
          addWarning('warning', 'JSON_MISSING_COMMA', 'Falta "," entre propiedades del objeto JSON.', pos, id);
        }

        if (pos <= iterStart) pos = iterStart + 1;
      }

      var lc = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: 'json-object',
        entries: entries,
        startOffset: base + start,
        endOffset: base + pos,
        line: lc.line,
        col: lc.col,
        repaired: repaired
      };
    }

    function parseArray(depth) {
      var id = MMF.uid('jarr');
      var start = pos;
      pos += 1; // skip '['
      var items = [];
      var repaired = false;

      while (pos < len) {
        var iterStart = pos;
        skipWsAndComments();
        if (pos >= len) {
          repaired = true;
          addWarning('warning', 'JSON_TRUNCATED_ARRAY', 'Array JSON truncado sin corchete de cierre "]".', start, id);
          break;
        }
        if (src.charAt(pos) === ']') {
          pos += 1;
          break;
        }
        if (src.charAt(pos) === '}') {
          repaired = true;
          addWarning('warning', 'JSON_TRUNCATED_ARRAY', 'Array JSON sin corchete de cierre "]" antes de "}".', start, id);
          break;
        }
        if (src.charAt(pos) === ',') {
          repaired = true;
          addWarning('warning', 'JSON_EXTRA_COMMA', 'Coma extra en array JSON.', pos, id);
          pos += 1;
          continue;
        }

        var item = parseValue(depth);
        if (!item) {
          repaired = true;
          addWarning('error', 'JSON_UNEXPECTED_TOKEN', 'Token inesperado "' + src.charAt(pos) + '" en array JSON.', pos, id);
          pos += 1;
          continue;
        }
        items.push(item);

        skipWsAndComments();
        if (pos >= len) {
          repaired = true;
          addWarning('warning', 'JSON_TRUNCATED_ARRAY', 'Array JSON truncado sin corchete de cierre "]".', start, id);
          break;
        }
        var nextCh = src.charAt(pos);
        if (nextCh === ',') {
          var commaPos = pos;
          pos += 1;
          skipWsAndComments();
          if (pos < len && src.charAt(pos) === ']') {
            repaired = true;
            addWarning('warning', 'JSON_TRAILING_COMMA', 'Coma final (trailing comma) eliminada en array JSON.', commaPos, id);
            pos += 1;
            break;
          }
        } else if (nextCh === ']') {
          pos += 1;
          break;
        } else if (nextCh === '}') {
          repaired = true;
          addWarning('warning', 'JSON_TRUNCATED_ARRAY', 'Array JSON sin corchete de cierre "]" antes de "}".', start, id);
          break;
        } else {
          repaired = true;
          addWarning('warning', 'JSON_MISSING_COMMA', 'Falta "," entre elementos del array JSON.', pos, id);
        }

        if (pos <= iterStart) pos = iterStart + 1;
      }

      var lc = MMF.lineColFromOffset(refText, base + start);
      return {
        id: id,
        type: 'json-array',
        items: items,
        startOffset: base + start,
        endOffset: base + pos,
        line: lc.line,
        col: lc.col,
        repaired: repaired
      };
    }

    function isIdentChar(c) {
      return c ? /[A-Za-z0-9_$]/.test(c) : false;
    }

    skipWsAndComments();
    var ast = parseValue(0);

    if (!stopAtEnd) {
      skipWsAndComments();
      if (pos < len && ast) {
        addWarning('warning', 'JSON_TRAILING_CONTENT', 'Contenido adicional tras el final del JSON.', pos, ast.id);
      }
    }

    return {
      ast: ast,
      warnings: warnings,
      endOffset: base + pos,
      valid: Boolean(ast && !hasErrors && warnings.length === 0)
    };
  };
})(window);
