"""
把生成图变成可用的宠物雪碧图。

流程：抠底（从四角泛洪，保住浅色描边）→ 裁到内容 → 检测像素块大小 →
按块中心重采样还原成真像素画 → 量化配色 → 在固定画布上排版 →
派生动作帧（呼吸/眨眼/张望/举爪/思考/打字/高兴/睡觉/醒来/被戳）。

为什么不用生成模型直接出雪碧图：它给不了精确的格子网格、透明底与地面线，
也给不了"第几帧眨眼"这种逐帧控制 —— 那些必须程序化。
"""
import os, json, math
from collections import Counter, deque
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get("CAT_SRC", os.path.join(ROOT, "cat-src.png"))
OUT = os.environ.get("CAT_OUT", os.path.join(ROOT, "pets", "xiaohei"))
COLS = 8
CW, CH = 56, 52          # 每格画布（要装得下 42×48 的猫，并给道具留右侧空间）
GROUND = 50              # 地面线
NCOLORS = 14             # 量化后的颜色数

EDGE = (96, 96, 108, 255)
PROP = (236, 236, 240, 255)
PROP_DIM = (150, 150, 162, 255)


# ── 抠底：从四角泛洪，只吃掉连通的背景，浅色描边留着 ──────────────
def cut_background(im, tol=26):
    im = im.convert("RGBA")
    w, h = im.size
    px = im.load()
    seeds = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    base = [px[s] for s in seeds]
    seen = [[False] * w for _ in range(h)]
    q = deque(seeds)
    for s in seeds:
        seen[s[1]][s[0]] = True
    while q:
        x, y = q.popleft()
        r, g, b, a = px[x, y]
        # 与任一角落种子色接近 → 视为背景
        if not any(abs(r - br) <= tol and abs(g - bg) <= tol and abs(b - bb) <= tol
                   for br, bg, bb, _ in base):
            continue
        px[x, y] = (r, g, b, 0)
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx]:
                seen[ny][nx] = True
                q.append((nx, ny))
    return im


# ── 检测像素块大小 ────────────────────────────────────────────────
# 生成图带抗锯齿，2~3px 的碎段最多，直接取众数会得到 2 —— 那是错的。
# 所以先量化成极少色数把边缘拍平，再统计"够长"的连续段（>=5px）取众数。
def detect_block(im):
    w, h = im.size
    flat = im.convert("RGB").quantize(colors=6).convert("RGBA")
    alpha = im.getchannel("A")
    flat.putalpha(alpha)
    px = flat.load()
    runs = Counter()
    for y in range(0, h, 2):
        x = 0
        while x < w:
            c = px[x, y]
            n = 1
            while x + n < w and px[x + n, y] == c:
                n += 1
            if c[3] > 0 and 5 <= n <= 64:
                runs[n] += 1
            x += n
    if not runs:
        return 1
    best = runs.most_common(1)[0][0]
    # 吸附到它附近 2px 内的偶数，抵消一两个像素的抖动
    for cand in (best - 2, best - 1, best, best + 1, best + 2):
        if cand >= 5 and runs.get(cand, 0) > 0:
            return cand
    return best


