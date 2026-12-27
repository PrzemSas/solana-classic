"""Flag new 32-byte Base58 literals in local Git history and the index.

No network, keys or external Python packages required. This is a review aid,
not a replacement for reading the diff and scanning for secrets.
"""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
ALPHABET = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
WORD = re.compile(rb"(?<![A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{32,44}(?![A-Za-z0-9])")


def is_key(value):
    n = 0
    for c in value:
        n = n * 58 + ALPHABET.index(c)
    zeros = len(value) - len(value.lstrip(b"1"))
    return zeros + (n.bit_length() + 7) // 8 == 32


def identifiers(body):
    return {hashlib.sha256(m[0]).hexdigest() for m in WORD.finditer(body) if is_key(m[0])}


def git(*args):
    return subprocess.check_output(
        ["git", "--no-replace-objects", *args], cwd=ROOT, stdin=subprocess.DEVNULL
    )


def main():
    known = json.loads((ROOT / "scripts/reviewed-ids.json").read_text(encoding="utf-8"))
    if not known or any(not re.fullmatch("[0-9a-f]{64}", h) for h in known):
        raise ValueError("Invalid identifier list")
    objects = set(git("rev-list", "--objects", "--no-object-names", "--all", "HEAD").splitlines())
    index = git("ls-files", "--stage", "-z")
    for line in index.split(b"\0"):
        if not line:
            continue
        mode, oid, stage = line.split(b"\t", 1)[0].split()
        if mode not in (b"100644", b"100755") or stage != b"0":
            raise ValueError("Review non-file entries or merge conflicts before checking")
        objects.add(oid)
    findings = 0
    seen = set()
    with subprocess.Popen(
        ["git", "--no-replace-objects", "cat-file", "--batch"], cwd=ROOT,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE
    ) as reader:
        for oid in sorted(objects):
            reader.stdin.write(oid + b"\n")
            reader.stdin.flush()
            header = reader.stdout.readline().split()
            if len(header) != 3 or header[0] != oid:
                raise ValueError("Git object unavailable")
            size = int(header[2])
            if size > 16 * 1024 * 1024:
                raise ValueError("Review large files separately before publication")
            body = reader.stdout.read(size)
            if len(body) != size or reader.stdout.read(1) != b"\n":
                raise ValueError("Incomplete Git object")
            current = identifiers(body)
            seen.update(current)
            for fingerprint in sorted(current - known.keys()):
                print(f"Review object {oid.decode()} for identifier {fingerprint[:16]}")
                findings += 1
        reader.stdin.close()
        if reader.wait():
            raise ValueError("Git failed to read all objects")
    for fingerprint in sorted(identifiers(index) - known.keys()):
        print(f"Review staged filenames for identifier {fingerprint[:16]}")
        findings += 1
    print(f"Checked {len(objects)} objects, {len(seen)} distinct identifiers, {findings} findings.")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
