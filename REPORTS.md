# Reports

How each ready-made figure is worked out. The same text appears under every report in the app and in its PDF. Amounts in different currencies are never added together, and a rate with nothing to divide by stays empty.

## Sales analytics

- **Pipeline value:** Open deals right now. Value is the one-time deal value. Weighted value is each deal's value multiplied by its stage probability. Recurring value is not included.
- **Win rate and sales cycle:** Win rate is deals won divided by deals won plus deals lost, by closing date in the period. Open deals are not in the denominator. The sales cycle is the average number of days from creating to winning a deal.
- **Average deal size:** Deals won in the period with a one-time value above zero. Average is signed value divided by the number of those deals. Signed value is not money received.
- **Stage conversion:** Deals created in the period that ever reached each stage or a later one. The step rate divides by the stage before, the overall rate by the first stage. Lost is an exit, so it is not a stage here. Recent deals may still move on.
- **Lost deal reasons:** Deals lost in the period by the reason recorded on the deal. Share is out of all deals lost in the period.
- **Revenue forecast:** Open deals by the month they are expected to close. Weighted value uses each stage's probability. This is an estimate from your own dates and probabilities, not a promise. Past months hold deals whose date has gone by.
- **Signed value by salesperson:** Deals won in the period, credited to the person who owns the deal now. Value is signed one-time value, not money received.

## Revenue analytics

- **Revenue by business:** Collected is payments received in the period less refunds made in the period. Outstanding is what is still owed on issued invoices today, and overdue is the part of it past its due date.
- **Invoiced by product:** Lines on invoices issued in the period, after discount and before tax. Void and draft invoices are left out. This is what was billed, not what was paid.
- **Invoiced by service:** The same lines as Invoiced by product, added up by the product's category.
- **Recurring revenue and churn:** Per month is every active or past due subscription as a monthly amount before tax: quarterly divided by 3, yearly by 12. Per year is that times 12. Churn is subscriptions running when the period began that were canceled during it, divided by all that were running when it began.
- **Outstanding receivables:** What is still owed today on issued invoices, by how far past the due date it is. Part payments are already taken off.
- **Customer lifetime value:** Everything collected from each client so far, less refunds. It looks back only: no future payments are guessed. Payments without a client appear as Not recorded. The first 500 clients by amount are shown.
- **Repeat customer revenue:** A payment counts as repeat when the same client had already paid at least once before it. Refunds are not taken off here, and payments without a client are left out.

## Marketing reports

- **Leads by source:** Contacts added in the period by their recorded lead source. Qualified means the lead status is Qualified, or the lifecycle stage is sales qualified, opportunity or customer. Customers are counted by lifecycle stage.
- **Campaign performance and acquisition cost:** People had at least one recorded visit from the campaign. Paying customers are those of them with a payment. Cost per customer is the cost you entered divided by paying customers, and stays empty until there is one. Someone reached by two campaigns counts in both.
- **Landing page conversion:** Conversion is form answers sent from the page divided by page views in the period. Views are counted without cookies, so one person reloading counts twice.
- **Email response rate:** Conversations with at least one email sent in the period. Response rate is conversations where the contact wrote back after that email, divided by all of those conversations. Opens are not tracked.
- **Booked meetings by source:** Meetings added to the CRM in the period, by the lead source of the contact they are with.
- **Revenue attribution:** People added since the start of the period, credited to the first visit we know of, and everything they have signed and paid until today. This is single-touch attribution: later visits get no credit. The end of the period is always today.

## Sponsorship reports

- **Sponsorship income:** All sponsorships agreed or later (agreed, in production, published, completed). Average is agreed value divided by sponsorships that have one. Collected and outstanding come from the linked invoices.
- **Sponsorship conversion:** Sponsorships added in the period. Conversion is those that reached Agreed or later divided by all of them, including the ones still open.
- **Upcoming publishing commitments:** Sponsorships agreed or in production that are not published yet. A negative number of days means the date has passed.
- **Unpaid sponsorship invoices:** Issued invoices linked to a sponsorship that are not fully paid.
- **Revenue by brand:** All sponsorships agreed or later (agreed, in production, published, completed), by sponsor. Collected comes from the linked invoices.

## Activity reports

- **Activity by person:** Activities that happened in the period, by the person who logged them. Emails include those the CRM logged when they were sent or received.
- **Tasks by person:** Completed counts tasks finished in the period. On time is those finished by their due date divided by those that had one. Open and overdue are as of now.
- **Meetings:** Meetings that start in the period. Show rate is completed divided by completed plus no-shows. Mark meetings as completed or no show to make it useful.

## AI and automation reports

- **AI usage and cost:** Calls to Claude made by this workspace. Cost is tokens multiplied by the public list price, so your bill can differ. Without the settings permission you see only your own calls.
- **Automation results:** Runs started in the period, without tests. Success rate is succeeded divided by succeeded plus failed. Hours saved is succeeded runs multiplied by the minutes you entered in the workflow's settings, and stays empty until you enter them.

## Custom reports

Choose what to count (deals, contacts, payments, invoices, tasks, activities or meetings), a measure, one or two groupings, a status and a date. Every report shows the first 500 rows.

## Saved and scheduled reports

A saved report runs with the access of the person who opens it. A scheduled one runs at 7:00 in its owner's time zone, stores the result and leaves a notification in the app. It sends no email. The 24 newest results are kept.
