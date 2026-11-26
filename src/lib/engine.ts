/**
 * Bentley's search engine for Nine Men's Morris.
 *
 * Board: one 24-bit mask per side, pieces in hand, side to move. A move is one
 * whole turn: a placement, slide or fly, plus the removal when it closes a mill,
 * packed into an int as (from + 1) | (to + 1) << 5 | (remove + 1) << 10.
 * A removal-only move (to = -1) is used when the game hands over a position in
 * which a mill has just been closed and the piece to remove is still to choose.
 *
 * Search: iterative deepening negamax with principal variation search, a
 * Zobrist transposition table in typed arrays, TT move, mill-closing and
 * mill-blocking moves first, killer and history ordering, late move reductions
 * for quiet moves, and a capture-only quiescence search.
 *
 * Rules mirror morrisRules.ts exactly: a mill closes when the moved or placed
 * piece completes a line; pieces in mills are protected unless every opponent
 * piece is in a mill; game over is only checked once both hands are empty; then
 * the side to move loses with two pieces or no legal move, and the game is
 * drawn by threefold repetition (positions since the last capture) or once 100
 * moves are played and the last 20 had no capture.
 */

import type { GameState, NodeId, ValidMove } from '@/types/morris.types'
import { NODES, MILL_PATTERNS } from './boardLayout'

// ---------------------------------------------------------------------------
// Tables

const N = 24
const FULL = (1 << N) - 1
export const NODE_IDS: NodeId[] = NODES.map(n => n.id)
const INDEX = new Map<NodeId, number>(NODE_IDS.map((id, i) => [id, i]))

const ADJ = new Int32Array(N)
NODES.forEach((n, i) => {
  for (const a of n.adjacent) ADJ[i] |= 1 << INDEX.get(a)!
})

const MILLS = new Int32Array(MILL_PATTERNS.length)
MILL_PATTERNS.forEach((p, m) => {
  for (const id of p) MILLS[m] |= 1 << INDEX.get(id)!
})
// Every point lies on exactly two lines
const NODE_MILL_A = new Int32Array(N)
const NODE_MILL_B = new Int32Array(N)
for (let i = 0; i < N; i++) {
  const lines: number[] = []
  for (let m = 0; m < MILLS.length; m++) if (MILLS[m] & (1 << i)) lines.push(MILLS[m])
  NODE_MILL_A[i] = lines[0]
  NODE_MILL_B[i] = lines[1]
}
const DEGREE = new Int32Array(N)
for (let i = 0; i < N; i++) DEGREE[i] = popcount(ADJ[i])

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24)
}

function lowBit(x: number): number {
  return 31 - Math.clz32(x & -x)
}

/** Points adjacent to any piece of the mask */
function reach(mask: number): number {
  let r = 0
  while (mask) {
    const i = lowBit(mask)
    mask &= mask - 1
    r |= ADJ[i]
  }
  return r
}

/** Points of `mask` that belong to a completed line of `mask` */
function inMills(mask: number): number {
  let r = 0
  for (let m = 0; m < MILLS.length; m++) if ((mask & MILLS[m]) === MILLS[m]) r |= MILLS[m]
  return r
}

function closesMill(own: number, to: number): boolean {
  const a = NODE_MILL_A[to]
  const b = NODE_MILL_B[to]
  return (own & a) === a || (own & b) === b
}

// ---------------------------------------------------------------------------
// Zobrist keys (two 32-bit halves)

let seed = 0x9e3779b9 | 0
function rnd32(): number {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  return seed | 0
}
function keys(n: number): [Int32Array, Int32Array] {
  const lo = new Int32Array(n)
  const hi = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    lo[i] = rnd32()
    hi[i] = rnd32()
  }
  return [lo, hi]
}
const [ZP_LO, ZP_HI] = keys(2 * N) // piece[side * 24 + point]
const [ZH_LO, ZH_HI] = keys(2 * 10) // hand[side * 10 + count]
const [ZS_LO, ZS_HI] = keys(1) // side to move is player 2
const [ZC_LO, ZC_HI] = keys(21) // moves since capture, capped (TT key only)
const [ZM_LO, ZM_HI] = keys(22) // move number bucket near the move limit (TT key only)

// ---------------------------------------------------------------------------
// Scores

