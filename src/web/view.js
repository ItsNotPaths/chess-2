// Three.js board renderer with vendored Staunton GLBs, texture UVs, and Black/White pieces.
import * as THREE from 'three';
import * as R from './rules.js';
import { buildPiece } from './pieces.js';
import { DEFAULT_THEME } from './packs.js';

const WALL_TOP = 0.95, LEVEL_HEIGHT = 0.5, DEPTH = 1.1;
const SECONDS_PER_SQUARE = 0.11;
const SQUARE = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]];
const TILE = SQUARE.map(c => c.map(v => v * .97));

function shiftPlanarUvs(geometry) {
  const uv = geometry.attributes.uv;
  if (!uv) return geometry;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) + 0.5, uv.getY(i) + 0.5);
  }
  uv.needsUpdate = true;
  return geometry;
}

function clip(corners, [dx, dz], limit) {
  const over = ([x, z]) => x * dx + z * dz - limit;
  return corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length], from = over(a), to = over(b), part = from / (from - to);
    const crossing = from * to < 0 ? [[a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part]] : [];
    return from <= 0 ? [a, ...crossing] : crossing;
  });
}

function disposeGroup(group, disposeGeo) {
  group.traverse(o => {
    if (o.isMesh) {
      if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
      else o.material?.dispose();
      if (disposeGeo) o.geometry?.dispose();
    }
  });
  group.clear();
}

