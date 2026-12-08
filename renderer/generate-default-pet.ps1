$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

$packDir = Join-Path $env:USERPROFILE ".omp\omp-pet-packs\default-pet"
New-Item -ItemType Directory -Force -Path $packDir | Out-Null

$csCode = @"
using System;
using System.Drawing;
using System.Drawing.Imaging;

public static class PiBotSpriteGenerator
{
    const int CellW = 192;
    const int CellH = 208;
    const int Cols = 8;
    const int Rows = 11;
    const int Scale = 8; // 24 x 26 logical grid => 192 x 208 exact!
    const int GridW = 24;
    const int GridH = 26;

    // Palette
    static readonly Color Transparent = Color.FromArgb(0, 0, 0, 0);
    static readonly Color Shadow      = Color.FromArgb(72, 18, 24, 38);
    static readonly Color Outline     = Color.FromArgb(255, 24, 28, 42);
    static readonly Color BodyMain    = Color.FromArgb(255, 232, 240, 252);
    static readonly Color BodyLight   = Color.FromArgb(255, 250, 252, 255);
    static readonly Color BodyShade   = Color.FromArgb(255, 178, 194, 218);
    static readonly Color AccentBlue  = Color.FromArgb(255, 76, 132, 238);
    static readonly Color AccentDark  = Color.FromArgb(255, 48, 86, 174);
    static readonly Color VisorBg     = Color.FromArgb(255, 22, 32, 52);
    static readonly Color VisorRim    = Color.FromArgb(255, 44, 62, 92);
    static readonly Color EyeCyan     = Color.FromArgb(255, 72, 240, 255);
    static readonly Color EyeBright   = Color.FromArgb(255, 210, 255, 255);
    static readonly Color EyeGreen    = Color.FromArgb(255, 86, 240, 148);
    static readonly Color EyeAmber    = Color.FromArgb(255, 255, 206, 74);
    static readonly Color EyeRed      = Color.FromArgb(255, 255, 92, 102);
    static readonly Color CheekPink   = Color.FromArgb(255, 255, 142, 172);
    static readonly Color GoldSpark   = Color.FromArgb(255, 255, 224, 96);
    static readonly Color DustGray    = Color.FromArgb(180, 210, 222, 238);
    static readonly Color SmokeGray   = Color.FromArgb(170, 140, 150, 168);

    class CellCanvas
    {
        public Color[,] Grid = new Color[GridW, GridH];

        public CellCanvas()
        {
            for (int x = 0; x < GridW; x++)
                for (int y = 0; y < GridH; y++)
                    Grid[x, y] = Transparent;
        }

        public void Px(int x, int y, Color c)
        {
            if (x >= 0 && x < GridW && y >= 0 && y < GridH)
                Grid[x, y] = c;
        }

        public void Rect(int x, int y, int w, int h, Color c)
        {
            for (int ix = x; ix < x + w; ix++)
                for (int iy = y; iy < y + h; iy++)
                    Px(ix, iy, c);
        }

        public void MirrorHorizontal()
        {
            var copy = new Color[GridW, GridH];
            for (int x = 0; x < GridW; x++)
                for (int y = 0; y < GridH; y++)
                    copy[GridW - 1 - x, y] = Grid[x, y];
            Grid = copy;
        }

        public void BlitTo(Bitmap bmp, int col, int row)
        {
            int ox = col * CellW;
            int oy = row * CellH;
            for (int gx = 0; gx < GridW; gx++)
            {
                for (int gy = 0; gy < GridH; gy++)
                {
                    Color c = Grid[gx, gy];
                    if (c.A == 0) continue;
                    int px0 = ox + gx * Scale;
                    int py0 = oy + gy * Scale;
                    for (int dx = 0; dx < Scale; dx++)
                        for (int dy = 0; dy < Scale; dy++)
                            bmp.SetPixel(px0 + dx, py0 + dy, c);
                }
            }
        }
    }

    static void DrawShadow(CellCanvas g, int cx, int halfW)
    {
        for (int x = cx - halfW; x <= cx + halfW; x++)
            g.Px(x, 24, Shadow);
        for (int x = cx - halfW + 1; x <= cx + halfW - 1; x++)
            g.Px(x, 23, Shadow);
    }

