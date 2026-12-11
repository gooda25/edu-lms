# التسمية والاتفاقات الموحدة بين المنتجات التلاتة (قرار أحمد 10/12/2026)

> **نسخة متطابقة في المستودعات التلاتة** (`docs/shared/NAMING.md`). أي تعديل عليها يتسجل في سجل التأثيرات ويتنسخ للتلاتة في نفس اليوم.
> الهدف: مفيش حاجة تتسمّى مرتين بشكلين. لو لقيت حاجة مش متغطية هنا، **قرّرها وضيفها هنا فورًا** بدل ما تسميها على ذوقك.

## 1. المعرّفات
| الشيء | الصيغة | مثال |
|---|---|---|
| معرّف المنتج | حروف صغيرة | `lms` و`sms` و`maktbaty` |
| مفتاح الميزة/الوحدة في الترخيص | `<المنتج>.<الميزة>` snake_case | `sms.students`، `lms.core`، `maktbaty.library` |
| مفتاح التكامل في الترخيص | `integration.<المنتج المربوط>` | `integration.lms` |
| الصلاحية | `<المورد>.<الإجراء>` | `student.view`، `student.manage`، `student.import` |
| إجراءات الصلاحيات المعيارية | `view` `manage` `import` `export` + فعل محدد | `student.promote` |
| الحدث (وسجل التدقيق) | `<الكيان>.<الفعل بصيغة الماضي>` snake_case | `student.enrolled`، `academic_year.created` |
| مفتاح الإعداد | `<المجال>.<الاسم camelCase>` | `auth.maxFailedLogins`، `import.maxRows` |
| كود الخطأ | snake_case | `section_full`، `idempotency_conflict` |
| متغيرات البيئة | UPPER_SNAKE | `DATABASE_URL`، `SIGNING_SECRET` |
| بادئة توكن الخدمة | `svc_` (اللوحة الأم)، `int_` (التكامل بين المنتجات) | `svc_...` |
| مفتاح PK | UUID v4 نص | |

## 2. البيانات
- **التواريخ والأوقات:** ISO 8601 UTC بـ`Z` (`2026-12-10T09:00:00.000Z`)، والتاريخ بدون وقت `YYYY-MM-DD` (تاريخ الميلاد، بداية السنة).
- **الفلوس:** نص عشري (`"1250.50"`) ومعاه `currency` بكود ISO 4217 (`EGP` `SAR` `AED`). ممنوع float.
- **الدولة:** ISO 3166-1 alpha-2 (`EG` `SA` `AE`). **اللغة:** `ar` أو `en` فقط. **المنطقة الزمنية:** IANA (`Africa/Cairo`).
- **حقول JSON:** camelCase. **جداول القاعدة:** snake_case جمع. **أعمدة القاعدة:** camelCase (زي Prisma الافتراضي).
- **الأسماء:** `fullName` (عربي) و`fullNameEn` (اختياري). **الجنس:** `male`/`female`. **النوع الشخصي:** `student`/`guardian`.
- **السنة الدراسية والترم والوحدة والشعبة:** `academicYear` و`term` و`unit` و`section` (الوحدة = مرحلة أو صف أو كلية أو قسم أو برنامج).

## 3. الـAPI
- مسارات kebab-case بالجمع. التقسيم: `/api/owner/v1/...` للوحة الأم، `/api/integration/v1/...` للتكامل بين المنتجات.
- **ترقيم الصفحات:** `take` و`skip`، والرد `{ total, items }`.
- **الخطأ:** `{ "error": { "code", "ar", "en" } }` وكود HTTP الصح (400 تحقق، 401 هوية، 402 ترخيص، 403 صلاحية، 404 غير موجود، 409 تعارض، 429 سقف، 500 عام).
- **الترويسات:** `x-edu-timestamp` و`x-edu-signature: sha256=<hex>` و`idempotency-key` (8 إلى 100 حرف). **`x-edu-timestamp` = Unix ثواني (رقم صحيح) فقط.** المنتج المستقبِل ممكن يتسامح مع ISO، لكن المُرسِل يبعت ثواني دايمًا.
- **شكل الرد الناجح:** كائن من غير غلاف. القوائم `{ total, items }`. الأوامر بترجّع **`{ "ok": true }` على الأقل**، ولو الأمر idempotent وكان تكرار بيزيد `"replay": true|false` وحالة بعد التنفيذ في `"result"`.
- **Owner API v1** (نفس المسارات في المنتجات التلاتة، بتوكن خدمة): `GET /health`، `GET /tenants` (مرقّم)، `GET /tenants/:id`، `GET /tenants/:id/usage` (أرقام مجمّعة بدون بيانات أشخاص)، `POST /tenants/:id/license`، `POST /tenants/:id/suspend`، `POST /tenants/:id/resume`. الأوامر: توقيع + `idempotency-key` + `reason` (5 حروف على الأقل) وتتسجل في التدقيق.
- **التوقيع:** `HMAC-SHA256(key, "{timestamp}.{METHOD}.{path}.{rawBody}")` والمسار من غير query، سماح ±5 دقايق.
- **مفاتيح التوقيع:** `HMAC(SIGNING_SECRET, "<label>:" + id)` بالـlabels: `owner-cmd` (أوامر المالك، id = معرّف التوكن)، `integration-webhook` (Webhook بين المنتجات، id = معرّف الربط).
- **Webhooks بين المنتجات:** POST لعنوان الربط، الجسم هو الغلاف، نفس الترويسات والتوقيع، والمستقبِل يرد 2xx. إعادة المحاولة بتأخير متصاعد، وتكرار نفس `id` الحدث لازم يتعامل معاه كأنه مرة واحدة (idempotent).

