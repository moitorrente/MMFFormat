(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Command Palette (Ctrl+K) and Keyboard Shortcuts Guide (?)
   */
  MMF.commands = (function () {
    var _getCommands = null;
    var _filtered = [];
    var _activeIdx = 0;

    function normalizeStr(s) {
      return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    }

    function init(getCommandsFn) {
      _getCommands = typeof getCommandsFn === 'function' ? getCommandsFn : function () { return []; };

      var modal = document.getElementById('modal-command-palette');
      var inp = document.getElementById('cmd-palette-input');
      var listEl = document.getElementById('cmd-palette-list');
      var scModal = document.getElementById('modal-shortcuts');
      if (!modal || !inp || !listEl) return;

      inp.addEventListener('input', function () {
        renderList(inp.value);
      });

      inp.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (_filtered.length > 0) {
            _activeIdx = (_activeIdx + 1) % _filtered.length;
            updateActiveItem();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (_filtered.length > 0) {
            _activeIdx = (_activeIdx - 1 + _filtered.length) % _filtered.length;
            updateActiveItem();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (_filtered.length > 0) {
            executeIndex(_activeIdx);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closePalette();
        }
      });

      listEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.cmd-palette-item');
        if (!btn) return;
        var idx = parseInt(btn.getAttribute('data-cmd-idx'), 10);
        if (!isNaN(idx)) executeIndex(idx);
      });

      modal.addEventListener('click', function (e) {
        if (e.target === modal) closePalette();
      });

      if (scModal) {
        var closeBtn = scModal.querySelector('.js-close-modal');
        if (closeBtn) {
          closeBtn.addEventListener('click', closeShortcuts);
        }
        scModal.addEventListener('click', function (e) {
          if (e.target === scModal) closeShortcuts();
        });
      }
    }

    function renderList(query) {
      var listEl = document.getElementById('cmd-palette-list');
      if (!listEl || !_getCommands) return;
      var all = _getCommands() || [];
      var q = normalizeStr(query).trim();
      var tokens = q ? q.split(/\s+/) : [];

      _filtered = all.filter(function (cmd) {
        if (tokens.length === 0) return true;
        var hay = normalizeStr((cmd.category || '') + ' ' + (cmd.title || '') + ' ' + (cmd.keywords || ''));
        for (var i = 0; i < tokens.length; i++) {
          if (hay.indexOf(tokens[i]) === -1) return false;
        }
        return true;
      });

      _activeIdx = 0;
      if (_filtered.length === 0) {
        listEl.innerHTML = '<div class="cmd-palette-empty">Sin comandos coincidentes</div>';
        return;
      }

      listEl.innerHTML = _filtered
        .map(function (cmd, idx) {
          var actCls = idx === _activeIdx ? ' is-active' : '';
          var scHtml = cmd.shortcut ? '<kbd class="cmd-kbd">' + MMF.escapeHtml(cmd.shortcut) + '</kbd>' : '';
          return (
            '<button type="button" class="cmd-palette-item' + actCls + '" data-cmd-idx="' + idx + '" role="option">' +
            '<span class="cmd-item-cat">' + MMF.escapeHtml(cmd.category || '') + '</span>' +
            '<span class="cmd-item-title">' + MMF.escapeHtml(cmd.title) + '</span>' +
            scHtml +
            '</button>'
          );
        })
        .join('');
    }

    function updateActiveItem() {
      var listEl = document.getElementById('cmd-palette-list');
      if (!listEl) return;
      var items = listEl.querySelectorAll('.cmd-palette-item');
      for (var i = 0; i < items.length; i++) {
        var on = i === _activeIdx;
        items[i].classList.toggle('is-active', on);
        if (on) items[i].scrollIntoView({ block: 'nearest' });
      }
    }

    function executeIndex(idx) {
      var cmd = _filtered[idx];
      if (!cmd) return;
      closePalette();
      if (typeof cmd.run === 'function') cmd.run();
    }

    function openPalette() {
      closeShortcuts();
      var modal = document.getElementById('modal-command-palette');
      var inp = document.getElementById('cmd-palette-input');
      if (!modal || !inp) return;
      inp.value = '';
      renderList('');
      modal.classList.add('is-open');
      inp.focus();
    }

    function closePalette() {
      var modal = document.getElementById('modal-command-palette');
      if (modal) modal.classList.remove('is-open');
    }

    function togglePalette() {
      var modal = document.getElementById('modal-command-palette');
      if (!modal) return;
      if (modal.classList.contains('is-open')) closePalette();
      else openPalette();
    }

    function openShortcuts() {
      closePalette();
      var scModal = document.getElementById('modal-shortcuts');
      if (scModal) scModal.classList.add('is-open');
    }

    function closeShortcuts() {
      var scModal = document.getElementById('modal-shortcuts');
      if (scModal) scModal.classList.remove('is-open');
    }

    return {
      init: init,
      openPalette: openPalette,
      closePalette: closePalette,
      togglePalette: togglePalette,
      openShortcuts: openShortcuts,
      closeShortcuts: closeShortcuts
    };
  })();
})(window);
