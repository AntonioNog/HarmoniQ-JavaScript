/**
 * HQC: el formato nativo de HarmoniQ para circuitos.
 *
 * Dos serializaciones del mismo modelo, las dos sin pérdida: texto (.hqc) para
 * leer y editar a mano, JSON (.hqcj) para la web y las APIs. La especificación
 * completa está en HQC.md.
 */
import { QuantumCircuit } from './circuit.js';
import { HarmoniQError } from './errors.js';
import { Gate, GateKind, PlacedGate, QubitMeasurement, angleCount, isKnownGate } from './gates.js';
import { NoiseModel } from './noise.js';
import { RunOptions } from './results.js';

export const HQC_VERSION = 1;

// Denominadores que se escriben en notación de pi; cubren lo que aparece en
// circuitos reales, tercios y sextos incluidos.
const PI_DENOMINATORS = [1, 2, 3, 4, 6, 8, 12, 16];

const RUN_KEYS = ['shots', 'basis', 'method', 'priority', 'service', 'seed', 'workspace'];
const NOISE_KEYS = ['depolarizing1', 'depolarizing2', 'dephasing', 'damping', 'readout'];

/** Archivo HQC mal formado, con línea y columna de lo que falló. */
export class HqcError extends HarmoniQError {
  constructor(message, line = 0, column = 0) {
    super(`${message}${line ? ` (línea ${line}, columna ${column})` : ''}`);
    this.name = 'HqcError';
    this.line = line;
    this.column = column;
  }

  get hint() {
    return 'revisa esa posición del archivo contra la especificación de HQC';
  }
}

/** Lo que trae un archivo HQC: el circuito y, si venían, sus acompañantes. */
export class HqcDocument {
  constructor({ circuit, run = null, noise = null, meta = {} }) {
    Object.assign(this, { circuit, run, noise, meta });
  }
}

// --- Ángulos ----------------------------------------------------------------

/**
 * Dígitos decimales exactos de un doble.
 *
 * Un doble es mantisa por 2^k, así que su expansión decimal es finita y se
 * obtiene sin perder nada: para k negativo basta multiplicar por 5^-k.
 * Devuelve los dígitos y el exponente del primero.
 */
function exactDigits(value) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(value));
  const high = view.getUint32(0);
  const low = view.getUint32(4);
  const biased = (high >>> 20) & 0x7ff;
  const rawMantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  const subnormal = biased === 0;
  const mantissa = subnormal ? rawMantissa : rawMantissa | (1n << 52n);
  const power = (subnormal ? -1074 : biased - 1075);

  let digits;
  let fractional;
  if (power >= 0) {
    digits = (mantissa << BigInt(power)).toString();
    fractional = 0;
  } else {
    digits = (mantissa * 5n ** BigInt(-power)).toString();
    fractional = -power;
  }
  const trimmed = digits.replace(/^0+/, '');
  const leading = digits.length - trimmed.length;
  return { digits: trimmed, exponent: digits.length - leading - fractional - 1 };
}

/**
 * Equivalente a printf("%.*g"): misma salida que los otros tres puertos.
 *
 * Redondea al más cercano y, en los empates exactos, al dígito par, que es lo
 * que hace printf. JavaScript redondea los empates hacia arriba, así que
 * `toFixed` no sirve aquí: difería en el último dígito.
 */
function formatG(value, precision) {
  if (value === 0) return '0';
  const sign = value < 0 ? '-' : '';
  let { digits, exponent } = exactDigits(value);

  if (digits.length > precision) {
    const kept = digits.slice(0, precision);
    const rest = digits.slice(precision);
    const half = `5${'0'.repeat(rest.length - 1)}`;
    let roundUp;
    if (rest > half) roundUp = true;
    else if (rest < half) roundUp = false;
    else roundUp = (Number(kept[kept.length - 1]) % 2) === 1;  // empate: al par
    if (roundUp) {
      const bumped = (BigInt(kept) + 1n).toString();
      if (bumped.length > kept.length) {
        digits = bumped.slice(0, precision);
        exponent += 1;
      } else {
        digits = bumped.padStart(precision, '0');
      }
    } else {
      digits = kept;
    }
  } else {
    digits = digits.padEnd(precision, '0');
  }

  const strip = (text) => (text.includes('.')
    ? text.replace(/0+$/, '').replace(/\.$/, '')
    : text);

  if (exponent < -4 || exponent >= precision) {
    const mantissa = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const marker = exponent < 0 ? '-' : '+';
    return `${sign}${strip(mantissa)}e${marker}${String(Math.abs(exponent)).padStart(2, '0')}`;
  }
  if (exponent >= 0) {
    const whole = digits.slice(0, exponent + 1).padEnd(exponent + 1, '0');
    const fraction = digits.slice(exponent + 1);
    return `${sign}${strip(fraction ? `${whole}.${fraction}` : whole)}`;
  }
  return `${sign}${strip(`0.${'0'.repeat(-exponent - 1)}${digits}`)}`;
}

