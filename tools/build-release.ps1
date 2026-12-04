<#
  WHAT: Builds the two release downloads into dist/:
        - GlobalAltHelper-<version>.zip            the addon (upload this to CurseForge)
        - GlobalAltHelper-Dashboard-<version>.zip  the local web dashboard (GitHub release / separate download)
  WHY:  CurseForge hosts only the addon folder players drop into Interface\AddOns; the dashboard is a separate program.
        Both zips are built from an explicit ALLOW-list of files, never "everything in the folder", so private files
        (data/blizzard-api.json with the Battle.net secret, the media cache, talent plans) can't slip into a release.
        A final check opens each zip and fails the build if anything outside the allow-list got in.
  Usage: powershell -ExecutionPolicy Bypass -File tools\build-release.ps1
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$addonDir = Join-Path $root 'addon\GlobalAltHelper'
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null

# WHAT: Version comes from the TOC's "## Version:" line. WHY: One place to bump; the zip names and in-game value agree.
$tocPath = Join-Path $addonDir 'GlobalAltHelper.toc'
$verLine = Select-String -Path $tocPath -Pattern '^## Version:\s*(\S+)' | Select-Object -First 1
if (-not $verLine) { throw 'No "## Version:" line in the TOC.' }
$version = $verLine.Matches[0].Groups[1].Value

# WHAT: Writes a zip from a list of @{ Src = <disk path>; Dst = <path inside the zip> }.
# WHY:  Entry names use forward slashes (PowerShell 5.1's Compress-Archive writes backslashes, which some unzip tools
#       and the CurseForge app mishandle).
function New-Zip([string]$zipPath, $entries) {
	if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
	$zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
	try {
		foreach ($e in $entries) {
			if (-not (Test-Path $e.Src -PathType Leaf)) { throw "Missing file for release: $($e.Src)" }
			[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $e.Src, ($e.Dst -replace '\\', '/'), 'Optimal') | Out-Null
		}
	} finally { $zip.Dispose() }
}

# WHAT: Fails if a zip holds any entry not matching the allowed patterns, or any known-private file name.
# WHY:  Last line of defence against shipping the Battle.net secret or personal data.
function Assert-ZipClean([string]$zipPath, [string[]]$allowed) {
	$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
	try {
		foreach ($entry in $zip.Entries) {
			$n = $entry.FullName
			if ($n -match '(^|/)(blizzard-api|media-cache|talent-plans|craft-picks|settings)\.json$|\.tmp$|(^|/)__pycache__/|/web/icons/') {
				throw "Private file in $zipPath : $n"
			}
			if (-not ($allowed | Where-Object { $n -like $_ })) { throw "Unexpected file in $zipPath : $n" }
		}
	} finally { $zip.Dispose() }
}

# ---- Addon zip: the GlobalAltHelper folder exactly as it goes into Interface\AddOns ----
$addonFiles = @('GlobalAltHelper.toc', 'GlobalAltHelper.lua', 'Inventory.lua', 'Crafting.lua', 'Upgrades.lua', 'ItemScan.lua', 'media\icon.tga')
# WHAT: Every code file the TOC loads must be in the list above.
# WHY:  A file the TOC names but the zip lacks makes the released addon fail to load it (Crafting.lua nearly shipped
#       that way); this catches the next new file automatically.
$tocFiles = Get-Content (Join-Path $addonDir 'GlobalAltHelper.toc') | Where-Object { $_ -match '^\s*[^#\s].*\.lua\s*$' } | ForEach-Object { $_.Trim() }
foreach ($f in $tocFiles) { if ($addonFiles -notcontains $f) { throw "The TOC loads $f but build-release.ps1 doesn't pack it" } }
$addonZip = Join-Path $dist "GlobalAltHelper-$version.zip"
# WHAT: The project LICENSE goes inside the addon folder too. WHY: MIT asks for the notice to travel with every copy.
$addonEntries = @($addonFiles | ForEach-Object { @{ Src = (Join-Path $addonDir $_); Dst = "GlobalAltHelper/$_" } }) +
	@(@{ Src = (Join-Path $root 'LICENSE'); Dst = 'GlobalAltHelper/LICENSE' })
New-Zip $addonZip $addonEntries
Assert-ZipClean $addonZip @('GlobalAltHelper/GlobalAltHelper.toc', 'GlobalAltHelper/GlobalAltHelper.lua', 'GlobalAltHelper/Inventory.lua', 'GlobalAltHelper/Crafting.lua', 'GlobalAltHelper/Upgrades.lua', 'GlobalAltHelper/ItemScan.lua', 'GlobalAltHelper/media/icon.tga', 'GlobalAltHelper/LICENSE')

# ---- Dashboard zip: web/ (code, talent data), launcher, example configs, docs ----
$webDir = Join-Path $root 'web'
# WHAT: Every file under web/ except Python's bytecode cache and the local icon copies (web/icons).
# WHY:  The page loads icons from Wowhead's server; the release doesn't redistribute Blizzard's icon art.
$webFiles = Get-ChildItem $webDir -Recurse -File | Where-Object { $_.FullName -notmatch '\\__pycache__\\' -and $_.FullName -notmatch '\\web\\icons\\' } |
	ForEach-Object { $_.FullName.Substring($root.Length + 1) }
$dashFiles = @($webFiles) + @('Start Dashboard.cmd', 'README.md', 'data\blizzard-api.example.json', 'data\settings.example.json')
if (Test-Path (Join-Path $root 'LICENSE')) { $dashFiles += 'LICENSE' }
$dashZip = Join-Path $dist "GlobalAltHelper-Dashboard-$version.zip"
New-Zip $dashZip ($dashFiles | ForEach-Object { @{ Src = (Join-Path $root $_); Dst = "GlobalAltHelper-Dashboard/$_" } })
Assert-ZipClean $dashZip @('GlobalAltHelper-Dashboard/web/*', 'GlobalAltHelper-Dashboard/Start Dashboard.cmd',
	'GlobalAltHelper-Dashboard/README.md', 'GlobalAltHelper-Dashboard/LICENSE', 'GlobalAltHelper-Dashboard/data/*.example.json')

Write-Host "Version $version"
Write-Host "Addon:     $addonZip"
Write-Host "Dashboard: $dashZip"
