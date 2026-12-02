import { prioritizeServer, improveContentServer } from '../../src/ai/server';
for (const [n, fn] of Object.entries({ prioritizeServer, improveContentServer })) {
  const o = fn as unknown as Record<string, unknown>;
  console.log(n, 'typeof:', typeof fn, 'keys:', Object.keys(o).join(','));
  const d = o.__executeServer ?? o.execute ?? o.__callServer ?? o.fn;
  console.log('  execute-candidate:', typeof d);
}
