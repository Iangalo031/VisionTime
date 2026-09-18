import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');

function loadRoute(path, state) {
  const source = fs.readFileSync(path, 'utf8');
  const compiled = ts.transpileModule(source, { fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  const dependencies = {
    'next/headers': { headers: async () => new Headers() },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status ?? 200 }) } },
    '@/lib/auth': { auth: { api: { getSession: async () => state.session } } },
    '@/lib/tenant': {
      getTenantContext: async () => state.tenant,
      getAuthorizationMap: async () => state.authorization,
    },
    '@/lib/postgres': { pool: { query: async (sql, params) => {
      state.calls.push({ sql, params });
      if (sql.includes('attendance_events')) return { rows: [{ count: 7 }] };
      if (sql.includes('edge_agents')) return { rows: [{ count: 2 }] };
      return { rows: [{ employees: 10, cameras: 1, companies: 1, tableCount: 28, permissionCount: 24 }] };
    } } },
  };
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports, require: (id) => {
      if (!Object.hasOwn(dependencies, id)) throw new Error(`Unexpected import ${id}`);
      return dependencies[id];
    }, Date, Map, console,
  }, { filename: path });
  return module.exports;
}

for (const [path, agent] of [
  ['src/app/api/dashboard/summary/route.ts', false],
  ['src/app/api/dashboard/agents/route.ts', true],
]) {
  const state = { session: null, tenant: null, authorization: {}, calls: [] };
  const route = loadRoute(path, state);
  const invoke = () => agent ? route.GET(new Request('https://visiontime.example/api/dashboard/agents')) : route.GET();
  assert.equal((await invoke()).status, 401, `${path}: anonymous`);
  state.session = { user: { id: 'auth-id' } };
  assert.equal((await invoke()).status, 403, `${path}: no tenant`);
  state.tenant = { userId: 'user-id', companyId: 'company-123', companyTimezone: 'Asia/Manila' };
  state.authorization = { 'inventory.consume': { companyWide: true } };
  assert.equal((await invoke()).status, 403, `${path}: scanner blocked`);
  assert.equal(state.calls.length, 0, `${path}: rejected clients never query metrics`);
  state.authorization = { 'inventory.view': { companyWide: true } };
  const allowed = await invoke();
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.ok, true);
  assert(state.calls.every((call) => call.params?.[0] === 'company-123'), `${path}: scoped queries`);
  assert(state.calls.every((call) => /company_id\s*=\s*\$1|id\s*=\s*\$1/.test(call.sql)), `${path}: SQL company filter`);
  if (agent) assert.equal(allowed.body.onlineAgents, 2);
  else { assert.equal(allowed.body.summary.attendanceToday, 7); assert.equal(allowed.body.summary.onlineAgents, 0); }
  console.log('PASS', path, 'authentication, scanner denial, tenant scope, success');
}

const attendance = fs.readFileSync('src/app/api/attendance/route.ts', 'utf8');
assert(attendance.includes('LIMIT $${parameters.length + 2} OFFSET $${parameters.length + 3}'));
assert(attendance.includes('const pageSize = 50'));
assert(attendance.includes('ae.captured_at >=') && attendance.includes('ae.captured_at <'));
assert(attendance.includes('summary: totalsResult.rows[0]'));
console.log('PASS attendance pagination, time range, total roster summary');
