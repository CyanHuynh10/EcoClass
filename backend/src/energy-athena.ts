import {
  AthenaClient,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
  StartQueryExecutionCommand,
  StopQueryExecutionCommand,
} from '@aws-sdk/client-athena';
import {
  CreatePartitionCommand,
  GlueClient,
  UpdatePartitionCommand,
  type Column,
} from '@aws-sdk/client-glue';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CoreError } from './core-store.js';
import type { ComparisonSegmentRow } from './energy-engine.js';
import type { EnergyDatasetName } from './energy-parquet.js';
import {
  assertDataScope,
  assertSafeToken,
  assertUtcDate,
  encodeScopeKey,
  parseUtcTimestamp,
  type EnergyPolicy,
} from './energy-policy.js';

export interface ManifestRevisionRef {
  utcDate: string;
  sourceRevision: string;
}

export interface AthenaSegmentQueryParams {
  env: string;
  scope: string;
  from: string;
  to: string;
  manifests: readonly ManifestRevisionRef[];
  roomIds?: readonly string[];
  deviceIds?: readonly string[];
}

export interface AthenaQueryEvidence {
  queryExecutionId: string;
  state: string;
  bytesScanned: number;
  engineExecutionTimeMs: number;
  outputLocation?: string;
}

export interface AthenaSegmentQueryResult {
  segments: ComparisonSegmentRow[];
  evidence: AthenaQueryEvidence;
}

export interface EnergyLakeAdapter {
  writeParquet(
    dataset: EnergyDatasetName,
    env: string,
    scope: string,
    utcDate: string,
    sourceRevision: string,
    bytes: Uint8Array,
  ): Promise<string>;
  ensurePartition(
    dataset: EnergyDatasetName,
    env: string,
    scope: string,
    utcDate: string,
  ): Promise<void>;
  queryComparisonSegments(params: AthenaSegmentQueryParams): Promise<AthenaSegmentQueryResult>;
  putArtifact(key: string, body: string, contentType: string): Promise<void>;
  getArtifact(key: string): Promise<string | undefined>;
}

const sqlIdentifierPattern = /^[a-zA-Z0-9_]{1,128}$/;

function assertSqlIdentifier(value: string, label: string): string {
  if (!sqlIdentifierPattern.test(value)) {
    throw new CoreError(500, 'INTERNAL_ERROR', `${label} không hợp lệ cho truy vấn phân tích.`);
  }
  return value;
}

function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function partitionPrefix(dataset: EnergyDatasetName, env: string, scope: string, utcDate: string): string {
  const safeEnv = assertSafeToken(env, 'env');
  const encodedScope = encodeScopeKey(scope);
  const safeDate = assertUtcDate(utcDate);
  return `energy/${dataset}/env=${safeEnv}/scope=${encodedScope}/utc_date=${safeDate}/`;
}

// Sinh câu truy vấn Athena tối ưu partition pruning, không dùng SELECT *, mọi tham số đã xác thực chặt.
export function buildComparisonSegmentsSql(
  database: string,
  table: string,
  params: AthenaSegmentQueryParams,
): string {
  const safeDb = assertSqlIdentifier(database, 'database');
  const safeTable = assertSqlIdentifier(table, 'table');
  const safeEnv = assertSafeToken(params.env, 'env');
  const encodedScope = encodeScopeKey(assertDataScope(params.scope));
  const fromIso = new Date(parseUtcTimestamp(params.from, 'from')).toISOString();
  const toIso = new Date(parseUtcTimestamp(params.to, 'to')).toISOString();
  if (Date.parse(fromIso) >= Date.parse(toIso)) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', 'Khoảng thời gian truy vấn không hợp lệ.');
  }
  if (!params.manifests.length) {
    throw new CoreError(400, 'INVALID_REQUEST', 'Thiếu manifest phân vùng cho truy vấn Athena.');
  }

  const utcDates = [...new Set(params.manifests.map((m) => assertUtcDate(m.utcDate)))].sort();
  const revisionClauses = params.manifests.map((m) => {
    const d = assertUtcDate(m.utcDate);
    const rev = assertSafeToken(m.sourceRevision, 'sourceRevision');
    return `(utc_date = ${sqlStringLiteral(d)} AND source_revision = ${sqlStringLiteral(rev)})`;
  });

  const filters: string[] = [
    `env = ${sqlStringLiteral(safeEnv)}`,
    `scope = ${sqlStringLiteral(encodedScope)}`,
    `utc_date IN (${utcDates.map(sqlStringLiteral).join(', ')})`,
    `(${revisionClauses.join(' OR ')})`,
    `start_at < ${sqlStringLiteral(toIso)}`,
    `end_at > ${sqlStringLiteral(fromIso)}`,
  ];

  if (params.roomIds?.length) {
    const rooms = [...new Set(params.roomIds.map((id) => assertSafeToken(id, 'roomId')))].sort();
    filters.push(`room_id IN (${rooms.map(sqlStringLiteral).join(', ')})`);
  }
  if (params.deviceIds?.length) {
    const devices = [...new Set(params.deviceIds.map((id) => assertSafeToken(id, 'deviceId')))].sort();
    filters.push(`device_id IN (${devices.map(sqlStringLiteral).join(', ')})`);
  }

  return [
    'SELECT segment_id, room_id, device_id, start_at, end_at, rated_power_w, baseline_on, reported_state, quality, source_revision',
    `FROM "${safeDb}"."${safeTable}"`,
    `WHERE ${filters.join(' AND ')}`,
    'ORDER BY start_at ASC, room_id ASC, device_id ASC',
  ].join('\n');
}

