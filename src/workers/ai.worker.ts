/**
 * Runs the AI search off the main thread.
 * Request: { id, kind, args }  Response: { id, result } (or { id, error }).
 */
import { getAIMove, getHint } from '@/lib/aiStrategies'
import type { AIRequest, AIResponse } from '@/lib/aiClient'

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<AIRequest>) => void) | null
  postMessage: (msg: AIResponse) => void
}

ctx.onmessage = (e: MessageEvent<AIRequest>) => {
  const req = e.data
  try {
    if (req.kind === 'getAIMove') {
      ctx.postMessage({ id: req.id, result: getAIMove(req.args[0], req.args[1], req.args[2]) })
    } else if (req.kind === 'getHint') {
      ctx.postMessage({ id: req.id, result: getHint(req.args[0], req.args[1]) })
    } else {
      ctx.postMessage({ id: (req as AIRequest).id, error: 'unknown request' })
    }
  } catch (err) {
    ctx.postMessage({ id: req.id, error: err instanceof Error ? err.message : String(err) })
  }
}
