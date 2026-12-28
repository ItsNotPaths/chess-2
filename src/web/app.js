// Main application state: lobby, online rooms, local practice, and pack stack UI.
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
  tab: 'lobby',
  createMap: R.MAPS[0],
  createPub: true,
  createSide: 'random',
  mode: 'none', // 'none' | 'online' | 'bot' | 'hotseat'
  game: R.newGame(R.MAPS[0]),
  room: null,   // { code, map, pub, side, token, seats, claimed, moves, resigned, rematch }
  botTimer: null,
};

function tokenKey(code) { return `chess2.token.${code.toUpperCase()}`; }

function setTab(name) {
  state.tab = name;
  for (const t of ['lobby', 'match', 'packs']) {
    $(`tab-${t}`).classList.toggle('has-focus', t === name);
    $(`panel-${t}`).classList.toggle('is-hidden', t !== name);
  }
}

function setError(where, msg) {
  $(`${where}-error`).textContent = msg || '';
}

function interactiveSidesFor() {
  if (state.mode === 'online') {
    if (!state.room || state.room.resigned >= 0) return new Set();
    return state.room.side === 0 || state.room.side === 1 ? new Set([state.room.side]) : new Set();
  }
  if (state.mode === 'bot') return new Set([R.WHITE]);
  if (state.mode === 'hotseat') return new Set([R.WHITE, R.RED]);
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
    renderMatch();
  },
  onAnimationEnd() {
    if (state.mode === 'hotseat' && state.game.result === 0) {
      view.flipCamera();
    } else if (state.mode === 'bot' && state.game.result === 0 && state.game.turn === R.RED) {
      scheduleBot();
    }
  },
});

function scheduleBot() {
  clearTimeout(state.botTimer);
  if (state.mode !== 'bot' || state.game.result !== 0 || state.game.turn !== R.RED) return;
  state.botTimer = setTimeout(() => {
    const pick = chooseMove(state.game);
    if (!pick) return;
    const piece = state.game.pieces.find(p => p.cell === pick.from);
    state.game = R.play(state.game, pick.from, pick.to);
    view.setGame(state.game, {
      interactiveSides: interactiveSidesFor(),
      animateMove: [pick.from, pick.to, piece?.type || 'P'],
    });
    renderMatch();
  }, BOT_DELAY);
}

function startLocal(mode) {
  clearTimeout(state.botTimer);
  if (state.mode === 'online') net.leave();
  state.mode = mode;
  state.room = null;
  history.replaceState(null, '', location.pathname);
  state.game = R.newGame(state.createMap);
  view.setGame(state.game, {
    viewer: R.WHITE,
    snapCamera: true,
    interactiveSides: interactiveSidesFor(),
  });
  setTab('match');
  renderMatch();
}

