[CmdletBinding()]
param(
  [string]$RootDir = '',
  [string]$OutFile = '',
  [switch]$Plain,
  [switch]$UseEsbuild,
  [switch]$Stats,
  [switch]$Verify
)

if ([string]::IsNullOrEmpty($RootDir)) { $RootDir = $PSScriptRoot }
if ([string]::IsNullOrEmpty($OutFile)) { $OutFile = Join-Path $RootDir 'dist\MMFFormat-portable.html' }

$ErrorActionPreference = 'Stop'

Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Text.RegularExpressions;

public static class MmfMinifier
{
    private static bool IsWordChar(char c)
    {
        return (c >= 'a' && c <= 'z') ||
               (c >= 'A' && c <= 'Z') ||
               (c >= '0' && c <= '9') ||
               c == '_' || c == '$';
    }

    private static bool IsMathFuncAt(string css, int i, out int nameLen)
    {
        nameLen = 0;
        if (i > 0 && IsWordChar(css[i - 1])) return false;
        string[] funcs = new string[] { "clamp(", "calc(", "min(", "max(" };
        for (int f = 0; f < funcs.Length; f++)
        {
            string fn = funcs[f];
            if (i + fn.Length <= css.Length && string.Compare(css, i, fn, 0, fn.Length, StringComparison.OrdinalIgnoreCase) == 0)
            {
                nameLen = fn.Length;
                return true;
            }
        }
        return false;
    }

    private static string MaskMathFunctions(string css, List<string> masked)
    {
        var sb = new StringBuilder(css.Length);
        int i = 0;
        int n = css.Length;
        while (i < n)
        {
            char c = css[i];
            if (c == '\'' || c == '"')
            {
                char quote = c;
                sb.Append(c);
                i++;
                while (i < n)
                {
                    char sc = css[i];
                    sb.Append(sc);
                    i++;
                    if (sc == '\\' && i < n)
                    {
                        sb.Append(css[i]);
                        i++;
                        continue;
                    }
                    if (sc == quote) break;
                }
                continue;
            }
            if (c == '/' && i + 1 < n && css[i + 1] == '*')
            {
                sb.Append("/*");
                i += 2;
                while (i + 1 < n && !(css[i] == '*' && css[i + 1] == '/'))
                {
                    sb.Append(css[i]);
                    i++;
                }
                if (i + 1 < n)
                {
                    sb.Append("*/");
                    i += 2;
                }
                else
                {
                    while (i < n) { sb.Append(css[i]); i++; }
                }
                continue;
            }
            int fnLen;
            if (IsMathFuncAt(css, i, out fnLen))
            {
                int start = i;
                int depth = 1;
                i += fnLen;
                while (i < n && depth > 0)
                {
                    char mc = css[i];
                    if (mc == '\'' || mc == '"')
                    {
                        char mq = mc;
                        i++;
                        while (i < n)
                        {
                            char msc = css[i];
                            i++;
                            if (msc == '\\' && i < n) { i++; continue; }
                            if (msc == mq) break;
                        }
                        continue;
                    }
                    if (mc == '(') depth++;
                    else if (mc == ')') depth--;
                    i++;
                }
                int idx = masked.Count;
                masked.Add(css.Substring(start, i - start));
                sb.Append("___MMF_CALC_" + idx + "___");
                continue;
            }
            sb.Append(c);
            i++;
        }
        return sb.ToString();
    }

