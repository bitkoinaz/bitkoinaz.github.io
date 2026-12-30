#!/usr/bin/env python3
"""Build static blog pages, offer Ətraflı pages, and sitemap.xml.

GitHub Pages serves the committed HTML as-is. Run this script after editing
posts.json, then commit the generated files.
"""

from __future__ import annotations

import html
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
POSTS_PATH = ROOT / "blog" / "posts.json"
SITE = "https://bitkoinaz.github.io"
CHANNEL_URL = "https://www.youtube.com/@bitkoinaz"
TELEGRAM_CHANNEL = "https://t.me/kriptoqraf"
TELEGRAM_GROUP = "https://t.me/bitkoinaz"
# Videos that were scheduled ahead of time. Each one is blocked only until its
# scheduled publish time (Baku time, UTC+4) and is allowed after that.
BAKU_TZ = timezone(timedelta(hours=4))
SCHEDULED_VIDEO_PUBLISH = {
    "L4SvMuCgzlc": datetime(2027, 1, 3, 19, 0, tzinfo=BAKU_TZ),
    "Mj6Ilwokiss": datetime(2027, 1, 5, 19, 0, tzinfo=BAKU_TZ),
    "JtQfz0ZFIC4": datetime(2027, 1, 6, 19, 0, tzinfo=BAKU_TZ),
    "ZyL5pMj6Imw": datetime(2027, 1, 9, 19, 0, tzinfo=BAKU_TZ),
}
EM_DASH = "\u2014"
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
DURATION_RE = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$")
SHORT_VIDEO_IDS = {"r4ptIQdlhNs", "7OZSz-v3grg"}
TOPICS = {
    "saxlama": "Saxlama",
    "tehlukesizlik": "Təhlükəsizlik",
    "baslangic": "Başlanğıc",
}
MONTHS_AZ = {
    1: "yanvar",
    2: "fevral",
    3: "mart",
    4: "aprel",
    5: "may",
    6: "iyun",
    7: "iyul",
    8: "avqust",
    9: "sentyabr",
    10: "oktyabr",
    11: "noyabr",
    12: "dekabr",
}


def die(message: str) -> None:
    print(f"build_blog.py: {message}", file=sys.stderr)
    raise SystemExit(1)


def esc(value: object) -> str:
    return html.escape(str(value), quote=True)


def check_no_em_dash(label: str, value: object) -> None:
    text = json.dumps(value, ensure_ascii=False) if not isinstance(value, str) else value
    if EM_DASH in text:
        die(f"{label} contains a long em dash. Use a short hyphen instead.")


def format_az_date(iso_date: str) -> str:
    parsed = date.fromisoformat(iso_date)
    return f"{parsed.day} {MONTHS_AZ[parsed.month]} {parsed.year}"


def is_hidden(post: dict) -> bool:
    """A post with "hidden": true stays in posts.json but is not published."""
    return post.get("hidden") is True


def load_posts() -> list[dict]:
    if not POSTS_PATH.exists():
        die(f"missing {POSTS_PATH.relative_to(ROOT)}")
    data = json.loads(POSTS_PATH.read_text(encoding="utf-8"))
    posts = data.get("posts")
    if not isinstance(posts, list):
        die("blog/posts.json must contain a posts array")
    check_no_em_dash("blog/posts.json", data)
    seen = set()
    cleaned = []
    for index, post in enumerate(posts):
        if not isinstance(post, dict):
            die(f"posts[{index}] must be an object")
        slug = str(post.get("slug") or "").strip()
        youtube_id = str(post.get("youtube_id") or "").strip()
        if not SLUG_RE.match(slug):
            die(f"posts[{index}] has an invalid slug: {slug!r}")
        if slug in seen:
            die(f"duplicate slug: {slug}")
        seen.add(slug)
        if not YT_ID_RE.match(youtube_id):
            die(f"{slug}: youtube_id must be an 11-character YouTube id")
        scheduled_at = SCHEDULED_VIDEO_PUBLISH.get(youtube_id)
        if scheduled_at is not None and datetime.now(timezone.utc) < scheduled_at:
            die(
                f"{slug}: video {youtube_id} is scheduled for "
                f"{scheduled_at.strftime('%Y-%m-%d %H:%M')} Baku time and cannot be published before then"
            )
        if youtube_id in SHORT_VIDEO_IDS or str(post.get("format") or "").lower() == "short":
            die(f"{slug}: Shorts videos cannot be published as blog posts")
        title_blob = f"{post.get('youtube_title') or ''} {post.get('title') or ''}".lower()
        if "#shorts" in title_blob or "#short" in title_blob:
            die(f"{slug}: Shorts videos cannot be published as blog posts")
        duration = str(post.get("duration") or "")
        match = DURATION_RE.match(duration)
        if not match:
            die(f"{slug}: duration must look like PT4M12S")
        seconds = int(match.group(1) or 0) * 3600 + int(match.group(2) or 0) * 60 + int(match.group(3) or 0)
        if seconds < 60:
            die(f"{slug}: Shorts and videos under 60 seconds cannot be published")
        topic = str(post.get("topic") or "").strip()
        if topic not in TOPICS:
            die(f"{slug}: topic must be one of {', '.join(TOPICS)}")
        required = [
            "title",
            "seo_title",
            "description",
            "date",
            "youtube_title",
            "youtube_published",
            "duration",
            "thumbnail",
            "thumbnail_alt",
            "summary",
            "learn",
            "conclusion",
        ]
        for key in required:
            if key not in post or post[key] in ("", None, []):
                die(f"{slug}: missing {key}")
        if not isinstance(post["summary"], list) or not (2 <= len(post["summary"]) <= 4):
            die(f"{slug}: summary must contain 2-4 sentences or paragraphs")
        if not isinstance(post["learn"], list) or not post["learn"]:
            die(f"{slug}: learn must be a non-empty list")
        related = post.get("related") or []
        if related and not isinstance(related, list):
            die(f"{slug}: related must be a list of slugs")
        date.fromisoformat(str(post["date"]))
        if post.get("updated"):
            date.fromisoformat(str(post["updated"]))
        cleaned.append(post)
    slugs = {post["slug"] for post in cleaned}
    hidden_slugs = {post["slug"] for post in cleaned if is_hidden(post)}
    for post in cleaned:
        for related in post.get("related") or []:
            if related not in slugs:
                die(f"{post['slug']}: related slug not found: {related}")
            if related in hidden_slugs and not is_hidden(post):
                # Hidden posts are not published, so links to them are skipped.
                continue
            if related == post["slug"]:
                die(f"{post['slug']}: related cannot point to itself")
    cleaned.sort(key=lambda item: item["date"], reverse=True)
    return cleaned


