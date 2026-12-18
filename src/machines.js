// The machines and the people, built from primitives.
//
// Every part is a shared geometry and a shared material, so a yard full of
// machines is a handful of draw calls rather than a hundred. Each builder
// returns a THREE.Group facing +z, with its wheels (and the truck's load) on
// userData for whoever animates them.

import * as THREE from 'three';

const yellow = new THREE.MeshStandardMaterial({ color: 0xe4a915, roughness: 0.58, metalness: 0.18, flatShading: true });
const yellowDark = new THREE.MeshStandardMaterial({ color: 0xb5810a, roughness: 0.6, metalness: 0.2, flatShading: true });
const steel = new THREE.MeshStandardMaterial({ color: 0x8c9298, roughness: 0.45, metalness: 0.55, flatShading: true });
const darkSteel = new THREE.MeshStandardMaterial({ color: 0x34383d, roughness: 0.7, metalness: 0.4, flatShading: true });
const glass = new THREE.MeshStandardMaterial({ color: 0x2c5468, roughness: 0.16, metalness: 0.6, flatShading: true });
const orange = new THREE.MeshStandardMaterial({ color: 0xb8452c, roughness: 0.62, metalness: 0.2, flatShading: true });
const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.95, flatShading: true });
const headlightMat = new THREE.MeshStandardMaterial({
  color: 0xfff6d8,
  emissive: 0xffeeb0,
  emissiveIntensity: 1.6,
  roughness: 0.4
});

// The roof beacons: dull amber in daylight, turned up and flashing after dark
// by setMachineLights, so a machine working a night shift can be seen.
const beaconMat = new THREE.MeshStandardMaterial({
  color: 0x4a2c14,
  emissive: 0xff7a12,
  emissiveIntensity: 0.1,
  roughness: 0.5,
  flatShading: true
});

const beaconGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.24, 8);

// The loose dirt a blade carries: a dome with its flat base on the ground,
// and the soil's own colour, which the scene darkens toward wet mud.
const dirtDomeGeo = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
const bowDirtMat = new THREE.MeshStandardMaterial({
  color: 0x7a4a28,
  roughness: 0.98,
  metalness: 0,
  flatShading: true
});

/// Turns the machines' own lights up for the dark, and puts them out by day.
/// `flash` runs 0 to 1 in a slow pulse: the roof beacons breathe with it.
export function setMachineLights(night, flash) {
  // The lenses read as glass by day and throw their glow after dark.
  headlightMat.emissiveIntensity = 0.45 + night * 2.6;
  beaconMat.emissiveIntensity = night * (0.3 + flash * 3);
}

const tailLightMat = new THREE.MeshStandardMaterial({
  color: 0xc0392b,
  emissive: 0xff2a18,
  emissiveIntensity: 1.1,
  roughness: 0.5
});
const plateMat = new THREE.MeshStandardMaterial({ color: 0xe9e4ce, roughness: 0.8 });
const mirrorGeo = new THREE.BoxGeometry(0.28, 0.2, 0.05);
const mirrorArmGeo = new THREE.BoxGeometry(0.06, 0.06, 0.34);
const tailLightGeo = new THREE.BoxGeometry(0.28, 0.16, 0.06);

const truckTyreGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.5, 16);
truckTyreGeo.rotateZ(Math.PI / 2);
const truckBandGeo = new THREE.TorusGeometry(0.56, 0.06, 5, 16);
truckBandGeo.rotateY(Math.PI / 2);
const truckRimGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.06, 10);
truckRimGeo.rotateZ(Math.PI / 2);
const truckHubGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.62, 8);
truckHubGeo.rotateZ(Math.PI / 2);

/// A road wheel for the haul trucks: a tyre with a tread band and a steel
/// hub, all in one group that turns as the machine rolls.
function truckWheel() {
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(truckTyreGeo, darkSteel));

  // Tread lugs around the tyre, and a spoked steel rim on each face. The
  // machine baker merges parts that share a material, so these are one mesh
  // each rather than a hundred draw calls, but they still give the tyre and
  // rim the shape of a road wheel.
  const lugGeo = new THREE.BoxGeometry(0.12, 0.18, 0.22);
  const spokeGeo = new THREE.BoxGeometry(0.05, 0.4, 0.1);
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const lug = new THREE.Mesh(lugGeo, darkSteel);
    lug.position.set(0, Math.sin(angle) * 0.6, Math.cos(angle) * 0.6);
    lug.rotation.x = -angle;
    wheel.add(lug);

    if (i % 2 === 0) {
      for (const side of [-1, 1]) {
        const spoke = new THREE.Mesh(spokeGeo, steel);
        spoke.position.set(side * 0.28, Math.sin(angle) * 0.2, Math.cos(angle) * 0.2);
        spoke.rotation.x = -angle;
        wheel.add(spoke);
      }
    }
  }

  for (const side of [-1, 1]) {
    const rim = new THREE.Mesh(truckRimGeo, steel);
    rim.position.x = side * 0.27;
    wheel.add(rim);
  }

  wheel.add(new THREE.Mesh(truckHubGeo, steel));
  return wheel;
}

const trackWheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.9, 8);
trackWheelGeo.rotateZ(Math.PI / 2);
const bigWheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.5, 12);
bigWheelGeo.rotateZ(Math.PI / 2);
const lightGeo = new THREE.BoxGeometry(0.24, 0.16, 0.08);

/// A tracked bulldozer: yellow, a straight steel blade on the front and a
/// cab with tinted glass. Forward is +z, the blade sits on that side.
export function buildDozer() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];
  const trackGeo = new THREE.BoxGeometry(0.8, 0.82, 3.8);
  for (const side of [-1, 1]) {
    const track = new THREE.Mesh(trackGeo, darkSteel);
    track.position.set(side * 1.0, 0.44, 0);
    hull.add(track);

    for (const z of [-1.3, 0, 1.3]) {
      const wheel = new THREE.Mesh(trackWheelGeo, steel);
      wheel.position.set(side * 1.0, 0.44, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.95, 2.6), yellow);
  body.position.set(0, 1.32, -0.15);
  hull.add(body);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.75, 1.2), yellow);
  hood.position.set(0, 1.6, 1.3);
  hull.add(hood);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.48, 0.08), darkSteel);
  grille.position.set(0, 1.6, 1.92);
  hull.add(grille);

  // The blade lights: a pair in the grille, lighting the dirt ahead at night.
  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.36, 1.56, 1.95);
    hull.add(headlight);
  }

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.2, 1.5), yellow);
  cab.position.set(0, 2.15, -0.25);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.62, 0.06), glass);
  windscreen.position.set(0, 2.28, 0.51);
  hull.add(windscreen);

  const sideGlassGeo = new THREE.BoxGeometry(0.06, 0.55, 1.2);
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(sideGlassGeo, glass);
    sideGlass.position.set(side * 0.84, 2.28, -0.25);
    hull.add(sideGlass);
  }

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.14, 1.65), yellowDark);
  roof.position.set(0, 2.82, -0.25);
  hull.add(roof);

  for (const side of [-1, 1]) {
    const marker = new THREE.Mesh(lightGeo, headlightMat);
    marker.position.set(side * 0.62, 2.92, 0.45);
    hull.add(marker);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.6, 3.0, 0.32);
  hull.add(beacon);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.85, 6), darkSteel);
  exhaust.position.set(0.62, 2.55, 1.0);
  exhaust.rotation.z = 0.08;
  hull.add(exhaust);

  const armGeo = new THREE.BoxGeometry(0.18, 0.3, 1.7);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, steel);
    arm.position.set(side * 0.82, 0.95, 1.55);
    arm.rotation.x = 0.12;
    hull.add(arm);
  }

  const blade = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.BoxGeometry(3.7, 1.45, 0.22), steel);
  plate.position.set(0, 0.95, 0);
  blade.add(plate);

  const lip = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.28, 0.55), darkSteel);
  lip.position.set(0, 0.28, 0.14);
  blade.add(lip);

  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.8), darkSteel);
  spine.position.set(0, 1.05, -0.4);
  blade.add(spine);

  blade.position.set(0, 0, 2.6);
  blade.rotation.x = -0.08;
  hull.add(blade);

  // The dirt the blade carries: a low heap of loose soil riding on the plate,
  // hidden while the plate is empty and grown as the blade bites. It is what
  // makes the pile in front of the machine a real heap of dirt rather than
  // only the ground rising under it, and it slides off when the blade lets go.
  const bow = new THREE.Group();
  bow.position.set(0, 0, 3.95);
  bow.visible = false;
  hull.add(bow);

  const heap = new THREE.Mesh(dirtDomeGeo, bowDirtMat);
  heap.scale.set(2.0, 0.8, 1.05);
  bow.add(heap);

  for (const [x, z, size] of [[-1.3, 0.25, 0.8], [1.35, 0.1, 0.72], [0.3, -0.5, 0.66]]) {
    const lump = new THREE.Mesh(dirtDomeGeo, bowDirtMat);
    lump.position.set(x, 0, z);
    lump.scale.set(size, size * 0.62, size);
    bow.add(lump);
  }

  group.userData.hull = hull;
  group.userData.blade = blade;
  group.userData.bow = bow;
  group.userData.bowDirt = bowDirtMat;
  group.userData.wheels = wheels;
  return group;
}