    public static string MinifyCss(string css)
    {
        var maskedCalcs = new List<string>();
        css = MaskMathFunctions(css, maskedCalcs);

        var sb = new StringBuilder(css.Length);
        int i = 0;
        int n = css.Length;
        char lastEmitted = '\0';
        bool pendingSpace = false;

        while (i < n)
        {
            char c = css[i];

            // String literals
            if (c == '\'' || c == '"')
            {
                if (pendingSpace && lastEmitted != '\0' && lastEmitted != '{' && lastEmitted != '}' &&
                    lastEmitted != ';' && lastEmitted != ':' && lastEmitted != ',' && lastEmitted != '>' &&
                    lastEmitted != '(' && lastEmitted != '~' && lastEmitted != '+')
                {
                    sb.Append(' ');
                }
                pendingSpace = false;
                char quote = c;
                sb.Append(c);
                i++;
                while (i < n)
                {
                    char sc = css[i];
                    sb.Append(sc);
                    i++;
                    if (sc == '\\' && i < n)
                    {
                        sb.Append(css[i]);
                        i++;
                        continue;
                    }
                    if (sc == quote) break;
                }
                lastEmitted = quote;
                continue;
            }

            // Comments /* ... */
            if (c == '/' && i + 1 < n && css[i + 1] == '*')
            {
                i += 2;
                while (i + 1 < n && !(css[i] == '*' && css[i + 1] == '/')) i++;
                i = Math.Min(n, i + 2);
                pendingSpace = true;
                continue;
            }

            // Whitespace
            if (char.IsWhiteSpace(c))
            {
                pendingSpace = true;
                i++;
                continue;
            }

            bool stripSpaceBefore = (c == '{' || c == '}' || c == ';' || c == ',' || c == '>' || c == ')' || c == '~' || c == '+');
            bool stripSpaceAfterPrev = (lastEmitted == '\0' || lastEmitted == '{' || lastEmitted == '}' ||
                                        lastEmitted == ';' || lastEmitted == ':' || lastEmitted == ',' ||
                                        lastEmitted == '>' || lastEmitted == '(' || lastEmitted == '~' || lastEmitted == '+');

            if (c == '}' && sb.Length > 0 && sb[sb.Length - 1] == ';')
            {
                sb.Length -= 1;
            }

            if (pendingSpace && !stripSpaceBefore && !stripSpaceAfterPrev)
            {
                sb.Append(' ');
            }
            pendingSpace = false;

            sb.Append(c);
            lastEmitted = c;
            i++;
        }

        string result = Regex.Replace(sb.ToString().Trim(), @"([:\s,])0(?:px|em|rem|vh|vw|pt)\b", "${1}0");
        result = Regex.Replace(result, @"([:\s,(])0(\.\d+)", "${1}${2}");
        result = Regex.Replace(result, @"#([0-9a-fA-F])\1([0-9a-fA-F])\2([0-9a-fA-F])\3\b", "#$1$2$3");

        for (int idx = 0; idx < maskedCalcs.Count; idx++)
        {
            result = result.Replace("___MMF_CALC_" + idx + "___", maskedCalcs[idx]);
        }
        return result;
    }

