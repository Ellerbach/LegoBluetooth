[CmdletBinding()]
param(
    [string]$RepositoryRoot = (Join-Path $PSScriptRoot '..\..')
)

$ErrorActionPreference = 'Stop'
$latestVersions = @{}
$projects = @(Get-ChildItem $RepositoryRoot -Filter '*.nfproj' -Recurse -File)
if ($projects.Count -eq 0) {
    throw "No nanoFramework projects found in $RepositoryRoot."
}

foreach ($project in $projects) {
    $configPath = Join-Path $project.DirectoryName 'packages.config'
    $configText = [System.IO.File]::ReadAllText($configPath)
    $projectText = [System.IO.File]::ReadAllText($project.FullName)
    [xml]$config = $configText
    $changed = $false

    $targetCoreVersion = [string](($config.packages.package | Where-Object { $_.id -eq 'nanoFramework.CoreLibrary' } | Select-Object -First 1).version)
    $corePackage = $config.packages.package | Where-Object { $_.id -eq 'nanoFramework.CoreLibrary' } | Select-Object -First 1
    if ($corePackage) {
        $coreId = [string]$corePackage.id
        if (-not $latestVersions.ContainsKey($coreId)) {
            $uri = "https://api.nuget.org/v3-flatcontainer/$($coreId.ToLowerInvariant())/index.json"
            $response = Invoke-RestMethod -Uri $uri
            $latestVersions[$coreId] = @($response.versions | Where-Object { $_ -notmatch '-' })
        }
        $coreOldVersion = [string]$corePackage.version
        $coreNewVersion = $latestVersions[$coreId][-1]
        if ([version]$coreNewVersion -gt [version]$coreOldVersion) { $targetCoreVersion = $coreNewVersion }
    }

    foreach ($package in $config.packages.package) {
        $id = [string]$package.id
        $oldVersion = [string]$package.version
        if (-not $latestVersions.ContainsKey($id)) {
            $uri = "https://api.nuget.org/v3-flatcontainer/$($id.ToLowerInvariant())/index.json"
            $response = Invoke-RestMethod -Uri $uri
            $stableVersions = @($response.versions | Where-Object { $_ -notmatch '-' })
            if ($stableVersions.Count -eq 0) {
                throw "No stable NuGet versions found for $id."
            }
            $latestVersions[$id] = $stableVersions
        }

        $versions = $latestVersions[$id]
        if ($id -eq 'nanoFramework.Runtime.Events' -and $targetCoreVersion -and ([version]$targetCoreVersion).Major -lt 2) {
            $versions = @($versions | Where-Object { ([version]$_).Major -lt 2 })
            if ($versions.Count -eq 0) {
                throw "No compatible 1.x version found for $id."
            }
        }
        $newVersion = $versions[-1]
        if ([version]$newVersion -le [version]$oldVersion) {
            continue
        }

        $oldPath = "packages\$id.$oldVersion\"
        if (-not $projectText.Contains($oldPath)) {
            throw "Cannot find reference path for $id $oldVersion in $($project.FullName)."
        }
        $projectText = $projectText.Replace($oldPath, "packages\$id.$newVersion\")
        $pattern = '(<package\s+id="' + [regex]::Escape($id) + '"\s+version=")' + [regex]::Escape($oldVersion) + '"'
        $configText = [regex]::Replace($configText, $pattern, '${1}' + $newVersion + '"')
        Write-Host "$($project.BaseName): $id $oldVersion -> $newVersion"
        $changed = $true
    }

    if ($changed) {
        $encoding = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($configPath, $configText, $encoding)
        [System.IO.File]::WriteAllText($project.FullName, $projectText, $encoding)
    }
}
