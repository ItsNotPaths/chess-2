// Procedural default pieces and custom GLB cloning with optional side tint.
import * as THREE from 'three';

const PROFILES = {
  P: [[.27, 0], [.27, .07], [.13, .16], [.09, .36], [.17, .4], [.09, .43], [.16, .52], [.16, .6], [.09, .68], [0, .7]],
  R: [[.31, 0], [.31, .09], [.2, .18], [.17, .58], [.26, .64], [.26, .84], [.17, .84], [.17, .76], [0, .76]],
  B: [[.3, 0], [.3, .08], [.15, .18], [.1, .55], [.19, .6], [.1, .64], [.18, .76], [.14, .92], [.04, 1.02], [.06, 1.07], [0, 1.11]],
  Q: [[.32, 0], [.32, .09], [.18, .2], [.11, .75], [.22, .81], [.12, .86], [.25, 1.14], [.17, 1.12], [.08, 1.2], [.08, 1.26], [0, 1.3]],
  K: [[.33, 0], [.33, .1], [.2, .2], [.14, .8], [.25, .86], [.14, .91], [.22, 1.16], [.1, 1.24], [0, 1.25]],
  N: [[.31, 0], [.31, .09], [.2, .18], [.2, .24], [0, .24]],
};
const HORSE = [[-.2, 0], [.18, 0], [.14, .22], [.02, .32], [.22, .28], [.29, .38], [.1, .62], [.04, .74], [-.04, .62], [-.18, .46], [-.23, .22]];

const vectors = points => points.map(([x, y]) => new THREE.Vector2(x, y));

function buildDefaultPiece(type, color, roughness) {
  const material = new THREE.MeshStandardMaterial({ color, roughness, side: THREE.DoubleSide });
  const group = new THREE.Group();
  const add = (geometry, y = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  add(new THREE.LatheGeometry(vectors(PROFILES[type]), 28));
  if (type === 'K') {
    add(new THREE.BoxGeometry(.07, .28, .07), 1.38);
    add(new THREE.BoxGeometry(.21, .07, .07), 1.41);
  }
  if (type === 'N') {
    const bevel = { depth: .14, bevelSize: .03, bevelThickness: .03, bevelSegments: 2 };
    const head = add(new THREE.ExtrudeGeometry(new THREE.Shape(vectors(HORSE)), bevel), .22);
    head.position.z = -.07;
  }
  return group;
}

function cloneGlbPiece(template, sideColor, shouldTint) {
  const clone = template.clone(true);
  clone.userData.isCustomGlb = true;
  const tint = new THREE.Color(sideColor);
  clone.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (!shouldTint) return;
    const cloneMat = mat => {
      const m = mat.clone();
      if (m.color) m.color.multiply(tint);
      return m;
    };
    obj.material = Array.isArray(obj.material) ? obj.material.map(cloneMat) : cloneMat(obj.material);
  });
  return clone;
}

export function buildPiece(type, side, pack) {
  const sideKey = `${side === 0 ? 'white' : 'red'}_${type}`;
  const sideColor = pack.theme.sides[side];
  if (pack.pieces[sideKey]) {
    return cloneGlbPiece(pack.pieces[sideKey], sideColor, false);
  }
  if (pack.pieces[type]) {
    return cloneGlbPiece(pack.pieces[type], sideColor, pack.theme.tintPieces);
  }
  return buildDefaultPiece(type, sideColor, pack.theme.roughness.piece);
}
