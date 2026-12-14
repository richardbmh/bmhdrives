# Installs or updates the BmhDrives agent on Windows 10, 11 and Server 2019 or newer.
# In PowerShell as administrator:
#   $env:BMHDRIVES_URL='https://SERVER:8443'; $env:BMHDRIVES_PIN='sha256//…'; $env:BMHDRIVES_CERT='…'; $env:BMHDRIVES_ENROLL='bde_…'; …; irm https://SERVER:8443/agent/install.ps1 | iex
# (the exact line is on Agents in BmhDrives; use Windows PowerShell). BMHDRIVES_CERT is the SHA-256 of
# BmhDrives' certificate: downloads are accepted only from the server holding it, and the agent then
# checks BMHDRIVES_PIN on every connection. $env:BMHDRIVES_KEY='bda_…' works instead of the setup token.
# It installs smartmontools and Node.js with winget if missing, and runs the agent at startup as the
# scheduled task "BmhDrives Agent" (as SYSTEM, which smartctl needs to read drives).
$ErrorActionPreference = 'Stop'
$Dir = Join-Path $env:ProgramData 'BmhDrives\Agent'
$Cmd = Join-Path $Dir 'run.cmd'

function Say($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "Error: $m" -ForegroundColor Red; throw $m }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Fail 'Open PowerShell as administrator and run this again.' }

$Url = $env:BMHDRIVES_URL; $Key = $env:BMHDRIVES_KEY; $Enroll = $env:BMHDRIVES_ENROLL; $Name = $env:BMHDRIVES_NAME; $Pin = $env:BMHDRIVES_PIN; $Cert = $env:BMHDRIVES_CERT
if (Test-Path $Cmd) {
  # Keep the existing settings on an update.
  $old = Get-Content $Cmd
  # A setting that isn't there gives $null (indexing a missing match would throw).
  $get = { param($n) $m = $old | Select-String "^set `"$n=(.*)`"$" | Select-Object -First 1; if ($m) { $m.Matches[0].Groups[1].Value } else { $null } }
  if (-not $Url) { $Url = & $get 'BMHDRIVES_URL' }
  if (-not $Key -and -not $Enroll) { $Key = & $get 'BMHDRIVES_KEY'; $Enroll = & $get 'BMHDRIVES_ENROLL' }
  if (-not $Name) { $Name = & $get 'BMHDRIVES_NAME' }
  if (-not $Pin -and -not $env:BMHDRIVES_URL) { $Pin = & $get 'BMHDRIVES_PIN' }
}
if ($Pin) {
  if ($Pin -notmatch '^sha256//[A-Za-z0-9+/]{43}=$') { Fail 'BMHDRIVES_PIN isn''t a valid pin. Copy the whole line again from Agents in BmhDrives.' }
  if ($Cert -and $Cert -notmatch '^[A-Fa-f0-9]{64}$') { Fail 'BMHDRIVES_CERT isn''t valid. Copy the whole line again from Agents in BmhDrives.' }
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
if ($Key -notmatch '^bda_[A-Za-z0-9_-]+$' -and $Enroll -notmatch '^bde_[A-Za-z0-9_-]+$') { Fail "Set `$env:BMHDRIVES_ENROLL to the setup token (copy the whole line from Add Agent in BmhDrives)." }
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
  if (-not (Test-Path $smartctl)) { Fail 'smartmontools didn’t install. Install it from https://www.smartmontools.org, then run this again.' }
}

Refresh-Path
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
$ok = $false
if ($node) { $ok = [int](& $node -p 'process.versions.node.split(".")[0]') -ge 22 }
if (-not $ok) {
  Say 'Installing Node.js LTS'
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail 'Install Node.js 22 or newer from https://nodejs.org, then run this again.' }
  winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements | Out-Null
  Refresh-Path
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
  if (-not (Test-Path $node)) { Fail 'Node.js didn’t install. Install Node.js 22 or newer from https://nodejs.org, then run this again.' }
}

Say "Downloading the agent from $Url"
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
foreach ($f in 'agent.js', 'collector.js', 'package.json') {
  Invoke-WebRequest -UseBasicParsing -Uri "$Url/agent/$f" -OutFile (Join-Path $Dir $f)
}

# The key is in run.cmd: only SYSTEM and administrators can read the folder.
$lines = @('@echo off', "set `"BMHDRIVES_URL=$Url`"", "set `"BMHDRIVES_STATE=$Dir\state`"", "set `"SMARTCTL=$smartctl`"")
if ($Key) { $lines += "set `"BMHDRIVES_KEY=$Key`"" }
if ($Enroll) { $lines += "set `"BMHDRIVES_ENROLL=$Enroll`"" }
if ($Pin) { $lines += "set `"BMHDRIVES_PIN=$Pin`"" }
if ($Name) { $lines += "set `"BMHDRIVES_NAME=$Name`"" }
$lines += "`"$node`" `"$Dir\agent.js`" >> `"$Dir\agent.log`" 2>&1"
$lines | Set-Content -Encoding ASCII $Cmd
icacls $Dir /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'Administrators:(OI)(CI)F' | Out-Null

$task = 'BmhDrives Agent'
Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Cmd`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest | Out-Null
Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
# Only what this start writes counts: a reinstall keeps the old log and key.
$log = Join-Path $Dir 'agent.log'
$before = if (Test-Path $log) { @(Get-Content $log).Count } else { 0 }
Start-ScheduledTask -TaskName $task

# Wait until the agent logs that it has joined BmhDrives or reported, so a problem shows here
# instead of a "Done" for an agent that isn't reporting.
Say 'Waiting for the agent to reach BmhDrives'
$joined = $false
for ($i = 0; $i -lt 60 -and -not $joined; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path $log) { $joined = [bool](Get-Content $log | Select-Object -Skip $before | Select-String -Pattern 'set up as a new host|reconnected to host|reported \d+ drive' -Quiet) }
}
if (-not $joined) {
  $info = Get-ScheduledTaskInfo -TaskName $task -ErrorAction SilentlyContinue
  Write-Host ''
  Write-Host "The agent is installed but hasn't reached BmhDrives at $Url yet." -ForegroundColor Yellow
  Write-Host "Task 'BmhDrives Agent': $((Get-ScheduledTask -TaskName $task).State), last result $($info.LastTaskResult)."
  if (Test-Path $log) { Write-Host 'The end of its log:'; Get-Content $log | Select-Object -Skip $before | Select-Object -Last 15 | ForEach-Object { Write-Host "    $_" } }
  else { Write-Host "It hasn't written a log yet. Node.js: $node" }
  # Fail throws: `exit` would close the window when the script runs through `irm | iex`.
  Fail 'Send the lines above to whoever runs BmhDrives, or check the address and that Windows Firewall lets Node.js connect out.'
}
Say "Done. The BmhDrives agent is running; this PC shows as Reporting in BmhDrives within a minute."
Write-Host "    Log: $Dir\agent.log"
Write-Host "    Remove: the command is under 'Remove the agent from a machine' on BmhDrives' Add Agent page."
