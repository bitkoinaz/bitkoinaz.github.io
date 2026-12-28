(function () {
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function norm(value) {
    return String(value || "").toLowerCase();
  }

  var canvas = document.getElementById("fx-canvas");
  if (canvas && canvas.getContext && !reduce) {
    var ctx = canvas.getContext("2d");
    var points = [];
    var width = 0;
    var height = 0;
    var raf = 0;

    function resize() {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      var count = Math.max(28, Math.floor((width * height) / 38000));
      points = [];
      for (var i = 0; i < count; i++) {
        points.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.35,
          vy: (Math.random() - 0.5) * 0.35,
          r: Math.random() * 1.6 + 0.4
        });
      }
    }

    function tick() {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "rgba(5, 7, 11, 0.0)";
      for (var i = 0; i < points.length; i++) {
        var p = points[i];
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 0 || p.x > width) p.vx *= -1;
        if (p.y < 0 || p.y > height) p.vy *= -1;
        ctx.beginPath();
        ctx.fillStyle = i % 5 === 0 ? "rgba(240, 185, 11, 0.7)" : "rgba(125, 255, 196, 0.55)";
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        for (var j = i + 1; j < points.length; j++) {
          var q = points[j];
          var dx = p.x - q.x;
          var dy = p.y - q.y;
          var dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 140) {
            ctx.strokeStyle = "rgba(125, 255, 196," + (0.12 * (1 - dist / 140)) + ")";
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.stroke();
          }
        }
      }
      raf = requestAnimationFrame(tick);
    }

    resize();
    tick();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) cancelAnimationFrame(raf);
      else tick();
    });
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

  function bindTilt(root) {
    if (reduce || !window.matchMedia("(hover: hover)").matches) return;
    (root || document).querySelectorAll(".tilt").forEach(function (card) {
      if (card.getAttribute("data-tilt-bound")) return;
      card.setAttribute("data-tilt-bound", "1");
      card.addEventListener("pointermove", function (event) {
        var box = card.getBoundingClientRect();
        var x = (event.clientX - box.left) / box.width - 0.5;
        var y = (event.clientY - box.top) / box.height - 0.5;
        card.style.transform = "perspective(800px) rotateX(" + (-y * 7) + "deg) rotateY(" + (x * 8) + "deg) translateY(-3px)";
      });
      card.addEventListener("pointerleave", function () {
        card.style.transform = "";
      });
    });
  }

  function bindReveal(root) {
    var nodes = (root || document).querySelectorAll(".reveal");
    if (reduce || !("IntersectionObserver" in window)) {
      nodes.forEach(function (el) { el.classList.add("is-in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    nodes.forEach(function (el) {
      var box = el.getBoundingClientRect();
      if (box.top < window.innerHeight && box.bottom > 0) el.classList.add("is-in");
      else io.observe(el);
    });
  }

  window.BitkoinazUI = {
    refresh: function (root) {
      bindReveal(root);
      bindTilt(root);
    }
  };
  window.BitkoinazUI.refresh(document);
})();
