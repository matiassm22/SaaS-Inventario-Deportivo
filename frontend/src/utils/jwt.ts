export interface DecodedJwtClaims {
  id?: string
  email?: string
  nombre?: string
  rol?: string
  cadena_id?: string
  cadena_nombre?: string
  sucursal_id?: string
  iat?: number
  exp?: number
}

function decodeBase64Url(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
    const padLen = (4 - (normalized.length % 4)) % 4
    const padded = normalized + '='.repeat(padLen)
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export function decodeJwtPayload(token: string | null): DecodedJwtClaims | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const jsonText = decodeBase64Url(parts[1])
  if (!jsonText) return null
  try {
    const parsed = JSON.parse(jsonText) as DecodedJwtClaims
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Valida formato JWT de 3 segmentos y que el claim `exp` exista y no haya vencido.
 */
export function isTokenActive(token: string | null, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const payload = decodeJwtPayload(token)
  if (!payload || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    return false
  }
  return payload.exp > nowSec
}
