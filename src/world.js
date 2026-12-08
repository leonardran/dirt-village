// The region: a heightfield you can dig into, a river with a bridge, a
// village, a forest and a quarry — all one seamless map.
//
// The terrain is a single mesh with flat-shaded vertex colours, which is what
// makes it read as low-poly dirt rather than a texture. Digging writes into the
// height array and repaints only the vertices it touched.

import * as THREE from 'three';
import { buildWorker } from './machines.js';

export const WORLD_SIZE = 300;
export const ROAD_HALF = 7;
export const RIVER_Z = -70;
export const WATER_LEVEL = -1.35;
export const BRIDGE_DECK_HALF = 17;
export const QUARRY_X = -42;
export const QUARRY_Z = 30;
export const VILLAGE_X = 30;
export const VILLAGE_Z = 34;
export const PAD_X = 20;
export const PAD_Z = 54;
export const PAD_HALF = 5.5;

const SEGMENTS = 150;
const STEP = WORLD_SIZE / SEGMENTS;
const HALF = WORLD_SIZE / 2;
const GRID = SEGMENTS + 1;

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (value, min, max) => {
  const t = clamp((value - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
};

/// A small seeded generator, so the same region comes back every run.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/// The land in its natural state: flat highway, river channel, hills at the
/// rim and a village pad. Digging only ever moves these heights afterwards.
function baseHeight(x, z) {
  const away = smoothstep(Math.abs(x), ROAD_HALF + 2, 42);
  let h =
    (Math.sin(x * 0.045) * 1.7 +
      Math.cos(z * 0.05) * 1.4 +
      Math.sin((x + z) * 0.032) * 1.1) *
    away;

  const edge = smoothstep(Math.max(Math.abs(x), Math.abs(z)), 84, 146);
  h += edge * (17 + 10 * Math.sin(x * 0.06) * Math.cos(z * 0.055));

  const village = 1 - smoothstep(Math.hypot(x - VILLAGE_X, z - VILLAGE_Z), 14, 36);
  h = mix(h, 1.2, village * 0.85);

  const quarry = 1 - smoothstep(Math.hypot(x - QUARRY_X, z - QUARRY_Z), 9, 26);
  h -= quarry * 2.4;

  const road = 1 - smoothstep(Math.abs(x), ROAD_HALF - 1, ROAD_HALF + 9);
  h = mix(h, 0, road);

  const river = Math.exp(-((z - RIVER_Z) ** 2) / (2 * 9 * 9));
  h = mix(h, -4.4, river);

  return h;
}

const GRASS = new THREE.Color(0x5d7f36);
const GRASS_DRY = new THREE.Color(0x77893f);
const DIRT = new THREE.Color(0x7a4a28);
const MUD = new THREE.Color(0x4a3623);
const GRAVEL = new THREE.Color(0x76736a);
const ROCK = new THREE.Color(0x8a8172);

/// The deformable ground.
export class Terrain {
  constructor() {
    this.heights = new Float32Array(GRID * GRID);
    this.disturb = new Float32Array(GRID * GRID);
    this.positions = new Float32Array(GRID * GRID * 3);
    this.colors = new Float32Array(GRID * GRID * 3);

    // How wet the turned-over dirt is: rain soaks it, a clear spell dries it.
    // It only shows where `disturb` is above zero, so untouched grass and
    // road are never muddy.
    this.wetness = 0;
    this.wetPainted = 0;

    const indices = new Uint32Array(SEGMENTS * SEGMENTS * 6);
    let cursor = 0;

    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const k = j * GRID + i;
        const x = -HALF + i * STEP;
        const z = -HALF + j * STEP;
        const h = baseHeight(x, z);

        this.heights[k] = h;
        this.positions[k * 3] = x;
        this.positions[k * 3 + 1] = h;
        this.positions[k * 3 + 2] = z;

        if (i < SEGMENTS && j < SEGMENTS) {
          const a = k;
          const b = a + 1;
          const c = a + GRID;
          const d = c + 1;
          indices[cursor++] = a;
          indices[cursor++] = c;
          indices[cursor++] = b;
          indices[cursor++] = b;
          indices[cursor++] = c;
          indices[cursor++] = d;
        }
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.colorsAttr = new THREE.BufferAttribute(this.colors, 3);
    this.geometry.setAttribute('color', this.colorsAttr);
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.computeVertexNormals();

    this.paintRegion(0, SEGMENTS, 0, SEGMENTS);
    this.colorsAttr.needsUpdate = true;

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
      flatShading: true
    });

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = 'terrain';
  }

  /// The ground height at any point, bilinear between the grid's vertices.
  heightAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID + i;
    const h00 = this.heights[k];
    const h10 = this.heights[k + 1];
    const h01 = this.heights[k + GRID];
    const h11 = this.heights[k + GRID + 1];
    return mix(mix(h00, h10, tx), mix(h01, h11, tx), tz);
  }

  /// How much the ground at (x, z) has been turned over, 0 to 1.
  disturbAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID + i;
    const d00 = this.disturb[k];
    const d10 = this.disturb[k + 1];
    const d01 = this.disturb[k + GRID];
    const d11 = this.disturb[k + GRID + 1];
    return clamp(mix(mix(d00, d10, tx), mix(d01, d11, tx), tz), 0, 1);
  }

  /// How muddy the ground at (x, z) is, 0 for dry dirt and 1 for wet mud.
  wetnessAt(x, z) {
    return clamp(this.wetness * this.disturbAt(x, z), 0, 1);
  }

  /// Rain soaks the turned-over dirt and a dry spell dries it out again.
  /// Repaints the whole ground only when the wetness moved enough to see.
  updateWetness(rain, dt) {
    if (rain > 0.08) this.wetness = Math.min(1, this.wetness + rain * 0.38 * dt);
    else this.wetness = Math.max(0, this.wetness - 0.1 * dt);

    // The last sliver of wetness still gets painted off, so the ground ends
    // exactly as dry as it started.
    if (Math.abs(this.wetness - this.wetPainted) < 0.04 && this.wetness !== 0) return;
    if (this.wetness === this.wetPainted) return;
    this.wetPainted = this.wetness;
    this.paintRegion(0, SEGMENTS, 0, SEGMENTS);
    this.colorsAttr.needsUpdate = true;
  }

  /// The surface normal, written into `target` so the caller can reuse it.
  normalAt(x, z, target) {
    const e = 1.4;
    const hL = this.heightAt(x - e, z);
    const hR = this.heightAt(x + e, z);
    const hU = this.heightAt(x, z - e);
    const hD = this.heightAt(x, z + e);
    return target.set(hL - hR, 2 * e, hU - hD).normalize();
  }

  /// Moves the ground at (x, z). Negative `delta` digs, positive piles up.
  /// `dirt` is how strongly the displaced ground shows bare soil afterwards.
  /// Returns the volume moved in cubic metres, negative for a hole.
  deform(x, z, radius, delta, dirt = 1) {
    const volume = this.applyDisc(x, z, radius, delta, dirt);
    this.settle(x - radius, x + radius, z - radius, z + radius);
    this.refreshAround(x, z, radius + 6);
    return volume;
  }

  /// Drops a volume of loose material (m³) at (x, z) as a heap and lets it
  /// settle. Returns the volume actually placed.
  addHeap(x, z, volume) {
    if (volume <= 0.001) return 0;

    const placed = this.applyHeap(x, z, volume);
    this.settle(x - 7, x + 7, z - 7, z + 7);
    this.refreshAround(x, z, 13);
    return placed;
  }

  /// Cuts exactly `volume` m³ out of the ground at (x, z), spread over a
  /// circular bite. A bucket takes the same amount from any grid position,
  /// where a plain disc lowers the ground differently depending on whether
  /// the teeth fell on a cell or between four of them.
  carve(x, z, radius, volume, dirt = 1) {
    if (volume <= 0.0005) return 0;

    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    const area = STEP * STEP;
    let weight = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;
        weight += (1 - distance / radius) ** 2;
      }
    }
    if (weight <= 0) return 0;

    const scale = volume / (weight * area);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        this.heights[k] -= falloff * scale;
        this.disturb[k] = Math.min(1, this.disturb[k] + falloff * scale * 9 + 0.05 * dirt);
      }
    }

    this.settle(x - radius, x + radius, z - radius, z + radius);
    this.refreshAround(x, z, radius + 6);
    return volume;
  }

  /// A blade cutting forward: it bites `cut` metres into the ground under the
  /// blade and pushes a share of that material into a heap just ahead of it.
  /// Wet dirt is shallower to cut and sticks in the blade, so `carry` can be
  /// higher; nothing is made from nothing, only a share of what was taken is
  /// dropped in front. Returns the volume cut away.
  blade(x, z, dirX, dirZ, cut, carry) {
    const removed = -this.applyDisc(x, z, 2.3, -cut, 1);
    if (removed > 0) this.applyHeap(x + dirX * 2.2, z + dirZ * 2.2, removed * carry);
    this.settle(x - 7, x + 7, z - 7, z + 7);
    this.refreshAround(x, z, 13);
    return removed;
  }

  /// Pours ground down or up inside a circular patch with a soft rim. Nothing
  /// settles or repaints here, so several writes in one frame cost one refresh
  /// between them.
  applyDisc(x, z, radius, delta, dirt = 1) {
    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    const area = STEP * STEP;
    let volume = 0;

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        this.heights[k] += delta * falloff;
        this.disturb[k] = Math.min(1, this.disturb[k] + Math.abs(delta) * falloff * 3.2 + 0.04 * dirt);
        volume += delta * falloff * area;
      }
    }

    return volume;
  }

  /// Raises a cone of loose material whose volume is exactly `volume` m³.
  applyHeap(x, z, volume) {
    const radius = clamp(Math.sqrt(volume * 1.3), 1.8, 7);
    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    let weight = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;
        weight += (1 - distance / radius) ** 2;
      }
    }
    if (weight <= 0) return 0;

    const scale = volume / (weight * STEP * STEP);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        this.heights[k] += falloff * scale;
        this.disturb[k] = Math.min(1, this.disturb[k] + 0.35);
      }
    }

    return volume;
  }

  /// Slumps the ground toward its angle of repose: any cell standing steeper
  /// than about 35 degrees above a neighbour passes some of its height down to
  /// it. Loose dirt cannot stand in a wall, so this rounds a pile off instead
  /// of leaving the blade's teeth standing in it.
  settle(x0, x1, z0, z1) {
    const MAX_SLOPE = 0.7;
    const a0 = clamp(Math.floor((x0 + HALF) / STEP) - 2, 0, SEGMENTS);
    const a1 = clamp(Math.ceil((x1 + HALF) / STEP) + 2, 0, SEGMENTS);
    const b0 = clamp(Math.floor((z0 + HALF) / STEP) - 2, 0, SEGMENTS);
    const b1 = clamp(Math.ceil((z1 + HALF) / STEP) + 2, 0, SEGMENTS);

    for (let pass = 0; pass < 2; pass++) {
      for (let j = b0; j <= b1; j++) {
        for (let i = a0; i <= a1; i++) {
          const k = j * GRID + i;
          const height = this.heights[k];

          let lowestIndex = -1;
          let lowestHeight = height;
          let lowestDistance = STEP;

          for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
              if (di === 0 && dj === 0) continue;
              const ni = i + di;
              const nj = j + dj;
              if (ni < 0 || nj < 0 || ni >= GRID || nj >= GRID) continue;

              const nk = nj * GRID + ni;
              const nh = this.heights[nk];
              if (nh < lowestHeight) {
                lowestHeight = nh;
                lowestIndex = nk;
                lowestDistance = Math.hypot(di, dj) * STEP;
              }
            }
          }

          if (lowestIndex < 0) continue;

          const drop = height - lowestHeight;
          const allowed = MAX_SLOPE * lowestDistance;
          if (drop <= allowed) continue;

          const move = Math.min((drop - allowed) * 0.3, 0.3);
          this.heights[k] -= move;
          this.heights[lowestIndex] += move;
          this.disturb[k] = Math.min(1, this.disturb[k] + 0.2);
          this.disturb[lowestIndex] = Math.min(1, this.disturb[lowestIndex] + 0.2);
        }
      }
    }
  }

  /// Writes the moved heights into the mesh and repaints that patch. Only the
  /// cells that changed upload; the rest of the terrain stays as it is.
  refreshAround(x, z, radius) {
    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, SEGMENTS);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, SEGMENTS);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, SEGMENTS);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, SEGMENTS);

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * GRID + i;
        this.positions[k * 3 + 1] = this.heights[k];
      }
    }

    this.paintRegion(i0, i1, j0, j1);
    this.geometry.attributes.position.needsUpdate = true;
    this.colorsAttr.needsUpdate = true;
  }

  /// A machine's tracks passing over the ground: it churns the dirt into ruts
  /// without moving the height. The same stretch driven over again and again
  /// turns muddier every pass, and soaking wet in the rain.
  track(x, z, radius, strength) {
    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        this.disturb[k] = Math.min(1, this.disturb[k] + strength * falloff);
      }
    }

    this.paintRegion(i0, i1, j0, j1);
    this.colorsAttr.needsUpdate = true;
  }

  /// Levels the ground to `height` inside `radius`, easing back into the
  /// untouched slope at the rim. The pad beside the village needs it flat.
  flatten(x, z, radius, height) {
    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const weight = 1 - smoothstep(distance, radius * 0.62, radius);
        const k = j * GRID + i;
        this.heights[k] = mix(this.heights[k], height, weight);
        this.positions[k * 3 + 1] = this.heights[k];
      }
    }

    this.paintRegion(i0, i1, j0, j1);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.colorsAttr.needsUpdate = true;
  }

  paintRegion(i0, i1, j0, j1) {
    const color = new THREE.Color();
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * GRID + i;
        const x = -HALF + i * STEP;
        const z = -HALF + j * STEP;
        const h = this.heights[k];

        const hL = this.heights[j * GRID + Math.max(0, i - 1)];
        const hR = this.heights[j * GRID + Math.min(GRID - 1, i + 1)];
        const hU = this.heights[Math.max(0, j - 1) * GRID + i];
        const hD = this.heights[Math.min(GRID - 1, j + 1) * GRID + i];
        const slope = 1 / Math.sqrt(((hL - hR) / (2 * STEP)) ** 2 + 1 + ((hU - hD) / (2 * STEP)) ** 2);

        color.copy(GRASS).lerp(GRASS_DRY, clamp(h * 0.12, 0, 1));

        if (slope < 0.84) color.lerp(ROCK, clamp((0.84 - slope) * 2.4, 0, 1));
        if (h < -0.7) color.lerp(MUD, clamp((-0.7 - h) * 0.45, 0, 1));
        if (Math.abs(x) < ROAD_HALF && Math.abs(h) < 0.7) color.copy(GRAVEL).lerp(DIRT, 0.12);

        const disturbed = clamp(this.disturb[k], 0, 1);
        if (disturbed > 0.02) color.lerp(DIRT, disturbed * 0.85);

        // Rain makes the turned-over dirt darker and darker with wetness, and
        // it stays muddy until a clear spell dries it out again.
        const wet = this.wetness * disturbed;
        if (wet > 0.02) color.lerp(MUD, wet * 0.95);

        color.offsetHSL(0, 0, ((((i * 31 + j * 17) % 9) - 4) * 0.008));

        this.colors[k * 3] = color.r;
        this.colors[k * 3 + 1] = color.g;
        this.colors[k * 3 + 2] = color.b;
      }
    }
  }
}

