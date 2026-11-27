# Risk register: Northlight Studio

Northlight Studio is a fictional 25-person design studio. This repository is a **learning model with fake data**, but the risks below are the ones a real studio of this size would face, and each one says what this project does about it and what is left over.

- **Owner:** `northlight-it` (the same value as the `owner` tag in `northlight.cloud.json`)
- **Last reviewed:** 2026-11-27. Review every quarter, and after any security incident.
- **Scale:** Likelihood and Impact are each Low (1), Medium (2) or High (3). Rating = Likelihood x Impact: 1-2 Low, 3-4 Medium, 6-9 High.

| ID | Risk | Likelihood | Impact | Rating | Residual after mitigations |
|----|------|-----------|--------|--------|----------------------------|
| R1 | Phishing | High (3) | High (3) | **High (9)** | Medium |
| R2 | Malware and malicious attachments | Medium (2) | High (3) | **High (6)** | Medium |
| R3 | Client-side authentication bypass | High (3) | Medium (2) | **High (6)** | High in this demo (accepted, fake data); Low with a real identity provider |
| R4 | XSS and untrusted input | Medium (2) | High (3) | **High (6)** | Low |
| R5 | Misconfigured cloud and leaked secrets | Medium (2) | High (3) | **High (6)** | Medium |

---

## R1. Phishing

**What can happen.** A staff member gets a convincing email (a fake client invoice, a shared-file link, a "your password expires" notice) and enters their password or opens a link. The attacker gets the mailbox, client files and the ability to send fraudulent invoices from a trusted address.

**Why it matters here.** Studio staff constantly open attachments and links from clients and suppliers. The Help Desk demo data models this exact case: a ticket where three people received an invoice email and one opened the attachment.

**Likelihood: High.** Email is the most common way in, and a small team has no dedicated security staff to spot it. **Impact: High.** Stolen credentials expose client work, and invoice fraud means direct money loss.

**Mitigations**
1. **Multi-factor authentication on every account.** The Staff page demonstrates the two-step flow (password, then a time-based code). Use phishing-resistant keys (FIDO2) for IT admins and finance.
2. **Email protection:** SPF, DKIM and DMARC set to reject for the studio's domain, an "external sender" banner, and link and attachment scanning.
3. **Verify money changes by phone.** Any change to bank details or an unusual invoice is confirmed by calling a number already on file, never one from the email.
4. **Training and drills:** a 15-minute briefing at joining and a simulated phishing email every quarter. Track who reports it, not who clicks.
5. **A clear report path.** "Report a suspicious email" goes straight to the Help Desk. The demo ticket shows the response playbook: do not open or forward, disconnect the affected laptop, quarantine the message for all mailboxes, run a malware scan. A message containing the word "urgent" is escalated to P1 by the automation rules.
6. **Least privilege,** so one stolen account cannot reach every client's files.

**Residual risk: Medium.** Training and MFA reduce but never remove it. Watch the number of reports and the time to report (target: under the 15-minute P1 response).

---

## R2. Malware and malicious attachments

**What can happen.** A staff member opens an infected file (a fake PDF, an archive, an Office document with macros, a "font" or "plugin" download). Ransomware then encrypts the shared design files, or an information stealer takes browser sessions and saved passwords.

**Why it matters here.** Design studios exchange large files of many types, work to tight deadlines and often use powerful machines with relaxed restrictions. Losing the shared asset store for days could stop all client work.

**Likelihood: Medium. Impact: High.**

**Mitigations**
1. **Endpoint protection** (anti-malware with behaviour detection) on every laptop, plus the built-in firewall on. `tools/pc-health.js` checks firewall state, free disk space, the last update date and pending restarts.
2. **Patch quickly.** Install operating system and application updates within 14 days. The checker currently warns after 60 days, so tighten `STALE_UPDATE_DAYS` in `tools/pc-health.js` to match the policy.
3. **No local administrator rights** for normal work, so malware cannot install itself everywhere.
4. **Attachment rules.** Block executable and script types (`.exe`, `.js`, `.vbs`, `.iso`, `.lnk`), disable Office macros from the internet, and scan attachments in a sandbox before delivery.
5. **Backups that ransomware cannot touch:** the 3-2-1 rule (three copies, two media, one offline or immutable), versioning and soft-delete on the cloud storage, and a restore test every quarter. The "Export all data" button shows the idea for this demo's browser data.
6. **Cloud storage stays private.** `northlight.cloud.json` sets `allowBlobPublicAccess: false` and `supportsHttpsTrafficOnly: true` for the storage account.

**Residual risk: Medium.** A fresh, never-seen malware sample can still get through, so the tested backups are the control that limits the damage.

---

## R3. Client-side authentication bypass

**What can happen.** Anyone can open the browser's developer tools and change what the page thinks about them: edit `localStorage` to make a Sales user an IT user, flip a leaver back to active, un-hide the admin section, or read the stored authenticator secrets.

**Why it matters here.** `staff.html` is a **learning model**, and says so on the page. Everything is decided in browser JavaScript: the roles, the leaver block, the password check and the one-time codes. Specifically:
- Passwords are checked with salted SHA-256, which is fast to guess offline. A server would use argon2 or bcrypt.
- Each user's authenticator secret is stored next to their password hash, so the second step does not protect against someone who can read the data.
- The demo passwords are published in `staff.js` and on the page, on purpose.
- The "Export all data" backup contains these hashes and secrets.

**Likelihood: High** (trivial for any visitor). **Impact: Medium**, because no real accounts or data are involved. It would be **High** if anyone copied this pattern for real.

