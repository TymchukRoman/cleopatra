# Cleopatra overlay host (D-150).
#
# Draws the owner's open overlays: always-on-top, frameless panels that can be
# dragged, resized and made more or less transparent, over whatever else is on
# the screen. One process for every panel. It draws its own windows and never
# touches another program's (D-26).
#
# It reads what to draw from the gateway (CLEO_OVERLAY_URL) with the token it
# was handed at start (CLEO_OVERLAY_TOKEN), which opens /api/overlay-host/*
# and nothing else. Content is text drawn with native controls: nothing in an
# overlay is ever parsed as markup or run.
#
# It leaves by itself when nothing is open, or when the gateway has not
# answered for fifteen seconds. The gateway starts it again when needed.
#
# CLEO_OVERLAY_SELFTEST=<path>: build every panel without showing it, report a
# frame and tick the first to-do through the real routes, write what was built
# to <path>, and exit. The test suite uses it; nothing appears on screen.
#
# ASCII only: Windows PowerShell 5.1 reads a file without a BOM in the ANSI
# code page, so the few non-ASCII glyphs are built from their code points.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$Url = $env:CLEO_OVERLAY_URL
$Token = $env:CLEO_OVERLAY_TOKEN
$SelfTest = $env:CLEO_OVERLAY_SELFTEST
if (-not $Url -or -not $Token) { exit 2 }

$Times = [string][char]0x00D7
$Bullet = [string][char]0x2022
$Ring = [string][char]0x25CB
$Tick = [string][char]0x2713

# ---- the gateway ------------------------------------------------------------

function Invoke-Host([string]$Method, [string]$Path, $Body) {
  $req = [System.Net.HttpWebRequest]::Create("$Url$Path")
  $req.Method = $Method
  $req.Timeout = 2500
  $req.Proxy = $null
  $req.Headers.Add('Authorization', "Bearer $Token")
  if ($null -ne $Body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Compress -Depth 6))
    $req.ContentType = 'application/json'
    $req.ContentLength = $bytes.Length
    $stream = $req.GetRequestStream()
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Close()
  }
  $resp = $req.GetResponse()
  try {
    $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    return $reader.ReadToEnd()
  } finally { $resp.Close() }
}

# ---- drawing ----------------------------------------------------------------

function Brush([string]$Hex) {
  return New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString($Hex))
}
$Gold = Brush '#C2A05A'
$Ink = Brush '#F5EFDF'
$Muted = Brush '#948B76'
$Panel = Brush '#E611100D'
$Hair = Brush '#40C2A05A'

$Windows = @{}    # id -> @{ Window; Revision; Content; Title; Slider }
$Pending = @{}    # id -> frame to report once the owner stops moving it

function Clamp([double]$Value, [double]$Min, [double]$Max) { [Math]::Max($Min, [Math]::Min($Max, $Value)) }

function Frame-Of($Entry) {
  $w = $Entry.Window
  return @{
    x = [int][Math]::Round((Clamp $w.Left -8000 16000))
    y = [int][Math]::Round((Clamp $w.Top -8000 16000))
    width = [int][Math]::Round((Clamp $w.ActualWidth 120 2400))
    height = [int][Math]::Round((Clamp $w.ActualHeight 60 1600))
    opacity = [Math]::Round((Clamp $w.Opacity 0.2 1), 2)
  }
}

function Queue-Frame([string]$Id) {
  if ($Windows.ContainsKey($Id)) { $Pending[$Id] = [DateTime]::UtcNow; $script:quiet = 0 }
}

# What is open, or $null when nothing changed since the last answer: the
# gateway sends an ETag and answers 304 to it (performance audit, round 3).
$script:etag = $null
$script:quiet = 0
function Get-State {
  $req = [System.Net.HttpWebRequest]::Create("$Url/api/overlay-host/state")
  $req.Method = 'GET'
  $req.Timeout = 2500
  $req.Proxy = $null
  $req.Headers.Add('Authorization', "Bearer $Token")
  if ($script:etag) { $req.Headers.Add('If-None-Match', $script:etag) }
  try { $resp = $req.GetResponse() } catch [System.Net.WebException] {
    $r = $_.Exception.Response
    if ($r -and [int]$r.StatusCode -eq 304) { $r.Close(); return $null }
    throw
  }
  try {
    $script:etag = $resp.Headers['ETag']
    $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    return $reader.ReadToEnd()
  } finally { $resp.Close() }
}

