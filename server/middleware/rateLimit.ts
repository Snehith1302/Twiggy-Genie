import type { NextFunction, Request, RequestHandler, Response } from 'express';

interface Bucket {
  timestamps: number[];
}

export interface RateLimitOptions {
  name: string;
  windowMs: number;
  max: number;
  keyFn?: (req: Request) => string;
}

function defaultKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || req.ip || 'unknown';
}

/**
 * Lightweight zero-dependency sliding-window rate limiter.
 * Disabled only when RATE_LIMIT_ENABLED=false (never disabled implicitly in production).
 */
export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const buckets = new Map<string, Bucket>();
  const keyFn = options.keyFn ?? defaultKey;

  const sweepTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  sweepTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    if (process.env.RATE_LIMIT_ENABLED === 'false') {
      next();
      return;
    }

    const now = Date.now();
    const cutoff = now - options.windowMs;
    const key = `${options.name}:${keyFn(req)}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      buckets.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.max) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: `Too many requests for ${options.name}. Please retry in ${retryAfterSec}s.`,
        },
      });
      return;
    }

    bucket.timestamps.push(now);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - bucket.timestamps.length)));
    next();
  };
}
