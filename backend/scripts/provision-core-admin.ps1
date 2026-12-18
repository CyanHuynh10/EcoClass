param(
  [Parameter(Mandatory)]
  [ValidatePattern('^ecoclass-core-data-SystemConfig-[A-Za-z0-9-]+$')]
  [string] $Table,
  [ValidatePattern('^[a-z0-9-]+$')]
  [string] $Environment = 'operating'
)

$ErrorActionPreference = 'Stop'
$expectedAccount = Read-Host 'Account ID hiển thị trong AWS Details'
if ($expectedAccount -notmatch '^\d{12}$') { throw 'Account ID không hợp lệ.' }
$account = aws sts get-caller-identity --profile ecoclass-lab --region us-east-1 --query Account --output text
if ($LASTEXITCODE -ne 0 -or $account -ne $expectedAccount) {
  throw 'Không xác minh được tài khoản Learner Lab.'
}
$username = Read-Host 'Tên đăng nhập quản trị viên'
$password = Read-Host 'Mật khẩu quản trị viên' -AsSecureString
$env:AWS_PROFILE = 'ecoclass-lab'
$env:AWS_REGION = 'us-east-1'
$entry = Join-Path $PSScriptRoot '../dist/provision-core-admin.js'
try {
  @{ username = $username; password = [System.Net.NetworkCredential]::new('', $password).Password } |
    ConvertTo-Json -Compress |
    node $entry $Environment $Table
  if ($LASTEXITCODE -ne 0) { throw 'Provisioning chưa hoàn thành.' }
} finally {
  $password.Dispose()
}
