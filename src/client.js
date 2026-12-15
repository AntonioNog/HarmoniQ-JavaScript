/** Cliente de la API: credenciales, reintentos y errores accionables. */
import { QuantumCircuit } from './circuit.js';
import { Counts } from './counts.js';
import * as err from './errors.js';
import { Gate, GateKind, PlacedGate, QubitMeasurement, angleCount } from './gates.js';
import {
  ConsoleLogger, LogLevel, failure, formatBytes, formatDuration, note, success, warn,
} from './logging.js';
import { CreditQuote, RunOptions, RunResult } from './results.js';

export const DEFAULT_BASE_URL = 'https://api-planq.dev.com.pro';

/** Servicio remoto donde se ejecutan los circuitos. */
export class Backend {
  constructor(name, baseURL) {
    this.name = name;
    this.baseURL = baseURL;
    Object.freeze(this);
  }

  toString() { return `${this.name} (${this.baseURL})`; }
}

export const PLANQ = new Backend('PlanQ', DEFAULT_BASE_URL);

/** API key o token de sesión. */
export class Credential {
  constructor(kind = 'none', value = '') {
    this.kind = kind;
    this.value = value;
    Object.freeze(this);
  }

  static none() { return new Credential(); }
  static apiKey(value) { return new Credential('apiKey', value); }
  static bearer(value) { return new Credential('bearer', value); }

  get redacted() {
    if (this.kind === 'none') return 'none';
    if (this.kind === 'apiKey') return `apiKey(${this.value.slice(0, 11)}…)`;
    return 'bearer(…)';
  }

  get description() {
    return { none: 'ninguna', apiKey: 'API key', bearer: 'sesión' }[this.kind];
  }
}

function wireGate(gate) {
  const payload = { name: gate.kind, targets: [...gate.targets] };
  if (gate.controls.length) payload.controls = [...gate.controls];
  if (gate.angles.length) {
    [payload.angle] = gate.angles;
    if (gate.angles.length > 1) payload.params = [...gate.angles];
  }
  return payload;
}

/** Cuerpo de /backends/simulate y /api-keys/backends (camelCase). */
export function simulationBody(circuit, options) {
  const body = {
    gates: circuit.placedGates.map((p) => wireGate(p.gate)),
    numQubits: circuit.qubitCount,
    shots: options.shots,
    basis: options.basis,
    simulationMethod: options.method,
    priority: options.priority,
  };
  if (circuit.measurements.length) {
    body.measurements = circuit.measurements.map((m) => ({
      qubits: [...m.qubits], classicalBits: [...m.classicalBits],
    }));
  }
  const optional = {
    seed: options.seed,
    temperature: options.temperature,
    magneticFieldStability: options.magneticFieldStability,
    laserIntensityNoise: options.laserIntensityNoise,
    servicio: options.service,
    workspaceId: options.workspaceId,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== null && value !== undefined) body[key] = value;
  }
  return body;
}

/** Formato de persistencia del compositor (snake_case). */
export function circuitCreateBody(circuit, name, { description = null, isPrivate = true } = {}) {
  const gates = circuit.placedGates.map((placed) => {
    const entry = {
      type: placed.gate.kind,
      column: placed.column,
      row: placed.row,
      qubits: { targets: [...placed.gate.targets] },
    };
    if (placed.gate.controls.length) entry.qubits.controls = [...placed.gate.controls];
    if (placed.gate.angles.length) {
      const [theta, phi = null, lam = null] = placed.gate.angles;
      entry.parameters = { theta, phi, lam };
    }
    return entry;
  });
  // Las mediciones también se persisten, o el compositor las perdería.
  const column = circuit.depth;
  for (const m of circuit.measurements) {
    for (const qubit of m.qubits) {
      gates.push({ type: 'measure', column, row: qubit, qubits: { targets: [qubit] } });
    }
  }
  return {
    name,
    num_qubits: circuit.qubitCount,
    num_classical_bits: circuit.clbitCount,
    num_columns: Math.max(circuit.depth + (circuit.measurements.length ? 1 : 0), 1),
    gates,
    description,
    is_private: isPrivate,
  };
}

