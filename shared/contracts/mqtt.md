# MQTT và Device Shadow Contract

Simulator chạy độc lập và dùng MQTT/TLS trong AWS Mode. Mỗi phòng có một Thing và một classic Shadow. Namespace ứng dụng là `ecoclass/v1/{env}/{scopeKey}/rooms/{roomId}/<channel>`. `scopeKey` là `operating` hoặc `demo/{runId}`; payload mang `scope` đúng REST Contract. `env`, `roomId`, `runId` là từng segment, không chứa wildcard. Thing thuộc env/phòng đã provision, danh tính simulator được giới hạn theo topic/Thing được giao. Phòng của demo là bản mô phỏng có định danh riêng, không ghi vào Shadow của phòng vận hành. Mock Mode có thể dùng cùng định dạng qua adapter local.

## Kênh ứng dụng

| Channel | Chiều | Payload | Ý nghĩa |
|---|---|---|---|
| `heartbeat` | Simulator → IoT Rule | `HeartbeatEvent` | Vòng đời ONLINE, định kỳ mặc định 15 giây; detector lấy `sentAt`/thời điểm nhận thực, sau 60 giây gọi offline fallback. |
| `presence` | Simulator → IoT Rule | `PresenceEvent` | Hiện diện boolean ở `occurredAt`; chỉ từ simulator đúng room/scope. |
| `simulation/commands` | Backend → Simulator | `SimulationCommand` | Đặt hiện diện, bắt đầu hoặc dừng kịch bản với commandId, generation, runId, `expiresAt` thực và `correlationId`. |
| `commands/ack` | Simulator → IoT Rule | `CommandAckEvent` | Kết quả lệnh thiết bị hoặc mô phỏng, status APPLIED/FAILED và mã lỗi khi thất bại. |

MQTT dùng QoS 1 và xử lý ít nhất một lần. Không giữ lệnh ứng dụng bằng retained flag. Khi reconnect, subscribe topic Shadow response/delta và kênh điều khiển được cấp quyền, đọc Shadow bằng `get`, phục hồi high-water mark và phát biểu trạng thái hiện hành/heartbeat. Liveness dùng heartbeat hợp lệ gắn với epoch đang hoạt động; presence chậm không được giả định là sensor online.

## Shadow

Prefix dành riêng `$aws/things/{thingName}/shadow`. ThingName được cấp và ánh xạ một-một đến env/scope/room đã xác định, không suy ra quyền từ tên MQTT do client gửi.

| Hậu tố | Bên sử dụng |
|---|---|
| `/get`, `/get/accepted`, `/get/rejected` | Simulator lấy snapshot ban đầu/kết nối lại; kiểm tra version. |
| `/update`, `/update/accepted`, `/update/rejected` | Backend ghi desired; simulator ghi reported. `accepted` chỉ xác nhận thao tác Shadow, không tự xác nhận thiết bị. |
| `/update/delta` | Simulator nhận projection thay đổi desired; đọc lại bằng get nếu có khoảng trống phiên bản. |
| `/update/documents` | Đồng bộ/quan sát phiên bản Shadow nếu luồng triển khai cần đối chiếu; giới hạn quyền publish/subscribe. |

