import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CoreStore } from './core-store.js';
import { AwsEnergyLakeAdapter } from './energy-athena.js';
import { assertDataScope, assertUtcDate, readEnergyPolicyFromEnv, utcDateOf } from './energy-policy.js';
import { EnergyProcessor } from './energy-processor.js';
import { EnergyReportWorker } from './energy-service.js';

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

const environment = setting('CORE_ENV');
const policy = readEnergyPolicyFromEnv();
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const store = new CoreStore(client, {
  Classrooms: setting('CLASSROOMS_TABLE'),
  Devices: setting('DEVICES_TABLE'),
  Schedules: setting('SCHEDULES_TABLE'),
  WorkItems: setting('WORK_ITEMS_TABLE'),
  RoomStates: setting('ROOM_STATES_TABLE'),
  DeviceStates: setting('DEVICE_STATES_TABLE'),
  ActivityLogs: setting('ACTIVITY_LOGS_TABLE'),
  SystemConfig: setting('SYSTEM_CONFIG_TABLE'),
});

const lake = new AwsEnergyLakeAdapter({
  bucket: setting('ENERGY_BUCKET'),
  database: setting('ENERGY_GLUE_DATABASE'),
  workGroup: setting('ENERGY_ATHENA_WORKGROUP'),
  policy,
});

const sqs = new SQSClient({});
const queueUrl = process.env.ENERGY_REPORT_QUEUE_URL;
const queue = queueUrl
  ? {
    async enqueue(message: { jobId: string; scope: string; env: string }) {
      await sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(message) }));
    },
  }
  : undefined;

const processor = new EnergyProcessor(store, lake, environment);
const worker = new EnergyReportWorker(store, lake, environment, policy, processor, queue);

interface DirectActionEvent {
  action?: 'MATERIALIZE_DAY' | 'PROCESS_JOB' | 'RECOVER_DUE';
  scope?: string;
  utcDate?: string;
  jobId?: string;
  force?: boolean;
  overrideObservedUntil?: string;
}

export async function handler(event: unknown) {
  if (!event || typeof event !== 'object') return { ok: false, reason: 'invalid_event' };
  const input = event as Record<string, unknown>;

  if (Array.isArray(input.Records)) {
    const processed: string[] = [];
    for (const record of input.Records) {
      if (record?.eventSource !== 'aws:sqs' || typeof record.body !== 'string') {
        throw new Error('Unexpected SQS event');
      }
      const message = JSON.parse(record.body) as { jobId?: string; scope?: string; env?: string };
      if (!message.jobId || !message.scope || message.env !== environment) {
        continue;
      }
      const job = await worker.processJob(message.jobId, message.scope);
      if (job) processed.push(`${job.jobId}:${job.status}`);
    }
    console.log(JSON.stringify({ event: 'energy_sqs_batch', count: processed.length }));
    return { processed };
  }

  if (input.source === 'aws.events' && input['detail-type'] === 'Scheduled Event') {
    const todayUtc = utcDateOf(Date.now());
    const [mat, recovered] = await Promise.all([
      processor.materializeUtcDay('OPERATING', todayUtc),
      worker.recoverDueJobs('OPERATING'),
    ]);
    console.log(JSON.stringify({
      event: 'energy_scheduled_run',
      utcDate: todayUtc,
      unchanged: mat.unchanged,
      segments: mat.manifest.rowCounts.comparison_segments,
      recovered,
    }));
    return { utcDate: todayUtc, unchanged: mat.unchanged, recovered };
  }

  const direct = input as DirectActionEvent;
  if (direct.action === 'MATERIALIZE_DAY') {
    const scope = assertDataScope(direct.scope ?? 'OPERATING');
    const utcDate = assertUtcDate(direct.utcDate ?? utcDateOf(Date.now()));
    const result = await processor.materializeUtcDay(scope, utcDate, {
      force: direct.force,
      overrideObservedUntil: direct.overrideObservedUntil,
    });
    return {
      action: direct.action,
      scope,
      utcDate,
      unchanged: result.unchanged,
      activeSourceRevision: result.manifest.activeSourceRevision,
      rowCounts: result.manifest.rowCounts,
      datasets: result.manifest.datasets,
      daySummary: result.manifest.daySummary,
    };
  }

  if (direct.action === 'PROCESS_JOB' && direct.jobId && direct.scope) {
    const job = await worker.processJob(direct.jobId, direct.scope);
    return { action: direct.action, job };
  }

  if (direct.action === 'RECOVER_DUE') {
    const scope = assertDataScope(direct.scope ?? 'OPERATING');
    const recovered = await worker.recoverDueJobs(scope);
    return { action: direct.action, scope, recovered };
  }

  return { ok: false, reason: 'unsupported_event' };
}
