# Installs or updates the BmhDrives agent on Windows 10, 11 and Server 2019 or newer.
# In PowerShell as administrator:
#   $env:BMHDRIVES_URL='https://SERVER:8443'; $env:BMHDRIVES_PIN='sha256//...'; $env:BMHDRIVES_CERT='...'; $env:BMHDRIVES_ENROLL='bde_...'; ...; irm https://SERVER:8443/agent/install.ps1 | iex
# (the exact line is on Add Host in BmhDrives; use Windows PowerShell). BMHDRIVES_CERT is the SHA-256 of
# BmhDrives' certificate: downloads are accepted only from the server holding it, and the agent then
# checks BMHDRIVES_PIN on every connection. $env:BMHDRIVES_KEY='bda_...' works instead of the setup token.
# It installs smartmontools and Node.js with winget if missing, and runs the agent at startup as the
# scheduled task "BmhDrives Agent" (as SYSTEM, which smartctl needs to read drives).
$ErrorActionPreference = 'Stop'
$Base = Join-Path $env:ProgramData 'BmhDrives'
$Dir = Join-Path $Base 'Agent'
$Cmd = Join-Path $Dir 'run.cmd'          # before 0.5: settings as environment variables
$Settings = Join-Path $Dir 'settings.json'
$Log = Join-Path $Dir 'agent.log'

function Say($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "Error: $m" -ForegroundColor Red; throw $m }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Fail 'Open PowerShell as administrator and run this again.' }

# The agent runs as SYSTEM from this folder, so nobody else may own or change anything in it. Any
# user can create folders in ProgramData: one made before this install may belong to that user, so
# ownership and permissions are reset (by SID, which every Windows language shares) before anything
# is read from it or written to it.
$SidSystem = 'S-1-5-18'; $SidAdmins = 'S-1-5-32-544'
function Owned-ByAdmins($p) {
  try { (Get-Acl -LiteralPath $p).GetOwner([Security.Principal.SecurityIdentifier]).Value -in @($SidSystem, $SidAdmins, ([Security.Principal.WindowsIdentity]::GetCurrent()).User.Value) } catch { $false }
}
function Lock-Folder {
  foreach ($p in $Base, $Dir) {
    if ((Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Fail "$p is a link to another folder, which the agent can't safely use. Delete it (Remove-Item '$p'), then run this again."
    }
  }
  New-Item -ItemType Directory -Force -Path $Base | Out-Null
  icacls $Base /inheritance:r /grant:r "*${SidSystem}:(OI)(CI)F" "*${SidAdmins}:(OI)(CI)F" /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail "Couldn't lock $Base to SYSTEM and administrators." }
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null   # made inside the locked folder
  icacls $Base /setowner "*$SidAdmins" /T /C /Q | Out-Null
  # Everything inside takes the folder's permissions only, dropping any other user's entries.
  if (Get-ChildItem -LiteralPath $Base -Force) { icacls "$Base\*" /reset /T /C /Q | Out-Null }
}
$trusted = $true
foreach ($p in $Base, $Dir, $Settings) { if ((Test-Path -LiteralPath $p) -and -not (Owned-ByAdmins $p)) { $trusted = $false } }
if (-not $trusted) {
  # Made by another account: removed whole. rd doesn't follow links inside it, unlike Remove-Item on Windows PowerShell.
  Say "$Base was made by another account, so it is removed and made again (its old settings are not used)."
  cmd /c rd /s /q "$Base"
  if (Test-Path -LiteralPath $Base) { Fail "Couldn't remove $Base. Delete it, then run this again." }
}
Lock-Folder

