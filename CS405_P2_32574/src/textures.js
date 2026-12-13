// CS405 Project 2 · Space Racer — loading textures, and the TSL helpers for spherical mapping.
// sphUV and wrapped() are adapted from the Week 9 race game (step 4 and step 5) and Lab 7 (TODO 1).
import * as THREE from 'three/webgpu';
import { vec2, atan, asin, fract, select, abs, dFdx, dFdy, texture } from 'three/tsl';

const loader = new THREE.TextureLoader();
const DIR = 'assets/textures/';
// Every load is remembered, so that main.js can wait for ALL pictures before the first frame. Without this,
// the first frames bind Three.js's 1 × 1 placeholder where the sky's pre-filtered cube map is expected
// (a WebGPU validation error: "array layer count (1)" for a cube view).
const pending = [];
const load = url => {
  let t;
  pending.push(new Promise((ok, fail) => { t = loader.load(url, ok, undefined, () => fail(new Error('cannot load ' + url))); }));
  return t;
};
export const texturesLoaded = () => Promise.all(pending);
let maxAniso = 1;
export function setMaxAnisotropy(n) { maxAniso = n; }

// T1: a COLOUR picture is stored in sRGB → the GPU decodes it to linear when it samples (Week 1, Week 7 L12).
export function colourTexture(file, repeat = false) {
  const t = load(DIR + file);
  t.colorSpace = THREE.SRGBColorSpace;
  return setup(t, repeat);
}
// T1: a DATA picture (normal map, …) holds numbers, not colours → no decoding: NoColorSpace (linear).
export function dataTexture(file, repeat = false) {
  const t = load(DIR + file);
  t.colorSpace = THREE.NoColorSpace;
  return setup(t, repeat);
}
// T5: mipmaps for everything seen from far away. Three.js builds the mip pyramid when the picture is
// uploaded (generateMipmaps) and samples it trilinearly (LinearMipmapLinearFilter, Week 7 L8);
// anisotropic filtering (L9) helps surfaces seen at grazing angles.
function setup(t, repeat) {
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = maxAniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// T2: spherical (equirectangular) mapping, computed per pixel (Week 9 Monday, Lab 7 TODO 1):
//   u = atan2(d.z, d.x) / 2π + ½     (longitude)
//   v = asin(d.y) / π + ½            (latitude; clamp because rounding can push |d.y| a little over 1)
export const sphUV = d => vec2(
  atan(d.z, d.x).div(2 * Math.PI).add(0.5),
  asin(d.y.clamp(-1, 1)).div(Math.PI).add(0.5));

// T2 seam: where u jumps from 1 back to 0, the screen-space derivative of u is ≈ 1 in one pixel, so the GPU
// thinks the whole texture fits in that pixel and picks the smallest mip level → a thin wrong-coloured line.
// Fix (Week 9, step 4): a second copy of u shifted by ½ has its jump on the opposite side of the sphere.
// Per pixel, take the derivatives of whichever copy changes less, and sample with textureGrad.
export function wrapped(tex, st) {
  const st2 = vec2(fract(st.x.add(0.5)), st.y);
  const pick = d => select(abs(d(st).x).lessThan(abs(d(st2).x)), d(st), d(st2));
  return texture(tex, st).grad(pick(dFdx), pick(dFdy));
}
