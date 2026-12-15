/** Conteos de medición y su análisis. */

export class Counts {
  /**
   * Las claves son las cadenas de bits que devuelve el motor; el índice 0 es
   * el carácter de más a la izquierda.
   */
  constructor(values = {}) {
    this.values = { ...values };
    Object.freeze(this.values);
  }

  get total() { return Object.values(this.values).reduce((a, b) => a + b, 0); }
  get outcomes() { return Object.keys(this.values); }
  get isEmpty() { return this.outcomes.length === 0; }
  get width() { return this.outcomes.reduce((max, k) => Math.max(max, k.length), 0); }

  get(outcome) { return this.values[outcome] ?? 0; }

  get probabilities() {
    const total = this.total;
    if (!total) return {};
    return Object.fromEntries(Object.entries(this.values).map(([k, v]) => [k, v / total]));
  }

  probability(outcome) {
    const total = this.total;
    return total ? this.get(outcome) / total : 0;
  }

  get mostLikely() {
    if (this.isEmpty) return null;
    return this.outcomes.sort().reduce((best, k) =>
      (best === null || this.values[k] > this.values[best] ? k : best), null);
  }

  /** Resultados ordenados de mayor a menor frecuencia. */
  get ranked() {
    const total = Math.max(this.total, 1);
    return Object.entries(this.values)
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .map(([outcome, count]) => ({ outcome, count, probability: count / total }));
  }

  bit(index, outcome) {
    if (index < 0 || index >= outcome.length) return null;
    const char = outcome[index];
    return char === '1' ? 1 : (char === '0' ? 0 : null);
  }

  /** Conteos reducidos a un subconjunto de posiciones de bit. */
  marginal(keeping) {
    const reduced = {};
    for (const [outcome, count] of Object.entries(this.values)) {
      if (keeping.some((i) => i < 0 || i >= outcome.length)) continue;
      const key = keeping.map((i) => outcome[i]).join('');
      reduced[key] = (reduced[key] ?? 0) + count;
    }
    return new Counts(reduced);
  }

  /** Valor esperado de Z: +1 para |0>, -1 para |1>. */
  expectationZ(index) {
    const total = this.total;
    if (!total) return 0;
    let sum = 0;
    for (const [outcome, count] of Object.entries(this.values)) {
      const value = this.bit(index, outcome);
      if (value === null) continue;
      sum += count * (value === 0 ? 1 : -1);
    }
    return sum / total;
  }

  /** +1 si el número de unos es par, -1 si es impar. */
  get parity() {
    const total = this.total;
    if (!total) return 0;
    let sum = 0;
    for (const [outcome, count] of Object.entries(this.values)) {
      const ones = [...outcome].filter((c) => c === '1').length;
      sum += count * (ones % 2 === 0 ? 1 : -1);
    }
    return sum / total;
  }

  /** Entropía de Shannon, en bits. */
  get entropy() {
    return Object.values(this.probabilities)
      .reduce((acc, p) => (p > 0 ? acc - p * Math.log2(p) : acc), 0);
  }

  histogram(width = 32) {
    if (this.isEmpty) return '(sin resultados)';
    const rows = this.ranked;
    const labelWidth = rows.reduce((max, r) => Math.max(max, r.outcome.length), 0);
    const peak = rows[0].probability || 1;
    return rows.map(({ outcome, count, probability }) => {
      const filled = Math.floor((probability / peak) * width);
      const bar = '█'.repeat(Math.max(filled, count ? 1 : 0));
      const percent = (probability * 100).toFixed(1).padStart(5);
      return `${outcome.padEnd(labelWidth)} │${bar} ${percent}% (${count})`;
    }).join('\n');
  }

  toString() { return this.histogram(); }
}
