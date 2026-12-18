import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { connect } from 'mqtt';
import type {
  DesiredDevice, HeartbeatEvent, PresenceEvent, ReportedDevice, ShadowPatch,
} from '../../shared/src/types/mqtt.js';

interface Snapshot {
  version: number;
  state?: {
    desired?: { devices?: Record<string, unknown> };
    reported?: { devices?: Record<string, ReportedDevice> };
  };
}

function required(name: string, pattern?: RegExp) {
  const value = process.env[name];
  if (!value || (pattern && !pattern.test(value))) throw new Error(`Invalid configuration: ${name}`);
  return value;
}

function desiredDevice(value: unknown): value is DesiredDevice {
  if (!value || typeof value !== 'object') return false;
  const device = value as DesiredDevice;
  return (device.state === 'ON' || device.state === 'OFF')
    && typeof device.commandId === 'string' && device.commandId.length > 0
    && typeof device.correlationId === 'string' && device.correlationId.length > 0
    && Number.isSafeInteger(device.generation) && device.generation > 0
    && [0, 1, 2].includes(device.attempt)
    && typeof device.expiresAt === 'string' && device.expiresAt.endsWith('Z')
    && Number.isFinite(Date.parse(device.expiresAt));
}

const mode = required('SIM_MODE', /^(mock|aws)$/);
const segment = /^[A-Za-z0-9_-]+$/;
const env = required('SIM_ENV', segment);
const scope = required('SIM_SCOPE', /^(OPERATING|DEMO:[A-Za-z0-9_-]+)$/);
const roomId = required('SIM_ROOM_ID', segment);
const streamEpoch = required('SIM_STREAM_EPOCH', segment);
const scopeKey = scope === 'OPERATING' ? 'operating' : 'demo-' + scope.slice(5);
const base = `ecoclass/v1/${env}/${scopeKey}/rooms/${roomId}`;
const ackTopic = base + '/commands/ack';
const simulationTopic = base + '/simulation/commands';
if (mode === 'aws' && [ackTopic, simulationTopic].some((topic) =>
  topic.split('/').length > 8 || Buffer.byteLength(topic, 'utf8') > 256)) {
  throw new Error('MQTT topic exceeds AWS IoT Core limits');
}
const heartbeatInterval = 15_000;
const highWater = new Map<string, ReportedDevice>();
let sequence = 0;
let present = false;
let ready = false;

function event(correlationId = randomUUID() as string) {
  const now = new Date().toISOString();
  return { schemaVersion: 1 as const, env, scope, roomId, correlationId, streamEpoch,
    sequence: ++sequence, eventId: randomUUID(), occurredAt: now, sentAt: now };
}

function reportFailure(error: unknown) {
  // Không in cấu hình kết nối hoặc nội dung tài liệu Shadow.
  const kind = error instanceof Error ? error.name : 'Error';
  const packet = error && typeof error === 'object'
    ? (error as { packet?: { granted?: number[]; reasonCode?: number } }).packet : undefined;
  const details = packet?.granted?.every(Number.isInteger) ? ` SUBACK=[${packet.granted.join(',')}]` : '';
  process.stderr.write(`Simulator operation failed (${kind}).${details}\n`);
}

