import { open, rename, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Simulation } from '../../packages/sim-core/simulation.ts';
import { resolveConfig } from '../../packages/sim-core/config.ts';
import { MAX_TICK, MAX_LIVING, MAX_PERSON_ID, MASSIVE, PLANET_VERSIONS, VERSIONS } from '../../packages/sim-core/model.ts';
import { decodeSave, encodeSave, MAX_SAVE_BYTES, stateDigest } from '../../packages/sim-format/checkpoint.ts';

const usage = `Civilization Zero — headless survival kernel

  npm run sim -- run [--seed 42] [--ticks 720] [--save PATH]
  npm run sim -- run --load PATH [--ticks 720] [--save PATH]
  npm run sim -- replay --load PATH

New worlds accept --population 100..1024 (living people, default 512).
They also accept --size 128|256|512, --ruggedness, --food, --water, and
--replenishment (0–100). Use --events to stream typed outcomes to stdout as
JSON Lines, followed by the final manifest. --inspect ID adds one founder
to the manifest. Replay regenerates from the original seed, re-applies any
logged signs at the ticks they happened, and verifies the checkpoint at its
saved tick; it does not assume the checkpoint is correct.`;

async function load(path) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_SAVE_BYTES) throw new Error('Expected a checkpoint file of at most 16 MiB');
    const buffer = Buffer.alloc(info.size + 1);
    let actual = 0;
    while (actual < buffer.length) {
      const { bytesRead } = await file.read(buffer, actual, buffer.length - actual, actual);
      if (!bytesRead) break;
      actual += bytesRead;
    }
    if (actual !== info.size) throw new Error('Checkpoint size changed during read');
    return await decodeSave(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, actual)));
  } finally { await file.close(); }
}

async function save(path, state) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temp, 'wx', 0o600);
    try { await file.writeFile(await encodeSave(state), 'utf8'); await file.sync(); }
    finally { await file.close(); }
    await rename(temp, path);
  } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

function number(value, key, max) {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed > max) {
    throw new Error(`--${key} must be an integer between 0 and ${max}`);
  }
  return parsed;
}

const options = {
  help: { type: 'boolean' }, seed: { type: 'string' }, ticks: { type: 'string' },
  population: { type: 'string' }, size: { type: 'string' }, ruggedness: { type: 'string' }, food: { type: 'string' }, water: { type: 'string' },
  replenishment: { type: 'string' }, load: { type: 'string' }, save: { type: 'string' },
  inspect: { type: 'string' }, events: { type: 'boolean' },
};
const settings = Object.entries({ population: 'populationLimit', seed: 'seed', size: 'size', ruggedness: 'ruggedness', food: 'foodAbundance', water: 'waterDensity', replenishment: 'replenishment' });

async function output(record) {
  if (!process.stdout.write(JSON.stringify(record) + '\n')) await once(process.stdout, 'drain');
}

async function main() {
  const args = parseArgs({ options, allowPositionals: true });
  const { values, positionals } = args;
  if (values.help || (!positionals.length && !Object.keys(values).length)) { console.log(usage); return; }
  const [mode] = positionals;
  if (positionals.length !== 1 || !['run', 'replay'].includes(mode)) throw new Error('Choose run or replay; see --help');
  if (mode === 'replay' && (!values.load || values.ticks !== undefined || values.save !== undefined)) {
    throw new Error('replay requires --load and does not accept --ticks or --save');
  }
  const overrides = {};
  for (const [flag, field] of settings) {
    if (values[flag] === undefined) continue;
    if (values.load !== undefined) throw new Error('Cannot override world settings when using --load');
    overrides[field] = number(values[flag], flag, flag === 'seed' ? 0xffffffff : flag === 'population' ? MAX_LIVING : flag === 'size' ? 512 : 100);
  }
  if (values.load === '' || values.save === '') throw new Error('Checkpoint paths cannot be empty');
  const inspect = values.inspect === undefined ? null : number(values.inspect, 'inspect', MAX_PERSON_ID);
  if (inspect === 0) throw new Error('--inspect IDs start at 1');
  const saved = values.load ? await load(values.load) : null;
  if (mode === 'replay') {
    const replay = Simulation.replay(saved);
    const digest = await stateDigest(replay.snapshot());
    if (digest !== await stateDigest(saved)) throw new Error(`Replay diverged at tick ${replay.tick}: ${digest}`);
    await output({ type: 'manifest', mode, versions: saved.config.size === MASSIVE ? PLANET_VERSIONS : VERSIONS, config: saved.config, ...replay.summary(), digest, verified: true,
      ...(inspect === null ? {} : { agent: replay.inspect(inspect) }) });
    return;
  }
  const sim = saved ? Simulation.restore(saved) : Simulation.create(resolveConfig(overrides));
  const ticks = values.ticks === undefined ? 720 : number(values.ticks, 'ticks', MAX_TICK);
  if (ticks + sim.tick > MAX_TICK) throw new Error('Run would exceed the maximum tick');
  for (let i = 0; i < ticks; i++) {
    const events = sim.step();
    if (values.events) for (const event of events) await output({ type: 'event', ...event });
  }
  const state = sim.snapshot();
  const digest = await stateDigest(state);
  if (values.save) await save(values.save, state);
  await output({ type: 'manifest', mode, versions: state.config.size === MASSIVE ? PLANET_VERSIONS : VERSIONS, config: state.config, ...sim.summary(), digest,
    ...(inspect === null ? {} : { agent: sim.inspect(inspect) }) });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
