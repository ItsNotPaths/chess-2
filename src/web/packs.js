// Layered zip pack resolution over vendored Staunton GLBs, cburnett SVG icons, and Gruvbox Material Dark.
import { readZip } from './zip.js';

export const DEFAULT_THEME = {
  back: '#1d2021',
  wall: '#504945',
  light: '#d4be98',
  dark: '#867968',
  sunken: '#458588',
  high: '#d8a657',
  pit: '#141617',
  promote: '#a9b665',
  move: '#7daea3',
  check: '#ea6962',
  take: '#e78a4e',
  trail: '#d8a657',
  sides: ['#ebdbb2', '#2f2d2b'],
  roughness: { tile: 0.88, wall: 0.92, piece: 0.42 },
  tintPieces: true,
  pieceScale: 1,
};

export const TEXTURE_SLOTS = ['light', 'dark', 'sunken', 'high', 'wall', 'pit'];
export const PIECE_TYPES = ['P', 'N', 'B', 'R', 'Q', 'K'];
export const ICON_KEYS = [
  ...PIECE_TYPES.map(t => `w${t}`),
  ...PIECE_TYPES.map(t => `b${t}`),
];
const IMG_EXTS = ['png', 'webp', 'jpg', 'jpeg'];
const ICON_EXTS = ['svg', 'png', 'webp'];
const STORAGE_KEY = 'chess2.packs.v1';

function findFileCaseInsensitive(files, target) {
  const want = target.toLowerCase();
  for (const [key, val] of files) {
    if (key.toLowerCase() === want) return val;
  }
  return null;
}

