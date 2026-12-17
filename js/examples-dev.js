(function (global) {
  'use strict';

  var DEV_EXAMPLES = [
    {
      label: 'SQL + Parámetros (Hibernate)',
      desc: 'Query con JOIN, placeholders ? y binding parameter',
      content: [
        "SELECT p.id, p.referencia, c.nombre, p.importe_total, p.estado FROM pedidos p INNER JOIN clientes c ON c.id = p.cliente_id WHERE c.pais = ? AND p.estado IN (?, ?) AND p.importe_total >= ? ORDER BY p.fecha_creacion DESC LIMIT 20;",
        'binding parameter [1] as [VARCHAR] - [ES]',
        'binding parameter [2] as [VARCHAR] - [PENDIENTE]',
        'binding parameter [3] as [VARCHAR] - [PROCESANDO]',
        'binding parameter [4] as [DECIMAL] - [49.90]'
      ].join('\n')
    },
    {
      label: 'Stack Trace Java (Caused by)',
      desc: 'Excepción encadenada con frames propios y de framework',
      content: [
        'com.empresa.pedidos.service.OrderProcessingException: No se pudo confirmar el pedido PED-2026-008812',
        '\tat com.empresa.pedidos.service.OrderServiceImpl.confirmOrder(OrderServiceImpl.java:142)',
        '\tat com.empresa.pedidos.controller.OrderController.create(OrderController.java:68)',
        '\tat org.springframework.web.method.support.InvocableHandlerMethod.doInvoke(InvocableHandlerMethod.java:205)',
        '\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:883)',
        '\tat java.base/java.lang.Thread.run(Thread.java:840)',
        'Caused by: java.sql.SQLTimeoutException: Query timed out after 3000 ms',
        '\tat com.empresa.pedidos.repository.StockJdbcRepo.reserveUnits(StockJdbcRepo.java:94)',
        '\tat org.hibernate.engine.jdbc.internal.StatementPreparerImpl.prepareStatement(StatementPreparerImpl.java:111)',
        '\t... 18 more'
      ].join('\n')
    },
    {
      label: 'NDJSON · Logs de microservicios',
      desc: 'Eventos JSON por línea agrupados en tabla única',
      content: [
        '{"ts":"2026-12-15T10:20:00.120Z","level":"INFO","service":"api-gateway","traceId":"7f3c9a1e-52b4-4d8a-9c11-0a6e2f4b8d90","message":"Petición recibida","meta":{"method":"POST","latencyMs":12}}',
        '{"ts":"2026-12-15T10:20:00.285Z","level":"INFO","service":"stock-ms","traceId":"7f3c9a1e-52b4-4d8a-9c11-0a6e2f4b8d90","message":"Reserva completada","meta":{"sku":"ART-001","latencyMs":165}}',
        '{"ts":"2026-12-15T10:20:03.290Z","level":"ERROR","service":"pagos-ms","traceId":"7f3c9a1e-52b4-4d8a-9c11-0a6e2f4b8d90","message":"Timeout en pasarela","meta":{"gateway":"stripe-eu","latencyMs":3005}}',
        '{"ts":"2026-12-15T10:20:03.410Z","level":"WARN","service":"pagos-ms","traceId":"7f3c9a1e-52b4-4d8a-9c11-0a6e2f4b8d90","message":"Reintento programado","meta":{"attempt":2,"latencyMs":120}}',
        '{"ts":"2026-12-15T10:20:03.690Z","level":"INFO","service":"pagos-ms","traceId":"7f3c9a1e-52b4-4d8a-9c11-0a6e2f4b8d90","message":"Cobro autorizado","meta":{"authCode":"AUTH-553201","latencyMs":280}}',
        '{"ts":"2026-12-15T10:20:03.710Z","level":"INFO","service":"pedidos-ms","traceId":"7f3c9a1e-52b4-4d8a-9c11-0a6e2f4b8d90","message":"Pedido confirmado","meta":{"orderId":"PED-8812","latencyMs":20}}'
      ].join('\n')
    },
    {
      label: 'CSV punto y coma (Excel)',
      desc: 'Columnas Rainbow CSV con comillas escapadas y Vista Tabular',
      content: [
        'id;cliente;email;departamento;importe;estado;fecha_operacion',
        '101;"García, Ana; Vip";ana.garcia@example.com;VENTAS_ONLINE;14.95;OK;2026-12-15T10:20:00Z',
        '102;"López ""Norte""";luis.lopez@example.com;FACTURACION_B2B;120.50;ERROR;2026-12-15T10:21:05Z',
        '103;Comercial Sur;sur@example.com;LOGISTICA_EXPRESS;9.99;OK;2026-12-15T10:22:10Z'
      ].join('\n')
    },
    {
      label: 'XML + CSV en CDATA + JSON embebido',
      desc: 'Traza XML con carga CSV CDATA y JSON escapado',
      content: [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<loteIntegracion id="LOT-2026-99">',
        '  <cabecera sistema="ERP-CORE" entorno="PRE" ip="10.24.18.92" />',
        '  <configJson>{&quot;reintentos&quot;:3,&quot;timeoutMs&quot;:2500,&quot;async&quot;:true}</configJson>',
        '  <movimientosCsv formato="csv" separador=";" cabecera="true"><![CDATA[',
        'idMovimiento;fecha;idProducto;tipo;cantidad;responsable',
        '1;2026-12-01;1;ENTRADA;50;marta.soler',
        '2;2026-12-01;2;ENTRADA;100;marta.soler',
        '3;2026-12-02;3;SALIDA;15;ana.garcia',
        ']]></movimientosCsv>',
        '</loteIntegracion>'
      ].join('\n')
    },
    {
      label: 'XML Copybook y BPM',
      desc: 'Campos type="FIELD" y lista AREA_VAR_BPM normalizada',
      content: [
        '<SERVICE>',
        '  <INPUT>',
        '    <element>',
        '      <_INDEJECUCION dec="0" dim="0" length="1" type="FIELD">S</_INDEJECUCION>',
        '      <_INDCOMERCIALIZACION dec="0" dim="0" length="1" type="FIELD">S</_INDCOMERCIALIZACION>',
        '      <_INDASESORAMIENTO dec="0" dim="0" length="1" type="FIELD">N</_INDASESORAMIENTO>',
        '      <_INDSERVICIO dec="0" dim="0" length="1" type="FIELD">C</_INDSERVICIO>',
        '    </element>',
        '  </INPUT>',
        '  <AREA_VAR_BPM><NAM_VAR>ID_TALK</NAM_VAR><AREA_VALUE_VAR><VALUE_VAR>PT_0002</VALUE_VAR></AREA_VALUE_VAR></AREA_VAR_BPM>',
        '  <AREA_VAR_BPM><NAM_VAR>ID_FONDOS_LST</NAM_VAR><AREA_VALUE_VAR><VALUE_VAR>F01</VALUE_VAR><VALUE_VAR>F02</VALUE_VAR></AREA_VALUE_VAR><IND_LST>true</IND_LST></AREA_VAR_BPM>',
        '</SERVICE>'
      ].join('\n')
    },
    {
      label: 'HTTP + Clave=Valor + JWT/Base64',
      desc: 'Cabecera HTTP, pares KV y tokens Base64/JWT',
      content: [
        '2026-12-15T18:42:11.342Z [INFO] traceId=8f92c1b4-3a19-4c77-9b10-55e2100a19e2 service=checkout-gw',
        'POST https://api.ejemplo.es/v2/orders?channel=web&currency=EUR HTTP/1.1',
        'Content-Type: application/json',
        'X-Client-IP: 10.24.18.92',
        '',
        'OPERACION = ALTA',
        ',SERVICIO = PEDIDOS',
        ',ENTORNO = PRE',
        '',
        '{"status":"OK","token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfODQyMSIsInJvbGUiOiJhZG1pbiJ9.dummysignature123","payloadB64":"eyJhcHByb3ZlZCI6dHJ1ZSwibGltaXQiOjUwMDB9"}'
      ].join('\n')
    },
    {
      label: 'Traza grande (~1.2 MB · Modo ligero)',
      desc: 'Genera 12.000 líneas (~1.25 MB) para probar paginación y Ctrl+F',
      content: function () {
        var lines = new Array(12000);
        for (var i = 0; i < 12000; i++) {
          var num = i + 1;
          if (num === 4500) {
            lines[i] = '2026-12-17T10:15:04.500Z [ERROR] [pagos-ms] code=ERR-OBJETIVO-9999 msg="Fallo puntual detectado en linea 4500"';
          } else {
            lines[i] = '2026-12-17T10:15:00.000Z [INFO] [worker-' + (num % 8) + '] trace=TRX-' + num + ' step=OK {"idx":' + num + ',"latMs":' + (num % 120) + '}';
          }
        }
        return lines.join('\n');
      }
    }
  ];

  function initDevExamples() {
    var doc = global.document;
    if (!doc) return;
    var headerRight = doc.querySelector('#pane-left .pane-header-right');
    var clearBtn = doc.getElementById('btn-clear');
    var inputEl = doc.getElementById('trace-input');
    if (!headerRight || !clearBtn || !inputEl) return;

    var wrap = doc.createElement('div');
    wrap.className = 'dropdown-wrap';
    wrap.id = 'dev-examples-dropdown';

    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-dev-examples';
    btn.className = 'btn btn-xs';
    btn.title = 'Cargar ejemplo (solo versión desarrollo)';
    btn.innerHTML = 'Ejemplos <span class="dropdown-caret">▾</span>';

    var menu = doc.createElement('div');
    menu.id = 'dev-examples-menu';
    menu.className = 'dropdown-menu dropdown-menu-right';
    menu.setAttribute('role', 'menu');
    menu.style.textTransform = 'none';
    menu.style.letterSpacing = '0';
    menu.style.fontWeight = '400';
    menu.style.minWidth = '245px';

    for (var i = 0; i < DEV_EXAMPLES.length; i++) {
      var ex = DEV_EXAMPLES[i];
      var item = doc.createElement('button');
      item.type = 'button';
      item.className = 'dropdown-item js-dev-example-item';
      item.setAttribute('data-example-idx', String(i));
      item.setAttribute('role', 'menuitem');
      item.innerHTML =
        '<span class="dropdown-item-title">' + escapeHtmlSimple(ex.label) + '</span>' +
        '<span style="font-size:11px;color:var(--text-muted)">' + escapeHtmlSimple(ex.desc) + '</span>';
      menu.appendChild(item);
    }

    wrap.appendChild(btn);
    wrap.appendChild(menu);
    headerRight.insertBefore(wrap, clearBtn);

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      menu.classList.toggle('is-open');
    });

    menu.addEventListener('click', function (e) {
      var target = e.target.closest('.js-dev-example-item');
      if (!target) return;
      var idx = parseInt(target.getAttribute('data-example-idx') || '-1', 10);
      var selected = DEV_EXAMPLES[idx];
      menu.classList.remove('is-open');
      if (!selected) return;
      inputEl.value = typeof selected.content === 'function' ? selected.content() : selected.content;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.scrollTop = 0;
    });

    doc.addEventListener('click', function (e) {
      if (!e.target.closest('#dev-examples-dropdown')) {
        menu.classList.remove('is-open');
      }
    });
  }

  function escapeHtmlSimple(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  if (global.document && global.document.readyState === 'loading') {
    global.document.addEventListener('DOMContentLoaded', initDevExamples);
  } else {
    initDevExamples();
  }
})(window);
