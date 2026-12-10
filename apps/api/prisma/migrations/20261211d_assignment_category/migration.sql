-- فئة دفتر الدرجات على التكليف
ALTER TABLE "assignments" ADD COLUMN IF NOT EXISTS "categoryId" TEXT;