export function createView(container, callbacks) {
  let pack = { theme: DEFAULT_THEME, textures: {}, pieces: {}, icons: {} };
  let pieceMode = '3d';
  let map = R.getMap(R.MAPS[0]);
  let game = R.newGame(map);
  let viewer = R.WHITE;
  let interactiveSides = new Set([R.WHITE, R.BLACK]);
  let selected = null;
  let choices = [];
  let lastPath = null;
  let animation = null;
  const tiles = new Map();

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(pack.theme.back);
  scene.add(new THREE.HemisphereLight(0xfbf1c7, 0x504945, 1.8));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
  sun.position.set(-6, 14, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13 });
  scene.add(sun);

  const rim = new THREE.DirectionalLight(0xc8dcd6, 0.85);
  rim.position.set(8, 9, -8);
  scene.add(rim);

  const mapGroup = new THREE.Group();
  const pieceGroup = new THREE.Group();
  const markGroup = new THREE.Group();
  scene.add(mapGroup, pieceGroup, markGroup);

  const DOT = new THREE.CylinderGeometry(.15, .15, .05, 24);
  const RING = new THREE.TorusGeometry(.42, .045, 8, 40).rotateX(Math.PI / 2);

  const lens = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  const HOME = { yaw: 0, tilt: 1.0, distance: 19 };
  const camera = { ...HOME };
  let zoomable = true;

  const topOf = cell => map.isFloor(cell) ? map.heightOf(cell) * LEVEL_HEIGHT : 0;
  function worldOf(cell) {
    const [x, y] = map.xy(cell);
    return new THREE.Vector3(x - (map.width - 1) / 2, topOf(cell), y - (map.height - 1) / 2);
  }
  const isDark = cell => map.xy(cell).reduce((a, b) => a + b) % 2 === 1;

  function addPrism(corners, material, cell, top) {
    const shape = new THREE.Shape(corners.map(([x, z]) => new THREE.Vector2(x, z)));
    const depth = top + DEPTH + 0.1;
    const geo = shiftPlanarUvs(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).rotateX(Math.PI / 2));
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.copy(worldOf(cell)).setY(top);
    mesh.castShadow = mesh.receiveShadow = true;
    mapGroup.add(mesh);
    return mesh;
  }

  function tileBaseStyle(cell) {
    const t = pack.theme;
    const dark = isDark(cell);
    const level = map.heightOf(cell);
    let tex = null;
    if (level < -0.25 && pack.textures.sunken) tex = pack.textures.sunken;
    else if (level > 0.25 && pack.textures.high) tex = pack.textures.high;
    else tex = dark ? pack.textures.dark : pack.textures.light;

    if (tex) {
      const tint = new THREE.Color(0xffffff);
      if (level < -0.25 && !pack.textures.sunken) tint.lerp(new THREE.Color(t.sunken), 0.35);
      if (level > 0.25 && !pack.textures.high) tint.lerp(new THREE.Color(t.high), 0.35);
      return { color: tint, map: tex };
    }
    const color = new THREE.Color(dark ? t.dark : t.light);
    if (level !== 0) color.lerp(new THREE.Color(level < 0 ? t.sunken : t.high), Math.abs(level) * 0.35);
    return { color, map: null };
  }

  function addStairs(cell, style) {
    const STEPS = 5, [dx, dz] = map.uphill(cell);
    const reach = .485 * (Math.abs(dx) + Math.abs(dz)), depth = 2 * reach / STEPS;
    return Array.from({ length: STEPS }, (_, n) => {
      const start = n * depth - reach;
      const step = clip(clip(TILE, [dx, dz], start + depth), [-dx, -dz], -start);
      const mat = new THREE.MeshStandardMaterial({
        color: style.color.clone(),
        map: style.map,
        roughness: pack.theme.roughness.tile,
      });
      return addPrism(step, mat, cell, topOf(cell) + LEVEL_HEIGHT * ((n + 1) / (STEPS + 1) - 0.5));
    });
  }

  function buildMap() {
    disposeGroup(mapGroup, true);
    tiles.clear();
    scene.background = new THREE.Color(pack.theme.back);

    map.cells.forEach((kind, cell) => {
      if (map.isFloor(cell)) {
        const style = tileBaseStyle(cell);
        const meshes = map.isStairs(cell)
          ? addStairs(cell, style)
          : [addPrism(TILE, new THREE.MeshStandardMaterial({
              color: style.color.clone(),
              map: style.map,
              roughness: pack.theme.roughness.tile,
            }), cell, topOf(cell))];
        meshes.forEach(m => { m.userData.cell = cell; });
        tiles.set(cell, { meshes, color: style.color });
      } else if (kind === '~') {
        const mat = new THREE.MeshStandardMaterial({
          color: pack.textures.pit ? 0xffffff : pack.theme.pit,
          map: pack.textures.pit ?? null,
          roughness: pack.theme.roughness.wall,
        });
        addPrism(SQUARE, mat, cell, -DEPTH);
      } else {
        const mat = new THREE.MeshStandardMaterial({
          color: pack.textures.wall ? 0xffffff : pack.theme.wall,
          map: pack.textures.wall ?? null,
          roughness: pack.theme.roughness.wall,
        });
        addPrism(SQUARE, mat, cell, WALL_TOP);
      }
    });
  }

  function addMark(geometry, color, cell) {
    const mark = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color }));
    mark.position.copy(worldOf(cell));
    mark.position.y += map.isStairs(cell) ? 0.2 : 0.04;
    markGroup.add(mark);
  }

  function paintTiles() {
    const t = pack.theme;
    for (const [cell, { meshes, color }] of tiles) {
      const trail = !animation && lastPath?.includes(cell);
      for (const { material } of meshes) {
        material.color.copy(color);
        if (map.promotes[viewer].includes(cell)) material.color.lerp(new THREE.Color(t.promote), 0.38);
        if (trail) material.color.lerp(new THREE.Color(t.trail), 0.5);
      }
    }
  }

  function draw() {
    disposeGroup(pieceGroup, false);
    disposeGroup(markGroup, false);
    paintTiles();

    for (const piece of game.pieces) {
      const mesh = buildPiece(piece.type, piece.side, pack, pieceMode);
      mesh.position.copy(worldOf(piece.cell));
      if (pieceMode === 'icons') {
        mesh.position.y += map.isStairs(piece.cell) ? 0.21 : 0.035;
        mesh.rotation.y = camera.yaw;
      } else {
        mesh.rotation.y = piece.side === R.WHITE ? Math.PI : 0;
      }
      mesh.userData.cell = piece.cell;
      mesh.traverse(o => { o.userData.cell = piece.cell; });
      pieceGroup.add(mesh);
      if (animation?.path.at(-1) === piece.cell) animation.mesh = mesh;
    }

    const t = pack.theme;
    if (game.check) {
      const king = game.pieces.find(p => p.type === 'K' && p.side === game.turn);
      if (king) addMark(RING, t.check, king.cell);
    }
    if (selected) {
      addMark(RING, t.move, selected.cell);
      for (const to of choices) {
        const takes = game.pieces.some(p => p.cell === to);
        addMark(takes ? RING : DOT, takes ? t.take : t.move, to);
      }
    }
  }

  function pathBetween(pieceType, from, to) {
    const [ax, ay] = map.xy(from), [bx, by] = map.xy(to), dx = bx - ax, dy = by - ay;
    if (pieceType === 'N') return [from, to];
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (steps === 0) return [from];
    return Array.from({ length: steps + 1 }, (_, n) => map.cellAt(Math.round(ax + dx / steps * n), Math.round(ay + dy / steps * n)));
  }

  function animate(seconds) {
    if (!animation) return;
    const { jump, path, mesh } = animation;
    if (!mesh) { animation = null; draw(); return; }
    animation.time += seconds;
    const length = jump ? 1 : path.length - 1;
    const at = Math.min(animation.time / SECONDS_PER_SQUARE / (jump ? 4 : 1), length);
    if (at >= length) {
      animation = null;
      draw();
      callbacks.onAnimationEnd?.();
      return;
    }
    const index = Math.floor(at), part = at - index;
    mesh.position.lerpVectors(worldOf(path[index]), worldOf(path[index + 1]), part);
    if (pieceMode === 'icons') mesh.position.y += 0.05;
    if (jump) mesh.position.y += Math.sin(part * Math.PI) * 1.8;
  }

  function placeCamera() {
    const flat = Math.cos(camera.tilt) * camera.distance;
    lens.position.set(Math.sin(camera.yaw) * flat, Math.sin(camera.tilt) * camera.distance, Math.cos(camera.yaw) * flat);
    lens.lookAt(0, 0, 0);
  }

  function resize() {
    const w = container.clientWidth || innerWidth;
    const h = container.clientHeight || innerHeight;
    renderer.setSize(w, h);
    lens.aspect = w / h;
    lens.updateProjectionMatrix();
  }

  const raycaster = new THREE.Raycaster();
  function cellUnder(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2
    );
    raycaster.setFromCamera(pointer, lens);
    const hit = raycaster.intersectObjects([pieceGroup, mapGroup], true)[0];
    return hit?.object.userData.cell;
  }

  function handleClick(event) {
    if (animation || game.result !== 0 || !interactiveSides.has(game.turn)) return;
    const cell = cellUnder(event);
    if (cell === undefined) {
      selected = null;
      choices = [];
      draw();
      return;
    }
    if (selected && choices.includes(cell)) {
      const from = selected.cell;
      selected = null;
      choices = [];
      callbacks.onMove?.(from, cell);
      return;
    }
    const piece = game.pieces.find(p => p.side === game.turn && p.cell === cell && p !== selected) ?? null;
    selected = piece;
    choices = piece ? R.movesFrom(game, piece.cell) : [];
    draw();
  }

  let drag = null;
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    camera.yaw -= dx * 0.006;
    camera.tilt = THREE.MathUtils.clamp(camera.tilt + dy * 0.005, 0.35, 1.55);
    drag = { x: e.clientX, y: e.clientY, moved: true };
  });
  canvas.addEventListener('pointerup', e => {
    if (drag && !drag.moved) handleClick(e);
    drag = null;
  });
  canvas.addEventListener('wheel', e => {
    if (!zoomable) return;
    camera.distance = THREE.MathUtils.clamp(camera.distance * (1 + e.deltaY * 0.001), 8, 40);
  }, { passive: true });
  addEventListener('resize', resize);

  buildMap();
  resize();
  draw();

  let before = performance.now();
  renderer.setAnimationLoop(now => {
    animate(Math.min((now - before) / 1000, 0.1));
    before = now;
    placeCamera();
    if (pieceMode === 'icons') {
      for (const child of pieceGroup.children) child.rotation.y = camera.yaw;
    }
    renderer.render(scene, lens);
  });

  return {
    resize,
    // Moves the board into another element and resets the camera.
    mount(parent, opts = {}) {
      parent.append(container);
      zoomable = opts.zoom !== false;
      Object.assign(camera, HOME);
      resize();
    },
    setPieceMode(mode) {
      pieceMode = mode === 'icons' ? 'icons' : '3d';
      draw();
    },
    setPack(nextPack) {
      pack = nextPack;
      buildMap();
      draw();
    },
    setGame(nextGame, opts = {}) {
      const mapChanged = nextGame.map.name !== map.name;
      map = nextGame.map;
      game = nextGame;
      selected = null;
      choices = [];
      if (opts.interactiveSides) interactiveSides = opts.interactiveSides;
      if (opts.viewer !== undefined) {
        viewer = opts.viewer;
        if (opts.snapCamera) camera.yaw = viewer === R.BLACK ? Math.PI : 0;
      }
      if (opts.animateMove) {
        const [from, to, type] = opts.animateMove;
        lastPath = pathBetween(type, from, to);
        animation = { path: lastPath, jump: type === 'N', time: 0 };
      } else {
        animation = null;
        lastPath = opts.lastMove ? pathBetween(opts.lastMove[2], opts.lastMove[0], opts.lastMove[1]) : null;
      }
      if (mapChanged) buildMap();
      draw();
    },
    flipCamera() {
      viewer = 1 - viewer;
      camera.yaw += Math.PI;
      draw();
    },
    snapTopDown() {
      camera.yaw = viewer === R.BLACK ? Math.PI : 0;
      camera.tilt = 1.55;
      camera.distance = 19;
    },
  };
}
