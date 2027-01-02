const viewport = document.getElementById("viewport");
const frameLabel = document.getElementById("frame-label");
const navLinks = document.querySelectorAll(".nav-link");
const pages = document.querySelectorAll(".page");

let mapInstance = null;
let cvLoaded = false;

/* =========================================================
   1. PAGE NAVIGATION + NUMBERED 120 FILM FRAMES
   ========================================================= */
const FRAME_ORDER = [
  { key: "00", page: "secret-00",   frame: "00", eggId: "secret-00" },
  { key: "0",  page: "secret-0",    frame: "0",  eggId: "secret-0" },
  { key: "1",  page: "home",        frame: "01" },
  { key: "2",  page: "album",       frame: "02" },
  { key: "3",  page: "projects",    frame: "03" },
  { key: "4",  page: "map",         frame: "04" },
  { key: "5",  page: "engineering", frame: "05" },
  { key: "6",  page: "lists",       frame: "06" },
  { key: "7",  page: "links",       frame: "07" },
  { key: "8",  page: "about",       frame: "08" },
];

const FRAME_BY_PAGE = Object.fromEntries(FRAME_ORDER.map((entry, idx) => [entry.page, { ...entry, idx }]));
const NUM_CROP = { left: 0.052394, top: 0.036977, width: 0.034178, height: 0.033721 };
const frameNumLayers = new Map(
  Array.from(document.querySelectorAll(".frame-num-layer")).map((img) => [img.dataset.frameKey, img])
);
let currentFrameIdx = FRAME_BY_PAGE.home.idx;
let currentFrameKey = "1";

function syncLoupeNumberImage() {
  if (!loupeBorderClone) return;
  loupeBorderClone.style.backgroundImage = `url("assets/frame/${currentFrameKey}.webp"), url("assets/frame/blankframe.webp")`;
}

function setFrameNumber(frameKey) {
  if (frameKey === currentFrameKey) return;
  frameNumLayers.get(currentFrameKey)?.classList.remove("is-active");
  frameNumLayers.get(frameKey)?.classList.add("is-active");
  currentFrameKey = frameKey;
  syncLoupeNumberImage();
}

function openPage(pageId, frameNum) {
  closeLightbox();
  pages.forEach((p) => p.classList.toggle("active", p.id === `page-${pageId}`));
  navLinks.forEach((b) => b.classList.toggle("active", b.dataset.page === pageId));

  const frameEntry = FRAME_BY_PAGE[pageId];
  if (frameEntry) {
    currentFrameIdx = frameEntry.idx;
    setFrameNumber(frameEntry.key);
    if (frameEntry.eggId && typeof discoverEgg === "function") {
      discoverEgg(frameEntry.eggId);
    }
  }

  if (frameNum) {
    frameLabel.textContent = `${frameNum} · ${pageId.toUpperCase()}`;
  } else if (frameEntry) {
    frameLabel.textContent = `${frameEntry.frame} · ${pageId.toUpperCase()}`;
  }

  viewport.scrollTop = 0;

  if (pageId === "map") initMap();
  if (pageId === "engineering") renderActiveEngPdf();
  if (pageId === "album") updateMonthOutline();
  if (pageId === "projects") showProjectsOverview();
  if (pageId !== "home" && pageId !== "album" && pageId !== "projects" && pageId !== "secret-0" && pageId !== "secret-00") hideLoupe();
  else loupeReady = false;
}

navLinks.forEach((btn) => {
  btn.addEventListener("click", () => openPage(btn.dataset.page, btn.dataset.frame));
});

// Sideways click-and-drag scrubbing on the top-left scanned film frame number
const frameScrubZone = document.getElementById("frame-scrub-zone");
if (frameScrubZone) {
  let scrubbing = false;
  let startX = 0;
  let startIdx = 0;
  let previewIdx = 0;

  const endScrub = (e) => {
    if (!scrubbing) return;
    scrubbing = false;
    frameScrubZone.classList.remove("is-dragging");
    if (e && frameScrubZone.hasPointerCapture && frameScrubZone.hasPointerCapture(e.pointerId)) {
      frameScrubZone.releasePointerCapture(e.pointerId);
    }
    if (previewIdx !== startIdx) {
      const target = FRAME_ORDER[previewIdx];
      openPage(target.page, target.frame);
    }
  };

  frameScrubZone.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    scrubbing = true;
    startX = e.clientX;
    startIdx = currentFrameIdx;
    previewIdx = currentFrameIdx;
    frameScrubZone.classList.add("is-dragging");
    if (frameScrubZone.setPointerCapture) frameScrubZone.setPointerCapture(e.pointerId);
  });

  frameScrubZone.addEventListener("pointermove", (e) => {
    if (!scrubbing) return;
    const dx = e.clientX - startX;
    const frameW = frameScrubZone.closest(".film-frame")?.getBoundingClientRect().width || 900;
    const stepPx = Math.max(8, Math.min(14, frameW * 0.014));
    // Drag left -> next frame (1 -> 2 -> ... -> 8); drag right past 1 -> secret 0 -> 00
    const nextIdx = Math.max(0, Math.min(FRAME_ORDER.length - 1, startIdx + Math.round(-dx / stepPx)));
    if (nextIdx !== previewIdx) {
      previewIdx = nextIdx;
      const target = FRAME_ORDER[nextIdx];
      // Swap only the number overlay while dragging; load the full page on release
      setFrameNumber(target.key);
      if (frameLabel) frameLabel.textContent = `${target.frame} · ${target.page.toUpperCase()}`;
    }
  });

  frameScrubZone.addEventListener("pointerup", endScrub);
  frameScrubZone.addEventListener("pointercancel", endScrub);
}

/* =========================================================
   2. PHOTO ALBUM: TIMELINE + GOOGLE-DOCS OUTLINE + GALLERIES
   ========================================================= */
const albumTabBtns = document.querySelectorAll("[data-album-tab]");
const albumPanels = document.querySelectorAll(".album-panel");

