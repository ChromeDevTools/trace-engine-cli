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

import type { TimeRange } from '../../utils/filter.js';
import { microToMilli, milliToMicro, round } from '../../utils/units.js';
import { getRendererThread, rendererCpuFilter } from '../helpers.js';
import type { LoadedTrace } from '../loader.js';
import type { DiffEntryItem, DiffResult } from '../types.js';

export interface ExtractDiffOptions {
  threadId?: string;
  windowA: TimeRange;
  windowB: TimeRange;
  top?: number;
}

interface FnStats {
  name: string;
  url?: string;
  selfTimeMs: number;
}

/**
 * Compares CPU activity between two time windows within a single trace.
 */
export function extractDiff(loadedTrace: LoadedTrace, options: ExtractDiffOptions): DiffResult {
  const { engine, parsedTrace } = loadedTrace;
  const { windowA, windowB } = options;
  const topCount = options.top ?? 20;

  const result: DiffResult = {
    threadId: options.threadId,
    windowA: {
      startMs: windowA.startMs,
      endMs: windowA.endMs,
      durationMs: round(windowA.endMs - windowA.startMs),
    },
    windowB: {
      startMs: windowB.startMs,
      endMs: windowB.endMs,
      durationMs: round(windowB.endMs - windowB.startMs),
    },
    entries: [],
  };

  const mainThread = getRendererThread(parsedTrace.data, options?.threadId);
  if (!mainThread?.entries?.length) {
    return result;
  }
  const mainThreadEntries = mainThread.entries;

  function describeFunction(event: (typeof mainThreadEntries)[number]) {
    const { isFunctionCall, isProfileCall } = engine.Types.Events;
    if (!isFunctionCall(event) && !isProfileCall(event)) return { name: event.name };
    const frame = engine.Extras.TraceTree.eventStackFrame(event);
    return { name: frame?.functionName || event.name, url: frame?.url || undefined };
  }

  function profileWindow(range: TimeRange): {
    map: Map<string | symbol, FnStats>;
    totalActive: number;
  } {
    const bottomUp = new engine.Extras.TraceTree.BottomUpRootNode(mainThreadEntries, {
      textFilter: { accept: () => true },
      filters: [rendererCpuFilter(loadedTrace)],
      startTime: engine.Types.Timing.Micro(milliToMicro(range.startMs)),
      endTime: engine.Types.Timing.Micro(milliToMicro(range.endMs)),
      eventGroupIdCallback: (event) => {
        const { name, url } = describeFunction(event);
        return JSON.stringify([name, url]);
      },
      forceGroupIdCallback: true,
    });

    const map = new Map<string | symbol, FnStats>();
    let totalActive = 0;

    for (const [key, node] of bottomUp.children()) {
      if (node.selfTime <= 0) continue;
      const { name, url } = describeFunction(node.event);
      if (name === '(root)' || name === '(idle)') continue;

      const selfTimeMs = microToMilli(node.selfTime);
      totalActive += selfTimeMs;
      map.set(key, { name, url, selfTimeMs });
    }

    return { map, totalActive };
  }

  const profA = profileWindow(windowA);
  const profB = profileWindow(windowB);

  const functions = new Map([...profA.map, ...profB.map]);

  const diffs: DiffEntryItem[] = [];

  for (const [key, { name, url }] of functions) {
    const a = profA.map.get(key);
    const b = profB.map.get(key);

    const msA = a ? round(a.selfTimeMs) : 0;
    const msB = b ? round(b.selfTimeMs) : 0;
    const pctA =
      profA.totalActive > 0 && a ? round((a.selfTimeMs / profA.totalActive) * 100, 1) : 0;
    const pctB =
      profB.totalActive > 0 && b ? round((b.selfTimeMs / profB.totalActive) * 100, 1) : 0;
    const deltaPct = round(pctB - pctA, 1);

    diffs.push({
      functionName: name,
      url,
      selfTimeMsA: msA,
      selfTimePctA: pctA,
      selfTimeMsB: msB,
      selfTimePctB: pctB,
      deltaPct,
    });
  }

  // Sort by greatest absolute percentage shift
  diffs.sort((x, y) => Math.abs(y.deltaPct) - Math.abs(x.deltaPct));

  result.entries = diffs.slice(0, topCount);
  return result;
}
