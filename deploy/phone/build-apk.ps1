<#
.SYNOPSIS
  Builds the signed Android APK of the Gemini APK Builder phone app on Windows.

.DESCRIPTION
  Needs Node.js 22+, a Java 17 JDK, and the Android SDK (ANDROID_HOME). React
  Native's Windows build fails when the project path contains spaces, so the
  project is copied to -BuildDir (no spaces) first.

  The release key lives in %USERPROFILE%\.gemini-apk-builder-signing and is
  created on the first run. Back that folder up: every future version of the app
  must be signed with the same key, or Android refuses to install the update.

    powershell -ExecutionPolicy Bypass -File .\deploy\phone\build-apk.ps1

  -ServerDomain gemini.yourdomain.com is optional: it pre-fills that server address
  in the app. Without it, people type their own server address on the Connect screen.
#>
[CmdletBinding()]
param(
  [string]$ServerDomain = "",
  [string]$BuildDir = "C:\gab-phone-build",
  [string]$Output = ""
)
$ErrorActionPreference = "Stop"

function Invoke-Native([scriptblock]$Block) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { & $Block } finally { $ErrorActionPreference = $previous }
}
function Invoke-Checked([string]$FilePath, [string[]]$Arguments, [string]$What) {
  Invoke-Native { & $FilePath @Arguments }
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

if ($BuildDir -match '\s') { throw "BuildDir must not contain spaces." }
$Source = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
if (-not $Output) { $Output = Join-Path $Source "generated-artifacts\gemini-apk-builder.apk" }

# Signing key (created once, reused for every later build).
$KeyDir = Join-Path $env:USERPROFILE ".gemini-apk-builder-signing"
$Store = Join-Path $KeyDir "release.jks"
$PropsFile = Join-Path $KeyDir "signing.properties"
if (-not (Test-Path $Store)) {
  New-Item -ItemType Directory -Force -Path $KeyDir | Out-Null
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $password = [Convert]::ToBase64String($bytes).Replace('+', 'A').Replace('/', 'B').TrimEnd('=')
  Invoke-Checked "keytool" @("-genkeypair", "-storetype", "PKCS12", "-keystore", $Store, "-alias", "apkbuilder",
    "-keyalg", "RSA", "-keysize", "4096", "-validity", "10000", "-storepass", $password, "-keypass", $password,
    "-dname", "CN=Gemini APK Builder") "Creating the signing key"
  [System.IO.File]::WriteAllText($PropsFile, "storeFile=$($Store.Replace('\', '/'))`nstorePassword=$password`nkeyAlias=apkbuilder`nkeyPassword=$password`n")
  Write-Host "Created a new signing key in $KeyDir. Back up this folder."
}
$props = @{}
Get-Content $PropsFile | ForEach-Object { if ($_ -match '^([^=]+)=(.*)$') { $props[$Matches[1]] = $Matches[2] } }

Write-Host "==> Copying the project to $BuildDir"
Invoke-Native { & robocopy $Source $BuildDir /MIR /XD node_modules .git generated-artifacts dist android .expo .local .cache /XF "*.tsbuildinfo" /NFL /NDL /NJH /NJS /NP | Out-Null }
if ($LASTEXITCODE -ge 8) { throw "Copying failed (robocopy exit code $LASTEXITCODE)." }

Push-Location $BuildDir
try {
  $env:CI = "true"
  $env:EXPO_NO_TELEMETRY = "1"
  # The ninja bundled with the Android SDK's CMake cannot read Windows paths longer than
  # 260 characters and then rebuilds forever ("build.ninja still dirty after 100 tries").
  # React Native libraries build their C++ code inside node_modules, so this build copy
  # keeps pnpm's package store in a short folder with short names (a pnpm feature meant
  # for long Windows paths).
  $VirtualStore = "$($BuildDir.Substring(0, 2))\gab-vs"
  Add-Content -Path (Join-Path $BuildDir "pnpm-workspace.yaml") -Value "`nvirtualStoreDir: $($VirtualStore.Replace('\', '/'))`nvirtualStoreDirMaxLength: 30"
  $oldGradle = Join-Path $BuildDir "artifacts\gemini-apk-builder\android\gradlew.bat"
  if (Test-Path $oldGradle) { Invoke-Native { & $oldGradle --stop | Out-Null } }
  Write-Host "==> Removing the previous node_modules"
  $folders = @((Join-Path $BuildDir "node_modules"), $VirtualStore) +
    @(Get-ChildItem -Path (Join-Path $BuildDir "artifacts"), (Join-Path $BuildDir "lib"), $BuildDir -Directory |
      ForEach-Object { Join-Path $_.FullName "node_modules" })
  foreach ($folder in $folders | Select-Object -Unique) {
    # rmdir removes pnpm's junctions without following them into their targets.
    if (Test-Path $folder) { Invoke-Native { & cmd.exe /d /c rmdir /s /q "$folder" } }
    if (Test-Path $folder) { throw "Could not delete $folder. Close programs using it (for example Android Studio) and try again." }
  }
  Write-Host "==> Installing app dependencies"
  Invoke-Checked "corepack" @("pnpm", "install", "--frozen-lockfile", "--filter", "@workspace/gemini-apk-builder...") "Dependency install"

  $appDir = Join-Path $BuildDir "artifacts\gemini-apk-builder"
  Set-Location $appDir
  Write-Host "==> Generating the native Android project"
  Invoke-Checked "corepack" @("pnpm", "exec", "expo", "prebuild", "--platform", "android", "--clean", "--no-install") "Expo prebuild"

  Write-Host "==> Building the release APK (10-20 minutes the first time)"
  $env:EXPO_PUBLIC_DOMAIN = $ServerDomain
  $env:NODE_ENV = "production"
  $env:ORG_GRADLE_PROJECT_apkBuilderStoreFile = $props.storeFile
  $env:ORG_GRADLE_PROJECT_apkBuilderStorePassword = $props.storePassword
  $env:ORG_GRADLE_PROJECT_apkBuilderKeyAlias = $props.keyAlias
  $env:ORG_GRADLE_PROJECT_apkBuilderKeyPassword = $props.keyPassword
  Set-Location (Join-Path $appDir "android")
  Invoke-Checked ".\gradlew.bat" @("assembleRelease", "-PreactNativeArchitectures=arm64-v8a,armeabi-v7a", "--console=plain") "Gradle build"

  New-Item -ItemType Directory -Force -Path (Split-Path $Output) | Out-Null
  Copy-Item (Join-Path $appDir "android\app\build\outputs\apk\release\app-release.apk") $Output -Force
  Write-Host ""
  Write-Host "APK ready: $Output" -ForegroundColor Green
} finally {
  Pop-Location
}
