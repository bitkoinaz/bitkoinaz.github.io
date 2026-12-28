# Yeni məqalə şablonu

Bu fayl dərc olunmur. Yeni yazı üçün `blog/posts.json` faylına aşağıdakı bloku əlavə edin və sahələri doldurun. Sonra `python3 scripts/build_blog.py` işə salın.

Video yalnız açıq və yoxlanmış uzun video olmalıdır. Shorts, gizli, şəxsi və ya planlaşdırılmış videonu əlavə etməyin. Bloqa yalnız uzun videolar yazılır.

Uzun tire (em dash) işlətməyin. Yalnız qısa defis `-` yazın.

```json
{
  "slug": "latin-herflerle-qisa-unvan",
  "title": "Başlıq: kriptovalyuta, Bitcoin, Binance, Azərbaycan",
  "seo_title": "Başlıq | BitkoinAz",
  "description": "Google üçün 1-2 cümləlik təsvir.",
  "date": "2026-12-28",
  "updated": "2026-12-28",
  "youtube_id": "VIDEO_ID",
  "youtube_title": "YouTube-dakı video başlığı",
  "youtube_published": "2026-12-28T00:00:00+00:00",
  "duration": "PT4M12S",
  "duration_label": "4:12",
  "thumbnail": "https://i.ytimg.com/vi/VIDEO_ID/maxresdefault.jpg",
  "thumbnail_alt": "Videonun üz şəklinin qısa təsviri",
  "summary": [
    "Videonun qısa təsviri. 2-4 cümlə yazın.",
    "İkinci cümlə və ya abzas."
  ],
  "learn": [
    "İzləyici nə öyrənəcək",
    "İkinci əsas məqam"
  ],
  "chapters": [
    {"time": "00:00", "label": "Giriş"}
  ],
  "conclusion": "Faydalı yekun. Maliyyə zəmanəti verməyin.",
  "related": ["basqa-meqale-slug"],
  "topic": "saxlama"
}
```

`chapters` boş siyahı ola bilər: `"chapters": []`.
`related` başqa məqalələrin `slug` siyahısıdır və səhifədə daxili keçid yaradır.
`topic` bunlardan biri olmalıdır: `saxlama`, `tehlukesizlik`, `baslangic`.
Shorts və 60 saniyədən qısa videolar üçün məqalə yazmayın.
