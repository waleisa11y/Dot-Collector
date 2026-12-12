// Dot Collector: sign-in, password reset (CG-06), word entry (CG-07), Dots collected (CG-08),
// Random word, Walei's pick and Unfinished words (CG-10), sounds, the Mute sounds button
// and milestones (CG-12), the Rules screen (CG-15), and the home screen and the menu on
// every signed-in screen (CG-25), and the Menu button that stays at the top (CG-21).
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
const screens = ['signin-screen', 'reset-screen', 'newpass-screen', 'welcome-screen', 'play-screen',
  'unfinished-screen', 'dots-screen', 'rules-screen'];
const GAME_SCREENS = ['welcome-screen', 'play-screen', 'unfinished-screen', 'dots-screen', 'rules-screen'];
let currentScreen = null;
let busy = false;

// ---------- Screens and messages ----------

function showScreen(id, { focusHeading = true, focusTarget = null } = {}) {
  $('loading').hidden = true;
  for (const s of screens) $(s).hidden = s !== id;
  currentScreen = id;
  clearAnnouncement();
  // The menu (CG-25) shows on the signed-in screens only. It closes whenever a screen
  // opens, and the item for the screen now showing is marked as current.
  $('site-menu').hidden = $('menu-bar').hidden = !GAME_SCREENS.includes(id);
  setMenuOpen(false);
  closeNewWordDialog();
  updateMenuCurrent();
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
  // The heading is Home, like the menu item, and the greeting starts the paragraph
  // (Walei, December 10, 2026).
  const name = firstName(user);
  $('home-greeting').textContent = name ? `Welcome, ${name}. ` : 'Welcome. ';
  showNote('welcome-note', note);
  restoreChoices();
  resetPlay();
  showScreen('welcome-screen', { focusHeading });
  loadMenuRating(currentBank());
}

function showSignIn(note = '', focusHeading = true) {
  resetDots(); // never show one account's dots or hints to the next one
  resetPlay();
  unf.sessions = [];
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
let announceTimer = null;
function announce(text) {
  const el = $('announcer');
  el.textContent = '';
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { el.textContent = text; }, ANNOUNCE_DELAY_MS);
}

// An old message left in the announcer was read again by VoiceOver on iPhone each
// time a button changed the page, such as Wrong word after Back to main menu
// (Walei, December 7, 2026). So the announcer is emptied whenever any button is
// pressed or a screen changes. A button that has something to say announces it
// afterwards, as before.
function clearAnnouncement() {
  clearTimeout(announceTimer);
  $('announcer').textContent = '';
}
document.addEventListener('click', (event) => {
  if (event.target.closest && event.target.closest('button')) {
    clearAnnouncement();
    unlockSound(); // Safari only lets sound start from a press
  }
}, true);

// The last puzzle is remembered on this device only.
const STORE_PUZZLE = 'dotcollector.puzzle';

function remembered(key, allowed, fallback) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch { return fallback; }
}

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode: just don't remember */ }
}

// ---------- Sounds, the Mute sounds button and milestones (CG-12) ----------
// Walei's choices, December 8, 2026. Every sound is extra: the same information is
// always in the text VoiceOver reads. Sounds are made in code, so no files load.
// 1. The iPhone's silent switch silences them. That is Safari's normal behaviour for
//    this kind of sound, so nothing here changes the phone's sound settings.
// 2. A sound starts just before its announcement: it plays when the result arrives,
//    and the text is read 300 milliseconds later, as before. Nothing about when or in
//    what order the text is read has changed.
// 3. Sounds start on. Mute sounds is remembered on this device only.
const STORE_MUTED = 'dotcollector.muted';
const SOUND_VOLUME = 0.5;
let muted = remembered(STORE_MUTED, ['on', 'off'], 'off') === 'on';
let audio = null;    // the sound engine, made on the first button press
let audioOut = null; // one volume control that every sound goes through

// All of the words for sounds and milestones are here, so the copy rewrite (CG-17)
// changes one place.
const SOUND_TEXT = { off: 'Sounds off.', on: 'Sounds on.' };
const MILESTONE_TEXT = {
  // In the puzzle she is playing, such as "Milestone! 25 percent of Sliding collected."
  here: (percent, bank) => `Milestone! ${percent} percent of ${bank} collected.`,
  // Added when the same find also reaches one in the other puzzle.
  alsoThere: (percent, bank) => `Also ${percent} percent of ${bank}.`,
  // When the find reaches one only in the other puzzle.
  onlyThere: (percent, bank) => `Milestone in ${bank}! ${percent} percent collected.`,
  // The line on Dots collected.
  none: 'No milestones reached yet.',
  reached: (items) => `Milestones reached: ${items}.`,
  item: (percent, date) => `${percent} percent, ${date}`,
};

// Runs inside every button press and the Done key. Safari only lets sound start from
// a press, and pauses it whenever she leaves Safari, so each press wakes it again.
function unlockSound() {
  if (muted) return;
  try {
    if (!audio) {
      const Engine = window.AudioContext || window.webkitAudioContext;
      if (!Engine) return;
      audio = new Engine();
      audioOut = audio.createGain();
      audioOut.gain.value = SOUND_VOLUME;
      audioOut.connect(audio.destination);
    }
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* no sound; the text still says everything */ }
}

// One note: a tone that starts quickly and fades out.
function tone(freq, at, length, { gain = 0.6, glideTo = 0 } = {}) {
  const t = audio.currentTime + 0.02 + at;
  const osc = audio.createOscillator();
  const env = audio.createGain();
  osc.frequency.setValueAtTime(freq, t);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + length);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(env).connect(audioOut);
  osc.start(t);
  osc.stop(t + length + 0.05);
}
const bell = (f, at, len, gain = 0.5) => { tone(f, at, len, { gain }); tone(f * 2, at, len * 0.6, { gain: gain * 0.25 }); };
const chord = (freqs, at, len, gain = 0.3) => freqs.forEach((f) => bell(f, at, len, gain));

