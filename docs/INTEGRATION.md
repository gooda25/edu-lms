# التكامل مع SMS (جهة LMS)

المرجع للعقد: `docs/shared/NAMING.md` الأقسام 4 و5 و7 و7ح. هنا اللي بيخص LMS: إزاي نربط مؤسسة، وإيه اللي بيحصل.

## خطوات ربط مؤسسة (من لوحة المالك، بموافقة المالك)
1. في SMS: المالك يسجّل ربط `lms` للمؤسسة ويدخل رابط الاستقبال عندنا: `https://<عنوان LMS>/api/integration/v1/events`. SMS يعرض **معرّف الربط** و**مفتاح التوقيع مرة واحدة**.
2. في LMS: المالك يسجّل الربط في `POST /api/owner/panel/product-links` بـ: `organizationId` (مؤسستنا)، `product: "sms"`، `externalOrganizationId` (معرّف المؤسسة عند SMS)، `webhookUrl` (عنوان استقبال SMS لأحداثنا)، `externalLinkId` (معرّف الربط من SMS)، `signingKey` (المفتاح، بيتحفظ مشفّر ومبيرجعش في أي رد)، و`mode`.
   - `mode: "live"` لمؤسسة جديدة من غير بيانات: الأحداث بتتطبّق فورًا.
   - `mode: "staging"` لمؤسسة **عندها بيانات محلية**: الأحداث بتتخزّن بس لحد ما مدير المؤسسة يراجع المعالج.
3. في SMS: مدير المؤسسة يضغط «مزامنة كاملة» فتتبعت أحداث كل الموجود.
4. لو الوضع `staging`: مدير المؤسسة في LMS يفتح المعالج: `GET /api/admin/integration/migration/preview` يعرض المطابق (بكود الطالب) وغير المطابق والمحلي بس والأكواد المكررة، ثم `POST .../migration/commit` يربط الطلاب المطابقين بمعرّفات SMS **من غير تغيير المعرّف الداخلي** (فالدرجات والتسليمات تفضل مع أصحابها) ويطبّق الأحداث. `POST .../migration/revert` يرجّع المربوطين لمحلي ويوقف الربط.

## اللي بنستقبله (SMS إلى LMS)
`POST /api/integration/v1/events`. الهيدرز: `x-edu-link`، `x-edu-timestamp` (ثواني، ±5 دقايق)، `x-edu-signature: sha256=<hex>` على `{ts}.POST./api/integration/v1/events.{rawBody}`، و`idempotency-key` (= `id` الحدث). الرد: `201` أو `200 {replay:true}`، و`401` لأي توقيع أو ربط غلط (نفس الرد).

| الحدث | الأثر في LMS |
|---|---|
| `academic_year.created`، `.current_changed` | سنة دراسية (`source=sms`) |
| `term.created` | فصل دراسي |
| `unit.created/updated/deleted` | وحدة (صف، كلية، قسم، برنامج) بـ`gradeLevel` |
| `section.created` | فصل دراسي (4/A) كوحدة من نوع `class` تحت وحدته، معرّفها الخارجي `section:<id>` |
| `student.enrolled/updated/transferred/graduated/promoted/section_changed` | طالب بحساب `source=sms` ومعرّف خارجي = `studentId`، والحالة بتقفل التسجيلات |
| `guardian.created/updated/linked/unlinked` | ولي أمر وربطه بالأبناء |
| `attendance.recorded` | سجل الحضور (للقراءة) |
| أي نوع تاني (مالية...) | بنقبله ومنعملش بيه حاجة |

الأحداث at-least-once ومن غير ضمان ترتيب: كل حدث إنشاء upsert بالمعرّف الخارجي، وأي حدث محتاج حاجة لسه ما وصلتش بيتعلّم `pending` ويتعاد تلقائيًا (لحد 20 مرة) ويظهر لمدير المؤسسة في `GET /api/admin/integration/inbox?status=pending|failed`.

