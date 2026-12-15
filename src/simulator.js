/** Simulador local: vector de estado sin ruido, matriz de densidad con ruido. */
import { Counts } from './counts.js';
import { TooManyQubits, UnsupportedInSimulator } from './errors.js';
import { GateKind } from './gates.js';
import { NoiseModel } from './noise.js';

const INV_ROOT2 = 1 / Math.SQRT2;

/** Generador reproducible: misma semilla, mismos resultados. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function label(index, width) {
  return index.toString(2).padStart(width, '0');
}

/** Matriz 2x2 como [re00,im00, re01,im01, re10,im10, re11,im11]. */
function matrixFor(gate) {
  const c = (re, im = 0) => [re, im];
  const m = (a, b, cc, d) => [...a, ...b, ...cc, ...d];
  switch (gate.kind) {
    case GateKind.I: return m(c(1), c(0), c(0), c(1));
    case GateKind.X: return m(c(0), c(1), c(1), c(0));
    case GateKind.Y: return m(c(0), c(0, -1), c(0, 1), c(0));
    case GateKind.Z: return m(c(1), c(0), c(0), c(-1));
    case GateKind.H: return m(c(INV_ROOT2), c(INV_ROOT2), c(INV_ROOT2), c(-INV_ROOT2));
    case GateKind.S: return m(c(1), c(0), c(0), c(0, 1));
    case GateKind.SDG: return m(c(1), c(0), c(0), c(0, -1));
    case GateKind.T: return m(c(1), c(0), c(0), c(Math.cos(Math.PI / 4), Math.sin(Math.PI / 4)));
    case GateKind.TDG: return m(c(1), c(0), c(0), c(Math.cos(-Math.PI / 4), Math.sin(-Math.PI / 4)));
    case GateKind.SX: return m(c(0.5, 0.5), c(0.5, -0.5), c(0.5, -0.5), c(0.5, 0.5));
    case GateKind.SXDG: return m(c(0.5, -0.5), c(0.5, 0.5), c(0.5, 0.5), c(0.5, -0.5));
    case GateKind.RX: {
      const t = gate.angle;
      return m(c(Math.cos(t / 2)), c(0, -Math.sin(t / 2)),
        c(0, -Math.sin(t / 2)), c(Math.cos(t / 2)));
    }
    case GateKind.RY: {
      const t = gate.angle;
      return m(c(Math.cos(t / 2)), c(-Math.sin(t / 2)),
        c(Math.sin(t / 2)), c(Math.cos(t / 2)));
    }
    case GateKind.RZ: {
      const t = gate.angle;
      return m(c(Math.cos(-t / 2), Math.sin(-t / 2)), c(0), c(0),
        c(Math.cos(t / 2), Math.sin(t / 2)));
    }
    case GateKind.P: {
      const l = gate.angle;
      return m(c(1), c(0), c(0), c(Math.cos(l), Math.sin(l)));
    }
    case GateKind.U: {
      const [theta, phi, lambda] = gate.angles;
      const co = Math.cos(theta / 2); const si = Math.sin(theta / 2);
      return m(
        c(co),
        c(-Math.cos(lambda) * si, -Math.sin(lambda) * si),
        c(Math.cos(phi) * si, Math.sin(phi) * si),
        c(Math.cos(phi + lambda) * co, Math.sin(phi + lambda) * co),
      );
    }
    default: return null;
  }
}

/** Estado puro. El cúbit 0 es el carácter de más a la izquierda. */
export class Statevector {
  constructor(re, im, qubitCount) {
    this.re = re; this.im = im; this.qubitCount = qubitCount;
  }

  get probabilities() {
    const out = new Float64Array(this.re.length);
    for (let i = 0; i < out.length; i += 1) out[i] = this.re[i] ** 2 + this.im[i] ** 2;
    return out;
  }

  amplitude(basisState) {
    if (basisState.length !== this.qubitCount) return null;
    const index = parseInt(basisState, 2);
    return { re: this.re[index], im: this.im[index] };
  }

  probability(basisState) {
    const a = this.amplitude(basisState);
    return a ? a.re ** 2 + a.im ** 2 : 0;
  }

  probabilityOfOne(qubit) {
    const mask = 1 << (this.qubitCount - 1 - qubit);
    let total = 0;
    for (let i = 0; i < this.re.length; i += 1) {
      if (i & mask) total += this.re[i] ** 2 + this.im[i] ** 2;
    }
    return total;
  }

