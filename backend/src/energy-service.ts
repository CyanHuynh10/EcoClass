import { randomUUID } from 'node:crypto';
import type { components } from '../../shared/src/types/openapi.js';
import { CoreError, CoreStore, digest, revisionConflict } from './core-store.js';
import { projectDemo, readDemo } from './demo-run.js';
import type { AthenaQueryEvidence, EnergyLakeAdapter, ManifestRevisionRef } from './energy-athena.js';
import { renderEnergyCsv } from './energy-csv.js';
import {
  accumulateSegment,
  aggregateSegmentsToReport,
  createAccumulator,
  emptyUnknownSummary,
  finalizeSummary,
  materializeEnergyDatasets,
} from './energy-engine.js';
import {
  assertDataScope,
  assertSafeToken,
  defaultEnergyPolicy,
  encodeScopeKey,
  energyConstants,
  parseUtcTimestamp,
  resolveDashboardWindow,
  utcDatesForRange,
  type EnergyPolicy,
} from './energy-policy.js';
import { collectDaySourceHistory, EnergyProcessor, manifestKey, type EnergyDayManifest } from './energy-processor.js';

type Schemas = components['schemas'];
type ReportQuery = Schemas['ReportQuery'];
type ReportJob = Schemas['ReportJob'];
type EnergyResult = Schemas['EnergyResult'];
type Dashboard = Schemas['Dashboard'];

export interface EnergyReportQueue {
  enqueue(message: { jobId: string; scope: string; env: string }): Promise<void>;
}

export type EnergyReportWorkItem = {
  PK: string;
  kind: 'ENERGY_REPORT_JOB';
  env: string;
  scope: string;
  jobId: string;
  paramsHash: string;
  query: ReportQuery;
  status: ReportJob['status'];
  revision: number;
  createdAt: string;
  updatedAt: string;
  deadlineAt: string;
  correlationId: string;
  errorCode: string | null;
  resultKey?: string;
  csvKey?: string;
  resultVersion?: string;
  athenaEvidence?: AthenaQueryEvidence;
  sourceRevisions?: ManifestRevisionRef[];
  ttlEpochSeconds?: number;
  GSI1PK?: string;
  GSI1SK?: string;
};

interface FrozenReportPayload {
  jobId: string;
  scope: string;
  from: string;
  to: string;
  timezone: 'Asia/Ho_Chi_Minh';
  resultVersion: string;
  totals: Schemas['EnergySummary'];
  items: Schemas['EnergyRow'][];
}

interface ResultCursor {
  filter: string;
  offset: number;
}

function reportJobKey(scope: string, jobId: string) {
  return { PK: `SCOPE#${assertDataScope(scope)}#WORK#ENERGY_REPORT#${assertSafeToken(jobId, 'jobId')}` };
}

export function reportDuePartition(scope: string) {
  return `SCOPE#${assertDataScope(scope)}#DUE#ENERGY_REPORT`;
}

function artifactPrefix(env: string, scope: string, jobId: string) {
  return `energy-reports/env=${assertSafeToken(env, 'env')}/scope=${encodeScopeKey(scope)}/jobs/${assertSafeToken(jobId, 'jobId')}`;
}

function projectJob(item: EnergyReportWorkItem): ReportJob {
  return {
    jobId: item.jobId,
    query: item.query,
    status: item.status,
    createdAt: item.createdAt,
    correlationId: item.correlationId,
    errorCode: item.errorCode,
  };
}

function normalizeQuery(input: ReportQuery): ReportQuery {
  const fromMs = parseUtcTimestamp(input.from, 'from');
  const toMs = parseUtcTimestamp(input.to, 'to');
  if (fromMs >= toMs) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', 'Khoảng thời gian báo cáo phải thỏa from < to.');
  }
  const scope = assertDataScope(input.scope);
  const normalized: ReportQuery = {
    scope,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    granularity: input.granularity,
  };
  if (input.roomIds !== undefined) {
    normalized.roomIds = [...new Set(input.roomIds.map((id) => assertSafeToken(id, 'roomId')))].sort();
  }
  if (input.deviceIds !== undefined) {
    normalized.deviceIds = [...new Set(input.deviceIds.map((id) => assertSafeToken(id, 'deviceId')))].sort();
  }
  return normalized;
}