async function main() {
  const thing = mode === 'aws' ? required('SIM_THING', segment) : 'mock';
  const shadow = `$aws/things/${thing}/shadow`;
  const client = mode === 'aws' ? connect(
    `mqtts://${required('SIM_ENDPOINT', /^[a-z0-9-]+-ats\.iot\.us-east-1\.amazonaws\.com$/)}:8883`,
    {
      clientId: thing,
      cert: readFileSync(required('SIM_CERT_FILE')),
      key: readFileSync(required('SIM_KEY_FILE')),
      ca: readFileSync(required('SIM_CA_FILE')),
      rejectUnauthorized: true,
      clean: true,
      resubscribe: false,
      reconnectPeriod: 2000,
    },
  ) : null;
  let version = 0;
  let queue = Promise.resolve();
  let connection = 0;
  const pending = new Map<string, (version?: number) => void>();
  const acknowledged = new Map<string, string>();
  let simulationGeneration = 0;
  let simulationCommandId: string | undefined;
  let heartbeatPaused = false;
  let demoStopped = false;

  async function publish(topic: string, payload: unknown) {
    if (client) {
      if (!client.connected) throw new Error('MQTT disconnected');
      await client.publishAsync(topic, JSON.stringify(payload), { qos: 1, retain: false });
    } else {
      process.stdout.write(JSON.stringify({ topic, payload }) + '\n');
    }
  }

  function heartbeat() {
    if (heartbeatPaused) return Promise.resolve();
    const payload: HeartbeatEvent = { ...event(), kind: 'HEARTBEAT' };
    return publish(base + '/heartbeat', payload);
  }

  function sendPresence() {
    const payload: PresenceEvent = { ...event(), kind: 'PRESENCE', present };
    return publish(base + '/presence', payload);
  }

  async function updateReported(id: string, reported: ReportedDevice): Promise<number> {
    const clientToken = randomUUID();
    const patch: ShadowPatch = { state: { reported: { devices: { [id]: reported } } }, version, clientToken };
    if (!client) {
      await publish(shadow + '/update', patch);
      return ++version;
    }
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => complete(), 5000);
      const complete = (acceptedVersion?: number) => {
        clearTimeout(timer);
        pending.delete(clientToken);
        if (acceptedVersion === undefined) reject(new Error('Shadow update unconfirmed'));
        else resolve(acceptedVersion);
      };
      pending.set(clientToken, complete);
      void publish(shadow + '/update', patch).catch(() => complete());
    });
  }

  async function applySnapshot(snapshot: Snapshot, receivedConnection: number) {
    if (receivedConnection !== connection || snapshot.version < version) return;
    version = snapshot.version;
    for (const [id, reported] of Object.entries(snapshot.state?.reported?.devices ?? {})) {
      if (Number.isSafeInteger(reported?.generation)
        && reported.generation >= (highWater.get(id)?.generation ?? 0)) highWater.set(id, reported);
    }
    if (!ready) {
      await heartbeat();
      await sendPresence();
      if (receivedConnection !== connection) return;
      ready = true;
    }
    if (demoStopped) return;
    for (const [id, desired] of Object.entries(snapshot.state?.desired?.devices ?? {})) {
      if (receivedConnection !== connection) return;
      if (!segment.test(id) || !desiredDevice(desired) || Date.parse(desired.expiresAt) <= Date.now()) continue;
      const previous = highWater.get(id);
      if (previous && (previous.generation > desired.generation
        || (previous.generation === desired.generation && (previous.commandId !== desired.commandId
          || previous.attempt > desired.attempt || previous.state !== desired.state)))) continue;
      const key = `${desired.commandId}:${desired.generation}:${desired.attempt}`;
      if (acknowledged.get(id) === key) continue;

      const reported = {
        ...desired,
        observedAt: previous?.generation === desired.generation
          ? previous.observedAt : new Date().toISOString(),
      };
      // Chỉ phát ACK sau khi AWS xác nhận ghi reported.
      version = await updateReported(id, reported);
      highWater.set(id, reported);
      await publish(ackTopic, {
        ...event(desired.correlationId), kind: 'COMMAND_ACK', target: 'DEVICE',
        commandId: desired.commandId, deviceId: id, generation: desired.generation,
        attempt: desired.attempt, status: 'APPLIED', reported: desired.state, shadowVersion: version,
      });
      acknowledged.set(id, key);
    }
  }

  async function handleDemoCommand(input: unknown) {
    if (!scope.startsWith('DEMO:') || !input || typeof input !== 'object') return;
    const command = input as Record<string, unknown>;
    const runId = scope.slice(5);
    if (command.schemaVersion !== 1 || command.kind !== 'SIMULATION_COMMAND'
      || command.env !== env || command.roomId !== roomId || command.scope !== scope || command.runId !== runId
      || (command.action !== 'SET_PRESENCE' && command.action !== 'START' && command.action !== 'STOP')
      || (command.action === 'SET_PRESENCE' && typeof command.present !== 'boolean')
      || (command.action === 'START' && !['normal', 'absence', 'offline'].includes(String(command.scenarioId)))
      || typeof command.commandId !== 'string' || !command.commandId
      || typeof command.correlationId !== 'string' || !command.correlationId
      || typeof command.generation !== 'number' || !Number.isSafeInteger(command.generation)
      || command.generation < 1 || command.generation < simulationGeneration
      || typeof command.expiresAt !== 'string' || !(Date.parse(command.expiresAt) > Date.now())) return;
    if (command.generation === simulationGeneration && command.commandId !== simulationCommandId) return;
    if (command.generation > simulationGeneration) {
      if (command.action === 'SET_PRESENCE') present = command.present === true;
      if (command.action === 'START') {
        present = true;
        // Mô phỏng cảm biến mất heartbeat, giữ kết nối Shadow để quan sát điều khiển.
        heartbeatPaused = command.scenarioId === 'offline';
      }
      if (command.action === 'STOP') {
        present = false;
        heartbeatPaused = true;
        demoStopped = true;
      }
      await sendPresence();
      simulationGeneration = command.generation;
      simulationCommandId = command.commandId;
    }
    await publish(ackTopic, {
      ...event(command.correlationId), kind: 'COMMAND_ACK', target: 'SIMULATION', runId,
      generation: simulationGeneration, commandId: simulationCommandId, status: 'APPLIED',
    });
  }

  function enqueueSnapshot(payload: unknown) {
    const snapshot = payload as Snapshot;
    if (!snapshot || !Number.isSafeInteger(snapshot.version) || snapshot.version < 0) return;
    const receivedConnection = connection;
    queue = queue.then(() => applySnapshot(snapshot, receivedConnection)).catch((error) => {
      reportFailure(error);
      if (client?.connected && receivedConnection === connection) {
        // Lần heartbeat kế tiếp sẽ yêu cầu snapshot mới nếu khởi tạo thất bại.
        ready = false;
      }
    });
  }

  if (client) {
    client.on('error', reportFailure);
    client.on('close', () => {
      ready = false;
      connection++;
      for (const complete of pending.values()) complete();
    });
    async function subscribe() {
      if (!client) return;
      const topics = [
        shadow + '/get/accepted', shadow + '/get/rejected', shadow + '/update/delta',
        shadow + '/update/accepted', shadow + '/update/rejected',
      ];
      if (scope.startsWith('DEMO:')) topics.push(simulationTopic);
      for (const topic of topics) {
        try {
          const grants = await client.subscribeAsync(topic, { qos: 1 });
          if (grants.length !== 1 || grants[0].qos !== 1) throw new Error('QoS 1 subscription refused');
        } catch (error) {
          process.stderr.write(`MQTT subscription failed for ${topic.split('/').slice(-2).join('/')}\n`);
          throw error;
        }
      }
      await publish(shadow + '/get', {});
    }
    client.on('connect', () => void subscribe().catch(reportFailure));
    client.on('message', (topic, buffer, packet) => {
      if (packet.retain) return;
      let payload;
      try { payload = JSON.parse(buffer.toString('utf8')); } catch { return; }
      if (topic === simulationTopic) {
        queue = queue.then(() => handleDemoCommand(payload)).catch(reportFailure);
      }
      if (topic === shadow + '/get/accepted') enqueueSnapshot(payload);
      if (topic === shadow + '/update/delta') void publish(shadow + '/get', {}).catch(reportFailure);
      if (topic === shadow + '/update/accepted' || topic === shadow + '/update/rejected') {
        if (payload && typeof payload.clientToken === 'string') {
          pending.get(payload.clientToken)?.(topic.endsWith('/accepted')
            && Number.isSafeInteger(payload.version) ? payload.version : undefined);
        }
      }
      if (topic === shadow + '/get/rejected') {
        if (payload?.code === 404 && !ready) enqueueSnapshot({ version: 0 });
        else reportFailure(new Error('Shadow lookup rejected'));
      }
    });
  } else {
    enqueueSnapshot({ version: 0 });
  }

  const timer = setInterval(() => {
    if (ready) void heartbeat().catch(reportFailure);
    else if (client?.connected) void publish(shadow + '/get', {}).catch(reportFailure);
  }, heartbeatInterval);
  const input = createInterface({ input: process.stdin });
  input.on('line', (line) => {
    if (line === 'present' || line === 'absent') {
      present = line === 'present';
      if (ready) void sendPresence().catch(reportFailure);
    } else if (mode === 'mock') {
      try {
        const payload = JSON.parse(line);
        if (payload?.kind === 'SIMULATION_COMMAND') {
          queue = queue.then(() => handleDemoCommand(payload)).catch(reportFailure);
        } else {
          enqueueSnapshot(payload);
        }
      } catch (error) {
        reportFailure(error);
      }
    }
  });
  async function stop() {
    clearInterval(timer);
    await queue;
    if (client) await client.endAsync(true);
  }
  input.once('close', () => void stop().catch(reportFailure));
  process.once('SIGINT', () => input.close());
  process.once('SIGTERM', () => input.close());
}

void main().catch((error: unknown) => {
  reportFailure(error);
  process.exitCode = 1;
});
