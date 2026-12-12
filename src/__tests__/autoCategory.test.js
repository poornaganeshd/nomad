import { describe, it, expect } from 'vitest';
import {
  TAXONOMY, KIND, LEXICON, lexiconMatches, resolveKind, missingKinds,
  rankCandidates, decideCategory, resolveSave,
} from '../autoCategory.js';
import { emptyModel, learn, buildFromHistory, UNLABELED_CATEGORY_IDS } from '../categoryModel.js';

const T = '2026-12-12';
// The seed categories every install starts with (App.jsx DC).
const DC = [
  { id: 'food', name: 'Food & Drinks' }, { id: 'transport', name: 'Transport' },
  { id: 'rent', name: 'Rent & Bills' }, { id: 'entertainment', name: 'Entertainment' },
  { id: 'health', name: 'Health' }, { id: 'coffee', name: 'Coffee / Snacks' },
  { id: 'personal', name: 'Personal Care' }, { id: 'other', name: 'Other' },
];
const teach = (model, entry, n = 1) => { let m = model; for (let i = 0; i < n; i++) m = learn(m, entry, { todayKey: T }); return m; };
const decide = (note, extra = {}) => decideCategory({ note, categories: DC, ...extra });

describe('taxonomy + lexicon', () => {
  it('every kind has a label, a colour and resolves to a known parent', () => {
    for (const k of TAXONOMY) {
      expect(k.label).toBeTruthy();
      expect(k.color).toBeTruthy();
      if (k.parent) expect(KIND[k.parent]).toBeTruthy();
    }
  });

  it('every lexicon phrase points at a real kind and is normalised', () => {
    expect(LEXICON.size).toBeGreaterThan(500);
    for (const [phrase, kind] of LEXICON) {
      expect(KIND[kind]).toBeTruthy();
      expect(phrase).toBe(phrase.toLowerCase().trim());
    }
  });

  it('a longer phrase wins over the words inside it', () => {
    // "uber eats" is food; "uber" alone is a cab.
    expect(lexiconMatches('uber eats order').map(h => h.kind)).toContain('food');
    expect(lexiconMatches('uber eats order').map(h => h.kind)).not.toContain('transport');
    expect(lexiconMatches('uber to office').map(h => h.kind)).toEqual(['transport']);
  });

  it('tolerates a one-letter typo on longer words only', () => {
    expect(lexiconMatches('swigy').map(h => h.kind)).toContain('food');
    // Short words are too easy to confuse: no fuzzy match under five letters.
    expect(lexiconMatches('cav')).toEqual([]);
  });

  it('reads plural forms and native-script words', () => {
    expect(lexiconMatches('vegetables').length).toBeGreaterThan(0);
    expect(lexiconMatches('दूध').length).toBeGreaterThan(0);
  });

  it('finds nothing in junk', () => {
    expect(lexiconMatches('')).toEqual([]);
    expect(lexiconMatches(null)).toEqual([]);
    expect(lexiconMatches('qwertyuiop')).toEqual([]);
  });
});

describe('resolveKind', () => {
  it('uses the same id first', () => {
    expect(resolveKind('food', DC)).toBe('food');
  });

  it('falls back up the parent chain when the user has no category for the kind', () => {
    expect(resolveKind('groceries', DC)).toBe('food');
    expect(resolveKind('fuel', DC)).toBe('transport');
    expect(resolveKind('subscriptions', DC)).toBe('entertainment');
    expect(resolveKind('fitness', DC)).toBe('health');
  });

  it('finds a custom category by its NAME, whatever its id', () => {
    const cats = [...DC, { id: 'x_9f2', name: 'Groceries' }];
    expect(resolveKind('groceries', cats)).toBe('x_9f2');
  });

  it('never answers Other, and gives up when nothing fits', () => {
    expect(resolveKind('education', DC)).toBeNull();
    expect(resolveKind('education', [{ id: 'other', name: 'Other' }])).toBeNull();
  });
});

describe('missingKinds', () => {
  it('lists the kinds the seed set has no home for', () => {
    const kinds = missingKinds(DC).map(k => k.kind);
    expect(kinds).toContain('groceries');
    expect(kinds).toContain('education');
    expect(kinds).not.toContain('food');
  });

  it('a category named for the kind counts as having it', () => {
    expect(missingKinds([...DC, { id: 'u1', name: 'Fuel' }]).map(k => k.kind)).not.toContain('fuel');
  });
});

