import { z } from "zod";

/* ---------------------------------- */
/* Query schema for listing commentary
/* ---------------------------------- */
export const listCommentaryQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(100).optional(),
});

export type ListCommentaryQuery = z.infer<
  typeof listCommentaryQuerySchema
>;

/* ---------------------------------- */
/* Schema for creating commentary
/* ---------------------------------- */
export const createCommentarySchema = z.object({
  minute: z.number().int().nonnegative(),

  sequence: z.number().int().optional(),

  period: z.string().optional(),

  eventType: z.string().optional(),

  actor: z.string().optional(),

  team: z.string().optional(),

  message: z.string().min(1),

  metadata: z.record(z.string(), z.any()).optional(),

  tags: z.array(z.string()).optional(),
});

export type CreateCommentary = z.infer<
  typeof createCommentarySchema
>;