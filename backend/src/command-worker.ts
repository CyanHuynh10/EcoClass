import { randomUUID } from 'node:crypto';
import type { components } from '../../shared/src/types/openapi.js';
import type { CommandAckEvent, DesiredDevice, ReportedDevice, ShadowPatch } from '../../shared/src/types/mqtt.js';
import { activityItem } from './activity-service.js';
import { automationDefaults } from './automation-policy.js';
import { CoreStore, digest, type Write } from './core-store.js';
import { activeOverride, overrideKey, type OverrideSlot } from './manual-control.js';

type Schemas = components['schemas'];
type Attempt = DesiredDevice['attempt'];
type State = Schemas['DeviceState'] & { PK: string; SK: string; revision: number; commandId?: string };
type Phase = 'SEND' | 'WAIT';
export type CommandWorkItem = {
  PK: string; revision: number; commandId: string; roomId: string; deviceId: string;
  kind: 'DEVICE_COMMAND'; finalReported?: Schemas['ResourceState'];
  overrideId?: string;
  power?: { ratedPowerW: number; revision: number };
  status: Schemas['CommandStatus']; generation: number; requestedState: Schemas['DesiredState'];
  correlationId: string; attempt: Attempt; phase: Phase; dueAt: string; issuedAt: string;
  GSI1PK?: string; GSI1SK?: string;
};
type Job = CommandWorkItem;
type WorkMessage = { commandId: string; generation: number; attempt: Attempt; phase: Phase };
type Shadow = {
  version?: number;
  state?: { desired?: { devices?: Record<string, DesiredDevice> }; reported?: { devices?: Record<string, ReportedDevice> } };
};

interface CommandTransport {
  enqueue(message: WorkMessage, delaySeconds: number): Promise<void>;
  read(): Promise<Shadow>;
  update(patch: ShadowPatch): Promise<void>;
}

export class CommandWorker {
  constructor(
    private readonly store: CoreStore,
    private readonly transport: CommandTransport,
    private readonly scope: string,
    private readonly roomId: string,
    private readonly clock = () => new Date(),
  ) {}

  private dueKey() {
    return `SCOPE#${this.scope}#DUE#COMMAND#ROOM#${this.roomId}`;
  }

  private commandKey(id: string) {
    return { PK: `SCOPE#${this.scope}#WORK#${id}` };
  }

  private deviceKey(id: string) {
    return { PK: `SCOPE#${this.scope}#ROOM#${this.roomId}`, SK: `DEVICE#${id}` };
  }

  private move(job: Job, phase: Phase, attempt: Attempt, dueAt: string): Job {
    return {
      ...job, phase, attempt, dueAt, revision: job.revision + 1,
      GSI1PK: this.dueKey(), GSI1SK: `AT#${dueAt}#WORK#${job.commandId}`,
    };
  }

  private end(job: Job, status: Job['status']): Job {
    const ended = { ...job, status, revision: job.revision + 1 };
    delete ended.GSI1PK;
    delete ended.GSI1SK;
    return ended;
  }

  private enqueue(job: Job) {
    return this.transport.enqueue({
      commandId: job.commandId, generation: job.generation, attempt: job.attempt, phase: job.phase,
    }, Math.max(0, Math.ceil((Date.parse(job.dueAt) - this.clock().getTime()) / 1000)));
  }

