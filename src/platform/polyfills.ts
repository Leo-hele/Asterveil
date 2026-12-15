// Firefox 79 (NOI Linux 2.0's bundled browser) predates several platform APIs
// used by the extension. Install small fallbacks before other modules run.
// Chrome keeps its native implementations because every branch is guarded.

const promiseCtor = Promise as typeof Promise & {
  withResolvers?: <T>() => {
    promise: Promise<T>;
    resolve: (value: T | PromiseLike<T>) => void;
    reject: (reason?: unknown) => void;
  };
};
if (typeof promiseCtor.withResolvers !== 'function') {
  promiseCtor.withResolvers = <T>() => {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    configurable: true,
    writable: true,
    // biome-ignore lint/suspicious/noPrototypeBuiltins: this is the Object.hasOwn polyfill itself
    value: (object: object, property: PropertyKey) =>
      Object.prototype.hasOwnProperty.call(object, property),
  });
}

if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    configurable: true,
    writable: true,
    value: function at<T>(this: T[], index: number): T | undefined {
      const length = this.length;
      const relative = Math.trunc(index) || 0;
      const position = relative < 0 ? length + relative : relative;
      return position >= 0 && position < length ? this[position] : undefined;
    },
  });
}

if (typeof globalThis.structuredClone !== 'function') {
  Object.defineProperty(globalThis, 'structuredClone', {
    configurable: true,
    writable: true,
    value: <T>(value: T): T =>
      value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T),
  });
}

type CryptoWithUuid = { randomUUID?: () => string };
const cryptoWithUuid =
  typeof crypto === 'undefined' ? undefined : (crypto as unknown as CryptoWithUuid);
if (cryptoWithUuid && typeof cryptoWithUuid.randomUUID !== 'function') {
  const cryptoApi = crypto;
  cryptoWithUuid.randomUUID = () => {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join('-');
  };
}

const abortSignalCtor = AbortSignal as typeof AbortSignal & {
  timeout?: (milliseconds: number) => AbortSignal;
  any?: (signals: AbortSignal[]) => AbortSignal;
};
if (typeof abortSignalCtor.timeout !== 'function') {
  abortSignalCtor.timeout = (milliseconds) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), milliseconds);
    return controller.signal;
  };
}
if (typeof abortSignalCtor.any !== 'function') {
  abortSignalCtor.any = (signals) => {
    const controller = new AbortController();
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort();
        return controller.signal;
      }
    }
    for (const signal of signals) {
      signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    return controller.signal;
  };
}

// Firefox 79 has no <dialog> support at all: the element is an unknown
// HTMLElement (visible even when closed), has no `open` property and lacks
// showModal()/close(). Provide a minimal modal fallback for extension pages
// and injected settings UI.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  type DialogProto = HTMLElement & {
    open?: boolean;
    showModal?: () => void;
    close?: (returnValue?: string) => void;
  };
  const nativeProto =
    typeof HTMLDialogElement === 'undefined' ? undefined : HTMLDialogElement.prototype;
  if (!nativeProto || typeof (nativeProto as DialogProto).showModal !== 'function') {
    const proto = (nativeProto ?? HTMLElement.prototype) as DialogProto;
    const setProto = proto as unknown as Record<string, unknown>;
    if (typeof (proto as DialogProto).showModal !== 'function') {
      setProto.showModal = function showModal(this: HTMLElement) {
        this.setAttribute('open', '');
      };
    }
    if (typeof (proto as DialogProto).close !== 'function') {
      setProto.close = function close(this: HTMLElement, returnValue?: string) {
        if (returnValue !== undefined) this.setAttribute('returnvalue', returnValue);
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }
    if (!('open' in proto)) {
      Object.defineProperty(proto, 'open', {
        configurable: true,
        get(this: HTMLElement) {
          return this.hasAttribute('open');
        },
        set(this: HTMLElement, value: boolean) {
          if (value) this.setAttribute('open', '');
          else this.removeAttribute('open');
        },
      });
    }
    if (!('open' in HTMLElement.prototype)) {
      Object.defineProperty(HTMLElement.prototype, 'open', {
        configurable: true,
        get(this: HTMLElement) {
          return this.hasAttribute('open');
        },
        set(this: HTMLElement, value: boolean) {
          if (value) this.setAttribute('open', '');
          else this.removeAttribute('open');
        },
      });
    }
    const injectStyle = () => {
      if (document.getElementById('asterveil-dialog-polyfill')) return;
      const style = document.createElement('style');
      style.id = 'asterveil-dialog-polyfill';
      style.textContent =
        'dialog:not([open]){display:none!important}' +
        'dialog[open]{position:fixed;inset:0;margin:auto;z-index:2147483000;}';
      (document.head ?? document.documentElement)?.append(style);
    };
    if (document.head) injectStyle();
    else if (document.documentElement) {
      const observer = new MutationObserver(() => {
        if (!document.head) return;
        observer.disconnect();
        injectStyle();
      });
      observer.observe(document.documentElement, { childList: true });
    } else {
      document.addEventListener('DOMContentLoaded', injectStyle, { once: true });
    }
  }
}