function parsePackJson(files) {
  const bytes = findFileCaseInsensitive(files, 'pack.json');
  if (!bytes) return null;
  try {
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

// Pure merge for unit tests and runtime. Layers are ordered top (index 0) to bottom.
export function mergePackLayers(layers) {
  const theme = {
    ...DEFAULT_THEME,
    sides: [...DEFAULT_THEME.sides],
    roughness: { ...DEFAULT_THEME.roughness },
  };

  for (let i = layers.length - 1; i >= 0; i--) {
    const json = parsePackJson(layers[i].files);
    if (!json) continue;
    for (const key of ['back', 'wall', 'light', 'dark', 'sunken', 'high', 'pit', 'promote', 'move', 'check', 'take', 'trail']) {
      if (typeof json[key] === 'string') theme[key] = json[key];
    }
    if (Array.isArray(json.sides) && json.sides.length === 2) {
      if (typeof json.sides[0] === 'string') theme.sides[0] = json.sides[0];
      if (typeof json.sides[1] === 'string') theme.sides[1] = json.sides[1];
    }
    if (json.roughness && typeof json.roughness === 'object') {
      for (const k of ['tile', 'wall', 'piece']) {
        if (typeof json.roughness[k] === 'number') theme.roughness[k] = json.roughness[k];
      }
    }
    if (typeof json.tintPieces === 'boolean') theme.tintPieces = json.tintPieces;
    if (typeof json.pieceScale === 'number' && json.pieceScale > 0) theme.pieceScale = json.pieceScale;
  }

  const textures = {};
  for (const slot of TEXTURE_SLOTS) {
    for (const layer of layers) {
      let found = null;
      for (const ext of IMG_EXTS) {
        const bytes = findFileCaseInsensitive(layer.files, `textures/${slot}.${ext}`);
        if (bytes) { found = { bytes, mime: `image/${ext === 'jpg' ? 'jpeg' : ext}` }; break; }
      }
      if (found) { textures[slot] = found; break; }
    }
  }

  const pieceKeys = [
    ...PIECE_TYPES,
    ...PIECE_TYPES.map(t => `white_${t}`),
    ...PIECE_TYPES.map(t => `black_${t}`),
  ];
  const pieces = {};
  for (const key of pieceKeys) {
    for (const layer of layers) {
      const bytes = findFileCaseInsensitive(layer.files, `pieces/${key}.glb`);
      if (bytes) { pieces[key] = bytes; break; }
    }
  }

  const icons = {};
  for (const key of ICON_KEYS) {
    const alt = `${key[0] === 'w' ? 'white' : 'black'}_${key[1]}`;
    for (const layer of layers) {
      let found = null;
      for (const stem of [key, alt]) {
        for (const ext of ICON_EXTS) {
          const bytes = findFileCaseInsensitive(layer.files, `icons/${stem}.${ext}`);
          if (bytes) { found = { bytes, mime: ext === 'svg' ? 'image/svg+xml' : `image/${ext}` }; break; }
        }
        if (found) break;
      }
      if (found) { icons[key] = found; break; }
    }
  }

  return { theme, textures, pieces, icons };
}

async function decodeTexture(THREE, bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  const bitmap = await createImageBitmap(blob);
  const tex = new THREE.Texture(bitmap);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

async function decodeIconTexture(THREE, bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('invalid icon image'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 8, 8, 240, 240);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function normalizeGlbModel(THREE, root, scaleMul) {
  const holder = new THREE.Group();
  holder.add(root);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const footprint = Math.max(size.x, size.z);
    const fit = footprint > 0 ? Math.min(0.74 / footprint, size.y > 0 ? 1.55 / size.y : 1) : 1;
    const finalScale = fit * scaleMul;
    root.scale.multiplyScalar(finalScale);
    root.position.set(-center.x * finalScale, -box.min.y * finalScale, -center.z * finalScale);
  }
  root.traverse(obj => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  return holder;
}

function wrapBaseGlb(THREE, root) {
  const holder = new THREE.Group();
  holder.add(root);
  root.traverse(obj => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  return holder;
}

async function decodeGlb(THREE, loader, bytes, scaleMul, normalize) {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const gltf = await new Promise((resolve, reject) => loader.parse(buf, '', resolve, reject));
  return normalize ? normalizeGlbModel(THREE, gltf.scene, scaleMul) : wrapBaseGlb(THREE, gltf.scene);
}

async function loadBaseAssets(THREE, GLTFLoader) {
  const loader = new GLTFLoader();
  const basePieces = {};
  const baseIcons = {};
  await Promise.all([
    ...PIECE_TYPES.map(async type => {
      const resp = await fetch(`./vendor/pieces/${type}.glb`);
      if (!resp.ok) throw new Error(`missing default piece ${type}.glb`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      basePieces[type] = await decodeGlb(THREE, loader, bytes, 1, false);
    }),
    ...ICON_KEYS.map(async key => {
      const resp = await fetch(`./vendor/icons/${key}.svg`);
      if (!resp.ok) throw new Error(`missing default icon ${key}.svg`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      baseIcons[key] = await decodeIconTexture(THREE, bytes, 'image/svg+xml');
    }),
  ]);
  return { basePieces, baseIcons };
}

export async function buildResolvedPack(THREE, GLTFLoader, baseAssets, layers) {
  const merged = mergePackLayers(layers);
  const textures = {};
  for (const [slot, info] of Object.entries(merged.textures)) {
    textures[slot] = await decodeTexture(THREE, info.bytes, info.mime);
  }
  const customPieces = {};
  if (Object.keys(merged.pieces).length > 0) {
    const loader = new GLTFLoader();
    for (const [key, bytes] of Object.entries(merged.pieces)) {
      customPieces[key] = await decodeGlb(THREE, loader, bytes, merged.theme.pieceScale, true);
    }
  }
  const customIcons = {};
  for (const [key, info] of Object.entries(merged.icons)) {
    customIcons[key] = await decodeIconTexture(THREE, info.bytes, info.mime);
  }
  return {
    theme: merged.theme,
    textures,
    pieces: { ...baseAssets.basePieces, ...customPieces },
    icons: { ...baseAssets.baseIcons, ...customIcons },
    dispose() {
      for (const tex of Object.values(textures)) {
        tex.image?.close?.();
        tex.dispose();
      }
      for (const tex of Object.values(customIcons)) tex.dispose();
      for (const root of Object.values(customPieces)) {
        root.traverse(o => {
          o.geometry?.dispose?.();
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose?.());
          else o.material?.dispose?.();
        });
      }
    },
  };
}

export function createPackManager(THREE, GLTFLoader, onChange) {
  const items = [];
  let baseAssets = { basePieces: {}, baseIcons: {} };
  let current = { theme: DEFAULT_THEME, textures: {}, pieces: {}, icons: {}, dispose() {} };

  function saveUrls() {
    const saved = items
      .filter(p => p.kind === 'url')
      .map(p => ({ url: p.url, enabled: p.enabled }));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch {}
  }

  async function rebuild() {
    const enabled = items.filter(p => p.enabled && p.files);
    const next = await buildResolvedPack(THREE, GLTFLoader, baseAssets, enabled);
    current.dispose();
    current = next;
    onChange(current, items);
  }

  async function loadUrlEntry(entry) {
    entry.status = 'loading';
    entry.error = '';
    onChange(current, items);
    try {
      const resp = await fetch(entry.url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      entry.files = await readZip(await resp.arrayBuffer());
      entry.status = 'ok';
    } catch (err) {
      entry.files = null;
      entry.status = 'error';
      entry.error = err?.message || 'fetch failed';
    }
  }

  function labelFromUrl(url) {
    try {
      const parts = new URL(url).pathname.split('/').filter(Boolean);
      return parts.at(-1) || url;
    } catch {
      return url;
    }
  }

  return {
    getCurrent: () => current,
    getItems: () => items,

    async init() {
      baseAssets = await loadBaseAssets(THREE, GLTFLoader);
      let saved = [];
      try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); } catch {}
      for (const row of saved) {
        if (!row?.url) continue;
        items.push({
          id: crypto.randomUUID(),
          kind: 'url',
          url: row.url,
          name: labelFromUrl(row.url),
          enabled: row.enabled !== false,
          status: 'loading',
          error: '',
          files: null,
        });
      }
      await Promise.all(items.map(loadUrlEntry));
      await rebuild();
    },

    async addUrl(rawUrl) {
      const url = rawUrl.trim();
      if (!url) return;
      const entry = {
        id: crypto.randomUUID(),
        kind: 'url',
        url,
        name: labelFromUrl(url),
        enabled: true,
        status: 'loading',
        error: '',
        files: null,
      };
      items.unshift(entry);
      saveUrls();
      await loadUrlEntry(entry);
      await rebuild();
      if (entry.status === 'error') throw new Error(entry.error);
    },

    async addFile(file) {
      const entry = {
        id: crypto.randomUUID(),
        kind: 'file',
        name: file.name,
        enabled: true,
        status: 'loading',
        error: '',
        files: null,
      };
      items.unshift(entry);
      onChange(current, items);
      try {
        entry.files = await readZip(await file.arrayBuffer());
        entry.status = 'ok';
      } catch (err) {
        entry.status = 'error';
        entry.error = err?.message || 'invalid zip';
      }
      await rebuild();
      if (entry.status === 'error') throw new Error(entry.error);
    },

    async move(id, delta) {
      const idx = items.findIndex(p => p.id === id);
      const next = idx + delta;
      if (idx < 0 || next < 0 || next >= items.length) return;
      [items[idx], items[next]] = [items[next], items[idx]];
      saveUrls();
      await rebuild();
    },

    async toggle(id) {
      const item = items.find(p => p.id === id);
      if (!item) return;
      item.enabled = !item.enabled;
      saveUrls();
      await rebuild();
    },

    async remove(id) {
      const idx = items.findIndex(p => p.id === id);
      if (idx < 0) return;
      items.splice(idx, 1);
      saveUrls();
      await rebuild();
    },
  };
}
