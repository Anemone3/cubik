/**
 * The state of any async screen, as one value.
 *
 * `loading` and `error` can carry the previous data, so refreshing never blanks
 * the screen and a failed refetch keeps what the user was already reading.
 */
export type Resource<T> =
  | { status: 'loading'; data?: T }
  | { status: 'success'; data: T }
  | { status: 'error'; message: string; data?: T }

export const Resource = {
  loading: <T>(data?: T): Resource<T> => ({ status: 'loading', data }),
  success: <T>(data: T): Resource<T> => ({ status: 'success', data }),
  error: <T>(message: string, data?: T): Resource<T> => ({ status: 'error', message, data }),
}

/** Single place that turns an unknown thrown value into a readable message. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Error inesperado.'
}
