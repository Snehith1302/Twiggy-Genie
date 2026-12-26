import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Trash2,
} from 'lucide-react';
import type { ApiTokenSummary, UserProfile } from '../../shared/types.ts';
import { api, type RuntimeConfig } from '../services/api.ts';
import { formatDateTime } from '../lib/format.ts';

interface McpConnectViewProps {
  token: string | null;
  user: UserProfile | null;
  config: RuntimeConfig | null;
}

const MCP_TOOLS_DIRECTORY: Array<{
  name: string;
  access: 'Read-only' | 'Mutating';
  description: string;
}> = [
  {
    name: 'search_restaurants',
    access: 'Read-only',
    description:
      'Discover restaurants by city, cuisine, spice limit, budget band, open status, and user allergen exclusions.',
  },
  {
    name: 'get_menu',
    access: 'Read-only',
    description:
      'Retrieve dishes for a restaurant with per-item dietary and allergen safety verdicts plus untrusted catalog notices.',
  },
  {
    name: 'add_to_cart',
    access: 'Mutating',
    description:
      'Add a validated dish to the authenticated user cart. Blocks allergens, diet conflicts, closed venues, and cross-restaurant mixes.',
  },
  {
    name: 'view_cart',
    access: 'Read-only',
    description:
      'Inspect live cart items, GST (5%), delivery fee, ETA, and budget status for the token owner.',
  },
  {
    name: 'preview_order',
    access: 'Read-only',
    description:
      'Generate a short-lived confirmation_id with final itemized totals and high-value approval flag (above ₹2,000).',
  },
  {
    name: 'place_order',
    access: 'Mutating',
    description:
      'Finalize an order strictly from a valid unconsumed confirmation_id and explicit approval.',
  },
  {
    name: 'track_order',
    access: 'Read-only',
    description:
      'Fetch live order status, remaining ETA estimate, and chronological order events for the authenticated user.',
  },
  {
    name: 'cancel_order',
    access: 'Mutating',
    description:
      'Cancel an order while it is still in placed or confirmed state, recording the optional reason.',
  },
];

