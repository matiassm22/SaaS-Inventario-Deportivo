import dotenv from 'dotenv';
dotenv.config();

const DEFAULT_DEV_JWT_SECRET = 'sportstock-b2b-jwt-auth-secret-key-2026';

const KNOWN_INSECURE_JWT_SECRETS = new Set([
  DEFAULT_DEV_JWT_SECRET,
  'sportstock-local-docker-jwt-secret-change-in-prod',
  'changeme',
  'secret',
]);

const PROD_DEFAULT_ORIGINS = [
  'https://sportstock-frontend.onrender.com',
  'https://sportstock-ai-drab.vercel.app',
];

const DEV_LOCAL_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:3000',
  'http://localhost',
];

function parseAllowedOrigins(raw: string | undefined, nodeEnv: string): string[] {
  const isProd = nodeEnv === 'production';
  if (!raw || raw.trim().length === 0) {
    return isProd ? [...PROD_DEFAULT_ORIGINS] : [...PROD_DEFAULT_ORIGINS, ...DEV_LOCAL_ORIGINS];
  }

  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && !(isProd && origin === '*'));
}

/**
 * Determina si la clave configurada para Supabase corresponde a una clave de servicio
 * capaz de operar con RLS habilitado (formato moderno sb_secret_* o JWT con role=service_role).
 */
export function isValidSupabaseServiceKey(key: string | undefined): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.startsWith('sb_publishable_') || trimmed.includes('tu-service-role-key')) {
    return false;
  }
  if (trimmed.startsWith('sb_secret_') && trimmed.length >= 20) {
    return true;
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3) return false;
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const decoded = JSON.parse(
      Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf-8')
    ) as { role?: unknown };
    return decoded.role === 'service_role';
  } catch {
    return false;
  }
}

const nodeEnv = process.env.NODE_ENV || 'development';
const configuredJwtSecret = process.env.JWT_SECRET?.trim();

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv,
  jwtSecret: configuredJwtSecret || DEFAULT_DEV_JWT_SECRET,
  isUsingDefaultJwtSecret: !configuredJwtSecret || KNOWN_INSECURE_JWT_SECRETS.has(configuredJwtSecret),
  allowedOrigins: parseAllowedOrigins(process.env.ALLOWED_ORIGINS, nodeEnv),
  supabase: {
    url: (process.env.SUPABASE_URL || '').trim(),
    anonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
    serviceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  },
  defaultCadenaId: process.env.DEFAULT_CADENA_ID || '11111111-1111-1111-1111-111111111111',
};

/**
 * Valida la configuracion de seguridad critica al arrancar en produccion.
 * Solo se omite cuando NODE_ENV === 'test'.
 */
export function validateProductionSecurityConfig(): void {
  if (process.env.NODE_ENV === 'test') {
    return;
  }

  if (config.nodeEnv === 'production') {
    if (!configuredJwtSecret || KNOWN_INSECURE_JWT_SECRETS.has(configuredJwtSecret)) {
      throw new Error(
        'Configuracion insegura: debe definir JWT_SECRET con un secreto propio en produccion.'
      );
    }
    if (configuredJwtSecret.length < 32) {
      throw new Error(
        'Configuracion insegura: JWT_SECRET debe tener al menos 32 caracteres en produccion.'
      );
    }
  }
}