function renderMatch() {
  const r = state.room;
  const g = state.game;
  const online = state.mode === 'online' && r;
  const ended = g.result !== 0 || (online && r.resigned >= 0);

  $('match-header').textContent = online
    ? `${r.map} · ${r.code}${r.pub ? '' : ' (private)'}`
    : `${g.map.name} · ${state.mode === 'bot' ? 'vs bot' : state.mode === 'hotseat' ? 'pass and play' : 'preview'}`;

  $('bar-room').textContent = online ? `room ${r.code}` : '';

  if (online && r.resigned >= 0) {
    const winner = R.SIDE_NAME[1 - r.resigned];
    $('match-status').textContent = `${winner} wins`;
    $('match-detail').textContent = `${R.SIDE_NAME[r.resigned]} resigned`;
  } else if (g.result === 0) {
    $('match-status').textContent = `${R.SIDE_NAME[g.turn]} to move`;
    if (online) {
      const role = r.side === 0 ? 'you are White' : r.side === 1 ? 'you are Red' : 'spectating';
      const waiting = !r.claimed[0] || !r.claimed[1];
      $('match-detail').textContent = g.check ? `check · ${role}` : waiting ? `waiting for opponent · ${role}` : role;
    } else {
      $('match-detail').textContent = g.check ? 'check' : '';
    }
  } else {
    const winner = R.SIDE_NAME[1 - g.turn];
    $('match-status').textContent = g.result === 1 ? `${winner} wins` : 'Draw';
    $('match-detail').textContent = R.RESULT[g.result];
  }

  $('online-meta').classList.toggle('is-hidden', !online);
  if (online) {
    $('room-code-label').textContent = `code: ${r.code}`;
    for (const [s, id, label] of [[0, 'seat-white', 'white'], [1, 'seat-red', 'red']]) {
      const el = $(id);
      el.textContent = `${label}: ${r.seats[s] ? 'on' : r.claimed[s] ? 'away' : 'open'}`;
      el.classList.toggle('is-on', r.seats[s]);
      el.classList.toggle('is-you', r.side === s);
    }
  }

  const seated = online && (r.side === 0 || r.side === 1);
  $('btn-resign').classList.toggle('is-hidden', !(seated && !ended));
  $('btn-rematch').classList.toggle('is-hidden', !(seated && ended));
  if (seated && ended) {
    const votes = (r.rematch[0] ? 1 : 0) + (r.rematch[1] ? 1 : 0);
    $('btn-rematch').textContent = votes ? `rematch (${votes}/2)` : 'rematch';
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
    row.className = 'room-item';
    const meta = document.createElement('span');
    meta.className = 'meta';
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
  if (!code) return setError('lobby', 'enter a room code');
  setError('lobby', '');
  const savedToken = sessionStorage.getItem(tokenKey(code)) || '';
  net.join(code, savedToken);
}

// --- WebSocket wiring ---

const net = createNet({
  onStatus(status) {
    const el = $('bar-net');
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
    setError('lobby', '');
    setError('match', '');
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
    view.setGame(state.game, {
      viewer: msg.side === R.RED ? R.RED : R.WHITE,
      snapCamera: true,
      interactiveSides: interactiveSidesFor(),
      lastMove,
    });
    setTab('match');
    renderMatch();
  },
  onState(msg) {
    if (state.mode !== 'online' || !state.room) return;
    setError('match', '');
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
    renderMatch();
  },
  onError(msg) {
    setError(state.tab === 'match' ? 'match' : 'lobby', msg);
  },
});

// --- Pack manager UI ---

function renderPacks(items) {
  const list = $('pack-list');
  list.replaceChildren();
  items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'pack-item';

    const meta = document.createElement('span');
    meta.className = 'meta';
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
  base.className = 'pack-item dim';
  base.textContent = 'default (gruvbox-material)';
  list.append(base);
}

const packs = createPackManager(THREE, GLTFLoader, (resolved, items) => {
  view.setPack(resolved);
  renderPacks(items);
});

// --- Bind static UI controls ---

$('tab-lobby').onclick = () => {
  setTab('lobby');
  if (state.mode !== 'online') net.list();
};
$('tab-match').onclick = () => setTab('match');
$('tab-packs').onclick = () => setTab('packs');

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
    if (state.mode === 'none') {
      state.game = R.newGame(mapName);
      view.setGame(state.game, { viewer: R.WHITE, interactiveSides: new Set() });
    }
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
  for (const s of ['random', 'white', 'red']) {
    $(`side-${s}`).setAttribute('aria-pressed', String(s === pref));
  }
}
$('side-random').onclick = () => setSidePref('random');
$('side-white').onclick = () => setSidePref('white');
$('side-red').onclick = () => setSidePref('red');

$('btn-create').onclick = () => {
  setError('lobby', '');
  net.create(state.createMap, state.createPub, state.createSide);
};
$('btn-join-code').onclick = () => joinByCode($('join-code').value);
$('join-code').addEventListener('keydown', e => {
  if (e.key === 'Enter') joinByCode($('join-code').value);
});
$('btn-local-bot').onclick = () => startLocal('bot');
$('btn-local-hotseat').onclick = () => startLocal('hotseat');

$('btn-flip').onclick = () => view.flipCamera();
$('btn-resign').onclick = () => net.resign();
$('btn-rematch').onclick = () => net.rematch();
$('btn-restart').onclick = () => startLocal(state.mode);
$('btn-leave').onclick = () => {
  clearTimeout(state.botTimer);
  if (state.mode === 'online') net.leave();
  state.mode = 'none';
  state.room = null;
  history.replaceState(null, '', location.pathname);
  setTab('lobby');
  net.list();
  renderMatch();
};
$('btn-copy-link').onclick = async () => {
  if (!state.room) return;
  const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(state.room.code)}`;
  try {
    await navigator.clipboard.writeText(link);
    $('btn-copy-link').textContent = 'copied';
    setTimeout(() => { $('btn-copy-link').textContent = 'copy link'; }, 1200);
  } catch {
    setError('match', link);
  }
};

$('btn-add-pack').onclick = async () => {
  const input = $('pack-url');
  const url = input.value.trim();
  if (!url) return;
  setError('pack', '');
  $('pack-busy').textContent = 'loading...';
  try {
    await packs.addUrl(url);
    input.value = '';
  } catch (err) {
    setError('pack', `pack load failed: ${err.message}`);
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
  setError('pack', '');
  $('pack-busy').textContent = 'loading...';
  try {
    await packs.addFile(file);
  } catch (err) {
    setError('pack', `zip error: ${err.message}`);
  } finally {
    $('pack-busy').textContent = '';
  }
};

packs.init();
renderMatch();
