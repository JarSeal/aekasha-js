Names over heads, signs, damage numbers, scores and labels are text in the 3D world, and the text
feature draws them. A text is a string in a font, sized in metres or in screen pixels, lying in its
own plane or facing the camera, wrapped and aligned, placed in the world or following an entity;
code makes it with one call, a scene JSON lists it, and its setters change it in place without a
relayout of anything else. It can wear an outline, a glow, a drop shadow, a soft edge, a pulse or
a gradient, drawn from the font's own field at no texture's cost, and fade in and out. A label
puts one over a thing on a plate, with a line down to it; a screen text pool spawns damage
numbers by the hundred without allocating; and debug code writes at any point with
`drawDebugText`.

The fonts are made for the GPU. A font is a `*.font.json` beside a TTF, OTF or WOFF: the asset
pipeline encodes it into a distance field atlas, each glyph's shape stored as the distance to its
outline, so it stays sharp at any size and angle. The atlas holds only the characters you ask for,
and a scene loads its fonts with its assets. For text nobody can know at build time, a player's
name or a chat line, a dynamic font makes the characters its atlas lacks while the app runs, in
Latin, Greek, Cyrillic, kana or kanji, each drawn a frame or two after it's typed. The texts of a
font are drawn together, a few draws for thousands of them, and the renderer is a chunk of its own
that an app without texts never downloads.

::: scene textShowcase
A walk along an avenue of signposted stations, each sign a text itself: a player starts at the
first sign (WASD to walk, Shift to run, Space to jump, N to switch day and night), and the camera
follows it once it moves. **Sizing**: `WORLD` texts
in metres beside `SCREEN` texts in CSS pixels at 0, 8, 20 and 40 m. **Orientation**: `PLANE` on a
wall, on the ground and turned, `BILLBOARD` and `BILLBOARD_Y`. **Wrapping and alignment**: one
paragraph three ways, and four anchors over a marker at their point. **Attached**: a cart with a
nameplate following it and a counter circling it, rewritten every step. **Sharpness**: a 3 m Æ,
4 and 6 px texts, a long line lying on the ground and a swinging sign. **Scene JSON**: texts from
the scene's JSON, one a child of a JSON crate. **Effects**: an outline, a softness, a pulse and a
gradient, each alone and together. **Glow and shadow**: glows on a dark wall, drop shadows and a
dark halo on a light one, near and from 25 m. **Fades**: texts fading in and out on a cycle, and a
fade-in cut short by a fade-out. **Labels**: a crate, a moving platform and a falling box
labelled, each with a leader line, and two labels behind a wall, one hidden by it and one drawn
over it. **Screen text**: damage numbers, crits, heals and misses over a dummy hit every half
second, and gold paid out by a chest. **Decals**: text painted on a crate, a barrel, a wall and a
rock, and in materials (the [Decals](hub:features/decals) page's). **HTML / CSS**: the Labels
station again with the UI kit's world anchors in place of the MSDF labels, CSS effects beside
them, and the [HTML or MSDF labels](#html-or-msdf-labels) table on a board. **Dynamic fonts**:
type your name into a HUD field and see it on a board and over the player in Latin, Greek,
Cyrillic, kana or kanji, made as you type, beside a guest book of names in every script. The
debug drawer's Text showcase tab flies the camera to each station; the Text tab lists and edits
every text. The [text showcase example](hub:examples/text) walks through it.
:::