function parseResultCursor(filter: string, token?: string): number {
  if (token === undefined) return 0;
  try {
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(token)) throw new Error();
    const parsed = JSON.parse(Buffer.from(token, 'base64url').toString()) as ResultCursor;
    if (parsed.filter !== filter || !Number.isSafeInteger(parsed.offset) || parsed.offset < 0) {
      throw new Error();
    }
    return parsed.offset;
  } catch {
    throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ phân trang không khớp bộ lọc hoặc scope.');
  }
}

function encodeResultCursor(filter: string, offset: number): string {
  return Buffer.from(JSON.stringify({ filter, offset })).toString('base64url');
}

export class EnergyService {
  constructor(
    private readonly store: Pick<CoreStore, 'get' | 'page' | 'revisions' | 'activity' | 'due' | 'newItem' | 'replace' | 'commit'>,
    private readonly lake: EnergyLakeAdapter | undefined,
    private readonly queue: EnergyReportQueue | undefined,
    private readonly environment: string,
    private readonly policy: EnergyPolicy = defaultEnergyPolicy,
    private readonly clock = () => new Date(),
  ) {}

  private async ensureValidScope(scope: string) {
    assertDataScope(scope);
    if (scope.startsWith('DEMO:')) {
      return readDemo(this.store, scope.slice(5), this.environment);
    }
    return undefined;
  }

  async createEnergyReport(
    input: ReportQuery,
    actor: string,
    idempotencyKey: string,
    correlationId: string,
  ): Promise<ReportJob> {
    const query = normalizeQuery(input);
    await this.ensureValidScope(query.scope);
    const rangeMs = Date.parse(query.to) - Date.parse(query.from);
    if (rangeMs > this.policy.maxReportRangeDays * energyConstants.dayMs) {
      throw new CoreError(
        422,
        'REPORT_RANGE_EXCEEDED',
        `Khoảng thời gian báo cáo vượt quá tối đa ${this.policy.maxReportRangeDays} ngày.`,
      );
    }

    const paramsHash = digest({ env: this.environment, query });
    const replayKey = {
      PK: `SCOPE#${query.scope}#WORK#IDEMPOTENCY#${digest([actor, 'createEnergyReport', idempotencyKey])}`,
    };
    const existingReplay = await this.store.get<{ inputHash: string; response: string }>('WorkItems', replayKey);
    if (existingReplay) {
      if (existingReplay.inputHash !== paramsHash) {
        throw new CoreError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa Idempotency-Key đã được dùng với tham số khác.');
      }
      return this.getEnergyReportJob(existingReplay.response, query.scope);
    }

    const now = this.clock();
    const createdAt = now.toISOString();
    const deadlineAt = new Date(now.getTime() + this.policy.reportJobTimeoutSeconds * 1000).toISOString();
    // TTL 30 ngày áp dụng riêng cho WorkItems report job và bản ghi idempotency theo chính sách Phase 06.
    const ttlEpochSeconds = Math.floor(now.getTime() / 1000) + this.policy.reportJobTtlDays * 86_400;
    const jobId = randomUUID();
    const job: EnergyReportWorkItem = {
      ...reportJobKey(query.scope, jobId),
      kind: 'ENERGY_REPORT_JOB',
      env: this.environment,
      scope: query.scope,
      jobId,
      paramsHash,
      query,
      status: 'PENDING',
      revision: 1,
      createdAt,
      updatedAt: createdAt,
      deadlineAt,
      correlationId,
      errorCode: null,
      ttlEpochSeconds,
      GSI1PK: reportDuePartition(query.scope),
      GSI1SK: `AT#${deadlineAt}#WORK#${jobId}`,
    };

    const committed = await this.store.commit([
      this.store.newItem('WorkItems', job),
      this.store.newItem('WorkItems', {
        ...replayKey,
        kind: 'IDEMPOTENCY',
        inputHash: paramsHash,
        response: jobId,
        effectiveAt: createdAt,
        ttlEpochSeconds,
      }),
    ]);
    if (!committed) {
      const concurrent = await this.store.get<{ inputHash: string; response: string }>('WorkItems', replayKey);
      if (concurrent) {
        if (concurrent.inputHash !== paramsHash) {
          throw new CoreError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa Idempotency-Key đã được dùng với tham số khác.');
        }
        return this.getEnergyReportJob(concurrent.response, query.scope);
      }
      throw revisionConflict();
    }

    if (this.queue) {
      try {
        await this.queue.enqueue({ jobId, scope: query.scope, env: this.environment });
      } catch (error) {
        // DueIndex giữ job để worker phục hồi nếu gửi SQS thất bại tạm thời.
        console.warn(JSON.stringify({
          event: 'energy_report_enqueue_failed',
          correlationId,
          errorType: error instanceof Error ? error.name : 'UnknownError',
        }));
      }
    }
    return projectJob(job);
  }

