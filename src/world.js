// The island: a heightfield you can dig into, ringed by the sea, with a wide
// river winding from one shore to the other — forests, open sand, a boulder
// field and the two working areas all on one seamless map.
//
// The terrain is a single mesh with flat-shaded vertex colours, which is what
// makes it read as low-poly dirt rather than a texture. Digging writes into the
// height array and repaints only the vertices it touched.

import * as THREE from 'three';
import { bakeStatics, buildWorker } from './machines.js';

export const WORLD_SIZE = 300;
export const WATER_LEVEL = -1.0;

// The loose materials the depot keeps in its bins: what the dump truck can
// pick up there and tip anywhere on the site. Each keeps its own colour where
// it is laid, so a heap of sand or stone reads as what it is.
export const LOOSE_MATERIALS = [
  { id: 'dirt', name: 'dirt', colour: 0x7a4a28 },
  { id: 'sand', name: 'sand', colour: 0xd8c49a },
  { id: 'gravel', name: 'gravel', colour: 0x8f8a7c },
  { id: 'stone', name: 'stone', colour: 0x7d7668 }
];

// The same colours as objects the ground can blend against, built once: the
// palette runs a patch of ground at a time and must not make garbage.
const LOOSE_COLOURS = LOOSE_MATERIALS.map((material) => new THREE.Color(material.colour));

/// The material a truck carries, by its id.
export function looseMaterial(id) {
  for (const material of LOOSE_MATERIALS) {
    if (material.id === id) return material;
  }
  return LOOSE_MATERIALS[0];
}

/// Where a material sits in the ground's own layer: 1 or more, 0 for no
/// material at all.
export function looseIndex(id) {
  for (let i = 0; i < LOOSE_MATERIALS.length; i++) {
    if (LOOSE_MATERIALS[i].id === id) return i + 1;
  }
  return 0;
}

// The vehicle spawn: a broad sandy clearing on the south-west shore.
export const SPAWN_X = -58;
export const SPAWN_Z = 92;
export const SPAWN_HALF_X = 15;
export const SPAWN_HALF_Z = 12;

// The material depot: an open storage yard on the east side, with a bin for
// each kind of material and the gravel pit the truck loads from.
export const DEPOT_X = 92;
export const DEPOT_Z = 58;
export const QUARRY_X = 84;
export const QUARRY_Z = 62;

// The haul pad, painted on the flat beside the depot.
export const PAD_X = 72;
export const PAD_Z = 50;
export const PAD_HALF = 5.5;

// The little town: cottages on low ground beside the river, low enough that a
// flood up the banks runs into its streets.
export const TOWN_X = -32;
export const TOWN_Z = 40;
export const TOWN_RADIUS = 13;
export const TOWN_GROUND = WATER_LEVEL + 0.45;

// The workshop bay: a shed on the dry side of the depot yard, where the loads
// banked on the pad are spent on the fleet.
export const WORKSHOP_X = 100;
export const WORKSHOP_Z = 60;

// The main building area: a very large open sandy flat north of the river.
export const BUILD_X = -6;
export const BUILD_Z = -78;
export const BUILD_RADIUS = 40;

