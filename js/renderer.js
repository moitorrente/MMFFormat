(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Interactive HTML Tree Renderer for unified mixed traces.
   * Features:
   * - Line number gutter (.mmf-ln) across the entire formatted view
   * - Visual scope guides & hover/active block highlighting
   * - Quick block actions (Copiar, Min, Ruta)
   * - Inline embedded frames (JSON/XML/QueryString) with Raw/Formateado toggle
   * - On-demand or auto Base64 decoding
   */
  MMF.renderer = (function () {
    var _container = null;
    var _traceAst = null;
    var _options = {
      indent: '  ',
      autoBase64: false,
      sortKeys: false,
      viewFilter: 'all',
      onSelectNode: null,
      onContextMenu: null,
      onResetFilter: null,
      onLoadSample: null,
      onBookmarksChange: null,
      onToast: null
    };
    var _rawEmbeddedIds = new Set();
    var _decodedB64NodeIds = new Set();
    var _bookmarkedKeys = new Set();
    var _selectedNodeId = null;
    var _lastSearch = null;
    var _lastSearchMeta = null;
    var _activeMatchNodeId = null;
    var _filterOnly = false;
    var _hoverBlockEl = null;

    function render(container, traceAst, options) {
      _container = container;
      _traceAst = traceAst;
      _hoverBlockEl = null;

      if (options) {
        if (options.indent !== undefined) _options.indent = options.indent;
        if (options.autoBase64 !== undefined) _options.autoBase64 = !!options.autoBase64;
        if (options.sortKeys !== undefined) _options.sortKeys = !!options.sortKeys;
        if (options.viewFilter !== undefined) _options.viewFilter = options.viewFilter || 'all';
        if (typeof options.onSelectNode === 'function') _options.onSelectNode = options.onSelectNode;
        if (typeof options.onContextMenu === 'function') _options.onContextMenu = options.onContextMenu;
        if (typeof options.onResetFilter === 'function') _options.onResetFilter = options.onResetFilter;
        if (typeof options.onLoadSample === 'function') _options.onLoadSample = options.onLoadSample;
        if (typeof options.onBookmarksChange === 'function') _options.onBookmarksChange = options.onBookmarksChange;
        if (typeof options.onToast === 'function') _options.onToast = options.onToast;
      }

      if (!container) return;
      if (!traceAst || !traceAst.segments || traceAst.segments.length === 0) {
        _bookmarkedKeys.clear();
        _selectedNodeId = null;
        container.innerHTML =
          '<div class="viewer-empty">' +
          '<div class="viewer-empty-title">Pega una traza</div>' +
          '<button type="button" class="btn btn-sm js-load-welcome-sample" style="margin-top:10px;">Cargar ejemplo</button>' +
          '</div>';
        bindEvents();
        notifyBookmarksChange();
        return;
      }

      var html = renderFilteredSegments(traceAst, _options.viewFilter);
      if (html.length === 0) {
        var filterLabel = _options.viewFilter === 'xml' ? 'XML' : _options.viewFilter === 'json' ? 'JSON' : 'HTTP/Log';
        container.innerHTML =
          '<div class="viewer-empty">' +
          '<div class="viewer-empty-title">Sin bloques ' + filterLabel + '</div>' +
          '<button type="button" class="btn btn-sm btn-primary js-reset-view-filter" style="margin-top:10px;">Ver todo</button>' +
          '</div>';
        bindEvents();
        notifyBookmarksChange();
        return;
      }

      container.innerHTML = html.join('');
      assignLineNumbers();
      applyBookmarks();
      bindEvents();
      notifyBookmarksChange();

      if (_selectedNodeId) {
        markSelected(_selectedNodeId);
      }
      if (_lastSearch) {
        applySearchHighlight(_lastSearch, _activeMatchNodeId, _filterOnly, _lastSearchMeta);
      }
    }

    function renderFilteredSegments(traceAst, viewFilter) {
      var html = [];
      var vf = viewFilter || 'all';
      if (vf === 'all') {
        for (var i = 0; i < traceAst.segments.length; i++) {
          html.push(renderSegment(traceAst.segments[i], 0));
        }
        return html;
      }

      if (vf === 'http-log') {
        for (var h = 0; h < traceAst.segments.length; h++) {
          var segH = traceAst.segments[h];
          if (segH.type === 'http-block' || segH.type === 'log-line' || segH.type === 'kv-block') {
            html.push(renderSegment(segH, 0));
          }
        }
        return html;
      }

      // 'xml' or 'json': render matching top-level segments AND extract matching embedded blocks
      for (var s = 0; s < traceAst.segments.length; s++) {
        var seg = traceAst.segments[s];
        if (vf === 'xml' && seg.type === 'xml-block') {
          html.push(renderSegment(seg, 0));
        } else if (vf === 'json' && seg.type === 'json-block') {
          html.push(renderSegment(seg, 0));
        }
      }

      var allNodes = traceAst.allNodes || [];
      for (var nIdx = 0; nIdx < allNodes.length; nIdx++) {
        var node = allNodes[nIdx];
        if (node.type !== 'embedded-block') continue;
        if (node.format !== vf) continue;
        if (node.isBase64Decoded && !(_options.autoBase64 || _decodedB64NodeIds.has(node.parentId))) {
          continue;
        }
        // Skip embedded XML if it's already inside a top-level XML block (unless nested inside JSON)
        if (vf === 'xml') {
          var parentNode = node.parentId ? traceAst.nodeMap[node.parentId] : null;
          if (parentNode && parentNode.type && parentNode.type.indexOf('xml-') === 0) {
            continue;
          }
        }
        html.push(renderExtractedEmbeddedBlock(node));
      }

      return html;
    }

    function renderExtractedEmbeddedBlock(emb) {
      var origin = emb.hybridPath ? emb.hybridPath.replace(/\s*->\s*\[[^\]]+\]\s*$/, '') : 'Embebido';
      var bodyHtml = '';
      if (emb.format === 'json' && emb.ast) {
        bodyHtml = renderJsonNode(emb.ast, 0, null, false);
      } else if (emb.format === 'xml' && emb.rootNodes) {
        var rNodes = _options.sortKeys ? MMF.formatter.sortXmlChildren(emb.rootNodes) : emb.rootNodes;
        bodyHtml = rNodes
          .map(function (n) {
            return renderXmlNode(n, 0);
          })
          .join('');
      }
      if (!bodyHtml) return '';

      return (
        '<div class="mmf-extracted-block mmf-node" data-node-id="' + emb.id + '">' +
        '<div class="mmf-extracted-header">' +
        '<span class="mmf-embed-badge badge-fmt-' + emb.format + '">' + emb.format.toUpperCase() + ' embebido · ' + MMF.escapeHtml(emb.encoding) + '</span>' +
        '<span class="mmf-extracted-src" title="' + MMF.escapeHtml(origin) + '">desde ' + MMF.escapeHtml(origin) + '</span>' +
        '<span class="mmf-embed-actions">' +
        '<button type="button" class="mmf-mini-btn js-copy-emb" data-emb-id="' + emb.id + '" title="Copiar bloque formateado">Copiar</button>' +
        '<button type="button" class="mmf-mini-btn js-min-block" data-block-id="' + emb.id + '" title="Copiar bloque minificado">Min</button>' +
        '</span>' +
        '</div>' +
        '<div class="mmf-embed-body">' + bodyHtml + '</div>' +
        '</div>'
      );
    }

    function indentCh(depth) {
      var mult = _options.indent === '    ' || _options.indent === '\t' ? 4 : 2;
      return depth * mult;
    }

    function indentStyle(depth) {
      return 'padding-left:' + indentCh(depth) + 'ch';
    }

    function makeLine(extraClass, dataAttrs, depth, innerHtml) {
      var pad = indentCh(depth);
      return (
        '<div class="mmf-line' + (extraClass ? ' ' + extraClass : '') + '"' + (dataAttrs ? ' ' + dataAttrs : '') + '>' +
        '<span class="mmf-ln" aria-hidden="true"></span>' +
        '<span class="mmf-code" style="padding-left:' + pad + 'ch">' +
        innerHtml +
        '</span>' +
        '</div>'
      );
    }

    function assignLineNumbers() {
      if (!_container) return;
      var lns = _container.querySelectorAll('.mmf-ln');
      for (var i = 0; i < lns.length; i++) {
        var ln = lns[i];
        var num = i + 1;
        ln.textContent = String(num);
        ln.setAttribute('title', 'Clic para marcar/desmarcar línea (Ctrl+F2)');
        var lineEl = ln.parentElement;
        if (lineEl) {
          lineEl.setAttribute('data-line-num', String(num));
          var nId = lineEl.getAttribute('data-node-id');
          var bmKey = '';
          if (nId) {
            bmKey = 'n:' + nId;
          } else if (lineEl.classList.contains('mmf-close-line')) {
            var parentNodeEl = lineEl.closest('.mmf-node[data-node-id]');
            bmKey = parentNodeEl ? 'c:' + parentNodeEl.getAttribute('data-node-id') : 'l:' + num;
          } else {
            bmKey = 'l:' + num;
          }
          lineEl.setAttribute('data-bm-key', bmKey);
        }
      }
    }

    function applyBookmarks() {
      if (!_container) return;
      var lines = _container.querySelectorAll('.mmf-line[data-bm-key]');
      var validKeys = new Set();
      for (var i = 0; i < lines.length; i++) {
        var k = lines[i].getAttribute('data-bm-key');
        validKeys.add(k);
        lines[i].classList.toggle('is-bookmarked', _bookmarkedKeys.has(k));
      }
      if (_bookmarkedKeys.size > 0) {
        var toDelete = [];
        _bookmarkedKeys.forEach(function (bk) {
          if (!validKeys.has(bk)) toDelete.push(bk);
        });
        for (var d = 0; d < toDelete.length; d++) {
          _bookmarkedKeys.delete(toDelete[d]);
        }
      }
    }

    function notifyBookmarksChange() {
      if (typeof _options.onBookmarksChange === 'function') {
        _options.onBookmarksChange(_bookmarkedKeys.size);
      }
    }

    function toggleBookmarkOnLine(lineEl) {
      if (!lineEl) return { toggled: false };
      var key = lineEl.getAttribute('data-bm-key');
      var lineNum = parseInt(lineEl.getAttribute('data-line-num') || '0', 10);
      if (!key) return { toggled: false };
      var added;
      if (_bookmarkedKeys.has(key)) {
        _bookmarkedKeys.delete(key);
        lineEl.classList.remove('is-bookmarked');
        added = false;
      } else {
        _bookmarkedKeys.add(key);
        lineEl.classList.add('is-bookmarked');
        added = true;
      }
      notifyBookmarksChange();
      return { toggled: true, added: added, lineNum: lineNum };
    }

    function renderSegment(seg, depth) {
      if (!seg) return '';
      if (seg.type === 'json-block') {
        return (
          '<div class="mmf-segment mmf-seg-json" data-node-id="' + seg.id + '">' +
          (seg.ast ? renderJsonNode(seg.ast, depth, null, false) : '') +
          '</div>'
        );
      }
      if (seg.type === 'xml-block') {
        var rNodes = _options.sortKeys ? MMF.formatter.sortXmlChildren(seg.rootNodes) : seg.rootNodes;
        var inner = rNodes
          .map(function (n) {
            return renderXmlNode(n, depth);
          })
          .join('');
        return '<div class="mmf-segment mmf-seg-xml" data-node-id="' + seg.id + '">' + inner + '</div>';
      }
      if (seg.type === 'http-block') {
        return renderHttpSegment(seg, depth);
      }
      if (seg.type === 'kv-block') {
        return renderKvBlockSegment(seg, depth);
      }
      if (seg.type === 'log-line') {
        return renderLogLine(seg, depth);
      }
      return '';
    }

    function renderKvBlockSegment(seg, depth) {
      var pairs = seg.pairs || [];
      var hasPairs = pairs.length > 0;
      var cls = 'mmf-segment mmf-seg-kv mmf-node' + (hasPairs ? ' is-collapsible' : '');
      var toggleHtml = hasPairs
        ? '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque Clave=Valor">' + MMF.icons.chevron + '</button>'
        : '<span class="mmf-toggle-spacer"></span>';
      var delimLabel = !seg.delimiter
        ? 'delimitado'
        : seg.delimiter === '\n'
          ? 'líneas'
          : 'sep. "' + MMF.escapeHtml(seg.delimiter) + '"';

      var headerLine = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        toggleHtml +
        '<span class="mmf-inline-badge badge-fmt-kv-list">Clave=Valor</span>' +
        ' <span class="tok-punct">· ' + pairs.length + ' campos (' + delimLabel + ')</span>' +
        (hasPairs ? '<span class="mmf-summary"> (' + pairs.length + ' pares colapsados)</span>' : '')
      );

      var bodyHtml = hasPairs ? renderKvPairs(pairs, depth + 1) : '';
      return (
        '<div class="' + cls + '" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        headerLine +
        (hasPairs ? '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' + bodyHtml + '</div>' : '') +
        '</div>'
      );
    }

    function renderHttpSegment(seg, depth) {
      var hasHeaders = seg.headers && seg.headers.length > 0;
      var cls = 'mmf-segment mmf-seg-http mmf-node' + (hasHeaders ? ' is-collapsible' : '');
      var toggleHtml = hasHeaders
        ? '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque HTTP">' + MMF.icons.chevron + '</button>'
        : '<span class="mmf-toggle-spacer"></span>';

      var statusBadge = '';
      var mHttp = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(seg.startLine || '');
      if (mHttp) {
        var code = parseInt(mHttp[1], 10);
        var bCls = code >= 500 ? 'badge-err' : code >= 400 ? 'badge-warn' : 'badge-ok';
        statusBadge = ' <span class="mmf-inline-badge ' + bCls + '">' + code + '</span>';
      }

      var headerRows = (seg.headers || [])
        .map(function (h) {
          var embHtml = renderValueEnhancements(h, h.value, depth + 1);
          var line = makeLine(
            'mmf-selectable',
            'data-node-id="' + h.id + '" data-depth="' + (depth + 1) + '"',
            depth + 1,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="mmf-hdr-name">' + MMF.escapeHtml(h.name) + '</span>' +
            '<span class="tok-punct">: </span>' +
            '<span class="mmf-hdr-val">' + MMF.escapeHtml(h.value) + '</span>'
          );
          return line + embHtml;
        })
        .join('');

      var startLineHtml = makeLine(
        'mmf-selectable',
        'data-node-id="' + seg.id + '"',
        depth,
        toggleHtml +
        '<span class="tok-http-start">' + MMF.escapeHtml(seg.startLine) + '</span>' +
        statusBadge +
        (hasHeaders ? '<span class="mmf-summary"> (' + seg.headers.length + ' cabeceras)</span>' : '')
      );

      return (
        '<div class="' + cls + '" data-node-id="' + seg.id + '" data-depth="' + depth + '">' +
        startLineHtml +
        (hasHeaders ? '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' + headerRows + '</div>' : '') +
        '</div>'
      );
    }

    function renderLogLine(seg, depth) {
      var highlighted = highlightLogLineText(seg);
      var kvEnhancements = '';
      if (seg.kvPairs) {
        for (var i = 0; i < seg.kvPairs.length; i++) {
          var kv = seg.kvPairs[i];
          if (kv.embedded || kv.base64Candidate) {
            kvEnhancements +=
              '<div class="mmf-kv-embed" data-node-id="' + kv.id + '">' +
              '<div class="mmf-kv-ref-row"><span class="mmf-kv-ref">' + MMF.escapeHtml(kv.key) + ' →</span></div>' +
              renderValueEnhancements(kv, kv.value, depth + 1) +
              '</div>';
          }
        }
      }
      return (
        '<div class="mmf-segment mmf-seg-log" data-node-id="' + seg.id + '">' +
        makeLine(
          'mmf-selectable',
          'data-node-id="' + seg.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' + highlighted
        ) +
        kvEnhancements +
        '</div>'
      );
    }

    function highlightLogLineText(seg) {
      var text = seg.text || '';
      var spans = [];
      if (seg.timestamp) {
        var tsIdx = text.indexOf(seg.timestamp);
        if (tsIdx !== -1) spans.push({ start: tsIdx, end: tsIdx + seg.timestamp.length, cls: 'tok-log-ts' });
      }
      if (seg.level) {
        var lvIdx = text.indexOf(seg.level);
        if (lvIdx !== -1) {
          var lvCls = /ERR|FATAL/i.test(seg.level)
            ? 'tok-log-err'
            : /WARN/i.test(seg.level)
              ? 'tok-log-warn'
              : 'tok-log-info';
          spans.push({ start: lvIdx, end: lvIdx + seg.level.length, cls: lvCls });
        }
      }
      if (seg.kvPairs) {
        for (var i = 0; i < seg.kvPairs.length; i++) {
          var kv = seg.kvPairs[i];
          var relStart = kv.startOffset - seg.startOffset;
          var relEnd = kv.endOffset - seg.startOffset;
          if (relStart >= 0 && relEnd <= text.length) {
            spans.push({ start: relStart, end: relEnd, cls: 'tok-log-kv', kv: kv });
          }
        }
      }
      spans.sort(function (a, b) {
        return a.start - b.start;
      });

      var out = [];
      var cursor = 0;
      for (var s = 0; s < spans.length; s++) {
        var sp = spans[s];
        if (sp.start < cursor) continue;
        if (sp.start > cursor) {
          out.push('<span class="tok-log-text">' + MMF.escapeHtml(text.slice(cursor, sp.start)) + '</span>');
        }
        if (sp.kv) {
          out.push(
            '<span class="mmf-selectable tok-kv-wrap" data-node-id="' + sp.kv.id + '">' +
            '<span class="tok-kv-key">' + MMF.escapeHtml(sp.kv.key) + '</span>' +
            '<span class="tok-punct">=</span>' +
            '<span class="tok-kv-val">' + MMF.escapeHtml(sp.kv.rawValue) + '</span>' +
            '</span>'
          );
        } else {
          out.push('<span class="' + sp.cls + '">' + MMF.escapeHtml(text.slice(sp.start, sp.end)) + '</span>');
        }
        cursor = sp.end;
      }
      if (cursor < text.length) {
        out.push('<span class="tok-log-text">' + MMF.escapeHtml(text.slice(cursor)) + '</span>');
      }
      return out.join('');
    }

    function renderXmlNode(node, depth) {
      if (!node) return '';
      var repairedBadge = node.repaired ? '<span class="mmf-inline-badge badge-warn" title="Reparado automáticamente">reparado</span>' : '';

      if (node.type === 'xml-decl' || node.type === 'xml-pi') {
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-xml-pi">&lt;?' + MMF.escapeHtml(node.text) + '?&gt;</span>' +
          repairedBadge
        );
      }
      if (node.type === 'xml-comment') {
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-comment">&lt;!-- ' + MMF.escapeHtml(node.text.trim()) + ' --&gt;</span>' +
          repairedBadge
        );
      }
      if (node.type === 'xml-doctype') {
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-xml-pi">&lt;!' + MMF.escapeHtml(node.text) + '&gt;</span>'
        );
      }
      if (node.type === 'xml-orphan-close') {
        return makeLine(
          'mmf-selectable is-node-error',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-err">&lt;/' + MMF.escapeHtml(node.tag) + '&gt;</span>' +
          ' <span class="mmf-inline-badge badge-err">cierre huérfano</span>'
        );
      }

      if (node.type === 'xml-cdata') {
        if (node.embedded) {
          return (
            '<div class="mmf-node mmf-selectable" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine('', '', depth, '<span class="mmf-toggle-spacer"></span><span class="tok-xml-cdata">&lt;![CDATA[</span>' + repairedBadge) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth + 1) + '">' +
            renderEmbeddedBox(node.embedded, node, depth + 1) +
            '</div>' +
            makeLine('', '', depth, '<span class="mmf-toggle-spacer"></span><span class="tok-xml-cdata">]]&gt;</span>') +
            '</div>'
          );
        }
        return (
          makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-xml-cdata">&lt;![CDATA[' + MMF.escapeHtml(node.text) + ']]&gt;</span>' +
            repairedBadge
          ) + renderValueEnhancements(node, node.text, depth)
        );
      }

      if (node.type === 'xml-text') {
        if (node.embedded) {
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' +
            renderEmbeddedBox(node.embedded, node, depth) +
            '</div>' +
            '</div>'
          );
        }
        if (node.base64Candidate) {
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + node.id + '" data-depth="' + depth + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              '<span class="tok-xml-text">' + MMF.escapeHtml(node.text.trim()) + '</span>'
            ) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' +
            renderBase64Widget(node, depth) +
            '</div>' +
            '</div>'
          );
        }
        return makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '" data-depth="' + depth + '"',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-xml-text">' + MMF.escapeHtml(node.text.trim()) + '</span>'
        );
      }

      if (node.type === 'xml-element') {
        var sortedAttrs = _options.sortKeys ? MMF.formatter.sortXmlAttributes(node.attributes) : node.attributes;
        var attrsHtml = renderXmlAttributes(sortedAttrs);
        var attrEmbedsHtml = renderXmlAttrEmbeddedBoxes(sortedAttrs, depth + 1);
        var children = _options.sortKeys ? MMF.formatter.sortXmlChildren(node.children) : (node.children || []);

        if (node.selfClosing || (children.length === 0 && !attrEmbedsHtml)) {
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-punct">&lt;</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span>' +
            attrsHtml +
            '<span class="tok-punct">' + (node.selfClosing ? '/&gt;' : '&gt;&lt;/' + MMF.escapeHtml(node.tag) + '&gt;') + '</span>' +
            repairedBadge
          );
        }

        // Single plain short text child without embedded/base64 -> inline leaf element
        if (
          children.length === 1 &&
          children[0].type === 'xml-text' &&
          !children[0].embedded &&
          !children[0].base64Candidate &&
          !attrEmbedsHtml &&
          children[0].text.trim().length <= 120 &&
          children[0].text.indexOf('\n') === -1
        ) {
          var tNode = children[0];
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            '<span class="tok-punct">&lt;</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span>' +
            attrsHtml +
            '<span class="tok-punct">&gt;</span>' +
            '<span class="tok-xml-text mmf-selectable" data-node-id="' + tNode.id + '">' + MMF.escapeHtml(tNode.text.trim()) + '</span>' +
            '<span class="tok-punct">&lt;/</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span><span class="tok-punct">&gt;</span>' +
            repairedBadge
          );
        }

        // Collapsible multi-line XML element
        var childHtml = children
          .map(function (ch) {
            return renderXmlNode(ch, depth + 1);
          })
          .join('');
        var elCount = children.filter(function (c) {
          return c.type === 'xml-element';
        }).length;
        var summaryTxt = elCount > 0 ? '… ' + elCount + ' hijos …' : '…';

        var openLine = makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '"',
          depth,
          '<button type="button" class="mmf-toggle" title="Colapsar/Expandir">' + MMF.icons.chevron + '</button>' +
          '<span class="tok-punct">&lt;</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span>' +
          attrsHtml +
          '<span class="tok-punct">&gt;</span>' +
          repairedBadge +
          '<span class="mmf-summary">' + summaryTxt + '&lt;/' + MMF.escapeHtml(node.tag) + '&gt;</span>'
        );

        var closeLine = makeLine(
          'mmf-close-line',
          '',
          depth,
          '<span class="mmf-toggle-spacer"></span>' +
          '<span class="tok-punct">&lt;/</span><span class="tok-xml-tag">' + MMF.escapeHtml(node.tag) + '</span><span class="tok-punct">&gt;</span>'
        );

        return (
          '<div class="mmf-node is-collapsible" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
          openLine +
          '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
          attrEmbedsHtml +
          childHtml +
          closeLine +
          '</div>' +
          '</div>'
        );
      }

      return '';
    }

    function renderXmlAttributes(attrs) {
      if (!attrs || attrs.length === 0) return '';
      return attrs
        .map(function (a) {
          var q = a.quote || '"';
          var jwtBadge = MMF.decoders.tryDecodeJwt(a.value) ? ' <span class="mmf-inline-badge badge-jwt">JWT</span>' : '';
          return (
            ' <span class="mmf-attr mmf-selectable" data-node-id="' + a.id + '">' +
            '<span class="tok-xml-attr">' + MMF.escapeHtml(a.name) + '</span>' +
            '<span class="tok-punct">=</span>' +
            '<span class="tok-xml-attr-val">' + MMF.escapeHtml(q + a.value + q) + '</span>' +
            jwtBadge +
            '</span>'
          );
        })
        .join('');
    }

    function renderXmlAttrEmbeddedBoxes(attrs, depth) {
      if (!attrs || attrs.length === 0) return '';
      var out = [];
      for (var i = 0; i < attrs.length; i++) {
        var a = attrs[i];
        if (a.embedded) {
          out.push(
            '<div class="mmf-attr-embed-wrap" style="' + indentStyle(depth) + '">' +
            '<span class="mmf-kv-ref">@' + MMF.escapeHtml(a.name) + ' →</span>' +
            renderEmbeddedBox(a.embedded, a, depth) +
            '</div>'
          );
        } else if (a.base64Candidate) {
          out.push(
            '<div class="mmf-attr-embed-wrap" style="' + indentStyle(depth) + '">' +
            '<span class="mmf-kv-ref">@' + MMF.escapeHtml(a.name) + ' →</span>' +
            renderBase64Widget(a, depth) +
            '</div>'
          );
        }
      }
      return out.join('');
    }

    function renderJsonNode(node, depth, keyHtmlPrefix, hasComma) {
      if (!node) return '';
      var commaHtml = hasComma ? '<span class="tok-punct">,</span>' : '';
      var repairedBadge = node.repaired ? ' <span class="mmf-inline-badge badge-warn" title="Reparado automáticamente">reparado</span>' : '';

      if (node.type === 'json-object') {
        var rawEntries = node.entries || [];
        if (rawEntries.length === 0) {
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            (keyHtmlPrefix || '') +
            '<span class="tok-punct">{}</span>' + commaHtml + repairedBadge
          );
        }
        var entries = _options.sortKeys ? MMF.formatter.sortJsonEntries(rawEntries) : rawEntries;
        var childrenHtml = entries
          .map(function (ent, idx) {
            var isLast = idx === entries.length - 1;
            var prefix =
              '<span class="mmf-selectable tok-json-key-wrap" data-node-id="' + ent.id + '">' +
              '<span class="tok-json-key">"' + MMF.escapeHtml(ent.key) + '"</span>' +
              '<span class="tok-punct">: </span>' +
              '</span>';
            return renderJsonNode(ent.valueNode, depth + 1, prefix, !isLast);
          })
          .join('');

        var openObjLine = makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '"',
          depth,
          '<button type="button" class="mmf-toggle" title="Colapsar/Expandir objeto">' + MMF.icons.chevron + '</button>' +
          (keyHtmlPrefix || '') +
          '<span class="tok-punct">{</span>' +
          repairedBadge +
          '<span class="mmf-summary"> ' + entries.length + (entries.length === 1 ? ' clave' : ' claves') + ' <span class="tok-punct">}</span>' + commaHtml + '</span>'
        );
        var closeObjLine = makeLine(
          'mmf-close-line',
          '',
          depth,
          '<span class="mmf-toggle-spacer"></span><span class="tok-punct">}</span>' + commaHtml
        );

        return (
          '<div class="mmf-node is-collapsible" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
          openObjLine +
          '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
          childrenHtml +
          closeObjLine +
          '</div>' +
          '</div>'
        );
      }

      if (node.type === 'json-array') {
        var items = node.items || [];
        if (items.length === 0) {
          return makeLine(
            'mmf-selectable',
            'data-node-id="' + node.id + '" data-depth="' + depth + '"',
            depth,
            '<span class="mmf-toggle-spacer"></span>' +
            (keyHtmlPrefix || '') +
            '<span class="tok-punct">[]</span>' + commaHtml + repairedBadge
          );
        }
        var itemsHtml = items
          .map(function (it, idx) {
            return renderJsonNode(it, depth + 1, null, idx < items.length - 1);
          })
          .join('');

        var openArrLine = makeLine(
          'mmf-selectable',
          'data-node-id="' + node.id + '"',
          depth,
          '<button type="button" class="mmf-toggle" title="Colapsar/Expandir array">' + MMF.icons.chevron + '</button>' +
          (keyHtmlPrefix || '') +
          '<span class="tok-punct">[</span>' +
          repairedBadge +
          '<span class="mmf-summary"> ' + items.length + (items.length === 1 ? ' elemento' : ' elementos') + ' <span class="tok-punct">]</span>' + commaHtml + '</span>'
        );
        var closeArrLine = makeLine(
          'mmf-close-line',
          '',
          depth,
          '<span class="mmf-toggle-spacer"></span><span class="tok-punct">]</span>' + commaHtml
        );

        return (
          '<div class="mmf-node is-collapsible" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
          openArrLine +
          '<div class="mmf-children" style="--scope-ch:' + indentCh(depth) + 'ch">' +
          itemsHtml +
          closeArrLine +
          '</div>' +
          '</div>'
        );
      }

      // Primitive JSON values
      var valHtml = '';
      if (node.type === 'json-string') {
        var jwtInfo = MMF.decoders.tryDecodeJwt(node.value);
        var jwtTag = jwtInfo ? ' <span class="mmf-inline-badge badge-jwt">JWT</span>' : '';
        valHtml = '<span class="tok-json-str">"' + MMF.escapeHtml(node.value) + '"</span>' + jwtTag;

        if (node.embedded) {
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + node.id + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              (keyHtmlPrefix || '') +
              '<span class="tok-json-str-muted">"' + MMF.escapeHtml(MMF.truncate(node.value, 48)) + '"</span>' +
              commaHtml + repairedBadge
            ) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth + 1) + '">' +
            renderEmbeddedBox(node.embedded, node, depth + 1) +
            '</div>' +
            '</div>'
          );
        }

        if (node.base64Candidate) {
          return (
            '<div class="mmf-node" data-node-id="' + node.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + node.id + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              (keyHtmlPrefix || '') +
              valHtml + commaHtml + repairedBadge
            ) +
            '<div class="mmf-embed-indent" style="' + indentStyle(depth + 1) + '">' +
            renderBase64Widget(node, depth + 1) +
            '</div>' +
            '</div>'
          );
        }
      } else if (node.type === 'json-number') {
        valHtml = '<span class="tok-json-num">' + MMF.escapeHtml(String(node.value)) + '</span>';
      } else if (node.type === 'json-boolean') {
        valHtml = '<span class="tok-json-bool">' + (node.value ? 'true' : 'false') + '</span>';
      } else if (node.type === 'json-null') {
        valHtml = '<span class="tok-json-null">null</span>';
      }

      return makeLine(
        'mmf-selectable',
        'data-node-id="' + node.id + '" data-depth="' + depth + '"',
        depth,
        '<span class="mmf-toggle-spacer"></span>' +
        (keyHtmlPrefix || '') +
        valHtml + commaHtml + repairedBadge
      );
    }

    function renderValueEnhancements(hostNode, rawValue, depth) {
      var out = '';
      if (hostNode.embedded) {
        out += '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' + renderEmbeddedBox(hostNode.embedded, hostNode, depth) + '</div>';
      } else if (hostNode.base64Candidate) {
        out += '<div class="mmf-embed-indent" style="' + indentStyle(depth) + '">' + renderBase64Widget(hostNode, depth) + '</div>';
      }
      return out;
    }

    function renderEmbeddedBox(emb, hostNode, depth) {
      var isRaw = _rawEmbeddedIds.has(emb.id);
      var encMap = {
        'xml-escaped': 'escapado',
        'cdata': 'CDATA',
        'json-string': 'string JSON',
        'url-encoded': 'URL-encoded',
        'xml-attr': 'atributo',
        'base64': 'Base64',
        'delimited': !emb.delimiter || emb.delimiter === '\n' ? 'líneas' : 'sep. "' + emb.delimiter + '"',
        'plain': 'plano'
      };
      var fmtLabel =
        emb.format === 'json'
          ? 'JSON embebido'
          : emb.format === 'xml'
            ? 'XML embebido'
            : emb.format === 'query-string'
              ? 'Query String'
              : emb.format === 'kv-list'
                ? 'Clave=Valor'
                : 'Contenido embebido';
      var encLabel = encMap[emb.encoding] || emb.encoding;

      var bodyHtml = '';
      if (isRaw) {
        var rawText = hostNode.rawText !== undefined ? hostNode.rawText : hostNode.value !== undefined ? hostNode.value : emb.decodedText;
        bodyHtml = '<pre class="mmf-embed-raw">' + MMF.escapeHtml(rawText) + '</pre>';
      } else if (emb.format === 'json' && emb.ast) {
        bodyHtml = renderJsonNode(emb.ast, 0, null, false);
      } else if (emb.format === 'xml' && emb.rootNodes) {
        var embNodes = _options.sortKeys ? MMF.formatter.sortXmlChildren(emb.rootNodes) : emb.rootNodes;
        bodyHtml = embNodes
          .map(function (n) {
            return renderXmlNode(n, 0);
          })
          .join('');
      } else if (emb.format === 'query-string' && emb.pairs) {
        bodyHtml = renderQueryStringPairs(emb);
      } else if (emb.format === 'kv-list' && emb.pairs) {
        bodyHtml = renderKvPairs(emb.pairs, 0);
      } else {
        bodyHtml = '<pre class="mmf-embed-raw">' + MMF.escapeHtml(emb.decodedText) + '</pre>';
      }

      return (
        '<div class="mmf-embed-box mmf-node is-collapsible" data-node-id="' + emb.id + '" data-embed-format="' + emb.format + '" data-depth="' + depth + '">' +
        '<div class="mmf-embed-header">' +
        '<button type="button" class="mmf-toggle" title="Colapsar/Expandir bloque embebido">' + MMF.icons.chevron + '</button>' +
        '<span class="mmf-embed-badge badge-fmt-' + emb.format + '">' + fmtLabel + ' · ' + encLabel + '</span>' +
        '<span class="mmf-summary"> (bloque colapsado)</span>' +
        '<span class="mmf-embed-actions">' +
        '<button type="button" class="mmf-mini-btn js-toggle-raw" data-emb-id="' + emb.id + '">' + (isRaw ? 'Formateado' : 'Raw') + '</button>' +
        '<button type="button" class="mmf-mini-btn js-copy-emb" data-emb-id="' + emb.id + '" title="Copiar bloque formateado">Copiar</button>' +
        '<button type="button" class="mmf-mini-btn js-min-block" data-block-id="' + emb.id + '" title="Copiar bloque minificado">Min</button>' +
        '</span>' +
        '</div>' +
        '<div class="mmf-children mmf-embed-body" style="--scope-ch:0ch">' +
        bodyHtml +
        '</div>' +
        '</div>'
      );
    }

    function renderKvPairs(rawPairs, depth) {
      var pairs = _options.sortKeys ? MMF.formatter.sortKvPairs(rawPairs) : rawPairs || [];
      return pairs
        .map(function (p) {
          var subHtml = renderValueEnhancements(p, p.value, depth + 1);
          return (
            '<div class="mmf-node" data-node-id="' + p.id + '" data-depth="' + depth + '">' +
            makeLine(
              'mmf-selectable',
              'data-node-id="' + p.id + '" data-depth="' + depth + '"',
              depth,
              '<span class="mmf-toggle-spacer"></span>' +
              '<span class="tok-kv-key">' + MMF.escapeHtml(p.key) + '</span>' +
              '<span class="tok-punct"> = </span>' +
              '<span class="tok-kv-val">' + MMF.escapeHtml(p.value) + '</span>'
            ) +
            subHtml +
            '</div>'
          );
        })
        .join('');
    }

    function renderQueryStringPairs(emb) {
      var rows = [];
      if (emb.baseUrl) {
        rows.push(makeLine('', '', 0, '<span class="tok-url">' + MMF.escapeHtml(emb.baseUrl) + '</span>'));
      }
      rows.push(renderKvPairs(emb.pairs, 0));
      return rows.join('');
    }

    function renderBase64Widget(hostNode, depth) {
      var info = hostNode.base64Candidate;
      var isDecoded = _options.autoBase64 || _decodedB64NodeIds.has(hostNode.id);
      var kindLabel = info.decodedKind === 'json' ? 'JSON' : info.decodedKind === 'xml' ? 'XML' : 'Texto';

      var contentHtml = '';
      if (isDecoded) {
        if (hostNode.base64Embedded) {
          var sub = hostNode.base64Embedded;
          if (sub.format === 'json' && sub.ast) {
            contentHtml = renderJsonNode(sub.ast, 0, null, false);
          } else if (sub.format === 'xml' && sub.rootNodes) {
            var b64Nodes = _options.sortKeys ? MMF.formatter.sortXmlChildren(sub.rootNodes) : sub.rootNodes;
            contentHtml = b64Nodes
              .map(function (n) {
                return renderXmlNode(n, 0);
              })
              .join('');
          }
        } else {
          contentHtml = '<pre class="mmf-embed-raw">' + MMF.escapeHtml(info.decodedText) + '</pre>';
        }
      }

      return (
        '<div class="mmf-b64-box" data-embed-format="base64" data-b64-host="' + hostNode.id + '">' +
        '<div class="mmf-embed-header">' +
        '<span class="mmf-embed-badge badge-fmt-base64">Base64 → ' + kindLabel + ' (' + info.raw.length + ' chars)</span>' +
        '<span class="mmf-embed-actions">' +
        '<button type="button" class="mmf-mini-btn js-toggle-b64" data-host-id="' + hostNode.id + '">' +
        (isDecoded ? 'Ver Base64' : 'Decodificar') +
        '</button>' +
        (isDecoded
          ? '<button type="button" class="mmf-mini-btn js-copy-b64" data-host-id="' + hostNode.id + '">Copiar decodificado</button>'
          : '') +
        '</span>' +
        '</div>' +
        (isDecoded ? '<div class="mmf-embed-body">' + contentHtml + '</div>' : '') +
        '</div>'
      );
    }

    function bindEvents() {
      if (!_container) return;

      _container.onmouseover = function (e) {
        var block = e.target.closest('.mmf-node.is-collapsible');
        if (block === _hoverBlockEl) return;
        if (_hoverBlockEl) _hoverBlockEl.classList.remove('is-block-hover');
        _hoverBlockEl = block || null;
        if (_hoverBlockEl) _hoverBlockEl.classList.add('is-block-hover');
      };

      _container.onmouseleave = function () {
        if (_hoverBlockEl) {
          _hoverBlockEl.classList.remove('is-block-hover');
          _hoverBlockEl = null;
        }
      };

      _container.oncontextmenu = function (e) {
        if (!_options.onContextMenu) return;
        var selEl = e.target.closest('.mmf-selectable') || e.target.closest('[data-node-id]');
        if (!selEl) return;
        var nId = selEl.getAttribute('data-node-id');
        var node = nId && _traceAst ? _traceAst.nodeMap[nId] : null;
        if (!node) return;
        e.preventDefault();
        selectNode(nId, { fromViewer: true });
        var blockEl = selEl.closest('.mmf-node.is-collapsible');
        _options.onContextMenu(e, node, blockEl);
      };

      _container.onclick = function (e) {
        var lnEl = e.target.closest('.mmf-ln');
        if (lnEl) {
          e.stopPropagation();
          var bmLine = lnEl.closest('.mmf-line');
          var resBm = toggleBookmarkOnLine(bmLine);
          if (resBm.toggled && _options.onToast) {
            _options.onToast(resBm.added ? 'Marcador añadido en línea ' + resBm.lineNum : 'Marcador eliminado de línea ' + resBm.lineNum);
          }
          return;
        }

        var sampleBtn = e.target.closest('.js-load-welcome-sample');
        if (sampleBtn) {
          e.stopPropagation();
          if (_options.onLoadSample) _options.onLoadSample();
          return;
        }

        var resetBtn = e.target.closest('.js-reset-view-filter');
        if (resetBtn) {
          e.stopPropagation();
          if (_options.onResetFilter) _options.onResetFilter();
          return;
        }

        var toggleBtn = e.target.closest('.mmf-toggle');
        if (toggleBtn) {
          e.stopPropagation();
          var nodeEl = toggleBtn.closest('.mmf-node.is-collapsible');
          if (nodeEl) nodeEl.classList.toggle('is-collapsed');
          return;
        }

        var copyBlockBtn = e.target.closest('.js-copy-block');
        if (copyBlockBtn) {
          e.stopPropagation();
          var bId = copyBlockBtn.getAttribute('data-block-id');
          var bNode = _traceAst && _traceAst.nodeMap[bId];
          if (bNode) {
            var bOut = MMF.formatter.formatNode(bNode, {
              indent: _options.indent,
              expandEmbedded: true,
              expandBase64: _options.autoBase64
            });
            MMF.copyToClipboard(bOut).then(function () {
              if (_options.onToast) _options.onToast('Bloque copiado formateado');
            });
          }
          return;
        }

        var minBlockBtn = e.target.closest('.js-min-block');
        if (minBlockBtn) {
          e.stopPropagation();
          var mId = minBlockBtn.getAttribute('data-block-id');
          var mNode = _traceAst && _traceAst.nodeMap[mId];
          if (mNode) {
            var mOut = MMF.formatter.formatNode(mNode, { minify: true, expandEmbedded: false });
            MMF.copyToClipboard(mOut).then(function () {
              if (_options.onToast) _options.onToast('Bloque minificado copiado');
            });
          }
          return;
        }

        var pathBtn = e.target.closest('.js-copy-path');
        if (pathBtn) {
          e.stopPropagation();
          var pId = pathBtn.getAttribute('data-block-id');
          var pNode = _traceAst && _traceAst.nodeMap[pId];
          if (pNode) {
            var pStr = pNode.hybridPath || pNode.xpath || pNode.jsonPath || '/';
            MMF.copyToClipboard(pStr).then(function () {
              if (_options.onToast) _options.onToast('Ruta copiada: ' + MMF.truncate(pStr, 40));
            });
          }
          return;
        }

        var rawBtn = e.target.closest('.js-toggle-raw');
        if (rawBtn) {
          e.stopPropagation();
          var embId = rawBtn.getAttribute('data-emb-id');
          if (_rawEmbeddedIds.has(embId)) _rawEmbeddedIds.delete(embId);
          else _rawEmbeddedIds.add(embId);
          preserveScrollRerender();
          return;
        }

        var copyEmbBtn = e.target.closest('.js-copy-emb');
        if (copyEmbBtn) {
          e.stopPropagation();
          var cEmbId = copyEmbBtn.getAttribute('data-emb-id');
          var embNode = _traceAst && _traceAst.nodeMap[cEmbId];
          if (embNode) {
            var txt = MMF.formatter.formatNode(embNode, { indent: _options.indent, expandEmbedded: true });
            MMF.copyToClipboard(txt).then(function () {
              if (_options.onToast) _options.onToast('Bloque embebido copiado');
            });
          }
          return;
        }

        var b64Btn = e.target.closest('.js-toggle-b64');
        if (b64Btn) {
          e.stopPropagation();
          var hId = b64Btn.getAttribute('data-host-id');
          if (_decodedB64NodeIds.has(hId)) _decodedB64NodeIds.delete(hId);
          else _decodedB64NodeIds.add(hId);
          preserveScrollRerender();
          return;
        }

        var copyB64Btn = e.target.closest('.js-copy-b64');
        if (copyB64Btn) {
          e.stopPropagation();
          var chId = copyB64Btn.getAttribute('data-host-id');
          var hostN = _traceAst && _traceAst.nodeMap[chId];
          if (hostN && hostN.base64Candidate) {
            var outTxt = hostN.base64Embedded
              ? MMF.formatter.formatNode(hostN.base64Embedded, { indent: _options.indent, expandEmbedded: true })
              : hostN.base64Candidate.decodedText;
            MMF.copyToClipboard(outTxt).then(function () {
              if (_options.onToast) _options.onToast('Contenido Base64 decodificado copiado');
            });
          }
          return;
        }

        var selEl = e.target.closest('.mmf-selectable');
        if (selEl) {
          var nId = selEl.getAttribute('data-node-id');
          if (nId) selectNode(nId, { fromViewer: true });
        }
      };
    }

    function preserveScrollRerender() {
      if (!_container) return;
      var scrollTop = _container.scrollTop;
      var collapsedIds = new Set();
      var collapsedEls = _container.querySelectorAll('.mmf-node.is-collapsed[data-node-id]');
      for (var i = 0; i < collapsedEls.length; i++) {
        collapsedIds.add(collapsedEls[i].getAttribute('data-node-id'));
      }
      render(_container, _traceAst, _options);
      collapsedIds.forEach(function (id) {
        var el = _container.querySelector('.mmf-node.is-collapsible[data-node-id="' + id + '"]');
        if (el) el.classList.add('is-collapsed');
      });
      _container.scrollTop = scrollTop;
    }

    function selectNode(nodeId, selectOpts) {
      _selectedNodeId = nodeId;
      markSelected(nodeId);
      if (_options.onSelectNode && _traceAst && _traceAst.nodeMap[nodeId]) {
        _options.onSelectNode(_traceAst.nodeMap[nodeId], selectOpts || {});
      }
    }

    function markSelected(nodeId) {
      if (!_container) return;
      var prevSel = _container.querySelectorAll('.is-selected');
      for (var i = 0; i < prevSel.length; i++) prevSel[i].classList.remove('is-selected');
      var prevBlk = _container.querySelectorAll('.is-block-active');
      for (var j = 0; j < prevBlk.length; j++) prevBlk[j].classList.remove('is-block-active');

      var target = _container.querySelector('[data-node-id="' + nodeId + '"]');
      if (target) {
        var line = target;
        if (target.classList.contains('mmf-node') || target.classList.contains('mmf-segment')) {
          line = target.querySelector(':scope > .mmf-line') || target.querySelector('.mmf-line') || target;
        }
        line.classList.add('is-selected');

        var activeBlock = target.classList.contains('is-collapsible')
          ? target
          : target.closest('.mmf-node.is-collapsible');
        if (activeBlock) {
          activeBlock.classList.add('is-block-active');
        }
      }
    }

    function expandAll() {
      if (!_container) return;
      var els = _container.querySelectorAll('.mmf-node.is-collapsed');
      for (var i = 0; i < els.length; i++) els[i].classList.remove('is-collapsed');
    }

    function collapseAll() {
      if (!_container) return;
      var els = _container.querySelectorAll('.mmf-node.is-collapsible');
      for (var i = 0; i < els.length; i++) els[i].classList.add('is-collapsed');
    }

    function collapseToLevel(level) {
      if (!_container) return;
      var els = _container.querySelectorAll('.mmf-node.is-collapsible');
      for (var i = 0; i < els.length; i++) {
        var d = parseInt(els[i].getAttribute('data-depth') || '0', 10);
        if (d >= level) els[i].classList.add('is-collapsed');
        else els[i].classList.remove('is-collapsed');
      }
    }

    function revealAndSelectNode(nodeId, selectOpts) {
      if (!_container || !_traceAst || !nodeId) return;
      var node = _traceAst.nodeMap[nodeId];
      if (node) {
        var cur = node;
        var needRerender = false;
        while (cur) {
          if (cur.base64Candidate && !_options.autoBase64 && !_decodedB64NodeIds.has(cur.id)) {
            _decodedB64NodeIds.add(cur.id);
            needRerender = true;
          }
          cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
        }
        if (needRerender) preserveScrollRerender();
      }

      var target = _container.querySelector('[data-node-id="' + nodeId + '"]');
      if (!target) return;

      var parent = target.parentElement;
      while (parent && parent !== _container) {
        if (parent.classList && parent.classList.contains('is-collapsed')) {
          parent.classList.remove('is-collapsed');
        }
        parent = parent.parentElement;
      }

      selectNode(nodeId, selectOpts);
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('is-flash');
      void target.offsetWidth;
      target.classList.add('is-flash');
      setTimeout(function () {
        target.classList.remove('is-flash');
      }, 1400);
    }

    function extractPathHighlightToken(q) {
      var trimmed = String(q || '').trim();
      if (!trimmed) return '';
      if (trimmed.charAt(0) === '$' || trimmed.charAt(0) === '/') {
        var m = /([A-Za-z0-9_:-]+)\s*$/.exec(trimmed);
        return m ? m[1] : '';
      }
      return trimmed;
    }

    function applySearchHighlight(searchResult, activeMatchNodeId, filterOnly, searchMeta) {
      _lastSearch = searchResult;
      _activeMatchNodeId = activeMatchNodeId || null;
      _filterOnly = !!filterOnly;
      _lastSearchMeta = searchMeta || null;
      if (!_container) return;

      MMF.clearDomMarks(_container);

      var prevClasses = ['is-search-match', 'is-search-active', 'is-search-ancestor'];
      for (var c = 0; c < prevClasses.length; c++) {
        var list = _container.querySelectorAll('.' + prevClasses[c]);
        for (var i = 0; i < list.length; i++) list[i].classList.remove(prevClasses[c]);
      }

      if (!searchResult || searchResult.matchNodeIds.size === 0) {
        _container.classList.remove('mmf-filter-active');
        return;
      }

      if (_filterOnly) _container.classList.add('mmf-filter-active');
      else _container.classList.remove('mmf-filter-active');

      var markTargets = new Set();

      function processMatchedEl(el) {
        el.classList.add('is-search-match');

        if (el.classList.contains('mmf-node') || el.classList.contains('mmf-segment')) {
          var directLine = el.querySelector(':scope > .mmf-line');
          if (directLine) {
            var codeEl = directLine.querySelector(':scope > .mmf-code');
            markTargets.add(codeEl || directLine);
          }
        } else if (el.classList.contains('mmf-line')) {
          var lineCode = el.querySelector(':scope > .mmf-code');
          markTargets.add(lineCode || el);
        } else {
          markTargets.add(el);
        }

        var p = el.parentElement;
        while (p && p !== _container) {
          if (
            p.classList &&
            (p.classList.contains('mmf-node') ||
              p.classList.contains('mmf-segment') ||
              p.classList.contains('mmf-line') ||
              p.classList.contains('mmf-b64-box'))
          ) {
            p.classList.add('is-search-ancestor');
            if (_filterOnly && p.classList.contains('is-collapsed')) {
              p.classList.remove('is-collapsed');
            }
          }
          p = p.parentElement;
        }
      }

      if (searchResult.matchNodeIds.size > 10) {
        var allNodeEls = _container.querySelectorAll('[data-node-id]');
        for (var aIdx = 0; aIdx < allNodeEls.length; aIdx++) {
          if (searchResult.matchNodeIds.has(allNodeEls[aIdx].getAttribute('data-node-id'))) {
            processMatchedEl(allNodeEls[aIdx]);
          }
        }
      } else {
        searchResult.matchNodeIds.forEach(function (id) {
          var els = _container.querySelectorAll('[data-node-id="' + id + '"]');
          for (var eIdx = 0; eIdx < els.length; eIdx++) {
            processMatchedEl(els[eIdx]);
          }
        });
      }

      if (_activeMatchNodeId) {
        var actEl =
          _container.querySelector('.mmf-line[data-node-id="' + _activeMatchNodeId + '"]') ||
          _container.querySelector('span[data-node-id="' + _activeMatchNodeId + '"]') ||
          _container.querySelector('[data-node-id="' + _activeMatchNodeId + '"]');
        if (actEl) actEl.classList.add('is-search-active');
      }

      if (_lastSearchMeta && _lastSearchMeta.query) {
        var mode = _lastSearchMeta.mode || 'text';
        var markQuery = mode === 'path' ? extractPathHighlightToken(_lastSearchMeta.query) : _lastSearchMeta.query;
        var markRegex = MMF.buildHighlightRegex(markQuery, {
          caseSensitive: !!_lastSearchMeta.caseSensitive,
          useRegex: !!_lastSearchMeta.useRegex && mode !== 'path'
        });

        if (markRegex) {
          markTargets.forEach(function (targetEl) {
            if (mode === 'key' || mode === 'path') {
              var keySpans = targetEl.matches('.tok-json-key, .tok-xml-tag, .tok-xml-attr, .mmf-hdr-name, .tok-kv-key')
                ? [targetEl]
                : targetEl.querySelectorAll('.tok-json-key, .tok-xml-tag, .tok-xml-attr, .mmf-hdr-name, .tok-kv-key');
              if (keySpans.length > 0) {
                for (var ks = 0; ks < keySpans.length; ks++) {
                  MMF.applyDomMarks(keySpans[ks], markRegex);
                }
              } else {
                MMF.applyDomMarks(targetEl, markRegex);
              }
            } else if (mode === 'value') {
              var valSpans = targetEl.matches('.tok-json-str, .tok-json-num, .tok-json-bool, .tok-json-null, .tok-xml-text, .tok-xml-attr-val, .tok-xml-cdata, .mmf-hdr-val, .tok-kv-val, .tok-log-text')
                ? [targetEl]
                : targetEl.querySelectorAll('.tok-json-str, .tok-json-num, .tok-json-bool, .tok-json-null, .tok-xml-text, .tok-xml-attr-val, .tok-xml-cdata, .mmf-hdr-val, .tok-kv-val, .tok-log-text');
              if (valSpans.length > 0) {
                for (var vs = 0; vs < valSpans.length; vs++) {
                  MMF.applyDomMarks(valSpans[vs], markRegex);
                }
              } else {
                MMF.applyDomMarks(targetEl, markRegex);
              }
            } else {
              MMF.applyDomMarks(targetEl, markRegex);
            }
          });
        }
      }
    }

    function getAncestorChain(nodeId) {
      if (!_traceAst || !nodeId) return [];
      var chain = [];
      var cur = _traceAst.nodeMap[nodeId];
      while (cur) {
        var label = '';
        if (cur.type === 'xml-element') label = '<' + cur.tag + '>';
        else if (cur.type === 'xml-attr') label = '@' + cur.name;
        else if (cur.type === 'json-entry') label = cur.key;
        else if (cur.type === 'embedded-block') label = (cur.format === 'kv-list' ? 'KV' : cur.format.toUpperCase()) + ' emb.';
        else if (cur.type === 'http-block') label = 'HTTP';
        else if (cur.type === 'kv-block') label = 'Clave=Valor';
        else if (cur.type === 'http-header') label = cur.name;
        else if (cur.type === 'log-line') label = 'Log L' + cur.line;
        else if (cur.type === 'log-kv' || cur.type === 'query-param' || cur.type === 'kv-pair') label = cur.key;
        else if (cur.type === 'xml-block') label = 'XML';
        else if (cur.type === 'json-block') label = 'JSON';
        else if (cur.type === 'json-object' || cur.type === 'json-array') {
          var parent = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
          if (!parent || parent.type !== 'json-entry') {
            label = cur.type === 'json-object' ? '{}' : '[]';
          }
        }

        if (label) {
          chain.unshift({ id: cur.id, label: label, node: cur });
        }
        cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
      }
      return chain;
    }

    function getActiveBlockNode(nodeId) {
      if (!_traceAst || !nodeId) return null;
      var cur = _traceAst.nodeMap[nodeId];
      while (cur) {
        if (
          cur.type === 'embedded-block' ||
          cur.type === 'xml-element' ||
          cur.type === 'json-object' ||
          cur.type === 'json-array' ||
          cur.type === 'http-block' ||
          cur.type === 'kv-block' ||
          cur.type === 'xml-block' ||
          cur.type === 'json-block'
        ) {
          // Prefer non-leaf XML element or JSON container if walking up from leaf
          if (cur.type === 'xml-element' && cur.id === nodeId && (!cur.children || cur.children.length === 0)) {
            cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
            continue;
          }
          return cur;
        }
        cur = cur.parentId ? _traceAst.nodeMap[cur.parentId] : null;
      }
      return _traceAst.nodeMap[nodeId] || null;
    }

    function toggleBookmarkAtCurrent() {
      if (!_container) return { toggled: false };
      var selLine = _container.querySelector('.mmf-line.is-selected');
      if (!selLine) {
        var selSpan = _container.querySelector('.is-selected');
        if (selSpan) selLine = selSpan.closest('.mmf-line');
      }
      if (!selLine) return { toggled: false };
      return toggleBookmarkOnLine(selLine);
    }

    function jumpBookmark(delta) {
      if (!_container) return { total: 0 };
      var marked = Array.prototype.slice.call(_container.querySelectorAll('.mmf-line.is-bookmarked'));
      if (marked.length === 0) return { total: 0 };

      var curLine = _container.querySelector('.mmf-line.is-selected');
      if (!curLine) {
        var selSpan = _container.querySelector('.is-selected');
        if (selSpan) curLine = selSpan.closest('.mmf-line');
      }
      var curNum = curLine ? parseInt(curLine.getAttribute('data-line-num') || '0', 10) : 0;

      var targetIdx = -1;
      if (delta >= 0) {
        for (var i = 0; i < marked.length; i++) {
          var n = parseInt(marked[i].getAttribute('data-line-num') || '0', 10);
          if (n > curNum) {
            targetIdx = i;
            break;
          }
        }
        if (targetIdx === -1) targetIdx = 0;
      } else {
        for (var j = marked.length - 1; j >= 0; j--) {
          var n2 = parseInt(marked[j].getAttribute('data-line-num') || '0', 10);
          if (n2 < curNum) {
            targetIdx = j;
            break;
          }
        }
        if (targetIdx === -1) targetIdx = marked.length - 1;
      }

      var targetLine = marked[targetIdx];
      var parent = targetLine.parentElement;
      while (parent && parent !== _container) {
        if (parent.classList && parent.classList.contains('is-collapsed')) {
          parent.classList.remove('is-collapsed');
        }
        parent = parent.parentElement;
      }

      var nId = targetLine.getAttribute('data-node-id');
      if (nId && _traceAst && _traceAst.nodeMap[nId]) {
        selectNode(nId, { fromViewer: true });
      } else {
        var prevSel = _container.querySelectorAll('.is-selected');
        for (var s = 0; s < prevSel.length; s++) prevSel[s].classList.remove('is-selected');
        targetLine.classList.add('is-selected');
      }

      targetLine.scrollIntoView({ behavior: 'smooth', block: 'center' });
      targetLine.classList.remove('is-flash');
      void targetLine.offsetWidth;
      targetLine.classList.add('is-flash');
      setTimeout(function () {
        targetLine.classList.remove('is-flash');
      }, 1400);

      return {
        index: targetIdx + 1,
        total: marked.length,
        lineNum: parseInt(targetLine.getAttribute('data-line-num') || '0', 10)
      };
    }

    function clearBookmarks() {
      _bookmarkedKeys.clear();
      if (_container) {
        var els = _container.querySelectorAll('.mmf-line.is-bookmarked');
        for (var i = 0; i < els.length; i++) els[i].classList.remove('is-bookmarked');
      }
      notifyBookmarksChange();
    }

    function getBookmarkCount() {
      return _bookmarkedKeys.size;
    }

    function resetState() {
      _rawEmbeddedIds.clear();
      _decodedB64NodeIds.clear();
      _bookmarkedKeys.clear();
      _selectedNodeId = null;
      _lastSearch = null;
      _lastSearchMeta = null;
      _activeMatchNodeId = null;
      _filterOnly = false;
      _hoverBlockEl = null;
      notifyBookmarksChange();
    }

    return {
      render: render,
      expandAll: expandAll,
      collapseAll: collapseAll,
      collapseToLevel: collapseToLevel,
      revealAndSelectNode: revealAndSelectNode,
      selectNode: selectNode,
      applySearchHighlight: applySearchHighlight,
      toggleBookmarkAtCurrent: toggleBookmarkAtCurrent,
      jumpBookmark: jumpBookmark,
      clearBookmarks: clearBookmarks,
      getBookmarkCount: getBookmarkCount,
      getAncestorChain: getAncestorChain,
      getActiveBlockNode: getActiveBlockNode,
      resetState: resetState
    };
  })();
})(window);