    public static string MinifyJs(string js)
    {
        var sb = new StringBuilder(js.Length);
        int i = 0;
        int n = js.Length;
        char prevSig = '\0';
        string prevWord = "";
        bool prevWasRestrictedKw = false;
        var parenExprAllowsRegex = new Stack<bool>();
        bool canStartRegex = true;
        bool hadSpace = false;
        bool hadNewline = false;

        Action<char> flushWs = (char nextChar) =>
        {
            if (hadNewline)
            {
                bool mustKeepNewline = (prevWasRestrictedKw && nextChar != ';' && nextChar != '}');
                bool safeDropNewline = !mustKeepNewline && (prevSig == ';' || prevSig == '{' || prevSig == ',' || prevSig == '(' || prevSig == '[' || prevSig == '\0' || nextChar == '}' || nextChar == ')' || nextChar == ']');
                if (!safeDropNewline)
                {
                    sb.Append('\n');
                }
                else if ((IsWordChar(prevSig) && IsWordChar(nextChar)) ||
                         (prevSig == '+' && nextChar == '+') ||
                         (prevSig == '-' && nextChar == '-') ||
                         (prevSig == '/' && (nextChar == '/' || nextChar == '*')))
                {
                    sb.Append(' ');
                }
            }
            else if (hadSpace && prevSig != '\0')
            {
                if ((IsWordChar(prevSig) && IsWordChar(nextChar)) ||
                    (prevSig == '+' && nextChar == '+') ||
                    (prevSig == '-' && nextChar == '-') ||
                    (prevSig == '/' && (nextChar == '/' || nextChar == '*')))
                {
                    sb.Append(' ');
                }
            }
            hadSpace = false;
            hadNewline = false;
        };

        while (i < n)
        {
            char c = js[i];

            if (c == '\r' || c == '\n')
            {
                hadNewline = true;
                i++;
                continue;
            }

            if (char.IsWhiteSpace(c))
            {
                hadSpace = true;
                i++;
                continue;
            }

            // Line comment //
            if (c == '/' && i + 1 < n && js[i + 1] == '/')
            {
                i += 2;
                while (i < n && js[i] != '\r' && js[i] != '\n') i++;
                continue;
            }

            // Block comment /* ... */
            if (c == '/' && i + 1 < n && js[i + 1] == '*')
            {
                i += 2;
                bool commentHasNl = false;
                while (i + 1 < n && !(js[i] == '*' && js[i + 1] == '/'))
                {
                    if (js[i] == '\n' || js[i] == '\r') commentHasNl = true;
                    i++;
                }
                i = Math.Min(n, i + 2);
                if (commentHasNl) hadNewline = true;
                else hadSpace = true;
                continue;
            }

            // String or template literal
            if (c == '\'' || c == '"' || c == '`')
            {
                flushWs(c);
                char quote = c;
                sb.Append(c);
                i++;
                while (i < n)
                {
                    char sc = js[i];
                    sb.Append(sc);
                    i++;
                    if (sc == '\\' && i < n)
                    {
                        sb.Append(js[i]);
                        i++;
                        continue;
                    }
                    if (sc == quote) break;
                }
                prevSig = quote;
                prevWord = "";
                prevWasRestrictedKw = false;
                canStartRegex = false;
                continue;
            }

            // Regex literal /.../flags
            if (c == '/' && canStartRegex)
            {
                flushWs(c);
                sb.Append('/');
                i++;
                bool inClass = false;
                while (i < n)
                {
                    char rc = js[i];
                    sb.Append(rc);
                    i++;
                    if (rc == '\\' && i < n)
                    {
                        sb.Append(js[i]);
                        i++;
                        continue;
                    }
                    if (rc == '[') inClass = true;
                    else if (rc == ']') inClass = false;
                    else if (rc == '/' && !inClass) break;
                }
                while (i < n && ((js[i] >= 'a' && js[i] <= 'z') || (js[i] >= 'A' && js[i] <= 'Z')))
                {
                    sb.Append(js[i]);
                    i++;
                }
                prevSig = '/';
                prevWord = "";
                prevWasRestrictedKw = false;
                canStartRegex = false;
                continue;
            }

            // Identifier / keyword / number
            if (IsWordChar(c))
            {
                flushWs(c);
                int start = sb.Length;
                while (i < n && IsWordChar(js[i]))
                {
                    sb.Append(js[i]);
                    i++;
                }
                string tok = sb.ToString(start, sb.Length - start);
                prevSig = sb[sb.Length - 1];
                prevWord = tok;
                prevWasRestrictedKw = (tok == "return" || tok == "throw" || tok == "break" || tok == "continue");
                canStartRegex = (tok == "return" || tok == "case" || tok == "throw" || tok == "in" ||
                                 tok == "instanceof" || tok == "typeof" || tok == "void" || tok == "delete" ||
                                 tok == "else" || tok == "do" || tok == "of" || tok == "new");
                continue;
            }

            // Increment / decrement operators (++ / --) do not precede regex
            if ((c == '+' || c == '-') && i + 1 < n && js[i + 1] == c)
            {
                flushWs(c);
                sb.Append(c).Append(c);
                i += 2;
                prevSig = c;
                prevWord = "";
                prevWasRestrictedKw = false;
                canStartRegex = false;
                continue;
            }

            flushWs(c);
            sb.Append(c);
            prevSig = c;
            if (c == '(')
            {
                parenExprAllowsRegex.Push(prevWord == "if" || prevWord == "while" || prevWord == "for" || prevWord == "with");
                canStartRegex = true;
            }
            else if (c == ')')
            {
                canStartRegex = parenExprAllowsRegex.Count > 0 ? parenExprAllowsRegex.Pop() : false;
            }
            else
            {
                canStartRegex = (c == '[' || c == '{' || c == '}' || c == ',' || c == ';' ||
                                 c == ':' || c == '=' || c == '!' || c == '?' || c == '&' || c == '|' ||
                                 c == '^' || c == '~' || c == '+' || c == '-' || c == '*' || c == '%' ||
                                 c == '<' || c == '>');
            }
            prevWord = "";
            prevWasRestrictedKw = false;
            i++;
        }

        return Regex.Replace(sb.ToString().Trim(), "</script", "<\\/script", RegexOptions.IgnoreCase);
    }

