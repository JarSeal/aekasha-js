// The animation bench's WORKER_SPIKE worker (p388 Phase 6, D14), its entry: the module worker the
// main thread's side (`animationBenchWorkerSpike.ts`) starts. Its work is
// `animationBenchSpikeWorkerRun.ts`, imported with the first message, after the stand-in below.
//
// The stand-in `document`: the work's import graph reaches the UI kit's stylesheets (the
// evaluator's `AnimGraphSceneData.ts` → `kernel/scene/Scene.ts` → `debug/DebuggerGUI.ts` →
// `ui/overlays/Toaster.ts`), and the dev server's stylesheet module injects itself through
// `document`, which a worker hasn't got ("document is not defined" at the load). This takes what
// Vite's client calls (`updateStyle`: a `style` element into the head; at its load the dev styles
// and the CSP nonce looked up) and drops it. Nothing else in the worker reads it. It's put in
// before the `import()`, so it's there before any engine module loads.
import type { SpikeInit, SpikeMessage } from './animationBenchSpikeLayout';

const fail = (error: unknown) => {
  const message: SpikeMessage = {
    status: 'FAILED',
    error: error instanceof Error ? error.stack ?? error.message : String(error),
  };
  self.postMessage(message);
};

if (!('document' in globalThis)) {
  const element = () => ({ setAttribute: () => {}, insertAdjacentElement: () => {} });
  (globalThis as { document?: unknown }).document = {
    createElement: element,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: 'visible',
    head: { appendChild: () => {}, removeChild: () => {} },
    body: { appendChild: () => {} },
  };
}

self.addEventListener(
  'message',
  (event: MessageEvent<SpikeInit>) => {
    import('./animationBenchSpikeWorkerRun')
      .then(({ runSpikeWorkerAsync }) => runSpikeWorkerAsync(event.data))
      .catch(fail);
  },
  { once: true }
);
