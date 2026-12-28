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
var packsCache = [];
var activePackId = null;
var packFilter = 'all';
var autoRefreshEnabled = true;
var refreshTimer = null;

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
  var authIds = ['loginBox', 'registerBox', 'verifyEmailBox', 'credentialsBox'];
  var isAuth = authIds.indexOf(id) !== -1;

  document.getElementById('authWrap').classList.toggle('hidden', !isAuth);
  document.getElementById('dashShell').classList.toggle('hidden', isAuth);

  for (var i = 0; i < authIds.length; i++) {
    document.getElementById(authIds[i]).classList.add('hidden');
  }

  if (isAuth) {
    document.getElementById(id).classList.remove('hidden');
    stopTelemetryPolling();
    return;
  }

  document.getElementById('dashBox').classList.toggle('hidden', id !== 'dashBox' && id !== 'packListBox');
  document.getElementById('packDetailBox').classList.toggle('hidden', id !== 'packDetailBox');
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
      var user = result.data.user || {};
      document.getElementById('activeUserLabel').textContent = user.name || user.username || u;
      activePackId = null;
      showScreen('dashBox');
      refreshTelemetry();
      startTelemetryPolling();
    } else {
      msg.textContent = result.data.message || "Wrong username or password";
    }
  }).catch(function() {
    msg.textContent = "Unable to connect to server. Please try again.";
  });
}

function doLogout() {
  stopTelemetryPolling();
  activePackId = null;
  document.getElementById('password').value = '';
  showLogin('');
}

/* ---------- Live Telemetry & Dashboard ---------- */

function getPackStats(pack) {
  var nums = (pack.cells || []).map(function(v) { return parseFloat(v); });
  var minV = nums.length ? Math.min.apply(null, nums) : 0;
  var maxV = nums.length ? Math.max.apply(null, nums) : 0;
  var delta = maxV - minV;
  var tempVal = parseFloat(pack.temperature);
  var isWatch = delta >= 0.32 || tempVal >= 34.0;
  return {
    nums: nums,
    minV: minV,
    maxV: maxV,
    delta: delta,
    tempVal: tempVal,
    isWatch: isWatch
  };
}

function refreshTelemetry() {
  return Promise.all([
    apiFetch('/api/master'),
    apiFetch('/api/packs')
  ]).then(function(results) {
    var masterRes = results[0];
    var packsRes = results[1];

    if (masterRes.ok && masterRes.data) {
      document.getElementById('masterV').textContent = masterRes.data.voltage || '1020 V';
      document.getElementById('masterI').textContent = masterRes.data.current || '12.5 A';
      document.getElementById('masterTemp').textContent = masterRes.data.temperature || '32.5 °C';
    }

    if (packsRes.ok && Array.isArray(packsRes.data)) {
      packsCache = packsRes.data;
      updateMasterSpread();
      renderPackGrid();
      if (activePackId !== null) {
        renderPackDetail(activePackId);
      }
    }

    var now = new Date();
    document.getElementById('lastUpdated').textContent = 'Updated ' + now.toLocaleTimeString();
  }).catch(function() {
    // Keep existing cached values if a poll fails transiently
  });
}

function updateMasterSpread() {
  if (!packsCache.length) {
    return;
  }
  var maxSpread = 0;
  var watchCount = 0;
  for (var i = 0; i < packsCache.length; i++) {
    var st = getPackStats(packsCache[i]);
    if (st.delta > maxSpread) {
      maxSpread = st.delta;
    }
    if (st.isWatch) {
      watchCount++;
    }
  }
  document.getElementById('masterSpread').textContent = maxSpread.toFixed(2) + ' V';
  document.getElementById('activePackCount').textContent = packsCache.length + ' / 19 Packs Online';

  var badge = document.getElementById('masterHealthBadge');
  if (watchCount > 0) {
    badge.textContent = watchCount + ' Pack(s) on Watch';
    badge.style.color = '#fbbf24';
    badge.style.borderColor = 'rgba(245, 158, 11, 0.4)';
    badge.style.background = 'rgba(245, 158, 11, 0.14)';
  } else {
    badge.textContent = 'All 19 Packs Nominal';
    badge.style.color = '#34d399';
    badge.style.borderColor = 'rgba(16, 185, 129, 0.35)';
    badge.style.background = 'rgba(16, 185, 129, 0.16)';
  }
}

function setPackFilter(mode) {
  packFilter = mode;
  document.getElementById('filterAll').classList.toggle('active', mode === 'all');
  document.getElementById('filterAlert').classList.toggle('active', mode === 'watch');
  renderPackGrid();
}