def json_ld(payload: object) -> str:
    dumped = json.dumps(payload, ensure_ascii=False, indent=2)
    return dumped.replace("<", "\\u003c")


VERIFICATION_TAG = (
    '<meta name="google-site-verification" content="_q5OzqMt_NNLEgGGA5Hhxuw9vi4N8lC_zoN1xmVlQnM" />'
)


def verification_comment() -> str:
    return f"  {VERIFICATION_TAG}"


def assert_homepage_verification() -> None:
    index_path = ROOT / "index.html"
    text = index_path.read_text(encoding="utf-8")
    if VERIFICATION_TAG not in text:
        die("index.html is missing the Google Search Console verification tag")


def page_shell(
    *,
    title: str,
    description: str,
    canonical: str,
    og_type: str,
    og_image: str,
    json_ld_data: object,
    body: str,
    css_href: str,
) -> str:
    return f"""<!DOCTYPE html>
<html lang="az">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#05070b">
  <meta name="description" content="{esc(description)}">
  <meta name="robots" content="index,follow">
  <title>{esc(title)}</title>
  <link rel="canonical" href="{esc(canonical)}">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon.png">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;700;800&family=Syne:wght@700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/assets/site.css">
  <meta property="og:locale" content="az_AZ">
  <meta property="og:type" content="{esc(og_type)}">
  <meta property="og:site_name" content="BitkoinAz">
  <meta property="og:title" content="{esc(title)}">
  <meta property="og:description" content="{esc(description)}">
  <meta property="og:url" content="{esc(canonical)}">
  <meta property="og:image" content="{esc(og_image)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{esc(title)}">
  <meta name="twitter:description" content="{esc(description)}">
  <meta name="twitter:image" content="{esc(og_image)}">
{verification_comment()}
  <script type="application/ld+json">
{json_ld(json_ld_data)}
  </script>
</head>
<body class="page-blog">
  <canvas id="fx-canvas" aria-hidden="true"></canvas>
  <a class="skip" href="#content">Məzmuna keç</a>
  <header class="site-bar">
    <a class="site-name" href="/">BitkoinAz</a>
    <a class="blog-btn" href="/blog/">Blog</a>
  </header>
  {body}
  <script src="/assets/site.js" defer></script>
  <script data-goatcounter="https://bitkoinaz.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>
</body>
</html>
"""


def crumbs(items: list[tuple[str, str | None]]) -> str:
    parts = []
    for label, href in items:
        if href:
            parts.append(f'<li><a href="{esc(href)}">{esc(label)}</a></li>')
        else:
            parts.append(f"<li><span aria-current=\"page\">{esc(label)}</span></li>")
    return '<nav class="crumbs" aria-label="Səhifə yolu"><ol>' + "".join(parts) + "</ol></nav>"


def breadcrumb_ld(items: list[tuple[str, str]]) -> dict:
    return {
        "@type": "BreadcrumbList",
        "itemListElement": [
            {
                "@type": "ListItem",
                "position": index,
                "name": name,
                "item": url,
            }
            for index, (name, url) in enumerate(items, start=1)
        ],
    }


def render_index(posts: list[dict]) -> str:
    canonical = f"{SITE}/blog/"
    title = "BitkoinAz Blog: kriptovalyuta, Bitcoin və Binance dərsləri"
    description = (
        "BitkoinAz bloqu: Azərbaycan dilində kriptovalyuta, Bitcoin, Binance və "
        "kripto təhlükəsizliyi haqqında video yazıları."
    )
    og_image = f"{SITE}/assets/og-preview.png"
    if posts:
        cards = []
        for post in posts:
            href = f"/blog/{post['slug']}/"
            topic = post.get("topic") or ""
            search = " ".join(
                [
                    post["title"],
                    post["description"],
                    TOPICS.get(topic, ""),
                    post.get("youtube_title") or "",
                ]
            )
            featured = " featured-post" if not cards else ""
            cards.append(
                f"""<a class="post-card{featured} reveal tilt" href="{esc(href)}" data-topic="{esc(topic)}" data-search="{esc(search)}">
        <img src="{esc(post['thumbnail'])}" alt="{esc(post['thumbnail_alt'])}" width="1280" height="720">
        <div class="post-copy">
          <p class="meta"><span class="chip">{esc(TOPICS.get(topic, ''))}</span> <time datetime="{esc(post['date'])}">{esc(format_az_date(post['date']))}</time> · {esc(post.get('duration_label') or '')}</p>
          <h2>{esc(post['title'])}</h2>
          <p>{esc(post['description'])}</p>
          <span class="more">Məqaləni oxu</span>
        </div>
      </a>"""
            )
        listing = '<div class="post-list" id="post-list">\n      ' + "\n      ".join(cards) + "\n    </div>"
        filters = """<div class="toolbar" data-filter-root>
      <label class="search-field">
        <span class="sr-only">Məqalə axtar</span>
        <input type="search" id="blog-search" placeholder="Məqalə axtar: Bitcoin, Binance, saxlama" autocomplete="off">
      </label>
      <div class="filters" role="group" aria-label="Mövzu filtri">
        <button type="button" class="filter is-active" data-filter="all">Hamısı</button>
        <button type="button" class="filter" data-filter="saxlama">Saxlama</button>
        <button type="button" class="filter" data-filter="tehlukesizlik">Təhlükəsizlik</button>
        <button type="button" class="filter" data-filter="baslangic">Başlanğıc</button>
      </div>
      <p class="filter-empty" id="blog-empty" hidden>Bu axtarışa uyğun məqalə tapılmadı.</p>
    </div>"""
    else:
        listing = """<div class="empty">
      <h2>Hələ məqalə yoxdur</h2>
      <p>Yeni video yazıları burada görünəcək. Bu arada BitkoinAz YouTube kanalına və Telegram icmasına baxa bilərsən.</p>
      <p><a class="watch-link" href="https://www.youtube.com/@bitkoinaz">YouTube kanalı</a></p>
    </div>"""
        filters = ""

    body = f"""<main id="content" class="shell">
    {crumbs([("Ana səhifə", "/"), ("Blog", None)])}
    <section class="blog-hero reveal">
      <p class="kicker">BitkoinAz bloqu</p>
      <h1>Kriptovalyuta dərsləri</h1>
      <p class="lead">Uzun videoların sadə izahı: Bitcoin, Binance, saxlama və təhlükəsizlik.</p>
    </section>
    {filters}
    {listing}
    <footer class="site-footer">
      <p><a href="{CHANNEL_URL}">YouTube</a> · <a href="{TELEGRAM_CHANNEL}">Telegram kanalı @kriptoqraf</a> · <a href="{TELEGRAM_GROUP}">Telegram qrupu @bitkoinaz</a></p>
    </footer>
  </main>"""

    blog_ld = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Blog",
                "@id": canonical,
                "name": "BitkoinAz Blog",
                "description": description,
                "url": canonical,
                "inLanguage": "az",
                "publisher": {
                    "@type": "Organization",
                    "name": "BitkoinAz",
                    "url": SITE + "/",
                },
                "blogPost": [
                    {
                        "@type": "BlogPosting",
                        "headline": post["title"],
                        "url": f"{SITE}/blog/{post['slug']}/",
                        "datePublished": post["date"],
                    }
                    for post in posts
                ],
            },
            breadcrumb_ld([("Ana səhifə", SITE + "/"), ("Blog", canonical)]),
        ],
    }
    return page_shell(
        title=title,
        description=description,
        canonical=canonical,
        og_type="website",
        og_image=og_image,
        json_ld_data=blog_ld,
        body=body,
        css_href="/blog/blog.css",
    )


