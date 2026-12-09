import { z } from 'zod';

export const required = (field: string, options?: { default?: string }) => {
  const schema = z.string().min(1, `${field} is required`);

  return options?.default !== undefined
    ? schema.default(options.default)
    : schema;
};

export const required_number = (
  field: string,
  options?: { default?: number },
) => {
  const schema = z.coerce.number().min(4, `${field} must be a valid number`);
  return options?.default !== undefined
    ? schema.default(options.default)
    : schema;
};

export const required_boolean = (
  field: string,
  { default: defaultValue }: { default: boolean },
) =>
  z
    .enum(['true', 'false'], { message: `${field} must be true or false` })
    .transform((v) => v === 'true')
    .default(defaultValue);
