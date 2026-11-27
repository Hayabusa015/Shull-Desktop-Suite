# Signs one file (the app or its installer) with the code-signing certificate held in the
# repository secrets WINDOWS_CERT_PFX (base64 of the .pfx) and WINDOWS_CERT_PASSWORD.
# Tauri calls this through bundle.windows.signCommand, set by windows.yml only when the secret
# exists, so builds stay unsigned (and still work) until a certificate is bought (ADR-0019).
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'
if (-not $env:WINDOWS_CERT_PFX) { throw "WINDOWS_CERT_PFX is not set" }
$pfx = Join-Path $env:RUNNER_TEMP "signing.pfx"
try {
  [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:WINDOWS_CERT_PFX))
  $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter signtool.exe |
    Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $signtool) { throw "signtool.exe not found (Windows SDK)" }
  & $signtool.FullName sign /f $pfx /p $env:WINDOWS_CERT_PASSWORD /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /d "Shull File Butler" $File
  if ($LASTEXITCODE -ne 0) { throw "signtool failed ($LASTEXITCODE) for $File" }
  & $signtool.FullName verify /pa $File | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "signature did not verify for $File" }
} finally {
  Remove-Item $pfx -Force -ErrorAction SilentlyContinue
}
