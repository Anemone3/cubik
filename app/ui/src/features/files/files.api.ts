import type { FileEntry, Storage } from './files.models'
import { SAMPLE_FILES, SAMPLE_STORAGES } from './files.sample'

/**
 * The backend does not list files yet, so these answer with sample data. They
 * already have the shape of the calls they will become: when the Root serves
 * files, only this file changes.
 */
export const IS_SAMPLE_DATA = true

export function listStorages(): Promise<Storage[]> {
  return Promise.resolve(SAMPLE_STORAGES)
}

export function listFiles(): Promise<FileEntry[]> {
  return Promise.resolve(SAMPLE_FILES)
}
