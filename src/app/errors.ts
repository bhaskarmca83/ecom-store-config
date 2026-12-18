import { DomainError } from '@ecom/sdk-core';

/** Error codes of the store-config API (stable; clients translate them). */
export class StoreConfigError extends DomainError {
  constructor(
    code: string,
    status: number,
    message: string,
    extensions: Record<string, unknown> = {},
  ) {
    super(code, status, message, extensions);
    this.name = 'StoreConfigError';
  }
}

export const invalid = (message: string) =>
  new StoreConfigError('STORE_CONFIG_INVALID', 400, message);
export const notFound = (what: string) =>
  new StoreConfigError('STORE_CONFIG_NOT_FOUND', 404, `${what} not found`);
export const staleVersion = (what: string) =>
  new StoreConfigError(
    'STORE_CONFIG_VERSION_CONFLICT',
    412,
    `${what} changed since you read it; read it again`,
  );
export const unprocessable = (
  code: string,
  message: string,
  extensions: Record<string, unknown> = {},
) => new StoreConfigError(code, 422, message, extensions);