def render_post(post: dict, posts_by_slug: dict[str, dict]) -> str:
    slug = post["slug"]
    canonical = f"{SITE}/blog/{slug}/"
    youtube_url = f"https://www.youtube.com/watch?v={post['youtube_id']}"
    embed_url = f"https://www.youtube-nocookie.com/embed/{post['youtube_id']}"
    summary_html = "\n      ".join(f"<p>{esc(paragraph)}</p>" for paragraph in post["summary"])
    learn_html = "\n        ".join(f"<li>{esc(item)}</li>" for item in post["learn"])
    chapters = post.get("chapters") or []
    chapters_html = ""
    if chapters:
        items = "\n        ".join(
            f"<li><time>{esc(chapter['time'])}</time><span>{esc(chapter['label'])}</span></li>"
            for chapter in chapters
        )
        chapters_html = f"""
      <h2>Videoda nələr var</h2>
      <ol class="chapters">
        {items}
      </ol>"""
    related_html = ""
    related_items = []
    for related_slug in post.get("related") or []:
        related_post = posts_by_slug[related_slug]
        if is_hidden(related_post):
            continue
        related_items.append(
            f'<a class="related-card tilt" href="/blog/{esc(related_slug)}/"><span>{esc(TOPICS.get(related_post.get("topic") or "", ""))}</span><strong>{esc(related_post["title"])}</strong></a>'
        )
    if related_items:
        related_html = (
            "\n      <h2>Oxşar məqalələr</h2>\n      <div class=\"related-grid\">\n        "
            + "\n        ".join(related_items)
            + "\n      </div>"
        )

    body = f"""<div class="read-progress" aria-hidden="true"><span id="read-progress-bar"></span></div>
  <main id="content" class="shell article-shell">
    {crumbs([("Ana səhifə", "/"), ("Blog", "/blog/"), (post["title"], None)])}
    <article class="article-card article-hero reveal">
      <p class="meta"><span class="chip">{esc(TOPICS.get(post.get("topic") or "", ""))}</span> <time datetime="{esc(post['date'])}">{esc(format_az_date(post['date']))}</time> · BitkoinAz · {esc(post.get('duration_label') or '')}</p>
      <h1>{esc(post['title'])}</h1>
      {summary_html}
      <div class="video-wrap">
        <iframe src="{esc(embed_url)}" title="{esc(post['youtube_title'])}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen loading="lazy"></iframe>
      </div>
      <div class="article-actions">
        <a class="watch-link" href="{esc(youtube_url)}">Videonu YouTube-da izlə</a>
        <button type="button" class="ghost-btn" data-copy-link>Keçidi kopyala</button>
      </div>
      <h2>Bu videoda nə öyrənəcəksən</h2>
      <ul class="learn-list">
        {learn_html}
      </ul>{chapters_html}
      <h2>Yekun</h2>
      <p>{esc(post['conclusion'])}</p>{related_html}
      <h2>Keçidlər</h2>
      <ul class="links">
        <li><a href="{esc(youtube_url)}">YouTube videosu</a></li>
        <li><a href="{CHANNEL_URL}">BitkoinAz YouTube kanalı</a></li>
        <li><a href="{TELEGRAM_CHANNEL}">Telegram kanalı @kriptoqraf</a></li>
        <li><a href="{TELEGRAM_GROUP}">Telegram qrupu @bitkoinaz</a></li>
      </ul>
      <p class="note">Yeni dərslər üçün BitkoinAz YouTube kanalına abunə ol. Sualları Telegram qrupunda @bitkoinaz yaza bilərsən, xəbərlər isə @kriptoqraf kanalındadır.</p>
      <p class="disclaimer">Bu məqalə və video yalnız məlumat üçündür. Bu, maliyyə məsləhəti deyil. Kriptovalyuta risklidir və heç bir gəlir zəmanəti yoxdur.</p>
    </article>
    <footer class="site-footer">
      <p><a href="/blog/">Bütün məqalələr</a> · <a href="/">Ana səhifə</a></p>
    </footer>
  </main>"""

    posting = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "BlogPosting",
                "@id": canonical,
                "headline": post["title"],
                "description": post["description"],
                "datePublished": post["date"],
                "dateModified": post.get("updated") or post["date"],
                "inLanguage": "az",
                "mainEntityOfPage": canonical,
                "image": post["thumbnail"],
                "author": {"@type": "Organization", "name": "BitkoinAz", "url": SITE + "/"},
                "publisher": {"@type": "Organization", "name": "BitkoinAz", "url": SITE + "/"},
                "video": {"@id": canonical + "#video"},
            },
            {
                "@type": "VideoObject",
                "@id": canonical + "#video",
                "name": post["youtube_title"],
                "description": post["description"],
                "thumbnailUrl": post["thumbnail"],
                "uploadDate": post["youtube_published"],
                "duration": post["duration"],
                "embedUrl": embed_url,
                "contentUrl": youtube_url,
                "inLanguage": "az",
                "publisher": {"@type": "Organization", "name": "BitkoinAz", "url": CHANNEL_URL},
            },
            breadcrumb_ld(
                [
                    ("Ana səhifə", SITE + "/"),
                    ("Blog", SITE + "/blog/"),
                    (post["title"], canonical),
                ]
            ),
        ],
    }
    return page_shell(
        title=post["seo_title"],
        description=post["description"],
        canonical=canonical,
        og_type="article",
        og_image=post.get("thumbnail") or f"{SITE}/assets/og-preview.png",
        json_ld_data=posting,
        body=body,
        css_href="/blog/blog.css",
    )



