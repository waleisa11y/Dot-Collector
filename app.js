// Dot Collector: sign-in, password reset and the signed-in screen (CG-06).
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
const screens = ['signin-screen', 'reset-screen', 'newpass-screen', 'welcome-screen'];
let currentScreen = null;
let busy = false;

// ---------- Screens and messages ----------

function showScreen(id, { focusHeading = true } = {}) {
  $('loading').hidden = true;
  for (const s of screens) $(s).hidden = s !== id;
  currentScreen = id;
  if (focusHeading) {
    // A short wait lets VoiceOver on iPhone catch up with the new screen before
    // focus moves, so it doesn't read a field from the screen that just closed.
    const heading = $(id).querySelector('h2');
    setTimeout(() => { if (currentScreen === id) heading.focus(); }, 300);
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
  showScreen('welcome-screen', { focusHeading });
}

function showSignIn(note = '', focusHeading = true) {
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
  if (event === 'SIGNED_OUT' && !busy && currentScreen === 'welcome-screen') {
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
