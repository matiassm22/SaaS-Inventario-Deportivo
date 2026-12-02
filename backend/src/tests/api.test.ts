import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { Response } from 'express';
import { ApiController } from '../controllers/api.controller.js';
import { requireAuth, requireRole, AuthenticatedRequest } from '../middlewares/auth.middleware.js';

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
  originalUrl?: string;
}): AuthenticatedRequest {
  return {
    body: opts.body ?? {},
    params: opts.params ?? {},
    query: opts.query ?? {},
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    originalUrl: opts.originalUrl ?? '/api/v1/test',
  } as unknown as AuthenticatedRequest;
}

describe('Integración End-to-End de Controladores, RBAC y Flujos Críticos', () => {
  it('Debe autenticar los 3 roles oficiales (Tríptico/SQL) y validar RBAC 403', async () => {
    const loginCall = async (email: string) => {
      const req = createMockReq({ body: { email, password: 'Password123!' }, originalUrl: '/api/v1/auth/login' });
      const { res, state } = createMockRes();
      await ApiController.login(req, res);
      return state;
    };

    const gerente = await loginCall('gerente@marathonsports.cl');
    const encargado = await loginCall('tienda@marathonsports.cl');
    const adminTi = await loginCall('admin@marathonsports.cl');
    const sparta = await loginCall('gerente@sparta.cl');

    const gerenteUser = gerente.body.user as { rol: string; cadena_id: string };
    const encargadoUser = encargado.body.user as { rol: string };
    const adminUser = adminTi.body.user as { rol: string };
    const spartaUser = sparta.body.user as { cadena_id: string };

    assert.strictEqual(gerente.statusCode, 200);
    assert.strictEqual(gerenteUser.rol, 'GERENTE_OPERACIONES');
    assert.strictEqual(encargado.statusCode, 200);
    assert.strictEqual(encargadoUser.rol, 'ENCARGADO_TIENDA');
    assert.strictEqual(adminTi.statusCode, 200);
    assert.strictEqual(adminUser.rol, 'ADMIN_TI');
    assert.strictEqual(sparta.statusCode, 200);
    assert.notStrictEqual(gerenteUser.cadena_id, spartaUser.cadena_id);

    // Verificar que ENCARGADO_TIENDA recibe 403 al intentar aprobar órdenes
    const reqDenied = createMockReq({
      token: String(encargado.body.token),
      originalUrl: '/api/v1/ordenes/test/estado',
    });
    const { res: resDenied, state: stateDenied } = createMockRes();
    let nextCalled = false;
    requireAuth(reqDenied, resDenied, () => {
      requireRole(['GERENTE_OPERACIONES'])(reqDenied, resDenied, () => {
        nextCalled = true;
      });
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(stateDenied.statusCode, 403);
  });

  it('Debe ejecutar flujo completo: resumen multi-tenant, ingesta JSON, predicción, venta y aprobación', async () => {
    const loginReq = createMockReq({ body: { email: 'gerente@marathonsports.cl', password: 'Password123!' } });
    const { res: loginRes, state: loginState } = createMockRes();
    await ApiController.login(loginReq, loginRes);
    const token = String(loginState.body.token);

    const runAuthed = async (
      req: AuthenticatedRequest,
      handler: (r: AuthenticatedRequest, s: Response) => Promise<unknown>
    ) => {
      const { res, state } = createMockRes();
      let passed = false;
      requireAuth(req, res, () => {
        passed = true;
      });
      assert.strictEqual(passed, true, 'El token HS256 debe pasar requireAuth');
      await handler(req, res);
      return state;
    };

    // 1. Dashboard resumen con sobrestock detectado
    const dash = await runAuthed(createMockReq({ token }), ApiController.getDashboardSummary);
    assert.strictEqual(dash.statusCode, 200);
    const dashData = dash.body.data as { kpis: { skus_sobrestock: number } };
    assert.ok(dashData.kpis.skus_sobrestock >= 1, 'Debe reportar SKUs en sobrestock (RF-05)');

    // 2. Ingesta dual JSON (POS)
    const ing = await runAuthed(
      createMockReq({
        token,
        body: [
          {
            sku_codigo: 'E2E-RUN-99',
            nombre: 'Zapatilla Carbono E2E',
            disciplina: 'RUNNING',
            talla: '42',
            sucursal_codigo: 'SUC-01',
            fecha: '2026-12-02',
            unidades_vendidas: 4,
            stock_actual: 2,
            stock_minimo: 10,
            precio_unitario: 159990,
          },
        ],
      }),
      ApiController.ingestBatch
    );
    assert.strictEqual(ing.statusCode, 202);
    const ingData = ing.body.data as { registros_procesados: number };
    assert.strictEqual(ingData.registros_procesados, 1);

    // 3. Motor predictivo con factores personalizados
    const pred = await runAuthed(
      createMockReq({
        token,
        body: { horizonte_semanas: 6, factores_estacionales: { RUNNING: 1.5, FUTBOL: 1.2, FITNESS: 1.15 } },
      }),
      ApiController.runPredictions
    );
    assert.strictEqual(pred.statusCode, 200);
    const predData = pred.body.data as { skus_analizados: number };
    assert.ok(predData.skus_analizados >= 30);

    // 4. Venta en tienda (-1 unidad)
    const sale = await runAuthed(
      createMockReq({ token, body: { sku_codigo: 'E2E-RUN-99', unidades: 1 } }),
      ApiController.recordStoreSale
    );
    assert.strictEqual(sale.statusCode, 200);
    const saleData = sale.body.data as { stock_actual: number };
    assert.strictEqual(saleData.stock_actual, 1);

    // 5. Aprobación gerencial de una orden pendiente
    const orders = await runAuthed(createMockReq({ token, query: { estado: 'PENDIENTE' } }), ApiController.getOrders);
    const orderList = orders.body.data as Array<{ id: string }>;
    assert.ok(orderList.length > 0);
    const orderId = orderList[0].id;
    const approve = await runAuthed(
      createMockReq({ token, params: { id: orderId }, body: { estado: 'APROBADA' } }),
      ApiController.updateOrderStatus
    );
    assert.strictEqual(approve.statusCode, 200);
    const approveData = approve.body.data as { estado: string };
    assert.strictEqual(approveData.estado, 'APROBADA');
  });
});
