# Fixed-size buffer, JSON helpers, SHA-1, and Base64 with zero heap allocation.

type
  Slice* = object
    data*: ptr UncheckedArray[char]
    len*: int

  Buf*[N: static int] = object
    data*: array[N, char]
    len*: int
    overflow*: bool

proc clear*[N: static int](b: var Buf[N]) =
  b.len = 0
  b.overflow = false

proc add*[N: static int](b: var Buf[N], c: char) =
  if b.len < N:
    b.data[b.len] = c
    inc b.len
  else:
    b.overflow = true

proc add*[N: static int](b: var Buf[N], s: openArray[char]) =
  if b.len + s.len > N:
    b.overflow = true
    return
  for i in 0 ..< s.len:
    b.data[b.len + i] = s[i]
  b.len += s.len

proc addCstr*[N: static int](b: var Buf[N], s: cstring) =
  if s == nil: return
  var i = 0
  while s[i] != '\0':
    b.add(s[i])
    inc i

proc addInt*[N: static int](b: var Buf[N], v: int64) =
  var n = v
  if n < 0:
    b.add('-')
    n = -n
  var tmp: array[24, char]
  var k = 0
  if n == 0:
    tmp[0] = '0'
    k = 1
  else:
    while n > 0:
      tmp[k] = char(ord('0') + (n mod 10))
      n = n div 10
      inc k
  while k > 0:
    dec k
    b.add(tmp[k])

proc addBool*[N: static int](b: var Buf[N], v: bool) =
  if v: b.add("true") else: b.add("false")

proc addJsonStr*[N: static int](b: var Buf[N], s: openArray[char]) =
  b.add('"')
  for c in s:
    if c == '"' or c == '\\': b.add('\\')
    if ord(c) >= 32: b.add(c)
  b.add('"')

proc addJsonCstr*[N: static int](b: var Buf[N], s: cstring) =
  b.add('"')
  if s != nil:
    var i = 0
    while s[i] != '\0':
      let c = s[i]
      if c == '"' or c == '\\': b.add('\\')
      if ord(c) >= 32: b.add(c)
      inc i
  b.add('"')

proc eqAscii*(a: openArray[char], b: cstring): bool =
  var i = 0
  while i < a.len and b[i] != '\0':
    if a[i] != b[i]: return false
    inc i
  i == a.len and b[i] == '\0'

proc eqAscii*(a, b: openArray[char]): bool =
  if a.len != b.len: return false
  for i in 0 ..< a.len:
    if a[i] != b[i]: return false
  true

proc eqCaseInsensitive*(a: openArray[char], b: openArray[char]): bool =
  if a.len != b.len: return false
  for i in 0 ..< a.len:
    var ca = a[i]
    var cb = b[i]
    if ca >= 'A' and ca <= 'Z': ca = char(ord(ca) + 32)
    if cb >= 'A' and cb <= 'Z': cb = char(ord(cb) + 32)
    if ca != cb: return false
  true

# --- Minimal flat JSON field extractors ---

proc findJsonVal(msg: openArray[char], key: openArray[char]): int =
  var i = 0
  while i < msg.len:
    if msg[i] == '"':
      let start = i + 1
      inc i
      while i < msg.len and msg[i] != '"':
        if msg[i] == '\\' and i + 1 < msg.len: inc i
        inc i
      let keyLen = i - start
      if i < msg.len: inc i
      while i < msg.len and (msg[i] == ' ' or msg[i] == '\t'): inc i
      if i < msg.len and msg[i] == ':':
        inc i
        while i < msg.len and (msg[i] == ' ' or msg[i] == '\t'): inc i
        if keyLen == key.len and eqAscii(msg.toOpenArray(start, start + keyLen - 1), key):
          return i
    else:
      inc i
  -1

proc jsonStr*(msg: openArray[char], key: openArray[char], dst: var openArray[char], outLen: var int): bool =
  outLen = 0
  let p = findJsonVal(msg, key)
  if p < 0 or p >= msg.len or msg[p] != '"': return false
  var i = p + 1
  while i < msg.len and msg[i] != '"':
    if msg[i] == '\\' and i + 1 < msg.len: inc i
    if outLen < dst.len:
      dst[outLen] = msg[i]
      inc outLen
    inc i
  i < msg.len and msg[i] == '"'

