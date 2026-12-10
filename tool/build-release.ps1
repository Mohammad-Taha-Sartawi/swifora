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
# -Staging builds the test copy instead (its own name and id,
# com.swifora.app.staging): it installs next to the real app and talks to
# the staging server (deployment/staging/README.md). It uses the same
# settings file with the server address replaced, and without Firebase
# (the staging server sends no notifications). Its APK is
# build\app\outputs\flutter-apk\swifora-staging.apk.
param(
    [string]$DefinesFile = (Join-Path $PSScriptRoot '..\..\swifora-defines.json'),
    [switch]$CheckOnly,
    [switch]$Staging,
    [string]$StagingServerUrl = 'https://api.swifora.com:8443'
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
    $buildArgs = @()
    $stagingDefines = $null
    if ($Staging) {
        if (-not $StagingServerUrl.StartsWith('https://')) {
            Write-Error 'StagingServerUrl must start with https://'
        }
        # A copy of the settings for this build only, deleted after it.
        $stagingSettings = [ordered]@{}
        foreach ($property in $defines.PSObject.Properties) {
            if ($property.Name -notlike 'FIREBASE_*') { $stagingSettings[$property.Name] = $property.Value }
        }
        $stagingSettings['SWIFORA_SERVER_URL'] = $StagingServerUrl
        $stagingDefines = Join-Path ([System.IO.Path]::GetTempPath()) ("swifora-staging-defines-" + [guid]::NewGuid() + '.json')
        [System.IO.File]::WriteAllText($stagingDefines, ($stagingSettings | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))
        $definesPath = $stagingDefines
        $buildArgs = @('--android-project-arg', 'swiforaStaging=true')
    }
    # One APK for every Android phone (old and new processors). A split
    # build would number its APKs 1xxx/2xxx/3xxx by processor type; the
    # universal APK's version code is the build number itself, which is
    # why pubspec's build number starts above 3000 (1.0.3+3004): a phone
    # with an earlier split APK must see the universal one as newer.
    try {
        flutter build apk --release "--dart-define-from-file=$definesPath" @buildArgs
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        # Google Play takes only an app bundle; the staging copy is never
        # published there, so it gets the APK only.
        if (-not $Staging) {
            flutter build appbundle --release "--dart-define-from-file=$definesPath"
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
    } finally {
        if ($stagingDefines) { Remove-Item -Force -ErrorAction SilentlyContinue $stagingDefines }
    }
    if ($Staging) {
        # The build writes app-release.apk; the staging one gets its own
        # name so it is never taken for the real app.
        $outputs = Join-Path $root 'build\app\outputs\flutter-apk'
        Move-Item -Force (Join-Path $outputs 'app-release.apk') (Join-Path $outputs 'swifora-staging.apk')
        Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $outputs 'app-release.apk.sha1')
        Write-Output "Staging APK: $outputs\swifora-staging.apk"
    }
    # Put back only what the build changed (they are not part of the
    # Android build).
    $changedByBuild = @(git diff --name-only -- $platformDirs | Where-Object { $changedBefore -notcontains $_ })
    if ($changedByBuild.Count -gt 0) { git checkout -- $changedByBuild }
    if ($changedBefore.Count -gt 0) {
        Write-Output ("Left as they were (changed before the build): " + ($changedBefore -join ', '))
    }
    Write-Output "APK: $root\build\app\outputs\flutter-apk"
    if (-not $Staging) {
        Write-Output "Google Play bundle: $root\build\app\outputs\bundle\release\app-release.aab"
    }
} finally {
    Pop-Location
}
