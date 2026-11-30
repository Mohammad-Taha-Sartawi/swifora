#!/usr/bin/env bash
# Swifora mail installer. Every step is idempotent and safe to re-run; none
# touches the existing api.swifora.com site, the backend service or its data.
#
#   sudo ./install.sh all              every step, in order
#   sudo ./install.sh <step> [...]     only the given steps
#
# Steps: preflight packages swap layout certs nginx firewall fail2ban dkim
#        up admin backups summary
#
# Before "certs": the A records of mail/webmail/admin/autoconfig/autodiscover
# must point at this server (README "DNS"). FORCE=1 skips preflight blockers.
set -Eeuo pipefail
SRC_DIR=$(cd "$(dirname "$0")/.." && pwd)
. "$SRC_DIR/scripts/lib.sh"

ALL_STEPS=(preflight packages swap layout certs nginx firewall fail2ban dkim up admin backups summary)
CREDENTIALS="$ETC_DIR/credentials.txt"

record_credential() {
  # label, username, password — kept root-only until moved to a password
  # manager (then delete the file).
  install -d -m 700 "$ETC_DIR"
  (umask 077; printf '%s\n  user: %s\n  password: %s\n\n' "$1" "$2" "$3" >> "$CREDENTIALS")
}

nginx_reload_checked() {
  if nginx -t 2>/tmp/swifora-mail-nginx-test.log; then
    systemctl reload nginx
    return 0
  fi
  cat /tmp/swifora-mail-nginx-test.log >&2
  return 1
}

# ---------------------------------------------------------------------------
step_preflight() {
  log "Preflight (read-only checks)"
  if ! bash "$SRC_DIR/scripts/preflight.sh"; then
    [[ ${FORCE:-0} == 1 ]] || die "blockers found (FORCE=1 to continue anyway)"
    warn "continuing despite blockers (FORCE=1)"
  fi
}

step_packages() {
  log "Installing host packages (restic, sqlite3, fail2ban, ipset, swaks)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q --no-install-recommends \
    restic sqlite3 fail2ban python3-systemd ipset swaks bind9-dnsutils openssl curl rsync
  ok "packages installed"
  # A host MTA from the provider image would hold port 25 before Mailu.
  local unit
  for unit in postfix sendmail exim4; do
    if systemctl is-active --quiet "$unit" 2>/dev/null || systemctl is-enabled --quiet "$unit" 2>/dev/null; then
      systemctl disable --now "$unit" >/dev/null 2>&1 || true
      ok "host $unit stopped and disabled (Mailu owns port 25)"
    fi
  done
}

step_swap() {
  local mem_mb swap_mb
  mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  swap_mb=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
  log "Swap (RAM ${mem_mb} MB, swap ${swap_mb} MB)"
  if (( swap_mb >= 1500 || mem_mb >= 6000 )); then ok "enough memory, no swap file added"; return; fi
  [[ -e /swapfile ]] && die "/swapfile exists but is not active; check it by hand"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-swifora-mail.conf
  sysctl -q -p /etc/sysctl.d/99-swifora-mail.conf
  ok "2 GB swap file added (/swapfile, swappiness 10)"
}

