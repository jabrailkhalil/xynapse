# Only report descendants of the disposable editor process started by simple.ps1.
param([Parameter(Mandatory)][int]$RootPid)
$ErrorActionPreference = 'Stop'
$instances = @(Get-Process -Name XynapseLight -ErrorAction Stop)
$ids = [Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($RootPid)
do {
    $before = $ids.Count
    foreach ($instance in $instances) {
        if ($instance.Parent -and $ids.Contains($instance.Parent.Id)) { [void]$ids.Add($instance.Id) }
    }
} while ($ids.Count -gt $before)
$mine = @($instances | Where-Object { $ids.Contains($_.Id) })
if ($mine.Count -lt 3) { throw 'Incomplete editor process tree.' }
[ordered]@{
    processes = $mine.Count
    privateMiB = [Math]::Round(($mine | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB, 1)
    workingSetMiB = [Math]::Round(($mine | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1)
} | ConvertTo-Json -Compress
