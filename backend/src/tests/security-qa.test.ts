import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import type { Socket } from 'node:net';
import type { Response } from 'express';
import { app } from '../server.js';
import { ApiController } from '../controllers/api.controller.js';
import {
  AuthenticatedRequest,
  createLoginRateLimiter,
  generateToken,
  KNOWN_USERS,
  optionalAuth,
  requireAuth,
  requireRole,
  securityHeaders,
  verifyToken,
} from '../middlewares/auth.middleware.js';
import { apiRouter } from '../routes/api.routes.js';
import { ingestionService } from '../services/ingestion.service.js';
import { ForecastingService } from '../services/forecasting.service.js';
import { db, MARATHON_CADENA_ID, SPARTA_CADENA_ID } from '../services/db.service.js';
import { config, isValidSupabaseServiceKey } from '../config/env.js';
import { UserRole } from '../types/index.js';

interface MockResponseState {
  statusCode: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

function createMockRes(): { res: Response; state: MockResponseState } {
  const state: MockResponseState = { statusCode: 200, body: {}, headers: {} };
  const mockObj = {
    status(code: number) {
      state.statusCode = code;
      return mockObj;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return mockObj;
    },
    json(payload: Record<string, unknown>) {
      state.body = payload;
      return mockObj;
    },
  };
  return { res: mockObj as unknown as Response, state };
}

function createMockReq(opts: {
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, string>;
  token?: string;
  ip?: string;
  originalUrl?: string;
}): AuthenticatedRequest {
  return {
    body: opts.body ?? {},
    params: opts.params ?? {},
    query: opts.query ?? {},
    ip: opts.ip ?? '127.0.0.1',
    secure: true,
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    originalUrl: opts.originalUrl ?? '/api/v1/qa',
  } as unknown as AuthenticatedRequest;
}

async function runProtected(
  req: AuthenticatedRequest,
  handler: (r: AuthenticatedRequest, s: Response) => Promise<unknown>,
  roles?: UserRole[]
): Promise<MockResponseState> {
  const { res, state } = createMockRes();
  let authorized = false;
  requireAuth(req, res, () => {
    if (roles) {
      requireRole(roles)(req, res, () => {
        authorized = true;
      });
    } else {
      authorized = true;
    }
  });
  if (authorized) {
    await handler(req, res);
  }
  return state;
}

interface InjectedResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  json: () => Record<string, unknown>;
}

function injectExpressRequest(opts: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<InjectedResponse> {
  return new Promise((resolve, reject) => {
    const bodyBuf = opts.body ? Buffer.from(opts.body, 'utf-8') : Buffer.alloc(0);
    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers || {})) {
      lowerHeaders[k.toLowerCase()] = v;
    }
    if (bodyBuf.length > 0 && !lowerHeaders['content-length']) {
      lowerHeaders['content-length'] = String(bodyBuf.length);
    }

    const mockSocket = Object.assign(new PassThrough(), {
      remoteAddress: '127.0.0.1',
      setTimeout() {},
      setNoDelay() {},
      setKeepAlive() {},
    }) as unknown as Socket;

    const req = new http.IncomingMessage(mockSocket);
    req.method = opts.method.toUpperCase();
    req.url = opts.url;
    req.headers = lowerHeaders;
    req.httpVersion = '1.1';
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    mockSocket.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.assignSocket(mockSocket);

    res.on('finish', () => {
      const rawHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        if (v !== undefined) rawHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      }
      const rawText = Buffer.concat(chunks).toString('utf-8');
      const sep = rawText.indexOf('\r\n\r\n');
      const bodyText = sep >= 0 ? rawText.slice(sep + 4) : rawText;
      resolve({
        status: res.statusCode,
        headers: rawHeaders,
        text: bodyText,
        json: () => JSON.parse(bodyText) as Record<string, unknown>,
      });
    });

    res.on('error', reject);
    app(req, res);
    process.nextTick(() => {
      if (bodyBuf.length > 0) req.push(bodyBuf);
      req.push(null);
    });
  });
}