  async getEnergyReportJob(jobId: string, requestedScope = 'OPERATING'): Promise<ReportJob> {
    const scope = assertDataScope(requestedScope);
    await this.ensureValidScope(scope);
    const job = await this.store.get<EnergyReportWorkItem>('WorkItems', reportJobKey(scope, jobId));
    if (!job || job.kind !== 'ENERGY_REPORT_JOB' || job.env !== this.environment || job.scope !== scope) {
      throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy tác vụ báo cáo năng lượng trong phạm vi yêu cầu.');
    }
    return projectJob(job);
  }

  private async readSucceededJob(jobId: string, requestedScope = 'OPERATING'): Promise<EnergyReportWorkItem> {
    const scope = assertDataScope(requestedScope);
    await this.ensureValidScope(scope);
    const job = await this.store.get<EnergyReportWorkItem>('WorkItems', reportJobKey(scope, jobId));
    if (!job || job.kind !== 'ENERGY_REPORT_JOB' || job.env !== this.environment || job.scope !== scope) {
      throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy tác vụ báo cáo năng lượng trong phạm vi yêu cầu.');
    }
    if (job.status !== 'SUCCEEDED' || !job.resultKey || !job.csvKey) {
      throw new CoreError(409, 'REPORT_NOT_READY', 'Báo cáo năng lượng chưa sẵn sàng.');
    }
    return job;
  }

  async getEnergyResult(
    jobId: string,
    filters: { scope?: string; cursor?: string; limit?: number },
    correlationId: string,
  ): Promise<EnergyResult> {
    if (!this.lake) {
      throw new CoreError(503, 'UNAVAILABLE', 'Chưa cấu hình kho kết quả năng lượng.');
    }
    const job = await this.readSucceededJob(jobId, filters.scope ?? 'OPERATING');
    const raw = await this.lake.getArtifact(job.resultKey!);
    if (!raw) {
      throw new CoreError(503, 'UNAVAILABLE', 'Không thể đọc bộ kết quả báo cáo đã lưu.');
    }
    const frozen = JSON.parse(raw) as FrozenReportPayload;
    if (frozen.scope !== job.scope || frozen.jobId !== job.jobId) {
      throw new CoreError(500, 'INTERNAL_ERROR', 'Phạm vi kết quả không khớp với tác vụ.');
    }

    const filterKey = digest([job.jobId, job.scope, frozen.resultVersion]);
    const offset = parseResultCursor(filterKey, filters.cursor);
    const limit = Math.min(filters.limit ?? 25, 100);
    if (offset > frozen.items.length) {
      throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ vượt ngoài kích thước kết quả.');
    }
    const pageItems = frozen.items.slice(offset, offset + limit);
    const nextCursor = offset + pageItems.length < frozen.items.length
      ? encodeResultCursor(filterKey, offset + pageItems.length)
      : null;

    return {
      jobId: frozen.jobId,
      scope: frozen.scope,
      from: frozen.from,
      to: frozen.to,
      timezone: frozen.timezone,
      totals: frozen.totals,
      items: pageItems,
      nextCursor,
      correlationId,
    };
  }

