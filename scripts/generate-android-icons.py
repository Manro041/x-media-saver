#!/usr/bin/env python3
"""
Pure-Python zero-dependency PNG launcher icon generator for XSave Android APK.
Renders anti-aliased XSave icons (dark slate background + bold X mark + cyan-blue download badge)
across mdpi, hdpi, xhdpi, xxhdpi, and xxxhdpi mipmap directories.
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES_DIR = os.path.join(ROOT, "android", "app", "src", "main", "res")


def write_png(path: str, width: int, height: int, rgba_bytes: bytearray) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        raw.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def dist_to_segment(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    proj_x = x1 + t * dx
    proj_y = y1 + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def render_icon(size: int, mode: str) -> bytearray:
    """
    mode:
      'square'     -> rounded square full icon
      'round'      -> circular full icon
      'foreground' -> transparent background adaptive icon foreground (108dp safe zone 66dp)
    """
    buf = bytearray(size * size * 4)
    scale = 0.62 if mode == "foreground" else 1.0

    for y in range(size):
        for x in range(size):
            # Normalized coords [-1, 1]
            nx = ((x + 0.5) / size) * 2.0 - 1.0
            ny = ((y + 0.5) / size) * 2.0 - 1.0

            # Background alpha
            bg_alpha = 0.0
            if mode == "round":
                d = math.hypot(nx, ny)
                bg_alpha = max(0.0, min(1.0, (0.96 - d) * size * 0.5))
            elif mode == "square":
                # Rounded rect SDF
                rx, ry = abs(nx) - 0.56, abs(ny) - 0.56
                outside = math.hypot(max(rx, 0.0), max(ry, 0.0)) + min(max(rx, ry), 0.0) - 0.38
                bg_alpha = max(0.0, min(1.0, -outside * size * 0.5))

            # Dark gradient background (#0F172A -> #07090D)
            t_grad = (nx + ny + 2.0) * 0.25
            r = int(15 * (1 - t_grad) + 7 * t_grad)
            g = int(23 * (1 - t_grad) + 9 * t_grad)
            b = int(42 * (1 - t_grad) + 13 * t_grad)
            a = bg_alpha

            # Scale glyph coordinates for foreground adaptive safe zone
            gx = nx / scale
            gy = ny / scale

            # Draw stylized X strokes in [-0.48, 0.44]
            d1 = dist_to_segment(gx, gy, -0.44, -0.46, 0.38, 0.46)
            d2 = dist_to_segment(gx, gy, 0.38, -0.46, -0.44, 0.46)
            x_cov1 = max(0.0, min(1.0, (0.115 - d1) * size * 0.45 * scale))
            x_cov2 = max(0.0, min(1.0, (0.095 - d2) * size * 0.45 * scale))
            x_cov = max(x_cov1, x_cov2)

            if x_cov > 0:
                out_a = x_cov + a * (1.0 - x_cov)
                if out_a > 0:
                    r = int((248 * x_cov + r * a * (1.0 - x_cov)) / out_a)
                    g = int((250 * x_cov + g * a * (1.0 - x_cov)) / out_a)
                    b = int((252 * x_cov + b * a * (1.0 - x_cov)) / out_a)
                    a = out_a

            # Draw cyan-blue download circle badge at bottom-right (0.42, 0.40), radius 0.33
            bx, by, br = 0.40, 0.40, 0.33
            bd = math.hypot(gx - bx, gy - by)
            badge_cov = max(0.0, min(1.0, (br - bd) * size * 0.45 * scale))
            if badge_cov > 0:
                # #38BDF8 -> #1D9BF0
                bt = max(0.0, min(1.0, (gx - bx + gy - by + br * 2) / (br * 4)))
                br_c = int(56 * (1 - bt) + 29 * bt)
                bg_c = int(189 * (1 - bt) + 155 * bt)
                bb_c = int(248 * (1 - bt) + 240 * bt)

                # White download arrow inside badge
                da_shaft = dist_to_segment(gx, gy, bx, by - 0.14, bx, by + 0.08)
                da_left = dist_to_segment(gx, gy, bx - 0.11, by - 0.01, bx, by + 0.10)
                da_right = dist_to_segment(gx, gy, bx + 0.11, by - 0.01, bx, by + 0.10)
                da_bar = dist_to_segment(gx, gy, bx - 0.12, by + 0.17, bx + 0.12, by + 0.17)
                arrow_d = min(da_shaft, da_left, da_right, da_bar)
                arrow_cov = max(0.0, min(1.0, (0.042 - arrow_d) * size * 0.45 * scale))

                fg_r = int(255 * arrow_cov + br_c * (1.0 - arrow_cov))
                fg_g = int(255 * arrow_cov + bg_c * (1.0 - arrow_cov))
                fg_b = int(255 * arrow_cov + bb_c * (1.0 - arrow_cov))

                out_a = badge_cov + a * (1.0 - badge_cov)
                if out_a > 0:
                    r = int((fg_r * badge_cov + r * a * (1.0 - badge_cov)) / out_a)
                    g = int((fg_g * badge_cov + g * a * (1.0 - badge_cov)) / out_a)
                    b = int((fg_b * badge_cov + b * a * (1.0 - badge_cov)) / out_a)
                    a = out_a

            idx = (y * size + x) * 4
            buf[idx] = max(0, min(255, r))
            buf[idx + 1] = max(0, min(255, g))
            buf[idx + 2] = max(0, min(255, b))
            buf[idx + 3] = max(0, min(255, int(round(a * 255))))

    return buf


def main() -> None:
    if not os.path.isdir(RES_DIR):
        print("[icons] android res directory not found, skipping")
        return

    buckets = [
        ("mipmap-mdpi", 48, 108),
        ("mipmap-hdpi", 72, 162),
        ("mipmap-xhdpi", 96, 216),
        ("mipmap-xxhdpi", 144, 324),
        ("mipmap-xxxhdpi", 192, 432),
    ]

    for folder, legacy_px, fg_px in buckets:
        out_dir = os.path.join(RES_DIR, folder)
        write_png(os.path.join(out_dir, "ic_launcher.png"), legacy_px, legacy_px, render_icon(legacy_px, "square"))
        write_png(os.path.join(out_dir, "ic_launcher_round.png"), legacy_px, legacy_px, render_icon(legacy_px, "round"))
        write_png(os.path.join(out_dir, "ic_launcher_foreground.png"), fg_px, fg_px, render_icon(fg_px, "foreground"))

    print("[icons] Generated custom XSave launcher icons for all Android DPI buckets.")


if __name__ == "__main__":
    main()