/** Reconstruye un circuito guardado, conservando su rejilla. */
export function circuitFromStored(payload) {
  const { gates } = payload ?? {};
  const qubits = payload?.num_qubits;
  if (!gates || !qubits) throw new err.MissingCircuitData();

  const placed = [];
  const measured = [];
  for (const entry of gates) {
    const kind = entry.type;
    const targets = entry.qubits?.targets ?? [];
    if (kind === GateKind.MEASURE) { measured.push(...targets); continue; }
    const parameters = entry.parameters ?? {};
    let angles = [];
    if (angleCount(kind) === 1) angles = [parameters.theta ?? 0];
    else if (angleCount(kind) === 3) {
      angles = [parameters.theta ?? 0, parameters.phi ?? 0, parameters.lam ?? 0];
    }
    placed.push(new PlacedGate(
      new Gate(kind, targets, entry.qubits?.controls ?? [], angles),
      entry.column ?? 0, entry.row ?? 0,
    ));
  }

  const measurements = [];
  if (measured.length) {
    const ordered = [...measured].sort((a, b) => a - b);
    measurements.push(new QubitMeasurement(ordered, ordered));
  }
  return QuantumCircuit.restoring(qubits, payload.num_classical_bits ?? qubits,
    placed, measurements, payload.name ?? null);
}

const truncate = (text, limit = 600) =>
  (text.length <= limit ? text : `${text.slice(0, limit)}… (${text.length} caracteres)`);

function detailFrom(text) {
  try {
    const payload = JSON.parse(text);
    const { detail } = payload ?? {};
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) return detail.map((d) => d?.msg ?? JSON.stringify(d)).join('; ');
    return text || null;
  } catch {
    return text || null;
  }
}

