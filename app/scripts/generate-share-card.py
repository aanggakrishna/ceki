from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "app/client/public"
OUT = PUBLIC / "share-card.png"
W, H = 1200, 630

# Emerald felt gradient with a subtle gold glow behind the fan.
canvas = Image.new("RGB", (W, H))
pixels = canvas.load()
for y in range(H):
    for x in range(W):
        t = (x / W * .35 + y / H * .65)
        glow = max(0, 1 - math.sqrt(((x - 930) / 540) ** 2 + ((y - 320) / 420) ** 2))
        c1, c2 = (24, 78, 61), (5, 24, 19)
        pixels[x, y] = tuple(int(c1[i] * (1-t) + c2[i] * t + (39, 30, 13)[i] * glow * .35) for i in range(3))

draw = ImageDraw.Draw(canvas)
draw.rounded_rectangle((24, 24, 1176, 606), radius=26, outline=(200,166,82,180), width=2)

# Brand wordmark.
logo = Image.open(PUBLIC / "ceki-logo.png").convert("RGBA")
logo.thumbnail((282, 128), Image.Resampling.LANCZOS)
canvas.paste(logo, (76, 58), logo)

sans = "/System/Library/Fonts/Supplemental/Arial.ttf"
sans_bold = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
serif_bold = "/System/Library/Fonts/Supplemental/Georgia Bold.ttf"
def font(path, size):
    try: return ImageFont.truetype(path, size)
    except OSError: return ImageFont.load_default()

draw.text((82, 226), "PERMAINAN KARTU BALI", font=font(sans_bold, 21), fill=(91,216,166), spacing=4)
draw.text((78, 265), "Warisan budaya Bali", font=font(serif_bold, 50), fill=(255,240,204))
draw.text((82, 335), "Bermain bersama, belajar, dan jalin pertemanan.", font=font(sans, 23), fill=(194,211,200))
draw.rounded_rectangle((82, 405, 382, 461), radius=28, fill=(232,195,106))
draw.text((232, 433), "CEKIBALI.WEB.ID", font=font(sans_bold, 18), fill=(18,42,34), anchor="mm")

# Actual Kunci, Kobar and Cina card artwork, with Kobar in front.
card_paths = [
    (PUBLIC / "cards/honor/red_flower.jpg", 742, 139, 178, 384, -13),
    (PUBLIC / "cards/honor/white_flower.jpg", 971, 139, 178, 384, 13),
]
def paste_card(path, x, y, width, height, angle):
    card = Image.open(path).convert("RGBA").resize((width, height), Image.Resampling.LANCZOS)
    card = card.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    shadow = Image.new("RGBA", card.size, (0,0,0,0))
    shadow.putalpha(card.getchannel("A").point(lambda alpha: int(alpha * .62)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(15))
    canvas.paste(shadow, (x - (card.width-width)//2 + 8, y + 14), shadow)
    canvas.paste(card, (x - (card.width-width)//2, y), card)

for path, x, y, width, height, angle in card_paths:
    paste_card(path, x, y, width, height, angle)
paste_card(PUBLIC / "cards/honor/old_thousand.jpg", 853, 108, 190, 410, 0)

# Export the raster OG image.
canvas.save(OUT, "PNG", optimize=True)

# Keep a matching SVG source which points to the same public app assets.
svg = '''<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="felt" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#194f41"/><stop offset="1" stop-color="#071d18"/></linearGradient><radialGradient id="glow"><stop stop-color="#e8c36a" stop-opacity=".2"/><stop offset="1" stop-color="#e8c36a" stop-opacity="0"/></radialGradient><filter id="shadow" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#000" flood-opacity=".48"/></filter></defs>
<rect width="1200" height="630" rx="36" fill="url(#felt)"/><ellipse cx="910" cy="320" rx="380" ry="330" fill="url(#glow)"/><rect x="24" y="24" width="1152" height="582" rx="26" fill="none" stroke="#c8a652" stroke-opacity=".55" stroke-width="2"/>
<image href="/ceki-logo.png" x="76" y="58" width="282" height="128" preserveAspectRatio="xMidYMid meet"/>
<text x="82" y="246" fill="#68d5aa" font-family="Arial,sans-serif" font-size="21" font-weight="700" letter-spacing="4">PERMAINAN KARTU BALI</text><text x="78" y="323" fill="#fff0cf" font-family="Georgia,serif" font-size="50" font-weight="700">Warisan budaya Bali</text><text x="82" y="375" fill="#c2d3c8" font-family="Arial,sans-serif" font-size="23">Bermain bersama, belajar, dan jalin pertemanan.</text><rect x="82" y="405" width="300" height="56" rx="28" fill="#e8c36a"/><text x="232" y="440" text-anchor="middle" fill="#122a22" font-family="Arial,sans-serif" font-size="18" font-weight="700">CEKIBALI.WEB.ID</text>
<g filter="url(#shadow)"><image href="/cards/honor/red_flower.jpg" x="742" y="139" width="178" height="384" transform="rotate(-13 831 331)"/><image href="/cards/honor/white_flower.jpg" x="971" y="139" width="178" height="384" transform="rotate(13 1060 331)"/><image href="/cards/honor/old_thousand.jpg" x="853" y="108" width="190" height="410"/></g>
</svg>'''
(PUBLIC / "share-card.svg").write_text(svg, encoding="utf-8")
print(f"Generated {OUT}")
