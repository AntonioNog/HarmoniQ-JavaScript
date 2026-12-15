/** Autodiagnóstico: revisa la librería contra un backend real. */
import { QuantumCircuit } from './circuit.js';
import { InvalidRequest, MissingCredential } from './errors.js';
import { failure, success } from './logging.js';
import { LocalSimulator, label } from './simulator.js';

export class Check {
  constructor({ name, passed, detail, duration = 0, critical = false, skipped = false }) {
    Object.assign(this, { name, passed, detail, duration, critical, skipped });
  }

  get symbol() { return this.skipped ? '–' : (this.passed ? '✓' : '✗'); }
}

export class Diagnostics {
  constructor({ backend, credential, checks = [], version = '1.0.0' }) {
    Object.assign(this, { backend, credential, checks, version });
  }

  get allPassed() { return this.checks.every((c) => c.passed || c.skipped); }
  get failures() { return this.checks.filter((c) => !c.passed && !c.skipped); }
  get criticalFailures() { return this.failures.filter((c) => c.critical); }

  get report() {
    const lines = [
      `┌─ Diagnóstico de HarmoniQ ${this.version}`,
      `│  backend      ${this.backend}`,
      `│  credencial   ${this.credential}`,
      '├─',
    ];
    const width = Math.max(0, ...this.checks.map((c) => c.name.length));
    for (const check of this.checks) {
      const time = check.skipped ? '' : `  (${Math.round(check.duration * 1000)} ms)`;
      lines.push(`│  ${check.symbol} ${check.name.padEnd(width)}  ${check.detail}${time}`);
    }
    lines.push('├─');
    if (this.allPassed) {
      lines.push('│  Todo en orden: la librería habla bien con el backend');
    } else {
      lines.push(`│  ${this.failures.length} revisión(es) fallaron, ${this.criticalFailures.length} crítica(s)`);
      for (const check of this.failures) lines.push(`│  → ${check.name}: ${check.detail}`);
    }
    lines.push('└─');
    return lines.join('\n');
  }
}

/** Estado base más probable según el simulador local, sin muestrear. */
export function expectedOutcome(circuit) {
  try {
    const probabilities = new LocalSimulator().statevector(circuit).probabilities;
    let best = 0;
    for (let i = 1; i < probabilities.length; i += 1) {
      if (probabilities[i] > probabilities[best]) best = i;
    }
    return label(best, circuit.qubitCount);
  } catch {
    return null;
  }
}

/**
 * Revisa de punta a punta que la librería funcione contra el backend.
 *
 * La revisión de orden de bits es la que más importa: un desacuerdo ahí
 * invierte en silencio todos los resultados asimétricos.
 */
export async function diagnose(client, { service = null, runLiveCircuit = true } = {}) {
  const checks = [];

  const measure = async (name, critical, work) => {
    const started = Date.now();
    try {
      const detail = await work();
      checks.push(new Check({
        name, passed: true, detail, duration: (Date.now() - started) / 1000, critical,
      }));
    } catch (error) {
      checks.push(new Check({
        name, passed: false, detail: error.message,
        duration: (Date.now() - started) / 1000, critical,
      }));
    }
  };
  const skip = (name, detail) =>
    checks.push(new Check({ name, passed: true, detail, skipped: true }));

  const isApiKey = client.credential.kind === 'apiKey';

  await measure('Configuración', true, async () => {
    if (client.credential.kind === 'none') throw new MissingCredential();
    return `${client.backend.name} · ${client.backend.baseURL}`;
  });

  await measure('Credencial', true, async () => {
    await client.validateCredential();
    return isApiKey ? 'API key aceptada' : 'sesión iniciada';
  });

  if (isApiKey) {
    await measure('Estimación de costo', false, async () => {
      const quote = await client.estimate(QuantumCircuit.bell(), { shots: 128, service });
      return quote.credits !== null
        ? `≈ ${quote.credits} créditos por 128 disparos`
        : 'el servidor respondió sin un campo de créditos reconocible';
    });
    skip('Saldo', 'el endpoint de saldo requiere sesión');
  } else {
    skip('Estimación de costo', 'solo disponible con API key');
    await measure('Saldo', false, async () =>
      `${(await client.creditsBalance()).balance} créditos`);
  }

  if (runLiveCircuit) {
    const probe = new QuantumCircuit(2, { name: 'diagnóstico' }).x(0).measureAll();
    let observed = null;

    await measure('Ejecución real', true, async () => {
      const result = await client.run(probe, { shots: 8, service });
      const dominant = result.counts.mostLikely;
      if (!dominant) throw new InvalidRequest('el servidor no devolvió conteos');
      observed = dominant;
      return `${result.counts.total} disparos · resultado ${dominant}`;
    });

    if (observed) {
      const local = expectedOutcome(probe) ?? '10';
      const matches = observed === local;
      checks.push(new Check({
        name: 'Orden de bits',
        passed: matches,
        detail: matches
          ? `coincide con el simulador local (cúbit 0 a la izquierda: ${local})`
          : `DESACUERDO: local da ${local} y el servidor da ${observed}; los resultados asimétricos salen invertidos`,
        critical: true,
      }));
    } else {
      skip('Orden de bits', 'no se pudo ejecutar el circuito de prueba');
    }
  } else {
    skip('Ejecución real', 'desactivada por el llamador');
    skip('Orden de bits', 'requiere ejecutar un circuito');
  }

  const diagnostics = new Diagnostics({
    backend: String(client.backend), credential: client.credential.redacted, checks,
  });
  if (diagnostics.allPassed) {
    success(client.logger, 'diagnóstico', 'todas las revisiones pasaron',
      [['backend', client.backend.name]]);
  } else {
    failure(client.logger, 'diagnóstico',
      `${diagnostics.failures.length} revisión(es) fallaron`,
      diagnostics.failures.map((c) => [c.name, c.detail]));
  }
  return diagnostics;
}