function openAlbumTab(tabName) {
  openPage("album", "02");
  albumTabBtns.forEach((b) => b.classList.toggle("active", b.dataset.albumTab === tabName));
  albumPanels.forEach((p) => p.classList.toggle("active", p.id === `album-${tabName}`));
  viewport.scrollTop = 0;
  if (tabName === "timeline") updateMonthOutline();
}

albumTabBtns.forEach((btn) => {
  btn.addEventListener("click", () => openAlbumTab(btn.dataset.albumTab));
});

/* Engineering sub-navigation (cv / portfolio / resume) */
const engTabBtns = document.querySelectorAll("[data-eng-tab]");
const engPanels = document.querySelectorAll(".eng-panel");

function openEngTab(tabName) {
  engTabBtns.forEach((b) => b.classList.toggle("active", b.dataset.engTab === tabName));
  engPanels.forEach((p) => p.classList.toggle("active", p.id === `eng-${tabName}`));
  openPage("engineering", "05");
}

engTabBtns.forEach((btn) => {
  btn.addEventListener("click", () => openEngTab(btn.dataset.engTab));
});

// Build right-side month outline from .month-section headers (auto-populated from data/timeline.json when present)
const timelineFeed = document.getElementById("timeline-feed");
const monthOutline = document.getElementById("month-outline");
let monthSections = [];
let outlineButtons = [];

function encodeAssetPath(path) {
  const raw = String(path || "");
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    url.pathname = url.pathname
      .split("/")
      .map((seg) => {
        try {
          return encodeURIComponent(decodeURIComponent(seg));
        } catch {
          return encodeURIComponent(seg);
        }
      })
      .join("/");
    return url.toString();
  }
  return raw
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function buildMonthOutline() {
  if (!monthOutline) return;
  monthSections = Array.from(document.querySelectorAll(".month-section"));
  monthOutline.innerHTML = "";

  monthSections.forEach((sec, idx) => {
    const btn = document.createElement("button");
    btn.className = `outline-link ink${idx === 0 ? " active" : ""}`;
    btn.dataset.target = sec.id;
    btn.textContent = sec.dataset.monthLabel || sec.querySelector("h2")?.textContent || "";
    btn.addEventListener("click", () => {
      outlineButtons.forEach((b) => b.classList.toggle("active", b === btn));
      const offset = Math.max(
        0,
        sec.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top +
          viewport.scrollTop - 14
      );
      viewport.scrollTo({ top: offset, behavior: "smooth" });
    });
    monthOutline.appendChild(btn);
  });

  outlineButtons = Array.from(monthOutline.querySelectorAll(".outline-link"));
}

const timelineVideoObserver = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const vid = entry.target;
          if (entry.isIntersecting) {
            if (!vid.src && vid.dataset.src) {
              vid.src = vid.dataset.src;
            }
            vid.play().catch(() => {});
          } else {
            vid.pause();
          }
        });
      },
      { root: viewport, rootMargin: "250px 0px" }
    )
  : null;

function createTimelineMedia(item, eager) {
  const fig = document.createElement("figure");
  fig.className = "media-item tl-item";

  const fullSrc = encodeAssetPath(item.src);
  if (item.type === "video") {
    const vid = document.createElement("video");
    const thumbSrc = item.thumb ? encodeAssetPath(item.thumb) : fullSrc;
    vid.dataset.src = thumbSrc;
    vid.dataset.fullSrc = fullSrc;
    vid.loop = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "none";
    vid.dataset.expand = "video";
    if (timelineVideoObserver) {
      timelineVideoObserver.observe(vid);
    } else {
      vid.src = thumbSrc;
      vid.autoplay = true;
    }
    fig.appendChild(vid);
  } else {
    const img = document.createElement("img");
    const thumbSrc = item.thumb ? encodeAssetPath(item.thumb) : fullSrc;
    img.src = thumbSrc;
    img.dataset.fullSrc = fullSrc;
    img.alt = item.alt || "";
    img.loading = eager ? "eager" : "lazy";
    img.dataset.expand = "image";
    img.addEventListener("error", () => {
      if (!img.dataset.retriedFull && img.src !== fullSrc) {
        img.dataset.retriedFull = "1";
        img.src = fullSrc;
      } else {
        img.classList.add("is-placeholder");
      }
    });
    fig.appendChild(img);
  }

  return fig;
}

function appendSlotRows(container, items, state) {
  const land = [];
  const port = [];
  (items || []).forEach((item) => {
    if (item.orient === "landscape") land.push(item);
    else port.push(item);
  });

  function makeLandSlot() {
    const fig = createTimelineMedia(land.shift(), state.itemIdx++ < 8);
    fig.classList.add("tl-slot-land");
    return fig;
  }

  function makePortSlot() {
    const pair = document.createElement("div");
    pair.className = "tl-slot-port-pair";
    pair.appendChild(createTimelineMedia(port.shift(), state.itemIdx++ < 8));
    if (port.length > 0) {
      pair.appendChild(createTimelineMedia(port.shift(), state.itemIdx++ < 8));
    } else {
      const halfSpacer = document.createElement("div");
      halfSpacer.className = "tl-spacer";
      halfSpacer.setAttribute("aria-hidden", "true");
      pair.appendChild(halfSpacer);
    }
    return pair;
  }

  // Build rows of 2 slots each: each slot is either 1 horizontal or 2 verticals.
  // Always keep blank spacer slots pushed to the far right edge of the row.
  while (land.length > 0 || port.length > 0) {
    const row = document.createElement("div");
    row.className = "tl-row";

    if (port.length === 1 && land.length >= 2) {
      // Avoid a half-empty vertical slot when two horizontals can make a full row
      row.appendChild(makeLandSlot());
      row.appendChild(makeLandSlot());
    } else if (land.length > 0 && port.length > 0) {
      const isPartialPort = port.length === 1;
      if (isPartialPort || state.landFirst) {
        row.appendChild(makeLandSlot());
        row.appendChild(makePortSlot());
      } else {
        row.appendChild(makePortSlot());
        row.appendChild(makeLandSlot());
      }
      if (!isPartialPort) state.landFirst = !state.landFirst;
    } else if (land.length > 0) {
      row.appendChild(makeLandSlot());
      if (land.length > 0) {
        row.appendChild(makeLandSlot());
      } else {
        const spacer = document.createElement("div");
        spacer.className = "tl-spacer tl-slot-land";
        spacer.setAttribute("aria-hidden", "true");
        row.appendChild(spacer);
      }
    } else {
      row.appendChild(makePortSlot());
      if (port.length > 0) {
        row.appendChild(makePortSlot());
      } else {
        const spacer = document.createElement("div");
        spacer.className = "tl-spacer tl-slot-port-pair";
        spacer.setAttribute("aria-hidden", "true");
        row.appendChild(spacer);
      }
    }

    container.appendChild(row);
  }
}

