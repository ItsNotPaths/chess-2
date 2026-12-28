// Application state: pre-game menu screen, minimal in-game bar, online rooms, and packs.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as R from './rules.js';
import { chooseMove } from './bot.js';
import { createView } from './view.js';
import { createPackManager } from './packs.js';
import { createNet } from './net.js';

const $ = id => document.getElementById(id);
const BOT_DELAY = 350;

const state = {
  screen: 'menu', // 'menu' | 'game'
  menuTab: 'play', // 'play' | 'packs'
  createMap: R.MAPS[0],
  createPub: true,
  createSide: 'random',
  pieceMode: localStorage.getItem('chess2.pieceMode') === 'icons' ? 'icons' : '3d',
  mode: 'none', // 'none' | 'online' | 'bot' | 'hotseat'
  game: R.newGame(R.MAPS[0]),
  room: null,
  botTimer: null,
};

function tokenKey(code) { return `chess2.token.${code.toUpperCase()}`; }

function setScreen(name) {
  const changed = state.screen !== name;
  state.screen = name;
  $('screen-menu').classList.toggle('is-hidden', name !== 'menu');
  $('screen-game').classList.toggle('is-hidden', name !== 'game');
  if (!changed) return;
  if (name === 'game') view.mount($('screen-game'));
  else showPreview();
}

// The menu borrows the game board to show the selected map.
function showPreview() {
  view.mount($('map-preview'), { zoom: false });
  previewMap();
}

function previewMap() {
  $('preview-name').textContent = state.createMap;
  view.setGame(R.newGame(state.createMap), { viewer: R.WHITE, interactiveSides: new Set() });
}

function setMenuTab(tab) {
  state.menuTab = tab;
  $('menu-tab-play').classList.toggle('has-focus', tab === 'play');
  $('menu-tab-packs').classList.toggle('has-focus', tab === 'packs');
  $('view-play').classList.toggle('is-hidden', tab !== 'play');
  $('view-packs').classList.toggle('is-hidden', tab !== 'packs');
  if (tab === 'play') view.resize();
}

function setError(msg) {
  $('menu-error').textContent = msg || '';
  if (state.screen === 'game' && msg) $('bar-detail').textContent = msg;
}

function interactiveSidesFor() {
  if (state.mode === 'online') {
    if (!state.room || state.room.resigned >= 0) return new Set();
    return state.room.side === 0 || state.room.side === 1 ? new Set([state.room.side]) : new Set();
  }
  if (state.mode === 'bot') return new Set([R.WHITE]);
  if (state.mode === 'hotseat') return new Set([R.WHITE, R.BLACK]);
  return new Set();
}

const view = createView($('stage'), {
  onMove(from, to) {
    if (state.mode === 'online') {
      net.move(from, to);
      return;
    }
    const piece = state.game.pieces.find(p => p.cell === from);
    if (!piece) return;
    state.game = R.play(state.game, from, to);
    view.setGame(state.game, {
      interactiveSides: interactiveSidesFor(),
      animateMove: [from, to, piece.type],
    });
    renderGameBar();
  },
  onAnimationEnd() {
    if (state.mode === 'hotseat' && state.game.result === 0) {
      view.flipCamera();
    } else if (state.mode === 'bot' && state.game.result === 0 && state.game.turn === R.BLACK) {
      scheduleBot();
    }
  },
});

function scheduleBot() {
  clearTimeout(state.botTimer);
  if (state.mode !== 'bot' || state.game.result !== 0 || state.game.turn !== R.BLACK) return;
  state.botTimer = setTimeout(() => {
    const pick = chooseMove(state.game);
    if (!pick) return;
    const piece = state.game.pieces.find(p => p.cell === pick.from);
    state.game = R.play(state.game, pick.from, pick.to);
    view.setGame(state.game, {
      interactiveSides: interactiveSidesFor(),
      animateMove: [pick.from, pick.to, piece?.type || 'P'],
    });
    renderGameBar();
  }, BOT_DELAY);
}

