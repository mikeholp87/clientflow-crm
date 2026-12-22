# Integrations

**No external account is connected.** "Simulated" means the code passes tests against a fake version of the service and has never talked to the real one.

| Integration | Phase | Needs | Status |
|---|---|---|---|
| Gmail, Google Calendar (read-only) | 2 | Google Cloud OAuth client; Google verification for restricted Gmail scopes before other users connect | Built, simulated |
| Cal.com bookings | 2 | A webhook created on the Integrations page | Built, simulated |
| VisiScan | 3 | API key with `scans:read` and `scans:write` | Built, simulated |
| DataForSEO business listings | 3 | API login and password, paid per search | Built, simulated |
| Anthropic API (Claude) | 3 and 5 | API key | Drafting, workflow analysis and assistant built, simulated |
| Stripe | 4 | Restricted key and webhook secret per business | Built; tested with signed simulated events only |
| n8n | 5 | A Webhook node address, approved on the Webhooks page | Built; tested against a local server, never a real n8n |
| Webhooks in and out | 5 | Nothing | Built; tested locally |
| WordPress | 6 | The plugin from the Integrations page | Built; tested in a local WordPress Playground, never on a live site |

Works without external accounts: CSV exports from HubSpot, HighLevel and Google Contacts are recognized by the importer.

The **Integrations** page lists every service with its state. "Connected" means a call or event has succeeded, not only that a key was saved. Test buttons use free, read-only requests; VisiScan has no free test.

## REST API

Create a key under **API Keys**. The page also holds the full reference, and `/api/v1/openapi.json` the OpenAPI file.

```bash
curl "$APP_URL/api/v1/contacts?q=ana&size=25" -H "Authorization: Bearer $AUTOMOJIC_KEY"
```

- A key acts for the person who made it. It can do only what both its scopes and that person's current permissions allow, and it can be limited to one business.
- New keys only read. They can expire and be revoked at once. The key is shown once; only a hash is stored.
- Lists take `page` and `size` and return `data`, `page`, `size` and `total`. Errors return `error.code` and `error.message`.
- 120 requests a minute for each key.
- Nothing in the API sends email, takes payments or deletes records. Drafts wait for a person.

**Events.** On the Webhooks page, choose which events an approved address receives. They are signed like workflow calls (see below) and carry record ids, not details. A failed delivery is tried up to 6 times with the same id.

## MCP server

`APP_URL/api/mcp` speaks Streamable HTTP and takes the same keys. The **AI Agents** page lists the tools and the changes agents made.

```bash
claude mcp add --transport http automojic "$APP_URL/api/mcp" --header "Authorization: Bearer $AUTOMOJIC_KEY"
```

For Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.automojic]
url = "https://crm.example.com/api/mcp"
bearer_token_env_var = "AUTOMOJIC_KEY"
```

Tested with the official MCP client library, not yet with Claude Code or Codex themselves.

## Google

1. In Google Cloud, enable the Gmail and Calendar APIs and create a web OAuth client with redirect URI `APP_URL/api/google/callback`.
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, restart web and worker, then connect from the Integrations page.
3. Add yourself as a test user. Google requires a review before people outside your test list can grant Gmail access.

Mail is stored only when the sender is already a contact, unless **Turn new email into tickets** is on for that mailbox. HTML mail is reduced to text, and attachments are not imported.

## Cal.com

Create the webhook on the Integrations page, then paste its address and secret into Cal.com for booking created, rescheduled and canceled. Requests with a wrong signature are rejected, and repeated deliveries are ignored. An unknown attendee becomes a new contact.

## VisiScan

Save the key on the Integrations page. The CRM starts a scan, waits while VisiScan works, and asks a person to confirm the business profile when VisiScan requires it. Scores that VisiScan did not measure are shown as "not measured". `VISISCAN_URL` points the worker at another server for testing.

## DataForSEO

Save `login:password`. Each research run sends one search, only if its budget covers an assumed ceiling of $0.02 plus $0.001 per business, and records the cost DataForSEO reports. The ceiling is our assumption, so check current prices. An interrupted search is never bought twice.

Google Places, Apollo and Apify are not built. Export their results to CSV, or paste the websites into a research run.

## Claude

Save an API key, then turn AI on and set a monthly limit. The default model is Claude Opus 5.6, which needs 30-day data retention on the Anthropic account. Requests use Anthropic's server-side fallback: if a safety check declines a request, another Claude model may answer it. Usage and estimated cost are recorded for each request. The limit is checked before a request, so simultaneous requests can pass it slightly.

Claude receives only the records needed for the task: names, job title, company, website findings, deal notes, and the last five emails when drafting an email. The assistant can also look up the records the signed-in person may see, through fixed functions, and prepare changes for that person to confirm. It has no direct database access. Ollama is not built.

## n8n and other webhooks

**Calling out.** On the Webhooks page an administrator approves an address and receives a signing secret, shown once. Workflows can call only approved addresses. For n8n, use the production address of a Webhook node. Each call is a JSON POST with:

- `x-automojic-timestamp`: Unix time
- `x-automojic-signature`: `sha256=` and the HMAC-SHA256, in hex, of the timestamp, a dot and the raw body
- `idempotency-key`: the same for every retry of a step, so the receiver can ignore repeats

An n8n on a private address needs `ALLOW_PRIVATE_WEBHOOKS=1` on the web app and the worker. Read the warning in [SECURITY.md](SECURITY.md) first.

**Calling in.** Create a workflow that starts with "Webhook received", create its secret and publish it. Send a JSON object of at most 64 KB with `Authorization: Bearer <secret>`, and an `Idempotency-Key` if the event can arrive twice. Fields are available in steps as `{{payload.name}}`.

## Stripe

Each business connects its own Stripe account on the Integrations page.

1. In Stripe test mode, create a restricted key that can write Checkout Sessions and Refunds and read Invoices. Paste it under **Connect**.
2. Open **Webhook**, add the address shown there to Stripe with the listed events, and paste the signing secret back.
3. The status reads "Receiving events" only after a signed event has arrived.

Live keys are refused unless `APP_ENV=production`, and demonstration workspaces cannot connect. Customers pay on Stripe's page. Money is recorded only from signed webhooks, never from the return page. Event ids and payment ids are both unique, so repeats are ignored. Stripe subscriptions must bill monthly, quarterly or yearly; others are ignored.

Tax is a percentage you enter on each line. Stripe Tax is not used.

## WordPress and other websites

1. On the Integrations page, choose **Download plugin**. In WordPress, open Plugins, Add New, Upload Plugin. The CRM address is already filled in; change it under Settings, Automojic Forms.
2. Put `[automojic_form id="FORM_ID"]` on a page. The CRM shows the id on each form.
3. On any other website, paste the embed code from the form.

The CRM must be reachable from the visitor's browser over https. No WordPress password or key is needed, because forms send answers straight to the CRM.

First and latest visits are kept in the visitor's browser for 90 days, and only after `AutomojicForms.consent(true)`. The plugin calls it when a consent plugin that supports the WP Consent API reports marketing consent. Without consent, only the page with the form is recorded. With Global Privacy Control or Do Not Track, nothing about the visit is read or sent.

## Local test mailbox

In development, add a test mailbox to deliver to and read from the mail catcher at http://127.0.0.1:54333.
