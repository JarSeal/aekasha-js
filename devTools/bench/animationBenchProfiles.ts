/**
 * The animation bench's readings of Chrome's own records (`animationBench.ts`): the GC figures from
 * a trace's events, and the bytes the animation allocates from a sampling heap profile, by module
 * URL. Split from `animationBenchTables.ts` (p388 D1: past 800 lines). No browser, no file system:
 * `animationBenchTables.test.ts` covers them.
 */

// --- GC from a trace ---

/** A Chrome trace event, the fields read here */
export type TraceEvent = {
  name: string;
  ph: string;
  pid: number;
  tid: number;
  /** Microseconds, on a complete event (`X`) */
  dur?: number;
  args?: { name?: string; usedHeapSizeBefore?: number; usedHeapSizeAfter?: number };
};

/** The page's main thread's collections over the trace */
export type GcFigures = {
  /** Collections (minor and major), and the major ones alone */
  count: number;
  major: number;
  /** Their time, ms */
  ms: number;
  /** The heap they freed, MB: over a steady window, what the thread allocated */
  collectedMB: number;
};

const GC_EVENTS = new Set(['MinorGC', 'MajorGC']);

/**
 * The collections of the page's main thread in a trace (categories `devtools.timeline`): its
 * `MinorGC` and `MajorGC` complete events, their time and the heap they freed. The main thread is
 * the renderer main thread (`CrRendererMain`) with the most events, the measured page's, apart from
 * its workers' (physics, assets) and another tab's. Null without one.
 */
export const summarizeGcEvents = (events: readonly TraceEvent[]): GcFigures | null => {
  const mains = new Set<string>();
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain') {
      mains.add(`${e.pid}:${e.tid}`);
    }
  }
  const eventCounts = new Map<string, number>();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    if (mains.has(key)) eventCounts.set(key, (eventCounts.get(key) ?? 0) + 1);
  }
  let main: string | null = null;
  for (const [key, n] of eventCounts) if (!main || n > eventCounts.get(main)!) main = key;
  if (!main) return null;
  const figures: GcFigures = { count: 0, major: 0, ms: 0, collectedMB: 0 };
  for (const e of events) {
    if (e.ph !== 'X' || !GC_EVENTS.has(e.name) || `${e.pid}:${e.tid}` !== main) continue;
    figures.count++;
    if (e.name === 'MajorGC') figures.major++;
    figures.ms += (e.dur ?? 0) / 1000;
    const before = e.args?.usedHeapSizeBefore;
    const after = e.args?.usedHeapSizeAfter;
    if (before !== undefined && after !== undefined) {
      figures.collectedMB += Math.max(0, before - after) / (1024 * 1024);
    }
  }
  return figures;
};

// --- Allocations from a sampling heap profile ---

/** A node of a sampling heap profile (CDP `HeapProfiler.SamplingHeapProfileNode`), the fields read */
export type HeapProfileNode = {
  callFrame: { functionName: string; url: string };
  /** Bytes allocated in this frame itself (sampled) */
  selfSize: number;
  children: HeapProfileNode[];
};

const subtreeSize = (node: HeapProfileNode): number =>
  node.children.reduce((sum, child) => sum + subtreeSize(child), node.selfSize);

const NEVER = () => false;

/** The bytes allocated under the frames whose URL matches: each matching frame's whole subtree
 * (what it called included), a match below a match counted once, nothing under a frame `isSkipped`
 * matches above a match (the engine's animation called by the bench's driver is the driver's) */
export const sumAllocationsUnder = (
  head: HeapProfileNode,
  isMatch: (url: string) => boolean,
  isSkipped: (url: string) => boolean = NEVER
): number => {
  if (isSkipped(head.callFrame.url)) return 0;
  if (isMatch(head.callFrame.url)) return subtreeSize(head);
  return head.children.reduce(
    (sum, child) => sum + sumAllocationsUnder(child, isMatch, isSkipped),
    0
  );
};

/** A function's own allocations under the matching frames (bytes, sampled) */
export type AllocationSite = { site: string; bytes: number };

/** The functions that allocated under the frames whose URL matches, largest first (their own
 * bytes, summed over every call path; a site is the function's name and its file's last part;
 * `isSkipped` as `sumAllocationsUnder`'s) */
export const listAllocationSites = (
  head: HeapProfileNode,
  isMatch: (url: string) => boolean,
  top = 5,
  isSkipped: (url: string) => boolean = NEVER
): AllocationSite[] => {
  const sites = new Map<string, number>();
  const add = (node: HeapProfileNode) => {
    if (node.selfSize > 0) {
      const file = node.callFrame.url.split('?')[0].split('/').pop() || '(native)';
      const site = `${node.callFrame.functionName || '(anonymous)'} ${file}`;
      sites.set(site, (sites.get(site) ?? 0) + node.selfSize);
    }
    for (const child of node.children) add(child);
  };
  const visit = (node: HeapProfileNode) => {
    if (isSkipped(node.callFrame.url)) return;
    if (isMatch(node.callFrame.url)) add(node);
    else for (const child of node.children) visit(child);
  };
  visit(head);
  return [...sites]
    .map(([site, bytes]) => ({ site, bytes }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, top);
};

/** The scene's animation code (its system and the paths' modules; ENGINE's driver, with the
 * engine's player it calls), not its probe */
export const isAnimationWorkUrl = (url: string) =>
  /\/scenes\/animationBench\/animationBench[A-Za-z]*\.ts/.test(url);

/** The engine's animation feature, its graph's modules too (ENGINE's and GRAPH's evaluation, from
 * its system: the driver's calls into it are skipped, `isAnimationWorkUrl`'s) */
export const isEngineAnimationUrl = (url: string) =>
  /\/_engine\/features\/animation\/(?:graph\/)?[A-Za-z]+\.ts/.test(url);
