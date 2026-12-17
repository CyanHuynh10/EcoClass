# Nền tảng AWS cho EcoClass

Phase 03 cung cấp template triển khai và Lambda health check trên Learner Lab. Xác minh phiên và đúng tài khoản trước khi thao tác. Region của quy trình này là `us-east-1`. Các ví dụ gọi AWS phải chạy trong phiên Lab đã mở.

## Thành phần

| Stack | Tài nguyên | Template |
|---|---|---|
| `ecoclass-foundation-storage` | Một bucket private, Block Public Access đầy đủ, Bucket owner enforced, SSE-S3 | [storage.yaml](../infrastructure/storage.yaml) |
| `ecoclass-foundation` | Lambda Node.js 24, nhóm log CloudWatch, execution role LabRole hiện có | [template.yaml](../infrastructure/template.yaml) |

Dùng một bucket với các prefix `energy/`, `query-results/` và `_deployment/ecoclass-foundation/`. Tạo stack lưu trữ trước để SAM dùng ngay bucket riêng của dự án khi đóng gói. Hàm chỉ chạy khi được invoke, không có endpoint hoặc trigger định kỳ. Template gắn `Project=EcoClass` và `Owner=HuynhTruong-24110064`, giữ mặc định lưu trữ và chưa áp dụng lifecycle nghiệp vụ. [CloudFormation S3 Bucket](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-s3-bucket.html) · [Lambda Node.js](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html)

Lambda gọi `HeadBucket` có expected owner từ `AWS::AccountId`. Thao tác cần quyền `s3:ListBucket` trên bucket dự án; không tạo object test. Thành công trả `{"status":"ok","check":"s3-head-bucket"}`. Lỗi cấu hình hoặc S3 khiến invoke thất bại, log chỉ ghi loại lỗi và mã HTTP nếu có. ARN LabRole cùng tài khoản và partition được dựng từ tên/path LabRole có sẵn. SAM nhận `Role` tường minh, tránh tạo role ngầm. [HeadBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadBucket.html) · [Tài nguyên SAM tạo cho Lambda](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-specification-generated-resources-function.html)

## Kiểm tra và build local

Cần Node.js 24, npm 11, AWS CLI v2, AWS SAM CLI và cfn-lint. Chạy tại thư mục gốc.

```powershell
npm ci
npm run test:foundation --workspace @ecoclass/backend
cfn-lint --regions us-east-1 --template infrastructure/storage.yaml infrastructure/template.yaml
sam build --template-file infrastructure/template.yaml
```

Lệnh test chạy TypeScript, esbuild và các ca gọi với S3 stub, gồm thành công, cấu hình sai và S3 từ chối. esbuild đóng gói SDK theo lockfile tại `backend/dist/`. SAM lấy bundle đã build qua `CodeUri`, với `SkipBuild` để không cài lại dependency từ một thư mục con. Kết quả local không xác nhận IAM, mạng hay runtime AWS. [SAM build với tài nguyên prebuilt](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/serverless-sam-cli-using-build.html)

## Chuẩn bị Learner Lab

1. Trong Workbench chọn **Start Lab**. Khi Lab sẵn sàng, chọn **AWS Details → AWS CLI**. Lưu credentials tạm ở `%USERPROFILE%\.aws\credentials` dưới profile `[ecoclass-lab]`. Giữ nguyên phiên và sửa profile khi Lab cấp token mới. Khi thu minh chứng, tắt `--debug` và giữ credentials ngoài repo.
2. Đọc Account ID trong AWS Details và xác nhận STS. Sau đó lấy chính xác ARN LabRole, kiểm tra trust có Lambda. Chỉ coi `iam:PassRole` và quyền tạo Lambda đã được xác minh khi stack dùng được role thực tế.
3. Dùng Console hoặc phép thử đọc trong bảng bên dưới để kiểm kê nền. Kiểm tra stack/tên chọn dùng, tránh thao tác trên bucket hoặc stack không có tag EcoClass. Nếu một quyền cần thiết bị từ chối, ghi nguyên nhân và dừng phần phụ thuộc. [AWS CLI profile và credentials](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html)

