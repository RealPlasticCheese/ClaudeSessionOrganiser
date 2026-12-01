[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$')]
    [string] $Version,

    [string] $OutputDirectory = (Join-Path $PSScriptRoot '..\artifacts\packages'),

    [string] $InnoSetupCompiler
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$repository = Split-Path -Parent $PSScriptRoot
$outputPath = [System.IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\')
$sourcePath = Join-Path $repository 'CSO'
if ($outputPath -eq $sourcePath -or $outputPath.StartsWith("$sourcePath\", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose an output directory outside CSO.'
}
$output = [System.IO.Directory]::CreateDirectory($outputPath).FullName

if (!$InnoSetupCompiler) {
    $InnoSetupCompiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
}
if (!$InnoSetupCompiler) {
    $programFolders = @(
        [Environment]::GetFolderPath('ProgramFilesX86')
        [Environment]::GetFolderPath('ProgramFiles')
        (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs')
    )
    $InnoSetupCompiler = $programFolders |
        ForEach-Object { Join-Path $_ 'Inno Setup 6\ISCC.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
}
if (!$InnoSetupCompiler) {
    throw 'Install Inno Setup 6 or pass -InnoSetupCompiler with the path to ISCC.exe.'
}
$InnoSetupCompiler = (Get-Item -LiteralPath $InnoSetupCompiler).FullName

$artifactRoot = [System.IO.Directory]::CreateDirectory((Join-Path $repository 'artifacts')).FullName
$buildName = 'windows-build-' + [Guid]::NewGuid().ToString('N')
$scratch = [System.IO.Directory]::CreateDirectory((Join-Path $artifactRoot $buildName))
try {
    # Several tests locate fixtures relative to the standard bin directory.
    # The staged copy preserves that layout for both testing and publishing.
    $source = Join-Path $scratch.FullName 'source'
    $projectFiles = git -C $repository -c core.quotepath=false ls-files -- 'CSO/'
    foreach ($file in $projectFiles) {
        $target = Join-Path $source ($file.Substring('CSO/'.Length))
        [System.IO.Directory]::CreateDirectory((Split-Path -Parent $target)) | Out-Null
        Copy-Item -LiteralPath (Join-Path $repository $file) -Destination $target
    }

    $publish = Join-Path $scratch.FullName 'publish'
    $liveTranscripts = $env:CSO_LIVE_TRANSCRIPTS
    $liveStore = $env:CSO_LIVE_STORE
    Push-Location -LiteralPath $source
    try {
        $env:CSO_LIVE_TRANSCRIPTS = ''
        $env:CSO_LIVE_STORE = ''
        dotnet test --project Tests/SessionOrganiser.Tests.csproj --configuration Release

        $publishOptions = @(
            'publish', 'SessionOrganiser.csproj'
            '--configuration', 'Release'
            '--runtime', 'win-x64'
            '--self-contained', 'true'
            '--output', $publish
            '-p:PublishSingleFile=true'
            '-p:IncludeNativeLibrariesForSelfExtract=true'
            '-p:DebugType=None'
            '-p:DebugSymbols=false'
            "-p:Version=$Version"
        )
        dotnet @publishOptions
    }
    finally {
        $env:CSO_LIVE_TRANSCRIPTS = $liveTranscripts
        $env:CSO_LIVE_STORE = $liveStore
        Pop-Location
    }

    foreach ($file in @('SessionOrganiser.exe', 'wwwroot\index.html', 'wwwroot\docs\README.md')) {
        if (!(Test-Path -LiteralPath (Join-Path $publish $file) -PathType Leaf)) {
            throw "Publish output is missing $file."
        }
    }
    Copy-Item -LiteralPath (Join-Path $repository 'LICENSE') -Destination $publish

    $name = "ClaudeSessionOrganiser-$Version-win-x64"
    $zip = Join-Path $scratch.FullName "$name.zip"
    [System.IO.Compression.ZipFile]::CreateFromDirectory($publish, $zip)

    $installer = Join-Path $repository 'packaging\ClaudeSessionOrganiser.iss'
    $icon = Join-Path $source 'app.ico'
    & $InnoSetupCompiler "/DPackageVersion=$Version" "/DPackageOutput=$($scratch.FullName)" "/DPublishDirectory=$publish" "/DSetupIcon=$icon" $installer

    Copy-Item -LiteralPath $zip, (Join-Path $scratch.FullName "$name-setup.exe") -Destination $output
    Get-Item -LiteralPath (Join-Path $output "$name.zip"), (Join-Path $output "$name-setup.exe")
}
finally {
    $scratchPath = $scratch.FullName
    if ($scratchPath.StartsWith("$artifactRoot\", [StringComparison]::OrdinalIgnoreCase) -and $scratch.Name -eq $buildName) {
        Remove-Item -LiteralPath $scratchPath -Recurse -Force
    }
}
