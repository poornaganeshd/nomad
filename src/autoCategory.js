// Note → category, decided on the device with no network and no AI.
//
// The design is written up in docs/log-screen-design.md. In short, a note is
// read by four sources in a fixed order, and the first one that is SURE wins:
//
//   1. A Settings rule the user wrote ("zomato" → Food). Always wins.
//   2. The learned model (categoryModel.js): what YOU filed these words under
//      before. Wins when its confidence clears CONFIDENT_ENOUGH.
//   3. The built-in lexicon below: ~500 merchants, brands and everyday words,
//      Indian first, so a brand-new install already knows that "blinkit" is
//      groceries and "rapido" is transport.
//   4. Nothing sure: the form ASKS ("Which category?") and offers the likeliest
//      two or three. An unanswered question saves as Other, which is never
//      learned (UNLABELED_CATEGORY_IDS in categoryModel.js).
//
// The lexicon speaks in KINDS (groceries, fuel, travel…), not in the user's
// category ids, because categories are user-editable. `resolveKind` maps a kind
// onto whatever categories exist: same id first, then a name match, then the
// kind's parent (groceries → food, fuel → transport…). A kind with no home at
// all resolves to nothing, and the form asks instead of guessing.
//
// Pure module: no storage, no clock, no side effects.

import { predict, CONFIDENT_ENOUGH, UNLABELED_CATEGORY_IDS, tokenize as modelTokenize, amountBucket } from "./categoryModel";

/**
 * Every kind of spending the lexicon knows. `parent` is the fallback when the
 * user has no category for this kind; `names` are words that identify the kind
 * in a user's own category NAME (so a category called "Groceries" or "Kirana"
 * is found even though its id is a random uid).
 */
export const TAXONOMY = [
  { kind: "food", label: "Food & Drinks", parent: null, color: "#FF6B35", names: ["food", "dining", "eating out", "restaurant", "restaurants", "meals", "eat"] },
  { kind: "groceries", label: "Groceries", parent: "food", color: "#22C55E", names: ["grocery", "groceries", "grocer", "supermarket", "kirana", "provisions"] },
  { kind: "coffee", label: "Coffee / Snacks", parent: "food", color: "var(--warn)", names: ["coffee", "snack", "snacks", "tea", "chai", "cafe"] },
  { kind: "transport", label: "Transport", parent: null, color: "#00D4FF", names: ["transport", "commute", "cab", "cabs", "taxi", "travel & transport", "conveyance"] },
  { kind: "fuel", label: "Fuel", parent: "transport", color: "#0EA5E9", names: ["fuel", "petrol", "diesel", "gas station"] },
  { kind: "travel", label: "Travel", parent: "transport", color: "#38BDF8", names: ["travel", "trip", "trips", "holiday", "vacation", "flights"] },
  { kind: "rent", label: "Rent & Bills", parent: null, color: "var(--acc2)", names: ["rent", "bills", "bill", "utilities", "rent & bills", "housing", "pg"] },
  { kind: "home", label: "Home", parent: "rent", color: "#A3A3A3", names: ["home", "household", "house", "maintenance", "repairs"] },
  { kind: "finance", label: "Fees & Charges", parent: "rent", color: "#64748B", names: ["finance", "fees", "charges", "bank", "emi", "loan", "insurance", "tax", "taxes"] },
  { kind: "entertainment", label: "Entertainment", parent: null, color: "#F472B6", names: ["entertainment", "fun", "movies", "leisure", "outing", "outings"] },
  { kind: "subscriptions", label: "Subscriptions", parent: "entertainment", color: "#E879F9", names: ["subscription", "subscriptions", "ott", "apps", "streaming"] },
  { kind: "shopping", label: "Shopping", parent: "personal", color: "#FB7185", names: ["shopping", "shop", "clothes", "clothing", "fashion", "electronics", "gadgets"] },
  { kind: "personal", label: "Personal Care", parent: null, color: "#E879F9", names: ["personal", "personal care", "self care", "grooming", "beauty"] },
  { kind: "health", label: "Health", parent: null, color: "#34D399", names: ["health", "medical", "medicine", "medicines", "pharmacy", "doctor", "healthcare"] },
  { kind: "fitness", label: "Fitness", parent: "health", color: "#10B981", names: ["fitness", "gym", "sports", "sport", "workout"] },
  { kind: "education", label: "Education", parent: null, color: "#6366F1", names: ["education", "study", "studies", "college", "school", "books", "learning", "course", "courses"] },
  { kind: "gifts", label: "Gifts & Giving", parent: null, color: "#F59E0B", names: ["gift", "gifts", "giving", "donation", "donations", "charity"] },
];
export const KIND = Object.fromEntries(TAXONOMY.map(k => [k.kind, k]));

