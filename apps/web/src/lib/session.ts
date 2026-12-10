// الـaccess token في الذاكرة بس. الجلسة الدايمة في كوكي httpOnly بيحطه السيرفر،
// فبعد إعادة التحميل بنستعيد الجلسة من الكوكي (refresh للمستخدم، /me للمالك).
type Listener = () => void;
export type Session = { kind: "user"; token: string } | { kind: "owner" } | null;

let current: Session = null;
const listeners = new Set<Listener>();

export const getSession = () => current;
export const setSession = (s: Session) => { current = s; listeners.forEach((l) => l()); };
export const subscribe = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l); }; };
