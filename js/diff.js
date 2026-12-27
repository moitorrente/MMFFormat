(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  var DEFAULT_MAX_LINES = 5000;
  var DP_CELL_LIMIT = 2500000;
  var MYERS_MAX_D = 2000;

  var SMART_KEY_PRIORITY = [
    'id', 'sku', 'code', 'codigo', 'nam_var', 'name', 'nombre',
    'key', 'clave', 'orden', 'num', 'numero', 'sistema', 'tipo', 'type', 'email'
  ];

  /**
   * Side-by-side / Unified Diff engine with pre-formatting, normalization,
   * smart list matching, numeric deltas, Myers fallback, block extraction,
   * and Markdown / CSV / HTML report exporters.
   */
  MMF.diff = {
    DEFAULT_MAX_LINES: DEFAULT_MAX_LINES,

    autoSplitTrace: function (rawText) {
      var text = String(rawText || '');
      if (!text.trim()) return null;

      // 1. Check explicit REQUEST / RESPONSE markers
      var reqResRe = /(?:<<<\s*RESPONSE|^\s*HTTP\/\d(?:\.\d)?\s+\d{3})/im;
      var mMarker = reqResRe.exec(text);
      if (mMarker && mMarker.index > 10) {
        return {
          left: text.slice(0, mMarker.index).trim(),
          right: text.slice(mMarker.index).trim()
        };
      }

      // 2. Otherwise use parsed segments if there are >= 2 major structured blocks
      var parsed = MMF.parseTrace(text);
      var major = parsed.segments.filter(function (s) {
        return s.type === 'xml-block' || s.type === 'json-block';
      });
      if (major.length >= 2) {
        return {
          left: text.slice(major[0].startOffset, major[0].endOffset).trim(),
          right: text.slice(major[1].startOffset, major[1].endOffset).trim()
        };
      }

      // 3. Fallback: split by double newline if >= 2 chunks
      var chunks = text.split(/\r?\n\s*\r?\n/);
      if (chunks.length >= 2) {
        var mid = Math.floor(chunks.length / 2);
        return {
          left: chunks.slice(0, mid).join('\n\n').trim(),
          right: chunks.slice(mid).join('\n\n').trim()
        };
      }
      return null;
    },

    extractComparableBlocks: function (rawText) {
      var text = String(rawText || '');
      if (!text.trim()) return [];
      var parsed = MMF.parseTrace(text);
      var segs = parsed && parsed.segments ? parsed.segments : [];
      var allowed = {
        'xml-block': 'XML',
        'json-block': 'JSON',
        'http-block': 'HTTP',
        'csv-block': 'CSV',
        'sql-block': 'SQL',
        'kv-block': 'KV',
        'stacktrace-block': 'Stack'
      };
      var counters = {};
      var blocks = [];

      function pushBlock(fmtLabel, segType, hint, chunk) {
        var trimmed = String(chunk || '').trim();
        if (!trimmed) return;
        counters[fmtLabel] = (counters[fmtLabel] || 0) + 1;
        var idxNum = counters[fmtLabel];
        var lineCount = MMF.countLines ? MMF.countLines(trimmed) : trimmed.split(/\r?\n/).length;
        blocks.push({
          id: 'blk_' + blocks.length,
          type: segType,
          format: fmtLabel,
          index: idxNum,
          label: fmtLabel + ' #' + idxNum + (hint ? ' (' + hint + ')' : ''),
          shortLabel: fmtLabel + ' #' + idxNum,
          hint: hint,
          lines: lineCount,
          bytes: trimmed.length,
          content: trimmed
        });
      }

      for (var i = 0; i < segs.length; i++) {
        var s = segs[i];
        var fmtLabel = allowed[s.type];
        if (!fmtLabel) continue;
        // Expand xml-block when it holds multiple root elements or top-level embedded payloads
        if (s.type === 'xml-block' && s.rootNodes && s.rootNodes.length > 1) {
          var subCount = 0;
          for (var rn = 0; rn < s.rootNodes.length; rn++) {
            var rNode = s.rootNodes[rn];
            if (rNode.type === 'xml-element') subCount += 1;
            else if ((rNode.type === 'xml-text' || rNode.type === 'xml-cdata') && rNode.embedded) subCount += 1;
          }
          if (subCount >= 2) {
            for (var rn2 = 0; rn2 < s.rootNodes.length; rn2++) {
              var nd = s.rootNodes[rn2];
              if (nd.type === 'xml-element' && typeof nd.startOffset === 'number' && typeof nd.endOffset === 'number' && nd.endOffset > nd.startOffset) {
                pushBlock('XML', 'xml-block', '<' + nd.tag + '>', text.slice(nd.startOffset, nd.endOffset));
              } else if ((nd.type === 'xml-text' || nd.type === 'xml-cdata') && nd.embedded && nd.embedded.decodedText) {
                var eFmt = nd.embedded.format === 'json' ? 'JSON' : nd.embedded.format === 'xml' ? 'XML' : nd.embedded.format === 'csv' ? 'CSV' : nd.embedded.format === 'sql' ? 'SQL' : null;
                if (eFmt) {
                  var eHint = buildBlockHint({ type: eFmt.toLowerCase() + '-block', ast: nd.embedded.ast, rootNodes: nd.embedded.rootNodes, rows: nd.embedded.rows, operation: nd.embedded.operation }, nd.embedded.decodedText);
                  pushBlock(eFmt, 'embedded-block', eHint, nd.embedded.decodedText);
                }
              }
            }
            continue;
          }
        }
        var chunk = text.slice(s.startOffset, s.endOffset).trim();
        if (!chunk) continue;
        var hint = buildBlockHint(s, chunk);
        pushBlock(fmtLabel, s.type, hint, chunk);
      }

      // If still < 2 top-level blocks, also expose embedded structured payloads (XML/JSON/CSV/SQL)
      if (blocks.length < 2 && parsed && parsed.allNodes) {
        for (var an = 0; an < parsed.allNodes.length; an++) {
          var node = parsed.allNodes[an];
          if (node.type === 'embedded-block' && !node.isBase64Decoded && node.decodedText) {
            var ef = node.format === 'json' ? 'JSON' : node.format === 'xml' ? 'XML' : node.format === 'csv' ? 'CSV' : node.format === 'sql' ? 'SQL' : null;
            if (!ef) continue;
            var eh = buildBlockHint({ type: ef.toLowerCase() + '-block', ast: node.ast, rootNodes: node.rootNodes, rows: node.rows, operation: node.operation }, node.decodedText);
            pushBlock(ef, 'embedded-block', eh, node.decodedText);
          }
        }
      }

      // If explicit Request/Response marker exists and we found < 2 structured blocks, offer split pair
      if (blocks.length < 2) {
        var reqResRe = /(?:<<<\s*RESPONSE|^\s*HTTP\/\d(?:\.\d)?\s+\d{3})/im;
        var mMarker = reqResRe.exec(text);
        if (mMarker && mMarker.index > 10) {
          var leftChunk = text.slice(0, mMarker.index).trim();
          var rightChunk = text.slice(mMarker.index).trim();
          if (leftChunk && rightChunk) {
            return [
              {
                id: 'blk_req',
                type: 'text-block',
                format: 'Req',
                index: 1,
                label: 'Request',
                shortLabel: 'Request',
                hint: MMF.truncate(leftChunk.split(/\r?\n/)[0], 26),
                lines: leftChunk.split(/\r?\n/).length,
                bytes: leftChunk.length,
                content: leftChunk
              },
              {
                id: 'blk_res',
                type: 'text-block',
                format: 'Res',
                index: 2,
                label: 'Response',
                shortLabel: 'Response',
                hint: MMF.truncate(rightChunk.split(/\r?\n/)[0], 26),
                lines: rightChunk.split(/\r?\n/).length,
                bytes: rightChunk.length,
                content: rightChunk
              }
            ];
          }
        }
      }

      return blocks;
    },

    compileIgnoreRegex: function (pattern) {
      return compileIgnoreRegex(pattern);
    },

    normalizeText: function (text, options) {
      var opts = options || {};
      var out = String(text || '');
      if (opts.ignoreXmlNs) {
        out = stripXmlNamespacesText(out);
      }
      if (opts.ignoreXmlAttrs) {
        out = stripXmlAttrsText(out);
      }
      if (opts.applyFieldMask && opts.ignoreFields) {
        var fieldSet = parseIgnoreFieldsList(opts.ignoreFields);
        if (fieldSet.size > 0) {
          out = maskIgnoredFieldsInText(out, fieldSet);
        }
      }
      if (opts.ignoreTimestamps) {
        out = out.replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '<TIMESTAMP>');
      }
      if (opts.ignoreUuids) {
        out = out.replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '<UUID>');
      }
      if (opts.ignoreRegex) {
        var rxInfo = opts._compiledRegex || compileIgnoreRegex(opts.ignoreRegex);
        if (rxInfo.re) {
          out = applySafeRegexReplace(out, rxInfo.re, '<REGEX>');
        }
      }
      if (opts.ignoreWhitespace) {
        out = out
          .split('\n')
          .map(function (l) {
            return l.replace(/\s+/g, ' ').trim();
          })
          .join('\n');
      }
      if (opts.ignoreCase) {
        out = out.toLowerCase();
      }
      return out;
    },

    computeDiff: function (rawA, rawB, options) {
      var opts = options || {};
      var rxInfo = compileIgnoreRegex(opts.ignoreRegex);
      var runOpts = cloneOptionsWithRegex(opts, rxInfo);
      runOpts.applyFieldMask = true;

      var textA = prepareLineDiffSide(this, 'A', rawA, runOpts);
      var textB = prepareLineDiffSide(this, 'B', rawB, runOpts);

      var allLinesA = textA === '' ? [] : textA.split(/\r?\n/);
      var allLinesB = textB === '' ? [] : textB.split(/\r?\n/);
      var maxLines = typeof opts.maxLines === 'number' && opts.maxLines > 0 ? Math.floor(opts.maxLines) : DEFAULT_MAX_LINES;
      var truncated = null;
      var linesA = allLinesA;
      var linesB = allLinesB;
      if (allLinesA.length > maxLines || allLinesB.length > maxLines) {
        truncated = {
          leftTotal: allLinesA.length,
          rightTotal: allLinesB.length,
          limit: maxLines
        };
        linesA = allLinesA.slice(0, maxLines);
        linesB = allLinesB.slice(0, maxLines);
      }

      var ops = lcsDiff(linesA, linesB);

      // Pair consecutive removed + added runs into 'modified' rows when appropriate
      var rows = [];
      var stats = { equal: 0, added: 0, removed: 0, modified: 0 };
      var i = 0;

      while (i < ops.length) {
        var op = ops[i];
        if (op.type === 'equal') {
          stats.equal += 1;
          rows.push({
            type: 'equal',
            leftLine: op.leftIdx + 1,
            rightLine: op.rightIdx + 1,
            leftText: op.text,
            rightText: op.text,
            inlineLeft: null,
            inlineRight: null
          });
          i += 1;
          continue;
        }

        var removedRun = [];
        var addedRun = [];
        while (i < ops.length && ops[i].type === 'removed') {
          removedRun.push(ops[i]);
          i += 1;
        }
        while (i < ops.length && ops[i].type === 'added') {
          addedRun.push(ops[i]);
          i += 1;
        }

        var pairCount = Math.min(removedRun.length, addedRun.length);
        var remMatched = [];
        var addMatched = [];
        if (pairCount > 0) {
          var pairs = alignRemovedAddedRuns(removedRun, addedRun);
          for (var pi = 0; pi < pairs.length; pi++) {
            remMatched[pairs[pi].ri] = true;
            addMatched[pairs[pi].ai] = true;
          }

          var pIdx = 0;
          var rPtr = 0;
          var aPtr = 0;
          while (pIdx < pairs.length) {
            var curP = pairs[pIdx];
            while (rPtr < curP.ri) {
              if (!remMatched[rPtr]) {
                stats.removed += 1;
                rows.push({
                  type: 'removed',
                  leftLine: removedRun[rPtr].leftIdx + 1,
                  rightLine: null,
                  leftText: removedRun[rPtr].text,
                  rightText: '',
                  inlineLeft: null,
                  inlineRight: null
                });
              }
              rPtr += 1;
            }
            while (aPtr < curP.ai) {
              if (!addMatched[aPtr]) {
                stats.added += 1;
                rows.push({
                  type: 'added',
                  leftLine: null,
                  rightLine: addedRun[aPtr].rightIdx + 1,
                  leftText: '',
                  rightText: addedRun[aPtr].text,
                  inlineLeft: null,
                  inlineRight: null
                });
              }
              aPtr += 1;
            }
            var remP = removedRun[curP.ri];
            var addP = addedRun[curP.ai];
            stats.modified += 1;
            var inlineP = computeWordDiff(remP.text, addP.text);
            rows.push({
              type: 'modified',
              leftLine: remP.leftIdx + 1,
              rightLine: addP.rightIdx + 1,
              leftText: remP.text,
              rightText: addP.text,
              inlineLeft: inlineP.left,
              inlineRight: inlineP.right
            });
            rPtr = curP.ri + 1;
            aPtr = curP.ai + 1;
            pIdx += 1;
          }
          for (var rr = rPtr; rr < removedRun.length; rr++) {
            if (!remMatched[rr]) {
              stats.removed += 1;
              rows.push({
                type: 'removed',
                leftLine: removedRun[rr].leftIdx + 1,
                rightLine: null,
                leftText: removedRun[rr].text,
                rightText: '',
                inlineLeft: null,
                inlineRight: null
              });
            }
          }
          for (var aa = aPtr; aa < addedRun.length; aa++) {
            if (!addMatched[aa]) {
              stats.added += 1;
              rows.push({
                type: 'added',
                leftLine: null,
                rightLine: addedRun[aa].rightIdx + 1,
                leftText: '',
                rightText: addedRun[aa].text,
                inlineLeft: null,
                inlineRight: null
              });
            }
          }
        } else {
          for (var r = 0; r < removedRun.length; r++) {
            stats.removed += 1;
            rows.push({
              type: 'removed',
              leftLine: removedRun[r].leftIdx + 1,
              rightLine: null,
              leftText: removedRun[r].text,
              rightText: '',
              inlineLeft: null,
              inlineRight: null
            });
          }
          for (var a = 0; a < addedRun.length; a++) {
            stats.added += 1;
            rows.push({
              type: 'added',
              leftLine: null,
              rightLine: addedRun[a].rightIdx + 1,
              leftText: '',
              rightText: addedRun[a].text,
              inlineLeft: null,
              inlineRight: null
            });
          }
        }
      }

      return {
        rows: rows,
        stats: stats,
        truncated: truncated,
        regexError: rxInfo.error
      };
    },

    formatChangesOnly: function (diffResult) {
      if (!diffResult || !diffResult.rows || !diffResult.stats) return '';
      var s = diffResult.stats;
      if ((s.modified || 0) + (s.added || 0) + (s.removed || 0) === 0) return '';

      var lines = [
        '# Cambios detectados: ~' + s.modified + ' modificadas, +' + s.added + ' añadidas, -' + s.removed + ' eliminadas'
      ];
      var lastChangedIdx = -1;
      for (var i = 0; i < diffResult.rows.length; i++) {
        var r = diffResult.rows[i];
        if (r.type === 'equal') continue;
        if (lastChangedIdx !== -1 && i > lastChangedIdx + 1) {
          lines.push('---');
        }
        if (r.type === 'removed') {
          lines.push('- [A:' + r.leftLine + '] ' + r.leftText);
        } else if (r.type === 'added') {
          lines.push('+ [B:' + r.rightLine + '] ' + r.rightText);
        } else if (r.type === 'modified') {
          lines.push('- [A:' + r.leftLine + '] ' + r.leftText);
          lines.push('+ [B:' + r.rightLine + '] ' + r.rightText);
        }
        lastChangedIdx = i;
      }
      return lines.join('\n');
    },

    computeFieldDiff: function (rawA, rawB, options) {
      var opts = options || {};
      var textA = String(rawA || '');
      var textB = String(rawB || '');
      var ignoreSet = parseIgnoreFieldsList(opts.ignoreFields);
      var rxInfo = compileIgnoreRegex(opts.ignoreRegex);
      var normOpts = cloneOptionsWithRegex(opts, rxInfo);
      normOpts.applyFieldMask = false;
      normOpts.ignoreXmlAttrs = false;
      var smartMatch = opts.smartMatchLists !== false;

      function extractIndexed(raw) {
        if (!raw || !raw.trim()) return { list: [], map: {} };
        var ast = MMF.parseTrace(raw);
        var pairs = MMF.analyzer.extractFieldPairs(ast).fields || [];
        var filtered = [];

        for (var i = 0; i < pairs.length; i++) {
          var f = pairs[i];
          var rawKey = String(f.key || '');
          var isAttr = rawKey.charAt(0) === '@';
          if (opts.ignoreXmlAttrs && isAttr) continue;

          var strippedNsKey = opts.ignoreXmlNs ? stripNsFromKey(rawKey) : rawKey;
          if (opts.ignoreXmlNs && /^@xmlns(?::|$)/i.test(rawKey)) continue;

          var cleanKey = strippedNsKey.toLowerCase();
          var noAtKey = cleanKey.replace(/^@/, '');
          var origClean = rawKey.toLowerCase();
          var origNoAt = origClean.replace(/^@/, '');
          if (ignoreSet.has(cleanKey) || ignoreSet.has(noAtKey) || ignoreSet.has(origClean) || ignoreSet.has(origNoAt)) {
            continue;
          }

          var basePath = String(f.path || f.source + ':' + strippedNsKey).replace(/^LOG:L\d+\./, 'LOG.');
          var xpathStr = f.xpath ? String(f.xpath) : '';
          if (opts.ignoreXmlNs) {
            basePath = stripNsFromPath(basePath);
            if (xpathStr) xpathStr = stripNsFromPath(xpathStr);
          }

          // For repeated XML elements (without canonical KV rewrite), prefer xpath with [n] indices
          var matchBase = basePath;
          if (
            smartMatch &&
            xpathStr &&
            /\[\d+\]/.test(xpathStr) &&
            basePath.indexOf('[@') === -1 &&
            !/\[\d+\]/.test(basePath)
          ) {
            matchBase = xpathStr;
          }

          filtered.push({
            key: strippedNsKey,
            origPath: basePath,
            matchBase: matchBase,
            source: f.source,
            value: f.displayValue === undefined || f.displayValue === null ? '' : String(f.displayValue)
          });
        }

        if (smartMatch) {
          rewriteSmartListPaths(filtered);
        }

        var list = [];
        var map = {};
        var seenCount = {};
        for (var j = 0; j < filtered.length; j++) {
          var it = filtered[j];
          seenCount[it.matchBase] = (seenCount[it.matchBase] || 0) + 1;
          var matchKey = seenCount[it.matchBase] > 1 ? it.matchBase + ' #' + seenCount[it.matchBase] : it.matchBase;
          var item = {
            matchKey: matchKey,
            key: it.key,
            path: it.matchBase,
            source: it.source,
            value: it.value
          };
          list.push(item);
          map[matchKey] = item;
        }
        return { list: list, map: map };
      }

      var dataA = extractIndexed(textA);
      var dataB = extractIndexed(textB);
      var orderedKeys = [];
      var seenUnion = {};

      for (var a = 0; a < dataA.list.length; a++) {
        var ka = dataA.list[a].matchKey;
        if (!seenUnion[ka]) {
          seenUnion[ka] = true;
          orderedKeys.push({ matchKey: ka, meta: dataA.list[a] });
        }
      }
      for (var b = 0; b < dataB.list.length; b++) {
        var kb = dataB.list[b].matchKey;
        if (!seenUnion[kb]) {
          seenUnion[kb] = true;
          orderedKeys.push({ matchKey: kb, meta: dataB.list[b] });
        }
      }

      if (opts.sortKeys) {
        orderedKeys.sort(function (x, y) {
          var kx = (x.meta.key || '').toLowerCase() + '\0' + x.matchKey.toLowerCase();
          var ky = (y.meta.key || '').toLowerCase() + '\0' + y.matchKey.toLowerCase();
          return kx < ky ? -1 : kx > ky ? 1 : 0;
        });
      }

      var rows = [];
      var stats = { equal: 0, modified: 0, added: 0, removed: 0 };

      for (var i = 0; i < orderedKeys.length; i++) {
        var mk = orderedKeys[i].matchKey;
        var itemA = dataA.map[mk] || null;
        var itemB = dataB.map[mk] || null;
        var ref = itemA || itemB;

        if (itemA && !itemB) {
          stats.removed += 1;
          rows.push({
            type: 'removed',
            key: ref.key,
            path: ref.path,
            source: ref.source,
            leftValue: itemA.value,
            rightValue: '',
            delta: null,
            inlineLeft: null,
            inlineRight: null
          });
        } else if (!itemA && itemB) {
          stats.added += 1;
          rows.push({
            type: 'added',
            key: ref.key,
            path: ref.path,
            source: ref.source,
            leftValue: '',
            rightValue: itemB.value,
            delta: null,
            inlineLeft: null,
            inlineRight: null
          });
        } else {
          var normA = this.normalizeText(itemA.value, normOpts);
          var normB = this.normalizeText(itemB.value, normOpts);
          if (normA === normB) {
            stats.equal += 1;
            rows.push({
              type: 'equal',
              key: ref.key,
              path: ref.path,
              source: ref.source,
              leftValue: itemA.value,
              rightValue: itemB.value,
              delta: null,
              inlineLeft: null,
              inlineRight: null
            });
          } else {
            stats.modified += 1;
            var inline = computeWordDiff(itemA.value, itemB.value);
            var delta = computeNumericDelta(itemA.value, itemB.value);
            rows.push({
              type: 'modified',
              key: ref.key,
              path: ref.path,
              source: ref.source,
              leftValue: itemA.value,
              rightValue: itemB.value,
              delta: delta,
              inlineLeft: inline.left,
              inlineRight: inline.right
            });
          }
        }
      }

      return {
        rows: rows,
        stats: stats,
        regexError: rxInfo.error
      };
    },

    formatFieldChangesOnly: function (fieldDiffResult) {
      if (!fieldDiffResult || !fieldDiffResult.rows || !fieldDiffResult.stats) return '';
      var s = fieldDiffResult.stats;
      if ((s.modified || 0) + (s.added || 0) + (s.removed || 0) === 0) return '';

      var lines = [
        '# Cambios por campo: ~' + s.modified + ' modificados, +' + s.added + ' añadidos, -' + s.removed + ' eliminados'
      ];
      for (var i = 0; i < fieldDiffResult.rows.length; i++) {
        var r = fieldDiffResult.rows[i];
        if (r.type === 'equal') continue;
        var label = r.key + ' (' + r.path + ')';
        if (r.type === 'modified') {
          var deltaSuffix = r.delta ? ' [' + r.delta.formatted + ']' : '';
          lines.push('~ ' + label + ': "' + r.leftValue + '" → "' + r.rightValue + '"' + deltaSuffix);
        } else if (r.type === 'added') {
          lines.push('+ ' + label + ': "' + r.rightValue + '"');
        } else if (r.type === 'removed') {
          lines.push('- ' + label + ': "' + r.leftValue + '"');
        }
      }
      return lines.join('\n');
    },

    formatMarkdown: function (result, mode, meta) {
      if (!result || !result.rows || !result.stats) return '';
      var s = result.stats;
      var total = (s.modified || 0) + (s.added || 0) + (s.removed || 0);
      if (total === 0) return '';
      var labelA = (meta && meta.labelA) || 'Traza A';
      var labelB = (meta && meta.labelB) || 'Traza B';

      if (mode === 'fields') {
        var md = [
          '### Diferencias por campo (' + labelA + ' vs ' + labelB + ')',
          '',
          '> `~' + s.modified + '` modificados · `+' + s.added + '` añadidos · `-' + s.removed + '` eliminados · `=' + s.equal + '` iguales',
          '',
          '| Estado | Campo | Ruta | ' + escapeMdCell(labelA) + ' | ' + escapeMdCell(labelB) + ' | Delta |',
          '| :---: | --- | --- | --- | --- | :---: |'
        ];
        for (var i = 0; i < result.rows.length; i++) {
          var r = result.rows[i];
          if (r.type === 'equal') continue;
          var sym = r.type === 'added' ? '+' : r.type === 'removed' ? '-' : '~';
          md.push(
            '| `' + sym + '` | `' + escapeMdCell(r.key) + '` | `' + escapeMdCell(r.path) + '` | ' +
            escapeMdCell(r.leftValue) + ' | ' + escapeMdCell(r.rightValue) + ' | ' +
            (r.delta ? '`' + r.delta.formatted + '`' : '') + ' |'
          );
        }
        return md.join('\n');
      }

      var out = [
        '### Diferencias de líneas (' + labelA + ' vs ' + labelB + ')',
        '',
        '> `~' + s.modified + '` modificadas · `+' + s.added + '` añadidas · `-' + s.removed + '` eliminadas · `=' + s.equal + '` iguales',
        '',
        '```diff'
      ];
      var lastChg = -1;
      for (var j = 0; j < result.rows.length; j++) {
        var row = result.rows[j];
        if (row.type === 'equal') continue;
        if (lastChg !== -1 && j > lastChg + 1) {
          out.push('@@ A:' + (row.leftLine || '-') + ' B:' + (row.rightLine || '-') + ' @@');
        }
        if (row.type === 'removed') {
          out.push('- ' + row.leftText);
        } else if (row.type === 'added') {
          out.push('+ ' + row.rightText);
        } else if (row.type === 'modified') {
          out.push('- ' + row.leftText);
          out.push('+ ' + row.rightText);
        }
        lastChg = j;
      }
      out.push('```');
      return out.join('\n');
    },

    formatFieldsCsv: function (fieldDiffResult) {
      if (!fieldDiffResult || !fieldDiffResult.rows || !fieldDiffResult.stats) return '';
      var s = fieldDiffResult.stats;
      if ((s.modified || 0) + (s.added || 0) + (s.removed || 0) === 0) return '';
      var lines = ['Estado,Campo,Ruta,Valor A,Valor B,Delta'];
      for (var i = 0; i < fieldDiffResult.rows.length; i++) {
        var r = fieldDiffResult.rows[i];
        if (r.type === 'equal') continue;
        var stLabel = r.type === 'added' ? 'AÑADIDO' : r.type === 'removed' ? 'ELIMINADO' : 'MODIFICADO';
        lines.push([
          escapeCsvCell(stLabel),
          escapeCsvCell(r.key),
          escapeCsvCell(r.path),
          escapeCsvCell(r.leftValue),
          escapeCsvCell(r.rightValue),
          escapeCsvCell(r.delta ? r.delta.formatted : '')
        ].join(','));
      }
      return lines.join('\r\n');
    },

    formatHtmlReport: function (result, mode, meta) {
      if (!result || !result.rows || !result.stats) return '';
      var s = result.stats;
      var esc = MMF.escapeHtml;
      var labelA = (meta && meta.labelA) || 'Traza A';
      var labelB = (meta && meta.labelB) || 'Traza B';
      var genDate = new Date().toLocaleString('es-ES');

      function renderInlineHtml(parts, cls) {
        var html = '';
        for (var p = 0; p < parts.length; p++) {
          var part = parts[p];
          html += part.changed
            ? '<span class="' + cls + '">' + esc(part.text) + '</span>'
            : esc(part.text);
        }
        return html;
      }

      var tableHtml = '';
      if (mode === 'fields') {
        var fRows = [];
        for (var i = 0; i < result.rows.length; i++) {
          var fr = result.rows[i];
          if (fr.type === 'equal') continue;
          var fsym = fr.type === 'added' ? '+' : fr.type === 'removed' ? '-' : '~';
          var fl = fr.inlineLeft ? renderInlineHtml(fr.inlineLeft, 'tok-rem') : esc(fr.leftValue);
          var frh = fr.inlineRight ? renderInlineHtml(fr.inlineRight, 'tok-add') : esc(fr.rightValue);
          var dBadge = fr.delta
            ? ' <span class="delta ' + fr.delta.sign + '">' + esc(fr.delta.formatted) + '</span>'
            : '';
          fRows.push(
            '<tr class="row-' + fr.type + '">' +
            '<td class="sym">' + fsym + '</td>' +
            '<td class="key"><strong>' + esc(fr.key) + '</strong><div class="path">' + esc(fr.path) + '</div></td>' +
            '<td class="code">' + fl + '</td>' +
            '<td class="code">' + frh + dBadge + '</td>' +
            '</tr>'
          );
        }
        tableHtml =
          '<table><thead><tr><th style="width:28px"></th><th style="width:28%">Campo / Ruta</th><th>' +
          esc(labelA) + '</th><th>' + esc(labelB) + '</th></tr></thead><tbody>' +
          fRows.join('') + '</tbody></table>';
      } else {
        var lRows = [];
        for (var j = 0; j < result.rows.length; j++) {
          var lr = result.rows[j];
          if (lr.type === 'equal') continue;
          var lsym = lr.type === 'added' ? '+' : lr.type === 'removed' ? '-' : '~';
          var ll = lr.inlineLeft ? renderInlineHtml(lr.inlineLeft, 'tok-rem') : esc(lr.leftText);
          var lrh = lr.inlineRight ? renderInlineHtml(lr.inlineRight, 'tok-add') : esc(lr.rightText);
          lRows.push(
            '<tr class="row-' + lr.type + '">' +
            '<td class="ln">' + (lr.leftLine || '') + '</td>' +
            '<td class="code">' + ll + '</td>' +
            '<td class="sym">' + lsym + '</td>' +
            '<td class="ln">' + (lr.rightLine || '') + '</td>' +
            '<td class="code">' + lrh + '</td>' +
            '</tr>'
          );
        }
        tableHtml =
          '<table><thead><tr><th style="width:42px">A</th><th>' + esc(labelA) +
          '</th><th style="width:26px"></th><th style="width:42px">B</th><th>' +
          esc(labelB) + '</th></tr></thead><tbody>' + lRows.join('') + '</tbody></table>';
      }

      var title = 'Informe Diff · ' + labelA + ' vs ' + labelB;
      return (
        '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">' +
        '<title>' + esc(title) + '</title>' +
        '<style>' +
        'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:24px;color:#0f172a;background:#f8fafc;}' +
        'h1{font-size:18px;margin:0 0 6px;}' +
        '.meta{font-size:12px;color:#475569;margin-bottom:14px;}' +
        '.pills{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;}' +
        '.pill{font-size:12px;font-weight:600;padding:3px 10px;border-radius:999px;}' +
        '.p-eq{background:#e2e8f0;color:#475569;}.p-mod{background:#fef3c7;color:#b45309;}' +
        '.p-add{background:#dcfce7;color:#15803d;}.p-rem{background:#fee2e2;color:#b91c1c;}' +
        'table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #cbd5e1;font-size:12px;}' +
        'th{background:#f1f5f9;text-align:left;padding:7px 9px;border:1px solid #cbd5e1;font-weight:600;}' +
        'td{padding:5px 8px;border:1px solid #e2e8f0;vertical-align:top;}' +
        '.code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;word-break:break-word;}' +
        '.ln{text-align:right;color:#64748b;background:#f8fafc;width:42px;}' +
        '.sym{text-align:center;font-weight:700;width:26px;}' +
        '.path{font-size:10px;color:#64748b;font-weight:400;margin-top:2px;}' +
        '.row-added td{background:#f0fdf4;}.row-added .sym{color:#15803d;}' +
        '.row-removed td{background:#fef2f2;}.row-removed .sym{color:#b91c1c;}' +
        '.row-modified td{background:#fffbeb;}.row-modified .sym{color:#b45309;}' +
        '.tok-rem{background:#fecaca;border-radius:2px;}.tok-add{background:#bbf7d0;border-radius:2px;}' +
        '.delta{font-size:10.5px;font-weight:600;padding:1px 6px;border-radius:999px;margin-left:6px;}' +
        '.delta.pos{background:#dcfce7;color:#15803d;}.delta.neg{background:#fee2e2;color:#b91c1c;}' +
        '@media print{body{margin:8px;background:#fff;}}' +
        '</style></head><body>' +
        '<h1>' + esc(title) + '</h1>' +
        '<div class="meta">Generado con MMFFormat · ' + esc(genDate) + ' · Modo: ' + (mode === 'fields' ? 'Por campos' : 'Líneas') + '</div>' +
        '<div class="pills">' +
        '<span class="pill p-eq">= ' + s.equal + ' iguales</span>' +
        '<span class="pill p-mod">~ ' + s.modified + ' modificados</span>' +
        '<span class="pill p-add">+' + s.added + ' añadidos</span>' +
        '<span class="pill p-rem">-' + s.removed + ' eliminados</span>' +
        '</div>' +
        tableHtml +
        '</body></html>'
      );
    }
  };

  function buildBlockHint(seg, chunk) {
    if (seg.type === 'xml-block' && seg.rootNodes && seg.rootNodes.length > 0) {
      for (var i = 0; i < seg.rootNodes.length; i++) {
        if (seg.rootNodes[i].type === 'xml-element') {
          return '<' + seg.rootNodes[i].tag + '>';
        }
      }
    }
    if (seg.type === 'json-block' && seg.ast) {
      if (seg.ast.type === 'json-object' && seg.ast.entries && seg.ast.entries.length > 0) {
        return '{' + seg.ast.entries[0].key + (seg.ast.entries.length > 1 ? ', …' : '') + '}';
      }
      if (seg.ast.type === 'json-array') {
        return '[' + (seg.ast.items ? seg.ast.items.length : 0) + ' items]';
      }
    }
    if (seg.type === 'http-block' && seg.startLine) {
      return MMF.truncate(seg.startLine.trim(), 28);
    }
    if (seg.type === 'sql-block') {
      return seg.operation ? seg.operation : 'Query';
    }
    if (seg.type === 'csv-block') {
      return (seg.rows ? seg.rows.length : 0) + ' filas';
    }
    var firstLine = chunk.split(/\r?\n/)[0] || '';
    return MMF.truncate(firstLine.trim(), 26);
  }

  function escapeMdCell(val) {
    return String(val === undefined || val === null ? '' : val)
      .replace(/\r?\n/g, ' ↵ ')
      .replace(/\|/g, '\\|');
  }

  function escapeCsvCell(val) {
    var s = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function parseIgnoreFieldsList(raw) {
    var set = new Set();
    if (!raw || typeof raw !== 'string') return set;
    var parts = raw.split(/[,;\s]+/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim().toLowerCase();
      if (p) set.add(p.replace(/^@/, ''));
    }
    return set;
  }

  function compileIgnoreRegex(pattern) {
    var raw = String(pattern || '').trim();
    if (!raw) return { re: null, error: null };
    try {
      return { re: new RegExp(raw, 'g'), error: null };
    } catch (e) {
      return { re: null, error: e && e.message ? e.message : 'Regex inválida' };
    }
  }

  function cloneOptionsWithRegex(opts, rxInfo) {
    return {
      formatBeforeDiff: opts.formatBeforeDiff,
      sortKeys: opts.sortKeys,
      ignoreTimestamps: opts.ignoreTimestamps,
      ignoreUuids: opts.ignoreUuids,
      ignoreWhitespace: opts.ignoreWhitespace,
      ignoreCase: opts.ignoreCase,
      ignoreXmlAttrs: opts.ignoreXmlAttrs,
      ignoreXmlNs: opts.ignoreXmlNs,
      ignoreFields: opts.ignoreFields,
      ignoreRegex: opts.ignoreRegex,
      indent: opts.indent,
      _compiledRegex: rxInfo
    };
  }

  function applySafeRegexReplace(text, re, replacement) {
    var safe = new RegExp(re.source, re.flags.indexOf('g') === -1 ? re.flags + 'g' : re.flags);
    var out = '';
    var lastIdx = 0;
    var m;
    var guard = 0;
    while ((m = safe.exec(text)) !== null && guard < 100000) {
      guard += 1;
      out += text.slice(lastIdx, m.index) + replacement;
      lastIdx = m.index + m[0].length;
      if (m[0].length === 0) {
        if (safe.lastIndex >= text.length) break;
        safe.lastIndex += 1;
      }
    }
    out += text.slice(lastIdx);
    return out;
  }

  function stripXmlNamespacesText(text) {
    var out = String(text || '');
    out = out.replace(/\s+xmlns(?::[\w.-]+)?\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
    out = out.replace(/(<\/?)([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)/g, '$1$3');
    return out;
  }

  function stripXmlAttrsText(text) {
    var s = String(text || '');
    if (s.indexOf('<') === -1) return s;
    var out = '';
    var i = 0;
    var len = s.length;
    while (i < len) {
      var lt = s.indexOf('<', i);
      if (lt === -1) {
        out += s.slice(i);
        break;
      }
      out += s.slice(i, lt);
      if (s.slice(lt, lt + 4) === '<!--') {
        var endC = s.indexOf('-->', lt + 4);
        if (endC === -1) {
          out += s.slice(lt);
          break;
        }
        out += s.slice(lt, endC + 3);
        i = endC + 3;
        continue;
      }
      if (s.slice(lt, lt + 9) === '<![CDATA[') {
        var endCd = s.indexOf(']]>', lt + 9);
        if (endCd === -1) {
          out += s.slice(lt);
          break;
        }
        out += s.slice(lt, endCd + 3);
        i = endCd + 3;
        continue;
      }
      if (s.slice(lt, lt + 2) === '<?' || s.slice(lt, lt + 2) === '<!') {
        var endPi = s.indexOf('>', lt + 2);
        if (endPi === -1) {
          out += s.slice(lt);
          break;
        }
        out += s.slice(lt, endPi + 1);
        i = endPi + 1;
        continue;
      }
      // Regular opening or closing tag
      var mTag = /^<(\/?[A-Za-z_][\w.:-]*)/.exec(s.slice(lt));
      if (!mTag) {
        out += '<';
        i = lt + 1;
        continue;
      }
      var tagName = mTag[1];
      var p = lt + mTag[0].length;
      var inQuote = '';
      var selfClose = false;
      var foundEnd = false;
      while (p < len) {
        var ch = s.charAt(p);
        if (inQuote) {
          if (ch === inQuote) inQuote = '';
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === '>') {
          var prevNonWs = p - 1;
          while (prevNonWs > lt && /\s/.test(s.charAt(prevNonWs))) prevNonWs -= 1;
          selfClose = s.charAt(prevNonWs) === '/';
          foundEnd = true;
          p += 1;
          break;
        }
        p += 1;
      }
      if (!foundEnd || tagName.charAt(0) === '/') {
        out += s.slice(lt, p);
      } else {
        out += '<' + tagName + (selfClose ? '/>' : '>');
      }
      i = p;
    }
    return out;
  }

  function stripNsFromKey(key) {
    if (!key) return key;
    if (key.charAt(0) === '@') {
      return '@' + key.slice(1).replace(/^[A-Za-z_][\w.-]*:/, '');
    }
    return key.replace(/^[A-Za-z_][\w.-]*:/, '');
  }

  function stripNsFromPath(pathStr) {
    return String(pathStr || '')
      .replace(/(\/|@)[A-Za-z_][\w.-]*:([A-Za-z_][\w.-]*)/g, '$1$2');
  }

  function maskIgnoredFieldsInText(text, fieldSet) {
    var lines = String(text || '').split(/\r?\n/);
    var keys = [];
    fieldSet.forEach(function (k) { keys.push(k); });
    if (keys.length === 0) return text;
    var keyAlt = keys.map(MMF.escapeRegExp).join('|');

    var jsonRe = new RegExp('^(\\s*"(?:' + keyAlt + ')"\\s*:\\s*)(?:"(?:\\\\.|[^"\\\\])*"|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|true|false|null)(\\s*,?\\s*)$', 'i');
    var xmlRe = new RegExp('<(?:[\\w.-]+:)?(' + keyAlt + ')(?:\\s[^>]*)?>[^<]*<\\/(?:[\\w.-]+:)?\\1>', 'gi');
    var kvRe = new RegExp('(^|[,;\\s])(' + keyAlt + ')(\\s*[:=]\\s*)([^,;\\r\\n]+)', 'gi');

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (jsonRe.test(line)) {
        lines[i] = line.replace(jsonRe, '$1"<IGNORED>"$2');
        continue;
      }
      var next = line.replace(xmlRe, '<$1><IGNORED></$1>');
      if (next !== line) {
        lines[i] = next;
        continue;
      }
      // Avoid masking normal JSON lines with nested objects/arrays
      if (!/^\s*"[^"]+"\s*:\s*[{[]/.test(line)) {
        lines[i] = line.replace(kvRe, '$1$2$3<IGNORED>');
      }
    }
    return lines.join('\n');
  }

  function rewriteSmartListPaths(items) {
    // Group JSON array items: e.g. $.pedido.lineas[0].sku -> groupKey="json:$.pedido.lineas"
    // Group XML repeated elements: e.g. /catalogo/producto[1]/id -> groupKey="xml:/catalogo/producto"
    var groups = {};
    var jsonDirectRe = /^(.+)\[(\d+)\]\.([^.[\]]+)$/;
    var jsonDescRe = /^(.+)\[(\d+)\]([./].*)$/;
    var xmlDirectRe = /^(.+\/[^/[@]+)\[(\d+)\]\/([^/[\]]+)$/;
    var xmlDescRe = /^(.+\/[^/[@]+)\[(\d+)\](\/.*)$/;

    for (var i = 0; i < items.length; i++) {
      var p = items[i].matchBase;
      if (!p) continue;
      var mj = jsonDirectRe.exec(p);
      if (mj) {
        var gkJ = 'J|' + mj[1];
        if (!groups[gkJ]) groups[gkJ] = { kind: 'J', prefix: mj[1], elements: {}, keyOrder: [] };
        var idxJ = mj[2];
        if (!groups[gkJ].elements[idxJ]) groups[gkJ].elements[idxJ] = {};
        if (groups[gkJ].elements[idxJ][mj[3]] === undefined) {
          groups[gkJ].elements[idxJ][mj[3]] = items[i].value;
        }
        continue;
      }
      var mx = xmlDirectRe.exec(p);
      if (mx) {
        var gkX = 'X|' + mx[1];
        if (!groups[gkX]) groups[gkX] = { kind: 'X', prefix: mx[1], elements: {}, keyOrder: [] };
        var idxX = mx[2];
        if (!groups[gkX].elements[idxX]) groups[gkX].elements[idxX] = {};
        if (groups[gkX].elements[idxX][mx[3]] === undefined) {
          groups[gkX].elements[idxX][mx[3]] = items[i].value;
        }
      }
    }

    var replacementByPrefix = {};
    var groupKeys = Object.keys(groups);
    for (var g = 0; g < groupKeys.length; g++) {
      var grp = groups[groupKeys[g]];
      var indices = Object.keys(grp.elements);
      if (indices.length < 1) continue;
      var chosenKey = pickNaturalKey(grp.elements, indices);
      if (!chosenKey) continue;
      var map = {};
      for (var ii = 0; ii < indices.length; ii++) {
        var idxStr = indices[ii];
        var val = grp.elements[idxStr][chosenKey];
        if (val !== undefined && val !== '') {
          var cleanChosen = chosenKey.replace(/^@/, '');
          map[idxStr] = cleanChosen + '=' + String(val).replace(/[\[\]]/g, '_');
        }
      }
      replacementByPrefix[grp.kind + '|' + grp.prefix] = map;
    }

    if (Object.keys(replacementByPrefix).length === 0) return;

    for (var k = 0; k < items.length; k++) {
      var pathStr = items[k].matchBase;
      if (!pathStr) continue;
      // Rewrite innermost / matching prefixes
      var mjd = jsonDescRe.exec(pathStr);
      if (mjd) {
        var jMap = replacementByPrefix['J|' + mjd[1]];
        if (jMap && jMap[mjd[2]]) {
          items[k].matchBase = mjd[1] + '[' + jMap[mjd[2]] + ']' + mjd[3];
          continue;
        }
      }
      var mxd = xmlDescRe.exec(pathStr);
      if (mxd) {
        var xMap = replacementByPrefix['X|' + mxd[1]];
        if (xMap && xMap[mxd[2]]) {
          items[k].matchBase = mxd[1] + '[' + xMap[mxd[2]] + ']' + mxd[3];
        }
      }
    }
  }

  function pickNaturalKey(elementsMap, indices) {
    var total = indices.length;
    var minNeeded = Math.max(1, Math.ceil(total * 0.8));
    var availableKeys = {};
    for (var i = 0; i < total; i++) {
      var obj = elementsMap[indices[i]];
      var ks = Object.keys(obj);
      for (var j = 0; j < ks.length; j++) {
        var k = ks[j];
        var norm = k.replace(/^@/, '').toLowerCase();
        if (!availableKeys[norm]) availableKeys[norm] = k;
      }
    }

    for (var p = 0; p < SMART_KEY_PRIORITY.length; p++) {
      var candNorm = SMART_KEY_PRIORITY[p];
      var actualKey = availableKeys[candNorm];
      if (!actualKey) continue;
      var seen = {};
      var validCount = 0;
      var allUnique = true;
      for (var ii = 0; ii < total; ii++) {
        var v = elementsMap[indices[ii]][actualKey];
        if (v === undefined || v === null) continue;
        var vs = String(v).trim();
        if (!vs || vs.length > 60) continue;
        if (seen[vs]) {
          allUnique = false;
          break;
        }
        seen[vs] = true;
        validCount += 1;
      }
      if (allUnique && validCount >= minNeeded) {
        return actualKey;
      }
    }
    return null;
  }

  function computeNumericDelta(valA, valB) {
    var a = String(valA === undefined || valA === null ? '' : valA).trim();
    var b = String(valB === undefined || valB === null ? '' : valB).trim();
    if (!a || !b) return null;
    var numRe = /^-?\d+(?:\.\d+)?$/;
    if (!numRe.test(a) || !numRe.test(b)) return null;
    if (a.replace(/[-.]/g, '').length >= 16 || b.replace(/[-.]/g, '').length >= 16) return null;
    var na = Number(a);
    var nb = Number(b);
    if (!isFinite(na) || !isFinite(nb) || na === nb) return null;
    var clean = Number((nb - na).toFixed(6));
    if (clean === 0) return null;
    return {
      diff: clean,
      sign: clean > 0 ? 'pos' : 'neg',
      formatted: (clean > 0 ? '+' : '') + String(clean)
    };
  }

  var _lineCache = { A: null, B: null };

  function prepareLineDiffSide(diffApi, slot, rawText, opts) {
    var raw = String(rawText || '');
    if (!raw.trim()) return '';
    var formatFlag = opts.formatBeforeDiff !== false || !!opts.sortKeys;
    var indentStr = typeof opts.indent === 'string' ? opts.indent : '  ';
    var key =
      (formatFlag ? '1' : '0') +
      '|' + (opts.sortKeys ? '1' : '0') +
      '|' + (opts.ignoreTimestamps ? '1' : '0') +
      '|' + (opts.ignoreUuids ? '1' : '0') +
      '|' + (opts.ignoreWhitespace ? '1' : '0') +
      '|' + (opts.ignoreCase ? '1' : '0') +
      '|' + (opts.ignoreXmlAttrs ? '1' : '0') +
      '|' + (opts.ignoreXmlNs ? '1' : '0') +
      '|' + String(opts.ignoreFields || '') +
      '|' + String(opts.ignoreRegex || '') +
      '|' + indentStr;
    var hit = _lineCache[slot];
    if (hit && hit.raw === raw && hit.key === key) {
      return hit.result;
    }
    var out = raw;
    if (formatFlag) {
      out = MMF.formatter.formatTrace(MMF.parseTrace(raw), {
        indent: indentStr,
        expandEmbedded: true,
        sortKeys: !!opts.sortKeys,
        preserveCsvRaw: true
      });
    }
    out = diffApi.normalizeText(out, opts);
    _lineCache[slot] = { raw: raw, key: key, result: out };
    return out;
  }

  function lcsDiff(a, b) {
    var n = a.length;
    var m = b.length;
    var prefix = 0;
    while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
      prefix += 1;
    }
    var suffix = 0;
    while (
      suffix < n - prefix &&
      suffix < m - prefix &&
      a[n - 1 - suffix] === b[m - 1 - suffix]
    ) {
      suffix += 1;
    }

    var ops = [];
    for (var p = 0; p < prefix; p++) {
      ops.push({ type: 'equal', leftIdx: p, rightIdx: p, text: a[p] });
    }

    var midN = n - prefix - suffix;
    var midM = m - prefix - suffix;
    if (midN === 0) {
      for (var aj = 0; aj < midM; aj++) {
        ops.push({ type: 'added', rightIdx: prefix + aj, text: b[prefix + aj] });
      }
    } else if (midM === 0) {
      for (var ai = 0; ai < midN; ai++) {
        ops.push({ type: 'removed', leftIdx: prefix + ai, text: a[prefix + ai] });
      }
    } else {
      var aMid = a.slice(prefix, n - suffix);
      var bMid = b.slice(prefix, m - suffix);
      var midOps = (midN * midM <= DP_CELL_LIMIT)
        ? dpDiffMid(aMid, bMid, prefix)
        : myersDiffMid(aMid, bMid, prefix);
      for (var k = 0; k < midOps.length; k++) {
        ops.push(midOps[k]);
      }
    }

    for (var s = 0; s < suffix; s++) {
      var li = n - suffix + s;
      var ri = m - suffix + s;
      ops.push({ type: 'equal', leftIdx: li, rightIdx: ri, text: a[li] });
    }
    return ops;
  }

  function dpDiffMid(aMid, bMid, offset) {
    var midN = aMid.length;
    var midM = bMid.length;
    var dp = new Int32Array((midN + 1) * (midM + 1));
    var stride = midM + 1;
    for (var i = midN - 1; i >= 0; i--) {
      for (var j = midM - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) {
          dp[i * stride + j] = 1 + dp[(i + 1) * stride + (j + 1)];
        } else {
          var down = dp[(i + 1) * stride + j];
          var right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    var ops = [];
    var x = 0;
    var y = 0;
    while (x < midN && y < midM) {
      if (aMid[x] === bMid[y]) {
        ops.push({ type: 'equal', leftIdx: offset + x, rightIdx: offset + y, text: aMid[x] });
        x += 1;
        y += 1;
      } else if (dp[(x + 1) * stride + y] >= dp[x * stride + (y + 1)]) {
        ops.push({ type: 'removed', leftIdx: offset + x, text: aMid[x] });
        x += 1;
      } else {
        ops.push({ type: 'added', rightIdx: offset + y, text: bMid[y] });
        y += 1;
      }
    }
    while (x < midN) {
      ops.push({ type: 'removed', leftIdx: offset + x, text: aMid[x] });
      x += 1;
    }
    while (y < midM) {
      ops.push({ type: 'added', rightIdx: offset + y, text: bMid[y] });
      y += 1;
    }
    return ops;
  }

  function myersDiffMid(aMid, bMid, offset) {
    var n = aMid.length;
    var m = bMid.length;
    var max = Math.min(n + m, MYERS_MAX_D);
    var vOffset = max + 1;
    var v = new Int32Array(2 * vOffset + 1);
    var trace = [];

    for (var d = 0; d <= max; d++) {
      var snap = new Int32Array(2 * d + 3);
      for (var sk = -d; sk <= d; sk += 1) {
        snap[sk + d + 1] = v[vOffset + sk];
      }
      trace.push(snap);

      for (var k = -d; k <= d; k += 2) {
        var x;
        if (k === -d || (k !== d && v[vOffset + k - 1] < v[vOffset + k + 1])) {
          x = v[vOffset + k + 1];
        } else {
          x = v[vOffset + k - 1] + 1;
        }
        var y = x - k;
        while (x < n && y < m && aMid[x] === bMid[y]) {
          x += 1;
          y += 1;
        }
        v[vOffset + k] = x;
        if (x >= n && y >= m) {
          return backtrackMyers(trace, aMid, bMid, offset, n, m);
        }
      }
    }

    // Fallback when traces diverge beyond MYERS_MAX_D: emit removed then added without freezing UI
    var fbOps = [];
    for (var ri = 0; ri < n; ri++) {
      fbOps.push({ type: 'removed', leftIdx: offset + ri, text: aMid[ri] });
    }
    for (var ai = 0; ai < m; ai++) {
      fbOps.push({ type: 'added', rightIdx: offset + ai, text: bMid[ai] });
    }
    return fbOps;
  }

  function backtrackMyers(trace, aMid, bMid, offset, n, m) {
    var x = n;
    var y = m;
    var rev = [];
    for (var d = trace.length - 1; d >= 0; d--) {
      var snap = trace[d];
      var k = x - y;
      var prevK;
      if (d === 0) {
        prevK = 0;
      } else if (k === -d || (k !== d && snap[k - 1 + d + 1] < snap[k + 1 + d + 1])) {
        prevK = k + 1;
      } else {
        prevK = k - 1;
      }
      var prevX = d === 0 ? 0 : snap[prevK + d + 1];
      var prevY = prevX - prevK;

      while (x > prevX && y > prevY) {
        x -= 1;
        y -= 1;
        rev.push({ type: 'equal', leftIdx: offset + x, rightIdx: offset + y, text: aMid[x] });
      }
      if (d > 0) {
        if (x === prevX) {
          y -= 1;
          rev.push({ type: 'added', rightIdx: offset + y, text: bMid[y] });
        } else {
          x -= 1;
          rev.push({ type: 'removed', leftIdx: offset + x, text: aMid[x] });
        }
      }
    }
    rev.reverse();
    return rev;
  }

  function pushMergedPart(arr, text, changed) {
    if (!text) return;
    if (arr.length > 0 && arr[arr.length - 1].changed === changed) {
      arr[arr.length - 1].text += text;
    } else {
      arr.push({ text: text, changed: changed });
    }
  }

  function tokenizeLineForSim(str) {
    var s = String(str || '').trim();
    if (!s) return { s: '', len: 0, words: [], counts: null, totalChars: 0 };
    var words = s.toLowerCase().match(/[a-z0-9_\u00C0-\u024F]+/g) || [];
    var counts = Object.create(null);
    var totalChars = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      counts[w] = (counts[w] || 0) + 1;
      totalChars += w.length;
    }
    return { s: s, len: s.length, words: words, counts: counts, totalChars: totalChars };
  }

  function simPreTokenized(tA, tB) {
    if (!tA.len && !tB.len) return 1;
    if (!tA.len || !tB.len) return 0;
    if (tA.s === tB.s) return 1;
    var maxLen = Math.max(tA.len, tB.len);
    var minLen = Math.min(tA.len, tB.len);
    if (minLen / maxLen < 0.15) return 0;
    if (tA.words.length === 0 || tB.words.length === 0) {
      var p = 0;
      while (p < minLen && tA.s.charAt(p) === tB.s.charAt(p)) p += 1;
      return p / maxLen;
    }
    var sharedChars = 0;
    var denom = tA.totalChars + tB.totalChars;
    if (denom <= 0) return 0;
    var small = tA.words.length <= tB.words.length ? tA : tB;
    var big = small === tA ? tB : tA;
    var bigCounts = big.counts;
    var used = Object.create(null);
    for (var i = 0; i < small.words.length; i++) {
      var w = small.words[i];
      var avail = bigCounts[w];
      if (!avail) continue;
      var u = used[w] || 0;
      if (u < avail) {
        used[w] = u + 1;
        sharedChars += w.length * 2;
      }
    }
    return sharedChars / denom;
  }

  function alignRemovedAddedRuns(removedRun, addedRun) {
    var rLen = removedRun.length;
    var aLen = addedRun.length;
    if (rLen === 0 || aLen === 0) return [];

    // Pre-tokenize each line ONCE: O(R + A) instead of O(R * A) regexes
    var tokR = new Array(rLen);
    var tokA = new Array(aLen);
    var ri, ai;
    for (ri = 0; ri < rLen; ri++) tokR[ri] = tokenizeLineForSim(removedRun[ri].text);
    for (ai = 0; ai < aLen; ai++) tokA[ai] = tokenizeLineForSim(addedRun[ai].text);

    // Small blocks: exact pre-tokenized cross check (fast: <= 2,500 pairs < 1 ms)
    if (rLen * aLen <= 2500) {
      var smallCands = [];
      for (ri = 0; ri < rLen; ri++) {
        for (ai = 0; ai < aLen; ai++) {
          var s0 = simPreTokenized(tokR[ri], tokA[ai]);
          if (s0 >= 0.35) smallCands.push({ ri: ri, ai: ai, sim: s0 });
        }
      }
      smallCands.sort(function (x, y) { return y.sim - x.sim || (x.ri - y.ri) || (x.ai - y.ai); });
      var usedR = [];
      var usedA = [];
      var picked = [];
      for (var ci = 0; ci < smallCands.length; ci++) {
        var c = smallCands[ci];
        if (usedR[c.ri] || usedA[c.ai]) continue;
        // Enforce strict monotonicity (no crossing pairs)
        var crosses = false;
        for (var pi = 0; pi < picked.length; pi++) {
          if ((c.ri < picked[pi].ri && c.ai > picked[pi].ai) || (c.ri > picked[pi].ri && c.ai < picked[pi].ai)) {
            crosses = true;
            break;
          }
        }
        if (crosses) continue;
        usedR[c.ri] = true;
        usedA[c.ai] = true;
        picked.push(c);
      }
      picked.sort(function (x, y) { return x.ri - y.ri; });
      return picked;
    }

    // Large blocks: inverted token index over addedRun + O(N log N) monotonic LIS.
    // Handles arbitrary offset shifts (e.g. +100 or +1000 inserted header lines) in linear time.
    var inv = Object.create(null);
    var maxPosting = Math.max(12, Math.min(40, Math.floor(aLen * 0.12)));
    for (ai = 0; ai < aLen; ai++) {
      var wordsA = tokA[ai].words;
      var seenW = Object.create(null);
      for (var wi = 0; wi < wordsA.length; wi++) {
        var w = wordsA[wi];
        if (seenW[w]) continue;
        seenW[w] = true;
        var list = inv[w];
        if (list === null) continue; // too frequent, already excluded
        if (!list) {
          inv[w] = [ai];
        } else if (list.length >= maxPosting) {
          inv[w] = null;
        } else {
          list.push(ai);
        }
      }
    }

    var delta = aLen - rLen;
    var bestMatch = [];
    for (ri = 0; ri < rLen; ri++) {
      var tr = tokR[ri];
      var candSet = Object.create(null);
      var candList = [];
      for (var wj = 0; wj < tr.words.length; wj++) {
        var post = inv[tr.words[wj]];
        if (!post) continue;
        for (var pk = 0; pk < post.length; pk++) {
          var candAi = post[pk];
          if (!candSet[candAi]) {
            candSet[candAi] = true;
            candList.push(candAi);
          }
        }
      }
      // Also probe local positions (same index and shifted by delta) as fallback
      var probes = [ri, ri + delta, ri - 1, ri + 1, ri + delta - 1, ri + delta + 1];
      for (var pr = 0; pr < probes.length; pr++) {
        var pa = probes[pr];
        if (pa >= 0 && pa < aLen && !candSet[pa]) {
          candSet[pa] = true;
          candList.push(pa);
        }
      }

      var bestAi = -1;
      var bestSim = 0.3499;
      var bestDist = 1e9;
      for (var cl = 0; cl < candList.length; cl++) {
        var aIdx = candList[cl];
        var sim = simPreTokenized(tr, tokA[aIdx]);
        var dist = Math.abs((aIdx - ri) - delta);
        if (sim > bestSim + 1e-6 || (Math.abs(sim - bestSim) <= 1e-6 && sim >= 0.35 && dist < bestDist)) {
          bestSim = sim;
          bestAi = aIdx;
          bestDist = dist;
        }
      }
      if (bestAi !== -1) {
        bestMatch.push({ ri: ri, ai: bestAi, sim: bestSim });
      }
    }

    if (bestMatch.length === 0) return [];

    // Patience LIS on bestMatch[].ai so returned pairs are strictly increasing in both ri and ai
    var tails = [];
    var tailIdx = [];
    var prevLink = new Array(bestMatch.length);
    for (var m = 0; m < bestMatch.length; m++) {
      var val = bestMatch[m].ai;
      var lo = 0;
      var hi = tails.length;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (tails[mid] < val) lo = mid + 1;
        else hi = mid;
      }
      tails[lo] = val;
      tailIdx[lo] = m;
      prevLink[m] = lo > 0 ? tailIdx[lo - 1] : -1;
    }

    var lis = [];
    var cur = tailIdx[tails.length - 1];
    while (cur !== -1) {
      lis.push(bestMatch[cur]);
      cur = prevLink[cur];
    }
    lis.reverse();
    return lis;
  }

  function computeWordDiff(strA, strB) {
    strA = strA == null ? '' : String(strA);
    strB = strB == null ? '' : String(strB);
    var tokA = strA.match(/\w+|\s+|[^\w\s]+/g) || [strA];
    var tokB = strB.match(/\w+|\s+|[^\w\s]+/g) || [strB];
    if (tokA.length > 120 || tokB.length > 120) {
      return {
        left: [{ text: strA, changed: true }],
        right: [{ text: strB, changed: true }]
      };
    }
    var ops = lcsDiff(tokA, tokB);
    var leftParts = [];
    var rightParts = [];
    var i = 0;
    while (i < ops.length) {
      var o = ops[i];
      if (o.type === 'equal') {
        pushMergedPart(leftParts, o.text, false);
        pushMergedPart(rightParts, o.text, false);
        i += 1;
        continue;
      }
      var remStr = '';
      var addStr = '';
      while (i < ops.length && ops[i].type === 'removed') {
        remStr += ops[i].text;
        i += 1;
      }
      while (i < ops.length && ops[i].type === 'added') {
        addStr += ops[i].text;
        i += 1;
      }

      if (remStr && addStr) {
        var minLen = Math.min(remStr.length, addStr.length);
        var pLen = 0;
        while (pLen < minLen && remStr.charAt(pLen) === addStr.charAt(pLen)) {
          pLen += 1;
        }
        var sLen = 0;
        while (
          sLen < minLen - pLen &&
          remStr.charAt(remStr.length - 1 - sLen) === addStr.charAt(addStr.length - 1 - sLen)
        ) {
          sLen += 1;
        }
        if (pLen + sLen >= 2) {
          if (pLen > 0) {
            var prefix = remStr.slice(0, pLen);
            pushMergedPart(leftParts, prefix, false);
            pushMergedPart(rightParts, prefix, false);
          }
          pushMergedPart(leftParts, remStr.slice(pLen, remStr.length - sLen), true);
          pushMergedPart(rightParts, addStr.slice(pLen, addStr.length - sLen), true);
          if (sLen > 0) {
            var suffix = remStr.slice(remStr.length - sLen);
            pushMergedPart(leftParts, suffix, false);
            pushMergedPart(rightParts, suffix, false);
          }
        } else {
          pushMergedPart(leftParts, remStr, true);
          pushMergedPart(rightParts, addStr, true);
        }
      } else {
        if (remStr) pushMergedPart(leftParts, remStr, true);
        if (addStr) pushMergedPart(rightParts, addStr, true);
      }
    }
    return { left: leftParts, right: rightParts };
  }
})(window);
