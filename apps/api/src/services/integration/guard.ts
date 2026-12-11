import { prisma } from "../../core/db";
import { HttpError } from "../../core/middleware";

// لما المؤسسة تبقى على SMS (ربط فعّال في الوضع الحي)، الأشخاص والهيكل والسنوات بتتدار من هناك وهنا قراءة فقط.
// المقررات والشعب والتسجيل في المقررات والمحتوى فضلوا هنا لأنهم ملك LMS.
export async function assertNotSmsManaged(orgId: string) {
  const l = await prisma.productLink.findFirst({ where: { organizationId: orgId, product: "sms", status: "active", mode: "live" }, select: { id: true } });
  if (l) throw new HttpError(409, "managed_by_sms", "هذه البيانات تُدار من نظام SMS ولا يمكن تعديلها هنا", "This data is managed by SMS and cannot be changed here");
}