// Phrases per kind. Multi-word phrases are matched before single words, so
// "uber eats" is food and "uber" alone is transport. Keep entries lowercase,
// letters and spaces only (the note is normalised the same way).
const RAW = {
  food: "food, lunch, dinner, breakfast, brunch, meal, meals, tiffin, mess, canteen, hotel food, restaurant, dhaba, biryani, briyani, dosa, idli, idly, vada, pongal, parotta, porotta, paratha, chapati, roti, naan, thali, saapadu, sapadu, shawarma, burger, pizza, pasta, noodles, fried rice, momos, sandwich, rolls, kebab, tandoori, chicken, mutton, fish fry, egg, paneer, chaat, pani puri, golgappa, pav bhaji, vada pav, samosa, zomato, swiggy, uber eats, eatsure, dominos, domino, pizza hut, mcdonalds, mcd, kfc, burger king, subway, behrouz, faasos, wow momo, haldiram, haldirams, saravana bhavan, adyar ananda bhavan, sangeetha, anjappar, thalappakatti, barbeque nation, absolute barbecue, bbq, buffet, dine out, takeaway, take away, parcel, order food, dinner party, team lunch, ice cream, dessert, cake, sweets, mithai, bakery, juice, milkshake, shake, lassi, beer, wine, drinks, bar, pub, liquor, alcohol, tasmac",
  groceries: "grocery, groceries, kirana, provisions, vegetables, veggies, sabzi, sabji, fruits, fruit, milk, doodh, curd, dahi, paneer pack, bread, eggs, rice bag, atta, dal, oil, ghee, sugar, salt, masala, spices, onion, onions, tomato, tomatoes, potato, banana, apples, supermarket, hypermarket, mart, bigbasket, big basket, blinkit, grofers, zepto, instamart, swiggy instamart, dmart, d mart, reliance fresh, reliance smart, more supermarket, nilgiris, spencers, star bazaar, jiomart, jio mart, amazon fresh, flipkart minutes, bb daily, milkbasket, country delight, aavin, nandini, amul, heritage milk, ration, departmental store, general store",
  coffee: "coffee, tea, chai, cafe, coffee day, ccd, cafe coffee day, starbucks, third wave, blue tokai, chaayos, chai point, tea stall, filter coffee, snacks, snack, chips, biscuits, cookies, chocolate, chocolates, bun, puff, puffs, bajji, bonda, cutlet, maggi, cold drink, soft drink, coke, pepsi, sprite, red bull, energy drink, water bottle, mineral water",
  transport: "transport, uber, ola, rapido, namma yatri, blusmart, meru, cab, taxi, auto, rickshaw, autorickshaw, bike taxi, metro, metro card, cmrl, bmrcl, dmrc, bus, bus pass, mtc, bmtc, best bus, ksrtc, setc, tnstc, local train, suburban, mrts, train ticket local, parking, toll, fastag, car wash, bike service, car service, puncture, tyre, tire, mechanic, vehicle service, servicing, commute, ferry, yulu, bounce, vogo",
  fuel: "fuel, petrol, diesel, cng, gas station, petrol bunk, petrol pump, bunk, indian oil, iocl, hp petrol, hpcl, bharat petroleum, bpcl, shell, nayara, ev charging, charging station",
  travel: "travel, trip, tour, holiday, vacation, flight, flights, airline, air ticket, airport, indigo, air india, vistara, spicejet, akasa, train, train ticket, irctc, tatkal, redbus, bus ticket, abhibus, makemytrip, mmt, goibibo, cleartrip, yatra, ixigo, easemytrip, booking com, agoda, airbnb, oyo, hotel, hotel stay, resort, hostel, zostel, homestay, lodge, room booking, visa, passport, forex, sightseeing, trek, trekking",
  rent: "rent, house rent, room rent, pg, pg rent, hostel fee, hostel rent, brokerage, broker, maintenance charges, society maintenance, electricity, electricity bill, eb, eb bill, current bill, power bill, tneb, tangedco, bescom, mseb, msedcl, tata power, adani electricity, water bill, water can, water tanker, gas bill, lpg, cylinder, gas cylinder, indane, bharat gas, hp gas, piped gas, internet, wifi, wi fi, broadband, act fibernet, act broadband, airtel fiber, airtel xstream, jiofiber, jio fiber, bsnl, hathway, recharge, mobile recharge, phone recharge, prepaid, postpaid, jio, airtel, vodafone, vi recharge, dth, tata play, tata sky, dish tv, sun direct, cable, cable tv, landline",
  home: "household, home, furniture, mattress, curtains, utensils, kitchen, cookware, appliance, appliances, cleaning, detergent, soap, dishwash, phenyl, mop, broom, toilet cleaner, plumber, electrician, carpenter, repair, repairs, painting, pest control, maid, cook salary, house help, laundry service, ikea, pepperfry, urban company, urbanclap, hardware, bulb, tube light, fan, mixer, iron box",
  finance: "bank charges, bank fee, annual fee, card fee, late fee, penalty, interest, emi, loan, loan emi, credit card bill, insurance, premium, lic, health insurance, car insurance, bike insurance, policy, tax, income tax, gst, tds, property tax, stamp duty, notary, legal, lawyer, ca fees, accountant, atm fee, processing fee, convenience fee, demat, brokerage fee",
  entertainment: "entertainment, movie, movies, film, cinema, theatre, theater, pvr, inox, cinepolis, ags, spi, sathyam, luxe, bookmyshow, book my show, ticketnew, paytm insider, concert, show, standup, stand up, comedy, event, events, party, club, clubbing, gaming, game, games, playstation, xbox, steam, bowling, arcade, timezone, smaaash, wonderla, theme park, amusement park, zoo, museum, picnic, outing, cricket match, ipl, match tickets",
  subscriptions: "subscription, subscriptions, netflix, hotstar, disney, disney hotstar, jiocinema, jio cinema, jiohotstar, prime video, amazon prime, prime membership, sonyliv, sony liv, zee, zee five, aha, sun nxt, mubi, apple tv, spotify, gaana, jiosaavn, wynk, youtube premium, youtube music, apple music, icloud, google one, google drive storage, dropbox, chatgpt, openai, claude, notion, canva, adobe, microsoft office, linkedin premium, kindle unlimited, audible, patreon, membership",
  shopping: "shopping, amazon, flipkart, myntra, ajio, meesho, nykaa fashion, tata cliq, snapdeal, shopsy, croma, reliance digital, vijay sales, decathlon, zara, h and m, hm, uniqlo, max fashion, pantaloons, westside, lifestyle, trends, shoppers stop, lenskart, titan, fastrack, bata, nike, adidas, puma, clothes, clothing, shirt, tshirt, t shirt, jeans, pants, trousers, kurta, saree, dress, shoes, sneakers, slippers, chappal, sandals, bag, backpack, wallet, belt, jacket, hoodie, electronics, gadget, gadgets, phone, mobile, laptop, headphones, earphones, earbuds, airpods, charger, cable charger, power bank, keyboard, mouse, monitor, speaker, smartwatch, accessories, online order",
  personal: "personal care, salon, haircut, hair cut, barber, saloon, parlour, parlor, beauty parlour, spa, massage, facial, waxing, threading, manicure, pedicure, grooming, shaving, razor, trimmer, shampoo, conditioner, toothpaste, toothbrush, deodorant, perfume, cosmetics, makeup, skincare, skin care, sunscreen, moisturiser, moisturizer, face wash, lotion, nykaa, purplle, mamaearth, laundry, dry clean, dry cleaning, ironing, tailor, stitching",
  health: "health, medicine, medicines, medical, pharmacy, chemist, tablets, tablet, syrup, apollo, apollo pharmacy, medplus, netmeds, pharmeasy, onemg, truemeds, wellness forever, doctor, doctors, consultation, clinic, hospital, dentist, dental, eye checkup, optician, spectacles, glasses, contact lens, lab test, blood test, scan, xray, x ray, mri, diagnostics, thyrocare, practo, vaccine, vaccination, physiotherapy, physio, therapy, counselling, ayurveda, homeopathy",
  fitness: "gym, gym fees, gym membership, fitness, cult fit, cultfit, cult, yoga, zumba, crossfit, swimming, pool, badminton, football, turf, sports, sport, cricket kit, protein, whey, supplements, cycling, marathon",
  education: "education, college fees, college fee, school fees, school fee, tuition, tuition fees, coaching, exam fee, exam fees, application fee, course, courses, udemy, coursera, unacademy, byjus, upgrad, simplilearn, great learning, edx, skillshare, books, textbook, notebook, notebooks, stationery, stationary, pen, pens, xerox, photocopy, printout, print out, printing, record note, lab manual, library, workshop, seminar, certification, hackathon",
  gifts: "gift, gifts, present, birthday gift, wedding gift, donation, donate, charity, temple, church, mosque, offering, hundi, dakshina, ngo, fundraiser, moi, shagun",
};

