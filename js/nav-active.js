/**
 * 岡山県統一模擬試験（おかもし） グローバルナビ現在地アクティブ同期スクリプト
 * nav-active.js
 */
(function () {
  var PC_INACTIVE_CLASSES = [
    "text-on-surface-variant",
    "hover:text-primary",
    "font-semibold",
    "text-slate-600",
    "hover:text-brand-green"
  ];
  var PC_ACTIVE_CLASSES = [
    "text-primary",
    "font-bold",
    "border-b-2",
    "border-primary"
  ];
  var PC_ALL_RESET_CLASSES = [
    "text-primary",
    "border-b-2",
    "border-primary",
    "text-brand-green",
    "hover:text-brand-greenDark"
  ];

  var MOBILE_ACTIVE_CLASSES = [
    "border-primary",
    "bg-emerald-50",
    "text-primary"
  ];
  var MOBILE_INACTIVE_REMOVE = [
    "border-surface-container",
    "border-slate-200",
    "bg-surface-container-lowest",
    "bg-white",
    "text-on-surface",
    "text-slate-800",
    "hover:bg-surface-container-low",
    "hover:bg-slate-50"
  ];
  var MOBILE_ICON_INACTIVE = [
    "text-on-surface-variant",
    "text-slate-400",
    "text-outline"
  ];

  function normalizePathname(pathname) {
    var path = String(pathname || "/").split("?")[0].split("#")[0].toLowerCase();
    path = path.replace(/\/{2,}/g, "/");
    if (!path.startsWith("/")) path = "/" + path;
    return path;
  }

  function normalizeHash(hash) {
    return String(hash || "").replace(/^#/, "").trim().toLowerCase();
  }

  function resolveActiveNavKey(pathname, hash) {
    var path = normalizePathname(pathname);
    if (/^\/(?:exam|exams|schedule)(?:\/|\.html|$)/.test(path)) return "exam";
    if (/^\/(?:news|detail|blog|blog-detail)(?:\/|\.html|$)/.test(path)) return "news";
    if (/^\/schools(?:\/|\.html|$)/.test(path)) return "schools";
    if (/^\/(?:contact|faq|inquiry)(?:\/|\.html|$)/.test(path)) return "contact";
    if (/^\/(?:index\.html|lp(?:\/(?:index\.html)?)?)?$/.test(path)) {
      var h = normalizeHash(hash);
      if (
        h === "features" ||
        h === "about" ||
        h === "schedule-entry" ||
        h === "schedule-selector" ||
        h === "schedule" ||
        h === "next-exam"
      ) {
        return "exam";
      }
    }
    return null;
  }

  function resolveMobileActiveKey(pathname, search, hash, activeKey, overrideMobileKey) {
    if (overrideMobileKey === null) return null;
    if (typeof overrideMobileKey === "string" && overrideMobileKey) return overrideMobileKey;
    if (activeKey === "exam") {
      var eh = normalizeHash(hash);
      if (eh === "features" || eh === "about") return "exam-features";
      if (eh === "schedule-entry" || eh === "schedule-selector" || eh === "schedule" || eh === "next-exam") {
        return "exam-schedule";
      }
      return null;
    }
    if (activeKey === "news") return "news";
    if (activeKey === "schools") return "schools";
    if (activeKey === "contact") {
      var path = normalizePathname(pathname);
      if (/^\/contact\/organization(?:\/|\.html|$)/.test(path)) return "contact-organization";
      if (/^\/contact\/individual(?:\/|\.html|$)/.test(path)) return "contact-individual";
      try {
        var params = new URLSearchParams(search || "");
        var typeParam = (params.get("type") || "").toLowerCase();
        if (typeParam === "organization" || typeParam === "org") return "contact-organization";
        if (typeParam === "individual") return "contact-individual";
      } catch (e) {}
      var h = String(hash || "").toLowerCase();
      if (h === "#organization" || h === "#org") return "contact-organization";
      return "contact-individual";
    }
    return null;
  }

  function syncPcNavigation(activeKey) {
    var header = document.querySelector("header");
    if (!header) return;
    var navItems = header.querySelectorAll("[data-nav-item]");
    if (!navItems.length) return;

    var mainNav = header.querySelector("nav");
    var isTopPalette = !!(mainNav && mainNav.classList.contains("text-slate-600"));

    navItems.forEach(function (el) {
      var key = el.getAttribute("data-nav-item");
      var isActive = Boolean(activeKey && key === activeKey);

      if (isActive) {
        PC_INACTIVE_CLASSES.forEach(function (c) { el.classList.remove(c); });
        el.classList.remove("text-brand-green", "hover:text-brand-greenDark");
        PC_ACTIVE_CLASSES.forEach(function (c) { el.classList.add(c); });
        el.setAttribute("aria-current", "page");
      } else {
        PC_ALL_RESET_CLASSES.forEach(function (c) { el.classList.remove(c); });
        if (isTopPalette) {
          el.classList.remove("text-on-surface-variant", "hover:text-primary", "font-semibold");
          el.classList.add("text-slate-600", "hover:text-brand-green", "font-bold");
        } else {
          el.classList.remove("font-bold", "text-slate-600", "hover:text-brand-green");
          el.classList.add("text-on-surface-variant", "hover:text-primary", "font-semibold");
        }
        el.removeAttribute("aria-current");
      }
    });
  }

  function syncMobileDrawer(activeKey, activeMobileKey) {
    var drawer = document.getElementById("mobile-menu-drawer");
    if (!drawer) return;

    var isWhiteDrawer = drawer.classList.contains("bg-white");

    var groups = drawer.querySelectorAll("[data-mobile-nav-group]");
    groups.forEach(function (groupEl) {
      var groupKey = groupEl.getAttribute("data-mobile-nav-group");
      var isGroupActive = Boolean(activeKey && groupKey === activeKey);
      if (isGroupActive) {
        groupEl.classList.remove("text-on-surface-variant", "text-slate-600", "text-slate-500");
        groupEl.classList.add("text-primary");
      } else {
        groupEl.classList.remove("text-primary");
        if (isWhiteDrawer) {
          groupEl.classList.add("text-slate-600");
        } else if (groupEl.tagName === "P") {
          groupEl.classList.add("text-slate-500");
        } else {
          groupEl.classList.add("text-on-surface-variant");
        }
      }
    });

    var mobileItems = drawer.querySelectorAll("[data-mobile-nav-item]");
    mobileItems.forEach(function (el) {
      var itemKey = el.getAttribute("data-mobile-nav-item");
      var isActive = Boolean(activeMobileKey && itemKey === activeMobileKey);
      var icon = el.querySelector(".material-symbols-outlined");

      if (isActive) {
        MOBILE_INACTIVE_REMOVE.forEach(function (c) { el.classList.remove(c); });
        MOBILE_ACTIVE_CLASSES.forEach(function (c) { el.classList.add(c); });
        if (icon) {
          MOBILE_ICON_INACTIVE.forEach(function (c) { icon.classList.remove(c); });
          icon.classList.add("text-primary");
        }
        el.setAttribute("aria-current", "page");
      } else {
        MOBILE_ACTIVE_CLASSES.forEach(function (c) { el.classList.remove(c); });
        if (isWhiteDrawer || el.tagName === "BUTTON") {
          el.classList.remove("border-surface-container", "bg-surface-container-lowest", "text-on-surface", "hover:bg-surface-container-low");
          el.classList.add("border-slate-200", "bg-white", "text-slate-800", "hover:bg-slate-50");
          if (icon) {
            icon.classList.remove("text-primary", "text-on-surface-variant", "text-outline");
            icon.classList.add(el.tagName === "BUTTON" ? "text-on-surface-variant" : "text-slate-400");
          }
        } else {
          el.classList.remove("border-slate-200", "bg-white", "text-slate-800", "hover:bg-slate-50");
          el.classList.add("border-surface-container", "bg-surface-container-lowest", "text-on-surface", "hover:bg-surface-container-low");
          if (icon) {
            icon.classList.remove("text-primary", "text-slate-400", "text-outline");
            icon.classList.add("text-on-surface-variant");
          }
        }
        el.removeAttribute("aria-current");
      }
    });
  }

  function syncActiveNavigation(overrideMobileKey) {
    var pathname = window.location ? window.location.pathname : "/";
    var search = window.location ? window.location.search : "";
    var hash = window.location ? window.location.hash : "";
    var activeKey = resolveActiveNavKey(pathname, hash);
    var activeMobileKey = resolveMobileActiveKey(pathname, search, hash, activeKey, overrideMobileKey);

    syncPcNavigation(activeKey);
    syncMobileDrawer(activeKey, activeMobileKey);
  }

  window.resolveActiveNavKey = resolveActiveNavKey;
  window.syncActiveNavigation = syncActiveNavigation;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      syncActiveNavigation();
    });
  } else {
    syncActiveNavigation();
  }

  window.addEventListener("popstate", function () {
    syncActiveNavigation();
  });

  window.addEventListener("hashchange", function () {
    syncActiveNavigation();
  });
})();
