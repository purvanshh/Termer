__HEADER__

#: This file is a template. The Worker fills in the header above and the settings
#: JSON below from termer.config.js, and drops these #: lines. It is the Windows
#: twin of termer.sh: same pages, intake, checks and arena, for PowerShell 5.1+.
#: Rules for editing it: ASCII only (non-ASCII comes in as [char] codes or as
#: \u escapes in the JSON), no `exit` (under `irm ... | iex` that would close the
#: candidate's window), and every piece of state lives in $S, so the functions
#: below can change it without PowerShell's scope rules getting in the way.

& {
Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

# Everything from the config arrives as one line of JSON in a single-quoted here-string:
# PowerShell never expands anything inside it, so no page, reply or question can run as code.
$C = @'
__CONFIG__
'@ | ConvertFrom-Json

$S = @{
  Api = $(if ($env:TERMER_API) { $env:TERMER_API.TrimEnd('/') } else { $C.api })
  Start = Get-Date; Cmds = ''; Eggs = ''; Mode = ''; Sid = ''; Token = ''; Pow = ''; Idem = ''
  Code = '000'; Body = ''; Answers = @{}; Phase = 'shell'; Done = $false; ApiKey = ''
}
$Q = @($C.questions)
$Total = $Q.Count
$Arrow = [char]0x203A   # the answer prompt
$Ellip = [char]0x2026

# Colours, when the console understands them (Windows Terminal, and PowerShell 5.1 on Windows 10+)
$E = [char]27
$UseColour = $false
try { $UseColour = [bool]$Host.UI.SupportsVirtualTerminal -and -not [Console]::IsOutputRedirected } catch { }
if ($UseColour) {
  $B = "$E[1m"; $D = "$E[2m"; $N = "$E[0m"
  $A = "$E[38;5;$($C.theme.accent)m"; $R = "$E[38;5;$($C.theme.error)m"; $G = "$E[38;5;$($C.theme.success)m"
} else { $B = ''; $D = ''; $N = ''; $A = ''; $R = ''; $G = '' }

function Say([string]$text) { Write-Host $text }
function Err([string]$text) { Write-Host ($R + $text + $N) }
function Dim([string]$text) { Write-Host ($D + $text + $N) }
function Lines($xs) { foreach ($l in @($xs)) { Write-Host $l } }
function Leave { throw 'termer:leave' }
function Clip([string]$text, [int]$max) { if ($text.Length -gt $max) { $text.Substring(0, $max - 1) + $Ellip } else { $text } }
function Plural([int]$count) { if ($count -eq 1) { '' } else { 's' } }
function Count-Words([string]$text) { @($text -split '\s+' | Where-Object { $_ }).Count }
function Is-Email([string]$text) { ($text -notmatch '\s') -and ($text -match '^.+@.+\..+$') }
function Add-Egg([string]$id) { if ((' ' + $S.Eggs + ' ') -notlike "* $id *") { $S.Eggs = (($S.Eggs + ' ' + $id).Trim()) } }

# One line from the keyboard; $null (Ctrl-Z, a closed console) ends the run like bash's EOF
function Read-Text([string]$prompt) {
  Write-Host -NoNewline $prompt
  $line = [Console]::ReadLine()
  if ($null -eq $line) { Write-Host ''; return $null }
  return $line
}
function Read-Key([string]$prompt) {
  Write-Host -NoNewline $prompt
  $k = [Console]::ReadKey($true).KeyChar
  Write-Host $k
  return [string]$k
}
function Clear-Screen { try { Clear-Host } catch { Write-Host ''; Write-Host '' } }

function Banner {
  foreach ($l in @($C.logo)) { Write-Host ($A + $l + $N) }
  Write-Host ($B + $C.title + $N)
  if ($C.details) { Dim $C.details }
  if ($C.website) { Write-Host ($A + $C.website + $N) }
  Write-Host ''
  Lines $C.intro
  Write-Host ''
  $line = ''
  foreach ($p in @($C.begin)) { if ($p.a) { $line += $A + $p.t + $N } else { $line += $p.t } }
  Write-Host $line
  Write-Host ''
}

function Hidden([string]$lc) {
  foreach ($h in @($C.hidden)) {
    foreach ($run in @($h.runs)) {
      $hit = $false
      if ($run.EndsWith('*')) { $hit = $lc.StartsWith($run.Substring(0, $run.Length - 1)) } else { $hit = ($lc -eq $run) }
      if ($hit) { Lines $h.reply; Add-Egg $h.id; return $true }
    }
  }
  return $false
}

function Shell-Loop {
  while ($true) {
    $raw = Read-Text ($C.prompt + ' ~ $ ')
    if ($null -eq $raw) { Leave }
    $cmd = $raw.Trim()
    if (-not $cmd) { continue }
    if ($S.Cmds.Length -lt 1500) { if ($S.Cmds) { $S.Cmds += ' | ' + $cmd } else { $S.Cmds = $cmd } }
    $lc = ($cmd.ToLowerInvariant() -replace ' +', ' ')
    switch -exact ($lc) {
      { $_ -in 'challenge', 'start', './challenge' } { $S.Mode = 'hiring'; return }
      'practice' { if ($C.practice) { $S.Mode = 'practice'; return }; Say $C.msg.notFound; continue }
      'clear' { Clear-Screen; continue }
      { $_ -in 'exit', 'quit', 'logout', ':q', ':wq' } { Say $C.msg.goodbye; $S.Done = $true; Leave }
      { $_ -in 'site', 'web', 'website' } { if ($C.website) { Say $C.website } else { Say $C.msg.notFound }; Write-Host ''; continue }
      default {
        $page = $C.pages.PSObject.Properties[$lc]
        if ($page) { Lines $page.Value; Write-Host '' }
        elseif (-not (Hidden $lc)) { Say $C.msg.notFound }
      }
    }
  }
}

# Returns why an answer was refused (and how to fix it), or '' when it reads fine.
# The server repeats every check, so this is only for quick feedback.
function Check-Answer([int]$i, [string]$v) {
  if (-not $v) { return '' }
  $qq = $Q[$i]
  $what = $qq.label.ToLowerInvariant()
  $lv = $v.ToLowerInvariant()
  $len = $v.Length
  if ($len -lt $qq.min) { return "Too short: that's $len character$(Plural $len), and this one needs at least $($qq.min). Tell us a bit more." }
  $w = Count-Words $v
  if ($w -lt $qq.words) { return "Too short: that's $w word$(Plural $w), and this one needs at least $($qq.words)." }
  $isJunk = (' ' + $C.junk + ' ') -like "* $lv *"
  switch ($qq.type) {
    'name' {
      if ($isJunk) { return "`"$v`" looks like a placeholder, not a real $what." }
      if ($v -notmatch '\p{L}') { return "A $what needs letters. `"$v`" has none." }
      if ($v -match '@|https?:') { return "Just your $what here, without emails or links." }
      if ($v -match '[0-9]{3,}') { return "A $what shouldn't contain long numbers." }
    }
    'email' {
      if (-not (Is-Email $v)) { return 'That isn''t a valid email address. It should look like name@example.com, with no spaces.' }
      $domain = $v.Substring($v.LastIndexOf('@') + 1).ToLowerInvariant()
      if ((' ' + $C.disposable + ' ') -like "* $domain *") { return "Temporary inboxes like $domain aren't accepted. Use an email you'll check, because that's where we'll reply." }
    }
    'links' {
      $ts = @($v -split '\s+' | Where-Object { $_ })
      foreach ($t in $ts) {
        if ($t -notmatch '^(@[A-Za-z0-9_.-]{1,40}|(https?://)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(/\S*)?)$') {
          return "`"$(Clip $t 30)`" isn't a link or @handle. Use links like github.com/you or handles like @you, separated by spaces."
        }
      }
      if ($ts.Count -gt $C.maxLinks) { return "That's $($ts.Count) links, and the limit is $($C.maxLinks). Keep your best ones." }
    }
  }
  if ($qq.prose) {
    if ($isJunk) { return "`"$v`" reads like a placeholder, not an answer. Short is fine, but tell us something real." }
    if ($v -match '(.)\1{4,}') { return 'The same character is repeated 5 or more times in a row, which looks like filler. Try again?' }
    $m = [regex]::Match($lv, 'asdf|qwert|zxcv|hjkl|lorem ipsum')
    if ($m.Success) { return "`"$($m.Value)`" looks like keyboard mashing or placeholder text. Give us a real answer." }
    if ($v -cnotmatch '[^\x20-\x7E]') {
      $letters = [regex]::Matches($v, '[A-Za-z]').Count
      $nonspace = ($v -replace '[ \t]', '').Length
      if ($letters * 2 -lt $nonspace) { return "That's mostly symbols or numbers. Answer in words, please." }
      if ($letters -ge 20) {
        $vowels = [regex]::Matches($v, '[AEIOUaeiou]').Count
        if (($vowels * 100 -lt $letters * 15) -or ($vowels * 100 -gt $letters * 70)) {
          return "That doesn't read like real words (the mix of letters looks random). If it's full of technical terms, add a few plain words around them."
        }
      }
    }
    for ($j = 0; $j -lt $Total; $j++) {
      if ($j -eq $i -or -not $Q[$j].prose) { continue }
      $other = $S.Answers[$j]
      if ($other -and $other.ToLowerInvariant() -eq $lv) { return "That's the same answer you gave for `"$($Q[$j].label)`". Each question needs its own answer." }
    }
  }
  return ''
}

# -- Intake ----------------------------------------------------------
function Ask-Step([int]$i) {
  $qq = $Q[$i]
  Write-Host ''
  Dim ('{0} of {1}' -f ($i + 1), $Total)
  Write-Host ($B + $qq.prompt + $N)
  if ($qq.hint) { Dim $qq.hint }
  if ($qq.type -eq 'choice') {
    $opts = @($qq.options)
    for ($k = 0; $k -lt $opts.Count; $k++) { Write-Host ('  ' + $A + ($k + 1) + $N + '  ' + $opts[$k]) }
    while ($true) {
      $key = Read-Key ($A + $Arrow + $N + ' ')
      $num = 0
      if ([int]::TryParse($key, [ref]$num) -and $num -ge 1 -and $num -le $opts.Count) { $val = $opts[$num - 1]; break }
      Err "That key isn't one of the options. Press a number from 1 to $($opts.Count)."
    }
  } else {
    while ($true) {
      $val = Read-Text ($Arrow + ' ')
      if ($null -eq $val) { Leave }
      $val = $val.Trim()
      if (-not $val) {
        if ($qq.required) { Err 'This one needs an answer.'; continue }
        break
      }
      if ($val.Length -gt $qq.max) { Err "Too long: that's $($val.Length) characters, and the limit is $($qq.max). Trim it down."; continue }
      $why = Check-Answer $i $val
      if ($why) { Err $why; continue }
      break
    }
  }
  $S.Answers[$i] = $val
}

function Review {
  while ($true) {
    Write-Host ''
    Write-Host ($B + $C.msg.reviewTitle + $N)
    Write-Host ''
    for ($i = 0; $i -lt $Total; $i++) {
      $v = $S.Answers[$i]
      if (-not $v) { $v = $D + '(skipped)' + $N } else { $v = Clip $v 48 }
      Write-Host ('  {0}{1,2}{2}  {3,-18} {4}' -f $A, ($i + 1), $N, (Clip $Q[$i].label 18), $v)
    }
    Write-Host ''
    Dim $C.msg.reviewHint
    $choice = Read-Text ($Arrow + ' ')
    if ($null -eq $choice) { Leave }
    $choice = $choice.Trim()
    if (-not $choice) { return }
    $num = 0
    if (-not [int]::TryParse($choice, [ref]$num)) { Err 'Type a number, or just press Enter to continue.' }
    elseif ($num -ge 1 -and $num -le $Total) { Ask-Step ($num - 1) }
    else { Err "Pick a number from 1 to $Total." }
  }
}

function Consent {
  Write-Host ''
  Write-Host ($B + 'Before you start' + $N)
  Lines $C.consent
  Write-Host ''
  $yn = Read-Key 'Do you agree and want to start? [y/N] '
  if ($yn -eq 'y' -or $yn -eq 'Y') { return }
  Say 'No problem. Nothing was recorded.'
  $S.Done = $true
  Leave
}

# -- Talking to the server ------------------------------------------
# Windows PowerShell 5.1 speaks TLS 1.0 unless told otherwise
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
Add-Type -AssemblyName System.Net.Http
$Http = New-Object System.Net.Http.HttpClient
$Http.Timeout = [TimeSpan]::FromSeconds(150)
$Http.DefaultRequestHeaders.UserAgent.ParseAdd('termer/1')

# Sets $S.Code (the HTTP status, 000 when unreachable) and $S.Body
function Call([int]$seconds, [string]$path, $form, [string]$token) {
  $S.Code = '000'; $S.Body = ''
  $cts = New-Object System.Threading.CancellationTokenSource ([TimeSpan]::FromSeconds($seconds))
  try {
    if ($null -ne $form) {
      $pairs = foreach ($k in $form.Keys) { [Uri]::EscapeDataString([string]$k) + '=' + [Uri]::EscapeDataString([string]$form[$k]) }
      $req = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::Post), ($S.Api + $path)
      $req.Content = New-Object System.Net.Http.StringContent (($pairs -join '&'), [Text.Encoding]::UTF8, 'application/x-www-form-urlencoded')
    } else {
      $req = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::Get), ($S.Api + $path)
    }
    if ($token) { $req.Headers.TryAddWithoutValidation('Authorization', 'Bearer ' + $token) | Out-Null }
    $res = $Http.SendAsync($req, $cts.Token).GetAwaiter().GetResult()
    $S.Code = [string][int]$res.StatusCode
    $S.Body = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  } catch {
    $S.Code = '000'
  } finally { $cts.Dispose() }
}

# A small proof of work before a session is created, so scripts can't mass-provision sessions
function Solve-Pow {
  Call 15 '/arena/pow' $null ''
  if ($S.Code -ne '200') { return }
  $parts = @($S.Body.Trim() -split ' ')
  $nonce = $parts[0]; $digits = 0
  if (-not [int]::TryParse($parts[-1], [ref]$digits)) { return }
  $zeros = '0' * $digits
  $sha = [System.Security.Cryptography.SHA256]::Create()
  for ($i = 0; $i -le 500000; $i++) {
    $bytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes("${nonce}:$i"))
    $hex = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    if ($hex.StartsWith($zeros)) { $S.Pow = "${nonce}:$i"; return }
  }
}

# Bring your own key: an optional Anthropic API key powers `ask` and the judge for this session only.
# Typed hidden, sent once over HTTPS, and deleted by the server once the session is scored.
function Ask-Key {
  $S.ApiKey = ''
  if (-not $C.byok) { return }
  Write-Host ''
  if ($env:ANTHROPIC_API_KEY) {
    $yn = Read-Key 'Use the ANTHROPIC_API_KEY in your environment for Claude as the assistant and judge? (at most about $0.40) [y/N] '
    if ($yn -eq 'y' -or $yn -eq 'Y') { $S.ApiKey = $env:ANTHROPIC_API_KEY; return }
  }
  Dim 'Optional: your Anthropic API key, for Claude as the assistant and judge (at most about $0.40).'
  Dim "Used for this session only, deleted once you're scored. Press Enter to skip: the session runs deterministic."
  Write-Host -NoNewline ('key ' + $Arrow + ' ')
  $sec = Read-Host -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { $S.ApiKey = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)).Trim() }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  if ($S.ApiKey) { Dim 'Got it (not shown).' }
}

