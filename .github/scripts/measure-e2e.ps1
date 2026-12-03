param([Parameter(Mandatory)][scriptblock]$Run)

# The test and readiness checks run unmodified. Keep timestamped samples even
# if Playwright exits before it can start a worker.
$started = Get-Date
$monitor = Start-Job -ScriptBlock {
    $settings = Get-NetTCPSetting -SettingName Internet
    $first = $settings.DynamicPortRangeStartPort
    $capacity = $settings.DynamicPortRangeNumberOfPorts
    while ($true) {
        $tcp = Get-NetTCPConnection | Where-Object { $_.LocalAddress -notmatch ':' }
        $dynamic = @($tcp | Where-Object { $_.LocalPort -ge $first -and $_.LocalPort -lt ($first + $capacity) })
        $loop = @($dynamic | Where-Object RemoteAddress -eq '127.0.0.1')
        $ports = @($dynamic.LocalPort | Sort-Object -Unique)
        $wait = @($tcp | Where-Object State -eq TimeWait)
        $peers = $loop | Group-Object RemotePort,State | Sort-Object Count -Descending | Select-Object -First 6
        $groups = $loop | Where-Object OwningProcess -gt 0 | Group-Object OwningProcess,RemotePort | Sort-Object Count -Descending | Select-Object -First 4
        $owners = foreach ($group in $groups) {
            $socket = $group.Group[0]
            $process = Get-Process -Id $socket.OwningProcess -ErrorAction SilentlyContinue
            "$($process.ProcessName)($($socket.OwningProcess))->$($socket.RemotePort)=$($group.Count)"
        }
        $counts = $peers | ForEach-Object { "$($_.Name)=$($_.Count)" }
        "$(Get-Date -Format o) IPv4 TIME_WAIT=$($wait.Count) dynamic=$($ports.Count)/$capacity first=$first loopback=[$($counts -join '; ')] owners=[$($owners -join '; ')]"
        Start-Sleep -Seconds 15
    }
}
try {
    & $Run
    $result = $LASTEXITCODE
} finally {
    Stop-Job $monitor
    Receive-Job $monitor -ErrorAction Continue
    Remove-Job $monitor
}
if ($result -ne 0) {
    # Port allocation failures can occur between samples. These System events
    # survive through the rest of the suite, even after the port is released.
    try {
        $filter = @{ LogName = 'System'; Id = 4227, 4231; StartTime = $started }
        $events = @(Get-WinEvent -FilterHashtable $filter -ErrorAction Stop |
            Where-Object ProviderName -Match 'tcpip')
        "TCP port allocation events during suite: $($events.Count)"
        $events | Select-Object TimeCreated, ProviderName, Id | Out-Host
    } catch {
        if ($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*') {
            'TCP port allocation events during suite: 0'
        } else {
            Write-Warning "Could not read TCP port allocation events: $($_.FullyQualifiedErrorId)"
        }
    }
}
exit $result