const [C5, E5, G5, A5, C6, E6, G6] = [523.25, 659.25, 783.99, 880, 1046.5, 1318.5, 1568];
// The sounds Walei chose on the sample page: Found 1, Not new 6, Hint 2, Milestone 1 and the
// 100 percent sound. notNew is one shared sound for already found, not in this
// puzzle and Wrong word.
const SOUNDS = {
  found: () => { bell(E5, 0, 0.22); bell(A5, 0.13, 0.4); },
  notNew: () => { tone(1000, 0, 0.2, { gain: 0.45, glideTo: 500 }); },
  hint: () => { tone(1760, 0, 0.06, { gain: 0.35 }); tone(1760, 0.1, 0.08, { gain: 0.35 }); },
  milestone: () => { [C5, E5, G5, C6].forEach((f, i) => bell(f, i * 0.12, 0.22)); chord([C5, E5, G5, C6], 0.5, 0.8); },
  milestone100: () => {
    [C5, E5, G5, C6, E6, G6].forEach((f, i) => bell(f, i * 0.11, 0.2));
    chord([C5, E5, G5, C6], 0.75, 0.35); chord([C5, E5, G5, C6], 1.1, 0.35); chord([C5, E5, G5, C6, E6], 1.45, 1.0);
  },
};

function playSound(name) {
  if (muted || !audio || !SOUNDS[name]) return;
  try {
    if (audio.state === 'running') { SOUNDS[name](); return; }
    // Not awake yet: play only if it wakes at once. A late sound would land on top of
    // the text being read, and the text already says everything.
    const asked = Date.now();
    audio.resume().then(() => {
      if (!muted && Date.now() - asked < 400) SOUNDS[name]();
    }).catch(() => {});
  } catch { /* no sound; the text still says everything */ }
}

// The sound first, then the same announcement as always.
function announceWithSound(text, sound) {
  playSound(sound);
  announce(text);
}

// Mute sounds is one button in the menu (CG-25; it was on every game screen) and reads
// as a pressed or not pressed button, like Show password. Focus stays on it, and on a
// narrow screen the menu stays open.
function showMuteState() {
  document.querySelectorAll('button.mute-button')
    .forEach((btn) => btn.setAttribute('aria-pressed', String(muted)));
}
document.querySelectorAll('button.mute-button').forEach((btn) => {
  btn.addEventListener('click', () => {
    muted = !muted;
    remember(STORE_MUTED, muted ? 'on' : 'off');
    showMuteState();
    if (audioOut) audioOut.gain.value = muted ? 0 : SOUND_VOLUME; // also stops a sound that is playing
    if (!muted) unlockSound();
    announce(muted ? SOUND_TEXT.off : SOUND_TEXT.on);
  });
});
showMuteState();

// The milestones one find reached, the puzzle being played first. Supabase sends
// each one only once, ever. If a find passes two at once, only the higher is told.
function newMilestones(r) {
  const top = new Map();
  for (const m of (r && r.milestones) || []) {
    if (!top.has(m.bank) || m.percent > top.get(m.bank)) top.set(m.bank, m.percent);
  }
  return [...top].map(([bank, percent]) => ({ bank, percent }))
    .sort((a, b) => (b.bank === r.bank) - (a.bank === r.bank));
}

// The celebration goes at the very start of the success message (Walei, December 8, 2026).
function milestonePrefix(r) {
  const list = newMilestones(r);
  if (!list.length) return '';
  const name = (m) => BANK_NAMES[m.bank] || m.bank;
  const parts = list.map((m, i) => {
    if (i > 0) return MILESTONE_TEXT.alsoThere(m.percent, name(m));
    return m.bank === r.bank ? MILESTONE_TEXT.here(m.percent, name(m)) : MILESTONE_TEXT.onlyThere(m.percent, name(m));
  });
  return `${parts.join(' ')} `;
}

// One sound for each result. A milestone sound takes the place of the found sound.
function resultSound(r) {
  if (r.result !== 'found') return 'notNew';
  const list = newMilestones(r);
  if (!list.length) return 'found';
  return list.some((m) => m.percent === 100) ? 'milestone100' : 'milestone';
}

const longDate = (value) => new Date(value)
  .toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

// The milestones line on Dots collected.
function milestonesText(list) {
  if (!list || !list.length) return MILESTONE_TEXT.none;
  return MILESTONE_TEXT.reached(list.map((m) => MILESTONE_TEXT.item(m.percent, longDate(m.reached_at))).join('; '));
}

function checkedValue(name) {
  const el = document.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : '';
}

// The 8-cell puzzle is UEB only (CG-18, Walei, December 6, 2026), so 8-cell always
// means the 8cell-ueb bank.
function currentBank() {
  return checkedValue('puzzle') === '8cell' ? '8cell-ueb' : 'sliding';
}

function setChoice(name, value) {
  const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
}

// The home screen, Unfinished words and Dots collected each have Puzzle choices,
// named with these prefixes.
const CHOICE_PREFIXES = ['', 'unf-', 'dots-'];

function clearResult() {
  $('result').hidden = true;
  $('result-text').textContent = '';
  $('result-hints-list').replaceChildren();
}

function restoreChoices() {
  setChoice('puzzle', remembered(STORE_PUZZLE, ['sliding', '8cell'], 'sliding'));
  syncChoices('');
}

// The choices on every screen are kept in step, so they always show the same puzzle.
function syncChoices(fromPrefix) {
  for (const to of CHOICE_PREFIXES) {
    if (to === fromPrefix) continue;
    setChoice(`${to}puzzle`, checkedValue(`${fromPrefix}puzzle`));
  }
  remember(STORE_PUZZLE, checkedValue('puzzle'));
}