**Mitigations**
1. **Do not use this model for real access control.** Real sign-in belongs on a server or identity provider (for example Microsoft Entra ID with OpenID Connect), with **every request authorised on the server**, not just the page.
2. **Store secrets server-side:** password hashes (argon2 or bcrypt) and authenticator secrets in a managed vault, never in the browser.
3. **Rate limiting and lockout** on sign-in, short-lived sessions in `HttpOnly`, `Secure`, `SameSite` cookies, and leavers disabled at the identity provider so the block applies everywhere at once.
4. **Test what the model can guarantee.** The Playwright access-control test signs in as a Sales user and checks that the IT Admin section stays hidden, renders no admin data even if un-hidden, and that every admin action refuses the call. It also signs in as an IT user to prove the test is not passing by accident.
5. **Keep demo credentials fake and contained.** The secret scan allows these specific fake values only in the files that need them, and fails if one is copied anywhere else.

**Residual risk: High for this demo (accepted: fake data only). Low if replaced with a real identity provider.**

---

## R4. XSS and untrusted input

**What can happen.** A visitor types script-like text into the public contact form. If a staff-facing page (Help Desk, CRM, Automation log) later inserts that text as HTML, the script runs in a staff member's browser and can act as them.

**Why it matters here.** The contact form feeds a CRM lead, a Help Desk ticket and the automation Outbox and log. The people who read those pages are the privileged ones.

**Likelihood: Medium. Impact: High.**

**Mitigations**
1. **Text only.** All pages build their content with `textContent` and DOM calls. There is no `innerHTML`, `insertAdjacentHTML`, `document.write` or `eval` anywhere in the site code, and automation templates fill in plain text only.
2. **Strict Content-Security-Policy** on all six pages: `script-src 'self'`, no `unsafe-inline`, no `unsafe-eval`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. This is why the one inline script (the troubleshooter) was moved to its own file.
3. **Input validation:** required fields, an email format check, minimum and maximum lengths, and a limit on the size of the CSV import.
4. **Tested.** The Playwright XSS test submits `<script>` and `<img onerror>` text through the contact form and the Help Desk form, then checks every page that shows it: nothing executed, no element was created from the text, and the text is displayed as-is. A deliberate break (switching a page to `innerHTML`) makes that test fail.

**Known gaps.**
- A `<meta>` CSP cannot set `frame-ancestors` or reporting. On a host that can send real headers (for example an Azure web app), add them there, along with `X-Content-Type-Options` and `Strict-Transport-Security`.
- If lead data is ever exported to a spreadsheet, cells starting with `=`, `+`, `-` or `@` can run as formulas. Prefix them with `'` on export.

**Residual risk: Low.** Two independent layers (text-only rendering and CSP) must both fail.

---

## R5. Misconfigured cloud and leaked secrets

**What can happen.** A storage account is left publicly readable, a resource has no owner or cost tag so nobody notices it, a key or password is committed to the repository, or a deployment publishes more than intended.

**Why it matters here.** A small team moves quickly and has no cloud specialist, which is when settings drift. Specific examples in this project:
- The GitHub Pages deployment uploads the **whole repository root** (`path: '.'`), so folders such as `tools/`, `tests/` and files such as `rules.json`, `northlight.cloud.json` and even `.gitignore` are public on the website. This was confirmed by running the Playwright suite against the live site. Nothing secret is in them, and `.git`, `.github`, `.env` and `node_modules` are not served, but the pattern would expose anything added later (for example a committed `.env`).
- The demo staff passwords are in the source on purpose (see R3).

**Likelihood: Medium. Impact: High.**

**Mitigations**
1. **Governance as code.** `northlight.cloud.json` describes the resource group, web app and storage account with secure settings (HTTPS only, TLS 1.2, no public blob access). `tools/check-cloud.js` fails the build if a resource lacks an `owner`, `env` or `cost-center` tag, has an empty tag, or breaks the naming rules.
2. **Secret scanning.** The Playwright secret-scan test checks every tracked file (and new files not yet committed) for private keys, cloud and GitHub tokens, bearer tokens, URL credentials and hard-coded passwords. It also fails if a known demo password appears outside its allowed files, and it never prints the secret it found. Turn on GitHub secret scanning and push protection as well.
3. **No stored cloud credentials.** The workflow uses short-lived tokens (`id-token: write`) rather than saved keys, and starts with `contents: read`. Real secrets belong in GitHub Secrets or Azure Key Vault.
4. **A gate before deploy.** The `check` job (governance check, unit tests, Playwright security tests) must pass before the `deploy` job starts. Protect `main` so that changes also need a review.
5. **Tighten publishing (recommended).** Publish only the website files again instead of the whole root. The earlier version of `deploy.yml` did this with a staging step.
6. **Supply chain.** Playwright is the only dependency (development only), pinned to an exact version and installed from the lockfile with `npm ci`. Run `npm audit` and keep it updated.

**Residual risk: Medium.** The checks catch known classes of mistake. A new kind of misconfiguration is still possible, so review the spec and the policy each quarter.

---

## How the controls are checked

| Check | Covers | Run with |
|-------|--------|----------|
| XSS prevention (Playwright) | R4 | `npm run test:security` |
| Access control (Playwright) | R3 | `npm run test:security` |
| Input validation (Playwright) | R4 | `npm run test:security` |
| CSP meta tag on every page, and enforced (Playwright) | R4 | `npm run test:security` |
| Secret scanning (Playwright) | R5, R3 | `npm run test:security` |
| Cloud governance (tags and names) | R5 | `node tools/check-cloud.js` |
| Unit tests (staff, CRM, automation, tools, cloud) | R3, R4, R5 | `node tools/test-*.js` |
| All of the above, before every deploy | R1-R5 | the `check` job in `.github/workflows/deploy.yml` |

Phishing (R1) and malware (R2) are mainly handled by people and endpoint controls, so no automated test in this repository can prove them. They are covered by the process in the mitigations above.
