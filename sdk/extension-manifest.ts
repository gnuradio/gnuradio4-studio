// SPDX-License-Identifier: MIT
import { z } from 'zod';

const name = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/).refine(value => !['__proto__', 'prototype', 'constructor'].includes(value));
const viewId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const text = z.string().min(1).max(100);
const access = z.enum(['read', 'write']);
const optional = z.boolean().optional();
const display = {
  unit: z.string().trim().max(24).optional(),
  minimum: z.number().finite().optional(),
  maximum: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
};

const blockType = z.string().min(1).max(256);
const blockTypes = z.array(blockType).min(1).max(32);
const sources = z.array(z.object({
  blockType,
  settings: z.record(name, z.string().max(8192)).refine(row => Object.keys(row).length <= 32).optional(),
}).strict()).min(1).max(16).optional();
const role = z.object({
  title: text,
  blockTypes,
  parameters: z.record(name, name).refine(row => Object.keys(row).length > 0 && Object.keys(row).length <= 32),
}).strict();

const declaration = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('measurement'), optional, self: z.literal(true).optional(), sources, format: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal('parameter'), optional, access, ...display, declaredType: text.optional(), type: text.optional(), self: name.optional() }).strict(),
  z.object({ kind: z.literal('variable'), optional, access, ...display, type: z.enum(['number', 'string', 'boolean']).optional() }).strict(),
]);

const dimension = z.number().int().min(1).max(8192);
const sizing = z.object({
  minWidth: dimension, minHeight: dimension,
  preferredWidth: dimension, preferredHeight: dimension,
  expandX: z.boolean().optional(), expandY: z.boolean().optional(),
  aspectRatio: z.number().finite().min(0.01).max(100).optional(),
}).strict().refine(s => s.preferredWidth >= s.minWidth && s.preferredHeight >= s.minHeight,
  'Preferred dimensions must cover minimum dimensions.');

export const panelDefinition = z.object({
  id: viewId,
  title: text,
  entry: z.string().regex(/^[A-Za-z0-9_-]{1,80}\.mjs$/),
  configVersion: z.number().int().min(1).max(65535),
  blockTypes: blockTypes.optional(),
  sizing: sizing.optional(),
  roles: z.record(name, role).refine(row => Object.keys(row).length > 0 && Object.keys(row).length <= 32).optional(),
  bindings: z.record(name, declaration).refine(row => Object.keys(row).length <= 32)
    .refine(row => Object.values(row).every(field =>
      field.kind === 'measurement' || field.minimum === undefined || field.maximum === undefined || field.minimum < field.maximum),
      'Minimum must be smaller than maximum.'),
}).strict().refine(view => view.blockTypes || !Object.values(view.bindings).some(
  binding => binding.kind !== 'variable' && binding.self), 'Self bindings require compatible block types.')
  .refine(view => {
    const used = new Set<string>();
    return Object.values(view.roles ?? {}).every(role => {
      const fields = Object.keys(role.parameters);
      const first = view.bindings[fields[0]];
      return fields.every(key => {
        const spec = view.bindings[key];
        if (used.has(key) || spec?.kind !== 'parameter' || spec.self || !!spec.optional !== !!first?.optional) return false;
        used.add(key);
        return true;
      });
    });
  }, 'Each role must reference distinct non-self parameter bindings with the same optionality.');

export const extensionManifest = z.object({
  id: z.string().max(96).regex(/^(?!builtin\.)([a-z][a-z0-9-]*\.)+[a-z][a-z0-9-]*$/),
  version: z.string().max(32).regex(/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/),
  schemaVersion: z.literal(3),
  studioApi: z.object({ major: z.literal(1), minMinor: z.union([z.literal(4), z.literal(5), z.literal(6), z.literal(7)]) }).strict(),
  panels: z.array(panelDefinition).min(1).max(16).refine(views => new Set(views.map(v => v.id)).size === views.length),
}).strict().refine(manifest => manifest.studioApi.minMinor >= 5 || manifest.panels.every(panel =>
  Object.values(panel.bindings).every(spec => spec.kind !== 'measurement' || !spec.self)),
  'Block-owned measurements require Studio API 1.5.')
  .refine(manifest => manifest.studioApi.minMinor >= 6 || manifest.panels.every(panel =>
    !panel.roles && Object.values(panel.bindings).every(spec =>
      !(spec.kind === 'measurement' && spec.sources || spec.kind === 'parameter' && spec.declaredType))),
    'Roles, source requirements and declared types require Studio API 1.6.')
  .refine(manifest => manifest.studioApi.minMinor >= 7 || manifest.panels.every(panel => !panel.sizing),
    'Sizing requires Studio API 1.7.');
