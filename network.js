/* Shared request pacing, authentication and bounded asynchronous workers. */
(function (root) {
  'use strict';

  function stopped() {
    return new DOMException('Stopped before dispatch.', 'AbortError');
  }

  function check(signal) {
    if (signal?.aborted) throw stopped();
  }

  function abortable(promise, signal) {
    if (!signal) return promise;
    check(signal);
    return new Promise((resolve, reject) => {
      const abort = () => reject(stopped());
      signal.addEventListener('abort', abort, {once: true});
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }

  function delay(ms, signal) {
    check(signal);
    return new Promise((resolve, reject) => {
      const cleanup = () => signal?.removeEventListener('abort', abort);
      const timer = setTimeout(() => { cleanup(); resolve(); }, Math.max(0, ms));
      const abort = () => { clearTimeout(timer); cleanup(); reject(stopped()); };
      signal?.addEventListener('abort', abort, {once: true});
    });
  }

  function retryAfter(value, now = Date.now()) {
    if (value == null || value.trim() === '') return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : null;
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, date - now) : null;
  }

  class RateLimiter {
    constructor(interval = 250) {
      this.interval = interval;
      this.nextAt = 0;
      this.blockedUntil = 0;
      this.tail = Promise.resolve();
    }

    configure(interval) {
      this.interval = Math.max(100, Number(interval) || 250);
    }

    acquire(signal) {
      const grant = this.tail.then(async () => {
        check(signal);
        while (true) {
          const wait = Math.max(this.nextAt, this.blockedUntil) - Date.now();
          if (wait <= 0) break;
          await delay(Math.min(wait, 2147483647), signal);
        }
        check(signal);
        this.nextAt = Date.now() + this.interval;
      });
      this.tail = grant.catch(() => {});
      return abortable(grant, signal);
    }

    cooldown(ms) {
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms);
      this.interval = Math.min(5000, this.interval * 2);
    }
  }

  async function pool(items, concurrency, task, signal) {
    let cursor = 0;
    const worker = async () => {
      while (!signal?.aborted && cursor < items.length) {
        const index = cursor++;
        await task(items[index], index);
      }
    };
    await Promise.all(Array.from({length: Math.min(items.length, Math.max(1, Math.min(8, concurrency)))}, worker));
  }

  class Client {
    constructor({fetch: fetcher = root.fetch.bind(root), cookie = () => '', onCooldown = () => {}} = {}) {
      this.fetch = fetcher;
      this.cookie = cookie;
      this.onCooldown = onCooldown;
      this.limiter = new RateLimiter();
      this.scope = null;
      this.token = null;
      this.refreshing = null;
      this.generation = 0;
    }

    clearToken() {
      // Invalidate a refresh still pending after the user stopped preflight.
      this.generation++;
      this.token = null;
      this.refreshing = null;
    }

    dispose() {
      this.generation++;
      this.token = null;
      this.scope = null;
    }

    async session(force = false) {
      if (this.refreshing) return this.refreshing;
      if (!force && this.token && Date.now() - this.token.at < 120000) return;
      const generation = this.generation;
      const workspace = this.cookie('_account');
      const refreshing = (async () => {
        const response = await this.fetch('/api/auth/session', {
          credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20000)
        });
        if (!response.ok) throw Error(`ChatGPT session unavailable (${response.status}). Sign in and reload.`);
        const data = await response.json();
        if (!data.accessToken) throw Error('Sign in to ChatGPT first.');
        const account = data.account?.id || '';
        const user = data.user?.id || data.user?.email || '';
        if (!account && !user) throw Error('Cannot identify the active account safely.');
        if (generation !== this.generation) throw stopped();
        if (workspace !== this.cookie('_account')) throw Error('Account/workspace changed. Reload this tab.');
        const scope = JSON.stringify([account, user, workspace]);
        if (this.scope && this.scope !== scope) throw Error('Account/workspace changed. Reload this tab.');
        this.scope = scope;
        this.token = {value: data.accessToken, account, workspace, at: Date.now()};
      })();
      this.refreshing = refreshing;
      try { await refreshing; }
      finally { if (this.refreshing === refreshing) this.refreshing = null; }
    }

    async request(path, {method = 'GET', body, signal, onDispatch = () => {}} = {}) {
      const mutating = method !== 'GET';
      for (let attempt = 0; ; attempt++) {
        check(signal);
        await abortable(this.session(), signal);
        // Authentication can finish much later than other workers: reserve the
        // shared dispatch slot afterwards, so refreshed workers cannot burst.
        await this.limiter.acquire(signal);
        check(signal);
        if (!this.token || Date.now() - this.token.at >= 120000) continue;
        if (this.cookie('_account') !== this.token.workspace) throw Error('Account/workspace changed. Reload this tab.');
        const headers = {Authorization: 'Bearer ' + this.token.value};
        if (this.token.account) headers['chatgpt-account-id'] = this.token.account;
        const device = this.cookie('oai-did');
        if (device) headers['oai-device-id'] = device;
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        check(signal);
        onDispatch();
        let response;
        try {
          // Stop cancels queued work, never an already dispatched mutation.
          // A timeout can still leave a mutation's server outcome unknown.
          response = await this.fetch('/backend-api' + path, {
            method, headers, body: body === undefined ? undefined : JSON.stringify(body),
            credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(25000)
          });
        } catch (cause) {
          const error = Error(cause.message || 'Network request failed.');
          error.dispatched = true;
          error.uncertain = mutating;
          throw error;
        }
        if (response.status === 429) {
          const wait = retryAfter(response.headers.get('Retry-After')) ?? Math.min(30000, 2000 * 2 ** attempt);
          this.limiter.cooldown(wait);
          this.onCooldown(wait, this.limiter.interval);
          if (attempt < 3 && !signal?.aborted) continue;
        }
        if (!response.ok) {
          const error = Error(`ChatGPT returned HTTP ${response.status}.`);
          error.status = response.status;
          error.dispatched = true;
          error.uncertain = mutating && response.status >= 500;
          throw error;
        }
        return method === 'GET' ? response.json() : true;
      }
    }
  }

  const api = {Client, RateLimiter, pool, retryAfter, check, stopped, abortable};
  if (typeof module !== 'undefined') module.exports = api;
  else root.CBMNetwork = api;
})(globalThis);