function renderTimelineData(data) {
  if (!timelineFeed || !data || !Array.isArray(data.months) || !data.months.length) return false;

  if (timelineVideoObserver) {
    timelineFeed.querySelectorAll("video").forEach((v) => timelineVideoObserver.unobserve(v));
  }
  timelineFeed.innerHTML = "";
  const state = { itemIdx: 0, landFirst: true };

  data.months.forEach((month) => {
    const sec = document.createElement("section");
    sec.className = "month-section";
    sec.id = month.id;
    sec.dataset.monthLabel = month.label || month.heading || "";

    const h2 = document.createElement("h2");
    h2.className = "month-heading ink";
    h2.textContent = month.heading || month.label || "";
    sec.appendChild(h2);

    if (month.note) {
      const note = document.createElement("p");
      note.className = "timeline-note ink";
      note.textContent = month.note;
      sec.appendChild(note);
    }

    const itemsWrap = document.createElement("div");
    itemsWrap.className = "timeline-items";
    appendSlotRows(itemsWrap, month.items || [], state);

    sec.appendChild(itemsWrap);
    timelineFeed.appendChild(sec);
  });

  buildMonthOutline();
  updateMonthOutline();
  return true;
}

async function loadTimeline() {
  buildMonthOutline();
  if (!timelineFeed) return;

  const renderedFromGlobal = renderTimelineData(window.TIMELINE_DATA);

  try {
    const res = await fetch("data/timeline.json", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.months) && data.months.length) {
        if (!renderedFromGlobal || JSON.stringify(data) !== JSON.stringify(window.TIMELINE_DATA)) {
          renderTimelineData(data);
        }
      }
    }
  } catch {
    // Keeps window.TIMELINE_DATA (or HTML fallback) if fetch fails on file://
  }
}

loadTimeline();

function updateMonthOutline() {
  if (!document.getElementById("album-timeline").classList.contains("active")) return;
  const vpTop = viewport.getBoundingClientRect().top;
  let activeId = monthSections[0]?.id;

  for (const sec of monthSections) {
    if (sec.getBoundingClientRect().top - vpTop <= 80) {
      activeId = sec.id;
    }
  }

  outlineButtons.forEach((btn) => {
    const isActive = btn.dataset.target === activeId;
    btn.classList.toggle("active", isActive);
    if (isActive && monthOutline) {
      const top = btn.offsetTop;
      const bottom = top + btn.offsetHeight;
      if (top < monthOutline.scrollTop) {
        monthOutline.scrollTop = top;
      } else if (bottom > monthOutline.scrollTop + monthOutline.clientHeight) {
        monthOutline.scrollTop = bottom - monthOutline.clientHeight;
      }
    }
  });
}

let scrollTick = false;
viewport.addEventListener("scroll", () => {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => {
    updateMonthOutline();
    if (ctrlHeld && loupeStage) {
      const clonedVp = loupeStage.querySelector(".viewport");
      if (clonedVp) clonedVp.scrollTop = viewport.scrollTop;
    }
    scrollTick = false;
  });
});

// Gallery category switcher (nature / portraits / grad) — shares all timeline photo/video behavior
const galleryFilters = document.querySelectorAll(".gallery-filter");
const galleryGrid = document.getElementById("gallery-grid");
const fallbackGalleryItems = Array.from(document.querySelectorAll("#gallery-grid .media-item")).map((fig) => {
  const vid = fig.querySelector("video");
  const img = fig.querySelector("img");
  const el = vid || img;
  return {
    cat: fig.dataset.galleryCat || "",
    src: el?.getAttribute("src") || "",
    thumb: img?.dataset.thumb || undefined,
    type: vid ? "video" : "image",
    orient: fig.dataset.orient || (vid ? "landscape" : "portrait"),
    alt: img?.alt || ""
  };
});
let galleryCategories = null;
let activeGalleryCat = "nature";

function filterGallery(cat) {
  activeGalleryCat = (cat || "nature").toLowerCase();
  galleryFilters.forEach((b) => b.classList.toggle("active", b.dataset.gallery === activeGalleryCat));
  if (!galleryGrid) return;
  if (timelineVideoObserver) {
    galleryGrid.querySelectorAll("video").forEach((v) => timelineVideoObserver.unobserve(v));
  }

  let matching;
  if (galleryCategories && Array.isArray(galleryCategories[activeGalleryCat])) {
    matching = galleryCategories[activeGalleryCat];
  } else {
    matching = fallbackGalleryItems.filter((item) => item.cat === activeGalleryCat);
  }

  galleryGrid.innerHTML = "";
  appendSlotRows(galleryGrid, matching, { itemIdx: 0, landFirst: true });
  loupeReady = false;
}

function applyGalleriesData(data) {
  if (!data || typeof data.categories !== "object" || !data.categories) return false;
  const hasAny = Object.values(data.categories).some((list) => Array.isArray(list) && list.length > 0);
  if (!hasAny) return false;
  galleryCategories = data.categories;
  filterGallery(activeGalleryCat);
  return true;
}

async function loadGalleries() {
  const renderedFromGlobal = applyGalleriesData(window.GALLERIES_DATA);
  if (!renderedFromGlobal) filterGallery(activeGalleryCat);

  try {
    const res = await fetch("data/galleries.json", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (!renderedFromGlobal || JSON.stringify(data) !== JSON.stringify(window.GALLERIES_DATA)) {
        applyGalleriesData(data);
      }
    }
  } catch {
    // Keeps window.GALLERIES_DATA (or HTML fallback) if fetch fails on file://
  }
}

