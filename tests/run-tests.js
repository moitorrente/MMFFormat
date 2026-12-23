'use strict';

var fs = require('fs');
var os = require('os');
var path = require('path');
var vm = require('vm');
var http = require('http');
var childProcess = require('child_process');

var REPO_ROOT = path.resolve(__dirname, '..');
var RUNNER_HTML_PATH = path.join(REPO_ROOT, 'tests', 'test-runner.html');

var MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function parseArgs(argv) {
  var opts = {
    browser: false,
    verbose: false,
    filter: ''
  };
  for (var i = 0; i < argv.length; i++) {
    var arg = argv[i];
    if (arg === '--browser') {
      opts.browser = true;
    } else if (arg === '--verbose' || arg === '-v') {
      opts.verbose = true;
    } else if (arg === '--filter') {
      if (i + 1 < argv.length) {
        opts.filter = String(argv[++i] || '').trim();
      } else {
        throw new Error('Falta el texto después de --filter.');
      }
    } else if (arg.indexOf('--filter=') === 0) {
      opts.filter = String(arg.slice('--filter='.length) || '').trim();
    } else if (arg === '--help' || arg === '-h') {
      console.log('Uso: node tests/run-tests.js [--browser] [--verbose|-v] [--filter <texto>]');
      process.exit(0);
    } else {
      throw new Error('Opción no reconocida: ' + arg);
    }
  }
  return opts;
}

function makeDomSkipError() {
  var e = new Error('__MMF_DOM_REQUIRED__');
  e.isDomSkip = true;
  return e;
}

function createMemoryStorage() {
  var data = Object.create(null);
  return {
    get length() {
      return Object.keys(data).length;
    },
    key: function (index) {
      var keys = Object.keys(data);
      return index >= 0 && index < keys.length ? keys[index] : null;
    },
    getItem: function (key) {
      var k = String(key);
      return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
    },
    setItem: function (key, value) {
      data[String(key)] = String(value);
    },
    removeItem: function (key) {
      delete data[String(key)];
    },
    clear: function () {
      data = Object.create(null);
    }
  };
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, '&');
}

function matchesFilter(name, filter) {
  if (!filter) return true;
  return String(name || '').toLowerCase().indexOf(filter.toLowerCase()) !== -1;
}

function extractRunnerScripts(html) {
  var external = [];
  var inline = [];
  var re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var attrs = m[1] || '';
    var body = m[2] || '';
    var srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (srcMatch) {
      external.push(srcMatch[1]);
    } else if (body.trim()) {
      inline.push(body);
    }
  }
  return { external: external, inline: inline };
}

