# Packs Quaternius "Universal Base Characters" (CC0) into one small .glb per trekker:
# body + eyes + eyebrows + a hairstyle (rigged to the same skeleton), only the attributes the game uses,
# textures shrunk to 1024 (hair 512) JPEG/PNG.
# usage: python3 tools/pack_characters.py "<...>/Universal Base Characters[Standard]" assets/chars
import json, struct, sys, os, io
from PIL import Image

root, out = sys.argv[1], sys.argv[2]
base = os.path.join(root, 'Base Characters', 'Godot - UE')
hairdir = os.path.join(root, 'Hairstyles', 'Rigged to Head Bone', 'glTF (Godot -Unreal)')
os.makedirs(out, exist_ok=True)

CTYPE = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
KEEP = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']


def load(path):
    g = json.load(open(path))
    d = os.path.dirname(path)
    bins = [open(os.path.join(d, b['uri']), 'rb').read() for b in g['buffers']]
    return g, d, bins


def acc_bytes(g, bins, ai):
    a = g['accessors'][ai]
    bv = g['bufferViews'][a['bufferView']]
    size = struct.calcsize(CTYPE[a['componentType']]) * NCOMP[a['type']]
    stride = bv.get('byteStride', size)
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    buf = bins[bv['buffer']]
    if stride == size:
        return buf[start:start + size * a['count']]
    return b''.join(buf[start + i * stride:start + i * stride + size] for i in range(a['count']))