const SEGMENTS = 400;
const STEP = WORLD_SIZE / SEGMENTS;
const HALF = WORLD_SIZE / 2;
const GRID = SEGMENTS + 1;

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (value, min, max) => {
  const t = clamp((value - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
};

/// A small seeded generator, so the same island comes back every run.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/// The line the river runs along: a wide, winding course from the west shore
/// to the east shore, crossing the whole island.
export function riverZAt(x) {
  return 8 + 46 * Math.sin(x * 0.019 + 0.4) + 22 * Math.sin(x * 0.041 + 2.1);
}

/// How wide the river runs at x: a wide channel that narrows and widens again
/// as it bends, the way a real one does.
export function riverHalfAt(x) {
  return 8.2 + 2.6 * Math.sin(x * 0.05 + 1.0);
}

/// Shallow sections: the floor comes up so a machine can wade across without
/// losing the bottom.
export function riverFordAt(x) {
  return Math.sin(x * 0.032 + 0.6) > 0.94 || Math.sin(x * 0.09 + 2.4) > 0.93;
}

// The dense forests: clustered stands, with open sand between them.
export const FORESTS = [
  { x: -108, z: -84, r: 30 },
  { x: 96, z: -98, r: 26 },
  { x: 34, z: -112, r: 24 },
  { x: -122, z: 6, r: 28 },
  { x: 62, z: -36, r: 22 },
  { x: -92, z: 54, r: 24 },
  { x: 18, z: 104, r: 20 }
];

// The rocky area: a natural boulder field with large and small stones.
export const ROCK_FIELD = { x: 118, z: -14, r: 30 };

// The working flats: open sand where the machines work, kept clear of trees
// and painted as beach-coloured ground.
const FLATS = [
  { x: SPAWN_X, z: SPAWN_Z, r: 26 },
  { x: DEPOT_X, z: DEPOT_Z, r: 24 },
  { x: BUILD_X, z: BUILD_Z, r: 40 }
];

/// How thick the forest is at a point: 1 in the middle of a stand, 0 in the
/// open. Used for the tree cover and the darker forest floor under it.
export function forestDensity(x, z) {
  let density = 0;
  for (const stand of FORESTS) {
    const distance = Math.hypot(x - stand.x, z - stand.z) / stand.r;
    if (distance < 1) density = Math.max(density, 1 - distance);
  }
  return clamp(density, 0, 1);
}

/// How far inside the island a point lies: 0 at the shore, 1 well inland.
function islandness(x, z) {
  const d = Math.hypot(x / 150, z / 134) * (1 + 0.1 * Math.sin(x * 0.045 + 1.3) * Math.cos(z * 0.04 + 0.7));
  return 1 - smoothstep(d, 0.84, 1.0);
}

/// The land in its natural state: an island with hills, a river channel
/// winding right through it, and flat clearings at the two working areas and
/// the building flat. Digging only ever moves these heights afterwards.
function baseHeight(x, z) {
  const land = islandness(x, z);

  let h =
    0.9 +
    Math.sin(x * 0.05) * 0.9 +
    Math.cos(z * 0.055) * 0.8 +
    Math.sin((x + z) * 0.035) * 0.7;

  // Two inland hills, and a swell toward the north of the island.
  h += 6.5 * Math.exp(-(((x + 70) ** 2) / (2 * 26 ** 2) + ((z + 62) ** 2) / (2 * 22 ** 2)));
  h += 4.5 * Math.exp(-(((x - 96) ** 2) / (2 * 20 ** 2) + ((z + 40) ** 2) / (2 * 16 ** 2)));
  h += 2.2 * Math.exp(-(((x - 20) ** 2) / (2 * 34 ** 2) + ((z - 120) ** 2) / (2 * 18 ** 2)));

  // The working areas: broad flat sand, at a height the sea cannot reach.
  const spawn = 1 - smoothstep(Math.hypot(x - SPAWN_X, z - SPAWN_Z), 16, 36);
  h = mix(h, 0.9, spawn * 0.92);

  const depot = 1 - smoothstep(Math.hypot(x - DEPOT_X, z - DEPOT_Z), 16, 34);
  h = mix(h, 0.9, depot * 0.92);

  const build = 1 - smoothstep(Math.hypot(x - BUILD_X, z - BUILD_Z), BUILD_RADIUS * 0.6, BUILD_RADIUS);
  h = mix(h, 0.8, build * 0.9);

  // The river: a wide channel cut through whatever it crosses, with shallow
  // fords where the floor comes up along the bends.
  const riverCenter = riverZAt(x);
  const riverHalf = riverHalfAt(x);
  const floor = riverFordAt(x) ? -2.0 : -4.2;
  const river = Math.exp(-((z - riverCenter) ** 2) / (2 * riverHalf * riverHalf));
  h = mix(h, floor, river * 0.94);

  // A few small islands stand in the current, each with a sandy crown.
  h += isletLift(x, z);

  // Beyond the shore the ground falls away to the sea bed.
  h = mix(-6.5, h, land);

  return h;
}

// Small islands in the river: mounds of sand and rock that come up out of the
// water mid-channel.
const RIVER_ISLETS = [
  { x: -30, z: riverZAt(-30) + 2, r: 8, h: 5.4 },
  { x: 26, z: riverZAt(26) - 3, r: 6.5, h: 5.1 },
  { x: 76, z: riverZAt(76) + 2, r: 5.5, h: 4.8 }
];

function isletLift(x, z) {
  let lift = 0;
  for (const islet of RIVER_ISLETS) {
    const d = Math.hypot(x - islet.x, z - islet.z);
    if (d < islet.r) lift += (1 - d / islet.r) ** 2 * islet.h;
  }
  return lift;
}

const GRASS = new THREE.Color(0x5d7f36);
const GRASS_DRY = new THREE.Color(0x77893f);
const FOREST_FLOOR = new THREE.Color(0x3f5c2c);
const SAND = new THREE.Color(0xd8c49a);
const SAND_WET = new THREE.Color(0xb8a37c);
const DIRT = new THREE.Color(0x7a4a28);
const MUD = new THREE.Color(0x4a3623);
const GRAVEL = new THREE.Color(0x76736a);
const ROCK = new THREE.Color(0x8a8172);
const PAVEMENT = new THREE.Color(0x45484e);
const PAVEMENT_HOT = new THREE.Color(0x1e1f23);
const PAVEMENT_EDGE = new THREE.Color(0x111214);
const SNOW = new THREE.Color(0xe9eef4);

// The asphalt course, in metres: the screed lays it loose and thick, and the
// roller presses it down to its finished depth. The difference is what reads
// as compaction under the drum.
const MAT_LOOSE = 0.2;
const MAT_PACKED = 0.11;

// Scratch colour for the ground's palette: painting a patch of terrain runs a
// loop over many vertices and must not make garbage on the way.
const paintColor = new THREE.Color();

/// Grain for the ground: a speckled sheet that multiplies the terrain's vertex
/// colours, so the sand and grass keep their shade and slope colouring and gain
/// surface detail that a plain flat-shaded mesh does not show. It is drawn once
/// on a canvas, so there is no file to ship and nothing to download.
export function groundTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);

  const random = mulberry32(77);
  for (let i = 0; i < 4200; i++) {
    const value = 140 + Math.floor(random() * 115);
    ctx.fillStyle =
      `rgba(${value},${value - 9},${value - 20},${0.22 + random() * 0.5})`;
    ctx.beginPath();
    ctx.arc(random() * size, random() * size, 0.4 + random() * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sparse dark grit: the sharp end of the grain, the size of a pebble.
  for (let i = 0; i < 1500; i++) {
    ctx.fillStyle = `rgba(58,42,26,${0.18 + random() * 0.35})`;
    ctx.fillRect(random() * size, random() * size, 1, 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(72, 72);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/// Soft streaks for the water: a slow drift reads as current over the sea and
/// down the river, on a surface that is otherwise a flat sheet.
export function waterTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);

  const random = mulberry32(31);
  for (let i = 0; i < 240; i++) {
    const y = random() * size;
    const length = 20 + random() * 120;
    const x = random() * size - length * 0.5;
    const height = 1 + random() * 3.5;
    const alpha = 0.05 + random() * 0.1;
    ctx.fillStyle = random() < 0.5
      ? `rgba(255,255,255,${alpha})`
      : `rgba(118,152,162,${alpha})`;
    ctx.beginPath();
    ctx.ellipse(x + length * 0.5, y, length * 0.5, height, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(120, 120);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/// The workshop's sign: the word painted once on a canvas, so the bay reads
/// from the depot yard as well as from the screen.
export function workshopSignTexture() {
  const width = 256;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b1f24';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(240,192,74,0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, width - 8, height - 8);
  ctx.fillStyle = '#f0c04a';
  ctx.font = 'bold 30px -apple-system, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WORKSHOP', width / 2, height / 2 + 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/// The deformable ground.
export class Terrain {
  constructor() {
    this.heights = new Float32Array(GRID * GRID);
    this.disturb = new Float32Array(GRID * GRID);
    // How packed the ground is: a roller drum leaves it firm, and ground that is
    // dug or tipped over is loose again. Firm ground takes no ruts.
    this.firm = new Float32Array(GRID * GRID);
    // Where the asphalt truck has laid a mat: 0 bare ground, 1 paved. The mat
    // is a real course on the ground, not a colour on it, so it has a
    // thickness the roller presses down and a bucket can break through.
    this.paved = new Float32Array(GRID * GRID);
    // How thick the asphalt lies on the ground, in metres, and how hard the
    // drum has packed it: 0 loose off the screed, 1 rolled to its finish.
    this.mat = new Float32Array(GRID * GRID);
    this.matPacked = new Float32Array(GRID * GRID);
    // What was tipped on the ground, cell by cell: which loose material lies
    // there and how thickly, so a load of sand or stone keeps its colour
    // until the ground is dug over again.
    this.loose = new Uint8Array(GRID * GRID);
    this.looseStrength = new Float32Array(GRID * GRID);
    this.positions = new Float32Array(GRID * GRID * 3);
    this.colors = new Float32Array(GRID * GRID * 3);
    // The ground's own palette, with no weather on it: it is rebuilt only
    // where the ground itself changes, and the rain and snow are laid over it
    // by a cheap pass. A turn of the weather then never has to repaint the
    // whole valley, which is what made the game stutter once it rained.
    this.base = new Float32Array(GRID * GRID * 3);

    // How wet the turned-over dirt is: rain soaks it, a clear spell dries it.
    // It only shows where `disturb` is above zero, so untouched sand and beach
    // are never muddy.
    this.wetness = 0;
    this.wetPainted = 0;

    // Snow cover, 0 bare ground and 1 a settled white valley. It paints the
    // whole terrain, unlike wetness, and thins where machines have churned it.
    this.snow = 0;
    this.snowPainted = 0;

    // Bumped whenever the heights move. Anything that follows the ground
    // cheaply watches this instead of reading the heightfield every frame.
    this.revision = 0;

    // The patch of ground the machines have turned over, and a burst of
    // patches being painted together: the wet only shows on turned ground, and
    // a long loop of marks costs one pass of the ground rather than one each.
    this.wetBox = { i0: 0, i1: -1, j0: 0, j1: -1 };
    this.paintBatch = null;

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

    // UVs run with the grid, so the grain texture tiles evenly over the island
    // no matter how the ground is dug or piled.
    const uvs = new Float32Array(GRID * GRID * 2);
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const k = j * GRID + i;
        uvs[k * 2] = i / SEGMENTS;
        uvs[k * 2 + 1] = j / SEGMENTS;
      }
    }
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.computeVertexNormals();
    this.normalsAttr = this.geometry.attributes.normal;

    this.paintRegion(0, SEGMENTS, 0, SEGMENTS);
    this.colorsAttr.needsUpdate = true;

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: groundTexture(),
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

  /// How packed the ground at (x, z) is: 0 loose, 1 rolled firm.
  firmnessAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID + i;
    const f00 = this.firm[k];
    const f10 = this.firm[k + 1];
    const f01 = this.firm[k + GRID];
    const f11 = this.firm[k + GRID + 1];
    return clamp(mix(mix(f00, f10, tx), mix(f01, f11, tx), tz), 0, 1);
  }

  /// How much asphalt covers the ground at (x, z), 0 bare to 1 paved.
  pavedAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID + i;
    const a00 = this.paved[k];
    const a10 = this.paved[k + 1];
    const a01 = this.paved[k + GRID];
    const a11 = this.paved[k + GRID + 1];
    return clamp(mix(mix(a00, a10, tx), mix(a01, a11, tx), tz), 0, 1);
  }

  /// How thick the asphalt course at (x, z) is, in metres.
  matAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID + i;
    const m00 = this.mat[k];
    const m10 = this.mat[k + 1];
    const m01 = this.mat[k + GRID];
    const m11 = this.mat[k + GRID + 1];
    return Math.max(0, mix(mix(m00, m10, tx), mix(m01, m11, tx), tz));
  }

  /// The loose material lying on the ground at (x, z) — what was tipped there
  /// — or null where the ground is still its own soil. The strongest of the
  /// four corners around the point names it, so a heap reads as one material
  /// rather than as a blend of two.
  looseAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const k = j * GRID + i;

    let strongest = 0;
    let index = 0;
    for (const corner of [k, k + 1, k + GRID, k + GRID + 1]) {
      if (this.looseStrength[corner] <= strongest) continue;
      strongest = this.looseStrength[corner];
      index = this.loose[corner];
    }

    if (strongest < 0.05 || !index) return null;
    return LOOSE_MATERIALS[index - 1].id;
  }

  /// How hard the roller has packed the asphalt at (x, z): 0 loose, 1 finished.
  packedAt(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, SEGMENTS);
    const fz = clamp((z + HALF) / STEP, 0, SEGMENTS);
    const i = Math.min(Math.floor(fx), SEGMENTS - 1);
    const j = Math.min(Math.floor(fz), SEGMENTS - 1);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID + i;
    const p00 = this.matPacked[k];
    const p10 = this.matPacked[k + 1];
    const p01 = this.matPacked[k + GRID];
    const p11 = this.matPacked[k + GRID + 1];
    return clamp(mix(mix(p00, p10, tx), mix(p01, p11, tx), tz), 0, 1);
  }

  /// Rain soaks the turned-over dirt and a dry spell dries it out again; a
  /// heatwave bakes it dry many times faster. The wet only shows on ground a
  /// machine has turned over, so only that patch is repainted — and even there
  /// it is laid over the palette the ground already has, never rebuilt from
  /// the height field. This runs a few times a second all through a storm.
  updateWetness(rain, dt, heat = 0) {
    if (rain > 0.08) this.wetness = Math.min(1, this.wetness + rain * 0.38 * dt);
    else this.wetness = Math.max(0, this.wetness - (0.1 + heat * 0.55) * dt);

    // The last sliver of wetness still gets painted off, so the ground ends
    // exactly as dry as it started.
    if (Math.abs(this.wetness - this.wetPainted) < 0.04 && this.wetness !== 0) return;
    if (this.wetness === this.wetPainted) return;
    this.wetPainted = this.wetness;

    // Nothing turned over means nothing to soak: a storm over untouched sand
    // and beach repaints no ground at all.
    if (!this.disturbedBounds(this.wetBox)) return;
    this.applyWeather(this.wetBox.i0, this.wetBox.i1, this.wetBox.j0, this.wetBox.j1);
    this.markColors(this.wetBox.i0, this.wetBox.i1, this.wetBox.j0, this.wetBox.j1);
  }

  /// Snow settles while it falls and melts away after, leaving the valley
  /// white. The machines' tracks show through because the cover is painted
  /// thinner where the ground has been disturbed.
  updateSnow(fall, heat, dt) {
    if (fall > 0.05) this.snow = Math.min(1, this.snow + fall * 0.11 * dt);
    else this.snow = Math.max(0, this.snow - (0.03 + heat * 0.18) * dt);

    if (Math.abs(this.snow - this.snowPainted) < 0.05 && this.snow !== 0) return;
    if (this.snow === this.snowPainted) return;
    this.snowPainted = this.snow;
    // Snow covers the whole valley, so this is the one pass that paints all of
    // it — and even this only lays white over the palette already there.
    this.applyWeather(0, SEGMENTS, 0, SEGMENTS);
    this.markColors(0, SEGMENTS, 0, SEGMENTS);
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

        // A bucket breaks through the asphalt first: the course is lifted off
        // the ground before the dirt under it is cut, so a hole in the mat has
        // a thick black edge and the dirt below is what gets dug.
        if (this.mat[k] > 0.0004) {
          this.heights[k] -= this.mat[k];
          this.mat[k] = 0;
          this.matPacked[k] = 0;
        }

        this.heights[k] -= falloff * scale;
        this.disturb[k] = Math.min(1, this.disturb[k] + falloff * scale * 9 + 0.05 * dirt);
        this.firm[k] = 0;
        this.paved[k] = 0;
      }
    }

    this.settle(x - radius, x + radius, z - radius, z + radius);
    this.refreshAround(x, z, radius + 6);
    return volume;
  }

  /// The excavator's teeth cutting a trench: the ground under a capsule swept
  /// from (x0, z0) to (x1, z1) is taken down to `floor`, with the rim rounded
  /// toward the untouched ground. Never removes more than `maxVolume` m³, so a
  /// stroke takes exactly what the bucket can hold and no more. Returns the
  /// volume actually cut.
  cutTo(x0, z0, x1, z1, radius, floor, maxVolume, dirt = 1) {
    if (maxVolume <= 0.001) return 0;

    const minX = Math.min(x0, x1) - radius;
    const maxX = Math.max(x0, x1) + radius;
    const minZ = Math.min(z0, z1) - radius;
    const maxZ = Math.max(z0, z1) + radius;

    const i0 = clamp(Math.floor((minX + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((maxX + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((minZ + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((maxZ + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    const dx = x1 - x0;
    const dz = z1 - z0;
    const lengthSq = dx * dx + dz * dz;
    const area = STEP * STEP;
    let total = 0;

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = -HALF + i * STEP;
        const pz = -HALF + j * STEP;
        const distance = this.distanceToSegment(px, pz, x0, z0, dx, dz, lengthSq);
        if (distance > radius) continue;

        const k = j * GRID + i;
        const target = floor + (distance / radius) ** 2 * 0.24;
        if (this.heights[k] <= target) continue;
        total += (this.heights[k] - target) * area;
      }
    }

    if (total <= 0.0001) return 0;

    // A budget smaller than the cut lowers it evenly instead of biting a hole
    // in the middle of the stroke.
    const scale = Math.min(1, maxVolume / total);

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = -HALF + i * STEP;
        const pz = -HALF + j * STEP;
        const distance = this.distanceToSegment(px, pz, x0, z0, dx, dz, lengthSq);
        if (distance > radius) continue;

        const k = j * GRID + i;

        // The teeth break the mat before they bite the dirt under it.
        if (this.mat[k] > 0.0004) {
          this.heights[k] -= this.mat[k];
          this.mat[k] = 0;
          this.matPacked[k] = 0;
        }

        const target = floor + (distance / radius) ** 2 * 0.24;
        if (this.heights[k] <= target) continue;

        const delta = (this.heights[k] - target) * scale;
        this.heights[k] -= delta;
        this.disturb[k] = Math.min(1, this.disturb[k] + delta * 2.4 + 0.05 * dirt);
        this.firm[k] = 0;
        this.paved[k] = 0;
        // A bucket takes the material lying there with the load itself: a
        // tipped heap's colour goes as its dirt does.
        if (this.looseStrength[k] > 0) {
          this.looseStrength[k] = Math.max(0, this.looseStrength[k] - delta * 7);
        }
      }
    }

    this.settle(minX, maxX, minZ, maxZ);
    this.refreshAround((x0 + x1) / 2, (z0 + z1) / 2, radius + 6);
    return Math.min(total, maxVolume);
  }

  /// How far (px, pz) lies from the segment (x0, z0) + t(dx, dz), 0 <= t <= 1.
  distanceToSegment(px, pz, x0, z0, dx, dz, lengthSq) {
    let t = 0;
    if (lengthSq > 0.000001) {
      t = clamp(((px - x0) * dx + (pz - z0) * dz) / lengthSq, 0, 1);
    }
    return Math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t));
  }

  /// A blade biting into the ground: it takes a swath the width of its plate
  /// and returns the volume of dirt it lifted. A share of what it takes
  /// (`pile`) is laid just in front of the plate, as the base the blade's own
  /// carried heap sits on, and a share (`berm`) is spilled over the plate's
  /// ends into two berms beside the cut with a low trail under the machine,
  /// which is what a full blade can no longer hold. Nothing is made from
  /// nothing: only a share of what was cut is laid down again.
  blade(x, z, dirX, dirZ, cut, pile = 0, berm = 0) {
    const removed = -this.applyDisc(x, z, 1.9, -cut, 1);

    if (removed > 0.0001) {
      if (pile > 0) {
        this.applyRidge(x + dirX * 0.85, z + dirZ * 0.85, dirX, dirZ, removed * pile, 2.0, 0.95);
      }

      if (berm > 0) {
        // Over the plate's ends: two low berms beside the cut, which a
        // grader can level back into the road again.
        const each = removed * berm * 0.36;
        for (const side of [-1, 1]) {
          this.applyRidge(
            x + dirX * 1.7 + dirZ * 2.3 * side,
            z + dirZ * 1.7 - dirX * 2.3 * side,
            dirX,
            dirZ,
            each,
            0.9,
            1.3
          );
        }

        // And a little over the top: it rolls down the back of the blade and
        // is run over, so a full blade leaves a low trail under the machine.
        this.applyRidge(x - dirX * 1.4, z - dirZ * 1.4, dirX, dirZ, removed * berm * 0.28, 1.5, 1.4);
      }
    }

    this.settle(x - 8, x + 8, z - 8, z + 8);
    this.refreshAround(x, z, 14);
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

        // Anything dug or tipped here breaks the mat up: the course comes off
        // the ground before the change, so no mat is left hanging over a cut.
        if (this.mat[k] > 0.0004) {
          this.heights[k] -= this.mat[k];
          this.mat[k] = 0;
          this.matPacked[k] = 0;
        }

        this.heights[k] += delta * falloff;
        this.disturb[k] = Math.min(1, this.disturb[k] + Math.abs(delta) * falloff * 3.2 + 0.04 * dirt);
        this.firm[k] = 0;
        // Digging a tipped heap out takes its material away with it, so the
        // colour of a load goes as the load itself does.
        if (delta < 0 && this.looseStrength[k] > 0) {
          this.looseStrength[k] = Math.max(0, this.looseStrength[k] + delta * falloff * 7);
        }
        // Digging or tipping breaks the asphalt mat up: it has to be laid again.
        this.paved[k] = 0;
        volume += delta * falloff * area;
      }
    }

    return volume;
  }

  /// Raises a cone of loose material whose volume is exactly `volume` m³.
  applyHeap(x, z, volume) {
    const radius = clamp(Math.sqrt(volume * 0.55), 1.8, 7);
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

        // A heap dropped on the mat buries it: the course comes off first, so
        // the dirt piles onto the ground rather than onto the asphalt.
        if (this.mat[k] > 0.0004) {
          this.heights[k] -= this.mat[k];
          this.mat[k] = 0;
          this.matPacked[k] = 0;
        }

        this.heights[k] += falloff * scale;
        this.disturb[k] = Math.min(1, this.disturb[k] + 0.35);
        this.firm[k] = 0;
        this.paved[k] = 0;
      }
    }

    return volume;
  }

  /// Lays a ridge of loose material with its long side lying across the
  /// direction (dirX, dirZ): `across` is its radius at right angles to the
  /// direction and `along` its radius along it, so a blade builds the wave that
  /// rides its face rather than a round heap. `volume` is laid out exactly,
  /// and a negative volume scoops that much back out.
  applyRidge(x, z, dirX, dirZ, volume, across, along) {
    if (!volume) return 0;
    const radius = Math.max(across, along);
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
        const forward = (dx * dirX + dz * dirZ) / along;
        const sideways = (dx * dirZ - dz * dirX) / across;
        const distance = forward * forward + sideways * sideways;
        if (distance >= 1) continue;
        weight += (1 - distance) ** 2;
      }
    }
    if (weight <= 0) return 0;

    const scale = volume / (weight * STEP * STEP);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const forward = (dx * dirX + dz * dirZ) / along;
        const sideways = (dx * dirZ - dz * dirX) / across;
        const distance = forward * forward + sideways * sideways;
        if (distance >= 1) continue;

        const falloff = (1 - distance) ** 2;
        const k = j * GRID + i;
        this.heights[k] += falloff * scale;
        this.disturb[k] = Math.min(1, this.disturb[k] + 0.3 + Math.abs(falloff * scale) * 2.4);
        this.firm[k] = 0;
        this.paved[k] = 0;
      }
    }

    return volume;
  }

  /// Lays a load of material where it fell: the cells around (x, z) take its
  /// colour, and a load of something else tipped over it takes it over, so the
  /// ground reads as what was tipped on it. The heights themselves are moved
  /// by addHeap; this only marks what lies on them.
  layMaterial(x, z, radius, id, strength = 0.9) {
    const index = looseIndex(id);
    if (!index) return;

    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return;

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        this.loose[k] = index;
        this.looseStrength[k] = Math.min(1, strength * falloff);
      }
    }

    this.paintRegion(i0, i1, j0, j1);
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
    this.revision += 1;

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
    this.refreshNormals(i0, i1, j0, j1);

    const position = this.geometry.attributes.position;
    // The ranges pile up until the frame sends them, so a patch painted
    // earlier in the same frame keeps the ground it changed.
    const first = Math.max(0, i0 - 1);
    const last = Math.min(SEGMENTS, i1 + 1);
    for (let j = Math.max(0, j0 - 1); j <= Math.min(SEGMENTS, j1 + 1); j++) {
      const start = (j * GRID + first) * 3;
      const count = (last - first + 1) * 3;
      position.addUpdateRange(start, count);
      this.colorsAttr.addUpdateRange(start, count);
      this.normalsAttr.addUpdateRange(start, count);
    }

    position.needsUpdate = true;
    this.colorsAttr.needsUpdate = true;
    this.normalsAttr.needsUpdate = true;
  }

  /// Recomputes the normals of a patch from the height field, one vertex at a
  /// time. Cheaper than rebuilding every normal in the mesh, and enough for a
  /// cut face or a heap to catch the light and read as a shape.
  refreshNormals(i0, i1, j0, j1) {
    const normals = this.normalsAttr.array;
    const a0 = Math.max(0, i0 - 1);
    const a1 = Math.min(SEGMENTS, i1 + 1);
    const b0 = Math.max(0, j0 - 1);
    const b1 = Math.min(SEGMENTS, j1 + 1);

    for (let j = b0; j <= b1; j++) {
      for (let i = a0; i <= a1; i++) {
        const k = j * GRID + i;
        const hL = this.heights[j * GRID + Math.max(0, i - 1)];
        const hR = this.heights[j * GRID + Math.min(GRID - 1, i + 1)];
        const hU = this.heights[Math.max(0, j - 1) * GRID + i];
        const hD = this.heights[Math.min(GRID - 1, j + 1) * GRID + i];

        const x = hL - hR;
        const y = 2 * STEP;
        const z = hU - hD;
        const length = Math.hypot(x, y, z) || 1;

        normals[k * 3] = x / length;
        normals[k * 3 + 1] = y / length;
        normals[k * 3 + 2] = z / length;
      }
    }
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
        // Packed ground gives no ruts: it is what the roller has been over.
        this.disturb[k] = Math.min(1, this.disturb[k] + strength * falloff * (1 - this.firm[k]));
      }
    }

    this.paintRegion(i0, i1, j0, j1);
    this.markColors(i0, i1, j0, j1);
  }

  /// The flood's mark: whatever the water ran over is left churned, so the
  /// banks it crossed dry back to plain sand with the rest of the island.
  soak(x0, x1, z0, z1, level, mark = 0.5) {
    const i0 = clamp(Math.floor((x0 + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x1 + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z0 + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z1 + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return;

    let touched = false;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * GRID + i;
        if (this.heights[k] >= level) continue;
        if (this.disturb[k] >= mark) continue;
        this.disturb[k] = mark;
        touched = true;
      }
    }
    if (!touched) return;

    this.paintRegion(i0, i1, j0, j1);
    this.markColors(i0, i1, j0, j1);
  }

  /// A roller drum packs loose ground toward the level around it: a heap loses
  /// its crown and a tipped load its loose edge, so a filled hole is firm again
  /// and can be driven over at speed. Over a laid mat it presses the course
  /// down from the screed's loose depth to its finished one, so fresh asphalt
  /// is something the roller has to work. Rolled ground takes no more ruts, and
  /// the dirt it has been over reads pale and hard. Returns what it moved, in
  /// m³.
  compact(x, z, radius, strength) {
    // The level around the drum is the ground on its rim: a crown is pulled
    // back down to it, and the loose edge of a hole back up.
    const ring = radius * 1.7;
    let level = 0;
    for (let step = 0; step < 8; step++) {
      const angle = (step / 8) * Math.PI * 2;
      level += this.heightAt(x + Math.cos(angle) * ring, z + Math.sin(angle) * ring);
    }
    level /= 8;

    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    let moved = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;

        // The mat under the drum: the screed's loose crown is pressed down to
        // the finished depth, so the asphalt course really settles under the
        // roller and reads hard when it is done.
        const paved = this.paved[k];
        const mat = this.mat[k];
        if (paved > 0.02 && mat > 0.0004) {
          const excess = mat - MAT_PACKED * smoothstep(paved, 0.32, 0.68);
          if (excess > 0.0004) {
            const press = Math.min(excess, excess * falloff * strength * 3.5 + 0.00004);
            this.heights[k] -= press;
            this.mat[k] -= press;
            moved += press * STEP * STEP;
          }
          this.matPacked[k] = Math.min(1, this.matPacked[k] + falloff * strength * 2.6);
          this.firm[k] = Math.min(1, this.firm[k] + falloff * strength * 2.4);
          this.disturb[k] *= 1 - falloff * strength * 1.2;
          continue;
        }

        const pull = clamp((level - this.heights[k]) * falloff * strength, -0.4, 0.4);

        this.heights[k] += pull;
        moved += Math.abs(pull) * STEP * STEP;
        this.firm[k] = Math.min(1, this.firm[k] + falloff * strength * 2.4);
        this.disturb[k] *= 1 - falloff * strength * 1.2;
      }
    }

    if (moved < 0.0004) return 0;
    this.settle(x - radius, x + radius, z - radius, z + radius);
    this.refreshAround(x, z, radius + 4);
    return moved;
  }

  /// The asphalt truck lays a real course as it creeps along: the ground under
  /// the screed rises by the asphalt it puts down, so the mat has a thickness
  /// a machine rides over and an edge you can see. It goes down loose, and the
  /// roller presses it to its finished depth; digging or tipping in it breaks
  /// the mat up again. Returns the ground it paved, in m².
  pave(x, z, radius, strength) {
    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    let laid = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        const before = this.paved[k];
        const next = clamp(before + falloff * strength, 0, 1);
        if (next - before < 0.001) continue;

        this.paved[k] = next;
        laid += (next - before) * STEP * STEP;

        // The screed lays a course with a square edge: it comes up to its
        // full depth quickly and falls away at the shoulder, so the mat reads
        // as a slab on the ground rather than a stain on it.
        const target = MAT_LOOSE * smoothstep(next, 0.32, 0.68);
        const lift = target - this.mat[k];
        if (lift > 0) {
          this.mat[k] += lift;
          this.heights[k] += lift;
        }

        // Fresh asphalt is soft and takes ruts until the drum has pressed it.
        this.firm[k] = Math.max(this.firm[k], 0.35);
        this.disturb[k] *= 0.2;
      }
    }

    if (laid <= 0.0004) return 0;
    // The mat has moved the ground, so this is a height change: the normals of
    // the strip and the edge it leaves have to follow it.
    this.refreshAround(x, z, radius + 5);
    return laid;
  }

  /// The grader's mouldboard spreads what it crosses: the ground under the
  /// blade is pulled toward the level of the ground on its rim, crowns are cut
  /// down and hollows filled, and a light smoothing takes the chatter out of
  /// old ruts. It does not pack the ground — that is the roller's job. Returns
  /// how much ground it moved, in m³.
  grade(x, z, radius, strength) {
    // The level the blade is working to: the ground on the rim, so a windrow
    // is spread to the level of the ground it lies on rather than to a
    // height invented for it.
    const ring = radius * 1.15;
    let level = 0;
    for (let step = 0; step < 10; step++) {
      const angle = (step / 10) * Math.PI * 2;
      level += this.heightAt(x + Math.cos(angle) * ring, z + Math.sin(angle) * ring);
    }
    level /= 10;

    const i0 = clamp(Math.floor((x - radius + HALF) / STEP), 0, GRID - 1);
    const i1 = clamp(Math.ceil((x + radius + HALF) / STEP), 0, GRID - 1);
    const j0 = clamp(Math.floor((z - radius + HALF) / STEP), 0, GRID - 1);
    const j1 = clamp(Math.ceil((z + radius + HALF) / STEP), 0, GRID - 1);
    if (i1 < i0 || j1 < j0) return 0;

    let moved = 0;

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = -HALF + i * STEP - x;
        const dz = -HALF + j * STEP - z;
        const distance = Math.hypot(dx, dz);
        if (distance > radius) continue;

        const falloff = (1 - distance / radius) ** 2;
        const k = j * GRID + i;
        const h = this.heights[k];

        // The blade cuts crowns and fills hollows toward the rim level; the
        // neighbour average takes the high-frequency chatter out of ruts.
        const hL = this.heights[j * GRID + Math.max(0, i - 1)];
        const hR = this.heights[j * GRID + Math.min(GRID - 1, i + 1)];
        const hU = this.heights[Math.max(0, j - 1) * GRID + i];
        const hD = this.heights[Math.min(GRID - 1, j + 1) * GRID + i];
        const average = (hL + hR + hU + hD) / 4;

        const delta = clamp(
          ((level - h) + (average - h) * 0.8) * falloff * strength,
          -0.09,
          0.09
        );

        this.heights[k] += delta;
        // A blade over the mat carries the course with the ground, so the
        // asphalt keeps the thickness the screed gave it.
        if (this.mat[k] > 0.0004) this.mat[k] = Math.max(0, this.mat[k] + delta);
        moved += Math.abs(delta) * STEP * STEP;
        this.disturb[k] = Math.min(1, this.disturb[k] + Math.abs(delta) * 0.8);
      }
    }

    if (moved < 0.0004) return 0;
    this.settle(x - radius, x + radius, z - radius, z + radius);
    this.refreshAround(x, z, radius + 4);
    return moved;
  }

  /// Levels the ground to `height` inside `radius`, easing back into the
  /// untouched slope at the rim. The haul pad needs it flat.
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

  /// The ground's own palette over a patch: grass, sand, the darker forest
  /// floor, bare soil, packed gravel, rock and wet beach. This is the expensive
  /// pass — it reads the height field and the island's shape cell by cell — so
  /// it runs only where the ground itself has changed, never once a frame.
  paintBase(i0, i1, j0, j1) {
    const color = paintColor;
    const base = this.base;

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

        // The beaches and the open sandy flats between the forests: low ground
        // and the shore both read as sand.
        const shore = 1 - smoothstep(islandness(x, z), 0.06, 0.4);
        const low = smoothstep(h, 1.5, 0.35);
        const sand = clamp(shore * 0.95 + low * 0.55 - slope * 0.15, 0, 1);
        if (sand > 0.02) color.lerp(SAND, sand * 0.9);

        // The working flats are open sand, not grass: that is what makes the
        // vehicle spawn, the depot yard and the building area read at a glance.
        for (const flat of FLATS) {
          const d = Math.hypot(x - flat.x, z - flat.z);
          if (d >= flat.r) continue;
          const t = 1 - smoothstep(d, flat.r * 0.55, flat.r);
          if (t > 0.02) color.lerp(SAND, t * 0.94);
        }

        // Under the canopy the ground is darker, leaf-littered forest floor.
        const forest = forestDensity(x, z);
        if (forest > 0.02) color.lerp(FOREST_FLOOR, forest * 0.6);

        // The boulder field is bare rock and scree.
        const rockField = 1 - smoothstep(Math.hypot(x - ROCK_FIELD.x, z - ROCK_FIELD.z), 6, ROCK_FIELD.r);
        if (rockField > 0.02) color.lerp(ROCK, rockField * 0.55);

        if (slope < 0.84) color.lerp(ROCK, clamp((0.84 - slope) * 2.4, 0, 1));
        if (h < -0.7) color.lerp(MUD, clamp((-0.7 - h) * 0.45, 0, 1));

        const disturbed = clamp(this.disturb[k], 0, 1);
        if (disturbed > 0.02) color.lerp(DIRT, disturbed * 0.85);

        // A load tipped here keeps the material it was carried in: gravel
        // reads grey, sand pale, stone dark, over the dirt it lies on.
        const loose = this.loose[k];
        if (loose) {
          const laid = clamp(this.looseStrength[k], 0, 1);
          if (laid > 0.02) color.lerp(LOOSE_COLOURS[loose - 1], laid * 0.9);
        }

        // The paver's mat: a black asphalt course over whatever it was laid
        // on. Fresh from the screed it is blacker and softer; where the drum
        // has pressed it, it reads a paler, harder grey.
        const paved = clamp(this.paved[k], 0, 1);
        if (paved > 0.02) {
          const packed = clamp(this.matPacked[k], 0, 1);
          color.copy(PAVEMENT).lerp(PAVEMENT_HOT, (1 - packed) * 0.8);
          color.lerp(ROCK, (1 - paved) * 0.28);

          // The side of the course: where the mat falls away at its edge it
          // reads as the black cut face of a thick layer on the ground.
          if (slope < 0.96) {
            color.lerp(PAVEMENT_EDGE, clamp((0.96 - slope) * 6, 0, 1) * paved * 0.7);
          }

          // Fresh asphalt reads coarse under the screed; the drum presses
          // that grit down into a smooth, uniform surface.
          const grit = ((i * 83492791) ^ (j * 2971215073)) >>> 0;
          color.offsetHSL(0, 0, ((grit % 17) - 8) * 0.0028 * (1 - packed));
        }

        // Wet sand at the water's edge is a shade darker than the dry beach.
        if (h < WATER_LEVEL + 0.45 && h > -0.6 && sand > 0.05) {
          color.lerp(SAND_WET, sand * 0.55);
        }

        // A touch of per-vertex grit, hashed rather than banded, so open
        // ground does not read as stripes of alternating shade.
        const hash = ((i * 73856093) ^ (j * 19349663)) >>> 0;
        color.offsetHSL(0, 0, ((hash % 19) - 9) * 0.0016);

        base[k * 3] = color.r;
        base[k * 3 + 1] = color.g;
        base[k * 3 + 2] = color.b;
      }
    }
  }

  /// Lays the weather over ground that already has its own palette: rain
  /// darkens what the machines have turned over to mud, and snow settles white
  /// over the rest. It copies and blends the colours already worked out rather
  /// than rebuilding them, so it costs a fraction of a repaint and can run
  /// while the rain is coming down.
  applyWeather(i0, i1, j0, j1) {
    const base = this.base;
    const colors = this.colors;
    const wetness = this.wetness;
    const cover = this.snow;
    const mudR = MUD.r;
    const mudG = MUD.g;
    const mudB = MUD.b;
    const gravelR = GRAVEL.r;
    const gravelG = GRAVEL.g;
    const gravelB = GRAVEL.b;
    const snowR = SNOW.r;
    const snowG = SNOW.g;
    const snowB = SNOW.b;

    for (let j = j0; j <= j1; j++) {
      const row = j * GRID;
      for (let i = i0; i <= i1; i++) {
        const k = row + i;
        const o = k * 3;
        let r = base[o];
        let g = base[o + 1];
        let b = base[o + 2];

        const disturbed = clamp(this.disturb[k], 0, 1);

        // Rain makes the turned-over dirt darker and darker with wetness; a
        // beach or a verge nothing has driven over never turns muddy. The
        // asphalt mat sheds it: only the dirt left bare turns to mud.
        const wet = wetness * disturbed * (1 - clamp(this.paved[k], 0, 1));
        if (wet > 0.02) {
          const t = wet * 0.95;
          r += (mudR - r) * t;
          g += (mudG - g) * t;
          b += (mudB - b) * t;
        }

        // Packed ground keeps its pale, hard look even in the rain, so the
        // strip the drum has been over shows as firm dirt rather than mud. A
        // laid mat of asphalt is already black and hard: it keeps its look.
        const firm = clamp(this.firm[k], 0, 1) * (1 - clamp(this.paved[k], 0, 1));
        if (firm > 0.02) {
          const t = firm * 0.5;
          r += (gravelR - r) * t;
          g += (gravelG - g) * t;
          b += (gravelB - b) * t;
        }

        // Snow settles over everything, but the cover is thinner where the
        // ground has been dug or driven over, so tracks read through it.
        const settled = clamp(cover * (1 - disturbed * 0.55), 0, 1);
        if (settled > 0.02) {
          const t = settled * 0.92;
          r += (snowR - r) * t;
          g += (snowG - g) * t;
          b += (snowB - b) * t;
        }

        colors[o] = r;
        colors[o + 1] = g;
        colors[o + 2] = b;
      }
    }
  }

  /// Repaints a patch of ground: its own palette first, then the weather on
  /// top. While a burst of patches is being painted they are gathered and
  /// painted once, at the end of the burst.
  paintRegion(i0, i1, j0, j1) {
    if (this.paintBatch) {
      const batch = this.paintBatch;
      if (i0 < batch.i0) batch.i0 = i0;
      if (i1 > batch.i1) batch.i1 = i1;
      if (j0 < batch.j0) batch.j0 = j0;
      if (j1 > batch.j1) batch.j1 = j1;
      return;
    }

    this.paintBase(i0, i1, j0, j1);
    this.applyWeather(i0, i1, j0, j1);
  }

  /// Starts a burst of patches: everything painted until endPaint is gathered
  /// into one patch and painted once, so marking the whole river bank costs
  /// one pass of the ground rather than one for every stretch of it.
  beginPaint() {
    this.paintBatch = { i0: GRID, i1: -1, j0: GRID, j1: -1 };
  }

  endPaint() {
    const batch = this.paintBatch;
    this.paintBatch = null;
    if (!batch || batch.i1 < batch.i0) return;

    this.paintBase(batch.i0, batch.i1, batch.j0, batch.j1);
    this.applyWeather(batch.i0, batch.i1, batch.j0, batch.j1);
    this.markColors(batch.i0, batch.i1, batch.j0, batch.j1);
  }

  /// Sends the ground's colours to the graphics card: the patch is one run of
  /// memory from its first vertex to its last, so a dug square or a turn of the
  /// weather uploads its own ground instead of the whole valley. The ranges
  /// pile up until the frame sends them, so two patches in one frame both go.
  markColors(i0, i1, j0, j1) {
    // A burst marks the whole of its patch when it ends.
    if (this.paintBatch) return;

    const first = Math.max(0, i0);
    const last = Math.min(SEGMENTS, i1);
    const from = Math.max(0, j0);
    const to = Math.min(SEGMENTS, j1);
    if (last < first || to < from) return;

    const start = (from * GRID + first) * 3;
    const end = (to * GRID + last + 1) * 3;
    this.colorsAttr.addUpdateRange(start, end - start);
    this.colorsAttr.needsUpdate = true;
  }

  /// The patch of ground the machines have turned over, as grid indices: rain
  /// only shows on turned ground, so that patch is the whole of the valley the
  /// wet has to repaint. Returns false when nothing has been turned over.
  disturbedBounds(target) {
    let i0 = GRID;
    let i1 = -1;
    let j0 = -1;
    let j1 = -1;

    for (let j = 0; j < GRID; j++) {
      const row = j * GRID;
      let first = -1;
      let last = -1;
      for (let i = 0; i < GRID; i++) {
        if (this.disturb[row + i] <= 0.0002) continue;
        if (first < 0) first = i;
        last = i;
      }
      if (first < 0) continue;
      if (j0 < 0) j0 = j;
      j1 = j;
      if (first < i0) i0 = first;
      if (last > i1) i1 = last;
    }

    if (j1 < j0) return false;
    target.i0 = i0;
    target.i1 = i1;
    target.j0 = j0;
    target.j1 = j1;
    return true;
  }

  /// The ground as it now is, ready to be kept: the heights exactly, since
  /// the waterline and every heap are read off them, and the rest of its
  /// layers packed to a byte a cell, which is finer than the ground ever
  /// changes by. The arrays are copied because the site carries on changing
  /// underneath the ground as it is written out.
  capture() {
    return {
      heights: this.heights.slice(),
      disturb: toBytes(this.disturb, 255),
      firm: toBytes(this.firm, 255),
      paved: toBytes(this.paved, 255),
      mat: toBytes(this.mat, 255 / MAT_LOOSE),
      matPacked: toBytes(this.matPacked, 255),
      loose: this.loose.slice(),
      looseStrength: toBytes(this.looseStrength, 255),
      wetness: this.wetness,
      snow: this.snow
    };
  }

  /// Puts a kept ground back exactly as it was left: the heights, the
  /// turned-over dirt, the packed and paved ground and the loads tipped on
  /// it. The whole valley is repainted and its lighting rebuilt once, which
  /// is what opening the game costs and nothing more.
  restore(state) {
    if (!state.heights || state.heights.length !== this.heights.length) return;

    this.heights.set(state.heights);
    fromBytes(this.disturb, state.disturb, 255);
    fromBytes(this.firm, state.firm, 255);
    fromBytes(this.paved, state.paved, 255);
    fromBytes(this.mat, state.mat, 255 / MAT_LOOSE);
    fromBytes(this.matPacked, state.matPacked, 255);
    if (state.loose && state.loose.length === this.loose.length) this.loose.set(state.loose);
    fromBytes(this.looseStrength, state.looseStrength, 255);
    this.wetness = state.wetness ?? 0;
    this.snow = state.snow ?? 0;
    this.wetPainted = this.wetness;
    this.snowPainted = this.snow;

    for (let k = 0; k < this.heights.length; k++) {
      this.positions[k * 3 + 1] = this.heights[k];
    }

    this.paintRegion(0, SEGMENTS, 0, SEGMENTS);
    this.refreshNormals(0, SEGMENTS, 0, SEGMENTS);
    this.markColors(0, SEGMENTS, 0, SEGMENTS);

    this.revision += 1;
  }
}

