import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as hq from '../src/index.js';

function richCircuit() {
  const c = new hq.QuantumCircuit(3, { name: 'Rico' });
  return c.h(0).cx(0, 1).ry(2, Math.PI / 3).u(0, 0.2, 0.4, 0.6)
    .ccx(0, 1, 2).swap(0, 1).rzz(0, 1, 0.75).barrier()
    .measureAll();
}

function assertSameCircuit(back, original) {
  assert.equal(back.qubitCount, original.qubitCount);
  assert.equal(back.clbitCount, original.clbitCount);
  assert.equal(back.name, original.name);
  assert.equal(back.placedGates.length, original.placedGates.length);
  original.placedGates.forEach((expected, index) => {
    const actual = back.placedGates[index];
    assert.equal(actual.gate.kind, expected.gate.kind);
    assert.deepEqual([...actual.gate.targets], [...expected.gate.targets]);
    assert.deepEqual([...actual.gate.controls], [...expected.gate.controls]);
    assert.deepEqual([...actual.gate.angles], [...expected.gate.angles]);
    assert.equal(actual.column, expected.column);
    assert.equal(actual.row, expected.row);
  });
  assert.equal(back.measurements.length, original.measurements.length);
  original.measurements.forEach((expected, index) => {
    assert.deepEqual([...back.measurements[index].qubits], [...expected.qubits]);
    assert.deepEqual([...back.measurements[index].classicalBits], [...expected.classicalBits]);
  });
}

describe('HQC: ángulos', () => {
  it('notación de pi para múltiplos exactos', () => {
    assert.equal(hq.formatAngle(Math.PI), 'pi');
    assert.equal(hq.formatAngle(-Math.PI), '-pi');
    assert.equal(hq.formatAngle(Math.PI / 2), 'pi/2');
    assert.equal(hq.formatAngle(Math.PI / 3), 'pi/3');
    assert.equal(hq.formatAngle(Math.PI / 4), 'pi/4');
    assert.equal(hq.formatAngle((3 * Math.PI) / 4), '3*pi/4');
    assert.equal(hq.formatAngle(0), '0');
  });

  it('los ángulos de pi vuelven exactos', () => {
    for (const denominator of [1, 2, 3, 4, 6, 8, 12, 16]) {
      for (let numerator = -8; numerator <= 8; numerator += 1) {
        if (!numerator) continue;
        const value = (numerator * Math.PI) / denominator;
        assert.equal(hq.parseAngle(hq.formatAngle(value)), value);
      }
    }
  });

  it('cualquier doble vuelve exacto', () => {
    const values = [0.1, 1 / 3, Math.E, 1e-300, 1e300, 5e-324,
      2.2250738585072014e-308, 1270087915027275.2, 123456789.123456789];
    let state = 20261214;
    for (let i = 0; i < 500; i += 1) {
      state = (state * 1103515245 + 12345) % 2147483648;
      values.push((state / 2147483648 - 0.5) * 20);
    }
    for (const value of values) {
      assert.equal(hq.parseAngle(hq.formatAngle(value)), value, `falló con ${value}`);
    }
  });

  it('el ángulo del circuito sobrevive bit a bit', () => {
    let state = 7;
    for (let i = 0; i < 200; i += 1) {
      state = (state * 1103515245 + 12345) % 2147483648;
      const angle = (state / 2147483648 - 0.5) * 4 * Math.PI;
      const c = new hq.QuantumCircuit(1).ry(0, angle).measureAll();
      assert.equal(hq.fromHqc(hq.toHqc(c)).circuit.placedGates[0].gate.angles[0], angle);
    }
  });

  it('rechaza ángulos inválidos', () => {
    assert.throws(() => hq.parseAngle('tau'), hq.HqcError);
    assert.throws(() => hq.parseAngle('pi/0'), hq.HqcError);
    assert.throws(() => hq.parseAngle(''), hq.HqcError);
  });

  it('rechaza lo que el formato no puede representar', () => {
    assert.throws(() => hq.formatAngle(Infinity), hq.HqcError);
    assert.throws(() => hq.formatAngle(NaN), hq.HqcError);
  });
});