/// A dump truck: a yellow cab, a red-orange bed and six off-road wheels.
/// Its load is hidden until the player fills it at the quarry. The bed hinges
/// at its back edge on userData, and its tailgate swings open from the top, so
/// the truck can rear up and run the load out of the back.
export function buildTruck() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.4, 5.2), darkSteel);
  chassis.position.set(0, 0.92, 0);
  hull.add(chassis);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.6, 1.7), yellow);
  cab.position.set(0, 1.85, 1.6);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 0.08), glass);
  windscreen.position.set(0, 2.12, 2.46);
  hull.add(windscreen);

  const sideWindowGeo = new THREE.BoxGeometry(0.06, 0.6, 1.1);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(sideWindowGeo, glass);
    sideWindow.position.set(side * 1.03, 2.1, 1.55);
    hull.add(sideWindow);
  }

  const visor = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.16, 0.5), yellowDark);
  visor.position.set(0, 2.74, 2.2);
  hull.add(visor);

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.55, 2.8, 1.5);
  hull.add(beacon);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.7, 1.42, 2.46);
    hull.add(headlight);
  }

  // The bed rides on a hinge at its rear floor, so it can rear up and pour
  // without anything else on the truck moving with it. Inside the hinge the
  // bed keeps the truck's own coordinates, so every part sits where it would
  // without one.
  const bed = new THREE.Group();
  bed.position.set(0, 1.13, -2.9);
  hull.add(bed);

  const body = new THREE.Group();
  body.position.set(0, -1.13, 2.9);
  bed.add(body);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.18, 3.4), orange);
  floor.position.set(0, 1.22, -1.2);
  body.add(floor);

  const sideWallGeo = new THREE.BoxGeometry(0.16, 1.0, 3.4);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(sideWallGeo, orange);
    wall.position.set(side * 1.06, 1.72, -1.2);
    body.add(wall);
  }

  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.0, 0.16), orange);
  frontWall.position.set(0, 1.72, 0.52);
  body.add(frontWall);

  // The tailgate hangs from its top edge and swings out of the way as the
  // bed comes up, so the load runs out under it.
  const tailgate = new THREE.Group();
  tailgate.position.set(0, 2.13, -2.88);
  body.add(tailgate);

  const gate = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.9, 0.14), orange);
  gate.position.set(0, -0.45, 0);
  tailgate.add(gate);

  const ribGeo = new THREE.BoxGeometry(0.06, 0.95, 3.3);
  for (const side of [-1, 1]) {
    const rib = new THREE.Mesh(ribGeo, yellowDark);
    rib.position.set(side * 1.15, 1.72, -1.2);
    body.add(rib);
  }

  // The load stands on the bed's floor, so it can sink into the bed a little
  // at a time as it runs out instead of sliding through it.
  const cargo = new THREE.Group();
  cargo.position.set(0, 1.31, -1.2);
  // The load in the bed has a material of its own, so a heap of gravel picked
  // up at one bin and a heap of sand picked up at another read apart.
  const cargoMat = new THREE.MeshStandardMaterial({
    color: 0x8f8a7c,
    roughness: 0.95,
    flatShading: true
  });
  const heap = new THREE.Mesh(new THREE.ConeGeometry(1.05, 0.8, 7), cargoMat);
  heap.position.set(0, 0.54, 0);
  heap.scale.set(1.05, 1, 1.5);
  cargo.add(heap);
  const heapB = new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.55, 6), cargoMat);
  heapB.position.set(0.35, 0.44, -0.9);
  heapB.scale.set(1, 1, 1.2);
  cargo.add(heapB);
  cargo.visible = false;
  body.add(cargo);

  // Where a tipped load runs out: just inside the tailgate, on the floor.
  const pour = new THREE.Object3D();
  pour.position.set(0, 1.27, -2.95);
  body.add(pour);

  const wheels = [];
  for (const z of [1.6, -0.6, -2.0]) {
    for (const side of [-1, 1]) {
      const wheel = truckWheel();
      wheel.position.set(side * 1.02, 0.62, z);
      hull.add(wheel);
      wheels.push(wheel);

      // A mudflap hangs behind each of the rear wheels.
      if (z < 0) {
        const flap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.06), darkSteel);
        flap.position.set(side * 1.02, 0.38, z - 0.52);
        hull.add(flap);
      }
    }
  }

  // Fittings that make it read as a haul truck: mirrors, steps, rear lamps, a
  // bumper, a fuel tank, an exhaust stack, a grille and a plate.
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(mirrorArmGeo, darkSteel);
    arm.position.set(side * 1.1, 2.36, 2.24);
    hull.add(arm);

    const mirror = new THREE.Mesh(mirrorGeo, glass);
    mirror.position.set(side * 1.28, 2.42, 2.3);
    hull.add(mirror);

    const step = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.26), darkSteel);
    step.position.set(side * 1.04, 0.76, 1.5);
    hull.add(step);

    const rear = new THREE.Mesh(tailLightGeo, tailLightMat);
    rear.position.set(side * 0.78, 1.12, -2.62);
    hull.add(rear);
  }

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.24, 0.3), darkSteel);
  bumper.position.set(0, 0.94, 2.62);
  hull.add(bumper);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 0.08), darkSteel);
  grille.position.set(0, 1.6, 2.47);
  hull.add(grille);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.04), plateMat);
  plate.position.set(0.7, 1.2, -2.64);
  hull.add(plate);

  const tankGeo = new THREE.CylinderGeometry(0.3, 0.3, 1.15, 10);
  tankGeo.rotateX(Math.PI / 2);
  const fuelTank = new THREE.Mesh(tankGeo, steel);
  fuelTank.position.set(-1.02, 0.98, 0.35);
  hull.add(fuelTank);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 1.25, 7), darkSteel);
  exhaust.position.set(0.82, 2.15, 0.72);
  hull.add(exhaust);

  group.userData.hull = hull;
  group.userData.bed = bed;
  group.userData.tailgate = tailgate;
  // The bed's own body, so the workshop can raise its sides for a bigger load
  // without moving the hinge it tips on.
  group.userData.body = body;
  group.userData.cargo = cargo;
  group.userData.cargoMat = cargoMat;
  group.userData.pour = pour;
  group.userData.wheels = wheels;
  return group;
}

