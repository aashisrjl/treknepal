#!/usr/bin/env python3
"""Build the game's map from real data.

  python3 tools/build_map.py <cache_dir> <osm.json>

Elevation: AWS Terrain Tiles (Terrarium PNGs, public, no key), cached in <cache_dir>.
Vectors:   an OpenStreetMap Overpass export (ways: highway, waterway, building, aeroway; nodes: place, peak).

The world is the real Khumbu at 1/3 scale in all three axes, so slopes keep their real steepness and the
Lukla → Namche walk takes about 35 minutes instead of two days. +x is east, -z is north, y = (alt - 2560) / 3.

Writes:
  assets/map/near.png  heights every 8 m over the playable area   (R,G = (alt-1500)*10 as 16 bits)
  assets/map/far.png   heights every 48 m over a ±12 km square    (same encoding)
  assets/map/map.json  projection, rivers, the main trail and its bridges, villages, buildings, peaks, runway
"""
import json, math, os, sys, heapq, urllib.request
import numpy as np
from PIL import Image

LON0, LAT0, SCALE = 86.725, 27.745, 3.0
KX = 111320.0 * math.cos(math.radians(LAT0)) / SCALE    # game metres per degree of longitude
KZ = 110574.0 / SCALE                                    # game metres per degree of latitude
NEAR = dict(x0=-1312, x1=1312, z0=-2688, z1=2688, step=8)
FAR = dict(x0=-12000, x1=12000, z0=-12000, z1=12000, step=48)
ALT_BASE = 1500.0

def to_game(lat, lon): return ((lon - LON0) * KX, -(lat - LAT0) * KZ)
def to_ll(x, z): return (LAT0 - z / KZ, LON0 + x / KX)

def tile_xy(lat, lon, zoom):
    n = 2 ** zoom
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n

class DEM:
    def __init__(self, cache, zoom, lat0, lat1, lon0, lon1):
        self.zoom = zoom
        ax, ay = tile_xy(lat1, lon0, zoom); bx, by = tile_xy(lat0, lon1, zoom)
        self.tx0, self.ty0 = int(ax), int(ay)
        tx1, ty1 = int(bx), int(by)
        W, H = (tx1 - self.tx0 + 1) * 256, (ty1 - self.ty0 + 1) * 256
        self.img = np.zeros((H, W), np.float32)
        for tx in range(self.tx0, tx1 + 1):
            for ty in range(self.ty0, ty1 + 1):
                p = os.path.join(cache, f'{zoom}_{tx}_{ty}.png')
                if not os.path.exists(p):
                    url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{tx}/{ty}.png'
                    with urllib.request.urlopen(url, timeout=30) as r, open(p, 'wb') as f: f.write(r.read())
                a = np.asarray(Image.open(p).convert('RGB'), np.float32)
                e = a[:, :, 0] * 256 + a[:, :, 1] + a[:, :, 2] / 256 - 32768
                self.img[(ty - self.ty0) * 256:(ty - self.ty0 + 1) * 256, (tx - self.tx0) * 256:(tx - self.tx0 + 1) * 256] = e

    def sample(self, lat, lon):  # arrays ok
        x, y = tile_xy(lat, lon, self.zoom) if np.isscalar(lat) else self._txy(lat, lon)
        px = (x - self.tx0) * 256 - 0.5; py = (y - self.ty0) * 256 - 0.5
        H, W = self.img.shape
        px = np.clip(px, 0, W - 1.001); py = np.clip(py, 0, H - 1.001)
        i = np.floor(px).astype(int); j = np.floor(py).astype(int); fx = px - i; fy = py - j
        I = self.img
        return (I[j, i] * (1 - fx) + I[j, i + 1] * fx) * (1 - fy) + (I[j + 1, i] * (1 - fx) + I[j + 1, i + 1] * fx) * fy

    def _txy(self, lat, lon):
        n = 2 ** self.zoom
        return (lon + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n

def grid_png(dem, G, path):
    xs = np.arange(G['x0'], G['x1'] + 0.1, G['step']); zs = np.arange(G['z0'], G['z1'] + 0.1, G['step'])
    X, Z = np.meshgrid(xs, zs)
    lat, lon = LAT0 - Z / KZ, LON0 + X / KX
    alt = dem.sample(lat, lon)
    v = np.clip((alt - ALT_BASE) * 10, 0, 65535).astype(np.uint32)
    rgb = np.zeros(v.shape + (3,), np.uint8); rgb[..., 0] = v >> 8; rgb[..., 1] = v & 255
    Image.fromarray(rgb, 'RGB').save(path, optimize=True)
    print(path, rgb.shape[1], 'x', rgb.shape[0], round(os.path.getsize(path) / 1024), 'KB', 'alt', int(alt.min()), '–', int(alt.max()))
    return len(xs), len(zs)

def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))

