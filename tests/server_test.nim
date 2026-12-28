# Requirement tests for server room logic, move validation, and WebSocket handshake.
import ../src/server/[buf, rules, rooms]

var failures = 0

proc expect(ok: bool, msg: cstring) =
  if ok: return
  echo "FAIL ", msg
  inc failures

proc contains(haystack: openArray[char], needle: openArray[char]): bool =
  if needle.len == 0: return true
  if needle.len > haystack.len: return false
  for i in 0 .. haystack.len - needle.len:
    if eqAscii(haystack.toOpenArray(i, i + needle.len - 1), needle):
      return true
  false

proc testWsHandshake() =
  # RFC 6455 section 4.2.2 test vector.
  const input = "dGhlIHNhbXBsZSBub25jZQ==258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
  let accept = base64Encode20(sha1(input))
  expect(eqAscii(accept, "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="), "WebSocket accept key matches RFC 6455")

proc testLobbyAndPrivateRooms() =
  var pool: RoomPool
  pool.initPool(12345'u64)
  var side = -1
  let pubIdx = pool.createRoom(0, true, 0, 10, 1000, side)
  expect(pubIdx >= 0 and side == 0, "creating a public room assigns requested side")

  let privIdx = pool.createRoom(1, false, 1, 11, 1000, side)
  expect(privIdx >= 0 and side == 1, "creating a private room assigns requested side")

  var b: Buf[4096]
  pool.writeRoomsJson(b)
  expect(contains(b.data.toOpenArray(0, b.len - 1), pool.items[pubIdx].code), "public room appears in lobby list")
  expect(not contains(b.data.toOpenArray(0, b.len - 1), pool.items[privIdx].code), "private room is hidden from lobby list")

  # Lowercase lookup of private room code still finds it.
  var lowerCode: array[CodeLen, char]
  for i in 0 ..< CodeLen:
    let c = pool.items[privIdx].code[i]
    lowerCode[i] = if c >= 'A' and c <= 'Z': char(ord(c) + 32) else: c
  expect(pool.findRoom(lowerCode) == privIdx, "room code lookup is case-insensitive")

proc testSeatsReconnectAndMoves() =
  var pool: RoomPool
  pool.initPool(999'u64)
  var s0, s1, s2, sRe = -1
  let rIdx = pool.createRoom(0, true, 0, 1, 1000, s0)
  expect(s0 == 0, "creator gets white seat")
  let tokWhite = pool.items[rIdx].tokens[0]

  expect(pool.joinRoom(rIdx, "", 2, 1001, s1) and s1 == 1, "second player takes open black seat")
  expect(pool.joinRoom(rIdx, "", 3, 1002, s2) and s2 == -1, "third client joins as spectator")

  pool.leaveRoom(rIdx, 1, 1003)
  expect(pool.items[rIdx].seatConn[0] == -1, "leaving clears active connection")
  expect(pool.joinRoom(rIdx, tokWhite, 4, 1004, sRe) and sRe == 0, "seat token reclaims white seat on reconnect")

  # Quarry: white pawn at (0, 10) -> cell 120 moves to (0, 9) -> cell 108.
  expect(not pool.playMove(rIdx, 1, 120, 108, 1005), "black cannot move on white turn")
  expect(not pool.playMove(rIdx, 0, 120, 0, 1005), "illegal move is rejected by C rules")
  expect(pool.playMove(rIdx, 0, 120, 108, 1005), "legal move succeeds and updates room")
  expect(pool.items[rIdx].moveCount == 1, "move history records played move")

proc testResignRematchAndSweep() =
  var pool: RoomPool
  pool.initPool(777'u64)
  var s0, s1 = -1
  let rIdx = pool.createRoom(0, true, 0, 10, 1000, s0)
  discard pool.joinRoom(rIdx, "", 20, 1001, s1)

  expect(not pool.voteRematch(rIdx, 0, 1002), "cannot vote rematch before game ends")
  expect(pool.resignGame(rIdx, 0, 1003), "seated player can resign")
  expect(not pool.playMove(rIdx, 1, 16, 28, 1004), "no moves allowed after resign")

  expect(not pool.voteRematch(rIdx, 0, 1005), "one rematch vote waits for opponent")
  expect(pool.voteRematch(rIdx, 1, 1006), "second rematch vote resets room")
  expect(pool.items[rIdx].resigned == -1 and pool.items[rIdx].moveCount == 0, "rematch clears board and resign state")
  expect(pool.items[rIdx].seatConn[0] == 20 and pool.items[rIdx].seatConn[1] == 10, "rematch swaps player sides")

  pool.leaveRoom(rIdx, 10, 1010)
  pool.leaveRoom(rIdx, 20, 1010)
  expect(not pool.sweepRooms(1010 + IdleTimeoutSec - 1), "room stays active before idle timeout")
  expect(pool.sweepRooms(1010 + IdleTimeoutSec), "empty room expires after idle timeout")
  expect(not pool.items[rIdx].active, "expired room slot is freed")

testWsHandshake()
testLobbyAndPrivateRooms()
testSeatsReconnectAndMoves()
testResignRematchAndSweep()

if failures == 0:
  echo "all server tests hold"
else:
  quit(1)
