import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { AuthUser, UserRole } from '../types/index.js';
import { config } from '../config/env.js';

const scryptAsync = promisify(crypto.scrypt);

export interface AuthenticatedRequest extends express.Request {
  user?: AuthUser;
  tenantId?: string;
}

// Catalogo de cuentas de demostracion academica alineado a los UUIDs del esquema PostgreSQL 3FN
export const KNOWN_USERS: Record<string, AuthUser> = {
  'gerente@marathonsports.cl': {
    id: '33333333-3333-3333-3333-333333333304',
    email: 'gerente@marathonsports.cl',
    nombre: 'Gerencia de Operaciones',
    rol: 'GERENTE_OPERACIONES',
    cadena_id: '11111111-1111-1111-1111-111111111111',
    cadena_nombre: 'Marathon Sports Chile',
  },
  'tienda@marathonsports.cl': {
    id: '33333333-3333-3333-3333-333333333305',
    email: 'tienda@marathonsports.cl',
    nombre: 'Encargado Tienda Costanera',
    rol: 'ENCARGADO_TIENDA',
    cadena_id: '11111111-1111-1111-1111-111111111111',
    cadena_nombre: 'Marathon Sports Chile',
    sucursal_id: 'SUC-01',
  },
  'admin@marathonsports.cl': {
    id: '33333333-3333-3333-3333-333333333306',
    email: 'admin@marathonsports.cl',
    nombre: 'Administrador TI / Datos',
    rol: 'ADMIN_TI',
    cadena_id: '11111111-1111-1111-1111-111111111111',
    cadena_nombre: 'Marathon Sports Chile',
  },
  'gerente@sparta.cl': {
    id: '33333333-3333-3333-3333-333333333311',
    email: 'gerente@sparta.cl',
    nombre: 'Gerencia Sparta',
    rol: 'GERENTE_OPERACIONES',
    cadena_id: '11111111-1111-1111-1111-111111111112',
    cadena_nombre: 'Sparta Deportes',
  },
};

// Hashes scrypt (salt:hashHex) de cuentas demo academicas
const USER_PASSWORD_HASHES: Record<string, string> = {
  'gerente@marathonsports.cl':
    'ss-mar-ger-2026:7c4768a2feba0dbb7238c67112eecab8e237f6d2936c4631f9fc2f617540f44c',
  'tienda@marathonsports.cl':
    'ss-mar-tie-2026:6741a60b37abb58e1d58de1f714824a6afec3a1cc2aee45ad687e0f6beae8223',
  'admin@marathonsports.cl':
    'ss-mar-adm-2026:7e3cc0541f7bb088fbbcc812cbbfbd795690ceed3da58a8443e2abf151e99498',
  'gerente@sparta.cl':
    'ss-spa-ger-2026:31532e3716cd99074f9cc40f479531bdf43b686f72ae611f83c2e22ce22fecaf',
};

// Hash ficticio para ejecutar scrypt siempre con igual latencia y mitigar enumeracion por tiempo
const DUMMY_HASH =
  'ss-dummy-salt-00:0000000000000000000000000000000000000000000000000000000000000000';

/**
 * Verifica contrasena usando crypto.scrypt asincrono + timingSafeEqual.
 * Ejecuta derivacion incluso para correos inexistentes para homogeneizar tiempos.
 */
export async function verifyUserPassword(
  email: string,
  candidatePassword: string
): Promise<boolean> {
  const normalizedEmail = email.toLowerCase();

  // DEMO_PASSWORD solo se admite fuera de produccion para evitar clave unica global en prod
  const envOverride = process.env.DEMO_PASSWORD;
  if (config.nodeEnv !== 'production' && envOverride && envOverride.length > 0) {
    const candidateHash = crypto.createHash('sha256').update(candidatePassword).digest();
    const expectedHash = crypto.createHash('sha256').update(envOverride).digest();
    return Boolean(KNOWN_USERS[normalizedEmail]) && crypto.timingSafeEqual(candidateHash, expectedHash);
  }

  const stored = USER_PASSWORD_HASHES[normalizedEmail];
  const target = stored || DUMMY_HASH;
  const [salt, hashHex] = target.split(':');
  if (!salt || !hashHex) return false;

  const derived = (await scryptAsync(candidatePassword, salt, 32)) as Buffer;
  const expected = Buffer.from(hashHex, 'hex');
  if (!stored || derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf-8');
}

function signSegment(data: string): string {
  return toBase64Url(
    crypto.createHmac('sha256', config.jwtSecret).update(data).digest()
  );
}

/**
 * Genera un JWT estandar RFC 7519 firmado con HMAC-SHA256 (HS256)
 * incluyendo claims de tenant (cadena_id), rol RBAC y expiracion obligatoria.
 */
export function generateToken(user: AuthUser): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(
    JSON.stringify({
      ...user,
      iat: nowSec,
      exp: nowSec + 24 * 60 * 60,
    })
  );
  const signature = signSegment(`${header}.${payload}`);
  return `${header}.${payload}.${signature}`;
}

