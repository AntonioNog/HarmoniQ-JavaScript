/** Opciones y resultado de una ejecución. */
import { NoiseModel } from './noise.js';

/** Servicios conocidos. El campo es texto libre: uno nuevo funciona igual. */
export const Service = Object.freeze({
  CURIOSITY: 'Curiosity', DISCOVERY: 'Discovery', OPPORTUNITY: 'Opportunity',
});

export class RunOptions {
  constructor({
    shots = 1024, service = null, basis = 'Z', method = 'auto', priority = 'normal',
    seed = null, temperature = null, magneticFieldStability = null,
    laserIntensityNoise = null, workspaceId = null, noise = null, autoMeasure = true,
  } = {}) {
    Object.assign(this, {
      shots, service, basis, method, priority, seed, temperature,
      magneticFieldStability, laserIntensityNoise, workspaceId, noise, autoMeasure,
    });
  }

  /** Modelo explícito, o el derivado de los parámetros físicos. */
  resolvedNoise() {
    if (this.noise) return this.noise;
    const physical = this.temperature !== null || this.magneticFieldStability !== null
      || this.laserIntensityNoise !== null;
    if (!physical) return NoiseModel.ideal();
    return NoiseModel.trappedIon({
      temperature: this.temperature ?? 0,
      magneticFieldStability: this.magneticFieldStability ?? 1,
      laserIntensityNoise: this.laserIntensityNoise ?? 0,
    });
  }
}

export class RunResult {
  constructor({
    counts, status = 'unknown', jobId = null, measurementBasis = null,
    timestamp = null, systemInfo = {}, hardwareStats = {}, elapsed = 0,
  }) {
    Object.assign(this, {
      counts, status, jobId, measurementBasis, timestamp, systemInfo, hardwareStats, elapsed,
    });
  }

  get probabilities() { return this.counts.probabilities; }
  get mostLikely() { return this.counts.mostLikely; }

  toString() {
    const lines = [`Estado: ${this.status}`];
    if (this.jobId) lines.push(`Job: ${this.jobId}`);
    lines.push(this.counts.histogram());
    return lines.join('\n');
  }
}

/** Costo estimado, sin cobrar. */
export class CreditQuote {
  constructor(raw = {}) {
    this.raw = raw;
    this.credits = null;
    for (const key of ['credits', 'cost', 'estimated_credits', 'total_credits']) {
      if (typeof raw?.[key] === 'number') { this.credits = raw[key]; break; }
    }
  }

  toString() {
    return this.credits !== null ? `≈ ${this.credits} créditos` : 'costo no reportado';
  }
}
