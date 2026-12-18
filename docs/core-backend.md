# Core Backend

## Chạy kiểm thử cục bộ

Dùng Node.js 24 và npm 11 từ thư mục gốc.

```powershell
npm ci
npm run check:contracts --workspace @ecoclass/shared
npm run test:core --workspace @ecoclass/backend
npm run test:core-auth --workspace @ecoclass/backend
```

Build lấy danh sách operation và schema từ OpenAPI 3.0.3, chuyển schema sang JSON Schema Draft 4 để Ajv kiểm tra tham số, body và response. Bộ kiểm thử CRUD dùng fixture trong bộ nhớ. Bộ kiểm thử xác thực chạy lớp CoreAuth với dữ liệu fixture, kiểm tra login, session, cookie, Origin, CSRF, logout và hết hạn. Kết quả local chỉ xác nhận hành vi trong hai bộ fixture.

## API và dữ liệu

- Lớp nghiệp vụ xử lý danh sách, đọc, tạo, sửa và ngừng sử dụng phòng/thiết bị hoặc hủy lịch. Luồng ghi lưu một bản hiện hành và một bản revision bất biến trong giao dịch. Lịch sử có `effectiveAt` và trạng thái tại lần ghi.
- Các lệnh tạo có bản ghi idempotency trong WorkItems, gắn với tài khoản, operation và khóa từ client. Khóa đã dùng với payload khác trả `409 IDEMPOTENCY_CONFLICT`.
- Kiểm tra lịch theo phòng, dùng khoảng nửa mở và múi giờ Asia/Ho_Chi_Minh. Lịch tuần thiếu ngày kết thúc được xét theo chu kỳ tuần. Giao dịch lịch so sánh revision của `META` và đọc lại khi có tranh chấp. DynamoDB Query phần kiểm tra trùng dùng consistent read. [Giao dịch DynamoDB](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html)
- Cursor gắn với bộ lọc và phân vùng của phép đọc. Trang có thể có `items` rỗng và vẫn còn `nextCursor` khi đã chạm giới hạn lượt đọc qua nhiều bản lịch sử.
- API hỗ trợ dữ liệu vận hành. Một scope demo chưa được cung cấp trả `404`.

## Xác thực và HTTPS

API Gateway REST dùng stage `api` và route nội bộ `/v1`, tạo URL công khai dạng `https://<api-id>.execute-api.us-east-1.amazonaws.com/api/v1`. Thiết kế này giữ đường dẫn cookie `Path=/api/v1` theo OpenAPI. Các thao tác ghi yêu cầu Origin đúng hostname HTTPS của API. Sau login, các thao tác ghi và logout cần cookie phiên cùng `X-CSRF-Token` nhận từ login hoặc GET session. Cookie phiên dùng HttpOnly, Secure và SameSite=Strict. Backend băm token trước khi lưu và kiểm tra expiry/revocation trên mọi request. Đăng nhập từ trình duyệt đang có phiên sẽ cấp token mới và thu hồi phiên cũ. Giới hạn lưu lượng ở stage API Gateway, data tracing tắt. [Lambda proxy integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html)

