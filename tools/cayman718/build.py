"""Build the editable 718 and the game asset with Blender 4.3+.

blender -b -P tools/cayman718/build.py
Author vertices in game metres (lateral, height above ground, longitudinal).
The Blender scene stays Z-up. The glTF exporter restores game axes (Y-up).
"""
from collections import defaultdict
from math import cos, pi, sin
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))


def blender_point(point):
    x, height, length = point
    return (x, -length, height)


def linear_rgb(hex_code):
    values = [int(hex_code[index:index + 2], 16) / 255 for index in (0, 2, 4)]
    return [value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in values]


def materials():
    # sRGB paint chips. Only primary and secondary change between practice sessions.
    finishes = {
        'paint': ('eff1f0', 0.22, 0.28), 'primary': ('175acc', 0.22, 0.27),
        'secondary': ('ffc72d', 0.20, 0.29), 'carbon': ('282c30', 0.33, 0.39),
        'trim': ('202427', 0.18, 0.36), 'seam': ('34393a', 0.07, 0.54),
        'glass': ('425b67', 0.21, 0.15), 'headlamp_cover': ('98acb7', 0.08, 0.12),
        'optic': ('302329', 0.4, 0.23),
        'headlight': ('deedfb', 0.32, 0.16), 'brake': ('a90c21', 0.18, 0.23),
        'reverse': ('90999e', 0.30, 0.20), 'grille': ('15191b', 0.28, 0.54),
        'rubber': ('212325', 0.01, 0.88), 'sidewall': ('303133', 0.03, 0.76),
        'alloy': ('9b9fa0', 0.80, 0.31), 'wheel': ('515252', 0.73, 0.31),
        'rotor': ('7f8180', 0.68, 0.54), 'caliper': ('776957', 0.6, 0.42),
        'seat': ('25282a', 0, 0.89), 'red': ('a91520', 0.02, 0.7),
        'lettering': ('b8bdc1', 0.68, 0.3), 'ink': ('151b22', 0.06, 0.43),
    }
    emitters = {'headlight': ('d9edff', 1.25), 'brake': ('fc1521', 0.50), 'reverse': ('e8f3ff', 1.0)}
    palette = {}
    for key, (chip, metal, rough) in finishes.items():
        mat = bpy.data.materials.new(key)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        opacity = {'glass': 0.70, 'headlamp_cover': 0.22}.get(key, 1.0)
        rgba = (*linear_rgb(chip), opacity)
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Alpha'].default_value = rgba[3]
        bsdf.inputs['Metallic'].default_value = metal
        bsdf.inputs['Roughness'].default_value = rough
        mat.diffuse_color = rgba
        if key in ('paint', 'glass', 'headlamp_cover', 'primary', 'secondary', 'optic'):
            bsdf.inputs['Coat Weight'].default_value = 0.8
            bsdf.inputs['Coat Roughness'].default_value = 0.16
        if opacity < 1.0:
            mat.surface_render_method = 'BLENDED'
        if key in emitters:
            rgb, power = emitters[key]
            bsdf.inputs['Emission Color'].default_value = (*linear_rgb(rgb), 1)
            bsdf.inputs['Emission Strength'].default_value = power
        palette[key] = mat
    return palette


