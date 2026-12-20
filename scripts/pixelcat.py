"""
罗小黑风格的黑猫 · 像素画生成器

不调生成模型，直接按像素画：好处是透明底、格子网格、地面线全在掌控内，
而且参数化 —— 不满意改一个参数重画即可（"抽卡"）。

产出与其它宠物同一约定：
    <状态>.png    一条雪碧图，8 列 × N 行，按行读取帧
    pet.json      标签与缩放

画布 40×36，猫身约 26 宽，与螃蟹（26×18）同一量级。
配色刻意不用纯黑：DSH 是深色界面，纯黑会整只消失。
"""
import os, json, math
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get("CAT_OUT", os.path.join(ROOT, "pets", "xiaohei"))
COLS = 8
W, H = 40, 36          # 每格画布
GROUND = 34            # 地面线（脚底所在的 y）

BODY = (38, 38, 46, 255)        # 极深炭灰（不是纯黑）
BODY_DARK = (26, 26, 32, 255)
EDGE = (74, 74, 88, 255)        # 微亮描边，让它在深色界面上立得住
EYE = (245, 245, 240, 255)
PUPIL = (18, 18, 22, 255)
NOSE = (214, 122, 138, 255)
BLUSH = (150, 90, 105, 255)
PROP = (232, 232, 236, 255)     # 思考泡泡 / Zzz / 爱心
PROP_DIM = (150, 150, 160, 255)


def cell():
    return Image.new("RGBA", (W, H), (0, 0, 0, 0))


def px(d, x, y, c):
    if 0 <= x < W and 0 <= y < H:
        d.point((x, y), fill=c)


def rect(d, x0, y0, x1, y1, c):
    d.rectangle([x0, y0, x1, y1], fill=c)


def ellipse_outline(d, box, fill, edge):
    d.ellipse(box, fill=fill, outline=edge)


def draw_tail(d, root_x, root_y, angle, curl=1):
    """尾巴：从根部按角度画一串逐渐变细的方块。"""
    x, y = root_x, root_y
    for i in range(9):
        a = math.radians(angle + curl * i * 7)
        x += math.cos(a) * 2.1
        y += math.sin(a) * 2.1
        w = 3 if i < 5 else 2
        rect(d, int(round(x)), int(round(y)), int(round(x)) + w, int(round(y)) + w, BODY)
        rect(d, int(round(x)), int(round(y)), int(round(x)) + w, int(round(y)) + w, BODY)


