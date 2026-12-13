# CS405 Project 2 · Space Racer — texture generator.
# Every texture in assets/textures/ is made by this script (no downloaded images).
# Run:  python3 tools/make_textures.py      (needs numpy and Pillow)
#
# Conventions (the same as the Week 9 race game's sky and sphUV):
#   equirectangular pictures: column → longitude  lon = atan2(z, x),  u = lon / 2π + ½
#                             row    → latitude   lat = asin(y),      v = lat / π + ½   (top row = north)
#   colour pictures are written as sRGB 8-bit; normal maps store n · 0.5 + 0.5 (linear data, not colour).
import os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'textures')
os.makedirs(OUT, exist_ok=True)
SUN_DIR = np.array([0.62, 0.62, -0.48]); SUN_DIR /= np.linalg.norm(SUN_DIR)   # must match src/main.js


# ---------------------------------------------------------------- noise
def value_noise3(x, y, z, seed):
    """3D value noise: random values on the integer lattice, smoothly (smoothstep) interpolated."""
    rng = np.random.default_rng(seed)
    perm = rng.permutation(256)
    vals = rng.random(256)
    X, Y, Z = np.floor(x).astype(int), np.floor(y).astype(int), np.floor(z).astype(int)
    fx, fy, fz = x - X, y - Y, z - Z
    sx, sy, sz = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)
    def h(i, j, k):
        return vals[perm[(perm[(perm[i & 255] + j) & 255] + k) & 255]]
    def lerp(a, b, t): return a + (b - a) * t
    c00 = lerp(h(X, Y, Z), h(X + 1, Y, Z), sx)
    c10 = lerp(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), sx)
    c01 = lerp(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), sx)
    c11 = lerp(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), sx)
    return lerp(lerp(c00, c10, sy), lerp(c01, c11, sy), sz)


def fbm3(x, y, z, seed, octaves=5, freq=1.0, gain=0.5):
    """fractal sum of value noise: each octave twice as fine and half as strong; result ≈ 0…1"""
    s, amp, norm = 0.0, 1.0, 0.0
    for o in range(octaves):
        s = s + amp * value_noise3(x * freq + 17.3 * o, y * freq - 9.1 * o, z * freq + 3.7 * o, seed + o)
        norm += amp; amp *= gain; freq *= 2.03
    return s / norm


def sphere_dirs(w, h):
    """unit direction of every texel of a w × h equirectangular picture"""
    u = (np.arange(w) + 0.5) / w
    v = 1 - (np.arange(h) + 0.5) / h                      # top row = v ≈ 1 = north
    lon = (u - 0.5) * 2 * np.pi
    lat = (v - 0.5) * np.pi
    LON, LAT = np.meshgrid(lon, lat)
    return np.cos(LAT) * np.cos(LON), np.sin(LAT), np.cos(LAT) * np.sin(LON)


def save_rgb(a, name, q=92):
    img = Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8))
    path = os.path.join(OUT, name)
    img.save(path, quality=q) if name.endswith('.jpg') else img.save(path)
    print('wrote', name, img.size)


def srgb(linear):                                          # linear → sRGB encoding (for colour pictures)
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= 0.0031308, 12.92 * linear, 1.055 * linear ** (1 / 2.4) - 0.055)


def tile_noise(n, beta, seed):
    """periodic (tileable) noise: white noise filtered in the Fourier domain by 1/f^beta"""
    rng = np.random.default_rng(seed)
    f = np.fft.fftfreq(n)
    FX, FY = np.meshgrid(f, f)
    r = np.sqrt(FX ** 2 + FY ** 2); r[0, 0] = 1
    spec = np.fft.fft2(rng.standard_normal((n, n))) / r ** beta
    spec[0, 0] = 0
    a = np.real(np.fft.ifft2(spec))
    return (a - a.min()) / (a.max() - a.min())


