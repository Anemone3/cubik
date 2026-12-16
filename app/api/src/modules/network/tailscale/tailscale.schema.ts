import { z } from 'zod';

export const tailscaleStatusSchema = z.object({
  BackendState: z.string(),

  AuthURL: z.string().optional(),

  Self: z
    .object({
      DNSName: z.string().optional(),
    })
    .nullable()
    .optional(),
});

export type TailscaleStatus = z.infer<typeof tailscaleStatusSchema>;
