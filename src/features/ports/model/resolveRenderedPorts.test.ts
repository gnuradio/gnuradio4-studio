import { describe, expect, it } from 'vitest';
import { resolveRenderedPorts } from './resolveRenderedPorts';
import type { SchemaPort } from './types';

function resolveSingle(schemaPort: SchemaPort, parameterValues: Record<string, string> = {}) {
  return resolveRenderedPorts({
    schemaPorts: [schemaPort],
    parameterValues,
  });
}

describe('resolveRenderedPorts', () => {
  it('renders explicit dynamic collections from catalog metadata and live parameter values', () => {
    const result = resolveSingle({
      name: 'banana',
      countSource: 'setting',
      direction: 'input',
      cardinalityKind: 'dynamic',
      renderPortCount: 3,
      minPortCount: 1,
      maxPortCount: 32,
      sizeParameter: 'n_inputs',
      typeName: 'float',
    }, { n_inputs: '9' });

    expect(result.inputs).toHaveLength(9);
    expect(result.inputs[0].inference).toBe('authoritative');
    expect(result.inputs.map((port) => port.portId)).toEqual([
      'banana#0',
      'banana#1',
      'banana#2',
      'banana#3',
      'banana#4',
      'banana#5',
      'banana#6',
      'banana#7',
      'banana#8',
    ]);
    expect(result.inputs.map((port) => port.handleId)).toEqual([
      'handle_banana_23_0',
      'handle_banana_23_1',
      'handle_banana_23_2',
      'handle_banana_23_3',
      'handle_banana_23_4',
      'handle_banana_23_5',
      'handle_banana_23_6',
      'handle_banana_23_7',
      'handle_banana_23_8',
    ]);
    expect(result.inputs.every((port) => port.connectable)).toBe(true);
  });

  it('keeps fixed ports fixed', () => {
    const result = resolveSingle({
      name: 'out',
      direction: 'output',
      cardinalityKind: 'fixed',
      typeName: 'float32',
    });

    expect(result.outputs).toHaveLength(1);
    expect(result.outputs[0]).toMatchObject({
      key: 'output:out',
      direction: 'output',
      displayLabel: 'out',
      portId: 'out',
      sourceSchemaName: 'out',
      cardinalityKind: 'fixed',
      inference: 'authoritative',
      connectable: true,
      typeName: 'float32',
    });
  });

  it('uses handle_name_template when provided', () => {
    const result = resolveSingle({
      name: 'in',
      direction: 'input',
      cardinalityKind: 'dynamic',
      countSource: 'snapshot',
      currentPortCount: 2,
      handleNameTemplate: 'in#${index}',
      typeName: 'float32',
    });

    expect(result.inputs.map((port) => port.portId)).toEqual(['in#0', 'in#1']);
    expect(result.inputs.map((port) => port.displayLabel)).toEqual(['in#0', 'in#1']);
    expect(result.inputs.map((port) => port.handleId)).toEqual(['handle_in_23_0', 'handle_in_23_1']);
    expect(result.inputs[0]).toMatchObject({
      key: 'input:in#0',
      sourceSchemaName: 'in',
      inference: 'snapshot',
    });
  });

  it('uses the setting preview when the binding is omitted', () => {
    const result = resolveSingle(
      {
        name: 'banana',
        direction: 'input',
        cardinalityKind: 'dynamic',
        countSource: 'setting',
        renderPortCount: 4,
        sizeParameter: 'n_inputs',
        minPortCount: 1,
        maxPortCount: 32,
      },
    );

    expect(result.inputs).toHaveLength(4);
    expect(result.inputs.map((port) => port.portId)).toEqual(['banana#0', 'banana#1', 'banana#2', 'banana#3']);
  });

  it('uses live sizeParameter values over renderPortCount when present', () => {
    const result = resolveSingle({
      name: 'banana',
      direction: 'input',
      cardinalityKind: 'dynamic',
      countSource: 'setting',
      renderPortCount: 5,
      sizeParameter: 'n_inputs',
      minPortCount: 1,
      maxPortCount: 32,
      typeName: 'float32',
    }, { n_inputs: '7' });

    expect(result.inputs).toHaveLength(7);
    expect(result.inputs.map((port) => port.portId)).toEqual([
      'banana#0',
      'banana#1',
      'banana#2',
      'banana#3',
      'banana#4',
      'banana#5',
      'banana#6',
    ]);
  });

  it.each([
    {},
    { sizeParameter: 'n_inputs' },
    { renderPortCount: 2, currentPortCount: 2 },
    { minPortCount: 2, maxPortCount: 2 },
    { countSource: 'setting' as const, renderPortCount: 2 },
  ])('keeps a collection without a declared count source or owner unresolved (%j)', (metadata) => {
    const result = resolveSingle({
      name: 'inputs', direction: 'input', cardinalityKind: 'dynamic', ...metadata,
    }, { n_inputs: '2' });
    expect(result.inputs).toMatchObject([
      { displayLabel: 'inputs[*] · unknown count', connectable: false, inference: 'collapsed' },
    ]);
  });
});

describe('declared collection counts', () => {
  const port: SchemaPort = {
    direction: 'input', name: 'inputs', cardinalityKind: 'dynamic', countSource: 'setting',
    sizeParameter: 'Width', minPortCount: 0, maxPortCount: 32, renderPortCount: 3,
  };

  it('resolves exact setting names and permits zero independently of other collections', () => {
    const result = resolveRenderedPorts({
      schemaPorts: [
        port,
        { ...port, name: 'side', sizeParameter: 'width' },
        { ...port, name: 'outputs', direction: 'output' },
      ],
      parameterValues: { Width: '2', width: '0', n_inputs: '9' },
    });
    expect(result.inputs.map((item) => item.portId)).toEqual(['inputs#0', 'inputs#1']);
    expect(result.outputs.map((item) => item.portId)).toEqual(['outputs#0', 'outputs#1']);
    expect(resolveSingle(port, { width: '9' }).inputs).toHaveLength(3);
    expect(resolveSingle({ ...port, maxPortCount: 0, renderPortCount: 0 }).inputs).toEqual([]);
  });

  it.each(['', 'x', '1.5', '-1', '33', '9007199254740992'])('does not mask invalid input %s', (Width) => {
    expect(resolveSingle(port, { Width }).inputs).toMatchObject([
      { inference: 'collapsed', connectable: false, displayLabel: 'inputs[*] · check Width' },
    ]);
  });

  it('only previews snapshots and never guesses an unknown count', () => {
    const snapshot = { ...port, countSource: 'snapshot' as const, currentPortCount: 2 };
    const inputs = resolveSingle(snapshot, { Width: '9' }).inputs;
    expect(inputs).toHaveLength(2);
    expect(inputs[0].inference).toBe('snapshot');
    expect(resolveSingle({ ...snapshot, countSource: 'unknown' }, { Width: '9' }).inputs)
      .toMatchObject([{ inference: 'collapsed', connectable: false }]);
  });

  it('bounds the work for enormous counts and only keeps exact, in-range connected indices', () => {
    const result = resolveRenderedPorts({
      schemaPorts: [{ ...port, maxPortCount: undefined }],
      parameterValues: { Width: String(Number.MAX_SAFE_INTEGER) },
      connectedPortIds: { input: new Set(['inputs#123456', 'inputs#0020', 'other#23', 'inputs#9007199254740991']) },
    });
    expect(result.inputs).toHaveLength(18);
    expect(result.inputs[16].portId).toBe('inputs#123456');
    expect(result.inputs[17]).toMatchObject({ connectable: false, semanticPortCount: Number.MAX_SAFE_INTEGER });
  });
});
