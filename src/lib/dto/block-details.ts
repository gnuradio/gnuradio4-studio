import { z } from 'zod';
import type { RuntimeSettingsValue } from '../api/block-settings';

export const jsonLikeValueSchema: z.ZodType<RuntimeSettingsValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonLikeValueSchema), z.record(z.string(), jsonLikeValueSchema)]),
);

export const countSourceSchema = z.enum(['setting', 'snapshot', 'unknown']).catch('unknown').optional();

// Keep a malformed declaration local to its port. Never coerce an invalid extent to zero.
export const portDeclarationFields = {
  schema_version: z.number().int().nonnegative().safe().nullable().catch(null).optional(),
  collection_kind: z.enum(['single', 'fixed', 'dynamic', 'unknown']).catch('unknown').optional(),
  fixed_extent: z.number().int().nonnegative().safe().nullable().catch(null).optional(),
  port_kind: z.enum(['stream', 'message']).optional().catch(undefined),
  is_optional: z.boolean().optional().catch(undefined),
  is_synchronous: z.boolean().optional().catch(undefined),
};

export const blockPortDtoSchema = z
  .object({
    name: z.string(),
    type: z.string().optional(),
    description: z.string().optional(),
    direction: z.string().optional().catch('unknown'),
    cardinality_kind: z.string().optional(),
    current_port_count: z.number().optional(),
    expected_port_count: z.number().int().nonnegative().safe().optional().catch(undefined),
    min_port_count: z.number().optional(),
    max_port_count: z.number().optional(),
    count_source: countSourceSchema,
    size_parameter: z.string().optional(),
    ...portDeclarationFields,
  })
  .passthrough();

const endpointSchema = z.union([z.number().finite(), z.string().regex(/^[+-]?\d+$/)]);

export const parameterDeclarationFields = {
  declared_type: z.string().optional(),
  unit: z.string().optional(),
  limits: z.string().optional(),
  minimum: endpointSchema.optional(),
  maximum: endpointSchema.optional(),
  minimum_excluded: z.boolean().optional(),
  maximum_excluded: z.boolean().optional(),
  one_of: z.array(z.union([z.string(), z.number().finite(), z.boolean()])).optional(),
};

export const blockParameterDtoSchema = z
  .object({
    name: z.string(),
    type: z.string().optional(),
    required: z.boolean().optional(),
    default: jsonLikeValueSchema.optional(),
    summary: z.string().optional(),
    ...parameterDeclarationFields,
    runtime_mutability: z.string().optional(),
    update_policy: z.string().optional().catch('unknown'),
    value_kind: z.enum(['scalar', 'enum']).optional(),
    enum_choices: z.array(z.string()).optional(),
    enum_type: z.string().optional(),
  })
  .passthrough();

export const blockDetailsDtoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    category: z.string().optional(),
    summary: z.string().optional(),
    description: z.string().optional(),
    inputs: z.array(blockPortDtoSchema).optional(),
    outputs: z.array(blockPortDtoSchema).optional(),
    parameters: z.array(blockParameterDtoSchema).optional(),
  })
  .passthrough();

export const blockDetailsResponseSchema = z.union([
  blockDetailsDtoSchema,
  z.object({ block: blockDetailsDtoSchema }).passthrough(),
]);

export type BlockDetailsDto = z.infer<typeof blockDetailsDtoSchema>;
export type BlockDetailsResponseDto = z.infer<typeof blockDetailsResponseSchema>;
export type ParameterMetaDto = z.infer<typeof blockParameterDtoSchema>;
export type PortMetaDto = z.infer<typeof blockPortDtoSchema>;
