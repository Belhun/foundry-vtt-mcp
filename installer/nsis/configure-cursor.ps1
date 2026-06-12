param(
    [string]$InstallDir,
    [string]$RepoRoot
)

# Configure Cursor IDE for Foundry MCP Server
# Safely merges foundry-mcp into existing ~/.cursor/mcp.json (and known alternate paths)

$ErrorActionPreference = "Stop"

$LogFile = Join-Path $env:TEMP "foundry-mcp-cursor-config.log"

function Write-LogMessage {
    param([string]$Message, [string]$Level = "INFO")
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $logEntry = "[$timestamp] [$Level] $Message"
    Write-Host $logEntry
    Add-Content -Path $LogFile -Value $logEntry -ErrorAction SilentlyContinue
}

function Test-JsonValid {
    param([string]$JsonString)
    try {
        $JsonString | ConvertFrom-Json | Out-Null
        return $true
    }
    catch {
        return $false
    }
}

function Get-CursorConfigTargets {
    # Cursor reads MCP servers from %USERPROFILE%\.cursor\mcp.json (global user config).
    # Project-level .cursor/mcp.json is workspace-specific; this script configures the user file
    # so Foundry tools are available in every workspace (same idea as Claude Desktop global config).

    $targets = [System.Collections.Generic.List[object]]::new()

    $userCursorDir = Join-Path $env:USERPROFILE ".cursor"
    $targets.Add([PSCustomObject]@{
        Kind       = "Cursor user profile"
        Dir        = $userCursorDir
        ConfigFile = "mcp.json"
        Create     = $true
    })

    # Optional: Cursor installed under LocalAppData (some portable/dev layouts)
    $appDataCursor = Join-Path $env:APPDATA "Cursor\User"
    if (Test-Path $appDataCursor) {
        $legacyMcp = Join-Path $appDataCursor "mcp.json"
        if (Test-Path $legacyMcp) {
            $targets.Add([PSCustomObject]@{
                Kind       = "Cursor AppData (legacy mcp.json)"
                Dir        = $appDataCursor
                ConfigFile = "mcp.json"
                Create     = $false
            })
        }
    }

    # MSIX / Store installs may virtualise config under Packages\*Cursor*
    $packagesRoot = Join-Path $env:LOCALAPPDATA "Packages"
    if (Test-Path $packagesRoot) {
        $cursorPackages = Get-ChildItem -Path $packagesRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -like "*Cursor*" }
        foreach ($pkg in $cursorPackages) {
            foreach ($sub in @("LocalCache\Roaming\Cursor", "LocalState\cursor")) {
                $virtualDir = Join-Path $pkg.FullName $sub
                $virtualMcp = Join-Path $virtualDir "mcp.json"
                if (Test-Path $virtualMcp) {
                    $targets.Add([PSCustomObject]@{
                        Kind       = "MSIX ($($pkg.Name))"
                        Dir        = $virtualDir
                        ConfigFile = "mcp.json"
                        Create     = $false
                    })
                }
            }
        }
    }

    return $targets
}

function Get-ConfigFileState {
    param([string]$ConfigPath)

    if (-not (Test-Path $ConfigPath)) {
        return "Missing"
    }

    $content = Get-Content $ConfigPath -Raw -ErrorAction SilentlyContinue
    if (-not $content) {
        return "Empty"
    }

    $content = $content.Trim()

    if ($content -eq "{") { return "PartialOpen" }
    if ($content -eq "}") { return "PartialClose" }
    if ($content.StartsWith("{") -and -not $content.EndsWith("}")) { return "IncompleteJSON" }
    if (-not $content.StartsWith("{")) { return "InvalidFormat" }

    if (Test-JsonValid $content) {
        return "ValidJSON"
    }

    return "CorruptedJSON"
}

