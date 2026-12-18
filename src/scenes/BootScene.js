// The title screen: a small diorama of the site, and the way in.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addText, clearHUD } from '../hud.js';
import { buildDozer } from '../machines.js';
import { onInstallAvailable, installApp } from '../pwa.js';
import { GameScene } from './GameScene.js';
import { loadSite } from '../site.js';

export class BootScene extends Scene {
  create() {
    clearHUD();
    this.time = 0;
    this.started = false;
    this.radius = 22;

    this.root.background = new THREE.Color(0x9fc7e2);
    this.root.fog = new THREE.Fog(0x9fc7e2, 40, 140);

    this.root.add(new THREE.AmbientLight(0xc4d4e0, 1.4));
    const sun = new THREE.DirectionalLight(0xffe6bd, 2.6);
    sun.position.set(-20, 26, 14);
    this.root.add(sun);

    const dirt = new THREE.MeshStandardMaterial({ color: 0x7a4a28, roughness: 0.95, flatShading: true });
    const pine = new THREE.MeshStandardMaterial({ color: 0x2f5a2d, roughness: 0.9, flatShading: true });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3d2c1e, roughness: 0.95, flatShading: true });
    const stone = new THREE.MeshStandardMaterial({ color: 0x7d7668, roughness: 0.95, flatShading: true });

    const ground = new THREE.Mesh(new THREE.CylinderGeometry(23, 31, 8, 22), dirt);
    ground.position.y = -4;
    this.root.add(ground);

    const plateau = new THREE.Mesh(new THREE.ConeGeometry(8, 3.4, 8), dirt);
    plateau.position.set(6, 1.2, -7);
    this.root.add(plateau);

    for (const [x, z, scale] of [
      [-9, 5, 0.8],
      [-14, -6, 1.0],
      [-4, 10, 0.7],
      [13, 6, 0.9],
      [16, -9, 0.75],
      [-17, 9, 0.85]
    ]) {
      const mound = new THREE.Mesh(new THREE.ConeGeometry(3.4 * scale, 1.6 * scale, 7), dirt);
      mound.position.set(x, 0.3, z);
      this.root.add(mound);
    }

    for (const [x, z, scale] of [
      [-12, -2, 1.0],
      [9, -3, 0.9],
      [-2, -14, 1.1],
      [-19, 1, 0.8],
      [16, 1, 0.85],
      [-8, -13, 0.95],
      [4, 13, 0.85],
      [-16, -11, 0.9],
      [19, -5, 0.8]
    ]) {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 2.2, 5), trunkMat);
      trunk.position.y = 1.1;
      tree.add(trunk);
      for (const [y, radius, height] of [
        [2.4, 1.5, 2.4],
        [3.7, 1.15, 2.0],
        [4.8, 0.75, 1.6]
      ]) {
        const layer = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 6), pine);
        layer.position.y = y;
        tree.add(layer);
      }
      tree.position.set(x, 0, z);
      tree.scale.setScalar(scale);
      this.root.add(tree);
    }

    for (const [x, z, s] of [[-7, 3, 1.1], [3, -5, 0.8], [11, 2, 0.9]]) {
      const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(1.2 * s, 0), stone);
      rock.position.set(x, 0.6 * s, z);
      rock.rotation.set(x, z, 0.4);
      this.root.add(rock);
    }

    this.dozer = buildDozer();
    this.dozer.position.set(1.5, 0.1, 1.5);
    this.dozer.rotation.y = -0.55;
    this.root.add(this.dozer);

    addText('DIRT VILLAGE', {
      top: '16%',
      left: '0',
      right: '0',
      textAlign: 'center',
      fontSize: '34px',
      letterSpacing: '0.16em',
      color: '#17222b',
      textShadow: '0 2px 16px rgba(255,255,255,0.45)',
      pointerEvents: 'none'
    });

    addText('FREE-PLAY SANDBOX', {
      top: 'calc(16% + 44px)',
      left: '0',
      right: '0',
      textAlign: 'center',
      fontSize: '12px',
      letterSpacing: '0.32em',
      color: '#6f4a0d',
      pointerEvents: 'none'
    });

    addText('A free-play sandbox. Dig the ground, push the loads,\nhaul material and try every machine. No targets — just the site.', {
      top: 'calc(16% + 74px)',
      left: '0',
      right: '0',
      textAlign: 'center',
      fontSize: '14px',
      fontWeight: '400',
      lineHeight: '1.5',
      color: '#26343d',
      textShadow: '0 2px 12px rgba(255,255,255,0.4)',
      pointerEvents: 'none'
    });

    this.playButton = addButton({
      icon: 'play',
      label: 'Play',
      onPress: () => this.start(),
      style: {
        position: 'absolute',
        left: '50%',
        bottom: '20%',
        transform: 'translateX(-50%)',
        width: '86px',
        height: '86px',
        backgroundColor: 'rgba(11,15,19,0.72)',
        border: '1px solid rgba(240,192,74,0.7)',
        backgroundSize: '42%'
      }
    });

    addText('WASD drive · Space works the machine · O every button · 1-9 or Q switches · drag to look · pinch or wheel zooms', {
      bottom: '9%',
      left: '0',
      right: '0',
      textAlign: 'center',
      fontSize: '12px',
      fontWeight: '400',
      color: 'rgba(23,34,43,0.82)',
      pointerEvents: 'none'
    });

    // Only shown where the browser actually offers an install prompt; the
    // button installs the game as its own window with its own icon.
    this.installButton = addButton({
      icon: 'download',
      label: 'Install app',
      onPress: () => installApp(),
      style: {
        position: 'absolute',
        top: '16px',
        right: '16px',
        width: '48px',
        height: '48px',
        display: 'none',
        backgroundColor: 'rgba(11,15,19,0.72)',
        border: '1px solid rgba(240,192,74,0.7)',
        backgroundSize: '44%'
      }
    });
    this.offInstall = onInstallAvailable((available) => {
      this.installButton.style.display = available ? 'block' : 'none';
    });

    this.onKeyDown = (event) => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault();
      this.start();
    };
    window.addEventListener('keydown', this.onKeyDown);
  }

  async start() {
    if (this.started) return;
    this.started = true;

    // The site is read before it is opened, so the valley comes back as it
    // was left rather than being built fresh and then wound back. A site that
    // cannot be read is simply a fresh valley.
    const site = await loadSite();
    this.game.start(GameScene, site);
  }

  resize(width, height) {
    this.radius = width < height ? 26 : 19;
  }

  update(dt) {
    this.time += dt;
    const angle = this.time * 0.16;
    const camera = this.game.camera;
    camera.position.set(
      Math.sin(angle) * this.radius,
      9.5 + Math.sin(this.time * 0.4) * 1.1,
      Math.cos(angle) * this.radius
    );
    camera.lookAt(0, 1.2, 0);
    this.dozer.position.y = 0.1 + Math.sin(this.time * 2.2) * 0.02;
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    this.offInstall?.();
    clearHUD();
  }
}
