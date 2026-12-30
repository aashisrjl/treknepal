# Packs Poly Haven 1k maps (CC0) into the game's two-texture format:
#   <name>_a.webp: RGB albedo + roughness in alpha
#   <name>_n.webp: normal X, normal Y (OpenGL), height in blue
# usage: python3 tools/pack_textures.py <download dir> <out dir>
import sys, os
from PIL import Image
import numpy as np

src, out = sys.argv[1], sys.argv[2]
NAMES = {  # game slot -> Poly Haven asset
    'grass': 'sparse_grass', 'dirt': 'stony_dirt_path', 'rock': 'rock_face', 'snow': 'snow_02', 'gravel': 'river_small_rocks',
    'masonry': 'rabdentse_ruins_wall', 'whitewash': 'white_plaster_rough_01', 'planks': 'weathered_brown_planks',
    'tin': 'corrugated_iron', 'trail': 'rocky_trail',
}
def grade(slot, im):
    # Poly Haven's grass and cliffs are dry, red-brown European ground; Khumbu in season is greener,
    # and its rock is grey granite and gneiss. Keep every detail, move the colour.
    c = np.asarray(im).astype(np.float32) / 255.0
    lum = (c @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]
    if slot == 'grass':
        green = lum * np.array([0.6, 1.0, 0.36], np.float32) * 1.2
        c = c * 0.22 + green * 0.78
    elif slot == 'rock':
        grey = lum * np.array([0.96, 0.97, 1.0], np.float32) * 1.25
        c = c * 0.18 + grey * 0.82
    elif slot == 'dirt':
        c = c * 0.7 + lum * 0.3
    return Image.fromarray((np.clip(c, 0, 1) * 255).astype(np.uint8))


ONLY = sys.argv[3:]  # optional: repack just these slots
for slot, ph in NAMES.items():
    if ONLY and slot not in ONLY: continue
    f = lambda k: Image.open(os.path.join(src, f'{ph}_{k}.jpg'))
    diff, rough, nor, disp = f('diff').convert('RGB'), f('rough').convert('L'), f('nor').convert('RGB'), f('disp').convert('L')
    diff = grade(slot, diff)
    a = Image.merge('RGBA', (*diff.split(), rough))
    nr, ng, _ = nor.split()
    n = Image.merge('RGB', (nr, ng, disp))
    a.save(os.path.join(out, f'{slot}_a.webp'), quality=82, method=6)
    n.save(os.path.join(out, f'{slot}_n.webp'), quality=88, method=6)
    print(slot, ph)