LINKS_PATH = ROOT / "links.json"
GENERATED_OFFERS_PATH = ROOT / "scripts" / "generated_offers.json"
OFFER_SLUG_RE = re.compile(r"^[a-z0-9_-]+$")
RESERVED_OFFER_SLUGS = {
    "admin",
    "blog",
    "assets",
    "icons",
    "scripts",
    ".github",
    ".git",
    "index",
    "robots.txt",
    "sitemap.xml",
    "favicon.ico",
    "favicon.png",
    "apple-touch-icon.png",
}
NUMBERED_LINE_RE = re.compile(r"^\s*\d+[.)]\s+(.*)$")
LANDING_DISCLAIMER = "Bonusları qeydiyyat və şərtlər yerinə yetirildikdən sonra birja ödəyir."


def az_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        for key in ("az", "en"):
            chosen = value.get(key)
            if chosen is not None and str(chosen).strip():
                return str(chosen).strip()
        return ""
    return str(value).strip()


def clean_offer_slug(raw: object) -> str:
    slug = str(raw or "").strip().strip("/").lower()
    if not slug or not OFFER_SLUG_RE.fullmatch(slug) or slug in RESERVED_OFFER_SLUGS:
        return ""
    return slug


def load_links() -> dict:
    if not LINKS_PATH.exists():
        return {}
    try:
        data = json.loads(LINKS_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        die(f"links.json is not valid JSON: {exc}")
    return data if isinstance(data, dict) else {}


def active_offer_pages(links: dict) -> list[tuple[str, dict, dict]]:
    pages: list[tuple[str, dict, dict]] = []
    seen: dict[str, str] = {}
    exchanges = links.get("exchanges")
    if not isinstance(exchanges, list):
        return pages
    for item in exchanges:
        if not isinstance(item, dict):
            continue
        if item.get("enabled") is False:
            continue
        details = item.get("details")
        if not isinstance(details, dict) or details.get("enabled") is not True:
            continue
        raw = str(details.get("slug") or "").strip().strip("/").lower()
        slug = clean_offer_slug(details.get("slug"))
        if not slug:
            if raw:
                print(f"build_blog.py: skipped Ətraflı slug {raw!r} (invalid or reserved)", file=sys.stderr)
            continue
        name = az_text(item.get("name")) or str(item.get("id") or slug)
        if slug in seen:
            die(f"duplicate Ətraflı slug {slug!r} on {seen[slug]!r} and {name!r}")
        seen[slug] = name
        pages.append((slug, item, details))
    return pages


def offer_icon_src(icon: object) -> str:
    path = str(icon or "").strip().lstrip("/")
    if not path or ".." in path or not re.fullmatch(r"icons/[A-Za-z0-9._-]+", path):
        return ""
    return "/" + path


def format_expiry(value: object) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    try:
        parsed = date.fromisoformat(text)
    except ValueError:
        return text
    return f"{parsed.day:02d}.{parsed.month:02d}.{parsed.year:04d}"


ABOUT_URL_RE = re.compile(r'https?://[^\s<>"\']+', re.IGNORECASE)


def _split_url_trail(url: str) -> tuple[str, str]:
    """Move trailing punctuation (and an unbalanced closing bracket) out of a URL."""
    trail = ""
    while url:
        last = url[-1]
        if last in ".,;:!?":
            pass
        elif last == ")" and url.count(")") > url.count("("):
            pass
        elif last == "]" and url.count("]") > url.count("["):
            pass
        else:
            break
        trail = last + trail
        url = url[:-1]
    return url, trail


def linkify_about_line(line: str) -> str:
    """HTML-escape a Haqqında line and turn raw http(s) URLs into clickable links."""
    escaped = esc(line)

    def repl(match: re.Match) -> str:
        url, trail = _split_url_trail(match.group(0))
        if not re.fullmatch(r"https?://.+", url, re.IGNORECASE):
            return match.group(0)
        return (
            f'<a href="{url}" target="_blank" rel="noopener noreferrer" class="offer-inline-link">{url}</a>'
            + trail
        )

    return ABOUT_URL_RE.sub(repl, escaped)


def about_html(text: str) -> str:
    lines = str(text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    blocks: list[str] = []
    paragraph: list[str] = []
    items: list[str] = []

    def flush_paragraph() -> None:
        if paragraph:
            blocks.append("<p>" + "<br>".join(linkify_about_line(line) for line in paragraph) + "</p>")
            paragraph.clear()

    def flush_items() -> None:
        if items:
            blocks.append('<ol class="landing-list">' + "".join(f"<li>{linkify_about_line(item)}</li>" for item in items) + "</ol>")
            items.clear()

    for line in lines:
        stripped = line.strip()
        if not stripped:
            flush_paragraph()
            flush_items()
            continue
        numbered = NUMBERED_LINE_RE.match(line)
        if numbered:
            flush_paragraph()
            items.append(numbered.group(1).strip())
        else:
            flush_items()
            paragraph.append(stripped)
    flush_paragraph()
    flush_items()
    return "".join(blocks)


def _clean_url_display(url: str) -> str:
    text = re.sub(r"^https?://", "", url, flags=re.IGNORECASE)
    return text.rstrip("/") or url


def offer_detail_links(details: dict) -> list[tuple[str, str]]:
    """Valid (label, url) pairs from details.links; label falls back to a clean URL."""
    raw = details.get("links") if isinstance(details, dict) else None
    if not isinstance(raw, list):
        return []
    out: list[tuple[str, str]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not (url.startswith("https://") or url.startswith("http://")) or len(url) <= len("https://"):
            continue
        if re.search(r"\s", url):
            continue
        label = " ".join(str(item.get("label") or "").split()) or _clean_url_display(url)
        out.append((label, url))
    return out


def offer_links_html(details: dict) -> str:
    links = offer_detail_links(details)
    if not links:
        return ""
    arrow = (
        '<svg class="offer-link-arrow" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" '
        'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>'
    )
    items = "".join(
        f'<a class="offer-link-item" href="{esc(url)}" target="_blank" rel="noopener noreferrer">'
        f'<span class="offer-link-label">{esc(label)}</span>{arrow}</a>'
        for label, url in links
    )
    return f'<section class="landing-card offer-links-card"><h2>Linklər</h2><div class="offer-links-list">{items}</div></section>'


def safe_http_url(url: object) -> str:
    text = str(url or "").strip()
    if text.startswith("https://") or text.startswith("http://"):
        return text
    return ""


COUNTDOWN_SCRIPT = r"""  <script>
    (function () {
      var CLOCK = '<svg class="offer-countdown-icon" width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M8 4.4v3.9l2.6 1.7"/></svg>';
      function state(expires) {
        var raw = String(expires || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
        var parts = raw.split("-").map(Number);
        var y = parts[0], m = parts[1], d = parts[2];
        var exp = new Date(y, m - 1, d);
        if (exp.getFullYear() !== y || exp.getMonth() !== m - 1 || exp.getDate() !== d) return null;
        var now = new Date();
        var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        return Math.round((exp - today) / 86400000);
      }
      document.querySelectorAll("[data-expires]").forEach(function (el) {
        var diff = state(el.getAttribute("data-expires"));
        if (diff == null) return;
        var text;
        var cls = "offer-countdown landing-countdown";
        if (diff > 3) text = diff + " gün qaldı";
        else if (diff >= 1) { text = "Son " + diff + " gün"; cls += " is-urgent"; }
        else if (diff === 0) { text = "Son gün"; cls += " is-urgent"; }
        else { text = "Bitib"; cls += " is-expired"; }
        el.className = cls;
        el.innerHTML = CLOCK + "<span>" + text + "</span>";
        var metric = el.closest(".landing-metric");
        if (metric) {
          metric.classList.toggle("is-urgent", diff >= 0 && diff <= 3);
          metric.classList.toggle("is-expired", diff < 0);
        }
      });
    })();
  </script>
"""

# ---------------------------------------------------------------------------
# Ətraflı offer page: social preview description and branded OG image
# ---------------------------------------------------------------------------

OFFER_OG_SIZE = (1200, 630)
OFFER_OG_FILENAME = "og-preview.png"
FAVICON_PATH = ROOT / "favicon.png"
FONT_BOLD_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "/Library/Fonts/Arial Bold.ttf",
)
FONT_REGULAR_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "/Library/Fonts/Arial.ttf",
)
AZ_REQUIRED_CHARS = "əƏğĞıİöÖşŞüÜçÇ"


def normalize_dashes(text: str) -> str:
    """Replace long dashes (em dash, en dash, horizontal bar) with a short hyphen."""
    for dash in ("\u2014", "\u2013", "\u2015", "\u2012"):
        text = text.replace(dash, "-")
    return text


def _is_decorative(ch: str) -> bool:
    import unicodedata

    if ch in ("\u200d", "\ufe0e", "\ufe0f", "\u20e3"):
        return True
    category = unicodedata.category(ch)
    if category in ("So", "Sk", "Cs", "Co", "Cn") and ch not in "$€£₼%":
        return True
    if category in ("Cc", "Cf") and ch not in "\n\t":
        return True
    return ord(ch) > 0xFFFF


def strip_decorative(text: str) -> str:
    """Remove emoji and other pictographs, keeping letters, digits and punctuation."""
    cleaned = "".join(" " if _is_decorative(ch) else ch for ch in str(text or ""))
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r" *\n *", "\n", cleaned)
    return cleaned.strip()


