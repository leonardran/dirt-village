// The sandbox site itself: drive the machines, move the ground, push what is
// in the way. No contracts and no timer — every control is a machine control,
// so the physics can simply be tried.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addPanel, addText, clearHUD } from '../hud.js';
import { haptic } from '../haptics.js';
import { iconDataURI } from '../icons.js';
import { SiteAudio } from '../audio.js';
import { DirtChunks } from '../dirt.js';
import { saveGround, saveSite } from '../site.js';
import {
  bakeStatics,
  buildAsphaltTruck,
  buildBreaker,
  buildCrane,
  buildDozer,
  buildExcavator,
  buildGrader,
  buildHauler,
  buildJeep,
  buildLoader,
  buildMixerTruck,
  buildMulcher,
  buildRoller,
  buildTruck,
  buildWorker,
  setMachineLights
} from '../machines.js';
import {
  World,
  GroundGlow,
  mulberry32,
  WATER_LEVEL,
  QUARRY_X,
  QUARRY_Z,
  PAD_X,
  PAD_Z,
  PAD_HALF,
  SPAWN_X,
  SPAWN_Z,
  DEPOT_X,
  DEPOT_Z,
  BUILD_X,
  BUILD_Z,
  WORKSHOP_X,
  WORKSHOP_Z,
  riverZAt,
  riverHalfAt,
  looseMaterial
} from '../world.js';

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);
const mix = (a, b, t) => a + (b - a) * t;

const normalizeAngle = (angle) => {
  const full = Math.PI * 2;
  return (((angle + Math.PI) % full) + full) % full - Math.PI;
};

// Eases a run of 0 to 1 in and out, so a machine's part starts and stops
// without a jolt at either end.
const smooth = (t) => {
  const s = clamp(t, 0, 1);
  return s * s * (3 - 2 * s);
};

// How far out the sky dome sits: inside the camera's far plane, well outside
// the mountain rim.
const SKY_RADIUS = 420;
const STAR_COUNT = 260;

// Each machine's fake-shadow footprint: the tracks under it, roughly.
const MACHINE_SHADOWS = {
  dozer: [4.0, 6.0],
  truck: [3.2, 7.2],
  excavator: [3.6, 6.4],
  roller: [3.2, 5.2],
  grader: [2.9, 7.6],
  asphalt: [3.2, 7.6],
  mulcher: [3.4, 6.2],
  jeep: [2.9, 5.4],
  crane: [3.6, 8.0],
  mixer: [3.2, 8.0],
  loader: [3.6, 5.6],
  hauler: [3.4, 8.2],
  breaker: [3.0, 4.8]
};

// What each pile throws on the ground.
const PROP_SHADOWS = {
  timber: [2.4, 6.4],
  rocks: [3.0, 2.4],
  blocks: [3.0, 2.4],
  crates: [2.6, 2.6],
  wrecks: [3.4, 5.0]
};

// The dump truck's tip: how far the bed rears up on its hinge, how far the
// tailgate swings out of the way, and how long the bed takes to come up, to
// run a full load out of the back and to come down again.
const TIP_ANGLE = 0.92;
const GATE_SWING = 1.25;
const TIP_RAISE = 1.4;
const TIP_POUR = 1.8;
const TIP_LOWER = 1.1;

// The breaker: how far ahead of its centre the chisel stands, how close a
// boulder has to be to that point, how long a blow takes and how much of the
// boulder each blow breaks away.
const BREAKER_REACH = 3.0;
const BREAKER_CONTACT = 2.8;
const BREAKER_BLOW = 0.42;
const BREAKER_BITE = 0.3;

// How much loose dirt a dozer's blade carries before the pile spills over its
// ends, in cubic metres. A blade bites roughly a tenth of it per pass, so a
// couple of seconds of pushing fills the plate and the rest runs off it.
const BLADE_CAPACITY = 1.3;

// The glyph each kind of logged work wears in the shift log.
const LOG_ICONS = { loads: 'truck', cleared: 'car', piles: 'shovel' };