    public static string MinifyHtml(string html)
    {
        var protectedBlocks = new List<string>();
        string masked = Regex.Replace(
            html,
            "<(script|style|textarea|pre)\\b[^>]*>[\\s\\S]*?</\\1>",
            m =>
            {
                int idx = protectedBlocks.Count;
                protectedBlocks.Add(m.Value);
                return "___MMF_BLOCK_" + idx + "___";
            },
            RegexOptions.IgnoreCase
        );

        masked = Regex.Replace(masked, "<!--([\\s\\S]*?)-->", "");
        masked = Regex.Replace(masked, ">\\s+<", "><");
        masked = Regex.Replace(masked, "\\s{2,}", " ").Trim();

        for (int idx = 0; idx < protectedBlocks.Count; idx++)
        {
            masked = masked.Replace("___MMF_BLOCK_" + idx + "___", protectedBlocks[idx]);
        }
        return masked;
    }
    private static string JsonEscape(string s)
    {
        var sb = new StringBuilder(s.Length + 64);
        sb.Append('"');
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
        return sb.ToString();
    }

    public static string BuildJsonPayload(string css, string html, string js)
    {
        return "{\"c\":" + JsonEscape(css) + ",\"h\":" + JsonEscape(html) + ",\"j\":" + JsonEscape(js) + "}";
    }
}
'@

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$indexPath = Join-Path $RootDir 'index.html'
$indexHtml = [System.IO.File]::ReadAllText($indexPath, [System.Text.Encoding]::UTF8)
$indexHtml = [regex]::Replace($indexHtml, '<!--\s*dev-only:start\s*-->[\s\S]*?<!--\s*dev-only:end\s*-->', '', 'IgnoreCase')
$indexHtml = [regex]::Replace($indexHtml, '[ \t]*<script\b[^>]*\bdata-dev-only\b[^>]*>\s*</script>[ \t]*\r?\n?', '', 'IgnoreCase')

$cssMatches = [regex]::Matches($indexHtml, '<link\s+rel=["'']stylesheet["'']\s+href=["'']([^"'']+)["'']\s*/?>', 'IgnoreCase')
$jsMatches  = [regex]::Matches($indexHtml, '<script\s+src=["'']([^"'']+)["'']\s*></script>', 'IgnoreCase')

if ($cssMatches.Count -eq 0 -or $jsMatches.Count -eq 0) {
  throw 'No se encontraron referencias CSS o JS en index.html.'
}

$fileStats = New-Object System.Collections.Generic.List[object]
$cssRawBuilder = New-Object System.Text.StringBuilder
$rawBytes = ([System.Text.Encoding]::UTF8.GetByteCount($indexHtml))
foreach ($m in $cssMatches) {
  $rel = $m.Groups[1].Value -replace '/', '\'
  $p = Join-Path $RootDir $rel
  $content = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
  $cRaw = [System.Text.Encoding]::UTF8.GetByteCount($content)
  $rawBytes += $cRaw
  if ($Stats) {
    $cMin = [System.Text.Encoding]::UTF8.GetByteCount([MmfMinifier]::MinifyCss($content))
    $fileStats.Add([PSCustomObject]@{ Kind = 'CSS'; File = $m.Groups[1].Value; Raw = $cRaw; Min = $cMin })
  }
  [void]$cssRawBuilder.AppendLine($content)
}