step_layout() {
  log "Installing the stack to $CONFIG_DIR"
  install -d -m 755 "$CONFIG_DIR"
  if [[ $(realpath "$SRC_DIR") != $(realpath "$CONFIG_DIR") ]]; then
    rsync -a --delete --exclude .env --exclude mailu.env --exclude backup.env "$SRC_DIR"/ "$CONFIG_DIR"/
  fi
  chmod 755 "$CONFIG_DIR"/scripts/*.sh
  if [[ ! -f $CONFIG_DIR/.env ]]; then
    install -m 600 "$CONFIG_DIR/.env.example" "$CONFIG_DIR/.env"
    ok "created $CONFIG_DIR/.env from the example"
  fi
  if [[ ! -f $CONFIG_DIR/mailu.env ]]; then
    install -m 600 "$CONFIG_DIR/mailu.env.example" "$CONFIG_DIR/mailu.env"
    ok "created $CONFIG_DIR/mailu.env from the example"
  fi
  if grep -q '__GENERATE__' "$CONFIG_DIR/mailu.env"; then
    sed -i "s/__GENERATE__/$(openssl rand -hex 32)/" "$CONFIG_DIR/mailu.env"
    ok "generated SECRET_KEY"
  fi
  chmod 600 "$CONFIG_DIR/.env" "$CONFIG_DIR/mailu.env"
  load_settings
  local detected
  detected=$(curl -4 -s -m 8 https://api.ipify.org || true)
  [[ -z $detected || $detected == "$PUBLIC_IP" ]] || warn "PUBLIC_IP=$PUBLIC_IP in .env, but this server is $detected"

  # Data root: root-only on the host (containers see only their mounts).
  install -d -m 700 "$MAILU_ROOT"
  install -d -m 755 "$MAILU_ROOT/certs" "$MAILU_ROOT/dkim" "$MAILU_ROOT/overrides"
  local d
  for d in nginx dovecot postfix rspamd roundcube; do install -d -m 755 "$MAILU_ROOT/overrides/$d"; done
  # Repository overrides are copied in; local extra files are kept.
  rsync -a "$CONFIG_DIR/overrides/" "$MAILU_ROOT/overrides/"
  ok "data root $MAILU_ROOT ready"
}

step_certs() {
  load_settings
  log "TLS certificate ($CERT_NAME: ${WEB_HOSTNAMES[*]})"
  local name a missing=()
  for name in "${WEB_HOSTNAMES[@]}"; do
    a=$(resolve_a "$name")
    [[ $a == "$PUBLIC_IP" ]] || missing+=("$name (${a:-no record})")
  done
  if (( ${#missing[@]} )); then
    die "these names do not point at $PUBLIC_IP yet: ${missing[*]} — add the A records (README DNS) and retry"
  fi
  install -d -m 755 /var/www/letsencrypt
  if [[ ! -s /etc/letsencrypt/live/$CERT_NAME/fullchain.pem ]]; then
    if [[ ! -e /etc/nginx/sites-enabled/swifora-mail.conf ]]; then
      install -m 644 "$CONFIG_DIR/nginx/swifora-mail-acme.conf" /etc/nginx/sites-available/swifora-mail-acme.conf
      ln -sfn ../sites-available/swifora-mail-acme.conf /etc/nginx/sites-enabled/swifora-mail-acme.conf
      if ! nginx_reload_checked; then
        rm -f /etc/nginx/sites-enabled/swifora-mail-acme.conf
        die "nginx rejected the bootstrap site; nothing changed"
      fi
    fi
    local args=(certonly --webroot -w /var/www/letsencrypt --cert-name "$CERT_NAME"
                --non-interactive --agree-tos --keep-until-expiring)
    for name in "${WEB_HOSTNAMES[@]}"; do args+=(-d "$name"); done
    if [[ -n ${ACME_EMAIL:-} ]]; then args+=(--email "$ACME_EMAIL")
    elif ! compgen -G '/etc/letsencrypt/accounts/*/directory/*' >/dev/null; then
      die "no Let's Encrypt account on this server; run with ACME_EMAIL=you@example.com"
    fi
    certbot "${args[@]}"
  else
    ok "certificate already present"
  fi
  install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
  install -m 755 "$CONFIG_DIR/scripts/cert-deploy-hook.sh" /etc/letsencrypt/renewal-hooks/deploy/swifora-mail.sh
  RENEWED_LINEAGE=/etc/letsencrypt/live/$CERT_NAME /etc/letsencrypt/renewal-hooks/deploy/swifora-mail.sh
  ok "certificate copied to $MAILU_ROOT/certs; renewals are copied by the certbot deploy hook"
}

step_nginx() {
  load_settings
  log "nginx sites for ${WEB_HOSTNAMES[*]}"
  [[ -s /etc/letsencrypt/live/$CERT_NAME/fullchain.pem ]] || die "no certificate yet (run the certs step)"
  local site=/etc/nginx/sites-available/swifora-mail.conf previous=""
  if [[ -f $site ]]; then previous=$(mktemp); cp -p "$site" "$previous"; fi
  install -m 644 "$CONFIG_DIR/nginx/snippets/swifora-mail-proxy.conf" /etc/nginx/snippets/swifora-mail-proxy.conf
  install -m 644 "$CONFIG_DIR/nginx/swifora-mail.conf" "$site"
  ln -sfn ../sites-available/swifora-mail.conf /etc/nginx/sites-enabled/swifora-mail.conf
  local acme_was_enabled=0
  if [[ -e /etc/nginx/sites-enabled/swifora-mail-acme.conf ]]; then
    acme_was_enabled=1
    rm -f /etc/nginx/sites-enabled/swifora-mail-acme.conf
  fi

  local htpasswd=/etc/nginx/swifora-mail-status.htpasswd
  if [[ ! -s $htpasswd ]]; then
    local pw; pw=$(random_secret 20)
    (umask 027; printf 'status:%s\n' "$(openssl passwd -apr1 "$pw")" > "$htpasswd")
    chgrp www-data "$htpasswd"
    record_credential "Status dashboard https://$ADMIN_HOSTNAME/status/" status "$pw"
  fi
  install -d -m 755 /var/www/swifora-mail-status
  [[ -f /var/www/swifora-mail-status/index.html ]] ||
    echo '<!doctype html><meta charset="utf-8"><title>Swifora mail status</title><p>First report pending.</p>' \
      > /var/www/swifora-mail-status/index.html

  if ! nginx_reload_checked; then
    warn "nginx rejected the new site; restoring the previous state"
    rm -f /etc/nginx/sites-enabled/swifora-mail.conf
    if [[ -n $previous ]]; then cp -p "$previous" "$site"; ln -sfn ../sites-available/swifora-mail.conf /etc/nginx/sites-enabled/swifora-mail.conf; fi
    if (( acme_was_enabled )); then ln -sfn ../sites-available/swifora-mail-acme.conf /etc/nginx/sites-enabled/swifora-mail-acme.conf; fi
    nginx -t && systemctl reload nginx
    die "nginx site not installed"
  fi
  if [[ -n $previous ]]; then rm -f "$previous"; fi
  ok "nginx reloaded (api.swifora.com untouched)"
}

step_firewall() {
  log "Firewall (ufw)"
  if ! have ufw || ! ufw status | grep -q 'Status: active'; then
    warn "ufw is not active; make sure 25, 465, 587 and 993/tcp are reachable"
    return
  fi
  ufw allow 25/tcp comment 'Swifora mail SMTP' >/dev/null
  ufw allow 465/tcp comment 'Swifora mail SMTPS' >/dev/null
  ufw allow 587/tcp comment 'Swifora mail submission' >/dev/null
  ufw allow 993/tcp comment 'Swifora mail IMAPS' >/dev/null
  ok "ufw allows 25, 465, 587, 993/tcp (80/443 were already open)"
  # Note: Docker-published ports are forwarded before ufw's INPUT rules;
  # these rules document intent and keep things right if Docker changes.
}

step_fail2ban() {
  log "fail2ban jails for Mailu"
  have fail2ban-client || die "fail2ban missing (run the packages step)"
  install -m 644 "$CONFIG_DIR/fail2ban/filter.d/swifora-mail-auth.conf" /etc/fail2ban/filter.d/
  install -m 644 "$CONFIG_DIR/fail2ban/filter.d/swifora-mail-bots.conf" /etc/fail2ban/filter.d/
  install -m 644 "$CONFIG_DIR/fail2ban/action.d/swifora-mail-docker.conf" /etc/fail2ban/action.d/
  install -m 644 "$CONFIG_DIR/fail2ban/jail.d/swifora-mail.conf" /etc/fail2ban/jail.d/
  systemctl enable --now fail2ban >/dev/null 2>&1
  fail2ban-client reload >/dev/null
  ok "jails: $(fail2ban-client status | sed -n 's/.*Jail list:\s*//p')"
}

