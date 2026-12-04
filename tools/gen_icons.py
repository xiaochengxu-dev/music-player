#!/usr/bin/env python3
"""生成 PWA 图标（192 / 512 / maskable 512 / apple-touch 180）。

图标与 index.html 的 favicon 同源：圆角橙底 + 深色音符。
只在这里改设计，然后重新生成：

    python tools/gen_icons.py

需要 Pillow（pip install pillow）。
"""
from __future__ import annotations

import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(HERE, "..", "web", "icons"))

BG = (255, 122, 69, 255)   # --accent #FF7A45
FG = (20, 22, 26, 255)     # 墨色 #14161A（与墨匣 / 云匣 / XUI / XShell 同一支墨，不再用 --bg-base）
SS = 4                     # 超采样倍数，缩小后得到抗锯齿边缘

# 音符几何（24x24 网格，与 web/index.html 的 favicon 路径一致）。
# 整组下移 0.64（= 32 网格的 0.85）：原稿外接框中心在 15.16，比画布中心高 0.84，
# 和云匣（偏下 2.0）并排时一个上一个下。口径见 .github/docs/icon-spec.md
STEM = [(10.0, 17.64), (10.0, 6.64), (18.0, 5.04), (18.0, 15.04)]
HEADS = [(7.6, 17.64, 2.3), (15.6, 16.04, 2.3)]
STROKE = 1.9


def _pt(u: float, v: float, canvas: int, scale: float) -> tuple[float, float]:
    x = (u / 24.0 - 0.5) * scale + 0.5
    y = (v / 24.0 - 0.5) * scale + 0.5
    return x * canvas, y * canvas


def draw_note(size: int, scale: float = 1.0) -> Image.Image:
    canvas = size * SS
    layer = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    width = max(1, round(STROKE / 24.0 * scale * canvas))
    pts = [_pt(u, v, canvas, scale) for u, v in STEM]
    draw.line(pts, fill=FG, width=width, joint="curve")
    for x, y in (pts[0], pts[-1]):
        r = width / 2.0
        draw.ellipse([x - r, y - r, x + r, y + r], fill=FG)
    for cx, cy, cr in HEADS:
        x, y = _pt(cx, cy, canvas, scale)
        r = cr / 24.0 * scale * canvas
        draw.ellipse([x - r, y - r, x + r, y + r], fill=FG)
    return layer.resize((size, size), Image.Resampling.LANCZOS)


def rounded(size: int) -> Image.Image:
    canvas = size * SS
    img = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([0, 0, canvas - 1, canvas - 1], radius=5.2 / 24.0 * canvas, fill=BG)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def square(size: int) -> Image.Image:
    return Image.new("RGBA", (size, size), BG)


def compose(size: int, shape: str, note_scale: float) -> Image.Image:
    base = rounded(size) if shape == "rounded" else square(size)
    base.alpha_composite(draw_note(size, note_scale))
    return base


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    targets = [
        ("icon-192.png", 192, "rounded", 1.0),
        ("icon-512.png", 512, "rounded", 1.0),
        ("icon-maskable-512.png", 512, "square", 0.74),  # 留在 maskable 安全区内
        ("apple-touch-icon.png", 180, "square", 0.82),   # iOS 自己加圆角
    ]
    for name, size, shape, note_scale in targets:
        path = os.path.join(OUT_DIR, name)
        compose(size, shape, note_scale).save(path, "PNG", optimize=True)
        print("wrote", path)


if __name__ == "__main__":
    main()