proc jsonInt*(msg: openArray[char], key: openArray[char], val: var int): bool =
  let p = findJsonVal(msg, key)
  if p < 0 or p >= msg.len: return false
  var i = p
  var neg = false
  if msg[i] == '-':
    neg = true
    inc i
  if i >= msg.len or msg[i] < '0' or msg[i] > '9': return false
  var acc = 0
  while i < msg.len and msg[i] >= '0' and msg[i] <= '9':
    if acc > 1_000_000: return false
    acc = acc * 10 + (ord(msg[i]) - ord('0'))
    inc i
  val = if neg: -acc else: acc
  true

proc jsonBool*(msg: openArray[char], key: openArray[char], val: var bool): bool =
  let p = findJsonVal(msg, key)
  if p < 0: return false
  if p + 4 <= msg.len and eqAscii(msg.toOpenArray(p, p + 3), "true"):
    val = true
    return true
  if p + 5 <= msg.len and eqAscii(msg.toOpenArray(p, p + 4), "false"):
    val = false
    return true
  false

# --- SHA-1 and Base64 for WebSocket handshake ---

proc rol32(x: uint32, n: uint32): uint32 {.inline.} =
  (x shl n) or (x shr (32'u32 - n))

proc sha1*(src: openArray[char]): array[20, uint8] =
  var h0 = 0x67452301'u32
  var h1 = 0xEFCDAB89'u32
  var h2 = 0x98BADCFE'u32
  var h3 = 0x10325476'u32
  var h4 = 0xC3D2E1F0'u32

  var padded: array[128, uint8] # WS key + GUID is 60 bytes; 128 covers up to 119 bytes.
  let n = src.len
  for i in 0 ..< n: padded[i] = uint8(src[i])
  padded[n] = 0x80'u8
  let total = if n + 9 <= 64: 64 else: 128
  let bits = uint64(n) * 8'u64
  for i in 0 ..< 8:
    padded[total - 1 - i] = uint8((bits shr (i * 8)) and 0xFF'u64)

  var w: array[80, uint32]
  var off = 0
  while off < total:
    for i in 0 ..< 16:
      let j = off + i * 4
      w[i] = (uint32(padded[j]) shl 24) or (uint32(padded[j + 1]) shl 16) or
             (uint32(padded[j + 2]) shl 8) or uint32(padded[j + 3])
    for i in 16 ..< 80:
      w[i] = rol32(w[i - 3] xor w[i - 8] xor w[i - 14] xor w[i - 16], 1)
    var a = h0; var b = h1; var c = h2; var d = h3; var e = h4
    for i in 0 ..< 80:
      var f, k: uint32
      if i < 20:
        f = (b and c) or ((not b) and d); k = 0x5A827999'u32
      elif i < 40:
        f = b xor c xor d; k = 0x6ED9EBA1'u32
      elif i < 60:
        f = (b and c) or (b and d) or (c and d); k = 0x8F1BBCDC'u32
      else:
        f = b xor c xor d; k = 0xCA62C1D6'u32
      let tmp = rol32(a, 5) + f + e + k + w[i]
      e = d; d = c; c = rol32(b, 30); b = a; a = tmp
    h0 += a; h1 += b; h2 += c; h3 += d; h4 += e
    off += 64

  let hs = [h0, h1, h2, h3, h4]
  for i in 0 ..< 5:
    result[i * 4 + 0] = uint8((hs[i] shr 24) and 0xFF'u32)
    result[i * 4 + 1] = uint8((hs[i] shr 16) and 0xFF'u32)
    result[i * 4 + 2] = uint8((hs[i] shr 8) and 0xFF'u32)
    result[i * 4 + 3] = uint8(hs[i] and 0xFF'u32)

proc base64Encode20*(src: array[20, uint8]): array[28, char] =
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  var o = 0
  var i = 0
  while i < 18:
    let v = (uint32(src[i]) shl 16) or (uint32(src[i + 1]) shl 8) or uint32(src[i + 2])
    result[o + 0] = alpha[(v shr 18) and 63]
    result[o + 1] = alpha[(v shr 12) and 63]
    result[o + 2] = alpha[(v shr 6) and 63]
    result[o + 3] = alpha[v and 63]
    i += 3; o += 4
  let v = (uint32(src[18]) shl 16) or (uint32(src[19]) shl 8)
  result[24] = alpha[(v shr 18) and 63]
  result[25] = alpha[(v shr 12) and 63]
  result[26] = alpha[(v shr 6) and 63]
  result[27] = '='
