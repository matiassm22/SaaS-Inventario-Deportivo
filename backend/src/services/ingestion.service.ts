import crypto from 'node:crypto';
import { HttpError, IngestionRow, IngestionRowSchema } from '../types/index.js';

export const MAX_INGESTION_ROWS = 5000;

export interface IngestionResult {
  lotCode: string;
  source: string;
  totalRecords: number;
  validRecords: number;
  failedRecords: number;
  validRows: IngestionRow[];
  errors: { row: number; error: string }[];
}

function generateLotCode(prefix: 'LT' | 'API'): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const uniquePart = crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `${prefix}-${datePart}-${uniquePart}`;
}

/**
 * Detecta el delimitador dominante (coma o punto y coma) en la linea de encabezados fuera de comillas.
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
 * Parsea un documento CSV conforme a RFC 4180:
 * soporta comillas dobles, delimitadores internos, comillas escapadas ("")
 * y saltos de linea dentro de campos entrecomillados.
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
   * Procesa texto CSV conforme a RFC 4180 y valida cada fila con Zod.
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

    if (records.length - 1 > MAX_INGESTION_ROWS) {
      throw new HttpError(
        413,
        `El lote excede el máximo permitido de ${MAX_INGESTION_ROWS} filas por envío.`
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

    return {
      lotCode: generateLotCode('LT'),
      source: sourceName.slice(0, 200),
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
    if (records.length > MAX_INGESTION_ROWS) {
      throw new HttpError(
        413,
        `El lote JSON excede el máximo permitido de ${MAX_INGESTION_ROWS} registros por envío.`
      );
    }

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

    return {
      lotCode: generateLotCode('API'),
      source: sourceName.slice(0, 200),
      totalRecords: records.length,
      validRecords: validRows.length,
      failedRecords: errors.length,
      validRows,
      errors,
    };
  }
}

export const ingestionService = new IngestionService();
