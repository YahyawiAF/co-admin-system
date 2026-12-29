import { test, expect } from '@playwright/test';
import {
  DEFAULT_POPUPS,
  EXPLORE_QUIET_MS,
  exploreKeepsQuiet,
  movePopup,
  nextPopup,
  popupLabels,
  statusIsFresh,
  type PopupId,
  type PopupReady,
  type PopupSettings,
} from '../frontend/lib/popups';

const ALL: PopupReady = { tarif: true, reward: true, source: true, install: true, profile: true };

/** Every pop-up of one visit, each closed in turn. */
function visit(settings: PopupSettings, ready: PopupReady = ALL) {
  const shown: PopupId[] = [];
  for (;;) {
    const next = nextPopup(settings, shown, ready);
    if (!next || next === 'wait') return shown;
    shown.push(next);
  }
}
const with_ = (over: Partial<PopupSettings>, on: Partial<Record<PopupId, boolean>> = {}): PopupSettings => ({
  ...DEFAULT_POPUPS,
  ...over,
  items: (over.items ?? DEFAULT_POPUPS.items).map((i) => ({ ...i, on: on[i.id] ?? i.on })),
});

test('defaults: tarif then reward, never source or install', () => {
  expect(visit(DEFAULT_POPUPS)).toEqual(['tarif', 'reward']);
  expect(visit(with_({ maxPerVisit: 5 }))).toEqual(['tarif', 'reward', 'profile']);
});

test('a pop-up with nothing to show leaves its place to the next one', () => {
  expect(visit(DEFAULT_POPUPS, { ...ALL, tarif: false })).toEqual(['reward', 'profile']);
  expect(visit(DEFAULT_POPUPS, { ...ALL, tarif: false, profile: false })).toEqual(['reward']);
});

test('each switch takes its pop-up out', () => {
  const allOn = { tarif: true, reward: true, source: true, install: true, profile: true };
  for (const id of Object.keys(allOn) as PopupId[]) {
    const s = with_({ maxPerVisit: 5 }, { ...allOn, [id]: false });
    expect(visit(s)).toHaveLength(4);
    expect(visit(s)).not.toContain(id);
  }
});

test("follows the admin's order and maximum", () => {
  const items = [...DEFAULT_POPUPS.items].reverse();
  expect(visit(with_({ items, maxPerVisit: 1 }))).toEqual(['profile']);
  expect(visit(with_({ items, maxPerVisit: 5 }))).toEqual(['profile', 'reward', 'tarif']);
  expect(visit(with_({ maxPerVisit: 0 }))).toEqual([]);
});

test('waits for the next in line instead of jumping it, but not for one that is off', () => {
  expect(nextPopup(DEFAULT_POPUPS, [], { reward: true })).toBe('wait');
  expect(nextPopup(with_({}, { tarif: false }), [], { reward: true })).toBe('reward');
  expect(nextPopup(DEFAULT_POPUPS, ['tarif', 'reward'], {})).toBeNull();
});

test('admin labels and moves', () => {
  expect(popupLabels(DEFAULT_POPUPS)).toEqual({
    tarif: 'Pop-up 1',
    reward: 'Pop-up 2',
    source: 'Désactivé',
    install: 'Désactivé',
    profile: 'Prochaine visite',
  });
  expect(movePopup(DEFAULT_POPUPS.items, 1, -1).map((i) => i.id).slice(0, 2)).toEqual(['reward', 'tarif']);
  expect(movePopup(DEFAULT_POPUPS.items, 0, -1)).toBe(DEFAULT_POPUPS.items);
  expect(movePopup(DEFAULT_POPUPS.items, 4, 1)).toBe(DEFAULT_POPUPS.items);
});

test('« J’explore » stays quiet 3 hours, except when the member then joins the space Wi-Fi', () => {
  const now = 1_800_000_000_000;
  expect(exploreKeepsQuiet(null, false, now)).toBe(false);
  expect(exploreKeepsQuiet({ at: now - 60_000, away: true }, false, now)).toBe(true);
  expect(exploreKeepsQuiet({ at: now - 60_000, away: true }, true, now)).toBe(false);
  expect(exploreKeepsQuiet({ at: now - 60_000, away: false }, true, now)).toBe(true);
  expect(exploreKeepsQuiet({ at: now - EXPLORE_QUIET_MS, away: false }, true, now)).toBe(false);
});

test('an old or saved status never decides', () => {
  const now = 1_800_000_000_000;
  expect(statusIsFresh(undefined, now)).toBe(false);
  expect(statusIsFresh(now - 5_000, now)).toBe(true);
  expect(statusIsFresh(now - 31_000, now)).toBe(false);
});
