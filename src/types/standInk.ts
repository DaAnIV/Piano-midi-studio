export type InkPoint = [x: number, y: number];

export type InkAnchor = { kind: 'page' | 'measure'; number: number };

export interface StandStroke {
  id: string;
  documentId: string;
  anchor: InkAnchor;
  points: InkPoint[];
}

export function sameInkAnchor(a: InkAnchor, b: InkAnchor) {
  return a.kind === b.kind && a.number === b.number;
}

export async function referenceDocumentId(file: File) {
  if (!crypto.subtle) return `reference-file:${file.name}:${file.size}:${file.lastModified}`;
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const bytes = new Uint8Array(hash);
  return `reference:${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
