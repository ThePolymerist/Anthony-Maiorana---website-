import { DurableObject } from 'cloudflare:workers';
import { handleContact } from './handler.mjs';

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const tokenLifetime = 5 * 60 * 1000;
const stateKey = 'state';

export class ContactGuard extends DurableObject {
  async claimToken() {
    const now = Date.now();
    return this.ctx.storage.transaction(async tx => {
      const current = await tx.get(stateKey);
      if (current?.expiresAt > now) return false;

      const expiresAt = now + tokenLifetime;
      await tx.put(stateKey, { expiresAt });
      await tx.setAlarm(expiresAt);
      return true;
    });
  }

  async takeSubmission() {
    return this.ctx.storage.transaction(async tx => {
      const current = await tx.get(stateKey);
      const now = Date.now();
      const recent = (current?.submissions ?? []).filter(time => time > now - day);
      const hourly = recent.filter(time => time > now - hour);
      const nextHourSlot = hourly.length >= 3 ? hourly.at(-3) + hour : now;
      const nextDaySlot = recent.length >= 10 ? recent.at(-10) + day : now;
      const retryAfter = Math.max(nextHourSlot, nextDaySlot) - now;
      if (retryAfter > 0) return Math.ceil(retryAfter / 1000);

      const expiresAt = now + day;
      await tx.put(stateKey, { submissions: [...recent, now], expiresAt });
      await tx.setAlarm(expiresAt);
      return 0;
    });
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const current = await this.ctx.storage.get(stateKey);
      if (!current || current.expiresAt <= Date.now()) {
        await this.ctx.storage.deleteAll();
      } else {
        await this.ctx.storage.setAlarm(current.expiresAt);
      }
    });
  }
}

export default {
  fetch(request, env) {
    return handleContact(request, env);
  },
};
