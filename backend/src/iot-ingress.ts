import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import type { CommandAckEvent, HeartbeatEvent, PresenceEvent } from '../../shared/src/types/mqtt.js';
import { CoreStore, digest } from './core-store.js';
import { automationDefaults } from './automation-policy.js';
import { activityItem } from './activity-service.js';

type SensorEvent = HeartbeatEvent | PresenceEvent;
type Channel = 'heartbeat' | 'presence';
export type DeviceAck = Extract<CommandAckEvent, { target: 'DEVICE' }>;
type SimulationAck = Extract<CommandAckEvent, { target: 'SIMULATION' }>;
type Accepted = { sequence: number; sentAt: string };
type RoomState = {
  PK: string;
  SK: string;
  revision: number;
  streamEpoch: string;
  heartbeat?: Accepted;
  presence?: Accepted;
  present?: boolean;
  presentSince?: string;
  absentSince?: string;
};

export interface SensorRegistration {
  env: string;
  scope: string;
  roomId: string;
  thingName: string;
  certificateId: string;
  streamEpoch: string;
}

const ajv = new Ajv();
addFormats(ajv);
const id = { type: 'string', minLength: 1, maxLength: 256 };
const instant = { type: 'string', format: 'date-time', pattern: 'Z$' };
const base = {
  schemaVersion: { const: 1 },
  env: id, scope: id, roomId: id, eventId: id, correlationId: id, streamEpoch: id,
  sequence: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  occurredAt: instant, sentAt: instant,
};

function validator<T extends SensorEvent | CommandAckEvent>(kind: T['kind'], fields: Record<string, unknown>) {
  const properties = { ...base, kind: { const: kind }, ...fields };
  return ajv.compile<T>({
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  });
}

const validators = {
  heartbeat: validator<HeartbeatEvent>('HEARTBEAT', {}),
  presence: validator<PresenceEvent>('PRESENCE', { present: { type: 'boolean' } }),
};
const ackFields = {
  target: { const: 'DEVICE' }, deviceId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,256}$' },
  commandId: id, generation: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  attempt: { enum: [0, 1, 2] },
};
const applied = validator<DeviceAck>('COMMAND_ACK', {
  ...ackFields, status: { const: 'APPLIED' }, reported: { enum: ['ON', 'OFF'] },
  shadowVersion: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
});
const failed = validator<DeviceAck>('COMMAND_ACK', {
  ...ackFields, status: { const: 'FAILED' }, errorCode: id,
});
const simulationFields = {
  target: { const: 'SIMULATION' }, runId: id, commandId: id,
  generation: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
};
const simulationApplied = validator<SimulationAck>('COMMAND_ACK', { ...simulationFields, status: { const: 'APPLIED' } });
const simulationFailed = validator<SimulationAck>('COMMAND_ACK', { ...simulationFields, status: { const: 'FAILED' }, errorCode: id });

export function mqttTopic({ env, scope, roomId }: Pick<SensorRegistration, 'env' | 'scope' | 'roomId'>) {
  const scopeKey = scope === 'OPERATING' ? 'operating' : 'demo-' + scope.slice(5);
  return `ecoclass/v1/${env}/${scopeKey}/rooms/${roomId}/`;
}

