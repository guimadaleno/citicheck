# Citicheck

Look up any Star Citizen citizen by handle and get their public RSI profile back as JSON: Citizen Record, organizations, whether they are on probation and until when, and their avatar both as a link and as the image itself. A small Cloudflare Worker, with nothing cached and every call logged.

> Citicheck is a fan project, not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen® and Roberts Space Industries® are trademarks of Cloud Imperium Rights LLC.
>
> RSI's Terms of Service forbid scraping or harvesting information about other users. Citicheck reads only public pages, three requests per lookup, and tells RSI who it is; running it is still at your own risk.

## Use

```bash
curl -H "Authorization: Bearer <your-key>" https://<your-worker>/citizens/ExampleCitizen
```

A handle is letters, digits, `-` and `_`, up to 60 characters, in any case: the answer spells it as RSI does. Every value below is made up.

```json
{
	"handle": "ExampleCitizen",
	"name": "Example Citizen",
	"citizen_record": 1234567,
	"url": "https://robertsspaceindustries.com/en/citizens/ExampleCitizen",
	"badge": { "name": "Kickstarted", "icon": "https://robertsspaceindustries.com/media/…/Kickstarter.png" },
	"avatar": { "url": "https://robertsspaceindustries.com/media/…/heap_infobox/avatar.png", "mime": "image/png", "base64": "iVBORw0KGgo…" },
	"enlisted": "2016-05-04",
	"location": { "country": "Canada", "region": "Ontario" },
	"languages": ["English", "French"],
	"website": "https://example.com",
	"bio": "Hauler by day,\nbounty hunter by night.",
	"probation": { "active": false, "until": null, "text": null },
	"organizations": {
		"main": { "visibility": "visible", "sid": "EXAMPLEORG", "name": "Example Organization", "rank": "Officer", "stars": 4, "members": 42, "logo": "https://…", "url": "https://robertsspaceindustries.com/orgs/EXAMPLEORG" },
		"affiliations": [
			{ "visibility": "redacted", "sid": null, "name": null, "rank": null, "stars": null, "members": null, "logo": null, "url": null }
		]
	},
	"checked_at": "2026-12-02T13:46:17Z"
}
```

- A field the profile doesn't show is `null` (`languages`: `[]`); `location` is `{ "country", "region" }`.
- `probation` is `{ "active": false, "until": null, "text": null }` for a citizen in good standing. On probation, `active` is `true`, `until` the end RSI shows (`"2030-01-15T18:00:00Z"`) and `text` RSI's banner as written. Any other restriction RSI may add shows as `active: true` with its own `text` and `until: null`.
- `organizations.main` is `null` without one. A `hidden` or `redacted` organization shows only its `visibility`: what the citizen chose to hide stays hidden.
- `avatar.base64` is `null` when the image couldn't be fetched (only from RSI's own hosts, at most 200 KB); the rest still answers.

### Errors

Always `{ "error": "…" }`, with `handle` once it is valid.

| Status | `error` | When |
|---|---|---|
| 400 | `invalid_handle` | The handle breaks the rule above; RSI isn't called |
| 401 | `unauthorized` | No `Authorization: Bearer` key, or a wrong one |
| 404 | `not_found` | RSI has no such citizen |
| 404 | `unknown_route` | Any path but `/citizens/{handle}` |
| 405 | `method_not_allowed` | Anything but `GET` |
| 429 | `rsi_rate_limited` | RSI asked to slow down |
| 500 | `not_configured` | No `KEY_<NAME>` secret holds a key of 16 characters or more |
| 500 | `internal` | Anything unexpected; the error goes to Workers Logs |
| 502 | `rsi_unavailable` | RSI failed or took over 10 s |
| 502 | `rsi_changed` | RSI answered, but its page no longer reads as a profile |

## How it behaves

- **Never cached.** Each lookup reads RSI anew: the profile, its Organizations tab and the avatar. Requests to RSI go out with `cache: 'no-store'`, and every answer carries `Cache-Control: no-store`.
- **Says who it is.** RSI sees every request as `Citicheck/1.0 (+https://github.com/guimadaleno/citicheck)`, never signed in.
- **Private by default.** Only callers holding a key get an answer, so a deployment never turns into an open scraper. Each caller has a secret of its own, `KEY_<NAME>`, given and revoked without touching the others.
- **Logged.** Each call leaves one line in Workers Logs, the Worker's Observability tab in the Cloudflare dashboard: `{ caller, handle, status, outcome, rsi_status, ms }`. `caller` is the `<NAME>` of the key used, in lowercase; `outcome` is `found`, `probation`, `not_found`, `invalid`, `unauthorized` or `error`. Cloudflare keeps them 3 days on the Free plan, 7 on Paid. The key is never logged.

## Run your own

You need Node.js 22.12 or later and a Cloudflare account.

1. Set `USER_AGENT` in `src/rsi.js` to a name and address of your own, so RSI knows whom to reach about your deployment.
2. Install, make a local key, and run it:
   ```bash
   npm install
   echo "KEY_LOCAL=$(openssl rand -hex 24)" > .dev.vars
   npm run dev
   ```
3. In another terminal, in the same folder, try it:
   ```bash
   . ./.dev.vars
   curl -H "Authorization: Bearer $KEY_LOCAL" http://localhost:8787/citizens/croberts68
   ```
4. Deploy, then give each caller a key of its own, not the local one, named after them:
   ```bash
   npm run deploy
   openssl rand -hex 24                # the new key: hand it to the caller
   npx wrangler secret put KEY_ALICE   # paste it when asked
   ```
   `<NAME>` is capital letters, digits and `_`; a secret named otherwise, or holding fewer than 16 characters, is ignored. `npx wrangler secret delete KEY_ALICE` revokes that key alone.

## Code

- `src/index.js`: route, key, log and errors.
- `src/rsi.js`: requests to RSI.
- `src/parse.js`: RSI's pages to data; where to look when RSI changes its markup.
- `src/avatar.js`: the avatar to base64.

## License

MIT, see [LICENSE](LICENSE).
