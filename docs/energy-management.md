# Quản lý và Thống kê Năng lượng (Phase 06)

Tài liệu kỹ thuật cho đường ống xử lý năng lượng EcoClass: thu thập lịch sử trạng thái xác nhận, vật hóa Parquet lên S3, danh mục AWS Glue, truy vấn Amazon Athena, tác vụ báo cáo bất đồng bộ, REST/CSV/Dashboard API, kiểm thử cục bộ và nghiệm thu AWS cách ly.

## 1. Luồng dữ liệu nguồn và đường ống xử lý

```text
DynamoDB (Classrooms/Devices/Schedules #REV#, ActivityLogs REPORTED_TRANSITION, WorkItems DemoRun)
   │
   ▼  EnergyProcessor (backend/src/energy-processor.ts + energy-engine.ts)
S3 Private Bucket (AES256): energy/<dataset>/env=<env>/scope=<encodedScope>/utc_date=YYYY-MM-DD/<sourceRevision>.parquet
   │
   ├──► AWS Glue Data Catalog (4 EXTERNAL_TABLE Parquet + partition env, scope, utc_date)
   ├──► DynamoDB WorkItems (ENERGY_MANIFEST: activeSourceRevision + segmentsCache gọn cho Dashboard)
   │
   ▼  EnergyReportWorker (SQS -> Lambda -> Athena Engine v3 WorkGroup)
S3 Frozen Artifacts: energy-reports/env=<env>/scope=<encodedScope>/jobs/<jobId>/{result.json, report.csv}
   │
   ▼  Core Backend REST API (/api/v1/dashboard, /api/v1/energy/reports/*)
```

### Quy tắc thu thập lịch sử
- **Confirmed state**: Chỉ sử dụng bản ghi `REPORTED_TRANSITION` trong `ActivityLogs` (sinh ra nguyên tử cùng giao dịch ACK đã đối chiếu Shadow trong `CommandWorker`, mang `quality: COMPLETE`, `generation`, `receivedAt` và `businessObservedAt`).
- **Không suy diễn**: Không tính từ `desired`, không tính từ ACK chưa đối chiếu, không backfill khoảng thời gian chưa quan sát thành `OFF`.
- **Lỗi/hết hạn/retire**: Khi lệnh `TIMED_OUT`/`ERROR` hoặc thiết bị `retire`, hệ thống ghi dấu `REPORTED_TRANSITION` với `reported: UNKNOWN`, `quality: UNKNOWN`; đồng thời `Devices` `#REV#N` đóng `effective_to` tại mốc retire để giữ nguyên lịch sử trước đó và loại trừ sau mốc retire.
- **Tách đồng hồ Demo và Operating**: `OPERATING` dùng thời gian UTC thực; `DEMO:<runId>` tách riêng `businessObservedAt` theo đồng hồ nghiệp vụ (`startedAt + elapsed * speed` với `speed` 1 hoặc 10) khỏi `ingested_at` thực tế.

## 2. Schema S3 Parquet và AWS Glue Data Catalog

Bucket private nền `<foundation-bucket>` (lấy từ output của stack `ecoclass-foundation-storage`, bật `AES256` và Block Public Access toàn bộ).

- Tiền tố S3: `energy/<dataset>/env=<env>/scope=<encodedScope>/utc_date=YYYY-MM-DD/<sourceRevision>.parquet`
- Mã hóa `scope` nhất quán giữa S3 key và Glue partition:
  - `OPERATING` → `OPERATING`
  - `DEMO:<runId>` → `DEMO__<runId>`
- Ba khóa phân vùng chung cho cả 4 bảng Glue: `env` (`string`), `scope` (`string`), `utc_date` (`string`).

