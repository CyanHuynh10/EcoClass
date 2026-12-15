# Quy ước thiết kế và tích hợp EcoClass

## Tên, cấu hình và ranh giới

- Tên tài nguyên AWS bắt đầu bằng `ecoclass-` và chứa thông tin phân biệt môi trường/chức năng khi cần. Tags `Project=EcoClass`, `Owner=HuynhTruong-24110064`. Tài liệu thiết kế dùng tên logic; định danh cụ thể của Lab thuộc cấu hình triển khai.
- REST HTTPS phiên bản `/api/v1`, định danh tài nguyên opaque, request/response JSON dùng camelCase. Lỗi JSON có `code`, `message`, `correlationId`; cursor không dùng như định danh tài nguyên. `202` và `Location` cho việc bất đồng bộ; frontend giữ correlationId để đối chiếu.
- Session quản lý ở backend, tối đa 8 giờ. Cookie HttpOnly/Secure, SameSite theo phương án hosting. API yêu cầu Origin/CSRF phù hợp khi thay đổi dữ liệu. Simulator dùng MQTT/TLS theo namespace phiên bản và Thing, với đối chiếu scope và event ID.
- Timestamp contract là ISO 8601 UTC, hậu tố `Z`; giờ hiển thị và lịch tuần theo Asia/Ho_Chi_Minh. Tách đồng hồ mô phỏng, timestamp quan sát và timestamp vận hành. Kỳ tính dùng cửa sổ nửa mở. W/kWh/% phải giữ đúng đơn vị; UNKNOWN/thiếu dữ liệu cần chất lượng và giá trị nullable. Trạng thái device/command/connection xuất hiện độc lập.
- API giữ ranh giới authorization, dữ liệu và lỗi. Frontend dùng kiểu chia sẻ, thực hiện polling với trạng thái Pending/Offline/Error/Unknown rõ ràng, không suy từ HTTP 202 thành ON/OFF. Simulator áp dụng và xác nhận theo MQTT; nguồn tổng hợp điện năng là state được xác nhận và snapshot công suất/lịch.

## Sản phẩm và lệnh kiểm tra

| Sản phẩm | Đường dẫn |
|---|---|
| Kiến trúc và ảnh xuất thực tế | [Tài liệu](architecture.md), [Draw.io](architecture/architecture.drawio), [PNG](architecture/architecture.png) |
| Khóa, index, lịch, snapshot và năng lượng | [Mô hình dữ liệu](data-model.md) |
| HTTP | [OpenAPI 3.0](../shared/contracts/openapi.yaml) |
| Event simulator và Device Shadow | [MQTT Contract](../shared/contracts/mqtt.md) |
| Kiểu chia sẻ | [HTTP types](../shared/src/types/openapi.ts), [MQTT types](../shared/src/types/mqtt.ts), [exports](../shared/src/types/index.ts) |

Chạy tại thư mục gốc.

```sh
npm ci
npm run generate:types --workspace @ecoclass/shared
npm run check:contracts --workspace @ecoclass/shared
```

`generate:types` chạy openapi-typescript từ lockfile. `check:contracts` kiểm tra OpenAPI, compile các Schema Object cho fixture runtime, kiểm tra types đã cập nhật và chạy TypeScript. Swagger Parser kiểm tra OpenAPI 3.0 và dereference schema nội bộ. Bộ chuyển đổi tạo JSON Schema Draft 4 trước khi Ajv kiểm tra, nên `nullable`, `oneOf` và `$ref` được xử lý theo đầu vào tương thích. Fixture chỉ kiểm tra cấu trúc; backend tương lai vẫn phải kiểm tra quy tắc cross-field, phân quyền, session và tác dụng nghiệp vụ. [OpenAPI 3.0.3](https://spec.openapis.org/oas/v3.0.3.html) · [Ajv và JSON Schema Draft 4](https://ajv.js.org/json-schema.html#draft-04)

## Quyết định còn mở

| Nội dung | Cần xác nhận trước khi triển khai |
|---|---|
| Retention | Thời hạn lịch sử, idempotency record, dữ liệu demo, artefact Athena và log. |
| Demo tăng tốc | Tốc độ và điều kiện kết thúc; mô phỏng đọc snapshot riêng, ứng dụng không dùng thời gian demo cho timeout ACK. |
| Kỳ báo cáo | Biên tuần, độ dài cửa sổ và giới hạn kích thước/truy vấn CSV theo ngân sách. |
| Hosting và cross-origin | Origin website, phương án CloudFront/OAC, route API và cookie/CORS/CSRF khi tách origin. |
| Thiết bị/phòng | Cần kiểm thử bao nhiêu device entry vừa Shadow và hạn chế xử lý một lệnh nhiều thiết bị. |
| Quyền Lab | SQS, Glue, CloudFront; xác minh với LabRole ở phase triển khai. |
| Cấu hình vận hành | Các trường khác ngoài grace và thời lượng override mặc định cần xác nhận quyền sửa và biên hợp lệ trước khi mở rộng SettingsUpdate. |
