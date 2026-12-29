$ErrorActionPreference = 'Stop'
$testScript = Join-Path $PSScriptRoot 'test_topic_reconcile.test.js'
& node $testScript
if ($LASTEXITCODE -ne 0) { throw 'Topic compatibility check failed' }
