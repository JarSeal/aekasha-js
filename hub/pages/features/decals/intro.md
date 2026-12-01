Footprints, bullet holes, cracks, leaks, scorch marks and stamps are the unique detail no tiling
texture has, and the decals feature puts them on any mesh, three ways. A pool stamps them during
play: each decal is the surface under it clipped to the decal's box, drawn with every other decal
of the pool as one render object, faded out when its time is up and recycled when the pool is
full, without allocating. A placed decal stays on its target: a crack on a crate that turns with
it, from code or from a scene JSON. And a material decal is part of a material: a stain, a crack
or a glowing mark placed in its meshes' UV space and composed into its colour, normal and
roughness, so every mesh drawn with it carries the decal with no mesh, draw or CPU of its own;
a material with many of them bakes them into textures, drawn with one fetch each. The debugger
edits material decals on the material editor's preview and placed decals in an edit window, and
saves them into the scene.

All three draw cells of decal atlases: the toolkit's ground and structure atlases, scanned and
generated, or your own, or a font's text: painted on, worn, raised, stencilled or glowing, from
the font's distance field. Projected atlas decals draw in the toolkit's decal materials, lit,
shadowed and wet like the surface under them; text decals in their font's own lit material. Decals on terrain blocks, from Blender or following a block's
own grid, are the [Terrain](hub:features/terrain#terrain-decals) feature's.

::: scene textShowcase
The text showcase's Decals station (its debug tab's **Decals**, **Text decals**, **Curved text
decals**, **Material decals**, **Material text decals**, **Baked material decals** and **Text
decal effects** views, or
`?textShowcaseStation=decals`): the scene JSON's placed decals on a crate, a barrel and a concrete
wall (a leak, formwork marks, cracks upright on every face, a stain drawn from a list, a leak
wrapped round the barrel), and a crack placed by code on a box that turns on the step clock, its
patch rebuilt as it turns. Text decals among them: FRAGILE on the crate and a bay number on the
wall, a number round the barrel and on a generated rock, and a panel of the effects (worn,
raised, stencilled, glowing; by day and at night, N switching the sky between them). Beside it,
material decals: a crate stamped on every face, a panel with a scorch over its glow, a tinted leak and a glowing stain, crates
stamped with a worn lot number and a raised stencil, an unlit sign made in code with a text
over its decals, and behind them a crate with eight decals beside its baked twin. The
[text showcase example](hub:examples/text) walks through the scene.
:::