document.querySelectorAll('input[name="puzzle"]').forEach((radio) => {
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

// ---------- Hint rating wording (CG-11) ----------
// All of the rating's words are here, so the copy rewrite (CG-17) changes one place.
// The percentage is worked out in Supabase: points for fewer hints, out of the
// points possible, counting only words found with at least 1 hint.
// The level names are placeholders until Walei chooses his own (research or braille themed).
const RATING_LEVELS = [
  { from: 80, name: 'Principal investigator' },
  { from: 60, name: 'Dot detective' },
  { from: 40, name: 'Field researcher' },
  { from: 0, name: 'Pilot study' },
];
const hasRating = (rating) => Boolean(rating && rating.hint_words > 0);
const ratingLevel = (percent) => RATING_LEVELS.find((l) => Number(percent) >= l.from).name;
// Such as "75 percent, Dot detective".
const ratingShort = (rating) => `${Number(rating.percent)} percent, ${ratingLevel(rating.percent)}`;
// The line on the home screen and on Dots collected.
function ratingText(rating) {
  if (!hasRating(rating)) return 'No hint rating yet.';
  return `Hint rating, ${ratingShort(rating)}. ${plural(rating.hint_words, 'word', 'words')} found with hints.`;
}
// Next to each word in the Dots collected list, such as "farm, 2 hints".
const hintCountText = (n) => (n > 0 ? plural(n, 'hint', 'hints') : 'no hints');

// context: "entry" on Enter word, "hint" for a guess at the hint word on screen.
function resultMessage(r, context = 'entry') {
  const progress = `${countFormat.format(r.found)} of ${countFormat.format(r.total)}, ${percentText(r.found, r.percent)}.`;
  // A wrong word gets no count or percentage (Walei, December 6, 2026).
  if (r.result === 'not_in_bank') return `${r.word}, not in this puzzle.`;
  // On Random word and Walei's pick, only the hint word counts (Walei, December 7,
  // 2026). Any other word is a wrong word, even a real one, and isn't saved.
  if (r.result === 'wrong_word') {
    const hintsLeft = play.session && play.session.hints_shown < 4;
    return `Wrong word. ${hintsLeft ? 'Try using a hint for help.' : 'No more hints available.'}`;
  }
  if (r.result === 'already_found') return `${r.word}, already found. ${progress}`;
  let message = `${milestonePrefix(r)}${r.word}, new word! ${progress}`;
  if (context === 'entry' && r.hints_used > 0) {
    // Found on Enter word while it had an open hint session (Walei's wording).
    message += ` This was a previously unfinished word, found with ${plural(r.hints_used, 'hint', 'hints')}.`;
  }
  // A new word found with hints changes the rating, so the message ends with it (CG-11).
  if (r.hints_used > 0 && hasRating(r.rating)) message += ` Hint rating now ${ratingShort(r.rating)}.`;
  return message;
}

// Short bank names, so a list of them reads clearly.
const BANK_NAMES = { 'sliding': 'Sliding', '8cell-ueb': '8-cell UEB' };

function fillHints(listId, noneId, hints) {
  $(listId).replaceChildren(...hints.map((h) => {
    const li = document.createElement('li');
    li.textContent = h;
    return li;
  }));
  $(listId).hidden = !hints.length;
  $(noneId).hidden = hints.length > 0;
}

function showResult(r, bank, typed, context = 'entry', { speak = true } = {}) {
  // The database sends a word that isn't in the bank in capitals, which VoiceOver
  // may spell out. Use what she typed instead, in lowercase.
  if (r.result === 'not_in_bank' || r.result === 'wrong_word') r.word = typed.toLowerCase();
  const message = resultMessage(r, context);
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

  // Results are read out and focus stays where it was, so after Done she stays in
  // Enter word with the keyboard open, ready for the next word. The one exception is
  // finding the hint word, where focus moves to this message instead.
  // The sound plays either way, just before the message is read (CG-12).
  playSound(resultSound(r));
  if (speak) announce(message);
  keepWordEntryInView(); // the result changed the page (CG-26)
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

// After the hint word is found, wait for the keyboard to finish closing, then this
// long, before moving focus to the success message. From the CG-07 version that
// worked on iPhone 14 Pro, December 4, 2026. A fixed 1, 1.5 or 2 seconds from Done,
// without waiting for the keyboard, did not work (December 6, 2026).
const FOCUS_SETTLE_MS = 2000;

// The page is shorter than the window while the keyboard is open; when it grows
// back, the keyboard is gone. If that can't be told, or takes too long, the wait
// starts after 1.2 seconds anyway.
function focusAfterKeyboard(run) {
  const vv = window.visualViewport;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (vv) vv.removeEventListener('resize', onResize);
    setTimeout(run, FOCUS_SETTLE_MS);
  };
  const keyboardOpen = () => vv && window.innerHeight - vv.height > 100;
  const onResize = () => { if (!keyboardOpen()) go(); };
  if (keyboardOpen()) {
    vv.addEventListener('resize', onResize);
    setTimeout(go, 1200);
  } else {
    go();
  }
}

// Done on the keyboard sends the word and leaves the keyboard open. Moving focus or
// closing the keyboard made VoiceOver on iPhone jump back to the field and read it
// (rounds 2 to 12, December 4, 2026), so neither happens.
$('word-input').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  unlockSound(); // Done is a press too, so sound can start from it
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
  const bank = play.mode === 'hint' ? play.bank : currentBank();
  // A guess counts only for the hint word on screen, while it's unfinished.
  const sessionId = play.mode === 'hint' && play.state === 'hinting' && play.session
    ? play.session.session_id : null;
  try {
    const { data, error } = await client.rpc('check_word', { p_bank: bank, p_word: word, p_session_id: sessionId });
    if (error) {
      if (isSignedOutError(error)) {
        return showSignIn('You were signed out. Sign in again to keep playing.');
      }
      throw error;
    }
    // Only empty the field once the word is saved, so a failed word can be sent again.
    if (input.value.trim() === word) input.value = '';
    const foundHintWord = Boolean(sessionId && data.session_found);
    showResult(data, bank, word, sessionId ? 'hint' : 'entry', { speak: !foundHintWord });
    if (foundHintWord) {
      // She found the hint word (Walei, December 6, 2026): the keyboard closes, the
      // field and Submit are hidden, and focus moves to the success message, which
      // VoiceOver reads. Next word follows the result.
      // VoiceOver on iPhone forces its cursor to the field when the keyboard closes.
      // So, as in the CG-07 version that worked (backups/CG-07-working-2026-12-04):
      // wait until the keyboard has finished closing, wait 2 more seconds, then move
      // focus to the message. The field is hidden only after focus has left it.
      play.state = 'found';
      const shownSession = play.session;
      $('announcer').textContent = '';
      input.blur();
      focusAfterKeyboard(() => {
        if (currentScreen !== 'play-screen' || play.session !== shownSession) return;
        $('result-text').focus();
        setTimeout(() => {
          if (currentScreen === 'play-screen' && play.session === shownSession) renderPlay();
        }, 300);
      });
    }
  } catch {
    announce('Not saved, try again.');
    $('result-text').textContent = 'Not saved, try again.';
    ['result-banks', 'result-counts', 'result-hints'].forEach((id) => { $(id).hidden = true; });
    $('result').hidden = false;
  } finally {
    checking = false;
  }
});