| Bảng Glue / Dataset | Cột dữ liệu (Parquet SNAPPY) |
|---|---|
| `reported_transitions` | `event_id` (string), `room_id` (string), `device_id` (string), `observed_at` (string), `ingested_at` (string), `reported_state` (string), `quality` (string), `generation` (bigint), `source_revision` (string) |
| `device_power_revisions` | `room_id` (string), `device_id` (string), `power_revision` (int), `effective_from` (string), `effective_to` (string, nullable), `rated_power_w` (double), `source_revision` (string) |
| `schedule_occurrences` | `occurrence_id` (string), `room_id` (string), `schedule_revision` (int), `starts_at` (string), `ends_at` (string), `baseline_device_set_version` (string), `source_revision` (string) |
| `comparison_segments` | `segment_id` (string), `room_id` (string), `device_id` (string), `start_at` (string), `end_at` (string), `rated_power_w` (double), `baseline_on` (boolean), `reported_state` (string), `quality` (string), `source_revision` (string) |

### Chống lẫn phiên bản và sự kiện đến muộn
- Mỗi ngày UTC được quản lý bởi một mục `ENERGY_MANIFEST` trong `WorkItems` lưu `activeSourceRevision` và `contentHash`.
- Khi sự kiện đến muộn hoặc rebuild lại một ngày UTC, Energy Processor sinh `sourceRevision` mới, ghi tệp Parquet mới và cập nhật nguyên tử `activeSourceRevision` bằng điều kiện `revision`.
- Mọi truy vấn Athena luôn lọc theo cặp `(utc_date, source_revision)` của manifest hiện hành để không bao giờ đọc lẫn phiên bản hoặc đếm trùng.

## 3. Thuật toán tính toán, cửa sổ thời gian và chất lượng dữ liệu

- **Cắt segment**: Cắt tại ranh giới `[windowStart, windowEnd)`, nửa đêm UTC (`00:00:00Z`), nửa đêm `Asia/Ho_Chi_Minh` (`17:00:00Z`), mốc thay đổi công suất/retire, mốc lịch học (`ONE_TIME` và `WEEKLY` kể cả tiết qua đêm `endDayOffset=1`), mốc chuyển trạng thái xác nhận và mốc `observedUntil`.
- **Công thức điện năng**:
  - `kWh = rated_power_w × duration_hours / 1000`
  - `Baseline`: tính trên các segment có `baseline_on = true` với cùng tập thiết bị và công suất snapshot.
  - `EcoClass`: tính trên các segment có `quality = COMPLETE` và `reported_state = ON` (kể cả phần ngoài lịch học).
  - `savedKwh = baselineKwh − ecoclassKwh` (giữ giá trị âm khi tiêu thụ vượt Baseline).
  - `savingRatePct = (savedKwh / baselineKwh) × 100` khi `baselineKwh > 0` và `quality = COMPLETE`; ngược lại là `null`.
- **Coverage và Quality**:
  - `coveragePct = observedDurationMs / totalDurationMs × 100` (làm tròn 2 chữ số thập phân).
  - `COMPLETE`: 100% thời lượng thiết bị hoạt động có quan sát xác nhận (`ON`/`OFF`).
  - `PARTIAL`: có quan sát một phần (`0 < coveragePct < 100`); `ecoclassKwh`, `savedKwh`, `savingRatePct` trả `null` để không quy đổi khoảng `UNKNOWN` thành 0 kWh.
  - `UNKNOWN`: chưa có dữ liệu quan sát (`coveragePct = 0`); các chỉ số tiêu thụ/tiết kiệm trả `null`.
  - Mọi `EnergySummary` đều gắn `estimated: true`.

## 4. Truy vấn Amazon Athena

- Template IaC: [infrastructure/energy-analytics.yaml](../infrastructure/energy-analytics.yaml) (Glue Database, 4 Glue Tables, Athena WorkGroup Engine v3 `EnforceWorkGroupConfiguration: true`, `SSE_S3`, `BytesScannedCutoffPerQuery`, SQS Queue SSE, Lambda Worker và LogGroup).
- SQL không sử dụng `SELECT *`, luôn cắt phân vùng theo `env`, `scope`, `utc_date IN (...)`, lọc theo `(utc_date, source_revision)` và lọc giao cửa sổ `start_at < to AND end_at > from`.
- Mọi định danh bảng, scope, ngày UTC, `roomIds`, `deviceIds` được xác thực bằng allowlist regex nghiêm ngặt trước khi sinh SQL.
- Polling `GetQueryExecution` giới hạn theo số lượt và deadline hữu hạn; khi quá hạn gọi `StopQueryExecution` và đánh dấu job `FAILED` (`REPORT_TIMEOUT`).

