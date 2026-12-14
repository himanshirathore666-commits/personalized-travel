/* VoyageAI Frontend Application */

const API_BASE_URL = (() => {
  if (window.location.protocol === "file:") {
    return "http://127.0.0.1:8000";
  }
  if (window.location.port === "8000") {
    return "";
  }
  return "http://127.0.0.1:8000";
})();

const state = {
  activeTab: "planner",
  currentItinerary: null,
  savedItineraries: [],
  bookings: [],
  bookingStatusFilter: "all",
  allDaysExpanded: true,
  confirmAction: null,
};

// ---------------------------------------------------------------------------
// Helpers & API Wrapper
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

function setInlineError(elementId, message) {
  const el = document.getElementById(elementId);
  if (!el) return;
  if (!message) {
    el.textContent = "";
    el.classList.add("hidden");
  } else {
    el.textContent = message;
    el.classList.remove("hidden");
  }
}

function showGlobalAlert(message, type = "warning") {
  const banner = document.getElementById("globalAlert");
  if (!message) {
    banner.textContent = "";
    banner.className = "alert hidden";
    return;
  }
  banner.textContent = message;
  banner.className = `alert ${type}`;
}

async function apiFetch(path, options = {}) {
  const url = `${API_BASE_URL}${path}`;
  const config = {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  };

  let response;
  try {
    response = await fetch(url, config);
  } catch (networkErr) {
    throw new Error(
      `Cannot reach backend API at ${API_BASE_URL || window.location.origin}. Ensure FastAPI is running.`
    );
  }

  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
  } else {
    const text = await response.text();
    data = text ? { detail: text } : null;
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    if (data && data.detail) {
      if (Array.isArray(data.detail)) {
        detail = data.detail.map((item) => item.msg || JSON.stringify(item)).join("; ");
      } else {
        detail = String(data.detail);
      }
    }
    throw new Error(detail);
  }

  return data;
}

function formatDateDisplay(isoDate) {
  if (!isoDate) return "";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function addDaysToIso(isoDate, daysToAdd) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + daysToAdd);
  return dt.toISOString().slice(0, 10);
}