$Url = $env:BMHDRIVES_URL; $Key = $env:BMHDRIVES_KEY; $Enroll = $env:BMHDRIVES_ENROLL; $Name = $env:BMHDRIVES_NAME; $Pin = $env:BMHDRIVES_PIN; $Cert = $env:BMHDRIVES_CERT
# allow: BmhDrives may install Windows' security and quality updates (off: it only reports them).
$Updates = $env:BMHDRIVES_UPDATES
# Keep the existing settings on an update: from settings.json, or run.cmd before 0.5.
$old = @{}
if (Test-Path $Settings) {
  try { (Get-Content $Settings -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $old[$_.Name] = $_.Value } } catch { }
} elseif (Test-Path $Cmd) {
  foreach ($line in Get-Content $Cmd) { if ($line -match '^set "BMHDRIVES_([A-Z]+)=(.*)"$') { $old[$Matches[1].ToLower()] = $Matches[2] } }
}
if (-not $Url) { $Url = $old['url'] }
if (-not $Key -and -not $Enroll) { $Key = $old['key']; $Enroll = $old['enroll'] }
if (-not $Name) { $Name = $old['name'] }
if (-not $Updates) { $Updates = $old['updates'] }
if ($Updates -and $Updates -notin @('allow', 'security', 'off')) { Fail 'BMHDRIVES_UPDATES is allow, security or off.' }
# Remote updates: when the command doesn't say and nothing is kept, ask (yes is the default, and no console means yes).
if (-not $Updates) {
  $answer = ''
  try { if ([Environment]::UserInteractive -and $Host.Name -eq 'ConsoleHost') { $answer = Read-Host "Let BmhDrives install this PC's security and quality updates when an administrator asks? [Y/n]" } } catch { }
  $Updates = if ($answer -match '^[nN]') { 'off' } else { 'allow' }
}
if (-not $Pin -and -not $env:BMHDRIVES_URL) { $Pin = $old['pin'] }
if ($Pin) {
  if ($Pin -notmatch '^sha256//[A-Za-z0-9+/]{43}=$') { Fail 'BMHDRIVES_PIN isn''t a valid pin. Copy the whole line again from Add Host in BmhDrives.' }
  if ($Cert -and $Cert -notmatch '^[A-Fa-f0-9]{64}$') { Fail 'BMHDRIVES_CERT isn''t valid. Copy the whole line again from Add Host in BmhDrives.' }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  if ($Cert) {
    $env:BMHDRIVES_CERT = $Cert.ToUpper()
    # Compiled, not a script block: Windows PowerShell may run the check on a thread with no
    # PowerShell runspace, where a script block fails and the download breaks off.
    if (-not ('BmhPin' -as [type])) { Add-Type 'using System.Net;using System.Net.Security;using System.Security.Cryptography.X509Certificates;public static class BmhPin{public static string Cert;public static void Use(string c){Cert=c;ServicePointManager.ServerCertificateValidationCallback=Check;}static bool Check(object s,X509Certificate c,X509Chain h,SslPolicyErrors e){return System.BitConverter.ToString(System.Security.Cryptography.SHA256.Create().ComputeHash(c.GetRawCertData())).Replace("-","")==Cert;}}' }
    [BmhPin]::Use($env:BMHDRIVES_CERT)
  }
}
if ($Url -notmatch '^https?://[A-Za-z0-9_.:/\[\]-]+$') { Fail "Set `$env:BMHDRIVES_URL to the BmhDrives address, such as http://192.168.1.10:8097" }
if ($Key -notmatch '^bda_[A-Za-z0-9_-]+$' -and $Enroll -notmatch '^bde_[A-Za-z0-9_-]+$') { Fail "Set `$env:BMHDRIVES_ENROLL to the setup token (copy the whole line from Add Host in BmhDrives)." }
if ($Name -and $Name -notmatch '^[A-Za-z0-9_. -]+$') { Fail 'The name has characters that aren''t allowed.' }
$Url = $Url.TrimEnd('/')
# Reach BmhDrives before installing anything, and explain the usual mistake: "localhost" is this PC.
try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri "$Url/agent/package.json" | Out-Null }
catch {
  if ($Url -match '^https?://(localhost|127\.|\[::1\])') { Fail "Can't reach BmhDrives at $Url. localhost means this PC; use the address of the computer running BmhDrives instead, such as http://192.168.1.10:8097." }
  Fail "Can't reach BmhDrives at $Url. Check the address, that BmhDrives is running, and that its port isn't blocked."
}

function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

$smartctl = 'C:\Program Files\smartmontools\bin\smartctl.exe'
if (-not (Test-Path $smartctl)) {
  Say 'Installing smartmontools'
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail 'Install smartmontools from https://www.smartmontools.org, then run this again.' }
  winget install --id smartmontools.smartmontools -e --silent --accept-package-agreements --accept-source-agreements | Out-Null
  if (-not (Test-Path $smartctl)) { Fail 'smartmontools did not install. Install it from https://www.smartmontools.org, then run this again.' }
}

# node.exe itself, by its full path: the task runs it as SYSTEM, so it must not depend on this
# user's PATH, a version manager's shim or a script wrapper.
# Only from Program Files, which only administrators can change: a node.exe on a user's PATH (a
# version manager, a user install) could be swapped by that user and would then run as SYSTEM.
function Find-Node {
  $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') + '\' }
  $found = @('C:\Program Files\nodejs\node.exe') + @(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
  foreach ($p in $found) {
    if (-not $p -or -not ($roots | Where-Object { $p.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })) { continue }
    if ($p -like '*.exe' -and (Test-Path -LiteralPath $p -PathType Leaf)) {
      # `node --version` needs no quotes: Windows PowerShell drops double quotes from a program's arguments.
      try { if ([string](& $p --version) -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22) { return $p } } catch { }
    }
  }
  return $null
}
Refresh-Path
$node = Find-Node
if (-not $node) {
  Say 'Installing Node.js LTS'
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail 'Install Node.js 22 or newer from https://nodejs.org, then run this again.' }
  winget install --id OpenJS.NodeJS.LTS -e --silent --scope machine --accept-package-agreements --accept-source-agreements | Out-Null
  Refresh-Path
  $node = Find-Node
  if (-not $node) { Fail 'Node.js 22 or newer did not install in Program Files. Install it from https://nodejs.org for all users, then run this again.' }
}
Say "Using Node.js at $node"