def _strip_list_marker(line: str) -> str:
    line = re.sub(r"^\s*(?:[-*•·▪◦‣]|\d+[.)])\s+", "", line)
    return line.strip(" -•·|").strip()


def _is_heading_line(line: str) -> bool:
    """A short label line such as 'Bonuslar:' that carries no information itself."""
    return line.endswith(":") and len(line) <= 32 and len(line.split()) <= 4


def offer_about_pieces(about: object) -> list[str]:
    """Turn the multi-line 'about' text into clean pieces without emoji headers."""
    text = normalize_dashes(str(about or "")).replace("\r\n", "\n").replace("\r", "\n")
    pieces: list[str] = []
    for raw_line in text.split("\n"):
        line = _strip_list_marker(strip_decorative(raw_line))
        if not line:
            continue
        if _is_heading_line(line):
            continue
        # "Bonuslar: Hər xərclədiyin ..." on one line - drop the leading label.
        label = re.match(r"^([^:]{1,32}):\s+(.+)$", line)
        if label and len(label.group(1).split()) <= 3 and not re.search(r"\d", label.group(1)):
            line = label.group(2).strip()
        line = " ".join(ABOUT_URL_RE.sub(" ", line).split()).strip(" -|,;:.")
        if line:
            pieces.append(line)
    return pieces


def _shorten(text: str, limit: int) -> str:
    text = text.strip()
    if len(text) <= limit:
        return text
    cut = text[: max(1, limit - 3)]
    space = cut.rfind(" ")
    if space >= limit * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:-.") + "..."


def offer_social_description(name: str, amount: str, payout: str, expires: str, about: str, fallback: str) -> str:
    """Single-line summary (~140-180 chars) for description / og:description."""
    parts: list[str] = []
    if amount:
        parts.append(f"Bonus: {normalize_dashes(amount)}")
    if expires:
        parts.append(f"Bitmə tarixi: {expires}")
    if payout:
        parts.append(f"Ödəniş: {normalize_dashes(payout)}")
    for piece in offer_about_pieces(about):
        piece = piece.rstrip(" .;")
        if piece:
            parts.append(piece)
    if not parts:
        fb = " ".join(strip_decorative(normalize_dashes(fallback)).split())
        parts.append(fb or f"{name} bonusu")
    summary = ". ".join(part.strip() for part in parts if part.strip())
    summary = " ".join(summary.split())
    if summary and summary[-1] not in ".!?":
        summary += "."
    summary = _shorten(summary, 180)
    return summary.replace("\u2014", "-")


def offer_preview_version(slug: str, item: dict, details: dict) -> str:
    import hashlib

    payload = {
        "slug": slug,
        "name": az_text(item.get("name")),
        "highlight": az_text(item.get("highlight")),
        "bonus": az_text(item.get("bonus")),
        "amount": str(details.get("amount") or "").strip(),
        "payout": str(details.get("payout") or "").strip(),
        "expires": str(details.get("expires") or "").strip(),
        "about": str(details.get("about") or "").strip(),
    }
    blob = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:8]


def _find_font(candidates: tuple[str, ...], bold: bool) -> str:
    from PIL import ImageFont

    tried = list(candidates)
    for path in tried:
        if not Path(path).exists():
            continue
        try:
            font = ImageFont.truetype(path, 40)
            if all(_font_has_glyph(font, ch) for ch in AZ_REQUIRED_CHARS):
                return path
        except OSError:
            continue
    kind = "Bold" if bold else "Regular"
    die(
        "no TrueType font with Azerbaijani glyphs found for offer preview images "
        f"({kind}). Install fonts-dejavu-core."
    )
    return ""


def _font_has_glyph(font, ch: str) -> bool:
    """True if the font draws ch differently from its .notdef box."""
    try:
        missing = bytes(font.getmask("\U0010FFFD"))
        glyph = bytes(font.getmask(ch))
    except Exception:
        return True
    if not any(glyph):
        return False
    return glyph != missing


