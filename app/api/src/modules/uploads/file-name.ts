import type { FileKind } from '../spaces/spaces.schema';

const EXTENSIONS: Record<Exclude<FileKind, 'other'>, readonly string[]> = {
  images: [
    'jpg',
    'jpeg',
    'png',
    'gif',
    'webp',
    'heic',
    'heif',
    'avif',
    'bmp',
    'tif',
    'tiff',
    'svg',
  ],
  videos: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi'],
  audio: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus'],
  documents: [
    'pdf',
    'doc',
    'docx',
    'xls',
    'xlsx',
    'ppt',
    'pptx',
    'odt',
    'ods',
    'odp',
    'txt',
    'md',
    'csv',
    'rtf',
    'epub',
  ],
  archives: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'],
};

const KIND_BY_EXTENSION = new Map<string, FileKind>(
  Object.entries(EXTENSIONS).flatMap(([kind, extensions]) =>
    extensions.map((extension) => [extension, kind as FileKind]),
  ),
);

/**
 * The category a Space filters by, from the name. The extension is what a
 * person sees and chooses by; what the bytes really are is not judged here.
 */
export function kindOfFile(name: string): FileKind {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';

  return KIND_BY_EXTENSION.get(extension) ?? 'other';
}

const MAX_NAME_LENGTH = 255;
// Separators, control characters and what Windows forbids in a name.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/;

/**
 * A file name as it may be kept: one name, never a path. `null` when it is
 * not one. The Root stores what it receives under keys of its own, so this
 * name is only ever data; it is still refused here if it could not become a
 * file inside a Space later.
 */
export function cleanFileName(input: string | null | undefined): string | null {
  // One form for the same letters, however the sender's system wrote them.
  const name = (input ?? '').normalize('NFC').trim();

  if (
    name === '' ||
    name === '.' ||
    name === '..' ||
    name.length > MAX_NAME_LENGTH ||
    FORBIDDEN.test(name) ||
    // Windows drops a final dot, which would make two names the same file.
    name.endsWith('.')
  ) {
    return null;
  }

  return name;
}
