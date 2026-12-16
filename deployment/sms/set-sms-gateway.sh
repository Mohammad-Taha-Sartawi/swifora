#!/usr/bin/env bash
# Links the owner's Android phone (SMS Gateway for Android, Cloud server
# mode) to the server, for the SMS sent when the team accepts or refuses a
# driver's or a store's sign-up (swifora_backend/src/services/signupSms.js).
#
#   sudo bash set-sms-gateway.sh        ask for the phone's details, keep them
#   sudo bash set-sms-gateway.sh off    remove them (the SMS stop)
#
# The values are typed here, hidden where secret, and written only to the
# server's environment file; nothing is printed. A copy of the file is kept
# beside it first. The service is restarted to read them.
# The switch itself stays in the dashboard: الإعدادات ← «رسائل SMS عند القبول أو الرفض».
set -euo pipefail
umask 077

ENV_FILE=${ENV_FILE:-/etc/stars-delivery/stars-delivery.env}
SERVICE=${SERVICE:-stars-delivery}

[ "$(id -u)" -eq 0 ] || { echo "شغّله كـ root (sudo)." >&2; exit 1; }
[ -f "$ENV_FILE" ] || { echo "ملف الإعدادات غير موجود: $ENV_FILE" >&2; exit 1; }

backup="$ENV_FILE.bak-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p "$ENV_FILE" "$backup"

strip_old() {
  local tmp
  tmp=$(mktemp)
  grep -vE '^(SMS_GATEWAY_USER|SMS_GATEWAY_PASSWORD|SMS_GATEWAY_PASSPHRASE|SMS_GATEWAY_URL)=' "$ENV_FILE" > "$tmp" || true
  # Keep the file's owner and mode.
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

if [ "${1:-}" = "off" ]; then
  strip_old
  systemctl restart "$SERVICE"
  echo "تم حذف بيانات الجوال وإعادة تشغيل الخدمة. نسخة الملف القديمة: $backup"
  exit 0
fi

echo "من تطبيق SMS Gateway على الجوال: Settings ← Cloud server (أو شاشة Home)."
read -r -p "Username: " sms_user
read -r -s -p "Password (مخفية): " sms_pass; echo
read -r -s -p "Passphrase للتشفير (اختيارية، Enter للتخطي): " sms_phrase; echo

[ -n "$sms_user" ] && [ -n "$sms_pass" ] || { echo "الاسم وكلمة المرور مطلوبين؛ ما تغيّر شي." >&2; rm -f "$backup"; exit 1; }
case "$sms_user$sms_pass$sms_phrase" in
  *$'\n'*|*'"'*) echo "القيم فيها رموز غير مقبولة؛ ما تغيّر شي." >&2; rm -f "$backup"; exit 1 ;;
esac

strip_old
{
  printf 'SMS_GATEWAY_USER=%s\n' "$sms_user"
  printf 'SMS_GATEWAY_PASSWORD=%s\n' "$sms_pass"
  if [ -n "$sms_phrase" ]; then printf 'SMS_GATEWAY_PASSPHRASE=%s\n' "$sms_phrase"; fi
} >> "$ENV_FILE"
unset sms_user sms_pass sms_phrase

systemctl restart "$SERVICE"
sleep 3
if systemctl is-active --quiet "$SERVICE"; then
  echo "تم. الخدمة شغّالة. ادخل لوحة التحكم ← الإعدادات ← «رسائل SMS عند القبول أو الرفض»، جرّب رسالة تجربة ثم شغّل الزر."
else
  echo "الخدمة ما اشتغلت! رجّع النسخة: cp -p '$backup' '$ENV_FILE' && systemctl restart $SERVICE" >&2
  exit 1
fi
