// Dot Collector: sign-in, password reset (CG-06), word entry (CG-07) and Dots collected (CG-08).
// Only the project address and the publishable key belong here. Never a secret key.
'use strict';

const SUPABASE_URL = 'https://jaaznpwocdinavygmmfq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_98yNjIQzdnynMaxU_sthmg_IyWLvcQS';
const MIN_PASSWORD_LENGTH = 8;

// Read the address before the library tidies it: a reset link arrives with
// type=recovery, and an expired link arrives with an error.
const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
const arrivedFromResetLink = hashParams.get('type') === 'recovery';
const linkErrorCode = hashParams.get('error_code') || hashParams.get('error');

const client = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,      // stay signed in between visits
    autoRefreshToken: true,
    detectSessionInUrl: true,  // picks up the reset link
    flowType: 'implicit',      // reset links work even if opened in another browser
  },
});

const $ = (id) => document.getElementById(id);
const screens = ['signin-screen', 'reset-screen', 'newpass-screen', 'welcome-screen', 'dots-screen'];
let currentScreen = null;
let busy = false;

// ---------- Screens and messages ----------

function showScreen(id, { focusHeading = true, focusTarget = null } = {}) {
  $('loading').hidden = true;
  for (const s of screens) $(s).hidden = s !== id;
  currentScreen = id;
  if (focusHeading || focusTarget) {
    // A short wait lets VoiceOver on iPhone catch up with the new screen before
    // focus moves, so it doesn't read a field from the screen that just closed.
    const target = focusTarget || $(id).querySelector('h2');
    setTimeout(() => { if (currentScreen === id) target.focus(); }, 300);
  }
}

// Assertive announcement: focus stays where it is. Clearing first and setting
// the text a moment later makes VoiceOver repeat a message that hasn't changed.
function showError(regionId, message, invalidFieldIds = []) {
  const region = $(regionId);
  region.textContent = '';
  for (const f of invalidFieldIds) $(f).setAttribute('aria-invalid', 'true');
  setTimeout(() => { region.textContent = message; }, 150);
}

function clearError(regionId) {
  $(regionId).textContent = '';
  document.querySelectorAll(`[aria-describedby~="${regionId}"]`)
    .forEach((el) => el.removeAttribute('aria-invalid'));
}

function showNote(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function friendlyError(error) {
  const code = error && (error.code || '');
  const msg = (error && error.message || '').toLowerCase();
  if (code === 'invalid_credentials' || msg.includes('invalid login')) {
    return "That email or password isn't right. Check both and try again.";
  }
  if (code === 'email_not_confirmed') {
    return "This account isn't confirmed yet, so it can't sign in. Ask Walei to confirm it.";
  }
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || msg.includes('rate limit')) {
    return 'Too many tries in a short time. Wait a few minutes, then try again.';
  }
  if (code === 'same_password') {
    return 'That is your current password. Choose a different one.';
  }
  if (code === 'weak_password') {
    return `That password is too easy to guess. Use at least ${MIN_PASSWORD_LENGTH} characters with a mix of letters and numbers.`;
  }
  if (msg.includes('fetch') || msg.includes('network') || msg.includes('load failed')) {
    return "Couldn't reach the game. Check your internet connection and try again.";
  }
  return 'Something went wrong. Try again in a moment.';
}

function firstName(user) {
  const name = user && user.user_metadata && user.user_metadata.first_name;
  return typeof name === 'string' && name.trim() ? name.trim() : '';
}

function showWelcome(user, note = '', focusHeading = true) {
  const name = firstName(user);
  $('welcome-heading').textContent = name ? `Welcome, ${name}` : 'Welcome';
  showNote('welcome-note', note);
  restoreChoices();
  clearResult();
  $('word-input').value = '';
  showScreen('welcome-screen', { focusHeading });
}

function showSignIn(note = '', focusHeading = true) {
  resetDots(); // never show one account's dots to the next one
  clearError('signin-error');
  $('signin-password').value = '';
  showNote('signin-note', note);
  showScreen('signin-screen', { focusHeading });
}

// ---------- Show password buttons ----------

document.querySelectorAll('button.toggle').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.toggles);
    const show = btn.getAttribute('aria-pressed') !== 'true';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
  });
});

