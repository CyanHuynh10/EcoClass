# Kiến trúc EcoClass

EcoClass tự động điều khiển thiết bị phòng học theo lịch và hiện diện, đồng thời ước tính năng lượng từ công suất định mức và trạng thái thiết bị xác nhận. Tài liệu mô tả thiết kế Phase 02. Việc triển khai và kiểm thử dịch vụ AWS thuộc các phase sau.

[Sơ đồ chỉnh sửa bằng draw.io](architecture/architecture.drawio) · [Ảnh sơ đồ](architecture/architecture.png) · [Mô hình dữ liệu](data-model.md) · [Quy ước tích hợp](design-contract.md)

## Phân vùng và môi trường

| Môi trường | Thành phần và ranh giới |
|---|---|
| Mock Mode | Website local dùng API mô phỏng và dữ liệu biệt lập theo cùng REST Contract. Chọn chế độ khi cấu hình môi trường. |
| AWS Mode | Browser gọi API Gateway qua HTTPS. Lambda xác thực session và dùng LabRole hiện có để truy cập dịch vụ. Lỗi AWS được trả qua contract và log tương quan; chế độ vận hành vẫn là AWS. |
| Simulator | Tiến trình Node.js độc lập với website. Kết nối MQTT/TLS theo danh tính thiết bị và quyền giới hạn resource, topic và Thing. |
| Demo tăng tốc | Mỗi lần chạy có `DEMO:<runId>`, đồng hồ mô phỏng và dữ liệu riêng. Lịch, state, command, event và báo cáo dẫn xuất mang scope. Các đơn vị timeout mạng và session tiếp tục dùng đồng hồ thực. |

Browser chỉ giữ session cookie HttpOnly, Secure với thuộc tính SameSite theo cấu hình hosting và dùng CSRF token cho thao tác thay đổi dữ liệu. API kiểm tra Origin theo allowlist và session/quyền admin ở backend. Browser không nhận AWS credentials, quyền DynamoDB hoặc chứng chỉ MQTT. Ưu tiên cùng origin nếu hosting được duyệt; dùng origin cụ thể với CORS credentials nếu tách origin, cùng chính sách CSRF và cookie phù hợp.

## Dịch vụ và vai trò

| Dịch vụ | Vai trò trong thiết kế |
|---|---|
| AWS IoT Core | Kết nối MQTT của simulator, chuyển sự kiện qua IoT Rules và lưu desired/reported của một Shadow trên mỗi Thing tương ứng một phòng. |
| AWS Lambda | Xử lý REST, sự kiện IoT, đánh giá điều khiển, timeout và lệnh chạy báo cáo. Tách handler theo luồng để xác định quyền và lỗi. |
| Amazon DynamoDB | Lưu cấu hình, trạng thái, lịch, session, event và công việc có deadline; dùng conditional write và transaction để xử lý đồng thời. |
| Amazon EventBridge | Kích hoạt đánh giá lịch mỗi phút, chuyển cửa sổ lịch và phục hồi tác vụ bị bỏ sót. |
| Amazon S3 | Lưu dữ liệu phân tích, kết quả Athena và CSV private; frontend có thể dùng bucket private riêng nếu dùng CloudFront. |
| Amazon Athena | Tổng hợp năng lượng trên partition S3 với schema trong AWS Glue Data Catalog. |
| Amazon API Gateway REST | Công bố `/api/v1`, quản lý biên HTTP, CORS và chuyển yêu cầu cho Lambda. |
| Amazon SQS | Hàng đợi Standard trì hoãn việc kiểm tra ACK theo deadline của từng attempt, hỗ trợ xử lý lặp an toàn. |
| Amazon CloudWatch | Log có correlationId, metric, cảnh báo lỗi, backlog, retry, ACK timeout và lỗi dữ liệu. Lọc cookie, token và payload nhạy cảm khỏi log. |
| Amazon CloudFront | Hosting có điều kiện nếu Lab cho phép, dùng truy cập origin S3 giới hạn và ưu tiên route API cùng origin. |

## Luồng vận hành

