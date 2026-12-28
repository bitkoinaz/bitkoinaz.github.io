(function () {
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function norm(value) {
    return String(value || "").toLowerCase();
  }

  var search = document.getElementById("blog-search");
  var cards = Array.prototype.slice.call(document.querySelectorAll(".post-card"));
  var empty = document.getElementById("blog-empty");
  var active = "all";

  function applyBlogFilter() {
    if (!cards.length) return;
    var query = norm(search && search.value);
    var shown = 0;
    cards.forEach(function (card) {
      var topicOk = active === "all" || card.getAttribute("data-topic") === active;
      var textOk = !query || norm(card.getAttribute("data-search")).indexOf(query) !== -1;
      var visible = topicOk && textOk;
      card.hidden = !visible;
      if (visible) shown += 1;
    });
    if (empty) empty.hidden = shown !== 0;
  }

  if (search) search.addEventListener("input", applyBlogFilter);
  document.querySelectorAll("[data-filter]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      active = btn.getAttribute("data-filter") || "all";
      document.querySelectorAll("[data-filter]").forEach(function (other) {
        other.classList.toggle("is-active", other === btn);
      });
      applyBlogFilter();
    });
  });

  var copyBtn = document.querySelector("[data-copy-link]");
  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      var url = location.href;
      function done() {
        copyBtn.textContent = "Kopyalandı";
        setTimeout(function () { copyBtn.textContent = "Keçidi kopyala"; }, 1600);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done).catch(function () {});
      }
    });
  }

  var bar = document.getElementById("read-progress-bar");
  if (bar) {
    var onScroll = function () {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var pct = max > 0 ? (window.scrollY / max) * 100 : 0;
      bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  if (!reduce) {
    document.querySelectorAll(".reveal").forEach(function (el, index) {
      el.style.animationDelay = Math.min(index * 40, 240) + "ms";
    });
  }
})();
