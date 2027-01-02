const MAX_TIMER_MS = 2_147_483_647

function positiveInteger(name, raw, fallback, max = Number.MAX_SAFE_INTEGER) {
  const text = (raw ?? '').trim() || fallback
  if (!/^[1-9]\d*$/u.test(text)) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`)
  }
  const value = Number(text)
  if (value > max) throw new Error(`${name} must be at most ${max}, got "${raw}"`)
  return value
}

export function parseOptions(env) {
  return {
    timeoutSeconds: positiveInteger(
      'install-attempt-timeout-seconds',
      env.INSTALL_ATTEMPT_TIMEOUT_SECONDS,
      '15',
      Math.floor(MAX_TIMER_MS / 1000),
    ),
    typicalSeconds: positiveInteger('typical-install-seconds', env.TYPICAL_INSTALL_SECONDS, '20'),
    attempts: positiveInteger('install-attempts', env.INSTALL_ATTEMPTS, '3'),
    ignoreScripts: env.INSTALL_IGNORE_SCRIPTS === 'true',
    graceMs: positiveInteger('kill grace ms', env.INSTALL_KILL_GRACE_MS, '1000', MAX_TIMER_MS),
    backoffMs: positiveInteger(
      'retry backoff ms',
      env.INSTALL_RETRY_BACKOFF_MS,
      '1000',
      MAX_TIMER_MS,
    ),
  }
}
