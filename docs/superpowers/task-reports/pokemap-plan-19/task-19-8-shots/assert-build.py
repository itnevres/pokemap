#!/usr/bin/env python3
"""Plan 19 Task 19-8 step 3: assert the new trainer reached the build output. Run inside WSL after build-check.
   assert-build.py gba                      -> sParty_Pmtest is in the ELF symbol table (the .map lists no static symbols)
   assert-build.py gbc <clone> <CLASS>      -> the built ROM's group for <CLASS> holds as many parties as the class has consts
                                               (walks the group from its .sym address; also checks the walk ends at the next group)"""
import re, sys, os
fam = sys.argv[1]; home = os.path.expanduser("~/build-check/" + fam)
if fam == "gba":
    # `static const` arrays are local symbols: they are in the ELF symbol table, not in the linker map's global list.
    import subprocess
    out = subprocess.run(["/opt/devkitpro/devkitARM/bin/arm-none-eabi-nm", home + "/pokemonHnS.elf"], capture_output=True, text=True).stdout
    hit = [l for l in out.splitlines() if l.endswith(" sParty_Pmtest")]
    print("PASS" if hit else "FAIL", "GBA ELF symbol table has sParty_Pmtest:", hit[:2]); sys.exit(0 if hit else 1)
clone, cls = sys.argv[2], sys.argv[3]
camel = "".join(w.capitalize() for w in cls.lower().split("_")) + "Group"
sym = {}
for l in open(home + "/pokecrystal.sym"):
    m = re.match(r"([0-9a-f]{2}):([0-9a-f]{4}) (\S+)", l)
    if m: sym[m.group(3)] = (int(m.group(1), 16), int(m.group(2), 16))
groups = sorted(((b, a, n) for n, (b, a) in sym.items() if n.endswith("Group") and a >= 0x4000), key=lambda g: (g[0], g[1]))
start = sym[camel]; nxt = next(g for g in groups if (g[0], g[1]) > start)
rom = open(home + "/pokecrystal.gbc", "rb").read()
off = lambda bank, addr: bank * 0x4000 + (addr - 0x4000)
consts = open(clone + "/constants/trainer_constants.asm", errors="replace").read().replace("\r", "")
block = re.search(r"trainerclass " + cls + r"\b[^\n]*\n(.*?)(?=\n\s*trainerclass |\Z)", consts, re.S).group(1)
n_consts = len(re.findall(r"^\s*const \w+", block, re.M))
p = off(*start); end = off(nxt[0], nxt[1]); parties = 0
while p < end and parties < 255:
    while rom[p] != 0x50: p += 1          # name, '@'-terminated
    p += 1; ttype = rom[p]; p += 1
    size = 2 + (1 if ttype & 2 else 0) + (4 if ttype & 1 else 0)   # TRAINERTYPE_ITEM = bit 1, TRAINERTYPE_MOVES = bit 0
    while rom[p] != 0xFF: p += size
    p += 1; parties += 1
ok = parties == n_consts and p == end
print("PASS" if ok else "FAIL", f"GBC {cls}: {parties} parties in ROM at {camel} (ends at next group: {p == end}), {n_consts} consts in trainer_constants.asm")
sys.exit(0 if ok else 1)
