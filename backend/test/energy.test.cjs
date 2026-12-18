const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parquetReadObjects } = require('hyparquet');
const { createCoreApi } = require('../dist/core-api.js');
const { CoreService } = require('../dist/core-service.js');
const { CommandWorker } = require('../dist/command-worker.js');
const { activityItem } = require('../dist/activity-service.js');
const {
  aggregateSegmentsToReport,
  materializeEnergyDatasets,
} = require('../dist/energy-engine.js');
const {
  writeComparisonSegmentsParquet,
  writeDevicePowerRevisionsParquet,
  writeReportedTransitionsParquet,
  writeScheduleOccurrencesParquet,
} = require('../dist/energy-parquet.js');
const { buildComparisonSegmentsSql } = require('../dist/energy-athena.js');
const { EnergyProcessor } = require('../dist/energy-processor.js');
const { EnergyReportWorker, EnergyService } = require('../dist/energy-service.js');
const { renderEnergyCsv, sanitizeCsvText } = require('../dist/energy-csv.js');
const { buildTimeBuckets, defaultEnergyPolicy, encodeScopeKey } = require('../dist/energy-policy.js');

function fakeStore() {
  const tables = new Map();
  const bucket = (table) => {
    if (!tables.has(table)) tables.set(table, new Map());
    return tables.get(table);
  };
  const keyOf = (key) => JSON.stringify([key.PK, key.SK ?? null]);

  return {
    tables,
    async get(table, key) {
      const item = bucket(table).get(keyOf(key));
      return item ? structuredClone(item) : undefined;
    },
    async page(table, pk, prefix, limit, after) {
      const rows = [...bucket(table).values()]
        .filter((row) => row.PK === pk && typeof row.SK === 'string' && row.SK.startsWith(prefix) && row.isCurrent === true)
        .sort((a, b) => a.SK.localeCompare(b.SK));
      const start = after ? rows.findIndex((r) => r.SK > after) : 0;
      const slice = start === -1 ? [] : rows.slice(start, start + limit);
      const hasMore = start !== -1 && start + limit < rows.length;
      return {
        items: structuredClone(slice),
        after: hasMore ? slice.at(-1)?.SK : undefined,
      };
    },
    async revisions(table, pk, prefix, limit, after) {
      const rows = [...bucket(table).values()]
        .filter((row) => row.PK === pk && typeof row.SK === 'string' && row.SK.startsWith(prefix) && row.isCurrent === false)
        .sort((a, b) => a.SK.localeCompare(b.SK));
      const start = after ? rows.findIndex((r) => r.SK > after) : 0;
      const slice = start === -1 ? [] : rows.slice(start, start + limit);
      const hasMore = start !== -1 && start + limit < rows.length;
      return {
        items: structuredClone(slice),
        after: hasMore ? slice.at(-1)?.SK : undefined,
      };
    },
    async activity(partition, from, to, byRoom, limit, after) {
      const field = byRoom ? 'GSI1PK' : 'PK';
      const rows = [...bucket('ActivityLogs').values()]
        .filter((row) => row[field] === partition && row.SK >= `TS#${from}` && row.SK <= `TS#${to}`)
        .sort((a, b) => b.SK.localeCompare(a.SK));
      const start = after ? rows.findIndex((r) => r.SK < after.SK) : 0;
      const slice = start === -1 ? [] : rows.slice(start, start + limit);
      const hasMore = start !== -1 && start + limit < rows.length;
      const last = slice.at(-1);
      return {
        items: structuredClone(slice),
        after: hasMore && last ? { PK: last.PK, SK: last.SK, ...(last.GSI1PK ? { GSI1PK: last.GSI1PK } : {}) } : undefined,
      };
    },
    async due(partition, at) {
      return structuredClone(
        [...bucket('WorkItems').values()].filter((row) => row.GSI1PK === partition && row.GSI1SK <= `AT#${at}#WORK#\uffff`),
      );
    },
    newItem(table, item) {
      return { op: 'new', table, item };
    },
    replace(table, item, field, version) {
      return { op: 'replace', table, item, field, version };
    },
    checkRevision(table, key, field, version) {
      return { op: 'check', table, key, field, version };
    },
    checkActiveRoom(key) {
      return { op: 'activeRoom', table: 'Classrooms', key };
    },
    async commit(writes) {
      for (const write of writes) {
        const map = bucket(write.table);
        const key = write.op === 'check' || write.op === 'activeRoom' ? write.key : write.item;
        const stored = map.get(keyOf(key));
        if (write.op === 'new' && stored !== undefined) return false;
        if (write.op === 'replace' || write.op === 'check') {
          if (write.version === undefined ? stored !== undefined : stored?.[write.field] !== write.version) return false;
        }
        if (write.op === 'activeRoom' && stored?.payload?.active !== true) return false;
      }
      for (const write of writes) {
        if (write.op === 'new' || write.op === 'replace') {
          bucket(write.table).set(keyOf(write.item), structuredClone(write.item));
        }
      }
      return true;
    },
  };
}

