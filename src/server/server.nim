# Single-threaded poll() HTTP + WebSocket server for chess-2. Zero heap allocation.

import std/posix
import buf, rules, rooms

const
  MaxConns = 128
  InBufSize = 8192
  OutBufSize = 16384
  WsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

type
  ConnKind = enum
    ckFree, ckHttp, ckWs

  Conn = object
    fd: cint
    kind: ConnKind
    inBuf: array[InBufSize, char]
    inLen: int
    outBuf: array[OutBufSize, char]
    outLen: int
    outSent: int
    fileFd: cint
    fileRem: int64
    closeAfterWrite: bool
    roomIdx: int
    side: int
    inLobby: bool

var
  conns: array[MaxConns, Conn]
  pollFds: array[MaxConns + 1, TPollfd]
  pool: RoomPool
  webRoot: array[256, char]
  webRootLen: int
  listenPort: uint16 = 8080
  listenHost: cstring = "0.0.0.0"

var
  cmdCount {.importc.}: cint
  cmdLine {.importc.}: ptr UncheckedArray[cstring]

proc cWrite(fd: cint, p: pointer, n: int): int {.inline.} =
  int(posix.write(fd, p, n))

proc logMsg(s: cstring) =
  var n = 0
  while s[n] != '\0': inc n
  discard cWrite(2, unsafeAddr s[0], n)

proc setNonBlock(fd: cint) =
  let flags = fcntl(fd, F_GETFL, 0)
  if flags >= 0: discard fcntl(fd, F_SETFL, flags or O_NONBLOCK)

proc queueBytes(c: var Conn, src: ptr char, n: int): bool =
  if c.outLen + n > OutBufSize: return false
  for i in 0 ..< n:
    c.outBuf[c.outLen + i] = cast[ptr UncheckedArray[char]](src)[i]
  c.outLen += n
  true

proc queueStr(c: var Conn, s: openArray[char]): bool =
  if s.len == 0: return true
  queueBytes(c, unsafeAddr s[0], s.len)