function Resolve-McpPaths {
    param(
        [string]$InstallDir,
        [string]$RepoRoot
    )

    if ($RepoRoot) {
        $repoRootResolved = (Resolve-Path $RepoRoot).Path
        $nodeExe = (Get-Command node -ErrorAction Stop).Source
        $mcpServer = Join-Path $repoRootResolved "packages\mcp-server\dist\index.js"

        if (-not (Test-Path $mcpServer)) {
            throw "Dev MCP server not built: $mcpServer`nRun: npm run build:server"
        }

        return [PSCustomObject]@{
            Mode      = "dev"
            NodeExe   = $nodeExe
            McpServer = $mcpServer
        }
    }

    if (-not $InstallDir) {
        throw "Specify -InstallDir (installer layout) or -RepoRoot (git dev checkout)"
    }

    if (-not (Test-Path $InstallDir)) {
        throw "Installation directory does not exist: $InstallDir"
    }

    $nodeExe = Join-Path $InstallDir "node.exe"
    $mcpBundled = Join-Path $InstallDir "foundry-mcp-server\packages\mcp-server\dist\index.cjs"
    $mcpDev = Join-Path $InstallDir "foundry-mcp-server\packages\mcp-server\dist\index.js"

    if (-not (Test-Path $nodeExe)) {
        throw "Node.js executable not found: $nodeExe"
    }

    if (Test-Path $mcpBundled) {
        $mcpServer = $mcpBundled
    }
    elseif (Test-Path $mcpDev) {
        $mcpServer = $mcpDev
    }
    else {
        throw "MCP server not found at $mcpBundled or $mcpDev"
    }

    return [PSCustomObject]@{
        Mode      = "installer"
        NodeExe   = $nodeExe
        McpServer = $mcpServer
    }
}

function Set-FoundryMcpConfig {
    param(
        [Parameter(Mandatory = $true)][string]$ConfigPath,
        [Parameter(Mandatory = $true)][string]$NodeExe,
        [Parameter(Mandatory = $true)][string]$McpServer
    )

    $config = $null
    $backupPath = $null

    $fileState = Get-ConfigFileState $ConfigPath
    Write-LogMessage "Cursor config file state: $fileState"

    switch ($fileState) {
        "Missing" {
            Write-LogMessage "No existing configuration found, creating new..."
            $config = [PSCustomObject]@{
                mcpServers = [PSCustomObject]@{}
            }
        }

        { $_ -in "Empty", "PartialOpen", "PartialClose", "IncompleteJSON", "InvalidFormat", "CorruptedJSON" } {
            Write-LogMessage "Configuration file is corrupted ($fileState), recreating from scratch..."

            if (Test-Path $ConfigPath) {
                $backupPath = "$ConfigPath.corrupted-backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
                Copy-Item $ConfigPath $backupPath
                Write-LogMessage "Backed up corrupted file: $backupPath"
            }

            $config = [PSCustomObject]@{
                mcpServers = [PSCustomObject]@{}
            }
        }

        "ValidJSON" {
            Write-LogMessage "Reading existing valid configuration..."

            $backupPath = "$ConfigPath.backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
            Copy-Item $ConfigPath $backupPath
            Write-LogMessage "Created backup: $backupPath"

            try {
                $configContent = Get-Content $ConfigPath -Raw
                $config = $configContent | ConvertFrom-Json
                Write-LogMessage "Existing configuration loaded successfully"
            }
            catch {
                Write-LogMessage "Failed to parse JSON, recreating..." "ERROR"
                $config = [PSCustomObject]@{
                    mcpServers = [PSCustomObject]@{}
                }
            }
        }
    }

    if (-not $config.PSObject.Properties.Name -contains "mcpServers" -or $null -eq $config.mcpServers) {
        Write-LogMessage "Adding mcpServers section..."
        if ($config.PSObject.Properties.Name -contains "mcpServers") {
            $config.mcpServers = [PSCustomObject]@{}
        }
        else {
            $config | Add-Member -Type NoteProperty -Name "mcpServers" -Value ([PSCustomObject]@{})
        }
    }

    Write-LogMessage "Configuring foundry-mcp entry..."

    $foundryMcpConfig = [PSCustomObject]@{
        command = $NodeExe
        args    = @($McpServer)
        env     = [PSCustomObject]@{
            LOG_LEVEL         = "info"
            FOUNDRY_HOST      = "localhost"
            FOUNDRY_PORT      = "31415"
            FOUNDRY_NAMESPACE = "/foundry-mcp"
        }
    }

    if ($config.mcpServers.PSObject.Properties.Name -contains "foundry-mcp") {
        Write-LogMessage "Updating existing foundry-mcp configuration..."
        $config.mcpServers."foundry-mcp" = $foundryMcpConfig
    }
    else {
        Write-LogMessage "Adding new foundry-mcp configuration..."
        $config.mcpServers | Add-Member -Type NoteProperty -Name "foundry-mcp" -Value $foundryMcpConfig
    }

    $newConfigJson = $config | ConvertTo-Json -Depth 10

    if (-not (Test-JsonValid $newConfigJson)) {
        throw "Generated configuration JSON is invalid"
    }

    try {
        $configDir = Split-Path $ConfigPath -Parent
        if (-not (Test-Path $configDir)) {
            New-Item -ItemType Directory -Path $configDir -Force | Out-Null
        }
        [System.IO.File]::WriteAllText($ConfigPath, $newConfigJson, [System.Text.UTF8Encoding]::new($false))
        Write-LogMessage "Cursor configuration updated: $ConfigPath"
    }
    catch {
        if ($backupPath -and (Test-Path $backupPath)) {
            Copy-Item $backupPath $ConfigPath -Force
        }
        throw "Failed to write Cursor configuration: $($_.Exception.Message)"
    }

    try {
        Get-Content $ConfigPath -Raw | ConvertFrom-Json | Out-Null
        Write-LogMessage "Written configuration verified"
    }
    catch {
        if ($backupPath -and (Test-Path $backupPath)) {
            Copy-Item $backupPath $ConfigPath -Force
        }
        throw "Written configuration file is invalid: $($_.Exception.Message)"
    }
}