/// A tracked excavator: the house yaws on the undercarriage while the boom,
/// stick and bucket swing, dig and dump. Forward is +z; the arm parts are on
/// userData so the scene can pose them.
export function buildExcavator() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];
  const trackGeo = new THREE.BoxGeometry(0.8, 0.84, 4.4);
  for (const side of [-1, 1]) {
    const track = new THREE.Mesh(trackGeo, darkSteel);
    track.position.set(side * 1.06, 0.44, 0);
    hull.add(track);

    for (const z of [-1.5, 0, 1.5]) {
      const wheel = new THREE.Mesh(trackWheelGeo, steel);
      wheel.position.set(side * 1.06, 0.44, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  // The house sits on the undercarriage and turns; the tracks never do.
  const house = new THREE.Group();
  house.position.set(0, 0.84, 0);
  hull.add(house);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.28, 3.0), darkSteel);
  deck.position.y = 0.05;
  house.add(deck);

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 2.2), yellow);
  body.position.set(0, 0.8, -0.3);
  house.add(body);

  const counterweight = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 1.0), yellowDark);
  counterweight.position.set(0, 0.62, -1.5);
  house.add(counterweight);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.78, 1.0), yellow);
  hood.position.set(0, 1.0, 1.05);
  house.add(hood);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.46, 0.1), darkSteel);
  grille.position.set(0, 1.0, 1.56);
  house.add(grille);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.24, 1.24, 1.3), yellow);
  cab.position.set(-0.52, 1.82, -0.15);
  house.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.52, 0.08), glass);
  windscreen.position.set(-0.52, 2.06, 0.5);
  house.add(windscreen);

  const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 1.1), glass);
  cabGlass.position.set(-1.15, 2.06, -0.15);
  house.add(cabGlass);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.14, 1.38), yellowDark);
  roof.position.set(-0.52, 2.51, -0.15);
  house.add(roof);

  for (const side of [-1, 1]) {
    const marker = new THREE.Mesh(lightGeo, headlightMat);
    marker.position.set(side * 0.36, 1.3, 1.57);
    house.add(marker);
  }

  // The cab roof carries the beacon, so the machine shows up working late.
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(-0.28, 2.66, -0.15);
  house.add(beacon);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.1, 6), darkSteel);
  exhaust.position.set(0.52, 1.7, -0.65);
  house.add(exhaust);

  // The arm: three pivots in a chain, each spanning forward along +z.
  const boom = new THREE.Group();
  boom.position.set(0, 1.55, 1.0);
  house.add(boom);

  const boomGeo = new THREE.BoxGeometry(0.4, 0.5, 2.6);
  boomGeo.translate(0, 0, 1.3);
  const boomMesh = new THREE.Mesh(boomGeo, steel);
  boom.add(boomMesh);

  const boomRamGeo = new THREE.BoxGeometry(0.26, 0.26, 0.7);
  boomRamGeo.translate(0, 0, 0.35);
  const boomRam = new THREE.Mesh(boomRamGeo, darkSteel);
  boomRam.position.set(0, 0.3, 0.55);
  boom.add(boomRam);

  const stick = new THREE.Group();
  stick.position.set(0, 0, 2.6);
  boom.add(stick);

  const stickGeo = new THREE.BoxGeometry(0.3, 0.36, 1.9);
  stickGeo.translate(0, 0, 0.95);
  const stickMesh = new THREE.Mesh(stickGeo, steel);
  stick.add(stickMesh);

  const stickRam = new THREE.Mesh(boomRamGeo, darkSteel);
  stickRam.position.set(0, -0.3, -0.2);
  stickRam.rotation.x = 0.6;
  stick.add(stickRam);

  const bucket = new THREE.Group();
  bucket.position.set(0, 0, 1.9);
  stick.add(bucket);

  const bucketBack = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.5, 0.14), steel);
  bucketBack.position.set(0, -0.05, 0);
  bucket.add(bucketBack);

  const bucketSideGeo = new THREE.BoxGeometry(0.14, 0.5, 0.66);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(bucketSideGeo, steel);
    plate.position.set(side * 0.39, -0.05, 0.33);
    bucket.add(plate);
  }

  const bucketBase = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.14, 0.7), steel);
  bucketBase.position.set(0, -0.28, 0.35);
  bucket.add(bucketBase);

  const toothGeo = new THREE.BoxGeometry(0.1, 0.24, 0.1);
  for (const dx of [-0.24, 0, 0.24]) {
    const tooth = new THREE.Mesh(toothGeo, darkSteel);
    tooth.position.set(dx, -0.3, 0.72);
    bucket.add(tooth);
  }

  // Where the teeth meet the ground, in the bucket's own space: the digging
  // code asks this point where it is and cuts exactly there.
  const teeth = new THREE.Object3D();
  teeth.position.set(0, -0.34, 0.8);
  bucket.add(teeth);

  // The heap in the bucket: hidden until a scoop of gravel is taken.
  const bucketLoad = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.32, 6), gravelMat);
  bucketLoad.position.set(0, 0.12, 0.32);
  bucketLoad.scale.set(1, 1, 1.5);
  bucketLoad.visible = false;
  bucket.add(bucketLoad);

  group.userData.hull = hull;
  group.userData.house = house;
  group.userData.boom = boom;
  group.userData.stick = stick;
  group.userData.bucket = bucket;
  group.userData.teeth = teeth;
  group.userData.bucketLoad = bucketLoad;
  group.userData.wheels = wheels;
  return group;
}

/// A road roller: a wide steel drum on the front and two heavy wheels behind,
/// with a small cab. Driving it over loose dirt packs the ground down.
export function buildRoller() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];

  // The drum spins as it rolls, so it sits in the wheels with the others.
  const drumGeo = new THREE.CylinderGeometry(0.88, 0.88, 2.7, 14);
  drumGeo.rotateZ(Math.PI / 2);
  const drum = new THREE.Mesh(drumGeo, steel);
  drum.position.set(0, 0.88, 1.75);
  hull.add(drum);
  wheels.push(drum);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.6, 4.0), darkSteel);
  frame.position.set(0, 1.25, 0);
  hull.add(frame);

  for (const side of [-1, 1]) {
    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.5, 0.42), yellowDark);
    fork.position.set(side * 1.18, 1.2, 1.75);
    hull.add(fork);

    const wheel = new THREE.Mesh(bigWheelGeo, darkSteel);
    wheel.position.set(side * 0.8, 0.62, -1.5);
    hull.add(wheel);
    wheels.push(wheel);
  }

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.9, 2.2), yellow);
  body.position.set(0, 1.9, -0.6);
  hull.add(body);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.15, 1.3), yellow);
  cab.position.set(0, 2.55, -1.0);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.55, 0.08), glass);
  windscreen.position.set(0, 2.72, -0.34);
  hull.add(windscreen);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.14, 1.42), yellowDark);
  roof.position.set(0, 3.16, -1.0);
  hull.add(roof);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.45, 1.85, 0.52);
    hull.add(headlight);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.45, 3.3, -0.75);
  hull.add(beacon);

  group.userData.hull = hull;
  group.userData.drum = drum;
  group.userData.wheels = wheels;
  return group;
}

/// A motor grader: a long yellow frame on six wheels, the cab over the rear
/// tandem and a wide steel mouldboard slung under the middle, angled across
/// the machine so it rolls the ground it crosses to one side. Forward is +z;
/// the blade and the wheels are on userData for whoever drives it.
export function buildGrader() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];

  // The spine runs from the rear frame out to the nose.
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 7.4), yellowDark);
  spine.position.set(0, 1.42, 0.1);
  hull.add(spine);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.72, 1.9), yellow);
  nose.position.set(0, 1.34, 3.35);
  hull.add(nose);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.42, 0.12), darkSteel);
  grille.position.set(0, 1.34, 4.32);
  hull.add(grille);

  const frontAxle = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.24, 0.3), darkSteel);
  frontAxle.position.set(0, 0.72, 3.45);
  hull.add(frontAxle);

  for (const side of [-1, 1]) {
    const wheel = new THREE.Mesh(bigWheelGeo, darkSteel);
    wheel.position.set(side * 1.3, 0.62, 3.45);
    hull.add(wheel);
    wheels.push(wheel);
  }

  // The rear tandem: four wheels under the engine frame.
  const bogie = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 3.2), darkSteel);
  bogie.position.set(0, 0.7, -1.75);
  hull.add(bogie);

  for (const side of [-1, 1]) {
    for (const z of [-0.75, -2.55]) {
      const wheel = new THREE.Mesh(bigWheelGeo, darkSteel);
      wheel.position.set(side * 1.12, 0.62, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.95, 2.7), yellow);
  body.position.set(0, 1.92, -2.05);
  hull.add(body);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.2, 1.7), yellow);
  cab.position.set(0, 2.6, -0.95);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.58, 0.08), glass);
  windscreen.position.set(0, 2.76, -0.06);
  hull.add(windscreen);

  const sideGlassGeo = new THREE.BoxGeometry(0.08, 0.55, 1.3);
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(sideGlassGeo, glass);
    sideGlass.position.set(side * 0.79, 2.76, -0.95);
    hull.add(sideGlass);
  }

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 1.9), yellowDark);
  roof.position.set(0, 3.24, -0.95);
  hull.add(roof);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.8, 6), darkSteel);
  exhaust.position.set(0.62, 2.55, -2.6);
  exhaust.rotation.z = 0.08;
  hull.add(exhaust);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.46, 1.62, 4.28);
    hull.add(headlight);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(-0.55, 3.4, -1.9);
  hull.add(beacon);

  // The circle and the mouldboard slung under the frame.
  const circle = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.16, 12), steel);
  circle.position.set(0, 0.98, 0.85);
  hull.add(circle);

  const blade = new THREE.Group();
  const mouldboard = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.95, 0.18), steel);
  mouldboard.position.y = 0.2;
  blade.add(mouldboard);

  const cuttingEdge = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.22, 0.34), darkSteel);
  cuttingEdge.position.set(0, -0.3, 0.06);
  blade.add(cuttingEdge);

  const bladeRam = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 1.0), darkSteel);
  bladeRam.position.set(0.6, 0.55, -0.5);
  blade.add(bladeRam);

  blade.position.set(0, 0.42, 0.85);
  blade.rotation.y = 0.36;
  hull.add(blade);

  group.userData.hull = hull;
  group.userData.blade = blade;
  group.userData.wheels = wheels;
  return group;
}

