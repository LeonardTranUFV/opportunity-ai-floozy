"""Render the silent Opportunity AI demos with Python, Pillow and FFmpeg.

Run from any directory: python scripts/oa-demo/render.py
Uses Windows Segoe UI. Set OA_DEMO_FONTS to an alternate font directory.
"""
import math
import os
from functools import lru_cache
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "demos"
FONTS = Path(os.environ.get("OA_DEMO_FONTS", "C:/Windows/Fonts"))
WIDTH, HEIGHT, FPS = 1280, 720, 24
INK, MUTED, BLUE = "#122746", "#4D627E", "#155AC9"
PALE, LINE, WHITE = "#EAF2FF", "#CBDCF1", "#FFFFFF"

FIND = [
    (0, "Find a fencing job.", "Start in Opportunities and search for your trade."),
    (3.6, "Spot a local match.", "The Burnaby post calls for a cedar fence replacement."),
    (7.5, "Read the request.", "Expand the post text to check the scope and timing."),
]
REPLY = [
    (0, "Start with a draft.", "Generate a personalized response for the fence job."),
    (3, "Review the draft.", "Check the comment, then use Open post to take it to the thread."),
    (7.1, "Make it yours.", "Paste the draft and add when you can stop by."),
    (11.15, "Ready to post.", "Review the edited comment. You decide when to post."),
]

@lru_cache(maxsize=None)
def font(size, weight):
    file = {"regular": "segoeui.ttf", "medium": "seguisb.ttf", "bold": "segoeuib.ttf"}[weight]
    return ImageFont.truetype(str(FONTS / file), size)


def label(draw, x, y, value, size, color=INK, weight="regular"):
    draw.text((x, y), value, font=font(size, weight), fill=color, anchor="lt")


def wrap(draw, x, y, value, size, width, line_height, color=INK, weight="regular"):
    line = ""
    for word in value.split():
        candidate = f"{line} {word}".strip()
        if line and draw.textlength(candidate, font=font(size, weight)) > width:
            label(draw, x, y, line, size, color, weight)
            y += line_height
            line = word
        else:
            line = candidate
    if line:
        label(draw, x, y, line, size, color, weight)


def box(draw, x, y, w, h, fill=WHITE, stroke=None, radius=14, line=1):
    draw.rounded_rectangle((x, y, x+w, y+h), radius=radius, fill=fill, outline=stroke, width=line)


def button(draw, x, y, name, width, primary=True):
    box(draw, x, y, width, 48, BLUE if primary else WHITE, None if primary else LINE, 9)
    label(draw, x+16, y+14, name, 21, WHITE if primary else BLUE, "medium")


def chip(draw, x, y, name, bg=PALE, fg=BLUE):
    width = int(draw.textlength(name, font=font(17, "medium"))) + 24
    box(draw, x, y, width, 32, bg, radius=16)
    label(draw, x+12, y+8, name, 17, fg, "medium")
    return width


def magnifier(draw, x, y, color=MUTED):
    draw.ellipse((x, y, x+13, y+13), outline=color, width=2)
    draw.line((x+12, y+12, x+19, y+19), fill=color, width=2)


def backdrop():
    image = Image.new("RGB", (WIDTH, HEIGHT))
    draw = ImageDraw.Draw(image)
    for y in range(HEIGHT):
        fraction = y / HEIGHT
        draw.line((0, y, WIDTH, y), fill=(
            round(251 - 23*fraction), round(253 - 13*fraction), 255,
        ))
    for y in range(112, 604, 21):
        for x in range(35, 1250, 21):
            draw.ellipse((x, y, x+2, y+2), fill="#D9E8FC")
    for offset in range(13, 0, -1):
        box(draw, 411-offset, 110+offset, 820+offset*2, 491+offset,
            f"#{(220+offset):02x}{(232+offset):02x}fa", radius=22+offset)
    box(draw, 411, 110, 820, 491, WHITE, LINE, 22)
    draw.line((412, 170, 1230, 170), fill=LINE)
    return image


BACKGROUND = backdrop()


def frame_shell(draw, mode, beat, t, duration):
    box(draw, 48, 43, 36, 36, BLUE, radius=10)
    draw.line([(57, 68), (64, 58), (69, 63), (75, 53)], fill=WHITE, width=3, joint="curve")
    draw.line((69, 53, 75, 53, 75, 59), fill=WHITE, width=3, joint="curve")
    label(draw, 95, 48, "Opportunity AI", 27, INK, "bold")
    chip(draw, 1086, 46, "EXAMPLE JOB")
    chapter = "Find a job" if mode == "find" else "Draft a reply"
    chip(draw, 49, 192, chapter)
    wrap(draw, 47, 251, beat[1], 59, 345, 68, INK, "bold")
    wrap(draw, 50, 430, "Cedar fence replacement", 27, 320, 35, INK, "medium")
    label(draw, 50, 480, "Burnaby, BC", 24, MUTED)
    box(draw, 48, 625, 1183, 60, "#142E52", radius=14)
    label(draw, 70, 642, beat[2], 28, WHITE, "medium")
    box(draw, 66, 679, 1146, 3, "#3D577D", radius=1)
    box(draw, 66, 679, max(2, round(1146*t/duration)), 3, "#76AEFF", radius=1)


