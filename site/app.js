(() => {
  const REPO = "nopp/markvault";
  const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
  const i18n = window.MarkVaultI18n;

  const SHOTS = {
    editor: {
      src: "assets/screenshots/editor.png",
      alt: "MarkVault Live Preview editor with unified titlebar, Activity Rail, wikilinks, and Backlinks panel",
      labelKey: "shot.label.editor",
      fallbackLabel: "Live Preview, Wikilinks & Backlinks",
    },
    terminal: {
      src: "assets/screenshots/terminal.png",
      alt: "MarkVault Split workspace showing Markdown notes alongside a multi-tab split terminal running Claude Code and zsh",
      labelKey: "shot.label.terminal",
      fallbackLabel: "Integrated Multi-Tab Split Terminal & AI Agents",
    },
    git: {
      src: "assets/screenshots/git-sync.png",
      alt: "MarkVault Native Git Sync modal with 5m/15m/30m/1h schedule presets and pending changes",
      labelKey: "shot.label.git",
      fallbackLabel: "Native Git Sync & Scheduled Auto-Sync",
    },
    secrets: {
      src: "assets/screenshots/hidden-notes.png",
      alt: "MarkVault Hidden Encrypted Notes protected with AES-256-GCM and Argon2id",
      labelKey: "shot.label.secrets",
      fallbackLabel: "Hidden Encrypted Notes (AES-256-GCM)",
    },
    backup: {
      src: "assets/screenshots/backup-restore.png",
      alt: "MarkVault Backup and Restore modal supporting AES-256 encrypted .mvbackup and ZIP archives",
      labelKey: "shot.label.backup",
      fallbackLabel: "Encrypted Backup & Restore (.mvbackup / .zip)",
    },
  };

  let currentVersion = "v0.5.1";
  let currentShotKey = "editor";

  const showcaseImg = document.getElementById("showcase-img");
  const showcaseCaption = document.getElementById("showcase-caption");
  const tabs = Array.from(document.querySelectorAll(".showcase-tab"));

  function shotLabel(key) {
    const item = SHOTS[key];
    return i18n ? i18n.t(item.labelKey, item.fallbackLabel) : item.fallbackLabel;
  }

  function updateShowcaseCaption() {
    if (showcaseCaption) {
      showcaseCaption.textContent = `MarkVault ${currentVersion} — ${shotLabel(currentShotKey)}`;
    }
  }

  function syncReleaseVersionDom() {
    document.querySelectorAll("[data-release-version]").forEach((el) => {
      el.textContent = currentVersion;
    });
    updateShowcaseCaption();
  }

  function selectShot(key) {
    const item = SHOTS[key];
    if (!item || !showcaseImg) return;
    currentShotKey = key;
    showcaseImg.style.opacity = "0.25";
    window.setTimeout(() => {
      showcaseImg.src = item.src;
      showcaseImg.alt = item.alt;
      showcaseImg.style.opacity = "1";
    }, 90);

    updateShowcaseCaption();

    tabs.forEach((btn) => {
      const active = btn.dataset.shot === key;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  tabs.forEach((btn) => {
    btn.addEventListener("click", () => selectShot(btn.dataset.shot));
  });

  // Lightbox
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const openLightboxBtn = document.getElementById("open-lightbox");
  const closeLightboxBtn = document.getElementById("close-lightbox");

  function openLightbox() {
    if (!lightbox || !lightboxImg) return;
    const item = SHOTS[currentShotKey];
    lightboxImg.src = item.src;
    lightboxImg.alt = item.alt;
    lightbox.hidden = false;
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.hidden = true;
  }

  openLightboxBtn?.addEventListener("click", openLightbox);
  showcaseImg?.addEventListener("click", openLightbox);
  closeLightboxBtn?.addEventListener("click", closeLightbox);
  lightbox?.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeLightbox();
  });

  // Copy buttons
  document.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const text = btn.getAttribute("data-copy");
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = i18n ? i18n.t("btn.copied", "Copied!") : "Copied!";
        window.setTimeout(() => {
          btn.textContent = i18n ? i18n.t("btn.copy", "Copy") : "Copy";
        }, 1600);
      } catch {
        // clipboard unavailable
      }
    });
  });

  // OS detection for hero CTA & download card highlight
  const ua = (navigator.userAgent || "").toLowerCase();
  const isMac = ua.includes("mac os") || ua.includes("macintosh");
  const isWin = ua.includes("windows");
  const isLinux = ua.includes("linux") && !ua.includes("android");

  const heroCta = document.getElementById("hero-primary-cta");
  const heroCtaLabel = document.getElementById("hero-cta-label");
  const macCard = document.getElementById("card-macos");
  const linuxCard = document.getElementById("card-linux");
  const winCard = document.getElementById("card-windows");

  function updateHeroCtaLabel() {
    if (!heroCtaLabel) return;
    if (isMac) {
      heroCtaLabel.textContent = i18n
        ? i18n.t("cta.mac", "Download for macOS (.dmg)")
        : "Download for macOS (.dmg)";
    } else if (isWin) {
      heroCtaLabel.textContent = i18n
        ? i18n.t("cta.win", "Download for Windows (.exe)")
        : "Download for Windows (.exe)";
    } else if (isLinux) {
      heroCtaLabel.textContent = i18n
        ? i18n.t("cta.linux", "Download for Linux")
        : "Download for Linux";
    } else {
      heroCtaLabel.textContent = i18n
        ? i18n.t("cta.default", "Download MarkVault")
        : "Download MarkVault";
    }
  }

  if (isMac) {
    macCard?.classList.add("highlighted");
  } else if (isWin) {
    winCard?.classList.add("highlighted");
  } else if (isLinux) {
    linuxCard?.classList.add("highlighted");
  }

  updateHeroCtaLabel();
  syncReleaseVersionDom();

  if (i18n) {
    i18n.onChange(() => {
      syncReleaseVersionDom();
      updateHeroCtaLabel();
    });
  }

  function formatMB(bytes) {
    if (!bytes) return "";
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  // Fetch latest GitHub Release assets dynamically
  fetch(RELEASE_API, { headers: { Accept: "application/vnd.github+json" } })
    .then((res) => (res.ok ? res.json() : null))
    .then((release) => {
      if (!release || !release.tag_name) return;
      currentVersion = release.tag_name;
      syncReleaseVersionDom();

      const assets = Array.isArray(release.assets) ? release.assets : [];
      const findAsset = (ext) =>
        assets.find((a) => (a.name || "").toLowerCase().endsWith(ext));

      const map = [
        { id: "dl-dmg", key: "dmg", asset: findAsset(".dmg") },
        { id: "dl-rpm", key: "rpm", asset: findAsset(".rpm") },
        { id: "dl-deb", key: "deb", asset: findAsset(".deb") },
        { id: "dl-appimage", key: "appimage", asset: findAsset(".appimage") },
        {
          id: "dl-server-x64",
          key: "server-x64",
          asset: findAsset("linux-x86_64.tar.gz"),
        },
        {
          id: "dl-server-arm64",
          key: "server-arm64",
          asset: findAsset("linux-arm64.tar.gz"),
        },
        { id: "dl-exe", key: "exe", asset: findAsset(".exe") },
        { id: "dl-msi", key: "msi", asset: findAsset(".msi") },
      ];

      map.forEach(({ id, key, asset }) => {
        if (!asset) return;
        const link = document.getElementById(id);
        if (link) link.href = asset.browser_download_url;
        const sizeEl = document.querySelector(`[data-size="${key}"]`);
        if (sizeEl) sizeEl.textContent = formatMB(asset.size);
      });

      const dmgAsset = findAsset(".dmg");
      const exeAsset = findAsset(".exe");
      if (isMac && dmgAsset && heroCta) {
        heroCta.href = dmgAsset.browser_download_url;
      } else if (isWin && exeAsset && heroCta) {
        heroCta.href = exeAsset.browser_download_url;
      }
    })
    .catch(() => {
      // Gracefully keep default /releases/latest links
    });
})();