// ---------- The menu on every signed-in screen (CG-25) ----------
// Walei's choices, December 10, 2026: a plain list of buttons, not a nav element; on a
// narrow screen a Menu button shows and hides it and focus stays on that button; the
// current screen's item is marked with aria-current; no Back to main menu anywhere.

function setMenuOpen(open) {
  $('site-menu').classList.toggle('open', open);
  $('menu-toggle').setAttribute('aria-expanded', String(open));
  updateMenuCover();
}

// ---------- The Menu button stays at the top on a narrow screen (CG-21) ----------
// Walei's choices, December 10, 2026: on a narrow screen the Menu button alone stays
// at the top while the page scrolls, and the open list covers the screen until it is
// closed. Nothing stays at the top on a wide screen. The code order is unchanged.
const narrowScreen = window.matchMedia('(max-width: 767.98px)');
const menuBar = $('menu-bar');

// While the list covers the screen, the page behind it can't be reached or pressed
// (inert). The announcer is outside main, so announcements are still read.
function updateMenuCover() {
  const cover = narrowScreen.matches && $('site-menu').classList.contains('open');
  // If focus is in the page that is about to be covered, such as the Enter word field,
  // it goes to the Menu button first, so focus is never left on something unreachable.
  const focused = document.activeElement;
  if (cover && focused && focused !== document.body && !focused.closest('#menu-bar, #menu-list, dialog')) {
    focusMenuButton();
  }
  for (const el of document.querySelector('main').children) {
    if (el === menuBar || el.id === 'site-menu' || el.tagName === 'DIALOG') continue;
    el.inert = cover;
  }
  placeMenuList();
}

// The open list starts right under the Menu button, wherever the button is.
function placeMenuList() {
  if (!narrowScreen.matches || !$('site-menu').classList.contains('open')) return;
  const top = Math.max(0, Math.round(menuBar.getBoundingClientRect().bottom));
  document.documentElement.style.setProperty('--menu-top', `${top}px`);
}
window.addEventListener('scroll', placeMenuList, { passive: true });
window.addEventListener('resize', placeMenuList);
narrowScreen.addEventListener('change', updateMenuCover);

// The bar's height, for the space the page leaves above whatever has focus. It is
// measured, so it grows with the text size.
function measureMenuBar() {
  document.documentElement.style.setProperty('--bar-h', `${menuBar.offsetHeight}px`);
  placeMenuList();
}
if (window.ResizeObserver) new ResizeObserver(measureMenuBar).observe(menuBar);
window.addEventListener('resize', measureMenuBar);

// A last check whenever focus moves: if what has focus is under the bar, scroll just
// enough to show all of it. Things inside the bar and the open list are left alone.
document.addEventListener('focusin', (event) => {
  const el = event.target;
  if (!narrowScreen.matches || menuBar.hidden || !el.getBoundingClientRect) return;
  if (el.closest('#menu-bar, #menu-list, dialog')) return;
  if (el.closest('#word-form')) return; // word entry has its own check below (CG-26)
  requestAnimationFrame(() => {
    const bar = menuBar.getBoundingClientRect();
    if (bar.top > 0.5) return; // the bar is still in its place in the page
    const gap = el.getBoundingClientRect().top - bar.bottom;
    if (gap < 4) window.scrollBy(0, gap - 8);
  });
});
const menuIsOpen = () => $('site-menu').classList.contains('open');
// The Menu button is always in view on a narrow screen, so putting focus back on it
// must not scroll the page: she stays where she was reading (CG-21).
const focusMenuButton = () => $('menu-toggle').focus({ preventScroll: true });

// ---------- Word entry stays in view with the keyboard open (CG-26) ----------
// On iPhone, Safari sometimes leaves the Enter word field partly behind the keyboard,
// and sometimes scrolls it almost off the top (debug log, December 10, 2026). So the
// page checks for itself: the label, the field, Submit and Get hint must all be in the
// part of the screen that can be seen, and if not, the page scrolls just enough.
// Walei's choice, December 11, 2026: the buttons are kept in view with the field; when
// they can't all fit, the label and the field win.
// It checks when focus lands in word entry, when the visible part changes size (the
// keyboard), and after a hint or a result changes the page. Scrolling alone never
// starts a check, so VoiceOver can scroll to a result without being pulled back.
// Focus never moves, the keyboard is left alone, and nothing is announced.
const wordForm = $('word-form');
const KEEP_MARGIN = 8;      // pixels left free around word entry
const KEEP_QUIET_MS = 150;  // Safari must have been still this long before measuring
const KEEP_CAP_MS = 700;    // but never wait longer than this
const KEEP_MAX_MOVES = 3;   // corrections for one check, so it can't loop
const keep = { timer: null, since: 0, movesLeft: 0, before: null };

function keepWanted() {
  const focused = document.activeElement;
  return currentScreen === 'play-screen' && !wordForm.hidden && focused && wordForm.contains(focused) &&
    !newWordDialog.open && !(narrowScreen.matches && menuIsOpen());
}