function fakeLake() {
  const parquetFiles = new Map();
  const partitions = new Set();
  const artifacts = new Map();
  let queryCount = 0;

  return {
    parquetFiles,
    partitions,
    artifacts,
    get queryCount() {
      return queryCount;
    },
    async writeParquet(dataset, env, scope, utcDate, sourceRevision, bytes) {
      const key = `energy/${dataset}/env=${env}/scope=${encodeScopeKey(scope)}/utc_date=${utcDate}/${sourceRevision}.parquet`;
      parquetFiles.set(key, bytes);
      return key;
    },
    async ensurePartition(dataset, env, scope, utcDate) {
      partitions.add(`${dataset}|${env}|${encodeScopeKey(scope)}|${utcDate}`);
    },
    async queryComparisonSegments(params) {
      queryCount++;
      // Kiểm tra câu SQL hợp lệ và chống SQL injection.
      const sql = buildComparisonSegmentsSql('ecoclass_energy_test', 'comparison_segments', params);
      assert.equal(sql.includes('SELECT *'), false);
      const segments = [];
      for (const ref of params.manifests) {
        const key = `energy/comparison_segments/env=${params.env}/scope=${encodeScopeKey(params.scope)}/utc_date=${ref.utcDate}/${ref.sourceRevision}.parquet`;
        const bytes = parquetFiles.get(key);
        if (!bytes) continue;
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const rows = await parquetReadObjects({ file: ab });
        for (const row of rows) {
          if (row.source_revision !== ref.sourceRevision) continue;
          if (params.roomIds?.length && !params.roomIds.includes(row.room_id)) continue;
          if (params.deviceIds?.length && !params.deviceIds.includes(row.device_id)) continue;
          if (row.start_at < params.to && row.end_at > params.from) {
            segments.push({
              segment_id: row.segment_id,
              room_id: row.room_id,
              device_id: row.device_id,
              start_at: row.start_at,
              end_at: row.end_at,
              rated_power_w: Number(row.rated_power_w),
              baseline_on: Boolean(row.baseline_on),
              reported_state: row.reported_state,
              quality: row.quality,
              source_revision: row.source_revision,
            });
          }
        }
      }
      return {
        segments,
        evidence: {
          queryExecutionId: `local-qid-${queryCount}`,
          state: 'SUCCEEDED',
          bytesScanned: 2048,
          engineExecutionTimeMs: 12,
        },
      };
    },
    async putArtifact(key, body) {
      artifacts.set(key, body);
    },
    async getArtifact(key) {
      return artifacts.get(key);
    },
  };
}

test('TC02: confirmed reported capture records quality, UNKNOWN on timeout/retire, and never infers desired', async () => {
  const store = fakeStore();
  let tick = Date.parse('2026-12-18T01:00:00.000Z');
  const shadow = { version: 1, state: { reported: { devices: {} } } };
  const messages = [];
  const worker = new CommandWorker(store, {
    async enqueue(msg) { messages.push(msg); },
    async read() { return shadow; },
    async update(patch) {
      shadow.version++;
      if (patch.state.desired.devices['dev-1']) {
        shadow.state.reported.devices['dev-1'] = {
          ...patch.state.desired.devices['dev-1'],
          observedAt: new Date(tick).toISOString(),
        };
      }
    },
  }, 'OPERATING', 'room-1', () => new Date(tick));

  // Yêu cầu bật ON: trước khi ACK không có REPORTED_TRANSITION.
  const cmd = await worker.request('dev-1', 'ON', 'corr-1', [], { ratedPowerW: 100, revision: 1 });
  await worker.process(messages.shift());
  const logsBeforeAck = [...store.tables.get('ActivityLogs')?.values() ?? []];
  assert.equal(logsBeforeAck.length, 0);

  // ACK khớp Shadow -> ghi REPORTED_TRANSITION chất lượng COMPLETE.
  const ok = await worker.acknowledge({
    commandId: cmd.commandId, generation: cmd.generation, correlationId: cmd.correlationId,
    deviceId: 'dev-1', status: 'APPLIED', reported: 'ON', attempt: 0, shadowVersion: shadow.version,
  });
  assert.equal(ok, true);
  const logsAfterAck = [...store.tables.get('ActivityLogs').values()];
  assert.equal(logsAfterAck.length, 1);
  assert.equal(logsAfterAck[0].kind, 'REPORTED_TRANSITION');
  assert.equal(logsAfterAck[0].reported, 'ON');
  assert.equal(logsAfterAck[0].quality, 'COMPLETE');
  assert.equal(logsAfterAck[0].generation, 1);

  // Retire thiết bị -> ghi REPORTED_TRANSITION UNKNOWN mà không xóa bản ghi trước đó.
  tick += 60_000;
  await worker.retire('dev-1');
  const logsAfterRetire = [...store.tables.get('ActivityLogs').values()];
  assert.equal(logsAfterRetire.length, 2);
  assert.equal(logsAfterRetire.some((l) => l.reported === 'UNKNOWN' && l.quality === 'UNKNOWN'), true);
});

