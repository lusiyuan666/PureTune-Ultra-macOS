"""Check the interaction inventory against two Git revisions, without checkout."""
from fnmatch import fnmatchcase
from pathlib import Path
import re
import subprocess
import sys
from xml.etree import ElementTree as XML

repo, base, tip = sys.argv[1:4]
root = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(["git", "-C", repo, *args])


def events(commit, name):
    if not git("ls-tree", commit, "--", name):
        return set()
    result = set()
    for element in XML.fromstring(git("show", commit + ":" + name)).iter():
        for attr, value in element.attrib.items():
            if not re.fullmatch(r"[A-Za-z_]\w*", value):
                continue
            if attr == "Handler" or attr.endswith((
                "Click", "Checked", "Changed", "Down", "Up", "Leave", "Enter",
                "Drop", "Loaded", "Activated", "Closed", "Move", "Deactivated",
                "Opened", "Wheel", "Closing", "Focus", "DragOver", "Scroll",
            )):
                result.add(value)
    return result


added = set()
for path in git("diff", "--name-only", base, tip, "--", "*.xaml").decode().splitlines():
    entries = events(tip, path) - events(base, path)
    added.update((Path(path).stem, name) for name in entries)
    if entries:
        print(Path(path).name, len(entries))

# This only checks completeness of the map and the referenced files. Runtime
# behavior and differences between systems are covered separately in PARITY.md.
mapped = set()
for row in (root / "WINDOWS_CONTROLS.md").read_text().splitlines():
    if not row.startswith("| `"):
        continue
    window, handlers, detail, files = [part.strip() for part in row.strip("|").split("|")]
    if not detail:
        raise SystemExit("缺少操作说明")
    for key in handlers.strip("`").split():
        entry = window.strip("`"), key
        if entry in mapped:
            raise SystemExit("重复条目 " + str(entry))
        mapped.add(entry)
    for file in re.findall(r"`([^`]+)`", files):
        if not (root / file).is_file():
            raise SystemExit("找不到对应文件 " + file)
if mapped != added:
    print("未定位", sorted(added - mapped))
    print("请复核", sorted(mapped - added))
    raise SystemExit(2)
print("PASS", len(added), "new Windows handlers mapped to macOS sources and checks")

# The file map also covers source changes without an associated XAML event.
# Always read from the two commits, even with a dirty Windows working copy.

changed = set(git("diff", "--name-only", base, tip).decode().splitlines())
covered = set()
shared = 0
prefix = None
for row in (root / "WINDOWS_FILES.md").read_text().splitlines():
    if row.startswith("| Windows "):
        match = re.search(r"`(CloudLitePlayer/[^`]*)`", row)
        prefix = match.group(1) if match else ""
    elif row.startswith("| `"):
        source, target, verification = [s.strip() for s in row.strip("|").split("|")]
        if prefix is None or not target or not verification:
            raise SystemExit("文件对照表缺少栏目")
        for pattern in re.findall(r"`([^`]+)`", source):
            found = {s for s in changed if fnmatchcase(s, prefix + pattern)}
            if not found:
                raise SystemExit("上游变更没有对应文件 " + prefix + pattern)
            if covered & found:
                raise SystemExit("重复记录上游文件 " + str(sorted(covered & found)))
            covered.update(found)
            if prefix == "CloudLitePlayer/Services/":
                for name in found:
                    if (root.parent / name).read_bytes() != git("show", tip + ":" + name):
                        raise SystemExit("共用服务的内容与 Windows 不同 " + name)
                    shared += 1
        for file in re.findall(r"`([^`]+)`", target + " " + verification):
            if not (root / file).is_file():
                raise SystemExit("找不到对应实现或验证入口 " + file)

if changed != covered:
    raise SystemExit("未覆盖的 Windows 文件 " + str(sorted(changed - covered)))
print("PASS", len(covered), "Windows files mapped,", shared, "shared services byte-identical")

# Changes to stored preferences can be introduced entirely in code without
# adding a XAML handler. Include modified getters (e.g. the two quality levels)
# as well as new public properties on settings and saved queue entries.
settings_path = "CloudLitePlayer/Services/AppSettingsService.cs"
delta = git("diff", "--no-color", "--unified=0", base, tip, "--", settings_path).decode()
property_header = re.compile(
    r"^\+\s*public[ \t]+(?!class |enum |static |const )[\w<>,.?\[\] ]+?[ \t]+(\w+)[ \t]*(?:\{|$)", re.M
)
properties = set(property_header.findall(delta))
doc = (root / "PARITY.md").read_text()
section = doc.split("### Windows 设置与队列字段\n", 1)[1].split("\n### ", 1)[0]
inventory = set()
for row in section.splitlines():
    if not row.startswith("| `"):
        continue
    win, mac, note, source, test = [cell.strip().strip("`") for cell in row.strip("|").split("|")]
    names, targets = win.split(), mac.split()
    if not note or not names or len(names) != len(targets):
        raise SystemExit("请逐项对应 Windows 和 Mac 设置 " + win)
    if not (root / test).is_file():
        raise SystemExit("缺少设置验证入口 " + test)
    code = (root / source).read_text()
    for key, target in zip(names, targets):
        if key in inventory:
            raise SystemExit("重复设置 " + key)
        if not re.search(r"\b" + re.escape(target) + r"\b", code):
            raise SystemExit("设置缺少对应实现 " + source + " " + target)
        inventory.add(key)
if properties != inventory:
    print("待补充的设置", sorted(properties - inventory))
    print("请复核的设置", sorted(inventory - properties))
    raise SystemExit(2)
print("PASS", len(properties), "Windows settings and queue properties mapped to macOS")
