# IoT & Automation

Simulator nhận snapshot Shadow, ghi reported bằng version điều kiện và phát ACK sau khi update được chấp nhận. Lambda ingress xử lý presence và heartbeat bằng danh tính do IoT Rule cung cấp, ánh xạ phòng đã cấu hình và giao dịch DynamoDB. Khi bật automation, EventBridge đánh giá mỗi phút và kiểm tra công việc đến hạn. SQS chuyển thông báo attempt sang Lambda, còn ý định và kết quả nằm trong WorkItems. Quy trình dưới đây áp dụng cho kiểm thử local và triển khai thử từng phòng.

## Build và kiểm thử local

```powershell
npm ci
npm run build --workspace @ecoclass/simulator
npm test --workspace @ecoclass/simulator
npm run package:iot-ingress --workspace @ecoclass/backend
npm run test:iot-ingress --workspace @ecoclass/backend
npm run test:core --workspace @ecoclass/backend
npm run test:core-auth --workspace @ecoclass/backend
npm run check:contracts --workspace @ecoclass/shared
cfn-lint -r us-east-1 -t infrastructure/iot-ingress.yaml
```

Trong PowerShell, cấu hình một simulator local rồi nhập `present` hoặc `absent` trên stdin. Chế độ Mock ghi MQTT envelope ra stdout, nhận snapshot JSON đầy đủ trên một dòng stdin và thoát khi đóng stdin hoặc nhấn Ctrl+C.

```powershell
$env:SIM_MODE = 'mock'
$env:SIM_ENV = 'operating'
$env:SIM_SCOPE = 'DEMO:mock-run'
$env:SIM_ROOM_ID = 'mock-room'
$env:SIM_STREAM_EPOCH = 'local-epoch'
npm run start --workspace @ecoclass/simulator
```

## Provision ingress cho một phòng

1. Xác minh CLI dùng `ecoclass-lab` tại `us-east-1` và đối chiếu tài khoản bằng STS. Dùng ID phòng và scope biệt lập cho kiểm thử. Lấy tên bảng từ output của `ecoclass-core-data` và bucket từ `ecoclass-foundation-storage`.
2. Tạo chứng chỉ riêng cho Thing bằng AWS IoT và ghi file certificate/private key cục bộ ngoài Git. Dùng Amazon Root CA 1. Chỉ chuyển certificate ID vào tham số CloudFormation.
3. Zip `backend/dist/lambda/iot-ingress/index.js` ở gốc zip. Tải lên một S3 key riêng cho bản build trong bucket nền. Truyền tên bucket/key dưới `CodeBucket` và `CodeKey` vào [template ingress](../infrastructure/iot-ingress.yaml).
4. Truyền `Environment`, `Scope`, `RoomId`, `TopicPrefix`, `ThingName`, `StreamEpoch`, `CertificateId`, `RuleNamePrefix` và sáu tên bảng theo template. Với `DEMO:run-1`, prefix dạng `ecoclass/v1/operating/demo-run-1/rooms/room-1`. Với `OPERATING`, dùng segment `operating` thay cho `demo-run-1`. Thing, MQTT client ID và certificate ID phải khớp đăng ký. Cấp một epoch mới khi khởi động một tiến trình thay thế, cập nhật đăng ký trước khi cho tiến trình mới publish.
5. Tạo change set riêng và kiểm tra Thing, hai policy và các attachment, Lambda, log group và IoT Rules. Dùng `LabRole` hiện có và tags dự án theo template. Mặc định automation tắt. Kiểm thử worker dùng `AutomationEnabled=true`, `DataEndpoint=https://<host-iot-data-ats>` và hai tên bảng `DeviceStatesTableName`, `SystemConfigTableName`. Soát thêm SQS, EventBridge, ACK Rule và quyền invoke trong change set trước khi thực thi.
6. Đặt `SIM_MODE=aws` và dùng cùng giá trị mapping như template. Đặt thêm `SIM_THING`, `SIM_ENDPOINT` (host IoT Data-ATS), `SIM_CERT_FILE`, `SIM_KEY_FILE`, `SIM_CA_FILE`. Simulator dùng MQTT/TLS cổng 8883 và QoS 1. Khi kết nối, đối chiếu CloudWatch và các bản ghi `RoomStates`, `ActivityLogs` trong scope thử. Kiểm tra Shadow qua IoT Data API, bao gồm version, generation, trạng thái reported và kích thước UTF-8 của state document.
7. Dừng simulator. Xóa Shadow thử trước khi xóa stack thử. Sau khi detach từ stack, deactivate và xóa chứng chỉ thử. Dọn chính xác key và version S3 của gói thử, các khóa test trong `RoomStates`, `ActivityLogs`, `WorkItems` và file local tạm. Giữ các bảng, bucket, lớp học, lịch, tài khoản và stack nền.

Simulator phòng mẫu đọc mapping và đường dẫn certificate từ file cấu hình đặt ngoài Git. Ví dụ chạy phòng thứ nhất trong một PowerShell riêng.

```powershell
$configPath = Join-Path $env:LOCALAPPDATA 'EcoClass\phase05\iot\sample-room-01\simulator-config.json'
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json -AsHashtable
foreach ($name in $config.Keys) {
  [Environment]::SetEnvironmentVariable($name, $config[$name], 'Process')
}
npm run start --workspace @ecoclass/simulator
```

## Phạm vi tích hợp hiện tại