// How far to scroll so word entry is in view: 0 when it already is. Positions are
// measured from the top of the page area, and the part that can be seen starts at the
// visual viewport's offset, which is not 0 while the keyboard is open.
function keepDistance() {
  const vv = window.visualViewport;
  let top = vv ? vv.offsetTop : 0;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  if (narrowScreen.matches && !menuBar.hidden) {
    const bar = menuBar.getBoundingClientRect(); // the Menu bar covers what is under it
    if (bar.bottom > top && bar.top < bottom) top = bar.bottom;
  }
  top += KEEP_MARGIN;
  const low = bottom - KEEP_MARGIN;
  const blockTop = wordForm.querySelector('.field').getBoundingClientRect().top;
  let blockBottom = wordForm.querySelector('.actions').getBoundingClientRect().bottom;
  if (blockBottom - blockTop > low - top) blockBottom = $('word-input').getBoundingClientRect().bottom;
  if (blockTop < top) return blockTop - top;                                   // too high: scroll up
  if (blockBottom > low) return Math.min(blockBottom - low, blockTop - top);   // too low: scroll down
  return 0;
}

function keepCheck() {
  keep.timer = null;
  if (!keepWanted()) return;
  const vv = window.visualViewport;
  const now = { y: window.scrollY, top: vv ? vv.offsetTop : 0 };
  const distance = keepDistance();
  if (Math.abs(distance) < 1) return;
  // The last correction moved nothing: the page can't scroll any further, so stop.
  if (keep.before && keep.before.y === now.y && keep.before.top === now.top) return;
  if (keep.movesLeft <= 0) return;
  keep.movesLeft -= 1;
  keep.before = now;
  window.scrollBy(0, distance);
  keepWait();
}

function keepWait() {
  clearTimeout(keep.timer);
  keep.since = Date.now();
  keep.timer = setTimeout(keepCheck, KEEP_QUIET_MS);
}

function keepWordEntryInView() {
  if (!keepWanted()) return;
  keep.movesLeft = KEEP_MAX_MOVES;
  keep.before = null;
  keepWait();
}

// While a check is waiting, any movement restarts the short wait, up to the cap.
function keepMoved() {
  if (keep.timer === null) return;
  clearTimeout(keep.timer);
  const waited = Date.now() - keep.since;
  keep.timer = setTimeout(keepCheck, Math.max(0, Math.min(KEEP_QUIET_MS, KEEP_CAP_MS - waited)));
}

wordForm.addEventListener('focusin', keepWordEntryInView);

// The keyboard stays open on Submit and Get hint (CG-26, Walei, December 11, 2026).
// On iPhone the keyboard closes when the field loses focus, and
// VoiceOver landing on anything that can take focus, such as a button, takes it. So
// Submit and Get hint are plain elements with the button role, and while the on-screen
// keyboard is open they can't take focus: VoiceOver can still land on them and press
// them, and focus stays in the field. With the keyboard closed they take focus as
// usual, so Tab on a hardware keyboard reaches them.
const entryButtons = [$('word-submit'), $('get-hint')];
function onScreenKeyboardOpen() {
  const vv = window.visualViewport;
  // Zooming in also makes the visible part smaller, so its height is taken at the
  // zoom it has: a zoomed page on a Mac or an iPad is not mistaken for a keyboard.
  return Boolean(vv) && document.documentElement.clientHeight - vv.height * vv.scale > 100;
}
function updateEntryButtons() {
  const open = onScreenKeyboardOpen() && document.activeElement === $('word-input');
  for (const b of entryButtons) {
    if (open) b.removeAttribute('tabindex'); else b.setAttribute('tabindex', '0');
  }
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', updateEntryButtons);
$('word-input').addEventListener('blur', () => setTimeout(updateEntryButtons, 0));
$('word-submit').addEventListener('click', () => wordForm.requestSubmit());
for (const b of entryButtons) {
  b.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    b.click();
  });
}
window.addEventListener('scroll', keepMoved, { passive: true });
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => {
    if (keep.timer === null) keepWordEntryInView(); else keepMoved();
  });
  window.visualViewport.addEventListener('scroll', keepMoved);
}

$('menu-toggle').addEventListener('click', () => setMenuOpen(!menuIsOpen()));

// Close menu, the last item on a narrow screen, closes the list and puts focus back on
// the Menu button (Walei, December 10, 2026). Pressing Menu again still closes it too.
$('menu-close').addEventListener('click', () => {
  setMenuOpen(false);
  focusMenuButton();
});

// Escape closes the open menu and puts focus back on the Menu button.
// The Menu button is in its own bar (CG-21), so both parts listen.
for (const part of [$('menu-bar'), $('site-menu')]) {
  part.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menuIsOpen() || !narrowScreen.matches) return;
    setMenuOpen(false);
    focusMenuButton();
  });
}

// Which menu item is the screen now showing. Enter word, Random word and Walei's pick
// share the play screen, so there it goes by the kind of word on screen, including a
// word opened from Unfinished words.
function currentNavKey() {
  if (currentScreen === 'welcome-screen') return 'home';
  if (currentScreen === 'rules-screen') return 'rules';
  if (currentScreen === 'dots-screen') return 'dots';
  if (currentScreen === 'unfinished-screen') return 'unfinished';
  if (currentScreen !== 'play-screen') return '';
  if (play.mode !== 'hint') return 'entry';
  return play.kind === 'pick' ? 'pick' : 'random';
}