describe('decideCategory', () => {
  it('is empty with no note — nothing is pre-picked', () => {
    const d = decide('');
    expect(d.status).toBe('empty');
    expect(d.categoryId).toBeNull();
  });

  it('fills a known merchant from the dictionary and says which word did it', () => {
    const d = decide('zomato dinner');
    expect(d).toMatchObject({ status: 'auto', categoryId: 'food', source: 'lexicon' });
    expect(d.why).toBeTruthy();
  });

  it('maps a fine-grained kind onto the categories you actually have', () => {
    expect(decide('petrol').categoryId).toBe('transport');
    expect(decide('netflix').categoryId).toBe('entertainment');
    expect(decide('blinkit').categoryId).toBe('food');
  });

  it('asks when the note names two different things', () => {
    const d = decide('dinner and petrol');
    expect(d.status).toBe('ask');
    expect(d.candidates).toEqual(expect.arrayContaining(['food', 'transport']));
  });

  it('asks when it does not know, instead of guessing', () => {
    expect(decide('sent to james').status).toBe('ask');
    expect(decide('random thing').status).toBe('ask');
  });

  it('your own rule beats everything', () => {
    const d = decide('zomato', { rules: [{ keyword: 'zomato', categoryId: 'entertainment' }] });
    expect(d).toMatchObject({ status: 'auto', categoryId: 'entertainment', source: 'rule' });
  });

  it('what you have filed before beats the dictionary', () => {
    const model = teach(emptyModel(), { note: 'zomato', categoryId: 'personal' }, 5);
    expect(decide('zomato', { model })).toMatchObject({ status: 'auto', categoryId: 'personal', source: 'learned' });
  });

  it('a weak opinion of yours against the dictionary asks rather than overrules', () => {
    // One sighting is below the confidence bar, but it is still your evidence.
    const model = teach(emptyModel(), { note: 'zomato', categoryId: 'personal' }, 1);
    const d = decide('zomato', { model });
    expect(d.status).toBe('ask');
    expect(d.candidates.slice(0, 2)).toEqual(['personal', 'food']);
  });

  it('a rule or candidate pointing at a deleted category is ignored', () => {
    const d = decide('zomato', { rules: [{ keyword: 'zomato', categoryId: 'gone' }] });
    expect(d.categoryId).toBe('food');
  });

  it('never suggests Other', () => {
    const model = teach(emptyModel(), { note: 'misc', categoryId: 'other', wrongCategoryId: 'food' }, 3);
    const d = decide('misc', { model, recent: ['other', 'food'] });
    expect(d.candidates).not.toContain('other');
  });
});

describe('rankCandidates', () => {
  it('puts the explicit extras first, then the model, no repeats', () => {
    const model = teach(emptyModel(), { note: 'chai stall', categoryId: 'coffee' }, 2);
    const out = rankCandidates(model, { note: 'chai stall' }, { validCategoryIds: new Set(DC.map(c => c.id)), extra: ['food', 'food'] });
    expect(out[0]).toBe('food');
    expect(out).toContain('coffee');
    expect(new Set(out).size).toBe(out.length);
  });

  it('respects the limit', () => {
    expect(rankCandidates(null, {}, { extra: ['a', 'b', 'c', 'd'], limit: 2 })).toEqual(['a', 'b']);
  });
});

describe('resolveSave', () => {
  it('a category you chose is saved, and is a correction when it replaced the auto pick', () => {
    expect(resolveSave({ mode: 'locked', categoryId: 'health', autoCategoryId: 'food' })).toEqual({ categoryId: 'health', wrongCategoryId: 'food' });
    expect(resolveSave({ mode: 'locked', categoryId: 'food', autoCategoryId: 'food' })).toEqual({ categoryId: 'food', wrongCategoryId: null });
    expect(resolveSave({ mode: 'locked', categoryId: 'food' })).toEqual({ categoryId: 'food', wrongCategoryId: null });
  });

  it('an auto pick is saved as is', () => {
    expect(resolveSave({ mode: 'auto', categoryId: 'transport' })).toEqual({ categoryId: 'transport', wrongCategoryId: null });
  });

  it('when nobody chose, it goes to Other', () => {
    expect(resolveSave({ mode: 'ask', categoryId: null })).toEqual({ categoryId: 'other', wrongCategoryId: null });
    expect(resolveSave({ mode: 'empty', categoryId: null })).toEqual({ categoryId: 'other', wrongCategoryId: null });
  });
});

describe('Other teaches nothing', () => {
  it('is the unlabeled bucket', () => {
    expect(UNLABELED_CATEGORY_IDS.has('other')).toBe(true);
  });

  it('saving as Other adds no token weight', () => {
    const m = learn(emptyModel(), { note: 'zomato', categoryId: 'other' }, { todayKey: T });
    expect(m.tokens.zomato).toBeUndefined();
  });

  it('moving a row TO Other only weakens the old answer', () => {
    const m0 = teach(emptyModel(), { note: 'zomato', categoryId: 'food' }, 2);
    const m1 = learn(m0, { note: 'zomato', categoryId: 'other', wrongCategoryId: 'food' }, { todayKey: T });
    expect(m1.tokens.zomato.food).toBeLessThan(m0.tokens.zomato.food);
    expect(m1.tokens.zomato.other).toBeUndefined();
  });

  it('history filed under Other is not learned on a fresh device', () => {
    const m = buildFromHistory([{ note: 'zomato', categoryId: 'other', date: T }], { todayKey: T });
    expect(m.tokens.zomato).toBeUndefined();
  });
});
