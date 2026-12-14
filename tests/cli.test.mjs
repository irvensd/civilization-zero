import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const invoke = async (...args) => {
  const { stdout } = await exec(process.execPath, ['apps/cli/main.mjs', ...args], { maxBuffer: 4 * 1024 * 1024 });
  return stdout.trim().split('\n').map(line => JSON.parse(line));
};

test('CLI saves, verifies from seed, and continues in separate processes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cz0-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'world.cz0.json');
  const prefix = await invoke('run', '--seed', '17', '--ticks', '19', '--save', path, '--events');
  assert(prefix.length > 1);
  assert(prefix.slice(0, -1).every((event, i) => event.type === 'event' && event.seq === i + 1));
  const [replay] = await invoke('replay', '--load', path);
  assert.equal(replay.verified, true);
  assert.equal(replay.digest, prefix.at(-1).digest);
  const [continued] = await invoke('run', '--load', path, '--ticks', '31');
  const [uninterrupted] = await invoke('run', '--seed', '17', '--ticks', '50');
  assert.equal(continued.digest, uninterrupted.digest);
  await writeFile(path, '{"magic":"bad"}');
  await assert.rejects(() => invoke('run', '--load', path), /Not a Civilization Zero checkpoint/);
});
