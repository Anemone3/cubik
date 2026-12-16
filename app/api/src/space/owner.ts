import { stat } from 'node:fs/promises';

export type FolderOwner = 'person' | 'administrator';

/**
 * A Cubik container starts as root only to read who owns `folder`, then becomes
 * that user for good. What it writes belongs to the person, not to root, and
 * the process cannot get its privileges back.
 *
 * `administrator` means the folder is root's, so there is nobody to become.
 * Throws when `folder` is missing or is not a folder.
 */
export async function becomeOwnerOf(folder: string): Promise<FolderOwner> {
  const details = await stat(folder);

  if (!details.isDirectory()) {
    throw new Error(`${folder} is not a folder`);
  }
  if (details.uid === 0) return 'administrator';
  if (process.getuid?.() !== 0) return 'person';

  process.setgroups?.([]);
  process.setgid?.(details.gid);
  process.setuid?.(details.uid);

  return 'person';
}
