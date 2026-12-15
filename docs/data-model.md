# Mô hình dữ liệu EcoClass

## Quy ước và bảng DynamoDB

Mỗi dòng là một bảng logic. PK/SK là khóa phân vùng/sắp xếp. `scope` là `OPERATING` hoặc `DEMO:<runId>`; `env` do cấu hình deployment xác định. ID nội bộ là opaque. UTC được lưu dạng ISO 8601 với hậu tố `Z` ở contract và key thời gian chuẩn hóa; epoch seconds dùng riêng cho TTL. Bản ghi hoạt động mô phỏng giữ thêm clock/epoch và thời điểm tiếp nhận thực. Các mục có thời điểm trùng nhau thêm ID để phân thứ tự. GSI nhất quán cuối cùng, do đó không dùng làm khóa an toàn giao dịch.

| Bảng logic | PK | SK | Index và access patterns |
|---|---|---|---|
| Classrooms | `ENV#env#SCOPE#scope` | `ROOM#roomId#CURRENT` hoặc `ROOM#roomId#REV#rev` | Query prefix, GetItem theo ID; cập nhật current bằng revision, lưu bản cũ để truy xuất lịch sử. |
| Devices | `ENV#env#SCOPE#scope#ROOM#roomId` | `DEVICE#deviceId#CURRENT` hoặc `DEVICE#deviceId#REV#rev` | Query theo phòng, GetItem thiết bị và revision; giữ công suất lịch sử, tombstone khi ngừng hoạt động. |
| Schedules | `SCOPE#scope#ROOM#roomId` | `META`, `SCHED#scheduleId#CURRENT`, `SCHED#scheduleId#REV#rev` | Get `META` chứa scheduleRevision, query nhất quán mạnh các series hiện hành. Liệt kê nhiều phòng bằng danh mục phòng, con trỏ API giữ vị trí phòng và trang. |
| RoomStates | `SCOPE#scope` | `ROOM#roomId` | Get trạng thái phòng, query danh sách phòng, conditional update trên stream epoch/sequence và revision. Lưu heartbeat, grace deadline, track điều khiển và chế độ fallback. |
| DeviceStates | `SCOPE#scope#ROOM#roomId` | `DEVICE#deviceId` | Get thiết bị, query cả phòng; lưu desired, reported, generation, Shadow version và trạng thái lệnh hiện hành theo từng thiết bị. |
| ActivityLogs | `SCOPE#scope#DAY#utcDate` | `TS#utc#EVENT#eventId` | Query ngày/khoảng giờ; GSI PK `SCOPE#scope#ROOM#roomId#DAY#utcDate`, SK giữ thứ tự. Lọc type/severity và tìm kiếm trong trang/khoảng được yêu cầu; phân trang tiếp tục lọc, giữ cursor opaque. |
| SystemConfig | `ENV#env` | `CONFIG#CURRENT` hoặc `CONFIG#REV#rev` | Read revision hiện tại, conditional update cấu hình được cho phép; giá trị dùng theo revision có hiệu lực. |
| AdminSessions | `SESSION#tokenHash` | — | GetItem nhất quán mạnh, kiểm tra expiresAt và revokedAt tại mỗi request; TTL chỉ dọn nền. Không lưu cookie token thô; revoke khi logout. |
| WorkItems | `SCOPE#scope#WORK#workId` | — | Get command, report job, dedupe record, outbox hoặc deadline theo ID. GSI thưa PK `SCOPE#scope#DUE#kind`, SK `AT#utc#WORK#workId` để phục hồi việc đến hạn. Conditional claim/update ở item gốc. |

Tách deployment theo môi trường trong cấu hình bảng. Demo sao chép cấu hình phòng, thiết bị và lịch sang các partition của lần chạy trong những bảng này. Các phòng demo có ID riêng; WorkItems của lần chạy giữ ánh xạ ID phòng vận hành sang ID demo để API trả về. Snapshot có mốc hiệu lực theo đồng hồ demo. Thay đổi cấu hình vận hành không làm thay đổi snapshot demo. Cập nhật dữ liệu demo chỉ dùng partition scope demo; kết thúc demo bỏ lệnh cũ bằng epoch/generation. Xóa nghiệp vụ dùng trạng thái retired/cancelled để giữ lịch sử. Chính sách lưu và dọn bản lịch sử còn mở.

## Lịch lặp và ghi đồng thời

