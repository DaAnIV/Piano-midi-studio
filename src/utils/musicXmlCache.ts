import { createStore, del, get, set } from 'idb-keyval';
import type { StorageWrite } from './studioStorage';

const store = createStore('concert_midi_studio_mxml_v1', 'raw_musicxml');
const memoryFallback = new Map<string, string>();
let activeWorkspace: string | null = null;

export function setMusicXmlWorkspace(workspace: string | null) {
  activeWorkspace = workspace;
}

function scopedKey(pieceId: string, workspace: string | null) {
  return workspace ? 'google:' + encodeURIComponent(workspace) + ':' + pieceId : pieceId;
}

export async function saveRawMusicXml(pieceId: string, xml: string, workspace = activeWorkspace): Promise<StorageWrite> {
  pieceId = scopedKey(pieceId, workspace);
  memoryFallback.set(pieceId, xml);
  try {
    await set(pieceId, xml, store);
    if (memoryFallback.get(pieceId) === xml) memoryFallback.delete(pieceId);
    return 'committed';
  } catch {
    return 'memory-only';
  }
}

export async function getRawMusicXml(pieceId: string, workspace = activeWorkspace): Promise<string | null> {
  pieceId = scopedKey(pieceId, workspace);
  const cached = memoryFallback.get(pieceId);
  if (cached !== undefined) return cached;
  const stored = await get<unknown>(pieceId, store);
  return typeof stored === 'string' ? stored : null;
}

export async function deleteRawMusicXml(pieceId: string, workspace = activeWorkspace): Promise<StorageWrite> {
  pieceId = scopedKey(pieceId, workspace);
  memoryFallback.delete(pieceId);
  try {
    await del(pieceId, store);
    return 'committed';
  } catch {
    return 'failed';
  }
}
