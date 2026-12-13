import { config } from './config.js';

const levels = { debug: 10, info: 20, warn: 30, error: 40 };
const min = levels[config.logLevel] ?? 20;

function out(level, scope, msg, extra) {
  if (levels[level] < min) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}`;
  if (extra !== undefined) console.log(line, extra);
  else console.log(line);
}

export function logger(scope) {
  return {
    debug: (m, e) => out('debug', scope, m, e),
    info: (m, e) => out('info', scope, m, e),
    warn: (m, e) => out('warn', scope, m, e),
    error: (m, e) => out('error', scope, m, e),
  };
}