proc sendWsFrame(c: var Conn, opcode: uint8, payload: ptr char, n: int): bool =
  var hdr: array[4, char]
  var hdrLen = 2
  hdr[0] = char(0x80'u8 or opcode)
  if n < 126:
    hdr[1] = char(n)
  elif n <= 65535:
    hdr[1] = char(126)
    hdr[2] = char((n shr 8) and 0xFF)
    hdr[3] = char(n and 0xFF)
    hdrLen = 4
  else:
    return false
  if c.outLen + hdrLen + n > OutBufSize: return false
  discard queueBytes(c, addr hdr[0], hdrLen)
  if n > 0: discard queueBytes(c, payload, n)
  true

proc sendWsText[N: static int](c: var Conn, b: var Buf[N]) =
  if b.overflow: return
  if not sendWsFrame(c, 0x1'u8, addr b.data[0], b.len):
    c.closeAfterWrite = true

proc sendError(c: var Conn, msg: openArray[char]) =
  var b: Buf[256]
  b.add("{\"t\":\"error\",\"msg\":")
  b.addJsonStr(msg)
  b.add('}')
  sendWsText(c, b)

proc broadcastLobby() =
  var b: Buf[8192]
  pool.writeRoomsJson(b)
  for i in 0 ..< MaxConns:
    if conns[i].kind == ckWs and conns[i].inLobby:
      sendWsText(conns[i], b)

proc broadcastRoomState(roomIdx: int) =
  if roomIdx < 0 or not pool.items[roomIdx].active: return
  var b: Buf[12288]
  pool.items[roomIdx].writeStateJson(b)
  for i in 0 ..< MaxConns:
    if conns[i].kind == ckWs and conns[i].roomIdx == roomIdx:
      sendWsText(conns[i], b)

proc broadcastRoomJoined(roomIdx: int) =
  if roomIdx < 0 or not pool.items[roomIdx].active: return
  var b: Buf[12288]
  for i in 0 ..< MaxConns:
    if conns[i].kind == ckWs and conns[i].roomIdx == roomIdx:
      var s = -1
      if pool.items[roomIdx].seatConn[0] == i: s = 0
      elif pool.items[roomIdx].seatConn[1] == i: s = 1
      conns[i].side = s
      pool.items[roomIdx].writeJoinedJson(s, b)
      sendWsText(conns[i], b)

proc closeConn(idx: int, now: int64) =
  var c = addr conns[idx]
  if c.kind == ckFree: return
  if c.fd >= 0: discard close(c.fd)
  if c.fileFd >= 0: discard close(c.fileFd)
  let wasRoom = c.roomIdx
  c.fd = -1
  c.fileFd = -1
  c.kind = ckFree
  c.roomIdx = -1
  c.side = -1
  c.inLobby = false
  if wasRoom >= 0:
    let wasPub = pool.items[wasRoom].active and pool.items[wasRoom].isPublic
    pool.leaveRoom(wasRoom, idx, now)
    broadcastRoomState(wasRoom)
    if wasPub: broadcastLobby()

proc leaveCurrentRoom(idx: int, now: int64) =
  var c = addr conns[idx]
  if c.roomIdx < 0: return
  let oldRoom = c.roomIdx
  let wasPub = pool.items[oldRoom].active and pool.items[oldRoom].isPublic
  pool.leaveRoom(oldRoom, idx, now)
  c.roomIdx = -1
  c.side = -1
  broadcastRoomState(oldRoom)
  if wasPub: broadcastLobby()

proc handleWsMessage(idx: int, msg: openArray[char], now: int64) =
  var typ: array[16, char]
  var typLen = 0
  if not jsonStr(msg, "t", typ, typLen):
    sendError(conns[idx], "bad message")
    return
  if eqAscii(typ.toOpenArray(0, typLen - 1), "list"):
    leaveCurrentRoom(idx, now)
    conns[idx].inLobby = true
    var b: Buf[8192]
    pool.writeRoomsJson(b)
    sendWsText(conns[idx], b)

  elif eqAscii(typ.toOpenArray(0, typLen - 1), "create"):
    var mapName: array[32, char]
    var mapLen = 0
    if not jsonStr(msg, "map", mapName, mapLen):
      sendError(conns[idx], "missing map")
      return
    let mapIdx = findMap(mapName.toOpenArray(0, mapLen - 1))
    if mapIdx < 0:
      sendError(conns[idx], "unknown map")
      return
    var isPub = true
    discard jsonBool(msg, "pub", isPub)
    var sidePref = 2
    var sideStr: array[16, char]
    var sideLen = 0
    if jsonStr(msg, "side", sideStr, sideLen):
      if eqAscii(sideStr.toOpenArray(0, sideLen - 1), "white"): sidePref = 0
      elif eqAscii(sideStr.toOpenArray(0, sideLen - 1), "black"): sidePref = 1
    leaveCurrentRoom(idx, now)
    var assignedSide = 0
    let rIdx = pool.createRoom(mapIdx, isPub, sidePref, idx, now, assignedSide)
    if rIdx < 0:
      sendError(conns[idx], "server is full")
      return
    conns[idx].inLobby = false
    conns[idx].roomIdx = rIdx
    conns[idx].side = assignedSide
    var b: Buf[12288]
    pool.items[rIdx].writeJoinedJson(assignedSide, b)
    sendWsText(conns[idx], b)
    if isPub: broadcastLobby()

  elif eqAscii(typ.toOpenArray(0, typLen - 1), "join"):
    var code: array[16, char]
    var codeLen = 0
    if not jsonStr(msg, "code", code, codeLen):
      sendError(conns[idx], "missing room code")
      return
    let rIdx = pool.findRoom(code.toOpenArray(0, codeLen - 1))
    if rIdx < 0:
      sendError(conns[idx], "room not found")
      return
    var tok: array[32, char]
    var tokLen = 0
    discard jsonStr(msg, "token", tok, tokLen)
    leaveCurrentRoom(idx, now)
    var assignedSide = -1
    if not pool.joinRoom(rIdx, tok.toOpenArray(0, tokLen - 1), idx, now, assignedSide):
      sendError(conns[idx], "could not join room")
      return
    conns[idx].inLobby = false
    conns[idx].roomIdx = rIdx
    conns[idx].side = assignedSide
    var b: Buf[12288]
    pool.items[rIdx].writeJoinedJson(assignedSide, b)
    sendWsText(conns[idx], b)
    broadcastRoomState(rIdx)
    if pool.items[rIdx].isPublic: broadcastLobby()

  elif eqAscii(typ.toOpenArray(0, typLen - 1), "leave"):
    leaveCurrentRoom(idx, now)

  elif eqAscii(typ.toOpenArray(0, typLen - 1), "move"):
    var fromCell, toCell: int
    if not jsonInt(msg, "from", fromCell) or not jsonInt(msg, "to", toCell):
      sendError(conns[idx], "bad move")
      return
    let rIdx = conns[idx].roomIdx
    if not pool.playMove(rIdx, conns[idx].side, fromCell, toCell, now):
      sendError(conns[idx], "illegal move")
      return
    broadcastRoomState(rIdx)
    if pool.items[rIdx].isPublic and pool.items[rIdx].isEnded():
      broadcastLobby()

  elif eqAscii(typ.toOpenArray(0, typLen - 1), "resign"):
    let rIdx = conns[idx].roomIdx
    if not pool.resignGame(rIdx, conns[idx].side, now):
      sendError(conns[idx], "cannot resign")
      return
    broadcastRoomState(rIdx)
    if pool.items[rIdx].isPublic: broadcastLobby()

  elif eqAscii(typ.toOpenArray(0, typLen - 1), "rematch"):
    let rIdx = conns[idx].roomIdx
    if rIdx < 0 or not pool.items[rIdx].active or not pool.items[rIdx].isEnded():
      sendError(conns[idx], "game is not over")
      return
    let reset = pool.voteRematch(rIdx, conns[idx].side, now)
    if reset:
      broadcastRoomJoined(rIdx)
      if pool.items[rIdx].isPublic: broadcastLobby()
    else:
      broadcastRoomState(rIdx)

  else:
    sendError(conns[idx], "unknown command")

# --- HTTP & WebSocket parsing ---

proc contentTypeFor(path: openArray[char]): cstring =
  var dot = -1
  for i in countdown(path.len - 1, 0):
    if path[i] == '.': dot = i; break
    if path[i] == '/': break
  if dot < 0: return "application/octet-stream"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".html"): return "text/html; charset=utf-8"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".js"): return "text/javascript; charset=utf-8"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".css"): return "text/css; charset=utf-8"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".wasm"): return "application/wasm"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".glb"): return "model/gltf-binary"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".woff2"): return "font/woff2"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".json"): return "application/json; charset=utf-8"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".png"): return "image/png"
  if eqAscii(path.toOpenArray(dot, path.len - 1), ".svg"): return "image/svg+xml"
  "application/octet-stream"

