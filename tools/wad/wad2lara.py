#!/usr/bin/env python3
"""
wad2lara.py — turn a Tomb Raider 4 / TRLE .WAD (e.g. Lara_classic.wad, or any TRLE wad) into the
web assets the game loads:

    public/models/lara_wad/lara.json     skeleton, meshes, per-animation tables (states, dispatches, commands)
    public/models/lara_wad/lara_kf.bin   every keyframe: root offset + 15 joint rotations (packed)
    public/models/lara_wad/lara_tex.png  texture atlas (magenta -> transparent)

usage:  python3 tools/wad/wad2lara.py path/to/Lara_classic.wad [outdir]

The WAD parsing reuses veeti512/wadblender (wad/read.py, wad/data.py — expected in tools/wadblender/wad),
with ONE fix: the animation record stores speed/acceleration as 32-bit 16.16 fixed values, which
wadblender splits into two 16-bit halves.
"""
import sys, os, json, struct, types, math
from dataclasses import dataclass

HERE = os.path.dirname(os.path.abspath(__file__))
WB = os.path.join(HERE, 'wadblender')
pkg = types.ModuleType('wadblender'); pkg.__path__ = [WB]; sys.modules['wadblender'] = pkg
from wadblender.wad import read, data  # noqa: E402


@dataclass
class FixedAnimation(data.DecoderInterface):
    keyframe_offset: int; frame_duration: int; keyframe_size: int; state_ID: int
    speed: int; acceleration: int; lat_speed: int; lat_accel: int
    frame_start: int; frame_end: int; next_animation: int; frame_in: int
    num_state_changes: int; changes_index: int; num_commands: int; commands_offset: int
    size = 40
    format = '<I 2B H 4i 8H'

    def __post_init__(self):
        self.number_of_frames = self.frame_end - self.frame_start + 1


data.Animation = FixedAnimation
read.data.Animation = FixedAnimation


class Opt:
    texture_pages = False


