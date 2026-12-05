(async () => {
  'use strict';

  const householdApp = document.querySelector('[data-household-app]');
  if (!householdApp) return;

  const DOMPurify = window.DOMPurify;
  const ReceiptIntelligence = window.BillBasketReceiptIntelligence;
  const PURIFY_CONFIG = Object.freeze({
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    ADD_ATTR: ['target', 'aria-current']
  });
  if (!DOMPurify || typeof DOMPurify.sanitize !== 'function') {
    throw new Error('HTML sanitizer unavailable.');
  }
  DOMPurify.addHook('uponSanitizeAttribute', (node, attribute) => {
    if (node.localName === 'use' && /^(?:xlink:)?href$/.test(attribute.attrName)) {
      if (!/^#i-[a-z-]+$/.test(attribute.attrValue)) attribute.keepAttr = false;
    }
  });
  if (!ReceiptIntelligence || typeof ReceiptIntelligence.enrichReceipt !== 'function') {
    throw new Error('Receipt intelligence unavailable.');
  }

  const [{ allocateReceipt, settleReceipt }, { retailerProductForItem }] = await Promise.all([
    import('./receipt-allocation.mjs?v=1'),
    import('./retailer-products.mjs?v=1'),
  ]);

  const householdSuffix = householdApp.dataset.householdId === 'primary'
    ? '' : `.${householdApp.dataset.householdId}`;
  const STORAGE_KEY = `billBasketState.v3${householdSuffix}`;
  const MEDIA_DB = `billBasketMedia.v3${householdSuffix}`;
  const MEDIA_STORE = 'receiptImages';
  const RECEIPT_PLACEHOLDER_IMAGE = 'assets/receipt-placeholder.svg';
  const PRODUCT_PLACEHOLDER_IMAGE = 'assets/product-placeholder.svg';
  const PDF_WORKER = 'assets/vendor/pdf.worker.min.js';
  const TESSERACT_WORKER = 'assets/vendor/tesseract/worker.min.js';
  const TESSERACT_CORE = 'assets/vendor/tesseract-core';
  const TESSERACT_LANG = 'assets/vendor/tessdata';
  const SYNC_ENDPOINT = '/api/sync';
  const MEDIA_ENDPOINT = '/api/media';
  const GMAIL_STATUS_ENDPOINT = '/api/gmail/status';
  const GMAIL_SEND_ENDPOINT = '/api/gmail/send';
  const INVITE_RESUME_KEY = `billBasketInviteResume${householdSuffix}`;
  const LEGACY_BASKET_IDS = Object.fromEntries([['YWx5c2U=', 'person-a'], ['c2ViYXM=', 'person-b']]);
  const syncRuntime = {
    revision: 0,
    ready: false,
    saving: false,
    dirty: false,
    saveTimer: null,
    pollTimer: null,
    user: null,
    identityPrompted: false,
    claimingIdentity: false,
    deletingReceipt: false
  };
  const gmailRuntime = { loading: true, configured: false, connected: false, senderEmail: '', connectedAt: '', lastError: '' };
  const THEME_KEY = 'billBasketTheme.v1';
  const THEME_MODES = ['auto', 'light', 'dark'];
  const THEME_LABELS = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  const THEME_ICONS = { auto: '#i-auto-theme', light: '#i-sun', dark: '#i-moon' };
  const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  let themeMode = 'auto';
  let activeDrag = null;
  let suppressDragClickUntil = 0;
  let preparingReceipt = false;
  let lastAssignment = null;
  let receiptToDelete = null;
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
  let monthlyReminderMarkup = '';
  let peopleDraft = null;
  let submittingInvite = false;
  const peopleInvites = new Map();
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

  function productImage() {
    return PRODUCT_PLACEHOLDER_IMAGE;
  }

  function itemHasVerifiedPhoto(item) {
    const source = String(item?.image || '');
    return /^data:image\/(?:jpeg|png|webp);base64,/i.test(source)
      || /^\/api\/products\/\d{8,14}\/image$/i.test(source)
      || /^\/api\/media\/product-[a-z0-9-]{8,100}$/i.test(source);
  }

  function suggestedRetailProduct(receipt, item) {
    if (!item || item.barcode || itemHasVerifiedPhoto(item)) return null;
    const store = ReceiptIntelligence.identifyStore(receipt?.merchant)?.id;
    return store && (retailerProductForItem(store, item.name) || retailerProductForItem(store, item.rawName || ''));
  }

  function itemPhotoSource(item, receipt = getReceipt()) {
    const suggestion = suggestedRetailProduct(receipt, item);
    if (suggestion) return `/api/products/${suggestion.barcode}/image`;
    return safeImageSrc(item.image, PRODUCT_PLACEHOLDER_IMAGE);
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
      productLibrary: [],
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
      qty: Math.max(0.01, Math.min(999, Number(item?.qty) || 1)),
      rawName: String(item?.rawName || item?.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 240),
      barcode: /^\d{8,14}$/.test(String(item?.barcode || '')) ? String(item.barcode) : '',
      assignedTo: normalizeBasketId(item?.assignedTo),
      confirmed: Boolean(item?.confirmed),
      needsAction: Boolean(item?.needsAction),
      reviewReason: String(item?.reviewReason || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500),
      recognitionMethod: ['ocr', 'starter', 'household', 'barcode', 'arithmetic', 'manual', 'user-confirmed'].includes(item?.recognitionMethod)
        ? item.recognitionMethod
        : (item?.source === 'manual' ? 'manual' : 'ocr'),
      matchScore: Math.max(0, Math.min(1, Number(item?.matchScore) || 0)),
      inferredPrice: Boolean(item?.inferredPrice)
    }));
    const reconciliation = receipt?.reconciliation && typeof receipt.reconciliation === 'object'
      ? {
          status: String(receipt.reconciliation.status || '').slice(0, 32),
          needsAction: Boolean(receipt.reconciliation.needsAction),
          itemsTotal: roundMoney(Math.max(0, Number(receipt.reconciliation.itemsTotal) || 0)),
          total: roundMoney(Math.max(0, Number(receipt.reconciliation.total) || 0)),
          subtotal: roundMoney(Math.max(0, Number(receipt.reconciliation.subtotal) || 0)),
          tax: roundMoney(Math.max(0, Number(receipt.reconciliation.tax) || 0)),
          difference: roundMoney(Number(receipt.reconciliation.difference) || 0),
          message: String(receipt.reconciliation.message || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500)
        }
      : null;
    return {
      ...receipt,
      id: normalizeEntityId(receipt?.id, 'receipt'),
      merchant: String(receipt?.merchant || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(receipt?.date || '')) ? receipt.date : localISO(),
      status: receipt?.status === 'complete' ? 'complete' : 'review',
      total: roundMoney(Math.max(0, Number(receipt?.total) || 0)),
      subtotal: roundMoney(Math.max(0, Number(receipt?.subtotal) || 0)),
      tax: roundMoney(Math.max(0, Number(receipt?.tax) || 0)),
      storeId: String(receipt?.storeId || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40),
      totalInferred: Boolean(receipt?.totalInferred),
      items,
      reconciliation,
      paidBy: normalizeBasketId(receipt?.paidBy),
      houseSplitMembers: Array.isArray(receipt?.houseSplitMembers)
        ? [...new Set(receipt.houseSplitMembers.slice(0, 32).map(normalizeBasketId).filter(Boolean))] : [],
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
      loaded.view = ['dashboard', 'balances', 'calendar', 'recurring', 'receipts'].includes(loaded.view) ? loaded.view : 'dashboard';
      loaded.calendarMonth = loaded.calendarMonth || monthStartISO();
      loaded.selectedDate = loaded.selectedDate || localISO();
      loaded.recurringCharges = Array.isArray(loaded.recurringCharges)
        ? loaded.recurringCharges.map(normalizeRecurringCharge)
        : [];
      loaded.reminderSchedules = Array.isArray(loaded.reminderSchedules)
        ? loaded.reminderSchedules.map(normalizeReminderSchedule)
        : [];
      loaded.productLibrary = ReceiptIntelligence.normalizeProductLibrary(loaded.productLibrary);
      delete loaded.emailSettings;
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
        productLibrary: state.productLibrary || [],
        members: state.members || DEFAULT_MEMBERS,
        contactEmails: state.contactEmails || {},
        receipts: state.receipts.map((receipt) => {
          const rest = { ...receipt };
          delete rest.imageUrl;
          delete rest.sampleImage;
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
      productLibrary: state.productLibrary || [],
      members: state.members || DEFAULT_MEMBERS,
      contactEmails: state.contactEmails || {},
      receipts: (state.receipts || []).map((receipt) => {
        const rest = { ...receipt };
        delete rest.imageUrl;
        delete rest.sampleImage;
        return rest;
      })
    };
  }

  function hasSharedData(shared) {
    if (!shared) return false;
    const genericNames = new Set(['House', 'Person 1', 'Person 2']);
    const customizedMembers = (shared.members || []).some((member) => member?.name && !genericNames.has(member.name));
    return Boolean((shared.receipts || []).length || (shared.recurringCharges || []).length || (shared.productLibrary || []).length || customizedMembers);
  }

  function applySharedState(shared) {
    const previousReceipts = state.receipts;
    const source = shared || {};
    state.recurringCharges = Array.isArray(source.recurringCharges) ? source.recurringCharges.map(normalizeRecurringCharge) : [];
    state.reminderSchedules = Array.isArray(source.reminderSchedules) ? source.reminderSchedules.map(normalizeReminderSchedule) : [];
    state.productLibrary = ReceiptIntelligence.normalizeProductLibrary(source.productLibrary);
    state.members = normalizeMembers(source.members);
    state.contactEmails = source.contactEmails && typeof source.contactEmails === 'object' ? source.contactEmails : {};
    state.receipts = (Array.isArray(source.receipts) ? source.receipts : []).map(normalizeReceipt);
    if (state.activeReceiptId && !getReceipt()) state.activeReceiptId = null;
    if (lastAssignment && !getReceipt(lastAssignment.receiptId)) lastAssignment = null;
    const retainedImages = new Set(state.receipts.map((receipt) => receipt.imageKey));
    for (const { imageKey } of previousReceipts) {
      if (imageKey && !retainedImages.has(imageKey)) removeCachedReceiptImage(imageKey);
    }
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
      meta.setAttribute('content', resolved === 'dark' ? '#211b18' : '#faf8f5');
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

  function setSignedInUser(user) {
    if (!user || typeof user !== 'object') return;
    syncRuntime.user = {
      email: String(user.email || ''),
      name: String(user.name || user.email || ''),
      memberId: user.memberId ? normalizeBasketId(user.memberId) : null,
      linkedMemberIds: Array.isArray(user.linkedMemberIds)
        ? user.linkedMemberIds.map(normalizeBasketId).filter(Boolean)
        : []
    };
    if (syncRuntime.user.memberId) syncRuntime.identityPrompted = true;
  }

  function linkedMemberIds() {
    return new Set(syncRuntime.user?.linkedMemberIds || []);
  }

  function maybePromptIdentityLink() {
    if (householdApp.dataset.householdApp !== 'owner' || !syncRuntime.ready || syncRuntime.identityPrompted || syncRuntime.user?.memberId) return;
    const linked = linkedMemberIds();
    const available = state.members.filter((member) => member.role !== 'house' && !linked.has(member.id));
    if (!available.length) return;
    syncRuntime.identityPrompted = true;
    window.setTimeout(() => {
      openPeopleEditor();
      toast('Choose your basket once. Your verified sign-in email will be attached automatically.', 'success');
    }, 250);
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
    if (!syncRuntime.ready || syncRuntime.saving || syncRuntime.deletingReceipt || (!force && (syncRuntime.dirty || document.hidden || state.ocr || activeDrag))) return;
    try {
      const payload = await requestSharedState(syncRuntime.revision);
      if (syncRuntime.deletingReceipt || Number(payload.revision) < syncRuntime.revision) return;
      setSignedInUser(payload.user);
      if (payload.unchanged) return;
      syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
      applySharedState(payload.state);
      renderAll();
      hydrateReceiptImages();
      maybePromptIdentityLink();
    } catch (error) {
      setSyncStatus('Offline — using saved copy', 'offline', error.message || '');
    }
  }

  async function pushSharedState() {
    if (!syncRuntime.ready || syncRuntime.saving || syncRuntime.deletingReceipt) return;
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
        setSignedInUser(payload.user);
        applySharedState(payload.state);
        renderAll();
        hydrateReceiptImages();
        setSyncStatus('Updated from another phone', 'synced');
        toast('Another phone changed the household workspace. The latest shared version was loaded.', 'error');
        return;
      }
      if (!response.ok) throw new Error(payload.error || 'Could not save shared changes.');
      syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
      setSignedInUser(payload.user);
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
      setSignedInUser(payload.user);
      const localShared = sharedSnapshot();
      if (hasSharedData(payload.state)) {
        applySharedState(payload.state);
        renderAll();
        hydrateReceiptImages();
      } else if (syncRuntime.revision === 1 && householdApp.dataset.householdApp === 'owner' && hasSharedData(localShared)) {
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
      maybePromptIdentityLink();
    } catch (error) {
      setSyncStatus('Offline — using saved copy', 'offline', error.message || '');
    }
  }

  async function claimMemberIdentity(memberId) {
    const normalizedMemberId = normalizeBasketId(memberId);
    if (!normalizedMemberId || syncRuntime.claimingIdentity) return;
    syncRuntime.claimingIdentity = true;
    try {
      const response = await fetch(SYNC_ENDPOINT, {
        method: 'PATCH',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ memberId: normalizedMemberId })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not link this account.');
      syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
      setSignedInUser(payload.user);
      applySharedState(payload.state);
      renderAll();
      peopleDraft = BASKETS.map((member) => ({ ...member }));
      renderPeopleEditor();
      toast(`Account linked to ${basketLabel(normalizedMemberId)}. Your sign-in email is now used for reminders.`, 'success');
    } catch (error) {
      toast(error?.message || 'Could not link this account.', 'error');
    } finally {
      syncRuntime.claimingIdentity = false;
    }
  }

  async function uploadMediaImage(key, dataUrl) {
    const blob = await (await fetch(dataUrl)).blob();
    const response = await fetch(`${MEDIA_ENDPOINT}/${encodeURIComponent(key)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
      body: blob
    });
    if (!response.ok) throw new Error('Private photo upload failed.');
    return `${MEDIA_ENDPOINT}/${key}`;
  }

  async function uploadReceiptImage(key, dataUrl) {
    try {
      await uploadMediaImage(key, dataUrl);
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

  async function removeCachedReceiptImage(key) {
    try {
      const db = await openMediaDb();
      db.transaction(MEDIA_STORE, 'readwrite').objectStore(MEDIA_STORE).delete(key);
    } catch (error) {
      console.warn('Could not clear the cached receipt photo', error);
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
          if (image && state.receipts.some((entry) => entry.imageKey === receipt.imageKey)) {
            await saveReceiptImage(receipt.imageKey, image);
            if (!state.receipts.some((entry) => entry.imageKey === receipt.imageKey)) removeCachedReceiptImage(receipt.imageKey);
          }
        }
        if (image && getReceipt(receipt.id) === receipt) {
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
    if (/^\/api\/products\/\d{8,14}\/image$/i.test(source)) return source;
    if (/^\/api\/media\/product-[a-z0-9-]{8,100}$/i.test(source)) return source;
    return fallback;
  }

  function receiptImage(receipt) {
    return safeImageSrc(receipt?.imageUrl || receipt?.sampleImage, RECEIPT_PLACEHOLDER_IMAGE);
  }

  function receiptSubtotal(receipt) {
    return roundMoney((receipt.items || []).reduce((sum, item) => sum + Number(item.price || 0), 0));
  }

  function receiptActionItems(receipt) {
    return (receipt?.items || []).filter((item) => item.needsAction);
  }

  function receiptNeedsAction(receipt) {
    return Boolean(receipt?.totalInferred || receipt?.reconciliation?.needsAction
      || receiptActionItems(receipt).length || (receipt?.total && receiptSubtotal(receipt) > Number(receipt.total)));
  }

  function splitBlockers(receipt, calc) {
    if (!calc.itemCount) return ['Add at least one item.'];
    const blockers = [];
    if (calc.unassigned.length) {
      blockers.push(`Assign ${calc.unassigned.length} more ${calc.unassigned.length === 1 ? 'item' : 'items'} to a basket.`);
    }
    const reviewCount = receiptActionItems(receipt).length;
    if (reviewCount) {
      blockers.push(`Review the name or price of ${reviewCount} highlighted ${reviewCount === 1 ? 'item' : 'items'}.`);
    }
    if (receipt.totalInferred || receipt.reconciliation?.needsAction
      || (receipt.total && receiptSubtotal(receipt) > Number(receipt.total))) {
      blockers.push(receipt.reconciliation?.message || 'Check the receipt total and item prices.');
    }
    return blockers;
  }

  function receiptIsReady(receipt) {
    return Boolean(receipt?.items?.length)
      && receipt.items.every((item) => BASKETS.some((basket) => basket.id === item.assignedTo))
      && !receiptNeedsAction(receipt);
  }

  function receiptStatus(receipt) {
    if (receipt.status === 'complete') return 'complete';
    return receiptIsReady(receipt) ? 'ready' : 'review';
  }

  function statusLabel(receipt) {
    const status = receiptStatus(receipt);
    if (status === 'complete') return 'Completed';
    if (status === 'ready') return 'Ready to finalize';
    if (receiptNeedsAction(receipt)) return 'Needs action';
    return 'Needs review';
  }

  function calculateReceipt(receipt) {
    const items = receipt.items || [];
    const ids = BASKETS.map((basket) => basket.id);
    const { itemCents, receiptCents, extraCents, groups } = allocateReceipt(receipt, ids);
    const baskets = Object.fromEntries(ids.map((id) => {
      const assignedItems = items.filter((item) => item.assignedTo === id);
      const allocation = groups.get(id);
      const subtotal = allocation?.itemCents || 0;
      const extras = allocation?.extraCents || 0;
      return [id, {
        items: assignedItems,
        itemTotal: subtotal / 100,
        taxShare: extras / 100,
        total: (subtotal + extras) / 100,
        confirmed: assignedItems.filter((item) => item.confirmed).length,
      }];
    }));
    const unassigned = items.filter((item) => !ids.includes(item.assignedTo));
    const remaining = groups.get('');
    return {
      itemSubtotal: itemCents / 100,
      receiptTotal: receiptCents / 100,
      extras: extraCents / 100,
      baskets,
      unassigned,
      unassignedTotal: (remaining.itemCents + remaining.extraCents) / 100,
      assignedCount: items.length - unassigned.length,
      confirmedCount: items.filter((item) => item.confirmed).length,
      itemCount: items.length,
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
      if (receipt.status !== 'complete') return;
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
    return gmailRuntime.connected;
  }

  function openEmailSettings() {
    const modal = $('#email-settings-modal');
    if (!modal.open) modal.showModal();
    updateGmailSettingsModal();
    refreshGmailStatus();
  }

  function closeEmailSettings() {
    const modal = $('#email-settings-modal');
    if (modal.open) modal.close();
  }

  function updateGmailSettingsModal() {
    const status = $('#gmail-connection-status');
    const detail = $('#gmail-connection-detail');
    const connect = $('#gmail-connect-button');
    const disconnect = $('#gmail-disconnect-button');
    if (!status || !detail || !connect || !disconnect) return;
    if (gmailRuntime.loading) {
      status.textContent = 'Checking Gmail…';
      detail.textContent = 'Confirming the shared household sender.';
    } else if (!gmailRuntime.configured) {
      status.textContent = 'Administrator setup required';
      detail.textContent = 'The Google OAuth credentials must be added to the hosted app once. No Gmail password is stored.';
    } else if (gmailRuntime.connected) {
      status.textContent = 'Gmail connected';
      detail.textContent = `${gmailRuntime.senderEmail} sends household reminders, including while Bill Basket is closed.${gmailRuntime.lastError ? ` Last delivery issue: ${gmailRuntime.lastError}` : ''}`;
    } else {
      status.textContent = 'Gmail is not connected';
      detail.textContent = 'Choose one Gmail account and approve send-only access once.';
    }
    connect.hidden = gmailRuntime.connected;
    connect.disabled = gmailRuntime.loading || !gmailRuntime.configured;
    disconnect.hidden = !gmailRuntime.connected;
  }

  async function refreshGmailStatus(options = {}) {
    if (!options.silent) gmailRuntime.loading = true;
    updateGmailSettingsModal();
    try {
      const response = await fetch(GMAIL_STATUS_ENDPOINT, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not check Gmail.');
      gmailRuntime.configured = Boolean(payload.configured);
      gmailRuntime.connected = Boolean(payload.connected);
      gmailRuntime.senderEmail = String(payload.senderEmail || '');
      gmailRuntime.connectedAt = String(payload.connectedAt || '');
      gmailRuntime.lastError = String(payload.lastError || '');
    } catch (error) {
      gmailRuntime.connected = false;
      gmailRuntime.lastError = error?.message || 'Could not check Gmail.';
      if (!options.silent) toast(gmailRuntime.lastError, 'error');
    } finally {
      gmailRuntime.loading = false;
      updateGmailSettingsModal();
      renderMonthlyReminders();
    }
    return gmailRuntime;
  }

  function connectGmail() {
    if (!gmailRuntime.configured) {
      toast('The hosted app needs its Google OAuth credentials before Gmail can connect.', 'error');
      return;
    }
    const returnTo = `${window.location.pathname}${window.location.search}`;
    const connectUrl = new URL('/api/gmail/connect', window.location.origin);
    connectUrl.searchParams.set('return_to', returnTo);
    window.location.assign(connectUrl.toString());
  }

  async function disconnectGmail() {
    if (!gmailRuntime.connected) return;
    if (!window.confirm(`Disconnect ${gmailRuntime.senderEmail || 'the Gmail sender'} from Bill Basket? Automatic reminders will pause.`)) return;
    try {
      const response = await fetch(GMAIL_STATUS_ENDPOINT, {
        method: 'DELETE',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not disconnect Gmail.');
      gmailRuntime.connected = false;
      gmailRuntime.senderEmail = '';
      gmailRuntime.lastError = '';
      updateGmailSettingsModal();
      renderMonthlyReminders();
      toast('Gmail disconnected. Automatic reminders are paused.', 'success');
    } catch (error) {
      toast(error?.message || 'Could not disconnect Gmail.', 'error');
    }
  }

  async function sendEmailThroughProvider(toEmail, toName, subject, message) {
    if (!emailSenderConfigured()) throw new Error('Connect Gmail first.');
    const response = await fetch(GMAIL_SEND_ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        toEmail,
        toName,
        subject,
        message
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || 'Gmail could not send the reminder.');
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function handleGmailReturnStatus() {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('gmail');
    if (!result) return;
    const messages = {
      connected: ['Gmail connected. Automatic reminders now work even when Bill Basket is closed.', 'success'],
      cancelled: ['Gmail connection was cancelled. Nothing changed.', 'error'],
      'permission-missing': ['Bill Basket needs Gmail send permission to deliver reminders.', 'error'],
      'invalid-state': ['The Gmail connection request expired. Please try again.', 'error'],
      'not-configured': ['The hosted app still needs its Google OAuth credentials.', 'error'],
      'storage-unavailable': ['Gmail storage is unavailable right now.', 'error'],
      failed: ['Gmail could not be connected. Please try again.', 'error']
    };
    const [message, type] = messages[result] || ['Gmail connection did not finish.', 'error'];
    toast(message, type);
    url.searchParams.delete('gmail');
    url.searchParams.delete('gmail_detail');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    return result;
  }

  async function flushSharedChanges(force = false) {
    if (!syncRuntime.ready || !navigator.onLine) throw new Error('Connect to the internet and let the household finish syncing first.');
    const deadline = Date.now() + 8000;
    while (syncRuntime.saving && Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 100));
    }
    if (syncRuntime.saving) throw new Error('The household is still syncing. Try again in a moment.');
    if (force || syncRuntime.dirty) await pushSharedState();
    if (syncRuntime.dirty) throw new Error('Household changes couldn’t sync. Try again when the connection is stable.');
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
    const settingsLabel = gmailRuntime.loading ? 'Checking Gmail…' : configured ? 'Gmail sender' : 'Connect Gmail';
    const label = $('#monthly-gmail-label', container);
    if (label.textContent !== settingsLabel) label.textContent = settingsLabel;
    const schedules = (state.reminderSchedules || []).filter((schedule) => BASKETS.some((member) => member.id === schedule.personId));
    container.classList.toggle('is-empty', !schedules.length);
    $('#monthly-reminder-summary', container).hidden = !schedules.length;
    if (!schedules.length) {
      renderMonthlyReminderDetails(`<div class="monthly-reminders-empty">${icon('mail')}<div><strong>No monthly reminders yet</strong><p>Open any person’s Nudge email and turn on <b>Repeat every month</b>. ${configured ? 'Gmail will deliver it in the background.' : 'Connect Gmail once to enable automatic delivery.'}</p></div></div>`);
      return;
    }

    const currentMonth = monthStartISO();
    const todayDay = parseLocalDate(localISO()).getDate();
    renderMonthlyReminderDetails(`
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
                ? (configured ? 'Scheduled to send' : 'Gmail needed')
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
      <p class="monthly-reminder-footnote">${configured ? `Automatic Gmail delivery runs in the background—even when Bill Basket is closed.${gmailRuntime.lastError ? ` Last delivery issue: ${escapeHtml(gmailRuntime.lastError)}` : ''}` : gmailRuntime.configured ? 'Connect Gmail once to send reminders directly and automatically.' : 'Google OAuth administrator setup is still required before Gmail can connect.'}</p>`);
  }

  function renderMonthlyReminderDetails(markup) {
    if (markup === monthlyReminderMarkup) return;
    $('#monthly-reminder-details').innerHTML = DOMPurify.sanitize(markup, PURIFY_CONFIG);
    monthlyReminderMarkup = markup;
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

  function clearFieldError(form) {
    const marker = form?.querySelector('[data-field-error]');
    if (!marker) return;
    const field = marker.parentElement.querySelector('[aria-errormessage="dialog-field-error"]');
    field?.removeAttribute('aria-invalid');
    field?.removeAttribute('aria-errormessage');
    marker.remove();
  }

  function showFieldError(field, message) {
    clearFieldError(field.form);
    const marker = document.createElement('span');
    marker.id = 'dialog-field-error';
    marker.className = 'dialog-field-error';
    marker.dataset.fieldError = '';
    marker.setAttribute('role', 'alert');
    field.closest('label').appendChild(marker);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-errormessage', marker.id);
    marker.textContent = message;
    field.focus();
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
    if (!['dashboard', 'balances', 'calendar', 'recurring', 'receipts'].includes(view)) return;
    state.view = view;
    persistState({ remote: false });
    renderAll();
    window.scrollTo({ top: 0, behavior: 'instant' });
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
    $$('.nav-item, [data-view-link="dashboard"].brand').forEach((element) => {
      const section = { receipts: 'dashboard', recurring: 'calendar' }[state.view] || state.view;
      const current = element.dataset.viewLink === section;
      element.classList.toggle('is-active', current);
      if (element.classList.contains('nav-item')) {
        if (current) element.setAttribute('aria-current', 'page');
        else element.removeAttribute('aria-current');
      }
    });
    $$('.view').forEach((view) => {
      view.classList.toggle('is-active', view.id === `${state.view}-view`);
    });
    const householdAvatars = $('#household-avatars');
    if (householdAvatars) {
      householdAvatars.innerHTML = DOMPurify.sanitize(BASKETS.filter((basket) => basket.role !== 'house').map((basket) => `<span class="avatar" title="${escapeHtml(basket.name)}" style="background:${safeCssColor(basket.soft, '#e4f3ed')};color:${safeCssColor(basket.color)}">${escapeHtml(basket.initial)}</span>`).join(''), PURIFY_CONFIG);
    }
    const basketLegend = $('#basket-legend');
    if (basketLegend) {
      basketLegend.innerHTML = DOMPurify.sanitize(BASKETS.map((basket) => `<span><i style="background:${safeCssColor(basket.color)}"></i>${escapeHtml(basket.name)}</span>`).join(''), PURIFY_CONFIG);
    }
  }

  function renderDashboard() {
    const month = state.calendarMonth || monthStartISO();
    const monthReceipts = state.receipts.filter((receipt) => receipt.date.startsWith(month.slice(0, 7)));
    const receipt = getReceipt();
    $('#dashboard-title').textContent = formatMonth(month);
    $('#month-total').textContent = formatCurrency(monthReceipts.reduce((sum, entry) => sum + calculateReceipt(entry).receiptTotal, 0));
    $('#month-summary-meta').textContent = `${monthReceipts.length} receipt${monthReceipts.length === 1 ? '' : 's'}`;
    $('#dashboard-view').classList.toggle('has-active-receipt', Boolean(receipt));
    $('#basket-details').hidden = !receipt;
    renderRecentReceipts(monthReceipts);
    renderDueSoon();
    renderWorkspace(receipt);
    renderBaskets(receipt);
    renderAssignmentTray(receipt);
    renderBalances(month, monthReceipts);
    renderMonthlyReminders();
    renderExpenseChart('#dashboard-expense-chart', '#dashboard-expense-chart-legend');
    renderPriceWatch('#dashboard-price-watch', '#dashboard-price-watch-count');
  }

  function renderRecentReceipts(monthReceipts) {
    const month = state.calendarMonth || monthStartISO();
    const list = monthReceipts || state.receipts.filter((receipt) => receipt.date.startsWith(month.slice(0, 7)));
    const query = $('#dashboard-receipt-search').value.trim().toLowerCase();
    const visible = list.filter((receipt) => `${receipt.merchant} ${receipt.items.map((item) => item.name).join(' ')}`.toLowerCase().includes(query))
      .sort((left, right) => right.date.localeCompare(left.date) || String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
    $('#dashboard-receipt-count').textContent = `${visible.length} receipt${visible.length === 1 ? '' : 's'}`;
    $('#dashboard-receipt-list').innerHTML = DOMPurify.sanitize(visible.length
      ? visible.map((receipt) => {
          const current = receipt.id === state.activeReceiptId;
          const store = ReceiptIntelligence.identifyStore(receipt.merchant);
          const payer = BASKETS.find((basket) => basket.id === receipt.paidBy && basket.role !== 'house');
          return `<div class="recent-receipt-entry"><button type="button" class="calm-receipt-row ${current ? 'is-selected' : ''}"
            data-action="open-receipt" data-receipt-id="${escapeHtml(receipt.id)}" ${receipt.items.length ? `data-drag-receipt="${escapeHtml(receipt.id)}"` : ''} ${current ? 'aria-current="true"' : ''}>
            <span class="calm-row-icon ${receipt.items.length ? 'receipt-drag-handle' : ''}" ${receipt.items.length ? 'data-drag-handle title="Drag this receipt to a basket"' : ''}>${icon(store ? 'basket' : 'receipt')}${receipt.items.length ? `<span class="drag-grip">${icon('grip')}</span>` : ''}</span>
            <span class="calm-row-copy"><strong>${escapeHtml(receipt.merchant || 'Receipt')}</strong>
              <small>${formatDateShort(receipt.date)} · ${payer ? `Paid by ${escapeHtml(payer.name)} · ` : ''}${statusLabel(receipt)}</small></span>
            <strong class="calm-amount">${formatCurrency(calculateReceipt(receipt).receiptTotal)}</strong>
          </button>
          <button class="icon-button receipt-delete-button" type="button" data-action="open-delete-receipt" data-receipt-id="${escapeHtml(receipt.id)}"
            aria-label="Delete receipt from ${escapeHtml(receipt.merchant || 'store')}" title="Delete receipt">${icon('trash')}</button>
          </div>`;
        }).join('')
      : `<p class="calm-empty">${query ? 'No receipts match your search.' : 'No receipts this month.'}</p>`, PURIFY_CONFIG);
  }

  function renderDueSoon() {
    const today = localISO();
    const due = getRecurringOccurrences(today, localISO(addDays(parseLocalDate(today), 30)))
      .filter(({ charge, date }) => !recurringOccurrencePaid(charge, date))
      .sort((left, right) => left.date.localeCompare(right.date)).slice(0, 4);
    $('#recurring-strip').innerHTML = DOMPurify.sanitize(`<header class="calm-card-header"><h2>Due soon</h2>
      <button class="text-button" data-view-link="calendar">Planner</button></header>
      ${due.length ? due.map(({ charge, date }) => `<button type="button" class="calm-receipt-row" data-action="open-planned-day" data-date="${escapeHtml(date)}">
        <span class="calm-row-icon">${icon(recurringCategory(charge.category).icon)}</span>
        <span class="calm-row-copy"><strong>${escapeHtml(charge.name)}</strong><small>${formatDateShort(date)}</small></span>
        <strong class="calm-amount">${formatCurrency(charge.amount)}</strong></button>`).join('')
        : '<p class="calm-empty">No bills due in the next 30 days.</p>'}`, PURIFY_CONFIG);
  }

  function renderAssignmentTray(receipt) {
    const tray = $('#assignment-tray');
    const calc = receipt ? calculateReceipt(receipt) : null;
    const canUndo = lastAssignment && assignmentUnchanged(lastAssignment);
    tray.innerHTML = DOMPurify.sanitize(`<header class="calm-card-header"><h2 tabindex="-1">Baskets</h2>
      ${canUndo ? '<button class="button button-outline" data-action="undo-assignment">Undo</button>' : ''}
      </header><div class="tray-targets">
      ${BASKETS.map((basket) => `<button type="button" class="tray-target" data-drop-basket="${escapeHtml(basket.id)}" data-action="assign-receipt"
        data-basket="${escapeHtml(basket.id)}" aria-label="Assign entire receipt to ${escapeHtml(basket.name)}" aria-disabled="${!calc?.itemCount}">
        ${memberMarker(basket)}<span>${escapeHtml(basket.name)}</span>${calc ? `<strong>${formatCurrency(calc.baskets[basket.id].total)}</strong>` : ''}
      </button>`).join('')}
      <div class="tray-target tray-unassigned" data-drop-basket=""><span>Unassigned</span>
        ${calc ? `<strong>${formatCurrency(calc.unassignedTotal)}</strong>` : ''}</div>
      </div>`, PURIFY_CONFIG);
  }

  function memberMarker(basket) {
    return `<span class="calm-member-dot" style="background:${safeCssColor(basket.soft, '#e8e2d8')};color:${safeCssColor(basket.color)}">${escapeHtml(basket.initial)}</span>`;
  }

  function renderBalances(month, receipts) {
    const people = BASKETS.filter((basket) => basket.role !== 'house');
    const totals = new Map(people.map((person) => [person.id, { paid: 0, share: 0, allocated: 0 }]));
    const ids = [...totals.keys()];
    let houseTotal = 0;
    let missing = 0;
    let reconciled = 0;
    for (const receipt of receipts) {
      const allocation = calculateReceipt(receipt);
      houseTotal += allocation.baskets.house?.total || 0;
      for (const [id, amounts] of totals) amounts.allocated += allocation.baskets[id]?.total || 0;
      if (receipt.status !== 'complete' || receiptNeedsAction(receipt)) {
        missing += 1;
        continue;
      }
      const settlement = settleReceipt(receipt, ids);
      if (settlement.reason) {
        missing += 1;
        continue;
      }
      reconciled += 1;
      totals.get(settlement.payer).paid += settlement.receiptCents;
      for (const [id, share] of settlement.amounts) totals.get(id).share += share;
    }

    const net = people.map((person) => {
      const amount = totals.get(person.id);
      return { name: person.name, cents: amount.paid - amount.share };
    });
    const creditors = net.filter((entry) => entry.cents > 0);
    const debtors = net.filter((entry) => entry.cents < 0);
    const transfers = [];
    let creditIndex = 0;
    for (const debtor of debtors) {
      let due = -debtor.cents;
      while (due && creditors[creditIndex]) {
        const creditor = creditors[creditIndex];
        const amount = Math.min(due, creditor.cents);
        transfers.push(`<div><span>${escapeHtml(debtor.name)} → ${escapeHtml(creditor.name)}</span><strong>${formatCurrency(amount / 100)}</strong></div>`);
        due -= amount;
        creditor.cents -= amount;
        if (!creditor.cents) creditIndex += 1;
      }
    }

    $('#balances-period').textContent = formatMonth(month);
    $('#balance-summary').innerHTML = DOMPurify.sanitize(`<header class="calm-card-header"><h2>Receipt allocations</h2></header>
      <div class="balance-list">
        <div><strong>House</strong><span>${formatCurrency(houseTotal)} shared allocation</span></div>
        ${people.map((person) => {
          const amount = totals.get(person.id);
          return `<div><strong>${escapeHtml(person.name)}</strong><span>${formatCurrency(amount.allocated)} allocated · ${formatCurrency(amount.paid / 100)} paid at checkout · ${formatCurrency(amount.share / 100)} share</span></div>`;
        }).join('')}
      </div>
      <h3>Settlement for verified splits</h3>
      ${transfers.length ? `<div class="balance-list">${transfers.join('')}</div>` : `<p class="calm-empty">${reconciled ? 'The verified shares balance.' : 'No receipts with complete settlement details this month.'}</p>`}
      ${missing ? `<p>${missing} receipt${missing === 1 ? ' still needs' : 's still need'} a finalized split, payer, or House share.</p>` : ''}
      <p class="calm-empty">These amounts compare who paid at checkout with each person’s share. Payment statuses are tracked in Planner.</p>`, PURIFY_CONFIG);
  }

  function renderReceiptSplitControls(receipt, people, calc) {
    if (!calc.baskets.house?.total || !people.length) return '';
    const selected = receipt.houseSplitMembers || [];
    const chosen = people.filter((person) => selected.includes(person.id));
    return `<details class="receipt-settlement">
      <summary>${chosen.length && chosen.length === selected.length ? `House split evenly across ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}` : 'Split House evenly'}</summary>
      <p>Select the people splitting the House allocation. Personal basket items stay with their assigned person.</p>
      <form id="house-split-form">
        <div>${people.map((person) => `<label><input type="checkbox" name="house-member" value="${escapeHtml(person.id)}" ${selected.includes(person.id) ? 'checked' : ''}>${escapeHtml(person.name)}</label>`).join('')}</div>
        <button class="button button-outline" type="submit">Save House split</button>
      </form>
    </details>`;
  }

  function updateReceiptPayer(id) {
    const receipt = getReceipt();
    if (!receipt || (id && !BASKETS.some((basket) => basket.id === id && basket.role !== 'house'))) return;
    receipt.paidBy = id;
    persistState();
    renderAll();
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
      container.innerHTML = DOMPurify.sanitize(`<section class="calm-card calm-receipt-empty">
        <span class="calm-row-icon">${icon('receipt')}</span><h2>Choose a receipt</h2>
        <p>Open a receipt to split its items or add a new one.</p>
        <button class="button button-outline" data-action="open-upload">${icon('plus')} Add receipt</button>
      </section>`, PURIFY_CONFIG);
      return;
    }

    const calc = calculateReceipt(receipt);
    const finalized = receipt.status === 'complete';
    const processing = state.ocr?.receiptId === receipt.id;
    const arithmeticReview = Boolean(receipt.totalInferred || receipt.reconciliation?.needsAction || calc.itemSubtotal > calc.receiptTotal);
    const blockers = finalized ? [] : splitBlockers(receipt, calc);
    const unconfirmed = calc.itemCount - calc.confirmedCount;
    const hint = blockers.length ? blockers.join(' ')
      : unconfirmed ? `${unconfirmed} ${unconfirmed === 1 ? 'item' : 'items'} will be confirmed when you finalize.` : 'All items confirmed.';
    const people = BASKETS.filter((basket) => basket.role !== 'house');
    const payer = people.find((basket) => basket.id === receipt.paidBy);

    container.innerHTML = DOMPurify.sanitize(`<div class="workspace-card calm-receipt-detail ${processing ? 'is-processing' : ''}">
      <button class="text-button receipt-back" data-action="close-receipt">${icon('chevron-left')} Receipts</button>
      <header class="calm-detail-heading">
        <div><h2 id="active-receipt-heading" tabindex="-1">${escapeHtml(receipt.merchant || 'Receipt')}</h2>
          <p>${formatDateShort(receipt.date)} · <span class="status-pill ${receiptStatus(receipt)}">${statusLabel(receipt)}</span></p></div>
        <strong class="detail-amount">${formatCurrency(calc.receiptTotal)}</strong>
      </header>
      <div class="receipt-detail-tools">
        <label><span>Paid by</span><select id="receipt-payer">${basketOptions(people, payer?.id, 'Not recorded')}</select></label>
        <div class="receipt-photo-tools"><button class="button button-outline" data-action="open-receipt-photo">${icon('image')} View receipt</button>
        ${canRescanReceipt(receipt) && !state.ocr ? '<button class="text-button" data-action="rescan-receipt">Re-scan photo</button>' : ''}</div>
      </div>
      <div class="receipt-detail-tools">
        <button class="button button-outline" data-action="add-item">${icon('plus')} Add item</button>
        <label><span>Assign all items</span><select id="receipt-bulk-assign">${basketOptions(BASKETS, '', 'Choose basket')}</select></label>
      </div>
      <div class="receipt-item-table">${receipt.items.length
        ? receipt.items.map(workspaceItemHTML).join('') : '<p class="calm-empty">No line items yet.</p>'}</div>
      ${calc.extras ? `<p class="receipt-sub-meta">${formatCurrency(calc.itemSubtotal)} items · ${formatCurrency(calc.extras)} tax and fees</p>` : ''}
      ${(receipt.reconciliation || arithmeticReview) ? `<div class="receipt-reconciliation ${arithmeticReview ? 'needs-action' : 'is-balanced'}">
        ${icon(arithmeticReview ? 'info' : 'check')}<span>${escapeHtml(receipt.reconciliation?.message || 'Item prices exceed the receipt total.')}</span>
        ${receipt.totalInferred ? `<button class="button button-outline reconciliation-confirm" data-action="confirm-inferred-total">Use ${formatCurrency(calc.itemSubtotal)} total</button>` : ''}
      </div>` : ''}
      ${renderReceiptSplitControls(receipt, people, calc)}
      <footer class="workspace-actions">
        <p><strong>${calc.confirmedCount} of ${calc.itemCount} confirmed</strong><small id="split-readiness" tabindex="-1" ${blockers.length ? 'class="split-blockers"' : ''}>${escapeHtml(hint)}</small></p>
        <div class="workspace-action-buttons">
          <button class="button button-danger" data-action="open-delete-receipt" data-receipt-id="${escapeHtml(receipt.id)}">${icon('trash')} Delete receipt</button>
          <button class="button button-outline" data-action="close-receipt">Save split</button>
          ${!finalized && !calc.unassigned.length && !receiptNeedsAction(receipt) && unconfirmed ? '<button class="button button-outline" data-action="confirm-all-items">Confirm all</button>' : ''}
          ${finalized
            ? '<button class="button button-outline" data-action="reopen-receipt">Reopen split</button>'
            : `<button class="button button-primary ${receiptIsReady(receipt) ? '' : 'button-not-ready'}" data-action="finalize-receipt" aria-describedby="split-readiness">Finalize split</button>`}
        </div>
      </footer>
      ${processing ? ocrOverlayHTML() : ''}
    </div>`, PURIFY_CONFIG);
  }

  function basketOptions(baskets, selected, emptyLabel) {
    return `<option value="">${escapeHtml(emptyLabel)}</option>` + baskets.map((basket) =>
      `<option value="${escapeHtml(basket.id)}" ${basket.id === selected ? 'selected' : ''}>${escapeHtml(basket.name)}</option>`).join('');
  }

  function workspaceItemHTML(item) {
    const review = item.needsAction ? item.reviewReason || 'Confirm name and price' : '';
    const catalog = suggestedRetailProduct(getReceipt(), item);
    return `<article class="receipt-item-row ${review ? 'needs-action' : ''}" data-drag-item="${escapeHtml(item.id)}">
      <button class="item-thumb receipt-drag-handle" data-drag-handle title="Drag to move, tap to edit" data-action="open-item" data-item-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}"><img src="${escapeHtml(itemPhotoSource(item))}" draggable="false" alt=""><span class="drag-grip">${icon('grip')}</span></button>
      <div class="item-copy"><button class="item-name" data-action="open-item" data-item-id="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>
        ${catalog ? '<small class="item-meta">Store photo suggestion</small>' : ''}
        ${item.qty !== 1 ? `<small class="item-meta">Qty ${item.qty}</small>` : ''}
        ${review ? `<button class="item-action-chip" data-action="open-item" data-item-id="${escapeHtml(item.id)}" title="${escapeHtml(review)}">Review item</button>` : ''}</div>
      <strong class="calm-amount">${formatCurrency(item.price)}</strong>
      <select data-assign-item="${escapeHtml(item.id)}" aria-label="Assign ${escapeHtml(item.name)}">${basketOptions(BASKETS, item.assignedTo, 'Unassigned')}</select>
      <button class="confirm-btn ${item.confirmed ? 'is-confirmed' : ''}" data-action="toggle-confirm" data-item-id="${escapeHtml(item.id)}" aria-pressed="${Boolean(item.confirmed)}" aria-label="${item.confirmed ? 'Unconfirm' : 'Confirm'} ${escapeHtml(item.name)}">${icon('check')}</button>
    </article>`;
  }

  function basketItemHTML(item, basket) {
    return `
      <article class="basket-item ${item.confirmed ? 'is-confirmed' : ''} ${item.needsAction ? 'needs-action' : ''}" data-drag-item="${escapeHtml(item.id)}" data-item-id="${escapeHtml(item.id)}">
        <button class="item-thumb receipt-drag-handle" data-drag-handle title="Drag to move, tap to edit" data-action="open-item" data-item-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">
          <img src="${escapeHtml(itemPhotoSource(item))}" draggable="false" alt=""><span class="drag-grip">${icon('grip')}</span>
        </button>
        <div class="item-copy">
          <button class="item-name" data-action="open-item" data-item-id="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>
          <div class="item-meta"><span>${item.qty && Number(item.qty) !== 1 ? `${item.qty} × · ` : ''}${escapeHtml(categoryLabel(item.category))}${item.needsAction ? ' · action needed' : ''} · ${itemHasVerifiedPhoto(item) ? 'exact photo' : 'photo pending'}</span></div>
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
        if (!recurringOccurrencePaid(occurrence.charge, occurrence.date)) return;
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
      if (receipt.status !== 'complete' || receipt.reconciliation?.needsAction) return;
      (receipt.items || []).forEach((item) => {
        const key = normalizeProductKey(item.name);
        if (!key || !Number(item.price) || !item.confirmed || item.needsAction) return;
        const quantity = Math.max(0.01, Number(item.qty) || 1);
        const unitPrice = Math.round((Number(item.price) / quantity + Number.EPSILON) * 10000) / 10000;
        if (!groups.has(key)) groups.set(key, { name: item.name, purchases: [] });
        groups.get(key).purchases.push({
          date: receipt.date || localISO(),
          price: unitPrice,
          linePrice: Number(item.price),
          quantity,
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
            <div><strong>${escapeHtml(event.name)} unit price ${verb} ${formatCurrency(Math.abs(event.change))}</strong><span>${formatCurrency(event.previous.price)} → ${formatCurrency(event.current.price)} per unit · ${event.percent > 0 ? '+' : ''}${event.percent.toFixed(1)}% · ${formatDateShort(event.current.date)} · ${escapeHtml(event.current.merchant)}</span></div>
          </div>`;
        }).join('')}
      </div>
    </div>` : '';
    container.innerHTML = DOMPurify.sanitize(`
      ${driftNotices}
      <div class="price-watch-table">
        <div class="price-watch-head"><span>Item</span><span>Times</span><span>First unit</span><span>Latest unit</span><span>Unit-price change</span><span>Trend</span></div>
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
    state.calendarMonth = monthStartISO(getReceipt(id).date);
    state.view = 'dashboard';
    persistState({ remote: false });
    renderAll();
    requestAnimationFrame(() => {
      const heading = $('#active-receipt-heading');
      heading?.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 720px)').matches) $('#receipt-workspace')?.scrollIntoView({ block: 'start' });
    });
  }

  function closeCurrentReceipt() {
    if (!state.activeReceiptId) return;
    const receipt = getReceipt();
    state.activeReceiptId = null;
    persistState({ remote: false });
    renderAll();
    const row = $$('#dashboard-receipt-list [data-receipt-id]').find((element) => element.dataset.receiptId === receipt?.id);
    (row || $('#recent-heading'))?.focus();
    toast('Split saved.', 'success');
  }

  function openDeleteReceipt(receiptId) {
    const receipt = getReceipt(receiptId);
    if (!receipt) return;
    if (state.ocr || preparingReceipt) {
      toast('Wait for the receipt scan to finish before deleting a receipt.', 'error');
      return;
    }
    receiptToDelete = receipt.id;
    $('#delete-receipt-description').textContent = `${receipt.merchant || 'Receipt'} · ${formatDateShort(receipt.date)} · ${formatCurrency(calculateReceipt(receipt).receiptTotal)}`;
    $('#delete-receipt-error').hidden = true;
    $('#delete-receipt-modal').showModal();
  }

  async function confirmDeleteReceipt(event) {
    event.preventDefault();
    if (event.submitter?.value === 'cancel') {
      $('#delete-receipt-modal').close();
      return;
    }
    const receiptId = receiptToDelete;
    const modal = $('#delete-receipt-modal');
    const errorText = $('#delete-receipt-error');
    const controls = [...event.currentTarget.querySelectorAll('button')];
    if (!receiptId || controls.some((control) => control.disabled)) return;
    controls.forEach((control) => { control.disabled = true; });
    errorText.hidden = true;
    try {
      await flushSharedChanges();
      syncRuntime.deletingReceipt = true;
      const query = new URLSearchParams({ receiptId, revision: String(syncRuntime.revision) });
      const response = await fetch(`${SYNC_ENDPOINT}?${query}`, {
        method: 'DELETE', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }
      });
      const payload = await response.json();
      if (response.ok || (response.status === 409 && payload.conflict)) {
        syncRuntime.revision = Number(payload.revision) || syncRuntime.revision;
        setSignedInUser(payload.user);
        applySharedState(payload.state);
        renderAll();
        hydrateReceiptImages();
      }
      if (!response.ok) {
        throw new Error(payload.conflict
          ? 'The household changed while this was open. Review the receipt and try again.'
          : payload.error || 'Couldn’t delete the receipt. Try again.');
      }
      modal.close();
      $('#recent-heading')?.focus();
      toast(payload.photoRemoved === false ? 'Receipt deleted. Its saved photo couldn’t be removed.' : 'Receipt deleted.', payload.photoRemoved === false ? 'error' : 'success');
    } catch (error) {
      errorText.textContent = error.message || 'Couldn’t delete the receipt. Try again.';
      errorText.hidden = false;
    } finally {
      syncRuntime.deletingReceipt = false;
      controls.forEach((control) => { control.disabled = false; });
    }
  }

  function assignmentState(item) {
    return {
      id: item.id,
      assignedTo: item.assignedTo || '',
      confirmed: Boolean(item.confirmed),
      needsAction: Boolean(item.needsAction),
      reviewReason: item.reviewReason || '',
    };
  }

  function assignmentUnchanged(operation) {
    const receipt = getReceipt(operation.receiptId);
    if (!receipt || receipt.status !== operation.afterStatus) return false;
    return operation.after.every((snapshot) => {
      const item = receipt.items.find((entry) => entry.id === snapshot.id);
      return item && JSON.stringify(assignmentState(item)) === JSON.stringify(snapshot);
    });
  }

  function assignmentReviewState(receipt) {
    return JSON.stringify([receipt.total, receipt.subtotal, receipt.tax, receipt.totalInferred, receipt.reconciliation,
      receipt.items.map(assignmentState)]);
  }

  function assignReceiptItems(receipt, itemIds, basketId, fromPointer = false) {
    if (!receipt || state.ocr?.receiptId === receipt.id || (basketId && !BASKETS.some((basket) => basket.id === basketId))) return;
    const selected = new Set(itemIds);
    if (!selected.size || !itemIds.every((id) => receipt.items.some((item) => item.id === id))) return;
    const changed = receipt.items.filter((item) => selected.has(item.id) && ((item.assignedTo || '') !== basketId || (!basketId && item.confirmed)));
    if (!changed.length) return;

    const before = changed.map(assignmentState);
    const beforeStatus = receipt.status;
    for (const item of changed) {
      item.assignedTo = basketId;
      if (!basketId) item.confirmed = false;
    }
    receipt.status = 'review';
    lastAssignment = {
      receiptId: receipt.id, before, beforeStatus, after: changed.map(assignmentState),
      afterStatus: receipt.status, reviewState: assignmentReviewState(receipt)
    };
    state.activeReceiptId = receipt.id;
    state.calendarMonth = monthStartISO(receipt.date);
    persistState();
    renderAll();
    const count = changed.length;
    const message = `${count} ${count === 1 ? 'item' : 'items'} moved to ${basketId ? basketLabel(basketId) : 'Unassigned'}.`;
    $('#assignment-announcement').textContent = `${message} Undo is available.`;
    if (fromPointer) toast(message, 'success');
  }

  function assignItem(itemId, basketId) {
    assignReceiptItems(getReceipt(), [itemId], basketId);
  }

  function unassignItem(itemId) {
    assignItem(itemId, '');
  }

  function assignWholeReceipt(receipt, basketId, fromPointer = false) {
    if (!receipt || !basketId) return;
    assignReceiptItems(receipt, receipt.items.map((item) => item.id), basketId, fromPointer);
  }

  function undoAssignment() {
    const operation = lastAssignment;
    lastAssignment = null;
    if (!operation || !assignmentUnchanged(operation)) {
      renderAll();
      toast('The assignment changed on this receipt. Nothing was undone.', 'error');
      return;
    }
    const receipt = getReceipt(operation.receiptId);
    const restoreStatus = assignmentReviewState(receipt) === operation.reviewState;
    for (const snapshot of operation.before) {
      const item = receipt.items.find((entry) => entry.id === snapshot.id);
      item.assignedTo = snapshot.assignedTo;
      item.confirmed = snapshot.confirmed;
    }
    if (restoreStatus) receipt.status = operation.beforeStatus;
    state.activeReceiptId = receipt.id;
    state.calendarMonth = monthStartISO(receipt.date);
    persistState();
    renderAll();
    $('#assignment-announcement').textContent = 'Assignment undone.';
    $('#assignment-tray h2')?.focus();
    toast('Assignment undone.', 'success');
  }

  function toggleConfirm(itemId) {
    const receipt = getReceipt();
    const item = receipt?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    item.confirmed = !item.confirmed;
    if (item.confirmed) {
      item.needsAction = false;
      item.reviewReason = '';
      item.recognitionMethod = item.recognitionMethod === 'barcode' ? 'barcode' : 'user-confirmed';
      rememberProduct(receipt, item);
      refreshReceiptReconciliation(receipt);
    }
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
    if (receiptNeedsAction(receipt)) {
      toast('Confirm the highlighted names, prices, and receipt arithmetic first.', 'error');
      return;
    }
    receipt.items.forEach((item) => {
      item.confirmed = true;
      rememberProduct(receipt, item);
    });
    persistState();
    renderAll();
    toast('All items confirmed. The receipt is ready to finalize.', 'success');
  }

  function finalizeReceipt() {
    const receipt = getReceipt();
    if (!receipt) return;
    const calc = calculateReceipt(receipt);
    if (splitBlockers(receipt, calc).length) {
      $('#split-readiness')?.focus();
      return;
    }
    const autoConfirmed = Math.max(0, calc.itemCount - calc.confirmedCount);
    receipt.items.forEach((item) => {
      item.confirmed = true;
      rememberProduct(receipt, item);
    });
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
    const linked = linkedMemberIds();
    const owner = householdApp.dataset.householdApp === 'owner';
    const currentMemberId = syncRuntime.user?.memberId || null;
    container.innerHTML = DOMPurify.sanitize(peopleDraft.map((member, index) => {
      const isHouse = member.id === 'house';
      const isLinked = linked.has(member.id);
      const isCurrent = currentMemberId === member.id;
      const canInvite = owner && !isHouse && !isLinked;
      const canClaim = canInvite && !currentMemberId && state.members.some((saved) => saved.id === member.id);
      const accountField = isHouse
        ? '<div class="person-account-note">Shared expenses</div>'
        : isLinked
          ? `<label>Email <span class="optional-label">${isCurrent ? 'Your verified account' : 'From sign-in'}</span><input type="email" value="${escapeHtml(member.email || '')}" readonly></label>`
          : canInvite
            ? personInviteFields(peopleInvites.get(member.id), canClaim, member.id)
            : '<div class="person-account-note">The household owner can invite this person.</div>';
      const trailing = isHouse
        ? '<span class="person-role">Shared basket</span>'
        : isLinked
          ? `<span class="person-role">${isCurrent ? 'You' : 'Account linked'}</span>`
          : `<button class="icon-button person-remove" type="button" data-action="remove-person" data-person-index="${index}" aria-label="Remove ${escapeHtml(member.name || 'person')}">${icon('trash')}</button>`;
      return `
        <div class="person-edit-row" data-person-index="${index}">
          <span class="basket-avatar" style="--member-color:${safeCssColor(member.color)};--member-soft:${safeCssColor(member.soft, '#e4f3ed')}">${escapeHtml((member.name || '?').charAt(0).toUpperCase())}</span>
          <div class="person-edit-fields">
            <label>Name<input data-person-field="name" data-person-index="${index}" type="text" maxlength="32" value="${escapeHtml(member.name || '')}" placeholder="Name"></label>
            ${accountField}
          </div>
          ${trailing}
        </div>`;
    }).join(''), PURIFY_CONFIG);
  }

  function personInviteFields(invite, canClaim, memberId) {
    return `
      <label>Invite email<input class="person-invite-email" type="email" maxlength="160" autocomplete="off"
        autocapitalize="none" spellcheck="false" value="${escapeHtml(invite?.email || '')}" placeholder="Their Google sign-in email"></label>
      <div class="person-invite-actions">
        <button class="button button-primary" type="button" data-action="email-household-invite">Send email invite</button>
        <button class="button button-outline" type="button" data-action="create-household-invite">Create one-time code</button>
        ${canClaim ? `<button class="button button-outline" type="button" data-action="claim-member" data-member-id="${escapeHtml(memberId)}">This is me</button>` : ''}
      </div>
      <p class="person-invite-status" role="status">${escapeHtml(invite?.message || '')}</p>
      <button class="button button-outline person-invite-connect" type="button" data-action="connect-invite-gmail" ${invite?.needsGmail ? '' : 'hidden'}>Connect Gmail</button>
      <div class="person-invite-copy" ${invite?.code ? '' : 'hidden'}>
        <label>Invite code<input readonly spellcheck="false" autocomplete="off" value="${escapeHtml(formattedInviteCode(invite?.code))}"></label>
        <button class="button button-outline" type="button" data-action="copy-household-invite">Copy code</button>
      </div>`;
  }

  function formattedInviteCode(code) {
    return code ? code.match(/.{8}/g).join('-') : '';
  }

  function updatePersonInvite(row, invite) {
    $('.person-invite-status', row).textContent = invite.message || '';
    $('.person-invite-connect', row).hidden = !invite.needsGmail;
    $('.person-invite-copy', row).hidden = !invite.code;
    $('.person-invite-copy input', row).value = formattedInviteCode(invite.code);
  }

  async function saveInvitedPerson(member) {
    await flushSharedChanges();
    const saved = state.members.find((entry) => entry.id === member.id);
    if (linkedMemberIds().has(member.id)) throw new Error('This basket already has a linked account.');
    if (saved?.name === member.name) return;
    if (!saved && state.members.length >= 6) throw new Error('You can track up to 6 baskets, including House.');
    if (state.members.some((entry) => entry.id !== member.id && entry.name.toLowerCase() === member.name.toLowerCase())) {
      throw new Error('Choose a name that is different from the other saved baskets.');
    }
    const members = saved
      ? state.members.map((entry) => entry.id === member.id ? { ...entry, name: member.name } : entry)
      : [...state.members, member];
    applyPeople(members.map(cleanPerson));
    await flushSharedChanges();
    if (!state.members.some((entry) => entry.id === member.id && entry.name === member.name)) {
      throw new Error('The household changed while saving. Review the person’s name and try again.');
    }
  }

  async function submitHouseholdInvite(delivery, button) {
    const row = button.closest('.person-edit-row');
    const draft = peopleDraft?.[Number(row.dataset.personIndex)];
    if (!draft || submittingInvite) return;
    const member = cleanPerson(draft);
    const email = $('.person-invite-email', row);
    const recipient = email.value.trim().toLowerCase();
    const invite = peopleInvites.get(member.id) || { email: recipient };
    peopleInvites.set(member.id, invite);
    const name = $('[data-person-field="name"]', row);
    if (!member.name || !recipient || !email.checkValidity()) {
      invite.message = !member.name ? 'Enter a name for this basket.' : 'Enter a valid Google sign-in email.';
      updatePersonInvite(row, invite);
      (!member.name ? name : email).focus();
      return;
    }

    submittingInvite = true;
    const controls = $$('button:not(:disabled), input:not(:disabled)', $('#people-form'));
    controls.forEach((control) => { control.disabled = true; });
    invite.needsGmail = false;
    invite.message = delivery === 'email' ? 'Sending invite…' : 'Creating invite code…';
    updatePersonInvite(row, invite);

    try {
      await saveInvitedPerson(member);
      const response = await fetch('/api/invites', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ memberId: member.id, email: recipient, delivery, existingCode: invite.code })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !/^[a-f0-9]{32}$/.test(payload.code || '')) {
        if (payload.needsGmail) {
          await refreshGmailStatus({ silent: true });
          invite.needsGmail = gmailRuntime.configured;
          throw new Error(invite.needsGmail
            ? 'Connect Gmail to send the email, or create a code to share.'
            : 'Gmail is unavailable. Create a one-time code to share.');
        }
        throw new Error(payload.error || 'Could not create an invite.');
      }

      invite.code = payload.code;
      invite.message = payload.emailSent
        ? `Invite sent to ${recipient}. They’ll get a link and a one-time code.`
        : payload.error || 'Share this code and the Bill Basket link. The code expires in 48 hours.';
    } catch (error) {
      invite.message = error.message || 'Could not create an invite.';
    } finally {
      updatePersonInvite(row, invite);
      submittingInvite = false;
      controls.forEach((control) => { control.disabled = false; });
      button.focus();
    }
  }

  async function copyHouseholdInvite(button) {
    const row = button.closest('.person-edit-row');
    const member = peopleDraft?.[Number(row.dataset.personIndex)];
    const invite = peopleInvites.get(member?.id);
    const code = $('.person-invite-copy input', row);
    if (!invite || !code.value) return;
    try {
      await navigator.clipboard.writeText(code.value);
      invite.message = 'Invite code copied. It expires 48 hours after creation.';
    } catch {
      code.focus();
      code.select();
      invite.message = 'The code is selected. Copy it to share.';
    }
    updatePersonInvite(row, invite);
  }

  function connectInviteGmail(button) {
    const row = button.closest('.person-edit-row');
    const member = peopleDraft?.[Number(row.dataset.personIndex)];
    const invite = peopleInvites.get(member?.id);
    if (member && invite?.email) {
      try {
        sessionStorage.setItem(INVITE_RESUME_KEY, JSON.stringify({
          memberId: member.id,
          email: invite.email,
          code: invite.code,
          ownerEmail: syncRuntime.user?.email
        }));
      } catch {
        // Gmail can still be connected if browser storage is disabled.
      }
    }
    connectGmail();
  }

  function resumeInviteAfterGmail(result) {
    if (!result) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(INVITE_RESUME_KEY) || 'null');
      sessionStorage.removeItem(INVITE_RESUME_KEY);
      if (!saved || saved.ownerEmail !== syncRuntime.user?.email || linkedMemberIds().has(saved.memberId)) return;
      if (!state.members.some((member) => member.id === saved.memberId && member.role !== 'house')) return;
      openPeopleEditor();
      peopleInvites.set(saved.memberId, {
        email: saved.email,
        code: /^[a-f0-9]{32}$/.test(saved.code || '') ? saved.code : undefined,
        needsGmail: result !== 'connected',
        message: result === 'connected'
          ? 'Gmail connected. You can send the invite now.'
          : 'You can connect Gmail again or create a one-time code.'
      });
      renderPeopleEditor();
      const index = peopleDraft.findIndex((member) => member.id === saved.memberId);
      $(`.person-edit-row[data-person-index="${index}"] [data-action="email-household-invite"]`)?.focus();
    } catch {
      // An unavailable or expired draft does not affect Gmail or basket settings.
    }
  }

  function openPeopleEditor() {
    closeMobileMenu();
    const modal = $('#people-modal');
    if (modal.open) return;
    peopleDraft = BASKETS.map((member) => ({ ...member }));
    peopleInvites.clear();
    renderPeopleEditor();
    modal.showModal();
  }

  function closePeopleEditor() {
    if (submittingInvite) return;
    const modal = $('#people-modal');
    if (modal.open) modal.close();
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
    peopleInvites.delete(member.id);
    peopleDraft.splice(index, 1);
    renderPeopleEditor();
  }

  function cleanPerson(member) {
    const name = String(member.name || '').trim();
    const isHouse = member.id === 'house';
    return {
      ...member,
      name,
      email: String(member.email || '').trim(),
      initial: String(name.charAt(0) || '?').slice(0, 1).toUpperCase(),
      role: isHouse ? 'house' : 'member',
      description: isHouse ? 'Shared home items' : `${name || 'Person'}’s items`
    };
  }

  function savePeople() {
    if (!peopleDraft) return;
    const cleaned = peopleDraft.map(cleanPerson);
    const names = cleaned.map((member) => member.name.toLowerCase());
    const invalid = names.findIndex((name, index) => !name || names.indexOf(name) !== index);
    if (invalid !== -1) {
      const nameField = $(`[data-person-field="name"][data-person-index="${invalid}"]`);
      showFieldError(nameField, names[invalid] ? 'Choose a different name for this basket.' : 'Enter a name for this basket.');
      return;
    }
    applyPeople(cleaned);
    closePeopleEditor();
    toast('People and baskets saved.', 'success');
  }

  function applyPeople(members) {
    state.members = members;
    BASKETS = state.members.map((member, index) => ({ ...member, label: member.name, description: index === 0 || member.role === 'house' ? 'Shared home items' : `${member.name}’s items` }));
    state.contactEmails = Object.fromEntries(
      state.members.filter((member) => member.role !== 'house' && member.email).map((member) => [member.id, member.email])
    );
    state.receipts.forEach((receipt) => {
      receipt.paymentStatus = { ...defaultPaymentStatus(), ...(receipt.paymentStatus || {}) };
    });
    persistState();
    renderAll();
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

  function memberEmail(personId) {
    const member = state.members.find((entry) => entry.id === personId && entry.role !== 'house');
    return String(member?.email || '').trim();
  }

  function fillReminderFields(person = null) {
    const selectedPerson = person || $('#reminder-person-input').value;
    const draft = reminderMode === 'monthly'
      ? monthlyReminderDraft(selectedPerson, reminderScheduleId)
      : reminderMode === 'recurring-nudge'
        ? recurringNudgeDraft(selectedPerson, reminderChargeId, reminderOccurrenceDate)
        : reminderDraft(reminderBasketId, selectedPerson, reminderReceiptId, reminderMode);
    if (!draft) return;
    $('#reminder-email-input').value = memberEmail(selectedPerson);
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
    const verifiedEmail = memberEmail(person);
    if (!verifiedEmail) return null;
    const existing = reminderScheduleFor(person);
    const schedule = {
      ...(existing || {}),
      id: existing?.id || reminderScheduleId || uid('reminder'),
      personId: person,
      email: verifiedEmail,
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
    const email = memberEmail(person);
    const day = Number($('#reminder-day-input')?.value) || 1;
    if (!person) return;
    if (repeat) {
      if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
        $('#reminder-repeat-monthly').checked = false;
        toast('This person needs to sign in before automatic email reminders can be enabled.', 'error');
        return;
      }
      saveReminderSchedule(person, email, day, false);
    } else {
      state.reminderSchedules = (state.reminderSchedules || []).filter((entry) => entry.personId !== person);
      persistState();
      renderMonthlyReminders();
    }
  }

  async function sendReminderEmail() {
    const person = $('#reminder-person-input').value;
    const email = memberEmail(person);
    const subject = $('#reminder-subject-input').value.trim();
    const message = $('#reminder-message-input').value.trim();
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      toast('This person needs to accept the invite and sign in before email reminders can be sent.', 'error');
      return;
    }
    $('#reminder-email-input').value = email;
    const repeatMonthly = Boolean($('#reminder-repeat-monthly')?.checked);
    const reminderDay = Number($('#reminder-day-input')?.value) || Math.min(28, parseLocalDate(localISO()).getDate());
    let schedule = null;
    if (repeatMonthly) {
      schedule = saveReminderSchedule(person, email, reminderDay, reminderMode === 'monthly');
    } else {
      state.reminderSchedules = (state.reminderSchedules || []).filter((entry) => entry.personId !== person);
      persistState();
      renderMonthlyReminders();
    }
    if (!emailSenderConfigured()) {
      toast('Connect Gmail once to send directly and automatically.', 'error');
      openEmailSettings();
      return;
    }
    try {
      await flushSharedChanges(true);
      await sendEmailThroughProvider(email, basketLabel(person), subject, message);
      const savedSchedule = schedule ? reminderScheduleFor(person) : null;
      if (savedSchedule) {
        savedSchedule.lastSentMonth = monthStartISO();
        savedSchedule.lastSentAt = new Date().toISOString();
        savedSchedule.lastSendError = '';
        persistState();
      }
      renderMonthlyReminders();
      closeReminder();
      toast(`Email sent directly to ${basketLabel(person)}.`, 'success');
    } catch (error) {
      const messageText = error?.message || 'Email delivery failed.';
      const savedSchedule = schedule ? reminderScheduleFor(person) : null;
      if (savedSchedule) {
        savedSchedule.lastSendError = messageText;
        persistState();
      }
      toast(`Email could not be sent: ${messageText}`, 'error');
    }
  }

  async function clearWorkspace() {
    if (!window.confirm('Clear receipts, recurring bills, product history, schedules, and receipt photos for every signed-in member? Signed-in people and their verified emails will stay linked.')) return;
    const resetLocalState = seedState();
    resetLocalState.members = state.members.map((member) => ({ ...member }));
    resetLocalState.contactEmails = Object.fromEntries(
      resetLocalState.members.filter((member) => member.role !== 'house' && member.email).map((member) => [member.id, member.email])
    );
    state = resetLocalState;
    if (!householdSuffix) {
      localStorage.removeItem('billBasketState.v1');
      localStorage.removeItem('billBasketState.v2');
    }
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
        setSignedInUser(payload.user);
        applySharedState(payload.state);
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
      ? { ...existing, image: existing.image || PRODUCT_PLACEHOLDER_IMAGE }
      : {
          id: uid('item'),
          name: '',
          price: 0,
          qty: 1,
          category: 'other',
          image: PRODUCT_PLACEHOLDER_IMAGE,
          assignedTo: '',
          confirmed: false,
          confidence: null,
          source: 'manual'
        };
    $('#item-dialog-title').textContent = existing ? 'Edit this purchase' : 'Add an item';
    $('[data-action="delete-item"]').hidden = !existing;
    const itemBasketSelect = $('#item-basket-input');
    itemBasketSelect.innerHTML = DOMPurify.sanitize(`<option value="">Unassigned</option>${BASKETS.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join('')}`, PURIFY_CONFIG);
    $('#item-name-input').value = itemDraft.name || '';
    $('#item-qty-input').value = itemDraft.qty || 1;
    $('#item-price-input').value = Number(itemDraft.price || 0).toFixed(2);
    $('#item-barcode-input').value = itemDraft.barcode || '';
    $('#barcode-lookup-status').textContent = itemDraft.barcode ? 'Barcode saved with this product.' : '';
    $('#item-basket-input').value = itemDraft.assignedTo || '';
    const suggestion = suggestedRetailProduct(receipt, itemDraft);
    $('#item-catalog-suggestion').hidden = !suggestion;
    $('#item-photo-preview').src = itemPhotoSource(itemDraft, receipt);
    if (suggestion) {
      $('#item-catalog-name').textContent = suggestion.name;
      $('#item-catalog-link').href = suggestion.listing;
    }
    const modal = $('#item-modal');
    if (!modal.open) modal.showModal();
    window.setTimeout(() => $('#item-name-input').focus(), 30);
  }

  function confirmRetailProduct() {
    const candidate = suggestedRetailProduct(getReceipt(editingReceiptId), itemDraft);
    if (!candidate) return;
    itemDraft.name = candidate.name;
    itemDraft.category = candidate.category;
    itemDraft.barcode = candidate.barcode;
    itemDraft.image = `/api/products/${candidate.barcode}/image`;
    $('#item-name-input').value = itemDraft.name;
    $('#item-barcode-input').value = itemDraft.barcode;
    $('#item-catalog-suggestion').hidden = true;
    $('#barcode-lookup-status').textContent = 'Store product selected. Save the item to keep it.';
  }

  function saveItemEditor() {
    const receipt = getReceipt(editingReceiptId);
    if (!receipt || !itemDraft) return;
    const name = $('#item-name-input').value.trim();
    const priceField = $('#item-price-input');
    const price = priceField.valueAsNumber;
    const qtyField = $('#item-qty-input');
    const qty = qtyField.value === '' && !qtyField.validity.badInput ? 1 : qtyField.valueAsNumber;
    const barcode = $('#item-barcode-input').value.trim();
    if (!name) {
      showFieldError($('#item-name-input'), 'Give this item a name first.');
      return;
    }
    if (!Number.isFinite(qty) || qty < 0.01) {
      showFieldError(qtyField, 'Enter a quantity of 0.01 or more.');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      showFieldError(priceField, 'Enter a valid line price.');
      return;
    }
    if (barcode && !/^\d{8,14}$/.test(barcode)) {
      showFieldError($('#item-barcode-input'), 'A barcode must contain 8–14 digits.');
      return;
    }

    const updated = {
      ...itemDraft,
      name,
      price: roundMoney(price),
      qty,
      barcode,
      category: itemDraft.category === 'other' ? findCategory(name) : itemDraft.category,
      image: itemDraft.image || PRODUCT_PLACEHOLDER_IMAGE,
      assignedTo: $('#item-basket-input').value || '',
      confirmed: itemDraft.confirmed || false,
      needsAction: false,
      reviewReason: '',
      recognitionMethod: itemDraft.barcode ? 'barcode' : 'user-confirmed',
      inferredPrice: false
    };

    const wasEditingItem = Boolean(editingItemId);
    if (editingItemId) {
      const index = receipt.items.findIndex((item) => item.id === editingItemId);
      if (index !== -1) receipt.items[index] = updated;
    } else {
      receipt.items.push(updated);
    }
    rememberProduct(receipt, updated);
    refreshReceiptReconciliation(receipt);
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

  async function fetchBarcodeProduct(barcode) {
    const response = await fetch(`/api/products/${encodeURIComponent(barcode)}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'Product lookup failed.');
    return payload;
  }

  function applyCatalogProductToItem(item, product) {
    const brand = String(product.brand || '').trim();
    const productName = String(product.productName || '').trim();
    const canonicalName = brand && !productName.toLowerCase().includes(brand.toLowerCase())
      ? `${brand} ${productName}`
      : productName;
    item.name = canonicalName || item.name;
    item.category = product.category || item.category;
    item.image = product.image || item.image;
    item.barcode = product.barcode || item.barcode;
    item.needsAction = false;
    item.reviewReason = '';
    item.recognitionMethod = 'barcode';
    item.matchScore = 1;
  }

  async function lookupBarcodeProduct() {
    if (!itemDraft) return;
    const input = $('#item-barcode-input');
    const status = $('#barcode-lookup-status');
    const button = $('#item-barcode-lookup');
    const barcode = input.value.trim();
    if (!/^\d{8,14}$/.test(barcode)) {
      input.focus();
      toast('Enter the 8–14 digit barcode printed on the package.', 'error');
      return;
    }
    button.disabled = true;
    status.textContent = 'Checking the product catalog…';
    try {
      const product = await fetchBarcodeProduct(barcode);
      if (!product.found) {
        status.textContent = 'Not in the public catalog yet. Your confirmed name will still be saved to the household library.';
        return;
      }
      itemDraft.barcode = barcode;
      applyCatalogProductToItem(itemDraft, product);
      $('#item-name-input').value = itemDraft.name;
      $('#item-photo-preview').src = safeImageSrc(itemDraft.image, productImage(itemDraft.name));
      status.textContent = `${product.source || 'Catalog'} match found${product.quantity ? ` · ${product.quantity}` : ''}. Save to teach Bill Basket.`;
    } catch (error) {
      status.textContent = error.message || 'Product lookup failed.';
      toast(status.textContent, 'error');
    } finally {
      button.disabled = false;
    }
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
    refreshReceiptReconciliation(receipt);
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
    persistState({ remote: false });
    renderCalendar();
  }

  function shiftMonth(direction) {
    const date = parseLocalDate(state.calendarMonth || monthStartISO());
    const next = new Date(date.getFullYear(), date.getMonth() + direction, 1, 12);
    state.calendarMonth = localISO(next);
    state.selectedDate = localISO(next);
    persistState({ remote: false });
    renderAll();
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
      showFieldError($('#recurring-name-input'), 'Give this recurring bill a name.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showFieldError($('#recurring-amount-input'), 'Enter an amount greater than zero.');
      return;
    }
    if (!firstDueDate) {
      showFieldError($('#recurring-first-date-input'), 'Choose the first due date.');
      return;
    }
    if (endDate && endDate < firstDueDate) {
      showFieldError($('#recurring-end-date-input'), 'Choose an end date on or after the first due date.');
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

      const bounds = ReceiptIntelligence.findReceiptPhotoBounds(pixels, analysisWidth, analysisHeight);
      if (!bounds) return dataUrl;
      const { horizontalRun, verticalRun } = bounds;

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
      if (enhance && !bounds.shaded) {
        const enhanced = outputContext.getImageData(0, 0, outputCanvas.width, outputCanvas.height);
        const enhancedPixels = enhanced.data;
        for (let index = 0; index < enhancedPixels.length; index += 4) {
          const r = enhancedPixels[index], g = enhancedPixels[index + 1], b = enhancedPixels[index + 2];
          const gray = r > g + 35 && r > b + 35 ? Math.max(r, g, b) : 0.299 * r + 0.587 * g + 0.114 * b;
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
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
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

  let receiptUploadQueue = Promise.resolve();
  function queueReceiptFiles(files) {
    const batch = Array.from(files || []);
    receiptUploadQueue = receiptUploadQueue.catch(() => {}).then(async () => {
      for (const file of batch) {
        while (state.ocr || preparingReceipt) await new Promise(resolve => setTimeout(resolve, 250));
        try {
          await handleReceiptFile(file);
        } catch (error) {
          console.error('Queued receipt failed', error?.message || error);
          state.ocr = null;
          preparingReceipt = false;
          renderAll();
          toast('Receipt processing failed. Check the saved photo or retry.', 'error');
        }
      }
    });
    return receiptUploadQueue;
  }

  async function handleReceiptFile(file) {
    if (!file) return;
    if (state.ocr || preparingReceipt) {
      toast('Wait for the current receipt to finish scanning.', 'error');
      return;
    }
    if (!/^(image\/|application\/pdf$)/i.test(file.type) && !/\.(?:gif|heic|heif|jpe?g|pdf|png|webp)$/i.test(file.name)) {
      toast('Choose a receipt image or PDF.', 'error');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast('That file is larger than 15 MB. Try a smaller photo.', 'error');
      return;
    }
    let preparedImage;
    preparingReceipt = true;
    try {
      preparedImage = await prepareReceiptFile(file);
    } catch (error) {
      console.error('Receipt preparation failed', error?.name || '', error?.message || '', error?.stack || '');
      toast(error.message || 'That file could not be opened. Try a JPG or PNG.', 'error');
      return;
    } finally {
      preparingReceipt = false;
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

  function debugOcrText(label, text) {
    const params = new URLSearchParams(window.location.search);
    if (!/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) || !['1', 'full'].includes(params.get('ocr_debug'))) return;
    let output = $('#ocr-debug-output');
    if (!output) {
      output = document.createElement('pre');
      output.id = 'ocr-debug-output';
      output.style.cssText = 'position:relative;z-index:20;max-height:320px;overflow:auto;margin:16px;padding:12px;background:#111;color:#f8f8f2;font:12px/1.45 monospace;white-space:pre-wrap';
      appMain.prepend(output);
    }
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/\b\d{8,}\b/g, '[redacted-number]').trim());
    const usefulLines = params.get('ocr_debug') === 'full'
      ? lines.filter(Boolean)
      : lines.filter((line) => priceMatches(line).length || /sprouts|trader|whole\s+foods|grocery|dairy|beans|chick|oat|total|balance|due/i.test(line));
    output.textContent += `\n[${label}]\n${usefulLines.join('\n')}\n`;
  }

  function debugParsedReceipt(label, parsed) {
    const params = new URLSearchParams(window.location.search);
    if (!/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) || !['1', 'full'].includes(params.get('ocr_debug'))) return;
    let output = $('#ocr-debug-output');
    if (!output) return;
    const itemSum = (parsed?.items || []).reduce((sum, item) => sum + Number(item.price || 0), 0);
    output.textContent += `[${label} parsed] merchant=${parsed?.merchant || ''} total=${Number(parsed?.total || 0).toFixed(2)} itemSum=${itemSum.toFixed(2)} items=${parsed?.items?.length || 0} prices=${parsed?.monetaryAmountCount || 0} largest=${Number(parsed?.largestAmount || 0).toFixed(2)} source=${parsed?.totalSource || 'none'}\n`;
    if (params.get('ocr_debug') === 'full') {
      output.textContent += `${(parsed?.items || []).map((item) => `${item.name}=${Number(item.price || 0).toFixed(2)}`).join(' | ')}\n`;
    }
  }

  function validReceiptDate(year, month, day) {
    if (year < 1990 || year > new Date().getFullYear() + 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day;
  }

  function parseReceiptDate(fullText) {
    const candidates = [];
    const monthNumbers = {
      january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
      july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
      jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12
    };
    const monthWord = '(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';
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

    const dayMonthWord = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s,.-]+${monthWord}[\\s,.-]+(20\\d{2})\\b`, 'gi');
    while ((match = dayMonthWord.exec(fullText)) !== null) {
      const day = Number(match[1]);
      const month = monthNumbers[String(match[2]).toLowerCase()];
      const year = Number(match[3]);
      if (validReceiptDate(year, month, day)) candidates.push({ year, month, day, score: 3 });
    }

    const monthWordFirst = new RegExp(`\\b${monthWord}[\\s.]+(\\d{1,2})(?:st|nd|rd|th)?[,]?[\\s]+(20\\d{2})\\b`, 'gi');
    while ((match = monthWordFirst.exec(fullText)) !== null) {
      const month = monthNumbers[String(match[1]).toLowerCase()];
      const day = Number(match[2]);
      const year = Number(match[3]);
      if (validReceiptDate(year, month, day)) candidates.push({ year, month, day, score: 3 });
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
    const catalog = parsedReceiptCatalogEvidence(parsed);
    const ratio = total ? subtotal / total : 1;
    const balance = total ? Math.max(0, 1 - Math.abs(1 - ratio)) : 1;
    const overagePenalty = total && ratio > 1.1 ? (ratio - 1.1) * 50 : 0;
    const suspiciousPenalty = items.filter((item) => ReceiptIntelligence.nameNeedsAction(item.name)).length * 12;
    const noTotalPenalty = total ? 0 : 25;
    const amountCount = Math.max(0, Number(parsed?.monetaryAmountCount) || 0);
    const largestAmount = Math.max(0, Number(parsed?.largestAmount) || 0);
    const sparsePenalty = catalog.strong
      ? 0
      : amountCount >= 6 && items.length < 2
        ? 48
        : amountCount >= 10 && items.length < 3
          ? 22
          : 0;
    const implausibleTotalPenalty = !catalog.strong && total && largestAmount > total * 1.35 + 0.02 ? 45 : 0;
    const catalogBonus = catalog.matchedCount * 18 + (catalog.strong ? 12 : 0);
    const unmatchedStorePenalty = catalog.store ? catalog.unmatchedCount * 18 : 0;
    return items.length * 10 + balance * 40 + (total ? 6 : 0)
      + catalogBonus
      - overagePenalty - suspiciousPenalty - noTotalPenalty - sparsePenalty - implausibleTotalPenalty - unmatchedStorePenalty;
  }

  function parsedReceiptCatalogEvidence(parsed) {
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    const total = Math.max(0, Number(parsed?.total) || 0);
    const printedSubtotal = Math.max(0, Number(parsed?.subtotal) || 0);
    const tax = Math.max(0, Number(parsed?.tax) || 0);
    const itemTotal = items.reduce((sum, item) => sum + Number(item.price || 0), 0);
    const store = ReceiptIntelligence.identifyStore(parsed?.merchant || '', parsed?.rawText || '');
    const matchedCount = items.filter((item) => ReceiptIntelligence.matchProduct(
      item.rawName || item.name,
      parsed?.merchant || '',
      state.productLibrary || []
    )).length;
    const targetSubtotal = printedSubtotal || (tax && total > tax ? total - tax : total);
    const arithmeticExact = Boolean(total)
      && Math.abs(itemTotal - targetSubtotal) <= 0.02;
    return {
      store,
      matchedCount,
      unmatchedCount: Math.max(0, items.length - matchedCount),
      strong: Boolean(store && items.length && matchedCount === items.length && arithmeticExact)
    };
  }

  function parsedReceiptExact(parsed) {
    if (!parsed?.total || !parsed?.items?.length || parsed.totalSource !== 'label' || parsed.totalConflict) return false;
    const cents = value => Math.round((Number(value) || 0) * 100);
    const items = parsed.items.reduce((sum, item) => sum + cents(item.price), 0);
    const tax = cents(parsed.tax);
    const total = cents(parsed.total);
    return items + tax === total && (!parsed.subtotal || cents(parsed.subtotal) === items);
  }

  function parsedReceiptCoverage(parsed) {
    const subtotal = (Array.isArray(parsed?.items) ? parsed.items : [])
      .reduce((sum, item) => sum + Number(item.price || 0), 0);
    return parsed?.total ? subtotal / Number(parsed.total) : (parsed?.items?.length ? 1 : 0);
  }

  function parsedReceiptStructureNeedsReview(parsed) {
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    if (parsedReceiptCatalogEvidence(parsed).strong) return false;
    const amountCount = Math.max(0, Number(parsed?.monetaryAmountCount) || 0);
    const total = Math.max(0, Number(parsed?.total) || 0);
    const largestAmount = Math.max(0, Number(parsed?.largestAmount) || 0);
    const minimumItems = amountCount >= 10 ? 3 : amountCount >= 6 ? 2 : 1;
    return (amountCount >= 4 && items.length < minimumItems)
      || (!total && amountCount > 2)
      || (total > 0 && largestAmount > total * 1.35 + 0.02);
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
      { pattern: /\b(?:S)?PROUTS\b/i, name: 'Sprouts Farmers Market' },
      { pattern: /\bTRADER\s*JOE'?S\b/i, name: "Trader Joe's" },
      { pattern: /^\s*TRAD(?:ER|EK)(?:\s+JOE'?S?)?\s*$/im, name: "Trader Joe's" },
      { pattern: /\bWHOLE\s*FOODS\b/i, name: 'Whole Foods Market' },
      { pattern: /\bGROCERY\s*OUTLET\b|\bBARGAIN\s*MARKET\b/i, name: 'Grocery Outlet' },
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
    const standaloneAmount = (line) => {
      const amounts = priceMatches(line);
      if (amounts.length !== 1) return 0;
      const entry = amounts[0];
      const remainder = `${line.slice(0, entry.index)} ${line.slice(entry.index + entry.length)}`
        .replace(/[$€£()\s:=-]/g, '');
      return remainder ? 0 : entry.amount;
    };
    const labeledAmount = (pattern) => {
      let amount = 0;
      for (let index = 0; index < lines.length; index += 1) {
        if (!pattern.test(lines[index])) continue;
        const inlineAmounts = priceMatches(lines[index]);
        if (inlineAmounts.length) {
          amount = inlineAmounts.at(-1).amount;
          continue;
        }
        for (let offset = 1; offset <= 2; offset += 1) {
          const nextLine = lines[index + offset] || '';
          if (!nextLine || /%/.test(nextLine)) continue;
          const companionAmount = standaloneAmount(nextLine);
          if (companionAmount) {
            amount = companionAmount;
            break;
          }
          if (/[a-z]/i.test(nextLine)) break;
        }
      }
      return roundMoney(amount);
    };
    const subtotal = labeledAmount(/\b(subtota[l1i]|sub\s+total|sub-total|net\s*sales?|merchandise\s+total|item\s+total)\b/i);
    const tax = labeledAmount(/\b(sales\s+tax|tax|vat|gst|mwst)\b/i);
    const totalPattern = /\b(grand\s+[tliyf]otal|[tliyf]otal|amount\s+due|balance\s+(?:due|to\s+pay)|(?:ba|e[.]?)?lance\s+due|summe|gesamt|zu\s+zahlen|endbetrag|totaal|te\s+betalen|montant|totale|suma|importe)\b/i;
    const excludedTotalPattern = /\b(subtota[l1i]|sub\s+total|sub-total|net\s*sales?|[tliyf]otal\s+savings?|[tliyf]otal\s+discount|[tliyf]otal\s+bottle\s+deposit|tax\s+[tliyf]otal)\b/i;
    const monetaryAmounts = lines
      .filter((line) => !/%/.test(line) && !/\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/.test(line))
      .flatMap((line) => priceMatches(line).map((entry) => entry.amount));
    const monetaryAmountCount = monetaryAmounts.length;
    const largestAmount = monetaryAmounts.length ? Math.max(...monetaryAmounts) : 0;
    let total = 0;
    let totalSource = '';
    const labeledTotals = new Set();
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!totalPattern.test(line) || excludedTotalPattern.test(line) || /\b(tax|vat|gst|mwst)\b/i.test(line)) continue;
      const amounts = priceMatches(line);
      const amount = amounts.at(-1)?.amount || standaloneAmount(lines[index + 1] || '');
      if (amount) {
        total = amount;
        totalSource = 'label';
        labeledTotals.add(Math.round(amount * 100));
      }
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
      if (repeatedAmount) {
        total = Number(repeatedAmount[0]);
        totalSource = 'repeated';
      }
    }

    const items = [];
    const addItem = (name, price, quantity = 1) => {
      let cleaned = cleanOcrName(name)
        .replace(/^\d{4,}\s+/, '')
        .replace(/^\d+(?:[.,]\d+)?\s*[xX@]\s*/, '')
        .replace(/(?:\s+(?:USD|EUR|GBP)?\s*[$€£]?\s*\d{1,5}[.,]\d{2})+\s*$/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (/^(price|amount|charge|paid)$/i.test(cleaned)) cleaned = inferReceiptChargeName(fullText);
      if (cleaned.length < 2 || cleaned.length > 90 || /^\d[\d\s.,-]*$/.test(cleaned)) return;
      const rawName = cleaned;
      const normalizedName = normalizeTitleCase(cleaned);
      const barcode = rawName.match(/\b\d{8,14}\b/)?.[0] || '';
      if (items.length >= 500) return;
      items.push({
        id: uid('item'),
        name: normalizedName,
        rawName,
        barcode,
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

    const parsedLineItems = ReceiptIntelligence.parseOcrLineItems(fullText, {
      total,
      confidence: overallConfidence,
      dedupeRepeatedLines: Boolean(data.dedupeRepeatedLines)
    });
    parsedLineItems.items.forEach((item) => addItem(item.rawName, item.price, item.qty));
    const unpricedCandidates = parsedLineItems.unpricedCandidates;

    if (!total) {
      const serviceName = inferReceiptChargeName(fullText);
      const explicitChargeLine = lines.find((line) => /\b(price|amount|charge|paid|pre-?pay|sale)\b/i.test(line) && priceMatches(line).length);
      if (serviceName !== 'Receipt charge' || explicitChargeLine) {
        const amounts = lines.flatMap((line) => priceMatches(line).map((entry) => entry.amount));
        if (amounts.length) {
          total = Math.max(...amounts);
          totalSource = 'service-amount';
        }
      }
    }

    if (total && items.length > 1) {
      const filtered = items.filter((item) => !(
        Math.abs(item.price - total) <= 0.02
        && ReceiptIntelligence.nameNeedsAction(item.name)
      ));
      if (filtered.length) items.splice(0, items.length, ...filtered);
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

    if (!items.length && total) {
      const serviceName = inferReceiptChargeName(fullText);
      const groceryReceipt = /\b(sprouts|trader\s*joe'?s?|whole\s*foods?|grocery\s*outlet|safeway|costco|market|grocery)\b/i.test(fullText);
      if (serviceName !== 'Receipt charge' || !groceryReceipt) addItem(serviceName, total);
    }

    return {
      merchant,
      date,
      total: roundMoney(total),
      subtotal,
      tax,
      totalSource,
      totalConflict: labeledTotals.size > 1,
      monetaryAmountCount,
      largestAmount: roundMoney(largestAmount),
      rawText: fullText,
      unpricedCandidates: [...new Set(unpricedCandidates)].slice(0, 20),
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
    const text = ReceiptIntelligence.receiptTextFromBoxes(items);
    const confidence = items.length
      ? items.reduce((sum, item) => sum + Number(item.score || 0), 0) / items.length * 100
      : 0;
    debugOcrText('PaddleOCR', text);
    return { text, confidence };
  }

  function applyAdaptiveThreshold(canvas) {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = imageData.data;
    const width = canvas.width;
    const height = canvas.height;
    const stride = width + 1;
    const integral = new Uint32Array((width + 1) * (height + 1));
    for (let y = 1; y <= height; y += 1) {
      let rowSum = 0;
      for (let x = 1; x <= width; x += 1) {
        const pixelIndex = ((y - 1) * width + (x - 1)) * 4;
        const gray = Math.round(0.299 * pixels[pixelIndex] + 0.587 * pixels[pixelIndex + 1] + 0.114 * pixels[pixelIndex + 2]);
        rowSum += gray;
        integral[y * stride + x] = integral[(y - 1) * stride + x] + rowSum;
        pixels[pixelIndex + 3] = gray;
      }
    }
    const radius = Math.max(10, Math.round(width / 70));
    for (let y = 0; y < height; y += 1) {
      const top = Math.max(0, y - radius);
      const bottom = Math.min(height - 1, y + radius);
      for (let x = 0; x < width; x += 1) {
        const left = Math.max(0, x - radius);
        const right = Math.min(width - 1, x + radius);
        const area = (right - left + 1) * (bottom - top + 1);
        const sum = integral[(bottom + 1) * stride + right + 1]
          - integral[top * stride + right + 1]
          - integral[(bottom + 1) * stride + left]
          + integral[top * stride + left];
        const localMean = sum / area;
        const pixelIndex = (y * width + x) * 4;
        const gray = pixels[pixelIndex + 3];
        const value = gray < localMean - 16 ? 0 : 255;
        pixels[pixelIndex] = value;
        pixels[pixelIndex + 1] = value;
        pixels[pixelIndex + 2] = value;
        pixels[pixelIndex + 3] = 255;
      }
    }
    context.putImageData(imageData, 0, 0);
  }

  function mergeReceiptTileText(parts) {
    const lines = [];
    const normalize = line => line.trim().replace(/\s+/g, ' ').toLowerCase();
    for (const part of parts) {
      const next = String(part || '').split(/\r?\n/).filter(line => line.trim());
      let overlap = 0;
      for (let n = Math.min(20, lines.length, next.length); n >= 2; n--) {
        if (lines.slice(-n).every((line, i) => normalize(line) === normalize(next[i]))) {
          overlap = n;
          break;
        }
      }
      lines.push(...next.slice(overlap));
    }
    return lines.join('\n');
  }

  async function receiptOcrTiles(imageUrl, adaptive = false) {
    const image = await loadImageElement(imageUrl);
    if (image.naturalHeight < 2200 || image.naturalHeight < image.naturalWidth * 1.35) return [];
    const tileHeight = Math.min(1900, Math.max(1100, Math.round(image.naturalWidth * 1.25)));
    const overlap = Math.round(tileHeight * 0.16);
    const stride = tileHeight - overlap;
    const tiles = [];
    for (let y = 0; y < image.naturalHeight && tiles.length < 6; y += stride) {
      const height = Math.min(tileHeight, image.naturalHeight - y);
      if (height < tileHeight * 0.35 && tiles.length) break;
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, y, image.naturalWidth, height, 0, 0, image.naturalWidth, height);
      if (adaptive) applyAdaptiveThreshold(canvas);
      tiles.push(adaptive ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.94));
      if (y + height >= image.naturalHeight) break;
    }
    return tiles;
  }

  function rememberProduct(receipt, item) {
    if (!receipt || !item || item.needsAction || !Number(item.price)) return;
    state.productLibrary = ReceiptIntelligence.learnProduct(state.productLibrary, {
      id: uid('product'),
      merchant: receipt.merchant,
      date: receipt.date,
      item
    });
  }

  function refreshReceiptReconciliation(receipt) {
    if (!receipt) return;
    const reconciled = ReceiptIntelligence.reconcileReceipt({
      items: receipt.items || [],
      total: receipt.totalInferred ? 0 : receipt.total,
      subtotal: receipt.subtotal,
      tax: receipt.tax
    }, {
      createId: () => uid('item'),
      imageForName: productImage
    });
    receipt.items = reconciled.items;
    receipt.reconciliation = reconciled.reconciliation;
  }

  function confirmInferredTotal() {
    const receipt = getReceipt();
    if (!receipt || !receipt.totalInferred) return;
    receipt.total = receiptSubtotal(receipt);
    receipt.totalInferred = false;
    refreshReceiptReconciliation(receipt);
    persistState();
    renderAll();
    toast(`Receipt total confirmed at ${formatCurrency(receipt.total)}.`, 'success');
  }

  function canRescanReceipt(receipt) {
    return Boolean(receipt?.imageUrl && receipt.status === 'review' && receipt.items.every((item) =>
      !item.assignedTo && !item.confirmed && ['ocr', 'arithmetic'].includes(item.source)
      && !['user-confirmed', 'barcode'].includes(item.recognitionMethod)));
  }

  async function rescanReceipt() {
    const receipt = getReceipt();
    if (state.ocr || !canRescanReceipt(receipt)) return;
    state.ocr = { receiptId: receipt.id, progress: 0.03, status: 'Preparing the saved photo…', retry: true };
    renderAll();
    await runReceiptOcr(receipt, await autoCropReceipt(receipt.imageUrl));
  }

  async function applyParsedReceipt(receipt, parsed, sourceLabel = 'receipt photo') {
    const enriched = ReceiptIntelligence.enrichReceipt(parsed, {
      rawText: parsed.rawText || '',
      productLibrary: state.productLibrary,
      createId: () => uid('item'),
      imageForName: productImage
    });
    if (state.ocr?.retry && (!canRescanReceipt(receipt) || getReceipt(receipt.id) !== receipt
      || !enriched.items.length || enriched.reconciliation?.status !== 'balanced')) {
      state.ocr = null;
      renderAll();
      toast('The saved photo still needs a manual review. Its existing items were kept.', 'error');
      return;
    }
    for (const item of enriched.items) {
      const product = suggestedRetailProduct(enriched, item);
      if (!product) continue;
      item.name = product.name;
      item.needsAction = true;
      item.reviewReason = 'Check the store photo to confirm this product and its price.';
    }
    const barcodeItems = enriched.items
      .filter((item) => /^\d{8,14}$/.test(String(item.barcode || '')))
      .slice(0, 4);
    for (const item of barcodeItems) {
      try {
        const catalogProduct = await fetchBarcodeProduct(item.barcode);
        if (catalogProduct.found) applyCatalogProductToItem(item, catalogProduct);
      } catch {
        item.needsAction = true;
        item.reviewReason = 'A barcode was detected, but the product catalog could not verify it. Confirm the name and price.';
      }
    }
    if (state.ocr?.retry && (!canRescanReceipt(receipt) || getReceipt(receipt.id) !== receipt)) {
      state.ocr = null;
      renderAll();
      return;
    }
    const itemSubtotal = enriched.items.reduce((sum, item) => sum + item.price, 0);
    receipt.merchant = enriched.merchant || 'Scanned receipt';
    receipt.storeId = enriched.storeId || '';
    receipt.date = enriched.date || localISO();
    receipt.subtotal = enriched.subtotal || 0;
    receipt.tax = enriched.tax || 0;
    receipt.total = enriched.total || roundMoney(itemSubtotal);
    receipt.totalInferred = !enriched.total && itemSubtotal > 0;
    receipt.items = enriched.items;
    receipt.reconciliation = enriched.reconciliation;
    receipt.status = 'review';
    receipt.paymentStatus = { ...defaultPaymentStatus(), ...(receipt.paymentStatus || {}) };
    receipt.sourceName = receipt.sourceName || sourceLabel;
    if (enriched.date && enriched.date !== localISO()) {
      state.selectedDate = enriched.date;
      state.calendarMonth = monthStartISO(enriched.date);
    }
    state.ocr = null;
    persistState();
    renderAll();
    if (enriched.items.length) {
      const reviewItems = receiptActionItems(receipt);
      const arithmeticNeedsReview = receipt.totalInferred || receipt.reconciliation?.needsAction;
      const actions = reviewItems.length + (arithmeticNeedsReview && !reviewItems.some((item) => item.source === 'arithmetic') ? 1 : 0);
      toast(actions
        ? `Found ${enriched.items.length} line item${enriched.items.length === 1 ? '' : 's'}; ${actions} need${actions === 1 ? 's' : ''} confirmation.`
        : `Found ${enriched.items.length} line item${enriched.items.length === 1 ? '' : 's'} and reconciled the totals.`, actions ? 'error' : 'success');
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
        debugParsedReceipt('PaddleOCR', parsedPaddle);
        paddleCandidate = parsedPaddle;
        fallbackLanguages = receiptOcrLanguages(paddleResult.text);
        let coverage = parsedReceiptCoverage(parsedPaddle);
        if (parsedPaddle.items.length && coverage < 0.45 && imageUrl !== receipt.imageUrl) {
          updateOcrUI(0.86, 'Checking the full photo for missed lines…');
          const fullPhotoResult = await runPaddleReceiptOcr(receipt.imageUrl);
          const fullPhotoParsed = parseReceiptText(fullPhotoResult.text, { confidence: fullPhotoResult.confidence });
          debugParsedReceipt('PaddleOCR full photo', fullPhotoParsed);
          if (parsedReceiptQuality(fullPhotoParsed) > parsedReceiptQuality(paddleCandidate)) {
            paddleCandidate = fullPhotoParsed;
            coverage = parsedReceiptCoverage(fullPhotoParsed);
          }
          fallbackLanguages = receiptOcrLanguages(`${paddleResult.text}\n${fullPhotoResult.text}`);
        }
        const paddleStore = ReceiptIntelligence.identifyStore(paddleCandidate.merchant, paddleResult.text);
        const paddleCatalogEvidence = parsedReceiptCatalogEvidence(paddleCandidate);
        const groceryNeedsDeeperPass = Boolean(paddleStore)
          && ((paddleCandidate.items.length < 2 && !paddleCatalogEvidence.strong) || coverage < 0.95);
        const suspiciousPaddleItems = paddleCandidate.items.filter((item) => ReceiptIntelligence.nameNeedsAction(item.name));
        const tooManySuspiciousPaddleItems = suspiciousPaddleItems.length > Math.max(2, Math.ceil(paddleCandidate.items.length * 0.25));
        const structureNeedsDeeperPass = parsedReceiptStructureNeedsReview(paddleCandidate);
        if (paddleCandidate.items.length
          && !groceryNeedsDeeperPass
          && !structureNeedsDeeperPass
          && !tooManySuspiciousPaddleItems
          && parsedReceiptExact(paddleCandidate)) {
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
        debugOcrText('Tesseract cropped', croppedResult.data.text);
        if (forceBackupScanner) console.info('Backup OCR cropped text', croppedResult.data.text);
        const croppedParsed = parseReceiptText(croppedResult.data.text, croppedResult.data);
        debugParsedReceipt('Tesseract cropped', croppedParsed);
        candidates.push(croppedParsed);

        const croppedIsWeak = !parsedReceiptExact(croppedParsed) || parsedReceiptQuality(croppedParsed) < 60
          || parsedReceiptCoverage(croppedParsed) < 0.35
          || Number(croppedResult.data.confidence || 0) < 75;
        const croppedStore = ReceiptIntelligence.identifyStore(croppedParsed.merchant, croppedResult.data.text);
        const shouldTileReceipt = croppedIsWeak || (Boolean(croppedStore)
          && (croppedParsed.items.length < 3 || parsedReceiptCoverage(croppedParsed) < 0.95));
        if (shouldTileReceipt) {
          updateOcrUI(0.58, 'Reading the long receipt section by section…');
          const tiles = await receiptOcrTiles(imageUrl);
          if (tiles.length > 1) {
            const tileTexts = [];
            let tileConfidence = 0;
            for (let index = 0; index < tiles.length; index += 1) {
              updateOcrUI(0.58 + ((index + 1) / tiles.length) * 0.2, `Reading receipt section ${index + 1} of ${tiles.length}…`);
              const tileResult = await worker.recognize(tiles[index]);
              tileTexts.push(tileResult.data.text || '');
              tileConfidence += Number(tileResult.data.confidence || 0);
            }
            const combinedTileText = mergeReceiptTileText(tileTexts);
            debugOcrText('Tesseract tiled', combinedTileText);
            if (forceBackupScanner) console.info('Backup OCR tiled text', combinedTileText);
            const tiledParsed = parseReceiptText(combinedTileText, {
              confidence: tileConfidence / tiles.length,
              dedupeRepeatedLines: false
            });
            debugParsedReceipt('Tesseract tiled', tiledParsed);
            candidates.push(tiledParsed);
          }
        }
        if (croppedIsWeak && imageUrl !== receipt.imageUrl) {
          updateOcrUI(0.68, 'Trying the natural receipt colors…');
          const naturalCropUrl = await autoCropReceipt(receipt.imageUrl, false);
          if (naturalCropUrl !== receipt.imageUrl && naturalCropUrl !== imageUrl) {
            const naturalResult = await worker.recognize(naturalCropUrl);
            debugOcrText('Tesseract natural', naturalResult.data.text);
            if (forceBackupScanner) console.info('Backup OCR natural crop text', naturalResult.data.text);
            const naturalParsed = parseReceiptText(naturalResult.data.text, naturalResult.data);
            debugParsedReceipt('Tesseract natural', naturalParsed);
            candidates.push(naturalParsed);
            const naturalStore = ReceiptIntelligence.identifyStore(naturalParsed.merchant, naturalResult.data.text);
            if (!parsedReceiptExact(naturalParsed) || (naturalStore && (naturalParsed.items.length < 3 || parsedReceiptCoverage(naturalParsed) < 0.95))) {
              updateOcrUI(0.72, 'Correcting shadows and reading each section…');
              const adaptiveTiles = await receiptOcrTiles(naturalCropUrl, true);
              if (adaptiveTiles.length > 1) {
                const adaptiveTexts = [];
                let adaptiveConfidence = 0;
                for (let index = 0; index < adaptiveTiles.length; index += 1) {
                  const adaptiveResult = await worker.recognize(adaptiveTiles[index]);
                  adaptiveTexts.push(adaptiveResult.data.text || '');
                  adaptiveConfidence += Number(adaptiveResult.data.confidence || 0);
                }
                const adaptiveText = mergeReceiptTileText(adaptiveTexts);
                debugOcrText('Tesseract adaptive tiles', adaptiveText);
                if (forceBackupScanner) console.info('Backup OCR adaptive tiled text', adaptiveText);
                const adaptiveParsed = parseReceiptText(adaptiveText, {
                  confidence: adaptiveConfidence / adaptiveTiles.length,
                  dedupeRepeatedLines: false
                });
                debugParsedReceipt('Tesseract adaptive tiles', adaptiveParsed);
                candidates.push(adaptiveParsed);
              }
            }
          }
        }
        if (imageUrl !== receipt.imageUrl && (croppedIsWeak || parsedReceiptQuality(paddleCandidate) < 45)) {
          updateOcrUI(0.76, 'Checking the full photo for missed lines…');
          await worker.setParameters({
            tessedit_pageseg_mode: window.Tesseract.PSM?.SPARSE_TEXT || '11',
            preserve_interword_spaces: '1'
          });
          const fullResult = await worker.recognize(receipt.imageUrl);
          debugOcrText('Tesseract full photo', fullResult.data.text);
          if (forceBackupScanner) console.info('Backup OCR full text', fullResult.data.text);
          const fullParsed = parseReceiptText(fullResult.data.text, fullResult.data);
          debugParsedReceipt('Tesseract full photo', fullParsed);
          candidates.push(fullParsed);
        }
      } finally {
        await worker.terminate();
      }
      const reconciledCandidates = candidates.filter((candidate) => {
        const coverage = parsedReceiptCoverage(candidate);
        return Number(candidate?.total) > 0
          && candidate?.items?.length >= 1
          && parsedReceiptExact(candidate)
          && !parsedReceiptStructureNeedsReview(candidate);
      });
      const candidatePool = reconciledCandidates.length ? reconciledCandidates : candidates;
      let bestParsed = candidatePool.reduce((best, candidate) => (
        parsedReceiptQuality(candidate) > parsedReceiptQuality(best) ? candidate : best
      ), candidatePool[0] || { merchant: 'Scanned receipt', date: localISO(), total: 0, items: [] });
      if (!parsedReceiptExact(bestParsed) || parsedReceiptQuality(paddleCandidate) < 45) {
        bestParsed = ReceiptIntelligence.retainItemsWithUncertainTotal(bestParsed, candidates);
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

  async function handleItemPhoto(file) {
    if (!file || !itemDraft) return;
    try {
      const dataUrl = await readFileAsDataURL(file);
      const compressed = await compressDataUrl(dataUrl, 500, 0.82);
      const productKey = uid('product');
      const privateUrl = await uploadMediaImage(productKey, compressed);
      itemDraft.image = privateUrl;
      $('#item-photo-preview').src = privateUrl;
      toast('Exact product photo attached and synced privately.', 'success');
    } catch (error) {
      console.warn('Could not sync product photo', error);
      toast('That product photo could not be synced. Check the connection and try again.', 'error');
    }
  }

  function closeMobileMenu() {
    $('#account-menu')?.removeAttribute('open');
  }

  function startAssignmentPointer(event) {
    if (!event.isPrimary || event.button !== 0 || activeDrag) return;
    suppressDragClickUntil = 0;
    const source = event.target.closest('[data-drag-item], [data-drag-receipt]');
    if (!source) return;
    const control = event.target.closest('button, input, select, a, textarea');
    if (control && control !== source && !control.matches('.item-thumb, .item-name')) return;
    if (event.pointerType !== 'mouse' && !event.target.closest('[data-drag-handle]')) return;

    const receipt = getReceipt(source.dataset.dragReceipt || state.activeReceiptId);
    if (!receipt?.items.length || state.ocr?.receiptId === receipt.id) return;
    const itemId = source.dataset.dragItem || '';
    const item = itemId ? receipt.items.find((entry) => entry.id === itemId) : null;
    if (itemId && !item) return;
    activeDrag = {
      source, pointerId: event.pointerId, receiptId: receipt.id, itemId,
      label: item?.name || receipt.merchant || 'Receipt',
      startX: event.clientX, startY: event.clientY, moving: false, target: null,
    };
  }

  function renderDragDock(drag) {
    const dock = $('#assignment-drag-dock');
    dock.innerHTML = DOMPurify.sanitize(`<h2>${drag.itemId ? 'Move item to' : 'Move entire receipt to'}</h2>
      <div class="tray-targets">
        ${BASKETS.map((basket) => `<div class="tray-target" data-drop-basket="${escapeHtml(basket.id)}">${memberMarker(basket)}<span>${escapeHtml(basket.name)}</span></div>`).join('')}
        ${drag.itemId ? '<div class="tray-target" data-drop-basket=""><span>Unassigned</span></div>' : ''}
      </div>`, PURIFY_CONFIG);
    dock.hidden = false;
  }

  function dropTargetAt(event, drag) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-drop-basket]');
    if (!target || !appMain.contains(target)) return null;
    const id = target.dataset.dropBasket;
    if (!id) return drag.itemId ? target : null;
    return BASKETS.some((basket) => basket.id === id) ? target : null;
  }

  function moveAssignmentPointer(event) {
    const drag = activeDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.source.isConnected) {
      clearAssignmentPointer();
      return;
    }
    if (!drag.moving) {
      const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (distance < 7) return;
      drag.moving = true;
      appMain.setPointerCapture(event.pointerId);
      drag.source.classList.add('is-dragging');
      appMain.classList.add('assignment-drag-active');
      renderDragDock(drag);
      const preview = $('#assignment-drag-preview');
      preview.textContent = drag.label;
      preview.hidden = false;
    }
    if (event.cancelable) event.preventDefault();
    const preview = $('#assignment-drag-preview');
    const x = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - preview.offsetWidth - 8));
    const y = Math.max(8, event.clientY - preview.offsetHeight - 12);
    preview.style.transform = `translate(${x}px, ${y}px)`;
    const target = dropTargetAt(event, drag);
    if (target === drag.target) return;
    drag.target?.classList.remove('is-drop-target');
    target?.classList.add('is-drop-target');
    drag.target = target;
  }

  function clearAssignmentPointer() {
    const drag = activeDrag;
    activeDrag = null;
    if (!drag?.moving) return;
    if (appMain.hasPointerCapture(drag.pointerId)) appMain.releasePointerCapture(drag.pointerId);
    drag.source.classList.remove('is-dragging');
    drag.target?.classList.remove('is-drop-target');
    appMain.classList.remove('assignment-drag-active');
    $('#assignment-drag-dock').hidden = true;
    $('#assignment-drag-preview').hidden = true;
    suppressDragClickUntil = Date.now() + 250;
  }

  function finishAssignmentPointer(event) {
    const drag = activeDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const target = drag.moving ? dropTargetAt(event, drag) : null;
    clearAssignmentPointer();
    if (!target || !drag.source.isConnected) return;
    const receipt = getReceipt(drag.receiptId);
    const basketId = target.dataset.dropBasket;
    if (drag.itemId) assignReceiptItems(receipt, [drag.itemId], basketId, true);
    else assignWholeReceipt(receipt, basketId, true);
  }

  function cancelAssignmentPointer(event) {
    if (activeDrag?.pointerId === event.pointerId) clearAssignmentPointer();
  }

  function handleFileDragOver(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const target = event.target.closest('#workspace-file-drop');
    event.dataTransfer.dropEffect = target ? 'copy' : 'none';
    target?.classList.add('is-dragover');
  }

  function handleFileDragLeave(event) {
    const target = event.target.closest('#workspace-file-drop');
    if (target && !target.contains(event.relatedTarget)) target.classList.remove('is-dragover');
  }

  function handleFileDrop(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const target = event.target.closest('#workspace-file-drop');
    target?.classList.remove('is-dragover');
    if (target) queueReceiptFiles(event.dataTransfer.files);
  }

  function handleAction(action, target) {
    switch (action) {
      case 'cycle-theme':
        cycleTheme();
        break;
      case 'open-upload':
        openUploadModal();
        break;
      case 'choose-receipt-file':
        $('#receipt-input').click();
        break;
      case 'use-receipt-camera':
        $('#camera-input').click();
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
      case 'claim-member':
        claimMemberIdentity(target.dataset.memberId);
        break;
      case 'create-household-invite':
        submitHouseholdInvite('code', target);
        break;
      case 'email-household-invite':
        submitHouseholdInvite('email', target);
        break;
      case 'copy-household-invite':
        copyHouseholdInvite(target);
        break;
      case 'connect-invite-gmail':
        connectInviteGmail(target);
        break;
      case 'close-people':
        closePeopleEditor();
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
      case 'connect-gmail':
        connectGmail();
        break;
      case 'disconnect-gmail':
        disconnectGmail();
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
      case 'close-recurring':
        closeRecurringEditor();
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
      case 'open-delete-receipt':
        openDeleteReceipt(target.dataset.receiptId);
        break;
      case 'close-receipt':
        closeCurrentReceipt();
        break;
      case 'view-receipts':
        setView('receipts');
        break;
      case 'rescan-receipt':
        rescanReceipt();
        break;
      case 'open-receipt-photo':
        openReceiptPhoto();
        break;
      case 'close-photo':
        closeReceiptPhoto();
        break;
      case 'assign-receipt':
        assignWholeReceipt(getReceipt(), target.dataset.basket);
        break;
      case 'undo-assignment':
        undoAssignment();
        break;
      case 'open-planned-day':
        chooseDay(target.dataset.date);
        setView('calendar');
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
      case 'confirm-inferred-total':
        confirmInferredTotal();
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
      case 'close-item':
        closeItemEditor();
        break;
      case 'delete-item':
        deleteEditingItem();
        break;
      case 'confirm-retail-product':
        confirmRetailProduct();
        break;
      case 'lookup-barcode':
        lookupBarcodeProduct();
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
      if (event.key === 'Escape') {
        if (activeDrag) clearAssignmentPointer();
        else closeMobileMenu();
      }
      const card = event.target.closest?.('article[data-action="open-receipt"]');
      if (card && event.target === card && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        openReceipt(card.dataset.receiptId);
      }
    });

    appMain.addEventListener('pointerdown', startAssignmentPointer);
    document.addEventListener('pointermove', moveAssignmentPointer);
    document.addEventListener('pointerup', finishAssignmentPointer);
    document.addEventListener('pointercancel', cancelAssignmentPointer);
    appMain.addEventListener('lostpointercapture', cancelAssignmentPointer);
    window.addEventListener('blur', clearAssignmentPointer);
    appMain.addEventListener('click', (event) => {
      if (event.detail && Date.now() < suppressDragClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        suppressDragClickUntil = 0;
      }
    }, true);
    appMain.addEventListener('dragover', handleFileDragOver);
    appMain.addEventListener('dragleave', handleFileDragLeave);
    appMain.addEventListener('drop', handleFileDrop);

    $('#receipt-input').addEventListener('change', (event) => {
      const files = Array.from(event.target.files || []);
      event.target.value = '';
      queueReceiptFiles(files);
    });

    $('#camera-input').addEventListener('change', (event) => {
      const files = Array.from(event.target.files || []);
      event.target.value = '';
      queueReceiptFiles(files);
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
      queueReceiptFiles(event.dataTransfer.files);
    });

    $('#item-photo-input').addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      handleItemPhoto(file);
    });

    for (const form of ['#item-form', '#recurring-form', '#people-form'].map((selector) => $(selector))) {
      form.addEventListener('input', (event) => {
        if (event.target.getAttribute('aria-invalid') === 'true') clearFieldError(form);
      });
      form.closest('dialog').addEventListener('close', () => clearFieldError(form));
    }

    $('#item-form').addEventListener('submit', (event) => {
      event.preventDefault();
      saveItemEditor();
    });

    $('#recurring-form').addEventListener('submit', (event) => {
      event.preventDefault();
      saveRecurringBill();
    });

    $('#people-editor').addEventListener('input', (event) => {
      const row = event.target.closest('.person-edit-row');
      const member = peopleDraft?.[Number(row?.dataset.personIndex)];
      if (!member) return;
      if (event.target.dataset.personField === 'name') {
        member.name = event.target.value;
        $('.basket-avatar', row).textContent = (member.name.charAt(0) || '?').toUpperCase();
      } else if (event.target.matches('.person-invite-email')) {
        const invite = { email: event.target.value };
        peopleInvites.set(member.id, invite);
        updatePersonInvite(row, invite);
      }
    });

    $('#reminder-person-input').addEventListener('change', (event) => {
      fillReminderFields(event.target.value);
    });

    $('#reminder-repeat-monthly').addEventListener('change', persistReminderScheduleControls);
    $('#reminder-day-input').addEventListener('change', persistReminderScheduleControls);

    $('#receipt-search').addEventListener('input', (event) => {
      renderReceiptLibrary(event.target.value, $('#receipt-filter').value);
    });
    $('#receipt-filter').addEventListener('change', (event) => {
      renderReceiptLibrary($('#receipt-search').value, event.target.value);
    });

    $('#dashboard-receipt-search').addEventListener('input', () => renderRecentReceipts());

    appMain.addEventListener('submit', (event) => {
      if (event.target.id !== 'house-split-form') return;
      event.preventDefault();
      const receipt = getReceipt();
      if (!receipt) return;
      const selected = new Set(new FormData(event.target).getAll('house-member'));
      receipt.houseSplitMembers = BASKETS.filter((basket) => basket.role !== 'house' && selected.has(basket.id)).map((basket) => basket.id);
      persistState();
      renderAll();
      $('.receipt-settlement summary')?.focus();
      toast(receipt.houseSplitMembers.length ? 'House split saved.' : 'House split cleared.', 'success');
    });

    appMain.addEventListener('change', (event) => {
      const control = event.target;
      if (control.dataset.assignItem) {
        assignItem(control.dataset.assignItem, control.value);
        $$('[data-assign-item]').find((entry) => entry.dataset.assignItem === control.dataset.assignItem)?.focus();
      } else if (control.id === 'receipt-bulk-assign') {
        assignWholeReceipt(getReceipt(), control.value);
        $('#receipt-bulk-assign')?.focus();
      } else if (control.id === 'receipt-payer') {
        updateReceiptPayer(control.value);
        $('#receipt-payer')?.focus();
      }
    });


    $('#delete-receipt-form').addEventListener('submit', confirmDeleteReceipt);
    $('#delete-receipt-modal').addEventListener('cancel', (event) => {
      if ($('#delete-receipt-form button[type="submit"]').disabled) event.preventDefault();
    });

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
    $('#people-modal').addEventListener('cancel', (event) => {
      if (submittingInvite) event.preventDefault();
    });
    $('#people-modal').addEventListener('close', (event) => {
      if (event.currentTarget.open) return;
      peopleDraft = null;
      peopleInvites.clear();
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
    if (householdApp.dataset.householdApp !== 'owner') $('[data-action="clear-workspace"]').hidden = true;
    state = loadState();
    BASKETS = state.members.map((member, index) => ({ ...member, label: member.name, description: index === 0 || member.role === 'house' ? 'Shared home items' : `${member.name}’s items` }));
    bindEvents();
    renderAll();
    persistState({ remote: false });
    const gmailResult = handleGmailReturnStatus();
    refreshGmailStatus({ silent: true });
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
    initializeSharedSync().then(() => resumeInviteAfterGmail(gmailResult));
    initPwa();
  }

  init();
})();
