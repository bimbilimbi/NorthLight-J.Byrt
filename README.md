# NorthLight-J.Byrt

A small static site: a landing page and a demo IT helpdesk. Plain HTML, CSS and JavaScript. There are no frameworks and no build step.

## Pages

- `index.html` – landing page with navigation to the helpdesk.
- `helpdesk.html` – ticket form (requester, issue, impact, urgency) and ticket list.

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

## Run locally

Open `index.html` in a browser. No server is needed.

## Deployment

Pushing to `main` deploys the site to GitHub Pages through `.github/workflows/deploy.yml`.

One-time setup: in the repository, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
