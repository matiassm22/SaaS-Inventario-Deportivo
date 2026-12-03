import crypto from 'node:crypto';
import { Response } from 'express';
import { db } from '../services/db.service.js';
import { ForecastingService } from '../services/forecasting.service.js';
import { ingestionService } from '../services/ingestion.service.js';
import { queueService } from '../services/queue.service.js';
import {
  CreateOrderSchema,
  EmployeeAuditSchema,
  formatZodIssues,
  HttpError,
  InventoryQuerySchema,
  LoginSchema,
  OrderQuerySchema,
  OrderStatusUpdateSchema,
  RunForecastSchema,
  StoreCountAdjustSchema,
  StoreSaleSchema,
} from '../types/index.js';
import {
  KNOWN_USERS,
  generateToken,
  loginRateLimiter,
  verifyUserPassword,
  AuthenticatedRequest,
} from '../middlewares/auth.middleware.js';

const forecasting = new ForecastingService();

function resolveTenantId(req: AuthenticatedRequest): string {
  if (req.tenantId) return req.tenantId;
  if (req.user?.cadena_id) return req.user.cadena_id;
  throw new HttpError(401, 'No se pudo determinar el inquilino autenticado.');
}

function getRouteParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? '';
  return val ?? '';
}

function enforceStoreBranchScope(
  req: AuthenticatedRequest,
  requestedBranch?: string
): string | undefined {
  if (req.user?.rol === 'ENCARGADO_TIENDA' && req.user.sucursal_id) {
    const allowed = req.user.sucursal_id.toUpperCase();
    if (requestedBranch && requestedBranch.trim().length > 0 && requestedBranch.toUpperCase() !== allowed) {
      throw new HttpError(
        403,
        `Acceso denegado: su perfil está limitado a la sucursal ${req.user.sucursal_id}.`
      );
    }
    return req.user.sucursal_id;
  }
  return requestedBranch;
}