function todayIso() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function calculateBookingEstimate(startDate, endDate, travelers, tier) {
  if (!startDate || !endDate) return { nights: 0, total: 0 };
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return { nights: 0, total: 0 };
  }
  const diffDays = Math.round((end - start) / (1000 * 60 * 60 * 24));
  const nights = Math.max(diffDays, 1);
  const rates = { budget: 85, standard: 160, comfort: 260, luxury: 480 };
  const base = rates[tier] || 160;
  const count = Math.max(Number(travelers) || 1, 1);
  const multiplier = 1 + Math.max(count - 1, 0) * 0.45;
  return {
    nights,
    total: Math.round(nights * base * multiplier * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Navigation & Health Check
// ---------------------------------------------------------------------------

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
}

async function checkApiHealth() {
  const pill = document.getElementById("apiStatusPill");
  const label = document.getElementById("apiStatusText");
  try {
    const health = await apiFetch("/health");
    pill.classList.remove("offline");
    pill.classList.add("online");
    if (health.groq_configured && health.supabase_configured) {
      label.textContent = "API & DB Ready";
    } else if (health.groq_configured) {
      label.textContent = "API Ready (DB Unset)";
    } else {
      label.textContent = "Missing Groq Key";
    }
  } catch (err) {
    pill.classList.remove("online");
    pill.classList.add("offline");
    label.textContent = "Backend Offline";
  }
}

// ---------------------------------------------------------------------------
// Itinerary Generation & Viewer
// ---------------------------------------------------------------------------

function normalizeItineraryForViewer(record) {
  const nested = record.itinerary_data || {};
  return {
    id: record.id || null,
    destination: record.destination,
    days: record.days,
    budget: record.budget || "moderate",
    travel_style: record.travel_style || "cultural",
    travelers: record.travelers || 2,
    preferences: record.preferences || "",
    title: record.title || nested.title || `${record.days}-Day ${record.destination} Trip`,
    summary: record.summary || nested.summary || "",
    estimated_total_cost:
      record.estimated_total_cost || nested.estimated_total_cost || "Estimated on booking",
    best_time_to_visit: record.best_time_to_visit || nested.best_time_to_visit || "",
    highlights: record.highlights || nested.highlights || [],
    days_plan: record.days_plan || nested.days_plan || [],
    local_transport_tips: record.local_transport_tips || nested.local_transport_tips || [],
    packing_tips: record.packing_tips || nested.packing_tips || [],
    saved: Boolean(record.id) || Boolean(record.saved),
    created_at: record.created_at || null,
  };
}

function renderItineraryViewer(rawItinerary) {
  const item = normalizeItineraryForViewer(rawItinerary);
  state.currentItinerary = item;
  state.allDaysExpanded = true;

  const viewer = document.getElementById("itineraryViewer");
  viewer.classList.remove("hidden");

  const badges = [
    `<span class="meta-badge primary">${escapeHtml(item.destination)}</span>`,
    `<span class="meta-badge">${escapeHtml(item.days)} Days</span>`,
    `<span class="meta-badge">${escapeHtml(item.budget)} Budget</span>`,
    `<span class="meta-badge">${escapeHtml(item.travel_style)} Style</span>`,
    item.estimated_total_cost
      ? `<span class="meta-badge">${escapeHtml(item.estimated_total_cost)}</span>`
      : "",
    item.best_time_to_visit
      ? `<span class="meta-badge">Best: ${escapeHtml(item.best_time_to_visit)}</span>`
      : "",
  ].join("");

  document.getElementById("viewerBadges").innerHTML = badges;
  document.getElementById("viewerTitle").textContent = item.title;
  document.getElementById("viewerSummary").textContent = item.summary;

  const saveBtn = document.getElementById("saveCurrentTripBtn");
  const renameBtn = document.getElementById("renameCurrentTripBtn");
  saveBtn.classList.toggle("hidden", Boolean(item.id));
  renameBtn.classList.toggle("hidden", !item.id);

  const highlightsEl = document.getElementById("viewerHighlights");
  if (item.highlights.length) {
    highlightsEl.innerHTML = item.highlights
      .map((h) => `<span class="highlight-chip">★ ${escapeHtml(h)}</span>`)
      .join("");
    highlightsEl.classList.remove("hidden");
  } else {
    highlightsEl.classList.add("hidden");
  }

  const daysContainer = document.getElementById("daysContainer");
  daysContainer.innerHTML = item.days_plan
    .map(
      (day) => `
      <div class="day-card" data-day="${escapeHtml(day.day)}">
        <button type="button" class="day-card-header" aria-expanded="true">
          <div class="day-title-group">
            <span class="day-number">Day ${escapeHtml(day.day)}</span>
            <span class="day-title-text">${escapeHtml(day.title)}</span>
          </div>
          ${
            day.estimated_cost
              ? `<span class="day-cost-pill">${escapeHtml(day.estimated_cost)}</span>`
              : ""
          }
        </button>
        <div class="day-card-body">
          <div class="slots-grid">
            ${renderSlot("Morning", day.morning)}
            ${renderSlot("Afternoon", day.afternoon)}
            ${renderSlot("Evening", day.evening)}
          </div>
          <div class="day-extras">
            <div class="extra-note">
              <strong>Dining Picks</strong>
              <span>${escapeHtml(day.dining || "Explore neighborhood eateries matching your budget.")}</span>
            </div>
            <div class="extra-note">
              <strong>Insider Tip</strong>
              <span>${escapeHtml(day.tips || "Book popular venues ahead of time when possible.")}</span>
            </div>
          </div>
        </div>
      </div>
    `
    )
    .join("");

  daysContainer.querySelectorAll(".day-card-header").forEach((header) => {
    header.addEventListener("click", () => {
      const card = header.closest(".day-card");
      const collapsed = card.classList.toggle("collapsed");
      header.setAttribute("aria-expanded", String(!collapsed));
    });
  });

  document.getElementById("toggleAllDaysBtn").textContent = "Collapse All";

  renderTipList(
    "transportTipsList",
    item.local_transport_tips,
    "Check local transit passes and walking routes between stops."
  );
  renderTipList(
    "packingTipsList",
    item.packing_tips,
    "Comfortable walking shoes, universal adapter, and weather-appropriate layers."
  );

  viewer.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderSlot(label, block) {
  const safe = block || {};
  return `
    <div class="slot-box">
      <span class="slot-time">${escapeHtml(label)}</span>
      <h4>${escapeHtml(safe.title || label)}</h4>
      <p>${escapeHtml(safe.description || "")}</p>
      ${safe.location ? `<div class="slot-location">📍 ${escapeHtml(safe.location)}</div>` : ""}
    </div>
  `;
}

function renderTipList(elementId, items, fallback) {
  const el = document.getElementById(elementId);
  const list = items && items.length ? items : [fallback];
  el.innerHTML = list.map((tip) => `<li>${escapeHtml(tip)}</li>`).join("");
}

async function handleGenerateSubmit(event) {
  event.preventDefault();
  setInlineError("plannerError", "");
  showGlobalAlert("");

  const destination = document.getElementById("destinationInput").value.trim();
  const days = Number(document.getElementById("daysInput").value);
  const travelers = Number(document.getElementById("travelersInput").value) || 2;
  const budget = document.querySelector('input[name="budget"]:checked')?.value || "moderate";
  const travelStyle =
    document.querySelector('input[name="travel_style"]:checked')?.value || "cultural";
  const preferences = document.getElementById("preferencesInput").value.trim();
  const saveToDb = document.getElementById("saveToDbCheckbox").checked;

  if (destination.length < 2) {
    setInlineError("plannerError", "Please enter a destination (at least 2 characters).");
    return;
  }
  if (Number.isNaN(days) || days < 1 || days > 14) {
    setInlineError("plannerError", "Trip duration must be between 1 and 14 days.");
    return;
  }

  const btn = document.getElementById("generateBtn");
  const spinner = document.getElementById("generateSpinner");
  const btnText = document.getElementById("generateBtnText");
  const loadingPanel = document.getElementById("itineraryLoading");

  btn.disabled = true;
  spinner.classList.remove("hidden");
  btnText.textContent = "Generating Itinerary...";
  loadingPanel.classList.remove("hidden");

  try {
    const result = await apiFetch("/generate-itinerary", {
      method: "POST",
      body: JSON.stringify({
        destination,
        days,
        budget,
        travel_style: travelStyle,
        travelers,
        preferences,
        save_to_db: saveToDb,
      }),
    });

    renderItineraryViewer(result);

    if (result.db_warning) {
      showGlobalAlert(result.db_warning, "warning");
      showToast("Itinerary generated (not saved to DB)", "warning");
    } else if (result.saved) {
      showToast("Itinerary generated and saved!", "success");
      loadSavedItineraries();
    } else {
      showToast("Itinerary generated!", "success");
    }
  } catch (err) {
    setInlineError("plannerError", err.message);
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    spinner.classList.add("hidden");
    btnText.textContent = "Generate Personalized Itinerary";
    loadingPanel.classList.add("hidden");
  }
}

async function saveCurrentViewerItinerary() {
  const item = state.currentItinerary;
  if (!item || item.id) return;

  try {
    const saved = await apiFetch("/itineraries", {
      method: "POST",
      body: JSON.stringify({
        destination: item.destination,
        days: item.days,
        budget: item.budget,
        travel_style: item.travel_style,
        preferences: item.preferences,
        title: item.title,
        summary: item.summary,
        estimated_total_cost: item.estimated_total_cost,
        itinerary_data: {
          title: item.title,
          summary: item.summary,
          estimated_total_cost: item.estimated_total_cost,
          best_time_to_visit: item.best_time_to_visit,
          highlights: item.highlights,
          days_plan: item.days_plan,
          local_transport_tips: item.local_transport_tips,
          packing_tips: item.packing_tips,
        },
      }),
    });

    renderItineraryViewer(saved);
    await loadSavedItineraries();
    showToast("Saved itinerary to Supabase!", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// Saved Itineraries CRUD
// ---------------------------------------------------------------------------

async function loadSavedItineraries() {
  const grid = document.getElementById("itinerariesGrid");
  setInlineError("itinerariesError", "");

  const query = document.getElementById("itinerarySearchInput").value.trim();
  const suffix = query ? `?destination=${encodeURIComponent(query)}` : "";

  try {
    const list = await apiFetch(`/itineraries${suffix}`);
    state.savedItineraries = list;
    document.getElementById("savedCountBadge").textContent = String(list.length);
    populateItineraryDropdown();
    renderSavedItineraries(list);
  } catch (err) {
    setInlineError("itinerariesError", err.message);
    grid.innerHTML = `<div class="empty-state">Unable to load saved itineraries.</div>`;
  }
}

function renderSavedItineraries(list) {
  const grid = document.getElementById("itinerariesGrid");
  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <h3>No saved itineraries yet</h3>
        <p>Generate your first trip on the Plan Trip tab to see it stored here.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = list
    .map(
      (item) => `
      <article class="saved-card">
        <div>
          <div class="meta-badges">
            <span class="meta-badge primary">${escapeHtml(item.destination)}</span>
            <span class="meta-badge">${escapeHtml(item.days)} Days</span>
            <span class="meta-badge">${escapeHtml(item.budget)}</span>
          </div>
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.summary || "Personalized itinerary ready to explore.")}</p>
          <p><small>Style: ${escapeHtml(item.travel_style)} · Created ${escapeHtml(
        formatDateDisplay(item.created_at)
      )}</small></p>
        </div>
        <div class="card-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="view" data-id="${escapeHtml(
            item.id
          )}">View</button>
          <button type="button" class="btn btn-accent btn-sm" data-action="book" data-id="${escapeHtml(
            item.id
          )}">Book</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="rename" data-id="${escapeHtml(
            item.id
          )}">Rename</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="delete" data-id="${escapeHtml(
            item.id
          )}">Delete</button>
        </div>
      </article>
    `
    )
    .join("");

  grid.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      const found = state.savedItineraries.find((x) => x.id === id);
      if (!found) return;

      if (action === "view") {
        switchTab("planner");
        renderItineraryViewer(found);
      } else if (action === "book") {
        openBookingModalForItinerary(found);
      } else if (action === "rename") {
        openRenameModal(found);
      } else if (action === "delete") {
        openConfirmModal(
          `Delete "${found.title}"? Existing bookings linked to it will be kept.`,
          async () => {
            await apiFetch(`/itineraries/${encodeURIComponent(id)}`, { method: "DELETE" });
            if (state.currentItinerary && state.currentItinerary.id === id) {
              state.currentItinerary.id = null;
              document.getElementById("saveCurrentTripBtn").classList.remove("hidden");
              document.getElementById("renameCurrentTripBtn").classList.add("hidden");
            }
            showToast("Itinerary deleted.", "success");
            await loadSavedItineraries();
          }
        );
      }
    });
  });
}

function openRenameModal(itinerary) {
  setInlineError("renameError", "");
  document.getElementById("renameItineraryId").value = itinerary.id;
  document.getElementById("renameTitleInput").value = itinerary.title || "";
  document.getElementById("renameModal").classList.remove("hidden");
}

function closeRenameModal() {
  document.getElementById("renameModal").classList.add("hidden");
}

async function handleRenameSubmit(event) {
  event.preventDefault();
  setInlineError("renameError", "");
  const id = document.getElementById("renameItineraryId").value;
  const title = document.getElementById("renameTitleInput").value.trim();

  if (title.length < 2) {
    setInlineError("renameError", "Title must be at least 2 characters.");
    return;
  }

  try {
    const updated = await apiFetch(`/itineraries/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
    closeRenameModal();
    if (state.currentItinerary && state.currentItinerary.id === id) {
      renderItineraryViewer(updated);
    }
    await loadSavedItineraries();
    showToast("Itinerary renamed.", "success");
  } catch (err) {
    setInlineError("renameError", err.message);
  }
}

// ---------------------------------------------------------------------------
// Bookings CRUD
// ---------------------------------------------------------------------------

function populateItineraryDropdown() {
  const select = document.getElementById("bookingItinerarySelect");
  const currentValue = select.value;
  const options = ['<option value="">-- Custom / Standalone Booking --</option>'].concat(
    state.savedItineraries.map(
      (item) =>
        `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title)} (${escapeHtml(
          item.destination
        )}, ${escapeHtml(item.days)}d)</option>`
    )
  );
  select.innerHTML = options.join("");
  if (currentValue) select.value = currentValue;
}

function updateBookingPricePreview() {
  const start = document.getElementById("bookingStartDate").value;
  const end = document.getElementById("bookingEndDate").value;
  const travelers = document.getElementById("bookingTravelers").value;
  const tier = document.getElementById("bookingTier").value;
  const { nights, total } = calculateBookingEstimate(start, end, travelers, tier);

  document.getElementById("pricePreviewValue").textContent = `$${total.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  document.getElementById("priceBreakdownText").textContent =
    nights > 0
      ? `${nights} night${nights > 1 ? "s" : ""} · ${travelers} traveler(s) · ${tier} tier`
      : "Enter valid start and end dates";
}

function openBookingModalForItinerary(itinerary) {
  setInlineError("bookingFormError", "");
  document.getElementById("bookingModalTitle").textContent = "Book Your Trip";
  document.getElementById("submitBookingText").textContent = "Submit Booking Request";
  document.getElementById("bookingEditId").value = "";
  document.getElementById("linkedItineraryField").classList.remove("hidden");

  populateItineraryDropdown();
  const select = document.getElementById("bookingItinerarySelect");
  select.value = itinerary?.id || "";

  const start = todayIso();
  const days = itinerary?.days ? Math.max(Number(itinerary.days) - 1, 1) : 3;
  const tierMap = { budget: "budget", moderate: "standard", luxury: "luxury" };

  document.getElementById("bookingDestination").value = itinerary?.destination || "";
  document.getElementById("bookingName").value = "";
  document.getElementById("bookingEmail").value = "";
  document.getElementById("bookingPhone").value = "";
  document.getElementById("bookingTravelers").value = itinerary?.travelers || 2;
  document.getElementById("bookingStartDate").value = start;
  document.getElementById("bookingEndDate").value = addDaysToIso(start, days);
  document.getElementById("bookingTier").value = tierMap[itinerary?.budget] || "standard";
  document.getElementById("bookingRequests").value = "";

  updateBookingPricePreview();
  document.getElementById("bookingModal").classList.remove("hidden");
}

function openEditBookingModal(booking) {
  setInlineError("bookingFormError", "");
  document.getElementById("bookingModalTitle").textContent = "Update Booking";
  document.getElementById("submitBookingText").textContent = "Save Booking Changes";
  document.getElementById("bookingEditId").value = booking.id;
  document.getElementById("linkedItineraryField").classList.add("hidden");

  document.getElementById("bookingDestination").value = booking.destination || "";
  document.getElementById("bookingName").value = booking.traveler_name || "";
  document.getElementById("bookingEmail").value = booking.traveler_email || "";
  document.getElementById("bookingPhone").value = booking.traveler_phone || "";
  document.getElementById("bookingTravelers").value = booking.travelers_count || 1;
  document.getElementById("bookingStartDate").value = booking.start_date || "";
  document.getElementById("bookingEndDate").value = booking.end_date || "";
  document.getElementById("bookingTier").value = booking.accommodation_tier || "standard";
  document.getElementById("bookingRequests").value = booking.special_requests || "";

  updateBookingPricePreview();
  document.getElementById("bookingModal").classList.remove("hidden");
}

function closeBookingModal() {
  document.getElementById("bookingModal").classList.add("hidden");
}

async function handleBookingSubmit(event) {
  event.preventDefault();
  setInlineError("bookingFormError", "");

  const editId = document.getElementById("bookingEditId").value.trim();
  const itineraryId = document.getElementById("bookingItinerarySelect").value || null;
  const destination = document.getElementById("bookingDestination").value.trim();
  const travelerName = document.getElementById("bookingName").value.trim();
  const travelerEmail = document.getElementById("bookingEmail").value.trim();
  const travelerPhone = document.getElementById("bookingPhone").value.trim();
  const travelersCount = Number(document.getElementById("bookingTravelers").value);
  const startDate = document.getElementById("bookingStartDate").value;
  const endDate = document.getElementById("bookingEndDate").value;
  const accommodationTier = document.getElementById("bookingTier").value;
  const specialRequests = document.getElementById("bookingRequests").value.trim();

  if (destination.length < 2) {
    setInlineError("bookingFormError", "Destination is required.");
    return;
  }
  if (travelerName.length < 2) {
    setInlineError("bookingFormError", "Traveler full name is required.");
    return;
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(travelerEmail)) {
    setInlineError("bookingFormError", "Please enter a valid email address.");
    return;
  }
  if (!startDate || !endDate || endDate < startDate) {
    setInlineError("bookingFormError", "End date must be on or after the start date.");
    return;
  }

  const submitBtn = document.getElementById("submitBookingBtn");
  const spinner = document.getElementById("bookingSpinner");
  submitBtn.disabled = true;
  spinner.classList.remove("hidden");

  try {
    if (editId) {
      await apiFetch(`/bookings/${encodeURIComponent(editId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          traveler_name: travelerName,
          traveler_email: travelerEmail,
          traveler_phone: travelerPhone,
          start_date: startDate,
          end_date: endDate,
          travelers_count: travelersCount,
          accommodation_tier: accommodationTier,
          special_requests: specialRequests,
        }),
      });
      showToast("Booking updated!", "success");
    } else {
      await apiFetch("/bookings", {
        method: "POST",
        body: JSON.stringify({
          itinerary_id: itineraryId,
          destination,
          traveler_name: travelerName,
          traveler_email: travelerEmail,
          traveler_phone: travelerPhone,
          start_date: startDate,
          end_date: endDate,
          travelers_count: travelersCount,
          accommodation_tier: accommodationTier,
          special_requests: specialRequests,
        }),
      });
      showToast("Booking request submitted!", "success");
      switchTab("bookings");
    }

    closeBookingModal();
    await loadBookings();
  } catch (err) {
    setInlineError("bookingFormError", err.message);
  } finally {
    submitBtn.disabled = false;
    spinner.classList.add("hidden");
  }
}

async function loadBookings() {
  const listEl = document.getElementById("bookingsList");
  setInlineError("bookingsError", "");

  try {
    const allBookings = await apiFetch("/bookings");
    state.bookings = allBookings;
    document.getElementById("bookingsCountBadge").textContent = String(allBookings.length);
    updateBookingStats(allBookings);
    renderBookingsList();
  } catch (err) {
    setInlineError("bookingsError", err.message);
    listEl.innerHTML = `<div class="empty-state">Unable to load bookings.</div>`;
  }
}

function updateBookingStats(bookings) {
  const pending = bookings.filter((b) => b.status === "pending").length;
  const confirmed = bookings.filter((b) => b.status === "confirmed").length;
  const activeValue = bookings
    .filter((b) => b.status !== "cancelled")
    .reduce((sum, b) => sum + Number(b.estimated_price || 0), 0);

  document.getElementById("statTotalBookings").textContent = String(bookings.length);
  document.getElementById("statPendingBookings").textContent = String(pending);
  document.getElementById("statConfirmedBookings").textContent = String(confirmed);
  document.getElementById("statEstimatedTotal").textContent = `$${activeValue.toLocaleString(
    undefined,
    { maximumFractionDigits: 0 }
  )}`;
}

function renderBookingsList() {
  const listEl = document.getElementById("bookingsList");
  const filter = state.bookingStatusFilter;
  const filtered =
    filter === "all" ? state.bookings : state.bookings.filter((b) => b.status === filter);

  if (!filtered.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>No ${filter === "all" ? "" : escapeHtml(filter)} bookings found</h3>
        <p>Click "+ New Booking Request" or book directly from any generated itinerary.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered
    .map((booking) => {
      const price = Number(booking.estimated_price || 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

      return `
      <article class="booking-card">
        <div class="booking-main">
          <div class="booking-top-row">
            <span class="status-badge ${escapeHtml(booking.status)}">${escapeHtml(
        booking.status
      )}</span>
            <h3>${escapeHtml(booking.destination)}</h3>
          </div>
          <div>
            <strong>${escapeHtml(booking.traveler_name)}</strong> ·
            <span>${escapeHtml(booking.traveler_email)}</span>
            ${booking.traveler_phone ? ` · <span>${escapeHtml(booking.traveler_phone)}</span>` : ""}
          </div>
          <div class="booking-meta-grid">
            <span>📅 ${escapeHtml(booking.start_date)} → ${escapeHtml(booking.end_date)}</span>
            <span>👥 ${escapeHtml(booking.travelers_count)} traveler(s)</span>
            <span>🏨 ${escapeHtml(booking.accommodation_tier)} tier</span>
          </div>
          ${
            booking.special_requests
              ? `<p style="margin-top:8px;font-size:0.86rem;color:var(--ink-muted)">Notes: ${escapeHtml(
                  booking.special_requests
                )}</p>`
              : ""
          }
        </div>
        <div class="booking-side">
          <div class="booking-price">$${price}</div>
          <div class="booking-actions">
            ${
              booking.status !== "confirmed"
                ? `<button type="button" class="btn btn-primary btn-sm" data-baction="confirm" data-id="${escapeHtml(
                    booking.id
                  )}">Confirm</button>`
                : ""
            }
            ${
              booking.status !== "cancelled"
                ? `<button type="button" class="btn btn-secondary btn-sm" data-baction="cancel" data-id="${escapeHtml(
                    booking.id
                  )}">Cancel</button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm" data-baction="edit" data-id="${escapeHtml(
              booking.id
            )}">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm" data-baction="delete" data-id="${escapeHtml(
              booking.id
            )}">Delete</button>
          </div>
        </div>
      </article>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-baction]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const action = btn.dataset.baction;
      const booking = state.bookings.find((b) => b.id === id);
      if (!booking) return;

      try {
        if (action === "confirm") {
          await apiFetch(`/bookings/${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "confirmed" }),
          });
          showToast("Booking confirmed!", "success");
          await loadBookings();
        } else if (action === "cancel") {
          await apiFetch(`/bookings/${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "cancelled" }),
          });
          showToast("Booking cancelled.", "warning");
          await loadBookings();
        } else if (action === "edit") {
          openEditBookingModal(booking);
        } else if (action === "delete") {
          openConfirmModal(
            `Permanently delete booking for ${booking.traveler_name} (${booking.destination})?`,
            async () => {
              await apiFetch(`/bookings/${encodeURIComponent(id)}`, { method: "DELETE" });
              showToast("Booking deleted.", "success");
              await loadBookings();
            }
          );
        }
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Confirm Modal
// ---------------------------------------------------------------------------

function openConfirmModal(message, onConfirm) {
  document.getElementById("confirmModalMessage").textContent = message;
  state.confirmAction = onConfirm;
  document.getElementById("confirmModal").classList.remove("hidden");
}

function closeConfirmModal() {
  state.confirmAction = null;
  document.getElementById("confirmModal").classList.add("hidden");
}

// ---------------------------------------------------------------------------
// Initialization & Event Wiring
// ---------------------------------------------------------------------------

function wireEvents() {
  // Navigation tabs
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      switchTab(tab);
      if (tab === "itineraries") loadSavedItineraries();
      if (tab === "bookings") loadBookings();
    });
  });

  // Quick destination chips
  document.querySelectorAll("[data-dest]").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.getElementById("destinationInput").value = chip.dataset.dest;
      document.getElementById("destinationInput").focus();
    });
  });

  // Sync days slider & input
  const daysRange = document.getElementById("daysRange");
  const daysInput = document.getElementById("daysInput");
  const daysLabel = document.getElementById("daysValueLabel");
  const syncDays = (val) => {
    const clamped = Math.min(14, Math.max(1, Number(val) || 1));
    daysRange.value = String(clamped);
    daysInput.value = String(clamped);
    daysLabel.textContent = `${clamped} day${clamped > 1 ? "s" : ""}`;
  };
  daysRange.addEventListener("input", (e) => syncDays(e.target.value));
  daysInput.addEventListener("change", (e) => syncDays(e.target.value));

  // Planner form submit
  document.getElementById("plannerForm").addEventListener("submit", handleGenerateSubmit);

  // Viewer actions
  document.getElementById("bookCurrentTripBtn").addEventListener("click", () => {
    openBookingModalForItinerary(state.currentItinerary);
  });
  document
    .getElementById("saveCurrentTripBtn")
    .addEventListener("click", saveCurrentViewerItinerary);
  document.getElementById("renameCurrentTripBtn").addEventListener("click", () => {
    if (state.currentItinerary && state.currentItinerary.id) {
      openRenameModal(state.currentItinerary);
    }
  });
  document.getElementById("printTripBtn").addEventListener("click", () => window.print());

  document.getElementById("toggleAllDaysBtn").addEventListener("click", () => {
    state.allDaysExpanded = !state.allDaysExpanded;
    document.querySelectorAll("#daysContainer .day-card").forEach((card) => {
      card.classList.toggle("collapsed", !state.allDaysExpanded);
      card
        .querySelector(".day-card-header")
        ?.setAttribute("aria-expanded", String(state.allDaysExpanded));
    });
    document.getElementById("toggleAllDaysBtn").textContent = state.allDaysExpanded
      ? "Collapse All"
      : "Expand All";
  });

  // Saved itineraries controls
  document.getElementById("refreshItinerariesBtn").addEventListener("click", loadSavedItineraries);
  let searchTimer = null;
  document.getElementById("itinerarySearchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadSavedItineraries, 280);
  });

  // Bookings controls
  document
    .getElementById("newBookingBtn")
    .addEventListener("click", () => openBookingModalForItinerary(state.currentItinerary));
  document.getElementById("refreshBookingsBtn").addEventListener("click", loadBookings);

  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.bookingStatusFilter = pill.dataset.status;
      document.querySelectorAll(".filter-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
      renderBookingsList();
    });
  });

  // Booking modal events
  document.getElementById("closeBookingModalBtn").addEventListener("click", closeBookingModal);
  document.getElementById("cancelBookingModalBtn").addEventListener("click", closeBookingModal);
  document.getElementById("bookingForm").addEventListener("submit", handleBookingSubmit);
  document.getElementById("bookingItinerarySelect").addEventListener("change", (e) => {
    const selected = state.savedItineraries.find((item) => item.id === e.target.value);
    if (selected) {
      document.getElementById("bookingDestination").value = selected.destination || "";
      const start = document.getElementById("bookingStartDate").value || todayIso();
      document.getElementById("bookingStartDate").value = start;
      document.getElementById("bookingEndDate").value = addDaysToIso(
        start,
        Math.max(Number(selected.days) - 1, 1)
      );
      updateBookingPricePreview();
    }
  });
  ["bookingStartDate", "bookingEndDate", "bookingTravelers", "bookingTier"].forEach((id) => {
    document.getElementById(id).addEventListener("change", updateBookingPricePreview);
    document.getElementById(id).addEventListener("input", updateBookingPricePreview);
  });

  // Rename modal events
  document.getElementById("closeRenameModalBtn").addEventListener("click", closeRenameModal);
  document.getElementById("cancelRenameModalBtn").addEventListener("click", closeRenameModal);
  document.getElementById("renameForm").addEventListener("submit", handleRenameSubmit);

  // Confirm modal events
  document.getElementById("closeConfirmModalBtn").addEventListener("click", closeConfirmModal);
  document.getElementById("cancelConfirmBtn").addEventListener("click", closeConfirmModal);
  document.getElementById("proceedConfirmBtn").addEventListener("click", async () => {
    const action = state.confirmAction;
    closeConfirmModal();
    if (action) {
      try {
        await action();
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  wireEvents();
  await checkApiHealth();
  loadSavedItineraries();
  loadBookings();
});
function normalizeBookings(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.bookings)) return payload.bookings;
  if (payload && Array.isArray(payload.data)) return payload.data;
  return [];
}

async function fetchBookingsSafe(apiBaseUrl) {
  try {
    const res = await fetch(`${apiBaseUrl}/bookings`);
    if (!res.ok) return [];
    const raw = await res.json();
    return normalizeBookings(raw);
  } catch (err) {
    console.error("Failed to load bookings:", err);
    return [];
  }
}

function getFilteredBookings(bookings, selectedStatus = "All") {
  const safeList = normalizeBookings(bookings);
  if (!selectedStatus || selectedStatus === "All") {
    return safeList;
  }
  return safeList.filter(
    (item) => (item?.status || "Pending").toLowerCase() === selectedStatus.toLowerCase()
  );
}
const list = Array.isArray(bookings)
  ? bookings
  : Array.isArray(bookings?.bookings)
    ? bookings.bookings
    : [];
function getFilteredBookings(bookings, selectedStatus = "All") {
  const safeList = Array.isArray(bookings)
    ? bookings
    : Array.isArray(bookings?.bookings)
      ? bookings.bookings
      : Array.isArray(bookings?.data)
        ? bookings.data
        : [];

  if (!selectedStatus || selectedStatus.toLowerCase() === "all") {
    return safeList;
  }

  return safeList.filter(
    (item) =>
      (item?.status || "Pending").toLowerCase() ===
      selectedStatus.toLowerCase()
  );
}
function toBookingsArray(source) {
  if (Array.isArray(source)) return source;
  if (source && Array.isArray(source.bookings)) return source.bookings;
  if (source && Array.isArray(source.data)) return source.data;
  return [];
}

async function loadBookingsSafe(apiBaseUrl = "http://127.0.0.1:8000") {
  try {
    const response = await fetch(`${apiBaseUrl}/bookings`);
    if (!response.ok) return [];
    const data = await response.json();
    return toBookingsArray(data);
  } catch (error) {
    console.error("Error loading bookings:", error);
    return [];
  }
}

function getFilteredBookings(bookings, statusFilter = "all") {
  const list = toBookingsArray(bookings);
  const normalizedFilter = String(statusFilter || "all").toLowerCase();

  if (normalizedFilter === "all") {
    return list;
  }

  return list.filter(
    (booking) =>
      String(booking?.status || "Pending").toLowerCase() === normalizedFilter
  );
}
window.addEventListener("error", (e) => console.error("EXACT LINE:", e.filename, e.lineno, e.error));
(() => {
  const toArray = (val) => {
    if (Array.isArray(val)) return val;
    if (val && typeof val === "object") {
      if (Array.isArray(val.bookings)) return val.bookings;
      if (Array.isArray(val.data)) return val.data;
      if (Array.isArray(val.items)) return val.items;
    }
    return [];
  };

  // Global safe filter helper agar kahin bhi bookings.filter call ho
  window.safeFilterBookings = function (bookings, status = "all") {
    const list = toArray(bookings);
    const target = String(status || "all").trim().toLowerCase();
    if (!target || target === "all") return list;
    return list.filter(
      (b) => String(b?.status || "Pending").trim().toLowerCase() === target
    );
  };

  // Array.prototype.filter par guard: agar kisi non-array par accidentally call ho jaye toh crash na ho
  const origFilter = Array.prototype.filter;
  Object.defineProperty(window, "bookings", {
    configurable: true,
    get() {
      return this._safeBookings || [];
    },
    set(v) {
      this._safeBookings = toArray(v);
    },
  });

  // Fetch responses ko automatically array mein normalize karna
  const origJson = Response.prototype.json;
  Response.prototype.json = async function (...args) {
    const data = await origJson.apply(this, args);
    if (this.url && this.url.includes("/bookings") && !Array.isArray(data)) {
      return toArray(data);
    }
    return data;
  };
})();
(Array.isArray(bookings) ? bookings : []).filter()
const API_BASE = window.API_BASE_URL || "http://127.0.0.1:8000";

let bookingsState = [];
let activeBookingFilter = "all";

function extractBookingsArray(payload) {
  if (Array.isArray(payload)) {
    return payload.filter((item) => item && typeof item === "object");
  }
  if (payload && typeof payload === "object") {
    if (Array.isArray(payload.bookings)) {
      return payload.bookings.filter((item) => item && typeof item === "object");
    }
    if (Array.isArray(payload.data)) {
      return payload.data.filter((item) => item && typeof item === "object");
    }
    if (Array.isArray(payload.items)) {
      return payload.items.filter((item) => item && typeof item === "object");
    }
  }
  return [];
}

function filterBookingsSafe(bookings, status = "all") {
  const list = extractBookingsArray(bookings);
  const normalizedStatus = String(status || "all").trim().toLowerCase();

  if (!normalizedStatus || normalizedStatus === "all") {
    return list;
  }

  return list.filter((booking) => {
    const bookingStatus = String(booking?.status || "Pending")
      .trim()
      .toLowerCase();
    return bookingStatus === normalizedStatus;
  });
}

function updateBookingsBadgeAndStats(bookings) {
  const list = extractBookingsArray(bookings);

  const badgeEl =
    document.getElementById("bookingsCountBadge") ||
    document.querySelector("[data-bookings-count]");
  if (badgeEl) {
    badgeEl.textContent = String(list.length);
  }

  const totalEl = document.getElementById("statTotalBookings");
  const pendingEl = document.getElementById("statPendingBookings");
  const confirmedEl = document.getElementById("statConfirmedBookings");
  const valueEl = document.getElementById("statEstimatedTotal");

  const pendingCount = filterBookingsSafe(list, "pending").length;
  const confirmedCount = filterBookingsSafe(list, "confirmed").length;
  const totalValue = list.reduce((sum, item) => {
    const num = Number(item?.amount ?? item?.price ?? item?.budget ?? 0);
    return sum + (Number.isFinite(num) ? num : 0);
  }, 0);

  if (totalEl) totalEl.textContent = String(list.length);
  if (pendingEl) pendingEl.textContent = String(pendingCount);
  if (confirmedEl) confirmedEl.textContent = String(confirmedCount);
  if (valueEl) valueEl.textContent = `$${totalValue.toLocaleString()}`;
}

async function loadBookingsFromBackend(statusFilter = activeBookingFilter) {
  activeBookingFilter = statusFilter || "all";

  const errorBox =
    document.getElementById("bookingsError") ||
    document.querySelector(".bookings-error");
  const listContainer =
    document.getElementById("bookingsList") ||
    document.querySelector(".bookings-list");

  try {
    const res = await fetch(`${API_BASE}/bookings`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const rawData = await res.json();
    bookingsState = extractBookingsArray(rawData);

    if (errorBox) {
      errorBox.textContent = "";
      errorBox.classList.add("hidden");
    }

    updateBookingsBadgeAndStats(bookingsState);
    const visibleBookings = filterBookingsSafe(bookingsState, activeBookingFilter);

    if (listContainer) {
      if (visibleBookings.length === 0) {
        listContainer.innerHTML = `<p class="empty-state">No bookings found.</p>`;
      } else {
        listContainer.innerHTML = visibleBookings
          .map(
            (b, idx) => `
          <div class="booking-card">
            <strong>${b.destination || b.title || `Booking #${b.id || idx + 1}`}</strong>
            <span>Status: ${b.status || "Pending"}</span>
          </div>
        `
          )
          .join("");
      }
    }

    return visibleBookings;
  } catch (err) {
    console.error("Bookings load error:", err);
    bookingsState = [];
    updateBookingsBadgeAndStats([]);
    if (errorBox) {
      errorBox.textContent = "Unable to load bookings.";
      errorBox.classList.remove("hidden");
    }
    return [];
  }
}