<#
  WHAT: Renders art/icon.svg into
        - addon/AttGlobalSummary/media/icon.tga (64x64, 32-bit with alpha): the in-game icon (AddOns list, minimap button)
        - art/curseforge-logo.png (400x400): the CurseForge project logo
  WHY:  WoW loads TGA/BLP textures (not SVG), and CurseForge wants a square PNG. One SVG stays the single source of
        truth; re-run this after editing it. Uses headless Microsoft Edge to rasterise the SVG (no extra tools needed on
        Windows) and System.Drawing to resize and write the TGA.
  Usage: powershell -ExecutionPolicy Bypass -File tools\build-art.ps1
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# WHAT: Paths relative to the repo root (this script lives in tools/).
$root = Split-Path -Parent $PSScriptRoot
$svg = Join-Path $root 'art\icon.svg'
$mediaDir = Join-Path $root 'addon\AttGlobalSummary\media'
$logoPng = Join-Path $root 'art\curseforge-logo.png'
New-Item -ItemType Directory -Force $mediaDir | Out-Null

# WHAT: Locate Edge. WHY: Installed on every Windows 10/11 machine; used only as an SVG rasteriser.
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
	Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge not found (needed to render the SVG).' }

# WHAT: Renders the SVG to a transparent PNG of the given size via a temporary HTML page.
# WHY:  --default-background-color=00000000 keeps the corners outside the rounded tile transparent.
function Export-SvgPng([int]$size, [string]$outPng) {
	$tmp = Join-Path ([IO.Path]::GetTempPath()) ("attsum-art-" + [guid]::NewGuid())
	New-Item -ItemType Directory $tmp | Out-Null
	try {
		$svgUri = ([Uri]$svg).AbsoluteUri
		$html = "<!doctype html><html><body style='margin:0;background:transparent'><img src='$svgUri' width='$size' height='$size' style='display:block'></body></html>"
		$page = Join-Path $tmp 'page.html'
		[IO.File]::WriteAllText($page, $html)
		# WHAT: Run Edge as a separate process with its log output sent to a temp file.
		# WHY:  Edge prints harmless log lines on stderr; under $ErrorActionPreference='Stop' PowerShell 5.1 turns those
		#       into a terminating error when the exe is invoked directly.
		$edgeArgs = @('--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
			'--allow-file-access-from-files', "--window-size=$size,$size", "--screenshot=`"$outPng`"", ([Uri]$page).AbsoluteUri)
		Start-Process -FilePath $edge -ArgumentList $edgeArgs -Wait -NoNewWindow `
			-RedirectStandardError (Join-Path $tmp 'edge.err') -RedirectStandardOutput (Join-Path $tmp 'edge.out')
		# WHAT: Edge returns before the file is flushed on some machines; wait briefly for it.
		for ($i = 0; $i -lt 50 -and -not (Test-Path $outPng); $i++) { Start-Sleep -Milliseconds 100 }
		if (-not (Test-Path $outPng)) { throw "Edge did not produce $outPng" }
	} finally { Remove-Item -Recurse -Force $tmp }
}

# WHAT: Writes a bitmap as an uncompressed 32-bit TGA (bottom-up rows, BGRA, 8 alpha bits).
# WHY:  The simplest TGA variant; every WoW client reads it. Power-of-two size (64) as WoW textures require.
function Save-Tga([System.Drawing.Bitmap]$bmp, [string]$path) {
	$w = $bmp.Width; $h = $bmp.Height
	$out = New-Object System.IO.MemoryStream
	$hdr = New-Object byte[] 18
	$hdr[2] = 2                                   # uncompressed true-colour
	$hdr[12] = $w -band 0xFF; $hdr[13] = $w -shr 8
	$hdr[14] = $h -band 0xFF; $hdr[15] = $h -shr 8
	$hdr[16] = 32                                 # bits per pixel
	$hdr[17] = 8                                  # 8 alpha bits, origin bottom-left
	$out.Write($hdr, 0, 18)
	for ($y = $h - 1; $y -ge 0; $y--) {
		for ($x = 0; $x -lt $w; $x++) {
			$c = $bmp.GetPixel($x, $y)
			$out.WriteByte($c.B); $out.WriteByte($c.G); $out.WriteByte($c.R); $out.WriteByte($c.A)
		}
	}
	[IO.File]::WriteAllBytes($path, $out.ToArray())
}

# WHAT: CurseForge logo straight from the SVG at 400x400.
Export-SvgPng 400 $logoPng

# WHAT: In-game icon: render large (256) then downscale with high-quality filtering to 64x64.
# WHY:  Downscaling a large render gives cleaner small edges than rasterising tiny.
$big = Join-Path ([IO.Path]::GetTempPath()) ("attsum-icon-" + [guid]::NewGuid() + '.png')
Export-SvgPng 256 $big
$src = [System.Drawing.Bitmap]::FromFile($big)
try {
	$dst = New-Object System.Drawing.Bitmap 64, 64, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
	$g = [System.Drawing.Graphics]::FromImage($dst)
	$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
	$g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
	$g.DrawImage($src, 0, 0, 64, 64)
	$g.Dispose()
	Save-Tga $dst (Join-Path $mediaDir 'icon.tga')
	$dst.Dispose()
} finally { $src.Dispose(); Remove-Item -Force $big }

# WHAT: Dashboard browser-tab icon. WHY: Browsers render SVG favicons directly; keep it identical to the source.
Copy-Item $svg (Join-Path $root 'web\icon.svg') -Force

Write-Host "Wrote $logoPng"
Write-Host "Wrote $(Join-Path $mediaDir 'icon.tga')"
