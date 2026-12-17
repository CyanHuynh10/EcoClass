const assert = require('node:assert/strict');
const test = require('node:test');
const { checkFoundation } = require('../dist/foundation-health.js');

const config = { bucketName: 'ecoclass-foundation-example', bucketOwner: '000000000000' };

test('returns success only after a read-only bucket check for the expected owner', async () => {
  let input;
  const result = await checkFoundation(config, async (command) => {
    input = command.input;
  });
  assert.deepEqual(input, { Bucket: config.bucketName, ExpectedBucketOwner: config.bucketOwner });
  assert.deepEqual(result, { status: 'ok', check: 's3-head-bucket' });
});

test('fails before sending a request when the bucket configuration is invalid', async () => {
  let requested = false;
  await assert.rejects(checkFoundation({ ...config, bucketName: 'another-project' }, async () => {
    requested = true;
  }), /configuration is invalid/);
  assert.equal(requested, false);
});

test('propagates a safe failure when S3 denies the check', async () => {
  await assert.rejects(checkFoundation(config, async () => {
    throw new Error('raw SDK diagnostic');
  }), { message: 'Foundation S3 access check failed.' });
});
