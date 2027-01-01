import { AsyncLocalStorage } from 'async_hooks';

/**
 * One check-in at a time per member: « is a visit open? » then « open it » are two
 * queries, so two tabs or a double tap could both pass the first one.
 * shortcut: in memory, enough for the single API process; use a Postgres advisory lock with several.
 */
const queue = new Map<string, Promise<unknown>>();
const held = new AsyncLocalStorage<ReadonlySet<string>>();

export async function withMemberLock<T>(memberId: string, job: () => Promise<T>): Promise<T> {
  const mine = held.getStore();
  // Called again from inside the same check-in
  if (mine?.has(memberId)) return job();
  const before = queue.get(memberId) ?? Promise.resolve();
  const run = before.then(() => held.run(new Set([...(mine ?? []), memberId]), job));
  const tail = run.catch(() => undefined);
  queue.set(memberId, tail);
  try {
    return await run;
  } finally {
    if (queue.get(memberId) === tail) queue.delete(memberId);
  }
}