/// An asphalt truck: a heavy tandem truck carrying a hot black-asphalt tank
/// on its back, with a spreader slung at the rear that lays the asphalt back
/// on the ground. Forward is +z; the drum, the tank and the spreader are on
/// userData for whoever drives it.
export function buildAsphaltTruck() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const asphalt = new THREE.MeshStandardMaterial({ color: 0x26282b, roughness: 0.82, flatShading: true });
  const jacket = new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.5, metalness: 0.35, flatShading: true });

  const wheels = [];

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.4, 6.4), darkSteel);
  chassis.position.set(0, 0.92, -0.6);
  hull.add(chassis);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.7, 1.9), yellow);
  cab.position.set(0, 1.9, 1.9);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.74, 0.08), glass);
  windscreen.position.set(0, 2.2, 2.86);
  hull.add(windscreen);

  const sideWindowGeo = new THREE.BoxGeometry(0.08, 0.6, 1.2);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(sideWindowGeo, glass);
    sideWindow.position.set(side * 1.06, 2.15, 1.86);
    hull.add(sideWindow);
  }

  const visor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 0.5), yellowDark);
  visor.position.set(0, 2.82, 2.5);
  hull.add(visor);

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.55, 2.9, 1.8);
  hull.add(beacon);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.72, 1.5, 2.86);
    hull.add(headlight);
  }

  // The tank: a great black jacket of asphalt riding over the frame, kept hot
  // under its silver skin.
  const tankGeo = new THREE.CylinderGeometry(1.0, 1.0, 4.6, 12);
  tankGeo.rotateZ(Math.PI / 2);
  const tank = new THREE.Mesh(tankGeo, asphalt);
  tank.position.set(0, 2.1, -1.1);
  hull.add(tank);

  for (const z of [0.6, -0.6, -1.8]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(1.03, 0.05, 6, 14), jacket);
    band.position.set(0, 2.1, z - 1.1);
    band.rotation.y = 0;
    hull.add(band);
  }

  const tankSaddle = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 4.0), darkSteel);
  tankSaddle.position.set(0, 1.55, -1.1);
  hull.add(tankSaddle);

  // The spreader: a hopper above the rear axle and a wide screed behind it,
  // which is what actually lays the mat back down.
  const hopper = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.9, 1.6), jacket);
  hopper.position.set(0, 3.35, -1.5);
  hull.add(hopper);

  const spreader = new THREE.Group();
  const screed = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.28, 0.7), darkSteel);
  spreader.add(screed);
  const screedSideGeo = new THREE.BoxGeometry(0.1, 0.42, 0.7);
  for (const side of [-1, 1]) {
    const lip = new THREE.Mesh(screedSideGeo, darkSteel);
    lip.position.set(side * 1.22, 0.14, 0);
    spreader.add(lip);
  }
  spreader.position.set(0, 1.15, -3.7);
  hull.add(spreader);

  for (const z of [2.2, -0.5, -2.4]) {
    for (const side of [-1, 1]) {
      const wheel = truckWheel();
      wheel.position.set(side * 1.04, 0.62, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(mirrorArmGeo, darkSteel);
    arm.position.set(side * 1.16, 2.5, 2.62);
    hull.add(arm);

    const mirror = new THREE.Mesh(mirrorGeo, glass);
    mirror.position.set(side * 1.32, 2.56, 2.68);
    hull.add(mirror);

    const step = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.26), darkSteel);
    step.position.set(side * 1.08, 0.82, 1.6);
    hull.add(step);

    const rear = new THREE.Mesh(tailLightGeo, tailLightMat);
    rear.position.set(side * 0.8, 1.2, -3.24);
    hull.add(rear);
  }

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.24, 0.3), darkSteel);
  bumper.position.set(0, 0.94, 3.02);
  hull.add(bumper);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.04), plateMat);
  plate.position.set(0.72, 1.12, -3.27);
  hull.add(plate);

  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.1, 7), darkSteel);
  chimney.position.set(0.82, 2.3, 2.1);
  hull.add(chimney);

  group.userData.hull = hull;
  group.userData.wheels = wheels;
  group.userData.tank = tank;
  group.userData.spreader = spreader;
  return group;
}

/// A forestry mulcher: a wide tracked machine with a big toothed drum slung
/// on its front, built for reducing standing trees to chips. Forward is +z;
/// the drum spins while the machine works.
export function buildMulcher() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];

  const trackGeo = new THREE.BoxGeometry(0.95, 1.0, 4.4);
  for (const side of [-1, 1]) {
    const track = new THREE.Mesh(trackGeo, darkSteel);
    track.position.set(side * 1.05, 0.5, 0);
    hull.add(track);

    for (const z of [-1.5, 0, 1.5]) {
      const wheel = new THREE.Mesh(trackWheelGeo, steel);
      wheel.position.set(side * 1.05, 0.5, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.0, 3.6), orange);
  frame.position.set(0, 1.3, -0.5);
  hull.add(frame);

  const belly = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.7, 1.4), yellowDark);
  belly.position.set(0, 1.1, -1.6);
  hull.add(belly);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.9, 6), darkSteel);
  exhaust.position.set(0.5, 2.35, -0.6);
  exhaust.rotation.z = 0.08;
  hull.add(exhaust);

  // The cab sits high, so the driver can see the drum's work.
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.35, 1.5), yellow);
  cab.position.set(0, 2.55, -0.7);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.62, 0.08), glass);
  windscreen.position.set(0, 2.72, 0.06);
  hull.add(windscreen);

  const cabGlassGeo = new THREE.BoxGeometry(0.06, 0.55, 1.2);
  for (const side of [-1, 1]) {
    const cabGlass = new THREE.Mesh(cabGlassGeo, glass);
    cabGlass.position.set(side * 0.82, 2.72, -0.7);
    hull.add(cabGlass);
  }

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 1.6), yellowDark);
  roof.position.set(0, 3.28, -0.7);
  hull.add(roof);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.5, 2.05, 0.55);
    hull.add(headlight);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(-0.6, 3.42, -1.2);
  hull.add(beacon);

  // The mulching head: two arms swinging forward, carrying the toothed drum
  // and its shield.
  const drum = new THREE.Group();
  const drumBody = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.7, 10), steel);
  drumBody.rotation.z = Math.PI / 2;
  drum.add(drumBody);
  const toothGeo = new THREE.ConeGeometry(0.14, 0.42, 5);
  for (let i = 0; i < 12; i++) {
    const tooth = new THREE.Mesh(toothGeo, darkSteel);
    const angle = (i / 12) * Math.PI * 2;
    tooth.position.set(Math.sin(angle) * 0.6, Math.cos(angle) * 0.6, (i % 2 === 0 ? 0.62 : -0.62));
    tooth.rotation.z = Math.PI / 2 + angle;
    drum.add(tooth);
  }
  const drumShaftGeo = new THREE.CylinderGeometry(0.12, 0.12, 2.2, 6);
  drumShaftGeo.rotateZ(Math.PI / 2);
  const drumShaft = new THREE.Mesh(drumShaftGeo, steel);
  drum.add(drumShaft);
  drum.position.set(0, 0.85, 3.0);
  hull.add(drum);

  const armGeo = new THREE.BoxGeometry(0.3, 0.3, 2.4);
  const shield = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.6, 0.16), yellowDark);
  shield.position.set(0, 1.35, 4.1);
  hull.add(shield);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, steel);
    arm.position.set(side * 0.8, 1.1, 3.0);
    arm.rotation.x = 0.12;
    hull.add(arm);
  }

  const skidGeo = new THREE.BoxGeometry(0.3, 0.5, 1.2);
  for (const side of [-1, 1]) {
    const skid = new THREE.Mesh(skidGeo, darkSteel);
    skid.position.set(side * 0.95, 0.45, 3.2);
    hull.add(skid);
  }

  group.userData.hull = hull;
  group.userData.drum = drum;
  group.userData.wheels = wheels;
  return group;
}

const jeepBody = new THREE.MeshStandardMaterial({ color: 0xbe3325, roughness: 0.45, metalness: 0.25, flatShading: true });
const jeepTrim = new THREE.MeshStandardMaterial({ color: 0x23262a, roughness: 0.72, metalness: 0.3, flatShading: true });
const jeepAlloy = new THREE.MeshStandardMaterial({ color: 0xb6bcc2, roughness: 0.34, metalness: 0.72, flatShading: true });

// The wheels: a fat off-road tyre with an alloy face and a dark hub, so a
// machine standing still still reads as a four-wheel drive.
const jeepTyreGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.5, 14);
jeepTyreGeo.rotateZ(Math.PI / 2);
const jeepRimGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.54, 12);
jeepRimGeo.rotateZ(Math.PI / 2);
const jeepHubGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.58, 8);
jeepHubGeo.rotateZ(Math.PI / 2);

// A black flare: a half tube arching over a wheel, its axis on the axle.
const jeepFlareGeo = new THREE.CylinderGeometry(0.8, 0.8, 0.66, 10, 1, true, 0, Math.PI);
jeepFlareGeo.rotateZ(Math.PI / 2);

const jeepDrumGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.86, 10);
jeepDrumGeo.rotateZ(Math.PI / 2);
// A round headlamp, a short cylinder facing forward along the machine.
const jeepLampGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.12, 12);
jeepLampGeo.rotateX(Math.PI / 2);

