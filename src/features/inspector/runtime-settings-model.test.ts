import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../lib/api/client';
import {
  parseRuntimeSettingsArray,
  runtimeSettingToGraphLiteral,
  resolveRuntimeSettingsAvailability,
  runtimeWriteRestriction,
  toRuntimeSettingsErrorMessage,
} from './runtime-settings-model';

describe('runtime-settings-model', () => {
  it('reports unavailable when no selected block exists', () => {
    expect(
      resolveRuntimeSettingsAvailability({
        session: null,
        sessionId: null,
        selectedNodeRuntimeName: null,
        graphDriftState: null,
      }),
    ).toEqual({
      state: 'unavailable',
      reason: 'Select a block to inspect runtime settings.',
    });
  });

  it('reports unavailable when session is not linked or not running', () => {
    expect(
      resolveRuntimeSettingsAvailability({
        session: null,
        sessionId: null,
        selectedNodeRuntimeName: 'sig0',
        graphDriftState: 'in-sync',
      }),
    ).toEqual({
      state: 'unavailable',
      reason: 'No session linked to this tab.',
    });

    expect(
      resolveRuntimeSettingsAvailability({
        session: {
          id: 'sess_1',
          name: 'demo',
          state: 'stopped',
          createdAt: '',
          updatedAt: '',
          lastError: null,
        },
        sessionId: 'sess_1',
        selectedNodeRuntimeName: 'sig0',
        graphDriftState: 'in-sync',
      }),
    ).toEqual({
      state: 'unavailable',
      reason: 'Linked session is not running.',
    });
  });

  it('reports unavailable when local graph drift breaks runtime identity confidence', () => {
    expect(
      resolveRuntimeSettingsAvailability({
        session: {
          id: 'sess_1',
          name: 'demo',
          state: 'running',
          createdAt: '',
          updatedAt: '',
          lastError: null,
        },
        sessionId: 'sess_1',
        selectedNodeRuntimeName: 'sig0',
        graphDriftState: 'out-of-sync',
      }),
    ).toEqual({
      state: 'unavailable',
      reason: 'Graph changed since the linked runtime snapshot; refresh or rerun before editing runtime settings.',
    });
  });

  it('resolves a ready state for running sessions and selected blocks', () => {
    expect(
      resolveRuntimeSettingsAvailability({
        session: {
          id: 'sess_1',
          name: 'demo',
          state: 'running',
          createdAt: '',
          updatedAt: '',
          lastError: null,
        },
        sessionId: 'sess_1',
        selectedNodeRuntimeName: 'sig0',
        graphDriftState: 'in-sync',
      }),
    ).toEqual({
      state: 'ready',
      sessionId: 'sess_1',
      uniqueName: 'sig0',
    });
  });

  it('uses the resolved runtime name instead of assuming the editor instance id', () => {
    expect(
      resolveRuntimeSettingsAvailability({
        session: {
          id: 'sess_1',
          name: 'demo',
          state: 'running',
          createdAt: '',
          updatedAt: '',
          lastError: null,
        },
        sessionId: 'sess_1',
        selectedNodeRuntimeName: 'src0',
        graphDriftState: 'in-sync',
      }),
    ).toEqual({
      state: 'ready',
      sessionId: 'sess_1',
      uniqueName: 'src0',
    });
  });

  it('maps backend/runtime failures into user-facing messages', () => {
    expect(
      toRuntimeSettingsErrorMessage(
        new ApiClientError('Request failed', 'HTTP', 409, 'session runtime is not running'),
      ),
    ).toBe('Linked session is not running.');

    expect(
      toRuntimeSettingsErrorMessage(
        new ApiClientError('Request failed', 'HTTP', 404, 'block not found in running session'),
      ),
    ).toBe('Runtime block was not found in the linked session.');

    expect(
      toRuntimeSettingsErrorMessage(
        new ApiClientError('Request failed', 'HTTP', 400, 'unsupported array values'),
      ),
    ).toBe('unsupported array values');

    expect(
      toRuntimeSettingsErrorMessage(
        new ApiClientError('Request failed', 'HTTP', 504, 'timeout waiting for reply'),
      ),
    ).toBe('Timed out while waiting for the runtime settings reply.');
  });

  it.each(['stride', 'input_chunk_size', 'output_chunk_size', 'disconnect_on_done'])(
    'uses reflected permissions independently of advanced grouping for %s', name => {
      const setting = { name, label: name, valueType: 'int', mutable: true, readOnly: false, valueKind: 'scalar' as const };
      expect(runtimeWriteRestriction(setting)).toBeUndefined();
      expect(runtimeWriteRestriction({ ...setting, mutable: false })).toMatch(/Read-only/);
      expect(runtimeWriteRestriction({ ...setting, updatePolicy: 'stopped' })).toMatch(/new run/);
      expect(runtimeWriteRestriction({ ...setting, updatePolicy: 'topology' })).toMatch(/new run/);
    },
  );

  it('permits ordinary writable keys and fails closed for missing or restricted metadata', () => {
    const writable = { valueType: 'float', name: 'tone_frequency', label: 'Frequency', mutable: true, readOnly: false, valueKind: 'scalar' as const };
    expect(runtimeWriteRestriction(writable)).toBeUndefined();
    expect(runtimeWriteRestriction({ ...writable, valueType: undefined })).toMatch(/type unavailable/);
    expect(runtimeWriteRestriction(undefined)).toMatch(/metadata/);
    expect(runtimeWriteRestriction({ ...writable, mutable: false })).toMatch(/Read-only/);
    expect(runtimeWriteRestriction({ ...writable, readOnly: true })).toMatch(/Read-only/);
    for (const updatePolicy of ['stopped', 'topology']) {
      expect(runtimeWriteRestriction({ ...writable, name: 'autoscale', updatePolicy })).toMatch(/new run/);
    }
    for (const updatePolicy of ['', 'live', 'future']) {
      expect(runtimeWriteRestriction({ ...writable, updatePolicy })).toMatch(/Unknown/);
    }
  });
});

