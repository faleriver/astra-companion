# White Dragon extended artwork

Generated with the built-in `image_gen` tool, using the user's original
`apps/desktop/src/renderer/public/characters/white-dragon.png` as the image
reference and `transparent_background: true`. No CLI/API fallback was used.
The original remains the default front-facing artwork.

## Turnaround and walking sheets

Shared prompt:

> Use case identity-preserve. Production transparent sprite atlas for the adult white dragon woman in the reference. Preserve her specific adult face, lavender eyes, long white flowing hair, white curved horns, white-lavender Chinese-inspired formal gown, silver knot ornaments, exposed shoulders and detached long ruffled sleeves, heeled shoes, dragon wings and scaled tail. Same delicate fine anime line art and clothing construction; no chibi, no sexualized new content. EXACTLY 2 columns x 2 rows, four equal portrait tiles. Tall portrait canvas 1024x1536 or higher same ratio. Complete full body within EACH cell with 8% clear top/bottom padding and 10% side padding, all feet share a baseline, identical character height and body proportions. High detail at 700+ pixels character height per cell if possible. No text, grid, labels, watermark, checkerboard or ground shadow. Genuine transparent alpha background. Clean continuous anti-aliased edges, no colored fringe or speckles. Keep silhouettes away from cell edges.

`turn-front.png` suffix:

> First turnaround sequence, ordered top-left, top-right, bottom-left, bottom-right: reference front pose 0 degrees; 25 degrees turned to image left; 50 degrees turned left; 75 degrees turned left near-profile. Same relaxed posture and standing feet; ONLY rotation changes. She is turning away gently, not changing outfit, not walking. Neutral gentle expression.

`turn-back.png` suffix:

> Second turnaround sequence, ordered top-left, top-right, bottom-left, bottom-right: 100 degrees turned to image left slightly beyond profile; 125 degrees back-left; 150 degrees back-left near back; 180 degrees full back. Same relaxed standing posture. Reconstruct back of full gown coherently, covered elegantly, flowing white hair, wings and curled tail. ONLY rotation changes; no new accessories.

`walk-left.png` suffix (pose study; independently articulated layers are available):

> Four consecutive key poses of a graceful LEFT-facing full-profile walking loop. ALL four face left in the same profile and consistent full body scale. Ordered: left foot forward contact / right foot back; passing position with right foot lifted moving forward; right foot forward contact / left foot back; passing position with left foot lifted moving forward. Feet genuinely alternate and knees articulate, small natural step, arms swing opposite the legs. Her long gown hem and ruffled sleeves follow the gait with subtle swaying, no cloth intersections. Keep the reference style and identifiable face. This is an in-place walk sprite cycle: root remains centered at the same location in each tile. Entire shoe tips, horns, tail and hem visible.

## Folded-arm layers

`fold-layers.png` prompt:

> Use case: identity-preserve. A production 2D CUTOUT PUPPET LAYER ATLAS for the exact adult white dragon woman in the reference. This is separated animation artwork, not a character poster. Preserve white hair, lavender eyes, white horns, slender adult proportions, fitted white-lavender formal gown, silver ornaments, detached ruffled sleeves, wings, scaled tail. EXACTLY TWO COLUMNS by TWO ROWS on portrait 1024x1536 or higher canvas, FOUR identical 512x768 registration spaces. Imagine the same front-facing complete character on each tile with horns at 6% tile height and soles at 94%; keep this identical alignment even for mostly empty layers. TOP LEFT tile: complete front body including head/hair/gown/legs/wings/tail, but BOTH ARMS AND THEIR DETACHED SLEEVES HIDDEN; beautifully paint complete gown and hair previously hidden by the arms, shoulder sockets seamlessly covered by natural shoulder outline (normal animation artwork, no injury). TOP RIGHT tile: ONLY her relaxed right-side arm and long ruffled detached sleeve, isolated in its exact original on-body position; nothing else, transparent elsewhere. BOTTOM LEFT tile: ONLY her left-side arm touching the collar and its detached ruffled sleeve, isolated at the same original on-body position; nothing else. BOTTOM RIGHT tile: ONLY BOTH ARMS gently crossed across the upper waist with elegant hands resting on opposite forearms, and both hanging ruffled detached sleeves; NOTHING ELSE. Arms and sleeves connect exactly at the same shoulder anchors as the body-base top-left tile, with no extra torso/head. Fine clean faithful anime linework. Every part is fully finished including normally concealed overlap at shoulders. Transparent alpha everywhere not occupied by the specified parts, no gray/white background, no shadow, no guide lines, NO labels/text. This atlas will be composited by code; precise shared tile alignment matters. No garment redesign, no nudity, no suggestive changes.

## Profile walking layers

`walk-layers.png` prompt:

> Use case: identity-preserve. Production 2D animation CUTOUT PARTS ATLAS for the adult white dragon woman in reference, all parts designed for LEFT-FACING PROFILE walking. EXACTLY TWO COLUMNS by THREE ROWS, six equal square tiles on portrait canvas preferably 1536x2304 or highest resolution. White hair, lavender eyes, white horns, elegant white/lavender long fitted gown, silver ornaments, detached ruffle sleeves, white heels, dragon wings and scaled tail must match. Pale detailed anime lineart. Tiles top-left to bottom-right: (1) complete left-profile head/hair/neck/torso/gown base, reconstruct gown under arms, NO arms, NO legs or shoes, NO wings or tail. Long gown fully painted as an overlay over independently animated legs. Full figure core from horns to gown hem fits tile with padding. (2) one complete left-profile arm from shoulder through hand with its long detached ruffled sleeve attached, naturally bent only slightly, hanging down; no body. (3) the other complete profile arm and detached sleeve from shoulder to hand, hanging naturally; no body. (4) ONE complete left leg from upper thigh through knee/ankle to white heeled shoe, slight bend, designed hidden beneath gown with shoe visible; no other parts. (5) ONE complete right leg from upper thigh through knee/ankle to white heeled shoe, straighter; no other parts. (6) ONLY her white dragon wings and large curled white scaled tail, separated by transparent gap from each other within tile, no body. Each piece centered in its tile, no pieces touch tile borders. Keep all connection ends fully painted for overlap, clean animation cutouts, no injury. True transparent alpha background, no background color, text, grid, shadow, labels, guide marks, or watermark. This is clothed character animation production sheet, no nudity or sexual emphasis.

The earlier `turnaround-study.png` is a discarded low-resolution 4×2 study,
retained here for provenance and not used by the application. Actual exported
dimensions and hashes are recorded in `docs/white-dragon-v2/assets.json`.
