import {test} from 'vitest';

test('dated rows to shared kernel: provenance, point-in-time, scope and all1000recipes', async () => {
  await import('../lib/engine/tests/recipe-runner.mjs');
});
