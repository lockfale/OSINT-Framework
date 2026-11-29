(function () {
  "use strict";

  var PAGE_SIZE = 36;
  var rootData;
  var allTools = [];
  var categories = [];
  var selectedCategory = "all";
  var activeFilter = "all";
  var query = "";
  var visibleLimit = PAGE_SIZE;
  var activeTool = null;
  var lastFocusedElement = null;
  var installPrompt = null;
  var runtimeApiBase = "";
  var searchTimer;
  var categoryNav = document.getElementById("category-nav");
  var mobileCategoryNav = document.getElementById("mobile-category-nav");
  var resourceGrid = document.getElementById("resource-grid");
  var searchInput = document.getElementById("search-input");
  var panel = document.getElementById("tool-panel");
  var panelBackdrop = document.getElementById("panel-backdrop");
  var notesPanel = document.getElementById("notes-panel");
  var notesBackdrop = document.getElementById("notes-backdrop");

  function sessionHash() {
    try {
      var saved = sessionStorage.getItem("freedom-session");
      if (saved) return saved;
      var value = window.crypto && crypto.randomUUID
        ? crypto.randomUUID()
        : "s-" + Date.now().toString(36) + Math.random().toString(36).slice(2);
      sessionStorage.setItem("freedom-session", value);
      return value;
    } catch (_) {
      return "s-" + Date.now().toString(36) + Math.random().toString(36).slice(2);
    }
  }

  function safeUrl(value) {
    if (typeof value !== "string") return "";
    try {
      var parsed = new URL(value);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
    } catch (_) {
      return "";
    }
  }

  function isNativeApp() {
    return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
  }

  function nativeApiBase() {
    try { return localStorage.getItem("freedom-api-base") || runtimeApiBase; } catch (_) { return runtimeApiBase; }
  }

  function apiReady() {
    return !isNativeApp() || !!nativeApiBase();
  }

  function apiEndpoint(path) {
    return (isNativeApp() ? nativeApiBase() : "") + path;
  }

  function normalizeApiBase(value) {
    var parsed = new URL(String(value || "").trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error("Enter the HTTPS root URL of your deployed Freedom site.");
    }
    return parsed.origin;
  }

  function saveNativeApiBase() {
    var input = document.getElementById("native-api-url");
    var feedback = document.getElementById("native-api-feedback");
    if (!input || !feedback) return;
    try {
      var base = normalizeApiBase(input.value);
      localStorage.setItem("freedom-api-base", base);
      runtimeApiBase = base;
      input.value = base;
      feedback.textContent = "Connected to " + base;
      feedback.classList.remove("is-error");
      if (activeTool) loadToolStats(activeTool.cleanName);
    } catch (error) {
      feedback.textContent = error.message;
      feedback.classList.add("is-error");
      input.focus();
    }
  }

  function cleanName(name) {
    return String(name || "Resource").replace(/\s+\([TDRM]\)(?=\s|$)/g, "").trim();
  }

  function markers(name, item) {
    var result = [];
    var source = String(name || "");
    [["T", "localInstall"], ["D", "googleDork"], ["R", "registration"], ["M", "editUrl"]].forEach(function (entry) {
      if (item[entry[1]] === true || new RegExp("\\(" + entry[0] + "\\)").test(source)) result.push(entry[0]);
    });
    return result;
  }

  function flatten(node, path) {
    if (!node || typeof node !== "object") return;
    var children = Array.isArray(node.children) ? node.children.filter(Boolean) : [];
    if (node.url) {
      var route = path.slice();
      var name = String(node.name || "Unnamed resource");
      allTools.push(Object.assign({}, node, {
        cleanName: cleanName(name),
        markers: markers(name, node),
        category: route[0] || "Other",
        categoryPath: route,
        subcategory: route.length > 1 ? route.slice(1).join(" / ") : (route[0] || "Other"),
        searchText: [name, node.description, node.bestFor, node.input, node.output, route.join(" ")].filter(Boolean).join(" ").toLowerCase()
      }));
      return;
    }
    children.forEach(function (child) {
      var nextPath = path;
      if (node !== rootData) nextPath = path.concat(String(node.name || ""));
      flatten(child, nextPath);
    });
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function createCategoryButton(category, mobile) {
    var isAll = category.name === "all";
    var button = element("button", mobile ? "mobile-category-button" : "category-button");
    button.type = "button";
    button.dataset.category = category.name;
    button.setAttribute("aria-pressed", String(selectedCategory === category.name));
    if (selectedCategory === category.name) button.classList.add("is-active");
    if (mobile) {
      button.textContent = isAll ? "Everything" : category.name;
      return button;
    }
    var glyph = element("span", "category-glyph", isAll ? "*" : category.name.slice(0, 1).toUpperCase());
    glyph.setAttribute("aria-hidden", "true");
    var name = element("span", "category-name", isAll ? "Everything" : category.name);
    var count = element("span", "category-total", category.count.toLocaleString());
    button.append(glyph, name, count);
    return button;
  }

  function renderCategoryNav() {
    categoryNav.replaceChildren();
    mobileCategoryNav.replaceChildren();
    var allCategory = { name: "all", count: allTools.length };
    [allCategory].concat(categories).forEach(function (category) {
      categoryNav.appendChild(createCategoryButton(category, false));
      mobileCategoryNav.appendChild(createCategoryButton(category, true));
    });
    document.getElementById("category-count").textContent = String(categories.length).padStart(2, "0");
  }

  function updateCategorySelection() {
    [categoryNav, mobileCategoryNav].forEach(function (nav) {
      nav.querySelectorAll("[data-category]").forEach(function (button) {
        var active = button.dataset.category === selectedCategory;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
    });
  }

  function getFilteredTools() {
    var tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    var results = allTools.filter(function (tool) {
      if (selectedCategory !== "all" && tool.category !== selectedCategory) return false;
      if (activeFilter === "free" && tool.pricing !== "free") return false;
      if (activeFilter === "passive" && String(tool.opsec || "").toLowerCase() !== "passive") return false;
      if (activeFilter === "local" && tool.localInstall !== true && tool.markers.indexOf("T") === -1) return false;
      return tokens.every(function (token) { return tool.searchText.indexOf(token) !== -1; });
    });
    if (tokens.length) {
      results.sort(function (a, b) {
        var aName = a.cleanName.toLowerCase();
        var bName = b.cleanName.toLowerCase();
        var aScore = aName === query.toLowerCase() ? 0 : aName.indexOf(query.toLowerCase()) === 0 ? 1 : aName.indexOf(query.toLowerCase()) >= 0 ? 2 : 3;
        var bScore = bName === query.toLowerCase() ? 0 : bName.indexOf(query.toLowerCase()) === 0 ? 1 : bName.indexOf(query.toLowerCase()) >= 0 ? 2 : 3;
        return aScore - bScore || a.cleanName.localeCompare(b.cleanName);
      });
    } else if (document.getElementById("sort-select").value === "name") {
      results.sort(function (a, b) { return a.cleanName.localeCompare(b.cleanName); });
    }
    return results;
  }

  function addCardMarker(parent, code) {
    var names = { T: "marker-local", D: "marker-dork", R: "marker-registration", M: "marker-edit" };
    var marker = element("span", "marker " + names[code], code);
    marker.title = { T: "Local install", D: "Search operator", R: "Registration may be required", M: "Manual URL edit" }[code];
    marker.setAttribute("aria-label", marker.title);
    parent.appendChild(marker);
  }

  function createCard(tool) {
    var card = element("button", "resource-card");
    card.type = "button";
    card.dataset.toolId = tool.cleanName;
    card.setAttribute("aria-label", "View details for " + tool.cleanName);
    var top = element("span", "card-topline");
    top.append(element("span", "card-category", tool.subcategory));
    var status = String(tool.status || "unknown").toLowerCase();
    top.appendChild(element("span", "card-status status-" + status, status));
    var titleRow = element("span", "card-title-row");
    titleRow.append(element("span", "card-title", tool.cleanName));
    titleRow.append(element("span", "card-arrow", "↗"));
    var description = element("span", "card-description", tool.description || tool.bestFor || "Open this resource to learn more.");
    var footer = element("span", "card-footer");
    var badges = element("span", "card-badges");
    var pricing = String(tool.pricing || "unknown").toLowerCase();
    badges.append(element("span", "card-tag tag-" + pricing, pricing));
    tool.markers.forEach(function (marker) { addCardMarker(badges, marker); });
    var opsecText = String(tool.opsec || "").toLowerCase();
    footer.append(badges);
    if (opsecText) footer.append(element("span", "card-opsec " + (opsecText === "passive" ? "passive" : opsecText === "active" ? "active" : ""), opsecText));
    card.append(top, titleRow, description, footer);
    return card;
  }

  function renderResources() {
    if (!resourceGrid) return;
    resourceGrid.setAttribute("aria-busy", "true");
    var results = getFilteredTools();
    var visible = results.slice(0, visibleLimit);
    var fragment = document.createDocumentFragment();
    visible.forEach(function (tool) { fragment.appendChild(createCard(tool)); });
    resourceGrid.replaceChildren(fragment);
    resourceGrid.setAttribute("aria-busy", "false");
    var categoryName = selectedCategory === "all" ? "all categories" : selectedCategory;
    var summary = results.length.toLocaleString() + " resource" + (results.length === 1 ? "" : "s") + " in " + categoryName;
    if (query) summary += " matching “" + query + "”";
    document.getElementById("results-summary").textContent = summary;
    document.getElementById("directory-title").textContent = selectedCategory === "all" ? "Explore the index" : selectedCategory;
    document.getElementById("empty-state").hidden = results.length > 0;
    document.getElementById("load-more-wrap").hidden = visible.length >= results.length;
    document.getElementById("load-more").textContent = "Show " + Math.min(PAGE_SIZE, results.length - visible.length).toLocaleString() + " more resources ↓";
    document.getElementById("search-clear").hidden = !searchInput.value;
  }

  function setCategory(name) {
    selectedCategory = name;
    visibleLimit = PAGE_SIZE;
    updateCategorySelection();
    renderResources();
    document.getElementById("directory").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function makeBadge(text, modifier) {
    return element("span", "panel-badge " + (modifier || ""), text);
  }

  function appendPanelSection(parent, title, body) {
    var section = element("section", "panel-section");
    section.appendChild(element("h3", "panel-section-label", title));
    section.appendChild(body);
    parent.appendChild(section);
  }

  function renderPanel(tool) {
    var content = document.getElementById("panel-content");
    content.replaceChildren();
    content.appendChild(element("p", "panel-category", tool.categoryPath.join(" / ")));
    var title = element("h2", "panel-title", tool.cleanName);
    title.id = "panel-title";
    content.appendChild(title);
    var href = safeUrl(tool.url);
    var openLink = element("a", "panel-open-link", href ? "Open resource ↗" : "Resource link unavailable");
    if (href) {
      openLink.href = href;
      openLink.target = "_blank";
      openLink.rel = "noopener noreferrer";
      openLink.dataset.trackId = tool.cleanName;
    } else {
      openLink.setAttribute("aria-disabled", "true");
      openLink.removeAttribute("href");
    }
    content.appendChild(openLink);

    var badges = element("div", "panel-badges");
    var status = String(tool.status || "unknown").toLowerCase();
    var pricing = String(tool.pricing || "unknown").toLowerCase();
    badges.append(makeBadge(status, "status-" + status), makeBadge(pricing, "pricing-" + pricing));
    if (tool.opsec) badges.appendChild(makeBadge(String(tool.opsec), "opsec-" + String(tool.opsec).toLowerCase()));
    if (tool.api === true) badges.appendChild(makeBadge("API"));
    if (tool.invitationOnly === true) badges.appendChild(makeBadge("Invitation only"));
    if (tool.deprecated === true || status === "deprecated") badges.appendChild(makeBadge("Deprecated", "status-deprecated"));
    var region = Array.isArray(tool.region) ? tool.region.join(", ") : (tool.region && tool.region !== "global" ? String(tool.region) : "Global");
    badges.appendChild(makeBadge(region));
    content.appendChild(badges);

    var description = element("p", "", tool.description || "No description has been added for this resource yet.");
    appendPanelSection(content, "Overview", description);
    if (tool.bestFor) appendPanelSection(content, "Best for", element("p", "", tool.bestFor));
    if (tool.input || tool.output) {
      var io = element("div", "panel-io");
      var input = element("div", "");
      input.append(element("span", "panel-io-label", "Input"), element("span", "panel-io-value", tool.input || "Not specified"));
      var output = element("div", "");
      output.append(element("span", "panel-io-label", "Output"), element("span", "panel-io-value", tool.output || "Not specified"));
      io.append(input, element("span", "panel-io-arrow", "→"), output);
      appendPanelSection(content, "Input to output", io);
    }
    if (tool.opsec || tool.opsecNote) {
      var opsec = element("div", "");
      opsec.appendChild(makeBadge(tool.opsec || "Not specified", "opsec-" + String(tool.opsec || "").toLowerCase()));
      if (tool.opsecNote) opsec.appendChild(element("p", "panel-opsec-note", tool.opsecNote));
      appendPanelSection(content, "Collection context", opsec);
    }

    var rating = element("div", "panel-rating");
    var stars = element("div", "rating-stars");
    stars.setAttribute("role", "group");
    stars.setAttribute("aria-label", "Rate this resource");
    var storedRating = null;
    try { storedRating = sessionStorage.getItem("freedom-rating:" + tool.cleanName); } catch (_) {}
    for (var i = 1; i <= 5; i += 1) {
      var star = element("button", "rating-star" + (storedRating && Number(storedRating) >= i ? " is-filled" : ""), "★");
      star.type = "button";
      star.dataset.rating = String(i);
      star.setAttribute("aria-label", "Rate " + i + " out of 5");
      stars.appendChild(star);
    }
    rating.append(stars, element("span", "rating-copy", "Loading community rating…"));
    appendPanelSection(content, "Community rating", rating);

    var reportBody = element("div", "");
    var reportButtons = element("div", "report-buttons");
    [["dead_link", "Dead link"], ["paywalled", "Paywalled"], ["incorrect_info", "Incorrect info"]].forEach(function (entry) {
      var button = element("button", "report-button", entry[1]);
      button.type = "button";
      button.dataset.reportType = entry[0];
      reportButtons.appendChild(button);
    });
    var feedback = element("p", "report-feedback", "");
    feedback.setAttribute("aria-live", "polite");
    reportBody.append(reportButtons, feedback);
    appendPanelSection(content, "Report an issue", reportBody);
    content.appendChild(element("p", "panel-footnote", "Community feedback is anonymous to other visitors. Reports are reviewed for directory accuracy; please do not include personal information."));
    panel.setAttribute("aria-label", "Details for " + tool.cleanName);
    loadToolStats(tool.cleanName);
  }

  function openTool(tool, trigger) {
    activeTool = tool;
    lastFocusedElement = trigger || document.activeElement;
    renderPanel(tool);
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    panel.inert = false;
    panelBackdrop.hidden = false;
    document.body.classList.add("panel-visible");
    window.setTimeout(function () {
      var closeButton = document.getElementById("panel-close");
      if (closeButton) closeButton.focus();
    }, 40);
  }

  function closeTool() {
    if (!panel.classList.contains("open")) return;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    panel.inert = true;
    panelBackdrop.hidden = true;
    document.body.classList.remove("panel-visible");
    if (lastFocusedElement && typeof lastFocusedElement.focus === "function") lastFocusedElement.focus();
    activeTool = null;
  }

  function openNotes() {
    lastFocusedElement = document.activeElement;
    notesPanel.classList.add("open");
    notesPanel.setAttribute("aria-hidden", "false");
    notesPanel.inert = false;
    notesBackdrop.hidden = false;
    window.setTimeout(function () { document.getElementById("notes-close").focus(); }, 40);
  }

  function closeNotes() {
    if (!notesPanel.classList.contains("open")) return;
    notesPanel.classList.remove("open");
    notesPanel.setAttribute("aria-hidden", "true");
    notesPanel.inert = true;
    notesBackdrop.hidden = true;
    if (lastFocusedElement && typeof lastFocusedElement.focus === "function") lastFocusedElement.focus();
  }

  function updateRatingDisplay(average, count, userRating) {
    var stars = document.querySelectorAll(".rating-star");
    stars.forEach(function (star) { star.classList.toggle("is-filled", Number(star.dataset.rating) <= Number(userRating || 0)); });
    var copy = document.querySelector(".rating-copy");
    if (!copy) return;
    copy.textContent = count > 0 ? Number(average).toFixed(1) + " / 5 · " + count + " rating" + (count === 1 ? "" : "s") : "No ratings yet";
  }

  function loadToolStats(toolId) {
    if (!apiReady()) {
      var offlineCopy = document.querySelector(".rating-copy");
      if (offlineCopy) offlineCopy.textContent = "Connect your deployed site in About to load ratings";
      return;
    }
    fetch(apiEndpoint("/api/tool-stats?tool_id=" + encodeURIComponent(toolId) + "&session_hash=" + encodeURIComponent(sessionHash())), { headers: { Accept: "application/json" } })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        if (data && data.ratings) updateRatingDisplay(data.ratings.average, data.ratings.count, data.ratings.userRating);
        else {
          var copy = document.querySelector(".rating-copy");
          if (copy) copy.textContent = "Ratings are temporarily unavailable";
        }
      })
      .catch(function () {
        var copy = document.querySelector(".rating-copy");
        if (copy) copy.textContent = "Ratings are temporarily unavailable";
      });
  }

  function vote(rating, button) {
    if (!activeTool) return;
    if (!apiReady()) {
      var offlineCopy = document.querySelector(".rating-copy");
      if (offlineCopy) offlineCopy.textContent = "Connect your deployed site in About to submit a rating";
      return;
    }
    var toolId = activeTool.cleanName;
    var existing = null;
    try { existing = sessionStorage.getItem("freedom-rating:" + toolId); } catch (_) {}
    var selected = existing !== null && Number(existing) === rating ? null : rating;
    button.disabled = true;
    fetch(apiEndpoint("/api/vote"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tool_id: toolId, rating: selected, session_hash: sessionHash() })
    }).then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        if (!data || !data.ok) throw new Error("Vote failed");
        try {
          if (data.userRating === null) sessionStorage.removeItem("freedom-rating:" + toolId);
          else sessionStorage.setItem("freedom-rating:" + toolId, String(data.userRating));
        } catch (_) {}
        updateRatingDisplay(data.average, data.count, data.userRating);
      }).catch(function () {
        var copy = document.querySelector(".rating-copy");
        if (copy) copy.textContent = "Could not save your rating. Try again later.";
      }).finally(function () { button.disabled = false; });
  }

  function submitReport(type, button) {
    if (!activeTool) return;
    if (!apiReady()) {
      var offlineFeedback = document.querySelector(".report-feedback");
      if (offlineFeedback) { offlineFeedback.textContent = "Connect your deployed site in About to send a report."; offlineFeedback.classList.add("is-error"); }
      return;
    }
    var allButtons = document.querySelectorAll(".report-button");
    allButtons.forEach(function (item) { item.disabled = true; });
    var feedback = document.querySelector(".report-feedback");
    feedback.textContent = "Sending report…";
    feedback.classList.remove("is-error");
    fetch(apiEndpoint("/api/report"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tool_id: activeTool.cleanName, report_type: type, session_hash: sessionHash() })
    }).then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        if (!data || !data.ok) throw new Error("Report failed");
        feedback.textContent = data.counted ? "Thanks — your report has been recorded." : "This issue was already reported in this session.";
      }).catch(function () {
        feedback.textContent = "Report could not be saved right now. Please try again later.";
        feedback.classList.add("is-error");
        allButtons.forEach(function (item) { item.disabled = false; });
        if (button) button.focus();
      });
  }

  function trackOpen(toolId) {
    if (!apiReady() || !navigator.sendBeacon) return;
    var body = JSON.stringify({ tool_id: toolId, session_hash: sessionHash() });
    try { navigator.sendBeacon(apiEndpoint("/api/track"), new Blob([body], { type: "application/json" })); } catch (_) {}
  }

  function setTheme(isLight) {
    document.body.classList.toggle("light-mode", isLight);
    var button = document.getElementById("theme-toggle");
    button.setAttribute("aria-label", isLight ? "Switch to dark theme" : "Switch to light theme");
    button.title = isLight ? "Switch to dark theme" : "Switch to light theme";
    try { localStorage.setItem("freedom-theme", isLight ? "light" : "dark"); } catch (_) {}
  }

  function trapFocus(event, dialog) {
    if (event.key !== "Tab") return;
    var focusable = Array.from(dialog.querySelectorAll("a[href], button:not(:disabled), input, select, [tabindex]:not([tabindex='-1'])"));
    if (!focusable.length) return;
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function init() {
    var nativeConfig = document.getElementById("native-api-config");
    var nativeApiInput = document.getElementById("native-api-url");
    var nativeApiFeedback = document.getElementById("native-api-feedback");
    var isNative = isNativeApp();
    nativeConfig.hidden = !isNative;
    if (isNative) {
      nativeApiInput.value = nativeApiBase();
      nativeApiFeedback.textContent = nativeApiInput.value ? "Connected to " + nativeApiInput.value : "Set your deployed site once to enable ratings and reports.";
      document.getElementById("native-api-save").addEventListener("click", saveNativeApiBase);
      fetch("/runtime-config.json", { headers: { Accept: "application/json" } })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (config) {
          if (!config || typeof config.apiBaseUrl !== "string" || !config.apiBaseUrl) return;
          var saved = nativeApiBase();
          if (saved) return;
          runtimeApiBase = normalizeApiBase(config.apiBaseUrl);
          nativeApiInput.value = runtimeApiBase;
          nativeApiFeedback.textContent = "Connected to " + runtimeApiBase;
        }).catch(function () {});
    }
    var theme = "dark";
    try { theme = localStorage.getItem("freedom-theme") || "dark"; } catch (_) {}
    setTheme(theme === "light");
    fetch("arf.json", { headers: { Accept: "application/json" } })
      .then(function (response) { if (!response.ok) throw new Error("Resource catalog could not be loaded"); return response.json(); })
      .then(function (data) {
        rootData = data;
        flatten(rootData, []);
        var countMap = new Map();
        allTools.forEach(function (tool) { countMap.set(tool.category, (countMap.get(tool.category) || 0) + 1); });
        categories = Array.from(countMap, function (entry) { return { name: entry[0], count: entry[1] }; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
        document.getElementById("hero-tool-count").textContent = allTools.length.toLocaleString();
        renderCategoryNav();
        renderResources();
      })
      .catch(function () {
        document.getElementById("results-summary").textContent = "The resource library could not be loaded. Check your connection and reload.";
        resourceGrid.setAttribute("aria-busy", "false");
      });

    searchInput.addEventListener("input", function () {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () { query = searchInput.value.trim(); visibleLimit = PAGE_SIZE; renderResources(); }, 120);
    });
    searchInput.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { searchInput.value = ""; query = ""; renderResources(); }
    });
    document.getElementById("search-clear").addEventListener("click", function () { searchInput.value = ""; query = ""; searchInput.focus(); renderResources(); });
    document.getElementById("reset-search").addEventListener("click", function () {
      searchInput.value = ""; query = ""; selectedCategory = "all"; activeFilter = "all"; visibleLimit = PAGE_SIZE;
      updateCategorySelection();
      document.querySelectorAll(".filter-chip").forEach(function (button) { var active = button.dataset.filter === "all"; button.classList.toggle("is-active", active); button.setAttribute("aria-pressed", String(active)); });
      renderResources();
    });
    document.getElementById("filter-row").addEventListener("click", function (event) {
      var button = event.target.closest("[data-filter]");
      if (!button) return;
      activeFilter = button.dataset.filter;
      visibleLimit = PAGE_SIZE;
      document.querySelectorAll(".filter-chip").forEach(function (item) { var active = item === button; item.classList.toggle("is-active", active); item.setAttribute("aria-pressed", String(active)); });
      renderResources();
    });
    document.getElementById("sort-select").addEventListener("change", renderResources);
    document.getElementById("load-more").addEventListener("click", function () { visibleLimit += PAGE_SIZE; renderResources(); });
    [categoryNav, mobileCategoryNav].forEach(function (nav) {
      nav.addEventListener("click", function (event) { var button = event.target.closest("[data-category]"); if (button) setCategory(button.dataset.category); });
    });
    document.querySelector(".search-suggestions").addEventListener("click", function (event) {
      var button = event.target.closest("[data-category-shortcut]");
      if (!button) return;
      searchInput.value = ""; query = ""; activeFilter = "all";
      document.querySelectorAll(".filter-chip").forEach(function (chip) { var active = chip.dataset.filter === "all"; chip.classList.toggle("is-active", active); chip.setAttribute("aria-pressed", String(active)); });
      setCategory(button.dataset.categoryShortcut);
    });
    resourceGrid.addEventListener("click", function (event) {
      var card = event.target.closest("[data-tool-id]");
      if (!card) return;
      var tool = allTools.find(function (item) { return item.cleanName === card.dataset.toolId; });
      if (tool) openTool(tool, card);
    });
    document.getElementById("panel-content").addEventListener("click", function (event) {
      var star = event.target.closest("[data-rating]");
      if (star) { vote(Number(star.dataset.rating), star); return; }
      var report = event.target.closest("[data-report-type]");
      if (report) submitReport(report.dataset.reportType, report);
    });
    document.getElementById("panel-content").addEventListener("click", function (event) {
      var link = event.target.closest("[data-track-id]");
      if (link) trackOpen(link.dataset.trackId);
    });
    document.getElementById("panel-close").addEventListener("click", closeTool);
    panelBackdrop.addEventListener("click", closeTool);
    document.getElementById("notes-open").addEventListener("click", openNotes);
    document.getElementById("footer-about").addEventListener("click", openNotes);
    document.getElementById("notes-close").addEventListener("click", closeNotes);
    notesBackdrop.addEventListener("click", closeNotes);
    document.getElementById("theme-toggle").addEventListener("click", function () { setTheme(!document.body.classList.contains("light-mode")); });
    document.addEventListener("keydown", function (event) {
      if (event.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName) && !event.metaKey && !event.ctrlKey) { event.preventDefault(); searchInput.focus(); }
      if (event.key === "Escape") { closeTool(); closeNotes(); }
      if (panel.classList.contains("open")) trapFocus(event, panel);
      if (notesPanel.classList.contains("open")) trapFocus(event, notesPanel);
    });
    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault(); installPrompt = event;
      document.getElementById("install-button").hidden = false;
    });
    document.getElementById("install-button").addEventListener("click", async function () {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
      document.getElementById("install-button").hidden = true;
    });
    if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("/sw.js").catch(function () {});
  }

  init();
})();
