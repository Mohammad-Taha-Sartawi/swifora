# Swifora Mail — self-hosted email for swifora.com

Swifora's email system, running entirely on our own server. It does not use
Google Workspace, Microsoft 365 or any paid mail host. It provides:

- mailboxes such as `admin@swifora.com`;
- an administration console at `https://admin.swifora.com`;
- webmail at `https://webmail.swifora.com`;
- standard IMAP and SMTP access for Outlook, Apple Mail, Thunderbird,
  iPhone/iPad and Android.

The system is built on **Mailu 2024.06**, a maintained open-source bundle of
Postfix, Dovecot, Rspamd, ClamAV and Roundcube. It runs with Docker Compose
next to the existing Swifora backend on the same VPS.

> **Status: prepared, not deployed.** Everything in this folder is ready for
> the server, but nothing has been installed there yet. The deployment needs
> four external actions from the owner first (DNS records, PTR, a decision on
> outgoing port 25, the DMARC change); see [Owner actions](#owner-actions).

---

## Contents

1. [Server inspection (Phase 1 results)](#server-inspection-phase-1-results)
2. [Architecture](#architecture)
3. [Technology choice](#technology-choice)
4. [Owner actions](#owner-actions)
5. [Installation](#installation)
6. [DNS configuration](#dns-configuration)
7. [Outgoing port 25](#outgoing-port-25)
8. [Firewall and port forwarding](#firewall-and-port-forwarding)
9. [Administration console](#administration-console)
10. [Dashboard](#dashboard)
11. [Webmail](#webmail)
12. [Email client configuration](#email-client-configuration)
13. [Creating accounts](#creating-accounts)
14. [Additional domains](#additional-domains)
15. [Backups and recovery](#backups-and-recovery)
16. [Maintenance](#maintenance)
17. [Security](#security)
18. [Testing and acceptance](#testing-and-acceptance)
19. [Troubleshooting](#troubleshooting)
20. [Sending the app's emails through Swifora Mail](#sending-the-apps-emails-through-swifora-mail)
21. [Removing the mail system](#removing-the-mail-system)

---

## Server inspection (Phase 1 results)

These results come from a read-only inspection of the new InterServer VPS
on 2026-11-30, after Swifora moved there from the GoDaddy VPS. Re-run the
check at any time with
`sudo bash deployment/mail/scripts/preflight.sh`.

| Item | Finding | Consequence |
|---|---|---|
| Server | InterServer KVM VPS (4 slices, New Jersey), Ubuntu 24.04.5 LTS, 2 vCPU, **7.8 GB RAM**, 142 GB free disk, host name `mail.swifora.com` | Enough for Mailu with ClamAV next to the backend; no swap file is needed (the installer adds one only under 6 GB). |
| Public IP | `199.231.184.215`, assigned directly to the interface; IPv6 `2604:a00:50:1f:b::1/80` | **No NAT and no CGNAT**, so no router port forwarding is needed. Mail is published on IPv4 only. |
| Existing services | nginx on 80/443 (`api.swifora.com`, certbot), Node backend on 127.0.0.1:3000, Docker 29 with Compose v5 (no containers), sshd | Mail integrates with the existing nginx and certbot. Nothing existing is changed. |
| Mail ports | 25, 465, 587, 993 free. The provider image ships a **host `postfix` that is running**. | `install.sh packages` stops and disables it so Mailu owns port 25. |
| Firewall | ufw active: 22, 80, 443 | The installer adds 25, 465, 587 and 993. |
| **Outgoing port 25** | **Blocked over IPv4** by InterServer's default policy (Gmail, Outlook, Yahoo MX time out); open over IPv6, which Mailu does not use. Port 587 outbound works. | Mail to external domains waits in the queue until InterServer lifts the block. See [Outgoing port 25](#outgoing-port-25). |
| Incoming port 25 | Cannot be tested until something listens and ufw allows it. | Verified by `smoke-test.sh --external` after deployment. |
| Reverse DNS (PTR) | Not set yet | Must become `mail.swifora.com`. Set it in the InterServer panel (VPS → **Reverse DNS**) after the `mail` A record exists. |
| DNS host | GoDaddy (`ns31/ns32.domaincontrol.com`) | All records are added in the GoDaddy DNS panel. |
| Existing mail DNS | **No MX, no SPF**, no mail/webmail/admin/autoconfig/autodiscover records. `_dmarc` exists with `p=quarantine; rua=mailto:dmarc_rua@onsecureserver.net` (GoDaddy default). The apex `swifora.com` points to the GoDaddy website service. | Nothing to remove. `_dmarc` must be **replaced**, which needs your approval. The apex A records stay as they are. |
| IP reputation | Not checked from the server. | Check `199.231.184.215` on [MXToolbox Blacklists](https://mxtoolbox.com/blacklists.aspx) and [Spamhaus](https://check.spamhaus.org/) before going live. |

---

## Architecture

```
                         Internet
     ┌──────────────┬────────┴─────────┬──────────────────────────┐
  25 SMTP     465/587 submission   993 IMAPS                 80/443 HTTPS
     │              │                  │                          │
     ▼              ▼                  ▼                          ▼
 ┌────────────────────────────────────────────┐   ┌──────────────────────────┐
 │ Mailu "front" (nginx + Dovecot proxy)      │◀──│ host nginx (existing)    │
 │ TLS for mail ports, auth, rate limiting    │   │ api.swifora.com → :3000  │
 │ published on 199.231.184.215 only;          │   │ webmail/admin/mail/      │
 │ web on 127.0.0.1:8080 only                 │   │ autoconfig/autodiscover  │
 └───────┬───────────────┬──────────────┬─────┘   │ → 127.0.0.1:8080         │
         │               │              │         │ certbot (Let's Encrypt)  │
   ┌─────▼────┐   ┌──────▼─────┐  ┌─────▼──────┐  └──────────────────────────┘
   │ smtp     │   │ imap       │  │ admin      │  console, SSO, autoconfig,
   │ Postfix  │──▶│ Dovecot    │  │ (Flask)    │  accounts DB (SQLite)
   └──┬───────┘   │ quotas,    │  └────────────┘
      │           │ sieve      │  ┌────────────┐
   ┌──▼────────┐  └────────────┘  │ webmail    │  Roundcube
   │ antispam  │                  └────────────┘
   │ Rspamd    │──▶ antivirus (ClamAV)   oletools (macros, no internet)
   │ SPF/DKIM/ │    redis    resolver (Unbound, DNSSEC)
   │ DMARC     │
   └───────────┘
 Data: /mailu (mail, data, dkim, certs, queue, filter, webmail) — root-only
 Config: /opt/swifora-mail (compose, .env, mailu.env, scripts)
 Logs: journald (tags mailu-front, mailu-smtp, mailu-admin, …)
```

- **Docker networks:** `default` is `192.168.203.0/24`. Separate `webmail`
  and `clamav` networks exist, and `oletools` is internal with no internet
  access. No database or container-management port is published.
- **Certificates:** one Let's Encrypt certificate covers all five
  hostnames. The host certbot obtains and renews it. A deploy hook copies it
  into Mailu and reloads Mailu's TLS listeners and the host nginx.
- **Restarts:** every container has `restart: always` and a health check.
  Docker is enabled at boot, so the stack comes back by itself after a
  reboot or a crash.

### Files in this folder

| Path | Purpose |
|---|---|
| `docker-compose.yml` | The Mailu stack. |
| `mailu.env.example` | Mailu settings. Copied to `/opt/swifora-mail/mailu.env` with a generated secret. |
| `.env.example` | Compose variables and hostnames (public IP, data path, versions). |
| `overrides/postfix/postfix.cf` | Retry, bounce and outgoing-pacing settings. |
| `nginx/` | Host nginx site, proxy snippet and the bootstrap site for the first certificate. |
| `fail2ban/` | Jails, filters and the DOCKER-USER ban action. |
| `systemd/` | Daily backup timer and the 5-minute status-page timer. |
| `backup.env.example` | Backup destination and retention. |
| `scripts/install.sh` | Idempotent installer, run step by step or with `all`. |
| `scripts/preflight.sh` | Read-only feasibility checks. |
| `scripts/dns-records.sh` | Prints the exact DNS records, including the real DKIM key, and checks them. |
| `scripts/status.sh` | Status report and the HTML dashboard. |
| `scripts/backup.sh`, `scripts/restore.sh` | Encrypted backups, restore drills, single-mailbox and full recovery. |
| `scripts/smoke-test.sh` | Acceptance tests, run on the server and from outside. |
| `scripts/cert-deploy-hook.sh` | Certbot hook that pushes renewed certificates into Mailu. |

---

## Technology choice

| Option | Verdict |
|---|---|
| **Mailu 2024.06** (chosen) | Complete and actively maintained; patch release 2024.06.76 shipped on 2026-11-28. It is driven by environment variables and Docker Compose, and its admin console covers almost the whole requested feature list (see [Administration console](#administration-console)). It fits in about 2–2.5 GB of RAM with ClamAV, so it suits a 7.8 GB server shared with the backend. It works behind an existing reverse proxy (`TLS_FLAVOR=mail`). |
| mailcow | Excellent and has admin 2FA, but needs **6 GB RAM + swap** in its default setup. Its bundled nginx and many extra containers would compete with the backend on this server. |
| Hand-assembled Postfix + Dovecot + Rspamd | Same components with no admin console or webmail integration. Every feature would be custom work, and upkeep is much higher. |
| Stalwart | Very light and modern, with built-in 2FA, but it has no bundled webmail, no built-in antivirus, and quota/auto-reply/forwarding management is less complete in its admin console. A good option to revisit if RAM becomes the limit. |

---

## Owner actions

These steps need you because they happen outside the server or change public
records. The installer stops and tells you if one is missing.

1. **DNS A records (needed before installing).** In GoDaddy DNS, add the
   five A records from [DNS configuration](#dns-configuration) (`mail`,
   `webmail`, `admin`, `autoconfig`, `autodiscover` → `199.231.184.215`). The
   certificate step needs them.
2. **Reverse DNS (PTR).** In the InterServer panel (VPS → **Reverse DNS**)
   set the PTR of `199.231.184.215` to `mail.swifora.com`, after the `mail`
   A record exists. Without it, Gmail and Outlook reject or spam-folder
   direct mail.
3. **Outgoing port 25.** Open an InterServer ticket to lift the outgoing
   port 25 block (needs the host name and PTR above, and the anti-abuse
   statement in [Outgoing port 25](#outgoing-port-25)), or choose a relay.
4. **DMARC.** Approve replacing the existing GoDaddy `_dmarc` record
   (`p=quarantine`, reports to GoDaddy) with the monitoring record below.
5. **Mail records after installation.** Add the MX, SPF, DKIM, TLS-RPT and
   SRV records. `dns-records.sh` prints them with the real DKIM key.
6. **Off-server backup location (recommended).** Choose an SFTP host, S3
   or B2 bucket for backups, and keep the backup password somewhere safe
   off the server.

---

## Installation

On the server, from a copy of this repository:

```bash
cd deployment/mail
sudo bash scripts/preflight.sh          # read-only; review warnings
sudo bash scripts/install.sh all        # or step by step, below
```

`all` runs these steps in order. Each one is idempotent, so you can re-run
any step on its own: `sudo bash scripts/install.sh nginx`.

| Step | What it does |
|---|---|
| `preflight` | Read-only checks. Stops on blockers unless `FORCE=1`. |
| `packages` | `apt install restic sqlite3 fail2ban python3-systemd ipset swaks …` |
| `swap` | Adds `/swapfile` (2 GB, swappiness 10) when RAM is under 6 GB and there is no swap. |
| `layout` | Copies the stack to `/opt/swifora-mail`. Creates `.env` and `mailu.env` (0600) with a random `SECRET_KEY`. Creates `/mailu` (0700) and syncs the overrides. |
| `certs` | Checks that the five A records point here. Installs the HTTP bootstrap site, runs `certbot certonly --webroot` for all five names, and installs the deploy hook. |
| `nginx` | Installs the HTTPS site and snippet, creates the status-page password, then `nginx -t` and reload. Rolls back automatically if nginx rejects the config. |
| `firewall` | `ufw allow 25,465,587,993/tcp`. |
| `fail2ban` | Installs the jails and reloads fail2ban. |
| `dkim` | Generates the 2048-bit DKIM key for `swifora.com` (selector `dkim`). |
| `up` | `docker compose pull` and `up -d`, then waits until every service is healthy. The first start downloads the ClamAV database, which takes a few minutes. |
| `admin` | Creates `admin@swifora.com` as global administrator with a random password, plus the aliases `postmaster@`, `abuse@`, `hostmaster@`, `dmarc@` and `tlsrpt@` → admin. |
| `backups` | Creates the encrypted restic repository and enables the backup and status timers. |
| `summary` | Prints the DNS records, the status report and the access URLs. |

**Credentials** go to `/etc/swifora-mail/credentials.txt` (root-only),
never to Git or the terminal log. This file holds the administrator
password, the status-page password and the backup password. Move them to a
password manager, then delete the file. Change the administrator password
after the first login.

---

## DNS configuration

All records are created in the GoDaddy DNS panel for `swifora.com`, except
the PTR, which only the hosting provider can set. Use TTL 600 while setting
up, then 3600. `sudo /opt/swifora-mail/scripts/dns-records.sh` prints this table with the
real DKIM value and shows which records already match public DNS.

| Name (GoDaddy "Host") | Type | Value | Priority | TTL | Set by |
|---|---|---|---|---|---|
| `mail` | A | `199.231.184.215` | — | 3600 | DNS (GoDaddy) |
| `webmail` | A | `199.231.184.215` | — | 3600 | DNS (GoDaddy) |
| `admin` | A | `199.231.184.215` | — | 3600 | DNS (GoDaddy) |
| `autoconfig` | A | `199.231.184.215` | — | 3600 | DNS (GoDaddy) |
| `autodiscover` | A | `199.231.184.215` | — | 3600 | DNS (GoDaddy) |
| `@` | MX | `mail.swifora.com` | 10 | 3600 | DNS (GoDaddy) |
| `@` | TXT | `v=spf1 mx ~all` | — | 3600 | DNS (GoDaddy) |
| `dkim._domainkey` | TXT | `v=DKIM1; k=rsa; p=<from dns-records.sh>` | — | 3600 | DNS (GoDaddy) |
| `_dmarc` | TXT | `v=DMARC1; p=none; rua=mailto:dmarc@swifora.com; fo=1; adkim=r; aspf=r` | — | 3600 | DNS (GoDaddy). **Replaces** the existing record; needs approval. |
| `_smtp._tls` | TXT | `v=TLSRPTv1; rua=mailto:tlsrpt@swifora.com` | — | 3600 | DNS (GoDaddy) |
| `_submissions._tcp` | SRV | `mail.swifora.com` port 465, weight 1 | 0 | 3600 | DNS (GoDaddy) |
| `_submission._tcp` | SRV | `mail.swifora.com` port 587, weight 1 | 0 | 3600 | DNS (GoDaddy) |
| `_imaps._tcp` | SRV | `mail.swifora.com` port 993, weight 1 | 0 | 3600 | DNS (GoDaddy) |
| `_imap._tcp` | SRV | `.` port 0, weight 0 (no plain IMAP) | 0 | 3600 | DNS (GoDaddy) |
| `_pop3._tcp` | SRV | `.` port 0, weight 0 (no plain POP3) | 0 | 3600 | DNS (GoDaddy) |
| `_autodiscover._tcp` | SRV | `autodiscover.swifora.com` port 443, weight 1 | 0 | 3600 | DNS (GoDaddy) |
| `199.231.184.215` | PTR | `mail.swifora.com` | — | — | **InterServer panel → Reverse DNS** (hosting provider), not DNS |

Notes:

- **Leave these records alone:** the apex `swifora.com` A records (GoDaddy
  website), `www` and `api` are unrelated to mail.
- **SPF:** if a relay is used, add its `include:`, for example
  `v=spf1 mx include:spf.relay.example ~all`. After two weeks of clean
  reports, change `~all` to `-all`.
- **DKIM:** the 2048-bit value is longer than 255 characters. GoDaddy
  splits it automatically. On other DNS hosts, enter it as several quoted
  strings in one record. Regenerating the key in the admin console changes
  the value, so update DNS too.
- **DMARC path to enforcement:**
  1. `p=none` for 2–4 weeks. Read the aggregate reports arriving at
     `dmarc@swifora.com`; a free viewer such as dmarcian or Postmark's
     DMARC digest helps. Confirm that every legitimate sender (this server,
     a relay, the app's password-recovery emails) passes SPF or DKIM aligned
     with `swifora.com`.
  2. `p=quarantine; pct=25`, then `pct=100` after another 1–2 clean weeks.
  3. `p=reject` once quarantine shows no legitimate failures. Optionally
     add `adkim=s` at the same time.
- **MTA-STS (optional, later):** add `_mta-sts` TXT
  `v=STSv1; id=<date>` and serve
  `https://mta-sts.swifora.com/.well-known/mta-sts.txt` in `testing` mode,
  then `enforce`.

---

## Outgoing port 25

InterServer blocks outgoing connections to port 25 on IPv4 for every new
VPS. Receiving mail and sending **between swifora.com mailboxes** work
regardless, but mail **to other domains** (Gmail, Outlook, …) waits in the
queue and is retried for 5 days. Choose one option; nothing paid is added
without your decision.

InterServer lifts the block on request when the server has a host name that
points at its main IP, a matching reverse DNS, and the ticket explains how
the account avoids sending unwanted mail. **The account must be at least one
month old with no unpaid invoice** before they accept the request: this VPS
was ordered on 2026-11-30, so the ticket can go in after the first renewal is
paid (from 2026-12-31). Their first answer (ticket JUF-760-10672) said so. Servers whose main purpose is
sending mail, and non-double-opt-in mailing lists, are not allowed on their
network.

| Option | Cost | Effect |
|---|---|---|
| **A. Ask InterServer to lift the block** (ticket with the statement below), after the `mail` A record and the PTR are set | Free | Fully independent delivery. Deliverability then depends on this IP's reputation; warm it up with low volumes first. |
| **B. SMTP relay over port 587** (Brevo, SMTP2GO, Mailjet free tiers; Amazon SES pay-per-use, about $0.10 per 1,000) | Free tiers have daily limits; SES is paid | Works immediately and gives good inbox placement. Put the relay's SPF `include:` in the SPF record and keep DKIM signing on. |
| **C. Move mail to a VPS whose provider allows port 25** | Paid server | Same stack with `install.sh` unchanged; only `PUBLIC_IP` and DNS change. |

Statement used for the InterServer ticket (every measure in it is part of
this setup):

```text
This VPS runs the backend of our delivery application, Swifora Delivery, and
the mail server for our own domain, swifora.com. Email is not its primary
purpose. It sends only account and service emails to our own users and
normal mail from our staff mailboxes. We run no mailing lists, newsletters or
marketing campaigns.
- No open relay: only authenticated users can send (RELAYNETS is empty).
- 200 messages per day per mailbox (MESSAGE_RATELIMIT).
- Failed logins rate limited (5/hour per IP) and banned by fail2ban.
- SPF, DKIM and DMARC published; DMARC reports monitored.
- Incoming mail scanned by Rspamd and ClamAV; infected mail rejected.
- Mailboxes only for our staff; no public sign-up.
- Outgoing queue and bounces monitored; abuse@ and postmaster@ reach us.
```

To use a relay (option B), set these values in `/opt/swifora-mail/mailu.env`:

```ini
RELAYHOST=[smtp-relay.example.com]:587
RELAYUSER=<relay username>
RELAYPASSWORD=<relay password>
OUTBOUND_TLS_LEVEL=encrypt
```

Then apply them with
`sudo docker compose --project-directory /opt/swifora-mail up -d smtp` and
retry the queue with
`sudo docker compose --project-directory /opt/swifora-mail exec smtp postqueue -f`.

---

## Firewall and port forwarding

| Port | Protocol | Purpose | Exposed |
|---|---|---|---|
| 25 | SMTP | Mail from other servers (STARTTLS offered) | public, Mailu |
| 465 | SMTPS | Client sending, implicit TLS | public, Mailu |
| 587 | Submission | Client sending, STARTTLS required before login | public, Mailu |
| 993 | IMAPS | Client mail access | public, Mailu |
| 443 | HTTPS | Webmail, admin, autoconfig, autodiscover | public, host nginx (already open) |
| 80 | HTTP | Let's Encrypt validation and redirect to HTTPS | public, host nginx (already open) |
| 995 | POP3S | Optional and **off**. To enable: add 995 to `PORTS` in `mailu.env`, uncomment it in `docker-compose.yml`, and run `ufw allow 995/tcp`. | — |
| 110, 143, 4190, 8080 | plain POP3/IMAP, ManageSieve, Mailu web | **Not exposed** | — |

- `install.sh firewall` adds the ufw rules. Ports that Docker publishes are
  routed before ufw's rules. That is why the compose file binds the mail
  ports to the public IPv4 only and the web port to `127.0.0.1` only.
- **Router port forwarding: not needed.** The VPS has its public IP
  directly on its interface.
- If the system is ever moved behind a NAT router, forward TCP 25, 465, 587,
  993, 80 and 443 from the public IP to the server's LAN IP (same port
  numbers). Check that the public IP is not CGNAT (`100.64.0.0/10`) and that
  the ISP allows inbound and outbound port 25.

---

## Administration console

Address: `https://admin.swifora.com`. Sign in with the full address
(`admin@swifora.com`) and its password. Global administrators manage
everything. A mailbox can be made **manager** of a domain, which lets it
manage only that domain. Ordinary users see only their own settings:
password, auto-reply, forwarding and spam level.

| Requirement | Where |
|---|---|
| Create accounts | Mail domains → `swifora.com` → Users → **Add user** |
| Set or reset passwords | Users → edit (pencil) → password. Users can change their own under **Update password**. |
| Enable or disable accounts | Users → edit → **Enabled** |
| Delete accounts | Users → delete (trash icon), then confirm. Deletion removes the mailbox, so back up first. |
| Mailbox quota | Users → edit → **Quota** (default 5 GB; domain-wide maximum under the domain's settings) |
| Storage used | Users list, **Quota** column (used / total) |
| Aliases | Mail domains → Aliases → **Add alias** (several destinations and wildcards supported) |
| Forwarding | Users → **Forward emails** (keep or don't keep a copy) |
| Automatic replies | Users → **Auto-reply** (subject, body, start and end dates) |
| Search and filter accounts | Search box on every list |
| Domains | Mail domains → **New domain**; also alternative and relayed domains |
| DNS records per domain | Mail domains → details. Shows MX, SPF, DKIM, DMARC, TLSA and autoconfig records; **Regenerate keys** creates a new DKIM key. |
| Anti-spam statistics | Sidebar **Antispam** → Rspamd web UI at `/admin/antispam`: scanned, spam, rejected, throughput history, per-symbol statistics |

---

## Dashboard

The requested dashboard is split across three pages. The first two are
Mailu's own; the third is a small read-only page we add for what Mailu
doesn't show.

| Metric | Page |
|---|---|
| Total, active and disabled accounts | `https://admin.swifora.com/status/`; the Users list in the admin console |
| Mailbox storage (total and per user) | status page; Users list Quota column |
| Available server storage | status page |
| Incoming and outgoing statistics (24 h) | status page (Postfix log counts); Rspamd throughput chart |
| Mail queue | status page (total and deferred) |
| Failed deliveries | status page (bounced, deferred and the latest reason) |
| Spam and blocked messages | status page; full detail in **Antispam** (Rspamd) |
| Server health and service status | status page (every container's state and health) |
| SSL certificate status | status page (expiry date and the certificate actually served on 465) |
| Brute-force bans and last backup | status page |

The status page is regenerated every 5 minutes by `swifora-mail-status.timer`
and protected by its own password (user `status`, in the credentials file).
`sudo /opt/swifora-mail/scripts/status.sh` prints the same report in a
terminal.

---

## Webmail

Address: `https://webmail.swifora.com`. Sign in with the full email
address and password. The webmail is Roundcube and works on desktop and
mobile browsers.

| Requirement | Roundcube / Mailu |
|---|---|
| Inbox, Sent, Drafts, Trash, Junk, custom folders | Folders (Settings → Folders to add or subscribe) |
| Compose, reply, reply all, forward | Toolbar |
| Attachments | Up to about 33 MB per message (`MESSAGE_SIZE_LIMIT` is 50 MB) |
| HTML and rich text | Settings → Preferences → Composing messages → HTML |
| Search | Search box (server-side full-text search) |
| Signatures | Settings → Identities |
| Contacts and address book | Contacts (stored in Roundcube's database, included in backups) |
| Read and unread | Message list and toolbar |
| Automatic replies | Settings → Filters / Out of office (Sieve), or the admin console's Auto-reply |
| Filtering rules | Settings → Filters (Sieve) |
| Password change | Settings link to the account page → **Update password** |

---

## Email client configuration

Mail clients normally find these settings automatically, through
`autoconfig.swifora.com` for Thunderbird, `autodiscover.swifora.com` for
Outlook, and the SRV records. If a client asks for them, use:

| Setting | Value |
|---|---|
| Username | the full email address, for example `info@swifora.com` |
| Incoming (IMAP) | `mail.swifora.com`, port **993**, SSL/TLS, normal password |
| Outgoing (SMTP) | `mail.swifora.com`, port **465** SSL/TLS, *or* **587** STARTTLS; authentication required, same username and password |

- **Thunderbird:** enter name, address and password. It configures itself.
- **Outlook (classic, Windows):** File → Add account → advanced → IMAP →
  the values above. The newer Outlook apps may route setup through
  Microsoft's cloud. If auto-setup fails, choose IMAP and enter the values
  by hand.
- **Apple Mail / iPhone / iPad:** Settings → Mail → Accounts → Add
  Account → Other → Add Mail Account → IMAP, then the values above. As an
  alternative, open `https://autoconfig.swifora.com/apple.mobileconfig` on
  the device to install a configuration profile.
- **Android (Gmail app, Samsung Email, K-9/Thunderbird):** Add account →
  Other / IMAP → the values above.

---

## Creating accounts

**In the admin console:** Mail domains → `swifora.com` → Users → Add user.
Enter the local part (for example `support`), a display name, a strong
password, the quota and whether the mailbox is enabled, then save. The
mailbox works immediately in webmail and in mail clients.

**From the command line:**

```bash
cd /opt/swifora-mail
sudo docker compose exec admin flask mailu user support swifora.com 'TEMPORARY-PASSWORD'
sudo docker compose exec admin flask mailu alias sales swifora.com info@swifora.com
```

The password then appears in the shell history, so have the user change it
at first login, or prefer the console. Example mailboxes to create when
needed: `info@`, `support@`, `sales@`, `finance@`.

---

## Additional domains

Additional domains need no reinstall:

1. Admin console → Mail domains → New domain (for example `example.org`).
2. Open the domain's details → **Regenerate keys** to create its DKIM key.
3. At that domain's DNS host, add:
   - MX `10 mail.swifora.com.`;
   - SPF `v=spf1 mx ~all`;
   - the DKIM and DMARC values shown on the details page;
   - optionally its own `autoconfig`/`autodiscover` CNAMEs to the swifora
     names.
4. Users of the new domain sign in with their own full address on the same
   webmail and servers. The certificate stays `mail.swifora.com`; clients
   use that hostname.

---

## Backups and recovery

**What is backed up** (daily at 02:30 by `swifora-mail-backup.timer`):

- every mailbox;
- the Mailu database: accounts, password hashes, aliases, forwarding,
  auto-replies, quotas, domains;
- the Roundcube database: contacts, identities, signatures, preferences;
- DKIM keys, certificates, `mailu.env` and `.env`, overrides;
- the nginx and fail2ban configuration;
- Rspamd's learned data.

The SQLite databases are copied with SQLite's online backup and checked
with an integrity check before each run. ClamAV signatures and Redis are
skipped because they rebuild themselves.

**How:** [restic](https://restic.net) makes encrypted (AES-256) and
deduplicated snapshots. Retention is set in
`/etc/swifora-mail/backup.env`: 14 daily, 8 weekly and 6 monthly by
default. Every Sunday, 5% of the stored data is re-read and verified.

**Separate location:** the default repository,
`/var/backups/swifora-mail/restic`, is on the same disk. It protects
against mistakes but not against losing the server. Point
`RESTIC_REPOSITORY` at another place (`sftp:`, `s3:` or `b2:` with
credentials in the same file), then run
`sudo /opt/swifora-mail/scripts/backup.sh --init`.

Keep a copy of `/etc/swifora-mail/restic-password` and `backup.env` **off
the server**. Without the password, the backups cannot be decrypted.

```bash
sudo /opt/swifora-mail/scripts/backup.sh                       # back up now
sudo /opt/swifora-mail/scripts/restore.sh list                 # snapshots
sudo /opt/swifora-mail/scripts/restore.sh test                 # restore drill, nothing live touched
sudo /opt/swifora-mail/scripts/restore.sh mailbox info@swifora.com [SNAPSHOT]
sudo /opt/swifora-mail/scripts/restore.sh full [SNAPSHOT] --yes   # disaster recovery
```

- **Single mailbox:** messages from the snapshot are put back, and messages
  received since are kept. Dovecot then resyncs the mailbox.
- **Disaster recovery on a new server:**
  1. Install Docker, nginx and certbot.
  2. Copy this folder over and run `install.sh packages layout`.
  3. Restore `/etc/swifora-mail/backup.env` and the restic password.
  4. Run `restore.sh full --yes`.
  5. If the IP changed, update `PUBLIC_IP`, the DNS A records and the PTR.
  6. Run `smoke-test.sh`.
- **Restore drill:** run `restore.sh test` monthly and after any change to
  the backup settings. It must end with "restore test passed".

---

## Maintenance

| Task | Command or practice |
|---|---|
| Mailu patch updates (security fixes) | `cd /opt/swifora-mail && sudo docker compose pull && sudo docker compose up -d` (monthly, or when Mailu announces a fix) |
| Upgrade to a new Mailu release line | Read the Mailu release notes, take a backup, set `MAILU_VERSION` in `.env`, then pull and up. |
| Update this repository's config | `sudo bash scripts/install.sh layout nginx fail2ban` (from the updated repository copy), then `docker compose up -d` |
| OS security updates | Already automatic (`unattended-upgrades` is active). Reboot when `/var/run/reboot-required` exists; the mail stack restarts by itself. |
| Certificates | Renewed by the existing `certbot.timer`; the deploy hook updates Mailu. Check with `sudo certbot renew --dry-run`. |
| Logs | `sudo journalctl CONTAINER_TAG=mailu-smtp --since today` (tags: `mailu-front`, `mailu-smtp`, `mailu-imap`, `mailu-admin`, `mailu-antispam`, `mailu-antivirus`, `mailu-webmail`) or `docker compose logs -f smtp` |
| Queue | `docker compose exec smtp postqueue -p` (list), `postqueue -f` (retry now), `postsuper -d QUEUEID` (delete one) |
| Bans | `sudo fail2ban-client status swifora-mail-auth`; unban with `sudo fail2ban-client set swifora-mail-auth unbanip IP` |
| Health | `sudo /opt/swifora-mail/scripts/status.sh`, or the status page |

---

## Security

- **Passwords** are stored as salted hashes with 12 rounds
  (`CREDENTIAL_ROUNDS`). No password is in Git or in the compose files.
  Secrets live in `/opt/swifora-mail/mailu.env` and `/etc/swifora-mail/`,
  readable by root only. The `/mailu` data root is `0700`.
- **Brute force:** Mailu rate-limits failed logins to 5 per hour per IP
  (per /24) and 50 per day per account, on every protocol and on the web
  sign-in.
- **fail2ban:** bans offenders for a week (`swifora-mail-auth`) or a day
  (`swifora-mail-bots`, port-25 password-guessing bots and failed IMAP or
  submission logins). Bans go in Docker's `DOCKER-USER` chain, so they
  block the mail ports without touching SSH or the API.
- **No open relay:** Postfix only accepts mail for local domains, or from
  authenticated users. The mail ports are published on the public IPv4
  only. Publishing them on `0.0.0.0`/`[::]` would let Docker's userland
  proxy hide client addresses inside the trusted Docker subnet, so never do
  that. The relay test in `smoke-test.sh --external` must keep reporting a
  refusal.
- **TLS:** implicit TLS on 465 and 993, STARTTLS required before login on
  587, opportunistic STARTTLS on 25 (refusing plain-text servers would lose
  mail; see RFC 3207). Outgoing mail uses DANE and MTA-STS where
  available. HTTPS uses HSTS. There is no plain IMAP or POP3 and no
  password over an unencrypted connection.
- **Spam and malware:** Rspamd handles SPF, DKIM, DMARC, ARC, DNS
  blocklists, greylisting and Bayes. ClamAV scans attachments and rejects
  malware (`ANTIVIRUS_ACTION=reject`). Oletools catches Office macros
  without internet access.
- **Sending limits:** 200 messages per day per account
  (`MESSAGE_RATELIMIT`), at most 5 parallel connections per destination,
  and 50 MB per message.
- **Privilege separation:** there are three levels: global administrators,
  domain managers, and users who can change only their own settings.
- **Audit logs:** logins, failures, rate limiting and admin actions go to
  journald with container tags. The logs are kept on the host and survive
  container restarts.
- **Two-factor authentication: Mailu 2024.06 has no 2FA** for the admin
  console. Mitigations:
  - a long random administrator password;
  - the rate limits and fail2ban above;
  - administrators doing daily mail with a separate non-admin mailbox.
  - Optionally, restrict `admin.swifora.com` to known IPs with `allow` and
    `deny` in the nginx site. User self-service pages are also served on
    `webmail.swifora.com`, so that restriction doesn't block users.
- **Updates:** Mailu images (monthly `pull`), the OS (unattended-upgrades),
  ClamAV signatures (freshclam, continuous) and certificates (certbot) are
  all kept current.

---

## Testing and acceptance

Run the server-side checks after installation, using the administrator
mailbox. The password is asked for and never put on the command line:

```bash
sudo SMOKE_USER=admin@swifora.com /opt/swifora-mail/scripts/smoke-test.sh
sudo SMOKE_USER=admin@swifora.com SMOKE_EXTERNAL_TO=you@gmail.com /opt/swifora-mail/scripts/smoke-test.sh
```

From a machine outside the server (for example WSL), run
`./smoke-test.sh --external mail.swifora.com`. The relay test must come
from outside. Many home ISPs block port 25, so if this test can't connect,
use an online open-relay test such as MXToolbox instead.

| # | Acceptance test | How it is verified | Needs external setup |
|---|---|---|---|
| 1 | Log in to the admin console | Manual: `https://admin.swifora.com` | DNS A records, certificate |
| 2 | Webmail login as admin@ | Manual: `https://webmail.swifora.com`; smoke-test checks the endpoint | DNS A records, certificate |
| 3 | Create an additional account in the console | Manual: Users → Add user | — |
| 4 | Mail between two swifora.com accounts | smoke-test (587 and 465 round trip, alias delivery); manually between two mailboxes | — |
| 5 | Send to Gmail | `SMOKE_EXTERNAL_TO`, then check the inbox | **Port 25 unblocked or relay**, PTR, SPF/DKIM/DMARC |
| 6 | Receive from Gmail | Manual: send from Gmail to admin@ | **MX record**, inbound port 25 |
| 7 | Outlook send and receive | Manual: add the account in Outlook | DNS (autodiscover); 5 and 6 for external mail |
| 8 | SPF, DKIM, DMARC pass | Gmail "Show original" shows PASS; also mail-tester.com and `check-auth@verifier.port25.com` | DNS records, outbound delivery |
| 9 | TLS certificates and encryption | smoke-test (25, 465, 587, 993, 443 with hostname and chain verification) | Certificate |
| 10 | Attachments | smoke-test (200 KB attachment, SHA-256 compared after delivery); manually in webmail | — |
| 11 | Mailbox quotas | Manual: set a user's quota to 1 MB, send a 2 MB attachment, expect a refusal or bounce, then reset the quota | — |
| 12 | Aliases and forwarding | smoke-test (temporary alias); manually set Forward emails on a user and send to them | — |
| 13 | Unauthorized relay refused | smoke-test on the server, and `--external` from outside (authoritative) | Inbound port 25 |
| 14 | Services restart automatically | `sudo reboot`, then `status.sh` shows all services healthy; `docker kill swifora-mail-smtp-1` comes back by itself | — |
| 15 | Backup and restore | `backup.sh`, then `restore.sh test` ("restore test passed") and a `restore.sh mailbox` of a test mailbox | — |

Also check `https://www.mail-tester.com` (aim for 9/10 or better) and
`https://internet.nl/test-mail/` once DNS is complete. **A successful SMTP
handover doesn't guarantee the inbox:** new IPs build reputation over weeks,
so start with low volumes and watch Gmail Postmaster Tools and Microsoft
SNDS.

---

## Troubleshooting

| Symptom | Check |
|---|---|
| `install.sh certs` says names don't point here | A records missing or not propagated: `dig +short mail.swifora.com @1.1.1.1`. Wait for the TTL to expire. |
| Mail to Gmail or Outlook stays in the queue | `status.sh` shows the latest deferral reason. "Connection timed out" to port 25 means the provider's block; see [Outgoing port 25](#outgoing-port-25). |
| Gmail rejects with "PTR"/"reverse DNS" errors, or mail goes to spam | Set the PTR. Check that SPF, DKIM and DMARC pass, and check the IP on blocklists. |
| Mail from outside never arrives | MX record; inbound 25 reachable (`smoke-test.sh --external`); `journalctl CONTAINER_TAG=mailu-smtp` for rejections. |
| Webmail or admin shows 502 | `docker compose ps`; Mailu web must listen on 127.0.0.1:8080 (`ss -tlnp \| grep 8080`). |
| Login refused although the password is right | The account or IP may be rate-limited (wait an hour) or banned (`fail2ban-client status …`). Also check that the account is enabled. |
| antivirus restarting or out of memory | `free -h`; swap present? Raise `CLAMAV_MEM_LIMIT`, or set `ANTIVIRUS=none` temporarily and remove `antivirus` from the antispam `depends_on`. |
| Certificate expired on the mail ports | `sudo RENEWED_LINEAGE=/etc/letsencrypt/live/mail.swifora.com /etc/letsencrypt/renewal-hooks/deploy/swifora-mail.sh` |
| Outlook can't auto-configure | Use manual IMAP settings. Check `https://autodiscover.swifora.com/autodiscover/autodiscover.xml` (smoke-test checks it). |

---

## Sending the app's emails through Swifora Mail

Once outgoing delivery works, the backend's password-recovery and
support-reply emails can come from `no-reply@swifora.com`:

1. Create the mailbox `no-reply@swifora.com` with a strong password, and
   optionally an auto-reply explaining it is unattended.
2. In `/etc/stars-delivery/stars-delivery.env`, set:
   - `SMTP_HOST=mail.swifora.com`
   - `SMTP_PORT=587`
   - `SMTP_SECURE=false`
   - `SMTP_USER=no-reply@swifora.com`
   - `SMTP_PASS=…`
   - `SMTP_FROM="Swifora <no-reply@swifora.com>"`
3. Restart the backend service.

This step is not done automatically, because it changes the live backend.

---

## Removing the mail system

None of these steps touch the API site or the backend:

```bash
cd /opt/swifora-mail && sudo docker compose down          # stop (data kept in /mailu)
sudo rm /etc/nginx/sites-enabled/swifora-mail.conf && sudo nginx -t && sudo systemctl reload nginx
sudo systemctl disable --now swifora-mail-backup.timer swifora-mail-status.timer
sudo rm /etc/fail2ban/jail.d/swifora-mail.conf && sudo fail2ban-client reload
sudo ufw delete allow 25/tcp; sudo ufw delete allow 465/tcp; sudo ufw delete allow 587/tcp; sudo ufw delete allow 993/tcp
```

Deleting `/mailu` deletes all mail permanently, so back it up first.
