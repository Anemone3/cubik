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
