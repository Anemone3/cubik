import { posix } from 'node:path';

import {
  hasControlCharacter,
  isWithin,
  SpaceLocationError,
  type SpaceLocation,
  type SpaceLocationStrategy,
} from './space-location';

const DRIVE_PATH = /^([a-z]):[\\/](.*)$/i;

// Characters Windows does not allow in a name.
const FORBIDDEN_CHARACTER = /[<>:"|?*]/;
// Windows drops a trailing dot or space, so the name typed is not the name used.
const TRAILING_DOT_OR_SPACE = /[ .]$/;
// Device names. Windows treats them as devices whatever the extension.
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
// Short 8.3 aliases such as PROGRA~1: a second name for a folder, which would
// walk past the checks on the real one.
const SHORT_ALIAS = /~\d/;

// Top-level folders that belong to Windows and to installed programs.
const SYSTEM_FOLDERS = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'system volume information',
  'recovery',
  'perflogs',
]);

/**
 * Windows: a Space is one folder, written the Windows way (`C:\Users\Ana\Cubik`).
 * Docker Desktop runs Linux in a virtual machine and exposes every disk under
 * one folder there, so the path is translated to that form before mounting.
 *
 * A Space may be a folder inside a user profile, or a folder on any disk that
 * is not Windows' own. Never a whole disk or a whole profile.
 */
export class WindowsSpaceLocationStrategy implements SpaceLocationStrategy {
  readonly hostOs = 'windows' as const;
  readonly allowedRoots: readonly string[];

  private readonly disksRoot: string;
  /** The allowed roots as Docker sees them, lower case: Windows ignores case. */
  private readonly mountRoots: readonly string[];

  constructor(
    allowedRoots: readonly string[],
    disksRoot: string,
    private readonly hostHome: string,
  ) {
    this.disksRoot = normalize(disksRoot);

    const roots = allowedRoots
      .map(normalize)
      .filter((root) => isWithin(root, this.disksRoot));

    this.mountRoots = roots.map((root) => root.toLowerCase());
    this.allowedRoots = roots
      .map((root) => this.toWindowsPath(root))
      .filter((root) => root !== null);
  }

  suggest(): string | null {
    if (!this.hostHome) return null;

    try {
      return this.resolve(`${this.hostHome}\\Cubik`).path;
    } catch {
      return null;
    }
  }

  resolve(input: string): SpaceLocation {
    // "Copy as path" in the Windows file explorer wraps the path in quotes.
    const typed = input
      .trim()
      .replace(/^"([^"]*)"$/, '$1')
      .trim();

    if (hasControlCharacter(typed)) {
      throw new SpaceLocationError('path_invalid');
    }

    // Leaves out relative paths and network shares, which Docker cannot mount.
    const match = DRIVE_PATH.exec(typed);

    if (!match) {
      throw new SpaceLocationError('path_not_absolute');
    }

    const segments = readSegments(match[2]);

    if (segments.length === 0) {
      throw new SpaceLocationError('path_too_broad');
    }

    const top = segments[0].toLowerCase();

    if (top.startsWith('$') || SYSTEM_FOLDERS.has(top)) {
      throw new SpaceLocationError('path_system');
    }
    if (top === 'users') {
      // `C:\Users` and `C:\Users\Ana` are every profile and a whole profile.
      if (segments.length < 3) {
        throw new SpaceLocationError('path_too_broad');
      }
      // Where programs keep their sessions and saved passwords.
      if (segments[2].toLowerCase() === 'appdata') {
        throw new SpaceLocationError('path_hidden');
      }
    }
    if (segments.some((segment) => segment.startsWith('.'))) {
      throw new SpaceLocationError('path_hidden');
    }

    const drive = match[1];
    const source = [this.disksRoot, drive.toLowerCase(), ...segments].join('/');

    if (!this.isAllowed(source)) {
      throw new SpaceLocationError('path_outside_roots');
    }

    return {
      path: `${drive.toUpperCase()}:\\${segments.join('\\')}`,
      source,
    };
  }

  overlaps(a: string, b: string): boolean {
    const first = a.toLowerCase().replaceAll('\\', '/');
    const second = b.toLowerCase().replaceAll('\\', '/');

    return isWithin(first, second) || isWithin(second, first);
  }

  creationBase(source: string): string | null {
    const parent = posix.dirname(source);

    // The disk itself is the highest a folder can be created from.
    if (parent === this.disksRoot || !isWithin(parent, this.disksRoot)) {
      return null;
    }

    const [, top, ...below] = parent
      .slice(this.disksRoot.length + 1)
      .split('/');

    // Creating a folder straight inside `Users` would be inventing a profile.
    if (top?.toLowerCase() === 'users' && below.length === 0) return null;

    return this.isAllowed(parent) ? parent : null;
  }

  private isAllowed(source: string): boolean {
    const folded = source.toLowerCase();

    return this.mountRoots.some((root) => isWithin(folded, root));
  }

  /** `null` for the folder that holds every disk: Windows has no name for it. */
  private toWindowsPath(source: string): string | null {
    const [drive, ...segments] = source
      .slice(this.disksRoot.length + 1)
      .split('/');

    if (!drive || !/^[a-z]$/i.test(drive)) return null;

    return `${drive.toUpperCase()}:\\${segments.join('\\')}`;
  }
}

function normalize(path: string): string {
  return posix.normalize(path.trim()).replace(/\/+$/, '');
}

/** The folders of a path, with `.` and `..` already resolved. */
function readSegments(path: string): string[] {
  const segments: string[] = [];

  for (const segment of path.split(/[\\/]+/)) {
    if (segment === '' || segment === '.') continue;

    if (segment === '..') {
      // Climbing above the disk is not a place.
      if (segments.pop() === undefined) {
        throw new SpaceLocationError('path_invalid');
      }
      continue;
    }

    if (
      FORBIDDEN_CHARACTER.test(segment) ||
      TRAILING_DOT_OR_SPACE.test(segment) ||
      DEVICE_NAME.test(segment) ||
      SHORT_ALIAS.test(segment)
    ) {
      throw new SpaceLocationError('path_invalid');
    }

    segments.push(segment);
  }

  return segments;
}