/** La misma expresión que evalúa el lector, para que el round-trip sea exacto. */
function piValue(numerator, denominator) {
  return (numerator * Math.PI) / denominator;
}

function piText(numerator, denominator) {
  const head = numerator === 1 ? 'pi' : (numerator === -1 ? '-pi' : `${numerator}*pi`);
  return denominator === 1 ? head : `${head}/${denominator}`;
}

/**
 * Texto del ángulo que vuelve al mismo doble, exacto.
 *
 * Usa notación de pi solo cuando la reconstrucción coincide bit a bit; si no,
 * el decimal más corto que round-trippea.
 */
export function formatAngle(value) {
  if (value === 0) return '0';
  if (!Number.isFinite(value)) {
    throw new HqcError(`HQC no puede representar el ángulo ${value}`);
  }
  for (const denominator of PI_DENOMINATORS) {
    const scaled = (value * denominator) / Math.PI;
    // El umbral se mira antes de redondear: con valores enormes el producto
    // se desborda y redondear infinito no da nada útil.
    if (!Number.isFinite(scaled) || Math.abs(scaled) > 512.5) continue;
    const numerator = Math.round(scaled);
    if (numerator === 0) continue;
    if (piValue(numerator, denominator) !== value) continue;
    return piText(numerator, denominator);
  }
  for (let precision = 1; precision <= 17; precision += 1) {
    const text = formatG(value, precision);
    if (Number(text) === value) return text;
  }
  return String(value);
}

/** Lee un ángulo en decimal o en notación de pi. */
export function parseAngle(text, line = 0, column = 0) {
  const raw = String(text).trim();
  if (!raw) throw new HqcError('falta el ángulo', line, column);
  if (raw.includes('pi')) return parsePi(raw, line, column);
  const value = Number(raw);
  if (!Number.isFinite(value) || !/^[+-]?(\d|\.\d)/.test(raw)) {
    throw new HqcError(`ángulo inválido: ${JSON.stringify(raw)}`, line, column);
  }
  return value;
}

function parsePi(raw, line, column) {
  let body = raw;
  let denominator = 1;
  const slash = body.indexOf('/');
  if (slash >= 0) {
    const divisor = body.slice(slash + 1).trim();
    body = body.slice(0, slash);
    if (!/^[+-]?\d+$/.test(divisor)) {
      throw new HqcError(`divisor inválido en ${JSON.stringify(raw)}`, line, column);
    }
    denominator = Number(divisor);
    if (denominator === 0) {
      throw new HqcError(`divisor cero en ${JSON.stringify(raw)}`, line, column);
    }
  }
  body = body.trim();
  let numerator;
  if (body === 'pi' || body === '+pi') numerator = 1;
  else if (body === '-pi') numerator = -1;
  else if (body.endsWith('*pi') && /^[+-]?\d+\*pi$/.test(body)) {
    numerator = Number(body.slice(0, -3));
  } else {
    throw new HqcError(
      `ángulo inválido: ${JSON.stringify(raw)}; se esperaba pi, -pi, k*pi o k*pi/n`,
      line, column,
    );
  }
  return piValue(numerator, denominator);
}

// --- Escritura de texto ------------------------------------------------------

const escape = (text) => String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

function gateLine(placed, width) {
  const { gate } = placed;
  const parts = [gate.kind.padEnd(width)];
  let qubits = '';
  if (gate.controls.length) qubits = `${gate.controls.map((q) => `q${q}`).join(' ')} -> `;
  qubits += gate.targets.map((q) => `q${q}`).join(' ');
  if (qubits) parts.push(qubits);
  if (gate.angles.length === 1) parts.push(`angle=${formatAngle(gate.angles[0])}`);
  else if (gate.angles.length) {
    parts.push(`angles=${gate.angles.map(formatAngle).join(',')}`);
  }
  parts.push(`@${placed.column},${placed.row}`);
  return parts.join(' ');
}