const wood = new THREE.MeshStandardMaterial({ color: 0x4c3a28, roughness: 0.95, flatShading: true });
const woodDark = new THREE.MeshStandardMaterial({ color: 0x33261a, roughness: 0.95, flatShading: true });
const concrete = new THREE.MeshStandardMaterial({ color: 0x9b978e, roughness: 0.88, flatShading: true });
const asphaltMat = new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.95, flatShading: true });
const steelMat = new THREE.MeshStandardMaterial({ color: 0x8c9298, roughness: 0.5, metalness: 0.5, flatShading: true });
const pine = new THREE.MeshStandardMaterial({ color: 0x2f5a2d, roughness: 0.9, flatShading: true });
const stone = new THREE.MeshStandardMaterial({ color: 0x7d7668, roughness: 0.95, flatShading: true });
const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.95, flatShading: true });

/// Everything that is not the ground: water, forest, village, bridge, poles.
export class World {
  constructor(root) {
    this.root = root;
    this.terrain = new Terrain();
    root.add(this.terrain.mesh);

    // Circles the machines cannot drive through: houses and pole bases.
    this.colliders = [];
    this.trees = [];
    this.treeMeshes = [];

    this.buildWater();
    this.buildForest();
    this.buildRocks();
    this.buildRoadPosts();
    this.buildVillage();
    this.buildPad();
    this.poles = this.buildPoles();
    this.buildQuarry();
    this.buildBridge();
    this.buildMountains();
  }

