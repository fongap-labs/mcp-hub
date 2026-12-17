/**
 * Per-client OAuth account summary. Counts only live state (revoked grants and
 * expired tokens are excluded), reports the next expiry, and flags a used
 * refresh token that still belongs to a live grant (possible replay window).
 */

export interface AccessTokenRow { client_id: string; expires_at: number }
export interface RefreshTokenRow { client_id: string; grant_id: string; expires_at: number; used_at: number | null }
export interface GrantRow { grant_id: string; client_id: string; revoked_at: number | null; absolute_expires_at: number }

export interface ClientAccountSummary {
  clientId: string;
  activeAccessTokens: number;
  activeRefreshTokens: number;
  activeGrants: number;
  nextExpiry: number | null;
  replayRisk: boolean;
}

const CLIENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('invalid_' + label);
  return value;
}

export function summarizeClientAccounts(
  clients: readonly string[],
  accessTokens: readonly AccessTokenRow[],
  refreshTokens: readonly RefreshTokenRow[],
  grants: readonly GrantRow[],
  now: number,
): ClientAccountSummary[] {
  if (!Array.isArray(clients) || !clients.every(client => typeof client === 'string' && CLIENT_ID.test(client))) {
    throw new TypeError('invalid_client_ids');
  }
  if (!Number.isFinite(now)) throw new TypeError('invalid_now');
  const unique = [...new Set(clients)].sort((a, b) => a.localeCompare(b));
  const liveGrants = new Map<string, GrantRow>();
  for (const grant of grants) {
    finite(grant.absolute_expires_at, 'absolute_expires_at');
    if (grant.revoked_at === null && grant.absolute_expires_at > now) liveGrants.set(grant.grant_id, grant);
  }
  return unique.map(clientId => {
    const activeAccess = accessTokens.filter(token => token.client_id === clientId && finite(token.expires_at, 'expires_at') > now);
    const clientRefresh = refreshTokens.filter(token => token.client_id === clientId);
    const activeRefresh = clientRefresh.filter(token => token.used_at === null &&
      finite(token.expires_at, 'expires_at') > now && liveGrants.has(token.grant_id));
    const clientGrants = [...liveGrants.values()].filter(grant => grant.client_id === clientId);
    const expiries = [
      ...activeAccess.map(token => token.expires_at),
      ...clientGrants.map(grant => grant.absolute_expires_at),
    ];
    return {
      clientId,
      activeAccessTokens: activeAccess.length,
      activeRefreshTokens: activeRefresh.length,
      activeGrants: clientGrants.length,
      nextExpiry: expiries.length === 0 ? null : Math.min(...expiries),
      replayRisk: clientRefresh.some(token => token.used_at !== null && liveGrants.has(token.grant_id)),
    };
  });
}