galleryFilters.forEach((btn) => {
  btn.addEventListener("click", () => filterGallery(btn.dataset.gallery));
});
loadGalleries();

/* =========================================================
   3. IN-FRAME PHOTO & VIDEO EXPANSION
   ========================================================= */
const lightbox = document.getElementById("frame-lightbox");
const lightboxStage = document.getElementById("lightbox-stage");
const lightboxClose = document.getElementById("lightbox-close");
let pausedInlineVideo = null;
let lightboxMedia = null;
let lightboxIsPortrait = false;
let lightboxUpright = false;

function syncLightboxLayout() {
  if (lightbox.hidden || !lightboxMedia) return;

  lightbox.classList.toggle("is-upright", lightboxIsPortrait && lightboxUpright);

  if (lightboxIsPortrait && !lightboxUpright) {
    const rect = lightboxStage.getBoundingClientRect();
    lightboxMedia.classList.add("is-rotated");
    lightboxMedia.style.width = `${rect.height}px`;
    lightboxMedia.style.height = `${rect.width}px`;
  } else {
    lightboxMedia.classList.remove("is-rotated");
    lightboxMedia.style.width = "";
    lightboxMedia.style.height = "";
  }

  loupeReady = false;
}

function setLightboxPortrait(isPortrait) {
  lightboxIsPortrait = isPortrait;
  if (!isPortrait) lightboxUpright = false;
  if (lightboxMedia) {
    lightboxMedia.classList.toggle("is-landscape", !isPortrait);
  }
  syncLightboxLayout();
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-expand]");
  if (!el) return;

  lightboxStage.innerHTML = "";
  lightboxMedia = null;
  lightboxIsPortrait = false;
  lightboxUpright = false;
  lightbox.classList.remove("is-upright");

  if (el.dataset.expand === "image") {
    const img = document.createElement("img");
    img.src = el.dataset.fullSrc || el.currentSrc || el.src;
    img.alt = el.alt || "";
    lightboxMedia = img;
    lightboxStage.appendChild(img);

    lightbox.hidden = false;
    // Use the clicked thumbnail's orientation immediately, then confirm on full-res load
    if (el.naturalWidth && el.naturalHeight) {
      setLightboxPortrait(el.naturalHeight > el.naturalWidth);
    }
    img.addEventListener("load", () => {
      if (lightboxMedia === img && img.naturalWidth && img.naturalHeight) {
        setLightboxPortrait(img.naturalHeight > img.naturalWidth);
      }
    }, { once: true });
  } else if (el.dataset.expand === "video") {
    el.pause();
    pausedInlineVideo = el;

    const vid = document.createElement("video");
    vid.src = el.dataset.fullSrc || el.dataset.src || el.currentSrc || el.src;
    vid.controls = false;
    vid.muted = false;     // unmute when expanded via click
    vid.autoplay = true;
    vid.loop = true;
    vid.playsInline = true;
    vid.currentTime = el.currentTime || 0;
    lightboxMedia = vid;
    lightboxStage.appendChild(vid);

    lightbox.hidden = false;
    if (el.videoWidth && el.videoHeight) {
      setLightboxPortrait(el.videoHeight > el.videoWidth);
    } else {
      vid.addEventListener("loadedmetadata", () => {
        if (lightboxMedia === vid && vid.videoWidth && vid.videoHeight) {
          setLightboxPortrait(vid.videoHeight > vid.videoWidth);
        }
      }, { once: true });
    }
  }

  loupeReady = false;
});

function closeLightbox() {
  if (lightbox.hidden) return;
  lightbox.hidden = true;
  lightbox.classList.remove("is-upright");
  lightboxStage.innerHTML = "";
  lightboxMedia = null;
  lightboxIsPortrait = false;
  lightboxUpright = false;
  loupeReady = false;
  if (pausedInlineVideo) {
    pausedInlineVideo.play().catch(() => {});
    pausedInlineVideo = null;
  }
}

lightbox.addEventListener("contextmenu", (e) => {
  if (lightbox.hidden || !lightboxIsPortrait) return;
  e.preventDefault();
  lightboxUpright = !lightboxUpright;
  syncLightboxLayout();
});

window.addEventListener("resize", () => {
  if (!lightbox.hidden) syncLightboxLayout();
});

lightboxClose.addEventListener("click", closeLightbox);
lightbox.addEventListener("click", (e) => {
  if (e.target === lightboxClose) return;
  closeLightbox();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeLightbox();
});

/* =========================================================
   3B. PROJECTS: FOLDER-BASED INDEX + TAG FILTER + POST PAGE
   ========================================================= */
const projectsOverview = document.getElementById("projects-overview");
const projectDetail = document.getElementById("project-detail");
const projectIndex = document.getElementById("project-index");
const projectPagesWrap = document.getElementById("project-pages");
const projectFilterBtns = document.querySelectorAll(".project-filter");
let activeProjectTag = "all";

function showProjectsOverview() {
  if (!projectsOverview || !projectDetail) return;
  projectDetail.hidden = true;
  projectsOverview.classList.add("active");
}

function buildTagElements(tags) {
  if (!Array.isArray(tags) || !tags.length) return null;
  const wrap = document.createElement("div");
  wrap.className = "project-tags";
  tags.forEach((tag) => {
    const span = document.createElement("span");
    span.className = "project-tag ink";
    span.textContent = tag;
    wrap.appendChild(span);
  });
  return wrap;
}