step_dkim() {
  load_settings
  log "DKIM key ($DKIM_KEY)"
  if [[ -s $DKIM_KEY ]]; then ok "DKIM key already exists"; return; fi
  install -d -m 755 "$(dirname "$DKIM_KEY")"
  (umask 022; openssl genrsa -traditional -out "$DKIM_KEY" 2048 2>/dev/null)
  chmod 644 "$DKIM_KEY"   # read by rspamd inside the container; $MAILU_ROOT is root-only
  ok "2048-bit DKIM key generated (selector $DKIM_SELECTOR)"
}

wait_healthy() {
  local deadline=$(( $(date +%s) + ${1:-600} )) pending
  while :; do
    pending=$(compose ps -a --format '{{.Service}} {{.State}} {{.Health}}' |
      awk '$2 != "running" || ($3 != "" && $3 != "healthy") {print $1"("$2","$3")"}' | tr '\n' ' ')
    [[ -z $pending ]] && return 0
    (( $(date +%s) > deadline )) && { bad "still not ready: $pending"; return 1; }
    sleep 10
  done
}

step_up() {
  load_settings
  log "Starting Mailu"
  [[ -s $MAILU_ROOT/certs/cert.pem && -s $MAILU_ROOT/certs/key.pem ]] ||
    die "no certificate in $MAILU_ROOT/certs (run the certs step first)"
  grep -q '__GENERATE__' "$CONFIG_DIR/mailu.env" && die "mailu.env still has placeholders (run the layout step)"
  compose config -q
  compose pull -q
  compose up -d --remove-orphans
  log "Waiting for all services to be healthy (first start downloads the ClamAV database)"
  wait_healthy 900 || die "services not healthy; see: sudo docker compose --project-directory $CONFIG_DIR logs"
  ok "all services running: $(compose ps --format '{{.Service}}' | tr '\n' ' ')"
}

