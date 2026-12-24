// Ánh xạ trực tiếp kiểu dữ liệu từ @ecoclass/shared (OpenAPI 3.0) — không định nghĩa trùng contract tại frontend
import type { components, operations } from '@ecoclass/shared';

export type OpenApiOperationId = keyof operations;

export type ApiError = components['schemas']['Error'];
export type Acknowledged = components['schemas']['Acknowledged'];
export type LoginRequest = components['schemas']['LoginRequest'];
export type Session = components['schemas']['Session'];

export type DataScope = components['schemas']['DataScope'];
export type UtcTimestamp = components['schemas']['UtcTimestamp'];
export type ResourceState = components['schemas']['ResourceState'];
export type DesiredState = components['schemas']['DesiredState'];
export type ConnectionState = components['schemas']['ConnectionState'];
export type CommandStatus = components['schemas']['CommandStatus'];
export type PresenceStatus = components['schemas']['PresenceStatus'];
export type ControlMode = components['schemas']['ControlMode'];
export type DataQuality = components['schemas']['DataQuality'];

export type RoomWrite = components['schemas']['RoomWrite'];
export type RoomUpdate = components['schemas']['RoomUpdate'];
export type Classroom = components['schemas']['Classroom'];
export type ClassroomPage = components['schemas']['ClassroomPage'];

export type DeviceWrite = components['schemas']['DeviceWrite'];
export type DeviceUpdate = components['schemas']['DeviceUpdate'];
export type Device = components['schemas']['Device'];
export type DevicePage = components['schemas']['DevicePage'];
export type DeviceState = components['schemas']['DeviceState'];
export type RoomStatus = components['schemas']['RoomStatus'];
export type Dashboard = components['schemas']['Dashboard'];

export type OneTimeSchedule = components['schemas']['OneTimeSchedule'];
export type WeeklySchedule = components['schemas']['WeeklySchedule'];
export type ScheduleWrite = components['schemas']['ScheduleWrite'];
export type ScheduleUpdate = components['schemas']['ScheduleUpdate'];
export type Schedule = components['schemas']['Schedule'];
export type SchedulePage = components['schemas']['SchedulePage'];
export type Weekday = WeeklySchedule['weekdays'][number];

export type OverrideWrite = components['schemas']['OverrideWrite'];
export type OverrideCancel = components['schemas']['OverrideCancel'];
export type DeviceCommand = components['schemas']['DeviceCommand'];
export type Command = components['schemas']['Command'];

export type EnergySummary = components['schemas']['EnergySummary'];
export type ReportQuery = components['schemas']['ReportQuery'];
export type ReportGranularity = ReportQuery['granularity'];
export type ReportJob = components['schemas']['ReportJob'];
export type EnergyRow = components['schemas']['EnergyRow'];
export type EnergyResult = components['schemas']['EnergyResult'];

export type Activity = components['schemas']['Activity'];
export type ActivityPage = components['schemas']['ActivityPage'];
export type ActivityCategory = Activity['category'];
export type ActivitySeverity = Activity['severity'];

export type Scenario = components['schemas']['Scenario'];
export type ScenarioPage = components['schemas']['ScenarioPage'];
export type SimulationStart = components['schemas']['SimulationStart'];
export type SimulationRun = components['schemas']['SimulationRun'];
export type SimulationPresence = components['schemas']['SimulationPresence'];

export type Settings = components['schemas']['Settings'];
export type SettingsUpdate = components['schemas']['SettingsUpdate'];

// Kiểu tham số truy vấn lấy trực tiếp từ operations OpenAPI
export type DashboardQuery = NonNullable<operations['getDashboard']['parameters']['query']>;
export type ClassroomListQuery = NonNullable<operations['listClassrooms']['parameters']['query']>;
export type DeviceListQuery = NonNullable<operations['listDevices']['parameters']['query']>;
export type ScheduleListQuery = NonNullable<operations['listSchedules']['parameters']['query']>;
export type EnergyResultQuery = NonNullable<operations['getEnergyResult']['parameters']['query']>;
export type ActivityListQuery = NonNullable<operations['listActivity']['parameters']['query']>;
export type AlertListQuery = NonNullable<operations['listAlerts']['parameters']['query']>;
export type ScenarioListQuery = NonNullable<operations['listScenarios']['parameters']['query']>;
