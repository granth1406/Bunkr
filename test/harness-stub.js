// Stand-in for @capgo/capacitor-inappbrowser, for screenshots and for
// exercising the app side of the Chalkpad import in a plain browser.
// It records what the app asked for and replays a page load plus a
// message, exactly the way the native plugin does.
(function () {
  'use strict';

  var listeners = {};
  var seq = 0;

  function fire(name, payload) {
    (listeners[name] || []).forEach(function (callback) {
      try { callback(payload); } catch (e) { console.error(e); }
    });
  }

  var fake = {
    openWebView: function (options) {
      var id = 'wv-' + (++seq);
      window.__cpLastOpen = options;
      window.__cpOpenCount = (window.__cpOpenCount || 0) + 1;

      setTimeout(function () {
        fire('browserPageLoaded', { url: options.url, id: id });
      }, 350);

      setTimeout(function () {
        var payload = window.__cpPayload;
        if (window.__cpMode === 'login') {
          payload = {
            type: 'bunkr-chalkpad',
            version: 2,
            status: 'login-required',
            url: options.url,
            at: new Date().toISOString()
          };
        }
        if (!payload) return;
        fire('messageFromWebview', { detail: payload, id: id });
      }, 900);

      return Promise.resolve({ id: id });
    },
    executeScript: function (args) {
      window.__cpInjected = args && args.code ? args.code.length : 0;
      return Promise.resolve();
    },
    close: function (args) {
      setTimeout(function () { fire('closeEvent', { id: args && args.id }); }, 40);
      return Promise.resolve();
    },
    addListener: function (name, callback) {
      (listeners[name] = listeners[name] || []).push(callback);
      return Promise.resolve({ remove: function () {} });
    },
    removeAllListeners: function () {
      listeners = {};
      return Promise.resolve();
    }
  };

  window.__cpFire = fire;
  window.Capacitor = window.Capacitor || {};
  window.Capacitor.Plugins = window.Capacitor.Plugins || {};
  window.Capacitor.Plugins.InAppBrowser = fake;
  window.Capacitor.isNativePlatform = function () { return true; };
  window.Capacitor.getPlatform = function () { return 'android'; };
})();