class _GlyphFilter:
    def __init__(self, font) -> None:
        self.font = font
        self.cache: dict[str, bool] = {}

    def __call__(self, text: str) -> str:
        out = []
        for ch in strip_decorative(normalize_dashes(str(text or ""))):
            if ch.isspace():
                out.append(" ")
                continue
            ok = self.cache.get(ch)
            if ok is None:
                ok = _font_has_glyph(self.font, ch)
                self.cache[ch] = ok
            if ok:
                out.append(ch)
        return " ".join("".join(out).split())


def _wrap_lines(draw, text: str, font, max_width: int, max_lines: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if draw.textlength(candidate, font=font) <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        last = lines[-1]
        while last and draw.textlength(last + "...", font=font) > max_width:
            last = last[:-1].rstrip()
        lines[-1] = last.rstrip(" ,;:-.") + "..."
    # Break overlong single words if needed.
    fixed: list[str] = []
    for line in lines:
        while draw.textlength(line, font=font) > max_width and len(line) > 1:
            line = line[:-1]
        fixed.append(line)
    return fixed


def _radial_glow(size: tuple[int, int], center: tuple[float, float], radius: float, color: tuple[int, int, int], alpha: int):
    from PIL import Image

    w, h = size
    small_w, small_h = w // 6, h // 6
    glow = Image.new("L", (small_w, small_h), 0)
    px = glow.load()
    cx, cy = center[0] / 6, center[1] / 6
    r = radius / 6
    for y in range(small_h):
        for x in range(small_w):
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5 / r
            if d < 1:
                px[x, y] = int(alpha * (1 - d) ** 2)
    glow = glow.resize(size, Image.BICUBIC)
    layer = Image.new("RGBA", size, color + (0,))
    layer.putalpha(glow)
    return layer


def _rounded_icon(size: int):
    from PIL import Image, ImageDraw

    if not FAVICON_PATH.exists():
        return None
    icon = Image.open(FAVICON_PATH).convert("RGBA")
    scale = 4
    big = size * scale
    icon = icon.resize((big, big), Image.LANCZOS)
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=int(big * 0.24), fill=255)
    icon.putalpha(mask)
    return icon.resize((size, size), Image.LANCZOS)