function Render-Content($Entry, $Overlay) {
  $panel = $Entry.Content
  $panel.Children.Clear()
  $c = $Overlay.content
  switch ($c.kind) {
    'todo' {
      foreach ($item in @($c.items)) {
        $row = New-Object System.Windows.Controls.DockPanel
        $row.Margin = '0,3,0,3'
        $row.Background = [System.Windows.Media.Brushes]::Transparent
        $row.Cursor = 'Hand'
        $mark = New-Object System.Windows.Controls.TextBlock
        $mark.Text = if ($item.done) { $Tick } else { $Ring }
        $mark.Foreground = $Gold
        $mark.Width = 18
        $mark.FontFamily = 'Segoe UI Symbol'
        [System.Windows.Controls.DockPanel]::SetDock($mark, 'Left')
        $label = New-Object System.Windows.Controls.TextBlock
        $label.Text = [string]$item.text
        $label.TextWrapping = 'Wrap'
        $label.Foreground = if ($item.done) { $Muted } else { $Ink }
        if ($item.done) { $label.TextDecorations = [System.Windows.TextDecorations]::Strikethrough }
        $row.Children.Add($mark) | Out-Null
        $row.Children.Add($label) | Out-Null
        $row.Tag = @{ Overlay = [string]$Overlay.id; Item = [string]$item.id; Mark = $mark; Label = $label }
        $row.Add_MouseLeftButtonUp({
          param($s, $e)
          $t = $s.Tag
          # Drawn at once; the next read from the gateway confirms it.
          $done = $t.Mark.Text -eq $Ring
          $t.Mark.Text = if ($done) { $Tick } else { $Ring }
          $t.Label.Foreground = if ($done) { $Muted } else { $Ink }
          $t.Label.TextDecorations = if ($done) { [System.Windows.TextDecorations]::Strikethrough } else { $null }
          try { Invoke-Host 'POST' "/api/overlay-host/overlays/$($t.Overlay)/toggle" @{ item = $t.Item } | Out-Null } catch { }
          $e.Handled = $true
        })
        $panel.Children.Add($row) | Out-Null
      }
    }
    'note' {
      $t = New-Object System.Windows.Controls.TextBlock
      $t.Text = [string]$c.text
      $t.TextWrapping = 'Wrap'
      $t.Foreground = $Ink
      $panel.Children.Add($t) | Out-Null
    }
    'list' {
      foreach ($line in @($c.items)) {
        $t = New-Object System.Windows.Controls.TextBlock
        $t.Text = "$Bullet  $line"
        $t.TextWrapping = 'Wrap'
        $t.Foreground = $Ink
        $t.Margin = '0,1,0,1'
        $panel.Children.Add($t) | Out-Null
      }
    }
    'metrics' {
      foreach ($row in @($c.rows)) {
        $g = New-Object System.Windows.Controls.DockPanel
        $g.Margin = '0,2,0,2'
        $v = New-Object System.Windows.Controls.TextBlock
        $v.Text = [string]$row.value
        $v.Foreground = $Ink
        $v.FontWeight = 'SemiBold'
        [System.Windows.Controls.DockPanel]::SetDock($v, 'Right')
        $l = New-Object System.Windows.Controls.TextBlock
        $l.Text = [string]$row.label
        $l.Foreground = $Muted
        $l.TextTrimming = 'CharacterEllipsis'
        $g.Children.Add($v) | Out-Null
        $g.Children.Add($l) | Out-Null
        $panel.Children.Add($g) | Out-Null
      }
    }
  }
}