  /// The forest is instanced, so a knocked tree is hidden by scaling its four
  /// instance matrices to nothing rather than removing a mesh.
  knockTree(tree) {
    if (!tree.alive) return;
    tree.alive = false;
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const mesh of this.treeMeshes) {
      mesh.setMatrixAt(tree.index, hidden);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  heightAt(x, z) {
    return this.terrain.heightAt(x, z);
  }

  buildWater() {
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_SIZE, 46, 1, 1),
      new THREE.MeshStandardMaterial({
        color: 0x3f83a3,
        roughness: 0.18,
        metalness: 0.35,
        transparent: true,
        opacity: 0.86,
        flatShading: true
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, WATER_LEVEL, RIVER_Z);
    water.name = 'river';
    this.root.add(water);
    this.water = water;
  }

  buildForest() {
    const random = mulberry32(9);
    const matrices = [];
    const dummy = new THREE.Object3D();

    for (let attempt = 0; attempt < 1400 && matrices.length < 160; attempt++) {
      const x = (random() - 0.5) * 278;
      const z = (random() - 0.5) * 278;

      if (Math.abs(x) < ROAD_HALF + 7) continue;
      if (Math.hypot(x - VILLAGE_X, z - VILLAGE_Z) < 30) continue;
      if (Math.hypot(x - QUARRY_X, z - QUARRY_Z) < 24) continue;
      if (Math.abs(z - RIVER_Z) < 17) continue;

      const h = this.terrain.heightAt(x, z);
      if (h < 0.5) continue;

      dummy.position.set(x, h, z);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      dummy.scale.setScalar(0.75 + random() * 0.75);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }

    if (matrices.length === 0) return;

    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 3.0, 5);
    trunkGeo.translate(0, 1.5, 0);
    const layerOneGeo = new THREE.ConeGeometry(1.75, 2.7, 6);
    layerOneGeo.translate(0, 3.7, 0);
    const layerTwoGeo = new THREE.ConeGeometry(1.35, 2.2, 6);
    layerTwoGeo.translate(0, 5.1, 0);
    const layerThreeGeo = new THREE.ConeGeometry(0.95, 1.8, 6);
    layerThreeGeo.translate(0, 6.3, 0);

    const pieces = [
      { geometry: trunkGeo, material: woodDark },
      { geometry: layerOneGeo, material: pine },
      { geometry: layerTwoGeo, material: pine },
      { geometry: layerThreeGeo, material: pine }
    ];

    for (const piece of pieces) {
      const mesh = new THREE.InstancedMesh(piece.geometry, piece.material, matrices.length);
      for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.treeMeshes.push(mesh);
    }

    this.trees = matrices.map((matrix, index) => ({
      index,
      x: matrix.elements[12],
      z: matrix.elements[14],
      alive: true
    }));
  }

