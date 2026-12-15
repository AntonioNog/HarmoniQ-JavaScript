/**
 * Puente de interoperabilidad: exportación a OpenQASM 2.0.
 *
 * El formato nativo de HarmoniQ es HQC (ver hqc.js y HQC.md), que no pierde
 * nada: rejilla, ruido, configuración de ejecución y el vocabulario completo
 * de la plataforma. OpenQASM 2.0 no puede cargar nada de eso y rechaza varias
 * compuertas, pero lo lee todo el ecosistema, así que este puente se mantiene
 * para llevar circuitos a Qiskit, Cirq o tket. Es solo de salida.
 */
import { UnsupportedInQASM } from './errors.js';
import { GateKind, isStructural } from './gates.js';

/** Ángulos en notación de pi, para que el archivo se lea bien. */
function formatAngle(value) {
  if (value === 0) return '0';
  const ratio = value / Math.PI;
  for (const denominator of [1, 2, 4, 8, 16]) {
    const scaled = ratio * denominator;
    if (Math.abs(Math.round(scaled) - scaled) < 1e-9) {
      const numerator = Math.round(scaled);
      if (numerator === 0) return '0';
      const head = numerator === 1 ? 'pi' : (numerator === -1 ? '-pi' : `${numerator}*pi`);
      return denominator === 1 ? head : `${head}/${denominator}`;
    }
  }
  return String(Number(value.toPrecision(10)));
}

function line(gate, qreg) {
  const ref = (q) => `${qreg}[${q}]`;
  const args = (angles) => (angles.length ? `(${angles.map(formatAngle).join(',')})` : '');

  if (gate.kind === GateKind.BARRIER) {
    return gate.targets.length
      ? `barrier ${gate.targets.map(ref).join(',')};`
      : `barrier ${qreg};`;
  }
  if (gate.kind === GateKind.RESET && gate.targets.length) return `reset ${ref(gate.targets[0])};`;
  if (isStructural(gate.kind)) throw new UnsupportedInQASM(gate.kind);

  const targets = gate.targets.map(ref).join(',');

  if (gate.controls.length === 0) {
    const name = gate.kind === GateKind.I ? 'id' : gate.kind;
    return `${name}${args(gate.angles)} ${targets};`;
  }
  if (gate.controls.length === 1) {
    const control = ref(gate.controls[0]);
    const simple = {
      [GateKind.X]: 'cx', [GateKind.CX]: 'cx', [GateKind.Z]: 'cz',
      [GateKind.Y]: 'cy', [GateKind.H]: 'ch',
    }[gate.kind];
    if (simple) return `${simple} ${control},${targets};`;
    if (gate.kind === GateKind.P) return `cu1${args(gate.angles)} ${control},${targets};`;
    if (gate.kind === GateKind.RZ) return `crz${args(gate.angles)} ${control},${targets};`;
    throw new UnsupportedInQASM(gate.kind);
  }
  if (gate.controls.length === 2
      && (gate.kind === GateKind.X || gate.kind === GateKind.CCX)) {
    return `ccx ${gate.controls.map(ref).join(',')},${targets};`;
  }
  throw new UnsupportedInQASM(gate.kind);
}

/** Exporta el circuito a OpenQASM 2.0. */
export function toOpenQASM(circuit, { qreg = 'q', creg = 'c' } = {}) {
  const lines = ['OPENQASM 2.0;', 'include "qelib1.inc";', `qreg ${qreg}[${circuit.qubitCount}];`];
  if (circuit.clbitCount > 0) lines.push(`creg ${creg}[${circuit.clbitCount}];`);
  for (const placed of circuit.placedGates) lines.push(line(placed.gate, qreg));
  for (const m of circuit.measurements) {
    m.qubits.forEach((qubit, index) => {
      lines.push(`measure ${qreg}[${qubit}] -> ${creg}[${m.classicalBits[index]}];`);
    });
  }
  return `${lines.join('\n')}\n`;
}