function New-Panel($Overlay) {
  $id = [string]$Overlay.id
  $w = New-Object System.Windows.Window
  $w.WindowStyle = 'None'
  $w.AllowsTransparency = $true
  $w.Background = [System.Windows.Media.Brushes]::Transparent
  $w.Topmost = $true
  $w.ShowInTaskbar = $false
  $w.ShowActivated = $false
  $w.ResizeMode = 'CanResizeWithGrip'
  $w.MinWidth = 120; $w.MinHeight = 60
  # Named after the overlay: read by screen readers, never shown (there is no title bar).
  $w.Title = [string]$Overlay.title
  $w.FontFamily = 'Segoe UI'
  $w.FontSize = 13

  # A panel saved on a monitor that is gone comes back onto one that is not.
  $f = $Overlay.frame
  $vl = [System.Windows.SystemParameters]::VirtualScreenLeft
  $vt = [System.Windows.SystemParameters]::VirtualScreenTop
  $vw = [System.Windows.SystemParameters]::VirtualScreenWidth
  $vh = [System.Windows.SystemParameters]::VirtualScreenHeight
  $w.Width = [double]$f.width; $w.Height = [double]$f.height
  $w.Left = Clamp ([double]$f.x) $vl ($vl + $vw - 80)
  $w.Top = Clamp ([double]$f.y) $vt ($vt + $vh - 40)
  $w.Opacity = Clamp ([double]$f.opacity) 0.2 1

  $border = New-Object System.Windows.Controls.Border
  $border.Background = $Panel
  $border.BorderBrush = $Gold
  $border.BorderThickness = 1
  $border.CornerRadius = 10

  $grid = New-Object System.Windows.Controls.Grid
  $r1 = New-Object System.Windows.Controls.RowDefinition; $r1.Height = 'Auto'
  $r2 = New-Object System.Windows.Controls.RowDefinition; $r2.Height = '*'
  $grid.RowDefinitions.Add($r1); $grid.RowDefinitions.Add($r2)

  $head = New-Object System.Windows.Controls.DockPanel
  $head.Margin = '12,8,8,8'
  $head.Background = [System.Windows.Media.Brushes]::Transparent
  $close = New-Object System.Windows.Controls.Button
  $close.Content = $Times
  $close.Foreground = $Muted
  $close.Background = [System.Windows.Media.Brushes]::Transparent
  $close.BorderThickness = 0
  $close.Padding = '6,0,6,0'
  $close.Cursor = 'Hand'
  $close.ToolTip = 'Close (it stays in Cleo, to open again)'
  $close.Tag = $id
  [System.Windows.Controls.DockPanel]::SetDock($close, 'Right')
  $slider = New-Object System.Windows.Controls.Grid
  $slider.Width = 56; $slider.Height = 14; $slider.VerticalAlignment = 'Center'; $slider.Margin = '6,0,6,0'
  $slider.Background = [System.Windows.Media.Brushes]::Transparent
  $slider.Cursor = 'SizeWE'
  $slider.ToolTip = 'Transparency (or Ctrl and the wheel)'
  $slider.Tag = $id
  $track = New-Object System.Windows.Controls.Border
  $track.Height = 3; $track.CornerRadius = 1.5; $track.Background = $Hair; $track.VerticalAlignment = 'Center'
  $fill = New-Object System.Windows.Controls.Border
  $fill.Height = 3; $fill.CornerRadius = 1.5; $fill.Background = $Gold; $fill.VerticalAlignment = 'Center'; $fill.HorizontalAlignment = 'Left'
  $fill.Width = 56 * (($w.Opacity - 0.2) / 0.8)
  $slider.Children.Add($track) | Out-Null
  $slider.Children.Add($fill) | Out-Null
  [System.Windows.Controls.DockPanel]::SetDock($slider, 'Right')
  $title = New-Object System.Windows.Controls.TextBlock
  $title.Text = [string]$Overlay.title
  $title.Foreground = $Gold
  $title.FontWeight = 'SemiBold'
  $title.TextTrimming = 'CharacterEllipsis'
  $title.VerticalAlignment = 'Center'
  $head.Children.Add($close) | Out-Null
  $head.Children.Add($slider) | Out-Null
  $head.Children.Add($title) | Out-Null
  [System.Windows.Controls.Grid]::SetRow($head, 0)

  $rule = New-Object System.Windows.Controls.Border
  $rule.Height = 1; $rule.Background = $Hair; $rule.VerticalAlignment = 'Bottom'; $rule.Margin = '12,0,12,0'
  [System.Windows.Controls.Grid]::SetRow($rule, 0)
  $grid.Children.Add($rule) | Out-Null
  $scroll = New-Object System.Windows.Controls.ScrollViewer
  $scroll.VerticalScrollBarVisibility = 'Auto'
  $scroll.Margin = '12,8,12,14'
  $content = New-Object System.Windows.Controls.StackPanel
  $scroll.Content = $content
  [System.Windows.Controls.Grid]::SetRow($scroll, 1)

  $grid.Children.Add($head) | Out-Null
  $grid.Children.Add($scroll) | Out-Null
  $border.Child = $grid
  $w.Content = $border

  $entry = @{ Window = $w; Revision = -1; Content = $content; Title = $title; Fill = $fill; Controls = @($close, $slider) }
  foreach ($c in $entry.Controls) { $c.Opacity = 0.35 }
  $w.Tag = $id

  # Dragged by any part that is not a control.
  $head.Add_MouseLeftButtonDown({ param($s, $e) try { $w = [System.Windows.Window]::GetWindow($s); $w.DragMove(); Queue-Frame $w.Tag } catch { } })
  $w.Add_SizeChanged({ param($s, $e) Queue-Frame $s.Tag })
  $w.Add_MouseEnter({ param($s, $e) foreach ($c in $Windows[$s.Tag].Controls) { $c.Opacity = 1 } })
  $w.Add_MouseLeave({ param($s, $e) foreach ($c in $Windows[$s.Tag].Controls) { $c.Opacity = 0.35 } })
  # Ctrl and the wheel: more or less see-through, without finding the slider.
  $w.Add_PreviewMouseWheel({
    param($s, $e)
    if ([System.Windows.Input.Keyboard]::Modifiers -band [System.Windows.Input.ModifierKeys]::Control) {
      Set-Opacity $s.Tag ($s.Opacity + ($e.Delta / 1200.0))
      $e.Handled = $true
    }
  })
  $slider.Add_MouseLeftButtonDown({ param($s, $e) $s.CaptureMouse() | Out-Null; Set-Opacity $s.Tag (0.2 + 0.8 * ($e.GetPosition($s).X / $s.ActualWidth)); $e.Handled = $true })
  $slider.Add_MouseMove({ param($s, $e) if ($s.IsMouseCaptured) { Set-Opacity $s.Tag (0.2 + 0.8 * ($e.GetPosition($s).X / $s.ActualWidth)) } })
  $slider.Add_MouseLeftButtonUp({ param($s, $e) $s.ReleaseMouseCapture(); $e.Handled = $true })
  $close.Add_Click({
    param($s, $e)
    try { Invoke-Host 'POST' "/api/overlay-host/overlays/$($s.Tag)/close" $null | Out-Null } catch { }
    Remove-Panel $s.Tag
  })

  $Windows[$id] = $entry
  return $entry
}

