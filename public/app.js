(() => {
  'use strict';

  const DOMPurify = window.DOMPurify;
  const PURIFY_CONFIG = Object.freeze({
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_ATTR: ['target']
  });
  if (!DOMPurify || typeof DOMPurify.sanitize !== 'function') {
    throw new Error('HTML sanitizer unavailable.');
  }

  const STORAGE_KEY = 'billBasketState.v3';
  const MEDIA_DB = 'billBasketMedia.v3';
  const MEDIA_STORE = 'receiptImages';
  const RECEIPT_PLACEHOLDER_IMAGE = 'assets/receipt-placeholder.svg';
  const PDF_WORKER = 'assets/vendor/pdf.worker.min.js';
  const TESSERACT_WORKER = 'assets/vendor/tesseract/worker.min.js';
  const TESSERACT_CORE = 'assets/vendor/tesseract-core';
  const TESSERACT_LANG = 'assets/vendor/tessdata';
  const SYNC_ENDPOINT = '/api/sync';
  const MEDIA_ENDPOINT = '/api/media';
  const LEGACY_BASKET_IDS = Object.fromEntries([['YWx5c2U=', 'person-a'], ['c2ViYXM=', 'person-b']]);
  const syncRuntime = { revision: 0, ready: false, saving: false, dirty: false, saveTimer: null, pollTimer: null, user: null };
  const THEME_KEY = 'billBasketTheme.v1';
  const THEME_MODES = ['auto', 'light', 'dark'];
  const THEME_LABELS = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  const THEME_ICONS = { auto: '#i-auto-theme', light: '#i-sun', dark: '#i-moon' };
  const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  let themeMode = 'auto';
  const DEFAULT_MEMBERS = [
    { id: 'house', name: 'House', email: '', initial: 'H', color: '#2e8067', soft: '#e4f3ed', role: 'house' },
    { id: 'person-a', name: 'Person 1', email: '', initial: 'A', color: '#7468b8', soft: '#eeeafd', role: 'member' },
    { id: 'person-b', name: 'Person 2', email: '', initial: 'B', color: '#d5784d', soft: '#fbece4', role: 'member' }
  ];
  const MEMBER_PALETTE = [
    { color: '#2e8067', soft: '#e4f3ed' },
    { color: '#7468b8', soft: '#eeeafd' },
    { color: '#d5784d', soft: '#fbece4' },
    { color: '#3d70a5', soft: '#e8f1fa' },
    { color: '#a84f7b', soft: '#faeaf2' },
    { color: '#6a7c2d', soft: '#eff5da' }
  ];
  let BASKETS = DEFAULT_MEMBERS.map((member) => ({ ...member, label: member.name, description: member.role === 'house' ? 'Shared home items' : `${member.name}’s items` }));

  const RECURRING_CATEGORY_META = {
    housing: { label: 'Housing', icon: 'building' },
    internet: { label: 'Internet', icon: 'wifi' },
    utilities: { label: 'Utilities', icon: 'bolt' },
    parking: { label: 'Parking', icon: 'parking' },
    insurance: { label: 'Insurance', icon: 'lock' },
    subscription: { label: 'Subscription', icon: 'repeat' },
    other: { label: 'Other', icon: 'receipt' }
  };

  const RECURRING_TEMPLATES = [
    { key: 'rent', name: 'Rent', category: 'housing', icon: 'building', day: 1, subtitle: 'Monthly on the 1st' },
    { key: 'internet', name: 'Internet', category: 'internet', icon: 'wifi', day: 15, subtitle: 'Monthly on the 15th' },
    { key: 'pge', name: 'PG&E', category: 'utilities', icon: 'bolt', day: 20, subtitle: 'Monthly on the 20th' },
    { key: 'parking', name: 'Parking', category: 'parking', icon: 'parking', day: 5, subtitle: 'Monthly on the 5th' },
    { key: 'custom', name: 'Custom bill', category: 'other', icon: 'plus', day: 1, subtitle: 'Choose any schedule' }
  ];

  const FREQUENCY_LABELS = {
    weekly: 'Weekly',
    biweekly: 'Every 2 weeks',
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly'
  };

  const PRODUCT_IMAGES = {
    produce: 'assets/products/bananas.jpg',
    dairy: 'assets/products/milk.jpg',
    bakery: 'assets/products/bread.jpg',
    meat: 'assets/products/chicken.jpg',
    pantry: 'assets/products/pasta.jpg',
    coffee: 'assets/products/coffee.jpg',
    household: 'assets/products/detergent.jpg',
    snacks: 'assets/products/tomatoes.jpg',
    other: 'assets/products/tomatoes.jpg'
  };

  const CATEGORY_KEYWORDS = [
    { category: 'household', words: ['detergent', 'soap', 'cleaner', 'paper towel', 'toilet paper', 'tissue', 'trash bag', 'dish', 'laundry', 'sponge', 'shampoo', 'toothpaste', 'storage bag'] },
    { category: 'produce', words: ['banana', 'apple', 'tomato', 'lettuce', 'spinach', 'avocado', 'onion', 'potato', 'carrot', 'berry', 'berries', 'orange', 'lemon', 'lime', 'pepper', 'broccoli', 'cucumber', 'fruit', 'vegetable'] },
    { category: 'dairy', words: ['milk', 'egg', 'butter', 'cheese', 'yogurt', 'cream', 'oat milk', 'almond milk'] },
    { category: 'bakery', words: ['bread', 'bagel', 'croissant', 'tortilla', 'bun', 'roll', 'sourdough', 'muffin'] },
    { category: 'meat', words: ['chicken', 'beef', 'pork', 'turkey', 'salmon', 'fish', 'shrimp', 'bacon', 'sausage'] },
    { category: 'coffee', words: ['coffee', 'espresso', 'cold brew', 'tea'] },
    { category: 'pantry', words: ['pasta', 'rice', 'bean', 'sauce', 'oil', 'flour', 'sugar', 'cereal', 'soup', 'noodle', 'snack'] }
  ];

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  const appMain = $('.main-content');
  const toastRegion = $('#toast-region');
  let state;
  let editingItemId = null;
  let editingReceiptId = null;
  let itemDraft = null;
  let editingRecurringId = null;
  let recurringDraft = null;
  let mediaDbPromise = null;
  let paddleOcrPromise = null;
  let reminderBasketId = null;
  let reminderReceiptId = null;
  let reminderChargeId = null;
  let reminderOccurrenceDate = null;
  let reminderScheduleId = null;
  let reminderMode = 'nudge';
  let peopleDraft = null;
  let autoSendingReminders = false;
  let deferredInstallPrompt = null;

  function uid(prefix = 'id') {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `${prefix}-${window.crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function safeCssColor(value, fallback = '#60736b') {
    const color = String(value || '').trim();
    return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
  }

  function normalizeEntityId(value, prefix = 'id') {
    const token = String(value || '')
      .trim()
      .replace(/[^a-z0-9_-]+/gi, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80);
    return token || uid(prefix);
  }

  function safeMemberInitial(value, fallback = '?') {
    const initial = String(value || '').trim().charAt(0).toUpperCase();
    return /^[A-Z0-9]$/u.test(initial) ? initial : fallback;
  }

  function formatCurrency(value) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Number(value) || 0);
  }

  function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function localISO(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function parseLocalDate(iso) {
    if (!iso) return new Date();
    const [year, month, day] = String(iso).split('-').map(Number);
    return new Date(year, Math.max(0, (month || 1) - 1), day || 1, 12, 0, 0);
  }

  function addDays(date, amount) {
    const next = new Date(date);
    next.setDate(next.getDate() + amount);
    return next;
  }

  function dateDaysAgo(amount) {
    return localISO(addDays(new Date(), -amount));
  }

  function formatDateLong(iso, options = {}) {
    return new Intl.DateTimeFormat('en-US', {
      weekday: options.weekday || 'long',
      month: 'long',
      day: 'numeric',
      ...(options.year ? { year: 'numeric' } : {})
    }).format(parseLocalDate(iso));
  }

  function formatDateShort(iso) {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(parseLocalDate(iso));
  }

  function formatMonth(iso) {
    return new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric'
    }).format(parseLocalDate(iso));
  }

  function monthStartISO(iso = localISO()) {
    const date = parseLocalDate(iso);
    return localISO(new Date(date.getFullYear(), date.getMonth(), 1, 12));
  }

  function monthEndISO(iso = localISO()) {
    const date = parseLocalDate(iso);
    return localISO(new Date(date.getFullYear(), date.getMonth() + 1, 0, 12));
  }

  function daysInMonth(year, zeroBasedMonth) {
    return new Date(year, zeroBasedMonth + 1, 0, 12).getDate();
  }

  function recurringOccurrenceDate(charge, index) {
    const first = parseLocalDate(charge.firstDueDate || charge.startDate || localISO());
    const frequency = charge.frequency || 'monthly';
    if (frequency === 'weekly') return addDays(first, index * 7);
    if (frequency === 'biweekly') return addDays(first, index * 14);
    const monthSteps = frequency === 'quarterly' ? 3 : frequency === 'yearly' ? 12 : 1;
    const target = new Date(first.getFullYear(), first.getMonth() + index * monthSteps, 1, 12);
    const day = Math.min(first.getDate(), daysInMonth(target.getFullYear(), target.getMonth()));
    target.setDate(day);
    return target;
  }

  function recurringOccurrencesBetween(charge, rangeStartISO, rangeEndISO) {
    if (!charge || charge.active === false || !charge.firstDueDate) return [];
    const rangeStart = parseLocalDate(rangeStartISO);
    const rangeEnd = parseLocalDate(rangeEndISO);
    const endDate = charge.endDate ? parseLocalDate(charge.endDate) : null;
    const hardEnd = endDate && endDate < rangeEnd ? endDate : rangeEnd;
    const occurrences = [];
    for (let index = 0; index < 1000; index += 1) {
      const date = recurringOccurrenceDate(charge, index);
      if (date > hardEnd) break;
      if (date >= rangeStart) occurrences.push({ charge, date: localISO(date) });
    }
    return occurrences;
  }

  function getRecurringOccurrences(rangeStartISO, rangeEndISO) {
    return (state.recurringCharges || []).flatMap((charge) => recurringOccurrencesBetween(charge, rangeStartISO, rangeEndISO));
  }

  function nextRecurringDate(charge, fromISO = localISO()) {
    if (!charge || charge.active === false) return '';
    const from = parseLocalDate(fromISO);
    const endDate = charge.endDate ? parseLocalDate(charge.endDate) : null;
    for (let index = 0; index < 1000; index += 1) {
      const date = recurringOccurrenceDate(charge, index);
      if (endDate && date > endDate) return '';
      if (date >= from) return localISO(date);
    }
    return '';
  }

  function recurringMonthlyFactor(frequency) {
    return { weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 }[frequency] || 1;
  }

  function recurringCategory(category) {
    return RECURRING_CATEGORY_META[category] || RECURRING_CATEGORY_META.other;
  }

  function recurringCategoryIcon(category, large = false) {
    const meta = recurringCategory(category);
    return `<span class="recurring-category-icon category-${escapeHtml(category || 'other')} ${large ? 'large' : ''}">${icon(meta.icon)}</span>`;
  }

  function basketLabel(basketId) {
    return BASKETS.find((basket) => basket.id === basketId)?.label || 'House';
  }

  function normalizeTitleCase(value) {
    const lower = String(value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/\b0z\b/g, 'oz')
      .trim();
    return lower
      .replace(/(^|[\s'’\-])([a-z])/g, (_, prefix, letter) => `${prefix}${letter.toUpperCase()}`)
      .replace(/(['’])S\b/g, '$1s');
  }

  function findCategory(name) {
    const source = String(name || '').toLowerCase();
    for (const group of CATEGORY_KEYWORDS) {
      if (group.words.some((word) => source.includes(word))) return group.category;
    }
    return 'other';
  }

  function productImage(name) {
    const source = String(name || '').toLowerCase();
    if (source.includes('banana')) return 'assets/products/bananas.jpg';
    if (source.includes('milk') || source.includes('yogurt') || source.includes('cream')) return 'assets/products/milk.jpg';
    if (source.includes('egg')) return 'assets/products/eggs.jpg';
    if (source.includes('bread') || source.includes('sourdough') || source.includes('bagel')) return 'assets/products/bread.jpg';
    if (source.includes('coffee') || source.includes('espresso')) return 'assets/products/coffee.jpg';
    if (source.includes('tomato')) return 'assets/products/tomatoes.jpg';
    if (source.includes('chicken') || source.includes('beef') || source.includes('pork') || source.includes('salmon')) return 'assets/products/chicken.jpg';
    if (source.includes('pasta') || source.includes('noodle') || source.includes('rice')) return 'assets/products/pasta.jpg';
    if (source.includes('soap') || source.includes('detergent') || source.includes('cleaner') || source.includes('paper')) return 'assets/products/detergent.jpg';
    return PRODUCT_IMAGES[findCategory(source)] || PRODUCT_IMAGES.other;
  }

  function categoryLabel(category) {
    const labels = {
      produce: 'Produce',
      dairy: 'Dairy',
      bakery: 'Bakery',
      meat: 'Protein',
      pantry: 'Pantry',
      coffee: 'Coffee & tea',
      household: 'Household',
      snacks: 'Snacks',
      other: 'Other'
    };
    return labels[category] || 'Other';
  }

  function makeItem(name, price, assignedTo = '', confirmed = false, category = null) {
    const safeCategory = category || findCategory(name);
    return {
      id: uid('item'),
      name,
      price: roundMoney(price),
      qty: 1,
      category: safeCategory,
      image: productImage(name),
      assignedTo,
      confirmed,
      confidence: 96,
      source: 'sample'
    };
  }

  function seedState() {
    const today = localISO();
    return {
      version: 2,
      view: 'dashboard',
      activeReceiptId: null,
      selectedDate: today,
      calendarMonth: monthStartISO(today),
      recurringCharges: [],
      members: DEFAULT_MEMBERS.map((member) => ({ ...member })),
      contactEmails: { 'person-a': '', 'person-b': '' },
      reminderSchedules: [],
      emailSettings: { serviceId: '', templateId: '', publicKey: '', fromName: 'Bill Basket', autoSend: true },
      receipts: []
    };
  }

  function normalizeBasketId(value) {
    const mapped = LEGACY_BASKET_IDS[String(value || '')] || String(value || '');
    const token = mapped.trim().replace(/[^a-z0-9_-]+/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
    return token || '';
  }

  function normalizePaymentStatus(value) {
    return {
      house: value?.house === 'paid' ? 'paid' : 'pending',
      ...Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).map(([id, status]) => [
        normalizeBasketId(id),
        status === 'paid' ? 'paid' : 'pending'
      ]))
    };
  }

  function normalizeReceipt(receipt) {
    const items = (Array.isArray(receipt?.items) ? receipt.items : []).slice(0, 500).map((item) => ({
      ...item,
      id: normalizeEntityId(item?.id, 'item'),
      name: String(item?.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 240),
      price: roundMoney(Math.max(0, Number(item?.price) || 0)),
      qty: Math.max(1, Math.min(999, Number(item?.qty) || 1)),
      assignedTo: normalizeBasketId(item?.assignedTo),
      confirmed: Boolean(item?.confirmed)
    }));
    return {
      ...receipt,
      id: normalizeEntityId(receipt?.id, 'receipt'),
      merchant: String(receipt?.merchant || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(receipt?.date || '')) ? receipt.date : localISO(),
      status: receipt?.status === 'complete' ? 'complete' : 'review',
      total: roundMoney(Math.max(0, Number(receipt?.total) || 0)),
      items,
      paymentStatus: normalizePaymentStatus(receipt?.paymentStatus)
    };
  }

  function normalizeRecurringCharge(charge) {
    const frequencies = new Set(Object.keys(FREQUENCY_LABELS));
    const categories = new Set(Object.keys(RECURRING_CATEGORY_META));
    return {
      ...charge,
      id: normalizeEntityId(charge?.id, 'recurring'),
      name: String(charge?.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120),
      amount: roundMoney(Math.max(0, Number(charge?.amount) || 0)),
      basketId: normalizeBasketId(charge?.basketId) || 'house',
      category: categories.has(charge?.category) ? charge.category : 'other',
      frequency: frequencies.has(charge?.frequency) ? charge.frequency : 'monthly',
      firstDueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(charge?.firstDueDate || '')) ? charge.firstDueDate : localISO(),
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(String(charge?.endDate || '')) ? charge.endDate : '',
      note: String(charge?.note || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500),
      active: charge?.active !== false,
      paidDates: Array.isArray(charge?.paidDates)
        ? charge.paidDates.filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date))).slice(0, 1000)
        : []
    };
  }

  function normalizeReminderSchedule(schedule) {
    return {
      ...schedule,
      id: normalizeEntityId(schedule?.id, 'reminder'),
      personId: normalizeBasketId(schedule?.personId),
      email: String(schedule?.email || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160),
      dayOfMonth: Math.max(1, Math.min(31, Number(schedule?.dayOfMonth) || 1)),
      active: schedule?.active !== false,
      lastSendError: String(schedule?.lastSendError || '').slice(0, 500)
    };
  }

  function normalizeMembers(members) {
    const source = Array.isArray(members) && members.length ? members : DEFAULT_MEMBERS;
    const seen = new Set();
    const normalized = source.slice(0, 6).map((member, index) => {
      const fallback = DEFAULT_MEMBERS.find((entry) => entry.id === member.id) || {};
      const palette = MEMBER_PALETTE[index % MEMBER_PALETTE.length];
      const name = String(member.name || fallback.name || `Person ${index + 1}`).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 64) || `Person ${index + 1}`;
      return {
        ...fallback,
        ...member,
        id: normalizeBasketId(member.id || uid('member')) || uid('member'),
        name,
        label: name,
        email: String(member.email || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160),
        initial: safeMemberInitial(member.initial || fallback.initial || name),
        color: safeCssColor(member.color, safeCssColor(fallback.color, palette.color)),
        soft: safeCssColor(member.soft, safeCssColor(fallback.soft, palette.soft)),
        role: index === 0 ? 'house' : 'member',
        description: index === 0 ? 'Shared home items' : `${name}’s items`
      };
    }).filter((member) => {
      if (seen.has(member.id)) return false;
      seen.add(member.id);
      return true;
    });
    if (!normalized.some((member) => member.id === 'house')) {
      const house = normalized[0];
      if (house) {
        house.id = 'house';
        house.role = 'house';
        house.description = 'Shared home items';
      }
    }
    return normalized;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return seedState();
      const loaded = JSON.parse(raw);
      if (!loaded || !Array.isArray(loaded.receipts)) return seedState();
      loaded.version = 2;
      loaded.view = ['dashboard', 'calendar', 'recurring', 'receipts'].includes(loaded.view) ? loaded.view : 'dashboard';
      loaded.calendarMonth = loaded.calendarMonth || monthStartISO();
      loaded.selectedDate = loaded.selectedDate || localISO();
      loaded.recurringCharges = Array.isArray(loaded.recurringCharges)
        ? loaded.recurringCharges.map(normalizeRecurringCharge)
        : [];
      loaded.reminderSchedules = Array.isArray(loaded.reminderSchedules)
        ? loaded.reminderSchedules.map(normalizeReminderSchedule)
        : [];
      loaded.emailSettings = loaded.emailSettings && typeof loaded.emailSettings === 'object'
        ? { serviceId: '', templateId: '', publicKey: '', fromName: 'Bill Basket', autoSend: true, ...loaded.emailSettings }
        : { serviceId: '', templateId: '', publicKey: '', fromName: 'Bill Basket', autoSend: true };
      loaded.members = normalizeMembers(loaded.members);
      const memberEmails = Object.fromEntries(loaded.members.filter((member) => member.email).map((member) => [member.id, member.email]));
      const legacyContactEmails = Object.fromEntries(Object.entries(loaded.contactEmails || {}).map(([id, email]) => [normalizeBasketId(id), email]));
      loaded.contactEmails = { ...legacyContactEmails, ...memberEmails };
      loaded.receipts = loaded.receipts
        .filter((receipt) => receipt && !String(receipt.id || '').startsWith('sample-'))
        .map(normalizeReceipt)
        .filter((receipt) => receipt.id);
      loaded.activeReceiptId = loaded.activeReceiptId ? normalizeEntityId(loaded.activeReceiptId, 'receipt') : null;
      if (!loaded.receipts.some((receipt) => receipt.id === loaded.activeReceiptId)) {
        loaded.activeReceiptId = null;
      }
      if (!loaded.receipts.length) loaded.view = 'dashboard';
      return loaded;
    } catch (error) {
      console.warn('Could not load saved state', error);
      return seedState();
    }
  }

  function persistState(options = {}) {
    try {
      const sanitized = {
        version: 1,
        view: state.view,
        activeReceiptId: state.activeReceiptId,
        selectedDate: state.selectedDate,
        calendarMonth: state.calendarMonth,
        recurringCharges: state.recurringCharges || [],
        reminderSchedules: state.reminderSchedules || [],
        emailSettings: state.emailSettings || { serviceId: '', templateId: '', publicKey: '', fromName: 'Bill Basket', autoSend: true },
        members: state.members || DEFAULT_MEMBERS,
        contactEmails: state.contactEmails || {},
        receipts: state.receipts.map((receipt) => {
          const { imageUrl, ...rest } = receipt;
          return rest;
        })
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      if (options.remote !== false) queueSharedSave();
    } catch (error) {
      console.warn('Could not save state', error);
      toast('This browser is low on storage. Try removing an old receipt.', 'error');
    }
  }

  function sharedSnapshot() {
    return {
      recurringCharges: state.recurringCharges || [],
      reminderSchedules: state.reminderSchedules || [],
      members: state.members || DEFAULT_MEMBERS,
      contactEmails: state.contactEmails || {},
      receipts: (state.receipts || []).map((receipt) => {
        const { imageUrl, sampleImage, ...rest } = receipt;
        return rest;
      })
    };
  }

  function hasSharedData(shared) {
    if (!shared) return false;
    const genericNames = new Set(['House', 'Person 1', 'Person 2']);
    const customizedMembers = (shared.members || []).some((member) => member?.name && !genericNames.has(member.name));
    return Boolean((shared.receipts || []).length || (shared.recurringCharges || []).length || customizedMembers);
  }

  function applySharedState(shared) {
    const source = shared || {};
    state.recurringCharges = Array.isArray(source.recurringCharges) ? source.recurringCharges.map(normalizeRecurringCharge) : [];
    state.reminderSchedules = Array.isArray(source.reminderSchedules) ? source.reminderSchedules.map(normalizeReminderSchedule) : [];
    state.members = normalizeMembers(source.members);
    state.contactEmails = source.contactEmails && typeof source.contactEmails === 'object' ? source.contactEmails : {};
    state.receipts = (Array.isArray(source.receipts) ? source.receipts : []).map(normalizeReceipt);
    BASKETS = state.members.map((member, index) => ({ ...member, label: member.name, description: index === 0 || member.role === 'house' ? 'Shared home items' : `${member.name}’s items` }));
    persistState({ remote: false });
  }

  function resolvedTheme(mode) {
    return mode === 'auto' ? (themeMedia.matches ? 'dark' : 'light') : mode;
  }

  function updateThemeUi() {
    const resolved = resolvedTheme(themeMode);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themeMode = themeMode;
    document.documentElement.style.colorScheme = resolved;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute('content', resolved === 'dark' ? '#0b1511' : '#123c31');
    });
    const button = $('#theme-toggle');
    if (button) {
      const next = THEME_MODES[(THEME_MODES.indexOf(themeMode) + 1) % THEME_MODES.length];
      button.querySelector('use')?.setAttribute('href', THEME_ICONS[themeMode]);
      const label = button.querySelector('.theme-toggle-label');
      if (label) label.textContent = THEME_LABELS[themeMode];
      button.title = `Theme: ${THEME_LABELS[themeMode]}`;
      button.setAttribute('aria-label', `Theme: ${THEME_LABELS[themeMode]}. Switch to ${THEME_LABELS[next]} mode.`);
    }
  }

  function applyTheme(mode, options = {}) {
    themeMode = THEME_MODES.includes(mode) ? mode : 'auto';
    updateThemeUi();
    if (options.persist !== false) {
      try { localStorage.setItem(THEME_KEY, themeMode); } catch {}
    }
    if (options.announce) toast(`Theme set to ${THEME_LABELS[themeMode]}.`, 'success');
  }

  function cycleTheme() {
    const next = THEME_MODES[(THEME_MODES.indexOf(themeMode) + 1) % THEME_MODES.length];
    applyTheme(next, { announce: true });
  }

  function initTheme() {
    let saved = 'auto';
    try {
      const stored = localStorage.getItem(THEME_KEY);
      if (THEME_MODES.includes(stored)) saved = stored;
    } catch {}
    applyTheme(saved, { persist: false });
    const handleSystemTheme = () => {
      if (themeMode === 'auto') updateThemeUi();
    };
    if (typeof themeMedia.addEventListener === 'function') themeMedia.addEventListener('change', handleSystemTheme);
    else themeMedia.addListener?.(handleSystemTheme);
  }

  function setSyncStatus(label, status = 'synced', title = '') {
    const el = $('#sync-status');
    if (!el) return;
    el.textContent = label;
    el.dataset.state = status;
    el.title = title;
  }

  async function requestSharedState(since = 0) {
    const response = await fetch(`${SYNC_ENDPOINT}${since ? `?since=${encodeURIComponent(since)}` : ''}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (response.status === 401) throw new Error('Sign in required.');
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'Could not reach household sync.');
    return payload;
  }

  async function pullSharedState(force = false) {
    if (!syncRuntime.ready || syncRuntime.saving || (!force && (syncRuntime.dirty || document.hidden || state.ocr))) return;
    try {
      const payload = await requestSharedState(syncRuntime.revision);
      if (payload.unchanged) return;
      syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
      syncRuntime.user = payload.user || syncRuntime.user;
      applySharedState(payload.state);
      renderAll();
      hydrateReceiptImages();
    } catch (error) {
      setSyncStatus('Offline — using saved copy', 'offline', error.message || '');
    }
  }

  async function pushSharedState() {
    if (!syncRuntime.ready || syncRuntime.saving) return;
    clearTimeout(syncRuntime.saveTimer);
    syncRuntime.saving = true;
    syncRuntime.dirty = false;
    setSyncStatus('Saving…', 'saving');
    try {
      const response = await fetch(SYNC_ENDPOINT, {
        method: 'PUT',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ baseRevision: syncRuntime.revision, state: sharedSnapshot() })
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 409) {
        syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
        applySharedState(payload.state);
        renderAll();
        hydrateReceiptImages();
        setSyncStatus('Updated from another phone', 'synced');
        toast('Another phone changed the household workspace. The latest shared version was loaded.', 'error');
        return;
      }
      if (!response.ok) throw new Error(payload.error || 'Could not save shared changes.');
      syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
      syncRuntime.user = payload.user || syncRuntime.user;
      setSyncStatus('Synced', 'synced');
    } catch (error) {
      syncRuntime.dirty = true;
      setSyncStatus('Offline — changes saved here', 'offline', error.message || '');
    } finally {
      syncRuntime.saving = false;
      if (syncRuntime.dirty && navigator.onLine) {
        clearTimeout(syncRuntime.saveTimer);
        syncRuntime.saveTimer = setTimeout(pushSharedState, 1200);
      }
    }
  }

  function queueSharedSave(delay = 450) {
    if (!syncRuntime.ready) return;
    syncRuntime.dirty = true;
    setSyncStatus('Saving…', 'saving');
    clearTimeout(syncRuntime.saveTimer);
    syncRuntime.saveTimer = setTimeout(pushSharedState, delay);
  }

  async function initializeSharedSync() {
    setSyncStatus('Connecting…', 'connecting');
    try {
      const payload = await requestSharedState();
      syncRuntime.revision = Number(payload.revision) || 1;
      syncRuntime.user = payload.user || null;
      const localShared = sharedSnapshot();
      if (hasSharedData(payload.state)) {
        applySharedState(payload.state);
        renderAll();
        hydrateReceiptImages();
      } else if (hasSharedData(localShared)) {
        syncRuntime.ready = true;
        await pushSharedState();
      } else {
        applySharedState(payload.state);
        renderAll();
      }
      syncRuntime.ready = true;
      setSyncStatus('Synced', 'synced');
      clearInterval(syncRuntime.pollTimer);
      syncRuntime.pollTimer = setInterval(() => pullSharedState(), 5000);
    } catch (error) {
      setSyncStatus('Offline — using saved copy', 'offline', error.message || '');
    }
  }

  async function uploadReceiptImage(key, dataUrl) {
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const response = await fetch(`${MEDIA_ENDPOINT}/${encodeURIComponent(key)}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': blob.type || 'image/jpeg' },
        body: blob
      });
      if (!response.ok) throw new Error('Receipt photo upload failed.');
    } catch (error) {
      console.warn('Could not sync receipt photo', error);
      toast('Receipt synced, but its photo is still only on this phone. Keep this tab online and try again.', 'error');
    }
  }

  async function downloadReceiptImage(key) {
    try {
      const response = await fetch(`${MEDIA_ENDPOINT}/${encodeURIComponent(key)}`, {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!response.ok) return '';
      const blob = await response.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      console.warn('Could not download receipt photo', error);
      return '';
    }
  }

  function openMediaDb() {
    if (mediaDbPromise) return mediaDbPromise;
    mediaDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(MEDIA_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return mediaDbPromise;
  }

  async function saveReceiptImage(key, dataUrl) {
    try {
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      const db = await openMediaDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE, 'readwrite');
        tx.objectStore(MEDIA_STORE).put(blob, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (error) {
      console.warn('Could not cache receipt image', error);
    }
  }

  async function loadReceiptImage(key) {
    try {
      const db = await openMediaDb();
      const blob = await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE, 'readonly');
        const request = tx.objectStore(MEDIA_STORE).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!blob) return '';
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      console.warn('Could not load receipt image', error);
      return '';
    }
  }

  async function hydrateReceiptImages() {
    let changed = false;
    for (const receipt of state.receipts) {
      if (!receipt.imageUrl && receipt.imageKey) {
        let image = await loadReceiptImage(receipt.imageKey);
        if (!image) {
          image = await downloadReceiptImage(receipt.imageKey);
          if (image) await saveReceiptImage(receipt.imageKey, image);
        }
        if (image) {
          receipt.imageUrl = image;
          changed = true;
        }
      }
      if (!receipt.imageUrl && receipt.sampleImage) {
        receipt.imageUrl = receipt.sampleImage;
        changed = true;
      }
    }
    if (changed) renderAll();
  }

  function getReceipt(id = state.activeReceiptId) {
    return state.receipts.find((receipt) => receipt.id === id) || null;
  }

  function safeImageSrc(value, fallback) {
    const source = String(value || '');
    if (/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(source)) return source;
    if (/^assets\/[a-z0-9._/-]+$/i.test(source) && !source.includes('..')) return source;
    return fallback;
  }

  function receiptImage(receipt) {
    return safeImageSrc(receipt?.imageUrl || receipt?.sampleImage, RECEIPT_PLACEHOLDER_IMAGE);
  }

  function receiptSubtotal(receipt) {
    return roundMoney((receipt.items || []).reduce((sum, item) => sum + Number(item.price || 0), 0));
  }

  function receiptIsReady(receipt) {
    return Boolean(receipt?.items?.length) && receipt.items.every((item) => item.assignedTo);
  }

  function receiptStatus(receipt) {
    if (receipt.status === 'complete') return 'complete';
    return receiptIsReady(receipt) ? 'ready' : 'review';
  }

  function statusLabel(receipt) {
    const status = receiptStatus(receipt);
    if (status === 'complete') return 'Completed';
    if (status === 'ready') return 'Ready to finalize';
    return 'Needs review';
  }

  function calculateReceipt(receipt) {
    const itemSubtotal = receiptSubtotal(receipt);
    const receiptTotal = Number(receipt.total) || itemSubtotal;
    const extras = Math.max(0, roundMoney(receiptTotal - itemSubtotal));
    const results = {};
    for (const basket of BASKETS) {
      const items = (receipt.items || []).filter((item) => item.assignedTo === basket.id);
      const itemTotal = roundMoney(items.reduce((sum, item) => sum + Number(item.price || 0), 0));
      const taxShare = itemSubtotal > 0 ? roundMoney(extras * (itemTotal / itemSubtotal)) : 0;
      results[basket.id] = {
        items,
        itemTotal,
        taxShare,
        total: roundMoney(itemTotal + taxShare),
        confirmed: items.filter((item) => item.confirmed).length
      };
    }
    const unassigned = (receipt.items || []).filter((item) => !item.assignedTo);
    const unassignedTotal = roundMoney(unassigned.reduce((sum, item) => sum + Number(item.price || 0), 0));
    return {
      itemSubtotal,
      receiptTotal,
      extras,
      baskets: results,
      unassigned,
      unassignedTotal,
      assignedCount: (receipt.items || []).length - unassigned.length,
      confirmedCount: (receipt.items || []).filter((item) => item.confirmed).length,
      itemCount: (receipt.items || []).length
    };
  }

  function defaultPaymentStatus() {
    return Object.fromEntries(BASKETS.map((basket) => [basket.id, 'pending']));
  }

  function paymentStatusFor(receipt, basketId) {
    return receipt?.paymentStatus?.[basketId] === 'paid' ? 'paid' : 'pending';
  }

  function recurringOccurrencePaid(charge, date) {
    return Array.isArray(charge?.paidDates) && charge.paidDates.includes(date);
  }

  function toggleRecurringOccurrencePayment(chargeId, date) {
    const charge = (state.recurringCharges || []).find((entry) => entry.id === chargeId);
    if (!charge || !date) return;
    charge.paidDates = Array.isArray(charge.paidDates) ? charge.paidDates : [];
    const paid = charge.paidDates.includes(date);
    charge.paidDates = paid ? charge.paidDates.filter((entry) => entry !== date) : [...charge.paidDates, date];
    persistState();
    renderAll();
    toast(`${charge.name} marked ${paid ? 'pending' : 'paid'}.`, 'success');
  }

  function togglePaymentStatus(receiptId, basketId) {
    const receipt = getReceipt(receiptId);
    if (!receipt || basketId === 'house' || !BASKETS.some((basket) => basket.id === basketId)) return;
    receipt.paymentStatus = { ...defaultPaymentStatus(), ...(receipt.paymentStatus || {}) };
    const next = receipt.paymentStatus[basketId] === 'paid' ? 'pending' : 'paid';
    receipt.paymentStatus[basketId] = next;
    persistState();
    renderAll();
    toast(`${basketLabel(basketId)} marked ${next}.`, 'success');
  }

  function monthlyPendingFor(personId) {
    const pending = { receipts: 0, recurring: 0, total: 0, lines: [] };
    state.receipts.forEach((receipt) => {
      const calc = calculateReceipt(receipt);
      const share = calc.baskets[personId];
      if (!share || !share.items.length || paymentStatusFor(receipt, personId) === 'paid') return;
      pending.receipts += 1;
      pending.total += share.total;
      pending.lines.push(`${receipt.merchant || 'Receipt'} (${formatDateShort(receipt.date || localISO())}): ${formatCurrency(share.total)}`);
    });
    getRecurringOccurrences(monthStartISO(), monthEndISO()).forEach((occurrence) => {
      if (occurrence.charge.basketId !== personId || recurringOccurrencePaid(occurrence.charge, occurrence.date)) return;
      pending.recurring += 1;
      pending.total += Number(occurrence.charge.amount || 0);
      pending.lines.push(`${occurrence.charge.name} due ${formatDateShort(occurrence.date)}: ${formatCurrency(occurrence.charge.amount)}`);
    });
    pending.total = roundMoney(pending.total);
    return pending;
  }

  function reminderScheduleFor(personId) {
    return (state.reminderSchedules || []).find((schedule) => schedule.personId === personId) || null;
  }

  function nextReminderScheduleDate(schedule) {
    const today = parseLocalDate(localISO());
    const thisMonth = new Date(today.getFullYear(), today.getMonth(), Math.min(schedule.dayOfMonth, daysInMonth(today.getFullYear(), today.getMonth())), 12);
    if (localISO(thisMonth) >= localISO(today)) return localISO(thisMonth);
    const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1, 12);
    return localISO(new Date(nextMonth.getFullYear(), nextMonth.getMonth(), Math.min(schedule.dayOfMonth, daysInMonth(nextMonth.getFullYear(), nextMonth.getMonth())), 12));
  }

  function emailSenderConfigured() {
    const settings = state.emailSettings || {};
    return Boolean(settings.serviceId && settings.templateId && settings.publicKey);
  }

  function openEmailSettings() {
    const settings = state.emailSettings || {};
    $('#email-service-input').value = settings.serviceId || '';
    $('#email-template-input').value = settings.templateId || '';
    $('#email-public-key-input').value = settings.publicKey || '';
    $('#email-from-name-input').value = settings.fromName || 'Bill Basket';
    $('#email-auto-send-input').checked = settings.autoSend !== false;
    const modal = $('#email-settings-modal');
    if (!modal.open) modal.showModal();
  }

  function closeEmailSettings() {
    const modal = $('#email-settings-modal');
    if (modal.open) modal.close();
  }

  function saveEmailSettings() {
    const settings = {
      serviceId: $('#email-service-input').value.trim(),
      templateId: $('#email-template-input').value.trim(),
      publicKey: $('#email-public-key-input').value.trim(),
      fromName: $('#email-from-name-input').value.trim() || 'Bill Basket',
      autoSend: $('#email-auto-send-input').checked
    };
    if (!settings.serviceId || !settings.templateId || !settings.publicKey) {
      toast('Enter the EmailJS service ID, template ID, and public key.', 'error');
      return;
    }
    state.emailSettings = settings;
    persistState();
    closeEmailSettings();
    renderMonthlyReminders();
    toast('Email sender connected. Due monthly reminders can now send directly.', 'success');
    maybeAutoSendMonthlyReminders();
  }

  function clearEmailSettings() {
    state.emailSettings = { serviceId: '', templateId: '', publicKey: '', fromName: 'Bill Basket', autoSend: true };
    persistState();
    openEmailSettings();
    renderMonthlyReminders();
    toast('Email sender disconnected.', 'success');
  }

  async function sendEmailThroughProvider(toEmail, toName, subject, message) {
    if (!emailSenderConfigured()) throw new Error('Connect an email sender first.');
    if (!window.emailjs?.send) throw new Error('Email sender library did not load.');
    const params = {
      to_email: toEmail,
      to_name: toName,
      subject,
      message,
      from_name: state.emailSettings.fromName || 'Bill Basket'
    };
    const sendPromise = window.emailjs.send(
      state.emailSettings.serviceId,
      state.emailSettings.templateId,
      params,
      { publicKey: state.emailSettings.publicKey }
    );
    const timeoutPromise = new Promise((_, reject) => {
      window.setTimeout(() => reject(new Error('Email provider timed out after 20 seconds.')), 20000);
    });
    return Promise.race([sendPromise, timeoutPromise]);
  }

  async function maybeAutoSendMonthlyReminders() {
    if (autoSendingReminders || !emailSenderConfigured() || state.emailSettings?.autoSend === false) return;
    autoSendingReminders = true;
    try {
      const currentMonth = monthStartISO();
      const todayDay = parseLocalDate(localISO()).getDate();
      const dueSchedules = (state.reminderSchedules || []).filter((schedule) => (
        schedule.active !== false &&
        schedule.dayOfMonth <= todayDay &&
        schedule.lastSentMonth !== currentMonth
      ));
      for (const schedule of dueSchedules) {
        const pending = monthlyPendingFor(schedule.personId);
        if (!pending.total || !schedule.email) continue;
        const draft = monthlyReminderDraft(schedule.personId, schedule.id);
        try {
          await sendEmailThroughProvider(schedule.email, basketLabel(schedule.personId), draft.subject, draft.message);
          schedule.lastSentMonth = currentMonth;
          schedule.lastSentAt = new Date().toISOString();
          schedule.lastSendError = '';
          persistState();
          toast(`Monthly reminder sent automatically to ${basketLabel(schedule.personId)}.`, 'success');
        } catch (error) {
          schedule.lastSendError = error?.text || error?.message || 'Email delivery failed';
          persistState();
          toast(`Could not auto-send ${basketLabel(schedule.personId)}’s reminder: ${schedule.lastSendError}`, 'error');
        }
      }
      renderMonthlyReminders();
    } finally {
      autoSendingReminders = false;
    }
  }

  function syncReminderScheduleControls(personId) {
    const schedule = reminderScheduleFor(personId);
    const checkbox = $('#reminder-repeat-monthly');
    const daySelect = $('#reminder-day-input');
    if (checkbox) checkbox.checked = Boolean(schedule?.active);
    if (daySelect) daySelect.value = String(schedule?.dayOfMonth || Math.min(28, parseLocalDate(localISO()).getDate()));
  }

  function monthlyReminderDraft(personId, scheduleId = null) {
    const schedule = (state.reminderSchedules || []).find((entry) => entry.id === scheduleId) || reminderScheduleFor(personId);
    const pending = monthlyPendingFor(personId);
    const personName = basketLabel(personId);
    const lines = pending.lines.length ? pending.lines.join('\n') : 'Nothing is pending right now.';
    return {
      basketId: personId,
      subject: `Monthly Bill Basket nudge — ${formatCurrency(pending.total)} pending`,
      message: `Hi ${personName},\n\nYour monthly, extremely low-stakes Bill Basket reminder is here. Current pending amount: ${formatCurrency(pending.total)}.\n\n${lines}\n\nNo sirens, no dramatic music. If everything is handled, you can ignore this tiny financial paper airplane. If not, a quick payment and a Paid tap will make the spreadsheet very happy.\n\nUpdate it here: ${window.location.origin}\n\nThanks!`,
      schedule
    };
  }

  function renderMonthlyReminders() {
    const container = $('#monthly-reminders-section');
    if (!container) return;
    const configured = emailSenderConfigured();
    const settingsButton = `<button class="button button-outline" data-action="open-email-settings">${icon('mail')} ${configured ? 'Email sender' : 'Connect sender'}</button>`;
    const schedules = (state.reminderSchedules || []).filter((schedule) => BASKETS.some((member) => member.id === schedule.personId));
    if (!schedules.length) {
      container.className = 'monthly-reminders-card is-empty';
      container.innerHTML = DOMPurify.sanitize(`
        <div class="monthly-reminder-head">
          <div><span class="section-kicker">Auto reminders</span><h2>Monthly nudge queue</h2></div>
          <div class="monthly-reminder-head-actions">
            ${settingsButton}
            <button class="button button-outline" data-action="refresh-monthly-reminders">${icon('repeat')} Refresh pending</button>
          </div>
        </div>
        <div class="monthly-reminders-empty">${icon('mail')}<div><strong>No monthly reminders yet</strong><p>Open any person’s Nudge email and turn on <b>Repeat every month</b>. ${configured ? 'Direct email sending is connected.' : 'Connect a sender to send automatically.'}</p></div></div>`, PURIFY_CONFIG);
      return;
    }

    const currentMonth = monthStartISO();
    const todayDay = parseLocalDate(localISO()).getDate();
    container.className = 'monthly-reminders-card';
    container.innerHTML = DOMPurify.sanitize(`
      <div class="monthly-reminder-head">
        <div><span class="section-kicker">Auto reminders</span><h2>Monthly nudge queue</h2><p>Pending balances refresh automatically from receipts and recurring bills.</p></div>
        <div class="monthly-reminder-head-actions">
          ${settingsButton}
          <button class="button button-outline" data-action="refresh-monthly-reminders">${icon('repeat')} Refresh pending</button>
        </div>
      </div>
      <div class="monthly-reminder-list">
        ${schedules.map((schedule) => {
          const member = BASKETS.find((entry) => entry.id === schedule.personId);
          const pending = monthlyPendingFor(schedule.personId);
          const sentThisMonth = schedule.lastSentMonth === currentMonth;
          const due = todayDay >= schedule.dayOfMonth && !sentThisMonth;
          const nextDate = nextReminderScheduleDate(schedule);
          const status = sentThisMonth
            ? 'Sent this month'
            : !pending.total
              ? 'Nothing pending'
              : due
                ? (configured && state.emailSettings?.autoSend !== false ? 'Auto-sending' : 'Ready to send')
                : `Next ${formatDateShort(nextDate)}`;
          return `<article class="monthly-reminder-item ${due && pending.total ? 'is-due' : ''}" style="--member-color:${safeCssColor(member.color)};--member-soft:${safeCssColor(member.soft, '#e4f3ed')}">
            <span class="basket-avatar">${escapeHtml(member.initial)}</span>
            <div class="monthly-reminder-copy"><strong>${escapeHtml(member.name)}</strong><span>${escapeHtml(schedule.email || 'Email not set')} · day ${schedule.dayOfMonth}${schedule.lastSendError ? ' · delivery error' : ''}</span></div>
            <div class="monthly-reminder-amount"><strong>${formatCurrency(pending.total)}</strong><span>${pending.receipts + pending.recurring} pending item${pending.receipts + pending.recurring === 1 ? '' : 's'}</span></div>
            <span class="monthly-reminder-status ${due && pending.total ? 'due' : ''}" ${schedule.lastSendError ? `title="${escapeHtml(schedule.lastSendError)}"` : ''}>${escapeHtml(status)}</span>
            <button class="button button-outline monthly-prepare" data-action="prepare-monthly-reminder" data-schedule-id="${escapeHtml(schedule.id)}" ${pending.total ? '' : 'disabled'}>${icon('mail')} ${due ? 'Prepare email' : 'Preview email'}</button>
          </article>`;
        }).join('')}
      </div>
      <p class="monthly-reminder-footnote">${configured ? (state.emailSettings?.autoSend !== false ? 'Auto-send is enabled while Bill Basket is open. Delivery results are saved on each reminder.' : 'Email sender is connected. Use Prepare email to send directly.') : 'Connect an email sender to send directly instead of opening your email app.'}</p>`, PURIFY_CONFIG);
  }

  function toast(message, type = 'success') {
    if (!toastRegion) return;
    const element = document.createElement('div');
    element.className = `toast ${type}`;
    element.innerHTML = DOMPurify.sanitize(`<svg><use href="#${type === 'error' ? 'i-info' : 'i-check'}"></use></svg><span>${escapeHtml(message)}</span>`, PURIFY_CONFIG);
    toastRegion.appendChild(element);
    window.setTimeout(() => {
      element.style.opacity = '0';
      element.style.transform = 'translateY(6px)';
      window.setTimeout(() => element.remove(), 220);
    }, 4200);
  }

  function icon(name) {
    return `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function isInstalledApp() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function updateInstallButton() {
    const button = $('#install-app-button');
    if (!button) return;
    if (isInstalledApp()) {
      button.textContent = 'App installed';
      button.disabled = true;
    } else {
      button.textContent = deferredInstallPrompt ? 'Install BILL BASKET' : 'Install app';
      button.disabled = false;
    }
  }

  async function installApp() {
    if (isInstalledApp()) {
      toast('BILL BASKET is already installed.', 'success');
      return;
    }
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      updateInstallButton();
      if (choice.outcome === 'accepted') toast('Installing BILL BASKET…', 'success');
      return;
    }
    const modal = $('#install-help-modal');
    if (modal && !modal.open) modal.showModal();
  }

  function initPwa() {
    updateInstallButton();
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      updateInstallButton();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateInstallButton();
      toast('BILL BASKET installed.', 'success');
    });
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((error) => {
          console.warn('Service worker registration failed', error);
        });
      });
    }
  }

  function setView(view) {
    if (!['dashboard', 'calendar', 'recurring', 'receipts'].includes(view)) return;
    state.view = view;
    persistState();
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    closeMobileMenu();
  }

  function renderAll() {
    const searchValue = $('#receipt-search')?.value || '';
    const filterValue = $('#receipt-filter')?.value || 'all';
    renderChrome();
    renderDashboard();
    renderCalendar();
    renderRecurringView();
    renderReceiptLibrary(searchValue, filterValue);
  }

  function renderChrome() {
    const today = localISO();
    $('#today-label').textContent = formatDateLong(today);
    $$('.nav-item, [data-view-link="dashboard"].brand').forEach((element) => {
      element.classList.toggle('is-active', element.dataset.viewLink === state.view);
    });
    $$('.view').forEach((view) => {
      view.classList.toggle('is-active', view.id === `${state.view}-view`);
    });
    const householdSummary = $('#household-summary');
    if (householdSummary) householdSummary.textContent = `${BASKETS.length} baskets · 1 shared budget`;
    const householdAvatars = $('#household-avatars');
    if (householdAvatars) {
      householdAvatars.innerHTML = DOMPurify.sanitize(BASKETS.slice(0, 4).map((basket) => `<span class="avatar" style="background:${safeCssColor(basket.soft, '#e4f3ed')};color:${safeCssColor(basket.color)}">${escapeHtml(basket.initial)}</span>`).join(''), PURIFY_CONFIG);
    }
    const basketLegend = $('#basket-legend');
    if (basketLegend) {
      basketLegend.innerHTML = DOMPurify.sanitize(BASKETS.map((basket) => `<span><i style="background:${safeCssColor(basket.color)}"></i>${escapeHtml(basket.name)}</span>`).join(''), PURIFY_CONFIG);
    }
  }

  function renderDashboard() {
    const month = state.calendarMonth || monthStartISO();
    const monthReceipts = state.receipts.filter((receipt) => String(receipt.date || '').startsWith(month.slice(0, 7)));
    const monthLabel = formatMonth(month);
    const totals = Object.fromEntries(BASKETS.map((basket) => [basket.id, 0]));
    const counts = Object.fromEntries(BASKETS.map((basket) => [basket.id, 0]));
    const recurringCounts = Object.fromEntries(BASKETS.map((basket) => [basket.id, 0]));
    let monthTotal = 0;

    monthReceipts.forEach((receipt) => {
      const calc = calculateReceipt(receipt);
      monthTotal += calc.receiptTotal;
      BASKETS.forEach((basket) => {
        totals[basket.id] += calc.baskets[basket.id].total;
        counts[basket.id] += calc.baskets[basket.id].items.length;
      });
    });

    const monthRecurring = getRecurringOccurrences(monthStartISO(month), monthEndISO(month));
    monthRecurring.forEach((occurrence) => {
      const amount = Number(occurrence.charge.amount) || 0;
      monthTotal += amount;
      if (totals[occurrence.charge.basketId] !== undefined) {
        totals[occurrence.charge.basketId] += amount;
        recurringCounts[occurrence.charge.basketId] += 1;
      }
    });

    const summaryLabel = $('.summary-label-row span:last-child');
    if (summaryLabel) summaryLabel.textContent = `${monthLabel.split(' ')[0]} at a glance`;
    $('#month-total').textContent = formatCurrency(monthTotal);
    const unassignedTotal = monthReceipts.reduce((sum, receipt) => sum + calculateReceipt(receipt).unassignedTotal, 0);
    $('#month-summary-meta').textContent = `${monthReceipts.length} receipt${monthReceipts.length === 1 ? '' : 's'} · ${monthRecurring.length} recurring charge${monthRecurring.length === 1 ? '' : 's'} · ${formatCurrency(unassignedTotal)} unassigned`;
    const summaryMembers = $('#summary-members');
    if (summaryMembers) {
      summaryMembers.innerHTML = DOMPurify.sanitize(BASKETS.map((basket) => {
        const itemLabel = `${counts[basket.id]} item${counts[basket.id] === 1 ? '' : 's'}`;
        const recurringLabel = recurringCounts[basket.id] ? ` · ${recurringCounts[basket.id]} recurring` : '';
        return `<div class="summary-person" style="--member-color:${safeCssColor(basket.color)};--member-soft:${safeCssColor(basket.soft, '#e4f3ed')}">
          <span class="person-dot">${escapeHtml(basket.initial)}</span>
          <div><span>${escapeHtml(basket.name)}</span><strong>${formatCurrency(totals[basket.id])}</strong></div>
          <small>${itemLabel}${recurringLabel}</small>
        </div>`;
      }).join(''), PURIFY_CONFIG);
    }

    renderRecurringStrip(monthStartISO(month), monthEndISO(month));
    renderMonthlyReminders();
    renderExpenseChart('#dashboard-expense-chart', '#dashboard-expense-chart-legend');
    renderPriceWatch('#dashboard-price-watch', '#dashboard-price-watch-count');
    const active = getReceipt();
    renderWorkspace(active);
    renderBaskets(active);
  }

  function renderRecurringStrip(rangeStart, rangeEnd) {
    const container = $('#recurring-strip');
    if (!container) return;
    const occurrences = getRecurringOccurrences(rangeStart, rangeEnd);
    const total = occurrences.reduce((sum, occurrence) => sum + Number(occurrence.charge.amount || 0), 0);
    const hasCharges = (state.recurringCharges || []).length > 0;

    if (!occurrences.length) {
      container.className = 'recurring-strip is-empty';
      container.innerHTML = DOMPurify.sanitize(`
        <span class="recurring-strip-icon">${icon('repeat')}</span>
        <div class="recurring-strip-copy">
          <div class="recurring-strip-title"><strong>${hasCharges ? 'No recurring bills due here' : 'Add your repeating bills once'}</strong></div>
          <p>${hasCharges ? 'Nothing is scheduled for this month, or the bills are paused.' : 'Rent, internet, PG&E, parking, and subscriptions will appear here and on the calendar.'}</p>
        </div>
        <div class="recurring-strip-actions">
          ${hasCharges ? `<button class="text-button" data-view-link="recurring">Manage schedule</button>` : ''}
          <button class="button button-outline" data-action="open-recurring">${icon('plus')} Add recurring</button>
        </div>`, PURIFY_CONFIG);
      return;
    }

    const displayed = occurrences.slice(0, 4);
    container.className = 'recurring-strip';
    container.innerHTML = DOMPurify.sanitize(`
      <span class="recurring-strip-icon">${icon('repeat')}</span>
      <div class="recurring-strip-copy">
        <div class="recurring-strip-title">
          <strong>Recurring bills this month</strong>
          <span>${occurrences.length} charge${occurrences.length === 1 ? '' : 's'}</span>
        </div>
        <div class="recurring-mini-list">
          ${displayed.map((occurrence) => `<span class="recurring-mini ${escapeHtml(occurrence.charge.basketId)}"><i></i><strong>${escapeHtml(occurrence.charge.name)}</strong><span>${formatCurrency(occurrence.charge.amount)}</span></span>`).join('')}
          ${occurrences.length > displayed.length ? `<span class="recurring-mini"><span>+${occurrences.length - displayed.length} more</span></span>` : ''}
        </div>
      </div>
      <div class="recurring-strip-actions">
        <strong>${formatCurrency(total)}</strong>
        <button class="button button-outline" data-view-link="recurring">View schedule</button>
      </div>`, PURIFY_CONFIG);
  }

  function renderRecurringView() {
    const summary = $('#recurring-summary');
    const templates = $('#recurring-templates');
    const list = $('#recurring-list');
    if (!summary || !templates || !list) return;

    const today = localISO();
    const thisMonthOccurrences = getRecurringOccurrences(monthStartISO(), monthEndISO());
    const nextThirtyOccurrences = getRecurringOccurrences(today, localISO(addDays(new Date(), 30)));
    const activeCharges = (state.recurringCharges || []).filter((charge) => charge.active !== false);
    const monthlyEquivalent = activeCharges.reduce((sum, charge) => sum + Number(charge.amount || 0) * recurringMonthlyFactor(charge.frequency), 0);
    const monthTotal = thisMonthOccurrences.reduce((sum, occurrence) => sum + Number(occurrence.charge.amount || 0), 0);
    const nextThirtyTotal = nextThirtyOccurrences.reduce((sum, occurrence) => sum + Number(occurrence.charge.amount || 0), 0);
    const basketTotals = Object.fromEntries([['house', 0], ...BASKETS.filter((basket) => basket.id !== 'house').map((basket) => [basket.id, 0])]);
    thisMonthOccurrences.forEach((occurrence) => {
      if (basketTotals[occurrence.charge.basketId] !== undefined) basketTotals[occurrence.charge.basketId] += Number(occurrence.charge.amount || 0);
    });

    summary.innerHTML = DOMPurify.sanitize(`
      <article class="recurring-summary-card primary">
        <span class="recurring-summary-label">${icon('calendar')} Due this month</span>
        <strong>${formatCurrency(monthTotal)}</strong>
        <p>${thisMonthOccurrences.length} scheduled charge${thisMonthOccurrences.length === 1 ? '' : 's'} in ${formatMonth(localISO())}</p>
        <div class="recurring-summary-split">
          ${BASKETS.map((basket) => `<span>${escapeHtml(basket.label)} ${formatCurrency(basketTotals[basket.id])}</span>`).join('')}
        </div>
      </article>
      <article class="recurring-summary-card">
        <span class="recurring-summary-label">${icon('calendar')} Next 30 days</span>
        <strong>${formatCurrency(nextThirtyTotal)}</strong>
        <p>${nextThirtyOccurrences.length} payment${nextThirtyOccurrences.length === 1 ? '' : 's'} coming up</p>
      </article>
      <article class="recurring-summary-card">
        <span class="recurring-summary-label">${icon('repeat')} Monthly baseline</span>
        <strong>${formatCurrency(monthlyEquivalent)}</strong>
        <p>${activeCharges.length} active recurring bill${activeCharges.length === 1 ? '' : 's'} normalized per month</p>
      </article>`, PURIFY_CONFIG);

    templates.innerHTML = DOMPurify.sanitize(RECURRING_TEMPLATES.map((template) => `
      <button class="recurring-template" data-action="use-recurring-template" data-template="${template.key}">
        <span class="recurring-category-icon category-${template.category}">${icon(template.icon)}</span>
        <span class="recurring-template-copy"><strong>${escapeHtml(template.name)}</strong><span>${escapeHtml(template.subtitle)}</span></span>
      </button>`).join(''), PURIFY_CONFIG);

    const charges = [...(state.recurringCharges || [])].sort((a, b) => {
      const aNext = nextRecurringDate(a) || '9999-12-31';
      const bNext = nextRecurringDate(b) || '9999-12-31';
      if ((a.active === false) !== (b.active === false)) return a.active === false ? 1 : -1;
      return aNext.localeCompare(bNext) || String(a.name).localeCompare(String(b.name));
    });

    if (!charges.length) {
      list.innerHTML = DOMPurify.sanitize(`
        <div class="recurring-empty">
          <div>
            ${recurringCategoryIcon('other', true)}
            <strong>No recurring bills yet</strong>
            <p>Start with rent, internet, PG&E, or parking. You can change the amount and due date at any time.</p>
            <button class="button button-primary" data-action="open-recurring">${icon('plus')} Add your first bill</button>
          </div>
        </div>`, PURIFY_CONFIG);
      renderPriceWatch();
      return;
    }

    list.innerHTML = DOMPurify.sanitize(charges.map((charge) => {
      const nextDate = nextRecurringDate(charge);
      const paused = charge.active === false;
      const meta = recurringCategory(charge.category);
      const note = charge.note ? ` · ${escapeHtml(charge.note)}` : '';
      const basket = BASKETS.find((member) => member.id === charge.basketId);
      const basketColor = safeCssColor(basket?.color, '#60736b');
      const basketSoft = safeCssColor(basket?.soft, '#eef2ed');
      return `
        <article class="recurring-row ${paused ? 'is-paused' : ''}">
          <div class="recurring-row-main">
            ${recurringCategoryIcon(charge.category)}
            <div>
              <strong>${escapeHtml(charge.name)}</strong>
              <p>${escapeHtml(meta.label)}${note}</p>
            </div>
          </div>
          <div class="recurring-row-schedule">
            <span>Schedule</span>
            <strong>${escapeHtml(FREQUENCY_LABELS[charge.frequency] || 'Monthly')}</strong>
          </div>
          <span class="recurring-basket-badge ${escapeHtml(charge.basketId)}" style="color:${basketColor};background:${basketSoft}"><i></i>${escapeHtml(basketLabel(charge.basketId))}</span>
          <div class="recurring-row-next">
            <span>${paused ? 'Status' : nextDate ? 'Next due' : 'Status'}</span>
            <strong>${paused ? 'Paused' : nextDate ? formatDateShort(nextDate) : 'Ended'}</strong>
          </div>
          <div class="recurring-row-amount">
            <strong>${formatCurrency(charge.amount)}</strong>
            <span>${escapeHtml(FREQUENCY_LABELS[charge.frequency] || 'Monthly')}</span>
          </div>
          <div class="recurring-row-actions">
            <button class="icon-button" data-action="toggle-recurring" data-recurring-id="${escapeHtml(charge.id)}" aria-label="${paused ? 'Resume' : 'Pause'} ${escapeHtml(charge.name)}" title="${paused ? 'Resume' : 'Pause'}">${icon(paused ? 'play' : 'pause')}</button>
            <button class="icon-button" data-action="edit-recurring" data-recurring-id="${escapeHtml(charge.id)}" aria-label="Edit ${escapeHtml(charge.name)}" title="Edit">${icon('edit')}</button>
          </div>
        </article>`;
    }).join(''), PURIFY_CONFIG);
    renderPriceWatch();
  }

  function renderWorkspace(receipt) {
    const container = $('#receipt-workspace');
    if (!receipt) {
      container.innerHTML = DOMPurify.sanitize(`
        <div class="workspace-card">
          <div class="receipt-empty">
            <div>
              ${icon('receipt')}
              <strong>No receipt selected</strong>
              <p>Open a saved receipt to keep working, or upload a new one.</p>
              <div class="receipt-empty-actions">
                <button class="button button-primary" data-action="open-upload">${icon('upload')} Add a receipt</button>
                <button class="button button-outline" data-action="view-receipts">${icon('receipt')} Browse saved receipts</button>
              </div>
            </div>
          </div>
        </div>`, PURIFY_CONFIG);
      return;
    }

    const calc = calculateReceipt(receipt);
    const status = receiptStatus(receipt);
    const progress = calc.itemCount ? Math.round((calc.confirmedCount / calc.itemCount) * 100) : 0;
    const unassigned = calc.unassigned;
    const isProcessing = state.ocr && state.ocr.receiptId === receipt.id;
    const finalized = receipt.status === 'complete';
    const ready = receiptIsReady(receipt);
    const unconfirmed = Math.max(0, calc.itemCount - calc.confirmedCount);
    const receiptOptions = [...state.receipts]
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .map((savedReceipt) => `<option value="${escapeHtml(savedReceipt.id)}" ${savedReceipt.id === receipt.id ? 'selected' : ''}>${escapeHtml(savedReceipt.merchant || 'Receipt')} · ${formatDateShort(savedReceipt.date || localISO())}</option>`)
      .join('');
    const finalizeHint = !calc.itemCount
      ? 'Add at least one item before finalizing.'
      : unassigned.length
        ? `${unassigned.length} item${unassigned.length === 1 ? '' : 's'} still need a basket.`
        : unconfirmed
          ? `${unconfirmed} item${unconfirmed === 1 ? '' : 's'} will be confirmed when you finalize.`
          : 'Everything is assigned and confirmed.';

    container.innerHTML = DOMPurify.sanitize(`
      <div class="workspace-card ${isProcessing ? 'is-processing' : ''}">
        <header class="workspace-head">
          <div class="workspace-heading">
            <span class="section-icon">${icon('receipt')}</span>
            <div>
              <h3>Current receipt</h3>
              <p>Drag items into a basket, then tick each one off.</p>
            </div>
          </div>
          <div class="workspace-head-actions">
            <span class="status-pill ${status}">${statusLabel(receipt)}</span>
            <label class="receipt-switcher">
              <span class="sr-only">Switch current receipt</span>
              <select id="workspace-receipt-select" aria-label="Switch current receipt">${receiptOptions}</select>
            </label>
            <button class="icon-button subtle" data-action="open-receipt-photo" aria-label="Open receipt photo" style="background:#f4f7f2;color:#60736b">${icon('image')}</button>
            <button class="icon-button workspace-close" data-action="close-receipt" aria-label="Save and close current receipt" title="Save and close">${icon('x')}</button>
          </div>
        </header>
        <div class="workspace-main">
          <section class="receipt-preview-panel">
            <button class="receipt-thumbnail" data-action="open-receipt-photo" aria-label="View receipt photo">
              <img src="${escapeHtml(receiptImage(receipt))}" alt="Receipt from ${escapeHtml(receipt.merchant || 'receipt')}">
              <span>${icon('image')}</span>
            </button>
            <div class="receipt-summary">
              <p class="store-label">Receipt</p>
              <h4>${escapeHtml(receipt.merchant || 'New receipt')}</h4>
              <span class="receipt-date">${formatDateShort(receipt.date || localISO())} · ${calc.itemCount} items</span>
              <div class="receipt-total"><strong>${formatCurrency(calc.receiptTotal)}</strong><span>total</span></div>
              <p class="receipt-sub-meta">${formatCurrency(calc.itemSubtotal)} items <strong>+ ${formatCurrency(calc.extras)}</strong> tax/fees</p>
            </div>
          </section>
          <section class="receipt-stats-panel">
            <div class="pool-header">
              <div>
                <h4>Unassigned items <span>${unassigned.length}</span></h4>
                <p>Drop each item into one of the household baskets.</p>
              </div>
              <button class="button button-outline" data-action="add-item">${icon('plus')} Add item</button>
            </div>
            <div class="item-pool ${unassigned.length ? '' : 'is-empty'}" data-drop-basket="">
              ${unassigned.length ? unassigned.map((item) => unassignedItemHTML(item)).join('') : `
                <div class="empty-pool">All items are sorted. Review each basket below.</div>
              `}
            </div>
          </section>
        </div>
        <footer class="workspace-actions">
          <div class="confirm-progress">
            <span class="progress-ring" style="--progress:${progress * 3.6}deg"></span>
            <div>
              <strong>${calc.confirmedCount} of ${calc.itemCount} confirmed</strong>
              <span>${finalizeHint}</span>
            </div>
          </div>
          <div class="workspace-action-buttons">
            <button class="button button-outline" data-action="close-receipt">${icon('x')} Save &amp; close</button>
            ${!finalized && !unassigned.length && unconfirmed ? `<button class="button button-outline" data-action="confirm-all-items">${icon('check')} Confirm all</button>` : ''}
            ${finalized
              ? `<button class="button button-outline" data-action="reopen-receipt">${icon('receipt')} Reopen split</button>`
              : `<button class="button button-primary ${ready ? '' : 'button-not-ready'}" data-action="finalize-receipt" title="${escapeHtml(ready ? 'Finalize and accept the current assignments' : finalizeHint)}">${icon('check')} Finalize split</button>`}
          </div>
        </footer>
        ${isProcessing ? ocrOverlayHTML() : ''}
      </div>`, PURIFY_CONFIG);
  }

  function unassignedItemHTML(item) {
    const meta = item.source === 'ocr'
      ? `${escapeHtml(categoryLabel(item.category))} · scanned ${Number(item.confidence) || 90}%`
      : item.source === 'manual'
        ? `${escapeHtml(categoryLabel(item.category))} · added by you`
        : escapeHtml(categoryLabel(item.category));
    return `
      <article class="item-card" draggable="true" data-drag-item="${escapeHtml(item.id)}" data-item-id="${escapeHtml(item.id)}">
        <button class="item-thumb" data-action="open-item" data-item-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">
          <img src="${escapeHtml(safeImageSrc(item.image, productImage(item.name)))}" alt="">
        </button>
        <div class="item-copy">
          <button class="item-name" data-action="open-item" data-item-id="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>
          <div class="item-meta"><span>${meta}</span></div>
        </div>
        <span class="item-price">${formatCurrency(item.price)}</span>
        <div class="quick-assign">
          <span>Move to</span>
          ${BASKETS.map((basket) => `<button class="assign-dot" data-action="assign-item" data-item-id="${escapeHtml(item.id)}" data-basket="${escapeHtml(basket.id)}" style="--member-color:${safeCssColor(basket.color)};--member-soft:${safeCssColor(basket.soft, '#e4f3ed')}" title="Move to ${escapeHtml(basket.label)}" aria-label="Move ${escapeHtml(item.name)} to ${escapeHtml(basket.label)}">${escapeHtml(basket.initial)}</button>`).join('')}
        </div>
      </article>`;
  }

  function basketItemHTML(item, basket) {
    return `
      <article class="basket-item ${item.confirmed ? 'is-confirmed' : ''}" draggable="true" data-drag-item="${escapeHtml(item.id)}" data-item-id="${escapeHtml(item.id)}">
        <button class="item-thumb" data-action="open-item" data-item-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">
          <img src="${escapeHtml(safeImageSrc(item.image, productImage(item.name)))}" alt="">
        </button>
        <div class="item-copy">
          <button class="item-name" data-action="open-item" data-item-id="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>
          <div class="item-meta"><span>${item.qty && Number(item.qty) !== 1 ? `${item.qty} × · ` : ''}${escapeHtml(categoryLabel(item.category))}</span></div>
        </div>
        <div class="basket-item-controls">
          <span class="item-price">${formatCurrency(item.price)}</span>
          <button class="confirm-btn ${item.confirmed ? 'is-confirmed' : ''}" data-action="toggle-confirm" data-item-id="${escapeHtml(item.id)}" aria-pressed="${Boolean(item.confirmed)}" aria-label="${item.confirmed ? 'Unconfirm' : 'Confirm'} ${escapeHtml(item.name)}">${icon('check')}</button>
          <button class="remove-btn" data-action="unassign-item" data-item-id="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)} from ${escapeHtml(basket.label)}">${icon('x')}</button>
        </div>
      </article>`;
  }

  function renderBaskets(receipt) {
    const container = $('#basket-grid');
    if (!receipt) {
      container.innerHTML = DOMPurify.sanitize(BASKETS.map((basket) => `
        <article class="basket-card ${escapeHtml(basket.id)}" data-drop-basket="${escapeHtml(basket.id)}" style="--member-color:${safeCssColor(basket.color)};--member-soft:${safeCssColor(basket.soft, '#e4f3ed')}">
          <header class="basket-header">
            <div class="basket-title-wrap"><span class="basket-avatar">${escapeHtml(basket.initial)}</span><div><h3>${escapeHtml(basket.label)}</h3><p>${escapeHtml(basket.description)}</p></div></div>
            <div class="basket-amount"><strong>$0.00</strong><span>incl. tax</span></div>
          </header>
          <div class="basket-items"><div class="basket-empty">Select a receipt to start sorting.</div></div>
        </article>`).join(''), PURIFY_CONFIG);
      return;
    }

    const calc = calculateReceipt(receipt);
    container.innerHTML = DOMPurify.sanitize(BASKETS.map((basket) => {
      const data = calc.baskets[basket.id];
      const allConfirmed = data.items.length > 0 && data.items.every((item) => item.confirmed);
      return `
        <article class="basket-card ${escapeHtml(basket.id)}" data-drop-basket="${escapeHtml(basket.id)}" style="--member-color:${safeCssColor(basket.color)};--member-soft:${safeCssColor(basket.soft, '#e4f3ed')}">
          <header class="basket-header">
            <div class="basket-title-wrap">
              <span class="basket-avatar">${escapeHtml(basket.initial)}</span>
              <div><h3>${escapeHtml(basket.label)}</h3><p>${escapeHtml(basket.description)}</p></div>
            </div>
            <div class="basket-amount">
              <strong>${formatCurrency(data.total)}</strong>
              <span>incl. ${formatCurrency(data.taxShare)} tax</span>
            </div>
          </header>
          <div class="basket-progress" aria-hidden="true">
            ${Array.from({ length: Math.max(data.items.length, 1) }, (_, index) => `<i class="${index < data.confirmed ? 'is-confirmed' : ''}"></i>`).join('')}
          </div>
          <div class="basket-items" data-drop-basket="${escapeHtml(basket.id)}" data-basket-items="${escapeHtml(basket.id)}">
            ${data.items.length
              ? data.items.map((item) => basketItemHTML(item, basket)).join('')
              : `<div class="basket-empty">Drop ${basket.id === 'house' ? 'shared home items' : `${escapeHtml(basket.label)}’s items`} here<br>or use ${BASKETS.map((member) => escapeHtml(member.initial)).join(' · ')} on an item.</div>`}
          </div>
          ${basket.id !== 'house' && data.items.length ? (() => {
            const payment = paymentStatusFor(receipt, basket.id);
            return `
              <div class="basket-payment-bar">
                <button class="payment-status ${payment}" data-action="toggle-payment" data-receipt-id="${escapeHtml(receipt.id)}" data-basket="${escapeHtml(basket.id)}">
                  ${icon(payment === 'paid' ? 'check' : 'clock')} ${payment === 'paid' ? 'Paid' : 'Pending'}
                </button>
                ${payment === 'pending' ? `<button class="basket-reminder" data-action="open-reminder" data-basket="${escapeHtml(basket.id)}" data-receipt-id="${escapeHtml(receipt.id)}" data-mode="nudge">${icon('mail')} Nudge</button>` : ''}
              </div>`;
          })() : ''}
          <footer class="basket-footer">
            <span><strong>${data.confirmed}/${data.items.length}</strong> confirmed</span>
            ${allConfirmed ? `<span class="basket-confirmed-label">${icon('check')} Basket checked</span>` : `<span>${formatCurrency(data.itemTotal)} items</span>`}
          </footer>
        </article>`;
    }).join(''), PURIFY_CONFIG);
  }

  function ocrOverlayHTML() {
    const progress = Math.round((state.ocr?.progress || 0.04) * 100);
    return `
      <div class="ocr-overlay">
        <div class="ocr-progress-card">
          <div class="ocr-spinner"></div>
          <h4>Reading your receipt</h4>
          <p class="ocr-status">${escapeHtml(state.ocr?.status || 'Preparing the image…')}</p>
          <div class="progress-track"><i style="width:${progress}%"></i></div>
          <p class="ocr-percent">${progress}%</p>
        </div>
      </div>`;
  }

  function updateOcrUI(progress, status) {
    if (!state.ocr) return;
    state.ocr.progress = Math.max(0.02, Math.min(1, Number(progress) || 0));
    if (status) state.ocr.status = status;
    const statusNode = $('.ocr-status');
    const percentNode = $('.ocr-percent');
    const bar = $('.progress-track i');
    if (statusNode) statusNode.textContent = state.ocr.status;
    if (percentNode) percentNode.textContent = `${Math.round(state.ocr.progress * 100)}%`;
    if (bar) bar.style.width = `${Math.round(state.ocr.progress * 100)}%`;
  }

  function renderCalendar() {
    const month = parseLocalDate(state.calendarMonth || monthStartISO());
    const monthStart = new Date(month.getFullYear(), month.getMonth(), 1, 12);
    const monthKey = localISO(monthStart).slice(0, 7);
    const firstWeekday = (monthStart.getDay() + 6) % 7;
    const gridStart = addDays(monthStart, -firstWeekday);
    const gridEnd = addDays(gridStart, 41);
    const selected = state.selectedDate || localISO();
    const monthReceipts = state.receipts.filter((receipt) => String(receipt.date || '').startsWith(monthKey));
    const monthRecurring = getRecurringOccurrences(localISO(monthStart), monthEndISO(localISO(monthStart)));
    const gridRecurring = getRecurringOccurrences(localISO(gridStart), localISO(gridEnd));
    const receiptMonthTotal = monthReceipts.reduce((sum, receipt) => sum + calculateReceipt(receipt).receiptTotal, 0);
    const recurringMonthTotal = monthRecurring.reduce((sum, occurrence) => sum + Number(occurrence.charge.amount || 0), 0);
    const monthTotal = receiptMonthTotal + recurringMonthTotal;

    $('#calendar-month-label').textContent = formatMonth(localISO(monthStart));
    $('#calendar-month-total').textContent = `${formatCurrency(monthTotal)} scheduled`;
    const legend = $('#calendar-legend');
    if (legend) {
      legend.innerHTML = DOMPurify.sanitize(BASKETS.map((basket) => `<i style="background:${safeCssColor(basket.color)}"></i> ${escapeHtml(basket.name)}`).join(' '), PURIFY_CONFIG);
    }
    $('#calendar-grid').innerHTML = DOMPurify.sanitize(Array.from({ length: 42 }, (_, index) => {
      const date = addDays(gridStart, index);
      const iso = localISO(date);
      const receipts = state.receipts.filter((receipt) => receipt.date === iso);
      const charges = gridRecurring.filter((occurrence) => occurrence.date === iso);
      const isOutside = iso.slice(0, 7) !== monthKey;
      const isToday = iso === localISO();
      const classes = ['calendar-day'];
      if (isOutside) classes.push('is-outside');
      if (isToday) classes.push('is-today');
      if (iso === selected) classes.push('is-selected');
      const events = [
        ...receipts.map((receipt) => {
          const basketIds = [...new Set((receipt.items || []).map((item) => item.assignedTo).filter(Boolean))];
          const member = basketIds.length === 1 ? BASKETS.find((basket) => basket.id === basketIds[0]) : null;
          return { type: 'receipt', className: basketIds.length === 1 ? 'member' : 'mixed', color: member?.color || '#60736b', amount: calculateReceipt(receipt).receiptTotal };
        }),
        ...charges.map((occurrence) => ({ type: 'recurring', className: 'recurring', color: '#587364', amount: Number(occurrence.charge.amount || 0) }))
      ];
      const eventHTML = events.slice(0, 2).map((event) => {
        const eventColor = safeCssColor(event.color);
        return `
        <span class="calendar-event ${event.className}" style="color:${eventColor};background:${eventColor}18;box-shadow:inset 0 0 0 1px ${eventColor}2e"><i class="event-dot"></i>${formatCurrency(event.amount)}</span>
      `;
      }).join('');
      const eventCount = receipts.length + charges.length;
      const detailParts = [];
      if (receipts.length) detailParts.push(`${receipts.length} receipt${receipts.length === 1 ? '' : 's'}`);
      if (charges.length) detailParts.push(`${charges.length} recurring`);
      return `
        <button class="${classes.join(' ')}" data-action="select-day" data-date="${iso}" aria-label="${escapeHtml(formatDateShort(iso))}, ${escapeHtml(detailParts.join(' and ') || 'no bills')}">
          <span class="day-number">${date.getDate()}</span>
          <span class="calendar-events">${eventHTML}${events.length > 2 ? `<span class="calendar-more">+${events.length - 2} more</span>` : ''}</span>
        </button>`;
    }).join(''), PURIFY_CONFIG);

    const selectedReceipts = state.receipts.filter((receipt) => receipt.date === selected);
    const selectedCharges = getRecurringOccurrences(selected, selected);
    const selectedTotals = Object.fromEntries([['house', 0], ...BASKETS.filter((basket) => basket.id !== 'house').map((basket) => [basket.id, 0])]);
    selectedReceipts.forEach((receipt) => {
      const calc = calculateReceipt(receipt);
      BASKETS.forEach((basket) => { selectedTotals[basket.id] += calc.baskets[basket.id].total; });
    });
    selectedCharges.forEach((occurrence) => {
      if (selectedTotals[occurrence.charge.basketId] !== undefined) {
        selectedTotals[occurrence.charge.basketId] += Number(occurrence.charge.amount || 0);
      }
    });
    const dayTotal = selectedReceipts.reduce((sum, receipt) => sum + calculateReceipt(receipt).receiptTotal, 0)
      + selectedCharges.reduce((sum, occurrence) => sum + Number(occurrence.charge.amount || 0), 0);
    const dayDate = parseLocalDate(selected);
    const daySummary = [
      selectedReceipts.length ? `${selectedReceipts.length} receipt${selectedReceipts.length === 1 ? '' : 's'}` : '',
      selectedCharges.length ? `${selectedCharges.length} recurring charge${selectedCharges.length === 1 ? '' : 's'}` : ''
    ].filter(Boolean).join(' · ');

    $('#day-panel').innerHTML = DOMPurify.sanitize(`
      <div class="day-panel-head">
        <span class="section-kicker">Selected day</span>
        <h2>${new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(dayDate)}</h2>
        <p>${daySummary || 'No bills scheduled for this day'}</p>
        <div class="day-spend">
          <div><span>Total scheduled</span><strong>${formatCurrency(dayTotal)}</strong></div>
          ${BASKETS.map((basket) => `<div><span>${escapeHtml(basket.label)}</span><strong>${formatCurrency(selectedTotals[basket.id])}</strong></div>`).join('')}
        </div>
      </div>
      ${(selectedReceipts.length || selectedCharges.length) ? `<div class="day-receipts">
        ${selectedReceipts.map((receipt) => {
          const calc = calculateReceipt(receipt);
          const basketIds = [...new Set((receipt.items || []).map((item) => item.assignedTo).filter(Boolean))];
          const personalBaskets = BASKETS.filter((basket) => basket.id !== 'house' && calc.baskets[basket.id].items.length);
          return `
            <article class="day-receipt-entry">
              <button class="day-receipt" data-action="open-receipt" data-receipt-id="${escapeHtml(receipt.id)}">
                <img src="${escapeHtml(receiptImage(receipt))}" alt="">
                <span class="day-receipt-copy">
                  <strong>${escapeHtml(receipt.merchant || 'Receipt')}</strong>
                  <span>${calc.itemCount} items · ${statusLabel(receipt)}</span>
                  <span class="day-split-row">${basketIds.map((id) => `<i style="width:${Math.max(16, calc.baskets[id].total / Math.max(calc.receiptTotal, 1) * 100)}%"></i>`).join('') || '<i style="width:100%;background:#dfe5dd"></i>'}</span>
                </span>
                <strong>${formatCurrency(calc.receiptTotal)}</strong>
              </button>
              ${personalBaskets.length ? `<div class="day-payment-list">
                ${personalBaskets.map((basket) => {
                  const payment = paymentStatusFor(receipt, basket.id);
                  return `<div class="day-payment-row">
                    <span class="person-dot" style="--member-color:${safeCssColor(basket.color)};--member-soft:${safeCssColor(basket.soft, '#e4f3ed')}">${escapeHtml(basket.initial)}</span>
                    <span class="day-payment-person"><strong>${escapeHtml(basket.label)}</strong><small>${formatCurrency(calc.baskets[basket.id].total)}</small></span>
                    <button class="payment-status ${payment}" data-action="toggle-payment" data-receipt-id="${escapeHtml(receipt.id)}" data-basket="${escapeHtml(basket.id)}">${icon(payment === 'paid' ? 'check' : 'clock')} ${payment === 'paid' ? 'Paid' : 'Pending'}</button>
                    ${payment === 'pending' ? `<button class="nudge-button" data-action="open-reminder" data-basket="${escapeHtml(basket.id)}" data-receipt-id="${escapeHtml(receipt.id)}" data-mode="nudge" aria-label="Send a playful nudge to ${escapeHtml(basket.label)}" title="Send a playful nudge">${icon('mail')}</button>` : ''}
                  </div>`;
                }).join('')}
              </div>` : ''}
            </article>`;
        }).join('')}
        ${selectedCharges.map((occurrence) => {
          const personal = BASKETS.find((member) => member.id === occurrence.charge.basketId && member.id !== 'house');
          const paid = recurringOccurrencePaid(occurrence.charge, occurrence.date);
          return `
            <article class="day-receipt-entry">
              <button class="day-recurring" data-action="edit-recurring" data-recurring-id="${escapeHtml(occurrence.charge.id)}">
                ${recurringCategoryIcon(occurrence.charge.category)}
                <span class="day-recurring-copy">
                  <strong>${escapeHtml(occurrence.charge.name)}</strong>
                  <span>${escapeHtml(FREQUENCY_LABELS[occurrence.charge.frequency] || 'Monthly')} · ${escapeHtml(basketLabel(occurrence.charge.basketId))}</span>
                </span>
                <strong>${formatCurrency(occurrence.charge.amount)}</strong>
              </button>
              ${personal ? `<div class="day-payment-list">
                <div class="day-payment-row">
                  <span class="person-dot" style="--member-color:${safeCssColor(personal.color)};--member-soft:${safeCssColor(personal.soft, '#e4f3ed')}">${escapeHtml(personal.initial)}</span>
                  <span class="day-payment-person"><strong>${escapeHtml(personal.name)}</strong><small>${formatCurrency(occurrence.charge.amount)}</small></span>
                  <button class="payment-status ${paid ? 'paid' : 'pending'}" data-action="toggle-recurring-payment" data-recurring-id="${escapeHtml(occurrence.charge.id)}" data-date="${escapeHtml(occurrence.date)}">${icon(paid ? 'check' : 'clock')} ${paid ? 'Paid' : 'Pending'}</button>
                  ${paid ? '' : `<button class="nudge-button" data-action="open-recurring-nudge" data-recurring-id="${escapeHtml(occurrence.charge.id)}" data-date="${escapeHtml(occurrence.date)}" aria-label="Send a playful nudge to ${escapeHtml(personal.name)}" title="Send a playful nudge">${icon('mail')}</button>`}
                </div>
              </div>` : ''}
            </article>`;
        }).join('')}
      </div>` : `<div class="day-empty">A quiet day. Upload a bill or add a recurring charge.</div>`}
    `, PURIFY_CONFIG);
    renderExpenseChart('#expense-chart', '#expense-chart-legend');
  }

  function compactCurrency(value) {
    const number = Number(value) || 0;
    if (Math.abs(number) >= 1000) return `$${(number / 1000).toFixed(number >= 10000 ? 0 : 1)}k`;
    return `$${Math.round(number)}`;
  }

  function renderExpenseChart(containerSelector = '#expense-chart', legendSelector = '#expense-chart-legend') {
    const container = $(containerSelector);
    const legend = $(legendSelector);
    if (!container) return;
    const selectedMonth = parseLocalDate(state.calendarMonth || monthStartISO());
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() - (5 - index), 1, 12);
      return { date, key: localISO(date), label: new Intl.DateTimeFormat('en-US', { month: 'short' }).format(date) };
    });
    const series = BASKETS.map((member) => ({ member, values: [] }));
    months.forEach((month) => {
      const receipts = state.receipts.filter((receipt) => String(receipt.date || '').startsWith(month.key.slice(0, 7)));
      const recurring = getRecurringOccurrences(month.key, monthEndISO(month.key));
      const totals = Object.fromEntries(BASKETS.map((member) => [member.id, 0]));
      receipts.forEach((receipt) => {
        const calc = calculateReceipt(receipt);
        BASKETS.forEach((member) => { totals[member.id] += calc.baskets[member.id]?.total || 0; });
      });
      recurring.forEach((occurrence) => {
        if (totals[occurrence.charge.basketId] !== undefined) totals[occurrence.charge.basketId] += Number(occurrence.charge.amount || 0);
      });
      series.forEach((entry) => entry.values.push(roundMoney(totals[entry.member.id] || 0)));
    });

    if (legend) {
      legend.innerHTML = DOMPurify.sanitize(series.map((entry) => `<span><i style="background:${safeCssColor(entry.member.color)}"></i>${escapeHtml(entry.member.name)}</span>`).join(''), PURIFY_CONFIG);
    }

    const width = 780;
    const height = 260;
    const padding = { top: 18, right: 18, bottom: 38, left: 56 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;
    const maxValue = Math.max(1, ...series.flatMap((entry) => entry.values));
    const stepX = chartWidth / Math.max(1, months.length - 1);
    const yFor = (value) => padding.top + chartHeight - (value / maxValue) * chartHeight;
    const grid = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      const value = maxValue * fraction;
      const y = yFor(value);
      return `<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" stroke="#e7ece6" stroke-width="1"/><text x="${padding.left - 10}" y="${y + 4}" text-anchor="end" fill="#829087" font-size="11">${compactCurrency(value)}</text>`;
    }).join('');
    const labels = months.map((month, index) => `<text x="${padding.left + stepX * index}" y="${height - 13}" text-anchor="middle" fill="#829087" font-size="11">${month.label}</text>`).join('');
    const lines = series.map((entry) => {
      const points = entry.values.map((value, index) => `${padding.left + stepX * index},${yFor(value)}`).join(' ');
      const dots = entry.values.map((value, index) => `<circle cx="${padding.left + stepX * index}" cy="${yFor(value)}" r="3" fill="${safeCssColor(entry.member.color)}" stroke="#fff" stroke-width="2"><title>${escapeHtml(entry.member.name)} · ${formatCurrency(value)}</title></circle>`).join('');
      return `<polyline points="${points}" fill="none" stroke="${safeCssColor(entry.member.color)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${dots}`;
    }).join('');
    const hasSpend = series.some((entry) => entry.values.some((value) => value > 0));
    container.innerHTML = DOMPurify.sanitize(`
      <div class="chart-wrap">
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Spending by household member over the last six months">
          ${grid}${labels}${lines}
        </svg>
        ${hasSpend ? '' : '<div class="chart-empty">Add receipts or recurring bills to start this graph.</div>'}
      </div>`, PURIFY_CONFIG);
  }

  function normalizeProductKey(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\b(organic|fresh|super|basic|reduced|sodium|large|small|each|lb|oz|gal)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getProductHistoryGroups() {
    const groups = new Map();
    state.receipts.forEach((receipt, receiptIndex) => {
      (receipt.items || []).forEach((item) => {
        const key = normalizeProductKey(item.name);
        if (!key || !Number(item.price)) return;
        if (!groups.has(key)) groups.set(key, { name: item.name, purchases: [] });
        groups.get(key).purchases.push({
          date: receipt.date || localISO(),
          price: Number(item.price),
          merchant: receipt.merchant || 'Receipt',
          receiptId: receipt.id,
          receiptIndex
        });
      });
    });
    return [...groups.values()].map((group) => ({
      ...group,
      purchases: group.purchases.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.receiptIndex - b.receiptIndex)
    }));
  }

  function buildPriceDriftEvents() {
    const events = [];
    getProductHistoryGroups().forEach((group) => {
      for (let index = 1; index < group.purchases.length; index += 1) {
        const previous = group.purchases[index - 1];
        const current = group.purchases[index];
        const change = roundMoney(current.price - previous.price);
        if (Math.abs(change) < 0.009) continue;
        events.push({
          name: group.name,
          previous,
          current,
          change,
          percent: previous.price > 0 ? (change / previous.price) * 100 : 0
        });
      }
    });
    return events.sort((a, b) => String(b.current.date).localeCompare(String(a.current.date)));
  }

  function renderPriceWatch(containerSelector = '#price-watch', countSelector = '#price-watch-count') {
    const container = $(containerSelector);
    const countLabel = $(countSelector);
    if (!container) return;
    const driftEvents = buildPriceDriftEvents();
    const recurringItems = getProductHistoryGroups()
      .map((group) => {
        const purchases = group.purchases;
        const first = purchases[0];
        const latest = purchases[purchases.length - 1];
        const change = roundMoney(latest.price - first.price);
        const percent = first.price > 0 ? (change / first.price) * 100 : 0;
        return { ...group, purchases, first, latest, change, percent };
      })
      .filter((group) => group.purchases.length >= 2)
      .sort((a, b) => b.purchases.length - a.purchases.length || Math.abs(b.percent) - Math.abs(a.percent));

    if (countLabel) countLabel.textContent = `${recurringItems.length} tracked`;
    if (!recurringItems.length) {
      container.innerHTML = DOMPurify.sanitize(`<div class="price-watch-empty">${icon('repeat')}<strong>No repeated products yet</strong><p>When the same item appears on two or more receipts, its price history will show up here.</p></div>`, PURIFY_CONFIG);
      return;
    }

    const driftNotices = driftEvents.length ? `<div class="price-drift-panel">
      <div class="price-drift-panel-head"><strong>Price drift notices</strong><span>${driftEvents.length} change${driftEvents.length === 1 ? '' : 's'} detected</span></div>
      <div class="price-drift-list">
        ${driftEvents.slice(0, 100).map((event) => {
          const direction = event.change > 0 ? 'up' : 'down';
          const verb = event.change > 0 ? 'increased' : 'dropped';
          return `<div class="price-drift-notice ${direction}">
            <span class="price-drift-arrow">${event.change > 0 ? '↑' : '↓'}</span>
            <div><strong>${escapeHtml(event.name)} ${verb} ${formatCurrency(Math.abs(event.change))}</strong><span>${formatCurrency(event.previous.price)} → ${formatCurrency(event.current.price)} · ${event.percent > 0 ? '+' : ''}${event.percent.toFixed(1)}% · ${formatDateShort(event.current.date)} · ${escapeHtml(event.current.merchant)}</span></div>
          </div>`;
        }).join('')}
      </div>
    </div>` : '';
    container.innerHTML = DOMPurify.sanitize(`
      ${driftNotices}
      <div class="price-watch-table">
        <div class="price-watch-head"><span>Item</span><span>Times</span><span>First</span><span>Latest</span><span>Price change</span><span>Trend</span></div>
        ${recurringItems.slice(0, 100).map((item) => {
          const points = item.purchases.map((purchase, index) => {
            const min = Math.min(...item.purchases.map((entry) => entry.price));
            const max = Math.max(...item.purchases.map((entry) => entry.price));
            const spread = Math.max(0.01, max - min);
            const x = 4 + index * (92 / Math.max(1, item.purchases.length - 1));
            const y = 28 - ((purchase.price - min) / spread) * 22;
            return `${x},${y}`;
          }).join(' ');
          const direction = item.change > 0.009 ? 'up' : item.change < -0.009 ? 'down' : 'flat';
          const changeLabel = item.change === 0 ? 'No change' : `${item.change > 0 ? '+' : ''}${formatCurrency(item.change)} (${item.percent > 0 ? '+' : ''}${item.percent.toFixed(1)}%)`;
          return `<div class="price-watch-row">
            <span class="price-watch-item"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.purchases[item.purchases.length - 1].merchant)}</small></span>
            <span>${item.purchases.length}×</span>
            <span>${formatCurrency(item.first.price)}</span>
            <span>${formatCurrency(item.latest.price)}</span>
            <span class="price-change ${direction}">${escapeHtml(changeLabel)}</span>
            <svg class="sparkline ${direction}" viewBox="0 0 100 34" aria-label="${escapeHtml(item.name)} price trend"><polyline points="${points}"/></svg>
          </div>`;
        }).join('')}
      </div>`, PURIFY_CONFIG);
  }

  function renderReceiptLibrary(search = '', filter = 'all') {
    const needle = search.trim().toLowerCase();
    const receipts = [...state.receipts]
      .filter((receipt) => {
        if (filter !== 'all' && receiptStatus(receipt) !== filter) return false;
        if (!needle) return true;
        const searchable = `${receipt.merchant || ''} ${(receipt.items || []).map((item) => item.name).join(' ')}`.toLowerCase();
        return searchable.includes(needle);
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const container = $('#receipt-library');
    if (!receipts.length) {
      container.innerHTML = DOMPurify.sanitize(`<div class="receipt-empty"><div>${icon('receipt')}<strong>No receipts found</strong><p>Try a different search or upload a new bill.</p></div></div>`, PURIFY_CONFIG);
      return;
    }

    container.innerHTML = DOMPurify.sanitize(receipts.map((receipt) => {
      const calc = calculateReceipt(receipt);
      const basketIds = BASKETS.filter((basket) => calc.baskets[basket.id].items.length);
      return `
        <article class="receipt-card" data-action="open-receipt" data-receipt-id="${escapeHtml(receipt.id)}" tabindex="0" role="button" aria-label="Open receipt from ${escapeHtml(receipt.merchant || 'store')}">
          <span class="status-pill ${receiptStatus(receipt)}">${statusLabel(receipt)}</span>
          <div class="receipt-card-top">
            <img class="receipt-card-img" src="${escapeHtml(receiptImage(receipt))}" alt="">
            <div class="receipt-card-copy">
              <h3>${escapeHtml(receipt.merchant || 'Scanned receipt')}${receipt.id === state.activeReceiptId ? '<span class="current-tag">Current</span>' : ''}</h3>
              <p>${formatDateShort(receipt.date || localISO())}</p>
              <strong>${formatCurrency(calc.receiptTotal)}</strong>
            </div>
          </div>
          <div class="receipt-card-summary">
            ${basketIds.length ? basketIds.map((basket) => `<span class="mini-basket ${escapeHtml(basket.id)}" style="color:${safeCssColor(basket.color)};background:${safeCssColor(basket.soft, '#e4f3ed')}"><i></i>${escapeHtml(basket.name)} ${formatCurrency(calc.baskets[basket.id].total)}</span>`).join('') : `<span class="mini-basket">No basket assignments yet</span>`}
          </div>
        </article>`;
    }).join(''), PURIFY_CONFIG);
  }

  function openUploadModal() {
    const modal = $('#upload-modal');
    if (!modal.open) modal.showModal();
    closeMobileMenu();
  }

  function closeUploadModal() {
    const modal = $('#upload-modal');
    if (modal.open) modal.close();
  }

  function openReceiptPhoto() {
    const receipt = getReceipt();
    if (!receipt) return;
    $('#receipt-lightbox-image').src = receiptImage(receipt);
    const modal = $('#photo-modal');
    if (!modal.open) modal.showModal();
  }

  function closeReceiptPhoto() {
    const modal = $('#photo-modal');
    if (modal.open) modal.close();
  }

  function openReceipt(id) {
    if (!getReceipt(id)) return;
    state.activeReceiptId = id;
    state.view = 'dashboard';
    persistState();
    renderAll();
    requestAnimationFrame(() => {
      $('#receipt-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function closeCurrentReceipt() {
    if (!state.activeReceiptId) return;
    const receipt = getReceipt();
    state.activeReceiptId = null;
    persistState();
    renderAll();
    toast(`${receipt?.merchant || 'Receipt'} saved. Choose another receipt whenever you are ready.`, 'success');
  }

  function assignItem(itemId, basketId) {
    const receipt = getReceipt();
    const item = receipt?.items.find((entry) => entry.id === itemId);
    if (!item || !BASKETS.some((basket) => basket.id === basketId)) return;
    item.assignedTo = basketId;
    if (receipt.status === 'complete') receipt.status = 'review';
    persistState();
    renderAll();
  }

  function unassignItem(itemId) {
    const receipt = getReceipt();
    const item = receipt?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    item.assignedTo = '';
    item.confirmed = false;
    if (receipt.status === 'complete') receipt.status = 'review';
    persistState();
    renderAll();
    toast('Item moved back to Unassigned.', 'success');
  }

  function toggleConfirm(itemId) {
    const receipt = getReceipt();
    const item = receipt?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    item.confirmed = !item.confirmed;
    if (receipt.status === 'complete') receipt.status = 'review';
    persistState();
    renderAll();
  }

  function confirmAllItems() {
    const receipt = getReceipt();
    if (!receipt) return;
    const calc = calculateReceipt(receipt);
    if (!calc.itemCount || calc.unassigned.length) {
      toast('Assign every item to a basket before confirming all.', 'error');
      return;
    }
    receipt.items.forEach((item) => { item.confirmed = true; });
    persistState();
    renderAll();
    toast('All items confirmed. The receipt is ready to finalize.', 'success');
  }

  function finalizeReceipt() {
    const receipt = getReceipt();
    if (!receipt) return;
    const calc = calculateReceipt(receipt);
    if (!calc.itemCount) {
      toast('Add at least one item before finalizing.', 'error');
      return;
    }
    if (calc.unassigned.length) {
      toast(`${calc.unassigned.length} item${calc.unassigned.length === 1 ? '' : 's'} still need a basket before this receipt can be finalized.`, 'error');
      return;
    }
    const autoConfirmed = Math.max(0, calc.itemCount - calc.confirmedCount);
    receipt.items.forEach((item) => { item.confirmed = true; });
    receipt.status = 'complete';
    persistState();
    renderAll();
    toast(autoConfirmed
      ? `Split finalized. ${autoConfirmed} remaining item${autoConfirmed === 1 ? '' : 's'} confirmed automatically.`
      : 'Split finalized. The totals are ready to track.', 'success');
  }

  function reopenReceipt() {
    const receipt = getReceipt();
    if (!receipt) return;
    receipt.status = 'review';
    persistState();
    renderAll();
    toast('Split reopened for changes.', 'success');
  }

  function renderPeopleEditor() {
    const container = $('#people-editor');
    if (!container || !peopleDraft) return;
    container.innerHTML = DOMPurify.sanitize(peopleDraft.map((member, index) => `
      <div class="person-edit-row" data-person-index="${index}">
        <span class="basket-avatar" style="--member-color:${safeCssColor(member.color)};--member-soft:${safeCssColor(member.soft, '#e4f3ed')}">${escapeHtml((member.name || '?').charAt(0).toUpperCase())}</span>
        <div class="person-edit-fields">
          <label>Name<input data-person-field="name" data-person-index="${index}" type="text" maxlength="32" value="${escapeHtml(member.name || '')}" placeholder="Name"></label>
          <label>Email <span class="optional-label">Optional</span><input data-person-field="email" data-person-index="${index}" type="email" maxlength="120" value="${escapeHtml(member.email || '')}" placeholder="name@example.com"></label>
        </div>
        ${member.id === 'house' ? '<span class="person-role">Shared basket</span>' : `<button class="icon-button person-remove" type="button" data-action="remove-person" data-person-index="${index}" aria-label="Remove ${escapeHtml(member.name || 'person')}">${icon('trash')}</button>`}
      </div>`).join(''), PURIFY_CONFIG);
  }

  function openPeopleEditor() {
    peopleDraft = BASKETS.map((member) => ({ ...member }));
    renderPeopleEditor();
    const modal = $('#people-modal');
    if (!modal.open) modal.showModal();
    closeMobileMenu();
  }

  function closePeopleEditor() {
    const modal = $('#people-modal');
    if (modal.open) modal.close();
    peopleDraft = null;
  }

  function addPersonDraft() {
    if (!peopleDraft) return;
    if (peopleDraft.length >= 6) {
      toast('You can track up to 6 people in this workspace.', 'error');
      return;
    }
    const palette = MEMBER_PALETTE[peopleDraft.length % MEMBER_PALETTE.length];
    peopleDraft.push({ id: uid('member'), name: '', email: '', initial: '?', color: palette.color, soft: palette.soft, role: 'member' });
    renderPeopleEditor();
    window.setTimeout(() => {
      const inputs = $$('[data-person-field="name"]', $('#people-editor'));
      inputs[inputs.length - 1]?.focus();
    }, 20);
  }

  function removePersonDraft(index) {
    if (!peopleDraft) return;
    const member = peopleDraft[index];
    if (!member || member.id === 'house') return;
    const usedInReceipt = state.receipts.some((receipt) => (receipt.items || []).some((item) => item.assignedTo === member.id));
    const usedInRecurring = (state.recurringCharges || []).some((charge) => charge.basketId === member.id);
    if (usedInReceipt || usedInRecurring) {
      toast(`${member.name || 'This person'} has existing expenses. Rename them or move their items first.`, 'error');
      return;
    }
    peopleDraft.splice(index, 1);
    renderPeopleEditor();
  }

  function savePeople() {
    if (!peopleDraft) return;
    const cleaned = peopleDraft.map((member, index) => {
      const name = String(member.name || '').trim();
      return {
        ...member,
        name,
        email: String(member.email || '').trim(),
        initial: String(name.charAt(0) || '?').slice(0, 1).toUpperCase(),
        role: index === 0 ? 'house' : 'member',
        description: index === 0 ? 'Shared home items' : `${name || 'Person'}’s items`
      };
    });
    if (cleaned.some((member) => !member.name)) {
      toast('Every person needs a name.', 'error');
      return;
    }
    const names = cleaned.map((member) => member.name.toLowerCase());
    if (new Set(names).size !== names.length) {
      toast('Each person needs a unique name so their totals stay clear.', 'error');
      return;
    }
    state.members = cleaned;
    BASKETS = state.members.map((member, index) => ({ ...member, label: member.name, description: index === 0 || member.role === 'house' ? 'Shared home items' : `${member.name}’s items` }));
    state.contactEmails = { ...(state.contactEmails || {}) };
    state.members.forEach((member) => {
      if (member.email) state.contactEmails[member.id] = member.email;
    });
    state.receipts.forEach((receipt) => {
      receipt.paymentStatus = { ...defaultPaymentStatus(), ...(receipt.paymentStatus || {}) };
    });
    persistState();
    closePeopleEditor();
    renderAll();
    toast('People and baskets saved. Existing history stayed with the same member IDs.', 'success');
  }

  function reminderDraft(basketId, person = basketId, receiptId = null, mode = 'nudge') {
    const receipt = getReceipt(receiptId || state.activeReceiptId);
    if (!receipt) return null;
    const calc = calculateReceipt(receipt);
    const data = calc.baskets[person];
    if (!data || !data.items.length) return null;
    const personName = basketLabel(person);
    const itemLines = data.items.map((item) => `• ${item.name} — ${formatCurrency(item.price)}`).join('\n');
    const amount = formatCurrency(data.total);
    if (mode === 'nudge') {
      return {
        basketId: person,
        subject: `A very official, extremely casual nudge — ${amount} pending`,
        message: `Hi ${personName},\n\nThis is your official low-stakes nudge: ${amount} from our ${receipt.merchant || 'receipt'} trip on ${formatDateShort(receipt.date || localISO())} is still marked as pending.\n\nNo sirens, no spreadsheet ambush. The receipt is just sitting quietly by the door wearing a tiny hat, waiting for its paid stamp.\n\nIf it slipped through, no stress at all. If it’s already handled, mark it paid and this message will politely disappear into the recycling bin.\n\nYour items:\n${itemLines}\n\nTotal including tax: ${amount}\n\nYou can update it here: ${window.location.origin}\n\nThanks!`
      };
    }
    return {
      basketId: person,
      subject: `Bill Basket reminder — ${amount} for ${receipt.merchant || 'receipt'}`,
      message: `Hi ${personName},\n\nFriendly reminder for your share of the ${receipt.merchant || 'receipt'} receipt from ${formatDateShort(receipt.date || localISO())}:\n\n${itemLines}\n\nTotal including tax: ${amount}\n\nYou can review it in Bill Basket here: ${window.location.origin}\n\nThank you!`
    };
  }

  function recurringNudgeDraft(person, chargeId, date) {
    const charge = (state.recurringCharges || []).find((entry) => entry.id === chargeId);
    if (!charge) return null;
    const personName = basketLabel(person);
    const amount = formatCurrency(charge.amount);
    return {
      basketId: person,
      subject: `A tiny, non-dramatic nudge — ${charge.name} is ${amount}`,
      message: `Hi ${personName},\n\nOfficial low-stakes nudge: ${charge.name} (${amount}, due ${formatDateShort(date)}) is still marked as pending.\n\nNo alarms, no dramatic music. Just a tiny financial paper airplane tapping you on the shoulder.\n\nIf it’s already handled, mark it paid and this little message will fly away quietly.\n\nYou can update it here: ${window.location.origin}\n\nThanks!`
    };
  }

  function fillReminderFields(person = null) {
    const selectedPerson = person || $('#reminder-person-input').value;
    const draft = reminderMode === 'monthly'
      ? monthlyReminderDraft(selectedPerson, reminderScheduleId)
      : reminderMode === 'recurring-nudge'
        ? recurringNudgeDraft(selectedPerson, reminderChargeId, reminderOccurrenceDate)
        : reminderDraft(reminderBasketId, selectedPerson, reminderReceiptId, reminderMode);
    if (!draft) return;
    $('#reminder-email-input').value = state.contactEmails?.[selectedPerson] || reminderScheduleFor(selectedPerson)?.email || '';
    $('#reminder-subject-input').value = draft.subject;
    $('#reminder-message-input').value = draft.message;
    syncReminderScheduleControls(selectedPerson);
  }

  function openMonthlyReminder(scheduleId) {
    const schedule = (state.reminderSchedules || []).find((entry) => entry.id === scheduleId);
    if (!schedule) return;
    const pending = monthlyPendingFor(schedule.personId);
    if (!pending.total) {
      toast('Nothing is pending for this person right now.', 'success');
      return;
    }
    reminderBasketId = schedule.personId;
    reminderReceiptId = null;
    reminderChargeId = null;
    reminderOccurrenceDate = null;
    reminderScheduleId = schedule.id;
    reminderMode = 'monthly';
    const reminderPersonSelect = $('#reminder-person-input');
    if (reminderPersonSelect) {
      reminderPersonSelect.innerHTML = DOMPurify.sanitize(BASKETS.filter((member) => member.id !== 'house')
        .map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`)
        .join(''), PURIFY_CONFIG);
      reminderPersonSelect.value = schedule.personId;
    }
    const modalTitle = $('#reminder-modal-title');
    if (modalTitle) modalTitle.textContent = 'Monthly pending reminder';
    fillReminderFields(schedule.personId);
    const modal = $('#reminder-modal');
    if (!modal.open) modal.showModal();
    closeMobileMenu();
  }

  function openReminder(basketId, receiptId = null, mode = 'nudge') {
    const receipt = getReceipt(receiptId || state.activeReceiptId);
    const draft = reminderDraft(basketId, basketId, receiptId, mode);
    if (!receipt || !draft) {
      toast('Add items to that basket before sending a nudge.', 'error');
      return;
    }
    reminderBasketId = basketId;
    reminderReceiptId = receipt.id;
    reminderMode = mode;
    const reminderPersonSelect = $('#reminder-person-input');
    if (reminderPersonSelect) {
      reminderPersonSelect.innerHTML = DOMPurify.sanitize(BASKETS.filter((member) => member.id !== 'house')
        .map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`)
        .join(''), PURIFY_CONFIG);
      reminderPersonSelect.value = basketId;
    }
    const modalTitle = $('#reminder-modal-title');
    if (modalTitle) modalTitle.textContent = mode === 'nudge' ? 'Send a friendly nudge' : 'Remind someone about a basket';
    $('#reminder-person-input').value = basketId;
    fillReminderFields(basketId);
    const modal = $('#reminder-modal');
    if (!modal.open) modal.showModal();
    closeMobileMenu();
  }

  function openRecurringNudge(chargeId, date) {
    const charge = (state.recurringCharges || []).find((entry) => entry.id === chargeId);
    if (!charge || charge.basketId === 'house') return;
    reminderBasketId = charge.basketId;
    reminderChargeId = charge.id;
    reminderOccurrenceDate = date;
    reminderReceiptId = null;
    reminderMode = 'recurring-nudge';
    const reminderPersonSelect = $('#reminder-person-input');
    if (reminderPersonSelect) {
      reminderPersonSelect.innerHTML = DOMPurify.sanitize(BASKETS.filter((member) => member.id !== 'house')
        .map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`)
        .join(''), PURIFY_CONFIG);
      reminderPersonSelect.value = charge.basketId;
    }
    const modalTitle = $('#reminder-modal-title');
    if (modalTitle) modalTitle.textContent = 'Send a friendly nudge';
    fillReminderFields(charge.basketId);
    const modal = $('#reminder-modal');
    if (!modal.open) modal.showModal();
    closeMobileMenu();
  }

  function closeReminder() {
    const modal = $('#reminder-modal');
    if (modal.open) modal.close();
    reminderBasketId = null;
    reminderReceiptId = null;
    reminderChargeId = null;
    reminderOccurrenceDate = null;
    reminderScheduleId = null;
    reminderMode = 'nudge';
  }

  async function copyReminderMessage() {
    const message = $('#reminder-message-input').value.trim();
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      toast('Reminder message copied.', 'success');
    } catch {
      toast('Could not copy the message. Select the text and copy it manually.', 'error');
    }
  }

  function saveReminderSchedule(person, email, day, markPrepared = false) {
    const existing = reminderScheduleFor(person);
    const schedule = {
      id: existing?.id || reminderScheduleId || uid('reminder'),
      personId: person,
      email,
      dayOfMonth: day,
      active: true,
      lastPreparedMonth: markPrepared ? monthStartISO() : existing?.lastPreparedMonth || null,
      createdAt: existing?.createdAt || new Date().toISOString()
    };
    state.reminderSchedules = [...(state.reminderSchedules || []).filter((entry) => entry.personId !== person), schedule];
    reminderScheduleId = schedule.id;
    persistState();
    renderMonthlyReminders();
    return schedule;
  }

  function persistReminderScheduleControls() {
    const person = $('#reminder-person-input')?.value;
    const repeat = Boolean($('#reminder-repeat-monthly')?.checked);
    const email = $('#reminder-email-input')?.value.trim();
    const day = Number($('#reminder-day-input')?.value) || 1;
    if (!person) return;
    if (repeat) {
      if (!email || !/^\S+@\S+\.\S+$/.test(email)) return;
      saveReminderSchedule(person, email, day, false);
    } else {
      state.reminderSchedules = (state.reminderSchedules || []).filter((entry) => entry.personId !== person);
      persistState();
      renderMonthlyReminders();
    }
  }

  async function sendReminderEmail() {
    const person = $('#reminder-person-input').value;
    const email = $('#reminder-email-input').value.trim();
    const subject = $('#reminder-subject-input').value.trim();
    const message = $('#reminder-message-input').value.trim();
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      $('#reminder-email-input').focus();
      toast('Enter a valid email address first.', 'error');
      return;
    }
    state.contactEmails = { ...(state.contactEmails || {}), [person]: email };
    const member = state.members.find((entry) => entry.id === person);
    if (member) member.email = email;
    const repeatMonthly = Boolean($('#reminder-repeat-monthly')?.checked);
    const reminderDay = Number($('#reminder-day-input')?.value) || Math.min(28, parseLocalDate(localISO()).getDate());
    const existing = reminderScheduleFor(person);
    let schedule = null;
    if (repeatMonthly) {
      schedule = saveReminderSchedule(person, email, reminderDay, reminderMode === 'monthly');
    } else {
      state.reminderSchedules = (state.reminderSchedules || []).filter((entry) => entry.personId !== person);
      persistState();
      renderMonthlyReminders();
    }
    if (!emailSenderConfigured()) {
      toast('Connect an email sender to send directly instead of opening your email app.', 'error');
      openEmailSettings();
      return;
    }
    try {
      await sendEmailThroughProvider(email, basketLabel(person), subject, message);
      if (schedule) {
        schedule.lastSentMonth = monthStartISO();
        schedule.lastSentAt = new Date().toISOString();
        schedule.lastSendError = '';
        persistState();
      }
      renderMonthlyReminders();
      closeReminder();
      toast(`Email sent directly to ${basketLabel(person)}.`, 'success');
    } catch (error) {
      const messageText = error?.text || error?.message || 'Email delivery failed.';
      if (schedule) {
        schedule.lastSendError = messageText;
        persistState();
      }
      toast(`Email could not be sent: ${messageText}`, 'error');
    }
  }

  async function clearWorkspace() {
    if (!window.confirm('Clear the shared household workspace for every signed-in member, including receipts, recurring bills, saved emails, and receipt photos?')) return;
    state = seedState();
    localStorage.removeItem('billBasketState.v1');
    localStorage.removeItem('billBasketState.v2');
    localStorage.removeItem(STORAGE_KEY);
    try {
      const db = await openMediaDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE, 'readwrite');
        tx.objectStore(MEDIA_STORE).clear();
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (error) {
      console.warn('Could not clear cached receipt images', error);
    }
    try {
      if (syncRuntime.ready) {
        const response = await fetch(SYNC_ENDPOINT, {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' }
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'Could not clear the shared workspace.');
        syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
      }
      persistState({ remote: false });
      renderAll();
      toast('Shared workspace cleared for everyone.', 'success');
    } catch (error) {
      persistState();
      renderAll();
      toast(error.message || 'This phone was cleared, but the shared copy could not be cleared.', 'error');
    }
  }

  function openItemEditor(itemId = null) {
    const receipt = getReceipt();
    if (!receipt) return;
    editingReceiptId = receipt.id;
    editingItemId = itemId;
    const existing = itemId ? receipt.items.find((item) => item.id === itemId) : null;
    itemDraft = existing
      ? { ...existing, image: existing.image || productImage(existing.name) }
      : {
          id: uid('item'),
          name: '',
          price: 0,
          qty: 1,
          category: 'other',
          image: PRODUCT_IMAGES.other,
          assignedTo: '',
          confirmed: false,
          confidence: null,
          source: 'manual'
        };
    const itemBasketSelect = $('#item-basket-input');
    itemBasketSelect.innerHTML = DOMPurify.sanitize(`<option value="">Unassigned</option>${BASKETS.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join('')}`, PURIFY_CONFIG);
    $('#item-name-input').value = itemDraft.name || '';
    $('#item-qty-input').value = itemDraft.qty || 1;
    $('#item-price-input').value = Number(itemDraft.price || 0).toFixed(2);
    $('#item-basket-input').value = itemDraft.assignedTo || '';
    $('#item-photo-preview').src = safeImageSrc(itemDraft.image, productImage(itemDraft.name));
    const modal = $('#item-modal');
    if (!modal.open) modal.showModal();
    window.setTimeout(() => $('#item-name-input').focus(), 30);
  }

  function saveItemEditor() {
    const receipt = getReceipt(editingReceiptId);
    if (!receipt || !itemDraft) return;
    const name = $('#item-name-input').value.trim();
    const price = Number($('#item-price-input').value);
    const qty = Number($('#item-qty-input').value) || 1;
    if (!name) {
      $('#item-name-input').focus();
      toast('Give this item a name first.', 'error');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      $('#item-price-input').focus();
      toast('Enter a valid line price.', 'error');
      return;
    }

    const updated = {
      ...itemDraft,
      name,
      price: roundMoney(price),
      qty,
      category: itemDraft.category === 'other' ? findCategory(name) : itemDraft.category,
      image: itemDraft.image || productImage(name),
      assignedTo: $('#item-basket-input').value || '',
      confirmed: itemDraft.confirmed || false
    };

    const wasEditingItem = Boolean(editingItemId);
    if (editingItemId) {
      const index = receipt.items.findIndex((item) => item.id === editingItemId);
      if (index !== -1) receipt.items[index] = updated;
    } else {
      receipt.items.push(updated);
    }
    if (receipt.status === 'complete') receipt.status = 'review';
    persistState();
    closeItemEditor();
    renderAll();
    toast(wasEditingItem ? 'Item updated.' : 'Item added to the receipt.', 'success');
  }

  function closeItemEditor() {
    const modal = $('#item-modal');
    if (modal.open) modal.close();
    editingItemId = null;
    editingReceiptId = null;
    itemDraft = null;
  }

  function deleteEditingItem() {
    if (!editingItemId) {
      closeItemEditor();
      return;
    }
    const receipt = getReceipt(editingReceiptId);
    if (!receipt) return;
    const item = receipt.items.find((entry) => entry.id === editingItemId);
    if (!item) return;
    if (!window.confirm(`Remove “${item.name}” from this receipt?`)) return;
    receipt.items = receipt.items.filter((entry) => entry.id !== editingItemId);
    if (receipt.status === 'complete') receipt.status = 'review';
    persistState();
    closeItemEditor();
    renderAll();
    toast('Item removed from the receipt.', 'success');
  }

  function chooseDay(iso) {
    state.selectedDate = iso;
    const selectedMonth = iso.slice(0, 7);
    if (selectedMonth !== String(state.calendarMonth).slice(0, 7)) {
      state.calendarMonth = monthStartISO(iso);
    }
    persistState();
    renderCalendar();
  }

  function shiftMonth(direction) {
    const date = parseLocalDate(state.calendarMonth || monthStartISO());
    const next = new Date(date.getFullYear(), date.getMonth() + direction, 1, 12);
    state.calendarMonth = localISO(next);
    state.selectedDate = localISO(next);
    persistState();
    renderCalendar();
  }

  function nextDayOfMonth(day) {
    const today = parseLocalDate(localISO());
    let target = new Date(today.getFullYear(), today.getMonth(), Math.min(day, daysInMonth(today.getFullYear(), today.getMonth())), 12);
    if (localISO(target) < localISO(today)) {
      const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1, 12);
      target = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), Math.min(day, daysInMonth(nextMonth.getFullYear(), nextMonth.getMonth())), 12);
    }
    return localISO(target);
  }

  function openRecurringEditor(id = null, templateKey = null) {
    const existing = id ? (state.recurringCharges || []).find((charge) => charge.id === id) : null;
    const template = templateKey ? RECURRING_TEMPLATES.find((item) => item.key === templateKey) : null;
    editingRecurringId = existing?.id || null;
    recurringDraft = existing
      ? { ...existing }
      : {
          id: uid('recurring'),
          name: template && template.key !== 'custom' ? template.name : '',
          amount: '',
          category: template?.category || 'other',
          frequency: 'monthly',
          firstDueDate: nextDayOfMonth(template?.day || 1),
          endDate: '',
          basketId: 'house',
          note: '',
          active: true,
          createdAt: new Date().toISOString()
        };

    $('#recurring-modal-title').textContent = existing ? 'Edit recurring bill' : 'Add a repeating bill';
    const recurringBasketSelect = $('#recurring-basket-input');
    recurringBasketSelect.innerHTML = DOMPurify.sanitize(BASKETS.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join(''), PURIFY_CONFIG);
    $('#recurring-name-input').value = recurringDraft.name || '';
    $('#recurring-amount-input').value = recurringDraft.amount === '' ? '' : Number(recurringDraft.amount || 0).toFixed(2);
    $('#recurring-frequency-input').value = recurringDraft.frequency || 'monthly';
    $('#recurring-first-date-input').value = recurringDraft.firstDueDate || localISO();
    $('#recurring-end-date-input').value = recurringDraft.endDate || '';
    $('#recurring-basket-input').value = recurringDraft.basketId || 'house';
    $('#recurring-category-input').value = recurringDraft.category || 'other';
    $('#recurring-note-input').value = recurringDraft.note || '';
    $('#delete-recurring-button').hidden = !existing;
    const modal = $('#recurring-modal');
    if (!modal.open) modal.showModal();
    closeMobileMenu();
    window.setTimeout(() => {
      if (recurringDraft.name) $('#recurring-amount-input').focus();
      else $('#recurring-name-input').focus();
    }, 30);
  }

  function closeRecurringEditor() {
    const modal = $('#recurring-modal');
    if (modal.open) modal.close();
    editingRecurringId = null;
    recurringDraft = null;
  }

  function saveRecurringBill() {
    const name = $('#recurring-name-input').value.trim();
    const amount = Number($('#recurring-amount-input').value);
    const firstDueDate = $('#recurring-first-date-input').value;
    const endDate = $('#recurring-end-date-input').value;
    if (!name) {
      $('#recurring-name-input').focus();
      toast('Give this recurring bill a name.', 'error');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      $('#recurring-amount-input').focus();
      toast('Enter an amount greater than zero.', 'error');
      return;
    }
    if (!firstDueDate) {
      $('#recurring-first-date-input').focus();
      toast('Choose the first due date.', 'error');
      return;
    }
    if (endDate && endDate < firstDueDate) {
      $('#recurring-end-date-input').focus();
      toast('The end date must be after the first due date.', 'error');
      return;
    }

    const updated = {
      ...(recurringDraft || {}),
      id: editingRecurringId || recurringDraft?.id || uid('recurring'),
      name,
      amount: roundMoney(amount),
      firstDueDate,
      endDate,
      frequency: $('#recurring-frequency-input').value,
      basketId: $('#recurring-basket-input').value,
      category: $('#recurring-category-input').value,
      note: $('#recurring-note-input').value.trim(),
      paidDates: Array.isArray(recurringDraft?.paidDates) ? recurringDraft.paidDates : [],
      active: recurringDraft?.active ?? true,
      createdAt: recurringDraft?.createdAt || new Date().toISOString()
    };

    const wasEditingRecurring = Boolean(editingRecurringId);
    if (editingRecurringId) {
      const index = state.recurringCharges.findIndex((charge) => charge.id === editingRecurringId);
      if (index !== -1) state.recurringCharges[index] = updated;
    } else {
      state.recurringCharges.push(updated);
    }
    persistState();
    closeRecurringEditor();
    renderAll();
    toast(wasEditingRecurring ? 'Recurring bill updated.' : 'Recurring bill added to the schedule.', 'success');
  }

  function deleteRecurringBill() {
    if (!editingRecurringId) {
      closeRecurringEditor();
      return;
    }
    const charge = (state.recurringCharges || []).find((item) => item.id === editingRecurringId);
    if (!charge) return;
    if (!window.confirm(`Delete the recurring bill “${charge.name}”?`)) return;
    state.recurringCharges = state.recurringCharges.filter((item) => item.id !== editingRecurringId);
    persistState();
    closeRecurringEditor();
    renderAll();
    toast('Recurring bill deleted.', 'success');
  }

  function toggleRecurringBill(id) {
    const charge = (state.recurringCharges || []).find((item) => item.id === id);
    if (!charge) return;
    charge.active = charge.active === false;
    persistState();
    renderAll();
    toast(`${charge.name} ${charge.active ? 'resumed' : 'paused'}.`, 'success');
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  async function compressDataUrl(dataUrl, maxDimension = 1600, quality = 0.86) {
    const image = await loadImageElement(dataUrl);
    const ratio = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  }

  async function autoCropReceipt(dataUrl, enhance = true) {
    try {
      const image = await loadImageElement(dataUrl);
      const scale = Math.min(480 / image.naturalWidth, 900 / image.naturalHeight, 1);
      const analysisWidth = Math.max(1, Math.round(image.naturalWidth * scale));
      const analysisHeight = Math.max(1, Math.round(image.naturalHeight * scale));
      const analysisCanvas = document.createElement('canvas');
      analysisCanvas.width = analysisWidth;
      analysisCanvas.height = analysisHeight;
      const analysisContext = analysisCanvas.getContext('2d', { willReadFrequently: true });
      analysisContext.drawImage(image, 0, 0, analysisWidth, analysisHeight);
      const pixels = analysisContext.getImageData(0, 0, analysisWidth, analysisHeight).data;

      const isPaper = (x, y) => {
        const index = (y * analysisWidth + x) * 4;
        const r = pixels[index];
        const g = pixels[index + 1];
        const b = pixels[index + 2];
        const maxChannel = Math.max(r, g, b);
        const minChannel = Math.min(r, g, b);
        return (r + g + b) / 3 > 130 && maxChannel - minChannel < 28;
      };

      const findLongestRun = (values, threshold) => {
        let currentStart = -1;
        let bestStart = -1;
        let bestEnd = -1;
        for (let index = 0; index < values.length; index += 1) {
          if (values[index] > threshold) {
            if (currentStart === -1) currentStart = index;
          } else if (currentStart !== -1) {
            if (bestStart === -1 || index - currentStart > bestEnd - bestStart) {
              bestStart = currentStart;
              bestEnd = index - 1;
            }
            currentStart = -1;
          }
        }
        if (currentStart !== -1 && (bestStart === -1 || values.length - currentStart > bestEnd - bestStart)) {
          bestStart = currentStart;
          bestEnd = values.length - 1;
        }
        return bestStart === -1 ? null : { start: bestStart, end: bestEnd };
      };

      const columnRatios = Array.from({ length: analysisWidth }, (_, x) => {
        let paperPixels = 0;
        for (let y = 0; y < analysisHeight; y += 1) {
          if (isPaper(x, y)) paperPixels += 1;
        }
        return paperPixels / analysisHeight;
      });
      const horizontalRun = findLongestRun(columnRatios, 0.35);
      if (!horizontalRun) return dataUrl;

      const rowRatios = Array.from({ length: analysisHeight }, (_, y) => {
        let paperPixels = 0;
        let totalPixels = 0;
        for (let x = horizontalRun.start; x <= horizontalRun.end; x += 1) {
          if (isPaper(x, y)) paperPixels += 1;
          totalPixels += 1;
        }
        return paperPixels / Math.max(1, totalPixels);
      });
      const verticalRun = findLongestRun(rowRatios, 0.2);
      if (!verticalRun) return dataUrl;

      const scaleX = image.naturalWidth / analysisWidth;
      const scaleY = image.naturalHeight / analysisHeight;
      const padX = (horizontalRun.end - horizontalRun.start + 1) * scaleX * 0.035;
      const padY = (verticalRun.end - verticalRun.start + 1) * scaleY * 0.02;
      const crop = {
        x: Math.max(0, horizontalRun.start * scaleX - padX),
        y: Math.max(0, verticalRun.start * scaleY - padY),
        width: Math.min(image.naturalWidth, (horizontalRun.end - horizontalRun.start + 1) * scaleX + padX * 2),
        height: Math.min(image.naturalHeight, (verticalRun.end - verticalRun.start + 1) * scaleY + padY * 2)
      };
      crop.width = Math.min(crop.width, image.naturalWidth - crop.x);
      crop.height = Math.min(crop.height, image.naturalHeight - crop.y);

      if (crop.width < image.naturalWidth * 0.12 || crop.height < image.naturalHeight * 0.15) return dataUrl;

      const upscale = Math.max(1, Math.min(2, 6000 / crop.height, 1800 / crop.width));
      const outputCanvas = document.createElement('canvas');
      outputCanvas.width = Math.round(crop.width * upscale);
      outputCanvas.height = Math.round(crop.height * upscale);
      const outputContext = outputCanvas.getContext('2d');
      outputContext.fillStyle = '#ffffff';
      outputContext.fillRect(0, 0, outputCanvas.width, outputCanvas.height);
      outputContext.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, outputCanvas.width, outputCanvas.height);
      if (enhance) {
        const enhanced = outputContext.getImageData(0, 0, outputCanvas.width, outputCanvas.height);
        const enhancedPixels = enhanced.data;
        for (let index = 0; index < enhancedPixels.length; index += 4) {
          const gray = 0.299 * enhancedPixels[index] + 0.587 * enhancedPixels[index + 1] + 0.114 * enhancedPixels[index + 2];
          const value = Math.max(0, Math.min(255, Math.round((gray - 180) * 1.8 + 180)));
          enhancedPixels[index] = value;
          enhancedPixels[index + 1] = value;
          enhancedPixels[index + 2] = value;
        }
        outputContext.putImageData(enhanced, 0, 0);
      }
      return outputCanvas.toDataURL('image/jpeg', 0.92);
    } catch (error) {
      console.warn('Automatic receipt crop failed', error);
      return dataUrl;
    }
  }

  async function prepareReceiptFile(file) {
    let displayImage;
    if (file.type === 'application/pdf') {
      if (!window.pdfjsLib) throw new Error('PDF reading is unavailable right now. Upload a screenshot instead.');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pdf = await window.pdfjsLib.getDocument({ data: bytes }).promise;
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 2.5 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const context = canvas.getContext('2d');
      await page.render({ canvasContext: context, viewport }).promise;
      displayImage = await compressDataUrl(canvas.toDataURL('image/jpeg', 0.92), 4000, 0.9);
    } else {
      const isHeic = /heic|heif/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '');
      let original;
      if (isHeic) {
        if (!window.HeicTo) throw new Error('HEIC conversion could not load. Try uploading the photo again.');
        const jpegBlob = await window.HeicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
        original = await readFileAsDataURL(jpegBlob);
      } else {
        original = await readFileAsDataURL(file);
      }
      displayImage = await compressDataUrl(original, 4000, 0.9);
    }
    return { displayImage, ocrImage: await autoCropReceipt(displayImage) };
  }

  async function handleReceiptFile(file) {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast('That file is larger than 15 MB. Try a smaller photo.', 'error');
      return;
    }
    let preparedImage;
    try {
      preparedImage = await prepareReceiptFile(file);
    } catch (error) {
      console.error('Receipt preparation failed', error?.name || '', error?.message || '', error?.stack || '');
      toast(error.message || 'That file could not be opened. Try a JPG or PNG.', 'error');
      return;
    }

    const receiptId = uid('receipt');
    const imageKey = uid('image');
    const receipt = {
      id: receiptId,
      merchant: 'Reading receipt…',
      date: localISO(),
      total: 0,
      imageKey,
      imageUrl: preparedImage.displayImage,
      status: 'review',
      sourceName: file.name || 'receipt photo',
      createdAt: new Date().toISOString(),
      paymentStatus: defaultPaymentStatus(),
      items: []
    };
    state.receipts.unshift(receipt);
    state.activeReceiptId = receiptId;
    state.view = 'dashboard';
    state.calendarMonth = monthStartISO();
    state.selectedDate = localISO();
    state.ocr = {
      receiptId,
      progress: 0.03,
      status: 'Preparing the image…'
    };
    persistState();
    closeUploadModal();
    renderAll();
    requestAnimationFrame(() => $('#receipt-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    await saveReceiptImage(imageKey, preparedImage.displayImage);
    uploadReceiptImage(imageKey, preparedImage.displayImage);
    await runReceiptOcr(receipt, preparedImage.ocrImage);
  }

  function cleanOcrName(value) {
    return String(value || '')
      .replace(/^[^\p{L}\d]+/u, '')
      .replace(/[|:;]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function priceMatches(value) {
    const source = String(value || '')
      .replace(/(\d)[fF]{1,2}(\d{2})/g, '$1.$2')
      .replace(/(\d)[.,]\s+(\d{2})(?!\d)/g, '$1.$2');
    const matches = [];
    const pattern = /(?:USD|EUR|GBP)?\s*[$€£]?\s*(\d{1,5})[.,](\d{2})(?!\d)/gi;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const amount = Number(`${match[1]}.${match[2]}`);
      if (Number.isFinite(amount) && amount > 0 && amount < 100000) {
        matches.push({ amount: roundMoney(amount), index: match.index, length: match[0].length });
      }
    }
    return matches;
  }

  function validReceiptDate(year, month, day) {
    if (year < 1990 || year > new Date().getFullYear() + 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day;
  }

  function parseReceiptDate(fullText) {
    const candidates = [];
    const yearFirst = /\b(20\d{2})[\/.-](\d{1,2})[\/.-](\d{1,2})\b/g;
    let match;
    while ((match = yearFirst.exec(fullText)) !== null) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (validReceiptDate(year, month, day)) candidates.push({ year, month, day, score: 3 });
    }

    const dayOrMonthFirst = /\b(\d{1,2})([\/.-])(\d{1,2})\2(\d{2,4})\b/g;
    const dayFirstLocale = /\b(summe|gesamt|mwst|betrag|totaal|bedrag|datum|kassa|montant|totale|suma|importe|hofer|tesco)\b/i.test(fullText);
    while ((match = dayOrMonthFirst.exec(fullText)) !== null) {
      const first = Number(match[1]);
      const separator = match[2];
      const second = Number(match[3]);
      let year = Number(match[4]);
      if (year < 100) year += 2000;
      const preferDayFirst = first > 12 || (second <= 12 && (separator === '.' || dayFirstLocale));
      const month = preferDayFirst ? second : first;
      const day = preferDayFirst ? first : second;
      if (validReceiptDate(year, month, day)) candidates.push({ year, month, day, score: first > 12 || second > 12 ? 2 : 1 });
    }

    const best = candidates.sort((left, right) => right.score - left.score)[0];
    return best ? `${best.year}-${String(best.month).padStart(2, '0')}-${String(best.day).padStart(2, '0')}` : '';
  }

  function inferReceiptChargeName(fullText) {
    const patterns = [
      { pattern: /\b(gasoline|gallons?|fuel|price\s*\/\s*gal|gas\s+station)\b/i, name: 'Fuel' },
      { pattern: /\b(parking|permit|meter|parkhaus|garage)\b/i, name: 'Parking' },
      { pattern: /\b(toll|turnpike)\b/i, name: 'Toll' },
      { pattern: /\b(electric|electricity|utility|utilities|pg\s*&\s*e|kilowatt|kwh)\b/i, name: 'Electricity' },
      { pattern: /\b(internet|broadband|fiber|wi-?fi)\b/i, name: 'Internet' },
      { pattern: /\b(rent|lease)\b/i, name: 'Rent' },
      { pattern: /\b(hotel|lodging|room\s+charge)\b/i, name: 'Lodging' },
      { pattern: /\b(restaurant|cafe|coffee\s+shop|diner|table\s+\d+)\b/i, name: 'Restaurant charge' },
      { pattern: /\b(subscription|membership)\b/i, name: 'Subscription' },
      { pattern: /\b(insurance|premium)\b/i, name: 'Insurance' }
    ];
    return patterns.find((entry) => entry.pattern.test(fullText))?.name || 'Receipt charge';
  }

  function receiptOcrLanguages(text) {
    const source = String(text || '');
    if (/\b(hofer|summe|gesamt|mwst|betrag|zu\s+zahlen|pfand|joghurt|milch)\b/i.test(source)) return ['eng', 'deu'];
    if (/\b(totaal|bedrag|kassa|datum|te\s+betalen|korting|btw)\b/i.test(source)) return ['eng', 'nld'];
    if (/\b(importe|efectivo|cambio|gracias|factura|cajero)\b/i.test(source)) return ['eng', 'spa'];
    if (/\b(montant|totale|merci|facture|caisse|rendu|tva)\b/i.test(source)) return ['eng', 'fra'];
    return ['eng'];
  }

  function parsedReceiptQuality(parsed) {
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    if (!items.length) return 0;
    const subtotal = items.reduce((sum, item) => sum + Number(item.price || 0), 0);
    const total = Number(parsed?.total) || 0;
    const ratio = total ? subtotal / total : 1;
    const coverage = Math.min(1, ratio);
    const overagePenalty = total && ratio > 1.2 ? (ratio - 1.2) * 24 : 0;
    return items.length * 12 + coverage * 30 + (total ? 6 : 0) - overagePenalty;
  }

  function parsedReceiptCoverage(parsed) {
    const subtotal = (Array.isArray(parsed?.items) ? parsed.items : [])
      .reduce((sum, item) => sum + Number(item.price || 0), 0);
    return parsed?.total ? subtotal / Number(parsed.total) : (parsed?.items?.length ? 1 : 0);
  }

  function parseReceiptText(text, data = {}) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const fullText = lines.join('\n');
    const overallConfidence = Number(data.confidence) || 91;

    let merchant = '';
    const knownMerchants = [
      { pattern: /\bSPROUTS\b/i, name: 'Sprouts Farmers Market' },
      { pattern: /\bTRADER\s*JOE'?S\b/i, name: "Trader Joe's" },
      { pattern: /\bWHOLE\s*FOODS\b/i, name: 'Whole Foods Market' },
      { pattern: /\bTARGET\b/i, name: 'Target' },
      { pattern: /\bCOSTCO\b/i, name: 'Costco' },
      { pattern: /\bSAFEWAY\b/i, name: 'Safeway' },
      { pattern: /\bTESCO\b/i, name: 'Tesco' },
      { pattern: /\bHOFER\b/i, name: 'Hofer' },
      { pattern: /\bSHELL\b/i, name: 'Shell' }
    ];
    const knownMerchant = knownMerchants.find((entry) => entry.pattern.test(fullText));
    if (knownMerchant) {
      merchant = knownMerchant.name;
    } else {
      for (const line of lines.slice(0, 12)) {
        const cleaned = cleanOcrName(line);
        if (/[$€£]/.test(cleaned) || /\d{2,}[\/.-]\d{2,}/.test(cleaned)) continue;
        if (/^[\d\s()+-]+$/.test(cleaned)) continue;
        if (/receipt|invoice|thank you|welcome|tax invoice|customer copy/i.test(cleaned)) continue;
        if (/[a-z]/i.test(cleaned) && cleaned.length >= 3 && cleaned.length <= 58) {
          merchant = cleaned;
          break;
        }
      }
    }
    merchant = merchant ? normalizeTitleCase(merchant) : 'Scanned receipt';

    const date = parseReceiptDate(fullText);
    const totalPattern = /\b(grand\s+[tliyf]otal|[tliyf]otal|amount\s+due|balance\s+due|summe|gesamt|zu\s+zahlen|endbetrag|totaal|te\s+betalen|montant|totale|suma|importe)\b/i;
    const excludedTotalPattern = /\b(subtotal|sub-total|[tliyf]otal\s+savings?|[tliyf]otal\s+discount|tax\s+[tliyf]otal)\b/i;
    let total = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!totalPattern.test(line) || excludedTotalPattern.test(line) || /\b(tax|vat|gst|mwst)\b/i.test(line)) continue;
      const amounts = priceMatches(line);
      const nextAmounts = priceMatches(lines[index + 1] || '');
      const amount = amounts.at(-1)?.amount || nextAmounts[0]?.amount;
      if (amount) total = amount;
    }
    if (!total && /\b(cash|change|payment|paid|visa|mastercard|debit|credit|f?['’]?ay)\b/i.test(fullText)) {
      const amountFrequency = new Map();
      for (const line of lines) {
        if (/\b(tax|vat|gst|mwst)\b/i.test(line) || /\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/.test(line)) continue;
        for (const entry of priceMatches(line)) {
          const key = entry.amount.toFixed(2);
          amountFrequency.set(key, (amountFrequency.get(key) || 0) + 1);
        }
      }
      const repeatedAmount = [...amountFrequency.entries()]
        .filter(([, count]) => count >= 2)
        .sort((left, right) => right[1] - left[1] || Number(right[0]) - Number(left[0]))[0];
      if (repeatedAmount) total = Number(repeatedAmount[0]);
    }

    const categoryHeader = /^(GROCERY|DAIRY|PRODUCE|BAKERY|MEAT|SEAFOOD|FROZEN|PANTRY|HOUSEHOLD|HEALTH|SNACKS?)\s*:?$/i;
    const itemSkipPattern = /\b(subtotal|sub-total|grand\s+[tliyf]otal|[tliyf]otal|summe|gesamt|zu\s+zahlen|endbetrag|totaal|te\s+betalen|montant|totale|suma|importe|tax|vat|mwst|visa|mastercard|amex|discover|cash|change|balance|amount\s+due|credit|debit|savings|discount|member|items?\s+sold|approval|auth|phone|telephone|store\s*#|transaction|thank you|pin|ref#?|reference|issuer|purchase|card|seq|tid|mid|aid|tvr|tsi|arc|iad)\b/i;
    const nonItemPattern = /\b(cashier|operator|register|terminal|merchant\s*id|invoice|receipt|customer\s+copy|address|street|avenue|road|highway|tel|www\.|\.com|date|time)\b/i;
    const items = [];
    const seen = new Set();
    const addItem = (name, price, quantity = 1) => {
      let cleaned = cleanOcrName(name)
        .replace(/^\d{4,}\s+/, '')
        .replace(/^\d+(?:[.,]\d+)?\s*[xX@]\s*/, '')
        .replace(/(?:\s+(?:USD|EUR|GBP)?\s*[$€£]?\s*\d{1,5}[.,]\d{2})+\s*$/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (/^(price|amount|charge|paid)$/i.test(cleaned)) cleaned = inferReceiptChargeName(fullText);
      if (cleaned.length < 2 || cleaned.length > 90 || /^\d[\d\s.,-]*$/.test(cleaned) || itemSkipPattern.test(cleaned)) return;
      const normalizedName = normalizeTitleCase(cleaned);
      const key = `${normalizedName}|${price}`;
      if (seen.has(key) || items.length >= 500) return;
      seen.add(key);
      items.push({
        id: uid('item'),
        name: normalizedName,
        price: roundMoney(price),
        qty: Math.max(0.01, Number(quantity) || 1),
        category: findCategory(normalizedName),
        image: productImage(normalizedName),
        assignedTo: '',
        confirmed: false,
        confidence: Math.max(62, Math.min(99, Math.round(overallConfidence))),
        source: 'ocr'
      });
    };

    let pendingName = '';
    let sawPricedItem = false;
    let reachedPaymentSection = false;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const cleaned = cleanOcrName(line);
      if (categoryHeader.test(cleaned)) {
        pendingName = '';
        continue;
      }
      if (totalPattern.test(cleaned) || /^\s*(?:CREDIT|DEBIT|CASH|PAYMENT|APPROVED|VISA|MASTERCARD|AMEX|QTY|QUANTITY|UNIT\s+PRICE)\b/i.test(cleaned) || /^\s*F?['’]?AY\b/i.test(cleaned)) {
        pendingName = '';
        if (sawPricedItem) reachedPaymentSection = true;
        continue;
      }
      if (reachedPaymentSection || itemSkipPattern.test(cleaned) || nonItemPattern.test(cleaned) || /\b\d{1,2}:\d{2}\b/.test(cleaned) || /\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/.test(cleaned)) continue;

      const amounts = priceMatches(line);
      if (amounts.length) {
        const lastAmount = amounts.at(-1);
        let name = cleanOcrName(line.slice(0, lastAmount.index))
          .replace(/(?:\s+(?:USD|EUR|GBP)?\s*[$€£]?\s*\d{1,5}[.,]\d{2})+\s*$/gi, '')
          .trim();
        let quantity = 1;
        let linePrice = lastAmount.amount;
        const quantityMatch = name.match(/^(\d{1,2}(?:[.,]\d+)?)\s*[xX]\s*(.+)$/);
        if (quantityMatch) {
          quantity = Number(quantityMatch[1].replace(',', '.')) || 1;
          name = quantityMatch[2];
        } else if (/^\d{1,2}\s+[A-Za-z]/.test(name) && amounts.length > 1) {
          const leadingQuantity = name.match(/^(\d{1,2})\s+(.+)$/);
          if (leadingQuantity) {
            quantity = Number(leadingQuantity[1]) || 1;
            name = leadingQuantity[2];
          }
        } else {
          const trailingQuantity = name.match(/^(.+?[A-Za-z])\s+(\d{1,2})$/);
          if (trailingQuantity) {
            const candidateQuantity = Number(trailingQuantity[2]) || 1;
            if (candidateQuantity > 1 && total && Math.abs(lastAmount.amount * candidateQuantity - total) <= 0.02) {
              quantity = candidateQuantity;
              name = trailingQuantity[1];
              linePrice = total;
            }
          }
        }
        if ((!name || /^[$€£\d.,\s@xX-]+$/.test(name)) && pendingName) name = pendingName;
        if (quantity === 1) {
          const pendingQuantity = name.match(/^(.+?[A-Za-z])\s+(\d{1,2})$/);
          if (pendingQuantity) {
            const candidateQuantity = Number(pendingQuantity[2]) || 1;
            if (candidateQuantity > 1 && total && Math.abs(linePrice * candidateQuantity - total) <= 0.02) {
              quantity = candidateQuantity;
              name = pendingQuantity[1];
              linePrice = total;
            }
          }
        }
        if (name) {
          addItem(name, linePrice, quantity);
          sawPricedItem = true;
        }
        pendingName = '';
        continue;
      }

      if (/[a-z]/i.test(cleaned) && cleaned.length >= 3 && cleaned.length <= 90 && !/^\W+$/.test(cleaned)) {
        pendingName = cleaned;
      }
    }

    if (!total) {
      const serviceName = inferReceiptChargeName(fullText);
      const explicitChargeLine = lines.find((line) => /\b(price|amount|charge|paid|pre-?pay|sale)\b/i.test(line) && priceMatches(line).length);
      if (serviceName !== 'Receipt charge' || explicitChargeLine) {
        const amounts = lines.flatMap((line) => priceMatches(line).map((entry) => entry.amount));
        if (amounts.length) total = Math.max(...amounts);
      }
    }

    const parsedSubtotal = roundMoney(items.reduce((sum, item) => sum + item.price, 0));
    if (total && items.length > 1 && parsedSubtotal > total * 1.8) {
      const exactTotalItems = items
        .filter((item) => Math.abs(item.price - total) <= 0.02)
        .sort((left, right) => {
          const score = (item) => (item.qty > 1 ? 100 : 0) + item.name.replace(/[^a-z]/gi, '').length - (/qty|total|pay|change/i.test(item.name) ? 100 : 0);
          return score(right) - score(left);
        });
      if (exactTotalItems.length) {
        items.splice(0, items.length, exactTotalItems[0]);
      }
    }

    if (!items.length && total) addItem(inferReceiptChargeName(fullText), total);

    return {
      merchant,
      date,
      total: roundMoney(total),
      items
    };
  }

  async function getPaddleOcr() {
    if (!paddleOcrPromise) {
      const packageReady = Promise.resolve().then(() => {
          const PaddleOCR = window.PaddleOCR;
          if (!PaddleOCR) throw new Error('The receipt scanner did not load.');
          return { PaddleOCR };
        });
      paddleOcrPromise = packageReady
        .then(async ({ PaddleOCR }) => {
          updateOcrUI(0.16, 'Loading the high-accuracy scanner…');
          const modelBase = new URL('assets/ocr-models/', window.location.href).href;
          return PaddleOCR.create({
            lang: 'en',
            textDetectionModelName: 'PP-OCRv5_mobile_det',
            textDetectionModelAsset: { url: `${modelBase}PP-OCRv5_mobile_det_onnx_infer.tar` },
            textRecognitionModelName: 'PP-OCRv5_mobile_rec',
            textRecognitionModelAsset: { url: `${modelBase}PP-OCRv5_mobile_rec_onnx_infer.tar` },
            ortOptions: {
              wasmPaths: new URL('assets/vendor/ort/', window.location.href).href,
              backend: 'wasm',
              numThreads: 1
            }
          });
        })
        .catch((error) => {
          paddleOcrPromise = null;
          throw error;
        });
    }
    return paddleOcrPromise;
  }

  async function runPaddleReceiptOcr(imageUrl) {
    const ocr = await getPaddleOcr();
    updateOcrUI(0.48, 'Enhancing the receipt image…');
    const image = await loadImageElement(imageUrl);
    updateOcrUI(0.62, 'Reading items and prices…');
    const [result] = await ocr.predict(image);
    const items = Array.isArray(result?.items) ? result.items : [];
    const text = items.map((item) => item.text || '').filter(Boolean).join('\n');
    const confidence = items.length
      ? items.reduce((sum, item) => sum + Number(item.score || 0), 0) / items.length * 100
      : 0;
    return { text, confidence };
  }

  async function applyParsedReceipt(receipt, parsed, sourceLabel = 'receipt photo') {
    const itemSubtotal = parsed.items.reduce((sum, item) => sum + item.price, 0);
    receipt.merchant = parsed.merchant || 'Scanned receipt';
    receipt.date = parsed.date || localISO();
    receipt.total = parsed.total || roundMoney(itemSubtotal);
    receipt.items = parsed.items;
    receipt.status = 'review';
    receipt.paymentStatus = { ...defaultPaymentStatus(), ...(receipt.paymentStatus || {}) };
    receipt.sourceName = receipt.sourceName || sourceLabel;
    if (parsed.date && parsed.date !== localISO()) {
      state.selectedDate = parsed.date;
      state.calendarMonth = monthStartISO(parsed.date);
    }
    state.ocr = null;
    persistState();
    renderAll();
    if (parsed.items.length) {
      toast(`Found ${parsed.items.length} line item${parsed.items.length === 1 ? '' : 's'}. Check the matches, then sort them.`, 'success');
      const newDrifts = buildPriceDriftEvents().filter((event) => event.current.receiptId === receipt.id);
      if (newDrifts.length) {
        const first = newDrifts[0];
        toast(`Price drift noted: ${first.name} ${first.change > 0 ? 'up' : 'down'} ${formatCurrency(Math.abs(first.change))} (${first.percent > 0 ? '+' : ''}${first.percent.toFixed(1)}%).`, 'success');
      }
    } else {
      toast('Photo saved, but no line items were clear enough. Add them manually below.', 'error');
    }
  }

  async function runReceiptOcr(receipt, ocrImageUrl = null) {
    const imageUrl = ocrImageUrl || receipt.imageUrl;
    const localOcrParams = new URLSearchParams(window.location.search);
    const forceBackupScanner = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)
      && localOcrParams.get('ocr') === 'tesseract';
    const forcedLanguage = /^(deu|nld|spa|fra)$/.test(localOcrParams.get('ocr_lang') || '') ? localOcrParams.get('ocr_lang') : '';
    let paddleCandidate = null;
    let fallbackLanguages = forcedLanguage ? ['eng', forcedLanguage] : ['eng'];
    if (!forceBackupScanner) {
      try {
        updateOcrUI(0.05, 'Starting the receipt reader…');
        const paddleResult = await runPaddleReceiptOcr(imageUrl);
        updateOcrUI(0.82, 'Checking the detected items…');
        const parsedPaddle = parseReceiptText(paddleResult.text, { confidence: paddleResult.confidence });
        paddleCandidate = parsedPaddle;
        fallbackLanguages = receiptOcrLanguages(paddleResult.text);
        let coverage = parsedReceiptCoverage(parsedPaddle);
        if (parsedPaddle.items.length && coverage < 0.45 && imageUrl !== receipt.imageUrl) {
          updateOcrUI(0.86, 'Checking the full photo for missed lines…');
          const fullPhotoResult = await runPaddleReceiptOcr(receipt.imageUrl);
          const fullPhotoParsed = parseReceiptText(fullPhotoResult.text, { confidence: fullPhotoResult.confidence });
          if (parsedReceiptQuality(fullPhotoParsed) > parsedReceiptQuality(paddleCandidate)) {
            paddleCandidate = fullPhotoParsed;
            coverage = parsedReceiptCoverage(fullPhotoParsed);
          }
          fallbackLanguages = receiptOcrLanguages(`${paddleResult.text}\n${fullPhotoResult.text}`);
        }
        if (paddleCandidate.items.length && (!paddleCandidate.total || coverage >= 0.45)) {
          await applyParsedReceipt(receipt, paddleCandidate);
          return;
        }
      } catch (error) {
        console.warn('High-accuracy OCR unavailable; using fallback.', error?.message || error);
      }
    }

    if (!window.Tesseract) {
      await applyParsedReceipt(receipt, { merchant: 'Scanned receipt', date: localISO(), total: 0, items: [] });
      return;
    }

    try {
      updateOcrUI(0.12, 'Using the backup scanner…');
      const workerPath = new URL(TESSERACT_WORKER, window.location.href).href;
      const corePath = new URL(TESSERACT_CORE, window.location.href).href.replace(/\/$/, '');
      const langPath = new URL(TESSERACT_LANG, window.location.href).href.replace(/\/$/, '');
      const logger = (message) => {
        const statusMap = {
          'loading tesseract core': 'Loading the receipt reader…',
          'initializing tesseract': 'Starting the scanner…',
          'loading language traineddata': 'Loading the language model…',
          'initializing api': 'Preparing recognition…',
          'recognizing text': 'Reading items and prices…'
        };
        const status = statusMap[message.status] || 'Reading your receipt…';
        updateOcrUI(0.12 + Math.max(0, Math.min(1, message.progress || 0)) * 0.82, status);
      };
      const worker = await window.Tesseract.createWorker(
        fallbackLanguages,
        window.Tesseract.OEM?.LSTM_ONLY || 1,
        {
          workerPath,
          corePath,
          langPath,
          gzip: true,
          logger
        }
      );
      const candidates = [paddleCandidate].filter(Boolean);
      try {
        await worker.setParameters({
          tessedit_pageseg_mode: window.Tesseract.PSM?.SINGLE_BLOCK || '6',
          preserve_interword_spaces: '1'
        });
        const croppedResult = await worker.recognize(imageUrl);
        if (forceBackupScanner) console.info('Backup OCR cropped text', croppedResult.data.text);
        const croppedParsed = parseReceiptText(croppedResult.data.text, croppedResult.data);
        candidates.push(croppedParsed);

        const croppedIsWeak = parsedReceiptQuality(croppedParsed) < 60
          || parsedReceiptCoverage(croppedParsed) < 0.35
          || Number(croppedResult.data.confidence || 0) < 75;
        if (croppedIsWeak && imageUrl !== receipt.imageUrl) {
          updateOcrUI(0.68, 'Trying the natural receipt colors…');
          const naturalCropUrl = await autoCropReceipt(receipt.imageUrl, false);
          if (naturalCropUrl !== receipt.imageUrl && naturalCropUrl !== imageUrl) {
            const naturalResult = await worker.recognize(naturalCropUrl);
            if (forceBackupScanner) console.info('Backup OCR natural crop text', naturalResult.data.text);
            candidates.push(parseReceiptText(naturalResult.data.text, naturalResult.data));
          }
        }
        if (imageUrl !== receipt.imageUrl && (croppedIsWeak || parsedReceiptQuality(paddleCandidate) < 45)) {
          updateOcrUI(0.76, 'Checking the full photo for missed lines…');
          await worker.setParameters({
            tessedit_pageseg_mode: window.Tesseract.PSM?.SPARSE_TEXT || '11',
            preserve_interword_spaces: '1'
          });
          const fullResult = await worker.recognize(receipt.imageUrl);
          if (forceBackupScanner) console.info('Backup OCR full text', fullResult.data.text);
          candidates.push(parseReceiptText(fullResult.data.text, fullResult.data));
        }
      } finally {
        await worker.terminate();
      }
      let bestParsed = candidates.reduce((best, candidate) => (
        parsedReceiptQuality(candidate) > parsedReceiptQuality(best) ? candidate : best
      ), candidates[0] || { merchant: 'Scanned receipt', date: localISO(), total: 0, items: [] });
      const candidateTotals = candidates
        .filter((candidate) => candidate?.items?.length && Number(candidate.total) > 0)
        .map((candidate) => Number(candidate.total));
      const totalsDisagree = candidateTotals.length > 1
        && Math.max(...candidateTotals) - Math.min(...candidateTotals) > 0.02;
      if (totalsDisagree && parsedReceiptQuality(paddleCandidate) < 45) {
        bestParsed = { ...bestParsed, total: 0, items: [] };
      }
      await applyParsedReceipt(receipt, bestParsed);
    } catch (error) {
      console.error('OCR failed', error);
      if (paddleCandidate?.items?.length) {
        await applyParsedReceipt(receipt, paddleCandidate);
        return;
      }
      state.ocr = null;
      receipt.merchant = receipt.merchant === 'Reading receipt…' ? 'New receipt' : receipt.merchant;
      persistState();
      renderAll();
      toast('Could not read that photo. It is saved so you can add items manually.', 'error');
    }
  }

  function handleItemPhoto(file) {
    if (!file || !itemDraft) return;
    readFileAsDataURL(file)
      .then((dataUrl) => compressDataUrl(dataUrl, 500, 0.82))
      .then((compressed) => {
        itemDraft.image = compressed;
        $('#item-photo-preview').src = compressed;
        toast('Product photo attached.', 'success');
      })
      .catch(() => toast('That photo could not be loaded.', 'error'));
  }

  function closeMobileMenu() {
    $('#sidebar')?.classList.remove('is-open');
    $('#mobile-scrim')?.classList.remove('is-visible');
  }

  function handleDragStart(event) {
    const draggable = event.target.closest('[data-drag-item]');
    if (!draggable) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggable.dataset.dragItem);
    draggable.classList.add('is-dragging');
  }

  function handleDragEnd(event) {
    const draggable = event.target.closest('[data-drag-item]');
    if (draggable) draggable.classList.remove('is-dragging');
    $$('.is-drop-target').forEach((element) => element.classList.remove('is-drop-target'));
  }

  function handleDragOver(event) {
    const dropzone = event.target.closest('[data-drop-basket]');
    if (!dropzone) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    $$('.is-drop-target').forEach((element) => {
      if (element !== dropzone) element.classList.remove('is-drop-target');
    });
    dropzone.classList.add('is-drop-target');
  }

  function handleDragLeave(event) {
    const dropzone = event.target.closest('[data-drop-basket]');
    if (!dropzone || dropzone.contains(event.relatedTarget)) return;
    dropzone.classList.remove('is-drop-target');
  }

  function handleDrop(event) {
    const dropzone = event.target.closest('[data-drop-basket]');
    if (!dropzone) return;
    event.preventDefault();
    const itemId = event.dataTransfer.getData('text/plain');
    const basketId = dropzone.dataset.dropBasket;
    if (basketId) {
      assignItem(itemId, basketId);
    } else {
      unassignItem(itemId);
    }
    $$('.is-drop-target').forEach((element) => element.classList.remove('is-drop-target'));
  }

  function handleAction(action, target) {
    switch (action) {
      case 'cycle-theme':
        cycleTheme();
        break;
      case 'open-upload':
        openUploadModal();
        break;
      case 'manage-people':
        openPeopleEditor();
        break;
      case 'install-app':
        installApp();
        break;
      case 'add-person':
        addPersonDraft();
        break;
      case 'remove-person':
        removePersonDraft(Number(target.dataset.personIndex));
        break;
      case 'save-people':
        savePeople();
        break;
      case 'open-reminder':
        openReminder(target.dataset.basket, target.dataset.receiptId || null, target.dataset.mode || 'nudge');
        break;
      case 'toggle-payment':
        togglePaymentStatus(target.dataset.receiptId, target.dataset.basket);
        break;
      case 'toggle-recurring-payment':
        toggleRecurringOccurrencePayment(target.dataset.recurringId, target.dataset.date);
        break;
      case 'open-recurring-nudge':
        openRecurringNudge(target.dataset.recurringId, target.dataset.date);
        break;
      case 'prepare-monthly-reminder':
        openMonthlyReminder(target.dataset.scheduleId);
        break;
      case 'open-email-settings':
        openEmailSettings();
        break;
      case 'save-email-settings':
        saveEmailSettings();
        break;
      case 'clear-email-settings':
        clearEmailSettings();
        break;
      case 'refresh-monthly-reminders':
        renderMonthlyReminders();
        toast('Monthly pending amounts refreshed.', 'success');
        break;
      case 'send-reminder':
        sendReminderEmail();
        break;
      case 'copy-reminder':
        copyReminderMessage();
        break;
      case 'clear-workspace':
        clearWorkspace();
        break;
      case 'open-recurring':
        openRecurringEditor();
        break;
      case 'edit-recurring':
        openRecurringEditor(target.dataset.recurringId);
        break;
      case 'use-recurring-template':
        openRecurringEditor(null, target.dataset.template);
        break;
      case 'save-recurring':
        saveRecurringBill();
        break;
      case 'delete-recurring':
        deleteRecurringBill();
        break;
      case 'toggle-recurring':
        toggleRecurringBill(target.dataset.recurringId);
        break;
      case 'open-receipt':
        openReceipt(target.dataset.receiptId);
        break;
      case 'close-receipt':
        closeCurrentReceipt();
        break;
      case 'view-receipts':
        setView('receipts');
        break;
      case 'open-receipt-photo':
        openReceiptPhoto();
        break;
      case 'close-photo':
        closeReceiptPhoto();
        break;
      case 'assign-item':
        assignItem(target.dataset.itemId, target.dataset.basket);
        break;
      case 'unassign-item':
        unassignItem(target.dataset.itemId);
        break;
      case 'toggle-confirm':
        toggleConfirm(target.dataset.itemId);
        break;
      case 'finalize-receipt':
        finalizeReceipt();
        break;
      case 'confirm-all-items':
        confirmAllItems();
        break;
      case 'reopen-receipt':
        reopenReceipt();
        break;
      case 'add-item':
        openItemEditor();
        break;
      case 'open-item':
        openItemEditor(target.dataset.itemId);
        break;
      case 'save-item':
        saveItemEditor();
        break;
      case 'delete-item':
        deleteEditingItem();
        break;
      case 'select-day':
        chooseDay(target.dataset.date);
        break;
      case 'prev-month':
        shiftMonth(-1);
        break;
      case 'next-month':
        shiftMonth(1);
        break;
      case 'this-month':
        state.calendarMonth = monthStartISO();
        state.selectedDate = localISO();
        persistState();
        renderCalendar();
        break;
      default:
        break;
    }
  }

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const viewLink = event.target.closest('[data-view-link]');
      if (viewLink) {
        event.preventDefault();
        setView(viewLink.dataset.viewLink);
        return;
      }

      const actionTarget = event.target.closest('[data-action]');
      if (actionTarget) {
        const action = actionTarget.dataset.action;
        if (action === 'open-receipt') event.preventDefault();
        handleAction(action, actionTarget);
      }
    });

    document.addEventListener('keydown', (event) => {
      const card = event.target.closest('[data-action="open-receipt"]');
      if (card && event.target === card && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        openReceipt(card.dataset.receiptId);
      }
    });

    appMain.addEventListener('dragstart', handleDragStart);
    appMain.addEventListener('dragend', handleDragEnd);
    appMain.addEventListener('dragover', handleDragOver);
    appMain.addEventListener('dragleave', handleDragLeave);
    appMain.addEventListener('drop', handleDrop);

    $('#receipt-input').addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      handleReceiptFile(file);
    });

    $('#camera-input').addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      handleReceiptFile(file);
    });

    const dropzone = $('#dropzone');
    dropzone.addEventListener('dragover', (event) => {
      event.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', (event) => {
      event.preventDefault();
      dropzone.classList.remove('is-dragover');
      handleReceiptFile(event.dataTransfer.files?.[0]);
    });

    $('#item-photo-input').addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      handleItemPhoto(file);
    });

    $('#item-form').addEventListener('submit', (event) => {
      event.preventDefault();
      saveItemEditor();
    });

    $('#recurring-form').addEventListener('submit', (event) => {
      event.preventDefault();
      saveRecurringBill();
    });

    $('#people-editor').addEventListener('input', (event) => {
      const field = event.target.dataset.personField;
      const index = Number(event.target.dataset.personIndex);
      if (!field || !peopleDraft || !peopleDraft[index]) return;
      peopleDraft[index][field] = event.target.value;
      if (field === 'name') {
        peopleDraft[index].initial = String(event.target.value.charAt(0) || '?').toUpperCase();
      }
    });

    $('#reminder-person-input').addEventListener('change', (event) => {
      fillReminderFields(event.target.value);
    });

    $('#reminder-email-input').addEventListener('change', (event) => {
      const person = $('#reminder-person-input').value;
      state.contactEmails = { ...(state.contactEmails || {}), [person]: event.target.value.trim() };
      persistState();
      persistReminderScheduleControls();
    });
    $('#reminder-repeat-monthly').addEventListener('change', persistReminderScheduleControls);
    $('#reminder-day-input').addEventListener('change', persistReminderScheduleControls);

    $('#receipt-search').addEventListener('input', (event) => {
      renderReceiptLibrary(event.target.value, $('#receipt-filter').value);
    });
    $('#receipt-filter').addEventListener('change', (event) => {
      renderReceiptLibrary($('#receipt-search').value, event.target.value);
    });

    appMain.addEventListener('change', (event) => {
      if (event.target.id === 'workspace-receipt-select') {
        openReceipt(event.target.value);
      }
    });

    $('#menu-button').addEventListener('click', () => {
      $('#sidebar').classList.add('is-open');
      $('#mobile-scrim').classList.add('is-visible');
    });
    $('#mobile-scrim').addEventListener('click', closeMobileMenu);

    $('#upload-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeUploadModal();
    });
    $('#item-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeItemEditor();
    });
    $('#recurring-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeRecurringEditor();
    });
    $('#reminder-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeReminder();
    });
    $('#people-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closePeopleEditor();
    });
    $('#email-settings-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeEmailSettings();
    });
    $('#install-help-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) event.currentTarget.close();
    });
    $('#photo-modal').addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeReceiptPhoto();
    });
  }

  async function init() {
    initTheme();
    state = loadState();
    BASKETS = state.members.map((member, index) => ({ ...member, label: member.name, description: index === 0 || member.role === 'house' ? 'Shared home items' : `${member.name}’s items` }));
    bindEvents();
    renderAll();
    persistState({ remote: false });
    hydrateReceiptImages();
    window.setInterval(() => {
      if (state?.reminderSchedules?.length) renderMonthlyReminders();
    }, 5 * 60 * 1000);
    window.addEventListener('online', () => {
      if (syncRuntime.ready) pullSharedState(true).then(() => queueSharedSave(0));
      else initializeSharedSync();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) pullSharedState(true);
    });
    initializeSharedSync();
    initPwa();
  }

  init();
})();
