"""Bake independent shadows for each layout. Use Pillow to store the atlas in 8-bit sRGB."""
from pathlib import Path
from PIL import Image
from subprocess import run
import os,sys

root = Path(__file__).resolve().parents[1]
rooms = ('garden','garden-lamps','sculpture','lamps','music','music-lamps','jewel','jewel-lamps')
for room in sys.argv[1:] or rooms:
    if room not in rooms:
        raise SystemExit(f'Unknown gallery layout {room}')
    run(['blender','-b','--factory-startup','--python-exit-code','1','-P','tools/bake.py'],
        env=dict(os.environ,BHB_ROOM=room),cwd=root,check=True)
    with Image.open(root / f'.local/{room}.png') as atlas:
        atlas.convert('RGB').save(root / f'public/room/{room}.webp',lossless=True,method=6)