  /** Vector de Bloch; su longitud menor que 1 señala entrelazamiento. */
  bloch(qubit) {
    const mask = 1 << (this.qubitCount - 1 - qubit);
    let x = 0; let y = 0; let z = 0;
    for (let i = 0; i < this.re.length; i += 1) {
      if (i & mask) continue;
      const j = i | mask;
      // rho01 = a0 * conj(a1)
      const re = this.re[i] * this.re[j] + this.im[i] * this.im[j];
      const im = this.im[i] * this.re[j] - this.re[i] * this.im[j];
      x += 2 * re;
      y += -2 * im;
      z += (this.re[i] ** 2 + this.im[i] ** 2) - (this.re[j] ** 2 + this.im[j] ** 2);
    }
    return { x, y, z };
  }

  get norm() {
    let total = 0;
    for (let i = 0; i < this.re.length; i += 1) total += this.re[i] ** 2 + this.im[i] ** 2;
    return total;
  }

  significantAmplitudes(threshold = 1e-9) {
    const out = {};
    for (let i = 0; i < this.re.length; i += 1) {
      const p = this.re[i] ** 2 + this.im[i] ** 2;
      if (p > threshold) out[label(i, this.qubitCount)] = { re: this.re[i], im: this.im[i] };
    }
    return out;
  }

  toString() {
    const entries = Object.entries(this.significantAmplitudes(1e-10)).sort();
    if (!entries.length) return '(estado vacío)';
    return entries.map(([k, v]) =>
      `|${k}⟩  ${v.re.toFixed(4)}${v.im >= 0 ? '+' : ''}${v.im.toFixed(4)}i`).join('\n');
  }
}

/** Estado posiblemente mezclado. */
export class DensityMatrix {
  constructor(re, im, qubitCount) {
    this.re = re; this.im = im; this.qubitCount = qubitCount;
    this.dimension = 1 << qubitCount;
  }

  at(row, column) {
    const index = row * this.dimension + column;
    return { re: this.re[index], im: this.im[index] };
  }

  get probabilities() {
    const out = new Float64Array(this.dimension);
    for (let i = 0; i < this.dimension; i += 1) out[i] = this.re[i * this.dimension + i];
    return out;
  }

  probability(basisState) {
    if (basisState.length !== this.qubitCount) return 0;
    const index = parseInt(basisState, 2);
    return this.re[index * this.dimension + index];
  }

  get trace() {
    let total = 0;
    for (let i = 0; i < this.dimension; i += 1) total += this.re[i * this.dimension + i];
    return total;
  }

  /** tr(rho^2): 1 en un estado puro, menos con ruido. */
  get purity() {
    let total = 0;
    for (let i = 0; i < this.re.length; i += 1) total += this.re[i] ** 2 + this.im[i] ** 2;
    return total;
  }

  isPure(tolerance = 1e-9) { return Math.abs(this.purity - 1) < tolerance; }

  bloch(qubit) {
    const mask = 1 << (this.qubitCount - 1 - qubit);
    const d = this.dimension;
    let r00 = 0; let r11 = 0; let re01 = 0; let im01 = 0;
    for (let i = 0; i < d; i += 1) {
      if (i & mask) continue;
      const j = i | mask;
      r00 += this.re[i * d + i];
      r11 += this.re[j * d + j];
      re01 += this.re[i * d + j];
      im01 += this.im[i * d + j];
    }
    return { x: 2 * re01, y: -2 * im01, z: r00 - r11 };
  }

  toString() {
    const head = `pureza ${this.purity.toFixed(4)} · traza ${this.trace.toFixed(4)}`;
    const rows = [...this.probabilities].map((p, i) =>
      (p > 1e-9 ? `|${label(i, this.qubitCount)}⟩  ${p.toFixed(4)}` : null)).filter(Boolean);
    return [head, ...rows].join('\n');
  }
}

/**
 * Simulador en el dispositivo: sin red, sin credenciales y sin costo.
 *
 * Sin ruido evoluciona un vector de estado (hasta 22 cúbits). Con ruido
 * evoluciona una matriz de densidad, exacta pero limitada a 10 cúbits.
 */
export class LocalSimulator {
  static MAX_QUBITS = 22;
  static MAX_NOISY_QUBITS = 10;

  constructor({ seed = null } = {}) { this.seed = seed; }

  // --- Estado -------------------------------------------------------------

  statevector(circuit) {
    this.#check(circuit, LocalSimulator.MAX_QUBITS);
    const { re, im } = this.#evolveState(circuit);
    return new Statevector(re, im, circuit.qubitCount);
  }

