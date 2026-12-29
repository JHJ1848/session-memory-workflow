$ErrorActionPreference = 'Stop'
$testScript = Join-Path $PSScriptRoot 'test_session_scanner.test.js'
& node $testScript
if ($LASTEXITCODE -ne 0) { throw 'Session scanner compatibility check failed' }
