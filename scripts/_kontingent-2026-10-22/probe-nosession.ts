import { runWithStartContext } from '@tanstack/start-storage-context';
import { resolveUserIdFromServerFn } from '../../src/lib/usage-guard';

const ctx = {
  contextAfterGlobalMiddlewares: {},
  request: new Request('http://localhost/_serverFn/probe', { method: 'POST' }),
} as never;

try {
  const uid = await runWithStartContext(ctx, () => resolveUserIdFromServerFn());
  console.log('uid =', JSON.stringify(uid));
} catch (e) {
  console.log('THROW:', (e as Error).name, (e as Error).message);
}
