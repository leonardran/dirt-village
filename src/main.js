// Entry point: the renderer, the camera and the frame loop, and nothing else.
// Gameplay lives in scenes under src/scenes/.

import * as THREE from 'three';
import { SceneManager } from './scene.js';
import { GameScene } from './scenes/GameScene.js';
import { registerIcons } from './icons.js';
import { themeColor } from './theme.js';
import { registerServiceWorker } from './pwa.js';

// Published once, before any scene builds its buttons: the HUD refers to them
// as CSS variables rather than importing this file everywhere.
registerIcons([
  'play',
  'pause',
  'refresh-cw',
  'wrench',
  'truck',
  'tractor',
  'shovel',
  'rotate-ccw',
  'chevron-up',
  'chevron-down',
  'chevron-left',
  'chevron-right',
  'volume-2',
  'volume-x',
  'download',
  'map',
  'x'
]);

// Makes the game installable as a standalone, offline-capable app.
registerServiceWorker();

const stage = document.getElementById('stage');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance'
});

// Phones report a device pixel ratio of 3, which means rendering nine times the
// pixels for a difference nobody can see and a frame rate everybody can.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(themeColor('--bg'));
stage.appendChild(renderer.domElement);

// Far enough to hold the mountain rim beyond the playable heightfield.
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 800);
camera.position.set(0, 3, 7);
camera.lookAt(0, 0, 0);

// On window so the running game can be inspected from outside the module graph.
window.game = new SceneManager(renderer, camera, stage);
window.game.start(GameScene);
window.game.run();
