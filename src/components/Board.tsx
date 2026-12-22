/**
 * Nine Men's Morris board: one SVG on a 400-unit viewBox, so it scales with the
 * column. An oak plank with the three squares and the four cross lines cut in
 * as grooves, the 24 points as turned sockets, and turned discs for pieces.
 *
 * It owns the presentation the game hook does not need to know about:
 * - arrivals: when the board changes by one move, the piece settles in (placed),
 *   slides along the line (moved) or arcs over (flew), and a removed piece fades;
 * - dragging: a selected piece can be carried to a point, which reaches the game
 *   as the same activation a second tap would.
 */

import { memo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Board as BoardType, NodeId, Player, Move, GameStatus } from '@/types/morris.types'
import { Node } from './Node'
import type { Arrival } from './Node'
import { Piece } from './Piece'
import {
  NODES,
  CONNECTIONS,
  MILL_PATTERNS,
  BOARD_VIEWBOX,
  getNodePosition,
  areNodesAdjacent,
} from '@/lib/boardLayout'

/** Pointer travel, in pixels, before a press becomes a drag. */
const DRAG_THRESHOLD = 6
/** A press within this many board units of a point lands on it (about 48 px on a phone). */
const HIT_RADIUS = 27

interface BoardProps {
  board: BoardType
  onNodeClick: (nodeId: NodeId) => void
  isHighlighted: (nodeId: NodeId) => boolean
  isNodeSelected: (nodeId: NodeId) => boolean
  isRemovable: (nodeId: NodeId) => boolean
  hintNodes?: NodeId[]
  lastMove?: Move
  status: GameStatus
  winner: Player | null
  opponentName: string
  disabled?: boolean
  /** The player is putting a piece on an empty point */
  placing: boolean
  /** The player is choosing one of their pieces to move */
  canSelect: boolean
}

type Change =
  | { kind: 'arrive'; at: NodeId; arrival: Arrival }
  | { kind: 'remove'; at: NodeId; player: Player; key: number }

interface Drag {
  id: NodeId
  startX: number
  startY: number
  x: number
  y: number
  active: boolean
}

const pos = (id: NodeId) => getNodePosition(id)!

/** One path for every line on the board */
const GROOVES = CONNECTIONS.map(c => {
  const a = pos(c.from)
  const b = pos(c.to)
  return `M${a.x} ${a.y}L${b.x} ${b.y}`
}).join('')

/** What a single move did to the board, or null for anything bigger (new game, undo). */
function diffBoards(prev: BoardType, next: BoardType, key: number): Change | null {
  const gone: NodeId[] = []
  const came: NodeId[] = []
  for (const { id } of NODES) {
    const a = prev.get(id) ?? null
    const b = next.get(id) ?? null
    if (a === b) continue
    if (a !== null && b === null) gone.push(id)
    else if (a === null && b !== null) came.push(id)
    else return null
  }
  if (came.length === 1 && gone.length === 0) {
    return { kind: 'arrive', at: came[0], arrival: { kind: 'place', key } }
  }
  if (came.length === 1 && gone.length === 1 && prev.get(gone[0]) === next.get(came[0])) {
    const from = pos(gone[0])
    const to = pos(came[0])
    return {
      kind: 'arrive',
      at: came[0],
      arrival: {
        kind: areNodesAdjacent(gone[0], came[0]) ? 'slide' : 'fly',
        dx: from.x - to.x,
        dy: from.y - to.y,
        key,
      },
    }
  }
  if (came.length === 0 && gone.length === 1) {
    return { kind: 'remove', at: gone[0], player: prev.get(gone[0])!, key }
  }
  return null
}