    static void DrawPiBotBase(
        CellCanvas g,
        int dx,
        int dy,
        Color ledColor,
        Color eyeColor,
        int eyeDx,
        int eyeDy,
        string eyeStyle,      // "normal", "blink", "happy", "dead", "focused", "wide"
        int leftArmY,
        int rightArmY,
        bool rightArmUp,
        int leftFootDx,
        int leftFootDy,
        int rightFootDx,
        int rightFootDy,
        int antLeanDx,
        int squash
    )
    {
        // Antenna stem & glowing bulb
        int ax = 12 + dx + antLeanDx;
        int ay = 2 + dy + squash;
        g.Px(ax, ay + 2, Outline);
        g.Px(ax, ay + 3, Outline);
        g.Rect(ax - 1, ay, 3, 2, Outline);
        g.Px(ax, ay, ledColor);
        g.Px(ax, ay + 1, ledColor);

        // Cat-robot ears
        int hy = 6 + dy + squash;
        // Left ear
        g.Rect(5 + dx, hy - 1, 3, 2, Outline);
        g.Px(6 + dx, hy, AccentBlue);
        // Right ear
        g.Rect(16 + dx, hy - 1, 3, 2, Outline);
        g.Px(17 + dx, hy, AccentBlue);

        // Head rounded box (x: 5..18, y: hy..hy+8)
        int headH = 9 - squash;
        g.Rect(5 + dx, hy, 14, headH, Outline);
        g.Rect(4 + dx, hy + 1, 16, headH - 2, Outline);
        // Head fill
        g.Rect(6 + dx, hy + 1, 12, headH - 2, BodyMain);
        g.Rect(5 + dx, hy + 2, 14, headH - 4, BodyMain);
        // Top highlight & bottom shade
        g.Rect(6 + dx, hy + 1, 12, 1, BodyLight);
        g.Rect(6 + dx, hy + headH - 2, 12, 1, BodyShade);

        // Visor screen inside head
        int vx = 6 + dx;
        int vy = hy + 2;
        int vw = 12;
        int vh = Math.Max(4, headH - 4);
        g.Rect(vx, vy, vw, vh, VisorBg);
        g.Rect(vx, vy, vw, 1, VisorRim);

        // Eyes inside visor
        int lex = vx + 2 + eyeDx;
        int rex = vx + 8 + eyeDx;
        int ey  = vy + 1 + eyeDy;
        // Clamp eyes inside visor
        lex = Math.Max(vx + 1, Math.Min(vx + vw - 7, lex));
        rex = lex + 5;
        ey  = Math.Max(vy + 1, Math.Min(vy + vh - 2, ey));

        if (eyeStyle == "blink")
        {
            g.Rect(lex, ey + 1, 2, 1, eyeColor);
            g.Rect(rex, ey + 1, 2, 1, eyeColor);
        }
        else if (eyeStyle == "happy")
        {
            g.Px(lex, ey + 1, eyeColor);
            g.Px(lex + 1, ey, eyeColor);
            g.Px(lex + 2, ey + 1, eyeColor);
            g.Px(rex - 1, ey + 1, eyeColor);
            g.Px(rex, ey, eyeColor);
            g.Px(rex + 1, ey + 1, eyeColor);
            g.Px(vx + 1, vy + vh - 1, CheekPink);
            g.Px(vx + vw - 2, vy + vh - 1, CheekPink);
        }
        else if (eyeStyle == "dead")
        {
            g.Px(lex, ey, EyeRed); g.Px(lex + 2, ey, EyeRed);
            g.Px(lex + 1, ey + 1, EyeRed);
            g.Px(lex, ey + 2, EyeRed); g.Px(lex + 2, ey + 2, EyeRed);

            g.Px(rex - 1, ey, EyeRed); g.Px(rex + 1, ey, EyeRed);
            g.Px(rex, ey + 1, EyeRed);
            g.Px(rex - 1, ey + 2, EyeRed); g.Px(rex + 1, ey + 2, EyeRed);
        }
        else if (eyeStyle == "focused")
        {
            g.Rect(lex, ey, 3, 2, eyeColor);
            g.Rect(rex - 1, ey, 3, 2, eyeColor);
            g.Px(lex + 1, ey, EyeBright);
            g.Px(rex, ey, EyeBright);
            // Tiny glowing mouth bar
            g.Rect(vx + 5, vy + vh - 1, 2, 1, eyeColor);
        }
        else if (eyeStyle == "wide")
        {
            g.Rect(lex, ey, 2, 2, eyeColor);
            g.Rect(rex, ey, 2, 2, eyeColor);
            g.Px(lex, ey, EyeBright);
            g.Px(rex, ey, EyeBright);
            g.Px(vx + 5, vy + vh - 1, CheekPink);
            g.Px(vx + 6, vy + vh - 1, CheekPink);
        }
        else // normal
        {
            g.Rect(lex, ey, 2, 2, eyeColor);
            g.Rect(rex, ey, 2, 2, eyeColor);
            g.Px(lex, ey, EyeBright);
            g.Px(rex, ey, EyeBright);
        }

        // Torso (below head)
        int by = hy + headH;
        g.Rect(7 + dx, by, 10, 6, Outline);
        g.Rect(8 + dx, by + 1, 8, 4, BodyMain);
        g.Rect(8 + dx, by + 4, 8, 1, BodyShade);
        // Chest badge (Pi accent)
        g.Rect(10 + dx, by + 1, 4, 3, AccentDark);
        g.Rect(11 + dx, by + 2, 2, 1, ledColor);

        // Left arm
        int lay = by + 1 + leftArmY;
        g.Rect(4 + dx, lay, 3, 4, Outline);
        g.Rect(5 + dx, lay + 1, 2, 2, AccentBlue);

        // Right arm
        if (rightArmUp)
        {
            int ray = by - 4 + rightArmY;
            g.Rect(17 + dx, ray, 3, 5, Outline);
            g.Rect(18 + dx, ray + 1, 1, 3, AccentBlue);
        }
        else
        {
            int ray = by + 1 + rightArmY;
            g.Rect(17 + dx, ray, 3, 4, Outline);
            g.Rect(17 + dx, ray + 1, 2, 2, AccentBlue);
        }

        // Feet
        int fy = by + 6;
        g.Rect(7 + dx + leftFootDx, fy + leftFootDy, 4, 3, Outline);
        g.Rect(8 + dx + leftFootDx, fy + 1 + leftFootDy, 2, 1, AccentBlue);

        g.Rect(13 + dx + rightFootDx, fy + rightFootDy, 4, 3, Outline);
        g.Rect(14 + dx + rightFootDx, fy + 1 + rightFootDy, 2, 1, AccentBlue);
    }

