(function () {
  'use strict';

  var STORAGE_API_BASE = 'eitss_api_base';
  var STORAGE_TOKEN = 'eitss_auth_token';

  function normalizeBaseUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    var trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    try {
      var u = new URL(trimmed);
      var isHttps = u.protocol === 'https:';
      var isLocalHttp = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
      if (!isHttps && !isLocalHttp) return '';
      return u.origin + u.pathname.replace(/\/+$/, '');
    } catch (e) {
      return '';
    }
  }

  function applyQueryParamOverride() {
    try {
      var params = new URLSearchParams(window.location.search || '');
      if (!params.has('api')) return;
      var val = (params.get('api') || '').trim();
      if (val === 'demo' || val === 'reset') {
        localStorage.removeItem(STORAGE_API_BASE);
        localStorage.removeItem(STORAGE_TOKEN);
        return;
      }
      var normalized = normalizeBaseUrl(val);
      if (normalized) {
        localStorage.setItem(STORAGE_API_BASE, normalized);
      }
    } catch (e) {}
  }

  applyQueryParamOverride();

  function getApiBase() {
    try {
      return normalizeBaseUrl(localStorage.getItem(STORAGE_API_BASE) || '');
    } catch (e) {
      return '';
    }
  }

  function setApiBase(url) {
    var previous = getApiBase();
    var normalized = normalizeBaseUrl(url);
    if (!normalized) return false;
    try {
      localStorage.setItem(STORAGE_API_BASE, normalized);
    } catch (e) {}
    if (normalized !== previous) clearToken();
    return true;
  }

  function clearApiBase() {
    try {
      localStorage.removeItem(STORAGE_API_BASE);
      localStorage.removeItem(STORAGE_TOKEN);
    } catch (e) {}
  }

  function getToken() {
    try {
      return localStorage.getItem(STORAGE_TOKEN) || '';
    } catch (e) {
      return '';
    }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(STORAGE_TOKEN, String(token));
      else localStorage.removeItem(STORAGE_TOKEN);
    } catch (e) {}
  }

  function clearToken() {
    try {
      localStorage.removeItem(STORAGE_TOKEN);
    } catch (e) {}
  }

  function isCrossOrigin() {
    var base = getApiBase();
    if (!base) return false;
    try {
      return new URL(base).origin !== window.location.origin;
    } catch (e) {
      return false;
    }
  }

  function apiUrl(path) {
    var p = String(path || '');
    var base = getApiBase();
    if (!base) return p;
    if (/^https?:\/\//i.test(p)) return p;
    return base + (p.charAt(0) === '/' ? p : '/' + p);
  }

  function streamUrl(path) {
    var url = apiUrl(path);
    var token = getToken();
    if (isCrossOrigin() && token) {
      url += (url.indexOf('?') === -1 ? '?' : '&') + 'token=' + encodeURIComponent(token);
    }
    return url;
  }

  function authHeaders(extra) {
    var h = Object.assign({}, extra || {});
    var token = getToken();
    if (isCrossOrigin() && token && !h.Authorization) {
      h.Authorization = 'Bearer ' + token;
    }
    return h;
  }

  // Transparently route relative /api/* fetch() calls through API_BASE & Bearer token
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var base = getApiBase();
      if (base && typeof input === 'string' && input.indexOf('/api/') === 0) {
        var nextUrl = apiUrl(input);
        var nextInit = Object.assign({}, init || {});
        if (isCrossOrigin()) {
          nextInit.headers = authHeaders(nextInit.headers);
        }
        return nativeFetch(nextUrl, nextInit);
      }
      return nativeFetch(input, init);
    };
  }

  window.EITSS_API = {
    getApiBase: getApiBase,
    setApiBase: setApiBase,
    clearApiBase: clearApiBase,
    getToken: getToken,
    setToken: setToken,
    clearToken: clearToken,
    isCrossOrigin: isCrossOrigin,
    apiUrl: apiUrl,
    streamUrl: streamUrl,
    authHeaders: authHeaders,
  };
})();