الحسابات اللي بتتنشأ من SMS **مبتدخلش بكلمة سر** (hash غير صالح). الدخول بدعوة أو بالدخول الموحد. بعد التحويل لـSMS: السنوات والفصول والوحدات وحالة الطالب والترقية واستيراد الطلاب **قراءة فقط** (`409 managed_by_sms`). المقررات والشعب والمحتوى والدرجات فضلت في LMS.

## اللي بنبعته (LMS إلى SMS): `grade.posted`
بيتبعت لطلاب SMS بس (اللي ليهم معرّف خارجي). `data = { studentId (معرّف SMS)، courseName، courseCode (حروف كبيرة)، title، kind (assignment|final)، score، maxScore، letter?، externalRef، postedAt }`.
- `assignment`: لما يتسلّم تصحيح التكليف للطالب. `final`: لما تتقفل الدرجات النهائية للشعبة أو تتعدّل بسبب مكتوب.
- SMS بيحسب التقدير والنقاط والمعدل من السلم عنده على النسبة، مش من حرف LMS. كود المقرر لازم يطابق كود المقرر في SMS (وإلا الرد `course: "unmatched"` ومش خطأ).
- الإرسال من طابور (`integration_outbox`) بتوقيع، ولو الرد `408/425/429/5xx` أو انقطاع بيعيد بالجدول `integration.retryMinutes` (افتراضي 1،5،30،120،720،1440 دقيقة، من إعدادات لوحة المالك). أي `4xx` تاني = `dead` يظهر لمدير المؤسسة في `GET /api/admin/integration/outbox?status=dead` وتقدر تعيده بـ`POST .../outbox/:id/retry`.
- أمان العنوان: `http/https` بس، وفي الإنتاج `https` وبدون عناوين داخلية ولا `localhost` (وبنحلّ الاسم قبل الإرسال).

## الدخول الموحد (OIDC): SMS مزوّد الهوية وLMS عميل
- **التسجيل:** من لوحة المالك في SMS يتسجّل العميل ويظهر `client_id` وسر مرة واحدة، وعنوان الرجوع **بالظبط**: `https://<عنوان LMS>/api/auth/sso/callback`. في LMS المالك يضيفهم على الربط: `oidcIssuer` و`oidcClientId` و`oidcClientSecret` (بيتحفظ مشفّر ومبيرجعش في أي رد).
- **الرحلة:** زرار «دخول ولي الأمر عبر SMS» في صفحة الدخول (بعد كتابة كود المؤسسة) ← `GET /api/auth/sso/start` (اكتشاف تلقائي، PKCE S256، state وnonce، وكوكي جلسة قصير httpOnly) ← صفحة SMS ← `GET /api/auth/sso/callback` (بيتحقق من الـstate، وبيبدّل الكود بالـtoken بسر العميل، وبيقرا المطالبات من userinfo) ← تذكرة لمرة واحدة 60 ثانية ← صفحة `/sso-complete` بتبدّلها بجلسة عادية (كوكي الجلسة SameSite=Strict فلازم يتحدد من نفس الموقع).
- **القواعد:** `sms_org` لازم يطابق `externalOrganizationId` للربط، و`sms_kind` لازم `guardian` (باقي الأنواع مش مدعومة لسه). ولي أمر مش موجود بيتنشأ من المطالبات، وأبناؤه (`sms_children`) اللي عندنا بيتربطوا، واللي لسه ما وصلوش بيتربطوا بحدث `guardian.linked`. حساب موقوف مبيدخلش. مفيش refresh ولا logout (زي ما اتفقنا).
- **اللي لسه:** دخول الموظفين (`org_admin`, `school_admin`, `staff`) بالدخول الموحد: محتاج قرار في ربط حساب SMS بحساب LMS موجود من غير خطر استيلاء على الحساب بالبريد.

## اللي لسه
- أحداث `course.completed` و`grade.posted` لنوع `quiz` مش بتتبعت.
- الحضور بيتخزّن بس ومش معروض في واجهة لسه.
- التجربة كلها على SMS مزيّف في الاختبارات. **ماجرّبناش ضد SMS الحقيقي منشور**.
