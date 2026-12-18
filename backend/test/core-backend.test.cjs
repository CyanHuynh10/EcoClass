const assert = require('node:assert/strict');
const test = require('node:test');
const { createCoreApi } = require('../dist/core-api.js');
const { CoreStore, CoreError } = require('../dist/core-store.js');
const { CoreService } = require('../dist/core-service.js');
const { hasOverlappingOccurrences, schedulesOverlap } = require('../dist/schedule-overlap.js');
const { activeOverride, overrideKey, projectOverride } = require('../dist/manual-control.js');
const { acknowledgeDemo, advanceDemo, demoKey, projectDemo } = require('../dist/demo-run.js');

function fixture() {
  const rows = new Map();
  const keyOf = (table, row) => JSON.stringify([table, row.PK, row.SK]);
  const client = { async send(command) {
    const input = command.input;
    if (command.constructor.name === 'GetCommand') {
      return { Item: rows.get(keyOf(input.TableName, input.Key)) };
    }
    if (command.constructor.name === 'QueryCommand') {
      assert.equal(input.ConsistentRead, true);
      const values = input.ExpressionAttributeValues;
      const matching = [...rows.entries()]
        .filter(([key, row]) => JSON.parse(key)[0] === input.TableName && row.PK === values[':pk']
          && row.SK.startsWith(values[':prefix']) && row.SK > (input.ExclusiveStartKey?.SK ?? ''))
        .map(([, row]) => row)
        .sort((left, right) => Buffer.compare(Buffer.from(left.SK), Buffer.from(right.SK)));
      const page = matching.slice(0, input.Limit);
      return {
        Items: page.filter(({ isCurrent }) => isCurrent),
        LastEvaluatedKey: page.length < matching.length ? { SK: page.at(-1).SK } : undefined,
      };
    }
    assert.equal(command.constructor.name, 'TransactWriteCommand');
    const changes = input.TransactItems;
    const reasons = changes.map(({ Put, ConditionCheck }) => {
      const action = Put ?? ConditionCheck;
      const previous = rows.get(keyOf(action.TableName, action.Item ?? action.Key));
      if (action.ConditionExpression === 'attribute_not_exists(PK)') return !previous;
      if (action.ConditionExpression === '#revision = :expected') {
        return previous?.[action.ExpressionAttributeNames['#revision']] === action.ExpressionAttributeValues[':expected'];
      }
      assert.equal(action.ConditionExpression, 'payload.active = :active');
      return previous?.payload?.active === true;
    });
    if (!reasons.every(Boolean)) {
      throw Object.assign(new Error('Fixture condition did not match'), {
        name: 'TransactionCanceledException',
        CancellationReasons: reasons.map((passed) => ({ Code: passed ? 'None' : 'ConditionalCheckFailed' })),
      });
    }
    for (const { Put } of changes) {
      if (Put) rows.set(keyOf(Put.TableName, Put.Item), structuredClone(Put.Item));
    }
    return {};
  } };
  const tables = {
    Classrooms: 'Classrooms', Devices: 'Devices', Schedules: 'Schedules', WorkItems: 'WorkItems',
    RoomStates: 'RoomStates', DeviceStates: 'DeviceStates', SystemConfig: 'SystemConfig',
  };
  return { rows, service: new CoreService(new CoreStore(client, tables), 'test') };
}

