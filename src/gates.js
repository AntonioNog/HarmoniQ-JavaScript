/** Compuertas y sus piezas: el vocabulario del lenguaje de circuitos. */

/** Compuerta soportada por el motor. El valor viaja al servidor. */
export const GateKind = Object.freeze({
  I: 'id', X: 'x', Y: 'y', Z: 'z', H: 'h', S: 's', T: 't',
  SDG: 'sdg', TDG: 'tdg', SX: 'sx', SXDG: 'sxdg',
  RX: 'rx', RY: 'ry', RZ: 'rz', P: 'p', U: 'u',
  CX: 'cx', SWAP: 'swap', RXX: 'rxx', RZZ: 'rzz', CCX: 'cxx',
  RCCX: 'rccx', RC3X: 'rc3x', CMULT: 'cmult',
  BARRIER: 'barrier', RESET: 'reset', MEASURE: 'measure',
  CONTROL: 'control', CONDITIONAL: 'if', PHASE_DISK: 'phase_disk', Q: 'q',
});

const ANGLE_ONE = new Set([GateKind.RX, GateKind.RY, GateKind.RZ,
  GateKind.P, GateKind.RXX, GateKind.RZZ]);

const SINGLE_TARGET = new Set([GateKind.I, GateKind.X, GateKind.Y, GateKind.Z,
  GateKind.H, GateKind.S, GateKind.T, GateKind.SDG, GateKind.TDG, GateKind.SX,
  GateKind.SXDG, GateKind.RX, GateKind.RY, GateKind.RZ, GateKind.P, GateKind.U,
  GateKind.RESET, GateKind.MEASURE, GateKind.PHASE_DISK, GateKind.Q,
  GateKind.CX, GateKind.CCX, GateKind.RCCX, GateKind.RC3X]);

const TWO_TARGET = new Set([GateKind.SWAP, GateKind.RXX, GateKind.RZZ]);

const STRUCTURAL = new Set([GateKind.BARRIER, GateKind.PHASE_DISK, GateKind.Q,
  GateKind.CONTROL, GateKind.CONDITIONAL]);

/** Cuántos ángulos consume la compuerta. */
export function angleCount(kind) {
  if (ANGLE_ONE.has(kind)) return 1;
  if (kind === GateKind.U) return 3;
  return 0;
}

/** Cúbits objetivo que exige; null si es variable. */
export function targetCount(kind) {
  if (SINGLE_TARGET.has(kind)) return 1;
  if (TWO_TARGET.has(kind)) return 2;
  return null;
}

export function isStructural(kind) {
  return STRUCTURAL.has(kind);
}

export function isKnownGate(kind) {
  return Object.values(GateKind).includes(kind);
}

/** Una compuerta aplicada a cúbits concretos. */
export class Gate {
  constructor(kind, targets = [], controls = [], angles = []) {
    this.kind = kind;
    this.targets = Object.freeze([...targets]);
    this.controls = Object.freeze([...controls]);
    this.angles = Object.freeze(angles.map(Number));
    Object.freeze(this);
  }

  get qubits() { return [...this.targets, ...this.controls]; }
  get angle() { return this.angles.length ? this.angles[0] : null; }
}

/** Una medición de cúbits hacia bits clásicos. */
export class QubitMeasurement {
  constructor(qubits, classicalBits) {
    this.qubits = Object.freeze([...qubits]);
    this.classicalBits = Object.freeze([...classicalBits]);
    Object.freeze(this);
  }
}

/** Compuerta ya ubicada en la rejilla del compositor. */
export class PlacedGate {
  constructor(gate, column, row) {
    this.gate = gate;
    this.column = column;
    this.row = row;
    Object.freeze(this);
  }
}