proc sendHttpError(c: var Conn, status: openArray[char]) =
  var b: Buf[256]
  b.add("HTTP/1.1 ")
  b.add(status)
  b.add("\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
  discard queueStr(c, b.data.toOpenArray(0, b.len - 1))
  c.closeAfterWrite = true

proc isSafePath(path: openArray[char]): bool =
  if path.len == 0 or path[0] != '/': return false
  for i in 0 ..< path.len:
    let ch = path[i]
    let ok = (ch >= 'a' and ch <= 'z') or (ch >= 'A' and ch <= 'Z') or
             (ch >= '0' and ch <= '9') or ch in ['/', '.', '-', '_']
    if not ok: return false
    if ch == '.' and i + 1 < path.len and path[i + 1] == '.': return false
  true

proc serveStatic(c: var Conn, rawPath: openArray[char]) =
  var pathLen = rawPath.len
  for i in 0 ..< rawPath.len:
    if rawPath[i] == '?':
      pathLen = i
      break
  if not isSafePath(rawPath.toOpenArray(0, pathLen - 1)):
    sendHttpError(c, "400 Bad Request")
    return

  var full: Buf[512]
  full.add(webRoot.toOpenArray(0, webRootLen - 1))
  if pathLen == 1 and rawPath[0] == '/':
    full.add("/index.html")
  else:
    full.add(rawPath.toOpenArray(0, pathLen - 1))
  full.add('\0')
  if full.overflow:
    sendHttpError(c, "414 URI Too Long")
    return

  let fd = open(cast[cstring](addr full.data[0]), O_RDONLY)
  if fd < 0:
    sendHttpError(c, "404 Not Found")
    return
  var st: Stat
  if fstat(fd, st) != 0 or not S_ISREG(st.st_mode):
    discard close(fd)
    sendHttpError(c, "404 Not Found")
    return

  let ctype = contentTypeFor(full.data.toOpenArray(0, full.len - 2))
  var hdr: Buf[512]
  hdr.add("HTTP/1.1 200 OK\r\nContent-Type: ")
  hdr.addCstr(ctype)
  hdr.add("\r\nContent-Length: ")
  hdr.addInt(int64(st.st_size))
  hdr.add("\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")
  discard queueStr(c, hdr.data.toOpenArray(0, hdr.len - 1))
  c.fileFd = fd
  c.fileRem = int64(st.st_size)
  c.closeAfterWrite = true

proc findHeaderEnd(buf: openArray[char]): int =
  for i in 0 ..< buf.len - 3:
    if buf[i] == '\r' and buf[i + 1] == '\n' and buf[i + 2] == '\r' and buf[i + 3] == '\n':
      return i + 4
  -1

proc handleHttp(idx: int) =
  var c = addr conns[idx]
  let hdrEnd = findHeaderEnd(c.inBuf.toOpenArray(0, c.inLen - 1))
  if hdrEnd < 0:
    if c.inLen >= InBufSize: sendHttpError(c[], "431 Request Header Fields Too Large")
    return

  # Request line: METHOD SP PATH SP HTTP/...
  var lineEnd = 0
  while lineEnd < hdrEnd and c.inBuf[lineEnd] != '\r': inc lineEnd
  var sp1 = 0
  while sp1 < lineEnd and c.inBuf[sp1] != ' ': inc sp1
  var sp2 = sp1 + 1
  while sp2 < lineEnd and c.inBuf[sp2] != ' ': inc sp2
  if sp1 == 0 or sp2 >= lineEnd:
    sendHttpError(c[], "400 Bad Request")
    return
  if not eqAscii(c.inBuf.toOpenArray(0, sp1 - 1), "GET"):
    sendHttpError(c[], "405 Method Not Allowed")
    return
  let pathStart = sp1 + 1
  let pathEnd = sp2 - 1

  var wsKey: array[64, char]
  var wsKeyLen = 0
  var isUpgrade = false
  var pos = lineEnd + 2
  while pos < hdrEnd - 2:
    var eol = pos
    while eol < hdrEnd and c.inBuf[eol] != '\r': inc eol
    var colon = pos
    while colon < eol and c.inBuf[colon] != ':': inc colon
    if colon < eol:
      var vs = colon + 1
      while vs < eol and (c.inBuf[vs] == ' ' or c.inBuf[vs] == '\t'): inc vs
      let vLen = eol - vs
      if eqCaseInsensitive(c.inBuf.toOpenArray(pos, colon - 1), "Upgrade") and
         eqCaseInsensitive(c.inBuf.toOpenArray(vs, eol - 1), "websocket"):
        isUpgrade = true
      elif eqCaseInsensitive(c.inBuf.toOpenArray(pos, colon - 1), "Sec-WebSocket-Key") and vLen > 0 and vLen <= wsKey.len:
        for k in 0 ..< vLen: wsKey[k] = c.inBuf[vs + k]
        wsKeyLen = vLen
    pos = eol + 2

  if isUpgrade and eqAscii(c.inBuf.toOpenArray(pathStart, pathEnd), "/ws") and wsKeyLen > 0 and wsKeyLen <= 48:
    var cat: Buf[96]
    cat.add(wsKey.toOpenArray(0, wsKeyLen - 1))
    cat.add(WsGuid)
    let accept = base64Encode20(sha1(cat.data.toOpenArray(0, cat.len - 1)))
    var resp: Buf[256]
    resp.add("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ")
    resp.add(accept)
    resp.add("\r\n\r\n")
    discard queueStr(c[], resp.data.toOpenArray(0, resp.len - 1))
    c.kind = ckWs
    let rem = c.inLen - hdrEnd
    for i in 0 ..< rem: c.inBuf[i] = c.inBuf[hdrEnd + i]
    c.inLen = rem
  else:
    serveStatic(c[], c.inBuf.toOpenArray(pathStart, pathEnd))
    c.inLen = 0

proc handleWsRead(idx: int, now: int64) =
  var c = addr conns[idx]
  while c.inLen >= 2:
    let b0 = uint8(c.inBuf[0])
    let b1 = uint8(c.inBuf[1])
    let opcode = b0 and 0x0F'u8
    let masked = (b1 and 0x80'u8) != 0
    var payLen = int(b1 and 0x7F'u8)
    var off = 2
    if payLen == 126:
      if c.inLen < 4: return
      payLen = (int(uint8(c.inBuf[2])) shl 8) or int(uint8(c.inBuf[3]))
      off = 4
    elif payLen == 127:
      closeConn(idx, now)
      return
    if not masked or payLen > 4096:
      closeConn(idx, now)
      return
    if c.inLen < off + 4 + payLen: return

    var mask: array[4, uint8]
    for i in 0 ..< 4: mask[i] = uint8(c.inBuf[off + i])
    off += 4

    var payload: array[4096, char]
    for i in 0 ..< payLen:
      payload[i] = char(uint8(c.inBuf[off + i]) xor mask[i and 3])

    let consumed = off + payLen
    let rem = c.inLen - consumed
    for i in 0 ..< rem: c.inBuf[i] = c.inBuf[consumed + i]
    c.inLen = rem

    case opcode
    of 0x1'u8:
      handleWsMessage(idx, payload.toOpenArray(0, payLen - 1), now)
      if c.kind == ckFree: return
    of 0x8'u8:
      discard sendWsFrame(c[], 0x8'u8, nil, 0)
      c.closeAfterWrite = true
      return
    of 0x9'u8:
      discard sendWsFrame(c[], 0xA'u8, if payLen > 0: addr payload[0] else: nil, payLen)
    of 0xA'u8:
      discard
    else:
      closeConn(idx, now)
      return

proc flushConn(idx: int, now: int64) =
  var c = addr conns[idx]
  if c.outSent >= c.outLen and c.fileFd >= 0:
    c.outSent = 0
    c.outLen = 0
    let want = if c.fileRem < OutBufSize: int(c.fileRem) else: OutBufSize
    if want > 0:
      let n = read(c.fileFd, addr c.outBuf[0], want)
      if n > 0:
        c.outLen = int(n)
        c.fileRem -= int64(n)
      else:
        discard close(c.fileFd)
        c.fileFd = -1
        c.fileRem = 0
    else:
      discard close(c.fileFd)
      c.fileFd = -1

  if c.outSent < c.outLen:
    let n = cWrite(c.fd, addr c.outBuf[c.outSent], c.outLen - c.outSent)
    if n > 0:
      c.outSent += n
      if c.outSent == c.outLen:
        c.outSent = 0
        c.outLen = 0
    elif n < 0 and errno != EAGAIN and errno != EWOULDBLOCK:
      closeConn(idx, now)
      return

  if c.closeAfterWrite and c.outLen == 0 and c.fileFd < 0:
    closeConn(idx, now)

# --- Startup & CLI ---

proc parsePort(s: cstring, outPort: var uint16): bool =
  var acc = 0
  var i = 0
  if s[0] == '\0': return false
  while s[i] != '\0':
    if s[i] < '0' or s[i] > '9': return false
    acc = acc * 10 + (ord(s[i]) - ord('0'))
    if acc > 65535: return false
    inc i
  if acc < 1: return false
  outPort = uint16(acc)
  true

proc setWebRoot(s: cstring) =
  webRootLen = 0
  while s[webRootLen] != '\0' and webRootLen < webRoot.len - 1:
    webRoot[webRootLen] = s[webRootLen]
    inc webRootLen
  while webRootLen > 1 and webRoot[webRootLen - 1] == '/':
    dec webRootLen

proc cStrEq(a, b: cstring): bool =
  var i = 0
  while a[i] != '\0' and b[i] != '\0':
    if a[i] != b[i]: return false
    inc i
  a[i] == b[i]

proc parseArgs(): bool =
  setWebRoot("build/web")
  var i = 1
  while i < int(cmdCount):
    let arg = cmdLine[i]
    if cStrEq(arg, "--port") and i + 1 < int(cmdCount):
      inc i
      if not parsePort(cmdLine[i], listenPort): return false
    elif cStrEq(arg, "--host") and i + 1 < int(cmdCount):
      inc i
      listenHost = cmdLine[i]
    elif cStrEq(arg, "--web") and i + 1 < int(cmdCount):
      inc i
      setWebRoot(cmdLine[i])
    else:
      return false
    inc i
  true

proc bindListen(): cint =
  let sfd = socket(AF_INET, SOCK_STREAM, 0)
  if cint(sfd) < 0: return -1
  var one: cint = 1
  discard setsockopt(sfd, SOL_SOCKET, SO_REUSEADDR, addr one, SockLen(sizeof(one)))
  setNonBlock(cint(sfd))
  var sa: Sockaddr_in
  sa.sin_family = TSa_Family(AF_INET)
  sa.sin_port = htons(listenPort)
  if inet_pton(AF_INET, listenHost, addr sa.sin_addr) != 1:
    discard close(sfd)
    return -1
  if bindSocket(sfd, cast[ptr SockAddr](addr sa), SockLen(sizeof(sa))) != 0:
    discard close(sfd)
    return -1
  if listen(sfd, 64) != 0:
    discard close(sfd)
    return -1
  cint(sfd)

proc runServer() =
  discard signal(SIGPIPE, SIG_IGN)
  if not parseArgs():
    logMsg("usage: chess2-server [--host 0.0.0.0] [--port 8080] [--web build/web]\n")
    quit(2)

  for i in 0 ..< MaxConns:
    conns[i].fd = -1
    conns[i].fileFd = -1
    conns[i].kind = ckFree
    conns[i].roomIdx = -1
    conns[i].side = -1

  pool.initPool(seedFromUrandom())
  let lfd = bindListen()
  if lfd < 0:
    logMsg("failed to bind listen socket\n")
    quit(1)

  var banner: Buf[128]
  banner.add("chess2-server listening on http://")
  banner.addCstr(listenHost)
  banner.add(':')
  banner.addInt(int64(listenPort))
  banner.add('\n')
  discard cWrite(2, addr banner.data[0], banner.len)

  var lastSweep = nowSec()

  while true:
    pollFds[0].fd = lfd
    pollFds[0].events = POLLIN
    pollFds[0].revents = 0
    var nfds = 1
    var mapIdx: array[MaxConns + 1, int]
    for i in 0 ..< MaxConns:
      if conns[i].kind == ckFree: continue
      pollFds[nfds].fd = conns[i].fd
      var ev = POLLIN
      if conns[i].outSent < conns[i].outLen or conns[i].fileFd >= 0:
        ev = ev or POLLOUT
      pollFds[nfds].events = ev
      pollFds[nfds].revents = 0
      mapIdx[nfds] = i
      inc nfds

    let ready = poll(addr pollFds[0], Tnfds(nfds), 1000)
    let now = nowSec()
    if now - lastSweep >= 10:
      lastSweep = now
      if pool.sweepRooms(now): broadcastLobby()
    if ready <= 0: continue

    if (pollFds[0].revents and POLLIN) != 0:
      while true:
        let cfd = cint(accept(SocketHandle(lfd), nil, nil))
        if cfd < 0: break
        setNonBlock(cfd)
        var slot = -1
        for i in 0 ..< MaxConns:
          if conns[i].kind == ckFree: slot = i; break
        if slot < 0:
          discard close(cfd)
        else:
          conns[slot] = Conn(fd: cfd, kind: ckHttp, fileFd: -1, roomIdx: -1, side: -1)

    for p in 1 ..< nfds:
      let rev = pollFds[p].revents
      if rev == 0: continue
      let idx = mapIdx[p]
      if conns[idx].kind == ckFree: continue
      if (rev and (POLLERR or POLLHUP or POLLNVAL)) != 0:
        closeConn(idx, now)
        continue
      if (rev and POLLIN) != 0:
        let space = InBufSize - conns[idx].inLen
        if space <= 0:
          closeConn(idx, now)
          continue
        let n = read(conns[idx].fd, addr conns[idx].inBuf[conns[idx].inLen], space)
        if n <= 0:
          if n == 0 or (errno != EAGAIN and errno != EWOULDBLOCK):
            closeConn(idx, now)
            continue
        else:
          conns[idx].inLen += int(n)
          if conns[idx].kind == ckHttp:
            handleHttp(idx)
            if conns[idx].kind == ckWs and conns[idx].inLen > 0:
              handleWsRead(idx, now)
          elif conns[idx].kind == ckWs:
            handleWsRead(idx, now)
      if conns[idx].kind != ckFree and ((rev and POLLOUT) != 0 or conns[idx].outLen > 0 or conns[idx].fileFd >= 0):
        flushConn(idx, now)

when isMainModule:
  runServer()
