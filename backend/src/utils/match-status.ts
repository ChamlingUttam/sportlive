import { MATCH_STATUS, type MatchStatus } from "../validation/matches";

/**
 * Returns the current match status based on time.
 */
export function getMatchStatus(
  startTime: string | Date,
  endTime: string | Date,
  now: Date = new Date()
): MatchStatus | null {
  const start = new Date(startTime);
  const end = new Date(endTime);

  // Check if provided dates are valid
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }

  // Match hasn't started yet
  if (now < start) {
    return MATCH_STATUS.SCHEDULED;
  }

  // Match has already ended
  if (now >= end) {
    return MATCH_STATUS.FINISHED;
  }

  // Match is currently happening
  return MATCH_STATUS.LIVE;
}

/**
 * Syncs match status with current time
 */
export async function syncMatchStatus(
  match: {
    startTime: string | Date;
    endTime: string | Date;
    status: MatchStatus;
  },
  updateStatus: (status: MatchStatus) => Promise<void>
): Promise<MatchStatus> {
  const nextStatus = getMatchStatus(match.startTime, match.endTime);

  if (!nextStatus) {
    return match.status;
  }

  if (match.status !== nextStatus) {
    await updateStatus(nextStatus);
    match.status = nextStatus;
  }

  return match.status;
}