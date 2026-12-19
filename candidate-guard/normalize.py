"""Decode only after antivirus acceptance, in a resource-limited child process."""
import hashlib
import json
import resource
import sys
import warnings
from pathlib import Path
from PIL import Image, ImageOps

resource.setrlimit(resource.RLIMIT_AS, (384 * 1024 * 1024, 384 * 1024 * 1024))
resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
Image.MAX_IMAGE_PIXELS = 24_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
source, destination = map(Path, sys.argv[1:3])
with Image.open(source) as probe:
    if probe.format not in {'JPEG', 'PNG', 'WEBP'} or getattr(probe, 'n_frames', 1) != 1:
        raise ValueError('unsupported format or animation')
    if min(probe.size) < 64 or probe.width * probe.height > Image.MAX_IMAGE_PIXELS:
        raise ValueError('invalid dimensions')
    probe.verify()
with Image.open(source) as decoded:
    decoded.load()
    ImageOps.exif_transpose(decoded, in_place=True)
    decoded.thumbnail((512, 512), Image.Resampling.LANCZOS)
    rgba = decoded.convert('RGBA')
    image = Image.new('RGB', rgba.size, 'white')
    image.paste(rgba, mask=rgba.getchannel('A'))
    rgba.close()
    image.thumbnail((512, 512), Image.Resampling.LANCZOS)
    clean = Image.new('RGB', image.size)
    clean.paste(image)
    clean.save(destination, 'JPEG', quality=88, exif=b'')
    gray = clean.convert('L').resize((9, 8))
    pixels = list(gray.getdata())
    dhash = sum(int(pixels[y * 9 + x + 1] > pixels[y * 9 + x]) << (y * 8 + x) for y in range(8) for x in range(8))
    size = clean.size
with Image.open(destination) as verified:
    if verified.getexif():
        raise ValueError('metadata remains')
    verified.verify()
raw = destination.read_bytes()
if len(raw) > 512 * 1024:
    raise ValueError('normalized image too large')
print(json.dumps({'width': size[0], 'height': size[1], 'sha256': hashlib.sha256(raw).hexdigest(), 'dhash': f'{dhash:016x}'}))
