import type { APIPromise } from '../core/api-promise.js';
import type { RequestOptions } from '../core/http-client.js';
import type { Account } from '../types/account.js';
import { APIResource } from './base.js';

/** Account profile. */
export class AccountResource extends APIResource {
  /**
   * Retrieve your account profile, user details and HATEOAS links.
   *
   * `GET /v1/account` · scope `account.read`
   */
  get(options?: RequestOptions): APIPromise<Account> {
    return this._request<Account>('GET', '/account', { category: 'read', options });
  }
}