  async downloadEnergyCsv(jobId: string, requestedScope = 'OPERATING'): Promise<{ csv: string; filename: string }> {
    if (!this.lake) {
      throw new CoreError(503, 'UNAVAILABLE', 'Chưa cấu hình kho kết quả năng lượng.');
    }
    const job = await this.readSucceededJob(jobId, requestedScope);
    const csv = await this.lake.getArtifact(job.csvKey!);
    if (csv === undefined) {
      throw new CoreError(503, 'UNAVAILABLE', 'Không thể đọc tệp CSV đã lưu.');
    }
    return { csv, filename: `ecoclass-energy-${job.jobId}.csv` };
  }

  // Dashboard đọc nhanh từ cache manifest DynamoDB (không quét Athena mỗi chu kỳ polling 5s).
  async getDashboard(
    filters: { scope?: string; from?: string; to?: string },
    correlationId: string,
    loadRooms: (scope: string) => Promise<Schemas['RoomStatus'][]>,
  ): Promise<Dashboard> {
    const scope = assertDataScope(filters.scope ?? 'OPERATING');
    const demo = await this.ensureValidScope(scope);
    const now = this.clock();

    if ((filters.from && !filters.to) || (!filters.from && filters.to)) {
      throw new CoreError(400, 'INVALID_TIME_RANGE', 'Cần cung cấp đầy đủ cả from và to hoặc bỏ trống cả hai.');
    }
    let fromIso: string;
    let toIso: string;
    if (filters.from && filters.to) {
      const fMs = parseUtcTimestamp(filters.from, 'from');
      const tMs = parseUtcTimestamp(filters.to, 'to');
      if (fMs >= tMs) {
        throw new CoreError(400, 'INVALID_TIME_RANGE', 'Khoảng thời gian phải thỏa from < to.');
      }
      if (tMs - fMs > this.policy.maxReportRangeDays * energyConstants.dayMs) {
        throw new CoreError(422, 'REPORT_RANGE_EXCEEDED', 'Khoảng thời gian Dashboard vượt quá giới hạn cấu hình.');
      }
      fromIso = new Date(fMs).toISOString();
      toIso = new Date(tMs).toISOString();
    } else {
      const demoProj = demo?.startedAt ? projectDemo(demo, now) : undefined;
      const demoWin = demo?.startedAt && demoProj?.simulatedAt
        ? { startedAt: demo.startedAt, simulatedAt: demoProj.simulatedAt }
        : undefined;
      const resolved = resolveDashboardWindow(now, this.policy, demoWin);
      fromIso = resolved.from;
      toIso = resolved.to;
    }

    const [rooms, energy] = await Promise.all([
      loadRooms(scope),
      this.computeCachedEnergySummary(scope, fromIso, toIso),
    ]);

    return {
      scope,
      asOf: now.toISOString(),
      rooms,
      energy,
      correlationId,
    };
  }

