// Copyright 2026 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { describe } from 'node:test';
import { extractOverview } from '../../src/engine/extractors/overview.js';
import { extractShifts } from '../../src/engine/extractors/shifts.js';
import { loadTraceFromFile, parseTraceJson } from '../../src/engine/loader.js';

describe('Overview Extractor', () => {
  test('extractOverview parses metadata and main thread stats for basic-trace', async () => {
    const fixturePath = path.resolve(import.meta.dirname, '../fixtures/basic-trace.json');
    const loaded = await loadTraceFromFile(fixturePath);
    const overview = extractOverview(loaded);

    assert.equal(overview.coreWebVitals.cls, null);
    assert.ok(overview.warnings.some((warning) => warning.includes('loading category')));
    assert.ok(overview.warnings.some((warning) => warning.includes('cpu_profiler')));
    assert.equal(overview.bounds.minMs, 1000);
    assert.equal(overview.bounds.maxMs, 1160);
    assert.equal(overview.bounds.durationMs, 160);
    assert.equal(overview.mainUrl, 'https://example.com/test');
    assert.equal(overview.navigationStartMs, 1050);
    assert.deepEqual(overview.mainThreadBreakdown, {
      scriptingMs: 0,
      styleMs: 0,
      layoutMs: 0,
      paintMs: 0,
      compositeMs: 0,
      gcMs: 0,
      interruptMs: 0,
      systemMs: 60,
      idleMs: 100,
      totalMs: 160,
    });
  });

  test('extractOverview parses core web vitals and warnings for navigation-cwv-trace', async () => {
    const fixturePath = path.resolve(import.meta.dirname, '../fixtures/navigation-cwv-trace.json');
    const loaded = await loadTraceFromFile(fixturePath);
    const overview = extractOverview(loaded);

    assert.deepEqual(overview.coreWebVitals.fcp, {
      valueMs: 2050,
      rating: 'needs-improvement',
    });
    assert.deepEqual(overview.coreWebVitals.lcp, {
      valueMs: 4150,
      rating: 'poor',
      element: 'IMG',
      url: 'https://example.com/hero.jpg',
    });
    assert.ok(
      overview.warnings.includes('Poor Largest Contentful Paint: 4150ms (threshold: 2500ms)'),
    );
    assert.ok(overview.warnings.includes('1 render-blocking resource(s) detected.'));
    assert.deepEqual(overview.mainThreadBreakdown, {
      scriptingMs: 70,
      styleMs: 0,
      layoutMs: 20,
      paintMs: 10,
      compositeMs: 0,
      gcMs: 25,
      interruptMs: 0,
      systemMs: 65,
      idleMs: 4010,
      totalMs: 4200,
    });
    const activeAndIdleSum =
      overview.mainThreadBreakdown.scriptingMs +
      overview.mainThreadBreakdown.styleMs +
      overview.mainThreadBreakdown.layoutMs +
      overview.mainThreadBreakdown.paintMs +
      overview.mainThreadBreakdown.compositeMs +
      overview.mainThreadBreakdown.gcMs +
      overview.mainThreadBreakdown.interruptMs +
      overview.mainThreadBreakdown.systemMs +
      overview.mainThreadBreakdown.idleMs;
    assert.equal(activeAndIdleSum, overview.mainThreadBreakdown.totalMs);
  });

  test('splits render work and V8 API interrupts into exclusive categories', async () => {
    const fixture = path.resolve(import.meta.dirname, '../fixtures/render-kinds-trace.json');
    const loaded = await loadTraceFromFile(fixture);
    const b = extractOverview(loaded, { threadId: '100:1' }).mainThreadBreakdown;

    assert.equal(b.scriptingMs, 6);
    assert.equal(b.styleMs, 4);
    assert.equal(b.layoutMs, 3);
    assert.equal(b.paintMs, 4);
    assert.equal(b.compositeMs, 2);
    assert.equal(b.gcMs, 0);
    assert.equal(b.interruptMs, 5);
    assert.equal(b.systemMs, 6);
    assert.equal(b.idleMs, 10);
    assert.equal(
      b.scriptingMs +
        b.styleMs +
        b.layoutMs +
        b.paintMs +
        b.compositeMs +
        b.gcMs +
        b.interruptMs +
        b.systemMs +
        b.idleMs,
      b.totalMs,
    );
  });

  test('counts V8 execution as scripting and V8 garbage collection as gc', async (t) => {
    const fixture = path.resolve(import.meta.dirname, '../fixtures/render-kinds-trace.json');
    const events = parseTraceJson(await readFile(fixture, 'utf8'));
    const dir = await mkdtemp(path.join(os.tmpdir(), 'trace-cli-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const nested = path.join(dir, 'nested-v8.json');
    const v8Event = { cat: 'v8,devtools.timeline', ph: 'X', pid: 100, tid: 1, args: {} };
    await writeFile(
      nested,
      JSON.stringify([
        ...events,
        { ...v8Event, name: 'V8.RunMicrotasks', ts: 1029100, dur: 5800 },
        { ...v8Event, name: 'V8.Execute', ts: 1029200, dur: 5600 },
        { ...v8Event, name: 'V8.HandleInterrupts', ts: 1029300, dur: 400 },
        { ...v8Event, name: 'V8.GC_SCAVENGER', ts: 1030000, dur: 1000 },
        { ...v8Event, name: 'V8.MinorGCJob.Task', ts: 1032000, dur: 1000 },
      ]),
    );

    const b = extractOverview(await loadTraceFromFile(nested), {
      threadId: '100:1',
    }).mainThreadBreakdown;

    assert.equal(b.scriptingMs, 4);
    assert.equal(b.gcMs, 2);
    assert.equal(b.interruptMs, 5);
    assert.equal(b.systemMs, 6);
    assert.equal(b.idleMs, 10);
  });

  test('keeps a fractional window fully accounted for after rounding', async () => {
    const fixture = path.resolve(import.meta.dirname, '../fixtures/render-kinds-trace.json');
    const loaded = await loadTraceFromFile(fixture);
    const b = extractOverview(loaded, {
      timeRange: { startMs: 1017.994, endMs: 1018.006 },
    }).mainThreadBreakdown;

    assert.equal(b.idleMs, 0);
    assert.equal(b.totalMs, 0.01);
    assert.equal(b.layoutMs + b.paintMs, b.totalMs);
  });

  test('keeps timeline categories stable when CPU samples add nested calls', async (t) => {
    const fixture = path.resolve(import.meta.dirname, '../fixtures/navigation-cwv-trace.json');
    const events = parseTraceJson(await readFile(fixture, 'utf8'));
    const dir = await mkdtemp(path.join(os.tmpdir(), 'trace-cli-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const sampled = path.join(dir, 'sampled.json');
    const profile = {
      cat: 'disabled-by-default-v8.cpu_profiler',
      ph: 'P',
      pid: 100,
      tid: 1,
      id: '0x1',
    };
    const profileStart = {
      ...profile,
      name: 'Profile',
      ts: 1405000,
      args: { data: { startTime: 1405000 } },
    };
    const profileChunk = {
      ...profile,
      name: 'ProfileChunk',
      ts: 1465000,
      args: {
        data: {
          cpuProfile: {
            nodes: [
              { id: 1, callFrame: { functionName: '(root)', scriptId: '0' } },
              {
                id: 2,
                parent: 1,
                callFrame: {
                  functionName: 'sampledFunction',
                  scriptId: '1',
                  url: 'https://example.com/app.js',
                  lineNumber: 43,
                  columnNumber: 1,
                },
              },
            ],
            samples: [2, 2, 2],
          },
          timeDeltas: [10000, 20000, 30000],
        },
      },
    };
    await writeFile(sampled, JSON.stringify([...events, profileStart, profileChunk]));

    const original = extractOverview(await loadTraceFromFile(fixture));
    const withSamples = extractOverview(await loadTraceFromFile(sampled));
    assert.ok(original.warnings.some((warning) => warning.includes('cpu_profiler')));
    assert.ok(!withSamples.warnings.some((warning) => warning.includes('cpu_profiler')));
    assert.deepEqual(withSamples.mainThreadBreakdown, original.mainThreadBreakdown);
  });

  test('extractOverview parses interaction-to-next-paint for interaction-trace', async () => {
    const fixturePath = path.resolve(import.meta.dirname, '../fixtures/interaction-trace.json');
    const loaded = await loadTraceFromFile(fixturePath);
    const overview = extractOverview(loaded);

    assert.deepEqual(overview.coreWebVitals.inp, {
      valueMs: 250,
      rating: 'needs-improvement',
      interactionType: 'click',
    });
  });

  test('extractOverview parses cumulative layout shift for shifts-trace', async () => {
    const fixturePath = path.resolve(import.meta.dirname, '../fixtures/shifts-trace.json');
    const loaded = await loadTraceFromFile(fixturePath);
    const overview = extractOverview(loaded);

    assert.deepEqual(overview.coreWebVitals.cls, {
      value: 0.15,
      rating: 'needs-improvement',
      worstClusterScore: 0.15,
    });
  });

  test('reports zero CLS without capture warnings for a recording without navigation', async () => {
    const fixture = path.resolve(import.meta.dirname, '../fixtures/wrapped-trace.json');
    const loaded = await loadTraceFromFile(fixture);

    const overview = extractOverview(loaded);
    assert.equal(overview.navigationStartMs, null);
    assert.equal(overview.coreWebVitals.cls?.value, 0);
    assert.doesNotMatch(overview.warnings.join(' '), /loading category/);

    const shifts = extractShifts(loaded);
    assert.deepEqual(shifts.clusters, []);
    assert.equal(shifts.warnings, undefined);
  });
});
