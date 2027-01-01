import type { RecordingTake } from '../src/types/midi';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';

declare global {
  interface Window {
    sendStudioTestMidi(data: number[]): void;
    studioTestOutput: number[][];
    studioSecondTestOutput: number[][];
  }
}

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin;
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});

const musicXml = `<?xml version="1.0"?>
<score-partwise version="4.0">
  <work><work-title>Browser practice fixture</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes>
      <divisions>1</divisions><key><fifths>0</fifths></key>
      <time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves>
      <clef number="1"><sign>G</sign><line>2</line></clef>
      <clef number="2"><sign>F</sign><line>4</line></clef>
    </attributes>
    <direction><sound tempo="120"/></direction>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
    <backup><duration>4</duration></backup>
    <note><pitch><step>G</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
  </measure></part>
</score-partwise>`;

const mxlFixture = {
  name: 'practice.mxl',
  mimeType: 'application/vnd.recordare.musicxml',
  buffer: Buffer.from(zipSync({
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'),
    'score.xml': strToU8(musicXml),
  })),
};
const midiFixture = {
  name: 'reference.mid',
  mimeType: 'audio/midi',
  buffer: Buffer.from('4d546864000000060000000101e04d54726b0000000d00903c408360803c0000ff2f00', 'hex'),
};

async function importScore(page: Page) {
  await expect(page.getByRole('button', { name: 'Upload Sheet', exact: true })).toBeEnabled();
  await page.locator('input[type=file]').setInputFiles({
    name: 'Browser practice fixture.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(musicXml),
  });
  await expect(page.getByLabel('Select practice piece').locator('option:checked')).toHaveText(/Browser practice fixture/);
  await expect(page.getByRole('button', { name: 'Jump to measure 1', exact: true })).toBeVisible();
}

async function mockMidi(page: Page, withOutput = false, withSecondOutput = false) {
  await page.addInitScript(({ includeOutput, includeSecondOutput }) => {
    const input = {
      id: 'isolated-keyboard', name: 'Isolated browser piano', state: 'connected',
      onmidimessage: null as ((event: { data: Uint8Array; timeStamp: number }) => void) | null,
    };
    Object.defineProperty(window, 'sendStudioTestMidi', {
      value: (data: number[]) => input.onmidimessage?.({ data: Uint8Array.from(data), timeStamp: performance.now() }),
    });
    window.studioTestOutput = [];
    const output = {
      id: 'isolated-piano-output', name: input.name, state: 'connected',
      send(data: number[]) { window.studioTestOutput.push([...data]); },
    };
    window.studioSecondTestOutput = [];
    const secondOutput = {
      id: 'isolated-synth-output', name: 'Isolated browser synth', state: 'connected',
      send(data: number[]) { window.studioSecondTestOutput.push([...data]); },
    };
    const outputs = new Map(includeOutput ? [[output.id, output]] : []);
    if (includeSecondOutput) outputs.set(secondOutput.id, secondOutput);
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: async () => ({
        inputs: new Map([[input.id, input]]),
        outputs,
        onstatechange: null,
      }),
    });
  }, { includeOutput: withOutput, includeSecondOutput: withSecondOutput });
}

async function persistedTakes(page: Page) {
  return page.evaluate(() => new Promise<RecordingTake[]>((resolve, reject) => {
    const open = indexedDB.open('concert_midi_studio_data_v1');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      if (!database.objectStoreNames.contains('kv')) {
        database.close();
        resolve([]);
        return;
      }
      const request = database.transaction('kv').objectStore('kv').get('takes_v1');
      request.onerror = () => { database.close(); reject(request.error); };
      request.onsuccess = () => {
        database.close();
        resolve(Array.isArray(request.result) ? request.result : []);
      };
    };
  }));
}

async function openRecorder(page: Page) {
  await mockMidi(page);
  await page.goto('./#settings-connections');
  await page.getByRole('button', { name: 'Connect USB MIDI', exact: true }).click();
  await expect(page.getByRole('button', { name: /Refresh USB MIDI/ })).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Play', exact: true }).click();
}

