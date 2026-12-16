import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

process.env.IMG_CACHE_DIR = mkdtempSync(join(tmpdir(), 'img-cache-'));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { linkImages, unlinkImages } = require('../common/inline-images');

const photo = `data:image/jpeg;base64,${Buffer.alloc(4000, 7).toString('base64')}`;

describe('inline images', () => {
  it('replaces big photos by /img links and restores them on save', async () => {
    const answer = { id: 'a', when: new Date(0), members: [{ avatarUrl: photo, name: 'Sami' }], small: 'data:image/png;base64,AAAA' };
    const linked = (await linkImages(answer)) as typeof answer;

    expect(linked.members[0].avatarUrl).toMatch(/^\/img\/[a-f0-9]{40}\.jpg$/);
    expect(linked.small).toBe(answer.small); // tiny images stay inline
    expect(linked.when).toBe(answer.when);
    expect(answer.members[0].avatarUrl).toBe(photo); // the original is never mutated

    const saved = (await unlinkImages({ avatarUrl: linked.members[0].avatarUrl })) as { avatarUrl: string };
    expect(saved.avatarUrl).toBe(photo);
  });

  it('refuses to save a link whose photo is gone instead of storing a broken link', async () => {
    await expect(unlinkImages({ img: `/img/${'0'.repeat(40)}.jpg` })).rejects.toThrow('Photo expirée');
  });
});
