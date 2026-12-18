import { createHash } from 'node:crypto';
import {
  GetCommand, QueryCommand, TransactWriteCommand,
  type DynamoDBDocumentClient, type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';

type CoreTable = 'Classrooms' | 'Devices' | 'Schedules' | 'WorkItems';
export type Table = CoreTable | 'RoomStates' | 'DeviceStates' | 'ActivityLogs' | 'SystemConfig';
export type Key = { PK: string; SK?: string };
export type ActivityKey = Required<Key> & { GSI1PK?: string };
export type Write = NonNullable<TransactWriteCommandInput['TransactItems']>[number];
type Item = Record<string, unknown>;

export class CoreError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value, (_key, input) => {
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      return Object.fromEntries(Object.keys(input).sort().map((key) => [key, input[key]]));
    }
    return input;
  })).digest('base64url');
}

export function revisionConflict() {
  return new CoreError(409, 'REVISION_CONFLICT', 'Phiên bản hiện hành đã thay đổi.');
}

export class CoreStore {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: Record<CoreTable, string> & Partial<Record<Table, string>>,
  ) {}

  private table(table: Table) {
    const name = this.tables[table];
    if (!name) throw new Error(`Missing table configuration: ${table}`);
    return name;
  }

  async get<T>(table: Table, key: Key): Promise<T | undefined> {
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.table(table), Key: key, ConsistentRead: true,
    }));
    return Item as T | undefined;
  }

  async page<T>(table: Table, pk: string, prefix: string, limit: number, after?: string) {
    const page = await this.client.send(new QueryCommand({
      TableName: this.table(table),
      ConsistentRead: true,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      FilterExpression: '#current = :current',
      ExpressionAttributeNames: { '#current': 'isCurrent' },
      ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix, ':current': true },
      ExclusiveStartKey: after ? { PK: pk, SK: after } : undefined,
      Limit: limit,
    }));
    return {
      items: (page.Items ?? []) as T[],
      after: page.LastEvaluatedKey?.SK as string | undefined,
    };
  }

  async revisions<T>(table: Table, pk: string, prefix: string, limit: number, after?: string) {
    // Đọc các bản revision bất biến để dựng lịch sử công suất và lịch học theo thời điểm hiệu lực.
    const page = await this.client.send(new QueryCommand({
      TableName: this.table(table),
      ConsistentRead: true,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      FilterExpression: '#current = :current',
      ExpressionAttributeNames: { '#current': 'isCurrent' },
      ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix, ':current': false },
      ExclusiveStartKey: after ? { PK: pk, SK: after } : undefined,
      Limit: limit,
    }));
    return {
      items: (page.Items ?? []) as T[],
      after: page.LastEvaluatedKey?.SK as string | undefined,
    };
  }

  async due<T>(partition: string, at: string): Promise<T[]> {
    const page = await this.client.send(new QueryCommand({
      TableName: this.table('WorkItems'), IndexName: 'DueIndex',
      KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK <= :at',
      ExpressionAttributeValues: { ':pk': partition, ':at': `AT#${at}#WORK#\uffff` },
      Limit: 100,
    }));
    return (page.Items ?? []) as T[];
  }

  async activity<T>(partition: string, from: string, to: string, byRoom: boolean, limit: number, after?: ActivityKey) {
    const page = await this.client.send(new QueryCommand({
      TableName: this.table('ActivityLogs'),
      IndexName: byRoom ? 'RoomDayIndex' : undefined,
      KeyConditionExpression: '#pk = :pk AND SK BETWEEN :from AND :to',
      ExpressionAttributeNames: { '#pk': byRoom ? 'GSI1PK' : 'PK' },
      ExpressionAttributeValues: { ':pk': partition, ':from': `TS#${from}`, ':to': `TS#${to}` },
      ExclusiveStartKey: after, Limit: limit, ScanIndexForward: false,
    }));
    return { items: (page.Items ?? []) as T[], after: page.LastEvaluatedKey as ActivityKey | undefined };
  }

  newItem(table: Table, item: Key & Item): Write {
    return { Put: {
      TableName: this.table(table), Item: item, ConditionExpression: 'attribute_not_exists(PK)',
    } };
  }

  replace(table: Table, item: Key & Item, field: string, value: number | undefined): Write {
    if (value === undefined) return this.newItem(table, item);
    return { Put: {
      TableName: this.table(table), Item: item,
      ConditionExpression: '#revision = :expected',
      ExpressionAttributeNames: { '#revision': field },
      ExpressionAttributeValues: { ':expected': value },
    } };
  }

  checkRevision(table: Table, key: Key, field: string, value: number | undefined): Write {
    return { ConditionCheck: value === undefined
      ? { TableName: this.table(table), Key: key, ConditionExpression: 'attribute_not_exists(PK)' }
      : {
        TableName: this.table(table), Key: key, ConditionExpression: '#revision = :expected',
        ExpressionAttributeNames: { '#revision': field }, ExpressionAttributeValues: { ':expected': value },
      },
    };
  }

  checkActiveRoom(key: Key): Write {
    return { ConditionCheck: {
      TableName: this.tables.Classrooms, Key: key,
      ConditionExpression: 'payload.active = :active',
      ExpressionAttributeValues: { ':active': true },
    } };
  }

  async commit(writes: Write[]): Promise<boolean> {
    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: writes }));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException') {
        const reasons = (error as Error & { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
        if (reasons?.some(({ Code }) => Code === 'ConditionalCheckFailed' || Code === 'TransactionConflict')
          && reasons.every(({ Code }) => ['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(Code ?? 'None'))) {
          return false;
        }
      }
      if (error instanceof Error && error.name === 'TransactionConflictException') return false;
      throw error;
    }
  }
}
