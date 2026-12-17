import { HeadBucketCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';

interface FoundationConfig {
  bucketName: string | undefined;
  bucketOwner: string | undefined;
}

const s3 = new S3Client({ maxAttempts: 1 });

export async function checkFoundation(
  config: FoundationConfig,
  checkBucket: (input: HeadBucketCommand) => Promise<unknown>,
): Promise<{ status: 'ok'; check: 's3-head-bucket' }> {
  const { bucketName, bucketOwner } = config;
  if (!bucketName || !/^ecoclass-[a-z0-9][a-z0-9-]*$/.test(bucketName) ||
      !bucketOwner || !/^\d{12}$/.test(bucketOwner)) {
    console.error(JSON.stringify({ event: 'foundation_check_failed', reason: 'invalid_configuration' }));
    throw new Error('Foundation health check configuration is invalid.');
  }

  try {
    await checkBucket(new HeadBucketCommand({ Bucket: bucketName, ExpectedBucketOwner: bucketOwner }));
  } catch (error) {
    console.error(JSON.stringify({
      event: 'foundation_check_failed',
      reason: 's3_head_bucket_failed',
      httpStatus: error instanceof S3ServiceException ? error.$metadata.httpStatusCode : undefined,
    }));
    throw new Error('Foundation S3 access check failed.');
  }

  console.info(JSON.stringify({ event: 'foundation_check_succeeded', check: 's3-head-bucket' }));
  return { status: 'ok', check: 's3-head-bucket' };
}

export function handler() {
  return checkFoundation({
    bucketName: process.env.FOUNDATION_BUCKET_NAME,
    bucketOwner: process.env.FOUNDATION_BUCKET_OWNER,
  }, (command) => s3.send(command, { abortSignal: AbortSignal.timeout(5000) }));
}