function buildProjectMediaNode(mediaList, wrapInFigure) {
  if (!Array.isArray(mediaList) || !mediaList.length) return null;
  const grid = document.createElement("div");
  grid.className = "post-media";

  mediaList.forEach((item) => {
    const fullSrc = encodeAssetPath(item.src);
    let mediaEl;

    if (item.type === "video") {
      mediaEl = document.createElement("video");
      mediaEl.src = fullSrc;
      mediaEl.dataset.fullSrc = fullSrc;
      mediaEl.autoplay = true;
      mediaEl.loop = true;
      mediaEl.muted = true;
      mediaEl.playsInline = true;
      mediaEl.preload = "metadata";
      mediaEl.dataset.expand = "video";
    } else {
      mediaEl = document.createElement("img");
      const thumbSrc = item.thumb ? encodeAssetPath(item.thumb) : fullSrc;
      mediaEl.src = thumbSrc;
      mediaEl.dataset.fullSrc = fullSrc;
      mediaEl.alt = item.alt || "";
      mediaEl.loading = "lazy";
      mediaEl.dataset.expand = "image";
      mediaEl.addEventListener("error", () => {
        if (!mediaEl.dataset.retriedFull && mediaEl.src !== fullSrc) {
          mediaEl.dataset.retriedFull = "1";
          mediaEl.src = fullSrc;
        } else {
          mediaEl.classList.add("is-placeholder");
        }
      });
    }

    if (wrapInFigure) {
      const fig = document.createElement("figure");
      fig.className = "media-item";
      fig.appendChild(mediaEl);
      grid.appendChild(fig);
    } else {
      grid.appendChild(mediaEl);
    }
  });

  return grid;
}

function filterProjects(tag) {
  activeProjectTag = (tag || "all").toLowerCase();
  projectFilterBtns.forEach((b) =>
    b.classList.toggle("active", (b.dataset.projectTag || "").toLowerCase() === activeProjectTag)
  );
  if (!projectIndex) return;

  const cards = Array.from(projectIndex.querySelectorAll(".project-card"));
  let visibleCount = 0;
  cards.forEach((card) => {
    const tags = (card.dataset.tags || "")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const match = activeProjectTag === "all" || tags.includes(activeProjectTag);
    card.style.display = match ? "" : "none";
    if (match) visibleCount++;
  });

  let emptyMsg = projectIndex.querySelector(".project-empty");
  if (visibleCount === 0) {
    if (!emptyMsg) {
      emptyMsg = document.createElement("p");
      emptyMsg.className = "project-empty ink";
      emptyMsg.textContent = "no projects tagged here yet.";
      projectIndex.appendChild(emptyMsg);
    }
    emptyMsg.style.display = "";
  } else if (emptyMsg) {
    emptyMsg.style.display = "none";
  }
}

projectFilterBtns.forEach((btn) => {
  btn.addEventListener("click", () => filterProjects(btn.dataset.projectTag));
});

function renderProjectsData(data) {
  if (!projectIndex || !projectPagesWrap || !data || !Array.isArray(data.projects) || !data.projects.length) {
    return false;
  }

  projectIndex.innerHTML = "";
  projectPagesWrap.innerHTML = "";

  data.projects.forEach((proj) => {
    const tags = Array.isArray(proj.tags) ? proj.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [];
    const projId = proj.id || proj.title;

    // Index card
    const card = document.createElement("article");
    card.className = "project-card";
    card.dataset.tags = tags.join(",");

    const linkBtn = document.createElement("button");
    linkBtn.className = "project-card-link";
    linkBtn.type = "button";
    linkBtn.dataset.openProject = projId;

    const head = document.createElement("div");
    head.className = "project-card-head";
    const titleWrap = document.createElement("span");
    titleWrap.className = "project-card-title-wrap";
    const titleEl = document.createElement("span");
    titleEl.className = "project-card-title ink";
    titleEl.textContent = proj.title || proj.folder || "";
    titleWrap.appendChild(titleEl);
    const cardTags = buildTagElements(tags);
    if (cardTags) titleWrap.appendChild(cardTags);
    head.appendChild(titleWrap);

    if (proj.date) {
      const dateEl = document.createElement("span");
      dateEl.className = "project-card-date ink";
      dateEl.textContent = proj.date;
      head.appendChild(dateEl);
    }
    linkBtn.appendChild(head);

    const excerptText = proj.excerpt || proj.body || "";
    if (excerptText) {
      const excerptEl = document.createElement("p");
      excerptEl.className = "project-card-excerpt ink";
      excerptEl.textContent = excerptText;
      linkBtn.appendChild(excerptEl);
    }
    card.appendChild(linkBtn);

    const cardMedia = buildProjectMediaNode(proj.thumbnails, false);
    if (cardMedia) card.appendChild(cardMedia);

    projectIndex.appendChild(card);

    // Individual project post page
    const page = document.createElement("article");
    page.className = "project-page";
    page.dataset.projectId = projId;

    const pageHead = document.createElement("div");
    pageHead.className = "project-page-head";
    const h1 = document.createElement("h1");
    h1.className = "ink";
    h1.textContent = proj.title || proj.folder || "";
    pageHead.appendChild(h1);
    const pageTags = buildTagElements(tags);
    if (pageTags) pageHead.appendChild(pageTags);
    page.appendChild(pageHead);

    if (proj.date) {
      const meta = document.createElement("div");
      meta.className = "post-meta ink";
      meta.textContent = proj.date;
      page.appendChild(meta);
    }

    const bodyText = proj.body || proj.excerpt || "";
    if (bodyText) {
      bodyText.split(/\n\s*\n/).forEach((para) => {
        const trimmed = para.trim();
        if (!trimmed) return;
        const p = document.createElement("p");
        p.className = "post-body ink";
        p.textContent = trimmed;
        page.appendChild(p);
      });
    }

    const pageMedia = buildProjectMediaNode(proj.media, true);
    if (pageMedia) page.appendChild(pageMedia);

    projectPagesWrap.appendChild(page);
  });

  filterProjects(activeProjectTag);
  return true;
}

async function loadProjects() {
  const renderedFromGlobal = renderProjectsData(window.PROJECTS_DATA);
  if (!renderedFromGlobal) filterProjects(activeProjectTag);

  try {
    const res = await fetch("data/projects.json", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.projects) && data.projects.length) {
        if (!renderedFromGlobal || JSON.stringify(data) !== JSON.stringify(window.PROJECTS_DATA)) {
          renderProjectsData(data);
        }
      }
    }
  } catch {
    // Keeps window.PROJECTS_DATA (or HTML fallback) if fetch fails on file://
  }
}

loadProjects();