def render_offer_og_image(slug: str, item: dict, details: dict, target: Path) -> None:
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        die("Pillow is required to generate offer preview images (python3 -m pip install Pillow)")

    width, height = OFFER_OG_SIZE
    bold_path = _find_font(FONT_BOLD_CANDIDATES, True)
    regular_path = _find_font(FONT_REGULAR_CANDIDATES, False)

    def bold(size: int):
        return ImageFont.truetype(bold_path, size)

    def regular(size: int):
        return ImageFont.truetype(regular_path, size)

    name = az_text(item.get("name")) or slug
    amount = str(details.get("amount") or "").strip()
    payout = str(details.get("payout") or "").strip()
    expires = format_expiry(details.get("expires"))
    highlight = az_text(item.get("highlight"))
    about = str(details.get("about") or "")

    # Background: deep green-black vertical gradient.
    img = Image.new("RGBA", (width, height), (7, 11, 16, 255))
    top = (10, 21, 16)
    bottom = (6, 10, 14)
    grad = Image.new("RGBA", (1, height))
    for y in range(height):
        t = y / (height - 1)
        grad.putpixel((0, y), tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,))
    img = grad.resize((width, height))
    img = Image.alpha_composite(img, _radial_glow((width, height), (60, 0), 760, (34, 197, 94), 70))
    img = Image.alpha_composite(img, _radial_glow((width, height), (1200, 630), 700, (234, 179, 8), 58))
    img = Image.alpha_composite(img, _radial_glow((width, height), (1080, 20), 480, (34, 197, 94), 26))

    grid = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    for x in range(0, width, 48):
        gd.line((x, 0, x, height), fill=(255, 255, 255, 8))
    for y in range(0, height, 48):
        gd.line((0, y, width, y), fill=(255, 255, 255, 8))
    mask = Image.new("L", (width // 6, height // 6), 0)
    md = ImageDraw.Draw(mask)
    mw, mh = mask.size
    for yy in range(mh):
        for xx in range(mw):
            d = (((xx - mw / 2) / (mw * 0.62)) ** 2 + ((yy - mh / 2) / (mh * 0.62)) ** 2) ** 0.5
            md.point((xx, yy), fill=int(255 * max(0.0, 1 - d)))
    mask = mask.resize((width, height), Image.BICUBIC)
    from PIL import ImageChops
    grid.putalpha(ImageChops.multiply(grid.getchannel("A"), mask))
    img = Image.alpha_composite(img, grid)

    draw = ImageDraw.Draw(img, "RGBA")
    draw.rounded_rectangle((22, 22, width - 23, height - 23), radius=28, outline=(255, 255, 255, 20), width=2)

    # Top-left brand.
    icon = _rounded_icon(76)
    brand_x = 92
    if icon is not None:
        img.paste(icon, (brand_x, 62), icon)
    text_x = brand_x + (76 + 20 if icon is not None else 0)
    brand_font = bold(40)
    draw.text((text_x, 64), "Bitkoin", font=brand_font, fill=(245, 200, 66, 255))
    bit_w = draw.textlength("Bitkoin", font=brand_font)
    draw.text((text_x + bit_w, 64), "Az", font=brand_font, fill=(34, 197, 94, 255))
    url_font = regular(21)
    draw.text((text_x + 2, 114), f"bitkoinaz.github.io/{slug}", font=url_font, fill=(159, 176, 195, 255))

    check_font = bold(40)
    glyph_bold = _GlyphFilter(check_font)
    glyph_regular = _GlyphFilter(regular(24))

    # Top-right pill.
    pill_text = glyph_bold(f"Bitmə tarixi: {expires}") if expires else "Eksklüziv təklif"
    pill_font = bold(22)
    pill_w = draw.textlength(pill_text, font=pill_font)
    pill_right = width - 92
    pill_left = pill_right - pill_w - 52
    pill_layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(pill_layer).rounded_rectangle(
        (pill_left, 74, pill_right, 122), radius=24, fill=(234, 179, 8, 28), outline=(234, 179, 8, 120), width=2
    )
    img.alpha_composite(pill_layer)
    draw = ImageDraw.Draw(img, "RGBA")
    draw.ellipse((pill_left + 20, 93, pill_left + 32, 105), fill=(245, 200, 66, 255))
    draw.text((pill_left + 40, 98), pill_text, font=pill_font, fill=(245, 220, 140, 255), anchor="lm")

    # Main content.
    left = 96
    max_width = width - left - 96
    title = glyph_bold(name) or slug.upper()
    title_size = 92
    while title_size > 52:
        title_font = bold(title_size)
        if len(_wrap_lines(draw, title, title_font, max_width, 99)) <= 2:
            break
        title_size -= 4
    title_font = bold(title_size)
    title_lines = _wrap_lines(draw, title, title_font, max_width, 2)
    if len(title_lines) > 1 and title_size > 58:
        # Two-line titles use a slightly smaller size so the subtitle keeps its 2 lines above the chips.
        title_size = 58
        title_font = bold(title_size)
        title_lines = _wrap_lines(draw, title, title_font, max_width, 2)

    bonus_value = glyph_bold(amount or highlight)
    bonus_line = f"Bonus: {bonus_value}" if amount else bonus_value
    bonus_font = bold(46)

    pieces = [glyph_regular(p) for p in offer_about_pieces(about)]
    pieces = [p for p in pieces if p]
    if not pieces:
        fb = glyph_regular(az_text(item.get("bonus")))
        if fb:
            pieces = [fb]
    subtitle = ".  ".join(piece.rstrip(".") for piece in pieces)
    sub_font = regular(29)

    y = 196 if len(title_lines) == 1 else 168
    for line in title_lines:
        draw.text((left, y), line, font=title_font, fill=(255, 255, 255, 255))
        y += int(title_size * 1.12)
    y += 14
    if bonus_line:
        bsize = 46
        while bsize > 28 and draw.textlength(bonus_line, font=bold(bsize)) > max_width:
            bsize -= 2
        bonus_font = bold(bsize)
        draw.text((left, y), bonus_line, font=bonus_font, fill=(34, 197, 94, 255))
        y += int(bsize * 1.3) + 6
    if subtitle:
        for line in _wrap_lines(draw, subtitle, sub_font, max_width, 2):
            if y + 36 > 504:
                break
            draw.text((left, y), line, font=sub_font, fill=(201, 212, 224, 255))
            y += 40

    # Bottom chips.
    chips: list[tuple[str, tuple[int, int, int]]] = []
    if amount:
        chips.append((f"Bonus: {glyph_bold(amount)}", (34, 197, 94)))
    elif highlight:
        chips.append((glyph_bold(highlight), (34, 197, 94)))
    if payout:
        chips.append((f"Müddət: {glyph_bold(payout)}", (245, 200, 66)))
    if expires:
        chips.append((f"Son tarix: {expires}", (125, 255, 196)))
    if not chips:
        chips.append(("BitkoinAz eksklüziv təklifi", (34, 197, 94)))
    chip_font = bold(24)
    x = left
    chip_top, chip_bottom = 512, 566
    for text, color in chips[:3]:
        tw = draw.textlength(text, font=chip_font)
        cw = tw + 64
        if x + cw > width - 80:
            break
        chip_layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
        ImageDraw.Draw(chip_layer).rounded_rectangle(
            (x, chip_top, x + cw, chip_bottom), radius=27, fill=(10, 18, 14, 190), outline=color + (130,), width=2
        )
        img.alpha_composite(chip_layer)
        draw = ImageDraw.Draw(img, "RGBA")
        cy = (chip_top + chip_bottom) // 2
        draw.ellipse((x + 24, cy - 6, x + 36, cy + 6), fill=color + (255,))
        draw.text((x + 48, cy), text, font=chip_font, fill=(238, 243, 248, 255), anchor="lm")
        x += cw + 16

    target.parent.mkdir(parents=True, exist_ok=True)
    img.convert("RGB").save(target, format="PNG", optimize=True)



def render_offer_page(slug: str, item: dict, details: dict) -> str:
    name = az_text(item.get("name")) or slug
    amount = str(details.get("amount") or "").strip()
    payout = str(details.get("payout") or "").strip()
    expires_raw = str(details.get("expires") or "").strip()
    expires = format_expiry(expires_raw)
    expires_iso = expires_raw if re.fullmatch(r"\d{4}-\d{2}-\d{2}", expires_raw) else ""
    if expires_iso:
        try:
            date.fromisoformat(expires_iso)
        except ValueError:
            expires_iso = ""
    about = str(details.get("about") or "").strip()
    highlight = az_text(item.get("highlight"))
    pill = amount or highlight
    subtitle = az_text(item.get("bonus"))
    canonical = f"{SITE}/{slug}/"
    title_bit = amount or highlight
    title = f"{name} - {title_bit} | BitkoinAz" if title_bit else f"{name} | BitkoinAz"
    description = offer_social_description(name, amount, payout, expires, about, subtitle)
    preview_version = offer_preview_version(slug, item, details)
    og_image = f"{SITE}/{slug}/{OFFER_OG_FILENAME}?v={preview_version}"
    icon = offer_icon_src(item.get("icon"))
    letter = (name[:1] or "?").upper()
    if icon:
        logo = f'<img src="{esc(icon)}" alt="{esc(name)}" width="84" height="84">'
    else:
        logo = f"<span>{esc(letter)}</span>"
    href = safe_http_url(item.get("url"))

    metrics = []
    if amount:
        metrics.append(("Bonus miqdarı", amount, ""))
    if payout:
        metrics.append(("Bonusun verilmə müddəti", payout, ""))
    if expires:
        countdown = ""
        if expires_iso:
            countdown = f'<span class="offer-countdown landing-countdown" data-expires="{esc(expires_iso)}"></span>'
        metrics.append(("Bitmə tarixi", expires, countdown))
    metrics_html = ""
    if metrics:
        cards = "".join(
            '<div class="landing-card landing-metric">'
            f'<div class="landing-metric-label">{esc(label)}</div>'
            f'<div class="landing-metric-value">{esc(value)}</div>'
            f"{extra}"
            "</div>"
            for label, value, extra in metrics
        )
        metrics_html = f'<div class="landing-metrics">{cards}</div>'

    about_block = ""
    if about:
        about_block = f'<section class="landing-card landing-about"><h2>Haqqında</h2>{about_html(about)}</section>'
    links_block = offer_links_html(details)
    links_line = f"    {links_block}\n" if links_block else ""

    if href:
        cta = (
            f'<a class="landing-cta" href="{esc(href)}" rel="noopener noreferrer" '
            f'data-goatcounter-click="click-{esc(slug)}-etrafli" data-goatcounter-title="{esc(name)}">Bonusu al ›</a>'
        )
    else:
        cta = '<span class="landing-cta" aria-disabled="true">Bonusu al ›</span>'

    pill_html = f'<span class="landing-pill">{esc(pill)}</span>' if pill else ""
    subtitle_html = f'<p class="landing-subtitle">{esc(subtitle)}</p>' if subtitle else ""
    countdown_script = COUNTDOWN_SCRIPT if expires_iso else ""

    return f"""<!DOCTYPE html>
<html lang="az">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#05070b">
  <meta name="description" content="{esc(description)}">
  <meta name="robots" content="index,follow">
  <title>{esc(title)}</title>
  <link rel="canonical" href="{esc(canonical)}">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon.png">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;700;800&family=Syne:wght@700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/assets/site.css">
  <meta property="og:locale" content="az_AZ">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="BitkoinAz">
  <meta property="og:title" content="{esc(title)}">
  <meta property="og:description" content="{esc(description)}">
  <meta property="og:url" content="{esc(canonical)}">
  <meta property="og:image" content="{esc(og_image)}">
  <meta property="og:image:secure_url" content="{esc(og_image)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="{esc(title)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{esc(title)}">
  <meta name="twitter:description" content="{esc(description)}">
  <meta name="twitter:image" content="{esc(og_image)}">
  <script type="application/ld+json">
  {{
    "@context": "https://schema.org",
    "@type": "WebPage",
    "name": {json.dumps(title, ensure_ascii=False)},
    "description": {json.dumps(description, ensure_ascii=False)},
    "url": {json.dumps(canonical, ensure_ascii=False)},
    "inLanguage": "az",
    "image": {json.dumps(og_image, ensure_ascii=False)},
    "primaryImageOfPage": {{
      "@type": "ImageObject",
      "url": {json.dumps(og_image, ensure_ascii=False)},
      "width": 1200,
      "height": 630
    }},
    "publisher": {{
      "@type": "Organization",
      "name": "BitkoinAz",
      "url": "{SITE}/",
      "logo": "{SITE}/favicon.png"
    }}
  }}
  </script>
</head>
<body class="page-landing">
  <canvas id="fx-canvas" aria-hidden="true"></canvas>
  <a class="skip" href="#content">Məzmuna keç</a>
  <header class="site-bar">
    <a class="site-name" href="/">Bitkoin<span>Az</span></a>
    <a class="site-back" href="/">← Bütün təkliflər</a>
    <a class="blog-btn" href="/blog/">Blog</a>
  </header>
  <main class="landing-shell" id="content">
    <section class="landing-card landing-hero">
      <div class="landing-logo">{logo}</div>
      <div class="landing-hero-body">
        <div class="landing-title-row"><h1>{esc(name)}</h1>{pill_html}</div>
        {subtitle_html}
      </div>
    </section>
    {metrics_html}
    {about_block}
{links_line}    {cta}
    <p class="landing-disclaimer">{esc(LANDING_DISCLAIMER)}</p>
  </main>
  <script src="/assets/site.js" defer></script>
{countdown_script}
  <script data-goatcounter="https://bitkoinaz.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>
</body>
</html>
"""


def load_generated_offers() -> list[str]:
    if not GENERATED_OFFERS_PATH.exists():
        return []
    try:
        data = json.loads(GENERATED_OFFERS_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    if not isinstance(data, list):
        return []
    return [str(item) for item in data if isinstance(item, str)]


def write_generated_offers(slugs: list[str]) -> None:
    if not slugs and not GENERATED_OFFERS_PATH.exists():
        return
    GENERATED_OFFERS_PATH.write_text(json.dumps(slugs, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def cleanup_offer_pages(previous: list[str], current: list[str]) -> None:
    keep = set(current)
    for slug in previous:
        if slug in keep:
            continue
        if not OFFER_SLUG_RE.fullmatch(slug) or slug in RESERVED_OFFER_SLUGS:
            continue
        folder = ROOT / slug
        if not folder.is_dir() or folder.resolve().parent != ROOT.resolve():
            continue
        for generated in ("index.html", OFFER_OG_FILENAME):
            path = folder / generated
            if path.exists():
                path.unlink()
        try:
            folder.rmdir()
        except OSError:
            pass


def build_offer_pages() -> list[str]:
    pages = active_offer_pages(load_links())
    current = [slug for slug, _item, _details in pages]
    previous = load_generated_offers()
    for slug, item, details in pages:
        folder = ROOT / slug
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "index.html").write_text(render_offer_page(slug, item, details), encoding="utf-8")
        render_offer_og_image(slug, item, details, folder / OFFER_OG_FILENAME)
    cleanup_offer_pages(previous, current)
    write_generated_offers(current)
    return current

def write_sitemap(posts: list[dict], offer_slugs: list[str] | None = None) -> None:
    urls = [
        (f"{SITE}/", "weekly", "1.0"),
        (f"{SITE}/blog/", "weekly", "0.8"),
    ]
    for post in posts:
        urls.append((f"{SITE}/blog/{post['slug']}/", "monthly", "0.7"))
    for slug in offer_slugs or []:
        urls.append((f"{SITE}/{slug}/", "weekly", "0.6"))
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for loc, freq, priority in urls:
        lastmod = date.today().isoformat()
        if loc.startswith(f"{SITE}/blog/") and loc != f"{SITE}/blog/":
            slug = loc.rstrip("/").split("/")[-1]
            match = next(post for post in posts if post["slug"] == slug)
            lastmod = match.get("updated") or match["date"]
        elif loc == f"{SITE}/blog/" and posts:
            lastmod = posts[0].get("updated") or posts[0]["date"]
        lines.extend(
            [
                "  <url>",
                f"    <loc>{esc(loc)}</loc>",
                f"    <lastmod>{esc(lastmod)}</lastmod>",
                f"    <changefreq>{freq}</changefreq>",
                f"    <priority>{priority}</priority>",
                "  </url>",
            ]
        )
    lines.append("</urlset>")
    (ROOT / "sitemap.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")


def cleanup_removed(posts: list[dict]) -> None:
    keep = {post["slug"] for post in posts}
    blog_dir = ROOT / "blog"
    for child in blog_dir.iterdir():
        if child.is_dir() and child.name not in keep and (child / "index.html").exists():
            (child / "index.html").unlink()
            try:
                child.rmdir()
            except OSError:
                pass


def main() -> None:
    assert_homepage_verification()
    all_posts = load_posts()
    posts_by_slug = {post["slug"]: post for post in all_posts}
    posts = [post for post in all_posts if not is_hidden(post)]
    hidden_count = len(all_posts) - len(posts)
    (ROOT / "blog" / "index.html").write_text(render_index(posts), encoding="utf-8")
    for post in posts:
        folder = ROOT / "blog" / post["slug"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "index.html").write_text(render_post(post, posts_by_slug), encoding="utf-8")
    cleanup_removed(posts)
    offer_slugs = build_offer_pages()
    write_sitemap(posts, offer_slugs)
    suffix = f", skipped {hidden_count} hidden" if hidden_count else ""
    offer_note = f", {len(offer_slugs)} offer page(s)" if offer_slugs else ""
    print(f"Wrote blog index, {len(posts)} article(s), and sitemap.xml{suffix}{offer_note}")


if __name__ == "__main__":
    main()
