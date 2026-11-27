# NorthLight-J.Byrt

A small static site: a landing page and a demo IT helpdesk. Plain HTML, CSS and JavaScript. There are no frameworks and no build step.

## Pages

- `index.html` + `index.js` – Northlight Studio website: hero, three services, four-question FAQ and a contact form (see "Website").
- `helpdesk.html` – ticket form (requester, issue, impact, urgency) and ticket list.
- `troubleshoot.html` – click-through decision tree for "no internet" (link, IP, router, internet, DNS).
- `crm.html` + `crm.js` – customer system: leads, accounts, contacts, opportunities, pipeline chart and support cases (see "CRM").
- `automation.html` + `automation.js` + `rules.json` – rules-driven automation, simulated Outbox and execution log (see "Automation").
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
- **Contact form:** name, email and message with inline validation. A valid submission is handed to the automation engine (see "Automation"), which creates a CRM lead and a Help Desk ticket in `helpdesk.tickets.v1` (P3, or P1 if the message says "urgent"), so both appear straight away. If the stored ticket data is damaged, the ticket is not created, nothing is overwritten and the visitor is told a team member will check by hand.
- **First visit:** the CRM keeps its demo data, because the lead is added through the CRM code. But if the Help Desk has never been opened, the enquiry becomes ticket HD-001 and the five demo tickets are not created. Use "Reset demo data" on the Help Desk page to bring them back.
- **Accessibility:** skip link, labelled form with `aria-invalid` errors, text and button colours at WCAG AA contrast or better in light and dark mode, and a layout checked at 320 to 390 px wide.
- All names, numbers and enquiries are fake.

## CRM (`crm.html`, `crm.js`)

A small customer system for the fictional studio. Plain HTML, CSS and JavaScript, with the chart drawn as inline SVG (no chart library). All data is fake and stored in the browser's `localStorage` under `crm.data.v1`.

- **Entities:** leads, accounts, contacts and opportunities. Opportunities move through five stages: Lead, Qualified, Quote, Won and Lost.
- **Convert:** the Convert button on a new lead creates a linked account, contact and opportunity (starting in Qualified or Quote) and marks the lead as Converted. The lead stays as a record. If an account with the same company name already exists, it is reused instead of duplicated.
- **Outcome reason:** when a deal is Won or Lost, a short reason (up to 140 characters) can be saved. Changing the stage again clears it, because it described the old outcome.
- **Support cases:** priority P1 to P3, status Open, In progress or Resolved, and a due time. A case that is not Resolved and past its due time is marked OVERDUE with a red border, a badge and text, so it is not shown by colour alone.
- **Chart:** a responsive bar chart of opportunities per stage. It redraws after every change and has a text description for screen readers.
- **Seed data:** on first load there are three fake leads and one open case that is already two hours overdue. There are no accounts or opportunities until a lead is converted. "Reset demo data" restores this.
- **Tests:** `node tools/test-crm.js` covers seeding, convert, stages, reasons, cases, overdue logic, persistence and damaged storage.

## Automation (`automation.html`, `automation.js`, `rules.json`)

A small rules-driven engine that runs when someone submits the contact form on the home page. **It is a simulation: no real emails or messages are ever sent.** The Outbox is just a list in `localStorage`, and all data is fake.

- **Rules are data.** `rules.json` lists each rule's trigger, conditions and actions. `automation.js` only knows generic building blocks (condition operators, four action types and `{{name}}`-style templates), so the keyword, priority, alert recipient and wording can be changed in `rules.json` without touching the code.
- **Rule 1, Standard enquiry:** creates a CRM lead (through the `crm.js` API, so the demo data is kept) and a Help Desk ticket in `helpdesk.tickets.v1` (impact low, urgency medium, so P3).
- **Rule 2, Urgent keyword:** if the message contains the word "urgent" in any capitalisation, the ticket is escalated to P1 (with an "Automation" note on the ticket) and a simulated alert is added to the Outbox. Matching is by whole word, so "urgently" does not match, but "non-urgent" does.
- **Rules run in order** and share what earlier rules created. If rule 1 is disabled, the escalation is skipped and logged as skipped.
- **Execution log:** every rule that runs writes a timestamped entry (rule, trigger, matched conditions, and what each action did or why it failed or was skipped). The latest 200 are kept in `automation.log.v1`; the Outbox (`automation.outbox.v1`) keeps the latest 100.
- **Safe fallback:** the page loads `rules.json` with `fetch`. When that is not possible, such as opening the files straight from disk (`file://`), a built-in copy is used and the dashboard says so. A test makes sure the copy stays identical to `rules.json`. Rules with unknown actions or fields are ignored with a warning.
- **Failures are contained:** if the Help Desk data is damaged, that action is logged as failed, nothing is overwritten and the CRM lead is still created.
- **Dashboard:** `automation.html` shows the active rules, a test trigger with normal and urgent examples, the Outbox and the execution log, each with a clear button.
- **Tests:** `node tools/test-automation.js`.

## Cloud readiness and CI/CD

