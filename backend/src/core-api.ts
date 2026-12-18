import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv, { type ValidateFunction } from 'ajv-draft-04';
import addFormats from 'ajv-formats';
import type { components } from '../../shared/src/types/openapi.js';
import type { CoreService } from './core-service.js';
import { CoreError } from './core-store.js';

type Schemas = components['schemas'];
type HeaderMap = Record<string, string | undefined>;
type Query = {
  scope?: string; limit?: number; cursor?: string; roomId?: string; expectedRevision?: number;
  from?: string; to?: string;
};
type Event = {
  httpMethod: string;
  path: string;
  pathParameters?: HeaderMap | null;
  headers?: HeaderMap | null;
  multiValueHeaders?: Record<string, string[]> | null;
  queryStringParameters?: HeaderMap | null;
  multiValueQueryStringParameters?: Record<string, string[]> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
};
type Result = { statusCode: number; headers: Record<string, string>; body: string };
type Reply = { data?: unknown; rawBody?: string; headers?: Record<string, string> };
type AuthOperation = 'login' | 'getSession' | 'logout';
type Identity = {
  authorize(headers: HeaderMap, method: string): Promise<string>;
  handle(operation: AuthOperation, headers: HeaderMap, correlationId: string, body: unknown): Promise<Reply>;
};
type Schema = Record<string, unknown>;
type Operation = {
  operationId: string; route: string; method: string; body?: Schema;
  parameters: { location: string; name: string; required: boolean; schema: Schema }[];
  responses: Record<string, Schema | null>;
};

const ajv = new Ajv({ strictRequired: true });
addFormats(ajv);

function compileOperation(definition: Operation) {
  const names: string[] = [];
  const route = definition.route.replace(/\{([^}]+)\}/g, (_match, name) => {
    names.push(name);
    return '([^/]+)';
  });
  return {
    ...definition,
    names,
    pathPattern: new RegExp(`^${route}$`),
    validateBody: definition.body && ajv.compile(definition.body),
    parameters: definition.parameters.map((parameter) => ({ ...parameter, validate: ajv.compile(parameter.schema) })),
    output: Object.fromEntries(Object.entries(definition.responses).map(([status, schema]) =>
      [status, schema && ajv.compile(schema)])),
  };
}

function validate(validator: ValidateFunction, value: unknown, message: string) {
  if (!validator(value)) throw new CoreError(400, 'INVALID_REQUEST', message);
}

function parseBody(event: Event, headers: HeaderMap, validator?: ValidateFunction): unknown {
  if (!validator) return undefined;
  try {
    if (headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw new Error();
    const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : event.body ?? '';
    const body: unknown = JSON.parse(raw);
    validate(validator, body, 'JSON không khớp cấu trúc yêu cầu.');
    return body;
  } catch {
    throw new CoreError(400, 'INVALID_REQUEST', 'Cần gửi JSON hợp lệ theo API Contract.');
  }
}

function isAuthOperation(operation: string): operation is AuthOperation {
  return operation === 'login' || operation === 'getSession' || operation === 'logout';
}

function requestHeaders(event: Event): HeaderMap {
  const headers: HeaderMap = Object.create(null);
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    const key = name.toLowerCase();
    if (Object.hasOwn(headers, key)) throw new CoreError(400, 'INVALID_REQUEST', 'Header bị lặp.');
    headers[key] = value;
  }
  for (const [name, values] of Object.entries(event.multiValueHeaders ?? {})) {
    const key = name.toLowerCase();
    if (['origin', 'cookie', 'x-csrf-token', 'idempotency-key', 'content-type'].includes(key)
      && values.length !== 1) throw new CoreError(400, 'INVALID_REQUEST', 'Header bị lặp.');
    if (values.length === 1) headers[key] = values[0];
  }
  return headers;
}

