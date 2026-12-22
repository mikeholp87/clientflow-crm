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
- **AI:** off by default. Website text, emails and notes are passed as marked untrusted data, answers must match a fixed shape, and suggestions that cite no real finding are dropped. AI output is always a draft.
- **Headers:** frame blocking, nosniff, HSTS, and a CSP limited to framing, base, form and object rules. **There is no script-src policy yet.**
- **Secrets:** only `NEXT_PUBLIC_*` values reach the browser. In production give `DATABASE_ADMIN_URL` to the worker and migrations, never to the web app.

## Customer links and payments

- Quote, contract and invoice links carry a long random token. Anyone with the link can open the page, so revise a document or void an invoice to withdraw it. Tokens stay out of the audit log, and the pages send no referrer.
- Acceptance records the typed name, email address, time and version. It does not verify identity.
- Sent documents and issued invoices are locked by database triggers. Payments cannot be edited or deleted; corrections are refunds.
- Stripe keys are encrypted and cannot be read by any signed-in role. Card details never reach the CRM.

## Known gaps

- No external security review.
- No `script-src` CSP.
- Contact data is not encrypted at the column level; rely on disk encryption.
- Losing `ENCRYPTION_KEY` means reconnecting every integration. There is no key rotation yet.
