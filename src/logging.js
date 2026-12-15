/** Registro: saber qué pasa, con errores accionables. */

/** Cada nivel incluye los anteriores. */
export const LogLevel = Object.freeze({
  SILENT: 0, ERROR: 1, WARNING: 2, INFO: 3, DEBUG: 4, TRACE: 5,
});

const SYMBOLS = { success: '✓', failure: '✗', warning: '!', neutral: '·' };

/** Imprime en consola, alineado y legible. */
export class ConsoleLogger {
  constructor({ level = LogLevel.INFO, prefix = 'HarmoniQ', showsTimestamp = true, sink = console.log } = {}) {
    Object.assign(this, { level, prefix, showsTimestamp, sink });
  }

  log(event) {
    if (this.level === LogLevel.SILENT || event.level > this.level) return;
    let head = this.prefix;
    if (this.showsTimestamp) head += ` ${new Date().toISOString().slice(11, 23)}`;
    this.sink(`${head} ${SYMBOLS[event.outcome]} ${event.category.padEnd(11)} ${event.message}`);
    if (!event.details?.length) return;
    const width = Math.max(...event.details.map(([key]) => key.length));
    for (const [key, value] of event.details) this.sink(`    ${key.padEnd(width)}  ${value}`);
  }
}

export class SilentLogger {
  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  log(event) {}
}

/** Guarda los sucesos para revisarlos o adjuntarlos a un reporte. */
export class MemoryLogger {
  constructor({ level = LogLevel.TRACE } = {}) {
    this.level = level;
    this.events = [];
  }

  log(event) {
    if (this.level === LogLevel.SILENT || event.level > this.level) return;
    this.events.push(event);
  }

  clear() { this.events = []; }
}

const emit = (logger, level, outcome, category, message, details) =>
  logger.log({ level, outcome, category, message, details: details ?? [], timestamp: new Date() });

export const success = (logger, category, message, details, level = LogLevel.INFO) =>
  emit(logger, level, 'success', category, message, details);
export const failure = (logger, category, message, details) =>
  emit(logger, LogLevel.ERROR, 'failure', category, message, details);
export const warn = (logger, category, message, details) =>
  emit(logger, LogLevel.WARNING, 'warning', category, message, details);
export const note = (logger, category, message, details, level = LogLevel.DEBUG) =>
  emit(logger, level, 'neutral', category, message, details);

export function formatBytes(count) {
  if (count < 1024) return `${count} B`;
  const kilobytes = count / 1024;
  return kilobytes < 1024 ? `${kilobytes.toFixed(1)} KB` : `${(kilobytes / 1024).toFixed(1)} MB`;
}

export function formatDuration(seconds) {
  return seconds < 1 ? `${Math.round(seconds * 1000)} ms` : `${seconds.toFixed(2)} s`;
}
