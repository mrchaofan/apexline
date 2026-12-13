import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { createTrack } from '../src/track.js';
import { halfRoadWidth, driveableSurfaceMesh, EDGE_LINE_INSETS, KERB_INNER_EDGE, MARK_HEIGHT } from '../src/road-surface.js';
import { addRoadMeshes } from '../src/track-environment.js';
import { buildCircuitColliders } from '../src/physics.js';
import { makeScenery } from '../src/software-game.js';

test('visible road, Rapier hits and continuous wheel contacts follow all five materials around the lap', async () => {
  const track = createTrack();
  const mesh = driveableSurfaceMesh(track);
  const materials = Object.fromEntries(mesh.groups.map(({material}) => [material, new THREE.MeshBasicMaterial()]));
  const scene = new THREE.Scene();
  addRoadMeshes(scene, mesh, materials);

  // Frustum culling is by road section. Check the draws still cover every
  // face once with the right material, without allocating duplicate buffers.
  const draws = [];
  for (const road of scene.children) {
    const geo = road.geometry;
    assert.equal(geo.attributes.position.array, mesh.positions);
    assert.equal(geo.attributes.normal.array, mesh.normals);
    assert.equal(geo.index.array, mesh.indices);
    for (const draw of geo.groups) draws.push({ ...draw, material: road.material[draw.materialIndex] });
  }
  draws.sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const draw of draws) {
    assert.equal(draw.start, cursor);
    const group = mesh.groups.find(g => g.start <= cursor && cursor < g.start + g.count);
    assert.equal(materials[group.material], draw.material);
    cursor += draw.count;
    assert.ok(cursor <= group.start + group.count);
  }
  assert.equal(cursor, mesh.indices.length);

  await RAPIER.init();
  const world = new RAPIER.World({x: 0, y: -9.81, z: 0});
  try {
    const collider = buildCircuitColliders(world, track);
    world.step();
    const sections = new Set();
    const vertices = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const face = new THREE.Vector3(), shaded = new THREE.Vector3(), wheel = new THREE.Vector3();
    const point = new THREE.Vector3(), temp = new THREE.Vector3();
    // Both triangles of each barrier panel must face cars approaching it
    // from the circuit. A reversed shared diagonal breaks internal-edge normals.
    const wall = world.colliders.getAll().find(c => c.handle !== collider.handle).shape;
    for (let i = 0; i < wall.indices.length; i += 3) {
      for (let j = 0; j < 3; j++) vertices[j].fromArray(wall.vertices, 3 * wall.indices[i + j]);
      THREE.Triangle.getNormal(...vertices, face);
      point.copy(vertices[0]).add(vertices[1]).add(vertices[2]).multiplyScalar(1 / 3);
      const center = track.sample(point.x, point.z);
      assert.ok((center.x - point.x) * face.x + (center.z - point.z) * face.z > 0);
    }
    const weights = [0.28, 0.37, 0.35];
    for (const group of mesh.groups) {
      const surface = group.material.startsWith('kerb') ? 'kerb' : group.material;
      const sideCounts = [0, 0];
      for (let k = group.start; k < group.start + group.count; k += 3 * 71) {
        point.set(0, 0, 0);
        shaded.set(0, 0, 0);
        for (let i = 0; i < 3; i++) {
          const vertex = mesh.indices[k + i];
          vertices[i].fromArray(mesh.positions, 3 * vertex);
          point.addScaledVector(vertices[i], weights[i]);
          shaded.addScaledVector(temp.fromArray(mesh.normals, 3 * vertex), weights[i]);
        }
        const contact = track.surfaceAt(point.x, point.z);
        const p = track.at(contact.distance), l = contact.lateral;
        if (Math.abs(l) > (l < 0 ? p.barrierNegative : p.barrierPositive)) continue;
        const where = group.material + ' at ' + contact.distance.toFixed(2) + ' m';
        const ray = new RAPIER.Ray({x: point.x, y: point.y + 0.5, z: point.z}, {x: 0, y: -1, z: 0});
        const hit = world.castRay(ray, 1, true, undefined, undefined, undefined, undefined, c => c.handle === collider.handle);
        assert.ok(hit && Math.abs(hit.timeOfImpact - 0.5) < 0.0002, 'render/collider height on ' + where);
        assert.ok(Math.abs(contact.height - point.y) < (surface === 'asphalt' ? 0.001 : 0.003), 'wheel height on ' + where);

        THREE.Triangle.getNormal(...vertices, face);
        wheel.set(contact.normal.x, contact.normal.y, contact.normal.z);
        assert.ok(THREE.MathUtils.radToDeg(wheel.angleTo(face)) < (surface === 'kerb' ? 1.5 : 0.3), 'face normal on ' + where);
        assert.ok(THREE.MathUtils.radToDeg(wheel.angleTo(shaded)) < 1, 'shading normal on ' + where);
        if (surface !== contact.surface) {
          // The straight triangles can straddle the curved edge by millimetres
          // where a kerb tapers to zero width.
          const edge = Math.abs(l) - halfRoadWidth(p, l);
          const width = l < 0 ? p.kerbNegative : p.kerbPositive;
          assert.equal(surface, 'kerb', where);
          assert.ok(Math.min(Math.abs(edge - width), Math.abs(edge - KERB_INNER_EDGE)) < 0.004, 'material on ' + where);
        }
        sections.add(Math.floor(p.distance / 100));
        sideCounts[Number(l > 0)]++;
      }
      assert.ok(sideCounts.every(n => n > 40), 'both sides of ' + group.material);
    }
    assert.equal(sections.size, Math.ceil(track.length / 100));
  } finally {
    world.free();
    for (const m of Object.values(materials)) m.dispose();
    for (const road of scene.children) road.geometry.dispose();
  }
});

test('Canvas draws every original triangle once in the correct material and road segment', () => {
  const track = createTrack(), mesh = driveableSurfaceMesh(track);
  const road = makeScenery(track, mesh).filter(record => record.type === 'road');
  const next = Object.fromEntries(mesh.groups.map(g => [g.material, g.start]));
  const rowDistances = new Float64Array(mesh.positions.length / 3);
  for (const row of mesh.rows) rowDistances.fill(row.distance, row.bands[0], row.bands[7] + 1);
  let d = 0;
  for (const span of road) {
    assert.ok(Math.abs(span.p.distance - d) < 0.000001);
    const end = d + span.length;
    for (const [material, [start, count]] of span.faces) {
      assert.equal(start, next[material]);
      assert.equal(count % 3, 0);
      for (let i = start; i < start + count; i++) {
        const position = rowDistances[mesh.indices[i]];
        assert.ok(position >= d - 0.000001 && position <= end + 0.000001);
      }
      next[material] += count;
    }
    for (const marking of span.markings) {
      for (const [i, p] of marking.entries()) {
        const surface = track.surfaceAt(p.x, p.z, d);
        const inset = EDGE_LINE_INSETS[Number(i >= marking.length / 2)];
        assert.ok(Math.abs(Math.abs(surface.lateral) + inset - halfRoadWidth(track.at(surface.distance), surface.lateral)) < 0.0002);
        assert.ok(Math.abs(p.y - surface.height - MARK_HEIGHT) < 0.0001);
      }
    }
    d = end;
  }
  assert.ok(Math.abs(d - track.length) < 0.000001);
  for (const g of mesh.groups) assert.equal(next[g.material], g.start + g.count);
});