// Native-script words: a note typed in Devanagari or Tamil is as good a signal
// as a Latin one. Small on purpose; the learned model picks up the rest.
const NATIVE = {
  food: "खाना, नाश्ता, चाय नाश्ता, சாப்பாடு, உணவு, டிபன்",
  groceries: "दूध, सब्ज़ी, सब्जी, राशन, किराना, பால், காய்கறி, மளிகை",
  coffee: "चाय, कॉफ़ी, டீ, காபி",
  transport: "ऑटो, टैक्सी, மெட்ரோ, ஆட்டோ, பஸ்",
  fuel: "पेट्रोल, डीजल, பெட்ரோல்",
  rent: "किराया, बिजली, வாடகை, கரண்ட் பில்",
  health: "दवा, दवाई, மருந்து, டாக்டர்",
};

const norm = (s) => String(s ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\s]+/gu, " ").replace(/\s+/g, " ").trim();

const buildLexicon = () => {
  const map = new Map();
  const add = (kind, list) => { for (const raw of list.split(",")) { const p = norm(raw); if (p && !map.has(p)) map.set(p, kind); } };
  for (const [kind, list] of Object.entries(RAW)) add(kind, list);
  for (const [kind, list] of Object.entries(NATIVE)) add(kind, list);
  return map;
};
export const LEXICON = buildLexicon();
const MAX_WORDS = Math.max(...[...LEXICON.keys()].map(p => p.split(" ").length));
// Single words long enough to be worth a one-typo match ("swigy", "zomoto").
// Six letters and up only: at five, people's names start to collide ("james"
// is one letter from "games"), and a note often names a person.
const FUZZY_POOL = [...LEXICON.keys()].filter(p => !p.includes(" ") && p.length >= 6);

