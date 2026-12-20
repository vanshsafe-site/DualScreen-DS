# Zero-dependency PowerShell static HTTP server for DualScreen DS Emulator
# Usage: Right-click -> Run with PowerShell, OR: powershell -ExecutionPolicy Bypass -File .\serve.ps1

param(
    [int]$Port = 8080,
    [switch]$NoOpen
)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Url = "http://localhost:$Port/"

$MimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".mjs"  = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".webmanifest" = "application/manifest+json; charset=utf-8"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".svg"  = "image/svg+xml"
    ".wasm" = "application/wasm"
    ".ico"  = "image/x-icon"
}

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add($Url)
$Listener.Start()

Write-Host ""
Write-Host "  DualScreen DS Emulator running at $Url" -ForegroundColor Green
Write-Host "  Serving: $Root" -ForegroundColor Gray
Write-Host "  Press Ctrl+C to stop." -ForegroundColor Gray
Write-Host ""

if (-not $NoOpen) {
    Start-Process $Url
}

try {
    while ($Listener.IsListening) {
        $Context = $Listener.GetContext()
        $Request = $Context.Request
        $Response = $Context.Response

        $ReqPath = $Request.Url.AbsolutePath
        if ($ReqPath -eq "/" -or [string]::IsNullOrEmpty($ReqPath)) {
            $ReqPath = "/index.html"
        }

        $SafeRel = $ReqPath.TrimStart("/").Replace("/", "\")
        $FilePath = [System.IO.Path]::GetFullPath((Join-Path $Root $SafeRel))

        if (-not $FilePath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $FilePath -PathType Leaf)) {
            $Response.StatusCode = 404
            $Bytes = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
            $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
            $Response.Close()
            continue
        }

        $Ext = [System.IO.Path]::GetExtension($FilePath).ToLowerInvariant()
        $Response.ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
        $Response.AddHeader("Cache-Control", "no-store")
        $Bytes = [System.IO.File]::ReadAllBytes($FilePath)
        $Response.ContentLength64 = $Bytes.Length
        $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
        $Response.Close()
    }
} finally {
    $Listener.Stop()
    $Listener.Close()
}
