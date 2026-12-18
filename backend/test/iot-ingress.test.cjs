const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSensorIngress } = require('../dist/iot-ingress.js');
const { activityItem, listActivity } = require('../dist/activity-service.js');
const { evaluateDevice } = require('../dist/automation-policy.js');
const { CommandWorker } = require('../dist/command-worker.js');
const { overrideKey } = require('../dist/manual-control.js');

const now = new Date('2026-12-18T18:30:00Z');
const registration = {
  env: 'operating', scope: 'DEMO:ingress-test', roomId: 'test-a',
  certificateId: 'test-cert', thingName: 'ecoclass-test-a', streamEpoch: 'test-epoch',
};
const roomKey = { PK: 'SCOPE#DEMO:ingress-test', SK: 'ROOM#test-a' };

function fakeStore() {
  const records = new Map();
  const name = (table, key) => JSON.stringify([table, key.PK, key.SK]);
  return {
    get: async (table, key) => records.get(name(table, key)),
    due: async (partition, at) => [...records.values()].filter((row) => row.GSI1PK === partition && row.dueAt <= at),
    newItem: (table, item) => ({ table, item }),
    replace: (table, item, field, version) => ({ table, item, field, version }),
    checkRevision: (table, item, field, version) => ({ table, item, field, version, checkOnly: true }),
    commit: async (writes) => {
      if (writes.some(({ table, item, field, version }) => {
        const stored = records.get(name(table, item));
        return version === undefined ? stored !== undefined : stored?.[field] !== version;
      })) return false;
      for (const { table, item, checkOnly } of writes) {
        if (!checkOnly) records.set(name(table, item), structuredClone(item));
      }
      return true;
    },
  };
}

function packet(kind, sequence, overrides = {}) {
  const { env, scope, roomId, certificateId, thingName, streamEpoch } = registration;
  const payload = {
    schemaVersion: 1, env, scope, roomId, streamEpoch, kind, sequence,
    occurredAt: now.toISOString(), sentAt: now.toISOString(),
    correlationId: 'test-correlation', eventId: `${kind}-${sequence}`, ...overrides,
  };
  return {
    clientId: thingName, principal: certificateId,
    topic: `ecoclass/v1/${env}/demo-ingress-test/rooms/${roomId}/${kind.toLowerCase()}`,
    payload: Buffer.from(JSON.stringify(payload)).toString('base64'),
  };
}

test('ingress discards replay, old epoch, invalid schema and mismatched MQTT identity', async () => {
  const store = fakeStore();
  const accept = createSensorIngress(store, registration, () => now);
  assert.equal((await accept(packet('PRESENCE', 2, { present: true }))).result, 'accepted');
  assert.equal((await accept(packet('HEARTBEAT', 1))).result, 'accepted');
  assert.equal((await accept(packet('PRESENCE', 2, { present: false }))).result, 'stale');
  assert.equal((await accept(packet('PRESENCE', 1, { present: false }))).result, 'stale');
  assert.equal((await accept(packet('PRESENCE', 3, { present: 'false' }))).result, 'invalid');
  assert.equal((await accept(packet('PRESENCE', 3, { present: false, scope: 'OPERATING' }))).result, 'unmapped');
  assert.equal((await accept(packet('HEARTBEAT', 3, { streamEpoch: 'old-epoch' }))).result, 'unmapped');
  assert.equal((await accept({ ...packet('HEARTBEAT', 3), principal: 'other' })).result, 'unmapped');
  assert.equal((await accept(packet('HEARTBEAT', 3, { sentAt: '2026-12-18T18:29:00Z' }))).result, 'stale');
  assert.equal((await accept(packet('PRESENCE', 5, { present: false, eventId: 'PRESENCE-2' }))).result, 'duplicate');
  const state = await store.get('RoomStates', roomKey);
  assert.equal(state.present, true);
  assert.equal(state.revision, 2);
});