$jsRawBuilder = New-Object System.Text.StringBuilder
foreach ($m in $jsMatches) {
  $rel = $m.Groups[1].Value -replace '/', '\'
  $p = Join-Path $RootDir $rel
  $content = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
  $jRaw = [System.Text.Encoding]::UTF8.GetByteCount($content)
  $rawBytes += $jRaw
  if ($Stats) {
    $jMin = [System.Text.Encoding]::UTF8.GetByteCount([MmfMinifier]::MinifyJs($content))
    $fileStats.Add([PSCustomObject]@{ Kind = 'JS'; File = $m.Groups[1].Value; Raw = $jRaw; Min = $jMin })
  }
  [void]$jsRawBuilder.AppendLine($content)
}

$minCss = $null
$minJs = $null
$usedMinifier = 'MmfMinifier'
if ($UseEsbuild) {
  $esbuildCmd = Get-Command esbuild -ErrorAction SilentlyContinue
  if ($esbuildCmd) {
    $tmpInCss = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ('mmf_in_' + [guid]::NewGuid().ToString('N') + '.css'))
    $tmpOutCss = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ('mmf_out_' + [guid]::NewGuid().ToString('N') + '.css'))
    $tmpInJs = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ('mmf_in_' + [guid]::NewGuid().ToString('N') + '.js'))
    $tmpOutJs = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ('mmf_out_' + [guid]::NewGuid().ToString('N') + '.js'))
    try {
      [System.IO.File]::WriteAllText($tmpInCss, $cssRawBuilder.ToString(), $utf8NoBom)
      [System.IO.File]::WriteAllText($tmpInJs, $jsRawBuilder.ToString(), $utf8NoBom)
      & $esbuildCmd.Source $tmpInCss --minify ("--outfile=" + $tmpOutCss) 2>&1 | Out-Null
      $cssOk = ($LASTEXITCODE -eq 0 -and (Test-Path $tmpOutCss))
      & $esbuildCmd.Source $tmpInJs --minify --target=es2015 ("--outfile=" + $tmpOutJs) 2>&1 | Out-Null
      $jsOk = ($LASTEXITCODE -eq 0 -and (Test-Path $tmpOutJs))
      if ($cssOk -and $jsOk) {
        $minCss = [System.IO.File]::ReadAllText($tmpOutCss, [System.Text.Encoding]::UTF8)
        $minJs = [regex]::Replace([System.IO.File]::ReadAllText($tmpOutJs, [System.Text.Encoding]::UTF8), '</script', '<\/script', 'IgnoreCase')
        $usedMinifier = 'esbuild (mangling activo)'
      } else {
        Write-Warning 'esbuild falló; usando MmfMinifier integrado.'
      }
    } finally {
      foreach ($tf in @($tmpInCss, $tmpOutCss, $tmpInJs, $tmpOutJs)) {
        if (Test-Path $tf) { Remove-Item $tf -Force -ErrorAction SilentlyContinue }
      }
    }
  } else {
    Write-Warning 'esbuild no encontrado; usando MmfMinifier integrado.'
  }
}
if ($null -eq $minCss) { $minCss = [MmfMinifier]::MinifyCss($cssRawBuilder.ToString()) }
if ($null -eq $minJs)  { $minJs  = [MmfMinifier]::MinifyJs($jsRawBuilder.ToString()) }
if ($UseEsbuild) {
  Write-Output ("Minificador usado: {0}" -f $usedMinifier)
}