- Khoảng thời gian nửa mở `[start,end)`. Lịch một lần dùng start/end UTC. Lịch tuần dùng startDate địa phương, weekday, startTime, endTime, endDayOffset (qua ngày nếu bằng 1) và throughDate tùy chọn; múi giờ hiển thị và công thức lịch tuần là Asia/Ho_Chi_Minh. Giữ lịch hiệu lực kể cả khi chưa có ngày kết thúc. Mỗi occurrence có khóa ổn định gồm schedule revision và ngày bắt đầu địa phương.
- Kiểm tra giao thoa một lần với một lần bằng ranh giới UTC. Với lịch lặp, đối chiếu occurrence theo giờ địa phương, bao gồm ngày trước đối với tiết qua đêm. Lặp với lặp kiểm tra giao của hai miền ngày hiệu lực và hai cửa sổ theo chu kỳ tuần, kể cả phần tràn sang tuần sau. Dùng phép tính thứ/chu kỳ trên miền ngày (có thể vô hạn), không dùng horizon tùy ý để bỏ qua xung đột tương lai. Lịch local chuyển sang UTC với quy tắc timezone; trường hợp thời điểm local không biểu diễn duy nhất cần quy tắc đã duyệt nếu mở rộng timezone.
- Đọc `META` và toàn bộ current rows qua Query nhất quán mạnh, rồi kiểm tra trùng. Transaction ghi update `META` với điều kiện revision vẫn là revision đã đọc, put revision bất biến, cập nhật current với điều kiện expectedRevision và ghi idempotency record nếu có. Mọi create/update/delete lịch của một phòng đi qua cùng revision guard, nên hai thay đổi đồng thời không thể cùng vượt qua xung đột. Khi guard thất bại, đọc lại và đánh giá lại; trả `409 SCHEDULE_OVERLAP` nếu trùng hoặc `409 REVISION_CONFLICT` nếu phiên bản của đối tượng đổi. Thiết kế không đưa mọi occurrence hay đủ tập key của lịch vào transaction; giới hạn DynamoDB áp dụng cho số item thực ghi. [DynamoDB TransactWriteItems](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html)
- Revision lịch và cấu hình thiết bị mang effectiveAt và trạng thái hiệu lực. Báo cáo sử dụng bản hiệu lực của thời điểm đang tính và occurrence snapshot đã vật hóa; update về sau không sửa kết quả lịch sử đã khóa bằng snapshot.

## Trạng thái, điều khiển và tính nhất quán

Idempotency record xác định operation/scope/actor/key, input hash, WorkItem hoặc response ID. Cùng key và input trả kết quả cũ; input khác báo xung đột. Bộ xử lý IoT dùng eventId để chống trùng, stream epoch + sequence để chặn out-of-order và Thing/Shadow version để phân biệt phiên bản quan sát. Tại điểm áp dụng trạng thái, transaction ghi dedupe cùng cập nhật state/đầu vào năng lượng, tránh mất hiệu lực khi có retry. Tác vụ một phòng ghi theo nhóm giới hạn giao dịch và có kết quả từng thiết bị; trạng thái partial được biểu diễn theo từng kết quả.

WorkItem command chứa `correlationId`, `scope`, `generation`, `attempt`, `dueAt`, `requestedState`, owner/lease và trạng thái kết quả. Hàng đợi chỉ mang khóa công việc + generation/attempt; Lambda đọc bản gốc trước side effect. Ghi trạng thái/intent/outbox nhất quán rồi phát qua worker với khóa bền vững, có phục hồi nếu gửi thành công trước khi worker xác nhận. Dùng conditional claim theo generation/attempt/revision để chặn retry cũ; simulator giữ high-water mark và không áp lệnh cũ/trùng. `WorkItems` quản lý tiến trình Athena, job params/hash và kết quả. Audit giữ ACK muộn, lỗi và quyết định bỏ qua ngoài state kết luận. TTL sau thời hạn nghiệp vụ, không dùng làm trigger deadline.

## Năng lượng, schema và ranh giới

| Tập dữ liệu Parquet | Cột chính |
|---|---|
| `reported_transitions` | event_id, room_id, device_id, observed_at, ingested_at, reported_state, quality, scope, generation |
| `device_power_revisions` | room_id, device_id, power_revision, effective_from, effective_to, rated_power_w |
| `schedule_occurrences` | occurrence_id, room_id, schedule_revision, starts_at, ends_at, baseline_device_set_version |
| `comparison_segments` | segment_id, room_id, device_id, start_at, end_at, rated_power_w, baseline_on, reported_state, quality, source_revision |

S3 private dùng `energy/<dataset>/env=<env>/scope=<scope>/utc_date=YYYY-MM-DD/`; scope có mã hóa nhất quán giữa object keys và Glue partition values. Glue lưu schema/partition metadata và Athena truy vấn partition giới hạn theo UTC. Thời gian lưu chuẩn UTC; cắt segment theo ngày UTC để tránh trùng ở partition, theo ranh giới lịch, chuyển trạng thái, thay đổi công suất và biên báo cáo. Cửa sổ ngày/tuần/tháng hiển thị theo Asia/Ho_Chi_Minh, quy đổi thành `[from,to)` UTC. API trả lại ranh giới đã dùng. Quy tắc tuần và giới hạn cửa sổ báo cáo còn mở.

Chống trùng event theo ID và segment theo khóa định danh ổn định; dữ liệu đến muộn dựng lại segment bị ảnh hưởng theo bản revision mới, và truy vấn chỉ lấy bản hiện hành. Gắn công suất và tập thiết bị snapshot để Baseline và EcoClass cùng đối tượng và kỳ so sánh. Baseline dùng giao cửa sổ lịch và tập thiết bị; EcoClass dùng thời lượng confirmed ON, kể cả phần ngoài lịch. `kWh = W × số giờ / 1000`; `saved = baseline − ecoclass` có thể âm; `savingRate = saved / baseline × 100%`, `null` khi Baseline bằng 0. Dữ liệu Unknown hoặc không đủ biên ghi coverage, trạng thái PARTIAL/UNKNOWN và giá trị không xác định là `null`. Chỉ số tổng và CSV ghi rõ điện năng ước tính. Không đưa DEMO vào thống kê OPERATING; CSV theo cùng scope, bộ lọc, cửa sổ và phiên bản dữ liệu.
