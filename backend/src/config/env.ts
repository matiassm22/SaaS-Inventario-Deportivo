import dotenv from 'dotenv';
dotenv.config();

const DEFAULT_JWT_SECRET = 'sportstock-b2b-jwt-auth-secret-key-2026';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://sportstock-frontend.onrender.com',
  'https://sportstock-ai.vercel.app',
  'https://sportstock-ai-drab.vercel.app',
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:3000',
  'http://localhost',
];

function parseAllowedOrigins(raw?: string): string[] {
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_ALLOWED_ORIGINS;
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

const configuredJwtSecret = process.env.JWT_SECRET?.trim();

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: configuredJwtSecret || DEFAULT_JWT_SECRET,
  isUsingDefaultJwtSecret: !configuredJwtSecret,
  allowedOrigins: parseAllowedOrigins(process.env.ALLOWED_ORIGINS),
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
  },
  supabase: {
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  },
  defaultCadenaId: process.env.DEFAULT_CADENA_ID || '11111111-1111-1111-1111-111111111111',
};

/**
 * Valida la configuración de seguridad crítica al arrancar en producción.
 */
export function validateProductionSecurityConfig(): void {
  const isTestRunner =
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some((arg) => arg.includes('tests/runner'));

  if (config.nodeEnv === 'production' && !isTestRunner && config.isUsingDefaultJwtSecret) {
    if (process.env.ALLOW_DEFAULT_JWT === 'true') {
      console.warn(
        '[SECURITY] Ejecutando en producción con JWT_SECRET por defecto habilitado explícitamente (ALLOW_DEFAULT_JWT=true).'
      );
      return;
    }
    throw new Error(
      'Configuración insegura: debe definir la variable de entorno JWT_SECRET en producción.'
    );
  }
}