test('automation honors overnight bounds, absence, offline fallback and override expiry', () => {
  // Thứ Sáu 23:00 đến Thứ Bảy 02:00 tại Asia/Ho_Chi_Minh.
  const schedule = {
    enabled: true, kind: 'WEEKLY', startDate: '2026-12-18', throughDate: '2026-12-18',
    weekdays: ['FRI'], startTime: '23:00', endTime: '02:00', endDayOffset: 1,
  };
  const input = {
    schedules: [schedule], heartbeatAt: now.toISOString(), reported: 'ON',
    present: false, eligibleAbsenceSince: null, override: null,
  };
  assert.equal(evaluateDevice(input, now).state, 'OFF');
  assert.equal(evaluateDevice({ ...input, present: true }, now).needsCommand, false);
  assert.equal(evaluateDevice({ ...input, eligibleAbsenceSince: '2026-12-18T18:25:00.001Z' }, now).state, 'ON');
  assert.equal(evaluateDevice({ ...input, eligibleAbsenceSince: '2026-12-18T18:25:00.000Z' }, now).state, 'OFF');
  assert.equal(evaluateDevice(input, new Date('2026-12-18T18:31:00Z')).fallback, true);
  assert.equal(evaluateDevice(input, new Date('2026-12-18T19:00:00Z')).state, 'OFF');
  assert.equal(evaluateDevice({ ...input, override: { state: 'ON', expiresAt: now.toISOString() } }, now).state, 'OFF');
  assert.equal(evaluateDevice({ ...input, override: { state: 'ON', expiresAt: '2026-12-18T18:30:00.001Z' } }, now).state, 'ON');
  const scaled = {
    ...input,
    eligibleAbsenceSince: now.toISOString(),
  };
  const near = new Date(now.getTime() + 29_000);
  const boundary = new Date(now.getTime() + 30_000);
  assert.equal(evaluateDevice(scaled, near, 300, new Date(now.getTime() + 290_000)).grace, true);
  assert.equal(evaluateDevice(scaled, boundary, 300, new Date(now.getTime() + 300_000)).grace, false);
  assert.equal(evaluateDevice(scaled, boundary, 300, new Date(now.getTime() + 300_000)).online, true);
});

test('worker compares reported before ACK and retires after two retries', async () => {
  const store = fakeStore();
  const messages = [];
  const applied = [];
  let tick = now.getTime();
  const shadow = { version: 1, state: { reported: { devices: {} } } };
  const worker = new CommandWorker(store, {
    async enqueue(message, delay) { messages.push([message, delay]); },
    async read() { return shadow; },
    async update(patch) { applied.push(patch.state.desired.devices['device-a']); },
  }, registration.scope, registration.roomId, () => new Date(tick));
  const command = await worker.request('device-a', 'ON', 'test-correlation');
  const { commandId, generation, correlationId } = command;
  const ack = { commandId, generation, correlationId, deviceId: 'device-a',
    status: 'APPLIED', reported: 'ON', attempt: 0, shadowVersion: 1 };
  assert.equal(await worker.acknowledge(ack), false);
  const [send] = messages.shift();
  await Promise.all([worker.process(send), worker.process(send)]);
  assert.equal(applied.length, 1);
  assert.equal(messages[0][1], 10);
  for (const attempt of [1, 2]) {
    tick += 10_000;
    await worker.process(messages.shift()[0]);
    await worker.process(messages.shift()[0]);
    assert.equal(applied.at(-1).attempt, attempt);
  }
  tick += 10_000;
  await worker.process(messages.shift()[0]);
  const last = await store.get('WorkItems', { PK: command.PK });
  assert.equal(last.status, 'TIMED_OUT');
  assert.equal(last.GSI1PK, undefined);
  assert.equal(messages.length, 0);
  assert.equal((await worker.request('device-a', 'ON', 'again')).commandId, commandId);
  assert.equal(await worker.acknowledge(ack), false);
});

test('worker commits observed state and claimed command in one ACK transaction', async () => {
  const store = fakeStore();
  const messages = [];
  const shadow = { version: 1, state: { reported: { devices: {} } } };
  const worker = new CommandWorker(store, {
    async enqueue(message) { messages.push(message); },
    async read() { return shadow; },
    async update(patch) {
      shadow.version++;
      shadow.state.reported.devices['device-a'] = {
        ...patch.state.desired.devices['device-a'], observedAt: now.toISOString(),
      };
    },
  }, registration.scope, registration.roomId, () => now);
  const command = await worker.request('device-a', 'ON', 'test-correlation');
  await worker.process(messages.shift());
  const ack = {
    commandId: command.commandId, generation: command.generation, correlationId: command.correlationId,
    deviceId: 'device-a', status: 'APPLIED', reported: 'ON', attempt: 0, shadowVersion: shadow.version,
  };
  assert.equal(await worker.acknowledge(ack), true);
  assert.equal(await worker.acknowledge(ack), false);
  const state = await store.get('DeviceStates', {
    PK: `SCOPE#${registration.scope}#ROOM#${registration.roomId}`, SK: 'DEVICE#device-a',
  });
  assert.equal(state.reported, 'ON');
  assert.equal(state.commandStatus, 'ACKNOWLEDGED');
  assert.equal((await store.get('WorkItems', { PK: command.PK })).status, 'ACKNOWLEDGED');
  assert.equal(await worker.request('device-a', 'ON', 'unchanged'), null);
});

