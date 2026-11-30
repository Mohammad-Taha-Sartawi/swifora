#!/usr/bin/env bash
# Restore from the restic backups made by backup.sh.
#
#   sudo ./restore.sh list
#       Snapshots in the repository.
#   sudo ./restore.sh test [SNAPSHOT]
#       Restore drill, changes nothing live: restores into a temporary
#       folder, checks the databases and counts the mailboxes and messages.
#   sudo ./restore.sh mailbox USER@DOMAIN [SNAPSHOT]
#       Puts back one mailbox's messages as they were in SNAPSHOT (default:
#       latest). Messages received since are kept; deleted ones come back.
#   sudo ./restore.sh full [SNAPSHOT] --yes
#       Disaster recovery on a freshly installed server (install.sh layout
#       done): stops Mailu, restores all data, configuration, DKIM keys and
#       certificates, then starts Mailu. Overwrites the current mail data.
set -Eeuo pipefail
. "$(dirname "$0")/lib.sh"
case ${1:-} in list|test|mailbox|full) ;; *) sed -n '2,18p' "$0"; exit 1 ;; esac
require_root "$@"
load_settings

BACKUP_ENV="$ETC_DIR/backup.env"
[[ -f $BACKUP_ENV ]] || die "missing $BACKUP_ENV — on a new server copy it and the restic password file back first"
set -a; . "$BACKUP_ENV"; set +a
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE
STAGING=/var/backups/swifora-mail/staging

cmd=${1:-}; shift || true

case $cmd in
  list)
    restic snapshots --tag swifora-mail ;;

  test)
    snap=${1:-latest}
    work=$(mktemp -d /var/tmp/swifora-mail-restore-test.XXXXXX)
    trap 'rm -rf "$work"' EXIT
    log "Restoring snapshot $snap into $work (nothing live is touched)"
    restic restore "$snap" --target "$work" --include "$STAGING" --include "$MAILU_ROOT/mail" --include "$MAILU_ROOT/dkim"
    fails=0
    for db in "$work$STAGING"/sqlite/*.db; do
      [[ -e $db ]] || { bad "no database copies in the snapshot"; fails=1; break; }
      if [[ $(sqlite3 "$db" 'PRAGMA integrity_check;') == ok ]]; then ok "$(basename "$db"): integrity ok"
      else bad "$(basename "$db"): integrity check failed"; fails=1; fi
    done
    main="$work$STAGING/sqlite/data-main.db"
    if [[ -e $main ]]; then
      ok "accounts: $(sqlite3 "$main" 'SELECT count(*) FROM user;'), aliases: $(sqlite3 "$main" 'SELECT count(*) FROM alias;'), domains: $(sqlite3 "$main" 'SELECT count(*) FROM domain;')"
    fi
    if [[ -d $work$MAILU_ROOT/mail ]]; then
      boxes=$(find "$work$MAILU_ROOT/mail" -mindepth 1 -maxdepth 1 -type d | wc -l)
      msgs=$(find "$work$MAILU_ROOT/mail" -type f -path '*/cur/*' -o -type f -path '*/new/*' | wc -l)
      ok "mailboxes: $boxes, messages: $msgs"
    else
      warn "no mailboxes in the snapshot"
    fi
    compgen -G "$work$MAILU_ROOT/dkim/*.key" >/dev/null && ok "DKIM keys present" || { bad "DKIM keys missing"; fails=1; }
    (( fails == 0 )) && ok "restore test passed" || die "restore test FAILED"
    ;;

  mailbox)
    user=${1:?usage: restore.sh mailbox USER@DOMAIN [SNAPSHOT]}
    snap=${2:-latest}
    [[ $user =~ ^[^/@[:space:]]+@[^/@[:space:]]+$ ]] || die "not an address: $user"
    work=$(mktemp -d /var/tmp/swifora-mail-restore.XXXXXX)
    trap 'rm -rf "$work"' EXIT
    log "Restoring $user from snapshot $snap"
    restic restore "$snap" --target "$work" --include "$MAILU_ROOT/mail/$user"
    src="$work$MAILU_ROOT/mail/$user"
    [[ -d $src ]] || die "$user is not in snapshot $snap"
    dest="$MAILU_ROOT/mail/$user"
    install -d "$dest"
    owner=$(stat -c '%u:%g' "$MAILU_ROOT/mail" 2>/dev/null || echo 0:0)
    [[ -d $dest/cur ]] && owner=$(stat -c '%u:%g' "$dest")
    # Messages only: indexes and caches are rebuilt by Dovecot.
    rsync -a --ignore-existing --exclude 'dovecot*' --chown="$owner" "$src"/ "$dest"/
    compose exec -T imap doveadm force-resync -u "$user" '*'
    ok "$user restored (existing messages untouched)"
    ;;

  full)
    snap=latest yes=0
    for arg in "$@"; do
      case $arg in --yes) yes=1 ;; *) snap=$arg ;; esac
    done
    (( yes )) || die "this overwrites all mail data; re-run with --yes"
    log "Disaster recovery from snapshot $snap"
    if [[ -f $CONFIG_DIR/docker-compose.yml ]]; then compose down || true; fi
    restic restore "$snap" --target / \
      --include "$MAILU_ROOT" --include "$CONFIG_DIR" --include "$STAGING" --include /etc/letsencrypt \
      --include /etc/nginx/sites-available/swifora-mail.conf --include /etc/nginx/snippets/swifora-mail-proxy.conf \
      --include /etc/nginx/swifora-mail-status.htpasswd --include /etc/fail2ban/jail.d/swifora-mail.conf
    # The consistent database copies replace the raw files from the snapshot.
    for copy in "$STAGING"/sqlite/*.db; do
      [[ -e $copy ]] || continue
      name=$(basename "$copy")            # e.g. data-main.db, webmail-roundcube.db
      dir=${name%%-*}; file=${name#*-}
      target="$MAILU_ROOT/$dir/$file"
      # Keep the owner the container expects (restic restored it numerically).
      owner=$(stat -c '%u:%g' "$target" 2>/dev/null || stat -c '%u:%g' "$MAILU_ROOT/$dir")
      install -m 644 -o "${owner%:*}" -g "${owner#*:}" "$copy" "$target"
      rm -f "$target-wal" "$target-shm"
    done
    rm -rf "$STAGING"
    chmod 700 "$MAILU_ROOT"
    ln -sfn ../sites-available/swifora-mail.conf /etc/nginx/sites-enabled/swifora-mail.conf
    nginx -t && systemctl reload nginx
    compose up -d
    ok "restored; check with scripts/status.sh and scripts/smoke-test.sh"
    warn "if the server's IP changed: update PUBLIC_IP in $CONFIG_DIR/.env, the DNS A records and the PTR"
    ;;

  *)
    sed -n '2,18p' "$0"; exit 1 ;;
esac
