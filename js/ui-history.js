(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  function formatRelativeTime(isoStr) {
    var ts = new Date(isoStr).getTime();
    if (isNaN(ts)) return '';
    var diffSec = Math.floor((Date.now() - ts) / 1000);
    if (diffSec < 60) return 'ahora';
    var diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return 'hace ' + diffMin + ' min';
    var diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return 'hace ' + diffHr + ' h';
    var diffDay = Math.floor(diffHr / 24);
    if (diffDay === 1) return 'ayer';
    if (diffDay < 7) return 'hace ' + diffDay + ' d';
    return new Date(ts).toLocaleDateString();
  }

  function init(deps) {
    var d = deps || {};
    var modal = document.getElementById('modal-history');
    if (!modal) {
      return {
        open: function () {},
        close: function () {},
        refresh: function () {}
      };
    }
    var listEl = document.getElementById('history-list');
    var previewEl = document.getElementById('history-preview');
    var searchInp = document.getElementById('history-search-input');
    var searchIcon = document.getElementById('history-search-icon');
    var searchClearBtn = document.getElementById('btn-history-search-clear');
    var countBadge = document.getElementById('history-count-badge');
    var filterBtns = modal.querySelectorAll('#history-filter-pills .fmt-pill');
    if (searchIcon) searchIcon.innerHTML = MMF.icons.search;

    var _editingId = null;
    var _selectedId = null;
    var _visibleEntries = [];
    var _filter = 'all';
    var _search = '';

    function getTabs() {
      return typeof d.getTabs === 'function' ? (d.getTabs() || []) : [];
    }

    function notifyToast(msg, opts) {
      if (typeof d.onToast === 'function') d.onToast(msg, opts);
    }

    function notifyHistoryChanged() {
      if (typeof d.onHistoryChanged === 'function') d.onHistoryChanged();
    }

    function openHistory() {
      _editingId = null;
      renderHistoryModal();
      modal.classList.add('is-open');
      if (searchInp) {
        searchInp.focus();
        searchInp.select();
      }
    }

    function closeHistory() {
      modal.classList.remove('is-open');
    }

    function hasHistoryErrorFlag(entry) {
      if (!entry) return false;
      if (entry.hasBizError) return true;
      var txt = String(entry.content || '');
      return /<(COD_ERROR|ERROR_CODE)>(?!0+<\/)[^<]+<\/|\b(COD_ERROR|ERROR_CODE)\s*=\s*(?!0(?:\b|$))[A-Za-z0-9]+|<(ESTADO|STATUS)>(ERROR|ERR|VOID|KO|FAIL|FAILED|NOK)<\/|\b(ESTADO|STATUS)\s*=\s*(ERROR|ERR|VOID|KO|FAIL|FAILED|NOK)\b/i.test(txt);
    }

    function matchesFilter(entry) {
      if (_filter === 'pinned') return !!entry.pinned;
      if (_filter === 'xml') return /xml/i.test(entry.format || '');
      if (_filter === 'json') return /json/i.test(entry.format || '');
      if (_filter === 'kv') return /clave|kv/i.test(entry.format || '');
      if (_filter === 'csv') return /csv|tsv|psv|ancho/i.test(entry.format || '');
      if (_filter === 'sql') return /sql/i.test(entry.format || '');
      if (_filter === 'error') return hasHistoryErrorFlag(entry);
      return true;
    }

    function matchesSearch(entry) {
      var q = _search.trim().toLowerCase();
      if (!q) return true;
      return (
        (entry.title && entry.title.toLowerCase().indexOf(q) !== -1) ||
        (entry.format && entry.format.toLowerCase().indexOf(q) !== -1) ||
        (entry.preview && entry.preview.toLowerCase().indexOf(q) !== -1) ||
        (entry.content && entry.content.toLowerCase().indexOf(q) !== -1)
      );
    }

    function loadEntryIntoWorkspace(entry) {
      if (!entry) return;
      if (typeof d.openInTab === 'function') {
        var res = d.openInTab(entry.content, entry.title);
        if (res === false) return;
      }
      modal.classList.remove('is-open');
    }

    function selectHistoryEntryById(id, scrollIntoView) {
      var found = _visibleEntries.find(function (x) { return x.id === id; });
      if (!found) return;
      _selectedId = found.id;
      _editingId = null;

      var rows = listEl.querySelectorAll('.history-item');
      for (var i = 0; i < rows.length; i++) {
        var isSel = rows[i].getAttribute('data-id') === _selectedId;
        rows[i].classList.toggle('is-selected', isSel);
        if (isSel && scrollIntoView) {
          rows[i].scrollIntoView({ block: 'nearest' });
        }
      }
      renderHistoryPreview(found);
    }

    function renderHistoryModal() {
      var allEntries = MMF.storage.getHistory();
      var visible = allEntries.filter(function (it) {
        return matchesFilter(it) && matchesSearch(it);
      });
      _visibleEntries = visible;

      if (countBadge) {
        if (allEntries.length === 0) {
          countBadge.textContent = '';
          countBadge.style.display = 'none';
        } else {
          countBadge.textContent = visible.length === allEntries.length
            ? String(allEntries.length)
            : visible.length + '/' + allEntries.length;
          countBadge.style.display = 'inline-flex';
        }
      }

      if (allEntries.length === 0) {
        listEl.innerHTML = '<div class="panel-empty">Sin entradas guardadas</div>';
        previewEl.innerHTML = '<div class="panel-empty" style="padding:20px;">Sin vista previa</div>';
        return;
      }

      if (visible.length === 0) {
        listEl.innerHTML = '<div class="panel-empty">Sin resultados</div>';
        previewEl.innerHTML = '<div class="panel-empty" style="padding:20px;">Sin coincidencias</div>';
        return;
      }

      var selectedEntry = visible.find(function (x) { return x.id === _selectedId; }) || visible[0];
      _selectedId = selectedEntry.id;
      var tabs = getTabs();

      listEl.innerHTML = visible
        .map(function (it) {
          var selCls = it.id === _selectedId ? ' is-selected' : '';
          var pinCls = it.pinned ? ' is-pinned' : '';
          var rel = formatRelativeTime(it.timestamp);
          var lineCnt = it.lines || (it.content ? MMF.countLines(it.content) : 0);
          var itemLabel = it.title || it.format || 'Sin título';
          var shortFmt = /^Mixto\b/i.test(it.format || '') ? 'Mixto' : (it.format || 'Texto');
          var isOpenInTab = tabs.some(function (t) { return t.content === it.content && t.content.trim(); });
          var envTag = it.envTag ? '<span class="history-env-tag env-' + it.envTag.toLowerCase() + '">' + MMF.escapeHtml(it.envTag) + '</span>' : '';
          var errDot = hasHistoryErrorFlag(it) ? '<span class="history-env-tag env-pro" title="Contiene alertas de error">⚠</span>' : '';
          return (
            '<div class="history-item' + selCls + pinCls + '" data-id="' + it.id + '" title="Doble clic para abrir en el visor">' +
            '<div class="history-item-main">' +
            '<div class="history-item-title-row">' +
            '<span class="history-item-title">' + MMF.escapeHtml(itemLabel) + '</span>' +
            errDot +
            envTag +
            (isOpenInTab ? '<span class="history-open-pill">Abierta</span>' : '') +
            '</div>' +
            '<div class="history-item-top">' +
            '<span class="mmf-inline-badge badge-info history-fmt-badge" title="' + MMF.escapeHtml(it.format || '') + '">' + MMF.escapeHtml(shortFmt) + '</span>' +
            '<span class="history-item-meta">' + MMF.escapeHtml(rel) + ' · ' + lineCnt + ' lín. · ' + MMF.formatBytes(it.bytes) + '</span>' +
            '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-xs btn-icon history-pin-btn' + pinCls + ' js-hist-pin" data-id="' + it.id + '" title="' + (it.pinned ? 'Desfijar' : 'Fijar') + '">' + (it.pinned ? MMF.icons.starFilled : MMF.icons.star) + '</button>' +
            '</div>'
          );
        })
        .join('');

      renderHistoryPreview(selectedEntry);
    }

    function renderHistoryPreview(entry) {
      if (!entry) {
        previewEl.innerHTML = '<div class="panel-empty" style="padding:20px;">Sin selección</div>';
        return;
      }
      var isEditing = _editingId === entry.id;
      var dt = new Date(entry.timestamp).toLocaleString();
      var lineCount = entry.lines || MMF.countLines(entry.content);
      var tabs = getTabs();
      var isOpenInTab = tabs.some(function (t) { return t.content === entry.content && t.content.trim(); });
      var titleBlock = isEditing
        ? '<input type="text" class="input input-sm history-rename-input" data-id="' + entry.id + '" value="' + MMF.escapeHtml(entry.title || '') + '" placeholder="Nombre (Enter para guardar)">'
        : '<div class="history-preview-title" title="Doble clic para renombrar">' + MMF.escapeHtml(entry.title || entry.preview) + '</div>';

      var codeSnippet = entry.content.length > 25000 ? entry.content.slice(0, 25000) + '\n…' : entry.content;
      var q = _search.trim();
      var codeHtml = q
        ? MMF.highlightTextHtml(codeSnippet, q, { caseSensitive: false, useRegex: false })
        : MMF.escapeHtml(codeSnippet);

      previewEl.innerHTML =
        '<div class="history-preview-head">' +
        '<div class="history-preview-top">' +
        '<div class="history-preview-id">' +
        titleBlock +
        '<div class="history-preview-meta">' +
        '<span class="mmf-inline-badge badge-info">' + MMF.escapeHtml(entry.format) + '</span>' +
        '<span>' + dt + '</span>' +
        '<span>' + lineCount + ' lín. · ' + MMF.formatBytes(entry.bytes) + '</span>' +
        '</div>' +
        '</div>' +
        '<div class="history-preview-tools">' +
        '<button type="button" class="btn btn-xs btn-icon history-pin-btn' + (entry.pinned ? ' is-pinned' : '') + ' js-hist-pin" data-id="' + entry.id + '" title="' + (entry.pinned ? 'Desfijar favorita' : 'Fijar como favorita') + '">' + (entry.pinned ? MMF.icons.starFilled : MMF.icons.star) + '</button>' +
        '<button type="button" class="btn btn-xs btn-icon js-hist-rename" data-id="' + entry.id + '" title="Renombrar">' + MMF.icons.edit + '</button>' +
        '<button type="button" class="btn btn-xs btn-icon btn-danger js-del-hist" data-id="' + entry.id + '" title="Eliminar del historial">' + MMF.icons.trash + '</button>' +
        '</div>' +
        '</div>' +
        '<div class="history-preview-actions">' +
        '<button type="button" class="btn btn-xs btn-primary js-prev-load" data-id="' + entry.id + '">' + (isOpenInTab ? 'Ir a pestaña' : 'Abrir en pestaña') + '</button>' +
        '<button type="button" class="btn btn-xs js-prev-copy" data-id="' + entry.id + '">' + MMF.icons.copy + ' Copiar</button>' +
        '<div class="history-cmp-group">' +
        '<span class="history-cmp-label">Comparar:</span>' +
        '<button type="button" class="btn btn-xs js-hist-to-a" data-id="' + entry.id + '" title="Cargar como Traza A en el Comparador">Traza A</button>' +
        '<button type="button" class="btn btn-xs js-hist-to-b" data-id="' + entry.id + '" title="Cargar como Traza B en el Comparador">Traza B</button>' +
        '</div>' +
        '<div class="history-env-group" role="group" aria-label="Etiqueta de entorno">' +
        ['PRO', 'PRE', 'DEV'].map(function (tg) {
          var act = entry.envTag === tg ? ' is-active' : '';
          return '<button type="button" class="history-env-btn' + act + ' js-hist-env" data-id="' + entry.id + '" data-env="' + tg + '" title="Marcar como ' + tg + '">' + tg + '</button>';
        }).join('') +
        '</div>' +
        '</div>' +
        '</div>' +
        '<pre class="history-preview-code">' + codeHtml + '</pre>' +
        '<div class="history-preview-foot">Doble clic en la lista o Enter para abrir · ↑↓ navegar</div>';

      if (isEditing) {
        var renameInp = previewEl.querySelector('.history-rename-input');
        if (renameInp) {
          renameInp.focus();
          renameInp.select();
          renameInp.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
              e.preventDefault();
              MMF.storage.renameHistoryEntry(this.getAttribute('data-id'), this.value);
              _editingId = null;
              renderHistoryModal();
              notifyHistoryChanged();
              notifyToast('Nombre actualizado');
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              _editingId = null;
              renderHistoryModal();
            }
          });
          renameInp.addEventListener('blur', function () {
            if (_editingId === this.getAttribute('data-id')) {
              MMF.storage.renameHistoryEntry(_editingId, this.value);
              _editingId = null;
              renderHistoryModal();
              notifyHistoryChanged();
            }
          });
        }
      }
    }

    function handleHistoryContainerAction(e) {
      var entries = MMF.storage.getHistory();
      var envBtn = e.target.closest('.js-hist-env');
      if (envBtn) {
        e.stopPropagation();
        var eId = envBtn.getAttribute('data-id');
        var eTag = envBtn.getAttribute('data-env') || '';
        var cur = entries.find(function (x) { return x.id === eId; });
        var nextTag = (cur && cur.envTag === eTag) ? '' : eTag;
        if (MMF.storage.setHistoryEntryTag) {
          MMF.storage.setHistoryEntryTag(eId, nextTag);
        }
        renderHistoryModal();
        notifyHistoryChanged();
        return true;
      }
      var toABtn = e.target.closest('.js-hist-to-a');
      if (toABtn) {
        e.stopPropagation();
        var fa = entries.find(function (x) { return x.id === toABtn.getAttribute('data-id'); });
        if (fa && typeof d.sendToDiff === 'function') {
          modal.classList.remove('is-open');
          d.sendToDiff('a', fa.content, fa.title || fa.format);
        }
        return true;
      }
      var toBBtn = e.target.closest('.js-hist-to-b');
      if (toBBtn) {
        e.stopPropagation();
        var fb = entries.find(function (x) { return x.id === toBBtn.getAttribute('data-id'); });
        if (fb && typeof d.sendToDiff === 'function') {
          modal.classList.remove('is-open');
          d.sendToDiff('b', fb.content, fb.title || fb.format);
        }
        return true;
      }
      var pinBtn = e.target.closest('.js-hist-pin');
      if (pinBtn) {
        e.stopPropagation();
        MMF.storage.togglePinHistoryEntry(pinBtn.getAttribute('data-id'));
        renderHistoryModal();
        notifyHistoryChanged();
        return true;
      }
      var renBtn = e.target.closest('.js-hist-rename');
      if (renBtn) {
        e.stopPropagation();
        _editingId = renBtn.getAttribute('data-id');
        renderHistoryModal();
        return true;
      }
      var delBtn = e.target.closest('.js-del-hist');
      if (delBtn) {
        e.stopPropagation();
        var dId = delBtn.getAttribute('data-id');
        MMF.storage.deleteHistoryEntry(dId);
        if (_selectedId === dId) _selectedId = null;
        renderHistoryModal();
        notifyHistoryChanged();
        return true;
      }
      var loadBtn = e.target.closest('.js-prev-load');
      if (loadBtn) {
        var fl = entries.find(function (x) { return x.id === loadBtn.getAttribute('data-id'); });
        loadEntryIntoWorkspace(fl);
        return true;
      }
      var copyBtn = e.target.closest('.js-prev-copy');
      if (copyBtn) {
        var fc = entries.find(function (x) { return x.id === copyBtn.getAttribute('data-id'); });
        if (fc) {
          MMF.copyWithFeedback(fc.content, 'Copiada', notifyToast);
        }
        return true;
      }
      return false;
    }

    listEl.addEventListener('click', function (e) {
      if (handleHistoryContainerAction(e)) return;
      var item = e.target.closest('.history-item');
      if (item) {
        selectHistoryEntryById(item.getAttribute('data-id'), false);
      }
    });

    listEl.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) return;
      var item = e.target.closest('.history-item');
      if (!item) return;
      var id = item.getAttribute('data-id');
      var found = MMF.storage.getHistory().find(function (x) { return x.id === id; });
      loadEntryIntoWorkspace(found);
    });

    previewEl.addEventListener('click', function (e) {
      handleHistoryContainerAction(e);
    });

    previewEl.addEventListener('dblclick', function (e) {
      if (e.target.closest('.history-preview-title') && _selectedId) {
        _editingId = _selectedId;
        renderHistoryModal();
      }
    });

    modal.addEventListener('keydown', function (e) {
      if (!modal.classList.contains('is-open')) return;
      var ae = document.activeElement;
      if (ae && ae.classList && ae.classList.contains('history-rename-input')) return;
      if (_visibleEntries.length === 0) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var curIdx = _visibleEntries.findIndex(function (x) { return x.id === _selectedId; });
        if (curIdx === -1) curIdx = 0;
        var nextIdx = e.key === 'ArrowDown'
          ? (curIdx + 1) % _visibleEntries.length
          : (curIdx - 1 + _visibleEntries.length) % _visibleEntries.length;
        selectHistoryEntryById(_visibleEntries[nextIdx].id, true);
      } else if (e.key === 'Enter' && (!ae || ae.tagName !== 'BUTTON')) {
        var sel = _visibleEntries.find(function (x) { return x.id === _selectedId; });
        if (sel) {
          e.preventDefault();
          loadEntryIntoWorkspace(sel);
        }
      }
    });

    if (searchInp) {
      searchInp.addEventListener('input', MMF.debounce(function () {
        _search = searchInp.value;
        renderHistoryModal();
      }, 120));
    }
    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', function () {
        if (searchInp) searchInp.value = '';
        _search = '';
        renderHistoryModal();
      });
    }
    for (var fIdx = 0; fIdx < filterBtns.length; fIdx++) {
      filterBtns[fIdx].addEventListener('click', function () {
        _filter = this.getAttribute('data-hfilter') || 'all';
        for (var j = 0; j < filterBtns.length; j++) {
          filterBtns[j].classList.toggle('is-active', filterBtns[j] === this);
        }
        renderHistoryModal();
      });
    }

    var openBtn = document.getElementById('btn-history');
    if (openBtn) openBtn.addEventListener('click', openHistory);
    var saveBtn = document.getElementById('btn-save-history');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        var active = typeof d.getActiveTrace === 'function' ? d.getActiveTrace() : null;
        var raw = active ? String(active.content || '') : '';
        if (!raw.trim()) return;
        var saved = MMF.storage.saveHistoryEntry(raw, (active && active.format) || 'Mixto', (active && active.title) || '');
        if (saved && saved.id) _selectedId = saved.id;
        renderHistoryModal();
        notifyHistoryChanged();
        notifyToast('Guardada');
      });
    }
    var clearBtn = document.getElementById('btn-clear-history');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        var all = MMF.storage.getHistory();
        var hasPinned = all.some(function (it) { return !!it.pinned; });
        var hasUnpinned = all.some(function (it) { return !it.pinned; });
        if (hasPinned && hasUnpinned) {
          MMF.storage.clearHistory(true);
          notifyToast('No fijadas borradas');
        } else {
          MMF.storage.clearHistory(false);
          notifyToast('Historial vaciado');
        }
        _selectedId = null;
        renderHistoryModal();
        notifyHistoryChanged();
      });
    }
    var closeBtn = modal.querySelector('.js-close-modal');
    if (closeBtn) {
      closeBtn.addEventListener('click', closeHistory);
    }
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeHistory();
    });

    return {
      open: openHistory,
      close: closeHistory,
      refresh: renderHistoryModal
    };
  }

  MMF.uiHistory = { init: init };
})(window);