if (projectsOverview) {
  projectsOverview.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-open-project]");
    if (!btn) return;
    const targetId = btn.dataset.openProject;
    projectsOverview.classList.remove("active");
    projectDetail.hidden = false;
    const allPages = document.querySelectorAll(".project-page");
    allPages.forEach((p) => p.classList.toggle("active", p.dataset.projectId === targetId));
    viewport.scrollTop = 0;
    loupeReady = false;
  });
}

const projectsBackBtn = document.getElementById("projects-back");
if (projectsBackBtn) {
  projectsBackBtn.addEventListener("click", () => {
    showProjectsOverview();
    viewport.scrollTop = 0;
    loupeReady = false;
  });
}

/* =========================================================
   4. MAP: CSV PINS + CLUSTERING + CUSTOM ASSETS + HOVER/CLICK
   ========================================================= */
const FALLBACK_MAP_CSV = `title,rating,short_desc,description,lat,lng,icon,photos
Dorm Window Desk,6,where the watercolor started,Painted the top hutch here on a rainy Sunday afternoon.,33.4255,-111.9400,camera,assets/map/desk-hutch.jpg
Pine Ridge Trail,9,windy sunset walk,Shot half a roll of 120 as the fog rolled in over the ridge.,35.1983,-111.6513,tree,assets/map/sample-1.jpg|assets/map/sample-2.jpg
Corner Coffee Shop,3,good window light,Sat in the back booth reading and sketching for three hours.,33.4152,-111.9093,coffee,assets/map/sample-3.jpg`;

function parseRating(val) {
  const num = parseFloat(val);
  if (Number.isNaN(num)) return null;
  return Math.min(10, Math.max(1, num));
}

const RATING_STOPS = [
  { r: 1,   h: 126, s: 24, l: 50, a: 0.24 }, // muted, translucent green
  { r: 5.5, h: 140, s: 34, l: 50, a: 0.36 }, // mostly green below 6
  { r: 6,   h: 154, s: 40, l: 49, a: 0.40 }, // green starting to shift toward blue
  { r: 7.5, h: 215, s: 56, l: 49, a: 0.54 }, // solidly blue
  { r: 9,   h: 274, s: 64, l: 49, a: 0.66 }, // solidly purple
  { r: 10,  h: 328, s: 72, l: 50, a: 0.78 }, // vivid pink
];

function ratingStyle(rating) {
  if (rating == null) return null;
  for (let i = 0; i < RATING_STOPS.length - 1; i++) {
    const a = RATING_STOPS[i];
    const b = RATING_STOPS[i + 1];
    if (rating <= b.r) {
      const t = (rating - a.r) / (b.r - a.r);
      const h = Math.round(a.h + t * (b.h - a.h));
      const s = Math.round(a.s + t * (b.s - a.s));
      const l = Math.round(a.l + t * (b.l - a.l));
      const alpha = (a.a + t * (b.a - a.a)).toFixed(2);
      return { color: `hsl(${h}, ${s}%, ${l}%)`, opacity: alpha };
    }
  }
  const last = RATING_STOPS[RATING_STOPS.length - 1];
  return { color: `hsl(${last.h}, ${last.s}%, ${last.l}%)`, opacity: last.a.toFixed(2) };
}

function makePinIcon(iconName, rating) {
  const safeName = (iconName || "").trim();
  const rs = ratingStyle(rating);
  const inlineStyle = rs ? ` style="background:${rs.color};opacity:${rs.opacity}"` : "";
  const dataAttrs = rs ? ` data-color="${rs.color}" data-opacity="${rs.opacity}"` : "";
  const html = safeName
    ? `<div class="custom-pin"${dataAttrs}><img src="assets/map/${safeName}.png" alt="" onerror="if (!this.dataset.retried) { this.dataset.retried = '1'; this.src = 'assets/pins/${safeName}.png'; } else { const p = this.parentElement; p.classList.add('is-fallback'); if (p.dataset.color) p.style.background = p.dataset.color; if (p.dataset.opacity) p.style.opacity = p.dataset.opacity; this.remove(); }" /></div>`
    : `<div class="custom-pin is-fallback"${inlineStyle}></div>`;

  return L.divIcon({
    html,
    className: "",
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -6]
  });
}

function escapeHtml(str) {
  return String(str || "").replace(/[&<>"']/g, (m) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]
  ));
}

async function initMap() {
  if (mapInstance) {
    setTimeout(() => mapInstance.invalidateSize(), 60);
    return;
  }

  mapInstance = L.map("map-canvas", {
    zoomControl: false,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 60,
    wheelDebounceTime: 20,
  }).setView([34.2, -111.8], 6);
  mapInstance.attributionControl.setPrefix(false);

  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png?key=cb1_5vh9_1_c847874613f9afd1493359cc", {
    attribution: "&copy; OpenStreetMap &copy; CARTO",
    subdomains: "abcd",
    maxZoom: 19
  }).addTo(mapInstance);

  // Keep pins unclustered so overlapping dots show true geographic spread
  const clusters = L.layerGroup();

  let csvText = FALLBACK_MAP_CSV;
  for (const csvPath of ["data/map-pins.csv", "data/map.csv"]) {
    try {
      const res = await fetch(csvPath);
      if (res.ok) {
        const text = await res.text();
        if (text.trim()) {
          csvText = text;
          break;
        }
      }
    } catch {
      // Uses inline fallback if opened directly via file://
    }
  }

  const parsed = Papa.parse(csvText, { header: true, skipEmptyLines: true });
  const bounds = [];

  parsed.data.forEach((row) => {
    const lat = parseFloat(row.lat);
    const lng = parseFloat(row.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) return;

    const rating = parseRating(row.rating);
    const marker = L.marker([lat, lng], {
      icon: makePinIcon(row.icon, rating),
      zIndexOffset: Math.round((rating ?? 0) * 1000),
    });

    // Click: place name, rating, full description, and expandable photos (pipe-separated in CSV)
    const rawRating = (row.rating || "").trim();
    const ratingHtml = rating != null
      ? `<span class="map-popup-rating ink">${escapeHtml(rawRating)}</span>`
      : "";
    const photoUrls = (row.photos || "").split("|").map((s) => s.trim()).filter(Boolean);
    const photosHtml = photoUrls.length
      ? `<div class="map-popup-photos">${photoUrls
          .map((src) => `<img src="${escapeHtml(src)}" alt="${escapeHtml(row.title)}" data-expand="image" onerror="this.style.display='none'" />`)
          .join("")}</div>`
      : "";

    marker.bindPopup(
      `<div class="map-popup">
         <div class="map-popup-head">
           <strong class="ink">${escapeHtml(row.title)}</strong>
           ${ratingHtml}
         </div>
         <div class="ink">${escapeHtml(row.description || row.short_desc)}</div>
         ${photosHtml}
       </div>`,
      { maxWidth: 240 }
    );

    clusters.addLayer(marker);
    bounds.push([lat, lng]);
  });

  mapInstance.addLayer(clusters);
  if (bounds.length) mapInstance.fitBounds(bounds, { padding: [30, 30], maxZoom: 12 });
}

