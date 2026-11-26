/**
 * Game constants for Nine Men's Morris
 * Centralized timing and magic number definitions
 */

/**
 * Timing constants in milliseconds
 */
export const TIMING = {
  /** Shortest time from the player's move to the opponent's reply; the search runs during it */
  AI_MIN_THINK: 600,
  /** The same for choosing which piece to remove after a mill, so the mill is seen first */
  AI_MIN_THINK_REMOVAL: 450,
  /** Pause between the game ending and the result dialog, so the final position is seen */
  GAME_OVER_DIALOG_DELAY: 700,
  /** Delay before playing mill formation sound */
  MILL_SOUND_DELAY: 200,
} as const