async function recordTake(page: Page) {
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.evaluate(() => {
    window.sendStudioTestMidi([0x90, 62, 90]);
    window.sendStudioTestMidi([0x80, 62, 0]);
  });
  await page.getByRole('button', { name: 'Stop Rec', exact: true }).click();
}

test('Settings groups account preferences, connections, and playback', async ({ page }) => {
  await mockMidi(page, true, true);
  await page.goto('./#settings');
  const tabs = page.getByRole('tablist', { name: 'Settings sections' });
  const general = tabs.getByRole('tab', { name: 'General', exact: true });
  await expect(general).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('group', { name: 'Color theme' })).toBeVisible();
  await expect(page.getByText('Google Sync', { exact: true })).toBeVisible();
  await general.focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Connections' })).toBeFocused();
  await expect(page).toHaveURL(/#settings-connections$/);
  await page.getByRole('button', { name: 'Device profiles', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Data' })).toBeFocused();
  await expect(page).toHaveURL(/#settings-general$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'MIDI inputs' })).toBeVisible();
  await page.goForward();
  await expect(general).toHaveAttribute('aria-selected', 'true');

  await page.goto('./#settings-sound');
  await expect(page.getByText(/^No MIDI output connected/)).toBeVisible();
  await page.getByRole('button', { name: 'Test device audio' }).click();
  await expect(page.getByText(/^Test note sent to Device Audio/)).toBeVisible();
  await page.getByRole('button', { name: 'Open Connections' }).click();
  await expect(tabs.getByRole('tab', { name: 'Connections' })).toBeFocused();
  await page.getByRole('button', { name: 'Connect USB MIDI', exact: true }).click();
  await page.getByRole('button', { name: 'Sound output and tests' }).click();
  await expect(page.getByRole('heading', { name: 'Playback and output' })).toBeFocused();

  const output = page.getByLabel('Hardware MIDI output', { exact: true });
  await output.selectOption('isolated-synth-output');
  await expect(page.getByText('Active MIDI output: Isolated browser synth')).toBeVisible();
  await page.getByRole('button', { name: 'Test selected MIDI output' }).click();
  await expect(page.getByText(/^Test note sent to Isolated browser synth/)).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    window.studioSecondTestOutput.some(([type, note, velocity]) => type === 0x90 && note === 60 && velocity === 88)
  )).toBe(true);

  await page.reload();
  await expect(tabs.getByRole('tab', { name: 'Sound' })).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab', { name: 'Connections' }).click();
  await page.getByRole('button', { name: /^(Connect|Refresh) USB MIDI/ }).click();
  await page.getByRole('button', { name: 'Sound output and tests' }).click();
  await expect(output).toHaveValue('isolated-synth-output');
  await page.goto('./#settings-pedals');
  await expect(tabs.getByRole('tab', { name: 'Pedals' })).toHaveAttribute('aria-selected', 'true');
});

test('Play shows and clears live MIDI activity in and out of full screen', async ({ page }, testInfo) => {
  await mockMidi(page, true, true);
  await page.goto('./#settings-connections');
  await page.getByRole('button', { name: 'Connect USB MIDI', exact: true }).click();
  await page.getByRole('button', { name: 'Sound output and tests' }).click();
  await page.getByLabel('Hardware MIDI output', { exact: true }).selectOption('isolated-synth-output');
  await page.getByText('MIDI Out Thru', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'MIDI Out Thru', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Back to Play' }).click();

  const activity = page.getByRole('group', { name: 'MIDI activity' });
  const keys = activity.getByText('Keys In', { exact: true });
  const pedal = activity.getByText('Pedal In', { exact: true });
  const out = activity.getByText('MIDI Out', { exact: true });
  await expect(activity).toBeVisible();
  await expect(out).toHaveAttribute('data-active', 'false');
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.evaluate(() => window.sendStudioTestMidi([0x90, 62, 90]));
  await expect(keys).toHaveAttribute('data-active', 'true');
  await expect(out).toHaveAttribute('data-active', 'true');
  await expect(pedal).toHaveAttribute('data-active', 'false');
  await page.clock.runFor(150);
  await expect(keys).toHaveAttribute('data-active', 'false');
  await expect(out).toHaveAttribute('data-active', 'false');

  await page.evaluate(() => {
    window.sendStudioTestMidi([0x80, 62, 0]);
    window.sendStudioTestMidi([0xb0, 64, 127]);
  });
  await expect(pedal).toHaveAttribute('data-active', 'true');
  await page.clock.runFor(150);
  await expect(pedal).toHaveAttribute('data-active', 'false');
  await page.clock.resume();
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 844, height: 390 });
  await page.getByRole('button', { name: 'Full Screen', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Performance' }).getByRole('group', { name: 'MIDI activity' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exit Full Screen' })).toBeVisible();
});