/* =========================================================
   5. LISTS: SCANNED COLLAGE HOTSPOTS -> INDIVIDUAL LIST PAGE
   ========================================================= */
const listsOverview = document.getElementById("lists-overview");
const listDetail = document.getElementById("list-detail");
const listPages = document.querySelectorAll(".list-page");

document.querySelectorAll("[data-open-list]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetId = btn.dataset.openList;
    listsOverview.classList.remove("active");
    listDetail.hidden = false;
    listPages.forEach((p) => p.classList.toggle("active", p.dataset.listId === targetId));
    viewport.scrollTop = 0;
  });
});

const listsBackBtn = document.getElementById("lists-back");
if (listsBackBtn) {
  listsBackBtn.addEventListener("click", () => {
    listDetail.hidden = true;
    listsOverview.classList.add("active");
    viewport.scrollTop = 0;
  });
}

/* =========================================================
   6. ENGINEERING: RENDER PDFs (cv / portfolio / resume) VIA PDF.js
   ========================================================= */
const renderedPdfs = new Set();

function renderActiveEngPdf() {
  const activePanel = document.querySelector(".eng-panel.active");
  const viewer = activePanel?.querySelector(".pdf-viewer[data-pdf]");
  if (!viewer) return;

  const url = viewer.dataset.pdf;
  if (!url || renderedPdfs.has(url)) return;
  renderedPdfs.add(url);

  renderPdfInto(viewer, url);
}

async function renderPdfInto(container, url) {
  container.innerHTML = `<p class="muted ink">loading pdf...</p>`;

  try {
    if (!window.pdfjsLib) throw new Error("PDF.js did not load.");
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

    const doc = await window.pdfjsLib.getDocument(url).promise;
    const containerWidth = container.clientWidth || viewport.clientWidth - 54 || 560;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    container.innerHTML = "";
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = (containerWidth * dpr) / baseViewport.width;
      const vp = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.className = "pdf-page-canvas";
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);

      container.appendChild(canvas);
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    }
  } catch (err) {
    console.warn("PDF.js fallback for", url, err);
    container.innerHTML = `<iframe class="pdf-fallback" src="${escapeHtml(url)}#toolbar=0&navpanes=0" title="${escapeHtml(url)}"></iframe>`;
  }
}

/* =========================================================
   7. EASTER EGGS (Ctrl 4x loupe + secret frame 0 + secret frame 00)
   ========================================================= */
const EGG_IDS = ["loupe", "secret-0", "secret-00"];
const EGG_STORAGE_KEY = "archive_found_eggs";
const eggCounter = document.getElementById("egg-counter");
const eggCountText = document.getElementById("egg-count-text");

const foundEggs = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(EGG_STORAGE_KEY) || "[]");
  if (Array.isArray(saved)) {
    saved.forEach((id) => {
      if (EGG_IDS.includes(id)) foundEggs.add(id);
    });
  }
} catch {
  // ignore storage errors
}

function updateEggCounter(justCompleted = false) {
  if (!eggCounter || !eggCountText) return;
  const count = foundEggs.size;
  const total = EGG_IDS.length;
  eggCountText.textContent = `${count}/${total}`;
  eggCounter.setAttribute("aria-label", `Easter eggs found: ${count} of ${total}`);

  if (count >= total) {
    eggCounter.classList.add("is-complete");
    eggCounter.title = "thank you for looking closely ✦";
    if (justCompleted) {
      eggCounter.classList.remove("just-found");
      void eggCounter.offsetWidth;
      eggCounter.classList.add("just-found");
    }
  }
}

function discoverEgg(id) {
  if (!EGG_IDS.includes(id) || foundEggs.has(id)) return;
  foundEggs.add(id);
  try {
    localStorage.setItem(EGG_STORAGE_KEY, JSON.stringify(Array.from(foundEggs)));
  } catch {
    // ignore storage errors
  }
  updateEggCounter(foundEggs.size >= EGG_IDS.length);
}

updateEggCounter(false);

const filmFrame = document.querySelector(".film-frame");
const frameInner = document.querySelector(".frame-inner");
const loupe = document.getElementById("loupe");
const loupeStage = document.getElementById("loupe-stage");
const LOUPE_SIZE = 222;
const LOUPE_RADIUS = LOUPE_SIZE / 2;
const LOUPE_ZOOM = 4;

let ctrlHeld = false;
let loupeReady = false;
let hasCursorPos = false;
let lastClientX = 0;
let lastClientY = 0;

let loupeVideoLinks = [];
let loupeBorderClone = null;
let loupeRaf = 0;

function isLoupeAllowed() {
  if (!lightbox.hidden) return true;
  return (
    document.getElementById("page-home")?.classList.contains("active") ||
    document.getElementById("page-album")?.classList.contains("active") ||
    document.getElementById("page-projects")?.classList.contains("active") ||
    document.getElementById("page-secret-0")?.classList.contains("active") ||
    document.getElementById("page-secret-00")?.classList.contains("active")
  );
}

function drawLoupeVideos() {
  loupeRaf = 0;
  if (!ctrlHeld || loupe.hidden || !loupeVideoLinks.length) return;
  let anyPlaying = false;
  loupeVideoLinks.forEach(({ orig, canvas, ctx }) => {
    if (orig.readyState >= 2 && orig.videoWidth > 0 && orig.videoHeight > 0) {
      try {
        ctx.drawImage(orig, 0, 0, canvas.width, canvas.height);
      } catch {
        // ignore tainted canvas errors on file://
      }
      if (!orig.paused && !orig.ended) anyPlaying = true;
    }
  });
  if (anyPlaying) loupeRaf = requestAnimationFrame(drawLoupeVideos);
}

