// Configure your EmailJS credentials from https://dashboard.emailjs.com/
// Connect your Gmail / Google Workspace account as an Email Service in EmailJS,
// and create a template with variables: {{to_email}}, {{to_name}}, {{user_mobile}}, {{verify_link}}
var EMAILJS_CONFIG = {
  publicKey: 'VNbb1x_0I-Yvbp7Gs',
  serviceId: 'service_4s2b8qk',
  templateId: 'template_q6rrzj8'
};

var ENV = window.__ENV__ || {};
var SUPABASE_URL = ENV.SUPABASE_URL || '';
var SUPABASE_PUBLISHABLE_KEY = ENV.SUPABASE_PUBLISHABLE_KEY || '';
var isLocalStaticPreview =
  window.location.protocol === 'file:' ||
  ((window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    window.location.port &&
    window.location.port !== '3000');
var API_BASE = isLocalStaticPreview ? 'http://localhost:3000' : '';

var pendingUser = null;
var activeVerifyToken = null;

function isEmailJSConfigured() {
  return (
    EMAILJS_CONFIG.publicKey !== 'YOUR_EMAILJS_PUBLIC_KEY' &&
    EMAILJS_CONFIG.serviceId !== 'YOUR_EMAILJS_SERVICE_ID' &&
    EMAILJS_CONFIG.templateId !== 'YOUR_EMAILJS_TEMPLATE_ID'
  );
}

function apiFetch(path, options) {
  return fetch(API_BASE + path, options).then(function(res) {
    return res.json().catch(function() {
      return {};
    }).then(function(data) {
      return { ok: res.ok, status: res.status, data: data };
    });
  });
}

function showScreen(id) {
  var ids = ['loginBox', 'registerBox', 'verifyEmailBox', 'credentialsBox', 'dashBox', 'packListBox', 'packDetailBox'];
  for (var i = 0; i < ids.length; i++) {
    document.getElementById(ids[i]).classList.add('hidden');
  }
  document.getElementById(id).classList.remove('hidden');
}

function showRegister() {
  document.getElementById('regMsg').textContent = '';
  showScreen('registerBox');
}

function showLogin(successText) {
  document.getElementById('loginMsg').textContent = '';
  document.getElementById('loginSuccess').textContent = successText || '';
  showScreen('loginBox');
}

function doCreateAccount() {
  var name = document.getElementById('regName').value.trim();
  var mobile = document.getElementById('regMobile').value.trim();
  var email = document.getElementById('regEmail').value.trim();
  var msg = document.getElementById('regMsg');

  if (!name) {
    msg.textContent = "Name is required";
    return;
  }
  if (!/^\d{10}$/.test(mobile)) {
    msg.textContent = "Enter a valid 10-digit mobile number";
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    msg.textContent = "Enter a valid email address";
    return;
  }

  if (!isEmailJSConfigured()) {
    msg.textContent = "EmailJS is not configured yet. Add your Public Key, Service ID, and Template ID in script.js.";
    return;
  }

  if (typeof emailjs === 'undefined') {
    msg.textContent = "EmailJS SDK failed to load. Check your internet connection.";
    return;
  }

  msg.textContent = "Creating verification link...";

  apiFetch('/api/register/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name, mobile: mobile, email: email })
  }).then(function(result) {
    if (!result.ok || !result.data.success) {
      msg.textContent = result.data.message || "Unable to create account";
      return;
    }

    var token = result.data.token;
    var verifyLink = window.location.origin + window.location.pathname + '?verify=' + encodeURIComponent(token);

    msg.textContent = "Sending verification email...";

    emailjs.init({ publicKey: EMAILJS_CONFIG.publicKey });
    emailjs.send(EMAILJS_CONFIG.serviceId, EMAILJS_CONFIG.templateId, {
      to_email: email,
      to_name: name,
      user_mobile: mobile,
      verify_link: verifyLink
    }).then(function() {
      msg.textContent = '';
      document.getElementById('sentToEmail').textContent = email;
      document.getElementById('emailStatusMsg').textContent = '';
      showScreen('verifyEmailBox');
    }, function(err) {
      msg.textContent = "Failed to send email: " + (err && err.text ? err.text : "Check EmailJS config");
    });
  }).catch(function() {
    msg.textContent = "Unable to connect to server. Please try again.";
  });
}

function handleVerificationFromUrl() {
  var params = new URLSearchParams(window.location.search);
  var token = params.get('verify');
  if (!token) {
    return;
  }

  apiFetch('/api/register/verify/' + encodeURIComponent(token)).then(function(result) {
    if (!result.ok || !result.data.success) {
      showLogin('');
      document.getElementById('loginMsg').textContent =
        result.data.message || "Invalid or expired verification link. Please create an account again.";
      return;
    }

    pendingUser = result.data;
    activeVerifyToken = token;
    document.getElementById('newUsername').value = result.data.email || '';
    document.getElementById('newPassword').value = '';
    document.getElementById('confirmPassword').value = '';
    document.getElementById('credMsg').textContent = '';
    document.getElementById('credSuccess').textContent = '';
    document.getElementById('createCredBtn').disabled = false;
    updatePasswordRules();
    showScreen('credentialsBox');
  }).catch(function() {
    showLogin('');
    document.getElementById('loginMsg').textContent = "Unable to verify link with server. Please try again.";
  });
}

