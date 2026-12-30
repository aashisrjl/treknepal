# Himal: The Long Trail: build steps

**Play:** double-click `trek-nepal.html` and it opens in your browser. It's one self-contained file (game + Three.js),
with no server and no internet needed. Share it by sending the file.

**Develop:** edit `src/`, preview with `python3 -m http.server 5173` (http://localhost:5173), then rebuild the single file with `npm run build`.

## ✅ Step 1: Lukla → Phakding
- 3D Dudh Koshi valley: Lukla shelf with the sloping airstrip, forest descent with stone stairs, river, suspension bridge, Phakding.
- Trekker (WASD + mouse look), Dawa the guide who follows and gives tips, passing trekkers and a porter.
- Body systems: stamina (drains when you climb or run), water, warmth, altitude and AMS (with screen effects and helicopter rescue).
- Trail culture: Lukla gate permit stamp, chorten and mani wall "keep it on your right" karma, prayer flags.
- Teahouses: Lukla breakfast and water, Pema's Teahouse (dal bhat, shower, story, sleep → day summary).
- Day/night cycle, afternoon cloud and fog, night window lights, headlamp, photo mode, elevation profile.

## ✅ Step 2: Phakding → Namche Bazaar (3,440 m) + realistic visuals (this build)
**World**
- Valley extended to 4.4 km of trail: Benkar (waterfall), the Monjo national park gate, Jorsale, the Dudh Koshi / Bhote Koshi
  confluence, the high Hillary Suspension Bridge, the Namche hill, and the terraced Namche Bazaar bowl (lodges, stair lanes, market, prayer wheels, stupa).
- Himalaya on the horizon: Everest, Lhotse, Nuptse and Ama Dablam through the gap from the Namche hill viewpoint, plus Thamserku, Kongde Ri, Kusum Kanguru and Khumbila.

**Visuals**
- Procedural PBR textures (albedo, roughness, normal and height), generated at load time with no image files.
- Terrain shader that blends layers by height, with triplanar rock and two texture scales to hide tiling. Sky image-based lighting, ACES tone mapping, aerial fog.
- 120k wind-animated grass blades. Trees with near/far detail levels that sway. Displaced boulders and granite in the rivers.
- Sherpa houses (masonry plinth, whitewash, carved window frames, tin gable roofs), merged into a few draw calls.
- Jointed, textured people with faces, down jackets, boots, packs, poles and the porter's doko + namlo. Procedural walk/run/idle.
- Yaks with horns, hair skirt, tassels, bells and loads, walking with a four-beat gait.

**Gameplay (Day 2)**
- Monjo national park permit (Rs 3,000) lifts the barrier. Lunch at Jorsale. Hillary Bridge crossing.
- Yak trains: wait on the uphill side, or a load shoves you toward the drop.
- Nima's story on the Namche hill (share chocolate or water for karma).
- First view of Everest, but only in clear weather. AMS now matters on the 800 m climb.
- Namche lodge → Day 2 summary → rest-day free roam. The start screen can skip straight to Day 2.

## ✅ Start flow & look
- Setup screen: choose the route (Day 1 / Day 2), who is trekking (he / she) and gear (down jacket / rain shell / fleece).
  The portraits are rendered live from the game's own 3D models.
- Gear changes gameplay: down jacket (warmest, 12 kg, overheats and makes you thirsty on sunny climbs), rain shell (shrugs off cloud,
  11 kg, poles), fleece (6 kg, quicker and easier on climbs, but cold in cloud and at night, no poles). Dawa comments on your choice.
- Title screen over the live 3D valley: HIMAL / हिमाल, "What time of day?" (morning / midday / golden hour, previews rendered
  from the game), and a loading bar with a walking trekker. About / Controls / Full screen buttons.
- Dark, warm interface throughout (Marcellus + Mukta fonts, gold and red accents) for the HUD, the guide's messages and dialogs.

## ✅ Graphics & animation pass
- Post-processing: ambient occlusion (contact shadows), soft bloom, warm filmic grade with vignette; 4K sun shadow map.
  G cycles graphics best / balanced / fast; it steps down by itself if frames get slow.
- Terrain: anti-tiling sampling on every ground layer; far rock faces get strata instead of a repeating texture.
  Distant peaks use fall-line erosion streaks instead of a tiled normal map (that read as "scales").
- Walk cycle: heel strike → toe-off foot roll, hip drop and sway, arm lag, leaning into turns and slopes, pack bounce,
  idle weight shift and breathing. Movement eases in and out.
- Camera: lower, closer follow camera that swings behind you as you walk forward, leads the view and soaks up step bounce.
- Dev server (`tools/serve.py`) sends no-cache headers so a reload always picks up edits.

## ✅ Real art (CC0)
- Photo-scanned ground, rock, snow, gravel, trail, stone walls, plaster, planks and tin roofs from Poly Haven
  (`assets/tex`, packed by `tools/pack_textures.py`; grass recoloured greener, rock recoloured grey for Khumbu).
- Photographed daytime sky with real clouds (`assets/sky.hdr`), turned so its sun lines up with the game's, tinted at
  dawn and dusk, painted sky and stars at night. It also lights the scene.
- Real skinned people from Quaternius's Universal Base Characters (`assets/chars`, packed by `tools/pack_characters.py`):
  jacket, trousers, boots and gloves are shells grown from the body mesh; the skeleton is posed from the procedural gait;
  packs, hats, poles and doko ride on top. Falls back to the built-in bodies if the files are missing.
- The single file (now `trek-nepal.html`) inlines the art (about 25 MB). Credits in `CREDITS.md` and the About panel.

## ✅ Khumbu houses and lodges
- Three wall styles: whitewash, grey granite with big corner stones, or stone below and whitewash above; some flat roofs
  with parapets and firewood.
- Sherpa windows: open painted frames with small panes, a stepped lintel with a row of little blocks, sill, glass set back;
  black trapezoid surrounds on whitewash.
- Corrugated tin roofs with real ripples, deep eaves, fascia, rafter ends and stones holding the sheets down.
- Water tanks, solar panels, stone chimneys, firewood stacks, joist ends, plank doors with iron bands.
- Lodges: glass-fronted dining room and a wooden balcony with the sign above it.

## ⏭ Step 3: Namche acclimatisation day → Tengboche
- Hike up to the Everest View Hotel and back down to sleep ("climb high, sleep low").
- Sherpa museum, Saturday market, buying gear and hiring a porter.
- Tengboche monastery, rhododendron forest, Ama Dablam view.

## Later
- Photo journal with peaks and wildlife (tahr, musk deer, danphe), more trails.

## ✅ The real map
- The valley is the real Khumbu at 1/3 scale in all three axes (real slopes, real altitudes on the HUD):
  elevation from AWS Terrain Tiles, everything else from OpenStreetMap. `tools/build_map.py` rebuilds it.
- The trail is the real path from Lukla through Cheplung, Phakding, Benkar, Monjo and Jorsale, over the new
  Hillary Bridge to Namche, with its six real river crossings. Day 1 ≈ 2.6 km, Day 2 ≈ 3.1 km plus the hill
  (15–20 minutes each).
- Houses stand where real buildings do, thinned out and turned the way the real ones face; every hamlet on the
  map has its houses. Lukla's runway has its real position, direction and slope.
- The skyline is real elevation out to 12 km (36 km real): Everest peeks over the ridge from the Namche hill
  where it really does, and the viewpoint is placed by a sightline test.

## ✅ Sound and Nepali voices
- River, wind, birds, night crickets, footsteps on stone, grass and bridge planks, yak bells, bridge creaks,
  prayer bells, coins and stamps, all synthesised in code (`src/audio.js`), placed in 3D around you.
- Every person on the trail greets you out loud in Nepali; neighbours chat with each other, shopkeepers in
  Namche call out, herders call their yaks, and Pema, Nima, the ranger and the lodge hosts speak their lines.
  Recorded with Piper's 18-speaker Nepali voice (`tools/make_voices.py`). M or the 🔊 button mutes.
- Background music composed live (bansuri, tanpura, madal, singing bowls) that changes for the menu, the trail,
  villages and night, and steps back when people talk. N or 🎵 turns it off.
- Speech bubbles above people's heads (Devanagari, romanised Nepali, English). Trekkers going up ask you the
  popular trek questions (answer right for karma, three right earns the "Trail wisdom" stamp); trekkers coming
  down share tips; locals, guides and shopkeepers answer what you ask them (E).
- Casual trail talk: "Ke chha ho?", "Oho! Ke chha?", "Aba dherai chhaina", "Aaipugna laagyo dai/didi" near the
  day's end, "Thaaknu bhayo?" when you are tired; you answer "Thik chha!". A proper namaste (palms together at the
  chest, small bow).

