/**
 * Game Controls Component
 *
 * One row: New game (the only primary button), Undo, Hint, and a More menu
 * that holds everything else.
 */

import { memo } from 'react'
import { Button } from './ui/button'
import { MoreMenu } from '@shared/MoreMenu'

interface GameControlsProps {
  onNewGame: () => void
  onShowLeaderboard: () => void
  onShowTutorial: () => void
  onUndo: () => void
  canUndo?: boolean
  onHint: () => void
  canHint?: boolean
}

export const GameControls = memo(function GameControls({
  onNewGame,
  onShowLeaderboard,
  onShowTutorial,
  onUndo,
  canUndo = false,
  onHint,
  canHint = false,
}: GameControlsProps) {
  return (
    <div className="arcade-controls">
      <Button onClick={onNewGame} className="h-11 px-3.5 sm:px-5">
        New game
      </Button>

      <Button onClick={onUndo} disabled={!canUndo} variant="outline" className="h-11 px-3.5 sm:px-5" title="Undo (U)">
        Undo
      </Button>

      <Button
        onClick={onHint}
        disabled={!canHint}
        variant="outline"
        className="h-11 px-3.5 sm:px-5"
        title="Show a suggested move (H)"
      >
        Hint
      </Button>

      <MoreMenu
        items={[
          { label: 'How to play', onSelect: onShowTutorial },
          { label: 'Stats', onSelect: onShowLeaderboard },
        ]}
      />
    </div>
  )
})