step_admin() {
  load_settings
  local email="$ADMIN_LOCALPART@$MAIL_DOMAIN" pw out
  log "Administrator mailbox $email"
  pw=$(random_secret 20)
  # The password travels in the environment, never on a command line.
  out=$(PW="$pw" compose exec -T -e PW admin \
          sh -c 'flask mailu admin "$1" "$2" "$PW" --mode ifmissing' sh "$ADMIN_LOCALPART" "$MAIL_DOMAIN" 2>&1) ||
    die "could not create the administrator: $out"
  if grep -q 'created admin user' <<<"$out"; then
    record_credential "Mail administrator https://$ADMIN_HOSTNAME/admin and https://$WEBMAIL_HOSTNAME" "$email" "$pw"
    ok "created $email (password in $CREDENTIALS)"
  else
    ok "$email already exists; password unchanged"
  fi
  local alias
  for alias in postmaster abuse hostmaster dmarc tlsrpt; do
    if compose exec -T admin flask mailu alias "$alias" "$MAIL_DOMAIN" "$email" >/dev/null 2>&1; then
      ok "alias $alias@$MAIL_DOMAIN -> $email"
    fi
  done
}

step_backups() {
  load_settings
  log "Encrypted backups (restic) and the status dashboard timers"
  have restic || die "restic missing (run the packages step)"
  install -d -m 700 "$ETC_DIR"
  [[ -f $ETC_DIR/backup.env ]] || install -m 600 "$CONFIG_DIR/backup.env.example" "$ETC_DIR/backup.env"
  if [[ ! -s $ETC_DIR/restic-password ]]; then
    (umask 077; random_secret 40 > "$ETC_DIR/restic-password")
    record_credential "Backup encryption password (COPY IT OFF THE SERVER)" restic "$(cat "$ETC_DIR/restic-password")"
  fi
  "$CONFIG_DIR/scripts/backup.sh" --init
  install -m 644 "$CONFIG_DIR"/systemd/swifora-mail-*.service "$CONFIG_DIR"/systemd/swifora-mail-*.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now swifora-mail-backup.timer swifora-mail-status.timer >/dev/null 2>&1
  systemctl start swifora-mail-status.service || warn "first status report failed (see journalctl -u swifora-mail-status)"
  ok "daily backup at 02:30 to $(env_get RESTIC_REPOSITORY "$ETC_DIR/backup.env")"
  warn "the default backup location is on this server; set a separate one in $ETC_DIR/backup.env (README Backups)"
}

step_summary() {
  load_settings
  "$CONFIG_DIR/scripts/dns-records.sh" || true
  "$CONFIG_DIR/scripts/status.sh" || true
  echo
  log "Done"
  echo "  Admin console : https://$ADMIN_HOSTNAME/admin"
  echo "  Webmail       : https://$WEBMAIL_HOSTNAME/webmail"
  echo "  Status        : https://$ADMIN_HOSTNAME/status/"
  [[ -f $CREDENTIALS ]] && echo "  Credentials   : $CREDENTIALS (root only; move to a password manager, then delete)"
  echo "  Next          : DNS records above, then scripts/smoke-test.sh (README Testing)"
}

# ---------------------------------------------------------------------------
require_root "$@"
(( $# )) || { sed -n '2,14p' "$0"; exit 1; }
steps=("$@")
[[ ${steps[0]} == all ]] && steps=("${ALL_STEPS[@]}")
for step in "${steps[@]}"; do
  declare -F "step_$step" >/dev/null || die "unknown step: $step (steps: ${ALL_STEPS[*]})"
done
for step in "${steps[@]}"; do "step_$step"; done