function hidePasswords() {
  document.querySelectorAll('button.toggle').forEach((btn) => {
    $(btn.dataset.toggles).type = 'password';
    btn.setAttribute('aria-pressed', 'false');
  });
}

// Typing again clears the error.
[['signin-email', 'signin-error'], ['signin-password', 'signin-error'],
 ['reset-email', 'reset-error'], ['newpass-password', 'newpass-error']]
  .forEach(([field, region]) => $(field).addEventListener('input', () => clearError(region)));

// ---------- Sign in ----------

$('signin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError('signin-error');
  const email = $('signin-email').value.trim();
  const password = $('signin-password').value;
  if (!email && !password) return showError('signin-error', 'Enter your email and password.', ['signin-email', 'signin-password']);
  if (!email) return showError('signin-error', 'Enter your email address.', ['signin-email']);
  if (!password) return showError('signin-error', 'Enter your password.', ['signin-password']);

  busy = true;
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      const both = error.code === 'invalid_credentials' ? ['signin-email', 'signin-password'] : [];
      return showError('signin-error', friendlyError(error), both);
    }
    // Show the welcome screen first, then tidy the hidden form, so VoiceOver
    // isn't told about the password field after focus has moved.
    showWelcome(data.user);
    clearError('signin-error');
    hidePasswords();
    $('signin-password').value = '';
  } catch (err) {
    showError('signin-error', friendlyError(err));
  } finally {
    busy = false;
  }
});

// ---------- Forgot password ----------

$('forgot-button').addEventListener('click', () => {
  clearError('reset-error');
  $('reset-status').textContent = '';
  $('reset-email').value = $('signin-email').value.trim();
  showScreen('reset-screen');
});

$('back-button').addEventListener('click', () => showSignIn());

$('reset-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError('reset-error');
  $('reset-status').textContent = '';
  const email = $('reset-email').value.trim();
  if (!email) return showError('reset-error', 'Enter your email address.', ['reset-email']);

  busy = true;
  try {
    const redirectTo = location.origin + location.pathname;
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      const message = error.status >= 500
        ? "The reset email couldn't be sent right now. Try again later, or ask Walei to reset your password."
        : friendlyError(error);
      return showError('reset-error', message);
    }
    $('reset-status').textContent =
      'If that email has an account, a reset link is on its way. Open it on this device to choose a new password.';
  } catch (err) {
    showError('reset-error', friendlyError(err));
  } finally {
    busy = false;
  }
});

// ---------- Choose a new password ----------

$('newpass-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError('newpass-error');
  const password = $('newpass-password').value;
  if (password.length < MIN_PASSWORD_LENGTH) {
    return showError('newpass-error', `Use at least ${MIN_PASSWORD_LENGTH} characters.`, ['newpass-password']);
  }

  busy = true;
  try {
    const { data, error } = await client.auth.updateUser({ password });
    if (error) {
      if (error.code === 'session_not_found' || error.code === 'bad_jwt' || error.status === 401) {
        return showError('newpass-error', 'This reset link has run out. Go back and send a new one.');
      }
      return showError('newpass-error', friendlyError(error), ['newpass-password']);
    }
    hidePasswords();
    $('newpass-password').value = '';
    showWelcome(data.user, 'Your new password is saved.');
  } catch (err) {
    showError('newpass-error', friendlyError(err));
  } finally {
    busy = false;
  }
});

// ---------- Word entry (CG-07) ----------

// Word results are read through one assertive announcer, as in Word Thread:
// empty it, then set the text on the next tick, so a repeated message is read again.
function announce(text) {
  const el = $('announcer');
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, ANNOUNCE_DELAY_MS);
}

// The last puzzle and code are remembered on this device only.
const STORE_PUZZLE = 'dotcollector.puzzle';
const STORE_CODE = 'dotcollector.code';

function remembered(key, allowed, fallback) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch { return fallback; }
}

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode: just don't remember */ }
}

function checkedValue(name) {
  const el = document.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : '';
}

function currentBank() {
  return checkedValue('puzzle') === '8cell' ? `8cell-${checkedValue('code')}` : 'sliding';
}

function setChoice(name, value) {
  const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
}

function showCodeGroup() {
  $('code-group').hidden = checkedValue('puzzle') !== '8cell';
  $('dots-code-group').hidden = checkedValue('dots-puzzle') !== '8cell';
}