function Create-Session {
  $form = [ordered]@{}
  for ($i = 0; $i -lt $Total; $i++) { $form[$Q[$i].key] = [string]$S.Answers[$i] }
  $cols = ''
  try { $cols = [string][Console]::WindowWidth } catch { }
  $form['mode'] = $S.Mode; $form['role'] = $C.role; $form['idem'] = $S.Idem; $form['pow'] = $S.Pow
  $form['consent'] = '1'; $form['commands'] = $S.Cmds; $form['eggs'] = $S.Eggs
  $form['total'] = [string][int]((Get-Date) - $S.Start).TotalSeconds
  $form['os'] = 'Windows ' + [Environment]::OSVersion.Version
  $form['term'] = 'powershell/' + $PSVersionTable.PSVersion
  $form['cols'] = $cols
  if ($S.ApiKey) { $form['api_key'] = $S.ApiKey }
  Call 30 '/arena/session' $form ''
  if ($S.Code -ne '200') { return $false }
  $nl = $S.Body.IndexOf("`n")
  if ($nl -lt 0) { $first = $S.Body; $rest = '' } else { $first = $S.Body.Substring(0, $nl); $rest = $S.Body.Substring($nl + 1) }
  $f = @($first.Trim() -split ' ')
  if ($f.Count -lt 3 -or $f[0] -ne 'SESSION') { $S.Code = '500'; $S.Body = 'The server sent something unexpected.'; return $false }
  $S.Sid = $f[1]; $S.Token = $f[2]; $S.Body = $rest
  return $true
}

