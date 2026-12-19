(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  var PREFS_KEY = 'mmfformat_prefs_v1';
  var HISTORY_KEY = 'mmfformat_history_v1';
  var TABS_KEY = 'mmfformat_tabs_v1';
  var MAX_HISTORY_ITEMS = 40;
  var MAX_ENTRY_CHARS = 120000;
  var MAX_TABS = 8;

  var defaultPrefs = {
    theme: 'dark',
    accentColor: 'blue',
    syntaxTheme: 'default',
    codeFont: 'system',
    fontSize: 13,
    uiScale: 100,
    lineHeight: 'normal',
    uiDensity: 'normal',
    showLineNumbers: true,
    showScopeGuides: true,
    highlightActiveLine: true,
    reducedMotion: false,
    showScratchpadButton: false,
    indent: '  ',
    leftWidth: 340,
    rightWidth: 380,
    leftCollapsed: false,
    rightCollapsed: false,
    hideXmlAttrs: false,
    wordWrap: true,
    inputWrap: false,
    autoCollapseOnPaste: false,
    pasteInNewTab: false,
    detectSuspiciousChars: true,
    restoreTabsOnLoad: true,
    csvDefaultView: 'text',
    csvDefaultAlign: true,
    sqlShowValuesDefault: false,
    diffDefaultView: 'lines',
    diffSmartMatch: true,
    diffIgnoreTimestamps: false,
    diffIgnoreUuids: false,
    diffIgnoreXmlAttrs: false,
    diffIgnoreXmlNs: false,
    diffIgnoreFields: '',
    diffIgnoreRegex: '',
    autoSaveHistory: true,
    maxHistoryItems: 40,
    largeTraceThreshold: '1mb',
    anonymizeCustomFields: '',
    watchedFields: []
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

  function clampMaxHistory(val) {
    var n = parseInt(val, 10);
    if (isNaN(n)) return MAX_HISTORY_ITEMS;
    return Math.max(10, Math.min(100, n));
  }

  function clampUiScale(val) {
    var n = parseInt(val, 10);
    if (isNaN(n)) return 100;
    return Math.max(80, Math.min(130, n));
  }

  function orderHistoryList(list, maxItems) {
    var limit = clampMaxHistory(maxItems);
    var pinned = [];
    var regular = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].pinned) pinned.push(list[i]);
      else regular.push(list[i]);
    }
    var combined = pinned.concat(regular);
    if (combined.length > limit) {
      combined = combined.slice(0, limit);
    }
    return combined;
  }

  MMF.storage = {
    getDefaultPrefs: function () {
      var copy = Object.assign({}, defaultPrefs);
      copy.watchedFields = [];
      return copy;
    },

    loadPrefs: function () {
      var raw = safeGetItem(PREFS_KEY);
      if (!raw) return this.getDefaultPrefs();
      try {
        var merged = Object.assign({}, defaultPrefs, JSON.parse(raw));
        merged.watchedFields = Array.isArray(merged.watchedFields) ? merged.watchedFields.slice() : [];
        merged.maxHistoryItems = clampMaxHistory(merged.maxHistoryItems);
        merged.uiScale = clampUiScale(merged.uiScale);
        return merged;
      } catch (e) {
        return this.getDefaultPrefs();
      }
    },

    savePrefs: function (prefs) {
      safeSetItem(PREFS_KEY, JSON.stringify(prefs));
    },

    resetPrefs: function () {
      var clean = this.getDefaultPrefs();
      this.savePrefs(clean);
      return clean;
    },

    exportConfigBundle: function () {
      return JSON.stringify({
        app: 'MMFFormat',
        version: MMF.VERSION || '1.0.0',
        exportedAt: new Date().toISOString(),
        prefs: this.loadPrefs()
      }, null, 2);
    },

    importConfigBundle: function (jsonStr) {
      if (typeof jsonStr !== 'string' || !jsonStr.trim()) {
        return { ok: false, error: 'El archivo está vacío' };
      }
      var parsed;
      try {
        parsed = JSON.parse(jsonStr);
      } catch (e) {
        return { ok: false, error: 'JSON inválido: ' + (e && e.message ? e.message : 'error de sintaxis') };
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'Formato de configuración no válido' };
      }
      var src = parsed.prefs && typeof parsed.prefs === 'object' && !Array.isArray(parsed.prefs)
        ? parsed.prefs
        : parsed;
      var knownKeys = Object.keys(defaultPrefs);
      var clean = this.getDefaultPrefs();
      var matchedCount = 0;
      for (var i = 0; i < knownKeys.length; i++) {
        var k = knownKeys[i];
        if (Object.prototype.hasOwnProperty.call(src, k)) {
          clean[k] = k === 'watchedFields'
            ? (Array.isArray(src[k]) ? src[k].slice() : [])
            : src[k];
          matchedCount += 1;
        }
      }
      if (matchedCount === 0) {
        return { ok: false, error: 'No se encontraron preferencias válidas de MMFFormat' };
      }
      clean.maxHistoryItems = clampMaxHistory(clean.maxHistoryItems);
      clean.uiScale = clampUiScale(clean.uiScale);
      this.savePrefs(clean);
      return { ok: true, prefs: clean };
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

    saveHistoryEntry: function (content, detectedFormat, titleHint) {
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
      var cleanHint = String(titleHint || '').trim().slice(0, 80);

      var entry = {
        id: 'h_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        timestamp: new Date().toISOString(),
        title: cleanHint || preservedTitle,
        pinned: preservedPinned,
        format: detectedFormat || 'Mixto',
        bytes: content.length,
        lines: linesArr.length,
        preview: MMF.truncate(firstNonEmpty.trim(), 90),
        content: content
      };

      var curPrefs = this.loadPrefs();
      list.unshift(entry);
      list = orderHistoryList(list, curPrefs.maxHistoryItems);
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
        list = orderHistoryList(list, this.loadPrefs().maxHistoryItems);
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
    },

    getWatchedFields: function () {
      var prefs = this.loadPrefs();
      return Array.isArray(prefs.watchedFields) ? prefs.watchedFields.slice() : [];
    },

    toggleWatchedField: function (key) {
      var norm = String(key || '').trim().toLowerCase();
      var prefs = this.loadPrefs();
      var list = Array.isArray(prefs.watchedFields) ? prefs.watchedFields.slice() : [];
      if (!norm) return { watched: false, list: list };
      var idx = list.indexOf(norm);
      var watched = false;
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        list.push(norm);
        watched = true;
      }
      prefs.watchedFields = list;
      this.savePrefs(prefs);
      return { watched: watched, list: list };
    },

    clearWatchedFields: function () {
      var prefs = this.loadPrefs();
      prefs.watchedFields = [];
      this.savePrefs(prefs);
      return [];
    },

    loadTabs: function () {
      var raw = safeGetItem(TABS_KEY);
      if (!raw) return null;
      try {
        var parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.tabs) || parsed.tabs.length === 0) return null;
        var cleanTabs = [];
        for (var i = 0; i < parsed.tabs.length && cleanTabs.length < MAX_TABS; i++) {
          var t = parsed.tabs[i];
          if (!t || !t.id) continue;
          cleanTabs.push({
            id: String(t.id),
            title: String(t.title || ('Traza ' + (cleanTabs.length + 1))).slice(0, 40),
            content: typeof t.content === 'string' ? t.content.slice(0, MAX_ENTRY_CHARS) : '',
            viewFilter: String(t.viewFilter || 'all'),
            locked: !!t.locked
          });
        }
        if (cleanTabs.length === 0) return null;
        return {
          tabs: cleanTabs,
          activeId: String(parsed.activeId || cleanTabs[0].id)
        };
      } catch (e) {
        return null;
      }
    },

    saveTabs: function (state) {
      if (!state || !Array.isArray(state.tabs) || state.tabs.length === 0) return;
      var compact = [];
      for (var i = 0; i < state.tabs.length && compact.length < MAX_TABS; i++) {
        var t = state.tabs[i];
        compact.push({
          id: String(t.id),
          title: String(t.title || ('Traza ' + (compact.length + 1))).slice(0, 40),
          content: typeof t.content === 'string' ? t.content.slice(0, MAX_ENTRY_CHARS) : '',
          viewFilter: String(t.viewFilter || 'all'),
          locked: !!t.locked
        });
      }
      safeSetItem(
        TABS_KEY,
        JSON.stringify({
          tabs: compact,
          activeId: String(state.activeId || compact[0].id)
        })
      );
    }
  };
})(window);
