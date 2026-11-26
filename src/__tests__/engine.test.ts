import { createInitialGameState, getAllValidMoves, makeMove, isValidMove } from '@/lib/morrisRules'
import { engineMoves, searchBest, resetEngine } from '@/lib/engine'
import { getAIMove } from '@/lib/aiStrategies'
import type { GameState, Player, ValidMove } from '@/types/morris.types'

// Deterministic random source for the fuzz games
function lcg(seed: number) {
  let x = seed >>> 0
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 4294967296
  }
}

function position(
  pieces: Record<string, Player>,
  toMove: Player,
  hand1 = 0,
  hand2 = 0,
  movesPlayed = 30
): GameState {
  const s = createInitialGameState('pvc', 'hard')
  for (const [id, p] of Object.entries(pieces)) s.board.set(id, p)
  const counts = Object.values(pieces)
  s.player1PiecesOnBoard = counts.filter(p => p === 1).length
  s.player2PiecesOnBoard = counts.filter(p => p === 2).length
  s.player1PiecesInHand = hand1
  s.player2PiecesInHand = hand2
  s.currentPlayer = toMove
  // A history long enough to be past placement, with a recent capture
  s.moveHistory = Array.from({ length: movesPlayed }, (_, i) => ({
    from: null,
    to: 'a7',
    player: (i % 2 === 0 ? 1 : 2) as Player,
    formedMill: i === movesPlayed - 1,
    removedPiece: i === movesPlayed - 1 ? 'a7' : undefined,
  }))
  s.validMoves = getAllValidMoves(s)
  return s
}

/** Every whole move by the rules: the step, plus each removal when it closes a mill */
function rulesWholeMoves(s: GameState): string[] {
  const out: string[] = []
  for (const m of getAllValidMoves(s)) {
    if (s.mustRemovePiece) {
      out.push(`-,-,${m.to}`)
      continue
    }
    const next = makeMove(s, m)
    if (next.mustRemovePiece) for (const r of next.validMoves) out.push(`${m.from ?? '-'},${m.to},${r.to}`)
    else out.push(`${m.from ?? '-'},${m.to},-`)
  }
  return out.sort()
}

function randomGames(games: number, seed: number, visit: (s: GameState) => void) {
  const rnd = lcg(seed)
  for (let g = 0; g < games; g++) {
    let s = createInitialGameState('pvc', 'hard')
    for (let ply = 0; ply < 160 && s.status === 'playing'; ply++) {
      visit(s)
      const moves = s.validMoves
      s = makeMove(s, moves[Math.floor(rnd() * moves.length)])
    }
  }
}

const legal = (s: GameState, m: ValidMove | null | undefined) => !!m && isValidMove(s, m)

describe('engine move generation', () => {
  it('agrees with the rules on every position of many random games', () => {
    let positions = 0
    randomGames(120, 7, s => {
      const engine = engineMoves(s)
        .map(m => `${m.from ?? '-'},${m.to ?? '-'},${m.remove ?? '-'}`)
        .sort()
      expect(engine).toEqual(rulesWholeMoves(s))
      positions++
    })
    expect(positions).toBeGreaterThan(5000)
  })
})

