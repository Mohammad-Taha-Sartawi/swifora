#!/usr/bin/env bash
# Acceptance checks for the mail server.
#
# On the server (as root):
#   sudo SMOKE_USER=admin@swifora.com ./smoke-test.sh
#     Services, TLS on every port, web endpoints, autoconfig, no plain-text
#     ports, relay refused, then a real mail round trip with the account's
#     password (asked for, never on the command line): send over 587 and
#     465 with an attachment, read it back over IMAP, an alias delivery,
#     unauthenticated sending refused, and the EICAR malware test refused.
#     SMOKE_EXTERNAL_TO=someone@gmail.com also sends a message to an outside
#     mailbox (check its inbox and the headers by hand).
#
# From any other machine (the open-relay test must come from outside):
#   ./smoke-test.sh --external mail.swifora.com
set -uo pipefail
HERE=$(dirname "$0")
. "$HERE/lib.sh"

passed=0 failed=0
pass() { ok "$*"; passed=$((passed + 1)); }
fail() { bad "$*"; failed=$((failed + 1)); }

tls_check() {  # host port [starttls-proto]
  local host=$1 port=$2 proto=${3:-} out
  local args=(-connect "$host:$port" -servername "$host" -verify_hostname "$host" -verify_return_error -brief)
  [[ -n $proto ]] && args+=(-starttls "$proto")
  if out=$(timeout 15 openssl s_client "${args[@]}" </dev/null 2>&1) && grep -q 'Verification: OK' <<<"$out"; then
    pass "TLS on $port${proto:+ (STARTTLS)}: $(grep -m1 'Protocol version' <<<"$out" | sed 's/.*: //') valid certificate for $host"
  else
    fail "TLS on $port${proto:+ (STARTTLS)}: $(grep -m1 -iE 'error|verif' <<<"$out")"
  fi
}

port_closed() {  # host port label
  if timeout 6 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null; then fail "$3 port $2 is reachable (should be closed)"
  else pass "$3 port $2 closed"; fi
}

relay_check() {  # host
  local out
  out=$(printf 'Subject: relay test\r\n\r\nrelay test\r\n' |
    curl -s -S --max-time 30 --url "smtp://$1:25" --ssl \
      --mail-from relay-test@example.org --mail-rcpt relay-target@example.net -T - 2>&1)
  if grep -qiE 'RCPT failed: 5|relay access denied|not permitted|rejected' <<<"$out"; then
    pass "open relay refused on port 25 ($(grep -oiE 'RCPT failed: [0-9]+' <<<"$out" | head -n1))"
  else
    fail "relay test did not get a refusal: ${out:-accepted?}"
  fi
}

if [[ ${1:-} == --external ]]; then
  host=${2:?usage: smoke-test.sh --external mail.example.com}
  log "External checks against $host"
  for port in 25 465 587 993; do
    if timeout 8 bash -c "exec 3<>/dev/tcp/$host/$port" 2>/dev/null; then pass "port $port reachable"
    else fail "port $port not reachable (firewall, provider or ISP blocking)"; fi
  done
  tls_check "$host" 465; tls_check "$host" 993; tls_check "$host" 587 smtp
  port_closed "$host" 143 "plain IMAP"; port_closed "$host" 110 "plain POP3"
  relay_check "$host"
  echo; log "passed $passed, failed $failed"; (( failed == 0 ))
  exit $?
fi

require_root "$@"
load_settings
H=$MAIL_HOSTNAME

log "Services"
while read -r svc st health; do
  [[ -z $svc ]] && continue
  if [[ $st == running && ( -z ${health:-} || $health == healthy ) ]]; then pass "$svc $st${health:+ ($health)}"
  else fail "$svc $st${health:+ ($health)}"; fi
done < <(compose ps -a --format '{{.Service}} {{.State}} {{.Health}}' | sort)

log "TLS"
tls_check "$H" 465; tls_check "$H" 993; tls_check "$H" 587 smtp; tls_check "$H" 25 smtp
for name in "$WEBMAIL_HOSTNAME" "$ADMIN_HOSTNAME" "$AUTOCONFIG_HOSTNAME" "$AUTODISCOVER_HOSTNAME"; do tls_check "$name" 443; done
port_closed "$PUBLIC_IP" 143 "plain IMAP"; port_closed "$PUBLIC_IP" 110 "plain POP3"
port_closed "$PUBLIC_IP" 4190 "ManageSieve"; port_closed "$PUBLIC_IP" 8080 "Mailu web (internal)"