## 5. Vòng đời Report Job, REST API, CSV và Dashboard

| Operation | Route | Hành vi |
|---|---|---|
| `createEnergyReport` | `POST /api/v1/energy/reports` | Yêu cầu session, Origin, `X-CSRF-Token`, `Idempotency-Key`; kiểm tra `from < to`, scope và tối đa 90 ngày (`422 REPORT_RANGE_EXCEEDED`); ghi `WorkItems` kèm `ttlEpochSeconds` 30 ngày + đẩy SQS; trả `202` + `Location`. |
| `getEnergyReportJob` | `GET /api/v1/energy/reports/{jobId}` | Chỉ đọc trạng thái `PENDING`/`RUNNING`/`SUCCEEDED`/`FAILED` theo đúng `scope`; không kích hoạt lại Athena khi polling. |
| `getEnergyResult` | `GET /api/v1/energy/reports/{jobId}/result` | Trả `409 REPORT_NOT_READY` nếu job chưa `SUCCEEDED`; trả `totals`, `items` phân trang bằng `cursor` gắn `(jobId, scope, resultVersion)` từ bản chụp kết quả cố định. |
| `downloadEnergyCsv` | `GET /api/v1/energy/reports/{jobId}/csv` | Trả `409 REPORT_NOT_READY` nếu chưa xong; xuất `text/csv; charset=utf-8` từ đúng bộ kết quả cố định (dòng `TOTAL` + các dòng `DETAIL`), đơn vị trong tiêu đề, ô thiếu để trống kèm cột `quality`, chống CSV formula injection (`=`, `+`, `-`, `@`, tab, CR), tối đa 10.000 dòng (`422 CSV_ROW_LIMIT_EXCEEDED`, không cắt ngầm). |
| `getDashboard` | `GET /api/v1/dashboard` | Trả `RoomStatus[]` và `EnergySummary` đọc từ cache `ENERGY_MANIFEST` trong DynamoDB; nếu ngày UTC chưa có manifest sẽ đọc nhẹ cấu hình lịch/công suất snapshot (và `REPORTED_TRANSITION` trong tối đa 2 ngày UTC) từ DynamoDB — **không** quét Athena trên chu kỳ polling 5 giây. Luôn tính đúng `baselineKwh` theo lịch/công suất snapshot kể cả khi chưa có telemetry (`quality: UNKNOWN`, `ecoclassKwh: null`), không gán baseline `0` giả. |

## 6. Chính sách vận hành đã duyệt và cơ chế cập nhật dữ liệu

Các giá trị được tập trung hóa trong [energy-policy.ts](../backend/src/energy-policy.ts) theo `docs/info.md` Version 1.5 mục 16:

| Chính sách | Giá trị đã duyệt |
|---|---|
| Quy tắc tuần (`WEEK`) | Thứ Hai 00:00 → Thứ Hai kế tiếp 00:00 (`Asia/Ho_Chi_Minh`), cắt biên theo `[from, to)` |
| `DAY` / `MONTH` | Theo lịch địa phương `Asia/Ho_Chi_Minh`, lưu và xuất timestamp UTC |
| Max report range | 90 ngày (`422 REPORT_RANGE_EXCEEDED` nếu vượt) |
| Mặc định Dashboard khi thiếu `from`/`to` | `OPERATING`: hôm nay theo giờ VN `[00:00 VN, asOf)`; `DEMO:<runId>`: `[startedAt, simulatedAt)` |
| Athena WorkGroup cutoff | `10485760` byte (10 MiB) / truy vấn, `EnforceWorkGroupConfiguration: true`, `SSE_S3` |
| Giới hạn CSV | Tối đa `10000` dòng dữ liệu, không cắt ngầm (`422 CSV_ROW_LIMIT_EXCEEDED`) |
| Job deadline & poll | Tối đa 60 giây, tối đa 55 lượt poll Athena, gọi `StopQueryExecution` khi quá hạn |
| Log group Energy mới | Retention `7` ngày (`/aws/lambda/ecoclass-energy-analytics-worker`) |
| TTL WorkItems | `30` ngày (`ttlEpochSeconds`) chỉ cho `ENERGY_REPORT_JOB` và bản ghi `IDEMPOTENCY` của `createEnergyReport` |

