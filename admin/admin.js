/* BitkoinAz admin panel. Static page: all changes go to GitHub through the Contents API. */
(function () {
  "use strict";

  var OWNER = "bitkoinaz";
  var REPO = "bitkoinaz.github.io";
  var BRANCH = "main";
  var API = "https://api.github.com/repos/" + OWNER + "/" + REPO;
  var TOKEN_KEY = "bitkoinaz-admin-token";
  var TABS = ["cards", "texts", "blog", "appearance", "stats"];
  var TOPICS = { saxlama: "Saxlama", tehlukesizlik: "Təhlükəsizlik", baslangic: "Başlanğıc" };
  var EM_DASH = "\u2014";

  var state = {
    token: "",
    demo: false,
    canPush: false,
    links: null,
    posts: null,
    linksSha: "",
    postsSha: "",
    linksOriginal: "",
    postsOriginal: "",
    tab: "cards",
    selectedCard: 0,
    selectedSocial: 0,
    selectedPost: 0,
    previewLang: "az",
    bannerLang: "az",
    pendingIcons: [],
    saving: false
  };

  // ---------- helpers ----------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function normId(id) { return String(id || "").trim().toLowerCase(); }
  function slugify(text) {
    var map = { "ə": "e", "ı": "i", "ö": "o", "ü": "u", "ş": "s", "ç": "c", "ğ": "g", "İ": "i" };
    return String(text || "").toLowerCase().replace(/[əıöüşçğİ]/g, function (c) { return map[c] || c; })
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  var RESERVED_SLUGS = {
    admin: true, blog: true, assets: true, icons: true, scripts: true,
    ".github": true, ".git": true, index: true,
    "robots.txt": true, "sitemap.xml": true,
    "favicon.ico": true, "favicon.png": true, "apple-touch-icon.png": true
  };
  function rawOfferSlug(raw) {
    return String(raw || "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  }
  function cleanOfferSlug(raw) {
    var s = rawOfferSlug(raw);
    if (!s || !/^[a-z0-9_-]+$/.test(s) || RESERVED_SLUGS[s]) return "";
    return s;
  }
  function detailsSlugError(ex, index) {
    if (!ex || !ex.details || !ex.details.enabled) return "";
    var raw = rawOfferSlug(ex.details.slug);
    if (!raw) return "Укажите ссылку страницы (например, /15bonus).";
    if (!/^[a-z0-9_-]+$/.test(raw)) return "Допустимы только латинские буквы, цифры, дефис (-) и подчёркивание (_).";
    if (RESERVED_SLUGS[raw]) return "Адрес «/" + raw + "» зарезервирован. Выберите другое название.";
    var list = (state.links && state.links.exchanges) || [];
    for (var j = 0; j < list.length; j++) {
      if (j === index) continue;
      var other = list[j];
      if (other && other.details && other.details.enabled && rawOfferSlug(other.details.slug) === raw) {
        return "Адрес «/" + raw + "» уже занят карточкой «" + (other.name || (j + 1)) + "».";
      }
    }
    return "";
  }
  function safeUrl(url) {
    var raw = String(url || "").trim();
    try {
      var parsed = new URL(raw);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
      return raw;
    } catch (err) { return ""; }
  }
  function safeIcon(path) {
    var raw = String(path || "").trim();
    if (!/^icons\/[a-z0-9][a-z0-9._-]*\.(svg|png|webp)$/i.test(raw)) return "";
    return raw;
  }
  function iconSrc(path) {
    var raw = String(path || "").trim();
    for (var i = 0; i < state.pendingIcons.length; i++) {
      if (state.pendingIcons[i].path === raw) return state.pendingIcons[i].dataUrl;
    }
    var ok = safeIcon(raw);
    return ok ? "../" + ok : "";
  }
  function pair(value) {
    if (value && typeof value === "object") return { az: String(value.az == null ? "" : value.az), en: String(value.en == null ? "" : value.en) };
    var s = value == null ? "" : String(value);
    return { az: s, en: s };
  }
  function t(value, lang) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      var chosen = value[lang];
      if (chosen == null || chosen === "") chosen = value.az;
      if (chosen == null || chosen === "") chosen = value.en;
      return chosen == null ? "" : String(chosen);
    }
    return String(value);
  }
  function getPath(obj, path) {
    return path.split(".").reduce(function (acc, key) { return acc == null ? undefined : acc[key]; }, obj);
  }
  function setPath(obj, path, value) {
    var keys = path.split(".");
    var cur = obj;
    for (var i = 0; i < keys.length - 1; i++) {
      var k = keys[i];
      var nextIsIndex = /^\d+$/.test(keys[i + 1]);
      if (cur[k] == null || typeof cur[k] !== "object") cur[k] = nextIsIndex ? [] : {};
      cur = cur[k];
    }
    cur[keys[keys.length - 1]] = value;
  }
  function toast(msg) {
    var el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.hidden = true; }, 2600);
  }
  function setStatus(sel, msg, kind) {
    var el = $(sel);
    el.textContent = msg || "";
    el.className = "status" + (sel === "#save-status" ? " save-status" : "") + (kind ? " is-" + kind : "");
  }

  // UTF-8 safe base64 for the GitHub Contents API
  function bytesToBase64(bytes) {
    var binary = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  function utf8ToBase64(str) { return bytesToBase64(new TextEncoder().encode(str)); }
  function base64ToUtf8(b64) {
    var binary = atob(String(b64 || "").replace(/\s/g, ""));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  // ---------- data normalization ----------
  function normalizeOfferLinks(value) {
    if (!Array.isArray(value)) return [];
    var out = [];
    value.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      out.push({
        label: item.label == null ? "" : String(item.label),
        url: item.url == null ? "" : String(item.url)
      });
    });
    return out;
  }
  function cleanOfferLinks(value) {
    return normalizeOfferLinks(value).map(function (item) {
      return { label: item.label.trim(), url: item.url.trim() };
    }).filter(function (item) {
      return item.label || item.url;
    });
  }
  function offerLinkUrlError(url) {
    var raw = String(url || "").trim();
    if (!raw) return "";
    return safeUrl(raw) ? "" : "Ссылка должна начинаться с https:// или http://";
  }

  function normalizeLinks(data) {
    data = data && typeof data === "object" ? data : {};
    ["title", "subtitle", "footer", "follow", "claim"].forEach(function (k) { data[k] = pair(data[k]); });
    if (!Array.isArray(data.exchanges)) data.exchanges = [];
    data.exchanges.forEach(function (ex) {
      ex.bonus = pair(ex.bonus);
      ex.highlight = pair(ex.highlight);
      ex.badge = pair(ex.badge);
      if (typeof ex.enabled !== "boolean") ex.enabled = ex.enabled !== false;
      if (ex.details && typeof ex.details === "object") {
        var rawLinks = ex.details.links;
        ex.details = {
          enabled: ex.details.enabled === true,
          slug: ex.details.slug == null ? "" : String(ex.details.slug),
          amount: ex.details.amount == null ? "" : String(ex.details.amount),
          payout: ex.details.payout == null ? "" : String(ex.details.payout),
          expires: ex.details.expires == null ? "" : String(ex.details.expires),
          about: ex.details.about == null ? "" : String(ex.details.about)
        };
        var normLinks = normalizeOfferLinks(rawLinks);
        if (normLinks.length) ex.details.links = normLinks;
      } else {
        delete ex.details;
      }
    });
    if (!Array.isArray(data.socials)) data.socials = [];
    data.socials.forEach(function (s) { s.name = pair(s.name); });
    var s = data.settings && typeof data.settings === "object" ? data.settings : {};
    var b = s.banner && typeof s.banner === "object" ? s.banner : {};
    data.settings = s;
    s.blogPulse = s.blogPulse !== false;
    s.offersAboveBlog = s.offersAboveBlog !== false;
    s.banner = b;
    b.enabled = b.enabled === true;
    b.text = pair(b.text);
    b.cta = pair(b.cta);
    b.url = b.url == null ? "" : String(b.url);
    return data;
  }
  function normalizePosts(data) {
    data = data && typeof data === "object" ? data : {};
    if (!Array.isArray(data.posts)) data.posts = [];
    data.posts.forEach(function (p) {
      if (!Array.isArray(p.summary)) p.summary = p.summary ? [String(p.summary)] : [];
      if (!Array.isArray(p.learn)) p.learn = [];
      if (!Array.isArray(p.chapters)) p.chapters = [];
      if (!Array.isArray(p.related)) p.related = [];
    });
    return data;
  }
  function serialize(obj) { return JSON.stringify(obj, null, 2) + "\n"; }
  function linksDirty() { return state.links && serialize(state.links) !== state.linksOriginal; }
  function postsDirty() { return state.posts && serialize(state.posts) !== state.postsOriginal; }
  function isDirty() { return !!(linksDirty() || postsDirty() || state.pendingIcons.length); }

  // ---------- GitHub API ----------
  function ghFetch(url, options) {
    options = options || {};
    var headers = {
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (state.token) headers.Authorization = "Bearer " + state.token;
    if (options.body) headers["Content-Type"] = "application/json";
    return fetch(url, { method: options.method || "GET", headers: headers, body: options.body, cache: "no-store" });
  }
  function ghError(res, what) {
    if (res.status === 401) return "Ключ доступа неверный или срок его действия истёк.";
    if (res.status === 403) return "GitHub отказал в доступе. Проверьте, что у ключа есть право Contents: Read and write для этого репозитория.";
    if (res.status === 404) return "Не найдено: " + what + ". Проверьте, что ключ выдан именно для репозитория bitkoinaz/bitkoinaz.github.io.";
    if (res.status === 409 || res.status === 422) return "Файл на GitHub изменился после загрузки. Нажмите «Загрузить заново» и повторите правку.";
    return "Ошибка GitHub (" + res.status + ") при работе с " + what + ".";
  }
  function checkRepoAccess() {
    return ghFetch(API).then(function (res) {
      if (!res.ok) throw new Error(ghError(res, "репозиторий"));
      return res.json();
    }).then(function (info) {
      var perms = info && info.permissions ? info.permissions : {};
      return !!(perms.push || perms.maintain || perms.admin);
    });
  }
  function readFile(path) {
    if (state.demo) {
      return fetch("../" + path, { cache: "no-store" }).then(function (res) {
        if (!res.ok) throw new Error("Не удалось загрузить " + path);
        return res.text();
      }).then(function (text) { return { text: text, sha: "" }; });
    }
    return ghFetch(API + "/contents/" + path + "?ref=" + BRANCH).then(function (res) {
      if (!res.ok) throw new Error(ghError(res, path));
      return res.json();
    }).then(function (info) {
      if (info.content) return { text: base64ToUtf8(info.content), sha: info.sha };
      // Large files come without inline content.
      return ghFetch(info.download_url).then(function (r) { return r.text(); }).then(function (text) { return { text: text, sha: info.sha }; });
    });
  }
  function getSha(path) {
    return ghFetch(API + "/contents/" + path + "?ref=" + BRANCH).then(function (res) {
      if (res.status === 404) return "";
      if (!res.ok) throw new Error(ghError(res, path));
      return res.json().then(function (info) { return info.sha || ""; });
    });
  }
  function writeFile(path, base64Content, sha, message) {
    var body = { message: message, content: base64Content, branch: BRANCH };
    if (sha) body.sha = sha;
    return ghFetch(API + "/contents/" + path, { method: "PUT", body: JSON.stringify(body) }).then(function (res) {
      if (!res.ok) throw new Error(ghError(res, path));
      return res.json();
    }).then(function (info) { return info.content && info.content.sha ? info.content.sha : ""; });
  }

  // ---------- token storage ----------
  function loadStoredToken() {
    try { var s = sessionStorage.getItem(TOKEN_KEY); if (s) return s; } catch (e) {}
    try { var l = localStorage.getItem(TOKEN_KEY); if (l) return l; } catch (e2) {}
    return "";
  }
  function storeToken(token, remember) {
    clearStoredToken();
    try {
      if (remember) localStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.setItem(TOKEN_KEY, token);
    } catch (e) {}
  }
  function clearStoredToken() {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
    try { localStorage.removeItem(TOKEN_KEY); } catch (e2) {}
  }

  // ---------- screens ----------
  function showLogin() {
    $("#login-screen").hidden = false;
    $("#app-screen").hidden = true;
  }
  function showApp() {
    $("#login-screen").hidden = true;
    $("#app-screen").hidden = false;
    var pill = $("#mode-pill");
    pill.textContent = state.demo ? "Демо-режим" : "Вход выполнен";
    pill.classList.toggle("is-demo", state.demo);
    $("#demo-banner").hidden = !state.demo;
    $("#save-btn").disabled = state.demo;
    $("#save-btn").title = state.demo ? "В демо-режиме сохранение недоступно" : "";
  }

  function loadAll() {
    return Promise.all([readFile("links.json"), readFile("blog/posts.json")]).then(function (res) {
      state.links = normalizeLinks(JSON.parse(res[0].text));
      state.posts = normalizePosts(JSON.parse(res[1].text));
      state.linksSha = res[0].sha;
      state.postsSha = res[1].sha;
      state.linksOriginal = serialize(state.links);
      state.postsOriginal = serialize(state.posts);
      state.pendingIcons = [];
      state.selectedCard = 0;
      state.selectedSocial = 0;
      state.selectedPost = 0;
    });
  }

  function enterDemo() {
    state.demo = true;
    state.token = "";
    state.canPush = false;
    setStatus("#login-status", "Загружаю данные сайта...", "info");
    return loadAll().then(function () {
      setStatus("#login-status", "");
      showApp();
      renderAll();
    }).catch(function (err) {
      setStatus("#login-status", err.message || "Не удалось загрузить данные.", "error");
      showLogin();
    });
  }

  function enterWithToken(token, remember, silent) {
    state.demo = false;
    state.token = token;
    setStatus("#login-status", "Проверяю ключ доступа...", "info");
    return checkRepoAccess().then(function (canPush) {
      if (!canPush) throw new Error("У этого ключа нет права записи в репозиторий bitkoinaz/bitkoinaz.github.io. Нужно право Contents: Read and write.");
      state.canPush = true;
      storeToken(token, remember);
      return loadAll();
    }).then(function () {
      setStatus("#login-status", "");
      showApp();
      renderAll();
    }).catch(function (err) {
      state.token = "";
      if (silent) clearStoredToken();
      setStatus("#login-status", err.message || "Не удалось войти.", "error");
      showLogin();
    });
  }

  function logout() {
    if (isDirty() && !state.demo && !confirm("Есть несохранённые изменения. Выйти без сохранения?")) return;
    clearStoredToken();
    state.token = "";
    state.demo = false;
    state.links = null;
    state.posts = null;
    state.pendingIcons = [];
    $("#token-input").value = "";
    if (location.search) history.replaceState(null, "", location.pathname);
    showLogin();
  }

  // ---------- tabs ----------
  function setTab(tab, updateUrl) {
    if (TABS.indexOf(tab) === -1) tab = "cards";
    state.tab = tab;
    $all(".tab").forEach(function (b) { b.classList.toggle("is-active", b.getAttribute("data-tab") === tab); });
    TABS.forEach(function (name) { $("#panel-" + name).hidden = name !== tab; });
    if (updateUrl) {
      try {
        var url = new URL(location.href);
        url.searchParams.set("tab", tab);
        history.replaceState(null, "", url.pathname + "?" + url.searchParams.toString());
      } catch (e) {}
    }
  }

  function renderAll() {
    renderCards();
    renderTexts();
    renderBlog();
    renderAppearance();
    renderStats();
    setTab(state.tab, false);
    updateSaveState();
  }

  function updateSaveState() {
    var el = $("#save-state");
    var parts = [];
    if (linksDirty()) parts.push("настройки сайта");
    if (postsDirty()) parts.push("статьи блога");
    if (state.pendingIcons.length) parts.push("новые картинки: " + state.pendingIcons.length);
    if (parts.length) {
      el.textContent = "Есть несохранённые изменения: " + parts.join(", ");
      el.classList.add("is-dirty");
    } else {
      el.textContent = state.demo ? "Демо-режим: сохранение недоступно" : "Изменений нет";
      el.classList.remove("is-dirty");
    }
    $("#discard-btn").disabled = !parts.length;
    $("#save-btn").disabled = state.demo || !parts.length || state.saving;
  }

  // ---------- field builders ----------
  function inputField(label, path, value, opts) {
    opts = opts || {};
    return '<label class="field"><span>' + label + '</span><input type="' + (opts.type || "text") + '" data-path="' + esc(path) + '" value="' + esc(value) + '"' +
      (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : "") + (opts.list ? ' list="' + opts.list + '"' : "") + '></label>';
  }
  function textareaField(label, path, value, opts) {
    opts = opts || {};
    return '<label class="field"><span>' + label + '</span><textarea data-path="' + esc(path) + '"' + (opts.lines ? ' data-lines="1"' : "") +
      (opts.rows ? ' rows="' + opts.rows + '"' : "") + (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : "") + ">" + esc(value) + "</textarea></label>";
  }
  function pairFields(label, path, value, textarea) {
    var p = pair(value);
    var fn = textarea ? textareaField : inputField;
    return '<div class="grid-2">' + fn(label + '<span class="lang-tag">AZ</span>', path + ".az", p.az) + fn(label + '<span class="lang-tag">EN</span>', path + ".en", p.en) + "</div>";
  }
  function langSeg(kind, current) {
    return '<div class="seg" data-lang-seg="' + kind + '"><button type="button" data-lang="az"' + (current === "az" ? ' class="is-active"' : "") + '>AZ</button><button type="button" data-lang="en"' + (current === "en" ? ' class="is-active"' : "") + ">EN</button></div>";
  }

  // ---------- offer card preview (same markup as the homepage) ----------
  var BINANCE_MARK = '<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="#1E2329" d="M20 5 L25 10 L20 15 L15 10 Z M10 15 L15 20 L10 25 L5 20 Z M20 15 L25 20 L20 25 L15 20 Z M30 15 L35 20 L30 25 L25 20 Z M20 25 L25 30 L20 35 L15 30 Z"/></svg>';
  var BRANDS = {
    bybit: { bg: "#F7A600", fg: "#1a1203", text: "B" },
    binance: { bg: "#F0B90B", mark: BINANCE_MARK },
    mexc: { bg: "#2D7DF6", fg: "#ffffff", text: "M" },
    bitget: { bg: "#00F0FF", fg: "#062023", text: "B" },
    okx: { bg: "#000000", fg: "#ffffff", text: "OKX", word: true }
  };
  var PALETTE = [["#8B5CF6", "#ffffff"], ["#F43F5E", "#ffffff"], ["#F59E0B", "#1a1203"], ["#14B8A6", "#04221e"], ["#60A5FA", "#041225"]];
  function fallbackStyle(id, name) {
    var brand = BRANDS[normId(id)];
    if (brand && brand.text) return { text: brand.text, bg: brand.bg, fg: brand.fg, word: !!brand.word };
    if (brand && brand.bg) return { text: "B", bg: brand.bg, fg: "#1E2329" };
    var label = String(name || "?").trim();
    var letter = label ? Array.from(label)[0].toUpperCase() : "?";
    var hash = 0;
    for (var i = 0; i < label.length; i++) hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
    var p = PALETTE[hash % PALETTE.length];
    return { text: letter, bg: p[0], fg: p[1] };
  }
  function logoHtml(id, name, icon) {
    var src = iconSrc(icon);
    var style = fallbackStyle(id, name);
    if (!src) {
      var brand = BRANDS[normId(id)];
      if (brand && brand.mark) return '<div class="logo" style="background:' + brand.bg + '">' + brand.mark + "</div>";
      return '<div class="logo logo-letter' + (style.word ? " logo-word" : "") + '" style="background:' + style.bg + ";color:" + style.fg + '">' + esc(style.text) + "</div>";
    }
    return '<div class="logo has-icon"><img src="' + esc(src) + '" alt="" onerror="this.parentNode.textContent=\'' + esc(style.text) + '\'"></div>';
  }
  function bonusHtml(bonus, highlight) {
    var text = String(bonus || "");
    var needle = String(highlight || "");
    if (!needle) return esc(text);
    var at = text.indexOf(needle);
    if (at < 0) return esc(text);
    return esc(text.slice(0, at)) + '<span class="hi">' + esc(needle) + "</span>" + esc(text.slice(at + needle.length));
  }

  var COUNTDOWN_CLOCK = '<svg class="offer-countdown-icon" width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M8 4.4v3.9l2.6 1.7"/></svg>';
  function countdownState(expires) {
    var raw = String(expires || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    var parts = raw.split("-");
    var y = Number(parts[0]);
    var m = Number(parts[1]);
    var d = Number(parts[2]);
    var exp = new Date(y, m - 1, d);
    if (exp.getFullYear() !== y || exp.getMonth() !== m - 1 || exp.getDate() !== d) return null;
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((exp - today) / 86400000);
  }
  function countdownLabel(diff, language) {
    if (diff > 3) return language === "en" ? diff + " days left" : diff + " gün qaldı";
    if (diff >= 1) return language === "en" ? "Last " + diff + " days" : "Son " + diff + " gün";
    if (diff === 0) return language === "en" ? "Last day" : "Son gün";
    return language === "en" ? "Ended" : "Bitib";
  }
  function countdownClass(diff) {
    if (diff > 3) return "offer-countdown";
    if (diff >= 0) return "offer-countdown is-urgent";
    return "offer-countdown is-expired";
  }
  function countdownHtml(item, language) {
    if (!(item && item.details && item.details.enabled === true)) return "";
    var diff = countdownState(item.details.expires);
    if (diff == null) return "";
    return '<span class="' + countdownClass(diff) + '">' + COUNTDOWN_CLOCK + "<span>" + esc(countdownLabel(diff, language)) + "</span></span>";
  }

  function offerCardPreview(item, lang, featured, claim) {
    var name = t(item.name, lang);
    var highlight = t(item.highlight, lang).trim();
    var badge = t(item.badge, lang).trim();
    var off = item.enabled === false;
    var html = '<div class="pv"><article class="offer-card' + (featured ? " is-featured" : "") + (off ? " is-off" : "") + '">';
    if (off) html += '<span class="tag tag-off pv-off-label">Скрыта</span>';
    html += '<div class="offer-visual">' + logoHtml(item.id, name, item.icon);
    var countdown = countdownHtml(item, lang);
    if (countdown) {
      html += '<div class="offer-visual-right">';
      if (highlight) html += '<span class="offer-highlight">' + esc(highlight) + "</span>";
      html += countdown;
      html += "</div>";
    } else if (highlight) {
      html += '<span class="offer-highlight">' + esc(highlight) + "</span>";
    }
    html += "</div>";
    html += '<div class="offer-body"><div class="name-line"><h3>' + esc(name) + "</h3>" + (badge ? '<span class="chip">' + esc(badge) + "</span>" : "") + "</div>";
    html += '<p class="bonus">' + bonusHtml(t(item.bonus, lang), highlight) + "</p>";
    var hasDetails = !!(item.details && item.details.enabled && cleanOfferSlug(item.details.slug));
    if (hasDetails) {
      html += '<div class="offer-actions"><span class="claim claim-lg">' + esc(claim || (lang === "az" ? "Al" : "Claim")) + ' ›</span><span class="details-btn">Ətraflı</span></div>';
    } else {
      html += '<span class="claim claim-lg">' + esc(claim || (lang === "az" ? "Al" : "Claim")) + " ›</span>";
    }
    return html + "</div></article></div>";
  }

  // ---------- Cards tab ----------
  function thumbHtml(item) {
    var src = iconSrc(item.icon);
    if (src) return '<span class="thumb"><img src="' + esc(src) + '" alt=""></span>';
    var st = fallbackStyle(item.id, item.name);
    return '<span class="thumb" style="background:' + st.bg + ";color:" + st.fg + '">' + esc(st.text) + "</span>";
  }
  function renderCards() {
    var list = state.links.exchanges;
    if (state.selectedCard >= list.length) state.selectedCard = Math.max(0, list.length - 1);
    var featuredId = normId(state.links.featured);
    var html = '<div class="panel-head"><div><h2>Карточки бирж</h2><p>Блок «BitkoinAz istifadəçiləri üçün eksklüziv təkliflər» на главной странице. Выключенная карточка не удаляется, её можно включить снова.</p></div>' +
      '<button type="button" class="btn btn-gold" data-action="add-card">+ Добавить карточку</button></div>';
    html += '<div class="split"><div class="glass card"><h3 style="margin-bottom:10px">Все карточки: ' + list.length + '</h3><div class="list">';
    list.forEach(function (ex, i) {
      var featured = featuredId && normId(ex.id) === featuredId;
      html += '<div class="list-item' + (i === state.selectedCard ? " is-selected" : "") + (ex.enabled === false ? " is-off" : "") + (featured ? " is-featured" : "") + '" data-action="select-card" data-index="' + i + '">' +
        thumbHtml(ex) +
        '<div><div class="list-name">' + esc(ex.name || "Без названия") + '</div><div class="list-meta">' +
        (featured ? '<span class="tag tag-gold">Главная</span>' : "") +
        (ex.enabled === false ? '<span class="tag tag-off">Скрыта</span>' : '<span class="tag tag-on">Показана</span>') +
        "</div></div>" +
        '<div class="order-btns"><button type="button" class="btn btn-icon" data-action="card-up" data-index="' + i + '" title="Выше"' + (i === 0 ? " disabled" : "") + '>↑</button>' +
        '<button type="button" class="btn btn-icon" data-action="card-down" data-index="' + i + '" title="Ниже"' + (i === list.length - 1 ? " disabled" : "") + ">↓</button></div></div>";
    });
    if (!list.length) html += '<p class="muted">Карточек пока нет.</p>';
    html += "</div></div>";
    html += '<div class="glass card editor" id="card-editor">' + cardEditorHtml() + "</div></div>";
    $("#panel-cards").innerHTML = html;
  }
  function cardPreviewForSelected() {
    var ex = state.links.exchanges[state.selectedCard];
    if (!ex) return "";
    var featured = normId(state.links.featured) && normId(ex.id) === normId(state.links.featured);
    return offerCardPreview(ex, state.previewLang, !!featured, t(state.links.claim, state.previewLang));
  }
  function cardEditorHtml() {
    var list = state.links.exchanges;
    var i = state.selectedCard;
    var ex = list[i];
    if (!ex) return '<p class="muted">Выберите карточку слева или добавьте новую.</p>';
    var featured = normId(state.links.featured) && normId(ex.id) === normId(state.links.featured);
    var base = "exchanges." + i;
    var preview = '<div class="preview-box editor-preview"><div class="preview-head"><span class="field-label">Предпросмотр карточки</span>' + langSeg("card", state.previewLang) + "</div>" +
      '<div class="preview-card-wrap" id="card-preview">' + cardPreviewForSelected() + "</div>" +
      '<p class="preview-note">Так карточка выглядит на главной странице сайта.</p></div>';
    var html = '<div class="editor-head"><h3>Карточка: ' + esc(ex.name || "Без названия") + '</h3><div class="row-actions">' +
      '<button type="button" class="btn btn-sm' + (featured ? " btn-gold" : "") + '" data-action="card-feature" data-index="' + i + '">' + (featured ? "★ Главная карточка" : "Сделать главной") + "</button>" +
      '<button type="button" class="btn btn-sm btn-danger" data-action="card-delete" data-index="' + i + '">Удалить</button></div></div>';
    html += '<div class="editor-cols"><div class="editor-fields">';
    html += '<div class="subcard"><label class="switch"><input type="checkbox" data-path="' + base + '.enabled" data-bool="1"' + (ex.enabled !== false ? " checked" : "") + '><span class="track"></span>' +
      '<span class="switch-text"><strong>Показывать на сайте</strong><span>Выключите, чтобы временно скрыть карточку, не удаляя её.</span></span></label></div>';
    html += '<div class="grid-2">' + inputField("Название биржи", base + ".name", ex.name || "") + inputField("Код для статистики (латиницей)", base + ".id", ex.id || "", { placeholder: "binance" }) + "</div>";
    html += inputField("Ссылка (реферальная)", base + ".url", ex.url || "", { type: "url", placeholder: "https://" });
    html += pairFields("Бонус", base + ".bonus", ex.bonus, true);
    html += pairFields("Выделенный текст (часть бонуса, крупно на карточке)", base + ".highlight", ex.highlight, false);
    html += pairFields("Метка (необязательно)", base + ".badge", ex.badge, false);
    html += '<div class="subcard"><div class="grid-2" style="align-items:end">' + inputField("Путь к логотипу", base + ".icon", ex.icon || "", { placeholder: "icons/binance.svg" }) +
      '<label class="field"><span>Загрузить новый логотип (PNG, SVG, WebP)</span><input type="file" accept=".png,.svg,.webp,image/png,image/svg+xml,image/webp" data-upload="card" data-index="' + i + '"></label></div>' +
      '<p class="hint">' + (state.demo ? "В демо-режиме картинка покажется только в предпросмотре." : "Картинка будет загружена в папку icons/ при сохранении.") + "</p></div>";
    var det = ex.details && typeof ex.details === "object" ? ex.details : null;
    var dEnabled = !!(det && det.enabled);
    var dSlugClean = dEnabled ? cleanOfferSlug(det.slug) : "";
    var dSlugErr = dEnabled ? detailsSlugError(ex, i) : "";
    html += '<div class="subcard etrafli-box">';
    html += '<div class="etrafli-head"><strong>Отдельная страница бонуса</strong>' +
      '<button type="button" class="btn btn-sm etrafli-toggle' + (dEnabled ? " is-on" : "") + '" data-action="card-details-toggle" data-index="' + i + '">' +
      (dEnabled ? "✓ Ətraflı (отдельная страница)" : "+ Ətraflı (отдельная страница)") + "</button></div>";
    if (dEnabled) {
      html += '<div class="etrafli-preview-url" id="etrafli-url-hint">' +
        (dSlugClean ? 'Предпросмотр: <a href="https://bitkoinaz.github.io/' + esc(dSlugClean) + '/" target="_blank" rel="noopener">https://bitkoinaz.github.io/' + esc(dSlugClean) + "</a>" : "") +
        "</div>";
      html += '<div class="etrafli-fields">';
      html += '<div>' + inputField("1. Ссылка страницы", base + ".details.slug", det.slug || "", { placeholder: "/15bonus" }) +
        '<p class="hint">Откроется по адресу bitkoinaz.github.io/' + esc(dSlugClean || "15bonus") + ', на самой странице не показывается</p>' +
        '<div class="field-error" id="etrafli-slug-error">' + esc(dSlugErr) + "</div></div>";
      html += '<div>' + inputField("2. Bonus miqdarı (текст)", base + ".details.amount", det.amount || "", { placeholder: "например: 5 USDT или 15%" }) + "</div>";
      html += '<div>' + inputField("3. Bonusun verilmə müddəti (текст)", base + ".details.payout", det.payout || "", { placeholder: "например: 15 gün / 30 saat" }) + "</div>";
      html += '<div>' + inputField("4. Bitmə tarixi (дата)", base + ".details.expires", det.expires || "", { type: "date" }) + "</div>";
      html += '<div>' + textareaField("5. Haqqında (описание)", base + ".details.about", det.about || "", { rows: 5, placeholder: "Описание кампании, шаги и условия..." }) + "</div>";
      html += offerLinksEditorHtml(det, base, i);
      html += '<div class="row-actions"><button type="button" class="btn btn-sm btn-danger" data-action="card-details-delete" data-index="' + i + '">Удалить страницу Ətraflı</button></div>';
      html += "</div>";
    } else {
      html += '<p class="hint">Если включить, рядом с кнопкой «Al» появится кнопка «Ətraflı» и создастся отдельная страница с описанием бонуса.</p>';
    }
    html += "</div>";
    html += "</div>" + preview + "</div>";
    return html;
  }
  function offerLinksEditorHtml(det, base, i) {
    var links = Array.isArray(det.links) ? det.links : [];
    var html = '<div class="offer-links-edit"><div class="editor-head"><strong>Ссылки (Linklər)</strong>' +
      '<button type="button" class="btn btn-sm" data-action="offer-link-add" data-index="' + i + '">+ Добавить ссылку</button></div>' +
      '<div class="offer-links-rows">';
    links.forEach(function (lnk, li) {
      lnk = lnk && typeof lnk === "object" ? lnk : {};
      var urlErr = offerLinkUrlError(lnk.url);
      html += '<div class="offer-link-row">' +
        '<input type="text" data-path="' + base + ".details.links." + li + '.label" value="' + esc(lnk.label || "") + '" placeholder="Название (напр. Ətraflı video)" aria-label="Название ссылки">' +
        '<div class="offer-link-url"><input type="url" data-path="' + base + ".details.links." + li + '.url" value="' + esc(lnk.url || "") + '" placeholder="https://..." aria-label="Адрес ссылки"' + (urlErr ? ' class="is-invalid"' : "") + '>' +
        '<div class="field-error" data-offer-link-error="' + li + '">' + esc(urlErr) + "</div></div>" +
        '<button type="button" class="btn btn-icon btn-danger" data-action="offer-link-delete" data-index="' + i + '" data-link="' + li + '" title="Удалить ссылку" aria-label="Удалить ссылку">×</button></div>';
    });
    html += "</div>";
    if (!links.length) html += '<p class="hint">Если добавить ссылки, на странице «Ətraflı» появится блок «Linklər».</p>';
    html += "</div>";
    return html;
  }
  function refreshCardPreview() {
    var ex = state.links.exchanges[state.selectedCard];
    var box = $("#card-preview");
    if (!ex || !box) return;
    var featured = normId(state.links.featured) && normId(ex.id) === normId(state.links.featured);
    box.innerHTML = offerCardPreview(ex, state.previewLang, !!featured, t(state.links.claim, state.previewLang));
  }

  // ---------- Texts and socials tab ----------
  function renderTexts() {
    var d = state.links;
    var html = '<div class="panel-head"><div><h2>Тексты и соцсети</h2><p>Заголовки, подписи и кнопки социальных сетей на главной странице.</p></div></div>';
    html += '<div class="glass card editor"><h3>Тексты сайта</h3>';
    html += pairFields("Заголовок блока бирж", "title", d.title);
    html += pairFields("Подзаголовок (маленькая надпись над заголовком)", "subtitle", d.subtitle);
    html += pairFields("Кнопка на карточке", "claim", d.claim);
    html += pairFields("Заголовок блока соцсетей", "follow", d.follow);
    html += pairFields("Текст внизу страницы", "footer", d.footer, true);
    html += "</div>";
    html += '<div class="glass card editor" style="margin-top:18px"><div class="editor-head"><h3>Социальные сети</h3><button type="button" class="btn btn-sm btn-gold" data-action="add-social">+ Добавить соцсеть</button></div>';
    d.socials.forEach(function (s, i) {
      var base = "socials." + i;
      var src = iconSrc(s.icon);
      html += '<div class="subcard"><div class="editor-head"><div class="row-actions">' + (src ? '<span class="thumb"><img src="' + esc(src) + '" alt=""></span>' : "") +
        "<strong>" + esc(t(s.name, "az") || "Без названия") + '</strong></div><div class="order-btns">' +
        '<button type="button" class="btn btn-icon" data-action="social-up" data-index="' + i + '" title="Выше"' + (i === 0 ? " disabled" : "") + ">↑</button>" +
        '<button type="button" class="btn btn-icon" data-action="social-down" data-index="' + i + '" title="Ниже"' + (i === d.socials.length - 1 ? " disabled" : "") + ">↓</button>" +
        '<button type="button" class="btn btn-sm btn-danger" data-action="social-delete" data-index="' + i + '">Удалить</button></div></div>';
      html += pairFields("Название", base + ".name", s.name);
      html += '<div class="grid-3">' + inputField("Ссылка", base + ".url", s.url || "", { type: "url" }) + inputField("Путь к иконке", base + ".icon", s.icon || "", { placeholder: "icons/telegram.svg" }) +
        inputField("Код (латиницей)", base + ".id", s.id || "") + "</div>";
      html += '<label class="field"><span>Загрузить новую иконку (PNG, SVG, WebP)</span><input type="file" accept=".png,.svg,.webp,image/png,image/svg+xml,image/webp" data-upload="social" data-index="' + i + '"></label>';
      html += "</div>";
    });
    if (!d.socials.length) html += '<p class="muted">Соцсетей пока нет.</p>';
    html += "</div>";
    $("#panel-texts").innerHTML = html;
  }

  // ---------- Blog: YouTube autofill helpers (keyless) ----------
  var blogNotes = typeof WeakMap === "function" ? new WeakMap() : null;
  function noteFor(p) {
    if (!blogNotes || !p) return {};
    var n = blogNotes.get(p);
    if (!n) { n = { ytUrl: null, ytStatus: "", ytKind: "", paste: "", chapterStatus: "", chapterKind: "", slugAuto: false, techOpen: false }; blogNotes.set(p, n); }
    return n;
  }
  function extractYouTubeId(input) {
    var s = String(input || "").trim();
    var res = { id: "", shorts: false };
    if (!s) return res;
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) { res.id = s; return res; }
    var m = s.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|(?:[^\s?#]*[?&]v=)|live\/|embed\/|shorts\/|v\/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i);
    if (!m) m = s.match(/[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
    if (m) {
      res.id = m[1];
      res.shorts = /\/shorts\//i.test(s);
    }
    return res;
  }
  function slugifyAz(text) {
    var map = {
      "\u0259": "e", "\u018f": "e", "\u00f6": "o", "\u00d6": "o", "\u00fc": "u", "\u00dc": "u",
      "\u011f": "g", "\u011e": "g", "\u015f": "s", "\u015e": "s", "\u00e7": "c", "\u00c7": "c",
      "\u0131": "i", "\u0130": "i"
    };
    var cyr = {
      "\u0430": "a", "\u0431": "b", "\u0432": "v", "\u0433": "g", "\u0434": "d", "\u0435": "e", "\u0451": "e", "\u0436": "zh",
      "\u0437": "z", "\u0438": "i", "\u0439": "y", "\u043a": "k", "\u043b": "l", "\u043c": "m", "\u043d": "n", "\u043e": "o",
      "\u043f": "p", "\u0440": "r", "\u0441": "s", "\u0442": "t", "\u0443": "u", "\u0444": "f", "\u0445": "h", "\u0446": "ts",
      "\u0447": "ch", "\u0448": "sh", "\u0449": "sch", "\u044a": "", "\u044b": "y", "\u044c": "", "\u044d": "e", "\u044e": "yu",
      "\u044f": "ya", "\u0493": "g", "\u049b": "q", "\u04a3": "n", "\u04af": "u", "\u04bb": "h", "\u04d9": "e", "\u0456": "i"
    };
    var s = String(text || "").replace(/[\u0259\u018f\u00f6\u00d6\u00fc\u00dc\u011f\u011e\u015f\u015e\u00e7\u00c7\u0131\u0130]/g, function (c) { return map[c]; });
    s = s.replace(/[\u0400-\u04ff]/g, function (c) {
      var low = c.toLowerCase();
      return cyr[low] != null ? cyr[low] : "";
    });
    s = s.toLowerCase();
    if (s.normalize) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    s = s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (s.length > 60) {
      s = s.slice(0, 60);
      var cut = s.lastIndexOf("-");
      if (cut >= 20) s = s.slice(0, cut);
      s = s.replace(/-+$/g, "");
    }
    return s;
  }
  function durationToIso(text) {
    var s = String(text || "").trim();
    if (!s) return "";
    if (/^PT(?:\d+H)?(?:\d+M)?(?:\d+S)?$/.test(s) && s !== "PT") return s;
    var m = s.match(/^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/);
    if (!m) return "";
    var h = 0, mi = 0, se = 0;
    if (m[3] != null) { h = Number(m[1]); mi = Number(m[2]); se = Number(m[3]); }
    else { mi = Number(m[1]); se = Number(m[2]); }
    if (mi >= 60 && m[3] == null) return "";
    var out = "PT";
    if (h) out += h + "H";
    if (mi) out += mi + "M";
    if (se || out === "PT") out += se + "S";
    return out;
  }
  function pad2(n) { n = String(Number(n)); return n.length < 2 ? "0" + n : n; }
  function parseTimecodes(text) {
    var out = [];
    String(text || "").split(/\r?\n/).forEach(function (line) {
      var m = line.match(/(?:^|[^\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])\s*(?:[\-\u2013\u2014|:]\s*)?(.*)$/);
      if (!m) return;
      var parts = m[1].split(":");
      var time = parts.length === 3
        ? (Number(parts[0]) > 0 ? Number(parts[0]) + ":" + pad2(parts[1]) + ":" + pad2(parts[2]) : pad2(parts[1]) + ":" + pad2(parts[2]))
        : pad2(parts[0]) + ":" + pad2(parts[1]);
      var label = String(m[2] || "").replace(/^[\]\)\-\u2013\u2014|:\s]+/, "").replace(/\s+$/, "").trim();
      if (!label) return;
      out.push({ time: time, label: label });
    });
    return out;
  }
  function todayLocal() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function isBlank(v) { return !String(v == null ? "" : v).trim(); }
  function fillPostDates(p) {
    if (isBlank(p.date)) p.date = todayLocal();
    if (isBlank(p.updated)) p.updated = p.date;
    if (isBlank(p.youtube_published)) p.youtube_published = p.date + "T12:00:00+04:00";
  }
  function applyTitleDefaults(p, fetchedTitle) {
    var note = noteFor(p);
    var title = String(p.title || fetchedTitle || "").trim();
    if (!title) return;
    if (isBlank(p.slug) || note.slugAuto) {
      var sl = slugifyAz(title);
      if (sl) { p.slug = sl; note.slugAuto = true; }
    }
    if (isBlank(p.seo_title)) p.seo_title = title + " | BitkoinAz";
    if (isBlank(p.thumbnail_alt)) p.thumbnail_alt = title;
  }
  function fetchYouTubeTitle(id) {
    var watch = "https://www.youtube.com/watch?v=" + encodeURIComponent(id);
    function getJson(url) {
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).then(function (j) {
        if (!j || !j.title) throw new Error("no title");
        return String(j.title);
      });
    }
    return getJson("https://noembed.com/embed?url=" + encodeURIComponent(watch)).catch(function () {
      return getJson("https://www.youtube.com/oembed?url=" + encodeURIComponent(watch) + "&format=json");
    });
  }
  function syncFieldValue(path, value) {
    var el = document.querySelector('[data-path="' + path + '"]');
    if (el && document.activeElement !== el && el.value !== String(value == null ? "" : value)) el.value = value == null ? "" : value;
  }

  // ---------- Blog tab ----------
  function linesToArray(text) {
    return String(text || "").split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function renderBlog() {
    var posts = state.posts.posts;
    if (state.selectedPost >= posts.length) state.selectedPost = Math.max(0, posts.length - 1);
    var html = '<div class="panel-head"><div><h2>Статьи блога</h2><p>После сохранения GitHub сам пересоберёт страницы блога и карту сайта за 1-2 минуты.</p></div>' +
      '<button type="button" class="btn btn-gold" data-action="add-post">+ Добавить статью</button></div>';
    html += '<div class="reminder">Публикуйте статьи только для длинных видео (не для Shorts).</div>';
    html += '<div class="split"><div class="glass card"><h3 style="margin-bottom:10px">Все статьи: ' + posts.length + '</h3><div class="list">';
    posts.forEach(function (p, i) {
      html += '<div class="list-item' + (i === state.selectedPost ? " is-selected" : "") + (p.hidden === true ? " is-off" : "") + '" data-action="select-post" data-index="' + i + '">' +
        (p.thumbnail ? '<img class="blog-thumb" src="' + esc(p.thumbnail) + '" alt="">' : '<span class="thumb">B</span>') +
        '<div><div class="list-name">' + esc(p.title || "Без названия") + '</div><div class="list-meta"><span>' + esc(p.date || "") + "</span>" +
        (p.hidden === true ? '<span class="tag tag-off">Скрыта</span>' : '<span class="tag tag-on">Опубликована</span>') + "</div></div><span></span></div>";
    });
    if (!posts.length) html += '<p class="muted">Статей пока нет.</p>';
    html += "</div></div>";
    html += '<div class="glass card editor">' + postEditorHtml() + "</div></div>";
    $("#panel-blog").innerHTML = html;
  }
  function postEditorHtml() {
    var posts = state.posts.posts;
    var i = state.selectedPost;
    var p = posts[i];
    if (!p) return '<p class="muted">Выберите статью слева или добавьте новую.</p>';
    var base = "posts." + i;
    var note = noteFor(p);
    var ytUrl = note.ytUrl != null ? note.ytUrl : (p.youtube_id ? "https://www.youtube.com/watch?v=" + p.youtube_id : "");
    var html = '<div class="editor-head"><h3>Статья: ' + esc(p.title || "Без названия") + '</h3><div class="row-actions">' +
      (p.slug ? '<a class="btn btn-sm" href="../blog/' + esc(p.slug) + '/" target="_blank" rel="noopener">Открыть на сайте</a>' : "") +
      '<button type="button" class="btn btn-sm btn-danger" data-action="post-delete" data-index="' + i + '">Удалить</button></div></div>';
    // 1. visibility toggle
    html += '<div class="subcard"><label class="switch"><input type="checkbox" data-path="' + base + '.hidden" data-invert="1"' + (p.hidden === true ? "" : " checked") + '><span class="track"></span>' +
      '<span class="switch-text"><strong>Показывать статью на сайте</strong><span>Выключите, чтобы скрыть статью. Она останется здесь, и её можно будет снова включить.</span></span></label></div>';
    // 2. YouTube link + autofill
    html += '<div class="yt-autofill"><label class="field yt-autofill-field"><span>Ссылка на YouTube видео</span>' +
      '<div class="yt-autofill-row"><input type="text" id="yt-url-input" data-yt-url="1" data-index="' + i + '" value="' + esc(ytUrl) + '" placeholder="https://youtu.be/... или https://www.youtube.com/watch?v=..." autocomplete="off" spellcheck="false">' +
      '<button type="button" class="btn btn-primary" data-action="yt-autofill" data-index="' + i + '">Подтянуть данные</button></div></label>' +
      '<p class="yt-status' + (note.ytKind ? " is-" + note.ytKind : "") + '" id="yt-status">' + esc(note.ytStatus || "Вставьте ссылку и нажмите «Подтянуть данные»: ID, обложка, название, адрес статьи и SEO-поля заполнятся сами.") + "</p></div>";
    // 3. title
    html += inputField("Заголовок статьи", base + ".title", p.title || "");
    // 4. topic + duration + date
    html += '<div class="grid-3"><label class="field"><span>Тема</span><select data-path="' + base + '.topic">' + Object.keys(TOPICS).map(function (k) {
        return '<option value="' + k + '"' + (p.topic === k ? " selected" : "") + ">" + esc(TOPICS[k]) + "</option>";
      }).join("") + "</select></label>" +
      inputField("Длительность (напр. 4:12)", base + ".duration_label", p.duration_label || "", { placeholder: "4:12" }) +
      inputField("Дата публикации", base + ".date", p.date || "", { type: "date" }) + "</div>";
    // 5-7. description, summary, learn
    html += textareaField("Краткое описание (1-2 предложения для карточки и Google)", base + ".description", p.description || "", { rows: 3 });
    html += textareaField("Вступление (summary): один абзац на строку, от 2 до 4 абзацев", base + ".summary", (p.summary || []).join("\n"), { lines: true, rows: 5 });
    html += textareaField("Что узнает зритель (learn): один пункт на строку", base + ".learn", (p.learn || []).join("\n"), { lines: true, rows: 6 });
    // 8. timecode import + chapters
    html += '<div class="subcard"><div class="editor-head"><h3>Главы видео</h3><button type="button" class="btn btn-sm" data-action="chapter-add" data-index="' + i + '">+ Добавить главу</button></div>' +
      '<div class="timecode-import"><label class="field"><span>Быстрый импорт таймкодов из описания YouTube</span>' +
      '<textarea data-chapter-paste="1" data-index="' + i + '" rows="3" placeholder="Вставь сюда описание с YouTube (например: 00:00 Giriş, 01:35 Qeydiyyat...)">' + esc(note.paste || "") + "</textarea></label>" +
      '<div class="timecode-import-actions"><button type="button" class="btn btn-sm" data-action="chapter-import" data-index="' + i + '">Разобрать таймкоды</button>' +
      '<span class="yt-status' + (note.chapterKind ? " is-" + note.chapterKind : "") + '" id="chapter-import-status">' + esc(note.chapterStatus || "") + "</span></div></div>" +
      '<div class="chapters-edit">';
    (p.chapters || []).forEach(function (c, ci) {
      html += '<div class="chapter-row"><input type="text" data-path="' + base + ".chapters." + ci + '.time" value="' + esc(c.time || "") + '" placeholder="00:00">' +
        '<input type="text" data-path="' + base + ".chapters." + ci + '.label" value="' + esc(c.label || "") + '" placeholder="Название главы">' +
        '<button type="button" class="btn btn-icon btn-danger" data-action="chapter-delete" data-index="' + i + '" data-chapter="' + ci + '" title="Удалить главу">×</button></div>';
    });
    if (!(p.chapters || []).length) html += '<p class="hint">Глав нет. Это необязательно.</p>';
    html += "</div></div>";
    // 9. conclusion
    html += textareaField("Заключение (conclusion)", base + ".conclusion", p.conclusion || "", { rows: 4 });
    html += '<div class="field"><span class="field-label">Похожие статьи</span><div class="related-list">';
    var others = posts.filter(function (o, oi) { return oi !== i && o.slug; });
    others.forEach(function (o) {
      var checked = (p.related || []).indexOf(o.slug) !== -1;
      html += '<label class="pill-check"><input type="checkbox" data-related="' + esc(o.slug) + '" data-index="' + i + '"' + (checked ? " checked" : "") + "> " + esc(o.title || o.slug) + "</label>";
    });
    if (!others.length) html += '<span class="hint">Других статей нет.</span>';
    html += "</div></div>";
    // 10. technical and SEO fields
    html += '<details class="tech-fields"' + (note.techOpen ? " open" : "") + '><summary>Технические и SEO-поля (заполняются автоматически)</summary><div class="tech-fields-body">';
    html += '<div class="grid-2">' + inputField("Адрес статьи (slug, латиница и дефисы)", base + ".slug", p.slug || "", { placeholder: "kriptovalyuta-nedir" }) +
      inputField("Заголовок для Google (seo_title)", base + ".seo_title", p.seo_title || "") + "</div>";
    html += '<div class="grid-3">' + inputField("Дата обновления", base + ".updated", p.updated || "", { type: "date" }) +
      inputField("Длительность видео (ISO)", base + ".duration", p.duration || "", { placeholder: "PT4M12S" }) +
      inputField("Дата выхода видео на YouTube", base + ".youtube_published", p.youtube_published || "", { placeholder: "2026-12-27T12:00:00+04:00" }) + "</div>";
    html += '<div class="grid-2">' + inputField("ID видео на YouTube", base + ".youtube_id", p.youtube_id || "", { placeholder: "ZhBIEzSVmOk" }) +
      inputField("Название видео на YouTube", base + ".youtube_title", p.youtube_title || "") + "</div>";
    html += '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="fill-youtube" data-index="' + i + '">Подставить обложку по ID видео</button></div>';
    html += '<div class="grid-2">' + inputField("Обложка (ссылка на картинку)", base + ".thumbnail", p.thumbnail || "") +
      inputField("Описание обложки (alt)", base + ".thumbnail_alt", p.thumbnail_alt || "") + "</div>";
    html += "</div></details>";
    return html;
  }

  // ---------- Appearance tab ----------
  function bannerPreviewHtml() {
    var s = state.links.settings;
    var b = s.banner;
    var lang = state.bannerLang;
    var html = '<div class="pv"><div class="site-bar-mini"><span class="site-name-mini">BitkoinAz</span><span class="blog-btn-mini' + (s.blogPulse ? "" : " no-pulse") + '">Blog</span></div>';
    var text = t(b.text, lang).trim();
    var cta = t(b.cta, lang).trim();
    if (!b.enabled) {
      html += '<p class="preview-note" style="text-align:left">Баннер выключен и на сайте не показывается.</p>';
    } else if (!text && !cta) {
      html += '<p class="preview-note" style="text-align:left">Баннер включён, но текст пустой. Впишите текст, иначе баннер не появится.</p>';
    } else {
      var href = safeUrl(b.url);
      html += '<aside class="announce"><span class="announce-dot"></span>';
      if (text) html += '<p class="announce-text">' + esc(text) + "</p>";
      if (cta || href) html += '<span class="announce-cta">' + esc(cta || (lang === "az" ? "Ətraflı" : "Details")) + (href ? " ›" : "") + "</span>";
      html += "</aside>";
    }
    return html + "</div>";
  }
  function orderPreviewHtml() {
    var above = state.links.settings.offersAboveBlog;
    var offers = '<div class="order-block is-offers"><span>Карточки бирж</span><small>эксклюзивные предложения</small></div>';
    var lessons = '<div class="order-block"><span>Son dərslər</span><small>последние статьи блога</small></div>';
    return '<div class="order-preview">' + (above ? offers + lessons : lessons + offers) + "</div>";
  }
  function renderAppearance() {
    var s = state.links.settings;
    var b = s.banner;
    var html = '<div class="panel-head"><div><h2>Оформление</h2><p>Переключатели внешнего вида главной страницы и баннер с объявлением.</p></div></div>';
    html += '<div class="split"><div class="glass card editor">';
    html += '<div class="switch-row"><label class="switch"><input type="checkbox" data-path="settings.blogPulse" data-bool="1"' + (s.blogPulse ? " checked" : "") + '><span class="track"></span>' +
      '<span class="switch-text"><strong>Мигание красной кнопки Blog</strong><span>Кнопка в шапке сайта плавно меняет яркость.</span></span></label></div>';
    html += '<div class="switch-row"><label class="switch"><input type="checkbox" data-path="settings.offersAboveBlog" data-bool="1"' + (s.offersAboveBlog ? " checked" : "") + '><span class="track"></span>' +
      '<span class="switch-text"><strong>Карточки бирж над статьями</strong><span>Выключите, чтобы блок «Son dərslər» был выше карточек бирж.</span></span></label></div>';
    html += '<div><span class="field-label">Порядок блоков на главной</span><div id="order-preview">' + orderPreviewHtml() + "</div></div>";
    html += "</div>";
    html += '<div class="glass card editor"><div class="editor-head"><h3>Баннер с объявлением</h3></div>' +
      '<div class="switch-row"><label class="switch"><input type="checkbox" data-path="settings.banner.enabled" data-bool="1"' + (b.enabled ? " checked" : "") + '><span class="track"></span>' +
      '<span class="switch-text"><strong>Показывать баннер</strong><span>Полоса с объявлением в самом верху главной страницы.</span></span></label></div>';
    html += pairFields("Текст баннера", "settings.banner.text", b.text);
    html += pairFields("Текст кнопки (необязательно)", "settings.banner.cta", b.cta);
    html += inputField("Ссылка кнопки (необязательно)", "settings.banner.url", b.url || "", { type: "url", placeholder: "https://" });
    html += '<div class="preview-box"><div class="preview-head"><span class="field-label">Предпросмотр баннера</span>' + langSeg("banner", state.bannerLang) + '</div><div id="banner-preview">' + bannerPreviewHtml() + "</div></div>";
    html += "</div></div>";
    $("#panel-appearance").innerHTML = html;
  }
  function refreshAppearancePreview() {
    var bp = $("#banner-preview");
    if (bp) bp.innerHTML = bannerPreviewHtml();
    var op = $("#order-preview");
    if (op) op.innerHTML = orderPreviewHtml();
  }

  // ---------- Stats tab ----------
  function renderStats() {
    var ex = state.links.exchanges;
    var posts = state.posts.posts;
    var html = '<div class="panel-head"><div><h2>Статистика и история</h2><p>Быстрые ссылки на статистику кликов, сайт и историю изменений.</p></div></div>';
    html += '<div class="summary-grid">' +
      '<div class="glass summary-box"><b>' + ex.filter(function (e) { return e.enabled !== false; }).length + "</b><span>карточек показано</span></div>" +
      '<div class="glass summary-box"><b>' + ex.filter(function (e) { return e.enabled === false; }).length + "</b><span>карточек скрыто</span></div>" +
      '<div class="glass summary-box"><b>' + posts.filter(function (p) { return p.hidden !== true; }).length + "</b><span>статей опубликовано</span></div>" +
      '<div class="glass summary-box"><b>' + posts.filter(function (p) { return p.hidden === true; }).length + "</b><span>статей скрыто</span></div></div>";
    var links = [
      ["Статистика кликов", "Сколько раз нажимали на карточки бирж и соцсети (GoatCounter).", "https://bitkoinaz.goatcounter.com/"],
      ["Открыть сайт", "Главная страница BitkoinAz, как её видят посетители.", "https://bitkoinaz.github.io/"],
      ["История изменений", "Все сохранения на GitHub. Любое изменение можно посмотреть и откатить.", "https://github.com/bitkoinaz/bitkoinaz.github.io/commits/main"],
      ["Автоматическая сборка блога", "Статус пересборки страниц блога после сохранения статей (GitHub Actions).", "https://github.com/bitkoinaz/bitkoinaz.github.io/actions"]
    ];
    html += '<div class="stats-grid">' + links.map(function (l) {
      return '<a class="glass stat-link" href="' + l[2] + '" target="_blank" rel="noopener"><strong>' + esc(l[0]) + "</strong><span>" + esc(l[1]) + "</span><em>" + esc(l[2]) + " ↗</em></a>";
    }).join("") + "</div>";
    html += '<p class="hint" style="margin-top:16px">После сохранения сайт обновляется примерно через 1-2 минуты. Если видите старую версию, обновите страницу через Ctrl + F5.</p>';
    $("#panel-stats").innerHTML = html;
  }

  // ---------- input handling ----------
  function rootFor(path) {
    return path.indexOf("posts.") === 0 ? state.posts : state.links;
  }
  function onFieldChange(event) {
    var el = event.target;
    var path = el.getAttribute && el.getAttribute("data-path");
    if (!path) return;
    var root = rootFor(path);
    var value;
    if (el.type === "checkbox") {
      value = el.getAttribute("data-invert") ? !el.checked : el.checked;
    } else if (el.getAttribute("data-lines")) {
      value = linesToArray(el.value);
    } else {
      value = el.value;
    }
    setPath(root, path, value);
    if (path.indexOf("exchanges.") === 0) {
      if (/\.(enabled|icon)$/.test(path) || el.type === "checkbox") renderCards();
      else {
        refreshCardPreview();
        if (/\.(name|id)$/.test(path)) updateListNames();
        if (/\.details\.links\.\d+\.url$/.test(path)) {
          var li = Number(path.split(".")[4]);
          var errEl = $('[data-offer-link-error="' + li + '"]');
          var urlErr = offerLinkUrlError(el.value);
          if (errEl) errEl.textContent = urlErr;
          el.classList.toggle("is-invalid", !!urlErr);
        }
        if (/\.details\.slug$/.test(path)) {
          var cur = state.links.exchanges[state.selectedCard];
          var slugClean = cur && cur.details ? cleanOfferSlug(cur.details.slug) : "";
          var urlHint = $("#etrafli-url-hint");
          if (urlHint) {
            urlHint.innerHTML = slugClean
              ? 'Предпросмотр: <a href="https://bitkoinaz.github.io/' + esc(slugClean) + '/" target="_blank" rel="noopener">https://bitkoinaz.github.io/' + esc(slugClean) + "</a>"
              : "";
          }
          var errBox = $("#etrafli-slug-error");
          if (errBox) errBox.textContent = cur ? detailsSlugError(cur, state.selectedCard) : "";
        }
      }
    } else if (path.indexOf("settings.") === 0) {
      refreshAppearancePreview();
    } else if (path.indexOf("posts.") === 0) {
      if (el.type === "checkbox") renderBlog();
      else syncPostFields(path);
    }
    updateSaveState();
  }
  function updateListNames() {
    $all('#panel-cards .list-item').forEach(function (item) {
      var i = Number(item.getAttribute("data-index"));
      var ex = state.links.exchanges[i];
      var name = item.querySelector(".list-name");
      if (ex && name) name.textContent = ex.name || "Без названия";
    });
    var head = $("#card-editor .editor-head h3");
    var cur = state.links.exchanges[state.selectedCard];
    if (head && cur) head.textContent = "Карточка: " + (cur.name || "Без названия");
  }

  function move(arr, i, dir) {
    var j = i + dir;
    if (j < 0 || j >= arr.length) return i;
    var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    return j;
  }

  function onUpload(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var ext = (file.name.split(".").pop() || "").toLowerCase();
    if (["png", "svg", "webp"].indexOf(ext) === -1) { toast("Можно загрузить только PNG, SVG или WebP."); input.value = ""; return; }
    if (file.size > 1024 * 1024) { toast("Файл больше 1 МБ. Выберите картинку поменьше."); input.value = ""; return; }
    var kind = input.getAttribute("data-upload");
    var index = Number(input.getAttribute("data-index"));
    var target = kind === "social" ? state.links.socials[index] : state.links.exchanges[index];
    if (!target) return;
    var baseName = slugify(file.name.replace(/\.[^.]+$/, "")) || slugify(target.id || target.name) || "icon";
    var path = "icons/" + baseName + "." + ext;
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || "");
      var base64 = dataUrl.split(",")[1] || "";
      state.pendingIcons = state.pendingIcons.filter(function (p) { return p.path !== path; });
      state.pendingIcons.push({ path: path, base64: base64, dataUrl: dataUrl });
      target.icon = path;
      if (kind === "social") renderTexts(); else renderCards();
      updateSaveState();
      toast(state.demo ? "Картинка показана в предпросмотре (демо-режим)." : "Картинка добавлена. Нажмите «Сохранить на сайте».");
    };
    reader.readAsDataURL(file);
  }

  function onClick(event) {
    var langBtn = event.target.closest("[data-lang-seg] button");
    if (langBtn) {
      var kind = langBtn.parentNode.getAttribute("data-lang-seg");
      var lang = langBtn.getAttribute("data-lang");
      if (kind === "card") { state.previewLang = lang; renderCards(); }
      else { state.bannerLang = lang; renderAppearance(); }
      return;
    }
    var related = event.target.closest("input[data-related]");
    if (related) {
      var pi = Number(related.getAttribute("data-index"));
      var post = state.posts.posts[pi];
      var slug = related.getAttribute("data-related");
      post.related = (post.related || []).filter(function (s) { return s !== slug; });
      if (related.checked) post.related.push(slug);
      updateSaveState();
      return;
    }
    var btn = event.target.closest("[data-action]");
    if (!btn) return;
    var action = btn.getAttribute("data-action");
    var i = Number(btn.getAttribute("data-index"));
    var list = state.links.exchanges;
    var socials = state.links.socials;
    var posts = state.posts.posts;

    if (action === "select-card") { state.selectedCard = i; renderCards(); }
    else if (action === "card-up" || action === "card-down") {
      event.stopPropagation();
      var ni = move(list, i, action === "card-up" ? -1 : 1);
      if (state.selectedCard === i) state.selectedCard = ni; else if (state.selectedCard === ni) state.selectedCard = i;
      renderCards();
    } else if (action === "card-details-toggle") {
      var curCard = list[i];
      if (curCard.details && curCard.details.enabled) {
        curCard.details.enabled = false;
      } else {
        if (!curCard.details || typeof curCard.details !== "object") {
          curCard.details = { enabled: true, slug: "", amount: "", payout: "", expires: "", about: "" };
        } else {
          curCard.details.enabled = true;
        }
      }
      renderCards();
    } else if (action === "offer-link-add") {
      var addCard = list[i];
      if (addCard && addCard.details && typeof addCard.details === "object") {
        if (!Array.isArray(addCard.details.links)) addCard.details.links = [];
        addCard.details.links.push({ label: "", url: "" });
        renderCards();
        var newLabel = $('[data-path="exchanges.' + i + '.details.links.' + (addCard.details.links.length - 1) + '.label"]');
        if (newLabel) newLabel.focus();
      }
    } else if (action === "offer-link-delete") {
      var delCard = list[i];
      if (delCard && delCard.details && Array.isArray(delCard.details.links)) {
        delCard.details.links.splice(Number(btn.getAttribute("data-link")), 1);
        renderCards();
      }
    } else if (action === "card-details-delete") {
      delete list[i].details;
      renderCards();
    } else if (action === "card-feature") {
      state.links.featured = list[i].id || slugify(list[i].name);
      renderCards();
    } else if (action === "card-delete") {
      if (!confirm("Удалить карточку «" + (list[i].name || "") + "»? Если нужно только временно убрать её, лучше выключить переключатель «Показывать на сайте».")) return;
      var removed = list.splice(i, 1)[0];
      if (removed && normId(removed.id) === normId(state.links.featured)) state.links.featured = list.length ? (list[0].id || "") : "";
      if (state.selectedCard >= list.length) state.selectedCard = Math.max(0, list.length - 1);
      renderCards();
    } else if (action === "add-card") {
      var n = 1;
      while (list.some(function (e) { return normId(e.id) === "yeni-birja-" + n; })) n++;
      list.push({ id: "yeni-birja-" + n, name: "Новая биржа", url: "https://", bonus: { az: "", en: "" }, highlight: { az: "", en: "" }, badge: { az: "", en: "" }, icon: "", enabled: true });
      state.selectedCard = list.length - 1;
      renderCards();
    } else if (action === "add-social") {
      socials.push({ id: "yeni-link", name: { az: "", en: "" }, url: "https://", icon: "" });
      renderTexts();
    } else if (action === "social-up" || action === "social-down") {
      move(socials, i, action === "social-up" ? -1 : 1);
      renderTexts();
    } else if (action === "social-delete") {
      if (!confirm("Удалить соцсеть «" + (t(socials[i].name, "az") || "") + "»?")) return;
      socials.splice(i, 1);
      renderTexts();
    } else if (action === "select-post") { state.selectedPost = i; renderBlog(); }
    else if (action === "add-post") {
      var today = new Date().toISOString().slice(0, 10);
      posts.unshift({
        slug: "", title: "", seo_title: "", description: "", date: today, updated: today,
        youtube_id: "", youtube_title: "", youtube_published: "", duration: "", duration_label: "",
        thumbnail: "", thumbnail_alt: "", summary: [], learn: [], chapters: [], conclusion: "", related: [], topic: "baslangic"
      });
      state.selectedPost = 0;
      renderBlog();
    } else if (action === "post-delete") {
      if (!confirm("Удалить статью «" + (posts[i].title || "") + "» полностью? Если нужно только временно убрать её, лучше выключить переключатель «Показывать статью на сайте».")) return;
      var gone = posts.splice(i, 1)[0];
      posts.forEach(function (p) { p.related = (p.related || []).filter(function (s) { return s !== gone.slug; }); });
      if (state.selectedPost >= posts.length) state.selectedPost = Math.max(0, posts.length - 1);
      renderBlog();
    } else if (action === "fill-youtube") {
      var p = posts[i];
      var id = String(p.youtube_id || "").trim();
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) { toast("Сначала впишите правильный ID видео (11 символов)."); return; }
      p.thumbnail = "https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg";
      if (!p.youtube_published) p.youtube_published = (p.date || new Date().toISOString().slice(0, 10)) + "T00:00:00+00:00";
      renderBlog();
    } else if (action === "yt-autofill") {
      var yp = posts[i];
      if (!yp) return;
      var ynote = noteFor(yp);
      var urlInput = $("#yt-url-input");
      var rawUrl = urlInput ? urlInput.value : (ynote.ytUrl || "");
      ynote.ytUrl = rawUrl;
      var parsed = extractYouTubeId(rawUrl);
      if (!parsed.id) {
        ynote.ytStatus = "Не удалось распознать ссылку. Вставьте ссылку вида https://youtu.be/... или https://www.youtube.com/watch?v=...";
        ynote.ytKind = "error";
        renderBlog();
        return;
      }
      var vid = parsed.id;
      yp.youtube_id = vid;
      yp.thumbnail = "https://i.ytimg.com/vi/" + vid + "/maxresdefault.jpg";
      fillPostDates(yp);
      ynote.ytUrl = "https://www.youtube.com/watch?v=" + vid;
      var shortsWarn = parsed.shorts ? " Внимание: это ссылка на Shorts, а блог BitkoinAz только для длинных видео." : "";
      ynote.ytStatus = "ID и обложка подставлены, получаю название..." + shortsWarn;
      ynote.ytKind = parsed.shorts ? "warn" : "";
      renderBlog();
      updateSaveState();
      fetchYouTubeTitle(vid).then(function (fetchedTitle) {
        yp.youtube_title = fetchedTitle;
        if (isBlank(yp.title)) yp.title = fetchedTitle;
        applyTitleDefaults(yp, fetchedTitle);
        ynote.ytStatus = "Данные подтянуты: " + fetchedTitle + shortsWarn;
        ynote.ytKind = parsed.shorts ? "warn" : "ok";
        if (state.posts && state.posts.posts.indexOf(yp) !== -1 && state.selectedPost === state.posts.posts.indexOf(yp)) renderBlog();
        updateSaveState();
      }).catch(function () {
        ynote.ytStatus = "ID и обложка подставлены; название можно ввести вручную." + shortsWarn;
        ynote.ytKind = "warn";
        if (state.posts && state.posts.posts.indexOf(yp) !== -1 && state.selectedPost === state.posts.posts.indexOf(yp)) renderBlog();
        updateSaveState();
      });
    } else if (action === "chapter-import") {
      var cp = posts[i];
      if (!cp) return;
      var cnote = noteFor(cp);
      var pasteEl = $('#panel-blog textarea[data-chapter-paste]');
      var pasteText = pasteEl ? pasteEl.value : (cnote.paste || "");
      var found = parseTimecodes(pasteText);
      if (!found.length) {
        cnote.paste = pasteText;
        cnote.chapterStatus = "Таймкоды не найдены";
        cnote.chapterKind = "error";
      } else {
        var hadChapters = (cp.chapters || []).some(function (c) { return !isBlank(c.time) || !isBlank(c.label); });
        cp.chapters = found;
        cnote.paste = "";
        cnote.chapterStatus = "Найдено глав: " + found.length + (hadChapters ? " (прежние главы заменены)" : "");
        cnote.chapterKind = "ok";
      }
      renderBlog();
      updateSaveState();
    } else if (action === "chapter-add") {
      posts[i].chapters.push({ time: "", label: "" });
      renderBlog();
    } else if (action === "chapter-delete") {
      posts[i].chapters.splice(Number(btn.getAttribute("data-chapter")), 1);
      renderBlog();
    }
    updateSaveState();
  }

  function syncPostFields(path) {
    var m = path.match(/^posts\.(\d+)\.([a-z_]+)$/);
    if (!m || !state.posts) return;
    var idx = Number(m[1]);
    var key = m[2];
    var p = state.posts.posts[idx];
    if (!p) return;
    var base = "posts." + idx;
    if (key === "title") {
      applyTitleDefaults(p, "");
      syncFieldValue(base + ".slug", p.slug || "");
      syncFieldValue(base + ".seo_title", p.seo_title || "");
      syncFieldValue(base + ".thumbnail_alt", p.thumbnail_alt || "");
      var item = $('#panel-blog .list-item[data-index="' + idx + '"] .list-name');
      if (item) item.textContent = p.title || "Без названия";
      var head = $("#panel-blog .editor > .editor-head h3");
      if (head) head.textContent = "Статья: " + (p.title || "Без названия");
    } else if (key === "slug") {
      noteFor(p).slugAuto = false;
    } else if (key === "duration_label") {
      var iso = durationToIso(p.duration_label);
      if (iso) p.duration = iso;
      else if (isBlank(p.duration_label)) p.duration = "";
      syncFieldValue(base + ".duration", p.duration || "");
    } else if (key === "date") {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(p.date || ""))) {
        if (isBlank(p.updated)) p.updated = p.date;
        if (isBlank(p.youtube_published)) p.youtube_published = p.date + "T12:00:00+04:00";
        syncFieldValue(base + ".updated", p.updated || "");
        syncFieldValue(base + ".youtube_published", p.youtube_published || "");
      }
    } else if (key === "youtube_id") {
      var note = noteFor(p);
      if (note.ytUrl == null || /^https:\/\/www\.youtube\.com\/watch\?v=/.test(note.ytUrl) || note.ytUrl === "") {
        note.ytUrl = p.youtube_id ? "https://www.youtube.com/watch?v=" + p.youtube_id : "";
        var u = $("#yt-url-input");
        if (u && document.activeElement !== u) u.value = note.ytUrl;
      }
    }
  }
  function onBlogAuxInput(event) {
    var el = event.target;
    if (!el || !el.getAttribute || !state.posts) return;
    if (el.getAttribute("data-yt-url")) {
      var p = state.posts.posts[Number(el.getAttribute("data-index"))];
      if (p) noteFor(p).ytUrl = el.value;
    } else if (el.getAttribute("data-chapter-paste")) {
      var cp = state.posts.posts[Number(el.getAttribute("data-index"))];
      if (cp) noteFor(cp).paste = el.value;
    }
  }
  function onBlogToggle(event) {
    var el = event.target;
    if (!el || !el.classList || !el.classList.contains("tech-fields") || !state.posts) return;
    var p = state.posts.posts[state.selectedPost];
    if (p) noteFor(p).techOpen = !!el.open;
  }

  // ---------- validation and saving ----------
  function validate() {
    var errors = [];
    var ids = {};
    state.links.exchanges.forEach(function (ex, i) {
      var label = "Карточка " + (i + 1) + " (" + (ex.name || "без названия") + ")";
      if (!String(ex.name || "").trim()) errors.push(label + ": не указано название.");
      if (!safeUrl(ex.url)) errors.push(label + ": ссылка должна начинаться с https://");
      var id = normId(ex.id);
      if (!id) errors.push(label + ": не указан код.");
      else if (ids[id]) errors.push(label + ": код «" + id + "» уже используется другой карточкой.");
      ids[id] = true;
      if (ex.icon && !safeIcon(ex.icon)) errors.push(label + ": путь к логотипу должен быть вида icons/name.png");
      if (ex.details && ex.details.enabled) {
        var dErr = detailsSlugError(ex, i);
        if (dErr) errors.push(label + " (Ətraflı): " + dErr);
      }
      if (ex.details && Array.isArray(ex.details.links)) {
        ex.details.links.forEach(function (lnk, li) {
          if (!lnk || typeof lnk !== "object") return;
          var lUrl = String(lnk.url || "").trim();
          var lLabel = String(lnk.label || "").trim();
          if (!lUrl && !lLabel) return;
          if (!lUrl) errors.push(label + " (Ətraflı, ссылка " + (li + 1) + "): укажите адрес ссылки.");
          else if (!safeUrl(lUrl)) errors.push(label + " (Ətraflı, ссылка " + (li + 1) + "): адрес должен начинаться с https:// или http://");
        });
      }
    });
    state.links.socials.forEach(function (s, i) {
      if (!safeUrl(s.url)) errors.push("Соцсеть " + (i + 1) + ": ссылка должна начинаться с https://");
      if (!t(s.name, "az").trim() && !t(s.name, "en").trim()) errors.push("Соцсеть " + (i + 1) + ": не указано название.");
      if (s.icon && !safeIcon(s.icon)) errors.push("Соцсеть " + (i + 1) + ": путь к иконке должен быть вида icons/name.svg");
    });
    if (state.links.settings.banner.url && !safeUrl(state.links.settings.banner.url)) errors.push("Баннер: ссылка должна начинаться с https://");
    var slugs = {};
    state.posts.posts.forEach(function (p, i) {
      var label = "Статья " + (i + 1) + " (" + (p.title || "без названия") + ")";
      var slug = String(p.slug || "").trim();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) errors.push(label + ": адрес (slug) должен состоять из латинских букв, цифр и дефисов.");
      else if (slugs[slug]) errors.push(label + ": адрес «" + slug + "» уже используется.");
      slugs[slug] = true;
      if (!String(p.title || "").trim()) errors.push(label + ": не указан заголовок.");
      if (!/^[A-Za-z0-9_-]{11}$/.test(String(p.youtube_id || "").trim())) errors.push(label + ": ID видео YouTube должен содержать 11 символов.");
      if (!/^PT(?:\d+H)?(?:\d+M)?(?:\d+S)?$/.test(String(p.duration || "")) || p.duration === "PT") errors.push(label + ": длительность должна быть вида PT4M12S.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.date || ""))) errors.push(label + ": укажите дату публикации.");
      if ((p.summary || []).length < 2 || (p.summary || []).length > 4) errors.push(label + ": во вступлении должно быть от 2 до 4 абзацев.");
      if (!(p.learn || []).length) errors.push(label + ": заполните список «Что узнает зритель».");
      ["seo_title", "description", "youtube_title", "thumbnail", "thumbnail_alt", "conclusion"].forEach(function (k) {
        if (!String(p[k] || "").trim()) errors.push(label + ": не заполнено поле " + k + ".");
      });
    });
    var all = serialize(state.links) + serialize(state.posts);
    if (all.indexOf(EM_DASH) !== -1) errors.push("В текстах есть длинное тире. Замените его на короткий дефис (-).");
    return errors;
  }

  function cleanForSave(links) {
    var out = clone(links);
    // Keep badge as empty string when both languages are empty, matching the original file style.
    out.exchanges.forEach(function (ex) {
      if (ex.badge && typeof ex.badge === "object" && !ex.badge.az && !ex.badge.en) ex.badge = "";
      if (ex.details && typeof ex.details === "object") {
        var d = ex.details;
        var normSlug = rawOfferSlug(d.slug);
        var savedLinks = cleanOfferLinks(d.links);
        if (!d.enabled && !normSlug && !String(d.amount || "").trim() && !String(d.payout || "").trim() && !String(d.expires || "").trim() && !String(d.about || "").trim() && !savedLinks.length) {
          delete ex.details;
        } else {
          ex.details = {
            enabled: d.enabled === true,
            slug: normSlug,
            amount: String(d.amount || "").trim(),
            payout: String(d.payout || "").trim(),
            expires: String(d.expires || "").trim(),
            about: String(d.about || "").trim()
          };
          if (savedLinks.length) ex.details.links = savedLinks;
        }
      }
    });
    return out;
  }

  function save() {
    if (state.demo) { setStatus("#save-status", "В демо-режиме сохранение недоступно.", "error"); return; }
    if (!isDirty()) return;
    var errors = validate();
    if (errors.length) { setStatus("#save-status", errors.slice(0, 4).join(" "), "error"); return; }
    state.saving = true;
    updateSaveState();
    setStatus("#save-status", "Проверяю доступ и сохраняю...", "info");
    var savedLinks = false;
    var savedPosts = false;
    checkRepoAccess().then(function (ok) {
      if (!ok) throw new Error("У ключа больше нет права записи в репозиторий.");
      var chain = Promise.resolve();
      state.pendingIcons.forEach(function (icon) {
        chain = chain.then(function () {
          return getSha(icon.path).then(function (sha) {
            return writeFile(icon.path, icon.base64, sha, "Admin: upload " + icon.path);
          });
        });
      });
      chain = chain.then(function () {
        if (!linksDirty() && !state.pendingIcons.length) return null;
        return getSha("links.json").then(function (sha) {
          if (state.linksSha && sha && sha !== state.linksSha) throw new Error("links.json изменился на GitHub после загрузки. Нажмите «Загрузить заново» и повторите правку.");
          if (!linksDirty()) return null;
          return writeFile("links.json", utf8ToBase64(serialize(cleanForSave(state.links))), sha, "Admin: update links.json");
        }).then(function (newSha) { if (newSha) { state.linksSha = newSha; savedLinks = true; } });
      });
      chain = chain.then(function () {
        if (!postsDirty()) return null;
        return getSha("blog/posts.json").then(function (sha) {
          if (state.postsSha && sha && sha !== state.postsSha) throw new Error("blog/posts.json изменился на GitHub после загрузки. Нажмите «Загрузить заново» и повторите правку.");
          return writeFile("blog/posts.json", utf8ToBase64(serialize(state.posts)), sha, "Admin: update blog/posts.json");
        }).then(function (newSha) { state.postsSha = newSha; savedPosts = true; });
      });
      return chain;
    }).then(function () {
      state.links = normalizeLinks(cleanForSave(state.links));
      state.linksOriginal = serialize(state.links);
      state.postsOriginal = serialize(state.posts);
      state.pendingIcons = [];
      state.saving = false;
      renderAll();
      setStatus("#save-status", "Сохранено. Сайт обновится примерно через 1-2 минуты." + (savedLinks ? " Если добавляли или меняли страницы Ətraflı, GitHub Actions соберёт их автоматически примерно за 1 минуту." : "") + (savedPosts ? " Страницы блога пересоберёт GitHub автоматически." : ""), "ok");
    }).catch(function (err) {
      state.saving = false;
      updateSaveState();
      setStatus("#save-status", err.message || "Не удалось сохранить.", "error");
    });
  }

  function discard() {
    if (!isDirty()) return;
    if (!confirm("Отменить все несохранённые изменения?")) return;
    state.links = normalizeLinks(JSON.parse(state.linksOriginal));
    state.posts = normalizePosts(JSON.parse(state.postsOriginal));
    state.pendingIcons = [];
    renderAll();
    setStatus("#save-status", "");
  }

  function reload() {
    if (isDirty() && !confirm("Загрузить данные заново? Несохранённые изменения пропадут.")) return;
    setStatus("#save-status", "Загружаю...", "info");
    loadAll().then(function () { renderAll(); setStatus("#save-status", "Данные загружены заново.", "ok"); })
      .catch(function (err) { setStatus("#save-status", err.message || "Не удалось загрузить.", "error"); });
  }

  // ---------- init ----------
  function init() {
    $("#login-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var token = $("#token-input").value.trim();
      if (!token) { setStatus("#login-status", "Вставьте ключ доступа или откройте демо-режим.", "error"); return; }
      enterWithToken(token, $("#remember-input").checked, false);
    });
    $("#demo-btn").addEventListener("click", enterDemo);
    $("#logout-btn").addEventListener("click", logout);
    $("#save-btn").addEventListener("click", save);
    $("#discard-btn").addEventListener("click", discard);
    $("#reload-btn").addEventListener("click", reload);
    $("#tabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-tab]");
      if (b) setTab(b.getAttribute("data-tab"), true);
    });
    var content = $(".content");
    content.addEventListener("input", onFieldChange);
    content.addEventListener("input", onBlogAuxInput);
    content.addEventListener("toggle", onBlogToggle, true);
    content.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && e.target && e.target.getAttribute && e.target.getAttribute("data-yt-url")) {
        e.preventDefault();
        var b = $('#panel-blog [data-action="yt-autofill"]');
        if (b) b.click();
      }
    });
    content.addEventListener("change", function (e) {
      if (e.target.matches("input[type=file][data-upload]")) onUpload(e.target);
      else if (e.target.matches("select, input[type=checkbox], input[type=date]")) onFieldChange(e);
    });
    content.addEventListener("click", onClick);
    window.addEventListener("beforeunload", function (e) {
      if (isDirty() && !state.demo) { e.preventDefault(); e.returnValue = ""; }
    });

    var params = new URLSearchParams(location.search);
    state.tab = params.get("tab") || "cards";
    if (params.get("demo") === "1") { enterDemo(); return; }
    var stored = loadStoredToken();
    if (stored) { enterWithToken(stored, !!localStorage.getItem(TOKEN_KEY), true); return; }
    showLogin();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
