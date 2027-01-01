import { takePlaybackEvents } from '../utils/recordingTracks';
import type { RecordingTake } from '../types/midi';
import type { ConcertGrandEngine } from './pianoEngine';

const sampleRate = 44100;
const channels = 2;
const tailSeconds = 2.75;
const quantumFrames = 128;
const chunkFrames = quantumFrames * Math.round((sampleRate * 0.5) / quantumFrames);
const pcmBlockFrames = 65536;

function assertNotAborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('WAV export canceled.', 'AbortError');
}

const yieldToBrowser = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));

export function pcmWaveHeader(frames: number, rate: number, channelCount: number) {
  const dataBytes = frames * channelCount * 2;
  if (!Number.isSafeInteger(dataBytes) || dataBytes > 0xffffffff - 36 || dataBytes < 0) {
    throw new Error('This take is too large for a PCM WAV file.');
  }
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channelCount * 2, true);
  view.setUint16(32, channelCount * 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
  return header;
}

async function encodeWave(buffer: AudioBuffer, header: ArrayBuffer, signal: AbortSignal, progress: (value: number) => void) {
  const streams = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const blocks: ArrayBuffer[] = [header];
  let peak = 0;
  for (let start = 0; start < buffer.length; start += pcmBlockFrames) {
    assertNotAborted(signal);
    const end = Math.min(buffer.length, start + pcmBlockFrames);
    for (const stream of streams) {
      for (let frame = start; frame < end; frame++) peak = Math.max(peak, Math.abs(stream[frame]));
    }
    progress(90 + 4 * end / buffer.length);
    await yieldToBrowser();
  }
  const scale = peak > 0.999 ? 0.999 / peak : 1;
  for (let start = 0; start < buffer.length; start += pcmBlockFrames) {
    assertNotAborted(signal);
    const end = Math.min(buffer.length, start + pcmBlockFrames);
    const block = new ArrayBuffer((end - start) * streams.length * 2);
    const view = new DataView(block);
    let position = 0;
    for (let frame = start; frame < end; frame++) {
      for (const stream of streams) {
        const sample = (stream[frame] || 0) * scale;
        view.setInt16(position, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
        position += 2;
      }
    }
    blocks.push(block);
    progress(94 + 6 * end / buffer.length);
    await yieldToBrowser();
  }
  assertNotAborted(signal);
  return new Blob(blocks, { type: 'audio/wav' });
}

export async function renderTakeWav(
  take: RecordingTake, source: ConcertGrandEngine, signal: AbortSignal, progress: (value: number) => void,
): Promise<Blob> {
  if (typeof OfflineAudioContext !== 'function' || typeof OfflineAudioContext.prototype.suspend !== 'function') {
    throw new Error('Local WAV rendering is unavailable in this browser.');
  }
  const events = takePlaybackEvents(take);
  if (!events.some(event => (event.status & 0xf0) === 0x90 && event.data2 > 0)) {
    throw new Error('This take has no notes to render.');
  }

  const takeEnd = Math.max(take.durationMs, events.at(-1)?.t ?? 0) / 1000;
  const frames = Math.ceil((takeEnd + tailSeconds) * sampleRate);
  const header = pcmWaveHeader(frames, sampleRate, channels);
  assertNotAborted(signal);
  const context = new OfflineAudioContext(channels, frames, sampleRate);
  const engine = source.createOfflineTransport(context);
  let position = 0;
  let released = false;

  function scheduleThrough(frame: number) {
    engine.pruneRenderedVoices();
    const endTime = frame / sampleRate;
    while (position < events.length && events[position].t / 1000 < endTime) {
      const { status, data1, data2, t } = events[position++];
      engine.scheduleTransportAtTime([status, data1, data2], Math.max(context.currentTime, t / 1000));
    }
    if (!released && endTime > takeEnd) {
      released = true;
      engine.releaseTransportAtTime(Math.max(context.currentTime, takeEnd));
    }
  }

  let boundary = Math.min(chunkFrames, frames);
  scheduleThrough(boundary);
  let paused = boundary < frames ? context.suspend(boundary / sampleRate) : null;
  const rendered = context.startRendering();
  void rendered.catch(() => {});
  try {
    while (paused) {
      await Promise.race([paused, rendered]);
      assertNotAborted(signal);
      progress(90 * boundary / frames);
      boundary = Math.min(frames, boundary + chunkFrames);
      scheduleThrough(boundary);
      paused = boundary < frames ? context.suspend(boundary / sampleRate) : null;
      await context.resume();
    }
    const output = await rendered;
    return await encodeWave(output, header, signal, progress);
  } catch (error) {
    engine.cancelTransport();
    if (context.state === 'suspended') void context.resume().catch(() => {});
    throw error;
  }
}
