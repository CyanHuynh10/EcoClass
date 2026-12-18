const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const {
  DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand, DeleteCommand,
} = require('@aws-sdk/lib-dynamodb');
const { createAdminRecord, sessionKey, adminKey } = require('../dist/core-auth.js');
const { digest } = require('../dist/core-store.js');

async function main() {
  const [apiUrl, environment, config, sessions, classrooms, devices, schedules, work] = process.argv.slice(2);
  const tables = [config, sessions, classrooms, devices, schedules, work];
  assert.match(apiUrl, /^https:\/\/[a-z0-9]+\.execute-api\.us-east-1\.amazonaws\.com\/api\/v1$/);
  assert.equal(environment, 'acceptance-p04');
  assert.equal(process.env.AWS_PROFILE, 'ecoclass-lab');
  assert.equal(process.env.AWS_REGION, 'us-east-1');
  assert.ok(tables.every((table) => /^ecoclass-core-data-[A-Za-z0-9-]+$/.test(table)));
  const sdk = new DynamoDBClient({});
  const functionName = process.env.ECOCLASS_SMOKE_LAMBDA;
  if (functionName) assert.equal(functionName, 'ecoclass-core-backend-http');
  const lambda = functionName ? new LambdaClient({}) : undefined;
  const client = DynamoDBDocumentClient.from(sdk);
  const origin = new URL(apiUrl).origin;
  const username = `acceptance-${randomUUID()}`;
  const password = randomBytes(36).toString('base64url');
  const admin = adminKey(environment);
  const credentials = { username, password };
  const cleanup = [];
  const classroomPartition = `ENV#${environment}#SCOPE#OPERATING`;
  const keys = new Map();
  const roomKeys = new Set();
  const correlationIds = [];

  const rows = async (table, partition) => {
    const result = [];
    let after;
    do {
      const page = await client.send(new QueryCommand({
        TableName: table, ConsistentRead: true, KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': partition }, ExclusiveStartKey: after,
      }));
      result.push(...(page.Items ?? []));
      after = page.LastEvaluatedKey;
    } while (after);
    return result;
  };
  const remember = (table, key) => {
    keys.set(JSON.stringify([table, key]), { TableName: table, Key: key });
  };
  const data = async (path, method, expected, opts = {}) => {
    const headers = { Origin: opts.origin ?? origin };
    if (opts.session) {
      headers.Cookie = opts.session.cookie;
      headers['X-CSRF-Token'] = opts.csrf ?? opts.session.csrf;
    }
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (opts.key) headers['Idempotency-Key'] = opts.key;
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    let status;
    let text;
    let replyHeaders;
    if (lambda) {
      const url = new URL(apiUrl + path);
      const invoked = await lambda.send(new InvokeCommand({
        FunctionName: functionName,
        Payload: Buffer.from(JSON.stringify({
          httpMethod: method, headers, body, path: url.pathname,
          queryStringParameters: Object.fromEntries(url.searchParams),
          requestContext: { stage: 'api', apiId: url.hostname.split('.')[0], domainName: url.hostname },
        })),
      }));
      if (invoked.FunctionError) throw new Error('Lambda returned a function error');
      const result = JSON.parse(Buffer.from(invoked.Payload).toString('utf8'));
      ({ statusCode: status, body: text } = result);
      replyHeaders = new Headers(result.headers);
    } else {
      const reply = await fetch(apiUrl + path, { method, headers, body, signal: AbortSignal.timeout(20_000) });
      ({ status, headers: replyHeaders } = reply);
      text = await reply.text();
    }
    const correlationId = replyHeaders.get('x-correlation-id');
    if (correlationId) correlationIds.push(correlationId);
    if (!(Array.isArray(expected) ? expected.includes(status) : status === expected)) {
      throw new Error(`${method} ${path.split('?')[0]} expected ${expected}, received ${status}`);
    }
    return { status, body: text && JSON.parse(text), cookie: replyHeaders.get('set-cookie') };
  };
  const login = async (session) => {
    const reply = await data('/auth/login', 'POST', 200, { body: credentials, session });
    const cookie = reply.cookie?.split(';')[0];
    if (!cookie?.startsWith('ecoclass_session=')) throw new Error('Missing session cookie');
    const token = cookie.slice('ecoclass_session='.length);
    const key = sessionKey(token);
    remember(sessions, key);
    assert.match(reply.cookie, /Path=\/api\/v1; Max-Age=28800; HttpOnly; Secure; SameSite=Strict/i);
    assert.ok(!JSON.stringify(reply.body).includes(token));
    assert.ok(Math.abs(Date.parse(reply.body.expiresAt) - Date.now() - 28_800_000) < 30_000);
    const saved = (await client.send(new GetCommand({ TableName: sessions, Key: key, ConsistentRead: true }))).Item;
    assert.ok(saved?.expiresAt && saved.username === username && !JSON.stringify(saved).includes(token));
    return { cookie, csrf: reply.body.csrfToken, key };
  };
  const idempotency = (operation) => {
    const key = randomUUID();
    remember(work, { PK: `SCOPE#OPERATING#WORK#IDEMPOTENCY#${digest([username, operation, key])}` });
    return key;
  };
  let provisioned = false;
  let result;
  let failure;
  try {
    if ((await rows(classrooms, classroomPartition)).length) throw new Error('Acceptance namespace is not empty');
    await client.send(new PutCommand({
      TableName: config, Item: { ...admin, ...await createAdminRecord(username, password) },
      ConditionExpression: 'attribute_not_exists(PK)',
    }));
    provisioned = true;
    await data('/classrooms', 'GET', 401);
    await data('/auth/login', 'POST', 403, { body: credentials, origin: 'https://fixture.invalid' });
    await data('/auth/login', 'POST', 401, { body: { username, password: 'invalid-fixture' } });
    const first = await login();
    const active = await login(first);
    await data('/auth/session', 'GET', 401, { session: first });
    await data('/auth/session', 'GET', 200, { session: active });
    await data('/classrooms', 'POST', 403, { body: { name: username }, session: active, csrf: 'wrong' });

    const roomPayload = { name: username };
    const roomKey = idempotency('createClassroom');
    const base = { session: active };
    const room = (await data('/classrooms', 'POST', 201, { ...base, body: roomPayload, key: roomKey })).body;
    roomKeys.add(room.roomId);
    assert.equal((await data('/classrooms', 'POST', 201, { ...base, body: roomPayload, key: roomKey })).body.roomId,
      room.roomId);
    const roomPath = `/classrooms/${room.roomId}`;
    assert.equal((await data(roomPath, 'GET', 200, base)).body.roomId, room.roomId);
    const roomName = username + '-updated';
    const updatedRoom = (await data(roomPath, 'PUT', 200, {
      ...base, body: { name: roomName, expectedRevision: room.revision },
    })).body;
    assert.equal(updatedRoom.revision, room.revision + 1);
    assert.equal((await data(roomPath, 'GET', 200, base)).body.name, roomName);
    const device = (await data(roomPath + '/devices', 'POST', 201, {
      ...base, body: { name: 'Acceptance device', ratedPowerW: 20 }, key: idempotency('createDevice'),
    })).body;
    const devicePath = roomPath + '/devices/' + device.deviceId;
    assert.equal((await data(devicePath, 'GET', 200, base)).body.ratedPowerW, 20);
    const updatedDevice = (await data(devicePath, 'PUT', 200, {
      ...base, body: { name: device.name, ratedPowerW: 30, expectedRevision: device.revision },
    })).body;
    assert.equal(updatedDevice.revision, device.revision + 1);
    assert.equal((await data(devicePath, 'GET', 200, base)).body.ratedPowerW, 30);
    const slot = { name: 'Acceptance schedule', kind: 'ONE_TIME', enabled: true,
      startsAt: '2026-12-18T01:00:00Z', endsAt: '2026-12-18T02:00:00Z' };
    const routes = [idempotency('createSchedule'), idempotency('createSchedule')];
    const created = await Promise.all(routes.map((key) =>
      data(roomPath + '/schedules', 'POST', [201, 409], { ...base, body: slot, key })));
    assert.equal(created.filter(({ status }) => status === 409).length, 1);
    assert.equal(created.find(({ status }) => status === 409).body.code, 'SCHEDULE_OVERLAP');
    const schedule = created.find(({ status }) => status === 201)?.body;
    assert.ok(schedule);
    const schedulePath = roomPath + '/schedules/' + schedule.scheduleId;
    assert.equal((await data(schedulePath, 'GET', 200, base)).body.scheduleId, schedule.scheduleId);
    const saved = await rows(schedules, `SCOPE#OPERATING#ROOM#${room.roomId}`);
    assert.equal(saved.filter(({ isCurrent }) => isCurrent).length, 1);
    assert.equal(saved.find(({ SK }) => SK === 'META').scheduleRevision, 1);
    const scheduleName = 'Acceptance schedule updated';
    const updatedSchedule = (await data(schedulePath, 'PUT', 200, {
      ...base, body: { schedule: { ...slot, name: scheduleName }, expectedRevision: schedule.revision },
    })).body;
    assert.equal(updatedSchedule.revision, schedule.revision + 1);
    assert.equal((await data(schedulePath, 'GET', 200, base)).body.schedule.name, scheduleName);
    await data(schedulePath + '?expectedRevision=' + updatedSchedule.revision, 'DELETE', 204, base);
    await data(devicePath + '?expectedRevision=' + updatedDevice.revision, 'DELETE', 204, base);
    await data(roomPath + '?expectedRevision=' + updatedRoom.revision, 'DELETE', 204, base);

    const loggedOut = await data('/auth/logout', 'POST', 204, base);
    assert.match(loggedOut.cookie, /Max-Age=0/i);
    await data('/auth/session', 'GET', 401, base);
    const timed = await login();
    await client.send(new UpdateCommand({
      TableName: sessions, Key: timed.key, UpdateExpression: 'SET expiresAt = :past',
      ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeValues: { ':past': new Date(Date.now() - 60_000).toISOString() },
    }));
    await data('/auth/session', 'GET', 401, { session: timed });
    result = { passed: ['auth-session', 'csrf-origin', 'classrooms', 'devices', 'schedules-concurrency', 'dynamodb'],
      transport: lambda ? 'lambda-invoke' : 'https-api-gateway', correlationId: correlationIds.at(-1) };
  } catch (error) {
    failure = error;
  } finally {
    if (provisioned) {
      try {
        for (const { PK, SK, payload } of await rows(classrooms, classroomPartition)) {
          remember(classrooms, { PK, SK });
          if (payload?.roomId) roomKeys.add(payload.roomId);
        }
        for (const roomId of roomKeys) {
          for (const { PK, SK } of await rows(devices, `${classroomPartition}#ROOM#${roomId}`)) {
            remember(devices, { PK, SK });
          }
          for (const { PK, SK } of await rows(schedules, `SCOPE#OPERATING#ROOM#${roomId}`)) {
            remember(schedules, { PK, SK });
          }
        }
      } catch {
        cleanup.push('discovery');
      }
      const removals = [...keys.values(), {
        TableName: config, Key: admin, ConditionExpression: 'username = :owner',
        ExpressionAttributeValues: { ':owner': username },
      }];
      for (const deletion of removals) {
        try {
          await client.send(new DeleteCommand(deletion));
          assert.equal((await client.send(new GetCommand({
            TableName: deletion.TableName, Key: deletion.Key, ConsistentRead: true,
          }))).Item, undefined);
        } catch {
          cleanup.push(deletion.TableName);
        }
      }
      console.log(JSON.stringify({ environment, cleanupVerified: removals.length - cleanup.length,
        cleanupFailures: cleanup.length, correlationId: correlationIds.at(-1) }));
    }
    sdk.destroy();
    lambda?.destroy();
  }
  if (cleanup.length) throw new Error('Acceptance cleanup requires reconciliation');
  if (failure) {
    if (failure.message?.includes('expected') && failure.message.includes('received')) {
      throw new Error(failure.message);
    }
    const reason = failure.cause?.code;
    throw new Error(`Acceptance failed: ${failure.name}${/^[A-Z_0-9]+$/.test(reason ?? '') ? ' ' + reason : ''}`);
  }
  console.log(JSON.stringify(result));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
