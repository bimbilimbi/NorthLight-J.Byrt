# NorthLight-J.Byrt

A small static site: a landing page and a demo IT helpdesk. Plain HTML, CSS and JavaScript. There are no frameworks and no build step.

## Pages

- `index.html` + `index.js` – Northlight Studio website: hero, three services, four-question FAQ and a contact form (see "Website").
- `helpdesk.html` – ticket form (requester, issue, impact, urgency) and ticket list.
- `troubleshoot.html` – click-through decision tree for "no internet" (link, IP, router, internet, DNS).
- `staff.html` + `staff.js` – staff sign-in, roles, joiners and leavers (see "Staff access").

## Helpdesk behaviour

- **Priority** comes from impact and urgency:

  | Impact \ Urgency | High | Medium | Low |
  |---|---|---|---|
  | High | P1 | P1 | P2 |
  | Medium | P1 | P2 | P3 |
  | Low | P2 | P3 | P3 |

- **Response targets** (elapsed time): P1 15 minutes, P2 1 hour, P3 4 hours. Edit the `TARGETS` object in `helpdesk.js` to change them.
- **Statuses:** New, In progress, Resolved. Moving a ticket out of New records its response time.
- **Storage:** tickets are saved in the browser's `localStorage` under `helpdesk.tickets.v1`. Nothing is sent to a server.
- **Updates:** each ticket has an updates history where IT staff can add notes.
- **Export:** "Export JSON" downloads all saved tickets, including updates, as a JSON file.
- **Data:** all sample data is fake (five Northlight Studio scenarios). Use "Reset demo data" on the page to restore it.

## Design

All four pages share one stylesheet, `helpdesk.css` (the original file name is kept). It holds the colour tokens, the sticky header with logo and navigation, the footer, cards, forms and buttons. Light and dark mode follow the system setting, and every text and button colour pairing is at least 5.4:1 contrast. Each page repeats the same header and footer markup, so a navigation change needs the same edit in all four HTML files.

## Website (`index.html`)

The home page for a fictional 25-person design studio. No frameworks and no external scripts.

- **SEO:** title under 60 characters, meta description under 155, one H1, descriptive titles on every inline SVG, and FAQPage JSON-LD that matches the visible FAQ text word for word.
- **Contact form:** name, email and message with inline validation. A valid submission creates a ticket directly in the Help Desk's `localStorage` key (`helpdesk.tickets.v1`) with priority P3, so it appears in the Help Desk list straight away. If the stored ticket data is damaged, the form shows an error and leaves it untouched.
- **First visit:** if the Help Desk has never been opened, the enquiry becomes ticket HD-001 and the five demo tickets are not created. Use "Reset demo data" on the Help Desk page to bring them back.
- **Accessibility:** skip link, labelled form with `aria-invalid` errors, text and button colours at WCAG AA contrast or better in light and dark mode, and a layout checked at 320 to 390 px wide.
- All names, numbers and enquiries are fake.

## Staff access (`staff.html`)

A **browser-based learning model**. Real authentication runs on a server; checks in browser code can be bypassed. All data is fake.

- **Users:** six fake staff in three groups (Design, Sales, IT). Maya Okafor is the new starter. The demo logins are listed on the page.
- **Sign-in step 1:** username or email plus password, checked as `SHA-256(salt:password)` using the Web Crypto API. Only the salt and hash are stored, never the password. Failures show one generic message.
- **Sign-in step 2:** a TOTP code (RFC 6238, HMAC-SHA1, 30 s, 6 digits, ±1 step allowed, no reuse of a code). The demo helper panel shows the current code and a countdown for any user.
- **Roles:** only signed-in, active IT users can open the IT Admin section. The check is repeated on every admin action.
- **Joiners and leavers:** IT can add a joiner (temporary password shown once) and mark a leaver, who is blocked at sign-in immediately. You cannot mark yourself, and the last active IT user is protected. Re-activate is available for testing.
- **CSV import:** paste or upload `name,email,group,role,password` (password optional). Passwords are hashed, bad or duplicate rows are skipped with a reason, and limits are 100 rows and 100 KB.
- **Storage:** users, statuses and a 20-entry activity log are in `localStorage` (`staff.users.v1`, `staff.audit.v1`). The signed-in session is in `sessionStorage`. "Reset demo data" restores the seed.
- **Tests:** `node tools/test-staff.js` (hashing, RFC 6238 vectors, sign-in, roles, joiners, leavers, CSV).

## Tools (`tools/`)

Node.js scripts using only built-in modules. They are **strictly read-only**: they read system state, send pings and do one DNS lookup, and never change a setting. They are repo-only and are not deployed to the website.

- `node tools/pc-health.js [--save]` – OS info, free disk space, firewall status, last update date and pending restart. Exit code 1 if anything is a WARN. It does not search for pending updates online.
- `node tools/network-doctor.js [--save]` – 5-step ladder: interface connected, valid IP (flags 169.254.x.x), ping gateway, ping 1.1.1.1, resolve/ping a domain. Prints PASS or FAIL per step and names the first failing step. Exit code is the first failing step number, or 0. Some routers ignore ping, so a step 3 failure with steps 4 and 5 passing is noted as probably harmless.
- `--save` writes `pc-health-report-YYYY-MM-DD.txt` or `network-doctor-report-YYYY-MM-DD.txt` in the current folder (git-ignored). It is the only file the tools ever write.
- `node tools/test-tools.js` – tests for both tools using fake command output (no real network or system needed).

## Run locally

Open `index.html` in a browser. No server is needed.

## Deployment

Pushing to `main` deploys the site to GitHub Pages through `.github/workflows/deploy.yml`.

One-time setup: in the repository, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
