param(
  [Parameter(Mandatory = $false)]
  [ValidateSet("CLOCK_IN", "CLOCK_OUT", "BREAK_START", "RESUME", "RESET")]
  [string]$Event,

  [double]$RegularHours = 0,
  [double]$OvertimeHours = 0,
  [int]$BreakMinutes = 0,
  [int]$GoalHours = 8,
  [string]$BarAddr = "http://10.0.4.20",
  [switch]$ClearHistory,
  [switch]$Status
)

$base = $BarAddr.TrimEnd("/")

if ($ClearHistory) {
  Invoke-RestMethod -Method Delete -Uri "$base/api/storage/remove?path=/ext/timecard_history.csv" -ErrorAction SilentlyContinue | Out-Null
  $header = "timestamp,event,regular_hours,overtime_hours,break_minutes,goal_hours`n"
  Invoke-RestMethod -Method Post -Uri "$base/api/storage/write?path=/ext/timecard_history.csv&append=0" -ContentType "application/octet-stream" -Body $header | Out-Null
  Write-Host "Cleared /ext/timecard_history.csv."
}

if ($Event) {
  $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

  if ($Event -ne "RESET") {
    $regStr = "{0:N2}" -f $RegularHours
    $otStr = "{0:N2}" -f $OvertimeHours
    $line = "$stamp,$Event,$regStr,$otStr,$BreakMinutes,$GoalHours`n"
    Invoke-RestMethod -Method Post -Uri "$base/api/storage/write?path=/ext/timecard_history.csv&append=1" -ContentType "application/octet-stream" -Body $line | Out-Null
    Write-Host "Logged row: $line" -NoNewline
  }

  $cmdPayload = @{ action = $Event; ts = $stamp } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -Uri "$base/api/storage/write?path=/ext/timecard_cmd.json&append=0" -ContentType "application/octet-stream" -Body $cmdPayload | Out-Null
  Write-Host "Sent command to bar: $Event"
}

if ($Status -or (-not $ClearHistory -and -not $Event)) {
  try {
    $csvText = Invoke-RestMethod -Uri "$base/api/storage/read?path=/ext/timecard_history.csv"
    $lines = ($csvText -split "`r?`n") | Where-Object { $_.Trim() -ne "" }
    if ($lines.Count -gt 1) {
      $lines | ConvertFrom-Csv | Select-Object -Last 10 | Format-Table -AutoSize
    } else {
      Write-Host "History log has no punch rows yet."
    }
  } catch {
    Write-Host "No history file found at /ext/timecard_history.csv yet."
  }
}