function getPasswordChecks(pw) {
  return {
    len: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    num: /[0-9]/.test(pw),
    spec: /[^A-Za-z0-9]/.test(pw)
  };
}

function updatePasswordRules() {
  var pw = document.getElementById('newPassword').value;
  var cpw = document.getElementById('confirmPassword').value;
  var checks = getPasswordChecks(pw);
  document.getElementById('ruleLen').className = checks.len ? 'valid' : '';
  document.getElementById('ruleUpper').className = checks.upper ? 'valid' : '';
  document.getElementById('ruleLower').className = checks.lower ? 'valid' : '';
  document.getElementById('ruleNum').className = checks.num ? 'valid' : '';
  document.getElementById('ruleSpec').className = checks.spec ? 'valid' : '';
  document.getElementById('ruleMatch').className = (pw.length > 0 && pw === cpw) ? 'valid' : '';
}

function doCompleteSignup() {
  if (!pendingUser || !activeVerifyToken) {
    showRegister();
    return;
  }

  var u = (pendingUser.email || document.getElementById('newUsername').value).trim().toLowerCase();
  var p = document.getElementById('newPassword').value;
  var cp = document.getElementById('confirmPassword').value;
  var msg = document.getElementById('credMsg');
  var okMsg = document.getElementById('credSuccess');
  var btn = document.getElementById('createCredBtn');
  msg.textContent = '';
  okMsg.textContent = '';

  if (!u) {
    msg.textContent = "Verified email is missing. Please create an account again.";
    return;
  }

  var checks = getPasswordChecks(p);
  if (!checks.len || !checks.upper || !checks.lower || !checks.num || !checks.spec) {
    msg.textContent = "Please meet all strong password requirements";
    return;
  }

  if (!cp || p !== cp) {
    msg.textContent = "Both passwords must match. Please retype password.";
    return;
  }

  btn.disabled = true;

  apiFetch('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: activeVerifyToken, password: p })
  }).then(function(result) {
    if (!result.ok || !result.data.success) {
      btn.disabled = false;
      msg.textContent = result.data.message || "Could not create account";
      return;
    }

    activeVerifyToken = null;
    pendingUser = null;

    if (window.history && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    document.getElementById('regName').value = '';
    document.getElementById('regMobile').value = '';
    document.getElementById('regEmail').value = '';
    document.getElementById('username').value = (result.data.user && result.data.user.email) || u;
    document.getElementById('password').value = '';

    okMsg.textContent = "✅ Account successfully created! Redirecting to Login...";
    setTimeout(function() {
      showLogin("Account successfully created! Please login.");
    }, 1500);
  }).catch(function() {
    btn.disabled = false;
    msg.textContent = "Unable to connect to server. Please try again.";
  });
}

function doLogin() {
  var u = document.getElementById('username').value.trim();
  var p = document.getElementById('password').value;
  var msg = document.getElementById('loginMsg');
  document.getElementById('loginSuccess').textContent = '';

  if (!u || !p) {
    msg.textContent = "Please enter username and password";
    return;
  }

  msg.textContent = "Signing in...";

  apiFetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: u, password: p })
  }).then(function(result) {
    if (result.ok && result.data.success) {
      msg.textContent = '';
      showScreen('dashBox');
      buildPacks();
    } else {
      msg.textContent = result.data.message || "Wrong username or password";
    }
  }).catch(function() {
    msg.textContent = "Unable to connect to server. Please try again.";
  });
}

function showPackList() {
  showScreen('packListBox');
  buildPacks();
}

function backToMaster() {
  showScreen('dashBox');
}

function buildPacks() {
  var grid = document.getElementById('packGrid');
  grid.innerHTML = '';

  for (var i = 1; i <= 19; i++) {
    var btn = document.createElement('button');
    btn.textContent = 'Pack ' + i;
    btn.onclick = (function(n) {
      return function() { openPack(n); };
    })(i);
    grid.appendChild(btn);
  }
}

function openPack(n) {
  showScreen('packDetailBox');

  document.getElementById('packTitle').textContent = 'Pack ' + n;
  document.getElementById('packV').textContent = (50 + n * 0.2).toFixed(1) + ' V';
  document.getElementById('packI').textContent = (10 + n * 0.5).toFixed(1) + ' A';
  document.getElementById('cellSection').style.display = '';
  document.getElementById('tempCard').style.display = 'none';

  var cellGrid = document.getElementById('cellGrid');
  cellGrid.innerHTML = '';

  for (var c = 1; c <= 16; c++) {
    var cell = document.createElement('div');
    cell.className = 'card';
    var v = (3.1 + ((n + c) % 5) * 0.05).toFixed(2);
    cell.innerHTML = '<span>Cell ' + c + '</span><b>' + v + ' V</b>';
    cellGrid.appendChild(cell);
  }
}

function backToDashboard() {
  showScreen('packListBox');
}

window.addEventListener('DOMContentLoaded', handleVerificationFromUrl);
