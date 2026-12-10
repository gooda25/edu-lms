// الجلسة في الذاكرة بس (مفيش تخزين في المتصفح): إعادة تحميل الصفحة = دخول جديد.
// ده مقصود للمرحلة 0؛ الكوكي httpOnly ييجي مع جلسات الويب الكاملة.
type Listener = () => void;
export type Session = { kind: "user" | "owner"; token: string; refresh?: string } | null;

let current: Session = null;
const listeners = new Set<Listener>();

export const getSession = () => current;
export const setSession = (s: Session) => { current = s; listeners.forEach((l) => l()); };
export const subscribe = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l); }; };