function decodePayload(payload: unknown): unknown {
  if (typeof payload !== 'string' || payload.length > 8192) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

export function decodeAck(input: Record<string, unknown>, registration: SensorRegistration, now: Date) {
  if (input.topic !== mqttTopic(registration) + 'commands/ack'
    || input.clientId !== registration.thingName || input.principal !== registration.certificateId) return null;
  const event = decodePayload(input.payload);
  if (!applied(event) && !failed(event) && !simulationApplied(event) && !simulationFailed(event)) return null;
  const sent = Date.parse(event.sentAt);
  if (event.env !== registration.env || event.scope !== registration.scope || event.roomId !== registration.roomId
    || event.streamEpoch !== registration.streamEpoch || !Number.isFinite(sent) || sent > now.getTime()
    || now.getTime() - sent >= automationDefaults.offlineSeconds * 1000) return null;
  if (event.target === 'SIMULATION' && registration.scope !== `DEMO:${event.runId}`) return null;
  return event;
}

export function createSensorIngress(store: CoreStore, registration: SensorRegistration, clock = () => new Date()) {
  const { env, scope, roomId, thingName, certificateId, streamEpoch } = registration;
  const prefix = mqttTopic(registration);
  const key = { PK: `SCOPE#${scope}`, SK: `ROOM#${roomId}` };
  return async (input: unknown) => {
    if (!input || typeof input !== 'object') return { result: 'invalid' };
    const packet = input as Record<string, unknown>;
    if (packet.clientId !== thingName || packet.principal !== certificateId) return { result: 'unmapped' };
    const channel: Channel | null = packet.topic === prefix + 'heartbeat' ? 'heartbeat'
      : packet.topic === prefix + 'presence' ? 'presence' : null;
    if (!channel || typeof packet.payload !== 'string' || packet.payload.length > 8192) {
      return { result: 'invalid' };
    }
    const event = decodePayload(packet.payload);
    if (!validators[channel](event)) return { result: 'invalid' };
    const { correlationId } = event;
    if (event.env !== env || event.scope !== scope || event.roomId !== roomId || event.streamEpoch !== streamEpoch) {
      return { result: 'unmapped', correlationId };
    }
    const receivedAt = clock();
    const now = receivedAt.getTime();
    const sent = Date.parse(event.sentAt);
    const occurred = Date.parse(event.occurredAt);
    if (!Number.isFinite(sent) || !Number.isFinite(occurred)
      || sent > now || now - sent >= automationDefaults.offlineSeconds * 1000
      || (scope === 'OPERATING' && (occurred > sent || now - occurred >= automationDefaults.offlineSeconds * 1000))) {
      return { result: 'stale', correlationId };
    }

    const dedupeKey = { PK: `SCOPE#${scope}#WORK#EVENT#${digest([roomId, event.eventId])}` };
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await store.get<RoomState>('RoomStates', key);
      const sameEpoch = previous?.streamEpoch === streamEpoch;
      const accepted = sameEpoch ? previous?.[channel] : undefined;
      if (accepted && (event.sequence <= accepted.sequence || sent < Date.parse(accepted.sentAt))) {
        return { result: 'stale', correlationId };
      }
      const next: RoomState = {
        ...key, ...(sameEpoch ? previous : undefined), streamEpoch, revision: (previous?.revision ?? 0) + 1,
        [channel]: { sequence: event.sequence, sentAt: new Date(sent).toISOString() },
      };
      const writes = [
        store.replace('RoomStates', next, 'revision', previous?.revision),
        store.newItem('WorkItems', { ...dedupeKey, scope, roomId, correlationId, receivedAt: receivedAt.toISOString(),
          ttlEpochSeconds: Math.ceil(sent / 1000) + automationDefaults.offlineSeconds }),
      ];
      if (event.kind === 'PRESENCE' && event.present !== next.present) {
        next.present = event.present;
        if (event.present) {
          next.presentSince = event.occurredAt;
          delete next.absentSince;
        } else {
          next.absentSince = event.occurredAt;
        }
        const time = new Date(occurred).toISOString();
        writes[0] = store.replace('RoomStates', next, 'revision', previous?.revision);
        writes.push(store.newItem('ActivityLogs', {
          ...activityItem({ eventId: event.eventId, scope, roomId, correlationId, occurredAt: time,
            category: 'PRESENCE', severity: 'INFO',
            message: event.present ? 'Phòng ghi nhận có người.' : 'Phòng ghi nhận vắng người.' }),
          receivedAt: receivedAt.toISOString(), kind: event.kind, present: event.present,
        }));
      }
      if (await store.commit(writes)) return { result: 'accepted', correlationId };
      if (await store.get('WorkItems', dedupeKey)) return { result: 'duplicate', correlationId };
    }
    throw new Error('Sensor event transaction contention');
  };
}
