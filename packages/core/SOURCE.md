# النواة المشتركة (نسخة من SMS)

الأصل في مستودع `gooda25/edu-sms`، فرع `claude/sms-roadmap`، commit `e308edd` (الملف `packages/core/src/notifications.ts` والاختبار `packages/core/test/notifications.test.ts`). **أي تعديل على المنطق يتعمل في الأصل ويتنسخ هنا، مش هنا.**

## فرق وحيد عن الأصل
- سطر الاستيراد: `@edu-sms/shared` بقى `@lms/shared` (اسم الحزمة عندنا). والاختبار بيستورد من `../src/index` بدل `../src/index.js`.

## التزامن
الأصل بقى فيه `scripts/sync-core.sh <مستودع> core` بياخد قايمة مجلدات ومابيلمسش `shared`. لكن النسخ الكامل لـ`packages/core` بيجيب وحدات تانية (تشفير، صلاحيات...) مش محتاجينها، فبننسخ ملف الإشعارات واختباره يدويًا ونقارن البصمة. عندي `shared` فيه صلاحيات LMS ودالة `t` بسلوك مختلف عن عقد SMS. فحص `CORE_HASH` مش متفعّل هنا لنفس السبب، وبنتأكد من التطابق بمقارنة بصمة الملف الواحد.

## بصمة الملفات المنسوخة (sha256)
- notifications.ts (الأصل): `4187330f81a3b5e16fa926e65b3685feceb2aca058d55ba4a813963416e9e8ec`
- notifications.test.ts (الأصل): `6566143b2392fd7e0817349d443a90d3611581b283b986d188af858bfa5ac4c6`
