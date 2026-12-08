import { contactAction } from '../data/contact.mjs';

type Turnstile = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    action: string;
    size: 'compact' | 'flexible';
    execution: 'execute';
    appearance: 'interaction-only';
    'response-field': false;
    'refresh-expired': 'manual';
    'refresh-timeout': 'manual';
    retry: 'never';
    callback: (token: string) => void;
    'error-callback': () => boolean;
    'expired-callback': () => void;
    'timeout-callback': () => void;
  }) => string;
  execute: (id: string) => void;
  remove: (id: string) => void;
};

let turnstileScript: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  turnstileScript ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    const unavailable = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('Verification did not load.'));
    };
    const timeout = window.setTimeout(unavailable, 12000);
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => {
      const api = (window as Window & { turnstile?: Turnstile }).turnstile;
      if (!api) return unavailable();
      clearTimeout(timeout);
      resolve(api);
    };
    script.onerror = unavailable;
    document.head.append(script);
  }).catch(error => {
    turnstileScript = undefined;
    throw error;
  });
  return turnstileScript;
}

const errors: Record<string, string> = {
  invalid: 'Check your name, email address, reason, and message, then try again.',
  too_large: 'Your message is too large. Shorten it and try again.',
  verification: 'Verification expired or failed. Select Send message to try again.',
  limited: 'Too many messages have been submitted from your connection. Please try again later or use a profile link.',
};

const form = document.querySelector<HTMLFormElement>('#contact-form');
const status = document.querySelector<HTMLElement>('#contact-status');
const widget = document.querySelector<HTMLElement>('#contact-turnstile');
const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
const sitekey = form?.dataset.siteKey;

if (form && status && widget && button && sitekey) {
  button.disabled = false;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;

    button.disabled = true;
    status.dataset.state = '';
    status.textContent = 'Checking spam protection…';
    const fields = Object.fromEntries(new FormData(form));
    let api: Turnstile | undefined;
    let widgetId: string | undefined;

    try {
      api = await loadTurnstile();
      const turnstile = api;
      const token = await new Promise<string>((resolve, reject) => {
        const failed = () => {
          reject(new Error('Verification failed.'));
          return true;
        };
        widgetId = turnstile.render(widget, {
          sitekey,
          action: contactAction,
          size: form.clientWidth < 300 ? 'compact' : 'flexible',
          appearance: 'interaction-only',
          execution: 'execute',
          'response-field': false,
          'refresh-expired': 'manual',
          'refresh-timeout': 'manual',
          retry: 'never',
          callback: resolve,
          'error-callback': failed,
          'expired-callback': failed,
          'timeout-callback': failed,
        });
        turnstile.execute(widgetId);
      });

      status.textContent = 'Sending your message…';
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, token }),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
      });
      const result = await response.json();
      if (response.ok && result.ok === true) {
        form.reset();
        status.textContent = 'Thanks. Your message was sent.';
        status.dataset.state = 'success';
      } else {
        status.dataset.state = 'error';
        status.textContent = typeof result.code === 'string' && Object.hasOwn(errors, result.code)
          ? errors[result.code]
          : 'Delivery could not be confirmed. Please try again later or use a profile link.';
      }
    } catch {
      status.dataset.state = 'error';
      status.textContent = status.textContent === 'Sending your message…'
        ? 'Delivery could not be confirmed. Please try again later or use a profile link.'
        : 'Spam protection could not finish. Select Send message to try again or use a profile link.';
    } finally {
      try {
        if (widgetId !== undefined) api?.remove(widgetId);
      } finally {
        button.disabled = false;
      }
    }
  });
}