```powershell
$awsArgs = @('--profile', 'ecoclass-lab', '--region', 'us-east-1', '--no-cli-pager')
$expectedAccount = Read-Host 'Account ID từ AWS Details'
$account = aws sts get-caller-identity @awsArgs --query Account --output text
if ($LASTEXITCODE -ne 0 -or $account -ne $expectedAccount) { throw 'Phiên Lab hoặc tài khoản không khớp' }

$roleArn = aws iam get-role @awsArgs --role-name LabRole --query Role.Arn --output text
if ($LASTEXITCODE -ne 0 -or $roleArn -notlike "arn:aws:iam::${account}:role/*") { throw 'Chưa xác minh LabRole' }
$rolePath = ($roleArn -split ':role/', 2)[1]
aws iam get-role @awsArgs --role-name LabRole --query Role.AssumeRolePolicyDocument
```

| Dịch vụ | Phép thử chỉ đọc gợi ý |
|---|---|
| IoT Core | `aws iot list-things` |
| Lambda | `aws lambda list-functions` |
| DynamoDB | `aws dynamodb list-tables` |
| EventBridge | `aws events list-rules` |
| S3 | `aws s3api list-buckets`; sau deploy dùng `head-bucket` riêng cho bucket EcoClass |
| Athena | `aws athena list-work-groups` |
| API Gateway REST | `aws apigateway get-rest-apis` |
| CloudWatch | `aws cloudwatch describe-alarms` và `aws logs describe-log-groups --log-group-name-prefix /aws/lambda/` |
| CloudFormation/SAM | `aws cloudformation list-stacks`; kiểm tra change set phía server |
| SQS | `aws sqs list-queues` |
| Glue | `aws glue get-databases` |
| CloudFront (toàn cầu) | `aws cloudfront list-distributions` |

Thêm profile đã chọn, `--region us-east-1` và giới hạn phân trang hợp lệ cho mỗi lệnh. Tách các trạng thái: đọc đã kiểm tra, ghi đã kiểm tra bằng hành động thật, AccessDenied hoặc chưa xác minh. Phép thử đọc không chứng minh quyền triển khai.

## Triển khai bằng change set

Đặt `$bucket` thành tên mới duy nhất toàn cục, bắt đầu bằng `ecoclass-`. Dùng đúng file sau khi build. Hai khối lệnh chuẩn bị change set phải chạy lần lượt.

```powershell
$storageStack = 'ecoclass-foundation-storage'
$appStack = 'ecoclass-foundation'
$bucket = Read-Host 'Tên bucket EcoClass'
aws cloudformation deploy @awsArgs --template-file infrastructure/storage.yaml --stack-name $storageStack --parameter-overrides "FoundationBucketName=$bucket" --no-execute-changeset
```

Đọc lệnh `execute-change-set` được trả về. Chạy `aws cloudformation describe-change-set @awsArgs --change-set-name <change-set-id>`, kiểm tra stack lưu trữ chỉ có `FoundationBucket` loại `AWS::S3::Bucket` và đúng tên. Sau đó chạy lệnh execute được in với cùng profile/region. Chờ trạng thái CREATE_COMPLETE hoặc UPDATE_COMPLETE trước khi đóng gói. [Kiểm tra change set trước khi thực thi](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/validate-stack-deployments.html)

```powershell
sam package --template-file .aws-sam/build/template.yaml --output-template-file .aws-sam/foundation.packaged.yaml --s3-bucket $bucket --s3-prefix _deployment/ecoclass-foundation --profile ecoclass-lab --region us-east-1
aws cloudformation deploy @awsArgs --template-file .aws-sam/foundation.packaged.yaml --stack-name $appStack --parameter-overrides "FoundationBucketName=$bucket" "LabRolePath=$rolePath" --no-execute-changeset
```

Chỉ thực thi app change set nếu nó giới hạn ở Lambda và nhóm log của EcoClass, dùng LabRole đã xác minh, không thay thế tài nguyên ngoài dự kiến và không tạo role. Dùng lại stack và bucket hiện hành nếu tên, tag, vùng và quyền sở hữu đã được xác minh.

## Nghiệm thu trên AWS

