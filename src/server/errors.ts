import { ApiError, newId } from '@/client/errors';

export function fail(status: number, code: string, message: string): ApiError {
  return new ApiError(status, { code, message, requestId: newId() });
}
