// The sandbox site itself: drive the machines, move the ground, push what is
// in the way. No contracts and no timer — every control is a machine control,
// so the physics can simply be tried.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addPanel, addText, clearHUD } from '../hud.js';
import { haptic } from '../haptics.js';
import { SiteAudio } from '../audio.js';
import { DirtChunks } from '../dirt.js';
import { buildDozer, buildExcavator, buildTruck, buildWorker } from '../machines.js';
import {
  World,
  mulberry32,
  RIVER_Z,
  ROAD_HALF,
  WATER_LEVEL,
  BRIDGE_DECK_HALF,
  QUARRY_X,
  QUARRY_Z,
  VILLAGE_X,
  VILLAGE_Z,
  PAD_X,
  PAD_Z,
  PAD_HALF
} from '../world.js';

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);
const mix = (a, b, t) => a + (b - a) * t;

const normalizeAngle = (angle) => {
  const full = Math.PI * 2;
  return (((angle + Math.PI) % full) + full) % full - Math.PI;
};

// Each machine's colour on the site plan, in the fleet's order.
const MACHINE_COLOURS = ['#f0c04a', '#6fb1d8', '#e0703c'];

// The excavator's arm, in radians: boom, stick and bucket pitch, and the yaw
// of the house on its undercarriage. The dig pose puts the teeth on the ground
// about 3.5 units ahead; the dump pose holds the bucket over a truck bed.
const ARM_POSES = {
  rest: { boom: -0.45, stick: 1.5, bucket: 0.4, yaw: 0 },
  dig: { boom: 0.1, stick: 0.9, bucket: 0.5, yaw: 0 },
  bite: { boom: 0.1, stick: 0.9, bucket: 1.4, yaw: 0 },
  curl: { boom: -0.7, stick: 1.15, bucket: 0.55, yaw: 0 },
  lift: { boom: -0.3, stick: 0.7, bucket: 0.2, yaw: 0 },
  dump: { boom: -0.7, stick: 1.0, bucket: -1.1, yaw: 0 }
};

// Site materials: sawn timber, boulders, concrete blocks, crates and the
// wrecks on the road — everything the machines can shove, lift and break.
const PROP_KINDS = ['timber', 'rocks', 'blocks', 'crates'];

const timberMat = new THREE.MeshStandardMaterial({ color: 0x9a6f3a, roughness: 0.9, flatShading: true });
const crateMat = new THREE.MeshStandardMaterial({ color: 0xb07f45, roughness: 0.88, flatShading: true });
const debrisStone = new THREE.MeshStandardMaterial({ color: 0x7d7668, roughness: 0.95, flatShading: true });
const blockMat = new THREE.MeshStandardMaterial({ color: 0xa9a394, roughness: 0.92, flatShading: true });
const wreckMat = new THREE.MeshStandardMaterial({ color: 0x8c3a2c, roughness: 0.8, metalness: 0.2, flatShading: true });
const wreckDark = new THREE.MeshStandardMaterial({ color: 0x3c3a36, roughness: 0.9, flatShading: true });
const wreckGlass = new THREE.MeshStandardMaterial({ color: 0x384f59, roughness: 0.2, metalness: 0.4, flatShading: true });

