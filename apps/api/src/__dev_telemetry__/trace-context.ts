import { AsyncLocalStorage } from 'async_hooks';

const traceAsyncStorage = new AsyncLocalStorage<string>();

export function runWithDevTrace<T>(traceId: string, fn: () => T): T {
  return traceAsyncStorage.run(traceId, fn);
}

export function getActiveDevTraceId(): string | undefined {
  return traceAsyncStorage.getStore();
}