function runFastMode(opts) {
  var t0 = Date.now();
  var html = fs.readFileSync(RUNNER_HTML_PATH, 'utf8');
  var scripts = extractRunnerScripts(html);

  if (scripts.inline.length === 0) {
    throw new Error('No se encontró el script inline de pruebas en tests/test-runner.html.');
  }

  var dummyEls = {
    'test-summary': { textContent: '', innerHTML: '', className: '' },
    'test-results': { textContent: '', innerHTML: '', className: '' }
  };

  var mockDocument = {
    getElementById: function (id) {
      return dummyEls[id] || null;
    },
    createElement: function () {
      throw makeDomSkipError();
    },
    createElementNS: function () {
      throw makeDomSkipError();
    },
    createRange: function () {
      throw makeDomSkipError();
    },
    createTreeWalker: function () {
      throw makeDomSkipError();
    },
    createDocumentFragment: function () {
      throw makeDomSkipError();
    },
    querySelector: function () {
      throw makeDomSkipError();
    },
    querySelectorAll: function () {
      throw makeDomSkipError();
    },
    addEventListener: function () {}
  };

  var sandbox = {
    console: console,
    performance: typeof performance !== 'undefined' ? performance : { now: function () { return Date.now(); } },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    navigator: { userAgent: 'NodeVM', clipboard: null },
    location: { protocol: 'file:', href: 'file:///' + RUNNER_HTML_PATH.replace(/\\/g, '/') },
    document: mockDocument,
    TextEncoder: typeof TextEncoder !== 'undefined' ? TextEncoder : undefined,
    TextDecoder: typeof TextDecoder !== 'undefined' ? TextDecoder : undefined,
    URL: typeof URL !== 'undefined' ? URL : undefined,
    Blob: typeof Blob !== 'undefined' ? Blob : undefined,
    atob: function (b64) {
      return Buffer.from(String(b64), 'base64').toString('binary');
    },
    btoa: function (bin) {
      return Buffer.from(String(bin), 'binary').toString('base64');
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  var ctx = vm.createContext(sandbox);

  for (var i = 0; i < scripts.external.length; i++) {
    var relSrc = scripts.external[i];
    var absSrc = path.resolve(path.dirname(RUNNER_HTML_PATH), relSrc);
    if (!fs.existsSync(absSrc)) {
      throw new Error('Script referenciado no encontrado: ' + relSrc + ' (' + absSrc + ')');
    }
    var srcCode = fs.readFileSync(absSrc, 'utf8');
    vm.runInContext(srcCode, ctx, { filename: absSrc });
  }

  for (var j = 0; j < scripts.inline.length; j++) {
    vm.runInContext(scripts.inline[j], ctx, { filename: RUNNER_HTML_PATH });
  }

  var rawResults = sandbox.__MMF_TEST_RESULTS__;
  if (!Array.isArray(rawResults)) {
    throw new Error('No se expuso window.__MMF_TEST_RESULTS__ tras ejecutar tests/test-runner.html.');
  }

  var filtered = rawResults.filter(function (r) {
    return matchesFilter(r.name, opts.filter);
  });

  if (opts.filter && filtered.length === 0) {
    console.error('[MMFFormat CLI · modo rápido] Ninguna prueba coincide con el filtro: "' + opts.filter + '"');
    process.exit(1);
  }

  var passed = [];
  var skipped = [];
  var failed = [];

  for (var k = 0; k < filtered.length; k++) {
    var r = filtered[k];
    if (r.ok) {
      passed.push(r);
      if (opts.verbose) {
        console.log('✓ ' + r.name);
      }
    } else if (r.error && String(r.error).indexOf('__MMF_DOM_REQUIRED__') !== -1) {
      skipped.push(r);
      if (opts.verbose) {
        console.log('○ ' + r.name + ' (DOM)');
      }
    } else {
      failed.push(r);
    }
  }

  var elapsed = Date.now() - t0;
  var filterNote = opts.filter ? ' · filtro="' + opts.filter + '"' : '';
  console.log(
    '[MMFFormat CLI · modo rápido' + filterNote + '] ' +
    passed.length + ' pasadas · ' +
    skipped.length + ' omitidas (DOM) · ' +
    failed.length + ' fallidas (' + elapsed + ' ms)'
  );

  if (skipped.length > 0 && failed.length === 0) {
    console.log('Consejo: ejecuta `node tests/run-tests.js --browser` para validar el 100% con DOM real.');
  }

  if (failed.length > 0) {
    for (var f = 0; f < failed.length; f++) {
      console.error('✗ ' + failed[f].name + ' — ' + (failed[f].error || 'Error desconocido'));
    }
    process.exit(1);
  }
}

function findBrowserExecutable() {
  var candidates = [];
  if (process.env.MMF_BROWSER) {
    candidates.push(process.env.MMF_BROWSER);
  }
  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
    );
    var pathNames = ['msedge', 'chrome'];
    for (var p = 0; p < pathNames.length; p++) {
      try {
        var found = childProcess.execFileSync('where', [pathNames[p]], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        var lines = String(found || '').split(/\r?\n/);
        for (var l = 0; l < lines.length; l++) {
          var line = lines[l].trim();
          if (line) candidates.push(line);
        }
      } catch (e) { /* ignore */ }
    }
  } else {
    var unixNames = ['microsoft-edge', 'google-chrome', 'chromium', 'chromium-browser'];
    for (var u = 0; u < unixNames.length; u++) {
      try {
        var uFound = childProcess.execFileSync('which', [unixNames[u]], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
        if (uFound) candidates.push(uFound);
      } catch (e) { /* ignore */ }
    }
  }

  for (var i = 0; i < candidates.length; i++) {
    var exe = candidates[i];
    if (exe && fs.existsSync(exe)) {
      return exe;
    }
  }
  return '';
}

function startStaticServer() {
  return new Promise(function (resolve, reject) {
    var server = http.createServer(function (req, res) {
      try {
        var reqUrl = String(req.url || '/').split('?')[0].split('#')[0];
        var decoded = decodeURIComponent(reqUrl);
        if (decoded === '/') decoded = '/tests/test-runner.html';
        var relPath = decoded.replace(/^\/+/, '');
        var filePath = path.resolve(REPO_ROOT, relPath);
        if (filePath.indexOf(REPO_ROOT + path.sep) !== 0 && filePath !== REPO_ROOT) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        var ext = path.extname(filePath).toLowerCase();
        var contentType = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(fs.readFileSync(filePath));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(String(err && err.message ? err.message : err));
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', function () {
      var addr = server.address();
      resolve({ server: server, port: addr.port });
    });
  });
}

function runBrowserProcess(browserExe, args, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var stdoutChunks = [];
    var stderrChunks = [];
    var totalOut = 0;
    var maxBuf = 10 * 1024 * 1024;
    var finished = false;

    var child = childProcess.spawn(browserExe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    var timer = setTimeout(function () {
      if (finished) return;
      finished = true;
      try { child.kill(); } catch (e) { /* ignore */ }
      reject(new Error('Tiempo agotado (' + timeoutMs + ' ms) esperando al navegador headless.'));
    }, timeoutMs);

    child.stdout.on('data', function (chunk) {
      totalOut += chunk.length;
      if (totalOut <= maxBuf) {
        stdoutChunks.push(chunk);
      }
    });
    child.stderr.on('data', function (chunk) {
      if (stderrChunks.length < 64) {
        stderrChunks.push(chunk);
      }
    });
    child.on('error', function (err) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', function (code) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        status: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8')
      });
    });
  });
}