async function handleOperation(
  service: CoreService, operation: string, actor: string, token: string,
  path: Record<string, string>, query: Query, body: unknown, correlationId: string,
): Promise<unknown> {
  const { roomId, deviceId, scheduleId } = path;
  switch (operation) {
    case 'listClassrooms': return service.listClassrooms(query);
    case 'getDashboard': return service.getDashboard(query, correlationId);
    case 'getClassroom': return service.getClassroom(roomId, query.scope);
    case 'getRoomStatus': return service.getRoomStatus(roomId, query.scope);
    case 'getSettings': return service.getSettings();
    case 'updateSettings': return service.updateSettings(body as Schemas['SettingsUpdate']);
    case 'listActivity': return service.listActivity(query, false);
    case 'listAlerts': return service.listActivity(query, true);
    case 'listScenarios': return service.listScenarios(query);
    case 'startSimulation': return service.startDemo(body as Schemas['SimulationStart'], actor, token, correlationId);
    case 'getSimulationRun': return service.getDemo(path.runId);
    case 'stopSimulationRun': return service.updateDemo(path.runId, undefined, actor, token, correlationId);
    case 'setSimulationPresence':
      return service.updateDemo(path.runId, body as Schemas['SimulationPresence'], actor, token, correlationId);
    case 'getCommand': return service.getCommand(path.commandId, query.scope);
    case 'createRoomOverride':
    case 'createDeviceOverride':
    case 'cancelRoomOverride':
    case 'cancelDeviceOverride':
      return service.changeOverride(roomId, deviceId, body as Schemas['OverrideWrite'] | Schemas['OverrideCancel'],
        actor, token, correlationId);
    case 'createClassroom': return service.createClassroom(body as Schemas['RoomWrite'], actor, token);
    case 'updateClassroom': return service.updateClassroom(roomId, body as Schemas['RoomUpdate']);
    case 'retireClassroom': await service.retireClassroom(roomId, query.expectedRevision!); return;
    case 'listDevices': return service.listDevices(roomId, query);
    case 'getDevice': return service.getDevice(roomId, deviceId, query.scope);
    case 'createDevice': return service.createDevice(roomId, body as Schemas['DeviceWrite'], actor, token);
    case 'updateDevice': return service.updateDevice(roomId, deviceId, body as Schemas['DeviceUpdate']);
    case 'retireDevice': await service.retireDevice(roomId, deviceId, query.expectedRevision!); return;
    case 'listSchedules': return service.listSchedules(query);
    case 'getSchedule': return service.getSchedule(roomId, scheduleId, query.scope);
    case 'createSchedule': return service.createSchedule(roomId, body as Schemas['ScheduleWrite'], actor, token);
    case 'updateSchedule': return service.updateSchedule(roomId, scheduleId, body as Schemas['ScheduleUpdate']);
    case 'cancelSchedule': await service.cancelSchedule(roomId, scheduleId, query.expectedRevision!); return;
    case 'createEnergyReport':
      return service.createEnergyReport(body as Schemas['ReportQuery'], actor, token, correlationId);
    case 'getEnergyReportJob': return service.getEnergyReportJob(path.jobId, query.scope);
    case 'getEnergyResult': return service.getEnergyResult(path.jobId, query, correlationId);
    default: throw new Error('Unexpected operation');
  }
}

function response(statusCode: number, correlationId: string, { data, rawBody, headers }: Reply = {}): Result {
  const hasRaw = rawBody !== undefined;
  return {
    statusCode,
    headers: {
      'Cache-Control': 'no-store',
      'X-Correlation-Id': correlationId,
      ...(hasRaw ? {} : data === undefined ? {} : { 'Content-Type': 'application/json; charset=utf-8' }),
      ...headers,
    },
    body: hasRaw ? rawBody : data === undefined ? '' : JSON.stringify(data),
  };
}

