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
          formatCounts: { xml: 0, json: 0, httpLog: 0 },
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
      var base64Count = 0;
      var datasets = [];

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
          }
          continue;
        }

        if (n.base64Candidate) {
          base64Count += 1;
        }

        if (n.type === 'json-array') {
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
          }
          extractXmlDatasets(n, datasets, extErrors, addExt);
        } else if (n.type === 'xml-attr') {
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
        }
      }

      function inspectKeyValueForEntities(key, valNode, nodeId, path) {
        if (!valNode || valNode.embedded) return;
        var vStr = valNode.type === 'json-string' ? valNode.value : valNode.value !== undefined ? String(valNode.value) : '';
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
        httpLog: (traceAst.stats.httpCount || 0) + (traceAst.stats.logCount || 0) + (traceAst.stats.kvCount || 0)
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
        } else if (seg.type === 'log-line' && seg.kvPairs) {
          for (var k = 0; k < seg.kvPairs.length; k++) {
            var kv = seg.kvPairs[k];
            if (!kv.embedded) {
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
        } else if (seg.type === 'kv-block' && seg.pairs) {
          walkKvPairs(seg.pairs, 'KV', 'L' + (seg.line || 1));
        }
      }

      function walkKvPairs(pairs, sourceLabel, ctxLabel) {
        for (var p = 0; p < pairs.length; p++) {
          var pair = pairs[p];
          if (!pair.embedded) {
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
        }
      }

      function walkXml(node, parentCtx, isEmbedded) {
        if (!node) return;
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
            var textIds = [node.id];
            for (var t = 0; t < children.length; t++) {
              var ch = children[t];
              if (ch.type === 'xml-text' || ch.type === 'xml-cdata') {
                textIds.push(ch.id);
                if (ch.embedded) embChild = ch;
                else {
                  if (ch.base64Embedded) b64Child = ch;
                  var trimmed = (ch.text || '').trim();
                  if (trimmed) textParts.push(trimmed);
                }
              }
            }
            if (embChild && embChild.embedded) {
              walkEmbedded(embChild.embedded, node.tag);
            } else if (textParts.length > 0) {
              var joined = textParts.join(' ');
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
              var rawV = vn.type === 'json-null' ? null : vn.value;
              var disp = vn.type === 'json-null' ? 'null' : String(vn.value);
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
            var disp = it.type === 'json-null' ? 'null' : String(it.value);
            addField({
              key: keyName + '[' + i + ']',
              value: it.type === 'json-null' ? null : it.value,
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
          }
        } else if (mode === 'value') {
          if (n.type === 'json-string' || n.type === 'json-number' || n.type === 'json-boolean' || n.type === 'json-null') {
            if (matchesText(n.value === null ? 'null' : n.value)) {
              matched = true;
              preview = String(n.value);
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
          }
        } else {
          // mode === 'text' or 'regex' across keys, tags, values, logs
          if (n.type === 'json-entry' && matchesText(n.key)) {
            matched = true;
            preview = n.key;
          } else if (n.type === 'json-string' || n.type === 'json-number' || n.type === 'json-boolean' || n.type === 'json-null') {
            if (matchesText(n.value === null ? 'null' : n.value)) {
              matched = true;
              preview = String(n.value);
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

  function extractJsonDataset(arrNode, datasets) {
    if (!arrNode || !arrNode.items || arrNode.items.length < 1) return;
    var objItems = [];
    for (var i = 0; i < arrNode.items.length; i++) {
      if (arrNode.items[i].type === 'json-object') objItems.push(arrNode.items[i]);
    }
    if (objItems.length === 0 || objItems.length < arrNode.items.length * 0.6) return;

    var colSet = {};
    var columns = [];
    var rows = [];
    var flatColSet = {};
    var flatColumns = [];
    var flatRows = [];
    var rowMeta = [];
    var hasNestedObjects = false;

    for (var r = 0; r < objItems.length; r++) {
      var row = {};
      var flatRow = {};
      var entries = objItems[r].entries || [];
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
      flattenJsonObjectEntries(objItems[r], '', 0, flatRow, flatColSet, flatColumns);
      rows.push(row);
      flatRows.push(flatRow);
      rowMeta.push({ nodeId: objItems[r].id, isDuplicate: false, duplicateCount: 1, isEmpty: false });
    }
    if (columns.length === 0) return;

    datasets.push({
      id: 'ds_' + arrNode.id,
      title: 'JSON ' + (arrNode.jsonPath || '$') + ' (' + rows.length + ' filas)',
      sourcePath: arrNode.hybridPath || arrNode.jsonPath || '$',
      nodeId: arrNode.id,
      isKeyValue: false,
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

  function flattenJsonScalar(vNode) {
    if (!vNode) return '';
    if (vNode.type === 'json-null') return null;
    if (vNode.type === 'json-string' && vNode.embedded) {
      return '[' + String(vNode.embedded.format || 'EMBED').toUpperCase() + ' embebido]';
    }
    if (vNode.type === 'json-string' || vNode.type === 'json-number' || vNode.type === 'json-boolean') return vNode.value;
    if (vNode.type === 'json-array') return '[Array(' + (vNode.items ? vNode.items.length : 0) + ')]';
    if (vNode.type === 'json-object') return '{Object(' + (vNode.entries ? vNode.entries.length : 0) + ')}';
    return '';
  }

  var XML_KV_KEY_ATTR_RE = /^(name|key|clave|param|field|campo)$/i;
  var XML_KV_CODE_ATTR_RE = /^(name|key|clave|codigo|code|id|param|field|campo)$/i;
  var XML_KV_VAL_ATTR_RE = /^(value|val|valor)$/i;
  var XML_KV_ENTRY_TAG_RE = /^(string|param|property|prop|setting|config|entry|campo|dato|field|var|meta)$/i;
  var XML_KV_CHILD_KEY_RE = /^(name|key|clave|codigo|code)$/i;
  var XML_KV_CHILD_VAL_RE = /^(value|val|valor)$/i;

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
    if (childEls.length === 2 && attrs.length === 0) {
      var keyEl = null;
      var valEl = null;
      for (var ce = 0; ce < 2; ce++) {
        var sub = childEls[ce];
        var subHasChildren = (sub.children || []).some(function (sc) { return sc.type === 'xml-element' || sc.embedded; });
        if (subHasChildren) return null;
        if (!keyEl && XML_KV_CHILD_KEY_RE.test(sub.tag)) keyEl = sub;
        else if (!valEl && XML_KV_CHILD_VAL_RE.test(sub.tag)) valEl = sub;
      }
      if (keyEl && valEl) {
        var ck = extractXmlPlainText(keyEl);
        if (ck) {
          var cv = extractXmlPlainText(valEl);
          return {
            mode: 'child-kv',
            key: ck,
            value: cv,
            keyAttr: null,
            valAttr: null,
            extraAttrs: [],
            linkedNodeIds: [elNode.id, keyEl.id, valEl.id],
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
              row[ck] = extractXmlPlainText(sub);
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
  }

  function compileJsonPathMatcher(query) {
    var q = query.trim();
    if (q.indexOf('..') !== -1) {
      var prop = q.split('..').pop();
      if (!prop) return function () { return false; };
      var suffixRe = new RegExp('(?:\\.|\\[")' + escapeRegex(prop) + '(?:"\\])?(?:\\[\\d+\\])?$');
      return function (nodePath) { return suffixRe.test(nodePath); };
    }
    var rxStr = '^' + escapeRegex(q).replace(/\\\[\\\*\\\]/g, '\\[\\d+\\]').replace(/\\\*/g, '[^.\\[]+') + '$';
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
      var rxStr = '(?:^|/)' + escapeRegex(target).replace(/\\\[\\\*\\\]/g, '(?:\\[\\d+\\])?') + '$';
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

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