function renderPackGrid() {
  var grid = document.getElementById('packGrid');
  var query = (document.getElementById('packSearch').value || '').trim().toLowerCase();
  grid.innerHTML = '';

  var watchTotal = 0;
  for (var k = 0; k < packsCache.length; k++) {
    if (getPackStats(packsCache[k]).isWatch) {
      watchTotal++;
    }
  }
  document.getElementById('filterAlert').textContent = 'Watch (' + watchTotal + ')';

  for (var i = 0; i < packsCache.length; i++) {
    var pack = packsCache[i];
    var st = getPackStats(pack);

    if (packFilter === 'watch' && !st.isWatch) {
      continue;
    }
    if (query && ('pack ' + pack.id).indexOf(query) === -1 && String(pack.id).indexOf(query) === -1) {
      continue;
    }

    var vNum = parseFloat(pack.voltage) || 51.2;
    var pct = Math.max(15, Math.min(100, ((vNum - 46) / 10) * 100));

    var card = document.createElement('button');
    card.className = 'pack-card';
    card.onclick = (function(n) {
      return function() { openPack(n); };
    })(pack.id);

    card.innerHTML =
      '<div class="pack-card-top">' +
        '<span class="pack-name">Pack ' + pack.id + '</span>' +
        '<span class="status-badge ' + (st.isWatch ? 'watch' : 'nominal') + '">' +
          (st.isWatch ? 'Watch' : 'Nominal') +
        '</span>' +
      '</div>' +
      '<div class="pack-metrics">' +
        '<div class="pack-metric"><span>Volt</span><b>' + pack.voltage + '</b></div>' +
        '<div class="pack-metric"><span>Curr</span><b>' + pack.current + '</b></div>' +
        '<div class="pack-metric"><span>Temp</span><b>' + pack.temperature + '</b></div>' +
      '</div>' +
      '<div class="pack-bar-track"><div class="pack-bar-fill" style="width:' + pct.toFixed(0) + '%"></div></div>' +
      '<div class="pack-card-foot">' +
        '<span>Min ' + st.minV.toFixed(2) + 'V</span>' +
        '<span>Δ ' + st.delta.toFixed(2) + 'V</span>' +
        '<span>Max ' + st.maxV.toFixed(2) + 'V</span>' +
      '</div>';

    grid.appendChild(card);
  }

  if (!grid.children.length) {
    var empty = document.createElement('p');
    empty.className = 'section-sub';
    empty.textContent = 'No packs match this filter.';
    grid.appendChild(empty);
  }
}

function showPackList() {
  activePackId = null;
  showScreen('dashBox');
}

function backToMaster() {
  activePackId = null;
  showScreen('dashBox');
}

function backToDashboard() {
  activePackId = null;
  showScreen('dashBox');
}

function openPack(n) {
  activePackId = n;
  showScreen('packDetailBox');
  renderPackDetail(n);
}

function stepPack(delta) {
  if (activePackId === null) {
    return;
  }
  var next = activePackId + delta;
  if (next < 1) next = 19;
  if (next > 19) next = 1;
  openPack(next);
}

function renderPackDetail(n) {
  var pack = null;
  for (var i = 0; i < packsCache.length; i++) {
    if (packsCache[i].id === n) {
      pack = packsCache[i];
      break;
    }
  }
  if (!pack) {
    return;
  }

  var st = getPackStats(pack);
  document.getElementById('packTitle').textContent = 'Pack ' + n;
  document.getElementById('packV').textContent = pack.voltage;
  document.getElementById('packI').textContent = pack.current;
  document.getElementById('temp').textContent = pack.temperature;
  document.getElementById('packDelta').textContent = st.delta.toFixed(2) + ' V';
  document.getElementById('packMinMax').textContent =
    'Min ' + st.minV.toFixed(2) + ' V · Max ' + st.maxV.toFixed(2) + ' V';

  var badge = document.getElementById('packStatusBadge');
  badge.className = 'status-badge ' + (st.isWatch ? 'watch' : 'nominal');
  badge.textContent = st.isWatch ? 'Watch' : 'Nominal';

  var cellGrid = document.getElementById('cellGrid');
  cellGrid.innerHTML = '';

  for (var c = 0; c < pack.cells.length; c++) {
    var val = parseFloat(pack.cells[c]);
    var isMin = Math.abs(val - st.minV) < 0.001;
    var isMax = Math.abs(val - st.maxV) < 0.001;
    var pct = Math.max(10, Math.min(100, ((val - 2.8) / 0.8) * 100));

    var cell = document.createElement('div');
    cell.className = 'cell-card' + (isMin ? ' cell-min' : isMax ? ' cell-max' : '');
    var tag = isMin
      ? '<span class="cell-tag min">MIN</span>'
      : isMax
        ? '<span class="cell-tag max">MAX</span>'
        : '';

    cell.innerHTML =
      '<div class="cell-top"><span>Cell ' + (c + 1) + '</span>' + tag + '</div>' +
      '<div class="cell-voltage">' + val.toFixed(2) + ' V</div>' +
      '<div class="pack-bar-track"><div class="pack-bar-fill" style="width:' + pct.toFixed(0) + '%"></div></div>';

    cellGrid.appendChild(cell);
  }
}

function toggleAutoRefresh() {
  autoRefreshEnabled = !autoRefreshEnabled;
  var btn = document.getElementById('autoRefreshBtn');
  btn.textContent = autoRefreshEnabled ? 'Auto: ON' : 'Auto: OFF';
  btn.classList.toggle('active', autoRefreshEnabled);
  if (autoRefreshEnabled) {
    startTelemetryPolling();
  } else {
    stopTelemetryPolling();
  }
}

function startTelemetryPolling() {
  stopTelemetryPolling();
  var btn = document.getElementById('autoRefreshBtn');
  btn.classList.toggle('active', autoRefreshEnabled);
  if (!autoRefreshEnabled) {
    return;
  }
  refreshTimer = setInterval(refreshTelemetry, 3000);
}

function stopTelemetryPolling() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

window.addEventListener('DOMContentLoaded', handleVerificationFromUrl);
