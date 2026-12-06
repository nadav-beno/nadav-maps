import type { AccountProfile } from '@nm/core/app';

/**
 * Paddle Billing checkout for a paid API plan. Paddle is the merchant of record (it charges the
 * card, handles VAT/sales tax and invoices); its webhook tells our server which plan to set
 * (apps/server/src/billing.ts). The client token is public by design. Tokens that start with
 * "test_" use Paddle's sandbox.
 */

declare global {
  interface Window {
    Paddle?: {
      Environment: { set(env: 'sandbox' | 'production'): void };
      Initialize(o: { token: string }): void;
      Checkout: { open(o: { items: { priceId: string; quantity: number }[]; customData?: Record<string, string>; customer?: { email: string }; settings?: Record<string, unknown> }): void };
    };
  }
}

let ready: Promise<NonNullable<Window['Paddle']>> | null = null;

function loadPaddle(token: string): Promise<NonNullable<Window['Paddle']>> {
  ready ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    s.async = true;
    s.onload = () => {
      const P = window.Paddle;
      if (!P) return reject(new Error('paddle'));
      if (token.startsWith('test_')) P.Environment.set('sandbox');
      P.Initialize({ token });
      resolve(P);
    };
    s.onerror = () => {
      ready = null;
      reject(new Error('paddle'));
    };
    document.head.appendChild(s);
  });
  return ready;
}

export async function checkout(token: string, priceId: string, me: AccountProfile): Promise<void> {
  const P = await loadPaddle(token);
  P.Checkout.open({
    items: [{ priceId, quantity: 1 }],
    customData: { user_id: me.userId },
    ...(me.email ? { customer: { email: me.email } } : {}),
    settings: { locale: 'he', displayMode: 'overlay' },
  });
}
