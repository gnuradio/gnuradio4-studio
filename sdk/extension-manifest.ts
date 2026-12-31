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

const declaration = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('measurement'), optional, self: z.literal(true).optional(), format: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal('parameter'), optional, access, ...display, type: text.optional(), self: name.optional() }).strict(),
  z.object({ kind: z.literal('variable'), optional, access, ...display, type: z.enum(['number', 'string', 'boolean']).optional() }).strict(),
]);

export const panelDefinition = z.object({
  id: viewId,
  title: text,
  entry: z.string().regex(/^[A-Za-z0-9_-]{1,80}\.mjs$/),
  configVersion: z.number().int().min(1).max(65535),
  blockTypes: z.array(z.string().min(1).max(256)).min(1).max(32).optional(),
  bindings: z.record(name, declaration).refine(row => Object.keys(row).length <= 32)
    .refine(row => Object.values(row).every(field =>
      field.kind === 'measurement' || field.minimum === undefined || field.maximum === undefined || field.minimum < field.maximum),
      'Minimum must be smaller than maximum.'),
}).strict().refine(view => view.blockTypes || !Object.values(view.bindings).some(
  binding => binding.kind !== 'variable' && binding.self), 'Self bindings require compatible block types.');

export const extensionManifest = z.object({
  id: z.string().max(96).regex(/^(?!builtin\.)([a-z][a-z0-9-]*\.)+[a-z][a-z0-9-]*$/),
  version: z.string().max(32).regex(/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/),
  schemaVersion: z.literal(3),
  studioApi: z.object({ major: z.literal(1), minMinor: z.union([z.literal(4), z.literal(5)]) }).strict(),
  panels: z.array(panelDefinition).min(1).max(16).refine(views => new Set(views.map(v => v.id)).size === views.length),
}).strict().refine(manifest => manifest.studioApi.minMinor >= 5 || manifest.panels.every(panel =>
  Object.values(panel.bindings).every(spec => spec.kind !== 'measurement' || !spec.self)),
  'Block-owned measurements require Studio API 1.5.');