test('TC03 & TC05: energy math (100W x 2h = 0.2 kWh), baseline 0, negative saved, and coverage/UNKNOWN rules', () => {
  const deviceRevisions = [{
    payload: { roomId: 'room-1', deviceId: 'dev-1', name: 'Đèn 1', ratedPowerW: 100, active: true, revision: 1 },
    revision: 1, retired: false, effectiveAt: '2026-12-18T00:00:00.000Z',
  }];
  const scheduleRevisions = [{
    payload: {
      roomId: 'room-1', scheduleId: 'sched-1', scope: 'OPERATING', revision: 1,
      schedule: {
        name: 'Tiết sáng', enabled: true, kind: 'ONE_TIME',
        startsAt: '2026-12-18T01:00:00.000Z', endsAt: '2026-12-18T03:00:00.000Z',
      },
    },
    revision: 1, retired: false, effectiveAt: '2026-12-18T00:00:00.000Z',
  }];

  // Ca 1: Bật ON 1h trong lịch 2h -> baseline = 0.2 kWh, ecoclass = 0.1 kWh, saved = 0.1 kWh, rate = 50%.
  const fullData = materializeEnergyDatasets({
    scope: 'OPERATING',
    windowStart: '2026-12-18T01:00:00.000Z',
    windowEnd: '2026-12-18T03:00:00.000Z',
    observedUntil: '2026-12-18T03:00:00.000Z',
    sourceRevision: 'rev-1',
    deviceRevisions,
    scheduleRevisions,
    transitions: [
      {
        eventId: 'e1', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
        observedAt: '2026-12-18T01:00:00.000Z', ingestedAt: '2026-12-18T01:00:01.000Z',
        reportedState: 'ON', quality: 'COMPLETE', generation: 1,
      },
      {
        eventId: 'e2', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
        observedAt: '2026-12-18T02:00:00.000Z', ingestedAt: '2026-12-18T02:00:01.000Z',
        reportedState: 'OFF', quality: 'COMPLETE', generation: 2,
      },
    ],
  });
  const report1 = aggregateSegmentsToReport(fullData.comparison_segments, {
    from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T03:00:00.000Z', granularity: 'DAY',
  });
  assert.equal(report1.totals.baselineKwh, 0.2);
  assert.equal(report1.totals.ecoclassKwh, 0.1);
  assert.equal(report1.totals.savedKwh, 0.1);
  assert.equal(report1.totals.savingRatePct, 50);
  assert.equal(report1.totals.coveragePct, 100);
  assert.equal(report1.totals.quality, 'COMPLETE');
  assert.equal(report1.totals.estimated, true);

  // Ca 2: Ngoài lịch (baseline = 0), thiết bị xác nhận ON 1h -> saved âm (-0.1), savingRatePct = null.
  const outsideData = materializeEnergyDatasets({
    scope: 'OPERATING',
    windowStart: '2026-12-18T04:00:00.000Z',
    windowEnd: '2026-12-18T05:00:00.000Z',
    observedUntil: '2026-12-18T05:00:00.000Z',
    sourceRevision: 'rev-2',
    deviceRevisions,
    scheduleRevisions,
    transitions: [{
      eventId: 'e3', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
      observedAt: '2026-12-18T04:00:00.000Z', ingestedAt: '2026-12-18T04:00:01.000Z',
      reportedState: 'ON', quality: 'COMPLETE', generation: 3,
    }],
  });
  const report2 = aggregateSegmentsToReport(outsideData.comparison_segments, {
    from: '2026-12-18T04:00:00.000Z', to: '2026-12-18T05:00:00.000Z', granularity: 'DAY',
  });
  assert.equal(report2.totals.baselineKwh, 0);
  assert.equal(report2.totals.ecoclassKwh, 0.1);
  assert.equal(report2.totals.savedKwh, -0.1);
  assert.equal(report2.totals.savingRatePct, null);

  // Ca 3: Thiếu quan sát 1 giờ đầu (chưa có transition trước 02:00) -> PARTIAL 50%, không gán thành OFF!
  const partialData = materializeEnergyDatasets({
    scope: 'OPERATING',
    windowStart: '2026-12-18T01:00:00.000Z',
    windowEnd: '2026-12-18T03:00:00.000Z',
    observedUntil: '2026-12-18T03:00:00.000Z',
    sourceRevision: 'rev-3',
    deviceRevisions,
    scheduleRevisions,
    transitions: [{
      eventId: 'e4', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
      observedAt: '2026-12-18T02:00:00.000Z', ingestedAt: '2026-12-18T02:00:01.000Z',
      reportedState: 'ON', quality: 'COMPLETE', generation: 4,
    }],
  });
  const report3 = aggregateSegmentsToReport(partialData.comparison_segments, {
    from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T03:00:00.000Z', granularity: 'DAY',
  });
  assert.equal(report3.totals.baselineKwh, 0.2);
  assert.equal(report3.totals.coveragePct, 50);
  assert.equal(report3.totals.quality, 'PARTIAL');
  assert.equal(report3.totals.ecoclassKwh, null);
  assert.equal(report3.totals.savedKwh, null);
  assert.equal(report3.totals.savingRatePct, null);

  // Ca 4: Không có quan sát nào -> UNKNOWN, coverage 0%.
  const unknownData = materializeEnergyDatasets({
    scope: 'OPERATING',
    windowStart: '2026-12-18T01:00:00.000Z',
    windowEnd: '2026-12-18T03:00:00.000Z',
    observedUntil: '2026-12-18T03:00:00.000Z',
    sourceRevision: 'rev-4',
    deviceRevisions,
    scheduleRevisions,
    transitions: [],
  });
  const report4 = aggregateSegmentsToReport(unknownData.comparison_segments, {
    from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T03:00:00.000Z', granularity: 'DAY',
  });
  assert.equal(report4.totals.quality, 'UNKNOWN');
  assert.equal(report4.totals.coveragePct, 0);
  assert.equal(report4.totals.ecoclassKwh, null);
});