export function mapError(status, text, headers) {
  const detail = detailFrom(text);
  if (status === 400) {
    return detail && detail.toLowerCase().includes('insufficient')
      ? new err.InsufficientCredits(detail)
      : new err.InvalidRequest(detail);
  }
  if (status === 401) return new err.InvalidAPIKey();
  if (status === 403) return new err.Forbidden(detail);
  if (status === 404) return new err.NotFound(detail);
  if (status === 422) return new err.InvalidRequest(detail);
  if (status === 429) {
    const retryAfter = headers?.get?.('Retry-After');
    return new err.RateLimited(retryAfter ? Number(retryAfter) : null);
  }
  if (status >= 500 && status < 600) return new err.ServerError(status, detail);
  return new err.UnexpectedStatus(status, detail);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class HarmoniQClient {
  constructor({
    credential = Credential.none(), backend = PLANQ, logger = new ConsoleLogger(),
    maxRetries = 2, retryBaseDelay = 0.5, timeout = 120000,
  } = {}) {
    Object.assign(this, { credential, backend, logger, maxRetries, retryBaseDelay, timeout });
  }

  // --- HTTP ---------------------------------------------------------------

  async request(method, path, { body = null, form = null, query = null } = {}) {
    let url = this.backend.baseURL.replace(/\/$/, '') + path;
    if (query) url += `?${new URLSearchParams(query)}`;

    const headers = { Accept: 'application/json' };
    let payload;
    if (form) {
      payload = new URLSearchParams(form).toString();
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (body !== null) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    if (this.credential.kind === 'apiKey') headers['X-API-Key'] = this.credential.value;
    else if (this.credential.kind === 'bearer') headers.Authorization = `Bearer ${this.credential.value}`;

    const route = `${method} ${path}`;
    note(this.logger, 'red', `enviando ${route}`, [
      ['destino', this.backend.name],
      ['autenticación', this.credential.description],
      ['cuerpo', payload ? formatBytes(payload.length) : 'vacío'],
    ]);
    if (payload) note(this.logger, 'red', 'cuerpo enviado', [['json', truncate(payload)]], LogLevel.TRACE);

    for (let attempt = 0; ; attempt += 1) {
      const started = Date.now();
      try {
        const response = await fetch(url, {
          method, headers, body: payload, signal: AbortSignal.timeout(this.timeout),
        });
        const text = await response.text();
        const elapsed = (Date.now() - started) / 1000;

        if (response.ok) {
          success(this.logger, 'red', `${route} → ${response.status}`, [
            ['duración', formatDuration(elapsed)],
            ['respuesta', formatBytes(text.length)],
          ], LogLevel.DEBUG);
          if (text) note(this.logger, 'red', 'cuerpo recibido', [['json', truncate(text)]], LogLevel.TRACE);
          return text ? JSON.parse(text) : {};
        }

        const error = mapError(response.status, text, response.headers);
        if (error.retryable && attempt < this.maxRetries) {
          warn(this.logger, 'red',
            `${route} → ${response.status}, reintento ${attempt + 1} de ${this.maxRetries}`,
            [['motivo', error.message]]);
          await sleep(this.retryBaseDelay * 2 ** attempt * 1000);
          continue;
        }
        failure(this.logger, 'red', `${route} → ${response.status}`, [
          ['duración', formatDuration(elapsed)],
          ['causa', error.message],
          ['reintentable', error.retryable ? 'sí' : 'no'],
        ]);
        throw error;
      } catch (error) {
        if (error instanceof err.HarmoniQError) throw error;
        if (attempt < this.maxRetries) {
          warn(this.logger, 'red',
            `fallo de red en ${route}, reintento ${attempt + 1} de ${this.maxRetries}`,
            [['motivo', error.message]]);
          await sleep(this.retryBaseDelay * 2 ** attempt * 1000);
          continue;
        }
        failure(this.logger, 'red', `no se pudo conectar con ${route}`, [
          ['destino', this.backend.baseURL], ['causa', error.message],
        ]);
        throw new err.TransportError(error);
      }
    }
  }

  // --- Ejecutar -------------------------------------------------------------

  async run(circuit, { shots = 1024, service = null, options = null } = {}) {
    const resolved = options ?? new RunOptions({ shots, service });
    const prepared = this.#prepare(circuit, resolved);
    const path = this.#executionPath();
    const { single, multi } = prepared.gateCounts;

    note(this.logger, 'ejecución',
      `enviando circuito a ${resolved.service ?? 'el servicio por omisión'}`, [
        ['cúbits', String(prepared.qubitCount)],
        ['compuertas', `${prepared.placedGates.length} (${single} de 1 cúbit, ${multi} de varios)`],
        ['profundidad', String(prepared.depth)],
        ['disparos', String(resolved.shots)],
        ['base', resolved.basis],
        ['ruta', path],
      ], LogLevel.INFO);

    const started = Date.now();
    let payload;
    try {
      payload = await this.request('POST', path, { body: simulationBody(prepared, resolved) });
    } catch (error) {
      failure(this.logger, 'ejecución', 'no se pudo ejecutar el circuito',
        [['causa', error.message], ['sugerencia', err.hintFor(error)]]);
      throw error;
    }

    const result = new RunResult({
      counts: new Counts(payload.counts ?? {}),
      status: payload.status ?? 'unknown',
      jobId: payload.jobId != null ? String(payload.jobId) : null,
      measurementBasis: payload.measurementBasis ?? null,
      timestamp: payload.timestamp ?? null,
      systemInfo: payload.systemInfo ?? {},
      hardwareStats: payload.hardwareStats ?? {},
      elapsed: (Date.now() - started) / 1000,
    });

    const top = result.counts.ranked.slice(0, 3)
      .map(({ outcome, probability }) => `${outcome} ${Math.round(probability * 100)}%`).join(' · ');
    success(this.logger, 'ejecución', 'circuito ejecutado', [
      ['estado', result.status],
      ['duración', formatDuration(result.elapsed)],
      ['resultados', top || 'ninguno'],
      ['trabajo', result.jobId ?? 'sin id'],
    ]);
    if (!result.counts.total) {
      warn(this.logger, 'ejecución', 'el servidor no devolvió conteos',
        [['posible causa', 'el circuito no trae mediciones o el servicio las descartó']]);
    }
    return result;
  }

  /** Estima el costo sin ejecutar ni cobrar. Requiere API key. */
  async estimate(circuit, { shots = 1024, service = null } = {}) {
    const payload = await this.request('POST', '/api-keys/calculate-credits', {
      body: { servicio: service, shots, numQubits: circuit.qubitCount },
    });
    const quote = new CreditQuote(payload);
    success(this.logger, 'costo', 'estimación obtenida', [
      ['cúbits', String(circuit.qubitCount)],
      ['disparos', String(shots)],
      ['servicio', service ?? 'por omisión'],
      ['créditos', quote.credits !== null ? String(quote.credits) : 'no reportado por el servidor'],
    ]);
    return quote;
  }

  // --- Credencial -------------------------------------------------------------

  async validateCredential() {
    try {
      if (this.credential.kind === 'none') throw new err.MissingCredential();
      if (this.credential.kind === 'apiKey') {
        await this.request('POST', '/api-keys/calculate-credits',
          { body: { servicio: null, shots: 1, numQubits: 1 } });
        success(this.logger, 'credencial', 'API key válida', [
          ['backend', this.backend.name],
          ['clave', this.credential.redacted],
          ['costo de validar', 'ninguno'],
        ]);
      } else {
        const user = await this.accountMe();
        success(this.logger, 'credencial', 'sesión válida', [
          ['usuario', user.first_name ?? user.email ?? ''],
          ['correo', user.email ?? ''],
        ]);
      }
    } catch (error) {
      failure(this.logger, 'credencial', 'la credencial no sirve',
        [['causa', error.message], ['sugerencia', err.hintFor(error)]]);
      throw error;
    }
  }

  async isCredentialValid() {
    try { await this.validateCredential(); return true; } catch { return false; }
  }

  // --- Plataforma ---------------------------------------------------------------

  accountMe() { return this.request('GET', '/auth/me'); }
  creditsBalance() { return this.request('GET', '/payments/credit-balance'); }
  workspaceUsage(id) { return this.request('GET', `/workspaces/${id}/usage`); }
  apiKeysList() { return this.request('GET', '/api-keys'); }

  async workspacesList() {
    const payload = await this.request('GET', '/workspaces/');
    if (Array.isArray(payload)) return payload;
    for (const key of ['items', 'results', 'data', 'workspaces']) {
      if (Array.isArray(payload?.[key])) return payload[key];
    }
    return [];
  }

  apiKeysCreate(name, { description = null, workspaceId = null } = {}) {
    return this.request('POST', '/api-keys', {
      body: { name, description, workspace_id: workspaceId },
    });
  }

  circuitsSave(circuit, name, options = {}) {
    return this.request('POST', '/backends/circuits',
      { body: circuitCreateBody(circuit, name, options) });
  }

  circuitsGet(id) { return this.request('GET', `/backends/circuits/${id}`); }

  /** Cierra el viaje redondo: lo del compositor vuelve a JavaScript. */
  async circuitsLoad(id) { return circuitFromStored(await this.circuitsGet(id)); }

  jobsSubmit(circuitId, simulator, options = new RunOptions()) {
    return this.request('POST', '/backends/job', {
      body: {
        circuit_id: circuitId,
        simulator_name: simulator,
        shots: options.shots,
        priority: options.priority,
        basis: options.basis,
        simulation_method: options.method,
        seed: options.seed,
      },
    });
  }

  // --- Interno -----------------------------------------------------------------------

  #prepare(circuit, options) {
    try {
      circuit.validate();
    } catch (error) {
      failure(this.logger, 'circuito', 'el circuito no pasó la validación local',
        [['causa', error.message], ['nota', 'no se gastó ninguna llamada ni crédito']]);
      throw error;
    }
    if (options.autoMeasure && !circuit.hasMeasurements) {
      note(this.logger, 'circuito', 'el circuito no medía nada; se miden todos los cúbits',
        [['cúbits', String(circuit.qubitCount)]], LogLevel.INFO);
      const copy = circuit.clone();
      copy.measureAll();
      return copy;
    }
    return circuit;
  }

  #executionPath() {
    if (this.credential.kind === 'apiKey') return '/api-keys/backends';
    if (this.credential.kind === 'bearer') return '/backends/simulate';
    throw new err.MissingCredential();
  }
}
