import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as hq from '../src/index.js';

describe('circuito', () => {
  it('estructura de Bell', () => {
    const bell = hq.QuantumCircuit.bell();
    assert.equal(bell.qubitCount, 2);
    assert.deepEqual(bell.gates.map((g) => g.kind), [hq.GateKind.H, hq.GateKind.CX]);
    assert.deepEqual([...bell.gates[1].controls], [0]);
    assert.ok(bell.hasMeasurements);
  });

  it('empaqueta columnas: distintos cúbits comparten, el mismo avanza', () => {
    const c = new hq.QuantumCircuit(2).h(0).h(1).cx(0, 1);
    assert.deepEqual(c.placedGates.map((p) => p.column), [0, 0, 1]);
    assert.equal(c.depth, 2);
  });

  it('cuenta compuertas', () => {
    assert.deepEqual(hq.QuantumCircuit.ghz(3).gateCounts, { single: 1, multi: 2 });
  });

  it('measure amplía los bits clásicos', () => {
    assert.equal(new hq.QuantumCircuit(1, { clbits: 1 }).measure(0, 4).clbitCount, 5);
  });

  it('validate rechaza ángulos faltantes', () => {
    const c = new hq.QuantumCircuit(1);
    c.apply(new hq.Gate(hq.GateKind.RX, [0]));
    assert.throws(() => c.validate(), hq.WrongAngleCount);
  });

  it('validate rechaza cúbits repetidos', () => {
    const c = new hq.QuantumCircuit(2);
    c.apply(new hq.Gate(hq.GateKind.CX, [0], [0]));
    assert.throws(() => c.validate(), hq.RepeatedQubit);
  });

  it('acepta circuitos válidos', () => {
    hq.QuantumCircuit.bell().validate();
    hq.QuantumCircuit.qft(4).validate();
  });

  it('append remapea cúbits', () => {
    const host = new hq.QuantumCircuit(4).append(hq.QuantumCircuit.bell(), [2, 3]);
    assert.deepEqual([...host.gates[0].targets], [2]);
    assert.deepEqual([...host.gates[1].controls], [2]);
    assert.deepEqual([...host.gates[1].targets], [3]);
  });

  it('forma de la QFT', () => {
    const qft = hq.QuantumCircuit.qft(3, { swaps: false });
    assert.equal(qft.gates.filter((g) => g.kind === hq.GateKind.H).length, 3);
    assert.equal(qft.gates.filter((g) => g.kind === hq.GateKind.P).length, 3);
  });

  it('dibuja el diagrama', () => {
    const diagram = hq.QuantumCircuit.bell().diagram();
    assert.ok(diagram.includes('H') && diagram.includes('●') && diagram.includes('q0'));
  });

  it('rechaza cúbits fuera de rango', () => {
    assert.throws(() => new hq.QuantumCircuit(2).h(5), RangeError);
  });
});

describe('OpenQASM', () => {
  it('exporta Bell', () => {
    const qasm = hq.toOpenQASM(hq.QuantumCircuit.bell());
    assert.ok(qasm.startsWith('OPENQASM 2.0;'));
    assert.ok(qasm.includes('qreg q[2];'));
    assert.ok(qasm.includes('cx q[0],q[1];'));
    assert.ok(qasm.includes('measure q[1] -> c[1];'));
  });

  it('usa notación de pi', () => {
    const c = new hq.QuantumCircuit(1).rx(0, Math.PI / 2);
    assert.ok(hq.toOpenQASM(c).includes('rx(pi/2) q[0];'));
  });

  it('z controlada se vuelve cz', () => {
    assert.ok(hq.toOpenQASM(new hq.QuantumCircuit(2).cz(0, 1)).includes('cz q[0],q[1];'));
  });

  it('lanza en compuertas sin equivalente', () => {
    const c = new hq.QuantumCircuit(1);
    c.apply(new hq.Gate(hq.GateKind.PHASE_DISK, [0]));
    assert.throws(() => hq.toOpenQASM(c), hq.UnsupportedInQASM);
  });
});

describe('conteos', () => {
  const bell = new hq.Counts({ '00': 512, 11: 512 });

  it('totales y probabilidades', () => {
    assert.equal(bell.total, 1024);
    assert.equal(bell.probability('00'), 0.5);
    assert.equal(bell.probability('01'), 0);
  });

  it('más probable y ranking', () => {
    const counts = new hq.Counts({ '00': 10, 11: 90 });
    assert.equal(counts.mostLikely, '11');
    assert.equal(counts.ranked[0].probability, 0.9);
  });

  it('acceso a bits', () => {
    assert.equal(bell.bit(0, '01'), 0);
    assert.equal(bell.bit(1, '01'), 1);
    assert.equal(bell.bit(5, '01'), null);
  });

  it('marginal', () => {
    const counts = new hq.Counts({ '000': 50, '011': 30, 101: 20 });
    assert.equal(counts.marginal([0]).get('0'), 80);
    assert.equal(counts.marginal([0]).get('1'), 20);
  });

  it('valor esperado de Z', () => {
    const counts = new hq.Counts({ '00': 80, 10: 20 });
    assert.ok(Math.abs(counts.expectationZ(0) - 0.6) < 1e-12);
    assert.equal(counts.expectationZ(1), 1);
  });

  it('paridad', () => {
    assert.equal(bell.parity, 1);
    assert.equal(new hq.Counts({ '01': 100 }).parity, -1);
  });

  it('entropía', () => {
    assert.ok(Math.abs(bell.entropy - 1) < 1e-12);
    assert.equal(new hq.Counts({ '00': 1000 }).entropy, 0);
  });

  it('vacío es seguro', () => {
    const empty = new hq.Counts({});
    assert.equal(empty.total, 0);
    assert.equal(empty.mostLikely, null);
    assert.equal(empty.entropy, 0);
    assert.equal(empty.parity, 0);
  });
});
