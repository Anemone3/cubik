import { z } from 'zod';

const displayName = z.string().trim().min(1).max(60);

export const configureCubicleSchema = z.object({
  cubicleName: displayName,
  ownerName: displayName,
});

export type ConfigureCubicle = z.infer<typeof configureCubicleSchema>;

export interface SetupState {
  /** `ready` once the cubicle has an owner. */
  configuration: 'pending' | 'ready';
  cubicleName: string;
  ownerName: string | null;
}