const WIN = 1_000_000
const INF = 1_000_000_000
const MATE_BOUND = WIN - 10_000
const MAX_PLY = 96
const MAX_MOVES = 512
const QS_DEPTH = 6
const FUTILITY = 150

const MOVE_LIMIT = 100 // checkGameOver: 100 moves...
const NO_CAPTURE_LIMIT = 20 // ...and none of the last 20 captured

// ---------------------------------------------------------------------------
// Position

const bb = new Int32Array(2)
const hand = new Int32Array(2)
const cnt = new Int32Array(2)
let stm = 0
let gamePly = 0
let sinceCap = 0
let hLo = 0
let hHi = 0

// Positions since the last irreversible move, for repetition
const HIST = 2048
const histLo = new Int32Array(HIST)
const histHi = new Int32Array(HIST)
let histLen = 0
let irrev = 0

const uSince = new Int32Array(MAX_PLY + QS_DEPTH + 4)
const uLo = new Int32Array(MAX_PLY + QS_DEPTH + 4)
const uHi = new Int32Array(MAX_PLY + QS_DEPTH + 4)
const uIrrev = new Int32Array(MAX_PLY + QS_DEPTH + 4)

function encode(from: number, to: number, rem: number): number {
  return (from + 1) | ((to + 1) << 5) | ((rem + 1) << 10)
}
const mFrom = (c: number) => (c & 31) - 1
const mTo = (c: number) => ((c >> 5) & 31) - 1
const mRem = (c: number) => ((c >> 10) & 31) - 1

function makeMove(c: number, ply: number): void {
  uSince[ply] = sinceCap
  uLo[ply] = hLo
  uHi[ply] = hHi
  uIrrev[ply] = irrev
  const from = mFrom(c)
  const to = mTo(c)
  const rem = mRem(c)
  const s = stm
  const o = s ^ 1
  let irreversible = false
  if (to >= 0) {
    if (from >= 0) {
      bb[s] ^= (1 << from) | (1 << to)
      hLo ^= ZP_LO[s * N + from] ^ ZP_LO[s * N + to]
      hHi ^= ZP_HI[s * N + from] ^ ZP_HI[s * N + to]
    } else {
      bb[s] |= 1 << to
      const h = hand[s]
      hLo ^= ZP_LO[s * N + to] ^ ZH_LO[s * 10 + h] ^ ZH_LO[s * 10 + h - 1]
      hHi ^= ZP_HI[s * N + to] ^ ZH_HI[s * 10 + h] ^ ZH_HI[s * 10 + h - 1]
      hand[s] = h - 1
      cnt[s]++
      irreversible = true
    }
    gamePly++
  }
  if (rem >= 0) {
    bb[o] &= ~(1 << rem)
    cnt[o]--
    hLo ^= ZP_LO[o * N + rem]
    hHi ^= ZP_HI[o * N + rem]
    sinceCap = 0
    irreversible = true
  } else {
    sinceCap++
  }
  stm = o
  hLo ^= ZS_LO[0]
  hHi ^= ZS_HI[0]
  if (irreversible) irrev = histLen
  histLo[histLen] = hLo
  histHi[histLen] = hHi
  histLen++
}

function unmakeMove(c: number, ply: number): void {
  histLen--
  const from = mFrom(c)
  const to = mTo(c)
  const rem = mRem(c)
  const o = stm
  const s = o ^ 1
  stm = s
  if (rem >= 0) {
    bb[o] |= 1 << rem
    cnt[o]++
  }
  if (to >= 0) {
    if (from >= 0) {
      bb[s] ^= (1 << from) | (1 << to)
    } else {
      bb[s] &= ~(1 << to)
      hand[s]++
      cnt[s]--
    }
    gamePly--
  }
  sinceCap = uSince[ply]
  hLo = uLo[ply]
  hHi = uHi[ply]
  irrev = uIrrev[ply]
}

