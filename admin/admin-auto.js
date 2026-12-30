/* BitkoinAz admin: automatic blog article from a YouTube link.
   Runs next to admin.js. API keys are kept only in this browser (same storage as the GitHub token)
   and are never written to the repository or logged. */
(function () {
  "use strict";

  // ===== Models: edit here if a model is retired =====
  var AI_MODELS = {
    gemini: { primary: "gemini-3.8-flash", fallback: "gemini-3.5-flash-lite" },
    grok: { primary: "grok-4.3", fallback: "grok-4.7" }
  };
  // ===================================================

  var OWNER = "bitkoinaz";
  var REPO = "bitkoinaz.github.io";
  var BRANCH = "main";
  var GH = "https://api.github.com/repos/" + OWNER + "/" + REPO;
  var SITE = "https://bitkoinaz.github.io";
  var TOKEN_KEY = "bitkoinaz-admin-token";
  var KEYS_STORE = "bitkoinaz-admin-ai-keys";
  var DRAFT_STORE = "bitkoinaz-admin-auto-draft";
  var PUBLISH_STORE = "bitkoinaz-admin-auto-publish";
  var TOPICS = { saxlama: "Saxlama", tehlukesizlik: "Təhlükəsizlik", baslangic: "Başlanğıc" };
  var SHORT_VIDEO_IDS = { r4ptIQdlhNs: true, "7OZSz-v3grg": true };
  // Videos scheduled for later: allowed only after their publish time (Baku, UTC+4). Same list as scripts/build_blog.py.
  var SCHEDULED_VIDEOS = {
    "L4SvMuCgzlc": "2027-01-03T19:00:00+04:00",
    "Mj6Ilwokiss": "2027-01-05T19:00:00+04:00",
    "JtQfz0ZFIC4": "2027-01-06T19:00:00+04:00",
    "ZyL5pMj6Imw": "2027-01-09T19:00:00+04:00"
  };
  var RESERVED_SLUGS = { admin: 1, blog: 1, assets: 1, icons: 1, scripts: 1, index: 1, kolo: 1 };
  var EM_DASH = "\u2014";
  var LONG_QUEUE_MS = 5 * 60 * 1000;
  var POLL_EVERY_MS = 15000;
  var POLL_MAX_MS = 45 * 60 * 1000;

  var ui = {
    url: "",
    subtitles: "",
    provider: "gemini",
    busy: false,
    log: [],
    problem: null,      // { kind, message, offerDescOnly, offerGrok }
    draft: null,        // { post, video, source, notes: [], createdAt }
    publish: null,      // { state, slug, commitSha, startedAt, message, url, longQueue }
    keysOpen: false,
    keyStatus: {},
    checkingKeys: false
  };
  var pollTimer = null;

  // ---------- small helpers ----------
  function $(s, r) { return (r || document).querySelector(s); }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { n = String(Number(n)); return n.length < 2 ? "0" + n : n; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function store(kind) { try { return kind === "local" ? localStorage : sessionStorage; } catch (e) { return null; } }
  function readStore(key) {
    var s = store("session"), l = store("local"), v = null;
    try { v = s && s.getItem(key); } catch (e) {}
    if (!v) { try { v = l && l.getItem(key); } catch (e2) {} }
    return v || "";
  }
  function writeStore(key, value, remember) {
    try { sessionStorage.removeItem(key); } catch (e) {}
    try { localStorage.removeItem(key); } catch (e2) {}
    try { (remember ? localStorage : sessionStorage).setItem(key, value); } catch (e3) {}
  }
  function removeStore(key) {
    try { sessionStorage.removeItem(key); } catch (e) {}
    try { localStorage.removeItem(key); } catch (e2) {}
  }
  function githubToken() { return readStore(TOKEN_KEY); }
  function isDemo() {
    var pill = $("#mode-pill");
    return !!(pill && pill.classList.contains("is-demo"));
  }
  function bakuToday() {
    var d = new Date(Date.now() + 4 * 3600 * 1000);
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
  }
  function bakuTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    d = new Date(d.getTime() + 4 * 3600 * 1000);
    return pad2(d.getUTCDate()) + "." + pad2(d.getUTCMonth() + 1) + "." + d.getUTCFullYear() + " " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
  }

  // ---------- keys ----------
  function loadKeys() {
    var raw = readStore(KEYS_STORE);
    var k = { youtube: "", gemini: "", grok: "", provider: "gemini", remember: true };
    if (raw) {
      try {
        var p = JSON.parse(raw);
        k.youtube = String(p.youtube || "");
        k.gemini = String(p.gemini || "");
        k.grok = String(p.grok || "");
        k.provider = p.provider === "grok" ? "grok" : "gemini";
        k.remember = p.remember !== false;
      } catch (e) {}
    }
    return k;
  }
  function saveKeys(k) {
    writeStore(KEYS_STORE, JSON.stringify(k), k.remember !== false);
  }

  // ---------- draft autosave ----------
  function saveDraftLocal() {
    try {
      var data = { url: ui.url, subtitles: ui.subtitles, provider: ui.provider, draft: ui.draft };
      localStorage.setItem(DRAFT_STORE, JSON.stringify(data));
    } catch (e) {}
  }
  function loadDraftLocal() {
    try {
      var raw = localStorage.getItem(DRAFT_STORE);
      if (!raw) return;
      var d = JSON.parse(raw);
      ui.url = d.url || "";
      ui.subtitles = d.subtitles || "";
      if (d.provider === "grok" || d.provider === "gemini") ui.provider = d.provider;
      if (d.draft && d.draft.post) ui.draft = d.draft;
    } catch (e) {}
  }
  function savePublishLocal() {
    try {
      if (ui.publish) localStorage.setItem(PUBLISH_STORE, JSON.stringify(ui.publish));
      else localStorage.removeItem(PUBLISH_STORE);
    } catch (e) {}
  }
  function loadPublishLocal() {
    try {
      var raw = localStorage.getItem(PUBLISH_STORE);
      if (raw) ui.publish = JSON.parse(raw);
    } catch (e) {}
  }

  // ---------- errors ----------
  function Problem(kind, message, extra) {
    var e = new Error(message);
    e.problem = true;
    e.kind = kind;
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }
  function log(msg) {
    ui.log.push(msg);
    if (ui.log.length > 30) ui.log.shift();
    render();
  }

  // fetch with retry on network errors, 429 and 5xx
  function fetchRetry(url, options, label, tries) {
    tries = tries || 3;
    var attempt = 0;
    function run() {
      attempt++;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (attempt < tries) { log("Нет интернета, пробую ещё раз (" + attempt + ")..."); return sleep(1500 * attempt).then(run); }
        return Promise.reject(Problem("offline", "Нет подключения к интернету. Проверьте интернет и нажмите кнопку ещё раз. Черновик сохранён в браузере."));
      }
      return fetch(url, options).then(function (res) {
        if ((res.status === 429 || res.status >= 500) && attempt < tries) {
          var wait = 1200 * Math.pow(2, attempt - 1);
          var ra = Number(res.headers && res.headers.get && res.headers.get("retry-after"));
          if (ra > 0 && ra <= 20) wait = ra * 1000;
          log(label + ": временная ошибка " + res.status + ", повтор через " + Math.round(wait / 1000) + " с...");
          return sleep(wait).then(run);
        }
        return res;
      }, function () {
        if (attempt < tries) {
          log(label + ": нет ответа, повтор (" + attempt + ")...");
          return sleep(1200 * Math.pow(2, attempt - 1)).then(run);
        }
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          return Promise.reject(Problem("offline", "Нет подключения к интернету. Проверьте интернет и нажмите кнопку ещё раз. Черновик сохранён в браузере."));
        }
        return Promise.reject(Problem("network", label + ": не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз через минуту."));
      });
    }
    return run();
  }
  function readJson(res) {
    return res.text().then(function (t) { try { return JSON.parse(t); } catch (e) { return {}; } });
  }

  // ---------- YouTube ----------
  function extractYouTubeId(input) {
    var s = String(input || "").trim();
    var res = { id: "", shorts: false };
    if (!s) return res;
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) { res.id = s; return res; }
    var m = s.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|(?:[^\s?#]*[?&]v=)|live\/|embed\/|shorts\/|v\/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i);
    if (!m) m = s.match(/[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
    if (m) { res.id = m[1]; res.shorts = /\/shorts\//i.test(s); }
    return res;
  }
  function isoDurationSeconds(iso) {
    var m = String(iso || "").match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    if (!m) return 0;
    return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0);
  }
  function durationLabel(sec) {
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ":" + pad2(m) + ":" + pad2(s) : m + ":" + pad2(s);
  }
  function youtubeError(status, body) {
    var err = (body && body.error) || {};
    var reason = "";
    if (Array.isArray(err.errors) && err.errors[0]) reason = String(err.errors[0].reason || "");
    var msg = String(err.message || "");
    if (/API key not valid|API_KEY_INVALID|keyInvalid/i.test(msg + reason)) {
      return Problem("yt-key", "Ключ YouTube неверный. Откройте «Ключи для автостатей», вставьте ключ YouTube Data API заново и нажмите «Проверить ключи».");
    }
    if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(reason + msg)) {
      return Problem("yt-disabled", "В проекте Google не включён YouTube Data API v3. Откройте https://console.cloud.google.com/apis/library/youtube.googleapis.com , выберите нужный проект и нажмите Enable, затем повторите.");
    }
    if (/referer|referrer|IP address|blocked/i.test(reason + msg) && status === 403) {
      return Problem("yt-restricted", "Ключ YouTube ограничен и не разрешает запросы с этого сайта. В настройках ключа в Google Cloud в разделе Websites должны быть адреса https://bitkoinaz.github.io/* , а в API restrictions - YouTube Data API v3.");
    }
    if (status === 429 || /quota|rateLimit|dailyLimit/i.test(reason)) {
      return Problem("yt-quota", "Дневной лимит запросов YouTube исчерпан. Лимит обновляется раз в сутки (около 11:00-12:00 по Баку). Попробуйте позже.");
    }
    if (status >= 500) return Problem("yt-server", "Сервис YouTube временно не отвечает. Попробуйте ещё раз через несколько минут.");
    return Problem("yt-other", "YouTube вернул ошибку " + status + ". Проверьте ключ YouTube кнопкой «Проверить ключи».");
  }
  function fetchVideo(id, key) {
    var url = "https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=" + encodeURIComponent(id);
    return fetchRetry(url, { headers: { "X-Goog-Api-Key": key }, cache: "no-store" }, "YouTube").then(function (res) {
      return readJson(res).then(function (body) {
        if (!res.ok) throw youtubeError(res.status, body);
        var item = body.items && body.items[0];
        if (!item) throw Problem("not-found", "YouTube не нашёл это видео. Возможно, оно удалено, закрыто (частное) или ссылка неверная. Проверьте ссылку.");
        var sn = item.snippet || {}, cd = item.contentDetails || {}, st = item.status || {};
        return {
          id: id,
          title: String(sn.title || ""),
          description: String(sn.description || ""),
          publishedAt: String(sn.publishedAt || ""),
          live: String(sn.liveBroadcastContent || "none"),
          duration: String(cd.duration || ""),
          seconds: isoDurationSeconds(cd.duration),
          privacy: String(st.privacyStatus || ""),
          publishAt: String(st.publishAt || ""),
          uploadStatus: String(st.uploadStatus || "")
        };
      });
    });
  }

  // Shorts detection: YouTube serves a portrait "original aspect ratio" thumbnail (oardefault.jpg)
  // for Shorts and returns 404 for regular videos. Duration alone is not used to decide.
  function detectShorts(id, urlSaysShorts) {
    if (urlSaysShorts) return Promise.resolve({ shorts: true, why: "ссылка вида /shorts/" });
    if (SHORT_VIDEO_IDS[id]) return Promise.resolve({ shorts: true, why: "видео есть в списке Shorts" });
    return fetch("https://i.ytimg.com/vi/" + encodeURIComponent(id) + "/oardefault.jpg", { cache: "no-store" }).then(function (res) {
      if (res.status === 404) return { shorts: false };
      if (!res.ok) return { shorts: null };
      return res.blob().then(function (blob) {
        if (typeof createImageBitmap !== "function") return { shorts: true, why: "у видео есть вертикальная обложка Shorts" };
        return createImageBitmap(blob).then(function (bmp) {
          return bmp.height > bmp.width ? { shorts: true, why: "у видео вертикальная обложка Shorts" } : { shorts: false };
        }, function () { return { shorts: true, why: "у видео есть обложка Shorts" }; });
      });
    }, function () { return { shorts: null }; });
  }

  // ---------- timecodes ----------
  function timeToSeconds(t) {
    var p = String(t || "").split(":").map(Number);
    if (p.some(isNaN)) return -1;
    if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
    if (p.length === 2) return p[0] * 60 + p[1];
    return -1;
  }
  function parseTimecodes(text) {
    var out = [];
    String(text || "").split(/\r?\n/).forEach(function (line) {
      var m = line.match(/(?:^|[^\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])\s*(?:[\-\u2013\u2014|:]\s*)?(.*)$/);
      if (!m) return;
      var parts = m[1].split(":");
      var time = parts.length === 3
        ? (Number(parts[0]) > 0 ? Number(parts[0]) + ":" + pad2(parts[1]) + ":" + pad2(parts[2]) : pad2(parts[1]) + ":" + pad2(parts[2]))
        : pad2(parts[0]) + ":" + pad2(parts[1]);
      var label = String(m[2] || "").replace(/^[\]\)\-\u2013\u2014|:\s]+/, "").trim();
      if (!label) return;
      out.push({ time: time, label: cleanText(label) });
    });
    return out;
  }
  function validateChapters(chapters, seconds) {
    var list = (chapters || []).filter(function (c) { return c && String(c.time || "").trim() && String(c.label || "").trim(); });
    if (!list.length) return { ok: true, chapters: [] };
    var prev = -1;
    for (var i = 0; i < list.length; i++) {
      var s = timeToSeconds(list[i].time);
      if (s < 0) return { ok: false, why: "непонятное время «" + list[i].time + "»" };
      if (i === 0 && s !== 0) return { ok: false, why: "первая глава не с 00:00" };
      if (s <= prev) return { ok: false, why: "главы идут не по порядку" };
      if (seconds && s >= seconds) return { ok: false, why: "глава «" + list[i].time + "» позже конца видео" };
      prev = s;
    }
    return { ok: true, chapters: list.map(function (c) { return { time: String(c.time).trim(), label: cleanText(c.label) }; }) };
  }

  // ---------- text cleaning ----------
  var REFERRAL_RE = /(https?:\/\/\S*(?:ref=|referral|\/join\b|invite)\S*)|(\b(?:ref|referral)\s*(?:code|kod|kodu)?\s*[:=]\s*\S+)/i;
  function cleanText(s) {
    return String(s == null ? "" : s).split(EM_DASH).join(" - ").replace(/[ \t]+/g, " ").trim();
  }
  function stripReferral(s) {
    var text = String(s || "");
    var sentences = text.split(/(?<=[.!?])\s+/);
    var kept = sentences.filter(function (x) {
      if (REFERRAL_RE.test(x)) return false;
      if (/referal|referral|реферал/i.test(x) && /(qeydiyyat|link|keçid|kecid|kod)/i.test(x)) return false;
      return true;
    });
    return kept.join(" ").trim();
  }
  function cleanField(s) { return stripReferral(cleanText(s)); }
  function slugifyAz(text) {
    var map = { "\u0259": "e", "\u018f": "e", "\u00f6": "o", "\u00d6": "o", "\u00fc": "u", "\u00dc": "u", "\u011f": "g", "\u011e": "g", "\u015f": "s", "\u015e": "s", "\u00e7": "c", "\u00c7": "c", "\u0131": "i", "\u0130": "i" };
    var s = String(text || "").replace(/[\u0259\u018f\u00f6\u00d6\u00fc\u00dc\u011f\u011e\u015f\u015e\u00e7\u00c7\u0131\u0130]/g, function (c) { return map[c]; });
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
  function uniqueSlug(base, posts) {
    var slug = base || "meqale";
    if (RESERVED_SLUGS[slug]) slug += "-video";
    var taken = {};
    (posts || []).forEach(function (p) { taken[p.slug] = true; });
    if (!taken[slug]) return { slug: slug, changed: false };
    for (var n = 2; n < 100; n++) {
      if (!taken[slug + "-" + n]) return { slug: slug + "-" + n, changed: true };
    }
    return { slug: slug + "-" + Date.now(), changed: true };
  }

  // ---------- prompt ----------
  var ARTICLE_SCHEMA = {
    type: "object",
    properties: {
      title: { type: "string" },
      seo_title: { type: "string" },
      description: { type: "string" },
      summary: { type: "array", items: { type: "string" } },
      learn: { type: "array", items: { type: "string" } },
      chapters: { type: "array", items: { type: "object", properties: { time: { type: "string" }, label: { type: "string" } }, required: ["time", "label"] } },
      conclusion: { type: "string" },
      thumbnail_alt: { type: "string" },
      topic: { type: "string", enum: ["saxlama", "tehlukesizlik", "baslangic"] },
      related: { type: "array", items: { type: "string" } },
      slug: { type: "string" }
    },
    required: ["title", "seo_title", "description", "summary", "learn", "chapters", "conclusion", "thumbnail_alt", "topic", "related", "slug"]
  };
  function buildPrompt(video, posts, opts) {
    var others = (posts || []).filter(function (p) { return p.hidden !== true; }).map(function (p) {
      return "- " + p.slug + " : " + (p.title || "") + " (" + (p.topic || "") + ")";
    }).join("\n");
    var descChapters = parseTimecodes(video.description);
    var lines = [
      "Sən BitkoinAz YouTube kanalının (Azərbaycan dilində kripto kanalı) bloqu üçün məqalə yazırsan.",
      "Məqalə bu videoya aiddir.",
      "",
      "Videonun adı: " + video.title,
      "Videonun uzunluğu: " + durationLabel(video.seconds) + " (" + video.seconds + " saniyə)",
      "Videonun təsviri (YouTube description):",
      video.description || "(təsvir yoxdur)",
      ""
    ];
    if (opts && opts.subtitles) {
      lines.push("Videonun subtitr mətni:", String(opts.subtitles).slice(0, 60000), "");
    }
    if (opts && opts.watchedVideo) lines.push("Videonu özün izlə və yalnız videoda deyilənlərə və göstərilənlərə əsaslan.", "");
    else lines.push("Yalnız yuxarıdakı ad, təsvir" + (opts && opts.subtitles ? ", subtitr" : "") + " və taymkodlara əsaslan. Orada olmayan məlumatı əlavə etmə.", "");
    lines.push(
      "Qaydalar:",
      "1. Bütün mətn Azərbaycan dilində, sadə və aydın olsun, yeni başlayanlar başa düşsün.",
      "2. Şişirtmə, reklama oxşar ifadələr və qazanc vədi olmasın. Maliyyə zəmanəti vermə.",
      "3. Yalnız videodakı faktları yaz. Rəqəmləri uydurma: rəqəm yalnız videoda və ya təsvirdə varsa yazılsın.",
      "4. Uzun tire (em dash) işlətmə, yalnız qısa defis (-) yaz.",
      "5. Referal linkləri, referal kodları və referal linklə qeydiyyata çağırış yazma.",
      "6. Link, heşteq və emoji yazma.",
      "",
      "Sahələr:",
      "- title: məqalənin başlığı, aydın və konkret.",
      "- seo_title: Google üçün başlıq, sonu \" | BitkoinAz\" ilə bitsin, 70 simvoldan qısa.",
      "- description: Google üçün 1-2 cümləlik təsvir.",
      "- summary: 2-4 abzas, hər biri ayrıca sətir kimi massiv elementi.",
      "- learn: izləyicinin öyrənəcəyi 3-7 məqam.",
      descChapters.length >= 2
        ? "- chapters: təsvirdə taymkodlar var, onları olduğu kimi qaytar (time MM:SS, label)."
        : "- chapters: videonun əsas hissələri, time MM:SS formatında, birincisi 00:00, vaxtlar artan sırada və video uzunluğundan az. Əmin deyilsənsə boş massiv.",
      "- conclusion: faydalı qısa yekun, 2-3 cümlə.",
      "- thumbnail_alt: videonun üz şəklinin qısa təsviri.",
      "- topic: saxlama (saxlama, pul kisələri), tehlukesizlik (təhlükəsizlik, fırıldaqlar) və ya baslangic (başlanğıc, dərslər, birjalar).",
      "- related: aşağıdakı mövcud məqalələrdən mövzuca yaxın 1-3 slug. Uyğun yoxdursa boş massiv.",
      "- slug: başlığın latın hərfləri ilə qısa ünvanı, kiçik hərflər və defis.",
      "",
      "Mövcud məqalələr:",
      others || "(yoxdur)"
    );
    if (opts && opts.fixNote) lines.push("", "Əvvəlki cavabda problem var idi: " + opts.fixNote + " Bu dəfə düzgün JSON qaytar.");
    return lines.join("\n");
  }

  // ---------- AI providers ----------
  function geminiError(status, body) {
    var err = (body && body.error) || {};
    var msg = String(err.message || "");
    var reason = "";
    (err.details || []).forEach(function (d) { if (d && d.reason) reason += " " + d.reason; });
    if (/API_KEY_INVALID|API key not valid|API key expired/i.test(msg + reason) || status === 401) {
      return Problem("ai-key", "Ключ Gemini неверный или удалён. Создайте новый ключ в Google AI Studio и вставьте его в «Ключи для автостатей».", { provider: "gemini" });
    }
    if (/referer|referrer/i.test(msg)) {
      return Problem("ai-restricted", "Ключ Gemini ограничен и не разрешает запросы с этого сайта. Проверьте ограничения ключа.", { provider: "gemini" });
    }
    if (status === 403) {
      return Problem("ai-restricted", "Google отказал в доступе к Gemini (ошибка 403). Проверьте, что ключ создан в Google AI Studio и активен. " + (msg ? "Ответ Google: " + msg.slice(0, 160) : ""), { provider: "gemini" });
    }
    if (status === 404) return Problem("ai-model", "Модель Gemini не найдена.", { provider: "gemini", modelMissing: true });
    if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      return Problem("ai-quota", "Бесплатный лимит Gemini на сегодня исчерпан или запросов слишком много. Попробуйте позже (дневной лимит обновляется около 11:00-12:00 по Баку).", { provider: "gemini" });
    }
    if (status >= 500) return Problem("ai-server", "Gemini временно не отвечает.", { provider: "gemini" });
    return Problem("ai-other", "Gemini вернул ошибку " + status + (msg ? ": " + msg.slice(0, 160) : ""), { provider: "gemini" });
  }
  function callGemini(model, key, prompt, video, withVideo) {
    var parts = [{ text: prompt }];
    if (withVideo) parts.push({ file_data: { file_uri: "https://www.youtube.com/watch?v=" + video.id } });
    var body = {
      contents: [{ role: "user", parts: parts }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: ARTICLE_SCHEMA }
    };
    return fetchRetry("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body)
    }, "Gemini (" + model + ")", 3).then(function (res) {
      return readJson(res).then(function (data) {
        if (!res.ok) throw geminiError(res.status, data);
        var cand = data.candidates && data.candidates[0];
        var text = "";
        if (cand && cand.content && Array.isArray(cand.content.parts)) {
          cand.content.parts.forEach(function (p) { if (p && typeof p.text === "string" && !p.thought) text += p.text; });
        }
        if (!text) {
          var why = (cand && cand.finishReason) || (data.promptFeedback && data.promptFeedback.blockReason) || "пустой ответ";
          throw Problem("ai-empty", "Gemini не вернул текст статьи (" + why + ").", { provider: "gemini", badJson: true });
        }
        return text;
      });
    });
  }
  function grokError(status, body) {
    var msg = "";
    if (body) msg = typeof body.error === "string" ? body.error : String((body.error && body.error.message) || body.message || "");
    if (status === 401 || /incorrect api key|invalid api key|unauthorized/i.test(msg)) {
      return Problem("ai-key", "Ключ Grok (xAI) неверный или удалён. Создайте новый ключ на странице API Keys в консоли xAI и вставьте его в «Ключи для автостатей».", { provider: "grok" });
    }
    if (status === 402 || /credit|balance|billing|spend/i.test(msg)) {
      return Problem("ai-credits", "На счёте xAI закончились кредиты. Пополните баланс в консоли xAI (Billing) или выберите Gemini.", { provider: "grok" });
    }
    if (status === 403) {
      if (/credit|balance/i.test(msg)) return Problem("ai-credits", "На счёте xAI закончились кредиты. Пополните баланс в консоли xAI (Billing) или выберите Gemini.", { provider: "grok" });
      return Problem("ai-restricted", "xAI отказал в доступе (ошибка 403). Проверьте ключ Grok и доступ команды к API. " + (msg ? "Ответ xAI: " + msg.slice(0, 160) : ""), { provider: "grok" });
    }
    if (status === 404 || /model not found|does not exist/i.test(msg)) return Problem("ai-model", "Модель Grok не найдена.", { provider: "grok", modelMissing: true });
    if (status === 429) return Problem("ai-quota", "xAI ограничил частоту запросов (слишком много запросов). Подождите минуту и попробуйте ещё раз.", { provider: "grok" });
    if (status >= 500) return Problem("ai-server", "Grok временно не отвечает.", { provider: "grok" });
    return Problem("ai-other", "Grok вернул ошибку " + status + (msg ? ": " + msg.slice(0, 160) : ""), { provider: "grok" });
  }
  function callGrok(model, key, prompt) {
    var body = {
      model: model,
      input: [
        { role: "system", content: "You write blog articles in Azerbaijani and answer only with JSON that matches the schema." },
        { role: "user", content: prompt }
      ],
      text: { format: { type: "json_schema", name: "blog_article", schema: ARTICLE_SCHEMA, strict: true } }
    };
    return fetchRetry("https://api.x.ai/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
      body: JSON.stringify(body)
    }, "Grok (" + model + ")", 3).then(function (res) {
      return readJson(res).then(function (data) {
        if (!res.ok) throw grokError(res.status, data);
        var text = "";
        if (typeof data.output_text === "string") text = data.output_text;
        (data.output || []).forEach(function (item) {
          if (text || !item || item.type !== "message") return;
          (item.content || []).forEach(function (c) { if (c && c.type === "output_text" && typeof c.text === "string") text += c.text; });
        });
        if (!text) throw Problem("ai-empty", "Grok не вернул текст статьи.", { provider: "grok", badJson: true });
        return text;
      });
    });
  }

  function parseArticleJson(text) {
    var s = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    var obj;
    try { obj = JSON.parse(s); } catch (e) {
      var a = s.indexOf("{"), b = s.lastIndexOf("}");
      if (a >= 0 && b > a) { try { obj = JSON.parse(s.slice(a, b + 1)); } catch (e2) { obj = null; } }
    }
    if (!obj || typeof obj !== "object") return { ok: false, why: "ответ не является JSON" };
    var missing = [];
    ["title", "description", "summary", "learn", "conclusion"].forEach(function (k) {
      var v = obj[k];
      if (v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length)) missing.push(k);
    });
    if (missing.length) return { ok: false, why: "не хватает полей: " + missing.join(", ") };
    return { ok: true, data: obj };
  }
  function asArray(v) {
    if (Array.isArray(v)) return v.map(function (x) { return typeof x === "string" ? x : String(x && (x.text || x.label) || ""); });
    if (typeof v === "string") return v.split(/\n+/);
    return [];
  }

  // Try provider models: primary, then fallback. Re-ask on bad JSON.
  function runProvider(provider, keys, video, posts, opts) {
    var models = [AI_MODELS[provider].primary, AI_MODELS[provider].fallback];
    var key = provider === "grok" ? keys.grok : keys.gemini;
    var name = provider === "grok" ? "Grok" : "Gemini";
    if (!key) {
      return Promise.reject(Problem("no-ai-key", "Не указан ключ " + name + ". Откройте «Ключи для автостатей» и вставьте ключ.", { provider: provider, offerDescOnly: true }));
    }
    var lastErr = null;
    function tryModel(mi, fixNote, jsonRetry) {
      if (mi >= models.length) return Promise.reject(lastErr || Problem("ai-failed", name + " не смог написать статью.", { offerDescOnly: true }));
      var model = models[mi];
      var prompt = buildPrompt(video, posts, { subtitles: opts.subtitles, watchedVideo: provider === "gemini", fixNote: fixNote });
      log(name + ": пишу статью моделью " + model + (provider === "gemini" ? " (по самому видео)" : " (по названию, описанию" + (opts.subtitles ? " и субтитрам" : "") + ")") + "...");
      var call = provider === "grok" ? callGrok(model, key, prompt) : callGemini(model, key, prompt, video, true);
      return call.then(function (text) {
        var parsed = parseArticleJson(text);
        if (parsed.ok) return { data: parsed.data, model: model, provider: provider };
        if (!jsonRetry) {
          log(name + ": ответ получился неполным (" + parsed.why + "), прошу переделать...");
          return tryModel(mi, parsed.why, true);
        }
        lastErr = Problem("ai-badjson", name + " дважды вернул неполный ответ.", { offerDescOnly: true });
        log(name + ": модель " + model + " снова вернула неполный ответ.");
        return tryModel(mi + 1, parsed.why, false);
      }, function (err) {
        if (!err || !err.problem) throw err;
        lastErr = err;
        // key problems and credits will not be fixed by another model
        if (["ai-key", "ai-restricted", "ai-credits", "offline"].indexOf(err.kind) !== -1) throw err;
        if (mi + 1 < models.length) {
          log(name + ": модель " + model + " не справилась (" + err.message + "). Пробую запасную модель " + models[mi + 1] + "...");
          return tryModel(mi + 1, null, false);
        }
        err.offerDescOnly = true;
        throw err;
      });
    }
    return tryModel(0, null, false);
  }

  // ---------- GitHub ----------
  function ghFetch(path, options) {
    options = options || {};
    var headers = { "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    var token = githubToken();
    if (token) headers.Authorization = "Bearer " + token;
    if (options.body) headers["Content-Type"] = "application/json";
    return fetchRetry(GH + path, { method: options.method || "GET", headers: headers, body: options.body, cache: "no-store" }, "GitHub", options.tries || 3);
  }
  function ghProblem(res, body) {
    if (res.status === 401) return Problem("gh-token", "Ключ доступа GitHub неверный или срок его действия истёк. Выйдите из админки, создайте новый ключ GitHub и войдите снова. Черновик статьи сохранён в браузере.");
    if (res.status === 403) return Problem("gh-forbidden", "GitHub отказал в доступе. Проверьте, что у ключа GitHub есть право Contents: Read and write для bitkoinaz/bitkoinaz.github.io.");
    if (res.status === 404) return Problem("gh-notfound", "GitHub не нашёл файл или репозиторий. Проверьте ключ доступа GitHub.");
    return Problem("gh-other", "Ошибка GitHub " + res.status + (body && body.message ? ": " + body.message : "") + ".");
  }
  function b64ToUtf8(b64) {
    var bin = atob(String(b64 || "").replace(/\s/g, ""));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function utf8ToB64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function readPosts() {
    if (isDemo() || !githubToken()) {
      return fetch("../blog/posts.json", { cache: "no-store" }).then(function (r) {
        if (!r.ok) throw Problem("posts", "Не удалось загрузить список статей.");
        return r.json();
      }).then(function (d) { return { data: d, sha: "" }; });
    }
    return ghFetch("/contents/blog/posts.json?ref=" + BRANCH).then(function (res) {
      return readJson(res).then(function (info) {
        if (!res.ok) throw ghProblem(res, info);
        return { data: JSON.parse(b64ToUtf8(info.content)), sha: info.sha };
      });
    });
  }

  // ---------- build the post ----------
  function descriptionOnlyArticle(video) {
    var desc = String(video.description || "");
    var paras = desc.split(/\n\s*\n/).map(function (p) { return cleanField(p.replace(/\s*\n\s*/g, " ")); })
      .filter(function (p) { return p && !/^\d{1,2}:\d{2}/.test(p) && !/^https?:\/\/\S+$/.test(p) && !/^(admin|telegram|email)\b/i.test(p); });
    paras = paras.filter(function (p) { return parseTimecodes(p).length === 0; });
    var summary = paras.slice(0, 4);
    var title = cleanField(video.title);
    if (!summary.length) summary = [title];
    if (summary.length < 2) summary.push("Bu məqalədə \"" + title + "\" videosunun əsas mövzusu qısa izah olunur.");
    var learn = [];
    paras.join(" ").split(/(?<=[.!?])\s+/).forEach(function (s) { if (s.length > 25 && learn.length < 5) learn.push(s.trim()); });
    if (!learn.length) learn.push(title);
    return {
      title: title,
      seo_title: title + " | BitkoinAz",
      description: summary[0].slice(0, 300),
      summary: summary,
      learn: learn,
      chapters: [],
      conclusion: "Videonun tam izahını yuxarıdakı pleyerdə izləyə bilərsən.",
      thumbnail_alt: "BitkoinAz videosunun üz şəkli: " + title,
      topic: "baslangic",
      related: [],
      slug: slugifyAz(title)
    };
  }

  function assemblePost(ai, video, posts, source) {
    var notes = [];
    var today = bakuToday();
    var title = cleanField(ai.title) || cleanField(video.title);
    var summary = asArray(ai.summary).map(cleanField).filter(Boolean);
    if (summary.length > 4) { summary = summary.slice(0, 4); notes.push("Вступление сокращено до 4 абзацев."); }
    if (summary.length === 1) summary.push("Bu məqalədə \"" + title + "\" videosunun əsas mövzusu izah olunur.");
    if (!summary.length) summary = [title, "Bu məqalədə videonun əsas mövzusu izah olunur."];
    var learn = asArray(ai.learn).map(cleanField).filter(Boolean);
    if (!learn.length) learn = [title];

    var descCh = parseTimecodes(video.description);
    var chapters = [];
    if (descCh.length >= 2) {
      var v1 = validateChapters(descCh, video.seconds);
      if (v1.ok) { chapters = v1.chapters; notes.push("Главы взяты из таймкодов в описании видео."); }
      else {
        notes.push("Таймкоды в описании не прошли проверку (" + v1.why + "), главы взяты из ответа ИИ или оставлены пустыми.");
        var v2 = validateChapters(normalizeAiChapters(ai.chapters), video.seconds);
        if (v2.ok) chapters = v2.chapters;
      }
    } else {
      var v3 = validateChapters(normalizeAiChapters(ai.chapters), video.seconds);
      if (v3.ok) chapters = v3.chapters;
      else notes.push("Главы от ИИ не прошли проверку (" + v3.why + ") и убраны. Их можно добавить вручную.");
    }

    var topic = String(ai.topic || "").trim();
    if (!TOPICS[topic]) topic = "baslangic";
    var slugs = {};
    posts.forEach(function (p) { if (p.hidden !== true) slugs[p.slug] = true; });
    var related = asArray(ai.related).map(function (s) { return String(s).trim(); }).filter(function (s, i, arr) { return slugs[s] && arr.indexOf(s) === i; }).slice(0, 3);

    var base = slugifyAz(ai.slug || "") || slugifyAz(title);
    var u = uniqueSlug(base, posts);
    if (u.changed) notes.push("Адрес «" + base + "» уже занят, поэтому выбран «" + u.slug + "».");

    var post = {
      slug: u.slug,
      title: title,
      seo_title: cleanField(ai.seo_title) || (title + " | BitkoinAz"),
      description: cleanField(ai.description) || summary[0],
      date: today,
      updated: today,
      youtube_id: video.id,
      youtube_title: cleanText(video.title),
      youtube_published: video.publishedAt,
      duration: video.duration,
      duration_label: durationLabel(video.seconds),
      thumbnail: "https://i.ytimg.com/vi/" + video.id + "/maxresdefault.jpg",
      thumbnail_alt: cleanField(ai.thumbnail_alt) || title,
      summary: summary,
      learn: learn,
      chapters: chapters,
      conclusion: cleanField(ai.conclusion) || ("Videonun tam izahını yuxarıdakı pleyerdə izləyə bilərsən."),
      related: related,
      topic: topic
    };
    var all = JSON.stringify(post);
    if (all.indexOf(EM_DASH) !== -1) post = JSON.parse(all.split(EM_DASH).join("-"));
    if (JSON.stringify(ai).indexOf(EM_DASH) !== -1) notes.push("Длинное тире заменено на короткий дефис.");
    if (REFERRAL_RE.test(JSON.stringify(ai)) || /referal link|referral link/i.test(JSON.stringify(ai))) notes.push("Реферальные ссылки или упоминания реферальной регистрации убраны из текста.");
    return { post: post, notes: notes, source: source };
  }
  function normalizeAiChapters(ch) {
    if (!Array.isArray(ch)) return [];
    return ch.map(function (c) {
      if (typeof c === "string") {
        var p = parseTimecodes(c);
        return p[0] || null;
      }
      return c && typeof c === "object" ? { time: String(c.time || ""), label: String(c.label || "") } : null;
    }).filter(Boolean);
  }

  // ---------- main: create article ----------
  var lastContext = null;
  function createArticle(mode) {
    if (ui.busy) return;
    ui.problem = null;
    ui.log = [];
    var keys = loadKeys();
    var parsed = extractYouTubeId(ui.url);
    if (!parsed.id) {
      ui.problem = { kind: "bad-url", message: "Не удалось распознать ссылку. Вставьте ссылку вида https://youtu.be/... или https://www.youtube.com/watch?v=..." };
      render();
      return;
    }
    if (!keys.youtube) {
      ui.problem = { kind: "no-yt-key", message: "Не указан ключ YouTube Data API. Откройте «Ключи для автостатей», вставьте ключ и нажмите «Проверить ключи»." };
      ui.keysOpen = true;
      render();
      return;
    }
    ui.busy = true;
    render();
    var video, posts;
    log("Получаю данные видео с YouTube...");
    fetchVideo(parsed.id, keys.youtube).then(function (v) {
      video = v;
      if (v.privacy === "private") {
        if (v.publishAt) throw Problem("scheduled", "Это видео запланировано на " + bakuTime(v.publishAt) + " (Баку) и ещё не открыто. Статью можно сделать только после выхода видео.");
        throw Problem("private", "Это видео закрытое (частное). Статьи пишутся только для открытых видео.");
      }
      if (v.privacy === "unlisted") throw Problem("unlisted", "Это видео доступно только по ссылке (unlisted), а не открыто всем. Статьи пишутся только для открытых видео.");
      if (v.live === "upcoming") throw Problem("scheduled", "Это запланированная трансляция, она ещё не прошла. Дождитесь выхода.");
      var sched = SCHEDULED_VIDEOS[v.id];
      if (sched && Date.now() < new Date(sched).getTime()) {
        throw Problem("scheduled", "Это видео запланировано на " + bakuTime(sched) + " (Баку). Статью можно сделать только после выхода видео.");
      }
      if (v.seconds && v.seconds < 60) throw Problem("shorts", "Видео короче 60 секунд. Shorts и короткие видео в блог не публикуются.");
      log("Видео: «" + v.title + "», " + durationLabel(v.seconds) + ", открытое. Проверяю, не Shorts ли это...");
      return detectShorts(v.id, parsed.shorts);
    }).then(function (sd) {
      if (sd.shorts === true) throw Problem("shorts", "Это Shorts (" + sd.why + "). Shorts в блог не публикуются.");
      if (sd.shorts === null) throw Problem("shorts-unknown", "Не удалось проверить, не Shorts ли это видео (не загрузилась обложка). Проверьте интернет и попробуйте ещё раз. Shorts в блог публиковать нельзя.");
      if (/#shorts?\b/i.test(video.title + " " + video.description)) throw Problem("shorts", "В названии или описании видео есть #shorts. Shorts в блог не публикуются.");
      return readPosts();
    }).then(function (res) {
      posts = (res.data && res.data.posts) || [];
      var dup = posts.filter(function (p) { return p.youtube_id === video.id; })[0];
      if (dup) throw Problem("duplicate", "Для этого видео уже есть статья «" + (dup.title || dup.slug) + "» (/blog/" + dup.slug + "/). Вторая статья для того же видео не нужна.");
      lastContext = { video: video, posts: posts };
      if (mode === "description") {
        log("Собираю статью только из описания видео...");
        return { data: descriptionOnlyArticle(video), provider: "description", model: "" };
      }
      return runProvider(ui.provider, keys, video, posts, { subtitles: ui.subtitles });
    }).then(function (result) {
      finishDraft(result, video, posts);
    }).catch(function (err) {
      ui.busy = false;
      var p = err && err.problem ? err : Problem("unknown", "Непредвиденная ошибка: " + (err && err.message ? err.message : err));
      var problem = { kind: p.kind, message: p.message, offerDescOnly: !!p.offerDescOnly && !!lastContext && lastContext.video === video };
      // Gemini failed and Grok key exists: offer paid Grok, never switch silently.
      if (problem.offerDescOnly && ui.provider === "gemini" && keys.grok && mode !== "description") problem.offerGrok = true;
      // Grok failed and Gemini key exists: try free Gemini automatically.
      if (problem.offerDescOnly && ui.provider === "grok" && keys.gemini && mode !== "description" && mode !== "gemini-fallback" && lastContext) {
        log("Grok не справился. Пробую бесплатный Gemini...");
        ui.busy = true;
        return runProvider("gemini", keys, video, posts, { subtitles: ui.subtitles }).then(function (r) {
          finishDraft(r, video, posts, "Grok не смог написать статью, поэтому использован Gemini.");
        }, function (err2) {
          ui.busy = false;
          problem.message += " Gemini тоже не справился: " + (err2 && err2.message ? err2.message : "");
          ui.problem = problem;
          render();
        });
      }
      ui.problem = problem;
      render();
    });
  }
  function finishDraft(result, video, posts, extraNote) {
    var src = result.provider === "description" ? "описание видео" : (result.provider === "grok" ? "Grok" : "Gemini") + ", модель " + result.model;
    var built = assemblePost(result.data, video, posts, src);
    if (extraNote) built.notes.unshift(extraNote);
    if (result.provider === "description") built.notes.unshift("Статья собрана только из описания видео. Прочитайте и поправьте текст перед публикацией.");
    if (result.provider === "grok") built.notes.unshift("Grok не смотрит само видео: статья написана по названию, описанию" + (ui.subtitles ? " и субтитрам" : "") + ".");
    ui.draft = { post: built.post, video: { id: video.id, seconds: video.seconds, title: video.title }, source: src, notes: built.notes, createdAt: new Date().toISOString() };
    ui.busy = false;
    ui.problem = null;
    saveDraftLocal();
    log("Статья готова. Проверьте текст и нажмите «Опубликовать».");
    render();
  }
  function grokFallback() {
    if (!lastContext || ui.busy) return;
    var keys = loadKeys();
    ui.busy = true; ui.problem = null;
    render();
    runProvider("grok", keys, lastContext.video, lastContext.posts, { subtitles: ui.subtitles }).then(function (r) {
      finishDraft(r, lastContext.video, lastContext.posts, "По вашему выбору статья написана через Grok (платный).");
    }, function (err) {
      ui.busy = false;
      ui.problem = { kind: err.kind || "ai", message: err.message, offerDescOnly: true };
      render();
    });
  }

  // ---------- publish ----------
  function draftErrors(p) {
    var errors = [];
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(p.slug || ""))) errors.push("адрес (slug) должен состоять из латинских букв, цифр и дефисов");
    if (!String(p.title || "").trim()) errors.push("нет заголовка");
    var s = p.summary || [];
    if (s.length < 2 || s.length > 4) errors.push("во вступлении должно быть от 2 до 4 абзацев");
    if (!(p.learn || []).length) errors.push("заполните «Что узнает зритель»");
    ["seo_title", "description", "conclusion", "thumbnail_alt"].forEach(function (k) { if (!String(p[k] || "").trim()) errors.push("не заполнено поле " + k); });
    if (JSON.stringify(p).indexOf(EM_DASH) !== -1) errors.push("есть длинное тире, замените на дефис");
    return errors;
  }
  function publishDraft() {
    if (!ui.draft || ui.busy) return;
    if (isDemo() || !githubToken()) {
      ui.problem = { kind: "demo", message: "В демо-режиме публиковать нельзя. Выйдите и войдите с ключом доступа GitHub. Черновик сохранён." };
      render(); return;
    }
    var post = ui.draft.post;
    var errs = draftErrors(post);
    if (errs.length) { ui.problem = { kind: "draft", message: "Перед публикацией исправьте: " + errs.join("; ") + "." }; render(); return; }
    ui.busy = true; ui.problem = null;
    log("Публикую: проверяю свежий список статей на GitHub...");
    var finalSlug = post.slug;
    var attempt = 0;
    var startedAt = new Date().toISOString();
    function attemptPut() {
      attempt++;
      return readPosts().then(function (live) {
        var posts = (live.data && live.data.posts) || [];
        var dup = posts.filter(function (p) { return p.youtube_id === post.youtube_id; })[0];
        if (dup) throw Problem("duplicate", "Для этого видео уже есть статья «" + (dup.title || dup.slug) + "». Публикация отменена.");
        var u = uniqueSlug(post.slug, posts);
        if (u.changed) { log("Адрес «" + post.slug + "» уже занят на сайте, использую «" + u.slug + "»."); post.slug = u.slug; }
        finalSlug = post.slug;
        var known = {};
        posts.forEach(function (p) { known[p.slug] = true; });
        post.related = (post.related || []).filter(function (s) { return known[s] && s !== post.slug; });
        // Re-check Shorts right before writing.
        return detectShorts(post.youtube_id, false).then(function (sd) {
          if (sd.shorts !== false || SHORT_VIDEO_IDS[post.youtube_id]) throw Problem("shorts", "Не удалось подтвердить, что это не Shorts. Публикация отменена.");
          var next = JSON.parse(JSON.stringify(live.data || {}));
          if (!Array.isArray(next.posts)) next.posts = [];
          next.posts.unshift(JSON.parse(JSON.stringify(post)));
          var body = { message: "Admin: add blog article " + post.slug, content: utf8ToB64(JSON.stringify(next, null, 2) + "\n"), branch: BRANCH, sha: live.sha };
          return ghFetch("/contents/blog/posts.json", { method: "PUT", body: JSON.stringify(body) }).then(function (res) {
            return readJson(res).then(function (info) {
              if ((res.status === 409 || res.status === 422) && attempt < 4) {
                log("Список статей на GitHub только что изменился. Загружаю свежую версию и добавляю только новую статью...");
                return sleep(800).then(attemptPut);
              }
              if (!res.ok) throw ghProblem(res, info);
              return info;
            });
          });
        });
      });
    }
    attemptPut().then(function (info) {
      ui.busy = false;
      ui.publish = { state: "saved", slug: finalSlug, commitSha: info && info.commit ? info.commit.sha : "", startedAt: startedAt, message: "", url: SITE + "/blog/" + finalSlug + "/", longQueue: false };
      ui.draft = null;
      saveDraftLocal();
      savePublishLocal();
      log("Статья сохранена на GitHub. Жду, пока GitHub соберёт страницу...");
      render();
      schedulePoll(1000);
      refreshAdminPosts();
    }, function (err) {
      ui.busy = false;
      ui.problem = { kind: err.kind || "publish", message: (err && err.message) || "Не удалось опубликовать." };
      saveDraftLocal();
      render();
    });
  }
  function refreshAdminPosts() {
    // Reload admin data so the new article appears in the list, unless there are unsaved edits.
    var st = $("#save-state");
    var dirty = st && st.classList.contains("is-dirty");
    if (dirty) return;
    var btn = $("#reload-btn");
    if (btn) btn.click();
  }

  function schedulePoll(ms) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(checkPublish, ms);
  }
  function setPublish(state, message) {
    if (!ui.publish) return;
    ui.publish.state = state;
    if (message != null) ui.publish.message = message;
    savePublishLocal();
    render();
  }
  function checkPublish() {
    var pb = ui.publish;
    if (!pb || pb.state === "published" || pb.state === "failed") return;
    var elapsed = Date.now() - new Date(pb.startedAt).getTime();
    var articleUrl = SITE + "/blog/" + pb.slug + "/?v=" + Date.now();
    fetch(articleUrl, { cache: "no-store" }).then(function (r) { return r.status; }, function () { return 0; }).then(function (status) {
      if (status === 200) {
        setPublish("published", "");
        return;
      }
      if (!githubToken()) { setPublish(pb.state, ""); return schedulePoll(POLL_EVERY_MS); }
      return ghFetch("/actions/runs?branch=" + BRANCH + "&per_page=20", { tries: 2 }).then(function (res) {
        if (res.status === 403 || res.status === 404) {
          // Token cannot read Actions: judge by time and page only.
          return fallbackByCommits(elapsed);
        }
        return readJson(res).then(function (data) {
          var runs = (data.workflow_runs || []).filter(function (r) {
            return new Date(r.created_at).getTime() >= new Date(pb.startedAt).getTime() - 60000;
          });
          var build = runs.filter(function (r) { return r.name === "Build blog"; })[0];
          var pages = runs.filter(function (r) { return /pages build and deployment/i.test(r.name); });
          var failed = null;
          if (build && build.status === "completed" && build.conclusion !== "success" && build.conclusion !== "skipped") failed = build;
          var pagesFailed = pages.filter(function (r) { return r.status === "completed" && ["failure", "timed_out"].indexOf(r.conclusion) !== -1; })[0];
          if (failed) {
            setPublish("failed", "Сборка страниц блога на GitHub завершилась с ошибкой (" + failed.conclusion + "). Статья сохранена в blog/posts.json, но страница не собрана. Подробности: " + failed.html_url);
            return;
          }
          if (pagesFailed && build && build.status === "completed") {
            setPublish("failed", "GitHub не смог опубликовать сайт (Pages: " + pagesFailed.conclusion + "). Статья сохранена. Подробности: " + pagesFailed.html_url);
            return;
          }
          var state = "queued";
          var active = runs.filter(function (r) { return r.status === "in_progress"; }).length;
          if (active) state = "building";
          else if (build && build.status === "completed" && build.conclusion === "success") state = "building";
          var longQ = state === "queued" && elapsed > LONG_QUEUE_MS;
          ui.publish.longQueue = longQ;
          setPublish(state, "");
          if (elapsed < POLL_MAX_MS) schedulePoll(POLL_EVERY_MS);
          else { ui.publish.longQueue = true; savePublishLocal(); render(); }
        });
      }, function () {
        if (elapsed < POLL_MAX_MS) schedulePoll(POLL_EVERY_MS);
      });
    });
  }
  function fallbackByCommits(elapsed) {
    return ghFetch("/commits?sha=" + BRANCH + "&per_page=10", { tries: 2 }).then(function (res) {
      return readJson(res).then(function (list) {
        var pb = ui.publish;
        var rebuilt = Array.isArray(list) && list.some(function (c) {
          return c && c.commit && /Rebuild blog pages/.test(c.commit.message || "") && new Date(c.commit.committer.date).getTime() >= new Date(pb.startedAt).getTime() - 60000;
        });
        var state = rebuilt ? "building" : "queued";
        pb.longQueue = state === "queued" && elapsed > LONG_QUEUE_MS;
        pb.actionsUnavailable = true;
        setPublish(state, "");
        if (elapsed < POLL_MAX_MS) schedulePoll(POLL_EVERY_MS);
      });
    }, function () { if (elapsed < POLL_MAX_MS) schedulePoll(POLL_EVERY_MS); });
  }

  // ---------- key check ----------
  function checkKeys() {
    if (ui.checkingKeys) return;
    var keys = readKeyInputs();
    saveKeys(keys);
    ui.checkingKeys = true;
    ui.keyStatus = {};
    render();
    var jobs = [];
    if (!keys.youtube) ui.keyStatus.youtube = { ok: false, text: "Ключ не указан." };
    else jobs.push(fetchRetry("https://www.googleapis.com/youtube/v3/videos?part=id&id=AVD-_ZyxWIo", { headers: { "X-Goog-Api-Key": keys.youtube }, cache: "no-store" }, "YouTube", 2).then(function (res) {
      return readJson(res).then(function (b) {
        if (res.ok) ui.keyStatus.youtube = { ok: true, text: "Ключ YouTube работает." };
        else ui.keyStatus.youtube = { ok: false, text: youtubeError(res.status, b).message };
      });
    }, function (e) { ui.keyStatus.youtube = { ok: false, text: e.message }; }));
    if (!keys.gemini) ui.keyStatus.gemini = { ok: null, text: "Ключ не указан." };
    else jobs.push(fetchRetry("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": keys.gemini }, cache: "no-store" }, "Gemini", 2).then(function (res) {
      return readJson(res).then(function (b) {
        if (res.ok) ui.keyStatus.gemini = { ok: true, text: "Ключ Gemini работает." };
        else ui.keyStatus.gemini = { ok: false, text: geminiError(res.status, b).message };
      });
    }, function (e) { ui.keyStatus.gemini = { ok: false, text: e.message }; }));
    if (!keys.grok) ui.keyStatus.grok = { ok: null, text: "Ключ не указан (необязательно)." };
    else jobs.push(fetchRetry("https://api.x.ai/v1/models", { headers: { "Authorization": "Bearer " + keys.grok }, cache: "no-store" }, "Grok", 2).then(function (res) {
      return readJson(res).then(function (b) {
        if (res.ok) ui.keyStatus.grok = { ok: true, text: "Ключ Grok работает. Баланс кредитов проверяется только при создании статьи." };
        else ui.keyStatus.grok = { ok: false, text: grokError(res.status, b).message };
      });
    }, function (e) { ui.keyStatus.grok = { ok: false, text: e.message }; }));
    Promise.all(jobs).then(function () { ui.checkingKeys = false; render(); });
  }
  function readKeyInputs() {
    var k = loadKeys();
    var y = $("#auto-key-youtube"), g = $("#auto-key-gemini"), x = $("#auto-key-grok"), r = $("#auto-key-remember");
    if (y) k.youtube = y.value.trim();
    if (g) k.gemini = g.value.trim();
    if (x) k.grok = x.value.trim();
    if (r) k.remember = r.checked;
    return k;
  }

  // ---------- rendering ----------
  function statusClass(kind) { return kind ? " is-" + kind : ""; }
  function renderKeys() {
    var k = loadKeys();
    var html = '<details class="tech-fields auto-keys" id="auto-keys"' + (ui.keysOpen ? " open" : "") + '><summary>Ключи для автостатей (YouTube, Gemini, Grok)</summary><div class="tech-fields-body">';
    html += '<p class="hint">Ключи хранятся только в этом браузере, как ключ доступа GitHub, и не попадают на сайт. Никому их не отправляйте.</p>';
    html += '<div class="grid-2"><label class="field"><span>Ключ YouTube Data API</span><input type="password" id="auto-key-youtube" value="' + esc(k.youtube) + '" autocomplete="off" spellcheck="false"></label>' +
      '<label class="field"><span>Ключ Gemini (Google AI Studio)</span><input type="password" id="auto-key-gemini" value="' + esc(k.gemini) + '" autocomplete="off" spellcheck="false"></label></div>';
    html += '<label class="field"><span>Ключ Grok (xAI API), необязательно</span><input type="password" id="auto-key-grok" value="' + esc(k.grok) + '" autocomplete="off" spellcheck="false"></label>';
    html += '<label class="check"><input type="checkbox" id="auto-key-remember"' + (k.remember ? " checked" : "") + '><span>Запомнить ключи в этом браузере</span></label>';
    html += '<div class="row-actions auto-actions"><button type="button" class="btn btn-sm btn-primary" data-auto="check-keys"' + (ui.checkingKeys ? " disabled" : "") + '>' + (ui.checkingKeys ? "Проверяю..." : "Проверить ключи") + '</button>' +
      '<button type="button" class="btn btn-sm" data-auto="save-keys">Сохранить ключи</button>' +
      '<button type="button" class="btn btn-sm btn-danger" data-auto="clear-keys">Удалить ключи из браузера</button></div>';
    [["youtube", "YouTube"], ["gemini", "Gemini"], ["grok", "Grok"]].forEach(function (pair) {
      var s = ui.keyStatus[pair[0]];
      if (s) html += '<p class="yt-status' + (s.ok === true ? " is-ok" : s.ok === false ? " is-error" : "") + '">' + esc(pair[1] + ": " + s.text) + "</p>";
    });
    html += "</div></details>";
    return html;
  }
  function field(label, key, value, opts) {
    opts = opts || {};
    if (opts.area) return '<label class="field"><span>' + esc(label) + '</span><textarea data-draft="' + key + '" rows="' + (opts.rows || 3) + '">' + esc(value) + "</textarea></label>";
    return '<label class="field"><span>' + esc(label) + '</span><input type="text" data-draft="' + key + '" value="' + esc(value) + '"></label>';
  }
  function renderDraft() {
    var d = ui.draft;
    if (!d) return "";
    var p = d.post;
    var html = '<div class="auto-draft" id="auto-draft"><div class="editor-head"><h3>Готовая статья: проверьте перед публикацией</h3><span class="hint">Источник: ' + esc(d.source) + "</span></div>";
    if (d.notes && d.notes.length) html += '<ul class="auto-notes">' + d.notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul>";
    html += '<div class="auto-preview"><img src="' + esc(p.thumbnail) + '" alt="" onerror="this.onerror=null;this.src=this.src.replace(\'maxresdefault\',\'hqdefault\')"><div><strong>' + esc(p.youtube_title) + '</strong><div class="hint">Длительность ' + esc(p.duration_label) + ' · адрес: /blog/' + esc(p.slug) + "/</div></div></div>";
    html += field("Заголовок статьи", "title", p.title);
    html += '<div class="grid-2">' + field("Заголовок для Google (seo_title)", "seo_title", p.seo_title) + '<label class="field"><span>Тема</span><select data-draft="topic">' +
      Object.keys(TOPICS).map(function (k) { return '<option value="' + k + '"' + (p.topic === k ? " selected" : "") + ">" + esc(TOPICS[k]) + "</option>"; }).join("") + "</select></label></div>";
    html += field("Краткое описание (description)", "description", p.description, { area: true, rows: 2 });
    html += field("Вступление (summary): один абзац на строку, 2-4 абзаца", "summary", (p.summary || []).join("\n"), { area: true, rows: 5 });
    html += field("Что узнает зритель (learn): один пункт на строку", "learn", (p.learn || []).join("\n"), { area: true, rows: 6 });
    html += field("Главы: одна на строку, например 00:00 Giriş", "chapters", (p.chapters || []).map(function (c) { return c.time + " " + c.label; }).join("\n"), { area: true, rows: 4 });
    html += field("Заключение (conclusion)", "conclusion", p.conclusion, { area: true, rows: 3 });
    html += '<div class="grid-2">' + field("Адрес статьи (slug)", "slug", p.slug) + field("Описание обложки (alt)", "thumbnail_alt", p.thumbnail_alt) + "</div>";
    var others = [];
    html += '<p class="hint">Похожие статьи: ' + esc((p.related || []).join(", ") || "нет") + ". Предупреждение об рисках, ссылка на видео и ссылки на Telegram добавляются на страницу автоматически.</p>";
    html += '<div class="row-actions auto-actions"><button type="button" class="btn btn-primary" data-auto="publish"' + (ui.busy ? " disabled" : "") + '>Опубликовать</button>' +
      '<button type="button" class="btn btn-danger" data-auto="discard-draft"' + (ui.busy ? " disabled" : "") + ">Удалить черновик</button></div></div>";
    return html;
  }
  function renderPublish() {
    var pb = ui.publish;
    if (!pb) return "";
    var labels = { saved: "сохранено на GitHub, жду сборку", queued: "в очереди", building: "собирается", published: "опубликовано", failed: "ошибка сборки" };
    var html = '<div class="auto-publish is-' + esc(pb.state) + '" id="auto-publish"><strong>Публикация статьи:</strong> <span class="auto-state">' + esc(labels[pb.state] || pb.state) + "</span>";
    if (pb.state === "published") html += '<p><a href="' + esc(pb.url) + '" target="_blank" rel="noopener">' + esc(pb.url) + "</a></p>";
    else if (pb.state !== "failed") html += "<p class=\"hint\">Обычно это занимает 1-3 минуты. Страницу можно закрыть: проверка продолжится при следующем открытии.</p>";
    if (pb.longQueue && pb.state !== "published" && pb.state !== "failed") html += '<p class="yt-status is-warn">Сборка долго стоит в очереди. Задержка на стороне GitHub, статья уже сохранена и появится, когда очередь дойдёт до неё.</p>';
    if (pb.message) html += '<p class="yt-status is-error">' + esc(pb.message) + "</p>";
    html += '<div class="row-actions"><button type="button" class="btn btn-sm" data-auto="hide-publish">Скрыть</button>' +
      (pb.state !== "published" && pb.state !== "failed" ? '<button type="button" class="btn btn-sm" data-auto="recheck">Проверить сейчас</button>' : "") + "</div></div>";
    return html;
  }
  function renderPanel() {
    var html = '<div class="auto-article glass card" id="auto-article">';
    html += '<div class="editor-head"><h3>Автоматическая статья по ссылке YouTube</h3></div>';
    html += '<p class="hint">Вставьте ссылку на длинное видео и нажмите «Создать статью». Готовую статью можно проверить и поправить, затем нажать «Опубликовать». Shorts не публикуются.</p>';
    html += renderKeys();
    html += '<label class="field"><span>Ссылка на YouTube видео</span><input type="text" id="auto-url" value="' + esc(ui.url) + '" placeholder="https://youtu.be/... или https://www.youtube.com/watch?v=..." autocomplete="off" spellcheck="false"></label>';
    html += '<div class="auto-provider"><span class="field-label">Кто пишет статью</span><div class="auto-provider-options">' +
      '<label class="check"><input type="radio" name="auto-provider" value="gemini"' + (ui.provider === "gemini" ? " checked" : "") + '><span>Gemini (бесплатно, смотрит само видео)</span></label>' +
      '<label class="check"><input type="radio" name="auto-provider" value="grok"' + (ui.provider === "grok" ? " checked" : "") + '><span>Grok (платный API xAI)</span></label></div>';
    if (ui.provider === "grok") {
      html += '<p class="hint">Grok не может смотреть видео с YouTube: он пишет статью по названию, описанию и таймкодам. Если вставить субтитры, статья будет точнее. Запросы Grok оплачиваются кредитами xAI.</p>';
      html += '<label class="field"><span>Субтитры видео (необязательно)</span><textarea id="auto-subtitles" rows="3" placeholder="Вставьте сюда текст субтитров, если есть">' + esc(ui.subtitles) + "</textarea></label>";
    }
    html += "</div>";
    html += '<div class="row-actions auto-actions"><button type="button" class="btn btn-gold" data-auto="create"' + (ui.busy ? " disabled" : "") + ">" + (ui.busy ? "Работаю..." : "Создать статью") + "</button></div>";
    if (ui.log.length) html += '<ol class="auto-log">' + ui.log.map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ol>";
    if (ui.problem) {
      html += '<div class="auto-problem" id="auto-problem"><p class="yt-status is-error">' + esc(ui.problem.message) + "</p>";
      if (ui.problem.offerGrok || ui.problem.offerDescOnly) {
        html += '<div class="row-actions">';
        if (ui.problem.offerGrok) html += '<button type="button" class="btn btn-sm" data-auto="use-grok">Попробовать через Grok (платно)</button>';
        if (ui.problem.offerDescOnly) html += '<button type="button" class="btn btn-sm" data-auto="desc-only">Продолжить только по описанию</button>';
        html += "</div>";
      }
      html += "</div>";
    }
    html += renderDraft();
    html += renderPublish();
    html += "</div>";
    return html;
  }
  var rendering = false;
  function render() {
    var panel = $("#panel-blog");
    if (!panel) return;
    var old = $("#auto-article");
    var active = document.activeElement;
    var focusId = active && old && old.contains(active) ? (active.id || "") : "";
    var focusDraft = active && old && old.contains(active) ? active.getAttribute("data-draft") : null;
    var selStart = focusId || focusDraft ? active.selectionStart : null;
    rendering = true;
    if (old) old.outerHTML = renderPanel();
    else panel.insertAdjacentHTML("afterbegin", renderPanel());
    rendering = false;
    var again = focusId ? document.getElementById(focusId) : (focusDraft ? $('[data-draft="' + focusDraft + '"]') : null);
    if (again) {
      again.focus();
      try { if (selStart != null && again.setSelectionRange) again.setSelectionRange(selStart, selStart); } catch (e) {}
    }
  }

  // ---------- draft editing ----------
  function onDraftInput(el) {
    if (!ui.draft) return;
    var key = el.getAttribute("data-draft");
    var p = ui.draft.post;
    var v = el.value;
    if (key === "summary" || key === "learn") p[key] = v.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
    else if (key === "chapters") p.chapters = parseTimecodes(v);
    else if (key === "topic") p.topic = TOPICS[v] ? v : "baslangic";
    else p[key] = v;
    saveDraftLocal();
  }

  function onClick(e) {
    var b = e.target.closest && e.target.closest("[data-auto]");
    if (!b) return;
    var a = b.getAttribute("data-auto");
    if (a === "create") { var u = $("#auto-url"); if (u) ui.url = u.value; var s = $("#auto-subtitles"); if (s) ui.subtitles = s.value; saveDraftLocal(); createArticle(""); }
    else if (a === "desc-only") createArticle("description");
    else if (a === "use-grok") {
      if (confirm("Grok работает через платный API xAI, запросы списываются с кредитов. Продолжить через Grok?")) grokFallback();
    }
    else if (a === "publish") publishDraft();
    else if (a === "discard-draft") { if (confirm("Удалить черновик статьи?")) { ui.draft = null; saveDraftLocal(); render(); } }
    else if (a === "check-keys") checkKeys();
    else if (a === "save-keys") { var k = readKeyInputs(); saveKeys(k); ui.keyStatus = { youtube: { ok: null, text: "Ключи сохранены в этом браузере." } }; render(); }
    else if (a === "clear-keys") { if (confirm("Удалить ключи YouTube, Gemini и Grok из этого браузера?")) { removeStore(KEYS_STORE); ui.keyStatus = {}; render(); } }
    else if (a === "hide-publish") { ui.publish = null; savePublishLocal(); render(); }
    else if (a === "recheck") checkPublish();
  }
  function onInput(e) {
    var el = e.target;
    if (!el) return;
    if (el.id === "auto-url") { ui.url = el.value; saveDraftLocal(); }
    else if (el.id === "auto-subtitles") { ui.subtitles = el.value; saveDraftLocal(); }
    else if (el.getAttribute && el.getAttribute("data-draft")) onDraftInput(el);
  }
  function onChange(e) {
    var el = e.target;
    if (!el) return;
    if (el.name === "auto-provider") {
      ui.provider = el.value === "grok" ? "grok" : "gemini";
      var k = loadKeys(); k.provider = ui.provider; saveKeys(k);
      saveDraftLocal();
      render();
    } else if (el.getAttribute && el.getAttribute("data-draft") === "topic") onDraftInput(el);
    else if (el.id === "auto-key-remember") { var kk = readKeyInputs(); saveKeys(kk); }
  }

  function start() {
    var panel = $("#panel-blog");
    if (!panel) return;
    loadDraftLocal();
    if (!ui.draft) ui.provider = loadKeys().provider;
    loadPublishLocal();
    document.addEventListener("click", onClick);
    document.addEventListener("input", onInput);
    document.addEventListener("change", onChange);
    document.addEventListener("toggle", function (e) {
      if (e.target && e.target.id === "auto-keys") ui.keysOpen = !!e.target.open;
    }, true);
    var obs = new MutationObserver(function () {
      if (rendering) return;
      if (!$("#auto-article", panel) && panel.children.length) render();
    });
    obs.observe(panel, { childList: true });
    render();
    if (ui.publish && ui.publish.state !== "published" && ui.publish.state !== "failed") schedulePoll(1500);
    else if (ui.publish && ui.publish.state !== "published") schedulePoll(1500);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
