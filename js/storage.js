(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  var PREFS_KEY = 'mmfformat_prefs_v1';
  var HISTORY_KEY = 'mmfformat_history_v1';
  var MAX_HISTORY_ITEMS = 40;
  var MAX_ENTRY_CHARS = 120000;

  var defaultPrefs = {
    theme: 'dark',
    syntaxTheme: 'default',
    indent: '  ',
    autoBase64: false,
    sortKeys: false,
    leftWidth: 340,
    rightWidth: 380,
    leftCollapsed: false,
    rightCollapsed: false,
    wordWrap: true,
    fontSize: 13
  };

  function safeGetItem(key) {
    try {
      return global.localStorage ? global.localStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function safeSetItem(key, val) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(key, val);
        return true;
      }
    } catch (e) {
      return false;
    }
    return false;
  }

  function safeRemoveItem(key) {
    try {
      if (global.localStorage) {
        global.localStorage.removeItem(key);
      }
    } catch (e) {
      // ignore
    }
  }

  function orderHistoryList(list) {
    var pinned = [];
    var regular = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].pinned) pinned.push(list[i]);
      else regular.push(list[i]);
    }
    var combined = pinned.concat(regular);
    if (combined.length > MAX_HISTORY_ITEMS) {
      combined = combined.slice(0, MAX_HISTORY_ITEMS);
    }
    return combined;
  }

  MMF.storage = {
    loadPrefs: function () {
      var raw = safeGetItem(PREFS_KEY);
      if (!raw) return Object.assign({}, defaultPrefs);
      try {
        return Object.assign({}, defaultPrefs, JSON.parse(raw));
      } catch (e) {
        return Object.assign({}, defaultPrefs);
      }
    },

    savePrefs: function (prefs) {
      safeSetItem(PREFS_KEY, JSON.stringify(prefs));
    },

    getHistory: function () {
      var raw = safeGetItem(HISTORY_KEY);
      if (!raw) return [];
      try {
        var parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    },

    saveHistoryEntry: function (content, detectedFormat) {
      if (!content || !content.trim()) return null;
      if (content.length > MAX_ENTRY_CHARS) {
        content = content.slice(0, MAX_ENTRY_CHARS);
      }
      var list = this.getHistory();
      // Preserve custom title & pin state if an identical entry existed
      var preservedTitle = '';
      var preservedPinned = false;
      for (var tIdx = 0; tIdx < list.length; tIdx++) {
        if (list[tIdx].content === content) {
          if (list[tIdx].title) preservedTitle = list[tIdx].title;
          if (list[tIdx].pinned) preservedPinned = true;
          break;
        }
      }
      // Remove older identical entry if present
      list = list.filter(function (item) {
        return item.content !== content;
      });

      var linesArr = content.split(/\r?\n/);
      var firstNonEmpty =
        linesArr.find(function (l) {
          return l.trim().length > 0;
        }) || 'Sin título';

      var entry = {
        id: 'h_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        timestamp: new Date().toISOString(),
        title: preservedTitle,
        pinned: preservedPinned,
        format: detectedFormat || 'Mixto',
        bytes: content.length,
        lines: linesArr.length,
        preview: MMF.truncate(firstNonEmpty.trim(), 90),
        content: content
      };

      list.unshift(entry);
      list = orderHistoryList(list);
      safeSetItem(HISTORY_KEY, JSON.stringify(list));
      return entry;
    },

    renameHistoryEntry: function (id, newTitle) {
      var list = this.getHistory();
      var updated = null;
      var trimmed = String(newTitle || '').trim().slice(0, 80);
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) {
          list[i].title = trimmed;
          updated = list[i];
          break;
        }
      }
      if (updated) {
        safeSetItem(HISTORY_KEY, JSON.stringify(list));
      }
      return updated;
    },

    togglePinHistoryEntry: function (id) {
      var list = this.getHistory();
      var updated = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) {
          list[i].pinned = !list[i].pinned;
          updated = list[i];
          break;
        }
      }
      if (updated) {
        list = orderHistoryList(list);
        safeSetItem(HISTORY_KEY, JSON.stringify(list));
      }
      return updated;
    },

    deleteHistoryEntry: function (id) {
      var list = this.getHistory().filter(function (item) {
        return item.id !== id;
      });
      safeSetItem(HISTORY_KEY, JSON.stringify(list));
      return list;
    },

    clearHistory: function (keepPinned) {
      if (keepPinned === true) {
        var kept = this.getHistory().filter(function (item) {
          return !!item.pinned;
        });
        safeSetItem(HISTORY_KEY, JSON.stringify(kept));
        return kept;
      }
      safeRemoveItem(HISTORY_KEY);
      return [];
    }
  };
})(window);
