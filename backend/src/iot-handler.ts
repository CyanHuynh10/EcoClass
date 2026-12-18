import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CoreService } from './core-service.js';
import { CoreStore } from './core-store.js';
import { projectDemo } from './demo-run.js';
import { createSensorIngress, decodeAck } from './iot-ingress.js';
import { createRoomAutomation, validWorkMessage } from './room-automation.js';

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

const store = new CoreStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), {
  Classrooms: setting('CLASSROOMS_TABLE'),
  Devices: setting('DEVICES_TABLE'),
  Schedules: setting('SCHEDULES_TABLE'),
  WorkItems: setting('WORK_ITEMS_TABLE'),
  RoomStates: setting('ROOM_STATES_TABLE'),
  ActivityLogs: setting('ACTIVITY_LOGS_TABLE'),
  DeviceStates: process.env.DEVICE_STATES_TABLE,
  SystemConfig: process.env.SYSTEM_CONFIG_TABLE,
});

const registration = {
  env: setting('CORE_ENV'),
  scope: setting('IOT_SCOPE'),
  roomId: setting('IOT_ROOM_ID'),
  thingName: setting('IOT_THING_NAME'),
  certificateId: setting('IOT_CERTIFICATE_ID'),
  streamEpoch: setting('IOT_STREAM_EPOCH'),
};
const accept = createSensorIngress(store, registration);
const automation = process.env.COMMAND_QUEUE_URL
  ? createRoomAutomation(store, new CoreService(store, registration.env), registration,
    setting('IOT_DATA_ENDPOINT'), setting('COMMAND_QUEUE_URL'))
  : null;

export async function handler(event: unknown) {
  if (automation && event && typeof event === 'object') {
    const input = event as Record<string, unknown>;
    const demo = registration.scope.startsWith('DEMO:') ? await automation.findDemo() : undefined;
    if (registration.scope.startsWith('DEMO:') && (!demo || ['STOPPED', 'FAILED'].includes(demo.view.state))) return;
    const businessTime = demo?.startedAt
      ? (wallTime: Date) => new Date(projectDemo(demo, wallTime).simulatedAt!)
      : undefined;
    if (Array.isArray(input.Records)) {
      if (demo && demo.view.state !== 'RUNNING') return;
      for (const record of input.Records) {
        if (record?.eventSource !== 'aws:sqs' || typeof record.body !== 'string') throw new Error('Unexpected job event');
        const work: unknown = JSON.parse(record.body);
        if (!validWorkMessage(work)) throw new Error('Invalid job payload');
        await automation.worker.process(work, businessTime);
      }
      return;
    }
    if (input.source === 'aws.events' && input['detail-type'] === 'Scheduled Event') {
      if (!demo || demo.view.state === 'RUNNING') await automation.worker.recover();
      await automation.evaluate(randomUUID());
      return;
    }
    if (input.source === 'ecoclass.core' && input['detail-type'] === 'RoomScheduleChanged') {
      const detail = input.detail as Record<string, unknown> | undefined;
      if (detail?.env === registration.env && detail.scope === registration.scope
        && detail.roomId === registration.roomId && typeof detail.correlationId === 'string') {
        await automation.evaluate(detail.correlationId);
      }
      return;
    }
    const ack = decodeAck(input, registration, new Date());
    if (ack) {
      const acknowledged = ack.target === 'SIMULATION'
        ? await automation.acceptDemoAck(ack)
        : (!demo || demo.view.state === 'RUNNING') && await automation.worker.acknowledge(ack, businessTime);
      console.log(JSON.stringify({ event: 'iot_command_ack', acknowledged, correlationId: ack.correlationId,
        commandId: ack.commandId, generation: ack.generation, target: ack.target,
        ...(ack.target === 'DEVICE' ? { attempt: ack.attempt } : {}),
      }));
      return { acknowledged };
    }
  }
  const result = await accept(event);
  console.log(JSON.stringify({ event: 'iot_sensor_event', ...result }));
  if (automation && result.result === 'accepted' && result.correlationId) {
    await automation.evaluate(result.correlationId);
  }
  return result;
}
