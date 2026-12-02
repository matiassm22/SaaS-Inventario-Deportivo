import { HttpError, IngestionRow, IngestionRowSchema } from '../types/index.js';

export interface IngestionResult {
  lotCode: string;
  source: string;
  totalRecords: number;
  validRecords: number;
  failedRecords: number;
  validRows: IngestionRow[];
  errors: { row: number; error: string }[];
}

/**
 * Detecta el delimitador dominante (coma o punto y coma) en la línea de encabezados fuera de comillas.
 */
function detectDelimiter(csvText: string): ',' | ';' {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (ch === '"') {
      if (inQuotes && csvText[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') break;
      if (ch === ',') commas++;
      else if (ch === ';') semicolons++;
    }
  }

  return semicolons > commas ? ';' : ',';
}

/**
 * Parsea un documento CSV completo conforme a RFC 4180:
 * soporta comillas dobles, comas/punto y coma internos, comillas escapadas ("")
 * y saltos de línea dentro de campos entrecomillados.
 */
function parseCSVRecords(csvText: string, delimiter: ',' | ';'): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.trim().length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && csvText[i + 1] === '\n') {
        i++;
      }
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        records.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      records.push(row);
    }
  }

  return records;
}

export class IngestionService {
  /**
   * Procesa texto CSV conforme a RFC 4180 (delimitado por comas o punto y coma) y valida con Zod.
   */
  public parseCSV(csvContent: string, sourceName = 'archivo.csv'): IngestionResult {
    const normalized = csvContent.replace(/^\uFEFF/, '');
    const delimiter = detectDelimiter(normalized);
    const records = parseCSVRecords(normalized, delimiter);

    if (records.length < 2) {
      throw new HttpError(
        400,
        'El archivo CSV debe contener una fila de encabezados y al menos una fila de datos.'
      );
    }

    const headers = records[0].map((h) => h.trim().toLowerCase());
    const validRows: IngestionRow[] = [];
    const errors: { row: number; error: string }[] = [];

    for (let i = 1; i < records.length; i++) {
      const values = records[i];
      if (values.length < headers.length) {
        errors.push({
          row: i,
          error: `Fila truncada: se esperaban ${headers.length} columnas y se recibieron ${values.length}.`,
        });
        continue;
      }

      const rowObj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        rowObj[h] = values[idx] ?? '';
      });

      const parsed = IngestionRowSchema.safeParse(rowObj);
      if (parsed.success) {
        validRows.push(parsed.data);
      } else {
        errors.push({
          row: i,
          error: parsed.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join(', '),
        });
      }
    }

    const lotCode = `LT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    return {
      lotCode,
      source: sourceName,
      totalRecords: records.length - 1,
      validRecords: validRows.length,
      failedRecords: errors.length,
      validRows,
      errors,
    };
  }

  /**
   * Procesa lotes JSON directos enviados por la API del ERP.
   */
  public parseJSONBatch(records: unknown[], sourceName = 'API REST ERP'): IngestionResult {
    const validRows: IngestionRow[] = [];
    const errors: { row: number; error: string }[] = [];

    records.forEach((rec, idx) => {
      const parsed = IngestionRowSchema.safeParse(rec);
      if (parsed.success) {
        validRows.push(parsed.data);
      } else {
        errors.push({
          row: idx + 1,
          error: parsed.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join(', '),
        });
      }
    });

    const lotCode = `API-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    return {
      lotCode,
      source: sourceName,
      totalRecords: records.length,
      validRecords: validRows.length,
      failedRecords: errors.length,
      validRows,
      errors,
    };
  }
}

export const ingestionService = new IngestionService();