/// One wheel of the jeep: the tyre, its alloy face and the hub, in a group so
/// the whole wheel turns about the axle as the machine rolls.
function jeepWheel() {
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(jeepTyreGeo, darkSteel));

  // Tread lugs on the tyre and spokes on the rim; both merge with the parts
  // they share a material with, so the detail costs no extra draw calls.
  const lugGeo = new THREE.BoxGeometry(0.1, 0.12, 0.14);
  const spokeGeo = new THREE.BoxGeometry(0.04, 0.36, 0.09);
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const lug = new THREE.Mesh(lugGeo, darkSteel);
    lug.position.set(0, Math.sin(angle) * 0.54, Math.cos(angle) * 0.54);
    lug.rotation.x = -angle;
    wheel.add(lug);

    if (i % 2 === 0) {
      for (const side of [-1, 1]) {
        const spoke = new THREE.Mesh(spokeGeo, jeepAlloy);
        spoke.position.set(side * 0.29, Math.sin(angle) * 0.18, Math.cos(angle) * 0.18);
        spoke.rotation.x = -angle;
        wheel.add(spoke);
      }
    }
  }

  wheel.add(new THREE.Mesh(jeepRimGeo, jeepAlloy));
  wheel.add(new THREE.Mesh(jeepHubGeo, jeepTrim));
  return wheel;
}

/// A four-door off-road jeep: a red body under a body-colour hard top, black
/// flares over fat tyres, a slotted grille between round headlamps, and a winch
/// on its front bumper. Forward is +z; the wheels and the winch drum are on
/// userData for whoever drives it.
export function buildJeep() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];
  for (const z of [1.5, -1.42]) {
    for (const side of [-1, 1]) {
      const wheel = jeepWheel();
      wheel.position.set(side * 0.96, 0.62, z);
      hull.add(wheel);
      wheels.push(wheel);

      // The black flare arches over the tyre, well out from the red body.
      const flare = new THREE.Mesh(jeepFlareGeo, jeepTrim);
      flare.position.set(side * 0.96, 0.62, z);
      hull.add(flare);
    }
  }

  // The ladder frame under the floor.
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.26, 4.3), jeepTrim);
  frame.position.set(0, 0.7, 0.04);
  hull.add(frame);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.16, 3.9), jeepBody);
  floor.position.set(0, 0.93, 0.04);
  hull.add(floor);

  // The four doors and the rear quarters, up to the window line.
  const tub = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.82, 2.9), jeepBody);
  tub.position.set(0, 1.36, -0.45);
  hull.add(tub);

  // The hood: lower than the doors, between the front flares.
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.66, 1.3), jeepBody);
  hood.position.set(0, 1.3, 1.62);
  hull.add(hood);

  const cowl = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.18, 0.42), jeepTrim);
  cowl.position.set(0, 1.6, 0.96);
  hull.add(cowl);

  // The vent on the hood's leading edge.
  const vent = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.26), jeepTrim);
  vent.position.set(0, 1.65, 2.04);
  hull.add(vent);

  // The windscreen: dark glass in a red frame, raked back over the hood.
  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.64, 0.08), glass);
  windscreen.position.set(0, 1.98, 0.86);
  windscreen.rotation.x = -0.2;
  hull.add(windscreen);

  const screenPillarGeo = new THREE.BoxGeometry(0.12, 0.72, 0.12);
  for (const side of [-1, 1]) {
    const screenPillar = new THREE.Mesh(screenPillarGeo, jeepBody);
    screenPillar.position.set(side * 0.89, 1.96, 0.85);
    screenPillar.rotation.x = -0.2;
    hull.add(screenPillar);
  }

  // The hard top: a red roof over the four doors, meeting the windscreen's
  // top at the front and carried on its pillars.
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.16, 2.76), jeepBody);
  roof.position.set(0, 2.3, -0.52);
  hull.add(roof);

  const windowGeo = new THREE.BoxGeometry(0.06, 0.4, 2.5);
  for (const side of [-1, 1]) {
    const windows = new THREE.Mesh(windowGeo, glass);
    windows.position.set(side * 0.94, 2.02, -0.5);
    hull.add(windows);
  }

  // The door pillars divide the glass into the four door windows.
  const doorPillarGeo = new THREE.BoxGeometry(0.13, 0.46, 0.16);
  for (const side of [-1, 1]) {
    for (const z of [0.7, -0.1, -1.45]) {
      const doorPillar = new THREE.Mesh(doorPillarGeo, jeepBody);
      doorPillar.position.set(side * 0.95, 2.02, z);
      hull.add(doorPillar);
    }
  }

  // The rear window, over the tailgate.
  const rearWindow = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.4, 0.06), glass);
  rearWindow.position.set(0, 2.02, -1.87);
  hull.add(rearWindow);

  // The handles, one for each of the four doors.
  const handleGeo = new THREE.BoxGeometry(0.05, 0.06, 0.22);
  for (const side of [-1, 1]) {
    for (const z of [0.2, -0.72]) {
      const handle = new THREE.Mesh(handleGeo, jeepTrim);
      handle.position.set(side * 0.97, 1.6, z);
      hull.add(handle);
    }
  }

  // The rock rails under the doors.
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 2.2), jeepTrim);
    rail.position.set(side * 0.94, 0.86, -0.35);
    hull.add(rail);
  }

  // The mirrors on their arms, either side of the windscreen.
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.06), jeepTrim);
    arm.position.set(side * 1.06, 1.84, 0.72);
    hull.add(arm);

    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.15), jeepTrim);
    mirror.position.set(side * 1.17, 1.9, 0.72);
    hull.add(mirror);
  }

  // The grille: seven dark slots in a black panel, the round headlamps
  // flanking it.
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.5, 0.14), jeepTrim);
  grille.position.set(0, 1.44, 2.28);
  hull.add(grille);

  const slotGeo = new THREE.BoxGeometry(0.09, 0.36, 0.05);
  for (let i = -3; i <= 3; i++) {
    const slot = new THREE.Mesh(slotGeo, glass);
    slot.position.set(i * 0.15, 1.44, 2.36);
    hull.add(slot);
  }

  for (const side of [-1, 1]) {
    const headlamp = new THREE.Mesh(jeepLampGeo, headlightMat);
    headlamp.position.set(side * 0.64, 1.44, 2.32);
    hull.add(headlamp);
  }

  // The front bumper, the red tow hooks under it, and the winch on a plate
  // above it: a drum between two cheeks, a fairlead under it and the hook the
  // cable runs out to.
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.3, 0.42), jeepTrim);
  bumper.position.set(0, 0.9, 2.34);
  hull.add(bumper);

  for (const side of [-1, 1]) {
    const tow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.16), jeepBody);
    tow.position.set(side * 0.62, 0.86, 2.5);
    hull.add(tow);
  }

  const winchPlate = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.12, 0.42), jeepTrim);
  winchPlate.position.set(0, 1.12, 2.4);
  hull.add(winchPlate);

  const winchDrum = new THREE.Mesh(jeepDrumGeo, steel);
  winchDrum.position.set(0, 1.26, 2.44);
  hull.add(winchDrum);

  const cheekGeo = new THREE.BoxGeometry(0.12, 0.34, 0.4);
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(cheekGeo, jeepTrim);
    cheek.position.set(side * 0.48, 1.24, 2.44);
    hull.add(cheek);
  }

  const fairlead = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.09, 0.12), steel);
  fairlead.position.set(0, 1.08, 2.62);
  hull.add(fairlead);

  const hook = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.12), steel);
  hook.position.set(0, 1.16, 2.66);
  hull.add(hook);

  // The tailgate: the spare standing on it, the lamps either side of it.
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.26, 0.32), jeepTrim);
  rearBumper.position.set(0, 0.9, -1.96);
  hull.add(rearBumper);

  const spare = jeepWheel();
  spare.rotation.y = Math.PI / 2;
  spare.position.set(0, 1.5, -1.99);
  hull.add(spare);

  const lampGeo = new THREE.BoxGeometry(0.16, 0.3, 0.1);
  for (const side of [-1, 1]) {
    const tailLamp = new THREE.Mesh(lampGeo, orange);
    tailLamp.position.set(side * 0.82, 1.42, -1.92);
    hull.add(tailLamp);
  }

  // The beacon on the roof, so the jeep shows up working after dark.
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.68, 2.42, -1.55);
  hull.add(beacon);

  group.userData.hull = hull;
  group.userData.wheels = wheels;
  group.userData.winchDrum = winchDrum;
  return group;
}

const craneWheelGeo = new THREE.CylinderGeometry(0.72, 0.72, 0.5, 12);
craneWheelGeo.rotateZ(Math.PI / 2);
const craneRailGeo = new THREE.CylinderGeometry(0.1, 0.1, 8.4, 6);
craneRailGeo.rotateX(Math.PI / 2);
craneRailGeo.translate(0, 0, 4.2);
const craneLaceGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.84, 5);
craneLaceGeo.rotateZ(Math.PI / 2);
const craneCableGeo = new THREE.CylinderGeometry(0.085, 0.085, 1, 5);
craneCableGeo.translate(0, -0.5, 0);
const craneHookGeo = new THREE.TorusGeometry(0.17, 0.06, 6, 10, Math.PI * 1.5);

