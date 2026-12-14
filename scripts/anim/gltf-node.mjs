// Load a GLB into three.js objects in Node (no textures needed): scene graph, skins and clips, as GLTFLoader gives the game.
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// GLTFLoader asks for images only when a file has textures; stub the browser bits it touches so those are skipped.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
THREE.ImageBitmapLoader.prototype.load = function (_url, onLoad) { setTimeout(() => onLoad?.({ width: 1, height: 1, close() {} })); };
THREE.TextureLoader.prototype.load = function () { return new THREE.Texture(); };

export async function loadGLB(file) {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}