- **`health.json`:** app name ("Northlight Studio IT"), version `1.0.0`, build date and status. The page footer reads the version and date from it. When pages are opened from a file, the footer simply shows the app name and environment.
- **`config.js`:** shared settings: app name, environment label, every storage key, and the default Help Desk response targets. It loads before the other scripts on every page. Each module keeps the same built-in defaults as a fallback, and `tools/test-cloud.js` fails if they ever differ from `config.js`.
- **Export all data:** the button in the footer of every page downloads everything in the browser's `localStorage` as one file, `northlight-backup-YYYY-MM-DD.json`, with the app name, version, export time and one entry per key. The staff login session is not included. The backup contains the fake demo staff accounts (password hashes and authenticator secrets), so treat it like any other file with credentials in it.
- **`northlight.cloud.json`:** an Azure-style specification (resource group `rg-northlight-prod`, web app `app-northlight-prod`, storage account `stnorthlightprod`), each with the tags `owner`, `env` and `cost-center`. It is a description only. Nothing is deployed to Azure, and the live site runs on GitHub Pages.
- **`node tools/check-cloud.js`:** the governance checker. It exits with code 1 and prints each problem if a resource lacks a required tag, has an empty tag value, or breaks the naming rules (`rg-` plus lowercase letters, numbers and single hyphens, up to 90 characters; `app-` likewise, up to 60; `st` plus lowercase letters and numbers only, 3 to 24). It also checks that the file has a resource group, a web app and a storage account, that names are unique, and that each resource points at a resource group defined in the file. It exits with 0 when everything passes.
- **CI/CD gate (`.github/workflows/deploy.yml`):** a `check` job runs `node tools/check-cloud.js` and then every `tools/test-*.js` (including `test-tools.js`). The check job then installs Playwright and runs the security tests (see "Security"). The `deploy` job has `needs: check`, so if any check fails, nothing is deployed to GitHub Pages. The site itself has no runtime dependencies. Playwright is the only package, a dev-only dependency pinned in `package.json` and installed from `package-lock.json`.
- **Tests:** `node tools/test-cloud.js` covers the checker (including its real exit codes), `northlight.cloud.json`, `health.json`, `config.js`, the backup builder and the workflow gate.

## Security

The five main risks, with likelihood, impact and mitigations, are in [RISKS.md](RISKS.md).

- **Content-Security-Policy:** every page has a CSP `<meta>` tag: `default-src 'self'; script-src 'self'; style-src 'self'; ... object-src 'none'; base-uri 'self'; form-action 'self'`. Only our own scripts and styles run, with no `unsafe-inline` or `unsafe-eval`. Inline JSON-LD and SVG still work, because data blocks are not executed and SVG is inline markup. The troubleshooter's script moved from inline into `troubleshoot.js` for this. A `<meta>` policy cannot set `frame-ancestors` or reporting; use real response headers if the site moves to a host that can send them.
- **Text only:** the pages never use `innerHTML`; content from forms is always inserted as text.
- **Playwright tests (`tests/`):**
  - `tests/security.spec.js` has the five security tests: (a) XSS prevention in the contact form and Help Desk form, (b) a Sales user cannot reach the IT Admin section, (c) empty required forms show clear errors, (d) every page has a strict CSP meta tag and the browser enforces it, (e) secret scanning of all tracked files.
  - `tests/smoke.spec.js` checks that the existing features still work under the CSP, and that dot-files, `node_modules` and paths outside the repository are not served.
  - **Only our own site is ever tested.** `BASE_URL` defaults to a tiny built-in static server (`tests/server.js`) and is validated against an allowlist (`localhost`, `127.0.0.1` and our GitHub Pages host). Any request to another origin is blocked and fails the test.
- **Run them:** `npm ci`, then `npx playwright install chromium`, then `npm run test:security`. To test the published site instead: `BASE_URL=https://bimbilimbi.github.io/NorthLight-J.Byrt/ npm run test:security`. Set `PW_CHANNEL=msedge` to use an installed Edge instead of downloading Chromium.
- **Secret scanning:** `tests/secret-scan.js` looks for private keys, cloud and GitHub tokens, bearer tokens, URL credentials and hard-coded passwords in every tracked file and every new file that is not git-ignored. It never prints the secret it found. The fake demo passwords and authenticator seeds are allowed only in the specific files that need them (`staff.js`, `staff.html`, `tools/test-staff.js`), and the test fails if one is copied anywhere else.
- **The tests were checked by breaking things:** switching a page to `innerHTML`, letting every user be an admin, removing a form's checks, removing or weakening a CSP, committing a key, and copying a demo password into another file each made the matching test fail.
- **Contact form fix:** field errors on the home page now appear on submit and clear as you type, not when a field loses focus. The blur message pushed the Send button down before the click finished, so the first click could miss.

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

Node.js scripts using only built-in modules. They are **strictly read-only**: they read system state, send pings and do one DNS lookup, and never change a setting. They are meant to be run from a clone of the repository. Because the Pages workflow publishes the whole repository root, the files are also reachable on the website, but nothing on the site links to them or runs them.

- `node tools/pc-health.js [--save]` – OS info, free disk space, firewall status, last update date and pending restart. Exit code 1 if anything is a WARN. It does not search for pending updates online.
- `node tools/network-doctor.js [--save]` – 5-step ladder: interface connected, valid IP (flags 169.254.x.x), ping gateway, ping 1.1.1.1, resolve/ping a domain. Prints PASS or FAIL per step and names the first failing step. Exit code is the first failing step number, or 0. Some routers ignore ping, so a step 3 failure with steps 4 and 5 passing is noted as probably harmless.
- `--save` writes `pc-health-report-YYYY-MM-DD.txt` or `network-doctor-report-YYYY-MM-DD.txt` in the current folder (git-ignored). It is the only file the tools ever write.
- `node tools/test-tools.js` – tests for both tools using fake command output (no real network or system needed).

## Run locally

Open `index.html` in a browser. No server is needed.

## Deployment

Pushing to `main` deploys the site to GitHub Pages through `.github/workflows/deploy.yml`.

One-time setup: in the repository, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