## 4. غلاف الحدث (نسخة 1)
```json
{ "id": "uuid", "type": "student.enrolled", "version": 1, "occurredAt": "…Z",
  "source": "sms", "organizationId": "uuid", "schoolId": "uuid|null", "data": { … } }
```
`organizationId` و`schoolId` معرّفات **المنتج المُرسِل**، والمستقبِل يترجمها من `product_links`. إضافة حقل في `data` لا تغيّر النسخة. حذف أو تغيير معنى حقل = `version: 2`.

## 5. جدول الربط بين المنتجات `product_links` (نفس الأعمدة في كل منتج)
`id`, `organizationId` (عندنا)، `schoolId` (اختياري)، `product` (`lms`|`sms`|`maktbaty`)، `externalOrganizationId`، `externalSchoolId` (اختياري)، `status` (`active`|`paused`)، `webhookUrl` (http/https بس)، `createdAt`. الربط بيتسجل من لوحة المالك بموافقته، ومش من العميل.

## 6. النصوص والواجهة
`t(ar, en)` عربي أولًا. الواجهة بالفصحى البسيطة، من غير الشرطة الطويلة «—»، والشرح بزرار «❓ مساعدة». الألوان من `design-tokens.json`.

## 7. حمولات أحداث الطالب والهيكل من SMS (`data`، نسخة 1، الإضافة بس بدون كسر)
- **الطالب** (`student.enrolled`، `student.updated`، `student.transferred`، `student.graduated`): `studentId` (المعرّف الثابت، مايتغيرش مع النقل أو الترقية، والمستقبِل يحتفظ بيه كـexternal id)، `code`، `fullName`، `fullNameEn`، `email` (لو فيه)، `gender`، `birthDate` (YYYY-MM-DD)، `status` (`active|graduated|transferred|withdrawn`)، `unitId`، `sectionId`، `academicYearId`، و`unit` = `{ unitId, name, nameEn, code, gradeLevel }` (الصف الحالي، أو null). `student.graduated` فيه كمان `graduatedAt` (YYYY-MM-DD).
- **الترقية والتخرج** (`student.promoted`، `student.graduated` من الترقية الجماعية): `studentId`، `fromUnitId`، `toUnitId`، `fromYearId`، `toYearId`، `outcome` (`promoted|repeated|graduated`)، `fromUnit` و`toUnit` (نفس شكل `unit`، و`toUnit` = null عند التخرج)، و`graduatedAt` عند التخرج.
- **`gradeLevel`**: رقم الصف على سلم موحد، **المدرسة 1 إلى 12 (و13 للبريطاني)**: الأول الابتدائي = 1، الأول الإعدادي أو المتوسط = 7، الثالث الثانوي = 12. الجامعة: رقم الفرقة (الأولى = 1 ... الرابعة = 4) على الوحدة (برنامج). القيمة 1 إلى 20 أو null لو الوحدة مش صف (مرحلة، كلية).
- **ولي الأمر** (`guardian.created|updated`): `guardianId`, `fullName`, `phone`, `email`. (`guardian.linked|unlinked`): `guardianId`, `studentId`, `relation` (`father|mother|other`), `isPrimary`.
- **الهيكل**: `unit.*`: `unitId, parentId, kind, name, nameEn, code, sortOrder, gradeLevel`؛ `section.created`: `sectionId, unitId, academicYearId, name, capacity`؛ `academic_year.created`: `academicYearId, name, startDate, endDate, isCurrent`؛ `academic_year.current_changed`: `academicYearId`؛ `term.created`: `termId, academicYearId, name, startDate, endDate, isCurrent`؛ `student.section_changed`: `studentId, enrollmentId, unitId, sectionId, academicYearId`.