function Set-Opacity([string]$Id, [double]$Value) {
  if (-not $Windows.ContainsKey($Id)) { return }
  $entry = $Windows[$Id]
  $v = Clamp $Value 0.2 1
  $entry.Window.Opacity = $v
  $entry.Fill.Width = 56 * (($v - 0.2) / 0.8)
  Queue-Frame $Id
}

function Remove-Panel([string]$Id) {
  if (-not $Windows.ContainsKey($Id)) { return }
  $entry = $Windows[$Id]
  $Windows.Remove($Id)
  $Pending.Remove($Id)
  try { $entry.Window.Close() } catch { }
}

function Apply-Overlay($Overlay) {
  $id = [string]$Overlay.id
  $entry = $Windows[$id]
  $fresh = $false
  if (-not $entry) { $entry = New-Panel $Overlay; $fresh = $true }
  if ($entry.Revision -ne [int]$Overlay.revision) {
    $entry.Title.Text = [string]$Overlay.title
    $entry.Window.Title = [string]$Overlay.title
    Render-Content $entry $Overlay
    if (-not $fresh) {
      # A change made in Cleo (a new position typed in, a reset) moves it too.
      $f = $Overlay.frame
      $entry.Window.Left = [double]$f.x; $entry.Window.Top = [double]$f.y
      $entry.Window.Width = [double]$f.width; $entry.Window.Height = [double]$f.height
      $entry.Window.Opacity = [double]$f.opacity; $entry.Fill.Width = 56 * (([double]$f.opacity - 0.2) / 0.8)
    }
    $entry.Revision = [int]$Overlay.revision
  }
  if ($fresh -and -not $SelfTest) { $entry.Window.Show() }
}

# ---- the loop ---------------------------------------------------------------

$script:failingSince = $null
$Dispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher

function Stop-Host {
  foreach ($id in @($Windows.Keys)) { Remove-Panel $id }
  $Dispatcher.InvokeShutdown()
}