export class GameScene extends Scene {
  create() {
    clearHUD();

    this.time = 0;
    this.hudTimer = 0;
    this.paused = false;
    // The site plan is open: the sandbox stands still underneath it.
    this.planOpen = false;
    this.plan = null;
    this.graderAt = 0;
    this.promptText = '';
    this.random = mulberry32(4271);
    this.audio = new SiteAudio();
    this.audioTimer = 0;
    this.digAt = 0;
    this.bumpAt = 0;
    this.trackAt = 0;
    this.bedrockAt = -10;
    this.skidAt = 0;
    this.digging = false;
    this.reverseAt = 0;
    this.thunderTimer = 6 + this.random() * 8;
    this.birdTimer = 5;

    // How much material a full bucket and a full truck bed hold, in m³: these
    // set how long digging takes and how big a heap each tip leaves.
    this.bucketVolume = 2.2;
    this.truckVolume = 8;
    this.version = '0.3.0';
    this.coarse = window.matchMedia('(any-pointer: coarse)').matches;

    this.keys = new Set();
    this.held = { forward: false, back: false, left: false, right: false };
    this.debris = [];
    this.crew = [];

    // The site's tally: loads tipped on the pad and wrecks cleared from the
    // road, each counted by whichever machine did the work.
    this.tally = { loads: 0, cleared: 0 };

    // Scratch objects, allocated once: update() must not make garbage.
    this.worldUp = new THREE.Vector3(0, 1, 0);
    this.tmpNormal = new THREE.Vector3();
    this.tmpUp = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
    this.tmpRight = new THREE.Vector3();
    this.dirV = new THREE.Vector3();
    this.toothV = new THREE.Vector3();
    this.matrix = new THREE.Matrix4();
    this.quat = new THREE.Quaternion();
    this.camDesired = new THREE.Vector3();
    this.lookTarget = new THREE.Vector3();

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
    this.dustColor = new THREE.Color(0xa08256);
    this.mudColor = new THREE.Color(0x4f3b28);

    this.timeOfDay = 0.34;
    this.weather = { name: 'Clear', rain: 0, fog: 0.06, targetRain: 0, targetFog: 0.06, timer: 70 };

    this.buildSkyAndLights();

    this.world = new World(this.root);
    this.terrain = this.world.terrain;

    // Loose earth: small clods lying on the ground, thrown up by the machines
    // and settling where they land.
    this.dirt = new DirtChunks(this.root, this.terrain);

    this.buildMachines();
    this.setupSite();
    this.initEffectPools();
    this.setupCrew();
    this.buildHud();
    this.bindInput();
    this.bindCameraInput();
    this.loadVersion();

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
    this.root.add(new THREE.AmbientLight(0xffffff, 0.28));

    this.sun = new THREE.DirectionalLight(0xffefd4, 2.4);
    this.sun.position.set(70, 130, 50);
    this.root.add(this.sun);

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

  buildMachines() {
    this.dozer = this.createMachine(buildDozer(), {
      type: 'dozer',
      name: 'Bulldozer',
      x: 0,
      z: 62,
      heading: Math.PI,
      max: 6.6,
      reverseMax: 3.4,
      accel: 4.6,
      turn: 1.3,
      slip: 1.05
    });

    this.truck = this.createMachine(buildTruck(), {
      type: 'truck',
      name: 'Dump Truck',
      x: 4.5,
      z: 92,
      heading: Math.PI,
      max: 12,
      reverseMax: 5,
      accel: 6.5,
      turn: 1.15,
      slip: 1.35
    });

    this.excavator = this.createMachine(buildExcavator(), {
      type: 'excavator',
      name: 'Excavator',
      x: -7,
      z: 79,
      heading: Math.PI,
      max: 6,
      reverseMax: 3,
      accel: 4.2,
      turn: 1.25,
      slip: 0.45
    });
    this.initArm(this.excavator);

    this.machines = [this.dozer, this.truck, this.excavator];
    this.active = 0;

    for (const machine of this.machines) this.snapMachine(machine);
  }

  createMachine(group, spec) {
    this.root.add(group);
    return {
      group,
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
      wheels: group.userData.wheels ?? [],
      blade: group.userData.blade,
      cargo: group.userData.cargo,
      loaded: false,
      loadVolume: 0,
      bladeTimer: 0,
      bladeDown: true,
      fill: 0,
      digTimer: 0
    };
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
  }

  /// Plays a chain of poses on the excavator's arm. Each step carries the pose,
  /// how long the arm takes to reach it, and what happens when it gets there.
  playArm(machine, steps) {
    const arm = machine.arm;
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

  setupSite() {
    this.spawnProps(6);

    // Loose stockpiles beside the road: material to dig, push and load.
    for (const [x, z, volume] of [[16, 66, 14], [-15, 46, 22], [12, 20, 9]]) {
      this.terrain.addHeap(x, z, volume);
      this.dirt.scatter(x, z, 4.2, 46);
    }

    // A scatter of clods where the ground is already broken, so the verges do
    // not read as painted grass.
    for (let i = 0; i < 26; i++) {
      const z = -40 + this.random() * 140;
      const side = this.random() < 0.5 ? -1 : 1;
      const x = side * (ROAD_HALF + 0.6 + this.random() * 2.2);
      this.dirt.scatter(x, z, 1.6, 5);
    }

    // Wrecked cars left standing on the road: the excavator can lift them
    // clear, and any machine can shove one until it breaks apart.
    for (const [x, z] of [[2.2, 40], [-2.6, 8], [2.6, -28]]) {
      const group = this.buildDebris('wrecks');
      group.position.set(x, this.terrain.heightAt(x, z), z);
      group.rotation.y = 0.2 + this.random() * Math.PI;
      this.root.add(group);
      this.debris.push(this.makeProp(group, x, z, 'wrecks'));
    }
  }

  spawnProps(count) {
    let attempts = 0;
    let remaining = count;

    while (remaining > 0 && attempts < 200) {
      attempts += 1;
      const z = -46 + this.random() * 152;
      if (Math.abs(z - RIVER_Z) < 24) continue;
      if (z > 50 && z < 88) continue;

      const x = (this.random() - 0.5) * 9;
      const kind = PROP_KINDS[Math.floor(this.random() * PROP_KINDS.length)];
      const group = this.buildDebris(kind);
      group.position.set(x, this.terrain.heightAt(x, z), z);
      group.rotation.y = this.random() * Math.PI * 2;
      this.root.add(group);
      this.debris.push(this.makeProp(group, x, z, kind));
      remaining -= 1;
    }
  }

  /// Two site workers who walk the highway on their own. Each takes the
  /// nearest small pile (timber, rocks or blocks — never a wreck), walks to it
  /// and shovels it clear, and steps out of the machine's way.
  setupCrew() {
    const spots = [
      { x: 2.8, z: 44 },
      { x: -3.0, z: 6 }
    ];

    for (const spot of spots) {
      const group = buildWorker();
      const ground = this.terrain.heightAt(spot.x, spot.z);
      group.position.set(spot.x, ground, spot.z);
      group.rotation.y = Math.PI;
      this.root.add(group);

      this.crew.push({
        group,
        x: spot.x,
        z: spot.z,
        direction: -1,
        state: 'walk',
        target: null,
        walk: 0,
        work: 0,
        puffAt: 0
      });
    }
  }

  /// The nearest small pile no other worker has taken, on this side of the
  /// river so nobody walks near the bridge gap.
  findPile(worker) {
    let best = null;
    let bestDistance = Infinity;

    for (const prop of this.debris) {
      if (prop.cleared || prop.lifted || prop.crew) continue;
      if (prop.kind !== 'timber' && prop.kind !== 'rocks' && prop.kind !== 'blocks') continue;
      if (prop.z <= RIVER_Z + BRIDGE_DECK_HALF + 2) continue;

      const distance = Math.hypot(prop.x - worker.x, prop.z - worker.z);
      if (distance > 80 || distance >= bestDistance) continue;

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
        const side = worker.x >= 0 ? 1 : -1;
        const verge = side * (ROAD_HALF + 2.6);
        const step = 2.2 * dt;
        worker.x += clamp(verge - worker.x, -step, step);

        if (machineDistance > 9) worker.state = 'walk';
      } else if (worker.state === 'walk') {
        this.walkWorker(worker, dt);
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
      } else {
        worker.group.rotation.y = Math.PI;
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
      // Nothing to shovel: walk the stretch of highway. The worker never
      // goes near the bridge gap.
      worker.walk += dt;
      worker.z += worker.direction * 1.1 * dt;
      const south = RIVER_Z + BRIDGE_DECK_HALF + 4;
      if (worker.z < south) {
        worker.z = south;
        worker.direction = 1;
      } else if (worker.z > 108) {
        worker.z = 108;
        worker.direction = -1;
      }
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
    worker.x += (dx / distance) * speed * dt;
    worker.z += (dz / distance) * speed * dt;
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

    if (worker.work < 3.2) return;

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
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 3.6), wreckMat);
      body.position.y = 0.62;
      body.rotation.z = 0.06;
      group.add(body);

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.62, 1.7), wreckMat);
      cabin.position.set(0, 1.14, -0.35);
      cabin.rotation.z = 0.14;
      group.add(cabin);