/// The soft round mask every fake shadow shares: black in the middle, gone at
/// the edge, drawn once on a canvas so there is no file to ship.
function blobTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, size * 0.04, size / 2, size / 2, size * 0.5);
  gradient.addColorStop(0, 'rgba(0,0,0,0.62)');
  gradient.addColorStop(0.5, 'rgba(0,0,0,0.3)');
  gradient.addColorStop(0.8, 'rgba(0,0,0,0.09)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/// A soft warm halo for the sun, brightest in the middle and nowhere behind it.
function sunGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,246,222,0.9)');
  gradient.addColorStop(0.22, 'rgba(255,216,152,0.4)');
  gradient.addColorStop(0.55, 'rgba(255,196,120,0.13)');
  gradient.addColorStop(1, 'rgba(255,190,110,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Each machine's colour on the site plan, in the fleet's order.
const MACHINE_COLOURS = ['#f0c04a', '#6fb1d8', '#e0703c', '#9aa79c', '#8fbf6f', '#4a4f55', '#d9752f', '#e6e8ec', '#5fc4a8', '#bdbab0', '#f0a04a', '#e59b3d', '#c2452a'];

// The workshop's upgrades, by the machine each one fits: what it changes and
// how many of the loads banked on the pad it costs.
const WORKSHOP_UPGRADES = [
  { type: 'dozer', name: 'Bulldozer', title: 'Steel edge', change: 'a deeper bite, cutting 12 cm a pass', price: 3 },
  { type: 'truck', name: 'Dump Truck', title: 'High-sided bed', change: 'more haul, the bed holds 12 m³ instead of 8', price: 5 },
  { type: 'excavator', name: 'Excavator', title: 'Bigger bucket', change: 'a bigger bucket, 2.1 m³ instead of 1.4', price: 4 },
  { type: 'roller', name: 'Road Roller', title: 'Wider drum', change: 'a wider drum, 2.5 m instead of 2', price: 4 }
];

// The excavator's arm, in radians: boom, stick and bucket pitch, and the yaw
// of the house on its undercarriage. The dig pose puts the teeth on the ground
// about 3.5 units ahead; the lift and dump poses hold the bucket well above a
// dump truck's side walls, so the arm clears the bed instead of the rim.
const ARM_POSES = {
  rest: { boom: -0.6, stick: 1.5, bucket: 0.4, yaw: 0 },
  // The teeth skim the surface at full reach; the curl drives them through the
  // soil and the lift pulls them back out again.
  dig: { boom: 0.385, stick: 0.0, bucket: 0.1, yaw: 0 },
  bite: { boom: 0.22, stick: 0.75, bucket: 0.65, yaw: 0 },
  curl: { boom: -0.7, stick: 1.15, bucket: 0.55, yaw: 0 },
  lift: { boom: -0.65, stick: 0.7, bucket: 0.5, yaw: 0 },
  dump: { boom: -0.8, stick: 1.08, bucket: -1.05, yaw: 0 }
};

// Site materials: sawn timber, boulders, concrete blocks, crates and the
// wrecks out on the sand — everything the machines can shove, lift and break.
const PROP_KINDS = ['timber', 'rocks', 'blocks', 'crates'];

// The line the site crew walks on its rounds: from the vehicle spawn across
// the open sand to the material depot, by way of the haul pad.
const CREW_ROUTE = [
  { x: -58, z: 92 },
  { x: -8, z: 78 },
  { x: 44, z: 64 },
  { x: 72, z: 50 },
  { x: 92, z: 58 }
];

// How far the river climbs when it is in flood, in metres above its usual
// surface: enough to run over the banks and the low beaches.
const FLOOD_RISE = 1.15;

// How far from the hook the crane can take a pile of timber, in metres: about
// the length of the boom, so a pile it drives up to is within reach.
const CRANE_REACH = 15;

// The winch, in the machine's own frame: how far ahead of its centre the cable
// runs off, how high over the ground that point sits, how far beyond another
// machine's hull the hook reaches, how close the two are hauled together, how
// fast the drum takes the cable in and how much of the pull the mud swallows.
// The jeep's drum winds faster and throws the hook further, but its light frame
// gives way to a bogged machine where the dozer's weight drags it out.
const WINCH_MOUNTS = {
  dozer: { reach: 3.0, height: 1.0, hook: 5, stop: 2.9, reel: 1.2, mire: 0.75, yank: 1 },
  jeep: { reach: 2.6, height: 1.26, hook: 7, stop: 2.0, reel: 1.8, mire: 0.9, yank: 1.4 }
};

const timberMat = new THREE.MeshStandardMaterial({ color: 0x9a6f3a, roughness: 0.9, flatShading: true });
const crateMat = new THREE.MeshStandardMaterial({ color: 0xb07f45, roughness: 0.88, flatShading: true });
const debrisStone = new THREE.MeshStandardMaterial({ color: 0x7d7668, roughness: 0.95, flatShading: true });
const blockMat = new THREE.MeshStandardMaterial({ color: 0xa9a394, roughness: 0.92, flatShading: true });
const wreckMat = new THREE.MeshStandardMaterial({ color: 0x8c3a2c, roughness: 0.8, metalness: 0.2, flatShading: true });
const wreckDark = new THREE.MeshStandardMaterial({ color: 0x3c3a36, roughness: 0.9, flatShading: true });
const wreckGlass = new THREE.MeshStandardMaterial({ color: 0x384f59, roughness: 0.2, metalness: 0.4, flatShading: true });

export class GameScene extends Scene {
  constructor(game, site = null) {
    super(game);
    // The site as it was left, read before the game opened: null for a fresh
    // valley, or a site this build cannot lay out and so starts fresh.
    this.savedSite = site;
  }

  create() {
    clearHUD();

    this.time = 0;
    this.hudTimer = 0;
    this.paused = false;
    // The controls menu: every button the site has, gathered in one card, and
    // the site standing still underneath it while it is open.
    this.menuOpen = false;
    this.menu = null;
    // The site plan is open: the sandbox stands still underneath it.
    this.planOpen = false;
    this.plan = null;
    // The valley drawn from above, made once for each time the plan or the
    // mission's map is opened, so both show the site as it now is.
    this.mapGround = null;

    // The shift log: every finished piece of work, newest first, and its
    // screen while it is open.
    this.logOpen = false;
    this.logScreen = null;
    this.log = [];

    // The mission: a haul road the player draws on its map, and the convoy
    // that follows it once the road is paved. Nothing starts until then.
    this.missionOpen = false;
    this.missionScreen = null;
    this.mission = {
      active: false,
      done: false,
      running: false,
      drawing: false,
      progress: 0,
      timer: 0,
      distance: 0,
      length: 0,
      heading: 0,
      x: 0,
      z: 0,
      route: [],
      routeGroup: null,
      transport: null,
      shadow: null
    };
    this.graderAt = 0;

    // The workshop: the loads banked on the pad, which of the fleet's machines
    // have had their upgrade, and the screen while it is open.
    this.workshopOpen = false;
    this.workshopScreen = null;
    this.bank = 0;
    this.upgrades = { dozer: false, truck: false, excavator: false, roller: false };
    this.promptText = '';
    this.random = mulberry32(4271);
    this.audio = new SiteAudio();
    this.audioTimer = 0;
    this.digAt = 0;
    // How recently the dozer's blade spilled dirt over its ends, and how
    // recently the weight of the wave was last felt through the machine.
    this.spillAt = 0;
    this.dozerHaptic = 0;
    this.bumpAt = 0;
    this.trackAt = 0;
    this.bogAt = 0;
    // How recently the roller drum rumbled: the sound is made a few times a
    // second rather than on every frame of a pass.
    this.rollAt = 0;
    // The same for the grader's blade scraping over a heap or ruts.
    this.gradeAt = 0;
    // How recently a heatwave lifted a trail of dust off the road.
    this.heatDustAt = 0;
    this.bedrockAt = -10;
    this.skidAt = 0;
    this.digging = false;
    // The asphalt truck lays a mat while the action is held down, and the
    // mulcher spins its drum up: both are held controls, not toggles.
    this.paving = false;
    this.mulching = false;
    // The wheel loader scoops while the action is held down, and the mixer's
    // bed is a barrel that turns all the while it is carrying a load.
    this.scooping = false;
    // The breaker's chisel runs while the action is held down over a boulder.
    this.breaking = false;
    this.paveAt = 0;
    this.mulchAt = 0;
    this.reverseAt = 0;
    // How hard the view is jolted by the last machine driven into, in metres:
    // it settles back to nothing in half a second.
    this.camJolt = 0;

    // After dark the site works by its own lights: `night` runs 0 in daylight
    // and 1 once the sun has dropped below the rim.
    this.night = 0;
    this.lightTimer = 0;
    this.thunderTimer = 6 + this.random() * 8;
    this.birdTimer = 5;

    // The river: steady rain charges it, and once it has had enough the water
    // climbs out of its channel and floods the banks along the whole course.
    this.flood = 0;
    this.river = { level: WATER_LEVEL, markAt: 0 };
    this.sprayAt = 0;

    // The dam: the lowest gap across the river channel along the course, read
    // again and again as the player pushes sand into it. Where a ridge closes
    // the channel above the water, the river can no longer rise, so a bank
    // built of sand holds the flood back off the low road.
    this.dam = { crest: -Infinity, holding: false, x: 0, bankAt: -1 };
    this.damTimer = 0;

    // The flood watch: the little town on the low bank, and the sand dam
    // that keeps the river out of its streets.
    this.watch = { state: 'calm', townAt: 0 };
    // The river's openings as the site was left: the natural gap across the
    // channel at each station, so only sand the player has pushed counts as
    // a dam, never a shallow bend or an island the valley already had. It is
    // read once the ground is built, below.
    this.riverSills = [];

    // The winch: the machine the cable is hooked to, how much cable it has out,
    // and whether the cable is stretched tight.
    this.winch = { target: null, length: 0, taut: false };
    this.winchAt = 0;
    this.yankAt = 0;

    // How much material a full bucket and a full truck bed hold, in m³: these
    // set how long digging takes and how big a heap each tip leaves.
    this.bucketVolume = 1.4;
    this.truckVolume = 8;
    // A wheel loader's bucket and a cement mixer's barrel, in m³.
    this.loaderVolume = 2.2;
    this.mixerVolume = 8;
    this.version = '0.3.0';
    this.coarse = window.matchMedia('(any-pointer: coarse)').matches;

    this.keys = new Set();
    this.held = { forward: false, back: false, left: false, right: false };
    this.debris = [];
    this.crew = [];

    // The road keeps supplying work: a pile dug, shoved or shovelled clear is
    // put back on a quiet stretch after a short wait. The cleared slot is
    // reused, so the road never holds more debris than it started with.
    this.respawnTimer = 0;
    this.respawnDebt = 0;

    // The site's tally: loads tipped on the pad and wrecks cleared from the
    // road, each counted by whichever machine did the work.
    this.tally = { loads: 0, cleared: 0, piles: 0 };

    // Scratch objects, allocated once: update() must not make garbage.
    this.worldUp = new THREE.Vector3(0, 1, 0);
    this.tmpNormal = new THREE.Vector3();
    this.tmpUp = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
    this.tmpRight = new THREE.Vector3();
    this.dirV = new THREE.Vector3();
    this.toothV = new THREE.Vector3();
    // Where a machine's winch cable runs off, in the world.
    this.winchPointV = new THREE.Vector3();
    // Where the tipped bed's lip ends up: the load runs out from there.
    this.pourV = new THREE.Vector3();
    this.matrix = new THREE.Matrix4();
    this.quat = new THREE.Quaternion();
    this.camDesired = new THREE.Vector3();
    this.lookTarget = new THREE.Vector3();
    // The crane's boom head and its hook, read each frame without garbage.
    this.craneV = new THREE.Vector3();
    this.hookV = new THREE.Vector3();

    // Orbit camera: yaw around the machine, pitch above the horizon, and how
    // far back it sits. Dragging or the J/L/I/K keys move it.
    this.cam = {
      yaw: 0,
      pitch: 0.52,
      distance: 17,
      touchedAt: -10,
      pinchStart: 0,
      distanceStart: 0
    };
    this.cameraPointers = new Map();
    this.canvas = this.game.renderer.domElement;
    this.skyColor = new THREE.Color();
    this.sunWarm = new THREE.Color(0xffb073);
    this.sunWhite = new THREE.Color(0xfff4e2);
    this.nightSky = new THREE.Color(0x0e1724);
    this.daySky = new THREE.Color(0xa6c7dd);
    this.duskSky = new THREE.Color(0xd88a52);
    this.stormSky = new THREE.Color(0x59636b);
    // The deeper blue the sky takes on overhead, away from the horizon haze.
    this.skyZenith = new THREE.Color(0x3f6a93);
    this.dustColor = new THREE.Color(0xa08256);
    this.mudColor = new THREE.Color(0x4f3b28);
    // The soil the dozer's blade carries, dry and soaked through: the heap on
    // the plate takes the colour of the ground it was cut from.
    this.dryDirtColour = new THREE.Color(0x7a4a28);
    this.wetDirtColour = new THREE.Color(0x46331f);
    // Weather colours: snow washes the sky pale grey, a heatwave bakes it warm
    // and pale, and the precipitation turns from rain to falling white.
    this.snowSky = new THREE.Color(0xc6d0d8);
    this.heatSky = new THREE.Color(0xd8c49c);
    this.heatSun = new THREE.Color(0xffd6a0);
    this.rainBlue = new THREE.Color(0xbcd3e3);
    this.rainWhite = new THREE.Color(0xffffff);

    this.timeOfDay = 0.34;
    this.weather = {
      name: 'Clear',
      rain: 0,
      fog: 0.06,
      snow: 0,
      heat: 0,
      targetRain: 0,
      targetFog: 0.06,
      targetSnow: 0,
      targetHeat: 0,
      timer: 70
    };

    // The two cycles can be held where they are: with the weather cycle off
    // the sky keeps the weather it has, and with the day and night cycle off
    // the sun stands still at the hour it reached.
    this.weatherCycle = true;
    this.daynightCycle = true;

    this.buildSkyAndLights();

    this.world = new World(this.root);
    this.terrain = this.world.terrain;

    // What the river's channel looked like before anything was pushed into
    // it, station by station: the gaps a dam has to close.
    for (let x = -138; x <= 138; x += 4) this.riverSills.push(this.readSill(x));

    // Loose earth: small clods lying on the ground, thrown up by the machines
    // and settling where they land.
    this.dirt = new DirtChunks(this.root, this.terrain);

    this.buildMachines();
    this.buildWorkingLights();
    this.buildWinch();
    this.setupSite();
    this.setupMission();
    this.initEffectPools();
    this.setupCrew();
    this.buildHud();
    this.bindInput();
    this.bindCameraInput();
    this.loadVersion();

    // The site as it was left comes back before the first frame: the ground
    // first, so everything else is stood on the ground it was on.
    if (this.savedSite) {
      this.restoreSite(this.savedSite);
      this.savedSite = null;
    }

    // The site keeps itself from here: nothing is written until something
    // has changed, the ground a few seconds after it was last cut and the
    // tools and machines sooner, so there is nothing to press for any of it.
    this.save = {
      check: 0.5,
      groundRevision: this.terrain.revision,
      groundDirtyAt: -10,
      groundWriteAt: -10,
      groundDirty: false,
      siteSignature: -1,
      siteDirtyAt: -10,
      siteWriteAt: -10,
      siteDirty: false
    };
    this.onSiteHidden = () => {
      if (document.visibilityState === 'visible') return;
      if (this.save.groundDirty) this.writeGround();
      if (this.save.siteDirty) this.writeSite();
    };
    window.addEventListener('pagehide', this.onSiteHidden);
    document.addEventListener('visibilitychange', this.onSiteHidden);

    this.snapCamera(this.machines[this.active]);
    this.refreshHud();
    this.toast('Drag the view to look around — pinch or scroll to zoom.');
  }

  // --- the scene -------------------------------------------------------

  buildSkyAndLights() {
    this.root.background = new THREE.Color(0xa6c7dd);
    this.root.fog = new THREE.Fog(0xa6c7dd, 110, 330);

    this.hemi = new THREE.HemisphereLight(0xbcd8ea, 0x57462f, 1.15);
    this.root.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.28);
    this.root.add(this.ambient);

    this.sun = new THREE.DirectionalLight(0xffefd4, 2.4);
    this.sun.position.set(70, 130, 50);
    this.root.add(this.sun);

    this.buildSky();
    this.buildShadowAssets();

    const count = 900;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 85;
      positions[i * 3 + 1] = Math.random() * 34;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 85;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.rainMaterial = new THREE.PointsMaterial({
      color: 0xbcd3e3,
      size: 0.42,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    this.rain = new THREE.Points(geometry, this.rainMaterial);
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.root.add(this.rain);
  }

  /// A sky dome, a sun with a halo and a field of stars, all carried with the
  /// camera: the horizon is then always the band the fog melts into, and the
  /// sky reads as a dome rather than a flat wash of colour.
  buildSky() {
    this.skyGroup = new THREE.Group();
    this.skyGroup.frustumCulled = false;
    this.root.add(this.skyGroup);

    const geometry = new THREE.SphereGeometry(SKY_RADIUS, 32, 20);
    const count = geometry.attributes.position.count;
    this.skyDomePositions = geometry.attributes.position.array;
    this.skyDomeColors = new Float32Array(count * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(this.skyDomeColors, 3));
    this.skyDome = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      vertexColors: true,
      fog: false,
      depthWrite: false
    }));
    this.skyDome.frustumCulled = false;
    this.skyGroup.add(this.skyDome);

    const stars = new Float32Array(STAR_COUNT * 3);
    const random = mulberry32(19);
    for (let i = 0; i < STAR_COUNT; i++) {
      const angle = random() * Math.PI * 2;
      // Kept above the horizon: the ground is never star-lit.
      const elevation = 0.06 + random() * 0.9;
      const planar = Math.sqrt(Math.max(0, 1 - elevation * elevation));
      stars[i * 3] = Math.cos(angle) * planar * (SKY_RADIUS - 2);
      stars[i * 3 + 1] = elevation * (SKY_RADIUS - 2);
      stars[i * 3 + 2] = Math.sin(angle) * planar * (SKY_RADIUS - 2);
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(stars, 3));
    this.stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({
      color: 0xeef4ff,
      size: 2.2,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false
    }));
    this.stars.frustumCulled = false;
    this.skyGroup.add(this.stars);

    this.sunDisc = new THREE.Mesh(
      new THREE.CircleGeometry(14, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfff4d6,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false
      })
    );
    this.sunDisc.frustumCulled = false;
    this.skyGroup.add(this.sunDisc);

    this.sunGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      new THREE.MeshBasicMaterial({
        map: sunGlowTexture(),
        color: 0xffd9a0,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending
      })
    );
    this.sunGlow.frustumCulled = false;
    this.skyGroup.add(this.sunGlow);

    this.skyTimer = 0;
    this.skyScratch = new THREE.Color();
  }

  buildShadowAssets() {
    // A shadow map would cost a second render of the site for a handful of
    // dark shapes; a flat quad with a soft mask gives the same contact and
    // costs a draw call per thing on the ground.
    this.blobTexture = blobTexture();
    this.blobMaterial = new THREE.MeshBasicMaterial({
      map: this.blobTexture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    });
    this.blobGeometry = new THREE.PlaneGeometry(1, 1);
    this.blobGeometry.rotateX(-Math.PI / 2);
  }

  /// A flat soft shadow `width` across and `length` along, lying on the ground.
  addBlobShadow(width, length) {
    const shadow = new THREE.Mesh(this.blobGeometry, this.blobMaterial);
    shadow.scale.set(width, 1, length);
    this.root.add(shadow);
    return shadow;
  }

  /// Sits a fake shadow flat against the ground at (x, z), turned to `yaw`.
  placeShadow(shadow, x, z, yaw) {
    const ground = this.terrain.heightAt(x, z);
    const normal = this.terrain.normalAt(x, z, this.tmpNormal);
    const up = this.tmpUp.copy(normal).lerp(this.worldUp, 0.3).normalize();
    const forward = this.tmpDir
      .set(Math.sin(yaw), 0, Math.cos(yaw))
      .projectOnPlane(up)
      .normalize();
    if (forward.lengthSq() < 0.001) forward.set(0, 0, 1);
    const right = this.tmpRight.crossVectors(up, forward).normalize();

    this.matrix.makeBasis(right, up, forward);
    this.quat.setFromRotationMatrix(this.matrix);
    shadow.quaternion.copy(this.quat);
    shadow.position.set(x, ground + 0.09, z);
  }

  buildMachines() {
    this.dozer = this.createMachine(buildDozer(), {
      type: 'dozer',
      name: 'Bulldozer',
      x: -63,
      z: 97,
      heading: Math.PI,
      max: 6.6,
      reverseMax: 3.4,
      accel: 4.6,
      turn: 1.3,
      slip: 1.05,
      // How hard this machine shoves another, how much it takes to shift it,
      // and how big it is to touch: the dozer, heavy with its blade, shoves
      // hardest, while the loaded truck gives way most.
      push: 1.7,
      mass: 2.2,
      radius: 2.5
    });

    this.truck = this.createMachine(buildTruck(), {
      type: 'truck',
      name: 'Dump Truck',
      x: -52,
      z: 84,
      heading: Math.PI,
      max: 12,
      reverseMax: 5,
      accel: 6.5,
      turn: 1.15,
      slip: 1.35,
      push: 0.8,
      mass: 1.5,
      // How big the truck is to be touched: the machine stands a little
      // closer to another now, so an excavator can reach its bucket into the
      // bed instead of just short of the wall.
      radius: 2.9
    });

    this.excavator = this.createMachine(buildExcavator(), {
      type: 'excavator',
      name: 'Excavator',
      x: -72,
      z: 92,
      heading: Math.PI,
      max: 6,
      reverseMax: 3,
      accel: 4.2,
      turn: 1.25,
      slip: 0.45,
      push: 1.1,
      mass: 2.0,
      radius: 2.4
    });
    this.initArm(this.excavator);

    this.roller = this.createMachine(buildRoller(), {
      type: 'roller',
      name: 'Road Roller',
      x: -49,
      z: 101,
      heading: Math.PI,
      max: 3.6,
      reverseMax: 2.2,
      accel: 2.8,
      turn: 1.05,
      slip: 0.7,
      // Heavy and low, it shoves like the excavator and takes a lot to shift.
      push: 1.3,
      mass: 2.4,
      radius: 2.5
    });

    this.grader = this.createMachine(buildGrader(), {
      type: 'grader',
      name: 'Motor Grader',
      x: -81,
      z: 88,
      heading: Math.PI,
      max: 8,
      reverseMax: 3.6,
      accel: 4.8,
      turn: 1.2,
      slip: 0.85,
      // Long and light: it shoves less than the dozer and is easily shifted.
      push: 1.0,
      mass: 1.9,
      radius: 3.0
    });

    this.asphalt = this.createMachine(buildAsphaltTruck(), {
      type: 'asphalt',
      name: 'Asphalt Truck',
      x: -43,
      z: 92,
      heading: Math.PI,
      max: 9,
      reverseMax: 4,
      accel: 5.2,
      turn: 1.1,
      slip: 1.1,
      // Heavy with a full tank: it shoves like the grader but is slow to shift.
      push: 0.9,
      mass: 1.6,
      radius: 3.0
    });

    this.mulcher = this.createMachine(buildMulcher(), {
      type: 'mulcher',
      name: 'Forestry Mulcher',
      x: -66,
      z: 104,
      heading: Math.PI,
      max: 4.6,
      reverseMax: 2.6,
      accel: 3.6,
      turn: 1.15,
      slip: 0.9,
      // Low and heavy on its tracks: it shoves like the excavator.
      push: 1.3,
      mass: 2.3,
      radius: 2.6
    });

    // The site's runabout: quick and light, with the longest cable in the fleet
    // on the drum bolted to its front bumper.
    this.jeep = this.createMachine(buildJeep(), {
      type: 'jeep',
      name: 'Winch Jeep',
      x: -38,
      z: 104,
      heading: Math.PI,
      max: 13,
      reverseMax: 5.4,
      accel: 8.4,
      turn: 1.55,
      slip: 1.2,
      // Light enough to be nudged aside, and quick off the mark to a wreck.
      push: 0.45,
      mass: 0.9,
      // A big four-door on fat tyres: it takes more room than the runabout it
      // used to be, so another machine is touched further out.
      radius: 2.2
    });

    // The site crane: slow and heavy on its outriggers, with the boom and
    // hook it uses to lift the timber off the road.
    this.crane = this.createMachine(buildCrane(), {
      type: 'crane',
      name: 'Site Crane',
      x: -46,
      z: 112,
      heading: Math.PI,
      max: 5,
      reverseMax: 2.6,
      accel: 3.4,
      turn: 0.95,
      slip: 0.85,
      // Heavy with its counterweight, it shoves like the excavator.
      push: 1.2,
      mass: 2.6,
      radius: 3.1
    });

    // A long cement mixer: a truck whose bed is a turning barrel, so a load of
    // mix can be hauled out and run out of the chute anywhere on the island.
    this.mixer = this.createMachine(buildMixerTruck(), {
      type: 'mixer',
      name: 'Cement Mixer',
      x: -56,
      z: 102,
      heading: Math.PI,
      max: 10,
      reverseMax: 4.4,
      accel: 5.6,
      turn: 1.15,
      slip: 1.2,
      // Heavy with a full barrel, and easily shifted when it is empty.
      push: 0.8,
      mass: 1.7,
      radius: 3.2
    });

    // The wheel loader: it scoops the loose ground up into its bucket and tips
    // it into a truck's bed, or out as a heap, without needing an arm.
    this.loader = this.createMachine(buildLoader(), {
      type: 'loader',
      name: 'Wheel Loader',
      x: -38,
      z: 80,
      heading: Math.PI,
      max: 7,
      reverseMax: 3.4,
      accel: 4.4,
      turn: 1.3,
      slip: 0.95,
      push: 1.2,
      mass: 1.9,
      radius: 2.8
    });

    // An articulated hauler: a heavier bed than the dump truck's and a hinge
    // in its middle, so it turns tighter and carries more on every run.
    this.hauler = this.createMachine(buildHauler(), {
      type: 'hauler',
      name: 'Articulated Hauler',
      x: -64,
      z: 116,
      heading: Math.PI,
      max: 10,
      reverseMax: 4.2,
      accel: 5.4,
      turn: 1.6,
      slip: 1.25,
      // Heavy with a full bed: it is slow to shift and shoves like the truck.
      push: 0.75,
      mass: 1.9,
      radius: 3.4,
      // The bed is deeper than the dump truck's: 12 m³ to a load.
      haulVolume: 12
    });

    // The hydraulic breaker: it pounds boulders, blocks and wrecks apart
    // where they lie, instead of shoving them along the sand.
    this.breaker = this.createMachine(buildBreaker(), {
      type: 'breaker',
      name: 'Hydraulic Breaker',
      x: -58,
      z: 76,
      heading: Math.PI,
      max: 4.2,
      reverseMax: 2.4,
      accel: 3.4,
      turn: 1.05,
      slip: 0.8,
      push: 1.2,
      mass: 2.3,
      radius: 2.6
    });

    this.machines = [
      this.dozer,
      this.truck,
      this.excavator,
      this.roller,
      this.grader,
      this.asphalt,
      this.mulcher,
      this.jeep,
      this.crane,
      this.mixer,
      this.loader,
      this.hauler,
      this.breaker
    ];
    this.active = 0;

    for (const machine of this.machines) this.snapMachine(machine);
  }

  createMachine(group, spec) {
    // Everything that never moves becomes one mesh per material: the machine
    // keeps its wheels, blade and arm as their own pieces, and the rest of its
    // hull stops being a draw call each.
    bakeStatics(group);

    this.root.add(group);
    // Each machine leaves a soft shadow the shape of its tracks.
    const shadowSize = MACHINE_SHADOWS[spec.type] ?? MACHINE_SHADOWS.dozer;
    return {
      group,
      shadow: this.addBlobShadow(shadowSize[0], shadowSize[1]),
      type: spec.type,
      name: spec.name,
      x: spec.x,
      z: spec.z,
      heading: spec.heading,
      speed: 0,
      max: spec.max,
      reverseMax: spec.reverseMax,
      accel: spec.accel,
      turn: spec.turn,
      // How readily a muddy slope lets this machine slide: the low, heavy
      // excavator keeps its grip best.
      slip: spec.slip ?? 1,
      // How far the machine has sunk into deep mud: 0 on firm ground, 1 down
      // to the axles and barely creeping.
      bog: 0,
      // The shove: how far it reaches to touch another machine, how hard it
      // pushes and how much it takes to shift. Shoved by another machine it
      // slides on a moment, then stands where it came to rest.
      radius: spec.radius ?? 2.8,
      push: spec.push ?? 1,
      mass: spec.mass ?? 1.6,
      vx: 0,
      vz: 0,
      shoveAt: -10,
      wheels: group.userData.wheels ?? [],
      blade: group.userData.blade,
      // The truck's load: what it carries, which bin it came from, and the
      // heap in the bed, so the material shows as it is driven around.
      material: 'dirt',
      cargoMat: group.userData.cargoMat,
      // The heap of dirt riding the blade, and the soil's colour, so the pile
      // the dozer pushes is drawn on the plate itself.
      bow: group.userData.bow,
      bowDirt: group.userData.bowDirt,
      cargo: group.userData.cargo,
      drum: group.userData.drum,
      // How wide a strip the drum presses: 0 until the workshop widens it.
      drumWidth: 0,
      spreader: group.userData.spreader,
      winchDrum: group.userData.winchDrum,
      // The wheel loader's lift arms, its bucket and the heap riding in it,
      // with the lip that meets the ground where it scoops and the material
      // the load in the bucket shows.
      scoopArms: group.userData.boom,
      scoopBucket: group.userData.bucket,
      scoopLoad: group.userData.load,
      scoopLoadMat: group.userData.loadMat,
      scoopTeeth: group.userData.lip,
      // The breaker's chisel: its own group, so the scene can drive it down
      // onto a boulder and let it ride back up between blows.
      hammer: group.userData.hammer,
      // The hammer's stroke, how far it has dropped on the last blow, and
      // when that blow landed.
      hammerTimer: 0,
      hammerDown: 0,
      brokeAt: -10,
      // The crane's parts: the boom it raises, the head the cable runs off,
      // the cable itself and the hook block that carries the timber.
      boom: group.userData.boom,
      boomTip: group.userData.boomTip,
      cable: group.userData.cable,
      hook: group.userData.hook,
      // Where the hook hangs in the world, and how high the load it holds
      // hangs: the timber rides just under the hook block.
      hookX: 0,
      hookZ: 0,
      liftHeight: 0,
      // How far the boom has ridden up on its pivot, easing toward the lift.
      boomLift: 0,
      loaded: false,
      loadVolume: 0,
      // How big a load the bed takes: the haul truck's own bed, or the
      // deeper one the hauler is built with, until the workshop raises the
      // truck's sides.
      haulVolume: spec.haulVolume ?? 0,
      // The tip in progress: what the bed is doing and how much load it has
      // let go of, so the heap grows while it pours rather than all at once.
      tipping: null,
      bladeTimer: 0,
      bladeDown: true,
      // How much loose dirt the blade is carrying, in cubic metres, and what
      // it can hold before the pile spills over its ends: the plate rides up
      // on the load and the machine feels the weight of it.
      bladeLoad: 0,
      bladeCapacity: BLADE_CAPACITY,
      // How much deeper the workshop's steel edge lets the blade bite.
      bladeBite: 1,
      fill: 0,
      digTimer: 0,
      // What the excavator's arm is holding up: a lift lasts only as long as
      // the sequence that started it, so nothing is left hanging for good.
      liftProp: null
    };
  }

  /// Every machine carries its own light after dark: a pool of warm light on the
  /// dirt ahead of it that follows the ruts and heaps, and the machine the player
  /// is in throws a real beam, so a crate or a wreck still shows up at night.
  buildWorkingLights() {
    this.working = this.machines.map(() => new GroundGlow(this.root, 0xffc07a));

    // Physical units: a spot is measured by distance, so this is what the ground
    // twelve metres out receives rather than a brightness at the lens.
    this.workLight = new THREE.SpotLight(0xffe0ae, 0, 64, 0.72, 0.55, 1.4);
    this.workLight.visible = false;
    this.root.add(this.workLight);
    this.root.add(this.workLight.target);
  }

  /// The winch cable: a thin steel rope from the dozer's blade or the drum on
  /// the jeep's bumper to whatever machine the hook is on, which shows only
  /// while it is hooked. The rope is one unit long pointing up, so a stretch of
  /// it is a turn and a stretch.
  buildWinch() {
    const geometry = new THREE.CylinderGeometry(0.1, 0.1, 1, 6);
    geometry.translate(0, 0.5, 0);
    this.winchCable = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color: 0x7a8286, roughness: 0.5, metalness: 0.45 })
    );
    this.winchCable.visible = false;
    this.root.add(this.winchCable);
  }

  /// Wires up the excavator's arm pivot chain and its idle pose.
  initArm(machine) {
    const parts = machine.group.userData;
    machine.arm = {
      house: parts.house,
      boom: parts.boom,
      stick: parts.stick,
      bucket: parts.bucket,
      teeth: parts.teeth,
      load: parts.bucketLoad,
      now: { boom: ARM_POSES.rest.boom, stick: ARM_POSES.rest.stick, bucket: ARM_POSES.rest.bucket, yaw: 0 },
      seq: [],
      step: 0,
      time: 0,
      active: false
    };

    // The load in the bucket is the soil being dug, not the grey gravel of
    // the tip heaps: its own material lets a wet scoop read darker.
    machine.arm.load.material = new THREE.MeshStandardMaterial({
      color: 0x7a4a28,
      roughness: 0.95,
      flatShading: true
    });
  }

  /// Plays a chain of poses on the excavator's arm. Each step carries the pose,
  /// how long the arm takes to reach it, and what happens when it gets there.
  playArm(machine, steps) {
    const arm = machine.arm;
    // A lift lives in the sequence that started it: asked for anything else,
    // the arm lets the load go and it drops where it stands.
    machine.liftProp = null;
    arm.seq = steps;
    arm.step = 0;
    arm.time = 0;
    arm.active = true;
  }

  updateArm(machine, dt) {
    const arm = machine.arm;
    if (!arm) return;

    if (arm.active) {
      const step = arm.seq[arm.step];
      arm.time += dt;
      if (arm.time >= step.duration) {
        arm.step += 1;
        arm.time = 0;
        const onDone = step.onDone;
        if (arm.step >= arm.seq.length) {
          arm.active = false;
          arm.seq = [];
          machine.liftProp = null;
        }
        if (onDone) onDone();
      }
    }

    const target = arm.active ? arm.seq[arm.step].pose : this.digging ? ARM_POSES.dig : ARM_POSES.rest;
    const blend = 1 - Math.exp(-8 * dt);
    arm.now.boom += (target.boom - arm.now.boom) * blend;
    arm.now.stick += (target.stick - arm.now.stick) * blend;
    arm.now.bucket += (target.bucket - arm.now.bucket) * blend;
    arm.now.yaw += normalizeAngle(target.yaw - arm.now.yaw) * blend;

    arm.boom.rotation.x = arm.now.boom;
    arm.stick.rotation.x = arm.now.stick;
    arm.bucket.rotation.x = arm.now.bucket;
    arm.house.rotation.y = arm.now.yaw;
  }

  /// The crane's boom rides up on what it is lifting and the cable reels in
  /// with it, so the hook takes the timber off the ground. The hook hangs
  /// straight down from the boom's head wherever the crane is driven.
  updateCrane(machine, dt) {
    if (!machine.boomTip) return;

    const lift = machine.liftProp ? 1 : 0;
    machine.boomLift += (lift - machine.boomLift) * (1 - Math.exp(-4 * dt));
    machine.boom.rotation.x = -0.62 - machine.boomLift * 0.3;

    // The head of the boom, in the machine's own frame, so the cable and the
    // hook can be hung from it as the boom is raised.
    machine.group.updateWorldMatrix(true, false);
    machine.boomTip.getWorldPosition(this.craneV);
    machine.group.worldToLocal(this.craneV);

    const drop = 6.4 - machine.boomLift * 2.2;
    machine.cable.position.set(this.craneV.x, this.craneV.y, this.craneV.z);
    machine.cable.scale.y = drop;
    machine.hook.position.set(this.craneV.x, this.craneV.y - drop, this.craneV.z);

    machine.hook.getWorldPosition(this.hookV);
    machine.hookX = this.hookV.x;
    machine.hookZ = this.hookV.z;
    // What the hook holds hangs just under the block: the logs ride the hook.
    machine.liftHeight = this.hookV.y - 0.55;

    const prop = machine.liftProp;
    if (!prop) return;
    // The load rides under the hook wherever the crane is driven.
    prop.x = machine.hookX;
    prop.z = machine.hookZ;
  }

  setupSite() {
    this.spawnProps(6);

    // Loose stockpiles by the depot and out on the build flat: material to
    // dig, push and load.
    for (const [x, z, volume] of [[83, 70, 14], [66, 60, 22], [4, -66, 9], [-76, 84, 10]]) {
      this.terrain.addHeap(x, z, volume);
      this.dirt.scatter(x, z, 3.6, 18);
    }

    // A scatter of clods where the ground is already broken, so the clearings
    // do not read as painted sand.
    const clearings = [[SPAWN_X, SPAWN_Z], [DEPOT_X, DEPOT_Z], [BUILD_X, BUILD_Z]];
    for (let i = 0; i < 10; i++) {
      const anchor = clearings[Math.floor(this.random() * clearings.length)];
      const x = anchor[0] + (this.random() - 0.5) * 26;
      const z = anchor[1] + (this.random() - 0.5) * 26;
      this.dirt.scatter(x, z, 1.4, 3);
    }

    // Wrecked cars left standing on the open sand: the excavator can lift them
    // clear, and any machine can shove one until it breaks apart.
    for (const [x, z] of [[-40, 86], [-10, 74], [40, 62]]) {
      const group = this.buildDebris('wrecks');
      group.position.set(x, this.terrain.heightAt(x, z), z);
      group.rotation.y = 0.2 + this.random() * Math.PI;
      this.root.add(group);
      this.debris.push(this.makeProp(group, x, z, 'wrecks'));
    }

    // Timber beside the crane, so its hook has a load to take up from the
    // start and something to set down where it is wanted.
    for (const [x, z] of [[-44, 106], [-50, 107]]) {
      const group = this.buildDebris('timber');
      group.position.set(x, this.terrain.heightAt(x, z), z);
      group.rotation.y = 0.3 + this.random() * 0.9;
      this.root.add(group);
      this.debris.push(this.makeProp(group, x, z, 'timber'));
    }
  }

  /// The mission's transport: a truck with a load in its bed, kept off the site
  /// until the player has drawn the road it is to take.
  setupMission() {
    const mission = this.mission;
    const group = buildTruck();

    // The load it came for is already in its bed, so the transport reads as
    // one waiting on a delivery rather than an empty truck.
    if (group.userData.cargo) group.userData.cargo.visible = true;
    group.visible = false;

    mission.transport = group;
    mission.shadow = this.addBlobShadow(MACHINE_SHADOWS.truck[0], MACHINE_SHADOWS.truck[1]);
    mission.shadow.visible = false;
    this.root.add(group);
  }

  spawnProps(count) {
    let attempts = 0;
    let remaining = count;

    while (remaining > 0 && attempts < 400) {
      attempts += 1;
      const x = (this.random() - 0.5) * 250;
      const z = (this.random() - 0.5) * 250;

      // Open ground only: nothing in the water and nothing up a steep hill,
      // and the working areas start clear.
      const h = this.terrain.heightAt(x, z);
      if (h < 0.4 || h > 4) continue;
      if (Math.hypot(x - SPAWN_X, z - SPAWN_Z) < 13) continue;
      if (Math.hypot(x - DEPOT_X, z - DEPOT_Z) < 15) continue;
      if (Math.hypot(x - PAD_X, z - PAD_Z) < 9) continue;

      const kind = PROP_KINDS[Math.floor(this.random() * PROP_KINDS.length)];
      const group = this.buildDebris(kind);
      group.position.set(x, this.terrain.heightAt(x, z), z);
      group.rotation.y = this.random() * Math.PI * 2;
      this.root.add(group);
      this.debris.push(this.makeProp(group, x, z, kind));
      remaining -= 1;
    }
  }

  // --- keeping the road supplied ---------------------------------------

  /// One more stretch of road needs a fresh pile. Clears that land close
  /// together are staggered by the timer rather than all at once.
  queueRespawn() {
    if (this.respawnDebt >= 12) return;
    this.respawnDebt += 1;
    if (this.respawnTimer <= 0) this.respawnTimer = 8 + this.random() * 6;
  }

  updateRespawn(dt) {
    if (this.respawnTimer <= 0) return;

    this.respawnTimer -= dt;
    if (this.respawnTimer > 0) return;

    if (this.respawnDebt > 0 && this.regrowPile()) this.respawnDebt -= 1;
    this.respawnTimer = this.respawnDebt > 0 ? 5 + this.random() * 5 : 0;
  }

  /// Moves one cleared pile to a stretch of open ground out of the player's
  /// sight and stands a fresh small pile there. Reusing a cleared slot is what
  /// keeps the island to the amount of debris it already carried.
  regrowPile() {
    let slot = -1;
    for (let i = 0; i < this.debris.length; i++) {
      const prop = this.debris[i];
      if (!prop.cleared || prop.crew) continue;
      if (slot < 0) slot = i;
      if (prop.kind !== 'wrecks' && prop.kind !== 'crates') {
        slot = i;
        break;
      }
    }
    if (slot < 0) return false;

    let x = 0;
    let z = 0;
    let found = false;

    for (let attempt = 0; attempt < 50 && !found; attempt++) {
      // Open sand the crew can walk to: near one of them, on dry ground and
      // clear of the water.
      const anchor = this.crew.length
        ? this.crew[Math.floor(this.random() * this.crew.length)]
        : this.machines[this.active];
      x = clamp(anchor.x + (this.random() * 2 - 1) * 40, -130, 130);
      z = clamp(anchor.z + (this.random() * 2 - 1) * 40, -130, 130);

      const h = this.terrain.heightAt(x, z);
      if (h < 0.4 || h > 4) continue;
      if (Math.hypot(x - SPAWN_X, z - SPAWN_Z) < 13) continue;
      if (Math.hypot(x - DEPOT_X, z - DEPOT_Z) < 15) continue;
      if (Math.hypot(x - PAD_X, z - PAD_Z) < 9) continue;

      found = true;
      for (const machine of this.machines) {
        if (Math.hypot(machine.x - x, machine.z - z) < 34) {
          found = false;
          break;
        }
      }
      if (!found) continue;

      for (const prop of this.debris) {
        if (prop === this.debris[slot] || prop.cleared) continue;
        if (Math.hypot(prop.x - x, prop.z - z) < 9) {
          found = false;
          break;
        }
      }
      if (!found) continue;

      for (const worker of this.crew) {
        if (Math.hypot(worker.x - x, worker.z - z) < 12) found = false;
      }
    }
    if (!found) return false;

    const old = this.debris[slot];
    this.root.remove(old.group);
    if (old.shadow) this.root.remove(old.shadow);
    // Debris geometry is built per pile; its materials are the shared ones.
    old.group.traverse((child) => {
      if (child.isMesh) child.geometry.dispose();
    });

    const kinds = ['timber', 'rocks', 'blocks'];
    const kind = kinds[Math.floor(this.random() * kinds.length)];
    const group = this.buildDebris(kind);
    group.position.set(x, this.terrain.heightAt(x, z), z);
    group.rotation.y = this.random() * Math.PI * 2;
    this.root.add(group);

    this.debris[slot] = this.makeProp(group, x, z, kind);
    return true;
  }

  /// Two site workers who walk the open ground between the vehicle spawn and
  /// the depot on their own. Each takes the nearest small pile (timber, rocks
  /// or blocks — never a wreck), walks to it and shovels it clear, and steps
  /// out of the machine's way.
  setupCrew() {
    const spots = [
      { x: SPAWN_X + 6, z: SPAWN_Z - 4 },
      { x: SPAWN_X - 5, z: SPAWN_Z + 2 }
    ];

    for (const spot of spots) {
      const group = buildWorker();
      // A worker is a handful of boxes that never move apart: one draw call
      // per colour rather than eight.
      bakeStatics(group);
      const ground = this.terrain.heightAt(spot.x, spot.z);
      group.position.set(spot.x, ground, spot.z);
      group.rotation.y = Math.PI;
      this.root.add(group);

      this.crew.push({
        group,
        // A small round shadow, so a worker stands on the ground rather than
        // seeming to hover over it.
        shadow: this.addBlobShadow(1.1, 1.3),
        x: spot.x,
        z: spot.z,
        // Which leg of the route between the spawn and the depot it is on.
        leg: 0,
        direction: 1,
        state: 'walk',
        target: null,
        walk: 0,
        work: 0,
        puffAt: 0
      });
    }
  }

  /// The nearest small pile no other worker has taken, on dry land so nobody
  /// walks into the river after it.
  findPile(worker) {
    let best = null;
    let bestDistance = Infinity;

    for (const prop of this.debris) {
      if (prop.cleared || prop.lifted || prop.crew) continue;
      // Timber is left for the crane: shovelling it would break the wood.
      if (prop.kind !== 'rocks' && prop.kind !== 'blocks') continue;
      if (this.terrain.heightAt(prop.x, prop.z) < 0.4) continue;

      const distance = Math.hypot(prop.x - worker.x, prop.z - worker.z);
      if (distance > 120 || distance >= bestDistance) continue;

      best = prop;
      bestDistance = distance;
    }

    if (best) best.crew = worker;
    return best;
  }

  updateCrew(dt) {
    const machine = this.machines[this.active];

    for (const worker of this.crew) {
      const machineDistance = Math.hypot(machine.x - worker.x, machine.z - worker.z);

      // Step out of the machine's way, wait for it to pass, then carry on.
      if (worker.state === 'yield' || machineDistance < 6) {
        worker.state = 'yield';
        // Step aside off the line the machine is on, then carry on once it
        // has gone past.
        const aside = worker.x + (worker.x >= machine.x ? 5 : -5);
        const step = 2.2 * dt;
        worker.x += clamp(aside - worker.x, -step, step);

        if (machineDistance > 9) worker.state = 'walk';
      } else if (worker.state === 'walk') {
        this.walkWorker(worker, dt);
      } else if (worker.state === 'wait') {
        this.waitWorker(worker);
      } else {
        this.workWorker(worker, dt);
      }

      const ground = this.terrain.heightAt(worker.x, worker.z);
      const walkBob = worker.state === 'walk'
        ? Math.abs(Math.sin(worker.walk * 9)) * 0.06
        : 0;
      const shovelBob = worker.state === 'work'
        ? Math.abs(Math.sin(worker.work * 7)) * 0.05
        : 0;
      worker.group.position.set(worker.x, ground + walkBob + shovelBob, worker.z);

      if (worker.target) {
        worker.group.rotation.y = Math.atan2(
          worker.target.x - worker.x,
          worker.target.z - worker.z
        );
      } else if (worker.state === 'walk') {
        // Face the way the round is going.
        const way = CREW_ROUTE[worker.leg + worker.direction];
        if (way) {
          worker.group.rotation.y = Math.atan2(way.x - worker.x, way.z - worker.z);
        }
      }

      // A shovel bites down and lifts while the worker stands over the pile.
      worker.group.rotation.x = worker.state === 'work'
        ? Math.sin(worker.work * 7) * 0.16
        : 0;
    }
  }

  walkWorker(worker, dt) {
    let pile = worker.target;

    if (pile && (pile.cleared || pile.lifted)) {
      pile.crew = null;
      worker.target = null;
      pile = null;
    }

    if (!pile) {
      pile = this.findPile(worker);
      worker.target = pile;
    }

    if (!pile) {
      // Nothing to shovel: walk the track between the vehicle spawn and the
      // depot, turning back at either end.
      worker.walk += dt;
      const nextLeg = worker.leg + worker.direction;
      const way = CREW_ROUTE[nextLeg];
      if (!way) {
        worker.direction *= -1;
        return;
      }

      const dx = way.x - worker.x;
      const dz = way.z - worker.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 3) {
        worker.leg = nextLeg;
        return;
      }

      const step = Math.min(distance, 1.1 * dt);
      const nextX = worker.x + (dx / distance) * step;
      const nextZ = worker.z + (dz / distance) * step;
      // The flood has covered the way on: wait on the bank rather than wade in.
      if (this.underFlood(nextX, nextZ)) {
        worker.state = 'wait';
        return;
      }
      worker.x = nextX;
      worker.z = nextZ;
      return;
    }

    const dx = pile.x - worker.x;
    const dz = pile.z - worker.z;
    const distance = Math.hypot(dx, dz);
    worker.walk += dt;

    if (distance < pile.radius * 0.6 + 0.9) {
      worker.state = 'work';
      worker.work = 0;
      worker.puffAt = this.time;
      return;
    }

    const speed = 1.35;
    const stepX = worker.x + (dx / distance) * speed * dt;
    const stepZ = worker.z + (dz / distance) * speed * dt;
    // The way to the pile runs into the flood: the worker waits on the bank
    // and picks the work up again once the water has drained.
    if (this.underFlood(stepX, stepZ)) {
      worker.state = 'wait';
      return;
    }
    worker.x = stepX;
    worker.z = stepZ;
  }

  /// Standing on the bank while the flood runs over the riverbanks: the crew
  /// starts walking again as soon as the way on is dry.
  waitWorker(worker) {
    let pile = worker.target;
    if (pile && (pile.cleared || pile.lifted)) {
      pile.crew = null;
      worker.target = null;
      pile = null;
    }

    const dx = (pile ? pile.x : worker.x) - worker.x;
    const dz = (pile ? pile.z : worker.z + worker.direction * 3) - worker.z;
    const distance = Math.hypot(dx, dz);

    if (distance < 0.01) {
      worker.state = 'walk';
      return;
    }

    const aheadX = worker.x + (dx / distance) * 1.2;
    const aheadZ = worker.z + (dz / distance) * 1.2;
    if (!this.underFlood(aheadX, aheadZ)) worker.state = 'walk';
  }

  workWorker(worker, dt) {
    const pile = worker.target;
    if (!pile || pile.cleared || pile.lifted) {
      if (pile) pile.crew = null;
      worker.target = null;
      worker.state = 'walk';
      return;
    }

    worker.work += dt;

    if (this.time - worker.puffAt > 0.7) {
      worker.puffAt = this.time;
      const wet = this.terrain.wetnessAt(pile.x, pile.z);
      this.spawnDust(pile.x, pile.z, 0.6, wet);
      this.audio.crunch(0.18);
    }

    // In a heatwave the crew works slower, resting between shovelfuls.
    const needed = 3.2 * (1 + 0.75 * this.weather.heat);
    if (worker.work < needed) return;

    pile.crew = null;
    worker.target = null;
    worker.state = 'walk';
    worker.work = 0;
    worker.direction = worker.z > 0 ? -1 : 1;

    pile.cleared = true;
    pile.group.visible = false;
    const wet = this.terrain.wetnessAt(pile.x, pile.z);
    this.spawnDust(pile.x, pile.z, 0.9, wet);
    this.audio.crunch(0.5);
    this.queueRespawn();
    this.recordWork('piles', 'Site crew', 'shovelled a pile clear');
  }

  buildDebris(kind) {
    const group = new THREE.Group();

    if (kind === 'timber') {
      const beamGeo = new THREE.CylinderGeometry(0.34, 0.34, 6.2, 7);
      beamGeo.rotateZ(Math.PI / 2);
      for (const [y, z] of [[0.38, -0.5], [0.38, 0.35], [0.86, -0.1]]) {
        const beam = new THREE.Mesh(beamGeo, timberMat);
        beam.position.set(0, y, z);
        group.add(beam);
      }
    } else if (kind === 'rocks') {
      for (let i = 0; i < 4; i++) {
        const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.72 + i * 0.16, 0), debrisStone);
        rock.position.set((i - 1.5) * 0.95, 0.55 + (i % 2) * 0.38, (i % 3) * 0.55 - 0.55);
        rock.rotation.set(i * 0.6, i * 0.9, i * 0.3);
        group.add(rock);
      }
    } else if (kind === 'blocks') {
      for (let i = 0; i < 6; i++) {
        const block = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 0.75), blockMat);
        block.position.set((i % 3 - 1) * 1.1, 0.3 + Math.floor(i / 3) * 0.46, ((i * 7) % 3 - 1) * 0.75);
        block.rotation.set(i * 0.3, i * 0.7, i * 0.2);
        group.add(block);
      }
    } else if (kind === 'wrecks') {
      // A car on its way to the scrapyard: a low body with a bonnet and boot
      // around a small cabin, dented at one corner and leaning on its springs.
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 3.6), wreckMat);
      body.position.y = 0.66;
      body.rotation.z = 0.06;
      group.add(body);

      const bonnet = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.26, 1.05), wreckMat);
      bonnet.position.set(0, 0.93, 1.3);
      bonnet.rotation.x = -0.04;
      group.add(bonnet);

      const boot = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.28, 0.85), wreckMat);
      boot.position.set(0, 0.95, -1.5);
      boot.rotation.x = 0.05;
      group.add(boot);

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.6, 1.65), wreckMat);
      cabin.position.set(0, 1.15, -0.3);
      cabin.rotation.z = 0.14;
      group.add(cabin);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.1, 1.5), wreckDark);
      roof.position.set(0.04, 1.45, -0.34);
      roof.rotation.set(0, 0, 0.1);
      group.add(roof);

      const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.4, 0.1), wreckGlass);
      windscreen.position.set(0, 1.2, 0.56);
      windscreen.rotation.x = -0.38;
      group.add(windscreen);

      const crumple = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 0.9), wreckDark);
      crumple.position.set(0.12, 0.5, 1.5);
      crumple.rotation.set(-0.26, 0.16, 0.1);
      group.add(crumple);

      // Wheels with a steel hub in each, and side glass in the cabin.
      const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.26, 10);
      wheelGeo.rotateZ(Math.PI / 2);
      const hubGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.3, 8);
      hubGeo.rotateZ(Math.PI / 2);
      for (const [x, z] of [[-0.92, 1.15], [0.92, 1.15], [-0.92, -1.15], [0.92, -1.15]]) {
        const wheel = new THREE.Mesh(wheelGeo, wreckDark);
        wheel.position.set(x, 0.33, z);
        group.add(wheel);

        const hub = new THREE.Mesh(hubGeo, wreckMat);
        hub.position.set(x, 0.33, z);
        group.add(hub);
      }

      const sideGlassGeo = new THREE.BoxGeometry(0.06, 0.34, 0.9);
      for (const side of [-1, 1]) {
        const sideGlass = new THREE.Mesh(sideGlassGeo, wreckGlass);
        sideGlass.position.set(side * 0.79, 1.2, -0.35);
        sideGlass.rotation.z = 0.12;
        group.add(sideGlass);
      }

      // A crumpled bumper at each end and a plate hanging off the tail.
      const bumperGeo = new THREE.BoxGeometry(1.9, 0.16, 0.2);
      for (const z of [1.78, -1.78]) {
        const bumper = new THREE.Mesh(bumperGeo, wreckDark);
        bumper.position.set(0, 0.5, z);
        bumper.rotation.x = z > 0 ? -0.12 : 0.1;
        group.add(bumper);
      }

      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.03), wreckGlass);
      plate.position.set(0.6, 0.82, -1.86);
      group.add(plate);
    } else {
      const pallet = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 1.7), timberMat);
      pallet.position.y = 0.12;
      group.add(pallet);

      for (let i = 0; i < 4; i++) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.82, 0.95), crateMat);
        crate.position.set((i % 2 - 0.5) * 1.08, 0.62 + Math.floor(i / 2) * 0.86, ((i * 3) % 2 - 0.5) * 0.8);
        crate.rotation.y = (i % 2) * 0.12;
        group.add(crate);
      }
    }

    // A pile never moves apart: one mesh per material rather than one per
    // block, so a road's worth of debris is a handful of draw calls.
    bakeStatics(group);
    return group;
  }

  makeProp(group, x, z, kind) {
    const specs = {
      timber: { radius: 3.0, mass: 1.0, health: 0.9 },
      rocks: { radius: 2.1, mass: 1.5, health: 1.2 },
      blocks: { radius: 2.0, mass: 1.1, health: 0.85 },
      crates: { radius: 2.3, mass: 1.4, health: 1.0 },
      wrecks: { radius: 2.7, mass: 2.6, health: 2.6 }
    };
    const spec = specs[kind] ?? specs.blocks;
    const shadowSize = PROP_SHADOWS[kind] ?? PROP_SHADOWS.blocks;
    return {
      group,
      shadow: this.addBlobShadow(shadowSize[0], shadowSize[1]),
      kind,
      x,
      z,
      vx: 0,
      vz: 0,
      radius: spec.radius,
      mass: spec.mass,
      health: spec.health,
      // Sawn timber is never broken up: it is shoved, hoisted and set down,
      // but shovelling or ramming it only moves it.
      breakable: kind !== 'timber',
      cleared: false,
      lifted: false,
      liftY: 0,
      // The machine whose arm is holding the load up: a lift that is
      // interrupted lets the load go, so nothing hangs out of reach for good.
      liftOwner: null,
      hitAt: -10,
      crew: null
    };
  }

  // --- interface -------------------------------------------------------

  buildHud() {
    const infoPanel = addPanel('hud-panel', { top: '12px', left: '12px', minWidth: '168px', pointerEvents: 'none' });
    infoPanel.innerHTML =
      '<div class="hud-caption">Free play · no targets</div>' +
      '<div class="hud-big"></div>' +
      '<div class="hud-dim"></div>';
    this.machineValue = infoPanel.querySelector('.hud-big');
    this.stateValue = infoPanel.querySelector('.hud-dim');

    // The site's tally: two counters that pop the moment they go up.
    const tallyPanel = addPanel('hud-panel', {
      top: '100px',
      left: '12px',
      minWidth: '168px',
      pointerEvents: 'none'
    });
    tallyPanel.innerHTML =
      '<div class="hud-caption">Site tally</div>' +
      '<div class="hud-tally"><span class="hud-tally-value"></span>' +
      '<span class="hud-tally-label">loads to the pad</span></div>' +
      '<div class="hud-tally"><span class="hud-tally-value"></span>' +
      '<span class="hud-tally-label">wrecks cleared</span></div>';
    const tallyValues = tallyPanel.querySelectorAll('.hud-tally-value');
    this.loadValue = tallyValues[0];
    this.clearedValue = tallyValues[1];
    this.loadValue.textContent = '0';
    this.clearedValue.textContent = '0';

    const clockPanel = addPanel('hud-panel', {
      top: '12px',
      right: '12px',
      minWidth: '106px',
      textAlign: 'right',
      pointerEvents: 'none'
    });
    clockPanel.innerHTML = '<div class="hud-big"></div><div class="hud-dim"></div>';
    this.clockValue = clockPanel.querySelector('.hud-big');
    this.weatherValue = clockPanel.querySelector('.hud-dim');

    this.prompt = addPanel('hud-prompt', { pointerEvents: 'none', display: 'none' });
    // The prompt sits above the two-line control legend, not over it.
    this.prompt.style.bottom = this.coarse ? '286px' : '120px';

    this.toastElement = addPanel('hud-toast', { pointerEvents: 'none' });

    this.pauseBanner = addPanel('hud-banner', { pointerEvents: 'none', display: 'none', top: '46%' });
    this.pauseBanner.innerHTML = '<strong>PAUSED</strong><span>Free play is on hold</span>';

    // The controls menu: every button the site has, in one card like the site
    // plan, so nothing has to be hunted for around the edges of the screen.
    this.menuButton = addButton({
      icon: 'layout-grid',
      label: 'Controls menu',
      onPress: () => this.openMenu(),
      style: {
        position: 'absolute',
        right: '12px',
        top: '104px',
        width: '52px',
        height: '52px',
        backgroundColor: 'rgba(11,15,19,0.6)',
        border: '1px solid rgba(240,192,74,0.6)',
        backgroundSize: '52%'
      }
    });

    // Held down: the winch reels in for as long as the thumb is on it.
    // On a touch screen it sits above the machine action, under the thumb that
    // works the machine, rather than down the side of the screen.
    this.winchButton = addButton({
      icon: 'anchor',
      label: 'Winch',
      onPress: () => this.hookWinch(),
      onRelease: () => this.dropWinch(),
      style: this.coarse
        ? {
            position: 'absolute',
            right: '14px',
            bottom: '173px',
            width: '84px',
            height: '46px',
            backgroundColor: 'rgba(11,15,19,0.6)',
            border: '1px solid rgba(255,255,255,0.22)',
            backgroundSize: '46%'
          }
        : {
            position: 'absolute',
            right: '12px',
            top: '168px',
            width: '44px',
            height: '44px',
            backgroundColor: 'rgba(11,15,19,0.55)',
            border: '1px solid rgba(255,255,255,0.18)'
          }
    });

    // The mission's readout: how far the road has come and what the
    // transport is doing, under the tally and the two cycles. The whole panel
    // is the way into the mission, so the tab is a tap away on the panel
    // itself rather than a small symbol down the side of the screen.
    this.missionPanel = addPanel('hud-panel hud-open', {
      top: '252px',
      left: '12px',
      minWidth: '168px',
      pointerEvents: 'auto',
      cursor: 'pointer'
    });
    this.missionPanel.innerHTML =
      '<div class="hud-caption hud-link">Mission' +
      '<img class="hud-link-mark" src="' + iconDataURI('chevron-right', '#f0c04a') + '" alt="">' +
      '</div>' +
      '<div class="hud-big">Haul road</div>' +
      '<div class="hud-dim">Tap to plan a haul road</div>' +
      '<div class="hud-bar"><div class="hud-bar-fill"></div></div>';
    this.missionValue = this.missionPanel.querySelector('.hud-dim');
    this.missionFill = this.missionPanel.querySelector('.hud-bar-fill');

    // Tapping the readout opens the mission, and so does Enter on it once it
    // has the focus; the flag button and the T key stay as they were.
    this.missionPanel.setAttribute('role', 'button');
    this.missionPanel.setAttribute('aria-label', 'Mission — open the haul road');
    this.missionPanel.tabIndex = 0;
    this.missionPanel.addEventListener('click', () => this.openMission());
    this.missionPanel.addEventListener('keydown', (event) => {
      if (event.code !== 'Enter' && event.code !== 'Space') return;
      event.preventDefault();
      event.stopPropagation();
      this.openMission();
    });

    // The flood watch's readout: the town's state, what to do about it and
    // how far the river has risen, under the mission.
    this.floodPanel = addPanel('hud-panel', {
      top: '352px',
      left: '12px',
      minWidth: '168px',
      pointerEvents: 'none'
    });
    this.floodPanel.innerHTML =
      '<div class="hud-caption">Flood watch</div>' +
      '<div class="hud-big">Town dry</div>' +
      '<div class="hud-dim"></div>' +
      '<div class="hud-bar"><div class="hud-bar-fill"></div></div>';
    this.floodValue = this.floodPanel.querySelector('.hud-big');
    this.floodDim = this.floodPanel.querySelector('.hud-dim');
    this.floodFill = this.floodPanel.querySelector('.hud-bar-fill');

    // One button per machine, so every piece of equipment is a tap away.
    // On a touch screen it sits above the drive pad rather than in it.
    const picker = document.createElement('div');
    picker.style.cssText = this.coarse
      ? 'position:absolute; left:50%; transform:translateX(-50%); bottom:222px; display:flex; flex-wrap:wrap; justify-content:center; max-width:92vw; gap:6px; pointer-events:auto;'
      : 'position:absolute; left:50%; transform:translateX(-50%); bottom:18px; display:flex; flex-wrap:wrap; justify-content:center; max-width:92vw; gap:6px; pointer-events:auto;';
    document.getElementById('hud').appendChild(picker);

    this.machineButtons = [
      { icon: 'tractor', label: 'Bulldozer' },
      { icon: 'truck', label: 'Dump truck' },
      { icon: 'shovel', label: 'Excavator' },
      { icon: 'drum', label: 'Road roller' },
      { icon: 'construction', label: 'Motor grader' },
      { icon: 'paint-roller', label: 'Asphalt truck' },
      { icon: 'trees', label: 'Forestry mulcher' },
      { icon: 'car', label: 'Winch jeep' },
      { icon: 'tower-control', label: 'Site crane' },
      { icon: 'container', label: 'Articulated hauler' },
      { icon: 'drill', label: 'Hydraulic breaker' },
      { icon: 'cylinder', label: 'Cement mixer' },
      { icon: 'forklift', label: 'Wheel loader' }
    ].map((spec, index) => {
      const button = addButton({
        icon: spec.icon,
        label: spec.label,
        onPress: () => this.setMachine(index),
        style: {
          position: 'static',
          width: '46px',
          height: '46px',
          backgroundColor: 'rgba(11,15,19,0.6)',
          border: '1px solid rgba(255,255,255,0.22)',
          backgroundSize: '50%'
        }
      });
      picker.appendChild(button);
      return button;
    });

    if (this.coarse) {
      const pad = {
        position: 'absolute',
        width: '62px',
        height: '62px',
        backgroundColor: 'rgba(11,15,19,0.55)',
        border: '1px solid rgba(255,255,255,0.22)'
      };

      addButton({
        icon: 'chevron-up',
        label: 'Drive forward',
        onPress: () => { this.held.forward = true; },
        onRelease: () => { this.held.forward = false; },
        style: { ...pad, left: '78px', bottom: '148px' }
      });
      addButton({
        icon: 'chevron-down',
        label: 'Reverse',
        onPress: () => { this.held.back = true; },
        onRelease: () => { this.held.back = false; },
        style: { ...pad, left: '78px', bottom: '10px' }
      });
      addButton({
        icon: 'chevron-left',
        label: 'Steer left',
        onPress: () => { this.held.left = true; },
        onRelease: () => { this.held.left = false; },
        style: { ...pad, left: '10px', bottom: '79px' }
      });
      addButton({
        icon: 'chevron-right',
        label: 'Steer right',
        onPress: () => { this.held.right = true; },
        onRelease: () => { this.held.right = false; },
        style: { ...pad, left: '146px', bottom: '79px' }
      });

      // Held down: the excavator digs for as long as the thumb stays on it.
      addButton({
        icon: 'wrench',
        label: 'Machine action',
        onPress: () => this.pressAction(),
        onRelease: () => this.releaseAction(),
        style: {
          position: 'absolute',
          right: '14px',
          bottom: '79px',
          width: '84px',
          height: '84px',
          backgroundColor: 'rgba(11,15,19,0.6)',
          border: '1px solid rgba(240,192,74,0.6)',
          backgroundSize: '46%'
        }
      });
    } else {
      addText('WASD drive · Space works the machine · F winch · O every button · 1-9 or Q switch', {
        bottom: '96px',
        left: '0',
        right: '0',
        textAlign: 'center',
        fontSize: '12px',
        fontWeight: '400',
        color: 'rgba(238,242,244,0.82)',
        textShadow: '0 1px 8px rgba(0,0,0,0.6)',
        pointerEvents: 'none'
      });

      addText('Drag or J L I K to look · pinch, scroll or − + to zoom', {
        bottom: '78px',
        left: '0',
        right: '0',
        textAlign: 'center',
        fontSize: '12px',
        fontWeight: '400',
        color: 'rgba(238,242,244,0.72)',
        textShadow: '0 1px 8px rgba(0,0,0,0.6)',
        pointerEvents: 'none'
      });
    }
  }

  refreshHud() {
    const machine = this.machines[this.active];
    this.machineValue.textContent = machine.name;

    if (machine.type === 'excavator') {
      this.stateValue.textContent = `Bucket ${Math.round(machine.fill * 100)}%`;
    } else if (machine.type === 'truck') {
      const capacity = machine.haulVolume || this.truckVolume;
      this.stateValue.textContent =
        machine.loadVolume > 0.05
          ? `Bed ${machine.loadVolume.toFixed(1)} of ${capacity} m³ ${looseMaterial(machine.material).name}`
          : 'Bed empty';
    } else if (machine.type === 'grader') {
      this.stateValue.textContent = Math.abs(machine.speed) > 0.4 ? 'Leveling the road' : 'Blade down';
    } else if (machine.type === 'asphalt') {
      this.stateValue.textContent = this.paving ? 'Laying asphalt' : 'Screed up';
    } else if (machine.type === 'mulcher') {
      this.stateValue.textContent = this.mulching ? 'Mulching' : 'Drum idle';
    } else if (machine.type === 'jeep') {
      this.stateValue.textContent = this.winch.target ? 'Cable out' : 'Winch ready';
    } else if (machine.type === 'crane') {
      this.stateValue.textContent = machine.liftProp ? 'Timber on the hook' : 'Hook empty';
    } else if (machine.type === 'loader') {
      this.stateValue.textContent = `Bucket ${Math.round((machine.fill ?? 0) * 100)}%`;
    } else if (machine.type === 'hauler') {
      const capacity = machine.haulVolume || this.truckVolume;
      this.stateValue.textContent =
        machine.loadVolume > 0.05
          ? `Bed ${machine.loadVolume.toFixed(1)} of ${capacity} m³ ${looseMaterial(machine.material).name}`
          : 'Bed empty';
    } else if (machine.type === 'breaker') {
      this.stateValue.textContent = this.breaking ? 'Hammering' : 'Hammer up';
    } else if (machine.type === 'mixer') {
      const capacity = machine.haulVolume || this.mixerVolume;
      this.stateValue.textContent =
        machine.loadVolume > 0.05
          ? `Drum ${machine.loadVolume.toFixed(1)} of ${capacity} m³ ${looseMaterial(machine.material).name}`
          : 'Drum empty';
    } else if (machine.type === 'roller') {
      if (Math.abs(machine.speed) <= 0.4) {
        this.stateValue.textContent = 'Drum down';
      } else {
        const paved = this.terrain.pavedAt(machine.x, machine.z);
        const packed = this.terrain.packedAt(machine.x, machine.z);
        this.stateValue.textContent =
          paved <= 0.2 ? 'Packing the dirt' : packed < 0.98 ? 'Pressing the asphalt' : 'Mat packed';
      }
    } else {
      this.stateValue.textContent = machine.bladeDown ? 'Blade lowered' : 'Blade raised';
    }

    const hours = Math.floor(this.timeOfDay * 24);
    const minutes = Math.floor((this.timeOfDay * 24 - hours) * 60);
    this.clockValue.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    this.weatherValue.textContent = this.weatherCycle
      ? `${this.weather.name} · v${this.version}`
      : `${this.weather.name} · held`;


    for (let i = 0; i < this.machineButtons.length; i++) {
      const selected = i === this.active;
      this.machineButtons[i].style.borderColor = selected ? 'rgba(240,192,74,0.95)' : 'rgba(255,255,255,0.22)';
      this.machineButtons[i].style.backgroundColor = selected ? 'rgba(240,192,74,0.24)' : 'rgba(11,15,19,0.6)';
    }

    this.refreshFloodWatch();
    this.refreshMission();
  }

  /// The flood watch's panel: the town's state, what to do about it, and how
  /// far the river has climbed toward the streets.
  refreshFloodWatch() {
    if (!this.floodValue) return;

    const watch = this.watch;
    const holding = this.dam.holding;
    let title = 'Town dry';
    let line = 'Rain will charge the river';

    if (watch.state === 'rising') {
      title = holding ? 'Dam holding' : 'River rising';
      line = holding
        ? 'The flood is held behind the sand'
        : 'Pile sand across the channel to hold it';
    } else if (watch.state === 'flooded') {
      title = 'Town flooded';
      line = 'The water is over the streets';
    } else if (watch.state === 'saved') {
      title = 'Town saved';
      line = 'The flood never reached the streets';
    }

    this.floodValue.textContent = title;
    this.floodDim.textContent = line;
    this.floodFill.style.width = `${Math.round(clamp(this.flood, 0, 1) * 100)}%`;
    this.floodFill.style.backgroundColor =
      watch.state === 'flooded'
        ? 'rgba(214, 92, 72, 0.9)'
        : watch.state === 'saved'
          ? 'rgba(126, 208, 138, 0.95)'
          : 'rgba(240, 192, 74, 0.8)';
  }

  /// Counts one more of `loads`, `cleared` or `piles`, and pops that number so
  /// the tally reads at a glance. Piles are only counted in the log, which has
  /// no HUD readout of its own.
  bumpTally(which) {
    this.tally[which] += 1;
    const element = which === 'loads' ? this.loadValue : which === 'cleared' ? this.clearedValue : null;
    if (!element) return;

    element.textContent = String(this.tally[which]);
    element.classList.remove('pop');
    // Restarting the animation needs a reflow, so two counts in a row both pop.
    void element.offsetWidth;
    element.classList.add('pop');
  }

  /// Writes one finished piece of work into the shift log and its tally. The
  /// entry carries who did it, what was done, the running count and the
  /// daylight time it happened at; the newest entry is first.
  recordWork(kind, actor, what) {
    this.bumpTally(kind);
    this.log.unshift({ kind, actor, what, count: this.tally[kind], stamp: this.clockText() });
    if (this.log.length > 80) this.log.length = 80;
  }

  /// The daylight clock as HH:MM, for the log's timestamps.
  clockText() {
    const hours = Math.floor(this.timeOfDay * 24);
    const minutes = Math.floor((this.timeOfDay * 24 - hours) * 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  updatePrompt() {
    const machine = this.machines[this.active];
    const action = this.coarse ? 'ACTION' : 'SPACE';
    let text = '';

    if (machine.bog > 0.5) {
      text = 'Bogged to the axles — reverse out along your ruts';
    } else if (machine.type === 'excavator') {
      const truck = this.truck;
      const truckNear = !truck.loaded && Math.hypot(truck.x - machine.x, truck.z - machine.z) < 13;

      if (machine.arm?.active) text = 'Working the arm';
      else if (this.digging) text = 'Digging — let go to stop';
      else if (machine.fill >= 1) text = `${action} · ${truckNear ? 'load the dump truck' : 'tip the bucket'}`;
      else {
        const lift = this.findCrate(machine);
        if (lift) text = lift.kind === 'wrecks' ? `${action} · lift the wreck` : `${action} · lift the crate`;
        else text = `Hold ${action} · dig`;
      }
    } else if (machine.type === 'dozer') {
      if (this.winch.target) text = 'Hold F · pulling the winch';
      else if (this.winchCandidate(machine)) text = 'F · hook the winch';
      else text = machine.bladeDown ? `${action} · raise the blade` : `${action} · lower the blade`;
    } else if (machine.type === 'jeep') {
      if (this.winch.target) text = 'Hold F · pulling the winch';
      else if (this.winchCandidate(machine)) text = 'F · hook the winch';
      else text = 'Drive near a machine to hook the winch on';
    } else if (machine.type === 'grader') {
      text = 'Drive over heaps and ruts to level them';
    } else if (machine.type === 'asphalt') {
      text = this.paving
        ? 'Laying a loose mat — the roller presses it flat'
        : `${action} · lay asphalt as you drive`;
    } else if (machine.type === 'mulcher') {
      text = this.mulching
        ? 'Hold the action · the drum is chipping trees'
        : `${action} · spin the drum up`;
    } else if (machine.type === 'crane') {
      if (machine.liftProp) text = `${action} · set the timber down`;
      else if (this.findTimber(machine)) text = `${action} · lift the timber`;
      else text = 'Drive the hook over a pile of timber';
    } else if (machine.type === 'loader') {
      if (this.scooping) text = 'Hold the action · scooping the ground';
      else if ((machine.fill ?? 0) > 0.2) text = `${action} · empty the bucket`;
      else text = `Hold ${action} · scoop the loose ground`;
    } else if (machine.type === 'mixer') {
      if (machine.tipping) text = 'Running the mix out of the chute';
      else if ((machine.loadVolume ?? 0) > 0.01) text = `${action} · run the drum out`;
      else {
        const supply = this.findSupply(machine);
        text = supply
          ? `${action} · load the drum with ${looseMaterial(supply.id).name}`
          : 'Drive to the materials depot to load the drum';
      }
    } else if (machine.type === 'roller') {
      const paved = this.terrain.pavedAt(machine.x, machine.z);
      const packed = this.terrain.packedAt(machine.x, machine.z);
      text =
        paved > 0.2 && packed < 0.98
          ? 'Drive over the fresh mat to press it down'
          : 'Drive over loose dirt and fresh asphalt to pack it';
    } else if (machine.type === 'breaker') {
      text = this.breaking ? 'Breaking — let go to stop' : this.findBoulder(machine)
        ? `${action} · break the boulder`
        : 'Drive the chisel up to a boulder to break it';
    } else if ((machine.type === 'truck' || machine.type === 'hauler') && machine.tipping) {
      text = 'Tipping the bed — the load is running out';
    } else if ((machine.loadVolume ?? 0) > 0.01) {
      const pad = this.world.pad;
      const onPad =
        Math.abs(machine.x - pad.x) < PAD_HALF && Math.abs(machine.z - pad.z) < PAD_HALF;
      text = onPad ? `${action} · tip on the pad` : `${action} · tip the bed`;
    } else {
      // The bins at the materials depot: pulling up beside one is what loads
      // the bed, so the prompt names the material within reach.
      const supply = this.findSupply(machine);
      text = supply
        ? `${action} · load the bed with ${looseMaterial(supply.id).name}`
        : 'Drive to the materials depot to load the bed';
    }

    if (text === this.promptText) return;
    this.promptText = text;
    this.prompt.textContent = text;
    this.prompt.style.display = text ? 'block' : 'none';
  }

  toast(message) {
    if (!this.toastElement) return;
    this.toastElement.textContent = message;
    this.toastElement.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastElement.classList.remove('show'), 3400);
  }

  togglePause() {
    this.paused = !this.paused;
    this.pauseBanner.style.display = this.paused ? 'block' : 'none';

    if (this.paused) {
      this.audio.setEngine(0, true);
      this.audio.setRain(0);
      this.audio.setPush(0);
    }
  }

  toggleSound() {
    const muted = this.audio.toggleMute();
    this.toast(muted ? 'Sound off.' : 'Sound on.');
    this.hudTimer = 0;
    return muted;
  }

  /// Holds the weather where it is, or lets the cycle run again. Held, the sky
  /// keeps exactly the weather it has; let go, it gets a fresh stretch before
  /// it turns, so it never jumps to the next weather at once.
  toggleWeatherCycle() {
    this.weatherCycle = !this.weatherCycle;
    if (this.weatherCycle) {
      this.weather.timer = 30 + this.random() * 20;
    } else {
      this.weather.targetRain = this.weather.rain;
      this.weather.targetFog = this.weather.fog;
      this.weather.targetSnow = this.weather.snow;
      this.weather.targetHeat = this.weather.heat;
    }
    this.audio.tick();
    haptic('tick');
    this.toast(this.weatherCycle ? 'Weather cycle on.' : 'Weather held where it is.');
    this.hudTimer = 0;
  }

  /// Holds the sun where it is, or lets the day and night run again: held,
  /// the light, the lamps and the sky keep the hour they reached.
  toggleDayNight() {
    this.daynightCycle = !this.daynightCycle;
    this.audio.tick();
    haptic('tick');
    this.toast(this.daynightCycle ? 'Day and night cycle on.' : 'Day and night held.');
    this.hudTimer = 0;
  }

  // --- the controls menu ------------------------------------------------

  /// Opens the controls menu over the site: every button the game has, in one
  /// card like the site plan, so nothing has to be hunted for around the
  /// edges of the screen. The sandbox stands still underneath it, and closing
  /// it leaves the site exactly as it was.
  openMenu() {
    if (this.menuOpen || this.planOpen || this.logOpen || this.missionOpen || this.workshopOpen) return;

    this.menuOpen = true;
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
    this.keys.clear();
    this.held.forward = false;
    this.held.back = false;
    this.held.left = false;
    this.held.right = false;
    this.audio.setEngine(0, true);
    this.audio.setRain(0);
    this.audio.setPush(0);
    this.audio.tick();
    haptic('tick');

    const overlay = document.createElement('div');
    overlay.className = 'hud-menu';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Controls');

    const card = document.createElement('div');
    card.className = 'hud-menu-card';
    overlay.appendChild(card);

    const head = document.createElement('div');
    head.className = 'hud-menu-head';
    head.innerHTML = '<div class="hud-caption">Controls</div>';
    card.appendChild(head);

    const body = document.createElement('div');
    body.className = 'hud-menu-body';
    card.appendChild(body);

    this.menu = { element: overlay, body };
    this.fillMenu();

    // On the body rather than in #hud, so it covers every readout and
    // control instead of being clipped by the layer's safe-area padding.
    document.body.appendChild(overlay);

    const closeButton = addButton({
      icon: 'x',
      label: 'Close the controls menu',
      onPress: () => this.closeMenu(),
      style: {
        position: 'absolute',
        right: '10px',
        top: '10px',
        width: '34px',
        height: '34px',
        backgroundColor: 'rgba(255,255,255,0.08)',
        border: '1px solid rgba(255,255,255,0.22)',
        backgroundSize: '58%'
      }
    });
    card.appendChild(closeButton);
  }

  /// Closes the menu and hands the site back exactly as it was left.
  closeMenu() {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.menu?.element.remove();
    this.menu = null;
    this.audio.tick();
    haptic('tick');
    this.hudTimer = 0;
  }

  /// Fills the menu with every button the game has: the four screens, the
  /// site's own controls and the fleet, each with the key that answers it. The
  /// menu is drawn again after a control that stays open, so its labels say
  /// what it would do now — the site paused, the sound off, a cycle held.
  fillMenu() {
    const body = this.menu?.body;
    if (!body) return;
    body.replaceChildren();

    const section = (title) => {
      const box = document.createElement('div');
      box.className = 'hud-menu-section';

      const caption = document.createElement('div');
      caption.className = 'hud-menu-caption';
      caption.textContent = title;
      box.appendChild(caption);
      body.appendChild(box);
      return box;
    };

    const grid = (parent, className = 'hud-menu-grid') => {
      const box = document.createElement('div');
      box.className = className;
      parent.appendChild(box);
      return box;
    };

    // One control: the symbol, what it does and the key it answers to.
    const entry = (parent, { icon, label, key, onPress, active = false }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = active ? 'hud-menu-button active' : 'hud-menu-button';
      button.setAttribute('aria-label', `${label} (${key})`);

      const glyph = document.createElement('span');
      glyph.className = 'hud-menu-glyph';
      const mark = iconDataURI(icon, active ? '#f6d98a' : '#eef2f4');
      if (mark) glyph.style.backgroundImage = `url("${mark}")`;

      const name = document.createElement('span');
      name.className = 'hud-menu-label';
      name.textContent = label;

      const chip = document.createElement('span');
      chip.className = 'hud-menu-key';
      chip.textContent = key;

      button.appendChild(glyph);
      button.appendChild(name);
      button.appendChild(chip);
      button.addEventListener('click', () => onPress());
      parent.appendChild(button);
      return button;
    };

    const screens = grid(section('Screens'));
    entry(screens, {
      icon: 'map',
      label: 'Site plan',
      key: 'V',
      onPress: () => {
        this.closeMenu();
        this.openPlan();
      }
    });
    entry(screens, {
      icon: 'book-open',
      label: 'Shift log',
      key: 'B',
      onPress: () => {
        this.closeMenu();
        this.openLog();
      }
    });
    entry(screens, {
      icon: 'flag',
      label: 'Mission',
      key: 'T',
      onPress: () => {
        this.closeMenu();
        this.openMission();
      }
    });
    entry(screens, {
      icon: 'hammer',
      label: 'Workshop',
      key: 'G',
      onPress: () => {
        this.closeMenu();
        this.openWorkshop();
      }
    });

    const site = grid(section('Site'));
    entry(site, {
      icon: this.paused ? 'play' : 'pause',
      label: this.paused ? 'Resume the site' : 'Pause the site',
      key: 'P',
      onPress: () => {
        this.closeMenu();
        this.togglePause();
      }
    });
    entry(site, {
      icon: this.audio.muted ? 'volume-x' : 'volume-2',
      label: this.audio.muted ? 'Sound on' : 'Sound off',
      key: 'M',
      onPress: () => {
        this.toggleSound();
        this.fillMenu();
      }
    });
    entry(site, {
      icon: 'cloud-sun',
      label: this.weatherCycle ? 'Hold the weather' : 'Run the weather',
      key: 'C',
      active: !this.weatherCycle,
      onPress: () => {
        this.toggleWeatherCycle();
        this.fillMenu();
      }
    });
    entry(site, {
      icon: 'sun-moon',
      label: this.daynightCycle ? 'Hold the daylight' : 'Run day and night',
      key: 'N',
      active: !this.daynightCycle,
      onPress: () => {
        this.toggleDayNight();
        this.fillMenu();
      }
    });
    // The winch is held down rather than pressed, so it keeps its own button
    // on the HUD and the menu says where it is rather than standing still.
    const winchNote = document.createElement('div');
    winchNote.className = 'hud-menu-note';
    winchNote.textContent = WINCH_MOUNTS[this.machines[this.active].type]
      ? 'Winch (F): hold the winch button on the panel to reel the cable in.'
      : 'Winch (F): only the bulldozer and the jeep carry one.';
    site.appendChild(winchNote);
    entry(site, {
      icon: 'rotate-ccw',
      label: 'Reset the site',
      key: 'R',
      onPress: () => {
        this.closeMenu();
        this.game.start(GameScene);
      }
    });

    const fleet = grid(section('Fleet'), 'hud-menu-fleet');
    for (let i = 0; i < this.machines.length; i++) {
      const machine = this.machines[i];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = i === this.active ? 'hud-menu-machine active' : 'hud-menu-machine';
      button.setAttribute('aria-label', `Drive the ${machine.name.toLowerCase()}`);

      const dot = document.createElement('span');
      dot.className = 'hud-menu-dot';
      dot.style.backgroundColor = MACHINE_COLOURS[i] ?? '#f0c04a';

      const name = document.createElement('span');
      name.className = 'hud-menu-name';
      name.textContent = machine.name;

      const chip = document.createElement('span');
      chip.className = 'hud-menu-key';
      chip.textContent = i < 9 ? String(i + 1) : i === 9 ? '0' : 'Q';

      button.appendChild(dot);
      button.appendChild(name);
      button.appendChild(chip);
      button.addEventListener('click', () => {
        this.closeMenu();
        this.setMachine(i);
      });
      fleet.appendChild(button);
    }

    const foot = document.createElement('div');
    foot.className = 'hud-menu-foot';
    foot.textContent = 'WASD drive · Space works the machine · drag to look · O closes this menu';
    body.appendChild(foot);
  }

  // --- the site plan ---------------------------------------------------

  /// Opens the plan over the site. The sandbox stands still while it is up,
  /// and closing it leaves everything exactly where it was.
  openPlan() {
    if (this.menuOpen || this.planOpen || this.logOpen || this.missionOpen || this.workshopOpen) return;
    if (this.planOpen || this.logOpen || this.missionOpen || this.workshopOpen) return;

    this.planOpen = true;
    // The valley is drawn again for this opening, so the map shows the site
    // as it stands now rather than as it stood when the plan was last opened.
    this.mapGround = null;
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
    this.keys.clear();
    this.held.forward = false;
    this.held.back = false;
    this.held.left = false;
    this.held.right = false;
    this.audio.setEngine(0, true);
    this.audio.setRain(0);
    this.audio.setPush(0);
    this.audio.tick();
    haptic('tick');

    const overlay = document.createElement('div');
    overlay.className = 'hud-plan';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Site plan');

    const card = document.createElement('div');
    card.className = 'hud-plan-card';
    overlay.appendChild(card);

    const head = document.createElement('div');
    head.className = 'hud-plan-head';
    head.innerHTML = '<div class="hud-caption">Site plan</div>';
    card.appendChild(head);

    const map = document.createElement('div');
    map.className = 'hud-plan-map';
    map.innerHTML = this.planMapMarkup();
    // The valley itself under the drawing, as the site now stands.
    this.layMapGround(map);
    card.appendChild(map);

    const legend = document.createElement('div');
    legend.className = 'hud-plan-legend';
    for (let i = 0; i < this.machines.length; i++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = i === this.active ? 'hud-plan-pick active' : 'hud-plan-pick';
      button.setAttribute('aria-label', `Switch to the ${this.machines[i].name.toLowerCase()}`);

      const swatch = document.createElement('span');
      swatch.className = 'hud-plan-swatch';
      swatch.style.backgroundColor = MACHINE_COLOURS[i];

      const name = document.createElement('span');
      name.textContent = this.machines[i].name;

      button.appendChild(swatch);
      button.appendChild(name);
      button.addEventListener('click', () => this.pickFromPlan(i));
      legend.appendChild(button);
    }
    card.appendChild(legend);

    // On the body rather than in #hud, so it covers every readout and
    // control instead of being clipped by the layer's safe-area padding.
    document.body.appendChild(overlay);

    // The close button is one of the round controls, moved into the card so it
    // sits in its top-right corner rather than in the HUD's own column.
    const closeButton = addButton({
      icon: 'x',
      label: 'Close the site plan',
      onPress: () => this.closePlan(),
      style: {
        position: 'absolute',
        right: '10px',
        top: '10px',
        width: '34px',
        height: '34px',
        backgroundColor: 'rgba(255,255,255,0.08)',
        border: '1px solid rgba(255,255,255,0.22)',
        backgroundSize: '58%'
      }
    });
    card.appendChild(closeButton);

    this.plan = { element: overlay };
  }

  /// Closes the plan and hands the site back exactly as it was left.
  closePlan() {
    if (!this.planOpen) return;
    this.planOpen = false;
    this.plan?.element.remove();
    this.plan = null;
    this.audio.tick();
    haptic('tick');
    this.hudTimer = 0;
  }

  /// Choosing a machine from the plan's legend takes the player to it.
  pickFromPlan(index) {
    this.closePlan();
    this.setMachine(index);
  }

  // --- the shift log ---------------------------------------------------

  /// Opens the shift log over the site. The sandbox stands still underneath
  /// it, exactly as it does under the site plan.
  openLog() {
    if (this.menuOpen || this.logOpen || this.planOpen || this.missionOpen || this.workshopOpen) return;
    if (this.logOpen || this.planOpen || this.missionOpen || this.workshopOpen) return;

    this.logOpen = true;
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
    this.keys.clear();
    this.held.forward = false;
    this.held.back = false;
    this.held.left = false;
    this.held.right = false;
    this.audio.setEngine(0, true);
    this.audio.setRain(0);
    this.audio.setPush(0);
    this.audio.tick();
    haptic('tick');

    const overlay = document.createElement('div');
    overlay.className = 'hud-log';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Shift log');

    const card = document.createElement('div');
    card.className = 'hud-log-card';
    overlay.appendChild(card);

    const head = document.createElement('div');
    head.className = 'hud-log-head';
    head.innerHTML = '<div class="hud-caption">Shift log</div>';
    card.appendChild(head);

    const list = document.createElement('div');
    list.className = 'hud-log-list';

    if (this.log.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'hud-log-empty';
      empty.textContent = 'No work logged yet this shift.';
      list.appendChild(empty);
    } else {
      for (const entry of this.log) list.appendChild(this.logRow(entry));
    }
    card.appendChild(list);

    // The totals strip: the three kinds of work, counted.
    const totals = document.createElement('div');
    totals.className = 'hud-log-totals';
    for (const tile of [
      { label: 'Loads', value: this.tally.loads },
      { label: 'Wrecks', value: this.tally.cleared },
      { label: 'Piles', value: this.tally.piles }
    ]) {
      const box = document.createElement('div');
      box.className = 'hud-log-tile';

      const number = document.createElement('div');
      number.className = 'hud-log-number';
      number.textContent = String(tile.value);

      const label = document.createElement('div');
      label.className = 'hud-log-label';
      label.textContent = tile.label;

      box.appendChild(number);
      box.appendChild(label);
      totals.appendChild(box);
    }
    card.appendChild(totals);

    document.body.appendChild(overlay);

    const closeButton = addButton({
      icon: 'x',
      label: 'Close the shift log',
      onPress: () => this.closeLog(),
      style: {
        position: 'absolute',
        right: '10px',
        top: '10px',
        width: '34px',
        height: '34px',
        backgroundColor: 'rgba(255,255,255,0.08)',
        border: '1px solid rgba(255,255,255,0.22)',
        backgroundSize: '58%'
      }
    });
    card.appendChild(closeButton);

    this.logScreen = { element: overlay };
  }

  /// One row of the log: the work's glyph, who did it and what was done, the
  /// running count, and the daylight time it happened at.
  logRow(entry) {
    const row = document.createElement('div');
    row.className = 'hud-log-row';

    const icon = document.createElement('span');
    icon.className = 'hud-log-icon';
    const uri = iconDataURI(LOG_ICONS[entry.kind] ?? 'shovel', '#f0c04a');
    if (uri) icon.style.backgroundImage = `url("${uri}")`;

    const text = document.createElement('span');
    text.className = 'hud-log-text';
    text.textContent = `${entry.actor} ${entry.what} · ${entry.count}`;

    const time = document.createElement('span');
    time.className = 'hud-log-time';
    time.textContent = entry.stamp;

    row.appendChild(icon);
    row.appendChild(text);
    row.appendChild(time);
    return row;
  }

  /// Closes the log and hands the site back exactly as it was left.
  closeLog() {
    if (!this.logOpen) return;
    this.logOpen = false;
    this.logScreen?.element.remove();
    this.logScreen = null;
    this.audio.tick();
    haptic('tick');
    this.hudTimer = 0;
  }

  // --- the mission ------------------------------------------------------

  /// Opens the mission over the paused site: the map the player draws the
  /// convoy's road on, and the buttons that start or abandon it.
  openMission() {
    if (this.menuOpen || this.missionOpen || this.planOpen || this.logOpen || this.workshopOpen) return;
    if (this.missionOpen || this.planOpen || this.logOpen || this.workshopOpen) return;

    this.missionOpen = true;
    // The valley is drawn again for this opening, as the site now stands.
    this.mapGround = null;
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
    this.keys.clear();
    this.held.forward = false;
    this.held.back = false;
    this.held.left = false;
    this.held.right = false;
    this.audio.setEngine(0, true);
    this.audio.setRain(0);
    this.audio.setPush(0);
    this.audio.tick();
    haptic('tick');

    const overlay = document.createElement('div');
    overlay.className = 'hud-mission';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Mission');

    const card = document.createElement('div');
    card.className = 'hud-mission-card';
    overlay.appendChild(card);

    const head = document.createElement('div');
    head.className = 'hud-mission-head';
    head.innerHTML = '<div class="hud-caption">Mission</div>';
    card.appendChild(head);

    const title = document.createElement('div');
    title.className = 'hud-mission-title';
    title.textContent = 'Haul road';
    card.appendChild(title);

    // The map takes the road as it is drawn, so the way the convoy will take
    // is the player's own rather than one laid out for them.
    const map = document.createElement('div');
    map.className = 'hud-mission-map';
    map.innerHTML =
      '<svg class="hud-mission-svg" viewBox="0 0 300 300" preserveAspectRatio="none" aria-hidden="true">' +
      this.missionMapMarkup() +
      '<polyline class="hud-mission-drawn" points=""/>' +
      '<circle class="hud-mission-mark" cx="150" cy="150" r="6" display="none"/>' +
      '<circle class="hud-mission-end" cx="150" cy="150" r="5" display="none"/>' +
      '<text class="hud-mission-tag" x="150" y="150" text-anchor="middle" display="none">TRANSPORT</text>' +
      '</svg>' +
      '<div class="hud-mission-hint">Drag across the map to draw the convoy\'s road</div>';
    // The valley itself under the drawing, as the site now stands.
    this.layMapGround(map);
    card.appendChild(map);

    const track = document.createElement('div');
    track.className = 'hud-mission-bar';
    const fill = document.createElement('div');
    fill.className = 'hud-mission-fill';
    track.appendChild(fill);
    card.appendChild(track);

    const route = document.createElement('div');
    route.className = 'hud-mission-route';
    card.appendChild(route);

    const status = document.createElement('div');
    status.className = 'hud-mission-status';
    card.appendChild(status);

    const actions = document.createElement('div');
    actions.className = 'hud-mission-actions';
    card.appendChild(actions);

    const actionStyle = {
      position: 'static',
      width: '52px',
      height: '48px',
      backgroundColor: 'rgba(240,192,74,0.18)',
      border: '1px solid rgba(240,192,74,0.65)',
      backgroundSize: '40%'
    };
    const quietStyle = {
      ...actionStyle,
      backgroundColor: 'rgba(255,255,255,0.06)',
      border: '1px solid rgba(255,255,255,0.2)'
    };

    const startButton = addButton({
      icon: 'play',
      label: 'Start the mission',
      onPress: () => this.startMission(),
      style: actionStyle
    });
    actions.appendChild(startButton);

    const drawButton = addButton({
      icon: 'pencil',
      label: 'Draw the road again',
      onPress: () => this.clearMissionRoute(),
      style: quietStyle
    });
    actions.appendChild(drawButton);

    const abandonButton = addButton({
      icon: 'flag-off',
      label: 'Abandon the mission',
      onPress: () => this.abandonMission(),
      style: quietStyle
    });
    actions.appendChild(abandonButton);

    document.body.appendChild(overlay);

    const closeButton = addButton({
      icon: 'x',
      label: 'Close the mission',
      onPress: () => this.closeMission(),
      style: {
        position: 'absolute',
        right: '10px',
        top: '10px',
        width: '34px',
        height: '34px',
        backgroundColor: 'rgba(255,255,255,0.08)',
        border: '1px solid rgba(255,255,255,0.22)',
        backgroundSize: '58%'
      }
    });
    card.appendChild(closeButton);

    this.missionScreen = {
      element: overlay,
      map,
      drawn: map.querySelector('.hud-mission-drawn'),
      hint: map.querySelector('.hud-mission-hint'),
      mark: map.querySelector('.hud-mission-mark'),
      end: map.querySelector('.hud-mission-end'),
      tag: map.querySelector('.hud-mission-tag'),
      fill,
      route,
      status,
      start: startButton,
      draw: drawButton,
      abandon: abandonButton
    };

    this.bindMissionMap(map);
    this.refreshMissionScreen();
  }

  /// Closes the mission and hands the site back exactly as it was left.
  closeMission() {
    if (!this.missionOpen) return;
    this.missionOpen = false;
    this.missionScreen?.element.remove();
    this.missionScreen = null;
    this.audio.tick();
    haptic('tick');
    this.hudTimer = 0;
  }

  /// Starts the mission: the transport waits at the start of the road the
  /// player drew while it is paved, then drives its load to the end of it.
  startMission() {
    const mission = this.mission;
    if (mission.active || mission.done) return;
    if (mission.route.length < 2) {
      this.toast('Draw the road on the map first.');
      this.hudTimer = 0;
      return;
    }

    mission.active = true;
    mission.progress = this.missionProgress();
    mission.timer = 0.25;

    this.closeMission();
    this.audio.chime();
    haptic('clear');
    this.toast('Road mission on — pave the line you drew.');
    this.refreshMission();
    this.hudTimer = 0;
  }

  /// Gives the mission up: the transport backs to the start of the road, and
  /// the road it was waiting for is left as it stands.
  abandonMission() {
    const mission = this.mission;
    if (!mission.active || mission.done) return;

    mission.active = false;
    mission.running = false;
    mission.progress = 0;
    mission.distance = 0;
    const first = mission.route[0];
    if (first) {
      mission.x = first.x;
      mission.z = first.z;
    }

    this.audio.tick();
    haptic('tick');
    this.toast('Mission abandoned — the transport is back at the start.');
    this.refreshMissionScreen();
    this.refreshMission();
    this.hudTimer = 0;
  }

  /// How much of the road the player drew is paved: the share of the samples
  /// along it that carry a mat.
  missionProgress() {
    const route = this.mission.route;
    let paved = 0;
    let total = 0;

    for (let i = 0; i < route.length - 1; i++) {
      const from = route[i];
      const to = route[i + 1];
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      if (length < 0.001) continue;

      const count = Math.max(1, Math.round(length / 3));
      for (let step = 0; step < count; step++) {
        const t = (step + 0.5) / count;
        const x = mix(from.x, to.x, t);
        const z = mix(from.z, to.z, t);
        if (this.terrain.pavedAt(x, z) > 0.45) paved += 1;
        total += 1;
      }
    }

    return total > 0 ? paved / total : 0;
  }

  /// How long the road the player drew is, in metres.
  routeLength() {
    const route = this.mission.route;
    let length = 0;
    for (let i = 0; i < route.length - 1; i++) {
      length += Math.hypot(route[i + 1].x - route[i].x, route[i + 1].z - route[i].z);
    }
    return length;
  }

  /// The point `distance` metres along the drawn road, written into the
  /// mission's x and z, with the heading of the stretch it is on.
  routePoint(distance) {
    const mission = this.mission;
    const route = mission.route;
    let left = distance;

    for (let i = 0; i < route.length - 1; i++) {
      const from = route[i];
      const to = route[i + 1];
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.001) continue;

      if (left <= length) {
        const t = left / length;
        mission.x = from.x + dx * t;
        mission.z = from.z + dz * t;
        mission.heading = Math.atan2(dx, dz);
        return;
      }
      left -= length;
    }

    const last = route[route.length - 1];
    if (last) {
      mission.x = last.x;
      mission.z = last.z;
    }
  }

  /// The transport takes the new road once it is paved the whole way, and its
  /// load is banked on the pad when it reaches point two.
  updateMission(dt) {
    const mission = this.mission;
    if (!mission.transport) return;

    if (mission.running) {
      mission.distance = Math.min(mission.length, mission.distance + 7.5 * dt);
      this.routePoint(mission.distance);

      if (mission.distance >= mission.length) {
        mission.running = false;
        mission.done = true;
        mission.progress = 1;

        this.world.deliverLoad();
        // The load is banked on the pad: the workshop can spend it on the
        // fleet as well as counting it in the site's tally.
        this.bank += 1;
        this.recordWork('loads', 'Haul transport', 'drove a load over the new road');
        this.audio.chime();
        haptic('clear');
        this.toast('The transport reached the end of the road — its load is banked on the pad.');
        this.refreshMissionScreen();
        this.refreshMission();
        this.hudTimer = 0;
      }
    }

    // Waiting at the start of the road, the transport keeps an eye on it: once
    // it is paved the whole way, it sets off.
    if (mission.active && !mission.done && !mission.running) {
      mission.timer -= dt;
      if (mission.timer <= 0) {
        mission.timer = 0.25;
        mission.progress = this.missionProgress();

        if (mission.progress >= 0.92) {
          mission.running = true;
          this.audio.chime();
          haptic('clear');
          this.toast('The road is made — the transport is on its way.');
          this.hudTimer = 0;
        }

        this.refreshMissionScreen();
        this.refreshMission();
      }
    }

    const ground = this.terrain.heightAt(mission.x, mission.z);
    mission.transport.position.set(mission.x, ground, mission.z);
    mission.transport.rotation.y = mission.heading;
    if (mission.shadow) this.placeShadow(mission.shadow, mission.x, mission.z, mission.heading);
  }

  /// The mission's readout in the HUD: shown once it is started, with the
  /// share of the road that is paved.
  refreshMission() {
    if (!this.missionPanel) return;
    const mission = this.mission;
    // The readout stays on screen before a mission is set as well, so the way
    // into the mission is in the same place whether one is running or not.
    const percent = Math.round(mission.progress * 100);
    if (!mission.active && !mission.done) {
      this.missionValue.textContent = 'Tap to plan a haul road';
      this.missionFill.style.width = '0%';
      return;
    }

    if (mission.done) this.missionValue.textContent = 'Delivered · the road\'s end';
    else if (mission.running) this.missionValue.textContent = 'Transport on the road';
    else this.missionValue.textContent = `Road ${percent}% · transport waiting`;
    this.missionFill.style.width = `${percent}%`;
  }

  /// The mission screen's own numbers, so the card reads while it is open.
  refreshMissionScreen() {
    const screen = this.missionScreen;
    if (!screen) return;
    const mission = this.mission;
    const route = mission.route;
    const drawn = route.length >= 2;
    const first = route[0];
    const last = route[route.length - 1];

    screen.drawn.setAttribute('points', this.routePointsMarkup());
    screen.fill.style.width = `${Math.round(mission.progress * 100)}%`;

    // The transport's start is marked on the map, so where the convoy sets
    // off from is never a guess.
    const mapX = (x) => x + 150;
    const mapY = (z) => 150 - z;
    for (const mark of [screen.mark, screen.end]) {
      mark.setAttribute('display', drawn ? 'inline' : 'none');
    }
    screen.tag.setAttribute('display', drawn ? 'inline' : 'none');
    if (drawn) {
      screen.mark.setAttribute('cx', mapX(first.x));
      screen.mark.setAttribute('cy', mapY(first.z));
      screen.end.setAttribute('cx', mapX(last.x));
      screen.end.setAttribute('cy', mapY(last.z));
      screen.tag.setAttribute('x', mapX(first.x));
      screen.tag.setAttribute('y', mapY(first.z) - 12);
    }

    if (drawn) {
      screen.route.textContent = `Your road · ${Math.round(this.routeLength())} m · the transport waits at the start`;
    } else {
      screen.route.textContent = 'No road yet — draw the convoy\'s way on the map';
    }

    if (mission.done) screen.status.textContent = 'Completed · a load banked on the pad';
    else if (mission.running) screen.status.textContent = 'The transport is on the road you drew';
    else if (mission.active) {
      screen.status.textContent = `Road ${Math.round(mission.progress * 100)}% paved`;
    } else if (drawn) screen.status.textContent = 'Ready · press play to send the transport';
    else screen.status.textContent = 'Draw the road, then press play';

    screen.start.style.display = mission.active || mission.done ? 'none' : 'block';
    screen.start.disabled = !drawn;
    // A road drawn after a delivery is a new one, so the map stays open to
    // the player between runs.
    screen.draw.style.display = mission.active ? 'none' : 'block';
    screen.abandon.style.display = mission.active && !mission.done ? 'block' : 'none';
  }

  /// The mission's map takes the road as it is drawn: a press starts a new
  /// line, a drag adds to it, and letting go lays the road on the site.
  bindMissionMap(map) {
    const mission = this.mission;

    const toWorld = (event) => {
      const rect = map.getBoundingClientRect();
      return {
        x: clamp(((event.clientX - rect.left) / rect.width) * 300 - 150, -142, 142),
        z: clamp(150 - ((event.clientY - rect.top) / rect.height) * 300, -142, 142)
      };
    };

    map.addEventListener('pointerdown', (event) => {
      if (mission.active || mission.done) return;
      event.preventDefault();
      // A pointer the browser has already let go cannot be captured, and the
      // drag still draws the road without it.
      try {
        map.setPointerCapture(event.pointerId);
      } catch {
        // The drag goes on without the capture.
      }

      mission.drawing = true;
      mission.route = [toWorld(event)];
      this.missionScreen.hint.textContent = 'Keep drawing the road';
      this.refreshMissionScreen();
    });

    map.addEventListener('pointermove', (event) => {
      if (!mission.drawing) return;
      const point = toWorld(event);
      const last = mission.route[mission.route.length - 1];
      if (last && Math.hypot(point.x - last.x, point.z - last.z) < 5) return;
      mission.route.push(point);
      this.refreshMissionScreen();
    });

    const finish = () => {
      if (!mission.drawing) return;
      mission.drawing = false;

      const length = this.routeLength();
      if (mission.route.length < 2 || length < 30) {
        mission.route = [];
        this.missionScreen.hint.textContent = 'Drag across the map to draw the road';
        this.toast('Draw a longer road — at least 30 metres across the site.');
        haptic('impact');
        this.refreshMissionScreen();
        return;
      }

      this.layMissionRoute();
    };
    map.addEventListener('pointerup', finish);
    map.addEventListener('pointercancel', finish);
  }

  /// The drawn route as SVG points on the mission's map.
  routePointsMarkup() {
    return this.mission.route.map((point) => `${point.x + 150},${150 - point.z}`).join(' ');
  }

  /// The route the player drew is laid on the site: the transport appears at
  /// its start, with a pair of posts at either end of the road, so where the
  /// convoy sets off from is marked on the ground too.
  layMissionRoute() {
    const mission = this.mission;
    const route = mission.route;

    if (mission.routeGroup) this.dropMissionGroup(mission.routeGroup);
    mission.routeGroup = this.world.buildRoute(route);

    mission.length = this.routeLength();
    mission.distance = 0;
    mission.progress = 0;
    mission.x = route[0].x;
    mission.z = route[0].z;
    mission.heading = Math.atan2(route[1].x - route[0].x, route[1].z - route[0].z);

    // A drawn road is a new mission: the transport takes it from the start.
    mission.active = false;
    mission.done = false;
    mission.running = false;
    mission.transport.visible = true;
    mission.shadow.visible = true;

    this.audio.chime();
    haptic('clear');
    this.toast(`Road drawn — ${Math.round(mission.length)} m for the transport.`);
    this.missionScreen.hint.textContent = 'Drag across the map to draw a new road';
    this.refreshMissionScreen();
    this.refreshMission();
    this.hudTimer = 0;
  }

  /// Clears the route so the player can draw it again from the start.
  clearMissionRoute() {
    const mission = this.mission;
    if (mission.active || mission.done) return;

    mission.route = [];
    mission.distance = 0;
    mission.length = 0;
    mission.progress = 0;
    if (mission.routeGroup) this.dropMissionGroup(mission.routeGroup);
    mission.routeGroup = null;
    mission.transport.visible = false;
    mission.shadow.visible = false;

    this.audio.tick();
    haptic('tick');
    this.missionScreen.hint.textContent = 'Drag across the map to draw the road';
    this.refreshMissionScreen();
    this.refreshMission();
    this.hudTimer = 0;
  }

  /// Takes the road the player redrew off the site and frees what it held.
  dropMissionGroup(group) {
    if (!group) return;
    this.root.remove(group);
    group.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material?.dispose) object.material.dispose();
    });
  }

  /// The valley from above, drawn from the ground itself: the terrain's own
  /// colours under a light from the north-west, so the hills, the woods, the
  /// road the asphalt truck laid, the scars of the work and the heaps all read
  /// — and the water standing at the river's level, so the coast and the flood
  /// are the ones on the site right now rather than a shape drawn for them.
  /// It is a sheet once per opening: the plan and the mission share it.
  mapGroundImage() {
    if (this.mapGround) return this.mapGround;

    const heights = this.terrain.heights;
    const colors = this.terrain.colors;
    // The height field is a square grid, one height per vertex.
    const size = Math.round(Math.sqrt(heights.length));
    const last = size - 1;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    const data = image.data;

    // Linear colours become what the screen shows, looked up rather than
    // worked out per pixel: a map has a hundred and sixty thousand of them.
    const screen = new Uint8Array(1024);
    for (let i = 0; i < 1024; i++) {
      const v = i / 1023;
      const shown = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      screen[i] = Math.round(255 * clamp(shown, 0, 1));
    }

    // The light the ground is drawn under, from over the north-west shoulder.
    const lightX = -0.52;
    const lightY = 0.78;
    const lightZ = -0.35;

    // Water in its own colours rather than the ground's: pale blue in the
    // shallows, the deep blue of the sea out beyond the shore.
    const level = this.river.level;
    const shoreR = 0.42;
    const shoreG = 0.66;
    const shoreB = 0.76;
    const deepR = 0.153;
    const deepG = 0.365;
    const deepB = 0.518;

    for (let row = 0; row < size; row++) {
      // The map runs north up the sheet, so its first row is the far side of
      // the island: the grid is read from its bottom.
      const j = last - row;
      const line = j * size;
      const out = row * size * 4;

      for (let i = 0; i < size; i++) {
        const k = line + i;
        const o = out + i * 4;
        const depth = level - heights[k];

        if (depth > 0) {
          // Still water reads as one colour a little way out from the bank,
          // with a pale rim along the edge, so a shallow ford is not a stripe
          // across the river.
          const deep = clamp(depth / 1.4, 0, 1);
          data[o] = Math.round((shoreR + (deepR - shoreR) * deep) * 255);
          data[o + 1] = Math.round((shoreG + (deepG - shoreG) * deep) * 255);
          data[o + 2] = Math.round((shoreB + (deepB - shoreB) * deep) * 255);
          data[o + 3] = 255;
          continue;
        }

        // The slope of the ground, lit from the north-west: a face turned
        // toward the light reads bright and one turned away reads dark.
        const hL = heights[line + Math.max(0, i - 1)];
        const hR = heights[line + Math.min(last, i + 1)];
        const hU = heights[Math.max(0, j - 1) * size + i];
        const hD = heights[Math.min(last, j + 1) * size + i];
        const nx = (hL - hR) * 0.5;
        const nz = (hU - hD) * 0.5;
        const lit = (nx * lightX + lightY + nz * lightZ) / Math.sqrt(nx * nx + 1 + nz * nz);
        const shade = clamp(0.76 + lit * 0.44, 0.52, 1.28);

        const c = k * 3;
        data[o] = screen[Math.round(clamp(colors[c] * shade, 0, 1) * 1023)];
        data[o + 1] = screen[Math.round(clamp(colors[c + 1] * shade, 0, 1) * 1023)];
        data[o + 2] = screen[Math.round(clamp(colors[c + 2] * shade, 0, 1) * 1023)];
        data[o + 3] = 255;
      }
    }

    ctx.putImageData(image, 0, 0);
    this.mapGround = canvas.toDataURL('image/png');
    return this.mapGround;
  }

  /// Puts the valley's own picture behind a map, kept square in its box so the
  /// island is the shape it is on the ground rather than stretched to the
  /// panel. The sea showing either side is the map's own.
  layMapGround(map) {
    map.style.backgroundImage = `url(${this.mapGroundImage()})`;
    map.style.backgroundSize = 'contain';
    map.style.backgroundPosition = 'center';
    map.style.backgroundRepeat = 'no-repeat';
  }

  /// The mission's map: the valley from above in map units (x + 150 across,
  /// 150 - z down), with the working areas named and the machines on it, so
  /// the convoy's road can be drawn across the ground it will run over.
  missionMapMarkup() {
    const mapX = (x) => x + 150;
    const mapY = (z) => 150 - z;
    const label = (x, z, text) =>
      `<text x="${mapX(x)}" y="${mapY(z)}" fill="#141a1e" stroke="#d8c49a" stroke-width="2.4" ` +
      'paint-order="stroke" font-size="9" font-weight="700" letter-spacing="0.1em" ' +
      'text-anchor="middle" font-family="system-ui, sans-serif">' +
      text +
      '</text>';

    let machines = '';
    for (let i = 0; i < this.machines.length; i++) {
      const machine = this.machines[i];
      machines +=
        `<circle cx="${mapX(machine.x)}" cy="${mapY(machine.z)}" r="2.8" ` +
        `fill="${MACHINE_COLOURS[i]}" stroke="#ffffff" stroke-width="0.9"/>`;
    }

    return (
      // The quarry pit, with its three cone heaps around it.
      `<circle cx="${mapX(QUARRY_X)}" cy="${mapY(QUARRY_Z)}" r="9" fill="#8a8478" stroke="#3a352c" stroke-width="1.4"/>` +
      `<circle cx="${mapX(QUARRY_X - 5)}" cy="${mapY(QUARRY_Z + 4)}" r="2.4" fill="#cfc8b8"/>` +
      `<circle cx="${mapX(QUARRY_X + 5)}" cy="${mapY(QUARRY_Z + 2)}" r="2.4" fill="#cfc8b8"/>` +
      `<circle cx="${mapX(QUARRY_X)}" cy="${mapY(QUARRY_Z - 5)}" r="2.4" fill="#cfc8b8"/>` +
      // The vehicle spawn, the material depot and the haul pad.
      `<rect x="${mapX(SPAWN_X - 13)}" y="${mapY(SPAWN_Z + 11)}" width="26" height="22" ` +
      'fill="#4a4f55" stroke="#f0c04a" stroke-width="1.6"/>' +
      `<rect x="${mapX(DEPOT_X - 12)}" y="${mapY(DEPOT_Z + 10)}" width="24" height="20" ` +
      'fill="#8f8a7c" stroke="#f0c04a" stroke-width="1.6"/>' +
      `<rect x="${mapX(PAD_X) - 5}" y="${mapY(PAD_Z) - 5}" width="10" height="10" ` +
      'fill="#f0c04a" stroke="#3a2f14" stroke-width="1.2"/>' +
      label(SPAWN_X, SPAWN_Z - 18, 'SPAWN') +
      label(DEPOT_X, DEPOT_Z + 22, 'DEPOT') +
      label(QUARRY_X, QUARRY_Z - 24, 'QUARRY') +
      machines
    );
  }

  /// The plan's drawing: the valley from above, with the ground's own picture
  /// — the coast, the water, the woods, the road the asphalt truck laid and
  /// the scars of the work — under the working areas, the quarry, the workshop
  /// and the machines. The island keeps the shape it has on the ground instead
  /// of stretching to the panel, and only the machine being driven is named,
  /// so the plan stays readable however many machines stand on it.
  planMapMarkup() {
    const mapX = (x) => x + 150;
    const mapY = (z) => 150 - z;

    // The little town on the low bank: a cluster of roofs, drawn wet after a
    // flood the sand dam did not hold.
    let town = '';
    if (this.world.town) {
      const flooded = this.watch.state === 'flooded';
      for (const house of this.world.town.houses) {
        const x = mapX(house.x);
        const y = mapY(house.z);
        town +=
          `<path d="M${x - 3.4} ${y + 1.2}L${x} ${y - 2.2}L${x + 3.4} ${y + 1.2}Z" ` +
          `fill="${flooded ? '#5b5a63' : '#a4593f'}" stroke="#4a2c22" stroke-width="1"/>`;
      }
      town +=
        `<text class="hud-plan-label" x="${mapX(this.world.town.x)}" ` +
        `y="${mapY(this.world.town.z) + 12}" text-anchor="middle">Town</text>`;
    }

    let machines = '';
    for (let i = 0; i < this.machines.length; i++) {
      const machine = this.machines[i];
      const x = mapX(machine.x);
      const y = mapY(machine.z);
      const active = i === this.active;

      if (active) {
        machines +=
          `<circle class="hud-plan-ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7.6"/>`;
      }
      machines +=
        `<circle class="hud-plan-machine" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" ` +
        `r="${active ? 4.4 : 3.2}" fill="${MACHINE_COLOURS[i]}"/>`;

      if (!active) continue;

      // Named on a dark chip beside its dot, and on the other side of it near
      // the map's east edge, so the name reads over the ground and never
      // runs off the sheet.
      const flip = x > 232;
      const width = machine.name.length * 5.2 + 9;
      machines +=
        '<g class="hud-plan-name">' +
        `<rect x="${(flip ? x - 9 - width : x + 9).toFixed(1)}" y="${(y - 6.5).toFixed(1)}" ` +
        `width="${width.toFixed(1)}" height="13" rx="6.5"/>` +
        `<text x="${(flip ? x - 13 : x + 13).toFixed(1)}" y="${(y + 3.4).toFixed(1)}" ` +
        `text-anchor="${flip ? 'end' : 'start'}">` +
        machine.name +
        '</text></g>';
    }

    return (
      '<svg class="hud-plan-svg" viewBox="0 0 300 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
      // A dam of sand in the river: a bar across the channel where the
      // player has closed it, and a fainter one while it is still being
      // built, so the plan shows the site as it now is.
      (this.dam.bankAt > -1
        ? `<line x1="${mapX(this.dam.x)}" y1="${mapY(riverZAt(this.dam.x) - riverHalfAt(this.dam.x) - 2)}" ` +
          `x2="${mapX(this.dam.x)}" y2="${mapY(riverZAt(this.dam.x) + riverHalfAt(this.dam.x) + 2)}" ` +
          `stroke="#d8c49a" stroke-width="${this.dam.holding ? 9 : 6}" ` +
          `stroke-opacity="${this.dam.holding ? 1 : 0.45}" stroke-linecap="round"/>`
        : '') +
      // The main building area: a dashed outline on the open sand.
      `<rect x="${mapX(BUILD_X - 30)}" y="${mapY(BUILD_Z + 26)}" width="60" height="52" ` +
      'fill="none" stroke="#e8eadf" stroke-width="1.6" stroke-dasharray="5 4" stroke-opacity="0.7"/>' +
      // The vehicle spawn, the material depot and the haul pad.
      `<rect x="${mapX(SPAWN_X - 13)}" y="${mapY(SPAWN_Z + 11)}" width="26" height="22" ` +
      'fill="#4a4f55" fill-opacity="0.55" stroke="#f0c04a" stroke-width="1.6"/>' +
      `<rect x="${mapX(DEPOT_X - 12)}" y="${mapY(DEPOT_Z + 10)}" width="24" height="20" ` +
      'fill="#8f8a7c" fill-opacity="0.55" stroke="#f0c04a" stroke-width="1.6"/>' +
      `<rect x="${mapX(PAD_X) - 5}" y="${mapY(PAD_Z) - 5}" width="10" height="10" ` +
      'fill="#f0c04a" stroke="#3a2f14" stroke-width="1.2"/>' +
      // The workshop bay beside the depot.
      `<rect x="${mapX(WORKSHOP_X) - 4}" y="${mapY(WORKSHOP_Z) - 4}" width="8" height="8" ` +
      'fill="#6b5a44" stroke="#e8a94a" stroke-width="1.2"/>' +
      // The quarry pit, with its three cone heaps around it.
      `<circle cx="${mapX(QUARRY_X)}" cy="${mapY(QUARRY_Z)}" r="9" fill="#8a8478" ` +
      'fill-opacity="0.8" stroke="#3a352c" stroke-width="1.4"/>' +
      `<circle cx="${mapX(QUARRY_X - 5)}" cy="${mapY(QUARRY_Z + 4)}" r="2.4" fill="#cfc8b8"/>` +
      `<circle cx="${mapX(QUARRY_X + 5)}" cy="${mapY(QUARRY_Z + 2)}" r="2.4" fill="#cfc8b8"/>` +
      `<circle cx="${mapX(QUARRY_X)}" cy="${mapY(QUARRY_Z - 5)}" r="2.4" fill="#cfc8b8"/>` +
      town +
      machines +
      // North is up the sheet, and the bar is a hundred metres of ground.
      '<g class="hud-plan-north">' +
      '<path d="M288 31 L288 14 M283 19 L288 14 L293 19"/>' +
      '<text x="288" y="41" text-anchor="middle">N</text>' +
      '</g>' +
      '<path class="hud-plan-scale" d="M14 287 L114 287"/>' +
      '<text class="hud-plan-meter" x="14" y="282">100 m</text>' +
      '</svg>'
    );
  }

  // --- the workshop -----------------------------------------------------

  /// Opens the workshop over the paused site: the loads banked on the pad and
  /// one row for each machine whose upgrade they can buy.
  openWorkshop() {
    if (this.menuOpen || this.workshopOpen || this.planOpen || this.logOpen || this.missionOpen) return;
    if (this.workshopOpen || this.planOpen || this.logOpen || this.missionOpen) return;

    this.workshopOpen = true;
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
    this.keys.clear();
    this.held.forward = false;
    this.held.back = false;
    this.held.left = false;
    this.held.right = false;
    this.audio.setEngine(0, true);
    this.audio.setRain(0);
    this.audio.setPush(0);
    this.audio.tick();
    haptic('tick');

    const overlay = document.createElement('div');
    overlay.className = 'hud-workshop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Workshop');

    const card = document.createElement('div');
    card.className = 'hud-workshop-card';
    overlay.appendChild(card);

    const head = document.createElement('div');
    head.className = 'hud-workshop-head';
    head.innerHTML = '<div class="hud-caption">Workshop</div>';
    card.appendChild(head);

    const chip = document.createElement('div');
    chip.className = 'hud-workshop-chip';
    head.appendChild(chip);

    const list = document.createElement('div');
    list.className = 'hud-workshop-list';
    card.appendChild(list);

    const note = document.createElement('div');
    note.className = 'hud-workshop-note';
    card.appendChild(note);

    // On the body rather than in #hud, so it covers every readout and
    // control instead of being clipped by the layer's safe-area padding.
    document.body.appendChild(overlay);

    const closeButton = addButton({
      icon: 'x',
      label: 'Close the workshop',
      onPress: () => this.closeWorkshop(),
      style: {
        position: 'absolute',
        right: '10px',
        top: '10px',
        width: '34px',
        height: '34px',
        backgroundColor: 'rgba(255,255,255,0.08)',
        border: '1px solid rgba(255,255,255,0.22)',
        backgroundSize: '58%'
      }
    });
    card.appendChild(closeButton);

    this.workshopScreen = { element: overlay, list, chip, note };
    this.refreshWorkshop();
  }

  /// Closes the workshop and hands the site back exactly as it was left.
  closeWorkshop() {
    if (!this.workshopOpen) return;
    this.workshopOpen = false;
    this.workshopScreen?.element.remove();
    this.workshopScreen = null;
    this.audio.tick();
    haptic('tick');
    this.hudTimer = 0;
  }

  /// Fills the workshop's rows and its chip: what each machine's upgrade
  /// would change, what it costs, and whether the loads banked can pay for it.
  refreshWorkshop() {
    const screen = this.workshopScreen;
    if (!screen) return;

    screen.chip.textContent = `${this.bank} load${this.bank === 1 ? '' : 's'} banked`;
    screen.list.replaceChildren();

    for (const upgrade of WORKSHOP_UPGRADES) {
      const index = this.machines.findIndex((machine) => machine.type === upgrade.type);
      const row = document.createElement('div');
      row.className = 'hud-workshop-row';

      const dot = document.createElement('span');
      dot.className = 'hud-workshop-dot';
      dot.style.backgroundColor = MACHINE_COLOURS[index] ?? '#f0c04a';

      const name = document.createElement('span');
      name.className = 'hud-workshop-name';
      name.textContent = upgrade.name;

      const text = document.createElement('span');
      text.className = 'hud-workshop-text';
      text.textContent = `${upgrade.title} — ${upgrade.change}`;

      const fitted = !!this.upgrades[upgrade.type];
      const price = document.createElement('button');
      price.type = 'button';
      price.className = 'hud-workshop-price';
      price.disabled = fitted || this.bank < upgrade.price;
      price.textContent = fitted ? 'Fitted' : `${upgrade.price} loads`;
      price.setAttribute(
        'aria-label',
        fitted
          ? `The ${upgrade.name.toLowerCase()} is already upgraded`
          : `Upgrade the ${upgrade.name.toLowerCase()} for ${upgrade.price} loads`
      );
      if (fitted) price.classList.add('fitted');
      else if (this.bank < upgrade.price) price.classList.add('short');
      price.addEventListener('click', () => this.fitUpgrade(upgrade.type));

      row.appendChild(dot);
      row.appendChild(name);
      row.appendChild(text);
      row.appendChild(price);
      screen.list.appendChild(row);
    }

    // The footer: what the upgrade of the machine being driven would change,
    // or what it does once it has been fitted.
    const active = this.machines[this.active];
    const upgrade = WORKSHOP_UPGRADES.find((entry) => entry.type === active.type);
    if (!upgrade) {
      screen.note.textContent = `The ${active.name.toLowerCase()} has no workshop upgrade.`;
    } else if (this.upgrades[upgrade.type]) {
      screen.note.textContent = `Fitted to the ${active.name.toLowerCase()}: ${upgrade.change}.`;
    } else {
      screen.note.textContent =
        `Driving the ${active.name.toLowerCase()}: ${upgrade.title} would give it ${upgrade.change}.`;
    }
  }

  /// Spends the loads banked on the pad on a machine's upgrade: the price
  /// comes off the bank, and the machine's real numbers change at once.
  fitUpgrade(type) {
    const upgrade = WORKSHOP_UPGRADES.find((entry) => entry.type === type);
    if (!upgrade || this.upgrades[type] || this.bank < upgrade.price) return;

    this.bank -= upgrade.price;
    this.upgrades[type] = true;
    this.applyUpgrade(type);

    this.audio.chime();
    haptic('clear');
    this.toast(`${upgrade.name} upgraded — ${upgrade.change}.`);
    this.refreshWorkshop();
    this.hudTimer = 0;
  }

  /// Fits a workshop upgrade to the machine itself: its real numbers change,
  /// and the part it works with grows on the model, so the bigger bucket, the
  /// deeper blade, the taller bed and the wider drum show when it works.
  applyUpgrade(type) {
    if (type === 'excavator') {
      this.bucketVolume = 2.1;
      const bucket = this.excavator.arm?.bucket;
      if (bucket) bucket.scale.setScalar(1.12);
      return;
    }

    if (type === 'dozer') {
      this.dozer.bladeBite = 1.45;
      if (this.dozer.blade) this.dozer.blade.scale.y = 1.16;
      return;
    }

    if (type === 'truck') {
      this.truck.haulVolume = 12;
      const body = this.truck.group.userData.body;
      if (body) body.scale.y = 1.18;
      return;
    }

    if (type === 'roller') {
      this.roller.drumWidth = 2.5;
      const drum = this.roller.group.userData.drum;
      if (drum) drum.scale.x = 1.26;
    }
  }

  // --- input -----------------------------------------------------------

  bindInput() {
    this.onKeyDown = (event) => {
      const driving = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
      // A screen has the sandbox stopped, so Space presses the button it is
      // on rather than working the machine underneath.
      const screenOpen =
        this.menuOpen || this.planOpen || this.logOpen || this.missionOpen || this.workshopOpen;
      if (!screenOpen && driving.includes(event.code)) event.preventDefault();
      if (event.repeat) return;
      this.keys.add(event.code);

      // A screen has the site frozen: Escape or its own key closes it, and
      // nothing else reaches the sandbox underneath.
      if (this.workshopOpen) {
        if (event.code === 'Escape' || event.code === 'KeyG') this.closeWorkshop();
        return;
      }

      if (this.missionOpen) {
        if (event.code === 'Escape' || event.code === 'KeyT') this.closeMission();
        return;
      }

      if (this.logOpen) {
        if (event.code === 'Escape' || event.code === 'KeyB') this.closeLog();
        return;
      }

      if (this.menuOpen) {
        if (event.code === 'Escape' || event.code === 'KeyO') this.closeMenu();
        return;
      }

      if (this.planOpen) {
        if (event.code === 'Escape' || event.code === 'KeyV') this.closePlan();
        return;
      }

      if (event.code === 'KeyO') this.openMenu();
      else if (event.code === 'KeyV') this.openPlan();
      else if (event.code === 'KeyB') this.openLog();
      else if (event.code === 'KeyT') this.openMission();
      else if (event.code === 'KeyG') this.openWorkshop();
      else if (event.code === 'Space') this.pressAction();
      else if (event.code === 'KeyQ') this.switchMachine();
      else if (event.code === 'Digit1') this.setMachine(0);
      else if (event.code === 'Digit2') this.setMachine(1);
      else if (event.code === 'Digit3') this.setMachine(2);
      else if (event.code === 'Digit4') this.setMachine(3);
      else if (event.code === 'Digit5') this.setMachine(4);
      else if (event.code === 'Digit6') this.setMachine(5);
      else if (event.code === 'Digit7') this.setMachine(6);
      else if (event.code === 'Digit8') this.setMachine(7);
      else if (event.code === 'Digit9') this.setMachine(8);
      else if (event.code === 'Digit0') this.setMachine(9);
      else if (event.code === 'KeyF') this.hookWinch();
      else if (event.code === 'KeyC') this.toggleWeatherCycle();
      else if (event.code === 'KeyN') this.toggleDayNight();
      else if (event.code === 'KeyM') this.toggleSound();
      else if (event.code === 'KeyR') this.game.start(GameScene);
      else if (event.code === 'KeyP' || event.code === 'Escape') this.togglePause();
    };

    this.onKeyUp = (event) => {
      this.keys.delete(event.code);
      if (event.code === 'Space') this.releaseAction();
      if (event.code === 'KeyF') this.dropWinch();
    };

    this.onBlur = () => {
      this.keys.clear();
      this.dropWinch();
      this.digging = false;
      this.paving = false;
      this.mulching = false;
      this.scooping = false;
      this.breaking = false;
      this.held.forward = false;
      this.held.back = false;
      this.held.left = false;
      this.held.right = false;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  /// Dragging the world, pinch and the wheel move the camera around the
  /// machine; every one of those gestures works with a mouse as it does with a
  /// finger.
  bindCameraInput() {
    this.canvas = this.game.renderer.domElement;

    this.onCanvasPointerDown = (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      this.canvas.setPointerCapture(event.pointerId);
      this.cameraPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (this.cameraPointers.size === 2) {
        const [a, b] = [...this.cameraPointers.values()];
        this.cam.pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
        this.cam.distanceStart = this.cam.distance;
      }

      this.cam.touchedAt = this.time;
    };

    this.onCanvasPointerMove = (event) => {
      const pointer = this.cameraPointers.get(event.pointerId);
      if (!pointer) return;

      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      this.cam.touchedAt = this.time;

      if (this.cameraPointers.size >= 2) {
        const [a, b] = [...this.cameraPointers.values()];
        const spread = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.cam.pinchStart > 0 && spread > 0) {
          this.cam.distance = clamp((this.cam.distanceStart * this.cam.pinchStart) / spread, 7, 34);
        }
        return;
      }

      this.cam.yaw -= dx * 0.006;
      this.cam.pitch = clamp(this.cam.pitch - dy * 0.004, 0.12, 1.25);
    };

    this.onCanvasPointerUp = (event) => {
      this.cameraPointers.delete(event.pointerId);
      if (this.cameraPointers.size < 2) this.cam.pinchStart = 0;
    };

    this.onCanvasWheel = (event) => {
      event.preventDefault();
      this.cam.distance = clamp(this.cam.distance * Math.exp(event.deltaY * 0.0012), 7, 34);
      this.cam.touchedAt = this.time;
    };

    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.addEventListener('pointerup', this.onCanvasPointerUp);
    this.canvas.addEventListener('pointercancel', this.onCanvasPointerUp);
    this.canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });
  }

  driveInput() {
    const key = (code) => this.keys.has(code);
    let forward = 0;
    if (key('KeyW') || key('ArrowUp') || this.held.forward) forward += 1;
    if (key('KeyS') || key('ArrowDown') || this.held.back) forward -= 1;

    let turn = 0;
    if (key('KeyA') || key('ArrowLeft') || this.held.left) turn += 1;
    if (key('KeyD') || key('ArrowRight') || this.held.right) turn -= 1;

    return { forward, turn };
  }

  // --- driving ---------------------------------------------------------

  drive(machine, dt) {
    const input = this.driveInput();

    // Mud under the tracks takes grip away: the machine winds up to speed
    // more slowly, and it brakes with less bite. Snow takes grip away even on
    // clean ground, so machines slide on it the way they do in mud.
    const mud = this.terrain.wetnessAt(machine.x, machine.z);
    const slick = Math.max(mud, this.weather.snow * 0.8);

    // Fresh asphalt is soft under the tyres until the drum has pressed it: a
    // machine creeps through the hot mat and leaves a little of itself in it.
    // Rolled asphalt is the firmest, fastest ground on the site.
    const paved = this.terrain.pavedAt(machine.x, machine.z);
    const packed = this.terrain.packedAt(machine.x, machine.z);
    const soft = paved * (1 - packed);

    // The deepest mud catches a machine: it settles to the axles over about a
    // second. Driving forward or steering digs it in deeper, while reversing
    // climbs it back out along its own ruts; firm ground sheds the mud too.
    const reversing = machine.speed < -0.1;
    if (mud > 0.75 && !reversing) {
      machine.bog = Math.min(1, machine.bog + dt / 1.1);
      if (machine.bog > 0.2 && (input.forward > 0 || input.turn !== 0)) {
        machine.bog = Math.min(1, machine.bog + dt * 0.25);
      }
    } else if (machine.bog > 0 && (reversing || mud < 0.6)) {
      machine.bog = Math.max(0, machine.bog - 0.5 * dt);
    }

    let target = 0;
    if (input.forward > 0) target = input.forward * machine.max;
    else if (input.forward < 0) target = input.forward * machine.reverseMax;

    const change = machine.accel * (1 - 0.55 * slick) * (1 + 0.15 * paved * packed) * dt;
    machine.speed += clamp(target - machine.speed, -change, change);

    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));

    // A dozer with its blade down samples the ground where the wave rides,
    // not where its nose is: the pile it is pushing leans back on it, and the
    // machine climbs the heap until the blade has taken all it can hold.
    const blading = machine.type === 'dozer' && machine.bladeDown;
    const reach = blading ? 4.2 : 2.5;
    const ahead = this.terrain.heightAt(machine.x + dir.x * reach, machine.z + dir.z * reach);
    const behind = this.terrain.heightAt(machine.x - dir.x * 2.5, machine.z - dir.z * 2.5);
    // Ground rising in front takes speed away from everything, but a dozer with
    // its blade down is pushing that ground: it shoulders through a heap
    // instead of being stopped by it, and one bending its blade into the dirt
    // leans on it rather than bouncing off it.
    const grade = blading ? 4.1 : 5.5;
    machine.speed -= ((ahead - behind) / 5) * grade * dt;
    // The pile riding the plate is weight on the machine: a full blade drags
    // it back the way a load in a truck would, so a deep cut is slow work and
    // the dozer picks its speed up again as the dirt spills off the ends.
    if (blading) {
      const load = clamp(
        machine.bladeLoad / (machine.bladeCapacity || BLADE_CAPACITY),
        0,
        1
      );
      machine.speed *= Math.pow(1 - 0.16 * load, dt);
    }
    machine.speed *= Math.pow(0.55, dt);
    // Hot, fresh asphalt drags at the tyres until the roller has been over it.
    if (soft > 0.02) machine.speed *= Math.pow(1 - 0.35 * soft, dt);
    machine.speed = clamp(machine.speed, -machine.reverseMax, machine.max);

    // Bogged down to the axles a machine only creeps, in either direction:
    // it has to work its way out rather than drive out.
    if (machine.bog > 0) {
      const creep = Math.max(0.4, machine.max * (1 - 0.94 * machine.bog));
      machine.speed = clamp(
        machine.speed,
        -Math.min(creep, machine.reverseMax),
        Math.min(creep, machine.max)
      );
    }

    const speedFactor = clamp(Math.abs(machine.speed) / 2.4, 0, 1);
    const rate = machine.turn * (0.34 + speedFactor * 0.66);
    const reverseFactor = machine.speed < -0.15 ? -1 : 1;
    machine.heading += input.turn * rate * dt * reverseFactor;

    // Recomputed after the turn, so the machine moves where it now points.
    dir.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));

    machine.x = clamp(machine.x + dir.x * machine.speed * dt, -142, 142);
    machine.z = clamp(machine.z + dir.z * machine.speed * dt, -142, 142);

    this.slideInMud(machine, input, slick, dt);

    this.collideWorld(machine);

    // The tracks churn the ground they roll over: drive the same stretch
    // again and again and the ruts deepen into mud.
    if (Math.abs(machine.speed) > 0.4 && this.time - this.trackAt > 0.1) {
      this.trackAt = this.time;
      const sideways = this.tmpRight.set(Math.cos(machine.heading), 0, -Math.sin(machine.heading));
      for (const side of [-0.9, 0.9]) {
        this.terrain.track(
          machine.x + sideways.x * side,
          machine.z + sideways.z * side,
          1.15,
          0.06
        );
      }
    }

    // A heatwave dries the ground to powder: a machine on the move lifts a
    // trail of dust even where it is not cutting anything.
    if (
      this.weather.heat > 0.3 &&
      Math.abs(machine.speed) > 1.2 &&
      this.time - this.heatDustAt > 0.45
    ) {
      this.heatDustAt = this.time;
      this.spawnDust(machine.x - dir.x * 1.6, machine.z - dir.z * 1.6, 0.8, 0);
    }

    // A machine stuck to its axles spins its tracks and flings wet clods out
    // behind it, so being bogged reads from the seat as well as from the view.
    if (
      machine.bog > 0.35 &&
      (input.forward !== 0 || input.turn !== 0) &&
      this.time - this.bogAt > 0.4
    ) {
      this.bogAt = this.time;
      const flingX = machine.x - dir.x * 1.4;
      const flingZ = machine.z - dir.z * 1.4;
      this.dirt.burst(flingX, flingZ, 2, { spread: 1.0, speed: 1.8, up: 2.0, wet: mud });
      this.spawnDust(flingX, flingZ, 0.7, mud);
      this.audio.crunch(0.6);
    }

    // In the river, or on a bank the flood has covered, a machine crawls and
    // throws up spray as it goes.
    const surface = this.terrain.heightAt(machine.x, machine.z);
    const inWater = surface < this.river.level - 0.05;
    if (inWater) {
      machine.speed *= Math.pow(0.2, dt);
      if (Math.abs(machine.speed) > 0.5 && this.time - this.sprayAt > 0.2) {
        this.sprayAt = this.time;
        this.throwSpray(machine, dir);
      }
    }

    this.placeMachine(machine, dt);

    // Tracks that cannot grip still spin, throwing the mud they are stuck in.
    const spinning =
      machine.bog > 0.15 && (input.forward !== 0 || input.turn !== 0)
        ? machine.bog * 3.2 * (input.forward < 0 ? -1 : 1)
        : 0;
    for (const wheel of machine.wheels) {
      wheel.rotation.x += (machine.speed + spinning) * dt * 2.4;
    }
  }

  /// Slick ground lets go: a machine that turns or brakes on a slope slides a
  /// little downhill. Mud and settled snow both do it; the excavator, low and
  /// heavy, slides least of the fleet.
  slideInMud(machine, input, slick, dt) {
    if (slick < 0.06) return;

    const speed = Math.abs(machine.speed);
    const turning = Math.abs(input.turn) > 0 && speed > 0.35 ? Math.min(1, speed / 2.6) : 0;
    const braking =
      input.forward !== 0 && Math.sign(input.forward) !== Math.sign(machine.speed) && speed > 0.6
        ? 1
        : 0;
    const slip = turning * 0.55 + braking * 0.9;
    if (slip < 0.01) return;

    const e = 2.0;
    const gx =
      (this.terrain.heightAt(machine.x + e, machine.z) -
        this.terrain.heightAt(machine.x - e, machine.z)) /
      (2 * e);
    const gz =
      (this.terrain.heightAt(machine.x, machine.z + e) -
        this.terrain.heightAt(machine.x, machine.z - e)) /
      (2 * e);
    const gradient = Math.hypot(gx, gz);
    if (gradient < 0.02) return;

    const slope = Math.min(1, gradient * 1.8);
    const glide = slick * slip * slope * machine.slip * dt;
    machine.x = clamp(machine.x - (gx / gradient) * glide, -142, 142);
    machine.z = clamp(machine.z - (gz / gradient) * glide, -142, 142);

    // The tracks smear the ground where they skid, so the slip reads from the
    // seat as well as from the view.
    if (glide > 0.004 && this.time - this.skidAt > 0.35) {
      this.skidAt = this.time;
      const wet = this.terrain.wetnessAt(machine.x, machine.z);
      this.spawnDust(machine.x, machine.z, 0.6, wet);
    }
  }

  orientMachine(machine, dt, onBridge) {
    const normal = onBridge
      ? this.tmpNormal.set(0, 1, 0)
      : this.terrain.normalAt(machine.x, machine.z, this.tmpNormal);
    const up = this.tmpUp.copy(normal).lerp(this.worldUp, 0.3).normalize();
    const forward = this.tmpDir
      .set(Math.sin(machine.heading), 0, Math.cos(machine.heading))
      .projectOnPlane(up)
      .normalize();
    if (forward.lengthSq() < 0.001) forward.set(0, 0, 1);
    const right = this.tmpRight.crossVectors(up, forward).normalize();

    this.matrix.makeBasis(right, up, forward);
    this.quat.setFromRotationMatrix(this.matrix);
    machine.group.quaternion.slerp(this.quat, 1 - Math.exp(-9 * dt));
  }

  snapMachine(machine) {
    const ground = this.terrain.heightAt(machine.x, machine.z);
    machine.group.position.set(machine.x, ground, machine.z);
    this.orientMachine(machine, 1, false);
  }

  /// A machine pushing through the flood throws water up off its tracks, in
  /// wet clods and a light spray, with a hiss of it falling back.
  throwSpray(machine, dir) {
    const sideways = this.tmpRight.set(Math.cos(machine.heading), 0, -Math.sin(machine.heading));
    const speed = Math.abs(machine.speed);

    for (const side of [-1, 1]) {
      this.dirt.burst(
        machine.x + sideways.x * side * 1.2 - dir.x * 0.9,
        machine.z + sideways.z * side * 1.2 - dir.z * 0.9,
        2,
        { spread: 1.2, speed: 2.4, up: 2.2, wet: 0.85 }
      );
    }

    this.spawnDust(machine.x - dir.x * 1.4, machine.z - dir.z * 1.4, 1.1, 0.25);
    this.audio.burst({
      duration: 0.28,
      gain: clamp(0.07 + speed * 0.03, 0.07, 0.2),
      frequency: 1500,
      q: 0.6
    });
  }

  /// Stands a machine on the ground it is on: wading a ford, or sunk into the
  /// mud it is stuck in. Shoved machines are stood this way too, so one pushed
  /// across the island keeps its wheels on the dirt.
  placeMachine(machine, dt) {
    const ground = this.terrain.heightAt(machine.x, machine.z);
    const inWater = ground < this.river.level;
    const height = Math.max(ground, inWater ? this.river.level - 0.9 : ground);
    machine.group.position.set(machine.x, height - machine.bog * 0.55, machine.z);
    this.orientMachine(machine, dt, false);
  }

  /// Machines are solid to one another. Drive one into another and the one hit
  /// is shoved along with a heavy thud, a jolt and a scatter of dirt, and both
  /// lose speed. The dozer, heavy with its blade, shoves hardest: it can push
  /// a truck off a heap or out of the mud, and drag a bogged machine free.
  /// A parked machine takes the nudge: nothing moves until something drives
  /// into it.
  shoveMachines(dt) {
    const hitter = this.machines[this.active];
    const speed = Math.abs(hitter.speed);

    for (const hit of this.machines) {
      if (hit === hitter) continue;

      const dx = hit.x - hitter.x;
      const dz = hit.z - hitter.z;
      const distance = Math.hypot(dx, dz);
      const contact = hitter.radius + hit.radius;
      if (distance >= contact || distance < 0.01) continue;

      const nx = dx / distance;
      const nz = dz / distance;
      const overlap = contact - distance;

      // The machine in front gives way; the one driving keeps all but a little
      // of its ground, so a push carries both along the site.
      hit.x = clamp(hit.x + nx * overlap * 0.9, -142, 142);
      hit.z = clamp(hit.z + nz * overlap * 0.9, -142, 142);
      hitter.x = clamp(hitter.x - nx * overlap * 0.1, -142, 142);
      hitter.z = clamp(hitter.z - nz * overlap * 0.1, -142, 142);

      // What the shove carries is the driver's speed through its own weight
      // and blade, against how much the machine in front takes to shift — and
      // never faster than the machine that drove into it: both lose speed.
      const shove = Math.min(3.4, speed * 0.9, (speed * hitter.push) / hit.mass);
      if (shove > 0.02) {
        const blend = Math.min(1, dt * 6);
        hit.vx += (nx * shove - hit.vx) * blend;
        hit.vz += (nz * shove - hit.vz) * blend;

        // Shoved from behind, a machine is dragged out of what it is stuck
        // in: a second machine pulls a bogged one free.
        if (hit.bog > 0) hit.bog = Math.max(0, hit.bog - dt * (0.4 + shove * 0.35));
      }

      // Both lose speed: the driver grinds against what it hit.
      hitter.speed *= Math.pow(0.55, dt * hit.mass);

      this.placeMachine(hit, dt);
      this.placeMachine(hitter, dt);

      if (speed > 0.5 && this.time - hit.shoveAt > 0.4) {
        hit.shoveAt = this.time;
        const strength = clamp(0.35 + speed * 0.12, 0.35, 1);
        const mud = this.terrain.wetnessAt(hit.x, hit.z);
        const pressX = hit.x - nx * hit.radius * 0.7;
        const pressZ = hit.z - nz * hit.radius * 0.7;

        this.audio.thud(strength);
        this.audio.crunch(clamp(0.25 + speed * 0.07, 0.25, 0.9));
        haptic('impact');
        this.camJolt = Math.max(this.camJolt, clamp(0.1 + speed * 0.05, 0.1, 0.4));
        this.spawnDust(pressX, pressZ, 0.9 + strength * 0.6, mud);
        this.dirt.burst(pressX, pressZ, 3, { spread: 1.4, speed: 2.2, up: 2.6, wet: mud });
      }
    }
  }

  /// A machine that has been shoved slides on a moment and then stands where
  /// it came to rest, its wheels turning under it. Mud holds even a shoved
  /// machine back, and it stops against whatever it rolls into.
  slideMachines(dt) {
    const active = this.machines[this.active];

    for (const machine of this.machines) {
      if (machine === active) continue;

      if (Math.hypot(machine.vx, machine.vz) < 0.03) {
        machine.vx = 0;
        machine.vz = 0;
        continue;
      }

      machine.x = clamp(machine.x + machine.vx * dt, -142, 142);
      machine.z = clamp(machine.z + machine.vz * dt, -142, 142);

      const damping = Math.pow(machine.bog > 0.3 ? 0.03 : 0.12, dt);
      machine.vx *= damping;
      machine.vz *= damping;

      const roll = machine.vx * Math.sin(machine.heading) + machine.vz * Math.cos(machine.heading);
      for (const wheel of machine.wheels) wheel.rotation.x += roll * dt * 2.4;

      for (const other of this.machines) {
        if (other === machine) continue;

        const dx = machine.x - other.x;
        const dz = machine.z - other.z;
        const distance = Math.hypot(dx, dz);
        const contact = machine.radius + other.radius;
        if (distance >= contact || distance < 0.01) continue;

        const nx = dx / distance;
        const nz = dz / distance;
        machine.x = clamp(machine.x + nx * (contact - distance), -142, 142);
        machine.z = clamp(machine.z + nz * (contact - distance), -142, 142);

        const closing = machine.vx * nx + machine.vz * nz;
        if (closing < 0) {
          machine.vx -= nx * closing;
          machine.vz -= nz * closing;
        }
      }

      this.placeMachine(machine, dt);
    }
  }

  /// The dozer's blade at work. It bites a swath the width of its plate and
  /// the dirt it lifts rides its face: the pile in front of the machine is
  /// the blade's own heap, growing as the plate bites and spilling over its
  /// ends once the blade has all it can hold. A run of clods tumbling off
  /// the plate, the rattle of the load and the machine sitting back under it
  /// are what the push looks and sounds like.
  bladeWork(machine, dt) {
    // A dozer bogged to its axles cannot cut: the blade has no ground to work.
    if (machine.type !== 'dozer' || !machine.bladeDown || machine.bog > 0.5) {
      return;
    }
    // The blade bites from a crawl, so a dozer nosed into a heap keeps
    // shifting it instead of having to build up speed again for every pass.
    if (machine.speed < 0.4) return;
    machine.bladeTimer -= dt;
    if (machine.bladeTimer > 0) return;
    machine.bladeTimer = 0.1;

    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const side = this.tmpRight.set(dir.z, 0, -dir.x);
    const bladeX = machine.x + dir.x * 3.1;
    const bladeZ = machine.z + dir.z * 3.1;

    // Mud sticks to the blade instead of peeling off it: the cut is shallower,
    // and the soil that would have spilled aside rides the plate instead, so
    // wet dirt bulks up in front of the blade while a dry cut runs out over
    // it. A blade can only carry so much: wet dirt rides higher than dry
    // dirt before it spills.
    const mud = this.terrain.wetnessAt(bladeX, bladeZ);
    // The blade bites deeper the faster the machine is working: a dozer
    // crawling into a heap shaves the ground instead of ploughing a trench
    // under itself, and one on the move takes a full cut.
    const bite = clamp(machine.speed / 3, 0.4, 1);
    const cut = 0.075 * bite * (machine.bladeBite ?? 1) * (1 - 0.45 * mud);
    const capacity = BLADE_CAPACITY * (1 + 0.3 * mud);
    const full = machine.bladeLoad >= capacity - 0.03;

    // What the blade takes rides its face; a full blade spills it over its
    // ends as two berms beside the cut and a trail under the machine, so the
    // ground it has crossed is left heaped and rutted.
    const work = this.terrain.blade(bladeX, bladeZ, dir.x, dir.z, cut, 0.22, full ? 0.75 : 0);
    machine.bladeCapacity = capacity;
    machine.bladeLoad = Math.min(capacity, machine.bladeLoad + work * (full ? 0 : 0.78));

    if (machine.bladeLoad > capacity * 0.3 && this.time - this.dozerHaptic > 2.2) {
      this.dozerHaptic = this.time;
      haptic('dozer');
    }

    if (this.time - this.digAt > 0.24) {
      this.digAt = this.time;
      const loaded = clamp(machine.bladeLoad / capacity, 0, 1);
      const faceX = bladeX + dir.x * 0.9;
      const faceZ = bladeZ + dir.z * 0.9;
      this.audio.dig();
      this.spawnDust(faceX, faceZ, 0.7 + 0.6 * loaded, mud);
      this.dirt.burst(faceX, faceZ, 2, { spread: 1.0, speed: 2.0, up: 2.5, wet: mud });
    }

    // A full blade answers the ground: the dirt tumbles over its ends, so a
    // run of clods rolling off the plate is what the push looks like from
    // behind the machine.
    if (full && this.time - this.spillAt > 0.22) {
      this.spillAt = this.time;
      this.audio.crunch(clamp(0.2 + (machine.bladeLoad / capacity) * 0.3, 0.2, 0.55));
      for (const s of [-1, 1]) {
        const x = bladeX + dir.x * 0.9 + side.x * 2.1 * s;
        const z = bladeZ + dir.z * 0.9 + side.z * 2.1 * s;
        this.dirt.burst(x, z, 1, { spread: 0.8, speed: 1.1, up: 1.3, wet: mud });
        this.spawnDust(x, z, 0.5, mud);
      }
    }

    // The tracks take the weight of the pile: a loaded blade rumbles under
    // the plate, and a dozer running up a heap jolts.
    if (this.time - this.graderAt > 0.9) {
      if (full || machine.speed > 2.4) {
        this.graderAt = this.time;
        haptic('grader');
      }
    }
  }

  /// The pile on the blade: a heap of loose dirt riding the plate, growing as
  /// the blade bites and slumping as it spills or is let go. Its colour follows
  /// the ground it came from, so a muddy cut rides the plate as wet clods and a
  /// dry one as pale dust, and the heap shifts on the steel while it is pushed.
  showBladeLoad(machine, load, dt) {
    const bow = machine.bow;
    if (!bow) return;

    if (load < 0.02) {
      bow.visible = false;
      return;
    }

    const mud = this.terrain.wetnessAt(machine.x, machine.z);
    if (machine.bowDirt) {
      machine.bowDirt.color.copy(this.dryDirtColour).lerp(this.wetDirtColour, mud * 0.85);
    }

    bow.visible = true;
    // The heap grows with what the plate carries and shifts a little as the
    // machine works, so the dirt on the blade is never quite still.
    const swell = 0.88 + 0.12 * Math.min(1, load * 2);
    const height = Math.max(0.03, load);
    bow.scale.x += (swell - bow.scale.x) * (1 - Math.exp(-7 * dt));
    bow.scale.z = bow.scale.x;
    bow.scale.y += (height - bow.scale.y) * (1 - Math.exp(-9 * dt));
    bow.position.z = 3.95 + Math.sin(this.time * 6.5) * 0.06 * load;
    bow.rotation.y = Math.sin(this.time * 3.1) * 0.03 * load;
  }

  /// The blade lets go of what it carries: the heap slides off the plate and
  /// is left in front of the machine, where it can be pushed again, loaded
  /// or graded flat. The blade's share of the pile is already on the ground,
  /// so only what the plate itself carried falls off it now.
  dumpBlade(machine) {
    if (!machine.bow) {
      machine.bladeLoad = 0;
      return;
    }

    const load = machine.bladeLoad * 0.75;
    machine.bladeLoad = 0;
    if (load < 0.04) return;

    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const x = machine.x + dir.x * 4.3;
    const z = machine.z + dir.z * 4.3;
    this.terrain.addHeap(x, z, load);
    const mud = this.terrain.wetnessAt(x, z);
    this.dirt.burst(x, z, 3, { spread: 1.4, speed: 2.0, up: 2.4, wet: mud });
    this.spawnDust(x, z, 1.1, mud);
    this.audio.pour(0.45);
    haptic('dozer');
  }

  /// Where the machine's cable runs off, in the world: off the dozer's blade,
  /// or off the drum bolted to the jeep's front bumper. Written into a scratch
  /// vector the caller reads straight away.
  winchPoint(machine) {
    const mount = WINCH_MOUNTS[machine.type] ?? WINCH_MOUNTS.dozer;
    const x = machine.x + Math.sin(machine.heading) * mount.reach;
    const z = machine.z + Math.cos(machine.heading) * mount.reach;
    return this.winchPointV.set(x, this.terrain.heightAt(x, z) + mount.height, z);
  }

  /// The nearest machine the winch can reach from the mount on the machine, or
  /// null when there is nothing within a few metres of it.
  winchCandidate(machine) {
    const mount = WINCH_MOUNTS[machine.type] ?? WINCH_MOUNTS.dozer;
    const point = this.winchPoint(machine);

    let best = null;
    let bestDistance = Infinity;
    for (const other of this.machines) {
      if (other === machine) continue;
      const distance = Math.hypot(other.x - point.x, other.z - point.z);
      if (distance > other.radius + mount.hook || distance >= bestDistance) continue;
      best = other;
      bestDistance = distance;
    }
    return best;
  }

  /// Hooks the winch: a cable runs from the machine's blade or drum to the
  /// machine in reach of it, and the winch reels it in while the lever is held.
  hookWinch() {
    if (this.paused || this.menuOpen || this.planOpen || this.logOpen || this.workshopOpen) return;
    const machine = this.machines[this.active];
    this.audio.tick();

    if (!WINCH_MOUNTS[machine.type]) {
      this.toast('Only the bulldozer and the jeep carry a winch.');
      this.hudTimer = 0;
      return;
    }
    if (this.winch.target) return;

    const target = this.winchCandidate(machine);
    if (!target) {
      this.toast('No machine within reach of the winch.');
      this.hudTimer = 0;
      return;
    }

    const point = this.winchPoint(machine);

    this.winch.target = target;
    // The hook sits on the near side of the machine's hull.
    this.winch.length = Math.max(
      2.4,
      Math.hypot(target.x - point.x, target.z - point.z) - target.radius * 0.55
    );
    this.winch.taut = false;

    this.audio.hydraulic(1);
    haptic('hydraulic');
    this.updateWinchCable(point.x, point.y, point.z, target);
    this.toast(`Winch hooked to the ${target.name.toLowerCase()}.`);
    this.hudTimer = 0;
  }

  /// Lets the winch go: the cable drops off the machine and onto the dirt.
  dropWinch() {
    const target = this.winch.target;
    if (!target) return;

    this.winch.target = null;
    this.winch.taut = false;
    this.winchCable.visible = false;

    this.audio.thud(0.35);
    this.spawnDust(target.x, target.z, 0.7);
  }

  /// The winch pulls in while the lever is held: it takes up the slack and
  /// then reels the machine in, down to where that machine touches the mount.
  /// A cable stretched tight drags the machine on the winch when the one on the
  /// other end cannot move, and it loses speed with the weight of what it pulls.
  /// The jeep's drum winds faster, but its light frame gives way sooner.
  pullWinch(dt) {
    const target = this.winch.target;
    if (!target) return;

    const machine = this.machines[this.active];
    const mount = WINCH_MOUNTS[machine.type];
    if (!mount) {
      this.dropWinch();
      return;
    }

    const point = this.winchPoint(machine);
    const dx = point.x - target.x;
    const dz = point.z - target.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.05) return;

    const nx = dx / distance;
    const nz = dz / distance;

    // The cable is measured to the hook on the machine's hull. Reeling in winds
    // it in at the drum's pace, and no closer than where the two machines
    // touch: the mount is already ahead of the machine's own centre.
    const hull = Math.max(0.2, distance - target.radius * 0.55);
    const stop = Math.max(1.5, machine.radius + target.radius - mount.stop);
    const out = this.winch.length;
    this.winch.length = Math.max(stop, Math.min(out, hull) - dt * mount.reel);
    // The drum on the jeep's bumper turns as the cable runs in over it.
    if (machine.winchDrum) machine.winchDrum.rotation.x += (out - this.winch.length) * 6;
    const slack = hull - this.winch.length;
    this.winch.taut = slack > 0.02;

    if (this.winch.taut) {
      const pull = Math.min(slack, 3.2 * dt + slack * 0.6);

      // A machine bogged to its axles cannot be dragged freely: what the winch
      // cannot pull, the cable takes out of the machine winding it in, until
      // the mud lets go.
      const drag = pull * (1 - mount.mire * target.bog);
      const fromX = target.x;
      const fromZ = target.z;
      target.x = clamp(target.x + nx * drag, -142, 142);
      target.z = clamp(target.z + nz * drag, -142, 142);
      const moved = Math.hypot(target.x - fromX, target.z - fromZ);

      // What the machine on the end could not give, the machine on the cable
      // gives back: stretched tight it hauls that machine forward with a jolt,
      // and the light jeep far more readily than the dozer.
      const held = (pull - moved) * mount.yank;
      if (held > 0.002) {
        machine.x = clamp(machine.x - nx * held, -142, 142);
        machine.z = clamp(machine.z - nz * held, -142, 142);
        machine.speed *= Math.pow(0.3, dt);

        if (this.time - this.yankAt > 0.3) {
          this.yankAt = this.time;
          this.audio.thud(0.45);
          haptic('impact');
          this.spawnDust(machine.x + nx * 1.4, machine.z + nz * 1.4, 0.6);
        }
      }

      // Hauled along, a machine comes free of the mud it is stuck in, and the
      // machine on the winch takes the weight of what it drags.
      if (target.bog > 0) target.bog = Math.max(0, target.bog - dt * 0.7);
      machine.speed *= Math.pow(0.84, dt);

      if (this.time - this.winchAt > 0.34) {
        this.winchAt = this.time;
        this.audio.burst({ duration: 0.34, gain: 0.13, frequency: 240, q: 0.9, type: 'lowpass' });
      }

      this.placeMachine(target, dt);
      this.placeMachine(machine, dt);
    }

    this.updateWinchCable(point.x, point.y, point.z, target);
  }

  /// The cable itself: a straight run from the winch mount to the machine on
  /// the hook.
  updateWinchCable(mountX, mountY, mountZ, target) {
    const dx = mountX - target.x;
    const dz = mountZ - target.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.05) {
      this.winchCable.visible = false;
      return;
    }

    // The rope runs to the hook on the near side of the machine's hull.
    const hull = Math.max(0.2, distance - target.radius * 0.55);
    const hookX = mountX - (dx / distance) * hull;
    const hookZ = mountZ - (dz / distance) * hull;
    const hookY = target.group.position.y + 1.1;

    const direction = this.dirV.set(hookX - mountX, hookY - mountY, hookZ - mountZ);
    const length = direction.length();
    if (length < 0.05) {
      this.winchCable.visible = false;
      return;
    }
    direction.normalize();

    this.winchCable.position.set(mountX, mountY, mountZ);
    this.winchCable.quaternion.setFromUnitVectors(this.worldUp, direction);
    this.winchCable.scale.set(1, length, 1);
    this.winchCable.visible = true;
  }

  /// A roller drum packs what it rolls over instead of moving it: a heap loses
  /// its crown and a windrow its loose edge, so the ground flattens to the level
  /// around it and takes no more ruts. Over the asphalt it presses the course
  /// down from the screed's loose depth to its finished one, which is what
  /// makes the mat hard. The drum rumbles and throws a short spray of dust off
  /// loose dirt, and black grit off the mat it is flattening.
  rollGround(machine, dt) {
    if (machine.type !== 'roller' || Math.abs(machine.speed) < 0.3) return;

    // Under the drum, a little ahead of the machine's own centre.
    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const drumX = machine.x + dir.x * 2.1;
    const drumZ = machine.z + dir.z * 2.1;

    const paved = this.terrain.pavedAt(drumX, drumZ);
    const packed = this.terrain.packedAt(drumX, drumZ);

    // It packs loose ground: plain dirt is already firm, and gives it nothing.
    const pressed = this.terrain.compact(drumX, drumZ, machine.drumWidth || 2.0, dt * 2.2);
    if (pressed <= 0.0002) return;

    if (this.time - this.rollAt > 0.32) {
      this.rollAt = this.time;

      // The drum pressing the fresh mat: a dull, heavy rumble with a thin
      // spray of black grit off the edge it is flattening.
      if (paved > 0.3 && packed < 0.99) {
        this.audio.burst({ duration: 0.46, gain: 0.2, frequency: 130, q: 0.7, type: 'lowpass' });
        this.spawnSteam(drumX, drumZ, 0.4);
        haptic('roller');
        return;
      }

      const mud = this.terrain.wetnessAt(drumX, drumZ);

      // A low rumble with the drum turning over it, and a short spray of dust
      // off the edge it is packing down.
      this.audio.burst({ duration: 0.4, gain: 0.16, frequency: 190, q: 0.8, type: 'lowpass' });
      this.spawnDust(drumX, drumZ, 0.7, mud);
      this.dirt.burst(drumX, drumZ, 1, { spread: 0.9, speed: 1.4, up: 1.6, wet: mud });
      haptic('roller');
    }
  }

  /// The grader's mouldboard levels what it crosses: a windrow is spread and a
  /// run of ruts is smoothed toward the ground around them, so a cut can be
  /// finished to a driveable surface. The blade follows the machine's heading,
  /// scraping as it goes and throwing a short spray of dust off its edge.
  gradeGround(machine, dt) {
    if (machine.type !== 'grader' || Math.abs(machine.speed) < 0.5 || machine.bog > 0.5) return;

    // Under the mouldboard, a little ahead of the machine's own centre.
    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const bladeX = machine.x + dir.x * 2.2;
    const bladeZ = machine.z + dir.z * 2.2;

    const moved = this.terrain.grade(bladeX, bladeZ, 3.2, dt * 1.9);
    if (moved <= 0.003) return;

    if (this.time - this.gradeAt > 0.3) {
      this.gradeAt = this.time;
      const mud = this.terrain.wetnessAt(bladeX, bladeZ);

      // The mouldboard peeling the top off a heap: a short, dry scrape.
      this.audio.burst({ duration: 0.3, gain: 0.12, frequency: 1250, q: 0.7, type: 'bandpass' });
      this.spawnDust(bladeX, bladeZ, 0.65, mud);
      this.dirt.burst(bladeX, bladeZ, 1, { spread: 1.0, speed: 1.5, up: 1.7, wet: mud });
      haptic('grader');
    }
  }

  /// The asphalt truck lays a real course behind it: while the action is held
  /// and the machine is creeping along, the screed leaves a thick strip of
  /// asphalt on the ground it has passed over. The mat goes down loose, so the
  /// roller has to press it to its finished depth; digging or tipping on it
  /// breaks it up again.
  paveGround(machine, dt) {
    if (machine.type !== 'asphalt' || !this.paving || machine.bog > 0.5) return;
    if (Math.abs(machine.speed) < 0.35) return;
    machine.paveTimer = (machine.paveTimer ?? 0) - dt;
    if (machine.paveTimer > 0) return;
    machine.paveTimer = 0.08;

    // Behind the truck, where the screed trails over the ground.
    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const x = machine.x - dir.x * 3.6;
    const z = machine.z - dir.z * 3.6;
    // The screed follows the ground: the river bed takes no course.
    if (this.terrain.heightAt(x, z) < this.river.level + 0.15) return;
    const laid = this.terrain.pave(x, z, 1.6, 0.45);
    if (laid <= 0.0004) return;

    if (this.time - this.paveAt > 0.4) {
      this.paveAt = this.time;

      // Hot asphalt hissing off the screed, with steam drifting off the mat.
      this.audio.burst({ duration: 0.35, gain: 0.1, frequency: 900, q: 0.6, type: 'bandpass' });
      this.spawnSteam(x, z, 0.75);
      haptic('grader');
    }
  }

  /// The mulcher's spinning drum is what the machine is for: a fallen tree it
  /// drives over is chipped away, so the forest it clears does not leave the
  /// trees lying where they fell.
  mulchGround(machine, dt) {
    if (machine.type !== 'mulcher' || !this.mulching) return;
    machine.mulchTimer = (machine.mulchTimer ?? 0) - dt;
    if (machine.mulchTimer > 0) return;
    machine.mulchTimer = 0.12;

    for (const tree of this.world.trees) {
      if (tree.state !== 'fallen') continue;
      if (Math.hypot(tree.x - machine.x, tree.z - machine.z) > machine.radius + 3.2) continue;

      this.clearTree(tree);
      break;
    }
  }

  /// The mulcher's drum chews a tree into chips and short logs: the tree is
  /// gone from the forest and a pile of timber is left where it stood or lay.
  clearTree(tree) {
    if (!this.world.clearTree(tree)) return;

    const x = tree.x + (this.random() - 0.5) * 2.4;
    const z = tree.z + (this.random() - 0.5) * 2.4;
    const group = this.buildDebris('timber');
    group.position.set(x, this.terrain.heightAt(x, z), z);
    group.rotation.y = this.random() * Math.PI;
    this.root.add(group);
    this.debris.push(this.makeProp(group, x, z, 'timber'));

    this.spawnDust(tree.x, tree.z, 1.3);
    this.dirt.burst(tree.x, tree.z, 5, { spread: 1.8, speed: 2.4, up: 2.6 });
    this.spawnFragment(
      tree.x,
      this.terrain.heightAt(tree.x, tree.z) + 0.9,
      tree.z,
      0x9a6f3a,
      1.2,
      3.2,
      0.8
    );
    this.audio.crunch(1);
    haptic('clear');
    this.toast('Tree chipped up — a pile of timber to shove or load.');
    this.hudTimer = 0;
  }

  /// The wheel loader's bucket, held down, bites into the loose ground it is
  /// nosed into and fills with it: the teeth are where the heightfield is cut,
  /// so what it scoops is exactly what leaves the ground.
  scoopGround(machine, dt) {
    if (machine.type !== 'loader' || !this.scooping) return;
    if (machine.bog > 0.5) return;
    // Driven at speed, the bucket rides over the surface instead of biting.
    if (Math.abs(machine.speed) > 1.6) return;

    machine.digTimer -= dt;
    if (machine.digTimer > 0) return;
    machine.digTimer = 0.06;

    const room = (1 - machine.fill) * this.loaderVolume;
    if (room < 0.02) return;

    machine.group.updateWorldMatrix(true, true);
    machine.scoopTeeth.getWorldPosition(this.toothV);
    const x = this.toothV.x;
    const y = this.toothV.y;
    const z = this.toothV.z;

    const ground = this.terrain.heightAt(x, z);
    if (ground - y < 0.02) return;

    // Wet soil gives way faster, packed and baked ground harder, and the scoop
    // never takes more than the bucket can still hold.
    const wet = this.terrain.wetnessAt(x, z);
    const firm = this.terrain.firmnessAt(x, z);
    const budget = Math.min(
      room,
      0.42 * (1 + 0.6 * wet) * (1 - 0.6 * firm) * (1 - 0.4 * this.weather.heat)
    );

    const removed = this.terrain.carve(x, z, 1.5, budget, 1);
    if (removed <= 0) return;

    machine.material = 'dirt';
    machine.fill = Math.min(1, machine.fill + removed / this.loaderVolume);

    if (this.time - this.digAt > 0.14) {
      this.digAt = this.time;
      this.audio.dig();
      this.spawnDust(x, z, 0.8, wet);
      this.dirt.burst(x, z, 2, { spread: 0.9, speed: 1.5, up: 2.0, wet });
    }

    this.hudTimer = 0;
  }

  /// The loader tips its bucket: into the dump truck's bed when that truck is
  /// parked in front of it, otherwise as a heap on the ground ahead.
  dumpScoop(machine) {
    this.scooping = false;
    const load = (machine.fill ?? 0) * this.loaderVolume;
    machine.fill = 0;
    if (machine.scoopLoad) machine.scoopLoad.visible = false;
    if (load <= 0.02) return;

    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const x = machine.x + dir.x * 3.6;
    const z = machine.z + dir.z * 3.6;

    const truck = this.truck;
    const loading =
      !truck.loaded && !truck.tipping && Math.hypot(truck.x - x, truck.z - z) < 9;
    const material = looseMaterial(machine.material ?? 'dirt');

    if (loading) {
      truck.material = machine.material ?? 'dirt';
      truck.loadVolume = Math.min(
        truck.haulVolume || this.truckVolume,
        (truck.loadVolume ?? 0) + load
      );
      truck.cargo.visible = true;
      if (truck.cargoMat) truck.cargoMat.color.setHex(material.colour);

      if (truck.loadVolume >= (truck.haulVolume || this.truckVolume) - 0.01) {
        truck.loaded = true;
        this.audio.chime();
        this.toast('Bed full — drive out and tip it anywhere.');
      } else {
        this.toast(`Loaded ${truck.loadVolume.toFixed(1)} m³ into the bed — keep scooping.`);
      }
      this.audio.pour(0.8);
      haptic('grader');
    } else {
      this.terrain.addHeap(x, z, load);
      this.terrain.layMaterial(x, z, 2.4, machine.material ?? 'dirt', 0.8);
      this.spawnDust(x, z, 1.4);
      this.dirt.burst(x, z, 6, { spread: 1.8, speed: 2.4, up: 2.8, wet: 0.2 });
      this.audio.pour(1);
      haptic('grader');
      this.toast('Bucket tipped — a heap in front to push or grade.');
    }

    this.hudTimer = 0;
  }

  /// The nearest boulder, block or wreck standing under the chisel at the
  /// head of the breaker's boom: timber and crates are only shoved and lifted,
  /// so the hammer leaves them where they are.
  findBoulder(machine) {
    const reachX = machine.x + Math.sin(machine.heading) * BREAKER_REACH;
    const reachZ = machine.z + Math.cos(machine.heading) * BREAKER_REACH;

    let best = null;
    let bestDistance = Infinity;

    for (const prop of this.debris) {
      if (prop.cleared || prop.lifted) continue;
      if (prop.kind === 'timber' || prop.kind === 'crates') continue;

      const distance = Math.hypot(prop.x - reachX, prop.z - reachZ);
      if (distance > BREAKER_CONTACT || distance >= bestDistance) continue;

      best = prop;
      bestDistance = distance;
    }

    return best;
  }

  /// The breaker's chisel, held down, hammers up and down on what stands
  /// under it. Each blow chips a piece out, so a boulder or a block splits
  /// apart over a few blows and a wreck comes down over more, and the rubble
  /// and dust it throws are left where it stood. Let go and the chisel rides
  /// back up to the top of its stroke.
  workBreaker(machine, dt) {
    if (machine.type !== 'breaker' || !machine.hammer) return;

    const working = this.breaking && machine.bog <= 0.5;
    const boulder = working ? this.findBoulder(machine) : null;

    // The chisel drops on every blow and springs back up between them.
    machine.hammerTimer -= dt;
    if (working && machine.hammerTimer <= 0) {
      machine.hammerTimer = BREAKER_BLOW;
      machine.hammerDown = 1;
    }
    machine.hammerDown *= Math.exp(-7 * dt);
    machine.hammer.position.y = 1.2 - 0.24 * machine.hammerDown;

    // With nothing under the chisel it beats the ground for nothing: only a
    // boulder under it takes the blows.
    if (!boulder) {
      if (this.breaking && this.time - this.digAt > 0.5) {
        this.digAt = this.time;
        this.audio.tick();
      }
      return;
    }

    if (machine.hammerDown < 0.5) return;
    if (this.time - machine.brokeAt < BREAKER_BLOW) return;
    machine.brokeAt = this.time;

    boulder.health -= BREAKER_BITE;
    this.audio.crunch(0.6);
    this.audio.thud(0.5);
    this.spawnDust(boulder.x, boulder.z, 1.1);
    this.dirt.burst(boulder.x, boulder.z, 3, { spread: 1.1, speed: 2.4, up: 2.0 });
    haptic('impact');
    this.camJolt = Math.max(this.camJolt, 0.12);
    this.hudTimer = 0;

    if (boulder.health <= 0) {
      this.breakDebris(
        boulder,
        boulder.kind === 'wrecks'
          ? 'Wreck broken up on the sand.'
          : 'Boulder broken into rubble.'
      );
    }
  }

  updateCamera(machine, dt) {
    // Held keys orbit the view exactly as a drag does.
    const step = 1.7 * dt;
    if (this.keys.has('KeyJ')) this.cam.yaw += step;
    if (this.keys.has('KeyL')) this.cam.yaw -= step;
    if (this.keys.has('KeyI')) this.cam.pitch = clamp(this.cam.pitch + step * 0.6, 0.12, 1.25);
    if (this.keys.has('KeyK')) this.cam.pitch = clamp(this.cam.pitch - step * 0.6, 0.12, 1.25);
    if (this.keys.has('Minus')) this.cam.distance = clamp(this.cam.distance + 9 * dt, 7, 34);
    if (this.keys.has('Equal')) this.cam.distance = clamp(this.cam.distance - 9 * dt, 7, 34);

    // Driving settles the view behind the machine again, unless the player
    // moved it in the last couple of seconds. An excavator is watched from
    // over its shoulder: its arm works on the far side of the body, where a
    // straight-behind view would hide every stroke.
    const shoulder = machine.type === 'excavator' ? 0.75 : 0;
    const settled = this.time - this.cam.touchedAt > 2.5;
    if (settled && Math.abs(machine.speed) > 2.5) {
      const behind = machine.heading + Math.PI + shoulder;
      this.cam.yaw += normalizeAngle(behind - this.cam.yaw) * (1 - Math.exp(-0.9 * dt));
    }

    const cosPitch = Math.cos(this.cam.pitch);
    const desired = this.camDesired.set(
      machine.x + Math.sin(this.cam.yaw) * cosPitch * this.cam.distance,
      machine.group.position.y + 2.2 + Math.sin(this.cam.pitch) * this.cam.distance,
      machine.z + Math.cos(this.cam.yaw) * cosPitch * this.cam.distance
    );
    const ground = this.terrain.heightAt(desired.x, desired.z);
    if (desired.y < ground + 1.6) desired.y = ground + 1.6;

    this.game.camera.position.lerp(desired, 1 - Math.exp(-7 * dt));
    this.lookTarget.set(machine.x, machine.group.position.y + 2.4, machine.z);
    this.game.camera.lookAt(this.lookTarget);

    // A machine driven into another jolts the view: the camera shakes off the
    // hit for half a second and settles.
    if (this.camJolt > 0.002) {
      this.camJolt *= Math.pow(0.02, dt);
      this.game.camera.position.x += (this.random() - 0.5) * this.camJolt;
      this.game.camera.position.y += (this.random() - 0.5) * this.camJolt;
    } else {
      this.camJolt = 0;
    }
  }

  snapCamera(machine) {
    // Over the shoulder for the excavator, so its arm and bucket are in view.
    this.cam.yaw = machine.heading + Math.PI + (machine.type === 'excavator' ? 0.75 : 0);
    this.cam.distance = machine.type === 'excavator' ? 14 : 17;
    if (machine.type === 'excavator') this.cam.pitch = Math.max(this.cam.pitch, 0.55);
    this.placeCamera(machine);
  }

  /// Puts the camera straight at its orbit position with no smoothing: used
  /// when the scene starts or the player takes a different machine.
  placeCamera(machine) {
    const cosPitch = Math.cos(this.cam.pitch);
    const position = this.game.camera.position;
    position.set(
      machine.x + Math.sin(this.cam.yaw) * cosPitch * this.cam.distance,
      machine.group.position.y + 2.2 + Math.sin(this.cam.pitch) * this.cam.distance,
      machine.z + Math.cos(this.cam.yaw) * cosPitch * this.cam.distance
    );
    const ground = this.terrain.heightAt(position.x, position.z);
    position.y = Math.max(position.y, ground + 1.6);
    this.lookTarget.set(machine.x, machine.group.position.y + 2.4, machine.z);
    this.game.camera.lookAt(this.lookTarget);
  }

  setMachine(index) {
    if (index === this.active || index < 0 || index >= this.machines.length) return;
    this.active = index;
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
    // A winch belongs to the machine that was left: the cable drops with it.
    this.dropWinch();
    const machine = this.machines[index];
    // The player takes the machine where it stands: whatever shove it took is
    // spent, and it drives from there. A blade left loaded lets its wave go,
    // so a dozer picked up again starts with an empty plate.
    machine.vx = 0;
    machine.vz = 0;
    machine.bladeLoad = 0;
    if (machine.type === 'dozer') machine.blade.rotation.x = -0.08;
    if (machine.bow) machine.bow.visible = false;
    this.snapCamera(machine);
    this.toast(`Now operating the ${machine.name.toLowerCase()}.`);
    this.audio.tick();
    haptic('tick');
    this.hudTimer = 0;
  }

  switchMachine() {
    this.setMachine((this.active + 1) % this.machines.length);
  }

  // --- machine controls ------------------------------------------------

  /// Space down. Every machine has a physical control here rather than a
  /// menu action: the blade lifts or bites, the bucket digs, the bed tips.
  pressAction() {
    if (this.paused || this.menuOpen || this.planOpen || this.logOpen || this.workshopOpen) return;
    const machine = this.machines[this.active];
    this.audio.tick();

    if (machine.type === 'grader') {
      this.toast('Just drive — the blade levels heaps and ruts as it crosses them.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'asphalt') {
      // Held down, the screed lays the mat behind the truck; letting go lifts
      // it and the machine can drive over its own work.
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      this.paving = true;
      this.audio.hydraulic(0.7);
      haptic('tick');
      this.toast('Screed down — drive on to lay a loose mat.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'mulcher') {
      // Held down, the drum spins: trees in front are chipped instead of
      // merely toppled.
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      this.mulching = true;
      this.audio.hydraulic(0.8);
      haptic('tick');
      this.toast('Mulching head engaged — drive into the trees.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'crane') {
      // The hook takes a pile of timber up and sets it down again further on.
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      if (machine.liftProp) {
        this.setDownTimber(machine);
        return;
      }
      const timber = this.findTimber(machine);
      if (timber) {
        this.hoistTimber(machine, timber);
      } else {
        this.toast('Drive the hook over a pile of timber.');
        this.hudTimer = 0;
      }
      return;
    }

    if (machine.type === 'loader') {
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      if ((machine.fill ?? 0) > 0.2) {
        this.dumpScoop(machine);
      } else {
        this.scooping = true;
        this.audio.hydraulic(0.7);
        haptic('tick');
        this.toast('Bucket down — hold on to scoop the loose ground.');
      }
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'breaker') {
      // The chisel runs while the action is held, and the machine stands
      // still over the boulder it is breaking.
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      this.breaking = true;
      this.audio.hydraulic(0.8);
      haptic('tick');
      this.toast('Hammer running — hold the action to break what it stands on.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'mixer') {
      // The barrel rides on the bed's hinge: reared up it runs the mix out of
      // the chute behind the truck, and the drum itself keeps turning.
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      if (machine.tipping) {
        this.toast('The mix is still running out — a moment.');
        this.hudTimer = 0;
        return;
      }
      if ((machine.loadVolume ?? 0) > 0.01) {
        this.tipTruck(machine);
        return;
      }
      const supply = this.findSupply(machine);
      if (supply) {
        this.loadTruck(machine, supply);
        return;
      }
      this.audio.tick();
      this.toast('Pull up to a bin at the materials depot to load the drum.');
      return;
    }

    if (machine.type === 'roller') {
      this.toast('Just drive — the drum packs the loose dirt it rolls over.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'jeep') {
      this.toast('Just drive — the winch pulls on F, and the jeep is quick.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'dozer') {
      machine.bladeDown = !machine.bladeDown;
      this.audio.hydraulic(0.9);
      haptic('tick');
      this.toast(machine.bladeDown ? 'Blade lowered.' : 'Blade raised — drive over ground without cutting it.');
      this.hudTimer = 0;
      return;
    }

    if (machine.type === 'excavator') {
      if (machine.arm?.active) return;
      // A bogged excavator cannot dig: the bucket would only stir the mud.
      if (machine.bog > 0.5) {
        this.toast('Bogged to the axles — reverse out along your ruts.');
        this.hudTimer = 0;
        return;
      }
      this.audio.hydraulic(0.8);
      if (machine.fill >= 0.999) {
        this.tipBucket(machine);
      } else {
        const crate = this.findCrate(machine);
        if (crate) this.liftCrate(machine, crate);
        else this.digging = true;
      }
      return;
    }

    if (machine.tipping) {
      this.toast('The bed is still tipping — a moment.');
      this.hudTimer = 0;
      return;
    }

    if ((machine.loadVolume ?? 0) > 0.01) {
      this.tipTruck(machine);
      return;
    }

    // The materials depot: the bins of sand, gravel, dirt and stone are what
    // the truck loads from, and whatever it takes on it can tip anywhere.
    const supply = this.findSupply(machine);
    if (supply) {
      this.loadTruck(machine, supply);
      return;
    }

    this.audio.tick();
    this.toast('Pull up to a bin at the materials depot to load the bed.');
  }

  /// Space up: letting go stops the bucket, lifts the screed and lets the
  /// mulching drum spin down.
  releaseAction() {
    this.digging = false;
    this.paving = false;
    this.mulching = false;
    this.scooping = false;
    this.breaking = false;
  }

  /// Where the bucket's teeth are for a given arm pose, in the machine's own
  /// space, and how high they are above the ground under them.
  armPose(machine, boom, stick, bucket) {
    const arm = machine.arm;
    arm.boom.rotation.x = boom;
    arm.stick.rotation.x = stick;
    arm.bucket.rotation.x = bucket;
    arm.house.rotation.y = 0;
    machine.group.updateWorldMatrix(true, true);
    arm.teeth.getWorldPosition(this.toothV);
    const ground = this.terrain.heightAt(this.toothV.x, this.toothV.z);
    const worldY = this.toothV.y;
    machine.group.worldToLocal(this.toothV);
    return { y: this.toothV.y, z: this.toothV.z, above: worldY - ground };
  }

  /// The boom and stick that put the teeth at (z, y) in the machine's own
  /// space: a small Newton solve, so the arm reaches down to the floor it is
  /// digging without swinging away from it. The bucket keeps its pitch, so
  /// the teeth stay at the same reach and the pit deepens where it is.
  solveArm(machine, z, y, bucket) {
    let boom = ARM_POSES.dig.boom;
    let stick = ARM_POSES.dig.stick;
    const e = 0.005;

    for (let step = 0; step < 6; step++) {
      const p = this.armPose(machine, boom, stick, bucket);
      const dz = z - p.z;
      const dy = y - p.y;
      if (Math.abs(dz) + Math.abs(dy) < 0.01) break;

      const pushed = this.armPose(machine, boom + e, stick, bucket);
      const bent = this.armPose(machine, boom, stick + e, bucket);
      const j11 = (pushed.z - p.z) / e;
      const j21 = (pushed.y - p.y) / e;
      const j12 = (bent.z - p.z) / e;
      const j22 = (bent.y - p.y) / e;
      const det = j11 * j22 - j12 * j21;
      if (Math.abs(det) < 1e-5) break;

      boom += clamp((dz * j22 - dy * j12) / det, -0.4, 0.4);
      stick += clamp((dy * j11 - dz * j21) / det, -0.4, 0.4);
      boom = clamp(boom, -0.9, 1.2);
      stick = clamp(stick, -0.6, 1.8);
    }

    return { boom, stick };
  }

  /// One digging cycle: the arm reaches down, the bucket curls through the
  /// soil along its own arc, then lifts out with the load. Holding Space runs
  /// one cycle after another, each starting from the floor the last left,
  /// until the bucket is full.
  startDigCycle(machine) {
    const arm = machine.arm;
    const rotations = {
      boom: arm.boom.rotation.x,
      stick: arm.stick.rotation.x,
      bucket: arm.bucket.rotation.x,
      yaw: arm.house.rotation.y
    };

    // The working spot is where the stock bite already reaches, which is a
    // reach the arm can still put down from: the floor is a finger under the
    // ground there, and the bite goes half a metre deeper again. Both poses
    // keep the teeth at the same reach, so the arm reaches into the pit
    // instead of swinging away from it.
    const stock = this.armPose(machine, ARM_POSES.bite.boom, ARM_POSES.bite.stick, ARM_POSES.bite.bucket);
    const floor = stock.y - stock.above - 0.04;
    const dig = this.solveArm(machine, stock.z, floor, ARM_POSES.dig.bucket);
    const bite = this.solveArm(machine, stock.z, floor - 0.55, ARM_POSES.bite.bucket);

    arm.boom.rotation.x = rotations.boom;
    arm.stick.rotation.x = rotations.stick;
    arm.bucket.rotation.x = rotations.bucket;
    arm.house.rotation.y = rotations.yaw;
    machine.group.updateWorldMatrix(true, true);

    // The teeth cut from the moment they touch ground — on the way down as
    // well as through the curl — so the bucket never sinks into solid soil.
    machine.digStroke = true;
    machine.lastToothX = null;
    machine.lastToothZ = null;
    this.audio.hydraulic(0.3);
    this.playArm(machine, [
      {
        pose: { ...ARM_POSES.dig, boom: dig.boom, stick: dig.stick },
        duration: 0.45,
        onDone: () => {
          if (machine.arm.load) machine.arm.load.visible = machine.fill > 0.05;
        }
      },
      {
        pose: { ...ARM_POSES.bite, boom: bite.boom, stick: bite.stick },
        duration: 0.6,
        onDone: () => {
          machine.digStroke = false;
          this.audio.hydraulic(0.5);
          if (machine.fill >= 1) {
            this.digging = false;
            this.audio.chime();
            haptic('hydraulic');
            this.toast('Bucket full — press Space to tip it.');
          }
        }
      },
      { pose: ARM_POSES.lift, duration: 0.45 }
    ]);
  }

  /// The bucket's teeth dragging through the ground. Each cut takes the soil
  /// under the teeth down to the teeth themselves, swept from where they last
  /// were: the stroke leaves a trench, and the bucket only fills with what it
  /// actually cut.
  carveSoil(machine, dt) {
    const arm = machine.arm;
    if (!arm?.teeth) return;

    // Bogged to the axles, the teeth can only stir the mud: the stroke stops.
    if (machine.bog > 0.5) {
      machine.digStroke = false;
      this.digging = false;
      return;
    }

    // A rolling machine drags the teeth across the surface instead of biting.
    if (Math.abs(machine.speed) > 1.2) return;

    // Sixteen cuts a second keep the teeth's path continuous on the ground
    // without uploading the heightfield on every frame.
    machine.digTimer -= dt;
    if (machine.digTimer > 0) return;
    machine.digTimer = 0.06;

    machine.group.updateWorldMatrix(true, true);
    arm.teeth.getWorldPosition(this.toothV);
    const x = this.toothV.x;
    const y = this.toothV.y;
    const z = this.toothV.z;

    const ground = this.terrain.heightAt(x, z);

    if (ground < -2.2) {
      machine.digStroke = false;
      this.digging = false;
      if (this.time - this.bedrockAt > 4) {
        this.bedrockAt = this.time;
        this.toast('Bedrock — the bucket will not go deeper here.');
      }
      return;
    }

    // Teeth above the ground take nothing, but they are still tracked so the
    // next cut sweeps only the bite, not the air on the way in.
    if (ground - y < 0.02) {
      machine.lastToothX = x;
      machine.lastToothZ = z;
      return;
    }

    const wet = this.terrain.wetnessAt(x, z);
    const firm = this.terrain.firmnessAt(x, z);
    const room = (1 - machine.fill) * this.bucketVolume;
    if (room < 0.02) {
      machine.lastToothX = x;
      machine.lastToothZ = z;
      return;
    }

    // The trench floor is where the teeth are, but never more than a bucket
    // deep below the surface: the teeth cannot reach under a cliff.
    const floor = Math.max(y, ground - 1.2);

    // Wet soil gives way faster than dry, rolled ground is hard to bite, baked
    // ground is harder still, and no single cut takes more than the bucket can
    // still hold.
    const budget = Math.min(
      room,
      0.3 * (1 + 0.7 * wet) * (1 - 0.6 * firm) * (1 - 0.4 * this.weather.heat)
    );

    const x0 = machine.lastToothX ?? x;
    const z0 = machine.lastToothZ ?? z;
    const removed = this.terrain.cutTo(x0, z0, x, z, 0.66, floor, budget, 1);
    machine.lastToothX = x;
    machine.lastToothZ = z;

    if (removed <= 0) return;

    machine.fill = Math.min(1, machine.fill + (removed / this.bucketVolume) * (1 + 0.6 * wet));
    if (machine.fill > 0.04) {
      arm.load.visible = true;
      arm.load.scale.set(1, 0.4 + machine.fill * 0.8, 1.5);
      arm.load.material.color.copy(this.dustColor).lerp(this.mudColor, wet);
    }

    if (this.time - this.digAt > 0.12) {
      this.digAt = this.time;
      this.audio.dig();
      this.spawnDust(x, z, 0.8, wet);
      this.dirt.burst(x, z, 2, { spread: 0.8, speed: 1.6, up: 2.2, wet });
    }

    this.hudTimer = 0;
  }

  /// The nearest crate or wreck close enough for the bucket to grab.
  findCrate(machine) {
    let best = null;
    let bestDistance = Infinity;

    for (const prop of this.debris) {
      if (prop.cleared || prop.lifted) continue;
      if (prop.kind !== 'crates' && prop.kind !== 'wrecks') continue;
      const distance = Math.hypot(prop.x - machine.x, prop.z - machine.z);
      if (distance < prop.radius + 4.5 && distance < bestDistance) {
        best = prop;
        bestDistance = distance;
      }
    }

    return best;
  }

  /// The arm swings onto the crate, closes on it and lifts it clear.
  liftCrate(machine, prop) {
    this.digging = false;
    const yaw = normalizeAngle(Math.atan2(prop.x - machine.x, prop.z - machine.z) - machine.heading);
    const dirX = Math.sin(machine.heading + yaw);
    const dirZ = Math.cos(machine.heading + yaw);

    this.playArm(machine, [
      {
        pose: { ...ARM_POSES.dig, yaw },
        duration: 0.4,
        onDone: () => {
          prop.lifted = true;
          prop.liftY = 0.3;
          // The load keeps the arm that has it and the arm keeps the load,
          // so an interrupted lift can let the load go again.
          prop.liftOwner = machine;
          machine.liftProp = prop;
          prop.vx = 0;
          prop.vz = 0;
          prop.x = machine.x + dirX * 4.0;
          prop.z = machine.z + dirZ * 4.0;
          this.audio.thud(0.6);
          this.spawnDust(prop.x, prop.z, 1.0);
        }
      },
      {
        pose: { ...ARM_POSES.curl, yaw },
        duration: 0.55,
        onDone: () => {
          haptic('hydraulic');
          this.breakDebris(prop, prop.kind === 'wrecks' ? 'Wreck lifted clear.' : 'Crate lifted clear.');
        }
      },
      { pose: ARM_POSES.rest, duration: 0.45 }
    ]);
  }

  /// The nearest pile of timber the crane's hook can reach.
  findTimber(machine) {
    let best = null;
    let bestDistance = Infinity;

    for (const prop of this.debris) {
      if (prop.cleared || prop.lifted) continue;
      if (prop.kind !== 'timber') continue;
      const distance = Math.hypot(prop.x - machine.hookX, prop.z - machine.hookZ);
      if (distance > CRANE_REACH || distance >= bestDistance) continue;
      best = prop;
      bestDistance = distance;
    }

    return best;
  }

  /// The hook takes the pile of timber up: the logs hang under it, and the
  /// crane drives them where they are wanted before setting them down.
  hoistTimber(machine, prop) {
    machine.liftProp = prop;
    prop.liftOwner = machine;
    prop.lifted = true;
    prop.liftY = 0.2;
    prop.vx = 0;
    prop.vz = 0;
    prop.x = machine.hookX;
    prop.z = machine.hookZ;

    this.audio.hydraulic(0.8);
    this.audio.thud(0.5);
    haptic('hydraulic');
    this.toast('Timber on the hook — drive it clear, then set it down.');
    this.hudTimer = 0;
  }

  /// Space again: the logs are set down where the hook is, and the crane is
  /// free to take another pile.
  setDownTimber(machine) {
    const prop = machine.liftProp;
    if (!prop) return;

    machine.liftProp = null;
    prop.liftOwner = null;
    prop.lifted = false;
    prop.liftY = 0;
    prop.group.rotation.x = 0;

    this.spawnDust(prop.x, prop.z, 0.9);
    this.audio.thud(0.45);
    haptic('impact');
    this.toast('Timber set down.');
    this.hudTimer = 0;
  }

  /// Swings the arm over and drops the bucket's load: into the dump truck when
  /// it is parked close enough, otherwise as a heap on the ground in front.
  tipBucket(machine) {
    this.digging = false;

    const truck = this.truck;
    const loading =
      !truck.loaded && !truck.tipping && Math.hypot(truck.x - machine.x, truck.z - machine.z) < 13;
    const yaw = loading
      ? normalizeAngle(Math.atan2(truck.x - machine.x, truck.z - machine.z) - machine.heading)
      : 0;

    this.playArm(machine, [
      {
        pose: { ...ARM_POSES.dump, yaw },
        duration: 0.55,
        onDone: () => {
          const load = machine.fill * this.bucketVolume;
          machine.fill = 0;
          machine.arm.load.visible = false;
          machine.arm.load.scale.set(1, 1, 1.5);

          // The heap falls where the bucket is, not at a point ahead of the
          // machine: the arm has swung out over the ground it is dropped on.
          machine.group.updateWorldMatrix(true, true);
          machine.arm.teeth.getWorldPosition(this.toothV);
          const x = this.toothV.x;
          const z = this.toothV.z;

          if (loading) {
            // The bucket is the ground the excavator dug: the bed takes dirt.
            truck.material = 'dirt';
            if (truck.cargoMat) truck.cargoMat.color.setHex(looseMaterial('dirt').colour);
            truck.loadVolume = (truck.loadVolume ?? 0) + load;
            truck.cargo.visible = true;

            if (truck.loadVolume >= (truck.haulVolume || this.truckVolume) - 0.01) {
              truck.loaded = true;
              this.audio.chime();
              this.toast('Bed full — drive out and tip it anywhere.');
            } else {
              this.toast(`Loaded ${truck.loadVolume.toFixed(1)} of ${truck.haulVolume || this.truckVolume} m³ — keep digging.`);
            }

            this.audio.pour(0.7);
            haptic('grader');
          } else {
            this.terrain.addHeap(x, z, load);
            this.spawnDust(x, z, 1.6);
            this.dirt.burst(x, z, 6, { spread: 1.8, speed: 2.6, up: 3.0, wet: 0.2 });
            this.dirt.scatter(x, z, 3.0, 8, 0.2);
            this.audio.pour(1.2);
            haptic('grader');
            this.toast('Load tipped — a heap to push, grade or dig again.');
          }

          this.hudTimer = 0;
        }
      },
      { pose: ARM_POSES.rest, duration: 0.5 }
    ]);
  }

  /// The bin the machine is standing at, or null away from the depot: the
  /// nearest one it can reach from where it stands, so pulling up beside a
  /// pile is all it takes to load from it.
  findSupply(machine) {
    let best = null;
    let bestDistance = Infinity;

    for (const bin of this.world.depotBins) {
      const distance = Math.hypot(machine.x - bin.x, machine.z - bin.z) - bin.radius;
      if (distance > 6.5 || distance >= bestDistance) continue;
      best = bin;
      bestDistance = distance;
    }

    return best;
  }

  /// Loads the dump truck from a bin. The bed fills at once with that
  /// material and the heap in it takes the material's colour, so what the
  /// truck is carrying reads from the seat.
  loadTruck(machine, bin) {
    const material = looseMaterial(bin.id);
    machine.material = material.id;
    machine.loaded = true;
    const capacity = machine.haulVolume || (machine.type === 'mixer' ? this.mixerVolume : this.truckVolume);
    machine.loadVolume = capacity;
    machine.cargo.visible = true;
    if (machine.cargoMat) machine.cargoMat.color.setHex(material.colour);

    this.audio.pour(0.9);
    this.audio.chime();
    haptic('grader');
    this.toast(
      machine.type === 'mixer'
        ? `Drum loaded with ${material.name} — drive anywhere and run it out.`
        : `Bed loaded with ${material.name} — drive anywhere and tip it.`
    );
    this.hudTimer = 0;
  }

  /// The dump truck tips its bed behind it. The bed rears up on its hinge
  /// until the load starts to slide, the tailgate swings out of the way and
  /// the material runs out of the back a shovelful at a time: it falls as a
  /// stream of clods and builds the heap it lands in, which stays where it
  /// fell. Onto the pad the load counts and the pad's heap grows a step.
  tipTruck(machine) {
    const volume = machine.loadVolume ?? (machine.haulVolume || this.truckVolume);
    if (volume <= 0.01 || machine.tipping) return;

    machine.loaded = false;
    // The tip runs on its own from here, so the player can drive off and
    // leave the load lying behind the truck in a trail.
    machine.tipping = {
      time: 0,
      volume,
      // The material the bed was loaded with: the heap it lands in keeps it.
      material: machine.material ?? 'dirt',
      // A part load runs out faster than a full bed, but the bed still has
      // to come up and go down again around it.
      pourTime: TIP_POUR * (0.45 + 0.55 * Math.min(1, volume / (machine.haulVolume || this.truckVolume))),
      poured: 0,
      // The material that has left the bed but is not yet in the ground.
      drop: 0,
      pouring: false,
      onPad: false,
      finished: false,
      stepAt: 0,
      dustAt: 0,
      soundAt: 0
    };

    this.audio.hydraulic(1);
    haptic('hydraulic');
    this.hudTimer = 0;
  }

  /// The bed comes up, pours and comes down again on its own. The lip moves
  /// with the bed, so the stream leaves where the truck is standing: driving
  /// off mid-tip lays the load out in a trail instead of a single heap.
  updateTipping(machine, dt) {
    const tip = machine.tipping;
    const parts = machine.group.userData;
    if (!tip || !parts.bed) return;

    tip.time += dt;

    const pourStart = TIP_RAISE * 0.65;
    const pourEnd = pourStart + tip.pourTime;
    const holdEnd = pourEnd + 0.35;
    const lowerEnd = holdEnd + TIP_LOWER;

    // Rears up, waits over the heap and comes back down flat again.
    let lift = 1;
    if (tip.time < pourStart) lift = smooth(tip.time / pourStart);
    else if (tip.time >= holdEnd) lift = 1 - smooth((tip.time - holdEnd) / TIP_LOWER);

    parts.bed.rotation.x = -TIP_ANGLE * lift;
    // The gate falls open as the bed comes up, and shuts as it goes down.
    if (parts.tailgate) parts.tailgate.rotation.x = GATE_SWING * smooth((lift - 0.18) / 0.55);

    // The lip sits on the bed, so the world matrix has to catch up with it.
    machine.group.updateWorldMatrix(true, true);

    if (parts.pour && !tip.finished && tip.time >= pourStart) {
      parts.pour.getWorldPosition(this.pourV);
      const x = this.pourV.x;
      const z = this.pourV.z;
      const wet = this.terrain.wetnessAt(x, z);

      if (!tip.pouring) {
        tip.pouring = true;
        const pad = this.world.pad;
        tip.onPad =
          Math.abs(machine.x - pad.x) < PAD_HALF && Math.abs(machine.z - pad.z) < PAD_HALF;
        this.audio.pour(1.2);
        haptic('grader');
      }

      if (tip.poured < tip.volume) {
        const amount = Math.min(tip.volume - tip.poured, (tip.volume / tip.pourTime) * dt);
        tip.poured += amount;
        tip.drop += amount;
        machine.loadVolume = Math.max(0, tip.volume - tip.poured);
        if (machine.cargo) {
          // The load slides back down the tipped bed as it runs out of it.
          const left = 1 - tip.poured / tip.volume;
          machine.cargo.scale.y = 0.06 + 0.94 * left;
          machine.cargo.position.z = -2.2 + left;
        }

        // The stream: clods let go of the lip, fall and settle where they land.
        const grains = clamp(Math.round(amount * 18), 1, 4);
        for (let i = 0; i < grains; i++) {
          this.dirt.spawn(
            x + (this.random() - 0.5) * 1.0,
            this.pourV.y - this.random() * 0.3,
            z + (this.random() - 0.5) * 1.0,
            {
              vx: (this.random() - 0.5) * 0.9,
              vy: -0.3 - this.random() * 0.9,
              vz: (this.random() - 0.5) * 0.9,
              scale: 0.45 + this.random() * 0.7,
              wet
            }
          );
        }

        // The heap grows a step at a time under the lip, where it all lands:
        // ten steps a second keep up with the stream without uploading the
        // heightfield on every frame.
        tip.stepAt -= dt;
        if (tip.stepAt <= 0 && tip.drop > 0.0005) {
          tip.stepAt = 0.1;
          if (!tip.onPad) {
            this.terrain.addHeap(x, z, tip.drop);
            // The heap that lands keeps the material it was carried in, so
            // the load reads on the ground where it was tipped.
            this.terrain.layMaterial(x, z, 2.3, tip.material, 0.85);
          }
          tip.drop = 0;
        }

        // The falling material throws a little dust where it piles up.
        tip.dustAt -= dt;
        if (tip.dustAt <= 0) {
          tip.dustAt = 0.18;
          this.spawnDust(x, z, 1.1, wet);
        }

        tip.soundAt -= dt;
        if (tip.soundAt <= 0) {
          tip.soundAt = 0.5;
          this.audio.thud(0.22);
        }
      }

      // The bed is empty: onto the pad the load counts, anywhere else the
      // heap it made simply lies there to be pushed, graded or dug again.
      if (tip.poured >= tip.volume - 0.001) {
        tip.finished = true;
        machine.loadVolume = 0;
        if (machine.cargo) {
          machine.cargo.visible = false;
          machine.cargo.scale.y = 1;
          machine.cargo.position.z = -1.2;
        }

        if (tip.onPad) {
          this.world.deliverLoad();
          this.bank += 1;
          this.recordWork('loads', machine.name, 'tipped a load on the pad');
          this.audio.chime();
          haptic('clear');
          this.toast(`Load delivered to the pad (${this.tally.loads}).`);
        } else {
          this.toast(
            machine.type === 'mixer'
              ? 'Drum run out — the mix lies behind the truck.'
              : 'Bed tipped — the load lies behind the truck.'
          );
        }

        this.hudTimer = 0;
      }
    }

    // Down and shut: the truck is ready for another load.
    if (tip.time >= lowerEnd) {
      parts.bed.rotation.x = 0;
      if (parts.tailgate) parts.tailgate.rotation.x = 0;
      machine.tipping = null;
    }
  }

  /// Loads shoved by the machines: they slide, tumble and give way.
  updateProps(dt) {
    const machine = this.machines[this.active];
    const hold = 2.3;

    for (const prop of this.debris) {
      if (prop.cleared) continue;

      // Held in the excavator's bucket or on the crane's hook: it hangs in
      // the air, off the road, at whatever height the machine lifts it to.
      if (prop.lifted) {
        const owner = prop.liftOwner;

        if (owner && owner.liftProp === prop) {
          const ground = this.terrain.heightAt(prop.x, prop.z);
          const target =
            owner.type === 'crane' ? Math.max(0.3, owner.liftHeight - ground) : 2.8;
          prop.liftY = Math.min(target, prop.liftY + dt * 2.6);
          prop.group.position.set(prop.x, ground + prop.liftY, prop.z);
          prop.group.rotation.x = owner.type === 'crane' ? 0 : -0.35;
          continue;
        }

        // The arm was asked for something else before it had the load clear:
        // the load drops back on the ground, where it can be shoved, graded
        // and broken again, rather than hanging out of reach for good.
        prop.lifted = false;
        prop.liftY = 0;
        prop.liftOwner = null;
        prop.group.rotation.x = 0;
        this.spawnDust(prop.x, prop.z, 0.6);
      }

      const speed = Math.hypot(prop.vx, prop.vz);
      if (speed > 0.02) {
        prop.x += prop.vx * dt;
        prop.z += prop.vz * dt;

        const damping = Math.pow(0.06, dt);
        prop.vx *= damping;
        prop.vz *= damping;

        prop.group.rotation.y += (prop.vx - prop.vz) * dt * 0.22;
        prop.group.rotation.z = clamp(prop.vz * prop.vx * 0.05, -0.35, 0.35);
        if (speed > 1.6) this.spawnDust(prop.x, prop.z, 0.7);
      }

      const dx = prop.x - machine.x;
      const dz = prop.z - machine.z;
      const distance = Math.hypot(dx, dz);
      const contact = prop.radius + hold;

      if (distance < contact && distance > 0.01) {
        const nx = dx / distance;
        const nz = dz / distance;
        const overlap = contact - distance;

        prop.x += nx * overlap * 0.85;
        prop.z += nz * overlap * 0.85;

        const machineSpeed = Math.abs(machine.speed);
        const shove = ((0.7 + machineSpeed * 1.3) / prop.mass) * dt * 2.4;
        prop.vx += nx * shove;
        prop.vz += nz * shove;

        machine.speed *= Math.pow(0.35, dt * prop.mass);
        if (prop.breakable) {
          prop.health -= ((machineSpeed * 0.22 + 0.1) * dt) / prop.mass;
        }

        if (machineSpeed > 0.8 && this.time - prop.hitAt > 0.4) {
          prop.hitAt = this.time;
          this.audio.thud(clamp(0.3 + machineSpeed * 0.14, 0.3, 1));
          this.spawnDust(prop.x, prop.z, 0.9);
          haptic('impact');
        }

        // Shoved into the water or right off the island, a loose load is
        // lost. Timber is only moved, never broken or lost.
        if (prop.breakable) {
          const intoWater = this.terrain.heightAt(prop.x, prop.z) < WATER_LEVEL + 0.15;
          if (prop.health <= 0 || intoWater || Math.abs(prop.x) > 146 || Math.abs(prop.z) > 146) {
            this.breakDebris(prop);
            continue;
          }
        }
      }

      const ground = this.terrain.heightAt(prop.x, prop.z);
      prop.group.position.set(prop.x, ground, prop.z);
    }
  }

  breakDebris(prop, message = null) {
    // Sawn timber never breaks apart: it is shoved, hoisted and set down.
    if (prop.kind === 'timber') return;
    if (prop.cleared) return;
    prop.cleared = true;
    prop.liftOwner = null;
    prop.group.visible = false;
    if (prop.shadow) prop.shadow.visible = false;

    const colors = {
      timber: 0x9a6f3a,
      rocks: 0x7d7668,
      blocks: 0xa9a394,
      crates: 0xb07f45,
      wrecks: 0x8c3a2c
    };
    const color = colors[prop.kind] ?? 0x7d7668;
    // Material caught in the bucket breaks apart in the air above the ground.
    const lift = prop.lifted ? Math.max(1.5, prop.liftY) : 0.7;
    const ground = this.terrain.heightAt(prop.x, prop.z) + lift;

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + this.random() * 0.7;
      this.spawnFragment(
        prop.x,
        ground + 0.7,
        prop.z,
        color,
        Math.cos(angle) * (1.8 + this.random() * 2.2),
        2.4 + this.random() * 2.2,
        Math.sin(angle) * (1.8 + this.random() * 2.2)
      );
    }

    this.spawnDust(prop.x, prop.z, 1.7);
    this.dirt.burst(prop.x, prop.z, 5, { spread: 1.8, speed: 2.4, up: 2.8 });
    this.audio.crunch(1);
    haptic('clear');

    // A wreck the machines broke apart is one more cleared from the site.
    if (prop.kind === 'wrecks') {
      this.recordWork('cleared', this.machines[this.active].name, 'cleared a wreck from the site');
    }

    this.toast(message ?? (prop.kind === 'wrecks' ? 'Wreck cleared from the site.' : 'Load broken apart.'));
    this.queueRespawn();
    this.hudTimer = 0;
  }

  initEffectPools() {
    this.puffs = [];
    for (let i = 0; i < 12; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xa08256,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 6), material);
      mesh.visible = false;
      this.root.add(mesh);
      this.puffs.push({ mesh, life: 1, scale: 1, peak: 0.45, duration: 0.5, rise: 0 });
    }

    this.fragments = [];
    for (let i = 0; i < 24; i++) {
      const material = new THREE.MeshStandardMaterial({
        color: 0x7d7668,
        roughness: 0.95,
        flatShading: true
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.5), material);
      mesh.visible = false;
      this.root.add(mesh);
      this.fragments.push({ mesh, vx: 0, vy: 0, vz: 0, life: 1 });
    }
  }

  /// A puff of what the ground throws up: dry dust off plain dirt, a darker
  /// wet spatter off mud.
  spawnDust(x, z, scale = 1, wet = 0) {
    const puff = this.puffs.find((entry) => entry.life >= 1);
    if (!puff) return;

    const mud = clamp(wet, 0, 1);
    puff.life = 0;
    puff.duration = 0.5;
    puff.rise = 0;
    puff.scale = scale * 0.45;
    puff.peak = 0.3 * (1 - 0.3 * mud);
    puff.mesh.visible = true;
    puff.mesh.position.set(
      x + (this.random() - 0.5) * 1.6,
      this.terrain.heightAt(x, z) + 0.9,
      z + (this.random() - 0.5) * 1.6
    );
    puff.mesh.scale.setScalar(puff.scale);
    puff.mesh.material.color.copy(this.dustColor).lerp(this.mudColor, mud);
    puff.mesh.material.opacity = puff.peak;
  }

  /// Steam off hot asphalt: pale, slow and drifting up, rather than the brown
  /// dust the ground throws.
  spawnSteam(x, z, scale = 1) {
    const puff = this.puffs.find((entry) => entry.life >= 1);
    if (!puff) return;

    puff.life = 0;
    puff.duration = 1.6;
    puff.rise = 0.8;
    puff.scale = scale * 0.45;
    puff.peak = 0.26;
    puff.mesh.visible = true;
    puff.mesh.position.set(
      x + (this.random() - 0.5) * 1.4,
      this.terrain.heightAt(x, z) + 1.0,
      z + (this.random() - 0.5) * 1.4
    );
    puff.mesh.scale.setScalar(puff.scale);
    puff.mesh.material.color.set(0xd9d7cf);
    puff.mesh.material.opacity = puff.peak;
  }

  spawnFragment(x, y, z, color, vx, vy, vz) {
    const fragment = this.fragments.find((entry) => entry.life >= 1);
    if (!fragment) return;

    fragment.life = 0;
    fragment.vx = vx;
    fragment.vy = vy;
    fragment.vz = vz;
    fragment.mesh.visible = true;
    fragment.mesh.position.set(x, y, z);
    fragment.mesh.rotation.set(this.random() * 3, this.random() * 3, this.random() * 3);
    fragment.mesh.scale.setScalar(1);
    fragment.mesh.material.color.set(color);
  }

  updatePuffs(dt) {
    for (const puff of this.puffs) {
      if (puff.life >= 1) continue;

      puff.life = Math.min(1, puff.life + dt / puff.duration);
      puff.mesh.position.y += puff.rise * dt * (1 - puff.life * 0.5);
      puff.mesh.scale.setScalar(puff.scale * (1 + puff.life * 1.1));
      puff.mesh.material.opacity = puff.peak * (1 - puff.life);
      puff.mesh.quaternion.copy(this.game.camera.quaternion);

      if (puff.life >= 1) puff.mesh.visible = false;
    }
  }

  updateFragments(dt) {
    for (const fragment of this.fragments) {
      if (fragment.life >= 1) continue;

      fragment.life = Math.min(1, fragment.life + dt / 1.7);
      fragment.vy -= 20 * dt;
      fragment.mesh.position.x += fragment.vx * dt;
      fragment.mesh.position.y += fragment.vy * dt;
      fragment.mesh.position.z += fragment.vz * dt;
      fragment.mesh.rotation.x += dt * 4;
      fragment.mesh.rotation.z += dt * 3;

      const ground = this.terrain.heightAt(fragment.mesh.position.x, fragment.mesh.position.z) + 0.2;
      if (fragment.mesh.position.y < ground) {
        fragment.mesh.position.y = ground;
        fragment.vy *= -0.25;
        fragment.vx *= 0.6;
        fragment.vz *= 0.6;
      }

      fragment.mesh.scale.setScalar(Math.max(0.05, 1 - fragment.life));
      if (fragment.life >= 1) fragment.mesh.visible = false;
    }
  }

  /// Houses and power poles are solid: the machines bump off them.
  collideWorld(machine) {
    for (const collider of this.world.colliders) {
      const dx = machine.x - collider.x;
      const dz = machine.z - collider.z;
      const distance = Math.hypot(dx, dz);
      const reach = collider.radius + 2.1;
      if (distance >= reach || distance < 0.01) continue;

      const nx = dx / distance;
      const nz = dz / distance;
      machine.x = collider.x + nx * reach;
      machine.z = collider.z + nz * reach;
      machine.speed *= 0.2;

      if (this.time - this.bumpAt > 0.5) {
        this.bumpAt = this.time;
        this.audio.thud(0.5);
        haptic('impact');
        this.spawnDust(machine.x, machine.z, 0.8);
      }
    }
  }

  /// Trees are not piles that vanish: a machine driven into one knocks it over.
  /// It leans away from the machine, falls under its own weight and lands,
  /// where it lies until the mulcher's drum chips it up.
  updateTrees(dt) {
    // Whatever finished falling this frame hits the ground with a thud.
    while (this.world.treeLanded.length > 0) {
      const tree = this.world.treeLanded.pop();
      this.spawnDust(tree.x, tree.z, 1.6);
      this.dirt.burst(tree.x, tree.z, 4, { spread: 1.6, speed: 2.0, up: 2.2 });
      this.audio.thud(0.9);
      this.camJolt = Math.max(this.camJolt, 0.12);
      haptic('impact');
    }

    const machine = this.machines[this.active];
    if (Math.abs(machine.speed) < 0.6) return;

    for (const tree of this.world.trees) {
      if (tree.state === 'gone') continue;
      if (Math.hypot(tree.x - machine.x, tree.z - machine.z) > machine.radius + 2.4) continue;

      const dirX = tree.x - machine.x;
      const dirZ = tree.z - machine.z;
      const length = Math.hypot(dirX, dirZ) || 1;

      if (machine.type === 'mulcher' && this.mulching) {
        // The drum is spinning: the tree is chipped where it stands, standing
        // or already lying on the ground.
        this.clearTree(tree);
      } else if (this.world.toppleTree(tree, dirX / length, dirZ / length)) {
        machine.speed *= 0.8;
        this.spawnDust(tree.x, tree.z, 0.9);
        this.audio.crunch(0.7);
        this.audio.thud(0.35);
        haptic('impact');
        this.toast('Tree knocked over — the mulcher can chip it up.');
      }
      break;
    }
  }

  async loadVersion() {
    try {
      const response = await fetch('game.json', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (data.version) {
        this.version = String(data.version);
        this.refreshHud();
      }
    } catch {
      // The fallback stays; the game still knows which version it is running.
    }
  }

  // --- weather, sky, time ----------------------------------------------

  setWeather(name) {
    const config = {
      Clear: { rain: 0, fog: 0.06, snow: 0, heat: 0, duration: 60 },
      Rain: { rain: 0.6, fog: 0.16, snow: 0, heat: 0, duration: 20 },
      Storm: { rain: 1, fog: 0.36, snow: 0, heat: 0, duration: 12 },
      Fog: { rain: 0, fog: 0.85, snow: 0, heat: 0, duration: 16 },
      Snow: { rain: 0, fog: 0.55, snow: 1, heat: 0, duration: 30 },
      Heatwave: { rain: 0, fog: 0.12, snow: 0, heat: 1, duration: 24 }
    };
    const chosen = config[name];
    if (!chosen) return;
    this.weather.name = name;
    this.weather.targetRain = chosen.rain;
    this.weather.targetFog = chosen.fog;
    this.weather.targetSnow = chosen.snow;
    this.weather.targetHeat = chosen.heat;
    this.weather.timer = chosen.duration;
  }

  updateWeather(dt) {
    // A held weather cycle stops the clock but not the sky: the weather that
    // is already running goes on reaching the ground, it just never turns.
    if (this.weatherCycle) {
      this.weather.timer -= dt;
      if (this.weather.timer <= 0) {
        // A heatwave bakes the ground dry, rain runs in and builds into a
        // storm, the fog lifts, snow settles, and a clear spell melts it.
        const order = ['Clear', 'Heatwave', 'Rain', 'Storm', 'Fog', 'Snow'];
        const index = (order.indexOf(this.weather.name) + 1) % order.length;
        this.setWeather(order[index]);
      }
    }
    const blend = 1 - Math.exp(-0.7 * dt);
    this.weather.rain += (this.weather.targetRain - this.weather.rain) * blend;
    this.weather.fog += (this.weather.targetFog - this.weather.fog) * blend;
    this.weather.snow += (this.weather.targetSnow - this.weather.snow) * blend;
    this.weather.heat += (this.weather.targetHeat - this.weather.heat) * blend;

    // The rain reaches the ground: what the machines turn over soaks into mud,
    // and a clear spell or a heatwave dries it back to plain dirt. Snow falls
    // on everything and settles white until it melts.
    this.terrain.updateWetness(this.weather.rain, dt, this.weather.heat);
    this.terrain.updateSnow(this.weather.snow, this.weather.heat, dt);

    // Thunder rolls through a storm; a clear day has small birds in it.
    this.thunderTimer -= dt;
    if (this.thunderTimer <= 0) {
      this.thunderTimer = 9 + this.random() * 14;
      if (this.weather.name === 'Storm' && this.weather.rain > 0.6) this.audio.thunder();
    }

    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 8 + this.random() * 13;
      if (this.weather.name === 'Clear' && this.timeOfDay > 0.25 && this.timeOfDay < 0.8) {
        this.audio.birds();
      }
    }
  }

  /// The lowest point across the river channel at (x): the gap the water runs
  /// through. It is the river's own bed until something is pushed into it.
  readSill(x) {
    const center = riverZAt(x);
    const half = riverHalfAt(x);
    let sill = Infinity;
    for (let i = 0; i <= 6; i++) {
      const z = center - half + (i / 6) * half * 2;
      const h = this.terrain.heightAt(x, z);
      if (h < sill) sill = h;
    }
    return sill;
  }

  /// Reads the river for a dam: the lowest gap across the channel at each
  /// station along the course. A station whose gap has been closed with sand
  /// above the water is a dam, and the highest one is what the whole river is
  /// held behind. A shallow bend or an island is not a dam, so the sill is
  /// read against the opening the valley had before anything was pushed in.
  scanDam(dt) {
    this.damTimer -= dt;
    if (this.damTimer > 0) return;
    this.damTimer = 0.5;

    let crest = -Infinity;
    let at = 0;
    let bank = -Infinity;
    let bankAt = -1;
    let index = 0;

    for (let x = -138; x <= 138; x += 4) {
      const sill = this.readSill(x);
      const rise = sill - this.riverSills[index++];
      if (rise < 0.25) continue;

      // Sand piled in the channel, whether it has closed it or not: the site
      // plan shows the bank as it is being built.
      if (rise > bank) {
        bank = rise;
        bankAt = x;
      }

      // The gap has to be closed above the water: a channel still open
      // below the surface lets the river run through, and a bank left under
      // the water is no dam at all.
      if (sill < WATER_LEVEL + 0.15) continue;
      if (sill > crest) {
        crest = sill;
        at = x;
      }
    }

    this.dam.crest = crest;
    this.dam.bankAt = bankAt;
    this.dam.x = crest > -Infinity ? at : bankAt;

    // The river answers the dam: a ridge closing the channel holds the water
    // back, so the flood stops charging and falls away behind the sand.
    const holding = crest > -Infinity;
    if (holding === this.dam.holding) return;
    this.dam.holding = holding;

    if (!holding) {
      if (this.flood > 0.08) {
        this.toast('The channel is open — the river is rising again.');
        this.hudTimer = 0;
      }
      return;
    }

    this.audio.chime();
    haptic('clear');
    this.hudTimer = 0;
    this.toast(
      this.flood > 0.05
        ? 'The sand dam holds — the river is falling back.'
        : 'The sand dam closes the channel — the road is safe from the flood.'
    );
  }

  /// The river answers the weather and the dam the player builds in it. Steady
  /// rain charges it; once it has had enough the water climbs out of its
  /// channel and over the banks along the whole course, and a dry spell drains
  /// it away again. A dam of sand across the channel holds all of that back:
  /// while it stands, the river cannot rise and falls away behind the sand.
  updateFlood(dt) {
    const rain = this.weather.rain;
    this.scanDam(dt);

    if (this.dam.holding) {
      if (this.flood > 0) this.flood = Math.max(0, this.flood - dt / 14);
    } else if (rain > 0.2) {
      this.flood = Math.min(1, this.flood + dt / 26);
    } else if (rain < 0.12) {
      this.flood = Math.max(0, this.flood - dt / 40);
    }

    this.river.level = WATER_LEVEL + FLOOD_RISE * this.flood;
    this.world.setWaterLevel(this.river.level, this.flood);

    // The water marks the banks it ran over: they are left churned and wet,
    // and dry back out with the rest of the ground.
    if (this.river.level > -0.8 && this.time - this.river.markAt > 1.2) {
      this.river.markAt = this.time;
      // The whole course is marked as one burst, so the banks are painted
      // once for the flood rather than once for every stretch of river.
      this.terrain.beginPaint();
      for (let x = -144; x <= 144; x += 12) {
        const center = riverZAt(x);
        const bank = riverHalfAt(x) + 10;
        this.terrain.soak(x - 8, x + 8, center - bank, center + bank, this.river.level);
      }
      this.terrain.endPaint();
    }
  }

  /// The flood watch: the river charging toward the little town, and the sand
  /// dam the player builds across the channel. A rain that charges the river
  /// starts the watch; water in the town's streets floods it; a flood that
  /// passes without reaching them is the town saved. The sand dam holding is
  /// what keeps them dry.
  updateTown(dt) {
    const town = this.world.town;
    if (!town) return;

    const watch = this.watch;
    const rain = this.weather.rain;
    const inTown = this.river.level > town.ground + 0.3;

    if (watch.state === 'calm') {
      if (rain > 0.3) {
        watch.state = 'rising';
        this.toast('Flood watch — rain is charging the river. Build a sand dam to hold it.');
        this.audio.tick();
        haptic('tick');
        this.hudTimer = 0;
      }
      return;
    }

    if (watch.state === 'saved') {
      // The river has fallen away again: the next rain brings a new watch.
      if (this.flood < 0.15) watch.state = 'calm';
      return;
    }

    if (inTown) {
      if (watch.state !== 'flooded') {
        watch.state = 'flooded';
        this.toast('The flood is in the town — the cottages are standing in water.');
        this.audio.thud(1);
        haptic('impact');
        this.hudTimer = 0;
      }

      // Water at the doorsteps, made a few times a second rather than on
      // every frame of the flood.
      if (this.time - watch.townAt > 1.4) {
        watch.townAt = this.time;
        const house = town.houses[Math.floor(this.random() * town.houses.length)];
        this.spawnDust(house.x, house.z, 1.4, 1);
      }
      return;
    }

    if (watch.state === 'flooded') {
      // The water has drained back out of the streets and the town dries.
      watch.state = 'calm';
      this.toast('The water has drained out of the streets.');
      this.hudTimer = 0;
      return;
    }

    // Rising and dry: once the rain has passed and the river is falling,
    // the town has come through.
    if (rain < 0.15 && this.flood < 0.35) {
      watch.state = 'saved';
      this.toast('Town saved — the flood ran past the streets.');
      this.audio.chime();
      haptic('clear');
      this.hudTimer = 0;
    }
  }

  /// Whether the flood is over the ground at (x, z).
  underFlood(x, z) {
    return this.terrain.heightAt(x, z) < this.river.level;
  }

  updateRain(dt) {
    const rain = this.weather.rain;
    const snow = this.weather.snow;

    const opacity = clamp(Math.max(rain * 1.15, snow * 0.9), 0, 0.95);
    this.rainMaterial.opacity = opacity;
    this.rain.visible = opacity > 0.05;
    if (!this.rain.visible) return;

    // The same particles carry both: rain is small and blue-grey, snow is a
    // bigger white flake that falls slowly and sways on the way down.
    this.rainMaterial.size = mix(0.42, 0.95, snow);
    this.rainMaterial.color.copy(this.rainBlue).lerp(this.rainWhite, snow);

    const machine = this.machines[this.active];
    this.rain.position.set(machine.x, 0, machine.z);

    const attribute = this.rain.geometry.attributes.position;
    const array = attribute.array;
    const fall = dt * mix(30, 4.5, snow);
    const sway = dt * 2.2 * snow;
    for (let i = 0; i < array.length; i += 3) {
      array[i + 1] -= fall;
      if (array[i + 1] < 0) array[i + 1] += 34;

      if (sway > 0) {
        array[i] += Math.sin(this.time * 0.9 + array[i + 1] * 0.4) * sway;
        if (array[i] > 42.5) array[i] -= 85;
        else if (array[i] < -42.5) array[i] += 85;
      }
    }
    attribute.needsUpdate = true;
  }

  updateSky(dt) {
    // A held day and night cycle keeps the sun at the hour it reached: the
    // daylight, the lamps and the sky all stand where they are.
    if (this.daynightCycle) this.timeOfDay = (this.timeOfDay + dt / 300) % 1;
    const sunAngle = (this.timeOfDay - 0.25) * Math.PI * 2;
    const elevation = Math.sin(sunAngle);

    this.sun.position.set(
      Math.cos(sunAngle) * 140,
      Math.max(elevation, 0.03) * 160 + 6,
      80
    );
    const daylight = clamp(elevation * 1.9 + 0.16, 0, 1);
    // After the sun drops below the rim the site turns to its own lights.
    this.night = clamp(-elevation * 6, 0, 1);
    this.sun.intensity = clamp(elevation, 0, 1) * 2.6 + 0.06;
    this.sun.color.copy(this.sunWarm).lerp(this.sunWhite, clamp(elevation * 1.8, 0, 1));
    // A heatwave comes with a hotter, paler sun; snow clouds take the strength
    // out of it. The ground under the sky is what carries the difference.
    this.sun.color.lerp(this.heatSun, this.weather.heat * 0.55);
    this.sun.intensity *= (1 - 0.5 * this.weather.snow) * (1 + 0.12 * this.weather.heat);
    this.hemi.intensity = 0.3 + daylight * 1.25;
    this.ambient.intensity = 0.16 + daylight * 0.12;

    this.skyColor.copy(this.nightSky).lerp(this.daySky, daylight);
    const dusk = Math.max(0, 1 - Math.abs(elevation - 0.06) / 0.3);
    this.skyColor.lerp(this.duskSky, dusk * 0.45);
    this.skyColor.lerp(this.stormSky, this.weather.rain * 0.6 + this.weather.fog * 0.28);
    // Snow and heat tint the sky by daylight: a night sky stays dark however
    // the weather turns.
    const weatherGlow = 0.25 + daylight * 0.75;
    this.skyColor.lerp(this.snowSky, this.weather.snow * 0.7 * weatherGlow);
    this.skyColor.lerp(this.heatSky, this.weather.heat * 0.4 * weatherGlow);

    this.root.background.copy(this.skyColor);
    this.root.fog.color.copy(this.skyColor);
    this.root.fog.near = mix(
      110,
      16,
      this.weather.fog * 0.85 + this.weather.rain * 0.35 + this.weather.snow * 0.6
    );
    this.root.fog.far = mix(
      330,
      90,
      this.weather.fog * 0.9 + this.weather.rain * 0.45 + this.weather.snow * 0.7
    );

    this.updateSkyVisuals(dt, elevation, daylight);
  }

  /// Repaints the sky dome for the hour and the weather, puts the sun where the
  /// light comes from and brings the stars up after dark. The dome's colours
  /// glide but are only rebuilt a few times a second: the palette moves slowly
  /// and this many vertices do not need per-frame work.
  updateSkyVisuals(dt, elevation, daylight) {
    const camera = this.game.camera;
    this.skyGroup.position.copy(camera.position);

    this.skyTimer -= dt;
    if (this.skyTimer > 0) return;
    this.skyTimer = 0.2;

    // Horizon first: the colour the fog and the background already melt into.
    // Overhead the same light goes deeper and bluer, so it reads as a dome.
    const horizon = this.skyColor;
    const zenith = this.skyScratch
      .copy(horizon)
      .multiplyScalar(0.74)
      .lerp(this.skyZenith, clamp(daylight * 0.62, 0, 1));

    const positions = this.skyDomePositions;
    const colors = this.skyDomeColors;
    for (let i = 0; i < positions.length; i += 3) {
      const blend = Math.pow(clamp(positions[i + 1] / SKY_RADIUS, 0, 1), 0.55);
      colors[i] = horizon.r + (zenith.r - horizon.r) * blend;
      colors[i + 1] = horizon.g + (zenith.g - horizon.g) * blend;
      colors[i + 2] = horizon.b + (zenith.b - horizon.b) * blend;
    }
    this.skyDome.geometry.attributes.color.needsUpdate = true;

    // The sun stands where the light comes from, and both sun and halo go out
    // behind the rim and in heavy weather.
    const cover = clamp(
      1 - this.weather.rain * 0.85 - this.weather.fog * 0.45 - this.weather.snow * 0.85,
      0,
      1
    );
    const direction = this.tmpDir.copy(this.sun.position).normalize();
    const reach = SKY_RADIUS - 26;

    this.sunDisc.position.copy(direction).multiplyScalar(reach);
    this.sunGlow.position.copy(this.sunDisc.position);
    this.sunDisc.lookAt(camera.position);
    this.sunGlow.lookAt(camera.position);

    this.sunDisc.visible = elevation > -0.02;
    this.sunDisc.material.opacity = clamp(elevation * 3.2, 0, 1) * cover;
    this.sunDisc.material.color.copy(this.sunWarm).lerp(this.sunWhite, clamp(elevation * 1.8, 0, 1));

    this.sunGlow.visible = elevation > -0.08;
    this.sunGlow.material.opacity = clamp(elevation * 2.6 + 0.06, 0, 1) * cover * 0.9;

    this.stars.visible = this.night > 0.02;
    this.stars.material.opacity = clamp(
      this.night * 1.15 - this.weather.rain * 0.7 - this.weather.fog * 0.3 - this.weather.snow * 0.9,
      0,
      1
    );
  }

  /// After dark the site works by machine light: each machine throws a pool of
  /// light on the dirt ahead of it, its roof beacon flashes slowly, and the
  /// yard lamps come on warm. Daylight puts them all out again.
  updateNightLights(dt) {
    const night = this.night;
    // The beacons breathe together on one slow pulse.
    const flash = 0.5 + 0.5 * Math.sin(this.time * 2.1);

    setMachineLights(night, flash);
    this.world.setLampLight(night, this.time);

    // The player's machine throws a real light. A pool of glow alone would not
    // pick a crate or a wreck out of the dark, and the night shift has to dig
    // and tip by it.
    const active = this.machines[this.active];
    const head = this.tmpDir.set(Math.sin(active.heading), 0, Math.cos(active.heading));
    this.workLight.position.set(
      active.x + head.x * 3.4,
      active.group.position.y + 3.1,
      active.z + head.z * 3.4
    );
    this.workLight.target.position.set(
      active.x + head.x * 13,
      active.group.position.y,
      active.z + head.z * 13
    );
    this.workLight.target.updateMatrixWorld();
    this.workLight.intensity = night * 90;
    this.workLight.visible = night > 0.02;

    // The pools ride with the machines as they drive, so they are laid a few
    // times a second: one left standing would light ground nobody is on.
    this.lightTimer -= dt;
    if (this.lightTimer > 0) return;
    this.lightTimer = 0.05;

    for (let i = 0; i < this.machines.length; i++) {
      const machine = this.machines[i];
      const pool = this.working[i];
      pool.setIntensity(night, 0.26);
      if (night < 0.02) continue;

      const ahead = 6.5;
      pool.lay(
        this.terrain,
        machine.x + Math.sin(machine.heading) * ahead,
        machine.z + Math.cos(machine.heading) * ahead,
        machine.heading,
        9.5,
        15
      );
    }
  }

  // --- the world moving under the player --------------------------------

  /// Keeps every fake shadow flat on the ground under the thing it belongs to,
  /// turned with the machine's heading and each pile's own rotation.
  updateShadows(dt) {
    for (const machine of this.machines) {
      if (machine.shadow) this.placeShadow(machine.shadow, machine.x, machine.z, machine.heading);
    }

    for (const prop of this.debris) {
      if (prop.cleared || !prop.shadow) continue;
      // A wreck or crate carried in the bucket leaves no shadow on the road.
      if (prop.lifted) {
        prop.shadow.visible = false;
        continue;
      }
      prop.shadow.visible = true;
      this.placeShadow(prop.shadow, prop.x, prop.z, prop.group.rotation.y);
    }

    for (const worker of this.crew) {
      if (worker.shadow) this.placeShadow(worker.shadow, worker.x, worker.z, worker.group.rotation.y);
    }
  }

  updateEffects(dt) {
    this.updatePuffs(dt);
    this.updateFragments(dt);
  }

  updateHudTimer(dt) {
    this.hudTimer -= dt;
    if (this.hudTimer > 0) return;
    this.hudTimer = 0.12;
    this.refreshHud();
    this.updatePrompt();
  }

  // --- keeping the site between sessions --------------------------------

  /// Puts the site back as it was left: the ground first, so everything else
  /// is stood on the ground it was on, then the road's debris and the piles
  /// that replaced it, the pad's heap and tally, and the machines.
  restoreSite(saved) {
    if (saved.ground) this.terrain.restore(saved.ground);
    if (saved.site) this.restoreSiteRecord(saved.site);
  }

  restoreSiteRecord(site) {
    // The road: the piles built for a fresh valley are taken away and the
    // saved ones stand where they were left, cleared ones still cleared.
    for (const prop of this.debris) {
      this.root.remove(prop.group);
      if (prop.shadow) this.root.remove(prop.shadow);
      prop.group.traverse((child) => {
        if (child.isMesh) child.geometry.dispose();
      });
    }
    this.debris.length = 0;

    for (const kept of site.props ?? []) {
      const group = this.buildDebris(kept.kind);
      group.position.set(kept.x, this.terrain.heightAt(kept.x, kept.z), kept.z);
      group.rotation.y = kept.yaw ?? 0;
      group.visible = !kept.cleared;
      this.root.add(group);

      const prop = this.makeProp(group, kept.x, kept.z, kept.kind);
      prop.cleared = kept.cleared === true;
      this.debris.push(prop);
    }

    // The pad: the heap the loads built, and the tally as it stood.
    const pad = this.world.pad;
    if (pad) {
      pad.heapLevel = clamp(site.pad ?? 0, 0, pad.maxLevel);
      pad.heap.visible = pad.heapLevel > 0;
      pad.heap.scale.setScalar(0.36 + pad.heapLevel * 0.13);
    }

    this.tally.loads = Math.max(0, Math.round(site.tally?.loads ?? 0));
    this.tally.cleared = Math.max(0, Math.round(site.tally?.cleared ?? 0));
    this.tally.piles = Math.max(0, Math.round(site.tally?.piles ?? 0));
    this.loadValue.textContent = String(this.tally.loads);
    this.clearedValue.textContent = String(this.tally.cleared);
    this.loadValue.classList.remove('pop');
    this.clearedValue.classList.remove('pop');

    // What the road is still owed: a pile cleared before it was replaced
    // still brings a fresh one, so the road does not empty a little every
    // time the game is opened.
    this.respawnDebt = clamp(Math.round(site.respawn ?? 0), 0, 12);
    this.respawnTimer = this.respawnDebt > 0 ? 5 + this.random() * 5 : 0;

    // The machines: each one stands where it was left, with its blade, its
    // bucket and the load in the bed as they were.
    for (let i = 0; i < this.machines.length; i++) {
      const machine = this.machines[i];
      const kept = site.machines?.[i];
      if (!kept) continue;

      machine.x = kept.x;
      machine.z = kept.z;
      machine.heading = kept.heading ?? machine.heading;
      machine.speed = 0;
      machine.vx = 0;
      machine.vz = 0;
      machine.bog = kept.bog ?? 0;
      machine.bladeDown = kept.bladeDown !== false;
      machine.bladeLoad = kept.bladeLoad ?? 0;
      machine.material = kept.material ?? 'dirt';
      machine.loadVolume = kept.loadVolume ?? 0;
      machine.fill = kept.fill ?? 0;

      this.snapMachine(machine);
      this.restoreMachineLook(machine);
    }
  }

  /// Shows a restored machine as it was left: the blade on the dozer's pile,
  /// the load in the truck's bed and the dirt in the excavator's bucket.
  restoreMachineLook(machine) {
    if (machine.type === 'dozer' && machine.blade) {
      machine.blade.position.y = machine.bladeDown ? 0 : 0.42;
      machine.blade.rotation.x = -0.08;
    }

    if (machine.type === 'truck') {
      if (machine.cargo) {
        machine.cargo.visible = machine.loadVolume > 0.05;
        machine.cargo.scale.y = 1;
        machine.cargo.position.z = -1.2;
      }
      if (machine.cargoMat) {
        machine.cargoMat.color.setHex(looseMaterial(machine.material).colour);
      }
    }

    if (machine.arm?.load) {
      machine.arm.load.visible = machine.fill > 0.05;
      machine.arm.load.scale.set(1, 0.4 + machine.fill * 0.8, 1.5);
    }
  }

  /// The site keeps itself between sessions. Nothing is written until the
  /// ground, the road or a machine has changed, and then the ground is
  /// written out a few seconds after it was last cut while the smaller work
  /// on it is written sooner, so a long dig is a handful of saves rather
  /// than one every frame. There is nothing to press for any of it.
  updateSave(dt) {
    const save = this.save;
    save.check -= dt;
    if (save.check > 0) return;
    save.check = 0.4;

    if (this.terrain.revision !== save.groundRevision) {
      save.groundRevision = this.terrain.revision;
      save.groundDirtyAt = this.time;
      save.groundDirty = true;
    }

    const signature = this.siteSignature();
    if (signature !== save.siteSignature) {
      save.siteSignature = signature;
      save.siteDirtyAt = this.time;
      save.siteDirty = true;
    }

    // The ground waits for a quiet moment, and is written anyway every
    // twenty seconds while it is being cut without a pause; the debris, the
    // pad and the machines follow a second and a half after they change.
    if (save.groundDirty && (this.time - save.groundDirtyAt > 3 || this.time - save.groundWriteAt > 15)) {
      this.writeGround();
    }
    if (save.siteDirty && (this.time - save.siteDirtyAt > 1.5 || this.time - save.siteWriteAt > 8)) {
      this.writeSite();
    }
  }

  /// What stands on the ground as one number: the tally, the pad's heap, the
  /// road's debris and the machines. It is only compared with the last one
  /// to see whether anything has changed, so two states that share a number
  /// cost one save between them and nothing more.
  siteSignature() {
    let signature = this.tally.loads * 7919 + this.tally.cleared * 6337;
    signature = signature * 31 + this.tally.piles;
    signature = signature * 31 + (this.world.pad?.heapLevel ?? 0);
    signature = signature * 31 + this.respawnDebt;

    for (const prop of this.debris) {
      signature =
        (signature * 31 +
          Math.round(prop.x * 8) +
          Math.round(prop.z * 8) * 17 +
          (prop.cleared ? 3 : 0)) %
        1000000007;
    }

    for (const machine of this.machines) {
      signature =
        (signature * 31 +
          Math.round(machine.x * 8) +
          Math.round(machine.z * 8) * 17 +
          Math.round(machine.heading * 64) +
          (machine.bladeDown ? 1 : 0) +
          Math.round((machine.loadVolume ?? 0) * 8) +
          Math.round((machine.fill ?? 0) * 8) +
          Math.round((machine.bladeLoad ?? 0) * 16)) %
        1000000007;
    }

    return signature;
  }

  /// Keeps the ground as it is: the heights, the turned-over dirt and the
  /// loads tipped on it, copied out so the site can carry on changing while
  /// the save is written.
  writeGround() {
    this.save.groundDirty = false;
    this.save.groundWriteAt = this.time;
    saveGround(this.terrain.capture());
  }

  /// Keeps everything on the ground as it is: the road's debris and the
  /// piles that replaced it, the pad's heap and tally, and where each
  /// machine was left.
  writeSite() {
    this.save.siteDirty = false;
    this.save.siteWriteAt = this.time;
    saveSite({
      tally: { ...this.tally },
      pad: this.world.pad?.heapLevel ?? 0,
      respawn: this.respawnDebt,
      props: this.debris.map((prop) => ({
        kind: prop.kind,
        x: prop.x,
        z: prop.z,
        yaw: prop.group.rotation.y,
        cleared: prop.cleared
      })),
      machines: this.machines.map((machine) => ({
        x: machine.x,
        z: machine.z,
        heading: machine.heading,
        bladeDown: machine.bladeDown,
        bladeLoad: machine.bladeLoad,
        material: machine.material,
        loadVolume: machine.loadVolume,
        fill: machine.fill,
        bog: machine.bog
      }))
    });
  }

  update(dt) {
    if (this.paused || this.menuOpen || this.planOpen || this.logOpen || this.missionOpen || this.workshopOpen) return;

    this.time += dt;
    this.updateWeather(dt);
    this.updateFlood(dt);
    this.updateTown(dt);
    this.updateRain(dt);
    this.updateSky(dt);
    this.world.update(dt);

    const machine = this.machines[this.active];
    this.drive(machine, dt);
    // The machines are solid to one another: one driven into another shoves it
    // along, and a machine shoved that way slides on before it stops.
    this.shoveMachines(dt);
    this.slideMachines(dt);
    this.pullWinch(dt);
    this.rollGround(machine, dt);
    this.gradeGround(machine, dt);
    this.paveGround(machine, dt);
    this.mulchGround(machine, dt);
    this.scoopGround(machine, dt);
    this.workBreaker(machine, dt);
    this.bladeWork(machine, dt);

    // The mulcher's drum spins while the action is held and run down otherwise,
    // so the teeth read as working even when the machine is standing still.
    for (const entry of this.machines) {
      if (!entry.drum) continue;
      const driven = Math.abs(entry.speed) * 0.5;
      const spin = Math.max(entry === machine && this.mulching ? 16 : 0, driven) + (entry.tipping ? 2.4 : 0);
      if (spin <= 0) continue;
      // The mulcher's head turns about its own axle; the mixer's barrel turns
      // about the long axis down its middle.
      if (entry.type === 'mixer') entry.drum.rotation.z += spin * dt * 0.4;
      else entry.drum.rotation.x += spin * dt;
    }

    // The loader's bucket rides on its lift arms: held down it is on the
    // ground biting, and with a load in it the arms lift it clear to carry.
    for (const entry of this.machines) {
      if (entry.type !== 'loader' || !entry.scoopArms) continue;
      const scooping = entry === machine && this.scooping;
      const carrying = (entry.fill ?? 0) > 0.2;
      const lift = scooping ? 0.55 : carrying ? -0.4 : 0;
      entry.scoopArms.rotation.x += (lift - entry.scoopArms.rotation.x) * (1 - Math.exp(-7 * dt));

      if (entry.scoopBucket) {
        // Curled back it holds the load in; held scooping it is tipped on.
        const curl = scooping ? 0.1 : carrying ? -0.5 : 0;
        entry.scoopBucket.rotation.x += (curl - entry.scoopBucket.rotation.x) * (1 - Math.exp(-7 * dt));
      }

      if (entry.scoopLoad) {
        entry.scoopLoad.visible = (entry.fill ?? 0) > 0.03;
        entry.scoopLoad.scale.set(1.2, 0.4 + (entry.fill ?? 0) * 0.85, 0.7);
        if (entry.scoopLoadMat) {
          entry.scoopLoadMat.color.setHex(looseMaterial(entry.material ?? 'dirt').colour);
        }
      }
    }

    // The blade rides on the machine: lowered it bites the ground, raised it
    // clears the surface and the machine just drives over it. The plate also
    // rides up on the pile of dirt it is carrying, leaning a little further
    // back under the load, so the push reads on the machine itself.
    if (machine.type === 'dozer' && machine.blade) {
      const targetLift = machine.bladeDown ? 0 : 0.42;
      machine.blade.position.y += (targetLift - machine.blade.position.y) * (1 - Math.exp(-8 * dt));

      // The pile is only held while the blade is down and the machine is not
      // backing away from it: raised or reversed, the blade lets it go and the
      // heap slides off onto the ground in front.
      const holding =
        machine.bladeDown && machine.speed > -0.3 && machine.bog < 0.5;
      if (!holding) this.dumpBlade(machine);

      const capacity = machine.bladeCapacity || BLADE_CAPACITY;
      const load = clamp(machine.bladeLoad / capacity, 0, 1);
      const tilt = -0.08 - load * 0.13;
      machine.blade.rotation.x += (tilt - machine.blade.rotation.x) * (1 - Math.exp(-7 * dt));

      this.showBladeLoad(machine, load, dt);
    }

    // The arm keeps swinging even while the player is in another machine, so
    // a scoop or a lift always finishes what it started. A tipped bed runs
    // its load out the same way, wherever the player has driven to.
    for (const entry of this.machines) {
      if (entry.arm) this.updateArm(entry, dt);
      if (entry.tipping) this.updateTipping(entry, dt);
      if (entry.type === 'crane') this.updateCrane(entry, dt);
    }

    if (machine.type === 'excavator') {
      // Holding Space digs one stroke after another; letting go finishes the
      // stroke in the ground rather than snapping the arm out of it.
      if (this.digging && !machine.arm.active && machine.fill < 1 && machine.bog <= 0.5) {
        this.startDigCycle(machine);
      }
      if (machine.digStroke) this.carveSoil(machine, dt);
    }

    this.updateProps(dt);
    this.updateTrees(dt);
    this.updateCrew(dt);
    this.updateRespawn(dt);
    this.updateMission(dt);
    this.updateShadows(dt);

    // Clods under the tracks are thrown ahead; the rest follow the ground.
    const headingX = Math.sin(machine.heading);
    const headingZ = Math.cos(machine.heading);
    this.dirt.churn(machine.x, machine.z, headingX, headingZ, Math.abs(machine.speed), dt);
    this.dirt.update(dt);
    this.updateNightLights(dt);
    this.updateCamera(machine, dt);
    this.updateEffects(dt);
    this.updateHudTimer(dt);
    this.updateSave(dt);

    if (machine.type === 'truck' && machine.speed < -0.8 && this.time - this.reverseAt > 0.9) {
      this.reverseAt = this.time;
      this.audio.reverseBeep();
    }

    this.audioTimer -= dt;
    if (this.audioTimer <= 0) {
      this.audioTimer = 0.1;
      // A bogged machine grinds its engine against the load instead of
      // falling quiet with its wheels stopped.
      const drive = Math.abs(machine.speed) / machine.max;
      const wheeled =
        machine.type === 'truck' ||
        machine.type === 'grader' ||
        machine.type === 'asphalt' ||
        machine.type === 'crane' ||
        machine.type === 'jeep';
      this.audio.setEngine(Math.max(drive, machine.bog * 0.8), !wheeled);
      // The blade's own roar follows the wave it is carrying: an empty plate
      // is quiet, and a full one grinds through the ground it is pushing.
      this.audio.setPush(
        machine.type === 'dozer'
          ? machine.bladeLoad / (machine.bladeCapacity || BLADE_CAPACITY)
          : 0
      );
      this.audio.setRain(this.weather.rain);
      this.audio.setWind(this.weather.fog * 0.7 + this.weather.rain * 0.3 + this.weather.snow * 0.5);
    }
  }

  dispose() {
    this.planOpen = false;
    this.plan = null;
    this.logOpen = false;

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pagehide', this.onSiteHidden);
    document.removeEventListener('visibilitychange', this.onSiteHidden);

    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onCanvasPointerUp);
    this.canvas.removeEventListener('wheel', this.onCanvasWheel);

    // The controls menu lives on the body too, for the same reason.
    if (this.menu) {
      this.menu.element.remove();
      this.menu = null;
      this.menuOpen = false;
    }

    // The plan lives on the body, outside the HUD layer that clearHUD empties.
    if (this.plan) {
      this.plan.element.remove();
      this.plan = null;
      this.planOpen = false;
    }

    // The log is on the body too, for the same reason.
    if (this.logScreen) {
      this.logScreen.element.remove();
      this.logScreen = null;
      this.logOpen = false;
    }

    // The mission is on the body as well, and so is its transport.
    if (this.missionScreen) {
      this.missionScreen.element.remove();
      this.missionScreen = null;
      this.missionOpen = false;
    }

    // The workshop is on the body too, for the same reason.
    if (this.workshopScreen) {
      this.workshopScreen.element.remove();
      this.workshopScreen = null;
      this.workshopOpen = false;
    }

    clearTimeout(this.toastTimer);
    this.audio.dispose();
    clearHUD();
  }
}
