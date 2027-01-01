import { useRef, useState } from 'react';
import type { StandStroke } from '../types/standInk';

type InkChange = { added: StandStroke[]; removed: StandStroke[] };

export interface StandInkStore {
  items: StandStroke[];
  edit: (change: (items: StandStroke[]) => StandStroke[]) => unknown;
}

function inverse(change: InkChange): InkChange {
  return { added: change.removed, removed: change.added };
}

export function useStandInk(store: StandInkStore, documentId: string) {
  const [editing, setEditing] = useState(false);
  const [visible, setVisible] = useState(true);
  const [finger, setFinger] = useState(false);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [history, setHistory] = useState<{ documentId: string; past: InkChange[]; future: InkChange[] }>({
    documentId, past: [], future: [],
  });
  const drawing = useRef(false);

  const past = history.documentId === documentId ? history.past : [];
  const future = history.documentId === documentId ? history.future : [];

  function apply(change: InkChange) {
    const removeIds = new Set(change.removed.map(stroke => stroke.id));
    const addIds = new Set(change.added.map(stroke => stroke.id));
    store.edit(previous => [
      ...previous.filter(stroke => !removeIds.has(stroke.id) && !addIds.has(stroke.id)),
      ...change.added,
    ]);
  }

  function commit(change: InkChange) {
    if (!change.added.length && !change.removed.length) return;
    apply(change);
    setHistory({ documentId, past: [...past, change], future: [] });
  }

  function undo() {
    const change = past.at(-1);
    if (!change || drawing.current) return;
    apply(inverse(change));
    setHistory({ documentId, past: past.slice(0, -1), future: [...future, change] });
  }

  function redo() {
    const change = future.at(-1);
    if (!change || drawing.current) return;
    apply(change);
    setHistory({ documentId, past: [...past, change], future: future.slice(0, -1) });
  }

  function toggleEditing() {
    if (drawing.current) return;
    if (!editing) setVisible(true);
    setEditing(value => !value);
  }

  return {
    documentId,
    strokes: store.items.filter(stroke => stroke.documentId === documentId),
    editing, setEditing, toggleEditing, visible, setVisible, finger, setFinger, tool, setTool,
    drawing, commit, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0,
  };
}

export type StandInk = ReturnType<typeof useStandInk>;