def normal_from_height(hgt, strength):
    """tangent-space normal map from a periodic height field (central differences, wrap-around)"""
    dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * 0.5 * strength
    dy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * 0.5 * strength
    # image rows go DOWN but v goes UP (flipY): the v-derivative is −dy
    n = np.dstack([-dx, dy, np.ones_like(hgt)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5


# ---------------------------------------------------------------- 1 · the sky: stars, a galactic band, nebulae, the star
def make_sky(W=4096, H=2048):
    w, h = 1024, 512                                       # nebula colour at ¼ size, then scaled up (smooth anyway)
    x, y, z = sphere_dirs(w, h)
    band = np.exp(-((0.35 * x + 0.80 * y - 0.48 * z) ** 2) / 0.045)   # a great circle: the galaxy's plane
    n1 = fbm3(x * 2.2, y * 2.2, z * 2.2, 11, 6)
    n2 = fbm3(x * 3.1 + 5, y * 3.1, z * 3.1, 23, 6)
    neb_a = np.clip((n1 - 0.48) * 3.0, 0, 1) ** 1.6 * (0.35 + 0.9 * band)
    neb_b = np.clip((n2 - 0.52) * 3.2, 0, 1) ** 1.8
    col = np.zeros((h, w, 3))
    col += neb_a[..., None] * np.array([0.42, 0.13, 0.55])     # violet
    col += neb_b[..., None] * np.array([0.06, 0.30, 0.50])     # teal
    col += (band * 0.05)[..., None] * np.array([0.6, 0.55, 0.7])
    col += np.array([0.004, 0.005, 0.012])                     # not quite black
    big = np.array(Image.fromarray(np.clip(col * 255 * 4, 0, 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)) / 255.0 / 4
    big = big.astype(np.float32)
    # stars: uniform directions, more of them in the band; brightness from a steep power law
    rng = np.random.default_rng(5)
    N = 60000
    d = rng.standard_normal((N, 3)); d /= np.linalg.norm(d, axis=1, keepdims=True)
    inband = np.exp(-((0.35 * d[:, 0] + 0.80 * d[:, 1] - 0.48 * d[:, 2]) ** 2) / 0.045)
    keep = rng.random(N) < 0.35 + 0.65 * inband
    d = d[keep]
    lon = np.arctan2(d[:, 2], d[:, 0]); lat = np.arcsin(d[:, 1])
    px = ((lon / (2 * np.pi) + 0.5) * W).astype(int) % W
    py = np.clip(((0.5 - lat / np.pi) * H).astype(int), 0, H - 1)
    b = np.clip(rng.pareto(2.2, len(d)) * 0.18 + 0.05, 0, 1.0)
    tint = np.stack([0.85 + 0.15 * rng.random(len(d)), 0.85 + 0.1 * rng.random(len(d)), np.ones(len(d))], 1)
    tint[rng.random(len(d)) < 0.15] = [1.0, 0.8, 0.6]           # some orange stars
    # a star covers more columns near the poles (the picture is stretched there by 1 / cos(lat))
    stretch = np.clip(1 / np.maximum(np.cos(lat), 0.05), 1, 8).astype(int)
    for i in range(len(d)):
        for k in range(stretch[i]):
            big[py[i], (px[i] + k) % W] += b[i] * tint[i]
    bright = np.where(b > 0.6)[0]
    for i in bright:                                            # a small halo round the brightest stars
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx or dy: big[np.clip(py[i] + dy, 0, H - 1), (px[i] + dx) % W] += 0.25 * b[i] * tint[i]
    # the star the planet orbits (it lights the scene: SUN_DIR); a disc and a glow
    X, Y, Z = sphere_dirs(W, H)
    cs = X * SUN_DIR[0] + Y * SUN_DIR[1] + Z * SUN_DIR[2]
    glow = np.clip(cs, 0, 1) ** 400 * 0.9 + np.clip(cs, 0, 1) ** 40 * 0.15
    big += glow[..., None] * np.array([1.0, 0.85, 0.6])
    big[cs > 0.99985] = 1.0
    save_rgb(np.clip(big, 0, 1), 'sky.jpg', 90)


# ---------------------------------------------------------------- 2 · the planet: colour (day) and city lights (night)
def make_planet(W=2048, H=1024):
    x, y, z = sphere_dirs(W, H)
    # noise evaluated on the DIRECTION: the picture itself has no seam at u = 0 / 1
    cont = fbm3(x * 1.6 + 3, y * 1.6, z * 1.6, 101, 7)
    detail = fbm3(x * 9 + 1, y * 9, z * 9, 202, 4)
    lat = np.abs(np.arcsin(y))
    land = cont > 0.53
    sea_depth = np.clip((0.53 - cont) * 6, 0, 1)
    ocean = np.array([0.03, 0.16, 0.32]) * (1 - sea_depth[..., None] * 0.55) + np.array([0.02, 0.05, 0.04]) * 0
    shallow = np.clip(1 - (0.53 - cont) * 40, 0, 1)[..., None] * np.array([0.04, 0.12, 0.10])
    elev = np.clip((cont - 0.53) * 4, 0, 1)
    dry = np.clip((detail - 0.45) * 3 + (0.5 - np.abs(lat - 0.45)) * 0.8, 0, 1)
    green = np.array([0.16, 0.30, 0.10]); desert = np.array([0.55, 0.42, 0.24]); rock = np.array([0.36, 0.30, 0.26])
    landc = green * (1 - dry[..., None]) + desert * dry[..., None]
    landc = landc * (1 - elev[..., None] * 0.6) + rock * elev[..., None] * 0.6
    landc *= (0.8 + 0.4 * detail)[..., None]
    col = np.where(land[..., None], landc, ocean + shallow)
    ice = np.clip((lat - 1.22 + (detail - 0.5) * 0.25) * 8, 0, 1)
    col = col * (1 - ice[..., None]) + np.array([0.88, 0.92, 0.96]) * ice[..., None]
    # light clouds baked into the colour
    cl = fbm3(x * 2.5 + 7, y * 5.0, z * 2.5, 303, 6)
    cloud = np.clip((cl - 0.55) * 3.5, 0, 0.85)
    col = col * (1 - cloud[..., None]) + 0.95 * cloud[..., None]
    save_rgb(srgb(col), 'planet_color.jpg', 92)
    # city lights: on land, away from the ice, clustered, dimmed under clouds
    cities = fbm3(x * 30, y * 30, z * 30, 404, 3)
    lights = land * (1 - ice) * np.clip((cities - 0.56) * 6, 0, 1) * (1 - cloud)
    coast = np.clip(1 - np.abs(cont - 0.535) * 40, 0, 1) * np.clip((cities - 0.45) * 4, 0, 1) * (1 - ice)
    lights = np.clip(lights + coast * 0.7, 0, 1)
    nightc = lights[..., None] * np.array([1.0, 0.72, 0.35])
    save_rgb(srgb(nightc), 'planet_night.jpg', 92)


# ---------------------------------------------------------------- 3 · asteroid rock: colour + craters as a normal map (tileable)
def make_rock(n=1024):
    base = tile_noise(n, 1.1, 7)
    fine = tile_noise(n, 0.6, 8)
    hgt = 0.6 * base + 0.25 * fine
    rng = np.random.default_rng(9)
    yy, xx = np.mgrid[0:n, 0:n]
    floor = np.zeros((n, n))
    for k in range(55):                                   # craters: a bowl with a raised rim, wrapped round the tile
        cx, cy, r = rng.random() * n, rng.random() * n, (0.012 + 0.07 * rng.random() ** 2.2) * n
        dx = np.abs(xx - cx); dx = np.minimum(dx, n - dx)
        dy = np.abs(yy - cy); dy = np.minimum(dy, n - dy)
        d = np.sqrt(dx * dx + dy * dy) / r
        bowl = np.where(d < 1, -(1 - d * d), 0) * 0.55
        rim = np.exp(-((d - 1.0) / 0.22) ** 2) * 0.22
        hgt += (bowl + rim) * (0.5 + 0.5 * rng.random())
        floor += np.clip(1 - d, 0, 1)
    hgt = (hgt - hgt.min()) / (hgt.max() - hgt.min())
    nm = normal_from_height(hgt, 9.0)
    save_rgb(nm, 'rock_normal.png')
    shade = 0.18 + 0.95 * hgt ** 1.3
    hue = tile_noise(n, 1.4, 21)[..., None]
    c = (np.array([0.30, 0.26, 0.22]) * (1 - hue) + np.array([0.22, 0.21, 0.21]) * hue) * shade[..., None]
    c = c * (0.85 + 0.3 * fine[..., None])
    c = c * (1 - np.clip(floor, 0, 1)[..., None] * 0.25)
    speck = (tile_noise(n, 0.2, 10) > 0.72)[..., None] * np.array([0.08, 0.06, 0.04])
    save_rgb(srgb(c + speck), 'rock_color.jpg', 92)


# ---------------------------------------------------------------- 4 · ship hull: colour, panel normal map, emissive lights
def make_hull(n=1024):
    rng = np.random.default_rng(12)
    noise = tile_noise(n, 0.9, 13)
    col = np.ones((n, n, 3)) * np.array([0.62, 0.64, 0.68]) * (0.9 + 0.2 * noise[..., None])
    hgt = np.zeros((n, n))
    # panels: rows of rectangles with seams; every row is offset, like plating
    rows = 8
    for r in range(rows):
        y0 = r * n // rows
        hgt[y0:y0 + 3, :] = -1
        w = n // (4 + (r % 3))
        off = rng.integers(0, w)
        for xs in range(off % w, n + w, w):
            hgt[y0:y0 + n // rows, xs % n: xs % n + 3] = -1
        # some panels slightly darker
        for k in range(3):
            xs = rng.integers(0, n - w)
            col[y0 + 4:y0 + n // rows - 2, xs:xs + w - 4] *= 0.86
    # rivets along the seams
    for r in range(rows):
        y0 = r * n // rows + 9
        for xs in range(6, n, 24):
            hgt[y0 - 2:y0 + 2, xs - 2:xs + 2] = 0.8
    # two long stripes (orange and dark blue) along the length of the hull: constant u
    for (u0, u1, c) in [(0.22, 0.27, (0.85, 0.35, 0.06)), (0.27, 0.29, (0.05, 0.09, 0.25)),
                        (0.72, 0.77, (0.85, 0.35, 0.06)), (0.77, 0.79, (0.05, 0.09, 0.25))]:
        col[:, int(u0 * n):int(u1 * n)] = np.array(c) * (0.9 + 0.2 * noise[:, int(u0 * n):int(u1 * n), None])
    col[hgt < -0.5] *= 0.45                                 # the seams are darker in the colour map too
    img = Image.fromarray(np.clip(srgb(col) * 255, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(img)
    try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 64)
    except OSError: font = ImageFont.load_default()
    for (cx, cy) in [(0.5 * n, 0.40 * n), (0.0 * n, 0.40 * n), (1.0 * n, 0.40 * n)]:
        d.text((cx, cy), 'CS405', fill=(20, 28, 60), font=font, anchor='mm')
    img.save(os.path.join(OUT, 'hull_color.jpg'), quality=92); print('wrote hull_color.jpg')
    hgt = np.array(Image.fromarray(((hgt + 1) * 100).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))) / 100.0
    save_rgb(normal_from_height(hgt, 2.5), 'hull_normal.png')
    # emissive: a row of cyan cabin windows and an orange glow ring near the tail (v small = tail end)
    em = np.zeros((n, n, 3))
    for xs in range(20, n, 48):
        em[int(0.62 * n):int(0.65 * n), xs:xs + 22] = [0.3, 0.9, 1.0]
    em[int(0.955 * n):int(0.975 * n), :] = [1.0, 0.45, 0.1]
    save_rgb(em, 'hull_emissive.png')


# ---------------------------------------------------------------- 5 · a soft round spot with alpha (explosions, engine glow, the star)
def make_flare(n=256):
    yy, xx = np.mgrid[0:n, 0:n]
    d = np.sqrt((xx - n / 2 + 0.5) ** 2 + (yy - n / 2 + 0.5) ** 2) / (n / 2)
    a = np.clip(np.exp(-d * d * 5) * 1.05 - 0.02, 0, 1) * (d < 1)
    rgba = np.dstack([np.ones((n, n)), np.ones((n, n)), np.ones((n, n)), a])
    Image.fromarray((rgba * 255).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'flare.png')); print('wrote flare.png')


if __name__ == '__main__':
    make_flare(); make_hull(); make_rock(); make_planet(); make_sky()