def main():
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', 'public', 'models', 'lara_wad')
    os.makedirs(out, exist_ok=True)
    with open(src, 'rb') as f:
        wad = read.readWAD(f, Opt())
    mv = {m.idx: m for m in wad.movables}
    lara = mv[0]
    skin, jmesh = mv[8], mv[9]          # LARA_SKIN, LARA_SKIN_JOINTS
    n = 15
    S = 1.0 / 512.0   # TR unit -> metre (1 block = 1024 units = 2 m)

    def tree(links):
        """mesh-tree push/pop -> parent index, local offset (TR units)"""
        parent = [-1] * n; off = [[0, 0, 0]] * n; stack = []; cur = 0
        for i in range(1, n):
            op, dx, dy, dz = links[i - 1]
            if op & 1: cur = stack.pop()
            if op & 2: stack.append(cur)
            parent[i] = cur; off[i] = [dx, dy, dz]; cur = i
        return parent, off

    def pivots(links):
        parent, off = tree(links)
        P = [[0, 0, 0]] * n
        for i in range(1, n):
            P[i] = [P[parent[i]][k] + off[i][k] for k in range(3)]
        return P

    parent, off = tree(lara.joints)
    # TR (x right, y down, z fwd) -> game (x LEFT, y up, z fwd): (x,y,z) -> (-x,-y,z)  (a proper rotation)
    joints = [{'parent': parent[i], 'offset': [-off[i][0] * S, -off[i][1] * S, off[i][2] * S]} for i in range(n)]
    skin_piv = pivots(skin.joints); joint_piv = pivots(jmesh.joints)
    conv = lambda v: [-v[0] * S, -v[1] * S, v[2] * S]

    def build(m, shift=(0, 0, 0)):
        """one vertex per polygon corner (so each polygon keeps its own UVs) but SMOOTH vertex normals from the WAD.
        UVs are pulled ~1 atlas pixel toward the polygon centre (half a retro texel at laraTexScale 0.5) so nearest sampling never bleeds into a neighbour."""
        pos = []; nrm = []; uv = []; idx = []; src = []
        W_, H_ = wad.mapwidth, wad.mapheight
        for p in m.polygons:
            face = list(p.face)
            a_, b_, c_, d_ = p.tbox
            if len(face) == 4:
                uvs = [a_, b_, c_, d_]
            else:
                o = p.order
                uvs = [a_, b_, d_] if o == 0 else [b_, c_, a_] if o == 2 else [c_, d_, b_] if o == 4 else [d_, a_, c_]
            cu = sum(u for u, v in uvs) / len(uvs); cv = sum(v for u, v in uvs) / len(uvs)
            base = len(pos) // 3
            for vi, (u, v) in zip(face, uvs):
                vx, vy, vz = m.vertices[vi]
                pos += conv((vx + shift[0], vy + shift[1], vz + shift[2]))
                n = m.normals[vi] if m.normals else (0, -1, 0)
                nrm += [-n[0], -n[1], n[2]]
                du, dv = (cu - u) * W_, (cv - v) * H_
                dist = math.hypot(du, dv)
                t = 0 if dist < 1e-6 else min(0.45, 1.05 / dist)
                uv += [u + (cu - u) * t, 1 - (v + (cv - v) * t)]
                src.append(vi)
            tris = [(0, 1, 2)] if len(face) == 3 else [(0, 1, 2), (0, 2, 3)]
            for t_ in tris:
                idx += [base + t_[0], base + t_[1], base + t_[2]]
        return pos, uv, idx, src, nrm

    # ---- rigid skin segments (positions relative to their own joint) ----
    meshes = []
    for m in skin.meshes:
        pos, uv, idx, _, nrm = build(m)
        meshes.append({'pos': [round(x, 5) for x in pos], 'nrm': [round(x, 3) for x in nrm], 'uv': [round(x, 5) for x in uv], 'idx': idx})

    # ---- joint (seam) meshes: bind-pose model-space positions, each vertex follows bone b0, blended with b1 by w ----
    SK = ['HIPS', 'LEFT_THIGH', 'LEFT_SHIN', 'LEFT_FOOT', 'RIGHT_THIGH', 'RIGHT_SHIN', 'RIGHT_FOOT', 'TORSO', 'RIGHT_UPPER_ARM',
          'RIGHT_FOREARM', 'RIGHT_HAND', 'LEFT_UPPER_ARM', 'LEFT_FOREARM', 'LEFT_HAND', 'HEAD']
    JN = ['HIPS_JOINT', 'LEFT_HIP', 'LEFT_KNEE', 'LEFT_ANKLE', 'RIGHT_HIP', 'RIGHT_KNEE', 'RIGHT_ANKLE', 'PELVIS', 'RIGHT_SHOULDER',
          'RIGHT_ELBOW', 'RIGHT_WRIST', 'LEFT_SHOULDER', 'LEFT_ELBOW', 'LEFT_WRIST', 'NECK']
    mapping = {}   # joint -> {bone: set(vertex idx)}
    cur = None
    toks = open(os.path.join(WB, 'vertex_mapping.txt')).read().split('\n')
    i = 0
    while i < len(toks) - 1:
        head = toks[i].split()
        if len(head) == 2 and head[0] in JN:
            mapping.setdefault(head[0], {}).setdefault(head[1], set()).update(int(x) for x in toks[i + 1].split())
            i += 2
        else:
            i += 1
    jm = []
    for j, m in enumerate(jmesh.meshes):
        pos, uv, idx, src, nrm = build(m, shift=tuple(joint_piv[j]))      # bind world = pivot + local
        mp = mapping.get(JN[j], {})
        bones = {SK.index(b): vs for b, vs in mp.items()}
        b0 = []; b1 = []; w = []
        allb = list(bones.keys()) or [j]
        for vi in src:
            owners = [bi for bi, vs in bones.items() if vi in vs]
            if len(owners) >= 1:
                b0.append(owners[0]); b1.append(owners[0]); w.append(0.0)
            else:   # unlisted vertex: halfway between the two bones of this seam
                x = allb[0]; y = allb[1] if len(allb) > 1 else allb[0]
                b0.append(x); b1.append(y); w.append(0.5 if x != y else 0.0)
        jm.append({'pos': [round(x, 5) for x in pos], 'nrm': [round(x, 3) for x in nrm], 'uv': [round(x, 5) for x in uv], 'idx': idx, 'b0': b0, 'b1': b1, 'w': w})
    pivot_model = [conv(p) for p in skin_piv]   # bind pivots of the skin bones, game axes

    # ---- texture atlas ----
    from PIL import Image
    tex = wad.textureMap  # float rgba, bottom-up, flattened
    W, H = wad.mapwidth, wad.mapheight
    try:
        import numpy as np
        a = (np.array(tex).reshape(H, W, 4) * 255 + 0.5).astype('uint8')[::-1]
        Image.fromarray(a, 'RGBA').save(os.path.join(out, 'lara_tex.png'))
    except Exception as e:  # pragma: no cover
        raise SystemExit('numpy + pillow required: ' + str(e))

    # ---- animations ----
    kf_bytes = bytearray(); bb_bytes = bytearray()
    anims = []
    nk = 0
    for ai, a in enumerate(lara.animations):
        first = nk
        for k in a.keyFrames:
            bb_bytes += struct.pack('<h', k.bb1[2])   # min Y of the bounding box (TR units, negative = above the feet)
            kf_bytes += struct.pack('<3h', *k.offset)
            for r in k.rotations:
                kf_bytes += struct.pack('<3H', *[int(round(v / (2 * math.pi) * 65536)) & 0xFFFF for v in r])
            nk += 1
        sc = {str(s): [[d.inRange, d.outRange, d.nextAnim, d.frameIn] for d in ds] for s, ds in a.stateChanges.items()}
        anims.append({
            'state': a.stateID, 'dur': a.frameDuration, 'speed': a.speed / 65536.0, 'accel': a.acceleration / 65536.0,
            'fs': a.frameStart, 'fe': a.frameEnd, 'next': a.nextAnimation, 'nextFrame': a.frameIn,
            'sc': sc, 'cmd': [list(c) for c in a.commands], 'kf': first, 'nkf': len(a.keyFrames),
        })
    json.dump({'scale': S, 'joints': joints, 'meshes': meshes, 'jmesh': jm, 'pivots': [[round(v, 5) for v in p] for p in pivot_model], 'tex': {'w': W, 'h': H}, 'anims': anims, 'joint_count': n},
              open(os.path.join(out, 'lara.json'), 'w'), separators=(',', ':'))
    open(os.path.join(out, 'lara_kf.bin'), 'wb').write(kf_bytes)
    open(os.path.join(out, 'lara_bb.bin'), 'wb').write(bb_bytes)
    print(f'{src}: {n} meshes, {len(anims)} animations, {nk} keyframes ({len(kf_bytes) // 1024} KB), atlas {W}x{H}')
    print('parents', parent, 'joint meshes', [len(j['pos']) // 3 for j in jm])


if __name__ == '__main__':
    main()
