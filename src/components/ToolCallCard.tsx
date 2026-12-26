import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { ToolCallTrace } from '../../shared/types.ts';

interface ToolCallCardProps {
  trace: ToolCallTrace;
}

const READ_ONLY_TOOLS = new Set([
  'search_restaurants',
  'get_menu',
  'view_cart',
  'track_order',
]);

const CONFIRMATION_CODES = new Set([
  'CONFIRMATION_REQUIRED',
  'HIGH_VALUE_CONFIRM_REQUIRED',
  'PREVIEW_REQUIRED',
]);

const SAFETY_CODES = new Set([
  'ALLERGEN_CONFLICT',
  'DIET_CONFLICT',
  'RESTAURANT_CLOSED',
  'CART_RESTAURANT_CONFLICT',
]);

function extractErrorInfo(result: unknown): { code: string | null; message: string | null } {
  if (!result || typeof result !== 'object') {
    return { code: null, message: null };
  }
  const record = result as Record<string, unknown>;
  const errObj =
    record.error && typeof record.error === 'object'
      ? (record.error as Record<string, unknown>)
      : record;
  const code = typeof errObj.code === 'string' ? errObj.code : null;
  const message = typeof errObj.message === 'string' ? errObj.message : null;
  return { code, message };
}

function summarizeResult(trace: ToolCallTrace): string {
  if (trace.status === 'pending') {
    return 'Running...';
  }
  const err = extractErrorInfo(trace.result);
  if (trace.status === 'blocked' || trace.status === 'error') {
    if (err.code) return err.code;
    return trace.status === 'blocked' ? 'Blocked by safety policy' : 'Error';
  }
  if (trace.result && typeof trace.result === 'object') {
    const r = trace.result as Record<string, unknown>;
    if (Array.isArray(r.restaurants)) {
      return `${r.restaurants.length} restaurant${r.restaurants.length === 1 ? '' : 's'}`;
    }
    if (Array.isArray(r.dishes)) {
      return `${r.dishes.length} dish${r.dishes.length === 1 ? '' : 'es'}`;
    }
    if (r.order && typeof r.order === 'object') {
      const ord = r.order as Record<string, unknown>;
      if (typeof ord.id === 'string' && typeof ord.status === 'string') {
        return `${ord.id} · ${ord.status}`;
      }
    }
    if (r.preview && typeof r.preview === 'object') {
      const prev = r.preview as Record<string, unknown>;
      if (typeof prev.total === 'number') {
        return `Preview ₹${Math.round(prev.total)}`;
      }
    }
    if (r.cart && typeof r.cart === 'object') {
      const cart = r.cart as Record<string, unknown>;
      if (Array.isArray(cart.items)) {
        return `${cart.items.length} item${cart.items.length === 1 ? '' : 's'} in cart`;
      }
    }
  }
  return READ_ONLY_TOOLS.has(trace.name) ? 'Read OK' : 'Action OK';
}

/**
 * XSS-safe JSON syntax highlighter using pure React elements (no dangerouslySetInnerHTML).
 */
function renderJsonTokens(value: unknown, indent = 0): React.ReactNode {
  const pad = '  '.repeat(indent);
  const childPad = '  '.repeat(indent + 1);

  if (value === null) {
    return <span className="text-muted">null</span>;
  }
  if (typeof value === 'boolean') {
    return <span className="text-warn">{value ? 'true' : 'false'}</span>;
  }
  if (typeof value === 'number') {
    return <span className="text-accent">{String(value)}</span>;
  }
  if (typeof value === 'string') {
    const display = value.length > 260 ? `${value.slice(0, 260)}…` : value;
    return <span className="text-ok">{JSON.stringify(display)}</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-muted">[]</span>;
    const capped = value.slice(0, 25);
    const remaining = value.length - capped.length;
    return (
      <>
        <span className="text-muted">{'[\n'}</span>
        {capped.map((item, idx) => (
          <React.Fragment key={idx}>
            {childPad}
            {renderJsonTokens(item, indent + 1)}
            {idx < capped.length - 1 || remaining > 0 ? ',\n' : '\n'}
          </React.Fragment>
        ))}
        {remaining > 0 && (
          <>
            {childPad}
            <span className="italic text-muted">{`… ${remaining} more item${remaining === 1 ? '' : 's'}\n`}</span>
          </>
        )}
        {pad}
        <span className="text-muted">{']'}</span>
      </>
    );
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span className="text-muted">{'{}'}</span>;
    return (
      <>
        <span className="text-muted">{'{\n'}</span>
        {entries.map(([key, val], idx) => (
          <React.Fragment key={key}>
            {childPad}
            <span className="text-ink font-medium">{JSON.stringify(key)}</span>
            <span className="text-muted">: </span>
            {renderJsonTokens(val, indent + 1)}
            {idx < entries.length - 1 ? ',\n' : '\n'}
          </React.Fragment>
        ))}
        {pad}
        <span className="text-muted">{'}'}</span>
      </>
    );
  }
  return <span className="text-muted">{String(value)}</span>;
}

