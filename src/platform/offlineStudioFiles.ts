import { createStore, delMany, get, getMany, keys, setMany } from 'idb-keyval';

const store = createStore('concert_midi_studio_documents_v1', 'files');

export interface OfflineStudioFile {
  id: string;
  name: string;
  type: string;
  createdAt: number;
  pieceId?: string;
}

export async function listOfflineStudioFiles(): Promise<OfflineStudioFile[]> {
  const metadata = (await keys(store)).filter((key) => typeof key === 'string' && key.startsWith('meta:'));
  if (metadata.length === 0) return [];
  const files = await getMany<OfflineStudioFile | undefined>(metadata, store);
  return files.filter((file): file is OfflineStudioFile => Boolean(file)).sort((a, b) => b.createdAt - a.createdAt);
}

export async function storeOfflineStudioFile(file: File, pieceId?: string, existingId?: string) {
  const id = existingId ?? crypto.randomUUID();
  const metadata = { id, name: file.name, type: file.type, createdAt: Date.now(), pieceId };
  await setMany([
    [`meta:${id}`, metadata],
    [`file:${id}`, file.slice(0, file.size, file.type)],
  ], store);
  return metadata;
}

export async function openOfflineStudioFile(metadata: OfflineStudioFile): Promise<File> {
  const blob = await get<Blob>(`file:${metadata.id}`, store);
  if (!blob) throw new Error('This offline copy is unavailable.');
  return new File([blob], metadata.name, { type: metadata.type, lastModified: metadata.createdAt });
}

export async function removeOfflineFilesForScore(id: string) {
  const files = await listOfflineStudioFiles();
  const removed = files.filter((file) => file.pieceId === id).flatMap((file) => [`meta:${file.id}`, `file:${file.id}`]);
  if (removed.length > 0) await delMany(removed, store);
}