def panel_header(draw, name, source):
    label(draw, 439, 130, name, 28, INK, "bold")
    w = draw.textlength(source, font=font(18, "medium"))
    label(draw, 1206-w, 137, source, 18, MUTED, "medium")


def find_panel(draw, t):
    panel_header(draw, "Opportunities", "Opportunity AI")
    searching = 1.35 <= t < 3.45
    query = "fence"[:min(5, int(max(0, t-1.55)*7))]
    box(draw, 438, 188, 325, 50, WHITE, BLUE if searching else LINE, 10, 2 if searching else 1)
    magnifier(draw, 454, 203, BLUE if searching else MUTED)
    label(draw, 485, 202, query or "Search leads…", 22, INK if query else MUTED)
    if searching and int(t * 4) % 2:
        x = 487 + draw.textlength(query, font=font(22, "regular"))
        draw.line((x, 200, x, 225), fill=BLUE, width=2)
    if searching or 3.0 <= t < 4.25:
        chip(draw, 655, 197, "Enter")
    button(draw, 1003, 189, "Best Match", 199, False)
    draw.line((1168, 209, 1175, 216, 1182, 209), fill=BLUE, width=2, joint="curve")

    if t < 3.6:
        box(draw, 438, 257, 764, 126, "#F8FAFD", LINE)
        chip(draw, 456, 271, "LANDSCAPING", "#EDF0F4", MUTED)
        label(draw, 456, 318, "Backyard cleanup", 31, INK, "bold")
        label(draw, 879, 325, "New Westminster, BC", 23, MUTED)
        box(draw, 438, 400, 764, 151, "#F8FBFF", LINE)
        chip(draw, 456, 416, "FENCING")
        label(draw, 456, 462, "Replace a leaning cedar fence", 31, INK, "bold")
        label(draw, 456, 506, "Burnaby, BC", 23, MUTED)
        return

    box(draw, 438, 257, 764, 321, "#F8FBFF", "#ABC9F2", 14, 2)
    tag = chip(draw, 460, 274, "FENCING")
    chip(draw, 470+tag, 274, "FACEBOOK", "#EAF0F7", MUTED)
    label(draw, 461, 322, "Replace a leaning cedar fence", 35, INK, "bold")
    label(draw, 461, 374, "Burnaby, BC  ·  Found in a local group", 24, MUTED)
    box(draw, 461, 420, 716, 48, PALE if t >= 7.5 else WHITE, LINE, 9)
    chevron = (479, 442, 485, 448, 491, 442) if t >= 7.5 else (482, 439, 488, 445, 482, 451)
    draw.line(chevron, fill=BLUE, width=2, joint="curve")
    label(draw, 501, 435, "Raw social post text" if t >= 7.5 else "View Raw Social Post Text",
          22, BLUE, "medium")
    if t >= 7.5:
        wrap(draw, 481, 488,
             "“Looking for someone to replace about 60 ft of cedar fencing in Burnaby this month. Any recommendations?”",
             23, 663, 31)


DRAFT = "Hi! I can help with your cedar fence in Burnaby. Are you free this week for me to take a look?"