Say "Downloading the agent from $Url"
Lock-Folder   # again, right before writing: nothing changed it in between
foreach ($f in 'agent.js', 'collector.js', 'package.json') {
  $target = Join-Path $Dir $f
  # A new file, not an old one written over: an old one could be a link to another user's file.
  Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
  Invoke-WebRequest -UseBasicParsing -Uri "$Url/agent/$f" -OutFile $target
}

# The key is in settings.json: only SYSTEM and administrators can read the folder.
$conf = [ordered]@{ url = $Url; state = "$Dir\state"; smartctl = $smartctl; log_file = $Log }
if ($Key) { $conf.key = $Key }
if ($Enroll) { $conf.enroll = $Enroll }
if ($Pin) { $conf.pin = $Pin }
if ($Name) { $conf.name = $Name }
if ($Updates) { $conf.updates = $Updates }
Remove-Item -LiteralPath $Settings -Force -ErrorAction SilentlyContinue
[IO.File]::WriteAllText($Settings, ($conf | ConvertTo-Json))   # UTF-8 without a byte order mark
Remove-Item -LiteralPath $Cmd -Force -ErrorAction SilentlyContinue
Lock-Folder

# The task runs node.exe directly (no batch file in between), as SYSTEM, at startup, and again after
# it exits (an update finishes by exiting).
$task = 'BmhDrives Agent'
Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$Dir\agent.js`"" -WorkingDirectory $Dir
# At startup, and every minute: a minute's check starts the agent again if it isn't running (after
# an update or a crash; Task Scheduler doesn't restart a program that exits), and does nothing while
# it runs (IgnoreNew).
$trigger = @(
  (New-ScheduledTaskTrigger -AtStartup),
  (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1))
)
$taskSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $taskSettings -User 'SYSTEM' -RunLevel Highest | Out-Null
# An agent still running from before (an older install ran it through cmd.exe) stops first.
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like "*$Dir\agent.js*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
# Only what this start writes counts: a reinstall keeps the old log.
$before = if (Test-Path $Log) { @(Get-Content $Log).Count } else { 0 }
Start-ScheduledTask -TaskName $task
$newLines = { if (Test-Path $Log) { @(Get-Content $Log | Select-Object -Skip $before) } else { @() } }

# Wait until the agent has joined or reported, so a problem shows here instead of a "Done" for an
# agent that isn't reporting. A new machine waits for an admin to approve it in BmhDrives.
Say 'Waiting for the agent to reach BmhDrives'
$state = ''; $told = $false
for ($i = 0; $i -lt 600 -and $state -ne 'joined'; $i++) {
  Start-Sleep -Seconds 1
  $text = (& $newLines) -join "`n"
  if ($text -match 'set up as a new host|reconnected to host|reported \d+ drive') { $state = 'joined' }
  elseif ($text -match 'waiting for approval') {
    $state = 'waiting'
    if (-not $told) { Say "This PC asked to join. Approve `"$env:COMPUTERNAME`" on the Drives page in BmhDrives (waiting up to 10 minutes)."; $told = $true }
  }
  elseif ($i -ge 60 -and $state -ne 'waiting') { break }
}
if ($state -eq 'waiting') {
  Say 'Not approved yet. The agent keeps waiting: this PC joins as soon as you approve it in BmhDrives.'
} elseif ($state -ne 'joined') {
  $info = Get-ScheduledTaskInfo -TaskName $task -ErrorAction SilentlyContinue
  Write-Host ''
  Write-Host "The agent is installed but hasn't reached BmhDrives at $Url yet." -ForegroundColor Yellow
  Write-Host "Task '$task': $((Get-ScheduledTask -TaskName $task).State), last result $($info.LastTaskResult). Node.js: $node"
  $tail = & $newLines | Select-Object -Last 15
  if ($tail) { Write-Host 'The end of its log:'; $tail | ForEach-Object { Write-Host "    $_" } }
  else { Write-Host "It wrote nothing to its log. To see why, run it here:  & '$node' '$Dir\agent.js'" }
  # Fail throws: `exit` would close the window when the script runs through `irm | iex`.
  Fail 'Send the lines above to whoever runs BmhDrives, or check the address and that Windows Firewall lets Node.js connect out.'
} else {
  Say 'Done. The BmhDrives agent is running and this PC is in BmhDrives.'
}
Write-Host "    Log: $Log"
Write-Host "    Remove: the command is under 'Remove the agent from a machine' on BmhDrives' Add Host page."
