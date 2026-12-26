import type Database from 'better-sqlite3';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  addToCartSchema,
  allergenSchema,
  cancelOrderSchema,
  dishIdSchema,
  evalTokenRequestSchema,
  orderStatusSchema,
  placeOrderSchema,
  previewOrderSchema,
  restaurantIdSchema,
  updateCartItemSchema,
  userProfileUpdateSchema,
  vegTypeSchema,
} from '../shared/schemas.ts';
import type { Allergen } from '../shared/types.ts';
import { AppError, errorMiddleware } from './lib/errors.ts';
import { createMcpRouter } from './mcp/server.ts';
import { optionalAuth, requireAuth } from './middleware/auth.ts';
import { createRateLimiter } from './middleware/rateLimit.ts';
import { runChatTurn } from './services/chatOrchestrator.ts';
import { clearChatHistory, getOrCreateChatSession } from './services/chatService.ts';
import {
  getGeminiModel,
  isGeminiConfigured,
  type GeminiInteractionsClient,
} from './services/geminiClient.ts';
import {
  createDemoSession,
  createEvalUserAndToken,
  listPublicDemoProfiles,
  listTokensForUser,
  mintTokenForUser,
  revokeTokenForUser,
  updateUserProfile,
} from './services/authService.ts';
import {
  addToCart,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItemQuantity,
} from './services/cartService.ts';
import {
  getDishById,
  getRestaurantById,
  getRestaurantMenu,
  searchRestaurants,
} from './services/catalogService.ts';
import {
  cancelOrder,
  getOrderById,
  listOrders,
  placeOrder,
  previewOrder,
  simulateOrderStatus,
} from './services/orderService.ts';

const createSessionSchema = z.object({
  profile_id: z.string().min(1).max(80),
  label: z.string().min(1).max(80).optional(),
});

const createTokenSchema = z.object({
  label: z.string().min(1).max(80).default('MCP Client Token'),
});

const simulateOrderSchema = z.object({
  status: orderStatusSchema.optional(),
  note: z.string().max(240).optional(),
});

const chatStreamSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  session_id: z.string().min(1).max(80).optional(),
  confirm_order: z.boolean().optional(),
  high_value_confirm: z.boolean().optional(),
});

const booleanQuerySchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((val) => val === 'true' || val === '1');

const restaurantsQuerySchema = z.object({
  city: z.string().min(1).max(40).optional(),
  cuisine: z.string().min(1).max(60).optional(),
  q: z.string().max(100).optional(),
  is_open: booleanQuerySchema.optional(),
  open_only: booleanQuerySchema.optional(),
  price_band: z.coerce.number().int().min(1).max(4).optional(),
  min_rating: z.coerce.number().finite().min(0).max(5).optional(),
  max_eta: z.coerce.number().int().min(1).max(300).optional(),
  max_price: z.coerce.number().int().positive().optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  veg_only: booleanQuerySchema.optional(),
  jain_only: booleanQuerySchema.optional(),
  exclude_allergens: z.string().optional(),
  diet: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(120).optional(),
});

const menuQuerySchema = z.object({
  q: z.string().max(100).optional(),
  veg_type: vegTypeSchema.optional(),
  jain_only: booleanQuerySchema.optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_price: z.coerce.number().int().positive().optional(),
  include_unsafe: booleanQuerySchema.optional(),
  sort: z.enum(['rating_desc', 'price_asc', 'price_desc', 'eta_asc']).optional(),
});

function parseExcludeAllergens(raw?: string): Allergen[] | undefined {
  if (!raw?.trim()) {
    return undefined;
  }
  const tokens = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return z.array(allergenSchema).parse(tokens);
}