test('restores Local Control on suspend and keeps it on in MIDI Out Thru', async ({ page }) => {
  await mockMidi(page, true);
  await page.goto('./#settings-connections');
  await page.getByRole('button', { name: 'Connect USB MIDI', exact: true }).click();
  const controls = () => page.evaluate(() => window.studioTestOutput.filter((message) => message[1] === 122).map((message) => message[2]));
  await expect.poll(controls).toEqual([0]);
  await page.evaluate(() => window.dispatchEvent(new Event('studio-native-suspend')));
  await expect.poll(controls).toEqual([0, 127]);
  await page.evaluate(() => window.dispatchEvent(new Event('studio-native-resume')));
  await expect.poll(controls).toEqual([0, 127, 0]);

  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByText('Advanced play controls', { exact: true }).click();
  await page.getByRole('radio', { name: 'Device Audio', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'MIDI Out Thru', exact: true })).toBeChecked();
  await expect.poll(controls).toEqual([0, 127, 0, 127]);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('studio-native-suspend'));
    window.dispatchEvent(new Event('studio-native-resume'));
  });
  expect(await controls()).toEqual([0, 127, 0, 127]);
});

test('a second tab preserves the first recording and deletion keeps the other take', async ({ page, context }) => {
  const second = await context.newPage();
  await openRecorder(page);
  await openRecorder(second);
  await page.clock.install();
  await recordTake(page);
  await expect.poll(() => persistedTakes(page)).toHaveLength(1);
  const [first] = await persistedTakes(page);
  await recordTake(second);
  await expect.poll(() => persistedTakes(second)).toHaveLength(2);
  await page.getByText('Saved Takes (1)', { exact: false }).click();
  await page.getByRole('button', { name: 'Delete Studio Take 1', exact: true }).click();
  await page.clock.fastForward(16000);
  await expect.poll(() => persistedTakes(page)).toHaveLength(1);
  expect((await persistedTakes(page))[0].id).not.toBe(first.id);
});

test('overdub snapshots a held pedal without backdating the first new press', async ({ page }) => {
  await openRecorder(page);
  await recordTake(page);
  await page.evaluate(() => window.sendStudioTestMidi([0xb0, 67, 127]));
  await page.getByRole('button', { name: 'Record track 2' }).click();
  await page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 150));
    window.sendStudioTestMidi([0xb0, 64, 127]);
  });
  await page.getByRole('button', { name: 'Save track 2' }).click();
  await expect.poll(async () => (await persistedTakes(page))[0]?.version).toBe(2);
  const [take] = await persistedTakes(page);
  if (take.version !== 2) throw new Error('Missing overdub');
  const events = take.tracks[1].events;
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({ data1: 67, t: 0 });
  expect(events[1].data1).toBe(64);
  expect(events[1].t).toBeGreaterThan(0);
});