if ($Plain) {
  $firstCss = $true
  $bundled = [regex]::Replace($indexHtml, '[ \t]*<link\s+rel=["'']stylesheet["'']\s+href=["''][^"'']+["'']\s*/?>[ \t]*\r?\n?', {
    param($m)
    if ($script:firstCss) {
      $script:firstCss = $false
      return '<style>' + $minCss + '</style>' + "`n"
    }
    return ''
  }, 'IgnoreCase')

  $firstJs = $true
  $bundled = [regex]::Replace($bundled, '[ \t]*<script\s+src=["''][^"'']+["'']\s*></script>[ \t]*\r?\n?', {
    param($m)
    if ($script:firstJs) {
      $script:firstJs = $false
      return '<script>' + $minJs + '</script>'
    }
    return ''
  }, 'IgnoreCase')

  $portableHtml = [MmfMinifier]::MinifyHtml($bundled)
} else {
  $bodyMatch = [regex]::Match($indexHtml, '<body\b[^>]*>([\s\S]*)</body>', 'IgnoreCase')
  if (-not $bodyMatch.Success) { throw 'No se encontró <body> en index.html.' }
  $bodyClean = [regex]::Replace($bodyMatch.Groups[1].Value, '[ \t]*<script\s+src=["''][^"'']+["'']\s*></script>[ \t]*\r?\n?', '', 'IgnoreCase')
  $minBodyHtml = [MmfMinifier]::MinifyHtml($bodyClean)

  $payloadJson = [MmfMinifier]::BuildJsonPayload($minCss, $minBodyHtml, $minJs)
  $payloadBytes = $utf8NoBom.GetBytes($payloadJson)
  $ms = New-Object System.IO.MemoryStream
  $gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionLevel]::Optimal)
  $gz.Write($payloadBytes, 0, $payloadBytes.Length)
  $gz.Close()
  $b64 = [Convert]::ToBase64String($ms.ToArray())
  $ms.Dispose()

  $titleMatch = [regex]::Match($indexHtml, '<title>([\s\S]*?)</title>', 'IgnoreCase')
  $titleText = if ($titleMatch.Success) { $titleMatch.Groups[1].Value } else { 'MMFFormat' }

  $loaderJs = '(async function(){try{if(typeof DecompressionStream!=="function")throw new Error("DecompressionStream no disponible");var b=atob("' + $b64 + '"),u=new Uint8Array(b.length),i=0;for(;i<b.length;i++)u[i]=b.charCodeAt(i);var d=JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).text()),s=document.createElement("style");s.textContent=d.c;document.head.appendChild(s);document.body.innerHTML=d.h;var j=document.createElement("script");j.textContent=d.j;document.body.appendChild(j)}catch(e){document.body.style.cssText="font-family:sans-serif;padding:24px;color:#e2e8f0;background:#0f172a";document.body.textContent="No se pudo iniciar MMFFormat portable en este navegador: "+(e&&e.message?e.message:String(e))}})()'
  $portableHtml = '<!DOCTYPE html><html lang="es" data-theme="dark" data-syntax="default"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns=''http://www.w3.org/2000/svg'' viewBox=''0 0 32 32''%3E%3Crect width=''32'' height=''32'' rx=''7'' fill=''%233b82f6''/%3E%3Cpath d=''M11 10l-5 6 5 6M21 10l5 6-5 6M18 9l-4 14'' fill=''none'' stroke=''%23fff'' stroke-width=''2.6'' stroke-linecap=''round'' stroke-linejoin=''round''/%3E%3C/svg%3E"><title>' + $titleText + '</title></head><body><script>' + $loaderJs + '</script></body></html>'
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
  $tmpJs = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ('mmf_check_' + [guid]::NewGuid().ToString('N') + '.js'))
  try {
    [System.IO.File]::WriteAllText($tmpJs, $minJs, $utf8NoBom)
    & $nodeCmd.Source --check $tmpJs 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw 'Error de sintaxis JS detectado tras minificar (node --check).'
    }
    Write-Output 'Validación sintáctica JS (node --check): OK'
  } finally {
    if (Test-Path $tmpJs) { Remove-Item $tmpJs -Force -ErrorAction SilentlyContinue }
  }
}

$outDir = [System.IO.Path]::GetDirectoryName($OutFile)
if (-not (Test-Path $outDir)) {
  [void](New-Item -ItemType Directory -Path $outDir -Force)
}
[System.IO.File]::WriteAllText($OutFile, $portableHtml, $utf8NoBom)

$outBytes = [System.Text.Encoding]::UTF8.GetByteCount($portableHtml)
$saving = [math]::Round((1 - ($outBytes / [double]$rawBytes)) * 100, 1)
$modeLabel = if ($Plain) { 'Portable minificado' } else { 'Portable gzip+minificado' }
Write-Output ("Generado: {0}" -f $OutFile)
Write-Output ("CSS archivos: {0} | JS archivos: {1}" -f $cssMatches.Count, $jsMatches.Count)
Write-Output ("Original total: {0:N0} B | {1}: {2:N0} B (-{3}%)" -f $rawBytes, $modeLabel, $outBytes, $saving)