  densityMatrix(circuit, noise) {
    this.#check(circuit, LocalSimulator.MAX_NOISY_QUBITS);
    const { re, im } = this.#evolveDensity(circuit, noise);
    return new DensityMatrix(re, im, circuit.qubitCount);
  }

  #check(circuit, limit) {
    circuit.validate();
    if (circuit.qubitCount > limit) throw new TooManyQubits(circuit.qubitCount, limit);
  }

  // --- Vector de estado -------------------------------------------------------

  #pairs(n, target, controls) {
    const mask = 1 << (n - 1 - target);
    let controlMask = 0;
    for (const c of controls) controlMask |= 1 << (n - 1 - c);
    const low = [];
    for (let i = 0; i < (1 << n); i += 1) {
      if ((i & mask) === 0 && (i & controlMask) === controlMask) low.push(i);
    }
    return { low, mask };
  }

  #applyState(re, im, m, n, target, controls = []) {
    const { low, mask } = this.#pairs(n, target, controls);
    const [a0r, a0i, a1r, a1i, a2r, a2i, a3r, a3i] = m;
    for (const i of low) {
      const j = i | mask;
      const lr = re[i]; const li = im[i]; const hr = re[j]; const hi = im[j];
      re[i] = a0r * lr - a0i * li + a1r * hr - a1i * hi;
      im[i] = a0r * li + a0i * lr + a1r * hi + a1i * hr;
      re[j] = a2r * lr - a2i * li + a3r * hr - a3i * hi;
      im[j] = a2r * li + a2i * lr + a3r * hi + a3i * hr;
    }
  }

  #evolveState(circuit) {
    const n = circuit.qubitCount;
    const size = 1 << n;
    const re = new Float64Array(size); const im = new Float64Array(size);
    re[0] = 1;
    const X = matrixFor({ kind: GateKind.X, angles: [] });
    const H = matrixFor({ kind: GateKind.H, angles: [] });

    for (const placed of circuit.placedGates) {
      const g = placed.gate;
      const k = g.kind;
      if ([GateKind.BARRIER, GateKind.PHASE_DISK, GateKind.Q, GateKind.MEASURE,
        GateKind.CONTROL, GateKind.CONDITIONAL].includes(k)) continue;
      if (k === GateKind.RESET) { this.#resetState(re, im, n, g.targets[0]); continue; }
      if (k === GateKind.SWAP) { this.#swapState(re, im, n, g.targets[0], g.targets[1]); continue; }
      if (k === GateKind.RZZ) {
        this.#rzzState(re, im, n, g.targets[0], g.targets[1], g.angle); continue;
      }
      if (k === GateKind.RXX) {
        const [a, b] = g.targets;
        this.#applyState(re, im, H, n, a); this.#applyState(re, im, H, n, b);
        this.#rzzState(re, im, n, a, b, g.angle);
        this.#applyState(re, im, H, n, a); this.#applyState(re, im, H, n, b);
        continue;
      }
      if (k === GateKind.CX || k === GateKind.CCX) {
        this.#applyState(re, im, X, n, g.targets[0], g.controls); continue;
      }
      const m = matrixFor(g);
      if (!m) throw new UnsupportedInSimulator(k);
      this.#applyState(re, im, m, n, g.targets[0], g.controls);
    }
    return { re, im };
  }

  #swapState(re, im, n, a, b) {
    const ma = 1 << (n - 1 - a); const mb = 1 << (n - 1 - b);
    for (let i = 0; i < re.length; i += 1) {
      if ((i & ma) !== 0 && (i & mb) === 0) {
        const j = (i & ~ma) | mb;
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
  }

  #rzzState(re, im, n, a, b, theta) {
    const ma = 1 << (n - 1 - a); const mb = 1 << (n - 1 - b);
    for (let i = 0; i < re.length; i += 1) {
      const sign = ((i & ma) !== 0 ? -1 : 1) * ((i & mb) !== 0 ? -1 : 1);
      const angle = -theta / 2 * sign;
      const cr = Math.cos(angle); const ci = Math.sin(angle);
      const r = re[i]; const m = im[i];
      re[i] = r * cr - m * ci;
      im[i] = r * ci + m * cr;
    }
  }

  #resetState(re, im, n, qubit) {
    const mask = 1 << (n - 1 - qubit);
    let p0 = 0;
    for (let i = 0; i < re.length; i += 1) if ((i & mask) === 0) p0 += re[i] ** 2 + im[i] ** 2;
    if (p0 < 1e-12) {
      this.#applyState(re, im, matrixFor({ kind: GateKind.X, angles: [] }), n, qubit);
      return;
    }
    const scale = Math.sqrt(p0);
    for (let i = 0; i < re.length; i += 1) {
      if (i & mask) { re[i] = 0; im[i] = 0; } else { re[i] /= scale; im[i] /= scale; }
    }
  }

  // --- Matriz de densidad -------------------------------------------------------

  #applyDensity(re, im, m, n, target, controls = []) {
    const dim = 1 << n;
    const { low, mask } = this.#pairs(n, target, controls);
    const [a0r, a0i, a1r, a1i, a2r, a2i, a3r, a3i] = m;

    // Izquierda: M rho
    for (const r of low) {
      const rh = r | mask;
      for (let col = 0; col < dim; col += 1) {
        const i = r * dim + col; const j = rh * dim + col;
        const lr = re[i]; const li = im[i]; const hr = re[j]; const hi = im[j];
        re[i] = a0r * lr - a0i * li + a1r * hr - a1i * hi;
        im[i] = a0r * li + a0i * lr + a1r * hi + a1i * hr;
        re[j] = a2r * lr - a2i * li + a3r * hr - a3i * hi;
        im[j] = a2r * li + a2i * lr + a3r * hi + a3i * hr;
      }
    }
    // Derecha: rho M†  (conjugados)
    for (let row = 0; row < dim; row += 1) {
      const base = row * dim;
      for (const c of low) {
        const ch = c | mask;
        const i = base + c; const j = base + ch;
        const lr = re[i]; const li = im[i]; const hr = re[j]; const hi = im[j];
        re[i] = lr * a0r + li * a0i + hr * a1r + hi * a1i;
        im[i] = li * a0r - lr * a0i + hi * a1r - hr * a1i;
        re[j] = lr * a2r + li * a2i + hr * a3r + hi * a3i;
        im[j] = li * a2r - lr * a2i + hi * a3r - hr * a3i;
      }
    }
  }

  /** Aplica un canal de un cúbit en una pasada sobre sus cuatro bloques. */
  #transformBlocks(re, im, n, qubit, fn) {
    const dim = 1 << n;
    const mask = 1 << (n - 1 - qubit);
    for (let row = 0; row < dim; row += 1) {
      if (row & mask) continue;
      const rowHigh = row | mask;
      for (let col = 0; col < dim; col += 1) {
        if (col & mask) continue;
        const colHigh = col | mask;
        const i00 = row * dim + col; const i01 = row * dim + colHigh;
        const i10 = rowHigh * dim + col; const i11 = rowHigh * dim + colHigh;
        const out = fn(
          [re[i00], im[i00]], [re[i01], im[i01]],
          [re[i10], im[i10]], [re[i11], im[i11]],
        );
        [re[i00], im[i00]] = out[0];
        [re[i01], im[i01]] = out[1];
        [re[i10], im[i10]] = out[2];
        [re[i11], im[i11]] = out[3];
      }
    }
  }

  #depolarizing(re, im, n, qubit, p) {
    if (p <= 0) return;
    const keep = 1 - (2 * p) / 3; const exchange = (2 * p) / 3; const coherence = 1 - (4 * p) / 3;
    this.#transformBlocks(re, im, n, qubit, (a00, a01, a10, a11) => [
      [a00[0] * keep + a11[0] * exchange, a00[1] * keep + a11[1] * exchange],
      [a01[0] * coherence, a01[1] * coherence],
      [a10[0] * coherence, a10[1] * coherence],
      [a11[0] * keep + a00[0] * exchange, a11[1] * keep + a00[1] * exchange],
    ]);
  }

  #dephasing(re, im, n, qubit, p) {
    if (p <= 0) return;
    const factor = 1 - 2 * p;
    this.#transformBlocks(re, im, n, qubit, (a00, a01, a10, a11) => [
      a00, [a01[0] * factor, a01[1] * factor], [a10[0] * factor, a10[1] * factor], a11,
    ]);
  }

  #amplitudeDamping(re, im, n, qubit, gamma) {
    if (gamma <= 0) return;
    const keep = Math.sqrt(1 - gamma);
    this.#transformBlocks(re, im, n, qubit, (a00, a01, a10, a11) => [
      [a00[0] + a11[0] * gamma, a00[1] + a11[1] * gamma],
      [a01[0] * keep, a01[1] * keep],
      [a10[0] * keep, a10[1] * keep],
      [a11[0] * (1 - gamma), a11[1] * (1 - gamma)],
    ]);
  }

  #resetDensity(re, im, n, qubit) {
    this.#transformBlocks(re, im, n, qubit, (a00, a01, a10, a11) => [
      [a00[0] + a11[0], a00[1] + a11[1]], [0, 0], [0, 0], [0, 0],
    ]);
  }

  #applyNoise(re, im, n, noise, qubits, multi) {
    const depolarizing = multi ? noise.depolarizingTwo : noise.depolarizingSingle;
    for (const qubit of qubits) {
      this.#depolarizing(re, im, n, qubit, depolarizing);
      this.#dephasing(re, im, n, qubit, noise.dephasing);
      this.#amplitudeDamping(re, im, n, qubit, noise.amplitudeDamping);
    }
  }

  #evolveDensity(circuit, noise) {
    const n = circuit.qubitCount;
    const dim = 1 << n;
    const re = new Float64Array(dim * dim); const im = new Float64Array(dim * dim);
    re[0] = 1;
    const X = matrixFor({ kind: GateKind.X, angles: [] });
    const H = matrixFor({ kind: GateKind.H, angles: [] });

    for (const placed of circuit.placedGates) {
      const g = placed.gate;
      const k = g.kind;
      if ([GateKind.BARRIER, GateKind.PHASE_DISK, GateKind.Q, GateKind.MEASURE,
        GateKind.CONTROL, GateKind.CONDITIONAL].includes(k)) continue;
      if (k === GateKind.RESET) { this.#resetDensity(re, im, n, g.targets[0]); continue; }

      if (k === GateKind.SWAP) {
        this.#swapDensity(re, im, n, g.targets[0], g.targets[1]);
      } else if (k === GateKind.RZZ) {
        this.#rzzDensity(re, im, n, g.targets[0], g.targets[1], g.angle);
      } else if (k === GateKind.RXX) {
        const [a, b] = g.targets;
        this.#applyDensity(re, im, H, n, a); this.#applyDensity(re, im, H, n, b);
        this.#rzzDensity(re, im, n, a, b, g.angle);
        this.#applyDensity(re, im, H, n, a); this.#applyDensity(re, im, H, n, b);
      } else if (k === GateKind.CX || k === GateKind.CCX) {
        this.#applyDensity(re, im, X, n, g.targets[0], g.controls);
      } else {
        const m = matrixFor(g);
        if (!m) throw new UnsupportedInSimulator(k);
        this.#applyDensity(re, im, m, n, g.targets[0], g.controls);
      }

      const touched = g.qubits;
      if (touched.length) this.#applyNoise(re, im, n, noise, touched, touched.length >= 2);
    }
    return { re, im };
  }

  #swapDensity(re, im, n, a, b) {
    const dim = 1 << n;
    const ma = 1 << (n - 1 - a); const mb = 1 << (n - 1 - b);
    const perm = new Int32Array(dim);
    for (let i = 0; i < dim; i += 1) {
      const hasA = (i & ma) !== 0; const hasB = (i & mb) !== 0;
      perm[i] = hasA === hasB ? i : (hasA ? (i & ~ma) | mb : (i & ~mb) | ma);
    }
    const outRe = new Float64Array(re.length); const outIm = new Float64Array(im.length);
    for (let row = 0; row < dim; row += 1) {
      for (let col = 0; col < dim; col += 1) {
        outRe[perm[row] * dim + perm[col]] = re[row * dim + col];
        outIm[perm[row] * dim + perm[col]] = im[row * dim + col];
      }
    }
    re.set(outRe); im.set(outIm);
  }

  #rzzDensity(re, im, n, a, b, theta) {
    const dim = 1 << n;
    const ma = 1 << (n - 1 - a); const mb = 1 << (n - 1 - b);
    const phaseRe = new Float64Array(dim); const phaseIm = new Float64Array(dim);
    for (let i = 0; i < dim; i += 1) {
      const sign = ((i & ma) !== 0 ? -1 : 1) * ((i & mb) !== 0 ? -1 : 1);
      const angle = -theta / 2 * sign;
      phaseRe[i] = Math.cos(angle); phaseIm[i] = Math.sin(angle);
    }
    for (let row = 0; row < dim; row += 1) {
      for (let col = 0; col < dim; col += 1) {
        // phase(row) * conj(phase(col))
        const fr = phaseRe[row] * phaseRe[col] + phaseIm[row] * phaseIm[col];
        const fi = phaseIm[row] * phaseRe[col] - phaseRe[row] * phaseIm[col];
        const index = row * dim + col;
        const r = re[index]; const m = im[index];
        re[index] = r * fr - m * fi;
        im[index] = r * fi + m * fr;
      }
    }
  }

  // --- Muestreo y ejecución ---------------------------------------------------------

  sample(probabilities, circuit, shots, readoutError = 0) {
    const qubitForBit = new Map();
    for (const m of circuit.measurements) {
      m.qubits.forEach((qubit, index) => qubitForBit.set(m.classicalBits[index], qubit));
    }
    const bits = [...qubitForBit.keys()].sort((a, b) => a - b);
    if (!bits.length || shots <= 0) return new Counts({});

    let running = 0;
    const cumulative = new Float64Array(probabilities.length);
    for (let i = 0; i < probabilities.length; i += 1) {
      running += Math.max(0, probabilities[i]);
      cumulative[i] = running;
    }
    if (running <= 0) return new Counts({});

    const random = mulberry32(this.seed ?? (Math.random() * 2 ** 32) >>> 0);
    const n = circuit.qubitCount;
    const counts = {};

    for (let shot = 0; shot < shots; shot += 1) {
      const pick = random() * running;
      let low = 0; let high = cumulative.length - 1;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (cumulative[mid] < pick) low = mid + 1; else high = mid;
      }
      let outcome = '';
      for (const bit of bits) {
        const mask = 1 << (n - 1 - qubitForBit.get(bit));
        let value = (low & mask) !== 0;
        if (readoutError > 0 && random() < readoutError) value = !value;
        outcome += value ? '1' : '0';
      }
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    return new Counts(counts);
  }

  #measuredQubits(circuit) {
    return [...new Set(circuit.measurements.flatMap((m) => m.qubits))].sort((a, b) => a - b);
  }

  #rotate(apply, circuit, basis) {
    if (basis === 'Z') return;
    const H = matrixFor({ kind: GateKind.H, angles: [] });
    const SDG = matrixFor({ kind: GateKind.SDG, angles: [] });
    for (const qubit of this.#measuredQubits(circuit)) {
      if (basis === 'Y') apply(SDG, qubit);
      apply(H, qubit);
    }
  }

  /**
   * Ejecuta el circuito en el dispositivo. Misma firma que el cliente remoto.
   * @returns {import('./results.js').RunResult}
   */
  async run(circuit, { shots = 1024, service = null, options = null } = {}) {
    const { RunOptions, RunResult } = await import('./results.js');
    const resolved = options ?? new RunOptions({ shots, service });
    const noise = resolved.resolvedNoise();
    const started = Date.now();

    let prepared = circuit;
    if (resolved.autoMeasure && !circuit.hasMeasurements) {
      prepared = circuit.clone();
      prepared.measureAll();
    }

    let probabilities; let purity = null; let method;
    if (noise.affectsEvolution) {
      this.#check(prepared, LocalSimulator.MAX_NOISY_QUBITS);
      const { re, im } = this.#evolveDensity(prepared, noise);
      const n = prepared.qubitCount;
      this.#rotate((m, q) => this.#applyDensity(re, im, m, n, q), prepared, resolved.basis);
      const rho = new DensityMatrix(re, im, n);
      probabilities = rho.probabilities;
      purity = rho.purity;
      method = 'density-matrix';
    } else {
      this.#check(prepared, LocalSimulator.MAX_QUBITS);
      const { re, im } = this.#evolveState(prepared);
      const n = prepared.qubitCount;
      this.#rotate((m, q) => this.#applyState(re, im, m, n, q), prepared, resolved.basis);
      probabilities = new Statevector(re, im, n).probabilities;
      method = 'statevector';
    }

    const counts = this.sample(probabilities, prepared, resolved.shots, noise.readoutError);
    const { single, multi } = prepared.gateCounts;
    const hardwareStats = { simulator: 'local', method, exact: true };
    if (!noise.isIdeal) hardwareStats.noise = String(noise);
    if (purity !== null) hardwareStats.purity = purity;

    return new RunResult({
      counts,
      status: 'completed',
      measurementBasis: resolved.basis,
      systemInfo: {
        numQubits: prepared.qubitCount,
        numClassicalBits: prepared.clbitCount,
        gatesApplied: prepared.placedGates.length,
        singleQubitGates: single,
        twoQubitGates: multi,
      },
      hardwareStats,
      elapsed: (Date.now() - started) / 1000,
    });
  }
}
