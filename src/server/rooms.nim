# Fixed-size in-memory lobby and room state. Zero heap allocation.

import std/posix
import buf, rules

const
  MaxRooms* = 64
  MaxMoves* = 1024
  CodeLen* = 5
  TokenLen* = 16
  IdleTimeoutSec* = 300

type
  Room* = object
    active*: bool
    isPublic*: bool
    mapIndex*: cint
    code*: array[CodeLen, char]
    tokens*: array[2, array[TokenLen, char]]
    seatClaimed*: array[2, bool]
    seatConn*: array[2, int]
    rematch*: array[2, bool]
    resigned*: int # -1 none, 0 white, 1 black
    viewers*: int
    lastActive*: int64
    game*: C2Game
    moves*: array[MaxMoves, C2Move]
    moveCount*: int

  RoomPool* = object
    items*: array[MaxRooms, Room]
    rngState*: uint64

proc initPool*(pool: var RoomPool, seed: uint64) =
  for i in 0 ..< MaxRooms:
    pool.items[i].active = false
    pool.items[i].seatConn = [-1, -1]
    pool.items[i].resigned = -1
  pool.rngState = if seed != 0: seed else: 0x9E3779B97F4A7C15'u64

proc nowSec*(): int64 =
  var t: Time
  int64(posix.time(t))

proc seedFromUrandom*(): uint64 =
  var val: uint64 = 0
  let fd = open("/dev/urandom", O_RDONLY)
  if fd >= 0:
    discard read(fd, addr val, sizeof(val))
    discard close(fd)
  if val == 0: val = uint64(nowSec()) xor 0xA5A5A5A5'u64
  val

proc nextRand(pool: var RoomPool): uint64 =
  var x = pool.rngState
  x = x xor (x shl 13)
  x = x xor (x shr 7)
  x = x xor (x shl 17)
  pool.rngState = x
  x

proc genCode(pool: var RoomPool, dst: var array[CodeLen, char]) =
  const alpha = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
  for i in 0 ..< CodeLen:
    dst[i] = alpha[pool.nextRand() mod uint64(alpha.len)]

