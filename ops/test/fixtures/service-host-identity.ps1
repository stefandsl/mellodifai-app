param([string]$HostScript, [string]$ComputerNameCase)
$ErrorActionPreference = 'Stop'
if ($ComputerNameCase -eq 'missing') { Remove-Item Env:COMPUTERNAME -ErrorAction SilentlyContinue }
else { $env:COMPUTERNAME = 'wrong.test.invalid' }

function Get-LocalUser { $true }
function Import-Clixml { @{ UserName = [Environment]::MachineName + '\mdf-web' } }
# Intercept the host at the Windows logon boundary without creating a child.
function Add-Type {}
class ServiceProcess {
  static [string] CurrentIdentity() { return 'supervisor' }
  static [void] CreateSuspended($exe, $arguments, $cwd, $stdout, $stderr, $user, $domain, $password) {
    if ($user -ne 'mdf-web' -or $domain -ine [Environment]::MachineName) { throw 'Incorrect logon identity' }
    [Console]::WriteLine('logon verified')
    [Environment]::Exit(0)
  }
}

$manifest = [IO.Path]::GetTempFileName()
@{ root = $env:TEMP; state = "$manifest.state"; command = 'cmd.exe'; account = 'mdf-web' } |
  ConvertTo-Json | Set-Content -LiteralPath $manifest
& (Join-Path $PSScriptRoot "../../$HostScript") -Manifest $manifest
