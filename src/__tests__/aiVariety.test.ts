import { createInitialGameState, makeMove, getAllValidMoves, isValidMove } from '@/lib/morrisRules'
import { getAIMove } from '@/lib/aiStrategies'
import type { GameState } from '@/types/morris.types'

const FAST = { maxDepth: 4, timeMs: 10_000 }

describe('hard AI', () => {
  it('does not always give the same reply to the same position', () => {
    // The player opens; Bentley's first placement should vary between games
    const opened = makeMove(createInitialGameState('pvc', 'hard'), { from: null, to: 'a1' })
    const replies = new Set<string>()
    for (let i = 0; i < 12; i++) {
      replies.add(getAIMove(opened, 2, 'hard', FAST)!.to)
    }
    expect(replies.size).toBeGreaterThan(1)
  })

  it('keeps to its time budget in every placement position, and answers legally', () => {
    let s: GameState = createInitialGameState('pvc', 'hard')
    let worst = 0
    let illegal = 0
    let plies = 0
    while (s.status === 'playing' && plies < 24) {
      let move
      if (s.currentPlayer === 2) {
        const t = Date.now()
        move = getAIMove(s, 2, 'hard', { timeMs: 100 })!
        worst = Math.max(worst, Date.now() - t)
        if (!isValidMove(s, move)) illegal++
      } else {
        const all = getAllValidMoves(s)
        move = all[Math.floor(Math.random() * all.length)]
      }
      s = makeMove(s, move)
      plies++
    }
    expect(illegal).toBe(0)
    expect(worst).toBeLessThan(500)
  })

  it('still takes a mill that wins material when one is available', () => {
    const s = createInitialGameState('pvc', 'hard')
    ;['a1', 'a4'].forEach(n => s.board.set(n, 2))
    ;['g1', 'g7', 'd1'].forEach(n => s.board.set(n, 1))
    s.currentPlayer = 2
    s.player1PiecesInHand = 6
    s.player2PiecesInHand = 7
    s.player1PiecesOnBoard = 3
    s.player2PiecesOnBoard = 2
    s.validMoves = getAllValidMoves(s)
    for (let i = 0; i < 5; i++) {
      expect(getAIMove(s, 2, 'hard', FAST)!.to).toBe('a7')
    }
  })
})