Desired và reported lưu map `devices` theo deviceId. Desired entry có `state`, `commandId`, `generation`, `attempt`, `expiresAt`, `correlationId`; reported phản ánh các trường tương ứng đã áp dụng và bổ sung `observedAt`. Delta có thể chỉ chứa phần khác biệt; đọc hợp nhất snapshot trước khi áp (hoặc get full state nếu nghi ngờ cũ). Ghi reported bằng update từng phần và version có điều kiện lúc cần; nếu ACK hoặc sự kiện đến trước update/accepted, phía backend giữ ở pending và đối chiếu với reported. Thiết kế giữ dữ liệu chẩn đoán/audit ngoài Shadow. Dọn key đã retire bằng cơ chế null removal và co gọn payload. Dùng snapshot nhỏ, theo dõi bytes UTF-8 của document; mức AWS quy định tối đa 8 KB cho một Shadow state document. Số thiết bị/phòng chưa xác định và cần kiểm chứng với payload thực. [AWS IoT Core quotas](https://docs.aws.amazon.com/general/latest/gr/iot-core.html) · [Shadow MQTT topics](https://docs.aws.amazon.com/iot/latest/developerguide/device-shadow-mqtt.html) · [Shadow service documents](https://docs.aws.amazon.com/iot/latest/developerguide/device-shadow-document.html)

## Định danh và thời gian

- App event mang `schemaVersion=1`, `env`, `scope`, `roomId`, `eventId`, `correlationId`, `streamEpoch`, `sequence`, `occurredAt`, `sentAt`. Backend xác nhận epoch hiện hành theo đăng ký scope/Thing và giữ high-water mark theo luồng. Retry phát lại cùng eventId/sequence. Bỏ bản cũ/trùng, kể cả bản từ epoch đã hết hiệu lực. `sentAt` luôn là thời điểm thực; `occurredAt` là vận hành thực hoặc thời gian mô phỏng theo scope. Lưu riêng thời điểm backend tiếp nhận tin.
- Shadow `version` là số phiên bản của tài liệu AWS, tách khỏi `generation` theo thiết bị và `sequence` theo luồng. Simulator không áp command cũ sau reconnect hoặc sau override mới. Chỉ thực hiện khi command còn hiệu lực và generation hợp lệ; retry cùng generation/command trả lại kết quả nếu đã áp dụng. Backend không phát lệnh thừa khi reported đã xác nhận đúng mục tiêu.
- Chờ ACK với timeout mục tiêu 10 giây mỗi attempt; attempt 0 là lần đầu, 1 và 2 là hai retry. ACK dùng cùng commandId/generation/attempt và eventId mới cho kết quả mới. ACK của lần gửi trước có thể chốt trong lúc retry còn chờ nếu command hiện hành và reported khớp. ACK sau terminal timeout/supersede lưu audit; trạng thái thiết bị vẫn có thể cập nhật từ quan sát mới hợp lệ. REST `ACKNOWLEDGED` chỉ sau đối chiếu; `FAILED` MQTT dẫn tới `ERROR` nếu việc xử lý kết thúc do lỗi. Status kết nối và trạng thái ON/OFF/UNKNOWN tách độc lập.

## Ví dụ payload giả lập

Presence cho topic `ecoclass/v1/lab/demo/run-demo/rooms/demo-a/presence`.

```json
{
  "schemaVersion": 1,
  "env": "lab",
  "scope": "DEMO:run-demo",
  "roomId": "demo-a",
  "eventId": "event-42",
  "correlationId": "trace-42",
  "streamEpoch": "epoch-a",
  "sequence": 42,
  "occurredAt": "2026-12-15T03:15:00Z",
  "sentAt": "2026-12-15T02:30:00Z",
  "kind": "PRESENCE",
  "present": true
}
```

Desired patch cho Shadow của phòng giả lập. Timestamp expiresAt dùng thời gian thực.

```json
{
  "state": {
    "desired": {
      "devices": {
        "lamp-a": {
          "state": "ON",
          "commandId": "command-9",
          "generation": 9,
          "attempt": 0,
          "expiresAt": "2026-12-15T02:30:10Z",
          "correlationId": "trace-42"
        }
      }
    }
  },
  "clientToken": "shadow-update-9"
}
```

ACK sau khi simulator áp dụng và xác nhận cập nhật reported.

```json
{
  "schemaVersion": 1,
  "env": "lab",
  "scope": "DEMO:run-demo",
  "roomId": "demo-a",
  "eventId": "event-43",
  "correlationId": "trace-42",
  "streamEpoch": "epoch-a",
  "sequence": 43,
  "occurredAt": "2026-12-15T03:15:02Z",
  "sentAt": "2026-12-15T02:30:01Z",
  "kind": "COMMAND_ACK",
  "target": "DEVICE",
  "deviceId": "lamp-a",
  "commandId": "command-9",
  "generation": 9,
  "attempt": 0,
  "status": "APPLIED",
  "reported": "ON",
  "shadowVersion": 18
}
```

Tệp [mqtt.ts](../src/types/mqtt.ts) mô tả payload TypeScript cho cả event, simulation command và Shadow patch. Các ví dụ là dữ liệu thiết kế, không phải log của môi trường AWS.