function event(path, httpMethod = 'GET', body, headers = {}, queryStringParameters) {
  return { path: `/api/v1${path}`, httpMethod, queryStringParameters,
    headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

function once(startsAt, endsAt) {
  return { name: 'Tiết thử', kind: 'ONE_TIME', enabled: true, startsAt, endsAt };
}

function weekly(weekdays, startTime, endTime, endDayOffset = 0, throughDate) {
  return { name: 'Lịch tuần thử', kind: 'WEEKLY', enabled: true, startDate: '2026-12-13',
    throughDate, weekdays, startTime, endTime, endDayOffset, timeZone: 'Asia/Ho_Chi_Minh' };
}

test('CRUD and contract validation run through the protected API boundary', async () => {
  const { service, rows } = fixture();
  const notifications = [];
  const api = createCoreApi(service, {
    async authorize(headers, method) {
      if (headers.cookie !== 'fixture-only') throw new CoreError(401, 'SESSION_REQUIRED', 'Cần đăng nhập.');
      if (method !== 'GET' && headers['x-csrf-token'] !== 'fixture') throw new CoreError(403, 'FORBIDDEN', 'CSRF.');
      return 'test-admin';
    },
  }, async (roomId, correlationId) => notifications.push({ roomId, correlationId }));
  const auth = { Cookie: 'fixture-only', 'X-CSRF-Token': 'fixture', 'Idempotency-Key': 'room-1' };
  assert.equal((await api(event('/classrooms'))).statusCode, 401);
  assert.equal((await api(event('/classrooms', 'POST', { name: 'Phòng' }, { Cookie: 'fixture-only' }))).statusCode, 403);
  assert.equal((await api(event('/classrooms', 'POST', { name: 123 }, auth))).statusCode, 400);
  const created = await api(event('/classrooms', 'POST', { name: 'Phòng' }, auth));
  assert.equal(created.statusCode, 201);
  assert.ok(created.headers['X-Correlation-Id']);
  const { roomId } = JSON.parse(created.body);
  assert.deepEqual(JSON.parse((await api(event('/classrooms', 'POST', { name: 'Phòng' }, auth))).body),
    JSON.parse(created.body));
  assert.equal((await api(event('/classrooms', 'POST', { name: 'Khác' }, auth))).statusCode, 409);
  const list = JSON.parse((await api(event('/classrooms', 'GET', undefined, auth, { limit: '1' }))).body);
  assert.deepEqual(list.items.map((room) => room.roomId), [roomId]);
  const room = `/classrooms/${roomId}`;
  const device = await api(event(room + '/devices', 'POST', { name: 'Đèn', ratedPowerW: 20 }, auth));
  assert.equal(device.statusCode, 201);
  assert.equal((await api(event(room + '/devices', 'POST', { name: 'Đèn', ratedPowerW: -1 }, auth))).statusCode, 400);
  assert.equal((await api(event('/classrooms/missing/devices', 'GET', undefined, auth))).statusCode, 404);
  const devicePath = `${room}/devices/${JSON.parse(device.body).deviceId}`;
  const status = await api(event(room + '/status', 'GET', undefined, auth));
  assert.equal(status.statusCode, 200);
  assert.equal(JSON.parse(status.body).deviceStates[0].reported, 'UNKNOWN');
  assert.equal(JSON.parse(status.body).connection, 'UNKNOWN');
  const expiredHeartbeat = new Date(Date.now() - 60_000).toISOString();
  const stateKey = ['RoomStates', 'SCOPE#OPERATING', `ROOM#${roomId}`];
  rows.set(JSON.stringify(stateKey), { heartbeat: { sentAt: expiredHeartbeat }, present: true });
  const offline = JSON.parse((await api(event(room + '/status', 'GET', undefined, auth))).body);
  assert.equal(offline.presence, 'UNKNOWN');
  assert.equal(offline.connection, 'OFFLINE');
  assert.deepEqual(offline.warningCodes, ['SENSOR_OFFLINE']);
  assert.equal((await api(event(room + '/status', 'GET', undefined, auth, { scope: 'DEMO:missing' }))).statusCode, 404);
  const currentSettings = await api(event('/settings', 'GET', undefined, auth));
  assert.equal(currentSettings.statusCode, 200);
  assert.equal(JSON.parse(currentSettings.body).defaultOverrideMinutes, 30);
  assert.equal((await api(event('/settings', 'PATCH', { expectedRevision: 1, defaultOverrideMinutes: 4 }, auth))).statusCode, 400);
  assert.equal((await api(event('/settings', 'PATCH', { expectedRevision: 1, defaultOverrideMinutes: 10 }, auth))).statusCode, 200);
  assert.equal((await api(event('/settings', 'PATCH', { expectedRevision: 1, defaultOverrideMinutes: 12 }, auth))).statusCode, 409);
  assert.equal((await api(event(devicePath, 'PUT', { name: 'Đèn', ratedPowerW: 40, expectedRevision: 1 }, auth))).statusCode, 200);
  assert.equal((await api(event(devicePath, 'DELETE', undefined, auth, { expectedRevision: '1' }))).statusCode, 409);
  assert.equal((await api(event(devicePath, 'DELETE', undefined, auth, { expectedRevision: '2' }))).statusCode, 204);
  assert.equal(JSON.parse((await api(event(devicePath, 'GET', undefined, auth))).body).active, false);
  assert.ok([...rows.values()].some(({ SK, payload }) => SK?.endsWith('#REV#1') && payload?.ratedPowerW === 20));
  const start = once('2026-12-18T01:00:00Z', '2026-12-18T03:00:00Z');
  const schedule = await api(event(room + '/schedules', 'POST', start, auth));
  assert.equal(schedule.statusCode, 201);
  const overlap = await api(event(room + '/schedules', 'POST', start, { ...auth, 'Idempotency-Key': 'another' }));
  assert.equal(overlap.statusCode, 409);
  assert.equal(JSON.parse(overlap.body).code, 'SCHEDULE_OVERLAP');
  const schedulePath = `${room}/schedules/${JSON.parse(schedule.body).scheduleId}`;
  assert.equal((await api(event(schedulePath, 'GET', undefined, auth))).statusCode, 200);
  assert.equal((await api(event(schedulePath, 'DELETE', undefined, auth, { expectedRevision: '1' }))).statusCode, 204);
  assert.deepEqual(notifications.map((notification) => notification.roomId), [roomId, roomId]);
  assert.equal(notifications[0].correlationId, schedule.headers['X-Correlation-Id']);
  assert.equal((await api(event(room, 'PUT', { name: 'Phòng sửa', expectedRevision: 1 }, auth))).statusCode, 200);
  assert.equal((await api(event(room, 'DELETE', undefined, auth, { expectedRevision: '2' }))).statusCode, 204);
  assert.equal(JSON.parse((await api(event(room, 'GET', undefined, auth))).body).active, false);
});

test('schedule guard serializes competing writes and preserves revisions', async () => {
  const { service, rows } = fixture();
  const first = await service.createClassroom({ name: 'Phòng A' }, 'admin', 'room-A');
  const second = await service.createClassroom({ name: 'Phòng B' }, 'admin', 'room-B');
  const slot = once('2026-12-18T01:00:00Z', '2026-12-18T03:00:00Z');
  const writes = await Promise.allSettled([
    service.createSchedule(first.roomId, slot, 'admin', 'attempt-A'),
    service.createSchedule(first.roomId, slot, 'admin', 'attempt-B'),
  ]);
  const [winner] = writes.filter(({ status }) => status === 'fulfilled');
  const [loser] = writes.filter(({ status }) => status === 'rejected');
  assert.equal(loser.reason.code, 'SCHEDULE_OVERLAP');
  const original = winner.value;
  const token = writes[0] === winner ? 'attempt-A' : 'attempt-B';
  assert.deepEqual(await service.createSchedule(first.roomId, slot, 'admin', token), original);
  await service.createSchedule(second.roomId, slot, 'admin', 'other-room');
  await service.createSchedule(first.roomId,
    once('2026-12-18T03:00:00Z', '2026-12-18T04:00:00Z'), 'admin', 'adjacent');
  await service.updateSchedule(first.roomId, original.scheduleId, { expectedRevision: 1, schedule: slot });
  await service.cancelSchedule(first.roomId, original.scheduleId, 2);
  assert.equal((await service.getSchedule(first.roomId, original.scheduleId)).schedule.enabled, false);
  assert.equal([...rows.values()].filter(({ payload, isCurrent }) =>
    payload?.scheduleId === original.scheduleId && isCurrent === false).length, 3);
  const ids = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const result = await service.listSchedules({ cursor, limit: 1 });
    ids.push(...result.items.map(({ scheduleId }) => scheduleId));
    cursor = result.nextCursor ?? undefined;
    if (!cursor) break;
  }
  assert.equal(cursor, undefined);
  assert.equal(new Set(ids).size, 3);
  await assert.rejects(service.createSchedule(first.roomId, { ...slot, enabled: false }, 'admin', token),
    { code: 'IDEMPOTENCY_CONFLICT' });
});

test('device override takes precedence over room and cancel reveals the live room override', async () => {
  const { service, rows } = fixture();
  const { roomId } = await service.createClassroom({ name: 'Test room' }, 'admin', 'room');
  const { deviceId } = await service.createDevice(roomId, { name: 'Test lamp', ratedPowerW: 10 }, 'admin', 'lamp');
  const create = (target, desired, key) => service.changeOverride(roomId, target, {
    scope: 'OPERATING', desired,
  }, 'admin', key, 'trace');
  const [device, replayed] = await Promise.all([
    create(deviceId, 'OFF', 'override-device'), create(deviceId, 'OFF', 'override-device'),
  ]);
  assert.equal(replayed.commandId, device.commandId);
  const room = await create(undefined, 'ON', 'override-room');
  assert.equal(device.status, 'PENDING');
  assert.equal((await create(deviceId, 'OFF', 'override-device')).commandId, device.commandId);
  const slot = (target) => rows.get(JSON.stringify(['WorkItems', overrideKey('OPERATING', roomId, target).PK, undefined]));
  assert.equal(activeOverride(slot(deviceId), slot(), new Date()).state, 'OFF');
  await service.changeOverride(roomId, deviceId, { scope: 'OPERATING', overrideId: device.overrideId },
    'admin', 'cancel-device', 'trace');
  assert.equal(activeOverride(slot(deviceId), slot(), new Date()).overrideId, room.overrideId);
  const secondDevice = await create(deviceId, 'OFF', 'new-device-override');
  assert.equal(activeOverride(slot(deviceId), slot(), new Date()).overrideId, secondDevice.overrideId);
  await service.changeOverride(roomId, undefined, { scope: 'OPERATING', overrideId: room.overrideId },
    'admin', 'cancel-room', 'trace');
  assert.equal(activeOverride(slot(deviceId), slot(), new Date()).overrideId, secondDevice.overrideId);
  assert.equal(activeOverride(slot(deviceId), slot(), new Date('2099-01-01T00:00:00Z')), undefined);
  const group = await projectOverride({ async get() { return undefined; } }, {
    ...room, expiresAt: room.overrideExpiresAt,
    targets: [{ deviceId, status: 'ACKNOWLEDGED' }, { deviceId: 'other', status: 'SUPERSEDED' }],
  });
  assert.equal(group.status, 'PARTIAL');
});

test('demo snapshots isolate rooms and 10x advances business time after simulator ACK', async () => {
  const { service, rows } = fixture();
  const room = await service.createClassroom({ name: 'Source' }, 'admin', 'room');
  await service.createDevice(room.roomId, { name: 'Lamp', ratedPowerW: 12 }, 'admin', 'lamp');
  const run = await service.startDemo({ scenarioId: 'absence', roomIds: [room.roomId], speed: 10 },
    'admin', 'start', 'trace');
  assert.equal(run.state, 'PENDING');
  assert.equal(run.simulatedAt, null);
  const copied = run.rooms[0];
  assert.notEqual(copied.roomId, room.roomId);
  const devices = await service.listDevices(copied.roomId, { scope: run.scope });
  assert.equal(devices.items[0].roomId, copied.roomId);
  await assert.rejects(service.getClassroom(copied.roomId), { status: 404 });
  const record = rows.get(JSON.stringify(['WorkItems', demoKey(run.runId).PK, undefined]));
  const started = new Date('2026-12-18T00:00:00Z');
  const pending = record.pending[copied.roomId];
  const ack = { roomId: copied.roomId, commandId: pending.commandId, generation: pending.generation,
    correlationId: pending.correlationId, status: 'APPLIED' };
  assert.equal(acknowledgeDemo(record, ack, started), null);
  pending.firstSentAt = started.toISOString();
  const running = acknowledgeDemo(record, ack, started);
  assert.equal(running.view.state, 'RUNNING');
  const later = new Date(started.getTime() + 12_000);
  assert.equal(projectDemo(running, later).simulatedAt, '2026-12-18T00:02:00.000Z');
  const absent = advanceDemo(running, later, 'absence');
  assert.equal(absent.pending[copied.roomId].present, false);
  const returned = advanceDemo(absent, new Date(started.getTime() + 48_000), 'return');
  assert.equal(returned.pending[copied.roomId].present, true);
  assert.equal(advanceDemo(running, new Date(started.getTime() + 120_000), 'end').view.state, 'STOPPING');
  const untouched = await service.startDemo({ scenarioId: 'normal', roomIds: [room.roomId] },
    'admin', 'second-start', 'trace');
  const stopped = await service.updateDemo(untouched.runId, undefined, 'admin', 'stop-before-provision', 'trace');
  assert.equal(stopped.state, 'STOPPED');
  assert.equal(stopped.simulatedAt, null);
});

test('weekly overlap handles Ho Chi Minh time, overnight, week boundaries and unbounded series', () => {
  const lateSunday = weekly(['SUN'], '23:00', '02:00', 1);
  const earlyMonday = weekly(['MON'], '01:30', '03:00');
  assert.equal(schedulesOverlap(lateSunday, earlyMonday), true);
  assert.equal(schedulesOverlap(lateSunday, weekly(['MON'], '02:00', '04:00')), false);
  assert.equal(schedulesOverlap(lateSunday, { ...earlyMonday, enabled: false }), false);
  assert.equal(schedulesOverlap(lateSunday, { ...earlyMonday, startDate: '2099-01-01' }), true);
  assert.equal(schedulesOverlap({ ...lateSunday, throughDate: '2026-12-13' },
    { ...earlyMonday, startDate: '2026-12-21' }), false);
  assert.equal(schedulesOverlap(lateSunday, once('2026-12-13T18:30:00Z', '2026-12-13T19:05:00Z')), true);
  assert.equal(schedulesOverlap(lateSunday, once('2026-12-13T19:00:00Z', '2026-12-13T19:05:00Z')), false);
  assert.equal(hasOverlappingOccurrences(weekly(['SUN', 'MON'], '17:00', '19:00', 1)), true);
});

test('seeding is repeatable and preserves edits', async () => {
  const { service } = fixture();
  const [roomId] = await service.seedSampleClassrooms();
  await service.updateClassroom(roomId, { name: 'Phòng sửa', expectedRevision: 1 });
  assert.deepEqual(await service.seedSampleClassrooms(), []);
  assert.equal((await service.listClassrooms()).items.length, 3);
  assert.equal((await service.getClassroom(roomId)).name, 'Phòng sửa');
});
