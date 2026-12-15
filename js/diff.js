(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Side-by-side Diff engine with pre-formatting, normalization, and auto Request/Response split.
   */
  MMF.diff = {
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

    normalizeText: function (text, options) {
      var opts = options || {};
      var out = String(text || '');
      if (opts.ignoreTimestamps) {
        out = out.replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '<TIMESTAMP>');
      }
      if (opts.ignoreUuids) {
        out = out.replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '<UUID>');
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
      var textA = prepareLineDiffSide(this, 'A', rawA, opts);
      var textB = prepareLineDiffSide(this, 'B', rawB, opts);

      var linesA = textA === '' ? [] : textA.split(/\r?\n/);
      var linesB = textB === '' ? [] : textB.split(/\r?\n/);

      // LCS DP on lines (cap at 1500 lines per side to keep O(N*M) instant)
      var ops = lcsDiff(linesA.slice(0, 1500), linesB.slice(0, 1500));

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

        // Collect contiguous removed then added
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
        for (var p = 0; p < pairCount; p++) {
          var rem = removedRun[p];
          var add = addedRun[p];
          stats.modified += 1;
          var inline = computeWordDiff(rem.text, add.text);
          rows.push({
            type: 'modified',
            leftLine: rem.leftIdx + 1,
            rightLine: add.rightIdx + 1,
            leftText: rem.text,
            rightText: add.text,
            inlineLeft: inline.left,
            inlineRight: inline.right
          });
        }
        for (var r = pairCount; r < removedRun.length; r++) {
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
        for (var a = pairCount; a < addedRun.length; a++) {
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

      return { rows: rows, stats: stats };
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

      function extractIndexed(raw) {
        if (!raw || !raw.trim()) return { list: [], map: {} };
        var ast = MMF.parseTrace(raw);
        var pairs = MMF.analyzer.extractFieldPairs(ast).fields || [];
        var list = [];
        var map = {};
        var seenCount = {};

        for (var i = 0; i < pairs.length; i++) {
          var f = pairs[i];
          var cleanKey = String(f.key || '').toLowerCase();
          var noAtKey = cleanKey.replace(/^@/, '');
          if (ignoreSet.has(cleanKey) || ignoreSet.has(noAtKey)) continue;

          var basePath = (f.path || f.source + ':' + f.key).replace(/^LOG:L\d+\./, 'LOG.');
          seenCount[basePath] = (seenCount[basePath] || 0) + 1;
          var matchKey = seenCount[basePath] > 1 ? basePath + ' #' + seenCount[basePath] : basePath;

          var item = {
            matchKey: matchKey,
            key: f.key,
            path: basePath,
            source: f.source,
            value: f.displayValue === undefined || f.displayValue === null ? '' : String(f.displayValue)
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
            inlineLeft: null,
            inlineRight: null
          });
        } else {
          var normA = this.normalizeText(itemA.value, opts);
          var normB = this.normalizeText(itemB.value, opts);
          if (normA === normB) {
            stats.equal += 1;
            rows.push({
              type: 'equal',
              key: ref.key,
              path: ref.path,
              source: ref.source,
              leftValue: itemA.value,
              rightValue: itemB.value,
              inlineLeft: null,
              inlineRight: null
            });
          } else {
            stats.modified += 1;
            var inline = computeWordDiff(itemA.value, itemB.value);
            rows.push({
              type: 'modified',
              key: ref.key,
              path: ref.path,
              source: ref.source,
              leftValue: itemA.value,
              rightValue: itemB.value,
              inlineLeft: inline.left,
              inlineRight: inline.right
            });
          }
        }
      }

      return { rows: rows, stats: stats };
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
          lines.push('~ ' + label + ': "' + r.leftValue + '" → "' + r.rightValue + '"');
        } else if (r.type === 'added') {
          lines.push('+ ' + label + ': "' + r.rightValue + '"');
        } else if (r.type === 'removed') {
          lines.push('- ' + label + ': "' + r.leftValue + '"');
        }
      }
      return lines.join('\n');
    }
  };

  function parseIgnoreFieldsList(raw) {
    var set = new Set();
    if (!raw || typeof raw !== 'string') return set;
    var parts = raw.split(/[,;\s]+/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim().toLowerCase();
      if (p) set.add(p);
    }
    return set;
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
        sortKeys: !!opts.sortKeys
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

      var x = 0;
      var y = 0;
      while (x < midN && y < midM) {
        if (aMid[x] === bMid[y]) {
          ops.push({ type: 'equal', leftIdx: prefix + x, rightIdx: prefix + y, text: aMid[x] });
          x += 1;
          y += 1;
        } else if (dp[(x + 1) * stride + y] >= dp[x * stride + (y + 1)]) {
          ops.push({ type: 'removed', leftIdx: prefix + x, text: aMid[x] });
          x += 1;
        } else {
          ops.push({ type: 'added', rightIdx: prefix + y, text: bMid[y] });
          y += 1;
        }
      }
      while (x < midN) {
        ops.push({ type: 'removed', leftIdx: prefix + x, text: aMid[x] });
        x += 1;
      }
      while (y < midM) {
        ops.push({ type: 'added', rightIdx: prefix + y, text: bMid[y] });
        y += 1;
      }
    }

    for (var s = 0; s < suffix; s++) {
      var li = n - suffix + s;
      var ri = m - suffix + s;
      ops.push({ type: 'equal', leftIdx: li, rightIdx: ri, text: a[li] });
    }
    return ops;
  }

  function pushMergedPart(arr, text, changed) {
    if (!text) return;
    if (arr.length > 0 && arr[arr.length - 1].changed === changed) {
      arr[arr.length - 1].text += text;
    } else {
      arr.push({ text: text, changed: changed });
    }
  }

  function computeWordDiff(strA, strB) {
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
