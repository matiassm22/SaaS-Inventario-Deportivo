import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { config, validateProductionSecurityConfig } from './config/env.js';
import { apiRouter } from './routes/api.routes.js';
import { securityHeaders } from './middlewares/auth.middleware.js';
import { db } from './services/db.service.js';
import { HttpError } from './types/index.js';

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

// Limite general de 1 MB (la ruta /api/v1/ingesta/lote monta su propio limite de 10 MB)
const standardJsonParser = express.json({ limit: '1mb' });
app.use((req, res, next) => {
  if (req.path === '/api/v1/ingesta/lote') {
    return next();
  }
  return standardJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Ruta Raiz Informativa y Health Check (sin filtrar detalles internos de entorno)
app.get('/', (_req: express.Request, res: express.Response) => {
  res.json({
    service: 'SportStockAI API REST',
    status: 'ONLINE',
    version: '1.0.0',
    health: '/health',
  });
});

app.get('/health', (_req: express.Request, res: express.Response) => {
  res.json({
    status: 'ONLINE',
    service: 'SportStockAI API Backend',
    persistencia: db.getPersistenceMode(),
    timestamp: new Date().toISOString(),
  });
});

// Rutas API v1
app.use('/api/v1', apiRouter);

interface BodyParserLikeError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

// Manejador global de errores RFC 7807 (sin exposicion de stack traces ni detalles 5xx)
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    if (err instanceof HttpError) {
      return res.status(err.statusCode).json({
        type: `https://api.sportstock.ai/errors/http-${err.statusCode}`,
        title: err.statusCode === 403 ? 'Acceso Denegado' : 'Solicitud Inválida',
        status: err.statusCode,
        detail: err.message,
        instance: req.originalUrl,
      });
    }

    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const detail =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'El archivo excede el tamaño máximo permitido de 25 MB.'
          : 'Error procesando el archivo adjunto en la solicitud.';
      return res.status(status).json({
        type:
          status === 413
            ? 'https://api.sportstock.ai/errors/payload-too-large'
            : 'https://api.sportstock.ai/errors/bad-request',
        title: status === 413 ? 'Archivo Demasiado Grande' : 'Archivo Inválido',
        status,
        detail,
        instance: req.originalUrl,
      });
    }

    const parserErr = err as BodyParserLikeError | null;
    const rawStatus = parserErr?.statusCode ?? parserErr?.status;
    if (parserErr?.type === 'entity.parse.failed' || rawStatus === 400) {
      return res.status(400).json({
        type: 'https://api.sportstock.ai/errors/bad-request',
        title: 'Cuerpo JSON Inválido',
        status: 400,
        detail: 'El cuerpo de la solicitud no contiene JSON válido.',
        instance: req.originalUrl,
      });
    }

    if (parserErr?.type === 'entity.too.large' || rawStatus === 413) {
      return res.status(413).json({
        type: 'https://api.sportstock.ai/errors/payload-too-large',
        title: 'Carga Útil Demasiado Grande',
        status: 413,
        detail: 'El tamaño de la solicitud excede el límite permitido.',
        instance: req.originalUrl,
      });
    }

    const correlationId = crypto.randomUUID().slice(0, 8);
    console.error(`[Error ${correlationId}]`, err);
    return res.status(500).json({
      type: 'https://api.sportstock.ai/errors/internal-error',
      title: 'Error Interno del Servidor',
      status: 500,
      detail: `Ocurrió un error interno al procesar la solicitud (ref: ${correlationId}).`,
      correlation_id: correlationId,
      instance: req.originalUrl,
    });
  }
);

// Iniciar servidor unicamente cuando se ejecuta directamente como entrypoint
if (require.main === module) {
  const host = '0.0.0.0';
  app.listen(config.port, host, () => {
    console.log(`[INFO] Servidor SportStock API activo en http://${host}:${config.port}`);
    console.log(`[INFO] Persistencia activa: ${db.getPersistenceMode()}`);
    console.log(`[INFO] Health check: http://${host}:${config.port}/health`);
  });
}
