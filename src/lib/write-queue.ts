import "server-only";

// On globalThis: Next.js may load separate copies of a module for pages, API routes and start-up code, and they must
// all wait for each other. A queue kept in the module itself would let two copies read a file, change it and save it
// at the same time, so one of the two changes would be lost.
const holder = globalThis as unknown as { __mkcWriteQueues?: Map<string, Promise<unknown>> };
const queues = (holder.__mkcWriteQueues ??= new Map<string, Promise<unknown>>());

/**
 * One line of waiting saves for a data file (or a set of files saved together). Each read, change and save runs only
 * after the one before it has finished, whether that one worked or not. Use a different name per store. Never call
 * the same queue from inside itself: it would wait for itself.
 */
export function writeQueue(name: string): <T>(fn: () => Promise<T>) => Promise<T> {
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const next = (queues.get(name) ?? Promise.resolve()).then(fn, fn);
    queues.set(name, next.catch(() => undefined));
    return next;
  };
}
