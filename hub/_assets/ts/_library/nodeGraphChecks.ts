/**
 * The node graph's checks (`nodeGraph.ts`' demos): a node selected, and the keys of the graph and
 * its editing. Running it is a switch no check turns on. The scripts use only what doesn't depend
 * on the layout's measured sizes: the "any" node's column left of the entry's, and the edges'
 * order in the data.
 */
import type { UiDemoChecks } from '../_componentChecks';

/** A demo graph's part (`nodeGraph.ts`' `GRAPH_ID`) */
const PART = (name: string, selector: string) => `#hubDemoNodeGraph${name} ${selector}`;
const CANVAS = '.aekNodeGraph__canvas';
const NODE = (name: string) => `.aekNodeGraph__node[aria-label^="${name}"]`;
const EDGE = (name: string) => `.aekNodeGraph__edgeLabel[aria-label^="${name}"]`;

/** The node graph's checks by its demos' keys (`data-hub-demo`) */
export const NODE_GRAPH_CHECKS: Record<string, UiDemoChecks> = {
  nodeGraph: {
    states: [
      {
        name: 'a node selected',
        steps: [{ clickInBox: PART('Moves', NODE('run')) }],
      },
    ],
    keyboard: [
      {
        name: 'the arrows between nodes, [ and ] along a node’s edges, Space selecting',
        steps: [
          { focusInBox: PART('Moves', CANVAS) },
          { expectAttr: PART('Moves', NODE('idle')), name: 'data-active', value: '' },
          { press: 'ArrowLeft' },
          { expectAttr: PART('Moves', NODE('Any')), name: 'data-active', value: '' },
          { expectAttr: PART('Moves', NODE('Any')), name: 'aria-label', value: 'Any, selected' },
          { press: ']' },
          { expectAttr: PART('Moves', EDGE('Any to fall')), name: 'data-active', value: '' },
          { press: 'ArrowRight' },
          { press: ' ' },
          { expectFocus: PART('Moves', CANVAS) },
          { press: '+' },
          { press: '0' },
          { expectFocus: PART('Moves', CANVAS) },
        ],
      },
    ],
  },
  nodeGraphEdit: {
    keyboard: [
      {
        name: 'c and the arrows draw an edge, Escape cancels, Delete removes one',
        steps: [
          { focusInBox: PART('Edited', CANVAS) },
          { expectAttr: PART('Edited', NODE('idle')), name: 'data-active', value: '' },
          { press: 'c' },
          { expectAttr: PART('Edited', CANVAS), name: 'data-connecting', value: '' },
          { press: 'Escape' },
          { expectAttr: PART('Edited', CANVAS), name: 'data-connecting', value: null },
          { expectFocus: PART('Edited', CANVAS) },
          { press: 'c' },
          { press: 'ArrowRight' },
          { expectAttr: PART('Edited', NODE('walk')), name: 'data-connect', value: 'to' },
          { press: 'Enter' },
          { expectText: PART('Edited', EDGE('idle to walk')), text: '2' },
          { press: ']' },
          { expectAttr: PART('Edited', EDGE('idle to walk')), name: 'data-active', value: '' },
          { press: 'Delete' },
          { expectCount: PART('Edited', EDGE('idle to walk')), count: 0 },
          { expectAttr: PART('Edited', NODE('idle')), name: 'data-active', value: '' },
          { press: 'Alt+ArrowDown' },
          { expectText: '#hubDemoNodeGraphEdited + .hubDemoLine', text: 'moved idle' },
        ],
      },
    ],
  },
};
