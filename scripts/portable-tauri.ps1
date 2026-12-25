$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$bundle = "dist/tauri"
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$zip = "dist/Chess-Mentor-Tauri-$version-win64.zip"
New-Item -ItemType Directory -Force -Path $bundle | Out-Null
foreach ($exe in "chess-mentor.exe", "chess-mentor-mcp.exe") {
    Copy-Item -LiteralPath "src-tauri/target/release/$exe" -Destination $bundle
}
Copy-Item -LiteralPath "dist/notices" -Destination $bundle -Recurse -Force
Compress-Archive -LiteralPath "$bundle/chess-mentor.exe","$bundle/chess-mentor-mcp.exe","$bundle/notices" -DestinationPath $zip -Force
Get-Item -LiteralPath "$bundle/chess-mentor.exe","$bundle/chess-mentor-mcp.exe",$zip | Select-Object Name,Length