test('alerts preserve the original UTC filter through filtered pages', async () => {
  const base = {
    scope: 'OPERATING', roomId: 'room-a', occurredAt: '2026-12-18T15:00:00.000Z',
    category: 'SYSTEM', correlationId: 'activity-check',
  };
  const normal = activityItem({ ...base, eventId: 'info', severity: 'INFO', message: 'Trực tuyến' });
  const warning = activityItem({ ...base, eventId: 'warning', severity: 'WARNING', message: 'Mất kết nối' });
  const store = { async activity(partition, from, to, byRoom, _limit, after) {
    assert.equal(partition, warning.GSI1PK);
    assert.equal(from, '2026-12-18T00:00:00.000Z');
    assert.equal(to, now.toISOString());
    assert.equal(byRoom, true);
    return after ? { items: [warning] } : {
      items: [normal], after: { PK: normal.PK, SK: normal.SK, GSI1PK: normal.GSI1PK },
    };
  } };
  const page = await listActivity(store, { roomId: 'room-a', limit: 1 }, true, now);
  assert.deepEqual(page.items.map(({ eventId }) => eventId), ['warning']);
  assert.equal(page.nextCursor, null);
});

test('retiring a device supersedes its pending work and removes both Shadow entries', async () => {
  const store = fakeStore();
  const shadow = {
    version: 4,
    state: { desired: { devices: { 'device-a': { state: 'ON' } } } },
  };
  const patches = [];
  const worker = new CommandWorker(store, {
    async enqueue() {},
    async read() { return shadow; },
    async update(patch) { patches.push(patch); },
  }, registration.scope, registration.roomId, () => now);
  const command = await worker.request('device-a', 'ON', 'test-correlation');
  await worker.retire('device-a');
  assert.equal((await store.get('WorkItems', { PK: command.PK })).status, 'SUPERSEDED');
  assert.deepEqual(patches, [{
    version: 4,
    state: { desired: { devices: { 'device-a': null } }, reported: { devices: { 'device-a': null } } },
  }]);
});

test('DueIndex recovers work committed before an SQS publishing failure', async () => {
  const messages = [];
  let queueOffline = true;
  const worker = new CommandWorker(fakeStore(), {
    async enqueue(message) {
      if (queueOffline) throw new Error('Queue unavailable');
      messages.push(message);
    },
    async read() { return {}; },
    async update() {},
  }, registration.scope, registration.roomId, () => now);
  await assert.rejects(worker.request('device-a', 'ON', 'recovery-check'), /Queue unavailable/);
  queueOffline = false;
  await worker.recover();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].attempt, 0);
  assert.equal(messages[0].phase, 'SEND');
});

test('worker supersedes a queued device override that expires before it can publish', async () => {
  const store = fakeStore();
  const messages = [];
  let tick = now.getTime();
  const key = overrideKey(registration.scope, registration.roomId, 'device-a');
  await store.commit([store.newItem('WorkItems', {
    ...key, revision: 1, overrideId: 'short-override', state: 'ON', cancelled: false,
    expiresAt: new Date(tick + 1000).toISOString(),
  })]);
  const worker = new CommandWorker(store, {
    async enqueue(message) { messages.push(message); },
    async read() { return {}; },
    async update() { assert.fail('Expired override reached the Shadow'); },
  }, registration.scope, registration.roomId, () => new Date(tick));
  const command = await worker.request('device-a', 'ON', 'test-trace', [], undefined, 'short-override');
  tick += 1000;
  await worker.process(messages.shift());
  assert.equal((await store.get('WorkItems', { PK: command.PK })).status, 'SUPERSEDED');
});