function clearResult() {
  $('result').hidden = true;
  $('result-text').textContent = '';
  $('result-hints-list').replaceChildren();
}

function restoreChoices() {
  setChoice('puzzle', remembered(STORE_PUZZLE, ['sliding', '8cell'], 'sliding'));
  setChoice('code', remembered(STORE_CODE, ['ueb', 'ebae'], 'ueb'));
  syncChoices('');
}

// The game screen and the Dots collected screen each have Puzzle and Braille code
// choices. They're kept in step, so both screens always show the same puzzle.
function syncChoices(fromPrefix) {
  const toPrefix = fromPrefix ? '' : 'dots-';
  setChoice(`${toPrefix}puzzle`, checkedValue(`${fromPrefix}puzzle`));
  setChoice(`${toPrefix}code`, checkedValue(`${fromPrefix}code`));
  remember(STORE_PUZZLE, checkedValue('puzzle'));
  remember(STORE_CODE, checkedValue('code'));
  showCodeGroup();
}

document.querySelectorAll('input[name="puzzle"], input[name="code"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    syncChoices('');
    clearResult(); // the last result belonged to the other puzzle
    announceProgress(currentBank());
  });
});

const countFormat = new Intl.NumberFormat('en-US');
const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const plural = (n, one, many) => `${countFormat.format(n)} ${n === 1 ? one : many}`;

// One decimal place, such as 0.1 or 27.4 (Walei, December 5, 2026). A whole number
// reads without the decimal. Words found but under 0.1 percent say so, not 0.
const percentFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
function percentText(found, percent) {
  return found > 0 && Number(percent) < 0.1 ? 'under 0.1 percent' : `${percentFormat.format(Number(percent))} percent`;
}

function resultMessage(r) {
  const progress = `${countFormat.format(r.found)} of ${countFormat.format(r.total)}, ${percentText(r.found, r.percent)}.`;
  if (r.result === 'found') return `${r.word}, new word! ${progress}`;
  if (r.result === 'already_found') return `${r.word}, already found. ${progress}`;
  return `${r.word}, not in this puzzle. ${progress}`;
}

// Short bank names, so a list of them reads clearly.
const BANK_NAMES = { 'sliding': 'Sliding', '8cell-ueb': '8-cell UEB', '8cell-ebae': '8-cell EBAE' };

function fillHints(listId, noneId, hints) {
  $(listId).replaceChildren(...hints.map((h) => {
    const li = document.createElement('li');
    li.textContent = h;
    return li;
  }));
  $(listId).hidden = !hints.length;
  $(noneId).hidden = hints.length > 0;
}

function showResult(r, bank, typed) {
  // The database sends a word that isn't in the bank in capitals, which VoiceOver
  // may spell out. Use what she typed instead, in lowercase.
  if (r.result === 'not_in_bank') r.word = typed.toLowerCase();
  const message = resultMessage(r);
  const known = r.result === 'found' || r.result === 'already_found';

  // Other banks the word is in, leaving out the one she's playing.
  const others = known ? (r.banks || []).filter((b) => b.id !== bank).map((b) => BANK_NAMES[b.id] || b.name) : [];
  const banksText = others.length ? `Also in: ${listFormat.format(others)}.` : '';
  const hintsUsed = r.hints_used || 0;
  const countsText = hintsUsed
    ? `${plural(hintsUsed, 'hint', 'hints')}, ${plural(r.guesses || 0, 'guess', 'guesses')}.`
    : 'No hints used.';
  const hints = known ? (r.hints || []) : [];

  // The same result stays on the page below the field, to swipe back to later.
  $('result-text').textContent = message;
  $('result-banks').textContent = banksText;
  $('result-banks').hidden = !banksText;
  $('result-counts').textContent = countsText;
  $('result-counts').hidden = !known;
  $('result-hints-heading').textContent = `Hints for ${r.word}`;
  fillHints('result-hints-list', 'result-hints-none', hints);
  $('result-hints').hidden = !known;
  $('result').hidden = false;

  // Every result is read out the same way, and focus stays where it was, so after
  // Done she stays in Enter word with the keyboard open, ready for the next word.
  announce(message);
}

function isSignedOutError(error) {
  const msg = (error && error.message || '').toLowerCase();
  return (error && (error.code === '42501' || error.status === 401)) ||
    msg.includes('not signed in') || msg.includes('jwt');
}

