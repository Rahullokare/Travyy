import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';

// Supabase records what it applied by the number a file starts with. Two files with the same one
// pass every other test here, then `supabase db push` stops at the second.
test('every migration has a version of its own', () => {
  const files = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql'));
  const versions = files.map((f) => f.split('_')[0]);
  const repeated = files.filter(
    (_, i) => versions.indexOf(versions[i]) !== versions.lastIndexOf(versions[i]),
  );
  assert.deepEqual(repeated, []);
});
