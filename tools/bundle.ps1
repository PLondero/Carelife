param([string]$Root, [string]$Out)
# Empacota o CareLife em um único HTML: CSS embutido, módulos ES convertidos em um
# registro simples (__def/__req) e ícones como data URI.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false

function Resolve-Mod([string]$from, [string]$spec) {
  $parts = [System.Collections.Generic.List[string]]::new()
  $dir = $from.Split('/'); for ($i = 0; $i -lt $dir.Length - 1; $i++) { $parts.Add($dir[$i]) }
  foreach ($seg in $spec.Split('/')) {
    if ($seg -eq '.') { continue }
    elseif ($seg -eq '..') { $parts.RemoveAt($parts.Count - 1) }
    else { $parts.Add($seg) }
  }
  return ($parts -join '/')
}

$mods = Get-ChildItem (Join-Path $Root 'js') -Recurse -Filter *.js | Where-Object { $_.Name -ne 'adapter-local.js' }
$sb = New-Object System.Text.StringBuilder
foreach ($f in $mods) {
  $rel = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
  $src = [IO.File]::ReadAllText($f.FullName, $utf8)
  $script:names = @()
  $cur = $rel
  $src = [regex]::Replace($src, "(?m)^import\s*\{([^}]*)\}\s*from\s*'([^']+)';", { param($m) "const {$($m.Groups[1].Value -replace '\s+as\s+', ': ')} = __req('$(Resolve-Mod $cur $m.Groups[2].Value)');" })
  $src = [regex]::Replace($src, "(?m)^import\s*'([^']+)';", { param($m) "__req('$(Resolve-Mod $cur $m.Groups[1].Value)');" })
  $src = [regex]::Replace($src, "(?m)^export\s+(async\s+function|function|const|let|class)\s+(\w+)", { param($m) $script:names += $m.Groups[2].Value; "$($m.Groups[1].Value) $($m.Groups[2].Value)" })
  if ($src -match "(?m)^\s*(import|export)\s") { throw "Sintaxe de módulo não convertida em $rel" }
  $src = $src.Replace('</script', '<\/script')
  $exp = ($script:names | ForEach-Object { $_ }) -join ', '
  [void]$sb.AppendLine("__def('$rel', function (__req, exports) {")
  [void]$sb.AppendLine($src)
  [void]$sb.AppendLine("Object.assign(exports, { $exp });")
  [void]$sb.AppendLine("});")
}

$loader = @"
'use strict';
const __mods = {}, __cache = {};
function __def(p, f) { __mods[p] = f; }
function __req(p) { if (__cache[p]) return __cache[p]; if (!__mods[p]) throw new Error('Módulo ausente: ' + p); const e = (__cache[p] = {}); __mods[p](__req, e); return e; }
"@

$html = [IO.File]::ReadAllText((Join-Path $Root 'index.html'), $utf8)
$css = [IO.File]::ReadAllText((Join-Path $Root 'css\app.css'), $utf8)
$svg = [IO.File]::ReadAllText((Join-Path $Root 'icons\icon.svg'), $utf8).Trim()
$svgUri = 'data:image/svg+xml;base64,' + [Convert]::ToBase64String($utf8.GetBytes($svg))
$apple = 'data:image/png;base64,' + [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $Root 'icons\apple-touch-icon.png')))

$html = $html.Replace('<link rel="stylesheet" href="css/app.css">', "<style>`n$css</style>")
$html = $html.Replace('<link rel="manifest" href="manifest.webmanifest">', '')
$html = $html.Replace('href="icons/icon.svg"', "href=""$svgUri""")
$html = $html.Replace('href="icons/apple-touch-icon.png"', "href=""$apple""")
$bundle = "<script>`n(function () {`n$loader`n$($sb.ToString())`n__req('js/app.js');`n})();`n</script>"
$html = $html.Replace('<script type="module" src="js/app.js"></script>', $bundle)
if ($html -match 'src="js/') { throw 'script externo restante' }
[IO.File]::WriteAllText($Out, $html, $utf8)
"OK $((Get-Item $Out).Length) bytes, $($mods.Count) módulos"
