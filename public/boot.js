/* NOMAD pre-paint boot. An external file, not an inline <script>: the CSP
   (vercel.json) is script-src 'self', so the two inline scripts that used to
   live in index.html never ran in production — dark-mode users got a light
   splash and iOS kept zooming into small inputs. Keep it tiny: it runs before
   first paint. */
(function () {
  // iOS zooms into any input under 16px on focus and never zooms back out.
  // maximum-scale stops that, and on iOS still leaves pinch-zoom working, so it
  // is applied there only (on Android it would block pinch).
  try {
    if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
      var m = document.querySelector("meta[name=viewport]");
      m.setAttribute("content", m.getAttribute("content") + ", maximum-scale=1");
    }
  } catch { /* keep the default viewport */ }
  // Splash matches the saved theme (darkMode lives in the nomad-v5 backup).
  try {
    if ((localStorage.getItem("nomad-v5") || "").indexOf('"darkMode":true') > -1) document.documentElement.setAttribute("data-nomad-dark", "");
  } catch { /* storage blocked: default to light */ }
  // Fonts load WITHOUT blocking the first paint, and CORS-mode so the service
  // worker can cache the stylesheet. A plain <link rel=stylesheet> in <head>
  // was render-blocking and no-cors (an opaque response the SW refuses to
  // cache), so every launch, the installed PWA included, waited on a network
  // round trip to fonts.googleapis.com before it could paint even the splash.
  // display=swap shows the fallback font until the real one arrives.
  try {
    var l = document.createElement("link");
    l.rel = "stylesheet";
    l.crossOrigin = "anonymous";
    l.href = "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Nunito:wght@400;500;600;700;800&family=Playfair+Display:wght@400;500&family=Martian+Mono:wght@400;500;600&family=DM+Sans:wght@300;400;500;700;800&family=DM+Mono:wght@400;500&display=swap";
    document.head.appendChild(l);
  } catch { /* fonts fall back to system fonts */ }
})();