/// A mobile crane: four big wheels under a yellow carrier, a cab at the front,
/// a turret and counterweight at the back and a lattice boom raised over it. A
/// cable runs from the boom's head to the hook block. Forward is +z; the boom,
/// its head, the cable and the hook are on userData for whoever works it.
export function buildCrane() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];
  for (const z of [2.0, -1.9]) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(craneWheelGeo, darkSteel);
      wheel.position.set(side * 1.38, 0.72, z);
      hull.add(wheel);
      wheels.push(wheel);

      const fender = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 1.4), yellowDark);
      fender.position.set(side * 1.38, 1.58, z);
      hull.add(fender);
    }
  }

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.66, 6.4), yellowDark);
  chassis.position.set(0, 1.24, 0);
  hull.add(chassis);

  // The carrier's deck, running the length of the chassis under the boom.
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.44, 4.4), yellow);
  deck.position.set(0, 1.72, 0.5);
  hull.add(deck);

  // Outriggers: a beam and its pad on each corner, so the crane reads as one
  // that has to stand still to lift.
  for (const side of [-1, 1]) {
    for (const z of [1.6, -1.6]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 0.5), darkSteel);
      beam.position.set(side * 1.6, 0.98, z);
      hull.add(beam);

      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.52), steel);
      pad.position.set(side * 2.1, 0.84, z);
      hull.add(pad);
    }
  }

  // The cab rides the carrier's front on the driver's side.
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.35, 1.7), yellow);
  cab.position.set(0.32, 2.6, 2.2);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.72, 0.07), glass);
  windscreen.position.set(0.32, 2.76, 3.06);
  hull.add(windscreen);

  const sideGlassGeo = new THREE.BoxGeometry(0.07, 0.64, 1.4);
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(sideGlassGeo, glass);
    sideGlass.position.set(0.32 + side * 0.86, 2.76, 2.2);
    hull.add(sideGlass);
  }

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.14, 1.86), yellowDark);
  roof.position.set(0.32, 3.32, 2.2);
  hull.add(roof);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.68, 1.36, 3.2);
    hull.add(headlight);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(-0.5, 3.42, 2.2);
  hull.add(beacon);

  // The counterweight over the tail, with the turret the boom swings on.
  const counterweight = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.92, 1.2), darkSteel);
  counterweight.position.set(0, 2.1, -2.5);
  hull.add(counterweight);

  const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 0.5, 10), yellow);
  turret.position.set(0, 2.4, -1.0);
  hull.add(turret);

  // The boom: two steel rails laced together, raised on its pivot over the
  // turret and reaching out ahead of the crane.
  const boom = new THREE.Group();
  boom.position.set(0, 2.55, -1.0);
  boom.rotation.x = -0.62;
  hull.add(boom);

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(craneRailGeo, steel);
    rail.position.set(side * 0.42, 0, 0);
    boom.add(rail);
  }
  for (let i = 1; i < 8; i++) {
    const lace = new THREE.Mesh(craneLaceGeo, darkSteel);
    lace.position.set(0, 0, (i / 8) * 8.4);
    boom.add(lace);
  }

  const boomHead = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.3, 0.5), yellowDark);
  boomHead.position.set(0, 0, 8.4);
  boom.add(boomHead);

  // The sheave under the head, where the cable runs off the boom.
  const boomTip = new THREE.Object3D();
  boomTip.position.set(0, -0.25, 8.4);
  boom.add(boomTip);

  const cable = new THREE.Mesh(craneCableGeo, darkSteel);
  hull.add(cable);

  // The hook block: a block with a sheave over the hook itself.
  const hook = new THREE.Group();
  const block = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.28), steel);
  hook.add(block);

  const sheave = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8), darkSteel);
  sheave.rotation.x = Math.PI / 2;
  hook.add(sheave);

  const hookMesh = new THREE.Mesh(craneHookGeo, steel);
  hookMesh.position.set(0, -0.42, 0);
  hookMesh.rotation.y = Math.PI / 2;
  hook.add(hookMesh);

  const hookTip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.14), steel);
  hookTip.position.set(0, -0.6, 0);
  hook.add(hookTip);

  hull.add(hook);

  group.userData.hull = hull;
  group.userData.wheels = wheels;
  group.userData.boom = boom;
  group.userData.boomTip = boomTip;
  group.userData.cable = cable;
  group.userData.hook = hook;
  return group;
}

/// A cement mixer: a long yellow truck with a great pale barrel of concrete
/// riding on its back, turning slowly as it drives and rearing up on the truck's
/// own bed hinge to run the mix out of the chute at the rear. Forward is +z.
export function buildMixerTruck() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const mixMat = new THREE.MeshStandardMaterial({ color: 0x9d9a90, roughness: 0.92, flatShading: true });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.42, 6.6), darkSteel);
  chassis.position.set(0, 0.92, -0.3);
  hull.add(chassis);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.9, 1.9), yellow);
  cab.position.set(0, 2.05, 2.2);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.78, 0.08), glass);
  windscreen.position.set(0, 2.36, 3.16);
  hull.add(windscreen);

  const sideWindowGeo = new THREE.BoxGeometry(0.08, 0.66, 1.3);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(sideWindowGeo, glass);
    sideWindow.position.set(side * 1.06, 2.3, 2.15);
    hull.add(sideWindow);
  }

  const visor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 0.55), yellowDark);
  visor.position.set(0, 3.05, 2.75);
  hull.add(visor);

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.58, 3.1, 2.0);
  hull.add(beacon);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.74, 1.5, 3.18);
    hull.add(headlight);

    const tail = new THREE.Mesh(tailLightGeo, tailLightMat);
    tail.position.set(side * 0.86, 1.32, -3.62);
    hull.add(tail);
  }

  // The bed rides on a hinge at its rear, like the dump truck's, so the barrel
  // rears up and pours without the cab moving with it.
  const bed = new THREE.Group();
  bed.position.set(0, 1.13, -3.3);
  hull.add(bed);

  const body = new THREE.Group();
  body.position.set(0, -1.13, 3.3);
  bed.add(body);

  const cradle = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 3.6), darkSteel);
  cradle.position.set(0, 1.5, -1.0);
  body.add(cradle);

  for (const side of [-1, 1]) {
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.4, 8), steel);
    roller.rotation.z = Math.PI / 2;
    roller.position.set(side * 1.02, 1.75, -2.1);
    body.add(roller);
  }

  // The barrel turns about its own long axis, so every part of it sits
  // symmetrically round that axis and the drum reads as turning.
  const drum = new THREE.Group();
  drum.position.set(0, 2.65, -1.0);
  body.add(drum);

  const barrelGeo = new THREE.CylinderGeometry(1.15, 0.9, 3.3, 12);
  barrelGeo.rotateX(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, mixMat);
  body.add(drum);
  drum.add(barrel);

  const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.5, 0.6, 10), steel);
  throat.rotation.x = Math.PI / 2;
  throat.position.set(0, 0, -1.85);
  drum.add(throat);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6), mixMat);
  nose.position.set(0, 0, 1.72);
  drum.add(nose);

  // The fins welded round the barrel: they show the drum turning as it drives.
  const finGeo = new THREE.BoxGeometry(0.08, 0.5, 2.8);
  for (let fin = 0; fin < 4; fin++) {
    const angle = (fin / 4) * Math.PI * 2;
    const blade = new THREE.Mesh(finGeo, steel);
    blade.position.set(Math.cos(angle) * 1.0, Math.sin(angle) * 1.0, 0);
    blade.rotation.z = angle - Math.PI / 2;
    drum.add(blade);
  }

  // The chute under the mouth: the mix runs down it and leaves the truck.
  const chute = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 2.0), steel);
  chute.position.set(0, 1.5, -2.5);
  chute.rotation.x = 0.42;
  body.add(chute);

  const chuteLipGeo = new THREE.BoxGeometry(0.1, 0.24, 2.0);
  for (const side of [-1, 1]) {
    const lip = new THREE.Mesh(chuteLipGeo, darkSteel);
    lip.position.set(side * 0.35, 1.62, -2.5);
    lip.rotation.x = 0.42;
    body.add(lip);
  }

  // Where the mix leaves the chute, and the heap of it in the drum that shows
  // at the mouth while the barrel is loaded.
  const pour = new THREE.Object3D();
  pour.position.set(0, 1.15, -3.5);
  body.add(pour);

  const cargo = new THREE.Group();
  const heap = new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.45, 7), mixMat);
  cargo.add(heap);
  cargo.position.set(0, 1.2, -3.2);
  cargo.visible = false;
  body.add(cargo);

  const wheels = [];
  for (const z of [2.4, -0.7, -2.7]) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(truckTyreGeo, darkSteel);
      wheel.position.set(side * 1.04, 0.62, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  group.userData.hull = hull;
  group.userData.bed = bed;
  group.userData.drum = drum;
  group.userData.cargo = cargo;
  group.userData.pour = pour;
  group.userData.wheels = wheels;
  return group;
}

