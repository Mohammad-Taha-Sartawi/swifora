#!/usr/bin/env bash
# Mail server status: accounts, storage, queue, deliveries and failures in
# the last 24 h, spam, service health, certificate, bans and last backup.
# Complements Mailu's admin console (accounts, quotas) and the Rspamd page
# (/admin/antispam: spam statistics) with what neither shows.
#   sudo ./status.sh                          print a report
#   sudo ./status.sh --html FILE [--quiet]    also write the dashboard page
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_settings

html_out="" quiet=0
while (( $# )); do
  case $1 in
    --html) html_out=$2; shift 2 ;;
    --quiet) quiet=1; shift ;;
    *) die "unknown option $1" ;;
  esac
done

declare -a ROWS=()   # "section|label|value|state" (state: ok, warn, bad, info)
add() { ROWS+=("$1|$2|$3|${4:-info}"); }
human() { numfmt --to=iec --suffix=B "${1:-0}" 2>/dev/null || echo "${1:-0} B"; }

# --- Accounts (Mailu's SQLite database, opened read-only) -----------------
db="$MAILU_ROOT/data/main.db"
if [[ -r $db ]] && have sqlite3; then
  IFS='|' read -r total enabled quota used < <(sqlite3 -readonly "$db" \
    "SELECT count(*), coalesce(sum(enabled),0), coalesce(sum(quota_bytes),0), coalesce(sum(quota_bytes_used),0) FROM user;" 2>/dev/null)
  domains=$(sqlite3 -readonly "$db" "SELECT count(*) FROM domain;" 2>/dev/null)
  aliases=$(sqlite3 -readonly "$db" "SELECT count(*) FROM alias;" 2>/dev/null)
  add Accounts "Email accounts" "${total:-?}"
  add Accounts "Active / disabled" "${enabled:-?} / $(( ${total:-0} - ${enabled:-0} ))"
  add Accounts "Domains / aliases" "${domains:-?} / ${aliases:-?}"
  add Storage "Mailbox usage (quota accounting)" "$(human "${used:-0}") of $(human "${quota:-0}") allocated"
elif [[ ! -e $db ]]; then
  add Accounts "Email accounts" "no Mailu database yet ($db)" warn
elif ! have sqlite3; then
  add Accounts "Email accounts" "sqlite3 not installed" warn
else
  add Accounts "Email accounts" "database not readable (run as root)" warn
fi

# --- Storage ---------------------------------------------------------------
if [[ -d $MAILU_ROOT/mail ]]; then
  add Storage "Mail on disk" "$(human "$(du -sb "$MAILU_ROOT/mail" 2>/dev/null | cut -f1)")"
fi
disk_path=$MAILU_ROOT; [[ -d $disk_path ]] || disk_path=$(dirname "$MAILU_ROOT")
read -r size avail pcent < <(df -B1 --output=size,avail,pcent "$disk_path" 2>/dev/null | tail -n1)
pc=${pcent%\%}; pc=${pc:-0}
state=ok; (( pc >= 80 )) && state=warn; (( pc >= 90 )) && state=bad
add Storage "Server disk free" "$(human "$avail") of $(human "$size") (${pcent} used)" "$state"

# --- Services --------------------------------------------------------------
if compose ps -a --format '{{.Service}}' >/dev/null 2>&1; then
  while read -r svc st health; do
    [[ -z $svc ]] && continue
    state=ok
    [[ $st != running ]] && state=bad
    [[ -n ${health:-} && $health != healthy ]] && state=warn
    add Services "$svc" "$st${health:+ ($health)}" "$state"
  done < <(compose ps -a --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null | sort)
  running=1
else
  add Services "Mailu" "not running" bad
  running=0
fi

