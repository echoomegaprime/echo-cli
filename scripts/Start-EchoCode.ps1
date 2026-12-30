# PowerShell 7 on QUENCH. Only the pinned, loopback-only FORGE model is forwarded.
[CmdletBinding()]
param(
  [string] $Workspace = (Get-Location).Path,
  [string] $StateDir = 'E:\ECHO_RUNTIME\quench\echo-code\sessions',
  [ValidateSet('plan','manual','auto','bypass-permissions','echo-autopilot')]
  [string] $Mode = 'plan',
  [ValidateSet(11501,11502)] [int] $LocalPort = 11501,
  [switch] $WorkPlans,
  [switch] $Check
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'This launcher requires Windows PowerShell 7 and Windows OpenSSH.' }
$ssh = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$entry = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\dist\code-main.js')).Path
$root = (Resolve-Path -LiteralPath $Workspace).Path
if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw 'Choose a workspace directory.' }
$endpoint = "http://127.0.0.1:$LocalPort"
$model = 'huihui_ai/Qwen3.8-abliterated:27b'
$arguments = @('-N','-T','-a','-x','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
  '-o','ConnectTimeout=6','-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=15',
  '-o','ServerAliveCountMax=2','-L',("127.0.0.1:" + $LocalPort + ":127.0.0.1:11501"),'forge')
$forward = Start-Process -FilePath $ssh -ArgumentList $arguments -WindowStyle Hidden -PassThru
try {
  $ready = $false
  for ($i=0; $i -lt 35; $i++) {
    Start-Sleep -Milliseconds 250
    if ($forward.HasExited) { throw "FORGE connection refused or loopback port $LocalPort is in use." }
    # Do not send a prompt to another local listener, even if it reports the same model.
    $listener = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort $LocalPort -ErrorAction SilentlyContinue
    if ($listener -and $listener.OwningProcess -eq $forward.Id) { $ready = $true; break }
  }
  if (-not $ready) { throw 'The local FORGE connection did not become ready.' }
  $health = Invoke-RestMethod -Uri "$endpoint/health" -NoProxy -MaximumRedirection 0 -TimeoutSec 7
  if ($forward.HasExited -or $health.ok -ne $true -or $health.pinned_model -cne $model) {
    throw 'The requested FORGE 27B model was not confirmed.'
  }
  if ($Check) {
    Write-Output "FORGE verified $model"
    & $node $entry desk --forge-sdk nexus
  } else {
    $initial = @()
    if ($WorkPlans) { $initial += '--work-plans' }
    & $node $entry chat --workspace $root --state-dir $StateDir --forge-sdk --echo-tools --model $model --endpoint $endpoint --mode $Mode @initial
  }
  if ($LASTEXITCODE -ne 0) { throw "Echo Code exited with status $LASTEXITCODE." }
} finally {
  if (!$forward.HasExited) { $forward.Kill(); $null = $forward.WaitForExit(3000) }
  $forward.Dispose()
}