```powershell
aws cloudformation list-stack-resources @awsArgs --stack-name $storageStack
aws cloudformation list-stack-resources @awsArgs --stack-name $appStack
aws s3api head-bucket @awsArgs --bucket $bucket --expected-bucket-owner $account
aws s3api get-public-access-block @awsArgs --bucket $bucket --expected-bucket-owner $account
aws s3api get-bucket-encryption @awsArgs --bucket $bucket --expected-bucket-owner $account
aws s3api get-bucket-tagging @awsArgs --bucket $bucket --expected-bucket-owner $account

$functionName = "$appStack-health"
aws lambda get-function-configuration @awsArgs --function-name $functionName --query '{Function:FunctionName,Role:Role,Runtime:Runtime,State:State}'
aws lambda invoke @awsArgs --function-name $functionName --query '{StatusCode:StatusCode,FunctionError:FunctionError}' .aws-sam/foundation-response.json
Get-Content -LiteralPath .aws-sam/foundation-response.json
aws logs tail @awsArgs "/aws/lambda/$functionName" --since 10m
```

Chỉ xác nhận thành công khi invoke không có `FunctionError`, response đúng `s3-head-bucket`, log tương ứng và cấu hình role/runtime đã xác minh. Đọc tags Lambda bằng `lambda list-tags` với ARN function lấy từ AWS. Chỉ chụp kết quả/lệnh không có credentials; tránh màn hình AWS Details ở phần chứa credential.

| Minh chứng cần chụp | Màn hình thực tế |
|---|---|
| Lab và vùng | Workbench đang chạy, Console hiển thị Account ID và us-east-1, hoặc `sts get-caller-identity` với dòng region và thời gian Terminal. |
| LabRole | IAM → Roles → LabRole, trust policy của Lambda; hoặc `get-role` chỉ hiển thị role và trust. |
| Hạ tầng | CloudFormation → Stacks → từng stack EcoClass → Overview, Resources, Outputs với trạng thái COMPLETE. |
| S3 | Bucket EcoClass → Properties để xem SSE-S3 và tags; Permissions để xem Block Public Access. |
| Lambda và log | Lambda → Configuration: runtime, execution role; Test/CLI invoke: status và payload; CloudWatch Logs: group và entry tương ứng. |
| Cleanup và chi phí | Xác minh object thử nghiệm đã dọn nếu có, trạng thái stack chính thức và số dư Lab hiển thị theo ngày giờ thực. |

Giữ ảnh đầy đủ Account ID, Region và thời gian trong thư mục `evidence/private/` local đã được Git ignore. Chỉ chọn bản đã che thông tin không cần công khai để dùng trong `evidence/`. Ghi hiện trạng dưới đây khi có thao tác thật.

- **Quyền và triển khai** — Lần kiểm tra AWS thực tế ngày 15/12/2026 đã xác minh STS, LabRole, quyền đọc sáu dịch vụ bắt buộc, hai stack CREATE_COMPLETE, cấu hình bucket và invoke Lambda. CloudFront ListDistributions bị từ chối. Lượt triển khai dùng AWS CLI v2.44.0 và `aws cloudformation package` để đóng gói cùng CodeUri vào bucket EcoClass. [Minh chứng CLI đã lược định danh](../evidence/aws/phase-03-foundation.md)
- **Chi phí** — Learner Lab cấp ngân sách 50 USD theo cấu hình dự án. Chi phí phụ thuộc vào lưu trữ S3/gói SAM, số lần invoke và log. Chỉ báo số dư hoặc mức sử dụng khi đã quan sát trong Workbench.

## Dọn dẹp

`HeadBucket` không tạo object test. File cục bộ `.aws-sam/`, bundle `backend/dist/` và dependencies có thể tái tạo từ lockfile. Giữ gói SAM còn được dùng tại prefix deployment. Khi được phép tháo dỡ, đối chiếu tags/tài khoản và kiểm tra phụ thuộc của ứng dụng, xóa stack Lambda trước, rồi liệt kê dữ liệu còn lại của bucket. Chỉ xóa đúng object EcoClass đã được phép dọn trước khi xóa stack lưu trữ; CloudFormation sẽ không xóa bucket còn object. Giữ dữ liệu nghiệp vụ đã phát sinh và tài nguyên nền của Lab theo quy định.
