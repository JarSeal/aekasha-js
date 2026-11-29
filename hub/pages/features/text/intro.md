Names over heads, signs, damage numbers, scores and labels are text in the 3D world, and the text
feature draws them. A text is a string in a font, sized in metres or in screen pixels, lying in its
own plane or facing the camera, wrapped and aligned, placed in the world or following an entity;
code makes it with one call, a scene JSON lists it, and its setters change it in place without a
relayout of anything else.

The fonts are made for the GPU. A font is a `*.font.json` beside a TTF, OTF or WOFF: the asset
pipeline encodes it into a distance field atlas, each glyph's shape stored as the distance to its
outline, so it stays sharp at any size and angle. The atlas holds only the characters you ask for,
and a scene loads its fonts with its assets. The texts of a font are drawn together, a few draws
for thousands of them, and the renderer is a chunk of its own that an app without texts never
downloads.

::: scene textShowcase
Six signposted stations along a ground plane, each sign a text itself. **Sizing**: `WORLD` texts
in metres beside `SCREEN` texts in CSS pixels at 0, 8, 20 and 40 m. **Orientation**: `PLANE` on a
wall, on the ground and turned, `BILLBOARD` and `BILLBOARD_Y`. **Wrapping and alignment**: one
paragraph three ways, and four anchors over a marker at their point. **Attached**: a cart with a
nameplate following it and a counter circling it, rewritten every step. **Sharpness**: a 3 m Æ,
4 and 6 px texts, a long line lying on the ground and a swinging sign. **Scene JSON**: texts from
the scene's JSON, one a child of a JSON crate. The debug drawer's Text showcase tab flies the
camera to each station; the Text tab lists and edits every text.
:::
