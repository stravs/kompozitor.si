# Kompozitor Monitor

From the repository root, run `npm run monitor -- --host` for a development preview with sample data. `npm run monitor:build` builds the separate production app. The public website uses neither this Worker nor this database. Run `node --test tests/monitor.test.mjs` for offline tests.

## Production setup

Create a Cloudflare Access self-hosted application for the entire `monitor.kompozitor.si` hostname. Restrict its policy to the operator. Record its application audience and the team issuer URL (`https://TEAM.cloudflareaccess.com`, no trailing slash). Assets and API requests require a signed Access JWT. The production dashboard never falls back to demo data.

Create D1 with `npx wrangler d1 create kompozitor-monitor`. Replace the placeholder database ID in `monitor/wrangler.jsonc`. From the repository root:

```sh
npx wrangler d1 execute kompozitor-monitor --remote --file monitor/schema.sql -c monitor/wrangler.jsonc
npm run monitor:build
npx wrangler deploy --dry-run -c monitor/wrangler.jsonc
```

Configure Worker secrets `ACCESS_ISSUER`, `ACCESS_AUD`, and `CF_READ_TOKEN`. Scope the token to the intended sites with Zone Read and Zone Analytics Read. Grant Account Analytics Read on each monitored account for Cloudflare Web Analytics. Verify access to the GraphQL datasets on the account. For optional Telegram notifications, configure `TELEGRAM_TOKEN` and `TELEGRAM_CHAT_ID`. Use the Workers dashboard or `npx wrangler secret put NAME -c monitor/wrangler.jsonc`. Never commit secret values. Deploy only the monitor with `npx wrangler deploy -c monitor/wrangler.jsonc`. Missing Access settings deny all requests. Verify an unauthenticated browser cannot see the dashboard and check the first scheduled run before relying on alerts.

## Google Search Console (optional)

Enable the Google Search Console API in Google Cloud. Use a Google account with access to each Search Console Domain property. URL-prefix properties alone do not work. Subdomains use their parent zone's property.

In Google Auth Platform, configure the audience as Internal for an account in your organization. For External apps, Testing normally limits refresh tokens to seven days. Use In production for ongoing monitoring. Add the read-only scope below under Data Access. Create a Web application OAuth client with this exact authorized redirect URI: `https://developers.google.com/oauthplayground`.

