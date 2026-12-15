/** El circuito cuántico: el centro del lenguaje. */
import {
  EmptyCircuit, RepeatedQubit, WrongAngleCount, WrongTargetCount,
} from './errors.js';
import {
  Gate, GateKind, PlacedGate, QubitMeasurement, angleCount, isStructural, targetCount,
} from './gates.js';

export class QuantumCircuit {
  /**
   * @param {number} qubits
   * @param {{clbits?: number, name?: string}} [options]
   */
  constructor(qubits, { clbits, name } = {}) {
    if (!Number.isInteger(qubits) || qubits <= 0) throw new EmptyCircuit();
    this.qubitCount = qubits;
    this.clbitCount = clbits ?? qubits;
    this.name = name ?? null;
    this.placedGates = [];
    this.measurements = [];
    this._nextColumn = new Array(qubits).fill(0);
  }

  // --- Propiedades derivadas ---------------------------------------------

  get gates() { return this.placedGates.map((p) => p.gate); }
  get depth() { return this._nextColumn.length ? Math.max(...this._nextColumn) : 0; }
  get hasMeasurements() { return this.measurements.length > 0; }

  /** @returns {{single: number, multi: number}} */
  get gateCounts() {
    let single = 0; let multi = 0;
    for (const placed of this.placedGates) {
      if (isStructural(placed.gate.kind)) continue;
      if (placed.gate.qubits.length <= 1) single += 1; else multi += 1;
    }
    return { single, multi };
  }

  // --- Aplicación ----------------------------------------------------------

  /** Aplica una compuerta ya construida. Toda la API pasa por aquí. */
  apply(gate) {
    for (const qubit of gate.qubits) {
      if (!Number.isInteger(qubit) || qubit < 0 || qubit >= this.qubitCount) {
        throw new RangeError(`Cúbit ${qubit} fuera de rango (0..${this.qubitCount - 1})`);
      }
    }
    const involved = gate.qubits.length
      ? gate.qubits
      : Array.from({ length: this.qubitCount }, (_, i) => i);
    const column = Math.max(...involved.map((q) => this._nextColumn[q]));
    for (const qubit of involved) this._nextColumn[qubit] = column + 1;
    this.placedGates.push(new PlacedGate(gate, column, Math.min(...involved)));
    return this;
  }

  _gate(kind, targets, controls = [], angles = []) {
    return this.apply(new Gate(kind, targets, controls, angles));
  }

  // --- Un cúbit --------------------------------------------------------------

  i(q) { return this._gate(GateKind.I, [q]); }
  x(q) { return this._gate(GateKind.X, [q]); }
  y(q) { return this._gate(GateKind.Y, [q]); }
  z(q) { return this._gate(GateKind.Z, [q]); }
  h(q) { return this._gate(GateKind.H, [q]); }
  s(q) { return this._gate(GateKind.S, [q]); }
  sdg(q) { return this._gate(GateKind.SDG, [q]); }
  t(q) { return this._gate(GateKind.T, [q]); }
  tdg(q) { return this._gate(GateKind.TDG, [q]); }
  sx(q) { return this._gate(GateKind.SX, [q]); }
  sxdg(q) { return this._gate(GateKind.SXDG, [q]); }

  rx(q, theta) { return this._gate(GateKind.RX, [q], [], [theta]); }
  ry(q, theta) { return this._gate(GateKind.RY, [q], [], [theta]); }
  rz(q, theta) { return this._gate(GateKind.RZ, [q], [], [theta]); }
  phase(q, lambda) { return this._gate(GateKind.P, [q], [], [lambda]); }
  u(q, theta, phi, lambda) { return this._gate(GateKind.U, [q], [], [theta, phi, lambda]); }

  /** Superposición uniforme en una línea. */
  hAll() {
    for (let q = 0; q < this.qubitCount; q += 1) this.h(q);
    return this;
  }

  // --- Varios cúbits ------------------------------------------------------------

