$root = Join-Path $PSScriptRoot "datasets"

Write-Host ""
Write-Host "====================================" -ForegroundColor Cyan
Write-Host "     ROBOFLOW DATASET INSPECTOR" -ForegroundColor Cyan
Write-Host "====================================" -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath $root)) {
    Write-Host "ERROR: datasets folder not found!" -ForegroundColor Red
    exit
}

$folders = @(Get-ChildItem -LiteralPath $root -Directory)

if ($folders.Count -eq 0) {
    Write-Host "No dataset folders found!" -ForegroundColor Red
    exit
}

foreach ($folder in $folders) {

    Write-Host ""
    Write-Host "------------------------------------" -ForegroundColor Cyan
    Write-Host "DATASET: $($folder.Name)" -ForegroundColor Yellow
    Write-Host "------------------------------------" -ForegroundColor Cyan

    $yaml = Get-ChildItem -LiteralPath $folder.FullName -Recurse -File -Filter "data.yaml" -ErrorAction SilentlyContinue |
        Select-Object -First 1

    if ($null -ne $yaml) {

        Write-Host ""
        Write-Host "DATA.YAML CONTENT:" -ForegroundColor Green

        Get-Content -LiteralPath $yaml.FullName

    }
    else {

        Write-Host "data.yaml NOT FOUND!" -ForegroundColor Red

    }

    $images = @(
        Get-ChildItem -LiteralPath $folder.FullName -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object {
            @(".jpg", ".jpeg", ".png", ".webp") -contains $_.Extension.ToLowerInvariant()
        }
    )

    $labels = @(
        Get-ChildItem -LiteralPath $folder.FullName -Recurse -File -Filter "*.txt" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.Directory.Name -eq "labels"
        }
    )

    Write-Host ""
    Write-Host "TOTAL IMAGES: $($images.Count)" -ForegroundColor Green
    Write-Host "TOTAL LABEL FILES: $($labels.Count)" -ForegroundColor Green

}

Write-Host ""
Write-Host "====================================" -ForegroundColor Cyan
Write-Host "       INSPECTION COMPLETED" -ForegroundColor Green
Write-Host "====================================" -ForegroundColor Cyan