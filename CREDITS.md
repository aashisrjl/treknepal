# Credits

All third-party art in `assets/` is public domain (CC0 1.0).

| File(s) | Source | Author |
|---|---|---|
| `assets/tex/grass_*` | [Sparse Grass](https://polyhaven.com/a/sparse_grass) (recoloured greener) | Poly Haven |
| `assets/tex/dirt_*` | [Stony Dirt Path](https://polyhaven.com/a/stony_dirt_path) | Poly Haven |
| `assets/tex/rock_*` | [Rock Face](https://polyhaven.com/a/rock_face) (recoloured grey) | Poly Haven |
| `assets/tex/snow_*` | [Snow 02](https://polyhaven.com/a/snow_02) | Poly Haven |
| `assets/tex/gravel_*` | [River Small Rocks](https://polyhaven.com/a/river_small_rocks) | Poly Haven |
| `assets/tex/trail_*` | [Rocky Trail](https://polyhaven.com/a/rocky_trail) | Poly Haven |
| `assets/tex/masonry_*` | [Rabdentse Ruins Wall](https://polyhaven.com/a/rabdentse_ruins_wall) | Poly Haven |
| `assets/tex/whitewash_*` | [White Plaster Rough 01](https://polyhaven.com/a/white_plaster_rough_01) | Poly Haven |
| `assets/tex/planks_*` | [Weathered Brown Planks](https://polyhaven.com/a/weathered_brown_planks) | Poly Haven |
| `assets/tex/tin_*` | [Corrugated Iron](https://polyhaven.com/a/corrugated_iron) | Poly Haven |
| `assets/sky.hdr` | [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky), 2k | Greg Zaal, Jarod Guest / Poly Haven |
| `assets/chars/he.glb`, `she.glb` | [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) (Standard), with Hair_SimpleParted / Hair_Long | Quaternius |

Repack them with `tools/pack_textures.py` and `tools/pack_characters.py` (see the headers of those scripts).

## Voices and sound

- **Nepali voices**: recorded with [Piper](https://github.com/OHF-Voice/piper1-gpl), voice `ne_NP-google-medium`
  ([rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices)), trained on Google's crowd-sourced
  Nepali speech data ([OpenSLR 43](http://www.openslr.org/43/), CC-BY-SA 4.0). The clips in `assets/voice`
  are shared under CC-BY-SA 4.0. Men's and kids' voices are the same speakers with the pitch shifted.
  Lines: `tools/voice_lines.json`; recorder: `tools/make_voices.py`.
- **Music**: original, composed live in code (`src/music.js`): a bansuri improvising in a Nepali pentatonic mode
  over a tanpura drone, a madal in the 6/8 jhyaure rhythm, and singing bowls. No recordings.
- **All other sounds** (river, wind, birds, crickets, footsteps, yak bells, bridge creaks, bells, coins) are
  synthesised in code with Web Audio (`src/audio.js`).

## The map

The valley is the real Khumbu at 1/3 scale (`assets/map/`, built by `tools/build_map.py`).

| File | Source | Licence |
|---|---|---|
| `assets/map/near.png`, `far.png` | [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen Terrarium: SRTM and other public elevation data) | Public domain / open data, see the tile attribution |
| `assets/map/map.json` | Trail, rivers, bridges, villages, buildings, runway and peaks from [OpenStreetMap](https://www.openstreetmap.org/copyright) | © OpenStreetMap contributors, ODbL 1.0 |

Rebuild with `python3 tools/build_map.py <tile-cache-dir> <overpass-export.json>` (the script header has the details).
