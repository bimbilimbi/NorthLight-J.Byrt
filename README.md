# NorthLight-J.Byrt

A small static site: a landing page and a demo IT helpdesk. Plain HTML, CSS and JavaScript. There are no frameworks and no build step.

## Pages

- `index.html` – landing page with navigation to the helpdesk.
- `helpdesk.html` – ticket form (requester, issue, impact, urgency) and ticket list.
- `troubleshoot.html` – click-through decision tree for "no internet" (link, IP, router, internet, DNS).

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