# --- Queue and deliveries (Postfix) ----------------------------------------
if (( running )) && compose ps --status running --services 2>/dev/null | grep -qx smtp; then
  queue=$(compose exec -T smtp postqueue -j 2>/dev/null)
  q_total=$(grep -c '"queue_id"' <<<"$queue" || true)
  q_deferred=$(grep -c '"queue_name": *"deferred"' <<<"$queue" || true)
  state=ok; (( q_deferred > 0 )) && state=warn; (( q_deferred > 50 )) && state=bad
  add Queue "Messages in queue" "$q_total (deferred: $q_deferred)" "$state"

  logs=$(compose logs --no-log-prefix --since 24h smtp 2>/dev/null)
  out_sent=$(grep -cE 'postfix/smtp\[[0-9]+\]: .* status=sent' <<<"$logs" || true)
  in_sent=$(grep -cE 'postfix/lmtp\[[0-9]+\]: .* status=sent' <<<"$logs" || true)
  bounced=$(grep -c 'status=bounced' <<<"$logs" || true)
  deferred=$(grep -c 'status=deferred' <<<"$logs" || true)
  rejected=$(grep -c 'NOQUEUE: reject' <<<"$logs" || true)
  add "Last 24 h" "Delivered to mailboxes (incoming + internal)" "$in_sent"
  add "Last 24 h" "Sent to other servers (outgoing)" "$out_sent"
  state=ok; (( bounced > 0 )) && state=warn
  add "Last 24 h" "Failed deliveries (bounced)" "$bounced" "$state"
  add "Last 24 h" "Delivery attempts deferred (retrying)" "$deferred" "$([[ $deferred -gt 0 ]] && echo warn || echo ok)"
  add "Last 24 h" "Rejected at SMTP (spam, unknown users, blocklists)" "$rejected"
  last_defer=$(grep 'status=deferred' <<<"$logs" | tail -n1 | sed -n 's/.*status=deferred (\(.*\))$/\1/p' | cut -c1-160)
  [[ -n $last_defer ]] && add "Last 24 h" "Latest deferral reason" "$last_defer" warn
fi

# --- Spam (Rspamd counters since its last restart) -------------------------
if (( running )) && compose ps --status running --services 2>/dev/null | grep -qx antispam; then
  stat=$(compose exec -T antispam rspamc stat 2>/dev/null)
  if [[ -n $stat ]]; then
    scanned=$(sed -n 's/^Messages scanned: \([0-9]*\).*/\1/p' <<<"$stat")
    rej=$(sed -n 's/^Messages with action reject: \([0-9]*\).*/\1/p' <<<"$stat")
    junk=$(sed -n 's/^Messages with action add header: \([0-9]*\).*/\1/p' <<<"$stat")
    grey=$(sed -n 's/^Messages with action soft reject: \([0-9]*\).*/\1/p' <<<"$stat")
    add Spam "Scanned (since Rspamd start)" "${scanned:-?}"
    add Spam "Rejected as spam / malware" "${rej:-?}"
    add Spam "Delivered to Junk" "${junk:-?}"
    add Spam "Greylisted / temporarily refused" "${grey:-?}"
  else
    add Spam "Rspamd" "statistics unavailable; see https://$ADMIN_HOSTNAME/admin/antispam" warn
  fi
fi