function startLocal(mode) {
  clearTimeout(state.botTimer);
  if (state.mode === 'online') net.leave();
  state.mode = mode;
  state.room = null;
  history.replaceState(null, '', location.pathname);
  state.game = R.newGame(state.createMap);
  setScreen('game');
  view.setGame(state.game, {
    viewer: R.WHITE,
    snapCamera: true,
    interactiveSides: interactiveSidesFor(),
  });
  renderGameBar();
}

function renderGameBar() {
  const r = state.room;
  const g = state.game;
  const online = state.mode === 'online' && r;
  const ended = g.result !== 0 || (online && r.resigned >= 0);

  $('bar-map').textContent = online ? `${r.map} ${r.code}` : g.map.name;

  const statusEl = $('bar-status');
  statusEl.classList.toggle('is-check', !ended && g.check);

  if (online && r.resigned >= 0) {
    statusEl.textContent = `${R.SIDE_NAME[1 - r.resigned]} wins`;
    $('bar-detail').textContent = `${R.SIDE_NAME[r.resigned]} resigned`;
  } else if (g.result === 0) {
    statusEl.textContent = g.check ? `${R.SIDE_NAME[g.turn]} in check` : `${R.SIDE_NAME[g.turn]} to move`;
    if (online) {
      const role = r.side === 0 ? 'white' : r.side === 1 ? 'black' : 'spectator';
      const opp = r.side === 0 ? 1 : r.side === 1 ? 0 : -1;
      const oppState = opp < 0 ? '' : !r.claimed[opp] ? 'waiting' : r.seats[opp] ? '' : 'opponent away';
      $('bar-detail').textContent = oppState ? `${role} · ${oppState}` : role;
    } else {
      $('bar-detail').textContent = state.mode === 'bot' ? 'vs bot' : 'local';
    }
  } else {
    const winner = R.SIDE_NAME[1 - g.turn];
    statusEl.textContent = g.result === 1 ? `${winner} wins` : 'Draw';
    $('bar-detail').textContent = R.RESULT[g.result];
  }

  const seated = online && (r.side === 0 || r.side === 1);
  $('btn-copy-link').classList.toggle('is-hidden', !online);
  $('btn-resign').classList.toggle('is-hidden', !(seated && !ended));
  $('btn-rematch').classList.toggle('is-hidden', !(seated && ended));
  if (seated && ended) {
    const votes = (r.rematch[0] ? 1 : 0) + (r.rematch[1] ? 1 : 0);
    $('btn-rematch').textContent = votes ? `rematch ${votes}/2` : 'rematch';
  }
  $('btn-restart').classList.toggle('is-hidden', state.mode !== 'bot' && state.mode !== 'hotseat');
}

function renderRooms(items) {
  const list = $('room-list');
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'dim';
    empty.textContent = 'no open rooms';
    list.append(empty);
    return;
  }
  for (const room of items) {
    const row = document.createElement('div');
    const meta = document.createElement('span');
    meta.className = 'list-meta';
    meta.textContent = `${room.code}  ${room.map}  ${room.players}/2${room.ended ? '  ended' : ''}`;
    const btn = document.createElement('button');
    btn.className = 'box button';
    btn.type = 'button';
    btn.textContent = room.players < 2 ? 'join' : 'watch';
    btn.onclick = () => joinByCode(room.code);
    row.append(meta, btn);
    list.append(row);
  }
}

function joinByCode(rawCode) {
  const code = rawCode.trim().toUpperCase();
  if (!code) return setError('enter a room code');
  setError('');
  const savedToken = sessionStorage.getItem(tokenKey(code)) || '';
  net.join(code, savedToken);
}

// --- WebSocket wiring ---