  async request(deviceId: string, state: Schemas['DesiredState'], correlationId: string,
    guards: Write[] = [], power?: Job['power'], overrideId?: string,
  ) {
    const key = this.deviceKey(deviceId);
    const current = await this.store.get<State>('DeviceStates', key);
    const previous = current?.commandId
      ? await this.store.get<Job>('WorkItems', this.commandKey(current.commandId)) : undefined;
    if (previous?.status === 'PENDING' && previous.requestedState === state && previous.overrideId === overrideId) return previous;
    if (current?.desired === state && (previous?.status === 'ERROR' || previous?.status === 'TIMED_OUT')
      && previous.requestedState === state && previous.overrideId === overrideId) return previous;
    const supersede = previous?.status === 'PENDING';
    if (current?.reported === state) {
      if (supersede && !(await this.store.commit([
        this.store.replace('WorkItems', this.end(previous, 'SUPERSEDED'), 'revision', previous.revision),
        this.store.replace('DeviceStates', { ...current, desired: state, commandStatus: null,
          revision: current.revision + 1 }, 'revision', current.revision),
        ...guards,
      ]))) throw new Error('Command inputs changed concurrently');
      return null;
    }
    const commandId = randomUUID();
    const now = this.clock().toISOString();
    const generation = (current?.generation ?? 0) + 1;
    const job = this.move({
      ...this.commandKey(commandId), revision: 0, commandId, deviceId, roomId: this.roomId,
      kind: 'DEVICE_COMMAND',
      ...(power ? { power } : {}),
      ...(overrideId ? { overrideId } : {}),
      status: 'PENDING', generation, requestedState: state, correlationId,
      attempt: 0, phase: 'SEND', dueAt: now, issuedAt: now,
    }, 'SEND', 0, now);
    const next: State = {
      ...key, deviceId, generation, commandId, desired: state,
      reported: current?.reported ?? 'UNKNOWN', observedAt: current?.observedAt ?? null,
      connection: current?.connection ?? 'UNKNOWN', commandStatus: 'PENDING',
      revision: (current?.revision ?? 0) + 1,
    };
    const writes = [
      this.store.replace('DeviceStates', next, 'revision', current?.revision),
      this.store.newItem('WorkItems', job),
    ];
    if (supersede) writes.push(this.store.replace('WorkItems', this.end(previous, 'SUPERSEDED'), 'revision', previous.revision));
    if (!(await this.store.commit([...writes, ...guards]))) throw new Error('Command inputs changed concurrently');
    // DueIndex giữ việc gửi lại nếu Lambda dừng trước khi SQS nhận thông báo.
    await this.enqueue(job);
    return job;
  }

  async recover() {
    const jobs = await this.store.due<Job>(this.dueKey(), this.clock().toISOString());
    await Promise.all(jobs.map((job) => this.enqueue(job)));
  }

  async retire(deviceId: string, businessTime?: (wallTime: Date) => Date) {
    const state = await this.store.get<State>('DeviceStates', this.deviceKey(deviceId));
    if (!state) return;
    if (state.desired !== 'UNKNOWN') {
      const job = state.commandId ? await this.store.get<Job>('WorkItems', this.commandKey(state.commandId)) : undefined;
      const now = this.clock();
      const nowIso = now.toISOString();
      const next: State = {
        ...state, desired: 'UNKNOWN', reported: 'UNKNOWN', observedAt: null, revision: state.revision + 1,
      };
      const writes = [];
      if (job?.status === 'PENDING') {
        next.commandStatus = 'SUPERSEDED';
        writes.push(this.store.replace('WorkItems', this.end(job, 'SUPERSEDED'), 'revision', job.revision));
      }
      // Ghi dấu chuyển trạng thái UNKNOWN khi ngừng sử dụng thiết bị để giữ lịch sử trước mốc retire.
      writes.push(this.store.newItem('ActivityLogs', {
        ...activityItem({
          eventId: digest([this.roomId, deviceId, state.revision, 'RETIRED']),
          correlationId: job?.correlationId ?? digest([this.roomId, deviceId, state.revision]),
          scope: this.scope, roomId: this.roomId, occurredAt: nowIso,
          category: 'COMMAND', severity: 'INFO', message: `Thiết bị ${deviceId} đã ngừng sử dụng.`,
        }),
        deviceId, reported: 'UNKNOWN', previousReported: state.reported, quality: 'UNKNOWN',
        receivedAt: nowIso, businessObservedAt: (businessTime ? businessTime(now) : now).toISOString(),
        kind: 'REPORTED_TRANSITION', generation: state.generation,
      }));
      writes.push(this.store.replace('DeviceStates', next, 'revision', state.revision));
      if (!(await this.store.commit(writes))) throw new Error('Device changed during retirement');
    }
    const shadow = await this.transport.read();
    if (shadow.state?.desired?.devices?.[deviceId] || shadow.state?.reported?.devices?.[deviceId]) {
      await this.transport.update({
        version: shadow.version, state: {
          desired: { devices: { [deviceId]: null } }, reported: { devices: { [deviceId]: null } },
        },
      });
    }
  }