describe('engine search', () => {
  beforeEach(() => resetEngine())
  const fixed = { maxDepth: 4, timeMs: 60_000, random: () => 0 }

  it('closes a mill that wins the game at once', () => {
    // Player 1 has three pieces; closing a7-d7-g7 leaves two
    const s = position({ a7: 2, d7: 2, g4: 2, b2: 2, c5: 1, e3: 1, f2: 1 }, 2)
    const r = searchBest(s, fixed)!
    expect(r.step).toEqual({ from: 'g4', to: 'g7' })
    expect(r.move.remove).not.toBeNull()
    expect(r.score).toBeGreaterThan(900_000)
  })

  it('blocks the last free point to leave the opponent without a move', () => {
    // Player 1's corner pieces can only reach d1; d2-d1 shuts them in
    const s = position({ a7: 1, g7: 1, a1: 1, g1: 1, d7: 2, a4: 2, g4: 2, d2: 2 }, 2)
    const r = searchBest(s, fixed)!
    expect(r.step).toEqual({ from: 'd2', to: 'd1' })
    expect(r.score).toBeGreaterThan(900_000)
  })

  it('finds the only move that avoids losing: a three-piece flier blocks the mill', () => {
    // Player 1 threatens g4-g1 to close a1-d1-g1, which would leave Bentley with two
    const s = position({ a1: 1, d1: 1, g4: 1, f2: 1, b6: 2, d5: 2, e3: 2 }, 2)
    const r = searchBest(s, fixed)!
    expect(r.step.to).toBe('g1')
    expect(r.score).toBeGreaterThan(-900_000)
  })

  it('takes a mill with its last placement before g4-g7 can block it', () => {
    const s = position(
      { a7: 2, d7: 2, b6: 2, f2: 2, c3: 2, e5: 2, a1: 2, g4: 1, c5: 1, e3: 1, b4: 1, d2: 1, f6: 1, d5: 1, a4: 1, g1: 1 },
      2,
      0,
      1,
      17
    )
    const r = searchBest(s, fixed)!
    expect(r.step).toEqual({ from: null, to: 'g7' })
  })

  it('wins in three: one move makes two threats and a flier can only block one', () => {
    // f6-d6 threatens d6-d7 (a7-d7-g7) and d6-d5 (c5-d5-e5); player 1 has three pieces
    const s = position({ a7: 2, g7: 2, c5: 2, e5: 2, f6: 2, a1: 1, d3: 1, g4: 1 }, 2)
    const r = searchBest(s, { ...fixed, maxDepth: 5 })!
    expect(r.step).toEqual({ from: 'f6', to: 'd6' })
    expect(r.score).toBe(1_000_000 - 3)
  })

  it('hands over the removal it planned when the mill closes', () => {
    const s = position({ a7: 2, d7: 2, g4: 2, b2: 2, c5: 1, e3: 1, f2: 1 }, 2)
    const r = searchBest(s, fixed)!
    expect(r.move.remove).not.toBeNull()
    const mid = makeMove(s, r.step)
    expect(mid.mustRemovePiece).toBe(true)
    const second = searchBest(mid, fixed)!
    expect(second.step).toEqual({ from: null, to: r.move.remove })
  })

  it('stops near its time budget and still completes depth 1', () => {
    const s = position({ a7: 1, d6: 1, f4: 1, b2: 1, e3: 1, g1: 2, d5: 2, b4: 2, c3: 2, f6: 2 }, 2)
    const t = Date.now()
    const r = searchBest(s, { timeMs: 60 })!
    expect(Date.now() - t).toBeLessThan(400)
    expect(r.depth).toBeGreaterThanOrEqual(1)
    expect(legal(s, r.step)).toBe(true)
  })
})

describe('never returns an illegal move', () => {
  it('Bentley at a small depth, in random positions of every phase, including removals', () => {
    let checked = 0
    let illegal = 0
    const rnd = lcg(99)
    randomGames(30, 21, s => {
      if (rnd() < 0.25) {
        const r = searchBest(s, { maxDepth: 2, timeMs: 60_000 })
        if (!legal(s, r?.step)) illegal++
        checked++
      }
    })
    expect(illegal).toBe(0)
    expect(checked).toBeGreaterThan(300)
  })

  it('Coop and Bella return legal moves', () => {
    let checked = 0
    let illegal = 0
    const rnd = lcg(5)
    randomGames(12, 33, s => {
      if (rnd() < 0.3) {
        if (!legal(s, getAIMove(s, s.currentPlayer, 'medium'))) illegal++
        if (!legal(s, getAIMove(s, s.currentPlayer, 'easy'))) illegal++
        checked++
      }
    })
    expect(illegal).toBe(0)
    expect(checked).toBeGreaterThan(100)
  })

  it('returns null when the game is over', () => {
    const s = position({ a7: 1, d7: 1, b6: 2, d6: 2, f6: 2 }, 1)
    s.status = 'won'
    expect(searchBest(s, { maxDepth: 2 })).toBeNull()
  })
})