## ✅ Rest spots
- Benches, flat sitting stones and stone chautaras along the trail (terraced on the Namche hill), about every
  quarter to half kilometre. Walk up and press E or 🪑 Sit down; sitting fills stamina in a few seconds.
  E, W or 🧍 Get up to stand. Some spots already have locals resting and chatting on them.

## ✅ Guide choice and village dogs
- Setup screen: trek with Dawa, or on your own (tips from your guidebook, Rs 3,500 a day more to spend).
- 23 village dogs: asleep in the sun, wandering the lanes, barking at yak trains, and some follow you for a while.

## ✅ Farm animals, start screen, settings
- Cows graze at the edge of each village (they moo); hens peck near the houses and scatter, clucking, when you walk through.
- Painted dawn panorama with fluttering prayer flags behind the setup screen; About, Controls, Music, Sound and Full screen work from the first screen.
- Settings panel (⚙ or O): music, sound and volume sliders, time of day, weather, clock speed, picture quality, mouse speed and invert, bubbles, key hints, full screen. Saved in the browser.

## ✅ Map, bag, mouse and phones
- Top left shows only the time and a mini map that turns with you; Tab or a click opens the full map with today's tasks.
- Bag (B): take the trekking poles out or put them away, headlamp, water bottle. You start without poles.
- Click the prompt, right-click, or click while in mouse look to do what E does. Setting to turn "click for mouse look" off.
- Phones and tablets: walk stick on the left, drag to look, Run and lamp buttons, tap the prompt, compact HUD.

## ✅ Bicycles
- 9 mountain bikes on kickstands in the villages: suspension fork, disc brakes, knobbly tyres, 32 spokes, chain and cassette, riser bar, bell, light, bottle.
- Ride with W/S/A/D (Shift: faster gear, R: bell, E: get off); lean in turns, pitch on slopes, cranks freewheel when coasting.
- The rider is fitted to the bike: saddle height from leg length, feet and hands solved onto the pedals and grips (two-bone IK on the skinned skeleton).
- Climbs over 17% cannot be ridden: get off and walk; the bike stays where you leave it. Going down you can ride anywhere, stone steps and grass included (bumps on each step, rider stands up off the saddle, pedals level).
- A bike waits at the top of every big climb (26 bikes in all). Hold S when stopped to roll the bike backwards.