export const ToolCallCard: React.FC<ToolCallCardProps> = ({ trace }) => {
  const errInfo = extractErrorInfo(trace.result);
  const isConfirmationRequired =
    errInfo.code !== null && CONFIRMATION_CODES.has(errInfo.code);
  const isSafetyRefusal =
    trace.status === 'blocked' ||
    (errInfo.code !== null && SAFETY_CODES.has(errInfo.code));
  const isMutating = !READ_ONLY_TOOLS.has(trace.name);

  // Auto-expand blocked / confirmation / error traces so safety decisions remain transparent
  const [expanded, setExpanded] = useState(
    trace.status === 'blocked' || trace.status === 'error' || isConfirmationRequired,
  );
  const [copied, setCopied] = useState(false);

  let statusLabel = 'OK';
  let statusClass = 'text-ok';
  let IconComponent: React.ComponentType<{ className?: string }> = CheckCircle2;

  if (trace.status === 'pending') {
    statusLabel = 'Running';
    statusClass = 'text-muted';
    IconComponent = Loader2;
  } else if (isConfirmationRequired) {
    statusLabel = 'Approval Needed';
    statusClass = 'text-warn';
    IconComponent = AlertTriangle;
  } else if (isSafetyRefusal) {
    statusLabel = 'Safety Blocked';
    statusClass = 'text-danger';
    IconComponent = ShieldAlert;
  } else if (trace.status === 'error') {
    statusLabel = 'Failed';
    statusClass = 'text-danger';
    IconComponent = XCircle;
  } else if (isMutating) {
    statusLabel = 'Applied';
    statusClass = 'text-accent';
    IconComponent = Wrench;
  }

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const payload = JSON.stringify(
      {
        tool: trace.name,
        status: trace.status,
        duration_ms: trace.duration_ms,
        arguments: trace.arguments,
        result: trace.result,
      },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="rounded-md border border-rule bg-surface text-left transition-colors">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-subtle/50"
        aria-expanded={expanded}
      >
        <div className="flex min-w-0 items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />
          )}
          <IconComponent
            className={`h-3.5 w-3.5 shrink-0 ${statusClass} ${
              trace.status === 'pending' ? 'animate-spin' : ''
            }`}
          />
          <span className="font-mono-tabular truncate text-[12px] font-medium text-ink">
            {trace.name}
          </span>
          <span className="hidden text-[11.5px] text-muted sm:inline">
            · {isMutating ? 'action' : 'read'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5 text-[11.5px]">
          <span className="hidden max-w-[180px] truncate text-muted sm:inline">
            {summarizeResult(trace)}
          </span>
          <span className={`font-medium ${statusClass}`}>{statusLabel}</span>
          {typeof trace.duration_ms === 'number' && (
            <span className="font-mono-tabular text-muted">{trace.duration_ms}ms</span>
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-rule bg-canvas/60 px-3 py-2.5">
          {errInfo.message && (trace.status === 'blocked' || trace.status === 'error') && (
            <div
              className={`mb-2.5 rounded border px-2.5 py-2 text-[12px] ${
                isConfirmationRequired
                  ? 'border-warn/30 bg-warn/5 text-ink'
                  : 'border-danger/30 bg-danger/5 text-ink'
              }`}
            >
              <span className="font-medium">
                {errInfo.code ? `${errInfo.code}: ` : ''}
              </span>
              <span>{errInfo.message}</span>
            </div>
          )}

          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
              Arguments
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-ok" />
                  <span className="text-ok">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy JSON</span>
                </>
              )}
            </button>
          </div>
          <pre className="editorial-scroll max-h-40 overflow-auto rounded border border-rule bg-surface p-2 font-mono-tabular text-[11px] leading-[1.5]">
            {renderJsonTokens(trace.arguments)}
          </pre>

          {trace.result !== undefined && (
            <div className="mt-2.5">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                Result
              </div>
              <pre className="editorial-scroll max-h-56 overflow-auto rounded border border-rule bg-surface p-2 font-mono-tabular text-[11px] leading-[1.5]">
                {renderJsonTokens(trace.result)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
