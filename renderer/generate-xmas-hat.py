#!/usr/bin/env python3
"""
Generate the Christmas pack (pets/psyduck-xmas) from pets/psyduck by drawing a Santa hat
on every frame. The head is found per cell as the first run of wide yellow rows, so
effects above the head (stars, "?", cloud, psychic ring) are left alone; the hair tuft
under the brim is erased so it does not poke through.

Usage: python3 renderer/generate-xmas-hat.py pets/psyduck/spritesheet.png pets/psyduck-xmas/spritesheet.png
Needs Pillow and numpy.
"""
import sys
from PIL import Image, ImageDraw
import numpy as np
im=None
def head(r,c):
    global im
    cell=im[r*208:(r+1)*208,c*192:(c+1)*192]
    a=cell[...,3]>128
    if a.sum()<50: return None
    R,G,B=cell[...,0],cell[...,1],cell[...,2]
    yel=a&(R>200)&(G>150)&(B<140)
    cnt=yel.sum(1)
    rows=np.nonzero(cnt>=14)[0]
    # need run of >=10 consecutive rows
    for y in rows:
        if all(cnt[y+k]>=14 for k in range(10)):
            top=y;break
    xs=np.nonzero(yel[top+3])[0]; cx=(xs.min()+xs.max())/2
    w=np.nonzero(yel[top+28])[0]; 
    return top,cx,(w.max()-w.min())
S=4
OUT='#6b3a1a'
def bez(p0,p1,p2,n=24):
    return [((1-t)**2*p0[0]+2*(1-t)*t*p1[0]+t*t*p2[0],(1-t)**2*p0[1]+2*(1-t)*t*p1[1]+t*t*p2[1]) for t in [i/n for i in range(n+1)]]

def hat(width, flop=1):
    """Return RGBA hat image (1x scale) and brim-centre anchor."""
    W,H=int(width*1.9),62
    im=Image.new('RGBA',(W*S,H*S),(0,0,0,0)); d=ImageDraw.Draw(im)
    cx=W/2; by=H-12           # brim centre
    bw=width*0.86
    x0,x1=cx-bw/2+3,cx+bw/2-3
    tip=(cx+bw*0.62, by-40)
    left=bez((x0,by),(cx-bw*0.18,by-44),tip)
    right=bez(tip,(cx+bw*0.30,by-26),(x1,by))
    cone=[(x*S,y*S) for x,y in left+right]
    d.polygon(cone,fill='#d92b3a',outline=OUT,width=int(1.6*S))
    # shade strip on the far side
    sh=bez((cx+bw*0.12,by),(cx+bw*0.26,by-24),tip)
    shade=[(x*S,y*S) for x,y in sh]+[(x*S,y*S) for x,y in right]
    d.polygon(shade,fill='#b01f2e')
    d.line(cone+[cone[0]],fill=OUT,width=int(1.6*S),joint='curve')
    # highlight
    hl=bez((cx-bw*0.22,by-6),(cx-bw*0.16,by-26),(cx+bw*0.05,by-34),12)
    d.line([(x*S,y*S) for x,y in hl],fill='#f2697a',width=int(1.6*S))
    # brim
    bh=10
    d.rounded_rectangle([(cx-bw/2-2)*S,(by-bh/2)*S,(cx+bw/2+2)*S,(by+bh/2)*S],radius=bh/2*S,fill='#ffffff',outline=OUT,width=int(1.6*S))
    d.rounded_rectangle([(cx-bw/2+1)*S,(by+0.5)*S,(cx+bw/2-1)*S,(by+bh/2-1.2)*S],radius=3*S,fill='#e4e7ee')
    # pom
    pr=5.2
    d.ellipse([(tip[0]-pr)*S,(tip[1]-pr)*S,(tip[0]+pr)*S,(tip[1]+pr)*S],fill='#ffffff',outline=OUT,width=int(1.6*S))
    d.ellipse([(tip[0]-pr+2)*S,(tip[1]+0.5)*S,(tip[0]+pr-1.5)*S,(tip[1]+pr-1.6)*S],fill='#e4e7ee')
    if flop < 0:
        im=im.transpose(Image.FLIP_LEFT_RIGHT)
    im=im.resize((W,H),Image.LANCZOS)
    return im,(cx,by)

def build(src,dst):
    global im
    im=np.array(Image.open(src).convert('RGBA')).astype(int)
    sheet=Image.open(src).convert('RGBA')
    out=sheet.copy()
    for r in range(11):
        for c in range(8):
            h=head(r,c)
            if h is None: continue
            top,cx,w=h
            flop = -1 if r in (1,6,8) else 1          # walking right: tip flops back to the left
            tilt = {1:-6,2:6}.get(r,-4 if c%2 else -3)
            hm,(ax,ay)=hat(w,flop)
            hm=hm.rotate(tilt,resample=Image.BICUBIC,expand=False,center=(ax,ay))
            ox=int(round(c*192+cx-ax)); oy=int(round(r*208+top+8-ay))
            # hide the hair tuft that would poke out from under the hat
            px=out.load()
            for yy in range(r*208, r*208+top+7):
                for xx in range(int(c*192+cx-w*0.75), int(c*192+cx+w*0.75)):
                    p=px[xx,yy]
                    if p[3]>0 and p[0]+p[1]+p[2]<230: px[xx,yy]=(0,0,0,0)
            # keep inside the cell
            cell=Image.new('RGBA',(192,208),(0,0,0,0))
            cell.alpha_composite(hm,(ox-c*192,oy-r*208)) if ox-c*192>=0 and oy-r*208>=0 else cell.paste(hm,(ox-c*192,oy-r*208),hm)
            out.alpha_composite(cell,(c*192,r*208))
    out.save(dst,optimize=True)

if __name__=='__main__':
    build(sys.argv[1],sys.argv[2])