function BoardDefs() {
  return (
    <defs>
      <linearGradient id="morris-frame" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#8a5f37" />
        <stop offset="1" stopColor="#6a4526" />
      </linearGradient>
      <linearGradient id="morris-oak" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#c99a62" />
        <stop offset="0.55" stopColor="#bb8a52" />
        <stop offset="1" stopColor="#a87745" />
      </linearGradient>
      {/* Long, quiet grain running across the plank */}
      <filter id="morris-grain" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.004 0.09" numOctaves={2} seed={11} />
        <feColorMatrix
          type="matrix"
          values="0 0 0 0 0.26  0 0 0 0 0.15  0 0 0 0 0.06  1.5 0 0 0 -0.62"
        />
      </filter>
      {/* The lamp: a little brighter in the middle of the plank */}
      <radialGradient id="morris-lamp" cx="0.5" cy="0.4" r="0.7">
        <stop offset="0" stopColor="#fff3dc" stopOpacity="0.16" />
        <stop offset="1" stopColor="#fff3dc" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="morris-socket" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3a2310" stopOpacity="0.9" />
        <stop offset="0.6" stopColor="#6b4524" stopOpacity="0.75" />
        <stop offset="1" stopColor="#f3d6a8" stopOpacity="0.85" />
      </linearGradient>
      <radialGradient id="morris-socket-floor" cx="0.5" cy="0.65" r="0.6">
        <stop offset="0" stopColor="#a87a48" />
        <stop offset="1" stopColor="#8a6036" />
      </radialGradient>
      <radialGradient id="morris-ivory" cx="0.38" cy="0.28" r="0.8">
        <stop offset="0" stopColor="#fffdf7" />
        <stop offset="0.45" stopColor="#f6f0e2" />
        <stop offset="0.85" stopColor="#e1d5b9" />
        <stop offset="1" stopColor="#c8b893" />
      </radialGradient>
      <radialGradient id="morris-charcoal" cx="0.38" cy="0.28" r="0.8">
        <stop offset="0" stopColor="#5f676e" />
        <stop offset="0.45" stopColor="#3a4046" />
        <stop offset="0.85" stopColor="#2c3136" />
        <stop offset="1" stopColor="#1b1e21" />
      </radialGradient>
      <radialGradient id="morris-contact">
        <stop offset="0" stopColor="#1a0e04" stopOpacity="0.6" />
        <stop offset="0.72" stopColor="#1a0e04" stopOpacity="0.45" />
        <stop offset="1" stopColor="#1a0e04" stopOpacity="0" />
      </radialGradient>
    </defs>
  )
}

/** The plank, the grooves and the sockets never change, so they render once. */
const Plank = memo(function Plank() {
  return (
    <g aria-hidden="true">
      <rect width="400" height="400" rx="9" fill="url(#morris-frame)" />
      <rect x="8" y="8" width="384" height="384" rx="4" fill="url(#morris-oak)" />
      <rect x="8" y="8" width="384" height="384" rx="4" filter="url(#morris-grain)" opacity="0.4" />
      <rect x="8" y="8" width="384" height="384" rx="4" fill="url(#morris-lamp)" />
      <rect x="8.5" y="8.5" width="383" height="383" rx="4" fill="none" stroke="#3a2412" strokeOpacity="0.55" />
      {/* Grooves: a lit lower edge under a dark cut */}
      <path d={GROOVES} transform="translate(0 1.4)" stroke="#f4dcb4" strokeOpacity="0.5" strokeWidth={2} fill="none" strokeLinecap="round" />
      <path d={GROOVES} stroke="#3b2413" strokeWidth={2.8} fill="none" strokeLinecap="round" />
    </g>
  )
})

