import { useState } from 'react';
import { ChevronDown, ChevronUp, Scale } from 'lucide-react';

interface LicenseItem {
  name: string;
  license: string;
  copyright: string;
  summary: string;
  notice: string;
}

const THIRD_PARTY_LICENSES: LicenseItem[] = [
  {
    name: 'OpenSheetMusicDisplay (OSMD)',
    license: 'BSD-3-Clause License',
    copyright: 'Copyright 2019 PhonicScore',
    summary: 'Engraves MusicXML scores with incremental layout, dark mode, and interval transposition.',
    notice:
      'Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:\n' +
      '1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.\n' +
      '2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.\n' +
      '3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.\n' +
      'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.',
  },
  {
    name: 'VexFlow (bundled via OpenSheetMusicDisplay)',
    license: 'MIT License',
    copyright: 'Copyright (c) 2010 Mohit Muthanna Cheppudira and VexFlow contributors',
    summary: 'Core SVG music engraving engine for staves, clefs, accidentals, beams, slurs, and chords.',
    notice:
      'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to preserving the copyright and permission notice. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.',
  },
  {
    name: 'Bravura, Gonville & Petaluma Music Fonts',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    copyright: 'Bravura: Copyright (c) 2013 Steinberg Media Technologies GmbH · Gonville: Simon Tatham · Petaluma: Steinberg',
    summary: 'SMuFL-compliant music engraving glyphs embedded inside OSMD / VexFlow.',
    notice:
      'Licensed under the SIL Open Font License, Version 1.1. Free to embed and bundle with applications provided copyright notices and the OFL license remain intact and the font files are not sold standalone.',
  },
  {
    name: 'PDF.js (pdfjs-dist)',
    license: 'Apache License 2.0',
    copyright: 'Copyright (c) Mozilla Foundation and contributors',
    summary: 'Client-side PDF page previewing and high-resolution page rendering in the browser.',
    notice:
      'Licensed under the Apache License, Version 2.0. Distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND.',
  },
  {
    name: 'fflate · Lucide Icons · React',
    license: 'MIT / ISC Licenses',
    copyright: 'fflate (Copyright (c) 2023 Arjun Barrett) · Lucide Contributors · Meta Platforms, Inc.',
    summary: 'Browser-side .mxl archive decompression, UI icons, and application framework.',
    notice:
      'Permission is granted under the MIT / ISC licenses to use, copy, modify, and distribute this software provided the copyright and permission notices are preserved.',
  },
];

export function OpenSourceLicenses() {
  const [expanded, setExpanded] = useState(false);

  return (
    <section
      aria-label="Open-source software licenses and attributions"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <div className="flex items-start gap-2.5">
          <Scale
            className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400"
            aria-hidden="true"
          />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Open-Source Licenses &amp; Attribution
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              OpenSheetMusicDisplay (BSD-3-Clause) · VexFlow (MIT) · Bravura Fonts (SIL OFL 1.1) ·
              PDF.js (Apache-2.0)
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-sky-700 dark:text-sky-300">
          {expanded ? 'Hide' : 'View Notices'}
          {expanded ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200 pt-2 dark:divide-[#1f2636] dark:border-[#1f2636]">
          {THIRD_PARTY_LICENSES.map((item) => (
            <div key={item.name} className="py-3 first:pt-2 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {item.name}
                </h3>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {item.license}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                {item.copyright} — {item.summary}
              </p>
              <p className="mt-1.5 whitespace-pre-line font-mono text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {item.notice}
              </p>
            </div>
          ))}
          <div className="pt-3 text-xs text-slate-500 dark:text-slate-400">
            Full plain-text notices are also distributed at{' '}
            <a
              href="./THIRD_PARTY_LICENSES.txt"
              target="_blank"
              rel="noreferrer"
              className="font-mono text-sky-700 underline hover:text-sky-600 dark:text-sky-300"
            >
              THIRD_PARTY_LICENSES.txt
            </a>
            .
          </div>
        </div>
      )}
    </section>
  );
}
