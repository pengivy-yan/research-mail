param([ValidateSet('Setup','Read','SelfTest')][string]$Mode)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# Call Windows DPAPI directly; do not autoload Microsoft.PowerShell.Security.
Add-Type -AssemblyName System.Security
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser

function Protect-Code([Security.SecureString]$value) {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
    $raw = $null
    try {
        $raw = [byte[]]::new([Runtime.InteropServices.Marshal]::ReadInt32($ptr, -4))
        [Runtime.InteropServices.Marshal]::Copy($ptr, $raw, 0, $raw.Length)
        $sealed = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, $scope)
        return [BitConverter]::ToString($sealed).Replace('-', '').ToLowerInvariant()
    } finally {
        if ($null -ne $raw) { [Array]::Clear($raw, 0, $raw.Length) }
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    }
}

function Unprotect-Code([string]$value) {
    if ($value -notmatch '\A(?:[0-9a-f]{2}){1,8192}\z') { throw 'Invalid credential format.' }
    $sealed = [byte[]]::new($value.Length / 2)
    for ($i = 0; $i -lt $sealed.Length; $i++) {
        $sealed[$i] = [Convert]::ToByte($value.Substring($i * 2, 2), 16)
    }
    $raw = [System.Security.Cryptography.ProtectedData]::Unprotect($sealed, $null, $scope)
    try {
        return [Text.Encoding]::Unicode.GetString($raw)
    } finally {
        [Array]::Clear($raw, 0, $raw.Length)
    }
}

if ($Mode -eq 'SelfTest') {
    $dummy = [Guid]::NewGuid().ToString()
    $sample = [Security.SecureString]::new()
    try {
        foreach ($ch in $dummy.ToCharArray()) { $sample.AppendChar($ch) }
        $encrypted = Protect-Code $sample
        if (!$encrypted -or $encrypted -eq $dummy -or (Unprotect-Code $encrypted) -cne $dummy) {
            throw 'Credential encryption self-test failed.'
        }
        [Console]::WriteLine('DPAPI self-test OK (synthetic credential, no account file accessed).')
        exit 0
    } finally { $sample.Dispose() }
}

$file = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ResearchMail\Phase0\account.json'
if ($Mode -eq 'Setup') {
    $email = (Read-Host '163 email address').Trim()
    if ($email -notmatch '^[A-Z0-9][A-Z0-9._+-]*@163\.com$') { throw 'Enter a valid @163.com address.' }
    if ((Test-Path -LiteralPath $file) -and ((Read-Host 'Replace saved credential? Type YES') -cne 'YES')) { exit 1 }
    $secret = Read-Host '163 client authorization code (hidden)' -AsSecureString
    try {
        if ($secret.Length -eq 0) { throw 'Authorization code is empty.' }
        $encrypted = Protect-Code $secret
        $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
        $tmp = Join-Path ([IO.Path]::GetDirectoryName($file)) (([guid]::NewGuid().ToString()) + '.tmp')
        try {
            [IO.File]::WriteAllText($tmp, (@{ email = $email; encrypted = $encrypted } | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
            if ([IO.File]::Exists($file)) { [IO.File]::Replace($tmp, $file, $null) } else { [IO.File]::Move($tmp, $file) }
        } finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }
        Write-Output 'Saved for this Windows user (DPAPI). Not yet verified.'
    } finally { $secret.Dispose() }
} else {
    if (!(Test-Path -LiteralPath $file)) { exit 3 }
    $account = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
    $result = @{ email = $account.email; secret = (Unprotect-Code $account.encrypted) }
    [Console]::Write(($result | ConvertTo-Json -Compress))
}
