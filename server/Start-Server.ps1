$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add("http://localhost:8000/")
try {
    $Listener.Start()
    Write-Host ""
    Write-Host "Living ASCII Portrait server is running." -ForegroundColor Green
    Write-Host "Open: http://localhost:8000" -ForegroundColor Cyan
    Write-Host "Keep this window open. Press Ctrl+C to stop." -ForegroundColor Yellow
    Start-Process "http://localhost:8000"
    while ($Listener.IsListening) {
        $Context = $Listener.GetContext()
        $RequestPath = [Uri]::UnescapeDataString($Context.Request.Url.AbsolutePath.TrimStart('/'))
        if ([string]::IsNullOrWhiteSpace($RequestPath)) { $RequestPath = "index.html" }
        $FullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $RequestPath))
        if (-not $FullPath.StartsWith([System.IO.Path]::GetFullPath($Root), [System.StringComparison]::OrdinalIgnoreCase)) {
            $Context.Response.StatusCode = 403
            $Context.Response.Close()
            continue
        }
        if (Test-Path -LiteralPath $FullPath -PathType Leaf) {
            $Ext = [System.IO.Path]::GetExtension($FullPath).ToLowerInvariant()
            $Mime = switch ($Ext) {
                ".html" { "text/html; charset=utf-8" }
                ".css"  { "text/css; charset=utf-8" }
                ".js"   { "application/javascript; charset=utf-8" }
                ".webp" { "image/webp" }
                ".png"  { "image/png" }
                ".jpg"  { "image/jpeg" }
                ".jpeg" { "image/jpeg" }
                ".svg"  { "image/svg+xml" }
                ".json" { "application/json; charset=utf-8" }
                ".md"   { "text/markdown; charset=utf-8" }
                ".ico"  { "image/x-icon" }
                default { "application/octet-stream" }
            }
            $Bytes = [System.IO.File]::ReadAllBytes($FullPath)
            $Context.Response.StatusCode = 200
            $Context.Response.ContentType = $Mime
            $Context.Response.ContentLength64 = $Bytes.Length
            $Context.Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
        } else {
            $NotFound = [System.Text.Encoding]::UTF8.GetBytes("404 - File not found")
            $Context.Response.StatusCode = 404
            $Context.Response.ContentType = "text/plain; charset=utf-8"
            $Context.Response.OutputStream.Write($NotFound, 0, $NotFound.Length)
        }
        $Context.Response.OutputStream.Close()
    }
}
catch {
    Write-Host ""
    Write-Host "Could not start the local server." -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host "If port 8000 is already in use, close the other server window and try again." -ForegroundColor Yellow
    Read-Host "Press Enter to close"
}
finally {
    if ($Listener.IsListening) { $Listener.Stop() }
    $Listener.Close()
}