### Cơ chế cập nhật / vật hóa dữ liệu
- **Dashboard (`OPERATING` & `DEMO`)**: ưu tiên đọc `ENERGY_MANIFEST` trong `WorkItems`; khi ngày UTC chưa có manifest sẽ tự động rơi về nhánh đọc nhẹ DynamoDB (`Devices`/`Schedules` `#REV#` hoặc `DemoRun.snapshot` + `ActivityLogs` tối đa 2 ngày UTC) mà không cần chạy report trước và không quét Athena.
- **Report Job (`EnergyReportWorker`)**: trước khi chạy Athena luôn gọi `EnergyProcessor.materializeUtcDay` (idempotent theo `contentHash` — nếu dữ liệu không đổi sẽ không ghi lại S3/Glue; nếu có transition/revision mới sẽ dựng lại với `sourceRevision` mới).
- **Scheduled Materialization**: tham số `EnableScheduledMaterialization` trên `infrastructure/energy-analytics.yaml` đang giữ `false` để không phát sinh vòng chạy nền ngoài phê duyệt; có thể bật qua change set nếu cần làm ấm Parquet định kỳ.

## 7. Runbook dọn dẹp thủ công và bảo toàn lịch sử

- **Tuyệt đối không thêm S3 Lifecycle rule** lên bucket nền `<foundation-bucket>`, không đổi retention bảng DynamoDB/stack nền, **không tự xóa** dữ liệu lịch sử dưới `energy/<dataset>/`.
- **Athena query scratch (`athena-results/env=operating/`)**: giữ tối thiểu **14 ngày**; sau 14 ngày chỉ dọn thủ công các tệp `.csv` / `.csv.metadata` đáp ứng đủ 4 bước:
  1. **Scope**: đúng tiền tố `athena-results/env=operating/` thuộc tài khoản Learner Lab của dự án (`<account-id>`).
  2. **Ownership**: đối chiếu `QueryExecutionId` thuộc WorkGroup `ecoclass-energy-operating`.
  3. **Age**: `LastModified` cũ hơn 14 ngày.
  4. **Reference check**: truy vấn đã ở trạng thái kết thúc (`SUCCEEDED`/`FAILED`/`CANCELLED`) và không còn tiến trình nào tham chiếu.
- **Frozen JSON/CSV (`energy-reports/env=operating/`)**: giữ tối thiểu **30 ngày** cùng vòng đời job; chỉ dọn thủ công khi `LastModified` cũ hơn 30 ngày **và** xác minh mục `SCOPE#<scope>#WORK#ENERGY_REPORT#<jobId>` tương ứng trong `WorkItems` đã hết hạn/không còn tồn tại.

## 8. Kiểm thử cục bộ và triển khai / nghiệm thu AWS

```powershell
npm run check:contracts --workspace @ecoclass/shared
npm run test:energy --workspace @ecoclass/backend
npm run test:core --workspace @ecoclass/backend
npm run test:core-auth --workspace @ecoclass/backend
npm run test:iot-ingress --workspace @ecoclass/backend
npm run package:core --workspace @ecoclass/backend
npm run package:energy --workspace @ecoclass/backend
npm run package:iot-ingress --workspace @ecoclass/backend
npm test --workspace @ecoclass/simulator
npm audit --omit=dev
```

### Triển khai chính thức (bản phát hành `c76503ff`)
- Artifacts chính thức trên bucket nền `<foundation-bucket>` (`SSE: AES256`):
  - `phase06/releases/c76503ff/energy-worker.zip`
  - `phase06/releases/c76503ff/ingress.zip`
  - `_deployment/ecoclass-core-backend/` (CloudFormation packaged)
