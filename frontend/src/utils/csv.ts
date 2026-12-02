const FORMULA_TRIGGER_REGEX = /^[\t\r\n]*[=+\-@]/

/**
 * Sanitiza una celda CSV contra CSV Formula Injection (OWASP)
 * y aplica escape estándar RFC 4180.
 */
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
