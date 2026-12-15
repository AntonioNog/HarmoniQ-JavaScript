import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as hq from '../src/index.js';

const SIM = new hq.LocalSimulator({ seed: 20261214 });
const close = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) < tol, `${a} ≠ ${b}`);

describe('simulador: contra valores calculables a mano', () => {
  it('estado inicial es |0…0>', () => {
    const state = SIM.statevector(new hq.QuantumCircuit(2));
    close(state.probability('00'), 1);
    close(state.norm, 1);
  });

  it('X voltea a |1>', () => {
    close(SIM.statevector(new hq.QuantumCircuit(1).x(0)).probability('1'), 1);
  });

  it('el cúbit 0 es el carácter de más a la izquierda', () => {
    close(SIM.statevector(new hq.QuantumCircuit(3).x(0)).probability('100'), 1);
  });

  it('vector de estado de Bell', () => {
    const state = SIM.statevector(hq.QuantumCircuit.bell());
    close(state.probability('00'), 0.5);
    close(state.probability('11'), 0.5);
    close(state.probability('01'), 0);
  });

  it('el entrelazamiento encoge el vector de Bloch', () => {
    const state = SIM.statevector(hq.QuantumCircuit.bell());
    for (const qubit of [0, 1]) {
      const { x, y, z } = state.bloch(qubit);
      close(Math.sqrt(x * x + y * y + z * z), 0);
    }
  });

  it('Bloch de estados puros', () => {
    close(SIM.statevector(new hq.QuantumCircuit(1)).bloch(0).z, 1);
    close(SIM.statevector(new hq.QuantumCircuit(1).h(0)).bloch(0).x, 1);
    close(SIM.statevector(new hq.QuantumCircuit(1).h(0).s(0)).bloch(0).y, 1);
  });

  it('RX(pi) equivale a X', () => {
    close(SIM.statevector(new hq.QuantumCircuit(1).rx(0, Math.PI)).probability('1'), 1);
  });

  it('RY sigue sin²(θ/2)', () => {
    for (let step = 0; step <= 8; step += 1) {
      const theta = (step / 8) * Math.PI;
      const state = SIM.statevector(new hq.QuantumCircuit(1).ry(0, theta));
      close(state.probability('1'), Math.sin(theta / 2) ** 2);
    }
  });

  it('RZ solo cambia la fase', () => {
    close(SIM.statevector(new hq.QuantumCircuit(1).h(0).rz(0, 1.234)).probability('0'), 0.5);
  });

  it('tabla de verdad de Toffoli', () => {
    close(SIM.statevector(new hq.QuantumCircuit(3).x(0).x(1).ccx(0, 1, 2)).probability('111'), 1);
    close(SIM.statevector(new hq.QuantumCircuit(3).x(0).ccx(0, 1, 2)).probability('100'), 1);
  });

  it('swap', () => {
    close(SIM.statevector(new hq.QuantumCircuit(2).x(0).swap(0, 1)).probability('01'), 1);
  });

  it('cz aplica fase solo a |11>', () => {
    const state = SIM.statevector(new hq.QuantumCircuit(2).x(0).x(1).cz(0, 1));
    close(state.amplitude('11').re, -1);
  });

  it('rzz es diagonal', () => {
    const state = SIM.statevector(new hq.QuantumCircuit(2).h(0).h(1).rzz(0, 1, 0.7));
    for (const base of ['00', '01', '10', '11']) close(state.probability(base), 0.25);
  });

  it('QFT sobre |0…0> es uniforme', () => {
    const state = SIM.statevector(hq.QuantumCircuit.qft(3));
    for (let i = 0; i < 8; i += 1) close(state.probabilities[i], 1 / 8);
  });

  it('reset vuelve a |0>', () => {
    close(SIM.statevector(new hq.QuantumCircuit(1).x(0).reset(0)).probability('0'), 1);
  });

  it('la norma se conserva', () => {
    const c = new hq.QuantumCircuit(4).hAll().cx(0, 1).ry(2, 0.9)
      .ccx(0, 1, 3).rzz(1, 2, 0.4).swap(0, 3);
    close(SIM.statevector(c).norm, 1, 1e-10);
  });

  it('el muestreo es reproducible con semilla', async () => {
    const a = await new hq.LocalSimulator({ seed: 7 }).run(hq.QuantumCircuit.bell(), { shots: 512 });
    const b = await new hq.LocalSimulator({ seed: 7 }).run(hq.QuantumCircuit.bell(), { shots: 512 });
    assert.deepEqual(a.counts.values, b.counts.values);
  });

  it('el muestreo sigue la distribución', async () => {
    const run = await SIM.run(hq.QuantumCircuit.bell(), { shots: 8192 });
    assert.equal(run.counts.total, 8192);
    close(run.counts.probability('00'), 0.5, 0.03);
    assert.equal(run.counts.probability('01'), 0);
  });

  it('medición parcial', async () => {
    const c = new hq.QuantumCircuit(3).x(0).measure(0, 0);
    const run = await SIM.run(c, { shots: 64 });
    assert.deepEqual(run.counts.values, { 1: 64 });
  });

  it('medición en base X', async () => {
    const c = new hq.QuantumCircuit(1).h(0).measureAll();
    const run = await SIM.run(c, { options: new hq.RunOptions({ shots: 256, basis: 'X' }) });
    assert.deepEqual(run.counts.values, { 0: 256 });
  });

  it('tope de cúbits', () => {
    assert.throws(
      () => SIM.statevector(new hq.QuantumCircuit(hq.LocalSimulator.MAX_QUBITS + 1)),
      hq.TooManyQubits,
    );
  });
});

