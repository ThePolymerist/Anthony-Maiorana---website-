# Website contact form

The Astro site stays static. A dedicated Worker handles `POST https://contact-api.anthonymaiorana.com/submit`. It accepts JSON from the exact configured site origins, validates Turnstile through Siteverify, applies the rate limits, then sends a plain-text email through Cloudflare Email Sending. The visitor's validated email becomes Reply-To. The subject starts with `[Website Inquiry]`. The Worker does not connect to the CRM or send visitor information to analytics. Existing CRM sync can apply its normal two-way exchange rules after a manual reply.

## Cloudflare setup

1. In Cloudflare Email Service, add the intended private inbox under **Destination addresses** and complete verification from that inbox. Onboard `contact-mail.anthonymaiorana.com` under **Email Sending** and confirm that it is ready. Review the proposed subdomain records before applying them. Outbound email sending needs no inbound forwarding rules.
2. Create a Managed Turnstile widget for `anthonymaiorana.com`. Use a separate widget for a Cloudflare preview hostname if staging. Keep the secret in the backend. The site key is public and is used by the Astro build.
3. From the repository root, run the following under the account that owns the website zone. This creates the dedicated Worker, its SQLite Durable Object class, its email binding and its custom domain. Leave the website build's form key unset until verification passes.

   ```sh
   npx wrangler deploy --config workers/contact/wrangler.jsonc
   npx wrangler secret put CONTACT_TO --config workers/contact/wrangler.jsonc
   npx wrangler secret put TURNSTILE_SECRET --config workers/contact/wrangler.jsonc
   openssl rand -hex 32 | npx wrangler secret put RATE_KEY --config workers/contact/wrangler.jsonc
   ```

   Enter the verified inbox and Turnstile secret through the prompt or the Worker's encrypted secrets UI. The config pins the sending address and the Worker always uses its single configured recipient. Keep the inbox, Turnstile secret and rate-limit secret out of tracked files, shell arguments and build environment variables. Rotate the rate-limit secret only when needed because outstanding IP counters become unreachable and clear on their scheduled alarms.

For a one-time release check, you can use the website's existing Cloudflare branch preview and the dedicated contact Worker. Set the public key in the website's contact-branch preview build settings and trigger a new branch build so it picks up the key. If the preview already exists, its own build command can be set to `PUBLIC_CONTACT_TURNSTILE_SITE_KEY=<public-key> npm run build` for the release check. Temporarily add the exact preview hostname to the Turnstile widget and its exact HTTPS origin to the Worker's `ALLOWED_ORIGINS`. Remove both entries after the preview passes and clear the preview-only build key. The production build key belongs under **Settings → Builds → Production**.

For ongoing, isolated preview testing, deploy a separate contact Worker from a local copy of its configuration in the same directory so relative paths still resolve. Give it a distinct Worker name and available custom hostname. Set `ALLOWED_ORIGINS` to the exact HTTPS preview origin, then use that Turnstile widget's secret and a separate rate-limit secret. Use the verified destination and sending domain from setup. For the preview Astro build, set `PUBLIC_CONTACT_TURNSTILE_SITE_KEY` to the preview widget's site key and `PUBLIC_CONTACT_ENDPOINT` to the preview Worker's full `/submit` URL. Ensure the preview URL itself resolves to the configured origin. Avoid adding broad preview hostname patterns to the production widget or Worker.

## Release checks

- Run `npm ci`, `npm run verify`, and `npx wrangler deploy --config workers/contact/wrangler.jsonc --dry-run`. For a local UI build, set `PUBLIC_CONTACT_TURNSTILE_SITE_KEY` to a Cloudflare test site key. Cloudflare dummy secrets return a fixed hostname and omit the action, so use the bundled test fixtures for local Siteverify response tests and verify the real hostname and action on the deployed preview.
- Verify the form and its profile links on desktop and mobile. Submit a clearly labeled test with a controlled Reply-To address. Check the actual Gmail inbox, open Gmail's Reply composer to verify its recipient, and confirm the subject and message. Close the composer unless a reply was authorized. Check that failed submissions preserve the visitor's input and that only an accepted backend send shows confirmation.
- Check invalid email, missing fields, a populated honeypot, excessive message and body sizes, an invalid and a reused token, wrong origins, and rate limiting. Expect a fourth verified submission in an hour to return HTTP 429 with Retry-After. The automated SQLite runtime tests also exercise the rolling daily limit without waiting a full day.
- Inspect generated HTML, bundled scripts, and API responses for recipient or secret exposure. Keep the destination out of screenshots, issue descriptions and public test logs. Confirm the site analytics and navigation still work.
- After the preview passes, set the production site's build variable `PUBLIC_CONTACT_TURNSTILE_SITE_KEY` to the production public key, leave `PUBLIC_CONTACT_ENDPOINT` unset for its production default, and release the reviewed commit through the existing site deployment. Verify the live page, do one labeled Gmail delivery and Reply-To test, and confirm Cloudflare Email Sending reports the delivery. Verify the production build trigger and deployed commit in the account. Shut down the temporary staging frontend and backend after verification if they were only for this release.

## Limits and rollback

- On Workers Free, Cloudflare Email Sending is free to account-verified destinations. Turnstile and SQLite-backed Durable Objects have free allocations. Workers HTTP requests, Durable Object requests, alarms, durations and storage operations count toward account-level quotas. Quota exhaustion can make the form temporarily unavailable. Review actual account plan and usage before release. The handler returns a generic failure when it cannot verify, rate limit or send. Live diagnostics report the failing stage and only safe Cloudflare error codes. They omit inquiry and network identifiers.
- Three submissions in any rolling hour and ten in any rolling 24 hours per Cloudflare-reported IP are enforced across locations. Only valid, verified, nonreplayed submission attempts consume an IP slot. A reserved slot counts if the email provider later fails. Visitors sharing an IP share an allowance, and different IPs have independent allowances. The limiter does not use a message database. It keeps only rate timestamps under an HMAC-derived object key and a spent-token marker under a token hash. Alarms remove these records after roughly 24 hours and five minutes respectively.
- The Worker awaits Cloudflare's email acceptance before confirming a submission. Gmail delivery is then tracked separately by Cloudflare. If a browser loses its connection after a successful send, a manually retried submission may send a second email with a fresh token.
- To roll back the frontend, clear `PUBLIC_CONTACT_TURNSTILE_SITE_KEY` from the production build and redeploy. The Contact page returns to professional links. Reverting the feature commit also restores the previous page. To stop submissions immediately, remove only the custom domain from the contact Worker or restore its last known working version. A normal Wrangler redeploy will reattach the custom domain declared in config. Keep the Durable Object migration history when redeploying an older configuration. Do not change the website's hostname, analytics configuration, or CRM infrastructure during rollback.

## Cloudflare references

- [Email Sending](https://developers.cloudflare.com/email-service/get-started/send-emails/)
- [Destination addresses](https://developers.cloudflare.com/email-service/configuration/destination-addresses/)
- [Email pricing](https://developers.cloudflare.com/email-service/platform/pricing/)
- [Turnstile server-side verification](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- [Turnstile testing keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
- [Durable Objects pricing and free quotas](https://developers.cloudflare.com/durable-objects/platform/pricing/)
