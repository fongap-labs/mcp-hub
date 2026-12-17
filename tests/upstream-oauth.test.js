import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuthorizationUrl, discoverOAuthMetadata, exchangeCode, refreshAccessToken,
} from '../src/connectors/upstream-oauth.ts';

const origin = 'https://mcp.upstream.example';
const metadata = {
  issuer: origin,
  authorizationEndpoint: origin + '/authorize',
  tokenEndpoint: origin + '/token',
};

async function withFetch(stub, run) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await run(); } finally { globalThis.fetch = original; }
}

test('metadata is discovered from the upstream documents', async () => {
  const seen = [];
  await withFetch(async url => {
    seen.push(String(url));
    if (String(url).endsWith('/.well-known/oauth-protected-resource')) {
      return Response.json({ resource: origin });
    }
    return Response.json({
      authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token',
      registration_endpoint: origin + '/register', scopes_supported: ['mcp:read', 'mcp:write'],
    });
  }, async () => {
    assert.deepEqual(await discoverOAuthMetadata(origin), {
      issuer: origin, authorizationEndpoint: origin + '/authorize', tokenEndpoint: origin + '/token',
      registrationEndpoint: origin + '/register', scopesSupported: ['mcp:read', 'mcp:write'],
    });
  });
  assert.equal(seen.length, 2);
});

test('unsafe endpoints are rejected at discovery', async () => {
  await withFetch(async url => String(url).endsWith('/oauth-protected-resource')
    ? Response.json({ resource: origin })
    : Response.json({ authorization_endpoint: 'http://169.254.169.254/authorize', token_endpoint: origin + '/token' }),
  async () => {
    await assert.rejects(discoverOAuthMetadata(origin), /unsafe_authorization_endpoint/);
  });
});

test('the authorization URL always carries PKCE S256', () => {
  const url = new URL(buildAuthorizationUrl(metadata, {
    clientId: 'client-1', redirectUri: 'http://127.0.0.1:8080/callback',
    state: 'state-abcdefgh', codeChallenge: 'c'.repeat(43), scopes: ['mcp:read'], resource: origin,
  }));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), 'c'.repeat(43));
  assert.equal(url.searchParams.get('state'), 'state-abcdefgh');
  assert.equal(url.searchParams.get('scope'), 'mcp:read');
  assert.equal(url.searchParams.get('resource'), origin);
  assert.throws(() => buildAuthorizationUrl(metadata, {
    clientId: 'client-1', redirectUri: 'http://127.0.0.1:8080/callback',
    state: 'state-abcdefgh', codeChallenge: 'short',
  }), /invalid_code_challenge/);
});

test('code exchange and refresh post the expected form', async () => {
  const requests = [];
  const responses = [
    { access_token: 'access-1', token_type: 'Bearer', expires_in: 3600, refresh_token: 'refresh-1' },
    { access_token: 'access-2', token_type: 'Bearer' },
    { error: 'invalid_grant' },
  ];
  await withFetch(async (url, init) => {
    requests.push({ url: String(url), body: init.body });
    return Response.json(responses.shift(), { status: 200 });
  }, async () => {
    const exchanged = await exchangeCode({
      tokenEndpoint: origin + '/token', clientId: 'client-1', code: 'code-1',
      codeVerifier: 'v'.repeat(43), redirectUri: 'http://127.0.0.1:8080/callback', resource: origin,
    });
    assert.deepEqual(exchanged, { accessToken: 'access-1', tokenType: 'Bearer', expiresIn: 3600, refreshToken: 'refresh-1' });
    const refreshed = await refreshAccessToken({ tokenEndpoint: origin + '/token', clientId: 'client-1', refreshToken: 'refresh-1' });
    assert.equal(refreshed.accessToken, 'access-2');
    await assert.rejects(refreshAccessToken({ tokenEndpoint: origin + '/token', clientId: 'client-1', refreshToken: 'bad' }),
      /invalid_token_response/);
  });
  const first = new URLSearchParams(requests[0].body);
  assert.equal(first.get('grant_type'), 'authorization_code');
  assert.equal(first.get('code_verifier'), 'v'.repeat(43));
  assert.equal(first.get('resource'), origin);
  assert.equal(new URLSearchParams(requests[1].body).get('grant_type'), 'refresh_token');
});

test('error responses never leak their body', async () => {
  await withFetch(async () => new Response('upstream secret detail', { status: 400 }), async () => {
    await assert.rejects(exchangeCode({
      tokenEndpoint: origin + '/token', clientId: 'c', code: 'x', codeVerifier: 'v'.repeat(43),
      redirectUri: 'http://127.0.0.1:8080/callback',
    }), error => error.message === 'upstream_oauth_error' && !error.message.includes('secret'));
  });
});