const withinOneEdit = (a, b) => {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
  }
  return edits + (la - i) + (lb - j) <= 1;
};

/**
 * Every lexicon hit in a note, longest phrase first, each word used at most
 * once. Returns [{ phrase, kind, fuzzy }] in reading order.
 */
export const lexiconMatches = (note) => {
  const words = norm(note).split(" ").filter(Boolean);
  if (!words.length) return [];
  const used = new Array(words.length).fill(false);
  const hits = [];
  for (let n = Math.min(MAX_WORDS, words.length); n >= 1; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      if (used.slice(i, i + n).some(Boolean)) continue;
      const phrase = words.slice(i, i + n).join(" ");
      let kind = LEXICON.get(phrase);
      // Simple plural: "dosas", "movies" are handled by listing; this catches
      // the rest ("pizzas", "tickets") without a stemmer.
      if (!kind && n === 1 && phrase.length > 3 && phrase.endsWith("s")) kind = LEXICON.get(phrase.slice(0, -1));
      if (kind) { hits.push({ phrase, kind, fuzzy: false, at: i }); for (let k = i; k < i + n; k++) used[k] = true; }
    }
  }
  // One-typo match, only for words nothing else claimed, and only against long
  // single-word entries so "auto" never fuzzes into "atto".
  words.forEach((w, i) => {
    if (used[i] || w.length < 5) return;
    const near = FUZZY_POOL.find(p => withinOneEdit(w, p));
    if (near) { hits.push({ phrase: near, kind: LEXICON.get(near), fuzzy: true, at: i }); used[i] = true; }
  });
  return hits.sort((a, b) => a.at - b.at).map(({ phrase, kind, fuzzy }) => ({ phrase, kind, fuzzy }));
};

