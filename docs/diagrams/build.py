"""Write architecture.drawio, then export it with drawio (see README.md in this folder)."""
from pathlib import Path
from xml.sax.saxutils import quoteattr

BASE = "html=0;fontFamily=Helvetica;fontSize=15;fontColor=#15130a;strokeColor=#1b36c8;strokeWidth=1.5;fillColor=#ffffff;"
KIND = {"person": "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;", "file": "shape=document;boundedLbl=1;size=0.18;",
        "store": "shape=cylinder3;boundedLbl=1;size=10;", "model": "shape=hexagon;perimeter=hexagonPerimeter2;fixedSize=1;size=16;fillColor=#fff6bf;",
        "step": "rounded=1;arcSize=12;", "screen": "rounded=1;arcSize=8;fillColor=#e6eaff;strokeColor=#1b36c8;",
        "card": "shape=note;size=14;fillColor=#ffe64f;",
        "zone": "rounded=1;arcSize=4;dashed=1;fillColor=none;strokeColor=#6b6650;verticalAlign=top;align=left;spacingLeft=10;fontStyle=1;"}
NODES = [
    ("z1", "zone", "Once, offline: two public datasets", 10, 10, 960, 130),
    ("z2", "zone", "In the shop owner's browser (a Web Worker; the file is never uploaded)", 10, 176, 960, 340),
    ("data", "store", "Orders from\n2 public shops", 40, 46, 140, 74), ("dev", "step", "Compare 5 methods\non earlier cutoffs", 260, 55, 175, 56),
    ("card", "card", "Selection rule\nwritten first", 510, 52, 150, 62), ("last", "step", "Last cutoff\nscored once", 735, 55, 150, 56),
    ("owner", "person", "Shop owner", 45, 305, 34, 62),
    ("csv", "file", "Orders CSV:\ncustomer, date,\namount", 130, 296, 130, 80),
    ("parse", "step", "Read dates and\nmoney, count\nskipped lines", 310, 303, 130, 66),
    ("back", "step", "Replay the shop's\nown past", 500, 228, 165, 54), ("pick", "model", "Same rule picks\none of 4 methods", 735, 228, 180, 54),
    ("score", "model", "Chance each\ncustomer stops", 500, 346, 165, 54), ("groups", "model", "K-means\ncustomer groups", 500, 436, 165, 54),
    ("list", "screen", "Call list, reasons,\nprofit, trial size", 735, 346, 180, 54), ("show", "screen", "Groups in\nplain words", 735, 436, 180, 54),
]
R, L, D, U = "exitX=1;exitY=0.5;", "entryX=0;entryY=0.5;", "exitX=0.5;exitY=1;", "entryX=0.5;entryY=0;"
EDGES = [("data", "dev", R + L, []), ("dev", "card", R + L, []), ("card", "last", R + L, []),
         ("owner", "csv", R + L, []), ("csv", "parse", R + L, []),
         ("parse", "back", R + L, [(470, 336), (470, 255)]), ("parse", "score", R + L, [(470, 336), (470, 373)]), ("parse", "groups", R + L, [(470, 336), (470, 463)]),
         ("back", "pick", R + L, []), ("pick", "score", D + U, [(825, 314), (582, 314)]), ("score", "list", R + L, []), ("groups", "show", R + L, [])]
cells = [f'<mxCell id="{i}" value={quoteattr(v).replace(chr(10), "&#10;")} style={quoteattr(BASE + KIND[k])} vertex="1" parent="1"><mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/></mxCell>'
         for i, k, v, x, y, w, h in NODES]
EDGE = "rounded=1;html=0;strokeColor=#4a4636;strokeWidth=1.3;endArrow=block;endSize=5;"
for n, (a, b, ends, corners) in enumerate(EDGES):
    points = '<Array as="points">' + "".join(f'<mxPoint x="{x}" y="{y}"/>' for x, y in corners) + "</Array>" if corners else ""
    cells.append(f'<mxCell id="w{n}" style="{EDGE}{ends}" edge="1" parent="1" source="{a}" target="{b}"><mxGeometry relative="1" as="geometry">{points}</mxGeometry></mxCell>')
Path(__file__).with_name("architecture.drawio").write_text(
    '<mxfile><diagram name="architecture"><mxGraphModel background="#ffffff"><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
    + "".join(cells) + "</root></mxGraphModel></diagram></mxfile>\n")
