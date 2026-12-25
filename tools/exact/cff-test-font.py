# Builds tests/fonts/musth-cff/MusthCFFTest.otf: a small OpenType (CFF) font
# made for musth's tests, whose glyphs use every Type 2 operator that
# stb_truetype reads, so the vectors run each one against the C original:
# stems (hstem, vstem, hstemhm, vstemhm, with and without a width),
# hintmask and cntrmask, the four flex operators (flex1 both ways), every
# line and curve shorthand, local and global subroutines, and both number
# encodings (28 and 255). The glyph shapes mean nothing. Run once with
# fontTools (not needed by the tests):
#   python3 tools/exact/cff-test-font.py tests/fonts/musth-cff/MusthCFFTest.otf tests/fonts/musth-cff/fanout.cff.bin
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.psCharStrings import T2CharString

def cs(program, private=None, gsubrs=None):
    return T2CharString(program=program, private=private, globalSubrs=gsubrs)

glyphs = {
    '.notdef': [500, 'endchar'],
    # stems in the header, with a width first, then a hintmask
    'A': [520, 50, 40, 600, 40, 'hstem', 60, 50, 'vstem', 'hintmask', b'\xc0', 50, 0, 'rmoveto', 400, 0, 'rlineto', -200, 700, 'rlineto', 'endchar'],
    # hstemhm / vstemhm, a hintmask in the middle and a cntrmask
    'B': [0, 30, 300, 30, 'hstemhm', 40, 40, 300, 40, 'vstemhm', 'hintmask', b'\xf0', 40, 0, 'rmoveto', 300, 0, 300, 300, 0, 300, 'rrcurveto', 'cntrmask', b'\xa0', 'hintmask', b'\x50', -300, 0, -300, -300, 0, -300, 'rrcurveto', 'endchar'],
    # flex: two curves and a depth
    'C': [50, 100, 'rmoveto', 100, 80, 100, 20, 100, -20, 100, -20, 100, 20, 100, 80, 50, 'flex', 0, 500, -600, 0, 'rlineto', 'endchar'],
    # hflex
    'D': [50, 100, 'rmoveto', 120, 100, 60, 120, 120, 100, 120, 'hflex', 0, 400, -580, 0, 'rlineto', 'endchar'],
    # hflex1
    'E': [50, 100, 'rmoveto', 110, 30, 110, 40, 110, 110, 110, -60, 110, 'hflex1', 0, 400, 'rlineto', -550, 0, 'rlineto', 'endchar'],
    # flex1 with the horizontal run larger, then the vertical one
    'F': [50, 100, 'rmoveto', 100, 20, 100, 30, 100, 10, 100, -10, 100, -20, 60, 'flex1', 0, 400, -560, 0, 'rlineto', 'endchar'],
    'G': [100, 50, 'rmoveto', 20, 100, 30, 100, 10, 100, -10, 100, -20, 100, 60, 'flex1', 300, 0, 0, -500, 'rlineto', 'endchar'],
    # every shorthand: h/v moves and lines, hv/vh/vv/hh curves (odd and
    # even counts), rcurveline and rlinecurve
    'H': [60, 'hmoveto', 300, 'vmoveto', 200, 100, 150, 'hlineto', 120, 80, 'vlineto',
          50, 60, 70, 80, 'hvcurveto', 40, 50, 60, 70, 30, 'vhcurveto', 10, 20, 30, 40, 50, 'vvcurveto', 15, 20, 30, 40, 'hhcurveto',
          30, 40, 50, 60, 70, 80, 20, 30, 'rcurveline', 10, 20, 30, 40, 50, 60, 70, 80, 'rlinecurve', 'endchar'],
    # subroutines: a local one and a global one, each returning
    'I': [50, 0, 'rmoveto', 0 - 107, 'callsubr', 0 - 107, 'callgsubr', 'endchar'],
    # numbers: 28 (16-bit) and 255 (16.16 fixed), as rlineto arguments
    'J': [60, 60, 'rmoveto', 1200, 0, 'rlineto', 0, 333.5, 'rlineto', -1200.25, 0, 'rlineto', 'endchar'],
}
order = list(glyphs)
cmap = {ord(n): n for n in order if len(n) == 1}
fb = FontBuilder(1000, isTTF=False)
fb.setupGlyphOrder(order)
fb.setupCharacterMap(cmap)
fb.setupCFF('MusthCFFTest-Regular', {'FullName': 'Musth CFF Test'}, {n: cs(p) for n, p in glyphs.items()}, {})
from fontTools.cffLib import SubrsIndex, GlobalSubrsIndex
cff = fb.font['CFF '].cff
top = cff.topDictIndex[0]
priv = top.Private
local = SubrsIndex()
local.append(cs([0, 300, 300, 0, 0, -300, 'rlineto', 'return'], priv, None))
priv.Subrs = local
gl = cff.GlobalSubrs
gl.append(cs([-150, 150, 150, 150, 150, -150, 'rrcurveto', 'return'], priv, None))
for name in order:
    c = top.CharStrings[name]
    c.private = priv
    c.globalSubrs = gl
fb.setupHorizontalMetrics({n: (glyphs[n][0] if isinstance(glyphs[n][0], int) and glyphs[n][0] > 300 else 600, 0) for n in order})
fb.setupHorizontalHeader(ascent=800, descent=-200)
fb.setupNameTable({'familyName': 'Musth CFF Test', 'styleName': 'Regular'})
fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
fb.setupPost()
fb.save(sys.argv[1])

# A second, hostile font for the work budget: every glyph calls a chain of
# global subroutines, each calling the next ten times (10^5 leaf calls per
# glyph). stb_truetype has no limit; the page refuses it.
if len(sys.argv) > 2:
    fan = FontBuilder(1000, isTTF=False)
    names = ['.notdef', 'A', 'B']
    fan.setupGlyphOrder(names)
    fan.setupCharacterMap({0x41: 'A', 0x42: 'B'})
    fan.setupCFF('MusthCFFFanout-Regular', {'FullName': 'Musth CFF Fanout'}, {n: cs([0, 0, 'rmoveto', 5 - 107, 'callgsubr', 'endchar']) for n in names}, {})
    cff2 = fan.font['CFF '].cff
    top2 = cff2.topDictIndex[0]
    g2 = cff2.GlobalSubrs
    g2.append(cs([1, 1, 'rlineto', -1, -1, 'rlineto', 'return'], top2.Private, None))
    for level in range(1, 6):
        g2.append(cs([level - 1 - 107, 'callgsubr'] * 10 + ['return'], top2.Private, None))
    for name in names:
        c = top2.CharStrings[name]
        c.private = top2.Private
        c.globalSubrs = g2
    fan.setupHorizontalMetrics({n: (600, 0) for n in names})
    fan.setupHorizontalHeader(ascent=800, descent=-200)
    fan.setupNameTable({'familyName': 'Musth CFF Fanout', 'styleName': 'Regular'})
    fan.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fan.setupPost()
    fan.save(sys.argv[2])