function runLine(run) {
  if (!run) return '';
  const values = [`shots=${run.shots}`, `basis=${run.basis}`,
    `method=${run.method}`, `priority=${run.priority}`];
  if (run.service !== null && run.service !== undefined) {
    values.push(`service="${escape(run.service)}"`);
  }
  if (run.seed !== null && run.seed !== undefined) values.push(`seed=${run.seed}`);
  if (run.workspaceId !== null && run.workspaceId !== undefined) {
    values.push(`workspace="${escape(run.workspaceId)}"`);
  }
  return `run ${values.join(' ')}`;
}

function noiseLine(noise) {
  if (!noise || noise.isIdeal) return '';
  const pairs = [
    ['depolarizing1', noise.depolarizingSingle],
    ['depolarizing2', noise.depolarizingTwo],
    ['dephasing', noise.dephasing],
    ['damping', noise.amplitudeDamping],
    ['readout', noise.readoutError],
  ];
  return `noise ${pairs.filter(([, value]) => value)
    .map(([key, value]) => `${key}=${formatAngle(value)}`).join(' ')}`;
}

/** Serializa el circuito al texto .hqc. */
export function toHqc(circuit, { run = null, noise = null, meta = null } = {}) {
  const lines = [`harmoniq ${HQC_VERSION}`];

  let head = 'circuit';
  if (circuit.name) head += ` "${escape(circuit.name)}"`;
  head += ` qubits ${circuit.qubitCount} clbits ${circuit.clbitCount}`;
  lines.push(head);

  const metaKeys = meta ? Object.keys(meta).sort() : [];
  if (metaKeys.length) {
    lines.push(`meta ${metaKeys.map((key) => `${key}="${escape(meta[key])}"`).join(' ')}`);
  }

  lines.push('');

  const width = Math.max(7, ...circuit.placedGates.map((p) => p.gate.kind.length));
  for (const placed of circuit.placedGates) lines.push(gateLine(placed, width));

  for (const measurement of circuit.measurements) {
    const qubits = measurement.qubits.map((q) => `q${q}`).join(' ');
    const clbits = measurement.classicalBits.map((c) => `c${c}`).join(' ');
    lines.push(`${'measure'.padEnd(width)} ${qubits} -> ${clbits}`);
  }

  const run_ = runLine(run);
  const noise_ = noiseLine(noise);
  if (run_ || noise_) {
    lines.push('');
    if (run_) lines.push(run_);
    if (noise_) lines.push(noise_);
  }

  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

// --- Lectura de texto --------------------------------------------------------

function stripComment(line) {
  let inside = false;
  for (let position = 0; position < line.length; position += 1) {
    const char = line[position];
    if (char === '"' && (position === 0 || line[position - 1] !== '\\')) inside = !inside;
    else if (char === '#' && !inside) return line.slice(0, position);
  }
  return line;
}

function readQuoted(body, line, column) {
  let out = '';
  let position = 1;
  while (position < body.length) {
    const char = body[position];
    if (char === '\\' && position + 1 < body.length) {
      out += body[position + 1];
      position += 2;
    } else if (char === '"') {
      return [out, body.slice(position + 1).trim()];
    } else {
      out += char;
      position += 1;
    }
  }
  throw new HqcError('falta cerrar la comilla', line, column);
}

function readInt(token, line, column) {
  if (!/^[+-]?\d+$/.test(String(token).trim())) {
    throw new HqcError(`se esperaba un entero y llegó ${JSON.stringify(token)}`, line, column);
  }
  return Number(token);
}

function readRegister(token, prefix, line) {
  if (!token.startsWith(prefix) || token.length === 1) {
    throw new HqcError(
      `se esperaba ${prefix}0, ${prefix}1, … y llegó ${JSON.stringify(token)}`, line, 1,
    );
  }
  return readInt(token.slice(1), line, 1);
}

function readPosition(text, line) {
  const [column, row] = text.trim().split(',');
  if (row === undefined) {
    throw new HqcError('la posición se escribe @columna,fila', line, 1);
  }
  return [readInt(column.trim(), line, 1), readInt(row.trim(), line, 1)];
}

function readPairs(rest, line) {
  const pairs = {};
  let body = rest.trim();
  while (body) {
    const equals = body.indexOf('=');
    if (equals < 0) {
      throw new HqcError(`se esperaba clave=valor y llegó ${JSON.stringify(body)}`, line, 1);
    }
    const key = body.slice(0, equals).trim();
    if (!key) throw new HqcError('falta el nombre de la clave', line, 1);
    let remainder = body.slice(equals + 1).replace(/^\s+/, '');
    let value;
    if (remainder.startsWith('"')) {
      [value, body] = readQuoted(remainder, line, 1);
    } else {
      const space = remainder.indexOf(' ');
      value = space < 0 ? remainder : remainder.slice(0, space);
      body = space < 0 ? '' : remainder.slice(space + 1).trim();
    }
    if (key in pairs) throw new HqcError(`la clave ${JSON.stringify(key)} aparece dos veces`, line, 1);
    pairs[key] = value;
  }
  return pairs;
}

/** Lee el texto .hqc y devuelve el circuito con lo que lo acompañe. */
export function fromHqc(text) {
  let qubits = null;
  let clbits = null;
  let name = null;
  const placed = [];
  const measurements = [];
  let meta = {};
  let run = null;
  let noise = null;
  let seenHeader = false;

  const autoColumn = (gate) => {
    const involved = gate.qubits.length ? gate.qubits
      : Array.from({ length: qubits ?? 0 }, (unused, i) => i);
    let column = 0;
    for (const previous of placed) {
      const used = previous.gate.qubits.length ? previous.gate.qubits
        : Array.from({ length: qubits ?? 0 }, (unused, i) => i);
      if (involved.some((q) => used.includes(q))) column = Math.max(column, previous.column + 1);
    }
    return column;
  };

  const lines = String(text).split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = stripComment(lines[index]).trim();
    const number = index + 1;
    if (!line) continue;

    if (!seenHeader) {
      const parts = line.split(/\s+/);
      if (parts.length !== 2 || parts[0] !== 'harmoniq') {
        throw new HqcError(
          `se esperaba la cabecera 'harmoniq ${HQC_VERSION}' y llegó ${JSON.stringify(line)}`,
          number, 1,
        );
      }
      const version = readInt(parts[1], number, 10);
      if (version !== HQC_VERSION) {
        throw new HqcError(
          `este lector entiende HQC ${HQC_VERSION} y el archivo dice ${version}`, number, 10,
        );
      }
      seenHeader = true;
      continue;
    }

    const space = line.indexOf(' ');
    const keyword = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? '' : line.slice(space + 1);

    if (keyword === 'circuit') {
      if (qubits !== null) throw new HqcError("la línea 'circuit' aparece dos veces", number, 1);
      let body = rest.trim();
      if (body.startsWith('"')) [name, body] = readQuoted(body, number, 9);
      const tokens = body ? body.split(/\s+/) : [];
      const values = {};
      for (let position = 0; position < tokens.length; position += 2) {
        const key = tokens[position];
        if (key !== 'qubits' && key !== 'clbits') {
          throw new HqcError(
            `'circuit' no reconoce ${JSON.stringify(key)}; usa qubits y clbits`, number, 1,
          );
        }
        if (position + 1 >= tokens.length) {
          throw new HqcError(`falta el valor de ${JSON.stringify(key)}`, number, 1);
        }
        values[key] = readInt(tokens[position + 1], number, 1);
      }
      if (!('qubits' in values)) throw new HqcError("'circuit' necesita 'qubits'", number, 1);
      if (values.qubits <= 0) throw new HqcError('el circuito necesita al menos un cúbit', number, 1);
      qubits = values.qubits;
      // Ausente vale lo mismo que qubits; cero es cero de verdad.
      clbits = values.clbits ?? null;
    } else if (keyword === 'meta') {
      if (Object.keys(meta).length) throw new HqcError("la línea 'meta' aparece dos veces", number, 1);
      meta = readPairs(rest, number);
    } else if (keyword === 'run') {
      if (run) throw new HqcError("la línea 'run' aparece dos veces", number, 1);
      const pairs = readPairs(rest, number);
      for (const key of Object.keys(pairs)) {
        if (!RUN_KEYS.includes(key)) {
          throw new HqcError(
            `'run' no reconoce ${JSON.stringify(key)}; usa ${RUN_KEYS.join(', ')}`, number, 1,
          );
        }
      }
      run = new RunOptions({
        shots: 'shots' in pairs ? readInt(pairs.shots, number, 1) : 1024,
        basis: pairs.basis ?? 'Z',
        method: pairs.method ?? 'auto',
        priority: pairs.priority ?? 'normal',
        service: pairs.service ?? null,
        seed: 'seed' in pairs ? readInt(pairs.seed, number, 1) : null,
        workspaceId: pairs.workspace ?? null,
      });
    } else if (keyword === 'noise') {
      if (noise) throw new HqcError("la línea 'noise' aparece dos veces", number, 1);
      const pairs = readPairs(rest, number);
      for (const key of Object.keys(pairs)) {
        if (!NOISE_KEYS.includes(key)) {
          throw new HqcError(
            `'noise' no reconoce ${JSON.stringify(key)}; usa ${NOISE_KEYS.join(', ')}`, number, 1,
          );
        }
      }
      noise = new NoiseModel({
        depolarizingSingle: parseAngle(pairs.depolarizing1 ?? '0', number, 1),
        depolarizingTwo: parseAngle(pairs.depolarizing2 ?? '0', number, 1),
        dephasing: parseAngle(pairs.dephasing ?? '0', number, 1),
        amplitudeDamping: parseAngle(pairs.damping ?? '0', number, 1),
        readoutError: parseAngle(pairs.readout ?? '0', number, 1),
      });
    } else if (keyword === 'measure') {
      const arrow = rest.indexOf('->');
      if (arrow < 0) throw new HqcError("'measure' necesita '->' entre cúbits y bits", number, 1);
      const left = rest.slice(0, arrow).trim();
      const right = rest.slice(arrow + 2).trim();
      const qubitList = left ? left.split(/\s+/).map((t) => readRegister(t, 'q', number)) : [];
      const clbitList = right ? right.split(/\s+/).map((t) => readRegister(t, 'c', number)) : [];
      if (!qubitList.length) throw new HqcError("'measure' no indica qué cúbits medir", number, 1);
      if (qubitList.length !== clbitList.length) {
        throw new HqcError(
          `'measure' tiene ${qubitList.length} cúbit(s) y ${clbitList.length} bit(s)`, number, 1,
        );
      }
      measurements.push(new QubitMeasurement(qubitList, clbitList));
    } else {
      if (!isKnownGate(keyword)) {
        throw new HqcError(`compuerta desconocida: ${JSON.stringify(keyword)}`, number, 1);
      }
      let body = rest;
      let column = null;
      let row = 0;
      const at = body.indexOf('@');
      if (at >= 0) {
        [column, row] = readPosition(body.slice(at + 1), number);
        body = body.slice(0, at);
      }
      let angles = [];
      const tokens = [];
      for (const token of body.split(/\s+/).filter(Boolean)) {
        if (token.startsWith('angle=') || token.startsWith('angles=')) {
          angles = token.slice(token.indexOf('=') + 1).split(',')
            .map((piece) => parseAngle(piece, number, 1));
        } else {
          tokens.push(token);
        }
      }
      const joined = tokens.join(' ');
      const arrow = joined.indexOf('->');
      let controls = [];
      let targets = [];
      if (arrow >= 0) {
        const left = joined.slice(0, arrow).trim();
        const right = joined.slice(arrow + 2).trim();
        controls = left ? left.split(/\s+/).map((t) => readRegister(t, 'q', number)) : [];
        targets = right ? right.split(/\s+/).map((t) => readRegister(t, 'q', number)) : [];
      } else {
        targets = joined ? joined.split(/\s+/).map((t) => readRegister(t, 'q', number)) : [];
      }
      const expected = angleCount(keyword);
      if (angles.length !== expected) {
        throw new HqcError(
          `la compuerta ${keyword} necesita ${expected} ángulo(s) y trae ${angles.length}`,
          number, 1,
        );
      }
      const gate = new Gate(keyword, targets, controls, angles);
      placed.push(new PlacedGate(gate, column === null ? autoColumn(gate) : column, row));
    }
  }

  if (!seenHeader) {
    throw new HqcError("el archivo está vacío; falta la cabecera 'harmoniq 1'", 1, 1);
  }
  if (qubits === null) throw new HqcError("falta la línea 'circuit'", 1, 1);

  const circuit = QuantumCircuit.restoring(
    qubits, clbits === null ? qubits : clbits, placed, measurements, name,
  );
  return new HqcDocument({ circuit, run, noise, meta });
}

