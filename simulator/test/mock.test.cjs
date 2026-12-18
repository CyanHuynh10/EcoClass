const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { test } = require('node:test');

test('mock simulator publishes reported before ACK and skips stale desired', { timeout: 6000 }, async (t) => {
  const processEnv = {
    ...process.env, SIM_MODE: 'mock', SIM_ENV: 'operating', SIM_SCOPE: 'DEMO:mock-check',
    SIM_ROOM_ID: 'sample-check', SIM_STREAM_EPOCH: 'mock-check-epoch',
  };
  const child = spawn(process.execPath, [join(__dirname, '../dist/main.js')], {
    env: processEnv, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const ready = once(child, 'exit');
  const output = [];
  const lines = createInterface({ input: child.stdout });
  function desired(generation) {
    return {
      commandId: `command-${generation}`, state: 'ON', generation, attempt: 0,
      expiresAt: new Date(Date.now() + 10_000).toISOString(), correlationId: 'test-trace',
    };
  }
  const presence = {
    kind: 'SIMULATION_COMMAND', action: 'SET_PRESENCE', schemaVersion: 1,
    env: processEnv.SIM_ENV, scope: processEnv.SIM_SCOPE, roomId: processEnv.SIM_ROOM_ID,
    runId: 'mock-check', generation: 2, commandId: 'presence-2', present: true,
    expiresAt: new Date(Date.now() + 10_000).toISOString(), correlationId: 'presence-trace',
  };
  child.stdin.end([
    { version: 1, state: { desired: { devices: { device: desired(2) } } } },
    { version: 3, state: { desired: { devices: { device: desired(1) } } } },
    { version: 4, state: { desired: { devices: { device: desired(2) } } } },
    { ...presence, runId: 'other-run', generation: 3 },
    presence,
    { ...presence, generation: 1, commandId: 'presence-1', present: false },
  ].map((snapshot) => JSON.stringify(snapshot)).join('\n') + '\n');
  for await (const line of lines) output.push(JSON.parse(line));
  assert.equal((await ready)[0], 0);
  for (const { topic } of output.filter(({ topic }) => topic.startsWith('ecoclass/'))) {
    assert.match(topic, /^ecoclass\/v1\/operating\/demo-mock-check\/rooms\/sample-check\//);
    assert.ok(topic.split('/').length <= 8);
  }
  assert.deepEqual(output.map(({ topic }) => topic.split('/').at(-1)), [
    'heartbeat', 'presence', 'update', 'ack', 'presence', 'ack',
  ]);
  assert.equal(output[2].payload.state.reported.devices.device.generation, 2);
  assert.equal(output[3].payload.commandId, 'command-2');
  assert.equal(output[3].payload.shadowVersion, 2);
  assert.equal(output[4].payload.present, true);
  assert.equal(output[5].payload.target, 'SIMULATION');
  assert.equal(output[5].payload.commandId, 'presence-2');
});
