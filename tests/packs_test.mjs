// Requirement tests for ZIP reading and top-over-bottom pack layering.
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readZip } from '../src/web/zip.js';
import { DEFAULT_THEME, mergePackLayers } from '../src/web/packs.js';

function makeZip(entries, compress = false) {
  const parts = [];
  const central = [];
  let offset = 0;

  for (const [name, raw] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const data = raw instanceof Uint8Array ? raw : new TextEncoder().encode(raw);
    const body = compress ? new Uint8Array(deflateRawSync(data)) : data;
    const method = compress ? 8 : 0;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    parts.push(local, body);
    central.push(cd);
    offset += local.length + body.length;
  }

  const cdLen = central.reduce((s, a) => s + a.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdLen + 22);
  let pos = 0;
  for (const p of [...parts, ...central, eocd]) { out.set(p, pos); pos += p.length; }
  return out;
}

// 1. Stored and deflated ZIPs decode, and a single wrapper folder is stripped.
const storedZip = makeZip([
  ['my-pack/pack.json', JSON.stringify({ wall: '#112233', sides: ['#ffffff', '#990000'] })],
  ['my-pack/textures/light.png', new Uint8Array([1, 2, 3])],
], false);
const storedFiles = await readZip(storedZip);
assert.ok(storedFiles.has('pack.json'));
assert.deepEqual([...storedFiles.get('textures/light.png')], [1, 2, 3]);

const deflatedZip = makeZip([
  ['pack.json', JSON.stringify({ move: '#00ffaa', tintPieces: false })],
  ['pieces/K.glb', new Uint8Array([10, 20, 30, 40])],
  ['pieces/black_K.glb', new Uint8Array([50, 60])],
  ['icons/wK.svg', '<svg></svg>'],
], true);
const deflatedFiles = await readZip(deflatedZip);
assert.deepEqual([...deflatedFiles.get('pieces/K.glb')], [10, 20, 30, 40]);

// 2. Top pack overrides bottom pack; missing assets fall through to lower pack or default.
const merged = mergePackLayers([
  { name: 'top', files: deflatedFiles },
  { name: 'bottom', files: storedFiles },
]);

assert.equal(merged.theme.move, '#00ffaa', 'top pack overrides move color');
assert.equal(merged.theme.wall, '#112233', 'bottom pack color shows through when top omits it');
assert.equal(merged.theme.light, DEFAULT_THEME.light, 'default theme shows through when both omit it');
assert.equal(merged.theme.tintPieces, false, 'top pack boolean overrides default');
assert.deepEqual([...merged.textures.light.bytes], [1, 2, 3], 'bottom texture shows through');
assert.equal(merged.textures.dark, undefined, 'absent textures remain unset');
assert.deepEqual([...merged.pieces.K], [10, 20, 30, 40], 'top GLB overrides piece slot');
assert.deepEqual([...merged.pieces.black_K], [50, 60], 'side-specific GLB slot resolves');
assert.equal(merged.icons.wK.mime, 'image/svg+xml', 'custom top-down icon slot resolves');

console.log('all pack tests hold');
