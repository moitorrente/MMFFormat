(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Unified mixed-trace parser.
   * Segments raw text into XML, JSON, HTTP header blocks, and log/plain-text lines,
   * then recursively resolves embedded XML/JSON/URL-encoded/QueryString/Base64 payloads
   * and builds unified hybrid paths (XPath / JSONPath / Hybrid) + node lookup map.
   */
  MMF.parseTrace = function (rawText, options) {
    MMF.resetUid();
    var opts = options || {};
    var text = typeof rawText === 'string' ? rawText : String(rawText || '');
    var warnings = [];
    var segments = [];
    var trimmed = text.trim();

    if (!trimmed) {
      return {
        rawText: text,
        detectedFormat: 'Vacío',
        segments: [],
        allNodes: [],
        nodeMap: {},
        warnings: [],
        stats: {
          bytes: 0,
          lines: 0,
          nodeCount: 0,
          maxDepth: 0,
          embeddedCount: 0,
          base64Count: 0,
          xmlCount: 0,
          jsonCount: 0,
          httpCount: 0,
          logCount: 0,
          kvCount: 0,
          csvCount: 0,
          sqlCount: 0,
          stackCount: 0
        }
      };
    }

    var detectedFormat = 'Mixto';

    var leadingWs = text.length - text.replace(/^\s+/, '').length;

    // Fast path: explicit fixed-width override
    if (opts.fixedWidths) {
      var forcedFw = MMF.decoders.tryParseFixedWidth(trimmed, {
        widths: opts.fixedWidths === 'auto' ? null : opts.fixedWidths,
        strict: false
      });
      if (forcedFw) {
        detectedFormat = 'Ancho fijo';
        var lcForcedFw = MMF.lineColFromOffset(text, leadingWs);
        segments.push({
          id: MMF.uid('csvb'),
          type: 'csv-block',
          delimiter: 'fixed',
          fixedWidths: forcedFw.fixedWidths,
          hasHeader: forcedFw.hasHeader,
          headers: forcedFw.headers,
          headerRow: forcedFw.headerRow,
          rows: forcedFw.rows,
          audit: forcedFw.audit,
          rawText: trimmed,
          startOffset: leadingWs,
          endOffset: text.length,
          line: lcForcedFw.line,
          col: lcForcedFw.col
        });
      }
    }

    // Fast path: check if entire input is pure JSON or pure XML
    if (segments.length === 0 && MMF.decoders.looksLikeJsonStart(trimmed)) {
      var pureJson = MMF.parseJson(trimmed, leadingWs, text, false);
      // Treat as pure JSON if it consumes almost all input (or single truncated JSON block)
      if (pureJson.ast && (pureJson.endOffset - leadingWs >= trimmed.length * 0.92 || pureJson.ast.repaired)) {
        // Make sure there isn't a separate trailing block after valid JSON
        var afterPure = text.slice(pureJson.endOffset).trim();
        if (!afterPure) {
          detectedFormat = 'JSON';
          var lcPureJ = MMF.lineColFromOffset(text, leadingWs);
          var jSeg = {
            id: MMF.uid('seg'),
            type: 'json-block',
            ast: pureJson.ast,
            startOffset: leadingWs,
            endOffset: text.length,
            line: lcPureJ.line,
            col: lcPureJ.col
          };
          segments.push(jSeg);
          warnings = warnings.concat(pureJson.warnings);
        }
      }
    }

    if (segments.length === 0 && MMF.decoders.looksLikeXmlStart(trimmed)) {
      var pureXml = MMF.parseXml(trimmed, leadingWs, text);
      var hasRootEl = pureXml.rootNodes.some(function (n) {
        return n.type === 'xml-element';
      });
      // Ensure there is no trailing non-XML text after closing root element
      if (hasRootEl && !hasTrailingNonXmlBlock(pureXml.rootNodes)) {
        detectedFormat = 'XML';
        var lcPureX = MMF.lineColFromOffset(text, leadingWs);
        var xSeg = {
          id: MMF.uid('seg'),
          type: 'xml-block',
          rootNodes: pureXml.rootNodes,
          startOffset: leadingWs,
          endOffset: text.length,
          line: lcPureX.line,
          col: lcPureX.col
        };
        segments.push(xSeg);
        warnings = warnings.concat(pureXml.warnings);
      }
    }

    if (segments.length === 0 && MMF.decoders.detectBase64Binary) {
      var pureB64Bin = MMF.decoders.detectBase64Binary(trimmed);
      if (pureB64Bin) {
        detectedFormat = 'Base64 (' + pureB64Bin.binaryLabel + ')';
        var lcPureB64 = MMF.lineColFromOffset(text, leadingWs);
        segments.push({
          id: MMF.uid('b64blk'),
          type: 'base64-binary-block',
          key: 'documento',
          base64Candidate: pureB64Bin,
          rawText: trimmed,
          startOffset: leadingWs,
          endOffset: text.length,
          line: lcPureB64.line,
          col: lcPureB64.col
        });
      }
    }

    if (segments.length === 0) {
      var pureStack = MMF.decoders.tryParseStackTrace(trimmed);
      if (pureStack) {
        detectedFormat = 'Stack Trace';
        var lcPureStk = MMF.lineColFromOffset(text, leadingWs);
        segments.push({
          id: MMF.uid('stkb'),
          type: 'stacktrace-block',
          runtime: pureStack.runtime,
          exceptionType: pureStack.exceptionType,
          message: pureStack.message,
          rootCause: pureStack.rootCause,
          sections: pureStack.sections,
          totalFrames: pureStack.totalFrames,
          appFrameCount: pureStack.appFrameCount,
          frameworkFrameCount: pureStack.frameworkFrameCount,
          rawText: pureStack.rawText,
          startOffset: leadingWs,
          endOffset: text.length,
          line: lcPureStk.line,
          col: lcPureStk.col
        });
      }
    }

    if (segments.length === 0 && /^(?:--|\/\*|(?:SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|CALL|EXEC|EXECUTE)\b)/i.test(trimmed)) {
      var pureSqlBlk = readSqlBlock(text, leadingWs);
      if (pureSqlBlk && !text.slice(pureSqlBlk.nextPos).trim()) {
        detectedFormat = 'SQL';
        segments.push(pureSqlBlk.segment);
      }
    }

    if (segments.length === 0 && !isHttpStartLine(trimmed) && !MMF.decoders.tryParseKeyValueList(trimmed)) {
      var pureCsv = MMF.decoders.tryParseCsv(trimmed, { minRows: 1 });
      if (pureCsv) {
        detectedFormat = pureCsv.delimiter === '\t' ? 'TSV' : 'CSV';
        var lcPureCsv = MMF.lineColFromOffset(text, leadingWs);
        segments.push({
          id: MMF.uid('csvb'),
          type: 'csv-block',
          delimiter: pureCsv.delimiter,
          fixedWidths: pureCsv.fixedWidths || null,
          hasHeader: pureCsv.hasHeader,
          headers: pureCsv.headers,
          headerRow: pureCsv.headerRow,
          rows: pureCsv.rows,
          audit: pureCsv.audit,
          rawText: trimmed,
          startOffset: leadingWs,
          endOffset: text.length,
          line: lcPureCsv.line,
          col: lcPureCsv.col
        });
      }
    }

    if (segments.length === 0 && !isHttpStartLine(trimmed) && !MMF.decoders.tryParseKeyValueList(trimmed)) {
      var pureFw = MMF.decoders.tryParseFixedWidth(trimmed, { strict: true });
      if (pureFw) {
        detectedFormat = 'Ancho fijo';
        var lcPureFw = MMF.lineColFromOffset(text, leadingWs);
        segments.push({
          id: MMF.uid('csvb'),
          type: 'csv-block',
          delimiter: 'fixed',
          fixedWidths: pureFw.fixedWidths,
          hasHeader: pureFw.hasHeader,
          headers: pureFw.headers,
          headerRow: pureFw.headerRow,
          rows: pureFw.rows,
          audit: pureFw.audit,
          rawText: trimmed,
          startOffset: leadingWs,
          endOffset: text.length,
          line: lcPureFw.line,
          col: lcPureFw.col
        });
      }
    }

    // General mixed-trace segmentation
    if (segments.length === 0) {
      var segResult = segmentMixedTrace(text);
      segments = segResult.segments;
      warnings = warnings.concat(segResult.warnings);
      detectedFormat = inferTraceFormatLabel(segments);
    }

    // Recursive embedded detection & path/node indexing
    var nodeMap = {};
    var allNodes = [];
    var embedStats = { embeddedCount: 0, base64Count: 0, maxDepth: 0 };
    var currentEmbedDepth = 0;

    for (var s = 0; s < segments.length; s++) {
      indexSegment(segments[s], null, 0, '');
    }

    // Sort warnings by offset
    warnings.sort(function (a, b) {
      return (a.offset || 0) - (b.offset || 0);
    });

    var stats = computeBasicStats(text, segments, allNodes, embedStats);

    return {
      rawText: text,
      detectedFormat: detectedFormat,
      segments: segments,
      allNodes: allNodes,
      nodeMap: nodeMap,
      warnings: warnings,
      stats: stats
    };

    function hasTrailingNonXmlBlock(rootNodes) {
      // If the last root node is xml-text containing JSON, HTTP, KV, or CSV, it's mixed, not pure XML
      if (!rootNodes || rootNodes.length === 0) return false;
      var last = rootNodes[rootNodes.length - 1];
      if (last.type === 'xml-text') {
        var t = (last.text || '').trim();
        if (
          MMF.decoders.looksLikeJsonStart(t) ||
          /^(HTTP\/\d|GET |POST |PUT |DELETE |PATCH )/m.test(t) ||
          !!MMF.decoders.tryParseStackTrace(t) ||
          !!MMF.decoders.tryParseSql(t) ||
          !!MMF.decoders.tryParseCsv(t, { minRows: 1 }) ||
          !!MMF.decoders.tryParseKeyValueList(t)
        ) {
          return true;
        }
      }
      return false;
    }

    function registerNode(node, parentId, depth, xpath, jsonPath, hybridPath) {
      node.parentId = parentId || null;
      node.depth = depth;
      node.xpath = xpath || '';
      node.jsonPath = jsonPath || '';
      node.hybridPath = hybridPath || xpath || jsonPath || '/';
      nodeMap[node.id] = node;
      allNodes.push(node);
      if (depth > embedStats.maxDepth) embedStats.maxDepth = depth;
    }

    function indexSegment(seg, parentId, depth, baseHybrid) {
      if (!seg) return;
      if (seg.type === 'base64-binary-block') {
        embedStats.base64Count += 1;
        registerNode(seg, parentId, depth, '', '', baseHybrid || ('Base64 ' + (seg.base64Candidate && seg.base64Candidate.binaryLabel || '')));
        return;
      }
      if (seg.type === 'xml-block') {
        registerNode(seg, parentId, depth, '/', '', baseHybrid || 'XML');
        for (var i = 0; i < seg.rootNodes.length; i++) {
          indexXmlNode(seg.rootNodes[i], seg.id, depth + 1, '', baseHybrid, 0);
        }
      } else if (seg.type === 'json-block') {
        registerNode(seg, parentId, depth, '', '$', baseHybrid || 'JSON');
        if (seg.ast) {
          indexJsonNode(seg.ast, seg.id, depth + 1, '$', baseHybrid ? baseHybrid + ' -> $' : '$');
        }
      } else if (seg.type === 'http-block') {
        registerNode(seg, parentId, depth, '', '', 'HTTP');
        for (var h = 0; h < seg.headers.length; h++) {
          var hdr = seg.headers[h];
          registerNode(hdr, seg.id, depth + 1, '', '', 'HTTP/' + hdr.name);
          attachEmbeddedIfAny(hdr, hdr.value, { encoding: 'plain', sourceType: 'http-header' }, depth + 1, hdr.hybridPath);
        }
      } else if (seg.type === 'log-line') {
        registerNode(seg, parentId, depth, '', '', 'LOG:L' + seg.line);
        if (seg.kvPairs) {
          for (var k = 0; k < seg.kvPairs.length; k++) {
            var kv = seg.kvPairs[k];
            registerNode(kv, seg.id, depth + 1, '', '', 'LOG:L' + seg.line + '.' + kv.key);
            attachEmbeddedIfAny(kv, kv.value, { encoding: 'plain', sourceType: 'log-kv' }, depth + 1, kv.hybridPath);
          }
        }
      } else if (seg.type === 'kv-block') {
        registerNode(seg, parentId, depth, '', '', baseHybrid || 'KV');
        if (seg.pairs) {
          for (var kvIdx = 0; kvIdx < seg.pairs.length; kvIdx++) {
            var kvp = seg.pairs[kvIdx];
            var kvHyb = (baseHybrid ? baseHybrid + '.' : 'KV.') + kvp.key;
            registerNode(kvp, seg.id, depth + 1, '', '', kvHyb);
            attachEmbeddedIfAny(kvp, kvp.value, { encoding: 'plain', sourceType: 'kv-pair' }, depth + 1, kvHyb);
          }
        }
      } else if (seg.type === 'csv-block') {
        registerNode(seg, parentId, depth, '', '', baseHybrid || 'CSV');
        indexCsvNodes(seg, seg.id, depth, baseHybrid || 'CSV');
      } else if (seg.type === 'sql-block') {
        var sqlBase = baseHybrid || 'SQL';
        registerNode(seg, parentId, depth, '', '', sqlBase);
        if (seg.params) {
          for (var sp = 0; sp < seg.params.length; sp++) {
            var par = seg.params[sp];
            registerNode(par, seg.id, depth + 1, '', '', sqlBase + '.param[' + par.index + ']');
          }
        }
      } else if (seg.type === 'stacktrace-block') {
        var stkBase = baseHybrid || 'STACK';
        registerNode(seg, parentId, depth, '', '', stkBase);
        if (seg.sections) {
          for (var ss = 0; ss < seg.sections.length; ss++) {
            var sec = seg.sections[ss];
            var secPath = stkBase + '[' + ss + ']';
            registerNode(sec, seg.id, depth + 1, '', '', secPath);
            if (sec.frames) {
              for (var sf = 0; sf < sec.frames.length; sf++) {
                var frm = sec.frames[sf];
                registerNode(frm, sec.id, depth + 2, '', '', secPath + '.frame[' + sf + ']');
              }
            }
          }
        }
      }
    }

    function indexCsvNodes(csvObj, parentId, depth, baseHybrid) {
      if (!csvObj) return;
      if (csvObj.headerRow) {
        var hdrRowHyb = baseHybrid + '[0]';
        registerNode(csvObj.headerRow, parentId, depth + 1, '', '', hdrRowHyb);
        var hdrCells = csvObj.headerRow.cells || [];
        for (var hc = 0; hc < hdrCells.length; hc++) {
          var hCell = hdrCells[hc];
          registerNode(hCell, csvObj.headerRow.id, depth + 2, '', '', hdrRowHyb + '.' + hCell.header);
        }
      }
      var rows = csvObj.rows || [];
      for (var r = 0; r < rows.length; r++) {
        var row = rows[r];
        var rowHyb = baseHybrid + '[' + row.rowIndex + ']';
        registerNode(row, parentId, depth + 1, '', '', rowHyb);
        var cells = row.cells || [];
        for (var c = 0; c < cells.length; c++) {
          var cell = cells[c];
          var cellHyb = rowHyb + '.' + cell.header;
          registerNode(cell, row.id, depth + 2, '', '', cellHyb);
          if (cell.value && cell.value.length >= 6) {
            attachEmbeddedIfAny(cell, cell.value, { encoding: 'plain', sourceType: 'csv-cell' }, depth + 2, cellHyb);
          }
        }
      }
    }

    function indexXmlNode(node, parentId, depth, parentXpath, parentHybrid, siblingIndex) {
      if (!node || depth > 200) return;
      if (node.type === 'xml-element') {
        var xp = parentXpath + '/' + node.tag + (siblingIndex > 0 ? '[' + siblingIndex + ']' : '');
        var hyb = parentHybrid ? parentHybrid + '/' + node.tag : '/' + node.tag;
        registerNode(node, parentId, depth, xp, '', hyb);

        // Attributes
        if (node.attributes) {
          for (var a = 0; a < node.attributes.length; a++) {
            var attr = node.attributes[a];
            var attrXp = xp + '/@' + attr.name;
            var attrHyb = hyb + '/@' + attr.name;
            registerNode(attr, node.id, depth + 1, attrXp, '', attrHyb);
            attachEmbeddedIfAny(attr, attr.value, { encoding: 'xml-attr', sourceType: 'xml-attr' }, depth + 1, attrHyb);
          }
        }

        // Count duplicate sibling tags for accurate XPath indices
        var tagCounts = {};
        if (node.children) {
          for (var c = 0; c < node.children.length; c++) {
            var ch = node.children[c];
            if (ch.type === 'xml-element') {
              tagCounts[ch.tag] = (tagCounts[ch.tag] || 0) + 1;
            }
          }
          var seenCounts = {};
          for (var c2 = 0; c2 < node.children.length; c2++) {
            var ch2 = node.children[c2];
            var idx = 0;
            if (ch2.type === 'xml-element' && tagCounts[ch2.tag] > 1) {
              seenCounts[ch2.tag] = (seenCounts[ch2.tag] || 0) + 1;
              idx = seenCounts[ch2.tag];
            }
            indexXmlNode(ch2, node.id, depth + 1, xp, hyb, idx);
          }
        }
      } else if (node.type === 'xml-text' || node.type === 'xml-cdata') {
        var suffix = node.type === 'xml-cdata' ? '/cdata()' : '/text()';
        var txp = parentXpath + suffix;
        var thyb = parentHybrid + suffix;
        registerNode(node, parentId, depth, txp, '', thyb);
        var enc = node.type === 'xml-cdata' ? 'cdata' : (node.rawText && node.rawText !== node.text ? 'xml-escaped' : 'plain');
        attachEmbeddedIfAny(node, node.text, { encoding: enc, sourceType: node.type }, depth, parentHybrid || thyb);
      } else {
        registerNode(node, parentId, depth, parentXpath, '', parentHybrid);
      }
    }

    function indexJsonNode(node, parentId, depth, jPath, hPath) {
      if (!node) return;
      registerNode(node, parentId, depth, '', jPath, hPath);

      if (node.type === 'json-object' && node.entries) {
        for (var i = 0; i < node.entries.length; i++) {
          var ent = node.entries[i];
          var safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(ent.key) ? '.' + ent.key : '["' + ent.key.replace(/"/g, '\\"') + '"]';
          var childJp = jPath + safeKey;
          var childHp = hPath + safeKey;
          registerNode(ent, node.id, depth, '', childJp, childHp);
          if (ent.keyNode) {
            registerNode(ent.keyNode, ent.id, depth + 1, '', childJp, childHp);
          }
          indexJsonNode(ent.valueNode, ent.id, depth + 1, childJp, childHp);
        }
      } else if (node.type === 'json-array' && node.items) {
        for (var idx = 0; idx < node.items.length; idx++) {
          var item = node.items[idx];
          var itemJp = jPath + '[' + idx + ']';
          var itemHp = hPath + '[' + idx + ']';
          indexJsonNode(item, node.id, depth + 1, itemJp, itemHp);
        }
      } else if (node.type === 'json-string') {
        attachEmbeddedIfAny(node, node.value, { encoding: 'json-string', sourceType: 'json-string' }, depth, hPath);
      }
    }

    function attachEmbeddedIfAny(hostNode, strVal, contextInfo, depth, hostHybridPath) {
      if (currentEmbedDepth >= MMF.MAX_EMBED_DEPTH || typeof strVal !== 'string' || strVal.length < 2) return;
      var detected = MMF.decoders.detectEmbeddedContent(strVal, contextInfo);
      if (!detected) return;

      if (detected.kind === 'base64') {
        embedStats.base64Count += 1;
        hostNode.base64Candidate = detected.info;
        // Also pre-index decoded AST if Base64 contains JSON/XML so inspect/expand works instantly
        if (detected.info.parsed) {
          var b64Id = MMF.uid('b64');
          var b64Sub = {
            id: b64Id,
            type: 'embedded-block',
            format: detected.info.decodedKind,
            encoding: 'base64',
            decodedText: detected.info.decodedText,
            ast: detected.info.parsed.ast || null,
            rootNodes: detected.info.parsed.rootNodes || null,
            delimiter: detected.info.parsed.delimiter || null,
            hasHeader: !!detected.info.parsed.hasHeader,
            headers: detected.info.parsed.headers || null,
            headerRow: detected.info.parsed.headerRow || null,
            rows: detected.info.parsed.rows || null,
            warnings: detected.info.parsed.warnings || [],
            isBase64Decoded: true
          };
          hostNode.base64Embedded = b64Sub;
          indexEmbeddedSub(b64Sub, hostNode.id, depth + 1, hostHybridPath + ' [b64]');
        }
        return;
      }

      if (detected.kind === 'embedded') {
        embedStats.embeddedCount += 1;
        var embNode = {
          id: MMF.uid('emb'),
          type: 'embedded-block',
          format: detected.format,
          encoding: detected.encoding,
          delimiter: detected.delimiter || null,
          decodedText: detected.decodedText,
          ast: detected.ast || null,
          rootNodes: detected.rootNodes || null,
          baseUrl: detected.baseUrl || null,
          pairs: detected.pairs || null,
          hasHeader: !!detected.hasHeader,
          headers: detected.headers || null,
          headerRow: detected.headerRow || null,
          rows: detected.rows || null,
          operation: detected.operation || null,
          tables: detected.tables || null,
          placeholderCount: detected.placeholderCount || 0,
          params: detected.params || null,
          warnings: detected.warnings || []
        };
        hostNode.embedded = embNode;
        if (embNode.warnings && embNode.warnings.length) {
          for (var w = 0; w < embNode.warnings.length; w++) {
            var ew = embNode.warnings[w];
            warnings.push({
              severity: ew.severity,
              code: ew.code,
              message: '[Embebido ' + embNode.format.toUpperCase() + ' en ' + hostHybridPath + '] ' + ew.message,
              offset: hostNode.startOffset || 0,
              line: hostNode.line || 1,
              col: hostNode.col || 1,
              nodeId: ew.nodeId || embNode.id
            });
          }
        }
        indexEmbeddedSub(embNode, hostNode.id, depth + 1, hostHybridPath);
      }
    }

    function indexEmbeddedSub(embNode, parentId, depth, hostHybridPath) {
      currentEmbedDepth += 1;
      try {
        registerNode(embNode, parentId, depth, '', '', hostHybridPath + ' -> [' + embNode.format + ']');
        if (embNode.format === 'json' && embNode.ast) {
          indexJsonNode(embNode.ast, embNode.id, depth + 1, '$', hostHybridPath + ' -> $');
        } else if (embNode.format === 'xml' && embNode.rootNodes) {
          for (var i = 0; i < embNode.rootNodes.length; i++) {
            indexXmlNode(embNode.rootNodes[i], embNode.id, depth + 1, '', hostHybridPath + ' -> ', 0);
          }
        } else if (embNode.format === 'query-string' && embNode.pairs) {
          for (var p = 0; p < embNode.pairs.length; p++) {
            var pair = embNode.pairs[p];
            var pHyb = hostHybridPath + '?' + pair.key;
            registerNode(pair, embNode.id, depth + 1, '', '', pHyb);
            attachEmbeddedIfAny(pair, pair.value, { encoding: 'url-encoded', sourceType: 'query-param' }, depth + 1, pHyb);
          }
        } else if (embNode.format === 'kv-list' && embNode.pairs) {
          for (var kIdx = 0; kIdx < embNode.pairs.length; kIdx++) {
            var kvPair = embNode.pairs[kIdx];
            var kvpHyb = hostHybridPath + '.' + kvPair.key;
            registerNode(kvPair, embNode.id, depth + 1, '', '', kvpHyb);
            attachEmbeddedIfAny(kvPair, kvPair.value, { encoding: 'plain', sourceType: 'kv-pair' }, depth + 1, kvpHyb);
          }
        } else if (embNode.format === 'csv' && embNode.rows) {
          indexCsvNodes(embNode, embNode.id, depth, hostHybridPath + ' -> CSV');
        }
      } finally {
        currentEmbedDepth -= 1;
      }
    }
  };

  /**
   * Scans mixed trace text into segments (HTTP headers, XML, JSON, log lines).
   */
  function segmentMixedTrace(text) {
    var segments = [];
    var warnings = [];
    var len = text.length;
    var pos = 0;

    while (pos < len) {
      // Skip blank lines between segments
      while (pos < len && (text.charAt(pos) === '\n' || text.charAt(pos) === '\r' || text.charAt(pos) === ' ' || text.charAt(pos) === '\t')) {
        // Check if current line is non-empty after leading spaces
        var lineEndPeek = text.indexOf('\n', pos);
        if (lineEndPeek === -1) lineEndPeek = len;
        var sliceLine = text.slice(pos, lineEndPeek);
        if (sliceLine.trim().length > 0) {
          while (pos < len && (text.charAt(pos) === ' ' || text.charAt(pos) === '\t')) pos++;
          break;
        }
        pos = lineEndPeek < len ? lineEndPeek + 1 : len;
      }
      if (pos >= len) break;

      var nl = text.indexOf('\n', pos);
      var lineEnd = nl === -1 ? len : nl;
      if (lineEnd > pos && text.charAt(lineEnd - 1) === '\r') lineEnd -= 1;
      var lineText = text.slice(pos, lineEnd);
      var firstCh = text.charAt(pos);

      // 1. Check HTTP Request/Response header block
      if (isHttpStartLine(lineText)) {
        var httpBlock = readHttpHeaderBlock(text, pos);
        if (httpBlock) {
          segments.push(httpBlock.segment);
          pos = httpBlock.nextPos;
          continue;
        }
      }

      // 2. Check XML block start
      if (firstCh === '<' && looksLikeXmlBlockStart(text.slice(pos, Math.min(len, pos + 4096)), text, pos, null)) {
        var xmlEnd = findXmlBlockEnd(text, pos);
        var xmlSlice = text.slice(pos, xmlEnd);
        var parsedXml = MMF.parseXml(xmlSlice, pos, text);
        if (parsedXml.rootNodes.length > 0) {
          var lcX = MMF.lineColFromOffset(text, pos);
          segments.push({
            id: MMF.uid('seg'),
            type: 'xml-block',
            rootNodes: parsedXml.rootNodes,
            startOffset: pos,
            endOffset: xmlEnd,
            line: lcX.line,
            col: lcX.col
          });
          warnings = warnings.concat(parsedXml.warnings);
          pos = Math.max(pos + 1, xmlEnd);
          continue;
        }
      }

      // 3. Check JSON block start
      if ((firstCh === '{' || firstCh === '[') && MMF.decoders.looksLikeJsonStart(text.slice(pos, Math.min(len, pos + 256)))) {
        var parsedJson = MMF.parseJson(text.slice(pos), pos, text, true);
        if (parsedJson.ast && (parsedJson.ast.type === 'json-object' || parsedJson.ast.type === 'json-array')) {
          var lcJ = MMF.lineColFromOffset(text, pos);
          segments.push({
            id: MMF.uid('seg'),
            type: 'json-block',
            ast: parsedJson.ast,
            startOffset: pos,
            endOffset: parsedJson.endOffset,
            line: lcJ.line,
            col: lcJ.col
          });
          warnings = warnings.concat(parsedJson.warnings);
          pos = Math.max(pos + 1, parsedJson.endOffset);
          continue;
        }
      }

      // 4. Otherwise check multiline KEY=VALUE block, Stack Trace, SQL block, CSV block, or single log/text line
      var kvBlock = readKvBlock(text, pos);
      if (kvBlock) {
        segments.push(kvBlock.segment);
        pos = kvBlock.nextPos;
        continue;
      }

      var stackBlock = readStackTraceBlock(text, pos);
      if (stackBlock) {
        segments.push(stackBlock.segment);
        pos = stackBlock.nextPos;
        continue;
      }

      var sqlBlock = readSqlBlock(text, pos);
      if (sqlBlock) {
        segments.push(sqlBlock.segment);
        pos = sqlBlock.nextPos;
        continue;
      }

      var csvBlock = readCsvBlock(text, pos);
      if (csvBlock) {
        segments.push(csvBlock.segment);
        pos = csvBlock.nextPos;
        continue;
      }

      var inlinePos = findInlineStructuredPayloadStart(lineText);

      if (inlinePos > 0) {
        var prefixText = lineText.slice(0, inlinePos);
        segments.push(buildLogLineSegment(prefixText, pos, pos + inlinePos, text));
        pos = pos + inlinePos;
        continue;
      }

      if (lineText.trim().length > 0) {
        segments.push(buildLogLineSegment(lineText, pos, lineEnd, text));
      }
      pos = nl === -1 ? len : nl + 1;
    }

    return { segments: segments, warnings: warnings };
  }

  function readKvBlock(text, startPos) {
    var len = text.length;
    var scanPos = startPos;
    var lastLineEnd = -1;
    var lineCount = 0;

    while (scanPos < len) {
      var nl = text.indexOf('\n', scanPos);
      var lEnd = nl === -1 ? len : nl;
      if (lEnd > scanPos && text.charAt(lEnd - 1) === '\r') lEnd -= 1;

      var rawLine = text.slice(scanPos, lEnd);
      var trimmed = rawLine.trim();
      if (!trimmed) break;
      if (isHttpStartLine(trimmed)) break;
      if (trimmed.charAt(0) === '<' && looksLikeXmlBlockStart(text.slice(scanPos, Math.min(len, scanPos + 4096)))) break;
      if ((trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') && MMF.decoders.looksLikeJsonStart(trimmed)) break;
      if (!MMF.decoders.isKeyValueLine(rawLine)) break;

      lineCount += 1;
      lastLineEnd = lEnd;
      scanPos = nl === -1 ? len : nl + 1;
    }

    if (lineCount === 0 || lastLineEnd === -1) return null;
    var chunkText = text.slice(startPos, lastLineEnd);
    var kvParsed = MMF.decoders.tryParseKeyValueList(chunkText);
    if (!kvParsed || kvParsed.pairs.length < 2) return null;

    var lcKv = MMF.lineColFromOffset(text, startPos);
    return {
      segment: {
        id: MMF.uid('kvb'),
        type: 'kv-block',
        delimiter: kvParsed.delimiter,
        rawText: chunkText,
        pairs: kvParsed.pairs,
        startOffset: startPos,
        endOffset: lastLineEnd,
        line: lcKv.line,
        col: lcKv.col
      },
      nextPos: scanPos
    };
  }

  function readCsvBlock(text, startPos) {
    var len = text.length;
    var firstNl = text.indexOf('\n', startPos);
    var firstEnd = firstNl === -1 ? len : firstNl;
    if (firstEnd > startPos && text.charAt(firstEnd - 1) === '\r') firstEnd -= 1;
    var firstLine = text.slice(startPos, firstEnd);
    if (!firstLine || !/[;\t|,]/.test(firstLine)) return null;
    if (findInlineStructuredPayloadStart(firstLine) !== -1) return null;

    var scanPos = startPos;
    var lineSlices = [];
    while (scanPos < len) {
      var nl = text.indexOf('\n', scanPos);
      var lEnd = nl === -1 ? len : nl;
      if (lEnd > scanPos && text.charAt(lEnd - 1) === '\r') lEnd -= 1;
      var rawLine = text.slice(scanPos, lEnd);
      var trimmed = rawLine.trim();
      if (!trimmed) break;
      if (isHttpStartLine(trimmed)) break;
      if (trimmed.charAt(0) === '<' && looksLikeXmlBlockStart(text.slice(scanPos, Math.min(len, scanPos + 4096)))) break;
      if ((trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') && MMF.decoders.looksLikeJsonStart(trimmed)) break;
      if (lineSlices.length > 0 && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}.*\b(INFO|WARN|ERROR|DEBUG|TRACE|FATAL)\b/.test(trimmed)) break;

      var nextScan = nl === -1 ? len : nl + 1;
      lineSlices.push({ end: lEnd, nextPos: nextScan });
      scanPos = nextScan;
      // Fast O(1) probe on the first 4 lines to avoid O(N^2) scanning on non-CSV log blocks
      if (lineSlices.length === 4) {
        var probeChunk = text.slice(startPos, lineSlices[3].end);
        if (!MMF.decoders.tryParseCsv(probeChunk, { minRows: 1 })) {
          return null;
        }
      }
    }

    if (lineSlices.length < 1) return null;

    // Try full collected block first; if a non-CSV trailing line crept in without blank line, shrink a few lines
    var minTake = Math.max(1, lineSlices.length - 4);
    for (var take = lineSlices.length; take >= minTake; take--) {
      var sliceEnd = lineSlices[take - 1].end;
      var chunk = text.slice(startPos, sliceEnd);
      var parsedCsv = MMF.decoders.tryParseCsv(chunk, { minRows: 1 });
      if (parsedCsv) {
        var lcCsv = MMF.lineColFromOffset(text, startPos);
        return {
          segment: {
            id: MMF.uid('csvb'),
            type: 'csv-block',
            delimiter: parsedCsv.delimiter,
            fixedWidths: parsedCsv.fixedWidths || null,
            hasHeader: parsedCsv.hasHeader,
            headers: parsedCsv.headers,
            headerRow: parsedCsv.headerRow,
            rows: parsedCsv.rows,
            audit: parsedCsv.audit,
            rawText: chunk,
            startOffset: startPos,
            endOffset: sliceEnd,
            line: lcCsv.line,
            col: lcCsv.col
          },
          nextPos: lineSlices[take - 1].nextPos
        };
      }
    }
    return null;
  }

  function isSqlParamLine(line) {
    var t = String(line || '').trim();
    if (!t) return false;
    return (
      /binding parameter\s+\[\d+\]\s+as\s+\[[^\]]+\]\s*-\s*\[/i.test(t) ||
      /binding parameter\s+\(\d+:[^)]+\)\s*<-\s*\[/i.test(t) ||
      /^(?:==>)?\s*Parameters\s*:\s*\S/i.test(t) ||
      /^(?:params|parameters)\s*[:=]\s*\[/i.test(t)
    );
  }

  var SQL_CONT_LINE_RE = /^(?:UNION|INTERSECT|EXCEPT|MINUS|FROM|WHERE|AND|OR|INNER|LEFT|RIGHT|FULL|CROSS|NATURAL|JOIN|ON|GROUP|HAVING|ORDER|LIMIT|OFFSET|FETCH|SET|VALUES|WHEN|SELECT|INTO|USING|RETURNING|CONNECT|START|QUALIFY|WINDOW|\))/i;

  function scanSqlLineState(line, state) {
    var i = 0;
    var n = line.length;
    var endedWithSemi = false;
    while (i < n) {
      var c = line.charAt(i);
      if (state.inSingleQuote) {
        if (c === "'") {
          if (i + 1 < n && line.charAt(i + 1) === "'") {
            i += 2;
            continue;
          }
          state.inSingleQuote = false;
        }
        i += 1;
        continue;
      }
      if (state.inBlockComment) {
        if (c === '*' && i + 1 < n && line.charAt(i + 1) === '/') {
          state.inBlockComment = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (c === '-' && i + 1 < n && line.charAt(i + 1) === '-') {
        break;
      }
      if (c === '/' && i + 1 < n && line.charAt(i + 1) === '*') {
        state.inBlockComment = true;
        i += 2;
        continue;
      }
      if (c === "'") {
        state.inSingleQuote = true;
        endedWithSemi = false;
        i += 1;
        continue;
      }
      if (!/\s/.test(c)) {
        endedWithSemi = (c === ';');
      }
      i += 1;
    }
    return endedWithSemi;
  }

  function readSqlBlock(text, startPos) {
    var len = text.length;
    var firstNl = text.indexOf('\n', startPos);
    var firstEnd = firstNl === -1 ? len : firstNl;
    if (firstEnd > startPos && text.charAt(firstEnd - 1) === '\r') firstEnd -= 1;
    var firstLine = text.slice(startPos, firstEnd).trim();
    if (!/^(?:--|\/\*|(?:SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|CALL|EXEC|EXECUTE)\b)/i.test(firstLine)) return null;

    var scanPos = startPos;
    var lastSqlEnd = -1;
    var quoteState = { inSingleQuote: false, inBlockComment: false };
    var lastEndedWithSemi = false;
    while (scanPos < len) {
      var nl = text.indexOf('\n', scanPos);
      var lEnd = nl === -1 ? len : nl;
      if (lEnd > scanPos && text.charAt(lEnd - 1) === '\r') lEnd -= 1;
      var rawLine = text.slice(scanPos, lEnd);
      var trimmed = rawLine.trim();
      if (!trimmed) {
        if (lastSqlEnd !== -1 && !lastEndedWithSemi && !quoteState.inSingleQuote) {
          // Peek ahead for next non-empty line to allow blank lines inside a SQL statement
          var peek = nl === -1 ? len : nl + 1;
          var peekTrimmed = '';
          while (peek < len) {
            var pNl2 = text.indexOf('\n', peek);
            var pEnd2 = pNl2 === -1 ? len : pNl2;
            if (pEnd2 > peek && text.charAt(pEnd2 - 1) === '\r') pEnd2 -= 1;
            var cand = text.slice(peek, pEnd2).trim();
            if (cand) {
              peekTrimmed = cand;
              break;
            }
            peek = pNl2 === -1 ? len : pNl2 + 1;
          }
          if (
            peekTrimmed &&
            SQL_CONT_LINE_RE.test(peekTrimmed) &&
            !isSqlParamLine(peekTrimmed) &&
            !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(peekTrimmed) &&
            !isHttpStartLine(peekTrimmed)
          ) {
            scanPos = peek;
            continue;
          }
        }
        break;
      }
      if (!quoteState.inSingleQuote && !quoteState.inBlockComment) {
        if (isHttpStartLine(trimmed)) break;
        if (trimmed.charAt(0) === '<' && looksLikeXmlBlockStart(text.slice(scanPos, Math.min(len, scanPos + 4096)))) break;
        if ((trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') && MMF.decoders.looksLikeJsonStart(trimmed)) break;
        if (lastSqlEnd !== -1 && isSqlParamLine(trimmed)) break;
        if (lastSqlEnd !== -1 && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(trimmed)) break;
      }

      lastEndedWithSemi = scanSqlLineState(rawLine, quoteState);
      lastSqlEnd = lEnd;
      scanPos = nl === -1 ? len : nl + 1;
      // Stop after terminating semicolon outside strings/comments if another block follows
      if (lastEndedWithSemi && !quoteState.inSingleQuote && !quoteState.inBlockComment) break;
    }

    if (lastSqlEnd === -1) return null;
    var sqlSlice = text.slice(startPos, lastSqlEnd);
    var parsedSql = MMF.decoders.tryParseSql(sqlSlice);
    if (!parsedSql) return null;

    // Look ahead for parameter binding lines (with at most 1 optional blank line in between)
    var paramScan = scanPos;
    while (paramScan < len && (text.charAt(paramScan) === '\n' || text.charAt(paramScan) === '\r' || text.charAt(paramScan) === ' ' || text.charAt(paramScan) === '\t')) {
      var bNl = text.indexOf('\n', paramScan);
      var bEnd = bNl === -1 ? len : bNl;
      if (text.slice(paramScan, bEnd).trim().length > 0) break;
      paramScan = bNl === -1 ? len : bNl + 1;
    }

    var paramLines = [];
    var endPos = lastSqlEnd;
    var nextPos = scanPos;
    while (paramScan < len) {
      var pNl = text.indexOf('\n', paramScan);
      var pEnd = pNl === -1 ? len : pNl;
      if (pEnd > paramScan && text.charAt(pEnd - 1) === '\r') pEnd -= 1;
      var pLine = text.slice(paramScan, pEnd);
      if (!isSqlParamLine(pLine)) break;
      paramLines.push(pLine);
      endPos = pEnd;
      paramScan = pNl === -1 ? len : pNl + 1;
      nextPos = paramScan;
    }

    var params = paramLines.length > 0 ? MMF.decoders.parseSqlParamLines(paramLines) : [];
    var lcSql = MMF.lineColFromOffset(text, startPos);
    return {
      segment: {
        id: MMF.uid('sqlb'),
        type: 'sql-block',
        operation: parsedSql.operation,
        tables: parsedSql.tables,
        placeholderCount: parsedSql.placeholderCount,
        rawSql: parsedSql.rawSql,
        params: params,
        rawText: text.slice(startPos, endPos),
        startOffset: startPos,
        endOffset: endPos,
        line: lcSql.line,
        col: lcSql.col
      },
      nextPos: nextPos
    };
  }

  function readStackTraceBlock(text, startPos) {
    var len = text.length;
    var firstNl = text.indexOf('\n', startPos);
    if (firstNl === -1) return null;
    var firstEnd = firstNl;
    if (firstEnd > startPos && text.charAt(firstEnd - 1) === '\r') firstEnd -= 1;
    var firstLine = text.slice(startPos, firstEnd).trim();
    if (!/(?:Exception|Error|Throwable|Fault|Failure)(?::|\s*$)|^Traceback\s+\(most recent call last\):$/i.test(firstLine)) {
      return null;
    }

    var scanPos = firstNl + 1;
    var lastEnd = firstEnd;
    var sawFrame = false;
    var isPython = /^Traceback\s+\(most recent call last\):$/i.test(firstLine);

    while (scanPos < len) {
      var nl = text.indexOf('\n', scanPos);
      var lEnd = nl === -1 ? len : nl;
      if (lEnd > scanPos && text.charAt(lEnd - 1) === '\r') lEnd -= 1;
      var rawLine = text.slice(scanPos, lEnd);
      var trimmed = rawLine.trim();
      if (!trimmed) break;

      if (MMF.decoders.isStackFrameLine(rawLine)) {
        sawFrame = true;
        lastEnd = lEnd;
        scanPos = nl === -1 ? len : nl + 1;
        continue;
      }
      if (/^(?:Caused by|Suppressed):\s*/i.test(trimmed)) {
        lastEnd = lEnd;
        scanPos = nl === -1 ? len : nl + 1;
        continue;
      }
      if (isPython && sawFrame) {
        if (/^\s{4,}\S/.test(rawLine)) {
          lastEnd = lEnd;
          scanPos = nl === -1 ? len : nl + 1;
          continue;
        }
        if (/^[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception)(?::|\s*$)/.test(trimmed)) {
          lastEnd = lEnd;
          scanPos = nl === -1 ? len : nl + 1;
          break;
        }
      }
      break;
    }

    if (!sawFrame) return null;
    var chunk = text.slice(startPos, lastEnd);
    var parsedStk = MMF.decoders.tryParseStackTrace(chunk);
    if (!parsedStk) return null;

    var lcStk = MMF.lineColFromOffset(text, startPos);
    return {
      segment: {
        id: MMF.uid('stkb'),
        type: 'stacktrace-block',
        runtime: parsedStk.runtime,
        exceptionType: parsedStk.exceptionType,
        message: parsedStk.message,
        rootCause: parsedStk.rootCause,
        sections: parsedStk.sections,
        totalFrames: parsedStk.totalFrames,
        appFrameCount: parsedStk.appFrameCount,
        frameworkFrameCount: parsedStk.frameworkFrameCount,
        rawText: parsedStk.rawText,
        startOffset: startPos,
        endOffset: lastEnd,
        line: lcStk.line,
        col: lcStk.col
      },
      nextPos: scanPos
    };
  }

  function isHttpStartLine(rest) {
    var firstLineEnd = rest.indexOf('\n');
    var firstLine = (firstLineEnd === -1 ? rest : rest.slice(0, firstLineEnd)).trim();
    if (/^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+\S+(?:\s+HTTP\/\d(?:\.\d)?)?$/i.test(firstLine)) {
      return true;
    }
    if (/^HTTP\/\d(?:\.\d)?\s+\d{3}(?:\s+.*)?$/i.test(firstLine)) {
      return true;
    }
    return false;
  }

  function readHttpHeaderBlock(text, startPos) {
    var len = text.length;
    var pos = startPos;
    var firstNl = text.indexOf('\n', pos);
    var firstLineEnd = firstNl === -1 ? len : firstNl;
    var startLine = text.slice(pos, firstLineEnd).replace(/\r$/, '').trim();
    pos = firstNl === -1 ? len : firstNl + 1;

    var headers = [];
    while (pos < len) {
      var nl = text.indexOf('\n', pos);
      var lEnd = nl === -1 ? len : nl;
      var line = text.slice(pos, lEnd).replace(/\r$/, '');
      if (line.trim() === '') {
        pos = nl === -1 ? len : nl + 1;
        break;
      }
      var colon = line.indexOf(':');
      if (colon > 0 && /^[A-Za-z0-9-]+$/.test(line.slice(0, colon).trim())) {
        var lcH = MMF.lineColFromOffset(text, pos);
        headers.push({
          id: MMF.uid('hdr'),
          type: 'http-header',
          name: line.slice(0, colon).trim(),
          value: line.slice(colon + 1).trim(),
          startOffset: pos,
          endOffset: lEnd,
          line: lcH.line,
          col: lcH.col
        });
        pos = nl === -1 ? len : nl + 1;
      } else {
        break;
      }
    }

    var lc = MMF.lineColFromOffset(text, startPos);
    return {
      segment: {
        id: MMF.uid('http'),
        type: 'http-block',
        startLine: startLine,
        headers: headers,
        startOffset: startPos,
        endOffset: pos,
        line: lc.line,
        col: lc.col
      },
      nextPos: pos
    };
  }

  function looksLikeXmlBlockStart(rest, fullText, startPos, missingCloseCache) {
    if (/^<\?xml\b/i.test(rest)) return true;
    if (/^<!--[\s\S]*?-->/.test(rest)) return true;
    var m = /^<([A-Za-z_:][A-Za-z0-9_.:-]*)([\s>\/])/.exec(rest);
    if (!m) return false;
    // Ensure not a log tag like <INFO> followed by space and text without closing tag
    var tag = m[1];
    if (rest.indexOf('</' + tag) !== -1) return true;
    if (/^<[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s+[^>]*)?\/>/.test(rest)) return true;
    if (/^<[A-Za-z_:][A-Za-z0-9_.:-]*\s+[A-Za-z_:][A-Za-z0-9_.:-]*\s*=/.test(rest)) return true;
    var gt = rest.indexOf('>');
    if (gt !== -1) {
      var afterGt = rest.slice(gt + 1).trim();
      if (afterGt.charAt(0) === '<') return true;
      // Handle long plain-text XML elements whose closing tag lies past the 4 KB preview window
      if (fullText && typeof startPos === 'number' && fullText.length > startPos + rest.length) {
        if (!missingCloseCache || !missingCloseCache[tag]) {
          if (fullText.indexOf('</' + tag, startPos + gt + 1) !== -1) {
            return true;
          }
          if (missingCloseCache) missingCloseCache[tag] = true;
        }
      }
    }
    return false;
  }

  function findXmlBlockEnd(text, startPos) {
    var len = text.length;
    var pos = startPos;
    var depth = 0;
    var sawRoot = false;
    var logLineBreakRe = /\r?\n(?:\uFEFF)?\s*\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;

    while (pos < len) {
      var lt = text.indexOf('<', pos);
      var gapEnd = lt === -1 ? len : lt;
      if (sawRoot && depth > 0 && gapEnd > pos) {
        var gap = text.slice(pos, gapEnd);
        var logM = logLineBreakRe.exec(gap);
        if (logM) {
          return pos + logM.index;
        }
      }
      if (lt === -1) return len;
      pos = lt;

      if (text.slice(pos, pos + 4) === '<!--') {
        var ec = text.indexOf('-->', pos + 4);
        pos = ec === -1 ? len : ec + 3;
        continue;
      }
      if (text.slice(pos, pos + 9) === '<![CDATA[') {
        var ecd = text.indexOf(']]>', pos + 9);
        pos = ecd === -1 ? len : ecd + 3;
        continue;
      }
      if (text.slice(pos, pos + 2) === '<?') {
        var epi = text.indexOf('?>', pos + 2);
        pos = epi === -1 ? len : epi + 2;
        continue;
      }
      if (text.slice(pos, pos + 2) === '<!') {
        var edt = findTagClose(text, pos + 2, true);
        pos = edt === -1 ? len : edt + 1;
        continue;
      }
      if (text.slice(pos, pos + 2) === '</') {
        var ecTag = findTagClose(text, pos + 2);
        pos = ecTag === -1 ? len : ecTag + 1;
        if (depth > 0) depth -= 1;
        if (sawRoot && depth === 0) {
          return pos;
        }
        continue;
      }
      // Opening tag
      if (/[A-Za-z_:]/.test(text.charAt(pos + 1))) {
        var eoTag = findTagClose(text, pos + 1);
        if (eoTag === -1) return len;
        var isSelf = text.charAt(eoTag - 1) === '/';
        sawRoot = true;
        if (!isSelf) depth += 1;
        pos = eoTag + 1;
        if (sawRoot && depth === 0) {
          return pos;
        }
        continue;
      }
      pos += 1;
    }
    return len;
  }

  function findTagClose(s, from, trackBrackets) {
    var q = null;
    var bDepth = 0;
    for (var i = from; i < s.length; i++) {
      var c = s.charAt(i);
      if (q) {
        if (c === q) q = null;
      } else {
        if (c === '"' || c === "'") q = c;
        else if (trackBrackets && c === '[') bDepth += 1;
        else if (trackBrackets && c === ']' && bDepth > 0) bDepth -= 1;
        else if (c === '>' && (!trackBrackets || bDepth === 0)) return i;
      }
    }
    return -1;
  }

  function findInlineStructuredPayloadStart(lineText) {
    // Never split Hibernate/MyBatis SQL parameter binding lines (e.g. "binding parameter [1] as [VARCHAR] - [VAL]")
    if (isSqlParamLine(lineText)) return -1;

    // Look for '={' or ':{' or ' {' mid-line, or inline XML '<tag...' outside quoted KV values like p="<e j=\"...\">"
    var inKvQuote = '';
    var missingXmlCloseTags = {};
    for (var i = 1; i < lineText.length; i++) {
      var ch = lineText.charAt(i);
      var prev = lineText.charAt(i - 1);
      if (inKvQuote) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === inKvQuote) inKvQuote = '';
        continue;
      }
      if ((ch === '"' || ch === "'") && (prev === '=' || prev === ':')) {
        // Only treat as a quoted KV string if a matching unescaped closing quote exists on this line
        var scanQ = i + 1;
        var hasCloseQ = false;
        while (scanQ < lineText.length) {
          var qc = lineText.charAt(scanQ);
          if (qc === '\\') { scanQ += 2; continue; }
          if (qc === ch) { hasCloseQ = true; break; }
          scanQ += 1;
        }
        if (hasCloseQ) {
          inKvQuote = ch;
          continue;
        }
      }
      if ((ch === '{' || ch === '[') && (prev === '=' || prev === ':' || prev === ' ' || prev === '\t')) {
        if (MMF.decoders.looksLikeJsonStart(lineText.slice(i, Math.min(lineText.length, i + 512)))) {
          return i;
        }
      }
      if (ch === '<' && prev !== '"' && prev !== "'" && looksLikeXmlBlockStart(lineText.slice(i, Math.min(lineText.length, i + 4096)), lineText, i, missingXmlCloseTags)) {
        return i;
      }
    }

    // Inline SQL after a log prefix (e.g. "2026-12-27 11:04:10 DEBUG [repo] UPDATE tbl SET ...")
    var sqlInlineMatch = /(?:[\]\-:\s])\b((?:SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|CALL)\b[\s\S]+)$/i.exec(lineText);
    if (sqlInlineMatch) {
      var sqlOffset = lineText.length - sqlInlineMatch[1].length;
      if (sqlOffset > 0 && MMF.decoders.tryParseSql(sqlInlineMatch[1])) {
        return sqlOffset;
      }
    }
    return -1;
  }

  function buildLogLineSegment(lineText, startOffset, endOffset, fullText) {
    var lc = MMF.lineColFromOffset(fullText, startOffset);
    var trimmedLine = lineText.trim();
    var tsMatch = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(trimmedLine);
    var lvlMatch = /\b(FATAL|ERROR|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/.exec(lineText);
    var standaloneQs = MMF.decoders.tryParseQueryString ? MMF.decoders.tryParseQueryString(trimmedLine) : null;
    var kvPairs;
    if (standaloneQs && standaloneQs.pairs && standaloneQs.pairs.length > 0) {
      kvPairs = standaloneQs.pairs.map(function (p) {
        return {
          id: MMF.uid('kv'),
          type: 'log-kv',
          key: p.key,
          value: p.value,
          rawValue: p.rawValue,
          startOffset: startOffset,
          endOffset: endOffset,
          line: lc.line,
          col: lc.col
        };
      });
    } else {
      var rawKvs = MMF.decoders.extractInlineKeyValues(lineText);
      kvPairs = rawKvs.map(function (kv) {
        return {
          id: MMF.uid('kv'),
          type: 'log-kv',
          key: kv.key,
          value: kv.value,
          rawValue: kv.rawValue,
          startOffset: startOffset + kv.start,
          endOffset: startOffset + kv.end,
          line: lc.line,
          col: lc.col + kv.start
        };
      });
    }

    return {
      id: MMF.uid('log'),
      type: 'log-line',
      text: lineText,
      timestamp: tsMatch ? tsMatch[1] : null,
      level: lvlMatch ? lvlMatch[1] : null,
      kvPairs: kvPairs,
      startOffset: startOffset,
      endOffset: endOffset,
      line: lc.line,
      col: lc.col
    };
  }

  function inferTraceFormatLabel(segments) {
    if (segments.length >= 2) {
      var allJsonObjs = true;
      for (var j = 0; j < segments.length; j++) {
        if (segments[j].type !== 'json-block' || !segments[j].ast || segments[j].ast.type !== 'json-object') {
          allJsonObjs = false;
          break;
        }
      }
      if (allJsonObjs) return 'NDJSON';
    }

    var hasXml = false;
    var hasJson = false;
    var hasHttp = false;
    var hasLog = false;
    var hasKv = false;
    var hasCsv = false;
    var hasSql = false;
    var hasStack = false;
    var allCsvTsv = true;
    for (var i = 0; i < segments.length; i++) {
      var t = segments[i].type;
      if (t === 'xml-block') hasXml = true;
      else if (t === 'json-block') hasJson = true;
      else if (t === 'http-block') hasHttp = true;
      else if (t === 'log-line') hasLog = true;
      else if (t === 'kv-block') hasKv = true;
      else if (t === 'sql-block') hasSql = true;
      else if (t === 'stacktrace-block') hasStack = true;
      else if (t === 'csv-block') {
        hasCsv = true;
        if (segments[i].delimiter !== '\t') allCsvTsv = false;
      }
    }
    var parts = [];
    if (hasLog) parts.push('Log');
    if (hasHttp) parts.push('HTTP');
    if (hasStack) parts.push('Stack Trace');
    if (hasSql) parts.push('SQL');
    if (hasKv) parts.push('Clave=Valor');
    if (hasCsv) parts.push(allCsvTsv ? 'TSV' : 'CSV');
    if (hasXml) parts.push('XML');
    if (hasJson) parts.push('JSON');
    if (parts.length === 0) return 'Texto';
    if (parts.length === 1) return parts[0];
    return 'Mixto (' + parts.join(' + ') + ')';
  }

  function computeBasicStats(text, segments, allNodes, embedStats) {
    var bytes = MMF.utf8ByteLength ? MMF.utf8ByteLength(text) : text.length;
    var lines = MMF.countLines(text);
    var xmlCount = 0;
    var jsonCount = 0;
    var httpCount = 0;
    var logCount = 0;
    var kvCount = 0;
    var csvCount = 0;
    var sqlCount = 0;
    var stackCount = 0;
    for (var i = 0; i < segments.length; i++) {
      var t = segments[i].type;
      if (t === 'xml-block') xmlCount += 1;
      else if (t === 'json-block') jsonCount += 1;
      else if (t === 'http-block') httpCount += 1;
      else if (t === 'log-line') logCount += 1;
      else if (t === 'kv-block') kvCount += 1;
      else if (t === 'csv-block') csvCount += 1;
      else if (t === 'sql-block') sqlCount += 1;
      else if (t === 'stacktrace-block') stackCount += 1;
    }
    return {
      bytes: bytes,
      lines: lines,
      nodeCount: allNodes.length,
      maxDepth: embedStats.maxDepth,
      embeddedCount: embedStats.embeddedCount,
      base64Count: embedStats.base64Count,
      xmlCount: xmlCount,
      jsonCount: jsonCount,
      httpCount: httpCount,
      logCount: logCount,
      kvCount: kvCount,
      csvCount: csvCount,
      sqlCount: sqlCount,
      stackCount: stackCount
    };
  }
})(window);
