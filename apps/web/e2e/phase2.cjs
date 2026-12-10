// رحلة المرحلة 2: موافقة ولي الأمر على الرسائل الخارجية، إرسال إعلان، سجل التسليم، الجرس والوارد، واستعادة كلمة المرور.
// الاستخدام: السيرفر بـNOTIFICATIONS_PROVIDER=log، وبعدين: cd apps/api && E2E_OUT=/tmp/shots E2E_API_LOG=/tmp/api.log node ../web/e2e/phase2.cjs
const { chromium } = require("playwright");
const { authenticator } = require("otplib");
const fs = require("fs"), os = require("os"), path = require("path");
const OUT = process.env.E2E_OUT || os.tmpdir();
const base = "http://localhost:3000";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p2-"));
const w = (name, text) => { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true });
  const errors = [];
  const watch = (p, n) => { p.on("console", (m) => { if (m.type() === "error") errors.push(n + " " + m.text()); }); p.on("pageerror", (e) => errors.push(n + " pageerror " + e.message)); };
  const owner = await ctx.newPage(); watch(owner, "owner");
  await owner.goto(base + "/owner");
  await owner.fill("#oe", "owner@demo.test"); await owner.fill("#op", "owner-demo-pass-123"); await owner.click("button.primary");
  await owner.waitForSelector("text=تفعيل التحقق الثنائي");
  const secret = (await owner.textContent(".msg-ok")).trim();
  await owner.fill("#c", authenticator.generate(secret)); await owner.click("button.primary");
  await owner.waitForSelector("#oe");
  await owner.fill("#oe", "owner@demo.test"); await owner.fill("#op", "owner-demo-pass-123"); await owner.fill("#ot", authenticator.generate(secret)); await owner.click("button.primary");
  await owner.waitForSelector("#on");
  await owner.fill("#on", "مدرسة الإشراق"); await owner.fill("#an", "مدير الإشراق"); await owner.fill("#ae", "admin@ishraq.test");
  await owner.click("form.card button.primary"); await owner.waitForSelector(".msg-ok");
  const msg = await owner.textContent(".msg-ok");
  const code = msg.match(/كود المؤسسة: (\S+)\./)[1]; const pw = msg.match(/\(مرة واحدة\): (\S+)/)[1];

  const p = await ctx.newPage(); watch(p, "admin");
  await p.goto(base + "/login");
  await p.fill("#org", code); await p.fill("#em", "admin@ishraq.test"); await p.fill("#pw", pw); await p.click("button.primary");
  await p.waitForSelector("#cpc"); await p.fill("#cpc", pw); await p.fill("#cpn", "Brand-new-pass-1"); await p.click("button.primary");
  await p.waitForSelector("text=مستخدم جديد");
  await p.click("nav >> text=الاستيراد"); await p.waitForSelector("#k"); await p.selectOption("#k", "students");
  const H = "studentNo,name,unit,guardian1Name,guardian1Email\n";
  await p.setInputFiles("#f", w("s.csv", H + "1,منى أحمد,الصف الرابع,أحمد علي,dad@ishraq.test\n2,عمر أحمد,الصف الأول,أحمد علي,dad@ishraq.test\n3,ليلى حسن,الصف الرابع,حسن محمود,hassan@ishraq.test\n"));
  await p.click("text=معاينة"); await p.waitForSelector("text=الملف سليم");
  const [dl] = await Promise.all([p.waitForEvent("download"), (async () => { await p.click("button:has-text('حفظ')"); await p.waitForSelector("text=تنزيل بيانات الدخول"); await p.click("text=تنزيل بيانات الدخول"); })()]);
  const cf = path.join(tmp, "creds.csv"); await dl.saveAs(cf);
  const creds = fs.readFileSync(cf, "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(","));
  const dad = creds.find((c) => c[2] === "dad@ishraq.test"), hassan = creds.find((c) => c[2] === "hassan@ishraq.test");
  console.log("OK setup: school + students + guardians");

  // ولي الأمر الأول بيدخل ويوافق على الرسائل الخارجية (وعلى معالجة البيانات)
  const g = await browser.newContext({ viewport: { width: 390, height: 800 } }); const gp = await g.newPage(); watch(gp, "guardian");
  await gp.goto(base + "/login");
  await gp.fill("#org", code); await gp.fill("#em", dad[2]); await gp.fill("#pw", dad[3]); await gp.click("button.primary");
  await gp.waitForSelector("#cpc"); await gp.fill("#cpc", dad[3]); await gp.fill("#cpn", "Dad-new-pass-123"); await gp.click("button.primary");
  await gp.waitForSelector("text=أبنائي");
  await gp.locator(".card:has-text('منى أحمد') input[type=checkbox]").click(); // بيتحدّث بعد رد السيرفر
  await gp.waitForFunction(() => document.querySelectorAll(".card input[type=checkbox]:checked").length >= 1);
  console.log("OK guardian consented to external messages");

  // الإدارة بترسل إعلان لأولياء الأمور
  await p.click("nav >> text=الإشعارات"); await p.waitForSelector("#ti");
  await p.selectOption("#to", "guardians"); await p.fill("#ti", "رحلة مدرسية"); await p.fill("#bo", "رحلة يوم الخميس القادم، يرجى إحضار الموافقة.");
  await p.click("form.card button.primary");
  await p.waitForSelector("text=تم الإرسال إلى 2 مستلم");
  // العامل بيبعت (مزوّد اللوج): بنستنى النتيجة تظهر
  await p.waitForSelector("button:has-text('أُرسلت (بانتظار التأكيد)')", { timeout: 25000 }).catch(async () => { await p.click("button:has-text('نتيجة التسليم')"); await p.waitForSelector("button:has-text('أُرسلت (بانتظار التأكيد)')", { timeout: 25000 }); });
  const summary = await p.locator(".card:has(button[aria-selected])").first().textContent();
  console.log("delivery summary:", summary.replace(/\s+/g, " ").slice(0, 160));
  if (!/في التطبيق فقط:\s*1/.test(summary)) throw new Error("hassan (no consent) should be in-app only: " + summary);
  if (!/أُرسلت \(بانتظار التأكيد\):\s*1/.test(summary)) throw new Error("dad should be 'sent': " + summary);
  await p.screenshot({ path: OUT + "/admin-delivery-log.png" });
  console.log("OK admin sees honest delivery result (sent vs in-app only)");

  // ولي الأمر: الجرس والوارد
  await gp.reload(); await gp.waitForSelector("text=أبنائي");
  await gp.waitForSelector("header button:has-text('🔔 1')", { timeout: 15000 });
  await gp.click("header button:has-text('🔔')"); await gp.waitForSelector("text=رحلة مدرسية");
  await gp.screenshot({ path: OUT + "/guardian-inbox.png" });
  await gp.click("button:has-text('مقروء')");
  await gp.waitForSelector("header button:has-text('🔔'):not(:has-text('1'))");
  console.log("OK guardian bell/inbox and mark read");
  await p.reload(); await p.waitForSelector("button:has-text('نتيجة التسليم')");
  await p.click("button:has-text('نتيجة التسليم')"); await p.waitForSelector("button:has-text('قرأها')");
  const after = await p.locator("button[aria-selected]").allTextContents();
  console.log("after read:", JSON.stringify(after.map((x) => x.replace(/\s+/g, " "))));
  console.log("OK admin sees 'read' after guardian opened it");

  // استعادة كلمة المرور بالبريد
  const f = await ctx.newPage(); watch(f, "forgot");
  await f.goto(base + "/login"); await f.click("text=نسيت كلمة المرور؟"); await f.waitForSelector("#o");
  await f.fill("#o", code); await f.fill("#e", "admin@ishraq.test"); await f.click("button.primary");
  await f.waitForSelector("text=إن كان الحساب موجودًا");
  await new Promise((r) => setTimeout(r, 12000));
  const log = fs.existsSync(process.env.E2E_API_LOG || "") ? fs.readFileSync(process.env.E2E_API_LOG, "utf8") : "";
  if (log && !/\[notify:email\] -> admin@ishraq\.test \| /.test(log)) throw new Error("reset email was not handed to provider");
  console.log("OK forgot password: email handed to provider");

  const overflow = await gp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  console.log("guardian horizontal overflow at 390px:", overflow);
  console.log("console errors:", JSON.stringify(errors.filter((e) => !/fonts\.(googleapis|gstatic)|ERR_NAME|ERR_CONNECTION|Failed to load resource/.test(e))));
  await browser.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
