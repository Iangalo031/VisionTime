$ErrorActionPreference = "Stop"
$ModelDirectory = Join-Path $PSScriptRoot "models"
New-Item -ItemType Directory -Force -Path $ModelDirectory | Out-Null

$Models = @(
  @{
    Name = "YuNet face detector"
    File = "face_detection_yunet_2023mar.onnx"
    Url = "https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx"
    Sha256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
  },
  @{
    Name = "SFace face recognizer"
    File = "face_recognition_sface_2021dec.onnx"
    Url = "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx"
    Sha256 = "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"
  }
)

foreach ($Model in $Models) {
  $Destination = Join-Path $ModelDirectory $Model.File
  if (Test-Path $Destination) {
    $ExistingHash = (Get-FileHash -Algorithm SHA256 -Path $Destination).Hash.ToLowerInvariant()
    if ($ExistingHash -eq $Model.Sha256) {
      Write-Host "[models] $($Model.Name) already verified."
      continue
    }
    Remove-Item -Force $Destination
  }

  $Temporary = "$Destination.download"
  Remove-Item -Force -ErrorAction SilentlyContinue $Temporary
  Write-Host "[models] Downloading $($Model.Name)..."
  Invoke-WebRequest -UseBasicParsing -Uri $Model.Url -OutFile $Temporary
  $ActualHash = (Get-FileHash -Algorithm SHA256 -Path $Temporary).Hash.ToLowerInvariant()
  if ($ActualHash -ne $Model.Sha256) {
    Remove-Item -Force -ErrorAction SilentlyContinue $Temporary
    throw "Checksum verification failed for $($Model.File)."
  }
  Move-Item -Force $Temporary $Destination
  Write-Host "[models] $($Model.Name) verified."
}