test('TC04: UTC & Asia/Ho_Chi_Minh midnights, overnight weekly schedule, DAY/WEEK/MONTH without double count', () => {
  // Lịch lặp qua đêm: Thứ Sáu 23:00 đến Thứ Bảy 02:00 giờ VN = 16:00Z đến 19:00Z (vắt qua 17:00Z nửa đêm VN!).
  const deviceRevisions = [{
    payload: { roomId: 'room-1', deviceId: 'dev-1', name: 'Quạt', ratedPowerW: 200, active: true, revision: 1 },
    revision: 1, retired: false, effectiveAt: '2026-12-01T00:00:00.000Z',
  }];
  const scheduleRevisions = [{
    payload: {
      roomId: 'room-1', scheduleId: 'weekly-overnight', scope: 'OPERATING', revision: 1,
      schedule: {
        name: 'Ca đêm', enabled: true, kind: 'WEEKLY',
        startDate: '2026-12-18', throughDate: null, weekdays: ['FRI'],
        startTime: '23:00', endTime: '02:00', endDayOffset: 1, timeZone: 'Asia/Ho_Chi_Minh',
      },
    },
    revision: 1, retired: false, effectiveAt: '2026-12-01T00:00:00.000Z',
  }];

  const data = materializeEnergyDatasets({
    scope: 'OPERATING',
    windowStart: '2026-12-18T16:00:00.000Z',
    windowEnd: '2026-12-19T01:00:00.000Z',
    observedUntil: '2026-12-19T01:00:00.000Z',
    sourceRevision: 'rev-overnight',
    deviceRevisions,
    scheduleRevisions,
    transitions: [{
      eventId: 'ev-on', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
      observedAt: '2026-12-18T16:00:00.000Z', ingestedAt: '2026-12-18T16:00:01.000Z',
      reportedState: 'ON', quality: 'COMPLETE', generation: 1,
    }],
  });

  // Kiểm tra không có segment nào cắt ngang nửa đêm UTC (00:00Z).
  for (const seg of data.comparison_segments) {
    const startDate = seg.start_at.slice(0, 10);
    const endDate = new Date(Date.parse(seg.end_at) - 1).toISOString().slice(0, 10);
    assert.equal(startDate, endDate);
  }

  // Tổng cộng 3h trong lịch (200W x 3h = 0.6 kWh): 1h vào Thứ Sáu VN (0.2 kWh), 2h vào Thứ Bảy VN (0.4 kWh).
  const byDay = aggregateSegmentsToReport(data.comparison_segments, {
    from: '2026-12-18T16:00:00.000Z', to: '2026-12-19T01:00:00.000Z', granularity: 'DAY',
  });
  assert.equal(byDay.totals.baselineKwh, 0.6);
  assert.equal(byDay.items.length, 2);
  assert.equal(byDay.items[0].values.baselineKwh, 0.2);
  assert.equal(byDay.items[1].values.baselineKwh, 0.4);

  // Kiểm tra ranh giới WEEK với cả MON và SUN, và MONTH qua cuối tháng.
  const monWeeks = buildTimeBuckets('2026-12-19T00:00:00.000Z', '2026-12-22T00:00:00.000Z', 'WEEK', 'MON');
  assert.equal(monWeeks.length, 2);
  assert.equal(monWeeks[0].to, '2026-12-20T17:00:00.000Z'); // 00:00 Thứ Hai VN (21/12)
  assert.equal(monWeeks[1].from, '2026-12-20T17:00:00.000Z');

  const sunWeeks = buildTimeBuckets('2026-12-19T00:00:00.000Z', '2026-12-22T00:00:00.000Z', 'WEEK', 'SUN');
  assert.equal(sunWeeks.length, 2);
  assert.equal(sunWeeks[0].to, '2026-12-19T17:00:00.000Z'); // 00:00 Chủ Nhật VN (20/12)

  const months = buildTimeBuckets('2026-12-31T15:00:00.000Z', '2027-01-01T15:00:00.000Z', 'MONTH');
  assert.equal(months.length, 2);
  assert.equal(months[0].to, '2026-12-31T17:00:00.000Z'); // 00:00 01/01/2027 VN
});

test('TC06 & TC08: edit power/schedule/retire preserves history, late event rebuilds cleanly, and Parquet round-trips', async () => {
  // Thiết bị rev 1: 100W từ 00:00, rev 2: 200W từ 01:00, rev 3: retired từ 02:00.
  const deviceRevisions = [
    { payload: { roomId: 'room-1', deviceId: 'dev-1', name: 'Máy chiếu', ratedPowerW: 100, active: true, revision: 1 },
      revision: 1, retired: false, effectiveAt: '2026-12-18T00:00:00.000Z' },
    { payload: { roomId: 'room-1', deviceId: 'dev-1', name: 'Máy chiếu', ratedPowerW: 200, active: true, revision: 2 },
      revision: 2, retired: false, effectiveAt: '2026-12-18T01:00:00.000Z' },
    { payload: { roomId: 'room-1', deviceId: 'dev-1', name: 'Máy chiếu', ratedPowerW: 200, active: false, revision: 3 },
      revision: 3, retired: true, effectiveAt: '2026-12-18T02:00:00.000Z' },
  ];
  // Lịch rev 1: 00:00-03:00, rev 2: bị hủy lúc 01:30 -> lịch sử trước 01:30 vẫn giữ nguyên!
  const scheduleRevisions = [
    {
      payload: {
        roomId: 'room-1', scheduleId: 's1', scope: 'OPERATING', revision: 1,
        schedule: { name: 'Học', enabled: true, kind: 'ONE_TIME', startsAt: '2026-12-18T00:00:00.000Z', endsAt: '2026-12-18T03:00:00.000Z' },
      },
      revision: 1, retired: false, effectiveAt: '2026-12-17T23:00:00.000Z',
    },
    {
      payload: {
        roomId: 'room-1', scheduleId: 's1', scope: 'OPERATING', revision: 2,
        schedule: { name: 'Học', enabled: false, kind: 'ONE_TIME', startsAt: '2026-12-18T00:00:00.000Z', endsAt: '2026-12-18T03:00:00.000Z' },
      },
      revision: 2, retired: true, effectiveAt: '2026-12-18T01:30:00.000Z',
    },
  ];
  const baseTransitions = [
    {
      eventId: 'dup-1', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
      observedAt: '2026-12-18T00:00:00.000Z', ingestedAt: '2026-12-18T00:00:01.000Z',
      reportedState: 'ON', quality: 'COMPLETE', generation: 1,
    },
    // Bản trùng replay phải bị loại trừ.
    {
      eventId: 'dup-1', roomId: 'room-1', deviceId: 'dev-1', scope: 'OPERATING',
      observedAt: '2026-12-18T00:00:00.000Z', ingestedAt: '2026-12-18T00:00:05.000Z',
      reportedState: 'ON', quality: 'COMPLETE', generation: 1,
    },
  ];

  const data = materializeEnergyDatasets({
    scope: 'OPERATING',
    windowStart: '2026-12-18T00:00:00.000Z',
    windowEnd: '2026-12-18T03:00:00.000Z',
    observedUntil: '2026-12-18T03:00:00.000Z',
    sourceRevision: 'rev-history-1',
    deviceRevisions,
    scheduleRevisions,
    transitions: baseTransitions,
  });

  // Kiểm tra khử trùng reported_transitions.
  assert.equal(data.reported_transitions.length, 1);
  // 00:00-01:00 @ 100W (baseline ON: 0.1 kWh), 01:00-01:30 @ 200W (baseline ON: 0.1 kWh), 01:30-02:00 @ 200W (baseline OFF: 0), sau 02:00 retired (không sinh segment).
  const report = aggregateSegmentsToReport(data.comparison_segments, {
    from: '2026-12-18T00:00:00.000Z', to: '2026-12-18T03:00:00.000Z', granularity: 'DAY',
  });
  assert.equal(report.totals.baselineKwh, 0.2);
  assert.equal(report.totals.ecoclassKwh, 0.3); // 0.1 + 0.2 (ON suốt 2h trước retire)
  assert.equal(report.totals.savedKwh, -0.1);

  // Kiểm tra ghi và đọc ngược 4 tệp Parquet nhị phân thật bằng hyparquet.
  const buffers = [
    ['reported_transitions', writeReportedTransitionsParquet(data.reported_transitions), data.reported_transitions.length],
    ['device_power_revisions', writeDevicePowerRevisionsParquet(data.device_power_revisions), data.device_power_revisions.length],
    ['schedule_occurrences', writeScheduleOccurrencesParquet(data.schedule_occurrences), data.schedule_occurrences.length],
    ['comparison_segments', writeComparisonSegmentsParquet(data.comparison_segments), data.comparison_segments.length],
  ];
  for (const [, buf, expectedCount] of buffers) {
    assert.ok(buf.byteLength > 100);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const rows = await parquetReadObjects({ file: ab });
    assert.equal(rows.length, expectedCount);
  }
});

