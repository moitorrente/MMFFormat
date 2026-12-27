(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  var PREFS_KEY = 'mmfformat_prefs_v1';
  var HISTORY_KEY = 'mmfformat_history_v1';
  var TABS_KEY = 'mmfformat_tabs_v1';
  var SCRATCHPAD_KEY = 'mmfformat_scratchpad_v1';
  var RECIPES_KEY = 'mmfformat_sp_recipes_v1';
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
    csvDefaultHeader: 'auto',
    csvDefaultDelimiter: 'auto',
    initialFoldDepth: 'all',
    highlightSelectionOccurrences: true,
    dblClickCopyValue: true,
    bizAlertsEnabled: true,
    bizAlertCustomRules: '',
    scratchpadDefaultLang: 'auto',
    scratchpadDefaultWrap: false,
    scratchpadDefaultWide: false,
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

  function saveHistoryWithTrim(list) {
    var working = list.slice();
    if (safeSetItem(HISTORY_KEY, JSON.stringify(working))) {
      return { ok: true, trimmed: false, quotaExceeded: false };
    }
    // Progressive trimming of oldest unpinned entries on QuotaExceededError
    var trimmed = false;
    while (working.length > 0) {
      var dropIdx = -1;
      for (var i = working.length - 1; i >= 0; i--) {
        if (!working[i].pinned) {
          dropIdx = i;
          break;
        }
      }
      if (dropIdx === -1) break;
      working.splice(dropIdx, 1);
      trimmed = true;
      if (safeSetItem(HISTORY_KEY, JSON.stringify(working))) {
        return { ok: true, trimmed: true, quotaExceeded: false };
      }
    }
    return { ok: false, trimmed: trimmed, quotaExceeded: true };
  }

  function normalizePrefsValues(p) {
    p.maxHistoryItems = clampMaxHistory(p.maxHistoryItems);
    p.uiScale = clampUiScale(p.uiScale);
    if (p.initialFoldDepth !== 'all' && p.initialFoldDepth !== '2' && p.initialFoldDepth !== '3') p.initialFoldDepth = 'all';
    if (p.csvDefaultHeader !== 'auto' && p.csvDefaultHeader !== 'yes' && p.csvDefaultHeader !== 'no') p.csvDefaultHeader = 'auto';
    if (p.csvDefaultDelimiter !== 'auto' && p.csvDefaultDelimiter !== ';' && p.csvDefaultDelimiter !== ',' && p.csvDefaultDelimiter !== '\t' && p.csvDefaultDelimiter !== '|') p.csvDefaultDelimiter = 'auto';
    p.highlightSelectionOccurrences = p.highlightSelectionOccurrences !== false;
    p.dblClickCopyValue = p.dblClickCopyValue !== false;
    p.bizAlertsEnabled = p.bizAlertsEnabled !== false;
    p.bizAlertCustomRules = typeof p.bizAlertCustomRules === 'string' ? p.bizAlertCustomRules : '';
    var validSpLang = { auto: 1, plain: 1, xml: 1, json: 1, sql: 1, csv: 1 };
    if (!validSpLang[p.scratchpadDefaultLang]) p.scratchpadDefaultLang = 'auto';
    p.scratchpadDefaultWrap = !!p.scratchpadDefaultWrap;
    p.scratchpadDefaultWide = !!p.scratchpadDefaultWide;
    return p;
  }

  MMF.storage = {
    KEYS: {
      prefs: PREFS_KEY,
      history: HISTORY_KEY,
      tabs: TABS_KEY,
      scratchpad: SCRATCHPAD_KEY,
      recipes: RECIPES_KEY
    },

    getUsageBreakdown: function () {
      var keys = {
        prefs: PREFS_KEY,
        history: HISTORY_KEY,
        tabs: TABS_KEY,
        scratchpad: SCRATCHPAD_KEY,
        recipes: RECIPES_KEY
      };
      var out = { prefs: 0, history: 0, tabs: 0, scratchpad: 0, recipes: 0, total: 0 };
      try {
        if (!global.localStorage) return out;
        for (var prop in keys) {
          if (!Object.prototype.hasOwnProperty.call(keys, prop)) continue;
          var k = keys[prop];
          var v = global.localStorage.getItem(k);
          if (v !== null && v !== undefined) {
            out[prop] = (k.length + v.length) * 2;
          }
        }
        out.total = this.getUsageBytes();
      } catch (e) {
        return out;
      }
      return out;
    },

    getUsageBytes: function () {
      var total = 0;
      try {
        if (!global.localStorage) return 0;
        for (var i = 0; i < global.localStorage.length; i++) {
          var k = global.localStorage.key(i);
          if (!k || k.indexOf('mmfformat_') !== 0) continue;
          var v = global.localStorage.getItem(k) || '';
          total += (k.length + v.length) * 2;
        }
      } catch (e) {
        return total;
      }
      return total;
    },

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
        return normalizePrefsValues(merged);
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

    exportConfigBundle: function (opts) {
      var includeSession = !!(opts && opts.includeSession);
      var bundle = {
        app: 'MMFFormat',
        version: MMF.VERSION || '1.0.0',
        exportedAt: new Date().toISOString(),
        prefs: this.loadPrefs()
      };
      if (MMF.scratchpadRecipes && MMF.scratchpadRecipes.loadSavedRecipes) {
        var savedRcp = MMF.scratchpadRecipes.loadSavedRecipes();
        if (savedRcp && savedRcp.length > 0) {
          bundle.recipes = savedRcp.map(function (r) {
            return { id: r.id, name: r.name, steps: r.steps };
          });
        }
      }
      if (includeSession) {
        bundle.bundleType = 'session';
        bundle.tabs = this.loadTabs();
        try {
          var rawSp = safeGetItem(SCRATCHPAD_KEY);
          bundle.scratchpad = rawSp ? JSON.parse(rawSp) : null;
        } catch (e) {
          bundle.scratchpad = null;
        }
      }
      return JSON.stringify(bundle, null, 2);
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
      normalizePrefsValues(clean);
      this.savePrefs(clean);

      var restoredTabs = false;
      var restoredScratchpad = false;
      var restoredRecipes = false;
      if (Array.isArray(parsed.recipes) && MMF.scratchpadRecipes && MMF.scratchpadRecipes.sanitizeRecipesList && MMF.scratchpadRecipes.saveUserRecipes) {
        var cleanRecipes = MMF.scratchpadRecipes.sanitizeRecipesList(parsed.recipes);
        if (cleanRecipes.length > 0) {
          restoredRecipes = MMF.scratchpadRecipes.saveUserRecipes(cleanRecipes);
        }
      }
      if (parsed.tabs && typeof parsed.tabs === 'object' && Array.isArray(parsed.tabs.tabs) && parsed.tabs.tabs.length > 0) {
        this.saveTabs(parsed.tabs);
        restoredTabs = true;
      }
      if (parsed.scratchpad && typeof parsed.scratchpad === 'object' && !Array.isArray(parsed.scratchpad) && Array.isArray(parsed.scratchpad.notes)) {
        var MAX_SP_NOTES = 6;
        var MAX_SP_CHARS = 250000;
        var validLangs = { auto: 1, plain: 1, json: 1, xml: 1, sql: 1, csv: 1, http: 1, kv: 1 };
        var cleanNotes = [];
        for (var si = 0; si < parsed.scratchpad.notes.length && cleanNotes.length < MAX_SP_NOTES; si++) {
          var sn = parsed.scratchpad.notes[si];
          if (!sn || typeof sn !== 'object' || Array.isArray(sn)) continue;
          if (typeof sn.id !== 'string' || !sn.id.trim()) continue;
          var snLang = (typeof sn.lang === 'string' && Object.prototype.hasOwnProperty.call(validLangs, sn.lang)) ? sn.lang : 'auto';
          cleanNotes.push({
            id: sn.id.trim().slice(0, 64),
            title: (typeof sn.title === 'string' && sn.title.trim()) ? sn.title.trim().slice(0, 64) : ('Nota ' + (cleanNotes.length + 1)),
            content: typeof sn.content === 'string' ? sn.content.slice(0, MAX_SP_CHARS) : '',
            lang: snLang
          });
        }
        if (cleanNotes.length > 0) {
          var activeSpId = cleanNotes[0].id;
          if (typeof parsed.scratchpad.activeId === 'string') {
            var wantId = parsed.scratchpad.activeId.trim();
            if (cleanNotes.some(function (x) { return x.id === wantId; })) activeSpId = wantId;
          }
          var cleanSp = {
            notes: cleanNotes,
            activeId: activeSpId,
            wrap: !!parsed.scratchpad.wrap
          };
          if (safeSetItem(SCRATCHPAD_KEY, JSON.stringify(cleanSp))) {
            restoredScratchpad = true;
          }
        }
      }
      return { ok: true, prefs: clean, restoredTabs: restoredTabs, restoredScratchpad: restoredScratchpad, restoredRecipes: restoredRecipes };
    },

    trimHistoryToLimit: function (maxItems) {
      var list = this.getHistory();
      var prevLen = list.length;
      var next = orderHistoryList(list, maxItems);
      var trimmed = next.length < prevLen;
      if (trimmed) {
        saveHistoryWithTrim(next);
      }
      return { trimmed: trimmed, count: prevLen - next.length, remaining: next.length };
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

    saveHistoryEntry: function (content, detectedFormat, titleHint, meta) {
      if (!content || !content.trim()) return null;
      var origLength = content.length;
      var origBytes = MMF.utf8ByteLength ? MMF.utf8ByteLength(content) : origLength;
      var isTruncated = origLength > MAX_ENTRY_CHARS;
      // Fast FNV-1a 32-bit hash over full content BEFORE truncation so two >120 KB traces
      // sharing the same prefix are not treated as duplicates.
      var h = 2166136261;
      for (var hi = 0; hi < origLength; hi++) {
        h ^= content.charCodeAt(hi);
        h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
      }
      var fullHash = (h >>> 0).toString(36);
      if (isTruncated) {
        content = content.slice(0, MAX_ENTRY_CHARS);
      }
      var list = this.getHistory();
      function isSameEntry(item) {
        if (!item) return false;
        if (item.fullHash) {
          return item.fullHash === fullHash && item.origLength === origLength;
        }
        return !isTruncated && item.content === content;
      }
      // Preserve custom title, envTag & pin state if an identical entry existed
      var preservedTitle = '';
      var preservedPinned = false;
      var preservedTag = '';
      var preservedErr = false;
      for (var tIdx = 0; tIdx < list.length; tIdx++) {
        if (isSameEntry(list[tIdx])) {
          if (list[tIdx].title) preservedTitle = list[tIdx].title;
          if (list[tIdx].pinned) preservedPinned = true;
          if (list[tIdx].envTag) preservedTag = list[tIdx].envTag;
          if (list[tIdx].hasBizError) preservedErr = true;
          break;
        }
      }
      // Remove older identical entry if present
      list = list.filter(function (item) {
        return !isSameEntry(item);
      });

      var linesArr = content.split(/\r?\n/);
      var firstNonEmpty =
        linesArr.find(function (l) {
          return l.trim().length > 0;
        }) || 'Sin título';
      var cleanHint = String(titleHint || '').trim().slice(0, 80);
      var m = meta || {};
      var hasBizErr = m.hasBizError !== undefined ? !!m.hasBizError : preservedErr;
      var envTag = m.envTag !== undefined ? String(m.envTag || '').toUpperCase().slice(0, 8) : preservedTag;

      var entry = {
        id: 'h_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        timestamp: new Date().toISOString(),
        title: cleanHint || preservedTitle,
        pinned: preservedPinned,
        envTag: envTag,
        hasBizError: hasBizErr,
        format: detectedFormat || 'Mixto',
        bytes: origBytes,
        origLength: origLength,
        fullHash: fullHash,
        truncated: isTruncated,
        lines: linesArr.length,
        preview: MMF.truncate(firstNonEmpty.trim(), 90),
        content: content
      };

      var curPrefs = this.loadPrefs();
      list.unshift(entry);
      list = orderHistoryList(list, curPrefs.maxHistoryItems);
      var saveRes = saveHistoryWithTrim(list);
      if (!saveRes.ok) {
        return { ok: false, quotaExceeded: true, id: entry.id };
      }
      if (saveRes.trimmed) {
        entry.quotaTrimmed = true;
      }
      return entry;
    },

    setHistoryEntryTag: function (id, tag) {
      var list = this.getHistory();
      var updated = null;
      var norm = String(tag || '').trim().toUpperCase();
      if (norm !== 'PRO' && norm !== 'PRE' && norm !== 'DEV') norm = '';
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) {
          list[i].envTag = norm;
          updated = list[i];
          break;
        }
      }
      if (updated) {
        safeSetItem(HISTORY_KEY, JSON.stringify(list));
      }
      return updated;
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
            locked: !!t.locked,
            truncated: !!t.truncated,
            originalLength: t.originalLength ? Number(t.originalLength) : 0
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
      if (!state || !Array.isArray(state.tabs) || state.tabs.length === 0) {
        return { ok: false, truncated: false, truncatedCount: 0, quotaExceeded: false };
      }
      var compact = [];
      var truncatedCount = 0;
      var activeId = String(state.activeId || state.tabs[0].id);
      for (var i = 0; i < state.tabs.length && compact.length < MAX_TABS; i++) {
        var t = state.tabs[i];
        var rawContent = typeof t.content === 'string' ? t.content : '';
        var wasTruncated = !!t.truncated;
        var origLen = t.originalLength ? Number(t.originalLength) : 0;
        if (rawContent.length > MAX_ENTRY_CHARS) {
          truncatedCount += 1;
          wasTruncated = true;
          origLen = rawContent.length;
          rawContent = rawContent.slice(0, MAX_ENTRY_CHARS);
        }
        compact.push({
          id: String(t.id),
          title: String(t.title || ('Traza ' + (compact.length + 1))).slice(0, 40),
          content: rawContent,
          viewFilter: String(t.viewFilter || 'all'),
          locked: !!t.locked,
          truncated: wasTruncated,
          originalLength: wasTruncated ? origLen : 0
        });
      }
      var serialized = JSON.stringify({ tabs: compact, activeId: activeId });
      if (safeSetItem(TABS_KEY, serialized)) {
        return { ok: true, truncated: truncatedCount > 0, truncatedCount: truncatedCount, quotaExceeded: false };
      }
      // Fallback 1: drop content from inactive tabs keeping their metadata
      var fallbackTabs = compact.map(function (ct) {
        return {
          id: ct.id,
          title: ct.title,
          content: ct.id === activeId ? ct.content : '',
          viewFilter: ct.viewFilter,
          locked: ct.locked
        };
      });
      if (safeSetItem(TABS_KEY, JSON.stringify({ tabs: fallbackTabs, activeId: activeId }))) {
        return { ok: true, truncated: true, truncatedCount: Math.max(1, truncatedCount), quotaExceeded: true };
      }
      // Fallback 2: keep only tab metadata
      var metaOnly = compact.map(function (ct) {
        return { id: ct.id, title: ct.title, content: '', viewFilter: ct.viewFilter, locked: ct.locked };
      });
      safeSetItem(TABS_KEY, JSON.stringify({ tabs: metaOnly, activeId: activeId }));
      return { ok: false, truncated: truncatedCount > 0, truncatedCount: truncatedCount, quotaExceeded: true };
    }
  };
})(window);