  buildRocks() {
    const random = mulberry32(23);
    const geometry = new THREE.IcosahedronGeometry(1, 0);
    const matrices = [];
    const dummy = new THREE.Object3D();

    for (let attempt = 0; attempt < 400 && matrices.length < 90; attempt++) {
      const x = (random() - 0.5) * 260;
      const z = (random() - 0.5) * 260;
      if (Math.abs(x) < ROAD_HALF + 3) continue;

      const h = this.terrain.heightAt(x, z);
      dummy.position.set(x, h + 0.15, z);
      dummy.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
      dummy.scale.set(0.4 + random() * 0.9, 0.35 + random() * 0.6, 0.4 + random() * 0.9);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }

    if (matrices.length === 0) return;

    const mesh = new THREE.InstancedMesh(geometry, stone, matrices.length);
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  buildRoadPosts() {
    const geometry = new THREE.BoxGeometry(0.22, 0.9, 0.22);
    const material = new THREE.MeshStandardMaterial({ color: 0xd9d5c6, roughness: 0.8, flatShading: true });
    const positions = [];
    for (let z = -120; z <= 120; z += 16) {
      positions.push([-ROAD_HALF - 0.8, z], [ROAD_HALF + 0.8, z]);
    }

    const mesh = new THREE.InstancedMesh(geometry, material, positions.length);
    const dummy = new THREE.Object3D();
    positions.forEach(([x, z], i) => {
      if (Math.abs(z - RIVER_Z) < BRIDGE_DECK_HALF) {
        dummy.position.set(0, -50, 0);
      } else {
        dummy.position.set(x, this.terrain.heightAt(x, z) + 0.45, z);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  buildVillage() {
    const layout = [
      { dx: -15, dz: -11, rot: 0.06, w: 5.4, d: 4.6, roof: 0x8a4034 },
      { dx: 1, dz: -14, rot: -0.09, w: 4.8, d: 4.2, roof: 0x6f3a2e },
      { dx: 15, dz: -9, rot: 0.14, w: 5.0, d: 4.4, roof: 0x7b3a2e },
      { dx: -13, dz: 6, rot: -0.05, w: 4.6, d: 4.0, roof: 0x6d5f52 },
      { dx: 4, dz: 8, rot: 0.11, w: 5.6, d: 4.8, roof: 0x8a4034 },
      { dx: 18, dz: 7, rot: -0.12, w: 4.4, d: 3.9, roof: 0x6f3a2e },
      { dx: -2, dz: -28, rot: 0.03, w: 6.0, d: 5.0, roof: 0x7b3a2e }
    ];

    const walls = new THREE.MeshStandardMaterial({ color: 0xcbb894, roughness: 0.9, flatShading: true });
    const wallsPale = new THREE.MeshStandardMaterial({ color: 0xb6a78e, roughness: 0.9, flatShading: true });
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.9, flatShading: true });
    const windowMat = new THREE.MeshStandardMaterial({ color: 0x3a5560, roughness: 0.3, metalness: 0.3, flatShading: true });

    const houses = [];
    for (const spec of layout) {
      const x = VILLAGE_X + spec.dx;
      const z = VILLAGE_Z + spec.dz;
      const ground = this.terrain.heightAt(x, z);

      const group = new THREE.Group();
      group.position.set(x, ground, z);
      group.rotation.y = spec.rot;

      const wallsMesh = new THREE.Mesh(
        new THREE.BoxGeometry(spec.w, 3.0, spec.d),
        walls
      );
      wallsMesh.position.y = 1.5;
      group.add(wallsMesh);

      const door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.8, 0.12), doorMat);
      door.position.set(0, 0.9, spec.d / 2 + 0.01);
      group.add(door);

      const windowGeo = new THREE.BoxGeometry(0.85, 0.8, 0.1);
      for (const dx of [-spec.w * 0.3, spec.w * 0.3]) {
        const pane = new THREE.Mesh(windowGeo, windowMat);
        pane.position.set(dx, 1.85, spec.d / 2 + 0.02);
        group.add(pane);
      }

      const roofGeo = new THREE.ConeGeometry(spec.w * 0.78, 1.7, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(
        roofGeo,
        new THREE.MeshStandardMaterial({ color: spec.roof, roughness: 0.85, flatShading: true })
      );
      roof.position.y = 3.85;
      group.add(roof);

      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.4, 0.5), wallsPale);
      chimney.position.set(spec.w * 0.28, 4.2, -spec.d * 0.2);
      group.add(chimney);

      this.colliders.push({ x, z, radius: Math.max(spec.w, spec.d) * 0.55 });
      this.root.add(group);
      houses.push(group);
    }

    return houses;
  }

