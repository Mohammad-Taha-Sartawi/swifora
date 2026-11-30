#!/usr/bin/env bash
# Phase 1 — read-only feasibility check of the server. Changes nothing.
#   sudo ./preflight.sh
# Exit code 0 = no blockers (warnings may remain), 1 = blockers found.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_settings

blockers=0
block() { bad "$*"; blockers=$((blockers + 1)); }

log "System"
. /etc/os-release 2>/dev/null && ok "$PRETTY_NAME, kernel $(uname -r), $(nproc) CPU"
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
swap_mb=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
if (( mem_mb >= 6000 )); then ok "RAM ${mem_mb} MB"
elif (( mem_mb >= 3500 )); then
  if (( swap_mb >= 1500 )); then ok "RAM ${mem_mb} MB + swap ${swap_mb} MB"
  else warn "RAM ${mem_mb} MB and swap ${swap_mb} MB: ClamAV needs ~1.3 GB; add swap (install.sh swap)"; fi
else block "RAM ${mem_mb} MB: too little for Mailu with ClamAV (set ANTIVIRUS=none or upgrade)"; fi
avail_gb=$(df -BG --output=avail "$(dirname "$MAILU_ROOT")" | tail -n1 | tr -dc '0-9')
if (( avail_gb >= 20 )); then ok "Disk: ${avail_gb} GB free"; else warn "Disk: only ${avail_gb} GB free"; fi

log "Software"
if have docker; then ok "$(docker --version)"; else block "Docker is not installed"; fi
if docker compose version >/dev/null 2>&1; then ok "$(docker compose version)"; else block "Docker Compose v2 plugin missing"; fi
if have nginx; then ok "$(nginx -v 2>&1)"; else block "nginx is not installed (needed as the HTTPS front)"; fi
if have certbot; then ok "certbot $(certbot --version 2>&1 | awk '{print $2}')"; else block "certbot is not installed"; fi
for tool in dig openssl restic sqlite3 fail2ban-client ipset swaks; do
  if have "$tool"; then ok "$tool present"; else warn "$tool missing (install.sh packages installs it)"; fi
done

log "Ports"
for port in 25 465 587 993; do
  if ss -Htln "( sport = :$port )" | grep -q .; then
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^swifora-mail-front'; then ok "port $port: Mailu already listening"
    else block "port $port is already used: $(ss -Htlnp "( sport = :$port )" | head -n1)"; fi
  else ok "port $port free"; fi
done
http_port=${HTTP_BIND##*:}
if ss -Htln "( sport = :$http_port )" | grep -q . && ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^swifora-mail-front'; then
  block "port $http_port (Mailu web, $HTTP_BIND) is already used"
else ok "port $http_port free for Mailu web ($HTTP_BIND)"; fi
for unit in postfix sendmail exim4; do
  # Some provider images ship a host MTA; "install.sh packages" stops and
  # disables it so Mailu can own port 25.
  if systemctl is-active --quiet "$unit" 2>/dev/null || systemctl is-enabled --quiet "$unit" 2>/dev/null; then
    warn "host $unit is installed and would compete for port 25 (install.sh packages stops and disables it)"
  fi
done

log "Network"
ips=$(ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | tr '\n' ' ')
public=$(curl -4 -s -m 8 https://api.ipify.org || true)
if [[ -n $public && " $ips " == *" $public "* ]]; then ok "public IP $public is on this machine (no NAT)"
elif [[ -n $public ]]; then warn "public IP $public is not a local address ($ips): behind NAT, port forwarding needed (see README)"
else warn "could not determine the public IP"; fi
if [[ -n $public && $public != "$PUBLIC_IP" ]]; then warn "PUBLIC_IP in .env is $PUBLIC_IP but the server reports $public"; fi
if [[ $public =~ ^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\. ]]; then block "public IP is in the CGNAT range: inbound mail impossible"; fi

# Mailu sends over IPv4, so test IPv4 addresses: a host name may resolve to
# IPv6 first, and some providers (InterServer) block 25 on IPv4 only.
smtp_banner() { timeout 8 bash -c "exec 3<>/dev/tcp/$1/25 && head -c 3 <&3" 2>/dev/null | grep -q 220; }
out25=0; out25v6=0
for mx in gmail-smtp-in.l.google.com hotmail-com.olc.protection.outlook.com mta5.am0.yahoodns.net; do
  ip4=$(getent ahostsv4 "$mx" | awk 'NR==1 {print $1}')
  if [[ -n $ip4 ]] && smtp_banner "$ip4"; then out25=1; break; fi
done
ip6=$(getent ahostsv6 gmail-smtp-in.l.google.com | awk 'NR==1 {print $1}')
[[ -n $ip6 ]] && smtp_banner "$ip6" && out25v6=1
if (( out25 )); then ok "outgoing port 25 works over IPv4 (direct delivery possible)"
else warn "outgoing port 25 is BLOCKED over IPv4: external delivery needs the block lifted or RELAYHOST (README 'Outgoing port 25')"
  (( out25v6 )) && warn "  (port 25 is open over IPv6 only; Mailu does not send over IPv6, so this does not help)"; fi
if timeout 8 bash -c 'exec 3<>/dev/tcp/smtp.gmail.com/587 && head -c 3 <&3' 2>/dev/null | grep -q 220; then ok "outgoing port 587 works (a relay is usable)"
else warn "outgoing port 587 blocked too"; fi

if ! have dig; then
  warn "dig missing: PTR, A and MX checks skipped (run 'install.sh packages', then preflight again)"
else
  ptr=$(dig +short -x "$PUBLIC_IP" @1.1.1.1 | sed 's/\.$//' | head -n1)
  if [[ $ptr == "$MAIL_HOSTNAME" ]]; then ok "PTR $PUBLIC_IP -> $ptr"
  else warn "PTR $PUBLIC_IP -> ${ptr:-none}; should be $MAIL_HOSTNAME (InterServer panel: Reverse DNS)"; fi
fi

if have ufw && ufw status 2>/dev/null | grep -q 'Status: active'; then
  for port in 25 465 587 993; do
    ufw status | grep -qE "^$port/tcp +ALLOW" && ok "ufw allows $port/tcp" || warn "ufw does not list $port/tcp (install.sh firewall adds it)"
  done
fi

if have dig; then
  log "DNS (public view)"
  for name in "${WEB_HOSTNAMES[@]}"; do
    a=$(resolve_a "$name")
    if [[ $a == "$PUBLIC_IP" ]]; then ok "$name -> $a"
    else warn "$name -> ${a:-no A record} (needed before install.sh certs)"; fi
  done
  mx=$(dig +short MX "$MAIL_DOMAIN" @1.1.1.1 | sort -n | head -n1)
  [[ $mx == *"$MAIL_HOSTNAME." ]] && ok "MX $MAIL_DOMAIN -> $mx" || warn "MX $MAIL_DOMAIN -> ${mx:-none} (should be 10 $MAIL_HOSTNAME.)"
fi
echo
if (( blockers )); then bad "$blockers blocker(s) found"; exit 1; fi
ok "no blockers"
