Footprints, bullet holes, cracks, leaks, scorch marks and stamps are the unique detail no tiling
texture has, and the decals feature puts them on any mesh, three ways. A pool stamps them during
play: each decal is the surface under it clipped to the decal's box, drawn with every other decal
of the pool as one render object, faded out when its time is up and recycled when the pool is
full, without allocating. A placed decal stays on its target: a crack on a crate that turns with
it, from code or from a scene JSON. And a material decal is part of a material: a stain, a crack
or a glowing mark placed in its meshes' UV space and composed into its colour, normal and
roughness, so every mesh drawn with it carries the decal with no mesh, draw or CPU of its own.

All three draw cells of decal atlases: the toolkit's ground and structure atlases, scanned and
generated, or your own. Projected decals draw in the toolkit's decal materials, lit, shadowed and
wet like the surface under them. Decals on terrain blocks, from Blender or following a block's
own grid, are the [Terrain](hub:features/terrain#terrain-decals) feature's.

::: scene textShowcase
The text showcase's Decals station (its debug tab's **Decals** and **Material decals** views, or
`?textShowcaseStation=decals`): the scene JSON's placed decals on a crate, a barrel and a concrete
wall (a leak, formwork marks, cracks upright on every face, a stain drawn from a list, a leak
wrapped round the barrel), and a crack placed by code on a box that turns on the step clock, its
patch rebuilt as it turns. Beside it, material decals: a crate stamped on every face, a panel with
a scorch over its glow, a tinted leak and a glowing stain, and an unlit sign made in code.
:::
