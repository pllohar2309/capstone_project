"""Regenerates db/prisma/migrations/0001_init/migration.sql from schema.prisma (stdout only, UTF-8 no BOM, LF)."""
import os, subprocess, pathlib, sys

root = pathlib.Path(__file__).resolve().parents[1]
node = "node"
cmd = [node, f"--env-file={root.parent / '.env'}", str(root.parent / "node_modules/prisma/build/index.js"),
       "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"]
r = subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8")
if r.returncode != 0:
    sys.stderr.write(r.stderr); sys.exit(r.returncode)
out = root / "prisma/migrations/0001_init/migration.sql"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_bytes(r.stdout.replace("\r\n", "\n").encode("utf-8"))
print("wrote", out, len(r.stdout.splitlines()), "lines")
