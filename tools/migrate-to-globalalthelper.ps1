<#
.SYNOPSIS
    One-time move from "ATT Global Summary" (AttGlobalSummary) to "Global Alt Helper" (GlobalAltHelper).

.DESCRIPTION
    WHAT: 1. Copies every saved file WTF\Account\*\SavedVariables\AttGlobalSummary.lua to GlobalAltHelper.lua (renaming
             the variable inside), for _forever_ and _retail_, in every WoW folder the dashboard knows.
          2. With -Relink (developer setup): replaces an Interface\AddOns\AttGlobalSummary junction with a
             GlobalAltHelper junction pointing at this repo's addon\GlobalAltHelper folder.
    WHY:  WoW keeps an addon's saved data in a file named after the addon. After the rename the game would start an
          empty GlobalAltHelper.lua and leave History, the item scan, crafting data etc. behind in the old file.
          The old file is kept untouched as a backup; an existing GlobalAltHelper.lua is never overwritten.
    Run it with WoW closed: the game rewrites the saved files when it exits.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File tools\migrate-to-globalalthelper.ps1 -Relink
#>
param(
    # WHAT: Also swap the AddOns junction (only for a developer junction into this repo; real folders are left alone).
    [switch]$Relink,
    # WHAT: WoW folders to use instead of the defaults. WHY: Testing on a copy, or an install the defaults miss.
    [string[]]$WowRoot
)
$ErrorActionPreference = 'Stop'

# WHAT: Same WoW folders as web\serve.py (defaults plus any listed in data\settings.json "wowRoots").
# WHY:  Players who installed WoW elsewhere are covered the same way the dashboard finds them.
$root = Split-Path -Parent $PSScriptRoot
$wowRoots = @('C:\Program Files (x86)\World of Warcraft', 'C:\Program Files\World of Warcraft')
$settings = Join-Path $root 'data\settings.json'
if (Test-Path $settings) {
    try { $extra = @((Get-Content $settings -Raw | ConvertFrom-Json).wowRoots) | Where-Object { $_ } ; $wowRoots = @($extra) + $wowRoots } catch { }
}
if ($WowRoot) { $wowRoots = $WowRoot }
$flavors = @('_forever_', '_retail_')

# WHAT: Refuse while any WoW client from these folders is running.
# WHY:  On exit the game writes its saved files and would replace the copy with an empty GlobalAltHelper.lua.
$running = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $p = $null; try { $p = $_.Path } catch { }
    $p -and ($wowRoots | Where-Object { $p.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })
}
if ($running) {
    Write-Host "World of Warcraft is running ($(@($running.Name | Sort-Object -Unique) -join ', ')). Close it completely, then run this again." -ForegroundColor Yellow
    exit 1
}

# ---- 1. Saved data ----
$copied = 0; $skipped = 0
foreach ($wow in $wowRoots) {
    foreach ($fl in $flavors) {
        $accounts = Join-Path $wow "$fl\WTF\Account"
        if (-not (Test-Path $accounts)) { continue }
        $n = 0
        foreach ($sv in Get-ChildItem $accounts -Directory | ForEach-Object { Join-Path $_.FullName 'SavedVariables' }) {
            $n++
            $old = Join-Path $sv 'AttGlobalSummary.lua'
            $new = Join-Path $sv 'GlobalAltHelper.lua'
            if (-not (Test-Path $old)) { continue }
            # WHAT: Accounts are numbered in the output, not named. WHY: Account folder names are private.
            if (Test-Path $new) { Write-Host "$fl account $n`: GlobalAltHelper.lua already exists, left as is."; $skipped++; continue }
            # WHAT: Rename the top-level variable (the line "AttGlobalSummary = {"); the rest of the file is unchanged.
            $text = [IO.File]::ReadAllText($old)
            $renamed = [regex]::Replace($text, '(?m)^AttGlobalSummary\s*=', 'GlobalAltHelper =', 1)
            if ($renamed -eq $text) { Write-Host "$fl account $n`: no AttGlobalSummary data inside, skipped." -ForegroundColor Yellow; $skipped++; continue }
            # WHAT: Written without a byte-order mark, like the game's own files.
            [IO.File]::WriteAllText($new, $renamed, (New-Object System.Text.UTF8Encoding($false)))
            Write-Host ("$fl account $n`: copied ({0:N0} KB); the old file stays as a backup." -f ((Get-Item $new).Length / 1KB)) -ForegroundColor Green
            $copied++
        }
    }
}
Write-Host "Saved data: $copied copied, $skipped skipped."

# ---- 2. AddOns junctions (developer setup) ----
if ($Relink) {
    $target = Join-Path $root 'addon\GlobalAltHelper'
    foreach ($wow in $wowRoots) {
        foreach ($fl in $flavors) {
            $addons = Join-Path $wow "$fl\Interface\AddOns"
            if (-not (Test-Path $addons)) { continue }
            $oldLink = Join-Path $addons 'AttGlobalSummary'
            $newLink = Join-Path $addons 'GlobalAltHelper'
            if (Test-Path $oldLink) {
                $item = Get-Item $oldLink -Force
                if ($item.LinkType -eq 'Junction' -or $item.LinkType -eq 'SymbolicLink') {
                    # WHAT: Remove only the link itself (rmdir on a junction never touches what it points at).
                    cmd /c rmdir "$oldLink" | Out-Null
                    Write-Host "$fl`: removed the old AttGlobalSummary link."
                } else {
                    Write-Host "$fl`: AddOns\AttGlobalSummary is a real folder (not a link); left alone. Delete it yourself once GlobalAltHelper works." -ForegroundColor Yellow
                }
            }
            # WHAT: A GlobalAltHelper link aimed somewhere else (e.g. the repo folder was renamed since) is re-aimed.
            # WHY:  Running this again after moving/renaming the project folder repairs the links in one step.
            if (Test-Path $newLink) {
                $cur = Get-Item $newLink -Force
                if (($cur.LinkType -eq 'Junction' -or $cur.LinkType -eq 'SymbolicLink') -and (@($cur.Target)[0] -ne $target)) {
                    cmd /c rmdir "$newLink" | Out-Null
                    Write-Host "$fl`: GlobalAltHelper link pointed elsewhere; re-linking."
                }
            }
            if (-not (Test-Path $newLink)) {
                New-Item -ItemType Junction -Path $newLink -Target $target | Out-Null
                Write-Host "$fl`: linked AddOns\GlobalAltHelper to this repo." -ForegroundColor Green
            }
        }
    }
}
