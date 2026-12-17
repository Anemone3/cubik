import { posix } from 'node:path';

import {
  hasControlCharacter,
  isWithin,
  SpaceLocationError,
  type SpaceLocation,
  type SpaceLocationStrategy,
} from './space-location';

// Parents of personal folders. One level below them is a whole home or a whole
// media mount point, which is more than a Space should take.
const PERSONAL_PARENTS = new Set(['/home', '/run/media']);

/**
 * Linux: a Space is one folder, named by its absolute path. The path is the
 * same on the machine and for Docker, so nothing is translated.
 */
export class LinuxSpaceLocationStrategy implements SpaceLocationStrategy {
  readonly hostOs = 'linux' as const;
  readonly allowedRoots: readonly string[];

  constructor(
    allowedRoots: readonly string[],
    private readonly hostHome: string,
  ) {
    this.allowedRoots = allowedRoots
      .map((root) => posix.normalize(root.trim()).replace(/\/+$/, ''))
      .filter((root) => root.startsWith('/') && root.length > 1);
  }

  suggest(): string | null {
    if (!this.hostHome) return null;

    try {
      return this.resolve(posix.join(this.hostHome, 'Cubik')).path;
    } catch {
      return null;
    }
  }

  resolve(input: string): SpaceLocation {
    const typed = input.trim();

    if (!typed.startsWith('/')) {
      throw new SpaceLocationError('path_not_absolute');
    }
    // Control characters have no place in a folder name and are how a path
    // gets smuggled past a check that only looks at the visible part.
    if (hasControlCharacter(typed)) {
      throw new SpaceLocationError('path_invalid');
    }

    // Resolves `..` and repeated slashes before anything is compared.
    const path = posix.normalize(typed).replace(/\/+$/, '');
    const root = this.allowedRoots.find((candidate) =>
      path.startsWith(`${candidate}/`),
    );

    if (!root) {
      throw new SpaceLocationError('path_outside_roots');
    }

    const below = path.slice(root.length + 1).split('/');

    if (PERSONAL_PARENTS.has(root) && below.length < 2) {
      throw new SpaceLocationError('path_too_broad');
    }
    // Hidden folders hold credentials and configuration (.ssh, .config).
    if (below.some((segment) => segment.startsWith('.'))) {
      throw new SpaceLocationError('path_hidden');
    }

    return { path, source: path };
  }

  overlaps(a: string, b: string): boolean {
    return isWithin(a, b) || isWithin(b, a);
  }

  creationBase(source: string): string | null {
    const parent = posix.dirname(source);
    const root = this.allowedRoots.find((candidate) =>
      isWithin(parent, candidate),
    );

    if (!root) return null;
    // Creating a folder straight inside /home would be inventing a home.
    if (PERSONAL_PARENTS.has(root) && parent === root) return null;

    return parent;
  }
}
