import { MidiVoiceOwners, type MidiVoiceSource } from './midiVoiceOwners';

interface TimedMessage {
  message: number[];
  source: MidiVoiceSource;
  deadline: number;
}

/** Rebuild the short timestamped queue when immediate input changes ownership. */
export class ScheduledMidiOutput {
  private pending: TimedMessage[] = [];
  private silent = false;
  private readonly actual: MidiVoiceOwners;
  private forecast: MidiVoiceOwners | null = null;
  private forecastDeadline = 0;

  constructor(
    private send: (message: number[], timestamp?: number) => void,
    private clear: (() => void) | undefined,
    private now = () => performance.now(),
  ) {
    this.actual = new MidiVoiceOwners((message) => {
      if (!this.silent) this.send(message);
    });
  }

  public apply(source: MidiVoiceSource, message: number[], deadline?: number): void {
    this.commitDue();
    if (this.clear && deadline !== undefined && deadline > this.now()) {
      this.pending.push({ message, source, deadline });
      this.forecastDeadline = deadline;
      this.forecast ??= this.actual.fork((output) => this.send(output, this.forecastDeadline));
      this.forecast.apply(source, message);
      return;
    }
    this.mutate(() => this.actual.apply(source, message));
  }

  public release(source?: MidiVoiceSource): void {
    this.commitDue();
    this.mutate(() => {
      this.pending = source ? this.pending.filter((event) => event.source !== source) : [];
      if (source) this.actual.release(source);
      else this.actual.releaseAll();
    });
  }

  private commitDue(): void {
    const now = this.now();
    this.silent = true;
    try {
      while (this.pending.length && this.pending[0].deadline <= now) {
        const event = this.pending.shift()!;
        this.actual.apply(event.source, event.message);
      }
    } finally {
      this.silent = false;
    }
    if (this.pending.length === 0) this.forecast = null;
  }

  private mutate(change: () => void): void {
    if (this.pending.length === 0) {
      change();
      return;
    }
    this.clear?.();
    change();
    this.forecast = this.actual.fork((message) => this.send(message, this.forecastDeadline));
    for (const event of this.pending) {
      this.forecastDeadline = event.deadline;
      this.forecast.apply(event.source, event.message);
    }
  }
}
