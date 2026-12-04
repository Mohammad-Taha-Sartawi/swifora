# Staging (staging.swifora.com)

A test copy of Swifora on the live server, for features that are not ready
yet (first: the stores, branch `feature/stores`). It has its own database,
dashboard, address and app, so nothing done there reaches live users:

| What | Live | Staging |
| --- | --- | --- |
| Address | swifora.com | staging.swifora.com |
| Unit | `stars-delivery` (port 3000) | `stars-delivery-staging` (port 3001, at most 768 MB and half a CPU) |
| Releases | `/opt/stars-delivery` | `/opt/stars-delivery-staging` |
| Environment | `/etc/stars-delivery/stars-delivery.env` | `/etc/stars-delivery-staging/stars-delivery-staging.env` |
| Database | `stars_delivery` | `stars_delivery_staging`, with a user that can reach no other database |
| Uploads, documents | `/var/lib/stars-delivery` | `/var/lib/stars-delivery-staging` |
| App | Swifora, `com.swifora.app` | سويفورا تجريبي, `com.swifora.app.staging` |

Staging starts empty (no users, orders or drivers). It sends no
notifications (no Firebase); it does send email (password recovery) with
the live mail settings. Its secrets are new, so a login on one is not a
login on the other.

## Setting it up (once)

1. DNS: an `A` record `staging` pointing at the server's address
   (199.231.184.215), where swifora.com's records are kept (GoDaddy).
2. On the server, from a release that has this folder (any release from
   now on, e.g. `/opt/stars-delivery/current`):

       sudo bash /opt/stars-delivery/current/deployment/staging/setup-staging.sh

   It stops if the address does not point at the server yet. It requests
   the certificate from Let's Encrypt (accepting its terms, as for the live
   one). Running it again changes nothing that is already there.
3. The first release (from the workstation, as for the live server):

       git -c core.autocrlf=false archive --format=tar SHA | ssh SERVER "set -e; R=/opt/stars-delivery-staging/releases/SHA; test ! -e \$R; mkdir \$R; tar -x -C \$R; bash \$R/deployment/staging/staging-release.sh prepare SHA"
       ssh SERVER "bash /opt/stars-delivery-staging/releases/SHA/deployment/staging/staging-release.sh switch SHA"

4. The owner's dashboard account on staging (put the password in a
   root-only file first, then delete it):

       cd /opt/stars-delivery-staging/current/swifora_backend
       sudo bash -c 'set -a; . /etc/stars-delivery-staging/stars-delivery-staging.env; set +a; ADMIN_EMAIL=... ADMIN_FULL_NAME=... ADMIN_PASSWORD_FILE=/root/staging-admin.txt npm run admin:bootstrap'

## The staging app

    powershell -ExecutionPolicy Bypass -File tool\build-release.ps1 -Staging

builds `build\app\outputs\flutter-apk\swifora-staging.apk`: same signing
key and settings file as the real app, server address
`https://staging.swifora.com`, no notifications. Email/password login works
at once. Google sign-in works only once `com.swifora.app.staging` (with the
release key's SHA-1) is added as an Android client in Google Cloud.

## Removing it

    sudo systemctl disable --now stars-delivery-staging
    sudo rm /etc/systemd/system/stars-delivery-staging.service /etc/sudoers.d/stars-delivery-staging
    sudo rm /etc/nginx/sites-enabled/staging.swifora.com /etc/nginx/sites-available/staging.swifora.com && sudo systemctl reload nginx
    sudo certbot delete --cert-name staging.swifora.com
    # then, if its data is no longer wanted: drop the stars_delivery_staging
    # database and the swifora_staging user, and remove /opt/stars-delivery-staging,
    # /var/lib/stars-delivery-staging and /etc/stars-delivery-staging.