Tạo admin chính thức từ PowerShell 7 trên máy local sau khi stack dữ liệu sẵn sàng. Chỉ hash scrypt và salt được ghi vào mục auth riêng của SystemConfig. Script dừng nếu mục admin đã tồn tại. [Tham số scrypt](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

```powershell
npm run build:core --workspace @ecoclass/backend
pwsh -File backend/scripts/provision-core-admin.ps1 -Table <SystemConfigTableName>
```

## Hạ tầng dữ liệu AWS

Template [core-data.yaml](../infrastructure/core-data.yaml) dùng stack riêng `ecoclass-core-data` với chín bảng on-demand, mã hóa mặc định của DynamoDB và tags EcoClass. ActivityLogs và WorkItems có GSI theo mô hình dữ liệu. TTL của AdminSessions và WorkItems dùng trường số `ttlEpochSeconds`. Bản ghi idempotency chưa có hạn lưu. Template giữ lại bảng khi xóa stack hoặc thay thế tài nguyên để bảo toàn dữ liệu.

Kiểm tra phiên, vùng và hai stack nền theo [hướng dẫn AWS Foundation](aws-foundation.md). Chạy build và kiểm thử cục bộ trước khi chuẩn bị change set. Dùng profile đã xác minh trong `us-east-1`.

```powershell
$awsArgs = @('--profile', 'ecoclass-lab', '--region', 'us-east-1', '--no-cli-pager')
cfn-lint --regions us-east-1 --template infrastructure/core-data.yaml
aws cloudformation validate-template @awsArgs --template-body file://infrastructure/core-data.yaml
aws cloudformation deploy @awsArgs --template-file infrastructure/core-data.yaml --stack-name ecoclass-core-data --tags Project=EcoClass Owner=HuynhTruong-24110064 --no-execute-changeset
```

Trước khi thực thi, kiểm tra change set phía AWS. Lần tạo đầu tiên phải chỉ thêm chín tài nguyên `AWS::DynamoDB::Table`. Sau khi stack hoàn thành, kiểm tra các output tên bảng, trạng thái bảng, key, index, TTL và tags. Giữ nguyên hai stack nền của Phase 03.

Sau khi xác minh bảng và tài khoản, chuẩn bị ba phòng mẫu bằng `npm run build:core --workspace @ecoclass/backend`, rồi chạy lệnh dưới đây tại thư mục gốc. Lấy tên bảng từ các output tương ứng của stack. `<environment>` phải khớp môi trường backend sẽ đọc. Seed có thể chạy lại và giữ nguyên phòng đã tồn tại. Các phòng có ID `sample-room-01` đến `sample-room-03` và mô tả ghi rõ là giả lập.

```powershell
$env:AWS_PROFILE = 'ecoclass-lab'
$env:AWS_REGION = 'us-east-1'
node backend/dist/seed-core.js <environment> <ClassroomsTableName> <DevicesTableName> <SchedulesTableName> <WorkItemsTableName>
```

Khi kiểm thử thật, dùng môi trường dữ liệu test riêng, phòng test riêng và khóa idempotency riêng. Ghi lại các khóa đã tạo và dọn chính xác các mục test sau kiểm thử. Giữ bảng, dữ liệu vận hành, ba phòng mẫu và tài nguyên nền. Ảnh nghiệm thu giữ cục bộ trong `evidence/private/` với vùng, tài khoản và thời gian. Chỉ đưa thông tin đã lược định danh vào repo công khai.

## Triển khai và nghiệm thu API

[core-api.yaml](../infrastructure/core-api.yaml) định nghĩa stack riêng `ecoclass-core-backend`. Chạy `npm run package:core --workspace @ecoclass/backend`, lint SAM, rồi đóng gói vào bucket của Phase 03 tại prefix `_deployment/ecoclass-core-backend`. Dùng các output tương ứng của stack dữ liệu cho tham số tên bảng. Tạo change set, kiểm tra đúng Lambda, nhóm log, REST API, stage, deployment và quyền invoke từ API Gateway. Chức năng dùng LabRole hiện có. Output `ApiUrl`, `ApiId`, `FunctionName` và `LogGroupName` phục vụ nghiệm thu. CloudWatch ghi mã HTTP và correlation ID, giữ request/response nhạy cảm ngoài log.

Nghiệm thu AWS trên stack với `Environment=acceptance-p04` và phiên Learner Lab đã xác minh. Script dùng một admin test được tạo ngẫu nhiên trong bộ nhớ và cùng đường dẫn HTTPS thật. Nó đối chiếu phiên, CRUD, giao dịch lịch và tự dọn các khóa test.

```powershell
node backend/test/core-aws-smoke.cjs <ApiUrl> acceptance-p04 <SystemConfigTableName> <AdminSessionsTableName> <ClassroomsTableName> <DevicesTableName> <SchedulesTableName> <WorkItemsTableName>
```

Đối chiếu correlation ID trả về với CloudWatch Logs. Sau khi nghiệm thu và dọn dữ liệu test, dùng một change set để chuyển tham số `Environment` sang `operating`, rồi provision admin chính thức bằng script tương tác.

Khi cần chẩn đoán Lambda và DynamoDB độc lập với đường mạng HTTPS, đặt `ECOCLASS_SMOKE_LAMBDA=ecoclass-core-backend-http` trước khi chạy cùng script. Kết quả ghi transport `lambda-invoke`. Kết quả xác minh API Gateway qua HTTPS phải có transport `https-api-gateway`.
