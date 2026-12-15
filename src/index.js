/**
 * HarmoniQ: programación cuántica en JavaScript.
 *
 *   import * as hq from 'harmoniq';
 *
 *   const q = await hq.connect({ apiKey: 'qk_live_…' });
 *   const run = await q.run(hq.QuantumCircuit.bell(), { shots: 1024 });
 *   console.log(String(run.counts));
 *
 * HarmoniQ es independiente del proveedor: el lenguaje de circuitos no
 * necesita red ni credenciales. Para ejecutar en remoto se elige un `Backend`;
 * el que viene listo es PlanQ.
 */
export const VERSION = '1.0.0';

export { QuantumCircuit } from './circuit.js';
export { Counts } from './counts.js';
export {
  Gate, GateKind, PlacedGate, QubitMeasurement, angleCount, isStructural, targetCount,
} from './gates.js';
export { NoiseModel, TrappedIonCalibration } from './noise.js';
export {
  DensityMatrix, LocalSimulator, Statevector, label, mulberry32,
} from './simulator.js';
export {
  HQC_VERSION, HqcDocument, HqcError, formatAngle, fromHqc, fromHqcJson,
  parseAngle, toHqc, toHqcJson,
} from './hqc.js';
export { toOpenQASM } from './qasm.js';
export { CreditQuote, RunOptions, RunResult, Service } from './results.js';
export {
  ConsoleLogger, LogLevel, MemoryLogger, SilentLogger,
} from './logging.js';
export {
  Backend, Credential, DEFAULT_BASE_URL, HarmoniQClient, PLANQ,
  circuitCreateBody, circuitFromStored, mapError, simulationBody,
} from './client.js';
export { Check, Diagnostics, diagnose, expectedOutcome } from './diagnostics.js';
export * from './errors.js';

import { Credential, HarmoniQClient, PLANQ } from './client.js';
import { diagnose } from './diagnostics.js';
import { InvalidAPIKey } from './errors.js';
import { ConsoleLogger, LogLevel, failure } from './logging.js';
import { LocalSimulator } from './simulator.js';

HarmoniQClient.prototype.diagnose = function diagnoseMethod(options) {
  return diagnose(this, options);
};

/**
 * Conecta con una API key y la valida contra el backend.
 * La validación no consume créditos.
 */
export async function connect({
  apiKey, backend = PLANQ, logLevel = LogLevel.INFO, validate = true,
} = {}) {
  const key = (apiKey ?? '').trim();
  const logger = new ConsoleLogger({ level: logLevel });
  if (!key) {
    failure(logger, 'credencial', 'la API key viene vacía',
      [['sugerencia', 'pega la clave completa, empieza con qk_live_ o qk_test_']]);
    throw new InvalidAPIKey();
  }
  const client = new HarmoniQClient({ credential: Credential.apiKey(key), backend, logger });
  if (validate) await client.validateCredential();
  return client;
}

/** Inicia sesión y devuelve el cliente listo. */
export async function signIn({
  email, password, backend = PLANQ, logLevel = LogLevel.INFO,
} = {}) {
  const logger = new ConsoleLogger({ level: logLevel });
  const anonymous = new HarmoniQClient({ backend, logger });
  const token = await anonymous.request('POST', '/auth/login',
    { form: { username: email, password } });
  return new HarmoniQClient({
    credential: Credential.bearer(token.access_token), backend, logger,
  });
}

/** Cliente con una credencial ya construida. */
export function client({ credential, backend = PLANQ, logLevel = LogLevel.INFO } = {}) {
  return new HarmoniQClient({
    credential, backend, logger: new ConsoleLogger({ level: logLevel }),
  });
}

/** Simulador en el dispositivo: sin red, sin credenciales y sin costo. */
export function local({ seed = null } = {}) {
  return new LocalSimulator({ seed });
}