def draw_cat(bob=0, eyes="open", mouth="smile", tail=-30, ear=0, paw=0,
             squash=0, tilt=0, blush=False, prop=None, opacity=255):
    """
    画一只猫。
      bob      整体上下偏移（呼吸/跳动）
      eyes     open / blink / happy / look-left / look-right / sleep
      tail     尾巴角度
      ear      耳朵抖动偏移
      paw      抬爪高度（挥手用）
      squash   压扁（0=正常，>0 越扁越宽）
      tilt     头部倾斜（像素级近似）
      prop     thought / zzz / heart / laptop
    """
    im = cell()
    d = ImageDraw.Draw(im)
    dy = bob
    sq = squash

    # ── 身体 ──────────────────────────────────────────────
    body_top = GROUND - 13 + dy + sq
    body_bot = GROUND - 1 + dy
    bx0, bx1 = 9 - sq, 27 + sq
    rect(d, bx0, body_top, bx1, body_bot, BODY)
    rect(d, bx0, body_top, bx1, body_top + 1, EDGE)
    # 四条腿的缝
    for lx in (13, 18, 22):
        for yy in range(body_bot - 3, body_bot + 1):
            px(d, lx, yy, BODY_DARK)
    # 爪子
    for lx in (bx0 + 1, bx1 - 3):
        rect(d, lx, body_bot - 1, lx + 2, body_bot, BODY_DARK)

    # ── 尾巴 ──────────────────────────────────────────────
    draw_tail(d, bx1 - 2, body_bot - 3, tail)

    # ── 头 ────────────────────────────────────────────────
    hw, hh = 12, 10
    cx = 18 + tilt
    hy0 = body_top - 2 * hh + 3 + dy
    d.ellipse([cx - hw, hy0, cx + hw, hy0 + 2 * hh], fill=BODY, outline=EDGE)

    # 耳朵（两个三角）
    for sx, sy, ex in ((cx - 10, hy0 + 2, -1), (cx + 10, hy0 + 2, 1)):
        tipx = sx + ex * 3 - ear * ex
        d.polygon([(sx - 4 * ex, sy + 4), (tipx, sy - 7 - ear), (sx + 1 * ex, sy + 4)],
                  fill=BODY, outline=EDGE)
        # 耳内
        d.polygon([(sx - 2 * ex, sy + 3), (tipx, sy - 4 - ear), (sx, sy + 3)],
                  fill=(96, 78, 92, 255))

    # ── 眼睛（罗小黑那种大眼睛）──────────────────────────
    ey = hy0 + hh - 1
    for ex in (cx - 5, cx + 5):
        if eyes == "blink":
            rect(d, ex - 3, ey, ex + 2, ey + 1, EDGE)
        elif eyes == "happy":
            # ^ ^
            for k in range(3):
                px(d, ex - 3 + k, ey + 1 - k, EYE)
                px(d, ex + 3 - k, ey + 1 - k, EYE)
        elif eyes == "sleep":
            rect(d, ex - 3, ey + 1, ex + 2, ey + 1, EDGE)
        else:
            d.ellipse([ex - 3, ey - 3, ex + 2, ey + 3], fill=EYE)
            px_ = -1 if eyes == "look-left" else (1 if eyes == "look-right" else 0)
            px(d, ex + px_, ey - 1, PUPIL)
            px(d, ex + px_, ey, PUPIL)
            px(d, ex + px_ + 1, ey - 1, PUPIL)
            # 高光
            px(d, ex - 2 + px_, ey - 2, (255, 255, 255, 255))

    # ── 鼻子与嘴 ──────────────────────────────────────────
    ny = ey + 4
    px(d, cx, ny, NOSE)
    if mouth == "smile":
        px(d, cx - 1, ny + 1, EDGE); px(d, cx + 1, ny + 1, EDGE)
    elif mouth == "open":
        rect(d, cx - 1, ny + 1, cx + 1, ny + 2, (70, 40, 48, 255))
    if blush:
        px(d, cx - 8, ny, BLUSH); px(d, cx + 8, ny, BLUSH)

    # ── 抬爪 ──────────────────────────────────────────────
    if paw:
        rect(d, bx1 - 4, body_top - paw, bx1 - 1, body_top - paw + 2, BODY)
        rect(d, bx1 - 4, body_top - paw, bx1 - 1, body_top - paw, EDGE)

    # ── 道具 ──────────────────────────────────────────────
    if prop == "thought":
        for (ox, oy, r) in ((30, 4, 2), (34, 1, 3), (30, -3, 4)):
            d.ellipse([ox - r, oy - r, ox + r, oy + r], fill=PROP, outline=PROP_DIM)
    elif prop == "zzz":
        for i, (ox, oy, s) in enumerate(((30, 6, 1), (33, 1, 1), (29, -3, 1))):
            for k in range(4):
                px(d, ox + k * s, oy - k * s + 3, PROP)
            for k in range(4):
                px(d, ox + k * s, oy - 3 + k * s, PROP)
    elif prop == "heart":
        for (ox, oy) in ((30, 4), (34, 0)):
            px(d, ox - 1, oy, PROP); px(d, ox + 1, oy, PROP)
            px(d, ox - 2, oy + 1, PROP); px(d, ox, oy + 1, PROP); px(d, ox + 2, oy + 1, PROP)
            px(d, ox - 1, oy + 2, PROP); px(d, ox + 1, oy + 2, PROP)
            px(d, ox, oy + 3, PROP)
    elif prop == "laptop":
        rect(d, bx0 + 2, body_bot - 2, bx1 - 2, body_bot - 1, PROP_DIM)
        rect(d, bx0 + 4, body_bot - 8, bx1 - 4, body_bot - 3, PROP)

    if opacity < 255:
        a = im.getchannel("A").point(lambda v: int(v * opacity / 255))
        im.putalpha(a)
    return im


