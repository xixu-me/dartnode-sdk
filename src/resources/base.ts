import { APIPromise } from '../core/api-promise.js';
import type { HttpClient, HttpMethod, RequestOptions } from '../core/http-client.js';
import type { RateLimitCategory } from '../core/rate-limit.js';
import type { QueryParams } from '../core/utils.js';

/** Base class for API resources. Holds the shared transport. */
export abstract class APIResource {
  protected readonly _http: HttpClient;

  constructor(http: HttpClient) {
    this._http = http;
  }

  /** Whether client-side validation is enabled. */
  protected get _validate(): boolean {
    return this._http.validate;
  }

  protected _request<T>(
    method: HttpMethod,
    path: string,
    init: {
      category: RateLimitCategory;
      query?: QueryParams | undefined;
      body?: unknown;
      options?: RequestOptions | undefined;
    },
  ): APIPromise<T> {
    return new APIPromise(
      this._http.request<T>({
        method,
        path,
        query: init.query,
        body: init.body,
        category: init.category,
        options: init.options,
      }),
    );
  }

  /** Runs `validate` and `run`, surfacing any synchronous error as a rejected APIPromise. */
  protected _guard<T>(validate: () => void, run: () => APIPromise<T>): APIPromise<T> {
    try {
      if (this._validate) validate();
      return run();
    } catch (error) {
      return new APIPromise<T>(Promise.reject(error));
    }
  }
}
