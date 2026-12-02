import express from 'express';
import cors from 'cors';
import { config, validateProductionSecurityConfig } from './config/env.js';
import { apiRouter } from './routes/api.routes.js';
import { securityHeaders } from './middlewares/auth.middleware.js';
import { getErrorMessage, HttpError } from './types/index.js';

validateProductionSecurityConfig();

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Middlewares de seguridad y CORS con lista blanca
app.use(securityHeaders);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || config.allowedOrigins.includes('*') || config.allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new HttpError(403, `Origen no autorizado por política CORS: ${origin}`));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health Check y Ruta Raíz Informativa
app.get('/', (_req: express.Request, res: express.Response) => {
  res.json({
    service: 'SportStockAI API REST',
    status: 'ONLINE',
    version: '1.0.0',
    documentation: '/api/v1/dashboard/resumen',
    health: '/health',
    environment: config.nodeEnv,
  });
});

app.get('/health', (_req: express.Request, res: express.Response) => {
  res.json({
    status: 'ONLINE',
    service: 'SportStockAI API Backend',
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
  });
});

// Rutas API v1
app.use('/api/v1', apiRouter);

// Manejador global de errores RFC 7807
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const status = err instanceof HttpError ? err.statusCode : 500;
    const detail = getErrorMessage(err, 'Ocurrió un error inesperado al procesar la solicitud.');
    console.error('[Error]', err);
    res.status(status).json({
      type:
        status === 403
          ? 'https://api.sportstock.ai/errors/forbidden'
          : 'https://api.sportstock.ai/errors/internal-error',
      title: status === 403 ? 'Acceso Denegado' : 'Error Interno del Servidor',
      status,
      detail,
      instance: req.originalUrl,
    });
  }
);

// Iniciar servidor únicamente cuando se ejecuta directamente como entrypoint
if (require.main === module) {
  const host = '0.0.0.0';
  app.listen(config.port, host, () => {
    console.log(`[INFO] Servidor SportStock API activo en http://${host}:${config.port}`);
    console.log(`[INFO] URL base: http://${host}:${config.port}/api/v1`);
    console.log(`[INFO] Health check: http://${host}:${config.port}/health`);
  });
}
