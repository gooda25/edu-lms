import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { errorHandler, localeMw } from "./core/middleware";
import { academicRouter } from "./routes/academic";
import { adminRouter } from "./routes/admin";
import { invitesRouter } from "./routes/invites";
import { callbacksRouter } from "./routes/notificationCallbacks";
import { coursesRouter } from "./routes/courses";
import { filesRouter, uploadsRouter } from "./routes/files";
import { announcementsRouter, calendarRouter, inboxRouter, officeHoursRouter, threadsRouter } from "./routes/communication";
import { finalGradesRouter } from "./routes/finalGrades";
import { gradebookRouter } from "./routes/gradebook";
import { quizzesRouter } from "./routes/quizzes";
import { integrationAdminRouter, integrationRouter } from "./routes/integration";
import { promotionRouter } from "./routes/promotion";
import { ssoRouter } from "./routes/sso";
import { privacyAdminRouter, privacyMeRouter } from "./routes/privacy";
import { rubricsRouter } from "./routes/rubrics";
import { objectivesRouter } from "./routes/objectives";
import { rewardsRouter } from "./routes/rewards";
import { groupsRouter } from "./routes/groups";
import { liveRouter } from "./routes/live";
import { aiRouter } from "./routes/ai";
import { assistantRouter } from "./routes/assistant";
import { lostFoundRouter } from "./routes/lostFound";
import { magazineRouter } from "./routes/magazine";
import { feedbackRouter } from "./routes/feedback";
import { importRouter } from "./routes/imports";
import { meRouter } from "./routes/me";
import { adminNotificationsRouter, myNotificationsRouter } from "./routes/notifications";
import { peopleRouter } from "./routes/people";
import { authRouter } from "./routes/auth";
import { ownerRouter } from "./routes/owner";
import { ownerV1Router } from "./routes/ownerV1";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(localeMw);
  // الرفع بيقرا الـstream الخام، فبيتعدّى من الـjson parser
  // rawBody بيتحفظ عشان توقيع أوامر المالك بيتحسب على النص الأصلي
  app.use((req, res, next) =>
    req.path === "/api/admin/files" || req.path.startsWith("/api/admin/import/") || /^\/api\/uploads\/[^/]+\/chunks\//.test(req.path) ? next() : express.json({ limit: "1mb", verify: (r, _s, buf) => { (r as express.Request).rawBody = buf.toString("utf8"); } })(req, res, next));
  app.use(cookieParser());
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth/sso", ssoRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/notifications/callbacks", callbacksRouter); // إيصالات المزوّدين (بتوقيع المزوّد، من غير جلسة)
  app.use("/api/courses", coursesRouter);
  app.use("/api/courses", quizzesRouter);
  app.use("/api/courses", gradebookRouter);
  app.use("/api/courses", finalGradesRouter);
  app.use("/api/courses", rubricsRouter);
  app.use("/api/courses", objectivesRouter);
  app.use("/api/courses", groupsRouter);
  app.use("/api/courses", liveRouter);
  app.use("/api/courses", aiRouter);
  app.use("/api/courses", announcementsRouter);
  app.use("/api/courses", officeHoursRouter);
  app.use("/api/courses", threadsRouter);
  app.use("/api/threads", inboxRouter);
  app.use("/api/me", calendarRouter);
  app.use("/api/uploads", uploadsRouter);
  app.use("/api/files", filesRouter);
  app.use("/api/lost-found", lostFoundRouter);
  app.use("/api/magazine", magazineRouter);
  app.use("/api/admin/academic", academicRouter);
  app.use("/api/admin/people", peopleRouter);
  app.use("/api/integration/v1", integrationRouter);
  app.use("/api/admin/integration", integrationAdminRouter);
  app.use("/api/admin/promotion", promotionRouter);
  app.use("/api/admin/assistant", assistantRouter);
  app.use("/api/admin/privacy", privacyAdminRouter);
  app.use("/api/me", privacyMeRouter);
  app.use("/api/admin/import", importRouter);
  app.use("/api/admin/notifications", adminNotificationsRouter);
  app.use("/api/me", myNotificationsRouter);
  app.use("/api/me", rewardsRouter);
  app.use("/api/me", feedbackRouter);
  app.use("/api/me", meRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/admin", invitesRouter);
  app.use("/api/owner/panel", ownerRouter); // لوحة المالك (جلسة مالك + 2FA إجباري)
  app.use("/api/owner/v1", ownerV1Router); // عقد Owner API v1 للوحة الأم (توكن خدمة)
  app.use(errorHandler);
  return app;
}
