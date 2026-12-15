import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as hq from '../src/index.js';

describe('contrato con el servidor', () => {
  it('usa camelCase', () => {
    const body = hq.simulationBody(hq.QuantumCircuit.bell(), new hq.RunOptions({ shots: 2048 }));
    assert.equal(body.numQubits, 2);
    assert.equal(body.shots, 2048);
    assert.equal(body.basis, 'Z');
    assert.equal(body.simulationMethod, 'auto');
    assert.equal(body.priority, 'normal');
    assert.ok(body.gates && body.measurements);
  });

  it('los nombres de compuerta coinciden con el contrato', () => {
    const { gates } = hq.simulationBody(hq.QuantumCircuit.bell(), new hq.RunOptions());
    assert.deepEqual(gates[0], { name: 'h', targets: [0] });
    assert.deepEqual(gates[1], { name: 'cx', targets: [1], controls: [0] });
  });

  it('el ángulo viaja', () => {
    const c = new hq.QuantumCircuit(1).ry(0, 1.25).measureAll();
    const { gates } = hq.simulationBody(c, new hq.RunOptions());
    assert.equal(gates[0].name, 'ry');
    assert.equal(gates[0].angle, 1.25);
  });

  it('el servicio viaja como servicio', () => {
    const body = hq.simulationBody(hq.QuantumCircuit.bell(),
      new hq.RunOptions({ shots: 10, service: hq.Service.CURIOSITY }));
    assert.equal(body.servicio, 'Curiosity');
  });

  it('forma de las mediciones', () => {
    const body = hq.simulationBody(hq.QuantumCircuit.bell(), new hq.RunOptions());
    assert.deepEqual(body.measurements[0], { qubits: [0, 1], classicalBits: [0, 1] });
  });

  it('el ruido nunca llega al servidor', () => {
    const body = hq.simulationBody(hq.QuantumCircuit.bell(),
      new hq.RunOptions({ noise: new hq.NoiseModel({ dephasing: 0.1 }) }));
    assert.ok(!('noise' in body));
  });
});

describe('viaje redondo con el compositor', () => {
  const roundTrip = (circuit) => {
    const body = hq.circuitCreateBody(circuit, circuit.name ?? 'x');
    body.id = 'circuito-1';
    return hq.circuitFromStored(JSON.parse(JSON.stringify(body)));
  };

  it('usa snake_case', () => {
    const body = hq.circuitCreateBody(hq.QuantumCircuit.bell(), 'Bell');
    assert.equal(body.num_qubits, 2);
    assert.equal(body.num_classical_bits, 2);
    assert.equal(body.is_private, true);
  });

  it('las mediciones sí se guardan', () => {
    const body = hq.circuitCreateBody(hq.QuantumCircuit.bell(), 'Bell');
    assert.equal(body.gates.filter((g) => g.type === 'measure').length, 2);
  });

  it('las compuertas sobreviven', () => {
    const original = new hq.QuantumCircuit(3, { name: 'Rico' })
      .h(0).rx(1, 0.37).cx(0, 1).u(2, 0.2, 0.4, 0.6).ccx(0, 1, 2).measureAll();
    const back = roundTrip(original);
    assert.equal(back.gates.length, original.gates.length);
    original.gates.forEach((expected, index) => {
      const actual = back.gates[index];
      assert.equal(actual.kind, expected.kind);
      assert.deepEqual([...actual.targets], [...expected.targets]);
      assert.deepEqual([...actual.controls], [...expected.controls]);
      assert.deepEqual([...actual.angles], [...expected.angles]);
    });
  });

  it('conserva la rejilla', () => {
    const original = hq.QuantumCircuit.ghz(3);
    const back = roundTrip(original);
    assert.deepEqual(back.placedGates.map((p) => p.column),
      original.placedGates.map((p) => p.column));
    assert.equal(back.depth, original.depth);
  });

  it('las mediciones sobreviven', () => {
    const back = roundTrip(hq.QuantumCircuit.bell());
    assert.ok(back.hasMeasurements);
    assert.deepEqual([...back.measurements[0].qubits], [0, 1]);
  });

  it('el circuito recuperado se ejecuta', async () => {
    const back = roundTrip(hq.QuantumCircuit.ghz(3));
    const run = await new hq.LocalSimulator({ seed: 5 }).run(back, { shots: 1024 });
    const correlated = run.counts.probability('000') + run.counts.probability('111');
    assert.ok(Math.abs(correlated - 1) < 1e-12);
  });

  it('el circuito recuperado se puede extender', () => {
    const back = roundTrip(hq.QuantumCircuit.bell());
    const previous = back.depth;
    back.x(0);
    assert.equal(back.placedGates.at(-1).column, previous);
    assert.equal(back.depth, previous + 1);
  });

  it('sin compuertas lanza', () => {
    assert.throws(() => hq.circuitFromStored({ id: 'x', num_qubits: 2 }), hq.MissingCircuitData);
  });

  it('tolera compuertas sin controles ni parámetros', () => {
    const circuit = hq.circuitFromStored({
      id: 'x',
      num_qubits: 2,
      num_classical_bits: 2,
      gates: [{ type: 'h', column: 0, row: 0, qubits: { targets: [0] } }],
    });
    assert.equal(circuit.gates[0].kind, hq.GateKind.H);
    assert.equal(circuit.gates[0].controls.length, 0);
  });
});