  private async computeCachedEnergySummary(scope: string, fromIso: string, toIso: string): Promise<Schemas['EnergySummary']> {
    const fromMs = Date.parse(fromIso);
    const toMs = Date.parse(toIso);
    const dates = utcDatesForRange(fromMs, toMs);
    const now = this.clock();
    const manifests = await Promise.all(
      dates.map((d) => this.store.get<EnergyDayManifest>('WorkItems', manifestKey(this.environment, scope, d))),
    );

    const acc = createAccumulator();
    const includeLiveTransitions = dates.length <= this.policy.dashboardLiveFallbackMaxDays;

    for (let i = 0; i < dates.length; i++) {
      const utcDate = dates[i];
      const manifest = manifests[i];
      if (manifest && manifest.env === this.environment && manifest.scope === scope && manifest.segmentsCache) {
        for (const seg of manifest.segmentsCache) {
          accumulateSegment(acc, seg, fromMs, toMs);
        }
        continue;
      }
      // Khi chưa có manifest, đọc nhẹ cấu hình lịch/công suất snapshot (và transition trong cửa sổ ngắn) từ DynamoDB — không quét Athena.
      const source = await collectDaySourceHistory(this.store, this.environment, scope, utcDate, now, {
        includeTransitions: includeLiveTransitions,
        lookbackDays: 1,
      });
      const materialized = materializeEnergyDatasets({
        scope,
        windowStart: source.windowStart,
        windowEnd: source.windowEnd,
        observedUntil: source.observedUntil,
        sourceRevision: 'dashboard-live-fallback',
        deviceRevisions: source.deviceRevisions,
        scheduleRevisions: source.scheduleRevisions,
        transitions: source.transitions,
      });
      for (const seg of materialized.comparison_segments) {
        accumulateSegment(acc, seg, fromMs, toMs);
      }
    }

    if (acc.totalDurationMs <= 0) {
      return emptyUnknownSummary();
    }
    return finalizeSummary(acc);
  }
}

export class EnergyReportWorker {
  constructor(
    private readonly store: Pick<CoreStore, 'get' | 'page' | 'revisions' | 'activity' | 'due' | 'replace' | 'commit'>,
    private readonly lake: EnergyLakeAdapter,
    private readonly environment: string,
    private readonly policy: EnergyPolicy = defaultEnergyPolicy,
    private readonly processor?: EnergyProcessor,
    private readonly queue?: EnergyReportQueue,
    private readonly clock = () => new Date(),
  ) {}