describe('HQC: texto', () => {
  it('cabecera y circuito', () => {
    const text = hq.toHqc(hq.QuantumCircuit.bell());
    assert.ok(text.startsWith('harmoniq 1\n'));
    assert.ok(text.includes('circuit "Bell" qubits 2 clbits 2'));
    assert.ok(text.endsWith('\n'));
  });

  it('round-trip de texto es exacto', () => {
    const original = richCircuit();
    const text = hq.toHqc(original);
    const back = hq.fromHqc(text).circuit;
    assertSameCircuit(back, original);
    assert.equal(hq.toHqc(back), text);
  });

  it('conserva la rejilla', () => {
    const original = hq.QuantumCircuit.ghz(4);
    const back = hq.fromHqc(hq.toHqc(original)).circuit;
    assert.deepEqual(back.placedGates.map((p) => p.column),
      original.placedGates.map((p) => p.column));
    assert.deepEqual(back.placedGates.map((p) => p.row),
      original.placedGates.map((p) => p.row));
    assert.equal(back.depth, original.depth);
  });

  it('el circuito leído se ejecuta igual', async () => {
    const original = hq.QuantumCircuit.ghz(3);
    const back = hq.fromHqc(hq.toHqc(original)).circuit;
    const a = await hq.local({ seed: 5 }).run(original, { shots: 1024 });
    const b = await hq.local({ seed: 5 }).run(back, { shots: 1024 });
    assert.deepEqual(a.counts.values, b.counts.values);
  });

  it('el circuito leído se puede extender', () => {
    const back = hq.fromHqc(hq.toHqc(hq.QuantumCircuit.bell())).circuit;
    const previous = back.depth;
    back.x(0);
    assert.equal(back.placedGates.at(-1).column, previous);
    assert.equal(back.depth, previous + 1);
  });

  it('run y noise sobreviven', () => {
    const run = new hq.RunOptions({ shots: 512, basis: 'X', service: 'Curiosity', seed: 11 });
    const noise = new hq.NoiseModel({ depolarizingTwo: 0.01, dephasing: 0.002 });
    const document = hq.fromHqc(hq.toHqc(richCircuit(), { run, noise }));
    assert.equal(document.run.shots, 512);
    assert.equal(document.run.basis, 'X');
    assert.equal(document.run.service, 'Curiosity');
    assert.equal(document.run.seed, 11);
    assert.equal(document.noise.depolarizingTwo, 0.01);
    assert.equal(document.noise.dephasing, 0.002);
    assert.equal(document.noise.depolarizingSingle, 0);
  });

  it('meta sobrevive', () => {
    const document = hq.fromHqc(hq.toHqc(richCircuit(), { meta: { author: 'Antonio' } }));
    assert.deepEqual(document.meta, { author: 'Antonio' });
  });

  it('sin run ni noise no los inventa', () => {
    const document = hq.fromHqc(hq.toHqc(hq.QuantumCircuit.bell()));
    assert.equal(document.run, null);
    assert.equal(document.noise, null);
    assert.deepEqual(document.meta, {});
  });

  it('la posición es opcional al leer', () => {
    const circuit = hq.fromHqc('harmoniq 1\ncircuit qubits 2\nh q0\ncx q0 -> q1\n').circuit;
    assert.deepEqual(circuit.placedGates.map((p) => p.column), [0, 1]);
  });

  it('ignora comentarios y líneas vacías', () => {
    const text = 'harmoniq 1  # cabecera\n\ncircuit qubits 2\n\nh q0  # primera\n# toda la línea\ncx q0 -> q1\n';
    assert.equal(hq.fromHqc(text).circuit.placedGates.length, 2);
  });

  it('el numeral dentro de comillas no es comentario', () => {
    const circuit = hq.fromHqc('harmoniq 1\ncircuit "a # b" qubits 1\nh q0\n').circuit;
    assert.equal(circuit.name, 'a # b');
  });

  it('cubre el vocabulario que QASM rechaza', () => {
    const c = new hq.QuantumCircuit(2);
    c.apply(new hq.Gate(hq.GateKind.PHASE_DISK, [0]));
    c.apply(new hq.Gate(hq.GateKind.CMULT, [0, 1]));
    const back = hq.fromHqc(hq.toHqc(c)).circuit;
    assert.deepEqual(back.placedGates.map((p) => p.gate.kind),
      [hq.GateKind.PHASE_DISK, hq.GateKind.CMULT]);
    assert.throws(() => hq.toOpenQASM(c), hq.UnsupportedInQASM);
  });
});

