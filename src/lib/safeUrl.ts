const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;

export function sanitizeAvatarUrl(rawUrl?: string | null): string {
  const value = (rawUrl ?? '').trim();
  if (!value) return '';
  if (SAFE_DATA_IMAGE_RE.test(value)) {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject malformed URLs
  }
  return '';
}