  cx(control, target) { return this._gate(GateKind.CX, [target], [control]); }
  cz(control, target) { return this._gate(GateKind.Z, [target], [control]); }
  swap(a, b) { return this._gate(GateKind.SWAP, [a, b]); }
  rxx(a, b, theta) { return this._gate(GateKind.RXX, [a, b], [], [theta]); }
  rzz(a, b, theta) { return this._gate(GateKind.RZZ, [a, b], [], [theta]); }
  ccx(c1, c2, target) { return this._gate(GateKind.CCX, [target], [c1, c2]); }
  cphase(control, target, lambda) { return this._gate(GateKind.P, [target], [control], [lambda]); }
  controlled(kind, controls, target, angles = []) {
    return this._gate(kind, [target], controls, angles);
  }

  // --- Estructura y medición -------------------------------------------------------

  barrier() { return this._gate(GateKind.BARRIER, []); }
  reset(q) { return this._gate(GateKind.RESET, [q]); }

  measure(qubit, into) {
    if (qubit < 0 || qubit >= this.qubitCount) throw new RangeError(`Cúbit ${qubit} fuera de rango`);
    if (into < 0) throw new RangeError('El bit clásico no puede ser negativo');
    this.measurements.push(new QubitMeasurement([qubit], [into]));
    this.clbitCount = Math.max(this.clbitCount, into + 1);
    return this;
  }

  /** Mide todos los cúbits en el bit clásico del mismo índice. */
  measureAll() {
    const all = Array.from({ length: this.qubitCount }, (_, i) => i);
    this.measurements.push(new QubitMeasurement(all, all));
    this.clbitCount = Math.max(this.clbitCount, this.qubitCount);
    return this;
  }

  // --- Composición -------------------------------------------------------------------

  /** Añade otro circuito al final, opcionalmente remapeando sus cúbits. */
  append(other, mapping = null) {
    const map = mapping ?? Array.from({ length: other.qubitCount }, (_, i) => i);
    if (map.length < other.qubitCount) {
      throw new RangeError(`El mapeo necesita ${other.qubitCount} cúbits`);
    }
    for (const placed of other.placedGates) {
      const g = placed.gate;
      this.apply(new Gate(g.kind, g.targets.map((t) => map[t]),
        g.controls.map((c) => map[c]), [...g.angles]));
    }
    for (const m of other.measurements) {
      this.measurements.push(new QubitMeasurement(m.qubits.map((q) => map[q]), m.classicalBits));
      this.clbitCount = Math.max(this.clbitCount, Math.max(...m.classicalBits) + 1);
    }
    return this;
  }

  /** Revisa el circuito antes de enviarlo a ejecutar. */
  validate() {
    if (this.qubitCount <= 0) throw new EmptyCircuit();
    for (const placed of this.placedGates) {
      const g = placed.gate;
      const expected = targetCount(g.kind);
      if (expected !== null && g.targets.length !== expected) {
        throw new WrongTargetCount(g.kind, expected, g.targets.length);
      }
      if (angleCount(g.kind) !== g.angles.length) {
        throw new WrongAngleCount(g.kind, angleCount(g.kind), g.angles.length);
      }
      if (new Set(g.qubits).size !== g.qubits.length) throw new RepeatedQubit(g.kind);
    }
  }

  clone() {
    const copy = new QuantumCircuit(this.qubitCount, {
      clbits: this.clbitCount, name: this.name,
    });
    copy.placedGates = [...this.placedGates];
    copy.measurements = [...this.measurements];
    copy._nextColumn = [...this._nextColumn];
    return copy;
  }

