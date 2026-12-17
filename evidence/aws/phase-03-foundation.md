# Minh chứng CLI — AWS Foundation

Bản tóm tắt đã lược định danh từ kết quả AWS CLI thực tế tại us-east-1. Các mốc thời gian lấy từ máy thực thi.

| Kiểm tra | Thời điểm | Kết quả |
|---|---|---|
| STS, LabRole và quyền đọc | 2026-12-15T18:24:36.5219940+07:00 | Tài khoản khớp với Lab; LabRole có trust Lambda. Sáu dịch vụ bắt buộc đều đọc được. CloudFront ListDistributions trả AccessDenied. |
| CloudFormation và S3 | 2026-12-15T18:26:23.8672316+07:00 | Stack lưu trữ CREATE_COMPLETE; HeadBucket thành công; Block Public Access 4/4, SSE-S3 (AES256), BucketOwnerEnforced và tags khớp. |
| CloudFormation và Lambda | 2026-12-15T18:28:22.6333585+07:00 | Stack ứng dụng CREATE_COMPLETE; Lambda Active với nodejs24.x, LabRole và tags đúng cấu hình. |
| Invoke và CloudWatch Logs | 2026-12-15T18:29:00.1727259+07:00 | HTTP 200, payload status=ok, check=s3-head-bucket; tìm thấy log đúng request. |
| Kiểm kê sau chạy | 2026-12-15T18:29:00.1727259+07:00 | 1 bucket, 1 Lambda, 1 nhóm log; 1 gói triển khai chính thức và 0 object kiểm thử. |

[Hướng dẫn tái triển khai và kiểm tra](../../docs/aws-foundation.md)