Open [OAuth Playground](https://developers.google.com/oauthplayground). In settings select Use your own OAuth credentials, enter the client ID and secret, and select Offline access and Consent. Authorize only `https://www.googleapis.com/auth/webmasters.readonly` and exchange the authorization code for tokens. Use the refresh token, not the access token. Remove the Playground redirect URI after setup.

Store the following JSON in a private file outside the repository. Never paste credentials into chat or commit them. After deploying the updated Worker, upload the secret from the repository root:

```json
{"client_id":"YOUR_CLIENT_ID","client_secret":"YOUR_CLIENT_SECRET","refresh_token":"YOUR_REFRESH_TOKEN"}
```

```sh
npx wrangler secret put GSC_OAUTH -c monitor/wrangler.jsonc < /secure/path/gsc-oauth.json
```

The collector exchanges the refresh token for a short-lived access token before each sync. It syncs one due site per five-minute check outside hourly analytics runs, storing results in existing D1 snapshots. No schema change. The oldest due site goes first. Hourly results refresh at most once per hour per site. Daily windows refresh once per Pacific date. Failed syncs keep prior results and retry on the next due sync. Removing the secret clears reports on the next successful collection. Refresh reads saved results only. Run `node --test tests/search-console.test.mjs tests/monitor.test.mjs` offline.

One period selector controls the dashboard and website details. Google compares 24 hours, seven days or 28 days with the preceding equal window. No percentage is shown for a zero baseline. The 24h view uses the last 24 completed hours at sync time, grouped by absolute hour and displayed in Pacific time. The daily windows end yesterday in Pacific time. Recent figures are preliminary and may change. The page filter includes HTTP and HTTPS on the exact hostname and www, so totals can differ from an unfiltered Domain property. Google AI (`scope: generativeAi`) is a subset of web totals, not additional referrals. Google reports this scope from May 18, 2026. A failed AI request shows dashes, not zero. The standalone Search Console panel shows five top queries and pages. Anonymized queries can be omitted.

## Interpretation and limits

Every five minutes the Worker discovers active zones visible to the token and checks their HTTPS apex, following redirects. A non-2xx final response or a ten-second timeout opens an incident. To monitor other websites in a zone, list their hostnames in `SUBDOMAINS` in `monitor/wrangler.jsonc`, for example `izba.kompozitor.si`. Each gets its own checks and traffic, shows its zone's expiry without separate renewal alerts, and shows a dash for mail, which stays with the zone. Hostnames outside the token's zones are ignored. Removing a zone from the token's scope removes its snapshot after successful discovery. Dashboard load and Refresh query Cloudflare for unsampled 24h and 7d traffic and 24h, 7d and 28d mail through the last completed hour. A verified mail window also supplies its shorter ranges. If sampled or unavailable, shorter windows are queried independently. Live results are never written to D1. Each view falls back to complete stored data for that range. Only 28d traffic always uses stored data. Refresh does not trigger a probe. Checks older than 15 minutes are marked stale.

Domain expiry comes from each registry's RDAP server, found through IANA's bootstrap list. It refreshes daily and retries hourly after a failure. A failed lookup keeps the last known date; expiry is reported unavailable only after seven days without a successful lookup. Renewal warnings start at 30 days. Analytics start fresh on the first scheduled run. The scheduled collector queries just the most recently completed hour after a ten-minute ingestion delay, never earlier history. Each site's D1 snapshot retains a rolling 720 hours. Only successful, untruncated responses with sample interval 1 on all returned groups for that site are accepted. A successful empty result records zero reported events; a failed or sampled result leaves a gap. Stored traffic and mail totals independently require all 24, 168 or 672 hours. A missing hour suppresses that total until the gap rolls out of the selected window. Website details show coverage. Delivery alerts still use observed failures during warm-up. Longer views group results into consecutive 24-hour blocks. Status and response readings remain live. Uptime history accumulates from actual probes; missing buckets are gray. Email alerts use only the last 24 hours. Cloudflare Web Analytics supplies visits and page views for the apex and www hostnames, or for a listed subdomain and its www hostname, excluding detected bots. Visits count arrivals, not unique visitors. Only pages with the Web Analytics beacon report data. Mail combines the last event for new outbound messages from Cloudflare Email Sending and Email Routing, excluding non-delivery reports, inbound mail, replies and forwards. Counts are per zone, not verified form submissions. With no sends, Monitor checks for Cloudflare MX records on the apex and cf-bounce hostname daily between hourly refreshes. Zero means Cloudflare mail DNS was detected; a dash means none was detected or data is unavailable. Subdomain-only senders and shared sending domains cannot be reliably attributed from apex DNS. Missing provider data is not counted as zero. Check provider permissions and plan retention if a source is unavailable.

## Visitor analytics

Opening website details requests live Cloudflare Web Analytics. When Search Console breakdowns are available, the visitor panel matches their exact reporting window: the 24 completed hours at Google sync time, or 7 or 28 Pacific calendar days through yesterday at sync time. Dates are shown on the panel. Google data can be preliminary or stale. Without a saved Google breakdown, Cloudflare reports through the last completed hour. The summary cards, AI traffic and standalone Search Console chart use the same duration but may have different cutoff times. Audience and Acquisition rank non-bot visits by country, device, browser, operating system and referring host. Country is approximate, not GPS. Missing referrers appear as Direct or unknown. Content ranks page views by path, without query strings or fragments. Performance shows the distribution of good, needs improvement and poor measurements per Web Vital. Not every visit reports every metric.

The scheduled Google sync saves country, device, page and query rows in the site's D1 snapshot. No new credentials or schema changes are needed. Pages and queries are limited to 100 each per window, based on the top results Google returns. Hourly results are aggregated from up to 25,000 rows per dimension. Combined tables match countries by ISO code, devices by case-insensitive name, and pages by path without query strings or fragments. They keep visits and clicks separate, recompute CTR and weight position by impressions. Missing rows are not zero. Opportunities highlight up to five queries at positions 4–15 and five top-ten pages below 2% CTR, each with at least 100 impressions. Slow pages require a Google click, 100 views and less than 75% good LCP.

Cloudflare breakdowns use the existing Account Analytics Read token and are not saved. A sampled, truncated or unavailable breakdown is not treated as zero. Live reporting windows may differ from stored totals. Map geometry is served locally from @svg-maps/world, adapted from [MapSVG](https://mapsvg.com/maps/world) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## AI traffic

Opening website details queries Cloudflare for the selected period through the last completed hour. Crawls count HTTP requests matching known OpenAI, Anthropic and Perplexity user agents, including unsuccessful requests. These names can be spoofed. Gemini has no separate crawler count. Referrals count non-bot Web Analytics visits from known AI domains, including Gemini. Missing referrers and unreported visits are not detected. Both sources cover the selected hostname and its www variant. A dash means unsupported, sampled, truncated or unavailable data. Nothing is stored in D1.

## Email alerts

Verify the recipient in Cloudflare Email Routing and set the Monitor Worker secret `ALERT_RECIPIENT` to that single address. Leave it unset to disable email notifications. The Worker sends through the Cloudflare email binding as `monitor@kompozitor.si`; no additional API token permissions are needed.

The dashboard records the first failed check. Email goes out after two consecutive failures and again when that outage recovers. Domain reminders use the 30, 14, 7 and 1 day thresholds, sending only the most urgent due reminder. Delivery failures trigger one email per open incident based on the last 24 hours. Rejected sends retry on subsequent checks while relevant. Accepted sends are recorded in D1 separately from Telegram. An accepted send is not proof of inbox delivery.

Telegram alerts fire once per open condition, not per failed check or email. Resolved incidents remain for 30 days. Use an independent uptime service for Cloudflare outages or missed Cron runs. The scheduled job is designed for a small portfolio; check Worker subrequest limits as it grows.
