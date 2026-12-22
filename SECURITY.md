# Security

- **Tenant isolation:** row-level security on every public table, composite foreign keys, and an integration test that checks every table with `org_id`.
- **Permissions:** role permissions are stored per organization and enforced by RLS. Only owners can change them. The last owner cannot be removed.
- **Restricted members** see only records tied to their businesses and cannot grant themselves access. Merging needs access to every business.
- **Authentication:** Supabase Auth, 10-character minimum passwords, optional authenticator codes checked on the server, rate limits in Postgres. Sign-up and reset responses do not reveal whether an account exists.
- **Invitations:** single use, tied to one email address, 7-day expiry; only a hash of the token is stored.
- **Input:** Zod on every action, parameterized SQL only, http(s)-only links, spreadsheet formulas neutralized in exports.
- **Outbound email:** the app can only write drafts. A database function approves them, checks permission, consent, recipient and demonstration status, and checks consent again before sending. If delivery is uncertain, the message is marked as such and never resent automatically.
- **Integration secrets:** AES-256-GCM, bound to their record. No database role used by the app can read the secret tables directly.
- **Website checks:** only public addresses on standard ports. The address is checked in the same lookup the connection uses, and again on every redirect. robots.txt is respected, and only shared mailboxes such as info@ are kept.
- **Workflows:** a run acts as the person who published it, with that person's current permissions. Email from a workflow or sequence always waits for approval. Daily run limits stop a mistake from spreading. Demonstration workspaces never send or call out.
- **Webhooks:** outgoing calls go only to addresses an administrator approved, over https to public hosts, and are signed. `ALLOW_PRIVATE_WEBHOOKS=1` lifts the public-host rule for a self-hosted n8n; every administrator can then reach your internal network from the worker, so set it only if you trust them. Incoming calls need a secret of which only a hash is stored, are limited in size and rate, and repeats with the same key are ignored.
- **Unsubscribe:** each business relationship has its own link. The page asks for a click, so mail scanners that open links do not unsubscribe people.
- **Assistant:** it has no general database access. Record text is marked as untrusted data, only links that a tool returned become clickable, and nothing changes until the person confirms. Conversations are private to their owner.
- **API keys:** only a hash is stored. Every permission check in Postgres is limited to the key's scopes, its business and its owner's current permissions, so a mistake in the API code cannot widen a key. A key cannot approve or send email, manage members or make other keys. Changes made through a key carry its name in the audit log. Removing a member stops their keys.
- **MCP:** the same keys and limits. An agent sees only the tools its key allows. There is no tool that sends, pays or deletes, so no tool call can do so even when text in a record tricks the agent.
- **Permission exceptions:** only an owner can give or take single permissions for a person.
- **Export and deletion:** only an owner can export or delete a workspace. The export leaves out secrets and link tokens and lists files by name only. Deletion asks for the typed name and removes everything at once, but not from backups you already made. An account cannot be deleted while it is the only owner of a workspace.
- **History limits:** off by default. An owner can have the audit log, runs, jobs, chats and notifications deleted after a chosen time.
- **AI:** off by default. Website text, emails and notes are passed as marked untrusted data, answers must match a fixed shape, and suggestions that cite no real finding are dropped. AI output is always a draft.
- **Headers:** frame blocking, nosniff, HSTS, and a CSP limited to framing, base, form and object rules. **There is no script-src policy yet.**
- **Secrets:** only `NEXT_PUBLIC_*` values reach the browser. In production give `DATABASE_ADMIN_URL` to the worker and migrations, never to the web app.

## Customer links and payments

- Quote, contract and invoice links carry a long random token. Anyone with the link can open the page, so revise a document or void an invoice to withdraw it. Tokens stay out of the audit log, and the pages send no referrer.
- Acceptance records the typed name, email address, time and version. It does not verify identity.
- Sent documents and issued invoices are locked by database triggers. Payments cannot be edited or deleted; corrections are refunds.
- Stripe keys are encrypted and cannot be read by any signed-in role. Card details never reach the CRM.

## Public forms and the customer portal

- Portal users have an account but no membership, so row-level security shows them no table at all. They read through a few database functions that all begin with the same check: the access row belongs to them, was accepted, and was not removed. Tests try another customer's ids for pages, tickets, replies and files.
- A portal invitation works once, for 14 days, for one email address. Only a hash is stored. Removing access takes effect on the next request.
- Internal notes, files on notes and files not marked as shared never leave the staff app. Uploaded files are always downloaded, never opened in the page.
- Someone who fills in a form is unverified. A known contact is linked but not changed, and an opt-out is never undone. A tick for email permission is accepted without a confirmation email.
- Forms are limited by address and by IP, contain a hidden trap field, and ignore repeats of the same submission. There is no captcha.
- `/f/` pages are the only ones other sites may show in a frame.
- A mailbox that makes tickets accepts mail from strangers and creates contacts for them. It ignores bounces and no-reply senders.

## Known gaps

- Uploaded files are not scanned for viruses.
- No external security review.
- No `script-src` CSP.
- Contact data is not encrypted at the column level; rely on disk encryption.
- Losing `ENCRYPTION_KEY` means reconnecting every integration. There is no key rotation yet.
