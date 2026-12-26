const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

function prune(current, previous, runs) {
  return spawnSync('bash', [join(__dirname, '../prune-gfs.sh'), current, previous], {
    input: runs.join('\n') + '\n', encoding: 'utf8',
  });
}

test('retains active run and previous published run despite failed uploads', () => {
  const result = prune('20261226_06z', '20261225_18z', [
    '20261226_12z/', '20261226_06z/', '20261226_00z/', '20261225_18z/', '20261225_12z/',
    'media/', '20261225_00z/other/', '20261225_09z/', '../', '',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), ['20261226_00z', '20261225_12z']);
});

test('invalid previous manifest cannot cause a deletion', () => {
  const result = prune('20261226_06z', '', ['20261225_18z/']);
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
});