const catNameKey = (c) => norm(c?.name);

/**
 * Map a kind onto the user's own categories. Same id first (the seed ids are
 * the kind names), then a category whose NAME matches the kind, then the
 * parent kind, and so on up. Returns a category id or null.
 */
export const resolveKind = (kind, categories = []) => {
  const live = (categories || []).filter(c => c && c.id && !UNLABELED_CATEGORY_IDS.has(c.id));
  const seen = new Set();
  let k = kind;
  while (k && !seen.has(k)) {
    seen.add(k);
    const def = KIND[k];
    const byId = live.find(c => c.id === k);
    if (byId) return byId.id;
    if (def) {
      const byName = live.find(c => { const n = catNameKey(c); return def.names.some(a => n === a || n.split(" ").includes(a) || (a.includes(" ") && n.includes(a))); });
      if (byName) return byName.id;
    }
    k = def?.parent || null;
  }
  return null;
};

/** The taxonomy kinds this user has no category of their own for. */
export const missingKinds = (categories = []) => TAXONOMY.filter(t => {
  const live = (categories || []).filter(c => c && c.id);
  return !live.some(c => c.id === t.kind) && !live.some(c => { const n = catNameKey(c); return t.names.some(a => n === a || n.split(" ").includes(a)); });
});

const ruleMatch = (note, rules = [], validIds) => {
  const kw = String(note ?? "").toLowerCase().trim();
  if (!kw) return null;
  return (rules || []).find(r => r && r.keyword && r.categoryId && (!validIds || validIds.has(r.categoryId)) && kw.includes(String(r.keyword).toLowerCase())) || null;
};

/**
 * The likeliest categories for an entry, best first, from the learned model's
 * note tokens and then its wallet / amount context. Used for the "Which
 * category?" chips, so it never returns Other and never repeats an id.
 */
export const rankCandidates = (model, { note, walletId, amount } = {}, { validCategoryIds, extra = [], limit = 3 } = {}) => {
  const ok = (id) => id && !UNLABELED_CATEGORY_IDS.has(id) && (!validCategoryIds || validCategoryIds.has(id));
  const score = {};
  const add = (row, scale) => { for (const [cat, w] of Object.entries(row || {})) if (ok(cat)) score[cat] = (score[cat] || 0) + w * scale; };
  if (model && model.tokens) {
    for (const t of modelTokenize(note)) add(model.tokens[t], 10);
    if (walletId) add(model.wallets?.[walletId], 1);
    const b = amountBucket(amount);
    if (b) add(model.buckets?.[b], 1);
  }
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const out = [];
  for (const id of [...extra, ...ranked]) { if (ok(id) && !out.includes(id)) out.push(id); if (out.length >= limit) break; }
  return out;
};

