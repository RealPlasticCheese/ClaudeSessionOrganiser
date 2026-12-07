#Requires -Version 7.4

<#
.SYNOPSIS
Imports a complete CSO source archive and opens a GitHub pull request.

.DESCRIPTION
Requires Git, 7-Zip, and an authenticated GitHub CLI. Accepts a ZIP or 7z
archive with a single CSO source tree, with or without an enclosing folder.
Creates a worktree under artifacts and replaces its CSO directory. Files
omitted from the archive are removed. The current checkout is untouched.

.PARAMETER ArchivePath
Path to the full CSO source archive. At the prompt, you can paste the path
with or without surrounding quotes.

.PARAMETER BranchName
Name of a new local and remote branch.

.PARAMETER CommitMessage
Git commit message. The PR uses the commit subject as its title and the
commit body, when supplied, as its description.

.EXAMPLE
.\scripts\Update-Cso.ps1 -ArchivePath 'C:\Downloads\CSO.7z' -BranchName 'codex/cso-import' -CommitMessage 'Import updated CSO source'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrWhiteSpace()]
    [string] $ArchivePath,

    [Parameter(Mandatory)]
    [ValidateNotNullOrWhiteSpace()]
    [string] $BranchName,

    [Parameter(Mandatory)]
    [ValidateNotNullOrWhiteSpace()]
    [string] $CommitMessage
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

# PowerShell keeps the surrounding quotes in strings entered at the prompt.
if ($ArchivePath -match '^(?<quote>["''])(?<path>.+)\k<quote>$') {
    $ArchivePath = $Matches.path
}

$archive = Get-Item -LiteralPath $ArchivePath -Force
if ($archive -isnot [System.IO.FileInfo] -or $archive.Extension -notin '.zip', '.7z') {
    throw 'Pass the path to a .zip or .7z file.'
}

$git = Get-Command git -CommandType Application | Select-Object -First 1 -ExpandProperty Source
$gh = Get-Command gh -CommandType Application | Select-Object -First 1 -ExpandProperty Source
$sevenZip = Get-Command 7z.exe -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty Source
if (!$sevenZip) {
    $sevenZip = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) '7-Zip\7z.exe'
    if (!(Test-Path -LiteralPath $sevenZip -PathType Leaf)) {
        throw 'Install 7-Zip or add 7z.exe to PATH.'
    }
}

$repository = Split-Path -Parent $PSScriptRoot
$origin = & $git -C $repository config --get remote.origin.url
if ($origin -notmatch '^(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)(?<repo>[\w.-]+/[\w.-]+?)(?:\.git)?/?$') {
    throw 'Set origin to the GitHub repository before importing CSO.'
}
$githubRepository = $Matches.repo

$validatedBranch = & $git -C $repository check-ref-format --branch $BranchName
if ($validatedBranch -cne $BranchName) {
    throw 'Pass a new branch name without Git checkout shorthand.'
}

$baseBranch = & $gh repo view $githubRepository --json defaultBranchRef --jq '.defaultBranchRef.name'
if (!$baseBranch) {
    throw 'GitHub did not report a default branch.'
}

$branchRef = "refs/heads/$BranchName"
if (& $git -C $repository ls-remote --heads --refs origin $branchRef) {
    throw "Branch '$BranchName' already exists on origin. Choose a new branch name."
}

$artifacts = [System.IO.Directory]::CreateDirectory((Join-Path $repository 'artifacts'))
if ($artifacts.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    throw 'The artifacts directory must be a regular directory.'
}
$importName = 'cso-import-' + [Guid]::NewGuid().ToString('N')
$importPath = Join-Path $artifacts.FullName $importName
$scratchPath = [System.IO.Directory]::CreateDirectory((Join-Path $importPath 'scratch')).FullName
$extractPath = Join-Path $scratchPath 'extracted'
$worktree = Join-Path $importPath 'worktree'

try {
    & $sevenZip x -y "-o$extractPath" '--' $archive.FullName | Out-Host

    $sources = @(Get-ChildItem -LiteralPath $extractPath -Filter 'SessionOrganiser.csproj' -File -Force -Recurse |
        ForEach-Object { $_.Directory.FullName } |
        Where-Object {
            (Test-Path -LiteralPath (Join-Path $_ 'App.xaml') -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $_ 'wwwroot\index.html') -PathType Leaf)
        })
    if ($sources.Count -ne 1) {
        throw 'The archive must contain exactly one CSO source tree with SessionOrganiser.csproj, App.xaml, and wwwroot/index.html.'
    }
    $source = $sources[0]
    if ($source -ne $extractPath -and !$source.StartsWith("$extractPath\", [StringComparison]::OrdinalIgnoreCase)) {
        throw 'The CSO source tree must be inside the extraction directory.'
    }
    $unexpectedItem = Get-ChildItem -LiteralPath $source -Force -Recurse |
        Where-Object { $_.Name -eq '.git' -or ($_.Attributes -band [System.IO.FileAttributes]::ReparsePoint) } |
        Select-Object -First 1
    if ($unexpectedItem) {
        throw "The CSO source tree contains Git metadata or a filesystem link at '$($unexpectedItem.FullName)'."
    }

    $baseRef = "refs/remotes/origin/$baseBranch"
    & $git -C $repository fetch --no-tags origin "+refs/heads/${baseBranch}:$baseRef"
    & $git -C $repository worktree add --no-track -b $BranchName $worktree $baseRef | Out-Host
    Write-Host "Import worktree at $worktree"

    $destination = Join-Path $worktree 'CSO'
    $currentSource = Get-Item -LiteralPath $destination -Force
    if ($currentSource -isnot [System.IO.DirectoryInfo] -or $currentSource.FullName -ne $destination -or
        ($currentSource.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        throw 'The new worktree must have a regular CSO directory.'
    }

    $oldSource = Join-Path $scratchPath 'previous-cso'
    [System.IO.Directory]::Move($currentSource.FullName, $oldSource)
    try {
        [System.IO.Directory]::Move($source, $destination)
    }
    catch {
        [System.IO.Directory]::Move($oldSource, $destination)
        throw
    }

    & $git -C $worktree add -A -- CSO
    if (!(& $git -C $worktree status --porcelain --untracked-files=no -- CSO)) {
        Write-Host 'The archive matches CSO on the default branch. No commit or pull request was created.'
        return
    }

    & $git -C $worktree commit -m $CommitMessage | Out-Host
    # An empty lease requires the remote branch to still be absent at push time.
    & $git -C $worktree push --set-upstream "--force-with-lease=${branchRef}:" origin "${branchRef}:$branchRef" | Out-Host
    Push-Location -LiteralPath $worktree
    try {
        & $gh pr create --repo $githubRepository --base $baseBranch --head $BranchName --fill
    }
    finally {
        Pop-Location
    }
}
finally {
    if ($scratchPath -eq (Join-Path $importPath 'scratch') -and
        $importPath.StartsWith("$($artifacts.FullName)\", [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $scratchPath -Recurse -Force
    }
}
