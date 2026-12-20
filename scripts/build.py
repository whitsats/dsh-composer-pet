"""
构建 dsh-composer-pet 的 lib/client.js

素材约定：pets/<名字>/
    <状态>.png            该状态的一条雪碧图（横向排帧，多行时按行读取）
    <状态>.ink.png        可选：道具遮罩层（用主题的三级标签色填充）
    pet.json              可选：{"label": "...", "scale": 2, "aliases": {...}}

输出：lib/client.js = src/client.template.js 里的占位符替换成完整资源表

用法：
    python build.py           生成
    python build.py --dry     只分析并打印网格，不写文件
"""
import os, sys, json, base64, io
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PETS = os.path.join(ROOT, "pets")
TPL = os.path.join(ROOT, "src", "client.template.js")
OUT = os.path.join(ROOT, "lib", "client.js")
MARK = "/*__PETS__*/"

# 状态机用的规范状态名（模板按这些名字取图；缺的用 aliases 补）
CANON = ["idle", "idle-look", "idle-wave", "thinking", "typing", "happy",
         "sleeping", "waking", "poke-left", "poke-right", "error",
         "notification", "compacting", "building", "conducting", "music",
         "tickle", "drag", "idle-laptop"]

ALIASES = {
    "deepy": {"idle-wave": "idle-spout"},
    "whalegirl": {"idle-wave": "idle-spout"},
}


def segments(mask_1d):
    segs, s = [], None
    for i, on in enumerate(mask_1d):
        if on and s is None:
            s = i
        elif not on and s is not None:
            segs.append((s, i)); s = None
    if s is not None:
        segs.append((s, len(mask_1d)))
    return segs


def profile(alpha, w, h, axis):
    """每一列（或行）的透明像素数 —— 用来找网格周期。"""
    if axis == "x":
        return [sum(1 for y in range(h) if alpha.getpixel((x, y)) > 8) for x in range(w)]
    return [sum(1 for x in range(w) if alpha.getpixel((x, y)) > 8) for y in range(h)]


def count_bands(prof, frac=0.06):
    """
    阈值分段数：把"某一行/列的不透明像素数低于峰值 frac"当作间隔。
    实测（Deepy idle）在 2%~15% 阈值区间内稳定给同一答案，比找绝对空隙稳。
    """
    mx = max(prof) if prof else 0
    if mx == 0:
        return 1
    thr = mx * frac
    count, inside = 0, False
    for v in prof:
        if v >= thr and not inside:
            count += 1
            inside = True
        elif v < thr:
            inside = False
    return max(1, count)


def cell_size(w, h, cols, rows):
    return round(w / cols), round(h / rows)


# claude-style 的雪碧图列数：CSS 默认 --dsh-claude-mascot-columns:8，
# 文档也写"the eight-to-a-row grids the other two use"。行数则每张不同，实测得出。
COLS_FIXED = {"crab": 8, "deepy": 8}

# 文档写死的格子（STYLE.md：鲸鱼娘 69×66 逻辑像素 @2x，整条横排而非 8 列网格）
KNOWN_CELL = {"whalegirl": (69, 66)}


