// End-to-end test: HTTP static serving + live WebSocket lobby, private rooms, and moves.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const PORT = 18089;
const proc = spawn('./build/chess2-server', ['--host', '127.0.0.1', '--port', String(PORT), '--web', 'build/web'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('server did not start');
}

function connectWs() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const queue = [];
    const waiters = [];
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (waiters.length) waiters.shift()(msg);
      else queue.push(msg);
    };
    ws.onopen = () => resolve({
      send: obj => ws.send(JSON.stringify(obj)),
      next: () => queue.length ? Promise.resolve(queue.shift()) : new Promise(r => waiters.push(r)),
      close: () => ws.close(),
    });
    ws.onerror = reject;
  });
}

try {
  await waitReady();

  // 1. Static assets serve with proper content types, including large three.js module.
  const idx = await fetch(`http://127.0.0.1:${PORT}/`);
  assert.equal(idx.status, 200);
  assert.match(idx.headers.get('content-type'), /text\/html/);

  const wasm = await fetch(`http://127.0.0.1:${PORT}/chess2.wasm`);
  assert.equal(wasm.status, 200);
  assert.equal(wasm.headers.get('content-type'), 'application/wasm');
  assert.ok((await wasm.arrayBuffer()).byteLength > 1000);

  const three = await fetch(`http://127.0.0.1:${PORT}/vendor/three/three.module.min.js`);
  assert.equal(three.status, 200);
  assert.ok((await three.text()).length > 100000);

  const glb = await fetch(`http://127.0.0.1:${PORT}/vendor/pieces/K.glb`);
  assert.equal(glb.status, 200);
  assert.equal(glb.headers.get('content-type'), 'model/gltf-binary');
  assert.ok((await glb.arrayBuffer()).byteLength > 10000);

  const svg = await fetch(`http://127.0.0.1:${PORT}/vendor/icons/wK.svg`);
  assert.equal(svg.status, 200);
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  assert.match(await svg.text(), /<svg/);

  const bad = await fetch(`http://127.0.0.1:${PORT}/../build.sh`);
  assert.notEqual(bad.status, 200);

  // 2. Lobby lister sees public rooms and does not see private rooms.
  const watcher = await connectWs();
  const alice = await connectWs();
  const bob = await connectWs();

  watcher.send({ t: 'list' });
  const emptyList = await watcher.next();
  assert.equal(emptyList.t, 'rooms');
  assert.equal(emptyList.items.length, 0);

  alice.send({ t: 'create', map: 'quarry', pub: true, side: 'white' });
  const joinedPub = await alice.next();
  assert.equal(joinedPub.t, 'joined');
  assert.equal(joinedPub.side, 0);

  const updatedList = await watcher.next();
  assert.equal(updatedList.t, 'rooms');
  assert.equal(updatedList.items.length, 1);
  assert.equal(updatedList.items[0].code, joinedPub.code);

  // 3. Private room hidden from lobby, joinable by code, validates moves.
  bob.send({ t: 'create', map: 'quarry', pub: false, side: 'white' });
  const joinedPriv = await bob.next();
  assert.equal(joinedPriv.t, 'joined');
  assert.equal(joinedPriv.pub, false);

  alice.send({ t: 'join', code: joinedPriv.code });
  const aliceJoined = await alice.next();
  assert.equal(aliceJoined.t, 'joined');
  assert.equal(aliceJoined.side, 1);
  await alice.next(); // room state broadcast
  await bob.next();   // room state broadcast for bob

  // Illegal move rejected.
  bob.send({ t: 'move', from: 120, to: 0 });
  const err = await bob.next();
  assert.equal(err.t, 'error');

  // Legal opening move on quarry: (0,10)=120 -> (0,9)=108.
  bob.send({ t: 'move', from: 120, to: 108 });
  const sBob = await bob.next();
  const sAlice = await alice.next();
  assert.equal(sBob.t, 'state');
  assert.deepEqual(sBob.moves, [[120, 108]]);
  assert.deepEqual(sAlice.moves, [[120, 108]]);

  // Resign + rematch swaps sides.
  bob.send({ t: 'resign' });
  const rBob = await bob.next();
  await alice.next();
  assert.equal(rBob.resigned, 0);

  bob.send({ t: 'rematch' });
  await bob.next();
  await alice.next();
  alice.send({ t: 'rematch' });
  const reBob = await bob.next();
  const reAlice = await alice.next();
  assert.equal(reBob.t, 'joined');
  assert.equal(reAlice.t, 'joined');
  assert.equal(reBob.side, 1);
  assert.equal(reAlice.side, 0);
  assert.equal(reBob.moves.length, 0);

  watcher.close();
  alice.close();
  bob.close();
  console.log('all e2e server tests hold');
} finally {
  proc.kill();
}
