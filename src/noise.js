/** Modelo de ruido del simulador local. */

const clamp = (value) => Math.max(0, Math.min(1, Number(value) || 0));

/**
 * Coeficientes que traducen parámetros físicos a probabilidades de error.
 * Son valores de calibración, no constantes de la naturaleza.
 */
export class TrappedIonCalibration {
  constructor({
    dephasingPerUnitInstability = 0.05,
    twoQubitErrorPerMilliKelvin = 0.002,
    singleQubitErrorPerUnitLaserNoise = 0.02,
    amplitudeDampingPerGate = 0,
    readoutError = 0,
  } = {}) {
    Object.assign(this, {
      dephasingPerUnitInstability,
      twoQubitErrorPerMilliKelvin,
      singleQubitErrorPerUnitLaserNoise,
      amplitudeDampingPerGate,
      readoutError,
    });
  }
}

/** Canales que se aplican por compuerta, a cada cúbit que toca. */
export class NoiseModel {
  constructor({
    depolarizingSingle = 0, depolarizingTwo = 0, dephasing = 0,
    amplitudeDamping = 0, readoutError = 0,
  } = {}) {
    this.depolarizingSingle = clamp(depolarizingSingle);
    this.depolarizingTwo = clamp(depolarizingTwo);
    this.dephasing = clamp(dephasing);
    this.amplitudeDamping = clamp(amplitudeDamping);
    this.readoutError = clamp(readoutError);
  }

  static ideal() { return new NoiseModel(); }

  get isIdeal() {
    return !(this.depolarizingSingle || this.depolarizingTwo || this.dephasing
      || this.amplitudeDamping || this.readoutError);
  }

  /** Si cambia el estado, hay que usar matriz de densidad. */
  get affectsEvolution() {
    return Boolean(this.depolarizingSingle || this.depolarizingTwo
      || this.dephasing || this.amplitudeDamping);
  }

  /**
   * Modelo derivado de los parámetros físicos de iones atrapados.
   * La traducción es la convención de HarmoniQ, calibrable; no reproduce
   * número por número el modelo de ningún backend remoto.
   */
  static trappedIon({
    temperature = 0, magneticFieldStability = 1,
    laserIntensityNoise = 0, calibration = new TrappedIonCalibration(),
  } = {}) {
    const instability = Math.max(0, 1 - magneticFieldStability);
    return new NoiseModel({
      depolarizingSingle: Math.max(0, laserIntensityNoise)
        * calibration.singleQubitErrorPerUnitLaserNoise,
      depolarizingTwo: Math.max(0, temperature) * calibration.twoQubitErrorPerMilliKelvin,
      dephasing: instability * calibration.dephasingPerUnitInstability,
      amplitudeDamping: calibration.amplitudeDampingPerGate,
      readoutError: calibration.readoutError,
    });
  }

  toString() {
    if (this.isIdeal) return 'NoiseModel.ideal';
    const parts = [];
    const add = (label, value) => { if (value) parts.push(`${label} ${value.toFixed(4)}`); };
    add('despolarizante 1q', this.depolarizingSingle);
    add('despolarizante 2q', this.depolarizingTwo);
    add('desfase', this.dephasing);
    add('amortiguamiento', this.amplitudeDamping);
    add('lectura', this.readoutError);
    return parts.join(' · ');
  }
}