export const Board = memo(function Board({
  board,
  onNodeClick,
  isHighlighted,
  isNodeSelected,
  isRemovable,
  hintNodes = [],
  lastMove,
  status,
  winner,
  opponentName,
  disabled = false,
  placing,
  canSelect,
}: BoardProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  // The move a drag just delivered: the piece is already where it was dropped, so it must not slide.
  const [dropped, setDropped] = useState<{ from: NodeId; to: NodeId } | null>(null)

  // Decide once per board change how it animates (React's derive-state-from-props pattern).
  const [seenBoard, setSeenBoard] = useState(board)
  const [change, setChange] = useState<Change | null>(null)
  const [changeKey, setChangeKey] = useState(0)
  if (board !== seenBoard) {
    setSeenBoard(board)
    const next = diffBoards(seenBoard, board, changeKey + 1)
    setChangeKey(changeKey + 1)
    const wasDropped =
      !!dropped &&
      next?.kind === 'arrive' &&
      next.at === dropped.to &&
      seenBoard.get(dropped.from) === board.get(dropped.to)
    setChange(wasDropped ? null : next)
    setDropped(null)
  }

  // Mills standing on the board: their lines are inlaid in brass while all three pieces stay.
  const standing = MILL_PATTERNS.filter(m => {
    const p = board.get(m[0])
    return p != null && board.get(m[1]) === p && board.get(m[2]) === p
  })
  const millPath = standing
    .map(([a, , c]) => `M${pos(a).x} ${pos(a).y}L${pos(c).x} ${pos(c).y}`)
    .join('')

  // At the end: the mill that decided it, or the pieces left with no move.
  const decisive = new Set<NodeId>()
  let blockedPlayer: Player | null = null
  if (status === 'won' && winner) {
    if (lastMove && lastMove.player === winner && lastMove.formedMill) {
      standing.filter(m => m.includes(lastMove.to) && board.get(m[0]) === winner).forEach(m => m.forEach(n => decisive.add(n)))
    }
    // A loser with three or more pieces lost because none of them could move
    const loser: Player = winner === 1 ? 2 : 1
    if (NODES.filter(n => board.get(n.id) === loser).length >= 3) blockedPlayer = loser
  }

  const toBoardPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return null
    return new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
  }

  const nodeAt = (clientX: number, clientY: number): NodeId | null => {
    const p = toBoardPoint(clientX, clientY)
    if (!p) return null
    let best: NodeId | null = null
    let bestDist = HIT_RADIUS
    for (const node of NODES) {
      const d = Math.hypot(node.position.x - p.x, node.position.y - p.y)
      if (d < bestDist) {
        best = node.id
        bestDist = d
      }
    }
    return best
  }

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return
    const id = nodeAt(e.clientX, e.clientY)
    if (!id) return
    onNodeClick(id)
    if (board.get(id) === 1) {
      const p = toBoardPoint(e.clientX, e.clientY)
      e.currentTarget.setPointerCapture(e.pointerId)
      setDrag({ id, startX: e.clientX, startY: e.clientY, x: p?.x ?? 0, y: p?.y ?? 0, active: false })
    }
  }

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag) return
    const far = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD
    // Only a piece the game accepted as selected can be carried.
    const active = drag.active || (far && isNodeSelected(drag.id))
    if (!active) return
    const p = toBoardPoint(e.clientX, e.clientY)
    if (p) setDrag({ ...drag, x: p.x, y: p.y, active })
  }

  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag) return
    setDrag(null)
    if (!drag.active) return
    const target = nodeAt(e.clientX, e.clientY)
    if (!target || target === drag.id || !isHighlighted(target)) return
    setDropped({ from: drag.id, to: target })
    onNodeClick(target)
  }

  const lastFrom = lastMove?.from ?? null
  const lastTo = lastMove && board.get(lastMove.to) === lastMove.player ? lastMove.to : null
  const removedGhost = change?.kind === 'remove' ? change : null

  return (
    <div className="arcade-board morris-board">
      <svg
        ref={svgRef}
        viewBox={BOARD_VIEWBOX}
        className="block h-auto w-full"
        role="group"
        aria-label="Nine Men's Morris board"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        <BoardDefs />
        <Plank />

        {millPath && <path className="morris-mill-line" d={millPath} />}

        {NODES.map(node => {
          const piece = board.get(node.id) ?? null
          return (
            <Node
              key={node.id}
              id={node.id}
              position={node.position}
              piece={piece}
              opponentName={opponentName}
              onActivate={onNodeClick}
              isHighlighted={!disabled && isHighlighted(node.id)}
              isSelected={!disabled && isNodeSelected(node.id)}
              isRemovable={!disabled && isRemovable(node.id)}
              isHint={hintNodes.includes(node.id)}
              isLastTo={lastTo === node.id}
              isLastFrom={lastFrom === node.id}
              isDecisive={decisive.has(node.id)}
              isBlocked={blockedPlayer !== null && piece === blockedPlayer}
              isDragOrigin={!!drag?.active && drag.id === node.id}
              arrival={change?.kind === 'arrive' && change.at === node.id ? change.arrival : null}
              canAct={!disabled && (piece === null ? placing : piece === 1 && canSelect)}
              disabled={disabled}
            />
          )
        })}

        {removedGhost && (
          <g
            key={removedGhost.key}
            transform={`translate(${pos(removedGhost.at).x} ${pos(removedGhost.at).y})`}
            aria-hidden="true"
            pointerEvents="none"
          >
            <g className="morris-piece morris-fade">
              <Piece player={removedGhost.player} />
            </g>
          </g>
        )}

        {drag?.active && (
          <g transform={`translate(${drag.x} ${drag.y})`} pointerEvents="none" aria-hidden="true">
            <g className="morris-carried">
              <Piece player={1} />
            </g>
          </g>
        )}
      </svg>
    </div>
  )
})