  async process(message: WorkMessage, businessTime?: (wallTime: Date) => Date) {
    const job = await this.store.get<Job>('WorkItems', this.commandKey(message.commandId));
    if (job?.status !== 'PENDING' || job.roomId !== this.roomId || job.generation !== message.generation
      || job.attempt !== message.attempt || job.phase !== message.phase) return;
    const now = this.clock().getTime();
    if (Date.parse(job.dueAt) > now) {
      await this.enqueue(job);
      return;
    }
    const state = await this.store.get<State>('DeviceStates', this.deviceKey(job.deviceId));
    if (!state || state.commandId !== job.commandId || state.generation !== job.generation) return;
    const deviceOverrideKey = overrideKey(this.scope, this.roomId, job.deviceId);
    const roomOverrideKey = overrideKey(this.scope, this.roomId);
    const [deviceOverride, roomOverride] = await Promise.all([
      this.store.get<OverrideSlot>('WorkItems', deviceOverrideKey),
      this.store.get<OverrideSlot>('WorkItems', roomOverrideKey),
    ]);
    if (activeOverride(deviceOverride, roomOverride, this.clock())?.overrideId !== job.overrideId) {
      await this.finish(job, state, 'SUPERSEDED');
      return;
    }
    if (job.phase === 'WAIT') {
      if (job.attempt === automationDefaults.maxRetries) {
        await this.finish(job, state, 'TIMED_OUT', undefined, businessTime);
        return;
      }
      const next = this.move(job, 'SEND', (job.attempt + 1) as Attempt, new Date(now).toISOString());
      if (await this.store.commit([this.store.replace('WorkItems', next, 'revision', job.revision)])) {
        await this.enqueue(next);
      }
      return;
    }
    const deadline = new Date(now + automationDefaults.attemptSeconds * 1000).toISOString();
    const claimed = this.move(job, 'WAIT', job.attempt, deadline);
    if (!(await this.store.commit([
      this.store.replace('WorkItems', claimed, 'revision', job.revision),
      this.store.checkRevision('WorkItems', deviceOverrideKey, 'revision', deviceOverride?.revision),
      this.store.checkRevision('WorkItems', roomOverrideKey, 'revision', roomOverride?.revision),
    ]))) return;
    try {
      const shadow = await this.transport.read();
      const desired = shadow.state?.desired?.devices?.[job.deviceId];
      if (desired && (desired.generation > job.generation
        || (desired.generation === job.generation && desired.attempt > job.attempt))) return;
      const live = await this.store.get<Job>('WorkItems', this.commandKey(job.commandId));
      if (live?.status !== 'PENDING' || live.revision !== claimed.revision || this.clock().getTime() >= Date.parse(deadline)) return;
      await this.transport.update({
        version: shadow.version,
        state: { desired: { devices: { [job.deviceId]: {
          state: job.requestedState, commandId: job.commandId, generation: job.generation,
          attempt: job.attempt, expiresAt: deadline, correlationId: job.correlationId,
        } } } },
      });
    } finally {
      await this.enqueue(claimed);
    }
  }