class Out:
    def __init__(self):
        self.bin = bytearray(); self.views = []; self.accs = []; self.images = []; self.textures = []

    def view(self, data, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        self.bin += data; self.views.append(v)
        return len(self.views) - 1

    def acc(self, g, bins, ai, target):
        a = dict(g['accessors'][ai]); data = acc_bytes(g, bins, ai)
        a['bufferView'] = self.view(data, target); a.pop('byteOffset', None); a.pop('sparse', None)
        self.accs.append(a)
        return len(self.accs) - 1

    def image(self, path, size, keep_alpha=False, gray=False):
        im = Image.open(path)
        im = im.convert('RGBA' if keep_alpha else ('L' if gray else 'RGB')).resize((size, size), Image.LANCZOS)
        b = io.BytesIO()
        if keep_alpha: im.save(b, 'PNG', optimize=True); mime = 'image/png'
        else:
            if gray: im = Image.merge('RGB', (im, im, im))  # glTF roughness lives in G
            im.save(b, 'JPEG', quality=86); mime = 'image/jpeg'
        self.images.append({'bufferView': self.view(b.getvalue()), 'mimeType': mime})
        self.textures.append({'source': len(self.images) - 1})
        return len(self.textures) - 1


def build(name, body_file, hair_file, out_name):
    g, d, bins = load(os.path.join(base, body_file))
    o = Out()
    tex_cache = {}

    def tex(gg, dd, ti, size, alpha=False, gray=False):
        uri = gg['images'][gg['textures'][ti]['source']]['uri']
        key = (dd, uri, size, alpha, gray)
        if key not in tex_cache:
            path = os.path.join(dd, uri)
            for alt in (path, path.replace('_png.png', '.png'), os.path.join(root, 'Base Characters', 'Textures', os.path.basename(path).replace('_png.png', '.png'))):
                if os.path.exists(alt): path = alt; break
            tex_cache[key] = o.image(path, size, alpha, gray)
        return tex_cache[key]

    def mat(gg, dd, m, hair=False):
        m = json.loads(json.dumps(m)); pb = m.get('pbrMetallicRoughness', {})
        size = 512 if hair or 'Eye' in m['name'] else 1024
        if 'baseColorTexture' in pb: pb['baseColorTexture'] = {'index': tex(gg, dd, pb['baseColorTexture']['index'], size, alpha=hair)}
        if 'metallicRoughnessTexture' in pb: pb['metallicRoughnessTexture'] = {'index': tex(gg, dd, pb['metallicRoughnessTexture']['index'], 1024, gray=True)}
        if 'normalTexture' in m: m['normalTexture'] = {'index': tex(gg, dd, m['normalTexture']['index'], size)}
        if hair: m['alphaMode'] = 'MASK'; m['alphaCutoff'] = 0.4
        return m

    materials, meshes, mesh_nodes = [], [], []

    def add_mesh(gg, dd, bb, mi, node_name, hair=False):
        me = gg['meshes'][mi]; prims = []
        for p in me['primitives']:
            attrs = {k: o.acc(gg, bb, p['attributes'][k], 34962) for k in KEEP if k in p['attributes']}
            materials.append(mat(gg, dd, gg['materials'][p['material']], hair))
            prims.append({'attributes': attrs, 'indices': o.acc(gg, bb, p['indices'], 34963), 'material': len(materials) - 1})
        meshes.append({'name': node_name, 'primitives': prims})
        mesh_nodes.append({'name': node_name, 'mesh': len(meshes) - 1, 'skin': 0})

    for nd in g['nodes']:
        if 'mesh' in nd: add_mesh(g, d, bins, nd['mesh'], nd['name'])
    if hair_file:
        hg, hd, hb = load(os.path.join(hairdir, hair_file))
        hj = [hg['nodes'][j]['name'] for j in hg['skins'][0]['joints']]
        bj = [g['nodes'][j]['name'] for j in g['skins'][0]['joints']]
        assert hj == bj, 'hair skeleton differs'
        for nd in hg['nodes']:
            if 'mesh' in nd: add_mesh(hg, hd, hb, nd['mesh'], 'Hair', hair=True)

    # skeleton: copy the bone nodes (everything without a mesh), then the mesh nodes and the armature
    bone_nodes = [i for i, nd in enumerate(g['nodes']) if 'mesh' not in nd and nd.get('name') != 'Armature']
    remap = {old: new for new, old in enumerate(bone_nodes)}
    nodes = []
    for i in bone_nodes:
        nd = {k: v for k, v in g['nodes'][i].items() if k in ('name', 'translation', 'rotation', 'scale', 'children')}
        if 'children' in nd: nd['children'] = [remap[c] for c in nd['children'] if c in remap]
        nodes.append(nd)
    first_mesh = len(nodes); nodes += mesh_nodes
    arm_old = next(i for i, nd in enumerate(g['nodes']) if nd.get('name') == 'Armature')
    skel_root = [remap[c] for c in g['nodes'][arm_old]['children'] if c in remap]
    nodes.append({'name': 'Armature', 'children': list(range(first_mesh, first_mesh + len(mesh_nodes))) + skel_root})
    skin = g['skins'][0]
    ibm = o.acc(g, bins, skin['inverseBindMatrices'], None)
    skins = [{'joints': [remap[j] for j in skin['joints']], 'inverseBindMatrices': ibm, 'skeleton': skel_root[0]}]

    gltf = {'asset': {'version': '2.0', 'generator': 'himal pack_characters', 'copyright': 'Quaternius, CC0'},
            'scene': 0, 'scenes': [{'nodes': [len(nodes) - 1]}], 'nodes': nodes, 'meshes': meshes, 'materials': materials,
            'skins': skins, 'accessors': o.accs, 'bufferViews': o.views, 'images': o.images, 'textures': o.textures,
            'samplers': [{}], 'buffers': [{'byteLength': len(o.bin)}]}
    for t in gltf['textures']: t['sampler'] = 0
    js = json.dumps(gltf, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    while len(o.bin) % 4: o.bin.append(0)
    glb = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(o.bin))
    glb += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(o.bin), 0x004E4942) + bytes(o.bin)
    open(os.path.join(out, out_name), 'wb').write(glb)
    print(out_name, len(glb) // 1024, 'KB')


build('he', 'Superhero_Male_FullBody.gltf', 'Hair_SimpleParted.gltf', 'he.glb')
build('she', 'Superhero_Female_FullBody.gltf', 'Hair_Long.gltf', 'she.glb')