/**
 * Decide the category for a note. Never touches state; the Add form applies
 * the answer only while the category is still in auto mode.
 *
 * Returns { status, categoryId, source, why, candidates }:
 *   status "auto"  — sure: fill it in (source rule | learned | lexicon).
 *   status "ask"   — a note, but not sure: ask, offering `candidates`.
 *   status "empty" — no note yet: nothing to decide; `candidates` are the
 *                    likeliest picks from context, offered as one-tap chips.
 * `why` is a short human reason: the word that decided it.
 */
export const decideCategory = ({ note, categories = [], model = null, rules = [], walletId = null, amount = 0, recent = [] } = {}) => {
  const validIds = new Set((categories || []).map(c => c.id).filter(id => id && !UNLABELED_CATEGORY_IDS.has(id)));
  const ctx = { note, walletId, amount };
  const candidatesWith = (first = []) => rankCandidates(model, ctx, { validCategoryIds: validIds, extra: [...first, ...recent] });
  const text = String(note ?? "").trim();
  if (!text) return { status: "empty", categoryId: null, source: null, why: null, candidates: candidatesWith() };

  const rule = ruleMatch(text, rules, validIds);
  if (rule) return { status: "auto", categoryId: rule.categoryId, source: "rule", why: rule.keyword, candidates: [] };

  const p = predict(model, ctx, { validCategoryIds: validIds });
  const learnedNote = p && p.categoryId && p.source === "note" ? p : null;
  if (learnedNote && p.confidence >= CONFIDENT_ENOUGH) {
    return { status: "auto", categoryId: p.categoryId, source: "learned", why: p.why?.[0]?.token || null, candidates: [] };
  }

  // Lexicon: distinct categories the hits resolve to, in reading order.
  const hits = lexiconMatches(text).map(h => ({ ...h, categoryId: resolveKind(h.kind, categories) })).filter(h => h.categoryId && validIds.has(h.categoryId));
  const lexCats = [...new Set(hits.map(h => h.categoryId))];
  if (lexCats.length === 1) {
    // You have filed these words before, under something else, just not often
    // enough to be sure. That is YOUR evidence against a generic dictionary:
    // ask rather than overrule it.
    if (learnedNote && learnedNote.categoryId !== lexCats[0]) {
      return { status: "ask", categoryId: null, source: null, why: null, candidates: candidatesWith([learnedNote.categoryId, lexCats[0]]) };
    }
    const h = hits.find(x => x.categoryId === lexCats[0]);
    return { status: "auto", categoryId: lexCats[0], source: "lexicon", why: h.phrase, kind: h.kind, candidates: [] };
  }
  if (lexCats.length > 1) {
    // "dinner and petrol": two different things in one note. Ask, offering both.
    return { status: "ask", categoryId: null, source: null, why: null, candidates: candidatesWith([...(learnedNote ? [learnedNote.categoryId] : []), ...lexCats]) };
  }
  return { status: "ask", categoryId: null, source: null, why: null, candidates: candidatesWith(learnedNote ? [learnedNote.categoryId] : []) };
};

/**
 * The category actually saved, and what the model should learn from it.
 * mode: "auto" (the form's pick stands), "locked" (the user chose), "ask"/
 * "empty" (nobody chose — saved as Other, learned as nothing).
 * Returns { categoryId, wrongCategoryId }.
 */
export const resolveSave = ({ mode, categoryId, autoCategoryId = null, otherId = "other" }) => {
  if (mode === "locked" && categoryId) return { categoryId, wrongCategoryId: autoCategoryId && autoCategoryId !== categoryId ? autoCategoryId : null };
  if (mode === "auto" && categoryId) return { categoryId, wrongCategoryId: null };
  return { categoryId: otherId, wrongCategoryId: null };
};
