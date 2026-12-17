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

  // Names Tailscale can issue an HTTPS certificate for. Empty until the
  // tailnet has HTTPS certificates turned on.
  CertDomains: z.array(z.string()).nullish(),
});

export type TailscaleStatus = z.infer<typeof tailscaleStatusSchema>;

/** What LocalAPI answers to `prefs`. Only the name asked for this machine. */
export const tailscalePrefsSchema = z.object({
  Hostname: z.string().optional(),
});