function buildLoupeClone() {
  if (!filmFrame || !frameInner || !loupeStage) return;
  const rect = filmFrame.getBoundingClientRect();
  loupeStage.style.width = `${rect.width}px`;
  loupeStage.style.height = `${rect.height}px`;
  loupeStage.innerHTML = "";
  loupeVideoLinks = [];

  const innerClone = frameInner.cloneNode(true);
  innerClone.removeAttribute("id");
  innerClone.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));

  // Replace cloned <video> elements with live <canvas> mirrors of the original video frames
  const origVideos = Array.from(frameInner.querySelectorAll("video"));
  const clonedVideos = Array.from(innerClone.querySelectorAll("video"));
  clonedVideos.forEach((cv, i) => {
    const ov = origVideos[i];
    if (!ov) {
      cv.remove();
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = cv.className;
    canvas.style.cssText = cv.style.cssText;
    canvas.width = ov.videoWidth || 320;
    canvas.height = ov.videoHeight || 240;
    canvas.style.width = getComputedStyle(ov).width;
    canvas.style.height = getComputedStyle(ov).height;
    canvas.style.maxWidth = getComputedStyle(ov).maxWidth;
    canvas.style.maxHeight = getComputedStyle(ov).maxHeight;
    canvas.style.objectFit = getComputedStyle(ov).objectFit;
    canvas.style.display = "block";
    canvas.style.boxShadow = getComputedStyle(ov).boxShadow;
    const ctx = canvas.getContext("2d");
    if (ctx && ov.readyState >= 2 && ov.videoWidth > 0 && ov.videoHeight > 0) {
      try {
        ctx.drawImage(ov, 0, 0, canvas.width, canvas.height);
      } catch {
        // ignore tainted canvas errors on file://
      }
    }
    cv.replaceWith(canvas);
    loupeVideoLinks.push({ orig: ov, canvas, ctx });
  });

  const origVp = frameInner.querySelector(".viewport");
  const clonedVp = innerClone.querySelector(".viewport");
  if (clonedVp) {
    clonedVp.style.scrollBehavior = "auto";
    clonedVp.querySelectorAll("img").forEach((im) => { im.loading = "eager"; });
  }
  loupeStage.appendChild(innerClone);

  if (!loupeBorderClone) {
    loupeBorderClone = document.createElement("div");
    loupeBorderClone.className = "loupe-border-clone";
    loupe.appendChild(loupeBorderClone);
  }
  syncLoupeNumberImage();

  // Ensure #loupe has a live layout box before setting scrollTop
  loupe.hidden = false;
  if (origVp && clonedVp) {
    clonedVp.scrollTop = origVp.scrollTop;
  }

  loupeReady = true;
}

function positionLoupe() {
  if (!ctrlHeld || !hasCursorPos || !filmFrame || !loupe || !loupeStage || !isLoupeAllowed()) {
    hideLoupe();
    return;
  }

  const rect = filmFrame.getBoundingClientRect();
  const x = lastClientX - rect.left;
  const y = lastClientY - rect.top;

  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    hideLoupe();
    return;
  }

  discoverEgg("loupe");
  if (!loupeReady) buildLoupeClone();

  loupe.hidden = false;
  const origVp = frameInner.querySelector(".viewport");
  const clonedVp = loupeStage.querySelector(".viewport");
  if (origVp && clonedVp && clonedVp.scrollTop !== origVp.scrollTop) {
    clonedVp.scrollTop = origVp.scrollTop;
  }
  filmFrame.classList.add("loupe-active");
  loupe.style.left = `${x - LOUPE_RADIUS}px`;
  loupe.style.top = `${y - LOUPE_RADIUS}px`;
  loupeStage.style.transform =
    `translate(${LOUPE_RADIUS - x * LOUPE_ZOOM}px, ${LOUPE_RADIUS - y * LOUPE_ZOOM}px) scale(${LOUPE_ZOOM})`;
  if (loupeBorderClone) {
    const fw = rect.width * LOUPE_ZOOM;
    const fh = rect.height * LOUPE_ZOOM;
    const fx = LOUPE_RADIUS - x * LOUPE_ZOOM;
    const fy = LOUPE_RADIUS - y * LOUPE_ZOOM;
    const nw = fw * NUM_CROP.width;
    const nh = fh * NUM_CROP.height;
    const nx = fx + fw * NUM_CROP.left;
    const ny = fy + fh * NUM_CROP.top;
    loupeBorderClone.style.backgroundSize = `${nw}px ${nh}px, ${fw}px ${fh}px`;
    loupeBorderClone.style.backgroundPosition = `${nx}px ${ny}px, ${fx}px ${fy}px`;
  }

  if (loupeVideoLinks.length && !loupeRaf) {
    loupeRaf = requestAnimationFrame(drawLoupeVideos);
  }
}

function hideLoupe() {
  if (!loupe || !filmFrame) return;
  loupe.hidden = true;
  filmFrame.classList.remove("loupe-active");
  loupeReady = false;
  loupeVideoLinks = [];
  if (loupeRaf) {
    cancelAnimationFrame(loupeRaf);
    loupeRaf = 0;
  }
}

document.addEventListener("pointermove", (e) => {
  lastClientX = e.clientX;
  lastClientY = e.clientY;
  hasCursorPos = true;
  if (ctrlHeld) {
    if (!e.ctrlKey) {
      ctrlHeld = false;
      hideLoupe();
    } else {
      positionLoupe();
    }
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Control") {
    ctrlHeld = true;
    positionLoupe();
  }
});

document.addEventListener("keyup", (e) => {
  if (e.key === "Control") {
    ctrlHeld = false;
    hideLoupe();
  }
});

window.addEventListener("blur", () => {
  ctrlHeld = false;
  hideLoupe();
});

document.addEventListener("mouseleave", hideLoupe);