/// A wheel loader: an articulated yellow loader on four fat tyres, with a pair
/// of lift arms reaching out over its nose to a wide bucket. Driving it into a
/// heap and holding the action scoops the loose ground up; a full bucket then
/// tips into a truck's bed or back onto the ground. Forward is +z; the lift
/// arms, the bucket, its lip and the heap in it are on userData for whoever
/// works them.
export function buildLoader() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];
  for (const z of [1.95, -1.75]) {
    for (const side of [-1, 1]) {
      const wheel = truckWheel();
      wheel.position.set(side * 1.18, 0.68, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  // The rear frame carries the engine; the narrow front chassis carries the
  // arms, and the two hinge on the articulation between them.
  const rear = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 2.5), yellow);
  rear.position.set(0, 1.36, -1.0);
  hull.add(rear);

  const engine = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.62, 1.3), yellowDark);
  engine.position.set(0, 2.08, -1.35);
  hull.add(engine);

  const front = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.8, 1.9), yellow);
  front.position.set(0, 1.25, 1.0);
  hull.add(front);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.44, 0.2), darkSteel);
  nose.position.set(0, 1.16, 1.94);
  hull.add(nose);

  const articulation = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.5, 0.72), darkSteel);
  articulation.position.set(0, 0.95, -0.02);
  hull.add(articulation);

  // The cab sits over the articulation, so the driver looks straight down the
  // arms at the bucket.
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.4, 1.6), yellow);
  cab.position.set(-0.05, 2.5, 0.25);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.62, 0.08), glass);
  windscreen.position.set(-0.05, 2.78, 1.06);
  hull.add(windscreen);

  const cabGlassGeo = new THREE.BoxGeometry(0.08, 0.58, 1.3);
  for (const side of [-1, 1]) {
    const cabGlass = new THREE.Mesh(cabGlassGeo, glass);
    cabGlass.position.set(-0.05 + side * 0.75, 2.78, 0.2);
    hull.add(cabGlass);
  }

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.14, 1.7), yellowDark);
  roof.position.set(-0.05, 3.26, 0.25);
  hull.add(roof);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.42, 1.3, 1.98);
    hull.add(headlight);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(-0.62, 3.42, 0.5);
  hull.add(beacon);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.9, 6), darkSteel);
  exhaust.position.set(0.58, 2.5, -1.5);
  hull.add(exhaust);

  // The lift arms: a pair hinged behind the cab, outboard of the chassis,
  // reaching over the nose to the bucket. The hinge is a group of its own, so
  // the pair swings together.
  const boom = new THREE.Group();
  boom.position.set(0, 1.55, 0.25);
  hull.add(boom);

  const boomGeo = new THREE.BoxGeometry(0.24, 0.36, 2.5);
  boomGeo.translate(0, 0, 1.25);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(boomGeo, yellowDark);
    arm.position.set(side * 0.85, 0, 0);
    boom.add(arm);
  }

  const tie = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.26, 0.26), steel);
  tie.position.set(0, 0, 1.0);
  boom.add(tie);

  // The bucket hangs at the end of the arms on a group of its own, so it can
  // curl back to hold a load and tip forward to let it go.
  const bucket = new THREE.Group();
  bucket.position.set(0, 0, 2.5);
  boom.add(bucket);

  const bucketBack = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.86, 0.14), steel);
  bucketBack.position.set(0, 0.22, -0.3);
  bucket.add(bucketBack);

  const bucketFloor = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 1.0), steel);
  bucketFloor.position.set(0, -0.2, 0.2);
  bucket.add(bucketFloor);

  const bucketSideGeo = new THREE.BoxGeometry(0.13, 0.86, 0.98);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(bucketSideGeo, steel);
    plate.position.set(side * 0.94, 0.18, 0.2);
    bucket.add(plate);
  }

  const cuttingEdge = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.12, 0.2), darkSteel);
  cuttingEdge.position.set(0, -0.28, 0.72);
  bucket.add(cuttingEdge);

  const bucketToothGeo = new THREE.BoxGeometry(0.12, 0.16, 0.16);
  for (const dx of [-0.8, -0.4, 0, 0.4, 0.8]) {
    const tooth = new THREE.Mesh(bucketToothGeo, darkSteel);
    tooth.position.set(dx, -0.32, 0.84);
    bucket.add(tooth);
  }

  // Where the cutting edge meets the ground, in the bucket's own space: the
  // scooping code asks this point where it is and cuts exactly there.
  const lip = new THREE.Object3D();
  lip.position.set(0, -0.34, 0.9);
  bucket.add(lip);

  // The heap in the bucket: a material of its own, so a scoop of sand, gravel
  // or stone shows in it without tinting another machine's load.
  const loadMat = new THREE.MeshStandardMaterial({ color: 0x7a4a28, roughness: 0.97, flatShading: true });
  const load = new THREE.Mesh(new THREE.ConeGeometry(0.72, 0.42, 7), loadMat);
  load.position.set(0, 0.16, 0.18);
  load.scale.set(1.2, 1, 0.7);
  load.visible = false;
  bucket.add(load);

  group.userData.hull = hull;
  group.userData.boom = boom;
  group.userData.bucket = bucket;
  group.userData.lip = lip;
  group.userData.load = load;
  group.userData.loadMat = loadMat;
  group.userData.wheels = wheels;
  return group;
}

