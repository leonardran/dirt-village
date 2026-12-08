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

  group.userData.hull = hull;
  group.userData.blade = blade;
  group.userData.wheels = wheels;
  return group;
}

/// A dump truck: a yellow cab, a red-orange bed and six off-road wheels.
/// Its load is hidden until the player fills it at the quarry.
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

  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(lightGeo, headlightMat);
    headlight.position.set(side * 0.7, 1.42, 2.46);
    hull.add(headlight);
  }

  const bed = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.18, 3.4), orange);
  floor.position.set(0, 1.22, -1.2);
  bed.add(floor);

  const sideWallGeo = new THREE.BoxGeometry(0.16, 1.0, 3.4);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(sideWallGeo, orange);
    wall.position.set(side * 1.06, 1.72, -1.2);
    bed.add(wall);
  }

  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.0, 0.16), orange);
  frontWall.position.set(0, 1.72, 0.52);
  bed.add(frontWall);

  const tailgate = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.9, 0.14), orange);
  tailgate.position.set(0, 1.68, -2.88);
  bed.add(tailgate);

  const ribGeo = new THREE.BoxGeometry(0.06, 0.95, 3.3);
  for (const side of [-1, 1]) {
    const rib = new THREE.Mesh(ribGeo, yellowDark);
    rib.position.set(side * 1.15, 1.72, -1.2);
    bed.add(rib);
  }
  hull.add(bed);

  const cargo = new THREE.Group();
  const heap = new THREE.Mesh(new THREE.ConeGeometry(1.05, 0.8, 7), gravelMat);
  heap.position.set(0, 1.85, -1.2);
  heap.scale.set(1.05, 1, 1.5);
  cargo.add(heap);
  const heapB = new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.55, 6), gravelMat);
  heapB.position.set(0.35, 1.75, -2.1);
  heapB.scale.set(1, 1, 1.2);
  cargo.add(heapB);
  cargo.visible = false;
  hull.add(cargo);

  const wheels = [];
  for (const z of [1.6, -0.6, -2.0]) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(bigWheelGeo, darkSteel);
      wheel.position.set(side * 1.02, 0.62, z);
      hull.add(wheel);
      wheels.push(wheel);
    }
  }

  group.userData.hull = hull;
  group.userData.bed = bed;
  group.userData.cargo = cargo;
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