function CopyButton({
  text,
  label = 'Copy',
}: {
  text: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-rule bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/30"
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-ok" />
          <span className="text-ok">Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5 text-muted" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

export const McpConnectView: React.FC<McpConnectViewProps> = ({
  token,
  user,
  config,
}) => {
  const [tokens, setTokens] = useState<ApiTokenSummary[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newLabel, setNewLabel] = useState('');
  const [minting, setMinting] = useState(false);
  const [freshToken, setFreshToken] = useState<{
    raw: string;
    label: string;
  } | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const mcpUrl =
    config?.mcp_url ||
    (typeof window !== 'undefined' ? `${window.location.origin}/mcp` : 'http://localhost:3000/mcp');

  const loadTokens = async () => {
    if (!token) return;
    setLoadingTokens(true);
    setTokenError(null);
    try {
      const res = await api.listTokens(token);
      setTokens(res.tokens);
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Unable to load tokens.');
    } finally {
      setLoadingTokens(false);
    }
  };

  useEffect(() => {
    void loadTokens();
    setFreshToken(null);
    setConfirmRevokeId(null);
  }, [token, user?.id]);

  const handleMint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const label = newLabel.trim() || 'External MCP Client';
    setMinting(true);
    setTokenError(null);
    try {
      const res = await api.mintToken(token, label);
      setFreshToken({ raw: res.token, label: res.token_meta.label });
      setNewLabel('');
      await loadTokens();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Unable to mint token.');
    } finally {
      setMinting(false);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    if (!token) return;
    setRevokingId(tokenId);
    setTokenError(null);
    try {
      await api.revokeToken(token, tokenId);
      setConfirmRevokeId(null);
      await loadTokens();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Unable to revoke token.');
    } finally {
      setRevokingId(null);
    }
  };

  const placeholderToken = freshToken?.raw ?? 'twg_YOUR_TOKEN_HERE';

  const cursorSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${placeholderToken}`,
          },
        },
      },
    },
    null,
    2,
  );

  const claudeDesktopSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          command: 'npx',
          args: [
            '-y',
            'mcp-remote',
            mcpUrl,
            '--header',
            `Authorization: Bearer ${placeholderToken}`,
          ],
        },
      },
    },
    null,
    2,
  );

  const inspectorSnippet = `npx @modelcontextprotocol/inspector \\
  --transport http \\
  --server-url "${mcpUrl}" \\
  --header "Authorization: Bearer ${placeholderToken}"`;

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="border-b border-rule pb-6">
        <h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
          MCP Connect
        </h1>
        <p className="mt-1.5 max-w-2xl text-[14.5px] text-muted">
          Connect Cursor, Claude Desktop, or the MCP Inspector directly to your Twiggy Genie account over Streamable HTTP.
        </p>
      </div>

      {/* Live Endpoint Bar */}
      <section className="mt-6 rounded-lg border border-rule bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
              Streamable HTTP Endpoint
            </span>
            <p className="font-mono-tabular mt-1 break-all text-[15px] font-medium text-ink">
              {mcpUrl}
            </p>
            <p className="mt-1 text-[12.5px] text-muted">
              Supports POST, GET, and DELETE with per-user Bearer token authentication.
            </p>
          </div>
          <CopyButton text={mcpUrl} label="Copy Endpoint" />
        </div>
      </section>

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        {/* Left: Bearer Token Minting & Management */}
        <section className="space-y-5 lg:col-span-6">
          <div>
            <h2 className="text-xl font-semibold text-ink">Personal Bearer Tokens</h2>
            <p className="mt-1 text-[13px] text-muted">
              Tokens are hashed with SHA-256 on the server and never stored or displayed again after creation.
            </p>
          </div>

          <form
            onSubmit={handleMint}
            className="flex flex-wrap gap-2.5 rounded-lg border border-rule bg-surface p-4"
          >
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Label (e.g., Cursor Laptop, Claude Desktop)"
              className="min-w-[200px] flex-1 rounded-md border border-rule bg-canvas px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={minting || !token}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-[13px] font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {minting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              Mint Token
            </button>
          </form>

          {/* One-Time Raw Token Reveal */}
          {freshToken && (
            <div className="rounded-lg border border-warn/45 bg-warn/5 p-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-ink">
                    Copy this token now — it will only be shown once
                  </p>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Label: {freshToken.label}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border border-rule bg-surface px-3 py-2">
                    <code className="font-mono-tabular min-w-0 flex-1 break-all text-[12px] text-ink">
                      {freshToken.raw}
                    </code>
                    <CopyButton text={freshToken.raw} label="Copy Token" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {tokenError && (
            <p className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
              {tokenError}
            </p>
          )}

          {/* Token Table */}
          <div className="overflow-hidden rounded-lg border border-rule bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-rule bg-canvas/70 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                  <tr>
                    <th className="px-4 py-2.5">Label</th>
                    <th className="px-4 py-2.5">Prefix</th>
                    <th className="px-4 py-2.5">Last Used</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {loadingTokens ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted">
                        Loading tokens…
                      </td>
                    </tr>
                  ) : tokens.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted">
                        No tokens minted yet for this profile.
                      </td>
                    </tr>
                  ) : (
                    tokens.map((tok) => {
                      const revoked = tok.revoked_at !== null;
                      return (
                        <tr key={tok.id} className={revoked ? 'opacity-60' : ''}>
                          <td className="px-4 py-3 font-medium text-ink">
                            {tok.label}
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-muted">
                            {tok.token_prefix}…
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-muted">
                            {tok.last_used_at ? formatDateTime(tok.last_used_at) : 'Never'}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`font-medium ${revoked ? 'text-danger' : 'text-ok'}`}
                            >
                              {revoked ? 'Revoked' : 'Active'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {!revoked &&
                              (confirmRevokeId === tok.id ? (
                                <span className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={revokingId === tok.id}
                                    onClick={() => handleRevoke(tok.id)}
                                    className="font-medium text-danger hover:underline disabled:opacity-50"
                                  >
                                    {revokingId === tok.id ? 'Revoking…' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRevokeId(null)}
                                    className="text-muted hover:text-ink"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRevokeId(tok.id)}
                                  className="inline-flex items-center gap-1 text-muted hover:text-danger"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Revoke</span>
                                </button>
                              ))}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Right: Client Setup Snippets */}
        <section className="space-y-5 lg:col-span-6">
          <div>
            <h2 className="text-xl font-semibold text-ink">Client Configuration</h2>
            <p className="mt-1 text-[13px] text-muted">
              {freshToken
                ? 'Snippets below are pre-filled with the token you just minted.'
                : 'Replace twg_YOUR_TOKEN_HERE with a newly minted Bearer token.'}
            </p>
          </div>

          <div className="space-y-4">
            <div className="rounded-lg border border-rule bg-surface p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-sans text-[13.5px] font-semibold text-ink">
                    Cursor
                  </h3>
                  <p className="font-mono-tabular text-[11px] text-muted">
                    ~/.cursor/mcp.json
                  </p>
                </div>
                <CopyButton text={cursorSnippet} />
              </div>
              <pre className="editorial-scroll overflow-x-auto rounded-md border border-rule bg-canvas p-3 font-mono-tabular text-[11.5px] leading-relaxed text-ink">
                {cursorSnippet}
              </pre>
            </div>

            <div className="rounded-lg border border-rule bg-surface p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-sans text-[13.5px] font-semibold text-ink">
                    Claude Desktop
                  </h3>
                  <p className="font-mono-tabular text-[11px] text-muted">
                    claude_desktop_config.json (via mcp-remote)
                  </p>
                </div>
                <CopyButton text={claudeDesktopSnippet} />
              </div>
              <pre className="editorial-scroll overflow-x-auto rounded-md border border-rule bg-canvas p-3 font-mono-tabular text-[11.5px] leading-relaxed text-ink">
                {claudeDesktopSnippet}
              </pre>
            </div>

            <div className="rounded-lg border border-rule bg-surface p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-sans text-[13.5px] font-semibold text-ink">
                    MCP Inspector
                  </h3>
                  <p className="font-mono-tabular text-[11px] text-muted">
                    Terminal quick test
                  </p>
                </div>
                <CopyButton text={inspectorSnippet} />
              </div>
              <pre className="editorial-scroll overflow-x-auto rounded-md border border-rule bg-canvas p-3 font-mono-tabular text-[11.5px] leading-relaxed text-ink">
                {inspectorSnippet}
              </pre>
            </div>
          </div>
        </section>
      </div>

      {/* 8 MCP Tools Directory */}
      <section className="mt-10 border-t border-rule pt-8">
        <div className="mb-4">
          <h2 className="text-xl font-semibold text-ink">
            Exposed MCP Tools (8)
          </h2>
          <p className="mt-1 text-[13.5px] text-muted">
            All 8 tools enforce authenticated user isolation, deterministic safety checks, and untrusted description fencing.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {MCP_TOOLS_DIRECTORY.map((tool) => (
            <div
              key={tool.name}
              className="flex flex-col rounded-lg border border-rule bg-surface p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-mono-tabular text-[13px] font-semibold text-ink">
                  {tool.name}
                </h3>
              </div>
              <p
                className={`mt-1 text-[11px] font-semibold uppercase tracking-[0.06em] ${
                  tool.access === 'Mutating' ? 'text-accent' : 'text-ok'
                }`}
              >
                {tool.access}
              </p>
              <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                {tool.description}
              </p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
};
