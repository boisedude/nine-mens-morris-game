/**
 * Promise API over the AI web worker. Falls back to a synchronous call with a
 * much smaller search budget when Workers are unavailable or the worker fails.
 */
import type { GameState, Difficulty, Player, ValidMove } from '@/types/morris.types'
import { getAIMove, getHint, FALLBACK_TIME_MS, HINT_TIME_MS } from '@/lib/aiStrategies'
import type { EngineMove } from '@/lib/engine'

export type AIRequest =
  | { id: number; kind: 'getAIMove'; args: [GameState, Player, Difficulty] }
  | { id: number; kind: 'getHint'; args: [GameState, number] }

export type AIResult = ValidMove | EngineMove | null
export type AIResponse = { id: number; result?: AIResult; error?: string }

type Pending = { resolve: (m: AIResult) => void; fallback: () => AIResult }

let worker: Worker | null = null
let workerBroken = false
let nextId = 1
const pending = new Map<number, Pending>()

function settle(p: Pending) {
  try {
    p.resolve(p.fallback())
  } catch {
    p.resolve(null)
  }
}

function failAll() {
  workerBroken = true
  worker?.terminate()
  worker = null
  const all = [...pending.values()]
  pending.clear()
  for (const p of all) settle(p)
}

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null
  if (worker) return worker
  try {
    const w = new Worker(new URL('../workers/ai.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<AIResponse>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.error !== undefined) settle(p)
      else p.resolve(e.data.result ?? null)
    }
    w.onerror = failAll
    w.onmessageerror = failAll
    worker = w
    return w
  } catch {
    workerBroken = true
    return null
  }
}

function request(req: Omit<AIRequest, 'id'>, fallback: () => AIResult): Promise<AIResult> {
  const w = getWorker()
  if (!w) {
    try {
      return Promise.resolve(fallback())
    } catch (e) {
      return Promise.reject(e)
    }
  }
  return new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, fallback })
    try {
      w.postMessage({ ...req, id } as AIRequest)
    } catch (e) {
      pending.delete(id)
      workerBroken = true
      try {
        resolve(fallback())
      } catch {
        reject(e)
      }
    }
  })
}

// History is not needed by the search and is the heaviest part to clone
const forWorker = (state: GameState): GameState => ({ ...state, undoHistory: [] })

export function requestAIMove(state: GameState, player: Player, difficulty: Difficulty): Promise<ValidMove | null> {
  return request(
    { kind: 'getAIMove', args: [forWorker(state), player, difficulty] },
    () => getAIMove(state, player, difficulty, { timeMs: FALLBACK_TIME_MS })
  ) as Promise<ValidMove | null>
}

/** Bentley's choice for the side to move, searched for about HINT_TIME_MS */
export function requestHint(state: GameState): Promise<EngineMove | null> {
  return request(
    { kind: 'getHint', args: [forWorker(state), HINT_TIME_MS] },
    () => getHint(state, FALLBACK_TIME_MS)
  ) as Promise<EngineMove | null>
}
