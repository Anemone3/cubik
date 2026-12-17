import { apiUrl, getJson } from '@/shared/lib/http'

import type { FileEntry, Storage } from './files.models'

interface FilePage {
  items: FileEntry[]
  page: number
  pageSize: number
  total: number
}

export function listStorages(): Promise<Storage[]> {
  return getJson<Storage[]>('/files/storages')
}

export async function listFiles(): Promise<FileEntry[]> {
  const files: FileEntry[] = []
  const pageSize = 200

  for (let page = 1; ; page++) {
    const response = await getJson<FilePage>(`/files?page=${page}&pageSize=${pageSize}`)

    files.push(...response.items)
    if (files.length >= response.total || response.items.length === 0) return files
  }
}

export function fileContentUrl(id: string): string {
  return apiUrl(`/files/${encodeURIComponent(id)}/content`)
}

export function filePreviewUrl(id: string, variant: 'thumb' | 'medium', version: string): string {
  return apiUrl(
    `/files/${encodeURIComponent(id)}/preview?variant=${variant}&v=${encodeURIComponent(version)}`,
  )
}
