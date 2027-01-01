import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { StandInk } from '../hooks/useStandInk';
import { sameInkAnchor, type InkAnchor, type InkPoint, type StandStroke } from '../types/standInk';

interface Gesture {
  pointerId: number;
  points: InkPoint[];
  erased: Set<string>;
}

const maxPoints = 4096;

function drawingPoint(event: PointerEvent<SVGSVGElement>): InkPoint {
  const box = event.currentTarget.getBoundingClientRect();
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  return [clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height)];
}

function eraseAt(strokes: StandStroke[], point: InkPoint, event: PointerEvent<SVGSVGElement>, erased: Set<string>) {
  const box = event.currentTarget.getBoundingClientRect();
  for (const stroke of strokes) {
    const hit = stroke.points.some(([x, y], index) => {
      const [previousX, previousY] = stroke.points[Math.max(0, index - 1)];
      const dx = (x - previousX) * box.width;
      const dy = (y - previousY) * box.height;
      const px = (point[0] - previousX) * box.width;
      const py = (point[1] - previousY) * box.height;
      const lengthSquared = dx * dx + dy * dy;
      const ratio = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      return Math.hypot(px - ratio * dx, py - ratio * dy) <= 16;
    });
    if (hit) erased.add(stroke.id);
  }
}

export function StandInkLayer({ ink, anchor }: { ink: StandInk; anchor: InkAnchor }) {
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);
  const [preview, setPreview] = useState<InkPoint[]>([]);
  const [erasedPreview, setErasedPreview] = useState<ReadonlySet<string>>(() => new Set());
  const strokes = ink.strokes.filter(stroke => sameInkAnchor(stroke.anchor, anchor));

  const drawing = ink.drawing;
  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    if (gesture.current) drawing.current = false;
  }, [drawing]);

  if (!ink.visible) return null;

  function schedulePreview() {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const current = gesture.current;
      setPreview(current ? [...current.points] : []);
      setErasedPreview(new Set(current?.erased));
    });
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (!ink.editing || ink.drawing.current || event.button !== 0 ||
        (event.pointerType !== 'pen' && !ink.finger)) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    ink.drawing.current = true;
    const point = drawingPoint(event);
    const current = { pointerId: event.pointerId, points: [] as InkPoint[], erased: new Set<string>() };
    if (ink.tool === 'eraser') eraseAt(strokes, point, event, current.erased);
    else current.points.push(point);
    gesture.current = current;
    schedulePreview();
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId) return;
    event.stopPropagation();
    const point = drawingPoint(event);
    if (ink.tool === 'eraser') {
      eraseAt(strokes, point, event, current.erased);
    } else if (current.points.length < maxPoints) {
      const last = current.points.at(-1);
      if (!last || Math.hypot(last[0] - point[0], last[1] - point[1]) > 0.001) current.points.push(point);
    }
    schedulePreview();
  }

  function end(event: PointerEvent<SVGSVGElement>, save: boolean) {
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId) return;
    event.stopPropagation();
    if (save) {
      move(event);
      const added = current.points.length ? [{
        id: crypto.randomUUID(), documentId: ink.documentId, anchor, points: current.points,
      }] : [];
      const removed = strokes.filter(stroke => current.erased.has(stroke.id));
      ink.commit({ added, removed });
    }
    gesture.current = null;
    ink.drawing.current = false;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    setPreview([]);
    setErasedPreview(new Set());
  }

  function renderStroke(points: InkPoint[], key: string) {
    if (points.length === 1) {
      return <circle key={key} cx={points[0][0] * 1000} cy={points[0][1] * 1000} r="3" fill="currentColor" />;
    }
    return (
      <polyline
        key={key}
        points={points.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    );
  }

  return (
    <svg
      aria-hidden="true"
      data-ink-anchor={`${anchor.kind}:${anchor.number}`}
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      className={`absolute inset-0 z-10 size-full overflow-visible text-blue-700 dark:text-sky-400 ${ink.editing
        ? ink.finger ? 'cursor-crosshair touch-none' : 'cursor-crosshair [touch-action:pan-y_pinch-zoom]'
        : 'pointer-events-none'}`}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(event) => end(event, true)}
      onPointerCancel={(event) => end(event, false)}
      onLostPointerCapture={(event) => end(event, false)}
      onClick={event => { if (ink.editing) event.stopPropagation(); }}
    >
      {strokes.filter(stroke => !erasedPreview.has(stroke.id)).map(stroke => renderStroke(stroke.points, stroke.id))}
      {preview.length > 0 && renderStroke(preview, 'preview')}
    </svg>
  );
}
