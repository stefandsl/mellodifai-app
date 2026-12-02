param([Parameter(Mandatory=$true)]$Config)

# Keep the owner's provider and database environment out of account processes.
if ($Config.account) {
  $keep = @('SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','COMPUTERNAME','TEMP','TMP','TMPDIR','MELLODIFAI_ROOT','HOST','npm_config_cache','npm_config_store_dir')
  foreach ($name in [Environment]::GetEnvironmentVariables().Keys) {
    if ($keep -notcontains $name) { [Environment]::SetEnvironmentVariable($name, $null) }
  }
}
if ($Config.publicSiteFile) { $env:MDF_PUBLIC_SITE_FILE = $Config.publicSiteFile }
if ($Config.trustedProxy) { $env:MELLODIFAI_TRUSTED_PROXY = $Config.trustedProxy }
if ($Config.ownerEmail) { $env:MELLODIFAI_OWNER_EMAIL = $Config.ownerEmail }
