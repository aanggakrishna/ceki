from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "app/client/public"
CARDS = ROOT / "honor"

def card_layer(path: Path, width: int, height: int, angle: float):
    card = Image.open(path).convert("RGBA").resize((width, height), Image.Resampling.LANCZOS)
    return card.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)

def render_icon(size: int, maskable: bool = False):
    scale = size / 512
    image = Image.new("RGBA", (size, size), (9, 48, 34, 255))
    pixels = image.load()
    for y in range(size):
        for x in range(size):
            dx, dy = x/size-.5, y/size-.46
            glow = max(0, 1 - ((dx/.72)**2 + (dy/.72)**2))
            pixels[x,y] = (int(6+15*glow), int(34+57*glow), int(25+37*glow), 255)
    draw = ImageDraw.Draw(image)
    margin = int(4*scale) if maskable else int(13*scale)
    draw.rounded_rectangle((margin, margin, size-margin, size-margin), radius=int(48*scale), outline=(226,194,124,255), width=max(1,int(4*scale)))

    width, height = int(119*scale), int(257*scale)
    centers = [int(146*scale), int(256*scale), int(366*scale)]
    y = int(128*scale)
    cards = [
        card_layer(CARDS / "red_flower.jpg", width, height, -13),
        card_layer(CARDS / "old_thousand.jpg", width, height, 0),
        card_layer(CARDS / "white_flower.jpg", width, height, 13),
    ]
    for index in [0, 2, 1]:
        card = cards[index]
        x = centers[index] - card.width//2
        top = y + (int(13*scale) if index != 1 else 0)
        shadow = Image.new("RGBA", card.size, (0,0,0,0))
        shadow.putalpha(card.getchannel("A").point(lambda a: int(a*.42)))
        shadow = shadow.filter(ImageFilter.GaussianBlur(max(1,int(5*scale))))
        image.alpha_composite(shadow, (x+int(4*scale), top+int(6*scale)))
        image.alpha_composite(card, (x, top))
    return image

render_icon(512).save(PUBLIC / "pwa-512.png", optimize=True)
render_icon(192).save(PUBLIC / "pwa-192.png", optimize=True)
render_icon(512, maskable=True).save(PUBLIC / "pwa-maskable-512.png", optimize=True)
render_icon(180).convert("RGB").save(PUBLIC / "apple-touch-icon.png", optimize=True)
render_icon(48).save(PUBLIC / "favicon.png", optimize=True)
print("Updated PWA, Apple touch and favicon assets with the new Kobar fan.")
