import { getErrorMessage, IngestionRow } from '../types/index.js';
import { db } from './db.service.js';

export type JobStatus = 'PENDIENTE' | 'EN_PROCESO' | 'COMPLETADO' | 'PARCIAL' | 'FALLIDO';

export interface BackgroundJob {
  id: string;
  cadena_id: string;
  tipo: 'INGESTA_MASIVA' | 'CALCULO_PREDICTIVO';
  estado: JobStatus;
  progreso: number;
  totalRegistros: number;
  registrosProcesados: number;
  creadoEn: string;
  finalizadoEn?: string;
  error?: string;
}

/**
 * Servicio de Colas y Computo Asincrono.
 * En modo SUPABASE_POSTGRESQL persiste el estado del trabajo en lotes_ingesta
 * para sobrevivir reinicios de instancia.
 */
export class QueueService {
  private static readonly MAX_RETAINED_JOBS = 200;
  private static readonly JOB_TTL_MS = 60 * 60 * 1000;
  private jobs: Map<string, BackgroundJob> = new Map();

  private pruneExpiredJobs(): void {
    const cutoff = Date.now() - QueueService.JOB_TTL_MS;
    for (const [id, job] of this.jobs.entries()) {
      if (job.finalizadoEn && Date.parse(job.finalizadoEn) < cutoff) {
        this.jobs.delete(id);
      }
    }
    while (this.jobs.size > QueueService.MAX_RETAINED_JOBS) {
      const oldestKey = this.jobs.keys().next().value;
      if (!oldestKey) break;
      this.jobs.delete(oldestKey);
    }
  }

  public async enqueueIngestionJob(
    cadenaId: string,
    lotCode: string,
    source: string,
    rows: IngestionRow[],
    errors: { row: number; error: string }[] = [],
    actor?: { nombre: string; rol: string }
  ): Promise<BackgroundJob> {
    const job: BackgroundJob = {
      id: lotCode,
      cadena_id: cadenaId,
      tipo: 'INGESTA_MASIVA',
      estado: 'PENDIENTE',
      progreso: 0,
      totalRegistros: rows.length,
      registrosProcesados: 0,
      creadoEn: new Date().toISOString(),
    };

    this.pruneExpiredJobs();
    this.jobs.set(job.id, job);

    if (db.isSupabaseActive()) {
      await db.registerPendingIngestionLot(cadenaId, lotCode, source, rows.length + errors.length);
    }

    setImmediate(async () => {
      try {
        job.estado = 'EN_PROCESO';
        job.progreso = 15;

        const batchRes = await db.saveIngestionBatch(cadenaId, lotCode, source, rows, errors);

        job.registrosProcesados = batchRes.processed;
        job.progreso = 100;
        job.estado =
          batchRes.estado === 'FALLIDO'
            ? 'FALLIDO'
            : batchRes.estado === 'VALIDADO_CON_ALERTAS'
            ? 'PARCIAL'
            : 'COMPLETADO';
        job.finalizadoEn = new Date().toISOString();

        await db.addEmployeeAuditLog(cadenaId, {
          empleado: actor?.nombre || 'Sistema Ingesta',
          rol: actor?.rol || 'ADMIN_TI',
          tipo_gestion: 'Ingesta Masiva Asíncrona',
          sucursal: 'Central',
          terminal: source,
          detalle: `Lote asíncrono ${lotCode}: ${batchRes.processed} filas persistidas, ${batchRes.failed} con error.`,
          estado: batchRes.estado === 'FALLIDO' ? 'RECHAZADO' : batchRes.failed > 0 ? 'AUDITADO' : 'EXITOSO',
        });
      } catch (err: unknown) {
        job.estado = 'FALLIDO';
        job.progreso = 100;
        job.error = getErrorMessage(err, 'Error en procesamiento asíncrono');
        job.finalizadoEn = new Date().toISOString();
      }
    });

    return job;
  }

  public async getJob(jobId: string, cadenaId: string): Promise<BackgroundJob | undefined> {
    const memJob = this.jobs.get(jobId);
    if (memJob) {
      return memJob.cadena_id === cadenaId ? memJob : undefined;
    }

    if (db.isSupabaseActive()) {
      const persisted = await db.getPersistedJobStatus(jobId, cadenaId);
      if (persisted) {
        return persisted;
      }
    }

    return undefined;
  }
}

export const queueService = new QueueService();
