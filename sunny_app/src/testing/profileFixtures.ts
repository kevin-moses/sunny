import type { ProfileEntry } from '../caregiver/aboutFormat';
import type { NowPage, WallView } from '../caregiver/wallFormat';

export function makeEntry(id: string, overrides: Partial<ProfileEntry> = {}): ProfileEntry {
  return {
    id: id as ProfileEntry['id'],
    category: 'other',
    name: id,
    details: null,
    phone: null,
    wall: null,
    nowPin: null,
    ...overrides,
  };
}

export function makeNowPage(overrides: Partial<NowPage> = {}): NowPage {
  return {
    header: 'Monday morning',
    date: 'November 9, 2026',
    card: { kind: 'clear', allDone: false },
    next: null,
    notes: [],
    numbers: [],
    ...overrides,
  };
}

export function makeWallView(overrides: Partial<WallView> = {}): WallView {
  return {
    display: { kind: 'none' },
    notes: [],
    numbers: [],
    moreNumbers: [],
    places: {},
    nowPage: makeNowPage(),
    nowTag: 'now',
    ...overrides,
  };
}
