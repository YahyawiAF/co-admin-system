import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import {
  CallHandler,
  ConflictException,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  NestInterceptor,
  NotFoundException,
  Param,
  Res,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { mergeMap } from 'rxjs';
import { Public } from './decorator/access.decorator';

/**
 * Photos live in the DB as data: URLs (a member avatar ≈ 125 KB). Lists re-sent every photo on every
 * load and poll, which made the admin slow. GET answers now carry `/img/<sha1>.<ext>` instead; the bytes
 * are written once to disk (content-addressed, survives restarts) and served with a 1-year cache.
 * The frontend proxies `/img/*` to this API (next.config rewrite), so the link works on any domain.
 */
const DIR = process.env.IMG_CACHE_DIR || join(homedir(), '.coadmin-img-cache');
const MIN_LENGTH = 2048;
const DATA_URL = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,/i;
const IMG_LINK = /^\/img\/([a-f0-9]{40})\.(jpg|png|webp|gif)$/;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

const onDisk = new Set<string>();
let dirReady: Promise<unknown> | null = null;

async function linkFor(dataUrl: string): Promise<string> {
  const m = dataUrl.match(DATA_URL)!;
  const ext = EXT[m[1].toLowerCase()];
  const file = `${createHash('sha1').update(dataUrl).digest('hex')}.${ext}`;
  if (!onDisk.has(file)) {
    dirReady ??= fs.mkdir(DIR, { recursive: true });
    await dirReady;
    await fs.writeFile(join(DIR, file), Buffer.from(dataUrl.slice(m[0].length), 'base64'));
    onDisk.add(file);
  }
  return `/img/${file}`;
}

/** Copy of `value` with every large data: image replaced by its /img link (never mutates service caches). */
export async function linkImages(value: unknown): Promise<unknown> {
  if (typeof value === 'string') {
    return value.length >= MIN_LENGTH && DATA_URL.test(value) ? linkFor(value) : value;
  }
  if (Array.isArray(value)) return Promise.all(value.map(linkImages));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = await linkImages(v);
    return out;
  }
  return value;
}

/** Back to data: URLs before anything is saved, so the DB never stores a /img link. */
export async function unlinkImages(value: unknown): Promise<unknown> {
  if (typeof value === 'string') {
    const m = value.match(IMG_LINK);
    if (!m) return value;
    try {
      const bytes = await fs.readFile(join(DIR, `${m[1]}.${m[2]}`));
      return `data:${MIME[m[2]]};base64,${bytes.toString('base64')}`;
    } catch {
      throw new ConflictException('Photo expirée : rechargez la page puis réessayez.');
    }
  }
  if (Array.isArray(value)) return Promise.all(value.map(unlinkImages));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = await unlinkImages(v);
    return out;
  }
  return value;
}

/** Register before ClassSerializerInterceptor: outermost, so it sees the already-serialized answer. */
@Injectable()
export class InlineImagesInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (req.method !== 'GET') return next.handle();
    return next.handle().pipe(mergeMap((body) => linkImages(body)));
  }
}

/** Express middleware: writes that send a /img link (an edit form re-saving a photo) store the real image. */
export function unlinkImagesMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.body || typeof req.body !== 'object' || req.method === 'GET') return next();
  unlinkImages(req.body)
    .then((body) => {
      req.body = body;
      next();
    })
    .catch((e: ConflictException) => res.status(409).json(e.getResponse()));
}

@Controller('img')
@Public()
export class InlineImagesController {
  @Get(':file')
  async serve(@Param('file') file: string, @Res() res: Response) {
    const m = `/img/${file}`.match(IMG_LINK);
    if (!m) throw new NotFoundException();
    try {
      const bytes = await fs.readFile(join(DIR, file));
      res.setHeader('Content-Type', MIME[m[2]]);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(bytes);
    } catch {
      throw new NotFoundException();
    }
  }
}