function updateMenuCurrent() {
  const key = currentNavKey();
  document.querySelectorAll('#menu-list [data-nav]').forEach((btn) => {
    if (btn.dataset.nav === key) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

// ---------- Home, Random word and Walei's pick (CG-10) ----------

// One play screen does Enter word (mode "entry") and the hint words (mode "hint").
// A hint word's state is "hinting" until she finds it, then "found" (Next word is
// offered), or "no-picks" after the last Walei's pick (Random word and Close).
const play = { mode: 'entry', kind: 'random', bank: 'sliding', session: null, state: 'none' };
let fetchingHint = false;

function resetPlay() {
  Object.assign(play, { mode: 'entry', kind: 'random', session: null, state: 'none' });
  clearResult();
  $('word-input').value = '';
  $('hint-list').replaceChildren();
}

// Opening a screen moves focus to the Enter word field after 300 milliseconds
// (Walei, December 7, 2026; it was the heading before). The hint is read after that.
const AFTER_HEADING_MS = 1200;
function announceAfterHeading(text, sound = '') {
  const screen = currentScreen;
  const session = play.session;
  setTimeout(() => {
    // With the menu (CG-25) she can go from one play screen to another, so the word
    // on screen must still be the same one too.
    if (currentScreen !== screen || play.session !== session) return;
    if (sound) announceWithSound(text, sound); else announce(text);
  }, AFTER_HEADING_MS - ANNOUNCE_DELAY_MS);
}

const kindName = (kind) => (kind === 'pick' ? "Walei's pick" : 'Random word');
const latestHint = (s) => `Hint ${s.hints_shown} of 4. ${s.hints[s.hints.length - 1] || ''}`;
const noWordsText = (bank) => `No more hint words in ${BANK_NAMES[bank]} right now.`;

function renderPlay() {
  const hint = play.mode === 'hint';
  $('play-heading').textContent = hint
    ? `${kindName(play.kind)}, ${BANK_NAMES[play.bank]}`
    : `Enter a word, ${BANK_NAMES[play.bank]}`;
  $('hint-section').hidden = !hint;
  $('hint-list').replaceChildren(...(hint && play.session ? play.session.hints : []).map((h) => {
    const li = document.createElement('li');
    li.textContent = h;
    return li;
  }));
  const solved = hint && (play.state === 'found' || play.state === 'no-picks');
  $('word-form').hidden = solved;
  $('get-hint').hidden = !(hint && play.state === 'hinting' && play.session.hints_shown < 4);
  $('after-actions').hidden = !solved;
  $('next-word').hidden = $('next-unfinished').hidden = !(hint && play.state === 'found');
  $('play-random').hidden = $('play-close').hidden = !(hint && play.state === 'no-picks');
  updateMenuCurrent(); // the kind of word can change without the screen changing
  keepWordEntryInView(); // a new hint moves word entry down the page (CG-26)
}

function openPlay({ mode, session = null, announceText = '' }) {
  Object.assign(play, {
    mode, session,
    kind: session ? session.kind : 'random',
    bank: session ? session.bank : currentBank(),
    state: session ? 'hinting' : 'none',
  });
  clearResult();
  $('word-input').value = '';
  renderPlay();
  // Enter word, Random word and Walei's pick all open with focus in the field.
  showScreen('play-screen', { focusHeading: false, focusTarget: $('word-input') });
  // What is read when a play screen opens is always a hint, so it gets the hint sound.
  if (announceText) announceAfterHeading(announceText, 'hint');
}

// Home in the menu, and Close after the last pick. Focus goes to the Home heading.
function goHome() {
  showScreen('welcome-screen');
  loadMenuRating(currentBank()); // quietly: the rating may have changed while she played
}

// Ask the database for a new random word's first hint. Returns null when there's none.
async function newRandomSession(bank) {
  const { data, error } = await client.rpc('get_hint', { p_bank: bank });
  if (error) throw error;
  return data.result === 'no_words_left' ? null : data;
}

function handleRpcFailure(error, message) {
  if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to keep playing.');
  announce(message);
}

// Open a new random word in the puzzle she chose. When there are none, say so and
// stay where she is: focus doesn't move, and on a narrow screen the menu stays open.
async function startRandom() {
  if (fetchingHint) return;
  fetchingHint = true;
  const bank = currentBank();
  try {
    const session = await newRandomSession(bank);
    if (!session) return announce(noWordsText(bank));
    openPlay({ mode: 'hint', session, announceText: latestHint(session) });
  } catch (error) {
    handleRpcFailure(error, "Couldn't get a random word. Try again.");
  } finally {
    fetchingHint = false;
  }
}

// Random word in the menu, pressed while a hint word she hasn't found is on screen,
// asks first (Walei, December 10, 2026): each press brings a new word, and the one she
// leaves goes to Unfinished words. Focus goes to the dialog's heading. Keep this word,
// or Escape, closes the menu and puts focus back in the Enter word field.
const newWordDialog = $('newword-dialog');
let startingNewWord = false;

function closeNewWordDialog() {
  if (newWordDialog.open) newWordDialog.close();
}

function askNewWord() {
  startingNewWord = false;
  if (typeof newWordDialog.showModal !== 'function') return startRandom(); // very old browser: no question
  newWordDialog.showModal();
  setTimeout(() => { if (newWordDialog.open) $('newword-heading').focus(); }, 300);
}

$('newword-start').addEventListener('click', async () => {
  startingNewWord = true;
  const screen = currentScreen;
  const session = play.session;
  closeNewWordDialog();
  await startRandom();
  // No word came, so she is still on her word: back to Random word in the menu.
  if (currentScreen === screen && play.session === session) $('nav-random').focus();
});

$('newword-keep').addEventListener('click', () => closeNewWordDialog());

newWordDialog.addEventListener('close', () => {
  if (startingNewWord || currentScreen !== 'play-screen') return;
  setMenuOpen(false);
  setTimeout(() => { if (currentScreen === 'play-screen' && !newWordDialog.open) $('word-input').focus(); }, 300);
});

function pressRandom(button) {
  const unfinishedWordOpen = currentScreen === 'play-screen' && play.mode === 'hint' && play.state === 'hinting';
  if (unfinishedWordOpen && button.closest('#menu-list')) return askNewWord();
  return startRandom();
}

function openUnfinished() {
  syncChoices('');
  showScreen('unfinished-screen');
  loadUnfinished();
}

function openDots() {
  syncChoices('');
  showScreen('dots-screen');
  loadDots();
}

// The menu items and the home screen's buttons do the same things, so each kind is
// handled in one place. Choosing the screen she is already on opens it afresh.
const NAV_ACTIONS = {
  home: () => goHome(),
  // The rules are fixed text in index.html, so nothing is loaded (CG-15).
  rules: () => showScreen('rules-screen'),
  dots: () => openDots(),
  entry: () => openPlay({ mode: 'entry' }),
  random: (button) => pressRandom(button),
  // The daily picks unlock in CG-16. Until then there's no pick to open.
  pick: () => announce("No Walei's pick today, check back tomorrow."),
  unfinished: () => openUnfinished(),
};
document.querySelectorAll('button[data-nav]').forEach((button) => {
  button.addEventListener('click', () => NAV_ACTIONS[button.dataset.nav](button));
});

$('get-hint').addEventListener('click', async () => {
  if (fetchingHint || !play.session) return;
  fetchingHint = true;
  try {
    const { data, error } = await client.rpc('get_hint', { p_bank: play.bank, p_session_id: play.session.session_id });
    if (error) throw error;
    play.session = data;
    renderPlay();
    if (data.hints_shown < 4) {
      // Focus stays on Get hint, so she can press it again.
      announceWithSound(latestHint(data), 'hint');
    } else {
      // The button is gone, so focus moves to the heading, then the last hint is read.
      setTimeout(() => { if (currentScreen === 'play-screen') $('play-heading').focus(); }, 300);
      announceAfterHeading(`${latestHint(data)} That was the last hint.`, 'hint');
    }
  } catch (error) {
    handleRpcFailure(error, "Couldn't get the hint. Try again.");
  } finally {
    fetchingHint = false;
  }
});

// Show a new hint word on this same screen: the field comes back, focus moves to
// it, and the hint is read after that, as when a screen opens.
function showNextSession(session, intro) {
  Object.assign(play, { session, kind: session.kind, bank: session.bank, state: 'hinting' });
  clearResult();
  renderPlay();
  setTimeout(() => { if (currentScreen === 'play-screen') $('word-input').focus(); }, 300);
  announceAfterHeading(`${intro} ${latestHint(session)}`, 'hint');
}

async function nextRandom() {
  const session = await newRandomSession(play.bank);
  if (!session) return announce(noWordsText(play.bank));
  showNextSession(session, 'New word.');
}

async function nextWord() {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    if (play.kind !== 'pick') return await nextRandom();
    // After a pick: the oldest unfinished pick on this puzzle, if there is one.
    const { data, error } = await client.rpc('list_sessions', { p_bank: play.bank });
    if (error) throw error;
    const nextPick = (data || []).find((s) => s.kind === 'pick');
    if (nextPick) return showNextSession(nextPick, "Next Walei's pick.");
    play.state = 'no-picks';
    renderPlay();
    setTimeout(() => { if (currentScreen === 'play-screen') $('play-random').focus(); }, 300);
    announceAfterHeading("No more Walei's picks for now.");
  } catch (error) {
    handleRpcFailure(error, "Couldn't open the next word. Try again.");
  } finally {
    fetchingHint = false;
  }
}

$('next-word').addEventListener('click', () => nextWord());

// Next unfinished word, on the success screen (Walei, December 10, 2026): opens the
// oldest word she left unfinished in this puzzle, random or pick. When there are
// none, it says so and focus stays on the button.
$('next-unfinished').addEventListener('click', async () => {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    const { data, error } = await client.rpc('list_sessions', { p_bank: play.bank });
    if (error) throw error;
    const next = (data || [])[0];
    if (!next) return announce(`No unfinished words in ${BANK_NAMES[play.bank]}.`);
    showNextSession(next, 'Unfinished word.');
  } catch (error) {
    handleRpcFailure(error, "Couldn't open the next unfinished word. Try again.");
  } finally {
    fetchingHint = false;
  }
});

$('play-random').addEventListener('click', async () => {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    await nextRandom();
  } catch (error) {
    handleRpcFailure(error, "Couldn't get a random word. Try again.");
  } finally {
    fetchingHint = false;
  }
});