const net = createNet({
  onStatus(status) {
    const el = $('net-status');
    el.textContent = status;
    el.classList.toggle('is-online', status === 'online');
    el.classList.toggle('is-offline', status === 'offline');
  },
  onOpen() {
    if (state.mode === 'online' && state.room) {
      net.join(state.room.code, state.room.token || '');
      return;
    }
    const urlCode = new URLSearchParams(location.search).get('room');
    if (urlCode) {
      joinByCode(urlCode);
    } else {
      net.list();
    }
  },
  onRooms(items) {
    renderRooms(items);
  },
  onJoined(msg) {
    clearTimeout(state.botTimer);
    setError('');
    state.mode = 'online';
    state.room = {
      code: msg.code,
      map: msg.map,
      pub: msg.pub,
      side: msg.side,
      token: msg.token || '',
      seats: msg.seats,
      claimed: msg.claimed,
      moves: msg.moves || [],
      resigned: msg.resigned,
      rematch: msg.rematch || [false, false],
    };
    if (msg.token) sessionStorage.setItem(tokenKey(msg.code), msg.token);
    history.replaceState(null, '', `?room=${encodeURIComponent(msg.code)}`);

    state.game = R.replay(msg.map, state.room.moves);
    let lastMove = null;
    if (state.room.moves.length > 0) {
      const [from, to] = state.room.moves.at(-1);
      const moved = state.game.pieces.find(p => p.cell === to);
      lastMove = [from, to, moved?.type || 'P'];
    }
    setScreen('game');
    view.setGame(state.game, {
      viewer: msg.side === R.BLACK ? R.BLACK : R.WHITE,
      snapCamera: true,
      interactiveSides: interactiveSidesFor(),
      lastMove,
    });
    renderGameBar();
  },
  onState(msg) {
    if (state.mode !== 'online' || !state.room) return;
    const prevCount = state.room.moves.length;
    state.room.seats = msg.seats;
    state.room.claimed = msg.claimed;
    state.room.moves = msg.moves || [];
    state.room.resigned = msg.resigned;
    state.room.rematch = msg.rematch || [false, false];

    let animateMove = null;
    if (state.room.moves.length === prevCount + 1) {
      const [from, to] = state.room.moves.at(-1);
      const piece = state.game.pieces.find(p => p.cell === from);
      state.game = R.play(state.game, from, to);
      animateMove = [from, to, piece?.type || 'P'];
    } else if (state.room.moves.length !== prevCount) {
      state.game = R.replay(state.room.map, state.room.moves);
    }
    view.setGame(state.game, {
      interactiveSides: interactiveSidesFor(),
      animateMove,
    });
    renderGameBar();
  },
  onError(msg) {
    setError(msg);
  },
});

// --- Pack manager UI ---

function renderPacks(items) {
  const list = $('pack-list');
  list.replaceChildren();
  items.forEach((item, idx) => {
    const row = document.createElement('div');
    const meta = document.createElement('span');
    meta.className = 'list-meta';
    const note = item.status === 'loading' ? ' (loading)' : item.status === 'error' ? ` (${item.error})` : '';
    meta.textContent = `${item.name}${note}`;
    if (!item.enabled) meta.classList.add('dim');
    if (item.status === 'error') meta.style.color = 'var(--b08)';

    const actions = document.createElement('span');
    actions.className = 'pack-actions';
    const mk = (label, fn, pressed = null) => {
      const b = document.createElement('button');
      b.className = 'box button';
      b.type = 'button';
      b.textContent = label;
      if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
      b.onclick = fn;
      return b;
    };
    actions.append(
      mk(item.enabled ? 'on' : 'off', () => packs.toggle(item.id), item.enabled),
      mk('up', () => packs.move(item.id, -1)),
      mk('dn', () => packs.move(item.id, 1)),
      mk('x', () => packs.remove(item.id)),
    );
    if (idx === 0) actions.children[1].disabled = true;
    if (idx === items.length - 1) actions.children[2].disabled = true;

    row.append(meta, actions);
    list.append(row);
  });

  const base = document.createElement('div');
  base.className = 'dim';
  base.textContent = 'default (staunton glb + gruvbox-material)';
  list.append(base);
}

const packs = createPackManager(THREE, GLTFLoader, (resolved, items) => {
  view.setPack(resolved);
  renderPacks(items);
});

// --- Bind static UI controls ---

$('menu-tab-play').onclick = () => setMenuTab('play');
$('menu-tab-packs').onclick = () => setMenuTab('packs');