/// An articulated hauler: a big orange six-wheeled dumper with a hinge in the
/// middle, between the tractor and the bed, so it turns tighter than the dump
/// truck and carries a heavier load. Its bed rears up on the same hinge as the
/// truck's and runs the load out of the back. Forward is +z; the bed, its
/// tailgate, the load and the pour point are on userData.
export function buildHauler() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.5, 7.4), darkSteel);
  chassis.position.set(0, 1.05, -0.2);
  hull.add(chassis);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.9, 2.1), orange);
  cab.position.set(0, 2.1, 2.4);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.84, 0.08), glass);
  windscreen.position.set(0, 2.42, 3.46);
  hull.add(windscreen);

  const sideWindowGeo = new THREE.BoxGeometry(0.07, 0.7, 1.4);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(sideWindowGeo, glass);
    sideWindow.position.set(side * 1.16, 2.4, 2.35);
    hull.add(sideWindow);
  }

  const visor = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 0.6), darkSteel);
  visor.position.set(0, 3.16, 3.1);
  hull.add(visor);

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.62, 3.06, 2.2);
  hull.add(beacon);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.78, 1.6, 3.46);
    hull.add(headlight);
  }

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 0.1), darkSteel);
  grille.position.set(0, 1.85, 3.48);
  hull.add(grille);

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.3, 0.34), darkSteel);
  bumper.position.set(0, 1.05, 3.6);
  hull.add(bumper);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.3, 7), darkSteel);
  exhaust.position.set(0.92, 2.6, 1.6);
  hull.add(exhaust);

  // The articulation: the saddle that the tractor and the bed hinge on, with
  // its two hydraulic rams steering the machine about its middle.
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.62, 1.4), darkSteel);
  saddle.position.set(0, 1.1, -0.55);
  hull.add(saddle);

  for (const side of [-1, 1]) {
    const ram = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 1.8), steel);
    ram.position.set(side * 0.78, 0.82, -0.3);
    ram.rotation.y = side * 0.12;
    hull.add(ram);
  }

  // The bed rides on a hinge at its rear floor, like the dump truck's, so
  // the same tip runs the load out of the back of it.
  const bed = new THREE.Group();
  bed.position.set(0, 1.3, -3.4);
  hull.add(bed);

  const body = new THREE.Group();
  body.position.set(0, -1.3, 3.4);
  bed.add(body);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.2, 4.1), orange);
  floor.position.set(0, 1.4, -1.35);
  body.add(floor);

  const sideWallGeo = new THREE.BoxGeometry(0.18, 1.15, 4.1);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(sideWallGeo, orange);
    wall.position.set(side * 1.26, 1.97, -1.35);
    body.add(wall);
  }

  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.15, 0.18), orange);
  frontWall.position.set(0, 1.97, 0.78);
  body.add(frontWall);

  // The tailgate hangs from its top edge and swings out of the way as the bed
  // comes up, so the load runs out under it.
  const tailgate = new THREE.Group();
  tailgate.position.set(0, 2.53, -3.38);
  body.add(tailgate);

  const gate = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.05, 0.16), orange);
  gate.position.set(0, -0.53, 0);
  tailgate.add(gate);

  const ribGeo = new THREE.BoxGeometry(0.07, 1.1, 4.0);
  for (const side of [-1, 1]) {
    const rib = new THREE.Mesh(ribGeo, darkSteel);
    rib.position.set(side * 1.37, 1.97, -1.35);
    body.add(rib);
  }

  // The load stands on the bed's floor, so it sinks into the bed as it runs
  // out, and it carries a material of its own so a heap of stone reads apart
  // from one of sand.
  const cargo = new THREE.Group();
  cargo.position.set(0, 1.5, -1.35);
  const cargoMat = new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.95, flatShading: true });
  const heap = new THREE.Mesh(new THREE.ConeGeometry(1.25, 0.95, 7), cargoMat);
  heap.position.set(0, 0.66, 0);
  heap.scale.set(1.05, 1, 1.5);
  cargo.add(heap);
  const heapB = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.65, 6), cargoMat);
  heapB.position.set(0.4, 0.54, -1.1);
  heapB.scale.set(1, 1, 1.2);
  cargo.add(heapB);
  cargo.visible = false;
  body.add(cargo);

  // Where a tipped load runs out: just inside the tailgate, on the floor.
  const pour = new THREE.Object3D();
  pour.position.set(0, 1.45, -3.45);
  body.add(pour);

  const wheels = [];
  for (const z of [2.2, -1.0, -2.6]) {
    for (const side of [-1, 1]) {
      const wheel = truckWheel();
      wheel.position.set(side * 1.16, 0.72, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  group.userData.hull = hull;
  group.userData.bed = bed;
  group.userData.tailgate = tailgate;
  group.userData.body = body;
  group.userData.cargo = cargo;
  group.userData.cargoMat = cargoMat;
  group.userData.pour = pour;
  group.userData.wheels = wheels;
  return group;
}

/// A hydraulic breaker: an orange tracked carrier with a straight boom and a
/// heavy chisel hammer hanging off its front. The action runs the hammer, which
/// breaks boulders, blocks and wrecks apart where they lie instead of shoving
/// them along the sand. Forward is +z; the chisel and the wheels are on
/// userData for whoever works them.
export function buildBreaker() {
  const group = new THREE.Group();
  const hull = new THREE.Group();
  group.add(hull);

  const wheels = [];
  const trackGeo = new THREE.BoxGeometry(0.85, 0.9, 4.2);
  for (const side of [-1, 1]) {
    const track = new THREE.Mesh(trackGeo, darkSteel);
    track.position.set(side * 1.05, 0.46, 0);
    hull.add(track);

    for (const z of [-1.4, 0, 1.4]) {
      const wheel = new THREE.Mesh(trackWheelGeo, steel);
      wheel.position.set(side * 1.05, 0.46, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 3.2), darkSteel);
  deck.position.set(0, 0.96, -0.2);
  hull.add(deck);

  // The carrier is orange, like the breakers working the site: a body over the
  // deck, its counterweight behind and the cab set off to one side.
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.0, 2.4), orange);
  body.position.set(0, 1.6, -0.6);
  hull.add(body);

  const counterweight = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 0.9), orange);
  counterweight.position.set(0, 1.5, -1.95);
  hull.add(counterweight);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.25, 1.3), orange);
  cab.position.set(-0.45, 2.7, -0.6);
  hull.add(cab);

  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.56, 0.08), glass);
  windscreen.position.set(-0.45, 2.94, 0.06);
  hull.add(windscreen);

  const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 1.1), glass);
  cabGlass.position.set(-1.08, 2.94, -0.6);
  hull.add(cabGlass);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 1.4), darkSteel);
  roof.position.set(-0.45, 3.38, -0.6);
  hull.add(roof);

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.6, 1.5, 0.62);
    hull.add(headlight);
  }

  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0.55, 3.5, -0.6);
  hull.add(beacon);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.9, 6), darkSteel);
  exhaust.position.set(0.55, 2.5, -1.0);
  hull.add(exhaust);

  // The boom: a straight steel arm out over the front, braced by a ram above
  // it, with the hammer hanging from its head.
  const boom = new THREE.Group();
  boom.position.set(0, 2.05, 0.35);
  hull.add(boom);

  const boomGeo = new THREE.BoxGeometry(0.42, 0.46, 2.7);
  boomGeo.translate(0, 0, 1.35);
  const boomMesh = new THREE.Mesh(boomGeo, steel);
  boom.add(boomMesh);

  const boomRamGeo = new THREE.BoxGeometry(0.24, 0.24, 1.1);
  boomRamGeo.translate(0, 0, 0.55);
  const boomRam = new THREE.Mesh(boomRamGeo, darkSteel);
  boomRam.position.set(0, 0.44, 0.3);
  boomRam.rotation.x = -0.3;
  boom.add(boomRam);

  const hammerBody = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.25, 0.8), darkSteel);
  hammerBody.position.set(0, 1.55, 3.05);
  hull.add(hammerBody);

  // The chisel slides in the housing: its own group, so the scene can drive it
  // down onto the boulder and let it ride back up between blows.
  const hammer = new THREE.Group();
  hammer.position.set(0, 1.2, 3.05);
  hull.add(hammer);

  const chisel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, 0.3), steel);
  chisel.position.set(0, -0.45, 0);
  hammer.add(chisel);

  const chiselTip = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.3, 4), darkSteel);
  chiselTip.position.set(0, -1.06, 0);
  chiselTip.rotation.x = Math.PI;
  hammer.add(chiselTip);

  group.userData.hull = hull;
  group.userData.wheels = wheels;
  group.userData.boom = boom;
  group.userData.hammer = hammer;
  return group;
}

const skinMat = new THREE.MeshStandardMaterial({ color: 0xc09472, roughness: 0.85, flatShading: true });
const legMat = new THREE.MeshStandardMaterial({ color: 0x2f3a44, roughness: 0.9, flatShading: true });
const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf0c04a, roughness: 0.6, flatShading: true });

/// One site worker, about 1.75 units tall and standing on y = 0.
export function buildWorker(shirtColor = 0xc0492f) {
  const group = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.85, flatShading: true });

  const legGeo = new THREE.BoxGeometry(0.2, 0.74, 0.24);
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, legMat);
    leg.position.set(side * 0.14, 0.37, 0);
    group.add(leg);
  }

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.32), shirt);
  torso.position.set(0, 1.05, 0);
  group.add(torso);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.57, 0.09, 0.34), helmetMat);
  stripe.position.set(0, 1.02, 0);
  group.add(stripe);

  const armGeo = new THREE.BoxGeometry(0.14, 0.55, 0.16);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, shirt);
    arm.position.set(side * 0.34, 1.02, 0);
    arm.rotation.z = side * 0.08;
    group.add(arm);
  }

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), skinMat);
  head.position.set(0, 1.54, 0);
  group.add(head);

  const helmet = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.16, 8), helmetMat);
  helmet.position.set(0, 1.68, 0);
  group.add(helmet);

  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 8), helmetMat);
  brim.position.set(0, 1.61, 0.05);
  group.add(brim);

  return group;
}

/// Concatenates a handful of transformed geometries into one: positions,
/// normals and texture coordinates, which is everything a primitive has.
function mergeGeometries(geometries) {
  let count = 0;
  for (const geometry of geometries) count += geometry.attributes.position.count;
  if (count === 0) return null;

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  let cursor = 0;

  for (const geometry of geometries) {
    const vertices = geometry.attributes.position.count;
    positions.set(geometry.attributes.position.array, cursor * 3);
    if (geometry.attributes.normal) normals.set(geometry.attributes.normal.array, cursor * 3);
    if (geometry.attributes.uv) uvs.set(geometry.attributes.uv.array, cursor * 2);
    cursor += vertices;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

/// Bakes the parts that never move into one mesh per material. A machine is
/// two dozen draw calls otherwise, and a yard of them is most of a frame; the
/// parts named on userData are the ones the scene poses, so those stay their
/// own objects and keep their pivots.
export function bakeStatics(root) {
  const keep = new Set();
  for (const [key, value] of Object.entries(root.userData)) {
    // The hull is the whole machine's frame, not a part of it.
    if (key === 'hull') continue;
    if (value?.isObject3D) keep.add(value);
    else if (Array.isArray(value)) {
      for (const item of value) if (item?.isObject3D) keep.add(item);
    }
  }

  bakeGroup(root, keep);
}

function bakeGroup(group, keep) {
  const parts = [];
  for (const child of group.children) {
    if (keep.has(child)) continue;
    if (child.isMesh && !child.isInstancedMesh) parts.push(child);
  }

  if (parts.length > 1) {
    const byMaterial = new Map();
    for (const part of parts) {
      part.updateMatrix();
      // Keep the place the part had inside this group.
      const geometry = part.geometry.index
        ? part.geometry.toNonIndexed()
        : part.geometry.clone();
      geometry.applyMatrix4(part.matrix);

      const list = byMaterial.get(part.material);
      if (list) list.push(geometry);
      else byMaterial.set(part.material, [geometry]);

      group.remove(part);
    }

    for (const [material, geometries] of byMaterial) {
      const merged = mergeGeometries(geometries);
      for (const geometry of geometries) geometry.dispose();
      if (merged) group.add(new THREE.Mesh(merged, material));
    }
  }

  // The pivots — the house, the boom, a blade — keep their own parts baked
  // inside them, so they still turn as one piece.
  for (const child of group.children) {
    if (child.isGroup) bakeGroup(child, keep);
  }
}
