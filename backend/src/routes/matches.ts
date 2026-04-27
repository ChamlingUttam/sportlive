import { Router, type Request, type Response } from "express";
import { desc, eq } from "drizzle-orm";

import {
  createMatchSchema,
  listMatchesQuerySchema,
  matchIdParamSchema,
  updateScoreSchema,
  MATCH_STATUS,
} from "../validation/matches";

import { matches } from "../db/schema";
import { db } from "../db/db";

import {
  getMatchStatus,
  syncMatchStatus,
} from "../utils/match-status";

// import { formatZodError } from "../utils/format-zod-error";

export const matchRouter = Router();

const MAX_LIMIT = 100;

/**
 * GET /matches
 * List matches
 */
matchRouter.get(
  "/",
  async (req: Request, res: Response): Promise<Response | void> => {
    const parsed = listMatchesQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid query.",
        details: parsed.error.issues,
      });
    }

    const limit = Math.min(parsed.data.limit ?? 50, MAX_LIMIT);

    try {
      const data = await db
        .select()
        .from(matches)
        .orderBy(desc(matches.createdAt))
        .limit(limit);

      return res.json({ data });
    } catch (e) {
      return res.status(500).json({
        error: "Failed to list matches.",
      });
    }
  }
);

/**
 * POST /matches
 * Create a new match
 */
matchRouter.post(
  "/",
  async (req: Request, res: Response): Promise<Response | void> => {
    const parsed = createMatchSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid payload.",
        details: parsed.error.issues,
      });
    }

    const {
      data: { startTime, endTime, homeScore, awayScore },
    } = parsed;

    try {
      const [event] = await db
        .insert(matches)
        .values({
          ...parsed.data,
          startTime: new Date(startTime),
          endTime: new Date(endTime),
          homeScore: homeScore ?? 0,
          awayScore: awayScore ?? 0,
          status: getMatchStatus(startTime, endTime),
        })
        .returning();

      if (res.app.locals.broadcastMatchCreated) {
        res.app.locals.broadcastMatchCreated(event);
      }

      return res.status(201).json({ data: event });
    } catch (e) {
      return res.status(500).json({
        error: "Failed to create match.",
        details: JSON.stringify(e),
      });
    }
  }
);

/**
 * PATCH /matches/:id/score
 * Update score of a live match
 */
matchRouter.patch(
  "/:id/score",
  async (req: Request, res: Response): Promise<Response | void> => {
    const paramsParsed = matchIdParamSchema.safeParse(req.params);

    if (!paramsParsed.success) {
      return res.status(400).json({
        error: "Invalid match id",
        details: formatZodError(paramsParsed.error),
      });
    }

    const bodyParsed = updateScoreSchema.safeParse(req.body);

    if (!bodyParsed.success) {
      return res.status(400).json({
        error: "Invalid payload",
        details: formatZodError(bodyParsed.error),
      });
    }

    const matchId = paramsParsed.data.id;

    try {
      const [existing] = await db
        .select({
          id: matches.id,
          status: matches.status,
          startTime: matches.startTime,
          endTime: matches.endTime,
        })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);

      if (!existing) {
        return res.status(404).json({
          error: "Match not found",
        });
      }

      await syncMatchStatus(existing, async (nextStatus) => {
        await db
          .update(matches)
          .set({ status: nextStatus })
          .where(eq(matches.id, matchId));
      });

      if (existing.status !== MATCH_STATUS.LIVE) {
        return res.status(409).json({
          error: "Match is not live",
        });
      }

      const [updated] = await db
        .update(matches)
        .set({
          homeScore: bodyParsed.data.homeScore,
          awayScore: bodyParsed.data.awayScore,
        })
        .where(eq(matches.id, matchId))
        .returning();

      if (res.app.locals.broadcastScoreUpdate) {
        res.app.locals.broadcastScoreUpdate(matchId, {
          homeScore: updated.homeScore,
          awayScore: updated.awayScore,
        });
      }

      return res.json({ data: updated });
    } catch (err) {
      return res.status(500).json({
        error: "Failed to update score",
      });
    }
  }
);