function Show([string]$text) {
  if ($text.StartsWith('PASS')) { Write-Host ($G + $B + $text.TrimEnd() + $N) }
  elseif ($text.StartsWith('FAIL')) { Write-Host ($R + $text.TrimEnd() + $N) }
  elseif ($text) { Write-Host $text.TrimEnd() }
}

function Arena-Loop {
  $cseq = 0
  $S.Phase = 'arena'
  while ($true) {
    $raw = Read-Text ($A + 'arena' + $N + ' $ ')
    if ($null -eq $raw) { $raw = 'quit' }
    $cmd = $raw.Trim()
    if (-not $cmd) { continue }
    $lc = ($cmd -split ' ')[0].ToLowerInvariant()
    $payload = $cmd
    if ($lc -eq 'clear') { Clear-Screen; continue }
    if ($lc -eq 'write' -or $lc -eq 'explain') {
      Dim 'Type the content. Finish with a line containing just a period (.)'
      while ($true) {
        $line = Read-Text '  > '
        if ($null -eq $line -or $line -eq '.') { break }
        $payload += "`n" + $line
      }
    }
    if ($lc -eq 'quit' -or $lc -eq 'exit') {
      $yn = Read-Key 'End the session now? [y/N] '
      if ($yn -eq 'y' -or $yn -eq 'Y') { $payload = 'quit' } else { continue }
    }
    if ($lc -eq 'ask') { Dim ('asking the assistant' + $Ellip) }
    $cseq++
    $tries = 0
    while ($true) {
      Call 120 "/arena/s/$($S.Sid)/cmd" ([ordered]@{ input = $payload; cseq = [string]$cseq }) $S.Token
      $code = $S.Code
      if ($code -eq '200') { Show $S.Body; break }
      if ($code -eq '410') { Show $S.Body; return }
      if ($code -in '401', '403', '404') { Err (Clip $S.Body 300); return }
      if ($code -eq '000' -or $code.StartsWith('5')) {
        $tries++
        if ($tries -ge 3) {
          Err "Can't reach Termer right now. Your session is saved on the server."
          $yn = Read-Key 'Press Enter to retry, or q to leave (you can resume within the time limit). '
          if ($yn -eq 'q' -or $yn -eq 'Q') { $S.Done = $true; Leave }
          $tries = 0
        } else { Start-Sleep -Seconds 1 }
        continue
      }
      Err (Clip $S.Body 300); break
    }
  }
}