# --- Certificate -----------------------------------------------------------
cert="$MAILU_ROOT/certs/cert.pem"
if [[ -r $cert ]]; then
  end=$(openssl x509 -enddate -noout -in "$cert" | cut -d= -f2)
  days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
  state=ok; (( days < 20 )) && state=warn; (( days < 7 )) && state=bad
  add Certificate "Mail certificate expires" "$end ($days days)" "$state"
  live=$(timeout 10 openssl s_client -connect "$PUBLIC_IP:465" -servername "$MAIL_HOSTNAME" </dev/null 2>/dev/null |
    openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [[ -n $live ]]; then add Certificate "Served on port 465" "$live" "$([[ $live == "$end" ]] && echo ok || echo warn)"
  else add Certificate "Served on port 465" "no TLS answer" bad; fi
else
  add Certificate "Mail certificate" "missing ($cert)" bad
fi

# --- Security --------------------------------------------------------------
if have fail2ban-client; then
  for jail in swifora-mail-auth swifora-mail-bots; do
    n=$(fail2ban-client status "$jail" 2>/dev/null | sed -n 's/.*Currently banned:\s*//p')
    add Security "Banned now ($jail)" "${n:-jail not active}" "$([[ -n $n ]] && echo ok || echo warn)"
  done
fi

# --- Backups ---------------------------------------------------------------
stamp=/var/lib/swifora-mail/last-backup
if [[ -f $stamp ]]; then
  age_h=$(( ( $(date +%s) - $(stat -c %Y "$stamp") ) / 3600 ))
  add Backup "Last successful backup" "$(date -d "@$(stat -c %Y "$stamp")" '+%F %R') (${age_h} h ago)" "$([[ $age_h -le 30 ]] && echo ok || echo bad)"
else
  add Backup "Last successful backup" "none yet" warn
fi

# --- Output ----------------------------------------------------------------
if (( ! quiet )); then
  section=""
  for row in "${ROWS[@]}"; do
    IFS='|' read -r sec label value state <<<"$row"
    [[ $sec != "$section" ]] && { printf '\n%s%s%s\n' "$C_BLD" "$sec" "$C_OFF"; section=$sec; }
    case $state in ok) c=$C_GRN ;; warn) c=$C_YLW ;; bad) c=$C_RED ;; *) c="" ;; esac
    printf '  %-48s %s%s%s\n' "$label" "$c" "$value" "$C_OFF"
  done
  echo
fi

if [[ -n $html_out ]]; then
  esc() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' <<<"$1"; }
  tmp=$(mktemp "$(dirname "$html_out")/.status.XXXXXX")
  {
    cat <<'HTML'
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="300"><title>Swifora mail status</title>
<style>
:root { --bg:#f7f5ef; --card:#fff; --ink:#14233b; --muted:#5c6b80; --line:#e3e0d6; --ok:#1f8a52; --warn:#a86b00; --bad:#c0392b; --accent:#0a9aa0; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1626; --card:#14213a; --ink:#e8eef7; --muted:#9aa8bd; --line:#24324d; --ok:#4cc38a; --warn:#f0b54a; --bad:#ff6b5e; --accent:#2fd3d8; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width:960px; margin:0 auto; padding:24px 16px 48px; }
h1 { font-size:22px; margin:0 0 4px; } .sub { color:var(--muted); margin:0 0 20px; }
.grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:14px; }
section { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
h2 { font-size:14px; text-transform:uppercase; letter-spacing:.04em; color:var(--accent); margin:0 0 8px; }
.row { display:flex; justify-content:space-between; gap:12px; padding:6px 0; border-top:1px solid var(--line); }
.row:first-of-type { border-top:0; } .label { color:var(--muted); } .value { text-align:right; font-weight:600; overflow-wrap:anywhere; }
.ok { color:var(--ok); } .warn { color:var(--warn); } .bad { color:var(--bad); }
a { color:var(--accent); }
</style></head><body><main>
<h1>Swifora mail status</h1>
HTML
    printf '<p class="sub">%s · generated %s · refreshes every 5 minutes · <a href="/admin/">Admin console</a> · <a href="/admin/antispam/">Spam statistics</a></p>\n<div class="grid">\n' \
      "$(esc "$MAIL_HOSTNAME")" "$(date '+%F %T %Z')"
    section=""
    for row in "${ROWS[@]}"; do
      IFS='|' read -r sec label value state <<<"$row"
      if [[ $sec != "$section" ]]; then
        [[ -n $section ]] && echo '</section>'
        printf '<section><h2>%s</h2>\n' "$(esc "$sec")"
        section=$sec
      fi
      printf '<div class="row"><span class="label">%s</span><span class="value %s">%s</span></div>\n' \
        "$(esc "$label")" "$state" "$(esc "$value")"
    done
    [[ -n $section ]] && echo '</section>'
    echo '</div></main></body></html>'
  } > "$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$html_out"
fi
exit 0
