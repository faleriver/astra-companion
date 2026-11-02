import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`); return dependencies[name];
  }, Date, console, ...globals });
  return exports;
}
const presenter = load('../src/renderer/src/components/astra/permissions-presenter.ts');
const row = (status, result = {}, action = 'host.exec') => ({ action, status, result });
const binding = { action: 'host.exec', id: 'bound-request', status: 'pending', params_hash: 'a'.repeat(64), expires_at: 4102444800, params: { command: 'printf SYNTHETIC', cwd: '/tmp', as_root: true, timeout_seconds: 5 } };

test('pending and executing host attempts cannot be promoted by an optimistic receipt', () => {
  for (const state of ['pending', 'executing']) {
    const outcome = presenter.operationOutcome(row(state, { success: true, exit_code: 0 }));
    assert.equal(outcome.success, false); assert.equal(outcome.complete, false);
  }
});
test('unknown, missing and malformed host receipts never display completion', () => {
  for (const receipt of [undefined, {}, null, 'success', { output: 'done' }]) {
    assert.equal(presenter.operationOutcome(row('executed', receipt)).success, false);
  }
  assert.equal(presenter.operationOutcome(row('unknown', { success: true })).success, false);
});
test('cancel, timeout, explicit failure and nonzero exit override success bits', () => {
  for (const failure of [{ cancelled: true }, { timed_out: true }, { exit_code: 9 }, { error_code: 'ADMIN_UNAVAILABLE' }]) {
    const outcome = presenter.operationOutcome(row('executed', { success: true, ...failure }));
    assert.equal(outcome.success, false); assert.notEqual(outcome.label, '已完成');
  }
  assert.equal(presenter.operationOutcome(row('executed', { success: false, exit_code: 0 })).success, false);
});
test('only actual successful host receipts complete, while declined and expired requests stay unexecuted', () => {
  assert.equal(presenter.operationOutcome(row('executed', { success: true, exit_code: 0 })).success, true);
  assert.equal(presenter.operationOutcome(row('executed', { success: true }, 'host.write')).success, true);
  for (const state of ['denied', 'expired']) {
    const outcome = presenter.operationOutcome(row(state, { success: true }));
    assert.equal(outcome.success, false); assert.match(outcome.description, /没有执行/);
  }
  assert.equal(presenter.operationOutcome(row('executed', { pid: 12 }, 'app.launch')).success, true);
});
test('persisted metadata can retain known success while missing full command output is explicit', () => {
  const old = row('executed', { success: true, exit_code: 0 });
  assert.equal(presenter.operationOutcome(old).success, true);
  assert.equal(presenter.outputUnavailable(old), true);
  assert.equal(presenter.outputUnavailable(row('executed', { success: true, output: '' })), false);
  assert.equal(presenter.outputUnavailable(row('executed', { success: true }, 'host.write')), false);
  assert.equal(presenter.outputUnavailable({ ...old, output_unavailable: true }), true);
});
test('missing or failed capability snapshots are unknown rather than disabled or per-action assumptions', () => {
  for (const state of [undefined, {}, { enabled: false, admin_active: false, approval_mode: 'per_action', error_code: 'CORE_OFFLINE' }]) {
    const presentation = presenter.hostPresentation(state);
    assert.equal(presentation.known, false); assert.equal(presentation.canStart, false);
    assert.match(presentation.administrator, /待核实/); assert.match(presentation.approval, /待核实/);
  }
});
test('full local scope, root session and review policy remain distinct concepts', () => {
  const status = { enabled: true, admin_active: false, approval_mode: 'per_action', root_helper_installed: true };
  const presentation = presenter.hostPresentation(status);
  assert.equal(presentation.scope, '完整本机访问'); assert.equal(presentation.administrator, '未开启');
  assert.equal(presentation.approval, '逐次确认'); assert.equal(presentation.canStart, true);
  assert.equal(presenter.hostPresentation({ ...status, admin_active: true }).canStart, false);
  assert.equal(presenter.operationIdentity({ ...binding, params: {} }), '执行身份待核实');
  assert.match(presenter.operationIdentity(binding), /root/);
});
test('expiry uses server deadlines and cannot turn malformed dates into permission', () => {
  assert.equal(presenter.expiryState(101, 100000).label, '剩余 1 秒');
  assert.equal(presenter.expiryState(190, 100000).label, '剩余 1 分 30 秒');
  assert.equal(presenter.expiryState(100, 100000).expired, true);
  assert.equal(presenter.canReview({ ...binding, expires_at: 100 }, 100000), false);
  assert.equal(presenter.expiryState('not-a-date', 100000).label, '有效期由核心核验');
});
test('the review button requires exact binding and available host body, denial can still reject unavailable previews', () => {
  assert.equal(presenter.canReview(binding, 100000), true);
  assert.equal(presenter.canReview({ ...binding, params_hash: 'forged' }, 100000), false);
  assert.equal(presenter.canReview({ ...binding, id: '' }, 100000), false);
  const missing = { ...binding, params: { private_parameters_in_memory: true } };
  assert.equal(presenter.canReview(missing, 100000), false);
  assert.equal(presenter.canResolve(missing, 100000), true);
});
test('invisible ordering/control characters become visible without changing newlines or Unicode text', () => {
  const command = 'printf "\u202e"\n中文😊\u0000';
  const shown = presenter.visibleText(command);
  assert.equal(shown, 'printf "\\u202e"\n中文😊\\u0000');
  assert.equal(command.includes('\u202e'), true); // Frozen request data was not rewritten.
  assert.equal(presenter.visibleText('<img src=x onerror=evil()>'), '<img src=x onerror=evil()>'); // Remains literal React text.
});

const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'fragment' };
function collect(element, predicate, output = []) {
  if (Array.isArray(element)) { for (const child of element) collect(child, predicate, output); return output; }
  if (element == null || typeof element !== 'object') return output;
  if (typeof element.type === 'function') return collect(element.type(element.props), predicate, output);
  if (predicate(element)) output.push(element);
  for (const child of [].concat(element.props?.children ?? [])) collect(child, predicate, output);
  return output;
}
function text(element) {
  if (element == null) return '';
  if (Array.isArray(element)) return element.map(text).join('');
  if (typeof element !== 'object') return String(element);
  return [].concat(element.props?.children ?? []).map(text).join('');
}
function approvalHarness({ busy = false } = {}) {
  const requests = [], runs = [];
  const component = load('../src/renderer/src/components/astra/approval-panel.tsx', {
    react: { useState: (initial) => [initial, () => {}], useEffect() {} },
    'react/jsx-runtime': jsx, './permissions-presenter': presenter, './permissions.css': {},
  }, { window: { astra: { resolveApproval: (...args) => { requests.push(args);return Promise.resolve({ ok: true }); } } } }).default;
  const tree = component({ state: { approvals: [binding], audit: [] }, busy, run: (...args) => { runs.push(args);return Promise.resolve(); } });
  const buttons = collect(tree, (element) => element.type === 'button');
  return { requests, runs, approve: buttons.find((button) => text(button).includes('审核并允许一次')), reject: buttons.find((button) => text(button) === '拒绝') };
}
test('commercial review cards preserve the original native request ID/hash and never approve from synthetic DOM events', () => {
  const h = approvalHarness();
  h.approve.props.onClick({ isTrusted: false }); assert.equal(h.requests.length, 0);
  h.approve.props.onClick({ isTrusted: true });
  assert.deepEqual(h.requests[0], ['bound-request', true, 'a'.repeat(64)]); assert.equal(h.runs[0][1], true);
  h.reject.props.onClick({ isTrusted: true });assert.deepEqual(h.requests[1], ['bound-request', false, 'a'.repeat(64)]);
});
test('busy review is disabled, while host stop controls remain independently usable with unknown state', async () => {
  const approval = approvalHarness({ busy: true });assert.equal(approval.approve.props.disabled, true);
  approval.approve.props.onClick({ isTrusted: true });assert.equal(approval.requests.length, 0);
  const stopped = [];
  const component = load('../src/renderer/src/components/astra/host-access-panel.tsx', {
    react: { useState: (initial) => [initial, () => {}] }, 'react/jsx-runtime': jsx,
    './permissions-presenter': presenter, './permissions.css': {},
  }, { window: { astra: { hostCancelCommands: async () => { stopped.push(true);return { ok: true }; } } } }).default;
  const tree = component({ status: undefined });const buttons = collect(tree, (element) => element.type === 'button');
  const stop = buttons.find((button) => text(button) === '停止本机命令');assert.equal(stop.props.disabled, false);
  stop.props.onClick({ isTrusted: false });assert.equal(stopped.length, 0);
  stop.props.onClick({ isTrusted: true });await Promise.resolve();assert.equal(stopped.length, 1);
});
