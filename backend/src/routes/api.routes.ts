import express, { Router } from 'express';
import multer from 'multer';
import { ApiController } from '../controllers/api.controller.js';
import {
  requireAuth,
  optionalAuth,
  requireRole,
  loginRateLimiter,
} from '../middlewares/auth.middleware.js';
import { HttpError } from '../types/index.js';

const ALLOWED_CSV_MIMES = new Set([
  'text/csv',
  'application/csv',
  'text/plain',
  'application/vnd.ms-excel',
  'application/octet-stream',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB maximo
    files: 1,
    fields: 5,
    fieldSize: 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const lowerName = file.originalname.toLowerCase();
    const isCsvName = lowerName.endsWith('.csv') || lowerName.endsWith('.txt');
    if (isCsvName || ALLOWED_CSV_MIMES.has(file.mimetype)) {
      return cb(null, true);
    }
    return cb(
      new HttpError(400, 'Formato de archivo no permitido. Cargue únicamente archivos CSV (.csv).')
    );
  },
});

const largeJsonParser = express.json({ limit: '10mb' });

export const apiRouter = Router();

// 1. Autenticacion y Perfil
apiRouter.post('/auth/login', loginRateLimiter, ApiController.login);
apiRouter.get('/auth/me', requireAuth, ApiController.getProfile);

// 2. Operaciones de Negocio, Sucursales, Inventario, Predicciones y Ordenes
apiRouter.get('/sucursales', optionalAuth, ApiController.getBranches);
apiRouter.get('/dashboard/resumen', optionalAuth, ApiController.getDashboardSummary);
apiRouter.get('/inventario', optionalAuth, ApiController.getCatalogInventory);
apiRouter.get('/ordenes', optionalAuth, ApiController.getOrders);
apiRouter.post('/ordenes', requireAuth, requireRole(['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']), ApiController.createOrder);
apiRouter.patch('/ordenes/:id/estado', requireAuth, requireRole(['GERENTE_OPERACIONES']), ApiController.updateOrderStatus);
apiRouter.post('/predicciones/ejecutar', requireAuth, requireRole(['GERENTE_OPERACIONES']), ApiController.runPredictions);

// 3. Ingesta de Lotes y Auditoria
apiRouter.post(
  '/ingesta/lote',
  requireAuth,
  requireRole(['GERENTE_OPERACIONES', 'ADMIN_TI']),
  largeJsonParser,
  upload.single('archivo'),
  ApiController.ingestBatch
);
apiRouter.get('/trabajos/:id/estado', requireAuth, ApiController.getJobStatus);
apiRouter.get('/integraciones/auditoria', optionalAuth, ApiController.getAuditLogs);
apiRouter.get('/auditoria/empleados', optionalAuth, ApiController.getEmployeeAuditLogs);
apiRouter.post(
  '/auditoria/empleados',
  requireAuth,
  requireRole(['GERENTE_OPERACIONES', 'ADMIN_TI']),
  ApiController.createEmployeeAuditLog
);

// 4. Operaciones de Tienda Fisica (Mobile / POS)
apiRouter.get('/tienda/inventario', optionalAuth, ApiController.getStoreInventory);
apiRouter.post('/tienda/venta', requireAuth, requireRole(['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']), ApiController.recordStoreSale);
apiRouter.patch('/tienda/inventario/:sku', requireAuth, requireRole(['GERENTE_OPERACIONES', 'ENCARGADO_TIENDA']), ApiController.adjustStoreCount);
