"""Writes the PWA icons (teal tile with a white cross) to public/ — no image library needed."""
import os, struct, zlib

def png(size, path, maskable=False):
    teal, white = (15, 118, 110), (255, 255, 255)
    r = 0 if maskable else size * 0.22          # corner radius
    pad = size * (0.30 if maskable else 0.24)   # cross inset
    bar = size * 0.16
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            cx, cy = x + .5, y + .5
            inside = True
            if r:
                for (ox, oy) in ((r, r), (size - r, r), (r, size - r), (size - r, size - r)):
                    if (cx < r or cx > size - r) and (cy < r or cy > size - r):
                        if (abs(cx - ox) <= r and abs(cy - oy) <= r) and (cx - ox) ** 2 + (cy - oy) ** 2 > r * r:
                            inside = False
            mid = size / 2
            cross = (pad <= cx <= size - pad and abs(cy - mid) <= bar / 2) or (pad <= cy <= size - pad and abs(cx - mid) <= bar / 2)
            if not inside: row += bytes((0, 0, 0, 0))
            elif cross: row += bytes(white + (255,))
            else: row += bytes(teal + (255,))
        rows.append(bytes(row))
    raw = zlib.compress(b''.join(rows), 9)
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', raw) + chunk(b'IEND', b'')
    open(path, 'wb').write(data)

out = os.path.join(os.path.dirname(__file__), '..', 'public')
os.makedirs(out, exist_ok=True)
png(192, os.path.join(out, 'icon-192.png'))
png(512, os.path.join(out, 'icon-512.png'))
png(512, os.path.join(out, 'icon-maskable.png'), maskable=True)
png(180, os.path.join(out, 'apple-touch-icon.png'), maskable=True)
print('icons written')
