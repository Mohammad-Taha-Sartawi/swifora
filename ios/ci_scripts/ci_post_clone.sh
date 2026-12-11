#!/bin/sh
# Xcode Cloud runs this right after cloning. Its machines have no Flutter,
# so it installs the same Flutter we use locally and generates what Xcode
# needs before it builds: ios/Flutter/ephemeral (the plugin Swift package),
# and Generated.xcconfig with the compile-time settings. There is no
# CocoaPods: the plugins are Swift packages pinned in Package.resolved
# (Xcode Cloud does not resolve them itself). It needs the file in both
# Runner.xcworkspace and Runner.xcodeproj/project.xcworkspace, so commit
# both copies again whenever a plugin update changes them.
#
# The settings come from the workflow's environment variables (Xcode Cloud,
# Workflow > Environment). SWIFORA_SERVER_URL is required; one left unset
# leaves its feature out (no Firebase means no notifications, no
# GOOGLE_IOS_CLIENT_ID means no Google button). Sign in with Apple needs
# no setting here, only the capability on the app's identifier at Apple.
set -e

if [ -z "$SWIFORA_SERVER_URL" ]; then
    echo "error: SWIFORA_SERVER_URL is not set in the workflow environment." >&2
    exit 1
fi

git clone https://github.com/flutter/flutter.git --depth 1 -b 3.47.4 "$HOME/flutter"
export PATH="$PATH:$HOME/flutter/bin"

cd "$CI_PRIMARY_REPOSITORY_PATH"
flutter precache --ios
flutter pub get

set --
for name in SWIFORA_SERVER_URL FIREBASE_API_KEY FIREBASE_PROJECT_ID \
    FIREBASE_MESSAGING_SENDER_ID FIREBASE_STORAGE_BUCKET \
    FIREBASE_IOS_APP_ID FIREBASE_IOS_BUNDLE_ID FIREBASE_MEASUREMENT_ID \
    GOOGLE_IOS_CLIENT_ID GOOGLE_SERVER_CLIENT_ID; do
    value=$(printenv "$name" || true)
    if [ -n "$value" ]; then
        set -- "$@" "--dart-define=$name=$value"
    fi
done
flutter build ios --config-only --release --no-codesign "$@"

# Google sends the person back to the app through the reversed iOS client
# ID (com.googleusercontent.apps.N-x for N-x.apps.googleusercontent.com),
# a URL scheme in Info.plist that reads it from this file.
if [ -n "$GOOGLE_IOS_CLIENT_ID" ]; then
    reversed=$(printf '%s' "$GOOGLE_IOS_CLIENT_ID" | awk -F. '{ for (i = NF; i > 0; i--) printf "%s%s", $i, (i > 1 ? "." : "") }')
    printf 'GOOGLE_REVERSED_CLIENT_ID = %s\n' "$reversed" > ios/Flutter/GoogleSignIn.xcconfig
fi
