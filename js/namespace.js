(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  MMF.VERSION = '1.0.0';
  MMF.MAX_EMBED_DEPTH = 6;

  var _uidCounter = 0;

  MMF.resetUid = function () {
    _uidCounter = 0;
  };

  MMF.uid = function (prefix) {
    _uidCounter += 1;
    return (prefix || 'n') + '_' + _uidCounter;
  };

  MMF.escapeHtml = function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  MMF.escapeRegExp = function (str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

  MMF.unescapeXmlEntities = function (str) {
    if (typeof str !== 'string' || str.indexOf('&') === -1) return str;
    return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|quot|apos|lt|gt|amp);/g, function (m, ent) {
      switch (ent) {
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        default:
          if (ent.charAt(0) === '#') {
            var code =
              ent.charAt(1) === 'x' || ent.charAt(1) === 'X'
                ? parseInt(ent.slice(2), 16)
                : parseInt(ent.slice(1), 10);
            if (!isNaN(code) && code >= 0 && code <= 0x10ffff) {
              try {
                return String.fromCodePoint(code);
              } catch (e) {
                return m;
              }
            }
          }
          return m;
      }
    });
  };

  MMF.escapeXmlEntities = function (str, forAttribute) {
    if (str === null || str === undefined) return '';
    var out = String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    if (forAttribute) {
      out = out.replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    }
    return out;
  };

  MMF.debounce = function (fn, delay) {
    var timer = null;
    return function () {
      var ctx = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(ctx, args);
      }, delay);
    };
  };

  MMF.formatBytes = function (bytes) {
    if (bytes === 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  };

  var _lcCacheText = null;
  var _lcCacheStarts = null;

  MMF.lineColFromOffset = function (fullText, offset) {
    if (!fullText || offset <= 0) return { line: 1, col: 1 };
    var len = fullText.length;
    var limit = offset > len ? len : offset;
    if (fullText !== _lcCacheText) {
      var starts = [0];
      var idx = 0;
      while ((idx = fullText.indexOf('\n', idx)) !== -1) {
        idx += 1;
        starts.push(idx);
      }
      _lcCacheText = fullText;
      _lcCacheStarts = starts;
    }
    var arr = _lcCacheStarts;
    var lo = 0;
    var hi = arr.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >>> 1;
      if (arr[mid] <= limit) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    var lineIdx = hi < 0 ? 0 : hi;
    return { line: lineIdx + 1, col: limit - arr[lineIdx] + 1 };
  };

  MMF.copyToClipboard = function (text) {
    var str = text === undefined || text === null ? '' : String(text);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(str).catch(function () {
        return fallbackCopy(str);
      });
    }
    return Promise.resolve(fallbackCopy(str));
  };

  function fallbackCopy(str) {
    try {
      var ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  MMF.downloadFile = function (filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  };

  MMF.countLines = function (str) {
    if (!str) return 0;
    var s = String(str);
    var count = 1;
    var len = s.length;
    for (var i = 0; i < len; i++) {
      var code = s.charCodeAt(i);
      if (code === 10) {
        count += 1;
      } else if (code === 13) {
        count += 1;
        if (i + 1 < len && s.charCodeAt(i + 1) === 10) i += 1;
      }
    }
    return count;
  };

  MMF.csvEscape = function (value, delimiter) {
    if (value === null || value === undefined) return '';
    var delim = delimiter || ',';
    var s = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (s.indexOf('"') !== -1 || s.indexOf(delim) !== -1 || s.indexOf('\n') !== -1 || s.indexOf('\r') !== -1) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  };

  MMF.truncate = function (str, maxLen) {
    var s = String(str || '');
    var limit = maxLen || 60;
    if (s.length <= limit) return s;
    return s.slice(0, limit - 1) + '…';
  };

  MMF.buildHighlightRegex = function (query, options) {
    if (query === null || query === undefined) return null;
    var q = String(query);
    if (!q.trim()) return null;
    var opts = options || {};
    var pattern = opts.useRegex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi');
    } catch (e) {
      return null;
    }
  };

  MMF.highlightTextHtml = function (text, query, options) {
    var str = text === null || text === undefined ? '' : String(text);
    var regex = MMF.buildHighlightRegex(query, options);
    if (!regex) return MMF.escapeHtml(str);

    regex.lastIndex = 0;
    var out = '';
    var lastIdx = 0;
    var count = 0;
    var m;
    while ((m = regex.exec(str)) !== null && count < 200) {
      if (m[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      if (m.index > lastIdx) {
        out += MMF.escapeHtml(str.slice(lastIdx, m.index));
      }
      out += '<mark class="mmf-mark">' + MMF.escapeHtml(m[0]) + '</mark>';
      lastIdx = m.index + m[0].length;
      count += 1;
    }
    if (lastIdx < str.length) {
      out += MMF.escapeHtml(str.slice(lastIdx));
    }
    return count === 0 ? MMF.escapeHtml(str) : out;
  };

  MMF.clearDomMarks = function (container, selector) {
    if (!container) return;
    var sel = selector || 'mark.mmf-mark';
    var marks = container.querySelectorAll(sel);
    if (!marks || marks.length === 0) return;
    var parents = new Set();
    for (var i = 0; i < marks.length; i++) {
      var mark = marks[i];
      var parent = mark.parentNode;
      if (!parent) continue;
      parents.add(parent);
      parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    }
    parents.forEach(function (p) {
      if (typeof p.normalize === 'function') p.normalize();
    });
  };

  MMF.applyDomMarks = function (rootEl, regex, skipSelector) {
    var created = [];
    if (!rootEl || !regex) return created;
    var skip = skipSelector || '.mmf-ln, button, .mmf-summary, .mmf-inline-badge, .mmf-embed-header, mark';
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null, false);
    var textNodes = [];
    var node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue) continue;
      var parent = node.parentElement;
      if (!parent) continue;
      if (skip && parent.closest(skip)) continue;
      textNodes.push(node);
    }

    for (var i = 0; i < textNodes.length; i++) {
      var tNode = textNodes[i];
      var str = tNode.nodeValue;
      regex.lastIndex = 0;
      var frag = null;
      var lastIdx = 0;
      var count = 0;
      var m;
      while ((m = regex.exec(str)) !== null && count < 200) {
        if (m[0].length === 0) {
          regex.lastIndex += 1;
          continue;
        }
        if (!frag) frag = document.createDocumentFragment();
        if (m.index > lastIdx) {
          frag.appendChild(document.createTextNode(str.slice(lastIdx, m.index)));
        }
        var mark = document.createElement('mark');
        mark.className = 'mmf-mark';
        mark.textContent = m[0];
        frag.appendChild(mark);
        created.push(mark);
        lastIdx = m.index + m[0].length;
        count += 1;
      }
      if (frag) {
        if (lastIdx < str.length) {
          frag.appendChild(document.createTextNode(str.slice(lastIdx)));
        }
        if (tNode.parentNode) {
          tNode.parentNode.replaceChild(frag, tNode);
        }
      }
    }
    return created;
  };

  MMF.findTextRanges = function (container, query, opts) {
    var result = { ranges: [], totalCount: 0, capped: false };
    if (!container || typeof query !== 'string' || !query) return result;
    var o = opts || {};
    var skip = o.skipSelector !== undefined
      ? o.skipSelector
      : '.mmf-ln, button, .mmf-summary, .mmf-inline-badge, .mmf-embed-header, .mmf-csv-hdr-actions, .mmf-csv-audit-panel';
    var maxRanges = typeof o.maxRanges === 'number' && o.maxRanges > 0 ? o.maxRanges : 300;
    var caseSensitive = !!o.caseSensitive;
    var excl = o.excludeRange || null;
    var needle = caseSensitive ? query : query.toLowerCase();
    var nLen = needle.length;
    var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
    var tNode;

    while ((tNode = walker.nextNode())) {
      var str = tNode.nodeValue;
      if (!str || str.length < nLen) continue;
      var parent = tNode.parentElement;
      if (!parent) continue;
      if (skip && parent.closest(skip)) continue;

      var hay = caseSensitive ? str : str.toLowerCase();
      var idx = 0;
      while ((idx = hay.indexOf(needle, idx)) !== -1) {
        result.totalCount += 1;
        var isExcluded = excl &&
          excl.startContainer === tNode &&
          excl.endContainer === tNode &&
          excl.startOffset === idx &&
          excl.endOffset === idx + nLen;
        if (!isExcluded) {
          if (result.ranges.length < maxRanges) {
            try {
              var rg = document.createRange();
              rg.setStart(tNode, idx);
              rg.setEnd(tNode, idx + nLen);
              result.ranges.push(rg);
            } catch (e) { /* ignore invalid range */ }
          } else {
            result.capped = true;
          }
        }
        if (result.totalCount > maxRanges) {
          result.capped = true;
        }
        idx += nLen;
      }
    }
    return result;
  };

  MMF.largeTrace = (function () {
    var DEFAULT_MAX_BYTES = 1024 * 1024;
    var DEFAULT_MAX_LINES = 15000;
    var CHUNK_LINES = 300;

    function isLarge(text, opts) {
      var str = typeof text === 'string' ? text : '';
      var bytes = str.length;
      var lines = bytes ? MMF.countLines(str) : 0;
      var maxBytes = opts && opts.maxBytes ? opts.maxBytes : DEFAULT_MAX_BYTES;
      var maxLines = opts && opts.maxLines ? opts.maxLines : DEFAULT_MAX_LINES;
      var bySize = bytes > maxBytes;
      var byLines = lines > maxLines;
      return {
        isLarge: bySize || byLines,
        bytes: bytes,
        lines: lines,
        reason: bySize ? 'size' : byLines ? 'lines' : ''
      };
    }

    function buildLineIndex(text) {
      if (!text) return [];
      var starts = [0];
      var pos = 0;
      while ((pos = text.indexOf('\n', pos)) !== -1) {
        pos += 1;
        starts.push(pos);
      }
      return starts;
    }

    function extractLine(text, starts, idx) {
      var startOff = starts[idx];
      var endOff = idx + 1 < starts.length ? starts[idx + 1] - 1 : text.length;
      if (endOff > startOff && text.charCodeAt(endOff - 1) === 13) {
        endOff -= 1;
      }
      return text.slice(startOff, endOff);
    }

    function getLineSlice(text, lineStarts, startLine1Based, count) {
      var str = typeof text === 'string' ? text : '';
      var starts = Array.isArray(lineStarts) && lineStarts.length > 0 ? lineStarts : buildLineIndex(str);
      var totalLines = starts.length;
      if (totalLines === 0) {
        return { startLine: 1, endLine: 0, totalLines: 0, lines: [], hasPrev: false, hasMore: false };
      }
      var start = Math.max(1, Math.min(totalLines, parseInt(startLine1Based, 10) || 1));
      var cnt = Math.max(1, parseInt(count, 10) || CHUNK_LINES);
      var end = Math.min(totalLines, start + cnt - 1);
      var lines = [];
      for (var i = start - 1; i < end; i++) {
        lines.push({
          lineNum: i + 1,
          text: extractLine(str, starts, i)
        });
      }
      return {
        startLine: start,
        endLine: end,
        totalLines: totalLines,
        lines: lines,
        hasPrev: start > 1,
        hasMore: end < totalLines
      };
    }

    function searchLines(text, lineStarts, query, opts) {
      var q = String(query || '');
      if (!q.trim() || !text) {
        return { matches: [], truncated: false, error: null };
      }
      var str = String(text);
      var starts = Array.isArray(lineStarts) && lineStarts.length > 0 ? lineStarts : buildLineIndex(str);
      var options = opts || {};
      var caseSensitive = !!options.caseSensitive;
      var useRegex = !!options.useRegex;
      var maxMatches = options.maxMatches > 0 ? options.maxMatches : 500;

      var regex = null;
      var needle = '';
      if (useRegex) {
        try {
          regex = new RegExp(q, caseSensitive ? '' : 'i');
        } catch (e) {
          return { matches: [], truncated: false, error: 'Regex inválida: ' + e.message };
        }
      } else {
        needle = caseSensitive ? q : q.toLowerCase();
      }

      var matches = [];
      var truncated = false;
      for (var i = 0; i < starts.length; i++) {
        var line = extractLine(str, starts, i);
        var col = -1;
        var len = 0;
        if (regex) {
          var m = regex.exec(line);
          if (m) {
            col = m.index + 1;
            len = m[0].length || 1;
          }
        } else {
          var hay = caseSensitive ? line : line.toLowerCase();
          var hit = hay.indexOf(needle);
          if (hit !== -1) {
            col = hit + 1;
            len = q.length;
          }
        }
        if (col !== -1) {
          if (matches.length >= maxMatches) {
            truncated = true;
            break;
          }
          matches.push({ lineNum: i + 1, col: col, length: len });
        }
      }

      return { matches: matches, truncated: truncated, error: null };
    }

    return {
      DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES,
      DEFAULT_MAX_LINES: DEFAULT_MAX_LINES,
      CHUNK_LINES: CHUNK_LINES,
      isLarge: isLarge,
      buildLineIndex: buildLineIndex,
      getLineSlice: getLineSlice,
      searchLines: searchLines
    };
  })();

  MMF.icons = {
    chevron: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M6 4l5 4-5 4V4z"/></svg>',
    copy: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="5" y="5" width="8" height="9" rx="1.5"/><path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2H11"/></svg>',
    diff: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 3v10M2 5h4M2 11h4M12 3v10M10 8h4"/></svg>',
    history: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/></svg>',
    download: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2.5v7.5M5 7.5L8 10.5l3-3M2.5 12.5h11"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>',
    expand: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 6l4-3 4 3M4 10l4 3 4-3"/></svg>',
    collapse: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 3l4 3 4-3M4 13l4-3 4 3"/></svg>',
    search: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>',
    panelLeft: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="3" width="16" height="14" rx="2"/><rect x="2" y="3" width="6" height="14" rx="1" fill="currentColor" stroke="none"/></svg>',
    panelLeftOff: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="3" width="16" height="14" rx="2"/><line x1="7.5" y1="3.5" x2="7.5" y2="16.5"/></svg>',
    panelRight: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="3" width="16" height="14" rx="2"/><rect x="12" y="3" width="6" height="14" rx="1" fill="currentColor" stroke="none"/></svg>',
    panelRightOff: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="3" width="16" height="14" rx="2"/><line x1="12.5" y1="3.5" x2="12.5" y2="16.5"/></svg>',
    swap: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 5.5h10M10.5 3l2.5 2.5-2.5 2.5M13 10.5H3M5.5 8L3 10.5 5.5 13"/></svg>',
    edit: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M11.3 2.7l2 2L5.5 12.5H3.5v-2l7.8-7.8z"/></svg>',
    wrap: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4h11M2.5 8h8.5a2 2 0 1 1 0 4H8.5M10 10.5L8.2 12l1.8 1.5M2.5 12h3.5"/></svg>',
    maximize: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>',
    minimize: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 2.5V6H2.5M10 2.5V6h3.5M13.5 10H10v3.5M2.5 10H6v3.5"/></svg>',
    sliders: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4h11M2.5 8h11M2.5 12h11"/><circle cx="5.5" cy="4" r="1.4" fill="var(--bg-panel)"/><circle cx="10.5" cy="8" r="1.4" fill="var(--bg-panel)"/><circle cx="6.5" cy="12" r="1.4" fill="var(--bg-panel)"/></svg>',
    star: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.4 4.4 13.3l.7-4.1-3-2.9 4.1-.6L8 2z"/></svg>',
    starFilled: '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1"><path d="M8 2l1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.4 4.4 13.3l.7-4.1-3-2.9 4.1-.6L8 2z"/></svg>',
    pin: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5l4 4-1 1-.8-.8-2.5 2.5.8 1.6-1.4 1.4-2-2L2.4 13.6l3.4-4.2-2-2L5.2 6l1.6.8 2.5-2.5-.8-.8 1-1z"/></svg>',
    pinFilled: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5l4 4-1 1-.8-.8-2.5 2.5.8 1.6-1.4 1.4-2-2L2.4 13.6l3.4-4.2-2-2L5.2 6l1.6.8 2.5-2.5-.8-.8 1-1z"/></svg>',
    folderOpen: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2 4.5A1.2 1.2 0 0 1 3.2 3.3h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.9v5.4a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.3V4.5z"/></svg>',
    chevronLeft: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 3.5L6 8l4.5 4.5"/></svg>',
    chevronRight: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 3.5L10 8l-4.5 4.5"/></svg>',
    lock: '<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.2" y="7" width="9.6" height="6.8" rx="1.5"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/></svg>',
    close: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    arrowUp: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"/></svg>',
    arrowDown: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>',
    notepad: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="2.2" width="10" height="11.6" rx="1.5"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3.2"/></svg>',
    undo: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M6.2 4.2L2.8 7.5l3.4 3.3"/><path d="M3 7.5h6.6a3.4 3.4 0 0 1 0 6.8H8.2"/></svg>',
    redo: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 4.2l3.4 3.3-3.4 3.3"/><path d="M13 7.5H6.4a3.4 3.4 0 0 0 0 6.8h1.4"/></svg>',
    format: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"><path d="M2.5 3.5h11M4.5 6.5h9M4.5 9.5h7M2.5 12.5h11"/></svg>',
    settings: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M13.1 9.6a1.1 1.1 0 0 0 .2 1.2l.1.1a1.3 1.3 0 1 1-1.9 1.9l-.1-.1a1.1 1.1 0 0 0-1.2-.2 1.1 1.1 0 0 0-.7 1v.2a1.3 1.3 0 1 1-2.6 0v-.1a1.1 1.1 0 0 0-.7-1 1.1 1.1 0 0 0-1.2.2l-.1.1a1.3 1.3 0 1 1-1.9-1.9l.1-.1a1.1 1.1 0 0 0 .2-1.2 1.1 1.1 0 0 0-1-.7h-.2a1.3 1.3 0 1 1 0-2.6h.1a1.1 1.1 0 0 0 1-.7 1.1 1.1 0 0 0-.2-1.2l-.1-.1a1.3 1.3 0 1 1 1.9-1.9l.1.1a1.1 1.1 0 0 0 1.2.2h.1a1.1 1.1 0 0 0 .6-1v-.2a1.3 1.3 0 1 1 2.6 0v.1a1.1 1.1 0 0 0 .7 1 1.1 1.1 0 0 0 1.2-.2l.1-.1a1.3 1.3 0 1 1 1.9 1.9l-.1.1a1.1 1.1 0 0 0-.2 1.2v.1a1.1 1.1 0 0 0 1 .6h.2a1.3 1.3 0 1 1 0 2.6h-.1a1.1 1.1 0 0 0-1 .7z"/></svg>'
  };

  /* Unified Custom Select Dropdown Widget */
  var _cselectGlobalsBound = false;

  MMF.clearFloatingMenuPos = function (menuEl) {
    if (!menuEl) return;
    menuEl.classList.remove('is-open');
    menuEl.classList.remove('dropdown-menu-up');
    menuEl.style.position = '';
    menuEl.style.top = '';
    menuEl.style.left = '';
    menuEl.style.right = '';
    menuEl.style.bottom = '';
    menuEl.style.zIndex = '';
  };

  MMF.getUiScale = function () {
    var v = parseFloat(document.documentElement.getAttribute('data-ui-scale'));
    return isFinite(v) && v > 0 ? v : 1;
  };

  MMF.positionFloatingMenu = function (triggerEl, menuEl, opts) {
    if (!triggerEl || !menuEl) return;
    var o = opts || {};
    var scale = MMF.getUiScale();
    menuEl.style.position = 'fixed';
    menuEl.style.right = 'auto';
    menuEl.style.bottom = 'auto';
    menuEl.style.zIndex = '1000';
    menuEl.style.top = '0px';
    menuEl.style.left = '0px';
    menuEl.classList.add('is-open');

    var rect = triggerEl.getBoundingClientRect();
    var rTop = rect.top / scale;
    var rBottom = rect.bottom / scale;
    var rLeft = rect.left / scale;
    var rRight = rect.right / scale;
    var menuW = menuEl.offsetWidth || 180;
    var menuH = menuEl.offsetHeight || 200;
    var vw = window.innerWidth / scale;
    var vh = window.innerHeight / scale;
    var margin = 8;

    var spaceBelow = vh - rBottom - margin;
    var spaceAbove = rTop - margin;
    var openUp = !!o.preferUp || (!o.preferDown && spaceBelow < menuH + 5 && spaceAbove > spaceBelow);

    var top = openUp ? (rTop - menuH - 5) : (rBottom + 5);
    top = Math.max(margin, Math.min(vh - menuH - margin, top));

    var alignRight = o.alignRight !== false;
    var left = alignRight ? (rRight - menuW) : rLeft;
    left = Math.max(margin, Math.min(vw - menuW - margin, left));

    menuEl.style.top = Math.round(top) + 'px';
    menuEl.style.left = Math.round(left) + 'px';
    menuEl.classList.toggle('dropdown-menu-up', openUp);
  };

  function closeOpenDropdownMenus() {
    var open = document.querySelectorAll('.dropdown-menu.is-open');
    for (var i = 0; i < open.length; i++) {
      MMF.clearFloatingMenuPos(open[i]);
      var wrap = open[i].closest('.dropdown-wrap');
      if (wrap) {
        var btn = wrap.querySelector('[aria-expanded="true"]');
        if (btn) btn.setAttribute('aria-expanded', 'false');
      }
    }
  }

  function bindCselectGlobals() {
    if (_cselectGlobalsBound) return;
    _cselectGlobalsBound = true;
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.mmf-cselect-wrap')) {
        var open = document.querySelectorAll('.mmf-cselect-menu.is-open');
        for (var i = 0; i < open.length; i++) {
          MMF.clearFloatingMenuPos(open[i]);
          var wrap = open[i].closest('.mmf-cselect-wrap');
          if (wrap) {
            var btn = wrap.querySelector('.mmf-cselect-btn');
            if (btn) btn.setAttribute('aria-expanded', 'false');
          }
        }
      }
    });
    document.addEventListener('scroll', function (e) {
      var target = e.target;
      var open = document.querySelectorAll('.mmf-cselect-menu.is-open, .mmf-csv-menu-wrap .dropdown-menu.is-open');
      for (var i = 0; i < open.length; i++) {
        if (target && (target === open[i] || (open[i].contains && open[i].contains(target)))) {
          continue;
        }
        MMF.clearFloatingMenuPos(open[i]);
        var wrap = open[i].closest('.dropdown-wrap');
        if (wrap) {
          var btn = wrap.querySelector('[aria-expanded="true"]');
          if (btn) btn.setAttribute('aria-expanded', 'false');
        }
      }
    }, { capture: true, passive: true });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var open = document.querySelector('.mmf-cselect-menu.is-open');
        if (open) {
          var wrap = open.closest('.mmf-cselect-wrap');
          var btn = wrap ? wrap.querySelector('.mmf-cselect-btn') : null;
          MMF.clearFloatingMenuPos(open);
          if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            btn.focus();
          }
        }
      }
    });
  }

  MMF.syncCustomSelect = function (selectEl) {
    if (!selectEl || !selectEl._mmfCselect) return;
    var ref = selectEl._mmfCselect;
    var wrap = ref.wrap;
    var btn = ref.btn;
    var labelEl = ref.labelEl;
    var menu = ref.menu;

    wrap.hidden = !!selectEl.hidden;
    btn.disabled = !!selectEl.disabled;
    btn.title = selectEl.title || '';

    var selOpt = selectEl.selectedIndex >= 0 ? selectEl.options[selectEl.selectedIndex] : null;
    labelEl.textContent = selOpt ? selOpt.textContent : '';

    var frag = document.createDocumentFragment();
    var children = selectEl.children;
    var groupCount = 0;

    function buildOptionBtn(opt) {
      var isSel = opt.value === selectEl.value && !opt.disabled && (selectEl.selectedIndex >= 0 ? selectEl.options[selectEl.selectedIndex] === opt : false);
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'dropdown-item mmf-cselect-item' + (isSel ? ' is-selected' : '');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', isSel ? 'true' : 'false');
      item.disabled = !!opt.disabled;
      if (opt.title) item.title = opt.title;
      item.innerHTML =
        '<span class="mmf-cselect-item-text">' + MMF.escapeHtml(opt.textContent || '') + '</span>' +
        (isSel ? '<span class="mmf-cselect-check" aria-hidden="true">✓</span>' : '');
      item.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (opt.disabled) return;
        selectEl.value = opt.value;
        MMF.syncCustomSelect(selectEl);
        MMF.clearFloatingMenuPos(menu);
        btn.setAttribute('aria-expanded', 'false');
        var evt;
        try {
          evt = new Event('change', { bubbles: true });
        } catch (err) {
          evt = document.createEvent('Event');
          evt.initEvent('change', true, false);
        }
        selectEl.dispatchEvent(evt);
      });
      return item;
    }

    for (var i = 0; i < children.length; i++) {
      var ch = children[i];
      if (ch.tagName === 'OPTGROUP') {
        if (groupCount > 0) {
          var sep = document.createElement('div');
          sep.className = 'dropdown-sep';
          frag.appendChild(sep);
        }
        var title = document.createElement('div');
        title.className = 'dropdown-group-title';
        title.textContent = ch.label || '';
        frag.appendChild(title);
        var opts = ch.children;
        for (var j = 0; j < opts.length; j++) {
          if (opts[j].tagName === 'OPTION') frag.appendChild(buildOptionBtn(opts[j]));
        }
        groupCount += 1;
      } else if (ch.tagName === 'OPTION') {
        frag.appendChild(buildOptionBtn(ch));
      }
    }

    menu.innerHTML = '';
    menu.appendChild(frag);
  };

  MMF.enhanceSelect = function (selectEl, options) {
    if (!selectEl) return null;
    if (selectEl._mmfCselect) {
      MMF.syncCustomSelect(selectEl);
      return selectEl._mmfCselect.wrap;
    }
    bindCselectGlobals();
    var opts = options || {};

    selectEl.classList.add('mmf-native-select-hidden');
    selectEl.setAttribute('tabindex', '-1');
    selectEl.setAttribute('aria-hidden', 'true');

    var wrap = document.createElement('div');
    wrap.className = 'dropdown-wrap mmf-cselect-wrap' + (opts.wrapClass ? ' ' + opts.wrapClass : '');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mmf-cselect-btn' + (opts.btnClass ? ' ' + opts.btnClass : ' btn');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (selectEl.getAttribute('aria-label')) {
      btn.setAttribute('aria-label', selectEl.getAttribute('aria-label'));
    }

    var labelEl = document.createElement('span');
    labelEl.className = 'mmf-cselect-label';
    var caret = document.createElement('span');
    caret.className = 'dropdown-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = '▾';
    btn.appendChild(labelEl);
    btn.appendChild(caret);

    var menu = document.createElement('div');
    menu.className = 'dropdown-menu mmf-cselect-menu' + (opts.menuClass ? ' ' + opts.menuClass : '');
    menu.setAttribute('role', 'listbox');

    wrap.appendChild(btn);
    wrap.appendChild(menu);
    if (selectEl.parentNode) {
      selectEl.parentNode.insertBefore(wrap, selectEl.nextSibling);
    }

    selectEl._mmfCselect = { wrap: wrap, btn: btn, labelEl: labelEl, menu: menu, direction: opts.direction || 'auto' };

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var wasOpen = menu.classList.contains('is-open');
      closeOpenDropdownMenus();
      if (!wasOpen) {
        MMF.syncCustomSelect(selectEl);
        MMF.positionFloatingMenu(btn, menu, {
          alignRight: menu.classList.contains('dropdown-menu-right'),
          preferUp: opts.direction === 'up',
          preferDown: opts.direction === 'down'
        });
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    btn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!menu.classList.contains('is-open')) btn.click();
        var items = menu.querySelectorAll('.mmf-cselect-item:not(:disabled)');
        if (items.length > 0) {
          var idx = e.key === 'ArrowDown' ? 0 : items.length - 1;
          items[idx].focus();
        }
      }
    });

    menu.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var items = Array.prototype.slice.call(menu.querySelectorAll('.mmf-cselect-item:not(:disabled)'));
        if (items.length === 0) return;
        var curIdx = items.indexOf(document.activeElement);
        var nextIdx = e.key === 'ArrowDown'
          ? (curIdx + 1) % items.length
          : (curIdx - 1 + items.length) % items.length;
        items[nextIdx].focus();
      }
    });

    MMF.syncCustomSelect(selectEl);
    return wrap;
  };
})(window);