# ── 按块中心重采样，还原成真像素画 ────────────────────────────────
def pixelate(im, block):
    w, h = im.size
    ow, oh = w // block, h // block
    out = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    px, po = im.load(), out.load()
    for oy in range(oh):
        for ox in range(ow):
            sx = min(w - 1, ox * block + block // 2)
            sy = min(h - 1, oy * block + block // 2)
            po[ox, oy] = px[sx, sy]
    return out


def quantize(im, n):
    alpha = im.getchannel("A")
    rgb = im.convert("RGB").quantize(colors=n, method=Image.MEDIANCUT).convert("RGBA")
    rgb.putalpha(alpha)
    return rgb


# ── 眼睛：用连通域标定，不能按 x 间距聚类 ──────────────────────────
# 踩过的坑：按 x 间距分组时两只眼睛会被并成一团，于是"用身体色填掉眼睛"
# 就填出了一整条横贯脸的黑带（happy/sleeping 那几帧）。
def find_eyes(im):
    w, h = im.size
    px = im.load()
    bright = {(x, y) for y in range(h) for x in range(w)
              if px[x, y][3] > 0 and sum(px[x, y][:3]) > 470}
    seen, comps = set(), []
    for p in bright:
        if p in seen:
            continue
        stack, comp = [p], []
        seen.add(p)
        while stack:
            cx, cy = stack.pop()
            comp.append((cx, cy))
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                q = (cx + dx, cy + dy)
                if q in bright and q not in seen:
                    seen.add(q)
                    stack.append(q)
        comps.append(comp)

    # 候选：大小适中、外接框不过大的块
    cands = []
    for comp in comps:
        xs = [p[0] for p in comp]
        ys = [p[1] for p in comp]
        bw, bh = max(xs) - min(xs) + 1, max(ys) - min(ys) + 1
        if len(comp) < 8 or len(comp) > 80 or bw > 14 or bh > 14:
            continue
        cands.append({
            "box": (min(xs), min(ys), max(xs), max(ys)),
            "px": comp,
            "cx": sum(xs) / len(xs), "cy": sum(ys) / len(ys), "n": len(comp)
        })

    # 配对成"两只眼睛"：同一行（cy 相近）、左右分开、大小相近。
    # 不能按 x 排序取前两个 —— 尾巴上的白色卷（更低、更大）会挤进来，
    # 于是只有一只眼睛被改到。
    best, best_score = None, None
    for i in range(len(cands)):
        for j in range(i + 1, len(cands)):
            a, b = cands[i], cands[j]
            if abs(a["cy"] - b["cy"]) > 3:
                continue
            if abs(a["cx"] - b["cx"]) < 5:
                continue
            score = (a["n"] + b["n"]) - abs(a["n"] - b["n"]) * 2
            if best_score is None or score > best_score:
                best_score, best = score, [a, b]
    if best is None:
        return []
    best.sort(key=lambda c: c["box"][0])
    return [(c["box"], c["px"]) for c in best]


def body_color(im, cx, cy, r=4):
    """在眼睛周围取一圈里最深的那个颜色 —— 用作"闭眼/眯眼"的填充色。"""
    w, h = im.size
    px = im.load()
    best, bestv = (40, 40, 48, 255), 999
    for y in range(max(0, cy - r), min(h, cy + r + 1)):
        for x in range(max(0, cx - r), min(w, cx + r + 1)):
            c = px[x, y]
            if c[3] > 0:
                v = sum(c[:3])
                if v < bestv:
                    bestv, best = v, c
    return best


# ── 排版：把像素猫放进 CW×CH 的格子，脚落在 GROUND ────────────────
def place(cat, dx=0, dy=0):
    cell = Image.new("RGBA", (CW, CH), (0, 0, 0, 0))
    x = (CW - cat.width) // 2 + dx
    y = GROUND - cat.height + dy
    cell.alpha_composite(cat, (x, y))
    return cell


def with_eyes(cat, mode):
    """
    只改**眼睛自身那些像素**，不要整块外接框填色 —— 后者会把眼睛周围的
    毛色也吃掉，在脸上留一块黑斑（happy/sleeping 那两帧就是这么坏的）。
    """
    im = cat.copy()
    d = ImageDraw.Draw(im)
    for (box, pixels) in find_eyes(cat):
        x0, y0, x1, y1 = box
        cy = (y0 + y1) // 2
        fill = body_color(cat, (x0 + x1) // 2, cy)
        if mode in ("blink", "sleep", "happy"):
            for p in pixels:
                d.point(p, fill=fill)
            if mode == "happy":
                # ^ 形：中间高、两边低
                w = max(1, x1 - x0)
                for k in range(w + 1):
                    t = k / w
                    yy = cy + 1 - int(round((1 - abs(t - 0.5) * 2) * 2))
                    d.point((x0 + k, yy), fill=(240, 240, 244, 255))
                    d.point((x0 + k, yy + 1), fill=(70, 70, 80, 255))
            else:
                d.line([x0, cy, x1, cy], fill=(132, 132, 144, 255))
        elif mode in ("look-left", "look-right"):
            shift = -1 if mode == "look-left" else 1
            sub = cat.crop((x0, y0, x1 + 1, y1 + 1))
            for p in pixels:
                d.point(p, fill=fill)
            im.paste(sub, (x0 + shift, y0), sub)
    return im


def prop(d, kind):
    """道具都放在猫的右上角（画布 56 宽，猫约占左侧 42）。"""
    if kind == "thought":
        for (ox, oy, r) in ((45, 14, 1), (49, 10, 2), (45, 5, 3)):
            d.ellipse([ox - r, oy - r, ox + r, oy + r], fill=PROP, outline=PROP_DIM)
    elif kind == "zzz":
        for (ox, oy) in ((44, 16), (49, 10), (43, 4)):
            for k in range(5):
                d.point((ox + k, oy + 4 - k), fill=PROP)
                d.point((ox + k, oy + k), fill=PROP)
    elif kind == "heart":
        for (ox, oy) in ((46, 12), (50, 5)):
            d.point((ox - 1, oy), fill=PROP); d.point((ox + 1, oy), fill=PROP)
            d.point((ox - 2, oy + 1), fill=PROP); d.point((ox, oy + 1), fill=PROP)
            d.point((ox + 2, oy + 1), fill=PROP)
            d.point((ox - 1, oy + 2), fill=PROP); d.point((ox + 1, oy + 2), fill=PROP)
            d.point((ox, oy + 3), fill=PROP)


def frame(cat, dx=0, dy=0, eyes=None, propkind=None):
    """squash 去掉了：对已经画好的像素猫做纵向压缩只会把它糊成一条黑带。
    情绪靠上下位移 + 眼睛 + 道具表达就够了。"""
    base = with_eyes(cat, eyes) if eyes else cat
    cell = place(base, dx=dx, dy=dy)
    if propkind:
        prop(ImageDraw.Draw(cell), propkind)
    return cell


def strip(frames, name):
    rows = (len(frames) + COLS - 1) // COLS
    sheet = Image.new("RGBA", (COLS * CW, rows * CH), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        sheet.paste(f, ((i % COLS) * CW, (i // COLS) * CH))
    sheet.save(os.path.join(OUT, name + ".png"), optimize=True)
    return len(frames), rows


def main():
    src = Image.open(SRC)
    cut = cut_background(src)
    bbox = cut.getchannel("A").getbbox()
    cut = cut.crop(bbox)
    print("抠底后内容:", cut.size)

    block = detect_block(cut)
    print("检测到像素块:", block, "px")
    art = pixelate(cut, block)
    print("还原成像素画:", art.size)

    # 把猫缩到 ~30 宽（与其它宠物同一量级），保持整数倍
    target_w = 30
    if art.width > target_w:
        k = max(1, round(art.width / target_w))
        art = art.resize((max(1, art.width // k), max(1, art.height // k)), Image.NEAREST)
    art = quantize(art, NCOLORS)
    print("最终像素画:", art.size)

    os.makedirs(os.path.join(OUT, "_src"), exist_ok=True)
    art.save(os.path.join(OUT, "_src", "base.png"))

    os.makedirs(OUT, exist_ok=True)
    made = []

    def add(name, frames):
        n, rows = strip(frames, name)
        made.append(name)
        print(f"  {name:<14} {n:>3} 帧  {rows} 行")

    # 待机：呼吸 + 眨眼
    add("idle", [frame(art, dy=1 if (i // 3) % 2 else 0,
                       eyes="blink" if i in (14, 15) else None) for i in range(24)])

    # 张望
    add("idle-look", [frame(art, dy=1 if (i // 4) % 2 else 0,
                            eyes=("look-left" if 8 <= i < 18 else
                                  "look-right" if 18 <= i < 28 else None)) for i in range(32)])

    # 举爪（用整体上跳近似，像素猫没有独立前爪）
    add("idle-wave", [frame(art, dy=(-2 if i % 8 in (2, 3) else -1 if i % 8 in (1, 4) else 0),
                            eyes="happy" if i % 8 in (3, 4, 5) else None) for i in range(16)])

    # 思考
    add("thinking", [frame(art, dy=1 if (i // 3) % 2 else 0,
                           eyes="look-left" if i >= 12 else None,
                           propkind="thought" if i >= 4 else None) for i in range(24)])

    # 打字：小幅快跳
    add("typing", [frame(art, dy=1 if (i // 2) % 2 else 0) for i in range(16)])

    # 高兴：跳 + ^^ + 爱心
    add("happy", [frame(art, dy=(-4 if i % 8 in (2, 3) else -2 if i % 8 in (1, 4) else 0),
                        eyes="happy", propkind="heart") for i in range(16)])

    # 睡觉：压扁 + Zzz，整体压暗
    sleep_frames = []
    for i in range(32):
        f = frame(art, dy=1 if (i // 6) % 2 else 0, eyes="sleep", propkind="zzz")
        a = f.getchannel("A").point(lambda v: int(v * 0.9))
        f.putalpha(a)
        sleep_frames.append(f)
    add("sleeping", sleep_frames)

    # 醒来：伸展开 + 眯眼
    add("waking", [frame(art, dy=(-2 if i < 6 else 0),
                         eyes="sleep" if i < 5 else ("blink" if i < 8 else None) if i < 4 else (1 if i < 8 else 0)) for i in range(16)])

    # 被戳
    for name, dx in (("poke-left", -1), ("poke-right", 1)):
        add(name, [frame(art, dx=dx,
                         dy=(-2 if i % 8 in (0,1) else 0))
                   for i in range(16)])

    with open(os.path.join(OUT, "pet.json"), "w", encoding="utf-8") as fh:
        json.dump({"label": "小黑（黑猫）", "scale": 2}, fh, ensure_ascii=False, indent=2)
    print(f"\n共 {len(made)} 个状态 → {OUT}")


if __name__ == "__main__":
    main()
