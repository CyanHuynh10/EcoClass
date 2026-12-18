import type { components } from '../../shared/src/types/openapi.js';
import { CoreError } from './core-store.js';

type Schemas = components['schemas'];
type EnergyRow = Schemas['EnergyRow'];
type EnergySummary = Schemas['EnergySummary'];

export interface EnergyCsvDocument {
  scope: string;
  from: string;
  to: string;
  totals: EnergySummary;
  items: readonly EnergyRow[];
}

const formulaLeadingPattern = /^[\s]*[=+\-@\t\r]/;

// Chống CSV formula injection cho các cột chuỗi do người dùng hoặc hệ thống cung cấp.
export function sanitizeCsvText(value: string): string {
  const safe = formulaLeadingPattern.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatNumberCell(value: number | null): string {
  return value === null ? '' : String(value);
}

function formatRow(
  rowType: 'TOTAL' | 'DETAIL',
  scope: string,
  from: string,
  to: string,
  roomId: string | null,
  deviceId: string | null,
  values: EnergySummary,
): string {
  return [
    rowType,
    sanitizeCsvText(scope),
    sanitizeCsvText(from),
    sanitizeCsvText(to),
    roomId === null ? '' : sanitizeCsvText(roomId),
    deviceId === null ? '' : sanitizeCsvText(deviceId),
    formatNumberCell(values.baselineKwh),
    formatNumberCell(values.ecoclassKwh),
    formatNumberCell(values.savedKwh),
    formatNumberCell(values.savingRatePct),
    formatNumberCell(values.coveragePct),
    sanitizeCsvText(values.quality),
    values.estimated ? 'true' : 'false',
  ].join(',');
}

export const energyCsvHeader =
  'row_type,scope,from_utc,to_utc,room_id,device_id,baseline_kwh,ecoclass_kwh,saved_kwh,saving_rate_pct,coverage_pct,quality,estimated';

// Xuất CSV UTF-8 từ đúng bộ kết quả đã đóng băng của report job; các ô thiếu để trống kèm cột quality.
export function renderEnergyCsv(doc: EnergyCsvDocument, maxRows: number): string {
  if (doc.items.length > maxRows) {
    throw new CoreError(422, 'CSV_ROW_LIMIT_EXCEEDED', 'Số dòng CSV vượt quá hạn mức cấu hình.');
  }
  const lines = [
    energyCsvHeader,
    formatRow('TOTAL', doc.scope, doc.from, doc.to, null, null, doc.totals),
    ...doc.items.map((row) =>
      formatRow('DETAIL', doc.scope, row.from, row.to, row.roomId, row.deviceId, row.values)),
  ];
  return `${lines.join('\r\n')}\r\n`;
}
