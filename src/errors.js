/** Errores de la librería: cada uno dice qué pasó y qué hacer. */

export class HarmoniQError extends Error {
  constructor(message) {
    super(message);
    this.name = new.target.name;
    this.retryable = false;
    this.statusCode = null;
  }
}

// --- Circuito, sin red -------------------------------------------------------

export class CircuitError extends HarmoniQError {}

export class EmptyCircuit extends CircuitError {
  constructor() { super('El circuito no tiene cúbits'); }
}

export class WrongTargetCount extends CircuitError {
  constructor(kind, expected, got) {
    super(`La compuerta ${kind} espera ${expected} objetivo(s) y recibió ${got}`);
  }
}

export class WrongAngleCount extends CircuitError {
  constructor(kind, expected, got) {
    super(`La compuerta ${kind} espera ${expected} ángulo(s) y recibió ${got}`);
  }
}

export class RepeatedQubit extends CircuitError {
  constructor(kind) {
    super(`La compuerta ${kind} repite un cúbit entre objetivos y controles`);
  }
}

export class UnsupportedInQASM extends CircuitError {
  constructor(kind) {
    super(`La compuerta ${kind} no tiene equivalente en OpenQASM 2.0; `
      + 'usa HQC, el formato nativo, que no pierde nada');
  }
}

export class UnsupportedInSimulator extends CircuitError {
  constructor(kind) {
    super(`El simulador local todavía no implementa la compuerta ${kind}`);
  }
}

export class TooManyQubits extends CircuitError {
  constructor(count, max) {
    super(`El simulador local admite hasta ${max} cúbits y el circuito tiene ${count}`);
    this.count = count;
    this.max = max;
  }
}

export class MissingCircuitData extends CircuitError {
  constructor() {
    super('La respuesta no trae las compuertas del circuito; revisa que el endpoint las devuelva');
  }
}

// --- Red y credenciales ------------------------------------------------------

export class MissingCredential extends HarmoniQError {
  constructor() {
    super('Falta credencial: usa connect({ apiKey }) o signIn({ email, password })');
  }
}

export class InvalidAPIKey extends HarmoniQError {
  constructor() {
    super('La API key fue rechazada. Revisa que esté activa y bien copiada');
    this.statusCode = 401;
  }
}

export class Forbidden extends HarmoniQError {
  constructor(detail) {
    super(detail || 'La credencial no tiene permiso para esta operación');
    this.statusCode = 403;
  }
}

export class InsufficientCredits extends HarmoniQError {
  constructor(detail) {
    super(detail || 'Saldo insuficiente para ejecutar la simulación');
    this.statusCode = 400;
  }
}

export class NotFound extends HarmoniQError {
  constructor(detail) {
    super(detail || 'El recurso no existe');
    this.statusCode = 404;
  }
}

export class InvalidRequest extends HarmoniQError {
  constructor(detail) {
    super(detail || 'El servidor rechazó la petición');
    this.statusCode = 400;
  }
}

export class RateLimited extends HarmoniQError {
  constructor(retryAfter) {
    super(retryAfter
      ? `Límite de peticiones alcanzado. Reintenta en ${Math.round(retryAfter)} s`
      : 'Límite de peticiones alcanzado');
    this.statusCode = 429;
    this.retryable = true;
    this.retryAfter = retryAfter ?? null;
  }
}

export class ServerError extends HarmoniQError {
  constructor(status, detail) {
    super(detail ? `Error del servidor (${status}): ${detail}` : `Error del servidor (${status})`);
    this.statusCode = status;
    this.retryable = true;
  }
}

export class UnexpectedStatus extends HarmoniQError {
  constructor(status, detail) {
    super(detail ? `HTTP ${status}: ${detail}` : `HTTP ${status}`);
    this.statusCode = status;
  }
}

export class TransportError extends HarmoniQError {
  constructor(underlying) {
    super(`Error de red: ${underlying?.message ?? underlying}`);
    this.retryable = true;
    this.underlying = underlying;
  }
}

export class DecodingError extends HarmoniQError {
  constructor(detail) { super(`No se pudo leer la respuesta: ${detail}`); }
}

/** Qué hacer ante este error, en una línea. */
export function hintFor(error) {
  if (error instanceof InvalidAPIKey) return 'revisa que la key esté activa y completa (empieza con qk_live_ o qk_test_)';
  if (error instanceof InsufficientCredits) return 'recarga créditos o reduce los disparos y los cúbits';
  if (error instanceof Forbidden) return 'la credencial no cubre esta operación; revisa el espacio de trabajo';
  if (error instanceof NotFound) return 'revisa el identificador y la URL base';
  if (error instanceof InvalidRequest) return 'el servidor rechazó el cuerpo; revisa cúbits, disparos y servicio';
  if (error instanceof RateLimited) return 'espera y reintenta; sube maxRetries si es frecuente';
  if (error instanceof ServerError) return 'fallo del servidor, reintentable';
  if (error instanceof TransportError) return 'revisa la conexión y la URL base';
  if (error instanceof DecodingError) return 'la respuesta cambió de forma; avisa al equipo de backend';
  if (error instanceof MissingCredential) return 'usa connect({ apiKey }) o signIn({ email, password })';
  if (error instanceof CircuitError) return 'corrige el circuito antes de enviarlo';
  return 'revisa el detalle del error';
}