def main():
    cache, osm_path = sys.argv[1], sys.argv[2]
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(root, 'assets', 'map'); os.makedirs(out, exist_ok=True)
    os.makedirs(cache, exist_ok=True)
    nlat0, nlon0 = to_ll(NEAR['x0'], NEAR['z1']); nlat1, nlon1 = to_ll(NEAR['x1'], NEAR['z0'])
    flat0, flon0 = to_ll(FAR['x0'], FAR['z1']); flat1, flon1 = to_ll(FAR['x1'], FAR['z0'])
    near = DEM(cache, 13, nlat0 - 0.01, nlat1 + 0.01, nlon0 - 0.01, nlon1 + 0.01)
    far = DEM(cache, 11, flat0 - 0.02, flat1 + 0.02, flon0 - 0.02, flon1 + 0.02)
    nW, nH = grid_png(near, NEAR, os.path.join(out, 'near.png'))
    fW, fH = grid_png(far, FAR, os.path.join(out, 'far.png'))

    d = json.load(open(osm_path))
    N = {e['id']: (e['lat'], e['lon']) for e in d['elements'] if e['type'] == 'node' and 'lat' in e}
    nodes = {e['id']: e for e in d['elements'] if e['type'] == 'node' and 'tags' in e}
    ways = [e for e in d['elements'] if e['type'] == 'way' and 'tags' in e]
    inside = lambda x, z, m=0: NEAR['x0'] - m <= x <= NEAR['x1'] + m and NEAR['z0'] - m <= z <= NEAR['z1'] + m
    alt_at = lambda lat, lon: float(near.sample(lat, lon))

    # ---- places
    places = {}
    for e in nodes.values():
        t = e['tags']
        if t.get('place') in ('village', 'hamlet', 'town'):
            nm = t.get('name:en') or t.get('name'); x, z = to_game(e['lat'], e['lon'])
            if nm and inside(x, z): places[nm] = dict(x=round(x, 1), z=round(z, 1), alt=round(alt_at(e['lat'], e['lon'])), kind=t['place'])

    # ---- rivers: join ways of the same name into downstream chains
    rivers = []
    for name, width in (('Dudh Koshi', 9), ('Bhote Koshi', 7), ('Thado Koshi Khola', 4)):
        segs = [[N[n] for n in w['nodes'] if n in N] for w in ways if w['tags'].get('waterway') == 'river' and (w['tags'].get('name:en') or w['tags'].get('name')) == name]
        chains = []
        segs = [s for s in segs if len(s) > 1]
        while segs:
            c = segs.pop(0); grown = True
            while grown:
                grown = False
                for k, s in enumerate(segs):
                    if hav(c[-1], s[0]) < 30: c = c + s[1:]; segs.pop(k); grown = True; break
                    if hav(s[-1], c[0]) < 30: c = s + c[1:]; segs.pop(k); grown = True; break
            chains.append(c)
        for c in chains:
            pts = []
            for lat, lon in c:
                x, z = to_game(lat, lon)
                if not inside(x, z, 300): continue
                if pts and math.hypot(x - pts[-1][0], z - pts[-1][1]) < 5: continue
                pts.append([x, z])
            if len(pts) < 8: continue
            # river bed: lowest ground near each point, then never rising downstream
            ys = []
            for x, z in pts:
                m = 1e9
                for ox in (-10, 0, 10):
                    for oz in (-10, 0, 10):
                        la, lo = to_ll(x + ox, z + oz); m = min(m, alt_at(la, lo))
                ys.append(m)
            for i in range(1, len(ys)): ys[i] = min(ys[i], ys[i - 1])
            rivers.append(dict(name=name, width=width, pts=[[round(x, 1), round(z, 1), round(y, 1)] for (x, z), y in zip(pts, ys)]))
    print('rivers', [(r['name'], len(r['pts'])) for r in rivers])

    # ---- trail: shortest walk through the path network, village to village
    adj = {}
    wayof = {}
    for w in ways:
        t = w['tags']
        if t.get('highway') not in ('path', 'footway', 'steps', 'track', 'pedestrian', 'unclassified'): continue
        ns = [n for n in w['nodes'] if n in N]
        for a, b in zip(ns, ns[1:]):
            L = hav(N[a], N[b]) * (1.0 if t.get('highway') != 'track' else 1.3)
            adj.setdefault(a, []).append((b, L)); adj.setdefault(b, []).append((a, L))
            wayof[(a, b)] = wayof[(b, a)] = w
    def nearest(lat, lon):
        return min(adj, key=lambda n: hav(N[n], (lat, lon)))
    def dijkstra(s, g):
        dist = {s: 0}; prev = {}; q = [(0, s)]
        while q:
            dd, u = heapq.heappop(q)
            if u == g: break
            if dd > dist[u]: continue
            for v, L in adj[u]:
                nd = dd + L
                if nd < dist.get(v, 1e18): dist[v] = nd; prev[v] = u; heapq.heappush(q, (nd, v))
        path = [g]
        while path[-1] != s: path.append(prev[path[-1]])
        return path[::-1]
    hill = next(w for w in ways if any((w['tags'].get(k) or '').lower().startswith('new hillary') for k in ('name', 'name:en')))
    hn = [n for n in hill['nodes'] if n in N]
    stops = [('Lukla', places['Lukla']), ('Cheplung', places['Cheplung']), ('Phakding', places['Phakding']),
             ('Benkar', places['Benkar']), ('Monjo', places['Monjo']), ('Jorsale', places['Jorsale'])]
    seq = [nearest(*to_ll(p['x'], p['z'])) for _, p in stops] + [hn[0], hn[-1], nearest(*to_ll(places['Namche Bazaar']['x'], places['Namche Bazaar']['z']))]
    route = [seq[0]]
    for a, b in zip(seq, seq[1:]):
        if a == b: continue
        p = dijkstra(a, b) if (a, b) not in ((hn[0], hn[-1]), (hn[-1], hn[0])) else hn if a == hn[0] else hn[::-1]
        route += p[1:]
    trail, bridges, cur = [], [], None
    for i, n in enumerate(route):
        x, z = to_game(*N[n])
        w = wayof.get((route[i - 1], n)) if i else None
        br = w is not None and w['tags'].get('bridge') in ('yes', 'suspension')
        if br:
            if cur is None:
                cur = dict(name=w['tags'].get('name:en') or w['tags'].get('name') or '', i0=len(trail) - 1); bridges.append(cur)
            cur['i1'] = len(trail)
        else: cur = None
        trail.append([round(x, 1), round(z, 1)])
    L = sum(math.hypot(trail[i][0] - trail[i - 1][0], trail[i][1] - trail[i - 1][1]) for i in range(1, len(trail)))
    print('trail', len(trail), 'points', round(L), 'game m;', len(bridges), 'bridges')

    # ---- buildings
    bld = []
    for w in ways:
        if 'building' not in w['tags']: continue
        ps = [to_game(*N[n]) for n in w['nodes'] if n in N]
        if len(ps) < 4: continue
        cx = sum(p[0] for p in ps[:-1]) / (len(ps) - 1); cz = sum(p[1] for p in ps[:-1]) / (len(ps) - 1)
        if not inside(cx, cz): continue
        best, ang = 0, 0
        for a, b in zip(ps, ps[1:]):
            l = math.hypot(b[0] - a[0], b[1] - a[1])
            if l > best: best, ang = l, math.atan2(b[0] - a[0], b[1] - a[1])
        area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ps, ps[1:]))) / 2 * SCALE * SCALE
        t = w['tags']
        bld.append([round(cx, 1), round(cz, 1), round(ang, 2), round(area), 1 if t.get('tourism') in ('guest_house', 'hotel', 'hostel') or t.get('building') in ('hotel',) else 0])
    print('buildings', len(bld))

    # ---- runway (Lukla's: the one nearest the village)
    rw = []
    for w in ways:
        if w['tags'].get('aeroway') == 'runway':
            ps = [to_game(*N[n]) for n in w['nodes'] if n in N]
            rw.append(ps)
    lu = places['Lukla']
    rw = min(rw, key=lambda ps: math.hypot(ps[0][0] - lu['x'], ps[0][1] - lu['z']))
    a, b = rw[0], rw[-1]
    runway = dict(a=[round(a[0], 1), round(a[1], 1), round(alt_at(*to_ll(*a)))], b=[round(b[0], 1), round(b[1], 1), round(alt_at(*to_ll(*b)))])

    # ---- peaks
    peaks = []
    for e in nodes.values():
        t = e['tags']
        if t.get('natural') == 'peak' and (t.get('name:en') or t.get('name')):
            x, z = to_game(e['lat'], e['lon'])
            peaks.append(dict(name=t.get('name:en') or t['name'], x=round(x), z=round(z), alt=int(float(t.get('ele', '0').split()[0] or 0)) if t.get('ele', '').replace('.', '').split(' ')[0].isdigit() else None))
    for nm, lat, lon, alt in (('Mount Everest', 27.9881, 86.9250, 8849), ('Lhotse', 27.9617, 86.9333, 8516), ('Nuptse', 27.9675, 86.8867, 7861), ('Ama Dablam', 27.8617, 86.8614, 6812)):
        if not any(p['name'] == nm for p in peaks):
            x, z = to_game(lat, lon); peaks.append(dict(name=nm, x=round(x), z=round(z), alt=alt))

    data = dict(
        source='Elevation: AWS Terrain Tiles (Mapzen Terrarium; SRTM and others). Map data © OpenStreetMap contributors (ODbL).',
        proj=dict(lon0=LON0, lat0=LAT0, scale=SCALE, kx=KX, kz=KZ),
        near=dict(**NEAR, w=nW, h=nH), far=dict(**FAR, w=fW, h=fH), altBase=ALT_BASE,
        places=places, rivers=rivers, trail=trail, bridges=bridges, runway=runway, buildings=bld, peaks=peaks,
    )
    p = os.path.join(out, 'map.json')
    json.dump(data, open(p, 'w'), separators=(',', ':'))
    print(p, round(os.path.getsize(p) / 1024), 'KB')
    for b in bridges:
        x0, z0 = trail[b['i0']]; x1, z1 = trail[b['i1']]
        print('  bridge', repr(b['name']), 'len', round(math.hypot(x1 - x0, z1 - z0), 1), 'at', round(x0), round(z0))
    for nm in ('Lukla', 'Cheplung', 'Phakding', 'Benkar', 'Monjo', 'Jorsale', 'Namche Bazaar'):
        print('  ', nm, places[nm])

if __name__ == '__main__':
    main()
