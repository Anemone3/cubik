import { z } from 'zod';

export const identitySchema = z.object({
  version: z.literal(1),
  cubicleId: z.uuid(),
  serverId: z.uuid(),
  name: z.string().min(1),
});

export type Identity = z.infer<typeof identitySchema>;
