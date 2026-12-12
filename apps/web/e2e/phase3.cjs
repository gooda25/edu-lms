// رحلة المرحلة 3: معلم ينشئ وحدة ودرس وتكليف واختبار وإعلان، وطالب يسلّم ويحل الاختبار، ثم الدرجات وولي الأمر.
// الاستخدام: السيرفرات شغالة (NOTIFICATIONS_PROVIDER=log) ثم: cd apps/api && E2E_OUT=/tmp/shots node ../web/e2e/phase3.cjs
const { chromium } = require("playwright");
const { authenticator } = require("otplib");
const fs = require("fs"), os = require("os"), path = require("path");
const OUT = process.env.E2E_OUT || os.tmpdir();
const base = "http://localhost:3000";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p2-"));
const w = (name, text) => { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; };


// فحص إمكانية الوصول (WCAG 2.1 A وAA) بـaxe على كل صفحة بنزورها. أي مخالفة جسيمة أو حرجة بتفشّل الرحلة.
const a11y = [];
const axeCheck = async (page, name) => {
  // Next بيحط عنوان الصفحة بعد أول رسم أحيانًا، فنستنى لحد ما يتحدد قبل الفحص (غير كده بيطلع document-title كذبًا)
  await page.waitForFunction(() => document.title.length > 0, null, { timeout: 5000 }).catch(() => undefined);
  await page.addScriptTag({ path: require.resolve("axe-core") });
  const r = await page.evaluate(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }));
  for (const v of r.violations) if (["serious", "critical"].includes(v.impact)) a11y.push(`${name}: [${v.impact}] ${v.id} (${v.nodes.length}) ${v.nodes[0].target.join(" ")}`);
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true });
  const errors = [];
  const watch = (p, n) => { p.on("response", (r) => { if (r.status() === 403) errors.push(n + " 403 " + r.request().method() + " " + r.url().replace(base, "")); }); p.on("console", (m) => { if (m.type() === "error") errors.push(n + " " + m.text()); }); p.on("pageerror", (e) => errors.push(n + " pageerror " + e.message)); };
  const owner = await ctx.newPage(); watch(owner, "owner");
  await owner.goto(base + "/owner");
  await owner.fill("#oe", "owner@demo.test"); await owner.fill("#op", "owner-demo-pass-123"); await owner.click("button.primary");
  await owner.waitForSelector("text=تفعيل التحقق الثنائي");
  const secret = (await owner.textContent(".msg-ok")).trim();
  await owner.fill("#c", authenticator.generate(secret)); await owner.click("button.primary");
  await owner.waitForSelector("#oe");
  await owner.fill("#oe", "owner@demo.test"); await owner.fill("#op", "owner-demo-pass-123"); await owner.fill("#ot", authenticator.generate(secret)); await owner.click("button.primary");
  await owner.waitForSelector("text=أرقام عامة"); await axeCheck(owner, "owner-overview");
  await owner.locator("nav button:has-text('المؤسسات')").click(); await owner.waitForSelector("#on");
  await owner.fill("#on", "مدرسة الإشراق"); await owner.fill("#an", "مدير الإشراق"); await owner.fill("#ae", "admin@ishraq.test");
  await owner.click("form.card button.primary"); await owner.waitForSelector(".msg-ok");
  const msg = await owner.textContent(".msg-ok");
  const code = msg.match(/كود المؤسسة: (\S+)\./)[1]; const pw = msg.match(/\(مرة واحدة\): (\S+)/)[1];


  const p = await ctx.newPage(); watch(p, "admin");
  await p.goto(base + "/login");
  await p.fill("#org", code); await p.fill("#em", "admin@ishraq.test"); await p.fill("#pw", pw); await p.click("button.primary");
  await p.waitForSelector("#cpc"); await p.fill("#cpc", pw); await p.fill("#cpn", "Brand-new-pass-1"); await p.click("button.primary");
  await p.waitForSelector("nav[aria-label]"); await axeCheck(p, "admin-home");

  // استيراد: معلمين وطلاب وشعب وتسجيل
  const imp = async (kind, name, text) => {
    await p.click("nav >> text=الاستيراد"); await p.waitForSelector("#k"); await p.selectOption("#k", kind);
    await p.setInputFiles("#f", w(name, text)); await p.click("text=معاينة"); await p.waitForSelector("text=الملف سليم", { timeout: 10000 }).catch(async (e) => { console.log("PREVIEW", kind, (await p.locator("main").innerText()).slice(0, 500)); throw e; });
    const dlp = p.waitForEvent("download", { timeout: 8000 }).catch(() => null);
    await p.click("button:has-text('حفظ')"); await p.waitForSelector("text=تم الحفظ");
    const d = await dlp; if (!d) { const l = p.locator("text=تنزيل بيانات الدخول"); if (!(await l.count())) return []; await Promise.all([p.waitForEvent("download").then((x) => (dl2 = x)), l.click()]); return rows(dl2); }
    return rows(d);
  };
  let dl2; const rows = async (d) => { const f = path.join(tmp, "c" + Math.random() + ".csv"); await d.saveAs(f); return fs.readFileSync(f, "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(",")); };
  await p.click("nav >> text=الهيكل الأكاديمي"); await p.waitForSelector("[role=tab]");
  await p.click("[role=tab] >> text=السنوات والفصول");
  await p.fill("#yn", "2026/2027"); await p.fill("#ys", "2026-09-01"); await p.fill("#ye", "2027-06-30"); await p.click("form.card >> nth=0 >> button.primary");
  await p.waitForSelector("td:has-text('2026/2027')");
  await p.selectOption("#ty", { label: "2026/2027" }); await p.fill("#tn", "الترم الأول"); await p.fill("#ts", "2026-09-15"); await p.fill("#te", "2027-01-20");
  await p.click("form.card >> nth=1 >> button.primary"); await p.waitForSelector("td:has-text('الترم الأول')");
  const tc = await imp("teachers", "t.csv", "name,email\nسلمى حسن,salma@ishraq.test\n");
  const sc = await imp("students", "s.csv", "studentNo,name,unit,guardian1Name,guardian1Email\n1,منى أحمد,الصف الرابع,أحمد علي,dad@ishraq.test\n");
  await imp("sections", "sec.csv", "courseCode,courseName,term,sectionName,staff\nM4,الرياضيات,الترم الأول,4/A,salma@ishraq.test\n");
  await imp("enrollments", "en.csv", "studentNo,courseCode,term,sectionName\n1,M4,الترم الأول,4/A\n");
  const all = [...tc, ...sc];
  const teacher = all.find((c) => c.includes("salma@ishraq.test")), dad = all.find((c) => c.includes("dad@ishraq.test"));
  const stu = all.find((c) => c.join(",").includes("منى أحمد") && !c.includes("dad@ishraq.test"));
  const em = (r) => r.find((x) => x.includes("@")), pwOf = (r) => r[r.indexOf(em(r)) + 1];
  console.log("OK setup: school, teacher, student, guardian, section, enrollment");

  const login = async (browserCtx, row, newPw, name) => {
    const pg = await browserCtx.newPage(); watch(pg, name);
    await pg.goto(base + "/login"); await axeCheck(pg, name + "-login"); await pg.fill("#org", code); await pg.fill("#em", em(row)); await pg.fill("#pw", pwOf(row)); await pg.click("button.primary");
    await pg.waitForSelector("#cpc"); await pg.fill("#cpc", pwOf(row)); await pg.fill("#cpn", newPw); await pg.click("button.primary");
    await pg.waitForURL((u) => !u.pathname.includes("change-password"), { timeout: 15000 });
    return pg;
  };

  // المعلمة: وحدة ودرس وتكليف واختبار وإعلان
  const tctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const tp = await login(tctx, teacher, "Teach-new-pass-1", "teacher");
  await tp.goto(base + "/courses"); await tp.click("text=الرياضيات"); await tp.waitForSelector("text=إضافة وحدة"); await axeCheck(tp, "course-content");
  await tp.fill("[aria-label='عنوان الوحدة']", "الوحدة الأولى: الكسور"); await tp.click("button:has-text('إضافة وحدة')");
  await tp.waitForSelector("#lm option:nth-child(2)", { state: "attached" });
  await tp.selectOption("#lm", { index: 1 }); await tp.fill("#lt", "مقدمة الكسور"); await tp.fill("#lb", "الكسر جزء من كل."); await tp.click("form:has(#lt) button.primary");
  await tp.waitForSelector("text=مقدمة الكسور");
  await tp.locator("button:has-text('نشر')").first().click().catch(() => {});
  await tp.screenshot({ path: OUT + "/p3-teacher-content.png" });
  console.log("OK teacher created module and lesson");

  await tp.click("button:has-text('التكليفات')");
  await tp.fill("#at", "واجب الكسور"); await tp.fill("#am", "10");
  const due = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 16); await tp.fill("#ad", due);
  await tp.selectOption("#as", "text"); await tp.fill("#ai", "حل تمرين 1");
  await tp.click("button:has-text('نشر التكليف')"); await tp.waitForSelector("h3:has-text('واجب الكسور')"); await axeCheck(tp, "course-assignments");
  console.log("OK teacher published assignment");

  await tp.click("button:has-text('الاختبارات')");
  await tp.fill("#qt", "اختبار قصير"); await tp.fill("#ql", "10"); await tp.fill("#qa", "1"); await tp.click("form.card button:has-text('إنشاء')");
  await tp.waitForSelector("h3:has-text('اختبار قصير')");
  await tp.selectOption("#qq", { index: 1 }); await tp.fill("#qx", "كم يساوي 1/2 + 1/2؟");
  await tp.fill("[aria-label='الخيار 1']", "1"); await tp.fill("[aria-label='الخيار 2']", "2"); await tp.fill("[aria-label='الخيار 3']", "3");
  await tp.click("form.card button:has-text('إضافة السؤال')"); await tp.waitForSelector("text=أُضيف السؤال");
  await tp.click("button:has-text('نشر')"); await tp.waitForSelector("button:has-text('النتائج')"); await axeCheck(tp, "course-quizzes");
  console.log("OK teacher created and published quiz");

  await tp.click("button:has-text('الإعلانات')");
  await tp.fill("#at", "تنبيه"); await tp.fill("#ab", "الاختبار القصير مفتوح الآن."); await tp.click("form.card button.primary");
  await tp.waitForSelector("text=تم نشر الإعلان"); await axeCheck(tp, "course-announcements");
  console.log("OK teacher posted announcement");

  // الطالبة: تقرأ الدرس وتسلّم الواجب وتحل الاختبار
  const sctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const sp = await login(sctx, stu, "Stud-new-pass-1", "student");
  await sp.goto(base + "/courses"); await sp.click("text=الرياضيات"); await sp.waitForSelector("text=مقدمة الكسور");
  await sp.click("text=مقدمة الكسور").catch(() => {});
  await sp.screenshot({ path: OUT + "/p3-student-content-mobile.png" });
  await sp.click("button:has-text('التكليفات')"); await sp.click("button:has-text('فتح')");
  await sp.fill("#st", "الجواب: 3/4"); await sp.click("button.primary:has-text('تسليم')"); await sp.waitForSelector("text=تم التسليم");
  console.log("OK student submitted assignment");
  await sp.click("button:has-text('الاختبارات')"); await sp.click("button:has-text('ابدأ')"); await sp.waitForSelector("text=الوقت المتبقي"); await axeCheck(sp, "student-quiz");
  await sp.locator("fieldset label").nth(0).click(); await sp.waitForTimeout(500);
  await sp.screenshot({ path: OUT + "/p3-student-quiz-mobile.png" });
  sp.once("dialog", (d) => d.accept()); await sp.click("button:has-text('تسليم الاختبار')");
  await sp.waitForSelector("text=تم التسليم. درجتك");
  console.log("OK student took quiz:", (await sp.textContent("[role=status]")).trim());

  // المعلمة بتصحح وترجّع الدرجة
  await tp.click("button:has-text('التكليفات')"); await tp.click("button:has-text('فتح')");
  await tp.fill("[aria-label='الدرجة']", "9"); await tp.click("button:has-text('تصحيح وتسليم')"); await tp.waitForSelector("text=تم التصحيح");
  await tp.click("button:has-text('الدرجات')"); await tp.waitForSelector("table"); await axeCheck(tp, "course-grades");
  await tp.screenshot({ path: OUT + "/p3-teacher-gradebook.png" });
  console.log("OK teacher graded and gradebook shows");

  // الطالبة: ترى درجتها
  await sp.click("button:has-text('الدرجات')"); await sp.waitForSelector("text=واجب الكسور");
  const mine = await sp.locator(".card:has-text('واجب الكسور')").first().textContent();
  if (!/9/.test(mine)) throw new Error("student does not see grade: " + mine);
  console.log("OK student sees released grade");

  // ولي الأمر: موافقة ثم الدرجات
  const gctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const gp = await login(gctx, dad, "Dad-new-pass-123", "guardian");
  await gp.waitForSelector("text=أبنائي");
  await gp.click("button:has-text('أوافق')"); await gp.waitForSelector("button:has-text('سحب الموافقة')");
  await gp.goto(base + "/courses"); await gp.click("text=الرياضيات"); await gp.click("button:has-text('الدرجات')");
  await gp.waitForSelector("text=واجب الكسور");
  console.log("OK guardian sees child's grades after consent");
  // الملخص اليومي في صفحة ولي الأمر والطالب
  await gp.goto(base + "/home"); await gp.waitForSelector("h3:has-text('آخر الدرجات')"); await axeCheck(gp, "guardian-home");
  const gsum = await gp.locator("main").innerText();
  if (!/واجب الكسور/.test(gsum) || !/منى أحمد/.test(gsum)) throw new Error("guardian summary missing: " + gsum.slice(0, 300));
  await gp.screenshot({ path: OUT + "/p4-guardian-home-mobile.png" });
  await sp.goto(base + "/home"); await sp.waitForSelector("h3:has-text('آخر الدرجات')");
  console.log("OK guardian and student daily summary on /home");
  await gp.screenshot({ path: OUT + "/p3-guardian-grades-mobile.png" });

  // الرُبريك (L7): معلمة تبني الرُبريك، الطالبة تسلّم، تصحيح بالمستويات مع تعليق صوتي، والطالبة تشوف التفصيل والصوت.
  // الدرجة 10 من 11 عشان إجمالي الطالبة يفضل 90.91% (نفس أرقام الإقفال بعده).
  await tp.click("button:has-text('التكليفات')");
  await tp.fill("#at", "عرض تقديمي"); await tp.fill("#am", "11"); await tp.selectOption("#as", "text");
  await tp.click("button:has-text('نشر التكليف')"); await tp.waitForSelector("h3:has-text('عرض تقديمي')");
  const rcard = tp.locator(".card:has(h3:has-text('عرض تقديمي'))");
  await rcard.locator("button:has-text('فتح')").click();
  await rcard.locator("button:has-text('إنشاء رُبريك')").click();
  await rcard.locator("button:has-text('إضافة معيار')").click();
  await rcard.locator("#rt0").fill("المحتوى"); await rcard.locator("#rl0").fill("ممتاز: 6\nجيد: 4\nضعيف: 2");
  await rcard.locator("button:has-text('إضافة معيار')").click();
  await rcard.locator("#rt1").fill("العرض"); await rcard.locator("#rl1").fill("ممتاز: 5\nجيد: 4\nضعيف: 1");
  await rcard.locator("button:has-text('حفظ الرُبريك')").click(); await tp.waitForSelector("text=تم حفظ الرُبريك");
  await axeCheck(tp, "course-rubric-editor");
  await sp.goto(base + "/courses"); await sp.click("text=الرياضيات"); await sp.click("button:has-text('التكليفات')");
  const scard = sp.locator(".card:has(h3:has-text('عرض تقديمي'))");
  await scard.locator("button:has-text('فتح')").click(); await scard.locator("#st").fill("عرضي"); await scard.locator("button.primary:has-text('تسليم')").click();
  await sp.waitForSelector(".card:has(h3:has-text('عرض تقديمي')) >> text=تم التسليم");
  // التصحيح: المحتوى ممتاز (6) + العرض جيد (4) = 10 من 11
  await tp.click("button:has-text('التكليفات')");
  const rc2 = tp.locator(".card:has(h3:has-text('عرض تقديمي'))");
  // الكارت كان مفتوح قبل التسليم (قايمة قديمة)، فنقفله ونفتحه عشان التسليمات تتحمّل من جديد.
  if (await rc2.locator("button:has-text('إغلاق')").count()) await rc2.locator("button:has-text('إغلاق')").click();
  await rc2.locator("button:has-text('فتح')").click();
  await rc2.locator("summary").first().waitFor();
  await rc2.locator("summary").click();
  const fs2 = rc2.locator("fieldset");
  await fs2.nth(0).locator("label:has-text('ممتاز') input").check(); await fs2.nth(1).locator("label:has-text('جيد') input").check();
  await rc2.locator("input[type=file][accept='audio/*']").setInputFiles({ name: "feedback.mp3", mimeType: "audio/mpeg", buffer: Buffer.concat([Buffer.from("ID3"), Buffer.alloc(400, 1)]) });
  await tp.waitForSelector("text=تم إرفاق التعليق الصوتي");
  await axeCheck(tp, "course-rubric-grader");
  await rc2.locator("button:has-text('تصحيح وتسليم بالرُبريك')").click(); await tp.waitForSelector("text=تم التصحيح بالرُبريك");
  await sp.goto(base + "/courses"); await sp.click("text=الرياضيات"); await sp.click("button:has-text('التكليفات')");
  const scard2 = sp.locator(".card:has(h3:has-text('عرض تقديمي'))");
  await scard2.locator("button:has-text('فتح')").click();
  await scard2.locator("td:has-text('المحتوى')").waitFor();
  const rtxt = await scard2.textContent();
  if (!/ممتاز/.test(rtxt) || !/جيد/.test(rtxt) || !/10\.00/.test(rtxt)) throw new Error("rubric result not shown: " + rtxt.slice(0, 300));
  await scard2.locator("button:has-text('تشغيل التعليق الصوتي')").click(); await scard2.locator("audio").waitFor({ state: "attached" });
  await axeCheck(sp, "student-rubric-result");
  await sp.screenshot({ path: OUT + "/p7-student-rubric-mobile.png" });
  console.log("OK rubric: teacher built it, graded by levels with voice feedback, student sees the breakdown and the audio");

  // المرحلة 5: إقفال الدرجات النهائية بحروف، والطالبة تشوف نتيجتها، والساعات المكتبية
  await tp.click("button:has-text('الدرجات')"); await tp.waitForSelector("button:has-text('إقفال الدرجات النهائية')");
  tp.once("dialog", (d) => d.accept()); await tp.click("button:has-text('إقفال الدرجات النهائية')");
  await tp.waitForSelector("text=تم إقفال الدرجات النهائية"); await tp.waitForSelector("td:has-text('90.91%')");
  const finalRow = await tp.locator("tr:has-text('منى أحمد')").last().textContent();
  if (!/A/.test(finalRow)) throw new Error("expected letter A: " + finalRow);
  await tp.screenshot({ path: OUT + "/p5-teacher-final-grades.png" });
  await sp.goto(base + "/courses"); await sp.click("text=الرياضيات"); await sp.click("button:has-text('الدرجات')");
  await sp.waitForSelector("h3:has-text('الدرجات النهائية')"); await sp.waitForSelector("td:has-text('90.91%')");
  await sp.screenshot({ path: OUT + "/p5-student-final-grade-mobile.png" });
  console.log("OK final grades locked with letter A, visible to the student");
  await tp.click("button:has-text('الإعلانات')"); await tp.waitForSelector("h3:has-text('الساعات المكتبية')");
  await tp.fill("[aria-label='المكان']", "مكتب 12"); await tp.click("form:has([aria-label='المكان']) button.primary");
  await tp.waitForSelector("li:has-text('مكتب 12')");
  console.log("OK office hours added");

  // الترقية السنوية: المعاينة بنتيجة الطالبة بعد إقفال الدرجات (الصف التالي مش معرّف فبتظهر «لا يوجد صف تالي»)
  await p.goto(base + "/admin/promotion"); await p.waitForSelector("text=نسبة النجاح 50%");
  await p.waitForSelector("td:has-text('منى أحمد')"); await axeCheck(p, "admin-promotion");
  const row = await p.locator("tr:has-text('منى أحمد')").textContent();
  if (!/لا يوجد صف تالي/.test(row)) throw new Error("unexpected promotion preview row: " + row);
  await p.screenshot({ path: OUT + "/p5-promotion-preview.png" });
  console.log("OK promotion preview shows the student with grades locked");

  // رابط الدعوة: الأدمن يولّده، وولي الأمر يختار كلمة سره من غير كلمة مؤقتة
  await p.goto(base + "/admin"); await p.waitForSelector("td:has-text('dad@ishraq.test')");
  await p.locator("tr:has-text('dad@ishraq.test') button:has-text('رابط دعوة')").click();
  await p.waitForSelector(".msg-ok");
  let linkTxt = (await p.locator(".msg-ok").textContent()) || "";
  let invite = (linkTxt.match(/https?:\/\/\S+/) || [])[0];
  if (!invite) { invite = await p.evaluate(() => navigator.clipboard.readText()).catch(() => null); }
  if (!invite) throw new Error("no invite link: " + linkTxt);
  const ictx = await browser.newContext({ viewport: { width: 390, height: 800 } }); const ip = await ictx.newPage(); watch(ip, "invited");
  await ip.goto(invite); await ip.waitForSelector("#p"); await ip.fill("#p", "Dad-invited-pass-1"); await ip.click("button.primary"); await ip.waitForSelector(".msg-ok");
  await ip.goto(base + "/login"); await ip.fill("#org", code); await ip.fill("#em", "dad@ishraq.test"); await ip.fill("#pw", "Dad-invited-pass-1"); await ip.click("button.primary");
  await ip.waitForSelector("text=أبنائي");
  console.log("OK invite link: guardian chose own password and logged in without temp password");

  // الدخول الموحد: مزوّد هوية مزيّف (بيطبّق PKCE وسر العميل) وولي أمر من SMS مش موجود عندنا
  const http = require("http"), crypto = require("crypto");
  const codes = new Map(); let idpBase = "";
  const idp = http.createServer((rq, rs) => {
    const u = new URL(rq.url, idpBase), json = (o, st = 200) => { rs.statusCode = st; rs.setHeader("content-type", "application/json"); rs.end(JSON.stringify(o)); };
    if (u.pathname === "/.well-known/openid-configuration") return json({ issuer: idpBase, authorization_endpoint: idpBase + "/authorize", token_endpoint: idpBase + "/oidc/token", userinfo_endpoint: idpBase + "/oidc/userinfo" });
    if (u.pathname === "/authorize") { const code = "c" + crypto.randomUUID(); codes.set(code, { ch: u.searchParams.get("code_challenge"), ru: u.searchParams.get("redirect_uri") }); rs.statusCode = 302; rs.setHeader("location", `${u.searchParams.get("redirect_uri")}?code=${code}&state=${u.searchParams.get("state")}`); return rs.end(); }
    if (u.pathname === "/oidc/token") { let raw = ""; rq.on("data", (c) => (raw += c)); rq.on("end", () => { const q = new URLSearchParams(raw), c = codes.get(q.get("code")); const basic = Buffer.from((rq.headers.authorization || "").replace("Basic ", ""), "base64").toString();
      if (basic !== "lms-client:idp-secret-1" || !c || codes.delete(q.get("code")) === false || crypto.createHash("sha256").update(q.get("code_verifier") || "").digest("base64url") !== c.ch) return json({ error: "invalid_grant" }, 400); json({ access_token: "at-1", token_type: "Bearer" }); }); return; }
    if (u.pathname === "/oidc/userinfo") return json({ sub: "sms-guardian-77", name: "ولي أمر من SMS", email: "smsdad@ishraq.test", sms_org: "sms-org-1", sms_kind: "guardian", sms_children: [] });
    json({}, 404);
  });
  await new Promise((r) => idp.listen(0, "127.0.0.1", r)); idpBase = "http://127.0.0.1:" + idp.address().port;
  const orgs = await (await owner.request.get(base + "/api/owner/panel/orgs", { headers: { "x-requested-with": "lms" } })).json();
  const orgRow = orgs.items.find((o) => o.code === code);
  const mk = await owner.request.post(base + "/api/owner/panel/product-links", { headers: { "x-requested-with": "lms" }, data: { organizationId: orgRow.id, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: idpBase + "/events", oidcIssuer: idpBase, oidcClientId: "lms-client", oidcClientSecret: "idp-secret-1" } });
  if (mk.status() !== 201) throw new Error("link not created: " + mk.status() + " " + (await mk.text()));
  const sctx2 = await browser.newContext({ viewport: { width: 390, height: 800 } }); const sso = await sctx2.newPage(); watch(sso, "sso");
  await sso.goto(base + "/login"); await sso.fill("#org", code);
  await sso.click("text=دخول ولي الأمر عبر SMS"); await sso.waitForURL((u) => u.pathname === "/home", { timeout: 20000 }); await sso.waitForSelector("text=أبنائي");
  await sso.screenshot({ path: OUT + "/p6-sso-home-mobile.png" });
  console.log("OK single sign-on: guardian from SMS signed in through the identity provider (PKCE) and landed on /home");

  // الإتقان (L1) والاختبار الآمن (L6): هدف تعلّم، سؤال مربوط، اختبار آمن بتسليم تلقائي بعد مخالفتين
  await tp.click("button:has-text('الإتقان')");
  await tp.fill("#oc", "M.1"); await tp.fill("#ot", "الكسور"); await tp.click("form.card button:has-text('إضافة هدف')");
  await tp.waitForSelector("text=أُضيف الهدف"); await tp.waitForSelector("th:has-text('M.1')"); await axeCheck(tp, "course-mastery");
  await tp.click("button:has-text('الاختبارات')");
  await tp.fill("#qt", "اختبار آمن"); await tp.fill("#ql", "10"); await tp.fill("#qa", "1");
  await tp.locator("label:has-text('وضع الاختبار الآمن') input").check(); await tp.fill("#qau", "2");
  await tp.click("form.card button:has-text('إنشاء')"); await tp.waitForSelector("h3:has-text('اختبار آمن')");
  await tp.selectOption("#qq", { label: "اختبار آمن (0 سؤال)" }).catch(async () => { await tp.selectOption("#qq", { index: 1 }); });
  await tp.selectOption("#qo", { index: 1 });
  await tp.fill("#qx", "ما ناتج 3 × 3؟"); await tp.fill("[aria-label='الخيار 1']", "9"); await tp.fill("[aria-label='الخيار 2']", "6"); await tp.fill("[aria-label='الخيار 3']", "3");
  await tp.click("form.card button:has-text('إضافة السؤال')"); await tp.waitForSelector("text=أُضيف السؤال");
  await tp.locator(".card:has(h3:has-text('اختبار آمن')) button:has-text('نشر')").click(); await tp.waitForSelector(".card:has(h3:has-text('اختبار آمن')) button:has-text('النتائج')");
  await sp.goto(base + "/courses"); await sp.click("text=الرياضيات"); await sp.click("button:has-text('الاختبارات')");
  await sp.locator(".card:has(h3:has-text('اختبار آمن')) button:has-text('ابدأ')").click();
  await sp.waitForSelector("text=اختبار آمن: ابقَ في ملء الشاشة"); await axeCheck(sp, "student-secure-quiz");
  await sp.screenshot({ path: OUT + "/p7-secure-quiz-mobile.png" });
  await sp.evaluate(() => document.dispatchEvent(new Event("paste", { cancelable: true })));
  await sp.waitForSelector("text=المخالفات المسجلة: 1");
  await sp.evaluate(() => document.dispatchEvent(new Event("copy", { cancelable: true })));
  await sp.waitForSelector("text=تم التسليم", { timeout: 15000 });
  await tp.locator(".card:has(h3:has-text('اختبار آمن')) button:has-text('النتائج')").click();
  await tp.waitForSelector("li:has-text('مخالفات: 2')");
  console.log("OK mastery tab + secure quiz: violations logged, auto submitted after 2, teacher sees the count");
  await sp.click("button:has-text('الإتقان')");
  await sp.waitForSelector("th:has-text('M.1')"); await sp.waitForSelector("td:has-text('لا بيانات'), td:has-text('بداية'), td:has-text('متقن'), td:has-text('في تقدّم')");
  await axeCheck(sp, "student-mastery");
  console.log("OK student sees own mastery report");

  // مجموعات وحصص مباشرة (L11 وL8): المعلم يكوّن مجموعة ويجدول حصة، والطالب يدخل منها
  await tp.click("button:has-text('التكليفات')");
  await tp.fill("#gn", "الفريق الأول"); await tp.locator("fieldset:has(legend:has-text('الأعضاء')) label").first().locator("input").check();
  await tp.click("button:has-text('إنشاء مجموعة')"); await tp.waitForSelector("text=أُنشئت المجموعة"); await axeCheck(tp, "course-groups");
  await tp.click("button:has-text('الحصص المباشرة')");
  const pad = (n) => String(n).padStart(2, "0"), dt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now0 = new Date(Date.now() - 5 * 60000), end0 = new Date(Date.now() + 50 * 60000);
  await tp.fill("#lt", "حصة المراجعة"); await tp.fill("#lu", "https://meet.example.com/review"); await tp.fill("#ls", dt(now0)); await tp.fill("#le", dt(end0));
  await tp.click("form.card button:has-text('جدولة')"); await tp.waitForSelector("text=جُدولت الحصة"); await axeCheck(tp, "course-live");
  await sp.goto(base + "/courses"); await sp.click("text=الرياضيات"); await sp.click("button:has-text('الحصص المباشرة')");
  await sp.waitForSelector(".card:has(h3:has-text('حصة المراجعة')) button:has-text('دخول الحصة')");
  await axeCheck(sp, "student-live");
  tp.once("dialog", (d) => d.accept());
  await tp.locator(".card:has(h3:has-text('حصة المراجعة')) button:has-text('إنهاء وتثبيت الحضور')").click(); await tp.waitForSelector("text=تم تثبيت الحضور");
  console.log("OK groups panel and live session: scheduled, student sees join, attendance locked");

  // المفقودات والمجلة والمساعد (بنسق مكتباتي): الأدمن يضيف، الطالب يطلب ويقرأ، والصفحات العامة من غير دخول
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, 9)]);
  await p.goto(base + "/lost-found"); await p.waitForSelector("#lft");
  await p.fill("#lft", "حقيبة زرقاء"); await p.fill("#lfp", "الملعب"); await p.setInputFiles("#lfi", { name: "bag.png", mimeType: "image/png", buffer: PNG });
  await p.click("form.card button.primary"); await p.waitForSelector("text=أُضيف الغرض"); await p.waitForSelector("article[aria-label='حقيبة زرقاء'] img");
  await axeCheck(p, "lost-found-admin");
  await sp.goto(base + "/lost-found"); await sp.waitForSelector("article[aria-label='حقيبة زرقاء'] img");
  await sp.click("button:has-text('هذا غرضي')");
  await sp.fill("#cn", "منى أحمد محمد علي"); await sp.fill("#cs", "المدرسة"); await sp.fill("#cg", "G4"); await sp.fill("#cc", "4"); await sp.fill("#cl", "أمس");
  await axeCheck(sp, "lost-found-claim-form");
  await sp.click("form button.primary:has-text('إرسال الطلب')"); await sp.waitForSelector("text=تم إرسال طلبك إلى مسؤول المفقودات");
  await p.click("button:has-text('الإعدادات')");
  await p.locator("label:has-text('تفعيل الرابط العام') input").click();
  await p.waitForFunction(() => document.body.innerText.includes("/lost-found/"));
  const lfUrl = (await p.locator("section[aria-labelledby=lf-pub] bdi").textContent()).trim();
  const pubPage = await ctx.newPage(); watch(pubPage, "public");
  await pubPage.goto(lfUrl); await pubPage.waitForSelector("article[aria-label='حقيبة زرقاء'] img"); await axeCheck(pubPage, "lost-found-public");
  if (/منى|الملعب\s*\|/.test((await pubPage.locator("main").innerText()).replace("الملعب", ""))) throw new Error("public lost-found leaked a name");
  await p.click("button:has-text('طلبات الاستلام')"); await p.waitForSelector("article:has-text('منى أحمد محمد علي')");
  p.once("dialog", (d) => d.accept()); await p.click("button:has-text('تسليم')"); await p.waitForSelector("text=تم التسليم");
  console.log("OK lost and found: item with photo, student claim, public link without names, hand over");

  await p.goto(base + "/magazine"); await p.waitForSelector("#mt");
  await p.fill("#mt", "فوز فريق المدرسة"); await p.fill("#mbd", "حصل فريقنا على المركز الأول."); await p.selectOption("#mk", "competition"); await p.fill("#mtg", "مسابقة");
  await p.setInputFiles("#mfi", { name: "win.png", mimeType: "image/png", buffer: PNG });
  await p.click("form.card button.primary:has-text('نشر')"); await p.waitForSelector("text=تم النشر"); await axeCheck(p, "magazine-admin");
  await sp.goto(base + "/magazine"); await sp.waitForSelector("article[aria-label='فوز فريق المدرسة'] img"); await axeCheck(sp, "magazine-student");
  await p.click("button:has-text('إعدادات المجلة')"); await p.locator("label:has-text('تفعيل الصفحة العامة') input").click();
  await p.waitForFunction(() => document.body.innerText.includes("/magazine/"));
  const mgUrl = (await p.locator("section[aria-labelledby=mg-pub] bdi").textContent()).trim();
  await pubPage.goto(mgUrl); await pubPage.waitForSelector("article[aria-label='فوز فريق المدرسة'] img"); await axeCheck(pubPage, "magazine-public");
  console.log("OK magazine: post with photo, student reads, public page");

  await p.goto(base + "/admin/assistant"); await p.waitForSelector("text=غير مفعّل"); await axeCheck(p, "admin-assistant");
  console.log("OK admin assistant page shows it is off by default");

  // الجامعة (مقاييس الحروف والانتظار) ولوحة المالك (ملف المؤسسة وإعدادات المنصة بالأنواع)
  await p.goto(base + "/admin/university"); await p.waitForSelector("#sn");
  await p.fill("#sn", "مقياس الاختبار"); await p.click("form button.primary:has-text('حفظ المقياس')"); await p.waitForSelector("text=أُضيف المقياس");
  await p.waitForSelector("caption:has-text('مقياس الاختبار')");
  const secOpts = await p.locator("#us option").count(); if (secOpts < 2) throw new Error("university: no sections listed");
  await p.selectOption("#us", { index: 1 }); await p.waitForSelector("text=قايمة الانتظار"); await axeCheck(p, "admin-university");
  await owner.locator("nav button:has-text('إعدادات المنصة')").first().click(); await owner.waitForSelector("#st-defs");
  await owner.fill("[id='d-ai.dailySchool']", "123"); await owner.locator("tr:has(#d-ai\\.dailySchool) button:has-text('حفظ')").click(); await owner.waitForSelector("text=تم الحفظ");
  await owner.waitForSelector("tr:has-text('ai.dailySchool') td:has-text('123')"); await axeCheck(owner, "owner-settings");
  await owner.locator("nav button:has-text('المؤسسات')").click(); await owner.locator("button:has-text('الملف')").first().click();
  await owner.fill("#pcu", "SAR"); await owner.selectOption("#pr", "sa"); await owner.fill("#pw", "اختبار ملف المؤسسة");
  await owner.click("form.card:has(#pr) button.primary"); await owner.waitForSelector("text=تم حفظ الملف"); await axeCheck(owner, "owner-profile");
  console.log("OK university tools and owner panel: scale added, typed setting saved, org profile changed");
  // تبويبات لوحة المالك الجديدة: كل واحد يفتح وفيه محتواه ومن غير مخالفات وصول
  const tabCheck = async (name, wait) => { await owner.locator(`nav button:has-text('${name}')`).first().click(); await owner.waitForSelector(wait); await axeCheck(owner, "owner-" + name); };
  await tabCheck("التراخيص", "tr:has-text('مدرسة الإشراق')");
  await owner.locator("tr:has-text('مدرسة الإشراق') button:has-text('تعديل')").click(); await owner.fill("#lm", "500"); await owner.click("form.card button.primary:has-text('حفظ')"); await owner.waitForSelector("text=تم حفظ الترخيص");
  await tabCheck("الباقات", "td:has-text('لا توجد باقات بعد')");
  await tabCheck("المسؤولون", "td:has-text('admin@ishraq.test')");
  await tabCheck("الأمان والتكامل", "text=روابط التكامل مع المنتجات");
  await tabCheck("مفاتيح المزوّدين", "text=الذكاء الاصطناعي");
  await tabCheck("رسائل للمسؤولين", "text=رسالة لمسؤولي المؤسسات");
  await tabCheck("البيزنس", "text=الدخل");
  await tabCheck("السجلات", "td:has-text('owner.login')");
  await owner.fill("#tab-search", "بيزنس"); if ((await owner.locator("nav button").count()) !== 1) throw new Error("tab search did not filter"); await owner.fill("#tab-search", "");
  console.log("OK owner panel: overview, licenses, plans, admins, security, keys, messages, business, logs and tab search");
  idp.close();

  // نتيجة فحص إمكانية الوصول
  if (a11y.length) { console.log("A11Y VIOLATIONS (" + a11y.length + "):\n" + [...new Set(a11y)].join("\n")); process.exitCode = 1; } else console.log("OK accessibility: no serious or critical WCAG 2.1 AA violations on the pages visited");

  // ملاحظات الكونسول
  if (errors.length) { console.log("CONSOLE ERRORS:\n" + errors.join("\n")); process.exitCode = 1; } else console.log("OK no console errors");
  await browser.close();
})().catch((e) => { console.error("FAILED", e.message); process.exit(1); });
