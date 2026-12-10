import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { errorHandler, localeMw } from "./core/middleware";
import { adminRouter } from "./routes/admin";
import { authRouter } from "./routes/auth";
import { ownerRouter } from "./routes/owner";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(localeMw);
  // الرفع بيقرا الـstream الخام، فبيتعدّى من الـjson parser
  app.use((req, res, next) => (req.path === "/admin/files" ? next() : express.json({ limit: "1mb" })(req, res, next)));
  app.use(cookieParser());
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/auth", authRouter);
  app.use("/admin", adminRouter);
  app.use("/owner", ownerRouter);
  app.use(errorHandler);
  return app;
}
