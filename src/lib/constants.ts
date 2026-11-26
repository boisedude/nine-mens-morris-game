/**
 * Game constants for Nine Men's Morris
 * Centralized timing and magic number definitions
 */

/**
 * Timing constants in milliseconds
 */
export const TIMING = {
  /** Shortest time an opponent appears to think; the search runs during it */
  AI_MIN_THINK: 450,
  /** The same for choosing which piece to remove after a mill (already decided) */
  AI_MIN_THINK_REMOVAL: 250,
  /** Pause between the opponent's decision and the piece landing */
  AI_REPLY_DELAY: 150,
  /** Animation delay for move transitions */
  MOVE_ANIMATION_DELAY: 300,
  /** Delay before playing mill formation sound */
  MILL_SOUND_DELAY: 200,
} as const
