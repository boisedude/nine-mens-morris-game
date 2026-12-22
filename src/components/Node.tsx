/**
 * One of the 24 points: a turned socket in the wood, the piece on it, and the
 * marks the player needs (legal destination, last move, hint, removal, mill).
 * Pointer input is handled by the board (so a piece can be dragged along a
 * line); the point handles the keyboard.
 */

import { memo } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import type { Player, NodeId, Position } from '@/types/morris.types'
import { Piece } from './Piece'

/** How the piece on this point arrived, so it can animate into place. */
export type Arrival =
  | { kind: 'place'; key: number }
  | { kind: 'slide' | 'fly'; dx: number; dy: number; key: number }

interface NodeProps {
  id: NodeId
  position: Position
  piece: Player | null
  opponentName: string
  onActivate: (nodeId: NodeId) => void
  isHighlighted: boolean
  isSelected: boolean
  isRemovable: boolean
  isHint: boolean
  isLastTo: boolean
  isLastFrom: boolean
  isDecisive: boolean
  isBlocked: boolean
  isDragOrigin: boolean
  arrival: Arrival | null
  /** The player can place here, or pick up the piece that is here */
  canAct: boolean
  disabled: boolean
}

export const Node = memo(function Node({
  id,
  position,
  piece,
  opponentName,
  onActivate,
  isHighlighted,
  isSelected,
  isRemovable,
  isHint,
  isLastTo,
  isLastFrom,
  isDecisive,
  isBlocked,
  isDragOrigin,
  arrival,
  canAct,
  disabled,
}: NodeProps) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      onActivate(id)
    }
  }

  const owner = piece === 1 ? 'your piece' : `${opponentName}'s piece`
  let label = piece
    ? `${id}: ${owner}${isSelected ? ', selected' : ''}${isRemovable ? ', can be removed' : ''}`
    : isHighlighted
      ? `${id}: empty, you can move here`
      : `${id}: empty`
  if (isHint) label += ', hint'

  const isClickable = !disabled && (canAct || isHighlighted || isRemovable)

  const arrivalClass = arrival
    ? arrival.kind === 'place'
      ? 'morris-place'
      : arrival.kind === 'slide'
        ? 'morris-slide'
        : 'morris-fly'
    : ''
  const arrivalStyle =
    arrival && arrival.kind !== 'place'
      ? ({ '--dx': `${arrival.dx}px`, '--dy': `${arrival.dy}px` } as CSSProperties)
      : undefined

  return (
    <g
      transform={`translate(${position.x} ${position.y})`}
      className={`morris-node${isClickable ? ' is-clickable' : ''}`}
      role="button"
      aria-label={label}
      aria-pressed={isSelected}
      aria-disabled={!isClickable}
      tabIndex={isClickable ? 0 : -1}
      onKeyDown={handleKeyDown}
      // Pointers are handled by the board; a click with no pointer behind it is a screen reader
      onClick={event => {
        if (isClickable && event.detail === 0) onActivate(id)
      }}
    >
      {/* Focus ring for the keyboard (CSS shows it on :focus-visible only) */}
      <circle className="morris-focus" r={29} />

      {/* The socket: shadow at the top edge, light at the lower lip */}
      <circle r={8} fill="url(#morris-socket)" />
      <circle r={5.4} cy={0.8} fill="url(#morris-socket-floor)" />

      {/* The point the last move left */}
      {isLastFrom && !piece && <circle className="morris-last-from" r={8.5} />}

      {/* Where the selected piece can go */}
      {isHighlighted && !piece && <circle className="morris-target" r={7.5} />}

      {piece && (
        <g className={isDragOrigin ? 'morris-drag-origin' : isBlocked ? 'morris-blocked' : undefined}>
          <g
            key={arrival ? arrival.key : 'still'}
            className={`morris-piece ${arrivalClass}${isSelected ? ' is-lifted' : ''}`}
            style={arrivalStyle}
          >
            <Piece player={piece} />
            {isLastTo && <circle className="morris-last-dot" r={3.2} />}
          </g>
        </g>
      )}

      {isDecisive && piece && <circle className="morris-decisive" r={24.5} />}
      {isSelected && <circle className="morris-selected" r={24.5} />}
      {isRemovable && (
        <>
          <circle className="morris-removable-keyline" r={24.5} />
          <circle className="morris-removable" r={24.5} />
        </>
      )}

      {/* Hint: brass between two dark keylines, so it reads on the oak and on any piece */}
      {isHint && (
        <g className="morris-hint">
          <circle r={28.5} className="morris-hint-dark" strokeWidth={7} />
          <circle r={28.5} className="morris-hint-brass" strokeWidth={3.5} />
        </g>
      )}

      {/* Point label, burned quietly into the wood */}
      <text className="morris-label" x={15} y={28} aria-hidden="true">
        {id}
      </text>
    </g>
  )
})
