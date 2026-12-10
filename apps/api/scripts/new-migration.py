#!/usr/bin/env python3
"""يولّد migration إضافية للجداول الجديدة بس من فرق schema مقابل قاعدة محلية، من غير ضوضاء إعادة تسمية القيود.
الاستخدام: DATABASE_URL=... python3 scripts/new-migration.py <اسم_الفولدر> <جدول1> <جدول2> ...  (بعدها راجع الملف يدويًا)"""
import os, re, subprocess, sys
name, tables = sys.argv[1], sys.argv[2:]
diff = subprocess.run(["npx", "prisma", "migrate", "diff", "--from-url", os.environ["DATABASE_URL"], "--to-schema-datamodel", "prisma/schema.prisma", "--script"], capture_output=True, text=True, check=True).stdout
blocks = re.split(r"\n(?=-- )", diff)
keep = [b for b in blocks if any(f'"{t}"' in b for t in tables) and "RENAME CONSTRAINT" not in b and "DROP" not in b]
sql = "\n".join(k.strip() + "\n" for k in keep)
sql = sql.replace('CREATE TABLE "', 'CREATE TABLE IF NOT EXISTS "').replace('CREATE INDEX "', 'CREATE INDEX IF NOT EXISTS "').replace('CREATE UNIQUE INDEX "', 'CREATE UNIQUE INDEX IF NOT EXISTS "')
os.makedirs(f"prisma/migrations/{name}", exist_ok=True)
open(f"prisma/migrations/{name}/migration.sql", "w").write("-- جداول جديدة بس (إضافية)\n" + sql)
print(f"{name}: {sql.count('CREATE TABLE')} tables, {sql.count('FOREIGN KEY')} FKs")