describe('Batería QA Adversarial, Seguridad AppSec, Bordes y Estrés RNF-02', () => {
  const tokMarGer = generateToken(KNOWN_USERS['gerente@marathonsports.cl']);
  const tokMarTie = generateToken(KNOWN_USERS['tienda@marathonsports.cl']);
  const tokMarAdm = generateToken(KNOWN_USERS['admin@marathonsports.cl']);
  const tokSpaGer = generateToken(KNOWN_USERS['gerente@sparta.cl']);

  beforeEach(() => {
    db.resetMemoryForTests();
  });

  it('TC-SEC-01: Debe rechazar contraseña incorrecta en login con HTTP 401', async () => {
    const { res, state } = createMockRes();
    await ApiController.login(
      createMockReq({ body: { email: 'gerente@marathonsports.cl', password: 'WrongPassword!' } }),
      res
    );
    assert.strictEqual(state.statusCode, 401);
  });

  it('TC-SEC-02: Debe rechazar JWT expirado aunque tenga firma HS256 válida', () => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const pay = Buffer.from(
      JSON.stringify({ ...KNOWN_USERS['gerente@marathonsports.cl'], exp: 1000 })
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', config.jwtSecret)
      .update(`${hdr}.${pay}`)
      .digest('base64url');
    assert.strictEqual(verifyToken(`${hdr}.${pay}.${sig}`), null);
  });

  it('TC-SEC-03: Debe bloquear intento IDOR cross-tenant al aprobar orden de otra cadena (404)', async () => {
    const spaOrders = await db.getOrders(SPARTA_CADENA_ID);
    const targetId = spaOrders[0].id;
    const state = await runProtected(
      createMockReq({ token: tokMarGer, params: { id: targetId }, body: { estado: 'APROBADA' } }),
      ApiController.updateOrderStatus,
      ['GERENTE_OPERACIONES']
    );
    assert.strictEqual(state.statusCode, 404);
  });

  it('TC-SEC-04: Debe hacer cumplir matriz RBAC 403 (ADMIN_TI aprobar orden, ENCARGADO_TIENDA ingesta)', async () => {
    const marOrders = await db.getOrders(MARATHON_CADENA_ID);
    const s1 = await runProtected(
      createMockReq({ token: tokMarAdm, params: { id: marOrders[0].id }, body: { estado: 'APROBADA' } }),
      ApiController.updateOrderStatus,
      ['GERENTE_OPERACIONES']
    );
    const s2 = await runProtected(
      createMockReq({ token: tokMarTie, body: [] }),
      ApiController.ingestBatch,
      ['GERENTE_OPERACIONES', 'ADMIN_TI']
    );
    assert.strictEqual(s1.statusCode, 403);
    assert.strictEqual(s2.statusCode, 403);
  });

  it('TC-SEC-05: Debe exigir JWT y rol de tienda/gerencia en POST /api/v1/tienda/venta (401/403)', async () => {
    const unauth = await runProtected(
      createMockReq({ body: { sku_codigo: 'FUT-104', unidades: 1 }, originalUrl: '/api/v1/tienda/venta' }),
      ApiController.recordStoreSale,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    const adminBlocked = await runProtected(
      createMockReq({
        token: tokMarAdm,
        body: { sku_codigo: 'FUT-104', unidades: 1 },
        originalUrl: '/api/v1/tienda/venta',
      }),
      ApiController.recordStoreSale,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    assert.strictEqual(unauth.statusCode, 401);
    assert.strictEqual(adminBlocked.statusCode, 403);
  });

  it('TC-SEC-06: Debe inyectar cabeceras de seguridad HTTP (HSTS, nosniff, DENY, CSP, no-store)', () => {
    const req = createMockReq({});
    const { res, state } = createMockRes();
    let passed = false;
    securityHeaders(req, res, () => {
      passed = true;
    });
    assert.strictEqual(passed, true);
    assert.strictEqual(state.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(state.headers['x-frame-options'], 'DENY');
    assert.strictEqual(state.headers['cache-control'], 'no-store');
    assert.ok(state.headers['content-security-policy']?.includes("default-src 'none'"));
    assert.ok(state.headers['strict-transport-security']?.includes('max-age=31536000'));
  });

  it('TC-SEC-07: Debe limitar intentos consecutivos en login con HTTP 429 y Retry-After', () => {
    const limiter = createLoginRateLimiter({ windowMs: 60_000, maxAttempts: 3 });
    const statuses: number[] = [];
    let retryAfter = '';

    for (let i = 0; i < 4; i++) {
      const req = createMockReq({
        ip: '198.51.100.42',
        body: { email: 'gerente@marathonsports.cl' },
        originalUrl: '/api/v1/auth/login',
      });
      const { res, state } = createMockRes();
      let passed = false;
      limiter(req, res, () => {
        passed = true;
      });
      statuses.push(passed ? 200 : state.statusCode);
      if (state.headers['retry-after']) retryAfter = state.headers['retry-after'];
    }

    assert.deepStrictEqual(statuses, [200, 200, 200, 429]);
    assert.ok(Number(retryAfter) >= 1);
  });

  it('TC-BND-01: Debe rechazar horizonte predictivo fuera de rango (<2 y >8 semanas con 400)', async () => {
    const sLow = await runProtected(
      createMockReq({ token: tokMarGer, body: { horizonte_semanas: 1 } }),
      ApiController.runPredictions,
      ['GERENTE_OPERACIONES']
    );
    const sHigh = await runProtected(
      createMockReq({ token: tokMarGer, body: { horizonte_semanas: 9 } }),
      ApiController.runPredictions,
      ['GERENTE_OPERACIONES']
    );
    assert.strictEqual(sLow.statusCode, 400);
    assert.strictEqual(sHigh.statusCode, 400);
  });

  it('TC-BND-02: Debe impedir sobreventa superior al stock disponible (HTTP 422)', async () => {
    const state = await runProtected(
      createMockReq({ token: tokMarTie, body: { sku_codigo: 'RUN-001', unidades: 999 } }),
      ApiController.recordStoreSale,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    assert.strictEqual(state.statusCode, 422);
  });

  it('TC-BND-03: Debe garantizar idempotencia en doble aprobación (HTTP 409, sin duplicar stock_transito)', async () => {
    const created = await db.createOrder(MARATHON_CADENA_ID, {
      skuCodigo: 'FUT-104',
      sucursalId: 'SUC-02',
      cantidadSugerida: 15,
      eventoEstacional: 'Prueba QA Idempotencia',
    });
    const invBefore = (await db.getInventory(MARATHON_CADENA_ID, 'SUC-02')).find(
      (i) => i.sku_codigo === 'FUT-104'
    );
    const transitBefore = invBefore?.stock_transito ?? 0;

    const first = await runProtected(
      createMockReq({ token: tokMarGer, params: { id: created.id }, body: { estado: 'APROBADA' } }),
      ApiController.updateOrderStatus,
      ['GERENTE_OPERACIONES']
    );
    const second = await runProtected(
      createMockReq({ token: tokMarGer, params: { id: created.id }, body: { estado: 'APROBADA' } }),
      ApiController.updateOrderStatus,
      ['GERENTE_OPERACIONES']
    );
    const invAfter = (await db.getInventory(MARATHON_CADENA_ID, 'SUC-02')).find(
      (i) => i.sku_codigo === 'FUT-104'
    );
    const delta = (invAfter?.stock_transito ?? 0) - transitBefore;

    assert.strictEqual(first.statusCode, 200);
    assert.strictEqual(second.statusCode, 409);
    assert.strictEqual(delta, 15);
  });

  it('TC-ING-01: CSV sin filas de datos debe devolver HTTP 400 Bad Request', async () => {
    const state = await runProtected(
      createMockReq({ token: tokMarAdm, body: { csv_text: 'sku_codigo,nombre\n' } }),
      ApiController.ingestBatch,
      ['GERENTE_OPERACIONES', 'ADMIN_TI']
    );
    assert.strictEqual(state.statusCode, 400);
  });

  it('TC-ING-02: Fila CSV truncada debe registrarse explícitamente en errors[]', () => {
    const csv = [
      'sku_codigo,nombre,disciplina,talla,sucursal_codigo,fecha,unidades_vendidas,stock_actual,stock_minimo,precio_unitario',
      'RUN-001,Nike Vaporfly 3,RUNNING,42,SUC-01,2026-12-02,4,3,8,189990',
      'TRUNC-01,Fila Incompleta,RUNNING',
    ].join('\n');
    const result = ingestionService.parseCSV(csv, 'trunc.csv');
    assert.strictEqual(result.totalRecords, 2);
    assert.strictEqual(result.validRecords, 1);
    assert.strictEqual(result.failedRecords, 1);
    assert.strictEqual(result.errors.length, 1);
    assert.strictEqual(result.errors[0].row, 2);
  });

  it('TC-ING-03: Parser CSV debe respetar RFC 4180 (comas dentro de comillas dobles)', () => {
    const csv = [
      'sku_codigo,nombre,disciplina,talla,sucursal_codigo,fecha,unidades_vendidas,stock_actual,stock_minimo,precio_unitario',
      'Q-001,"Zapatilla Pro, Edición Especial",RUNNING,42,SUC-01,2026-12-02,4,3,8,189990',
    ].join('\n');
    const result = ingestionService.parseCSV(csv, 'quoted.csv');
    assert.strictEqual(result.validRecords, 1);
    assert.strictEqual(result.failedRecords, 0);
    assert.strictEqual(result.validRows[0].nombre, 'Zapatilla Pro, Edición Especial');
  });

  it('TC-QUE-01: Cola asíncrona >50 filas (202) persiste las 60 filas y mantiene aislamiento multi-tenant', async () => {
    const rows60 = Array.from({ length: 60 }, (_, idx) => ({
      sku_codigo: `QA-BULK-${idx}`,
      nombre: `Producto Bulk ${idx}`,
      disciplina: 'RUNNING',
      talla: 'M',
      sucursal_codigo: 'SUC-01',
      fecha: '2026-12-02',
      unidades_vendidas: 2,
      stock_actual: 10,
      stock_minimo: 5,
      precio_unitario: 25000,
    }));

    const enqueue = await runProtected(
      createMockReq({ token: tokMarAdm, body: rows60 }),
      ApiController.ingestBatch,
      ['GERENTE_OPERACIONES', 'ADMIN_TI']
    );
    assert.strictEqual(enqueue.statusCode, 202);
    const jobId = String((enqueue.body.data as { job_id: string }).job_id);

    await new Promise((resolve) => setTimeout(resolve, 60));

    const own = await runProtected(
      createMockReq({ token: tokMarAdm, params: { id: jobId } }),
      ApiController.getJobStatus
    );
    const otherTenant = await runProtected(
      createMockReq({ token: tokSpaGer, params: { id: jobId } }),
      ApiController.getJobStatus
    );

    const jobData = own.body.data as { estado: string; registrosProcesados: number };
    assert.strictEqual(jobData.estado, 'COMPLETADO');
    assert.strictEqual(jobData.registrosProcesados, 60);
    assert.strictEqual(otherTenant.statusCode, 404);

    // Verificar que realmente se persistieron las 60 filas (no truncadas a 50)
    const inv = await db.getInventory(MARATHON_CADENA_ID, 'SUC-01');
    const bulkCount = inv.filter((i) => i.sku_codigo.startsWith('QA-BULK-')).length;
    assert.strictEqual(bulkCount, 60);
  });

  it('TC-PERF-01: Estrés RNF-02 para 500, 1.000 y 2.000 SKUs (< 3.000 ms)', () => {
    const f = new ForecastingService();
    const bench = (n: number) => {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        f.calculateSKUForecast({
          skuCodigo: `P-${i}`,
          nombre: `SKU ${i}`,
          disciplina: 'RUNNING',
          sucursalId: 'SUC-01',
          leadTimeDias: 3,
          stockActual: 5,
          ventasHistoricasSemanales: [12, 14, 16, 18, 20, 22],
          horizonteSemanas: 8,
        });
      }
      return performance.now() - t0;
    };

    const t500 = bench(500);
    const t1000 = bench(1000);
    const t2000 = bench(2000);

    assert.ok(t500 < 3000, `500 SKUs excedió 3000ms: ${t500.toFixed(2)}ms`);
    assert.ok(t1000 < 3000, `1000 SKUs excedió 3000ms: ${t1000.toFixed(2)}ms`);
    assert.ok(t2000 < 3000, `2000 SKUs excedió 3000ms: ${t2000.toFixed(2)}ms`);
  });

  it('TC-RT-01: Pila real Express monta requireAuth+requireRole en /tienda/venta y rate limiter en /auth/login', () => {
    const stack = (
      apiRouter as unknown as {
        stack: Array<{
          route?: { path: string; methods: Record<string, boolean>; stack: Array<{ name: string }> };
        }>;
      }
    ).stack;
    const saleLayer = stack.find((l) => l.route?.path === '/tienda/venta' && l.route.methods.post);
    const loginLayer = stack.find((l) => l.route?.path === '/auth/login' && l.route.methods.post);

    assert.ok(saleLayer?.route);
    assert.ok(saleLayer.route.stack.some((h) => h.name === 'requireAuth'));
    assert.ok(saleLayer.route.stack.length >= 3);
    assert.ok(loginLayer?.route);
    assert.ok(loginLayer.route.stack.length >= 2);
  });

  it('TC-RT-02: POST /tienda/venta debe rechazar ventas de 0 unidades con HTTP 400', async () => {
    const state = await runProtected(
      createMockReq({ token: tokMarTie, body: { sku_codigo: 'RUN-001', unidades: 0 } }),
      ApiController.recordStoreSale,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    assert.strictEqual(state.statusCode, 400);
  });

  it('TC-RT-03: Rate limiter debe resistir spoofing de cabecera X-Forwarded-For', () => {
    const limiter = createLoginRateLimiter({ windowMs: 60_000, maxAttempts: 2 });
    let allowed = 0;

    for (let i = 0; i < 5; i++) {
      const req = {
        ip: '203.0.113.10',
        body: { email: 'gerente@marathonsports.cl' },
        headers: { 'x-forwarded-for': `10.0.0.${i + 1}` },
        originalUrl: '/api/v1/auth/login',
      } as unknown as AuthenticatedRequest;
      const { res } = createMockRes();
      limiter(req, res, () => {
        allowed++;
      });
    }

    assert.strictEqual(allowed, 2);
  });

  it('TC-RT-04: optionalAuth debe exigir Bearer JWT (401) cuando ALLOW_PUBLIC_DEMO_READ=false', () => {
    const prev = process.env.ALLOW_PUBLIC_DEMO_READ;
    process.env.ALLOW_PUBLIC_DEMO_READ = 'false';
    try {
      const req = createMockReq({ originalUrl: '/api/v1/auditoria/empleados' });
      const { res, state } = createMockRes();
      let passed = false;
      optionalAuth(req, res, () => {
        passed = true;
      });
      assert.strictEqual(passed, false);
      assert.strictEqual(state.statusCode, 401);
    } finally {
      if (prev === undefined) delete process.env.ALLOW_PUBLIC_DEMO_READ;
      else process.env.ALLOW_PUBLIC_DEMO_READ = prev;
    }
  });

  it('TC-RT-05: Parser CSV RFC 4180 debe soportar BOM, ";", comillas escapadas y saltos de línea internos', () => {
    const csv =
      '\uFEFFsku_codigo;nombre;disciplina;talla;sucursal_codigo;fecha;unidades_vendidas;stock_actual;stock_minimo;precio_unitario\r\n' +
      'Q-002;"Polera ""Pro; Elite""\nEdición 2026";FITNESS;M;SUC-01;2026-12-02;3;15;5;29990';
    const result = ingestionService.parseCSV(csv, 'rfc4180_multi.csv');
    assert.strictEqual(result.totalRecords, 1);
    assert.strictEqual(result.validRecords, 1);
    assert.strictEqual(result.failedRecords, 0);
    assert.strictEqual(result.validRows[0].nombre, 'Polera "Pro; Elite"\nEdición 2026');
  });

  // === NUEVOS CONTROLES RONDA 4 ===
  it('TC-R4-01: optionalAuth debe responder 401 ante Bearer inválido o expirado (nunca caer a Marathon)', () => {
    const req = createMockReq({ token: 'aaa.bbb.ccc', originalUrl: '/api/v1/inventario' });
    const { res, state } = createMockRes();
    let passed = false;
    optionalAuth(req, res, () => {
      passed = true;
    });
    assert.strictEqual(passed, false);
    assert.strictEqual(state.statusCode, 401);
  });

  it('TC-R4-02: verifyToken debe rechazar JWT sin claim exp aunque tenga firma HS256 válida', () => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const pay = Buffer.from(JSON.stringify(KNOWN_USERS['gerente@marathonsports.cl'])).toString('base64url');
    const sig = crypto
      .createHmac('sha256', config.jwtSecret)
      .update(`${hdr}.${pay}`)
      .digest('base64url');
    assert.strictEqual(verifyToken(`${hdr}.${pay}.${sig}`), null);
  });

  it('TC-R4-03: ENCARGADO_TIENDA (SUC-01) recibe 403 al intentar operar en otra sucursal (SUC-02)', async () => {
    const saleOther = await runProtected(
      createMockReq({ token: tokMarTie, body: { sku_codigo: 'FUT-104', unidades: 1, sucursal_id: 'SUC-02' } }),
      ApiController.recordStoreSale,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    const adjOther = await runProtected(
      createMockReq({
        token: tokMarTie,
        params: { sku: 'FUT-104' },
        body: { stock_actual: 20, sucursal_id: 'SUC-02' },
      }),
      ApiController.adjustStoreCount,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    const ordOther = await runProtected(
      createMockReq({
        token: tokMarTie,
        body: { sku_codigo: 'FUT-104', cantidad_sugerida: 10, sucursal_id: 'SUC-02' },
      }),
      ApiController.createOrder,
      ['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']
    );
    assert.strictEqual(saleOther.statusCode, 403);
    assert.strictEqual(adjOther.statusCode, 403);
    assert.strictEqual(ordOther.statusCode, 403);
  });

  it('TC-R4-04: POST /auditoria/empleados bloquea a ENCARGADO_TIENDA (403) y fuerza identidad del JWT', async () => {
    const denied = await runProtected(
      createMockReq({
        token: tokMarTie,
        body: { tipo_gestion: 'Prueba', detalle: 'Intento no autorizado' },
      }),
      ApiController.createEmployeeAuditLog,
      ['GERENTE_OPERACIONES', 'ADMIN_TI']
    );
    assert.strictEqual(denied.statusCode, 403);

    const allowed = await runProtected(
      createMockReq({
        token: tokMarGer,
        body: {
          tipo_gestion: 'Revisión Operativa',
          detalle: 'Cierre verificado',
          empleado: 'Falsificado',
          rol: 'ADMIN_TI',
        },
      }),
      ApiController.createEmployeeAuditLog,
      ['GERENTE_OPERACIONES', 'ADMIN_TI']
    );
    assert.strictEqual(allowed.statusCode, 201);
    const entry = allowed.body.data as { empleado: string; rol: string };
    assert.strictEqual(entry.empleado, 'Gerencia de Operaciones');
    assert.strictEqual(entry.rol, 'GERENTE_OPERACIONES');
  });

  it('TC-R4-05: Pila HTTP real Express valida JSON malformado (400), query array (400), /health, /sucursales y límites', async () => {
    // JSON malformado -> 400 (no 500)
    const malRes = await injectExpressRequest({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":',
    });
    assert.strictEqual(malRes.status, 400);

    // Query duplicada -> 400 (no 500)
    const qArrRes = await injectExpressRequest({
      method: 'GET',
      url: '/api/v1/inventario?sucursal_id=a&sucursal_id=b',
    });
    assert.strictEqual(qArrRes.status, 400);

    // Token invalido en ruta optionalAuth -> 401
    const badTokRes = await injectExpressRequest({
      method: 'GET',
      url: '/api/v1/inventario',
      headers: { Authorization: 'Bearer token.invalido.firma' },
    });
    assert.strictEqual(badTokRes.status, 401);

    // /health incluye persistencia y omite environment
    const healthRes = await injectExpressRequest({ method: 'GET', url: '/health' });
    const healthJson = healthRes.json();
    assert.strictEqual(healthRes.status, 200);
    assert.strictEqual(healthJson.persistencia, 'MEMORIA_DEMO');
    assert.strictEqual('environment' in healthJson, false);

    // /sucursales devuelve sucursales del tenant autenticado
    const brMarRes = await injectExpressRequest({
      method: 'GET',
      url: '/api/v1/sucursales',
      headers: { Authorization: `Bearer ${tokMarGer}` },
    });
    const brSpaRes = await injectExpressRequest({
      method: 'GET',
      url: '/api/v1/sucursales',
      headers: { Authorization: `Bearer ${tokSpaGer}` },
    });
    assert.strictEqual((brMarRes.json() as { data: unknown[] }).data.length, 3);
    assert.strictEqual((brSpaRes.json() as { data: unknown[] }).data.length, 2);

    // Numeros extremos y strings gigantes rechazados con 400
    const extremeRes = await injectExpressRequest({
      method: 'POST',
      url: '/api/v1/tienda/venta',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokMarGer}` },
      body: JSON.stringify({ sku_codigo: 'A'.repeat(200), unidades: 999_999_999_999 }),
    });
    assert.strictEqual(extremeRes.status, 400);

    // Origen malicioso bloqueado con CORS 403
    const evilCors = await injectExpressRequest({
      method: 'OPTIONS',
      url: '/api/v1/auth/login',
      headers: { Origin: 'https://evil-attacker.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.strictEqual(evilCors.status, 403);
    assert.strictEqual(evilCors.headers['access-control-allow-origin'], undefined);
  });

  it('TC-R4-06: createOrder genera UUID válido y resolveOrder no acepta sku_codigo como id', async () => {
    const order = await db.createOrder(MARATHON_CADENA_ID, {
      skuCodigo: 'FUT-104',
      sucursalId: 'SUC-02',
      cantidadSugerida: 10,
    });
    assert.match(order.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    const bySku = await runProtected(
      createMockReq({ token: tokMarGer, params: { id: 'FUT-104' }, body: { estado: 'APROBADA' } }),
      ApiController.updateOrderStatus,
      ['GERENTE_OPERACIONES']
    );
    assert.strictEqual(bySku.statusCode, 404);
  });

  it('TC-R4-07: isValidSupabaseServiceKey distingue clave secreta de clave pública', () => {
    assert.strictEqual(isValidSupabaseServiceKey('sb_publishable_abc1234567890123456789'), false);
    assert.strictEqual(isValidSupabaseServiceKey('sb_secret_abc1234567890123456789'), true);
    const anonJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url')}.sig`;
    const srvJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.sig`;
    assert.strictEqual(isValidSupabaseServiceKey(anonJwt), false);
    assert.strictEqual(isValidSupabaseServiceKey(srvJwt), true);
  });

  it('TC-R4-08: Los datos del backend no contienen nombres personales residuales', async () => {
    const inv = await db.getInventory(MARATHON_CADENA_ID);
    const audits = await db.getEmployeeAuditLogs(MARATHON_CADENA_ID);
    const serialized = JSON.stringify({ inv, audits, users: KNOWN_USERS });
    assert.strictEqual(/mat[ií]as|joyce|hormaz|irian|renato/i.test(serialized), false);
  });
});
