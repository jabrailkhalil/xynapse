# Windows setup artwork. Render each DPI variant at build time.
param([Parameter(Mandatory)][string]$Destination)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$mint = [Drawing.Color]::FromArgb(191, 255, 220)
$ink = [Drawing.Color]::FromArgb(9, 13, 14)
$accent = [Drawing.SolidBrush]::new($mint)
$dark = [Drawing.SolidBrush]::new($ink)
$font = [Drawing.Font]::new('Segoe UI', 22, [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
$center = [Drawing.StringFormat]::new()
$center.Alignment = [Drawing.StringAlignment]::Center

function Draw-XynapseMark([Drawing.Graphics]$graphics, [float]$size, [float]$centerX, [float]$centerY) {
    $state = $graphics.Save()
    $graphics.TranslateTransform($centerX, $centerY)
    $graphics.ScaleTransform($size / 341, $size / 341)
    $graphics.TranslateTransform(-267, -266)
    foreach ($shape in @('123,129 163,129 204,205 265,129 306,129 221,235 277,337 238,337 198,263 138,337 97,337 182,233',
                         '264,187 303,187 341,274 398,187 438,187 294,402 255,402 319,305')) {
        $points = foreach ($p in $shape.Split(' ')) {
            $pair = $p.Split(',')
            [Drawing.PointF]::new([float]$pair[0], [float]$pair[1])
        }
        $graphics.FillPolygon($accent, [Drawing.PointF[]]$points)
    }
    $graphics.Restore($state)
}

try {
    foreach ($variant in @('big', 'small')) {
        foreach ($scale in @(100,125,150,175,200,225,250)) {
            $large = $variant -eq 'big'
            $w = if ($large) { 164 } else { 55 }
            $h = if ($large) { 314 } else { 55 }
            $image = [Drawing.Bitmap]::new([int]($w*$scale/100), [int]($h*$scale/100), [Drawing.Imaging.PixelFormat]::Format24bppRgb)
            $g = [Drawing.Graphics]::FromImage($image)
            try {
                $g.ScaleTransform($image.Width/$w, $image.Height/$h)
                $g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
                $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
                if ($large) {
                    $g.Clear($ink)
                    Draw-XynapseMark $g 74 82 85
                    $g.DrawString('Xynapse', $font, [Drawing.Brushes]::White, [Drawing.PointF]::new(82, 126), $center)
                    foreach ($i in 0..15) {
                        $pen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(70 + 7*$i, 148, 252, 206), 0.9)
                        foreach ($side in -1,1) {
                            $g.DrawBezier($pen, -12, (260+$side*(86-4*$i)), 55, (260+$side*(80-5*$i)), 109, (260-$side*(80-5*$i)), 176, (260-$side*(86-4*$i)))
                        }
                        $pen.Dispose()
                    }
                    $g.FillEllipse($accent, 78, 256, 8, 8)
                } else {
                    $g.Clear([Drawing.Color]::White)
                    $g.FillEllipse($dark, 1, 1, 53, 53)
                    Draw-XynapseMark $g 33 27 28
                }
                $image.Save((Join-Path $Destination "inno-$variant-$scale.bmp"), [Drawing.Imaging.ImageFormat]::Bmp)
            } finally { $g.Dispose(); $image.Dispose() }
        }
    }
} finally { $font.Dispose(); $accent.Dispose(); $center.Dispose(); $dark.Dispose() }
