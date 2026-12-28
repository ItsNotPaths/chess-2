// Thin WebSocket client with reconnect and pending-queue flush.

export function createNet(handlers) {
  let ws = null;
  let reconnectTimer = null;
  let pending = [];

  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connect() {
    clearTimeout(reconnectTimer);
    if (location.protocol === 'file:') {
      handlers.onStatus?.('offline');
      return;
    }
    handlers.onStatus?.('connecting');
    ws = new WebSocket(wsUrl());
    ws.onopen = () => {
      handlers.onStatus?.('online');
      for (const msg of pending) ws.send(msg);
      pending = [];
      handlers.onOpen?.();
    };
    ws.onclose = () => {
      handlers.onStatus?.('offline');
      ws = null;
      reconnectTimer = setTimeout(connect, 2000);
    };
    ws.onerror = () => {
      ws?.close();
    };
    ws.onmessage = event => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.t === 'rooms') handlers.onRooms?.(msg.items ?? []);
      else if (msg.t === 'joined') handlers.onJoined?.(msg);
      else if (msg.t === 'state') handlers.onState?.(msg);
      else if (msg.t === 'error') handlers.onError?.(msg.msg ?? 'server error');
    };
  }

  function send(obj) {
    const text = JSON.stringify(obj);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(text);
    } else {
      pending.push(text);
    }
  }

  connect();

  return {
    list: () => send({ t: 'list' }),
    create: (map, pub, side) => send({ t: 'create', map, pub, side }),
    join: (code, token = '') => send({ t: 'join', code, token }),
    leave: () => send({ t: 'leave' }),
    move: (from, to) => send({ t: 'move', from, to }),
    resign: () => send({ t: 'resign' }),
    rematch: () => send({ t: 'rematch' }),
  };
}
