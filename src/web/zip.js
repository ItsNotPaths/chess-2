// Zero-dependency ZIP reader using DecompressionStream('deflate-raw').

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function findEocd(view) {
  const min = Math.max(0, view.byteLength - 65557);
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

function normalizeEntries(raw) {
  const filtered = [];
  for (const [name, data] of raw) {
    const clean = name.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
    if (!clean || clean.endsWith('/') || clean.startsWith('__MACOSX/')) continue;
    filtered.push([clean, data]);
  }
  if (filtered.length > 0 && filtered.every(([n]) => n.includes('/'))) {
    const first = filtered[0][0].split('/')[0] + '/';
    if (filtered.every(([n]) => n.startsWith(first))) {
      return new Map(filtered.map(([n, d]) => [n.slice(first.length), d]));
    }
  }
  return new Map(filtered);
}

export async function readZip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd < 0) throw new Error('not a zip file');

  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map();

  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('corrupt zip central directory');
    }
    const method = view.getUint16(offset + 10, true);
    const compSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOff = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    offset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localOff + 30 > bytes.byteLength || view.getUint32(localOff, true) !== 0x04034b50) {
      throw new Error('corrupt zip entry header');
    }
    const localNameLen = view.getUint16(localOff + 26, true);
    const localExtraLen = view.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      entries.set(name, raw.slice());
    } else if (method === 8) {
      entries.set(name, await inflateRaw(raw));
    } else {
      throw new Error(`unsupported zip compression method ${method}`);
    }
  }

  return normalizeEntries(entries);
}