  async processJob(jobId: string, scope: string): Promise<EnergyReportWorkItem | undefined> {
    const key = reportJobKey(scope, jobId);
    const existing = await this.store.get<EnergyReportWorkItem>('WorkItems', key);
    if (!existing || existing.kind !== 'ENERGY_REPORT_JOB' || existing.env !== this.environment || existing.scope !== scope) {
      return undefined;
    }
    if (existing.status === 'SUCCEEDED' || existing.status === 'FAILED' || existing.status === 'RUNNING') {
      return existing;
    }

    const now = this.clock();
    if (now.getTime() >= Date.parse(existing.deadlineAt)) {
      return this.markFailed(existing, 'REPORT_TIMEOUT');
    }

    // Chiếm quyền thực thi nguyên tử PENDING -> RUNNING để chống chạy trùng Athena.
    const claimed: EnergyReportWorkItem = {
      ...existing,
      status: 'RUNNING',
      revision: existing.revision + 1,
      updatedAt: now.toISOString(),
    };
    if (!(await this.store.commit([this.store.replace('WorkItems', claimed, 'revision', existing.revision)]))) {
      return this.store.get<EnergyReportWorkItem>('WorkItems', key);
    }

    try {
      const fromMs = Date.parse(claimed.query.from);
      const toMs = Date.parse(claimed.query.to);
      const utcDates = utcDatesForRange(fromMs, toMs);
      const manifestRefs: ManifestRevisionRef[] = [];

      for (const utcDate of utcDates) {
        // Khi có processor, luôn kiểm tra vật hóa idempotent (contentHash không đổi sẽ không ghi lại S3/Glue).
        const manifest = this.processor
          ? (await this.processor.materializeUtcDay(scope, utcDate)).manifest
          : await this.store.get<EnergyDayManifest>('WorkItems', manifestKey(this.environment, scope, utcDate));
        if (manifest && manifest.rowCounts.comparison_segments > 0) {
          manifestRefs.push({ utcDate, sourceRevision: manifest.activeSourceRevision });
        }
      }

      let segments: Awaited<ReturnType<EnergyLakeAdapter['queryComparisonSegments']>>['segments'] = [];
      let evidence: AthenaQueryEvidence | undefined;
      if (manifestRefs.length > 0) {
        const queryResult = await this.lake.queryComparisonSegments({
          env: this.environment,
          scope,
          from: claimed.query.from,
          to: claimed.query.to,
          manifests: manifestRefs,
          roomIds: claimed.query.roomIds,
          deviceIds: claimed.query.deviceIds,
        });
        segments = queryResult.segments;
        evidence = queryResult.evidence;
      }

      const aggregated = aggregateSegmentsToReport(segments, {
        from: claimed.query.from,
        to: claimed.query.to,
        granularity: claimed.query.granularity,
        weekStartDay: this.policy.weekStartDay,
        roomIds: claimed.query.roomIds,
        deviceIds: claimed.query.deviceIds,
      });

      const resultVersion = digest({
        jobId: claimed.jobId,
        scope,
        sourceRevisions: manifestRefs,
        totals: aggregated.totals,
        rowCount: aggregated.items.length,
      });

      const frozen: FrozenReportPayload = {
        jobId: claimed.jobId,
        scope,
        from: claimed.query.from,
        to: claimed.query.to,
        timezone: 'Asia/Ho_Chi_Minh',
        resultVersion,
        totals: aggregated.totals,
        items: aggregated.items,
      };
      const csv = renderEnergyCsv(frozen, this.policy.maxCsvRows);

      const prefix = artifactPrefix(this.environment, scope, claimed.jobId);
      const resultKey = `${prefix}/result.json`;
      const csvKey = `${prefix}/report.csv`;
      await Promise.all([
        this.lake.putArtifact(resultKey, JSON.stringify(frozen), 'application/json; charset=utf-8'),
        this.lake.putArtifact(csvKey, csv, 'text/csv; charset=utf-8'),
      ]);

      const succeeded: EnergyReportWorkItem = {
        ...claimed,
        status: 'SUCCEEDED',
        revision: claimed.revision + 1,
        updatedAt: this.clock().toISOString(),
        errorCode: null,
        resultKey,
        csvKey,
        resultVersion,
        sourceRevisions: manifestRefs,
        ...(evidence ? { athenaEvidence: evidence } : {}),
      };
      delete succeeded.GSI1PK;
      delete succeeded.GSI1SK;
      await this.store.commit([this.store.replace('WorkItems', succeeded, 'revision', claimed.revision)]);
      return succeeded;
    } catch (error) {
      const code = error instanceof CoreError ? error.code : 'ATHENA_QUERY_FAILED';
      console.error(JSON.stringify({
        event: 'energy_report_job_failed',
        correlationId: claimed.correlationId,
        jobId: claimed.jobId,
        errorCode: code,
        errorType: error instanceof Error ? error.name : 'UnknownError',
      }));
      return this.markFailed(claimed, code);
    }
  }

  private async markFailed(job: EnergyReportWorkItem, errorCode: string): Promise<EnergyReportWorkItem> {
    const failed: EnergyReportWorkItem = {
      ...job,
      status: 'FAILED',
      revision: job.revision + 1,
      updatedAt: this.clock().toISOString(),
      errorCode,
    };
    delete failed.GSI1PK;
    delete failed.GSI1SK;
    await this.store.commit([this.store.replace('WorkItems', failed, 'revision', job.revision)]);
    return failed;
  }

  async recoverDueJobs(scope: string): Promise<number> {
    const nowIso = this.clock().toISOString();
    const due = await this.store.due<EnergyReportWorkItem>(reportDuePartition(scope), nowIso);
    let handled = 0;
    for (const job of due) {
      if (job.kind !== 'ENERGY_REPORT_JOB' || job.env !== this.environment) continue;
      if (Date.now() >= Date.parse(job.deadlineAt) || this.clock().getTime() >= Date.parse(job.deadlineAt)) {
        await this.markFailed(job, 'REPORT_TIMEOUT');
        handled++;
      } else if (job.status === 'PENDING' && this.queue) {
        await this.queue.enqueue({ jobId: job.jobId, scope: job.scope, env: job.env });
        handled++;
      }
    }
    return handled;
  }
}
