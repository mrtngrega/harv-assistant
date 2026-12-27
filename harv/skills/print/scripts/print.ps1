# Prints a PDF or a picture on Windows at its true size, without another program (Windows PowerShell 5.1).
#   print.ps1 -File label.pdf -Preview look.png   draws the page as the printer would, prints nothing
#   print.ps1 -File label.pdf                      prints it on the default printer
# A page bigger than what the printer can reach is shrunk to fit and centred; -Actual keeps 100 %.
param(
  [Parameter(Mandatory)][string]$File,
  [string]$Printer,
  [string]$Paper = 'A4',
  [string]$Pages,          # "2" or "1-3"; all when left out
  [int]$Copies = 1,
  [switch]$Actual,
  [string]$Preview,        # a .png: one per page (look.png, look-2.png…), nothing is printed
  [string]$PrintFile       # for tests: the printer writes to this file ("Microsoft Print to PDF")
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$File = (Resolve-Path -LiteralPath $File).ProviderPath
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('harv-print-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $tmp | Out-Null

# Each page: its picture, and its real size in 1/100 inch (what the printer's drawing surface counts in).
# The size comes from the document, never from the picture's pixels: Windows renders those times the display
# scaling (125 % made a label run off the paper, 2026-12-27).
$script:sheets = New-Object System.Collections.ArrayList
$default = (Get-CimInstance Win32_Printer | Where-Object Default).Name
try {
  if ([IO.Path]::GetExtension($File) -eq '.pdf') {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
    $null = [Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]
    $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
    $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $tasks = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
    $asOp = $tasks | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
    $asAct = $tasks | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
    function Wait-Op($op, $type) { $t = $asOp.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
    $doc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync((Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($File)) ([Windows.Storage.StorageFile])))) ([Windows.Data.Pdf.PdfDocument])
    $folder = Wait-Op ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($tmp)) ([Windows.Storage.StorageFolder])
    $first = 1; $last = $doc.PageCount
    if ($Pages -match '^\s*(\d+)\s*(?:-\s*(\d+))?\s*$') { $first = [int]$matches[1]; $last = if ($matches[2]) { [int]$matches[2] } else { $first } }
    elseif ($Pages) { throw "Pages: write one page (2) or a range (1-3)." }
    if ($first -lt 1 -or $last -gt $doc.PageCount -or $first -gt $last) { throw "The file has $($doc.PageCount) page(s)." }
    foreach ($n in $first..$last) {
      $page = $doc.GetPage($n - 1)
      $opt = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      $opt.DestinationWidth = [uint32][math]::Round($page.Size.Width / 96 * 300)
      $out = Wait-Op ($folder.CreateFileAsync("p$n.png")) ([Windows.Storage.StorageFile])
      $stream = Wait-Op ($out.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])
      $asAct.Invoke($null, @($page.RenderToStreamAsync($stream, $opt))).Wait()
      $stream.Dispose()
      [void]$script:sheets.Add(@{ image = [Drawing.Image]::FromFile("$tmp\p$n.png"); w = $page.Size.Width / 96 * 100; h = $page.Size.Height / 96 * 100; name = "page $n" })
      $page.Dispose()
    }
  } else {
    # A picture has no paper size of its own: it fills the page.
    $img = [Drawing.Image]::FromFile($File)
    [void]$script:sheets.Add(@{ image = $img; w = $img.Width * 100; h = $img.Height * 100; name = 'picture' })
  }

  $pd = New-Object Drawing.Printing.PrintDocument
  if ($Printer) { $pd.PrinterSettings.PrinterName = $Printer }
  if (-not $pd.PrinterSettings.IsValid) { throw "No printer called '$($pd.PrinterSettings.PrinterName)'. Printers: $((Get-Printer).Name -join ', ')" }
  $size = $pd.PrinterSettings.PaperSizes | Where-Object { "$($_.Kind)" -eq $Paper } | Select-Object -First 1
  if (-not $size) { throw "$($pd.PrinterSettings.PrinterName) has no paper size $Paper." }
  $pd.DefaultPageSettings.PaperSize = $size
  $pd.DocumentName = [IO.Path]::GetFileName($File)
  $pd.PrinterSettings.Copies = $Copies
  if ($PrintFile) { $pd.PrinterSettings.PrintToFile = $true; $pd.PrinterSettings.PrintFileName = $PrintFile }
  $look = if ($Preview) { New-Object Drawing.Printing.PreviewPrintController } else { $null }
  $pd.PrintController = if ($look) { $look } else { New-Object Drawing.Printing.StandardPrintController }
  $script:i = 0
  $script:log = New-Object System.Collections.ArrayList
  $pd.add_QueryPageSettings({ param($s, $e) $p = $script:sheets[$script:i]; $e.PageSettings.Landscape = ($p.w -gt $p.h) })
  $pd.add_PrintPage({
      param($s, $e)
      $p = $script:sheets[$script:i]
      $area = $e.PageSettings.PrintableArea   # always given for the upright sheet
      if ($e.PageSettings.Landscape) { $aw = $area.Height; $ah = $area.Width } else { $aw = $area.Width; $ah = $area.Height }
      $fit = [math]::Min($aw / $p.w, $ah / $p.h)
      $k = if ($Actual) { 1 } else { [math]::Min([double]1, [double]$fit) }
      $w = $p.w * $k; $h = $p.h * $k
      $x = ($e.PageBounds.Width - $w) / 2; $y = ($e.PageBounds.Height - $h) / 2
      # A printer draws from the corner it can reach, a preview from the corner of the sheet.
      if (-not $look) { $x -= $e.PageSettings.HardMarginX; $y -= $e.PageSettings.HardMarginY }
      $e.Graphics.DrawImage($p.image, [single]$x, [single]$y, [single]$w, [single]$h)
      $cut = if ($k -gt $fit + 0.001) { ', THE EDGES ARE CUT OFF' } else { '' }
      $scale = if ($p.name -eq 'picture') { 'fitted to the page' } else { "$([math]::Round($k * 100)) % of its real size" }
      [void]$script:log.Add("$($p.name): $scale, $([math]::Round($w * 0.254)) x $([math]::Round($h * 0.254)) mm on $Paper $(if ($e.PageSettings.Landscape) { 'landscape' } else { 'portrait' })$cut")
      $script:i++
      $e.HasMorePages = $script:i -lt $script:sheets.Count
    })
  $pd.Print()
  $script:log
  if ($look) {
    $n = 0
    foreach ($info in $look.GetPreviewPageInfo()) {
      $n++
      $to = if ($n -eq 1) { $Preview } else { $Preview -replace '\.png$', "-$n.png" }
      $bmp = New-Object Drawing.Bitmap ([int]$info.PhysicalSize.Width), ([int]$info.PhysicalSize.Height)
      $g = [Drawing.Graphics]::FromImage($bmp)
      $g.Clear([Drawing.Color]::White)
      $g.DrawImage($info.Image, 0, 0, $bmp.Width, $bmp.Height)
      $g.Dispose(); $bmp.Save($to, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
      "preview: $to (nothing printed)"
    }
  } else {
    $name = $pd.PrinterSettings.PrinterName
    "sent to $name, $Copies copy/copies"
    if (-not $PrintFile) {
      for ($t = 0; $t -lt 40 -and (Get-PrintJob -PrinterName $name -ErrorAction SilentlyContinue); $t++) { Start-Sleep 1 }
      $left = @(Get-PrintJob -PrinterName $name -ErrorAction SilentlyContinue)
      if ($left) { "still in the queue: $(($left | ForEach-Object { "$($_.DocumentName) ($($_.JobStatus))" }) -join ', ')" } else { "the queue is empty; printer status: $((Get-Printer -Name $name).PrinterStatus)" }
    }
  }
} finally {
  # "Let Windows manage my default printer" makes the last one used the default: the user's own stays.
  if ($default -and (Get-CimInstance Win32_Printer | Where-Object Default).Name -ne $default) {
    Get-CimInstance Win32_Printer | Where-Object Name -eq $default | Invoke-CimMethod -MethodName SetDefaultPrinter | Out-Null
  }
  foreach ($p in $script:sheets) { $p.image.Dispose() }
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
