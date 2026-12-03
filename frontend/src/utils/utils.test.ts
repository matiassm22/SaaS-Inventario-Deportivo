import { describe, expect, it } from 'vitest'
import { decodeJwtPayload, isTokenActive } from './jwt'
import { buildSafeCsv, parseCsvRecords, sanitizeCsvCell } from './csv'
import {
  formatRoleLabel,
  mapApiBatchRow,
  mapApiBranch,
  mapApiEmployeeLog,
  mapApiOrder,
  mapApiProduct,
  productKey,
} from './mappers'

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  const body = btoa(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `${header}.${body}.sig`
}

describe('jwt utils', () => {
  it('decodifica claims validos y valida expiracion', () => {
    const token = makeFakeJwt({
      id: 'u-1',
      rol: 'GERENTE_OPERACIONES',
      cadena_id: '11111111-1111-1111-1111-111111111111',
      exp: 2_000_000_000,
    })
    const decoded = decodeJwtPayload(token)
    expect(decoded?.rol).toBe('GERENTE_OPERACIONES')
    expect(decoded?.cadena_id).toBe('11111111-1111-1111-1111-111111111111')
    expect(isTokenActive(token, 1_900_000_000)).toBe(true)
    expect(isTokenActive(token, 2_000_000_001)).toBe(false)
  })

  it('rechaza tokens sin exp o malformados', () => {
    const noExp = makeFakeJwt({ id: 'u-1' })
    expect(isTokenActive(noExp)).toBe(false)
    expect(isTokenActive('invalido')).toBe(false)
    expect(isTokenActive(null)).toBe(false)
  })
})

describe('csv utils', () => {
  it('neutraliza inyeccion de formulas OWASP incluyendo signo igual de ancho completo', () => {
    expect(sanitizeCsvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"')
    expect(sanitizeCsvCell('+1+1')).toBe('"\'+1+1"')
    expect(sanitizeCsvCell('-cmd')).toBe('"\'-cmd"')
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe('"\'@SUM(A1:A2)"')
    expect(sanitizeCsvCell('\uFF1D2+2')).toBe('"\'\uFF1D2+2"')
    expect(sanitizeCsvCell('Normal text')).toBe('"Normal text"')
  })

  it('construye y parsea CSV RFC 4180 con comillas, comas y punto y coma', () => {
    const csv = buildSafeCsv(['sku', 'nombre'], [['RUN-001', 'Nike, "Vaporfly" 3']])
    const parsed = parseCsvRecords(csv)
    expect(parsed).toEqual([
      ['sku', 'nombre'],
      ['RUN-001', 'Nike, "Vaporfly" 3'],
    ])

    const semi = parseCsvRecords('\uFEFFsku;stock\r\nRUN-001;12\r\nFB-001;4')
    expect(semi).toEqual([
      ['sku', 'stock'],
      ['RUN-001', '12'],
      ['FB-001', '4'],
    ])
  })
})

describe('mappers utils', () => {
  it('genera clave compuesta por sucursal y SKU y formatea roles en espanol', () => {
    expect(productKey({ sucursal_id: 'SUC-01', sku_id: 'RUN-001' })).toBe('SUC-01:RUN-001')
    expect(formatRoleLabel('GERENTE_OPERACIONES')).toBe('Gerente de Operaciones')
    expect(formatRoleLabel('ENCARGADO_TIENDA')).toBe('Encargado de Tienda')
    expect(formatRoleLabel('ADMIN_TI')).toBe('Administrador TI')
    expect(formatRoleLabel(undefined)).toBe('Modo consulta')
  })

  it('mapea payloads incompletos sin lanzar excepciones', () => {
    const branch = mapApiBranch({ codigo: 'SUC-02', nombre: 'Parque Arauco', lead_time_dias: 0 })
    expect(branch.codigo).toBe('SUC-02')
    expect(branch.lead_time_dias).toBe(1)

    const prod = mapApiProduct({ sku_codigo: 'SPA-001', stock_actual: -4, disciplina: 'DESCONOCIDA' })
    expect(prod.sku_id).toBe('SPA-001')
    expect(prod.stock_actual).toBe(0)
    expect(prod.disciplina).toBe('OTRO')

    const order = mapApiOrder({ id: 'ord-1', sku_codigo: 'RUN-001', estado: 'OTRO', confidence_score: 140 })
    expect(order.estado).toBe('PENDIENTE')
    expect(order.confidence_score).toBe(100)

    const batch = mapApiBatchRow({ id: 'L-1', source: null, tone: 'bad' })
    expect(batch.source).toBe('API REST')
    expect(batch.tone).toBe('success')

    const emp = mapApiEmployeeLog({ empleado: null, estado: 'OTRO' })
    expect(emp.empleado).toBe('Usuario del sistema')
    expect(emp.estado).toBe('VERIFICADO')
  })
})
