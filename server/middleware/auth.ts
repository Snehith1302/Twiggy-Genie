import type Database from 'better-sqlite3';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserProfile } from '../../shared/types.ts';
import { AppError } from '../lib/errors.ts';
import { authenticateToken, extractBearerToken } from '../services/authService.ts';

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
    }
  }
}

export function requireAuth(db: Database.Database): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      next(new AppError(401, 'UNAUTHORIZED', 'Missing or malformed Authorization Bearer token.'));
      return;
    }

    const user = authenticateToken(db, rawToken);
    if (!user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Invalid or revoked Bearer token.'));
      return;
    }

    req.user = user;
    next();
  };
}

export function optionalAuth(db: Database.Database): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      next();
      return;
    }

    const user = authenticateToken(db, rawToken);
    if (!user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Invalid or revoked Bearer token.'));
      return;
    }

    req.user = user;
    next();
  };
}
