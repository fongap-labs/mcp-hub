import { ContractViolation } from '../core/contracts.ts';
import type { NetworkPort } from '../core/ports.ts';
import { assertSafeTarget } from '../core/network-guard.ts';
import { BodyLimitError, responseTextLimited } from '../http.ts';

/**
 * Upstream OAuth 2.1 client for remote MCP servers.
 *
 * Metadata is discovered from the upstream's own documents, every endpoint is
 * validated against the SSRF guard, PKCE (S256) is mandatory, and token
 * responses are bounded and never logged. Tokens are returned to the caller,
 * which is responsible for storing them in the credential vault.
 */

export interface UpstreamOAuthMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported?: string[];
}

export interface OAuthTokenResult {
  accessToken: string;
  tokenType: string;
  expiresIn?: number;
  refreshToken?: string;
  scope?: string;
}

const MAX_METADATA_BYTES = 65536;
const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

function endpoint(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value) throw new ContractViolation('invalid_' + label);
  try { assertSafeTarget(value); } catch { throw new ContractViolation('unsafe_' + label); }
  return value;
}

async function readJson(response: Response, limit: number): Promise<Record<string, unknown>> {
  let raw: string;
  try { raw = await responseTextLimited(response, limit); }
  catch (error) {
    if (error instanceof BodyLimitError) throw new ContractViolation('response_too_large');
    throw new ContractViolation('upstream_read_failed');
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch { throw new ContractViolation('invalid_metadata'); }
}

export async function discoverOAuthMetadata(resourceUrl: string, network?: NetworkPort): Promise<UpstreamOAuthMetadata> {
  const origin = new URL(resourceUrl).origin;
  const doFetch = network ? network.fetch.bind(network) : fetch;
  const get = async (path: string): Promise<Record<string, unknown>> => {
    const response = await doFetch(origin + path, {
      headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new ContractViolation('metadata_unavailable');
    return readJson(response, MAX_METADATA_BYTES);
  };
  const protectedResource = await get('/.well-known/oauth-protected-resource');
  const authorizationServer = await get('/.well-known/oauth-authorization-server');
  const issuer = typeof protectedResource.resource === 'string' ? protectedResource.resource : origin;
  const scopes = authorizationServer.scopes_supported;
  return {
    issuer,
    authorizationEndpoint: endpoint(authorizationServer.authorization_endpoint, 'authorization_endpoint'),
    tokenEndpoint: endpoint(authorizationServer.token_endpoint, 'token_endpoint'),
    ...(authorizationServer.registration_endpoint === undefined
      ? {} : { registrationEndpoint: endpoint(authorizationServer.registration_endpoint, 'registration_endpoint') }),
    ...(Array.isArray(scopes) && scopes.every(scope => typeof scope === 'string') ? { scopesSupported: [...scopes] } : {}),
  };
}

export function buildAuthorizationUrl(metadata: UpstreamOAuthMetadata, input: {
  clientId: string; redirectUri: string; state: string; codeChallenge: string;
  scopes?: readonly string[]; resource?: string;
}): string {
  if (typeof input.clientId !== 'string' || !input.clientId) throw new TypeError('invalid_client_id');
  if (typeof input.state !== 'string' || input.state.length < 8 || input.state.length > 256) throw new TypeError('invalid_state');
  if (!CHALLENGE.test(input.codeChallenge)) throw new TypeError('invalid_code_challenge');
  try { new URL(input.redirectUri); } catch { throw new TypeError('invalid_redirect_uri'); }
  const url = new URL(metadata.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (input.scopes && input.scopes.length > 0) url.searchParams.set('scope', input.scopes.join(' '));
  if (input.resource) url.searchParams.set('resource', input.resource);
  return url.href;
}

async function tokenRequest(tokenEndpoint: string, form: Record<string, string>, network?: NetworkPort): Promise<OAuthTokenResult> {
  endpoint(tokenEndpoint, 'token_endpoint');
  const doFetch = network ? network.fetch.bind(network) : fetch;
  const response = await doFetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new ContractViolation('upstream_oauth_error');
  const payload = await readJson(response, MAX_METADATA_BYTES);
  if (typeof payload.access_token !== 'string' || payload.access_token.length === 0 || payload.access_token.length > 4096) {
    throw new ContractViolation('invalid_token_response');
  }
  const expiresIn = payload.expires_in;
  const tokenType = typeof payload.token_type === 'string' && /^[A-Za-z]{1,32}$/.test(payload.token_type)
    ? payload.token_type : 'Bearer';
  return {
    accessToken: payload.access_token,
    tokenType,
    ...(typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0 ? { expiresIn } : {}),
    ...(typeof payload.refresh_token === 'string' && payload.refresh_token && payload.refresh_token.length <= 4096
      ? { refreshToken: payload.refresh_token } : {}),
    ...(typeof payload.scope === 'string' ? { scope: payload.scope.slice(0, 512) } : {}),
  };
}

export function exchangeCode(input: {
  tokenEndpoint: string; clientId: string; code: string; codeVerifier: string;
  redirectUri: string; resource?: string; clientSecret?: string;
}, network?: NetworkPort): Promise<OAuthTokenResult> {
  if (!VERIFIER.test(input.codeVerifier)) return Promise.reject(new TypeError('invalid_code_verifier'));
  if (typeof input.code !== 'string' || !input.code || input.code.length > 4096) return Promise.reject(new TypeError('invalid_code'));
  return tokenRequest(input.tokenEndpoint, {
    grant_type: 'authorization_code', client_id: input.clientId, code: input.code,
    code_verifier: input.codeVerifier, redirect_uri: input.redirectUri,
    ...(input.resource ? { resource: input.resource } : {}),
    ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
  }, network);
}

export function refreshAccessToken(input: {
  tokenEndpoint: string; clientId: string; refreshToken: string; resource?: string; clientSecret?: string;
}, network?: NetworkPort): Promise<OAuthTokenResult> {
  if (typeof input.refreshToken !== 'string' || !input.refreshToken || input.refreshToken.length > 4096) {
    return Promise.reject(new TypeError('invalid_refresh_token'));
  }
  return tokenRequest(input.tokenEndpoint, {
    grant_type: 'refresh_token', client_id: input.clientId, refresh_token: input.refreshToken,
    ...(input.resource ? { resource: input.resource } : {}),
    ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
  }, network);
}
