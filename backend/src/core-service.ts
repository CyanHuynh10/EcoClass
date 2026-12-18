import { randomUUID } from 'node:crypto';
import type { components } from '../../shared/src/types/openapi.js';
import { listActivity } from './activity-service.js';
import { automationDefaults, sensorConnection } from './automation-policy.js';
import type { CommandWorkItem } from './command-worker.js';
import { demoKey, demoScenarios, projectDemo, queueDemo, readDemo, type DemoRoom, type DemoRun } from './demo-run.js';
import { defaultEnergyPolicy } from './energy-policy.js';
import { EnergyService } from './energy-service.js';
import { activeOverride, overrideDueKey, overrideKey, projectOverride, type OverrideGroup, type OverrideSlot } from './manual-control.js';
import { CoreError, digest, revisionConflict, type CoreStore, type Key, type Table, type Write } from './core-store.js';
import { hasOverlappingOccurrences, hasValidScheduleWindow, schedulesOverlap } from './schedule-overlap.js';

type Schemas = components['schemas'];
type Classroom = Schemas['Classroom'];
type Device = Schemas['Device'];
type Schedule = Schemas['Schedule'];
type ScheduleWrite = Schemas['ScheduleWrite'];
type RecordOf<T> = Key & { payload: T; revision: number; retired: boolean; effectiveAt: string };
type Revisioned = { revision: number };
type Store = Pick<CoreStore, keyof CoreStore>;
type Cursor = { after?: string; roomAfter?: string; room?: string };
type Filters = { scope?: string; cursor?: string; limit?: number };
type Replay<T> = { key: Key; inputHash: string; response?: T };

const operating = 'OPERATING';
const attempts = 5;
const initialSettings: Schemas['Settings'] = {
  absenceGraceMinutes: automationDefaults.graceSeconds / 60,
  frontendPollingSeconds: 5,
  defaultOverrideMinutes: automationDefaults.overrideMinutes,
  sensorHeartbeatSeconds: 15,
  offlineThresholdSeconds: automationDefaults.offlineSeconds,
  ackTimeoutSeconds: automationDefaults.attemptSeconds,
  maxRetries: automationDefaults.maxRetries,
  adminSessionHours: 8,
  scheduledEvaluationMinutes: 1,
  displayTimezone: 'Asia/Ho_Chi_Minh',
  storageTimezone: 'UTC',
  revision: 1,
};

function missing() {
  return new CoreError(404, 'NOT_FOUND', 'Không tìm thấy tài nguyên trong phạm vi yêu cầu.');
}

function keyPart(id: string): string {
  if (Buffer.byteLength(id) > 256 || /[#\x00-\x1f]/u.test(id)) throw missing();
  return id;
}

function scopeOf(scope = operating): string {
  if (scope !== operating) throw missing();
  return scope;
}

function nameOf(name: string): string {
  const normalized = name.trim();
  if (!normalized) throw new CoreError(422, 'INVALID_NAME', 'Tên không được để trống.');
  return normalized;
}

function current(pk: string, prefix: string, id: string): Key {
  return { PK: pk, SK: `${prefix}${keyPart(id)}#CURRENT` };
}

function nextPage(filter: string, cursor?: Cursor): string | null {
  return cursor ? Buffer.from(JSON.stringify({ filter, ...cursor })).toString('base64url') : null;
}

function cursorOf(filter: string, token?: string): Cursor {
  if (token === undefined) return {};
  try {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token)) throw new Error();
    const { filter: stored, after, room, roomAfter } = JSON.parse(Buffer.from(token, 'base64url').toString());
    if (stored !== filter || [after, room, roomAfter].some((value) =>
      value !== undefined && (typeof value !== 'string' || Buffer.byteLength(value) > 1024))) throw new Error();
    return { after, room, roomAfter };
  } catch {
    throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ không khớp bộ lọc.');
  }
}

export class CoreService {
  private readonly energy: EnergyService;

  constructor(
    private readonly store: Store,
    private readonly environment: string,
    private readonly clock = () => new Date(),
    energy?: EnergyService,
  ) {
    this.energy = energy ?? new EnergyService(store, undefined, undefined, environment, defaultEnergyPolicy, clock);
  }

