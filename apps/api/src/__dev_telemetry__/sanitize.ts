const SENSITIVE_KEY_RE =
  /password|token|secret|apiKey|authorization|cookie|encryptedValue|privateKey/i;

const MAX_STRING_LEN = 1500;
const MAX_ARRAY_LEN = 25;
const MAX_OBJECT_KEYS = 40;
const MAX_DEPTH = 4;

export function sanitizeTelemetryValue(
  input: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'boolean' || typeof input === 'number') return input;

  if (typeof input === 'string') {
    if (input.startsWith('data:image/') && input.length > 160) {
      return `[data-image-uri length=${input.length}]`;
    }
    if (input.length > MAX_STRING_LEN) {
      return `${input.slice(0, MAX_STRING_LEN)}... [trimmed ${input.length - MAX_STRING_LEN} chars]`;
    }
    return input;
  }

  if (typeof input === 'bigint') {
    return input.toString();
  }

  if (typeof input === 'function') {
    return `[Function ${(input as { name?: string }).name || 'anonymous'}]`;
  }

  if (Buffer.isBuffer(input)) {
    return `<Buffer ${input.length} bytes>`;
  }

  if (input instanceof Error) {
    return {
      name: input.name,
      message: sanitizeTelemetryValue(input.message, depth + 1, seen),
      stack: input.stack ? sanitizeTelemetryValue(input.stack, depth + 1, seen) : undefined,
    };
  }

  if (depth >= MAX_DEPTH) {
    return Array.isArray(input) ? `[Array(${input.length})]` : '[Object]';
  }

  if (typeof input !== 'object') {
    return String(input);
  }

  if (seen.has(input)) {
    return '[Circular]';
  }
  seen.add(input);

  if (Array.isArray(input)) {
    const sliced = input.slice(0, MAX_ARRAY_LEN).map((v) => sanitizeTelemetryValue(v, depth + 1, seen));
    if (input.length > MAX_ARRAY_LEN) {
      sliced.push(`... (+${input.length - MAX_ARRAY_LEN} more items)`);
    }
    return sliced;
  }

  const out: Record<string, unknown> = {};
  const entries = Object.entries(input as Record<string, unknown>);
  let count = 0;
  for (const [k, v] of entries) {
    if (count >= MAX_OBJECT_KEYS) {
      out['__truncatedKeys'] = `+${entries.length - MAX_OBJECT_KEYS} more keys`;
      break;
    }
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = sanitizeTelemetryValue(v, depth + 1, seen);
    }
    count++;
  }
  return out;
}

export function sanitizeRequestPayloadSummary(body: unknown, maxChars = MAX_STRING_LEN): unknown {
  if (body === undefined || body === null) return body;
  const sanitized = sanitizeTelemetryValue(body);
  if (sanitized === null || typeof sanitized !== 'object') return sanitized;
  try {
    const serialized = JSON.stringify(sanitized);
    if (serialized.length <= maxChars) return sanitized;
    return {
      _truncated: true,
      _totalChars: serialized.length,
      preview: `${serialized.slice(0, maxChars)}...`,
    };
  } catch {
    return sanitized;
  }
}
