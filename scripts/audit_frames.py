"""
逐帧体检（第二版）。

第一版报的是"整张网格里的空窗口" —— 那是正常的：雪碧图按 8 列排，最后一行
常常填不满，构建脚本会把这段尾巴裁掉（写进 frames）。真正要查的是
**实际会播放的那几帧里有没有空的** —— 那才会让宠物"消失一下再回来"。
"""
import os, sys, importlib.util
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PETS = os.path.join(ROOT, "pets")
spec = importlib.util.spec_from_file_location("build", os.path.join(ROOT, "scripts", "build.py"))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

bad = 0
for pet in sorted(os.listdir(PETS)):
    d = os.path.join(PETS, pet)
    if not os.path.isdir(d):
        continue
    print(f"\n=== {pet} ===")
    print(f"  {'状态':<14}{'网格':<8}{'播放帧':<8}{'裁掉尾巴':<10}{'播放区内空帧':<14}")
    for f in sorted(os.listdir(d)):
        if not f.endswith(".png") or f.endswith(".ink.png"):
            continue
        state = f[:-4]
        bp = os.path.join(d, f)
        ip = os.path.join(d, state + ".ink.png")
        img = Image.open(bp).convert("RGBA")
        ink = Image.open(ip).convert("RGBA") if os.path.exists(ip) else None
        m = build.analyse(img, ink, pet=pet)
        cols, rows, cw, ch, frames = m["cols"], m["rows"], m["cw"], m["ch"], m["frames"]
        w, h = img.size
        a = img.getchannel("A")

        # 播放清单里的每一帧都必须有内容 —— 空的那种就是会让宠物"消失一下"的元凶
        empties = []
        idx = m.get("idx") or list(range(m["cols"] * m["rows"]))
        for i in idx:
            r, c = divmod(i, cols)
            box = (c * cw, r * ch, min((c + 1) * cw, w), min((r + 1) * ch, h))
            has = a.crop(box).getbbox() is not None
            if not has and ink is not None:
                has = ink.getchannel("A").crop(box).getbbox() is not None
            if not has:
                empties.append(i)

        flag = ""
        if empties:
            flag = "  ← 播放清单里有空帧！"
            bad += len(empties)
        print(f"  {state:<14}{f'{cols}x{rows}':<8}{frames:<8}{m['emptyTail']:<10}{len(empties):<14}{flag}")
        if empties:
            print(f"      空帧位置: {empties}")

print(f"\n播放区内空帧合计: {bad}  {'✅ 干净' if bad == 0 else '⚠ 还有问题'}")