export function createCoreApi(
  service: CoreService,
  identity: Identity,
  scheduleChanged?: (roomId: string, correlationId: string, scope?: string) => Promise<void>,
) {
  const definitions = JSON.parse(readFileSync(join(__dirname, 'core-contract.json'), 'utf8')) as Operation[];
  const operations = definitions.map(compileOperation);
  return async (event: Event): Promise<Result> => {
    const correlationId = randomUUID();
    try {
      const matched = operations.find((operation) =>
        operation.method === event.httpMethod && operation.pathPattern.test(event.path));
      if (!matched) throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy API.');
      const parameters = matched.pathPattern.exec(event.path)!.slice(1);
      const path = Object.fromEntries(matched.names.map((name, index) =>
        [name, event.pathParameters?.[name] ?? parameters[index]]));
      const headers = requestHeaders(event);
      const query: Record<string, string | number> = {};
      const authOperation = isAuthOperation(matched.operationId);
      const actor = authOperation ? undefined : await identity.authorize(headers, matched.method);
      for (const parameter of matched.parameters) {
        const { name, location, schema } = parameter;
        const raw = location === 'header' ? headers[name.toLowerCase()]
          : location === 'path' ? path[name] : event.queryStringParameters?.[name];
        if (location === 'query' && (event.multiValueQueryStringParameters?.[name]?.length ?? 0) > 1) {
          throw new CoreError(400, 'INVALID_REQUEST', 'Tham số truy vấn bị lặp.');
        }
        if (raw === undefined && !parameter.required) continue;
        const value = schema.type === 'integer' && raw && /^[0-9]+$/.test(raw) ? Number(raw) : raw;
        validate(parameter.validate, value, `Tham số ${name} không hợp lệ.`);
        if (typeof value === 'number' && !Number.isSafeInteger(value)) {
          throw new CoreError(400, 'INVALID_REQUEST', `Tham số ${name} vượt giới hạn số nguyên.`);
        }
        if (location === 'query') query[name] = value!;
      }
      const body = parseBody(event, headers, matched.validateBody);
      let reply: Reply;
      if (isAuthOperation(matched.operationId)) {
        reply = await identity.handle(matched.operationId, headers, correlationId, body);
      } else if (matched.operationId === 'downloadEnergyCsv') {
        const { csv, filename } = await service.downloadEnergyCsv(path.jobId, query.scope as string | undefined);
        reply = {
          rawBody: csv,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${filename}"`,
          },
        };
      } else {
        reply = { data: await handleOperation(service, matched.operationId, actor!, headers['idempotency-key']!, path, query, body, correlationId) };
      }
      const status = Number(Object.keys(matched.output).find((value) => value.startsWith('2')));
      const output = matched.output[status];
      if (output && !output(reply.data)) throw new Error('Response violates contract');
      if (matched.operationId === 'createEnergyReport' && status === 202) {
        reply.headers = { ...reply.headers, Location: `/api/v1/energy/reports/${(reply.data as Schemas['ReportJob']).jobId}` };
      }
      const override = matched.operationId.endsWith('Override');
      if (override && status === 202) {
        reply.headers = { ...reply.headers, Location: `/api/v1/control/commands/${(reply.data as Schemas['Command']).commandId}` };
      }
      if (status === 202 && ['startSimulation', 'stopSimulationRun', 'setSimulationPresence'].includes(matched.operationId)) {
        const run = reply.data as Schemas['SimulationRun'];
        reply.headers = { ...reply.headers, Location: `/api/v1/simulation/runs/${run.runId}` };
        if (scheduleChanged && matched.operationId !== 'startSimulation') {
          const rooms = matched.operationId === 'setSimulationPresence'
            ? [(body as Schemas['SimulationPresence']).roomId] : run.rooms.map(({ roomId }) => roomId);
          const notified = await Promise.allSettled(rooms.map((roomId) => scheduleChanged(roomId, correlationId, run.scope)));
          if (notified.some(({ status }) => status === 'rejected')) {
            console.warn(JSON.stringify({ event: 'demo_notification_failed', correlationId }));
          }
        }
      }
      if (scheduleChanged && (override || ['createSchedule', 'updateSchedule', 'cancelSchedule'].includes(matched.operationId))) {
        try {
          await scheduleChanged(path.roomId, correlationId, override ? (reply.data as Schemas['Command']).scope : undefined);
        } catch (error) {
          // EventBridge vẫn đánh giá theo phút nếu thông báo trực tiếp gặp lỗi.
          console.warn(JSON.stringify({ event: 'schedule_change_notification_failed', correlationId,
            errorType: error instanceof Error ? error.name : 'UnknownError',
          }));
        }
      }
      return response(status, correlationId, reply);
    } catch (error) {
      if (error instanceof CoreError) {
        return response(error.status, correlationId, { data: { code: error.code, message: error.message, correlationId } });
      }
      const errorType = error instanceof Error ? error.name : 'UnknownError';
      console.error(JSON.stringify({ event: 'core_request_failed', correlationId,
        errorType }));
      if (['TimeoutError', 'ThrottlingException', 'ProvisionedThroughputExceededException',
        'RequestLimitExceeded', 'ServiceUnavailable'].includes(errorType)) {
        return response(503, correlationId, {
          data: { code: 'UNAVAILABLE', message: 'Dịch vụ dữ liệu tạm thời không khả dụng.', correlationId },
        });
      }
      return response(500, correlationId, {
        data: { code: 'INTERNAL_ERROR', message: 'Không thể xử lý yêu cầu.', correlationId },
      });
    }
  };
}
