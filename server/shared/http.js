const CircuitBreaker = require('opossum');
const { setTimeout: sleep } = require('node:timers/promises');
const { AppError, DependencyError } = require('./errors');
const { getCorrelationId } = require('./logger');
const breakers = new Map();
const unsent = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

async function attempt(url, init, service, timeoutMs) {
  const signal = timeoutMs == null ? undefined : AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal });
    if (response.status >= 500) {
      await response.body?.cancel();
      throw new DependencyError(service, response.status === 504 ? 'timeout' : 'unavailable', true);
    }
    const raw = await response.text();
    if (!response.ok) {
      let error;
      try { error = JSON.parse(raw).error; } catch { /* Upstream returned plain text. */ }
      throw new AppError(response.status, error?.code || 'UPSTREAM_ERROR',
        error?.message || response.statusText, error?.details);
    }
    return raw ? JSON.parse(raw) : undefined;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new DependencyError(service, signal?.aborted ? 'timeout' : 'unavailable',
      !unsent.has(err.cause?.code), err);
  }
}

function breakerFor(group) {
  if (!breakers.has(group)) {
    breakers.set(group, new CircuitBreaker(attempt, {
      timeout: false,
      rollingCountTimeout: 10000,
      // Opossum compares using >, while our threshold is inclusive.
      errorThresholdPercentage: Number(process.env.CB_ERROR_PCT || 50) - 0.000001,
      volumeThreshold: Number(process.env.CB_VOLUME || 5),
      resetTimeout: Number(process.env.CB_RESET_MS || 10000),
      errorFilter: err => err instanceof AppError && !(err instanceof DependencyError)
    }));
  }
  return breakers.get(group);
}

async function call(baseUrl, path, options = {}) {
  const url = new URL(path, baseUrl);
  const { service = url.hostname, breaker = service, method = 'GET', body,
    correlationId = getCorrelationId(),
    timeoutMs = Number(process.env.HTTP_TIMEOUT_MS || 2000),
    retries = Number(process.env.HTTP_RETRIES ?? 1) } = options;
  const headers = new Headers(options.headers);
  if (correlationId) headers.set('x-correlation-id', correlationId);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const init = { method, headers, body: JSON.stringify(body), redirect: 'manual' };
  if (process.env.RESILIENCE === 'off') return attempt(url, init, service, null);
  if (!Number.isSafeInteger(retries) || retries < 0) throw new RangeError('HTTP_RETRIES must be a non-negative integer');

  const circuit = breakerFor(breaker);
  let sent = false;
  for (let n = 0; ; n++) {
    try {
      return await circuit.fire(url, init, service, timeoutMs);
    } catch (err) {
      if (err.code === 'EOPENBREAKER') throw new DependencyError(service, 'unavailable', sent, err);
      if (!(err instanceof DependencyError)) throw err;
      sent ||= err.sent;
      err.sent = sent;
      if (n >= retries || circuit.opened) throw err;
      await sleep(200 * 2 ** n + Math.random() * 50);
    }
  }
}
module.exports = { call };
