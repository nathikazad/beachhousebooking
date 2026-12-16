# Beachhouse Booking web app

Follow the [repository quick start](../README.md#start-a-feature-in-t3-code)
for local setup, test credentials and checks. Run the worktree commands from
the repository root. This app uses the Next.js Pages Router in [src/pages](src/pages/).

The deployment settings below are optional for hosted integrations. Local
worktrees use generated credentials and need no Vercel secrets.

## Custom GPT OAuth

The read-only GPT Action supports per-user OAuth without changing the website's
existing Supabase access paths. Configure these server-side Vercel variables:

```text
GPT_AUTHORIZED_USER_IDS=<comma-separated Supabase auth user UUIDs>
GPT_ACTION_OAUTH_CLIENT_ID=<OAuth client ID configured in the GPT>
GPT_ACTION_OAUTH_CLIENT_SECRET=<random OAuth client secret>
GPT_ACTION_OAUTH_SIGNING_SECRET=<separate random token-signing secret>
GPT_ACTION_OAUTH_REDIRECT_URIS=<exact callback URL shown by the GPT editor>
```

Configure the GPT Action with:

```text
Authorization URL: https://<deployment>/oauth/authorize
Token URL: https://<deployment>/api/gpt/oauth/token
Scope: gpt.read
Token exchange method: POST
```

`GPT_ACTION_API_KEY` remains an optional migration fallback. Remove it from
Vercel after the OAuth connection is verified so all GPT data requests require
an approved user token.
