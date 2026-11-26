/**
 * Nine Men's Morris Game Page
 * Main game interface
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { Board } from '@/components/Board'
import { GameControls } from '@/components/GameControls'
import { VictoryDialog } from '@/components/VictoryDialog'
import { LeaderboardDialog } from '@/components/LeaderboardDialog'
import { Tutorial } from '@/components/Tutorial'
import { OpponentChip } from '@/components/OpponentChip'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getCharacterById } from '@shared/characters'
import { useNineMensMorrisGame } from '@/hooks/useNineMensMorrisGame'
import { useLeaderboard } from '@/hooks/useLeaderboard'
import { useGameAudio } from '@/hooks/useGameAudio'
import { useCharacterSelection, getDifficultyFromUrl } from '@/hooks/useCharacterSelection'
import { useBentleyStats } from '@/hooks/useBentleyStats'
import { ArrowLeftIcon, VolumeIcon, VolumeOffIcon, HelpIcon } from '@shared/icons'
import { countMills } from '@/lib/morrisRules'
import { TIMING } from '@/lib/constants'
import type { Difficulty, GameStatus } from '@/types/morris.types'

// Resolved once: ?character= is the single source of truth for the starting opponent
const initialDifficulty = getDifficultyFromUrl('medium')

const DIFFICULTY_TO_ID = { easy: 'bella', medium: 'coop', hard: 'bentley' } as const

export function MorrisGame() {
  const {
    gameState,
    isAnimating,
    handleNodeClick,
    startNewGame,
    isHighlighted,
    isNodeSelected,
    isRemovable,
    canUndo,
    undoMove,
    canHint,
    showHint,
    hintNodes,
    hintText,
  } = useNineMensMorrisGame(initialDifficulty)

  const { character, changeCharacter } = useCharacterSelection(initialDifficulty)
  const {
    recordBentleyWin,
    recordBentleyLoss,
    recordBentleyDraw,
  } = useBentleyStats()
  const { stats, recordWin, recordLoss, recordDraw, updatePlayerName, resetStats } = useLeaderboard()
  const { playPlace, playMove, playMill, playRemove, playVictory, playDefeat, playDraw, isMuted, toggleMute } =
    useGameAudio()

  const [showVictoryDialog, setShowVictoryDialog] = useState(false)
  const [showLeaderboard, setShowLeaderboard] = useState(false)
  const [showTutorial, setShowTutorial] = useState(false)

  // Use refs for tracking previous state to avoid cascading renders
  const prevStatusRef = useRef<GameStatus>(gameState.status)
  const prevMustRemoveRef = useRef(gameState.mustRemovePiece)
  const prevMoveCountRef = useRef(gameState.moveHistory.length)

  // Sound effects for moves
  useEffect(() => {
    const currentMoveCount = gameState.moveHistory.length
    if (currentMoveCount > prevMoveCountRef.current) {
      const lastMove = gameState.moveHistory[gameState.moveHistory.length - 1]
      if (lastMove) {
        if (lastMove.from === null) {
          playPlace()
        } else {
          playMove()
        }
        if (lastMove.formedMill) {
          setTimeout(() => playMill(), TIMING.MILL_SOUND_DELAY)
        }
      }
    }
    prevMoveCountRef.current = currentMoveCount
  }, [gameState.moveHistory, playPlace, playMove, playMill])

  // Sound effect for piece removal
  useEffect(() => {
    if (prevMustRemoveRef.current && !gameState.mustRemovePiece) {
      playRemove()
    }
    prevMustRemoveRef.current = gameState.mustRemovePiece
  }, [gameState.mustRemovePiece, playRemove])

  // Detect game end
  useEffect(() => {
    if (prevStatusRef.current === 'playing' && gameState.status !== 'playing') {
      // Calculate stats
      const playerMills = countMills(gameState.board, 1)
      const piecesRemoved = gameState.moveHistory.filter(
        m => m.removedPiece && m.player === 1
      ).length
      const moveCount = gameState.moveHistory.length
      const isPerfect = gameState.winner === 1 && gameState.player2PiecesOnBoard <= 2

      if (gameState.status === 'won') {
        if (gameState.winner === 1) {
          // Player wins
          playVictory()
          recordWin(playerMills, piecesRemoved, isPerfect, moveCount)

          if (gameState.difficulty === 'hard') {
            recordBentleyWin(playerMills, isPerfect, moveCount)
          }
        } else if (gameState.winner === 2) {
          // AI wins
          playDefeat()
          recordLoss(playerMills, piecesRemoved)

          if (gameState.difficulty === 'hard') {
            const wasClose = gameState.player1PiecesOnBoard >= 3
            recordBentleyLoss(playerMills, wasClose)
          }
        }
      } else if (gameState.status === 'draw') {
        playDraw()
        recordDraw(playerMills, piecesRemoved)

        if (gameState.difficulty === 'hard') {
          recordBentleyDraw(playerMills)
        }
      }

      // A short beat first, so the final position and the deciding mill are seen
      setTimeout(() => setShowVictoryDialog(true), TIMING.GAME_OVER_DIALOG_DELAY)
    }

    prevStatusRef.current = gameState.status
  }, [
    gameState.status,
    gameState.winner,
    gameState.difficulty,
    gameState.player1PiecesOnBoard,
    gameState.player2PiecesOnBoard,
    gameState.moveHistory,
    gameState.board,
    playVictory,
    playDefeat,
    playDraw,
    recordWin,
    recordLoss,
    recordDraw,
    recordBentleyWin,
    recordBentleyLoss,
    recordBentleyDraw,
  ])

  const handleNewGame = useCallback(() => {
    setShowVictoryDialog(false)
    startNewGame()
  }, [startNewGame])

  // Changing opponent always starts a fresh game, so a game cannot be
  // finished against a different opponent than it began with.
  const [pendingDifficulty, setPendingDifficulty] = useState<Difficulty | null>(null)
  const switchOpponent = useCallback(
    (difficulty: Difficulty) => {
      setShowVictoryDialog(false)
      changeCharacter(difficulty)
      startNewGame(difficulty)
    },
    [changeCharacter, startNewGame]
  )
  const gameInProgress = gameState.status === 'playing' && gameState.moveHistory.length > 0
  const handleDifficultyChange = useCallback(
    (difficulty: Difficulty) => {
      if (difficulty === gameState.difficulty) return
      if (gameInProgress) {
        setPendingDifficulty(difficulty)
        return
      }
      switchOpponent(difficulty)
    },
    [gameState.difficulty, gameInProgress, switchOpponent]
  )

  // Keyboard shortcuts: U to undo, H for a hint
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Don't interfere with typing in inputs
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return
      }

      // Handle 'U' key for undo
      if ((event.key === 'u' || event.key === 'U') && canUndo()) {
        event.preventDefault()
        undoMove()
      }
      if ((event.key === 'h' || event.key === 'H') && canHint) {
        event.preventDefault()
        showHint()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canUndo, undoMove, canHint, showHint])

  const opponent = character.name
  const playing = gameState.status === 'playing'
  let turnText: string
  if (gameState.status === 'won') {
    turnText = gameState.winner === 1 ? 'You won' : `${opponent} won`
  } else if (gameState.status === 'draw') {
    turnText = 'Draw'
  } else if (gameState.currentPlayer === 2) {
    turnText = `${opponent} is thinking`
  } else if (gameState.mustRemovePiece) {
    turnText = `Mill: remove one of ${opponent}'s pieces`
  } else if (gameState.phase === 'placement') {
    turnText = 'Place a piece'
  } else if (gameState.phase === 'flying') {
    turnText = 'You can fly: move anywhere'
  } else {
    turnText = 'Move a piece'
  }
  const turnActive = !playing ? 'over' : gameState.currentPlayer === 1 ? 'you' : 'opponent'

  const hand = (player: 1 | 2, count: number) => (
    <div className="morris-hand" data-player={player}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} aria-hidden="true" />
      ))}
      {count > 0 && <span className="sr-only">{count} in hand</span>}
    </div>
  )

  return (
    <div className="arcade-page">
      <a
        href="#game-board"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:text-foreground"
      >
        Skip to game board
      </a>

      <header className="arcade-topbar">
        <div className="flex flex-1 items-center">
          <a
            href="https://www.mcooper.com/arcade/"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeftIcon size={18} />
            Arcade
          </a>
        </div>
        <h1 className="arcade-display sr-only text-xl sm:not-sr-only">Nine Men's Morris</h1>
        <div className="flex flex-1 items-center justify-end gap-1">
          <OpponentChip
            character={character}
            difficulty={gameState.difficulty}
            onDifficultyChange={handleDifficultyChange}
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute sound effects' : 'Mute sound effects'}
          >
            {isMuted ? <VolumeOffIcon /> : <VolumeIcon />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={() => setShowTutorial(true)}
            aria-label="How to play"
          >
            <HelpIcon />
          </Button>
        </div>
      </header>

      <main className="arcade-stage">
        <div className="arcade-score morris-score" role="status" aria-live="polite">
          <div>
            <strong>{gameState.player1PiecesOnBoard}</strong>
            You
            {hand(1, gameState.player1PiecesInHand)}
          </div>
          <div className="arcade-turn" data-active={turnActive}>
            {turnText}
          </div>
          <div className="flex flex-col items-end">
            <div className="arcade-player flex-row-reverse">
              <img className="arcade-avatar" data-character={character.id} src={character.avatar} alt="" />
              <div>
                <strong>{gameState.player2PiecesOnBoard}</strong>
                {opponent}
              </div>
            </div>
            {hand(2, gameState.player2PiecesInHand)}
          </div>
        </div>

        <div id="game-board" className="flex w-full justify-center">
          <Board
            board={gameState.board}
            onNodeClick={handleNodeClick}
            isHighlighted={isHighlighted}
            isNodeSelected={isNodeSelected}
            isRemovable={isRemovable}
            hintNodes={hintNodes}
            lastMove={gameState.lastMove}
            status={gameState.status}
            winner={gameState.winner}
            opponentName={opponent}
            disabled={isAnimating || !playing || gameState.currentPlayer !== 1}
          />
        </div>
        <div className="sr-only" role="status" aria-live="polite" data-testid="hint-text">
          {hintText}
        </div>

        <GameControls
          onNewGame={handleNewGame}
          onShowLeaderboard={() => setShowLeaderboard(true)}
          onShowTutorial={() => setShowTutorial(true)}
          onUndo={undoMove}
          canUndo={canUndo()}
          onHint={showHint}
          canHint={canHint}
        />
      </main>

      {pendingDifficulty && (
        <Dialog open onOpenChange={(o) => !o && setPendingDifficulty(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>
                Play {getCharacterById(DIFFICULTY_TO_ID[pendingDifficulty]).name} instead?
              </DialogTitle>
              <DialogDescription>
                This ends the current game without a result and starts a new one.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:justify-end">
              <Button
                className="h-11"
                onClick={() => {
                  const d = pendingDifficulty
                  setPendingDifficulty(null)
                  switchOpponent(d)
                }}
              >
                New game
              </Button>
              <Button className="h-11" variant="ghost" onClick={() => setPendingDifficulty(null)}>
                Cancel
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {showVictoryDialog && (
        <VictoryDialog
          open={showVictoryDialog}
          winner={gameState.winner}
          character={character}
          stats={stats}
          onPlayAgain={handleNewGame}
          onClose={() => setShowVictoryDialog(false)}
        />
      )}

      {showLeaderboard && (
        <LeaderboardDialog
          open={showLeaderboard}
          stats={stats}
          onClose={() => setShowLeaderboard(false)}
          onUpdatePlayerName={updatePlayerName}
          onResetStats={resetStats}
        />
      )}

      {showTutorial && (
        <Tutorial open={showTutorial} opponentName={opponent} onClose={() => setShowTutorial(false)} />
      )}
    </div>
  )
}
