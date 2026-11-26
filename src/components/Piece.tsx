/**
 * A turned disc, drawn in SVG around (0, 0): a contact shadow on the wood, a body
 * lit from above, a rim, and one turned groove. The gradients live in the board's
 * <defs> (see BoardDefs in Board.tsx).
 */

import type { Player } from '@/types/morris.types'

/** Drawn radius in board units (the board is 400 units square) */
export const PIECE_RADIUS = 20

export function Piece({ player }: { player: Player }) {
  const r = PIECE_RADIUS
  const ivory = player === 1
  return (
    <>
      <ellipse cx={0.6} cy={2.6} rx={r + 2.5} ry={r + 1.5} fill="url(#morris-contact)" />
      <circle
        r={r}
        fill={ivory ? 'url(#morris-ivory)' : 'url(#morris-charcoal)'}
        stroke={ivory ? '#a6977a' : '#8b939a'}
        strokeWidth={ivory ? 1.1 : 1.3}
      />
      {/* Turned groove: a dark cut with a lit lower edge */}
      <circle r={r * 0.62} fill="none" stroke={ivory ? 'rgba(120, 98, 62, 0.4)' : 'rgba(0, 0, 0, 0.45)'} strokeWidth={1.1} />
      <circle
        r={r * 0.62}
        cy={0.9}
        fill="none"
        stroke={ivory ? 'rgba(255, 255, 255, 0.7)' : 'rgba(255, 255, 255, 0.12)'}
        strokeWidth={0.7}
      />
      {/* Light from above */}
      <ellipse
        cx={-r * 0.22}
        cy={-r * 0.5}
        rx={r * 0.5}
        ry={r * 0.24}
        fill="#ffffff"
        opacity={ivory ? 0.45 : 0.1}
      />
    </>
  )
}
