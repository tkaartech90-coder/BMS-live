// Configure your EmailJS credentials from https://dashboard.emailjs.com/
// Connect your Gmail / Google Workspace account as an Email Service in EmailJS,
// and create a template with variables: {{to_email}}, {{to_name}}, {{user_mobile}}, {{verify_link}}
var EMAILJS_CONFIG = {
  publicKey: 'VNbb1x_0I-Yvbp7Gs',
  serviceId: 'service_4s2b8qk',
  templateId: 'template_q6rrzj8'
};

var pendingUser = null;
var activeVerifyToken = null;

function isEmailJSConfigured() {
  return (
    EMAILJS_CONFIG.publicKey !== 'YOUR_EMAILJS_PUBLIC_KEY' &&
    EMAILJS_CONFIG.serviceId !== 'YOUR_EMAILJS_SERVICE_ID' &&
    EMAILJS_CONFIG.templateId !== 'YOUR_EMAILJS_TEMPLATE_ID'
  );
}

function generateToken() {
  if (window.crypto && window.crypto.randomUUID) {
    return window.crypto.randomUUID();
  }
  return 'tok_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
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

  var users = JSON.parse(localStorage.getItem('users') || '{}');
  for (var key in users) {
    if (users[key] && users[key].email && users[key].email.toLowerCase() === email.toLowerCase()) {
      msg.textContent = "An account with this email already exists";
      return;
    }
  }

  if (!isEmailJSConfigured()) {
    msg.textContent = "EmailJS is not configured yet. Add your Public Key, Service ID, and Template ID in script.js.";
    return;
  }

  if (typeof emailjs === 'undefined') {
    msg.textContent = "EmailJS SDK failed to load. Check your internet connection.";
    return;
  }

  var token = generateToken();
  var pendingMap = JSON.parse(localStorage.getItem('pendingVerifications') || '{}');
  pendingMap[token] = {
    name: name,
    mobile: mobile,
    email: email,
    createdAt: Date.now()
  };
  localStorage.setItem('pendingVerifications', JSON.stringify(pendingMap));

  var payload = btoa(unescape(encodeURIComponent(JSON.stringify({ name: name, mobile: mobile, email: email }))));
  var verifyLink = window.location.origin + window.location.pathname + '?verify=' + encodeURIComponent(token) + '&d=' + encodeURIComponent(payload);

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
}

function handleVerificationFromUrl() {
  var params = new URLSearchParams(window.location.search);
  var token = params.get('verify');
  if (!token) {
    return;
  }

  var usedTokens = JSON.parse(localStorage.getItem('usedVerifyTokens') || '{}');
  if (usedTokens[token]) {
    showLogin('');
    document.getElementById('loginMsg').textContent = "This verification link has already been used. Please login.";
    return;
  }

  var pendingMap = JSON.parse(localStorage.getItem('pendingVerifications') || '{}');
  var record = pendingMap[token];
  if (!record && params.get('d')) {
    try {
      record = JSON.parse(decodeURIComponent(escape(atob(params.get('d')))));
    } catch (e) {
      record = null;
    }
  }
  if (!record) {
    showLogin('');
    document.getElementById('loginMsg').textContent = "Invalid or expired verification link. Please create an account again.";
    return;
  }

  pendingUser = record;
  activeVerifyToken = token;
  document.getElementById('newUsername').value = record.email || '';
  document.getElementById('newPassword').value = '';
  document.getElementById('confirmPassword').value = '';
  document.getElementById('credMsg').textContent = '';
  document.getElementById('credSuccess').textContent = '';
  document.getElementById('createCredBtn').disabled = false;
  updatePasswordRules();
  showScreen('credentialsBox');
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
  if (!pendingUser) {
    showRegister();
    return;
  }

  var u = (pendingUser.email || document.getElementById('newUsername').value).trim().toLowerCase();
  var p = document.getElementById('newPassword').value;
  var cp = document.getElementById('confirmPassword').value;
  var msg = document.getElementById('credMsg');
  var okMsg = document.getElementById('credSuccess');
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

  var users = JSON.parse(localStorage.getItem('users') || '{}');
  if (users[u] || u === 'saravana12') {
    msg.textContent = "Username already exists";
    return;
  }

  users[u] = {
    name: pendingUser.name,
    mobile: pendingUser.mobile,
    email: pendingUser.email,
    password: p,
    verified: true
  };
  localStorage.setItem('users', JSON.stringify(users));

  if (activeVerifyToken) {
    var pendingMap = JSON.parse(localStorage.getItem('pendingVerifications') || '{}');
    delete pendingMap[activeVerifyToken];
    localStorage.setItem('pendingVerifications', JSON.stringify(pendingMap));

    var usedTokens = JSON.parse(localStorage.getItem('usedVerifyTokens') || '{}');
    usedTokens[activeVerifyToken] = true;
    localStorage.setItem('usedVerifyTokens', JSON.stringify(usedTokens));

    activeVerifyToken = null;
  }
  pendingUser = null;

  if (window.history && window.history.replaceState) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  document.getElementById('regName').value = '';
  document.getElementById('regMobile').value = '';
  document.getElementById('regEmail').value = '';
  document.getElementById('username').value = u;
  document.getElementById('password').value = '';
  document.getElementById('createCredBtn').disabled = true;

  okMsg.textContent = "✅ Account successfully created! Redirecting to Login...";
  setTimeout(function() {
    showLogin("Account successfully created! Please login.");
  }, 1500);
}

function doLogin() {
  var u = document.getElementById('username').value.trim();
  var p = document.getElementById('password').value;
  var msg = document.getElementById('loginMsg');
  document.getElementById('loginSuccess').textContent = '';

  var users = JSON.parse(localStorage.getItem('users') || '{}');
  var demoOk = (u === 'saravana12' && p === '1234');
  var stored = users[u] || users[u.toLowerCase()];
  var userOk = stored && (typeof stored === 'string' ? stored === p : stored.password === p);

  if (demoOk || userOk) {
    msg.textContent = '';
    showScreen('dashBox');
    buildPacks();
  } else {
    msg.textContent = "Wrong username or password";
  }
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