// VoiceOver on iPhone speaks the typed word when Done is pressed, and that speech
// cancels an announcement made at the same moment. So the announcement waits until
// the word has been spoken. 300 milliseconds was read in full and felt best on
// iPhone 14 Pro (round 15, December 4, 2026); no delay was cut off.
const ANNOUNCE_DELAY_MS = 300;

// Done on the keyboard sends the word and leaves the keyboard open. Moving focus or
// closing the keyboard made VoiceOver on iPhone jump back to the field and read it
// (rounds 2 to 12, December 4, 2026), so neither happens.
$('word-input').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  $('word-form').requestSubmit();
});

let checking = false;

$('word-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('word-input');
  // Focus isn't moved here. Calling focus() on the field after Done pulled VoiceOver
  // on iPhone back to the field (the Word Thread pattern), so focus stays where she was.
  const word = input.value.trim();
  if (!word) return announce('Type a word first.');
  if (checking) return; // one check at a time: each check counts as a guess

  checking = true;
  const bank = currentBank();
  try {
    const { data, error } = await client.rpc('check_word', { p_bank: bank, p_word: word });
    if (error) {
      if (isSignedOutError(error)) {
        return showSignIn('You were signed out. Sign in again to keep playing.');
      }
      throw error;
    }
    // Only empty the field once the word is saved, so a failed word can be sent again.
    if (input.value.trim() === word) input.value = '';
    showResult(data, bank, word);
  } catch {
    announce('Not saved, try again.');
    $('result-text').textContent = 'Not saved, try again.';
    ['result-banks', 'result-counts', 'result-hints'].forEach((id) => { $(id).hidden = true; });
    $('result').hidden = false;
  } finally {
    checking = false;
  }
});

// ---------- Dots collected (CG-08) ----------

const PAGE_SIZE = 50; // Walei's choice, December 5, 2026
const ALL_LETTERS = 'all';

function progressText(p) {
  return `${countFormat.format(p.found)} of ${countFormat.format(p.total)} words, ${percentText(p.found, p.percent)}.`;
}

// Each change of puzzle or code gets a number, so an answer that arrives after
// she has already switched again is ignored.
let progressRequest = 0;

async function announceProgress(bank) {
  const mine = ++progressRequest;
  try {
    const { data, error } = await client.rpc('get_progress', { p_bank: bank });
    if (mine !== progressRequest) return;
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to keep playing.');
      throw error;
    }
    announce(`${BANK_NAMES[bank]}, ${progressText(data)}`);
  } catch {
    if (mine === progressRequest) announce(`${BANK_NAMES[bank]}. Couldn't load the progress.`);
  }
}

const dots = {
  bank: '',
  words: [],        // every word collected in this bank, alphabetical
  letter: ALL_LETTERS,
  picksOnly: false,
  page: 1,
  details: new Map(), // details already loaded, by bank and word
  request: 0,
};

function resetDots() {
  dots.request++; // ignore any list still on its way
  Object.assign(dots, { bank: '', words: [], letter: ALL_LETTERS, picksOnly: false, page: 1 });
  dots.details.clear();
  $('dots-list').replaceChildren();
}

function letterOf(item) {
  const first = (item.key || item.word || '').charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : '#';
}

// Words left after the picks filter, before the letter filter.
function pickedWords() {
  return dots.picksOnly ? dots.words.filter((w) => w.pick) : dots.words;
}

// Filters only hide and show words already on the phone; nothing is reloaded.
function filteredWords() {
  const words = pickedWords();
  return dots.letter === ALL_LETTERS ? words : words.filter((w) => letterOf(w) === dots.letter);
}

function fillLetterChoices() {
  const words = pickedWords();
  const counts = new Map();
  for (const w of words) counts.set(letterOf(w), (counts.get(letterOf(w)) || 0) + 1);
  if (!counts.has(dots.letter)) dots.letter = ALL_LETTERS;
  const option = (value, text) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    o.selected = value === dots.letter;
    return o;
  };
  $('dots-letter').replaceChildren(
    option(ALL_LETTERS, `All letters, ${plural(words.length, 'word', 'words')}`),
    ...[...counts.keys()].sort().map((l) => option(l, `${l}, ${plural(counts.get(l), 'word', 'words')}`)));
}