def analyse(img, ink, pet=None):
    w, h = img.size
    a = img.getchannel("A")

    if pet in KNOWN_CELL:
        cw, ch = KNOWN_CELL[pet]
        cols, rows = max(1, round(w / cw)), max(1, round(h / ch))
    else:
        cols = COLS_FIXED.get(pet) or count_bands(profile(a, w, h, "x"))
        rows = count_bands(profile(a, w, h, "y"))
        cw, ch = cell_size(w, h, cols, rows)

    ground, top = 0, ch
    for r in range(rows):
        for c in range(cols):
            box = (c * cw, r * ch, min((c + 1) * cw, w), min((r + 1) * ch, h))
            bb = a.crop(box).getbbox()
            if ink is not None:
                ib = ink.getchannel("A").crop(box).getbbox()
                if ib:
                    bb = ib if bb is None else (min(bb[0], ib[0]), min(bb[1], ib[1]),
                                                max(bb[2], ib[2]), max(bb[3], ib[3]))
            if bb:
                ground = max(ground, bb[3])
                top = min(top, bb[1])

    # 播放清单：只收**真的有内容**的窗口，按行主序。
    # 不能只裁尾巴 —— 有的雪碧图中间也有空窗口（deepy/happy 第 5、6 格）。
    # 按 cols×rows 播就会播到空白帧，宠物"消失一下再回来"，看着就是闪。
    idx = []
    for r in range(rows):
        for c in range(cols):
            box = (c * cw, r * ch, min((c + 1) * cw, w), min((r + 1) * ch, h))
            has = a.crop(box).getbbox() is not None
            if not has and ink is not None:
                has = ink.getchannel("A").crop(box).getbbox() is not None
            if has:
                idx.append(r * cols + c)
    empty_total = cols * rows - len(idx)

    return {"cols": cols, "rows": rows, "cw": cw, "ch": ch,
            "ground": ground, "top": top, "w": w, "h": h,
            "idx": idx, "frames": max(1, len(idx)), "emptyTail": empty_total}


def data_url(path):
    with open(path, "rb") as fh:
        return "data:image/png;base64," + base64.b64encode(fh.read()).decode()


def build(dry=False):
    pets, order = {}, []
    for name in sorted(os.listdir(PETS)):
        d = os.path.join(PETS, name)
        if not os.path.isdir(d):
            continue
        cfg = {}
        cj = os.path.join(d, "pet.json")
        if os.path.exists(cj):
            cfg = json.load(io.open(cj, encoding="utf-8"))
        states = {}
        pngs = sorted(f for f in os.listdir(d)
                      if f.endswith(".png") and not f.endswith(".ink.png"))
        print(f"\n=== {name}  ({len(pngs)} 个状态) ===")
        print(f"  {'状态':<14}{'尺寸':<12}{'列':<4}{'行':<4}{'格':<9}{'帧':<5}{'地面线':<7}{'PNG':<9}")
        for f in pngs:
            state = f[:-4]
            bp = os.path.join(d, f)
            ip = os.path.join(d, state + ".ink.png")
            img = Image.open(bp).convert("RGBA")
            ink = Image.open(ip).convert("RGBA") if os.path.exists(ip) else None
            m = analyse(img, ink, pet=name)
            states[state] = m
            states[state]["body"] = data_url(bp)
            if ink is not None:
                states[state]["ink"] = data_url(ip)
            print(f"  {state:<14}{str(m['w'])+'x'+str(m['h']):<12}{m['cols']:<4}{m['rows']:<4}"
                  f"{str(m['cw'])+'x'+str(m['ch']):<9}{m['frames']:<5}{m['ground']:<7}"
                  f"{round(os.path.getsize(bp)/1024,1)} KB")
        pets[name] = {
            "label": cfg.get("label", name),
            "scale": cfg.get("scale", 2),
            "smooth": bool(cfg.get("smooth", False)),
            "aliases": dict(ALIASES.get(name, {}), **cfg.get("aliases", {})),
            "states": states,
        }
        order.append(name)
        missing = [s for s in CANON if s not in states and s not in pets[name]["aliases"]]
        if missing:
            print(f"  ! 规范状态里缺: {', '.join(missing)}")

    data = json.dumps({"order": order, "pets": pets}, ensure_ascii=False, separators=(",", ":"))
    if dry:
        print(f"\n[--dry] 资源表 {round(len(data)/1024)} KB，未写文件")
        return
    tpl = io.open(TPL, encoding="utf-8").read()
    assert MARK in tpl, "模板里找不到占位符"
    js = tpl.replace(MARK, data)
    io.open(OUT, "w", encoding="utf-8", newline="\n").write(js)
    print(f"\n写出 {OUT}  {round(len(js)/1024,1)} KB（资源 {round(len(data)/1024)} KB）")


if __name__ == "__main__":
    build(dry="--dry" in sys.argv)
