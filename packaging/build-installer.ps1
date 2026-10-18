# Builds the installed (offline) MedFlow for Windows.
#
#   powershell -ExecutionPolicy Bypass -File packaging\build-installer.ps1            # MSI if WiX is installed, else app folder
#   powershell -ExecutionPolicy Bypass -File packaging\build-installer.ps1 -Type app-image
#
# Output in dist\:  MedFlow-<version>.msi  (installer)  or  dist\MedFlow\MedFlow.exe  (portable folder)
# The installer contains the client build only: no vendor console, no demo users, no signing key.
param(
    [ValidateSet('auto', 'msi', 'app-image')] [string] $Type = 'auto',
    [string] $Version = '1.0.0',
    [string] $Jdk = 'C:\Program Files\Java\jdk-26.0.2.1'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$env:JAVA_HOME = $Jdk

function Step($m) { Write-Host "`n== $m" -ForegroundColor Cyan }

$hasWix = [bool](Get-Command wix.exe -ErrorAction SilentlyContinue) -or [bool](Get-Command candle.exe -ErrorAction SilentlyContinue)
if ($Type -eq 'auto') { $Type = $(if ($hasWix) { 'msi' } else { 'app-image' }) }
if ($Type -eq 'msi' -and -not $hasWix) { throw 'Building an MSI needs the WiX Toolset (see packaging\README.md).' }

Step 'Client web app (frontend\dist-client)'
Push-Location (Join-Path $root 'frontend')
npm run build:client
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
Pop-Location

Step 'Client server (backend\target-client\medflow-client.jar)'
Push-Location (Join-Path $root 'backend')
& (Join-Path $root '.tools\apache-maven-3.9.9\bin\mvn.cmd') -q -Pclient -DskipTests clean package
if ($LASTEXITCODE -ne 0) { throw 'Backend build failed' }
Pop-Location

$jar = Join-Path $root 'backend\target-client\medflow-client.jar'
$entries = & "$Jdk\bin\jar.exe" tf $jar
if ($entries -match 'com/medflow/vendor/') { throw 'Vendor classes found in the client jar - refusing to package' }
if ($entries -match 'license-private') { throw 'A private key file is in the client jar - refusing to package' }

Step "Package ($Type)"
$inDir = Join-Path $dist 'input'
Remove-Item -Recurse -Force $inDir -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $inDir | Out-Null
Copy-Item $jar $inDir
if ($Type -eq 'app-image') { Remove-Item -Recurse -Force (Join-Path $dist 'MedFlow') -ErrorAction SilentlyContinue }

$jp = @(
    '--type', $Type,
    '--name', 'MedFlow',
    '--app-version', $Version,
    '--vendor', 'Liabletechs',
    '--description', 'MedFlow hospital management (offline edition)',
    '--copyright', "(c) $(Get-Date -Format yyyy) Liabletechs",
    '--icon', (Join-Path $PSScriptRoot 'medflow.ico'),
    '--input', $inDir,
    '--main-jar', 'medflow-client.jar',
    '--dest', $dist,
    '--java-options', '-Dmedflow.desktop=true',
    '--java-options', '-Dspring.profiles.active=client',
    '--java-options', '-Dmedflow.data-dir=C:/ProgramData/MedFlow/data',
    '--java-options', '-Xmx1g',
    '--jlink-options', '--strip-debug --no-header-files --no-man-pages'
)
if ($Type -eq 'msi') {
    $jp += @(
        '--win-upgrade-uuid', 'a657eb4d-4363-4024-9334-467fb792e7eb',  # never change: lets new versions upgrade old ones
        '--win-menu', '--win-menu-group', 'MedFlow',
        '--win-shortcut', '--win-shortcut-prompt',
        '--win-dir-chooser',
        '--license-file', (Join-Path $PSScriptRoot 'EULA.txt')
    )
}
& "$Jdk\bin\jpackage.exe" @jp
if ($LASTEXITCODE -ne 0) { throw 'jpackage failed' }
Remove-Item -Recurse -Force $inDir

Step 'Done'
Get-ChildItem $dist | Format-Table Name, Length, LastWriteTime
