param(
  [ValidateSet('install', 'start', 'stop', 'status', 'uninstall', 'run')]
  [string]$Command = 'status'
)

$ErrorActionPreference = 'Stop'
$taskName = 'DevRadar Local Service'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$serviceRoot = Join-Path $env:LOCALAPPDATA 'DevRadar\service'
$logPath = Join-Path $serviceRoot 'service.log'

function Get-DevRadarProcesses {
  $escapedRoot = [regex]::Escape($projectRoot)
  Get-CimInstance Win32_Process | Where-Object {
    $_.CommandLine -match $escapedRoot -and $_.Name -match '^(node|pnpm|cmd|powershell)(\.exe)?$'
  }
}

function Stop-DevRadarProcesses {
  $processes = @(Get-DevRadarProcesses | Where-Object ProcessId -ne $PID | Sort-Object CreationDate -Descending)
  foreach ($process in $processes) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

function Write-ServiceLog([string]$Message) {
  "[$(Get-Date -Format o)] $Message" | Out-File -FilePath $logPath -Append -Encoding utf8
}

function Stop-ProcessTree($Process) {
  if (-not $Process -or $Process.HasExited) { return }
  & taskkill.exe /PID $Process.Id /T /F 2>&1 | Out-Null
}

function Start-Component([string]$Name, [string]$Filter, [string]$HealthUrl) {
  $pnpm = (Get-Command pnpm.cmd).Source
  $stdoutPath = Join-Path $serviceRoot "$Name.out.log"
  $stderrPath = Join-Path $serviceRoot "$Name.error.log"
  $process = Start-Process `
    -FilePath $pnpm `
    -ArgumentList @('--filter', $Filter, 'dev') `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $stdoutPath `
    -RedirectStandardError $stderrPath `
    -PassThru
  Write-ServiceLog "Started $Name (PID $($process.Id))."
  return [pscustomobject]@{
    Name = $Name
    Filter = $Filter
    HealthUrl = $HealthUrl
    Process = $process
    StartedAt = Get-Date
    FailureCount = 0
  }
}

function Test-Component([string]$HealthUrl) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $HealthUrl -TimeoutSec 3
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Start-DevRadarTask {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) {
    throw "DevRadar service is not installed. Run 'pnpm service:install' first."
  }
  Start-ScheduledTask -TaskName $taskName
}

switch ($Command) {
  'install' {
    New-Item -ItemType Directory -Force -Path $serviceRoot | Out-Null
    $powershell = (Get-Command powershell.exe).Source
    $arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" run"
    $action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $projectRoot
    $userId = "$env:USERDOMAIN\$env:USERNAME"
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
    $principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet `
      -MultipleInstances IgnoreNew `
      -RestartCount 10 `
      -RestartInterval (New-TimeSpan -Minutes 1) `
      -ExecutionTimeLimit ([TimeSpan]::Zero) `
      -StartWhenAvailable `
      -AllowStartIfOnBatteries `
      -DontStopIfGoingOnBatteries

    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Start-DevRadarTask
    Write-Output "DevRadar service installed and started. Log: $logPath"
  }
  'start' {
    Start-DevRadarTask
    Write-Output 'DevRadar service start requested.'
  }
  'stop' {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
    Stop-DevRadarProcesses
    Write-Output 'DevRadar service stopped.'
  }
  'status' {
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if (-not $task) {
      Write-Output 'DevRadar service is not installed.'
      exit 1
    }
    $info = Get-ScheduledTaskInfo -TaskName $taskName
    $agentReady = $null -ne (Get-NetTCPConnection -State Listen -LocalPort 47831 -ErrorAction SilentlyContinue)
    $dashboardReady = $null -ne (Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue)
    Write-Output "Task: $($task.State) | agent: $agentReady | dashboard: $dashboardReady | last result: $($info.LastTaskResult)"
  }
  'uninstall' {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
    Stop-DevRadarProcesses
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output 'DevRadar service uninstalled.'
  }
  'run' {
    New-Item -ItemType Directory -Force -Path $serviceRoot | Out-Null
    Write-ServiceLog "Supervisor starting from $projectRoot."
    $components = @(
      Start-Component 'agent' '@dev-radar/agent' 'http://127.0.0.1:47831/health'
      Start-Component 'dashboard' '@dev-radar/dashboard' 'http://localhost:3000/'
    )

    try {
      while ($true) {
        Start-Sleep -Seconds 5
        foreach ($component in $components) {
          $restart = $component.Process.HasExited
          if (-not $restart -and ((Get-Date) - $component.StartedAt).TotalSeconds -ge 15) {
            if (Test-Component $component.HealthUrl) {
              $component.FailureCount = 0
            } else {
              $component.FailureCount++
              $restart = $component.FailureCount -ge 3
            }
          }

          if ($restart) {
            Write-ServiceLog "$($component.Name) stopped responding; restarting."
            Stop-ProcessTree $component.Process
            $replacement = Start-Component $component.Name $component.Filter $component.HealthUrl
            $component.Process = $replacement.Process
            $component.StartedAt = $replacement.StartedAt
            $component.FailureCount = 0
          }
        }
      }
    } finally {
      foreach ($component in $components) { Stop-ProcessTree $component.Process }
      Write-ServiceLog 'Supervisor stopped.'
    }
  }
}