interface JwtHeader {
  alg?: unknown;
  typ?: unknown;
}

interface JwtPayload {
  id?: unknown;
  email?: unknown;
  nombre?: unknown;
  rol?: unknown;
  cadena_id?: unknown;
  cadena_nombre?: unknown;
  sucursal_id?: unknown;
  exp?: unknown;
}

/**
 * Verifica firma criptografica HS256 (constant-time), algoritmo, rol valido y claim exp obligatorio.
 */
export function verifyToken(token: string): AuthUser | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }

    const [headerB64, payloadB64, signatureB64] = parts;
    const expectedSig = signSegment(`${headerB64}.${payloadB64}`);

    const sigBuf = Buffer.from(signatureB64, 'utf-8');
    const expBuf = Buffer.from(expectedSig, 'utf-8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const header = JSON.parse(fromBase64Url(headerB64)) as JwtHeader;
    if (header.alg !== 'HS256') {
      return null;
    }

    const parsed = JSON.parse(fromBase64Url(payloadB64)) as JwtPayload;
    const nowSec = Math.floor(Date.now() / 1000);

    // Exigir expiracion numerica valida (rechaza tokens sin exp)
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || parsed.exp <= nowSec) {
      return null;
    }

    if (
      typeof parsed.cadena_id === 'string' &&
      typeof parsed.rol === 'string' &&
      typeof parsed.email === 'string'
    ) {
      if (
        parsed.rol !== 'GERENTE_OPERACIONES' &&
        parsed.rol !== 'ENCARGADO_TIENDA' &&
        parsed.rol !== 'ADMIN_TI'
      ) {
        return null;
      }

      return {
        id: typeof parsed.id === 'string' ? parsed.id : '00000000-0000-0000-0000-000000000000',
        email: parsed.email,
        nombre: typeof parsed.nombre === 'string' ? parsed.nombre : 'Usuario',
        rol: parsed.rol as UserRole,
        cadena_id: parsed.cadena_id,
        cadena_nombre:
          typeof parsed.cadena_nombre === 'string' ? parsed.cadena_nombre : 'SportStockAI',
        sucursal_id: typeof parsed.sucursal_id === 'string' ? parsed.sucursal_id : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Middleware de cabeceras HTTP de seguridad para la API REST.
 */
export function securityHeaders(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');

  if (config.nodeEnv === 'production' || req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  return next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface LoginRateLimiterMiddleware extends express.RequestHandler {
  resetSuccess: (req: express.Request) => void;
}

/**
 * Limitador de tasa con clave compuesta IP + correo (y tope de proteccion por IP),
 * politica LRU acotada y reinicio tras autenticacion exitosa.
 */
export function createLoginRateLimiter(options?: {
  windowMs?: number;
  maxAttempts?: number;
  maxBuckets?: number;
}): LoginRateLimiterMiddleware {
  const windowMs = options?.windowMs ?? 15 * 60 * 1000;
  const maxAttempts = options?.maxAttempts ?? 15;
  const maxBuckets = options?.maxBuckets ?? 2000;
  const buckets = new Map<string, RateBucket>();

  const extractKeys = (req: express.Request): { compositeKey: string; ipKey: string } => {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const rawEmail =
      req.body && typeof req.body === 'object' && typeof (req.body as { email?: unknown }).email === 'string'
        ? (req.body as { email: string }).email.trim().toLowerCase().slice(0, 120)
        : '';
    return {
      compositeKey: rawEmail ? `acct:${clientIp}|${rawEmail}` : `acct:${clientIp}`,
      ipKey: `ip:${clientIp}`,
    };
  };

  const pruneIfNeeded = (now: number) => {
    if (buckets.size < maxBuckets) return;
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
    while (buckets.size >= maxBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (!oldestKey) break;
      buckets.delete(oldestKey);
    }
  };

  const bump = (key: string, now: number, limit: number): { blocked: boolean; retryAfterSec: number } => {
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      pruneIfNeeded(now);
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { blocked: false, retryAfterSec: 0 };
    }

    // Reinsertar al final para comportamiento LRU
    buckets.delete(key);
    existing.count += 1;
    buckets.set(key, existing);

    if (existing.count > limit) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    return { blocked: false, retryAfterSec: 0 };
  };

  const middleware = ((req: express.Request, res: express.Response, next: express.NextFunction) => {
    const now = Date.now();
    const { compositeKey, ipKey } = extractKeys(req);
    const accountCheck = bump(compositeKey, now, maxAttempts);
    const ipCheck = bump(ipKey, now, maxAttempts * 3);

    if (accountCheck.blocked || ipCheck.blocked) {
      const retryAfterSec = Math.max(accountCheck.retryAfterSec, ipCheck.retryAfterSec);
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        type: 'https://api.sportstock.ai/errors/too-many-requests',
        title: 'Demasiados Intentos de Autenticación',
        status: 429,
        detail: `Se superó el límite de ${maxAttempts} intentos. Reintente en ${retryAfterSec} segundos.`,
        instance: req.originalUrl,
      });
    }

    return next();
  }) as LoginRateLimiterMiddleware;

  middleware.resetSuccess = (req: express.Request) => {
    const { compositeKey } = extractKeys(req);
    buckets.delete(compositeKey);
  };

  return middleware;
}

export const loginRateLimiter = createLoginRateLimiter();

/**
 * Middleware que exige autenticacion estricta (Bearer JWT HS256).
 */
export function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      type: 'https://api.sportstock.ai/errors/unauthorized',
      title: 'No Autorizado',
      status: 401,
      detail: "Se requiere token Bearer de autenticación. Incluya 'Authorization: Bearer <token>'.",
      instance: req.originalUrl,
    });
  }

  const token = authHeader.substring(7).trim();
  const user = verifyToken(token);

  if (!user) {
    return res.status(401).json({
      type: 'https://api.sportstock.ai/errors/invalid-token',
      title: 'Token Inválido o Expirado',
      status: 401,
      detail: 'El token proporcionado no tiene firma válida o ha expirado. Inicie sesión nuevamente.',
      instance: req.originalUrl,
    });
  }

  req.user = user;
  req.tenantId = user.cadena_id;
  return next();
}

