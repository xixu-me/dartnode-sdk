/**
 * OAuth 2.0 Authorization Code flow + automatic token refresh with DartNode client.
 *
 * Run Step 1 (after `npm run build`, prints authorization URL):
 *   node examples/oauth-flow.ts
 *
 * Run full exchange with a real callback code:
 *   DARTNODE_OAUTH_CLIENT_ID=dna_... \
 *   DARTNODE_OAUTH_CLIENT_SECRET=dns_... \
 *   DARTNODE_OAUTH_CODE=dnc_... \
 *   node examples/oauth-flow.ts
 */
import {
  AuthenticationError,
  DartNode,
  DartNodeAPIError,
  DartNodeError,
  DartNodeOAuth,
  type OAuthTokens,
} from '@dartnode/sdk';

async function oauthExample() {
  const oauth = new DartNodeOAuth({
    clientId: process.env.DARTNODE_OAUTH_CLIENT_ID ?? 'dna_your_client_id',
    clientSecret: process.env.DARTNODE_OAUTH_CLIENT_SECRET ?? 'dns_your_client_secret',
    redirectUri: 'https://yourapp.com/oauth/callback',
  });

  // Step 1: Generate CSRF state & redirect user to consent screen
  const state = DartNodeOAuth.generateState();
  const authorizeUrl = oauth.getAuthorizationUrl({
    scopes: ['account.read', 'services.read', 'services.power'],
    state,
  });
  console.log('Redirect user to:', authorizeUrl);

  const authCode = process.env.DARTNODE_OAUTH_CODE;
  if (!authCode) {
    console.log('\nSet DARTNODE_OAUTH_CODE to run the token exchange and API call.');
    return;
  }

  // Step 2: Handle callback & verify CSRF state
  const callbackUrl = `https://yourapp.com/oauth/callback?code=${encodeURIComponent(authCode)}&state=${state}`;
  const { code } = oauth.parseCallback(callbackUrl, { expectedState: state });

  // Step 3: Exchange authorization code for access + refresh tokens (server-side)
  const tokenResponse = await oauth.exchangeCode({ code });
  const initialTokens: OAuthTokens = DartNodeOAuth.toTokens(tokenResponse);

  // Step 4: Create a TokenProvider that refreshes proactively (~50-min mark)
  //         and persists rotated refresh tokens
  const tokenProvider = oauth.createTokenProvider(initialTokens, {
    onTokens: async (rotatedTokens) => {
      // Persist `rotatedTokens` to your database! The old refresh token is invalidated.
      console.log(
        'Persisting rotated tokens, expiresAt =',
        new Date(rotatedTokens.expiresAt).toISOString(),
      );
    },
  });

  // Step 5: Use the provider with the standard DartNode client
  const client = new DartNode({ tokenProvider });
  const account = await client.account.get();
  console.log('Authenticated as:', account.email);
}

oauthExample().catch((err: unknown) => {
  if (err instanceof AuthenticationError) {
    console.error('OAuth authentication failed. Verify your client credentials and token.');
  } else if (err instanceof DartNodeAPIError) {
    console.error('DartNode API request failed during OAuth flow.');
  } else if (err instanceof DartNodeError) {
    console.error('OAuth configuration or validation error.');
  } else {
    console.error('OAuth example failed with an unexpected error.');
  }
  process.exitCode = 1;
});
