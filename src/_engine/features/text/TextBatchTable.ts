// p392 Phase 5 step 4: what a key's batches share. Every batch of one font, variant, depth test,
// render order and dynamic flag (a cell's, or the uncelled dynamic one) draws from one text table
// with one material: one graph and its node build however many cells the texts spread over, and a
// text's row is the table's, so the 2^16 texts are per table. A static key's cells and its dynamic
// batch are two tables, so a follower's row write doesn't re-upload the static rows (three r187
// uploads a table whole: `TextTable.ts`).
import { getFontPages, type FontData } from './Fonts';
import type { TextBatch } from './TextBatch';
import { getTextEffectLayout, type TextEffectLayout } from './TextEffectLayout';
import { TextNodeMaterial } from './TextMaterial';
import { TEXT_TABLE_BASE_TEXELS, TextTable } from './TextTable';

/**
 * What makes a table besides its font.
 * @internal
 */
export type TextBatchTableOptions = {
  /** Its key among its font's tables. */
  key: string;
  /** The graph's variant bits (TextVariants.ts). */
  variant: number;
  /** Whether what's in front hides its texts. */
  depthTest: boolean;
  /** Its batches' render order. */
  renderOrder: number;
  /** Its texts follow a target or have a screen size: one uncelled batch, drawn whole. */
  isDynamic: boolean;
};

/**
 * One key's table and material, shared by its batches; freed with its last batch.
 * @internal
 */
export class TextBatchTable {
  /** Its key among its font's tables (TextSystem.ts). */
  readonly key: string;
  /** The font drawn. */
  readonly font: FontData;
  /** The graph's variant bits. */
  readonly variant: number;
  /** The texts' depth test. */
  readonly depthTest: boolean;
  /** The batches' render order. */
  readonly renderOrder: number;
  /** One uncelled batch (followers, screen-sized texts), not a batch per cell. */
  readonly isDynamic: boolean;
  /** Where the variant's effect values are in a row (none without effects). */
  readonly effectLayout: TextEffectLayout;
  /** The texts' rows. */
  readonly table: TextTable;
  /** The graph every batch of the table draws with. */
  readonly material: TextNodeMaterial;
  /** Its batches by cell key (`getTextCellKey`; `TEXT_DYNAMIC_CELL` for the dynamic one). */
  readonly batches = new Map<number, TextBatch>();
  /** A dynamic font's pages' growth listener's remover */
  private readonly removePagesListener: (() => void) | null = null;

  /** A table and its material; its batches are made by the system. */
  constructor(font: FontData, opts: TextBatchTableOptions) {
    const { key, variant, depthTest, renderOrder, isDynamic } = opts;
    this.key = key;
    this.font = font;
    this.variant = variant;
    this.depthTest = depthTest;
    this.renderOrder = renderOrder;
    this.isDynamic = isDynamic;
    this.effectLayout = getTextEffectLayout(variant);
    this.table = new TextTable(TEXT_TABLE_BASE_TEXELS + this.effectLayout.texels);
    // A dynamic font draws from its pages (p395 D2), made with its first table; a static one
    // from its atlas
    const pages = getFontPages(font);
    const { pxRange, type } = font;
    this.material = new TextNodeMaterial(
      this.table,
      pages
        ? {
            texture: pages.texture,
            width: pages.pageSize,
            height: pages.pageSize,
            pxRange,
            type,
            atlasSize: { width: font.atlasWidth, height: font.atlasHeight },
          }
        : { texture: font.atlas, width: font.atlasWidth, height: font.atlasHeight, pxRange, type },
      variant,
      depthTest
    );
    if (pages) {
      this.removePagesListener = pages.onTexture((texture) =>
        this.material.setPagesTexture(texture)
      );
    }
  }

  /** Frees the material and the table (the font's atlas and pages are the font's). */
  dispose() {
    this.removePagesListener?.();
    this.material.dispose();
    this.table.dispose();
  }
}