/**
 * Middleware de lectura de demostracion academica:
 * - Si ALLOW_PUBLIC_DEMO_READ === 'false', exige Bearer JWT valido (401).
 * - Si el cliente envia cabecera Authorization, DEBE ser un Bearer JWT valido;
 *   si es invalido o expirado responde HTTP 401 (nunca cae a otra cadena).
 * - Solo cuando no existe cabecera Authorization permite lectura demo de Marathon.
 */
export function optionalAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  if (process.env.ALLOW_PUBLIC_DEMO_READ === 'false') {
    return requireAuth(req, res, next);
  }

  const authHeader = req.headers.authorization;
  if (authHeader !== undefined && authHeader.trim().length > 0) {
    return requireAuth(req, res, next);
  }

  req.user = KNOWN_USERS['gerente@marathonsports.cl'];
  req.tenantId = req.user.cadena_id;
  return next();
}

/**
 * Middleware para Control de Acceso Basado en Roles (RBAC).
 */
export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        type: 'https://api.sportstock.ai/errors/unauthorized',
        title: 'No Autorizado',
        status: 401,
        detail: 'Debe iniciar sesión para acceder a este recurso.',
        instance: req.originalUrl,
      });
    }

    if (!allowedRoles.includes(req.user.rol)) {
      return res.status(403).json({
        type: 'https://api.sportstock.ai/errors/forbidden',
        title: 'Acceso Denegado por Rol (RBAC)',
        status: 403,
        detail: `Su rol '${req.user.rol}' no tiene permisos para esta acción. Roles autorizados: ${allowedRoles.join(', ')}.`,
        instance: req.originalUrl,
      });
    }

    return next();
  };
}