    static void DrawRunningRight(CellCanvas g, int frame)
    {
        int[] bob = { 0, -1, -1, 0, 0, -1, -1, 0 };
        int[] lfDx = { -2, -1, 1, 2, 2, 1, -1, -2 };
        int[] lfDy = { 0, -1, -1, 0, 0, 0, 0, 0 };
        int[] rfDx = { 2, 1, -1, -2, -2, -1, 1, 2 };
        int[] rfDy = { 0, 0, 0, 0, 0, -1, -1, 0 };
        int[] armL = { -1, 0, 1, 1, 0, -1, -1, 0 };
        int[] armR = { 1, 0, -1, -1, 0, 1, 1, 0 };

        DrawShadow(g, 12, 6);
        // Dust puff behind
        if (frame % 2 == 0)
        {
            g.Rect(2, 21, 2, 2, DustGray);
            g.Px(4, 22, DustGray);
        }
        else
        {
            g.Px(1, 20, DustGray);
            g.Rect(3, 22, 2, 1, DustGray);
        }

        DrawPiBotBase(g, 1, bob[frame], EyeCyan, EyeCyan, 1, 0, "focused",
            armL[frame], armR[frame], false,
            lfDx[frame], lfDy[frame], rfDx[frame], rfDy[frame], -2, 0);
    }

    public static void Generate(string outputPath)
    {
        using (var bmp = new Bitmap(Cols * CellW, Rows * CellH, PixelFormat.Format32bppArgb))
        {
            // Explicitly clear transparent
            using (var gfx = Graphics.FromImage(bmp))
            {
                gfx.Clear(Color.Transparent);
            }

            // Row 0: idle (6 frames + col 6 neutral gaze)
            for (int f = 0; f < 6; f++)
            {
                var g = new CellCanvas();
                int dy = (f == 1 || f == 4) ? 1 : 0;
                int squash = (f == 4) ? 1 : 0;
                string eye = (f == 2) ? "blink" : "normal";
                Color led = (f % 2 == 0) ? EyeCyan : EyeBright;
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, 0, dy, led, EyeCyan, 0, 0, eye, 0, 0, false, 0, 0, 0, 0, (f == 3 ? 1 : 0), squash);
                g.BlitTo(bmp, f, 0);
            }
            // Row 0 Col 6: neutral gaze frame
            {
                var g = new CellCanvas();
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, 0, 0, EyeCyan, EyeCyan, 0, 0, "normal", 0, 0, false, 0, 0, 0, 0, 0, 0);
                g.BlitTo(bmp, 6, 0);
            }