proc genToken(pool: var RoomPool, dst: var array[TokenLen, char]) =
  const hex = "0123456789abcdef"
  for i in 0 ..< TokenLen:
    dst[i] = hex[pool.nextRand() mod 16'u64]

proc findMap*(name: openArray[char]): cint =
  for i in 0 ..< int(c2MapCount):
    if eqAscii(name, c2Maps[i].name):
      return cint(i)
  -1

proc findRoom*(pool: RoomPool, code: openArray[char]): int =
  if code.len != CodeLen: return -1
  for i in 0 ..< MaxRooms:
    if pool.items[i].active and eqCaseInsensitive(pool.items[i].code, code):
      return i
  -1

proc playerCount*(r: Room): int =
  (if r.seatClaimed[0]: 1 else: 0) + (if r.seatClaimed[1]: 1 else: 0)

proc isEnded*(r: Room): bool =
  r.game.result != C2Playing or r.resigned >= 0

proc createRoom*(pool: var RoomPool, mapIdx: cint, isPublic: bool, sidePref: int,
                 connId: int, now: int64, outSide: var int): int =
  var slot = -1
  for i in 0 ..< MaxRooms:
    if not pool.items[i].active:
      slot = i
      break
  if slot < 0: return -1

  var code: array[CodeLen, char]
  for attempt in 0 ..< 16:
    pool.genCode(code)
    if pool.findRoom(code) < 0: break

  let side = if sidePref == 0 or sidePref == 1: sidePref else: int(pool.nextRand() and 1'u64)
  outSide = side

  var r = addr pool.items[slot]
  r.active = true
  r.isPublic = isPublic
  r.mapIndex = mapIdx
  r.code = code
  pool.genToken(r.tokens[0])
  pool.genToken(r.tokens[1])
  r.seatClaimed = [false, false]
  r.seatConn = [-1, -1]
  r.seatClaimed[side] = true
  r.seatConn[side] = connId
  r.rematch = [false, false]
  r.resigned = -1
  r.viewers = 1
  r.lastActive = now
  r.moveCount = 0
  c2Start(addr r.game, addr c2Maps[mapIdx])
  slot

proc joinRoom*(pool: var RoomPool, roomIdx: int, token: openArray[char],
               connId: int, now: int64, outSide: var int): bool =
  if roomIdx < 0 or roomIdx >= MaxRooms or not pool.items[roomIdx].active:
    return false
  var r = addr pool.items[roomIdx]
  outSide = -1

  if token.len == TokenLen:
    for s in 0 .. 1:
      if r.seatClaimed[s] and eqAscii(r.tokens[s], token):
        r.seatConn[s] = connId
        outSide = s
        break

  if outSide < 0:
    for s in 0 .. 1:
      if not r.seatClaimed[s]:
        r.seatClaimed[s] = true
        r.seatConn[s] = connId
        outSide = s
        break

  inc r.viewers
  r.lastActive = now
  true

proc leaveRoom*(pool: var RoomPool, roomIdx: int, connId: int, now: int64) =
  if roomIdx < 0 or roomIdx >= MaxRooms or not pool.items[roomIdx].active: return
  var r = addr pool.items[roomIdx]
  for s in 0 .. 1:
    if r.seatConn[s] == connId:
      r.seatConn[s] = -1
  if r.viewers > 0: dec r.viewers
  r.lastActive = now

proc playMove*(pool: var RoomPool, roomIdx: int, side: int, fromCell, toCell: int, now: int64): bool =
  if roomIdx < 0 or roomIdx >= MaxRooms or not pool.items[roomIdx].active: return false
  var r = addr pool.items[roomIdx]
  if side != 0 and side != 1: return false
  if r[].isEnded() or int(r.game.turn) != side: return false
  if r.moveCount >= MaxMoves: return false
  if fromCell < 0 or toCell < 0 or fromCell > 255 or toCell > 255: return false
  let mv = C2Move(`from`: int16(fromCell), to: int16(toCell))
  if not c2Play(addr r.game, mv): return false
  r.moves[r.moveCount] = mv
  inc r.moveCount
  r.lastActive = now
  true

proc resignGame*(pool: var RoomPool, roomIdx: int, side: int, now: int64): bool =
  if roomIdx < 0 or roomIdx >= MaxRooms or not pool.items[roomIdx].active: return false
  var r = addr pool.items[roomIdx]
  if (side != 0 and side != 1) or r[].isEnded(): return false
  r.resigned = side
  r.lastActive = now
  true

# Returns true when both players agreed and the board reset with swapped sides.
proc voteRematch*(pool: var RoomPool, roomIdx: int, side: int, now: int64): bool =
  if roomIdx < 0 or roomIdx >= MaxRooms or not pool.items[roomIdx].active: return false
  var r = addr pool.items[roomIdx]
  if (side != 0 and side != 1) or not r[].isEnded(): return false
  r.rematch[side] = true
  r.lastActive = now
  if r.rematch[0] and r.rematch[1]:
    let c0 = r.seatConn[0]; r.seatConn[0] = r.seatConn[1]; r.seatConn[1] = c0
    let t0 = r.tokens[0]; r.tokens[0] = r.tokens[1]; r.tokens[1] = t0
    r.seatClaimed = [true, true]
    r.rematch = [false, false]
    r.resigned = -1
    r.moveCount = 0
    c2Start(addr r.game, addr c2Maps[r.mapIndex])
    return true
  false

proc sweepRooms*(pool: var RoomPool, now: int64): bool =
  var changed = false
  for i in 0 ..< MaxRooms:
    var r = addr pool.items[i]
    if r.active and r.viewers == 0 and (now - r.lastActive) >= IdleTimeoutSec:
      if r.isPublic: changed = true
      r.active = false
      r.seatConn = [-1, -1]
  changed

# --- JSON serialization ---

proc writeRoomsJson*[N: static int](pool: RoomPool, b: var Buf[N]) =
  b.clear()
  b.add("{\"t\":\"rooms\",\"items\":[")
  var first = true
  for i in 0 ..< MaxRooms:
    let r = unsafeAddr pool.items[i]
    if not r.active or not r.isPublic: continue
    if not first: b.add(',')
    first = false
    b.add("{\"code\":")
    b.addJsonStr(r.code)
    b.add(",\"map\":")
    b.addJsonCstr(c2Maps[r.mapIndex].name)
    b.add(",\"players\":")
    b.addInt(playerCount(r[]))
    b.add(",\"ended\":")
    b.addBool(isEnded(r[]))
    b.add('}')
  b.add("]}")

proc writeMovesArray[N: static int](r: Room, b: var Buf[N]) =
  b.add('[')
  for i in 0 ..< r.moveCount:
    if i > 0: b.add(',')
    b.add('[')
    b.addInt(r.moves[i].`from`)
    b.add(',')
    b.addInt(r.moves[i].to)
    b.add(']')
  b.add(']')

proc writeJoinedJson*[N: static int](r: Room, side: int, b: var Buf[N]) =
  b.clear()
  b.add("{\"t\":\"joined\",\"code\":")
  b.addJsonStr(r.code)
  b.add(",\"map\":")
  b.addJsonCstr(c2Maps[r.mapIndex].name)
  b.add(",\"pub\":")
  b.addBool(r.isPublic)
  b.add(",\"side\":")
  b.addInt(side)
  b.add(",\"token\":")
  if side == 0 or side == 1: b.addJsonStr(r.tokens[side]) else: b.add("\"\"")
  b.add(",\"seats\":[")
  b.addBool(r.seatConn[0] >= 0)
  b.add(',')
  b.addBool(r.seatConn[1] >= 0)
  b.add("],\"claimed\":[")
  b.addBool(r.seatClaimed[0])
  b.add(',')
  b.addBool(r.seatClaimed[1])
  b.add("],\"moves\":")
  r.writeMovesArray(b)
  b.add(",\"resigned\":")
  b.addInt(r.resigned)
  b.add(",\"rematch\":[")
  b.addBool(r.rematch[0])
  b.add(',')
  b.addBool(r.rematch[1])
  b.add("]}")

proc writeStateJson*[N: static int](r: Room, b: var Buf[N]) =
  b.clear()
  b.add("{\"t\":\"state\",\"seats\":[")
  b.addBool(r.seatConn[0] >= 0)
  b.add(',')
  b.addBool(r.seatConn[1] >= 0)
  b.add("],\"claimed\":[")
  b.addBool(r.seatClaimed[0])
  b.add(',')
  b.addBool(r.seatClaimed[1])
  b.add("],\"moves\":")
  r.writeMovesArray(b)
  b.add(",\"resigned\":")
  b.addInt(r.resigned)
  b.add(",\"rematch\":[")
  b.addBool(r.rematch[0])
  b.add(',')
  b.addBool(r.rematch[1])
  b.add("]}")