for (const mapName of R.MAPS) {
  const b = document.createElement('button');
  b.className = 'box button';
  b.type = 'button';
  b.textContent = mapName;
  b.setAttribute('aria-pressed', String(mapName === state.createMap));
  b.onclick = () => {
    state.createMap = mapName;
    for (const child of $('create-maps').children) {
      child.setAttribute('aria-pressed', String(child.textContent === mapName));
    }
    previewMap();
  };
  $('create-maps').append(b);
}

function setVis(isPub) {
  state.createPub = isPub;
  $('vis-pub').setAttribute('aria-pressed', String(isPub));
  $('vis-priv').setAttribute('aria-pressed', String(!isPub));
}
$('vis-pub').onclick = () => setVis(true);
$('vis-priv').onclick = () => setVis(false);

function setSidePref(pref) {
  state.createSide = pref;
  for (const s of ['random', 'white', 'black']) {
    $(`side-${s}`).setAttribute('aria-pressed', String(s === pref));
  }
}
$('side-random').onclick = () => setSidePref('random');
$('side-white').onclick = () => setSidePref('white');
$('side-black').onclick = () => setSidePref('black');

function setPieceMode(mode) {
  state.pieceMode = mode === 'icons' ? 'icons' : '3d';
  try { localStorage.setItem('chess2.pieceMode', state.pieceMode); } catch {}
  $('pieces-3d').setAttribute('aria-pressed', String(state.pieceMode === '3d'));
  $('pieces-icons').setAttribute('aria-pressed', String(state.pieceMode === 'icons'));
  $('btn-pieces').textContent = state.pieceMode === '3d' ? 'icons' : '3d';
  view.setPieceMode(state.pieceMode);
}
$('pieces-3d').onclick = () => setPieceMode('3d');
$('pieces-icons').onclick = () => setPieceMode('icons');
$('btn-pieces').onclick = () => setPieceMode(state.pieceMode === '3d' ? 'icons' : '3d');

$('btn-create').onclick = () => {
  setError('');
  net.create(state.createMap, state.createPub, state.createSide);
};
$('btn-join-code').onclick = () => joinByCode($('join-code').value);
$('join-code').addEventListener('keydown', e => {
  if (e.key === 'Enter') joinByCode($('join-code').value);
});
$('btn-local-bot').onclick = () => startLocal('bot');
$('btn-local-hotseat').onclick = () => startLocal('hotseat');

$('btn-topdown').onclick = () => view.snapTopDown();
$('btn-flip').onclick = () => view.flipCamera();
$('btn-resign').onclick = () => net.resign();
$('btn-rematch').onclick = () => net.rematch();
$('btn-restart').onclick = () => startLocal(state.mode);
$('btn-menu').onclick = () => {
  clearTimeout(state.botTimer);
  if (state.mode === 'online') net.leave();
  state.mode = 'none';
  state.room = null;
  history.replaceState(null, '', location.pathname);
  setScreen('menu');
  net.list();
};
$('btn-copy-link').onclick = async () => {
  if (!state.room) return;
  const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(state.room.code)}`;
  try {
    await navigator.clipboard.writeText(link);
    $('btn-copy-link').textContent = 'copied';
    setTimeout(() => { $('btn-copy-link').textContent = 'copy link'; }, 1200);
  } catch {
    $('bar-detail').textContent = link;
  }
};

$('btn-add-pack').onclick = async () => {
  const input = $('pack-url');
  const url = input.value.trim();
  if (!url) return;
  $('pack-error').textContent = '';
  $('pack-busy').textContent = 'loading...';
  try {
    await packs.addUrl(url);
    input.value = '';
  } catch (err) {
    $('pack-error').textContent = `pack load failed: ${err.message}`;
  } finally {
    $('pack-busy').textContent = '';
  }
};
$('pack-url').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('btn-add-pack').click();
});
$('btn-upload-pack').onclick = () => $('pack-file').click();
$('pack-file').onchange = async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  $('pack-error').textContent = '';
  $('pack-busy').textContent = 'loading...';
  try {
    await packs.addFile(file);
  } catch (err) {
    $('pack-error').textContent = `zip error: ${err.message}`;
  } finally {
    $('pack-busy').textContent = '';
  }
};

setPieceMode(state.pieceMode);
showPreview();
packs.init();