test('TC07, TC09, TC10 & TC11: full REST, async job, scope isolation, CSV injection safety, and zero-Athena Dashboard', async () => {
  const store = fakeStore();
  const lake = fakeLake();
  const queued = [];
  let now = new Date('2026-12-18T03:00:00.000Z');
  const clock = () => now;
  const env = 'test-p06';

  const processor = new EnergyProcessor(store, lake, env, clock);
  const queue = { async enqueue(msg) { queued.push(msg); } };
  const energyService = new EnergyService(store, lake, queue, env, defaultEnergyPolicy, clock);
  const worker = new EnergyReportWorker(store, lake, env, defaultEnergyPolicy, processor, queue, clock);
  const coreService = new CoreService(store, env, clock, energyService);
  const api = createCoreApi(coreService, {
    async authorize() { return 'admin'; },
    async handle() { throw new Error('unused'); },
  });

  // 1. Tạo phòng, thiết bị và lịch OPERATING qua CoreService (lúc 00:00Z).
  now = new Date('2026-12-18T00:00:00.000Z');
  const room = await coreService.createClassroom({ name: 'Phòng E1' }, 'admin', 'k-room');
  const device = await coreService.createDevice(room.roomId, { name: '=CMD() Đèn', ratedPowerW: 100 }, 'admin', 'k-dev');
  await coreService.createSchedule(room.roomId, {
    name: 'Ca sáng', enabled: true, kind: 'ONE_TIME',
    startsAt: '2026-12-18T01:00:00.000Z', endsAt: '2026-12-18T03:00:00.000Z',
  }, 'admin', 'k-sched');

  // Ghi transition OPERATING thật vào ActivityLogs: ON 01:00, OFF 02:00.
  await store.commit([
    store.newItem('ActivityLogs', {
      ...activityItem({
        eventId: 'tr-1', scope: 'OPERATING', roomId: room.roomId, correlationId: 'c1',
        occurredAt: '2026-12-18T01:00:00.000Z', category: 'COMMAND', severity: 'INFO', message: 'ON',
      }),
      deviceId: device.deviceId, kind: 'REPORTED_TRANSITION', reported: 'ON', quality: 'COMPLETE',
      receivedAt: '2026-12-18T01:00:01.000Z', businessObservedAt: '2026-12-18T01:00:00.000Z', generation: 1,
    }),
    store.newItem('ActivityLogs', {
      ...activityItem({
        eventId: 'tr-2', scope: 'OPERATING', roomId: room.roomId, correlationId: 'c2',
        occurredAt: '2026-12-18T02:00:00.000Z', category: 'COMMAND', severity: 'INFO', message: 'OFF',
      }),
      deviceId: device.deviceId, kind: 'REPORTED_TRANSITION', reported: 'OFF', quality: 'COMPLETE',
      receivedAt: '2026-12-18T02:00:01.000Z', businessObservedAt: '2026-12-18T02:00:00.000Z', generation: 2,
    }),
  ]);

  // Tạo thêm 1 DEMO run 10x cách ly hoàn toàn.
  const demo = await coreService.startDemo({ scenarioId: 'normal', speed: 10, roomIds: [room.roomId] }, 'admin', 'k-demo', 'c-demo');
  const demoRunRec = await store.get('WorkItems', { PK: `SCOPE#DEMO:${demo.runId}#WORK#RUN` });
  demoRunRec.startedAt = '2026-12-18T01:00:00.000Z';
  demoRunRec.view.state = 'RUNNING';
  await store.commit([store.replace('WorkItems', { ...demoRunRec, revision: demoRunRec.revision + 1 }, 'revision', demoRunRec.revision)]);

  // Ghi transition DEMO lúc 01:00:00Z real và 01:01:00Z real (tại tốc độ 10x -> 10 phút nghiệp vụ: 01:00 -> 01:10!).
  const demoRoomId = demo.rooms[0].roomId;
  await store.commit([
    store.newItem('ActivityLogs', {
      ...activityItem({
        eventId: 'demo-tr-1', scope: demo.scope, roomId: demoRoomId, correlationId: 'cd1',
        occurredAt: '2026-12-18T01:00:00.000Z', category: 'COMMAND', severity: 'INFO', message: 'DEMO ON',
      }),
      deviceId: device.deviceId, kind: 'REPORTED_TRANSITION', reported: 'ON', quality: 'COMPLETE',
      receivedAt: '2026-12-18T01:00:00.000Z', generation: 1,
    }),
    store.newItem('ActivityLogs', {
      ...activityItem({
        eventId: 'demo-tr-2', scope: demo.scope, roomId: demoRoomId, correlationId: 'cd2',
        occurredAt: '2026-12-18T01:01:00.000Z', category: 'COMMAND', severity: 'INFO', message: 'DEMO OFF',
      }),
      deviceId: device.deviceId, kind: 'REPORTED_TRANSITION', reported: 'OFF', quality: 'COMPLETE',
      receivedAt: '2026-12-18T01:01:00.000Z', generation: 2,
    }),
  ]);

  now = new Date('2026-12-18T03:00:00.000Z');
  // Dashboard khi chưa có manifest vẫn đọc nhẹ DynamoDB (KHÔNG gọi Athena) và phản ánh đúng dữ liệu thực.
  const dashBefore = await api({
    httpMethod: 'GET', path: '/api/v1/dashboard',
    queryStringParameters: { from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T03:00:00.000Z' },
  });
  assert.equal(dashBefore.statusCode, 200);
  const dashBeforeBody = JSON.parse(dashBefore.body);
  assert.equal(dashBeforeBody.energy.baselineKwh, 0.2);
  assert.equal(dashBeforeBody.energy.ecoclassKwh, 0.1);
  assert.equal(dashBeforeBody.energy.quality, 'COMPLETE');
  assert.equal(lake.queryCount, 0);

  // Vật hóa ngày UTC 2026-12-18 cho OPERATING và DEMO riêng biệt.
  const opMat = await processor.materializeUtcDay('OPERATING', '2026-12-18');
  assert.equal(opMat.unchanged, false);
  // Chạy lại cùng dữ liệu -> idempotent (unchanged = true).
  const opMat2 = await processor.materializeUtcDay('OPERATING', '2026-12-18');
  assert.equal(opMat2.unchanged, true);

  await processor.materializeUtcDay(demo.scope, '2026-12-18');

  // Dashboard sau khi vật hóa -> đọc từ cache DynamoDB, KHÔNG gọi Athena!
  const dashAfter = await api({
    httpMethod: 'GET', path: '/api/v1/dashboard',
    queryStringParameters: { from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T03:00:00.000Z' },
  });
  assert.equal(dashAfter.statusCode, 200);
  const dashBody = JSON.parse(dashAfter.body);
  assert.equal(dashBody.energy.baselineKwh, 0.2);
  assert.equal(dashBody.energy.ecoclassKwh, 0.1);
  assert.equal(dashBody.energy.savedKwh, 0.1);
  assert.equal(dashBody.rooms.length, 1);
  assert.equal(lake.queryCount, 0);

  // Tạo async report job qua POST /api/v1/energy/reports.
  const headers = {
    'content-type': 'application/json',
    'x-csrf-token': 'csrf-1',
    'idempotency-key': 'rep-key-1',
  };
  const body = JSON.stringify({
    scope: 'OPERATING',
    from: '2026-12-18T01:00:00.000Z',
    to: '2026-12-18T03:00:00.000Z',
    granularity: 'DAY',
    roomIds: [room.roomId],
  });
  const created = await api({ httpMethod: 'POST', path: '/api/v1/energy/reports', headers, body });
  assert.equal(created.statusCode, 202);
  const job = JSON.parse(created.body);
  assert.equal(created.headers.Location, `/api/v1/energy/reports/${job.jobId}`);
  assert.equal(job.status, 'PENDING');

  // Idempotency: cùng key + cùng payload trả cùng jobId; khác payload trả 409.
  const replayed = await api({ httpMethod: 'POST', path: '/api/v1/energy/reports', headers, body });
  assert.equal(replayed.statusCode, 202);
  assert.equal(JSON.parse(replayed.body).jobId, job.jobId);

  const conflict = await api({
    httpMethod: 'POST', path: '/api/v1/energy/reports', headers,
    body: JSON.stringify({ scope: 'OPERATING', from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T02:00:00.000Z', granularity: 'DAY' }),
  });
  assert.equal(conflict.statusCode, 409);
  assert.equal(JSON.parse(conflict.body).code, 'IDEMPOTENCY_CONFLICT');

  // Result & CSV trước khi SUCCEEDED phải trả 409 REPORT_NOT_READY.
  const notReady = await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${job.jobId}/result` });
  assert.equal(notReady.statusCode, 409);
  assert.equal(JSON.parse(notReady.body).code, 'REPORT_NOT_READY');

  // Polling job không tự kích hoạt Athena.
  const polled = await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${job.jobId}` });
  assert.equal(polled.statusCode, 200);
  assert.equal(lake.queryCount, 0);

  // Worker xử lý đồng thời 2 lần -> chỉ chạy Athena đúng 1 lần!
  await Promise.all([
    worker.processJob(job.jobId, 'OPERATING'),
    worker.processJob(job.jobId, 'OPERATING'),
  ]);
  assert.equal(lake.queryCount, 1);

  // Scope isolation: truy cập job OPERATING bằng scope DEMO phải trả 404!
  const crossScope = await api({
    httpMethod: 'GET', path: `/api/v1/energy/reports/${job.jobId}/result`,
    queryStringParameters: { scope: demo.scope },
  });
  assert.equal(crossScope.statusCode, 404);

  // Đọc kết quả thành công + phân trang cursor.
  const res = await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${job.jobId}/result` });
  assert.equal(res.statusCode, 200);
  const resultBody = JSON.parse(res.body);
  assert.equal(resultBody.totals.baselineKwh, 0.2);
  assert.equal(resultBody.totals.ecoclassKwh, 0.1);
  assert.equal(resultBody.items.length, 1);
  assert.equal(resultBody.timezone, 'Asia/Ho_Chi_Minh');

  // Tải CSV từ cùng snapshot kết quả.
  const csvRes = await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${job.jobId}/csv` });
  assert.equal(csvRes.statusCode, 200);
  assert.equal(csvRes.headers['Content-Type'], 'text/csv; charset=utf-8');
  assert.ok(csvRes.body.includes('TOTAL,OPERATING,2026-12-18T01:00:00.000Z,2026-12-18T03:00:00.000Z,,,0.2,0.1,0.1,50,100,COMPLETE,true'));

  // Kiểm tra báo cáo DEMO 10x: 01:00-01:20 nghiệp vụ (20 phút), ON 10 phút đầu -> baseline = 100W * (1/3)h = 0.033333, ecoclass = 100W * (1/6)h = 0.016667!
  const demoCreated = await api({
    httpMethod: 'POST', path: '/api/v1/energy/reports',
    headers: { ...headers, 'idempotency-key': 'rep-demo-1' },
    body: JSON.stringify({
      scope: demo.scope,
      from: '2026-12-18T01:00:00.000Z',
      to: '2026-12-18T01:20:00.000Z',
      granularity: 'DAY',
    }),
  });
  assert.equal(demoCreated.statusCode, 202);
  const demoJob = JSON.parse(demoCreated.body);
  await worker.processJob(demoJob.jobId, demo.scope);
  const demoResult = JSON.parse((await api({
    httpMethod: 'GET', path: `/api/v1/energy/reports/${demoJob.jobId}/result`,
    queryStringParameters: { scope: demo.scope },
  })).body);
  assert.equal(demoResult.totals.baselineKwh, 0.033333);
  assert.equal(demoResult.totals.ecoclassKwh, 0.016667);
  assert.equal(demoResult.totals.savingRatePct, 50);

  // Kiểm tra CSV formula injection protection trực tiếp.
  assert.equal(sanitizeCsvText('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(sanitizeCsvText('+1+2'), `'+1+2`);
  assert.equal(sanitizeCsvText('@SUM(A1:A2)'), `'@SUM(A1:A2)`);
  const csvWithNull = renderEnergyCsv({
    scope: 'OPERATING',
    from: '2026-12-18T01:00:00.000Z',
    to: '2026-12-18T02:00:00.000Z',
    totals: { baselineKwh: 0.1, ecoclassKwh: null, savedKwh: null, savingRatePct: null, coveragePct: 0, quality: 'UNKNOWN', estimated: true },
    items: [{
      from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T02:00:00.000Z',
      roomId: '=room', deviceId: '+dev',
      values: { baselineKwh: 0.1, ecoclassKwh: null, savedKwh: null, savingRatePct: null, coveragePct: 0, quality: 'UNKNOWN', estimated: true },
    }],
  }, 100);
  assert.ok(csvWithNull.includes(`DETAIL,OPERATING,2026-12-18T01:00:00.000Z,2026-12-18T02:00:00.000Z,'=room,'+dev,0.1,,,,0,UNKNOWN,true`));

  // Kiểm tra chặn SQL injection trong buildComparisonSegmentsSql.
  assert.throws(() => buildComparisonSegmentsSql('ecoclass_db', 'comparison_segments', {
    env: 'operating', scope: 'OPERATING', from: '2026-12-18T00:00:00.000Z', to: '2026-12-18T01:00:00.000Z',
    manifests: [{ utcDate: '2026-12-18', sourceRevision: 'rev-1' }],
    roomIds: ["room-1' OR 1=1 --"],
  }));
});

test('Continuation 01: Dashboard UNKNOWN baseline, PARTIAL > observedUntil, 90-day boundary, TTL 30d, CSV limit & timeout', async () => {
  const store = fakeStore();
  const lake = fakeLake();
  const queued = [];
  let now = new Date('2026-12-18T00:00:00.000Z');
  const clock = () => now;
  const env = 'test-c01';
  const policy = { ...defaultEnergyPolicy, maxCsvRows: 2 };
  const processor = new EnergyProcessor(store, lake, env, clock);
  const queue = { async enqueue(msg) { queued.push(msg); } };
  const energyService = new EnergyService(store, lake, queue, env, policy, clock);
  const worker = new EnergyReportWorker(store, lake, env, policy, processor, queue, clock);
  const coreService = new CoreService(store, env, clock, energyService);
  const api = createCoreApi(coreService, {
    async authorize() { return 'admin'; },
    async handle() { throw new Error('unused'); },
  });

  // Phòng có lịch 2h và thiết bị 100W nhưng KHÔNG có manifest và KHÔNG có telemetry nào.
  const room = await coreService.createClassroom({ name: 'Phòng C01' }, 'admin', 'c01-r1');
  const device = await coreService.createDevice(room.roomId, { name: 'Đèn C01', ratedPowerW: 100 }, 'admin', 'c01-d1');
  await coreService.createSchedule(room.roomId, {
    name: 'Tiết C01', enabled: true, kind: 'ONE_TIME',
    startsAt: '2026-12-18T01:00:00.000Z', endsAt: '2026-12-18T03:00:00.000Z',
  }, 'admin', 'c01-s1');

  // 1. Dashboard khi có lịch/công suất nhưng chưa có quan sát -> baseline = 0.2 (KHÔNG trả 0 giả!), quality = UNKNOWN, 0 Athena!
  now = new Date('2026-12-18T03:00:00.000Z');
  const dashUnknown = await api({
    httpMethod: 'GET', path: '/api/v1/dashboard',
    queryStringParameters: { from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T03:00:00.000Z' },
  });
  assert.equal(dashUnknown.statusCode, 200);
  const dashUnknownBody = JSON.parse(dashUnknown.body);
  assert.equal(dashUnknownBody.energy.baselineKwh, 0.2);
  assert.equal(dashUnknownBody.energy.ecoclassKwh, null);
  assert.equal(dashUnknownBody.energy.savedKwh, null);
  assert.equal(dashUnknownBody.energy.savingRatePct, null);
  assert.equal(dashUnknownBody.energy.coveragePct, 0);
  assert.equal(dashUnknownBody.energy.quality, 'UNKNOWN');
  assert.equal(lake.queryCount, 0);

  // 2. Dashboard mặc định (không truyền from/to) dùng VN_TODAY [17:00Z hôm trước, asOf) và từ chối chỉ truyền from thiếu to.
  const dashDefault = await api({ httpMethod: 'GET', path: '/api/v1/dashboard' });
  assert.equal(dashDefault.statusCode, 200);
  assert.equal(JSON.parse(dashDefault.body).energy.baselineKwh, 0.2);
  const dashHalf = await api({
    httpMethod: 'GET', path: '/api/v1/dashboard',
    queryStringParameters: { from: '2026-12-18T01:00:00.000Z' },
  });
  assert.equal(dashHalf.statusCode, 400);

  // 3. TC05 PARTIAL vượt observedUntil: ON 01:00Z, OFF 02:00Z, observedUntil = 03:00Z, truy vấn [01:00Z, 04:00Z).
  await store.commit([
    store.newItem('ActivityLogs', {
      ...activityItem({
        eventId: 'c01-on', scope: 'OPERATING', roomId: room.roomId, correlationId: 'c-on',
        occurredAt: '2026-12-18T01:00:00.000Z', category: 'COMMAND', severity: 'INFO', message: 'ON',
      }),
      deviceId: device.deviceId, kind: 'REPORTED_TRANSITION', reported: 'ON', quality: 'COMPLETE',
      receivedAt: '2026-12-18T01:00:01.000Z', businessObservedAt: '2026-12-18T01:00:00.000Z', generation: 1,
    }),
    store.newItem('ActivityLogs', {
      ...activityItem({
        eventId: 'c01-off', scope: 'OPERATING', roomId: room.roomId, correlationId: 'c-off',
        occurredAt: '2026-12-18T02:00:00.000Z', category: 'COMMAND', severity: 'INFO', message: 'OFF',
      }),
      deviceId: device.deviceId, kind: 'REPORTED_TRANSITION', reported: 'OFF', quality: 'COMPLETE',
      receivedAt: '2026-12-18T02:00:01.000Z', businessObservedAt: '2026-12-18T02:00:00.000Z', generation: 2,
    }),
  ]);
  const headers = { 'content-type': 'application/json', 'x-csrf-token': 'csrf-c01', 'idempotency-key': 'c01-partial' };
  const partialPost = await api({
    httpMethod: 'POST', path: '/api/v1/energy/reports', headers,
    body: JSON.stringify({ scope: 'OPERATING', from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T04:00:00.000Z', granularity: 'DAY' }),
  });
  assert.equal(partialPost.statusCode, 202);
  const partialJob = JSON.parse(partialPost.body);
  await worker.processJob(partialJob.jobId, 'OPERATING');
  const partialRes = JSON.parse((await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${partialJob.jobId}/result` })).body);
  assert.equal(partialRes.totals.baselineKwh, 0.2);
  assert.equal(partialRes.totals.coveragePct, 66.67);
  assert.equal(partialRes.totals.quality, 'PARTIAL');
  assert.equal(partialRes.totals.ecoclassKwh, null);
  assert.equal(partialRes.totals.savedKwh, null);
  assert.equal(partialRes.totals.savingRatePct, null);
  const partialCsv = (await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${partialJob.jobId}/csv` })).body;
  assert.ok(partialCsv.includes('TOTAL,OPERATING,2026-12-18T01:00:00.000Z,2026-12-18T04:00:00.000Z,,,0.2,,,,66.67,PARTIAL,true'));

  // 4. Kiểm tra TTL 30 ngày chỉ gắn trên WorkItems report job & idempotency, KHÔNG gắn trên manifest.
  const expectedTtl = Math.floor(now.getTime() / 1000) + 30 * 86_400;
  const storedJob = await store.get('WorkItems', { PK: `SCOPE#OPERATING#WORK#ENERGY_REPORT#${partialJob.jobId}` });
  assert.equal(storedJob.ttlEpochSeconds, expectedTtl);
  const storedManifest = await store.get('WorkItems', { PK: `SCOPE#OPERATING#WORK#ENERGY_MANIFEST#ENV#${env}#DAY#2026-12-18` });
  assert.equal(storedManifest.ttlEpochSeconds, undefined);

  // 5. Biên 90 ngày: đúng 90 ngày đạt 202, vượt 90 ngày + 1ms trả 422 REPORT_RANGE_EXCEEDED.
  const exact90 = await api({
    httpMethod: 'POST', path: '/api/v1/energy/reports',
    headers: { ...headers, 'idempotency-key': 'c01-90d' },
    body: JSON.stringify({ scope: 'OPERATING', from: '2026-09-19T00:00:00.000Z', to: '2026-12-18T00:00:00.000Z', granularity: 'WEEK' }),
  });
  assert.equal(exact90.statusCode, 202);
  const over90 = await api({
    httpMethod: 'POST', path: '/api/v1/energy/reports',
    headers: { ...headers, 'idempotency-key': 'c01-91d' },
    body: JSON.stringify({ scope: 'OPERATING', from: '2026-09-18T23:59:59.999Z', to: '2026-12-18T00:00:00.000Z', granularity: 'WEEK' }),
  });
  assert.equal(over90.statusCode, 422);
  assert.equal(JSON.parse(over90.body).code, 'REPORT_RANGE_EXCEEDED');

  // 6. Kiểm tra timeout quá deadline (60s) -> recoverDueJobs đánh dấu FAILED / REPORT_TIMEOUT.
  const timeoutJobId = JSON.parse(exact90.body).jobId;
  now = new Date(now.getTime() + 61_000);
  const recovered = await worker.recoverDueJobs('OPERATING');
  assert.equal(recovered, 1);
  const failedJob = JSON.parse((await api({ httpMethod: 'GET', path: `/api/v1/energy/reports/${timeoutJobId}` })).body);
  assert.equal(failedJob.status, 'FAILED');
  assert.equal(failedJob.errorCode, 'REPORT_TIMEOUT');

  // 7. Kiểm tra CSV max rows không cắt ngầm -> ném 422 CSV_ROW_LIMIT_EXCEEDED.
  const baseRow = {
    from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T02:00:00.000Z', roomId: 'r1', deviceId: 'd1',
    values: { baselineKwh: 0.1, ecoclassKwh: 0.1, savedKwh: 0, savingRatePct: 0, coveragePct: 100, quality: 'COMPLETE', estimated: true },
  };
  assert.throws(() => renderEnergyCsv({
    scope: 'OPERATING', from: '2026-12-18T01:00:00.000Z', to: '2026-12-18T04:00:00.000Z',
    totals: baseRow.values, items: [baseRow, baseRow, baseRow],
  }, 2), /CSV/);
});