try {
    Write-LogMessage "=============================================="
    Write-LogMessage "Starting Cursor MCP configuration..."
    Write-LogMessage "=============================================="
    Write-LogMessage "Log file: $LogFile"
    Write-LogMessage "InstallDir: $InstallDir"
    Write-LogMessage "RepoRoot: $RepoRoot"

    $paths = Resolve-McpPaths -InstallDir $InstallDir -RepoRoot $RepoRoot
    Write-LogMessage "Mode: $($paths.Mode)"
    Write-LogMessage "Node: $($paths.NodeExe)"
    Write-LogMessage "MCP server: $($paths.McpServer)"

    $targets = Get-CursorConfigTargets
    Write-LogMessage "Discovered $($targets.Count) potential Cursor config location(s)"

    $configuredCount = 0
    $skippedCount = 0
    $failures = [System.Collections.Generic.List[string]]::new()

    foreach ($target in $targets) {
        $configPath = Join-Path $target.Dir $target.ConfigFile

        Write-LogMessage "----------------------------------------------"
        Write-LogMessage "Target: $($target.Kind)"
        Write-LogMessage "Config path: $configPath"

        if (-not (Test-Path $target.Dir)) {
            if (-not $target.Create) {
                Write-LogMessage "Directory missing, skipping."
                $skippedCount++
                continue
            }
            New-Item -ItemType Directory -Path $target.Dir -Force | Out-Null
        }

        try {
            Set-FoundryMcpConfig -ConfigPath $configPath -NodeExe $paths.NodeExe -McpServer $paths.McpServer
            $configuredCount++
        }
        catch {
            Write-LogMessage "Failed: $($_.Exception.Message)" "ERROR"
            $failures.Add("$($target.Kind): $($_.Exception.Message)")
        }
    }

    Write-LogMessage "Configured $configuredCount location(s), skipped $skippedCount."

    if ($configuredCount -eq 0) {
        throw "No Cursor configuration locations could be configured. Failures: $($failures -join '; ')"
    }

    if ($failures.Count -gt 0) {
        Write-LogMessage "Some locations failed: $($failures -join '; ')" "WARN"
    }

    Write-LogMessage "Cursor configuration completed successfully"
    Write-LogMessage "Restart Cursor fully to load the new MCP server"
    exit 0
}
catch {
    $errorMsg = $_.Exception.Message
    Write-LogMessage "Configuration failed: $errorMsg" "ERROR"
    Write-LogMessage "Stack trace: $($_.ScriptStackTrace)" "ERROR"
    Write-Error "Cursor configuration failed. Details in log: $LogFile"
    exit 1
}