// --- JSON --------------------------------------------------------------------

/** Número canónico: entero sin punto, y si no, el decimal más corto exacto. */
function jsonNumber(value) {
  if (Number.isInteger(value) && Math.abs(value) < 1e16) return String(value);
  if (!Number.isFinite(value)) {
    throw new HqcError(`HQC no puede representar el número ${value}`);
  }
  for (let precision = 1; precision <= 17; precision += 1) {
    const text = formatG(value, precision);
    if (Number(text) === value) return text;
  }
  return String(value);
}

/** Cadena canónica: escapa lo imprescindible y deja el resto en UTF-8. */
function jsonString(text) {
  let out = '"';
  for (const char of String(text)) {
    if (char === '"') out += '\\"';
    else if (char === '\\') out += '\\\\';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (char === '\t') out += '\\t';
    else if (char === '\b') out += '\\b';
    else if (char === '\f') out += '\\f';
    else if (char.codePointAt(0) < 0x20) {
      out += `\\u${char.codePointAt(0).toString(16).padStart(4, '0')}`;
    } else out += char;
  }
  return `${out}"`;
}

/** Los arreglos de escalares van en una línea: se leen mucho mejor. */
function jsonScalars(values) {
  return `[${values.map((v) => (typeof v === 'string' ? jsonString(v) : jsonNumber(v))).join(', ')}]`;
}