  private async finish(
    job: Job, state: State, status: Job['status'], reported?: ReportedDevice,
    businessTime?: (wallTime: Date) => Date,
  ) {
    const next: State = { ...state, commandStatus: status, revision: state.revision + 1 };
    const writes = [];
    const now = this.clock();
    const nowIso = now.toISOString();
    if (reported) {
      next.reported = reported.state;
      next.observedAt = reported.observedAt;
      const correlationId = job.correlationId;
      const observedDate = new Date(reported.observedAt);
      const time = observedDate.toISOString();
      const eventId = digest([job.commandId, 'reported']);
      writes.push(this.store.newItem('ActivityLogs', {
        ...activityItem({ eventId, correlationId, scope: this.scope, roomId: this.roomId,
          occurredAt: time, category: 'COMMAND', severity: 'INFO', message: `Thiết bị ${job.deviceId} xác nhận ${reported.state}.` }),
        deviceId: job.deviceId, reported: reported.state, previousReported: state.reported, quality: 'COMPLETE',
        receivedAt: nowIso, businessObservedAt: (businessTime ? businessTime(observedDate) : observedDate).toISOString(),
        kind: 'REPORTED_TRANSITION', generation: job.generation,
        ...(job.power ? { ratedPowerW: job.power.ratedPowerW, powerRevision: job.power.revision } : {}),
      }));
    } else if (status === 'TIMED_OUT' || status === 'ERROR') {
      // Lệnh hết hạn hoặc lỗi khiến trạng thái xác nhận không còn đảm bảo.
      writes.push(this.store.newItem('ActivityLogs', {
        ...activityItem({
          eventId: digest([job.commandId, status]), correlationId: job.correlationId,
          scope: this.scope, roomId: this.roomId, occurredAt: nowIso,
          category: 'COMMAND', severity: 'ERROR',
          message: status === 'TIMED_OUT' ? `Hết hạn xác nhận thiết bị ${job.deviceId}.` : `Thiết bị ${job.deviceId} báo lỗi lệnh.`,
        }),
        deviceId: job.deviceId, reported: 'UNKNOWN', previousReported: state.reported, quality: 'UNKNOWN',
        receivedAt: nowIso, businessObservedAt: (businessTime ? businessTime(now) : now).toISOString(),
        kind: 'REPORTED_TRANSITION', generation: job.generation,
      }));
    }
    return this.store.commit([
      ...writes, this.store.replace('WorkItems', { ...this.end(job, status), finalReported: next.reported },
        'revision', job.revision),
      this.store.replace('DeviceStates', next, 'revision', state.revision),
    ]);
  }

  async acknowledge(event: Extract<CommandAckEvent, { target: 'DEVICE' }>, businessTime?: (wallTime: Date) => Date) {
    const job = await this.store.get<Job>('WorkItems', this.commandKey(event.commandId));
    if (job?.status !== 'PENDING' || job.roomId !== this.roomId || job.deviceId !== event.deviceId
      || job.generation !== event.generation || job.attempt < event.attempt
      || job.correlationId !== event.correlationId) return false;
    const state = await this.store.get<State>('DeviceStates', this.deviceKey(event.deviceId));
    if (!state || state.commandId !== job.commandId || state.generation !== job.generation) return false;
    if (event.status === 'FAILED') {
      return job.phase === 'WAIT' && event.attempt === job.attempt && this.finish(job, state, 'ERROR', undefined, businessTime);
    }
    if (event.reported !== job.requestedState) return false;
    const shadow = await this.transport.read();
    const reported = shadow.state?.reported?.devices?.[event.deviceId];
    if (!reported || shadow.version === undefined || shadow.version < event.shadowVersion
      || reported.commandId !== job.commandId || reported.generation !== job.generation
      || reported.state !== job.requestedState || reported.attempt < event.attempt
      || reported.correlationId !== job.correlationId
      || !Number.isFinite(Date.parse(reported.observedAt))
      || Date.parse(reported.observedAt) < Date.parse(job.issuedAt)
      || Date.parse(reported.observedAt) > this.clock().getTime()) return false;
    return this.finish(job, state, 'ACKNOWLEDGED', reported, businessTime);
  }
}
