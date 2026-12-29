$ErrorActionPreference = 'Stop'
$testScript = Join-Path $PSScriptRoot 'test_dispatch_packet_123.test.js'
& node $testScript
if ($LASTEXITCODE -ne 0) { throw 'Dispatch packet compatibility check failed' }