$('play-close').addEventListener('click', () => goHome());

// ---------- Unfinished words (CG-10) ----------

const unf = { sessions: [], show: 'all', request: 0 };
const SHOW_NAMES = { all: 'All', random: 'Random words', pick: "Walei's picks" };

function shownSessions() {
  return unf.show === 'all' ? unf.sessions : unf.sessions.filter((s) => s.kind === unf.show);
}

const unfinishedCount = (n) => plural(n, 'unfinished word', 'unfinished words');

function renderUnfinished() {
  const bank = currentBank();
  const list = shownSessions();
  $('unfinished-list').replaceChildren(...list.map((s) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dots-word';
    // Hint 1 names the word, since the word itself is never shown. Hints give the letter count.
    btn.textContent = `${s.hints[0] || 'Hint coming soon.'} ${s.hints_shown} of 4 hints.`;
    btn.addEventListener('click', () => openPlay({ mode: 'hint', session: s, announceText: latestHint(s) }));
    li.append(btn);
    return li;
  }));
  $('unfinished-count').textContent = `${SHOW_NAMES[unf.show]}, ${unfinishedCount(list.length)}.`;
  // Each Show choice says its count, such as Random (3) (Walei, December 6, 2026).
  const labels = { all: 'All', random: 'Random', pick: "Walei's picks" };
  for (const kind of Object.keys(labels)) {
    const n = kind === 'all' ? unf.sessions.length : unf.sessions.filter((s) => s.kind === kind).length;
    $(`unf-show-${kind}`).textContent = `${labels[kind]} (${countFormat.format(n)})`;
  }
  const what = { all: 'unfinished words', random: 'unfinished random words', pick: "unfinished Walei's picks" }[unf.show];
  $('unfinished-empty').textContent = `No ${what} in ${BANK_NAMES[bank]}.`;
  $('unfinished-empty').hidden = list.length > 0;
}