  /// The tipping pad on the flat beside the village: a painted square between
  /// striped posts, a marker lamp, and the heap that grows load by load.
  buildPad() {
    const ground = this.terrain.heightAt(PAD_X, PAD_Z);
    this.terrain.flatten(PAD_X, PAD_Z, PAD_HALF + 3, ground);

    const group = new THREE.Group();
    group.position.set(PAD_X, ground, PAD_Z);
    this.root.add(group);

    const padMat = new THREE.MeshStandardMaterial({ color: 0x615d53, roughness: 0.95, flatShading: true });
    const square = new THREE.Mesh(new THREE.BoxGeometry(PAD_HALF * 2, 0.06, PAD_HALF * 2), padMat);
    square.position.y = 0.03;
    group.add(square);

    const paintMat = new THREE.MeshStandardMaterial({ color: 0xd9d2bd, roughness: 0.9, flatShading: true });
    const longEdge = new THREE.BoxGeometry(PAD_HALF * 2, 0.05, 0.3);
    const shortEdge = new THREE.BoxGeometry(0.3, 0.05, PAD_HALF * 2);
    for (const side of [-1, 1]) {
      const edge = new THREE.Mesh(longEdge, paintMat);
      edge.position.set(0, 0.08, side * (PAD_HALF - 0.18));
      group.add(edge);

      const cross = new THREE.Mesh(shortEdge, paintMat);
      cross.position.set(side * (PAD_HALF - 0.18), 0.08, 0);
      group.add(cross);
    }

    const postMat = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.85, flatShading: true });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xf0c04a, roughness: 0.7, flatShading: true });
    const postGeo = new THREE.CylinderGeometry(0.13, 0.13, 2.6, 7);
    const bandGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.34, 7);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = sx * (PAD_HALF - 0.5);
        const z = sz * (PAD_HALF - 0.5);

        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(x, 1.3, z);
        group.add(post);

        for (let i = 0; i < 3; i++) {
          const band = new THREE.Mesh(bandGeo, bandMat);
          band.position.set(x, 0.5 + i * 0.78, z);
          group.add(band);
        }
      }
    }

    // The marker sits on the corner post nearest the road and comes alight
    // whenever a load arrives.
    const markerMat = new THREE.MeshStandardMaterial({
      color: 0xfff1c2,
      emissive: 0xffc451,
      emissiveIntensity: 0.32,
      roughness: 0.35,
      flatShading: true
    });
    const marker = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), markerMat);
    marker.position.set(-(PAD_HALF - 0.5), 2.9, -(PAD_HALF - 0.5));
    group.add(marker);

    // The heap against the far corner: one visible step per load.
    const heap = new THREE.Group();
    heap.position.set(PAD_HALF - 2.4, 0.04, PAD_HALF - 2.4);
    const heapCone = new THREE.Mesh(new THREE.ConeGeometry(1.7, 1.3, 7), gravelMat);
    heapCone.position.y = 0.65;
    heap.add(heapCone);
    heap.visible = false;
    group.add(heap);

    this.pad = {
      x: PAD_X,
      z: PAD_Z,
      group,
      square,
      marker,
      heap,
      heapLevel: 0,
      maxLevel: 8,
      flash: 0
    };
  }

  /// A load tipped on the pad counts: the heap grows a step and the marker
  /// lights up.
  deliverLoad() {
    const pad = this.pad;
    if (!pad) return;

    pad.heapLevel = Math.min(pad.maxLevel, pad.heapLevel + 1);
    pad.heap.visible = true;
    pad.heap.scale.setScalar(0.36 + pad.heapLevel * 0.13);
    pad.flash = 1;
  }

  /// The marker settles back once the delivery has been announced.
  update(dt) {
    const pad = this.pad;
    if (!pad || pad.flash <= 0) return;

    pad.flash = Math.max(0, pad.flash - dt / 1.1);
    pad.marker.material.emissiveIntensity = 0.32 + pad.flash * 3.2;
    pad.marker.scale.setScalar(1 + pad.flash * 0.42);
  }

  buildPoles() {
    const spots = [
      { x: 12.5, z: 58 },
      { x: 12.5, z: 2 },
      { x: 12.5, z: -46 }
    ];

    const lampGlow = new THREE.MeshStandardMaterial({
      color: 0xfff1c2,
      roughness: 0.35,
      emissive: 0xffcc55,
      emissiveIntensity: 1.5,
      flatShading: true
    });

    const poles = [];
    for (const spot of spots) {
      const ground = this.terrain.heightAt(spot.x, spot.z);
      const group = new THREE.Group();
      group.position.set(spot.x, ground, spot.z);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 7.4, 7), wood);
      mast.position.y = 3.7;
      group.add(mast);

      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 0.16), woodDark);
      crossbar.position.y = 6.6;
      group.add(crossbar);

      const insulatorGeo = new THREE.CylinderGeometry(0.07, 0.09, 0.3, 6);
      for (const dx of [-1.4, 0, 1.4]) {
        const insulator = new THREE.Mesh(insulatorGeo, steelMat);
        insulator.position.set(dx, 6.82, 0);
        group.add(insulator);
      }

      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), lampGlow.clone());
      lamp.position.y = 7.55;
      group.add(lamp);

      this.colliders.push({ x: spot.x, z: spot.z, radius: 0.8 });
      this.root.add(group);
      poles.push({ group, lamp, x: spot.x, z: spot.z, ground });
    }
    return poles;
  }

  buildQuarry() {
    const group = new THREE.Group();
    const base = this.terrain.heightAt(QUARRY_X, QUARRY_Z);
    group.position.set(QUARRY_X, base, QUARRY_Z);

    const piles = [
      { x: -4, z: -2, radius: 3.4, height: 2.2 },
      { x: 3, z: 3, radius: 2.8, height: 1.8 },
      { x: 4.5, z: -4, radius: 2.2, height: 1.4 }
    ];
    for (const pile of piles) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(pile.radius, pile.height, 7), gravelMat);
      cone.position.set(pile.x, pile.height / 2 - 0.3, pile.z);
      group.add(cone);
    }

    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2, 0.16), concrete);
    sign.position.set(0, 1.9, 7);
    group.add(sign);
    const postLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.0, 5), steelMat);
    postLeft.position.set(-0.9, 1.0, 7);
    group.add(postLeft);
    const postRight = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.0, 5), steelMat);
    postRight.position.set(0.9, 1.0, 7);
    group.add(postRight);

    this.root.add(group);
    this.quarry = group;
  }

  buildBridge() {
    const group = new THREE.Group();

    // One continuous span: the highway simply crosses the river here. The deck
    // sits just above the bank at each end, so the road runs straight onto it.
    const deck = new THREE.Mesh(new THREE.BoxGeometry(15, 0.55, 34), concrete);
    deck.position.set(0, -0.715, RIVER_Z);
    group.add(deck);

    const asphalt = new THREE.Mesh(new THREE.BoxGeometry(14, 0.06, 34), asphaltMat);
    asphalt.position.set(0, -0.465, RIVER_Z);
    group.add(asphalt);

    for (const offset of [-10, 0, 10]) {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.5, 3.2, 8), concrete);
      pier.position.set(0, -2.6, RIVER_Z + offset);
      group.add(pier);
    }

    // Yellow steel railings run the whole length on both sides.
    const railGeo = new THREE.BoxGeometry(0.16, 0.9, 34);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, steelMat);
      rail.position.set(side * 7.1, 0.01, RIVER_Z);
      group.add(rail);
    }

    this.root.add(group);
    this.bridge = group;
  }

  buildMountains() {
    const random = mulberry32(41);
    const material = new THREE.MeshStandardMaterial({ color: 0x5d6b68, roughness: 1, flatShading: true });

    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2 + random() * 0.2;
      const radius = 220 + random() * 70;
      const height = 70 + random() * 80;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(70 + random() * 50, height, 5), material);
      cone.position.set(Math.cos(angle) * radius, height / 2 - 30, Math.sin(angle) * radius);
      cone.rotation.y = random() * Math.PI;
      this.root.add(cone);
    }
  }
}

/// A stranded villager, built from primitives so they can be picked up by the
/// rescue contract and removed when they are safe.
export function buildStrandedPerson() {
  return buildWorker(0xc0492f);
}
