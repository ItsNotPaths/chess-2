// Instantiates vendored Staunton or custom pack GLB piece meshes.
import * as THREE from 'three';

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

export function buildPiece(type, side, pack) {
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
