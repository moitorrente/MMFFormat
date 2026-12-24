(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Deep analysis engine:
   * - Summary counters & format distribution
   * - Automatic entity extraction (Errors, Timestamps, IDs, Network, Tokens/JWT)
   * - Dataset detection (tabular JSON object arrays, XML tables & normalized XML Key/Value dictionaries)
   * - Exporters (CSV, JSON, KEY=VALUE)
   * - Search & Query engine (Text, Key, Value, Regex, JSONPath, XPath)
   */
  MMF.analyzer = {
    analyze: function (traceAst) {
      var emptyFields = { fields: [], fieldByNodeId: {} };
      if (!traceAst || !traceAst.segments || traceAst.segments.length === 0) {
        return {
          summary: {
            detectedFormat: 'Vacío',
            bytes: 0,
            lines: 0,
            nodeCount: 0,
            maxDepth: 0,
            embeddedCount: 0,
            base64Count: 0,
            warningCount: 0
          },
          formatCounts: { xml: 0, json: 0, csv: 0, httpLog: 0 },
          capabilities: { hasXmlAttrs: false, hasCollapsible: false, hasIndentable: false },
          fields: emptyFields.fields,
          fieldByNodeId: emptyFields.fieldByNodeId,
          extracted: {
            errors: [],
            timestamps: [],
            ids: [],
            network: [],
            tokens: []
          },
          datasets: []
        };
      }

      var embeddedCount = 0;
      var embeddedXmlCount = 0;
      var embeddedJsonCount = 0;
      var embeddedCsvCount = 0;
      var base64Count = 0;
      var hasXmlAttrs = false;
      var datasets = [];
      var skipXmlDatasetIds = {};

      var extErrors = [];
      var extTimestamps = [];
      var extIds = [];
      var extNetwork = [];
      var extTokens = [];
      var seenExt = {};

      function addExt(bucket, cat, label, value, nodeId, path, extra) {
        var dedupKey = cat + '|' + label + '|' + value;
        if (seenExt[dedupKey]) return;
        seenExt[dedupKey] = true;
        bucket.push({
          label: label,
          value: value,
          nodeId: nodeId || null,
          path: path || '',
          extra: extra || null
        });
      }

      // Scan all indexed nodes
      var nodes = traceAst.allNodes || [];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];

        if (n.type === 'embedded-block') {
          embeddedCount += 1;
          if (!n.isBase64Decoded) {
            if (n.format === 'xml') embeddedXmlCount += 1;
            else if (n.format === 'json') embeddedJsonCount += 1;
            else if (n.format === 'csv') {
              embeddedCsvCount += 1;
              extractCsvDataset(n, datasets);
            }
          }
          continue;
        }

        if (n.base64Candidate) {
          base64Count += 1;
        }

        if (n.type === 'csv-block') {
          extractCsvDataset(n, datasets);
        } else if (n.type === 'csv-cell' && !n.isHeader && n.value !== '') {
          inspectKeyValueForEntities(n.header, { type: 'json-string', value: n.value }, n.id, n.hybridPath);
          scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'json-array') {
          extractJsonDataset(n, datasets);
        } else if (n.type === 'json-entry') {
          inspectKeyValueForEntities(n.key, n.valueNode, n.id, n.hybridPath);
        } else if (n.type === 'json-string') {
          scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'xml-element') {
          if (/fault|error|exception/i.test(n.tag)) {
            addExt(extErrors, 'err', 'XML <' + n.tag + '>', extractXmlPlainText(n) || '<' + n.tag + '>', n.id, n.hybridPath);
          }
          var xmlKv = extractXmlKeyValuePair(n);
          if (xmlKv) {
            inspectKeyValueForEntities(xmlKv.key, { type: 'json-string', value: xmlKv.value }, n.id, n.hybridPath);
            scanFreeStringEntities(xmlKv.value, n.id, n.hybridPath);
            if (xmlKv.valElId) skipXmlDatasetIds[xmlKv.valElId] = true;
          }
          if (!skipXmlDatasetIds[n.id]) {
            extractXmlDatasets(n, datasets, extErrors, addExt);
          }
        } else if (n.type === 'xml-attr') {
          hasXmlAttrs = true;
          if (n.value !== '') {
            inspectKeyValueForEntities(n.name, { type: 'json-string', value: n.value }, n.id, n.hybridPath);
            scanFreeStringEntities(n.value, n.id, n.hybridPath);
          }
        } else if (n.type === 'xml-text' || n.type === 'xml-cdata') {
          scanFreeStringEntities(n.text, n.id, n.hybridPath);
        } else if (n.type === 'http-block') {
          var statusM = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\s*(.*)$/i.exec(n.startLine || '');
          if (statusM) {
            var code = parseInt(statusM[1], 10);
            if (code >= 400) {
              addExt(extErrors, 'err', 'HTTP ' + code, n.startLine, n.id, n.hybridPath);
            }
          }
          var urlM = /^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+(\S+)/i.exec(n.startLine || '');
          if (urlM) {
            addExt(extNetwork, 'net', 'Endpoint HTTP', urlM[1], n.id, n.hybridPath);
          }
        } else if (n.type === 'http-header') {
          scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'log-line') {
          if (n.timestamp) addExt(extTimestamps, 'ts', 'Log Timestamp', n.timestamp, n.id, n.hybridPath);
          if (n.level && /^(ERROR|FATAL|WARN)/i.test(n.level)) {
            addExt(extErrors, 'err', 'Log ' + n.level.toUpperCase(), MMF.truncate(n.text, 90), n.id, n.hybridPath);
          }
          scanFreeStringEntities(n.text, n.id, n.hybridPath);
        } else if (n.type === 'log-kv' || n.type === 'query-param' || n.type === 'kv-pair') {
          inspectKeyValueForEntities(n.key, { type: 'json-string', value: n.value }, n.id, n.hybridPath);
          if (n.type === 'kv-pair') scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'sql-block') {
          scanFreeStringEntities(n.rawSql, n.id, n.hybridPath);
        } else if (n.type === 'sql-param') {
          scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'stacktrace-block') {
          var primExc = n.exceptionType + (n.message ? ': ' + n.message : '');
          addExt(extErrors, 'err', 'Stack ' + (n.runtime || 'Error'), primExc, n.id, n.hybridPath);
          if (n.rootCause && n.rootCause !== primExc) {
            addExt(extErrors, 'err', 'Causa raíz', n.rootCause, n.id, n.hybridPath);
          }
        }
      }

      // Detect contiguous NDJSON runs (>= 2 adjacent json-object top-level blocks)
      var ndRun = [];
      for (var sj = 0; sj <= traceAst.segments.length; sj++) {
        var sItem = sj < traceAst.segments.length ? traceAst.segments[sj] : null;
        if (sItem && sItem.type === 'json-block' && sItem.ast && sItem.ast.type === 'json-object') {
          ndRun.push(sItem);
        } else {
          if (ndRun.length >= 2) {
            extractNdjsonDataset(ndRun, datasets);
          }
          ndRun = [];
        }
      }

      function inspectKeyValueForEntities(key, valNode, nodeId, path) {
        if (!valNode || valNode.embedded) return;
        var vStr = valNode.type === 'json-string'
          ? valNode.value
          : (valNode.type === 'json-number' && valNode.raw !== undefined
            ? String(valNode.raw)
            : (valNode.value !== undefined ? String(valNode.value) : ''));
        if (!vStr || vStr.trim().charAt(0) === '<') return;

        if (/^(error|err|exception|fault|errorCode|errorMessage|failure|codigoError|mensajeError)$/i.test(key) && vStr !== 'null' && vStr !== 'false' && vStr !== '0') {
          addExt(extErrors, 'err', key, vStr, nodeId, path);
        }
        if (/^(status|httpStatus|statusCode|estado)$/i.test(key)) {
          var num = Number(vStr);
          if (!isNaN(num) && num >= 400) {
            addExt(extErrors, 'err', key + ' ' + num, vStr, nodeId, path);
          } else if (/^(ERROR|FATAL|FAIL(?:ED)?|TIMEOUT|AVISO|WARN(?:ING)?|REJECTED|DENIED)$/i.test(vStr.trim())) {
            addExt(extErrors, 'err', key + ' ' + vStr.trim(), vStr, nodeId, path);
          }
        }
        if (/latency|duration|duracion|elapsed|timeMs|tiempoMs/i.test(key)) {
          addExt(extTimestamps, 'ts', key, vStr + (/ms$/i.test(key) && !/ms$/i.test(vStr) ? ' ms' : ''), nodeId, path);
        }
        if (/^(traceId|requestId|correlationId|orderId|pedidoId|customerId|clienteId|invoiceId|facturaId|batchId|sku|sessionId|userId|reservaId|transaccionId|operacionId|autorizacion)$/i.test(key)) {
          addExt(extIds, 'id', key, vStr, nodeId, path);
        }
      }

      function scanFreeStringEntities(str, nodeId, path) {
        if (!str || typeof str !== 'string' || str.length > 8000) return;

        // ISO Timestamps
        var tsRe = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
        var mTs;
        while ((mTs = tsRe.exec(str)) !== null) {
          addExt(extTimestamps, 'ts', 'Timestamp ISO', mTs[0], nodeId, path);
        }

        // UUIDs
        var uuidRe = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
        var mUuid;
        while ((mUuid = uuidRe.exec(str)) !== null) {
          addExt(extIds, 'id', 'UUID', mUuid[0], nodeId, path);
        }

        // URLs
        var urlRe = /https?:\/\/[^\s"'<>]+/g;
        var mUrl;
        while ((mUrl = urlRe.exec(str)) !== null) {
          addExt(extNetwork, 'net', 'URL', mUrl[0], nodeId, path);
        }

        // IPv4
        var ipRe = /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g;
        var mIp;
        while ((mIp = ipRe.exec(str)) !== null) {
          addExt(extNetwork, 'net', 'IPv4', mIp[0], nodeId, path);
        }

        // Emails
        var mailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
        var mMail;
        while ((mMail = mailRe.exec(str)) !== null) {
          addExt(extNetwork, 'net', 'Email', mMail[0], nodeId, path);
        }

        // JWT
        var jwtRe = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g;
        var mJwt;
        while ((mJwt = jwtRe.exec(str)) !== null) {
          var decodedJwt = MMF.decoders.tryDecodeJwt(mJwt[0]);
          if (decodedJwt) {
            addExt(extTokens, 'tok', 'JWT Token', MMF.truncate(mJwt[0], 42), nodeId, path, decodedJwt);
          }
        }
      }

      var fieldData = this.extractFieldPairs(traceAst);
      var formatCounts = {
        xml: (traceAst.stats.xmlCount || 0) + embeddedXmlCount,
        json: (traceAst.stats.jsonCount || 0) + embeddedJsonCount,
        csv: (traceAst.stats.csvCount || 0) + embeddedCsvCount,
        httpLog:
          (traceAst.stats.httpCount || 0) +
          (traceAst.stats.logCount || 0) +
          (traceAst.stats.kvCount || 0) +
          (traceAst.stats.sqlCount || 0) +
          (traceAst.stats.stackCount || 0)
      };

      var st = traceAst.stats || {};
      var capabilities = {
        hasXmlAttrs: hasXmlAttrs,
        hasCollapsible:
          ((st.xmlCount || 0) +
            (st.jsonCount || 0) +
            (st.httpCount || 0) +
            (st.kvCount || 0) +
            (st.csvCount || 0) +
            (st.sqlCount || 0) +
            (st.stackCount || 0) +
            embeddedCount) > 0,
        hasIndentable: formatCounts.xml > 0 || formatCounts.json > 0 || (st.sqlCount || 0) > 0
      };

      return {
        summary: {
          detectedFormat: traceAst.detectedFormat,
          bytes: traceAst.stats.bytes,
          lines: traceAst.stats.lines,
          nodeCount: traceAst.stats.nodeCount,
          maxDepth: traceAst.stats.maxDepth,
          embeddedCount: embeddedCount,
          base64Count: base64Count,
          warningCount: (traceAst.warnings || []).length
        },
        formatCounts: formatCounts,
        capabilities: capabilities,
        fields: fieldData.fields,
        fieldByNodeId: fieldData.fieldByNodeId,
        extracted: {
          errors: extErrors,
          timestamps: extTimestamps,
          ids: extIds,
          network: extNetwork,
          tokens: extTokens
        },
        datasets: datasets
      };
    },

    extractFieldPairs: function (traceAst) {
      var fields = [];
      var fieldByNodeId = {};
      if (!traceAst || !traceAst.segments) {
        return { fields: fields, fieldByNodeId: fieldByNodeId };
      }

      function addField(item) {
        var idx = fields.length;
        item.id = 'fld_' + idx;
        fields.push(item);
        var linked = item.linkedNodeIds || [item.nodeId];
        for (var i = 0; i < linked.length; i++) {
          if (linked[i] && !fieldByNodeId[linked[i]]) {
            fieldByNodeId[linked[i]] = item.id;
          }
        }
      }

      function walkSegment(seg) {
        if (!seg) return;
        if (seg.type === 'xml-block') {
          for (var i = 0; i < seg.rootNodes.length; i++) {
            walkXml(seg.rootNodes[i], '', false);
          }
        } else if (seg.type === 'json-block' && seg.ast) {
          walkJson(seg.ast, '', false);
        } else if (seg.type === 'http-block') {
          for (var h = 0; h < seg.headers.length; h++) {
            var hdr = seg.headers[h];
            addField({
              key: hdr.name,
              value: hdr.value,
              displayValue: hdr.value,
              valueType: 'string',
              source: 'HTTP',
              context: seg.startLine ? MMF.truncate(seg.startLine, 32) : 'HTTP',
              nodeId: hdr.id,
              linkedNodeIds: [hdr.id],
              path: hdr.hybridPath || 'HTTP/' + hdr.name,
              xpath: '',
              jsonPath: '',
              isBase64: !!hdr.base64Candidate
            });
            if (hdr.embedded) walkEmbedded(hdr.embedded, hdr.name);
            if (hdr.base64Embedded) walkEmbedded(hdr.base64Embedded, hdr.name + ' [B64]');
          }
        } else if (seg.type === 'log-line') {
          var expandedMapKeys = {};
          if (seg.kvPairs) {
            for (var k = 0; k < seg.kvPairs.length; k++) {
              var kv = seg.kvPairs[k];
              var kvNested = (!kv.embedded && MMF.parseNestedKvMap) ? MMF.parseNestedKvMap(kv.value) : null;
              if (kvNested) {
                expandedMapKeys[kv.key] = true;
                for (var ne = 0; ne < kvNested.entries.length; ne++) {
                  var ent = kvNested.entries[ne];
                  if (ent.ellipsis || ent.isEllipsisVal) continue;
                  addField({
                    key: kv.key + '[' + ent.key + ']',
                    value: ent.value,
                    displayValue: ent.value,
                    valueType: ent.isNull ? 'null' : 'string',
                    source: kvNested.isPlSql ? 'SQL' : 'KV',
                    context: ent.sqlType ? ('SQLTYPE=' + ent.sqlType) : ('L' + (seg.line || 1)),
                    nodeId: kv.id,
                    linkedNodeIds: [kv.id, seg.id],
                    path: kv.key + '[' + ent.key + ']',
                    xpath: '',
                    jsonPath: '',
                    isBase64: false
                  });
                }
              } else if (!kv.embedded) {
                addField({
                  key: kv.key,
                  value: kv.value,
                  displayValue: kv.value,
                  valueType: 'string',
                  source: 'Log',
                  context: 'L' + (seg.line || 1),
                  nodeId: kv.id,
                  linkedNodeIds: [kv.id],
                  path: kv.hybridPath || 'LOG.' + kv.key,
                  xpath: '',
                  jsonPath: '',
                  isBase64: !!kv.base64Candidate
                });
              }
              if (kv.embedded) walkEmbedded(kv.embedded, kv.key);
              if (kv.base64Embedded) walkEmbedded(kv.base64Embedded, kv.key + ' [B64]');
            }
          }
          if (seg.text && MMF.extractNestedKvMapsFromText) {
            var lineMaps = MMF.extractNestedKvMapsFromText(seg.text);
            for (var lm = 0; lm < lineMaps.length; lm++) {
              var lObj = lineMaps[lm];
              if (expandedMapKeys[lObj.key]) continue;
              var lEntries = lObj.parsed.entries;
              for (var le = 0; le < lEntries.length; le++) {
                var lEnt = lEntries[le];
                if (lEnt.ellipsis || lEnt.isEllipsisVal) continue;
                addField({
                  key: lObj.key + '[' + lEnt.key + ']',
                  value: lEnt.value,
                  displayValue: lEnt.value,
                  valueType: lEnt.isNull ? 'null' : 'string',
                  source: lObj.parsed.isPlSql ? 'SQL' : 'KV',
                  context: lEnt.sqlType ? ('SQLTYPE=' + lEnt.sqlType) : ('L' + (seg.line || 1)),
                  nodeId: seg.id + '_m' + lm,
                  linkedNodeIds: [seg.id + '_m' + lm, seg.id],
                  path: lObj.key + '[' + lEnt.key + ']',
                  xpath: '',
                  jsonPath: '',
                  isBase64: false
                });
              }
            }
          }
        } else if (seg.type === 'kv-block' && seg.pairs) {
          walkKvPairs(seg.pairs, 'KV', 'L' + (seg.line || 1));
        } else if (seg.type === 'csv-block' && seg.rows) {
          walkCsv(seg, 'CSV');
        } else if (seg.type === 'sql-block') {
          walkSql(seg, 'SQL');
        } else if (seg.type === 'stacktrace-block') {
          walkStack(seg);
        }
      }

      function walkSql(sqlObj, sourceLabel) {
        var tablesStr = sqlObj.tables && sqlObj.tables.length > 0 ? sqlObj.tables.join(', ') : '';
        addField({
          key: 'Operación',
          value: sqlObj.operation || 'SQL',
          displayValue: (sqlObj.operation || 'SQL') + (tablesStr ? ' · ' + tablesStr : ''),
          valueType: 'string',
          source: sourceLabel,
          context: 'Query',
          nodeId: sqlObj.id,
          linkedNodeIds: [sqlObj.id],
          path: sqlObj.hybridPath || 'SQL',
          xpath: '',
          jsonPath: '',
          isBase64: false
        });
        var params = sqlObj.params || [];
        for (var p = 0; p < params.length; p++) {
          var par = params[p];
          addField({
            key: '?' + par.index + ' (' + par.sqlType + ')',
            value: par.value,
            displayValue: par.value,
            valueType: /INT|DEC|NUM|FLOAT|DOUBLE/i.test(par.sqlType || '') ? 'number' : /BOOL/i.test(par.sqlType || '') ? 'boolean' : 'string',
            source: sourceLabel,
            context: 'Param ' + par.index,
            nodeId: par.id,
            linkedNodeIds: [par.id],
            path: par.hybridPath || 'SQL.param[' + par.index + ']',
            xpath: '',
            jsonPath: '',
            isBase64: false
          });
        }
      }

      function walkStack(stkObj) {
        addField({
          key: 'Excepción',
          value: stkObj.exceptionType,
          displayValue: stkObj.exceptionType + (stkObj.message ? ': ' + stkObj.message : ''),
          valueType: 'string',
          source: 'Stack',
          context: stkObj.runtime || 'Error',
          nodeId: stkObj.id,
          linkedNodeIds: [stkObj.id],
          path: 'STACK.exception',
          xpath: '',
          jsonPath: '',
          isBase64: false
        });
        if (stkObj.rootCause && stkObj.rootCause !== (stkObj.exceptionType + (stkObj.message ? ': ' + stkObj.message : ''))) {
          var lastSec = stkObj.sections && stkObj.sections[stkObj.sections.length - 1];
          addField({
            key: 'Causa raíz',
            value: stkObj.rootCause,
            displayValue: stkObj.rootCause,
            valueType: 'string',
            source: 'Stack',
            context: 'Caused by',
            nodeId: lastSec ? lastSec.id : stkObj.id,
            linkedNodeIds: [lastSec ? lastSec.id : stkObj.id],
            path: 'STACK.rootCause',
            xpath: '',
            jsonPath: '',
            isBase64: false
          });
        }
        var firstApp = null;
        if (stkObj.sections) {
          for (var s = 0; s < stkObj.sections.length && !firstApp; s++) {
            var frs = stkObj.sections[s].frames || [];
            for (var f = 0; f < frs.length; f++) {
              if (!frs[f].isFramework) {
                firstApp = frs[f];
                break;
              }
            }
          }
        }
        if (firstApp) {
          addField({
            key: 'Primer frame app',
            value: firstApp.location || firstApp.text,
            displayValue: firstApp.text,
            valueType: 'string',
            source: 'Stack',
            context: 'App',
            nodeId: firstApp.id,
            linkedNodeIds: [firstApp.id],
            path: firstApp.hybridPath || 'STACK.appFrame',
            xpath: '',
            jsonPath: '',
            isBase64: false
          });
        }
      }

      function walkCsv(csvNode, sourceLabel) {
        var rows = csvNode.rows || [];
        var emitted = 0;
        var limit = 2000;
        for (var r = 0; r < rows.length && emitted < limit; r++) {
          var row = rows[r];
          var cells = row.cells || [];
          var rowCtx = 'F' + row.rowIndex;
          for (var c = 0; c < cells.length && emitted < limit; c++) {
            var cell = cells[c];
            if (!cell.embedded) {
              addField({
                key: cell.header,
                value: cell.value,
                displayValue: cell.value,
                valueType: inferScalarType(cell.value),
                source: sourceLabel,
                context: rowCtx,
                nodeId: cell.id,
                linkedNodeIds: [cell.id],
                path: cell.hybridPath || 'CSV[' + row.rowIndex + '].' + cell.header,
                xpath: '',
                jsonPath: '',
                isBase64: !!cell.base64Candidate
              });
              emitted += 1;
            }
            if (cell.embedded) walkEmbedded(cell.embedded, rowCtx + '.' + cell.header);
            if (cell.base64Embedded) walkEmbedded(cell.base64Embedded, cell.header + ' [B64]');
          }
        }
      }

      function walkKvPairs(pairs, sourceLabel, ctxLabel) {
        for (var p = 0; p < pairs.length; p++) {
          var pair = pairs[p];
          var kvNested = (!pair.embedded && MMF.parseNestedKvMap) ? MMF.parseNestedKvMap(pair.value) : null;
          if (kvNested) {
            for (var ne = 0; ne < kvNested.entries.length; ne++) {
              var ent = kvNested.entries[ne];
              if (ent.ellipsis || ent.isEllipsisVal) continue;
              addField({
                key: pair.key + '[' + ent.key + ']',
                value: ent.value,
                displayValue: ent.value,
                valueType: ent.isNull ? 'null' : inferScalarType(ent.value),
                source: kvNested.isPlSql ? 'SQL' : sourceLabel,
                context: ent.sqlType ? ('SQLTYPE=' + ent.sqlType) : ctxLabel,
                nodeId: pair.id,
                linkedNodeIds: [pair.id],
                path: (pair.hybridPath || sourceLabel + '.' + pair.key) + '[' + ent.key + ']',
                xpath: '',
                jsonPath: '',
                isBase64: false
              });
            }
          } else if (!pair.embedded) {
            addField({
              key: pair.key,
              value: pair.value,
              displayValue: pair.value,
              valueType: inferScalarType(pair.value),
              source: sourceLabel,
              context: ctxLabel,
              nodeId: pair.id,
              linkedNodeIds: [pair.id],
              path: pair.hybridPath || sourceLabel + '.' + pair.key,
              xpath: '',
              jsonPath: '',
              isBase64: !!pair.base64Candidate
            });
          }
          if (pair.embedded) walkEmbedded(pair.embedded, pair.key);
          if (pair.base64Embedded) walkEmbedded(pair.base64Embedded, pair.key + ' [B64]');
        }
      }

      function walkEmbedded(emb, parentCtx) {
        if (!emb) return;
        if (emb.format === 'json' && emb.ast) {
          walkJson(emb.ast, parentCtx, true);
        } else if (emb.format === 'xml' && emb.rootNodes) {
          for (var i = 0; i < emb.rootNodes.length; i++) {
            walkXml(emb.rootNodes[i], parentCtx, true);
          }
        } else if (emb.format === 'query-string' && emb.pairs) {
          walkKvPairs(emb.pairs, 'Query', parentCtx || 'Query');
        } else if (emb.format === 'kv-list' && emb.pairs) {
          walkKvPairs(emb.pairs, 'KV (emb.)', parentCtx || 'KV');
        } else if (emb.format === 'csv' && emb.rows) {
          walkCsv(emb, 'CSV (emb.)');
        } else if (emb.format === 'sql') {
          walkSql(emb, 'SQL (emb.)');
        }
      }

      function walkXml(node, parentCtx, isEmbedded, depth) {
        var d = depth || 0;
        if (!node || d > 200) return;
        if (node.type === 'xml-element') {
          var srcTag = isEmbedded ? 'XML (emb.)' : 'XML';
          var xmlKv = extractXmlKeyValuePair(node);
          if (xmlKv) {
            var canonPath = xmlKvCanonicalPath(node, xmlKv.key);
            addField({
              key: xmlKv.key,
              value: xmlKv.value,
              displayValue: xmlKv.value,
              valueType: inferScalarType(xmlKv.value),
              source: srcTag,
              context: node.tag,
              nodeId: node.id,
              linkedNodeIds: xmlKv.linkedNodeIds,
              path: canonPath,
              xpath: node.xpath || '',
              jsonPath: '',
              isBase64: !!xmlKv.base64Candidate
            });
            if (xmlKv.base64Embedded) {
              walkEmbedded(xmlKv.base64Embedded, xmlKv.key + ' [B64]');
            }
            for (var ea = 0; ea < xmlKv.extraAttrs.length; ea++) {
              var ex = xmlKv.extraAttrs[ea];
              if (ex.embedded) {
                walkEmbedded(ex.embedded, node.tag + '/@' + ex.name);
              } else {
                addField({
                  key: '@' + ex.name,
                  value: ex.value,
                  displayValue: ex.value,
                  valueType: 'string',
                  source: srcTag,
                  context: node.tag,
                  nodeId: ex.id,
                  linkedNodeIds: [ex.id],
                  path: canonPath + '/@' + ex.name,
                  xpath: ex.xpath || '',
                  jsonPath: '',
                  isBase64: !!ex.base64Candidate
                });
                if (ex.base64Embedded) walkEmbedded(ex.base64Embedded, '@' + ex.name + ' [B64]');
              }
            }
            if (xmlKv.extraChildFields) {
              for (var ec = 0; ec < xmlKv.extraChildFields.length; ec++) {
                var ef = xmlKv.extraChildFields[ec];
                addField({
                  key: ef.name,
                  value: ef.value,
                  displayValue: ef.value,
                  valueType: inferScalarType(ef.value),
                  source: srcTag,
                  context: xmlKv.key,
                  nodeId: ef.nodeId,
                  linkedNodeIds: [ef.nodeId],
                  path: canonPath + '/' + ef.name,
                  xpath: ef.xpath || '',
                  jsonPath: '',
                  isBase64: false
                });
              }
            }
            return;
          }

          if (node.attributes) {
            for (var a = 0; a < node.attributes.length; a++) {
              var attr = node.attributes[a];
              if (attr.embedded) {
                walkEmbedded(attr.embedded, node.tag + '/@' + attr.name);
              } else {
                addField({
                  key: '@' + attr.name,
                  value: attr.value,
                  displayValue: attr.value,
                  valueType: 'string',
                  source: srcTag,
                  context: node.tag,
                  nodeId: attr.id,
                  linkedNodeIds: [attr.id],
                  path: attr.hybridPath || node.hybridPath + '/@' + attr.name,
                  xpath: attr.xpath || '',
                  jsonPath: '',
                  isBase64: !!attr.base64Candidate
                });
                if (attr.base64Embedded) walkEmbedded(attr.base64Embedded, '@' + attr.name + ' [B64]');
              }
            }
          }

          var children = node.children || [];
          var hasChildEl = false;
          for (var c = 0; c < children.length; c++) {
            if (children[c].type === 'xml-element') {
              hasChildEl = true;
              break;
            }
          }

          if (!hasChildEl && children.length > 0) {
            // Check if text/cdata child has embedded structured block
            var embChild = null;
            var b64Child = null;
            var textParts = [];
            var allCdata = children.length > 0;
            var textIds = [node.id];
            for (var t = 0; t < children.length; t++) {
              var ch = children[t];
              if (ch.type !== 'xml-cdata') allCdata = false;
              if (ch.type === 'xml-text' || ch.type === 'xml-cdata') {
                textIds.push(ch.id);
                if (ch.embedded) embChild = ch;
                else {
                  if (ch.base64Embedded) b64Child = ch;
                  var tVal = (node.preserveSpace || allCdata) ? String(ch.text || '') : (ch.text || '').trim();
                  if (tVal) textParts.push(tVal);
                }
              }
            }
            if (embChild && embChild.embedded) {
              walkEmbedded(embChild.embedded, node.tag);
            } else if (textParts.length > 0) {
              var joined = allCdata ? (node.preserveSpace ? textParts.join('') : textParts.join('').trim()) : textParts.join(' ');
              addField({
                key: node.tag,
                value: joined,
                displayValue: joined,
                valueType: inferScalarType(joined),
                source: srcTag,
                context: parentCtx || '',
                nodeId: node.id,
                linkedNodeIds: textIds,
                path: node.hybridPath || '',
                xpath: node.xpath || '',
                jsonPath: '',
                isBase64: !!(b64Child || (children[0] && children[0].base64Candidate))
              });
              if (b64Child && b64Child.base64Embedded) {
                walkEmbedded(b64Child.base64Embedded, node.tag + ' [B64]');
              }
            }
          } else {
            for (var c2 = 0; c2 < children.length; c2++) {
              walkXml(children[c2], node.tag, isEmbedded);
            }
          }
        } else if ((node.type === 'xml-text' || node.type === 'xml-cdata') && node.embedded) {
          walkEmbedded(node.embedded, parentCtx);
        }
      }

      function walkJson(node, parentCtx, isEmbedded) {
        if (!node) return;
        var srcTag = isEmbedded ? 'JSON (emb.)' : 'JSON';
        if (node.type === 'json-object' && node.entries) {
          for (var i = 0; i < node.entries.length; i++) {
            var ent = node.entries[i];
            var vn = ent.valueNode;
            if (!vn) continue;
            if (vn.type === 'json-object') {
              walkJson(vn, ent.key, isEmbedded);
            } else if (vn.type === 'json-array') {
              walkJsonArray(vn, ent.key, parentCtx, isEmbedded);
            } else if (vn.type === 'json-string' && vn.embedded) {
              walkEmbedded(vn.embedded, ent.key);
            } else {
              var rawV = vn.type === 'json-null'
                ? null
                : (vn.type === 'json-number' && vn.raw !== undefined ? String(vn.raw) : vn.value);
              var disp = vn.type === 'json-null'
                ? 'null'
                : (vn.type === 'json-number' && vn.raw !== undefined ? String(vn.raw) : String(vn.value));
              var vt = vn.type.replace('json-', '');
              addField({
                key: ent.key,
                value: rawV,
                displayValue: disp,
                valueType: vt,
                source: srcTag,
                context: parentCtx || '',
                nodeId: ent.id,
                linkedNodeIds: [ent.id, vn.id],
                path: ent.hybridPath || '',
                xpath: '',
                jsonPath: ent.jsonPath || '',
                isBase64: !!vn.base64Candidate
              });
              if (vn.base64Embedded) {
                walkEmbedded(vn.base64Embedded, ent.key + ' [B64]');
              }
            }
          }
        } else if (node.type === 'json-array') {
          walkJsonArray(node, parentCtx || '[]', parentCtx, isEmbedded);
        }
      }

      function walkJsonArray(arrNode, keyName, parentCtx, isEmbedded) {
        if (!arrNode || !arrNode.items) return;
        var srcTag = isEmbedded ? 'JSON (emb.)' : 'JSON';
        for (var i = 0; i < arrNode.items.length; i++) {
          var it = arrNode.items[i];
          if (it.type === 'json-object') {
            walkJson(it, keyName + '[' + i + ']', isEmbedded);
          } else if (it.type === 'json-array') {
            walkJsonArray(it, keyName + '[' + i + ']', parentCtx, isEmbedded);
          } else if (it.type === 'json-string' && it.embedded) {
            walkEmbedded(it.embedded, keyName + '[' + i + ']');
          } else {
            var itemVal = it.type === 'json-null'
              ? null
              : (it.type === 'json-number' && it.raw !== undefined ? String(it.raw) : it.value);
            var disp = it.type === 'json-null' ? 'null' : String(itemVal);
            addField({
              key: keyName + '[' + i + ']',
              value: itemVal,
              displayValue: disp,
              valueType: it.type.replace('json-', ''),
              source: srcTag,
              context: parentCtx || '',
              nodeId: it.id,
              linkedNodeIds: [it.id],
              path: it.hybridPath || '',
              xpath: '',
              jsonPath: it.jsonPath || '',
              isBase64: !!it.base64Candidate
            });
          }
        }
      }

      function inferScalarType(str) {
        if (str === 'true' || str === 'false') return 'boolean';
        if (str === 'null') return 'null';
        if (/^-?\d+(?:\.\d+)?$/.test(str)) return 'number';
        return 'string';
      }

      for (var s = 0; s < traceAst.segments.length; s++) {
        walkSegment(traceAst.segments[s]);
      }

      return { fields: fields, fieldByNodeId: fieldByNodeId };
    },

    datasetToCsv: function (dataset, useFlattened) {
      if (!dataset) return '';
      var useFlat = !!(useFlattened && dataset.hasNestedObjects && dataset.flatColumns && dataset.flatRows);
      var cols = useFlat ? dataset.flatColumns : dataset.columns;
      var list = useFlat ? dataset.flatRows : dataset.rows;
      if (!cols || !list) return '';
      var header = cols.map(MMF.csvEscape).join(',');
      var rows = list.map(function (row) {
        return cols
          .map(function (col) {
            return MMF.csvEscape(row[col]);
          })
          .join(',');
      });
      return '\uFEFF' + [header].concat(rows).join('\r\n');
    },

    datasetToJson: function (dataset, useFlattened) {
      if (!dataset || !dataset.rows) return '{}';
      var useFlat = !!(useFlattened && dataset.hasNestedObjects && dataset.flatRows);
      var list = useFlat ? dataset.flatRows : dataset.rows;
      if (dataset.isKeyValue && dataset.columns && dataset.columns.length === 2) {
        var obj = {};
        for (var i = 0; i < list.length; i++) {
          var k = String(list[i].Clave !== undefined ? list[i].Clave : '');
          var v = list[i].Valor !== undefined ? list[i].Valor : '';
          if (Object.prototype.hasOwnProperty.call(obj, k)) {
            if (!Array.isArray(obj[k])) obj[k] = [obj[k]];
            obj[k].push(v);
          } else {
            obj[k] = v;
          }
        }
        return JSON.stringify(obj, null, 2);
      }
      return JSON.stringify(list, null, 2);
    },

    datasetToKv: function (dataset, useFlattened) {
      if (!dataset || !dataset.rows || !dataset.columns) return '';
      var useFlat = !!(useFlattened && dataset.hasNestedObjects && dataset.flatColumns && dataset.flatRows);
      var cols = useFlat ? dataset.flatColumns : dataset.columns;
      var list = useFlat ? dataset.flatRows : dataset.rows;
      if (dataset.isKeyValue) {
        return list
          .map(function (r) {
            return String(r.Clave !== undefined ? r.Clave : '') + '=' + String(r.Valor !== undefined && r.Valor !== null ? r.Valor : '');
          })
          .join('\n');
      }
      return list
        .map(function (r) {
          return cols
            .map(function (col) {
              return col + '=' + (r[col] !== undefined && r[col] !== null ? String(r[col]) : '');
            })
            .join(', ');
        })
        .join('\n');
    },

    search: function (traceAst, query, options) {
      var opts = options || {};
      var mode = opts.mode || 'text';
      var useRegex = !!opts.useRegex || mode === 'regex';
      var caseSensitive = !!opts.caseSensitive;
      var q = (query || '').trim();
      var emptyResult = { matchNodeIds: new Set(), matchList: [], ancestorIds: new Set(), error: null };
      if (!q || !traceAst || !traceAst.allNodes) return emptyResult;

      var matchNodeIds = new Set();
      var matchList = [];
      var ancestorIds = new Set();

      var regex = null;
      if (useRegex && mode !== 'path' && mode !== 'jsonpath' && mode !== 'xpath') {
        try {
          regex = new RegExp(q, caseSensitive ? '' : 'i');
        } catch (e) {
          return { matchNodeIds: matchNodeIds, matchList: matchList, ancestorIds: ancestorIds, error: 'Regex inválida: ' + e.message };
        }
      }

      var needle = caseSensitive ? q : q.toLowerCase();

      function matchesText(str) {
        if (str === null || str === undefined) return false;
        var s = String(str);
        if (regex) return regex.test(s);
        return (caseSensitive ? s : s.toLowerCase()).indexOf(needle) !== -1;
      }

      var jpMatcher = mode === 'jsonpath' || (mode === 'path' && q.charAt(0) === '$') ? compileJsonPathMatcher(q) : null;
      var xpMatcher = mode === 'xpath' || (mode === 'path' && q.charAt(0) === '/') ? compileXPathMatcher(q) : null;

      var nodes = traceAst.allNodes;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var matched = false;
        var preview = '';

        if (mode === 'path') {
          if (jpMatcher) {
            if (n.jsonPath && jpMatcher(n.jsonPath)) {
              matched = true;
              preview = nodePreview(n);
            }
          } else if (xpMatcher) {
            if (n.xpath && xpMatcher(n.xpath)) {
              matched = true;
              preview = nodePreview(n);
            }
          } else if (matchesText(n.hybridPath || n.xpath || n.jsonPath)) {
            matched = true;
            preview = nodePreview(n);
          }
        } else if (mode === 'jsonpath') {
          if (n.jsonPath && jpMatcher(n.jsonPath)) {
            matched = true;
            preview = nodePreview(n);
          }
        } else if (mode === 'xpath') {
          if (n.xpath && xpMatcher(n.xpath)) {
            matched = true;
            preview = nodePreview(n);
          }
        } else if (mode === 'key') {
          if (n.type === 'json-entry' && matchesText(n.key)) {
            matched = true;
            preview = n.key + ': ' + nodePreview(n.valueNode);
          } else if (n.type === 'xml-element' && matchesText(n.tag)) {
            matched = true;
            preview = '<' + n.tag + '>';
          } else if (n.type === 'xml-attr' && matchesText(n.name)) {
            matched = true;
            preview = '@' + n.name + '="' + MMF.truncate(n.value, 40) + '"';
          } else if ((n.type === 'http-header' || n.type === 'log-kv' || n.type === 'query-param' || n.type === 'kv-pair') && matchesText(n.key || n.name)) {
            matched = true;
            preview = (n.key || n.name) + ': ' + MMF.truncate(n.value, 40);
          } else if (n.type === 'csv-cell' && matchesText(n.header)) {
            matched = true;
            preview = n.header + ': ' + MMF.truncate(n.value, 40);
          } else if (n.type === 'sql-param' && matchesText('?' + n.index)) {
            matched = true;
            preview = '?' + n.index + ' = ' + MMF.truncate(n.value, 40);
          }
        } else if (mode === 'value') {
          if (n.type === 'json-string' || n.type === 'json-number' || n.type === 'json-boolean' || n.type === 'json-null') {
            var sv = n.type === 'json-null' ? 'null' : (n.type === 'json-number' && n.raw !== undefined ? String(n.raw) : n.value);
            if (matchesText(sv)) {
              matched = true;
              preview = String(sv);
            }
          } else if (n.type === 'xml-text' || n.type === 'xml-cdata') {
            if (matchesText(n.text)) {
              matched = true;
              preview = n.text;
            }
          } else if (n.type === 'xml-attr' || n.type === 'http-header' || n.type === 'log-kv' || n.type === 'query-param' || n.type === 'kv-pair') {
            if (matchesText(n.value)) {
              matched = true;
              preview = (n.name || n.key) + ' = ' + n.value;
            }
          } else if (n.type === 'csv-cell' && matchesText(n.value)) {
            matched = true;
            preview = n.header + ' = ' + n.value;
          } else if (n.type === 'sql-param' && matchesText(n.value)) {
            matched = true;
            preview = '?' + n.index + ' = ' + n.value;
          }
        } else {
          // mode === 'text' or 'regex' across keys, tags, values, logs
          if (n.type === 'json-entry' && matchesText(n.key)) {
            matched = true;
            preview = n.key;
          } else if (n.type === 'json-string' || n.type === 'json-number' || n.type === 'json-boolean' || n.type === 'json-null') {
            var tv = n.type === 'json-null' ? 'null' : (n.type === 'json-number' && n.raw !== undefined ? String(n.raw) : n.value);
            if (matchesText(tv)) {
              matched = true;
              preview = String(tv);
            }
          } else if (n.type === 'xml-element' && matchesText(n.tag)) {
            matched = true;
            preview = '<' + n.tag + '>';
          } else if (n.type === 'xml-attr' && (matchesText(n.name) || matchesText(n.value))) {
            matched = true;
            preview = '@' + n.name + '="' + n.value + '"';
          } else if ((n.type === 'xml-text' || n.type === 'xml-cdata' || n.type === 'xml-comment') && matchesText(n.text)) {
            matched = true;
            preview = n.text;
          } else if (n.type === 'http-header' && (matchesText(n.name) || matchesText(n.value))) {
            matched = true;
            preview = n.name + ': ' + n.value;
          } else if (n.type === 'http-block' && matchesText(n.startLine)) {
            matched = true;
            preview = n.startLine;
          } else if (n.type === 'log-line' && matchesText(n.text)) {
            matched = true;
            preview = n.text;
          } else if ((n.type === 'log-kv' || n.type === 'query-param' || n.type === 'kv-pair') && (matchesText(n.key) || matchesText(n.value))) {
            matched = true;
            preview = n.key + '=' + n.value;
          } else if (n.type === 'csv-cell' && !n.isHeader && (matchesText(n.header) || matchesText(n.value))) {
            matched = true;
            preview = n.header + ': ' + n.value;
          } else if (n.type === 'sql-block' && matchesText(n.rawSql)) {
            matched = true;
            preview = MMF.truncate(n.rawSql, 60);
          } else if (n.type === 'sql-param' && (matchesText(n.value) || matchesText(n.sqlType))) {
            matched = true;
            preview = '?' + n.index + ' [' + n.sqlType + '] = ' + n.value;
          } else if ((n.type === 'stack-section' || n.type === 'stack-frame') && matchesText(n.headerLine || n.text)) {
            matched = true;
            preview = n.headerLine || n.text;
          }
        }

        if (matched) {
          matchNodeIds.add(n.id);
          matchList.push({
            nodeId: n.id,
            path: n.hybridPath || n.xpath || n.jsonPath || '/',
            preview: MMF.truncate(preview, 70)
          });
          // Mark ancestors for filtering & auto-expanding
          var cur = n;
          while (cur && cur.parentId) {
            ancestorIds.add(cur.parentId);
            cur = traceAst.nodeMap[cur.parentId];
          }
        }
      }

      return {
        matchNodeIds: matchNodeIds,
        matchList: matchList,
        ancestorIds: ancestorIds,
        error: null
      };
    }
  };

  function extractXmlPlainText(el) {
    if (!el || !el.children) return '';
    var parts = [];
    for (var i = 0; i < el.children.length; i++) {
      var ch = el.children[i];
      if (ch.type === 'xml-text' || ch.type === 'xml-cdata') parts.push(ch.text.trim());
    }
    return parts.join(' ').trim();
  }

  function flattenJsonObjectEntries(objNode, prefix, depth, flatRow, flatColSet, flatColumns) {
    var entries = (objNode && objNode.entries) || [];
    var hasNested = false;
    for (var e = 0; e < entries.length; e++) {
      var ent = entries[e];
      var colKey = prefix ? prefix + '.' + ent.key : ent.key;
      var vn = ent.valueNode;
      if (vn && vn.type === 'json-object' && vn.entries && vn.entries.length > 0 && depth < 2) {
        hasNested = true;
        flattenJsonObjectEntries(vn, colKey, depth + 1, flatRow, flatColSet, flatColumns);
      } else {
        if (!flatColSet[colKey]) {
          flatColSet[colKey] = true;
          flatColumns.push(colKey);
        }
        flatRow[colKey] = flattenJsonScalar(vn);
      }
    }
    return hasNested;
  }

  function extractCsvDataset(csvNode, datasets) {
    if (!csvNode || !csvNode.headers || !csvNode.rows || csvNode.rows.length === 0) return;
    var cols = csvNode.headers.slice();
    var rows = [];
    var rowMeta = [];
    var emptyValuesCount = 0;

    for (var r = 0; r < csvNode.rows.length; r++) {
      var rowObj = csvNode.rows[r];
      var rowRec = {};
      var cells = rowObj.cells || [];
      for (var c = 0; c < cols.length; c++) {
        var val = cells[c] ? cells[c].value : '';
        if (val === '') emptyValuesCount += 1;
        rowRec[cols[c]] = val;
      }
      rows.push(rowRec);
      rowMeta.push({ nodeId: rowObj.id, isDuplicate: false, duplicateCount: 1, isEmpty: false });
    }

    var label = csvNode.delimiter === '\t' ? 'TSV' : 'CSV';
    datasets.push({
      id: 'ds_' + csvNode.id,
      title: label + ' (' + rows.length + (rows.length === 1 ? ' fila × ' : ' filas × ') + cols.length + ' cols)',
      sourcePath: csvNode.hybridPath || 'CSV',
      nodeId: csvNode.id,
      isKeyValue: false,
      isCsv: true,
      delimiter: csvNode.delimiter || ',',
      columns: cols,
      rows: rows,
      rowMeta: rowMeta,
      duplicateKeysCount: 0,
      emptyValuesCount: emptyValuesCount
    });
  }

  function buildJsonObjectDataset(objItems, rowNodeIds, meta, datasets) {
    if (!objItems || objItems.length === 0) return;
    var colSet = {};
    var columns = [];
    var rows = [];
    var flatColSet = {};
    var flatColumns = [];
    var flatRows = [];
    var rowMeta = [];
    var hasNestedObjects = false;

    for (var r = 0; r < objItems.length; r++) {
      var objNode = objItems[r];
      var row = {};
      var flatRow = {};
      var entries = (objNode && objNode.entries) || [];
      for (var e = 0; e < entries.length; e++) {
        var k = entries[e].key;
        var vn = entries[e].valueNode;
        if (!colSet[k]) {
          colSet[k] = true;
          columns.push(k);
        }
        row[k] = flattenJsonScalar(vn);
        if (vn && vn.type === 'json-object' && vn.entries && vn.entries.length > 0) {
          hasNestedObjects = true;
        }
      }
      flattenJsonObjectEntries(objNode, '', 0, flatRow, flatColSet, flatColumns);
      rows.push(row);
      flatRows.push(flatRow);
      rowMeta.push({ nodeId: rowNodeIds[r], isDuplicate: false, duplicateCount: 1, isEmpty: false });
    }
    if (columns.length === 0) return;

    datasets.push({
      id: meta.id,
      title: meta.titlePrefix + ' (' + rows.length + (meta.unitLabel || ' filas') + ')',
      sourcePath: meta.sourcePath,
      nodeId: meta.nodeId,
      isKeyValue: false,
      isNdjson: !!meta.isNdjson,
      hasNestedObjects: hasNestedObjects,
      columns: columns,
      rows: rows,
      flatColumns: flatColumns,
      flatRows: flatRows,
      rowMeta: rowMeta,
      duplicateKeysCount: 0,
      emptyValuesCount: 0
    });
  }

  function extractNdjsonDataset(jsonSegments, datasets) {
    if (!jsonSegments || jsonSegments.length < 2) return;
    var objItems = [];
    var rowNodeIds = [];
    for (var i = 0; i < jsonSegments.length; i++) {
      objItems.push(jsonSegments[i].ast);
      rowNodeIds.push(jsonSegments[i].id);
    }
    buildJsonObjectDataset(
      objItems,
      rowNodeIds,
      {
        id: 'ds_ndjson_' + jsonSegments[0].id,
        titlePrefix: 'NDJSON',
        unitLabel: ' eventos',
        sourcePath: 'NDJSON',
        nodeId: jsonSegments[0].id,
        isNdjson: true
      },
      datasets
    );
  }

  function extractJsonDataset(arrNode, datasets) {
    if (!arrNode || !arrNode.items || arrNode.items.length < 1) return;
    var objItems = [];
    var rowNodeIds = [];
    for (var i = 0; i < arrNode.items.length; i++) {
      if (arrNode.items[i].type === 'json-object') {
        objItems.push(arrNode.items[i]);
        rowNodeIds.push(arrNode.items[i].id);
      }
    }
    if (objItems.length === 0 || objItems.length < arrNode.items.length * 0.6) return;
    buildJsonObjectDataset(
      objItems,
      rowNodeIds,
      {
        id: 'ds_' + arrNode.id,
        titlePrefix: 'JSON ' + (arrNode.jsonPath || '$'),
        unitLabel: ' filas',
        sourcePath: arrNode.hybridPath || arrNode.jsonPath || '$',
        nodeId: arrNode.id,
        isNdjson: false
      },
      datasets
    );
  }

  function flattenJsonScalar(vNode) {
    if (!vNode) return '';
    if (vNode.type === 'json-null') return null;
    if (vNode.type === 'json-string' && vNode.embedded) {
      return '[' + String(vNode.embedded.format || 'EMBED').toUpperCase() + ' embebido]';
    }
    if (vNode.type === 'json-number') {
      if (vNode.raw !== undefined && (!isFinite(vNode.value) || String(vNode.value) !== String(vNode.raw))) {
        return String(vNode.raw);
      }
      return vNode.value;
    }
    if (vNode.type === 'json-string' || vNode.type === 'json-boolean') return vNode.value;
    if (vNode.type === 'json-array') return '[Array(' + (vNode.items ? vNode.items.length : 0) + ')]';
    if (vNode.type === 'json-object') return '{Object(' + (vNode.entries ? vNode.entries.length : 0) + ')}';
    return '';
  }

  function extractXmlDeepText(elNode) {
    if (!elNode) return '';
    var children = elNode.children || [];
    var childEls = [];
    for (var i = 0; i < children.length; i++) {
      if (children[i].type === 'xml-element') childEls.push(children[i]);
    }
    if (childEls.length === 0) {
      return extractXmlPlainText(elNode);
    }
    var parts = [];
    for (var j = 0; j < childEls.length; j++) {
      var subTxt = extractXmlDeepText(childEls[j]);
      if (subTxt !== '') parts.push(subTxt);
    }
    return parts.join(', ');
  }

  function hasXmlEmbeddedDescendant(elNode) {
    if (!elNode || !elNode.children) return false;
    for (var i = 0; i < elNode.children.length; i++) {
      var ch = elNode.children[i];
      if (ch.embedded) return true;
      if (ch.type === 'xml-element' && hasXmlEmbeddedDescendant(ch)) return true;
    }
    return false;
  }

  var XML_KV_KEY_ATTR_RE = /^(name|key|clave|param|field|campo)$/i;
  var XML_KV_CODE_ATTR_RE = /^(name|key|clave|codigo|code|id|param|field|campo)$/i;
  var XML_KV_VAL_ATTR_RE = /^(value|val|valor)$/i;
  var XML_KV_ENTRY_TAG_RE = /^(string|param|property|prop|setting|config|entry|campo|dato|field|var|meta)$/i;
  var XML_KV_CHILD_KEY_RE = /^(name|key|clave|codigo|code|nam_var|var_name|nom_var|nombre_var|nom_campo|key_name)$/i;
  var XML_KV_CHILD_VAL_RE = /^(value|val|valor|value_var|var_value|area_value_var|val_var|valor_var|area_val(?:or)?_var)$/i;

  function xmlKvCanonicalPath(elNode, key) {
    var basePath = String((elNode && elNode.hybridPath) || '/' + ((elNode && elNode.tag) || 'entry')).replace(/\[\d+\]$/, '');
    return basePath + '[' + String(key || '') + ']';
  }

  function extractXmlKeyValuePair(elNode) {
    if (!elNode || elNode.type !== 'xml-element') return null;
    var attrs = elNode.attributes || [];
    var children = elNode.children || [];
    var childEls = [];
    var textIds = [];
    var b64Node = null;

    for (var c = 0; c < children.length; c++) {
      var ch = children[c];
      if (ch.type === 'xml-element') {
        childEls.push(ch);
      } else if (ch.type === 'xml-text' || ch.type === 'xml-cdata') {
        if (ch.embedded) return null;
        textIds.push(ch.id);
        if (ch.base64Candidate || ch.base64Embedded) b64Node = ch;
      }
    }

    // Form 3: <entry><key>Key</key><value>Some Value</value></entry>
    // or nested variable wrappers: <varItem><var_name>...</var_name><var_value><value>...</value></var_value></varItem>
    if (childEls.length >= 2 && childEls.length <= 5 && attrs.length === 0) {
      var keyEl = null;
      var valEl = null;
      var otherEls = [];
      for (var ce = 0; ce < childEls.length; ce++) {
        var sub = childEls[ce];
        if (!keyEl && XML_KV_CHILD_KEY_RE.test(sub.tag)) {
          var keyHasNested = (sub.children || []).some(function (sc) { return sc.type === 'xml-element' || sc.embedded; });
          if (keyHasNested) return null;
          keyEl = sub;
        } else if (!valEl && XML_KV_CHILD_VAL_RE.test(sub.tag)) {
          if (hasXmlEmbeddedDescendant(sub)) return null;
          valEl = sub;
        } else {
          var otherHasNested = (sub.children || []).some(function (sc) { return sc.type === 'xml-element' || sc.embedded; });
          if (otherHasNested) return null;
          otherEls.push(sub);
        }
      }
      if (keyEl && valEl) {
        var ck = extractXmlPlainText(keyEl);
        if (ck) {
          var cv = extractXmlDeepText(valEl);
          var linkedIds = [elNode.id, keyEl.id, valEl.id];
          var valKids = valEl.children || [];
          for (var vk = 0; vk < valKids.length; vk++) {
            if (valKids[vk].id) linkedIds.push(valKids[vk].id);
          }
          var extraChildFields = otherEls.map(function (oe) {
            return {
              name: oe.tag,
              value: extractXmlPlainText(oe),
              nodeId: oe.id,
              path: oe.hybridPath || '',
              xpath: oe.xpath || ''
            };
          });
          return {
            mode: 'child-kv',
            key: ck,
            value: cv,
            valElId: valEl.id,
            keyAttr: null,
            valAttr: null,
            extraAttrs: [],
            extraChildFields: extraChildFields,
            linkedNodeIds: linkedIds,
            base64Candidate: null,
            base64Embedded: null
          };
        }
      }
      return null;
    }

    if (childEls.length > 0) return null;

    var keyAttr = null;
    var valAttr = null;
    var extraAttrs = [];
    for (var a = 0; a < attrs.length; a++) {
      var at = attrs[a];
      if (!valAttr && XML_KV_VAL_ATTR_RE.test(at.name) && !at.embedded) {
        valAttr = at;
      } else if (!keyAttr && XML_KV_CODE_ATTR_RE.test(at.name) && !at.embedded) {
        keyAttr = at;
      } else {
        extraAttrs.push(at);
      }
    }
    if (!keyAttr || !String(keyAttr.value || '').trim()) return null;

    var plainBody = extractXmlPlainText(elNode);
    var keyVal = String(keyAttr.value).trim();

    // Form 1: <string name="Key" value="Some Value"/>
    if (valAttr) {
      if (plainBody !== '') return null;
      return {
        mode: 'attr-attr',
        key: keyVal,
        value: valAttr.value !== undefined ? String(valAttr.value) : '',
        keyAttr: keyAttr,
        valAttr: valAttr,
        extraAttrs: extraAttrs,
        linkedNodeIds: [elNode.id, keyAttr.id, valAttr.id],
        base64Candidate: valAttr.base64Candidate || null,
        base64Embedded: valAttr.base64Embedded || null
      };
    }

    // Form 2: <string name="Key">Some Value</string>
    // Restrict ambiguous 'id'/'code'/'codigo' attrs unless element tag clearly represents a dictionary entry
    if (!XML_KV_KEY_ATTR_RE.test(keyAttr.name) && !XML_KV_ENTRY_TAG_RE.test(elNode.tag)) {
      return null;
    }
    if (plainBody === '' && !XML_KV_KEY_ATTR_RE.test(keyAttr.name)) {
      return null;
    }
    var linked = [elNode.id, keyAttr.id].concat(textIds);
    return {
      mode: 'attr-text',
      key: keyVal,
      value: plainBody,
      keyAttr: keyAttr,
      valAttr: null,
      extraAttrs: extraAttrs,
      linkedNodeIds: linked,
      base64Candidate: b64Node ? b64Node.base64Candidate : null,
      base64Embedded: b64Node ? b64Node.base64Embedded : null
    };
  }

  function extractXmlDatasets(elNode, datasets, extErrors, addExt) {
    if (!elNode || !elNode.children || elNode.children.length < 1) return;
    var groups = {};
    for (var i = 0; i < elNode.children.length; i++) {
      var ch = elNode.children[i];
      if (ch.type === 'xml-element') {
        if (!groups[ch.tag]) groups[ch.tag] = [];
        groups[ch.tag].push(ch);
      }
    }
    var tags = Object.keys(groups);
    for (var t = 0; t < tags.length; t++) {
      var tag = tags[t];
      var list = groups[tag];
      var kvMatches = list.map(extractXmlKeyValuePair);
      var kvCount = 0;
      for (var kIdx = 0; kIdx < kvMatches.length; kIdx++) {
        if (kvMatches[kIdx]) kvCount += 1;
      }

      var isSingleKvContainer = list.length === 1 && tags.length === 1 && kvCount === 1;
      var isMultiKvContainer = list.length >= 2 && kvCount >= list.length * 0.6 && kvCount > 0;

      if (isSingleKvContainer || isMultiKvContainer) {
        var kvCols = ['Clave', 'Valor'];
        var kvColSet = { Clave: true, Valor: true };
        var kvRows = [];
        var keyCounts = {};
        var firstNodeByKey = {};

        for (var r0 = 0; r0 < list.length; r0++) {
          var km = kvMatches[r0];
          if (!km) continue;
          keyCounts[km.key] = (keyCounts[km.key] || 0) + 1;
          if (!firstNodeByKey[km.key]) firstNodeByKey[km.key] = list[r0].id;
        }

        var duplicateKeysCount = 0;
        var emptyValuesCount = 0;
        var reportedDup = {};
        var rowMeta = [];

        for (var r1 = 0; r1 < list.length; r1++) {
          var km1 = kvMatches[r1];
          if (!km1) continue;
          var kvRow = { Clave: km1.key, Valor: km1.value };
          for (var ea = 0; ea < km1.extraAttrs.length; ea++) {
            var exAttr = km1.extraAttrs[ea];
            var colName = '@' + exAttr.name;
            if (!kvColSet[colName]) {
              kvColSet[colName] = true;
              kvCols.push(colName);
            }
            kvRow[colName] = exAttr.value;
          }
          if (km1.extraChildFields) {
            for (var ec = 0; ec < km1.extraChildFields.length; ec++) {
              var ef = km1.extraChildFields[ec];
              if (!kvColSet[ef.name]) {
                kvColSet[ef.name] = true;
                kvCols.push(ef.name);
              }
              kvRow[ef.name] = ef.value;
            }
          }
          var cnt = keyCounts[km1.key] || 1;
          var isDup = cnt > 1;
          var isEmpty = km1.value === '';
          if (isDup && !reportedDup[km1.key]) {
            reportedDup[km1.key] = true;
            duplicateKeysCount += 1;
            if (addExt && extErrors) {
              addExt(extErrors, 'err', 'Clave XML duplicada', km1.key + ' (×' + cnt + ') en <' + elNode.tag + '>', firstNodeByKey[km1.key], elNode.hybridPath);
            }
          }
          if (isEmpty) emptyValuesCount += 1;
          rowMeta.push({
            nodeId: list[r1].id,
            isDuplicate: isDup,
            duplicateCount: cnt,
            isEmpty: isEmpty
          });
          kvRows.push(kvRow);
        }

        datasets.push({
          id: 'ds_' + elNode.id + '_' + tag,
          title: 'XML <' + tag + '> · Clave/Valor (' + kvRows.length + (kvRows.length === 1 ? ' par' : ' pares') + ')',
          sourcePath: elNode.hybridPath + '/' + tag,
          nodeId: list[0].id,
          isKeyValue: true,
          columns: kvCols,
          rows: kvRows,
          rowMeta: rowMeta,
          duplicateKeysCount: duplicateKeysCount,
          emptyValuesCount: emptyValuesCount
        });
        continue;
      }

      if (list.length < 2) continue;

      var colSet = {};
      var columns = [];
      var rows = [];
      var genericMeta = [];
      for (var r = 0; r < list.length; r++) {
        var item = list[r];
        var row = {};
        if (item.attributes) {
          for (var a = 0; a < item.attributes.length; a++) {
            var ak = '@' + item.attributes[a].name;
            if (!colSet[ak]) {
              colSet[ak] = true;
              columns.push(ak);
            }
            row[ak] = item.attributes[a].value;
          }
        }
        var hasChildEl = false;
        if (item.children) {
          for (var c = 0; c < item.children.length; c++) {
            var sub = item.children[c];
            if (sub.type === 'xml-element') {
              hasChildEl = true;
              var ck = sub.tag;
              if (!colSet[ck]) {
                colSet[ck] = true;
                columns.push(ck);
              }
              row[ck] = extractXmlDeepText(sub);
            }
          }
        }
        if (!hasChildEl) {
          var txt = extractXmlPlainText(item);
          if (txt !== '') {
            if (!colSet['_text']) {
              colSet['_text'] = true;
              columns.push('_text');
            }
            row._text = txt;
          }
        }
        genericMeta.push({ nodeId: item.id, isDuplicate: false, duplicateCount: 1, isEmpty: false });
        rows.push(row);
      }
      if (columns.length > 0) {
        datasets.push({
          id: 'ds_' + elNode.id + '_' + tag,
          title: 'XML <' + tag + '> (' + rows.length + ' filas)',
          sourcePath: elNode.hybridPath + '/' + tag,
          nodeId: list[0].id,
          isKeyValue: false,
          columns: columns,
          rows: rows,
          rowMeta: genericMeta,
          duplicateKeysCount: 0,
          emptyValuesCount: 0
        });
      }
    }

    // Detect homogeneous FIELD/copybook leaf containers (distinct tag names sharing type="FIELD" or schema attrs)
    var directEls = [];
    for (var d = 0; d < elNode.children.length; d++) {
      if (elNode.children[d].type === 'xml-element') directEls.push(elNode.children[d]);
    }
    if (directEls.length >= 2 && tags.length >= 2) {
      var fieldRows = [];
      var fieldMeta = [];
      var fieldSchemaCount = 0;
      var fieldEmptyCount = 0;

      for (var fi = 0; fi < directEls.length; fi++) {
        var fEl = directEls[fi];
        var fHasChildEl = (fEl.children || []).some(function (c) { return c.type === 'xml-element'; });
        if (fHasChildEl) continue;
        var fAttrs = fEl.attributes || [];
        var isTypeField = false;
        var schemaAttrHits = 0;
        for (var fa = 0; fa < fAttrs.length; fa++) {
          var aName = (fAttrs[fa].name || '').toLowerCase();
          var aVal = (fAttrs[fa].value || '').toUpperCase();
          if (aName === 'type' && aVal === 'FIELD') isTypeField = true;
          if (aName === 'dec' || aName === 'dim' || aName === 'length' || aName === 'type') {
            schemaAttrHits += 1;
          }
        }
        if (isTypeField || schemaAttrHits >= 2) {
          fieldSchemaCount += 1;
        }
        var fTxt = extractXmlPlainText(fEl);
        if (fTxt === '') fieldEmptyCount += 1;
        fieldRows.push({ Clave: fEl.tag, Valor: fTxt });
        fieldMeta.push({ nodeId: fEl.id, isDuplicate: false, duplicateCount: 1, isEmpty: fTxt === '' });
      }

      if (fieldSchemaCount >= 2 && fieldSchemaCount >= directEls.length * 0.75) {
        datasets.push({
          id: 'ds_' + elNode.id + '_fields',
          title: 'XML <' + elNode.tag + '> · Campos (' + fieldRows.length + ')',
          sourcePath: elNode.hybridPath,
          nodeId: elNode.id,
          isKeyValue: true,
          columns: ['Clave', 'Valor'],
          rows: fieldRows,
          rowMeta: fieldMeta,
          duplicateKeysCount: 0,
          emptyValuesCount: fieldEmptyCount
        });
      }
    }
  }

  function compileJsonPathMatcher(query) {
    var q = query.trim();
    if (q.indexOf('..') !== -1) {
      var prop = q.split('..').pop();
      if (!prop) return function () { return false; };
      var suffixRe = new RegExp('(?:\\.|\\[")' + MMF.escapeRegExp(prop) + '(?:"\\])?(?:\\[\\d+\\])?$');
      return function (nodePath) { return suffixRe.test(nodePath); };
    }
    var rxStr = '^' + MMF.escapeRegExp(q).replace(/\\\[\\\*\\\]/g, '\\[\\d+\\]').replace(/\\\*/g, '[^.\\[]+') + '$';
    try {
      var rx = new RegExp(rxStr);
      return function (nodePath) { return rx.test(nodePath); };
    } catch (e) {
      return function (nodePath) { return nodePath.indexOf(q) !== -1; };
    }
  }

  function compileXPathMatcher(query) {
    var q = query.trim();
    if (q.indexOf('//') === 0) {
      var target = q.slice(2);
      var rxStr = '(?:^|/)' + MMF.escapeRegExp(target).replace(/\\\[\\\*\\\]/g, '(?:\\[\\d+\\])?') + '$';
      try {
        var rx = new RegExp(rxStr);
        return function (nodeXpath) { return rx.test(nodeXpath); };
      } catch (e) {
        return function (nodeXpath) { return nodeXpath.indexOf(target) !== -1; };
      }
    }
    if (q.indexOf('[') === -1) {
      var suffix = '/' + q;
      return function (nodeXpath) {
        var normalized = nodeXpath.replace(/\[\d+\]/g, '');
        return normalized === q || normalized.endsWith(suffix);
      };
    }
    return function (nodeXpath) { return nodeXpath === q; };
  }

  function nodePreview(n) {
    if (!n) return '';
    if (n.type === 'json-object') return '{ ' + (n.entries ? n.entries.length : 0) + ' claves }';
    if (n.type === 'json-array') return '[ ' + (n.items ? n.items.length : 0) + ' elementos ]';
    if (n.value !== undefined) return String(n.value);
    if (n.text !== undefined) return n.text;
    if (n.tag) return '<' + n.tag + '>';
    return n.hybridPath || '';
  }
})(window);