function wordItem(item, index) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dots-word';
  btn.textContent = item.word;
  btn.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('div');
  panel.className = 'dots-details';
  panel.id = `dots-details-${index}`;
  panel.hidden = true;
  btn.setAttribute('aria-controls', panel.id);
  btn.addEventListener('click', () => toggleDetails(btn, panel, item));
  li.append(btn, panel);
  return li;
}

function renderDots() {
  const words = filteredWords();
  const pages = Math.max(1, Math.ceil(words.length / PAGE_SIZE));
  dots.page = Math.min(Math.max(dots.page, 1), pages);
  const start = (dots.page - 1) * PAGE_SIZE;
  const pageWords = words.slice(start, start + PAGE_SIZE);

  // A heading and a list for each letter on this page.
  const parts = [];
  let list = null;
  let letter = '';
  pageWords.forEach((item, i) => {
    if (letterOf(item) !== letter) {
      letter = letterOf(item);
      const h = document.createElement('h3');
      h.tabIndex = -1; // so focus can move here after a Letter choice
      h.textContent = letter === '#' ? 'Other' : letter;
      list = document.createElement('ul');
      list.className = 'dots-words';
      list.setAttribute('role', 'list');
      parts.push(h, list);
    }
    list.append(wordItem(item, start + i));
  });
  $('dots-list').replaceChildren(...parts);

  const name = BANK_NAMES[dots.bank];
  $('dots-empty').textContent = dots.words.length
    ? `No Walei's picks collected yet in ${name}.`
    : `No dots collected yet in ${name}.`;
  $('dots-empty').hidden = words.length > 0;
  $('dots-letter-field').hidden = words.length === 0;
  $('dots-picks-field').hidden = dots.words.length === 0;

  $('dots-page').hidden = pages < 2;
  $('dots-page').textContent = pages < 2 ? '' :
    `Page ${dots.page} of ${pages}, words ${countFormat.format(start + 1)} to ${countFormat.format(start + pageWords.length)}.`;
  $('dots-pager').hidden = pages < 2;
  $('dots-prev').hidden = dots.page <= 1;
  $('dots-next').hidden = dots.page >= pages;
}

async function loadDots({ announceIt = false } = {}) {
  const bank = currentBank();
  const mine = ++dots.request;
  if (bank !== dots.bank) { dots.letter = ALL_LETTERS; dots.page = 1; }
  $('dots-picks').checked = dots.picksOnly;
  dots.bank = bank;
  $('dots-heading').textContent = `Dots collected, ${BANK_NAMES[bank]}`;
  $('dots-progress').textContent = 'Loading…';
  $('dots-error').textContent = '';
  try {
    const [list, progress] = await Promise.all([
      client.rpc('list_discoveries', { p_bank: bank }),
      client.rpc('get_progress', { p_bank: bank }),
    ]);
    if (mine !== dots.request) return;
    const error = list.error || progress.error;
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to keep playing.');
      throw error;
    }
    dots.words = list.data || [];
    $('dots-progress').textContent = progressText(progress.data);
    fillLetterChoices();
    renderDots();
    if (announceIt) announce(`${BANK_NAMES[bank]}, ${progressText(progress.data)}`);
  } catch {
    if (mine !== dots.request) return;
    $('dots-progress').textContent = '';
    dots.words = [];
    renderDots();
    $('dots-empty').hidden = true;
    $('dots-error').textContent = "Couldn't load your dots. Check your internet connection, then go back and try again.";
  }
}