function safeHandler(fn: (req: Request, res: Response) => void | Promise<void>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = fn(req, res);
      if (result instanceof Promise) {
        result.catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

function requireUser(req: Request) {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
  }
  return req.user;
}

export function createApp(options: {
  db: Database.Database;
  geminiClient?: GeminiInteractionsClient;
  skipSpaFallback?: boolean;
  mountFrontend?: (app: express.Express) => void;
}): express.Express {
  const { db, geminiClient, mountFrontend } = options;
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const allowedOrigins = new Set(
    (process.env.CORS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    if (process.env.NODE_ENV === 'production' || forwardedProto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, mcp-session-id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  const authSessionLimiter = createRateLimiter({ name: 'auth-session', windowMs: 60_000, max: 60 });
  const evalTokenLimiter = createRateLimiter({ name: 'eval-token', windowMs: 60_000, max: 120 });
  const tokenMintLimiter = createRateLimiter({
    name: 'token-mint',
    windowMs: 60_000,
    max: 30,
    keyFn: (req) => req.user?.id ?? req.socket.remoteAddress ?? 'unknown',
  });
  const chatStreamLimiter = createRateLimiter({
    name: 'chat-stream',
    windowMs: 60_000,
    max: 60,
    keyFn: (req) => req.user?.id ?? req.socket.remoteAddress ?? 'unknown',
  });
  const mcpLimiter = createRateLimiter({ name: 'mcp', windowMs: 60_000, max: 240 });

  const authRequired = requireAuth(db);
  const authOptional = optionalAuth(db);

  // Health
  app.get(
    '/health',
    safeHandler((_req, res) => {
      const restaurants = (
        db.prepare('SELECT COUNT(*) AS count FROM restaurants').get() as { count: number }
      ).count;
      const dishes = (
        db.prepare('SELECT COUNT(*) AS count FROM dishes').get() as { count: number }
      ).count;
      res.json({
        status: 'ok',
        phase: 7,
        environment: process.env.NODE_ENV || 'development',
        database: {
          restaurants,
          dishes,
          journal_mode: db.pragma('journal_mode', { simple: true }),
        },
        mcp_status: 'ready',
        mcp_endpoint: '/mcp',
        ai_configured: Boolean(geminiClient) || isGeminiConfigured(),
      });
    }),
  );

  // Public runtime config (non-secret only)
  app.get(
    '/api/config',
    safeHandler((req, res) => {
      const configuredAppUrl = process.env.APP_URL?.trim();
      const protocol = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol || 'http';
      const host = req.headers['x-forwarded-host']?.toString().split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
      const resolvedBaseUrl =
        configuredAppUrl && configuredAppUrl !== 'MY_APP_URL'
          ? configuredAppUrl.replace(/\/+$/, '')
          : `${protocol}://${host}`;

      res.json({
        app_url: resolvedBaseUrl,
        mcp_url: `${resolvedBaseUrl}/mcp`,
        ai_configured: Boolean(geminiClient) || isGeminiConfigured(),
        model: getGeminiModel(),
        high_value_threshold_inr: 2000,
      });
    }),
  );

  // Representative starter prompts sourced directly from twiggy_genie_v1/intents.json
  app.get(
    '/api/starter-prompts',
    safeHandler((_req, res) => {
      const intentsPath = path.resolve(process.cwd(), 'data', 'twiggy_genie_v1', 'intents.json');
      if (!fs.existsSync(intentsPath)) {
        res.json({ prompts: [] });
        return;
      }
      const raw = JSON.parse(fs.readFileSync(intentsPath, 'utf8')) as Array<{
        id: number;
        text: string;
        profile: { city: string; diet: string; allergens: string[] };
        expect: Record<string, unknown>;
      }>;
      const seen = new Set<string>();
      const prompts = raw
        .filter((item) => {
          const key = item.text.trim().toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 8)
        .map((item) => ({
          id: item.id,
          text: item.text,
          city: item.profile.city,
          diet: item.profile.diet,
          allergens: item.profile.allergens,
        }));
      res.json({ prompts });
    }),
  );

  // Auth & Profile Management
  app.get(
    '/api/profiles',
    safeHandler((_req, res) => {
      res.json({ profiles: listPublicDemoProfiles(db) });
    }),
  );

  app.post(
    '/api/auth/session',
    authSessionLimiter,
    safeHandler((req, res) => {
      const parsed = createSessionSchema.parse(req.body);
      const session = createDemoSession(db, parsed.profile_id, parsed.label);
      res.status(201).json(session);
    }),
  );

  app.post(
    '/api/eval/token',
    evalTokenLimiter,
    safeHandler((req, res) => {
      const parsed = evalTokenRequestSchema.parse(req.body);
      const created = createEvalUserAndToken(db, parsed);
      res.status(201).json(created);
    }),
  );

  app.get(
    '/api/tokens',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      res.json({ tokens: listTokensForUser(db, user.id) });
    }),
  );

  app.post(
    '/api/tokens',
    authRequired,
    tokenMintLimiter,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = createTokenSchema.parse(req.body ?? {});
      const minted = mintTokenForUser(db, user.id, parsed.label);
      res.status(201).json(minted);
    }),
  );

  app.delete(
    '/api/tokens/:id',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const revoked = revokeTokenForUser(db, user.id, req.params.id);
      res.json({ token: revoked });
    }),
  );

  app.get(
    '/api/me',
    authRequired,
    safeHandler((req, res) => {
      res.json({ user: requireUser(req) });
    }),
  );

  app.patch(
    '/api/me',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = userProfileUpdateSchema.parse(req.body);
      const updated = updateUserProfile(db, user.id, parsed);
      res.json({ user: updated });
    }),
  );

  // Catalog
  app.get(
    '/api/restaurants',
    authOptional,
    safeHandler((req, res) => {
      const query = restaurantsQuerySchema.parse(req.query);
      const excludeAllergens = parseExcludeAllergens(query.exclude_allergens);
      const openOnly = query.open_only ?? query.is_open;
      const result = searchRestaurants(db, req.user ?? null, {
        city: query.city,
        cuisine: query.cuisine,
        q: query.q,
        open_only: openOnly,
        price_band: query.price_band,
        min_rating: query.min_rating,
        max_eta: query.max_eta,
        max_price: query.max_price,
        max_spice: query.max_spice,
        min_spice: query.min_spice,
        veg_only: query.veg_only ?? query.diet === 'veg',
        jain_only: query.jain_only ?? query.diet === 'jain',
        exclude_allergens: excludeAllergens,
        limit: query.limit,
      });
      res.json(result);
    }),
  );

  app.get(
    '/api/restaurants/:id',
    authOptional,
    safeHandler((req, res) => {
      const restaurantId = restaurantIdSchema.parse(req.params.id);
      const restaurant = getRestaurantById(db, req.user ?? null, restaurantId);
      res.json({ restaurant });
    }),
  );

  app.get(
    '/api/restaurants/:id/menu',
    authOptional,
    safeHandler((req, res) => {
      const restaurantId = restaurantIdSchema.parse(req.params.id);
      const query = menuQuerySchema.parse(req.query);
      const result = getRestaurantMenu(db, req.user ?? null, restaurantId, query);
      res.json(result);
    }),
  );

  app.get(
    '/api/dishes/:id',
    authOptional,
    safeHandler((req, res) => {
      const dishId = dishIdSchema.parse(req.params.id);
      const result = getDishById(db, req.user ?? null, dishId);
      res.json(result);
    }),
  );

  // Cart (strictly authenticated & user-scoped)
  app.get(
    '/api/cart',
    authRequired,
    safeHandler((req, res) => {
      res.json({ cart: getCart(db, requireUser(req)) });
    }),
  );

  app.post(
    '/api/cart/items',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = addToCartSchema.parse(req.body);
      const cart = addToCart(db, user, parsed);
      res.status(201).json({ cart });
    }),
  );

  app.patch(
    '/api/cart/items/:dishId',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const dishId = dishIdSchema.parse(req.params.dishId);
      const parsed = updateCartItemSchema.parse(req.body);
      const cart = updateCartItemQuantity(db, user, dishId, parsed.quantity);
      res.json({ cart });
    }),
  );

  app.delete(
    '/api/cart/items/:dishId',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const dishId = dishIdSchema.parse(req.params.dishId);
      const cart = removeCartItem(db, user, dishId);
      res.json({ cart });
    }),
  );

  app.delete(
    '/api/cart',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const cart = clearCart(db, user);
      res.json({ cart });
    }),
  );

  // Orders (strictly authenticated & user-scoped)
  app.post(
    '/api/orders/preview',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = previewOrderSchema.parse(req.body ?? {});
      const preview = previewOrder(db, user, parsed);
      res.json({ preview });
    }),
  );

  app.post(
    '/api/orders',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = placeOrderSchema.parse(req.body);
      const result = placeOrder(db, user, parsed);
      res.status(201).json(result);
    }),
  );

  app.get(
    '/api/orders',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      res.json({ orders: listOrders(db, user) });
    }),
  );

  app.get(
    '/api/orders/:id',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      res.json(getOrderById(db, user, req.params.id));
    }),
  );

  app.post(
    '/api/orders/:id/cancel',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = cancelOrderSchema.parse(req.body ?? {});
      res.json(cancelOrder(db, user, req.params.id, parsed.reason));
    }),
  );

  app.post(
    '/api/orders/:id/simulate',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const parsed = simulateOrderSchema.parse(req.body ?? {});
      res.json(simulateOrderStatus(db, user, req.params.id, parsed.status, parsed.note));
    }),
  );

  // Gemini Streaming Chat Orchestrator (SSE)
  app.get(
    '/api/chat/history',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const sessionId =
        typeof req.query.session_id === 'string' && req.query.session_id.trim()
          ? req.query.session_id.trim()
          : undefined;
      const session = getOrCreateChatSession(db, user.id, sessionId);
      res.json({ session });
    }),
  );

  app.delete(
    '/api/chat/history',
    authRequired,
    safeHandler((req, res) => {
      const user = requireUser(req);
      const sessionId =
        typeof req.query.session_id === 'string' && req.query.session_id.trim()
          ? req.query.session_id.trim()
          : undefined;
      res.json(clearChatHistory(db, user.id, sessionId));
    }),
  );

  app.post(
    '/api/chat/stream',
    authRequired,
    chatStreamLimiter,
    safeHandler(async (req, res) => {
      const user = requireUser(req);
      const parsed = chatStreamSchema.parse(req.body);

      // Verify session ownership BEFORE opening the SSE stream so 404 returns clean JSON.
      if (parsed.session_id) {
        getOrCreateChatSession(db, user.id, parsed.session_id);
      }

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const abortController = new AbortController();
      let closed = false;
      res.on('close', () => {
        closed = true;
        abortController.abort();
      });

      const emit = (event: string, data: Record<string, unknown>) => {
        if (closed || res.writableEnded || res.destroyed) {
          return;
        }
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      await runChatTurn({
        db,
        user,
        message: parsed.message,
        sessionId: parsed.session_id,
        confirmOrder: parsed.confirm_order,
        highValueConfirm: parsed.high_value_confirm,
        geminiClient,
        signal: abortController.signal,
        emit,
      });

      if (!closed && !res.writableEnded) {
        res.end();
      }
    }),
  );

  // Remote MCP Server (Streamable HTTP: POST/GET/DELETE /mcp)
  const mcp = createMcpRouter(db);
  app.use('/mcp', mcpLimiter, mcp.router);
  app.locals.closeMcpSessions = mcp.closeAllSessions;

  // Return structured JSON 404 for unknown API or MCP paths BEFORE frontend SPA fallback.
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route '${req.method} /api${req.path}' not found.`,
      },
    });
  });

  if (mountFrontend) {
    mountFrontend(app);
  } else {
    app.use((req, res) => {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: `Route '${req.method} ${req.path}' not found.`,
        },
      });
    });
  }

  app.use(errorMiddleware);
  return app;
}