## 7ب. هوية الشخص عبر المنتجات (قرار)
- **`externalId` للطالب = `studentId` (UUID داخلي ثابت من SMS)**، مش رقم الطالب. رقم الطالب (`code`) نص بشري بيظهر للناس وممكن يتكرر شكله بين مؤسسات، فبيتعامل معاه كحقل عرض: LMS تحفظه كـ`studentNo` وتطابق بيه بس عند الاستيراد المبدئي (قبل أول حدث)، وبعدها المطابقة بـ`externalId`.
- **أنواع الوحدات:** SMS بيستخدم `stage|grade|faculty|department|program`. لو LMS عندها نوع `level` محلي، يفضل محلي (مش بيتبعت من SMS). المطابقة بين المنتجين على `kind` + `gradeLevel` (رقم 1 إلى 20) + `code`، مش على الاسم.
- **الرقم القومي:** مش في أي حدث. SMS مبيخزّنوش دلوقتي. لو اتخزن (مرحلة 3، بتشفير AES-256-GCM وموافقة قانونية) الحدث ما يحملش الرقم أبدًا، لكن بصمة HMAC `nationalIdFingerprint` للمطابقة بس.

## 7ن. ملف المؤسسة الموحد، سوق متعدد الدول (من LMS، 11/12/2026، مقترح لتأكيد SMS ومكتباتي)
- **الحقول (نفس الاسم والنوع في كل منتج):** `name`، `nameEn` (اختياري)، `country` (ISO 3166 alpha-2 كبير: `EG` `SA` `AE` `QA` `KW` `OM` `BH` وبلاد أوروبا)، `currency` (ISO 4217 كبير، والافتراضي من البلد)، `locale` (`ar|en`)، `timezone`، `calendar` (`gregorian|hijri`)، `weekendDays`، **`dataRegion`** (مكان استضافة البيانات: `eg|sa|ae|qa|kw|om|bh|eu`، الافتراضي من البلد).
- **`privacyRegime` بيتحسب ومبيتخزّنش:** `EG` ← `eg_law151`، دول الخليج الست ← `gulf_pdpl`، بلاد الاتحاد الأوروبي ← `gdpr`، غير كده `other`. بيحدد حقوق الحذف والتصدير ومدة الاحتفاظ.
- **مين بيغيّر إيه:** `country` و`currency` و`dataRegion` قرار تعاقدي بيعدّيه المالك بسبب مكتوب (بيتسجّل في التدقيق). مدير المؤسسة بيغيّر `locale` و`nameEn` و`timezone` و`calendar` بس.
- **Owner API v1:** `GET /tenants` و`/tenants/:id` بيرجّعوا الحقول دي كلها (إضافة بدون كسر).
- **اللغات:** الواجهة عربي وإنجليزي بس حاليًا (`locale`). إضافة لغة (فرنسي، ألماني) بتكون بتوسيع القيم المسموحة هنا بدون تغيير الأعمدة.

## 8. استثناءات المنتجات القائمة (تتسجل هنا بدل ما تفضل مفتوحة)
- **مكتباتي:** مفاتيح الميزات الحالية (`aiAssistant`, `magazine`, `studentPhotos`...) مخزّنة في ترخيص المدارس الشغالة وبتتستخدم في كود كتير، فمش بتتغير في القاعدة. **التحويل على حدود الـAPI بس** (Owner API وتكامل): الاسم الخارجي `maktbaty.<snake_case>` والداخلي camelCase (`aiAssistant` ↔ `maktbaty.ai_assistant`)، بتحويل آلي في الاتجاهين.
- **مكتباتي (استثناءات أخرى، داخلية بس وغير ظاهرة على حدود التكامل):** (1) جداول وأعمدة قاعدته snake_case عبر `@map` بدل camelCase. (2) مكتباتي بأدوار مش صلاحيات `<المورد>.<الإجراء>` (مش على حدود التكامل). (3) سجل التدقيق الداخلي بأسماء UPPER_CASE. (4) الموقع والتطبيق عنده 4 لغات، لكن التكامل `ar`/`en` فقط. (5) حقل `name` عنده بيتحوّل `fullName` عند التكامل.
