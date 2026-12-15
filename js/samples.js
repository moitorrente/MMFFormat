(function (global) {
  'use strict';

  var MMF = (global.MMF = global.MMF || {});

  MMF.samples = [
    {
      id: 'mixed-full',
      name: '1. Traza Mixta Completa (SOAP + JSON + CDATA + Base64)',
      description: 'Log + HTTP + SOAP XML con JSON escapado, CDATA, URL-encoded y Base64.',
      content: [
        '2026-12-15T18:42:11.342Z [INFO] traceId=8f92c1b4-3a19-4c77-9b10-55e2100a19e2 service=checkout-gateway durationMs=184',
        'POST https://api.pagos.internal/v2/orders/sync?channel=web&currency=EUR&retry=0 HTTP/1.1',
        'Content-Type: application/soap+xml; charset=utf-8',
        'X-Correlation-ID: 8f92c1b4-3a19-4c77-9b10-55e2100a19e2',
        'X-Client-IP: 10.24.18.92',
        '',
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ord="http://pagos.internal/orders">',
        '  <soapenv:Header>',
        '    <ord:AuthContext token="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfODQyMSIsInJvbGUiOiJjaGVja291dC1zZXJ2aWNlIiwiaWF0IjoxNzY1ODIwNTAwfQ.dummysignature123" />',
        '  </soapenv:Header>',
        '  <soapenv:Body>',
        '    <ord:ProcessOrderRequest>',
        '      <ord:OrderId>ORD-2026-99412</ord:OrderId>',
        '      <ord:CustomerEmail>ana.garcia@ejemplo.es</ord:CustomerEmail>',
        '      <ord:PayloadEscaped>{&quot;orderTotal&quot;:149.95,&quot;currency&quot;:&quot;EUR&quot;,&quot;express&quot;:true,&quot;discount&quot;:null,&quot;items&quot;:[{&quot;sku&quot;:&quot;KB-MECH-01&quot;,&quot;qty&quot;:1,&quot;price&quot;:99.95},{&quot;sku&quot;:&quot;MS-WL-02&quot;,&quot;qty&quot;:2,&quot;price&quot;:25.00}]}</ord:PayloadEscaped>',
        '      <ord:AuditCdata><![CDATA[{"gateway":"stripe-eu","riskScore":12,"checks":["3ds","avs","cvc"],"meta":{"node":"eu-west-1a","attempt":1}}]]></ord:AuditCdata>',
        '      <ord:EncodedQuery>%7B%22utm_source%22%3A%22app_movil%22%2C%22coupon%22%3A%22INVIERNO26%22%7D</ord:EncodedQuery>',
        '      <ord:SignedManifestB64>eyJpc3N1ZXIiOiJwYWdvcy1jb3JlIiwic2lnbmVkQXQiOiIyMDI2LTEyLTE1VDE4OjQyOjExWiIsInZlcmlmaWVkIjp0cnVlfQ==</ord:SignedManifestB64>',
        '    </ord:ProcessOrderRequest>',
        '  </soapenv:Body>',
        '</soapenv:Envelope>'
      ].join('\n')
    },
    {
      id: 'json-complex',
      name: '2. Solo JSON Complejo (anidado + XML en string + tabla)',
      description: 'JSON con array de objetos para vista tabular, XML embebido y JSON doble-escapado.',
      content: JSON.stringify({
        timestamp: '2026-12-15T19:05:00.120Z',
        service: 'billing-engine',
        status: 'PARTIAL_OK',
        httpStatus: 207,
        requestId: 'c3d4e5f6-1122-4455-8899-aabbccddeeff',
        summary: {
          processed: 4,
          failed: 1,
          totalAmount: 1280.5
        },
        legacySoapResponse: '<AckResponse id="ACK-771"><Status code="200">ACCEPTED</Status><Timestamp>2026-12-15T19:05:00Z</Timestamp></AckResponse>',
        nestedConfigJson: '{"retries":3,"circuitBreaker":{"enabled":true,"threshold":0.5},"endpoint":"https://billing.internal/api"}',
        encodedNotesB64: 'PFJlcG9ydD48T2s+dHJ1ZTwvT2s+PE5vdGU+UmV2aXNpb24gY29tcGxldGFkYTwvTm90ZT48L1JlcG9ydD4=',
        invoices: [
          { invoiceId: 'INV-1001', customer: 'Norte Logistics SL', amount: 450.0, paid: true, region: 'ES-MD', error: null },
          { invoiceId: 'INV-1002', customer: 'Sur Retail SA', amount: 310.25, paid: true, region: 'ES-AN', error: null },
          { invoiceId: 'INV-1003', customer: 'Costa Tech', amount: 520.25, paid: false, region: 'ES-VC', error: 'TIMEOUT_BANK' },
          { invoiceId: 'INV-1004', customer: 'Centro Cloud', amount: 0.0, paid: true, region: 'ES-CL', error: '' }
        ]
      })
    },
    {
      id: 'xml-soap',
      name: '3. Solo XML / SOAP (elementos repetidos + atributos + CDATA)',
      description: 'Documento XML con namespaces, lista repetida exportable a CSV y CDATA.',
      content:
        '<?xml version="1.0" encoding="UTF-8"?><CatalogSync xmlns="http://erp.internal/catalog" batchId="B-409" generatedAt="2026-12-15T17:10:00Z"><!-- Sincronizacion nocturna --><Products><Product sku="SKU-001" active="true"><Name>Monitor 27 4K</Name><Category>Hardware</Category><Stock>14</Stock><Price currency="EUR">349.00</Price></Product><Product sku="SKU-002" active="true"><Name>Teclado Mecanico</Name><Category>Perifericos</Category><Stock>42</Stock><Price currency="EUR">89.90</Price></Product><Product sku="SKU-003" active="false"><Name>Base USB-C Pro</Name><Category>Accesorios</Category><Stock>0</Stock><Price currency="EUR">59.50</Price></Product></Products><SummaryJson><![CDATA[{"warehouse":"MAD-02","updatedBy":"sync-daemon","warnings":[]}]]></SummaryJson></CatalogSync>'
    },
    {
      id: 'http-req-res',
      name: '4. Request + Response HTTP (ideal para Comparar / Diff)',
      description: 'Petición y respuesta HTTP seguidas para probar auto-división en modo Diff.',
      content: [
        '>>> REQUEST 2026-12-15T18:00:01.010Z',
        'POST /api/v1/customers/profile HTTP/1.1',
        'Host: crm.internal',
        'Content-Type: application/json',
        'X-Request-ID: req-1111-aaaa',
        '',
        '{"customerId":"CUST-501","email":"carlos@empresa.com","tier":"SILVER","preferences":{"newsletter":true,"sms":false},"tags":["vip","b2b"]}',
        '',
        '<<< RESPONSE 2026-12-15T18:00:01.145Z (135ms)',
        'HTTP/1.1 200 OK',
        'Content-Type: application/json',
        'X-Request-ID: req-1111-aaaa',
        '',
        '{"customerId":"CUST-501","email":"carlos@empresa.com","tier":"GOLD","preferences":{"newsletter":true,"sms":true},"tags":["vip","b2b","renewed"],"updatedAt":"2026-12-15T18:00:01.140Z"}'
      ].join('\n')
    },
    {
      id: 'malformed-truncated',
      name: '5. Traza Truncada / Con Errores (tolerancia best-effort)',
      description: 'Contiene & sin escapar, etiqueta sin cerrar, coma final JSON, comillas simples y corte abrupto.',
      content: [
        '2026-12-15T18:55:44.901Z [ERROR] traceId=err-9981-44af exception=UpstreamTimeoutException message="Fallo al invocar proveedor"',
        '<OrderNotification id="N-55">',
        '  <Title>Acme & Partners S.L.</Title>',
        '  <UnclosedMeta>',
        '  <Details>{"status":\'FAILED\', "retryable":true, "attempts":3,}</Details>',
        '  <TruncatedPayload>{"items":[{"id":1,"name":"Producto A"},{"id":2,"name":"Corte abrup'
      ].join('\n')
    },
    {
      id: 'qs-kv-logs',
      name: '6. Logs + Query Strings + Pares Clave=Valor',
      description: 'Trazas de acceso con URLs, query parameters codificados y pares clave=valor.',
      content: [
        '2026-12-15 19:12:03.102 WARN  [http-nio-8080-exec-4] requestId=77a1b2c3 status=429 clientIp=192.168.10.44 latencyMs=412 url=https://auth.internal/oauth/authorize?response_type=code&client_id=portal-web&redirect_uri=https%3A%2F%2Fapp.ejemplo.es%2Fcallback&scope=openid%20profile&state=%7B%22nonce%22%3A%22xyz987%22%2C%22lang%22%3A%22es%22%7D',
        '2026-12-15 19:12:03.520 ERROR [http-nio-8080-exec-4] requestId=77a1b2c3 errorCode=RATE_LIMIT_EXCEEDED retryAfter=30 payload={"error":"too_many_requests","limit":100,"windowSec":60}'
      ].join('\n')
    }
  ];
})(window);