if ($Stats) {
  $cssMinBytes = [System.Text.Encoding]::UTF8.GetByteCount($minCss)
  $jsMinBytes = [System.Text.Encoding]::UTF8.GetByteCount($minJs)
  if (-not $Plain) {
    $htmlMinBytes = [System.Text.Encoding]::UTF8.GetByteCount($minBodyHtml)
    $jsonTotalBytes = [System.Text.Encoding]::UTF8.GetByteCount($payloadJson)
    $b64Bytes = [System.Text.Encoding]::UTF8.GetByteCount($b64)
    Write-Output ("Desglose -> CSS: {0:N0} B | HTML: {1:N0} B | JS: {2:N0} B | JSON total: {3:N0} B | Gzip+Base64: {4:N0} B" -f $cssMinBytes, $htmlMinBytes, $jsMinBytes, $jsonTotalBytes, $b64Bytes)
  } else {
    Write-Output ("Desglose -> CSS: {0:N0} B | JS: {1:N0} B | HTML total: {2:N0} B" -f $cssMinBytes, $jsMinBytes, $outBytes)
  }
  Write-Output 'Top 10 archivos por tamaño minificado:'
  $fileStats | Sort-Object Min -Descending | Select-Object -First 10 | ForEach-Object {
    $pct = if ($_.Raw -gt 0) { [math]::Round((1 - ($_.Min / [double]$_.Raw)) * 100, 1) } else { 0 }
    Write-Output ("  [{0,-3}] {1,-26} {2,9:N0} B -> {3,9:N0} B (-{4}%)" -f $_.Kind, $_.File, $_.Raw, $_.Min, $pct)
  }
}

if ($Verify) {
  $written = [System.IO.File]::ReadAllText($OutFile, [System.Text.Encoding]::UTF8)
  if ($written -match 'examples-dev\.js' -or $written -match 'data-dev-only') {
    throw 'Verificación fallida: el bundle contiene referencias a examples-dev.js o data-dev-only.'
  }
  if (-not $Plain) {
    $b64Match = [regex]::Match($written, 'atob\("([^"]+)"\)')
    if (-not $b64Match.Success) {
      throw 'Verificación fallida: no se encontró el payload Base64 en el bundle.'
    }
    $gzBytes = [Convert]::FromBase64String($b64Match.Groups[1].Value)
    $vms = New-Object System.IO.MemoryStream(,$gzBytes)
    $vgz = New-Object System.IO.Compression.GZipStream($vms, [System.IO.Compression.CompressionMode]::Decompress)
    $vsr = New-Object System.IO.StreamReader($vgz, [System.Text.Encoding]::UTF8)
    $vJson = $vsr.ReadToEnd()
    $vsr.Close()
    $vgz.Close()
    $vms.Dispose()

    Add-Type -AssemblyName System.Web.Extensions
    $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $ser.MaxJsonLength = [int]::MaxValue
    $vObj = $ser.DeserializeObject($vJson)
    if (-not $vObj -or [string]::IsNullOrEmpty($vObj['c']) -or [string]::IsNullOrEmpty($vObj['h']) -or [string]::IsNullOrEmpty($vObj['j'])) {
      throw 'Verificación fallida: el payload JSON descomprimido está incompleto (c/h/j).'
    }
    if ($vObj['j'] -cne $minJs) {
      throw 'Verificación fallida: el JS descomprimido no coincide exactamente con $minJs.'
    }
    if ($vObj['j'] -match 'examples-dev\.js' -or $vObj['j'] -match 'run-tests\.js') {
      throw 'Verificación fallida: el JS interno contiene examples-dev.js o run-tests.js.'
    }
  }
  Write-Output 'Verificación del bundle portable (-Verify): OK'

  $cliRunner = Join-Path $RootDir 'tests\run-tests.js'
  if ($nodeCmd -and (Test-Path $cliRunner)) {
    & $nodeCmd.Source $cliRunner
    if ($LASTEXITCODE -ne 0) {
      throw 'Verificación fallida: la suite de pruebas CLI (tests/run-tests.js) reportó fallos.'
    }
  }
}