/**
 * Serializa el circuito al JSON .hqcj.
 *
 * La serialización está definida en la especificación, no delegada a
 * JSON.stringify: así los cuatro puertos escriben el mismo archivo byte por
 * byte.
 */
export function toHqcJson(circuit, { run = null, noise = null, meta = null } = {}) {
  const lines = ['{', `  "harmoniq": ${HQC_VERSION},`, '  "circuit": {'];

  const body = [];
  if (circuit.name) body.push(`    "name": ${jsonString(circuit.name)}`);
  body.push(`    "qubits": ${circuit.qubitCount}`);
  body.push(`    "clbits": ${circuit.clbitCount}`);

  if (circuit.placedGates.length) {
    const entries = circuit.placedGates.map((placed) => {
      const { gate } = placed;
      const fields = [`        "kind": ${jsonString(gate.kind)}`,
        `        "targets": ${jsonScalars([...gate.targets])}`];
      if (gate.controls.length) {
        fields.push(`        "controls": ${jsonScalars([...gate.controls])}`);
      }
      if (gate.angles.length) {
        fields.push(`        "angles": ${jsonScalars([...gate.angles])}`);
      }
      fields.push(`        "column": ${placed.column}`);
      fields.push(`        "row": ${placed.row}`);
      return `      {\n${fields.join(',\n')}\n      }`;
    });
    body.push(`    "gates": [\n${entries.join(',\n')}\n    ]`);
  } else {
    body.push('    "gates": []');
  }

  if (circuit.measurements.length) {
    const entries = circuit.measurements.map((m) => (
      `      {\n        "qubits": ${jsonScalars([...m.qubits])},\n`
      + `        "clbits": ${jsonScalars([...m.classicalBits])}\n      }`
    ));
    body.push(`    "measurements": [\n${entries.join(',\n')}\n    ]`);
  }

  lines.push(body.join(',\n'));
  lines.push('  }');

  const tail = [];
  const metaKeys = meta ? Object.keys(meta).sort() : [];
  if (metaKeys.length) {
    const pairs = metaKeys.map((key) => `    ${jsonString(key)}: ${jsonString(meta[key])}`);
    tail.push(`  "meta": {\n${pairs.join(',\n')}\n  }`);
  }
  if (run) {
    const pairs = [`    "shots": ${run.shots}`, `    "basis": ${jsonString(run.basis)}`,
      `    "method": ${jsonString(run.method)}`,
      `    "priority": ${jsonString(run.priority)}`];
    if (run.service !== null && run.service !== undefined) {
      pairs.push(`    "service": ${jsonString(run.service)}`);
    }
    if (run.seed !== null && run.seed !== undefined) pairs.push(`    "seed": ${run.seed}`);
    if (run.workspaceId !== null && run.workspaceId !== undefined) {
      pairs.push(`    "workspace": ${jsonString(run.workspaceId)}`);
    }
    tail.push(`  "run": {\n${pairs.join(',\n')}\n  }`);
  }
  if (noise && !noise.isIdeal) {
    const channels = [['depolarizing1', noise.depolarizingSingle],
      ['depolarizing2', noise.depolarizingTwo], ['dephasing', noise.dephasing],
      ['damping', noise.amplitudeDamping], ['readout', noise.readoutError]];
    const pairs = channels.filter(([, value]) => value)
      .map(([key, value]) => `    ${jsonString(key)}: ${jsonNumber(value)}`);
    tail.push(`  "noise": {\n${pairs.join(',\n')}\n  }`);
  }

  let document = lines.join('\n');
  if (tail.length) document += `,\n${tail.join(',\n')}`;
  return `${document}\n}\n`;
}

