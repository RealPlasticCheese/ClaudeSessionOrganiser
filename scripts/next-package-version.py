import re
import sys


versions = []
for line in sys.stdin:
    match = re.search(r"\srefs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", line.rstrip())
    if match:
        versions.append(tuple(int(part) for part in match.groups()))

if versions:
    major, minor, patch = max(versions)
    print(f"{major}.{minor}.{patch + 1}")
else:
    print("0.1.0")
