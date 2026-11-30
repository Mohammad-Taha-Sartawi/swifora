#!/usr/bin/env bash
# Prints the DNS records the mail domain needs, with the real DKIM key, and
# compares each one with what public DNS answers now. Read-only.
#   sudo ./dns-records.sh            (sudo to read the DKIM key)
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_settings

D=$MAIL_DOMAIN
H=$MAIL_HOSTNAME
dkim_value="(run install.sh dkim first)"
if [[ -r $DKIM_KEY ]]; then
  dkim_value="v=DKIM1; k=rsa; p=$(dkim_public_b64 "$DKIM_KEY")"
elif [[ -e $DKIM_KEY ]]; then
  dkim_value="(run with sudo to read $DKIM_KEY)"
fi

# name|type|value|ttl|where
records=(
  "$H|A|$PUBLIC_IP|3600|DNS (GoDaddy)"
  "$WEBMAIL_HOSTNAME|A|$PUBLIC_IP|3600|DNS (GoDaddy)"
  "$ADMIN_HOSTNAME|A|$PUBLIC_IP|3600|DNS (GoDaddy)"
  "$AUTOCONFIG_HOSTNAME|A|$PUBLIC_IP|3600|DNS (GoDaddy)"
  "$AUTODISCOVER_HOSTNAME|A|$PUBLIC_IP|3600|DNS (GoDaddy)"
  "$D|MX|10 $H.|3600|DNS (GoDaddy)"
  "$D|TXT|v=spf1 mx ~all|3600|DNS (GoDaddy)"
  "$DKIM_SELECTOR._domainkey.$D|TXT|$dkim_value|3600|DNS (GoDaddy)"
  "_dmarc.$D|TXT|v=DMARC1; p=none; rua=mailto:dmarc@$D; fo=1; adkim=r; aspf=r|3600|DNS (GoDaddy) — replaces the existing record, needs approval"
  "_smtp._tls.$D|TXT|v=TLSRPTv1; rua=mailto:tlsrpt@$D|3600|DNS (GoDaddy)"
  "_submissions._tcp.$D|SRV|0 1 465 $H.|3600|DNS (GoDaddy)"
  "_submission._tcp.$D|SRV|0 1 587 $H.|3600|DNS (GoDaddy)"
  "_imaps._tcp.$D|SRV|0 1 993 $H.|3600|DNS (GoDaddy)"
  "_imap._tcp.$D|SRV|0 0 0 .|3600|DNS (GoDaddy) — says: no plain IMAP"
  "_pop3._tcp.$D|SRV|0 0 0 .|3600|DNS (GoDaddy) — says: no plain POP3"
  "_autodiscover._tcp.$D|SRV|0 1 443 $AUTODISCOVER_HOSTNAME.|3600|DNS (GoDaddy)"
  "$PUBLIC_IP|PTR|$H|—|Hosting provider (InterServer panel: Reverse DNS), not DNS"
)

current() {
  local name=$1 type=$2
  case $type in
    PTR) dig +short -x "$name" @1.1.1.1 | sed 's/\.$//' | head -n1 ;;
    TXT) dig +short TXT "$name" @1.1.1.1 | sed -e 's/" "//g' -e 's/"//g' | tr '\n' ' ' | sed 's/ $//' ;;
    *)   dig +short "$type" "$name" @1.1.1.1 | tr '\n' ' ' | sed 's/ $//' ;;
  esac
}

log "DNS records for $D (TTL in seconds; use 600 while setting up)"
for rec in "${records[@]}"; do
  IFS='|' read -r name type value ttl where <<<"$rec"
  now=$(current "$name" "$type")
  printf '\n%s%-34s %-4s%s  TTL %s  [%s]\n    value:   %s\n' "$C_BLD" "$name" "$type" "$C_OFF" "$ttl" "$where" "$value"
  if [[ -z $now ]]; then
    printf '    %snow:     (missing)%s\n' "$C_YLW" "$C_OFF"
  elif [[ $type == TXT && $name == "$D" ]]; then
    if grep -q 'v=spf1' <<<"$now"; then printf '    now:     %s\n' "$now"; else printf '    %snow:     no SPF (other TXT: %s)%s\n' "$C_YLW" "$now" "$C_OFF"; fi
  elif [[ $now == "$value" || $now == "${value%.}" ]]; then
    printf '    %snow:     matches%s\n' "$C_GRN" "$C_OFF"
  else
    printf '    %snow:     %s%s\n' "$C_YLW" "$now" "$C_OFF"
  fi
done
echo
echo "DKIM value longer than 255 characters: GoDaddy splits it automatically;"
echo "elsewhere enter it as several quoted strings in one TXT record."
