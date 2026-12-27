/** Escape a value into HTML. Every name in an email is somebody else's text. */
export const escapeHtml = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** A colour going into a style attribute: hex or the fallback, nothing else. */
export const safeColor = (v: unknown, fallback = '#4653CE'): string =>
  /^#[0-9a-f]{3,8}$/i.test(String(v ?? '')) ? String(v) : fallback;
