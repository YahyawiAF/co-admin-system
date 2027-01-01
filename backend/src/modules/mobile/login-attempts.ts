import { HttpException, HttpStatus } from '@nestjs/common';

const MAX_TRIES = 5;
const BLOCK_MS = 15 * 60_000;

/**
 * Wrong codes per account: after 5, that account's login waits 15 minutes.
 * shortcut: in memory, one API process (pm2 fork). Move to the DB if it ever runs several.
 */
export class LoginAttempts {
  private tries = new Map<string, { count: number; at: number }>();

  /** Call before checking the code: counted first, so parallel guesses count too. */
  take(key: string, now = Date.now()) {
    const hit = this.tries.get(key);
    const count = hit && now - hit.at < BLOCK_MS ? hit.count : 0;
    if (count >= MAX_TRIES) {
      const minutes = Math.ceil((hit!.at + BLOCK_MS - now) / 60_000);
      throw new HttpException(
        `Trop d'essais. Réessaie dans ${minutes} min ou demande à l'accueil.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.tries.set(key, { count: count + 1, at: now });
  }

  clear(key: string) {
    this.tries.delete(key);
  }
}