describe('HQC: errores', () => {
  it('exige la cabecera', () => {
    assert.throws(() => hq.fromHqc('circuit qubits 2\nh q0\n'),
      (error) => error instanceof hq.HqcError && error.message.includes('harmoniq 1'));
  });

  it('rechaza otra versión', () => {
    assert.throws(() => hq.fromHqc('harmoniq 2\ncircuit qubits 2\n'), hq.HqcError);
  });

  it('el error trae línea', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit qubits 2\nh q0\nnoexiste q0\n'),
      (error) => error.line === 4 && error.message.includes('noexiste'));
  });

  it('rechaza clave desconocida', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit qubits 1\nrun shots=8 turbo=1\n'),
      (error) => error.message.includes('turbo'));
  });

  it('rechaza medición descuadrada', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit qubits 2\nmeasure q0 q1 -> c0\n'),
      hq.HqcError);
  });

  it('rechaza ángulos faltantes', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit qubits 1\nry q0\n'),
      (error) => error.message.includes('ángulo'));
  });

  it('rechaza archivo vacío', () => {
    assert.throws(() => hq.fromHqc('\n\n# nada\n'), hq.HqcError);
  });

  it('rechaza circuito sin cúbits', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit clbits 2\nh q0\n'), hq.HqcError);
  });

  it('rechaza registro mal escrito', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit qubits 2\nh 0\n'), hq.HqcError);
  });

  it('nunca devuelve un circuito a medias', () => {
    assert.throws(() => hq.fromHqc('harmoniq 1\ncircuit qubits 2\nh q0\ncx q0 -> q1\nmal q0\n'),
      hq.HqcError);
  });
});

describe('HQC: JSON', () => {
  it('round-trip de JSON es exacto', () => {
    const original = richCircuit();
    const text = hq.toHqcJson(original);
    const back = hq.fromHqcJson(text).circuit;
    assertSameCircuit(back, original);
    assert.equal(hq.toHqcJson(back), text);
  });

  it('usa camelCase y versión', () => {
    const document = JSON.parse(hq.toHqcJson(hq.QuantumCircuit.bell()));
    assert.equal(document.harmoniq, 1);
    assert.equal(document.circuit.qubits, 2);
    assert.equal(document.circuit.clbits, 2);
    assert.equal(document.circuit.gates[1].kind, 'cx');
    assert.deepEqual(document.circuit.gates[1].controls, [0]);
    assert.deepEqual(document.circuit.measurements[0].clbits, [0, 1]);
  });

  it('omite lo vacío', () => {
    const document = JSON.parse(hq.toHqcJson(new hq.QuantumCircuit(1).h(0)));
    assert.ok(!('controls' in document.circuit.gates[0]));
    assert.ok(!('angles' in document.circuit.gates[0]));
    assert.ok(!('measurements' in document.circuit));
    assert.ok(!('run' in document));
    assert.ok(!('noise' in document));
  });

  it('las dos superficies dan el mismo circuito', () => {
    const original = richCircuit();
    assertSameCircuit(hq.fromHqcJson(hq.toHqcJson(original)).circuit,
      hq.fromHqc(hq.toHqc(original)).circuit);
  });

  it('rechaza versión ajena', () => {
    assert.throws(() => hq.fromHqcJson('{"harmoniq": 2, "circuit": {"qubits": 1, "gates": []}}'),
      hq.HqcError);
  });

  it('rechaza documento roto', () => {
    assert.throws(() => hq.fromHqcJson('{no es json'), hq.HqcError);
    assert.throws(() => hq.fromHqcJson('{"harmoniq": 1}'), hq.HqcError);
  });

  it('rechaza compuerta desconocida', () => {
    assert.throws(() => hq.fromHqcJson(
      '{"harmoniq": 1, "circuit": {"qubits": 1, "gates": [{"kind": "turbo", "targets": [0]}]}}'),
    hq.HqcError);
  });
});

describe('clbits', () => {
  // Regresión: el lector confundía "clbits ausente" con "clbits 0".
  it('cero es cero y ausente vale qubits', () => {
    for (const clbits of [0, 1, 3]) {
      const c = new hq.QuantumCircuit(3, { clbits });
      c.x(0);
      const text = hq.toHqc(c);
      assert.equal(hq.fromHqc(text).circuit.clbitCount, clbits);
      assert.equal(hq.toHqc(hq.fromHqc(text).circuit), text);
      const data = hq.toHqcJson(c);
      assert.equal(hq.fromHqcJson(data).circuit.clbitCount, clbits);
      assert.equal(hq.toHqcJson(hq.fromHqcJson(data).circuit), data);
    }
    const sin = 'harmoniq 1\ncircuit qubits 3\n\nx       q0 @0,0\n';
    assert.equal(hq.fromHqc(sin).circuit.clbitCount, 3);
  });
});
