import { describe, it } from 'node:test';
import assert from 'node:assert';
import { ForecastingService } from '../services/forecasting.service.js';

describe('Motor Predictivo y Fórmula de Reposición (Regla de Negocio 3)', () => {
  const forecasting = new ForecastingService();

  it('Debe calcular la cantidad sugerida aplicando la fórmula de retail deportivo para SKU crítico', () => {
    // Caso de SKU en quiebre crítico (stock actual bajo = 3 u., demanda semanal histórica = 25 u.)
    const forecast = forecasting.calculateSKUForecast({
      skuCodigo: 'RUN-001',
      nombre: 'Nike Vaporfly 3',
      disciplina: 'RUNNING',
      sucursalId: 'suc-1',
      leadTimeDias: 3,
      stockActual: 3,
      stockTransito: 0,
      ventasHistoricasSemanales: [25, 28, 22, 30],
      horizonteSemanas: 6,
    });

    assert.strictEqual(forecast.skuCodigo, 'RUN-001');
    assert.strictEqual(forecast.stockActual, 3);
    assert.ok(forecast.stockSeguridad > 0, 'Debe calcular stock de seguridad');
    assert.ok(forecast.cantidadSugerida > 0, 'La cantidad sugerida debe ser positiva para un quiebre crítico');
    assert.ok(forecast.confidenceScore >= 80, 'El nivel de confianza algorítmica debe ser >= 80%');
    assert.strictEqual(forecast.curvaSemanal.length, 6, 'Debe generar curva para las 6 semanas del horizonte');
  });

  it('No debe sugerir reposición cuando el stock actual cubre holgadamente la demanda', () => {
    // Caso con stock actual excedente (150 u.)
    const forecast = forecasting.calculateSKUForecast({
      skuCodigo: 'FUT-104',
      nombre: 'Camiseta Local Oficial',
      disciplina: 'FUTBOL',
      sucursalId: 'suc-2',
      leadTimeDias: 2,
      stockActual: 150,
      stockTransito: 20,
      ventasHistoricasSemanales: [15, 12, 14, 16],
      horizonteSemanas: 4,
    });

    assert.strictEqual(forecast.cantidadSugerida, 0, 'Un SKU con stock abundante debe arrojar 0 unidades sugeridas');
    assert.strictEqual(forecast.curvaSemanal.length, 4);
  });

  it('RNF-02: Debe procesar un lote de 500 SKUs en menos de 3.000 ms', () => {
    const disciplinas = ['RUNNING', 'FUTBOL', 'FITNESS', 'TRAIL', 'OUTDOOR'] as const;
    const start = performance.now();

    const results = Array.from({ length: 500 }, (_, idx) =>
      forecasting.calculateSKUForecast({
        skuCodigo: `SKU-${String(idx + 1).padStart(4, '0')}`,
        nombre: `Producto Deportivo ${idx + 1}`,
        disciplina: disciplinas[idx % disciplinas.length],
        sucursalId: `SUC-0${(idx % 3) + 1}`,
        leadTimeDias: 2 + (idx % 3),
        stockActual: (idx % 40) + 1,
        stockTransito: 0,
        ventasHistoricasSemanales: [12, 15, 14, 18, 21, 23],
        horizonteSemanas: 8,
      })
    );

    const elapsedMs = performance.now() - start;

    assert.strictEqual(results.length, 500);
    assert.strictEqual(results[0].curvaSemanal.length, 8);
    assert.ok(elapsedMs < 3000, `RNF-02 excedido: 500 SKUs tardaron ${elapsedMs.toFixed(2)} ms`);
  });

  it('Debe respetar multiplicadores estacionales personalizados (factorEstacionalOverride)', () => {
    const base = forecasting.calculateSKUForecast({
      skuCodigo: 'RUN-001',
      nombre: 'Nike Vaporfly 3',
      disciplina: 'RUNNING',
      sucursalId: 'SUC-01',
      leadTimeDias: 3,
      stockActual: 3,
      ventasHistoricasSemanales: [20, 20, 20, 20],
      horizonteSemanas: 4,
      factorEstacionalOverride: 1.0,
    });

    const peak = forecasting.calculateSKUForecast({
      skuCodigo: 'RUN-001',
      nombre: 'Nike Vaporfly 3',
      disciplina: 'RUNNING',
      sucursalId: 'SUC-01',
      leadTimeDias: 3,
      stockActual: 3,
      ventasHistoricasSemanales: [20, 20, 20, 20],
      horizonteSemanas: 4,
      factorEstacionalOverride: 1.8,
    });

    assert.ok(peak.demandaAcumulada > base.demandaAcumulada, 'Un factor estacional mayor debe elevar la demanda proyectada');
  });
});
