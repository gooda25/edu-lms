// رحلة المرحلة 1 في متصفح حقيقي: استيراد بخطأ ثم تصحيحه، هيكل أكاديمي، دخول ولي أمر وموافقة.
// الاستخدام: cd apps/api && E2E_OUT=/tmp/shots node ../web/e2e/phase1.cjs  (محتاج next start + api + owner@demo.test)
const { chromium } = require("playwright");
const { authenticator } = require("otplib");
const fs = require("fs"), os = require("os"), path = require("path");
const OUT = process.env.E2E_OUT || os.tmpdir();
const base = "http://localhost:3000";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p1-"));
const w = (name, text) => { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true });
  const errors = [];
  const watch = (p, n) => { p.on("console", (m) => { if (m.type() === "error") errors.push(n + " " + m.text()); }); p.on("pageerror", (e) => errors.push(n + " pageerror " + e.message)); };
  const owner = await ctx.newPage(); watch(owner, "owner");

  // مالك: دخول (2FA) وإنشاء مؤسسة
  await owner.goto(base + "/owner");
  await owner.fill("#oe", "owner@demo.test"); await owner.fill("#op", "owner-demo-pass-123"); await owner.click("button.primary");
  await owner.waitForSelector("text=تفعيل التحقق الثنائي");
  const secret = (await owner.textContent(".msg-ok")).trim();
  await owner.fill("#c", authenticator.generate(secret)); await owner.click("button.primary");
  await owner.waitForSelector("#oe");
  await owner.fill("#oe", "owner@demo.test"); await owner.fill("#op", "owner-demo-pass-123"); await owner.fill("#ot", authenticator.generate(secret)); await owner.click("button.primary");
  await owner.waitForSelector("#on");
  await owner.fill("#on", "مدرسة الأمل"); await owner.fill("#an", "مدير الأمل"); await owner.fill("#ae", "admin@amal.test");
  await owner.click("form.card button.primary"); await owner.waitForSelector(".msg-ok");
  const msg = await owner.textContent(".msg-ok");
  const code = msg.match(/كود المؤسسة: (\S+)\./)[1]; const pw = msg.match(/\(مرة واحدة\): (\S+)/)[1];
  console.log("OK org", code);

  const p = await ctx.newPage(); watch(p, "admin");
  await p.goto(base + "/login");
  await p.fill("#org", code); await p.fill("#em", "admin@amal.test"); await p.fill("#pw", pw); await p.click("button.primary");
  await p.waitForSelector("#cpc"); await p.fill("#cpc", pw); await p.fill("#cpn", "Brand-new-pass-1"); await p.click("button.primary");
  await p.waitForSelector("text=مستخدم جديد");

  // السنة والترم من الواجهة
  await p.click("nav >> text=الهيكل الأكاديمي"); await p.waitForSelector("[role=tab]");
  await p.click("[role=tab] >> text=السنوات والفصول");
  await p.fill("#yn", "2026/2027"); await p.fill("#ys", "2026-09-01"); await p.fill("#ye", "2027-06-30"); await p.click("form.card >> nth=0 >> button.primary");
  await p.waitForSelector("td:has-text('2026/2027')");
  await p.selectOption("#ty", { label: "2026/2027" }); await p.fill("#tn", "الترم الأول"); await p.fill("#ts", "2026-09-15"); await p.fill("#te", "2027-01-20");
  await p.click("form.card >> nth=1 >> button.primary"); await p.waitForSelector("td:has-text('الترم الأول')");
  console.log("OK year/term from UI");

  // إعدادات المؤسسة
  await p.click("nav >> text=إعدادات المؤسسة"); await p.waitForSelector("#cu");
  await p.selectOption("#cu", "egyptian_national"); await p.fill("#dn", "مسؤول البيانات"); await p.fill("#de", "dpo@amal.test");
  await p.click("form.card button.primary"); await p.waitForSelector("text=تم الحفظ");
  console.log("OK settings saved");

  // استيراد: معلمين
  await p.click("nav >> text=الاستيراد"); await p.waitForSelector("#k");
  await p.setInputFiles("#f", w("teachers.csv", "name,email\nسلمى حسن,salma@amal.test\nكريم عادل,karim@amal.test\n"));
  await p.click("text=معاينة"); await p.waitForSelector("text=الملف سليم"); await p.click("button:has-text('حفظ')");
  await p.waitForSelector("text=تم الحفظ"); console.log("OK teachers imported");

  // استيراد: طلاب بخطأ متعمّد (صف 4 بريد ولي أمر غلط)
  await p.selectOption("#k", "students");
  const H = "studentNo,name,unit,guardian1Name,guardian1Email\n";
  await p.setInputFiles("#f", w("students.csv", H + "1,منى أحمد,الصف الرابع,أحمد علي,dad@amal.test\n2,عمر أحمد,الصف الأول,أحمد علي,dad@amal.test\n3,ليلى حسن,الصف الرابع,حسن محمود,not-an-email\n"));
  await p.click("text=معاينة"); await p.waitForSelector("text=يوجد 1 خطأ");
  const errRow = await p.textContent("table tbody tr");
  if (!/^4/.test(errRow) || !/g1Email/.test(errRow)) throw new Error("error row not shown: " + errRow);
  if (!(await p.isDisabled("button:has-text('حفظ')"))) throw new Error("save should be disabled with errors");
  await p.screenshot({ path: OUT + "/import-errors.png" });
  console.log("OK preview shows row 4 error and save is disabled");
  // تصحيح الملف
  await p.setInputFiles("#f", w("students2.csv", H + "1,منى أحمد,الصف الرابع,أحمد علي,dad@amal.test\n2,عمر أحمد,الصف الأول,أحمد علي,dad@amal.test\n3,ليلى حسن,الصف الرابع,حسن محمود,hassan@amal.test\n"));
  await p.click("text=معاينة"); await p.waitForSelector("text=الملف سليم");
  const [dl] = await Promise.all([p.waitForEvent("download"), (async () => { await p.click("button:has-text('حفظ')"); await p.waitForSelector("text=تنزيل بيانات الدخول"); await p.click("text=تنزيل بيانات الدخول"); })()]);
  const credsFile = path.join(tmp, "creds.csv"); await dl.saveAs(credsFile);
  const creds = fs.readFileSync(credsFile, "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(","));
  const dad = creds.find((c) => c[2] === "dad@amal.test");
  console.log("OK students imported, credentials file rows:", creds.length, "(2 guardians dad+hassan, 3 students = 5)");
  if (creds.length !== 5) throw new Error("expected 5 credentials");
  await p.screenshot({ path: OUT + "/import-done.png" });

  // شعب وتسجيل
  await p.selectOption("#k", "sections");
  await p.setInputFiles("#f", w("sections.csv", "courseCode,courseName,term,sectionName,staff\nM4,الرياضيات,الترم الأول,4/A,salma@amal.test\n"));
  await p.click("text=معاينة"); await p.waitForSelector("text=الملف سليم"); await p.click("button:has-text('حفظ')"); await p.waitForSelector("text=تم الحفظ");
  await p.selectOption("#k", "enrollments");
  await p.setInputFiles("#f", w("enroll.csv", "studentNo,courseCode,term,sectionName\n1,M4,الترم الأول,4/A\n3,M4,الترم الأول,4/A\n"));
  await p.click("text=معاينة"); await p.waitForSelector("text=الملف سليم"); await p.click("button:has-text('حفظ')"); await p.waitForSelector("text=تم الحفظ");
  console.log("OK sections and enrollments imported");

  // الطلاب: قائمة وتفاصيل
  await p.click("nav >> text=الطلاب"); await p.waitForSelector("td:has-text('منى أحمد')");
  await p.click("tr:has-text('منى أحمد') button"); await p.waitForSelector("text=أولياء الأمور");
  await p.screenshot({ path: OUT + "/students.png" });
  await p.click("nav >> text=الهيكل الأكاديمي"); await p.waitForSelector("td:has-text('4/A')");
  await p.screenshot({ path: OUT + "/academic.png" });
  console.log("OK students list/detail and sections view");

  // ولي الأمر: دخول، تغيير كلمة المرور، موافقة، تفاصيل
  const g = await browser.newContext({ viewport: { width: 390, height: 800 } }); const gp = await g.newPage(); watch(gp, "guardian");
  await gp.goto(base + "/login");
  await gp.fill("#org", code); await gp.fill("#em", dad[2]); await gp.fill("#pw", dad[3]); await gp.click("button.primary");
  await gp.waitForSelector("#cpc"); await gp.fill("#cpc", dad[3]); await gp.fill("#cpn", "Dad-new-pass-123"); await gp.click("button.primary");
  await gp.waitForSelector("text=أبنائي");
  const names = await gp.locator(".card h3").allTextContents();
  console.log("guardian sees children:", JSON.stringify(names));
  if (names.length !== 2) throw new Error("dad should see 2 children");
  if (await gp.locator("text=الرياضيات").count()) throw new Error("data visible before consent");
  await gp.screenshot({ path: OUT + "/guardian-before.png" });
  await gp.locator(".card:has-text('منى أحمد') button.primary").click();
  await gp.waitForSelector(".card:has-text('منى أحمد') button:has-text('عرض التفاصيل')");
  await gp.click(".card:has-text('منى أحمد') button:has-text('عرض التفاصيل')");
  await gp.waitForSelector("text=الرياضيات");
  if (!(await gp.locator("text=سلمى حسن").count())) throw new Error("teacher name missing");
  // ابن تاني لسه من غير موافقة
  if (await gp.locator(".card:has-text('عمر أحمد') >> text=الرياضيات").count()) throw new Error("second child visible without consent");
  const overflow = await gp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  console.log("OK guardian consent flow; horizontal overflow at 390px:", overflow);
  await gp.screenshot({ path: OUT + "/guardian-after.png" });
  // إعادة تحميل: الجلسة ترجع
  await gp.reload(); await gp.waitForSelector("text=أبنائي");
  console.log("OK guardian session restored");

  console.log("console errors:", JSON.stringify(errors.filter((e) => !/fonts\.(googleapis|gstatic)|ERR_NAME|ERR_CONNECTION|Failed to load resource/.test(e))));
  await browser.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
