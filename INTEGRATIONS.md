# Integrations

**No external account is connected.** "Simulated" means the code passes tests against a fake version of the service and has never talked to the real one.

| Integration | Phase | Needs | Status |
|---|---|---|---|
| Gmail, Google Calendar (read-only) | 2 | Google Cloud OAuth client; Google verification for restricted Gmail scopes before other users connect | Built, simulated |
| Cal.com bookings | 2 | A webhook created on the Integrations page | Built, simulated |
| VisiScan | 3 | API key with `scans:read` and `scans:write` | Built, simulated |
| DataForSEO business listings | 3 | API login and password, paid per search | Built, simulated |
| Anthropic API (Claude) | 3 and 5 | API key | Drafting built, simulated; assistant not built |
| Stripe | 4 | Restricted key and webhook secret per business | Built; tested with signed simulated events only |
| n8n | 5 | Instance URL, signing secret | Not built |
| WordPress | 6 | Application password or plugin token | Not built |

Works without external accounts: CSV exports from HubSpot, HighLevel and Google Contacts are recognized by the importer.

## Google

1. In Google Cloud, enable the Gmail and Calendar APIs and create a web OAuth client with redirect URI `APP_URL/api/google/callback`.
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, restart web and worker, then connect from the Integrations page.
3. Add yourself as a test user. Google requires a review before people outside your test list can grant Gmail access.

Mail is stored only when the sender is already a contact. HTML mail is reduced to text, and attachments are not imported.

## Cal.com

Create the webhook on the Integrations page, then paste its address and secret into Cal.com for booking created, rescheduled and canceled. Requests with a wrong signature are rejected, and repeated deliveries are ignored. An unknown attendee becomes a new contact.

## VisiScan

Save the key on the Integrations page. The CRM starts a scan, waits while VisiScan works, and asks a person to confirm the business profile when VisiScan requires it. Scores that VisiScan did not measure are shown as "not measured". `VISISCAN_URL` points the worker at another server for testing.

## DataForSEO

Save `login:password`. Each research run sends one search, only if its budget covers an assumed ceiling of $0.02 plus $0.001 per business, and records the cost DataForSEO reports. The ceiling is our assumption, so check current prices. An interrupted search is never bought twice.

Google Places, Apollo and Apify are not built. Export their results to CSV, or paste the websites into a research run.

## Claude

Save an API key, then turn AI on and set a monthly limit. The default model is Claude Opus 5.6, which needs 30-day data retention on the Anthropic account. Requests use Anthropic's server-side fallback: if a safety check declines a request, another Claude model may answer it. Usage and estimated cost are recorded for each request. The limit is checked before a request, so simultaneous requests can pass it slightly.

Claude receives only the records needed for the task: names, job title, company, website findings, deal notes, and the last five emails when drafting an email. It has no tools and no database access. Ollama is not built.

## Stripe

Each business connects its own Stripe account on the Integrations page.

1. In Stripe test mode, create a restricted key that can write Checkout Sessions and Refunds and read Invoices. Paste it under **Connect**.
2. Open **Webhook**, add the address shown there to Stripe with the listed events, and paste the signing secret back.
3. The status reads "Receiving events" only after a signed event has arrived.

Live keys are refused unless `APP_ENV=production`, and demonstration workspaces cannot connect. Customers pay on Stripe's page. Money is recorded only from signed webhooks, never from the return page. Event ids and payment ids are both unique, so repeats are ignored. Stripe subscriptions must bill monthly, quarterly or yearly; others are ignored.

Tax is a percentage you enter on each line. Stripe Tax is not used.

## Local test mailbox

In development, add a test mailbox to deliver to and read from the mail catcher at http://127.0.0.1:54333.