/** Lee el JSON .hqcj y devuelve el circuito con lo que lo acompañe. */
export function fromHqcJson(text) {
  let document;
  try {
    document = JSON.parse(text);
  } catch (error) {
    throw new HqcError(`JSON inválido: ${error.message}`);
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw new HqcError('el documento debe ser un objeto JSON');
  }
  if (document.harmoniq !== HQC_VERSION) {
    throw new HqcError(
      `este lector entiende HQC ${HQC_VERSION} y el archivo dice ${JSON.stringify(document.harmoniq)}`,
    );
  }
  const body = document.circuit;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HqcError("falta el objeto 'circuit'");
  }
  if (!Number.isInteger(body.qubits) || body.qubits <= 0) {
    throw new HqcError("'circuit.qubits' debe ser un entero positivo");
  }

  const placed = (body.gates ?? []).map((entry) => {
    if (entry === null || typeof entry !== 'object') {
      throw new HqcError('cada compuerta debe ser un objeto');
    }
    if (!isKnownGate(entry.kind)) {
      throw new HqcError(`compuerta desconocida: ${JSON.stringify(entry.kind)}`);
    }
    const gate = new Gate(entry.kind, entry.targets ?? [], entry.controls ?? [],
      entry.angles ?? []);
    if (gate.angles.length !== angleCount(entry.kind)) {
      throw new HqcError(
        `la compuerta ${entry.kind} necesita ${angleCount(entry.kind)} ángulo(s)`,
      );
    }
    return new PlacedGate(gate, entry.column ?? 0, entry.row ?? 0);
  });

  const measurements = (body.measurements ?? []).map((entry) => {
    const qubits = entry.qubits ?? [];
    const clbits = entry.clbits ?? qubits;
    if (qubits.length !== clbits.length) {
      throw new HqcError('una medición tiene distinto número de cúbits y de bits');
    }
    return new QubitMeasurement(qubits, clbits);
  });

  const circuit = QuantumCircuit.restoring(
    body.qubits, body.clbits ?? body.qubits, placed, measurements, body.name ?? null,
  );

  let run = null;
  if (document.run && typeof document.run === 'object') {
    run = new RunOptions({
      shots: document.run.shots ?? 1024,
      basis: document.run.basis ?? 'Z',
      method: document.run.method ?? 'auto',
      priority: document.run.priority ?? 'normal',
      service: document.run.service ?? null,
      seed: document.run.seed ?? null,
      workspaceId: document.run.workspace ?? null,
    });
  }

  let noise = null;
  if (document.noise && typeof document.noise === 'object') {
    noise = new NoiseModel({
      depolarizingSingle: document.noise.depolarizing1 ?? 0,
      depolarizingTwo: document.noise.depolarizing2 ?? 0,
      dephasing: document.noise.dephasing ?? 0,
      amplitudeDamping: document.noise.damping ?? 0,
      readoutError: document.noise.readout ?? 0,
    });
  }

  const meta = (document.meta && typeof document.meta === 'object') ? document.meta : {};
  return new HqcDocument({ circuit, run, noise, meta });
}
