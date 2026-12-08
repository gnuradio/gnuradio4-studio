import { describe, expect, it } from 'vitest';
import type { RenderedPort } from '../../ports/model/types';
import { clearOfBlocks, findInputForOutput, nearestPort, positionBesidePort } from './port-drop';

function input(portId: string, typeName?: string): RenderedPort {
  return {
    key: portId,
    direction: 'input',
    displayLabel: portId,
    portId,
    sourceSchemaName: portId,
    cardinalityKind: 'fixed',
    inference: 'authoritative',
    connectable: true,
    typeName,
  };
}

describe('findInputForOutput', () => {
  const inputs = [input('a', 'float'), input('b', 'int32'), input('c', 'float')];

  it('picks the first input with a compatible type', () => {
    expect(findInputForOutput('int32', 'node', inputs, [])).toBe('b');
  });

  it('skips inputs that are already connected', () => {
    const edges = [{ id: 'e', sourceInstanceId: 'x', targetInstanceId: 'node', targetPort: 'a' }];
    expect(findInputForOutput('float', 'node', inputs, edges)).toBe('c');
  });

  it('returns nothing when no input accepts the type', () => {
    expect(findInputForOutput('double', 'node', inputs, [])).toBeUndefined();
  });
});

describe('positionBesidePort', () => {
  const port = { left: 100, top: 40, right: 124, bottom: 60 };
  const size = { width: 200, height: 100 };

  it('places the block outward from the port side', () => {
    expect(positionBesidePort(port, 'right', size)).toEqual({ x: 172, y: 0 });
    expect(positionBesidePort(port, 'bottom', size)).toEqual({ x: 12, y: 108 });
  });
});

describe('clearOfBlocks', () => {
  const size = { width: 200, height: 100 };

  it('slides past every block already beside the port', () => {
    const blocks = [{ x: 0, y: 0, ...size }, { x: 0, y: 124, ...size }];
    expect(clearOfBlocks({ x: 0, y: 0 }, 'right', size, blocks)).toEqual({ x: 0, y: 248 });
  });

  it('keeps a free position', () => {
    expect(clearOfBlocks({ x: 500, y: 0 }, 'right', size, [{ x: 0, y: 0, ...size }])).toEqual({ x: 500, y: 0 });
  });
});

describe('nearestPort', () => {
  const ports = [
    { left: 0, top: 0, right: 24, bottom: 18 },
    { left: 0, top: 27, right: 24, bottom: 45 },
  ];

  it('catches a near miss and prefers the closer port', () => {
    expect(nearestPort(40, 24, ports)).toBe(1);
  });

  it('ignores ports out of reach', () => {
    expect(nearestPort(80, 9, ports)).toBe(-1);
  });
});
