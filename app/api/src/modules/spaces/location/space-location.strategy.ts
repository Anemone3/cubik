import { posix } from 'node:path';

import type { HostOs } from '../../../config/initializer/schema/schema-env';
import { LinuxSpaceLocationStrategy } from './linux-space-location.strategy';
import { isWithin, type SpaceLocationStrategy } from './space-location';
import { WindowsSpaceLocationStrategy } from './windows-space-location.strategy';

export {
  SpaceLocationError,
  type SpaceLocation,
  type SpaceLocationProblem,
  type SpaceLocationStrategy,
} from './space-location';

/** Where Docker Desktop with WSL 2 exposes the disks of a Windows machine. */
export const DOCKER_DESKTOP_DISKS_ROOT = '/run/desktop/mnt/host';

/**
 * `allowedRoots` are the folders Docker may mount, for every system at once.
 * Each strategy only gets the ones that mean something on its system.
 *
 * `null` while a system has no strategy yet: the UI says so instead of guessing.
 */
export function createSpaceLocationStrategy(
  hostOs: HostOs,
  allowedRoots: readonly string[],
  hostHome: string,
  windowsDisksRoot: string = DOCKER_DESKTOP_DISKS_ROOT,
): SpaceLocationStrategy | null {
  const disksRoot = posix.normalize(windowsDisksRoot.trim());
  const isWindowsRoot = (root: string) =>
    isWithin(posix.normalize(root.trim()), disksRoot);

  switch (hostOs) {
    case 'linux':
      return new LinuxSpaceLocationStrategy(
        allowedRoots.filter((root) => !isWindowsRoot(root)),
        hostHome,
      );
    case 'windows':
      return new WindowsSpaceLocationStrategy(
        allowedRoots.filter(isWindowsRoot),
        disksRoot,
        hostHome,
      );
    case 'macos':
      return null;
  }
}