describe('ruido: cada canal contra su fórmula', () => {
  const oneQubit = (build) => build(new hq.QuantumCircuit(1));

  it('despolarizante con p=3/4 es máximamente mezclado', () => {
    const rho = SIM.densityMatrix(oneQubit((c) => c.i(0)),
      new hq.NoiseModel({ depolarizingSingle: 0.75 }));
    close(rho.probability('0'), 0.5);
    close(rho.purity, 0.5);
    close(rho.trace, 1);
  });

  it('despolarizante deja P(1) = 2p/3', () => {
    for (const p of [0, 0.1, 0.3, 0.6]) {
      const rho = SIM.densityMatrix(oneQubit((c) => c.i(0)),
        new hq.NoiseModel({ depolarizingSingle: p }));
      close(rho.probability('1'), (2 * p) / 3);
      close(rho.trace, 1);
    }
  });

  it('desfase deja <X> = 1 - 2p sin mover poblaciones', () => {
    for (const p of [0, 0.2, 0.5]) {
      const rho = SIM.densityMatrix(oneQubit((c) => c.h(0)), new hq.NoiseModel({ dephasing: p }));
      close(rho.bloch(0).x, 1 - 2 * p);
      close(rho.probability('0'), 0.5);
    }
  });

  it('amortiguamiento deja P(1) = 1 - gamma', () => {
    for (const gamma of [0, 0.25, 0.5, 0.9, 1]) {
      const rho = SIM.densityMatrix(oneQubit((c) => c.x(0)),
        new hq.NoiseModel({ amplitudeDamping: gamma }));
      close(rho.probability('1'), 1 - gamma);
      close(rho.trace, 1);
    }
  });

  it('sin ruido la matriz de densidad reproduce el vector de estado', () => {
    for (const circuit of [hq.QuantumCircuit.bell(), hq.QuantumCircuit.ghz(3), hq.QuantumCircuit.qft(3)]) {
      const state = SIM.statevector(circuit);
      const rho = SIM.densityMatrix(circuit, hq.NoiseModel.ideal());
      assert.ok(rho.isPure());
      for (let i = 0; i < (1 << circuit.qubitCount); i += 1) {
        close(rho.probabilities[i], state.probabilities[i], 1e-10);
      }
    }
  });

  it('el ruido reduce la pureza', () => {
    let previous = 1;
    for (const p of [0, 0.05, 0.15, 0.4]) {
      const rho = SIM.densityMatrix(hq.QuantumCircuit.bell(), new hq.NoiseModel({ depolarizingTwo: p }));
      assert.ok(rho.purity <= previous + 1e-12);
      close(rho.trace, 1, 1e-10);
      previous = rho.purity;
    }
    assert.ok(previous < 1);
  });

  it('un Bell con ruido fuga hacia 01 y 10', () => {
    const rho = SIM.densityMatrix(hq.QuantumCircuit.bell(), new hq.NoiseModel({ depolarizingTwo: 0.2 }));
    const correlated = rho.probability('00') + rho.probability('11');
    const leak = rho.probability('01') + rho.probability('10');
    assert.ok(correlated > leak && leak > 0);
    close(correlated + leak, 1, 1e-10);
  });

  it('error de lectura al 100% siempre voltea', async () => {
    const c = new hq.QuantumCircuit(1).x(0).measureAll();
    const run = await SIM.run(c, {
      options: new hq.RunOptions({ shots: 128, noise: new hq.NoiseModel({ readoutError: 1 }) }),
    });
    assert.deepEqual(run.counts.values, { 0: 128 });
  });

  it('error de lectura es estadístico', async () => {
    const c = new hq.QuantumCircuit(1).x(0).measureAll();
    const run = await SIM.run(c, {
      options: new hq.RunOptions({ shots: 4096, noise: new hq.NoiseModel({ readoutError: 0.25 }) }),
    });
    close(run.counts.probability('0'), 0.25, 0.03);
  });

  it('solo error de lectura conserva el camino rápido', async () => {
    const run = await SIM.run(hq.QuantumCircuit.bell(), {
      options: new hq.RunOptions({ shots: 64, noise: new hq.NoiseModel({ readoutError: 0.1 }) }),
    });
    assert.equal(run.hardwareStats.method, 'statevector');
  });

  it('los parámetros físicos ya no se ignoran', () => {
    const model = new hq.RunOptions({ shots: 10, magneticFieldStability: 0.5 }).resolvedNoise();
    assert.ok(!model.isIdeal);
    assert.ok(model.dephasing > 0);
  });

  it('parámetros perfectos no producen ruido', () => {
    const options = new hq.RunOptions({
      shots: 10, magneticFieldStability: 1, temperature: 0, laserIntensityNoise: 0,
    });
    assert.ok(options.resolvedNoise().isIdeal);
  });

  it('el modelo explícito gana', () => {
    const model = new hq.RunOptions({
      shots: 10, magneticFieldStability: 0.1,
      noise: new hq.NoiseModel({ depolarizingSingle: 0.02 }),
    }).resolvedNoise();
    assert.equal(model.depolarizingSingle, 0.02);
    assert.equal(model.dephasing, 0);
  });

  it('sin opciones es ideal', () => {
    assert.ok(new hq.RunOptions({ shots: 10 }).resolvedNoise().isIdeal);
  });

  it('la calibración es ajustable', () => {
    const soft = hq.NoiseModel.trappedIon({ temperature: 5 });
    const strong = hq.NoiseModel.trappedIon({
      temperature: 5,
      calibration: new hq.TrappedIonCalibration({ twoQubitErrorPerMilliKelvin: 0.01 }),
    });
    assert.ok(strong.depolarizingTwo > soft.depolarizingTwo);
  });

  it('con ruido reporta matriz de densidad', async () => {
    const run = await SIM.run(hq.QuantumCircuit.bell(), {
      options: new hq.RunOptions({ shots: 256, noise: new hq.NoiseModel({ depolarizingTwo: 0.05 }) }),
    });
    assert.equal(run.hardwareStats.method, 'density-matrix');
    assert.ok('purity' in run.hardwareStats);
  });

  it('con ruido el techo de cúbits baja', async () => {
    const big = hq.QuantumCircuit.ghz(hq.LocalSimulator.MAX_NOISY_QUBITS + 1);
    await assert.rejects(() => SIM.run(big, {
      options: new hq.RunOptions({ shots: 8, noise: new hq.NoiseModel({ dephasing: 0.01 }) }),
    }), hq.TooManyQubits);
  });

  it('sin ruido el techo alto sigue disponible', async () => {
    const big = hq.QuantumCircuit.ghz(hq.LocalSimulator.MAX_NOISY_QUBITS + 1);
    assert.equal((await SIM.run(big, { shots: 16 })).counts.total, 16);
  });
});
