/**
 * Nine Men's Morris opponents.
 * Bella (easy): simple move heuristics with frequent random moves.
 * Coop (medium): the engine at a shallow fixed depth, choosing loosely among near-equal moves.
 * Bentley (hard): the engine with a full time budget (see engine.ts).
 */

import type { Player, ValidMove, GameState, Difficulty } from '@/types/morris.types'
import { getAllValidMoves, checkMillFormed, getRemovablePieces, isPieceInMill, applyMove } from './morrisRules'
import { MILL_PATTERNS } from './boardLayout'
import { searchBest, type EngineMove, type SearchOptions } from './engine'

// Bentley's budget per move in the worker, and for a hint
export const BENTLEY_TIME_MS = 700
export const HINT_TIME_MS = 400
// Without a worker the search runs on the page, so it gets much less time
export const FALLBACK_TIME_MS = 150

const ENGINE_SETTINGS: Record<'medium' | 'hard', SearchOptions> = {
  medium: { maxDepth: 1, margin: 40, timeMs: 300 },
  hard: { timeMs: BENTLEY_TIME_MS, margin: 0 },
}

// First placements: moves within this margin of the best (100 = one piece) may be chosen
const OPENING_PLIES = 6
const OPENING_MARGIN = 8

// Scoring constants for Bella's heuristics
const SCORE = {
  MILL: 500,
  POTENTIAL_MILL: 100,
  CENTER_CONTROL: 10,
} as const

// Bella plays a random move this often
const RANDOM_MOVE_CHANCE = 0.4

// Center and strategic positions (more valuable)
const STRATEGIC_POSITIONS = new Set(['d7', 'd6', 'd5', 'd3', 'd2', 'd1', 'a4', 'b4', 'c4', 'e4', 'f4', 'g4'])

/**
 * Evaluates a single move for quick heuristics
 */
function evaluateMove(state: GameState, move: ValidMove, player: Player): number {
  let score = 0

  // Check if this move forms a mill
  const testBoard = applyMove(state.board, move, player)
  if (checkMillFormed(testBoard, move.to, player)) {
    score += SCORE.MILL * 2 // High priority for mill-forming moves
  }

  // Check if this move blocks opponent's potential mill
  const opponent: Player = player === 1 ? 2 : 1
  for (const pattern of MILL_PATTERNS) {
    if (pattern.includes(move.to)) {
      let opponentCount = 0
      for (const nodeId of pattern) {
        if (state.board.get(nodeId) === opponent) opponentCount++
      }
      if (opponentCount === 2) {
        score += SCORE.POTENTIAL_MILL // Blocking move
      }
    }
  }

  // Prefer strategic positions
  if (STRATEGIC_POSITIONS.has(move.to)) {
    score += SCORE.CENTER_CONTROL
  }

  return score
}

export interface AIOptions {
  /** Override the search budget (the synchronous fallback uses a small one) */
  timeMs?: number
  /** Override the search depth (tests) */
  maxDepth?: number
}

/**
 * Gets the move for the given opponent. Bella plays from simple heuristics with
 * random slips; Coop and Bentley use the engine.
 */
export function getAIMove(
  state: GameState,
  player: Player,
  difficulty: Difficulty,
  options: AIOptions = {}
): ValidMove | null {
  const validMoves = getAllValidMoves(state)

  if (validMoves.length === 0) return null
  if (validMoves.length === 1) return validMoves[0]

  if (difficulty !== 'easy') return engineMove(state, validMoves, difficulty, options)

  // Bella: random slips, otherwise simple heuristics
  if (Math.random() < RANDOM_MOVE_CHANCE) {
    return validMoves[Math.floor(Math.random() * validMoves.length)]
  }

  // For piece removal, use simple heuristics
  if (state.mustRemovePiece) {
    // Prefer removing pieces not in mills, or pieces that block our mills
    const opponent: Player = player === 1 ? 2 : 1
    const removable = getRemovablePieces(state.board, opponent)

    // Score each removable piece
    let bestRemove = removable[0]
    let bestScore = -Infinity
    let tied = 0

    for (const nodeId of removable) {
      let score = 0

      // Prefer pieces not in mills
      if (!isPieceInMill(state.board, nodeId)) {
        score += 100
      }

      // Prefer pieces in strategic positions
      if (STRATEGIC_POSITIONS.has(nodeId)) {
        score += 50
      }

      // Prefer pieces that block our potential mills
      for (const pattern of MILL_PATTERNS) {
        if (pattern.includes(nodeId)) {
          let playerCount = 0
          for (const id of pattern) {
            if (state.board.get(id) === player) playerCount++
          }
          if (playerCount === 2) {
            score += 200 // This piece blocks our mill
          }
        }
      }

      if (score > bestScore) {
        bestScore = score
        bestRemove = nodeId
        tied = 1
      } else if (score === bestScore && Math.random() < 1 / ++tied) {
        bestRemove = nodeId
      }
    }

    return { from: null, to: bestRemove }
  }

  // Score moves by simple heuristics
  let bestMove = validMoves[0]
  let bestScore = -Infinity

  for (const move of validMoves) {
    const score = evaluateMove(state, move, player) + Math.random() * 50 // Add randomness
    if (score > bestScore) {
      bestScore = score
      bestMove = move
    }
  }

  return bestMove
}

/** Coop and Bentley: the engine, Coop held to a shallow search with a looser choice */
function engineMove(
  state: GameState,
  validMoves: ValidMove[],
  difficulty: 'medium' | 'hard',
  options: AIOptions
): ValidMove {
  // Bentley varies his first few placements among moves within a small margin
  const opening = difficulty === 'hard' && state.moveHistory.length < OPENING_PLIES
  const result = searchBest(state, {
    ...ENGINE_SETTINGS[difficulty],
    ...(opening ? { margin: OPENING_MARGIN } : {}),
    ...(options.timeMs !== undefined ? { timeMs: options.timeMs } : {}),
    ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
  })
  if (result && validMoves.some(m => m.from === result.step.from && m.to === result.step.to)) {
    return result.step
  }
  return validMoves[Math.floor(Math.random() * validMoves.length)]
}

/** Best whole move for the side to move at Bentley's strength, for the Hint button */
export function getHint(state: GameState, timeMs = HINT_TIME_MS): EngineMove | null {
  if (state.status !== 'playing') return null
  const result = searchBest(state, { timeMs })
  return result ? result.move : null
}