  private classrooms(scope = operating) {
    return `ENV#${this.environment}#SCOPE#${scope}`;
  }

  private roomKey(roomId: string, scope = operating) {
    return current(this.classrooms(scope), 'ROOM#', roomId);
  }

  private devicePartition(roomId: string, scope = operating) {
    return `${this.classrooms(scope)}#ROOM#${keyPart(roomId)}`;
  }

  private schedulePartition(roomId: string, scope = operating) {
    return `SCOPE#${scope}#ROOM#${keyPart(roomId)}`;
  }

  private async record<T>(table: Table, key: Key): Promise<RecordOf<T>> {
    const record = await this.store.get<RecordOf<T>>(table, key);
    if (!record) throw missing();
    return record;
  }

  private async activeRoom(roomId: string) {
    const room = await this.record<Classroom>('Classrooms', this.roomKey(roomId));
    if (!room.payload.active) throw new CoreError(409, 'ROOM_INACTIVE', 'Phòng học không hoạt động.');
  }

  private version<T extends Revisioned>(table: Table, key: Key, payload: T, retired: boolean, previous?: number) {
    const row = { ...key, payload, retired, revision: payload.revision, effectiveAt: this.clock().toISOString() };
    const historyKey = key.SK!.replace(/#CURRENT$/, `#REV#${payload.revision}`);
    return [
      this.store.newItem(table, { ...row, SK: historyKey, isCurrent: false }),
      this.store.replace(table, { ...row, isCurrent: true }, 'revision', previous),
    ];
  }

  private async replay<T>(actor: string, operation: string, key: string, input: unknown): Promise<Replay<T>> {
    const inputHash = digest(input);
    const workKey = { PK: `SCOPE#${operating}#WORK#IDEMPOTENCY#${digest([actor, operation, key])}` };
    const record = await this.store.get<{ inputHash: string; response: T }>('WorkItems', workKey);
    if (record && record.inputHash !== inputHash) {
      throw new CoreError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa đã được dùng với dữ liệu khác.');
    }
    return { key: workKey, inputHash, response: record?.response };
  }

  private saveReplay<T>(replay: Replay<T>, response: T): Write {
    return this.store.newItem('WorkItems', {
      ...replay.key, kind: 'IDEMPOTENCY', inputHash: replay.inputHash, response,
      effectiveAt: this.clock().toISOString(),
    });
  }

  private async page<T>(table: Table, pk: string, prefix: string, filters: Filters) {
    const limit = Math.min(filters.limit ?? 25, 100);
    const filter = digest([table, pk]);
    const cursor = cursorOf(filter, filters.cursor);
    const items: T[] = [];
    let after = cursor.after;
    // Giới hạn số lượt đọc cho mỗi request, kể cả khi phần lớn dòng là lịch sử.
    for (let count = 0; count < 8; count++) {
      const page = await this.store.page<RecordOf<T>>(table, pk, prefix, limit - items.length, after);
      items.push(...page.items.map(({ payload }) => payload));
      after = page.after;
      if (!after || items.length === limit) break;
    }
    return { items, nextCursor: nextPage(filter, after ? { after } : undefined) };
  }

  listClassrooms(filters: Filters = {}) {
    return this.page<Classroom>('Classrooms', this.classrooms(scopeOf(filters.scope)), 'ROOM#', filters);
  }

  async getClassroom(roomId: string, scope?: string) {
    if (scope?.startsWith('DEMO:')) return (await this.demoRoom(scope, roomId)).classroom;
    return (await this.record<Classroom>('Classrooms', this.roomKey(roomId, scopeOf(scope)))).payload;
  }

  private async demoRoom(scope: string, roomId: string) {
    const run = await readDemo(this.store, scope.slice(5), this.environment);
    const room = run.snapshot.find((entry) => entry.roomId === roomId);
    if (!room) throw missing();
    return room;
  }

  async getRoomStatus(roomId: string, requestedScope?: string): Promise<Schemas['RoomStatus']> {
    const scope = requestedScope ?? operating;
    const partition = this.schedulePartition(roomId, scope);
    const sensor = await this.store.get<{ heartbeat?: { sentAt: string }; present?: boolean }>(
      'RoomStates', { PK: `SCOPE#${scope}`, SK: `ROOM#${keyPart(roomId)}` },
    );
    const connection = sensorConnection(sensor?.heartbeat?.sentAt ?? null, this.clock());
    const roomOverride = await this.store.get<OverrideSlot>('WorkItems', overrideKey(scope, roomId));
    let manual = Boolean(activeOverride(undefined, roomOverride, this.clock()));
    const deviceStates: Schemas['DeviceState'][] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listDevices(roomId, { scope, cursor, limit: 100 });
      const states = await Promise.all(page.items.filter((device) => device.active)
        .map(async ({ deviceId }): Promise<Schemas['DeviceState']> => {
          const deviceOverride = await this.store.get<OverrideSlot>('WorkItems', overrideKey(scope, roomId, deviceId));
          manual ||= Boolean(activeOverride(deviceOverride, undefined, this.clock()));
          const state = await this.store.get<Schemas['DeviceState']>(
            'DeviceStates', { PK: partition, SK: `DEVICE#${keyPart(deviceId)}` },
          );
          return {
            deviceId, desired: state?.desired ?? 'UNKNOWN', reported: state?.reported ?? 'UNKNOWN',
            connection: state?.connection ?? 'UNKNOWN', commandStatus: state?.commandStatus ?? null,
            observedAt: state?.observedAt ?? null, generation: state?.generation ?? 0,
          };
        }));
      deviceStates.push(...states);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return {
      roomId, scope, connection, deviceStates,
      presence: connection === 'ONLINE' && sensor?.present !== undefined
        ? sensor.present ? 'PRESENT' : 'ABSENT' : 'UNKNOWN',
      controlMode: manual ? 'MANUAL_OVERRIDE' : connection === 'OFFLINE' ? 'SCHEDULE_FALLBACK' : 'AUTOMATIC',
      warningCodes: connection === 'OFFLINE' ? ['SENSOR_OFFLINE'] : [],
    };
  }

  private settingsKey(): Key {
    return { PK: `ENV#${this.environment}`, SK: 'CONFIG#CURRENT' };
  }

  async getSettings(): Promise<Schemas['Settings']> {
    const row = await this.store.get<RecordOf<Schemas['Settings']>>('SystemConfig', this.settingsKey());
    return row?.payload ?? initialSettings;
  }

  listScenarios(filters: Filters) {
    const filter = digest(demoScenarios.map(({ scenarioId }) => scenarioId));
    const position = cursorOf(filter, filters.cursor);
    const index = position.after === undefined ? 0 : demoScenarios.findIndex(({ scenarioId }) => scenarioId === position.after) + 1;
    if (position.after !== undefined && index === 0) throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ không hợp lệ.');
    const items = demoScenarios.slice(index, index + (filters.limit ?? 25));
    return { items, nextCursor: index + items.length < demoScenarios.length
      ? nextPage(filter, { after: items.at(-1)?.scenarioId }) : null };
  }

  async startDemo(input: Schemas['SimulationStart'], actor: string, token: string, correlationId: string) {
    if (!demoScenarios.some(({ scenarioId }) => scenarioId === input.scenarioId)) throw missing();
    const speed = input.speed ?? 1;
    const replay = await this.replay<string>(actor, 'startDemo', token, { ...input, speed });
    if (replay.response) return this.getDemo(replay.response);
    const runId = randomUUID();
    const scope = `DEMO:${runId}`;
    const snapshot: DemoRoom[] = [];
    for (const sourceRoomId of input.roomIds) {
      const source = await this.getClassroom(sourceRoomId);
      if (!source.active) throw missing();
      const roomId = randomUUID();
      const devices: Device[] = [];
      const schedules: Schedule[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.listDevices(sourceRoomId, { cursor, limit: 100 });
        devices.push(...page.items.filter((device) => device.active).map((device) => ({ ...device, roomId })));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      do {
        const page = await this.listSchedules({ roomId: sourceRoomId, cursor, limit: 100 });
        schedules.push(...page.items.map((schedule) => ({ ...schedule, roomId, scope })));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      snapshot.push({ sourceRoomId, roomId, classroom: { ...source, roomId }, devices, schedules });
    }
    const view: Schemas['SimulationRun'] = {
      runId, scope, scenarioId: input.scenarioId, speed, state: 'PENDING', simulatedAt: null, correlationId,
      rooms: snapshot.map(({ roomId, sourceRoomId }) => ({ roomId, sourceRoomId })),
    };
    const run = queueDemo({
      ...demoKey(runId), env: this.environment, view, snapshot, revision: 1,
      settings: await this.getSettings(), pending: {}, generations: {},
    }, view.rooms.map(({ roomId }) => roomId), { action: 'START' }, correlationId);
    if (Buffer.byteLength(JSON.stringify(run)) > 380 * 1024) {
      throw new CoreError(422, 'SNAPSHOT_TOO_LARGE', 'Snapshot vượt kích thước lưu trữ của một lần demo.');
    }
    if (!(await this.store.commit([this.store.newItem('WorkItems', run), this.saveReplay(replay, runId)]))) {
      const concurrent = await this.replay<string>(actor, 'startDemo', token, { ...input, speed });
      if (concurrent.response) return this.getDemo(concurrent.response);
      throw revisionConflict();
    }
    return view;
  }

  async getDemo(runId: string) {
    return projectDemo(await readDemo(this.store, runId, this.environment), this.clock());
  }

  async updateDemo(runId: string, presence: Schemas['SimulationPresence'] | undefined, actor: string, token: string, correlationId: string) {
    const operation = presence ? 'demoPresence' : 'stopDemo';
    const replay = await this.replay<string>(actor, operation, token, { runId, presence });
    if (replay.response) return this.getDemo(replay.response);
    const run = await readDemo(this.store, runId, this.environment);
    if (presence && !run.view.rooms.some(({ roomId }) => roomId === presence.roomId)) throw missing();
    if (presence ? run.view.state !== 'RUNNING' : !['RUNNING', 'PENDING'].includes(run.view.state)) {
      throw new CoreError(409, 'SIMULATION_STATE_CONFLICT', 'Trạng thái demo đã thay đổi.');
    }
    const now = this.clock();
    const ready = { ...run, revision: run.revision + 1, view: { ...run.view, correlationId } };
    const stopRooms = ready.view.rooms.filter(({ roomId }) => run.view.state === 'RUNNING'
      || !run.pending[roomId] || run.pending[roomId].firstSentAt).map(({ roomId }) => roomId);
    const next = presence
      ? queueDemo(ready, [presence.roomId], { action: 'SET_PRESENCE', present: presence.present }, correlationId)
      : queueDemo({
        ...ready, pending: {}, endedAt: now.toISOString(),
        view: { ...ready.view, state: stopRooms.length ? 'STOPPING' : 'STOPPED' },
      }, stopRooms, { action: 'STOP' }, correlationId);
    if (!(await this.store.commit([
      this.store.replace('WorkItems', next, 'revision', run.revision), this.saveReplay(replay, runId),
    ]))) {
      const concurrent = await this.replay<string>(actor, operation, token, { runId, presence });
      if (concurrent.response) return this.getDemo(concurrent.response);
      throw revisionConflict();
    }
    return projectDemo(next, now);
  }

  async listActivity(filters: Parameters<typeof listActivity>[1], alerts: boolean) {
    if (filters.scope?.startsWith('DEMO:')) await readDemo(this.store, filters.scope.slice(5), this.environment);
    return listActivity(this.store, filters, alerts, this.clock());
  }

  async getCommand(commandId: string, requestedScope?: string): Promise<Schemas['Command']> {
    const scope = requestedScope ?? operating;
    if (scope.startsWith('DEMO:')) await readDemo(this.store, scope.slice(5), this.environment);
    else scopeOf(scope);
    const command = await this.store.get<CommandWorkItem | OverrideGroup>('WorkItems', {
      PK: `SCOPE#${scope}#WORK#${keyPart(commandId)}`,
    });
    if (command?.kind === 'OVERRIDE_GROUP') return projectOverride(this.store, command);
    if (command?.kind !== 'DEVICE_COMMAND') throw missing();
    return {
      commandId, roomId: command.roomId, scope, correlationId: command.correlationId,
      overrideId: null, overrideExpiresAt: null, status: command.status, createdAt: command.issuedAt,
      deadlineAt: command.status === 'PENDING' && command.phase === 'WAIT' ? command.dueAt : null,
      devices: [{
        deviceId: command.deviceId, commandId, generation: command.generation, status: command.status,
        attempt: command.attempt, reported: command.finalReported ?? 'UNKNOWN',
      }],
    };
  }

  async changeOverride(
    roomId: string, deviceId: string | undefined, input: Schemas['OverrideWrite'] | Schemas['OverrideCancel'],
    actor: string, token: string, correlationId: string,
  ) {
    const { scope } = input;
    if (scope.startsWith('DEMO:')) {
      const run = await readDemo(this.store, scope.slice(5), this.environment);
      if (run.view.state !== 'RUNNING' || !run.snapshot.some((room) => room.roomId === roomId)) throw missing();
    } else scopeOf(scope);
    keyPart(roomId);
    if (deviceId) keyPart(deviceId);
    const cancel = 'overrideId' in input;
    const replay = await this.replay<string>(actor, cancel ? 'cancelOverride' : 'createOverride', token, { roomId, deviceId, input });
    if (replay.response) return this.getCommand(replay.response, scope);
    if (scope === operating) await this.activeRoom(roomId);
    const key = overrideKey(scope, roomId, deviceId);
    const previous = await this.store.get<OverrideSlot>('WorkItems', key);
    const now = this.clock();
    if (cancel && (previous?.overrideId !== input.overrideId || !activeOverride(previous, undefined, now))) throw missing();
    const targets: OverrideGroup['targets'] = [];
    if (deviceId) {
      if (!(await this.getDevice(roomId, deviceId, scope)).active) throw missing();
      targets.push({ deviceId });
    } else {
      let cursor: string | undefined;
      do {
        const page = await this.listDevices(roomId, { scope, cursor, limit: 100 });
        targets.push(...page.items.filter((device) => device.active).map((device) => ({ deviceId: device.deviceId })));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    }
    if (!targets.length) throw new CoreError(422, 'NO_ACTIVE_DEVICES', 'Phòng chưa có thiết bị hoạt động.');
    const commandId = randomUUID();
    const createdAt = now.toISOString();
    const expiresAt = cancel ? null : new Date(now.getTime()
      + (input.durationMinutes ?? (await this.getSettings()).defaultOverrideMinutes) * 60_000).toISOString();
    const overrideId = cancel ? input.overrideId : commandId;
    const group: OverrideGroup = {
      PK: `SCOPE#${scope}#WORK#${commandId}`, kind: 'OVERRIDE_GROUP', revision: 1, scope,
      roomId, commandId, correlationId, overrideId, expiresAt, createdAt, targets,
      GSI1PK: overrideDueKey(scope, roomId), GSI1SK: `AT#${createdAt}#WORK#${commandId}`,
    };
    const slot: OverrideSlot = {
      ...key, revision: (previous?.revision ?? 0) + 1, overrideId,
      cancelled: cancel, state: cancel ? previous!.state : input.desired, expiresAt: expiresAt ?? createdAt,
    };
    if (!(await this.store.commit([
      this.store.replace('WorkItems', slot, 'revision', previous?.revision),
      this.store.newItem('WorkItems', group),
      this.saveReplay(replay, commandId),
    ]))) {
      const concurrent = await this.replay<string>(actor, cancel ? 'cancelOverride' : 'createOverride', token, { roomId, deviceId, input });
      if (concurrent.response) return this.getCommand(concurrent.response, scope);
      throw revisionConflict();
    }
    return projectOverride(this.store, group);
  }

  async updateSettings(input: Schemas['SettingsUpdate']): Promise<Schemas['Settings']> {
    if (input.absenceGraceMinutes !== undefined && !Number.isSafeInteger(input.absenceGraceMinutes)) {
      throw new CoreError(422, 'INVALID_GRACE', 'Số phút chờ vượt giới hạn số nguyên.');
    }
    const key = this.settingsKey();
    const row = await this.store.get<RecordOf<Schemas['Settings']>>('SystemConfig', key);
    const currentSettings = row?.payload ?? initialSettings;
    if (input.expectedRevision !== currentSettings.revision) throw revisionConflict();
    if (input.absenceGraceMinutes === undefined && input.defaultOverrideMinutes === undefined) {
      throw new CoreError(422, 'EMPTY_SETTINGS_UPDATE', 'Thiếu thông số cần cập nhật.');
    }
    const payload = {
      ...currentSettings,
      absenceGraceMinutes: input.absenceGraceMinutes ?? currentSettings.absenceGraceMinutes,
      defaultOverrideMinutes: input.defaultOverrideMinutes ?? currentSettings.defaultOverrideMinutes,
      revision: currentSettings.revision + 1,
    };
    const record = { ...key, payload, revision: payload.revision, effectiveAt: this.clock().toISOString() };
    if (!(await this.store.commit([
      this.store.replace('SystemConfig', record, 'revision', row?.revision),
      this.store.newItem('SystemConfig', { ...record, SK: `CONFIG#REV#${payload.revision}` }),
    ]))) throw revisionConflict();
    return payload;
  }

  async listDevices(roomId: string, filters: Filters = {}) {
    if (filters.scope?.startsWith('DEMO:')) {
      const room = await this.demoRoom(filters.scope, roomId);
      const filter = digest(['demo-devices', filters.scope, roomId]);
      const position = cursorOf(filter, filters.cursor);
      const index = position.after === undefined ? 0 : room.devices.findIndex((device) => device.deviceId === position.after) + 1;
      if (position.after !== undefined && index === 0) throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ không hợp lệ.');
      const items = room.devices.slice(index, index + Math.min(filters.limit ?? 25, 100));
      return { items, nextCursor: index + items.length < room.devices.length
        ? nextPage(filter, { after: items.at(-1)?.deviceId }) : null };
    }
    const scope = scopeOf(filters.scope);
    await this.getClassroom(roomId, scope);
    return this.page<Device>('Devices', this.devicePartition(roomId, scope), 'DEVICE#', filters);
  }

  async getDevice(roomId: string, deviceId: string, scope?: string) {
    if (scope?.startsWith('DEMO:')) {
      const device = (await this.demoRoom(scope, roomId)).devices.find((item) => item.deviceId === deviceId);
      if (!device) throw missing();
      return device;
    }
    const partition = this.devicePartition(roomId, scopeOf(scope));
    const key = current(partition, 'DEVICE#', deviceId);
    return (await this.record<Device>('Devices', key)).payload;
  }

  private async create<T extends Revisioned>(
    table: Table, key: Key, payload: T, actor: string, operation: string,
    token: string, input: unknown, roomId?: string,
  ): Promise<T> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const replay = await this.replay<T>(actor, operation, token, input);
      if (replay.response) return replay.response;
      const writes = this.version(table, key, payload, false);
      if (roomId) {
        await this.activeRoom(roomId);
        writes.push(this.store.checkActiveRoom(this.roomKey(roomId)));
      }
      if (await this.store.commit([...writes, this.saveReplay(replay, payload)])) return payload;
    }
    throw revisionConflict();
  }

  createClassroom(input: Schemas['RoomWrite'], actor: string, token: string) {
    const roomId = randomUUID();
    const payload = { roomId, name: nameOf(input.name), description: input.description ?? '',
      active: input.active ?? true, revision: 1 };
    return this.create('Classrooms', this.roomKey(roomId), payload, actor, 'createClassroom', token, input);
  }

  async seedSampleClassrooms() {
    const seeded: string[] = [];
    for (const number of [1, 2, 3]) {
      const roomId = `sample-room-0${number}`;
      const key = this.roomKey(roomId);
      const payload = { roomId, name: `Phòng mẫu 0${number}`,
        description: 'Dữ liệu mẫu EcoClass (giả lập).', active: true, revision: 1 };
      if (await this.store.get<unknown>('Classrooms', key)) continue;
      if (await this.store.commit(this.version('Classrooms', key, payload, false))) seeded.push(roomId);
      else if (!await this.store.get<unknown>('Classrooms', key)) throw revisionConflict();
    }
    return seeded;
  }

  createDevice(roomId: string, input: Schemas['DeviceWrite'], actor: string, token: string) {
    const deviceId = randomUUID();
    const payload = { roomId, deviceId, name: nameOf(input.name), ratedPowerW: input.ratedPowerW,
      active: input.active ?? true, revision: 1 };
    const key = current(this.devicePartition(roomId), 'DEVICE#', deviceId);
    return this.create('Devices', key, payload, actor, 'createDevice', token, [roomId, input], roomId);
  }

  private async revise<T extends Revisioned & { active: boolean }>(
    table: Table, key: Key, expected: number, update?: Partial<T>, roomId?: string,
  ) {
    const previous = await this.record<T>(table, key);
    if (previous.revision !== expected || previous.retired) throw revisionConflict();
    const payload = { ...previous.payload, ...update, revision: expected + 1 };
    if (!update) payload.active = false;
    const writes = this.version(table, key, payload, !update, expected);
    if (roomId && update) {
      await this.activeRoom(roomId);
      writes.push(this.store.checkActiveRoom(this.roomKey(roomId)));
    }
    if (!await this.store.commit(writes)) throw revisionConflict();
    return payload;
  }

  updateClassroom(roomId: string, input: Schemas['RoomUpdate']) {
    const { expectedRevision, name, ...rest } = input;
    return this.revise<Classroom>('Classrooms', this.roomKey(roomId), expectedRevision, { ...rest, name: nameOf(name) });
  }

  retireClassroom(roomId: string, expected: number) {
    return this.revise<Classroom>('Classrooms', this.roomKey(roomId), expected);
  }

  updateDevice(roomId: string, deviceId: string, input: Schemas['DeviceUpdate']) {
    const { expectedRevision, name, ...rest } = input;
    const key = current(this.devicePartition(roomId), 'DEVICE#', deviceId);
    return this.revise<Device>('Devices', key, expectedRevision, { ...rest, name: nameOf(name) }, roomId);
  }

  retireDevice(roomId: string, deviceId: string, expected: number) {
    const key = current(this.devicePartition(roomId), 'DEVICE#', deviceId);
    return this.revise<Device>('Devices', key, expected);
  }

  async getSchedule(roomId: string, scheduleId: string, scope?: string) {
    const key = current(this.schedulePartition(roomId, scopeOf(scope)), 'SCHED#', scheduleId);
    return (await this.record<Schedule>('Schedules', key)).payload;
  }

  async listSchedules(filters: Filters & { roomId?: string } = {}) {
    const scope = scopeOf(filters.scope);
    if (filters.roomId) {
      await this.getClassroom(filters.roomId, scope);
      return this.page<Schedule>('Schedules', this.schedulePartition(filters.roomId), 'SCHED#', filters);
    }
    const filter = digest(['allSchedules', this.classrooms(scope)]);
    let { after, room, roomAfter } = cursorOf(filter, filters.cursor);
    const limit = Math.min(filters.limit ?? 25, 100);
    const items: Schedule[] = [];
    for (let read = 0; read < 12 && items.length < limit; read++) {
      if (!room) {
        const rooms = await this.store.page<RecordOf<Classroom>>(
          'Classrooms', this.classrooms(scope), 'ROOM#', 1, roomAfter,
        );
        const nextRoom = rooms.items[0];
        if (!nextRoom && !rooms.after) return { items, nextCursor: null };
        roomAfter = nextRoom?.SK ?? rooms.after;
        room = nextRoom?.payload.roomId;
        continue;
      }
      const schedules = await this.store.page<RecordOf<Schedule>>(
        'Schedules', this.schedulePartition(room, scope), 'SCHED#', limit - items.length, after,
      );
      items.push(...schedules.items.map(({ payload }) => payload));
      after = schedules.after;
      if (!after) room = undefined;
    }
    return { items, nextCursor: nextPage(filter, { after, room, roomAfter }) };
  }

  private async overlaps(pk: string, schedule: Schedule, guard?: number): Promise<boolean | undefined> {
    if (!schedule.schedule.enabled) return false;
    let after: string | undefined;
    let overlap = hasOverlappingOccurrences(schedule.schedule);
    while (!overlap) {
      const page = await this.store.page<RecordOf<Schedule>>('Schedules', pk, 'SCHED#', 100, after);
      overlap = page.items.some(({ payload }) => payload.scheduleId !== schedule.scheduleId
        && schedulesOverlap(payload.schedule, schedule.schedule));
      after = page.after;
      if (!after) break;
    }
    const latest = await this.store.get<{ scheduleRevision: number }>('Schedules', { PK: pk, SK: 'META' });
    return latest?.scheduleRevision === guard ? overlap : undefined;
  }

  private async writeSchedule(
    roomId: string, scheduleId: string, schedule?: ScheduleWrite, expected?: number,
    creation?: { actor: string; token: string },
  ): Promise<Schedule> {
    const pk = this.schedulePartition(roomId);
    const key = current(pk, 'SCHED#', scheduleId);
    const meta = { PK: pk, SK: 'META' };
    for (let attempt = 0; attempt < attempts; attempt++) {
      const replay = creation && await this.replay<Schedule>(
        creation.actor, 'createSchedule', creation.token, [roomId, schedule],
      );
      if (replay?.response) return replay.response;
      const guard = (await this.store.get<{ scheduleRevision: number }>('Schedules', meta))?.scheduleRevision;
      const previous = !creation ? await this.record<Schedule>('Schedules', key) : undefined;
      if (previous && (previous.revision !== expected || previous.retired)) throw revisionConflict();
      const content = schedule ? { ...schedule, name: nameOf(schedule.name) }
        : { ...previous!.payload.schedule, enabled: false };
      if (schedule) {
        await this.activeRoom(roomId);
        if (!hasValidScheduleWindow(content)) {
          throw new CoreError(422, 'INVALID_SCHEDULE', 'Khoảng thời gian lịch không hợp lệ.');
        }
      }
      const payload = { roomId, scheduleId, scope: operating, revision: (expected ?? 0) + 1, schedule: content };
      const overlap = await this.overlaps(pk, payload, guard);
      if (overlap === undefined) continue;
      if (overlap) {
        if (creation) {
          const committed = await this.replay<Schedule>(
            creation.actor, 'createSchedule', creation.token, [roomId, schedule],
          );
          if (committed.response) return committed.response;
        }
        throw new CoreError(409, 'SCHEDULE_OVERLAP', 'Lịch giao với một tiết trong cùng phòng.');
      }
      const writes = this.version('Schedules', key, payload, !schedule, expected);
      writes.push(this.store.replace('Schedules', { ...meta, scheduleRevision: (guard ?? 0) + 1 },
        'scheduleRevision', guard));
      if (schedule) writes.push(this.store.checkActiveRoom(this.roomKey(roomId)));
      if (replay) writes.push(this.saveReplay(replay, payload));
      if (await this.store.commit(writes)) return payload;
    }
    throw revisionConflict();
  }

  createSchedule(roomId: string, input: ScheduleWrite, actor: string, token: string) {
    return this.writeSchedule(roomId, randomUUID(), input, undefined, { actor, token });
  }

  updateSchedule(roomId: string, scheduleId: string, input: Schemas['ScheduleUpdate']) {
    return this.writeSchedule(roomId, scheduleId, input.schedule, input.expectedRevision);
  }

  cancelSchedule(roomId: string, scheduleId: string, expected: number) {
    return this.writeSchedule(roomId, scheduleId, undefined, expected);
  }

  private async listRoomStatuses(scope: string): Promise<Schemas['RoomStatus'][]> {
    if (scope.startsWith('DEMO:')) {
      const run = await readDemo(this.store, scope.slice(5), this.environment);
      return Promise.all(run.snapshot.map(({ roomId }) => this.getRoomStatus(roomId, scope)));
    }
    const roomIds: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listClassrooms({ scope, cursor, limit: 100 });
      roomIds.push(...page.items.filter((room) => room.active).map((room) => room.roomId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return Promise.all(roomIds.map((roomId) => this.getRoomStatus(roomId, scope)));
  }

  getDashboard(filters: { scope?: string; from?: string; to?: string }, correlationId: string) {
    return this.energy.getDashboard(filters, correlationId, (scope) => this.listRoomStatuses(scope));
  }

  createEnergyReport(input: Schemas['ReportQuery'], actor: string, token: string, correlationId: string) {
    return this.energy.createEnergyReport(input, actor, token, correlationId);
  }

  getEnergyReportJob(jobId: string, scope?: string) {
    return this.energy.getEnergyReportJob(jobId, scope);
  }

  getEnergyResult(jobId: string, filters: { scope?: string; cursor?: string; limit?: number }, correlationId: string) {
    return this.energy.getEnergyResult(jobId, filters, correlationId);
  }

  downloadEnergyCsv(jobId: string, scope?: string) {
    return this.energy.downloadEnergyCsv(jobId, scope);
  }
}
