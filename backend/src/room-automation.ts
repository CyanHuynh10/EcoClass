import {
  GetThingShadowCommand, IoTDataPlaneClient, PublishCommand, UpdateThingShadowCommand,
} from '@aws-sdk/client-iot-data-plane';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { CommandAckEvent, ShadowPatch } from '../../shared/src/types/mqtt.js';
import { activityItem } from './activity-service.js';
import { automationDefaults, evaluateDevice, sensorConnection } from './automation-policy.js';
import { CommandWorker } from './command-worker.js';
import type { CoreService } from './core-service.js';
import { CoreError, digest, type CoreStore } from './core-store.js';
import { acknowledgeDemo, advanceDemo, demoAction, projectDemo, readDemo, type DemoRun } from './demo-run.js';
import { mqttTopic, type SensorRegistration } from './iot-ingress.js';
import { activeOverride, overrideDueKey, overrideKey, type OverrideGroup, type OverrideSlot, type OverrideTarget } from './manual-control.js';
import { activeScheduleStart } from './schedule-overlap.js';

type QueueMessage = Parameters<CommandWorker['process']>[0];

interface RoomPresence {
  revision: number;
  heartbeat?: { sentAt: string };
  present?: boolean;
  presentSince?: string;
  absentSince?: string;
}

export function validWorkMessage(value: unknown): value is QueueMessage {
  if (!value || typeof value !== 'object') return false;
  const job = value as QueueMessage;
  return typeof job.commandId === 'string' && /^[a-f0-9-]{36}$/.test(job.commandId)
    && Number.isSafeInteger(job.generation) && job.generation >= 1
    && [0, 1, 2].includes(job.attempt) && (job.phase === 'SEND' || job.phase === 'WAIT');
}

