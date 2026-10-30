/**
 * Metinde bağlantı var mı? Mesaj isteğinin ilk mesajında bağlantı olmaz (K-08). Veritabanındaki start_direct ile
 * aynı kural: http(s)://, www. ya da bilinen bir uzantıyla biten adres (instagram.com/x, t.me/x, bit.ly/x).
 */
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|tr|me|io|ly|co|gg|gl|app|link|to|sh|xyz|info|biz)\b)/i;

export const hasLink = (text: string) => LINK.test(text);
