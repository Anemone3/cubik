import { FILE_KIND_LABELS, type FileKind } from '@/features/spaces'
import { ICON } from '@/shared/ui/icons'

/**
 * How each kind of file looks. The colours are tokens of `main.css`, and the
 * class names are written whole so Tailwind finds them.
 */
export const FILE_KINDS: Record<FileKind, { label: string; iconPath: string; fill: string }> = {
  images: { label: FILE_KIND_LABELS.images, iconPath: ICON.image, fill: 'bg-kind-images' },
  videos: { label: FILE_KIND_LABELS.videos, iconPath: ICON.video, fill: 'bg-kind-videos' },
  audio: { label: FILE_KIND_LABELS.audio, iconPath: ICON.music, fill: 'bg-kind-audio' },
  documents: {
    label: FILE_KIND_LABELS.documents,
    iconPath: ICON.fileText,
    fill: 'bg-kind-documents',
  },
  archives: { label: FILE_KIND_LABELS.archives, iconPath: ICON.archive, fill: 'bg-kind-archives' },
  other: { label: FILE_KIND_LABELS.other, iconPath: ICON.file, fill: 'bg-kind-other' },
}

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
}

const KIND_BY_EXTENSION = new Map<string, FileKind>(
  Object.entries(EXTENSIONS).flatMap(([kind, extensions]) =>
    extensions.map((extension) => [extension, kind as FileKind]),
  ),
)

export function kindOfFileName(name: string): FileKind {
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''

  return KIND_BY_EXTENSION.get(extension) ?? 'other'
}