const glueColumnsByDataset: Record<EnergyDatasetName, Column[]> = {
  reported_transitions: [
    { Name: 'event_id', Type: 'string' },
    { Name: 'room_id', Type: 'string' },
    { Name: 'device_id', Type: 'string' },
    { Name: 'observed_at', Type: 'string' },
    { Name: 'ingested_at', Type: 'string' },
    { Name: 'reported_state', Type: 'string' },
    { Name: 'quality', Type: 'string' },
    { Name: 'generation', Type: 'bigint' },
    { Name: 'source_revision', Type: 'string' },
  ],
  device_power_revisions: [
    { Name: 'room_id', Type: 'string' },
    { Name: 'device_id', Type: 'string' },
    { Name: 'power_revision', Type: 'int' },
    { Name: 'effective_from', Type: 'string' },
    { Name: 'effective_to', Type: 'string' },
    { Name: 'rated_power_w', Type: 'double' },
    { Name: 'source_revision', Type: 'string' },
  ],
  schedule_occurrences: [
    { Name: 'occurrence_id', Type: 'string' },
    { Name: 'room_id', Type: 'string' },
    { Name: 'schedule_revision', Type: 'int' },
    { Name: 'starts_at', Type: 'string' },
    { Name: 'ends_at', Type: 'string' },
    { Name: 'baseline_device_set_version', Type: 'string' },
    { Name: 'source_revision', Type: 'string' },
  ],
  comparison_segments: [
    { Name: 'segment_id', Type: 'string' },
    { Name: 'room_id', Type: 'string' },
    { Name: 'device_id', Type: 'string' },
    { Name: 'start_at', Type: 'string' },
    { Name: 'end_at', Type: 'string' },
    { Name: 'rated_power_w', Type: 'double' },
    { Name: 'baseline_on', Type: 'boolean' },
    { Name: 'reported_state', Type: 'string' },
    { Name: 'quality', Type: 'string' },
    { Name: 'source_revision', Type: 'string' },
  ],
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface AwsEnergyLakeConfig {
  bucket: string;
  database: string;
  workGroup: string;
  policy: EnergyPolicy;
  s3?: S3Client;
  glue?: GlueClient;
  athena?: AthenaClient;
}

export class AwsEnergyLakeAdapter implements EnergyLakeAdapter {
  private readonly s3: S3Client;
  private readonly glue: GlueClient;
  private readonly athena: AthenaClient;

  constructor(private readonly config: AwsEnergyLakeConfig) {
    this.s3 = config.s3 ?? new S3Client({});
    this.glue = config.glue ?? new GlueClient({});
    this.athena = config.athena ?? new AthenaClient({});
  }

  async writeParquet(
    dataset: EnergyDatasetName,
    env: string,
    scope: string,
    utcDate: string,
    sourceRevision: string,
    bytes: Uint8Array,
  ): Promise<string> {
    const safeRev = assertSafeToken(sourceRevision, 'sourceRevision');
    const key = `${partitionPrefix(dataset, env, scope, utcDate)}${safeRev}.parquet`;
    await this.s3.send(new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
      Body: bytes,
      ContentType: 'application/vnd.apache.parquet',
      ServerSideEncryption: 'AES256',
    }));
    return key;
  }

  async ensurePartition(
    dataset: EnergyDatasetName,
    env: string,
    scope: string,
    utcDate: string,
  ): Promise<void> {
    const safeEnv = assertSafeToken(env, 'env');
    const encodedScope = encodeScopeKey(scope);
    const safeDate = assertUtcDate(utcDate);
    const location = `s3://${this.config.bucket}/${partitionPrefix(dataset, safeEnv, scope, safeDate)}`;
    const partitionInput = {
      Values: [safeEnv, encodedScope, safeDate],
      StorageDescriptor: {
        Columns: glueColumnsByDataset[dataset],
        Location: location,
        InputFormat: 'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat',
        OutputFormat: 'org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat',
        Compressed: true,
        SerdeInfo: {
          SerializationLibrary: 'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe',
          Parameters: { 'serialization.format': '1' },
        },
      },
    };
    try {
      await this.glue.send(new CreatePartitionCommand({
        DatabaseName: this.config.database,
        TableName: dataset,
        PartitionInput: partitionInput,
      }));
    } catch (error) {
      if (error instanceof Error && error.name === 'AlreadyExistsException') {
        await this.glue.send(new UpdatePartitionCommand({
          DatabaseName: this.config.database,
          TableName: dataset,
          PartitionValueList: [safeEnv, encodedScope, safeDate],
          PartitionInput: partitionInput,
        }));
        return;
      }
      throw error;
    }
  }

  async queryComparisonSegments(params: AthenaSegmentQueryParams): Promise<AthenaSegmentQueryResult> {
    const sql = buildComparisonSegmentsSql(this.config.database, 'comparison_segments', params);
    const started = await this.athena.send(new StartQueryExecutionCommand({
      QueryString: sql,
      QueryExecutionContext: { Database: this.config.database },
      WorkGroup: this.config.workGroup,
    }));
    const queryExecutionId = started.QueryExecutionId;
    if (!queryExecutionId) {
      throw new CoreError(503, 'ATHENA_QUERY_FAILED', 'Athena không trả mã phiên truy vấn.');
    }

    const deadlineMs = Date.now() + this.config.policy.reportJobTimeoutSeconds * 1000;
    let state = 'QUEUED';
    let bytesScanned = 0;
    let engineExecutionTimeMs = 0;
    let outputLocation: string | undefined;
    let failureReason: string | undefined;

    for (let attempt = 0; attempt < this.config.policy.maxPollAttempts; attempt++) {
      const exec = await this.athena.send(new GetQueryExecutionCommand({ QueryExecutionId: queryExecutionId }));
      const status = exec.QueryExecution?.Status;
      state = status?.State ?? 'FAILED';
      bytesScanned = exec.QueryExecution?.Statistics?.DataScannedInBytes ?? 0;
      engineExecutionTimeMs = exec.QueryExecution?.Statistics?.EngineExecutionTimeInMillis ?? 0;
      outputLocation = exec.QueryExecution?.ResultConfiguration?.OutputLocation;
      failureReason = status?.StateChangeReason;

      if (state === 'SUCCEEDED') break;
      if (state === 'FAILED' || state === 'CANCELLED') {
        const limitHit = Boolean(failureReason && /byte.*limit|bytes scanned/i.test(failureReason));
        throw new CoreError(
          limitHit ? 422 : 500,
          limitHit ? 'SCAN_LIMIT_EXCEEDED' : 'ATHENA_QUERY_FAILED',
          limitHit ? 'Truy vấn vượt hạn mức dung lượng quét Athena.' : 'Truy vấn Athena không thành công.',
        );
      }
      if (Date.now() >= deadlineMs) {
        await this.athena.send(new StopQueryExecutionCommand({ QueryExecutionId: queryExecutionId })).catch(() => undefined);
        throw new CoreError(504, 'REPORT_TIMEOUT', 'Truy vấn Athena vượt quá thời gian cho phép.');
      }
      await sleep(Math.min(this.config.policy.reportJobPollIntervalMs, Math.max(100, deadlineMs - Date.now())));
    }

    if (state !== 'SUCCEEDED') {
      await this.athena.send(new StopQueryExecutionCommand({ QueryExecutionId: queryExecutionId })).catch(() => undefined);
      throw new CoreError(504, 'REPORT_TIMEOUT', 'Truy vấn Athena vượt quá giới hạn lượt kiểm tra.');
    }

    const segments: ComparisonSegmentRow[] = [];
    let nextToken: string | undefined;
    let isFirstPage = true;
    do {
      const page = await this.athena.send(new GetQueryResultsCommand({
        QueryExecutionId: queryExecutionId,
        NextToken: nextToken,
        MaxResults: 1000,
      }));
      const rows = page.ResultSet?.Rows ?? [];
      const startIndex = isFirstPage ? 1 : 0;
      isFirstPage = false;
      for (let i = startIndex; i < rows.length; i++) {
        const cols = rows[i].Data?.map((d) => d.VarCharValue ?? '') ?? [];
        if (cols.length < 10) continue;
        segments.push({
          segment_id: cols[0],
          room_id: cols[1],
          device_id: cols[2],
          start_at: cols[3],
          end_at: cols[4],
          rated_power_w: Number(cols[5]),
          baseline_on: cols[6] === 'true',
          reported_state: cols[7] as ComparisonSegmentRow['reported_state'],
          quality: cols[8] as ComparisonSegmentRow['quality'],
          source_revision: cols[9],
        });
      }
      nextToken = page.NextToken;
    } while (nextToken);

    return {
      segments,
      evidence: {
        queryExecutionId,
        state,
        bytesScanned,
        engineExecutionTimeMs,
        outputLocation,
      },
    };
  }

  async putArtifact(key: string, body: string, contentType: string): Promise<void> {
    await this.s3.send(new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ServerSideEncryption: 'AES256',
    }));
  }

  async getArtifact(key: string): Promise<string | undefined> {
    try {
      const response = await this.s3.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
      return await response.Body?.transformToString('utf8');
    } catch (error) {
      if (error instanceof Error && (error.name === 'NoSuchKey' || error.name === 'NotFound')) return undefined;
      throw error;
    }
  }
}
