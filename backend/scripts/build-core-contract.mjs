import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';
import { fromSchema } from '@openapi-contrib/openapi-schema-to-json-schema';

const contract = new URL('../../shared/contracts/openapi.yaml', import.meta.url);
const specification = await SwaggerParser.validate(fileURLToPath(contract), {
  resolve: { external: false },
});
const paths = new Map([
  ['/auth/login', ['post']],
  ['/auth/session', ['get']],
  ['/auth/logout', ['post']],
  ['/dashboard', ['get']],
  ['/classrooms', ['get', 'post']],
  ['/classrooms/{roomId}', ['get', 'put', 'delete']],
  ['/classrooms/{roomId}/status', ['get']],
  ['/classrooms/{roomId}/devices', ['get', 'post']],
  ['/classrooms/{roomId}/devices/{deviceId}', ['get', 'put', 'delete']],
  ['/schedules', ['get']],
  ['/classrooms/{roomId}/schedules', ['post']],
  ['/classrooms/{roomId}/schedules/{scheduleId}', ['get', 'put', 'delete']],
  ['/settings', ['get', 'patch']],
  ['/activity', ['get']],
  ['/activity/alerts', ['get']],
  ['/control/commands/{commandId}', ['get']],
  ['/control/rooms/{roomId}/overrides', ['post']],
  ['/control/rooms/{roomId}/override-cancellations', ['post']],
  ['/control/rooms/{roomId}/devices/{deviceId}/overrides', ['post']],
  ['/control/rooms/{roomId}/devices/{deviceId}/override-cancellations', ['post']],
  ['/energy/reports', ['post']],
  ['/energy/reports/{jobId}', ['get']],
  ['/energy/reports/{jobId}/result', ['get']],
  ['/energy/reports/{jobId}/csv', ['get']],
  ['/simulation/scenarios', ['get']],
  ['/simulation/runs', ['post']],
  ['/simulation/runs/{runId}', ['get']],
  ['/simulation/runs/{runId}/stop', ['post']],
  ['/simulation/runs/{runId}/presence', ['put']],
]);

function schema(source) {
  return source && fromSchema(source);
}

const operations = [];
for (const [path, methods] of paths) {
  for (const method of methods) {
    const operation = specification.paths[path][method];
    operations.push({
      operationId: operation.operationId,
      route: specification.servers[0].url + path,
      method: method.toUpperCase(),
      parameters: (operation.parameters ?? []).map((parameter) => ({
        location: parameter.in,
        name: parameter.name,
        required: parameter.required ?? false,
        schema: schema(parameter.schema),
      })),
      body: schema(operation.requestBody?.content['application/json']?.schema),
      responses: Object.fromEntries(Object.entries(operation.responses).map(([status, response]) =>
        [status, schema(response.content?.['application/json']?.schema) ?? null])),
    });
  }
}

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/core-contract.json', import.meta.url), JSON.stringify(operations));
