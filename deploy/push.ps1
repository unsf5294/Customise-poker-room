# Copies the committed code from this PC to the server and installs it.
# First time:   .\deploy\push.ps1 -Server root@1.2.3.4 -Domain poker.example.com
# Updates:      .\deploy\push.ps1 -Server root@1.2.3.4
# Uses the ssh and scp commands built into Windows 10/11. Only committed files are sent.
# A user other than root (e.g. ubuntu@1.2.3.4 on Tencent Lighthouse) works too: the install runs with sudo.
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$Domain = ""
)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

$dirty = git status --porcelain
if ($dirty) { Write-Warning "You have uncommitted changes; they will NOT be sent." }

$archive = Join-Path $env:TEMP "poker-room.tar.gz"
git archive --format=tar.gz -o $archive HEAD
if ($LASTEXITCODE -ne 0) { throw "git archive failed" }

Write-Host "Uploading to $Server ..."
scp $archive "${Server}:/tmp/poker-room.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "Upload failed" }

$unpack = "mkdir -p /opt/poker-room && tar -xzf /tmp/poker-room.tar.gz -C /opt/poker-room && rm /tmp/poker-room.tar.gz"
$install = if ($Domain) { "bash /opt/poker-room/deploy/setup.sh $Domain" } else { "bash /opt/poker-room/deploy/update.sh" }
$remote = "$unpack && $install"
if ($Server -notmatch '^root@') { $remote = "sudo bash -c '$remote'" }
ssh -t $Server $remote
if ($LASTEXITCODE -ne 0) { throw "Install on the server failed (see the messages above)" }
