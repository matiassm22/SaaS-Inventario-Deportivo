// Neutraliza caracteres que disparan formulas en hojas de calculo (OWASP CSV Injection),
// incluyendo signo igual de ancho completo (\uFF1D). Nota: numeros negativos (-5) tambien se prefijan con comilla simple.
const FORMULA_TRIGGER_REGEX = /^[\t\r\n]*[=+\-@\uFF1D]/

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value)
  const neutralized = FORMULA_TRIGGER_REGEX.test(raw) ? `'${raw}` : raw
  const escaped = neutralized.replace(/"/g, '""')
  return `"${escaped}"`
}

export function buildSafeCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(',')
  const bodyLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','))
  return [headerLine, ...bodyLines].join('\n')
}

export function downloadSafeCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const csvContent = '\uFEFF' + buildSafeCsv(headers, rows)
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Parser CSV compatible con RFC 4180 (comillas dobles, comillas escapadas, coma o punto y coma).
 */
export function parseCsvRecords(csvText: string): string[][] {
  const normalized = csvText.replace(/^\uFEFF/, '')
  let inQuotes = false
  let commas = 0
  let semicolons = 0
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]
    if (ch === '"') {
      if (inQuotes && normalized[i + 1] === '"') i++
      else inQuotes = !inQuotes
    } else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') break
      if (ch === ',') commas++
      else if (ch === ';') semicolons++
    }
  }
  const delimiter = semicolons > commas ? ';' : ','

  const records: string[][] = []
  let row: string[] = []
  let field = ''
  inQuotes = false

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"' && field.trim().length === 0) {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(field.trim())
      field = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && normalized[i + 1] === '\n') i++
      row.push(field.trim())
      if (row.some((cell) => cell.length > 0)) records.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim())
    if (row.some((cell) => cell.length > 0)) records.push(row)
  }

  return records
}