/// Packs a ground layer into a byte a cell, so the layers that only shade
/// the ground travel between sessions in a sixth of a megabyte rather than
/// three quarters of one each. `scale` is the value a byte stands for.
function toBytes(array, scale) {
  const bytes = new Uint8Array(array.length);
  for (let k = 0; k < array.length; k++) {
    bytes[k] = clamp(Math.round(array[k] * scale), 0, 255);
  }
  return bytes;
}

function fromBytes(array, bytes, scale) {
  if (!bytes || bytes.length !== array.length) return;
  for (let k = 0; k < array.length; k++) array[k] = bytes[k] / scale;
}

const wood = new THREE.MeshStandardMaterial({ color: 0x4c3a28, roughness: 0.95, flatShading: true });
const woodDark = new THREE.MeshStandardMaterial({ color: 0x33261a, roughness: 0.95, flatShading: true });
const concrete = new THREE.MeshStandardMaterial({ color: 0x9b978e, roughness: 0.88, flatShading: true });
const steelMat = new THREE.MeshStandardMaterial({ color: 0x8c9298, roughness: 0.5, metalness: 0.5, flatShading: true });
const pine = new THREE.MeshStandardMaterial({ color: 0x2f5a2d, roughness: 0.9, flatShading: true });
const pinePale = new THREE.MeshStandardMaterial({ color: 0x3d6b33, roughness: 0.9, flatShading: true });
const leafMat = new THREE.MeshStandardMaterial({ color: 0x4f7a35, roughness: 0.92, flatShading: true });
const leafPale = new THREE.MeshStandardMaterial({ color: 0x6b8a3a, roughness: 0.92, flatShading: true });
const stone = new THREE.MeshStandardMaterial({ color: 0x7d7668, roughness: 0.95, flatShading: true });
const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.95, flatShading: true });
const sandMat = new THREE.MeshStandardMaterial({ color: 0xd9c08a, roughness: 0.95, flatShading: true });
const dirtMat = new THREE.MeshStandardMaterial({ color: 0x6a4526, roughness: 0.95, flatShading: true });