describe('runtime collection values', () => {
  it('parses frequency lists, empty lists, and recursive JSON settings', () => {
    expect(parseRuntimeSettingsArray('[107e6, 108000000]')).toEqual([107000000, 108000000]);
    expect(parseRuntimeSettingsArray('[]')).toEqual([]);
    expect(parseRuntimeSettingsArray('[true, "RX", null, {"real": 1, "imag": 2}, [3]]'))
      .toEqual([true, 'RX', null, { real: 1, imag: 2 }, [3]]);
  });

  it('rejects unsafe integer list entries with guidance and preserves decimal strings', () => {
    for (const raw of ['[9007199254740993]', '[-9007199254740993]', '[[9007199254740992]]', '[{"x":9007199254740993}]']) {
      expect(() => parseRuntimeSettingsArray(raw)).toThrow(/Quote large integers/);
    }
    const values = parseRuntimeSettingsArray('[9007199254740991,"9007199254740993","18446744073709551615"]');
    expect(values).toEqual([Number.MAX_SAFE_INTEGER, '9007199254740993', '18446744073709551615']);
    expect(runtimeSettingToGraphLiteral(values)).toBe('[9007199254740991,"9007199254740993","18446744073709551615"]');
  });

  it.each(['float32_vector', 'float64_vector', 'float32_vector[2]', 'float64_vector[2]'])('allows large finite readback in %s', declaredType => {
    const first = declaredType.startsWith('float32') ? Math.fround(1e20) : 1e20;
    const edited = JSON.stringify([first, 3]).replace(',3]', ',4]');
    expect(parseRuntimeSettingsArray(edited, { declaredType })).toEqual([first, 4]);
    expect(parseRuntimeSettingsArray(edited, { valueType: declaredType })).toEqual([first, 4]);
    expect(() => parseRuntimeSettingsArray('[1e400]', { declaredType })).toThrow(/finite/);
  });

  it.each([32, 64])('preserves numeric complex components at %i bits when editing a neighbor', bits => {
    const first = bits === 32 ? Math.fround(1e20) : 1e20;
    const readback = [{ real: first, imag: 1 }, { real: 2, imag: 3 }];
    const edited = JSON.stringify(readback).replace('"imag":3', '"imag":4');
    for (const metadata of [
      { declaredType: `complex${bits}_vector` },
      { declaredType: `complex${bits}_vector[2]` },
      { valueType: `complex_float${bits}_vector` },
    ]) {
      expect(parseRuntimeSettingsArray(edited, metadata)).toEqual([readback[0], { real: 2, imag: 4 }]);
      expect(() => parseRuntimeSettingsArray('[{"real":1,"imag":1e400}]', metadata)).toThrow(/finite/);
    }
  });

  it.each(['uint64_vector', 'uint64_vector[2]', 'unknown_vector', 'float32_vector[bad]'])(
    'keeps the integer guard when %s contradicts a floating hint', declaredType => {
      const counters = { declaredType, valueType: 'float32_vector' };
      expect(() => parseRuntimeSettingsArray('[9007199254740993]', counters)).toThrow(/Quote large integers/);
      expect(parseRuntimeSettingsArray('["9007199254740993"]', counters)).toEqual(['9007199254740993']);
    },
  );

  it.each(['107000000', '"[107000000]"', '{}', 'null', '[107000000,]', '[1e400]'])
    ('refuses invalid list input %s before submission', (text) => {
      expect(() => parseRuntimeSettingsArray(text)).toThrow(/JSON list/);
    });

  it('keeps flat lists intact when applying runtime settings to graph properties', () => {
    expect(runtimeSettingToGraphLiteral([107000000, 108000000])).toBe('[107000000,108000000]');
    expect(runtimeSettingToGraphLiteral(['RX', 'TX'])).toBe('["RX","TX"]');
    expect(runtimeSettingToGraphLiteral([])).toBe('[]');
    expect(runtimeSettingToGraphLiteral(42)).toBe('42');
    expect(runtimeSettingToGraphLiteral({ real: 1, imag: 0 })).toBeUndefined();
    expect(runtimeSettingToGraphLiteral([[1, 2]])).toBeUndefined();
  });
});