1. Website gửi yêu cầu CRUD hoặc điều khiển tới API Gateway. Lambda đọc session, kiểm tra CSRF với mutation và phân quyền. CRUD ghi lịch sử phiên bản. Lệnh điều khiển được chấp nhận bất đồng bộ và trả ID để polling.
2. Simulator gửi heartbeat, presence và ACK qua MQTT. IoT Rules chuyển sự kiện đến Lambda. Lambda kiểm tra Thing, scope, epoch/sequence, dấu thời gian và eventId trước khi lưu. Heartbeat duy trì kết nối; dữ liệu hiện diện chỉ thay đổi theo sự kiện hợp lệ. EventBridge kích hoạt đánh giá định kỳ và xử lý mốc lịch bằng idempotency key.
3. Override còn hiệu lực được ưu tiên. Khi hết hạn hoặc bị hủy, đánh giá lại lịch và hiện diện. Trong giờ học, có người thì tự bật; nếu phòng từ có người sang vắng thì chờ 5 phút và hủy chờ khi người quay lại. Phòng vắng ngay từ đầu không tự bật. Kết thúc tiết tự động yêu cầu tắt ngay. Sensor offline sau 60 giây không có heartbeat thì dùng lịch làm dự phòng và cảnh báo. UI polling mặc định 5 giây, simulator heartbeat 15 giây, override mặc định 30 phút trong khoảng 5–120 phút.
4. Ghi WorkItem và generation mục tiêu trước khi cập nhật desired. Một lệnh đang chờ cho cùng mục tiêu có thể tiếp tục dùng, và đích đã được thiết bị xác nhận không cần lệnh mới. Sau mỗi lần gửi, lập deadline thực 10 giây và đưa thông điệp kiểm tra vào SQS. Lambda chỉ gửi lại nếu deadline đã đến, command còn hiện hành, attempt khớp và chưa nhận ACK. Cho tối đa hai retry sau lần đầu. SQS/Lambda có thể đến trễ, nên 10 giây là ngưỡng đánh giá và không bảo đảm lịch thực thi chính xác. Có thể phục hồi WorkItems pending từ EventBridge khi khâu phát hàng đợi lỗi. [AWS SQS message timers](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-message-timers.html) · [AWS Lambda với SQS](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html)
5. Simulator áp dụng lệnh hiệu lực, cập nhật reported và phát ACK cùng generation, commandId và attempt. Xác nhận thành công cần trạng thái vật lý mô phỏng đã áp dụng và ghi nhận reported tương ứng. ACK cùng command/generation khi một retry còn chờ có thể chốt nếu command còn hiệu lực và reported khớp. ACK sau khi timeout cuối hoặc bị supersede được ghi audit; không phục hồi kết quả cũ. Một quan sát reported mới hợp lệ vẫn có thể cập nhật trạng thái thiết bị mà không xác nhận lệnh cũ. Máy trạng thái độc lập cho kết nối, lệnh và thiết bị được trình bày trong REST và MQTT Contract.
6. Bộ xử lý năng lượng xuất event và snapshot đã chuẩn hóa vào S3. Lambda Reports lưu job và chạy Athena với Glue Catalog. Website polling job, nhận kết quả, KPI/series/bảng hoặc CSV qua API. CloudWatch nhận log/metric/cảnh báo trong cả luồng dữ liệu và điều khiển.

## Ràng buộc Learner Lab

Ưu tiên `us-east-1`, có thể dùng `us-west-2` trong phạm vi cho phép. Ngân sách đã cấp 50 USD. Dùng LabRole sẵn có, không tạo IAM User/IAM Role, EC2 hoặc VPC riêng. Giữ bucket private và tách mục đích lưu dữ liệu phân tích, kết quả truy vấn và hosting. Trong thiết kế triển khai, lọc partition, theo dõi chi phí và dùng tags đã duyệt. Quyền SQS, Glue và CloudFront cần kiểm tra trong phase triển khai. Hosting/cross-origin, retention, hạn mức demo và giới hạn thiết bị/phòng còn mở.