class Builder:
    def __init__(self):
        self.materials = materials()
        self.font = bpy.data.fonts.load(str(PROJECT / 'public/fonts/brand.ttf'))
        self.parent = self.empty('Body')

    def empty(self, name, parent=None, center=(0, 0, 0)):
        obj = bpy.data.objects.new(name, None)
        bpy.context.collection.objects.link(obj)
        obj.parent = parent
        obj.location = blender_point(center)
        obj.empty_display_size = 0.09
        return obj

    def mesh(self, name, vertices, faces, material, smooth=True):
        geo = bpy.data.meshes.new(name)
        geo.from_pydata([blender_point(p) for p in vertices], [], list(faces), shade_flat=False)
        geo.materials.append(self.materials[material])
        for face in geo.polygons:
            face.use_smooth = smooth
        geo.update()
        obj = bpy.data.objects.new(name, geo)
        bpy.context.collection.objects.link(obj)
        obj.parent = self.parent
        return obj

    def grid(self, name, nu, nv, point, material, flip=False):
        vertices = [point(i / nu, j / nv) for j in range(nv + 1) for i in range(nu + 1)]
        faces = []
        for j in range(nv):
            for i in range(nu):
                a = j * (nu + 1) + i
                face = (a, a + 1, a + nu + 2, a + nu + 1)
                faces.append(face[::-1] if flip else face)
        return self.mesh(name, vertices, faces, material)

    def tube(self, name, points, radius, material, sides=8, closed=False):
        path = [Vector(p) for p in points]
        if (path[-1] - path[0]).length < 1e-6:
            path.pop()
            closed = True
        angles = [2 * pi * i / sides for i in range(sides)]
        vertices = []
        faces = []
        axis = None
        for i, p in enumerate(path):
            before = path[i - 1] if i or closed else p
            after = path[(i + 1) % len(path)] if closed else path[min(i + 1, len(path) - 1)]
            tangent = ((p - before).normalized() + (after - p).normalized()).normalized()
            if axis is None:
                axis = tangent.orthogonal().normalized()
            else:
                axis = (axis - axis.dot(tangent) * tangent).normalized()
            normal = tangent.cross(axis)
            vertices.extend(p + radius * (axis * cos(a) + normal * sin(a)) for a in angles)
            if i or closed:
                start = ((i - 1) % len(path)) * sides
                for j in range(sides):
                    n = (j + 1) % sides
                    faces.append((start + j, start + n, i * sides + n, i * sides + j))
        if not closed:
            faces.extend((tuple(reversed(range(sides))), tuple(range(len(vertices) - sides, len(vertices)))))
        return self.mesh(name, vertices, faces, material)

    def ellipsoid(self, name, center, radii, material, segments=24, rings=12):
        cx, cy, cz = center
        rx, ry, rz = radii
        def point(u, v):
            angle, phi = u * 2 * pi, v * pi
            return cx + rx * sin(phi) * cos(angle), cy + ry * cos(phi), cz + rz * sin(phi) * sin(angle)
        return self.grid(name, segments, rings, point, material)

    def text(self, name, text, center, height, material, horizontal=(1, 0, 0), vertical=(0, 1, 0)):
        # Scale the actual outlines to cap height and position them in the surface tangent plane.
        font = bpy.data.curves.new(name, 'FONT')
        font.body, font.font, font.resolution_u = text, self.font, 6
        temporary = bpy.data.objects.new(name + ' outlines', font)
        bpy.context.collection.objects.link(temporary)
        evaluated = temporary.evaluated_get(bpy.context.evaluated_depsgraph_get())
        geo = evaluated.to_mesh()
        xs = [v.co.x for v in geo.vertices]
        ys = [v.co.y for v in geo.vertices]
        mx, my = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        scale = height / (max(ys) - min(ys))
        origin, right, up = map(Vector, (center, horizontal, vertical))
        vertices = [origin + scale * ((v.co.x - mx) * right + (v.co.y - my) * up) for v in geo.vertices]
        result = self.mesh(name, vertices, [tuple(p.vertices) for p in geo.polygons], material, False)
        evaluated.to_mesh_clear()
        bpy.data.objects.remove(temporary, do_unlink=True)
        bpy.data.curves.remove(font)
        return result


def batch_for_game():
    # Keep the full part tree in the .blend. Merge only parts with the same parent/finish
    # in the runtime mesh so the lights, colour chips, hubs and rotors remain independent.
    groups = defaultdict(list)
    for obj in bpy.context.scene.objects:
        if obj.type == 'MESH':
            groups[(obj.parent, obj.data.materials[0])].append(obj)
    for (parent, mat), pieces in groups.items():
        bpy.ops.object.select_all(action='DESELECT')
        for obj in pieces:
            obj.select_set(True)
        active = pieces[0]
        bpy.context.view_layer.objects.active = active
        if len(pieces) > 1:
            bpy.ops.object.join()
        active.name = f'{parent.name}_{mat.name}'


def build():
    from body import build_body
    from tail import build_tail
    from equipment import build_cockpit, build_markings, build_wheels

    bpy.ops.wm.read_factory_settings(use_empty=True)
    b = Builder()
    build_body(b)
    build_tail(b)
    build_cockpit(b)
    build_markings(b)
    build_wheels(b)
    bpy.ops.object.select_all(action='DESELECT')
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.color_type = 'MATERIAL'
            space.region_3d.view_location = (0, 0, 0.54)
            space.region_3d.view_distance = 6.1
            space.region_3d.view_rotation = Vector((-4.5, -6, -2.15)).to_track_quat('-Z', 'Y')
    source = PROJECT / 'models/718-cayman-gt4.blend'
    source.parent.mkdir(exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(source), compress=True)
    batch_for_game()
    asset = PROJECT / 'src/assets/718-cayman-gt4.glb'
    asset.parent.mkdir(exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(asset), export_format='GLB', export_texcoords=False,
                              export_tangents=False, export_animations=False, export_yup=True)


if __name__ == '__main__':
    build()
