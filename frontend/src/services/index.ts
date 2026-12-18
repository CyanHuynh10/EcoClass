import { runtimeConfig, type FrontendRuntimeConfig } from '../config/env';
import type { EcoClassApiAdapter } from './apiAdapter';
import { AwsApiAdapter } from './awsAdapter';
import { MockApiAdapter, type MockAdapterOptions } from './mockAdapter';

export { AdapterError } from './apiAdapter';
export type { EcoClassApiAdapter, MockScenarioId } from './apiAdapter';
export { AwsApiAdapter } from './awsAdapter';
export { MockApiAdapter } from './mockAdapter';
export { MOCK_SCENARIO_OPTIONS } from './mockFixtures';

/**
 * Tạo adapter dựa trên cấu hình môi trường tách biệt.
 * Khi apiMode === 'aws', luôn trả về AwsApiAdapter (không tự fallback sang MockApiAdapter).
 */
export function createApiAdapter(
  config: FrontendRuntimeConfig = runtimeConfig,
  mockOptions?: MockAdapterOptions,
): EcoClassApiAdapter {
  if (config.apiMode === 'aws') {
    return new AwsApiAdapter({ baseUrl: config.apiBaseUrl });
  }
  return new MockApiAdapter(mockOptions);
}
