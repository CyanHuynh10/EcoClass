// Ánh xạ trực tiếp kiểu dữ liệu từ @ecoclass/shared (OpenAPI 3.0) — không định nghĩa trùng contract tại frontend
import type { components, operations } from '@ecoclass/shared';

export type ApiError = components['schemas']['Error'];
export type DataScope = components['schemas']['DataScope'];
export type UtcTimestamp = components['schemas']['UtcTimestamp'];
export type ResourceState = components['schemas']['ResourceState'];
export type DesiredState = components['schemas']['DesiredState'];
export type ConnectionState = components['schemas']['ConnectionState'];
export type CommandStatus = components['schemas']['CommandStatus'];
export type PresenceStatus = components['schemas']['PresenceStatus'];
export type ControlMode = components['schemas']['ControlMode'];
export type DataQuality = components['schemas']['DataQuality'];

export type Classroom = components['schemas']['Classroom'];
export type ClassroomPage = components['schemas']['ClassroomPage'];
export type Device = components['schemas']['Device'];
export type DeviceState = components['schemas']['DeviceState'];
export type RoomStatus = components['schemas']['RoomStatus'];
export type EnergySummary = components['schemas']['EnergySummary'];
export type Dashboard = components['schemas']['Dashboard'];
export type EnergyRow = components['schemas']['EnergyRow'];
export type EnergyResult = components['schemas']['EnergyResult'];
export type Activity = components['schemas']['Activity'];
export type Settings = components['schemas']['Settings'];

export type DashboardQuery = NonNullable<operations['getDashboard']['parameters']['query']>;
export type ClassroomListQuery = NonNullable<operations['listClassrooms']['parameters']['query']>;