async function loadUnfinished({ announceIt = false } = {}) {
  const bank = currentBank();
  const mine = ++unf.request;
  $('unfinished-heading').textContent = `Unfinished words, ${BANK_NAMES[bank]}`;
  $('unfinished-count').textContent = 'Loading…';
  $('unfinished-error').textContent = '';
  try {
    const { data, error } = await client.rpc('list_sessions', { p_bank: bank });
    if (mine !== unf.request) return;
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to keep playing.');
      throw error;
    }
    unf.sessions = data || [];
    renderUnfinished();
    if (announceIt) announce(`${BANK_NAMES[bank]}, ${unfinishedCount(shownSessions().length)}.`);
  } catch {
    if (mine !== unf.request) return;
    unf.sessions = [];
    renderUnfinished();
    $('unfinished-empty').hidden = true;
    $('unfinished-count').textContent = '';
    $('unfinished-error').textContent = "Couldn't load your unfinished words. Check your internet connection, then choose Unfinished words in the menu to try again.";
  }
}

document.querySelectorAll('input[name="unf-puzzle"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    syncChoices('unf-');
    loadUnfinished({ announceIt: true });
  });
});

// Focus stays on the Show choice; the list changes without reloading and the count is read.
document.querySelectorAll('input[name="unf-show"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    unf.show = checkedValue('unf-show');
    renderUnfinished();
    announce(`${SHOW_NAMES[unf.show]}, ${unfinishedCount(shownSessions().length)}.`);
  });
});

// ---------- Dots collected (CG-08) ----------

const PAGE_SIZE = 50; // Walei's choice, December 5, 2026
const ALL_LETTERS = 'all';

function progressText(p) {
  return `${countFormat.format(p.found)} of ${countFormat.format(p.total)} words, ${percentText(p.found, p.percent)}.`;
}

// Each change of puzzle gets a number, so an answer that arrives after
// she has already switched again is ignored.
let progressRequest = 0;

// The home screen's hint rating line (CG-11). speak: also read the progress and the
// rating, as when she changes puzzle. Without it the line is filled in quietly.
async function loadMenuRating(bank, { speak = false } = {}) {
  const mine = ++progressRequest;
  $('menu-rating').textContent = '';
  try {
    const { data, error } = await client.rpc('get_progress', { p_bank: bank });
    if (mine !== progressRequest) return;
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to keep playing.');
      throw error;
    }
    $('menu-rating').textContent = ratingText(data.rating);
    if (speak) announce(`${BANK_NAMES[bank]}, ${progressText(data)} ${ratingText(data.rating)}`);
  } catch {
    if (mine === progressRequest && speak) announce(`${BANK_NAMES[bank]}. Couldn't load the progress.`);
  }
}

const announceProgress = (bank) => loadMenuRating(bank, { speak: true });

const dots = {
  bank: '',
  words: [],        // every word collected in this bank, alphabetical
  letter: ALL_LETTERS,
  picksOnly: false,
  sort: 'az',       // az, fewest (hints first) or most (hints first), CG-11
  page: 1,
  details: new Map(), // details already loaded, by bank and word
  request: 0,
};

function resetDots() {
  dots.request++; // ignore any list still on its way
  Object.assign(dots, { bank: '', words: [], letter: ALL_LETTERS, picksOnly: false, sort: 'az', page: 1 });
  dots.details.clear();
  $('dots-sort').value = 'az';
  $('dots-rating').textContent = '';
  $('dots-milestones').textContent = '';
  $('menu-rating').textContent = '';
  $('dots-list').replaceChildren();
}

// The heading a word sits under: its letter, or its hint count when sorted by hints.
function groupOf(item) {
  if (dots.sort === 'az') return letterOf(item) === '#' ? 'Other' : letterOf(item);
  const text = hintCountText(item.hints_used || 0);
  return text.charAt(0).toUpperCase() + text.slice(1);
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
  const all = pickedWords();
  const words = dots.letter === ALL_LETTERS ? all : all.filter((w) => letterOf(w) === dots.letter);
  if (dots.sort === 'az') return words;
  // Sorted by hints used; words with the same count stay in alphabetical order.
  const direction = dots.sort === 'most' ? -1 : 1;
  return [...words].sort((a, b) => direction * ((a.hints_used || 0) - (b.hints_used || 0)));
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
  // The word and its hint count are read in one swipe, such as "farm, 2 hints" (CG-11).
  btn.textContent = `${item.word}, ${hintCountText(item.hints_used || 0)}`;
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

  // A heading and a list for each letter on this page, or for each hint count
  // when the list is sorted by hints.
  const parts = [];
  let list = null;
  let group = '';
  pageWords.forEach((item, i) => {
    if (groupOf(item) !== group) {
      group = groupOf(item);
      const h = document.createElement('h3');
      h.tabIndex = -1; // so focus can move here after a Letter or Sort choice
      h.textContent = group;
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
  $('dots-sort-field').hidden = words.length === 0;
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
  $('dots-rating').textContent = '';
  $('dots-milestones').textContent = '';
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
    $('dots-rating').textContent = ratingText(progress.data.rating);
    $('dots-milestones').textContent = milestonesText(progress.data.milestones_reached);
    fillLetterChoices();
    renderDots();
    if (announceIt) announce(`${BANK_NAMES[bank]}, ${progressText(progress.data)}`);
  } catch {
    if (mine !== dots.request) return;
    $('dots-progress').textContent = '';
    dots.words = [];
    renderDots();
    $('dots-empty').hidden = true;
    $('dots-error').textContent = "Couldn't load your dots. Check your internet connection, then choose Dots collected in the menu to try again.";
  }
}

function fillDetails(panel, item, d) {
  const others = (d.banks || []).filter((b) => b.id !== dots.bank).map((b) => BANK_NAMES[b.id] || b.name);
  const hintsUsed = d.hints_used || 0;
  const lines = [
    ...(d.pick ? ["One of Walei's picks."] : []),
    `Found ${longDate(d.found_at)}.`,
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

document.querySelectorAll('input[name="dots-puzzle"]').forEach((radio) => {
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

$('dots-sort').addEventListener('change', () => {
  dots.sort = $('dots-sort').value;
  dots.page = 1;
  renderDots();
  // As with Letter: focus goes to the first heading, after the picker has closed.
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
  if (event === 'SIGNED_OUT' && !busy && GAME_SCREENS.includes(currentScreen)) {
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
