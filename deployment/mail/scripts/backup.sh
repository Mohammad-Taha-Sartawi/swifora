#!/usr/bin/env bash
# Encrypted, deduplicated backup of the whole mail system with restic:
# mailboxes, accounts/aliases/forwarding/auto-replies (Mailu database),
# webmail contacts and preferences (Roundcube database), DKIM keys,
# certificates, configuration and secrets, Rspamd learning data.
#
#   sudo ./backup.sh            run a backup now (the daily timer runs this)
#   sudo ./backup.sh --init     create the repository if it does not exist
#   sudo ./backup.sh --list     list snapshots
#
# Settings: /etc/swifora-mail/backup.env (see backup.env.example).
set -Eeuo pipefail
. "$(dirname "$0")/lib.sh"
require_root "$@"
load_settings

BACKUP_ENV="$ETC_DIR/backup.env"
[[ -f $BACKUP_ENV ]] || die "missing $BACKUP_ENV (run install.sh backups)"
set -a; . "$BACKUP_ENV"; set +a
: "${RESTIC_REPOSITORY:?set in $BACKUP_ENV}" "${RESTIC_PASSWORD_FILE:?set in $BACKUP_ENV}"
[[ -s $RESTIC_PASSWORD_FILE ]] || die "missing restic password file $RESTIC_PASSWORD_FILE"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE

STAGING=/var/backups/swifora-mail/staging
STAMP_DIR=/var/lib/swifora-mail

repo_exists() { restic cat config >/dev/null 2>&1; }

case ${1:-} in
  --init)
    if [[ $RESTIC_REPOSITORY == /* ]]; then install -d -m 700 "$RESTIC_REPOSITORY"; fi
    if repo_exists; then ok "repository $RESTIC_REPOSITORY already initialised"
    else restic init; ok "repository $RESTIC_REPOSITORY created"; fi
    exit 0 ;;
  --list) restic snapshots; exit 0 ;;
  "") ;;
  *) die "unknown option $1" ;;
esac

repo_exists || die "repository not initialised (run: $0 --init)"

# Consistent copies of the SQLite databases (the live files may be mid-write).
rm -rf "$STAGING"
install -d -m 700 "$STAGING/sqlite"
shopt -s nullglob
for db in "$MAILU_ROOT"/data/*.db "$MAILU_ROOT"/webmail/*.db; do
  out="$STAGING/sqlite/$(basename "$(dirname "$db")")-$(basename "$db")"
  sqlite3 "$db" ".backup '$out'"
  [[ $(sqlite3 "$out" 'PRAGMA integrity_check;') == ok ]] || die "integrity check failed for the copy of $db"
done
shopt -u nullglob
# Mailbox list with sizes, handy when restoring a single mailbox.
(cd "$MAILU_ROOT/mail" 2>/dev/null && du -s --block-size=1 -- */ 2>/dev/null) > "$STAGING/mailboxes.txt" || true

paths=("$MAILU_ROOT" "$CONFIG_DIR" "$STAGING" /etc/letsencrypt
       /etc/nginx/sites-available/swifora-mail.conf /etc/nginx/snippets/swifora-mail-proxy.conf
       /etc/nginx/swifora-mail-status.htpasswd /etc/fail2ban/jail.d/swifora-mail.conf)
existing=()
for p in "${paths[@]}"; do [[ -e $p ]] && existing+=("$p"); done

log "Backing up to $RESTIC_REPOSITORY"
restic backup --tag swifora-mail --host "$(hostname -s)" \
  --exclude "$MAILU_ROOT/clamav" \
  --exclude "$MAILU_ROOT/redis" \
  "${existing[@]}"

log "Applying retention (daily ${KEEP_DAILY:-14}, weekly ${KEEP_WEEKLY:-8}, monthly ${KEEP_MONTHLY:-6})"
restic forget --tag swifora-mail --prune \
  --keep-daily "${KEEP_DAILY:-14}" --keep-weekly "${KEEP_WEEKLY:-8}" --keep-monthly "${KEEP_MONTHLY:-6}"

if [[ $(date +%u) == 7 ]]; then
  log "Weekly repository check (${CHECK_SUBSET:-5%} of the data)"
  restic check --read-data-subset="${CHECK_SUBSET:-5%}"
fi

rm -rf "$STAGING"
install -d -m 755 "$STAMP_DIR"
touch "$STAMP_DIR/last-backup"
logger -t swifora-mail "backup finished to $RESTIC_REPOSITORY"
ok "backup finished"
