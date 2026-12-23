/**
 * static/js/expenses.js
 * ─────────────────────
 * Shared logic for the Add / Edit Expense modal.
 *
 * This file is loaded on every page (via base.html) because the "Add Expense"
 * button lives in the base layout.  It exposes two globals that page-specific
 * scripts can call:
 *
 *   openAddExpenseModal()          – open modal in "add" mode
 *   openEditExpenseModal(expense)  – open modal pre-filled for editing
 *
 * After a successful save the browser fires a custom event so the current
 * page can refresh its data without a full reload:
 *
 *   document.dispatchEvent(new CustomEvent('expenseSaved'))
 *   document.dispatchEvent(new CustomEvent('expenseDeleted'))
 */

// ── Helpers ──────────────────────────────────────────────────────────────────

const STORAGE_KEY_MONTH = 'spendsense_active_month';

// ── BroadcastChannel: cross-tab real-time sync ────────────────────────────────
// When any tab saves/deletes an expense or saves a budget, all other open tabs
// receive the message and reload their data automatically.
let _bc = null;
try {
  _bc = new BroadcastChannel('spendsense');
  _bc.onmessage = (e) => {
    const type = e.data && e.data.type;
    if (!type) return;
    // Fire the custom event locally so each page's existing listeners react.
    // The event is tagged as _fromOtherTab = true so handlers that need to
    // distinguish (e.g. budget.js) can avoid a double-reload on the originating tab.
    const evt = new CustomEvent(type, { detail: e.data.detail || {} });
    evt._fromOtherTab = true;
    document.dispatchEvent(evt);
  };
} catch {}

/**
 * Post a message to all OTHER open tabs via BroadcastChannel.
 * Does NOT fire the event locally — the caller is responsible for that.
 */
function broadcastToOtherTabs(type, detail) {
  try { if (_bc) _bc.postMessage({ type, detail }); } catch {}
}

/**
 * Fire an event locally AND broadcast it to other tabs.
 * Use this whenever a data change should propagate everywhere.
 */
function broadcastEvent(type, detail) {
  document.dispatchEvent(new CustomEvent(type, { detail: detail || {} }));
  broadcastToOtherTabs(type, detail);
}

/**
 * Get the currently active month:
 * 1. URL search param ?month=YYYY-MM
 * 2. localStorage saved month
 * 3. Default to current month (YYYY-MM)
 */
function getActiveMonth() {
  const urlParams = new URLSearchParams(window.location.search);
  const qMonth = urlParams.get('month');
  if (qMonth && /^\d{4}-\d{2}$/.test(qMonth)) {
    try { localStorage.setItem(STORAGE_KEY_MONTH, qMonth); } catch {}
    return qMonth;
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY_MONTH);
    if (saved && /^\d{4}-\d{2}$/.test(saved)) {
      return saved;
    }
  } catch {}
  return todayISO().slice(0, 7);
}

/**
 * Save active month to storage and sync all navigation links across the app.
 */
function setActiveMonth(month) {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return;
  try { localStorage.setItem(STORAGE_KEY_MONTH, month); } catch {}
  syncNavigationLinks(month);
}

/**
 * Update all navigation & page links so clicking Dashboard, Transactions,
 * or Budget always preserves the selected calendar month.
 */
function syncNavigationLinks(month) {
  if (!month) month = getActiveMonth();

  // Update navigation links
  document.querySelectorAll('a.nav-link, a.sidebar-link, a.navbar-brand').forEach(link => {
    const href = link.getAttribute('href');
    if (!href) return;
    const basePaths = ['/', '/transactions', '/budget'];
    for (const p of basePaths) {
      if (href === p || href.startsWith(p + '?')) {
        link.setAttribute('href', `${p}?month=${month}`);
        break;
      }
    }
  });

  // Also update header buttons and view all link if present
  const viewAll = document.getElementById('view-all-tx-link');
  if (viewAll) viewAll.setAttribute('href', `/transactions?month=${month}`);

  const headerBudget = document.getElementById('header-budget-btn');
  if (headerBudget) headerBudget.setAttribute('href', `/budget?month=${month}`);
}

// Automatically sync on initial load
document.addEventListener('DOMContentLoaded', () => {
  syncNavigationLinks(getActiveMonth());
});