export function createRoomAutomation(
  store: CoreStore, service: CoreService, registration: SensorRegistration, endpoint: string, queueUrl: string,
) {
  const iot = new IoTDataPlaneClient({ endpoint, maxAttempts: 1 });
  const sqs = new SQSClient({});
  const { scope, roomId, thingName } = registration;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  async function read() {
    try {
      const response = await iot.send(new GetThingShadowCommand({ thingName }));
      return JSON.parse(decoder.decode(response.payload));
    } catch (error) {
      if (error instanceof Error && error.name === 'ResourceNotFoundException') return {};
      throw error;
    }
  }

  async function update(patch: ShadowPatch) {
    const payload = encoder.encode(JSON.stringify(patch));
    await iot.send(new UpdateThingShadowCommand({ thingName, payload }));
  }

  const worker = new CommandWorker(store, {
    read, update,
    async enqueue(message, delay) {
      await sqs.send(new SendMessageCommand({
        QueueUrl: queueUrl, MessageBody: JSON.stringify(message), DelaySeconds: delay,
      }));
    },
  }, scope, roomId);

  async function findDemo() {
    if (!scope.startsWith('DEMO:')) return undefined;
    try {
      const run = await readDemo(store, scope.slice(5), registration.env);
      if (run.snapshot.some((entry) => entry.roomId === roomId)) return run;
    } catch (error) {
      if (!(error instanceof CoreError) || error.status !== 404) throw error;
    }
  }

  async function syncDemo(run: DemoRun, now: Date, correlationId: string) {
    let next = advanceDemo(run, now, correlationId);
    const pending = next.pending[roomId];
    if (pending?.firstSentAt && now.getTime() - Date.parse(pending.firstSentAt) >= 60_000) {
      if (next.view.state === 'PENDING' || next.view.state === 'STOPPING') {
        next = { ...next, pending: {}, view: { ...next.view, state: 'FAILED' } };
      } else {
        const remaining = { ...next.pending };
        delete remaining[roomId];
        next = { ...next, pending: remaining };
      }
    } else if (pending && !pending.firstSentAt) {
      next = { ...next, pending: { ...next.pending, [roomId]: { ...pending, firstSentAt: now.toISOString() } } };
    }
    if (next !== run) {
      next = { ...next, revision: run.revision + 1 };
      if (!(await store.commit([store.replace('WorkItems', next, 'revision', run.revision)]))) return;
    }
    const action = demoAction(next, roomId, now);
    if (action) {
      await iot.send(new PublishCommand({
        topic: mqttTopic(registration) + 'simulation/commands', qos: 1, retain: false,
        payload: encoder.encode(JSON.stringify(action)),
      }));
    }
    return next;
  }

  async function acceptDemoAck(ack: Extract<CommandAckEvent, { target: 'SIMULATION' }>) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const run = await findDemo();
      if (!run) return false;
      const next = acknowledgeDemo(run, ack, new Date());
      if (!next) return false;
      if (await store.commit([store.replace('WorkItems', next, 'revision', run.revision)])) return true;
    }
    throw new Error('Demo ACK contention');
  }

  async function evaluate(correlationId: string) {
    const now = new Date();
    const demo = scope === 'OPERATING' ? undefined : await findDemo();
    const run = demo ? await syncDemo(demo, now, correlationId) : undefined;
    if (scope !== 'OPERATING' && run?.view.state !== 'RUNNING') return;
    const snapshot = run?.snapshot.find((entry) => entry.roomId === roomId);
    const room = snapshot?.classroom ?? await service.getClassroom(roomId, scope);
    if (!room.active) return;
    const businessClock = run ? new Date(projectDemo(run, now).simulatedAt!) : now;
    const roomStateKey = { PK: `SCOPE#${scope}`, SK: `ROOM#${roomId}` };
    const scheduleMetaKey = { PK: `SCOPE#${scope}#ROOM#${roomId}`, SK: 'META' };
    const roomOverrideKey = overrideKey(scope, roomId);
    const [sensor, settings, meta, roomOverride, groups] = await Promise.all([
      store.get<RoomPresence>('RoomStates', roomStateKey),
      run?.settings ?? service.getSettings(),
      store.get<{ scheduleRevision: number }>('Schedules', scheduleMetaKey),
      store.get<OverrideSlot>('WorkItems', roomOverrideKey),
      store.due<OverrideGroup>(overrideDueKey(scope, roomId), now.toISOString()),
    ]);
    const heartbeatAt = sensor?.heartbeat?.sentAt ?? null;
    if (heartbeatAt && sensorConnection(heartbeatAt, now) === 'OFFLINE') {
      const offlineAt = new Date(Date.parse(heartbeatAt) + automationDefaults.offlineSeconds * 1000).toISOString();
      const warning = activityItem({
        eventId: digest([roomId, 'SENSOR_OFFLINE', heartbeatAt]), roomId, scope,
        occurredAt: offlineAt, category: 'SYSTEM', severity: 'WARNING',
        correlationId, message: 'Cảm biến mất kết nối. Điều khiển dùng lịch học.',
      });
      await store.commit([store.newItem('ActivityLogs', warning)]);
    }
    const schedules: Awaited<ReturnType<CoreService['listSchedules']>>['items'][number]['schedule'][] = [];
    let cursor: string | undefined;
    if (snapshot) schedules.push(...snapshot.schedules.map(({ schedule }) => schedule));
    else do {
      const result = await service.listSchedules({ roomId, scope, limit: 100, cursor });
      schedules.push(...result.items.map(({ schedule }) => schedule));
      cursor = result.nextCursor ?? undefined;
    } while (cursor);
    const absence = run && sensor?.absentSince
      ? new Date(Date.parse(run.startedAt!) + Math.max(0, Date.parse(sensor.absentSince) - Date.parse(run.startedAt!)) * run.view.speed).toISOString()
      : sensor?.absentSince;
    const activeDuringAbsence = absence && sensor?.presentSince
      && schedules.some((schedule) => {
        const start = activeScheduleStart(schedule, businessClock);
        return start !== undefined && Date.parse(absence) >= start;
      });
    const state = evaluateDevice({
      schedules, heartbeatAt, present: sensor?.present ?? null,
      eligibleAbsenceSince: activeDuringAbsence ? absence : null, override: null, reported: 'UNKNOWN',
    }, now, settings.absenceGraceMinutes * 60, businessClock);
    const results = new Map<string, { target: OverrideTarget; override?: OverrideSlot }>();
    do {
      const result = snapshot ? { items: snapshot.devices, nextCursor: null }
        : await service.listDevices(roomId, { scope, limit: 100, cursor });
      for (const device of result.items) {
        if (!device.active) {
          await worker.retire(device.deviceId, run?.startedAt
            ? (wallTime: Date) => new Date(projectDemo(run, wallTime).simulatedAt!) : undefined);
          results.set(device.deviceId, { target: { deviceId: device.deviceId, status: 'SUPERSEDED' } });
          continue;
        }
        const deviceOverrideKey = overrideKey(scope, roomId, device.deviceId);
        const deviceOverride = await store.get<OverrideSlot>('WorkItems', deviceOverrideKey);
        const override = activeOverride(deviceOverride, roomOverride, now);
        if (!override && !sensor?.heartbeat
          && !groups.some((group) => group.expiresAt === null && group.targets.some((target) => target.deviceId === device.deviceId))) continue;
        const deviceKey = {
          PK: `ENV#${registration.env}#SCOPE#${scope}#ROOM#${roomId}`,
          SK: `DEVICE#${device.deviceId}#CURRENT`,
        };
        const job = await worker.request(device.deviceId, override?.state ?? state.state, correlationId, [
          store.checkRevision('RoomStates', roomStateKey, 'revision', sensor?.revision),
          ...(run ? [store.checkRevision('WorkItems', { PK: run.PK }, 'revision', run.revision)]
            : [store.checkRevision('Schedules', scheduleMetaKey, 'scheduleRevision', meta?.scheduleRevision),
              store.checkRevision('Devices', deviceKey, 'revision', device.revision)]),
          store.checkRevision('WorkItems', roomOverrideKey, 'revision', roomOverride?.revision),
          store.checkRevision('WorkItems', deviceOverrideKey, 'revision', deviceOverride?.revision),
        ], { ratedPowerW: device.ratedPowerW, revision: device.revision }, override?.overrideId);
        results.set(device.deviceId, { override, target: job
          ? { deviceId: device.deviceId, jobId: job.commandId }
          : { deviceId: device.deviceId, status: 'ACKNOWLEDGED' } });
      }
      cursor = result.nextCursor ?? undefined;
    } while (cursor);
    for (const group of groups) {
      const targets = group.targets.map((target): OverrideTarget => {
        const result = results.get(target.deviceId);
        if (!result || (group.expiresAt !== null && result.override?.overrideId !== group.overrideId)) {
          return { deviceId: target.deviceId, status: 'SUPERSEDED' };
        }
        return result.target;
      });
      const evaluated = { ...group, targets, revision: group.revision + 1 };
      delete evaluated.GSI1PK;
      delete evaluated.GSI1SK;
      await store.commit([store.replace('WorkItems', evaluated, 'revision', group.revision)]);
    }
    return state;
  }

  return { worker, evaluate, findDemo, acceptDemoAck };
}
