import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { adminKey, createAdminRecord } from './core-auth.js';

async function main() {
  const [environment, table] = process.argv.slice(2);
  if (!environment || !/^[a-z0-9-]+$/.test(environment)
    || !table?.startsWith('ecoclass-core-data-SystemConfig-')
    || process.env.AWS_PROFILE !== 'ecoclass-lab' || process.env.AWS_REGION !== 'us-east-1'
    || process.stdin.isTTY) throw new Error('Invalid provisioning invocation');
  let input = '';
  for await (const part of process.stdin.setEncoding('utf8')) {
    input += part;
    if (input.length > 4_096) throw new Error('Invalid provisioning input');
  }
  const { username, password } = JSON.parse(input.trimStart());
  if (typeof username !== 'string' || typeof password !== 'string') throw new Error('Invalid credential input');
  const admin = await createAdminRecord(username, password);
  const client = new DynamoDBClient({});
  try {
    await DynamoDBDocumentClient.from(client).send(new PutCommand({
      TableName: table,
      Item: { ...adminKey(environment), ...admin },
      ConditionExpression: 'attribute_not_exists(PK)',
    }));
    console.log('Đã tạo tài khoản quản trị viên.');
  } finally {
    client.destroy();
  }
}

main().catch((error: unknown) => {
  if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
    console.error('Mục quản trị viên đã tồn tại.');
  } else {
    console.error('Không thể tạo mục quản trị viên.');
  }
  process.exitCode = 1;
});