            // Row 1: running-right (8 frames)
            for (int f = 0; f < 8; f++)
            {
                var g = new CellCanvas();
                DrawRunningRight(g, f);
                g.BlitTo(bmp, f, 1);
            }

            // Row 2: running-left (8 frames - mirrored running-right)
            for (int f = 0; f < 8; f++)
            {
                var g = new CellCanvas();
                DrawRunningRight(g, f);
                g.MirrorHorizontal();
                g.BlitTo(bmp, f, 2);
            }

            // Row 3: waving (4 frames)
            for (int f = 0; f < 4; f++)
            {
                var g = new CellCanvas();
                int armWave = (f % 2 == 0) ? -1 : 1;
                int dy = (f == 1 || f == 3) ? -1 : 0;
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, 0, dy, GoldSpark, EyeCyan, 0, 0, "happy", 0, armWave, true, 0, 0, 0, 0, (f % 2 == 0 ? 1 : -1), 0);
                // Sparkle near waving hand
                int sx = 20 + (f % 2);
                int sy = 7 - (f % 2);
                g.Px(sx, sy, GoldSpark);
                g.Px(sx - 1, sy, GoldSpark);
                g.Px(sx + 1, sy, GoldSpark);
                g.Px(sx, sy - 1, GoldSpark);
                g.Px(sx, sy + 1, GoldSpark);
                g.BlitTo(bmp, f, 3);
            }

            // Row 4: jumping (5 frames)
            {
                int[] jDy = { 1, -2, -4, -2, 1 };
                int[] jSq = { 1, 0, 0, 0, 1 };
                int[] shW = { 7, 5, 4, 5, 7 };
                for (int f = 0; f < 5; f++)
                {
                    var g = new CellCanvas();
                    DrawShadow(g, 12, shW[f]);
                    bool armsUp = (f == 1 || f == 2 || f == 3);
                    string eye = (f == 2) ? "happy" : "wide";
                    DrawPiBotBase(g, 0, jDy[f], GoldSpark, EyeCyan, 0, (f == 2 ? -1 : 0), eye,
                        armsUp ? -2 : 1, armsUp ? -1 : 1, armsUp,
                        0, (f == 2 ? -1 : 0), 0, (f == 2 ? -1 : 0), 0, jSq[f]);
                    if (f == 2)
                    {
                        g.Px(3, 5, GoldSpark); g.Px(20, 5, GoldSpark);
                        g.Px(4, 3, EyeBright); g.Px(19, 3, EyeBright);
                    }
                    if (f == 4)
                    {
                        g.Rect(4, 22, 2, 1, DustGray);
                        g.Rect(18, 22, 2, 1, DustGray);
                    }
                    g.BlitTo(bmp, f, 4);
                }
            }

            // Row 5: failed (8 frames)
            for (int f = 0; f < 8; f++)
            {
                var g = new CellCanvas();
                int shake = (f % 2 == 0) ? -1 : 1;
                if (f >= 5) shake = 0;
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, shake, 1, EyeRed, EyeRed, 0, 0, "dead", 1, 1, false, 0, 0, 0, 0, shake, 1);
                // Red exclamation or smoke puff
                if (f < 4)
                {
                    g.Rect(19, 3, 2, 3, EyeRed);
                    g.Rect(19, 7, 2, 1, EyeRed);
                }
                else
                {
                    int smY = 4 - (f - 4);
                    g.Rect(11, Math.Max(0, smY), 3, 2, SmokeGray);
                    g.Px(13, Math.Max(0, smY - 1), SmokeGray);
                }
                g.BlitTo(bmp, f, 5);
            }

            // Row 6: waiting (6 frames)
            for (int f = 0; f < 6; f++)
            {
                var g = new CellCanvas();
                int tap = (f == 2 || f == 5) ? -1 : 0;
                int lookX = (f < 3) ? -1 : 1;
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, 0, 0, EyeAmber, EyeAmber, lookX, 0, "normal", 0, 0, false, 0, 0, 0, tap, lookX, 0);
                // Animated waiting dots above head
                int dots = (f % 3) + 1;
                for (int d = 0; d < dots; d++)
                {
                    g.Rect(16 + d * 2, 3, 1, 2, EyeAmber);
                }
                g.BlitTo(bmp, f, 6);
            }

            // Row 7: running / working (6 frames)
            for (int f = 0; f < 6; f++)
            {
                var g = new CellCanvas();
                int dy = (f % 2 == 0) ? 0 : -1;
                int lArm = (f % 2 == 0) ? -1 : 0;
                int rArm = (f % 2 == 0) ? 0 : -1;
                Color led = (f % 2 == 0) ? EyeCyan : GoldSpark;
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, 0, dy, led, EyeCyan, (f % 3) - 1, 0, "focused", lArm, rArm, false, 0, 0, 0, 0, (f % 2 == 0 ? 1 : -1), 0);
                // Floating holographic code sparks around character
                g.Rect(2, 10 + (f % 3), 2, 1, EyeCyan);
                g.Rect(20, 11 + ((f + 1) % 3), 2, 1, EyeGreen);
                g.Px(3, 7 + ((f + 2) % 2), EyeBright);
                g.Px(21, 7 + (f % 2), GoldSpark);
                g.BlitTo(bmp, f, 7);
            }

            // Row 8: review / completed (6 frames)
            for (int f = 0; f < 6; f++)
            {
                var g = new CellCanvas();
                int dy = (f == 1 || f == 4) ? -1 : 0;
                DrawShadow(g, 12, 6);
                DrawPiBotBase(g, 0, dy, EyeGreen, EyeGreen, 0, 0, "happy", 0, (f % 2 == 0 ? 0 : -1), true, 0, 0, 0, 0, 0, 0);
                // Green checkmark floating on upper-right
                int cy = 2 + (f % 2);
                g.Px(18, cy + 2, EyeGreen);
                g.Px(19, cy + 3, EyeGreen);
                g.Px(20, cy + 2, EyeGreen);
                g.Px(21, cy + 1, EyeGreen);
                g.Px(22, cy, EyeGreen);
                g.BlitTo(bmp, f, 8);
            }

            // Row 9 & 10: 16 look directions (0 deg = Up / 12 o'clock, clockwise by 22.5 deg)
            for (int idx = 0; idx < 16; idx++)
            {
                double rad = (idx * 22.5) * Math.PI / 180.0;
                double vx = Math.Sin(rad);
                double vy = -Math.Cos(rad);
                int eyeDx = (int)Math.Round(vx * 2.0);
                int eyeDy = (int)Math.Round(vy * 1.0);
                int antDx = (int)Math.Round(vx * 2.0);
                int bodyDx = (int)Math.Round(vx * 1.0);

                var g = new CellCanvas();
                DrawShadow(g, 12 + bodyDx, 6);
                DrawPiBotBase(g, bodyDx, 0, EyeCyan, EyeCyan, eyeDx, eyeDy, "normal", 0, 0, false, 0, 0, 0, 0, antDx, 0);
                int row = (idx < 8) ? 9 : 10;
                int col = idx % 8;
                g.BlitTo(bmp, col, row);
            }

            bmp.Save(outputPath, ImageFormat.Png);
        }
    }
}
"@

Add-Type -TypeDefinition $csCode -ReferencedAssemblies @("System.Drawing")

$pngPath = Join-Path $packDir "spritesheet.png"
[PiBotSpriteGenerator]::Generate($pngPath)

$petJson = [ordered]@{
    id                  = "default-pet"
    displayName         = "Pi-Bot"
    description         = "Original crisp pixel-art Pi-Bot companion (Codex v2, 1536x2288 RGBA PNG)."
    spriteVersionNumber = 2
    spritesheetPath     = "spritesheet.png"
} | ConvertTo-Json -Depth 4

$petJsonPath = Join-Path $packDir "pet.json"
[IO.File]::WriteAllText($petJsonPath, $petJson + "`n", (New-Object System.Text.UTF8Encoding($false)))

# Verify image dimensions and pixel format
$img = [System.Drawing.Image]::FromFile($pngPath)
try {
    Write-Output "Generated: $pngPath"
    Write-Output "Dimensions: $($img.Width)x$($img.Height)"
    Write-Output "PixelFormat: $($img.PixelFormat)"
} finally {
    $img.Dispose()
}
Write-Output "Manifest: $petJsonPath"
