# Animation credits

The toolkit's clip libraries (p381), each from a third-party source whose downloads sit in its gitignored `source/raw/` (only what the library's import JSON keeps is committed, as its trimmed GLB). Recorded from the licence files in the downloads. A CC0 asset needs no attribution: this records where each one comes from. A library added here gets a row.

| Library | Source | Author | Licence | Downloads in `source/raw/` |
| --- | --- | --- | --- | --- |
| `ualHumanoid` | Universal Animation Library 1 and 2, Source tiers ([quaternius.com](https://quaternius.com), the clips in its [Animation Viewer](https://quaternius.com/animviewer.html)) | Quaternius | [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/) (each pack's `License.txt`: "CC0 1.0 Universal (CC0 1.0) Public Domain Dedication", "Models by @Quaternius") | `ual1/`, `ual2/`: each pack's `.blend`, `Unreal-Godot/UAL<n>.glb` and `UAL<n>_RM.glb` (with root motion), `root_motion_toggle.py` (Quaternius' Blender add-on turning root motion on and off for a re-export); UAL 2's `Female Mannequin/` (the same rig, no clips) |
| `kaykitRanged` (no clips of its own: the rifle's path in `ualHumanoid_rifleClips`) | KayKit Character Animations 1.1, the free download ([kaylousberg.itch.io/kaykit-character-animations](https://kaylousberg.itch.io/kaykit-character-animations)) | Kay Lousberg ([kaylousberg.com](https://www.kaylousberg.com)) | [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/) (its `License.txt`: "Creative Commons Zero, CC0"; a credit "is not mandatory") | `Animations/` (glTF and FBX per rig), `Mannequin Character/`, `License.txt` |

Every tier of both packs is CC0; the paid tiers add files (the `.blend` sources, more clips), not rights.

Clip sets made from a library have no row; they take its licence:

- `ualHumanoid_gapClips` (beside the library): our own, test quality, the movement and upper-body clips the library lacks, made by script from its clips on its control rig (`devTools/blender/buildUalHumanoid.py`'s `gapClips`; `ualHumanoid_gapClips.blend` the source to improve by hand). CC0 like the library.
- `ualHumanoid_rifleClips` (beside the library, p404): our own, test quality, the rifle stance's idle, shot and reload, made by script on the library's control rig with the toolkit's rifle shouldered and both hands on it (`devTools/blender/buildUalHumanoid.py`'s `rifleClips`, `rifleClips.py`); the shot's kick and the reload's turns are the rifle's path in `kaykitRanged`'s two-hand ranged clips (`Ranged_2H_Shoot`, `Ranged_2H_Reload`), sampled from the download, which only the build reads. CC0 like both.
- `models/characters/mpfbHuman/`'s `mpfbHumanClips`, `mpfbHumanGapClips` and `mpfbHumanRifleClips`: the library's clips, the gap clips and the rifle clips retargeted onto the MPFB human (`devTools/blender/buildMpfbHuman.py`'s `clips`; `rifleClips` the rifle's alone). The human's own credits are in `models/CREDITS.md`.
- `humanoidLocomotion/`: our own (CC0), the toolkit's locomotion graph (`humanoidLocomotion.animGraph.json`) and its clip sets over the clips above (`humanoidLocomotion.clipSet.json` for `ualHumanoid` and its gap clips, `humanoidLocomotionMpfb.clipSet.json` for the MPFB human's), their foot plants found by `devTools/animation/findSyncMarkers.ts` and corrected by hand where each set's description says. No clip of its own.