function sendControllerError(res: Response, req: AuthenticatedRequest, err: unknown) {
  if (err instanceof HttpError) {
    return res.status(err.statusCode).json({
      success: false,
      type: `https://api.sportstock.ai/errors/http-${err.statusCode}`,
      title: err.statusCode >= 500 ? 'Error de Servicio' : 'Solicitud Rechazada',
      status: err.statusCode,
      error: err.message,
      detail: err.message,
      instance: req.originalUrl,
    });
  }

  const correlationId = crypto.randomUUID().slice(0, 8);
  console.error(`[Error ${correlationId}] ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json({
    success: false,
    type: 'https://api.sportstock.ai/errors/internal-error',
    title: 'Error Interno del Servidor',
    status: 500,
    error: `Error interno al procesar la solicitud (ref: ${correlationId}).`,
    detail: `Error interno al procesar la solicitud (ref: ${correlationId}).`,
    correlation_id: correlationId,
    instance: req.originalUrl,
  });
}

export class ApiController {
  // 0. GET /api/v1/sucursales
  public static async getBranches(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const branches = await db.getBranches(cadenaId);
      return res.json({ success: true, data: branches });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 1. GET /api/v1/dashboard/resumen
  public static async getDashboardSummary(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const parsedQuery = InventoryQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          error: 'Parámetros de consulta inválidos',
          detalles: formatZodIssues(parsedQuery.error),
        });
      }
      const sucursalId = parsedQuery.data.sucursal_id;

      const [inventory, orders, salesMap, branches] = await Promise.all([
        db.getInventory(cadenaId, sucursalId),
        db.getOrders(cadenaId, undefined, sucursalId),
        db.getWeeklySalesSeries(cadenaId, sucursalId),
        db.getBranches(cadenaId),
      ]);

      const criticalSkus = inventory.filter((i) => i.estado_alerta === 'CRITICO').length;
      const warningSkus = inventory.filter((i) => i.estado_alerta === 'PREVENTIVO').length;
      const optimalSkus = inventory.filter((i) => i.estado_alerta === 'OPTIMO').length;
      const overstockSkus = inventory.filter((i) => i.estado_alerta === 'SOBRESTOCK').length;
      const pendingOrders = orders.filter((o) => o.estado === 'PENDIENTE');

      const totalReposicionCLP = pendingOrders.reduce((acc, o) => {
        const prod = inventory.find(
          (p) => p.sucursal_id === o.sucursal_id && p.sku_codigo === o.sku_codigo
        );
        return acc + o.cantidad_sugerida * (prod?.precio || 39990);
      }, 0);

      // Construir curva de proyeccion agregada usando ventas_historicas reales del tenant
      const sampleItem =
        inventory.find((i) => i.estado_alerta === 'CRITICO') || inventory[0];
      const sampleSeries = sampleItem
        ? salesMap.get(`${sampleItem.sucursal_id}:${sampleItem.sku_id}`) || [
            Math.max(2, Math.round(sampleItem.ventas_semanales_base * 0.9)),
            sampleItem.ventas_semanales_base,
          ]
        : [];

      const sampleForecast = sampleItem
        ? forecasting.calculateSKUForecast({
            skuCodigo: sampleItem.sku_codigo,
            nombre: sampleItem.nombre,
            disciplina: sampleItem.disciplina,
            sucursalId: sucursalId || sampleItem.sucursal_codigo,
            leadTimeDias: sampleItem.lead_time_dias,
            stockActual: sampleItem.stock_actual,
            stockTransito: sampleItem.stock_transito,
            ventasHistoricasSemanales: sampleSeries,
            horizonteSemanas: 6,
          })
        : null;

      // Calcular delta real de demanda proyectada vs base historica de todo el inventario filtrado
      let totalBaseWeekly = 0;
      let totalProjectedWeekly = 0;
      const disciplineDeficit: Record<string, { count: number; valueCLP: number }> = {};

      for (const item of inventory) {
        const series = salesMap.get(`${item.sucursal_id}:${item.sku_id}`) || [item.ventas_semanales_base];
        const avgBase = series.reduce((a, b) => a + b, 0) / Math.max(1, series.length);
        const f = forecasting.calculateSKUForecast({
          skuCodigo: item.sku_codigo,
          nombre: item.nombre,
          disciplina: item.disciplina,
          sucursalId: item.sucursal_codigo,
          leadTimeDias: item.lead_time_dias,
          stockActual: item.stock_actual,
          stockTransito: item.stock_transito,
          ventasHistoricasSemanales: series,
          horizonteSemanas: 4,
        });
        totalBaseWeekly += avgBase;
        totalProjectedWeekly += f.demandaAcumulada / 4;

        if (item.estado_alerta === 'CRITICO') {
          const entry = disciplineDeficit[item.disciplina] || { count: 0, valueCLP: 0 };
          entry.count += 1;
          entry.valueCLP += Math.max(1, item.stock_minimo - item.stock_actual) * item.precio;
          disciplineDeficit[item.disciplina] = entry;
        }
      }

      const deltaPct =
        totalBaseWeekly > 0
          ? ((totalProjectedWeekly - totalBaseWeekly) / totalBaseWeekly) * 100
          : 0;
      const deltaLabel = `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1).replace('.', ',')}%`;

      const serviceLevelPct =
        inventory.length > 0
          ? ((inventory.length - criticalSkus) / inventory.length) * 100
          : 100;
      const serviceLevelLabel = `${serviceLevelPct.toFixed(1).replace('.', ',')}%`;

      const topRiskDisc = Object.entries(disciplineDeficit).sort(
        (a, b) => b[1].valueCLP - a[1].valueCLP
      )[0];
      const insightMsg = topRiskDisc
        ? `${topRiskDisc[0]} concentra ${topRiskDisc[1].count} SKU(s) en quiebre crítico con exposición estimada de $${(topRiskDisc[1].valueCLP / 1000000).toFixed(1).replace('.', ',')}M. Priorizar reposición reduce el quiebre en red.`
        : 'Todos los SKUs del ámbito seleccionado operan sin quiebres críticos activos.';

      return res.json({
        success: true,
        data: {
          cadena_id: cadenaId,
          persistencia: db.getPersistenceMode(),
          sucursales_count: branches.length,
          skus_total: inventory.length,
          kpis: {
            skus_quiebre_critico: criticalSkus,
            skus_sobrestock: overstockSkus,
            demanda_proyectada_delta: deltaLabel,
            ordenes_sugeridas_count: pendingOrders.length,
            monto_reposicion_estimado: `$${(totalReposicionCLP / 1000000).toFixed(1).replace('.', ',')}M`,
            nivel_servicio_red: serviceLevelLabel,
            meta_nivel_servicio: '≥95%',
            confianza_modelo: sampleForecast ? `${sampleForecast.confidenceScore}%` : null,
          },
          curva_proyeccion: sampleForecast ? sampleForecast.curvaSemanal : [],
          sugerencias_urgentes: pendingOrders,
          semaforo_tienda: {
            criticos: criticalSkus,
            preventivos: warningSkus,
            optimos: optimalSkus,
            sobrestock: overstockSkus,
          },
          insight: {
            titulo: 'Análisis Operativo SportStock',
            mensaje: insightMsg,
          },
        },
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 2. GET /api/v1/inventario
  public static async getCatalogInventory(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const parsedQuery = InventoryQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          error: 'Parámetros de consulta inválidos',
          detalles: formatZodIssues(parsedQuery.error),
        });
      }
      const items = await db.getInventory(cadenaId, parsedQuery.data.sucursal_id);
      return res.json({ success: true, data: items });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 3. GET /api/v1/ordenes
  public static async getOrders(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const parsedQuery = OrderQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          error: 'Parámetros de filtro de órdenes inválidos',
          detalles: formatZodIssues(parsedQuery.error),
        });
      }
      const orders = await db.getOrders(
        cadenaId,
        parsedQuery.data.estado,
        parsedQuery.data.sucursal_id
      );
      return res.json({ success: true, data: orders });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 4. POST /api/v1/ordenes
  public static async createOrder(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const validation = CreateOrderSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: 'Datos de orden inválidos',
          detalles: formatZodIssues(validation.error),
        });
      }

      const { sku_codigo, sucursal_id, cantidad_sugerida, evento_estacional } = validation.data;
      const scopedBranch = enforceStoreBranchScope(req, sucursal_id);

      const order = await db.createOrder(cadenaId, {
        skuCodigo: sku_codigo,
        sucursalId: scopedBranch,
        cantidadSugerida: cantidad_sugerida,
        eventoEstacional: evento_estacional,
      });

      return res.status(201).json({ success: true, data: order });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 5. PATCH /api/v1/ordenes/:id/estado
  public static async updateOrderStatus(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const id = getRouteParam(req.params.id);
      const validation = OrderStatusUpdateSchema.safeParse(req.body);

      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: 'Parámetros inválidos',
          detalles: formatZodIssues(validation.error),
        });
      }

      const { estado, cantidad_aprobada, motivo_rechazo } = validation.data;
      const approverName = req.user?.nombre || 'Gerencia de Operaciones';
      const approverEmail = req.user?.email;
      const approverRole = req.user?.rol || 'GERENTE_OPERACIONES';

      const updatedOrder = await db.resolveOrder(
        cadenaId,
        id,
        estado,
        cantidad_aprobada,
        approverName,
        approverEmail,
        approverRole,
        motivo_rechazo
      );

      return res.json({
        success: true,
        data: updatedOrder,
        mensaje: `Orden ${id} actualizada con éxito a estado ${estado}.`,
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 6. POST /api/v1/predicciones/ejecutar
  public static async runPredictions(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const validation = RunForecastSchema.safeParse(req.body || {});
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: 'Parámetros de predicción inválidos',
          detalles: formatZodIssues(validation.error),
        });
      }

      const start = performance.now();
      const { horizonte_semanas, factores_estacionales } = validation.data;
      const [inventory, existingOrders, salesMap] = await Promise.all([
        db.getInventory(cadenaId),
        db.getOrders(cadenaId, 'PENDIENTE'),
        db.getWeeklySalesSeries(cadenaId),
      ]);

      const pendingKeys = new Set(
        existingOrders.map((o) => `${o.sucursal_id}:${o.sku_codigo.toUpperCase()}`)
      );
      const createdOrders = [];

      for (const item of inventory) {
        const customFactor = factores_estacionales?.[item.disciplina];
        const history = salesMap.get(`${item.sucursal_id}:${item.sku_id}`) || [
          Math.max(1, Math.round(item.ventas_semanales_base * 0.9)),
          Math.max(1, Math.round(item.ventas_semanales_base * 1.05)),
          Math.max(1, Math.round(item.ventas_semanales_base * 0.95)),
          item.ventas_semanales_base,
        ];

        const forecast = forecasting.calculateSKUForecast({
          skuCodigo: item.sku_codigo,
          nombre: item.nombre,
          disciplina: item.disciplina,
          sucursalId: item.sucursal_codigo,
          leadTimeDias: item.lead_time_dias,
          stockActual: item.stock_actual,
          stockTransito: item.stock_transito,
          ventasHistoricasSemanales: history,
          horizonteSemanas: horizonte_semanas,
          factorEstacionalOverride: customFactor,
        });

        const key = `${item.sucursal_id}:${item.sku_codigo.toUpperCase()}`;
        if (item.stock_actual <= item.stock_minimo && forecast.cantidadSugerida > 0 && !pendingKeys.has(key)) {
          const newOrder = await db.createOrder(cadenaId, {
            skuCodigo: item.sku_codigo,
            sucursalId: item.sucursal_codigo,
            cantidadSugerida: forecast.cantidadSugerida,
            eventoEstacional: forecast.eventoEstacional,
            demandaEsperada: Math.round(forecast.demandaAcumulada / horizonte_semanas),
            confidenceScore: forecast.confidenceScore,
          });
          pendingKeys.add(key);
          createdOrders.push(newOrder);
        }
      }

      const elapsedSec = ((performance.now() - start) / 1000).toFixed(3);
      await db.addEmployeeAuditLog(cadenaId, {
        empleado: req.user?.nombre || 'Motor Predictivo',
        rol: req.user?.rol || 'GERENTE_OPERACIONES',
        tipo_gestion: 'Cálculo Predictivo API',
        sucursal: 'Red Nacional',
        terminal: 'API Gateway /v1',
        detalle: `Evaluó ${inventory.length} SKUs en ${elapsedSec}s (horizonte ${horizonte_semanas} sem). Creó ${createdOrders.length} órdenes nuevas.`,
        estado: 'EXITOSO',
      });

      return res.json({
        success: true,
        data: {
          skus_analizados: inventory.length,
          tiempo_segundos: elapsedSec,
          ordenes_generadas: createdOrders.length,
          nuevas_ordenes: createdOrders,
        },
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 7. POST /api/v1/ingesta/lote
  public static async ingestBatch(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      let result;

      if (req.file) {
        const fileContent = req.file.buffer.toString('utf-8');
        result = ingestionService.parseCSV(fileContent, req.file.originalname);
      } else if (Array.isArray(req.body)) {
        result = ingestionService.parseJSONBatch(req.body, 'API REST ERP');
      } else if (req.body && typeof req.body === 'object' && 'csv_text' in req.body) {
        if (typeof req.body.csv_text !== 'string' || req.body.csv_text.trim().length === 0) {
          return res.status(400).json({
            success: false,
            error: 'El campo csv_text debe ser una cadena de texto CSV no vacía.',
          });
        }
        result = ingestionService.parseCSV(req.body.csv_text, 'Texto CSV');
      } else {
        return res.status(400).json({
          success: false,
          error: 'Debe adjuntar un archivo CSV multipart o enviar un array JSON en el body.',
        });
      }

      if (result.validRows.length > 50) {
        const job = await queueService.enqueueIngestionJob(
          cadenaId,
          result.lotCode,
          result.source,
          result.validRows,
          result.errors,
          req.user ? { nombre: req.user.nombre, rol: req.user.rol } : undefined
        );
        return res.status(202).json({
          success: true,
          status: 'ACCEPTED',
          mensaje: 'Lote masivo encolado exitosamente para procesamiento asíncrono.',
          data: {
            job_id: job.id,
            estado: job.estado,
            registros_totales: result.totalRecords,
            registros_procesados: result.validRecords,
            registros_con_error: result.failedRecords,
            errores: result.errors,
          },
        });
      }

      const persisted = await db.saveIngestionBatch(
        cadenaId,
        result.lotCode,
        result.source,
        result.validRows,
        result.errors
      );

      await db.addEmployeeAuditLog(cadenaId, {
        empleado: req.user?.nombre || 'Sistema Ingesta',
        rol: req.user?.rol || 'ADMIN_TI',
        tipo_gestion: 'Ingesta de Lote',
        sucursal: 'Central',
        terminal: result.source,
        detalle: `Lote ${result.lotCode}: ${persisted.processed} filas persistidas, ${persisted.failed} con error.`,
        estado: persisted.estado === 'FALLIDO' ? 'RECHAZADO' : persisted.failed > 0 ? 'AUDITADO' : 'EXITOSO',
      });

      return res.status(202).json({
        success: true,
        data: {
          job_id: result.lotCode,
          estado: persisted.estado,
          registros_totales: result.totalRecords,
          registros_procesados: persisted.processed,
          registros_con_error: persisted.failed,
          errores: result.errors,
        },
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 8. POST /api/v1/tienda/venta
  public static async recordStoreSale(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const validation = StoreSaleSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: 'Datos de venta inválidos',
          detalles: formatZodIssues(validation.error),
        });
      }

      const { sku_codigo, unidades, sucursal_id } = validation.data;
      const scopedBranch = enforceStoreBranchScope(req, sucursal_id);
      const updatedItem = await db.updateStock(cadenaId, sku_codigo, unidades, scopedBranch);

      return res.json({
        success: true,
        data: updatedItem,
        mensaje: `Venta registrada. Stock actualizado de ${sku_codigo}: ${updatedItem.stock_actual} u.`,
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 9. PATCH /api/v1/tienda/inventario/:sku
  public static async adjustStoreCount(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const sku = getRouteParam(req.params.sku);
      const validation = StoreCountAdjustSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: 'Datos de conteo físico inválidos',
          detalles: formatZodIssues(validation.error),
        });
      }

      const { stock_actual, sucursal_id, observacion } = validation.data;
      const scopedBranch = enforceStoreBranchScope(req, sucursal_id);
      const actorName = req.user?.nombre || 'Encargado de Tienda';
      const actorRole = req.user?.rol || 'ENCARGADO_TIENDA';

      const updatedItem = await db.adjustStockCount(
        cadenaId,
        sku,
        stock_actual,
        scopedBranch,
        actorName,
        actorRole,
        observacion
      );

      return res.json({
        success: true,
        data: updatedItem,
        mensaje: `Conteo físico de ${sku} actualizado a ${updatedItem.stock_actual} u.`,
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 10. GET /api/v1/integraciones/auditoria
  public static async getAuditLogs(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const lots = await db.getAuditLots(cadenaId);
      return res.json({ success: true, data: lots });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 11. GET /api/v1/auditoria/empleados
  public static async getEmployeeAuditLogs(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const logs = await db.getEmployeeAuditLogs(cadenaId);
      return res.json({ success: true, data: logs });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 12. POST /api/v1/auditoria/empleados
  public static async createEmployeeAuditLog(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      if (!req.user) {
        throw new HttpError(401, 'Debe iniciar sesión para registrar auditoría.');
      }

      const validation = EmployeeAuditSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: 'Datos de auditoría inválidos',
          detalles: formatZodIssues(validation.error),
        });
      }

      // Identidad tomada siempre del JWT firmado, nunca del payload
      const created = await db.addEmployeeAuditLog(cadenaId, {
        empleado: req.user.nombre,
        rol: req.user.rol,
        tipo_gestion: validation.data.tipo_gestion,
        sucursal: validation.data.sucursal,
        terminal: validation.data.terminal,
        detalle: validation.data.detalle,
        estado: validation.data.estado,
      });

      return res.status(201).json({ success: true, data: created });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 13. GET /api/v1/tienda/inventario
  public static async getStoreInventory(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const parsedQuery = InventoryQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          error: 'Parámetros de consulta inválidos',
          detalles: formatZodIssues(parsedQuery.error),
        });
      }
      const items = await db.getStoreInventory(cadenaId, parsedQuery.data.sucursal_id);
      return res.json({ success: true, data: items });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 14. POST /api/v1/auth/login
  public static async login(req: AuthenticatedRequest, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const validation = LoginSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          type: 'https://api.sportstock.ai/errors/bad-request',
          title: 'Credenciales Inválidas',
          status: 400,
          detail: 'Debe ingresar un email válido y una contraseña de al menos 6 caracteres.',
          instance: req.originalUrl,
        });
      }

      const { email, password } = validation.data;
      const normalizedEmail = email.toLowerCase();
      const user = KNOWN_USERS[normalizedEmail];
      const passwordOk = await verifyUserPassword(normalizedEmail, password);

      if (!user || !passwordOk) {
        return res.status(401).json({
          type: 'https://api.sportstock.ai/errors/unauthorized',
          title: 'Autenticación Fallida',
          status: 401,
          detail: 'El correo electrónico o la contraseña ingresada son incorrectos.',
          instance: req.originalUrl,
        });
      }

      loginRateLimiter.resetSuccess(req);
      const token = generateToken(user);
      return res.json({
        success: true,
        token,
        user,
        mensaje: `Bienvenido(a), ${user.nombre}. Sesión iniciada como ${user.rol}.`,
      });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }

  // 15. GET /api/v1/auth/me
  public static async getProfile(req: AuthenticatedRequest, res: Response) {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'No autenticado' });
    }
    return res.json({ success: true, user: req.user });
  }

  // 16. GET /api/v1/trabajos/:id/estado
  public static async getJobStatus(req: AuthenticatedRequest, res: Response) {
    try {
      const cadenaId = resolveTenantId(req);
      const id = getRouteParam(req.params.id);
      const job = await queueService.getJob(id, cadenaId);
      if (!job) {
        return res.status(404).json({
          type: 'https://api.sportstock.ai/errors/not-found',
          title: 'Trabajo No Encontrado',
          status: 404,
          detail: `No se encontró el trabajo de procesamiento con ID ${id}.`,
          instance: req.originalUrl,
        });
      }
      return res.json({ success: true, data: job });
    } catch (err: unknown) {
      return sendControllerError(res, req, err);
    }
  }
}