test('records mock MIDI, reloads the take, and exports it on a Pages subpath', async ({ page }) => {
  await openRecorder(page);
  await recordTake(page);
  await expect(page.getByText('Saved Takes (1)', { exact: false })).toBeVisible();
  await expect.poll(() => persistedTakes(page)).toHaveLength(1);
  await page.reload();
  await page.getByText('Saved Takes (1)', { exact: false }).click();
  await expect(page.getByText(/2 events/)).toBeVisible();
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Studio Take 1 as MIDI', exact: true }).click();
  const download = await downloadReady;
  expect(download.suggestedFilename()).toBe('Studio Take 1.mid');
});

test('Add a piece opens a keyboard-accessible picker for MXL and MIDI', async ({ page }) => {
  await page.goto('./#train');
  await page.getByText('Score library', { exact: true }).click();
  const add = page.getByRole('button', { name: 'Add piece', exact: true });
  await add.click();

  const form = page.getByRole('form', { name: 'Add a piece' });
  await expect(form.getByRole('heading', { name: 'Add a piece' })).toBeFocused();
  const title = form.getByLabel('Piece title');
  await expect(title).toBeInViewport();
  const picker = form.getByRole('button', { name: 'Choose files', exact: true });
  await expect(picker).toBeInViewport();
  const chooserReady = page.waitForEvent('filechooser');
  await picker.press('Space');
  const chooser = await chooserReady;
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles([mxlFixture, midiFixture]);
  await expect(title).toHaveValue('Browser practice fixture');
  await expect(form.getByRole('radio', { name: 'Practice source practice.mxl' })).toBeChecked();
  await expect(form.getByText('Reference playback', { exact: true })).toBeVisible();
  await title.fill('My library piece');
  await form.getByRole('button', { name: 'Save piece' }).click();
  await expect(form).toBeHidden();
  await expect(add).toBeFocused();
  await expect(page.getByLabel('Select practice piece').locator('option:checked')).toHaveText(/^My library piece \(/);
});

test('Android score pickers accept MXL files with a generic MIME type', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone');
  await page.addInitScript(() => {
    Reflect.set(window, 'Capacitor', { getPlatform: () => 'android' });
    Reflect.set(window, 'androidBridge', {});
  });
  await page.goto('./#train');
  await expect(page.locator('input[type=file]')).not.toHaveAttribute('accept');
  await page.getByText('Score library', { exact: true }).click();
  await page.getByRole('button', { name: 'Add piece', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a piece' });
  const input = form.locator('input[type=file]');
  await expect(input).not.toHaveAttribute('accept');
  await input.setInputFiles([{ ...mxlFixture, mimeType: 'application/octet-stream' }, midiFixture]);
  await expect(form.getByRole('radio', { name: 'Practice source practice.mxl' })).toBeChecked();
  await form.getByRole('button', { name: 'Save piece' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByLabel('Select practice piece').locator('option:checked')).toHaveText(/Browser practice fixture/);
});

test('a bad reference or storage failure keeps the selected practice file available', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'score_library_v2' && sessionStorage.getItem('block-score-write')) {
        throw new DOMException('Simulated quota error', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await page.goto('./#train');
  await page.getByText('Score library', { exact: true }).click();
  await page.getByRole('button', { name: 'Add piece', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a piece' });
  const input = form.locator('input[type=file]');
  await input.setInputFiles([mxlFixture, { ...midiFixture, name: 'broken.mid', buffer: Buffer.from('invalid') }]);
  await expect(form.getByText(/broken\.mid.*valid Standard MIDI/)).toBeVisible();
  await expect(form.getByRole('radio', { name: 'Practice source practice.mxl' })).toBeChecked();
  await input.setInputFiles(midiFixture);
  await expect(form.getByText('Reference playback', { exact: true })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('block-score-write', 'yes'));
  const save = form.getByRole('button', { name: 'Save piece' });
  await save.click();
  await expect(form.getByText(/could not be saved to browser storage/)).toBeVisible();
  await expect(form.getByRole('radio')).toHaveCount(2);
  await page.evaluate(() => sessionStorage.removeItem('block-score-write'));
  await save.click();
  await expect(form).toBeHidden();
  await page.reload();
  await expect(page.getByLabel('Select practice piece').locator('option:checked')).toHaveText(/Browser practice fixture/);
});

test('fullscreen Train keeps the score and primary actions visible on phones', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  if (phone) {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => {
      Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { value: undefined });
    });
  }
  await page.goto('./#train');
  const staff = page.getByRole('region', { name: 'Live interactive engraved grand staff sheet music' });
  const secondMeasure = staff.getByRole('button', { name: 'Jump to measure 2', exact: true });
  await expect(secondMeasure).toBeAttached();
  await staff.getByRole('button', { name: 'Full Screen', exact: true }).click();

  await expect(staff.getByRole('button', { name: 'Practice', exact: true })).toBeInViewport();
  const hands = staff.getByRole('group', { name: 'Hand filter' });
  if (phone) {
    const more = staff.getByText('More', { exact: true });
    const panel = staff.getByRole('region', { name: 'More fullscreen practice controls' });
    await expect(staff.getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
    await expect(hands).toBeHidden();
    await expect(panel).toBeHidden();
    const score = staff.locator('.studio-scroll').first();
    const before = await score.boundingBox();
    await more.tap();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('slider', { name: 'Full screen tempo speed' })).toBeVisible();
    await expect(panel.getByRole('group', { name: 'Score layout mode' })).toBeVisible();
    await expect(panel.getByRole('spinbutton', { name: 'Go to measure number' })).toHaveCount(0);
    expect((await score.boundingBox())?.y).toBeCloseTo(before!.y);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(more).toBeFocused();

    await secondMeasure.tap();
    await expect(secondMeasure).toHaveAttribute('aria-current', 'location');
    await staff.getByRole('button', { name: 'Practice', exact: true }).tap();
    await expect(staff.getByRole('button', { name: 'Stop & Grade', exact: true })).toBeInViewport();
    await staff.getByRole('button', { name: 'Stop & Grade', exact: true }).tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(staff.getByRole('button', { name: 'Practice', exact: true })).toBeInViewport();
    await expect(staff.getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
    await expect(hands).toBeHidden();
    await expect(panel).toBeHidden();
    await more.tap();
    await expect(hands).toBeVisible();
    await panel.getByRole('button', { name: 'Exit full screen', exact: true }).tap();
  } else {
    await expect(staff.getByRole('button', { name: 'Play Piece', exact: true })).toBeVisible();
    await expect(hands).toBeVisible();
    await expect(staff.getByRole('spinbutton', { name: 'Go to measure number' })).toBeVisible();
    await staff.getByRole('button', { name: 'Exit', exact: true }).click();
  }
  await expect(staff.getByRole('button', { name: 'Full Screen', exact: true })).toBeVisible();
});

for (const mode of ['Wait', 'Tempo'] as const) {
  for (const [hand, keys] of [
    ['Both Hands', ['KeyQ', 'KeyB']],
    ['Right Only', ['KeyQ']],
    ['Left Only', ['KeyB']],
  ] as const) {
    test(`imports and grades ${mode} practice with ${hand}`, async ({ page }) => {
      await page.clock.install();
      await page.goto('./#train');
      await importScore(page);
      await page.getByRole('button', { name: hand, exact: true }).click();
      await page.getByRole('button', { name: `${mode} Mode`, exact: true }).click();
      await page.getByRole('button', { name: 'Start Practice', exact: true }).click();
      if (mode === 'Tempo') await page.clock.runFor(2010);
      for (const key of keys) await page.keyboard.down(key);
      for (const key of keys) await page.keyboard.up(key);
      if (mode === 'Tempo') await page.clock.runFor(2500);
      const attempted = page.getByRole('progressbar', { name: 'Attempted targets' });
      await expect(attempted).toHaveAttribute('value', String(keys.length));
      await expect(attempted).toHaveAttribute('max', String(keys.length));
      await expect(page.getByText('Attempted Accuracy', { exact: true }).locator('..')).toContainText('100%');
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Practice History (1)' })).toBeVisible();
    });
  }
}

test('queued recordings survive a startup database error and retry', async ({ page }) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      if (args[0] === 'concert_midi_studio_data_v1' && !sessionStorage.getItem('allow-storage')) {
        throw new DOMException('Simulated blocked storage', 'SecurityError');
      }
      return open.apply(this, args);
    };
  });
  await page.goto('./#play');
  await expect(page.getByRole('button', { name: 'Retry storage' })).toBeVisible();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.keyboard.press('KeyQ');
  await page.getByRole('button', { name: 'Stop Rec', exact: true }).click();
  await page.evaluate(() => sessionStorage.setItem('allow-storage', '1'));
  await page.getByRole('button', { name: 'Retry storage' }).click();
  await expect(page.getByRole('button', { name: 'Retry storage' })).toBeHidden();
  await expect.poll(() => persistedTakes(page)).toHaveLength(1);
  await page.reload();
  await expect(page.getByText('Saved Takes (1)', { exact: false })).toBeVisible();
});

