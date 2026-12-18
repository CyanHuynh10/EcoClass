# EcoClass

**Đề tài** — Smart Classroom Energy Management

EcoClass hướng đến quản lý năng lượng cho nhiều phòng học. Hệ thống tự động điều khiển thiết bị theo lịch học và dữ liệu hiện diện mô phỏng, theo dõi kết quả lệnh và ước tính lượng điện năng tiêu thụ, tiết kiệm.

## Phạm vi chức năng

- Xác thực một quản trị viên với session do backend quản lý.
- Quản lý phòng học, thiết bị, công suất định mức và lịch học một lần hoặc lặp hằng tuần.
- Mô phỏng hiện diện, điều khiển tự động theo lịch và hiện diện, điều khiển thủ công có thời hạn theo phòng hoặc từng thiết bị.
- Theo dõi kết nối, trạng thái mong muốn và trạng thái thiết bị báo về, kết quả lệnh, nhật ký và cảnh báo.
- Thống kê điện năng ước tính theo ngày, tuần, tháng, phòng và thiết bị. So sánh thời lượng bật theo lịch (Baseline) với thời lượng thiết bị xác nhận bật (EcoClass). Trình bày bằng KPI, biểu đồ, bảng, bộ lọc và CSV.
- Chạy kịch bản mô phỏng, điều chỉnh hiện diện từ website và cấu hình các thông số vận hành được phép.

## Công nghệ và kiến trúc định hướng

| Thành phần | Công nghệ dự kiến |
|---|---|
| Website | React, Vite, TypeScript, Tailwind CSS, React Router, Recharts, Lucide |
| Backend | Node.js, TypeScript, AWS Lambda, Amazon API Gateway REST, Amazon DynamoDB, AWS SDK for JavaScript v3 |
| Simulator | Node.js, TypeScript, MQTT, AWS IoT Core và Device Shadow |
| Tự động hóa | Amazon EventBridge |
| Phân tích năng lượng | Amazon S3, Amazon Athena |
| Giám sát và hạ tầng | Amazon CloudWatch, AWS SAM, AWS CloudFormation |
| Contract và kiểm thử | OpenAPI 3.0, kiểu TypeScript dùng chung, Ajv, Vitest, Playwright |

Website gọi REST API qua API Gateway. Lambda xử lý yêu cầu và lưu dữ liệu vận hành trong DynamoDB. Simulator trao đổi qua MQTT với AWS IoT Core. Mỗi phòng tương ứng một IoT Thing. IoT Rules chuyển sự kiện hiện diện đến Lambda. Lambda đánh giá lịch, cập nhật trạng thái mong muốn trong Device Shadow, sau đó simulator báo về trạng thái thực tế. EventBridge kích hoạt đánh giá định kỳ và xử lý tác vụ đến hạn.

Bộ xử lý năng lượng ghi dữ liệu lên S3 để Athena truy vấn. Reports API cung cấp thống kê cho website. CloudWatch thu thập log và theo dõi lỗi. Mock Mode và AWS Mode dự kiến dùng chung contract, cấu hình riêng và được chọn rõ ràng khi vận hành. Simulator chạy độc lập với website.

## Cấu trúc mã nguồn hiện tại

```text
EcoClass/
├── docs/                    # Kiến trúc, mô hình dữ liệu và quy ước tích hợp
├── frontend/package.json
├── backend/                 # Lambda kiểm tra nền tảng và lớp nghiệp vụ Core Backend
├── infrastructure/          # AWS SAM và CloudFormation
├── simulator/package.json
├── shared/                  # REST/MQTT Contract, kiểu TypeScript và kiểm tra contract
├── README.md
├── package.json
├── package-lock.json
└── .gitignore
```

Bốn workspace dành cho website, backend, simulator và các thành phần TypeScript dùng chung.

- [Sơ đồ kiến trúc AWS](docs/architecture/architecture.png) và [mô hình dữ liệu](docs/data-model.md).
- [Quy ước tích hợp](docs/design-contract.md), [OpenAPI 3.0](shared/contracts/openapi.yaml) và [MQTT Contract](shared/contracts/mqtt.md).
- [Thiết lập và kiểm tra nền tảng AWS](docs/aws-foundation.md).
- [Core Backend, kiểm thử cục bộ và hạ tầng dữ liệu](docs/core-backend.md).

## Thiết lập môi trường

Cần Git, Node.js 24.x và npm 11.x. Chạy các lệnh sau tại thư mục gốc của bản checkout.

```sh
git --version
node --version
npm --version
npm ci
npm ls --workspaces --depth=0
npm run check:contracts --workspace @ecoclass/shared
npm run test:foundation --workspace @ecoclass/backend
```

`npm ci` thiết lập liên kết giữa các workspace theo lockfile. Phase 03 bổ sung Lambda health check và template cho bucket S3 private, Lambda và nhóm log CloudWatch. Kiểm thử local kiểm tra bundle và hành vi của health check với S3 stub. Kết quả triển khai thật phụ thuộc phiên Learner Lab đã xác minh.