function isRepetition(): boolean {
  const lo = hLo
  const hi = hHi
  for (let i = histLen - 3; i >= irrev; i -= 2) {
    if (histLo[i] === lo && histHi[i] === hi) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// Move generation

const moveBuf = new Int32Array((MAX_PLY + QS_DEPTH + 4) * MAX_MOVES)
const scoreBuf = new Int32Array((MAX_PLY + QS_DEPTH + 4) * MAX_MOVES)

/** Opponent pieces a mill may take: those outside mills, or any if all are in mills */
function removableMask(opp: number): number {
  const free = opp & ~inMills(opp)
  return free !== 0 ? free : opp
}

function pushMove(base: number, n: number, from: number, to: number, newOwn: number, rm: number, capturesOnly: boolean): number {
  if (rm !== 0 && closesMill(newOwn, to)) {
    let r = rm
    while (r) {
      const x = lowBit(r)
      r &= r - 1
      moveBuf[base + n++] = encode(from, to, x)
    }
  } else if (!capturesOnly) {
    moveBuf[base + n++] = encode(from, to, -1)
  }
  return n
}

/**
 * Writes the side to move's moves at `base`; returns the count.
 * With `capturesOnly`, only moves that close a mill and take a piece.
 */
function generate(base: number, capturesOnly: boolean): number {
  const s = stm
  const own = bb[s]
  const opp = bb[s ^ 1]
  const empty = FULL & ~(own | opp)
  const rm = opp !== 0 ? removableMask(opp) : 0
  let n = 0

  if (hand[s] > 0) {
    let e = empty
    while (e) {
      const to = lowBit(e)
      e &= e - 1
      n = pushMove(base, n, -1, to, own | (1 << to), rm, capturesOnly)
    }
  } else if (cnt[s] <= 3) {
    let p = own
    while (p) {
      const from = lowBit(p)
      p &= p - 1
      let e = empty
      while (e) {
        const to = lowBit(e)
        e &= e - 1
        n = pushMove(base, n, from, to, own ^ (1 << from) ^ (1 << to), rm, capturesOnly)
      }
    }
  } else {
    let p = own
    while (p) {
      const from = lowBit(p)
      p &= p - 1
      let e = ADJ[from] & empty
      while (e) {
        const to = lowBit(e)
        e &= e - 1
        n = pushMove(base, n, from, to, own ^ (1 << from) ^ (1 << to), rm, capturesOnly)
      }
    }
  }
  return n
}

// ---------------------------------------------------------------------------
// Evaluation (side to move's view; 100 = one piece)

function evalSide(x: number, empty: number, toMove: boolean, placingPhase: boolean): number {
  const y = x ^ 1
  const own = bb[x]
  const opp = bb[y]
  const placingX = hand[x] > 0
  const flyingX = !placingX && cnt[x] === 3
  const placingY = hand[y] > 0
  const flyingY = !placingY && cnt[y] === 3

  let v = 100 * (cnt[x] + hand[x])
  let closed = 0
  let twos = 0
  let closable = 0
  let unblockable = 0
  let running = 0
  let reclosable = 0
  let threatPoints = 0

  for (let m = 0; m < MILLS.length; m++) {
    const line = MILLS[m]
    if (opp & line) continue
    const a = own & line
    if (a === line) {
      closed++
      if (!placingX && !flyingX) {
        // A mill piece that can step out and back recloses the mill
        let p = a
        while (p) {
          const i = lowBit(p)
          p &= p - 1
          let f = ADJ[i] & empty & ~line
          if (!f) continue
          let blockedBack = flyingY || (ADJ[i] & opp) !== 0
          while (f) {
            const t = lowBit(f)
            f &= f - 1
            const ra = NODE_MILL_A[t] & ~(1 << t)
            const rb = NODE_MILL_B[t] & ~(1 << t)
            if (
              (!(ra & (1 << i)) && (own & ra) === ra) ||
              (!(rb & (1 << i)) && (own & rb) === rb)
            ) {
              running++
              blockedBack = true // counted as running, not again as reclosable
              break
            }
          }
          if (!blockedBack) reclosable++
        }
      }
    } else if (a !== 0 && (a & (a - 1)) !== 0) {
      // Two in a line with the third point empty
      twos++
      const e = lowBit(line & ~a)
      const canClose = placingX || flyingX || (ADJ[e] & own & ~line) !== 0
      if (canClose) {
        closable++
        threatPoints |= 1 << e
        const canBlock = placingY || flyingY || (ADJ[e] & opp) !== 0
        if (!canBlock) unblockable++
      }
    }
  }

  if (placingPhase) {
    v += 18 * closed + 12 * twos + 6 * closable
    let p = own
    let mob = 0
    let stuck = 0
    while (p) {
      const i = lowBit(p)
      p &= p - 1
      v += DEGREE[i] === 4 ? 5 : DEGREE[i] === 3 ? 2 : 0
      const f = popcount(ADJ[i] & empty)
      mob += f
      if (f === 0) stuck++
    }
    v += 2 * mob - 4 * stuck
    if (!toMove && popcount(threatPoints) >= 2) v += 30
  } else if (flyingX) {
    v += 10 * closed + 20 * twos
    if (!toMove) {
      const t = popcount(threatPoints)
      if (t >= 2) v += 60
      else if (t === 1 && !placingY && !flyingY) v += unblockable ? 40 : 0
    }
  } else {
    v += 12 * closed + 20 * closable + 30 * unblockable + 60 * running + 15 * reclosable
    let p = own
    let mob = 0
    let stuck = 0
    while (p) {
      const i = lowBit(p)
      p &= p - 1
      const f = popcount(ADJ[i] & empty)
      mob += f
      if (f === 0) stuck++
    }
    v += 4 * mob - 8 * stuck
    if (!toMove && (unblockable > 0 || running > 0)) v += 40
    // Against a flier only a double threat gets through: the flier blocks one point a move
    if (flyingY && !toMove) {
      const t = popcount(threatPoints)
      if (t >= 2) v += 150
    }
    if (flyingY) v += 15 * twos
  }
  return v
}

function evaluate(): number {
  const empty = FULL & ~(bb[0] | bb[1])
  const placingPhase = hand[0] > 0 || hand[1] > 0
  let v = evalSide(stm, empty, true, placingPhase) - evalSide(stm ^ 1, empty, false, placingPhase)
  // The move limit draws the game unless the side ahead keeps capturing: shrink the
  // advantage as the draw nears so the search prefers captures that reset the count
  if (!placingPhase) {
    const left = Math.max(MOVE_LIMIT - gamePly, NO_CAPTURE_LIMIT - sinceCap)
    if (left < 30) v = Math.trunc((v * (left + 10)) / 40)
  }
  return v + 5
}

// ---------------------------------------------------------------------------
// Transposition table

const TT_BITS = 19
const TT_SIZE = 1 << TT_BITS
const TT_MASK = TT_SIZE - 1
let ttKey: Int32Array | null = null
let ttMove: Int32Array
let ttScore: Int32Array
let ttDepth: Int8Array
let ttFlag: Uint8Array // 0 empty, 1 exact, 2 lower, 3 upper; high bits age
let ttAge = 0

function ttInit(): void {
  if (ttKey) return
  ttKey = new Int32Array(TT_SIZE)
  ttMove = new Int32Array(TT_SIZE)
  ttScore = new Int32Array(TT_SIZE)
  ttDepth = new Int8Array(TT_SIZE)
  ttFlag = new Uint8Array(TT_SIZE)
}

function ttClear(): void {
  ttInit()
  ttKey!.fill(0)
  ttFlag.fill(0)
}

function keyLo(): number {
  const c = sinceCap < 20 ? sinceCap : 20
  const m = gamePly <= 80 ? 0 : gamePly >= 101 ? 21 : gamePly - 80
  return hLo ^ ZC_LO[c] ^ ZM_LO[m]
}
function keyHi(): number {
  const c = sinceCap < 20 ? sinceCap : 20
  const m = gamePly <= 80 ? 0 : gamePly >= 101 ? 21 : gamePly - 80
  return hHi ^ ZC_HI[c] ^ ZM_HI[m]
}

function toTT(score: number, ply: number): number {
  if (score > MATE_BOUND) return score + ply
  if (score < -MATE_BOUND) return score - ply
  return score
}
function fromTT(score: number, ply: number): number {
  if (score > MATE_BOUND) return score - ply
  if (score < -MATE_BOUND) return score + ply
  return score
}

function ttStore(lo: number, hi: number, depth: number, flag: number, score: number, move: number, ply: number): void {
  const i = lo & TT_MASK
  const f = ttFlag[i]
  if (f !== 0 && (f >> 2) === ttAge && ttDepth[i] > depth && ttKey![i] !== hi) return
  ttKey![i] = hi
  ttMove[i] = move
  ttScore[i] = toTT(score, ply)
  ttDepth[i] = depth
  ttFlag[i] = flag | (ttAge << 2)
}

// ---------------------------------------------------------------------------
// Search

// Thrown to unwind the search when the deadline passes; compared by identity
const TIMEOUT = Symbol('search timeout')

let nodes = 0
let deadline = Infinity
let canStop = false
const killer1 = new Int32Array(MAX_PLY + QS_DEPTH + 4)
const killer2 = new Int32Array(MAX_PLY + QS_DEPTH + 4)
const history = new Int32Array(2 * 25 * 25)

function checkTime(): void {
  if (canStop && Date.now() > deadline) throw TIMEOUT
}

/** Loss for the side to move if the game is already decided, draw 0, or null to play on */
function terminal(ply: number, repetition: boolean): number | null {
  if (hand[0] > 0 || hand[1] > 0) return null
  const s = stm
  if (cnt[s] <= 2) return -(WIN - ply)
  const empty = FULL & ~(bb[0] | bb[1])
  if (cnt[s] > 3 && (reach(bb[s]) & empty) === 0) return -(WIN - ply)
  if (repetition && isRepetition()) return 0
  if (gamePly >= MOVE_LIMIT && sinceCap >= NO_CAPTURE_LIMIT) return 0
  return null
}

/** Ordering scores: captures (by what is taken), blocks, mill openings, killers, history */
function scoreMoves(base: number, n: number, ttm: number, ply: number): void {
  const s = stm
  const own = bb[s]
  const opp = bb[s ^ 1]
  const empty = FULL & ~(own | opp)
  // Opponent's open-two points (to block) and the pieces that make them (good to take)
  let oppThreat = 0
  let oppTwoPieces = 0
  let ownThreat = 0
  for (let m = 0; m < MILLS.length; m++) {
    const line = MILLS[m]
    const a = opp & line
    if (!(own & line) && a !== 0 && (a & (a - 1)) !== 0 && a !== line) {
      oppThreat |= line & ~a
      oppTwoPieces |= a
    }
    const b = own & line
    if (!(opp & line) && b !== 0 && (b & (b - 1)) !== 0 && b !== line) ownThreat |= line & ~b
  }
  const ownMills = inMills(own)
  const blockers = reach(ownThreat) & opp
  const k1 = killer1[ply]
  const k2 = killer2[ply]
  for (let i = 0; i < n; i++) {
    const c = moveBuf[base + i]
    let sc: number
    if (c === ttm) sc = 1 << 30
    else {
      const from = mFrom(c)
      const to = mTo(c)
      const rem = mRem(c)
      if (rem >= 0) {
        const rb = 1 << rem
        sc = 100_000_000 + ((oppTwoPieces & rb) ? 400 : 0) + ((blockers & rb) ? 300 : 0) + 20 * popcount(ADJ[rem] & empty)
        if (oppThreat & (1 << to)) sc += 200
      } else if (oppThreat & (1 << to)) {
        sc = 50_000_000
      } else if (from >= 0 && (ownMills & (1 << from))) {
        sc = 40_000_000
      } else if (c === k1) sc = 30_000_000
      else if (c === k2) sc = 29_000_000
      else sc = history[(s * 25 + from + 1) * 25 + to]
    }
    scoreBuf[base + i] = sc
  }
}

function pick(base: number, i: number, n: number): number {
  let best = i
  let bs = scoreBuf[base + i]
  for (let j = i + 1; j < n; j++) {
    if (scoreBuf[base + j] > bs) {
      bs = scoreBuf[base + j]
      best = j
    }
  }
  if (best !== i) {
    const tm = moveBuf[base + i]
    moveBuf[base + i] = moveBuf[base + best]
    moveBuf[base + best] = tm
    const ts = scoreBuf[base + i]
    scoreBuf[base + i] = scoreBuf[base + best]
    scoreBuf[base + best] = ts
  }
  return moveBuf[base + i]
}

function qsearch(alpha: number, beta: number, ply: number, qd: number): number {
  if ((++nodes & 1023) === 0) checkTime()
  const t = terminal(ply, true)
  if (t !== null) return t
  const stand = evaluate()
  if (stand >= beta || qd >= QS_DEPTH || ply >= MAX_PLY + QS_DEPTH) return stand
  if (stand > alpha) alpha = stand
  const base = ply * MAX_MOVES
  const n = generate(base, true)
  if (n === 0) return stand
  scoreMoves(base, n, 0, ply)
  let best = stand
  for (let i = 0; i < n; i++) {
    const c = pick(base, i, n)
    makeMove(c, ply)
    const sc = -qsearch(-beta, -alpha, ply + 1, qd + 1)
    unmakeMove(c, ply)
    if (sc > best) {
      best = sc
      if (sc > alpha) {
        alpha = sc
        if (sc >= beta) break
      }
    }
  }
  return best
}

function search(depth: number, alpha: number, beta: number, ply: number): number {
  if ((++nodes & 1023) === 0) checkTime()
  const t = terminal(ply, true)
  if (t !== null) return t
  if (depth <= 0 || ply >= MAX_PLY) return qsearch(alpha, beta, ply, 0)

  // Mate distance pruning
  const mateA = -(WIN - ply)
  const mateB = WIN - ply - 1
  if (alpha < mateA) alpha = mateA
  if (beta > mateB) beta = mateB
  if (alpha >= beta) return alpha

  const lo = keyLo()
  const hi = keyHi()
  const ti = lo & TT_MASK
  let ttm = 0
  const pv = beta - alpha > 1
  if (ttFlag[ti] !== 0 && ttKey![ti] === hi) {
    ttm = ttMove[ti]
    if (!pv && ttDepth[ti] >= depth) {
      const sc = fromTT(ttScore[ti], ply)
      const f = ttFlag[ti] & 3
      if (f === 1 || (f === 2 && sc >= beta) || (f === 3 && sc <= alpha)) return sc
    }
  }

  // Shallow pruning away from the principal variation: a position far above beta
  // at depth 1-2 is cut, and at depth 1 quiet moves cannot lift one far below alpha
  let futile = false
  if (!pv && depth <= 2 && alpha > -MATE_BOUND && beta < MATE_BOUND) {
    const stand = evaluate()
    if (stand - FUTILITY * depth >= beta) return stand
    futile = depth === 1 && stand + FUTILITY <= alpha
  }

  const base = ply * MAX_MOVES
  const n = generate(base, false)
  if (n === 0) return -(WIN - ply)
  scoreMoves(base, n, ttm, ply)

  const s = stm
  const alpha0 = alpha
  let best = -INF
  let bestMove = 0
  for (let i = 0; i < n; i++) {
    const c = pick(base, i, n)
    const quiet = scoreBuf[base + i] < 29_000_000
    if (futile && quiet && i > 0) continue
    makeMove(c, ply)
    let sc: number
    if (i === 0) {
      sc = -search(depth - 1, -beta, -alpha, ply + 1)
    } else {
      let r = 0
      if (depth >= 3 && i >= 3 && quiet && alpha > -MATE_BOUND && alpha < MATE_BOUND) {
        r = 1
        if (depth >= 5 && i >= 6) r = 2
        if (depth >= 8 && i >= 12) r = 3
      }
      sc = -search(depth - 1 - r, -alpha - 1, -alpha, ply + 1)
      if (sc > alpha && r > 0) sc = -search(depth - 1, -alpha - 1, -alpha, ply + 1)
      if (sc > alpha && sc < beta) sc = -search(depth - 1, -beta, -alpha, ply + 1)
    }
    unmakeMove(c, ply)
    if (sc > best) {
      best = sc
      bestMove = c
      if (sc > alpha) {
        alpha = sc
        if (sc >= beta) {
          if (mRem(c) < 0) {
            if (killer1[ply] !== c) {
              killer2[ply] = killer1[ply]
              killer1[ply] = c
            }
            const hidx = (s * 25 + mFrom(c) + 1) * 25 + mTo(c)
            history[hidx] += depth * depth
            if (history[hidx] > 20_000_000) for (let h = 0; h < history.length; h++) history[h] >>= 1
          }
          break
        }
      }
    }
  }
  ttStore(lo, hi, depth, best >= beta ? 2 : best > alpha0 ? 1 : 3, best, bestMove, ply)
  return best
}

// ---------------------------------------------------------------------------
// Boundary with the game's types

function hashPosition(): void {
  hLo = 0
  hHi = 0
  for (let s = 0; s < 2; s++) {
    let p = bb[s]
    while (p) {
      const i = lowBit(p)
      p &= p - 1
      hLo ^= ZP_LO[s * N + i]
      hHi ^= ZP_HI[s * N + i]
    }
    hLo ^= ZH_LO[s * 10 + hand[s]]
    hHi ^= ZH_HI[s * 10 + hand[s]]
  }
  if (stm === 1) {
    hLo ^= ZS_LO[0]
    hHi ^= ZS_HI[0]
  }
}

/** Loads the position; returns true when the side to move must still remove a piece */
function load(state: GameState): boolean {
  bb[0] = 0
  bb[1] = 0
  state.board.forEach((p, id) => {
    const i = INDEX.get(id)
    if (p && i !== undefined) bb[p - 1] |= 1 << i
  })
  cnt[0] = popcount(bb[0])
  cnt[1] = popcount(bb[1])
  hand[0] = state.player1PiecesInHand
  hand[1] = state.player2PiecesInHand
  stm = state.currentPlayer - 1
  gamePly = state.moveHistory.length
  sinceCap = 0
  for (let i = state.moveHistory.length - 1; i >= 0 && state.moveHistory[i].removedPiece === undefined; i--) {
    sinceCap++
  }
  hashPosition()
  histLen = 0
  irrev = 0
  if (state.mustRemovePiece) return true
  if (hand[0] === 0 && hand[1] === 0 && state.positionKeys) {
    for (const key of state.positionKeys.slice(-(HIST - MAX_PLY - 64))) {
      let lo = 0
      let hi = 0
      for (let i = 0; i < N; i++) {
        const ch = key.charCodeAt(i + 1)
        if (ch === 49 || ch === 50) {
          const s = ch - 49
          lo ^= ZP_LO[s * N + i]
          hi ^= ZP_HI[s * N + i]
        }
      }
      lo ^= ZH_LO[0] ^ ZH_LO[10]
      hi ^= ZH_HI[0] ^ ZH_HI[10]
      if (key.charCodeAt(0) === 50) {
        lo ^= ZS_LO[0]
        hi ^= ZS_HI[0]
      }
      histLo[histLen] = lo
      histHi[histLen] = hi
      histLen++
    }
  }
  if (histLen === 0 || histLo[histLen - 1] !== hLo || histHi[histLen - 1] !== hHi) {
    histLo[histLen] = hLo
    histHi[histLen] = hHi
    histLen++
  }
  return false
}

function rootMoves(removing: boolean): number {
  if (!removing) return generate(0, false)
  const opp = bb[stm ^ 1]
  if (opp === 0) return 0
  let r = removableMask(opp)
  let n = 0
  while (r) {
    const x = lowBit(r)
    r &= r - 1
    moveBuf[n++] = encode(-1, -1, x)
  }
  return n
}

export interface EngineMove {
  from: NodeId | null
  to: NodeId | null // null for a removal-only move
  remove: NodeId | null
}

function decode(c: number): EngineMove {
  const f = mFrom(c)
  const t = mTo(c)
  const r = mRem(c)
  return { from: f >= 0 ? NODE_IDS[f] : null, to: t >= 0 ? NODE_IDS[t] : null, remove: r >= 0 ? NODE_IDS[r] : null }
}

/** Every legal whole move in the position, as the engine sees it (used by tests) */
export function engineMoves(state: GameState): EngineMove[] {
  const removing = load(state)
  const n = rootMoves(removing)
  const out: EngineMove[] = []
  for (let i = 0; i < n; i++) out.push(decode(moveBuf[i]))
  return out
}

export interface SearchOptions {
  /** Wall-clock budget in ms (depth 1 always completes) */
  timeMs?: number
  /** Deepest iteration to run */
  maxDepth?: number
  /** Root moves within this many points of the best may be chosen (100 = one piece) */
  margin?: number
  /** Random source for choosing among equal moves */
  random?: () => number
}

export interface SearchResult {
  move: EngineMove
  /** The first step to hand to makeMove: the placement or slide, or the removal */
  step: ValidMove
  score: number
  depth: number
  nodes: number
  ms: number
}

// The removal chosen with the last mill-closing move, so the follow-up request is instant
let pendingRemoval: { key: string; rem: number } | null = null

function positionTag(): string {
  return `${bb[0]},${bb[1]},${stm},${hand[0]},${hand[1]}`
}

/**
 * Searches the position and returns the best whole move, or null when the game
 * is over or the side to move has no legal move.
 */
export function searchBest(state: GameState, opts: SearchOptions = {}): SearchResult | null {
  if (state.status !== 'playing') return null
  const started = Date.now()
  const timeMs = opts.timeMs ?? 700
  const maxDepth = Math.min(opts.maxDepth ?? 64, MAX_PLY - 2)
  const random = opts.random ?? Math.random
  ttInit()
  const removing = load(state)
  const n = rootMoves(removing)
  if (n === 0) return null

  const finish = (c: number, score: number, depth: number): SearchResult => {
    const move = decode(c)
    if (!removing && mRem(c) >= 0) {
      // Remember the removal for the second half of this turn
      const from = mFrom(c)
      const to = mTo(c)
      const s = stm
      if (from >= 0) bb[s] ^= (1 << from) | (1 << to)
      else {
        bb[s] |= 1 << to
        hand[s]--
      }
      pendingRemoval = { key: positionTag(), rem: mRem(c) }
    }
    const step: ValidMove = removing ? { from: null, to: move.remove! } : { from: move.from, to: move.to! }
    return { move, step, score, depth, nodes, ms: Date.now() - started }
  }

  nodes = 0
  if (removing && pendingRemoval && pendingRemoval.key === positionTag()) {
    for (let i = 0; i < n; i++) {
      if (mRem(moveBuf[i]) === pendingRemoval.rem) {
        const c = moveBuf[i]
        pendingRemoval = null
        return finish(c, 0, 0)
      }
    }
  }
  pendingRemoval = null
  if (n === 1) return finish(moveBuf[0], 0, 0)

  ttAge = (ttAge + 1) & 63
  killer1.fill(0)
  killer2.fill(0)
  for (let h = 0; h < history.length; h++) history[h] >>= 3

  const rootList = Array.from(moveBuf.subarray(0, n))
  // Shuffle so that equal moves are tried, and so chosen, in varying order
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const tmp = rootList[i]
    rootList[i] = rootList[j]
    rootList[j] = tmp
  }
  // Mill-closing moves first at depth 1
  rootList.sort((a, b) => (mRem(b) >= 0 ? 1 : 0) - (mRem(a) >= 0 ? 1 : 0))
  const rootScore = new Array<number>(n).fill(-INF)

  let bestMove = rootList[0]
  let bestScore = -INF
  let bestDepth = 0
  let chosen = bestMove
  const baseMargin = opts.margin ?? 0
  deadline = started + timeMs
  canStop = false

  try {
    for (let d = 1; d <= maxDepth; d++) {
      canStop = d > 1
      let best = -INF
      let iterBest = rootList[0]
      const margin = baseMargin
      for (let i = 0; i < n; i++) {
        const c = rootList[i]
        makeMove(c, 0)
        let sc: number
        if (i === 0) {
          sc = -search(d - 1, -INF, INF, 1)
        } else {
          const ta = best - (Math.abs(best) > MATE_BOUND ? 0 : margin) - 1
          sc = -search(d - 1, -ta - 1, -ta, 1)
          if (sc > best) sc = -search(d - 1, -INF, -best, 1)
        }
        unmakeMove(c, 0)
        rootScore[i] = sc
        if (sc > best) {
          best = sc
          iterBest = c
        }
      }
      // Completed iteration: pick among moves within the margin of the best
      bestScore = best
      bestMove = iterBest
      bestDepth = d
      const m = Math.abs(best) > MATE_BOUND ? 0 : margin
      const cands: number[] = []
      for (let i = 0; i < n; i++) if (rootScore[i] >= best - m) cands.push(rootList[i])
      chosen = cands.length > 1 ? cands[Math.floor(random() * cands.length)] : bestMove
      // Best first next time, the rest by score
      const order = rootList.map((c, i) => ({ c, s: c === bestMove ? INF : rootScore[i] }))
      order.sort((a, b) => b.s - a.s)
      for (let i = 0; i < n; i++) {
        rootList[i] = order[i].c
        rootScore[i] = -INF
      }
      if (Math.abs(best) > MATE_BOUND && WIN - Math.abs(best) <= d) break
      if (Date.now() - started > timeMs * 0.6) break
    }
  } catch (e) {
    if (e !== TIMEOUT) throw e
    // The interrupted iteration is discarded; the last complete one stands
  } finally {
    canStop = false
    deadline = Infinity
  }

  // Positions were unmade on the way out; reload so `finish` sees the root
  load(state)
  return finish(chosen, bestScore, bestDepth)
}

/** Clears the transposition table (tests use it for repeatable results) */
export function resetEngine(): void {
  ttClear()
  history.fill(0)
  pendingRemoval = null
}
