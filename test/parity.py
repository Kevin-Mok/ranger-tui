"""Print the key table that ranger's own parser builds from the live config."""
import json
import re
from pathlib import Path

from ranger.ext.keybinding_parser import KeyMaps, parse_keybinding

confdir = Path.home() / ".config/ranger"
maps, keys = KeyMaps(), set()
for name in ("rc.conf", "key_mappings.conf"):
    for line in (confdir / name).read_text().splitlines():
        if match := re.match(r"map\s+(\S+)\s+(.+)", line):
            maps.bind("browser", match[1], match[2])
            keys.add(match[1])
        elif match := re.match(r"copymap\s+(\S+)\s+(.+)", line):
            for target in match[2].split():
                maps.copy("browser", match[1], target)
                keys.add(target)

unreachable = []
for key in keys:
    node = maps["browser"]
    for token in parse_keybinding(key):
        node = node.get(token) if isinstance(node, dict) else None
    if not isinstance(node, str):
        unreachable.append(key)
print(json.dumps({"unique": len(keys), "unreachable": sorted(unreachable)}))
