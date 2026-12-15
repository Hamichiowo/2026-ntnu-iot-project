"""Generate metadata-free web and Android branding from the supplied artwork."""
import argparse
from pathlib import Path
from PIL import Image, ImageOps

parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
with Image.open(args.source) as opened:
    if opened.width * opened.height > 16_000_000:
        raise ValueError('Logo exceeds the pixel limit')
    pixels = ImageOps.exif_transpose(opened).convert('RGB')
    logo = Image.new('RGB', pixels.size)
    logo.paste(pixels)

brand = root / 'assets/branding'
brand.mkdir(parents=True, exist_ok=True)
logo.save(brand / 'logo-source.png', optimize=True)
web = root / 'web/public/branding'
web.mkdir(parents=True, exist_ok=True)
for filename, size in [('logo.png', 512), ('favicon-32.png', 32), ('apple-touch-icon.png', 180)]:
    ImageOps.fit(logo, (size, size), method=Image.Resampling.LANCZOS).save(web / filename, optimize=True)

res = root / 'android/app/src/main/res'
(res / 'drawable-nodpi').mkdir(parents=True, exist_ok=True)
ImageOps.fit(logo, (512, 512), method=Image.Resampling.LANCZOS).save(res / 'drawable-nodpi/brand_logo.png', optimize=True)
# Keep the entire supplied mark inside the adaptive icon's central safe zone.
foreground = Image.new('RGBA', (432, 432), (0, 0, 0, 0))
foreground.paste(ImageOps.fit(logo, (288, 288), method=Image.Resampling.LANCZOS), (72, 72))
foreground.save(res / 'drawable-nodpi/ic_launcher_foreground.png', optimize=True)
for density, size in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
    directory = res / ('mipmap-' + density)
    directory.mkdir(parents=True, exist_ok=True)
    ImageOps.fit(logo, (size, size), method=Image.Resampling.LANCZOS).save(directory / 'ic_launcher.png', optimize=True)
print('Generated metadata-free branding for web and Android.')
