param(
    [switch]$Refresh
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$catalogRoot = Join-Path $projectRoot '.agents/catalogs'
New-Item -ItemType Directory -Force -Path $catalogRoot | Out-Null

$repositories = @(
    'nextlevelbuilder/ui-ux-pro-max-skill',
    'anthropics/skills',
    'oil-oil/oil-ui',
    'composio-community/awesome-codex-skills',
    'ciembor/agent-rules-books',
    'sickn33/agentic-awesome-skills',
    'VoltAgent/claude-code-skills',
    'kimizuy/electron-boilerplate'
)

foreach ($repository in $repositories) {
    $name = ($repository -split '/')[-1]
    $destination = Join-Path $catalogRoot $name
    if (Test-Path $destination) {
        if (-not $Refresh) {
            Write-Host "Already present: $name (use -Refresh to update)"
            continue
        }
        git -C $destination pull --ff-only
        if ($LASTEXITCODE -ne 0) { throw "Could not update $repository" }
    }
    else {
        git clone --depth 1 "https://github.com/$repository.git" $destination
        if ($LASTEXITCODE -ne 0) { throw "Could not clone $repository" }
    }
}

# Install focused skills in the project's native skill directory. Broad catalogs
# remain searchable in .agents/catalogs instead of activating thousands of skills.
$skillInstalls = @(
    @{ Repository = 'nextlevelbuilder/ui-ux-pro-max-skill'; Skill = 'ui-ux-pro-max' },
    @{ Repository = 'oil-oil/oil-ui'; Skill = 'oil-ui' },
    @{ Repository = 'ciembor/agent-rules-books'; Skill = '*' },
    @{ Repository = 'anthropics/skills'; Skill = '*' },
    @{ Repository = 'composio-community/awesome-codex-skills'; Skill = '*' }
)
foreach ($install in $skillInstalls) {
    $args = @('skills', 'add', $install.Repository, '--skill', $install.Skill, '--agent', 'codex', '--project', '--copy', '--yes')
    & npx.cmd @args
    if ($LASTEXITCODE -ne 0) { throw "Skill install failed for $($install.Repository)" }
}

Write-Host 'Agent resources are ready. Browse .agents/catalogs and .agents/skills.'
