import { parquetWriteBuffer, type ColumnSource } from 'hyparquet-writer';
import type {
  ComparisonSegmentRow,
  DevicePowerRevisionRow,
  ReportedTransitionRow,
  ScheduleOccurrenceRow,
} from './energy-engine.js';

export type EnergyDatasetName =
  | 'reported_transitions'
  | 'device_power_revisions'
  | 'schedule_occurrences'
  | 'comparison_segments';

function toUint8Array(buffer: ArrayBuffer): Uint8Array {
  return new Uint8Array(buffer);
}

// Chuyển đổi 4 tập dữ liệu năng lượng sang định dạng Parquet chuẩn Glue/Athena.
export function writeReportedTransitionsParquet(rows: readonly ReportedTransitionRow[]): Uint8Array {
  const columnData: ColumnSource[] = [
    { name: 'event_id', type: 'STRING', nullable: false, data: rows.map((r) => r.event_id) },
    { name: 'room_id', type: 'STRING', nullable: false, data: rows.map((r) => r.room_id) },
    { name: 'device_id', type: 'STRING', nullable: false, data: rows.map((r) => r.device_id) },
    { name: 'observed_at', type: 'STRING', nullable: false, data: rows.map((r) => r.observed_at) },
    { name: 'ingested_at', type: 'STRING', nullable: false, data: rows.map((r) => r.ingested_at) },
    { name: 'reported_state', type: 'STRING', nullable: false, data: rows.map((r) => r.reported_state) },
    { name: 'quality', type: 'STRING', nullable: false, data: rows.map((r) => r.quality) },
    { name: 'generation', type: 'INT64', nullable: false, data: BigInt64Array.from(rows.map((r) => BigInt(r.generation))) },
    { name: 'source_revision', type: 'STRING', nullable: false, data: rows.map((r) => r.source_revision) },
  ];
  return toUint8Array(parquetWriteBuffer({ columnData, codec: 'SNAPPY' }));
}

export function writeDevicePowerRevisionsParquet(rows: readonly DevicePowerRevisionRow[]): Uint8Array {
  const columnData: ColumnSource[] = [
    { name: 'room_id', type: 'STRING', nullable: false, data: rows.map((r) => r.room_id) },
    { name: 'device_id', type: 'STRING', nullable: false, data: rows.map((r) => r.device_id) },
    { name: 'power_revision', type: 'INT32', nullable: false, data: Int32Array.from(rows.map((r) => r.power_revision)) },
    { name: 'effective_from', type: 'STRING', nullable: false, data: rows.map((r) => r.effective_from) },
    { name: 'effective_to', type: 'STRING', nullable: true, data: rows.map((r) => r.effective_to) },
    { name: 'rated_power_w', type: 'DOUBLE', nullable: false, data: Float64Array.from(rows.map((r) => r.rated_power_w)) },
    { name: 'source_revision', type: 'STRING', nullable: false, data: rows.map((r) => r.source_revision) },
  ];
  return toUint8Array(parquetWriteBuffer({ columnData, codec: 'SNAPPY' }));
}

export function writeScheduleOccurrencesParquet(rows: readonly ScheduleOccurrenceRow[]): Uint8Array {
  const columnData: ColumnSource[] = [
    { name: 'occurrence_id', type: 'STRING', nullable: false, data: rows.map((r) => r.occurrence_id) },
    { name: 'room_id', type: 'STRING', nullable: false, data: rows.map((r) => r.room_id) },
    { name: 'schedule_revision', type: 'INT32', nullable: false, data: Int32Array.from(rows.map((r) => r.schedule_revision)) },
    { name: 'starts_at', type: 'STRING', nullable: false, data: rows.map((r) => r.starts_at) },
    { name: 'ends_at', type: 'STRING', nullable: false, data: rows.map((r) => r.ends_at) },
    { name: 'baseline_device_set_version', type: 'STRING', nullable: false, data: rows.map((r) => r.baseline_device_set_version) },
    { name: 'source_revision', type: 'STRING', nullable: false, data: rows.map((r) => r.source_revision) },
  ];
  return toUint8Array(parquetWriteBuffer({ columnData, codec: 'SNAPPY' }));
}

export function writeComparisonSegmentsParquet(rows: readonly ComparisonSegmentRow[]): Uint8Array {
  const columnData: ColumnSource[] = [
    { name: 'segment_id', type: 'STRING', nullable: false, data: rows.map((r) => r.segment_id) },
    { name: 'room_id', type: 'STRING', nullable: false, data: rows.map((r) => r.room_id) },
    { name: 'device_id', type: 'STRING', nullable: false, data: rows.map((r) => r.device_id) },
    { name: 'start_at', type: 'STRING', nullable: false, data: rows.map((r) => r.start_at) },
    { name: 'end_at', type: 'STRING', nullable: false, data: rows.map((r) => r.end_at) },
    { name: 'rated_power_w', type: 'DOUBLE', nullable: false, data: Float64Array.from(rows.map((r) => r.rated_power_w)) },
    { name: 'baseline_on', type: 'BOOLEAN', nullable: false, data: rows.map((r) => r.baseline_on) },
    { name: 'reported_state', type: 'STRING', nullable: false, data: rows.map((r) => r.reported_state) },
    { name: 'quality', type: 'STRING', nullable: false, data: rows.map((r) => r.quality) },
    { name: 'source_revision', type: 'STRING', nullable: false, data: rows.map((r) => r.source_revision) },
  ];
  return toUint8Array(parquetWriteBuffer({ columnData, codec: 'SNAPPY' }));
}
