import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createCoreApi } from './core-api.js';
import { CoreAuth } from './core-auth.js';
import { CoreService } from './core-service.js';
import { CoreStore } from './core-store.js';
import { AwsEnergyLakeAdapter } from './energy-athena.js';
import { readEnergyPolicyFromEnv } from './energy-policy.js';
import { EnergyService } from './energy-service.js';

type ApiEvent = Parameters<ReturnType<typeof createCoreApi>>[0] & {
  requestContext: { apiId: string; domainName: string; stage: string };
};

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const environment = setting('CORE_ENV');
const store = new CoreStore(client, {
  Classrooms: setting('CLASSROOMS_TABLE'),
  Devices: setting('DEVICES_TABLE'),
  Schedules: setting('SCHEDULES_TABLE'),
  WorkItems: setting('WORK_ITEMS_TABLE'),
  RoomStates: setting('ROOM_STATES_TABLE'),
  DeviceStates: setting('DEVICE_STATES_TABLE'),
  SystemConfig: setting('SYSTEM_CONFIG_TABLE'),
  ActivityLogs: setting('ACTIVITY_LOGS_TABLE'),
});
const energyPolicy = readEnergyPolicyFromEnv();
const energyLake = process.env.ENERGY_BUCKET && process.env.ENERGY_GLUE_DATABASE && process.env.ENERGY_ATHENA_WORKGROUP
  ? new AwsEnergyLakeAdapter({
    bucket: process.env.ENERGY_BUCKET,
    database: process.env.ENERGY_GLUE_DATABASE,
    workGroup: process.env.ENERGY_ATHENA_WORKGROUP,
    policy: energyPolicy,
  })
  : undefined;
const sqs = process.env.ENERGY_REPORT_QUEUE_URL ? new SQSClient({}) : undefined;
const energyQueue = sqs && process.env.ENERGY_REPORT_QUEUE_URL
  ? {
    async enqueue(message: { jobId: string; scope: string; env: string }) {
      await sqs.send(new SendMessageCommand({
        QueueUrl: process.env.ENERGY_REPORT_QUEUE_URL!,
        MessageBody: JSON.stringify(message),
      }));
    },
  }
  : undefined;
const energy = new EnergyService(store, energyLake, energyQueue, environment, energyPolicy);
const service = new CoreService(store, environment, () => new Date(), energy);
const configTable = setting('SYSTEM_CONFIG_TABLE');
const sessionsTable = setting('ADMIN_SESSIONS_TABLE');
const events = new EventBridgeClient({ maxAttempts: 1 });
let api: { origin: string; run: ReturnType<typeof createCoreApi> } | undefined;

async function scheduleChanged(roomId: string, correlationId: string, scope = 'OPERATING') {
  const result = await events.send(new PutEventsCommand({ Entries: [{
    Source: 'ecoclass.core', DetailType: 'RoomScheduleChanged',
    Detail: JSON.stringify({ env: environment, scope, roomId, correlationId }),
  }] }));
  if (result.FailedEntryCount) throw new Error('Schedule notification rejected');
}

export async function handler(event: ApiEvent) {
  const context = event.requestContext;
  const host = `${context?.apiId}.execute-api.${setting('AWS_REGION')}.amazonaws.com`;
  if (context?.stage !== 'api' || !/^[a-z0-9]+$/.test(context.apiId) || context.domainName !== host) {
    throw new Error('Unexpected REST API routing context');
  }
  const origin = `https://${host}`;
  if (api?.origin !== origin) {
    const auth = new CoreAuth(client, configTable, sessionsTable, environment, origin);
    api = { origin, run: createCoreApi(service, auth, scheduleChanged) };
  }
  const path = event.path.startsWith('/api/') ? event.path : '/api' + event.path;
  const result = await api.run({ ...event, path });
  console.log(JSON.stringify({
    event: 'core_request', correlationId: result.headers['X-Correlation-Id'], statusCode: result.statusCode,
  }));
  return result;
}