  /** Reconstruye conservando la posición de cada compuerta en la rejilla. */
  static restoring(qubits, clbits, placedGates, measurements = [], name = null) {
    const circuit = new QuantumCircuit(qubits, { clbits, name });
    circuit.placedGates = [...placedGates];
    circuit.measurements = [...measurements];
    for (const placed of circuit.placedGates) {
      const involved = placed.gate.qubits.length
        ? placed.gate.qubits
        : Array.from({ length: qubits }, (_, i) => i);
      for (const qubit of involved) {
        if (qubit >= 0 && qubit < qubits) {
          circuit._nextColumn[qubit] = Math.max(circuit._nextColumn[qubit], placed.column + 1);
        }
      }
    }
    for (const m of circuit.measurements) {
      circuit.clbitCount = Math.max(circuit.clbitCount, Math.max(...m.classicalBits) + 1);
    }
    return circuit;
  }

  // --- Circuitos listos ------------------------------------------------------------------

  /** Par de Bell: 50% 00, 50% 11. */
  static bell() {
    return new QuantumCircuit(2, { name: 'Bell' }).h(0).cx(0, 1).measureAll();
  }

  static ghz(qubits) {
    if (qubits < 2) throw new RangeError('GHZ necesita al menos 2 cúbits');
    const c = new QuantumCircuit(qubits, { name: `GHZ-${qubits}` }).h(0);
    for (let q = 1; q < qubits; q += 1) c.cx(q - 1, q);
    return c.measureAll();
  }

  static uniform(qubits) {
    return new QuantumCircuit(qubits, { name: `Uniforme-${qubits}` }).hAll().measureAll();
  }

  static qft(qubits, { swaps = true } = {}) {
    const c = new QuantumCircuit(qubits, { name: `QFT-${qubits}` });
    for (let j = 0; j < qubits; j += 1) {
      c.h(j);
      for (let k = j + 1; k < qubits; k += 1) c.cphase(k, j, Math.PI / 2 ** (k - j));
    }
    if (swaps) for (let j = 0; j < Math.floor(qubits / 2); j += 1) c.swap(j, qubits - 1 - j);
    return c;
  }

  static rotation(theta) {
    return new QuantumCircuit(1, { name: 'RY' }).ry(0, theta).measureAll();
  }

  // --- Presentación -------------------------------------------------------------------------

  /** Dibujo ASCII del circuito. */
  diagram() {
    const columns = Math.max(this.depth, 1);
    const cell = 5;
    const rows = Array.from({ length: this.qubitCount },
      () => new Array(columns * cell).fill('─'));

    const write = (text, row, start) => {
      const chars = [...text].slice(0, cell - 1);
      const offset = Math.max(Math.floor((cell - chars.length) / 2), 0);
      chars.forEach((char, i) => {
        if (start + offset + i < row.length) row[start + offset + i] = char;
      });
    };

    for (const placed of this.placedGates) {
      const { gate } = placed;
      if (isStructural(gate.kind) && gate.kind !== GateKind.BARRIER) continue;
      const start = placed.column * cell;
      const involved = gate.qubits.length
        ? gate.qubits
        : Array.from({ length: this.qubitCount }, (_, i) => i);
      if (gate.kind === GateKind.BARRIER) {
        for (const row of involved) rows[row][start + 2] = '┊';
        continue;
      }
      for (const control of gate.controls) write('●', rows[control], start);
      const symbol = { [GateKind.CX]: 'X', [GateKind.CCX]: 'X', [GateKind.SWAP]: 'x', [GateKind.I]: 'I' }[gate.kind]
        ?? gate.kind.toUpperCase();
      for (const target of gate.targets) write(symbol, rows[target], start);
      const low = Math.min(...involved); const high = Math.max(...involved);
      for (let row = low + 1; row < high; row += 1) {
        if (!involved.includes(row)) rows[row][start + 2] = '│';
      }
    }

    const width = String(this.qubitCount - 1).length;
    const lines = rows.map((chars, i) => `q${String(i).padEnd(width)} ├${chars.join('')}┤`);
    if (this.hasMeasurements) {
      const measured = [...new Set(this.measurements.flatMap((m) => m.qubits))].sort((a, b) => a - b);
      lines.push(`meas: ${measured.join(',')}`);
    }
    return lines.join('\n');
  }

  toString() { return this.diagram(); }
}
