import type { FileKind, SpaceState } from '@/features/spaces'

/**
 * Somewhere files are kept: a Space, on this machine or on the Root. The
 * backend calls it a storage location.
 */
export interface Storage {
  /** Storage-location id used by indexed files. */
  id: string
  /** Space id used as the destination of an upload. */
  spaceId: string
  name: string
  /** The machine whose disk holds it. */
  deviceName: string
  /** Whether it lives on the Root running this dashboard. */
  local: boolean
  state: SpaceState
  /** Empty means any kind of file. */
  allowedKinds: FileKind[]
  /** The most it may hold. `null` means it has no limit of its own. */
  quotaBytes: number | null
  maxFiles: number | null
  maxFileBytes: number | null
  /** Free on the disk under it. `null` while the storage cannot say. */
  availableBytes: number | null
}

export type FileState = 'live' | 'cached' | 'preview' | 'unavailable'

/** A file of the cubicle, as a list shows it. Its content is not part of this. */
export interface FileEntry {
  id: string
  /** Opaque token of the current indexed version. */
  version: string
  storageId: string
  /** Folder inside the storage, `''` at its top. */
  folder: string
  name: string
  /** Lowercase, without the dot. `null` when the name has none. */
  extension: string | null
  kind: FileKind
  mimeType: string | null
  sizeBytes: number
  /** When it arrived in the cubicle. */
  uploadedAt: number
  /** When its content last changed. */
  modifiedAt: number
  state: FileState
}

const PREVIEWABLE_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif'])

export function isPreviewableImage(file: FileEntry): boolean {
  return file.kind === 'images' && PREVIEWABLE_IMAGE_EXTENSIONS.has(file.extension ?? '')
}
export interface KindUsage {
  kind: FileKind
  files: number
  bytes: number
}

export interface StorageSummary {
  usedBytes: number
  /**
   * The sum of the quotas. `null` when any storage has none: there is no
   * total to fill then, only what is used.
   */
  capacityBytes: number | null
  files: number
  /** Only the kinds that have files, the heaviest first. */
  byKind: KindUsage[]
}

/** What a set of storages holds, by kind of file. */
export function summarize(storages: Storage[], files: FileEntry[]): StorageSummary {
  const byKind = new Map<FileKind, KindUsage>()
  let usedBytes = 0

  for (const file of files) {
    const usage = byKind.get(file.kind) ?? { kind: file.kind, files: 0, bytes: 0 }

    usage.files++
    usage.bytes += file.sizeBytes
    usedBytes += file.sizeBytes
    byKind.set(file.kind, usage)
  }

  return {
    usedBytes,
    capacityBytes:
      storages.length > 0 && storages.every((storage) => storage.quotaBytes !== null)
        ? storages.reduce((total, storage) => total + (storage.quotaBytes ?? 0), 0)
        : null,
    files: files.length,
    byKind: [...byKind.values()].sort((a, b) => b.bytes - a.bytes),
  }
}

export interface FileFilter {
  /** `null` means every storage. */
  storageId: string | null
  /** `null` means every kind. */
  kind: FileKind | null
  /** Matched against the name, ignoring case and accents. */
  query: string
}

/** Lowercase and without accents, so «cancion» finds «Canción». */
function searchKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

export function filterFiles(files: FileEntry[], filter: FileFilter): FileEntry[] {
  const query = searchKey(filter.query.trim())

  return files.filter(
    (file) =>
      (filter.storageId === null || file.storageId === filter.storageId) &&
      (filter.kind === null || file.kind === filter.kind) &&
      (query === '' || searchKey(file.name).includes(query)),
  )
}

export type FileSort = 'name' | 'size' | 'uploaded' | 'modified'

/** Names from A to Z. Sizes and dates from the biggest and the newest. */
export function sortFiles(files: FileEntry[], sort: FileSort): FileEntry[] {
  const compare: Record<FileSort, (a: FileEntry, b: FileEntry) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }),
    size: (a, b) => b.sizeBytes - a.sizeBytes,
    uploaded: (a, b) => b.uploadedAt - a.uploadedAt,
    modified: (a, b) => b.modifiedAt - a.modifiedAt,
  }

  return [...files].sort(compare[sort])
}

export interface TrashEntry {
  id: string
  storageId: string
  folder: string
  name: string
  sizeBytes: number
  deletedAt: number
}