- Stack chính thức:
  - `ecoclass-energy-analytics` (`CREATE_COMPLETE`): Glue DB `ecoclass_energy_operating` (4 bảng Parquet), Athena WorkGroup `ecoclass-energy-operating` (`Athena engine version 3`, `BytesScannedCutoffPerQuery=10485760`, `EnforceWorkGroupConfiguration=true`, `SSE_S3`), SQS SSE `ecoclass-energy-analytics-reports`, Lambda `ecoclass-energy-analytics-worker` (`Active`, `nodejs24.x`), LogGroup `/aws/lambda/ecoclass-energy-analytics-worker` (`RetentionInDays=7`).
  - `ecoclass-core-backend` (`UPDATE_COMPLETE`): giữ nguyên `ApiId` hiện hữu của REST API (`https://<api-id>.execute-api.us-east-1.amazonaws.com/api/v1`), bổ sung 5 tuyến Energy/Dashboard (tất cả trả `401 SESSION_REQUIRED` khi chưa đăng nhập).
  - `ecoclass-operating-sample-room-0{1,2,3}-iot` (`UPDATE_COMPLETE`): chỉ cập nhật `CodeKey` của `SensorFunction` sang bản Phase 06 (`replace=False`), giữ nguyên Thing, Shadow, Certificate, Policy, SQS và LogGroup.

### Bằng chứng nghiệm thu AWS (lượt `61f7790f` & lượt cách ly trước `1e6af108`)
- **Kiểm chứng trực tiếp stack chính thức `ecoclass-energy-analytics`** (fixture `DEMO:p06op61f7790f`, 600 W, lịch 20 phút `[01:00Z, 01:20Z)`, ON 10 phút đầu):
  - `official-complete` `[01:00Z, 01:20Z)`: Athena `SUCCEEDED`, `794` byte quét, `534 ms` → `baselineKwh=0.2`, `ecoclassKwh=0.1`, `savedKwh=0.1`, `savingRatePct=50`, `coveragePct=100`, `quality=COMPLETE`, `estimated=true`.
  - `official-partial` `[01:00Z, 01:30Z)` (vượt `observedUntil=01:20Z`): Athena `SUCCEEDED`, `794` byte quét, `674 ms` → `baselineKwh=0.2`, `coveragePct=66.67`, `quality=PARTIAL`, `ecoclassKwh=savedKwh=savingRatePct=null`, CSV để trống các ô null kèm `PARTIAL`.
- **Kiểm chứng HTTPS có xác thực cách ly** (`acceptance-p06-61f7790f`):
  - Dashboard `UNKNOWN` (không có manifest/telemetry, cửa sổ mặc định DEMO): `baselineKwh=0.2` (không gán `0` giả), `coveragePct=0`, `quality=UNKNOWN`, `ecoclassKwh=null`.
  - Dashboard mặc định `OPERATING`: `200`.
  - HTTPS `PARTIAL` (`[01:00Z, 01:30Z)`): `POST` `202` → SQS → Energy Worker → Athena (`SUCCEEDED`, `786` byte, `728 ms`) → `GET /result` `200` (`baselineKwh=0.2`, `coveragePct=66.67`, `quality=PARTIAL`, `ecoclassKwh=null`), `GET /csv` `200`, TTL 30 ngày xác minh trên `WorkItems`.
  - Biên > 90 ngày: `422 REPORT_RANGE_EXCEEDED`; sai scope: `404`; hồi quy `/settings` `200`, `/simulation/scenarios` `200`, `/auth/logout` `204`, cookie cũ `401`.
- **Dọn dẹp & chi phí quan sát**:
  - Tổng lượng quét Athena quan sát qua các lượt nghiệm thu: ~`3.9` KB thực tế trên 5 truy vấn (mức tính phí tối thiểu Athena 10 MB/truy vấn ≈ `$0.00025`).
  - Toàn bộ stack tạm (`ecoclass-p06-c01-api-61f7790f`, `ecoclass-p06-c01-eng-61f7790f`), 4 partition demo trong `ecoclass_energy_operating`, 22 object S3 thử và 15 khóa DynamoDB thử đã xóa sạch; hậu kiểm xác nhận chỉ còn tài nguyên chính thức.