const GLOW_SEGMENTS = 9;

/// A pool of light laid on the ground. The mesh is a grid whose vertices are
/// put on the dirt every lay(), so the glow follows a rut or a heap instead of
/// floating over it, and its rim fades to black so additive blending leaves no
/// square behind. Turn it up with setIntensity.
export class GroundGlow {
  constructor(root, color = 0xffd9a0) {
    const geometry = new THREE.PlaneGeometry(2, 2, GLOW_SEGMENTS, GLOW_SEGMENTS);
    const count = (GLOW_SEGMENTS + 1) ** 2;
    const colors = new Float32Array(count * 3);
    this.positions = geometry.attributes.position;

    // A soft round edge: the middle adds its whole share of light and the rim
    // adds none, so the pool has no edge to see.
    for (let j = 0; j <= GLOW_SEGMENTS; j++) {
      for (let i = 0; i <= GLOW_SEGMENTS; i++) {
        const u = (i / GLOW_SEGMENTS) * 2 - 1;
        const v = (j / GLOW_SEGMENTS) * 2 - 1;
        const falloff = Math.max(0, 1 - (u * u + v * v));
        const k = j * (GLOW_SEGMENTS + 1) + i;
        colors[k * 3] = falloff * falloff;
        colors[k * 3 + 1] = falloff * falloff;
        colors[k * 3 + 2] = falloff * falloff;
      }
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.material = new THREE.MeshBasicMaterial({
      color,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    // The vertices are in world units and the mesh never moves, so its culling
    // sphere would be the little placeholder square rather than the pool.
    this.mesh.frustumCulled = false;
    root.add(this.mesh);
    this.laid = false;
  }

  /// Lays the pool centred at (x, z): `width` across and `length` along the
  /// `yaw` of whoever carries it, with every vertex on the dirt below it.
  lay(terrain, x, z, yaw, width, length) {
    const halfWidth = width / 2;
    const halfLength = length / 2;
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const array = this.positions.array;

    for (let j = 0; j <= GLOW_SEGMENTS; j++) {
      for (let i = 0; i <= GLOW_SEGMENTS; i++) {
        const across = ((i / GLOW_SEGMENTS) * 2 - 1) * halfWidth;
        const along = ((j / GLOW_SEGMENTS) * 2 - 1) * halfLength;
        const px = x + rightX * across + forwardX * along;
        const pz = z + rightZ * across + forwardZ * along;
        const k = (j * (GLOW_SEGMENTS + 1) + i) * 3;
        array[k] = px;
        array[k + 1] = terrain.heightAt(px, pz) + 0.07;
        array[k + 2] = pz;
      }
    }

    this.positions.needsUpdate = true;
    this.laid = true;
  }

  setIntensity(night, gain = 1) {
    const lit = clamp(night, 0, 1) * gain;
    this.material.opacity = lit;
    this.mesh.visible = lit > 0.01 && this.laid;
  }
}

/// Everything that is not the ground: the sea, the forests, the boulder field,
/// the two working areas and their lamps.
export class World {
  constructor(root) {
    this.root = root;
    this.terrain = new Terrain();
    root.add(this.terrain.mesh);

    // Circles the machines cannot drive through: stock bins and lamp bases.
    this.colliders = [];
    this.trees = [];
    this.treeMeshes = [];
    // Trees that have just hit the ground, drained by the scene each frame so
    // it can throw the dust and the sound of the fall.
    this.treeLanded = [];

    // Scratch objects for moving a tree's instance matrices, allocated once.
    this.treePosition = new THREE.Vector3();
    this.treeScale = new THREE.Vector3();
    this.treeQuat = new THREE.Quaternion();
    this.treeEuler = new THREE.Euler();
    this.treeMatrix = new THREE.Matrix4();
    this.treeHidden = new THREE.Matrix4().makeScale(0, 0, 0);

    this.buildWater();
    this.buildForest();
    this.buildRocks();
    this.buildSpawn();
    this.buildDepot();
    this.buildTown();
    this.buildPad();
    this.buildWorkshop();
    this.poles = this.buildPoles();
    this.buildDistantPeaks();
  }

  /// A tree a machine has driven into does not simply vanish: it tips over
  /// away from whatever hit it, falls under its own weight and lands, and lies
  /// there until the mulcher chips it up. Returns false for a tree that is
  /// already down.
  toppleTree(tree, dirX, dirZ) {
    if (tree.state !== 'standing') return false;

    tree.state = 'falling';
    tree.fallYaw = Math.atan2(dirX, dirZ);
    tree.fallAngle = 0;
    tree.fallSpeed = 0.7;
    return true;
  }

  /// Chips a tree away entirely, standing or lying: what the mulcher's drum
  /// is for. Returns false for a tree that is already gone.
  clearTree(tree) {
    if (tree.state === 'gone') return false;

    tree.state = 'gone';
    for (const mesh of this.treeMeshes) {
      mesh.setMatrixAt(tree.index, this.treeHidden);
      mesh.instanceMatrix.needsUpdate = true;
    }
    return true;
  }

  /// Writes one tree's pieces into every instance mesh: the pine's trunk and
  /// cones, or the broadleaf's trunk and crowns, tipped by `angle` about the
  /// base so a fall is the whole tree leaning over rather than a slide.
  writeTreeMatrix(tree, angle) {
    this.treeEuler.set(angle, tree.fallYaw, 0, 'YXZ');
    this.treeQuat.setFromEuler(this.treeEuler);
    this.treeMatrix.compose(
      this.treePosition.set(tree.x, tree.h, tree.z),
      this.treeQuat,
      this.treeScale.setScalar(tree.scale)
    );

    for (let p = 0; p < this.treeMeshes.length; p++) {
      // Pieces 0-3 are the pine (trunk and three skirts), 4-6 the broadleaf.
      const used = tree.broad ? p >= 4 : p < 4;
      this.treeMeshes[p].setMatrixAt(tree.index, used ? this.treeMatrix : this.treeHidden);
      this.treeMeshes[p].instanceMatrix.needsUpdate = true;
    }
  }

  /// Every tree still on its way down: the fall speeds up as it leans, and
  /// the landing is handed to the scene, which throws the dust and the thud.
  updateTrees(dt) {
    for (const tree of this.trees) {
      if (tree.state !== 'falling') continue;

      tree.fallSpeed += 3.2 * dt;
      tree.fallAngle += tree.fallSpeed * dt;

      if (tree.fallAngle < 1.54) {
        this.writeTreeMatrix(tree, tree.fallAngle);
        continue;
      }

      tree.fallAngle = 1.54;
      this.writeTreeMatrix(tree, tree.fallAngle);
      tree.state = 'fallen';
      this.treeLanded.push(tree);
    }
  }

  heightAt(x, z) {
    return this.terrain.heightAt(x, z);
  }

  /// One sea, running up the river channel and back out the other side: the
  /// water is a single sheet over the whole map, and the land stands out of it.
  buildWater() {
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(1400, 1400),
      new THREE.MeshStandardMaterial({
        color: 0x2f6f99,
        roughness: 0.16,
        metalness: 0.4,
        transparent: true,
        opacity: 0.9,
        flatShading: true
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, WATER_LEVEL, 0);
    water.name = 'sea';
    this.root.add(water);
    this.water = water;

    // The sea in dry weather and the flood water that runs over the banks:
    // flood water is duller and siltier, but still reads as water.
    this.waterClear = new THREE.Color(0x2f6f99);
    this.waterFlood = new THREE.Color(0x4a7f88);

    // Soft streaks drifting across the surface, so the sea and the river read
    // as moving water rather than a flat sheet of colour.
    this.waterTexture = waterTexture();
    this.waterTexture.repeat.set(120, 120);
    this.water.material.map = this.waterTexture;
    this.water.material.needsUpdate = true;
  }

  /// The river answers the weather: `level` is the surface it stands at, and
  /// `flood` (0 to 1) how far it has climbed over its banks. A flooded river
  /// turns muddy and the whole sheet sits higher.
  setWaterLevel(level, flood) {
    const swell = clamp(flood, 0, 1);
    this.water.position.y = level;
    this.water.material.color.copy(this.waterClear).lerp(this.waterFlood, swell);
    this.water.material.opacity = 0.9 + swell * 0.06;
  }

  /// Dense stands of mixed trees, thinning to the odd tree on the open sand.
  buildForest() {
    const random = mulberry32(9);
    const dummy = new THREE.Object3D();
    const places = [];

    const blocked = (x, z, h) => {
      if (h < 0.75) return true;
      if (Math.hypot(x - SPAWN_X, z - SPAWN_Z) < 30) return true;
      if (Math.hypot(x - DEPOT_X, z - DEPOT_Z) < 30) return true;
      if (Math.hypot(x - BUILD_X, z - BUILD_Z) < BUILD_RADIUS + 4) return true;
      if (Math.hypot(x - PAD_X, z - PAD_Z) < 16) return true;
      if (Math.hypot(x - ROCK_FIELD.x, z - ROCK_FIELD.z) < ROCK_FIELD.r * 0.8) return true;
      return false;
    };

    // The stands: a couple of hundred trees, thick in the middle of each.
    for (const stand of FORESTS) {
      const wanted = Math.round((stand.r * stand.r) / 16);
      let placed = 0;
      for (let attempt = 0; attempt < wanted * 6 && placed < wanted; attempt++) {
        const angle = random() * Math.PI * 2;
        const radius = Math.sqrt(random()) * stand.r;
        const x = stand.x + Math.cos(angle) * radius;
        const z = stand.z + Math.sin(angle) * radius;
        const h = this.terrain.heightAt(x, z);
        if (blocked(x, z, h)) continue;
        places.push({ x, z, h, scale: 0.8 + random() * 0.7, broad: random() < 0.38, yaw: random() * Math.PI * 2 });
        placed += 1;
      }
    }

    // A scatter of lone trees out on the open ground.
    for (let attempt = 0; attempt < 500; attempt++) {
      const x = (random() - 0.5) * 260;
      const z = (random() - 0.5) * 260;
      const h = this.terrain.heightAt(x, z);
      if (blocked(x, z, h)) continue;
      if (forestDensity(x, z) > 0.05) continue;
      places.push({ x, z, h, scale: 0.75 + random() * 0.6, broad: random() < 0.5, yaw: random() * Math.PI * 2 });
      if (places.length > 420) break;
    }

    if (places.length === 0) return;

    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 3.0, 5);
    trunkGeo.translate(0, 1.5, 0);
    const layerOneGeo = new THREE.ConeGeometry(1.75, 2.7, 6);
    layerOneGeo.translate(0, 3.7, 0);
    const layerTwoGeo = new THREE.ConeGeometry(1.35, 2.2, 6);
    layerTwoGeo.translate(0, 5.1, 0);
    const layerThreeGeo = new THREE.ConeGeometry(0.95, 1.8, 6);
    layerThreeGeo.translate(0, 6.3, 0);

    const broadTrunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 3.4, 6);
    broadTrunkGeo.translate(0, 1.7, 0);
    const crownGeo = new THREE.IcosahedronGeometry(1.9, 0);
    crownGeo.translate(0, 4.5, 0);
    const crownTopGeo = new THREE.IcosahedronGeometry(1.3, 0);
    crownTopGeo.translate(0, 6.1, 0);

    // Every tree sits at the same index in every mesh, and a tree that does not
    // use a piece leaves it scaled to nothing there — so knocking one tree down
    // hides exactly its own pieces.
    const pieces = [
      { geometry: trunkGeo, material: woodDark },
      { geometry: layerOneGeo, material: pine },
      { geometry: layerTwoGeo, material: pinePale },
      { geometry: layerThreeGeo, material: pine },
      { geometry: broadTrunkGeo, material: wood },
      { geometry: crownGeo, material: leafMat },
      { geometry: crownTopGeo, material: leafPale }
    ];

    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    const groups = pieces.map(() => []);
    const matrices = places.map((place, index) => {
      dummy.position.set(place.x, place.h, place.z);
      dummy.rotation.set(0, place.yaw, 0);
      dummy.scale.setScalar(place.scale);
      dummy.updateMatrix();
      return { matrix: dummy.matrix.clone(), broad: place.broad, index };
    });

    for (const tree of matrices) {
      const pine = !tree.broad;
      const use = [pine, pine, pine, pine, !pine, !pine, !pine];
      for (let p = 0; p < pieces.length; p++) {
        groups[p].push(use[p] ? tree.matrix : hidden);
      }
    }

    pieces.forEach((piece, p) => {
      const mesh = new THREE.InstancedMesh(piece.geometry, piece.material, groups[p].length);
      for (let i = 0; i < groups[p].length; i++) mesh.setMatrixAt(i, groups[p][i]);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.treeMeshes.push(mesh);
    });

    this.trees = places.map((place, index) => ({
      index,
      x: place.x,
      z: place.z,
      h: place.h,
      yaw: place.yaw,
      scale: place.scale,
      broad: place.broad,
      state: 'standing',
      alive: true,
      fallYaw: place.yaw,
      fallAngle: 0,
      fallSpeed: 0
    }));
  }

  /// The rocky area and the stones scattered along the banks: large boulders
  /// and small ones, all one instanced mesh.
  buildRocks() {
    const random = mulberry32(23);
    const geometry = new THREE.IcosahedronGeometry(1, 0);
    const matrices = [];
    const dummy = new THREE.Object3D();

    const addRock = (x, z, scale) => {
      const h = this.terrain.heightAt(x, z);
      dummy.position.set(x, h + 0.2 * scale, z);
      dummy.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
      dummy.scale.set(scale * (0.7 + random() * 0.7), scale * (0.6 + random() * 0.6), scale * (0.7 + random() * 0.7));
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    };

    // The boulder field: big stones at the heart of it, smaller around.
    for (let attempt = 0; attempt < 260 && matrices.length < 110; attempt++) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * ROCK_FIELD.r;
      const x = ROCK_FIELD.x + Math.cos(angle) * radius;
      const z = ROCK_FIELD.z + Math.sin(angle) * radius;
      if (this.terrain.heightAt(x, z) < 0.5) continue;
      const core = 1 - radius / ROCK_FIELD.r;
      addRock(x, z, 0.6 + core * 2.4 + random() * 0.8);
    }

    // Stones along the riverbanks and on the beaches, and a few outcrops.
    for (let attempt = 0; attempt < 400 && matrices.length < 230; attempt++) {
      const x = (random() - 0.5) * 280;
      const z = (random() - 0.5) * 280;
      const h = this.terrain.heightAt(x, z);
      if (h < -0.6 || h > 5) continue;
      if (Math.hypot(x - SPAWN_X, z - SPAWN_Z) < 20) continue;
      if (Math.hypot(x - DEPOT_X, z - DEPOT_Z) < 24) continue;
      if (Math.hypot(x - BUILD_X, z - BUILD_Z) < BUILD_RADIUS) continue;
      addRock(x, z, 0.25 + random() * 1.1);
    }

    if (matrices.length === 0) return;

    const mesh = new THREE.InstancedMesh(geometry, stone, matrices.length);
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  /// The vehicle spawn: a broad sandy clearing ringed with striped bollards,
  /// open on every side so anything can be driven in or out.
  buildSpawn() {
    const group = new THREE.Group();
    const ground = this.terrain.heightAt(SPAWN_X, SPAWN_Z);
    group.position.set(SPAWN_X, ground, SPAWN_Z);
    this.root.add(group);

    const postMat = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.85, flatShading: true });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xf0c04a, roughness: 0.7, flatShading: true });
    const postGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.2, 7);
    const bandGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.3, 7);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = sx * SPAWN_HALF_X;
        const z = sz * SPAWN_HALF_Z;

        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(x, 1.1, z);
        group.add(post);

        for (let i = 0; i < 2; i++) {
          const band = new THREE.Mesh(bandGeo, bandMat);
          band.position.set(x, 0.6 + i * 0.85, z);
          group.add(band);
        }

        this.colliders.push({ x: SPAWN_X + x, z: SPAWN_Z + z, radius: 0.5 });
      }
    }

    // A painted line across the middle, so the clearing reads as a bay.
    const paint = new THREE.Mesh(
      new THREE.BoxGeometry(SPAWN_HALF_X * 2 - 2, 0.05, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xd9d2bd, roughness: 0.9, flatShading: true })
    );
    paint.position.set(0, 0.06, SPAWN_HALF_Z * 0.45);
    group.add(paint);

    // The spawn is one flat of paint and posts: baked into a mesh per
    // colour, it is a couple of draw calls rather than a dozen.
    bakeStatics(group);

    this.spawnGroup = group;
  }

  /// The material depot: six open bins of stock — sand, gravel, dirt, stone,
  /// metal and wood — on a flat yard. The gravel bin is what the truck loads
  /// from, so the pit is where the gravel is.
  buildDepot() {
    const group = new THREE.Group();
    const ground = this.terrain.heightAt(DEPOT_X, DEPOT_Z);
    group.position.set(DEPOT_X, ground, DEPOT_Z);
    this.root.add(group);

    const bin = (dx, dz, radius) => {
      this.colliders.push({ x: DEPOT_X + dx, z: DEPOT_Z + dz, radius });
    };

    // Sand, gravel, dirt and stone: loose cones, each in its own colour, and
    // each a bin the dump truck can pull up to and load from.
    const cones = [
      { dx: QUARRY_X - DEPOT_X, dz: QUARRY_Z - DEPOT_Z, r: 3.6, h: 2.4, mat: gravelMat, id: 'gravel' },
      { dx: 9, dz: -9, r: 3.4, h: 2.2, mat: sandMat, id: 'sand' },
      { dx: 9, dz: 8, r: 3.2, h: 2.0, mat: dirtMat, id: 'dirt' },
      { dx: -8, dz: -9, r: 3.0, h: 1.9, mat: stone, id: 'stone' }
    ];
    this.depotBins = [];
    for (const cone of cones) {
      const heap = new THREE.Mesh(new THREE.ConeGeometry(cone.r, cone.h, 8), cone.mat);
      heap.position.set(cone.dx, cone.h / 2 - 0.15, cone.dz);
      heap.rotation.y = 0.4;
      group.add(heap);
      bin(cone.dx, cone.dz, cone.r * 0.75);
      this.depotBins.push({
        x: DEPOT_X + cone.dx,
        z: DEPOT_Z + cone.dz,
        radius: cone.r,
        id: cone.id
      });
    }

    // Metal: crates of plate and bar, stacked square.
    const crateGeo = new THREE.BoxGeometry(2.4, 1.1, 1.8);
    for (let i = 0; i < 3; i++) {
      const crate = new THREE.Mesh(crateGeo, steelMat);
      crate.position.set(0.5 + (i % 2) * 0.4, 0.55 + i * 1.06, -2 + (i % 2) * 0.5);
      crate.rotation.y = (i % 2) * 0.2;
      group.add(crate);
    }
    bin(0.6, -1.8, 2.0);

    // Wood: sawn logs stacked in a pyramid.
    const logGeo = new THREE.CylinderGeometry(0.42, 0.42, 5.4, 7);
    const logMat = new THREE.MeshStandardMaterial({ color: 0x8a6234, roughness: 0.95, flatShading: true });
    for (let row = 0; row < 3; row++) {
      const count = 3 - row;
      for (let i = 0; i < count; i++) {
        const log = new THREE.Mesh(logGeo, logMat);
        log.rotation.z = Math.PI / 2;
        log.position.set(0, 0.42 + row * 0.72, 1.8 + i * 0.92 + row * 0.46);
        group.add(log);
      }
    }
    bin(0, 3.2, 2.6);

    // A low boundary of striped posts on the river side of the yard keeps the
    // bins reading as one place without fencing anything in.
    const postMat = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.85, flatShading: true });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xf0c04a, roughness: 0.7, flatShading: true });
    const postGeo = new THREE.CylinderGeometry(0.13, 0.13, 1.9, 7);
    const bandGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.26, 7);
    for (const [x, z] of [[-15, -15], [15, -15], [-15, 15], [15, 15]]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, 0.95, z);
      group.add(post);
      for (let i = 0; i < 2; i++) {
        const band = new THREE.Mesh(bandGeo, bandMat);
        band.position.set(x, 0.55 + i * 0.7, z);
        group.add(band);
      }
      this.colliders.push({ x: DEPOT_X + x, z: DEPOT_Z + z, radius: 0.45 });
    }

    // Six bins of stock that never move: one mesh per material, so the
    // depot is a handful of draw calls instead of thirty.
    bakeStatics(group);

    this.depot = group;
  }

  /// A little town of cottages on low ground beside the river, its streets a
  /// hand's width above the water. A flood that climbs the banks runs into
  /// them, and the sand dam the player builds upstream is what keeps them
  /// dry, so this is the place the flood watch is about.
  buildTown() {
    const ground = TOWN_GROUND;
    this.terrain.flatten(TOWN_X, TOWN_Z, TOWN_RADIUS + 5, ground);

    const group = new THREE.Group();
    group.position.set(TOWN_X, ground, TOWN_Z);
    this.root.add(group);

    // The street: a square of packed gravel at the town's heart.
    const street = new THREE.Mesh(
      new THREE.BoxGeometry(TOWN_RADIUS * 1.15, 0.06, TOWN_RADIUS * 1.15),
      gravelMat
    );
    street.position.y = 0.03;
    group.add(street);

    const walls = new THREE.MeshStandardMaterial({ color: 0xd6c5a2, roughness: 0.9, flatShading: true });
    const wallsPale = new THREE.MeshStandardMaterial({ color: 0xbfae8f, roughness: 0.9, flatShading: true });
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.9, flatShading: true });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x38545f,
      roughness: 0.25,
      metalness: 0.35,
      flatShading: true
    });

    const layout = [
      { dx: -7, dz: -5, rot: 0.05, w: 3.6, d: 3.0, roof: 0x8a4034 },
      { dx: 1, dz: -7, rot: -0.08, w: 3.2, d: 2.8, roof: 0x6f3a2e },
      { dx: 7, dz: -3, rot: 0.12, w: 3.8, d: 3.2, roof: 0x7b3a2e },
      { dx: -8, dz: 4, rot: -0.06, w: 3.4, d: 2.9, roof: 0x6d5f52 },
      { dx: 0, dz: 6, rot: 0.09, w: 4.0, d: 3.3, roof: 0x8a4034 },
      { dx: 7, dz: 6, rot: -0.1, w: 3.0, d: 2.7, roof: 0x6f3a2e }
    ];

    const houses = [];
    for (const spec of layout) {
      const house = new THREE.Group();
      house.position.set(spec.dx, 0, spec.dz);
      house.rotation.y = spec.rot;

      const wallsMesh = new THREE.Mesh(new THREE.BoxGeometry(spec.w, 2.4, spec.d), walls);
      wallsMesh.position.y = 1.2;
      house.add(wallsMesh);

      const door = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.5, 0.12), doorMat);
      door.position.set(0, 0.75, spec.d / 2 + 0.01);
      house.add(door);

      const windowGeo = new THREE.BoxGeometry(0.7, 0.65, 0.1);
      for (const dx of [-spec.w * 0.28, spec.w * 0.28]) {
        const pane = new THREE.Mesh(windowGeo, glassMat);
        pane.position.set(dx, 1.5, spec.d / 2 + 0.02);
        house.add(pane);
      }

      const roofGeo = new THREE.ConeGeometry(spec.w * 0.8, 1.5, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(
        roofGeo,
        new THREE.MeshStandardMaterial({ color: spec.roof, roughness: 0.85, flatShading: true })
      );
      roof.position.y = 3.1;
      house.add(roof);

      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, 0.4), wallsPale);
      chimney.position.set(spec.w * 0.25, 3.4, -spec.d * 0.2);
      house.add(chimney);

      group.add(house);
      this.colliders.push({
        x: TOWN_X + spec.dx,
        z: TOWN_Z + spec.dz,
        radius: Math.max(spec.w, spec.d) * 0.55
      });
      houses.push({ x: TOWN_X + spec.dx, z: TOWN_Z + spec.dz, group: house });
    }

    // A flag on the street, so the town reads as a place from the far bank.
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.6, 6), wood);
    mast.position.set(0.6, 2.3, 1.6);
    group.add(mast);

    const flag = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.85, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xb8452c, roughness: 0.8, flatShading: true })
    );
    flag.position.set(1.4, 4.0, 1.6);
    group.add(flag);

    // Cottages that never move apart: one mesh per material.
    bakeStatics(group);

    this.town = { x: TOWN_X, z: TOWN_Z, ground, group, houses };
  }

  /// The tipping pad on the flat beside the depot: a painted square between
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

    // The marker sits on the corner post nearest the depot and comes alight
    // whenever a load arrives.
    const markerMat = new THREE.MeshStandardMaterial({
      color: 0xfff1c2,
      emissive: 0xffc451,
      emissiveIntensity: 0.32,
      roughness: 0.35,
      flatShading: true
    });
    const marker = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), markerMat);
    marker.position.set(PAD_HALF - 0.5, 2.9, PAD_HALF - 0.5);
    group.add(marker);

    // The heap against the far corner: one visible step per load.
    const heap = new THREE.Group();
    heap.position.set(-(PAD_HALF - 2.4), 0.04, -(PAD_HALF - 2.4));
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

  /// The workshop bay beside the depot yard: a steel-framed shed with its roller
  /// door rolled up, a bench and vice along the back wall, a board of tools, a
  /// rack of spare parts and a sign over the opening. The loads banked on the
  /// pad are spent here on the fleet.
  buildWorkshop() {
    const ground = this.terrain.heightAt(WORKSHOP_X, WORKSHOP_Z);
    this.terrain.flatten(WORKSHOP_X, WORKSHOP_Z, 6.5, ground);

    const group = new THREE.Group();
    group.position.set(WORKSHOP_X, ground, WORKSHOP_Z);
    this.root.add(group);

    const apron = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.08, 7.4), concrete);
    apron.position.y = 0.04;
    group.add(apron);

    const frame = new THREE.MeshStandardMaterial({ color: 0x3c4248, roughness: 0.7, metalness: 0.35, flatShading: true });
    const panel = new THREE.MeshStandardMaterial({ color: 0x6f757a, roughness: 0.85, metalness: 0.2, flatShading: true });
    // The pot of grease on the shelf: the one warm thing in a steel shed.
    const greaseMat = new THREE.MeshStandardMaterial({ color: 0xb5810a, roughness: 0.65, metalness: 0.15, flatShading: true });

    // The back and side walls, with the bay left open toward the depot.
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.2, 7.2), panel);
    backWall.position.set(4.0, 1.64, 0);
    group.add(backWall);

    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(8.0, 3.2, 0.2), panel);
      wall.position.set(0, 1.64, side * 3.5);
      group.add(wall);
    }

    // The frame: four posts and the roof over the bay.
    const postGeo = new THREE.BoxGeometry(0.22, 3.4, 0.22);
    for (const x of [-4.0, 4.0]) {
      for (const z of [-3.5, 3.5]) {
        const post = new THREE.Mesh(postGeo, frame);
        post.position.set(x, 1.7, z);
        group.add(post);
      }
    }

    const roof = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.24, 7.6), frame);
    roof.position.set(0.1, 3.48, 0);
    group.add(roof);

    // The roller door, rolled up over the opening, and its two guide rails.
    const rollGeo = new THREE.CylinderGeometry(0.36, 0.36, 7.0, 10);
    rollGeo.rotateX(Math.PI / 2);
    const roll = new THREE.Mesh(rollGeo, steelMat);
    roll.position.set(-4.0, 3.05, 0);
    group.add(roll);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.0, 0.14), frame);
      rail.position.set(-4.0, 1.5, side * 3.45);
      group.add(rail);
    }

    // The bench along the back wall, and the vice at its end.
    const benchTop = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.16, 3.0), wood);
    benchTop.position.set(3.2, 0.96, -0.6);
    group.add(benchTop);

    const legGeo = new THREE.BoxGeometry(0.14, 0.95, 0.14);
    for (const x of [2.8, 3.6]) {
      for (const z of [-2.1, 1.1]) {
        const leg = new THREE.Mesh(legGeo, woodDark);
        leg.position.set(x, 0.48, z);
        group.add(leg);
      }
    }

    const vice = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.44), steelMat);
    vice.position.set(3.2, 1.2, -1.7);
    group.add(vice);

    const handleGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.7, 6);
    const handle = new THREE.Mesh(handleGeo, steelMat);
    handle.position.set(3.2, 1.2, -1.32);
    handle.rotation.z = Math.PI / 2;
    group.add(handle);

    // The board of tools over the bench: a hammer, a bar, a spanner and a row
    // of bolts, each a shape of its own rather than a label.
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, 2.8), woodDark);
    board.position.set(3.75, 2.1, -0.5);
    group.add(board);

    const hammerHandle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.62, 0.08), wood);
    hammerHandle.position.set(3.68, 2.0, -1.5);
    group.add(hammerHandle);

    const hammerHead = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.34), steelMat);
    hammerHead.position.set(3.68, 2.32, -1.5);
    group.add(hammerHead);

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.8, 6), steelMat);
    bar.position.set(3.68, 2.12, -0.7);
    group.add(bar);

    const spanner = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.1), steelMat);
    spanner.position.set(3.68, 2.1, 0.0);
    group.add(spanner);

    for (let i = 0; i < 3; i++) {
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 6), steelMat);
      bolt.position.set(3.68, 1.95 + i * 0.18, 0.7);
      bolt.rotation.z = Math.PI / 2;
      group.add(bolt);
    }

    // The rack of spare parts along the side wall.
    const shelfGeo = new THREE.BoxGeometry(1.6, 0.1, 0.8);
    for (let i = 0; i < 3; i++) {
      const shelf = new THREE.Mesh(shelfGeo, frame);
      shelf.position.set(2.2, 0.6 + i * 0.75, 2.7);
      group.add(shelf);
    }

    const shelfPostGeo = new THREE.BoxGeometry(0.1, 2.3, 0.1);
    for (const x of [1.5, 3.0]) {
      for (const z of [2.35, 3.05]) {
        const post = new THREE.Mesh(shelfPostGeo, frame);
        post.position.set(x, 1.15, z);
        group.add(post);
      }
    }

    // The parts: a spare tooth, a pin and a pot of grease on the shelves.
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.18), steelMat);
    tooth.position.set(1.9, 0.82, 2.7);
    tooth.rotation.x = 0.4;
    group.add(tooth);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.4, 6), steelMat);
    pin.position.set(2.4, 0.82, 2.7);
    pin.rotation.z = Math.PI / 2;
    group.add(pin);

    const grease = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.4, 8), greaseMat);
    grease.position.set(2.7, 0.9, 2.7);
    group.add(grease);

    const spool = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.3, 8), steelMat);
    spool.position.set(2.0, 1.6, 2.7);
    spool.rotation.x = Math.PI / 2;
    group.add(spool);

    // The sign over the opening, painted once on a canvas.
    const signMat = new THREE.MeshStandardMaterial({ map: workshopSignTexture(), roughness: 0.7 });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), signMat);
    sign.position.set(-4.15, 2.55, 0);
    sign.rotation.y = -Math.PI / 2;
    group.add(sign);

    const signBack = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 3.3), frame);
    signBack.position.set(-4.1, 2.55, 0);
    group.add(signBack);

    // The work lamp under the roof, over the bench.
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff1c2,
      emissive: 0xffcc55,
      emissiveIntensity: 1.2,
      roughness: 0.4
    });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), lampMat);
    lamp.position.set(1.4, 3.2, 0);
    group.add(lamp);

    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.18, 0.26, 10), frame);
    shade.position.set(1.4, 3.32, 0);
    group.add(shade);

    // The bay is solid to the machines: nothing drives through the shed.
    this.colliders.push({ x: WORKSHOP_X, z: WORKSHOP_Z, radius: 4.2 });

    this.workshop = group;
  }

  /// The haul road the mission needs: a dashed line painted between point one
  /// and point two, and a pair of striped posts standing at each end of it.
  /// The road the player drew on the mission's map: a dashed line painted
  /// along it and a pair of striped posts at either end. Comes back as a group
  /// of its own so a redrawn route can be taken off the site again.
  buildRoute(points) {
    const group = new THREE.Group();

    const postMat = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.85, flatShading: true });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xf0c04a, roughness: 0.7, flatShading: true });
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xd9d2bd, roughness: 0.9, flatShading: true });
    const postGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.2, 7);
    const bandGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.3, 7);
    const dashGeo = new THREE.BoxGeometry(0.22, 0.05, 1.6);

    // A short dash every three metres along every leg of the route, so the way
    // the transport will take reads from a distance.
    for (let i = 0; i < points.length - 1; i++) {
      const from = points[i];
      const to = points[i + 1];
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.001) continue;

      const heading = Math.atan2(dx, dz);
      for (let along = 1.5; along < length; along += 3) {
        const t = along / length;
        const x = from.x + dx * t;
        const z = from.z + dz * t;
        const dash = new THREE.Mesh(dashGeo, paintMat);
        dash.position.set(x, this.terrain.heightAt(x, z) + 0.05, z);
        dash.rotation.y = heading;
        group.add(dash);
      }
    }

    // A pair of posts at each end, set either side of the road on the heading
    // of the leg that leaves it.
    const ends = [
      { point: points[0], next: points[1] },
      { point: points[points.length - 1], next: points[points.length - 2] }
    ];
    for (const end of ends) {
      if (!end.next) continue;
      const heading = Math.atan2(end.point.x - end.next.x, end.point.z - end.next.z);
      for (const side of [-1, 1]) {
        const x = end.point.x + Math.cos(heading) * side * 2.8;
        const z = end.point.z - Math.sin(heading) * side * 2.8;
        const ground = this.terrain.heightAt(x, z);

        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(x, ground + 1.1, z);
        group.add(post);

        for (let i = 0; i < 2; i++) {
          const band = new THREE.Mesh(bandGeo, bandMat);
          band.position.set(x, ground + 0.6 + i * 0.85, z);
          group.add(band);
        }

        this.colliders.push({ x, z, radius: 0.5 });
      }
    }

    this.root.add(group);
    return group;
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
    // The water drifts, slowly enough to read as current and never enough to
    // notice.
    this.waterTexture.offset.y = (this.waterTexture.offset.y + dt * 0.02) % 1;
    this.waterTexture.offset.x = (this.waterTexture.offset.x + dt * 0.006) % 1;

    // A tree on its way down leans a little further every frame, so a machine
    // that drives into one sees it fall rather than vanish.
    this.updateTrees(dt);

    const pad = this.pad;
    if (!pad || pad.flash <= 0) return;

    pad.flash = Math.max(0, pad.flash - dt / 1.1);
    pad.marker.material.emissiveIntensity = 0.32 + pad.flash * 3.2;
    pad.marker.scale.setScalar(1 + pad.flash * 0.42);
  }

  /// Yard lamps at the depot and the vehicle spawn: the only lights on the
  /// island after dark, warm and few.
  buildPoles() {
    const spots = [
      { x: DEPOT_X - 20, z: DEPOT_Z - 20 },
      { x: DEPOT_X + 18, z: DEPOT_Z - 18 },
      { x: SPAWN_X - 14, z: SPAWN_Z - 10 },
      { x: SPAWN_X + 13, z: SPAWN_Z + 11 }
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

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 7.0, 7), wood);
      mast.position.y = 3.5;
      group.add(mast);

      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 0.16), woodDark);
      crossbar.position.y = 6.4;
      group.add(crossbar);

      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), lampGlow.clone());
      lamp.position.y = 7.0;
      group.add(lamp);

      // A warm halo around the bulb and a pool of light on the ground under
      // it, both of which only show after dark.
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(0.85, 10, 8),
        new THREE.MeshBasicMaterial({
          color: 0xffc06a,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      halo.position.y = 7.0;
      group.add(halo);

      this.colliders.push({ x: spot.x, z: spot.z, radius: 0.8 });
      this.root.add(group);
      const glow = new GroundGlow(this.root, 0xffb45a);
      poles.push({ group, lamp, halo, glow, x: spot.x, z: spot.z, ground });
    }
    this.lampAt = -10;
    return poles;
  }

  /// The yard lamps come on warm after dark, each with its own pool of light on
  /// the sand beneath it, and daylight puts them out again.
  setLampLight(night, time) {
    const on = night > 0.02;

    for (const pole of this.poles) {
      pole.lamp.material.emissiveIntensity = 0.2 + night * 2.4;
      pole.halo.visible = on;
      pole.halo.material.opacity = night * 0.4;
      pole.glow.setIntensity(night, 0.55);
    }

    // The ground under a lamp can be dug, so the pools are laid again while
    // the lamps burn rather than once when they come on.
    if (!on || time - this.lampAt < 1) return;
    this.lampAt = time;
    for (const pole of this.poles) pole.glow.lay(this.terrain, pole.x, pole.z, 0, 17, 17);
  }

  /// Far out past the shore, a few peaks break the horizon so the sea has
  /// something to end against.
  buildDistantPeaks() {
    const random = mulberry32(41);
    const material = new THREE.MeshStandardMaterial({ color: 0x5d6b68, roughness: 1, flatShading: true });

    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2 + random() * 0.4;
      const radius = 300 + random() * 90;
      const height = 50 + random() * 60;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(55 + random() * 45, height, 5), material);
      cone.position.set(Math.cos(angle) * radius, height / 2 - 20, Math.sin(angle) * radius);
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
