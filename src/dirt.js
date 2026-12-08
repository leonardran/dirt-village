// Loose dirt: a pool of small clods that lie on the ground, get kicked up by
// the machines, tumble and settle again where they land.
//
// The heightfield gives the site its shape; these give it grain. One
// InstancedMesh draws the whole pool in a single call, so several hundred
// pieces of dirt cost no more than a few boxes, and each clod follows the
// ground under it as the terrain is dug or piled.

import * as THREE from 'three';

const DRY = [0x7a4a28, 0x8a5a33, 0x6b3f22, 0x94633a, 0x71452a];
const WET = [0x4a3623, 0x3f2f1e, 0x55402a];

const RADIUS = 0.17;

export class DirtChunks {
  constructor(root, terrain, count = 800) {
    this.terrain = terrain;
    this.count = count;
    this.cursor = 0;
    this.time = 0;

    const geometry = new THREE.IcosahedronGeometry(RADIUS, 0);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.97,
      metalness: 0,
      flatShading: true
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'dirt-clods';
    root.add(this.mesh);

    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();
    this.chunks = [];

    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < count; i++) {
      this.chunks.push({
        state: 'idle',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 1,
        rx: 0,
        ry: 0,
        rz: 0,
        ax: 0,
        ay: 0,
        az: 0,
        calm: 0
      });
      this.mesh.setMatrixAt(i, hidden);
      this.mesh.setColorAt(i, this.color.set(DRY[0]));
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }

  /// Takes the next slot in the ring and puts a clod in it.
  spawn(x, y, z, { vx = 0, vy = 0, vz = 0, scale = 1, wet = 0 } = {}) {
    const slot = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;
    const chunk = this.chunks[slot];

    chunk.state = 'flying';
    chunk.x = x;
    chunk.y = y;
    chunk.z = z;
    chunk.vx = vx;
    chunk.vy = vy;
    chunk.vz = vz;
    chunk.scale = scale;
    chunk.rx = Math.random() * Math.PI * 2;
    chunk.ry = Math.random() * Math.PI * 2;
    chunk.rz = Math.random() * Math.PI * 2;
    chunk.ax = (Math.random() - 0.5) * 7;
    chunk.ay = (Math.random() - 0.5) * 7;
    chunk.az = (Math.random() - 0.5) * 7;
    chunk.calm = this.time;

    const palette = wet > 0.25 ? WET : DRY;
    this.color.set(palette[Math.floor(Math.random() * palette.length)]);
    this.mesh.setColorAt(slot, this.color);
    this.mesh.instanceColor.needsUpdate = true;

    return chunk;
  }

  /// A handful of clods thrown out of a cut, a bucket or a tipped bed.
  burst(x, z, amount, { spread = 1.8, speed = 2.4, up = 3, scale = 1, wet } = {}) {
    const ground = this.terrain.heightAt(x, z);
    const moisture = wet ?? this.terrain.wetnessAt(x, z);

    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.random() * spread;
      this.spawn(x + Math.cos(angle) * radius, ground + 0.1 + Math.random() * 0.4, z + Math.sin(angle) * radius, {
        vx: Math.cos(angle) * speed * (0.4 + Math.random()),
        vy: up * (0.5 + Math.random()),
        vz: Math.sin(angle) * speed * (0.4 + Math.random()),
        scale: scale * (0.55 + Math.random() * 0.9),
        wet: moisture
      });
    }
  }

  /// Lays clods down already at rest, for ground that should look loose.
  scatter(x, z, radius, amount, wet) {
    const moisture = wet ?? this.terrain.wetnessAt(x, z);

    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const distance = Math.sqrt(Math.random()) * radius;
      const px = x + Math.cos(angle) * distance;
      const pz = z + Math.sin(angle) * distance;

      const chunk = this.spawn(px, this.terrain.heightAt(px, pz) + 0.05, pz, {
        scale: 0.5 + Math.random() * 0.9,
        wet: moisture
      });
      chunk.state = 'settled';
      chunk.vx = 0;
      chunk.vy = 0;
      chunk.vz = 0;
    }
  }

  /// Anything resting under a moving machine is thrown ahead of it.
  churn(x, z, dirX, dirZ, speed, dt) {
    if (speed < 0.5) return;

    const reach = 3.4 * 3.4;
    const push = Math.min(speed, 6);

    for (const chunk of this.chunks) {
      if (chunk.state !== 'settled') continue;
      if (this.time - chunk.calm < 0.45) continue;

      const dx = chunk.x - x;
      const dz = chunk.z - z;
      if (dx * dx + dz * dz > reach) continue;

      chunk.state = 'flying';
      chunk.vx = dirX * push * 0.5 + (Math.random() - 0.5) * 1.6;
      chunk.vz = dirZ * push * 0.5 + (Math.random() - 0.5) * 1.6;
      chunk.vy = 0.7 + Math.random() * 1.6;
      chunk.ax = (Math.random() - 0.5) * 9;
      chunk.ay = (Math.random() - 0.5) * 9;
      chunk.az = (Math.random() - 0.5) * 9;
      chunk.calm = this.time;
    }
  }

  update(dt) {
    this.time += dt;

    for (let i = 0; i < this.count; i++) {
      const chunk = this.chunks[i];
      if (chunk.state === 'idle') continue;

      if (chunk.state === 'flying') {
        chunk.vy -= 22 * dt;
        chunk.x += chunk.vx * dt;
        chunk.y += chunk.vy * dt;
        chunk.z += chunk.vz * dt;
        chunk.rx += chunk.ax * dt;
        chunk.ry += chunk.ay * dt;
        chunk.rz += chunk.az * dt;

        const ground = this.terrain.heightAt(chunk.x, chunk.z);
        if (chunk.y <= ground + 0.06) {
          chunk.y = ground + 0.06;
          if (Math.abs(chunk.vy) < 1.5) {
            chunk.state = 'settled';
            chunk.vx = 0;
            chunk.vy = 0;
            chunk.vz = 0;
            chunk.calm = this.time;
          } else {
            // A little bounce, and the clod skids to a stop.
            chunk.vy *= -0.26;
            chunk.vx *= 0.5;
            chunk.vz *= 0.5;
            chunk.ax *= 0.5;
            chunk.az *= 0.5;
          }
        }
      } else {
        // Resting clods follow the ground as it is dug away or piled up.
        const ground = this.terrain.heightAt(chunk.x, chunk.z);
        const target = ground + 0.06;
        if (Math.abs(chunk.y - target) > 0.01) {
          chunk.y += (target - chunk.y) * Math.min(1, dt * 9);
        }
      }

      this.dummy.position.set(chunk.x, chunk.y, chunk.z);
      this.dummy.rotation.set(chunk.rx, chunk.ry, chunk.rz);
      this.dummy.scale.setScalar(chunk.scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
