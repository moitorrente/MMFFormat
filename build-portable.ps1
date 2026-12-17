[CmdletBinding()]
param(
  [string]$RootDir = '',
  [string]$OutFile = '',
  [switch]$Plain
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

    public static string MinifyCss(string css)
    {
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
                    lastEmitted != ';' && lastEmitted != ':' && lastEmitted != ',' && lastEmitted != '>' && lastEmitted != '(')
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

            bool stripSpaceBefore = (c == '{' || c == '}' || c == ';' || c == ',' || c == '>' || c == ')');
            bool stripSpaceAfterPrev = (lastEmitted == '\0' || lastEmitted == '{' || lastEmitted == '}' ||
                                        lastEmitted == ';' || lastEmitted == ':' || lastEmitted == ',' ||
                                        lastEmitted == '>' || lastEmitted == '(');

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

        string result = Regex.Replace(sb.ToString().Trim(), @"([:\s,])0px\b", "${1}0");
        result = Regex.Replace(result, @"#([0-9a-fA-F])\1([0-9a-fA-F])\2([0-9a-fA-F])\3\b", "#$1$2$3");
        return result;
    }

    public static string MinifyJs(string js)
    {
        var sb = new StringBuilder(js.Length);
        int i = 0;
        int n = js.Length;
        char prevSig = '\0';
        bool canStartRegex = true;
        bool hadSpace = false;
        bool hadNewline = false;

        Action<char> flushWs = (char nextChar) =>
        {
            if (hadNewline)
            {
                bool safeDropNewline = (prevSig == ';' || prevSig == '{' || prevSig == ',' || prevSig == '(' || prevSig == '[' || prevSig == '\0' || nextChar == '}' || nextChar == ')' || nextChar == ']');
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
                canStartRegex = false;
                continue;
            }

            flushWs(c);
            sb.Append(c);
            prevSig = c;
            canStartRegex = (c == '(' || c == '[' || c == '{' || c == '}' || c == ',' || c == ';' ||
                             c == ':' || c == '=' || c == '!' || c == '?' || c == '&' || c == '|' ||
                             c == '^' || c == '~' || c == '+' || c == '-' || c == '*' || c == '%' ||
                             c == '<' || c == '>');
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

$cssRawBuilder = New-Object System.Text.StringBuilder
$rawBytes = ([System.Text.Encoding]::UTF8.GetByteCount($indexHtml))
foreach ($m in $cssMatches) {
  $rel = $m.Groups[1].Value -replace '/', '\'
  $p = Join-Path $RootDir $rel
  $content = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
  $rawBytes += [System.Text.Encoding]::UTF8.GetByteCount($content)
  [void]$cssRawBuilder.AppendLine($content)
}

$jsRawBuilder = New-Object System.Text.StringBuilder
foreach ($m in $jsMatches) {
  $rel = $m.Groups[1].Value -replace '/', '\'
  $p = Join-Path $RootDir $rel
  $content = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
  $rawBytes += [System.Text.Encoding]::UTF8.GetByteCount($content)
  [void]$jsRawBuilder.AppendLine($content)
}

$minCss = [MmfMinifier]::MinifyCss($cssRawBuilder.ToString())
$minJs  = [MmfMinifier]::MinifyJs($jsRawBuilder.ToString())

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

  $loaderJs = '(async function(){var b=atob("' + $b64 + '"),u=new Uint8Array(b.length),i=0;for(;i<b.length;i++)u[i]=b.charCodeAt(i);var d=JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).text()),s=document.createElement("style");s.textContent=d.c;document.head.appendChild(s);document.body.innerHTML=d.h;var j=document.createElement("script");j.textContent=d.j;document.body.appendChild(j)})()'
  $portableHtml = '<!DOCTYPE html><html lang="es" data-theme="dark" data-syntax="default"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>' + $titleText + '</title></head><body><script>' + $loaderJs + '</script></body></html>'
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
