// رحلة المرحلة 0 في متصفح حقيقي. تتشغّل على next start + الـAPI + حساب مالك (owner@demo.test). مش جزء من npm test.
// الاستخدام: cd apps/api && node ../web/e2e/phase0.cjs  (محتاج playwright و otplib)
const { chromium } = require("playwright");
const { authenticator } = require("otplib");
const OUT = process.env.E2E_OUT || require("os").tmpdir();
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror " + e.message));
  const base = "http://localhost:3000";

  // المالك: دخول أول مرة يطلب إعداد 2FA
  await page.goto(base + "/owner");
  await page.fill("#oe", "owner@demo.test"); await page.fill("#op", "owner-demo-pass-123");
  await page.click("button.primary");
  await page.waitForSelector("text=تفعيل التحقق الثنائي");
  const secret = (await page.textContent(".msg-ok")).trim();
  await page.fill("#c", authenticator.generate(secret)); await page.click("button.primary");
  await page.waitForSelector("#oe");
  await page.fill("#oe", "owner@demo.test"); await page.fill("#op", "owner-demo-pass-123"); await page.fill("#ot", authenticator.generate(secret));
  await page.click("button.primary");
  await page.waitForSelector("text=مؤسسة جديدة");
  console.log("OK owner login with mandatory 2FA");

  // إنشاء مؤسسة
  await page.fill("#on", "مدرسة النور"); await page.fill("#an", "مدير النور"); await page.fill("#ae", "admin@nour.test");
  await page.click("form.card button.primary");
  await page.waitForSelector(".msg-ok");
  const msg = await page.textContent(".msg-ok");
  const orgId = msg.match(/كود المؤسسة: (\S+)\./)[1];
  if (!/^[A-Z2-9]{8}$/.test(orgId)) throw new Error("org code not short: " + orgId);
  const pw = msg.match(/\(مرة واحدة\): (\S+)/)[1];
  console.log("OK org created", orgId);
  await page.screenshot({ path: OUT + "/owner-light-ar.png" });

  // ترخيص: نضيف ميزة
  await page.click("text=الترخيص >> nth=0");
  await page.fill("#lf", "lms.core"); await page.fill("#ls", "50");
  await page.click("text=حفظ"); await page.waitForSelector("text=تم حفظ الترخيص");
  console.log("OK license saved");

  // توكن خدمة
  await page.click("[role=tab] >> text=توكنات الخدمة");
  await page.fill("#tn", "console"); await page.click("form.card button.primary");
  await page.waitForSelector("text=احفظ القيم الآن");
  console.log("OK service token created");

  // دخول الأدمن
  const p2 = await ctx.newPage();
  p2.on("console", (m) => { if (m.type() === "error") errors.push("p2 " + m.text()); });
  await p2.goto(base + "/login");
  await p2.fill("#org", orgId); await p2.fill("#em", "admin@nour.test"); await p2.fill("#pw", pw);
  await p2.click("button.primary");
  // كلمة المرور المؤقتة: لازم تتغيّر أولًا
  await p2.waitForSelector("text=تغيير كلمة المرور");
  await p2.fill("#cpc", pw); await p2.fill("#cpn", "Brand-new-pass-1"); await p2.click("button.primary");
  await p2.waitForSelector("text=مستخدم جديد");
  console.log("OK forced password change");
  // إعادة تحميل الصفحة: الجلسة ترجع من الكوكي من غير دخول جديد
  await p2.reload(); await p2.waitForSelector("text=مستخدم جديد");
  console.log("OK admin session restored after reload");
  await p2.fill("#n", "معلم أول"); await p2.fill("#e", "teacher@nour.test");
  await p2.click("form.card button.primary");
  await p2.waitForSelector(".msg-ok");
  console.log("OK user created:", (await p2.textContent(".msg-ok")).slice(0, 40));
  await p2.waitForSelector("text=teacher@nour.test");
  p2.once("dialog", (d) => d.accept());
  await p2.click("tr:has-text('teacher@nour.test') button.danger");
  await p2.waitForSelector("tr:has-text('teacher@nour.test') >> text=موقوف");
  console.log("OK user suspended");
  await p2.screenshot({ path: OUT + "/admin-light-ar.png" });

  await p2.click("[role=tab] >> text=سجل التدقيق"); await p2.waitForSelector("text=auth.password_changed");
  console.log("OK audit tab");
  await p2.click("[role=tab] >> text=المستخدمون");
  // ليلي + إنجليزي + موبايل
  await p2.click("text=ليلي"); await p2.click("text=EN");
  await p2.waitForSelector("text=New user");
  const dir = await p2.evaluate(() => [document.documentElement.dir, document.documentElement.dataset.theme]);
  console.log("dir/theme:", dir.join(","));
  await p2.screenshot({ path: OUT + "/admin-dark-en.png" });
  await p2.setViewportSize({ width: 390, height: 800 });
  const overflow = await p2.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  console.log("horizontal overflow at 390px:", overflow);
  await p2.screenshot({ path: OUT + "/admin-mobile.png", fullPage: true });

  // المالك: إعادة تحميل = الجلسة ترجع من الكوكي
  await page.reload(); await page.waitForSelector("#on");
  console.log("OK owner session restored after reload");
  const jsCookies = await page.evaluate(() => document.cookie);
  console.log("cookies visible to JS:", JSON.stringify(jsCookies));
  // خروج المالك بيمسح الجلسة
  await page.click("header >> button >> nth=-1"); await page.waitForSelector("#oe"); await page.reload(); await page.waitForSelector("#oe");
  console.log("OK owner sign out persists");

  // الأدمن غير مسجّل يتحوّل للدخول
  const p3 = await ctx.newPage(); await p3.goto(base + "/admin"); await p3.waitForURL("**/login");
  console.log("OK unauthenticated /admin redirects to /login");

  console.log("console errors:", JSON.stringify(errors.filter((e) => !/fonts\.(googleapis|gstatic)|ERR_NAME|ERR_CONNECTION|Failed to load resource/.test(e))));
  await browser.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
