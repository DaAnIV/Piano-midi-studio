import type { StandInk } from '../hooks/useStandInk';
import { SegmentedRadioGroup } from './SegmentedRadioGroup';

const control = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-slate-700';

export function StandInkControls({ ink, missing }: { ink: StandInk; missing: number }) {
  return (
    <div className="grid gap-2 text-sm">
      {ink.editing && (
        <>
          <SegmentedRadioGroup label="Annotation tool" options={[
            { id: 'pen', label: 'Pen' },
            { id: 'eraser', label: 'Eraser' },
          ]} value={ink.tool} onChange={tool => { if (!ink.drawing.current) ink.setTool(tool); }} />
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={ink.finger} onChange={(event) => { if (!ink.drawing.current) ink.setFinger(event.target.checked); }} />
            Draw with touch or mouse
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={control} onClick={ink.undo} disabled={!ink.canUndo}>Undo stroke</button>
            <button type="button" className={control} onClick={ink.redo} disabled={!ink.canRedo}>Redo stroke</button>
          </div>
        </>
      )}
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={ink.visible} onChange={(event) => { if (!ink.drawing.current) ink.setVisible(event.target.checked); }} />
        Show annotations
      </label>
      {missing > 0 && <p role="status">{missing} {missing === 1 ? 'stroke has' : 'strokes have'} a missing measure. The marks are still available in a library backup.</p>}
    </div>
  );
}