      const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.42, 0.1), wreckGlass);
      windscreen.position.set(0, 1.16, 0.55);
      windscreen.rotation.x = -0.38;
      group.add(windscreen);

      const crumple = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 0.9), wreckDark);
      crumple.position.set(0.12, 0.5, 1.5);
      crumple.rotation.set(-0.26, 0.16, 0.1);
      group.add(crumple);

      const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.26, 8);
      wheelGeo.rotateZ(Math.PI / 2);
      for (const [x, z] of [[-0.92, 1.15], [0.92, 1.15], [-0.92, -1.15], [0.92, -1.15]]) {
        const wheel = new THREE.Mesh(wheelGeo, wreckDark);
        wheel.position.set(x, 0.33, z);
        group.add(wheel);
      }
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
    return {
      group,
      kind,
      x,
      z,
      vx: 0,
      vz: 0,
      radius: spec.radius,
      mass: spec.mass,
      health: spec.health,
      cleared: false,
      lifted: false,
      liftY: 0,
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

    this.resetButton = addButton({
      icon: 'rotate-ccw',
      label: 'Reset the site',
      onPress: () => this.game.start(GameScene),
      style: {
        position: 'absolute',
        right: '12px',
        top: '104px',
        width: '52px',
        height: '52px',
        backgroundColor: 'rgba(11,15,19,0.6)',
        border: '1px solid rgba(240,192,74,0.55)'
      }
    });

    this.pauseButton = addButton({
      icon: 'pause',
      label: 'Pause',
      onPress: () => this.togglePause(),
      style: {
        position: 'absolute',
        right: '12px',
        top: '168px',
        width: '44px',
        height: '44px',
        backgroundColor: 'rgba(11,15,19,0.55)',
        border: '1px solid rgba(255,255,255,0.18)'
      }
    });

    this.soundButton = addButton({
      icon: 'volume-2',
      label: 'Sound on or off',
      onPress: () => this.toggleSound(),
      style: {
        position: 'absolute',
        right: '12px',
        top: '224px',
        width: '44px',
        height: '44px',
        backgroundColor: 'rgba(11,15,19,0.55)',
        border: '1px solid rgba(255,255,255,0.18)'
      }
    });

    this.mapButton = addButton({
      icon: 'map',
      label: 'Site plan',
      onPress: () => this.openPlan(),
      style: {
        position: 'absolute',
        right: '12px',
        top: '280px',
        width: '44px',
        height: '44px',
        backgroundColor: 'rgba(11,15,19,0.55)',
        border: '1px solid rgba(240,192,74,0.55)'
      }
    });

    // One button per machine, so every piece of equipment is a tap away.
    // On a touch screen it sits above the drive pad rather than in it.
    const picker = document.createElement('div');
    picker.style.cssText = this.coarse
      ? 'position:absolute; left:50%; transform:translateX(-50%); bottom:222px; display:flex; gap:8px; pointer-events:auto;'
      : 'position:absolute; left:50%; transform:translateX(-50%); bottom:18px; display:flex; gap:8px; pointer-events:auto;';
    document.getElementById('hud').appendChild(picker);

    this.machineButtons = [
      { icon: 'tractor', label: 'Bulldozer' },
      { icon: 'truck', label: 'Dump truck' },
      { icon: 'shovel', label: 'Excavator' }
    ].map((spec, index) => {
      const button = addButton({
        icon: spec.icon,
        label: spec.label,
        onPress: () => this.setMachine(index),
        style: {
          position: 'static',
          width: '48px',
          height: '48px',
          backgroundColor: 'rgba(11,15,19,0.6)',
          border: '1px solid rgba(255,255,255,0.22)',
          backgroundSize: '52%'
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
      addText('WASD drive · Space works the machine · 1-3 or Q switch · V site plan · R resets', {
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
      this.stateValue.textContent = machine.loadVolume > 0.05
        ? `Bed ${machine.loadVolume.toFixed(1)} m³`
        : 'Bed empty';
    } else {
      this.stateValue.textContent = machine.bladeDown ? 'Blade lowered' : 'Blade raised';
    }

    const hours = Math.floor(this.timeOfDay * 24);
    const minutes = Math.floor((this.timeOfDay * 24 - hours) * 60);
    this.clockValue.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    this.weatherValue.textContent = `${this.weather.name} · v${this.version}`;

    for (let i = 0; i < this.machineButtons.length; i++) {
      const selected = i === this.active;
      this.machineButtons[i].style.borderColor = selected ? 'rgba(240,192,74,0.95)' : 'rgba(255,255,255,0.22)';
      this.machineButtons[i].style.backgroundColor = selected ? 'rgba(240,192,74,0.24)' : 'rgba(11,15,19,0.6)';
    }
  }

  /// Counts one more of `loads` or `cleared`, and pops that number so the
  /// tally reads at a glance.
  bumpTally(which) {
    this.tally[which] += 1;
    const element = which === 'loads' ? this.loadValue : this.clearedValue;
    if (!element) return;

    element.textContent = String(this.tally[which]);
    element.classList.remove('pop');
    // Restarting the animation needs a reflow, so two counts in a row both pop.
    void element.offsetWidth;
    element.classList.add('pop');
  }

  updatePrompt() {
    const machine = this.machines[this.active];
    const action = this.coarse ? 'ACTION' : 'SPACE';
    let text = '';

    if (machine.type === 'excavator') {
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
      text = machine.bladeDown ? `${action} · raise the blade` : `${action} · lower the blade`;
    } else if ((machine.loadVolume ?? 0) > 0.01) {
      const pad = this.world.pad;
      const onPad =
        Math.abs(machine.x - pad.x) < PAD_HALF && Math.abs(machine.z - pad.z) < PAD_HALF;
      text = onPad ? `${action} · tip on the pad` : `${action} · tip the bed`;
    } else if (Math.hypot(QUARRY_X - machine.x, QUARRY_Z - machine.z) < 14) {
      text = `${action} · load the bed`;
    } else {
      text = 'Drive to the gravel pit to load the bed';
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
    this.pauseButton.style.backgroundImage = this.paused ? 'var(--icon-play)' : 'var(--icon-pause)';

    if (this.paused) {
      this.audio.setEngine(0, true);
      this.audio.setRain(0);
    }
  }

  toggleSound() {
    const muted = this.audio.toggleMute();
    this.soundButton.style.backgroundImage = muted ? 'var(--icon-volume-x)' : 'var(--icon-volume-2)';
    this.toast(muted ? 'Sound off.' : 'Sound on.');
    this.hudTimer = 0;
  }

  // --- the site plan ---------------------------------------------------

  /// Opens the plan over the site. The sandbox stands still while it is up,
  /// and closing it leaves everything exactly where it was.
  openPlan() {
    if (this.planOpen) return;

    this.planOpen = true;
    this.digging = false;
    this.keys.clear();
    this.held.forward = false;
    this.held.back = false;
    this.held.left = false;
    this.held.right = false;
    this.audio.setEngine(0, true);
    this.audio.setRain(0);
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
    card.appendChild(map);

    for (let i = 0; i < this.machines.length; i++) {
      const machine = this.machines[i];
      const left = `${((machine.x + 150) / 300) * 100}%`;
      const top = `${((150 - machine.z) / 300) * 100}%`;

      const dot = document.createElement('div');
      dot.className = i === this.active ? 'hud-plan-dot active' : 'hud-plan-dot';
      dot.style.left = left;
      dot.style.top = top;
      dot.style.backgroundColor = MACHINE_COLOURS[i];
      map.appendChild(dot);

      const chip = document.createElement('div');
      chip.className = i === this.active ? 'hud-plan-chip active' : 'hud-plan-chip';
      chip.textContent = machine.name;
      chip.style.left = left;
      chip.style.top = top;
      map.appendChild(chip);
    }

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

  /// The plan's drawing: the valley seen from above in world units (x -150..150
  /// across, z 150..-150 down, so the river runs across the lower third).
  planMapMarkup() {
    const mapX = (x) => x + 150;
    const mapY = (z) => 150 - z;
    const roof = (x, y, w) =>
      `<path d="M${x - w} ${y + w * 0.35}L${x} ${y - w * 0.65}L${x + w} ${y + w * 0.35}Z"/>`;
    const heap = (x, y, w) =>
      `<path d="M${x - w} ${y + w * 0.3}L${x} ${y - w * 1.5}L${x + w} ${y + w * 0.3}Z"/>`;

    const villageX = mapX(VILLAGE_X);
    const villageY = mapY(VILLAGE_Z);
    const quarryX = mapX(QUARRY_X);
    const quarryY = mapY(QUARRY_Z);
    const riverY = mapY(RIVER_Z + 23);
    // The span that is out reaches the width of the road it carried.
    const span = ROAD_HALF + 2;

    return (
      '<svg class="hud-plan-svg" viewBox="0 0 300 300" preserveAspectRatio="none" aria-hidden="true">' +
      '<rect x="0" y="0" width="300" height="300" fill="#333a26"/>' +
      // The highway: a pale gravel band running top to bottom.
      `<rect x="${mapX(-ROAD_HALF)}" y="0" width="${ROAD_HALF * 2}" height="300" fill="#b3ab99"/>` +
      // The river across the lower third, with the bridge span dashed out.
      `<rect x="0" y="${riverY}" width="300" height="46" fill="#3f83a3"/>` +
      `<rect x="${mapX(-span)}" y="${riverY}" ` +
      `width="${span * 2}" height="46" fill="none" stroke="#e8eadf" ` +
      'stroke-width="2.5" stroke-dasharray="6 5"/>' +
      // The quarry: a grey pit with three cone heaps.
      `<ellipse cx="${quarryX}" cy="${quarryY}" rx="18" ry="16" ` +
      'fill="#6a665c" stroke="#4d4a43" stroke-width="1.5"/>' +
      '<g fill="#8f8a7c" stroke="#55514a" stroke-width="1">' +
      heap(quarryX - 6, quarryY + 2, 4.2) +
      heap(quarryX + 3, quarryY - 4, 3.4) +
      heap(quarryX + 5, quarryY + 5, 2.8) +
      '</g>' +
      // The village: a cluster of roofs.
      '<g fill="#a4593f" stroke="#5d3226" stroke-width="1.2">' +
      roof(villageX - 9, villageY + 3, 7) +
      roof(villageX + 1, villageY - 5, 8) +
      roof(villageX + 10, villageY + 2, 6) +
      roof(villageX - 3, villageY + 11, 6) +
      roof(villageX + 8, villageY + 10, 5) +
      '</g>' +
      // The tipping pad: a small marker on the flat beside the village.
      `<rect x="${mapX(PAD_X) - 4}" y="${mapY(PAD_Z) - 4}" width="8" height="8" ` +
      'fill="#f0c04a" stroke="#3a2f14" stroke-width="1.2"/>' +
      '</svg>'
    );
  }

  // --- input -----------------------------------------------------------

  bindInput() {
    this.onKeyDown = (event) => {
      const driving = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
      if (driving.includes(event.code)) event.preventDefault();
      if (event.repeat) return;
      this.keys.add(event.code);

      // The plan has the site frozen: Escape or V closes it, and nothing else
      // reaches the sandbox underneath.
      if (this.planOpen) {
        if (event.code === 'Escape' || event.code === 'KeyV') this.closePlan();
        return;
      }

      if (event.code === 'KeyV') this.openPlan();
      else if (event.code === 'Space') this.pressAction();
      else if (event.code === 'KeyQ') this.switchMachine();
      else if (event.code === 'Digit1') this.setMachine(0);
      else if (event.code === 'Digit2') this.setMachine(1);
      else if (event.code === 'Digit3') this.setMachine(2);
      else if (event.code === 'KeyM') this.toggleSound();
      else if (event.code === 'KeyR') this.game.start(GameScene);
      else if (event.code === 'KeyP' || event.code === 'Escape') this.togglePause();
    };

    this.onKeyUp = (event) => {
      this.keys.delete(event.code);
      if (event.code === 'Space') this.releaseAction();
    };

    this.onBlur = () => {
      this.keys.clear();
      this.digging = false;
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
    // more slowly, and it brakes with less bite.
    const mud = this.terrain.wetnessAt(machine.x, machine.z);

    let target = 0;
    if (input.forward > 0) target = input.forward * machine.max;
    else if (input.forward < 0) target = input.forward * machine.reverseMax;

    const change = machine.accel * (1 - 0.55 * mud) * dt;
    machine.speed += clamp(target - machine.speed, -change, change);

    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));

    const ahead = this.terrain.heightAt(machine.x + dir.x * 2.5, machine.z + dir.z * 2.5);
    const behind = this.terrain.heightAt(machine.x - dir.x * 2.5, machine.z - dir.z * 2.5);
    machine.speed -= ((ahead - behind) / 5) * 5.5 * dt;
    machine.speed *= Math.pow(0.55, dt);
    machine.speed = clamp(machine.speed, -machine.reverseMax, machine.max);

    const speedFactor = clamp(Math.abs(machine.speed) / 2.4, 0, 1);
    const rate = machine.turn * (0.34 + speedFactor * 0.66);
    const reverseFactor = machine.speed < -0.15 ? -1 : 1;
    machine.heading += input.turn * rate * dt * reverseFactor;

    // Recomputed after the turn, so the machine moves where it now points.
    dir.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));

    machine.x = clamp(machine.x + dir.x * machine.speed * dt, -142, 142);
    machine.z = clamp(machine.z + dir.z * machine.speed * dt, -142, 142);

    this.slideInMud(machine, input, mud, dt);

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

    const onBridge =
      Math.abs(machine.x) < BRIDGE_DECK_HALF - 8 &&
      Math.abs(machine.z - RIVER_Z) < BRIDGE_DECK_HALF;
    const ground = this.terrain.heightAt(machine.x, machine.z);
    const inWater = !onBridge && ground < WATER_LEVEL;
    if (inWater) machine.speed *= Math.pow(0.2, dt);

    const height = onBridge ? -0.44 : Math.max(ground, inWater ? WATER_LEVEL - 0.9 : ground);
    machine.group.position.set(machine.x, height, machine.z);
    this.orientMachine(machine, dt, onBridge);

    for (const wheel of machine.wheels) wheel.rotation.x += machine.speed * dt * 2.4;
  }

  /// Wet ground lets go: a machine that turns or brakes on a slope slides a
  /// little downhill. The excavator, low and heavy, slides least of the three.
  slideInMud(machine, input, mud, dt) {
    if (mud < 0.06) return;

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
    const glide = mud * slip * slope * machine.slip * dt;
    machine.x = clamp(machine.x - (gx / gradient) * glide, -142, 142);
    machine.z = clamp(machine.z - (gz / gradient) * glide, -142, 142);

    // The tracks smear wet mud where they skid, so the slip reads from the
    // seat as well as from the view.
    if (glide > 0.004 && this.time - this.skidAt > 0.35) {
      this.skidAt = this.time;
      this.spawnDust(machine.x, machine.z, 0.6, mud);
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

  bladeWork(machine, dt) {
    if (machine.type !== 'dozer' || !machine.bladeDown || machine.speed < 0.6) return;
    machine.bladeTimer -= dt;
    if (machine.bladeTimer > 0) return;
    machine.bladeTimer = 0.1;

    const dir = this.dirV.set(Math.sin(machine.heading), 0, Math.cos(machine.heading));
    const bladeX = machine.x + dir.x * 3.1;
    const bladeZ = machine.z + dir.z * 3.1;

    // Mud sticks to the blade instead of peeling off it: the cut is shallower
    // and the soil that would have spilled aside is carried into the windrow.
    // Only a share of what the blade took is dropped ahead — the heap cannot
    // be bigger than the hole it came from.
    const mud = this.terrain.wetnessAt(bladeX, bladeZ);
    const cut = 0.036 * (1 - 0.55 * mud);
    this.terrain.blade(bladeX, bladeZ, dir.x, dir.z, cut, 0.55 + 0.25 * mud);

    if (this.time - this.digAt > 0.24) {
      this.digAt = this.time;
      this.audio.dig();
      this.spawnDust(bladeX, bladeZ, 0.7, mud);
      this.dirt.burst(bladeX, bladeZ, 5, { spread: 1.4, speed: 2.2, up: 2.6, wet: mud });
    }

    if (machine.speed > 2.4 && this.time - this.graderAt > 0.9) {
      this.graderAt = this.time;
      haptic('grader');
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
    // moved it in the last couple of seconds.
    const settled = this.time - this.cam.touchedAt > 2.5;
    if (settled && Math.abs(machine.speed) > 2.5) {
      const behind = machine.heading + Math.PI;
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
  }

  snapCamera(machine) {
    this.cam.yaw = machine.heading + Math.PI;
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
    const machine = this.machines[index];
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
    if (this.paused || this.planOpen) return;
    const machine = this.machines[this.active];
    this.audio.tick();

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

    if ((machine.loadVolume ?? 0) > 0.01) {
      this.tipTruck(machine);
    } else if (Math.hypot(QUARRY_X - machine.x, QUARRY_Z - machine.z) < 14) {
      machine.loaded = true;
      machine.loadVolume = this.truckVolume;
      machine.cargo.visible = true;
      this.audio.pour(0.9);
      this.audio.chime();
      haptic('grader');
      this.toast('Bed loaded — drive out and tip it anywhere.');
      this.hudTimer = 0;
    } else {
      this.audio.tick();
      this.toast('Drive the truck to the gravel pit beside the quarry to load it.');
    }
  }

  /// Space up: letting go stops the bucket.
  releaseAction() {
    this.digging = false;
  }

  /// One digging cycle: the arm reaches down, the bucket curls through the
  /// soil along its own arc, then lifts out with the load. Holding Space runs
  /// one cycle after another until the bucket is full.
  startDigCycle(machine) {
    this.playArm(machine, [
      {
        pose: ARM_POSES.dig,
        duration: 0.5,
        onDone: () => {
          // The teeth are in the ground: the curl from here is the cut.
          machine.digStroke = true;
          if (machine.arm.load) machine.arm.load.visible = machine.fill > 0.05;
        }
      },
      {
        pose: ARM_POSES.bite,
        duration: 0.65,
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
      { pose: ARM_POSES.lift, duration: 0.5 }
    ]);
  }

  /// The bucket's teeth following their arc: each frame they cut a little
  /// ground under themselves, and the bucket fills with the volume taken. A
  /// real bucket cannot take more than it holds, and wet soil is heavier and
  /// easier to cut.
  carveSoil(machine, dt) {
    const arm = machine.arm;
    if (!arm?.teeth) return;

    // Twenty cuts a second keep the teeth's path continuous on the ground
    // without uploading the whole heightfield on every frame.
    machine.digTimer -= dt;
    if (machine.digTimer > 0) return;
    machine.digTimer = 0.08;

    machine.group.updateWorldMatrix(true, true);
    arm.teeth.getWorldPosition(this.toothV);
    const x = this.toothV.x;
    const z = this.toothV.z;

    if (this.terrain.heightAt(x, z) < -2.2) {
      machine.digStroke = false;
      this.digging = false;
      if (this.time - this.bedrockAt > 4) {
        this.bedrockAt = this.time;
        this.toast('Bedrock — the bucket will not go deeper here.');
      }
      return;
    }

    // A fixed bite per cut, not scaled by the frame time: the cut runs at
    // twelve bites a second whatever the refresh rate, so a stroke takes the
    // same soil on a slow phone as on a fast one. Wet soil is heavier and
    // gives way about twice as fast.
    const wet = this.terrain.wetnessAt(x, z);
    const removed = this.terrain.carve(x, z, 1.6, 1.3 * (1 + 0.9 * wet) * 0.08, 1);
    machine.fill = Math.min(1, machine.fill + removed / this.bucketVolume);

    if (machine.fill > 0.04) {
      arm.load.visible = true;
      arm.load.scale.set(1, 0.4 + machine.fill * 0.8, 1.5);
    }

    if (this.time - this.digAt > 0.1) {
      this.digAt = this.time;
      this.audio.dig();
      this.spawnDust(x, z, 0.8, wet);
      this.dirt.burst(x, z, 2, { spread: 0.9, speed: 1.6, up: 2.2, wet });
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
          this.breakDebris(prop, prop.kind === 'wrecks' ? 'Wreck lifted clear of the road.' : 'Crate lifted clear.');
        }
      },
      { pose: ARM_POSES.rest, duration: 0.45 }
    ]);
  }

  /// Swings the arm over and drops the bucket's load: into the dump truck when
  /// it is parked close enough, otherwise as a heap on the ground in front.
  tipBucket(machine) {
    this.digging = false;

    const truck = this.truck;
    const loading = !truck.loaded && Math.hypot(truck.x - machine.x, truck.z - machine.z) < 13;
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
            truck.loadVolume = (truck.loadVolume ?? 0) + load;
            truck.cargo.visible = true;

            if (truck.loadVolume >= this.truckVolume - 0.01) {
              truck.loaded = true;
              this.audio.chime();
              this.toast('Bed full — drive out and tip it anywhere.');
            } else {
              this.toast(`Loaded ${truck.loadVolume.toFixed(1)} of ${this.truckVolume} m³ — keep digging.`);
            }

            this.audio.pour(0.7);
            haptic('grader');
          } else {
            this.terrain.addHeap(x, z, load);
            this.spawnDust(x, z, 1.6);
            this.dirt.burst(x, z, 16, { spread: 2.4, speed: 2.8, up: 3.4, wet: 0.2 });
            this.dirt.scatter(x, z, 3.2, 22, 0.2);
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

  /// The dump truck tips its bed behind it: onto the pad the load counts and
  /// the pad's heap grows a step, anywhere else it leaves a heap of material.
  tipTruck(machine) {
    const volume = machine.loadVolume ?? this.truckVolume;
    machine.loaded = false;
    machine.loadVolume = 0;
    machine.cargo.visible = false;

    this.audio.hydraulic(1);
    this.audio.pour(1.3);
    haptic('grader');

    const pad = this.world.pad;
    const onPad =
      Math.abs(machine.x - pad.x) < PAD_HALF && Math.abs(machine.z - pad.z) < PAD_HALF;

    if (onPad) {
      this.world.deliverLoad();
      this.bumpTally('loads');
      this.audio.chime();
      haptic('clear');
      this.toast(`Load delivered to the pad (${this.tally.loads}).`);
    } else {
      const x = machine.x - Math.sin(machine.heading) * 5.4;
      const z = machine.z - Math.cos(machine.heading) * 5.4;
      this.terrain.addHeap(x, z, volume);
      this.spawnDust(x, z, 1.7);
      this.dirt.burst(x, z, 18, { spread: 2.6, speed: 3, up: 3.6, wet: 0.2 });
      this.dirt.scatter(x, z, 3.6, 26, 0.2);
      this.toast('Bed tipped — material piled behind the truck.');
    }

    this.hudTimer = 0;
  }

  /// Loads shoved by the machines: they slide, tumble and give way.
  updateProps(dt) {
    const machine = this.machines[this.active];
    const hold = 2.3;

    for (const prop of this.debris) {
      if (prop.cleared) continue;

      // Held in the excavator's bucket: it hangs in the air, off the road.
      if (prop.lifted) {
        prop.liftY = Math.min(2.8, prop.liftY + dt * 2.6);
        prop.group.position.set(
          prop.x,
          this.terrain.heightAt(prop.x, prop.z) + prop.liftY,
          prop.z
        );
        prop.group.rotation.x = -0.35;
        continue;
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
        prop.health -= ((machineSpeed * 0.22 + 0.1) * dt) / prop.mass;

        if (machineSpeed > 0.8 && this.time - prop.hitAt > 0.4) {
          prop.hitAt = this.time;
          this.audio.thud(clamp(0.3 + machineSpeed * 0.14, 0.3, 1));
          this.spawnDust(prop.x, prop.z, 0.9);
          haptic('impact');
        }

        if (prop.health <= 0 || Math.abs(prop.x) > ROAD_HALF + 4.5) {
          this.breakDebris(prop);
          continue;
        }
      }

      const ground = this.terrain.heightAt(prop.x, prop.z);
      prop.group.position.set(prop.x, ground, prop.z);
    }
  }

  breakDebris(prop, message = null) {
    if (prop.cleared) return;
    prop.cleared = true;
    prop.group.visible = false;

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
    this.dirt.burst(prop.x, prop.z, 12, { spread: 2.2, speed: 2.6, up: 3.2 });
    this.audio.crunch(1);
    haptic('clear');

    // A wreck the machines broke apart is one more cleared from the road.
    if (prop.kind === 'wrecks') this.bumpTally('cleared');

    this.toast(message ?? (prop.kind === 'wrecks' ? 'Wreck cleared from the road.' : 'Load broken apart.'));
    this.hudTimer = 0;
  }

  initEffectPools() {
    this.puffs = [];
    for (let i = 0; i < 18; i++) {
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
      this.puffs.push({ mesh, life: 1, scale: 1, peak: 0.45 });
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
    puff.scale = scale;
    puff.peak = 0.45 * (1 - 0.3 * mud);
    puff.mesh.visible = true;
    puff.mesh.position.set(
      x + (this.random() - 0.5) * 1.6,
      this.terrain.heightAt(x, z) + 0.9,
      z + (this.random() - 0.5) * 1.6
    );
    puff.mesh.scale.setScalar(scale);
    puff.mesh.material.color.copy(this.dustColor).lerp(this.mudColor, mud);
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

      puff.life = Math.min(1, puff.life + dt / 0.8);
      puff.mesh.scale.setScalar(puff.scale * (1 + puff.life * 2.4));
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

  /// Trees are not houses: a machine at speed knocks them flat.
  updateTrees() {
    const machine = this.machines[this.active];
    if (Math.abs(machine.speed) < 1.5) return;

    for (const tree of this.world.trees) {
      if (!tree.alive) continue;
      if (Math.hypot(tree.x - machine.x, tree.z - machine.z) > 2.5) continue;

      this.world.knockTree(tree);
      const group = this.buildDebris('timber');
      group.position.set(tree.x, this.terrain.heightAt(tree.x, tree.z), tree.z);
      group.rotation.y = Math.atan2(machine.x - tree.x, machine.z - tree.z);
      this.root.add(group);
      this.debris.push(this.makeProp(group, tree.x, tree.z, 'timber'));

      machine.speed *= 0.7;
      this.spawnDust(tree.x, tree.z, 1.2);
      this.audio.crunch(0.8);
      haptic('impact');
      this.toast('Tree knocked down — shove it clear.');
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
      Clear: { rain: 0, fog: 0.06, duration: 60 },
      Rain: { rain: 0.6, fog: 0.16, duration: 20 },
      Storm: { rain: 1, fog: 0.36, duration: 12 },
      Fog: { rain: 0, fog: 0.85, duration: 16 }
    };
    const chosen = config[name];
    if (!chosen) return;
    this.weather.name = name;
    this.weather.targetRain = chosen.rain;
    this.weather.targetFog = chosen.fog;
    this.weather.timer = chosen.duration;
  }

  updateWeather(dt) {
    this.weather.timer -= dt;
    if (this.weather.timer <= 0) {
      const order = ['Clear', 'Rain', 'Storm', 'Fog'];
      const index = (order.indexOf(this.weather.name) + 1) % order.length;
      this.setWeather(order[index]);
    }
    const blend = 1 - Math.exp(-0.7 * dt);
    this.weather.rain += (this.weather.targetRain - this.weather.rain) * blend;
    this.weather.fog += (this.weather.targetFog - this.weather.fog) * blend;

    // The rain reaches the ground: what the machines turn over soaks into mud,
    // and a clear spell dries it back to plain dirt.
    this.terrain.updateWetness(this.weather.rain, dt);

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

  updateRain(dt) {
    const opacity = clamp(this.weather.rain * 1.15, 0, 0.9);
    this.rainMaterial.opacity = opacity;
    this.rain.visible = opacity > 0.05;
    if (!this.rain.visible) return;

    const machine = this.machines[this.active];
    this.rain.position.set(machine.x, 0, machine.z);

    const attribute = this.rain.geometry.attributes.position;
    const array = attribute.array;
    const fall = dt * 30;
    for (let i = 0; i < array.length; i += 3) {
      array[i + 1] -= fall;
      if (array[i + 1] < 0) array[i + 1] += 34;
    }
    attribute.needsUpdate = true;
  }

  updateSky(dt) {
    this.timeOfDay = (this.timeOfDay + dt / 300) % 1;
    const sunAngle = (this.timeOfDay - 0.25) * Math.PI * 2;
    const elevation = Math.sin(sunAngle);

    this.sun.position.set(
      Math.cos(sunAngle) * 140,
      Math.max(elevation, 0.03) * 160 + 6,
      80
    );
    const daylight = clamp(elevation * 1.9 + 0.16, 0, 1);
    this.sun.intensity = clamp(elevation, 0, 1) * 2.6 + 0.06;
    this.sun.color.copy(this.sunWarm).lerp(this.sunWhite, clamp(elevation * 1.8, 0, 1));
    this.hemi.intensity = 0.4 + daylight * 1.15;

    this.skyColor.copy(this.nightSky).lerp(this.daySky, daylight);
    const dusk = Math.max(0, 1 - Math.abs(elevation - 0.06) / 0.3);
    this.skyColor.lerp(this.duskSky, dusk * 0.45);
    this.skyColor.lerp(this.stormSky, this.weather.rain * 0.6 + this.weather.fog * 0.28);

    this.root.background.copy(this.skyColor);
    this.root.fog.color.copy(this.skyColor);
    this.root.fog.near = mix(110, 16, this.weather.fog * 0.85 + this.weather.rain * 0.35);
    this.root.fog.far = mix(330, 90, this.weather.fog * 0.9 + this.weather.rain * 0.45);
  }

  // --- the world moving under the player --------------------------------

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

  update(dt) {
    if (this.paused || this.planOpen) return;

    this.time += dt;
    this.updateWeather(dt);
    this.updateRain(dt);
    this.updateSky(dt);
    this.world.update(dt);

    const machine = this.machines[this.active];
    this.drive(machine, dt);
    this.bladeWork(machine, dt);

    // The blade rides on the machine: lowered it bites the ground, raised it
    // clears the surface and the machine just drives over it.
    if (machine.type === 'dozer' && machine.blade) {
      const targetLift = machine.bladeDown ? 0 : 0.42;
      machine.blade.position.y += (targetLift - machine.blade.position.y) * (1 - Math.exp(-8 * dt));
    }

    // The arm keeps swinging even while the player is in another machine, so
    // a scoop or a lift always finishes what it started.
    for (const entry of this.machines) {
      if (entry.arm) this.updateArm(entry, dt);
    }

    if (machine.type === 'excavator') {
      // Holding Space digs one stroke after another; letting go finishes the
      // stroke in the ground rather than snapping the arm out of it.
      if (this.digging && !machine.arm.active && machine.fill < 1) {
        this.startDigCycle(machine);
      }
      if (machine.digStroke) this.carveSoil(machine, dt);
    }

    this.updateProps(dt);
    this.updateTrees();
    this.updateCrew(dt);

    // Clods under the tracks are thrown ahead; the rest follow the ground.
    const headingX = Math.sin(machine.heading);
    const headingZ = Math.cos(machine.heading);
    this.dirt.churn(machine.x, machine.z, headingX, headingZ, Math.abs(machine.speed), dt);
    this.dirt.update(dt);
    this.updateCamera(machine, dt);
    this.updateEffects(dt);
    this.updateHudTimer(dt);

    if (machine.type === 'truck' && machine.speed < -0.8 && this.time - this.reverseAt > 0.9) {
      this.reverseAt = this.time;
      this.audio.reverseBeep();
    }

    this.audioTimer -= dt;
    if (this.audioTimer <= 0) {
      this.audioTimer = 0.1;
      this.audio.setEngine(Math.abs(machine.speed) / machine.max, machine.type !== 'truck');
      this.audio.setRain(this.weather.rain);
      this.audio.setWind(this.weather.fog * 0.7 + this.weather.rain * 0.3);
    }
  }

  dispose() {
    this.planOpen = false;
    this.plan = null;

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);

    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onCanvasPointerUp);
    this.canvas.removeEventListener('wheel', this.onCanvasWheel);

    // The plan lives on the body, outside the HUD layer that clearHUD empties.
    if (this.plan) {
      this.plan.element.remove();
      this.plan = null;
      this.planOpen = false;
    }

    clearTimeout(this.toastTimer);
    this.audio.dispose();
    clearHUD();
  }
}
