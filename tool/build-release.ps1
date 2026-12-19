# Builds the release with the compile-time settings (server URL,
# Firebase for notifications, Google sign-in): the APK, to install on a
# phone directly, and the app bundle (AAB) that Google Play takes. Without them Flutter still
# builds, but the app silently has no Google button and no notifications,
# so this script refuses to build when a setting is missing.
#
# The settings file is kept outside the repository, by default next to the
# project folder: ..\swifora-defines.json (see README, "بناء نسخة الإصدار").
#
#   powershell -ExecutionPolicy Bypass -File tool\build-release.ps1
#   powershell -ExecutionPolicy Bypass -File tool\build-release.ps1 -CheckOnly
#
# There is one copy of the app, for the live server (the staging copy was
# removed on 2026-12-15).
param(
    [string]$DefinesFile = (Join-Path $PSScriptRoot '..\..\swifora-defines.json'),
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$required = @(
    'SWIFORA_SERVER_URL',
    'FIREBASE_API_KEY',
    'FIREBASE_PROJECT_ID',
    'FIREBASE_MESSAGING_SENDER_ID',
    'FIREBASE_STORAGE_BUCKET',
    'FIREBASE_ANDROID_APP_ID',
    'GOOGLE_SERVER_CLIENT_ID'
)

if (-not (Test-Path $DefinesFile)) {
    Write-Error "Settings file not found: $DefinesFile"
}
$defines = Get-Content -Raw -Encoding UTF8 $DefinesFile | ConvertFrom-Json
$missing = @($required | Where-Object {
    -not $defines.$_ -or -not ([string]$defines.$_).Trim()
})
if ($missing.Count -gt 0) {
    Write-Error ("Missing in ${DefinesFile}: " + ($missing -join ', '))
}
if (-not ([string]$defines.SWIFORA_SERVER_URL).StartsWith('https://')) {
    Write-Error 'SWIFORA_SERVER_URL must start with https://'
}
Write-Output "Settings complete: $DefinesFile"
if ($CheckOnly) { exit 0 }

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
Push-Location $root
try {
    # flutter regenerates the desktop plugin files during the build. Those
    # already changed before it are yours: they are left as they are.
    $platformDirs = @('linux/flutter', 'macos/Flutter', 'windows/flutter')
    $changedBefore = @(git diff --name-only -- $platformDirs)
    $definesPath = (Resolve-Path $DefinesFile).Path
    # One APK for every Android phone (old and new processors). A split
    # build would number its APKs 1xxx/2xxx/3xxx by processor type; the
    # universal APK's version code is the build number itself, which is
    # why pubspec's build number starts above 3000 (1.0.3+3004): a phone
    # with an earlier split APK must see the universal one as newer.
    # Obfuscated (2026-12-18 audit): names in the code are scrambled; the
    # map to read crash reports back is kept in build/debug-info (not in the
    # app, not in git).
    $obfuscate = @('--obfuscate', '--split-debug-info=build/debug-info')
    flutter build apk --release "--dart-define-from-file=$definesPath" @obfuscate
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # Google Play takes only an app bundle.
    flutter build appbundle --release "--dart-define-from-file=$definesPath" @obfuscate
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # Put back only what the build changed (they are not part of the
    # Android build).
    $changedByBuild = @(git diff --name-only -- $platformDirs | Where-Object { $changedBefore -notcontains $_ })
    if ($changedByBuild.Count -gt 0) { git checkout -- $changedByBuild }
    if ($changedBefore.Count -gt 0) {
        Write-Output ("Left as they were (changed before the build): " + ($changedBefore -join ', '))
    }
    Write-Output "APK: $root\build\app\outputs\flutter-apk\app-release.apk"
    Write-Output "Google Play bundle: $root\build\app\outputs\bundle\release\app-release.aab"
} finally {
    Pop-Location
}