test('keyboard navigation and an accessibility scan cover the primary controls', async ({ page }, testInfo) => {
  await page.goto('./#play');
  await expect(page.getByRole('region', { name: 'Performance' })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const scan = testInfo.outputPath(`accessibility-${colorScheme}.json`);
    await writeFile(scan, JSON.stringify(axe.violations, null, 2));
    await testInfo.attach(`accessibility-${colorScheme}`, { contentType: 'application/json', path: scan });
    expect(axe.violations).toEqual([]);
  }
  await page.getByText('Advanced play controls', { exact: true }).focus();
  await page.keyboard.press('Space');
  const mode = page.getByRole('radio', { name: 'Device Audio', exact: true });
  await expect(mode).toBeChecked();
  await mode.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'MIDI Out Thru', exact: true })).toBeChecked();
  await page.goto('./#settings-sound');
  const sound = page.getByRole('tab', { name: 'Sound', exact: true });
  await sound.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /^Pedals(?: \(\d+\))?$/ })).toBeFocused();
});

test('Google Sync retries a committed upload and restores a score in another browser', async ({ browser, page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone');
  const files = new Map<string, { name: string; bytes: Buffer }>();
  let allocated = 0;
  let interruptBatch = true;
  let retriedBatch = false;

  async function mockGoogle(context: ReturnType<Page['context']>) {
    await context.route('https://accounts.google.com/gsi/client', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.google = { accounts: { oauth2: { initTokenClient: options => ({
        requestAccessToken: () => options.callback({
          access_token: 'sync-fixture-token', expires_in: 3600, scope: options.scope
        })
      }) } } };`,
    }));
    await context.route('https://www.googleapis.com/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
      };
      const json = (data: unknown, status = 200) => route.fulfill({ status, headers, json: data });
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.pathname.endsWith('/about')) return json({ user: { permissionId: 'fixture-account', emailAddress: 'piano@example.test' } });
      if (url.pathname.endsWith('/generateIds')) return json({ ids: ['file' + ++allocated] });
      if (request.method() === 'POST') {
        const boundary = request.headers()['content-type'].split('boundary=')[1];
        const bytes = request.postDataBuffer()!;
        const metadataStart = bytes.indexOf('\r\n\r\n') + 4;
        const metadataEnd = bytes.indexOf('\r\n--' + boundary, metadataStart);
        const metadata = JSON.parse(bytes.subarray(metadataStart, metadataEnd).toString()) as { name: string; id: string };
        if (files.has(metadata.id)) {
          if (metadata.name.includes('-batch-')) retriedBatch = true;
          return json({}, 409);
        }
        const bodyStart = bytes.indexOf('\r\n\r\n', metadataEnd) + 4;
        const bodyEnd = bytes.indexOf('\r\n--' + boundary, bodyStart);
        files.set(metadata.id, { name: metadata.name, bytes: bytes.subarray(bodyStart, bodyEnd) });
        if (metadata.name.includes('-batch-') && interruptBatch) {
          interruptBatch = false;
          return json({}, 503);
        }
        return json(metadata);
      }
      if (url.pathname.endsWith('/files')) {
        return json({ files: [...files].map(([id, file]) => ({ id, name: file.name })) });
      }
      const id = url.pathname.split('/').pop()!;
      const file = files.get(id);
      if (!file) return json({}, 404);
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers, body: file.bytes });
      return json({ id, name: file.name });
    });
  }

  await mockGoogle(page.context());
  await page.goto('./#settings-general');
  await page.getByText('Google Sync', { exact: true }).click();
  test.skip(await page.getByText('Google Sync hasn’t been configured for this build.').isVisible(), 'Needs a build with a web OAuth client ID.');
  await page.goto('./#train');
  await page.getByText('Score library', { exact: true }).click();
  await page.getByRole('button', { name: 'Add piece', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a piece' });
  await form.locator('input[type=file]').setInputFiles([mxlFixture, midiFixture]);
  await expect(form.getByRole('radio', { name: 'Practice source practice.mxl' })).toBeChecked();
  await form.getByRole('button', { name: 'Save piece' }).click();
  await expect(form).toBeHidden();
  await page.goto('./#settings-general');
  const syncPanel = page.locator('details').filter({ has: page.getByText('Google Sync', { exact: true }) });
  if (!(await page.getByRole('button', { name: 'Connect Google account' }).isVisible())) {
    await page.getByText('Google Sync', { exact: true }).click();
  }
  await page.getByText('Light', { exact: true }).click();
  await syncPanel.getByRole('button', { name: 'Connect Google account' }).click();
  await expect(syncPanel.getByRole('status')).toContainText('Sync needs attention');
  await syncPanel.getByRole('button', { name: 'Sync now' }).click();
  await expect(syncPanel.getByRole('status')).toContainText('Up to date');
  expect(retriedBatch).toBe(true);
  expect([...files.values()].filter(file => file.name.includes('-blob-')).map(file => file.bytes))
    .toEqual([mxlFixture.buffer, midiFixture.buffer]);

  const other = await browser.newContext({ baseURL });
  try {
    await mockGoogle(other);
    const receiving = await other.newPage();
    await receiving.goto('./#settings-general');
    await receiving.getByText('Google Sync', { exact: true }).click();
    await receiving.getByRole('checkbox', { name: /include existing/i }).uncheck();
    await receiving.getByRole('button', { name: 'Connect Google account' }).click();
    await expect(receiving.getByText('piano@example.test', { exact: true })).toBeVisible();
    await expect(receiving.getByRole('radio', { name: 'Light', exact: true })).toBeChecked();
    await other.setOffline(true);
    await receiving.getByText('Dark', { exact: true }).click();
    await expect(receiving.getByRole('status').filter({ hasText: 'piano@example.test' })).toContainText('1 pending change');
    await other.setOffline(false);
    await expect(receiving.getByRole('status').filter({ hasText: 'piano@example.test' })).toContainText('Up to date');
    await syncPanel.getByRole('button', { name: 'Sync now' }).click();
    await expect(page.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
    await receiving.goto('./#train');
    const pieceSelect = receiving.getByLabel('Select practice piece');
    const transferred = pieceSelect.locator('option').filter({ hasText: 'Browser practice fixture' });
    await expect(transferred).toHaveCount(1);
    await pieceSelect.selectOption(await transferred.getAttribute('value') ?? '');
    await receiving.getByRole('button', { name: 'Jump to measure 1', exact: true }).waitFor();
    await receiving.reload();
    await expect(receiving.getByLabel('Select practice piece').locator('option:checked')).toHaveText(/Browser practice fixture/);
    await receiving.goto('./#settings-general');
    await receiving.getByText('Google Sync', { exact: true }).click();
    await expect(receiving.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    await receiving.getByRole('button', { name: 'Disconnect' }).click();
    await receiving.goto('./#train');
    await expect(receiving.getByLabel('Select practice piece').locator('option').filter({ hasText: 'Browser practice fixture' })).toHaveCount(0);
  } finally {
    await other.close();
  }
});
