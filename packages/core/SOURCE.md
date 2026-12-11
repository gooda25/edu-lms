# النواة المشتركة (نسخة من SMS)

الأصل في مستودع `gooda25/edu-sms`، فرع `claude/sms-roadmap`، commit `2f9cc7a` (الملف `packages/core/src/notifications.ts` والاختبار `packages/core/test/notifications.test.ts`). **أي تعديل على المنطق يتعمل في الأصل ويتنسخ هنا، مش هنا.**

## فرق وحيد عن الأصل
- سطر الاستيراد: `@edu-sms/shared` بقى `@lms/shared` (اسم الحزمة عندنا). والاختبار بيستورد من `../src/index` بدل `../src/index.js`.

## ليه مش `scripts/sync-core.sh` الكامل؟
السكريبت بيمسح وينسخ `packages/shared` كمان، وعندهم `shared` هو عقد التكامل (أحداث ومنتجات). عندي `shared` فيه صلاحيات LMS ودالة `t` بسلوك مختلف، فالنسخ الكامل كان هيمسحهم ويكسر الكود. فبننسخ ملف الإشعارات بس. فحص `CORE_HASH` مش متفعّل هنا لنفس السبب، وبنتأكد من التطابق بمقارنة بصمة الملف الواحد.

## بصمة الملفات المنسوخة (sha256)
- notifications.ts (الأصل): `3e5ec2c9315c09ea361e15a27f88c9d083352be3e34d30fabe3e18d14b35d2db`
- notifications.test.ts (الأصل): `3102f6e43ddb3f0ed9a2e8718892b8fc3b1b3dec64f192ed48c54745b79ce3ae`
