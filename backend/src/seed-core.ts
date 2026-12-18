import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CoreService } from './core-service.js';
import { CoreStore } from './core-store.js';

async function main() {
  const [environment, classrooms, devices, schedules, workItems] = process.argv.slice(2);
  if (!environment || !/^[a-z0-9-]+$/.test(environment)
    || [classrooms, devices, schedules, workItems].some((name) => !name?.startsWith('ecoclass-core-data-'))
    || !process.env.AWS_PROFILE || process.env.AWS_REGION !== 'us-east-1') {
    throw new Error('Thiếu cấu hình Phase 04.');
  }
  const client = new DynamoDBClient({ region: process.env.AWS_REGION });
  try {
    const store = new CoreStore(DynamoDBDocumentClient.from(client), {
      Classrooms: classrooms, Devices: devices, Schedules: schedules, WorkItems: workItems,
    });
    console.log(JSON.stringify({ seeded: await new CoreService(store, environment).seedSampleClassrooms() }));
  } finally {
    client.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Seed thất bại', error instanceof Error ? error.name : 'UnknownError');
  process.exitCode = 1;
});