log "Web"
code() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 "$@"; }
r=$(code "https://$WEBMAIL_HOSTNAME/webmail/")
[[ $r == 302*sso/login* || $r == 200* ]] && pass "webmail answers ($r)" || fail "webmail: $r"
r=$(code "https://$ADMIN_HOSTNAME/admin/")
[[ $r == 30[0-9]* || $r == 200* ]] && pass "admin console answers ($r)" || fail "admin console: $r"
r=$(code "https://$ADMIN_HOSTNAME/status/")
[[ $r == 401* ]] && pass "status page requires a password" || fail "status page: $r (expected 401)"
r=$(code "http://$WEBMAIL_HOSTNAME/")
[[ $r == 301*https://* ]] && pass "HTTP redirects to HTTPS" || fail "HTTP redirect: $r"
x=$(curl -s --max-time 15 "https://$AUTOCONFIG_HOSTNAME/mail/config-v1.1.xml?emailaddress=test@$MAIL_DOMAIN")
grep -q "<hostname>$H</hostname>" <<<"$x" && pass "Thunderbird autoconfig names $H" || fail "autoconfig: ${x:0:120}"
x=$(curl -s --max-time 15 -H 'Content-Type: text/xml' --data \
  "<?xml version=\"1.0\"?><Autodiscover xmlns=\"http://schemas.microsoft.com/exchange/autodiscover/outlook/requestschema/2006\"><Request><EMailAddress>test@$MAIL_DOMAIN</EMailAddress><AcceptableResponseSchema>http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a</AcceptableResponseSchema></Request></Autodiscover>" \
  "https://$AUTODISCOVER_HOSTNAME/autodiscover/autodiscover.xml")
grep -q "$H" <<<"$x" && pass "Outlook autodiscover names $H" || fail "autodiscover: ${x:0:120}"

log "Relay"
relay_check "$H"

if [[ -z ${SMOKE_USER:-} ]]; then
  warn "SMOKE_USER not set: mail round-trip tests skipped"
else
  log "Mail round trip as $SMOKE_USER"
  read -r -s -p "  password for $SMOKE_USER: " SMOKE_PASS; echo
  work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
  (umask 077; printf 'machine %s login %s password %s\n' "$H" "$SMOKE_USER" "$SMOKE_PASS" > "$work/netrc")
  unset SMOKE_PASS

  make_message() {  # to subject [attachment-file]
    local boundary="b$(openssl rand -hex 8)"
    printf 'From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMessage-ID: <%s@%s>\r\nMIME-Version: 1.0\r\n' \
      "$SMOKE_USER" "$1" "$2" "$(date -R)" "$(openssl rand -hex 12)" "$MAIL_DOMAIN"
    if [[ -n ${3:-} ]]; then
      printf 'Content-Type: multipart/mixed; boundary="%s"\r\n\r\n--%s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSwifora smoke test %s\r\n--%s\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="smoke.bin"\r\n\r\n' \
        "$boundary" "$boundary" "$2" "$boundary"
      base64 -w 76 "$3" | sed 's/$/\r/'
      printf '\r\n--%s--\r\n' "$boundary"
    else
      printf 'Content-Type: text/plain; charset=utf-8\r\n\r\nSwifora smoke test %s\r\n' "$2"
    fi
  }
  send() {  # url to subject [attachment]
    make_message "$2" "$3" "${4:-}" | curl -s -S --max-time 60 --url "$1" --ssl-reqd --netrc-file "$work/netrc" \
      --mail-from "$SMOKE_USER" --mail-rcpt "$2" -T - 2>&1
  }
  find_uid() {  # subject -> UID in INBOX (waits up to 60 s)
    local i out
    for i in $(seq 1 12); do
      out=$(curl -s --max-time 20 --netrc-file "$work/netrc" "imaps://$H/INBOX" -X "UID SEARCH SUBJECT \"$1\"" 2>/dev/null)
      out=$(sed -n 's/^\* SEARCH \([0-9 ]*\).*/\1/p' <<<"$out" | tr -s ' ' '\n' | grep -E '^[0-9]+$' | tail -n1)
      [[ -n $out ]] && { echo "$out"; return 0; }
      sleep 5
    done
    return 1
  }

  head -c 200000 /dev/urandom > "$work/attachment.bin"
  token="smoke-587-$(date +%s)"
  if err=$(send "smtp://$H:587" "$SMOKE_USER" "$token" "$work/attachment.bin"); then pass "sent over 587 (STARTTLS + login) with a 200 KB attachment"
  else fail "send over 587: $err"; fi
  if uid=$(find_uid "$token"); then
    pass "message delivered and found over IMAPS (UID $uid)"
    msg=$(curl -s --max-time 30 --netrc-file "$work/netrc" "imaps://$H/INBOX;UID=$uid")
    expected=$(sha256sum "$work/attachment.bin" | cut -d' ' -f1)
    got=$(python3 -c '
import sys, email, hashlib
msg = email.message_from_bytes(sys.stdin.buffer.read())
for part in msg.walk():
    if part.get_filename() == "smoke.bin":
        print(hashlib.sha256(part.get_payload(decode=True)).hexdigest())
' <<<"$msg")
    [[ $got == "$expected" ]] && pass "attachment arrived intact (SHA-256 matches)" || fail "attachment differs after delivery"
  else
    fail "message over 587 not found in INBOX within 60 s"
  fi

  token="smoke-465-$(date +%s)"
  if err=$(send "smtps://$H:465" "$SMOKE_USER" "$token"); then pass "sent over 465 (implicit TLS)"
  else fail "send over 465: $err"; fi
  find_uid "$token" >/dev/null && pass "465 message delivered" || fail "465 message not delivered"

  alias_local="smoketest$(openssl rand -hex 3)"
  if compose exec -T admin flask mailu alias "$alias_local" "$MAIL_DOMAIN" "$SMOKE_USER" >/dev/null 2>&1; then
    token="smoke-alias-$(date +%s)"
    send "smtp://$H:587" "$alias_local@$MAIL_DOMAIN" "$token" >/dev/null 2>&1
    find_uid "$token" >/dev/null && pass "alias $alias_local@$MAIL_DOMAIN delivered to $SMOKE_USER" || fail "alias delivery failed"
    compose exec -T admin flask mailu alias-delete "$alias_local@$MAIL_DOMAIN" >/dev/null 2>&1 || warn "remove alias $alias_local@$MAIL_DOMAIN by hand"
  else
    fail "could not create a test alias"
  fi

  out=$(make_message "$SMOKE_USER" unauthenticated | curl -s -S --max-time 30 --url "smtp://$H:587" --ssl-reqd \
    --mail-from "$SMOKE_USER" --mail-rcpt "$SMOKE_USER" -T - 2>&1)
  [[ $? -ne 0 || $out == *"failed"* ]] && pass "sending without login refused on 587" || fail "587 accepted mail without login"

  eicar='X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
  printf '%s' "$eicar" > "$work/eicar.com"
  token="smoke-eicar-$(date +%s)"
  if err=$(send "smtp://$H:587" "$SMOKE_USER" "$token" "$work/eicar.com"); then
    sleep 10
    find_uid "$token" >/dev/null 2>&1 && fail "EICAR test file was delivered (antivirus not working)" ||
      pass "EICAR test file not delivered"
  else
    pass "EICAR test file refused by the antivirus ($(grep -oE '[0-9]{3}[^"]{0,60}' <<<"$err" | head -n1))"
  fi

  if [[ -n ${SMOKE_EXTERNAL_TO:-} ]]; then
    token="Swifora outbound test $(date +%s)"
    if err=$(send "smtp://$H:587" "$SMOKE_EXTERNAL_TO" "$token"); then
      pass "accepted for $SMOKE_EXTERNAL_TO; check that inbox (and Spam) for \"$token\", then 'Show original': SPF, DKIM and DMARC should say PASS"
      warn "accepted is not delivered: status.sh shows the queue; deferrals mean outgoing port 25 is still blocked"
    else
      fail "external send refused: $err"
    fi
  fi
fi

echo
log "passed $passed, failed $failed"
(( failed == 0 ))