def reply_panel(draw, t):
    if t < 7.1:
        panel_header(draw, "Opportunities", "Opportunity AI")
        label(draw, 440, 193, "Replace a leaning cedar fence", 35, INK, "bold")
        label(draw, 440, 240, "Burnaby, BC  ·  About 60 ft of cedar fencing", 23, MUTED)
        if t < 3:
            box(draw, 438, 285, 764, 133, "#F8FBFF", LINE)
            button(draw, 458, 326, "Writing…" if t >= 2.4 else "Generate Personalized Response", 372)
            return
        box(draw, 438, 284, 764, 184, "#F8FBFF", LINE)
        label(draw, 460, 309, "Comment draft", 24, BLUE, "bold")
        button(draw, 1094, 299, "Copy", 88, False)
        wrap(draw, 460, 364, DRAFT, 26, 685, 35)
        button(draw, 439, 492, "Open post", 155)
        return

    panel_header(draw, "Original post", "Example social thread")
    label(draw, 440, 192, "Cedar fence help in Burnaby", 32, INK, "bold")
    wrap(draw, 440, 239,
         "Looking for someone to replace about 60 ft of cedar fencing this month.",
         23, 722, 30, MUTED)
    box(draw, 439, 316, 761, 190, "#F8FBFF", "#ABC9F2", 12, 2)
    label(draw, 460, 337, "Write a comment", 22, BLUE, "bold")
    label(draw, 460, 379, "Hi! I can help with your cedar fence in Burnaby.", 24)
    old = "Are you free this week for me to take a look?"
    new = "I can stop by Thursday after 4 to take a look."
    if t < 8.25:
        label(draw, 460, 419, old, 24)
    elif t < 8.9:
        w = draw.textlength(old, font=font(24, "regular"))
        box(draw, 456, 413, w+10, 34, "#CFE2FF", radius=4)
        label(draw, 460, 419, old, 24)
    else:
        line = new[:int((t-8.9)*25)+1]
        label(draw, 460, 419, line, 24, BLUE, "medium")
        if t < 11.15 and int(t*4) % 2:
            end = 461 + draw.textlength(line, font=font(24, "medium"))
            draw.line((end, 413, end, 444), fill=BLUE, width=2)
    button(draw, 1095, 522, "Post", 105)


def smooth(n):
    return n*n*(3-2*n)


def cursor(draw, t, points):
    if t < points[0][0] or t > points[-1][0]:
        return
    for (start, sx, sy), (end, ex, ey) in zip(points, points[1:]):
        if start <= t <= end:
            fraction = smooth((t-start)/(end-start))
            x, y = round(sx+(ex-sx)*fraction), round(sy+(ey-sy)*fraction)
            draw.polygon([(x+2,y+3),(x+2,y+27),(x+9,y+21),(x+14,y+32),
                          (x+20,y+28),(x+14,y+18),(x+24,y+18)], fill="#89A4C7")
            draw.line([(x,y),(x,y+24),(x+7,y+18),(x+12,y+29),(x+17,y+25),
                       (x+12,y+15),(x+22,y+15),(x,y)], fill=WHITE, width=3, joint="curve")
            draw.polygon([(x,y),(x,y+24),(x+7,y+18),(x+12,y+29),(x+17,y+25),
                          (x+12,y+15),(x+22,y+15)], fill=INK)
            return


def click(draw, t, events):
    for moment, x, y in events:
        delta = (t-moment) / 0.42
        if 0 <= delta <= 1:
            radius = int(7 + 22*delta)
            strength = 1-delta
            color = (int(211-190*strength), int(230-140*strength), int(255-54*strength))
            draw.ellipse((x-radius,y-radius,x+radius,y+radius), outline=color, width=2)


FIND_POINTER = [(0.55, 810, 278), (1.35, 520, 214), (3.72, 520, 214),
                (4.65, 765, 348), (6.65, 765, 348), (7.5, 682, 449),
                (7.95, 682, 449), (8.4, 1074, 527)]
REPLY_POINTER = [(0.55, 834, 463), (2.4, 662, 349), (2.85, 662, 349),
                 (3.55, 951, 451), (5.9, 951, 451), (6.85, 532, 516),
                 (7.06, 532, 516), (7.14, 630, 422), (8.25, 730, 427),
                 (8.9, 730, 427), (9.3, 1020, 470)]


def make_frame(mode, t, duration):
    source = FIND if mode == "find" else REPLY
    beat = next(beat for beat in reversed(source) if t >= beat[0])
    image = BACKGROUND.copy()
    draw = ImageDraw.Draw(image)
    frame_shell(draw, mode, beat, t, duration)
    if mode == "find":
        find_panel(draw, t)
        click(draw, t, [(1.35, 520, 214), (7.5, 682, 449)])
        cursor(draw, t, FIND_POINTER)
    else:
        reply_panel(draw, t)
        click(draw, t, [(2.4, 662, 349), (6.85, 532, 516), (8.25, 730, 427)])
        cursor(draw, t, REPLY_POINTER)
    return image


def render(mode, duration):
    clip = OUT / f"{mode}.mp4"
    poster = OUT / f"{mode}.jpg"
    make_frame(mode, 0, duration).save(poster, quality=87, optimize=True)
    args = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{WIDTH}x{HEIGHT}",
        "-framerate", str(FPS), "-i", "pipe:0", "-an", "-c:v", "libx264",
        "-preset", "fast", "-crf", "21", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", str(clip),
    ]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as process:
        for i in range(math.ceil(duration*FPS)):
            process.stdin.write(make_frame(mode, i/FPS, duration).tobytes())
        process.stdin.close()
        if process.wait():
            raise RuntimeError(f"FFmpeg failed to encode {clip}")
    print(f"{clip.name}: {clip.stat().st_size:,} bytes", flush=True)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    render("find", 11.5)
    render("reply", 14.75)