describe('errores y registro', () => {
  it('saldo insuficiente es su propio caso', () => {
    const error = hq.mapError(400, '{"detail": "Insufficient credit balance"}', null);
    assert.ok(error instanceof hq.InsufficientCredits);
    assert.equal(error.retryable, false);
  });

  it('401 es API key inválida', () => {
    assert.ok(hq.mapError(401, '', null) instanceof hq.InvalidAPIKey);
  });

  it('5xx es reintentable', () => {
    const error = hq.mapError(503, '', null);
    assert.ok(error.retryable);
    assert.equal(error.statusCode, 503);
  });

  it('aplana el detalle de validación', () => {
    const error = hq.mapError(422, '{"detail": [{"msg": "campo"}, {"msg": "falta"}]}', null);
    assert.ok(error.message.includes('campo; falta'));
  });

  it('cada error tiene sugerencia', () => {
    const errors = [new hq.InvalidAPIKey(), new hq.InsufficientCredits(), new hq.Forbidden(),
      new hq.NotFound(), new hq.InvalidRequest(), new hq.RateLimited(),
      new hq.ServerError(500), new hq.TransportError(new Error('x')),
      new hq.MissingCredential(), new hq.TooManyQubits(30, 22)];
    for (const error of errors) assert.ok(hq.hintFor(error).length > 0);
  });

  it('el registro respeta el nivel', () => {
    const logger = new hq.MemoryLogger({ level: hq.LogLevel.WARNING });
    const client = new hq.HarmoniQClient({ credential: hq.Credential.apiKey('qk_test_x'), logger });
    assert.equal(client.logger.events.length, 0);
    logger.log({ level: hq.LogLevel.ERROR, outcome: 'failure', category: 'red', message: 'x', details: [] });
    logger.log({ level: hq.LogLevel.INFO, outcome: 'success', category: 'red', message: 'y', details: [] });
    assert.equal(logger.events.length, 1);
  });

  it('un circuito inválido se registra sin tocar la red', async () => {
    const logger = new hq.MemoryLogger();
    const client = new hq.HarmoniQClient({ credential: hq.Credential.apiKey('qk_test_x'), logger });
    const circuit = new hq.QuantumCircuit(1);
    circuit.apply(new hq.Gate(hq.GateKind.RX, [0]));
    await assert.rejects(() => client.run(circuit, { shots: 8 }), hq.CircuitError);
    assert.ok(logger.events.some((e) => e.category === 'circuito' && e.outcome === 'failure'));
  });

  it('las credenciales nunca se imprimen', () => {
    const credential = hq.Credential.apiKey('qk_live_SECRETO_REAL');
    assert.ok(!credential.redacted.includes('SECRETO_REAL'));
    assert.ok(credential.redacted.startsWith('apiKey(qk_live_'));
  });

  it('el reporte muestra los fallos', () => {
    const diagnostics = new hq.Diagnostics({
      backend: 'PlanQ',
      credential: 'apiKey(qk_test_…)',
      checks: [
        new hq.Check({ name: 'Configuración', passed: true, detail: 'ok', critical: true }),
        new hq.Check({
          name: 'Orden de bits', passed: false, critical: true,
          detail: 'DESACUERDO: local da 10 y el servidor da 01',
        })],
    });
    assert.ok(!diagnostics.allPassed);
    assert.equal(diagnostics.criticalFailures.length, 1);
    assert.ok(diagnostics.report.includes('DESACUERDO'));
  });

  it('el resultado esperado pone el cúbit 0 a la izquierda', () => {
    const circuit = new hq.QuantumCircuit(3).x(0).measureAll();
    assert.equal(hq.expectedOutcome(circuit), '100');
  });

  it('diagnosticar sin credencial falla sin reventar', async () => {
    const client = new hq.HarmoniQClient({ logger: new hq.SilentLogger() });
    const diagnostics = await client.diagnose({ runLiveCircuit: false });
    assert.ok(!diagnostics.allPassed);
    assert.ok(diagnostics.criticalFailures.length > 0);
  });

  it('una API key vacía se rechaza sin red', async () => {
    await assert.rejects(() => hq.connect({ apiKey: '   ', logLevel: hq.LogLevel.SILENT }),
      hq.InvalidAPIKey);
  });
});