/** Format a number as Indian rupees: ₹1,234.56 */
function formatRupees(amount) {
  return '₹' + Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Return today's local date as YYYY-MM-DD (for the date-input default). */
function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return today's date if in the active month, otherwise the 1st of that month. */
function defaultDateForActiveMonth() {
  const activeMonth = getActiveMonth();
  const today = todayISO();
  return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
}

/** Escape HTML special characters to prevent XSS when injecting text. */
function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

/** Map category name → CSS badge class */
function categoryBadgeClass(cat) {
  const map = {
    'Food':                  'badge-food',
    'Transport':             'badge-transport',
    'Education':             'badge-education',
    'Shopping':              'badge-shopping',
    'Entertainment':         'badge-entertainment',
    'Bills & Subscriptions': 'badge-bills',
    'Health & Personal Care':'badge-health',
    'Other':                 'badge-other',
  };
  return map[cat] || 'badge-other';
}

/** Map category → emoji icon for the tx-icon bubble */
function categoryIcon(cat) {
  const map = {
    'Food':                  '🍔',
    'Transport':             '🚌',
    'Education':             '📚',
    'Shopping':              '🛍️',
    'Entertainment':         '🎬',
    'Bills & Subscriptions': '📄',
    'Health & Personal Care':'💊',
    'Other':                 '📦',
  };
  return map[cat] || '💰';
}

// ── Modal logic ───────────────────────────────────────────────────────────────

const expenseModal       = document.getElementById('expenseModal');
const expenseForm        = document.getElementById('expense-form');
const expenseIdInput     = document.getElementById('expense-id');
const expenseAmountInput = document.getElementById('expense-amount');
const expenseCategorySel = document.getElementById('expense-category');
const expenseDateInput   = document.getElementById('expense-date');
const expenseNoteInput   = document.getElementById('expense-note');
const expenseError       = document.getElementById('expense-form-error');
const expenseSubmitBtn   = document.getElementById('expense-submit-btn');
const expenseSpinner     = document.getElementById('expense-spinner');
const expenseModalLabel  = document.getElementById('expenseModalLabel');
const bsModal            = expenseModal ? new bootstrap.Modal(expenseModal) : null;

let _openingEditModal = false;

function clearExpenseForm() {
  expenseForm.reset();
  expenseIdInput.value = '';
  expenseDateInput.value = defaultDateForActiveMonth();

  expenseError.classList.add('d-none');
  expenseError.textContent = '';
}

function openAddExpenseModal() {
  _openingEditModal = false;
  clearExpenseForm();
  expenseModalLabel.textContent = 'Add Expense';
  expenseSubmitBtn.querySelector('.btn-text').textContent = 'Save Expense';
  bsModal.show();
}

function openEditExpenseModal(expense) {
  clearExpenseForm();
  _openingEditModal = true;
  expenseModalLabel.textContent = 'Edit Expense';
  expenseSubmitBtn.querySelector('.btn-text').textContent = 'Update Expense';
  expenseIdInput.value       = expense.id;
  expenseAmountInput.value   = expense.amount;       // already in rupees
  expenseCategorySel.value   = expense.category;
  expenseDateInput.value     = expense.expense_date;
  expenseNoteInput.value     = expense.note || '';
  bsModal.show();
}

function setExpenseFormLoading(loading) {
  expenseSubmitBtn.disabled = loading;
  expenseSpinner.classList.toggle('d-none', !loading);
}

if (expenseForm) {
  expenseForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    expenseError.classList.add('d-none');

    const amount = parseFloat(expenseAmountInput.value);
    if (!amount || amount <= 0) {
      expenseError.textContent = 'Please enter a valid amount greater than ₹0.';
      expenseError.classList.remove('d-none');
      return;
    }
    if (!expenseCategorySel.value) {
      expenseError.textContent = 'Please select a category.';
      expenseError.classList.remove('d-none');
      return;
    }
    if (!expenseDateInput.value) {
      expenseError.textContent = 'Please select a date.';
      expenseError.classList.remove('d-none');
      return;
    }

    const id      = expenseIdInput.value;
    const payload = {
      amount:       amount,
      category:     expenseCategorySel.value,
      expense_date: expenseDateInput.value,
      note:         expenseNoteInput.value.trim(),
    };

    const url    = id ? `/api/expenses/${id}` : '/api/expenses';
    const method = id ? 'PUT' : 'POST';

    setExpenseFormLoading(true);
    try {
      const res  = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        expenseError.textContent = data.error || 'Failed to save expense.';
        expenseError.classList.remove('d-none');
      } else {
        bsModal.hide();
        broadcastEvent('expenseSaved', data);
      }
    } catch (err) {
      expenseError.textContent = 'Network error. Please try again.';
      expenseError.classList.remove('d-none');
    } finally {
      setExpenseFormLoading(false);
    }
  });
}

/** Delete an expense by ID and fire 'expenseDeleted' event on success. */
async function deleteExpense(id) {
  // Use Bootstrap confirmation modal instead of blocking confirm()
  _pendingDeleteId = id;
  const modal = document.getElementById('deleteConfirmModal');
  if (modal) {
    new bootstrap.Modal(modal).show();
  } else {
    // Fallback: direct delete if modal not present (e.g. in tests)
    await _executeDelete(id);
  }
}

let _pendingDeleteId = null;

async function _executeDelete(id) {
  try {
    const res  = await fetch(`/api/expenses/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok) {
      broadcastEvent('expenseDeleted', { id });
    } else {
      // Show a toast or inline error
      const toastEl = document.getElementById('app-toast');
      if (toastEl) {
        toastEl.querySelector('.toast-body').textContent = data.error || 'Failed to delete expense.';
        new bootstrap.Toast(toastEl).show();
      }
    }
  } catch {
    const toastEl = document.getElementById('app-toast');
    if (toastEl) {
      toastEl.querySelector('.toast-body').textContent = 'Network error. Could not delete expense.';
      new bootstrap.Toast(toastEl).show();
    }
  }
}

// Ensure opening via Bootstrap data-bs-toggle resets stale state and respects activeMonth
if (expenseModal) {
  expenseModal.addEventListener('show.bs.modal', () => {
    if (_openingEditModal) {
      _openingEditModal = false;
      return;
    }
    clearExpenseForm();
    expenseModalLabel.textContent = 'Add Expense';
    expenseSubmitBtn.querySelector('.btn-text').textContent = 'Save Expense';
  });

  expenseModal.addEventListener('hidden.bs.modal', () => {
    _openingEditModal = false;
  });
}
