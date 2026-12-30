const REDACTED = new Set([
  'password',
  'passwordHash',
  'currentPassword',
  'passwordConfirmation',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'cookie',
  'secret',
  'signature',
  'email',
  'whatsappNumber',
]);

function sanitize(value, depth = 0) {
  if (depth > 3 || value == null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item, depth + 1));
  if (typeof value !== 'object') {
    if (typeof value === 'string' && value.length > 240) return `${value.slice(0, 240)}…`;
    return value;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACTED.has(k) ? '[REDACTED]' : sanitize(v, depth + 1);
  }
  return out;
}

export function logEvent(level, event, fields = {}) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitize(fields),
  };
  const line = JSON.stringify(entry);
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}
