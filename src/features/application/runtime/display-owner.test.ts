import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { claimDisplay } from './display-owner';

type Connection = ReturnType<typeof connection>;
type OpenRequest = {
  result?: Connection;
  transaction: { abort: () => void };
  onupgradeneeded?: () => void;
  onsuccess?: () => void;
};
const requests: OpenRequest[] = [];
const name = 'gr4-studio:display-owner:session';
const open = vi.fn((_name: string, _version?: number) => {
  const request = { transaction: { abort: vi.fn() } };
  requests.push(request);
  return request;
});

function connection(version: number) {
  return { version, close: vi.fn(), onversionchange: undefined as (() => void) | undefined };
}

function complete(request: OpenRequest, db: Connection, upgrade: boolean) {
  request.result = db;
  if (upgrade) request.onupgradeneeded?.();
  request.onsuccess?.();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('indexedDB', { open });
});
afterEach(() => {
  requests.length = 0;
  open.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps the live owner until it tears down before closing its database connection', () => {
  const steps: string[] = [];
  const log = (step: string) => () => steps.push(step);
  const first = connection(1);
  claimDisplay('session', log('a'), log('revoke a'), log('failed'));
  complete(requests[0], first, true);
  first.close.mockImplementation(log('close a'));
  claimDisplay('session', log('b'), log('revoke b'), log('failed'));
  complete(requests[1], connection(1), false);
  expect(open).toHaveBeenLastCalledWith(name, 2);
  vi.advanceTimersByTime(3000);
  expect(steps).toEqual(['a']);

  first.onversionchange?.();
  const second = connection(2);
  complete(requests[2], second, true);
  second.close.mockImplementation(log('close b'));
  window.dispatchEvent(new Event('pagehide'));
  first.onversionchange?.();
  second.onversionchange?.();
  expect(steps).toEqual(['a', 'revoke a', 'close a', 'b', 'revoke b', 'close b']);
  expect(vi.getTimerCount()).toBe(0);
});

it('recovers when only the database version from a dead renderer remains', () => {
  const grant = vi.fn();
  const fail = vi.fn();
  const release = claimDisplay('session', grant, vi.fn(), fail);
  const probe = connection(8);
  complete(requests[0], probe, false);
  expect(probe.close).toHaveBeenCalledOnce();
  expect(open).toHaveBeenLastCalledWith(name, 9);
  const owner = connection(9);
  complete(requests[1], owner, true);
  expect(grant).toHaveBeenCalledOnce();
  expect(fail).not.toHaveBeenCalled();
  release();
  expect(owner.close).toHaveBeenCalledOnce();
});

it('does not grant an upgrade won by another contender or an upgrade after timeout', () => {
  const grant = vi.fn();
  const fail = vi.fn();
  claimDisplay('session', grant, vi.fn(), fail);
  complete(requests[0], connection(1), false);
  const competing = connection(2);
  complete(requests[1], competing, false);
  expect(competing.close).toHaveBeenCalledOnce();
  expect(open).toHaveBeenLastCalledWith(name, 3);
  vi.advanceTimersByTime(4000);
  expect(fail).toHaveBeenCalledOnce();
  requests[2].onupgradeneeded?.();
  expect(requests[2].transaction.abort).toHaveBeenCalledOnce();
  expect(grant).not.toHaveBeenCalled();
});
