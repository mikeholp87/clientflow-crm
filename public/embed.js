/* Automojic CRM form embed. Put <div data-automojic-form="FORM_ID"></div> where the form should appear.
 * Nothing is stored in the visitor's browser until the site calls AutomojicForms.consent(true).
 * With Global Privacy Control or Do Not Track on, no visit details are read or sent at all. */
(function () {
  "use strict";
  if (window.AutomojicForms) return;
  var script = document.currentScript, base = new URL(script.src).origin, KEY = "automojic_visits", KEEP = 90 * 864e5;
  var off = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1", allowed = false, frames = [];

  function strip(v) { try { var u = new URL(v); return u.origin + u.pathname; } catch { return undefined; } }
  function read() {
    var p = new URLSearchParams(location.search), g = function (k) { return p.get(k) || undefined; }, ref;
    if (document.referrer && strip(document.referrer) && new URL(document.referrer).origin !== location.origin) ref = strip(document.referrer);
    return { at: new Date().toISOString(), source: g("utm_source"), medium: g("utm_medium"), campaign: g("utm_campaign"), content: g("utm_content"), link: g("utm_id"), referrer: ref, landing: location.origin + location.pathname };
  }
  var now = off ? null : read();
  function saved() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(v) ? v.filter(function (x) { return x && Date.now() - Date.parse(x.at) < KEEP; }).slice(0, 2) : [];
    } catch { return []; }
  }
  // Moving between pages of the same site is not a new visit; arriving from elsewhere or through a tagged link is.
  function arrived() { return now && (now.referrer || now.source || now.campaign || now.link); }
  function visits() {
    if (off) return [];
    if (!allowed) return [now];
    var v = saved();
    return v.length ? v : [now];
  }
  function remember() {
    var v = saved();
    if (!v.length) v = [now]; else if (arrived() && v[v.length - 1].at !== now.at) v = [v[0], now];
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage is blocked */ }
  }
  function tell(f) { if (f.contentWindow) f.contentWindow.postMessage({ automojic: "visits", visits: visits() }, base); }
  function consent(yes) {
    allowed = yes === true && !off;
    if (allowed) remember(); else try { localStorage.removeItem(KEY); } catch { /* storage is blocked */ }
    frames.forEach(tell);
  }
  function mount() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-automojic-form]"), function (el) {
      var id = el.getAttribute("data-automojic-form");
      if (el.getAttribute("data-ready") || !/^[0-9a-f-]{36}$/i.test(id)) return;
      el.setAttribute("data-ready", "1");
      var f = document.createElement("iframe");
      f.src = base + "/f/" + id; f.title = el.getAttribute("data-title") || "Form"; f.loading = "lazy";
      f.style.cssText = "width:100%;border:0;height:480px;color-scheme:normal";
      frames.push(f); el.appendChild(f);
    });
  }
  window.addEventListener("message", function (e) {
    if (e.origin !== base || !e.data || e.data.automojic !== "height") return;
    frames.forEach(function (f) {
      if (f.contentWindow !== e.source) return;
      f.style.height = Math.min(Math.max(Number(e.data.height) || 0, 100), 5000) + "px";
      tell(f);
    });
  });
  window.AutomojicForms = { consent: consent, mount: mount };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
  document.dispatchEvent(new CustomEvent("automojic_ready"));
})();
