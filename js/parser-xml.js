(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Tolerant stack-based XML parser.
   * Never throws on malformed or truncated XML; collects warnings with offsets.
   */
  MMF.parseXml = function (text, baseOffset, fullText) {
    var src = String(text || '');
    var base = baseOffset || 0;
    var refText = typeof fullText === 'string' ? fullText : src;
    var len = src.length;
    var pos = 0;

    var rootChildren = [];
    var warnings = [];
    var stack = [{ tag: '__root__', children: rootChildren }];
    var MAX_XML_DEPTH = 128;
    var skipDepth = 0;

    function addWarning(severity, code, message, localOffset, nodeId) {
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

    function currentParent() {
      return stack[stack.length - 1];
    }

    function checkUnescapedAmpersands(rawStr, startOffset, nodeId) {
      if (!rawStr || rawStr.indexOf('&') === -1) return false;
      var badFound = false;
      var re = /&(?!(?:#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_\u00C0-\u02FF\u0370-\u1FFF][A-Za-z0-9_.:-\u00B7-\u02FF\u0370-\u1FFF]*);)/g;
      var m;
      while ((m = re.exec(rawStr)) !== null) {
        badFound = true;
        addWarning(
          'warning',
          'XML_UNESCAPED_AMP',
          'Carácter "&" sin escapar en XML (se recomienda "&amp;").',
          startOffset + m.index,
          nodeId
        );
        break;
      }
      return badFound;
    }

    function isNameStart(ch) {
      if (!ch) return false;
      var c = ch.charCodeAt(0);
      return (
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        c === 95 ||
        c === 58 ||
        (c >= 0xC0 && c !== 0xD7 && c !== 0xF7 && c <= 0xD7FF)
      );
    }

    function isNameChar(ch) {
      if (!ch) return false;
      var c = ch.charCodeAt(0);
      return (
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57) ||
        c === 95 ||
        c === 58 ||
        c === 46 ||
        c === 45 ||
        (c >= 0xB7 && c !== 0xD7 && c !== 0xF7 && c <= 0xD7FF)
      );
    }

    function isWsChar(ch) {
      if (!ch) return false;
      var c = ch.charCodeAt(0);
      return c === 32 || c === 9 || c === 10 || c === 13;
    }

    while (pos < len) {
      var lt = src.indexOf('<', pos);
      if (lt === -1) {
        if (skipDepth === 0) {
          var tail = src.slice(pos);
          if (tail.trim().length > 0) {
            var tailNode = makeTextNode(tail, pos, len);
            currentParent().children.push(tailNode);
            checkUnescapedAmpersands(tail, pos, tailNode.id);
          }
        }
        break;
      }

      if (lt > pos) {
        if (skipDepth === 0) {
          var textChunk = src.slice(pos, lt);
          if (textChunk.trim().length > 0) {
            var tNode = makeTextNode(textChunk, pos, lt);
            currentParent().children.push(tNode);
            checkUnescapedAmpersands(textChunk, pos, tNode.id);
          }
        }
        pos = lt;
      }

      // Now src[pos] === '<'
      // Fast-skip mode when inside an over-deep XML subtree (> MAX_XML_DEPTH)
      if (skipDepth > 0) {
        if (src.slice(pos, pos + 4) === '<!--') {
          var ecS = src.indexOf('-->', pos + 4);
          pos = ecS === -1 ? len : ecS + 3;
          continue;
        }
        if (src.slice(pos, pos + 9) === '<![CDATA[') {
          var ecdS = src.indexOf(']]>', pos + 9);
          pos = ecdS === -1 ? len : ecdS + 3;
          continue;
        }
        if (src.slice(pos, pos + 2) === '<?') {
          var epiS = src.indexOf('?>', pos + 2);
          pos = epiS === -1 ? len : epiS + 2;
          continue;
        }
        if (src.slice(pos, pos + 2) === '<!') {
          var edtS = findTagCloseSkippingQuotes(src, pos + 2);
          pos = edtS === -1 ? len : edtS + 1;
          continue;
        }
        if (src.slice(pos, pos + 2) === '</') {
          var ecGt = src.indexOf('>', pos + 2);
          pos = ecGt === -1 ? len : ecGt + 1;
          skipDepth -= 1;
          continue;
        }
        if (pos + 1 < len && isNameStart(src.charAt(pos + 1))) {
          var eoGt = findTagCloseSkippingQuotes(src, pos + 1);
          if (eoGt === -1) { pos = len; break; }
          if (src.charAt(eoGt - 1) !== '/') skipDepth += 1;
          pos = eoGt + 1;
          continue;
        }
        pos += 1;
        continue;
      }
      // 1. Comment <!-- ... -->
      if (src.slice(pos, pos + 4) === '<!--') {
        var endComment = src.indexOf('-->', pos + 4);
        var commentContent;
        var commentEnd;
        var commentRepaired = false;
        if (endComment === -1) {
          commentContent = src.slice(pos + 4);
          commentEnd = len;
          commentRepaired = true;
          var cId = MMF.uid('xmlc');
          addWarning('warning', 'XML_UNCLOSED_COMMENT', 'Comentario XML sin cerrar ("-->").', pos, cId);
          currentParent().children.push(makeSimpleNode('xml-comment', commentContent, pos, commentEnd, cId, true));
        } else {
          commentContent = src.slice(pos + 4, endComment);
          commentEnd = endComment + 3;
          currentParent().children.push(makeSimpleNode('xml-comment', commentContent, pos, commentEnd, MMF.uid('xmlc'), false));
        }
        pos = commentEnd;
        continue;
      }

      // 2. CDATA <![CDATA[ ... ]]>
      if (src.slice(pos, pos + 9) === '<![CDATA[') {
        var endCdata = src.indexOf(']]>', pos + 9);
        var cdataContent;
        var cdataEnd;
        var cdataRepaired = false;
        var cdId = MMF.uid('cdata');
        if (endCdata === -1) {
          cdataContent = src.slice(pos + 9);
          cdataEnd = len;
          cdataRepaired = true;
          addWarning('warning', 'XML_UNCLOSED_CDATA', 'Sección CDATA sin cerrar ("]]>").', pos, cdId);
        } else {
          cdataContent = src.slice(pos + 9, endCdata);
          cdataEnd = endCdata + 3;
        }
        var lcCd = MMF.lineColFromOffset(refText, base + pos);
        currentParent().children.push({
          id: cdId,
          type: 'xml-cdata',
          text: cdataContent,
          raw: src.slice(pos, cdataEnd),
          startOffset: base + pos,
          endOffset: base + cdataEnd,
          line: lcCd.line,
          col: lcCd.col,
          repaired: cdataRepaired
        });
        pos = cdataEnd;
        continue;
      }

      // 3. Processing instruction <?...?>
      if (src.slice(pos, pos + 2) === '<?') {
        var endPi = src.indexOf('?>', pos + 2);
        var piEnd = endPi === -1 ? len : endPi + 2;
        var piId = MMF.uid('xmlpi');
        var piText = endPi === -1 ? src.slice(pos + 2) : src.slice(pos + 2, endPi);
        var isDecl = /^xml(\s|$)/i.test(piText);
        if (endPi === -1) {
          addWarning('warning', 'XML_UNCLOSED_PI', 'Instrucción XML sin cerrar ("?>").', pos, piId);
        }
        currentParent().children.push(
          makeSimpleNode(isDecl ? 'xml-decl' : 'xml-pi', piText.trim(), pos, piEnd, piId, endPi === -1)
        );
        pos = piEnd;
        continue;
      }

      // 4. DOCTYPE / <!...>
      if (src.slice(pos, pos + 2) === '<!') {
        var dtEnd = findTagCloseSkippingQuotes(src, pos + 2);
        var dtClose = dtEnd === -1 ? len : dtEnd + 1;
        var dtId = MMF.uid('xmldt');
        if (dtEnd === -1) {
          addWarning('warning', 'XML_UNCLOSED_DOCTYPE', 'Declaración <!...> sin cerrar.', pos, dtId);
        }
        currentParent().children.push(
          makeSimpleNode('xml-doctype', src.slice(pos + 2, dtEnd === -1 ? len : dtEnd).trim(), pos, dtClose, dtId, dtEnd === -1)
        );
        pos = dtClose;
        continue;
      }

      // 5. Closing tag </name>
      if (src.slice(pos, pos + 2) === '</') {
        var cPos = pos + 2;
        while (cPos < len && isWsChar(src.charAt(cPos))) cPos++;
        var nameStart = cPos;
        while (cPos < len && isNameChar(src.charAt(cPos))) cPos++;
        var closeName = src.slice(nameStart, cPos);
        var gt = src.indexOf('>', cPos);
        var closeEnd = gt === -1 ? len : gt + 1;

        if (!closeName) {
          addWarning('warning', 'XML_MALFORMED_CLOSE', 'Etiqueta de cierre XML malformada.', pos, null);
          pos = Math.max(pos + 2, closeEnd);
          continue;
        }

        // Find matching element in stack
        var matchIdx = -1;
        for (var s = stack.length - 1; s >= 1; s--) {
          if (stack[s].tag === closeName) {
            matchIdx = s;
            break;
          }
        }
        if (matchIdx === -1) {
          // Case-insensitive fallback check
          for (var s2 = stack.length - 1; s2 >= 1; s2--) {
            if (stack[s2].tag.toLowerCase() === closeName.toLowerCase()) {
              matchIdx = s2;
              break;
            }
          }
        }

        if (matchIdx === -1) {
          var orphanId = MMF.uid('xmlerr');
          addWarning(
            'error',
            'XML_ORPHAN_CLOSE_TAG',
            'Etiqueta de cierre </' + closeName + '> sin etiqueta de apertura correspondiente.',
            pos,
            orphanId
          );
          var lcOrph = MMF.lineColFromOffset(refText, base + pos);
          currentParent().children.push({
            id: orphanId,
            type: 'xml-orphan-close',
            tag: closeName,
            raw: src.slice(pos, closeEnd),
            startOffset: base + pos,
            endOffset: base + closeEnd,
            line: lcOrph.line,
            col: lcOrph.col,
            repaired: true
          });
        } else {
          // Auto-close any unclosed intermediate elements
          while (stack.length - 1 > matchIdx) {
            var unclosed = stack.pop();
            unclosed.repaired = true;
            unclosed.endOffset = base + pos;
            addWarning(
              'warning',
              'XML_UNCLOSED_TAG',
              'Etiqueta <' + unclosed.tag + '> sin cierre explícito (cerrada automáticamente antes de </' + closeName + '> ).',
              unclosed.startOffset - base,
              unclosed.id
            );
          }
          var closedEl = stack.pop();
          closedEl.endOffset = base + closeEnd;
        }
        pos = closeEnd;
        continue;
      }

      // 6. Opening tag <name ...>
      var oPos = pos + 1;
      if (oPos < len && isNameStart(src.charAt(oPos))) {
        var tagStart = oPos;
        while (oPos < len && isNameChar(src.charAt(oPos))) oPos++;
        var tagName = src.slice(tagStart, oPos);
        var elId = MMF.uid('xml');
        var attrs = [];
        var selfClosing = false;
        var tagMalformed = false;

        // Parse attributes until '>' or '/>' or EOF or unexpected '<'
        while (oPos < len) {
          while (oPos < len && isWsChar(src.charAt(oPos))) oPos++;
          if (oPos >= len) {
            tagMalformed = true;
            break;
          }
          var ch = src.charAt(oPos);
          if (ch === '>') {
            oPos += 1;
            break;
          }
          if (ch === '/' && src.charAt(oPos + 1) === '>') {
            selfClosing = true;
            oPos += 2;
            break;
          }
          if (ch === '<') {
            tagMalformed = true;
            addWarning('warning', 'XML_UNCLOSED_OPEN_TAG', 'Etiqueta de apertura <' + tagName + '> truncada antes de ">".', pos, elId);
            break;
          }
          if (ch === '/') {
            // Stray slash inside tag
            oPos += 1;
            continue;
          }

          // Attribute name
          var aStart = oPos;
          if (isNameStart(ch)) {
            while (oPos < len && isNameChar(src.charAt(oPos))) oPos++;
            var attrName = src.slice(aStart, oPos);
            while (oPos < len && isWsChar(src.charAt(oPos))) oPos++;
            var attrVal = '';
            var rawAttrVal = '';
            var quote = '"';
            var valOffset = oPos;

            if (oPos < len && src.charAt(oPos) === '=') {
              oPos += 1;
              while (oPos < len && isWsChar(src.charAt(oPos))) oPos++;
              valOffset = oPos;
              if (oPos < len && (src.charAt(oPos) === '"' || src.charAt(oPos) === "'")) {
                quote = src.charAt(oPos);
                oPos += 1;
                valOffset = oPos;
                var vStart = oPos;
                var hasUnescapedLt = false;
                while (oPos < len && src.charAt(oPos) !== quote) {
                  if (src.charAt(oPos) === '<') {
                    var nextQ = src.indexOf(quote, oPos + 1);
                    var between = nextQ !== -1 ? src.slice(oPos, nextQ) : '';
                    if (nextQ !== -1 && !/^<(?:\/[A-Za-z_:]|!|\?|[A-Za-z_:][A-Za-z0-9_.:-]*(?:[\s>]|\/?>))/.test(between)) {
                      hasUnescapedLt = true;
                      oPos += 1;
                      continue;
                    }
                    break;
                  }
                  oPos += 1;
                }
                rawAttrVal = src.slice(vStart, oPos);
                attrVal = MMF.unescapeXmlEntities(rawAttrVal);
                if (hasUnescapedLt) {
                  addWarning('warning', 'XML_UNESCAPED_LT', 'Carácter "<" sin escapar en atributo "' + attrName + '".', valOffset, elId);
                }
                if (oPos < len && src.charAt(oPos) === quote) {
                  oPos += 1;
                } else {
                  tagMalformed = true;
                  addWarning('warning', 'XML_UNCLOSED_ATTR', 'Valor de atributo "' + attrName + '" sin comilla de cierre.', valOffset, elId);
                }
              } else {
                // Unquoted attribute value
                var uvStart = oPos;
                while (oPos < len && !isWsChar(src.charAt(oPos)) && src.charAt(oPos) !== '>' && !(src.charAt(oPos) === '/' && src.charAt(oPos + 1) === '>')) {
                  oPos += 1;
                }
                rawAttrVal = src.slice(uvStart, oPos);
                attrVal = MMF.unescapeXmlEntities(rawAttrVal);
                quote = '';
                addWarning('warning', 'XML_UNQUOTED_ATTR', 'Atributo "' + attrName + '" sin comillas.', uvStart, elId);
              }
              checkUnescapedAmpersands(rawAttrVal, valOffset, elId);
            } else {
              // Boolean-like attribute without '='
              attrVal = '';
              rawAttrVal = '';
              addWarning('warning', 'XML_ATTR_NO_VALUE', 'Atributo "' + attrName + '" sin valor.', aStart, elId);
            }

            var lcAttr = MMF.lineColFromOffset(refText, base + aStart);
            attrs.push({
              id: MMF.uid('attr'),
              type: 'xml-attr',
              name: attrName,
              value: attrVal,
              rawValue: rawAttrVal,
              quote: quote || '"',
              startOffset: base + aStart,
              endOffset: base + oPos,
              line: lcAttr.line,
              col: lcAttr.col
            });
          } else {
            // Unexpected char inside tag; advance safely
            oPos += 1;
          }
        }

        if (tagMalformed && oPos >= len) {
          addWarning('warning', 'XML_TRUNCATED_TAG', 'Etiqueta <' + tagName + '> truncada al final.', pos, elId);
        }

        if (stack.length > MAX_XML_DEPTH) {
          addWarning(
            'error',
            'XML_MAX_DEPTH',
            'Profundidad máxima de XML alcanzada (subárbol omitido).',
            pos,
            elId
          );
          if (currentParent() && currentParent().tag !== '__root__') {
            currentParent().repaired = true;
          }
          if (!selfClosing && !tagMalformed) {
            skipDepth = 1;
          }
          pos = Math.max(pos + 1, oPos);
          continue;
        }

        var preserveSp = false;
        for (var ai = 0; ai < attrs.length; ai++) {
          if (attrs[ai].name === 'xml:space' && attrs[ai].value === 'preserve') {
            preserveSp = true;
            break;
          }
        }
        var lcEl = MMF.lineColFromOffset(refText, base + pos);
        var elNode = {
          id: elId,
          type: 'xml-element',
          tag: tagName,
          attributes: attrs,
          children: [],
          selfClosing: selfClosing,
          preserveSpace: preserveSp,
          startOffset: base + pos,
          endOffset: base + oPos,
          line: lcEl.line,
          col: lcEl.col,
          repaired: tagMalformed
        };

        currentParent().children.push(elNode);
        if (!selfClosing && !tagMalformed) {
          stack.push(elNode);
        }
        pos = Math.max(pos + 1, oPos);
        continue;
      }

      // Stray '<' not starting a valid tag; treat as text up to next '<'
      var nextLt = src.indexOf('<', pos + 1);
      var strayEnd = nextLt === -1 ? len : nextLt;
      var strayText = src.slice(pos, strayEnd);
      var strayNode = makeTextNode(strayText, pos, strayEnd);
      strayNode.repaired = true;
      currentParent().children.push(strayNode);
      addWarning('warning', 'XML_STRAY_LT', 'Carácter "<" suelto interpretado como texto.', pos, strayNode.id);
      pos = strayEnd;
    }

    // Close any unclosed tags at EOF (truncated XML)
    while (stack.length > 1) {
      var remaining = stack.pop();
      remaining.repaired = true;
      remaining.endOffset = base + len;
      addWarning(
        'warning',
        'XML_TRUNCATED_EOF',
        'Etiqueta <' + remaining.tag + '> sin etiqueta de cierre al final del documento.',
        remaining.startOffset - base,
        remaining.id
      );
    }

    function makeTextNode(rawText, startOff, endOff) {
      var id = MMF.uid('xmlt');
      var lc = MMF.lineColFromOffset(refText, base + startOff);
      return {
        id: id,
        type: 'xml-text',
        text: MMF.unescapeXmlEntities(rawText),
        rawText: rawText,
        startOffset: base + startOff,
        endOffset: base + endOff,
        line: lc.line,
        col: lc.col,
        repaired: false
      };
    }

    function makeSimpleNode(type, textVal, startOff, endOff, id, repaired) {
      var lc = MMF.lineColFromOffset(refText, base + startOff);
      return {
        id: id || MMF.uid('xmln'),
        type: type,
        text: textVal,
        raw: src.slice(startOff, endOff),
        startOffset: base + startOff,
        endOffset: base + endOff,
        line: lc.line,
        col: lc.col,
        repaired: !!repaired
      };
    }

    function findTagCloseSkippingQuotes(s, start) {
      var q = null;
      var bracketDepth = 0;
      for (var i = start; i < s.length; i++) {
        var c = s.charAt(i);
        if (q) {
          if (c === q) q = null;
        } else {
          if (c === '"' || c === "'") q = c;
          else if (c === '[') bracketDepth += 1;
          else if (c === ']' && bracketDepth > 0) bracketDepth -= 1;
          else if (c === '>' && bracketDepth === 0) return i;
        }
      }
      return -1;
    }

    return {
      rootNodes: rootChildren,
      warnings: warnings,
      endOffset: base + len
    };
  };
})(window);