function runBrowserMode(opts) {
  var browserExe = findBrowserExecutable();
  if (!browserExe) {
    console.error('Error: no se encontró Microsoft Edge ni Google Chrome instalado. Define MMF_BROWSER con la ruta del ejecutable.');
    process.exit(1);
  }

  var t0 = Date.now();
  return startStaticServer().then(function (srv) {
    var url = 'http://127.0.0.1:' + srv.port + '/tests/test-runner.html';
    var profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmf-test-profile-'));
    var cleanup = function () {
      try { srv.server.close(); } catch (e) { /* ignore */ }
      try {
        if (fs.rmSync) {
          fs.rmSync(profileDir, { recursive: true, force: true });
        }
      } catch (e) { /* ignore locked temp cleanup */ }
    };

    return runBrowserProcess(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-extensions',
        '--user-data-dir=' + profileDir,
        '--dump-dom',
        url
      ],
      20000
    ).then(
      function (res) {
        cleanup();
        if (res.status !== 0 && !res.stdout) {
          throw new Error('El navegador salió con código ' + res.status + (res.stderr ? ': ' + res.stderr.trim() : ''));
        }
        return String(res.stdout || '');
      },
      function (err) {
        cleanup();
        throw err;
      }
    ).then(function (dump) {

    var sumMatch = /<div\b[^>]*\bid=["']test-summary["'][^>]*>([\s\S]*?)<\/div>/i.exec(dump);
    if (!sumMatch) {
      throw new Error('No se encontró #test-summary en el DOM volcado por el navegador.');
    }
    var summaryText = decodeHtmlEntities(sumMatch[1].replace(/<[^>]+>/g, '')).trim();
    var countMatch = /(\d+)\s*\/\s*(\d+)\s+pruebas superadas\s*\((\d+)\s+fallidas\)/i.exec(summaryText);
    if (!countMatch) {
      throw new Error('No se pudo parsear el resumen de pruebas: "' + summaryText + '"');
    }

    var totalPass = parseInt(countMatch[1], 10);
    var totalAll = parseInt(countMatch[2], 10);
    var totalFail = parseInt(countMatch[3], 10);

    var cleanHtml = dump.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    var items = [];
    var itemRe = /<div\b[^>]*class=["'][^"']*\btest-item\b([^"']*)["'][^>]*>([\s\S]*?)<\/div>/gi;
    var im;
    while ((im = itemRe.exec(cleanHtml)) !== null) {
      var cls = im[1] || '';
      var ok = /\btest-pass\b/.test(cls);
      var text = decodeHtmlEntities(im[2].replace(/<[^>]+>/g, '')).trim();
      items.push({ ok: ok, text: text });
    }

    var elapsed = Date.now() - t0;

    if (opts.filter) {
      var filtered = items.filter(function (it) {
        return matchesFilter(it.text.replace(/^[✓✗]\s*/, ''), opts.filter);
      });
      if (filtered.length === 0) {
        console.error('[MMFFormat CLI · navegador] Ninguna prueba coincide con el filtro: "' + opts.filter + '"');
        process.exit(1);
      }
      var fPass = 0;
      var fFail = 0;
      for (var fi = 0; fi < filtered.length; fi++) {
        if (filtered[fi].ok) {
          fPass++;
          if (opts.verbose) console.log(filtered[fi].text);
        } else {
          fFail++;
          console.error(filtered[fi].text);
        }
      }
      console.log(
        '[MMFFormat CLI · navegador · filtro="' + opts.filter + '"] ' +
        fPass + ' / ' + filtered.length + ' pruebas superadas (' + fFail + ' fallidas) · ' + elapsed + ' ms'
      );
      process.exit(fFail === 0 && fPass === filtered.length ? 0 : 1);
    }

    if (opts.verbose) {
      for (var vi = 0; vi < items.length; vi++) {
        if (items[vi].ok) console.log(items[vi].text);
      }
    }

    var failedItems = items.filter(function (it) { return !it.ok; });
    console.log('[MMFFormat CLI · navegador] ' + summaryText + ' · ' + elapsed + ' ms');
    if (failedItems.length > 0) {
      for (var j = 0; j < failedItems.length; j++) {
        console.error(failedItems[j].text);
      }
    }

    if (totalAll > 0 && totalFail === 0 && totalPass === totalAll) {
      process.exit(0);
    } else {
      process.exit(1);
    }
    });
  });
}

function main() {
  var opts = parseArgs(process.argv.slice(2));
  if (opts.browser) {
    runBrowserMode(opts).catch(function (err) {
      console.error('Error en modo --browser:', err && err.message ? err.message : err);
      process.exit(1);
    });
  } else {
    runFastMode(opts);
  }
}

try {
  main();
} catch (err) {
  console.error('Error:', err && err.message ? err.message : err);
  process.exit(1);
}
