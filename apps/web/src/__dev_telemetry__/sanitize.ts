const SENSITIVE_KEY_RE =
  /^(password|passwordHash|accessToken|refreshToken|token|secret|apiKey|authorization|cookie|encryptedValue|privateKey|clientSecret)$/i;

const MAX_STR = 1600;
const MAX_ARR = 25;
const MAX_KEYS = 36;
const MAX_DEPTH = 4;

export function sanitizeClientValue(
  input: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'boolean' || typeof input === 'number') return input;

  if (typeof input === 'string') {
    if (input.startsWith('data:image/') && input.length > 140) {
      return `[data-image-uri length=${input.length}]`;
    }
    if (/^Bearer\s+[A-Za-z0-9._-]+$/i.test(input)) {
      return 'Bearer [REDACTED]';
    }
    if (input.length > MAX_STR) {
      return `${input.slice(0, MAX_STR)}... [trimmed ${input.length - MAX_STR} chars]`;
    }
    return input;
  }

  if (typeof input === 'function') {
    return '[Function]';
  }

  if (input instanceof Error) {
    return {
      name: input.name,
      message: input.message,
      stack: input.stack ? sanitizeClientValue(input.stack, depth + 1, seen) : undefined,
    };
  }

  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return `<Blob size=${input.size} type=${input.type || 'unknown'}>`;
  }

  if (typeof FormData !== 'undefined' && input instanceof FormData) {
    const summary: Record<string, unknown> = {};
    input.forEach((v, k) => {
      summary[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : sanitizeClientValue(v, depth + 1, seen);
    });
    return { _formData: summary };
  }

  if (depth >= MAX_DEPTH || typeof input !== 'object') {
    return typeof input === 'object' ? (Array.isArray(input) ? `[Array(${input.length})]` : '[Object]') : String(input);
  }

  if (seen.has(input)) return '[Circular]';
  seen.add(input);

  if (Array.isArray(input)) {
    const res = input.slice(0, MAX_ARR).map((v) => sanitizeClientValue(v, depth + 1, seen));
    if (input.length > MAX_ARR) res.push(`... (+${input.length - MAX_ARR} more)`);
    return res;
  }

  const out: Record<string, unknown> = {};
  const entries = Object.entries(input as Record<string, unknown>);
  let idx = 0;
  for (const [key, val] of entries) {
    if (idx >= MAX_KEYS) {
      out['__truncatedKeys'] = `+${entries.length - MAX_KEYS} more keys`;
      break;
    }
    out[key] = SENSITIVE_KEY_RE.test(key) ? '[REDACTED]' : sanitizeClientValue(val, depth + 1, seen);
    idx++;
  }
  return out;
}