function fillDetails(panel, item, d) {
  const others = (d.banks || []).filter((b) => b.id !== dots.bank).map((b) => BANK_NAMES[b.id] || b.name);
  const hintsUsed = d.hints_used || 0;
  const lines = [
    ...(d.pick ? ["One of Walei's picks."] : []),
    `Found ${new Date(d.found_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.`,
    others.length ? `Also in: ${listFormat.format(others)}.` : 'Only in this puzzle.',
    hintsUsed ? `${plural(hintsUsed, 'hint', 'hints')}, ${plural(d.guesses || 0, 'guess', 'guesses')}.` : 'No hints used.',
  ];
  const parts = lines.map((t) => { const p = document.createElement('p'); p.textContent = t; return p; });
  const hints = d.hints || [];
  const h = document.createElement('h4');
  h.textContent = `Hints for ${item.word}`;
  parts.push(h);
  if (hints.length) {
    const ol = document.createElement('ol');
    ol.append(...hints.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
    parts.push(ol);
  } else {
    const p = document.createElement('p');
    p.textContent = 'Hints for this word are coming soon.';
    parts.push(p);
  }
  panel.replaceChildren(...parts);
}

// Double-tapping a word opens its details right under it. Focus stays on the word.
async function toggleDetails(btn, panel, item) {
  const open = btn.getAttribute('aria-expanded') !== 'true';
  btn.setAttribute('aria-expanded', String(open));
  panel.hidden = !open;
  if (!open) return;

  const cacheKey = `${dots.bank}|${item.key}`;
  if (dots.details.has(cacheKey)) return fillDetails(panel, item, dots.details.get(cacheKey));
  panel.textContent = 'Loading…';
  try {
    const { data, error } = await client.rpc('word_details', { p_bank: dots.bank, p_word: item.key });
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to keep playing.');
      throw error;
    }
    dots.details.set(cacheKey, data);
    fillDetails(panel, item, data);
  } catch {
    panel.textContent = "Couldn't load the details. Collapse the word and try again.";
  }
}

$('dots-button').addEventListener('click', () => {
  syncChoices('');
  showScreen('dots-screen');
  loadDots();
});

$('dots-back').addEventListener('click', () => {
  showScreen('welcome-screen', { focusHeading: false, focusTarget: $('dots-button') });
});

document.querySelectorAll('input[name="dots-puzzle"], input[name="dots-code"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    syncChoices('dots-');
    clearResult();
    loadDots({ announceIt: true });
  });
});

$('dots-letter').addEventListener('change', () => {
  dots.letter = $('dots-letter').value;
  dots.page = 1;
  renderDots();
  // Focus goes to the first letter heading, after the picker has closed.
  setTimeout(() => {
    const first = $('dots-list').querySelector('h3');
    if (first && currentScreen === 'dots-screen') first.focus();
  }, 300);
});

$('dots-picks').addEventListener('change', () => {
  dots.picksOnly = $('dots-picks').checked;
  dots.page = 1;
  fillLetterChoices();
  renderDots();
  // Focus stays on the checkbox; the new count is announced.
  const count = plural(pickedWords().length, 'word', 'words');
  announce(dots.picksOnly ? `Walei's picks, ${count}.` : `All words, ${count}.`);
});

function turnPage(step) {
  dots.page += step;
  renderDots();
  // Focus goes to the page line, so she hears which page she's on, then swipes on.
  // 300 milliseconds, the same wait as other focus moves, so VoiceOver on iPhone catches up.
  setTimeout(() => { if (currentScreen === 'dots-screen') $('dots-page').focus(); }, 300);
}
$('dots-prev').addEventListener('click', () => turnPage(-1));
$('dots-next').addEventListener('click', () => turnPage(1));

// ---------- Sign out ----------

$('signout-button').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    // 'local' signs out this device only, so Cindy stays signed in elsewhere.
    await client.auth.signOut({ scope: 'local' });
  } finally {
    busy = false;
    showSignIn('You are signed out.');
  }
});

// ---------- Start up ----------

client.auth.onAuthStateChange((event) => {
  // Keep this light: the library asks that no other sign-in calls run in here.
  // If the sign-in runs out on its own (not from the Sign out button), go back to sign in.
  if (event === 'SIGNED_OUT' && !busy && ['welcome-screen', 'dots-screen'].includes(currentScreen)) {
    setTimeout(() => showSignIn('You were signed out. Sign in again to keep playing.'), 0);
  }
});

async function start() {
  // getSession waits for the library to read a reset link from the address first.
  const { data, error } = await client.auth.getSession();
  const session = data && data.session;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);

  if (linkErrorCode || (arrivedFromResetLink && (error || !session))) {
    // An old or already-used reset link.
    showScreen('reset-screen');
    showError('reset-error', 'That reset link has run out or was already used. If you already chose a new password with it, go back and sign in. Otherwise, send a new link below.');
  } else if (arrivedFromResetLink) {
    showScreen('newpass-screen');
  } else if (session) {
    showWelcome(session.user, '', false); // returning visit: don't move focus on load
  } else {
    showSignIn('', false);
  }
}

start().catch(() => {
  showSignIn('', false);
  showError('signin-error', "Couldn't reach the game. Check your internet connection and try again.");
});
