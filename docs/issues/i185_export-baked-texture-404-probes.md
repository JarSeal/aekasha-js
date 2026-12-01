**Title:** `exportBakedTexture` logs a 404 in the console for every new file it writes

Status: open
Category: Dev tools, Debugger
Found: 2026-12-01, p398 Phase 4 (the decal bake's export, which avoids it)
Our workaround: none needed: the 404 is the browser's network log line, the export works

## What happens

`exportBakedTexture` (`src/_engine/kernel/render/TextureBaker.ts`, its implementation `exportBakedTextureAsync` in `kernel/render/debug/_dbg__TextureBaker.ts`) reads the PNG's path first (`readDevFile`) to tell a new file from an unchanged or an existing one: `UNCHANGED` when the bytes are the same, `EXISTS` without `overwrite`, else a write whose `expectedHash` is the read's hash or `null`. For a file that isn't there, the dev file server answers the read with a 404. `_readDevFile` turns its `NOT_FOUND` into `null`, but the browser has already logged the failed request in the console (a red `GET …/read?path=… 404` line), once for each new file. A first export of a bake's outputs (three PNGs) logs three of them, which read like failures in a console that is otherwise clean.

Its callers: the toolkit's `bakeDecalGenerator` and decal generators (`src/toolkit/terrain/decals/BakeDecal.ts`, `DecalGenerator.ts`), the terrain colour map's bake (`TerrainColorMapBake.ts`), the app's `src/app/shared/_dbg__exportBake.ts` and `proceduralSurfaces`' debug module.

## The fix

Write first, read only when needed. The decal bake's export (`features/decals/debug/_dbg__MaterialDecalExport.ts`, p398 Phase 4) writes a new file with `expectedHash: null`, which creates it and fails with `CONFLICT` when it's there (its "an earlier export's files are there" note), and reads nothing first. `exportBakedTextureAsync` would do the same, and on `CONFLICT` read the file: `UNCHANGED` for the same bytes, `EXISTS` without `overwrite`, else write again over its hash. A new file then makes one request and no 404. The returned statuses stay the same, so the callers don't change; `_dbg__TextureBaker.test.ts` covers the statuses.
