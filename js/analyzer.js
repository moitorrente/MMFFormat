(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  /**
   * Deep analysis engine:
   * - Summary & embedded blocks
   * - Automatic entity extraction (Errors, Timestamps, IDs, Network, Tokens/JWT)
   * - Dataset detection (tabular JSON object arrays & repeated XML elements + CSV export)
   * - Key/Tag frequencies, type distribution, null/empty audit, inferred schema tree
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
            warningCount: 0,
            embeddedList: [],
            base64List: []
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
          datasets: [],
          frequencies: {
            keys: [],
            types: [],
            nulls: []
          },
          schema: []
        };
      }

      var embeddedList = [];
      var base64List = [];
      var keyCounts = {};
      var typeCounts = {};
      var nulls = [];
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

      function incType(t) {
        typeCounts[t] = (typeCounts[t] || 0) + 1;
      }

      function incKey(k) {
        if (!k) return;
        keyCounts[k] = (keyCounts[k] || 0) + 1;
      }

      // Scan all indexed nodes
      var nodes = traceAst.allNodes || [];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];

        if (n.type === 'embedded-block') {
          embeddedList.push({
            nodeId: n.id,
            format: n.format,
            encoding: n.encoding,
            path: n.hybridPath,
            isBase64: !!n.isBase64Decoded
          });
          continue;
        }

        if (n.base64Candidate) {
          base64List.push({
            nodeId: n.id,
            decodedKind: n.base64Candidate.decodedKind,
            path: n.hybridPath,
            length: n.base64Candidate.raw.length
          });
        }

        if (n.type === 'json-object') incType('Object');
        else if (n.type === 'json-array') {
          incType('Array');
          extractJsonDataset(n, datasets);
        } else if (n.type === 'json-entry') {
          incKey(n.key);
          inspectKeyValueForEntities(n.key, n.valueNode, n.id, n.hybridPath);
        } else if (n.type === 'json-string') {
          incType('String');
          if (n.value === '') {
            nulls.push({ nodeId: n.id, path: n.hybridPath, reason: 'String vacío ""' });
          }
          scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'json-number') {
          incType('Number');
        } else if (n.type === 'json-boolean') {
          incType('Boolean');
        } else if (n.type === 'json-null') {
          incType('Null');
          nulls.push({ nodeId: n.id, path: n.hybridPath, reason: 'null' });
        } else if (n.type === 'xml-element') {
          incType('XML Element');
          incKey(n.tag);
          if (/fault|error|exception/i.test(n.tag)) {
            addExt(extErrors, 'err', 'XML <' + n.tag + '>', extractXmlPlainText(n) || '<' + n.tag + '>', n.id, n.hybridPath);
          }
          extractXmlDatasets(n, datasets);
          if ((!n.children || n.children.length === 0) && (!n.attributes || n.attributes.length === 0)) {
            nulls.push({ nodeId: n.id, path: n.hybridPath, reason: 'Elemento XML vacío' });
          }
        } else if (n.type === 'xml-attr') {
          incType('XML Attr');
          incKey('@' + n.name);
          if (n.value === '') {
            nulls.push({ nodeId: n.id, path: n.hybridPath, reason: 'Atributo vacío' });
          } else {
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
          incKey(n.name);
          scanFreeStringEntities(n.value, n.id, n.hybridPath);
        } else if (n.type === 'log-line') {
          if (n.timestamp) addExt(extTimestamps, 'ts', 'Log Timestamp', n.timestamp, n.id, n.hybridPath);
          if (n.level && /^(ERROR|FATAL|WARN)/i.test(n.level)) {
            addExt(extErrors, 'err', 'Log ' + n.level.toUpperCase(), MMF.truncate(n.text, 90), n.id, n.hybridPath);
          }
          scanFreeStringEntities(n.text, n.id, n.hybridPath);
        } else if (n.type === 'log-kv' || n.type === 'query-param' || n.type === 'kv-pair') {
          incKey(n.key);
          inspectKeyValueForEntities(n.key, { type: 'json-string', value: n.value }, n.id, n.hybridPath);
          if (n.type === 'kv-pair') scanFreeStringEntities(n.value, n.id, n.hybridPath);
        }
      }

      function inspectKeyValueForEntities(key, valNode, nodeId, path) {
        if (!valNode) return;
        var vStr = valNode.type === 'json-string' ? valNode.value : valNode.value !== undefined ? String(valNode.value) : '';
        if (!vStr) return;

        if (/^(error|err|exception|fault|errorCode|errorMessage|failure)$/i.test(key) && vStr !== 'null' && vStr !== 'false' && vStr !== '0') {
          addExt(extErrors, 'err', key, vStr, nodeId, path);
        }
        if (/^(status|httpStatus|statusCode)$/i.test(key)) {
          var num = Number(vStr);
          if (!isNaN(num) && num >= 400) {
            addExt(extErrors, 'err', key + ' ' + num, vStr, nodeId, path);
          }
        }
        if (/latency|duration|elapsed|timeMs/i.test(key)) {
          addExt(extTimestamps, 'ts', key, vStr + (/ms$/i.test(key) && !/ms$/i.test(vStr) ? ' ms' : ''), nodeId, path);
        }
        if (/^(traceId|requestId|correlationId|orderId|customerId|invoiceId|batchId|sku|sessionId|userId)$/i.test(key)) {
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

      // Build sorted key frequencies
      var totalKeyOcc = 0;
      var keyArr = Object.keys(keyCounts).map(function (k) {
        totalKeyOcc += keyCounts[k];
        return { key: k, count: keyCounts[k] };
      });
      keyArr.sort(function (a, b) {
        return b.count - a.count || a.key.localeCompare(b.key);
      });
      for (var kIdx = 0; kIdx < keyArr.length; kIdx++) {
        keyArr[kIdx].pct = totalKeyOcc > 0 ? Math.round((keyArr[kIdx].count / totalKeyOcc) * 1000) / 10 : 0;
      }

      // Type distribution
      var totalTypes = 0;
      var typeArr = Object.keys(typeCounts).map(function (t) {
        totalTypes += typeCounts[t];
        return { type: t, count: typeCounts[t] };
      });
      typeArr.sort(function (a, b) {
        return b.count - a.count;
      });
      for (var tIdx = 0; tIdx < typeArr.length; tIdx++) {
        typeArr[tIdx].pct = totalTypes > 0 ? Math.round((typeArr[tIdx].count / totalTypes) * 1000) / 10 : 0;
      }

      // Lazy schema tree inference (only computed if accessed)
      var _cachedSchema = null;
      var fieldData = this.extractFieldPairs(traceAst);
      var formatCounts = {
        xml: traceAst.stats.xmlCount || 0,
        json: traceAst.stats.jsonCount || 0,
        httpLog: (traceAst.stats.httpCount || 0) + (traceAst.stats.logCount || 0) + (traceAst.stats.kvCount || 0)
      };
      for (var ebIdx = 0; ebIdx < embeddedList.length; ebIdx++) {
        if (!embeddedList[ebIdx].isBase64) {
          if (embeddedList[ebIdx].format === 'xml') formatCounts.xml += 1;
          else if (embeddedList[ebIdx].format === 'json') formatCounts.json += 1;
        }
      }

      var result = {
        summary: {
          detectedFormat: traceAst.detectedFormat,
          bytes: traceAst.stats.bytes,
          lines: traceAst.stats.lines,
          nodeCount: traceAst.stats.nodeCount,
          maxDepth: traceAst.stats.maxDepth,
          embeddedCount: embeddedList.length,
          base64Count: base64List.length,
          warningCount: (traceAst.warnings || []).length,
          embeddedList: embeddedList,
          base64List: base64List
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
        datasets: datasets,
        frequencies: {
          keys: keyArr.slice(0, 40),
          types: typeArr,
          nulls: nulls.slice(0, 100)
        }
      };
      Object.defineProperty(result, 'schema', {
        enumerable: true,
        configurable: true,
        get: function () {
          if (_cachedSchema === null) {
            _cachedSchema = inferTraceSchema(traceAst);
          }
          return _cachedSchema;
        }
      });
      return result;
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

    datasetToCsv: function (dataset) {
      if (!dataset || !dataset.columns) return '';
      var header = dataset.columns.map(MMF.csvEscape).join(',');
      var rows = dataset.rows.map(function (row) {
        return dataset.columns
          .map(function (col) {
            return MMF.csvEscape(row[col]);
          })
          .join(',');
      });
      return '\uFEFF' + [header].concat(rows).join('\r\n');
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
    for (var r = 0; r < objItems.length; r++) {
      var row = {};
      var entries = objItems[r].entries || [];
      for (var e = 0; e < entries.length; e++) {
        var k = entries[e].key;
        if (!colSet[k]) {
          colSet[k] = true;
          columns.push(k);
        }
        row[k] = flattenJsonScalar(entries[e].valueNode);
      }
      rows.push(row);
    }
    if (columns.length === 0) return;

    datasets.push({
      id: 'ds_' + arrNode.id,
      title: 'JSON ' + (arrNode.jsonPath || '$') + ' (' + rows.length + ' filas)',
      sourcePath: arrNode.hybridPath || arrNode.jsonPath || '$',
      nodeId: arrNode.id,
      columns: columns,
      rows: rows
    });
  }

  function flattenJsonScalar(vNode) {
    if (!vNode) return '';
    if (vNode.type === 'json-null') return null;
    if (vNode.type === 'json-string' || vNode.type === 'json-number' || vNode.type === 'json-boolean') return vNode.value;
    if (vNode.type === 'json-array') return '[Array(' + (vNode.items ? vNode.items.length : 0) + ')]';
    if (vNode.type === 'json-object') return '{Object(' + (vNode.entries ? vNode.entries.length : 0) + ')}';
    return '';
  }

  function extractXmlDatasets(elNode, datasets) {
    if (!elNode || !elNode.children || elNode.children.length < 2) return;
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
      if (list.length < 2) continue;

      var colSet = {};
      var columns = [];
      var rows = [];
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
        rows.push(row);
      }
      if (columns.length > 0) {
        datasets.push({
          id: 'ds_' + elNode.id + '_' + tag,
          title: 'XML <' + tag + '> (' + rows.length + ' filas)',
          sourcePath: elNode.hybridPath + '/' + tag,
          nodeId: list[0].id,
          columns: columns,
          rows: rows
        });
      }
    }
  }

  function inferTraceSchema(traceAst) {
    var schemas = [];
    var segs = traceAst.segments || [];
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      if (seg.type === 'json-block' && seg.ast) {
        schemas.push({
          label: 'Bloque JSON #' + (i + 1),
          nodeId: seg.id,
          tree: inferJsonSchemaNode(seg.ast, '$')
        });
      } else if (seg.type === 'xml-block') {
        for (var r = 0; r < seg.rootNodes.length; r++) {
          if (seg.rootNodes[r].type === 'xml-element') {
            schemas.push({
              label: 'XML <' + seg.rootNodes[r].tag + '>',
              nodeId: seg.rootNodes[r].id,
              tree: inferXmlSchemaNode(seg.rootNodes[r])
            });
          }
        }
      }
    }
    return schemas;
  }

  function inferJsonSchemaNode(node, name) {
    if (!node) return { name: name, types: ['null'], children: [] };
    if (node.type === 'json-object') {
      var kids = (node.entries || []).map(function (e) {
        var s = inferJsonSchemaNode(e.valueNode, e.key);
        s.nodeId = e.id;
        return s;
      });
      return { name: name, types: ['object'], nodeId: node.id, children: kids };
    }
    if (node.type === 'json-array') {
      var mergedKids = {};
      var itemTypes = {};
      var items = node.items || [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var sub = inferJsonSchemaNode(it, '[]');
        for (var t = 0; t < sub.types.length; t++) itemTypes[sub.types[t]] = true;
        if (sub.children) {
          for (var c = 0; c < sub.children.length; c++) {
            var ch = sub.children[c];
            if (!mergedKids[ch.name]) {
              mergedKids[ch.name] = { name: ch.name, typesMap: {}, count: 0, children: ch.children || [], nodeId: ch.nodeId };
            }
            mergedKids[ch.name].count += 1;
            for (var ct = 0; ct < ch.types.length; ct++) mergedKids[ch.name].typesMap[ch.types[ct]] = true;
          }
        }
      }
      var mergedList = Object.keys(mergedKids).map(function (k) {
        var mk = mergedKids[k];
        return {
          name: mk.name,
          types: Object.keys(mk.typesMap),
          optional: mk.count < items.length,
          nodeId: mk.nodeId,
          children: mk.children
        };
      });
      return {
        name: name,
        types: ['array<' + (Object.keys(itemTypes).join('|') || 'empty') + '>'],
        nodeId: node.id,
        children: mergedList
      };
    }
    var simpleType = node.type ? node.type.replace('json-', '') : 'unknown';
    var hasEmb = node.embedded ? ' (+' + node.embedded.format.toUpperCase() + ')' : '';
    return { name: name, types: [simpleType + hasEmb], nodeId: node.id, children: [] };
  }

  function inferXmlSchemaNode(el) {
    var childrenMap = {};
    var order = [];
    if (el.attributes) {
      for (var a = 0; a < el.attributes.length; a++) {
        var an = '@' + el.attributes[a].name;
        childrenMap[an] = { name: an, types: ['attr'], count: 1, nodeId: el.attributes[a].id, children: [] };
        order.push(an);
      }
    }
    if (el.children) {
      for (var c = 0; c < el.children.length; c++) {
        var ch = el.children[c];
        if (ch.type === 'xml-element') {
          if (!childrenMap[ch.tag]) {
            childrenMap[ch.tag] = inferXmlSchemaNode(ch);
            childrenMap[ch.tag].count = 1;
            order.push(ch.tag);
          } else {
            childrenMap[ch.tag].count += 1;
            childrenMap[ch.tag].repeated = true;
          }
        } else if ((ch.type === 'xml-text' || ch.type === 'xml-cdata') && ch.embedded) {
          var embName = '[' + ch.embedded.format.toUpperCase() + ' embebido]';
          if (!childrenMap[embName]) {
            childrenMap[embName] = {
              name: embName,
              types: [ch.embedded.format],
              nodeId: ch.embedded.id,
              children: ch.embedded.ast ? inferJsonSchemaNode(ch.embedded.ast, '$').children : []
            };
            order.push(embName);
          }
        }
      }
    }
    return {
      name: '<' + el.tag + '>',
      types: ['element'],
      nodeId: el.id,
      children: order.map(function (k) {
        return childrenMap[k];
      })
    };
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
