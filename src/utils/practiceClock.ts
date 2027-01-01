interface Anchor {
  beat: number;
  timestamp: number;
  msPerBeat: number;
}

/** Piecewise beat mapping on the performance clock, including count-in beats. */
export class PracticeClock {
  private anchors: Anchor[];

  constructor(beat: number, timestamp: number, msPerBeat: number) {
    this.anchors = [{ beat, timestamp, msPerBeat }];
  }

  public beatAt(timestamp: number): number {
    const anchor = this.anchors.findLast((entry) => entry.timestamp <= timestamp) ?? this.anchors[0];
    return anchor.beat + (timestamp - anchor.timestamp) / anchor.msPerBeat;
  }

  public deadline(beat: number): number {
    const anchor = this.anchors.findLast((entry) => entry.beat <= beat) ?? this.anchors[0];
    return anchor.timestamp + (beat - anchor.beat) * anchor.msPerBeat;
  }

  public shiftTime(elapsed: number): void {
    for (const anchor of this.anchors) anchor.timestamp += elapsed;
  }

  public setTempo(msPerBeat: number, timestamp: number): void {
    const last = this.anchors.at(-1)!;
    if (last.msPerBeat === msPerBeat) return;
    const beat = this.beatAt(timestamp);
    if (last.timestamp === timestamp) last.msPerBeat = msPerBeat;
    else this.anchors.push({ beat, timestamp, msPerBeat });
  }
}

export function emitPracticeTicks(
  nextTick: number,
  beat: number,
  endBeat: number,
  emit: (tickBeat: number) => void,
): number {
  while (nextTick <= beat && nextTick < endBeat) emit(nextTick++);
  return nextTick;
}