- Heartbeat và presence có high-water mark riêng theo loại sự kiện trong epoch đã đăng ký. Ingress ghi loại presence khi trạng thái thay đổi và dùng heartbeat để xác định tính mới của kết nối.
- Simulator nhận START, STOP và SET_PRESENCE trong scope demo. Segment `demo-{runId}` giữ cả `simulation/commands` và `commands/ack` ở bảy dấu `/`. Policy subscribe và receive của simulation topic gắn chính xác với phòng demo. [Giới hạn topic AWS IoT Core](https://docs.aws.amazon.com/general/latest/gr/iot-core.html)
- Lambda đối chiếu command, generation, attempt và Shadow reported trước khi chốt lệnh vận hành. Các route cục bộ gồm trạng thái phòng, tra cứu lệnh thiết bị, Activity/Alerts và Settings.
- [Template Core API](../infrastructure/core-api.yaml) dùng thêm `RoomStatesTableName`, `DeviceStatesTableName` và `ActivityLogsTableName` từ stack dữ liệu. Khi kiểm thử API ở AWS, đóng gói qua `npm run package:core --workspace @ecoclass/backend` và kiểm tra change set cập nhật API. Các route tiếp tục dùng session và CSRF hiện có. Activity/Alerts dùng ngày UTC của mốc kết thúc khi thiếu `from`. Phân trang giữ scope, bộ lọc và mốc kết thúc của trang đầu.
- Luồng cập nhật lịch phát EventBridge event theo phòng. Đánh giá định kỳ vẫn chạy khi gửi event trực tiếp gặp lỗi. Luồng điều khiển dùng null để loại entry Shadow khi thiết bị retire.
- Override riêng thiết bị ưu tiên override phòng khi cả hai còn hiệu lực. Cancel hoặc hết hạn khiến worker đánh giá lại override còn hiệu lực và lịch. Dùng `Location` từ HTTP 202 để polling command group. Thời hạn mặc định lấy từ Settings.

## Demo

Tạo run bằng `POST /api/v1/simulation/runs` với `scenarioId` là `normal`, `absence` hoặc `offline`, danh sách `roomIds` vận hành và `speed` bằng 1 hoặc 10. Mặc định 1. Response PENDING cung cấp mapping phòng demo và run ID. Provision stack riêng cho từng phòng demo bằng `Scope=DEMO:<runId>`, room ID từ response và `AutomationEnabled=true`. Chạy một simulator theo mapping của mỗi phòng. Lambda chuyển sang RUNNING sau ACK START của các simulator.

Demo sao chép dữ liệu phòng, thiết bị, lịch và Settings tại thời điểm tạo run. Dùng phòng nguồn có lịch phù hợp với thời điểm nghiệm thu. Đồng hồ nghiệp vụ khởi đầu khi run RUNNING. Mặc định run dài 20 phút nghiệp vụ, Absence đặt vắng tại phút 2 và báo quay lại tại phút 8. Điều phối sự kiện dùng heartbeat hoặc EventBridge nên thời điểm áp dụng có thể đến sau mốc. Kịch bản Offline ngừng heartbeat để kích hoạt fallback, đồng thời giữ kết nối Shadow để quan sát điều khiển. Heartbeat, offline và retry tiếp tục dùng đồng hồ thực.

Dùng `PUT /api/v1/simulation/runs/{runId}/presence` cho một phòng demo, và `POST /api/v1/simulation/runs/{runId}/stop` để dừng. Kiểm tra trạng thái qua endpoint run. STOPPED yêu cầu ACK STOP của phòng demo. Sau đó áp dụng quy trình dọn Shadow, stack và certificate theo từng phòng. Giữ snapshot và lịch sử theo chính sách lưu trữ hiện hành.

## Kết quả acceptance AWS

Trong môi trường thử `acceptance-p05`, MQTT QoS 1 ghi presence và heartbeat vào DynamoDB. EventBridge phục hồi một WorkItem từ DueIndex, SQS chuyển lệnh, simulator ghi `reported=ON` và Lambda chốt ACK ở attempt 0. Shadow state của mẫu một thiết bị có 460 byte. Khi dừng simulator, ca mất ACK chuyển `TIMED_OUT` ở attempt 2 sau 34,6 giây theo phép đo polling.

Trong Continuation 01, stack demo thử xác nhận START và ACK qua namespace mới, sau đó automation bật thiết bị trong lịch có người. Shadow state của một thiết bị có 494 byte. Sau khi AWS ngắt MQTT, simulator tự kết nối lại và RoomStates tăng revision từ 4 lên 6. Stack HTTPS thử dùng admin cách ly để kiểm tra hồi quy Phase 04 và các route Phase 05.

Các lượt thử tiếp theo trên AWS xác nhận ưu tiên override, hủy, đánh giá lại expiry bằng fixture, cảnh báo offline, fallback và STOP ACK. Demo 10x đã xác nhận giữ ON khi quay lại trong grace và tắt rồi bật lại sau một lượt vắng dài. Ca bơm generation cũ và dọn entry retire vẫn có kết quả local; IoT Data HTTPS hết thời gian chờ ở bước bơm trong lượt AWS.

Trước khi chạy lại, xác minh quyền đọc của profile Lab. Đối chiếu cleanup theo đúng phòng, stack, certificate và S3 key ở Report điều phối. Dùng projection chỉ đọc khóa DynamoDB khi kiểm tra cleanup với AWS CLI Windows.

Nếu stack HTTPS thử bị `DELETE_FAILED` do nhiều thao tác xóa Lambda permission đồng thời, đối chiếu đúng Lambda và API ID của stack thử. Xóa tuần tự các statement invoke thuộc API thử, chạy lại delete stack và kiểm tra `DELETE_COMPLETE`.

Tài liệu AWS về cách IoT Rule đưa dữ liệu vào Lambda và các trường metadata. [Mã hóa payload IoT Rule](https://docs.aws.amazon.com/iot/latest/developerguide/binary-payloads.html) · [Hàm AWS IoT SQL](https://docs.aws.amazon.com/iot/latest/developerguide/iot-sql-functions.html)