def strip(frames, name, outdir):
    """把一串帧排成 8 列的网格，与其它宠物同一约定。"""
    rows = (len(frames) + COLS - 1) // COLS
    sheet = Image.new("RGBA", (COLS * W, rows * H), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        sheet.paste(f, ((i % COLS) * W, (i // COLS) * H))
    sheet.save(os.path.join(outdir, name + ".png"), optimize=True)
    return len(frames), rows


def build():
    os.makedirs(OUT, exist_ok=True)
    made = []

    def add(name, frames):
        n, rows = strip(frames, name, OUT)
        made.append((name, n, rows))
        print(f"  {name:<14} {n:>3} 帧  {rows} 行")

    # 待机：呼吸 + 眨眼 + 尾巴轻摆
    f = []
    for i in range(24):
        bob = 1 if (i // 3) % 2 else 0
        eyes = "blink" if i in (14, 15) else "open"
        f.append(draw_cat(bob=bob, eyes=eyes, tail=-30 + 6 * math.sin(i / 8)))
    add("idle", f)

    # 张望：左右看
    f = []
    for i in range(32):
        bob = 1 if (i // 4) % 2 else 0
        look = "look-left" if 8 <= i < 18 else ("look-right" if 18 <= i < 28 else "open")
        f.append(draw_cat(bob=bob, eyes=look, tail=-26 + 4 * math.sin(i / 5)))
    add("idle-look", f)

    # 举爪挥一挥
    f = []
    for i in range(16):
        paw = [0, 2, 4, 5, 4, 3, 4, 5][i % 8]
        f.append(draw_cat(eyes="happy" if i % 8 in (3, 4, 5) else "open",
                          tail=-34 + 8 * math.sin(i / 3), paw=paw))
    add("idle-wave", f)

    # 思考：头歪 + 泡泡
    f = []
    for i in range(24):
        f.append(draw_cat(bob=1 if (i // 3) % 2 else 0, tilt=1 if i >= 8 else 0,
                          eyes="look-left" if i >= 12 else "open",
                          tail=-24 + 6 * math.sin(i / 6),
                          prop="thought" if i >= 4 else None))
    add("thinking", f)

    # 打字：前爪快速敲
    f = []
    for i in range(16):
        f.append(draw_cat(bob=1 if (i // 2) % 2 else 0, eyes="open",
                          tail=-30, prop="laptop"))
    add("typing", f)

    # 高兴：跳 + ^^ + 爱心
    f = []
    for i in range(16):
        hop = -4 if i % 8 in (2, 3) else (-2 if i % 8 in (1, 4) else 0)
        f.append(draw_cat(bob=hop, eyes="happy", mouth="open", blush=True,
                          tail=-40 + 10 * math.sin(i / 2), prop="heart"))
    add("happy", f)

    # 睡觉：压扁 + Zzz
    f = []
    for i in range(32):
        f.append(draw_cat(bob=1 if (i // 6) % 2 else 0, eyes="sleep", squash=2,
                          tail=-14 + 3 * math.sin(i / 8),
                          prop="zzz", opacity=235))
    add("sleeping", f)

    # 醒来：伸懒腰 + 张嘴
    f = []
    for i in range(16):
        st = min(i, 8)
        f.append(draw_cat(bob=-st // 3, eyes="blink" if i < 4 else "open",
                          mouth="open" if 4 <= i < 10 else "smile",
                          squash=2 - st // 5, tail=-20 + i))
    add("waking", f)

    # 被戳：左右各压一下
    for name, tilt in (("poke-left", -2), ("poke-right", 2)):
        f = []
        for i in range(16):
            sq = [3, 3, 2, 1, 0, 0, 1, 0][i % 8]
            f.append(draw_cat(squash=sq, tilt=tilt, eyes="blink" if sq >= 2 else "open",
                              mouth="open" if sq >= 2 else "smile",
                              tail=-30 + 6 * math.sin(i / 3)))
        add(name, f)

    cfg = {"label": "小黑（黑猫）", "scale": 2}
    with open(os.path.join(OUT, "pet.json"), "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, ensure_ascii=False, indent=2)
    print(f"\n共 {len(made)} 个状态，画布 {W}×{H}，地面线 {GROUND}")
    print("输出:", OUT)


if __name__ == "__main__":
    build()
