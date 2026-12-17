import type { HostOs } from '../../../config/initializer/schema/schema-env';

export type SpaceLocationProblem =
  | 'path_not_absolute'
  | 'path_invalid'
  | 'path_outside_roots'
  | 'path_too_broad'
  | 'path_hidden'
  | 'path_system';

/** Why a folder cannot hold a Space. The UI words it; this only names it. */
export class SpaceLocationError extends Error {
  constructor(readonly problem: SpaceLocationProblem) {
    super(`Space location rejected: ${problem}`);
    this.name = 'SpaceLocationError';
  }
}

/** One folder, named both ways. */
export interface SpaceLocation {
  /** As the person writes and reads it on their machine. */
  readonly path: string;
  /** As Docker mounts it. The same as `path` only where the machine is Linux. */
  readonly source: string;
}

/**
 * How one operating system names the folder a Space lives in. Each system
 * writes paths differently and exposes them to Docker differently, so the
 * rules are per system rather than a pile of conditions in one place.
 */
export interface SpaceLocationStrategy {
  readonly hostOs: HostOs;
  /** Folders a Space may live under, as the user would write them. */
  readonly allowedRoots: readonly string[];
  /** A folder to offer before the user types anything. */
  suggest(): string | null;
  /**
   * Turns what the user typed into the folder Docker mounts.
   * Throws `SpaceLocationError` when the folder cannot be used.
   */
  resolve(input: string): SpaceLocation;
  /** Whether one folder is the other or lies inside it. Both as `path`. */
  overlaps(a: string, b: string): boolean;
  /**
   * The folder above `source` that may be mounted for a moment to create what
   * is missing below it. `null` when going one higher would take more than
   * Cubik is allowed to touch, such as the parent of every home.
   */
  creationBase(source: string): string | null;
}

export function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);

    if (code < 0x20 || code === 0x7f) return true;
  }

  return false;
}

/** `path` is `root` or lies inside it. Both written with forward slashes. */
export function isWithin(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}
