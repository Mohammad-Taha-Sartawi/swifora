#!/usr/bin/env bash
# Shared helpers for the Swifora mail scripts. Sourced, not executed.

# Installed location of the stack (compose file, .env, mailu.env, scripts).
CONFIG_DIR="${SWIFORA_MAIL_DIR:-/opt/swifora-mail}"
ETC_DIR=/etc/swifora-mail

if [[ -t 1 ]]; then
  C_RED=$'\e[31m'; C_GRN=$'\e[32m'; C_YLW=$'\e[33m'; C_BLD=$'\e[1m'; C_OFF=$'\e[0m'
else
  C_RED=''; C_GRN=''; C_YLW=''; C_BLD=''; C_OFF=''
fi

log()  { printf '%s==>%s %s\n' "$C_BLD" "$C_OFF" "$*"; }
ok()   { printf '  %s[ok]%s   %s\n' "$C_GRN" "$C_OFF" "$*"; }
warn() { printf '  %s[warn]%s %s\n' "$C_YLW" "$C_OFF" "$*" >&2; }
bad()  { printf '  %s[fail]%s %s\n' "$C_RED" "$C_OFF" "$*" >&2; }
die()  { printf '%serror:%s %s\n' "$C_RED" "$C_OFF" "$*" >&2; exit 1; }

require_root() {
  [[ $EUID -eq 0 ]] || die "run as root (sudo $0 $*)"
}

have() { command -v "$1" >/dev/null 2>&1; }

# Value of KEY in an env-style file (no shell evaluation of the file).
env_get() {
  local key=$1 file=$2
  [[ -f $file ]] || return 0
  sed -n "s/^${key}=//p" "$file" | tail -n1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Load the settings the scripts need from .env (installed copy first, then
# the repository's example as a fallback for read-only commands).
load_settings() {
  local envfile="$CONFIG_DIR/.env"
  [[ -f $envfile ]] || envfile="$(dirname "${BASH_SOURCE[0]}")/../.env.example"
  PUBLIC_IP=$(env_get PUBLIC_IP "$envfile")
  MAILU_ROOT=$(env_get MAILU_ROOT "$envfile"); MAILU_ROOT=${MAILU_ROOT:-/mailu}
  HTTP_BIND=$(env_get HTTP_BIND "$envfile"); HTTP_BIND=${HTTP_BIND:-127.0.0.1:8080}
  MAIL_DOMAIN=$(env_get MAIL_DOMAIN "$envfile"); MAIL_DOMAIN=${MAIL_DOMAIN:-swifora.com}
  MAIL_HOSTNAME=$(env_get MAIL_HOSTNAME "$envfile"); MAIL_HOSTNAME=${MAIL_HOSTNAME:-mail.$MAIL_DOMAIN}
  WEBMAIL_HOSTNAME=$(env_get WEBMAIL_HOSTNAME "$envfile"); WEBMAIL_HOSTNAME=${WEBMAIL_HOSTNAME:-webmail.$MAIL_DOMAIN}
  ADMIN_HOSTNAME=$(env_get ADMIN_HOSTNAME "$envfile"); ADMIN_HOSTNAME=${ADMIN_HOSTNAME:-admin.$MAIL_DOMAIN}
  AUTOCONFIG_HOSTNAME=$(env_get AUTOCONFIG_HOSTNAME "$envfile"); AUTOCONFIG_HOSTNAME=${AUTOCONFIG_HOSTNAME:-autoconfig.$MAIL_DOMAIN}
  AUTODISCOVER_HOSTNAME=$(env_get AUTODISCOVER_HOSTNAME "$envfile"); AUTODISCOVER_HOSTNAME=${AUTODISCOVER_HOSTNAME:-autodiscover.$MAIL_DOMAIN}
  CERT_NAME=$(env_get CERT_NAME "$envfile"); CERT_NAME=${CERT_NAME:-$MAIL_HOSTNAME}
  ADMIN_LOCALPART=$(env_get ADMIN_LOCALPART "$envfile"); ADMIN_LOCALPART=${ADMIN_LOCALPART:-admin}
  DKIM_SELECTOR=$(env_get DKIM_SELECTOR "$CONFIG_DIR/mailu.env"); DKIM_SELECTOR=${DKIM_SELECTOR:-dkim}
  WEB_HOSTNAMES=("$MAIL_HOSTNAME" "$WEBMAIL_HOSTNAME" "$ADMIN_HOSTNAME" "$AUTOCONFIG_HOSTNAME" "$AUTODISCOVER_HOSTNAME")
  DKIM_KEY="$MAILU_ROOT/dkim/$MAIL_DOMAIN.$DKIM_SELECTOR.key"
}

compose() {
  docker compose --project-directory "$CONFIG_DIR" -f "$CONFIG_DIR/docker-compose.yml" "$@"
}

# First A record of a name, through a public resolver (what the world sees).
resolve_a() {
  dig +short A "$1" @1.1.1.1 2>/dev/null | grep -E '^[0-9.]+$' | head -n1
}

# Public key of the DKIM private key, as the base64 value for the TXT record.
dkim_public_b64() {
  openssl rsa -in "$1" -pubout -outform DER 2>/dev/null | base64 -w0
}

random_secret() {
  # URL/shell-safe, 24 characters by default.
  openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "${1:-24}"
}