function Tick {
  try {
    $text = Get-State
    $script:failingSince = $null
  } catch {
    if (-not $script:failingSince) { $script:failingSince = [DateTime]::UtcNow }
    if (([DateTime]::UtcNow - $script:failingSince).TotalSeconds -gt 15) { Stop-Host }
    return
  }
  if ($null -eq $text) {
    $script:quiet += 1
  } else {
    $script:quiet = 0
    $state = $text | ConvertFrom-Json
    $open = @($state.overlays)
    if ($open.Count -eq 0) { Stop-Host; return }
    $seen = @{}
    foreach ($o in $open) { $seen[[string]$o.id] = $true; Apply-Overlay $o }
    foreach ($id in @($Windows.Keys)) { if (-not $seen.ContainsKey($id)) { Remove-Panel $id } }
  }

  # Ask less often once nothing has changed for a while; a change, or a panel
  # being moved, brings it back to the quick pace.
  if ($timer) {
    $want = if ($script:quiet -ge 10 -and $Pending.Count -eq 0) { 1500 } else { 700 }
    if ([int]$timer.Interval.TotalMilliseconds -ne $want) { $timer.Interval = [TimeSpan]::FromMilliseconds($want) }
  }

  # Report a move, a resize or a new transparency once it has settled.
  foreach ($id in @($Pending.Keys)) {
    if (([DateTime]::UtcNow - $Pending[$id]).TotalMilliseconds -lt 500) { continue }
    $Pending.Remove($id)
    if ($Windows.ContainsKey($id)) {
      try { Invoke-Host 'PATCH' "/api/overlay-host/overlays/$id/frame" (Frame-Of $Windows[$id]) | Out-Null } catch { }
    }
  }
}

if ($SelfTest) {
  # Everything the real loop does, once, with nothing shown.
  try {
    Tick
    # Asked again at once, before anything changes: the gateway says so (304).
    $report = @{ built = @(); frames = 0; toggled = $false; unchanged = ($null -eq (Get-State)) }
    foreach ($id in @($Windows.Keys)) {
      $e = $Windows[$id]
      $e.Window.Width = $e.Window.Width; $e.Window.Height = $e.Window.Height
      $report.built += @{ id = $id; title = $e.Title.Text; rows = $e.Content.Children.Count }
      if ($env:CLEO_OVERLAY_SNAPSHOT) {
        # Our own panel, rendered to a picture: never the screen, never another program.
        $size = New-Object System.Windows.Size($e.Window.Width, $e.Window.Height)
        $e.Window.Content.Measure($size)
        $e.Window.Content.Arrange((New-Object System.Windows.Rect($size)))
        $e.Window.Content.UpdateLayout()
        $bmp = New-Object System.Windows.Media.Imaging.RenderTargetBitmap([int]$e.Window.Width, [int]$e.Window.Height, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
        $bmp.Render($e.Window.Content)
        $png = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
        $png.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bmp))
        $out = [System.IO.File]::Create((Join-Path $env:CLEO_OVERLAY_SNAPSHOT "$id.png"))
        $png.Save($out); $out.Close()
      }
      $frame = @{ x = [int]$e.Window.Left; y = [int]$e.Window.Top; width = [int]$e.Window.Width; height = [int]$e.Window.Height; opacity = [Math]::Round($e.Window.Opacity, 2) }
      Invoke-Host 'PATCH' "/api/overlay-host/overlays/$id/frame" $frame | Out-Null
      $report.frames += 1
      $first = $e.Content.Children | Where-Object { $_.Tag -is [hashtable] -and $_.Tag.ContainsKey('Item') } | Select-Object -First 1
      if ($first -and -not $report.toggled) {
        Invoke-Host 'POST' "/api/overlay-host/overlays/$id/toggle" @{ item = $first.Tag.Item } | Out-Null
        $report.toggled = $true
      }
    }
    [System.IO.File]::WriteAllText($SelfTest, ($report | ConvertTo-Json -Compress -Depth 5), [System.Text.Encoding]::UTF8)
    exit 0
  } catch {
    [System.IO.File]::WriteAllText($SelfTest, (@{ error = "$_" } | ConvertTo-Json -Compress), [System.Text.Encoding]::UTF8)
    exit 1
  }
}

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(700)
$timer.Add_Tick({ Tick })
Tick
# Nothing open, or no gateway yet: leave; the gateway starts it again when needed.
if ($Windows.Count -eq 0) { exit 0 }
$timer.Start()
[System.Windows.Threading.Dispatcher]::Run()
