import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';
import { fromSchema } from '@openapi-contrib/openapi-schema-to-json-schema';
import Ajv from 'ajv-draft-04';
import addFormats from 'ajv-formats';

const contractPath = fileURLToPath(new URL('../contracts/openapi.yaml', import.meta.url));
const specification = await SwaggerParser.validate(contractPath, { resolve: { external: false } });
assert.match(specification.openapi, /^3\.0\./);
assert.equal(specification.servers[0].url, '/api/v1');

const groupNames = new Set(specification.tags.map(({ name }) => name));
const usedGroups = new Set();
for (const pathItem of Object.values(specification.paths)) {
  for (const operation of Object.values(pathItem)) {
    for (const tag of operation.tags) {
      assert(groupNames.has(tag), `Unexpected API group ${tag}`);
      usedGroups.add(tag);
    }
    assert(operation.responses.default || operation.responses['500'], operation.operationId);
    if (operation.responses['202']) {
      assert(operation.responses['202'].headers.Location, operation.operationId);
    }
  }
}
assert.deepEqual(usedGroups, groupNames);

const ajv = new Ajv({ allErrors: true, strictRequired: true });
addFormats(ajv);

const validators = new Map(Object.entries(specification.components.schemas).map(([name, schema]) => {
  try {
    return [name, ajv.compile(fromSchema(schema))];
  } catch (error) {
    throw new Error(`Cannot compile schema ${name}`, { cause: error });
  }
}));

function checkFixture(name, payload, expected) {
  const validate = validators.get(name);
  assert.equal(validate(payload), expected, `${name}: ${ajv.errorsText(validate.errors)}`);
}

const report = {
  scope: 'OPERATING',
  from: '2026-12-14T17:00:00Z',
  to: '2026-12-15T17:00:00Z',
  granularity: 'DAY',
};
const fixtureCases = [
  ['ReportQuery', report, true],
  ['ReportQuery', { ...report, from: '2026-12-15T00:00:00+07:00' }, false],
  ['ReportQuery', { ...report, scope: 'unscoped' }, false],
  ['OverrideWrite', { scope: 'DEMO:run-a', desired: 'ON', durationMinutes: 30 }, true],
  ['OverrideWrite', { scope: 'DEMO:run-a', desired: 'ON', durationMinutes: 121 }, false],
  ['ScheduleWrite', {
    kind: 'WEEKLY', name: 'Lịch thử', enabled: true, startDate: '2026-12-15',
    throughDate: null, weekdays: ['TUE'], startTime: '23:15', endTime: '01:00',
    endDayOffset: 1, timeZone: 'Asia/Ho_Chi_Minh',
  }, true],
  ['ScheduleWrite', { kind: 'ONE_TIME', name: 'Lịch thử', enabled: true }, false],
  ['EnergySummary', {
    baselineKwh: 1, ecoclassKwh: 1.2, savedKwh: -0.2, savingRatePct: -20,
    coveragePct: 100, quality: 'COMPLETE', estimated: true,
  }, true],
  ['EnergySummary', {
    baselineKwh: 0, ecoclassKwh: null, savedKwh: null, savingRatePct: null,
    coveragePct: 0, quality: 'UNKNOWN', estimated: true,
  }, true],
  ['Error', { code: 'SCHEDULE_OVERLAP', message: 'Trùng lịch' }, false],
];
for (const [name, fixture, expected] of fixtureCases) {
  checkFixture(name, fixture, expected);
}

console.log(`OpenAPI ${specification.openapi}: ${usedGroups.size} API groups; ${validators.size} runtime schemas; ${fixtureCases.length} fixture checks passed.`);
