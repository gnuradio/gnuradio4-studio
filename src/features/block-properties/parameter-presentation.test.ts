import { describe, expect, it } from 'vitest';
import { mapBlockDetailsDto, type BlockParameterMeta } from '../../lib/api/block-details';
import { blockDetailsDtoSchema } from '../../lib/dto/block-details';
import { blockListResponseDtoSchema } from '../../lib/dto/blocks';
import { isAdvancedParameter } from '../../lib/utils/parameter-groups';
import { inferControlWidgetInputKind } from '../control-panels/control-panel-authoring';
import { prepareRuntimeSetting } from '../inspector/runtime-settings-model';
import { buildInitialParameterDrafts } from '../graph-editor/model/nodeFactory';
import { matchingParameterChoice, parameterChoices, parameterHint } from './parameter-presentation';
import { studioPropertyChoices, validateStudioProperties } from './studio-properties';

function parameter(fields: Record<string, unknown>): BlockParameterMeta {
  const block = { id: 'example', name: 'Example', parameters: [{ name: 'value', ...fields }] };
  expect(blockListResponseDtoSchema.parse([block])).toEqual([block]);
  return mapBlockDetailsDto(blockDetailsDtoSchema.parse(block)).parameters[0];
}

const literal = (value: string) => ({ value, bindingKind: 'literal' as const });
function error(meta: BlockParameterMeta, value: string) {
  return validateStudioProperties('example', { value: literal(value) }, [meta]).value;
}

