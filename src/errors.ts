export type ApiError = Error & { code?: string; path?: string };

const defaultMessages: Record<string, string> = {
 password_required: '암호가 필요한 PDF입니다.',
 password_incorrect: '암호가 올바르지 않습니다.',
};

export function toError(value: unknown): ApiError {
 if (value instanceof Error) return value as ApiError;
 if (typeof value === 'string') return new Error(value) as ApiError;
 if (value && typeof value === 'object') {
  const record = value as Record<string, unknown>;
  const code = typeof record.code === 'string' ? record.code : undefined;
  const message = typeof record.message === 'string' ? record.message : (code ? defaultMessages[code] ?? code : String(value));
  const error = new Error(message) as ApiError;
  if (code) error.code = code;
  if (typeof record.path === 'string') error.path = record.path;
  return error;
 }
 return new Error(String(value)) as ApiError;
}

export function errorMessage(value: unknown): string {
 return toError(value).message;
}
