-- اسم الملف الأصلي والغرض (لدرس أو تسليم) على الملفات
ALTER TABLE "file_objects" ADD COLUMN IF NOT EXISTS "filename" TEXT;
ALTER TABLE "file_objects" ADD COLUMN IF NOT EXISTS "purpose" TEXT;
