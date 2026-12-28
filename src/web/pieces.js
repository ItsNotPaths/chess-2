// Instantiates 3D Staunton/pack GLB meshes or flat top-down icon pieces.
import * as THREE from 'three';

const ICON_PLANE = new THREE.PlaneGeometry(0.86, 0.86).rotateX(-Math.PI / 2);

function cloneGlb(template, sideColor, roughness, shouldTint) {
  const clone = template.clone(true);
  const tint = new THREE.Color(sideColor);
  clone.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const paint = mat => {
      const m = mat.clone();
      if (shouldTint && m.color) m.color.multiply(tint);
      if (typeof m.roughness === 'number') m.roughness = roughness;
      return m;
    };
    obj.material = Array.isArray(obj.material) ? obj.material.map(paint) : paint(obj.material);
  });
  return clone;
}

function buildIconPiece(type, side, pack) {
  const key = `${side === 0 ? 'w' : 'b'}${type}`;
  const tex = pack.icons?.[key];
  if (!tex) return new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.05,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(ICON_PLANE, mat);
  mesh.renderOrder = 2;
  return mesh;
}

export function buildPiece(type, side, pack, mode = '3d') {
  if (mode === 'icons') return buildIconPiece(type, side, pack);

  const sideKey = `${side === 0 ? 'white' : 'black'}_${type}`;
  const sideColor = pack.theme.sides[side];
  const roughness = pack.theme.roughness.piece;

  if (pack.pieces[sideKey]) {
    return cloneGlb(pack.pieces[sideKey], sideColor, roughness, false);
  }
  if (pack.pieces[type]) {
    return cloneGlb(pack.pieces[type], sideColor, roughness, pack.theme.tintPieces);
  }
  return new THREE.Group();
}