function Start-Arena {
  Consent
  if ($S.Mode -eq 'hiring') {
    Dim $C.msg.firstQuestion
    for ($step = 0; $step -lt $Total; $step++) { Ask-Step $step }
  } else {
    Write-Host ''
    Dim $C.msg.practiceEmail
    while ($true) {
      $mail = Read-Text ($Arrow + ' ')
      if ($null -eq $mail) { Leave }
      $mail = $mail.Trim()
      if (-not $mail -or (Is-Email $mail)) { break }
      Err "That isn't a valid email address. Press Enter to skip."
    }
    for ($i = 0; $i -lt $Total; $i++) { if ($Q[$i].type -eq 'email') { $S.Answers[$i] = $mail } }
  }
  Ask-Key
  $S.Idem = '{0}-{1}-{2}' -f [int]((Get-Date).ToUniversalTime() - [datetime]'1970-01-01').TotalSeconds, $PID, (Get-Random)
  while ($true) {
    if ($S.Mode -eq 'hiring') { Review }
    Write-Host ''
    Dim ('Starting a session' + $Ellip)
    $S.Pow = ''
    Solve-Pow
    if (Create-Session) { $S.ApiKey = ''; break }
    if ($S.Code -eq '422') { Err (Clip $S.Body 300); if ($S.Mode -ne 'hiring') { $S.Done = $true; Leave }; continue }
    if ($S.Code -eq '000') { Err "Couldn't reach $($S.Api). Check your connection, then run the command again."; $S.Done = $true; Leave }
    Err (Clip $S.Body.Trim() 400); $S.Done = $true; Leave
  }
  Write-Host ''
  Write-Host $S.Body.TrimEnd()
  Write-Host ''
  Arena-Loop
  if ($S.Mode -eq 'hiring') {
    Write-Host ($B + 'What happens next' + $N)
    Lines $C.nextSteps
    Write-Host ''
    Lines $C.closing
  }
  Write-Host ''
  $S.Done = $true
}

# -- Run -------------------------------------------------------------
if ([Console]::IsInputRedirected) {
  Write-Host "This needs an interactive terminal. Run: $($C.run)"
  return
}
$oldEncoding = [Console]::OutputEncoding
try {
  try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
  Banner
  Shell-Loop
  Start-Arena
} catch {
  if ($_.Exception.Message -ne 'termer:leave') { Err ('Something went wrong: ' + $_.Exception.Message) }
} finally {
  if (-not $S.Done) {
    if ($S.Phase -eq 'arena') { Dim 'Left the arena. Your session is saved on the server until its time limit.' }
    else { Dim $C.msg.stopped }
  }
  try { [Console]::OutputEncoding = $oldEncoding } catch { }
  if ($Http) { $Http.Dispose() }
}
}
