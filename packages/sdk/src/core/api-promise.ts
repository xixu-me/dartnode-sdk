import type { APIResponse } from './http-client.js';

/**
 * A promise for an API call's unwrapped `data`, that additionally exposes the
 * full response (status, headers, rate-limit info) via {@link withResponse}.
 *
 * ```ts
 * const account = await client.account.get();
 * const { data, rateLimit } = await client.account.get().withResponse();
 * ```
 */
export class APIPromise<T> implements PromiseLike<T> {
  readonly [Symbol.toStringTag] = 'APIPromise';
  #dataPromise: Promise<T> | undefined;
  readonly #responsePromise: Promise<APIResponse<T>>;

  constructor(responsePromise: Promise<APIResponse<T>>) {
    this.#responsePromise = responsePromise;
  }

  /** Resolves with the unwrapped data plus HTTP metadata. */
  withResponse(): Promise<APIResponse<T>> {
    return this.#responsePromise;
  }

  /** Returns a new APIPromise whose data is transformed by `fn`. */
  map<U>(fn: (data: T, response: APIResponse<T>) => U): APIPromise<U> {
    return new APIPromise(
      this.#responsePromise.then((response) => ({
        ...response,
        data: fn(response.data, response),
      })),
    );
  }

  private parse(): Promise<T> {
    this.#dataPromise ??= this.#responsePromise.then((response) => response.data);
    return this.#dataPromise;
  }

  then<TResult1 = T, TResult2 = never>(
    onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.parse().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(
    onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null,
  ): Promise<T | TResult> {
    return this.parse().catch(onrejected);
  }

  finally(onfinally?: (() => void) | null): Promise<T> {
    return this.parse().finally(onfinally);
  }
}
