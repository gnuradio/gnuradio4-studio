import { z } from 'zod';

export const sessionStreamDtoSchema = z
  .object({
    id: z.string(),
    block_instance_name: z.string(),
    transport: z.string(),
    payload_format: z.string(),
    path: z.string(),
    ready: z.boolean(),
  })
  .passthrough();

export const sessionDtoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    state: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    last_error: z.string().nullable(),
    server_instance_id: z.string().optional(),
    execution_id: z.string().nullish(),
    completion_reason: z.string().nullish(),
    scheduler_id: z.string().optional(),
    streams: z.array(sessionStreamDtoSchema).optional(),
  })
  .passthrough();

export const sessionResponseSchema = z.union([
  sessionDtoSchema,
  z.object({ session: sessionDtoSchema }).passthrough(),
]);

export const sessionListResponseSchema = z.union([
  z.array(sessionDtoSchema),
  z.object({ sessions: z.array(sessionDtoSchema) }).passthrough(),
]);

export const sessionDeleteResponseSchema = z
  .union([
    z.object({ deleted: z.boolean().optional(), success: z.boolean().optional() }).passthrough(),
    z.object({}).passthrough(),
  ])
  .optional();

export type SessionDto = z.infer<typeof sessionDtoSchema>;
export type SessionStreamDto = z.infer<typeof sessionStreamDtoSchema>;
