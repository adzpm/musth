// The loading screen's watch (a classic script, run before the editor's
// modules). The screen itself is markup and CSS in index.html and
// style.css: it shows only when loading takes a moment, and goes the moment
// the editor marks itself ready (app.js sets data-editor="ready" on <html>
// once the variants are in, the fonts are loaded and the first frame is
// drawn). Here: if a script cannot be loaded or throws before then, the
// screen says what failed and offers a reload, instead of a blank page.
(function () {
  'use strict';
  var root = document.documentElement;
  var settled = function () {
    return root.dataset.editor === 'ready' || root.dataset.editor === 'failed';
  };
  var short = function (url) {
    try {
      var u = new URL(url, location.href);
      return u.origin === location.origin ? u.pathname.replace(/^.*\//, '') : u.href;
    } catch (e) {
      return String(url);
    }
  };
  // Files of the page that answered with an error (Resource Timing).
  var refused = function () {
    try {
      return performance.getEntriesByType('resource').filter(function (r) {
        return r.responseStatus >= 400;
      }).map(function (r) {
        return short(r.name) + ' (' + r.responseStatus + ')';
      });
    } catch (e) {
      return [];
    }
  };
  function failed(why) {
    if (settled()) return;
    root.dataset.editor = 'failed';
    var show = function () {
      var w = document.getElementById('boot-why');
      if (w) w.textContent = why;
      var f = document.getElementById('boot-failed');
      if (f) f.hidden = false;
      var b = document.getElementById('boot-retry');
      if (b) b.focus();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
    else show();
  }
  // For app.js: what it knows about a failure of its own.
  window.musthBootFailed = failed;
  window.addEventListener('error', function (e) {
    if (settled()) return;
    var t = e.target;
    if (t && t !== window && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
      var bad = refused();
      failed(bad.length ? 'These files of the editor could not be loaded: ' + bad.join(', ') + '.' : 'A file of the editor could not be loaded (' + short(t.src || t.href) + ' or a module it needs).');
    } else if (e.message) {
      failed(e.message + (e.filename ? ' (' + short(e.filename) + (e.lineno ? ', line ' + e.lineno : '') + ')' : '') + '.');
    }
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    if (settled()) return;
    var r = e.reason;
    failed(String((r && r.message) || r) + '.');
  });
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.getElementById('boot-retry');
    if (b) b.addEventListener('click', function () {
      location.reload();
    });
  });
})();