describe('reflected setting presentation', () => {
  it('preserves false, zero and missing metadata in both catalog responses', () => {
    const flag = parameter({ type: 'bool', default: false, one_of: [false] });
    expect(flag).toMatchObject({ defaultValue: 'false', oneOf: [false] });
    expect(isAdvancedParameter(flag)).toBe(false);
    expect(prepareRuntimeSetting('example', flag, 'false')).toEqual({ value: false });
    expect(error(flag, 'true')).toBeDefined();
    const status = parameter({ type: 'int', declared_type: 'uint64', runtime_mutability: 'read_only', default: null });
    expect(status.defaultValue).toBeUndefined();
    expect(parameterHint(status)).toBe('');
    expect(error(status, '')).toBeUndefined();
    expect(isAdvancedParameter(parameter({ name: 'compute_domain' }))).toBe(true);
    expect(isAdvancedParameter(parameter({}))).toBe(false);
  });

  it('preserves scalar lists and exact integer defaults as editable literals', () => {
    const bins = parameter({ type: 'int_vector', declared_type: 'uint32_vector', default: [0, 4294967295] });
    expect(bins.defaultValue).toBe('[0,4294967295]');
    const wide = parameter({ type: 'int', declared_type: 'uint64', default: '18446744073709551615' });
    expect(wide.defaultValue).toBe('18446744073709551615');
  });

  it('leaves optional unknown defaults absent but validates explicitly authored blanks and required settings', () => {
    const optional = parameter({ type: 'int', declared_type: 'uint64', required: false, default: null, minimum: 1 });
    const required = parameter({ name: 'required', type: 'int', required: true, default: null, minimum: 1 });
    const drafts = buildInitialParameterDrafts({ blockTypeId: 'example', displayName: 'Example',
      parameters: [optional, required], inputPorts: [], outputPorts: [] });
    expect(drafts).toEqual({ required: literal('') });
    expect(Object.keys(validateStudioProperties('example', drafts, [optional, required]))).toEqual(['required']);
    expect(error(optional, '')).toBeDefined();
    expect(error(optional, '0')).toBeDefined();
    expect(error(optional, '9007199254740993')).toBeUndefined();
  });

  it('migrates only saved blank placeholders for optional settings with unknown defaults', () => {
    const fields = { type: 'int', declared_type: 'uint64', minimum: 1, default: null, required: false };
    const parameters = [
      parameter(fields), parameter({ ...fields, name: 'required', required: true }),
      parameter({ ...fields, name: 'known', default: 1 }), parameter({ ...fields, name: 'bound' }),
    ];
    const saved = {
      value: literal(''), required: literal(''), known: literal(''),
      extra: literal(''), bound: { bindingKind: 'expression' as const, value: 'n' },
    };
    const drafts = buildInitialParameterDrafts({ blockTypeId: 'example', displayName: 'Example',
      parameters, inputPorts: [], outputPorts: [] }, saved);
    expect(drafts).not.toHaveProperty('value');
    expect({ ...drafts, value: literal('') }).toEqual(saved);
    expect(Object.keys(validateStudioProperties('example', drafts, parameters))).toEqual(['required', 'known']);
    drafts.value = literal('');
    expect(validateStudioProperties('example', drafts, parameters)).toHaveProperty('value');
  });

  it('matches numeric choices at declared precision without changing authored text', () => {
    const choices = [Math.fround(0.1), Math.fround(0.2)];
    const step = parameter({ type: 'float', declared_type: 'float32', one_of: choices });
    for (const raw of ['0.2', '0.20', '2e-1']) {
      expect(matchingParameterChoice(step, parameterChoices(step)!, raw)).toBe(String(choices[1]));
      expect(error(step, raw)).toBeUndefined();
      expect(prepareRuntimeSetting('example', step, raw)).toEqual({ value: choices[1] });
    }
    for (const raw of ['0.3', '0.20000002', '', '0.2Hz']) expect(error(step, raw)).toBeDefined();
    expect(error({ ...step, declaredType: 'float64' }, '0.2')).toBeDefined();
    expect(error(parameter({ type: 'string', one_of: ['0.20'] }), '0.2')).toBeDefined();
    const integer = parameter({ type: 'int', declared_type: 'uint64', one_of: ['9007199254740993'] });
    expect(error(integer, '9007199254740992')).toBeDefined();
    expect(error(integer, '09007199254740993')).toBeUndefined();
  });

  it('keeps exact enum spelling and never expands a subset to the full enum', () => {
    const mode = parameter({ type: 'string', enum_choices: ['Auto', 'Manual', 'Test'], one_of: ['Auto', 'Test'] });
    expect(parameterChoices(mode)).toEqual(['Auto', 'Test']);
    expect(error(mode, 'Test')).toBeUndefined();
    expect(error(mode, 'test')).toBeDefined();
    expect(error(mode, 'Manual')).toBeDefined();
    expect(parameterHint(mode)).not.toContain('Manual');
    expect(validateStudioProperties('example', { value: { bindingKind: 'expression', value: 'mode_variable' } }, [mode])).toEqual({});
    expect(prepareRuntimeSetting('example', mode, 'Test')).toEqual({ value: 'Test' });
  });

  it('offers sparse numeric choices and sends typed live values', () => {
    const sparse = parameter({ type: 'int', declared_type: 'uint32', one_of: [0, 2, 4] });
    expect(inferControlWidgetInputKind(sparse)).toBe('enum');
    expect(parameterChoices(sparse)).toEqual(['0', '2', '4']);
    expect(prepareRuntimeSetting('example', sparse, '0')).toEqual({ value: 0 });
    expect(prepareRuntimeSetting('example', sparse, '3')).toHaveProperty('error');
    expect(error(sparse, '3')).toBeDefined();
    expect(prepareRuntimeSetting('example', parameter({ type: 'float', name: 'gain' }), '4', { value: 3 }))
      .toEqual({ value: 4 });
  });

  it('uses typed endpoints even without limits text and never parses prose', () => {
    const frequency = parameter({ type: 'float', declared_type: 'float32', minimum: 0, minimum_excluded: true,
      unit: 'Hz', summary: 'Tone frequency' });
    expect(parameterHint(frequency)).toBe('Hz · Tone frequency · > 0');
    for (const value of ['', 'NaN', '0', '-1', '1e-99']) expect(error(frequency, value)).toBeDefined();
    expect(error(frequency, '0.01')).toBeUndefined();
    const upper = parameter({ type: 'float', maximum: 1.5, maximum_excluded: true });
    expect(error(upper, '1.5')).toBeDefined();
    expect(error(upper, '-10')).toBeUndefined();
    const prose = parameter({ type: 'float', limits: 'greater than 10' });
    expect(parameterHint(prose)).toBe('greater than 10');
    expect(error(prose, '0')).toBeUndefined();
  });

  it('accepts exactly the equal inclusive endpoint', () => {
    const zero = parameter({ type: 'int', minimum: 0, maximum: 0, minimum_excluded: false, maximum_excluded: false });
    expect(error(zero, '0')).toBeUndefined();
    const width = { ...zero, oneOf: [0, 2, 8], limits: 'one of: 0, 2, 8' };
    expect(parameterChoices(width)).toEqual(['0']);
    expect(parameterHint(width)).not.toContain('8');
    for (const value of ['1', '-1', '0.1', '']) expect(error(zero, value)).toBeDefined();
  });

  it('rejects overflow and restricted writes while preserving explicit empty text', () => {
    const small = parameter({ type: 'int', declared_type: 'uint8' });
    for (const invalid of [-1, 1.5, 256, '', null]) {
      expect(prepareRuntimeSetting('example', small, invalid)).toHaveProperty('error');
    }
    expect(prepareRuntimeSetting('example', small, '0')).toEqual({ value: 0 });
    expect(prepareRuntimeSetting('example', parameter({ type: 'string' }), '')).toEqual({ value: '' });
    for (const updatePolicy of ['stopped', 'topology', 'future']) {
      expect(prepareRuntimeSetting('example', { ...small, updatePolicy }, '0')).toHaveProperty('error');
    }
  });

  it('compares adjacent wide integers exactly and keeps runtime decimal strings', () => {
    const limit = '18446744073709551614';
    const wide = parameter({ type: 'int', declared_type: 'uint64', maximum: limit });
    expect(parameterHint(wide)).toContain(limit);
    expect(inferControlWidgetInputKind(wide)).toBe('text');
    expect(prepareRuntimeSetting('example', wide, limit, { value: '1' })).toEqual({ value: limit });
    expect(error(wide, '18446744073709551615')).toBeDefined();
    expect(error(wide, '-1')).toBeDefined();
    expect(prepareRuntimeSetting('example', { ...wide, declaredType: undefined }, limit)).toEqual({ value: limit });
    expect(error({ ...wide, maximumExcluded: true }, limit)).toBeDefined();
    expect(error({ ...wide, maximumExcluded: true }, '18446744073709551613')).toBeUndefined();
    const list = parameter({ type: 'int', declared_type: 'int64', one_of: [0, '-9223372036854775807'] });
    expect(prepareRuntimeSetting('example', list, '0')).toEqual({ value: '0' });
    expect(prepareRuntimeSetting('example', list, '-9223372036854775807')).toEqual({ value: '-9223372036854775807' });
  });

  it('replaces numeric fallbacks but retains renderer and cross-field restrictions', () => {
    const sink = 'gr::studio::StudioDataSetSink<float32>';
    const opacity = parameter({ name: 'point_alpha', type: 'float', minimum: 0, maximum: 2 });
    const values = { point_alpha: literal('1.5') };
    expect(validateStudioProperties(sink, values)).toHaveProperty('point_alpha');
    expect(validateStudioProperties(sink, values, [opacity])).toEqual({});
    const transport = parameter({ name: 'transport', type: 'string', one_of: ['http_poll', 'websocket'] });
    expect(studioPropertyChoices(sink, 'transport', transport)).toEqual(['http_poll']);
    expect(prepareRuntimeSetting(sink, transport, 'websocket')).toHaveProperty('error');
    const axis = parameter({ name: 'x_min', type: 'float', minimum: 0 });
    expect(prepareRuntimeSetting(sink, axis, '4', { autoscale: false, x_max: 2 })).toHaveProperty('error');
    expect(validateStudioProperties(sink, { x_min: literal('4'), x_max: literal('2'), autoscale: literal('false') },
      [axis])).toHaveProperty('x_max');
  });
});
